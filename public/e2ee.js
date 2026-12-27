// Walltap E2EE device keystore (Phase 5 hardening).
// Private keys live only in IndexedDB on this device; crypto primitives come
// from /e2ee-crypto.js (shared with Node tests). No plaintext leaves the device.
(() => {
  const C = window.WalltapE2EECrypto;
  const DB_NAME = "walltap-e2ee";
  const STORE = "keys";
  const DEVICE_KEY = "walltap_device_id";

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbGet(key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbSet(key, val) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function getDeviceId() {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = crypto.randomUUID().replace(/-/g, "").slice(0, 16) + "-dev";
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  }
  function setDeviceId(id) {
    if (!/^[A-Za-z0-9_-]{4,120}$/.test(String(id || ""))) throw new Error("Invalid device id");
    localStorage.setItem(DEVICE_KEY, id);
  }

  async function ensureDeviceKeypair() {
    const existing = await idbGet("device-ecdh");
    if (existing && existing.privateJwk && existing.publicJwk) return existing;
    const kp = await C.generateDeviceKeypair();
    const record = { ...kp, createdAt: Date.now() };
    await idbSet("device-ecdh", record);
    return record;
  }
  async function saveDeviceKeypair(kp) {
    if (!kp || !kp.privateJwk || !kp.publicJwk) throw new Error("Invalid keypair");
    const record = { privateJwk: kp.privateJwk, publicJwk: kp.publicJwk, createdAt: Date.now() };
    await idbSet("device-ecdh", record);
    return record;
  }
  async function exportBackup() {
    const rec = await ensureDeviceKeypair();
    return C.makeBackup(rec, getDeviceId());
  }
  async function importBackup(json) {
    const parsed = C.parseBackup(json);
    await saveDeviceKeypair(parsed);
    setDeviceId(parsed.deviceId);
    return parsed;
  }

  window.WalltapE2EE = {
    getDeviceId, setDeviceId, ensureDeviceKeypair, saveDeviceKeypair,
    exportBackup, importBackup,
    createRoomKey: () => C.roomKeyToB64u(C.createRoomKey()),
    wrapRoomKey: C.wrapRoomKey, unwrapRoomKey: C.unwrapRoomKey,
    encryptText: C.encryptText, decryptText: C.decryptText,
    aadForPost: C.aadForPost, newKeyId: C.newKeyId,
  };
})();
