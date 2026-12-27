const dns = require("dns").promises;
const net = require("net");
const crypto = require("crypto");

function normalizeIp(ip) {
  if (typeof ip !== "string") return "";
  let v = ip.trim().toLowerCase();
  if (v.startsWith("[") && v.endsWith("]")) v = v.slice(1, -1);
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) v = mapped[1];
  return v;
}

function ipv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const v = Number(p);
    if (v < 0 || v > 255) return null;
    n = (n << 8) + v;
  }
  return n >>> 0;
}

function inCidr4(ip, base, bits) {
  const n = ipv4ToInt(ip);
  const b = ipv4ToInt(base);
  if (n === null || b === null) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (n & mask) === (b & mask);
}

function isPrivateIp(raw) {
  const ip = normalizeIp(raw);
  if (!ip) return true;
  const v = net.isIP(ip);
  if (v === 4) {
    return (
      inCidr4(ip, "0.0.0.0", 8) ||      // "this host"
      inCidr4(ip, "10.0.0.0", 8) ||
      inCidr4(ip, "100.64.0.0", 10) ||   // CGNAT
      inCidr4(ip, "127.0.0.0", 8) ||     // loopback
      inCidr4(ip, "169.254.0.0", 16) ||  // link-local / metadata
      inCidr4(ip, "172.16.0.0", 12) ||
      inCidr4(ip, "192.0.0.0", 24) ||
      inCidr4(ip, "192.0.2.0", 24) ||
      inCidr4(ip, "192.168.0.0", 16) ||
      inCidr4(ip, "198.18.0.0", 15) ||
      inCidr4(ip, "198.51.100.0", 24) ||
      inCidr4(ip, "203.0.113.0", 24) ||
      inCidr4(ip, "224.0.0.0", 4) ||     // multicast
      inCidr4(ip, "240.0.0.0", 4) ||     // reserved
      ip === "255.255.255.255"
    );
  }
  if (v === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // fc00::/7
    if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) return true; // fe80::/10
    if (ip.startsWith("ff")) return true; // multicast
    if (ip.startsWith("2001:db8")) return true; // documentation
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mapped) return isPrivateIp(mapped[1]);
    return false;
  }
  return true;
}

async function assertSafeWebhookUrl(input, opts = {}) {
  const lookup = opts.lookup || dns.lookup;
  let url;
  try { url = new URL(String(input || "").trim()); } catch (_) { throw new Error("Invalid URL."); }
  if (url.protocol !== "https:") throw new Error("Only https webhook URLs are allowed.");
  if (url.username || url.password) throw new Error("Webhook URL must not include credentials.");
  const host = (url.hostname || "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Webhook host is not allowed.");
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error("Webhook host is not allowed.");
    return { url: url.toString(), addresses: [normalizeIp(host)] };
  }
  const results = await lookup(host, { all: true, verbatim: true });
  const addresses = (results || []).map(r => normalizeIp(r && r.address)).filter(Boolean);
  if (!addresses.length) throw new Error("Webhook host could not be resolved.");
  for (const addr of addresses) {
    if (isPrivateIp(addr)) throw new Error("Webhook host is not allowed.");
  }
  return { url: url.toString(), addresses };
}

async function safeFetch(urlString, options = {}, opts = {}) {
  const lookup = opts.lookup || dns.lookup;
  const timeoutMs = Math.max(1, Number(opts.timeoutMs) || 5000);
  const maxBytes = Math.max(1, Number(opts.maxBytes) || 64 * 1024);
  await assertSafeWebhookUrl(urlString, { lookup });
  // Re-check at connect time (DNS rebinding defense).
  const u = new URL(urlString);
  if (!net.isIP(u.hostname)) {
    await assertSafeWebhookUrl(urlString, { lookup });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(u.toString(), {
      method: options.method || "POST",
      headers: options.headers || {},
      body: options.body,
      redirect: "manual",
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new Error("Webhook redirects are not allowed.");
    }
    const reader = res.body && res.body.getReader ? res.body.getReader() : null;
    let received = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += (value ? value.byteLength : 0);
        if (received > maxBytes) throw new Error("Webhook response too large.");
      }
    }
    return { status: res.status, ok: res.ok };
  } finally {
    clearTimeout(timer);
  }
}

function signWebhook(secret, timestamp, rawBody) {
  const ts = String(timestamp);
  const body = typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody ?? "");
  return crypto.createHmac("sha256", String(secret)).update(`${ts}.${body}`).digest("hex");
}

function verifyWebhook(secret, timestamp, rawBody, signature, toleranceMs = 5 * 60 * 1000) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Date.now() - ts) > toleranceMs) return false;
  const expected = signWebhook(secret, ts, rawBody);
  const a = Buffer.from(String(signature || ""), "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = { normalizeIp, isPrivateIp, assertSafeWebhookUrl, safeFetch, signWebhook, verifyWebhook };
