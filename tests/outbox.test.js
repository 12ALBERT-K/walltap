// Unit tests for the browser outbox helpers. A tiny fake IndexedDB keeps these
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

test("helpers produce UUIDs, bounded backoff and permanent-status decisions", () => {
  assert.match(outbox.newId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(outbox.backoffDelay(1), 1000);
  assert.equal(outbox.backoffDelay(20), 5 * 60 * 1000);
  assert.equal(outbox.isPermanentStatus(400), true);
  assert.equal(outbox.isPermanentStatus(401), false);
  assert.equal(outbox.isPermanentStatus(429), false);
  assert.equal(outbox.isPermanentStatus(500), false);
});

test("flush sends due posts in order, keeps retries and drops permanent failures", async () => {
  stores.set("posts", new Map());
  const me = "user-1";
  const a = await outbox.enqueue({ id: "a", authorId: me, text: "first", createdAt: 10 });
  const b = await outbox.enqueue({ id: "b", authorId: me, text: "second", createdAt: 20 });
  await outbox.put({ ...b, nextAttemptAt: Date.now() + 60000 });
  const c = await outbox.enqueue({ id: "c", authorId: me, text: "third", createdAt: 30 });
  const e = await outbox.enqueue({ id: "e", authorId: me, text: "bad", createdAt: 35 });
  const other = await outbox.enqueue({ id: "d", authorId: "user-2", text: "other", createdAt: 40 });

  const seen = [];
  const sent = await outbox.flush(async (item) => {
    seen.push(item.id);
    if (item.id === "e") {
      const err = new Error("bad request");
      err.permanent = true;
      throw err;
    }
    if (item.id === "a") throw new Error("temporary network failure");
    return { id: item.id };
  }, item => item.authorId === me);

  assert.equal(sent, 1);
  assert.deepEqual(seen, ["a", "c", "e"]);
  assert.equal(b.id, "b");
  assert.equal(other.id, "d");
  assert.equal(await outbox.get("c"), undefined);
  assert.equal(await outbox.get("e"), undefined);
  const retried = await outbox.get("a");
  assert.equal(retried.attempts, 1);
  assert.ok(retried.nextAttemptAt > Date.now());
  assert.match(retried.lastError, /temporary/);
  assert.ok(events.includes("walltap:outbox-change"));
});

test("enqueue normalizes files for structured cloning", async () => {
  stores.set("posts", new Map());
  const blob = { name: "photo.jpg", type: "image/jpeg", size: 12 };
  const item = await outbox.enqueue({ text: "hi", files: [blob] });
  assert.equal(item.files[0].name, "photo.jpg");
  assert.equal(item.files[0].blob, blob);
  assert.equal(item.id.length, 36);
});
