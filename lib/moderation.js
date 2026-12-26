// Pure validation helpers shared by server.js and the unit tests.
// No message text, notes or user identifiers are logged here.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_FORWARD_TARGETS = 5;
const MAX_PINNED_PER_ROOM = 3;
const MAX_REPORT_NOTE = 300;
const REPORT_REASONS = new Set(["spam", "harassment", "sexual_content", "violence", "other"]);

// null = the public board; UUIDs = rooms. Returns null on success or an error string.
function validateForwardTargets(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_FORWARD_TARGETS) {
    return `Choose 1 to ${MAX_FORWARD_TARGETS} destinations.`;
  }
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (item !== null) {
      if (typeof item !== "string" || !UUID_RE.test(item)) return "Invalid destination.";
    }
    const key = item === null ? "public" : item.toLowerCase();
    if (seen.has(key)) return "Duplicate destination.";
    seen.add(key);
    out.push(item === null ? null : item.toLowerCase());
  }
  return { targets: out };
}

// Returns null on success or an error string.
function validateReportInput(raw) {
  const body = raw || {};
  const reason = String(body.reason || "").trim().toLowerCase();
  if (!REPORT_REASONS.has(reason)) return "Choose a valid reason.";
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > MAX_REPORT_NOTE) return `Note must be ${MAX_REPORT_NOTE} characters or fewer.`;
  return { reason, note };
}

// Optional auto-hide: 0 (or unset) disables it; otherwise N distinct pending reports.
function autoHideThreshold(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function shouldAutoHide(pendingCount, threshold) {
  const cap = autoHideThreshold(threshold);
  return cap > 0 && pendingCount >= cap;
}

module.exports = {
  UUID_RE,
  MAX_FORWARD_TARGETS,
  MAX_PINNED_PER_ROOM,
  MAX_REPORT_NOTE,
  REPORT_REASONS,
  validateForwardTargets,
  validateReportInput,
  autoHideThreshold,
  shouldAutoHide
};
