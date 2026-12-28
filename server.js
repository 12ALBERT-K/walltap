require("dotenv").config();
const express    = require("express");
const path       = require("path");
const crypto     = require("crypto");
const multer     = require("multer");
const { createClient } = require("@supabase/supabase-js");
const { Pool }   = require("pg");
const { hasVapid, getPublicKey, isAllowedEndpoint } = require("./lib/push");
const notify = require("./lib/notify");
const mod = require("./lib/moderation");
const alive = require("./lib/alive");
const callHelpers = require("./lib/calls");
const ssrf = require("./lib/ssrf");
const { AccessToken } = require("livekit-server-sdk");

const app  = express();
const PORT = process.env.PORT || 3000;

// A crash on any single request must not take the whole instance down —
// especially on a free tier, where every restart is a slow cold start.
// Supabase clients resolve most failures as {error}, but a network-level throw
// or an unexpected exception would otherwise reach Node's default handler and
// exit the process. Log it and stay up: the app keeps serving healthy requests
// and the fault shows up in the logs.
process.on("unhandledRejection", (reason) => {
  console.error("unhandledRejection:", reason instanceof Error ? reason.stack || reason.message : reason);
});
process.on("uncaughtException", (err) => {
  // Async route failures are already caught by asyncHandler and answered with
  // a 500. Reaching here means something outside a request threw; log it and
  // keep serving rather than forcing a 30-60s cold start on the free tier.
  console.error("uncaughtException:", err.stack || err.message);
});

// Express 4 does NOT forward a rejected promise from an async handler to the
// error middleware: the promise is dropped, Node sees an unhandledRejection and
// kills the process. Wrap every async handler so a failure becomes a proper 500
// routed to the error handler below instead of a dead instance.
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// ── Configuration (overridable via environment) ─────────────
const SUPABASE_URL              = process.env.SUPABASE_URL || "";
const SUPABASE_ANON_KEY         = process.env.SUPABASE_ANON_KEY || "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const DATABASE_URL              = process.env.DATABASE_URL || "";
const STORAGE_BUCKET            = process.env.STORAGE_BUCKET || "uploads";
const MAX_FILE_SIZE_MB          = Number(process.env.MAX_FILE_SIZE_MB || 15);
const MAX_FILES                 = Number(process.env.MAX_FILES || 5);
// Short-lived signed URLs reduce the window where a leaked ?token= URL stays valid.
// The client refreshes expired attachment URLs via /api/posts/refresh-files.
const SIGNED_URL_TTL_SECONDS    = Number(process.env.SIGNED_URL_TTL_SECONDS || 60 * 60);
// Feature flags. Accept the short flag names first, with the older *_ENABLED
// spellings as aliases so existing deployments keep working unchanged.
function flagEnabled(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined) return !/^(0|false|off|no)$/i.test(String(value).trim());
  }
  return true;
}
const OUTBOX_ENABLED = flagEnabled("OUTBOX_ENABLED", "outbox");
const MESSAGE_MENU_ENABLED = flagEnabled("message_menu", "MESSAGE_MENU_ENABLED");
// Phase 2B feature flags (each capability can be disabled independently).
const FORWARD_ENABLED = flagEnabled("forward", "FORWARD_ENABLED");
const PINS_ENABLED = flagEnabled("pins", "PINS_ENABLED");
const REPORTS_ENABLED = flagEnabled("reports", "REPORTS_ENABLED");
// Phase 2C feature flags.
const TYPING_ENABLED = flagEnabled("typing", "TYPING_ENABLED");
const RECEIPTS_ENABLED = flagEnabled("receipts", "RECEIPTS_ENABLED");
const VOICE_NOTES_ENABLED = flagEnabled("voice_notes", "VOICE_NOTES_ENABLED");
// Phase 3 feature flag: 1:1 call log / missed-call header UI.
const CALL_LOG_ENABLED = flagEnabled("call_log", "CALL_LOG_ENABLED");
// Phase 4 feature flags.
const SEARCH_ENABLED = flagEnabled("search", "SEARCH_ENABLED");
const EXPORT_ENABLED = flagEnabled("export_transcript", "EXPORT_TRANSCRIPT_ENABLED");
const MEDIA_PREVIEWS_ENABLED = flagEnabled("media_previews", "MEDIA_PREVIEWS_ENABLED");
const BOTS_ENABLED = flagEnabled("bots", "BOTS_ENABLED"); // default off (risky)
const ADMIN_MODERATION_ENABLED = flagEnabled("admin_moderation", "ADMIN_MODERATION_ENABLED");
// Opt-in experimental capability: off unless explicitly enabled.
function flagDefaultOff(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined) return !/^(0|false|off|no)$/i.test(String(value).trim());
  }
  return false;
}
const SECRET_ROOMS_ENABLED = flagDefaultOff("secret_rooms", "SECRET_ROOMS_ENABLED"); // default off
// LiveKit group calls (room-scoped). Requires LIVEKIT_* env vars; never logged.
const LIVEKIT_URL = String(process.env.LIVEKIT_URL || "").trim();
const LIVEKIT_API_KEY = String(process.env.LIVEKIT_API_KEY || "").trim();
const LIVEKIT_API_SECRET = String(process.env.LIVEKIT_API_SECRET || "").trim();
const LIVEKIT_CONFIGURED = !!(LIVEKIT_URL && LIVEKIT_API_KEY && LIVEKIT_API_SECRET);
const GROUP_CALLS_ENABLED = flagEnabled("group_calls", "GROUP_CALLS_ENABLED") && LIVEKIT_CONFIGURED;
const REPORT_AUTO_HIDE_THRESHOLD = mod.autoHideThreshold(process.env.REPORT_AUTO_HIDE_THRESHOLD);
const SYNC_MAX_DAYS = 7;
const SYNC_MAX_ITEMS = 200;
const DB_SSL_REJECT_UNAUTHORIZED = process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false";
const STARTUP_RETRY_MS          = Number(process.env.STARTUP_RETRY_MS || 5000);
const STARTUP_RETRY_MAX_MS      = Number(process.env.STARTUP_RETRY_MAX_MS || 60000);
// Optional TURN relay for 1:1 calls. TURN_URLS is comma-separated. Either set
// static credentials (TURN_USERNAME/TURN_CREDENTIAL) or a coturn-compatible
// shared secret (TURN_SECRET) to mint short-lived per-user credentials.
const TURN_URLS          = String(process.env.TURN_URLS || "").split(",").map(s => s.trim()).filter(Boolean);
const TURN_USERNAME      = process.env.TURN_USERNAME || "";
const TURN_CREDENTIAL    = process.env.TURN_CREDENTIAL || "";
const TURN_SECRET        = process.env.TURN_SECRET || "";
const TURN_TTL_SECONDS   = Math.max(60, Number(process.env.TURN_TTL_SECONDS || 3600));

const REQUIRED = { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY };
const MISSING  = Object.entries(REQUIRED).filter(([, v]) => !v).map(([k]) => k);

app.set("trust proxy", 1);

// ── Supabase admin client (server-side only) ────────────────
const supabase = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    })
  : null;

let dbPool = null;
function getDbPool() {
  if (!DATABASE_URL) return null;
  if (dbPool) return dbPool;
  const ssl = DATABASE_URL.includes("sslmode=") ? undefined : { rejectUnauthorized: false };
  dbPool = new Pool({ connectionString: DATABASE_URL, ssl, max: 3, idleTimeoutMillis: 30000 });
  dbPool.on("error", (err) => console.error("pg pool error:", err.message));
  return dbPool;
}

let ready = false;

// ── Schema bootstrap ────────────────────────────────────────
// DDL can't go through the Supabase REST client, so we open a
// short-lived Postgres connection with DATABASE_URL. Optional —
// if it's missing we assume the tables already exist.
const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS posts (
    id         TEXT PRIMARY KEY,
    text       TEXT NOT NULL DEFAULT '',
    author     TEXT NOT NULL,
    author_id  TEXT,
    timestamp  BIGINT NOT NULL
  );
  -- Soft delete: deleted posts stay in the DB (moderation retention) but are
  -- hidden from feeds and clients. Only the admin view reads them.
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS hidden_from_user boolean NOT NULL DEFAULT false;
  CREATE TABLE IF NOT EXISTS post_files (
    post_id       TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    file_name     TEXT PRIMARY KEY,
    file_original TEXT,
    file_size     BIGINT,
    file_mimetype TEXT
  );
  CREATE INDEX IF NOT EXISTS post_files_post_id_idx ON post_files(post_id);
  ALTER TABLE posts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE post_files ENABLE ROW LEVEL SECURITY;

  -- rooms (groups): members-only conversations next to the public board.
  -- Posts with room_id NULL are the public board (unchanged). Service-role only:
  -- RLS on with no policies/grants for public roles.
  CREATE TABLE IF NOT EXISTS rooms (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 40),
    owner_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    invite_code text NOT NULL UNIQUE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    deleted_at  timestamptz
  );
  CREATE TABLE IF NOT EXISTS room_members (
    room_id      uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role         text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
    joined_at    timestamptz NOT NULL DEFAULT now(),
    last_read_at timestamptz NOT NULL DEFAULT now(),
    muted_until  timestamptz,
    PRIMARY KEY (room_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS room_members_user_idx ON room_members(user_id);
  ALTER TABLE room_members ADD COLUMN IF NOT EXISTS muted_until timestamptz;
  ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
  ALTER TABLE room_members ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rooms FROM anon, authenticated;
  REVOKE ALL ON public.room_members FROM anon, authenticated;

  -- One-time password-recovery codes (hashed). Service-role only: the server
  -- generates and verifies them, and the plaintext is shown to the user once.
  CREATE TABLE IF NOT EXISTS recovery_codes (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    code_hash  text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    used_at    timestamptz
  );
  CREATE INDEX IF NOT EXISTS recovery_codes_user_idx ON recovery_codes(user_id);
  ALTER TABLE recovery_codes ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.recovery_codes FROM anon, authenticated;

  ALTER TABLE posts ADD COLUMN IF NOT EXISTS room_id uuid REFERENCES rooms(id) ON DELETE CASCADE;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS reply_to text REFERENCES posts(id) ON DELETE SET NULL;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS edited_at timestamptz;
  CREATE INDEX IF NOT EXISTS posts_room_ts_idx ON posts(room_id, timestamp DESC);
  CREATE INDEX IF NOT EXISTS posts_public_ts_idx ON posts(timestamp DESC) WHERE room_id IS NULL AND deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS posts_ts_idx ON posts(timestamp DESC);
  CREATE INDEX IF NOT EXISTS posts_reply_to_idx ON posts(reply_to) WHERE reply_to IS NOT NULL;

  -- Phase 4 search: generated FTS vector over post text (server-side only).
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS search_tsv tsvector
    GENERATED ALWAYS AS (to_tsvector('simple', coalesce(text, ''))) STORED;
  CREATE INDEX IF NOT EXISTS posts_search_tsv_idx ON posts USING GIN (search_tsv);

  -- Phase 4 bots/webhooks (owner-configured, room-scoped). Secrets stored as hashes.
  CREATE TABLE IF NOT EXISTS room_bots (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id     uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    created_by  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name        text NOT NULL,
    secret_hash text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    revoked_at  timestamptz
  );
  CREATE INDEX IF NOT EXISTS room_bots_room_idx ON room_bots(room_id);
  ALTER TABLE room_bots ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.room_bots FROM anon, authenticated;

  CREATE TABLE IF NOT EXISTS room_webhooks (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id     uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    created_by  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    url         text NOT NULL,
    secret      text NOT NULL,
    events      text NOT NULL DEFAULT 'message.created',
    enabled     boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS room_webhooks_room_idx ON room_webhooks(room_id);
  ALTER TABLE room_webhooks ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.room_webhooks FROM anon, authenticated;

  CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    webhook_id  uuid NOT NULL REFERENCES room_webhooks(id) ON DELETE CASCADE,
    room_id     uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    event       text NOT NULL,
    status      text NOT NULL DEFAULT 'pending',
    attempts    integer NOT NULL DEFAULT 0,
    last_code   integer,
    error       text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    next_attempt_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS webhook_deliveries_webhook_idx ON webhook_deliveries(webhook_id, created_at DESC);
  ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.webhook_deliveries FROM anon, authenticated;

  CREATE TABLE IF NOT EXISTS post_reactions (
    post_id    text NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    emoji      text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, user_id, emoji)
  );
  ALTER TABLE post_reactions ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
  ALTER TABLE post_files ADD COLUMN IF NOT EXISTS thumb_name TEXT;

  CREATE TABLE IF NOT EXISTS user_device_keys (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    device_id   text NOT NULL,
    public_jwk  jsonb NOT NULL,
    key_type    text NOT NULL DEFAULT 'ecdh-p256',
    created_at  timestamptz NOT NULL DEFAULT now(),
    revoked_at  timestamptz,
    UNIQUE (user_id, device_id)
  );
  CREATE INDEX IF NOT EXISTS user_device_keys_user_idx ON user_device_keys(user_id);
  ALTER TABLE user_device_keys ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.user_device_keys FROM anon, authenticated;

  CREATE TABLE IF NOT EXISTS room_key_wraps (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id             uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    key_id              text NOT NULL,
    recipient_user_id   uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    recipient_device_id text NOT NULL,
    ephemeral_pub_jwk   jsonb NOT NULL,
    wrap_salt           text,
    wrapped_key         text NOT NULL,
    wrap_iv             text NOT NULL,
    sender_device_id    text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (room_id, key_id, recipient_user_id, recipient_device_id)
  );
  ALTER TABLE room_key_wraps ADD COLUMN IF NOT EXISTS ephemeral_pub_jwk jsonb;
  ALTER TABLE room_key_wraps ADD COLUMN IF NOT EXISTS wrap_salt text;
  CREATE INDEX IF NOT EXISTS room_key_wraps_room_idx ON room_key_wraps(room_id);
  CREATE INDEX IF NOT EXISTS room_key_wraps_recipient_idx ON room_key_wraps(recipient_user_id, room_id);
  ALTER TABLE room_key_wraps ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.room_key_wraps FROM anon, authenticated;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS is_bot boolean NOT NULL DEFAULT false;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS bot_name text;
  -- Phase 5 (opt-in E2EE secret rooms). Ciphertext only; server never stores plaintext keys.
  ALTER TABLE rooms ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'normal';
  ALTER TABLE rooms ADD COLUMN IF NOT EXISTS active_key_id text;
  ALTER TABLE rooms ADD COLUMN IF NOT EXISTS rotation_needed boolean NOT NULL DEFAULT false;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS encrypted boolean NOT NULL DEFAULT false;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS ciphertext text;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS nonce text;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS key_id text;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS enc_version integer;
  CREATE INDEX IF NOT EXISTS post_reactions_post_idx ON post_reactions(post_id);
  ALTER TABLE post_reactions ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.post_reactions FROM anon, authenticated;
  -- Phase 2A: one reaction per user per message (same emoji removes, different replaces).
  DO $migration$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM information_schema.key_column_usage
      WHERE table_schema = 'public' AND table_name = 'post_reactions'
        AND constraint_name = 'post_reactions_pkey' AND column_name = 'emoji'
    ) THEN
      DELETE FROM post_reactions a USING post_reactions b
        WHERE a.post_id = b.post_id AND a.user_id = b.user_id
          AND (a.created_at < b.created_at OR (a.created_at = b.created_at AND a.ctid < b.ctid));
      ALTER TABLE post_reactions DROP CONSTRAINT post_reactions_pkey;
      ALTER TABLE post_reactions ADD PRIMARY KEY (post_id, user_id);
    END IF;
  END
  $migration$;

  CREATE TABLE IF NOT EXISTS post_stars (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    post_id text NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, post_id)
  );
  CREATE INDEX IF NOT EXISTS post_stars_user_idx ON post_stars(user_id, created_at DESC);
  ALTER TABLE post_stars ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.post_stars FROM anon, authenticated;

  CREATE TABLE IF NOT EXISTS post_hidden (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    post_id text NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, post_id)
  );
  CREATE INDEX IF NOT EXISTS post_hidden_user_idx ON post_hidden(user_id, created_at DESC);
  ALTER TABLE post_hidden ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.post_hidden FROM anon, authenticated;

  -- Phase 2B: forwarded posts keep a pointer to their source for the "Forwarded"
  -- label. Files are copied to new Storage objects so deleting the source cannot
  -- break a forward.
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS forwarded_from text;
  CREATE INDEX IF NOT EXISTS posts_forwarded_from_idx ON posts(forwarded_from) WHERE forwarded_from IS NOT NULL;

  -- Room pins: owner-only, at most 3 per room (enforced server-side).
  CREATE TABLE IF NOT EXISTS room_pins (
    room_id   uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    post_id   text NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    pinned_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    pinned_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (room_id, post_id)
  );
  CREATE INDEX IF NOT EXISTS room_pins_room_idx ON room_pins(room_id, pinned_at DESC);
  ALTER TABLE room_pins ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.room_pins FROM anon, authenticated;

  -- Moderation reports: unique per (post, reporter) so duplicates are rejected.
  -- Reporter identity is visible only to platform admins, never to the author.
  CREATE TABLE IF NOT EXISTS post_reports (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id     text NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    reporter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    reason      text NOT NULL CHECK (reason IN ('spam','harassment','sexual_content','violence','other')),
    note        text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
    status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','reviewed','dismissed','actioned')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (post_id, reporter_id)
  );
  CREATE INDEX IF NOT EXISTS post_reports_status_idx ON post_reports(status, created_at DESC);
  ALTER TABLE post_reports ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.post_reports FROM anon, authenticated;

  -- Defense in depth for direct PostgREST readers: a post_files row is visible
  -- only when its post is public (room_id IS NULL) or the caller is a member of
  -- the post's room. SECURITY DEFINER avoids recursive RLS evaluation on posts
  -- and room_members. The server itself uses the service role and bypasses RLS.
  CREATE OR REPLACE FUNCTION public.can_read_post_file(p_post_id text)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM posts p
      WHERE p.id = p_post_id
        AND p.deleted_at IS NULL
        AND (
          p.room_id IS NULL
          OR EXISTS (
            SELECT 1 FROM room_members m
            WHERE m.room_id = p.room_id AND m.user_id = auth.uid()
          )
        )
    );
  $$;
  REVOKE ALL ON FUNCTION public.can_read_post_file(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.can_read_post_file(text) TO authenticated;

  -- profiles: app-specific fields on top of auth.users.
  -- A trigger keeps it in sync with new signups automatically.
  CREATE TABLE IF NOT EXISTS profiles (
    id         uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    username   text UNIQUE NOT NULL,
    is_admin   boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

  -- Assigns profiles.username on signup.
  --
  -- username is UNIQUE, and a plain INSERT ... ON CONFLICT (id) DO NOTHING does
  -- NOT cover that: a repeated display_name raises unique_violation, the trigger
  -- aborts, and signup fails with an opaque "Database error creating new user".
  -- Since usernames are the primary identity, that collision is the common case
  -- rather than an edge case, so fall back to a numeric suffix until free.
  CREATE OR REPLACE FUNCTION public.handle_new_user()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
  AS $$
  DECLARE
    base      text;
    candidate text;
    suffix    integer := 0;
  BEGIN
    -- A row may already exist (backfill, or a re-fired trigger). Leave it be.
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.id) THEN
      RETURN NEW;
    END IF;

    base := LEFT(COALESCE(
      NULLIF(TRIM(NEW.raw_user_meta_data->>'display_name'), ''),
      NULLIF(SPLIT_PART(COALESCE(NEW.email, ''), '@', 1), ''),
      'user'
    ), 40);

    candidate := base;
    WHILE EXISTS (SELECT 1 FROM public.profiles WHERE username = candidate) LOOP
      suffix    := suffix + 1;
      candidate := LEFT(base, 40 - length(suffix::text) - 1) || suffix::text;
    END LOOP;

    INSERT INTO public.profiles (id, username) VALUES (NEW.id, candidate);
    RETURN NEW;
  END;
  $$;

  DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
  CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

  -- events: analitycs/activity log written by the chat app + admin reads.
  CREATE TABLE IF NOT EXISTS events (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type text NOT NULL,
    user_id    uuid REFERENCES profiles(id) ON DELETE SET NULL,
    metadata   jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS events_created_at_idx ON events(created_at);
  CREATE INDEX IF NOT EXISTS events_event_type_idx ON events(event_type);
  ALTER TABLE events ENABLE ROW LEVEL SECURITY;

  -- push_subscriptions: Web Push endpoints (service-role only).
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id          bigserial PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    endpoint    text NOT NULL UNIQUE,
    p256dh      text NOT NULL,
    auth        text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx ON push_subscriptions(user_id);
  ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

  -- notification_prefs: per-user notification settings (service-role only).
  CREATE TABLE IF NOT EXISTS notification_prefs (
    user_id          uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    messages         boolean NOT NULL DEFAULT true,
    mentions         boolean NOT NULL DEFAULT true,
    calls            boolean NOT NULL DEFAULT true,
    digest           boolean NOT NULL DEFAULT true,
    quiet_start      smallint,
    quiet_end        smallint,
    tz               text NOT NULL DEFAULT 'UTC',
    last_seen_at     timestamptz,
    last_digest_at   timestamptz,
    ignored_digests  integer NOT NULL DEFAULT 0,
    read_receipts    boolean NOT NULL DEFAULT true,
    last_seen_visible boolean NOT NULL DEFAULT true,
    missed_seen_at   timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE notification_prefs ADD COLUMN IF NOT EXISTS read_receipts boolean NOT NULL DEFAULT true;
  ALTER TABLE notification_prefs ADD COLUMN IF NOT EXISTS last_seen_visible boolean NOT NULL DEFAULT true;
  ALTER TABLE notification_prefs ADD COLUMN IF NOT EXISTS missed_seen_at timestamptz;
  ALTER TABLE notification_prefs ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.notification_prefs FROM anon, authenticated;
  REVOKE ALL ON public.push_subscriptions FROM anon, authenticated;

  -- Phase 3: 1:1 call events. The id is the client-generated call UUID, so a
  -- missed call is recorded at most once even across devices and retries.
  CREATE TABLE IF NOT EXISTS call_events (
    id          uuid PRIMARY KEY,
    caller      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    callee      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    started_at  timestamptz NOT NULL DEFAULT now(),
    answered_at timestamptz,
    ended_at    timestamptz,
    reason      text NOT NULL CHECK (reason IN ('missed','declined','busy','canceled','completed','failed'))
  );
  CREATE INDEX IF NOT EXISTS call_events_callee_idx ON call_events(callee, started_at DESC);
  CREATE INDEX IF NOT EXISTS call_events_caller_idx ON call_events(caller, started_at DESC);
  ALTER TABLE call_events ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.call_events FROM anon, authenticated;


  -- admin_profiles: exposes auth.users.email to admins only.
  -- A plain view runs with its OWNER's privileges and so bypasses RLS, while
  -- Supabase grants every privilege on new public objects to anon/authenticated.
  -- Without the REVOKE below, the entire user list (emails + is_admin) is
  -- readable by anyone holding the public anon key. Must stay directly after
  -- this CREATE, because CREATE OR REPLACE preserves grants but a DROP/recreate
  -- would reset them to the Supabase defaults.
  CREATE OR REPLACE VIEW public.admin_profiles AS
    SELECT p.id, p.username, p.is_admin, p.created_at, u.email
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id;
  REVOKE ALL ON public.admin_profiles FROM anon, authenticated;
  GRANT SELECT ON public.admin_profiles TO service_role;

  -- RLS policies (defense in depth; the server itself uses the service role).
  -- posts policies are DROP+CREATE so definition changes (e.g. soft-delete
  -- visibility) apply on every boot without manual migration.
  DROP POLICY IF EXISTS "posts readable by authenticated" ON posts;
  CREATE POLICY "posts readable by authenticated" ON posts FOR SELECT USING (auth.role() = 'authenticated' AND deleted_at IS NULL AND room_id IS NULL);
  DROP POLICY IF EXISTS "posts insert own" ON posts;
  -- author_id must be present and owned: the old "author_id IS NULL OR ..." form
  -- let an UNAUTHENTICATED caller insert posts with a null author, because
  -- auth.uid() is NULL for anon and the null branch short-circuits to true.
  CREATE POLICY "posts insert own" ON posts FOR INSERT WITH CHECK (author_id IS NOT NULL AND auth.uid() = author_id::uuid);
  DROP POLICY IF EXISTS "posts update own" ON posts;
  CREATE POLICY "posts update own" ON posts FOR UPDATE USING (auth.uid() = author_id::uuid);
  DROP POLICY IF EXISTS "posts delete own" ON posts;
  CREATE POLICY "posts delete own" ON posts FOR DELETE USING (auth.uid() = author_id::uuid);

  -- Privilege escalation guard: RLS is row-level only, so "profiles update own"
  -- gated WHICH ROW a user could touch but not WHICH COLUMNS. Any signed-in user
  -- could therefore PATCH their own row to is_admin = true and walk straight into
  -- the admin dashboard (every email, every message incl. soft-deleted). Fix it
  -- with column privileges, not a RLS check — a WITH CHECK cannot see the old row,
  -- so "is_admin = false" would also lock admins out of editing their own profile.
  -- Re-applied every boot so a drifted grant self-heals. admins can still be
  -- promoted/demoted with the service role (npm run provision-admin).
  DROP POLICY IF EXISTS "profiles update own" ON profiles;
  CREATE POLICY "profiles update own" ON profiles FOR UPDATE USING (auth.uid() = id);
  REVOKE UPDATE ON public.profiles FROM anon, authenticated;
  GRANT UPDATE (username) ON public.profiles TO authenticated;

  -- Realtime broadcast authorization: any signed-in user may join the "board"
  -- channel and receive (and send) broadcast messages on it.
  -- (Required because Realtime Authorization is enforced by default; the client
  --  joins with private:true so these RLS policies are the gate.)
  DO $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='realtime' AND tablename='messages' AND policyname='authenticated can receive broadcasts') THEN
      CREATE POLICY "authenticated can receive broadcasts" ON realtime.messages FOR SELECT TO authenticated USING (true);
    END IF;
    -- Clients may send broadcasts on any channel EXCEPT "board". Only the server
    -- (service role, which bypasses RLS) may publish post-created/post-deleted,
    -- otherwise any signed-in user could forge posts or fake deletions for
    -- everyone. Dropped + recreated each boot so the old WITH CHECK (true)
    -- policy is replaced on existing databases.
    DROP POLICY IF EXISTS "authenticated can send broadcasts" ON realtime.messages;
    CREATE POLICY "authenticated can send broadcasts" ON realtime.messages
      FOR INSERT TO authenticated WITH CHECK (realtime.topic() <> 'board');
  END
  $$;

  DO $$
  BEGIN
    -- Re-applied every boot so an old permissive rule is replaced. The old
    -- policy let any authenticated user SELECT every file row, including files
    -- attached to private-room posts. The function scopes rows to readable posts.
    DROP POLICY IF EXISTS "post_files readable by authenticated" ON post_files;
    CREATE POLICY "post_files readable by authenticated" ON post_files
      FOR SELECT TO authenticated
      USING (public.can_read_post_file(post_id));

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='profiles' AND policyname='profiles readable by authenticated') THEN
      CREATE POLICY "profiles readable by authenticated" ON profiles FOR SELECT USING (auth.role() = 'authenticated');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='profiles' AND policyname='profiles insert own') THEN
      CREATE POLICY "profiles insert own" ON profiles FOR INSERT WITH CHECK (auth.uid() = id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='events' AND policyname='events insert own') THEN
      CREATE POLICY "events insert own" ON events FOR INSERT WITH CHECK (auth.uid() = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='events' AND policyname='events readable own') THEN
      CREATE POLICY "events readable own" ON events FOR SELECT USING (auth.uid() = user_id);
    END IF;

    -- Defense in depth: only the caller or callee may ever read a call event.
    DROP POLICY IF EXISTS "call_events readable by participants" ON call_events;
    CREATE POLICY "call_events readable by participants" ON call_events
      FOR SELECT TO authenticated USING (auth.uid() = caller OR auth.uid() = callee);

    -- Presence needs a SELECT policy on realtime.presences in addition to the
    -- realtime.messages policies above (used by the calls channel in Phase 3).
    -- Note: current Supabase realtime keeps presence in realtime.messages too,
    -- so guard the presences policy with an existence check (both layouts work).
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='realtime' AND tablename='presences') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='realtime' AND tablename='presences' AND policyname='authenticated can see presences') THEN
        CREATE POLICY "authenticated can see presences" ON realtime.presences FOR SELECT TO authenticated USING (true);
      END IF;
    END IF;
  END
  $$;

  -- Table hardening: sanity CHECK constraints (idempotent). Data is normalized
  -- first so legacy rows can never block the constraint from being added.
  DO $$
  BEGIN
    UPDATE posts SET text = LEFT(text, 500) WHERE char_length(text) > 500;
    UPDATE posts SET author = LEFT(author, 40) WHERE char_length(author) > 40;
    UPDATE posts SET timestamp = 1 WHERE timestamp IS NOT NULL AND timestamp < 1;
    UPDATE post_files SET file_size = NULL WHERE file_size IS NOT NULL AND file_size < 0;
    UPDATE profiles SET username = LEFT(username, 40) WHERE char_length(username) > 40;
    UPDATE profiles SET username = 'user' WHERE char_length(username) < 1;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'posts_text_length_ck') THEN
      ALTER TABLE posts ADD CONSTRAINT posts_text_length_ck CHECK (char_length(text) <= 500);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'posts_author_length_ck') THEN
      ALTER TABLE posts ADD CONSTRAINT posts_author_length_ck CHECK (char_length(author) BETWEEN 1 AND 40);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'posts_timestamp_pos_ck') THEN
      ALTER TABLE posts ADD CONSTRAINT posts_timestamp_pos_ck CHECK (timestamp > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'post_files_size_nonneg_ck') THEN
      ALTER TABLE post_files ADD CONSTRAINT post_files_size_nonneg_ck CHECK (file_size IS NULL OR file_size >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_username_length_ck') THEN
      ALTER TABLE profiles ADD CONSTRAINT profiles_username_length_ck CHECK (char_length(username) BETWEEN 1 AND 40);
    END IF;
  END
  $$;
`;

async function initSchema() {
  if (!DATABASE_URL) {
    console.log("   Schema        → skipped (no DATABASE_URL; assuming tables exist)");
    return;
  }
  const ssl = DATABASE_URL.includes("sslmode=")
    ? undefined
    : { rejectUnauthorized: DB_SSL_REJECT_UNAUTHORIZED };
  const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl,
    // Without these a dead/slow database can hang the startup attempt forever,
    // so the retry loop never gets a chance to run.
    connectionTimeoutMillis: 10000,
    query_timeout: 15000,
    statement_timeout: 15000,
    max: 2
  });
  try {
    await pool.query(SCHEMA_SQL);
    console.log("   Schema        → ensured");
  } finally {
    await pool.end();
  }
}

async function ensureBucket() {
  if (!supabase) return;
  const { error } = await supabase.storage.createBucket(STORAGE_BUCKET, { public: false });
  // "already exists" is the expected error on every boot after the first.
  if (error && !/already exists/i.test(error.message)) throw error;
  // Enforce privacy even if the bucket was previously created public.
  const { error: updErr } = await supabase.storage.updateBucket(STORAGE_BUCKET, { public: false });
  if (updErr) throw updErr;
  console.log(`   Storage       → bucket "${STORAGE_BUCKET}" ready (private)`);
}

// ── Multer config (in-memory; files stream straight to Storage) ─
// Active-content types (.html/.js/.svg) are intentionally excluded: serving
// user-supplied active content from this origin would enable stored XSS.
const ALLOWED_EXT = /\.(png|jpe?g|gif|webp|pdf|txt|md|csv|json|mp3|wav|ogg|m4a|mp4|webm|zip)$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE_MB * 1024 * 1024, files: MAX_FILES },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_EXT.test(path.extname(file.originalname))) {
      cb(null, true);
    } else {
      // Not a MulterError, so it reaches the generic branch below. statusCode is
      // what turns this into a 400 instead of a 500 — a rejected upload is the
      // caller's mistake, not a server fault, and the client renders the message.
      const err = new Error("File type not allowed");
      err.statusCode = 400;
      cb(err);
    }
  }
});

// ── Middleware ──────────────────────────────────────────────
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy",
    "default-src 'self'; " +
    "script-src 'self'; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https://*.supabase.co; " +
    "media-src 'self' blob: https://*.supabase.co; " +
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co; " +
    "object-src 'none'; " +
    "frame-ancestors 'none'");
  next();
});

// Serve the PWA manifest with the correct media type (some static servers
// fall back to application/octet-stream for .webmanifest).
app.get("/manifest.webmanifest", (req, res) => {
  res.type("application/manifest+json");
  res.sendFile(path.join(__dirname, "public", "manifest.webmanifest"));
});

app.get("/e2ee-crypto.js", (req, res) => {
  res.type("application/javascript");
  res.sendFile(path.join(__dirname, "lib", "e2ee-crypto.js"));
});

app.use(express.static(path.join(__dirname, "public")));

// Public client config — the browser only ever sees the anon key.
app.get("/config.js", (req, res) => {
  res.type("application/javascript");
  res.send(
    `window.SUPABASE_URL=${JSON.stringify(SUPABASE_URL)};` +
    `window.SUPABASE_ANON_KEY=${JSON.stringify(SUPABASE_ANON_KEY)};` +
    `window.OUTBOX_ENABLED=${JSON.stringify(OUTBOX_ENABLED)};` +
    `window.message_menu=${JSON.stringify(MESSAGE_MENU_ENABLED)};` +
    `window.MESSAGE_MENU_ENABLED=${JSON.stringify(MESSAGE_MENU_ENABLED)};` +
    `window.forward=${JSON.stringify(FORWARD_ENABLED)};` +
    `window.pins=${JSON.stringify(PINS_ENABLED)};` +
    `window.reports=${JSON.stringify(REPORTS_ENABLED)};` +
    `window.typing=${JSON.stringify(TYPING_ENABLED)};` +
    `window.receipts=${JSON.stringify(RECEIPTS_ENABLED)};` +
    `window.voice_notes=${JSON.stringify(VOICE_NOTES_ENABLED)};` +
    `window.call_log=${JSON.stringify(CALL_LOG_ENABLED)};` +
    `window.group_calls=${JSON.stringify(GROUP_CALLS_ENABLED)};` +
    `window.livekit_url=${JSON.stringify(GROUP_CALLS_ENABLED ? LIVEKIT_URL : "")};` +
    `window.search=${JSON.stringify(SEARCH_ENABLED)};` +
    `window.export_transcript=${JSON.stringify(EXPORT_ENABLED)};` +
    `window.media_previews=${JSON.stringify(MEDIA_PREVIEWS_ENABLED)};` +
    `window.bots=${JSON.stringify(BOTS_ENABLED)};` +
    `window.secret_rooms=${JSON.stringify(SECRET_ROOMS_ENABLED)};`
  );
});

// Liveness/readiness probe for Render and uptime pingers.
// 200 when initialized; 503 while starting/misconfigured so monitors see downtime.
app.get("/health", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const body = {
    ok: ready,
    ready,
    configured: MISSING.length === 0,
    supabase: Boolean(supabase),
    push: hasVapid(),
    time: new Date().toISOString()
  };
  res.status(ready ? 200 : 503).json(body);
});

// Database probe for uptime monitors. Unlike /health this actually touches the
// database, so it can distinguish "process is up" from "database is reachable".
// It returns no counts, names or error text.
app.get("/health/db", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const time = new Date().toISOString();
  if (!ready || !supabase) {
    return res.status(503).json({ ok: false, database: "unavailable", time });
  }
  const started = Date.now();
  try {
    const { error } = await supabase.from("profiles").select("id").limit(1);
    if (error) throw error;
    res.json({ ok: true, database: "ok", latency_ms: Date.now() - started, time });
  } catch (err) {
    console.error("health/db failed:", err.message);
    res.status(503).json({ ok: false, database: "unavailable", time });
  }
});

// ── Auth helpers ──────────────────────────────────────────────
function displayName(user) {
  const md = user.user_metadata || {};
  const raw = md.display_name || md.username || (user.email || "").split("@")[0] || "user";
  return String(raw).trim().slice(0, 40) || "user";
}

function bearerToken(req) {
  // Authorization header only. A ?token= bearer would land in proxy logs,
  // browser history and Referer headers; the client always sends the header.
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7).trim();
  return "";
}

const requireAuth = asyncHandler(async (req, res, next) => {
  if (!ready) return res.status(503).json({ error: "Server is not configured yet." });
  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: "Authentication required." });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data || !data.user) {
    return res.status(401).json({ error: "Authentication required." });
  }
  req.user   = data.user;
  req.author = displayName(data.user);
  next();
});

// ── Rate limiting (in-memory, fixed window) ─────────────────
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.reset <= now) hits.delete(key);
    }
  }, windowMs).unref();
  return (req, res, next) => {
    const key  = req.ip;
    const now  = Date.now();
    const curr = hits.get(key);
    if (!curr || curr.reset <= now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    curr.count++;
    if (curr.count > max) {
      res.setHeader("Retry-After", Math.ceil((curr.reset - now) / 1000));
      return res.status(429).json({ error: "Too many attempts. Try again later." });
    }
    next();
  };
}
const postLimiter  = rateLimit({ windowMs: 60 * 1000, max: 30 });
const loginLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });
// Reads are cheap for the caller but not for us: every attachment on a page
// costs a Storage signing round-trip, so an unbounded GET is the easiest way to
// take the whole instance down. Generous enough for a client polling the feed.
const getLimiter   = rateLimit({ windowMs: 60 * 1000, max: 120 });
const refreshLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });

// ICE servers for 1:1 calls. STUN is always present; TURN is added when the
// deployment supplies credentials, so strict/symmetric NATs can relay media.
app.get("/api/ice-servers", getLimiter, requireAuth, (req, res) => {
  const iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
  if (TURN_URLS.length) {
    if (TURN_SECRET) {
      // coturn REST API ephemeral credential: username is "<expiry>:<user>".
      const expires = Math.floor(Date.now() / 1000) + TURN_TTL_SECONDS;
      const username = `${expires}:${req.user.id}`;
      const credential = crypto.createHmac("sha1", TURN_SECRET).update(username).digest("base64");
      iceServers.push({ urls: TURN_URLS, username, credential });
    } else if (TURN_USERNAME && TURN_CREDENTIAL) {
      iceServers.push({ urls: TURN_URLS, username: TURN_USERNAME, credential: TURN_CREDENTIAL });
    }
  }
  res.setHeader("Cache-Control", "no-store");
  res.json({ iceServers });
});

// ── POST /api/legacy-login ───────────────────────────────────
// Sign-in fallback for accounts created BEFORE the username system: they live
// under a real email, so <username>@walltap.local misses them.
//
// The old /api/resolve-login returned that real email to anyone who asked, which
// leaked every legacy user's email and confirmed which usernames exist. Here the
// email never leaves the server: the server verifies the password itself and
// hands back only session tokens. Every failure — unknown user, wrong password,
// malformed input — gives the same 401, so nothing about the account is revealed.
const legacyLoginLimiter = rateLimit({ windowMs: 60 * 1000, max: 10 });

app.post("/api/legacy-login", legacyLoginLimiter, asyncHandler(async (req, res) => {
  const fail = () => res.status(401).json({ error: "Wrong username or password." });
  const body = req.body || {};
  const username = String(body.username || "").trim().toLowerCase().slice(0, 40);
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !password || password.length > 200 || !SUPABASE_URL || !SUPABASE_ANON_KEY) return fail();

  const { data, error } = await supabase
    .from("admin_profiles")
    .select("email")
    .eq("username", username)
    .maybeSingle();
  if (error) return res.status(500).json({ error: "Login failed. Try again." });
  if (!data || !data.email) return fail();

  // Fresh client per request: signInWithPassword keeps the session in the client
  // instance, so a shared one would mix up concurrent logins.
  const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: signIn, error: signErr } = await anon.auth.signInWithPassword({
    email: data.email,
    password
  });
  if (signErr || !signIn || !signIn.session) return fail();

  res.json({
    access_token:  signIn.session.access_token,
    refresh_token: signIn.session.refresh_token
  });
}));

// -- One-time recovery codes ------------------------------------------------
// Generated while signed in and stored only as SHA-256 hashes. A user who
// forgets their password can reset it with username + code + new password.
const recoveryLimiter = rateLimit({ windowMs: 60 * 1000, max: 10 });
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I/O/0/1

function normRecoveryCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 32);
}

function hashRecoveryCode(code) {
  return crypto.createHash("sha256").update(normRecoveryCode(code)).digest("hex");
}

function newRecoveryCode() {
  const bytes = crypto.randomBytes(12);
  let out = "";
  for (let i = 0; i < 12; i++) out += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}

// Generate a fresh batch. Requires the current password so a stolen session
// alone cannot mint itself a permanent way back in.
app.post("/api/recovery-codes", recoveryLimiter, requireAuth, asyncHandler(async (req, res) => {
  const password = typeof (req.body || {}).password === "string" ? req.body.password : "";
  if (!password || password.length > 200) {
    return res.status(400).json({ error: "Enter your current password." });
  }
  const email = req.user.email;
  if (!email) return res.status(400).json({ error: "This account cannot use recovery codes." });

  const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { error: checkErr } = await anon.auth.signInWithPassword({ email, password });
  if (checkErr) return res.status(401).json({ error: "Wrong password." });

  const codes = Array.from({ length: 8 }, newRecoveryCode);
  try {
    // Replace the unused batch so regenerating invalidates old codes.
    await supabase.from("recovery_codes").delete()
      .eq("user_id", req.user.id).is("used_at", null);
    const { error } = await supabase.from("recovery_codes").insert(
      codes.map(code => ({ user_id: req.user.id, code_hash: hashRecoveryCode(code) }))
    );
    if (error) throw error;
  } catch (err) {
    console.error("recovery codes insert failed:", err.message);
    return res.status(500).json({ error: "Could not generate recovery codes." });
  }

  logEvent("recovery_codes_generated", req.user.id, { count: codes.length });
  res.status(201).json({ codes });
}));

// Username + one unused code + new password. Every failure is the same 401 so
// this cannot be used to discover usernames or which codes exist.
app.post("/api/recovery/verify", recoveryLimiter, asyncHandler(async (req, res) => {
  const fail = () => res.status(401).json({ error: "Invalid username or recovery code." });
  if (!ready || !supabase) return res.status(503).json({ error: "Server is not ready." });

  const body = req.body || {};
  const username = String(body.username || "").trim().toLowerCase().slice(0, 40);
  const code = normRecoveryCode(body.code);
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !code || password.length < 6 || password.length > 200) return fail();

  try {
    const { data: profile, error: profileErr } = await supabase
      .from("profiles").select("id").eq("username", username).maybeSingle();
    if (profileErr) throw profileErr;
    if (!profile) return fail();

    const { data: row, error: codeErr } = await supabase
      .from("recovery_codes").select("id")
      .eq("user_id", profile.id).eq("code_hash", hashRecoveryCode(code))
      .is("used_at", null).maybeSingle();
    if (codeErr) throw codeErr;
    if (!row) return fail();

    const { data: authUser, error: userErr } = await supabase.auth.admin.getUserById(profile.id);
    if (userErr || !authUser || !authUser.user || !authUser.user.email) {
      return res.status(500).json({ error: "Password reset failed. Try again." });
    }

    const { error: updateErr } = await supabase.auth.admin.updateUserById(profile.id, { password });
    if (updateErr) {
      console.error("recovery password update failed:", updateErr.message);
      return res.status(500).json({ error: "Password reset failed. Try again." });
    }
    await supabase.from("recovery_codes").update({ used_at: new Date().toISOString() }).eq("id", row.id);

    // Return a session so the browser can enter the app immediately.
    const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: signIn } = await anon.auth.signInWithPassword({
      email: authUser.user.email,
      password
    });
    logEvent("password_reset_recovery", profile.id, {});
    res.json({
      ok: true,
      access_token:  signIn && signIn.session ? signIn.session.access_token  : null,
      refresh_token: signIn && signIn.session ? signIn.session.refresh_token : null
    });
  } catch (err) {
    console.error("recovery verify failed:", err.message);
    res.status(500).json({ error: "Password reset failed. Try again." });
  }
}));

// Feed paging. The default page is deliberately small: it is also the number of
// Storage signing calls a single page load can cost.
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE     = 200;
const MAX_REFRESH_IDS   = 200;

// ── Storage helpers ───────────────────────────────────────────
function signUrl(name) {
  if (!name) return Promise.resolve("");
  return supabase.storage.from(STORAGE_BUCKET).createSignedUrl(name, SIGNED_URL_TTL_SECONDS)
    .then(({ data, error }) => {
      if (error) { console.error("createSignedUrl failed:", error.message); return ""; }
      return data.signedUrl;
    });
}

const THUMB_MAX = 400;
const THUMB_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
async function makeImageThumbnail(buffer, mimetype) {
  if (!MEDIA_PREVIEWS_ENABLED) return null;
  if (!THUMB_IMAGE_MIMES.has(mimetype)) return null;
  try {
    const sharp = require("sharp");
    const out = await sharp(buffer, { failOnError: false })
      .rotate()
      .resize({ width: THUMB_MAX, height: THUMB_MAX, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 72 })
      .toBuffer();
    return { buffer: out, mimetype: "image/jpeg", ext: ".jpg", size: out.length };
  } catch (_) {
    return null; // thumbnails never fail an upload
  }
}

function isUuid(v) {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
}

// ── Activity logging (failsafe — never breaks a user request) ──
async function logEvent(event_type, user_id, metadata = {}) {
  try {
    // supabase-js resolves with { error } rather than throwing, so a try/catch
    // alone silently swallows every failure — check the result explicitly.
    const { error } = await supabase.from("events").insert({ event_type, user_id, metadata });
    if (error) console.error(`logEvent(${event_type}) failed:`, error.message);
  } catch (err) {
    console.error(`logEvent(${event_type}) threw:`, err.message);
  }
}

// ── Post helpers ──────────────────────────────────────────────
// -- Rooms: membership helpers --------------------------------
const MAX_ROOMS_PER_USER = 30;
const MAX_MEMBERS        = 200;
const UUID_RE            = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVITE_ALPHABET    = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function newInviteCode() {
  let c = "";
  for (let i = 0; i < 10; i++) c += INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)];
  return c;
}
function cleanRoomName(v) {
  return String(v || "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
}
const normInvite = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

async function membershipOf(roomId, userId) {
  if (!UUID_RE.test(String(roomId || ""))) return null;
  const { data: m, error } = await supabase
    .from("room_members").select("room_id, role, last_read_at, muted_until")
    .eq("room_id", roomId).eq("user_id", userId).maybeSingle();
  if (error || !m) return null;
  const { data: room } = await supabase
    .from("rooms").select("id, name, owner_id, invite_code, mode, active_key_id, rotation_needed")
    .eq("id", roomId).is("deleted_at", null).maybeSingle();
  if (!room) return null;
  return { ...m, room };
}

async function isAdmin(userId) {
  if (!userId) return false;
  const { data } = await supabase.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
  return !!(data && data.is_admin);
}

// Content-free moderation notification to the room owner and platform admins.
// Fire-and-forget: a push failure never fails the report request, and neither
// message text, note text nor reporter identity is included.
function notifyReportRecipients(recipientIds, roomId, roomName) {
  if (!hasVapid() || !recipientIds.length) return;
  for (const userId of new Set(recipientIds)) {
    try {
      notify.sendToUser(supabase, userId, {
        title: "Walltap",
        body: roomName ? `New report in ${roomName}` : "New report for review",
        tag: "walltap-report",
        type: "report",
        url: roomId ? `/?n=report&room=${encodeURIComponent(roomId)}` : "/?n=report",
        renotify: false
      }).catch(() => {});
    } catch (_) {}
  }
}

async function moveFilesAway(postIds) {
  if (!postIds || !postIds.length) return;
  try {
    const { data: fRows } = await supabase.from("post_files").select("file_name").in("post_id", postIds);
    const names = (fRows || []).map(f => f.file_name).filter(Boolean);
    await Promise.all(names.map(async (name) => {
      const { error } = await supabase.storage.from(STORAGE_BUCKET).move(name, `deleted/${name}`);
      if (error) console.error("move deleted file failed:", error.message);
    }));
  } catch (err) {
    console.error("moving attachments failed:", err.message);
  }
}

// Curated reaction palette shared with public/app.js (quick 6 + 24-picker).
const REACTION_EMOJIS = new Set([
  "👍", "👎", "❤️", "🧡", "💛", "💚", "💙", "💜",
  "😂", "😍", "😮", "😢", "😡", "🔥", "🎉", "👏",
  "🙏", "💯", "✨", "🚀", "😭", "🥳", "🤔", "👀"
]);

async function fetchReactionsByPost(postIds, userId) {
  const byId = new Map();
  if (!postIds.length) return byId;
  const { data, error } = await supabase.from("post_reactions").select("post_id, user_id, emoji").in("post_id", postIds);
  if (error) throw error;
  for (const r of (data || [])) {
    const entry = byId.get(r.post_id) || { counts: {}, mine: [] };
    entry.counts[r.emoji] = (entry.counts[r.emoji] || 0) + 1;
    if (userId && r.user_id === userId) entry.mine.push(r.emoji);
    byId.set(r.post_id, entry);
  }
  for (const [id, entry] of byId) {
    entry.reactions = Object.entries(entry.counts).map(([emoji, count]) => ({ emoji, count })).sort((a,b)=>b.count-a.count);
    entry.myReactions = entry.mine;
    byId.set(id, entry);
  }
  return byId;
}

async function fetchReplyTargets(ids) {
  const byId = new Map();
  const wanted = [...new Set((ids || []).filter(Boolean))];
  if (!wanted.length) return byId;
  const { data, error } = await supabase.from("posts").select("id, author, text, room_id, deleted_at").in("id", wanted);
  if (error) throw error;
  for (const r of (data || [])) byId.set(r.id, r);
  return byId;
}

function canSeeReply(target, viewerRoomId) {
  if (!target || target.deleted_at) return false;
  return (target.room_id || null) === (viewerRoomId || null);
}

async function rowToPost(row, files = [], extras = {}) {
  const urls = await Promise.all(files.map(f => signUrl(f.file_name)));
  const thumbUrls = await Promise.all(files.map(f => f.thumb_name ? signUrl(f.thumb_name) : Promise.resolve("")));
  // Secret rooms disable reactions: never expose reaction data for ciphertext posts,
  // even if a legacy/DB-level row exists on the post.
  const isEncrypted = !!row.encrypted;
  const r = isEncrypted ? null : (extras.reactions && extras.reactions.get(row.id));
  let replyTo = null;
  if (row.reply_to && extras.replies) {
    const t = extras.replies.get(row.reply_to);
    if (canSeeReply(t, row.room_id || null)) {
      replyTo = { id: t.id, author: t.author, text: String(t.text || "").slice(0, 120) };
    }
  }
  return {
    id:        row.id,
    text:      row.text,
    author:    row.author,
    authorId:  row.author_id,
    roomId:    row.room_id || null,
    isBot:     !!row.is_bot,
    botName:   row.bot_name || null,
    replyTo,
    editedAt:  row.edited_at || null,
    forwarded: !!row.forwarded_from,
    timestamp: row.timestamp,
    reactions: (r && r.reactions) || [],
    myReactions: (r && r.myReactions) || [],
    files:     files.map((f, i) => ({
      filename: f.file_name,
      original: f.file_original,
      size:     f.file_size,
      mimetype: f.file_mimetype,
      url:      urls[i] || "",
      thumbUrl: thumbUrls[i] || ""
    })),
    encrypted: isEncrypted,
    ciphertext: row.ciphertext || null,
    nonce: row.nonce || null,
    keyId: row.key_id || null,
    encVersion: row.enc_version || null
  };
}

// Only the post_files belonging to the page being rendered. Selecting the whole
// table is what used to hit PostgREST's 1000-row ceiling and silently truncate
// attachments on large boards.
async function fetchFilesByPost(postIds) {
  const byId = new Map();
  if (!postIds.length) return byId;
  const { data, error } = await supabase.from("post_files").select("*").in("post_id", postIds);
  if (error) throw error;
  for (const f of data) {
    const list = byId.get(f.post_id) || [];
    list.push(f);
    byId.set(f.post_id, list);
  }
  return byId;
}

// ── GET /api/posts ────────────────────────────────────────────
// Paged: ?limit=<n> (default 50, max 200) and ?before=<timestamp> for older
// pages. The newest page comes back by default — ordering ascending and then
// truncating would show a new visitor the 50 *oldest* posts on the board.
// Response stays a plain array, oldest-first, to match the bottom-anchored feed.

// -- Notification prefs / push --------------------------------
const prefsLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });
const pushLimiter  = rateLimit({ windowMs: 60 * 1000, max: 30 });
const callNotifyLimiter = rateLimit({ windowMs: 60 * 1000, max: 20 });

async function markSeenThrottled(userId) {
  try { await notify.markSeen(supabase, userId); } catch (_) {}
}

app.get("/api/notification-prefs", prefsLimiter, requireAuth, asyncHandler(async (req, res) => {
  try {
    const prefs = await notify.getPrefs(supabase, req.user.id);
    res.json({ prefs });
  } catch (_) {
    res.status(500).json({ error: "Failed to load notification preferences." });
  }
}));

app.put("/api/notification-prefs", prefsLimiter, requireAuth, asyncHandler(async (req, res) => {
  const prefs = notify.normalizePrefs(req.body || {}, req.user.id);
  if (prefs && prefs.error) return res.status(400).json({ error: prefs.error });
  try {
    const { data, error } = await notify.upsertPrefs(supabase, prefs);
    if (error) return res.status(500).json({ error: "Failed to save notification preferences." });
    res.json({ prefs: data || prefs });
  } catch (_) {
    res.status(500).json({ error: "Failed to save notification preferences." });
  }
}));

app.get("/api/push/key", pushLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!hasVapid()) return res.status(404).json({ error: "Push not configured." });
  res.json({ key: getPublicKey() });
}));

app.post("/api/push/subscribe", pushLimiter, requireAuth, asyncHandler(async (req, res) => {
  const sub = req.body && req.body.subscription;
  if (!sub || typeof sub !== "object") return res.status(400).json({ error: "Invalid subscription." });
  const endpoint = String(sub.endpoint || "");
  if (!isAllowedEndpoint(endpoint)) return res.status(400).json({ error: "Invalid subscription." });
  const keys = sub.keys || {};
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string") {
    return res.status(400).json({ error: "Invalid subscription." });
  }
  try {
    const result = await notify.saveSubscription(supabase, req.user.id, sub);
    if (result.error) return res.status(400).json({ error: "Invalid subscription." });
    logEvent("optin_accepted", req.user.id, { source: "push" });
    res.status(201).json({ ok: true });
  } catch (_) {
    res.status(500).json({ error: "Failed to save subscription." });
  }
}));

app.post("/api/push/unsubscribe", pushLimiter, requireAuth, asyncHandler(async (req, res) => {
  const endpoint = String((req.body && req.body.endpoint) || "");
  if (!endpoint) return res.status(400).json({ error: "Invalid subscription." });
  try {
    await notify.removeSubscription(supabase, req.user.id, endpoint);
    res.json({ ok: true });
  } catch (_) {
    res.status(500).json({ error: "Failed to remove subscription." });
  }
}));


// Client analytics/logging endpoint (limited event types)
const clientLogLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });
app.post("/api/log-event", clientLogLimiter, requireAuth, asyncHandler(async (req, res) => {
  const eventType = String((req.body && req.body.event_type) || "");
  const allowed = new Set(["optin_shown", "optin_accepted", "notification_clicked"]);
  if (!allowed.has(eventType)) return res.status(400).json({ error: "Invalid event." });
  const metadata = (req.body && typeof req.body.metadata === "object" && req.body.metadata) ? req.body.metadata : {};
  // sanitize metadata (small, no message text)
  const safe = {};
  for (const [k,v] of Object.entries(metadata).slice(0, 10)) {
    if (typeof v === "string") safe[k] = v.slice(0, 80);
    else if (typeof v === "number" || typeof v === "boolean") safe[k] = v;
  }
  logEvent(eventType, req.user.id, safe);
  res.json({ ok: true });
}));

app.post("/api/notifications/seen", pushLimiter, requireAuth, asyncHandler(async (req, res) => {
  try {
    await notify.markSeen(supabase, req.user.id, { force: true });
    res.json({ ok: true });
  } catch (_) {
    res.status(500).json({ error: "Failed." });
  }
}));

// -- 1:1 Calls / missed-call log (Phase 3) -----------------------------------
// The server owns call state so multiple devices cannot start two calls or
// record the same missed call twice. Group calls are explicitly out of scope.
const callEventLimiter = rateLimit({ windowMs: 60 * 1000, max: 40 });

async function persistCallEvent(rec) {
  if (!CALL_LOG_ENABLED || !supabase) return;
  try {
    const { error } = await supabase.from("call_events").upsert({
      id: rec.id,
      caller: rec.caller,
      callee: rec.callee,
      started_at: new Date(rec.startedAt).toISOString(),
      answered_at: rec.answeredAt ? new Date(rec.answeredAt).toISOString() : null,
      ended_at: new Date(rec.endedAt).toISOString(),
      reason: rec.reason
    }, { onConflict: "id", ignoreDuplicates: true });
    if (error) console.error("call_events insert failed:", error.message);
  } catch (err) {
    console.error("call_events insert threw:", err.message);
  }
}

const callRegistry = callHelpers.createCallRegistry({
  onRecord: (rec) => { persistCallEvent(rec).catch(() => {}); }
});

// Call push notify: client calls when inviting a peer, carrying the call's UUID
// so a tapped push restores that exact call state (and stale pushes are ignored).
app.post("/api/call/notify", callNotifyLimiter, requireAuth, asyncHandler(async (req, res) => {
  const to = String((req.body && req.body.to) || "");
  const callId = String((req.body && req.body.callId) || "");
  if (!to || to === req.user.id || to.length > 100 || !UUID_RE.test(to)) {
    return res.status(400).json({ error: "Invalid request." });
  }
  // Legacy clients without a callId still work; the server mints one for them.
  const effectiveCallId = callId || crypto.randomUUID();
  if (callId && !callHelpers.isValidCallId(callId)) {
    return res.status(400).json({ error: "Invalid call id." });
  }
  try {
    const { data: target } = await supabase.from("profiles").select("id").eq("id", to).maybeSingle();
    if (!target) return res.status(404).json({ error: "Not found." });
    const started = callRegistry.begin(effectiveCallId, req.user.id, to);
    if (started.invalid) return res.status(400).json({ error: "Invalid call id." });
    if (started.stale) return res.status(410).json({ error: "Call expired." });
    if (started.busy) return res.status(409).json({ error: "Busy.", busy: true, callId: started.busyCallId });
    if (!started.existing) {
      // fire-and-forget: notifications never fail a request
      notify.notifyIncomingCall(supabase, logEvent, to, req.author, { callId: effectiveCallId }).catch(() => {});
    }
    res.json({ ok: true, callId: effectiveCallId, expiresAt: new Date(started.expiresAt).toISOString() });
  } catch (_) {
    res.status(500).json({ error: "Failed to send notification." });
  }
}));

// Missed-call log for the header: count badge + list, newest first.
// Static paths must be registered before /api/calls/:callId.
app.get("/api/calls/missed", callEventLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!CALL_LOG_ENABLED) return res.status(404).json({ error: "Not found." });
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 50));
  try {
    const [{ data: rows }, { data: pref }] = await Promise.all([
      supabase.from("call_events").select("id, caller, started_at, ended_at, reason")
        .eq("callee", req.user.id).eq("reason", "missed")
        .order("started_at", { ascending: false }).limit(limit),
      supabase.from("notification_prefs").select("missed_seen_at").eq("user_id", req.user.id).maybeSingle()
    ]);
    const list = rows || [];
    const seenAt = pref && pref.missed_seen_at ? Date.parse(pref.missed_seen_at) : 0;
    const ids = [...new Set(list.map(r => r.caller))];
    const { data: profiles } = ids.length
      ? await supabase.from("profiles").select("id, username").in("id", ids)
      : { data: [] };
    const names = new Map((profiles || []).map(p => [p.id, p.username]));
    const missed = list.map(r => ({
      id: r.id, caller: r.caller, callerName: names.get(r.caller) || "user",
      startedAt: r.started_at, endedAt: r.ended_at, reason: r.reason,
      unread: Number.isFinite(seenAt) && Date.parse(r.started_at) > seenAt
    }));
    res.json({ missed, unread: missed.filter(m => m.unread).length });
  } catch (_) {
    res.status(500).json({ error: "Failed." });
  }
}));

app.post("/api/calls/missed/seen", callEventLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!CALL_LOG_ENABLED) return res.status(404).json({ error: "Not found." });
  try {
    const now = new Date().toISOString();
    const { error } = await supabase.from("notification_prefs").upsert(
      { user_id: req.user.id, missed_seen_at: now, updated_at: now },
      { onConflict: "user_id" }
    );
    if (error) throw error;
    res.json({ ok: true });
  } catch (_) {
    res.status(500).json({ error: "Failed." });
  }
}));

// State lookup for a push tap or a second device: only caller/callee can see it.
app.get("/api/calls/:callId", callEventLimiter, requireAuth, asyncHandler(async (req, res) => {
  const st = callRegistry.state(req.params.callId, req.user.id);
  if (!st) return res.status(404).json({ error: "Not found." });
  if (st.state !== "ended") {
    try {
      const { data: profiles } = await supabase.from("profiles").select("id, username")
        .in("id", [st.caller, st.callee]);
      const names = new Map((profiles || []).map(p => [p.id, p.username]));
      st.callerName = names.get(st.caller) || "user";
      st.calleeName = names.get(st.callee) || "user";
    } catch (_) {}
  }
  res.json(st);
}));

// Terminal / answered call transitions. Terminal outcomes are idempotent and
// the 30s ring window expires stale callIds instead of recording them.
app.post("/api/calls/:callId/event", callEventLimiter, requireAuth, asyncHandler(async (req, res) => {
  const outcome = String((req.body && req.body.outcome) || "").trim().toLowerCase();
  const result = callRegistry.event(req.params.callId, req.user.id, outcome);
  if (result.invalid) return res.status(400).json({ error: "Invalid outcome." });
  if (result.notFound) return res.status(404).json({ error: "Not found." });
  if (result.stale) return res.status(410).json({ error: "Call expired." });
  res.json({ ok: true, callId: req.params.callId, answered: !!result.answered, recorded: !!result.recorded });
}));

// Single event read: only the caller or callee may read it (others get 404).
app.get("/api/calls/events/:id", callEventLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!CALL_LOG_ENABLED || !UUID_RE.test(req.params.id)) return res.status(404).json({ error: "Not found." });
  try {
    const { data } = await supabase.from("call_events").select("*")
      .eq("id", req.params.id).maybeSingle();
    if (!data || (data.caller !== req.user.id && data.callee !== req.user.id)) {
      return res.status(404).json({ error: "Not found." });
    }
    res.json({ event: {
      id: data.id, caller: data.caller, callee: data.callee,
      startedAt: data.started_at, answeredAt: data.answered_at,
      endedAt: data.ended_at, reason: data.reason
    } });
  } catch (_) {
    res.status(500).json({ error: "Failed." });
  }
}));


function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// -- Search (Phase 4) --------------------------------------------------------
// Server-side FTS only. Scoped to public board + caller's rooms. Never returns
// deleted or hidden messages. No query text in logs.
const searchLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });
app.get("/api/search", searchLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!SEARCH_ENABLED) return res.status(404).json({ error: "Not found." });
  const q = String(req.query.q || "").trim().slice(0, 120);
  if (q.length < 2) return res.status(400).json({ error: "Search query must be at least 2 characters." });
  const roomId = req.query.room ? String(req.query.room) : null;
  const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 20));
  const offset = Math.min(500, Math.max(0, Number(req.query.offset) || 0));

  if (roomId) {
    if (!UUID_RE.test(roomId)) return res.status(404).json({ error: "Not found." });
    const member = await membershipOf(roomId, req.user.id);
    if (!member) return res.status(404).json({ error: "Not found." });
  }

  const pool = getDbPool();
  if (!pool) return res.status(503).json({ error: "Search is unavailable." });

  const params = [q, req.user.id, limit, offset];
  let scope = `(p.room_id IS NULL
      OR EXISTS (SELECT 1 FROM room_members m WHERE m.room_id = p.room_id AND m.user_id = $2))`;
  if (roomId) {
    params.push(roomId);
    scope = `p.room_id = $5`;
  }
  const where = `p.deleted_at IS NULL
    AND p.search_tsv @@ websearch_to_tsquery('simple', $1)
    AND NOT EXISTS (SELECT 1 FROM post_hidden h WHERE h.post_id = p.id AND h.user_id = $2)
    AND NOT EXISTS (SELECT 1 FROM rooms r WHERE r.id = p.room_id AND r.mode = 'secret')
    AND ${scope}`;

  const sql = `
    SELECT p.id, p.author_id, p.author, p.text, p.timestamp, p.room_id, p.reply_to, p.edited_at, p.is_bot, p.bot_name,
           ts_rank_cd(p.search_tsv, websearch_to_tsquery('simple', $1)) AS rank
    FROM posts p
    WHERE ${where}
    ORDER BY rank DESC, p.timestamp DESC
    LIMIT $3 OFFSET $4`;
  try {
    const { rows } = await pool.query(sql, params);
    const postIds = rows.map(r => r.id);
    const filesByPost = await fetchFilesByPost(postIds);
    const reactionsByPost = await fetchReactionsByPost(postIds, req.user.id);
    const replyTargets = await fetchReplyTargets(rows.map(r => r.reply_to).filter(Boolean));
    const posts = await Promise.all(rows.map(r => rowToPost({
      id: r.id, author_id: r.author_id, author: r.author, text: r.text, timestamp: Number(r.timestamp),
      room_id: r.room_id, reply_to: r.reply_to, edited_at: r.edited_at, is_bot: r.is_bot, bot_name: r.bot_name,
      encrypted: false, ciphertext: null, nonce: null, key_id: null, enc_version: null
    }, filesByPost.get(r.id) || [], { reactions: reactionsByPost, replies: replyTargets })));

    logEvent("search_used", req.user.id, { scope: roomId ? "room" : "all", results: posts.length });
    res.json({ posts, q, limit, offset });
  } catch (err) {
    // Bad tsquery syntax or transient DB error: no query text in logs.
    if (err && err.code === "42601") return res.status(400).json({ error: "Invalid search query." });
    console.error("GET /api/search failed:", err.message);
    return res.status(500).json({ error: "Search failed." });
  }
}));

// -- Export (Phase 4) --------------------------------------------------------
const exportLimiter = rateLimit({ windowMs: 60 * 1000, max: 10 });
app.get("/api/rooms/:id/export", exportLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!EXPORT_ENABLED) return res.status(404).json({ error: "Not found." });
  const roomId = req.params.id;
  if (!UUID_RE.test(roomId)) return res.status(404).json({ error: "Not found." });
  const member = await membershipOf(roomId, req.user.id);
  if (!member) return res.status(404).json({ error: "Not found." });

  const format = String(req.query.format || "json").toLowerCase();
  if (format !== "json" && format !== "html") return res.status(400).json({ error: "Invalid format." });
  const limit = 1000;

  const { data: room } = await supabase.from("rooms").select("id,name,mode").eq("id", roomId).is("deleted_at", null).maybeSingle();
  if (!room) return res.status(404).json({ error: "Not found." });
  if (room.mode === "secret") return res.status(409).json({ error: "Export is not available for secret rooms." });

  const { data: rows, error } = await supabase
    .from("posts").select("id, author, author_id, text, timestamp, edited_at")
    .eq("room_id", roomId).is("deleted_at", null)
    .order("timestamp", { ascending: true }).limit(limit + 1);
  if (error) return res.status(500).json({ error: "Export failed." });
  const capped = (rows || []).length > limit;
  const items = (rows || []).slice(0, limit).map(r => ({
    id: r.id, author: r.author || "user", authorId: r.author_id,
    text: String(r.text || ""), timestamp: Number(r.timestamp),
    editedAt: r.edited_at || null,
  }));

  logEvent("export_used", req.user.id, { room_id: roomId, format, count: items.length, capped });

  if (format === "html") {
    const title = `Walltap export - ${escapeHtml(room.name || "room")}`;
    const body = items.map(m => {
      const when = new Date(m.timestamp).toISOString();
      return `<li><div class="meta"><strong>${escapeHtml(m.author)}</strong> <time datetime="${escapeHtml(when)}">${escapeHtml(when)}</time></div><div class="text">${escapeHtml(m.text)}</div></li>`;
    }).join("\n");
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:system-ui,sans-serif;max-width:800px;margin:24px auto;padding:0 16px;}li{margin:0 0 12px;} .meta{color:#555;font-size:12px;} .text{white-space:pre-wrap;}</style></head><body><h1>${title}</h1><p>Exported ${items.length} message(s)${capped ? " (capped)" : ""}.</p><ol>${body}</ol></body></html>`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="walltap-room-${roomId}-export.html"`);
    return res.send(html);
  }

  res.setHeader("Content-Disposition", `attachment; filename="walltap-room-${roomId}-export.json"`);
  res.json({ room: { id: room.id, name: room.name }, exportedAt: new Date().toISOString(), capped, count: items.length, messages: items });
}));

// -- Bots & webhooks (Phase 4) ----------------------------------------------
// Owner-configured per room. Inbound secrets stored as hashes only. Outbound
// signed with HMAC-SHA256 + timestamp. SSRF protections are mandatory.
const BOTS_ENABLED_SAFE = () => BOTS_ENABLED;
function hashSecret(s) { return crypto.createHash("sha256").update(String(s)).digest("hex"); }
function makeSecret(prefix = "") { return prefix + crypto.randomBytes(24).toString("base64url"); }
const botCreateLimiter = rateLimit({ windowMs: 60 * 1000, max: 10 });
const botInboundLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });

async function requireRoomOwner(roomId, userId) {
  if (!UUID_RE.test(String(roomId || ""))) return { ok: false, status: 404 };
  const member = await membershipOf(roomId, userId);
  if (!member) return { ok: false, status: 404 };
  if (member.role !== "owner") return { ok: false, status: 403 };
  const { data: room } = await supabase.from("rooms").select("id,name").eq("id", roomId).is("deleted_at", null).maybeSingle();
  if (!room) return { ok: false, status: 404 };
  return { ok: true, member, room };
}

function safeBotName(name) {
  const n = String(name || "").trim().slice(0, 40);
  return n || "bot";
}

app.post("/api/rooms/:id/bots", botCreateLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!BOTS_ENABLED_SAFE()) return res.status(404).json({ error: "Not found." });
  const authz = await requireRoomOwner(req.params.id, req.user.id);
  if (!authz.ok) return res.status(authz.status).json({ error: "Not found." });
  if (authz.room.mode === "secret") return res.status(409).json({ error: "Bots are not available in secret rooms." });
  const name = safeBotName(req.body && req.body.name);
  const secret = makeSecret("wbt_");
  const secretHash = hashSecret(secret);
  const { data, error } = await supabase.from("room_bots").insert({
    room_id: req.params.id, created_by: req.user.id, name, secret_hash: secretHash
  }).select("id, room_id, name, created_at").single();
  if (error) return res.status(500).json({ error: "Failed to create bot." });
  logEvent("bot_created", req.user.id, { room_id: req.params.id, bot_id: data.id });
  res.status(201).json({ bot: { id: data.id, roomId: data.room_id, name: data.name, createdAt: data.created_at }, secret }); // shown once
}));

app.get("/api/rooms/:id/bots", botCreateLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!BOTS_ENABLED_SAFE()) return res.status(404).json({ error: "Not found." });
  const authz = await requireRoomOwner(req.params.id, req.user.id);
  if (!authz.ok) return res.status(authz.status).json({ error: "Not found." });
  const { data, error } = await supabase.from("room_bots").select("id, name, created_at, revoked_at")
    .eq("room_id", req.params.id).order("created_at", { ascending: false }).limit(50);
  if (error) return res.status(500).json({ error: "Failed to load bots." });
  res.json({ bots: (data || []).map(b => ({ id: b.id, name: b.name, createdAt: b.created_at, revokedAt: b.revoked_at })) });
}));

app.post("/api/rooms/:id/bots/:botId/revoke", botCreateLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!BOTS_ENABLED_SAFE()) return res.status(404).json({ error: "Not found." });
  const authz = await requireRoomOwner(req.params.id, req.user.id);
  if (!authz.ok) return res.status(authz.status).json({ error: "Not found." });
  const botId = req.params.botId;
  if (!UUID_RE.test(botId)) return res.status(404).json({ error: "Not found." });
  const { error } = await supabase.from("room_bots").update({ revoked_at: new Date().toISOString() })
    .eq("id", botId).eq("room_id", req.params.id).is("revoked_at", null);
  if (error) return res.status(500).json({ error: "Failed to revoke bot." });
  logEvent("bot_revoked", req.user.id, { room_id: req.params.id, bot_id: botId });
  res.json({ ok: true });
}));

app.post("/api/bots/:botId/inbound", botInboundLimiter, asyncHandler(async (req, res) => {
  if (!BOTS_ENABLED_SAFE()) return res.status(404).json({ error: "Not found." });
  const botId = req.params.botId;
  if (!UUID_RE.test(botId)) return res.status(404).json({ error: "Not found." });
  const secret = String(req.get("x-walltap-bot-secret") || "");
  if (!secret) return res.status(401).json({ error: "Unauthorized." });
  const { data: bot, error } = await supabase.from("room_bots").select("id, room_id, name, secret_hash, revoked_at")
    .eq("id", botId).maybeSingle();
  if (error || !bot || bot.revoked_at) return res.status(404).json({ error: "Not found." });
  const expected = String(bot.secret_hash || "");
  const got = hashSecret(secret);
  const a = Buffer.from(expected, "hex"); const b = Buffer.from(got, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "Unauthorized." });

  const text = String((req.body && req.body.text) || "").trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: "Text is required." });
  const { data: room } = await supabase.from("rooms").select("id,name,mode").eq("id", bot.room_id).is("deleted_at", null).maybeSingle();
  if (!room) return res.status(404).json({ error: "Not found." });
  if (room.mode === "secret") return res.status(409).json({ error: "Bots are not available in secret rooms." });

  const id = crypto.randomUUID();
  const timestamp = Date.now();
  const author = `[bot] ${safeBotName(bot.name)}`.slice(0, 60);
  const { error: insErr } = await supabase.from("posts").insert({
    id, text, author, author_id: null, room_id: bot.room_id, timestamp, is_bot: true, bot_name: safeBotName(bot.name)
  });
  if (insErr) return res.status(500).json({ error: "Failed to post message." });
  broadcast("room-activity", { roomId: bot.room_id, postId: id, kind: "created" });
  logEvent("bot_message_created", null, { room_id: bot.room_id, bot_id: botId, post_id: id });
  queueOutboundWebhooks(bot.room_id, "message.created", { roomId: bot.room_id, postId: id, author, isBot: true }).catch(() => {});
  res.status(201).json({ ok: true, id });
}));

function webhookSignature(secret, timestamp, body) { return ssrf.signWebhook(secret, timestamp, body); }

async function queueOutboundWebhooks(roomId, event, payload) {
  if (!BOTS_ENABLED_SAFE() || !roomId) return;
  try {
    const { data: hooks } = await supabase.from("room_webhooks").select("id, room_id, url, secret, enabled, events")
      .eq("room_id", roomId).eq("enabled", true).limit(20);
    const targets = (hooks || []).filter(h => String(h.events || "").split(",").map(s => s.trim()).includes(event));
    for (const hook of targets) {
      const body = JSON.stringify({ event, timestamp: Date.now(), data: payload });
      const ts = Date.now();
      const sig = webhookSignature(hook.secret, ts, body);
      const headers = { "Content-Type": "application/json", "X-Walltap-Timestamp": String(ts), "X-Walltap-Signature": sig, "X-Walltap-Event": event };
      let status = "failed"; let lastCode = null; let errMsg = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const result = await ssrf.safeFetch(hook.url, { method: "POST", headers, body }, { timeoutMs: 5000, maxBytes: 64 * 1024 });
          status = result.ok ? "delivered" : "failed";
          lastCode = result.status;
          if (result.ok) break;
          errMsg = "HTTP error";
        } catch (e) {
          errMsg = "Delivery failed";
        }
        if (attempt < 3) await new Promise(r => setTimeout(r, attempt * 500));
      }
      await supabase.from("webhook_deliveries").insert({
        webhook_id: hook.id, room_id: roomId, event, status, attempts: status === "delivered" ? 1 : 3,
        last_code: lastCode, error: errMsg, next_attempt_at: new Date().toISOString()
      }).catch(() => {});
    }
  } catch (_) { /* never fail request */ }
}

app.post("/api/rooms/:id/webhooks", botCreateLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!BOTS_ENABLED_SAFE()) return res.status(404).json({ error: "Not found." });
  const authz = await requireRoomOwner(req.params.id, req.user.id);
  if (!authz.ok) return res.status(authz.status).json({ error: "Not found." });
  if (authz.room.mode === "secret") return res.status(409).json({ error: "Webhooks are not available in secret rooms." });
  const url = String((req.body && req.body.url) || "").trim();
  try { await ssrf.assertSafeWebhookUrl(url); } catch (e) { return res.status(400).json({ error: "Invalid webhook URL." }); }
  const { count } = await supabase.from("room_webhooks").select("id", { count: "exact", head: true }).eq("room_id", req.params.id);
  if ((count || 0) >= 10) return res.status(409).json({ error: "Webhook limit reached." });
  const secret = makeSecret("whs_");
  const events = "message.created";
  const { data, error } = await supabase.from("room_webhooks").insert({
    room_id: req.params.id, created_by: req.user.id, url, secret, events, enabled: true
  }).select("id, url, events, enabled, created_at").single();
  if (error) return res.status(500).json({ error: "Failed to create webhook." });
  logEvent("webhook_created", req.user.id, { room_id: req.params.id, webhook_id: data.id });
  res.status(201).json({ webhook: { id: data.id, url: data.url, events: data.events, enabled: data.enabled, createdAt: data.created_at }, secret }); // shown once
}));

app.get("/api/rooms/:id/webhooks", botCreateLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!BOTS_ENABLED_SAFE()) return res.status(404).json({ error: "Not found." });
  const authz = await requireRoomOwner(req.params.id, req.user.id);
  if (!authz.ok) return res.status(authz.status).json({ error: "Not found." });
  const { data, error } = await supabase.from("room_webhooks").select("id, url, events, enabled, created_at")
    .eq("room_id", req.params.id).order("created_at", { ascending: false }).limit(20);
  if (error) return res.status(500).json({ error: "Failed to load webhooks." });
  res.json({ webhooks: (data || []).map(w => ({ id: w.id, url: w.url, events: w.events, enabled: w.enabled, createdAt: w.created_at })) });
}));

app.delete("/api/rooms/:id/webhooks/:webhookId", botCreateLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!BOTS_ENABLED_SAFE()) return res.status(404).json({ error: "Not found." });
  const authz = await requireRoomOwner(req.params.id, req.user.id);
  if (!authz.ok) return res.status(authz.status).json({ error: "Not found." });
  const { webhookId } = req.params;
  if (!UUID_RE.test(webhookId)) return res.status(404).json({ error: "Not found." });
  await supabase.from("room_webhooks").delete().eq("id", webhookId).eq("room_id", req.params.id);
  res.json({ ok: true });
}));

app.get("/api/rooms/:id/webhooks/:webhookId/deliveries", botCreateLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!BOTS_ENABLED_SAFE()) return res.status(404).json({ error: "Not found." });
  const authz = await requireRoomOwner(req.params.id, req.user.id);
  if (!authz.ok) return res.status(authz.status).json({ error: "Not found." });
  const { webhookId } = req.params;
  if (!UUID_RE.test(webhookId)) return res.status(404).json({ error: "Not found." });
  const { data, error } = await supabase.from("webhook_deliveries").select("id, event, status, attempts, last_code, error, created_at")
    .eq("webhook_id", webhookId).eq("room_id", req.params.id).order("created_at", { ascending: false }).limit(50);
  if (error) return res.status(500).json({ error: "Failed to load deliveries." });
  res.json({ deliveries: data || [] });
}));

// -- E2EE secret rooms (Phase 5 MVP, opt-in) --------------------------------
// Server stores only public keys + wrapped room keys + ciphertext envelopes.
// No private keys, no plaintext room keys, no plaintext message content.
const e2eeLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });

function validPublicJwk(jwk) {
  return !!(jwk && typeof jwk === "object" && jwk.kty === "EC" && jwk.crv === "P-256"
    && /^[A-Za-z0-9_-]{10,200}$/.test(String(jwk.x || ""))
    && /^[A-Za-z0-9_-]{10,200}$/.test(String(jwk.y || ""))
    && JSON.stringify(jwk).length <= 8000);
}

async function parseKeyWraps(roomId, wraps, senderDeviceId, requiredKeyId) {
  if (!Array.isArray(wraps) || !wraps.length) return { status: 400, error: "No key wraps provided." };
  if (wraps.length > 200) return { status: 400, error: "Too many key wraps." };
  const rows = [];
  const memberCache = new Map();
  for (const w of wraps) {
    const keyId = String(w.keyId || "").slice(0, 120);
    const recipientUserId = String(w.recipientUserId || "");
    const recipientDeviceId = String(w.recipientDeviceId || "").slice(0, 120);
    const wrappedKey = String(w.wrappedKey || "");
    const wrapIv = String(w.wrapIv || "");
    const wrapSalt = w.wrapSalt ? String(w.wrapSalt).slice(0, 500) : null;
    const ephemeralPubJwk = w.ephemeralPubJwk;
    if (!/^[A-Za-z0-9_-]{4,120}$/.test(keyId) || (requiredKeyId && keyId !== requiredKeyId)
      || !UUID_RE.test(recipientUserId) || !/^[A-Za-z0-9_-]{4,120}$/.test(recipientDeviceId)
      || !/^[A-Za-z0-9_-]{8,20000}$/.test(wrappedKey) || !/^[A-Za-z0-9_-]{8,500}$/.test(wrapIv)
      || (wrapSalt && !/^[A-Za-z0-9_-]{8,500}$/.test(wrapSalt))
      || !validPublicJwk(ephemeralPubJwk)) {
      return { status: 400, error: "Invalid key wrap." };
    }
    // Only allow wrapping to current room members (removed members get no keys).
    if (!memberCache.has(recipientUserId)) {
      memberCache.set(recipientUserId, !!(await membershipOf(roomId, recipientUserId)));
    }
    if (!memberCache.get(recipientUserId)) return { status: 404, error: "Not found." };
    rows.push({
      room_id: roomId, key_id: keyId, recipient_user_id: recipientUserId, recipient_device_id: recipientDeviceId,
      ephemeral_pub_jwk: ephemeralPubJwk, wrap_salt: wrapSalt, wrapped_key: wrappedKey, wrap_iv: wrapIv,
      sender_device_id: String(senderDeviceId || "").slice(0, 120) || null
    });
  }
  return { rows };
}

app.post("/api/e2ee/keys", e2eeLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!SECRET_ROOMS_ENABLED) return res.status(404).json({ error: "Not found." });
  const deviceId = String((req.body && req.body.deviceId) || "").trim().slice(0, 120);
  const publicJwk = (req.body && req.body.publicJwk) || null;
  if (!/^[A-Za-z0-9_-]{4,120}$/.test(deviceId) || !validPublicJwk(publicJwk)) {
    return res.status(400).json({ error: "Invalid key payload." });
  }
  const { error } = await supabase.from("user_device_keys").upsert({
    user_id: req.user.id, device_id: deviceId, public_jwk: publicJwk, key_type: "ecdh-p256", revoked_at: null
  }, { onConflict: "user_id,device_id" });
  if (error) return res.status(500).json({ error: "Failed to store key." });
  res.json({ ok: true });
}));

app.get("/api/rooms/:id/member-keys", e2eeLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!SECRET_ROOMS_ENABLED) return res.status(404).json({ error: "Not found." });
  const roomId = req.params.id;
  if (!UUID_RE.test(roomId)) return res.status(404).json({ error: "Not found." });
  const member = await membershipOf(roomId, req.user.id);
  if (!member) return res.status(404).json({ error: "Not found." });
  const { data: members } = await supabase.from("room_members").select("user_id").eq("room_id", roomId);
  const ids = (members || []).map(m => m.user_id);
  if (!ids.length) return res.json({ keys: [] });
  const { data: keys, error } = await supabase.from("user_device_keys")
    .select("user_id, device_id, public_jwk, key_type")
    .in("user_id", ids).is("revoked_at", null).limit(200);
  if (error) return res.status(500).json({ error: "Failed to load keys." });
  res.json({ keys: keys || [] });
}));

app.post("/api/rooms/:id/key-request", e2eeLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!SECRET_ROOMS_ENABLED) return res.status(404).json({ error: "Not found." });
  const roomId = req.params.id;
  if (!UUID_RE.test(roomId)) return res.status(404).json({ error: "Not found." });
  const member = await membershipOf(roomId, req.user.id);
  if (!member || member.room.mode !== "secret") return res.status(404).json({ error: "Not found." });
  broadcast("room-activity", { roomId, kind: "key-grant-needed", userId: req.user.id });
  res.json({ activeKeyId: member.room.active_key_id || null, rotationNeeded: !!member.room.rotation_needed });
}));

app.post("/api/rooms/:id/keys", e2eeLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!SECRET_ROOMS_ENABLED) return res.status(404).json({ error: "Not found." });
  const roomId = req.params.id;
  if (!UUID_RE.test(roomId)) return res.status(404).json({ error: "Not found." });
  const member = await membershipOf(roomId, req.user.id);
  if (!member || member.room.mode !== "secret") return res.status(404).json({ error: "Not found." });
  const activate = !!(req.body && req.body.activate);
  const activeKeyId = member.room.active_key_id || null;
  if (activeKeyId && req.body && req.body.keyId && String(req.body.keyId) !== activeKeyId) {
    return res.status(409).json({ error: "Key generation mismatch." });
  }
  const parsed = await parseKeyWraps(roomId, req.body && req.body.wraps,
    req.body && req.body.senderDeviceId, activeKeyId);
  if (parsed.error) return res.status(parsed.status).json({ error: parsed.error });
  // Initial activation requires the creator to hold a wrap for that same key.
  if (activate && activeKeyId) return res.status(409).json({ error: "Room key already active." });
  if (activate && new Set(parsed.rows.map(r => r.key_id)).size !== 1) {
    return res.status(400).json({ error: "Activation requires a single key generation." });
  }
  if (activate && !parsed.rows.some(r => r.recipient_user_id === req.user.id)) {
    return res.status(400).json({ error: "Creator needs a wrap for themselves." });
  }
  const { error } = await supabase.from("room_key_wraps")
    .upsert(parsed.rows, { onConflict: "room_id,key_id,recipient_user_id,recipient_device_id" });
  if (error) return res.status(500).json({ error: "Failed to store key wraps." });
  if (activate && !activeKeyId) {
    const { data: activated, error: upErr } = await supabase.from("rooms")
      .update({ active_key_id: parsed.rows[0].key_id, rotation_needed: false })
      .eq("id", roomId).is("active_key_id", null).select("id").maybeSingle();
    if (upErr) return res.status(500).json({ error: "Failed to activate room key." });
    if (!activated) return res.status(409).json({ error: "Key generation mismatch." });
  }
  broadcast("room-activity", { roomId, kind: "keys-updated" });
  res.json({ ok: true, count: parsed.rows.length, activeKeyId: activeKeyId || parsed.rows[0].key_id });
}));

app.post("/api/rooms/:id/rotate", e2eeLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!SECRET_ROOMS_ENABLED) return res.status(404).json({ error: "Not found." });
  const roomId = req.params.id;
  if (!UUID_RE.test(roomId)) return res.status(404).json({ error: "Not found." });
  const member = await membershipOf(roomId, req.user.id);
  if (!member || member.room.mode !== "secret" || !member.room.active_key_id) {
    return res.status(404).json({ error: "Not found." });
  }
  if (member.role !== "owner" && member.room.owner_id !== req.user.id) {
    return res.status(403).json({ error: "Only the room owner can rotate the encryption key." });
  }
  // Proof of key possession: caller must already hold a wrap for the active key.
  const { data: ownWrap } = await supabase.from("room_key_wraps")
    .select("id").eq("room_id", roomId).eq("key_id", member.room.active_key_id)
    .eq("recipient_user_id", req.user.id).limit(1);
  if (!ownWrap || !ownWrap.length) return res.status(403).json({ error: "Only a member with the current room key can rotate it." });

  const newKeyId = String((req.body && req.body.newKeyId) || "").slice(0, 120);
  if (!/^[A-Za-z0-9_-]{4,120}$/.test(newKeyId) || newKeyId === member.room.active_key_id) {
    return res.status(400).json({ error: "Invalid key id." });
  }
  const parsed = await parseKeyWraps(roomId, req.body && req.body.wraps,
    req.body && req.body.senderDeviceId, newKeyId);
  if (parsed.error) return res.status(parsed.status).json({ error: parsed.error });
  // Rotation must deliver the new key to every current member device (and no one else).
  const { data: currentMembers } = await supabase.from("room_members").select("user_id").eq("room_id", roomId);
  const memberIds = (currentMembers || []).map(m => m.user_id);
  const { data: deviceKeys } = await supabase.from("user_device_keys")
    .select("user_id, device_id").in("user_id", memberIds).is("revoked_at", null).limit(200);
  const covered = new Set(parsed.rows.map(r => `${r.recipient_user_id}:${r.recipient_device_id}`));
  for (const dk of (deviceKeys || [])) {
    if (!covered.has(`${dk.user_id}:${dk.device_id}`)) {
      return res.status(400).json({ error: "Rotation must cover all current member devices." });
    }
  }
  if (!parsed.rows.some(r => r.recipient_user_id === req.user.id)) {
    return res.status(400).json({ error: "Rotating member needs a wrap for themselves." });
  }
  const { error: upErr } = await supabase.from("room_key_wraps")
    .upsert(parsed.rows, { onConflict: "room_id,key_id,recipient_user_id,recipient_device_id" });
  if (upErr) return res.status(500).json({ error: "Failed to store new key wraps." });
  const { data: rotated, error: roomErr } = await supabase.from("rooms")
    .update({ active_key_id: newKeyId, rotation_needed: false })
    .eq("id", roomId).eq("active_key_id", member.room.active_key_id).select("id").maybeSingle();
  if (roomErr) return res.status(500).json({ error: "Failed to activate new room key." });
  if (!rotated) return res.status(409).json({ error: "Key generation changed; retry rotation." });
  // Cut off old keys entirely: removed members keep no wraps at all.
  await supabase.from("room_key_wraps").delete().eq("room_id", roomId).neq("key_id", newKeyId);
  logEvent("room_key_rotated", req.user.id, { room_id: roomId });
  broadcast("room-activity", { roomId, kind: "key-rotated" });
  res.json({ ok: true, activeKeyId: newKeyId });
}));

app.get("/api/rooms/:id/keys", e2eeLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!SECRET_ROOMS_ENABLED) return res.status(404).json({ error: "Not found." });
  const roomId = req.params.id;
  if (!UUID_RE.test(roomId)) return res.status(404).json({ error: "Not found." });
  const member = await membershipOf(roomId, req.user.id);
  if (!member || member.room.mode !== "secret") return res.status(404).json({ error: "Not found." });
  const deviceId = String(req.query.deviceId || "").slice(0, 120);
  let q = supabase.from("room_key_wraps")
    .select("key_id, recipient_device_id, ephemeral_pub_jwk, wrap_salt, wrapped_key, wrap_iv, sender_device_id, created_at")
    .eq("room_id", roomId).eq("recipient_user_id", req.user.id)
    .order("created_at", { ascending: false }).limit(50);
  if (deviceId) q = q.eq("recipient_device_id", deviceId);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: "Failed to load keys." });
  res.json({
    wraps: data || [],
    activeKeyId: member.room.active_key_id || null,
    rotationNeeded: !!member.room.rotation_needed
  });
}));

// -- LiveKit group calls (room-scoped) ---------------------------------------
// Token minting only; LiveKit handles media. Credentials never logged.
const livekitTokenLimiter = rateLimit({ windowMs: 60 * 1000, max: 20 });
app.post("/api/livekit/token", livekitTokenLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!GROUP_CALLS_ENABLED) return res.status(404).json({ error: "Not found." });
  const roomId = String((req.body && req.body.roomId) || "").trim();
  if (!UUID_RE.test(roomId)) return res.status(400).json({ error: "Invalid room." });
  // Membership check - uniform 404 for missing/unauthorized.
  const { data: member, error } = await supabase.from("room_members")
    .select("role").eq("room_id", roomId).eq("user_id", req.user.id).maybeSingle();
  if (error || !member) return res.status(404).json({ error: "Not found." });

  const roomName = `walltap-room-${roomId}`;
  const identity = String(req.user.id);
  const name = String(req.author || "user").slice(0, 40);
  try {
    const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, { identity, name, ttl: "1h" });
    at.addGrant({ roomJoin: true, room: roomName, canPublish: true, canSubscribe: true, canPublishData: true });
    const token = await at.toJwt();
    res.json({ token, url: LIVEKIT_URL, roomName });
  } catch (_) {
    res.status(500).json({ error: "Failed to create call token." });
  }
}));

// -- Rooms (groups) ----------------------------------------------------------
// Anyone signed in can create a room and share its invite code; only members can
// read or post. "Not a member" and "no such room" return the same 404.
const roomLimiter = rateLimit({ windowMs: 60 * 1000, max: 40 });
const joinLimiter = rateLimit({ windowMs: 60 * 1000, max: 10 });

async function roomSummary(roomRow, member, userId) {
  const muted = alive.isMuted(member);
  const since = member.last_read_at ? Date.parse(member.last_read_at) : 0;
  const { count } = await supabase
    .from("posts").select("id", { count: "exact", head: true })
    .eq("room_id", roomRow.id).is("deleted_at", null).neq("author_id", userId).gt("timestamp", since);
  return {
    id: roomRow.id,
    name: roomRow.name,
    role: member.role,
    inviteCode: roomRow.invite_code,
    unread: Math.min(count || 0, 99),
    mutedUntil: member.muted_until || null,
    muted,
    mode: roomRow.mode || "normal",
    activeKeyId: (roomRow.mode || "normal") === "secret" ? (roomRow.active_key_id || null) : null,
    rotationNeeded: (roomRow.mode || "normal") === "secret" ? !!roomRow.rotation_needed : false
  };
}

app.get("/api/rooms", getLimiter, requireAuth, asyncHandler(async (req, res) => {
  const { data: mem, error } = await supabase
    .from("room_members").select("room_id, role, last_read_at, muted_until").eq("user_id", req.user.id);
  if (error) return res.status(500).json({ error: "Could not load rooms." });
  if (!mem || !mem.length) return res.json({ rooms: [] });
  const { data: rooms, error: rErr } = await supabase
    .from("rooms").select("id, name, owner_id, invite_code, created_at, mode, active_key_id, rotation_needed")
    .in("id", mem.map(m => m.room_id)).is("deleted_at", null);
  if (rErr) return res.status(500).json({ error: "Could not load rooms." });
  const byId = new Map(mem.map(m => [m.room_id, m]));
  const out = await Promise.all((rooms || []).map(r => roomSummary(r, byId.get(r.id), req.user.id)));
  out.sort((a, b) => a.name.localeCompare(b.name));
  res.json({ rooms: out });
}));

app.post("/api/rooms", roomLimiter, requireAuth, asyncHandler(async (req, res) => {
  const name = cleanRoomName((req.body || {}).name);
  const mode = String((req.body || {}).mode || "normal") === "secret" ? "secret" : "normal";
  if (mode === "secret" && !SECRET_ROOMS_ENABLED) return res.status(404).json({ error: "Not found." });
  if (name.length < 2 || name.length > 40) {
    return res.status(400).json({ error: "Room name must be 2-40 characters." });
  }
  const { count } = await supabase
    .from("room_members").select("room_id", { count: "exact", head: true }).eq("user_id", req.user.id);
  if ((count || 0) >= MAX_ROOMS_PER_USER) {
    return res.status(409).json({ error: "You can be in at most " + MAX_ROOMS_PER_USER + " rooms." });
  }
  let room = null;
  for (let i = 0; i < 5 && !room; i++) {
    const { data, error } = await supabase
      .from("rooms").insert({ name, owner_id: req.user.id, invite_code: newInviteCode(), mode }).select().single();
    if (!error) room = data;
    else if (error.code !== "23505") return res.status(500).json({ error: "Could not create the room." });
  }
  if (!room) return res.status(500).json({ error: "Could not create the room." });
  const { error: mErr } = await supabase
    .from("room_members").insert({ room_id: room.id, user_id: req.user.id, role: "owner" });
  if (mErr) {
    await supabase.from("rooms").delete().eq("id", room.id);
    return res.status(500).json({ error: "Could not create the room." });
  }
  logEvent("room_created", req.user.id, { room_id: room.id, mode });
  res.status(201).json({ room: {
    id: room.id, name: room.name, role: "owner", inviteCode: room.invite_code, unread: 0,
    mode: room.mode || "normal",
    activeKeyId: room.mode === "secret" ? (room.active_key_id || null) : null,
    rotationNeeded: room.mode === "secret" ? !!room.rotation_needed : false
  } });
}));

app.post("/api/rooms/join", joinLimiter, requireAuth, asyncHandler(async (req, res) => {
  const BAD = "That invite code isn't valid.";
  const code = normInvite((req.body || {}).code);
  if (code.length !== 10) return res.status(404).json({ error: BAD });
  const { data: room } = await supabase
    .from("rooms").select("id, name, owner_id, invite_code, mode, active_key_id, rotation_needed").eq("invite_code", code).is("deleted_at", null).maybeSingle();
  if (!room) return res.status(404).json({ error: BAD });

  const existing = await membershipOf(room.id, req.user.id);
  if (existing) return res.json({ room: await roomSummary(room, existing, req.user.id) });

  const { count: members } = await supabase
    .from("room_members").select("user_id", { count: "exact", head: true }).eq("room_id", room.id);
  if ((members || 0) >= MAX_MEMBERS) return res.status(409).json({ error: "This room is full." });
  const { count: mine } = await supabase
    .from("room_members").select("room_id", { count: "exact", head: true }).eq("user_id", req.user.id);
  if ((mine || 0) >= MAX_ROOMS_PER_USER) {
    return res.status(409).json({ error: "You can be in at most " + MAX_ROOMS_PER_USER + " rooms." });
  }
  const { error } = await supabase
    .from("room_members").insert({ room_id: room.id, user_id: req.user.id, role: "member" });
  if (error) return res.status(500).json({ error: "Could not join the room." });
  logEvent("room_joined", req.user.id, { room_id: room.id });
  broadcast("room-activity", { roomId: room.id, kind: "member-joined" });
  res.json({ room: {
    id: room.id, name: room.name, role: "member", inviteCode: room.invite_code, unread: 0,
    mode: room.mode || "normal",
    activeKeyId: room.mode === "secret" ? (room.active_key_id || null) : null,
    rotationNeeded: room.mode === "secret" ? !!room.rotation_needed : false
  } });
}));

async function getPrefsMapSafe(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  try {
    const { data } = await supabase.from("notification_prefs")
      .select("user_id, read_receipts, last_seen_visible, last_seen_at").in("user_id", ids);
    const map = new Map();
    for (const row of (data || [])) map.set(row.user_id, row);
    return map;
  } catch (_) {
    return new Map();
  }
}

app.get("/api/rooms/:id/members", getLimiter, requireAuth, asyncHandler(async (req, res) => {
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  const { data: rows, error } = await supabase
    .from("room_members").select("user_id, role, joined_at, last_read_at, muted_until")
    .eq("room_id", req.params.id).order("joined_at", { ascending: true });
  if (error) return res.status(500).json({ error: "Could not load members." });
  const ids = (rows || []).map(r => r.user_id);
  const [{ data: profs }, prefsMap] = await Promise.all([
    ids.length ? supabase.from("profiles").select("id, username").in("id", ids) : Promise.resolve({ data: [] }),
    getPrefsMapSafe(ids)
  ]);
  const names = new Map((profs || []).map(p => [p.id, p.username]));
  const viewerPrefs = prefsMap.get(req.user.id) || {};
  res.json({
    members: (rows || []).map(r => {
      const prefs = prefsMap.get(r.user_id) || {};
      return {
        userId: r.user_id,
        name: names.get(r.user_id) || "member",
        role: r.role,
        // Receipts and last seen are mutual opt-outs; content-free.
        lastReadAt: RECEIPTS_ENABLED && alive.canShareReadReceipt(viewerPrefs, prefs)
          ? (r.last_read_at ? Date.parse(r.last_read_at) : 0) : 0,
        lastSeen: alive.canSeeLastSeen(viewerPrefs, prefs) ? alive.coarseLastSeen(prefs.last_seen_at) : null,
        mutedUntil: r.user_id === req.user.id ? (r.muted_until || null) : null,
        muted: r.user_id === req.user.id ? alive.isMuted(r) : false,
      };
    }),
    you: req.user.id
  });
}));

app.post("/api/rooms/:id/read", getLimiter, requireAuth, asyncHandler(async (req, res) => {
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  const body = req.body || {};
  let upTo = Date.now();
  if (body.upTo !== undefined) {
    const n = Number(body.upTo);
    if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: "Invalid read marker." });
    upTo = Math.floor(n);
  }
  const prev = me.last_read_at ? Date.parse(me.last_read_at) : 0;
  const nextIso = new Date(Math.max(prev, upTo, Date.now())).toISOString();
  await supabase.from("room_members").update({ last_read_at: nextIso })
    .eq("room_id", req.params.id).eq("user_id", req.user.id);

  // Read still updates the member's own unread marker. The content-free
  // receipt broadcast is skipped if disabled by flag or either side opted out.
  let shouldBroadcast = false;
  if (RECEIPTS_ENABLED) {
    const myPrefs = (await getPrefsMapSafe([req.user.id])).get(req.user.id) || {};
    const { data: members } = await supabase.from("room_members").select("user_id").eq("room_id", req.params.id);
    const ids = (members || []).map(m => m.user_id).filter(id => id !== req.user.id);
    const others = [...(await getPrefsMapSafe(ids)).values()];
    shouldBroadcast = alive.shouldBroadcastRead(true, myPrefs, others);
  }
  if (shouldBroadcast) {
    broadcast("room-activity", { roomId: req.params.id, kind: "read", userId: req.user.id, upTo: Date.parse(nextIso) });
  }
  res.status(204).end();
}));

const typingLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });
const lastTyping = new Map(); // roomId:userId -> ms
async function anotherMemberOnline(roomId, userId, now = Date.now()) {
  if (alive.hasRecentOtherTyping(lastTyping, roomId, userId, now)) return true;
  // Fallback: another member seen recently who shares last-seen.
  try {
    const { data: members } = await supabase.from("room_members").select("user_id").eq("room_id", roomId);
    const ids = (members || []).map(m => m.user_id).filter(id => id && id !== userId);
    if (!ids.length) return false;
    const { data: prefs } = await supabase.from("notification_prefs")
      .select("user_id, last_seen_at, last_seen_visible").in("user_id", ids);
    return alive.hasRecentlySeenMember(prefs || [], userId, now);
  } catch (_) {
    return false;
  }
}
app.post("/api/rooms/:id/typing", typingLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!TYPING_ENABLED) return res.status(404).json({ error: "Not found." });
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  const key = `${req.params.id}:${req.user.id}`;
  const now = Date.now();
  alive.pruneTyping(lastTyping, now);
  if (alive.isTypingThrottled(lastTyping, key, now)) return res.status(204).end();
  const canBroadcast = await anotherMemberOnline(req.params.id, req.user.id, now);
  lastTyping.set(key, now);
  if (canBroadcast) {
    broadcast("room-activity", { roomId: req.params.id, kind: "typing", userId: req.user.id, at: now });
  }
  res.status(204).end();
}));

const muteLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });
app.post("/api/rooms/:id/mute", muteLimiter, requireAuth, asyncHandler(async (req, res) => {
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  const body = req.body || {};
  let mutedUntil = null;
  if (body.muted === false || body.duration === "off" || body.duration === null) {
    mutedUntil = null;
  } else {
    mutedUntil = alive.muteUntilFromDuration(body.duration);
    if (!mutedUntil) return res.status(400).json({ error: "Invalid mute duration." });
  }
  const { error } = await supabase.from("room_members").update({ muted_until: mutedUntil })
    .eq("room_id", req.params.id).eq("user_id", req.user.id);
  if (error) return res.status(500).json({ error: "Failed to update mute setting." });
  res.json({ ok: true, roomId: req.params.id, mutedUntil, muted: alive.isMuted({ muted_until: mutedUntil }) });
}));

app.post("/api/rooms/:id/kick", roomLimiter, requireAuth, asyncHandler(async (req, res) => {
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  if (me.role !== "owner") return res.status(403).json({ error: "Only the room owner can do that." });
  const target = String((req.body || {}).userId || "");
  if (!UUID_RE.test(target) || target === req.user.id) return res.status(400).json({ error: "Invalid member." });
  await supabase.from("room_members").delete().eq("room_id", req.params.id).eq("user_id", target);
  if (me.room.mode === "secret" && SECRET_ROOMS_ENABLED) {
    // Cryptographic cut-off: delete the removed member's wraps and signal
    // remaining key holders to rotate the room key immediately.
    await supabase.from("room_key_wraps").delete().eq("room_id", req.params.id).eq("recipient_user_id", target);
    await supabase.from("rooms").update({ rotation_needed: true }).eq("id", req.params.id);
    broadcast("room-activity", { roomId: req.params.id, kind: "key-rotation-needed" });
  }
  broadcast("room-activity", { roomId: req.params.id, kind: "kicked", userId: target });
  res.status(204).end();
}));

async function closeRoom(roomId) {
  await supabase.from("rooms").update({ deleted_at: new Date().toISOString() }).eq("id", roomId);
  const { data: posts } = await supabase
    .from("posts").select("id").eq("room_id", roomId).is("deleted_at", null).limit(5000);
  const ids = (posts || []).map(p => p.id);
  if (ids.length) {
    await supabase.from("posts").update({ deleted_at: new Date().toISOString(), hidden_from_user: true }).in("id", ids);
    await moveFilesAway(ids);
  }
  // Clean up memberships and pins so deleted rooms don't count toward caps / linger.
  await supabase.from("room_members").delete().eq("room_id", roomId);
  await supabase.from("room_key_wraps").delete().eq("room_id", roomId);
  await supabase.from("room_pins").delete().eq("room_id", roomId);
  broadcast("room-activity", { roomId, kind: "room-deleted" });
}

app.post("/api/rooms/:id/leave", roomLimiter, requireAuth, asyncHandler(async (req, res) => {
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  await supabase.from("room_members").delete().eq("room_id", req.params.id).eq("user_id", req.user.id);
  if (me.room.mode === "secret" && SECRET_ROOMS_ENABLED) {
    await supabase.from("room_key_wraps").delete().eq("room_id", req.params.id).eq("recipient_user_id", req.user.id);
  }
  if (me.role === "owner") {
    const { data: next } = await supabase
      .from("room_members").select("user_id").eq("room_id", req.params.id).order("joined_at", { ascending: true }).limit(1);
    if (next && next.length) {
      await supabase.from("room_members").update({ role: "owner" }).eq("room_id", req.params.id).eq("user_id", next[0].user_id);
      await supabase.from("rooms").update({ owner_id: next[0].user_id }).eq("id", req.params.id);
      if (me.room.mode === "secret" && SECRET_ROOMS_ENABLED) {
        await supabase.from("rooms").update({ rotation_needed: true }).eq("id", req.params.id);
        broadcast("room-activity", { roomId: req.params.id, kind: "key-rotation-needed" });
      }
      broadcast("room-activity", { roomId: req.params.id, kind: "owner-changed" });
    } else {
      await closeRoom(req.params.id);
    }
  }
  logEvent("room_left", req.user.id, { room_id: req.params.id });
  res.status(204).end();
}));

app.delete("/api/rooms/:id", roomLimiter, requireAuth, asyncHandler(async (req, res) => {
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  if (me.role !== "owner") return res.status(403).json({ error: "Only the room owner can do that." });
  await closeRoom(req.params.id);
  logEvent("room_deleted", req.user.id, { room_id: req.params.id });
  res.status(204).end();
}));

// Membership-checked post fetch (used by room realtime signals).
app.get("/api/posts/sync", getLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!OUTBOX_ENABLED) return res.status(404).json({ error: "Not found." });
  const roomId = req.query.room ? String(req.query.room) : null;
  if (roomId && !isUuid(roomId)) return res.status(404).json({ error: "Room not found." });
  if (roomId && !(await membershipOf(roomId, req.user.id))) {
    return res.status(404).json({ error: "Room not found." });
  }

  const now = Date.now();
  const sinceRaw = Number.parseInt(req.query.since, 10);
  const minSince = now - (SYNC_MAX_DAYS * 24 * 60 * 60 * 1000);
  const since = Math.min(now, Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.max(sinceRaw, minSince) : minSince);
  const limit = SYNC_MAX_ITEMS;

  let createdQ = supabase.from("posts").select("*").is("deleted_at", null)
    .gte("timestamp", since).order("timestamp", { ascending: true }).limit(limit);
  createdQ = roomId ? createdQ.eq("room_id", roomId) : createdQ.is("room_id", null);

  const sinceIso = new Date(since).toISOString();
  let editedQ = supabase.from("posts").select("*").is("deleted_at", null)
    .not("edited_at", "is", null).gte("edited_at", sinceIso)
    .order("edited_at", { ascending: true }).limit(limit);
  editedQ = roomId ? editedQ.eq("room_id", roomId) : editedQ.is("room_id", null);

  let deletedQ = supabase.from("posts").select("id, deleted_at, room_id").not("deleted_at", "is", null)
    .gte("deleted_at", sinceIso).order("deleted_at", { ascending: true }).limit(limit);
  deletedQ = roomId ? deletedQ.eq("room_id", roomId) : deletedQ.is("room_id", null);

  const [createdRes, editedRes, deletedRes] = await Promise.all([createdQ, editedQ, deletedQ]);
  if (createdRes.error) return res.status(500).json({ error: "Failed to sync posts." });
  if (editedRes.error) return res.status(500).json({ error: "Failed to sync posts." });
  if (deletedRes.error) return res.status(500).json({ error: "Failed to sync posts." });

  let createdRows = createdRes.data || [];
  const createdIds = new Set(createdRows.map(r => r.id));
  const editedSeen = new Set();
  let editedRows = (editedRes.data || []).filter(r => {
    if (!r || createdIds.has(r.id) || editedSeen.has(r.id)) return false;
    editedSeen.add(r.id);
    return true;
  });
  let rows = [...createdRows, ...editedRows];
  const seen = new Set();
  let uniq = rows.filter(r => { if (!r || seen.has(r.id)) return false; seen.add(r.id); return true; });
  let ids = uniq.map(r => r.id);
  const hiddenIds = new Set();
  if (ids.length) {
    const { data: hiddenRows } = await supabase.from("post_hidden").select("post_id").eq("user_id", req.user.id).in("post_id", ids);
    for (const h of (hiddenRows || [])) hiddenIds.add(h.post_id);
  }
  if (hiddenIds.size) {
    createdRows = createdRows.filter(r => !hiddenIds.has(r.id));
    editedRows = editedRows.filter(r => !hiddenIds.has(r.id));
    uniq = uniq.filter(r => !hiddenIds.has(r.id));
    ids = uniq.map(r => r.id);
  }
  const filesByPost = await fetchFilesByPost(ids);
  const reactionsByPost = await fetchReactionsByPost(ids, req.user.id);
  const replyIds = uniq.map(r => r.reply_to).filter(Boolean);
  const replies = await fetchReplyTargets(replyIds);
  const posts = await Promise.all(createdRows.map(r => rowToPost(r, filesByPost.get(r.id) || [], { reactions: reactionsByPost, replies })));
  const edited = await Promise.all(editedRows.map(r => rowToPost(r, filesByPost.get(r.id) || [], { reactions: reactionsByPost, replies })));
  const tombstones = (deletedRes.data || []).map(r => ({ id: r.id, deletedAt: r.deleted_at }));
  for (const hid of hiddenIds) tombstones.push({ id: hid, deletedAt: new Date(now).toISOString(), hidden: true });

  res.json({ posts, edited, tombstones, since, serverTime: now });
}));

// Registered before /api/posts/:id so "starred" is not parsed as a post id.
app.get("/api/posts/starred", getLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!ensureMessageMenu(res)) return;
  const rawLimit = Number.parseInt(req.query.limit, 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE;
  const { data: stars, error } = await supabase
    .from("post_stars").select("post_id, created_at").eq("user_id", req.user.id)
    .order("created_at", { ascending: false }).limit(limit);
  if (error) return res.status(500).json({ error: "Failed to load starred messages." });
  const ids = (stars || []).map(s => s.post_id);
  if (!ids.length) return res.json([]);
  const { data: rows } = await supabase.from("posts").select("*").in("id", ids).is("deleted_at", null);
  const byId = new Map((rows || []).map(r => [r.id, r]));
  // filter by room membership / hidden-for-me
  const { data: hiddenRows } = await supabase.from("post_hidden").select("post_id").eq("user_id", req.user.id).in("post_id", ids);
  const hidden = new Set((hiddenRows || []).map(r => r.post_id));
  const out = [];
  for (const s of (stars || [])) {
    const row = byId.get(s.post_id);
    if (!row || hidden.has(row.id)) continue;
    if (row.room_id && !(await membershipOf(row.room_id, req.user.id))) continue;
    out.push(row);
  }
  const filesByPost = await fetchFilesByPost(out.map(r => r.id));
  const reactionsByPost = await fetchReactionsByPost(out.map(r => r.id), req.user.id);
  const replies = await fetchReplyTargets(out.map(r => r.reply_to));
  res.json(await Promise.all(out.map(r => rowToPost(r, filesByPost.get(r.id) || [], { reactions: reactionsByPost, replies }))));
}));

app.get("/api/posts/:id", getLimiter, requireAuth, asyncHandler(async (req, res) => {
  const { data: row, error: rowErr } = await supabase
    .from("posts").select("*").eq("id", req.params.id).is("deleted_at", null).maybeSingle();
  if (rowErr) return res.status(500).json({ error: "Could not load post." });
  if (!row) return res.status(404).json({ error: "Post not found." });
  if (row.room_id && !(await membershipOf(row.room_id, req.user.id))) {
    return res.status(404).json({ error: "Post not found." });
  }
  const { data: hidden } = await supabase.from("post_hidden").select("post_id").eq("user_id", req.user.id).eq("post_id", row.id).maybeSingle();
  if (hidden) return res.status(404).json({ error: "Post not found." });
  const files = await fetchFilesByPost([row.id]);
  const reactions = await fetchReactionsByPost([row.id], req.user.id);
  const replies = await fetchReplyTargets([row.reply_to]);
  res.json(await rowToPost(row, files.get(row.id) || [], { reactions, replies }));
}));


app.get("/api/posts", getLimiter, requireAuth, asyncHandler(async (req, res) => {
  try {
    // throttled last_seen_at update (also resets ignored digests on write)
    markSeenThrottled(req.user.id);
    const rawLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;

    const before = Number.parseInt(req.query.before, 10);
    const hasBefore = Number.isFinite(before) && before > 0;

    

    // ?room=<id> reads a room the caller belongs to; no room = public board.
    const roomId = req.query.room ? String(req.query.room) : null;
    if (roomId && !(await membershipOf(roomId, req.user.id))) {
      return res.status(404).json({ error: "Room not found." });
    }

    let q = supabase
      .from("posts")
      .select("*")
      .is("deleted_at", null)
      .order("timestamp", { ascending: false })
      .limit(limit);
    q = roomId ? q.eq("room_id", roomId) : q.is("room_id", null);
    if (hasBefore) q = q.lt("timestamp", before);

    const { data: rows, error: postErr } = await q;
    if (postErr) throw postErr;
    rows.reverse();

    let visibleRows = rows;
    if (visibleRows.length) {
      const { data: hiddenRows } = await supabase.from("post_hidden").select("post_id").eq("user_id", req.user.id).in("post_id", visibleRows.map(r => r.id));
      const hidden = new Set((hiddenRows || []).map(r => r.post_id));
      if (hidden.size) visibleRows = visibleRows.filter(r => !hidden.has(r.id));
    }

    const postIds = visibleRows.map(r => r.id);
    const filesById = await fetchFilesByPost(postIds);
    const reactions = await fetchReactionsByPost(postIds, req.user.id);
    const replies = await fetchReplyTargets(visibleRows.map(r => r.reply_to));
    res.json(await Promise.all(visibleRows.map(row => rowToPost(row, filesById.get(row.id) || [], { reactions, replies }))));
  } catch (err) {
    console.error("GET /api/posts failed:", err.stack || err.message);
    res.status(500).json({ error: "Failed to load posts." });
  }
}));

// ── POST /api/posts/refresh-files ─────────────────────────────
// Signed URLs expire (SIGNED_URL_TTL_SECONDS, default 1 hour) and the browser
// only learns a URL is dead when the request 403s. The feed calls this to mint
// fresh URLs for posts whose attachments stopped loading, so old attachments
// recover instead of breaking permanently.
app.post("/api/posts/refresh-files", refreshLimiter, requireAuth, asyncHandler(async (req, res) => {
  try {
    const ids = Array.isArray(req.body.ids)
      ? [...new Set(req.body.ids.filter(v => typeof v === "string"))].slice(0, MAX_REFRESH_IDS)
      : [];
    if (!ids.length) return res.json({ files: [] });

    const { data: found, error: postErr } = await supabase
      .from("posts")
      .select("id, room_id")
      .in("id", ids)
      .is("deleted_at", null);
    if (postErr) throw postErr;
    const roomIds = [...new Set((found || []).map(r => r.room_id).filter(Boolean))];
    const allowed = new Set();
    if (roomIds.length) {
      const { data: mine } = await supabase.from("room_members").select("room_id").eq("user_id", req.user.id).in("room_id", roomIds);
      (mine || []).forEach(m => allowed.add(m.room_id));
    }
    const rows = (found || []).filter(r => !r.room_id || allowed.has(r.room_id));
    if (!rows.length) return res.json({ files: [] });

    const { data: fileRows, error: fileErr } = await supabase
      .from("post_files")
      .select("post_id, file_name, thumb_name")
      .in("post_id", rows.map(r => r.id));
    if (fileErr) throw fileErr;

    const files = await Promise.all((fileRows || []).map(async f => ({
      post_id: f.post_id,
      filename: f.file_name,
      url: await signUrl(f.file_name),
      thumbUrl: f.thumb_name ? await signUrl(f.thumb_name) : ""
    })));
    res.json({ files });
  } catch (err) {
    console.error("POST /api/posts/refresh-files failed:", err.message);
    res.status(500).json({ error: "Failed to refresh attachments." });
  }
}));

// ── POST /api/posts ───────────────────────────────────────────
app.post("/api/posts", postLimiter, requireAuth, upload.array("files", MAX_FILES), asyncHandler(async (req, res) => {
  let text  = (req.body.text || "").trim();
  const files = req.files || [];
  const roomId = (req.body.room ? String(req.body.room) : (req.query.room ? String(req.query.room) : null));
  let roomName = null;
  let isSecretRoom = false;
  if (roomId) {
    const m = await membershipOf(roomId, req.user.id);
    if (!m) return res.status(404).json({ error: "Room not found." });
    roomName = m.room.name;
    isSecretRoom = m.room.mode === "secret";
  }

  // E2EE secret-room envelope (MVP): ciphertext only, no plaintext on server.
  let encPayload = null;
  if (isSecretRoom) {
    if (!SECRET_ROOMS_ENABLED) return res.status(404).json({ error: "Not found." });
    if (req.body.text && String(req.body.text).trim()) {
      return res.status(400).json({ error: "Plaintext posts are not allowed in secret rooms." });
    }
    if (files.length > 0) return res.status(400).json({ error: "Encrypted attachments are not supported yet in secret rooms." });
    const ciphertext = String(req.body.ciphertext || "");
    const nonce = String(req.body.nonce || "");
    const keyId = String(req.body.key_id || req.body.keyId || "").slice(0, 120);
    const encVersion = Number(req.body.enc_version || req.body.encVersion || 1);
    if (!/^[A-Za-z0-9_-]{4,120}$/.test(keyId) || encVersion !== 1
      || !/^[A-Za-z0-9_-]{8,20000}$/.test(ciphertext) || !/^[A-Za-z0-9_-]{8,500}$/.test(nonce)) {
      return res.status(400).json({ error: "Invalid encrypted message payload." });
    }
    encPayload = { ciphertext, nonce, key_id: keyId, enc_version: 1 };
    text = ""; // never store plaintext
  }

  if (!encPayload && !text && files.length === 0) {
    return res.status(400).json({ error: "Post text or a file is required." });
  }
  if (!encPayload && text.length > 500) {
    return res.status(400).json({ error: "Post text must be 500 characters or fewer." });
  }

  const replyTo = req.body.replyTo ? String(req.body.replyTo) : null;
  if (replyTo) {
    const { data: target, error: tErr } = await supabase.from("posts").select("id, room_id, deleted_at").eq("id", replyTo).maybeSingle();
    if (tErr) return res.status(500).json({ error: "Failed to save post." });
    if (!canSeeReply(target, roomId)) return res.status(400).json({ error: "Reply target not found." });
  }

  // Phase 0 idempotency: a client may retry with the same UUID after a timeout.
  // Same author + same id returns the existing post; a foreign id is rejected.
  const requestedId = req.body.id || req.get("Idempotency-Key");
  if (requestedId && !isUuid(requestedId)) {
    return res.status(400).json({ error: "Invalid post id." });
  }
  if (requestedId) {
    const { data: existing, error: exErr } = await supabase
      .from("posts").select("*").eq("id", requestedId).maybeSingle();
    if (exErr) return res.status(500).json({ error: "Failed to save post." });
    if (existing) {
      if (existing.author_id && existing.author_id !== req.user.id) {
        return res.status(409).json({ error: "Post id conflict." });
      }
      if (existing.deleted_at) return res.status(409).json({ error: "Post id was already used." });
      if ((existing.room_id || null) !== roomId) return res.status(409).json({ error: "Post id conflict." });
      const exFiles = await fetchFilesByPost([existing.id]);
      const reactions = await fetchReactionsByPost([existing.id], req.user.id);
      const replies = await fetchReplyTargets([existing.reply_to]);
      return res.status(200).json(await rowToPost(existing, exFiles.get(existing.id) || [], { reactions, replies }));
    }
  }

  const id        = requestedId || crypto.randomUUID();
  const timestamp = Date.now();
  const uploaded  = [];
  let insertedPost = false;

  try {
    // 1. Upload every attachment to Supabase Storage.
    for (const f of files) {
      const name = crypto.randomUUID() + path.extname(f.originalname).toLowerCase();
      const { error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(name, f.buffer, { contentType: f.mimetype, upsert: false });
      if (error) throw error;
      const item = { name, original: f.originalname, size: f.size, mimetype: f.mimetype, thumbName: null };
      const thumb = await makeImageThumbnail(f.buffer, f.mimetype);
      if (thumb) {
        const thumbName = crypto.randomUUID() + thumb.ext;
        const { error: tErr } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(thumbName, thumb.buffer, { contentType: thumb.mimetype, upsert: false });
        if (!tErr) item.thumbName = thumbName;
      }
      uploaded.push(item);
    }

    // 2. Insert the post row.
    const { error: postErr } = await supabase.from("posts").insert({
      id,
      text,
      author:    req.author,
      author_id: req.user.id,
      room_id:   roomId,
      reply_to:  replyTo || null,
      timestamp,
      encrypted:   !!encPayload,
      ciphertext:  encPayload ? encPayload.ciphertext : null,
      nonce:       encPayload ? encPayload.nonce : null,
      key_id:      encPayload ? encPayload.key_id : null,
      enc_version: encPayload ? encPayload.enc_version : null
    });
    if (postErr) throw postErr;
    insertedPost = true;

    // 3. Insert the file rows.
    if (uploaded.length) {
      const { error: fileErr } = await supabase.from("post_files").insert(
        uploaded.map(u => ({
          post_id:       id,
          file_name:     u.name,
          file_original: u.original,
          file_size:     u.size,
          file_mimetype: u.mimetype,
          thumb_name:    u.thumbName || null
        }))
      );
      if (fileErr) throw fileErr;
    }

    const fileOuts = uploaded.map(u => ({
      filename: u.name,
      original: u.original,
      size:     u.size,
      mimetype: u.mimetype,
      thumbName: u.thumbName || null
    }));
    const urls = await Promise.all(uploaded.map(u => signUrl(u.name)));
    const thumbUrls = await Promise.all(uploaded.map(u => u.thumbName ? signUrl(u.thumbName) : Promise.resolve("")));
    const replies = await fetchReplyTargets([replyTo]);
    const replyTarget = replyTo ? replies.get(replyTo) : null;

    const newPost = {
      id,
      text,
      author:    req.author,
      authorId:  req.user.id,
      roomId,
      replyTo: canSeeReply(replyTarget, roomId) ? { id: replyTarget.id, author: replyTarget.author, text: String(replyTarget.text || "").slice(0, 120) } : null,
      editedAt:  null,
      forwarded: false,
      timestamp,
      reactions: [],
      myReactions: [],
      files:     fileOuts.map((f, i) => ({ ...f, url: urls[i] || "", thumbUrl: thumbUrls[i] || "" })),
      encrypted: !!encPayload,
      ciphertext: encPayload ? encPayload.ciphertext : null,
      nonce: encPayload ? encPayload.nonce : null,
      keyId: encPayload ? encPayload.key_id : null,
      encVersion: encPayload ? encPayload.enc_version : null
    };

    logEvent("message_sent", req.user.id, { file_count: files.length, id, room_id: roomId, has_text: !!text });
    if (files.length) {
      logEvent("file_uploaded", req.user.id, { id, file_count: files.length });
    }

    // Public board: full payload. Rooms: content-free signal only (shared channel).
    if (roomId) {
      broadcast("room-activity", { roomId, postId: id, kind: "created" });
      queueOutboundWebhooks(roomId, "message.created", { roomId, postId: id, author: req.author, isBot: false }).catch(() => {});
    } else {
      broadcast("post-created", newPost);
    }
    // fire-and-forget push notifications (mentions/messages)
    notify.notifyNewPost(supabase, logEvent, newPost, req.author, { roomId, roomName }).catch(() => {});
    res.status(201).json(newPost);

  } catch (err) {
    console.error("POST /api/posts failed:", { message: err.message, roomId: roomId || null, fileCount: files.length, insertedPost });

    // Two retries with the same client UUID can both miss the pre-check above.
    // The second insert loses the PK race; return the winning post, never a 500.
    const duplicate = err && (err.code === "23505" || /duplicate key/i.test(err.message || ""));
    if (!insertedPost && requestedId && duplicate) {
      if (uploaded.length) {
        try { await supabase.storage.from(STORAGE_BUCKET).remove(uploaded.map(u => u.name)); } catch (_) {}
      }
      const { data: existing, error: exErr } = await supabase
        .from("posts").select("*").eq("id", requestedId).maybeSingle();
      if (exErr) return res.status(500).json({ error: "Failed to save post." });
      if (!existing || (existing.author_id && existing.author_id !== req.user.id) ||
          existing.deleted_at || (existing.room_id || null) !== roomId) {
        return res.status(409).json({ error: "Post id conflict." });
      }
      const exFiles = await fetchFilesByPost([existing.id]);
      const reactions = await fetchReactionsByPost([existing.id], req.user.id);
      const replies = await fetchReplyTargets([existing.reply_to]);
      return res.status(200).json(await rowToPost(existing, exFiles.get(existing.id) || [], { reactions, replies }));
    }

    if (insertedPost) {
      try {
        await supabase.from("posts").update({ deleted_at: new Date().toISOString(), hidden_from_user: true }).eq("id", id).eq("author_id", req.user.id);
        await moveFilesAway([id]);
      } catch (cleanupErr) {
        console.error("POST /api/posts cleanup failed:", cleanupErr.message);
      }
    }
    if (uploaded.length) {
      try { await supabase.storage.from(STORAGE_BUCKET).remove(uploaded.map(u => u.name)); } catch (_) {}
    }
    res.status(500).json({ error: "Failed to save post." });
  }
}));

// ── DELETE /api/posts/:id ─────────────────────────────────────
// ── POST /api/posts/:id/reactions ─────────────────────────────
const reactionLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });
app.post("/api/posts/:id/reactions", reactionLimiter, requireAuth, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const emoji = String((req.body && req.body.emoji) || "").trim();
  if (!REACTION_EMOJIS.has(emoji)) return res.status(400).json({ error: "Invalid reaction." });

  const { data: row, error: getErr } = await supabase
    .from("posts").select("id, room_id, author_id, encrypted").eq("id", id).is("deleted_at", null).maybeSingle();
  if (getErr) return res.status(500).json({ error: "Failed to react." });
  if (!row) return res.status(404).json({ error: "Post not found." });
  if (row.room_id) {
    const m = await membershipOf(row.room_id, req.user.id);
    if (!m) return res.status(404).json({ error: "Post not found." });
    if (m.room.mode === "secret" || row.encrypted) return res.status(409).json({ error: "Reactions are not available in secret rooms." });
  }
  const { data: hidden } = await supabase.from("post_hidden").select("post_id").eq("user_id", req.user.id).eq("post_id", id).maybeSingle();
  if (hidden) return res.status(404).json({ error: "Post not found." });

  // One reaction per user per message: same emoji toggles off; different replaces.
  // Use list (not maybeSingle) so legacy duplicate rows / old PK states don't 500.
  const { data: existingRows, error: exErr } = await supabase
    .from("post_reactions").select("emoji").eq("post_id", id).eq("user_id", req.user.id).limit(5);
  if (exErr) return res.status(500).json({ error: "Failed to react." });
  const existing = (existingRows || [])[0] || null;
  let reacted = false;
  if (existing && existing.emoji === emoji) {
    const { error: delErr } = await supabase.from("post_reactions").delete().eq("post_id", id).eq("user_id", req.user.id);
    if (delErr) return res.status(500).json({ error: "Failed to react." });
  } else {
    // Delete-then-insert works across both old (post_id,user_id,emoji) and new
    // (post_id,user_id) PK schemas; the unique index migration normalizes it.
    if (existing) {
      const { error: delErr } = await supabase.from("post_reactions").delete().eq("post_id", id).eq("user_id", req.user.id);
      if (delErr) return res.status(500).json({ error: "Failed to react." });
    }
    const { error: insErr } = await supabase
      .from("post_reactions")
      .insert({ post_id: id, user_id: req.user.id, emoji, created_at: new Date().toISOString() });
    if (insErr) {
      // Race/legacy-schema fallback: try upsert on the new PK if it exists.
      const { error: upErr } = await supabase
        .from("post_reactions")
        .upsert({ post_id: id, user_id: req.user.id, emoji, created_at: new Date().toISOString() }, { onConflict: "post_id,user_id" });
      if (upErr) return res.status(500).json({ error: "Failed to react." });
    }
    reacted = true;
  }

  const reactions = await fetchReactionsByPost([id], req.user.id);
  const payload = { postId: id, reactions: ((reactions.get(id) || {}).reactions || []) };
  if (row.room_id) broadcast("room-activity", { roomId: row.room_id, kind: "reaction", postId: id });
  else broadcast("post-reacted", payload);
  res.json({ ...payload, myReactions: ((reactions.get(id) || {}).myReactions || []), reacted });
}));

// ── POST /api/posts/:id/edit ──────────────────────────────────
const editLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });
app.post("/api/posts/:id/edit", editLimiter, requireAuth, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const text = String((req.body && req.body.text) || "").trim();
  if (!text) return res.status(400).json({ error: "Post text is required." });
  if (text.length > 500) return res.status(400).json({ error: "Post text must be 500 characters or fewer." });

  const { data: row, error: getErr } = await supabase
    .from("posts").select("*").eq("id", id).is("deleted_at", null).maybeSingle();
  if (getErr) return res.status(500).json({ error: "Failed to edit post." });
  if (!row) return res.status(404).json({ error: "Post not found." });
  // Check membership before ownership so a non-member never learns a post exists.
  const roomMember = row.room_id ? await membershipOf(row.room_id, req.user.id) : null;
  if (row.room_id && !roomMember) {
    return res.status(404).json({ error: "Post not found." });
  }
  if ((roomMember && roomMember.room.mode === "secret") || row.encrypted) {
    return res.status(409).json({ error: "Editing is not available in secret rooms." });
  }
  const { data: hidden } = await supabase.from("post_hidden").select("post_id").eq("user_id", req.user.id).eq("post_id", id).maybeSingle();
  if (hidden) return res.status(404).json({ error: "Post not found." });
  if (row.author_id !== req.user.id) return res.status(403).json({ error: "You can only edit your own posts." });
  if (Date.now() - Number(row.timestamp) > 10 * 60 * 1000) return res.status(400).json({ error: "Edit window expired." });

  const editedAt = new Date().toISOString();
  const { error: upErr } = await supabase.from("posts").update({ text, edited_at: editedAt }).eq("id", id).eq("author_id", req.user.id);
  if (upErr) return res.status(500).json({ error: "Failed to edit post." });

  const updated = { ...row, text, edited_at: editedAt };
  const files = await fetchFilesByPost([id]);
  const reactions = await fetchReactionsByPost([id], req.user.id);
  const replies = await fetchReplyTargets([row.reply_to]);
  const post = await rowToPost(updated, files.get(id) || [], { reactions, replies });
  if (row.room_id) broadcast("room-activity", { roomId: row.room_id, postId: id, kind: "edited" });
  else broadcast("post-edited", { id, text, editedAt });
  res.json(post);
}));

// ── DELETE /api/posts/:id ─────────────────────────────────────

// --- Phase 2A: message menu endpoints (flagged) ---
function ensureMessageMenu(res) {
  if (!MESSAGE_MENU_ENABLED) { res.status(404).json({ error: "Not found." }); return false; }
  return true;
}

async function loadVisiblePostForUser(postId, userId) {
  const { data: row, error } = await supabase
    .from("posts").select("*").eq("id", postId).is("deleted_at", null).maybeSingle();
  if (error) return { error: "Failed to load post." };
  if (!row) return { notFound: true };
  if (row.room_id && !(await membershipOf(row.room_id, userId))) return { notFound: true };
  // hidden-for-me
  const { data: hidden } = await supabase.from("post_hidden").select("post_id").eq("user_id", userId).eq("post_id", postId).maybeSingle();
  if (hidden) return { notFound: true };
  return { row };
}

const starLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });
app.post("/api/posts/:id/star", starLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!ensureMessageMenu(res)) return;
  const { id } = req.params;
  const found = await loadVisiblePostForUser(id, req.user.id);
  if (found.error) return res.status(500).json({ error: found.error });
  if (found.notFound) return res.status(404).json({ error: "Post not found." });
  const { data: existing } = await supabase.from("post_stars").select("post_id").eq("user_id", req.user.id).eq("post_id", id).maybeSingle();
  let starred = false;
  if (existing) {
    const { error: delErr } = await supabase.from("post_stars").delete().eq("user_id", req.user.id).eq("post_id", id);
    if (delErr) return res.status(500).json({ error: "Failed to star post." });
  } else {
    const { error: insErr } = await supabase.from("post_stars").insert({ user_id: req.user.id, post_id: id });
    if (insErr) return res.status(500).json({ error: "Failed to star post." });
    starred = true;
  }
  res.json({ id, starred });
}));

const hideLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });

function ensureForward(res) {
  if (!FORWARD_ENABLED) { res.status(404).json({ error: "Not found." }); return false; }
  return true;
}
function ensurePins(res) {
  if (!PINS_ENABLED) { res.status(404).json({ error: "Not found." }); return false; }
  return true;
}
function ensureReports(res) {
  if (!REPORTS_ENABLED) { res.status(404).json({ error: "Not found." }); return false; }
  return true;
}

async function copyPostFiles(sourcePostId, targetPostId) {
  const { data: files, error } = await supabase.from("post_files").select("*").eq("post_id", sourcePostId);
  if (error) throw error;
  const rows = [];
  for (const f of (files || [])) {
    const ext = path.extname(f.file_name || "").toLowerCase();
    const newName = crypto.randomUUID() + ext;
    const { error: copyErr } = await supabase.storage.from(STORAGE_BUCKET).copy(f.file_name, newName);
    if (copyErr) throw copyErr;
    rows.push({
      post_id: targetPostId,
      file_name: newName,
      file_original: f.file_original,
      file_size: f.file_size,
      file_mimetype: f.file_mimetype
    });
  }
  if (rows.length) {
    const { error: insErr } = await supabase.from("post_files").insert(rows);
    if (insErr) throw insErr;
  }
  return rows.length;
}

async function countPendingReports(postId) {
  const { count, error } = await supabase
    .from("post_reports").select("id", { count: "exact", head: true })
    .eq("post_id", postId).eq("status", "pending");
  if (error) throw error;
  return count || 0;
}

async function maybeAutoHideReportedPost(post) {
  if (!REPORT_AUTO_HIDE_THRESHOLD) return false;
  const pending = await countPendingReports(post.id);
  if (!mod.shouldAutoHide(pending, REPORT_AUTO_HIDE_THRESHOLD)) return false;
  if (post.deleted_at) return false;
  const { error } = await supabase.from("posts")
    .update({ deleted_at: new Date().toISOString(), hidden_from_user: true })
    .eq("id", post.id).is("deleted_at", null);
  if (error) {
    console.error("auto-hide failed:", error.message);
    return false;
  }
  await moveFilesAway([post.id]).catch(() => {});
  await supabase.from("room_pins").delete().eq("post_id", post.id);
  logEvent("message_auto_hidden", post.author_id || null, { id: post.id, room_id: post.room_id || null, reports: pending });
  if (post.room_id) broadcast("room-activity", { roomId: post.room_id, postId: post.id, kind: "deleted" });
  else broadcast("post-deleted", { id: post.id });
  return true;
}

const forwardLimiter = rateLimit({ windowMs: 60 * 1000, max: 20 });
app.post("/api/posts/:id/forward", forwardLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!ensureForward(res)) return;
  const { id } = req.params;
  const parsed = mod.validateForwardTargets((req.body || {}).targets);
  if (typeof parsed === "string") return res.status(400).json({ error: parsed });
  const targets = parsed.targets;

  const found = await loadVisiblePostForUser(id, req.user.id);
  if (found.error) return res.status(500).json({ error: "Failed to forward post." });
  if (found.notFound) return res.status(404).json({ error: "Post not found." });
  const source = found.row;
  if (source.encrypted) return res.status(409).json({ error: "Forwarding is not available for encrypted messages." });

  // Verify membership for every room target (public board is always allowed for an authed user).
  const targetRooms = new Map();
  for (const target of targets) {
    if (target === null) continue;
    const m = await membershipOf(target, req.user.id);
    if (!m) return res.status(404).json({ error: "Destination not found." });
    if (m.room.mode === "secret") return res.status(409).json({ error: "Forwarding into secret rooms is not available." });
    targetRooms.set(target, m.room);
  }

  const created = [];
  const createdIds = [];
  try {
    for (const target of targets) {
      const newId = crypto.randomUUID();
      const timestamp = Date.now();
      const { error: insErr } = await supabase.from("posts").insert({
        id: newId,
        text: source.text || "",
        author: req.author,
        author_id: req.user.id,
        room_id: target,
        reply_to: null,
        forwarded_from: source.id,
        timestamp
      });
      if (insErr) throw insErr;
      createdIds.push(newId);

      const fileCount = await copyPostFiles(source.id, newId);
      const files = await fetchFilesByPost([newId]);
      const post = await rowToPost({
        ...source,
        id: newId,
        author: req.author,
        author_id: req.user.id,
        room_id: target,
        reply_to: null,
        forwarded_from: source.id,
        edited_at: null,
        timestamp
      }, files.get(newId) || [], { reactions: new Map(), replies: new Map() });
      created.push(post);

      if (target) {
        broadcast("room-activity", { roomId: target, postId: newId, kind: "created" });
        queueOutboundWebhooks(target, "message.created", { roomId: target, postId: newId, author: req.author, isBot: false, forwarded: true }).catch(() => {});
      } else {
        broadcast("post-created", post);
      }
      logEvent("message_forwarded", req.user.id, { source_post_id: source.id, target_room_id: target, file_count: fileCount });
      // Best-effort notification; never fails the request.
      const roomName = target ? (targetRooms.get(target) || {}).name || null : null;
      notify.notifyNewPost(supabase, logEvent, post, req.author, { roomId: target, roomName }).catch(() => {});
    }
  } catch (err) {
    console.error("forward failed:", err.message);
    // Best-effort cleanup for posts created in this request.
    if (createdIds.length) {
      try {
        const { data: fRows } = await supabase.from("post_files").select("file_name").in("post_id", createdIds);
        const names = (fRows || []).map(f => f.file_name).filter(Boolean);
        if (names.length) await supabase.storage.from(STORAGE_BUCKET).remove(names);
        await supabase.from("post_files").delete().in("post_id", createdIds);
        await supabase.from("posts").delete().in("id", createdIds);
      } catch (_) {}
    }
    return res.status(500).json({ error: "Failed to forward message." });
  }

  res.status(201).json({ ok: true, count: created.length, posts: created });
}));

const pinLimiter = rateLimit({ windowMs: 60 * 1000, max: 40 });
app.get("/api/rooms/:id/pins", getLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!ensurePins(res)) return;
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  const { data: pins, error } = await supabase
    .from("room_pins").select("post_id, pinned_at, pinned_by")
    .eq("room_id", req.params.id).order("pinned_at", { ascending: false }).limit(mod.MAX_PINNED_PER_ROOM);
  if (error) return res.status(500).json({ error: "Failed to load pins." });
  const ids = (pins || []).map(p => p.post_id);
  if (!ids.length) return res.json({ pins: [] });
  const { data: rows } = await supabase.from("posts").select("*").in("id", ids).eq("room_id", req.params.id).is("deleted_at", null);
  const byId = new Map((rows || []).map(r => [r.id, r]));
  const { data: hiddenRows } = await supabase.from("post_hidden").select("post_id").eq("user_id", req.user.id).in("post_id", ids);
  const hidden = new Set((hiddenRows || []).map(r => r.post_id));
  const out = [];
  for (const pin of (pins || [])) {
    const row = byId.get(pin.post_id);
    if (!row || hidden.has(row.id)) continue;
    const files = await fetchFilesByPost([row.id]);
    const reactions = await fetchReactionsByPost([row.id], req.user.id);
    const replies = await fetchReplyTargets([row.reply_to]);
    const post = await rowToPost(row, files.get(row.id) || [], { reactions, replies });
    out.push({ post, pinnedAt: pin.pinned_at, pinnedBy: pin.pinned_by });
  }
  res.json({ pins: out });
}));

app.post("/api/rooms/:id/pins", pinLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!ensurePins(res)) return;
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  if (me.role !== "owner") return res.status(403).json({ error: "Only the room owner can do that." });
  const postId = String((req.body || {}).postId || "");
  if (!isUuid(postId)) return res.status(400).json({ error: "Invalid post." });

  const found = await loadVisiblePostForUser(postId, req.user.id);
  if (found.error) return res.status(500).json({ error: "Failed to pin post." });
  if (found.notFound) return res.status(404).json({ error: "Post not found." });
  if (found.row.room_id !== req.params.id) return res.status(404).json({ error: "Post not found." });

  const { data: existing } = await supabase.from("room_pins").select("post_id").eq("room_id", req.params.id).eq("post_id", postId).maybeSingle();
  if (existing) return res.json({ ok: true, pinned: true, postId });

  const { count } = await supabase.from("room_pins").select("post_id", { count: "exact", head: true }).eq("room_id", req.params.id);
  if ((count || 0) >= mod.MAX_PINNED_PER_ROOM) {
    return res.status(409).json({ error: `Only ${mod.MAX_PINNED_PER_ROOM} messages can be pinned in a room.` });
  }
  const { error } = await supabase.from("room_pins").insert({ room_id: req.params.id, post_id: postId, pinned_by: req.user.id });
  if (error) {
    if (error.code === "23505") return res.json({ ok: true, pinned: true, postId });
    return res.status(500).json({ error: "Failed to pin post." });
  }
  logEvent("message_pinned", req.user.id, { room_id: req.params.id, post_id: postId });
  broadcast("room-activity", { roomId: req.params.id, postId, kind: "pinned" });
  res.status(201).json({ ok: true, pinned: true, postId });
}));

app.delete("/api/rooms/:id/pins/:postId", pinLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!ensurePins(res)) return;
  const me = await membershipOf(req.params.id, req.user.id);
  if (!me) return res.status(404).json({ error: "Room not found." });
  if (me.role !== "owner") return res.status(403).json({ error: "Only the room owner can do that." });
  const postId = String(req.params.postId || "");
  if (!isUuid(postId)) return res.status(404).json({ error: "Post not found." });
  const { error } = await supabase.from("room_pins").delete().eq("room_id", req.params.id).eq("post_id", postId);
  if (error) return res.status(500).json({ error: "Failed to unpin post." });
  logEvent("message_unpinned", req.user.id, { room_id: req.params.id, post_id: postId });
  broadcast("room-activity", { roomId: req.params.id, postId, kind: "unpinned" });
  res.json({ ok: true, pinned: false, postId });
}));

const reportLimiter = rateLimit({ windowMs: 60 * 1000, max: 10 });
app.post("/api/posts/:id/report", reportLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!ensureReports(res)) return;
  const { id } = req.params;
  const parsed = mod.validateReportInput(req.body || {});
  if (typeof parsed === "string") return res.status(400).json({ error: parsed });

  const found = await loadVisiblePostForUser(id, req.user.id);
  if (found.error) return res.status(500).json({ error: "Failed to report post." });
  if (found.notFound) return res.status(404).json({ error: "Post not found." });
  const row = found.row;
  if (row.author_id === req.user.id) return res.status(403).json({ error: "You cannot report your own message." });

  const { error: insErr } = await supabase.from("post_reports").insert({
    post_id: id,
    reporter_id: req.user.id,
    reason: parsed.reason,
    note: parsed.note
  });
  if (insErr) {
    if (insErr.code === "23505") return res.status(409).json({ error: "You have already reported this message." });
    return res.status(500).json({ error: "Failed to report post." });
  }

  logEvent("message_reported", req.user.id, { post_id: id, room_id: row.room_id || null, reason: parsed.reason });

  // Optional auto-hide (pending review). Never fails the report response.
  try { await maybeAutoHideReportedPost(row); } catch (e) { console.error("auto-hide check failed:", e.message); }

  // Content-free notification: room owner + platform admins, or admins for public board.
  try {
    const recipients = [];
    if (row.room_id) {
      const { data: owner } = await supabase.from("room_members").select("user_id").eq("room_id", row.room_id).eq("role", "owner").maybeSingle();
      if (owner && owner.user_id) recipients.push(owner.user_id);
      const { data: room } = await supabase.from("rooms").select("name").eq("id", row.room_id).maybeSingle();
      const { data: admins } = await supabase.from("profiles").select("id").eq("is_admin", true);
      for (const a of (admins || [])) recipients.push(a.id);
      notifyReportRecipients(recipients.filter(uid => uid !== req.user.id), row.room_id, room ? room.name : null);
    } else {
      const { data: admins } = await supabase.from("profiles").select("id").eq("is_admin", true);
      notifyReportRecipients((admins || []).map(a => a.id).filter(uid => uid !== req.user.id), null, null);
    }
  } catch (e) { console.error("report notify failed:", e.message); }

  res.status(201).json({ ok: true });
}));

app.post("/api/posts/:id/hide", hideLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!ensureMessageMenu(res)) return;
  const { id } = req.params;
  const { data: row, error } = await supabase.from("posts").select("id, room_id").eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) return res.status(500).json({ error: "Failed to hide post." });
  if (!row) return res.status(404).json({ error: "Post not found." });
  if (row.room_id && !(await membershipOf(row.room_id, req.user.id))) return res.status(404).json({ error: "Post not found." });
  const { error: insErr } = await supabase.from("post_hidden").upsert({ user_id: req.user.id, post_id: id }, { onConflict: "user_id,post_id" });
  if (insErr) return res.status(500).json({ error: "Failed to hide post." });
  res.json({ id, hidden: true });
}));

app.get("/api/posts/:id/info", getLimiter, requireAuth, asyncHandler(async (req, res) => {
  if (!ensureMessageMenu(res)) return;
  const { id } = req.params;
  const found = await loadVisiblePostForUser(id, req.user.id);
  if (found.error) return res.status(500).json({ error: found.error });
  if (found.notFound) return res.status(404).json({ error: "Post not found." });
  const row = found.row;
  // Info is for own messages (per spec). Still do not leak room existence.
  if (row.author_id !== req.user.id) return res.status(403).json({ error: "Forbidden." });
  const sentAt = new Date(Number(row.timestamp)).toISOString();
  const { data: reads } = row.room_id
    ? await supabase.from("room_members").select("user_id, last_read_at").eq("room_id", row.room_id).gte("last_read_at", sentAt)
    : { data: [] };
  res.json({ id: row.id, authorId: row.author_id, timestamp: row.timestamp, editedAt: row.edited_at || null, roomId: row.room_id || null, readCount: (reads || []).filter(r => r.user_id !== row.author_id).length });
}));

app.delete("/api/posts/:id", requireAuth, asyncHandler(async (req, res) => {
  const { id } = req.params;

  // deleted_at IS NULL: a post the caller already erased is gone as far as they
  // are concerned, so re-deleting must 404 rather than re-stamp deleted_at,
  // re-log message_deleted and re-broadcast a delete for a vanished post.
  const { data: row, error: getErr } = await supabase
    .from("posts")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (getErr) return res.status(500).json({ error: "Failed to delete post." });
  if (!row)   return res.status(404).json({ error: "Post not found." });
    let isRoomOwner = false;
  if (row.room_id) {
    const m = await membershipOf(row.room_id, req.user.id);
    if (!m) return res.status(404).json({ error: "Post not found." });
    isRoomOwner = m.role === "owner";
  }
  if (row.author_id && row.author_id !== req.user.id && !isRoomOwner) {
    return res.status(403).json({ error: "You can only erase your own posts." });
  }

  const { error: softErr } = await supabase
    .from("posts")
    .update({ deleted_at: new Date().toISOString(), hidden_from_user: true })
    .eq("id", id);
  if (softErr) return res.status(500).json({ error: "Failed to delete post." });

  await moveFilesAway([id]);
  await supabase.from("room_pins").delete().eq("post_id", id);

  logEvent("message_deleted", req.user.id, { id, author: row.author, room_id: row.room_id || null });
  if (row.room_id) broadcast("room-activity", { roomId: row.room_id, postId: id, kind: "deleted" });
  else             broadcast("post-deleted", { id });
  res.status(204).end();
}));

// ── Realtime broadcast (replaces SSE) ─────────────────────────
// The server (service-role client) broadcasts on a shared "board" channel;
// every signed-in browser subscribes to the same channel with private:true,
// so the realtime.messages RLS policies (see SCHEMA_SQL) gate access.
let boardChannel = null;
let boardReady   = false;
let boardChannelGen = 0;
let boardReconnectTimer = null;

function connectRealtime() {
  if (!supabase) return;
  if (boardReconnectTimer) { clearTimeout(boardReconnectTimer); boardReconnectTimer = null; }
  const gen = ++boardChannelGen;
  const ch = supabase.channel("board");
  boardChannel = ch;
  boardReady = false;
  ch.subscribe((status) => {
    if (gen !== boardChannelGen) return;
    boardReady = status === "SUBSCRIBED";
    if (boardReady) return;
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      console.warn("Realtime channel disconnected:", status);
      boardReady = false;
      // Invalidate this generation first so removeChannel's own CLOSED callback
      // cannot schedule a second reconnect.
      boardChannelGen++;
      boardChannel = null;
      try { supabase.removeChannel(ch); } catch (_) {}
      if (!boardReconnectTimer) {
        boardReconnectTimer = setTimeout(() => { boardReconnectTimer = null; connectRealtime(); }, 5000);
      }
    }
  });
}

function broadcast(event, data) {
  if (!boardReady || !boardChannel) return;
  try {
    boardChannel.send({ type: "broadcast", event, payload: data });
  } catch (_) {}
}

// ── Error handler ─────────────────────────────────────────────
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: `File too large. Maximum size is ${MAX_FILE_SIZE_MB} MB.` });
    }
    if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
      return res.status(400).json({ error: `Too many files. Maximum is ${MAX_FILES}.` });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err) {
    // Errors we raised deliberately (e.g. a rejected upload) carry a status.
    // Anything else is a genuine fault: log the detail, return a generic 500 so
    // internal messages (and anything in them) never reach the client.
    const status = Number(err.statusCode) || 500;
    if (status >= 500) console.error("Unhandled request error:", err.message);
    const msg = status < 500 && err instanceof Error ? err.message : "Internal server error.";
    return res.status(status).json({ error: msg });
  }
  next();
});

// ── Start ─────────────────────────────────────────────────────
// -- Start ------------------------------------------------------
// Bind first, initialise second. Schema + storage setup touches Postgres and
// Storage over the network, and on a free-tier instance that can take longer
// than the platform's health-check window. Listening immediately keeps the
// process healthy through a slow (or hanging) init; /health and API routes
// report readiness so monitors and clients can retry.
app.listen(PORT, () => {
  console.log(`
   Walltap running -> http://localhost:${PORT}`);
  console.log(`   Backend       -> Supabase ${SUPABASE_URL ? "configured" : "(not configured)"}`);
});

async function main() {
  if (MISSING.length) {
    console.warn(`
   Missing environment variables: ${MISSING.join(", ")}`);
    console.warn("   The UI will load, but /health and the API return 503 until they are set.\n");
    return;
  }
  let attempt = 0;
  let delay = STARTUP_RETRY_MS;
  for (;;) {
    attempt += 1;
    try {
      await initSchema();
      await ensureBucket();
      connectRealtime();
      ready = true;
      notify.startDigestJob(supabase, logEvent);

const SOFT_DELETE_RETENTION_DAYS = 30;
async function cleanupSoftDeletedFilesOnce() {
  if (!ADMIN_MODERATION_ENABLED || !supabase) return 0;
  const cutoff = new Date(Date.now() - SOFT_DELETE_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: posts, error } = await supabase.from("posts")
    .select("id").not("deleted_at", "is", null).lt("deleted_at", cutoff).limit(100);
  if (error || !posts || !posts.length) return 0;
  const ids = posts.map(p => p.id);
  const { data: files } = await supabase.from("post_files")
    .select("post_id,file_name,thumb_name").in("post_id", ids).limit(500);
  const names = [];
  for (const f of (files || [])) { if (f.file_name) names.push(f.file_name); if (f.thumb_name) names.push(f.thumb_name); }
  if (names.length) {
    for (let i = 0; i < names.length; i += 100) {
      await supabase.storage.from(STORAGE_BUCKET).remove(names.slice(i, i + 100)).catch(() => {});
    }
  }
  if ((files || []).length) {
    await supabase.from("post_files").delete().in("post_id", ids).catch(() => {});
  }
  return (files || []).length;
}
setInterval(() => { cleanupSoftDeletedFilesOnce().catch(() => {}); }, 24 * 60 * 60 * 1000).unref?.();
      console.log(`   Ready         -> yes (attempt ${attempt})\n`);
      return;
    } catch (err) {
      ready = false;
      const msg = err instanceof Error ? (err.stack || err.message) : String(err);
      console.error(`   Startup check failed (attempt ${attempt}): ${msg}`);
      console.error(`   Retrying in ${Math.round(delay / 1000)}s...`);
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(Math.round(delay * 1.5), STARTUP_RETRY_MAX_MS);
    }
  }
}

main();
