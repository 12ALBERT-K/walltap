// Walltap E2EE crypto primitives (Phase 5 hardening).
// Pure WebCrypto; no storage, no network, no secrets on disk.
// Loaded as CommonJS in Node tests and as window.WalltapE2EECrypto in the browser.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.WalltapE2EECrypto = api;
})(typeof globalThis !== "undefined" ? globalThis : null, function () {
  const WRAP_INFO = new TextEncoder().encode("walltap-e2ee-room-key-wrap-v1");
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const enc = (s) => new TextEncoder().encode(s);
  const dec = (b) => new TextDecoder().decode(b);
  const webcrypto = () => {
    const c = globalThis.crypto || (typeof window !== "undefined" && window.crypto);
    if (!c || !c.subtle) throw new Error("WebCrypto unavailable (HTTPS required)");
    return c;
  };
  const subtle = () => webcrypto().subtle;
  const randomBytes = (arr) => webcrypto().getRandomValues(arr);

  function b64uEncode(input) {
    const arr = new Uint8Array(input);
    let out = "";
    for (let i = 0; i < arr.length; i += 0x8000) {
      out += String.fromCharCode(...arr.subarray(i, i + 0x8000));
    }
    return btoa(out).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }
  function b64uDecode(str) {
    if (typeof str !== "string" || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error("Invalid base64url");
    const pad = "=".repeat((4 - (str.length % 4)) % 4);
    const bin = atob((str + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  }

  async function generateDeviceKeypair() {
    const sub = subtle();
    const pair = await sub.generateKey(curve, true, ["deriveKey", "deriveBits"]);
    const privateJwk = await sub.exportKey("jwk", pair.privateKey);
    const publicJwk = await sub.exportKey("jwk", pair.publicKey);
    return { privateJwk, publicJwk };
  }

  function derivePublicJwk(privateJwk) {
    if (!privateJwk || privateJwk.kty !== "EC" || privateJwk.crv !== "P-256" || !privateJwk.x || !privateJwk.y) {
      throw new Error("Invalid private JWK");
    }
    return { kty: "EC", crv: "P-256", x: privateJwk.x, y: privateJwk.y, ext: true };
  }

  function createRoomKey() {
    return randomBytes(new Uint8Array(32));
  }
  function roomKeyToB64u(raw) { return b64uEncode(raw); }
  function roomKeyFromB64u(str) { return b64uDecode(str); }

  async function importPrivateKey(jwk) {
    return subtle().importKey("jwk", jwk, curve, true, ["deriveKey", "deriveBits"]);
  }
  async function importPublicKey(jwk) {
    return subtle().importKey("jwk", jwk, curve, true, []);
  }
  async function importRoomKey(rawB64u) {
    return subtle().importKey("raw", b64uDecode(rawB64u), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  }

  async function deriveWrapKey(privateKey, publicKey, salt) {
    const sub = subtle();
    if (salt && salt.length) {
      // ECDH -> HKDF-SHA256 -> AES-256-GCM wrap key (current format).
      const bits = await sub.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256);
      const hkdf = await sub.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
      return sub.deriveKey(
        { name: "HKDF", hash: "SHA-256", salt, info: WRAP_INFO },
        hkdf,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
      );
    }
    // Legacy MVP wraps had no salt and derived AES-GCM directly from ECDH bits.
    return sub.deriveKey({ name: "ECDH", public: publicKey }, privateKey,
      { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  async function wrapRoomKey(roomKeyRaw, recipientPublicJwk) {
    const sub = subtle();
    const ephemeral = await sub.generateKey(curve, true, ["deriveKey", "deriveBits"]);
    const recipientPub = await importPublicKey(recipientPublicJwk);
    const salt = randomBytes(new Uint8Array(16));
    const wrapKey = await deriveWrapKey(ephemeral.privateKey, recipientPub, salt);
    const iv = randomBytes(new Uint8Array(12));
    const raw = typeof roomKeyRaw === "string" ? b64uDecode(roomKeyRaw) : new Uint8Array(roomKeyRaw);
    const wrapped = await sub.encrypt({ name: "AES-GCM", iv }, wrapKey, raw);
    const ephemeralPubJwk = await sub.exportKey("jwk", ephemeral.publicKey);
    return {
      ephemeralPubJwk,
      wrapSalt: b64uEncode(salt),
      wrappedKey: b64uEncode(wrapped),
      wrapIv: b64uEncode(iv),
    };
  }

  async function unwrapRoomKey(wrap, privateJwk) {
    const sub = subtle();
    const privateKey = await importPrivateKey(privateJwk);
    const ephemeralPub = await importPublicKey(wrap.ephemeral_pub_jwk || wrap.ephemeralPubJwk);
    const salt = wrap.wrap_salt || wrap.wrapSalt;
    const saltBytes = salt ? b64uDecode(salt) : null;
    const wrapKey = await deriveWrapKey(privateKey, ephemeralPub, saltBytes);
    const raw = await sub.decrypt(
      { name: "AES-GCM", iv: b64uDecode(wrap.wrap_iv || wrap.wrapIv) },
      wrapKey,
      b64uDecode(wrap.wrapped_key || wrap.wrappedKey)
    );
    return b64uEncode(raw);
  }

  function aadForPost(post) {
    return {
      v: Number(post.encVersion || 1),
      roomId: String(post.roomId || ""),
      keyId: String(post.keyId || ""),
      postId: String(post.id || post.postId || ""),
      authorId: String(post.authorId || ""),
    };
  }

  async function encryptText(roomKeyRaw, plaintext, aadObj) {
    const sub = subtle();
    const key = await importRoomKey(roomKeyRaw);
    const iv = randomBytes(new Uint8Array(12));
    const aad = enc(JSON.stringify(aadObj || {}));
    const ciphertext = await sub.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, enc(String(plaintext)));
    return { ciphertext: b64uEncode(ciphertext), nonce: b64uEncode(iv), encVersion: 1 };
  }

  async function decryptText(roomKeyRaw, envelope, aadObj) {
    const sub = subtle();
    const key = await importRoomKey(roomKeyRaw);
    const aad = enc(JSON.stringify(aadObj || {}));
    const plain = await sub.decrypt(
      { name: "AES-GCM", iv: b64uDecode(envelope.nonce), additionalData: aad },
      key,
      b64uDecode(envelope.ciphertext)
    );
    return dec(plain);
  }

  function makeBackup(keypair, deviceId) {
    return JSON.stringify({
      type: "walltap-e2ee-backup",
      version: 1,
      deviceId: String(deviceId || ""),
      privateJwk: keypair.privateJwk,
      publicJwk: keypair.publicJwk,
    });
  }

  function parseBackup(json) {
    let data;
    try { data = typeof json === "string" ? JSON.parse(json) : json; } catch (_) {
      throw new Error("Invalid backup format.");
    }
    if (!data || data.type !== "walltap-e2ee-backup" || data.version !== 1) throw new Error("Not a Walltap encryption backup.");
    const publicJwk = derivePublicJwk(data.privateJwk);
    if (!/^[A-Za-z0-9_-]{4,120}$/.test(String(data.deviceId || ""))) throw new Error("Invalid backup device id.");
    return { deviceId: data.deviceId, privateJwk: data.privateJwk, publicJwk };
  }

  function newKeyId() {
    return "k_" + Date.now().toString(36) + "_" + b64uEncode(randomBytes(new Uint8Array(6)));
  }

  return {
    b64uEncode, b64uDecode, generateDeviceKeypair, derivePublicJwk,
    createRoomKey, roomKeyToB64u, roomKeyFromB64u,
    wrapRoomKey, unwrapRoomKey, encryptText, decryptText,
    aadForPost, makeBackup, parseBackup, newKeyId,
  };
});
