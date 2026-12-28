# Walltap

A real-time public board — messages, file attachments, voice notes and live
1:1 video calls — built with **Node.js + Express** on **Supabase** (Auth,
Postgres, Storage, Realtime).

## Stack

- **Backend** — Express (`server.js`). Boots an idempotent schema
  (`SCHEMA_SQL`), verifies JWTs server-side, uploads files to private storage,
  serves signed URLs, and broadcasts new/deleted posts over Supabase Realtime.
- **Frontend** — plain ES2020 in `public/` (no build step): `index.html`,
  `app.js`. Supabase handles auth, realtime feeds, presence and call signaling.
- **Accounts** — **username + password**, no email address. Supabase Auth only
  speaks email, so `normaliseLogin()` in `public/app.js` maps a username onto a
  synthetic address (`<username>@walltap.local`, a domain with no MX record).
  Real emails typed by earlier users still pass through untouched, so legacy
  accounts keep working. See [Auth model](#auth-model).
- **Calls** — 1:1 WebRTC voice/video. Signaling rides a private Supabase
  Realtime channel (`calls`); presence drives the online bar; ICE is STUN-only
  today (see Phase 3 in `ROADMAP.md` for TURN).
- **Admin dashboard** — separate repo in `walltap-admin/` (Netlify Functions +
  service-role key), with its own README.

## Auth model

Sign-up asks for a **username and a password only**. There is no email field
and no confirmation mail.

Supabase Auth is email-only, so the username is mapped onto a synthetic
address: `alice` → `alice@walltap.local`. Nothing is delivered there — the
domain has no MX record, and none is needed, because the address exists only
to satisfy Supabase's unique-identity constraint.

Consequences worth knowing:

- **Password recovery without email.** `walltap.local` cannot receive mail, so
  the sign-in screen offers two routes: an admin-issued single-use link from the
  admin dashboard (`walltap-admin/netlify/functions/send-reset.js`), or one-time
  **recovery codes**. Signed-in users generate 8 codes from the bell/settings
  modal; only SHA-256 hashes are stored (`recovery_codes`, service-role only),
  and each code works once. `POST /api/recovery/verify` accepts username + code
  + new password and returns a session. Passwords are bcrypt hashes, so nobody
  can read a forgotten one — minting a fresh link or using a code is the safe
  path.
- **Turn off "Confirm email"** in Supabase → Auth → Email, otherwise sign-up
  dead-ends waiting for a confirmation that will never arrive.
- **Usernames are the identity.** `handle_new_user()` appends a numeric suffix
  on collision (`alice` → `alice1`), so a taken name degrades to a different
  name instead of a failed registration. The client cannot see the assigned
  name until after sign-in, so tell people to pick something distinctive.
- **Typing your username always works — even for pre-username accounts.**
  Accounts created before this change keep their real email, so a username-only
  sign-in misses them (they live under a real email, not
  `<username>@walltap.local`). Sign-in now falls back to
  `POST /api/legacy-login`: the **server** looks up the stored email, checks the
  password itself and returns session tokens only. The email never reaches the
  browser, and every failure returns the same "Wrong username or password."
  (401), so it does not reveal whether a name exists.
- **Case-insensitive.** Usernames are lowercased before use; `Alice` and
  `alice` are the same account.
- Allowed characters: letters, numbers, `.`, `-`, `_`, 3–40 characters.
- Accounts created before this change keep their real email and the ordinary
  emailed reset link.

## Local development

```bash
cp .env.example .env    # fill in your Supabase project values
npm ci
npm run dev             # nodemon on http://localhost:3000
```

Schema is applied to your Supabase project automatically on boot
(`DATABASE_URL` required). It is safe to re-run — everything is idempotent.

## Useful scripts

| Command | Purpose |
| --- | --- |
| `npm start` | Run the server (`server.js`) |
| `npm run dev` | Run with nodemon |
| `npm run provision-admin` | Create the dedicated admin account |
| `npm run backfill-profiles` | Backfill `profiles` rows for pre-trigger users |
| `npm test` | Unit tests (notification helpers + outbox reducer) |
| `npm run e2e` | Live API e2e against a running server + Supabase (`E2E_BASE` for a deploy) |
| `npm run test:outbox-ui` | Playwright offline-send/erase browser tests (auto-starts a static server on port 4173) |
| `npm run test:menu-ui` | Playwright message-menu open/keyboard/viewport browser tests (auto-starts a static server on port 4173) |
| `npx playwright test` | All browser tests (`tests/*.spec.mjs`) |

## Deploy (Render)

`render.yaml` deploys to Render free tier; set these env vars there:

| Variable | Notes |
| --- | --- |
| `NODE_VERSION` | `20` (set in render.yaml) |
| `SUPABASE_URL` | Project Settings → API |
| `SUPABASE_ANON_KEY` | Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | server-side only |
| `DATABASE_URL` | Pooled connection string |
| `MAX_FILE_SIZE_MB` | default 15 |
| `MAX_FILES` | default 5 |
| `STORAGE_BUCKET` | default `uploads` |
| `SIGNED_URL_TTL_SECONDS` | default 604800 |
| `OUTBOX_ENABLED` | default `1`; `0` disables the offline outbox and `/api/posts/sync` |
| `message_menu` | default `1`; `0` disables the Phase 2A message action menu and its endpoints (`MESSAGE_MENU_ENABLED` is accepted as an alias) |
| `forward` | default `1`; `0` disables forwarding and hides the Forward action |
| `pins` | default `1`; `0` disables room pins and hides the Pin action |
| `reports` | default `1`; `0` disables message reports and hides the Report action |
| `typing` | default `1`; `0` disables typing indicators and `/api/rooms/:id/typing` |
| `receipts` | default `1`; `0` disables read receipts (the read marker is still recorded) |
| `voice_notes` | default `1`; `0` hides the recorder and inline playback speed control |
| `call_log` | default `1`; `0` disables missed-call recording and the header missed-call log |
| `group_calls` | default `1`; requires LiveKit env vars; `0` disables room group calls |
| `LIVEKIT_URL` | LiveKit server URL (e.g. `wss://...livekit.cloud`); required for group calls |
| `LIVEKIT_API_KEY` | LiveKit API key; required for group calls |
| `LIVEKIT_API_SECRET` | LiveKit API secret; required for group calls |
| `search` | default `1`; server-side FTS search (public + member rooms, no deleted/hidden) |
| `export_transcript` | default `1`; member-only room transcript export (JSON/HTML), no deleted messages |
| `media_previews` | default `1`; image thumbnails on upload + inline image/video playback |
| `bots` | default `0`; owner-configured room bots/inbound webhooks + signed outbound webhooks (SSRF-protected) |
| `secret_rooms` | default `0`; experimental opt-in E2EE secret rooms (MVP). See `docs/E2E-RFC.md`. |
| `REPORT_AUTO_HIDE_THRESHOLD` | default `0` (off); when `N>0`, a post is auto-hidden after `N` distinct pending reports |

After first boot, confirm the log shows `Schema → ensured` and
`bucket "uploads" ready (private)`, then create your admin account with
`npm run provision-admin`.

> **Free-tier warning:** the Supabase free plan pauses a project after ~7 days of
> inactivity, and Render's free tier (where still available for new accounts)
> spins down after ~15 minutes idle. A site that demos fine can be dead a week
> later. Add billing, or set a reminder to touch the project.

## Security model

The server uses the **service role** key, so it bypasses RLS. RLS is defence in
depth for direct access to Supabase, and the anon key is public by necessity (it
is served to every browser at `/config.js`):

- `posts` may only be inserted by an authenticated user matching `author_id`.
- `profiles` grants `UPDATE (username)` only, so a signed-in user cannot promote
  themselves with `is_admin = true`.
- `admin_profiles` (the view exposing `auth.users.email`) is revoked from
  `anon`/`authenticated` and granted to `service_role` only. Views run as their
  owner and bypass RLS, so without that revoke the whole user list would be
  readable with the public anon key.
- `events` may only be inserted for your own `user_id`.

`POST /api/legacy-login` is unauthenticated by design (it runs before a session
exists). It never returns an email, answers every failure identically, and is
limited to 10 requests/minute per IP. It reads the service-role-only
`admin_profiles` view, never the anon client.

`board` Realtime broadcasts are server-only: the `realtime.messages` INSERT
policy rejects client sends on that topic, so users cannot forge posts or
deletions. `supabase-js` is self-hosted in `public/vendor/` (version pinned by
`package-lock.json`); to upgrade, bump the dependency and re-copy
`node_modules/@supabase/supabase-js/dist/umd/supabase.js`.

If you change any policy in `SCHEMA_SQL`, re-verify these grants — Supabase
grants all privileges on new objects in `public` to `anon` by default.

## Known limitations

Unfixed, and worth knowing before this meets real traffic:

- **`GET /api/posts` is paged (`limit`, default 50, max 200; `before=<timestamp>` for older pages) but still signs every attachment on every request** (`rowToPost` → `createSignedUrl` per file). Large pages can still fan out into many Storage signing calls.
- **The feed renders every loaded post** with no virtualisation, and does DOM work per post while loading.
- **Signed URLs are short-lived (1 hour by default).** Attachments are re-signed
  on demand through `POST /api/posts/refresh-files` when they expire, so old
  posts recover instead of breaking permanently.
- **Soft-deleted posts keep their files in Storage forever**; there is no
  cleanup job.
- **Calls are STUN-only unless TURN is configured.** Set `TURN_URLS` plus either
  `TURN_USERNAME`/`TURN_CREDENTIAL` or `TURN_SECRET` to enable a relay for
  symmetric NAT and restrictive mobile/corporate networks. A connect-phase
  timeout ends calls that cannot establish media.
- `npm run backfill-profiles` reads all profile ids in one unpaginated query; past
  1,000 profiles an existing admin can fall outside the fetched set and be
  overwritten with `is_admin = false`. Fix before running it on a large project.
- `npm run provision-admin` refuses to touch an account that already exists
  unless you pass `--promote`. Promotion is safe to do for an account the script
  itself half-created, but it is also the exact operation that would turn a real
  user's account into an admin — so it is never automatic.
- Uploads are rejected with HTTP 500 rather than 400 when the file type is not
  allowed, so the client shows a generic error.
- `logEvent` wraps its insert in `try/catch`, but supabase-js returns `{ error }`
  instead of throwing — so analytics failures are silent.

## Schema changes

`SCHEMA_SQL` in `server.js` is the single source of truth — every statement is
idempotent. For production, apply changes via the Supabase SQL editor (or
`supabase db push`). See `migrations/README.md`.

## Admin dashboard

See `walltap-admin/README.md`. It is its own repo, deployed on Netlify, with
the functions gated by server-side admin checks.

More detail in [`ROADMAP.md`](ROADMAP.md).

## Rooms

- The **Public board** is the default room (`posts.room_id` is `NULL`).
- Signed-in users can create a private room and share its invite code/link. Joining happens only when someone submits the invite code/link (with confirmation for invite links).
- Once joined, a member can switch between Public and their rooms freely; room content is only returned to members (non-member/missing room returns the same 404).
- Room posts use a content-free realtime signal (`room-activity`) on the existing private `board` channel; clients fetch the post via a membership-checked endpoint.
- Owners can rotate the invite code, remove members, or delete the room. Deleting/closing a room soft-deletes its posts and moves files to `deleted/`.
- Rooms also carry low-friction chat state: throttled typing signals, read markers (`last_read_at`, surfaced as seen ticks), reactions, reply quotes, and a 10-minute author edit window. Room reactions/edits stay content-free in realtime; clients refetch the single post through the membership-checked endpoint.
- Room schema is created by `initSchema()` on server start (service-role only: `rooms`, `room_members`, `posts.room_id`, `posts.reply_to`, `posts.edited_at`, `post_reactions`, `post_stars`, `post_hidden`).

## Environment variables

```.env
# Required
SUPABASE_URL=...
SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
DATABASE_URL=...                 # session-pooler (port 5432) or direct

# Optional
PORT=3000
MAX_FILE_SIZE_MB=15
MAX_FILES=5
STORAGE_BUCKET=uploads
SIGNED_URL_TTL_SECONDS=3600      # default 1h; client re-signs on demand
STARTUP_RETRY_MS=5000            # schema/storage retry backoff
STARTUP_RETRY_MAX_MS=60000
OUTBOX_ENABLED=1                 # 0 disables offline outbox + /api/posts/sync
MESSAGE_MENU_ENABLED=1           # 0 disables Phase 2A message action menu
typing=1                         # 0 disables typing indicators
receipts=1                       # 0 disables read receipts
voice_notes=1                    # 0 disables voice notes

# TURN relay for calls (optional; STUN-only without it)
TURN_URLS=turn:turn.example.com:3478?transport=udp
TURN_USERNAME=...
TURN_CREDENTIAL=...
# Or a coturn-compatible shared secret for ephemeral per-user credentials:
# TURN_SECRET=...
# TURN_TTL_SECONDS=3600

# Web Push (optional, for engagement notifications)
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:admin@example.com
```

`SUPABASE_SERVICE_ROLE_KEY` and `DATABASE_URL` are server-only. Never expose
them to the browser or the admin dashboard.

## Health and PWA

- `GET /health` is a process/readiness probe (200 only after schema + storage
  init, 503 otherwise) and reports `push` so you can tell whether VAPID keys are
  configured. `GET /health/db` additionally touches Postgres and
  returns 503 if the database is unreachable; it exposes no counts or error text.
- `public/manifest.webmanifest` plus `public/icon-192.png` and
  `public/icon-512.png` make the app installable. The manifest is served as
  `application/manifest+json`.
- **Offline outbox (Phase 1, “never lose a message”):** `public/outbox.js` stores
  posts — and queued erases — in IndexedDB. Each retry reuses the original client
  UUID, which `POST /api/posts` treats as idempotent (a concurrent duplicate id
  returns `200` with the existing post), so reconnects cannot double-post. A
  queued post renders immediately with a clock icon; a failed post shows a red
  `!` you can tap to retry or delete. Accepted posts switch to the normal check
  icon.
  - **Safety:** items expire after 7 days, the queue is capped at ~20 MB per
    user (with a friendly message when full), and queued items are purged on
    sign-out. Nothing is ever flushed with a different user's token — the
    reducer is keyed by user id and every send re-checks the author. Drafts and
    the last page of each feed (public + every room) are also stored per user in
    `localStorage` and cleared on sign-out.
  - **Catch-up:** `GET /api/posts/sync?since=<epoch_ms>&room=<id>` returns
    `{ posts, edited, tombstones }` for the same feed the caller is allowed to
    read. It is membership-checked (non-members get the same `404` as a missing
    room), bounded to 7 days / 200 items per list, and leaves the shape of
    `GET /api/posts` unchanged. On reconnect the page renders the cached feed
    first, syncs the gap, then flushes the outbox; realtime is resubscribed and
    triggers one more sync so broadcasts missed while disconnected are filled.
  - **Retries:** backoff is 1s → 30s, triggered by `online`,
    `visibilitychange`, startup, the service-worker sync tag, and a 60s poll.
    `Retry-After` on a `429` is honored. A network failure stays queued
    silently; a permanent `4xx` moves the item to the failed state. While offline
    with queued items, a banner shows “Offline - N messages waiting” with a
    Retry button.
  - **Flag:** set `OUTBOX_ENABLED=0` to hide the outbox UI and return `404` from
    the sync endpoint. Analytics use `logEvent`: `message_queued`,
    `message_flushed`, `message_failed`, `catchup_applied`.

  **Manual verification:** open two browsers (or a signed-out incognito window
  on the same machine), go offline in one, send a message and erase another,
  then reload and reconnect. You should see exactly one copy of the new message
  with no ghost of the erased one. Sign out on a shared PC and sign back in as a
  different user: no queued message, draft, or cached post from the prior user
  should be visible. On mobile, send while offline, background the PWA, then
  restore connectivity to confirm the service-worker nudge flushes the queue.

## Message action menu (Phase 2A)

Enabled by default behind `message_menu` (also exposed to the browser at
`/config.js`; `MESSAGE_MENU_ENABLED` is accepted as an alias); set
`message_menu=0` to hide the menu, starred view, and multi-select UI and return
`404` from the phase's endpoints.

- **Open:** hover the chevron or right-click a bubble on desktop; long-press
  (~500 ms) on touch; or focus a bubble and press `Enter`/`Menu`. The popover
  flips to stay in the viewport, supports arrow keys and `Esc`, closes on
  outside click/scroll/action, returns focus to the bubble, uses 44 px targets,
  and respects `prefers-reduced-motion`. Text selection still works.
- **Quick reactions:** reactions are added and changed only from the message
  menu — six quick emoji plus a curated 24-emoji palette (`+`). Existing reaction
  chips stay on the message as a read-only summary and reopen the menu when
  tapped. Each user has **one** reaction per message: the same emoji removes it,
  a different emoji replaces it (schema keeps the latest row on migration).
  Broadcasts stay content-free. Secret rooms show no reactions.
- **Actions:** Reply (quote in the same feed), Copy (text + attachment names),
  Forward, Star, Select, Report, Delete (own "Delete for everyone" via the
  existing soft delete, or "Delete for me" via `post_hidden`), and — for your
  own messages — Edit within 10 minutes and Info. Pin is omitted (no pin
  permission exists). There is no "Ask AI" entry.
- **Starring / hiding:** `post_stars` is private to the user and never
  broadcast; `GET /api/posts/starred` lists your stars. `post_hidden` hides a
  post only for you across the feed, single-post fetch, sync (as a tombstone),
  and starred view. Both tables have RLS enabled and are revoked from
  `anon`/`authenticated`. Multi-select Delete is enabled only when every
  selected message is deletable by you.
- **Access control:** every endpoint requires auth and checks room membership
  or post visibility server-side; non-members receive the same `404` as a
  missing post, and non-authors receive `403` on Info/Edit.

**Manual verification:** on desktop open the menu with hover/right-click and
keyboard; on a phone long-press a bubble. React, replace, and remove a
reaction; star a message and open "Starred messages" in another browser to
confirm it is private; hide a message for yourself and confirm the other
browser still sees it; verify multi-select Delete is disabled when another
user's message is selected.

## Engagement notifications

The existing notification system was extended (not rewritten) with opt-in
controls and background delivery that is safe for Render free-tier sleep:

- **Prefs:** `notification_prefs` table (RLS enabled, service-role only) with
  `GET/PUT /api/notification-prefs`. Settings modal (bell icon) controls
  messages, @mentions, calls, daily digest, and quiet hours (browser time zone).
- **@Mentions:** `@username` tokens in post text are detected (case-insensitive,
  existing usernames only). Mentioned users get a high-priority notification even
  if message notifications are off. Mentions are highlighted in the feed.
- **Batching:** per-user in-memory queue batches bursts for ~8s into one
  notification (one tag per type). Author never notified for own post. Users seen
  in the last 60s are skipped. DB timestamps remain the source of truth.
- **Offline call push:** when a callee is not present in realtime presence, the
  caller triggers `POST /api/call/notify` and the server sends a high-urgency
  call push (TTL 30s) if the callee has call notifications enabled.
- **Badge:** service worker + page update the app badge / title count for unseen
  activity; cleared on focus/visibility.
- **Digest:** an in-process 15-minute job sends at most one digest/day when a user
  has been away >= 24h and there are new posts since `last_seen_at`, outside
  quiet hours. `ignored_digests` increments on each digest and resets on visit;
  digests stop after 3 ignored until the user returns. `last_seen_at` is
  throttled (5 min) from authenticated feed requests and reset on explicit visit.
- **Smart opt-in:** no prompt on load. After the first message is sent, show an
  enable prompt ("Not now" silences for 7 days). Install prompt appears after the
  2nd visit (iOS shows Add-to-Home-Screen hint). Notification click is logged via
  `?n=` and opens/focuses the app.
- **Analytics:** uses existing `events`/logEvent: `notification_sent`,
  `digest_sent`, `optin_shown`, `optin_accepted`, `notification_clicked`.
- **Cleanup:** push subscriptions removed on 404/410; capped at 10 per user;
  `notification_prefs.user_id` cascades on user delete.

Manual steps:
- Generate VAPID keys (`npx web-push generate-vapid-keys`) and set
  `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` in Render env.
- The `push_subscriptions` and `notification_prefs` tables are created by the
  idempotent schema boot on deploy/startup (no manual SQL needed).
- Push requires HTTPS and a supported browser; iOS web push requires the app to be
  added to Home Screen.
## Forward, Pin, Report (Phase 2B)

Enabled by default behind `forward`, `pins`, and `reports` (also exposed to the
browser at `/config.js`); set a flag to `0` to hide that action and return `404`
from its endpoints.

- **Forward:** the picker lists only the public board plus rooms the signed-in
  user belongs to (max 5 targets per action). The server verifies membership of
  the source and every target, rejects non-members/foreign rooms, and copies the
  text and attachments server-side to new Storage object names so deleting the
  original never breaks the forward. Forwarded copies carry a `Forwarded` label.
  Forwarding out of a private room shows a clear confirmation warning. Hidden,
  deleted, and unauthorized posts cannot be forwarded. Rate-limited.
- **Pin:** rooms only; owners can pin up to 3 messages per room. Pins live in
  `room_pins(room_id, post_id, pinned_by, pinned_at)` (RLS on, revoked from
  `anon`/`authenticated`). A banner at the top of the room scrolls to the pinned
  message. Pin/unpin broadcasts a content-free `room-activity` signal; the Pin
  action is hidden on the public board and for non-owners.
- **Report:** modal reasons are spam, harassment or abuse, sexual content,
  violence, or other, plus an optional note up to 300 characters.
  `post_reports(id, post_id, reporter_id, reason, note, status, created_at)`
  enforces unique `(post_id, reporter_id)`; duplicate reports are rejected. Users
  cannot report their own messages. The reporter is never revealed to the author.
  Room reports notify the room owner and platform admins; public-board reports go
  to the admin queue. Optional `REPORT_AUTO_HIDE_THRESHOLD=N` auto-hides a post
  after N distinct pending reports. Rate-limited.

## Typing, Read Receipts, Voice Notes, Mute, Last Seen (Phase 2C)

Enabled by default behind `typing`, `receipts`, and `voice_notes` (exposed at
`/config.js`); a flag set to `0` hides the UI and returns `404` from its
endpoints.

- **Typing:** `POST /api/rooms/:id/typing` is throttled (`lastTyping` pruned in
  memory), membership-checked (non-members get `404`), and broadcasts a
  content-free `room-activity` signal only when another room member is online.
  The client shows named typing status (`Alice is typing...`) for 3 seconds.
- **Read receipts:** `POST /api/rooms/:id/read` always updates the member's own
  `last_read_at` (unread counts still work), and broadcasts a content-free
  `{kind:'read', upTo, userId}` signal only when receipts are enabled and
  neither member opted out. The sender double-checks `upTo >= timestamp` before
  showing double ticks. The `read_receipts` notification preference disables
  receipts in both directions.
- **Voice notes:** hold or tap the mic to record (live waveform, up to 2
  minutes), slide left or press Cancel to discard, preview/play before sending.
  Sending attaches the recording through the normal composer/outbox path, so it
  works offline. Inline playback offers `1x`/`1.5x`/`2x` speed.
- **Room mute:** `room_members.muted_until` (`null`, finite future, or the
  "always" sentinel) set via `POST /api/rooms/:id/mute` with
  `8h`, `1w`, `always`, or `{muted:false}`. Muted rooms produce no message push,
  no unread badge count, and no notification sound; mentions still break through
  when the `mentions` preference is enabled. Non-members get `404`.
- **Last seen:** `GET /api/rooms/:id/members` returns coarse values only
  (`"today"`, `"yesterday"`, `"earlier"`) from
  `notification_prefs.last_seen_at`, and only when both members keep
  `last_seen_visible` enabled. The `read_receipts` and `last_seen_visible`
  preferences are mutually enforced server-side and in the client.

Schema additions use `ADD COLUMN IF NOT EXISTS`; `notification_prefs` and
`push_subscriptions` have RLS enabled and `REVOKE ALL ... FROM anon, authenticated`.

## Group Calls (LiveKit)

Room-scoped group calls use LiveKit when `group_calls` is enabled and LiveKit
env vars are configured. The server only mints a scoped room token
(`POST /api/livekit/token`) after auth + room membership checks (missing/unauthorized
returns 404). LiveKit credentials stay server-side; the client receives only a
short-lived join token and the configured LiveKit URL. Existing 1:1 WebRTC calls
remain unchanged.

## Calls & Multi-Device (Phase 3)

Enabled by default behind `call_log` (exposed at `/config.js`). **Group calls
are intentionally not built** — calls remain 1:1 voice/video over WebRTC.

- **Call log:** `call_events(id, caller, callee, started_at, answered_at,
  ended_at, reason)` has RLS restricted to the caller/callee plus
  `REVOKE ALL ... FROM anon, authenticated`. The server is authoritative: a
  missed call is recorded once (30s ring timeout, `ON CONFLICT DO NOTHING`),
  even if the callee never opened the browser.
- **Missed-call header log:** `GET /api/calls/missed` returns missed calls for
  the signed-in user with an unread count (`notification_prefs.missed_seen_at`),
  cleared via `POST /api/calls/missed/seen`. Tapping an entry calls back.
  `GET /api/calls/events/:id` returns `404` for anyone other than the
  caller/callee.
- **Push call state:** `POST /api/call/notify` carries a `callId`, so a tapped
  push (`/?n=call&callId=...`) restores that exact ringing state via
  `GET /api/calls/:callId`. Stale callIds (past the 30s ring) are ignored.
- **Presence & busy:** realtime presence is deduplicated by user id, so several
  signed-in devices show one online entry and the user goes offline only when
  the last device disconnects. One active call per user across all devices is
  enforced server-side (`409` busy + `call-busy` signal).
