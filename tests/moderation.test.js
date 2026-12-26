const test = require("node:test");
const assert = require("node:assert/strict");
const mod = require("../lib/moderation");

test("validateForwardTargets accepts public board + rooms and rejects invalid input", () => {
  const roomA = "11111111-1111-4111-8111-111111111111";
  const roomB = "22222222-2222-4222-8222-222222222222";
  assert.deepEqual(mod.validateForwardTargets([null, roomA]), { targets: [null, roomA] });
  assert.equal(typeof mod.validateForwardTargets([null, roomA, roomB, null]), "string"); // duplicate public
  assert.equal(typeof mod.validateForwardTargets([roomA, roomA]), "string");
  assert.equal(typeof mod.validateForwardTargets([]), "string");
  assert.equal(typeof mod.validateForwardTargets(Array(6).fill(null)), "string");
  assert.equal(typeof mod.validateForwardTargets(["not-a-uuid"]), "string");
  assert.equal(typeof mod.validateForwardTargets("public"), "string");
});

test("validateReportInput enforces reasons and 300-char note", () => {
  assert.deepEqual(mod.validateReportInput({ reason: "Spam", note: "  " }), { reason: "spam", note: "" });
  assert.deepEqual(mod.validateReportInput({ reason: "harassment", note: "x".repeat(300) }), { reason: "harassment", note: "x".repeat(300) });
  assert.equal(typeof mod.validateReportInput({ reason: "sexual_content", note: "x".repeat(301) }), "string");
  assert.equal(typeof mod.validateReportInput({ reason: "unknown" }), "string");
  assert.equal(typeof mod.validateReportInput({}), "string");
});

test("auto-hide threshold is opt-in and triggers at N distinct pending reports", () => {
  assert.equal(mod.autoHideThreshold(undefined), 0);
  assert.equal(mod.autoHideThreshold("0"), 0);
  assert.equal(mod.autoHideThreshold("-2"), 0);
  assert.equal(mod.autoHideThreshold("3"), 3);
  assert.equal(mod.shouldAutoHide(3, 0), false);
  assert.equal(mod.shouldAutoHide(2, 3), false);
  assert.equal(mod.shouldAutoHide(3, 3), true);
  assert.equal(mod.shouldAutoHide(5, 3), true);
});
