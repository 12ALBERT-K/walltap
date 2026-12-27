# Walltap Phase 5 RFC: Opt-in “Secret Rooms” (End-to-End Encryption)

**Status:** Design only (no code).  
**Decision required:** build / defer / reject.  
**Scope:** opt-in E2EE for *secret rooms only*. The public board and normal rooms remain plaintext as they work today.

## 1. Goal

Add an opt-in room mode where message content and attachment bytes are encrypted on clients and decrypted only on member devices. The server (Walltap API + Supabase) stores ciphertext and cannot read message bodies or files.

This is **not** a retroactive conversion of existing rooms. A room is either normal (current behavior) or secret (E2EE) at creation time.

## 2. Threat model

### Protects against
- Passive server/database compromise exposing message content (Supabase row leak, DB backup leak, accidental admin query).
- Storage-bucket object leak exposing attachment contents (objects are ciphertext).
- Network observer on TLS-terminated infrastructure seeing only ciphertext payloads.

### Does NOT protect against
- Compromised client device/browser, malicious extension, XSS, or a compromised Walltap web origin (JS served by Walltap can exfiltrate keys/plaintext).
- A malicious/compromised server shipping altered client code (web-app trust problem).
- Metadata: room membership, sender user id, timestamps, message sizes/counts, attachment sizes/mime hints, IP/device/network metadata, online/presence/call signaling metadata.
- Active endpoint attacks (user screenshots, copy/paste, unlocked device).
- Lost-device access unless the device/session is revoked and keys rotated.

### Trust assumptions
- WebCrypto (`crypto.subtle`) is available over HTTPS.
- Users keep recovery material when E2EE is enabled (see Key Recovery).
- The Walltap origin is trusted at the time code runs (standard web E2EE limitation).

## 3. Cryptographic design

### Primitives (WebCrypto)
- **Room content key:** AES-256-GCM, random 256-bit key per room (`CryptoKey`, extractable for wrapping only when necessary).
- **Message encryption:** AES-256-GCM per message. Nonce = 96-bit random (`crypto.getRandomValues`). AAD includes version + roomId + messageId + senderId + timestamp to bind ciphertext to context.
- **Attachment encryption:** AES-256-GCM per file with its own random nonce; encrypt bytes client-side before upload. Store encrypted blob in Storage; store nonce + wrapped metadata in message payload.
- **Member key agreement/wrapping:** each device/user has an asymmetric keypair.
  - Preferred: ECDH P-256 (or X25519 where supported) identity/encryption keypair per device + HKDF-SHA-256 to derive an AES-KW/AES-GCM wrap key, then wrap room key.
  - Simpler fallback: RSA-OAEP-4096 public key wrapping AES-256-GCM room key. (Larger keys, slower, but simple.)
- **Signatures (optional but recommended):** ECDSA P-256 per device for message sender authenticity (prevents server from forging ciphertext under a known room key). Not required for confidentiality.

### Data model (new tables; RLS + REVOKE, service-role only)
- `user_encryption_keys` (user_id, device_id, public_key_jwk, key_type, created_at, revoked_at) — public keys only.
- `room_keys` (room_id, key_id, wrapped_by, created_at, status) — key metadata, no plaintext key.
- `room_key_wraps` (room_id, key_id, recipient_user_id, recipient_device_id, wrapped_key, wrap_alg, created_at) — wrapped room key per recipient device.
- `posts` additions (secret-room only): `encrypted boolean`, `ciphertext text/bytea`, `nonce`, `aad_version`, `key_id`, `content_version`; plaintext `text` empty/null for secret rooms.

No plaintext room keys, private keys, or recovery secrets are stored server-side.

## 4. Room lifecycle

### Create secret room
1. Owner creates room with `mode=secret`.
2. Owner device generates room AES-256-GCM key.
3. Owner device publishes its public key (if absent).
4. Owner device stores wrapped room key for its own device(s) in `room_key_wraps`.
5. Room metadata remains plaintext (name/invite code/membership) unless separately redesigned.

### Send message / upload
1. Client fetches current room `key_id` + wrapped key for this device.
2. Client unwraps room key locally.
3. Client encrypts text/attachment metadata with AES-256-GCM (random nonce, AAD bound).
4. Attachments are encrypted before upload; Storage receives ciphertext objects.
5. Server stores ciphertext envelope; server never receives plaintext.

### Read
1. Client receives ciphertext envelope.
2. Client unwraps room key for current `key_id`.
3. Client decrypts locally; failure shows “Cannot decrypt this message on this device”.

## 5. New member gets the key

**Rule:** a new member only gets keys after an existing authorized member grants access.

Flow:
1. New member joins room (existing invite/membership flow) and publishes device public key.
2. Client shows “waiting for key access” (no plaintext history yet).
3. Any existing member device online with the room key unwraps it locally and re-wraps it to the new member’s device public key(s), then uploads `room_key_wraps`.
4. New member device receives wrap, unwraps, decrypts messages encrypted with that `key_id`.

Notes:
- This requires at least one existing member online for first access (or an owner “key escrow” device policy, which weakens E2EE and is not recommended).
- Inviting does not equal readable history until key grant completes.
- Per-device wraps mean each device must be granted separately.

## 6. Removed member is cut off (key rotation)

Removing a member from `room_members` does **not** cryptographically revoke already-known keys. Required rotation:

1. Owner/admin removes member from room membership.
2. A remaining trusted member generates a new room key (`key_id+1`).
3. Client wraps new key only to current authorized member devices and uploads new wraps.
4. New messages use new `key_id`.
5. Old `room_key_wraps` for removed member/devices are deleted/marked revoked.

Consequences:
- Removed member can still decrypt old messages they already decrypted/cached while they had the key (cannot be prevented).
- Removed member cannot decrypt messages sent after rotation if they do not receive the new wrap.
- Rotation requires an online trusted member.
- All active clients must handle key-id selection (old messages -> old key, new messages -> new key).

## 7. Multi-device key sync

- Each device generates its own keypair; private key is non-extractable where possible (or extractable only inside a protected local vault).
- Public keys are registered in `user_encryption_keys`.
- Room keys are wrapped per device (`recipient_device_id`), not per user.
- A new device cannot decrypt until an existing trusted device wraps room keys to it (“device approval/linking”).
- Device revocation deletes/revokes that device’s wraps and triggers room-key rotation for secret rooms containing that user (policy decision).

Storage:
- Private keys in IndexedDB/WebCrypto keystore when possible.
- Never in localStorage plaintext; never sent to server.

## 8. KEY RECOVERY (critical)

### Current Walltap reality
Account recovery today is **recovery-code password reset** (`/api/auth/password-reset/recovery`). It proves account ownership and resets the Supabase Auth password. It does **not** and cannot recover E2EE private keys that exist only on user devices.

### Exact consequence for the user (must be shown in UI before enabling secret rooms)
> **If you reset your password with a recovery code, you will lose access to secret-room messages on devices that do not already have your encryption key.**
>
> Walltap cannot read or recover your secret-room keys. Password reset restores account access, but encrypted messages may become permanently unreadable on a new/recovered device unless another trusted device or room member re-shares access.

### Recovery options (design choices)
1. **Recommended (honest, no server escrow):** no key escrow. Recovery requires an existing logged-in device to approve the new device / re-wrap keys. If no device remains, secret-room history is unrecoverable; user keeps account but loses secret-room plaintext.
2. **Optional user-held backup key:** on opt-in, show a one-time “encryption backup key” (or encrypted key bundle passphrase) the user must save. This can restore private keys after password reset. If lost, same unrecoverable outcome.
3. **Not recommended:** server-side escrow of private keys / room keys. This breaks the E2EE promise.

**Recommendation:** option 1 + option 2 (optional backup key) with explicit acknowledgement checkbox. Never silently enable.

## 9. What breaks and what it becomes

| Feature | Today | In secret rooms (E2EE) |
|---|---|---|
| Search (`/api/search`, FTS) | Server searches plaintext `posts.text` | **Breaks for secret content.** Options: client-side local index of decrypted messages only on devices that have keys; or no search in secret rooms (MVP). Server cannot index ciphertext meaningfully. |
| Server reactions | Server stores emoji rows and returns aggregates | **Breaks as plaintext server feature.** Either disable reactions in secret rooms, or encrypt reaction payloads and compute aggregates client-side (complex, leaky by counts). MVP: disable. |
| Link previews | (If added) server fetches URL metadata | **Breaks / dangerous.** Server must not fetch URLs found in encrypted messages. Client-side preview after decrypt is possible but leaks IP/intent to preview target; default off. |
| Moderation and reports | Admin/report tooling can inspect message text | **Breaks for content moderation.** Server cannot read content. Reports can include only metadata + optional user-supplied plaintext complaint; admins cannot view encrypted body. Abuse handling becomes membership/block/room-ban based. |
| Push content | Push body can include message preview/call text | **Must change.** Push payload becomes generic (“New message in a secret room”) with no plaintext. Notification service must not receive decrypted content. |
| Export (`/api/rooms/:id/export`) | Server returns JSON/HTML transcript | **Breaks as server transcript.** Server can export ciphertext envelopes only (not useful to users). Real export must be client-side after decrypt, from an authorized device. |
| Bots/webhooks | Inbound posts plaintext; outbound sends signed JSON payload | **Breaks.** Server cannot decrypt inbound/outbound content. Secret rooms should disable bots/webhooks (MVP) or require client-side bot keys (complex). |
| Read receipts / typing | Server stores timestamps; realtime signals | Metadata remains possible; keep as-is (metadata leak accepted). |
| Calls | 1:1 WebRTC / LiveKit signaling | Call signaling metadata remains; media encryption is separate (WebRTC/SRTP, LiveKit). Not the same as message E2EE. |
| Backups/admin DB access | Admin can read plaintext rows | Only ciphertext visible. Good for confidentiality, bad for support/moderation. |

## 10. API/UX changes (if built)

- Room creation: `normal` vs `secret` toggle; irreversible warning.
- Key setup on first secret-room use: generate device keypair, publish public key.
- “Waiting for key access” state for new members/devices.
- Device management UI: list/revoke devices, approve new device.
- Key backup UI: show/save backup key; confirm before enabling.
- Member removal triggers rotation workflow.
- Generic push text for secret rooms.
- Export disabled server-side for secret rooms; client-side “Export decrypted copy” on authorized device.
- Search/bots/webhooks/reactions/link previews disabled or clearly limited in secret rooms (MVP).

## 11. Migration / rollout

- No migration of existing messages/rooms.
- Feature flag: `secret_rooms` (default off).
- Phase rollout: keypair registration -> secret room create -> send/receive text -> attachments -> device linking -> rotation -> backup/recovery UX.
- Kill switch: flag off hides creation/UI; existing secret rooms remain unreadable until re-enabled (ciphertext stays stored).

## 12. Cost / effort estimate

Rough engineering estimate (solo/small team, careful testing):

| Work | Estimate |
|---|---:|
| Crypto/key model + schema + device key registration | 3–5 days |
| Secret room send/receive text (WebCrypto, envelopes, UI states) | 4–7 days |
| Encrypted attachments + thumbnails/previews rework | 3–5 days |
| New member key grant + removed-member rotation | 4–6 days |
| Multi-device linking/approval + revocation | 4–6 days |
| Recovery/backup UX + warnings + docs | 2–3 days |
| Tests (unit/integration/e2e, failure cases) | 4–7 days |
| Security review/fix pass | 2–4 days |
| **Total** | **~26–43 engineering days** |

Main cost drivers: key distribution UX, rotation correctness, multi-device, and feature breakage (search/export/moderation/push/bots).

## 13. Recommendation

**Recommend: defer (do not build now).**

Reasoning:
- Walltap is currently a small web app on free-tier infra with rapid product changes. E2EE would add high complexity and high support risk.
- The web threat model limits real guarantees (XSS/compromised origin can defeat web E2EE).
- Current recovery-code password reset is incompatible with seamless key recovery; users would face permanent data-loss scenarios unless we build careful backup/device-link flows.
- Major features just shipped/planned (search, export, bots/webhooks, moderation, push previews) break or degrade in secret rooms.

**If built later, build only as opt-in secret rooms with:**
- no server key escrow,
- explicit data-loss warning tied to current recovery-code reset,
- optional user-held backup key,
- reactions/search/export/bots/link previews disabled in secret rooms for MVP,
- generic push content,
- device approval + key rotation before launch.

## 14. Decision

- [ ] Build Phase 5 (secret rooms MVP) after product decision and security review
- [ ] Defer until Walltap has stable device/trust UX requirements
- [ ] Reject for this product (use normal rooms only)

**Original stop point:** this RFC was the deliverable; implementation happened after an explicit "build it" decision, then a hardening pass.

## 15. Implemented Phase 5 hardening (`secret_rooms`, default off)

- `lib/e2ee-crypto.js`: shared WebCrypto primitives — ECDH P-256 + HKDF-SHA256 wrap keys (legacy saltless wraps stay decryptable), AES-256-GCM message encryption with AAD binding `(version, roomId, keyId, postId, authorId)`, and user-held backup JSON.
- `public/e2ee.js`: IndexedDB device keypair and optional backup import/export; private keys never leave the device.
- Server endpoints (all behind `secret_rooms`, RLS + `REVOKE ALL` on key tables, rate-limited):
  - `POST /api/e2ee/keys` — register a device's ECDH public JWK.
  - `GET /api/rooms/:id/member-keys` — current members' active device public keys.
  - `POST /api/rooms/:id/key-request` — content-free broadcast asking existing holders for a grant.
  - `POST /api/rooms/:id/keys` — store/activate key wraps for current members only.
  - `GET /api/rooms/:id/keys` — caller's wraps plus `activeKeyId`/`rotationNeeded`.
  - `POST /api/rooms/:id/rotate` — owner-only rotation with proof of active-key possession; wraps must cover every current member device; deletes all older key-generation wraps.
- Removing or kicking a member deletes their wraps and sets `rotation_needed`; leaving deletes the leaver's wraps. Room deletion removes all wraps.
- Secret rooms reject plaintext posts, attachments, edits, reactions and forwards; search, export, bots and webhooks are disabled for them; push content stays generic.
- Client: "Waiting for key access" state, automatic key grants/rotation on room-activity broadcasts, encrypted feed refresh, and backup/restore UI in room info. Decrypted plaintext is never cached in localStorage.
- Known MVP limits: no encrypted attachments, no device revocation UI, no client-side decrypted export, and recovery-code password reset still loses secret-room access without a saved backup or another trusted device.
