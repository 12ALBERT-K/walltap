// End-to-end API test against a live server + live Supabase.
// Creates throwaway users, exercises the real HTTP endpoints, then cleans up.
//
//   node scripts/e2e.js            (expects the server already running on PORT)
//   E2E_BASE=https://host node scripts/e2e.js   (test a deployed instance)
const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const E2EE = require("../lib/e2ee-crypto");
require("dotenv").config();

const PORT = process.env.E2E_PORT || process.env.PORT || 3999;
// Local runs pin the loopback address because the rate-limit burst below uses
// [::1] for an isolated key and "localhost" may resolve to either family.
// E2E_BASE targets a deployed instance instead.
const REMOTE = !!process.env.E2E_BASE;
const BASE = process.env.E2E_BASE || `http://127.0.0.1:${PORT}`;
const BURST = REMOTE ? BASE : `http://[::1]:${PORT}`;
const STAMP = Date.now();
const TESTERS = [];

let pass = 0, fail = 0;
const ok = (m) => { pass++; console.log("  PASS  " + m); };
const no = (m) => { fail++; console.log("  FAIL  " + m); };
const check = (cond, m) => cond ? ok(m) : no(m);

const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } });

async function makeUser(label) {
  const email = `e2e-${label}-${STAMP}@walltap.test`;
  const password = "e2e-" + STAMP + "-pw";
  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { display_name: `e2e${label}` },
  });
  if (error) throw new Error(`createUser(${label}): ${error.message}`);
  const anon = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: sess, error: sErr } = await anon.auth.signInWithPassword({ email, password });
  if (sErr) throw new Error(`signIn(${label}): ${sErr.message}`);
  TESTERS.push(data.user.id);
  return { id: data.user.id, email, token: sess.session.access_token, name: `e2e${label}` };
}

const auth = (u) => ({ Authorization: `Bearer ${u.token}` });

async function cleanup() {
  const { data: mine } = await admin.from("posts").select("id").in("author_id", TESTERS);
  for (const p of mine || []) {
    const { data: fs2 } = await admin.from("post_files").select("file_name").eq("post_id", p.id);
    if ((fs2 || []).length) await admin.storage.from("uploads").remove(fs2.map(f => f.file_name));
    await admin.from("posts").delete().eq("id", p.id);
  }
  if (TESTERS.length) {
    await admin.from("events").delete().in("user_id", TESTERS);
    for (const id of TESTERS) await admin.auth.admin.deleteUser(id).catch(() => {});
  }
  return (mine || []).length;
}

async function main() {
  console.log(`\nTarget: ${BASE}\n`);
  const A = await makeUser("a");
  const B = await makeUser("b");
  const C = await makeUser("c");

  console.log("Auth gate");
  let r = await fetch(`${BASE}/api/posts`);
  check(r.status === 401, `GET /api/posts unauthenticated -> 401 (got ${r.status})`);
  r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "hi" }) });
  check(r.status === 401, `POST /api/posts unauthenticated -> 401 (got ${r.status})`);
  r = await fetch(`${BASE}/api/posts`, { headers: auth(A) });
  check(r.status === 200, `GET /api/posts authenticated -> 200 (got ${r.status})`);

  console.log("\nCreate + read");
  r = await fetch(`${BASE}/api/posts`, {
    method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
    body: JSON.stringify({ text: "hello from e2e" }),
  });
  const post = await r.json().catch(() => ({}));
  check(r.status === 201, `POST text -> 201 (got ${r.status})`);
  check(!!post.id, "response carries an id");
  check(post.authorId === A.id, "authorId is the caller");
  check(post.author === "e2ea", `author derived from metadata (got ${JSON.stringify(post.author)})`);

  // Outbox retries reuse the client UUID; the second POST must be a no-op.
  const idemId = require("crypto").randomUUID();
  r = await fetch(`${BASE}/api/posts`, {
    method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
    body: JSON.stringify({ id: idemId, text: "idempotent retry" }),
  });
  const idemFirst = await r.json().catch(() => ({}));
  check(r.status === 201 && idemFirst.id === idemId, `POST with client id -> 201 (got ${r.status})`);
  r = await fetch(`${BASE}/api/posts`, {
    method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
    body: JSON.stringify({ id: idemId, text: "idempotent retry" }),
  });
  const idemSecond = await r.json().catch(() => ({}));
  check(r.status === 200 && idemSecond.id === idemId, `duplicate id -> 200 existing post (got ${r.status})`);
  r = await fetch(`${BASE}/api/posts`, {
    method: "POST", headers: { ...auth(B), "Content-Type": "application/json" },
    body: JSON.stringify({ id: idemId, text: "stolen id" }),
  });
  check(r.status === 409, `different author reusing id -> 409 (got ${r.status})`);

  // Concurrent retries with a fresh id must resolve to a single post.
  const raceId = require("crypto").randomUUID();
  const raceOpts = {
    method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
    body: JSON.stringify({ id: raceId, text: "concurrent idempotent retry" }),
  };
  const raceResults = await Promise.all([
    fetch(`${BASE}/api/posts`, raceOpts),
    fetch(`${BASE}/api/posts`, raceOpts),
  ]);
  const raceStatuses = raceResults.map(x => x.status).sort();
  check(raceStatuses[0] === 200 && raceStatuses[1] === 201,
    `concurrent duplicate id -> 200 + 201 (got ${raceStatuses.join(", ")})`);

  r = await fetch(`${BASE}/api/posts`, { headers: auth(B) });
  const feed = await r.json();
  check(Array.isArray(feed) && feed.some(p => p.id === post.id), "post is visible to another user");

  console.log("\nValidation");
  r = await fetch(`${BASE}/api/posts`, {
    method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
    body: JSON.stringify({ text: "x".repeat(501) }),
  });
  check(r.status === 400, `501-char text -> 400 (got ${r.status})`);

  r = await fetch(`${BASE}/api/posts`, {
    method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
    body: JSON.stringify({ text: "   " }),
  });
  check(r.status === 400, `whitespace-only text -> 400 (got ${r.status})`);

  console.log("\nFile upload");
  const fd = new FormData();
  fd.append("text", "with a file");
  fd.append("files", new Blob(["hello file contents"], { type: "text/plain" }), "notes.txt");
  r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: auth(A), body: fd });
  const withFile = await r.json().catch(() => ({}));
  check(r.status === 201, `POST with .txt -> 201 (got ${r.status})`);
  check((withFile.files || []).length === 1, "one attachment recorded");
  const file = (withFile.files || [])[0];
  check(!!file.url && file.url.includes("token="), "attachment has a signed Storage URL");
  if (file && file.url) {
    const fr = await fetch(file.url);
    check(fr.status === 200, `signed URL downloads -> 200 (got ${fr.status})`);
    const body = await fr.text();
    check(body === "hello file contents", "downloaded bytes match what was uploaded");
  }
  check(file && /^[0-9a-f-]{36}\.txt$/.test(file.filename), "stored name is a uuid, original ext kept");

  const bad = new FormData();
  bad.append("text", "bad file");
  bad.append("files", new Blob(["x"], { type: "application/x-msdownload" }), "evil.exe");
  r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: auth(A), body: bad });
  const badBody = await r.json().catch(() => ({}));
  check(r.status === 400 && /not allowed/i.test(badBody.error || ""),
    `disallowed .exe -> 400 with a clear message (status ${r.status}: ${JSON.stringify(badBody.error)})`);

  console.log("\nSigned-URL refresh");
  r = await fetch(`${BASE}/api/posts/refresh-files`, {
    method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
    body: JSON.stringify({ ids: [withFile.id] }),
  });
  const refreshed = await r.json().catch(() => ({}));
  check(r.status === 200, `POST refresh-files -> 200 (got ${r.status})`);
  check((refreshed.files || []).some(f => f.filename === file.filename && /token=/.test(f.url || "")),
    "refresh-files mints a fresh signed URL for the attachment");
  r = await fetch(`${BASE}/api/posts/refresh-files`, {
    method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
    body: JSON.stringify({ ids: [withFile.id] }),
  });
  const rf = (await r.json()).files || [];
  if (rf.length) {
    const fr2 = await fetch(rf[0].url);
    check(fr2.status === 200, `refreshed signed URL downloads -> 200 (got ${fr2.status})`);
  }
  // Genuinely unauthenticated: no Authorization header at all. (Sending a valid
  // token here and expecting 401 tests nothing — the route is meant to answer
  // 200 for a signed-in caller.)
  r = await fetch(`${BASE}/api/posts/refresh-files`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [rf[0].post_id] }),
  });
  check(r.status === 401, `refresh-files unauthenticated -> 401 (got ${r.status})`);
  r = await fetch(`${BASE}/api/posts/refresh-files`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer not-a-real-token" }, body: JSON.stringify({ ids: [rf[0].post_id] }),
  });
  check(r.status === 401, `refresh-files with a bogus token -> 401 (got ${r.status})`);

  console.log("\nFeed paging");
  const page = await (await fetch(`${BASE}/api/posts?limit=2`, { headers: auth(B) })).json();
  check(Array.isArray(page) && page.length <= 2, `limit=2 caps the page (got ${Array.isArray(page) ? page.length : "non-array"})`);
  const tsAsc = Array.isArray(page) && page.every((p, i, a) => i === 0 || a[i - 1].timestamp <= p.timestamp);
  check(tsAsc, "a page comes back oldest-first for the bottom-anchored feed");
  if (Array.isArray(page) && page.length === 2) {
    const older = await (await fetch(`${BASE}/api/posts?limit=2&before=${page[0].timestamp}`, { headers: auth(B) })).json();
    check(Array.isArray(older) && older.every(p => p.timestamp < page[0].timestamp),
      `before=<ts> returns strictly older posts (got ${JSON.stringify((older || []).map(p => p.timestamp))})`);
  }
  const newest = await (await fetch(`${BASE}/api/posts?limit=1`, { headers: auth(B) })).json();
  const all = await (await fetch(`${BASE}/api/posts?limit=200`, { headers: auth(B) })).json();
  check(!newest.length || !all.length || newest[0].timestamp === all[all.length - 1].timestamp,
    "the newest page returns the latest post, not the oldest");
  r = await fetch(`${BASE}/api/posts?limit=99999`, { headers: auth(B) });
  check(r.status === 200, "an oversized limit is clamped, not rejected (got 200)");

  console.log("\nDelete authorisation");
  r = await fetch(`${BASE}/api/posts/${post.id}`, { method: "DELETE", headers: auth(B) });
  check(r.status === 403, `B deletes A's post -> 403 (got ${r.status})`);

  r = await fetch(`${BASE}/api/posts/${post.id}`, { method: "DELETE", headers: auth(A) });
  check(r.status === 204, `author deletes own post -> 204 (got ${r.status})`);

  const { data: deletedRow } = await admin.from("posts").select("deleted_at").eq("id", post.id).single();
  const firstDeletedAt = deletedRow && deletedRow.deleted_at;

  r = await fetch(`${BASE}/api/posts/${post.id}`, { method: "DELETE", headers: auth(A) });
  check(r.status === 404, `re-deleting -> 404 (got ${r.status})`);

  const { data: afterRetry } = await admin.from("posts").select("deleted_at").eq("id", post.id).single();
  check(afterRetry && afterRetry.deleted_at === firstDeletedAt,
    "retry did not overwrite the original deleted_at timestamp");
  const { data: delEvents } = await admin.from("events").select("id")
    .eq("user_id", A.id).eq("event_type", "message_deleted");
  check((delEvents || []).length === 1,
    `retry did not log a duplicate message_deleted (found ${(delEvents || []).length})`);

  r = await fetch(`${BASE}/api/posts`, { headers: auth(B) });
  const after = await r.json();
  check(!after.some(p => p.id === post.id), "deleted post is gone from the feed");
  check(after.some(p => p.id === withFile.id), "the other post survived the delete");

  // The post is already soft-deleted, and the route selects only
  // deleted_at IS NULL, so it is gone for every caller -- 404, not 403. The 403
  // path is covered above by the live-post case.
  r = await fetch(`${BASE}/api/posts/${post.id}`, { method: "DELETE", headers: auth(B) });
  check(r.status === 404, `other user gets 404 on an already-deleted post (got ${r.status})`);

  // An admin is not exempt: deletion is author-only, and the admin view reads
  // deleted rows through the service role rather than this endpoint.
  r = await fetch(`${BASE}/api/posts/${withFile.id}`, { method: "DELETE", headers: auth(B) });
  check(r.status === 403, `non-author cannot delete a live post -> 403 (got ${r.status})`);

  console.log("\nSync (outbox catch-up)");
  r = await fetch(`${BASE}/api/posts/sync`);
  check(r.status === 401, `sync unauthenticated -> 401 (got ${r.status})`);
  const syncSince = Date.now() - 60_000;
  r = await fetch(`${BASE}/api/posts/sync?since=${syncSince}`, { headers: auth(B) });
  const sync = await r.json().catch(() => ({}));
  check(r.status === 200, `sync authenticated -> 200 (got ${r.status})`);
  check(Array.isArray(sync.posts) && sync.posts.some(p => p.id === withFile.id), "sync returns new public posts");
  check(!(sync.posts || []).some(p => p.id === post.id), "sync does not return a deleted post in posts");
  check(Array.isArray(sync.tombstones) && sync.tombstones.some(t => t.id === post.id), "sync returns the public tombstone");
  check((sync.tombstones || []).every(t => t.id !== withFile.id), "sync does not tombstone a live post");

  // A post edited after `since` but created before it must arrive in `edited`.
  const editFd = new FormData();
  editFd.append("text", "sync edit target " + STAMP);
  r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: auth(A), body: editFd });
  const editTarget = await r.json().catch(() => ({}));
  check(r.status === 201 && !!editTarget.id, `sync edit target created (got ${r.status})`);
  if (editTarget.id) {
    await new Promise(resolve => setTimeout(resolve, 50));
    r = await fetch(`${BASE}/api/posts/${editTarget.id}/edit`, {
      method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
      body: JSON.stringify({ text: "sync edited text " + STAMP }),
    });
    check(r.status === 200, `sync target edited (got ${r.status})`);
    r = await fetch(`${BASE}/api/posts/sync?since=${Number(editTarget.timestamp) + 1}`, { headers: auth(B) });
    const editedSync = await r.json().catch(() => ({}));
    check(r.status === 200 && Array.isArray(editedSync.edited) && editedSync.edited.some(p => p.id === editTarget.id),
      "sync returns edits made after since");
    check(!(editedSync.posts || []).some(p => p.id === editTarget.id), "edited post is not duplicated in posts");
  }

  // Capture the request bounds around the call: the server clamps against its
  // Compare against the server's own reported time so clock skew between the
  // test machine and a remote deploy cannot cause a false failure.
  r = await fetch(`${BASE}/api/posts/sync?since=0`, { headers: auth(B) });
  const bounded = await r.json().catch(() => ({}));
  const sevenDays = 7 * 24 * 60 * 60 * 1000;
  check(r.status === 200 && Number(bounded.serverTime) > 0
    && Math.abs(Number(bounded.since) - (Number(bounded.serverTime) - sevenDays)) <= 2000,
    `sync clamps since to seven days (got ${bounded.since}, serverTime ${bounded.serverTime})`);
  check((bounded.posts || []).length <= 200 && (bounded.edited || []).length <= 200 && (bounded.tombstones || []).length <= 200,
    "sync lists are capped at 200 items");

  console.log("\nEvents + rate limit");
  const { data: evs } = await admin.from("events").select("event_type").eq("user_id", A.id);
  check((evs || []).some(e => e.event_type === "message_sent"), "message_sent was logged");
  check((evs || []).some(e => e.event_type === "file_uploaded"), "file_uploaded was logged");

  // postLimiter keys on req.ip with a 60s window, and every request above
  // shares one key — so this burst must use its own loopback address or it
  // inherits a partly-consumed window and straddles a reset.
  //
  // That trick needs two source IPs, which a remote target can't give us: every
  // request from here arrives as the same address, so the burst would consume
  // the quota the earlier checks already spent and the numbers would be
  // meaningless. Run it locally for this section; skip it against a deploy
  // rather than report a number we cannot trust.
  if (REMOTE) {
    console.log("\nEvents + rate limit");
    const { data: evsR } = await admin.from("events").select("event_type").eq("user_id", A.id);
    check((evsR || []).some(e => e.event_type === "message_sent"), "message_sent was logged");
    check((evsR || []).some(e => e.event_type === "file_uploaded"), "file_uploaded was logged");
    console.log("  SKIP  rate-limit burst (needs two source IPs; run locally to cover it)");
  } else {
    console.log("\nEvents + rate limit");
    const { data: evs } = await admin.from("events").select("event_type").eq("user_id", A.id);
    check((evs || []).some(e => e.event_type === "message_sent"), "message_sent was logged");
    check((evs || []).some(e => e.event_type === "file_uploaded"), "file_uploaded was logged");

    let limited = false, retryAfter = null, allowed = 0;
    try {
      for (let i = 0; i < 40; i++) {
        const rr = await fetch(`${BURST}/api/posts`, {
          method: "POST", headers: { ...auth(B), "Content-Type": "application/json" },
          body: JSON.stringify({ text: "spam " + i }),
        });
        if (rr.status === 429) { limited = true; retryAfter = rr.headers.get("retry-after"); break; }
        if (rr.status === 201) allowed++;
      }
    } catch (_) { limited = "ipv6-unavailable"; }
    check(limited === true, `postLimiter returns 429 within 40 rapid posts (got ${limited})`);
    check(allowed >= 30, `limiter allowed ~max posts before throttling (allowed ${allowed})`);
    check(retryAfter !== null && +retryAfter > 0 && +retryAfter <= 60,
      `429 carries a sane Retry-After (${retryAfter})`);
  }

  console.log("\nReactions / replies / edits");
  const reactFd = new FormData();
  reactFd.append("text", "react target " + STAMP);
  r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: auth(B), body: reactFd });
  const reactPost = await r.json().catch(() => ({}));
  check(r.status === 201 && !!reactPost.id, `reaction target created (got ${r.status})`);
  if (reactPost.id) {
    r = await fetch(`${BASE}/api/posts/${reactPost.id}/reactions`, {
      method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
      body: JSON.stringify({ emoji: "\uD83D\uDD25" }),
    });
    const reacted = await r.json().catch(() => ({}));
    check(r.status === 200 && (reacted.reactions || []).some(x => x.emoji === "\uD83D\uDD25"), `reaction added (got ${r.status})`);
    r = await fetch(`${BASE}/api/posts/${reactPost.id}/reactions`, {
      method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
      body: JSON.stringify({ emoji: "\uD83D\uDD25" }),
    });
    const unreacted = await r.json().catch(() => ({}));
    check(r.status === 200 && !(unreacted.reactions || []).some(x => x.emoji === "\uD83D\uDD25"), `reaction toggled off (got ${r.status})`);
    check(unreacted.reacted === false, "toggle reports removed");

    const replyFd = new FormData();
    replyFd.append("text", "a reply");
    replyFd.append("replyTo", reactPost.id);
    r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: auth(A), body: replyFd });
    const replyPost = await r.json().catch(() => ({}));
    check(r.status === 201 && replyPost.replyTo && replyPost.replyTo.id === reactPost.id, `reply carries quote (got ${r.status})`);

    r = await fetch(`${BASE}/api/posts/${reactPost.id}/edit`, {
      method: "POST", headers: { ...auth(B), "Content-Type": "application/json" },
      body: JSON.stringify({ text: "edited target " + STAMP }),
    });
    const edited = await r.json().catch(() => ({}));
    check(r.status === 200 && edited.text === "edited target " + STAMP && !!edited.editedAt, `author edit succeeds (got ${r.status})`);
    r = await fetch(`${BASE}/api/posts/${reactPost.id}/edit`, {
      method: "POST", headers: { ...auth(C), "Content-Type": "application/json" },
      body: JSON.stringify({ text: "hijacked" }),
    });
    check(r.status === 403, `non-author cannot edit -> 403 (got ${r.status})`);
  }

  console.log("\nRooms");
  r = await fetch(`${BASE}/api/rooms`, {
    method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
    body: JSON.stringify({ name: "e2e room " + STAMP }),
  });
  const room = await r.json().catch(() => ({}));
  check(r.status === 201 && !!room.room?.id, `POST /api/rooms -> 201 (got ${r.status})`);
  if (room.room?.id) {
    r = await fetch(`${BASE}/api/rooms/join`, {
      method: "POST", headers: { ...auth(B), "Content-Type": "application/json" },
      body: JSON.stringify({ code: room.room.inviteCode }),
    });
    check(r.status === 200, `member join room -> 200 (got ${r.status})`);

    const roomFd = new FormData();
    roomFd.append("text", "room hello");
    roomFd.append("room", room.room.id);
    roomFd.append("files", new Blob(["room file"], { type: "text/plain" }), "room.txt");
    r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: auth(A), body: roomFd });
    const roomPost = await r.json().catch(() => ({}));
    check(r.status === 201, `POST room message+file -> 201 (got ${r.status})`);
    check(roomPost.roomId === room.room.id, "room post carries roomId");
    check((roomPost.files || []).length === 1, "room post carries attachment");

    const badRoom = new FormData();
    badRoom.append("text", "outsider");
    badRoom.append("room", room.room.id);
    r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: auth(C), body: badRoom });
    check(r.status === 404, `outsider cannot post to room -> 404 (got ${r.status})`);

    r = await fetch(`${BASE}/api/posts?room=${encodeURIComponent(room.room.id)}`, { headers: auth(B) });
    const roomFeed = await r.json().catch(() => []);
    check(r.status === 200 && Array.isArray(roomFeed) && roomFeed.some(p => p.id === roomPost.id), "member can read room feed");
    r = await fetch(`${BASE}/api/posts?room=${encodeURIComponent(room.room.id)}`, { headers: auth(C) });
    check(r.status === 404, `outsider cannot read room feed -> 404 (got ${r.status})`);

    r = await fetch(`${BASE}/api/posts/${roomPost.id}`, { headers: auth(B) });
    check(r.status === 200, `member can fetch room post by id -> 200 (got ${r.status})`);
    r = await fetch(`${BASE}/api/posts/${roomPost.id}`, { headers: auth(C) });
    check(r.status === 404, `outsider cannot fetch room post by id -> 404 (got ${r.status})`);

    r = await fetch(`${BASE}/api/posts/${roomPost.id}`, { method: "DELETE", headers: auth(A) });
    check(r.status === 204, `room post deleted -> 204 (got ${r.status})`);
    const roomSyncSince = Date.now() - 60_000;
    r = await fetch(`${BASE}/api/posts/sync?since=${roomSyncSince}&room=${encodeURIComponent(room.room.id)}`, { headers: auth(C) });
    check(r.status === 404, `outsider cannot sync a room -> 404 (got ${r.status})`);
    r = await fetch(`${BASE}/api/posts/sync?since=${roomSyncSince}&room=${encodeURIComponent(room.room.id)}`, { headers: auth(B) });
    const roomSync = await r.json().catch(() => ({}));
    check(r.status === 200 && Array.isArray(roomSync.tombstones) && roomSync.tombstones.some(t => t.id === roomPost.id),
      "member sync sees the room tombstone");
    r = await fetch(`${BASE}/api/posts/sync?since=${roomSyncSince}`, { headers: auth(B) });
    const publicSync = await r.json().catch(() => ({}));
    check(!(publicSync.tombstones || []).some(t => t.id === roomPost.id), "room tombstone does not leak into public sync");
    r = await fetch(`${BASE}/api/posts/sync?since=${roomSyncSince}&room=${encodeURIComponent(require("crypto").randomUUID())}`, { headers: auth(B) });
    check(r.status === 404, "sync for a non-existent room -> 404 (same as missing)");

    // Phase 2A: menu endpoints must enforce room membership (outsider => 404).
    // Create a fresh room post for these checks.
    const roomFd2 = new FormData();
    roomFd2.append("text", "room menu target " + STAMP);
    roomFd2.append("room", room.room.id);
    r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: auth(A), body: roomFd2 });
    const roomPost2 = await r.json().catch(() => ({}));
    check(r.status === 201 && !!roomPost2.id, `room menu target created (got ${r.status})`);
    if (roomPost2.id) {
      r = await fetch(`${BASE}/api/posts/${roomPost2.id}/star`, { method:"POST", headers: auth(C) });
      check(r.status === 404, `outsider cannot star room post -> 404 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${roomPost2.id}/hide`, { method:"POST", headers: auth(C) });
      check(r.status === 404, `outsider cannot hide room post -> 404 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${roomPost2.id}/info`, { headers: auth(C) });
      check(r.status === 404, `outsider cannot info room post -> 404 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${roomPost2.id}/reactions`, { method:"POST", headers:{...auth(C),"Content-Type":"application/json"}, body: JSON.stringify({ emoji: "👍" }) });
      check(r.status === 404, `outsider cannot react room post -> 404 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${roomPost2.id}/star`, { method:"POST", headers: auth(B) });
      check(r.status === 200, `member can star room post -> 200 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${roomPost2.id}/info`, { headers: auth(A) });
      check(r.status === 200, `room post info uses room_members -> 200 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${roomPost2.id}/info`, { headers: auth(B) });
      check(r.status === 403, `room non-author info -> 403 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${roomPost2.id}/edit`, {
        method:"POST", headers: { ...auth(C), "Content-Type":"application/json" },
        body: JSON.stringify({ text: "outsider edit" }),
      });
      check(r.status === 404, `outsider cannot edit room post -> 404 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${roomPost2.id}/edit`, {
        method:"POST", headers: { ...auth(B), "Content-Type":"application/json" },
        body: JSON.stringify({ text: "non-author edit" }),
      });
      check(r.status === 403, `room non-author cannot edit -> 403 (got ${r.status})`);
      // Room owner can delete another member's post for everyone; members cannot.
      const memberFd = new FormData();
      memberFd.append("text", "member post " + STAMP);
      memberFd.append("room", room.room.id);
      r = await fetch(`${BASE}/api/posts`, { method:"POST", headers: auth(B), body: memberFd });
      const memberRoomPost = await r.json().catch(() => ({}));
      if (memberRoomPost.id) {
        r = await fetch(`${BASE}/api/posts/${roomPost2.id}`, { method:"DELETE", headers: auth(B) });
        check(r.status === 403, `member cannot delete owner's room post -> 403 (got ${r.status})`);
        r = await fetch(`${BASE}/api/posts/${memberRoomPost.id}`, { method:"DELETE", headers: auth(A) });
        check(r.status === 204, `room owner can delete member's post -> 204 (got ${r.status})`);
      }
    }

    console.log("\nForward / Pin / Report (Phase 2B)");
    // Forward: member can forward room post to public board and own-room targets; file survives source delete.
    const fwdFd = new FormData();
    fwdFd.append("text", "forward me " + STAMP);
    fwdFd.append("room", room.room.id);
    fwdFd.append("files", new Blob(["forward survives"], { type: "text/plain" }), "fwd.txt");
    r = await fetch(`${BASE}/api/posts`, { method: "POST", headers: auth(A), body: fwdFd });
    const fwdSrc = await r.json().catch(() => ({}));
    check(r.status === 201 && !!fwdSrc.id, `forward source created (got ${r.status})`);
    if (fwdSrc.id) {
      r = await fetch(`${BASE}/api/posts/${fwdSrc.id}/forward`, { method:"POST", headers:{...auth(C), "Content-Type":"application/json"}, body: JSON.stringify({ targets:[null] }) });
      check(r.status === 404, `non-member cannot forward room post -> 404 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${fwdSrc.id}/forward`, { method:"POST", headers:{...auth(A), "Content-Type":"application/json"}, body: JSON.stringify({ targets:["00000000-0000-4000-8000-000000000000"] }) });
      check(r.status === 404, `forward to foreign room -> 404 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${fwdSrc.id}/forward`, { method:"POST", headers:{...auth(A), "Content-Type":"application/json"}, body: JSON.stringify({ targets:[] }) });
      check(r.status === 400, `forward requires destination -> 400 (got ${r.status})`);

      r = await fetch(`${BASE}/api/posts/${fwdSrc.id}/forward`, { method:"POST", headers:{...auth(A), "Content-Type":"application/json"}, body: JSON.stringify({ targets:[null, room.room.id] }) });
      const fwdRes = await r.json().catch(() => ({}));
      check(r.status === 201 && fwdRes.count === 2 && Array.isArray(fwdRes.posts), `forward to public + room -> 201 (got ${r.status})`);
      const fwdPublic = (fwdRes.posts || []).find(p => p.roomId === null);
      const fwdRoom = (fwdRes.posts || []).find(p => p.roomId === room.room.id);
      check(!!fwdPublic && !!fwdRoom, "forward returned one public and one room copy");
      check((fwdPublic?.files || []).length === 1 && fwdPublic.forwarded === true, "forwarded copy is marked forwarded and keeps attachment");
      // Original can be deleted without breaking the forwarded copy.
      r = await fetch(`${BASE}/api/posts/${fwdSrc.id}`, { method:"DELETE", headers: auth(A) });
      check(r.status === 204, `original forward source deleted -> 204 (got ${r.status})`);
      if (fwdPublic?.files?.[0]?.url) {
        r = await fetch(fwdPublic.files[0].url);
        const body = await r.text().catch(() => "");
        check(r.status === 200 && body === "forward survives", "forwarded file survives deletion of original");
      }
      // Forwarded post can itself be forwarded (copy) by an allowed member.
      if (fwdRoom?.id) {
        r = await fetch(`${BASE}/api/posts/${fwdRoom.id}/forward`, { method:"POST", headers:{...auth(B), "Content-Type":"application/json"}, body: JSON.stringify({ targets:[null] }) });
        check(r.status === 201, `member can forward room copy to public (got ${r.status})`);
      }
    }

    // Pins: owner-only, room-only, max 3, content-free via membership checks.
    const pinA = await (await fetch(`${BASE}/api/posts`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ text:"pin A "+STAMP, room: room.room.id }) })).json().catch(()=>({}));
    const pinB = await (await fetch(`${BASE}/api/posts`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ text:"pin B "+STAMP, room: room.room.id }) })).json().catch(()=>({}));
    const pinC = await (await fetch(`${BASE}/api/posts`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ text:"pin C "+STAMP, room: room.room.id }) })).json().catch(()=>({}));
    const pinD = await (await fetch(`${BASE}/api/posts`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ text:"pin D "+STAMP, room: room.room.id }) })).json().catch(()=>({}));
    check(!!pinA.id && !!pinB.id && !!pinC.id && !!pinD.id, "pin targets created");
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins`, { method:"POST", headers:{...auth(C),"Content-Type":"application/json"}, body: JSON.stringify({ postId: pinA.id }) });
    check(r.status === 404, `non-member cannot pin -> 404 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ postId: pinA.id }) });
    check(r.status === 403, `non-owner member cannot pin -> 403 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ postId: pinA.id }) });
    check(r.status === 201 || r.status === 200, `owner can pin -> 201/200 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ postId: pinB.id }) });
    check(r.status === 201 || r.status === 200, `owner can pin second -> 201/200 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ postId: pinC.id }) });
    check(r.status === 201 || r.status === 200, `owner can pin third -> 201/200 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ postId: pinD.id }) });
    check(r.status === 409, `fourth pin rejected at cap -> 409 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins`, { headers: auth(B) });
    const pinsList = await r.json().catch(()=>({}));
    check(r.status === 200 && Array.isArray(pinsList.pins) && pinsList.pins.length === 3, `member can list pins (got ${r.status}, count ${(pinsList.pins||[]).length})`);
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins/${encodeURIComponent(pinA.id)}`, { method:"DELETE", headers:{...auth(B)} });
    check(r.status === 403, `non-owner cannot unpin -> 403 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins/${encodeURIComponent(pinA.id)}`, { method:"DELETE", headers:{...auth(A)} });
    check(r.status === 200, `owner can unpin -> 200 (got ${r.status})`);

    // Public board cannot be pinned via room-pins endpoint (no room) and message is not in that room.
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/pins`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ postId: post.id }) });
    check(r.status === 404, `cannot pin a public-board post into a room -> 404 (got ${r.status})`);

    // Reports: member can report, duplicate rejected, cannot report own, outsider cannot report.
    const reportFd = new FormData();
    reportFd.append("text", "report me " + STAMP);
    reportFd.append("room", room.room.id);
    r = await fetch(`${BASE}/api/posts`, { method:"POST", headers: auth(B), body: reportFd });
    const reportPost = await r.json().catch(()=>({}));
    check(r.status === 201 && !!reportPost.id, `report target created (got ${r.status})`);
    if (reportPost.id) {
      r = await fetch(`${BASE}/api/posts/${reportPost.id}/report`, { method:"POST", headers:{...auth(C),"Content-Type":"application/json"}, body: JSON.stringify({ reason:"spam", note:"x" }) });
      check(r.status === 404, `outsider cannot report room post -> 404 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${reportPost.id}/report`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ reason:"spam", note:"" }) });
      check(r.status === 403, `cannot report own message -> 403 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${reportPost.id}/report`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ reason:"spam", note:"looks wrong" }) });
      check(r.status === 201, `report accepted -> 201 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${reportPost.id}/report`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ reason:"spam", note:"again" }) });
      check(r.status === 409, `duplicate report rejected -> 409 (got ${r.status})`);
      r = await fetch(`${BASE}/api/posts/${reportPost.id}/report`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ reason:"bad_reason" }) });
      check(r.status === 400, `invalid report reason -> 400 (got ${r.status})`);
    }

    console.log("\nTyping / Read receipts / Mute / Last seen (Phase 2C)");
    const rid = room.room.id;
    // Non-members get the same 404 as missing rooms; inputs are validated.
    r = await fetch(`${BASE}/api/rooms/${rid}/typing`, { method:"POST", headers: auth(C) });
    check(r.status === 404, `outsider cannot send typing -> 404 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/read`, { method:"POST", headers: auth(C) });
    check(r.status === 404, `outsider cannot mark read -> 404 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/members`, { headers: auth(C) });
    check(r.status === 404, `outsider cannot list members -> 404 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/mute`, { method:"POST", headers:{...auth(C),"Content-Type":"application/json"}, body: JSON.stringify({ duration:"8h" }) });
    check(r.status === 404, `outsider cannot mute -> 404 (got ${r.status})`);

    // Throttle: repeated member typing pings are accepted but only one
    // broadcast within the throttle window (verified in tests/alive.test.js).
    r = await fetch(`${BASE}/api/rooms/${rid}/typing`, { method:"POST", headers: auth(A) });
    check(r.status === 204, `member typing ping -> 204 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/typing`, { method:"POST", headers: auth(A) });
    check(r.status === 204, `throttled typing ping -> 204 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/read`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ upTo: -1 }) });
    check(r.status === 400, `invalid read marker -> 400 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/read`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ upTo: Date.now() }) });
    check(r.status === 204, `member read marker -> 204 (got ${r.status})`);

    r = await fetch(`${BASE}/api/rooms/${rid}/members`, { headers: auth(B) });
    const memBefore = await r.json().catch(() => ({}));
    check(r.status === 200 && memBefore.you === B.id && (memBefore.members || []).length === 2,
      `member can list members (got ${r.status})`);
    const meRow = (memBefore.members || []).find(m => m.userId === B.id);
    const otherRow = (memBefore.members || []).find(m => m.userId === A.id);
    check(meRow && typeof meRow.lastReadAt === "number" && meRow.mutedUntil === null && meRow.muted === false,
      "viewer sees own read state and mute status");
    check(otherRow && otherRow.mutedUntil === null && otherRow.muted === false,
      "viewer does not see another member's mute status");

    // Mute durations and unmute.
    r = await fetch(`${BASE}/api/rooms/${rid}/mute`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ duration:"bogus" }) });
    check(r.status === 400, `invalid mute duration -> 400 (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/mute`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ duration:"8h" }) });
    const muted8h = await r.json().catch(() => ({}));
    check(r.status === 200 && muted8h.muted === true && !!muted8h.mutedUntil && !/^9999-/.test(muted8h.mutedUntil),
      `mute 8h -> 200 with finite mutedUntil (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/mute`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ duration:"always" }) });
    const mutedAlways = await r.json().catch(() => ({}));
    check(r.status === 200 && mutedAlways.muted === true && /^9999-/.test(String(mutedAlways.mutedUntil)),
      `mute always -> 200 with sentinel mutedUntil (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/members`, { headers: auth(B) });
    const memMuted = await r.json().catch(() => ({}));
    check((memMuted.members || []).find(m => m.userId === B.id)?.muted === true
      && (memMuted.members || []).find(m => m.userId === A.id)?.muted === false,
      "mute is visible only to the muted member");
    r = await fetch(`${BASE}/api/rooms/${rid}/mute`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ muted:false }) });
    const unmuted = await r.json().catch(() => ({}));
    check(r.status === 200 && unmuted.muted === false && unmuted.mutedUntil === null,
      `unmute -> 200 with null mutedUntil (got ${r.status})`);

    // Mutual privacy opt-out: A disables receipts and last seen, so neither
    // B's view of A nor A's view of B exposes them.
    r = await fetch(`${BASE}/api/notification-prefs`, { method:"PUT", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ read_receipts:false, last_seen_visible:false }) });
    check(r.status === 200, `A opts out of receipts and last seen (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/members`, { headers: auth(B) });
    const memOptOut = await r.json().catch(() => ({}));
    const aFromB = (memOptOut.members || []).find(m => m.userId === A.id);
    check(aFromB && aFromB.lastReadAt === 0 && aFromB.lastSeen === null,
      "A's receipts and last seen are hidden from B");
    r = await fetch(`${BASE}/api/rooms/${rid}/members`, { headers: auth(A) });
    const memOptOutA = await r.json().catch(() => ({}));
    const bFromA = (memOptOutA.members || []).find(m => m.userId === B.id);
    check(bFromA && bFromA.lastReadAt === 0 && bFromA.lastSeen === null,
      "B's receipts and last seen are hidden from A (mutual opt-out)");
    r = await fetch(`${BASE}/api/notification-prefs`, { method:"PUT", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ read_receipts:true, last_seen_visible:true }) });
    check(r.status === 200, `A restores receipts and last seen (got ${r.status})`);
    r = await fetch(`${BASE}/api/rooms/${rid}/members`, { headers: auth(B) });
    const memRestored = await r.json().catch(() => ({}));
    check((memRestored.members || []).every(m => m.lastSeen === null || ["today","yesterday","earlier"].includes(m.lastSeen)),
      "last seen is coarse when visible");
  }

  console.log("\nCalls and multi-device (Phase 3)");
  const cfgJs = await (await fetch(`${BASE}/config.js`)).text().catch(() => "");
  check(/window\.call_log=true/.test(cfgJs), "config.js exposes window.call_log=true");

  // Fresh UUIDs per run so repeats against a long-lived server aren't stale.
  const call1 = crypto.randomUUID();
  const call2 = crypto.randomUUID();
  r = await fetch(`${BASE}/api/call/notify`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ to: B.id, callId: call1 }) });
  const notify1 = await r.json().catch(() => ({}));
  check(r.status === 200 && notify1.callId === call1, `POST /api/call/notify with callId -> 200 (got ${r.status})`);
  r = await fetch(`${BASE}/api/call/notify`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ to: B.id, callId: call1 }) });
  check(r.status === 200, `repeated notify with same callId is idempotent (got ${r.status})`);
  r = await fetch(`${BASE}/api/call/notify`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ to: B.id, callId: "not-a-uuid" }) });
  check(r.status === 400, `invalid callId -> 400 (got ${r.status})`);

  // Busy: B is already in call1, so B -> C must be rejected.
  r = await fetch(`${BASE}/api/call/notify`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ to: C.id, callId: call2 }) });
  check(r.status === 409, `second simultaneous call -> 409 busy (got ${r.status})`);

  // State lookup + authorization: only caller/callee can read it.
  r = await fetch(`${BASE}/api/calls/${call1}`, { headers: auth(B) });
  const st1 = await r.json().catch(() => ({}));
  check(r.status === 200 && st1.state === "ringing" && st1.remainingMs > 0 && st1.remainingMs <= 30000,
    `callee sees ringing state within 30s (got ${r.status}, ${JSON.stringify(st1.remainingMs)})`);
  r = await fetch(`${BASE}/api/calls/${call1}`, { headers: auth(C) });
  check(r.status === 404, `outsider cannot read call state -> 404 (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/${call1}/event`, { method:"POST", headers:{...auth(C),"Content-Type":"application/json"}, body: JSON.stringify({ outcome:"answered" }) });
  check(r.status === 404, `outsider cannot report call outcome -> 404 (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/${call1}/event`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ outcome:"bogus" }) });
  check(r.status === 400, `invalid call outcome -> 400 (got ${r.status})`);

  // Answer + complete: no missed-call entry.
  r = await fetch(`${BASE}/api/calls/${call1}/event`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ outcome:"answered" }) });
  check(r.status === 200, `callee answers -> 200 (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/${call1}/event`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ outcome:"completed" }) });
  check(r.status === 200, `caller completes -> 200 (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/${call1}/event`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ outcome:"completed" }) });
  check(r.status === 410, `duplicate terminal outcome -> 410 stale (got ${r.status})`);
  r = await fetch(`${BASE}/api/call/notify`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ to: B.id, callId: call1 }) });
  check(r.status === 410, `stale callId cannot start a new call -> 410 (got ${r.status})`);
  await new Promise(res => setTimeout(res, 150)); // allow fire-and-forget DB write
  r = await fetch(`${BASE}/api/calls/events/${call1}`, { headers: auth(A) });
  const evA = await r.json().catch(() => ({}));
  check(r.status === 200 && evA.event && evA.event.reason === "completed" && !!evA.event.answeredAt,
    `caller can read completed event (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/events/${call1}`, { headers: auth(B) });
  check(r.status === 200, `callee can read completed event (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/events/${call1}`, { headers: auth(C) });
  check(r.status === 404, `outsider cannot read call event -> 404 (got ${r.status})`);

  // Missed call: recorded once, shows up in B's header log with unread badge.
  const call3 = crypto.randomUUID();
  r = await fetch(`${BASE}/api/call/notify`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ to: B.id, callId: call3 }) });
  check(r.status === 200, `new call from A to B -> 200 (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/${call3}/event`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ outcome:"missed" }) });
  check(r.status === 200, `callee reports missed -> 200 (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/${call3}/event`, { method:"POST", headers:{...auth(B),"Content-Type":"application/json"}, body: JSON.stringify({ outcome:"missed" }) });
  check(r.status === 410, `duplicate missed report ignored -> 410 (got ${r.status})`);
  await new Promise(res => setTimeout(res, 150));
  r = await fetch(`${BASE}/api/calls/missed`, { headers: auth(B) });
  const missedB = await r.json().catch(() => ({}));
  check(r.status === 200 && missedB.unread === 1 && (missedB.missed || []).length === 1
    && missedB.missed[0].id === call3 && missedB.missed[0].callerName,
    `missed-call log shows one unread entry with caller name (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/missed`, { headers: auth(A) });
  const missedA = await r.json().catch(() => ({}));
  check(r.status === 200 && (missedA.missed || []).length === 0, "caller has no missed-call entry");
  r = await fetch(`${BASE}/api/calls/missed/seen`, { method:"POST", headers: auth(B) });
  check(r.status === 200, `clearing missed badge -> 200 (got ${r.status})`);
  r = await fetch(`${BASE}/api/calls/missed`, { headers: auth(B) });
  const missedAfter = await r.json().catch(() => ({}));
  check(missedAfter.unread === 0, "missed badge clears after seen");

  console.log("\nSearch (Phase 4)");
  const searchTerm = `needle${STAMP}`;
  const searchPublic = await (await fetch(`${BASE}/api/posts`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ text: `public ${searchTerm} here` }) })).json().catch(() => ({}));
  const searchRoom = await (await fetch(`${BASE}/api/posts`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ text: `room ${searchTerm} here`, room: room.room.id }) })).json().catch(() => ({}));
  const searchDeleted = await (await fetch(`${BASE}/api/posts`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ text: `deleted ${searchTerm} here` }) })).json().catch(() => ({}));
  await fetch(`${BASE}/api/posts/${searchDeleted.id}`, { method:"DELETE", headers: auth(A) });
  r = await fetch(`${BASE}/api/search?q=${encodeURIComponent(searchTerm)}`, { headers: auth(A) });
  const sA = await r.json().catch(() => ({}));
  const sAIds = (sA.posts || []).map(p => p.id);
  check(r.status === 200 && sAIds.includes(searchPublic.id) && sAIds.includes(searchRoom.id), "search returns matching public + member-room posts");
  check(!sAIds.includes(searchDeleted.id), "search never returns deleted posts");
  r = await fetch(`${BASE}/api/search?q=${encodeURIComponent(searchTerm)}`, { headers: auth(C) });
  const sC = await r.json().catch(() => ({}));
  const sCIds = (sC.posts || []).map(p => p.id);
  check(sCIds.includes(searchPublic.id) && !sCIds.includes(searchRoom.id), "search excludes other rooms for non-member");
  r = await fetch(`${BASE}/api/search?q=${encodeURIComponent(searchTerm)}&room=${encodeURIComponent(room.room.id)}`, { headers: auth(C) });
  check(r.status === 404, "search room filter rejects non-member -> 404");
  r = await fetch(`${BASE}/api/search?q=${encodeURIComponent(searchTerm)}&room=${encodeURIComponent(room.room.id)}`, { headers: auth(B) });
  const sRoom = await r.json().catch(() => ({}));
  check(r.status === 200 && (sRoom.posts || []).every(p => p.roomId === room.room.id), "room-scoped search returns only that room");
  r = await fetch(`${BASE}/api/search?q=a`, { headers: auth(A) });
  check(r.status === 400, "search min length enforced -> 400");
  const searchHidden = await (await fetch(`${BASE}/api/posts`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ text: `hidden ${searchTerm} here` }) })).json().catch(() => ({}));
  await fetch(`${BASE}/api/posts/${searchHidden.id}/hide`, { method:"POST", headers: auth(B) });
  r = await fetch(`${BASE}/api/search?q=${encodeURIComponent(searchTerm)}`, { headers: auth(B) });
  const sBHidden = await r.json().catch(() => ({}));
  check(!(sBHidden.posts || []).some(p => p.id === searchHidden.id), "search excludes hidden post for hiding user");
  r = await fetch(`${BASE}/api/search?q=${encodeURIComponent(searchTerm)}`, { headers: auth(A) });
  const sAHidden = await r.json().catch(() => ({}));
  check((sAHidden.posts || []).some(p => p.id === searchHidden.id), "hidden post still searchable for other users");

  console.log("\nExport (Phase 4)");
  r = await fetch(`${BASE}/api/rooms/${room.room.id}/export?format=json`, { headers: auth(B) });
  const exJson = await r.json().catch(() => ({}));
  check(r.status === 200 && exJson.room && exJson.room.id === room.room.id, "member can export room JSON");
  check(Array.isArray(exJson.messages) && exJson.messages.some(m => m.id === searchRoom.id), "export includes room messages");
  check(!exJson.messages.some(m => m.id === searchDeleted.id), "export never includes deleted messages");
  check(!exJson.messages.some(m => m.id === searchPublic.id), "export does not include public/other-room messages");
  r = await fetch(`${BASE}/api/rooms/${room.room.id}/export?format=html`, { headers: auth(A) });
  const exHtml = await r.text().catch(() => "");
  check(r.status === 200 && exHtml.includes("Walltap export") && exHtml.includes(searchTerm), "member can export room HTML");
  check(!exHtml.includes(`deleted ${searchTerm}`), "HTML export excludes deleted messages");
  r = await fetch(`${BASE}/api/rooms/${room.room.id}/export?format=json`, { headers: auth(C) });
  check(r.status === 404, "non-member cannot export room -> 404");
  r = await fetch(`${BASE}/api/rooms/${room.room.id}/export?format=csv`, { headers: auth(A) });
  check(r.status === 400, "invalid export format -> 400");

  console.log("\nMedia previews (Phase 4)");
  {
    const sharp = require("sharp");
    const imgBuf = await sharp({ create: { width: 32, height: 24, channels: 3, background: { r: 255, g: 0, b: 0 } } }).png().toBuffer();
    const fd = new FormData();
    fd.append("text", "thumb test " + STAMP);
    fd.append("files", new Blob([imgBuf], { type: "image/png" }), "pic.png");
    r = await fetch(`${BASE}/api/posts`, { method:"POST", headers: auth(A), body: fd });
    const imgPost = await r.json().catch(() => ({}));
    check(r.status === 201 && imgPost.files && imgPost.files[0] && typeof imgPost.files[0].thumbUrl === "string" && imgPost.files[0].thumbUrl.length > 0, "image upload returns thumbnail URL");
    r = await fetch(`${BASE}/api/posts/refresh-files`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ ids:[imgPost.id] }) });
    const refreshed = await r.json().catch(() => ({}));
    check(r.status === 200 && refreshed.files && refreshed.files.some(f => f.thumbUrl && f.thumbUrl.includes("token=")), "refresh-files returns thumbnail URL");
  }

  console.log("\nBots/webhooks (Phase 4)");
  r = await fetch(`${BASE}/api/rooms/${room.room.id}/bots`, { headers: auth(A) });
  if (r.status === 404) {
    check(true, "bots flag off -> endpoints gated (skipping live bot tests)");
  } else {
    const botsList = await r.json().catch(() => ({}));
    check(r.status === 200 && Array.isArray(botsList.bots), "owner can list bots");
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/bots`, { method:"POST", headers:{...auth(C),"Content-Type":"application/json"}, body: JSON.stringify({ name:"evil" }) });
    check(r.status === 404 || r.status === 403, "non-owner/non-member cannot create bot");
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/bots`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ name:"helper" }) });
    const botRes = await r.json().catch(() => ({}));
    check(r.status === 201 && botRes.bot && botRes.secret, "owner can create bot (secret shown once)");
    r = await fetch(`${BASE}/api/bots/${botRes.bot.id}/inbound`, { method:"POST", headers:{ "Content-Type":"application/json", "x-walltap-bot-secret": "wrong" }, body: JSON.stringify({ text:"hi" }) });
    check(r.status === 401, "inbound bot rejects bad secret");
    r = await fetch(`${BASE}/api/bots/${botRes.bot.id}/inbound`, { method:"POST", headers:{ "Content-Type":"application/json", "x-walltap-bot-secret": botRes.secret }, body: JSON.stringify({ text:"bot hello "+STAMP }) });
    const botMsg = await r.json().catch(() => ({}));
    check(r.status === 201 && botMsg.id, "inbound bot can post message");
    // webhook SSRF rejected
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/webhooks`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ url:"https://127.0.0.1/hook" }) });
    check(r.status === 400, "webhook rejects private/loopback URL");
    r = await fetch(`${BASE}/api/rooms/${room.room.id}/webhooks`, { method:"POST", headers:{...auth(C),"Content-Type":"application/json"}, body: JSON.stringify({ url:"https://example.com/hook" }) });
    check(r.status === 404 || r.status === 403, "non-owner cannot create webhook");
  }

  console.log("\nGroup calls (LiveKit)");
  const groupRoomId = room.room && room.room.id;
  r = await fetch(`${BASE}/api/livekit/token`, { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ roomId: groupRoomId }) });
  check(r.status === 401, `POST /api/livekit/token unauth -> 401 (got ${r.status})`);
  r = await fetch(`${BASE}/api/livekit/token`, { method:"POST", headers:{...auth(C),"Content-Type":"application/json"}, body: JSON.stringify({ roomId: groupRoomId }) });
  check(r.status === 404, `non-member cannot mint room call token -> 404 (got ${r.status})`);
  r = await fetch(`${BASE}/api/livekit/token`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ roomId: "not-a-uuid" }) });
  check(r.status === 400, `invalid roomId -> 400 (got ${r.status})`);
  r = await fetch(`${BASE}/api/livekit/token`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ roomId: groupRoomId }) });
  const lk = await r.json().catch(() => ({}));
  check(r.status === 200 && typeof lk.token === "string" && lk.token.length > 20, `member gets group call token -> 200 (got ${r.status})`);
  check(lk.roomName === `walltap-room-${groupRoomId}`, "group call token is scoped to the room");
  check(typeof lk.url === "string" && lk.url.startsWith("wss://"), "group call returns configured LiveKit URL");

  console.log("\nMessage menu (Phase 2A)");
  // reaction replace/remove (one reaction per user per message)
  const r1 = await fetch(`${BASE}/api/posts/${reactPost.id}/reactions`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ emoji: "👍" }) });
  const r1j = await r1.json().catch(()=>({}));
  check(r1.status === 200 && r1j.reacted === true && (r1j.myReactions||[]).length === 1, `first reaction added (got ${r1.status})`);
  const r2 = await fetch(`${BASE}/api/posts/${reactPost.id}/reactions`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ emoji: "❤️" }) });
  const r2j = await r2.json().catch(()=>({}));
  check(r2.status === 200 && r2j.reacted === true && (r2j.myReactions||[]).length === 1 && (r2j.myReactions||[])[0] === "❤️", `different reaction replaces (got ${r2.status} mine=${JSON.stringify(r2j.myReactions)})`);
  const r3 = await fetch(`${BASE}/api/posts/${reactPost.id}/reactions`, { method:"POST", headers:{...auth(A),"Content-Type":"application/json"}, body: JSON.stringify({ emoji: "❤️" }) });
  const r3j = await r3.json().catch(()=>({}));
  check(r3.status === 200 && r3j.reacted === false && (r3j.myReactions||[]).length === 0, `same reaction removes (got ${r3.status})`);

  // star/hide/info isolation + auth
  const s1 = await fetch(`${BASE}/api/posts/${reactPost.id}/star`, { method:"POST", headers: auth(A) });
  const s1j = await s1.json().catch(()=>({}));
  check(s1.status === 200 && s1j.starred === true, `star toggles on (got ${s1.status})`);
  const s2 = await fetch(`${BASE}/api/posts/${reactPost.id}/star`, { method:"POST", headers: auth(A) });
  const s2j = await s2.json().catch(()=>({}));
  check(s2.status === 200 && s2j.starred === false, `star toggles off (got ${s2.status})`);
  const s3 = await fetch(`${BASE}/api/posts/${reactPost.id}/star`, { method:"POST", headers: auth(A) }); // star again for listing
  const s3j = await s3.json().catch(()=>({}));
  check(s3.status === 200 && s3j.starred === true, `star toggles back on (got ${s3.status})`);
  const starredA = await (await fetch(`${BASE}/api/posts/starred`, { headers: auth(A) })).json().catch(()=>[]);
  check(Array.isArray(starredA) && starredA.some(p => p.id === reactPost.id), "starred list contains own star");
  const starredB = await (await fetch(`${BASE}/api/posts/starred`, { headers: auth(B) })).json().catch(()=>[]);
  check(Array.isArray(starredB) && !starredB.some(p => p.id === reactPost.id), "starred list is isolated per user");

  // info before hide (hidden post is not visible to owner via info by design)
  const infoOwn = await fetch(`${BASE}/api/posts/${reactPost.id}/info`, { headers: auth(B) }); // B is author
  check(infoOwn.status === 200, `own info returns 200 (got ${infoOwn.status})`);
  const infoOther = await fetch(`${BASE}/api/posts/${reactPost.id}/info`, { headers: auth(A) });
  check(infoOther.status === 403, `non-author info -> 403 (got ${infoOther.status})`);

  const hide = await fetch(`${BASE}/api/posts/${reactPost.id}/hide`, { method:"POST", headers: auth(B) });
  check(hide.status === 200, `hide-for-me returns 200 (got ${hide.status})`);
  const feedAfterHideB = await (await fetch(`${BASE}/api/posts?limit=200`, { headers: auth(B) })).json().catch(()=>[]);
  check(Array.isArray(feedAfterHideB) && !feedAfterHideB.some(p => p.id === reactPost.id), "hidden post disappears for that user");
  const feedAfterHideA = await (await fetch(`${BASE}/api/posts?limit=200`, { headers: auth(A) })).json().catch(()=>[]);
  check(Array.isArray(feedAfterHideA) && feedAfterHideA.some(p => p.id === reactPost.id), "hidden post still visible to other users");

  // wrong room / non-member for menu endpoints
  const starNoAuth = await fetch(`${BASE}/api/posts/${reactPost.id}/star`, { method:"POST" });
  check(starNoAuth.status === 401, `star unauthenticated -> 401 (got ${starNoAuth.status})`);

  console.log("\nE2EE secret rooms (Phase 5)");
  const secretOn = /window\.secret_rooms=true/.test(cfgJs);
  const devA = "devA-" + STAMP, devB = "devB-" + STAMP;
  const kpA = await E2EE.generateDeviceKeypair();
  const kpB = await E2EE.generateDeviceKeypair();
  const postJson = async (url, u, body) => {
    const resp = await fetch(`${BASE}${url}`, {
      method: "POST", headers: { ...auth(u), "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
    return { resp, body: await resp.json().catch(() => ({})) };
  };

  if (!secretOn) {
    check(/window\.secret_rooms=false/.test(cfgJs), "config.js exposes window.secret_rooms=false by default");
    let p5 = await postJson("/api/e2ee/keys", A, { deviceId: devA, publicJwk: kpA.publicJwk });
    check(p5.resp.status === 404, `e2ee key registration disabled -> 404 (got ${p5.resp.status})`);
    p5 = await postJson("/api/rooms", A, { name: "Secret off", mode: "secret" });
    check(p5.resp.status === 404, `secret room creation disabled -> 404 (got ${p5.resp.status})`);
  } else {
    let p5 = await postJson("/api/e2ee/keys", A, { deviceId: "bad id!", publicJwk: kpA.publicJwk });
    check(p5.resp.status === 400, `invalid device id -> 400 (got ${p5.resp.status})`);
    p5 = await postJson("/api/e2ee/keys", A, { deviceId: devA, publicJwk: { kty: "RSA" } });
    check(p5.resp.status === 400, `invalid public JWK -> 400 (got ${p5.resp.status})`);
    p5 = await postJson("/api/e2ee/keys", A, { deviceId: devA, publicJwk: kpA.publicJwk });
    check(p5.resp.status === 200, `device key registration -> 200 (got ${p5.resp.status})`);
    p5 = await postJson("/api/e2ee/keys", B, { deviceId: devB, publicJwk: kpB.publicJwk });
    check(p5.resp.status === 200, `second device key registration -> 200 (got ${p5.resp.status})`);

    p5 = await postJson("/api/rooms", A, { name: "Secret E2E", mode: "secret" });
    const sRoom = p5.body.room || {};
    check(p5.resp.status === 201 && sRoom.mode === "secret", `create secret room -> 201 secret (got ${p5.resp.status})`);
    check(sRoom.activeKeyId === null && sRoom.rotationNeeded === false, "new secret room has no active key yet");

    // Non-members cannot read key material or post into the secret room.
    for (const ep of [`/api/rooms/${sRoom.id}/member-keys`, `/api/rooms/${sRoom.id}/keys`]) {
      const rr = await fetch(`${BASE}${ep}`, { headers: auth(C) });
      check(rr.status === 404, `non-member GET ${ep.split("/").pop()} -> 404 (got ${rr.status})`);
    }
    p5 = await postJson(`/api/rooms/${sRoom.id}/key-request`, C);
    check(p5.resp.status === 404, `non-member key-request -> 404 (got ${p5.resp.status})`);
    p5 = await postJson(`/api/rooms/${sRoom.id}/keys`, C, { wraps: [] });
    check(p5.resp.status === 404, `non-member key grant -> 404 (got ${p5.resp.status})`);
    p5 = await postJson("/api/posts", C, { room: sRoom.id, ciphertext: "AAAAAAAA", nonce: "AAAAAAAA", key_id: "k_test123" });
    check(p5.resp.status === 404, `non-member encrypted post -> 404 (got ${p5.resp.status})`);

    // Creator activates the first room key with a self-wrap only.
    const roomKey1 = E2EE.roomKeyToB64u(E2EE.createRoomKey());
    const keyId1 = E2EE.newKeyId();
    const wrapA1 = await E2EE.wrapRoomKey(roomKey1, kpA.publicJwk);
    p5 = await postJson(`/api/rooms/${sRoom.id}/keys`, A, {
      activate: true, senderDeviceId: devA,
      wraps: [{ keyId: keyId1, recipientUserId: A.id, recipientDeviceId: devA, ...wrapA1 }]
    });
    check(p5.resp.status === 200 && p5.body.activeKeyId === keyId1, `activate room key -> 200 (got ${p5.resp.status})`);

    const keysA = await (await fetch(`${BASE}/api/rooms/${sRoom.id}/keys?deviceId=${devA}`, { headers: auth(A) })).json();
    check(keysA.activeKeyId === keyId1 && (keysA.wraps || []).length === 1, "active key wrap is visible to owner device");
    check(await E2EE.unwrapRoomKey(keysA.wraps[0], kpA.privateJwk) === roomKey1, "owner device unwraps the real room key");

    // Plaintext is rejected; real ciphertext round-trips through the API.
    p5 = await postJson("/api/posts", A, { room: sRoom.id, text: "plaintext leak" });
    check(p5.resp.status === 400, `plaintext in secret room -> 400 (got ${p5.resp.status})`);
    const secretText = "secret message from e2e";
    const encPostId1 = crypto.randomUUID();
    const aad1 = E2EE.aadForPost({ encVersion: 1, roomId: sRoom.id, keyId: keyId1, id: encPostId1, authorId: A.id });
    const env1 = await E2EE.encryptText(roomKey1, secretText, aad1);
    p5 = await postJson("/api/posts", A, {
      id: encPostId1, room: sRoom.id, text: "", ciphertext: env1.ciphertext, nonce: env1.nonce,
      key_id: keyId1, enc_version: 1
    });
    const secretPost = p5.body;
    check(p5.resp.status === 201 && secretPost.encrypted === true, `encrypted post -> 201 (got ${p5.resp.status})`);
    check(secretPost.text === "" && secretPost.ciphertext === env1.ciphertext, "server stores ciphertext, never plaintext");
    const decrypted = await E2EE.decryptText(roomKey1, secretPost, E2EE.aadForPost({
      encVersion: secretPost.encVersion, roomId: secretPost.roomId,
      keyId: secretPost.keyId, id: secretPost.id, authorId: secretPost.authorId
    }));
    check(decrypted === secretText, "encrypted post decrypts with its AAD-bound room key");

    // Secret rooms disable reactions, edits, forwarding, export and search.
    p5 = await postJson(`/api/posts/${secretPost.id}/reactions`, A, { emoji: "👍" });
    check(p5.resp.status === 409, `reaction on encrypted post -> 409 (got ${p5.resp.status})`);
    // Defense in depth: even a DB-level reaction row is never returned for ciphertext posts.
    const { error: seedErr } = await admin.from("post_reactions").insert({ post_id: secretPost.id, user_id: A.id, emoji: "👍" });
    check(!seedErr, `seed legacy reaction on encrypted post (${seedErr ? seedErr.message : "ok"})`);
    r = await fetch(`${BASE}/api/posts?room=${encodeURIComponent(sRoom.id)}`, { headers: auth(A) });
    const feedA = await r.json().catch(() => []);
    const seenEnc = (Array.isArray(feedA) ? feedA : []).find(p => p.id === secretPost.id);
    check(!!seenEnc && (seenEnc.reactions || []).length === 0 && (seenEnc.myReactions || []).length === 0,
      "encrypted post returns no reactions in feed");
    p5 = await postJson(`/api/posts/${secretPost.id}/edit`, A, { text: "tamper" });
    check(p5.resp.status === 409, `edit on encrypted post -> 409 (got ${p5.resp.status})`);
    p5 = await postJson(`/api/posts/${secretPost.id}/forward`, A, { targets: [null] });
    check(p5.resp.status === 409, `forward encrypted post -> 409 (got ${p5.resp.status})`);
    r = await fetch(`${BASE}/api/rooms/${sRoom.id}/export`, { headers: auth(A) });
    check(r.status === 409, `export secret room -> 409 (got ${r.status})`);
    if (/window\.search_enabled=true/.test(cfgJs)) {
      r = await fetch(`${BASE}/api/search?q=${encodeURIComponent("secret")}`, { headers: auth(A) });
      const sr = await r.json().catch(() => ({}));
      check(r.status === 200 && !(sr.posts || []).some(p => p.id === secretPost.id), "search excludes secret room posts");
    }

    // New member gets a key wrap only after joining, via an existing key holder.
    p5 = await postJson("/api/rooms/join", B, { code: sRoom.inviteCode });
    check(p5.resp.status === 200 && p5.body.room.mode === "secret", `B joins secret room -> 200 (got ${p5.resp.status})`);
    const keysB0 = await (await fetch(`${BASE}/api/rooms/${sRoom.id}/keys?deviceId=${devB}`, { headers: auth(B) })).json();
    check((keysB0.wraps || []).length === 0, "new member has no key wraps before grant");
    p5 = await postJson(`/api/rooms/${sRoom.id}/key-request`, B);
    check(p5.resp.status === 200 && p5.body.activeKeyId === keyId1, `new member key-request -> 200 (got ${p5.resp.status})`);

    const memberKeys = await (await fetch(`${BASE}/api/rooms/${sRoom.id}/member-keys`, { headers: auth(A) })).json();
    check((memberKeys.keys || []).some(k => k.user_id === B.id && k.device_id === devB), "member-keys lists B's registered device");
    const wrapB1 = await E2EE.wrapRoomKey(roomKey1, kpB.publicJwk);
    p5 = await postJson(`/api/rooms/${sRoom.id}/keys`, A, {
      senderDeviceId: devA,
      wraps: [{ keyId: keyId1, recipientUserId: B.id, recipientDeviceId: devB, ...wrapB1 }]
    });
    check(p5.resp.status === 200, `owner grants key wrap to B -> 200 (got ${p5.resp.status})`);
    const keysB1 = await (await fetch(`${BASE}/api/rooms/${sRoom.id}/keys?deviceId=${devB}`, { headers: auth(B) })).json();
    check(await E2EE.unwrapRoomKey(keysB1.wraps[0], kpB.privateJwk) === roomKey1, "B unwraps the granted room key");
    check(await E2EE.decryptText(roomKey1, secretPost, E2EE.aadForPost({
      encVersion: secretPost.encVersion, roomId: secretPost.roomId,
      keyId: secretPost.keyId, id: secretPost.id, authorId: secretPost.authorId
    })) === secretText, "B decrypts the existing secret message");

    // Wrap authorization: non-member recipient and wrong key generation are rejected.
    const wrapC = await E2EE.wrapRoomKey(roomKey1, kpA.publicJwk);
    p5 = await postJson(`/api/rooms/${sRoom.id}/keys`, A, {
      senderDeviceId: devA,
      wraps: [{ keyId: keyId1, recipientUserId: C.id, recipientDeviceId: devA, ...wrapC }]
    });
    check(p5.resp.status === 404, `wrap for non-member -> 404 (got ${p5.resp.status})`);
    p5 = await postJson(`/api/rooms/${sRoom.id}/keys`, A, {
      senderDeviceId: devA,
      wraps: [{ keyId: E2EE.newKeyId(), recipientUserId: A.id, recipientDeviceId: devA, ...wrapA1 }]
    });
    check(p5.resp.status === 400, `wrap for wrong key generation -> 400 (got ${p5.resp.status})`);

    // Only the owner can rotate; kicking B deletes B's wraps and demands rotation.
    p5 = await postJson(`/api/rooms/${sRoom.id}/rotate`, B, { newKeyId: E2EE.newKeyId(), wraps: [] });
    check(p5.resp.status === 403, `non-owner rotate -> 403 (got ${p5.resp.status})`);
    r = await fetch(`${BASE}/api/rooms/${sRoom.id}/kick`, {
      method: "POST", headers: { ...auth(A), "Content-Type": "application/json" },
      body: JSON.stringify({ userId: B.id })
    });
    check(r.status === 204, `owner kicks B -> 204 (got ${r.status})`);
    const { data: wrapsAfterKick } = await admin.from("room_key_wraps").select("recipient_user_id").eq("room_id", sRoom.id);
    check(!(wrapsAfterKick || []).some(w => w.recipient_user_id === B.id), "kicked member's key wraps are deleted");
    const stateAfterKick = await (await fetch(`${BASE}/api/rooms/${sRoom.id}/keys`, { headers: auth(A) })).json();
    check(stateAfterKick.rotationNeeded === true, "kick marks key rotation as needed");

    const roomKey2 = E2EE.roomKeyToB64u(E2EE.createRoomKey());
    const keyId2 = E2EE.newKeyId();
    const wrapA2 = await E2EE.wrapRoomKey(roomKey2, kpA.publicJwk);
    p5 = await postJson(`/api/rooms/${sRoom.id}/rotate`, A, {
      newKeyId: keyId2, senderDeviceId: devA,
      wraps: [{ keyId: keyId2, recipientUserId: A.id, recipientDeviceId: devA, ...wrapA2 }]
    });
    check(p5.resp.status === 200 && p5.body.activeKeyId === keyId2, `owner rotates room key -> 200 (got ${p5.resp.status})`);
    const { data: wrapsAfterRotate } = await admin.from("room_key_wraps").select("key_id").eq("room_id", sRoom.id);
    check((wrapsAfterRotate || []).length === 1 && wrapsAfterRotate[0].key_id === keyId2, "old key generation wraps are deleted on rotation");
    const encPostId2 = crypto.randomUUID();
    const aad2 = E2EE.aadForPost({ encVersion: 1, roomId: sRoom.id, keyId: keyId2, id: encPostId2, authorId: A.id });
    const env2 = await E2EE.encryptText(roomKey2, "after rotation", aad2);
    p5 = await postJson("/api/posts", A, {
      id: encPostId2, room: sRoom.id, text: "", ciphertext: env2.ciphertext, nonce: env2.nonce,
      key_id: keyId2, enc_version: 1
    });
    check(p5.resp.status === 201, `post with rotated key -> 201 (got ${p5.resp.status})`);
    let oldKeyRejected = false;
    try {
      await E2EE.decryptText(roomKey1, p5.body, E2EE.aadForPost({
        encVersion: 1, roomId: sRoom.id, keyId: keyId2, id: p5.body.id, authorId: A.id
      }));
    } catch (_) { oldKeyRejected = true; }
    check(oldKeyRejected, "old room key cannot decrypt post sent after rotation");

    // Re-joining B must not receive any wrap for the rotated key.
    p5 = await postJson("/api/rooms/join", B, { code: sRoom.inviteCode });
    check(p5.resp.status === 200, `kicked B can rejoin -> 200 (got ${p5.resp.status})`);
    const keysB2 = await (await fetch(`${BASE}/api/rooms/${sRoom.id}/keys?deviceId=${devB}`, { headers: auth(B) })).json();
    check(!(keysB2.wraps || []).some(w => w.key_id === keyId2), "rejoined B has no wrap for the rotated key");

    r = await fetch(`${BASE}/api/rooms/${sRoom.id}`, { method: "DELETE", headers: auth(A) });
    check(r.status === 200 || r.status === 204, `delete secret room -> ${r.status}`);
    const { data: wrapsAfterDelete } = await admin.from("room_key_wraps").select("id").eq("room_id", sRoom.id);
    check((wrapsAfterDelete || []).length === 0, "deleting secret room removes its key wraps");
  }

  console.log("\nCleanup");
  const removed = await cleanup();
  const { data: left } = await admin.from("posts").select("id").in("author_id", TESTERS);
  check((left || []).length === 0, "all test posts removed from the database");
  console.log(`  (removed ${removed} posts, ${TESTERS.length} test users)`);

  console.log(`\n${fail ? fail + " FAILED" : "all passed"} — ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (e) => {
  console.log("\nharness error: " + e.message);
  // Never leave test data behind: a crash mid-run used to orphan posts, files
  // and events that the next run then had to work around.
  await cleanup().catch(() => {});
  for (const id of TESTERS) await admin.auth.admin.deleteUser(id).catch(() => {});
  console.log("cleaned up after crash\n");
  process.exit(1);
});
