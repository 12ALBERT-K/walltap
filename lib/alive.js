// Phase 2C helpers: typing throttling/presence, muted rooms, read-receipt
// privacy, and coarse last-seen. Pure functions so server decisions stay
// easy to reason about and test. No message content or secrets touched here.

const TYPING_THROTTLE_MS = 1500;
const TYPING_TTL_MS = 5000;
const PRESENCE_WINDOW_MS = 6 * 60 * 1000; // covers markSeen's 5-minute throttle
const MUTE_FOREVER_UNTIL = '9999-12-31T23:59:59.000Z';
const MUTE_DURATIONS = {
  '8h': 8 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '1week': 7 * 24 * 60 * 60 * 1000,
};

function pruneTyping(map, now = Date.now(), ttl = TYPING_TTL_MS) {
  for (const [key, ts] of map) {
    if (!Number.isFinite(ts) || now - ts > ttl) map.delete(key);
  }
  return map;
}

function isTypingThrottled(map, key, now = Date.now(), throttle = TYPING_THROTTLE_MS) {
  const prev = map.get(key) || 0;
  return Number.isFinite(prev) && now - prev < throttle;
}

function hasRecentOtherTyping(map, roomId, userId, now = Date.now(), ttl = TYPING_TTL_MS) {
  const prefix = `${roomId}:`;
  for (const [key, ts] of map) {
    if (!key.startsWith(prefix)) continue;
    if (key.endsWith(`:${userId}`)) continue;
    if (Number.isFinite(ts) && now - ts <= ttl) return true;
  }
  return false;
}

// A member counts as online if they typed recently or their last_seen_at is
// recent AND they have not opted out of sharing last seen.
function hasRecentlySeenMember(prefsRows, excludedUserId, now = Date.now(), windowMs = PRESENCE_WINDOW_MS) {
  for (const row of (prefsRows || [])) {
    if (!row || !row.user_id || row.user_id === excludedUserId) continue;
    if (row.last_seen_visible === false) continue;
    const t = row.last_seen_at ? Date.parse(row.last_seen_at) : NaN;
    if (Number.isFinite(t) && now - t <= windowMs) return true;
  }
  return false;
}

function isMuted(member, now = Date.now()) {
  if (!member || !member.muted_until) return false;
  if (member.muted_until === MUTE_FOREVER_UNTIL) return true;
  const t = Date.parse(member.muted_until);
  return !Number.isFinite(t) || t > now;
}

function mutedUserIds(members, now = Date.now()) {
  const ids = new Set();
  for (const m of (members || [])) {
    if (isMuted(m, now)) ids.add(m.user_id);
  }
  return ids;
}

function muteUntilFromDuration(duration, now = Date.now()) {
  const d = String(duration || '').trim().toLowerCase();
  if (d === '8h') return new Date(now + MUTE_DURATIONS['8h']).toISOString();
  if (MUTE_DURATIONS[d]) return new Date(now + MUTE_DURATIONS[d]).toISOString();
  if (d === 'always' || d === 'forever' || d === 'indefinitely') return MUTE_FOREVER_UNTIL;
  return null;
}

function coarseLastSeen(iso, now = Date.now()) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const day = (x) => `${x.getUTCFullYear()}-${x.getUTCMonth()}-${x.getUTCDate()}`;
  if (day(d) === day(new Date(now))) return 'today';
  if (day(d) === day(new Date(now - 24 * 60 * 60 * 1000))) return 'yesterday';
  return 'earlier';
}

// Receipts and last-seen are mutual: if either side opted out, neither sees
// the other's receipt / coarse last seen.
function canShareReadReceipt(viewerPrefs, targetPrefs) {
  return (viewerPrefs || {}).read_receipts !== false &&
         (targetPrefs || {}).read_receipts !== false;
}

function canSeeLastSeen(viewerPrefs, targetPrefs) {
  return (viewerPrefs || {}).last_seen_visible !== false &&
         (targetPrefs || {}).last_seen_visible !== false;
}

function shouldBroadcastRead(enabled, senderPrefs, otherPrefsList) {
  if (!enabled) return false;
  if ((senderPrefs || {}).read_receipts === false) return false;
  return !(otherPrefsList || []).some(p => (p || {}).read_receipts === false);
}

module.exports = {
  TYPING_THROTTLE_MS,
  TYPING_TTL_MS,
  PRESENCE_WINDOW_MS,
  MUTE_FOREVER_UNTIL,
  pruneTyping,
  isTypingThrottled,
  hasRecentOtherTyping,
  hasRecentlySeenMember,
  isMuted,
  mutedUserIds,
  muteUntilFromDuration,
  coarseLastSeen,
  canShareReadReceipt,
  canSeeLastSeen,
  shouldBroadcastRead,
};
