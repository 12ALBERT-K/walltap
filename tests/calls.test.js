const test = require("node:test");
const assert = require("node:assert/strict");
const calls = require("../lib/calls");

const CALL_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CALL_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CALL_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";

function setup() {
  let now = 1_000_000;
  const records = [];
  const timers = new Map();
  let nextTimer = 1;
  const reg = calls.createCallRegistry({
    now: () => now,
    onRecord: (rec) => records.push(rec),
    schedule: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    cancel: (id) => { timers.delete(id); },
  });
  return {
    reg, records, timers,
    advance(ms) {
      now += ms;
      // fire timers due at or before now
      for (const [id, t] of [...timers]) {
        if (t.at <= now) { timers.delete(id); t.fn(); }
      }
    },
    get now() { return now; },
  };
}

test("presence dedupes two tabs of the same user; offline only on last disconnect", () => {
  const before = {
    "alice:tab1": [{ id: U1, name: "alice", deviceId: "d1" }],
    "alice:tab2": [{ id: U1, name: "alice", deviceId: "d2" }],
    "bob:tab1": [{ id: U2, name: "bob", deviceId: "d3" }],
  };
  assert.equal(calls.deviceCount(before, U1), 2);
  const peers = calls.dedupePresence(before, U2);
  assert.deepEqual([...peers.entries()], [[U1, "alice"]]); // self excluded

  // One tab of alice closes: still online, count drops to 1.
  const afterFirst = { "alice:tab2": before["alice:tab2"], "bob:tab1": before["bob:tab1"] };
  assert.equal(calls.isLastDeviceGone(before, afterFirst, U1), false);
  assert.equal(calls.dedupePresence(afterFirst, U2).has(U1), true);

  // Last device disconnects: now offline.
  const afterLast = { "bob:tab1": before["bob:tab1"] };
  assert.equal(calls.isLastDeviceGone(afterFirst, afterLast, U1), true);
  assert.equal(calls.dedupePresence(afterLast, U2).has(U1), false);
});

test("30s ring records a missed call exactly once and expires stale callIds", () => {
  const { reg, records, advance } = setup();
  const started = reg.begin(CALL_A, U1, U2);
  assert.equal(started.ok, true);
  assert.equal(started.expiresAt - started.startedAt, calls.RING_MS);

  // Stale duplicate request with the same callId is idempotent (no second push).
  assert.equal(reg.begin(CALL_A, U1, U2).existing, true);
  assert.equal(records.length, 0);

  // At 29s the call is still ringing.
  advance(29_000);
  assert.equal(reg.state(CALL_A, U2).state, "ringing");
  assert.equal(reg.state(CALL_A, U2).remainingMs, 1000);

  // At 30s the server timer records the missed call once.
  advance(1_500);
  assert.equal(records.length, 1);
  assert.equal(records[0].reason, "missed");
  assert.equal(records[0].caller, U1);
  assert.equal(records[0].callee, U2);
  assert.equal(reg.state(CALL_A, U2).state, "ended");

  // A late client "missed" report for the stale callId is ignored, no duplicate.
  assert.equal(reg.event(CALL_A, U2, "missed").stale, true);
  assert.equal(records.length, 1);

  // A brand-new call reusing the expired callId is rejected as stale.
  assert.equal(reg.begin(CALL_A, U1, U3).stale, true);
  assert.equal(reg.state(CALL_A, U1).state, "ended");
});

test("client-reported missed call is recorded once even if server timer fires later", () => {
  const { reg, records, advance } = setup();
  assert.equal(reg.begin(CALL_A, U1, U2).ok, true);
  advance(5_000);
  assert.equal(reg.event(CALL_A, U2, "missed").recorded, true);
  assert.equal(reg.event(CALL_A, U2, "missed").stale, true);
  advance(40_000); // server timer fires, but call is already finalized
  assert.equal(records.length, 1);
  assert.equal(records[0].reason, "missed");
});

test("busy handling blocks a second simultaneous call for either party on any device", () => {
  const { reg, records, advance } = setup();
  assert.equal(reg.begin(CALL_A, U1, U2).ok, true);

  // U1 tries to call U3 from another device while already in CALL_A.
  const b1 = reg.begin(CALL_B, U1, U3);
  assert.equal(b1.busy, true);
  assert.equal(b1.busyCallId, CALL_A);

  // U3 tries to call U2 (callee busy).
  const b2 = reg.begin(CALL_C, U3, U2);
  assert.equal(b2.busy, true);
  assert.equal(b2.busyCallId, CALL_A);
  assert.equal(records.length, 0);

  // After CALL_A ends, both users are free again.
  assert.equal(reg.event(CALL_A, U1, "completed").recorded, true);
  assert.equal(reg.begin(CALL_B, U1, U3).ok, true);
  assert.equal(reg.event(CALL_B, U2, "busy").notFound, true); // U2 not a participant
  assert.equal(reg.event(CALL_B, U3, "completed").recorded, true);
  assert.equal(records.length, 2);
  advance(40_000);
  assert.equal(records.length, 2); // answered calls are never missed
});

test("only caller/callee can read call state or report events", () => {
  const { reg } = setup();
  reg.begin(CALL_A, U1, U2);
  assert.equal(reg.state(CALL_A, U3), null);
  assert.equal(reg.state(CALL_B, U1), null);
  assert.equal(reg.event(CALL_A, U3, "answered").notFound, true);
  assert.equal(reg.event(CALL_A, U3, "declined").notFound, true);
  assert.equal(reg.event(CALL_A, U1, "missed").notFound, true); // callee-only outcome
  assert.equal(reg.event(CALL_A, U1, "nonsense").invalid, true);
  assert.equal(reg.event(CALL_A, U2, "answered").answered, true);
  assert.equal(reg.state(CALL_A, U3), null);
  assert.equal(reg.state(CALL_A, U2).state, "active");
});

test("timeout outcome normalizes to missed and rejected calls do not enter the missed log", () => {
  const { reg, records, advance } = setup();
  reg.begin(CALL_A, U1, U2);
  reg.event(CALL_A, U1, "timeout");
  assert.equal(records[0].reason, "missed");

  reg.begin(CALL_B, U1, U2);
  reg.event(CALL_B, U2, "declined");
  reg.begin(CALL_C, U1, U2);
  reg.event(CALL_C, U2, "busy");
  advance(40_000);
  assert.deepEqual(records.map(r => r.reason), ["missed", "declined", "busy"]);
});
