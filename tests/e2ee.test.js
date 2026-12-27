const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("../lib/e2ee-crypto");

test("room key round-trips through ECDH+HKDF wrap for the intended device only", async () => {
  const owner = await crypto.generateDeviceKeypair();
  const other = await crypto.generateDeviceKeypair();
  const roomKey = crypto.roomKeyToB64u(crypto.createRoomKey());

  const wrap = await crypto.wrapRoomKey(roomKey, owner.publicJwk);
  assert.ok(wrap.wrapSalt && wrap.wrappedKey && wrap.wrapIv && wrap.ephemeralPubJwk);
  assert.equal(await crypto.unwrapRoomKey(wrap, owner.privateJwk), roomKey);
  await assert.rejects(() => crypto.unwrapRoomKey(wrap, other.privateJwk));
});

test("message encryption binds ciphertext to AAD (room, key, post, author)", async () => {
  const roomKey = crypto.roomKeyToB64u(crypto.createRoomKey());
  const otherKey = crypto.roomKeyToB64u(crypto.createRoomKey());
  const aad = crypto.aadForPost({ encVersion: 1, roomId: "room-1", keyId: "k1", id: "post-1", authorId: "user-1" });
  const env = await crypto.encryptText(roomKey, "top secret", aad);
  assert.notEqual(env.ciphertext, "top secret");
  assert.equal(await crypto.decryptText(roomKey, env, aad), "top secret");

  await assert.rejects(() => crypto.decryptText(roomKey, env, { ...aad, postId: "post-2" }));
  await assert.rejects(() => crypto.decryptText(roomKey, env, { ...aad, roomId: "room-2" }));
  await assert.rejects(() => crypto.decryptText(roomKey, env, { ...aad, keyId: "k2" }));
  await assert.rejects(() => crypto.decryptText(otherKey, env, aad));
  await assert.rejects(() => crypto.decryptText(roomKey, { ...env, ciphertext: env.ciphertext + "AA" }, aad));
});

test("backup export/import restores private key and grants access to existing wraps", async () => {
  const device = await crypto.generateDeviceKeypair();
  const roomKey = crypto.roomKeyToB64u(crypto.createRoomKey());
  const wrap = await crypto.wrapRoomKey(roomKey, device.publicJwk);
  const backup = crypto.makeBackup(device, "dev-123-abc");

  const restored = crypto.parseBackup(backup);
  assert.equal(restored.deviceId, "dev-123-abc");
  assert.deepEqual(restored.publicJwk, crypto.derivePublicJwk(restored.privateJwk));
  assert.equal(await crypto.unwrapRoomKey(wrap, restored.privateJwk), roomKey);

  assert.throws(() => crypto.parseBackup("{}"), /Not a Walltap/);
  assert.throws(() => crypto.parseBackup("not json"), /Invalid backup/);
  assert.throws(() => crypto.parseBackup(JSON.stringify({ type: "walltap-e2ee-backup", version: 1, privateJwk: device.privateJwk, deviceId: "bad id!" })), /device id/);
});

test("legacy saltless wraps remain decryptable", async () => {
  const sub = globalThis.crypto.subtle;
  const device = await crypto.generateDeviceKeypair();
  const ephemeral = await sub.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]);
  const priv = await sub.importKey("jwk", device.privateJwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]);
  const pub = await sub.importKey("jwk", await sub.exportKey("jwk", ephemeral.publicKey), { name: "ECDH", namedCurve: "P-256" }, true, []);
  const wrapKey = await sub.deriveKey({ name: "ECDH", public: pub }, priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const raw = crypto.createRoomKey();
  const wrapped = await sub.encrypt({ name: "AES-GCM", iv }, wrapKey, raw);
  const legacyWrap = {
    ephemeral_pub_jwk: await sub.exportKey("jwk", ephemeral.publicKey),
    wrapped_key: crypto.b64uEncode(wrapped),
    wrap_iv: crypto.b64uEncode(iv),
  };
  assert.equal(await crypto.unwrapRoomKey(legacyWrap, device.privateJwk), crypto.roomKeyToB64u(raw));
});
