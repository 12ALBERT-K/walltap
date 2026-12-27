// Phase 3 helpers: 1:1 call lifecycle (30s ring, busy gating, single missed
// record) and multi-device presence deduplication. Pure/injected clock and
// callbacks so every decision can be tested without wall-clock sleeps.
// No group calls, no message content, no secrets.

const RING_MS = 30_000;
const ENDED_TTL_MS = 10 * 60_000;
const MAX_ENDED = 500;
const CALL_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CALL_OUTCOMES = new Set([
  "answered", "completed", "missed", "declined", "busy", "canceled", "failed", "timeout"
]);
const TERMINAL_OUTCOMES = new Set([
  "completed", "missed", "declined", "busy", "canceled", "failed", "timeout"
]);

function isValidCallId(id) {
  return typeof id === "string" && id.length <= 64 && CALL_ID_RE.test(id);
}

// Supabase realtime presenceState() maps presence keys -> arrays of presences.
// A user signed into N tabs/devices has N keys, but is ONE person in the UI.
function dedupePresence(state, selfId = null) {
  const users = new Map();
  if (!state || typeof state !== "object") return users;
  for (const key of Object.keys(state)) {
    const entries = state[key];
    if (!Array.isArray(entries)) continue;
    for (const p of entries) {
      if (!p || !p.id || p.id === selfId) continue;
      if (!users.has(p.id)) users.set(p.id, String(p.name || "user").slice(0, 40));
    }
  }
  return users;
}

function deviceCount(state, userId) {
  if (!state || typeof state !== "object" || !userId) return 0;
  let count = 0;
  for (const key of Object.keys(state)) {
    const entries = state[key];
    if (Array.isArray(entries) && entries.some(p => p && p.id === userId)) count++;
  }
  return count;
}

// True only when the user had a device before and has zero devices now.
function isLastDeviceGone(before, after, userId) {
  return deviceCount(before, userId) > 0 && deviceCount(after, userId) === 0;
}

function ringRemainingMs(startedAt, now = Date.now(), ringMs = RING_MS) {
  const t = Number(startedAt);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.min(ringMs, ringMs - (now - t)));
}

function isRinging(call, now = Date.now(), ringMs = RING_MS) {
  return !!(call && !call.answeredAt && !call.endedAt && ringRemainingMs(call.startedAt, now, ringMs) > 0);
}

function normalizeReason(outcome) {
  // An unanswered 30s ring is a missed call, whether detected by the server
  // timer or reported by the caller's client timeout.
  return outcome === "timeout" ? "missed" : outcome;
}

function createCallRegistry(opts = {}) {
  const now = opts.now || (() => Date.now());
  const ringMs = opts.ringMs || RING_MS;
  const endedTtlMs = opts.endedTtlMs || ENDED_TTL_MS;
  const onRecord = opts.onRecord || (() => {});
  const schedule = opts.schedule || ((fn, ms) => {
    const t = setTimeout(fn, ms);
    if (t && typeof t.unref === "function") t.unref();
    return t;
  });
  const cancel = opts.cancel || ((t) => { if (t) clearTimeout(t); });

  const calls = new Map();     // callId -> active call (ringing or answered)
  const userCalls = new Map(); // userId -> callId
  const ended = new Map();     // callId -> finalized record (idempotency + stale check)

  function recordEvent(rec) {
    try { onRecord(rec); } catch (_) {
      // Logging/analytics must never fail the request path.
    }
  }

  function finalize(callId, outcome) {
    const call = calls.get(callId);
    if (!call || call.endedAt) return null;
    cancel(call.timer);
    const rec = {
      id: callId,
      caller: call.caller,
      callee: call.callee,
      startedAt: call.startedAt,
      answeredAt: call.answeredAt,
      endedAt: now(),
      reason: normalizeReason(outcome),
    };
    call.endedAt = rec.endedAt;
    call.reason = rec.reason;
    calls.delete(callId);
    if (userCalls.get(call.caller) === callId) userCalls.delete(call.caller);
    if (userCalls.get(call.callee) === callId) userCalls.delete(call.callee);
    ended.set(callId, rec);
    if (ended.size > MAX_ENDED) {
      const oldest = ended.keys().next().value;
      ended.delete(oldest);
    }
    recordEvent(rec);
    return rec;
  }

  function expire(callId) {
    const call = calls.get(callId);
    if (!call || call.answeredAt || call.endedAt) return false;
    if (now() - call.startedAt < ringMs) return false;
    finalize(callId, "missed");
    return true;
  }

  function prune() {
    for (const id of [...calls.keys()]) {
      const call = calls.get(id);
      if (call && !call.answeredAt && now() - call.startedAt >= ringMs) expire(id);
    }
    const cutoff = now() - endedTtlMs;
    for (const [id, rec] of ended) {
      if (rec.endedAt < cutoff) ended.delete(id);
    }
  }

  function activeCallFor(userId) {
    prune();
    const id = userCalls.get(userId);
    return id ? calls.get(id) || null : null;
  }

  function begin(callId, caller, callee) {
    if (!isValidCallId(callId) || !caller || !callee || caller === callee) {
      return { ok: false, invalid: true };
    }
    prune();
    // Retransmit from a second device or a retried request: same call, no
    // duplicate push and no second record.
    const existing = calls.get(callId);
    if (existing) {
      return { ok: true, callId, existing: true, startedAt: existing.startedAt,
        expiresAt: existing.startedAt + ringMs };
    }
    if (ended.has(callId)) return { ok: false, stale: true };

    // One simultaneous call per user across ALL devices.
    const busyCaller = activeCallFor(caller);
    const busyCallee = activeCallFor(callee);
    const busy = busyCaller || busyCallee;
    if (busy) return { ok: false, busy: true, busyCallId: busy.id };

    const startedAt = now();
    const call = { id: callId, caller, callee, startedAt, answeredAt: null, endedAt: null, reason: null };
    calls.set(callId, call);
    userCalls.set(caller, callId);
    userCalls.set(callee, callId);
    call.timer = schedule(() => expire(callId), ringMs + 250);
    return { ok: true, callId, startedAt, expiresAt: startedAt + ringMs };
  }

  function event(callId, userId, outcome) {
    if (!isValidCallId(callId) || !CALL_OUTCOMES.has(outcome)) return { ok: false, invalid: true };
    let call = calls.get(callId);
    if (!call) return ended.has(callId) ? { ok: false, stale: true } : { ok: false, notFound: true };
    if (userId && userId !== call.caller && userId !== call.callee) return { ok: false, notFound: true };

    if (outcome === "answered") {
      if (!isRinging(call, now(), ringMs)) {
        expire(callId);
        return { ok: false, stale: true };
      }
      if (!call.answeredAt) {
        call.answeredAt = now();
        cancel(call.timer);
      }
      return { ok: true, answered: true, callId };
    }

    if (!TERMINAL_OUTCOMES.has(outcome)) return { ok: false, invalid: true };
    // Missed is the callee's (or server timer's) outcome. A caller that timed
    // out reports "timeout", which normalizes to "missed" in the DB.
    if (outcome === "missed" && userId === call.caller) return { ok: false, notFound: true };
    if (!call.answeredAt && !isRinging(call, now(), ringMs)) {
      expire(callId);
      return { ok: false, stale: true };
    }
    const reason = outcome === "missed" && call.answeredAt ? "completed" : outcome;
    const rec = finalize(callId, reason);
    return { ok: true, recorded: true, event: rec };
  }

  function state(callId, userId) {
    if (!isValidCallId(callId)) return null;
    const call = calls.get(callId);
    const prior = ended.get(callId);
    if (!call) {
      if (prior && (!userId || userId === prior.caller || userId === prior.callee)) {
        return { state: "ended" };
      }
      return null;
    }
    if (userId && userId !== call.caller && userId !== call.callee) return null;
    if (!call.answeredAt && !isRinging(call, now(), ringMs)) {
      expire(callId);
      return { state: "ended" };
    }
    return {
      state: call.answeredAt ? "active" : "ringing",
      callId,
      caller: call.caller,
      callee: call.callee,
      startedAt: call.startedAt,
      answeredAt: call.answeredAt,
      remainingMs: call.answeredAt ? 0 : ringRemainingMs(call.startedAt, now(), ringMs),
    };
  }

  return { begin, event, state, expire, prune, activeCallFor };
}

module.exports = {
  RING_MS,
  ENDED_TTL_MS,
  CALL_ID_RE,
  CALL_OUTCOMES,
  TERMINAL_OUTCOMES,
  isValidCallId,
  dedupePresence,
  deviceCount,
  isLastDeviceGone,
  ringRemainingMs,
  isRinging,
  normalizeReason,
  createCallRegistry,
};
