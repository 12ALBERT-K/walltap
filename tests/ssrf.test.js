const test = require("node:test");
const assert = require("node:assert/strict");
const ssrf = require("../lib/ssrf");

test("SSRF blocks private/loopback/link-local/metadata IPs", async () => {
  const blocked = [
    "https://127.0.0.1/hook",
    "https://10.0.0.5/hook",
    "https://172.16.0.1/hook",
    "https://192.168.1.2/hook",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/hook",
    "https://localhost/hook",
  ];
  for (const url of blocked) {
    await assert.rejects(() => ssrf.assertSafeWebhookUrl(url), /not allowed|Invalid URL|Only https/);
  }
});

test("SSRF blocks non-https, credentials, redirects target validation, and DNS rebinding", async () => {
  await assert.rejects(() => ssrf.assertSafeWebhookUrl("http://example.com/hook"), /Only https/);
  await assert.rejects(() => ssrf.assertSafeWebhookUrl("https://user:pass@example.com/hook"), /credentials/);

  // DNS resolves to private IP
  await assert.rejects(() => ssrf.assertSafeWebhookUrl("https://example.com/hook", {
    lookup: async () => [{ address: "10.0.0.1", family: 4 }]
  }), /not allowed/);

  // DNS rebinding: public on first check is not enough if connect-time check sees private.
  let calls = 0;
  const rebindingLookup = async () => {
    calls++;
    return calls === 1
      ? [{ address: "93.184.216.34", family: 4 }]
      : [{ address: "127.0.0.1", family: 4 }];
  };
  await assert.rejects(() => ssrf.safeFetch("https://example.com/hook", { method: "POST", body: "{}" }, {
    lookup: rebindingLookup, timeoutMs: 1000, maxBytes: 1024
  }), /not allowed/);
});

test("SSRF allows public https and safeFetch blocks redirects", async () => {
  await assert.doesNotReject(() => ssrf.assertSafeWebhookUrl("https://example.com/hook", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }]
  }));

  const originalFetch = global.fetch;
  global.fetch = async () => new Response("", { status: 302, headers: { location: "http://127.0.0.1/" } });
  try {
    await assert.rejects(() => ssrf.safeFetch("https://example.com/hook", { method: "POST", body: "{}" }, {
      lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      timeoutMs: 1000,
      maxBytes: 1024,
    }), /redirects are not allowed/);
  } finally {
    global.fetch = originalFetch;
  }
});

test("webhook HMAC signs and verifies with timestamp tolerance", () => {
  const secret = "test-secret";
  const body = JSON.stringify({ hello: "world" });
  const ts = Date.now();
  const sig = ssrf.signWebhook(secret, ts, body);
  assert.equal(ssrf.verifyWebhook(secret, ts, body, sig, 60_000), true);
  assert.equal(ssrf.verifyWebhook(secret, ts, body + "x", sig, 60_000), false);
  assert.equal(ssrf.verifyWebhook(secret, ts - 10 * 60 * 1000, body, sig, 60_000), false); // stale
  assert.equal(ssrf.verifyWebhook("wrong", ts, body, sig, 60_000), false);
});
