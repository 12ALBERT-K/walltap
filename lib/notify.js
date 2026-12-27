const { hasVapid, getPublicKey, isAllowedEndpoint, sendPush } = require("./push");
const alive = require("./alive");

const BATCH_MS = 8000;
const MAX_SUBS_PER_USER = 10;
const SEEN_RECENT_MS = 60 * 1000;
const DIGEST_GAP_MS = 24 * 60 * 60 * 1000;
const DIGEST_CHECK_MS = 15 * 60 * 1000;

// in-memory batch queue only (correctness comes from DB)
const queues = new Map(); // userId -> { items: [], timer }

function nowIso() { return new Date().toISOString(); }

function isQuietHours(prefs, at = new Date()) {
  const start = prefs && Number.isInteger(prefs.quiet_start) ? prefs.quiet_start : null;
  const end   = prefs && Number.isInteger(prefs.quiet_end) ? prefs.quiet_end : null;
  if (start === null || end === null) return false;
  // compute local hour in user's tz when possible
  let hour;
  try {
    const tz = (prefs && prefs.tz) || "UTC";
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", hour12: false, hourCycle: "h23" }).formatToParts(at);
    const h = parts.find(p => p.type === "hour");
    hour = h ? Number(h.value) % 24 : at.getUTCHours();
  } catch (_) {
    hour = at.getUTCHours();
  }
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end; // wraps midnight
}

function defaultPrefs(userId) {
  return {
    user_id: userId,
    messages: true,
    mentions: true,
    calls: true,
    digest: true,
    quiet_start: null,
    quiet_end: null,
    tz: "UTC",
    last_seen_at: null,
    last_digest_at: null,
    ignored_digests: 0,
    read_receipts: true,
    last_seen_visible: true
  };
}

function normalizePrefs(input, userId) {
  const out = defaultPrefs(userId);
  if (!input || typeof input !== "object") return out;
  for (const k of ["messages","mentions","calls","digest","read_receipts","last_seen_visible"]) {
    if (typeof input[k] === "boolean") out[k] = input[k];
  }
  for (const k of ["quiet_start","quiet_end"]) {
    if (input[k] === null || input[k] === undefined || input[k] === "") { out[k] = null; continue; }
    const n = Number(input[k]);
    if (Number.isInteger(n) && n >= 0 && n <= 23) out[k] = n;
    else return { error: "Invalid quiet hours." };
  }
  if ((out.quiet_start === null) !== (out.quiet_end === null)) return { error: "Quiet hours need start and end." };
  if (typeof input.tz === "string" && input.tz.length <= 64) out.tz = input.tz || "UTC";
  return out;
}

function extractMentions(text) {
  if (!text || typeof text !== "string") return [];
  const matches = text.match(/@([a-zA-Z0-9._-]{1,40})/g) || [];
  const names = matches.map(m => m.slice(1).toLowerCase());
  return [...new Set(names)];
}

async function getPrefs(supabase, userId) {
  const { data } = await supabase.from("notification_prefs").select("*").eq("user_id", userId).maybeSingle();
  return data ? { ...defaultPrefs(userId), ...data } : defaultPrefs(userId);
}

async function getPrefsMap(supabase, userIds) {
  const map = new Map();
  if (!userIds.length) return map;
  const { data } = await supabase.from("notification_prefs").select("*").in("user_id", userIds);
  for (const row of (data || [])) map.set(row.user_id, { ...defaultPrefs(row.user_id), ...row });
  for (const id of userIds) if (!map.has(id)) map.set(id, defaultPrefs(id));
  return map;
}

async function upsertPrefs(supabase, prefs) {
  const row = { ...prefs, updated_at: nowIso() };
  const { data, error } = await supabase.from("notification_prefs").upsert(row, { onConflict: "user_id" }).select().single();
  return { data, error };
}

async function listSubscriptions(supabase, userId) {
  const { data } = await supabase.from("push_subscriptions").select("*").eq("user_id", userId).order("created_at", { ascending: false });
  return data || [];
}

async function saveSubscription(supabase, userId, sub) {
  const endpoint = String(sub && sub.endpoint || "");
  if (!isAllowedEndpoint(endpoint)) return { error: "Invalid subscription." };
  const keys = sub && sub.keys || {};
  const p256dh = String(keys.p256dh || "");
  const auth = String(keys.auth || "");
  if (!p256dh || !auth) return { error: "Invalid subscription." };
  // cap per user
  const existing = await listSubscriptions(supabase, userId);
  if (existing.length >= MAX_SUBS_PER_USER) {
    // remove oldest beyond cap-1
    const toDrop = existing.slice(MAX_SUBS_PER_USER - 1);
    for (const row of toDrop) await supabase.from("push_subscriptions").delete().eq("id", row.id);
  }
  const row = { user_id: userId, endpoint, p256dh, auth, updated_at: nowIso() };
  const { error } = await supabase.from("push_subscriptions").upsert(row, { onConflict: "endpoint" });
  return { error: error || null };
}

async function removeSubscription(supabase, userId, endpoint) {
  const { error } = await supabase.from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint);
  return { error: error || null };
}

async function removeSubscriptionByEndpoint(supabase, endpoint) {
  await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
}

async function sendToUser(supabase, userId, payload, options = {}) {
  if (!hasVapid()) return { ok: false, skipped: true };
  const subs = await listSubscriptions(supabase, userId);
  if (!subs.length) return { ok: false, skipped: true };
  let sent = 0;
  for (const s of subs) {
    const subscription = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
    const res = await sendPush(subscription, payload, options);
    if (res.ok) { sent++; continue; }
    if (res.status === 404 || res.status === 410) {
      await removeSubscriptionByEndpoint(supabase, s.endpoint);
    }
  }
  return { ok: sent > 0, sent };
}

function recentlySeen(prefs, ms = SEEN_RECENT_MS) {
  if (!prefs || !prefs.last_seen_at) return false;
  const t = new Date(prefs.last_seen_at).getTime();
  return Number.isFinite(t) && (Date.now() - t) < ms;
}

function shouldNotifyPrefs(prefs, kind) {
  if (!prefs) return kind === "call";
  if (kind === "mention") return prefs.mentions !== false;
  if (kind === "call") return prefs.calls !== false;
  if (kind === "digest") return prefs.digest !== false;
  // message
  return prefs.messages !== false;
}

function enqueueNotification(supabase, logEvent, userId, item) {
  let q = queues.get(userId);
  if (!q) { q = { items: [], timer: null }; queues.set(userId, q); }
  q.items.push(item);
  if (!q.timer) {
    q.timer = setTimeout(() => { flushQueue(supabase, logEvent, userId).catch(() => {}); }, BATCH_MS);
  }
}

async function flushQueue(supabase, logEvent, userId) {
  const q = queues.get(userId);
  queues.delete(userId);
  if (!q || !q.items.length) return;
  const prefs = await getPrefs(supabase, userId);
  if (recentlySeen(prefs)) return;
  if (isQuietHours(prefs)) return;

  // collapse messages/mentions into one
  const messages = q.items.filter(i => i.kind === "message");
  const mentions = q.items.filter(i => i.kind === "mention");
  const calls = q.items.filter(i => i.kind === "call");

  // mentions are high priority even if messages off
  if (mentions.length && shouldNotifyPrefs(prefs, "mention")) {
    const m = mentions[mentions.length - 1];
    const title = m.title || "Walltap";
    const body = mentions.length === 1 ? (m.body || "You were mentioned") : `${mentions.length} new mentions`;
    await sendToUser(supabase, userId, { title, body, tag: m.tag || "walltap-mention", type: "mention", url: m.url || "/?n=mention", renotify: true });
    if (logEvent) await logEvent("notification_sent", userId, { type: "mention", count: mentions.length });
  }

  if (messages.length && shouldNotifyPrefs(prefs, "message")) {
    const m = messages[messages.length - 1];
    const authors = [...new Set(messages.map(x => x.author).filter(Boolean))];
    const who = authors.slice(0, 2).join(", ") || "someone";
    const more = authors.length > 2 ? ` +${authors.length - 2}` : "";
    const body = messages.length === 1
      ? `New message from ${who}`
      : `${messages.length} new messages from ${who}${more}`;
    await sendToUser(supabase, userId, { title: m.title || "Walltap", body, tag: m.tag || "walltap-messages", type: "message", url: m.url || "/?n=message", renotify: false });
    if (logEvent) await logEvent("notification_sent", userId, { type: "message", count: messages.length });
  }

  for (const c of calls) {
    if (!shouldNotifyPrefs(prefs, "call")) continue;
    await sendToUser(supabase, userId, { title: c.title || "Walltap", body: c.body || "Incoming call", tag: "walltap-call", type: "call", url: "/?n=call", renotify: true, requireInteraction: true });
    if (logEvent) await logEvent("notification_sent", userId, { type: "call" });
  }
}

async function notifyNewPost(supabase, logEvent, post, authorName, ctx = {}) {
  if (!hasVapid()) return;
  const authorId = post.author_id || post.authorId;
  const roomId = ctx.roomId || post.room_id || post.roomId || null;
  const roomName = ctx.roomName || null;
  const text = String(post.text || "");
  const mentions = extractMentions(text);
  const url = roomId ? `/?n=message&room=${encodeURIComponent(roomId)}` : "/?n=message";
  const mentionUrl = roomId ? `/?n=mention&room=${encodeURIComponent(roomId)}` : "/?n=mention";
  const tagBase = roomId ? `walltap-room-${roomId}` : "walltap";

  let allowed = null; // null = public (all users allowed by prefs/subs)
  let muted = new Set();
  if (roomId) {
    const { data: members } = await supabase.from("room_members").select("user_id, muted_until").eq("room_id", roomId);
    allowed = new Set((members || []).map(m => m.user_id));
    muted = alive.mutedUserIds(members || []);
    if (!allowed.has(authorId)) return; // safety
  }

  // resolve mentioned usernames to user ids (only room members when in room)
  let mentionedUsers = [];
  if (mentions.length) {
    const { data } = await supabase.from("profiles").select("id, username").in("username", mentions);
    mentionedUsers = (data || []).filter(u => u.id && u.id !== authorId && (!allowed || allowed.has(u.id)));
  }
  const mentionedIds = new Set(mentionedUsers.map(u => u.id));

  // notify mentioned users (high priority, bypass messages pref but respect mentions pref)
  // Mentions break through room mute when mentions are enabled.
  for (const u of mentionedUsers) {
    const prefs = (await getPrefs(supabase, u.id)) || defaultPrefs(u.id);
    if (!shouldNotifyPrefs(prefs, "mention")) continue;
    enqueueNotification(supabase, logEvent, u.id, {
      kind: "mention",
      title: roomName ? `Walltap - ${roomName}` : "Walltap",
      body: `${authorName} mentioned you`,
      author: authorName,
      url: mentionUrl,
      tag: `${tagBase}-mention`
    });
  }

  // notify other users who want message notifications
  const { data: subs } = await supabase.from("push_subscriptions").select("user_id");
  const userIds = [...new Set((subs || []).map(s => s.user_id).filter(id => {
    if (!id || id === authorId || mentionedIds.has(id)) return false;
    if (allowed && !allowed.has(id)) return false;
    if (muted.has(id)) return false; // muted room: no message push
    return true;
  }))];
  if (!userIds.length) return;
  const prefsMap = await getPrefsMap(supabase, userIds);
  for (const uid of userIds) {
    const prefs = prefsMap.get(uid) || defaultPrefs(uid);
    if (!shouldNotifyPrefs(prefs, "message")) continue;
    if (recentlySeen(prefs)) continue;
    enqueueNotification(supabase, logEvent, uid, { kind: "message", author: authorName, url, tag: `${tagBase}-messages`, title: roomName ? `Walltap - ${roomName}` : "Walltap" });
  }
}

async function notifyIncomingCall(supabase, logEvent, targetUserId, fromName, opts = {}) {
  if (!hasVapid()) return;
  const prefs = await getPrefs(supabase, targetUserId);
  if (!shouldNotifyPrefs(prefs, "call")) return;
  // if recently seen, skip (they're likely online)
  if (recentlySeen(prefs)) return;
  if (isQuietHours(prefs)) return;
  const callId = typeof opts.callId === "string" && /^[0-9a-f-]{36}$/i.test(opts.callId) ? opts.callId : null;
  await sendToUser(supabase, targetUserId, {
    title: "Walltap",
    body: `${fromName} is calling`,
    tag: callId ? `walltap-call-${callId}` : "walltap-call",
    type: "call",
    url: callId ? `/?n=call&callId=${encodeURIComponent(callId)}` : "/?n=call",
    renotify: true,
    requireInteraction: true
  }, { ttl: 30, urgency: "high" });
  if (logEvent) await logEvent("notification_sent", targetUserId, { type: "call", call_id: callId });
}

async function runDigestOnce(supabase, logEvent, at = new Date()) {
  if (!hasVapid() || !supabase) return { ok: false, sent: 0 };
  // get users with push subs and digest enabled
  const { data: prefRows } = await supabase.from("notification_prefs").select("*").eq("digest", true);
  const prefsList = (prefRows || []).map(p => ({ ...defaultPrefs(p.user_id), ...p }));
  let sent = 0;
  for (const prefs of prefsList) {
    try {
      if ((prefs.ignored_digests || 0) >= 3) continue;
      if (isQuietHours(prefs, at)) continue;
      const lastSeen = prefs.last_seen_at ? new Date(prefs.last_seen_at).getTime() : 0;
      if (!lastSeen) continue; // never seen = don't nag
      if (at.getTime() - lastSeen < DIGEST_GAP_MS) continue;
      const lastDigest = prefs.last_digest_at ? new Date(prefs.last_digest_at).getTime() : 0;
      if (lastDigest && (at.getTime() - lastDigest) < DIGEST_GAP_MS) continue;

      // count new posts since last_seen_at (public + rooms the user belongs to)
      const { data: memRows } = await supabase.from("room_members").select("room_id").eq("user_id", prefs.user_id);
      const roomIds = new Set((memRows || []).map(r => r.room_id).filter(Boolean));
      const { data: rows } = await supabase
        .from("posts")
        .select("id, author_id, room_id, timestamp, deleted_at")
        .is("deleted_at", null)
        .gt("timestamp", lastSeen);
      const n = (rows || []).filter(p => {
        if (p.author_id === prefs.user_id) return false;
        const rid = p.room_id || null;
        return rid ? roomIds.has(rid) : true;
      }).length;
      if (n <= 0) continue;

      // has subscription?
      const subs = await listSubscriptions(supabase, prefs.user_id);
      if (!subs.length) continue;

      await sendToUser(supabase, prefs.user_id, {
        title: "Walltap",
        body: `${n} new message${n === 1 ? "" : "s"} on Walltap — see what you missed`,
        tag: "walltap-digest",
        type: "digest",
        url: "/?n=digest",
        renotify: false
      });
      await supabase.from("notification_prefs").upsert({
        user_id: prefs.user_id,
        last_digest_at: at.toISOString(),
        ignored_digests: (prefs.ignored_digests || 0) + 1,
        updated_at: at.toISOString()
      }, { onConflict: "user_id" });
      if (logEvent) await logEvent("digest_sent", prefs.user_id, { count: n });
      sent++;
    } catch (_) { /* never break the loop */ }
  }
  return { ok: true, sent };
}

function startDigestJob(supabase, logEvent) {
  const timer = setInterval(() => {
    runDigestOnce(supabase, logEvent).catch(() => {});
  }, DIGEST_CHECK_MS);
  if (timer.unref) timer.unref();
  return timer;
}

async function markSeen(supabase, userId, { force } = {}) {
  // throttled by caller; DB write
  const now = nowIso();
  const { data: existing } = await supabase.from("notification_prefs").select("last_seen_at").eq("user_id", userId).maybeSingle();
  if (!force && existing && existing.last_seen_at) {
    const t = new Date(existing.last_seen_at).getTime();
    if (Number.isFinite(t) && (Date.now() - t) < 5 * 60 * 1000) {
      // still reset ignored_digests on explicit visit? only on force
      return existing;
    }
  }
  const row = { user_id: userId, last_seen_at: now, updated_at: now, ignored_digests: 0 };
  await supabase.from("notification_prefs").upsert(row, { onConflict: "user_id" });
  return existing;
}

module.exports = {
  BATCH_MS,
  MAX_SUBS_PER_USER,
  SEEN_RECENT_MS,
  DIGEST_GAP_MS,
  DIGEST_CHECK_MS,
  isQuietHours,
  defaultPrefs,
  normalizePrefs,
  extractMentions,
  getPrefs,
  upsertPrefs,
  saveSubscription,
  removeSubscription,
  listSubscriptions,
  sendToUser,
  notifyNewPost,
  notifyIncomingCall,
  runDigestOnce,
  startDigestJob,
  markSeen,
  enqueueNotification,
  flushQueue,
  _queues: queues
};
