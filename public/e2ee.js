// Minimal E2EE helpers for secret rooms (Phase 5 MVP).
// WebCrypto only. Private keys stay on device; server stores only public keys/wraps/ciphertext.
(() => {
  const DB_NAME = "walltap-e2ee";
  const STORE = "keys";
  const DEVICE_KEY = "walltap_device_id";

  function b64uEncode(bytes) {
    const bin = String.fromCharCode(...new Uint8Array(bytes));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }
  function b64uDecode(str) {
    const pad = "=".repeat((4 - (str.length % 4)) % 4);
    const b64 = (str + pad).replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64);
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  }
  function enc(str) { return new TextEncoder().encode(str); }
  function dec(buf) { return new TextDecoder().decode(buf); }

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
      id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)) + "-dev";
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  }

  async function ensureDeviceKeypair() {
    const existing = await idbGet("device-ecdh");
    if (existing && existing.privateKey && existing.publicJwk) return existing;
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey", "deriveBits"]);
    const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const record = { privateJwk, publicJwk, createdAt: Date.now() };
    await idbSet("device-ecdh", record);
    return record;
  }

  async function importPrivateKey(jwk) {
    return crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey", "deriveBits"]);
  }
  async function importPublicKey(jwk) {
    return crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, []);
  }

  async function deriveWrapKey(privateKey, publicKey) {
    return crypto.subtle.deriveKey(
      { name: "ECDH", public: publicKey },
      privateKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function createRoomKey() {
    return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  }

  async function wrapRoomKey(roomKey, recipientPublicJwk) {
    const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]);
    const recipientPub = await importPublicKey(recipientPublicJwk);
    const wrapKey = await deriveWrapKey(ephemeral.privateKey, recipientPub);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const raw = await crypto.subtle.exportKey("raw", roomKey);
    const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapKey, raw);
    const ephemeralPubJwk = await crypto.subtle.exportKey("jwk", ephemeral.publicKey);
    return { ephemeralPubJwk, wrappedKey: b64uEncode(wrapped), wrapIv: b64uEncode(iv) };
  }

  async function unwrapRoomKey(wrap, privateJwk) {
    const privateKey = await importPrivateKey(privateJwk);
    const ephemeralPub = await importPublicKey(wrap.ephemeral_pub_jwk || wrap.ephemeralPubJwk);
    const wrapKey = await deriveWrapKey(privateKey, ephemeralPub);
    const raw = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64uDecode(wrap.wrap_iv || wrap.wrapIv) },
      wrapKey,
      b64uDecode(wrap.wrapped_key || wrap.wrappedKey)
    );
    return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  }

  async function encryptText(roomKey, plaintext, aadObj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aad = enc(JSON.stringify(aadObj || {}));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, roomKey, enc(plaintext));
    return { ciphertext: b64uEncode(ciphertext), nonce: b64uEncode(iv), encVersion: 1 };
  }

  async function decryptText(roomKey, envelope, aadObj) {
    const aad = enc(JSON.stringify(aadObj || {}));
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64uDecode(envelope.nonce), additionalData: aad },
      roomKey,
      b64uDecode(envelope.ciphertext)
    );
    return dec(plain);
  }

  async function exportBackup() {
    const rec = await ensureDeviceKeypair();
    return JSON.stringify({ type: "walltap-e2ee-backup", version: 1, deviceId: getDeviceId(), privateJwk: rec.privateJwk, publicJwk: rec.publicJwk });
  }

  window.WalltapE2EE = {
    getDeviceId, ensureDeviceKeypair, createRoomKey, wrapRoomKey, unwrapRoomKey,
    encryptText, decryptText, exportBackup
  };
})();
