// Walltap offline outbox.
//
// Stores failed/offline posts in IndexedDB and replays them with the same client
// UUID. The server's POST /api/posts idempotency check turns a retry into the
// original post instead of a duplicate, so a flaky connection cannot double-post.
(function (global) {
  "use strict";

  const DB_NAME = "walltap-outbox";
  const DB_VERSION = 1;
  const STORE = "posts";

  function newId() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = Math.floor(Math.random() * 16);
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
  const MAX_BYTES = 20 * 1024 * 1024;

  // Retry quickly at first, then back off to 30 seconds.
  function backoffDelay(attempt) {
    return Math.min(30 * 1000, 1000 * Math.pow(2, Math.min(Math.max(attempt - 1, 0), 10)));
  }

  // 401/429/5xx are worth retrying after the token refreshes or the server
  // recovers. Other 4xx responses mean the request itself will never succeed.
  function isPermanentStatus(status) {
    return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 409 && status !== 429;
  }

  function itemBytes(item) {
    let total = (item && item.text ? String(item.text).length : 0);
    for (const f of ((item && item.files) || [])) total += Number(f.size || (f.blob && f.blob.size) || 0);
    return total;
  }

  function isExpired(item, now) {
    return (Number(now || Date.now()) - Number((item && item.createdAt) || 0)) > MAX_AGE_MS;
  }

  function open() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error("IndexedDB is unavailable."));
        return;
      }
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Could not open outbox."));
    });
  }

  function run(mode, fn) {
    return open().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      let result;
      try {
        result = fn(store);
      } catch (err) {
        tx.abort();
        reject(err);
        return;
      }
      tx.oncomplete = () => {
        db.close();
        resolve(result && typeof result === "object" && "result" in result ? result.result : result);
      };
      tx.onerror = () => { db.close(); reject(tx.error || new Error("Outbox transaction failed.")); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error("Outbox transaction aborted.")); };
    }));
  }

  function emit(type, detail) {
    if (typeof global.dispatchEvent !== "function" || typeof global.CustomEvent !== "function") return;
    try { global.dispatchEvent(new global.CustomEvent(type, { detail })); } catch (_) {}
  }

  function emitChange() { emit("walltap:outbox-change", {}); }

  async function all() {
    const rows = await run("readonly", (store) => store.getAll());
    return (rows || []).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  }

  async function prune(options) {
    const userId = options && options.userId;
    const now = Number((options && options.now) || Date.now());
    const rows = await all();
    let removed = 0;
    for (const item of rows) {
      const foreign = userId && item && item.authorId && item.authorId !== userId;
      if (foreign || isExpired(item, now)) {
        await remove(item.id);
        removed++;
      }
    }
    return removed;
  }

  async function removeByUser(userId) {
    if (!userId) return 0;
    const rows = await all();
    let removed = 0;
    for (const item of rows) {
      if (item && item.authorId === userId) { await remove(item.id); removed++; }
    }
    return removed;
  }

  async function totalBytes(userId) {
    const rows = await all();
    return rows.reduce((n, item) => {
      if (userId && item && item.authorId && item.authorId !== userId) return n;
      return n + itemBytes(item);
    }, 0);
  }

  async function get(id) {
    return run("readonly", (store) => store.get(id));
  }

  async function put(item) {
    await run("readwrite", (store) => store.put(item));
    emitChange();
    return item;
  }

  async function remove(id) {
    await run("readwrite", (store) => store.delete(id));
    emitChange();
  }

  async function update(id, patch) {
    const item = await get(id);
    if (!item) return null;
    return put({ ...item, ...patch });
  }

  function baseItem(data, kind) {
    return {
      id: data.id || newId(),
      kind,
      roomId: data.roomId || null,
      authorId: data.authorId || null,
      createdAt: Number(data.createdAt) || Date.now(),
      attempts: 0,
      nextAttemptAt: 0,
      lastError: "",
      failed: false,
    };
  }

  async function enqueue(data) {
    const item = {
      ...baseItem(data, "post"),
      text: String(data.text || ""),
      replyTo: data.replyTo || null,
      files: (data.files || []).map((f) => ({
        name: f.name,
        type: f.type || f.mimetype || "application/octet-stream",
        size: f.size || (f.blob && f.blob.size) || 0,
        blob: f.blob || f,
      })),
    };
    const nextBytes = await totalBytes(item.authorId) + itemBytes(item);
    if (nextBytes > MAX_BYTES) {
      const err = new Error("Offline queue is full (20 MB limit). Send or clear queued messages first.");
      err.code = "OUTBOX_FULL";
      throw err;
    }
    return put(item);
  }

  // Erases are queued as their own small item so an offline delete is not lost.
  async function enqueueDelete(data) {
    const item = { ...baseItem(data, "delete"), postId: data.postId };
    return put(item);
  }

  async function count(filter) {
    const rows = await all();
    return typeof filter === "function" ? rows.filter(filter).length : rows.length;
  }

  // `send` receives one item and must resolve when it succeeded. Throw to keep
  // the item for a later retry; set err.permanent to mark it failed. A 429 can
  // supply err.retryAfterMs, which takes precedence over the normal backoff.
  async function runFlush(send, options, kind) {
    const opts = typeof options === "function" ? { filter: options } : (options || {});
    if (global.navigator && global.navigator.onLine === false) return { sent: 0, failed: 0, pending: 0 };
    const rows = await all();
    const now = Date.now();
    let sent = 0;
    let failed = 0;
    let pending = 0;
    for (const item of rows) {
      if (!!(item && item.kind === "delete") !== (kind === "delete")) continue;
      if (typeof opts.filter === "function" && !opts.filter(item)) continue;
      if (isExpired(item, now)) {
        await remove(item.id);
        emit("walltap:outbox-failed", { item, error: "Queued message expired." });
        failed++;
        continue;
      }
      if (item && item.failed) { failed++; continue; }
      if (Number(item.nextAttemptAt || 0) > now) { pending++; continue; }
      try {
        const result = await send(item);
        await remove(item.id);
        sent++;
        emit("walltap:outbox-sent", { item, post: result, result });
      } catch (err) {
        const attempts = Number(item.attempts || 0) + 1;
        const retryAfterMs = Math.max(0, Number(err && err.retryAfterMs) || 0);
        if (err && err.permanent) {
          await put({ ...item, attempts, failed: true, lastError: (err && err.message) || String(err), nextAttemptAt: Number.MAX_SAFE_INTEGER });
          failed++;
          emit("walltap:outbox-failed", { item, error: (err && err.message) || String(err), permanent: true });
          continue;
        }
        await put({
          ...item,
          attempts,
          nextAttemptAt: Date.now() + Math.max(backoffDelay(attempts), retryAfterMs),
          lastError: (err && err.message) || String(err),
        });
        pending++;
      }
    }
    return { sent, failed, pending };
  }

  async function flush(send, options) { return runFlush(send, options, "post"); }
  async function flushDeletes(send, options) { return runFlush(send, options, "delete"); }

  const api = {
    DB_NAME,
    MAX_AGE_MS,
    MAX_BYTES,
    newId,
    backoffDelay,
    isPermanentStatus,
    itemBytes,
    isExpired,
    all,
    prune,
    removeByUser,
    totalBytes,
    get,
    put,
    update,
    remove,
    enqueue,
    enqueueDelete,
    count,
    flush,
    flushDeletes,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.WalltapOutbox = api;
})(typeof window !== "undefined" ? window : globalThis);
