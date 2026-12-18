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

  // Retry quickly at first, then back off to five minutes. Store nextAttemptAt
  // so a reload does not immediately hammer the server with every failed post.
  function backoffDelay(attempt) {
    return Math.min(5 * 60 * 1000, 1000 * Math.pow(2, Math.min(Math.max(attempt - 1, 0), 9)));
  }

  // 401/429/5xx are worth retrying after the token refreshes or the server
  // recovers. Other 4xx responses mean the request itself will never succeed.
  function isPermanentStatus(status) {
    return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 409 && status !== 429;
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

  async function enqueue(data) {
    const item = {
      id: data.id || newId(),
      text: String(data.text || ""),
      roomId: data.roomId || null,
      replyTo: data.replyTo || null,
      authorId: data.authorId || null,
      files: (data.files || []).map((f) => ({
        name: f.name,
        type: f.type || f.mimetype || "application/octet-stream",
        size: f.size || 0,
        blob: f.blob || f,
      })),
      createdAt: Number(data.createdAt) || Date.now(),
      attempts: 0,
      nextAttemptAt: 0,
      lastError: "",
    };
    return put(item);
  }

  async function count(filter) {
    const rows = await all();
    return typeof filter === "function" ? rows.filter(filter).length : rows.length;
  }

  // `send` receives one item and must resolve with the created post. Throw to
  // keep the item for a later retry; set err.permanent to drop it.
  async function flush(send, filter) {
    if (global.navigator && global.navigator.onLine === false) return 0;
    const rows = await all();
    const due = rows.filter((item) => {
      if (typeof filter === "function" && !filter(item)) return false;
      return Number(item.nextAttemptAt || 0) <= Date.now();
    });
    let sent = 0;
    for (const item of due) {
      try {
        const post = await send(item);
        await remove(item.id);
        sent++;
        emit("walltap:outbox-sent", { item, post });
      } catch (err) {
        if (err && err.permanent) {
          await remove(item.id);
          emit("walltap:outbox-failed", { item, error: err.message || String(err) });
          continue;
        }
        const attempts = Number(item.attempts || 0) + 1;
        await put({
          ...item,
          attempts,
          nextAttemptAt: Date.now() + backoffDelay(attempts),
          lastError: (err && err.message) || String(err),
        });
      }
    }
    return sent;
  }

  const api = {
    newId,
    backoffDelay,
    isPermanentStatus,
    all,
    get,
    put,
    update,
    remove,
    enqueue,
    count,
    flush,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.WalltapOutbox = api;
})(typeof window !== "undefined" ? window : globalThis);
