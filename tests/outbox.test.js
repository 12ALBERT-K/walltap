// Unit tests for the browser outbox reducer. A tiny fake IndexedDB keeps these
// tests deterministic without a browser or Supabase connection.
const test = require("node:test");
const assert = require("node:assert/strict");

const stores = new Map();
const events = [];

function fakeDb() {
  const map = stores.get("posts") || new Map();
  stores.set("posts", map);
  const store = {
    put(item) { map.set(item.id, structuredClone(item)); return { result: undefined }; },
    get(id) { return { result: map.has(id) ? structuredClone(map.get(id)) : undefined }; },
    getAll() { return { result: [...map.values()].map(v => structuredClone(v)) }; },
    delete(id) { map.delete(id); return { result: undefined }; },
  };
  return {
    objectStoreNames: { contains: () => true },
    createObjectStore() {},
    transaction() {
      const tx = { objectStore: () => store, error: null };
      setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 0);
      return tx;
    },
    close() {},
  };
}

globalThis.indexedDB = {
  open() {
    const req = {};
    setTimeout(() => {
      req.result = fakeDb();
      if (req.onupgradeneeded) req.onupgradeneeded();
      if (req.onsuccess) req.onsuccess();
    }, 0);
    return req;
  },
};
globalThis.CustomEvent = class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } };
globalThis.dispatchEvent = (event) => { events.push(event.type); };

const outbox = require("../public/outbox.js");
const NOW = Date.now();
const fresh = (offset = 0) => NOW - offset;

test("helpers produce UUIDs, bounded backoff, expiry and permanent-status decisions", () => {
  assert.match(outbox.newId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(outbox.backoffDelay(1), 1000);
  assert.equal(outbox.backoffDelay(2), 2000);
  assert.equal(outbox.backoffDelay(20), 30 * 1000);
  assert.equal(outbox.MAX_AGE_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(outbox.MAX_BYTES, 20 * 1024 * 1024);
  assert.equal(outbox.isExpired({ createdAt: NOW - outbox.MAX_AGE_MS - 1 }, NOW), true);
  assert.equal(outbox.isExpired({ createdAt: NOW - 1000 }, NOW), false);
  assert.equal(outbox.itemBytes({ text: "abc", files: [{ size: 10 }] }), 13);
  assert.equal(outbox.isPermanentStatus(400), true);
  assert.equal(outbox.isPermanentStatus(401), false);
  assert.equal(outbox.isPermanentStatus(408), false);
  assert.equal(outbox.isPermanentStatus(409), false);
  assert.equal(outbox.isPermanentStatus(429), false);
  assert.equal(outbox.isPermanentStatus(500), false);
});

test("flush sends due posts in order, keeps retries and retains permanent failures", async () => {
  stores.set("posts", new Map());
  events.length = 0;
  const me = "user-1";
  await outbox.enqueue({ id: "a", authorId: me, text: "first", createdAt: fresh(40) });
  const b = await outbox.enqueue({ id: "b", authorId: me, text: "second", createdAt: fresh(30) });
  await outbox.put({ ...b, nextAttemptAt: NOW + 60000 });
  await outbox.enqueue({ id: "c", authorId: me, text: "third", createdAt: fresh(20) });
  await outbox.enqueue({ id: "e", authorId: me, text: "bad", createdAt: fresh(10) });
  await outbox.enqueue({ id: "d", authorId: "user-2", text: "other", createdAt: fresh(5) });

  const seen = [];
  const result = await outbox.flush(async (item) => {
    seen.push(item.id);
    if (item.id === "e") {
      const err = new Error("bad request");
      err.permanent = true;
      throw err;
    }
    if (item.id === "a") throw new Error("temporary network failure");
    return { id: item.id };
  }, { filter: item => item.authorId === me });

  assert.deepEqual(result, { sent: 1, failed: 1, pending: 2 });
  assert.deepEqual(seen, ["a", "c", "e"]);
  assert.equal((await outbox.get("b")).id, "b");
  assert.equal((await outbox.get("d")).id, "d");
  assert.equal(await outbox.get("c"), undefined);
  const failedItem = await outbox.get("e");
  assert.equal(failedItem.failed, true);
  assert.ok(failedItem.nextAttemptAt > Date.now());
  const retried = await outbox.get("a");
  assert.equal(retried.attempts, 1);
  assert.ok(retried.nextAttemptAt > Date.now());
  assert.match(retried.lastError, /temporary/);
  assert.ok(events.includes("walltap:outbox-change"));
  assert.ok(events.includes("walltap:outbox-failed"));
});

test("flush honors Retry-After and expires items older than seven days", async () => {
  stores.set("posts", new Map());
  events.length = 0;
  await outbox.enqueue({ id: "busy", authorId: "u", text: "busy", createdAt: fresh(1000) });
  await outbox.enqueue({ id: "old", authorId: "u", text: "old", createdAt: fresh(outbox.MAX_AGE_MS + 1000) });

  const result = await outbox.flush(async (item) => {
    const err = new Error("rate limited");
    err.retryAfterMs = 120000;
    throw err;
  });
  assert.deepEqual(result, { sent: 0, failed: 1, pending: 1 });
  const busy = await outbox.get("busy");
  assert.ok(busy.nextAttemptAt > Date.now() + 119000);
  assert.equal(await outbox.get("old"), undefined);
  assert.ok(events.some(type => type === "walltap:outbox-failed"));
});

test("enqueue enforces a 20 MB cap scoped to the current user", async () => {
  stores.set("posts", new Map());
  await outbox.enqueue({
    id: "foreign",
    authorId: "other",
    text: "",
    files: [{ name: "big", blob: { size: outbox.MAX_BYTES } }],
  });
  const item = await outbox.enqueue({ authorId: "me", text: "small", createdAt: fresh() });
  assert.equal(item.kind, "post");
  await assert.rejects(
    outbox.enqueue({ authorId: "me", text: "", files: [{ name: "too-big", blob: { size: outbox.MAX_BYTES } }] }),
    err => err.code === "OUTBOX_FULL"
  );
  assert.equal(await outbox.totalBytes("me"), 5);
  assert.equal(await outbox.count(i => i.authorId === "me"), 1);
});

test("prune and removeByUser are keyed by user and cover queued erases", async () => {
  stores.set("posts", new Map());
  await outbox.enqueue({ id: "mine-post", authorId: "me", text: "mine", createdAt: fresh() });
  await outbox.enqueueDelete({ id: "mine-delete", postId: "p1", authorId: "me", createdAt: fresh() });
  await outbox.enqueue({ id: "theirs", authorId: "other", text: "theirs", createdAt: fresh() });
  await outbox.enqueue({ id: "stale", authorId: "me", text: "stale", createdAt: fresh(outbox.MAX_AGE_MS + 1) });

  assert.equal(await outbox.prune({ userId: "me" }), 2); // stale + foreign
  assert.equal(await outbox.get("stale"), undefined);
  assert.equal(await outbox.get("theirs"), undefined);
  assert.equal((await outbox.get("mine-post")).id, "mine-post");

  assert.equal(await outbox.removeByUser("me"), 2); // post + delete
  assert.equal(await outbox.count(), 0);
});

test("flushDeletes replays only queued erases with the same filter rules", async () => {
  stores.set("posts", new Map());
  await outbox.enqueue({ id: "post", authorId: "me", text: "hi", createdAt: fresh() });
  await outbox.enqueueDelete({ id: "erase", postId: "p1", authorId: "me", createdAt: fresh() });
  await outbox.enqueueDelete({ id: "foreign-erase", postId: "p2", authorId: "other", createdAt: fresh() });

  const seen = [];
  const result = await outbox.flushDeletes(async item => {
    seen.push(item.id);
    return { ok: true };
  }, { filter: item => item.authorId === "me" });

  assert.deepEqual(result, { sent: 1, failed: 0, pending: 0 });
  assert.deepEqual(seen, ["erase"]);
  assert.equal(await outbox.get("erase"), undefined);
  assert.equal((await outbox.get("foreign-erase")).id, "foreign-erase");
  assert.equal((await outbox.get("post")).id, "post");
});

test("enqueue normalizes files for structured cloning", async () => {
  stores.set("posts", new Map());
  const blob = { name: "photo.jpg", type: "image/jpeg", size: 12 };
  const item = await outbox.enqueue({ text: "hi", files: [blob] });
  assert.equal(item.files[0].name, "photo.jpg");
  assert.equal(item.files[0].blob, blob);
  assert.equal(item.id.length, 36);
});
