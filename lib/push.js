const webpush = require("web-push");

const VAPID_PUBLIC  = process.env.VAPID_PUBLIC_KEY  || "";
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || "";
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@example.com";

let configured = false;
function ensureConfigured() {
  if (configured || !VAPID_PUBLIC || !VAPID_PRIVATE) return configured;
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
  configured = true;
  return true;
}

function hasVapid() {
  return Boolean(VAPID_PUBLIC && VAPID_PRIVATE);
}

function getPublicKey() {
  return VAPID_PUBLIC;
}

function isAllowedEndpoint(endpoint) {
  try {
    const u = new URL(String(endpoint || ""));
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return (
      host.endsWith(".push.services.mozilla.com") ||
      host === "fcm.googleapis.com" ||
      host.endsWith(".fcm.googleapis.com") ||
      host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com") ||
      host === "updates.push.services.mozilla.com" ||
      host.endsWith(".googleapis.com")
    );
  } catch (_) {
    return false;
  }
}

async function sendPush(subscription, payload, options = {}) {
  if (!ensureConfigured()) return { ok: false, skipped: true };
  try {
    const opts = {};
    if (options.ttl) opts.TTL = options.ttl;
    if (options.urgency) opts.urgency = options.urgency;
    await webpush.sendNotification(subscription, JSON.stringify(payload), opts);
    return { ok: true };
  } catch (err) {
    const status = err && err.statusCode;
    return { ok: false, status, error: err };
  }
}

module.exports = { hasVapid, getPublicKey, isAllowedEndpoint, sendPush };
