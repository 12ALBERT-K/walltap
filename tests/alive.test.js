const test = require("node:test");
const assert = require("node:assert/strict");
const alive = require("../lib/alive");

test("typing throttle and pruning bound the in-memory map", () => {
  const map = new Map();
  const now = 1_000_000;
  assert.equal(alive.isTypingThrottled(map, "r1:u1", now), false);
  map.set("r1:u1", now);
  assert.equal(alive.isTypingThrottled(map, "r1:u1", now + 1400), true);
  assert.equal(alive.isTypingThrottled(map, "r1:u1", now + 1500), false);

  // Stale entries are removed; fresh ones survive.
  map.set("r1:u2", now);
  map.set("r2:u3", now + 4000);
  alive.pruneTyping(map, now + 6000);
  assert.equal(map.has("r1:u1"), false);
  assert.equal(map.has("r1:u2"), false);
  assert.equal(map.has("r2:u3"), true);
});

test("typing broadcast gate requires another online member", () => {
  const now = 1_000_000;
  const map = new Map();
  assert.equal(alive.hasRecentOtherTyping(map, "r1", "u1", now), false);
  map.set("r1:u1", now);
  assert.equal(alive.hasRecentOtherTyping(map, "r1", "u1", now), false); // self ignored
  map.set("r1:u2", now - 1000);
  assert.equal(alive.hasRecentOtherTyping(map, "r1", "u1", now), true);
  assert.equal(alive.hasRecentOtherTyping(map, "r1", "u1", now + 6000), false);

  // Last-seen presence respects last_seen_visible opt-out.
  const prefs = [
    { user_id: "u2", last_seen_at: new Date(now - 60_000).toISOString(), last_seen_visible: true },
    { user_id: "u3", last_seen_at: new Date(now - 60_000).toISOString(), last_seen_visible: false },
  ];
  assert.equal(alive.hasRecentlySeenMember(prefs, "u1", now), true);
  assert.equal(alive.hasRecentlySeenMember([prefs[1]], "u1", now), false);
  assert.equal(alive.hasRecentlySeenMember(prefs, "u2", now), false); // self excluded
  assert.equal(alive.hasRecentlySeenMember([prefs[0]], "u1", now + 10 * 60_000), false);
});

test("read receipts are mutual: hidden when either side opts out", () => {
  const on = { read_receipts: true };
  const off = { read_receipts: false };
  assert.equal(alive.canShareReadReceipt(on, on), true);
  assert.equal(alive.canShareReadReceipt(off, on), false);
  assert.equal(alive.canShareReadReceipt(on, off), false);
  assert.equal(alive.canShareReadReceipt(off, off), false);

  assert.equal(alive.shouldBroadcastRead(false, on, [on]), false);
  assert.equal(alive.shouldBroadcastRead(true, on, [on]), true);
  assert.equal(alive.shouldBroadcastRead(true, off, [on]), false);
  assert.equal(alive.shouldBroadcastRead(true, on, [on, off]), false);
});

test("last seen is mutual and coarse", () => {
  const on = { last_seen_visible: true };
  const off = { last_seen_visible: false };
  assert.equal(alive.canSeeLastSeen(on, on), true);
  assert.equal(alive.canSeeLastSeen(off, on), false);
  assert.equal(alive.canSeeLastSeen(on, off), false);

  const now = Date.parse("2026-12-26T15:00:00Z");
  assert.equal(alive.coarseLastSeen("2026-12-26T09:00:00Z", now), "today");
  assert.equal(alive.coarseLastSeen("2026-12-25T20:00:00Z", now), "yesterday");
  assert.equal(alive.coarseLastSeen("2026-12-20T20:00:00Z", now), "earlier");
  assert.equal(alive.coarseLastSeen(null, now), null);
});

test("mute durations 8h / 1w / always, unmute, and invalid input", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  const h8 = alive.muteUntilFromDuration("8h", now);
  const w1 = alive.muteUntilFromDuration("1w", now);
  const forever = alive.muteUntilFromDuration("always", now);
  assert.equal(h8, "2026-12-26T20:00:00.000Z");
  assert.equal(w1, "2027-01-02T12:00:00.000Z");
  assert.equal(forever, alive.MUTE_FOREVER_UNTIL);
  assert.equal(alive.muteUntilFromDuration("forever", now), alive.MUTE_FOREVER_UNTIL);
  assert.equal(alive.muteUntilFromDuration("bogus", now), null);
  assert.equal(alive.muteUntilFromDuration("", now), null);

  assert.equal(alive.isMuted({ muted_until: forever }, now + 10 * 365 * 24 * 3600_000), true);
  assert.equal(alive.isMuted({ muted_until: h8 }, now + 9 * 3600_000), false);
  assert.equal(alive.isMuted({ muted_until: null }, now), false);
  assert.equal(alive.isMuted(null, now), false);

  const ids = alive.mutedUserIds([
    { user_id: "u1", muted_until: forever },
    { user_id: "u2", muted_until: "2020-01-01T00:00:00Z" },
    { user_id: "u3", muted_until: new Date(now + 3600_000).toISOString() },
  ], now);
  assert.deepEqual([...ids].sort(), ["u1", "u3"]);
});
