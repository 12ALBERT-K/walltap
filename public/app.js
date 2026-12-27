(function () {
// ============================================================
//  app.js  —  Walltap frontend logic
//  No frameworks, no build step. Plain ES2020 JavaScript.
//  Auth + data are backed by Supabase (see server.js).
// ============================================================

// ── Supabase client ───────────────────────────────────────────
const SUPABASE_URL      = window.SUPABASE_URL || "";
const SUPABASE_ANON_KEY = window.SUPABASE_ANON_KEY || "";

// Capture the recovery flag before the Supabase client consumes the URL hash.
const _hash   = new URLSearchParams((location.hash || "").replace(/^#/, ""));
const _query  = new URLSearchParams(location.search);
const isRecoveryLink = _hash.get("type") === "recovery" || _query.get("recovery") === "1";

const supabase = (window.supabase && SUPABASE_URL && SUPABASE_ANON_KEY)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

// ── DOM references ────────────────────────────────────────────
const feed        = document.getElementById("feed");
const feedEmpty   = document.getElementById("feed-empty");
const feedMore    = document.getElementById("feed-more");
const loadOlderBtn = document.getElementById("load-older-btn");
const input       = document.getElementById("post-input");
const postBtn     = document.getElementById("post-btn");
const micBtn      = document.getElementById("mic-btn");
const toast       = document.getElementById("toast");
const fileInput   = document.getElementById("file-input");
const fileLabel   = document.getElementById("file-label");
const replyBar = document.getElementById("reply-bar");
const replyBarText = document.getElementById("reply-bar-text");
const replyBarCancel = document.getElementById("reply-bar-cancel");
const outboxStatus = document.getElementById("outbox-status");
const msgMenu = document.getElementById("msg-menu");
const msgMenuReactions = document.getElementById("msg-menu-reactions");
const msgMenuItems = document.getElementById("msg-menu-items");
const msgSelectBar = document.getElementById("msg-select-bar");
const msgSelectCount = document.getElementById("msg-select-count");
const msgSelectStar = document.getElementById("msg-select-star");
const msgSelectCopy = document.getElementById("msg-select-copy");
const msgSelectDelete = document.getElementById("msg-select-delete");
const msgSelectCancel = document.getElementById("msg-select-cancel");
const starredBtn = document.getElementById("starred-btn");
const starredOverlay = document.getElementById("starred-overlay");
const starredClose = document.getElementById("starred-close");
const starredList = document.getElementById("starred-list");
const netBanner = document.getElementById("net-banner");
const netBannerText = document.getElementById("net-banner-text");
const netBannerRetry = document.getElementById("net-banner-retry");
const typingStatus = document.getElementById("typing-status");
const authOverlay = document.getElementById("auth-overlay");
const authSubtitle = document.getElementById("auth-subtitle");
const authEmail   = document.getElementById("auth-email");
const authPass    = document.getElementById("auth-password");
const authBtn     = document.getElementById("auth-btn");
const authError   = document.getElementById("auth-error");
const authToggle  = document.getElementById("auth-toggle");
const authForgot  = document.getElementById("auth-forgot");
const resetPanel       = document.getElementById("reset-panel");
const resetNote        = document.getElementById("reset-note");
const resetRequestGroup = document.getElementById("reset-request-group");
const resetEmail       = document.getElementById("reset-email");
const resetRequestBtn  = document.getElementById("reset-request-btn");
const recoveryPanel    = document.getElementById("recovery-panel");
const recoveryNewPass  = document.getElementById("recovery-new-pass");
const recoveryConfirmPass = document.getElementById("recovery-confirm-pass");
const recoveryConfirmBtn  = document.getElementById("recovery-confirm-btn");
const resetUseCode     = document.getElementById("reset-use-code");
const recoveryCodePanel = document.getElementById("recovery-code-panel");
const recoveryUsername = document.getElementById("recovery-username");
const recoveryCodeInput = document.getElementById("recovery-code-input");
const recoveryCodeNewPass = document.getElementById("recovery-code-new-pass");
const recoveryCodeConfirmPass = document.getElementById("recovery-code-confirm-pass");
const recoveryCodeBtn  = document.getElementById("recovery-code-btn");
const recoveryGenPass  = document.getElementById("recovery-gen-pass");
const recoveryGenerateBtn = document.getElementById("recovery-generate-btn");
const recoveryCodesMsg = document.getElementById("recovery-codes-msg");
const recoveryCodesOut = document.getElementById("recovery-codes-out");
const resetError       = document.getElementById("reset-error");
const resetBack        = document.getElementById("reset-back");
const logoutBtn   = document.getElementById("logout-btn");
const headerUser  = document.getElementById("header-user");
const attachPrev  = document.getElementById("attach-preview");
const dropOverlay = document.getElementById("drop-overlay");
const recStatus   = document.getElementById("rec-status");
const recTime     = document.getElementById("rec-time");
const recWaveform = document.getElementById("rec-waveform");
const recCancelBtn = document.getElementById("rec-cancel-btn");
const voicePreview = document.getElementById("voice-preview");
const voicePreviewAudio = document.getElementById("voice-preview-audio");
const voicePreviewDuration = document.getElementById("voice-preview-duration");
const voiceSend = document.getElementById("voice-send");
const voiceDiscard = document.getElementById("voice-discard");

const notifyBtn        = document.getElementById("notify-btn");
const notifyBadge      = document.getElementById("notify-badge");
const notifyModal      = document.getElementById("notify-modal");
const notifyClose      = document.getElementById("notify-close");
const notifySave       = document.getElementById("notify-save");
const notifyEnablePush = document.getElementById("notify-enable-push");
const notifyModalMsg   = document.getElementById("notify-modal-msg");
const prefMessages     = document.getElementById("pref-messages");
const prefMentions     = document.getElementById("pref-mentions");
const prefCalls        = document.getElementById("pref-calls");
const prefDigest       = document.getElementById("pref-digest");
const prefReadReceipts = document.getElementById("pref-read-receipts");
const prefLastSeen    = document.getElementById("pref-last-seen");
const prefQuietStart   = document.getElementById("pref-quiet-start");
const prefQuietEnd     = document.getElementById("pref-quiet-end");
const notifyOptin      = document.getElementById("notify-optin");
const notifyOptinEnable= document.getElementById("notify-optin-enable");
const notifyOptinLater = document.getElementById("notify-optin-later");
const installPromptEl  = document.getElementById("install-prompt");
const installPromptBtn = document.getElementById("install-prompt-btn");
const installPromptLater = document.getElementById("install-prompt-later");
const installPromptText = document.getElementById("install-prompt-text");

const boardSubtitle = document.getElementById("board-subtitle");
const roomsScroll = document.getElementById("rooms-scroll");
const roomsAddBtn = document.getElementById("rooms-add-btn");
const roomInfoBtn = document.getElementById("room-info-btn");
const roomsOverlay = document.getElementById("rooms-overlay");
const roomNameInput = document.getElementById("room-name-input");
const roomCreateBtn = document.getElementById("room-create-btn");
const roomCodeInput = document.getElementById("room-code-input");
const roomJoinBtn = document.getElementById("room-join-btn");
const roomsError = document.getElementById("rooms-error");
const roomsClose = document.getElementById("rooms-close");
const roomInfoOverlay = document.getElementById("roominfo-overlay");
const roomInfoTitle = document.getElementById("roominfo-title");
const roomInfoCode = document.getElementById("roominfo-code");
const roomInfoCopy = document.getElementById("roominfo-copy");
const roomInfoMembers = document.getElementById("roominfo-members");
const roomInfoRotate = document.getElementById("roominfo-rotate");
const roomInfoLeave = document.getElementById("roominfo-leave");
const roomInfoDelete = document.getElementById("roominfo-delete");
const roomInfoExport = document.getElementById("roominfo-export");
const roomInfoError = document.getElementById("roominfo-error");
const roomInfoClose = document.getElementById("roominfo-close");
const roomInfoMute = document.getElementById("roominfo-mute");
const roomInfoGroupCall = document.getElementById("roominfo-group-call");
const groupCallOverlay = document.getElementById("group-call-overlay");
const groupCallTitle = document.getElementById("group-call-title");
const groupCallStatus = document.getElementById("group-call-status");
const groupCallGrid = document.getElementById("group-call-grid");
const groupCallClose = document.getElementById("group-call-close");
const groupCallMute = document.getElementById("group-call-mute");
const groupCallVideo = document.getElementById("group-call-video");
const groupCallLeave = document.getElementById("group-call-leave");
const forwardOverlay = document.getElementById("forward-overlay");
const forwardList = document.getElementById("forward-list");
const forwardWarn = document.getElementById("forward-warn");
const forwardSend = document.getElementById("forward-send");
const forwardClose = document.getElementById("forward-close");
const reportOverlay = document.getElementById("report-overlay");
const reportReason = document.getElementById("report-reason");
const reportNote = document.getElementById("report-note");
const reportSend = document.getElementById("report-send");
const reportClose = document.getElementById("report-close");
const reportError = document.getElementById("report-error");
const pinBanner = document.getElementById("pin-banner");
const pinBannerText = document.getElementById("pin-banner-text");
const pinBannerBtn = document.getElementById("pin-banner-btn");

const onlineBar       = document.getElementById("online-bar");
const onlineList      = document.getElementById("online-list");
const incomingCall    = document.getElementById("incoming-call");
const incomingName    = document.getElementById("incoming-name");
const incomingAvatar  = document.getElementById("incoming-avatar");
const acceptCallBtn   = document.getElementById("call-accept-btn");
const declineCallBtn  = document.getElementById("call-decline-btn");
const activeCall      = document.getElementById("active-call");
const callFallback    = document.getElementById("call-fallback");
const callLocalVideo  = document.getElementById("call-local-video");
const callRemoteVideo = document.getElementById("call-remote-video");
const callPeerNameEl  = document.getElementById("call-peer-name");
const callStateEl     = document.getElementById("call-state");
const searchBtn       = document.getElementById("search-btn");
const searchOverlay    = document.getElementById("search-overlay");
const searchInput      = document.getElementById("search-input");
const searchRun        = document.getElementById("search-run");
const searchClose      = document.getElementById("search-close");
const searchStatus     = document.getElementById("search-status");
const searchResults    = document.getElementById("search-results");
const callLogBtn      = document.getElementById("call-log-btn");
const callLogBadge    = document.getElementById("call-log-badge");
const callLogOverlay  = document.getElementById("call-log-overlay");
const callLogList     = document.getElementById("call-log-list");
const callLogClose    = document.getElementById("call-log-close");
const muteBtn         = document.getElementById("call-mute-btn");
const camBtn          = document.getElementById("call-cam-btn");
const hangupBtn       = document.getElementById("call-hangup-btn");

let toastTimer  = null;
let currentUser = null;      // display name
let currentUserId = null;    // Supabase auth user id
let accessToken = null;      // current Supabase access token
let isLogin     = true;
let realtime    = null;
let realtimeWasDisconnected = false;
let attachments = [];

// Notifications state
let unreadCount = 0;
let notifPrefs = { messages:true, mentions:true, calls:true, digest:true, quiet_start:null, quiet_end:null, read_receipts:true, last_seen_visible:true, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" };
let pushSubscription = null;
let deferredInstallPrompt = null;
let firstPostSentThisSession = false;

// Rooms state
let currentRoomId = null; // null = public board
let myRooms = [];
let publicUnread = 0;
let feedEpoch = 0;
let roomInfoOpen = false;
let lastReadPing = 0;
let roomReadState = {}; // roomId -> { userId: lastReadAtMs }
let roomMembersState = {}; // roomId -> [{userId,name,lastSeen,...}]
function isRoomMuted(roomId){
  const r = roomById(roomId); if(!r) return false;
  if(!r.mutedUntil) return false;
  const t = Date.parse(r.mutedUntil); return !Number.isFinite(t) || t > Date.now();
}
let typingTimers = {};  // roomId -> { userId: timeoutId }
let lastTypingSent = 0;

let recorder    = null;
let recStream   = null;
let recAudioCtx = null;
let recAnalyser = null;
let recWaveTimer = null;
let recChunks   = [];
let recMime     = "";
let recTimer    = null;
let recSeconds  = 0;
let recPointerStart = 0;
let recHoldStarted = false;
let recSuppressClick = false;
let recCancelled = false;
let pendingVoiceBlob = null;
let pendingVoiceFile = null;
const localIds  = new Set();
let replyToPost = null;
let outboxFlushing = false;
const REACTION_EMOJIS = ["👍","❤️","😂","😮","😢","🔥"];
let pinnedPosts = []; // [{id,text,author,...}] for current room
let forwardTargetPost = null;
let reportTargetPost = null;

// ── Calls state (Phase 3) ────────────────────────────────────
// Default ICE servers; replaced with the server's list (which may include
// TURN) before the first call. See loadIceServers().
let CALL_ICE          = [{ urls: "stun:stun.l.google.com:19302" }];
let iceLoaded         = false;
const CALL_TIMEOUT    = 30000;
const CALL_ID_RE      = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let callState         = "idle";   // idle | outgoing | incoming | connecting | active
let callId            = null;     // server-authoritative 1:1 call UUID
let pendingCallId     = null;     // callId from a tapped call push
let callPeerId        = null;
let callPeerName      = null;
let callChannel       = null;
let lastPresenceState = {};       // previous realtime presence state (for last-device detection)
let deviceId          = null;     // unique per tab/device for presence tracking
let missedCalls       = [];
let pc                = null;
let localStream       = null;
let remoteStream      = null;
let pendingIce        = [];
let ringTimer         = null;
let ringPulseTimer    = null;   // ringtone pulse; kept separate from ringTimer so
                                // the interval is always clearable (they shared one
                                // handle, which leaked an uncleared interval)
let ringCtx           = null;
let ringGain          = null;
let ringOsc           = null;
let callTimer         = null;
let callTimerStart    = null;
let callSeconds       = 0;
let micEnabled        = true;
let camEnabled        = true;


// ============================================================
//  showToast(message)
// ============================================================
function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}


// ============================================================
//  formatTime(timestamp)
// ============================================================
function formatTime(ts) {
  if (!ts) return "";
  const d   = new Date(Number(ts));
  const now = new Date();
  const isToday =
    d.getDate()     === now.getDate()  &&
    d.getMonth()    === now.getMonth() &&
    d.getFullYear() === now.getFullYear();

  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (isToday) return `Today at ${time}`;
  const month = d.toLocaleString("default", { month: "short" });
  return `${month} ${d.getDate()} at ${time}`;
}


// ============================================================
//  syncEmptyState()
// ============================================================
function syncEmptyState() {
  const hasPosts = feed.querySelector(".post") !== null;
  feedEmpty.style.display = hasPosts ? "none" : "block";
}

async function parseJsonSafe(response) {
  try {
    return await response.json();
  } catch (_) {
    const text = await response.text();
    return { error: text || `Server error ${response.status}` };
  }
}

// ============================================================
//  apiFetch(url, options)
//  Adds the Supabase access token to every API request.
// ============================================================
async function apiFetch(url, options = {}) {
  const opts = { ...options, headers: { ...(options.headers || {}) } };
  if (accessToken) opts.headers.Authorization = `Bearer ${accessToken}`;
  return fetch(url, opts);
}

// Sign-in fallback for accounts created before the username system (they live
// under a real email, so <username>@walltap.local misses them). The server
// verifies the password and returns session tokens only — the account's email
// never reaches the browser. Returns null on any failure.
async function legacyLogin(username, password) {
  try {
    const res = await fetch("/api/legacy-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) return null;
    const data = await parseJsonSafe(res);
    return data && data.access_token && data.refresh_token
      ? { access_token: data.access_token, refresh_token: data.refresh_token }
      : null;
  } catch (_) {
    return null;
  }
}

// Fire-and-forget analytics row (used by the admin dashboard). Never blocks the
// caller, but never fails silently either: supabase-js resolves with { error }
// rather than rejecting, so the result has to be inspected explicitly.
function logEvent(event_type, metadata = {}) {
  if (!supabase || !currentUserId) return;
  supabase
    .from("events")
    .insert({ event_type, user_id: currentUserId, metadata })
    .then(({ error }) => {
      if (error) console.warn(`logEvent(${event_type}) failed:`, error.message);
    })
    .catch((err) => console.warn(`logEvent(${event_type}) threw:`, err.message));
}


// ============================================================
//  Attachment URL recovery
//  Storage signed URLs expire (default 7 days). A post older than the TTL
//  renders with dead attachments and, without this, stays broken forever.
//  A failed load/click asks the server to re-sign that post's files and swaps
//  the fresh URLs in. Each file is only retried once so a genuinely missing
//  object cannot loop.
// ============================================================
const attachmentWatchers = new Map();   // "postId:filename" -> [elements]
const refreshAttempts    = new Set();   // keys already refreshed once

function watchAttachment(el, postId, file, attr) {
  const key = `${postId}:${file.filename}`;
  if (!attachmentWatchers.has(key)) attachmentWatchers.set(key, []);
  attachmentWatchers.get(key).push({ el, attr, useThumb: !!(el.tagName === "IMG" && file.thumbUrl) });

  const recover = async (event) => {
    if (refreshAttempts.has(key)) return;
    const urls = await refreshAttachmentUrls([postId]);
    const fresh = urls.get(file.filename);
    if (!fresh) return;   // file row is gone, or the object is really missing
    refreshAttempts.add(key);
    const targets = attachmentWatchers.get(key) || [];
    targets.forEach(({ el: node, attr: a, useThumb }) => {
      const next = (useThumb && fresh.thumbUrl) ? fresh.thumbUrl : fresh.url;
      if (next) node.setAttribute(a, next);
      if (a === "src" && typeof node.load === "function") node.load();
    });
    if (event && event.type === "click") {
      event.preventDefault();
      window.open(fresh.url || fresh, "_blank", "noopener");
    }
  };

  if (attr === "href") {
    el.addEventListener("click", event => {
      if (refreshAttempts.has(key)) return;   // already fresh: let it through
      event.preventDefault();
      recover(event);
    });
  } else {
    el.addEventListener("error", () => { recover(); });
  }
}

async function refreshAttachmentUrls(postIds) {
  const out = new Map();
  if (!postIds.length) return out;
  try {
    const res = await apiFetch("/api/posts/refresh-files", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: postIds }),
    });
    if (!res.ok) return out;
    const data = await parseJsonSafe(res);
    (data.files || []).forEach(f => {
      if (f.url) out.set(f.filename, { url: f.url, thumbUrl: f.thumbUrl || "" });
    });
  } catch (err) {
    console.error("refresh-files failed:", err);
  }
  return out;
}


// ============================================================
//  createPostElement(post)
//  Builds a complete <section class="post"> DOM node.
// ============================================================
function renderReactions(post) {
  const wrap = document.createElement("div");
  wrap.className = "reactions";
  (post.reactions || []).forEach(r => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "reaction-chip" + ((post.myReactions || []).includes(r.emoji) ? " mine" : "");
    b.textContent = `${r.emoji} ${r.count}`;
    b.title = "React";
    b.addEventListener("click", () => toggleReaction(post.id, r.emoji));
    wrap.appendChild(b);
  });
  return wrap;
}

function renderReplyQuote(post) {
  if (!post.replyTo) return null;
  const q = document.createElement("div");
  q.className = "reply-quote";
  const who = document.createElement("strong");
  who.textContent = post.replyTo.author || "message";
  const txt = document.createElement("div");
  txt.textContent = post.replyTo.text || "(attachment)";
  q.appendChild(who); q.appendChild(txt);
  q.addEventListener("click", () => {
    const target = feed.querySelector(`[data-id="${CSS.escape(post.replyTo.id)}"]`);
    if (target) target.scrollIntoView({ block: "center", behavior: "smooth" });
  });
  return q;
}

function createPostElement(post) {
  const section = document.createElement("section");
  section.classList.add("post");
  section.dataset.id = post.id;
  section.dataset.author = post.author;
  section.dataset.ts = post.timestamp;
  section.dataset.authorId = post.authorId || "";
  const isOwn = currentUserId && post.authorId === currentUserId;
  if (isOwn) section.classList.add("own");

  const authorEl = document.createElement("span");
  authorEl.classList.add("post-author");
  authorEl.textContent = post.author;
  section.appendChild(authorEl);

  const bubble = document.createElement("div");
  bubble.classList.add("bubble");

  const quote = renderReplyQuote(post);
  if (quote) bubble.appendChild(quote);

  if (post.forwarded) {
    const fwd = document.createElement("span");
    fwd.className = "forwarded-label";
    fwd.textContent = "Forwarded";
    bubble.appendChild(fwd);
  }
  if (post.text) {
    const textEl = document.createElement("p");
    textEl.classList.add("post-text");
    textEl.innerHTML = renderPostText(post.text);
    bubble.appendChild(textEl);
  }

  if (post.files && post.files.length) {
    post.files.forEach(file => {
      const url  = file.url || ("/uploads/" + file.filename);
      const mime = file.mimetype || "";
      if (mime.startsWith("image/")) {
        const a = document.createElement("a");
        a.href = url; a.target = "_blank"; a.rel = "noopener";
        const img = document.createElement("img");
        img.classList.add("post-image");
        img.loading = "lazy";
        img.src = (file.thumbUrl || url);
        img.alt = file.original;
        a.appendChild(img);
        bubble.appendChild(a);
        watchAttachment(img, post.id, file, "src");
        watchAttachment(a, post.id, file, "href");
      } else if (mime.startsWith("audio/")) {
        const audio = document.createElement("audio");
        audio.classList.add("post-audio");
        audio.controls = true;
        audio.src = url;
        watchAttachment(audio, post.id, file, "src");
        if (VOICE_NOTES_ON) {
          const row = document.createElement("div");
          row.className = "post-audio-row";
          const speeds = [1, 1.5, 2];
          let speedIdx = 0;
          const speedBtn = document.createElement("button");
          speedBtn.type = "button";
          speedBtn.className = "audio-speed-btn";
          speedBtn.textContent = "1x";
          speedBtn.setAttribute("aria-label", "Playback speed 1x");
          speedBtn.addEventListener("click", () => {
            speedIdx = (speedIdx + 1) % speeds.length;
            const rate = speeds[speedIdx];
            audio.playbackRate = rate;
            speedBtn.textContent = `${rate}x`;
            speedBtn.setAttribute("aria-label", `Playback speed ${rate}x`);
          });
          row.appendChild(audio);
          row.appendChild(speedBtn);
          bubble.appendChild(row);
        } else {
          bubble.appendChild(audio);
        }
      } else if (mime.startsWith("video/")) {
        const video = document.createElement("video");
        video.classList.add("post-video");
        video.controls = true;
        video.src = url;
        bubble.appendChild(video);
        watchAttachment(video, post.id, file, "src");
      } else {
        const a = document.createElement("a");
        a.classList.add("post-file");
        a.href = url; a.target = "_blank"; a.rel = "noopener";
        const icon = document.createElement("span");
        icon.classList.add("post-file-icon");
        icon.textContent = "📎";
        const nameEl = document.createElement("span");
        nameEl.textContent = file.original;
        a.appendChild(icon);
        a.appendChild(nameEl);
        bubble.appendChild(a);
        watchAttachment(a, post.id, file, "href");
      }
    });
  }

  const reactions = renderReactions(post);
  if ((post.reactions || []).length) bubble.appendChild(reactions);

  if (!post.encrypted) {
    const picker = document.createElement("div");
    picker.className = "reaction-picker";
    REACTION_EMOJIS.forEach(emoji => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "reaction-pick"; b.textContent = emoji; b.title = `React ${emoji}`;
      b.addEventListener("click", () => toggleReaction(post.id, emoji));
      picker.appendChild(b);
    });
    bubble.appendChild(picker);
  }

  const meta = document.createElement("div");
  meta.classList.add("post-meta");

  const actions = document.createElement("div");
  actions.className = "post-actions";
  const replyBtn = document.createElement("button");
  replyBtn.type = "button"; replyBtn.className = "post-action"; replyBtn.textContent = "Reply";
  replyBtn.addEventListener("click", () => setReplyTo(post));
  actions.appendChild(replyBtn);
  if (isOwn && !post.encrypted && Date.now() - Number(post.timestamp) <= 10 * 60 * 1000 && post.text) {
    const editBtn = document.createElement("button");
    editBtn.type = "button"; editBtn.className = "post-action"; editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => startEditPost(post, section));
    actions.appendChild(editBtn);
  }
  meta.appendChild(actions);

  const timeEl = document.createElement("span");
  timeEl.textContent = formatTime(post.timestamp);
  meta.appendChild(timeEl);
  if (post.editedAt) {
    const ed = document.createElement("span"); ed.className = "edited-mark"; ed.textContent = "edited"; meta.appendChild(ed);
  }

  const ticks = document.createElement("span");
  ticks.classList.add("post-ticks");
  if (isOwn) ticks.textContent = "\u2713";
  meta.appendChild(ticks);

  if (isOwn) {
    const deleteBtn = document.createElement("button");
    deleteBtn.classList.add("post-delete");
    deleteBtn.title = "Erase this post";
    deleteBtn.textContent = "\u2715";
    deleteBtn.setAttribute("aria-label", "Delete post");
    deleteBtn.addEventListener("click", () => {
      localIds.add(post.id);
      deletePost(post.id, section);
    });
    meta.appendChild(deleteBtn);
  }
  bubble.appendChild(meta);
  section.appendChild(bubble);
  wireMessageMenu(section, post);
  return section;
}


// ============================================================
//  Date separators + grouping
// ============================================================
function dateKey(ts) {
  const d = new Date(Number(ts));
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dateLabel(ts) {
  const d = new Date(Number(ts));
  const today = new Date();
  const yest  = new Date();
  yest.setDate(today.getDate() - 1);
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth()    === b.getMonth()    &&
    a.getDate()     === b.getDate();
  if (sameDay(d, today)) return "Today";
  if (sameDay(d, yest))  return "Yesterday";
  return d.toLocaleDateString("default", { weekday: "long", month: "long", day: "numeric" });
}

function maybeAddDateChip(ts) {
  const posts = feed.querySelectorAll(".post");
  const prev  = posts[posts.length - 1];
  if (!prev) return;
  if (dateKey(Number(prev.dataset.ts)) === dateKey(ts)) return;
  const chip = document.createElement("div");
  chip.classList.add("date-chip");
  chip.textContent = dateLabel(ts);
  feed.appendChild(chip);
}

function maybeGroup(section) {
  const posts = feed.querySelectorAll(".post");
  const prev  = posts[posts.length - 1];
  if (prev && prev.dataset.author === section.dataset.author) {
    section.classList.add("grouped");
  }
}

function scrollToBottom(smooth) {
  feed.scrollIntoView({ block: "end", behavior: smooth ? "smooth" : "auto" });
}

function appendPost(section, scroll = true) {
  maybeAddDateChip(Number(section.dataset.ts));
  maybeGroup(section);
  feed.appendChild(section);
  syncEmptyState();
  if (scroll) scrollToBottom(true);
}

// ============================================================
//  rebuildDecorations()
//  Recomputes date separators and same-author grouping for the whole
//  feed. Prepending an older page changes what the *first* post groups
//  with and where the earliest separator belongs, which incremental
//  chip/grouping helpers get wrong; recomputing is cheap at these sizes.
// ============================================================
function rebuildDecorations() {
  const sections = [...feed.querySelectorAll("section.post")];
  feed.querySelectorAll(".date-chip").forEach(chip => chip.remove());

  let prevTs = null;
  let prevAuthor = null;
  for (const section of sections) {
    const ts = Number(section.dataset.ts);
    if (prevTs === null || dateKey(ts) !== dateKey(prevTs)) {
      const chip = document.createElement("div");
      chip.classList.add("date-chip");
      chip.textContent = dateLabel(ts);
      feed.insertBefore(chip, section);
    }
    if (prevAuthor !== null && prevAuthor === section.dataset.author) {
      section.classList.add("grouped");
    } else {
      section.classList.remove("grouped");
    }
    prevTs = ts;
    prevAuthor = section.dataset.author;
  }
}


// ============================================================
//  Feed paging
//  GET /api/posts returns one page, newest page first by default.
//  PAGE_SIZE matches the server default so "the page came back full"
//  reliably means older posts exist.
// ============================================================
const PAGE_SIZE = 50;
let hasOlderPosts = false;
let loadingOlder  = false;
const OUTBOX_ON = window.OUTBOX_ENABLED !== false;
const MESSAGE_MENU_ON = window.message_menu !== undefined
  ? !/^(0|false|off|no)$/i.test(String(window.message_menu).trim())
  : window.MESSAGE_MENU_ENABLED !== false;
const FORWARD_ON = window.forward !== false;
const PINS_ON = window.pins !== false;
const REPORTS_ON = window.reports !== false;
const TYPING_ON = window.typing !== false;
const RECEIPTS_ON = window.receipts !== false;
const VOICE_NOTES_ON = window.voice_notes !== false;
const CALL_LOG_ON = window.call_log !== false;
const GROUP_CALLS_ON = window.group_calls === true;
const LIVEKIT_URL = typeof window.livekit_url === "string" ? window.livekit_url : "";
const SEARCH_ON = window.search !== false;
const EXPORT_ON = window.export_transcript !== false;
const SECRET_ROOMS_ON = window.secret_rooms === true;
const e2eeRoomKeys = new Map(); // roomId -> { keyId, key }
const MENU_REACTIONS = ["👍","❤️","😂","😮","😢","🔥"];
const MENU_MORE_REACTIONS = ["👍","👎","❤️","🧡","💛","💚","💙","💜","😂","😍","😮","😢","😡","🔥","🎉","👏","🙏","💯","✨","🚀","😭","🥳","🤔","👀"];
let menuState = { post: null, section: null, trigger: null, anchorRect: null };
let suppressMenuClick = false;
let selectMode = false;
const selectedPostIds = new Set();
const FEED_CACHE_MAX = 50;
let lastSyncAt = 0;
let syncingFeed = false;

function syncOlderControl() {
  if (feedMore) feedMore.hidden = !hasOlderPosts;
}

function feedCacheKey(roomId) { return currentUserId ? `walltap:feed:${currentUserId}:${roomId || "public"}` : ""; }
// Never persist decrypted secret-room plaintext in localStorage.
function cacheablePost(post) { return post && post.encrypted ? { ...post, text: "" } : post; }
function cacheFeedPage(roomId, posts) {
  if (!currentUserId || !Array.isArray(posts)) return;
  const clean = posts.slice(0, FEED_CACHE_MAX).map(cacheablePost);
  try { localStorage.setItem(feedCacheKey(roomId), JSON.stringify({ at: Date.now(), posts: clean })); } catch (_) {}
}
function mergeIntoFeedCache(roomId, fresh, tombstones) {
  const cached = cachedFeedPage(roomId);
  if (!cached) return;
  const byId = new Map(cached.posts.filter(p => p && p.id).map(p => [p.id, p]));
  (tombstones || []).forEach(t => { if (t && t.id) byId.delete(t.id); });
  (fresh || []).forEach(p => { if (p && p.id) byId.set(p.id, cacheablePost(p)); });
  const posts = [...byId.values()]
    .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
    .slice(0, FEED_CACHE_MAX);
  try { localStorage.setItem(feedCacheKey(roomId), JSON.stringify({ ...cached, at: Date.now(), posts })); } catch (_) {}
}
function removeFromFeedCache(roomId, id) {
  mergeIntoFeedCache(roomId, [], [{ id }]);
}
function cachedFeedPage(roomId) {
  const key = currentUserId ? `walltap:feed:${currentUserId}:${roomId || "public"}` : "";
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.posts) ? parsed : null;
  } catch (_) { return null; }
}
function purgeUserFeeds(userId) {
  if (!userId) return;
  try {
    const prefix = `walltap:feed:${userId}:`;
    Object.keys(localStorage).filter(k => k.startsWith(prefix)).forEach(k => localStorage.removeItem(k));
  } catch (_) {}
}
async function renderCachedFeed(roomId) {
  const cached = cachedFeedPage(roomId);
  if (!cached) return false;
  await decryptPostsForDisplay(cached.posts);
  cached.posts.forEach(post => {
    if (post && post.id && !feed.querySelector(`[data-id="${CSS.escape(post.id)}"]`)) {
      feed.appendChild(createPostElement(post));
    }
  });
  lastSyncAt = Math.max(0, Number(cached.at) || 0, lastSyncAt);
  rebuildDecorations();
  syncEmptyState();
  return true;
}

async function syncFeed() {
  if (!OUTBOX_ON || !currentUserId || !accessToken || syncingFeed) return;
  syncingFeed = true;
  const roomId = currentRoomId;
  try {
    const since = lastSyncAt || (Date.now() - 5 * 60 * 1000);
    const res = await apiFetch(`/api/posts/sync?since=${encodeURIComponent(since)}${roomQuery()}`);
    if (!res.ok || roomId !== currentRoomId) return;
    const data = await parseJsonSafe(res);
    if (!data || !Array.isArray(data.posts) || !Array.isArray(data.tombstones)) return;
    let applied = 0;
    (data.tombstones || []).forEach(t => {
      if (!t || !t.id) return;
      const section = feed.querySelector(`[data-id="${CSS.escape(t.id)}"]`);
      if (section) { section.remove(); applied++; }
    });
    const fresh = [...(data.posts || []), ...(data.edited || [])];
    await decryptPostsForDisplay(fresh);
    for (const post of fresh) {
      if (!post || !post.id) continue;
      const old = feed.querySelector(`[data-id="${CSS.escape(post.id)}"]`);
      const el = createPostElement(post);
      if (old) old.replaceWith(el); else appendPost(el, false);
      applied++;
    }
    mergeIntoFeedCache(roomId, fresh, data.tombstones);
    lastSyncAt = Number(data.serverTime) || Date.now();
    if (applied) logEvent("catchup_applied", { count: applied, room_id: roomId || null });
    rebuildDecorations();
    syncEmptyState();
  } catch (_) {} finally { syncingFeed = false; }
}

// ============================================================
//  Phase 2A: message action menu
// ============================================================
function closeMsgMenu() {
  if (!msgMenu) return;
  msgMenu.style.display = "none";
  msgMenu.setAttribute("aria-hidden", "true");
  msgMenuItems.innerHTML = "";
  msgMenuReactions.innerHTML = "";
  msgMenuReactions.classList.remove("palette");
  if (menuState.section) menuState.section.classList.remove("menu-open");
  const focusBack = (menuState.section && menuState.section.querySelector(".bubble")) || menuState.trigger;
  menuState = { post: null, section: null, trigger: null, anchorRect: null };
  if (focusBack && typeof focusBack.focus === "function") {
    try { focusBack.focus({ preventScroll: true }); } catch (_) { focusBack.focus(); }
  }
}

// Own inline line icons (no third-party icon fonts or assets).
const MENU_ICONS = {
  reply: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17l-5-5 5-5"/><path d="M4 12h10a6 6 0 0 1 6 6v2"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  forward: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 17l5-5-5-5"/><path d="M20 12H10a6 6 0 0 0-6 6v2"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.1 8.3 22 9.3 17 14.2 18.2 21.2 12 18 5.8 21.2 7 14.2 2 9.3 8.9 8.3 12 2"/></svg>',
  select: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12l3 3 5-6"/></svg>',
  report: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3v18"/><path d="M5 4h11l-2 4 2 4H5"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>',
  delete: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/></svg>',
  hide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10 10 0 0 1 12 5c5 0 9 5 9 7a12 12 0 0 1-2.2 2.7"/><path d="M6.2 6.2C4.1 7.6 3 10 3 12c0 2 4 7 9 7 1.3 0 2.6-.3 3.7-.8"/></svg>'
};

function menuItem(label, onClick, opts) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "msg-menu-item" + ((opts && opts.danger) ? " danger" : "");
  b.setAttribute("role", "menuitem");
  const icon = document.createElement("span");
  icon.className = "msg-menu-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = MENU_ICONS[(opts && opts.icon) || ""] || "";
  const text = document.createElement("span");
  text.className = "msg-menu-label";
  text.textContent = label;
  b.appendChild(icon); b.appendChild(text);
  b.addEventListener("click", async () => { closeMsgMenu(); try { await onClick(); } catch (_) { showToast("Action failed."); } });
  return b;
}

function menuDivider() {
  const d = document.createElement("div");
  d.className = "msg-menu-divider";
  d.setAttribute("role", "separator");
  return d;
}

function postIsOwn(post) { return !!(currentUserId && post && post.authorId === currentUserId); }
function canEditPost(post) { return postIsOwn(post) && (Date.now() - Number(post.timestamp || 0) <= 10 * 60 * 1000); }
function canDeleteForEveryone(post) {
  if (postIsOwn(post)) return true;
  const r = currentRoom();
  return !!(r && r.role === "owner" && post && post.roomId === currentRoomId);
}
function canPinInCurrentRoom() {
  const r = currentRoom();
  return !!(PINS_ON && r && r.role === "owner" && currentRoomId);
}
function isPinned(postId) {
  return pinnedPosts.some(p => p && p.id === postId);
}

async function copyPostText(post) {
  const parts = [];
  if (post && post.text) parts.push(post.text);
  for (const f of ((post && post.files) || [])) parts.push(f.original || f.filename || "attachment");
  const text = parts.join("\n").trim();
  if (!text) { showToast("Nothing to copy."); return; }
  try { await navigator.clipboard.writeText(text); showToast("Copied."); return; } catch (_) {}
  const ta = document.createElement("textarea");
  ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px";
  document.body.appendChild(ta); ta.select();
  try { document.execCommand("copy"); showToast("Copied."); } catch (_) { showToast("Could not copy."); }
  ta.remove();
}

async function starPost(post) {
  const res = await apiFetch(`/api/posts/${encodeURIComponent(post.id)}/star`, { method: "POST" });
  if (!res.ok) { const e = await parseJsonSafe(res).catch(() => ({})); showToast(e.error || "Could not star message."); return; }
  const data = await parseJsonSafe(res).catch(() => ({}));
  showToast(data && data.starred ? "Starred." : "Unstarred.");
}

async function hidePostForMe(post, section) {
  const res = await apiFetch(`/api/posts/${encodeURIComponent(post.id)}/hide`, { method: "POST" });
  if (!res.ok) { const e = await parseJsonSafe(res).catch(() => ({})); showToast(e.error || "Could not hide message."); return; }
  if (section) section.remove();
  removeFromFeedCache(currentRoomId, post.id);
  syncEmptyState();
  showToast("Deleted for you.");
}

function closeForwardModal() {
  forwardTargetPost = null;
  if (forwardOverlay) { forwardOverlay.classList.remove("show"); forwardOverlay.setAttribute("aria-hidden", "true"); }
  if (forwardList) forwardList.innerHTML = "";
  if (forwardWarn) forwardWarn.classList.remove("show");
  if (forwardSend) forwardSend.disabled = false;
}

function renderForwardTargets(post) {
  if (!forwardList) return;
  forwardList.innerHTML = "";
  const targets = [{ id: null, name: "Public board", kind: "public" }].concat(
    (myRooms || []).filter(r => r && r.id && r.mode !== "secret").map(r => ({ id: r.id, name: r.name || "Room", kind: "room" }))
  );
  const fromPrivate = !!(post && post.roomId);
  if (forwardWarn) forwardWarn.classList.toggle("show", fromPrivate);
  targets.forEach(t => {
    const label = document.createElement("label");
    label.className = "forward-option";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = t.id === null ? "public" : t.id;
    cb.dataset.kind = t.kind;
    cb.addEventListener("change", () => {
      const checked = forwardList.querySelectorAll("input:checked").length;
      if (checked > 5) { cb.checked = false; showToast("You can forward to up to 5 chats."); }
    });
    const text = document.createElement("span");
    text.textContent = t.name + (t.id === null ? " (public)" : "");
    label.appendChild(cb);
    label.appendChild(text);
    forwardList.appendChild(label);
  });
}

function openForwardModal(post) {
  if (!FORWARD_ON) { showToast("Forward is not available."); return; }
  if (!post || !post.id) return;
  forwardTargetPost = post;
  renderForwardTargets(post);
  if (forwardOverlay) { forwardOverlay.classList.add("show"); forwardOverlay.setAttribute("aria-hidden", "false"); }
}

async function submitForward() {
  if (!forwardTargetPost || !forwardList) return;
  const checked = Array.from(forwardList.querySelectorAll("input:checked"));
  if (!checked.length) { showToast("Choose at least one chat."); return; }
  if (checked.length > 5) { showToast("You can forward to up to 5 chats."); return; }
  const targets = checked.map(cb => cb.value === "public" ? null : cb.value);
  if (forwardTargetPost.roomId) {
    const names = checked.map(cb => cb.closest("label")?.textContent?.trim() || "a destination").slice(0, 3).join(", ");
    const ok = confirm(`Forward this private-room message to ${names}${checked.length > 3 ? "..." : ""}? Its text and attachments will be copied.`);
    if (!ok) return;
  }
  if (forwardSend) forwardSend.disabled = true;
  try {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(forwardTargetPost.id)}/forward`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targets })
    });
    const data = await parseJsonSafe(res).catch(() => ({}));
    if (!res.ok) { showToast(data.error || "Could not forward message."); return; }
    closeForwardModal();
    showToast(`Forwarded to ${data.count || targets.length} chat${(data.count || targets.length) === 1 ? "" : "s"}.`);
  } catch (_) {
    showToast("Could not forward message.");
  } finally {
    if (forwardSend) forwardSend.disabled = false;
  }
}

function closeReportModal() {
  reportTargetPost = null;
  if (reportOverlay) { reportOverlay.classList.remove("show"); reportOverlay.setAttribute("aria-hidden", "true"); }
  if (reportReason) reportReason.value = "spam";
  if (reportNote) reportNote.value = "";
  if (reportError) reportError.textContent = "";
  if (reportSend) reportSend.disabled = false;
}

function openReportModal(post) {
  if (!REPORTS_ON) { showToast("Reporting is not available."); return; }
  if (!post || !post.id) return;
  if (postIsOwn(post)) { showToast("You can't report your own message."); return; }
  reportTargetPost = post;
  if (reportError) reportError.textContent = "";
  if (reportOverlay) { reportOverlay.classList.add("show"); reportOverlay.setAttribute("aria-hidden", "false"); }
}

async function submitReport() {
  if (!reportTargetPost) return;
  const reason = reportReason ? reportReason.value : "";
  const note = reportNote ? reportNote.value.trim() : "";
  if (note.length > 300) { if (reportError) reportError.textContent = "Note must be 300 characters or fewer."; return; }
  if (reportSend) reportSend.disabled = true;
  if (reportError) reportError.textContent = "";
  try {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(reportTargetPost.id)}/report`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason, note })
    });
    const data = await parseJsonSafe(res).catch(() => ({}));
    if (!res.ok) { if (reportError) reportError.textContent = data.error || "Could not send report."; return; }
    closeReportModal();
    showToast("Report sent.");
  } catch (_) {
    if (reportError) reportError.textContent = "Could not send report.";
  } finally {
    if (reportSend) reportSend.disabled = false;
  }
}

async function togglePinPost(post) {
  if (!PINS_ON) return;
  if (!currentRoomId) { showToast("Only room messages can be pinned."); return; }
  if (!canPinInCurrentRoom()) { showToast("Only the room owner can pin messages."); return; }
  const pinned = isPinned(post.id);
  try {
    const url = pinned
      ? `/api/rooms/${encodeURIComponent(currentRoomId)}/pins/${encodeURIComponent(post.id)}`
      : `/api/rooms/${encodeURIComponent(currentRoomId)}/pins`;
    const res = await apiFetch(url, pinned ? { method: "DELETE" } : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postId: post.id })
    });
    const data = await parseJsonSafe(res).catch(() => ({}));
    if (!res.ok) { showToast(data.error || "Could not update pin."); return; }
    await loadRoomPins();
    showToast(pinned ? "Unpinned." : "Pinned.");
  } catch (_) {
    showToast("Could not update pin.");
  }
}

function renderPinBanner() {
  if (!pinBanner || !pinBannerText) return;
  if (!PINS_ON || !currentRoomId || !pinnedPosts.length) {
    pinBanner.classList.remove("show");
    return;
  }
  const p = pinnedPosts[0];
  const preview = (p.text || (p.files && p.files[0] && (p.files[0].original || "Attachment")) || "Message").slice(0, 80);
  pinBannerText.textContent = `Pinned: ${preview}`;
  pinBanner.dataset.postId = p.id;
  pinBanner.classList.add("show");
}

async function loadRoomPins() {
  pinnedPosts = [];
  if (!PINS_ON || !currentRoomId) { renderPinBanner(); return; }
  try {
    const res = await apiFetch(`/api/rooms/${encodeURIComponent(currentRoomId)}/pins`);
    if (!res.ok) { renderPinBanner(); return; }
    const data = await parseJsonSafe(res).catch(() => ({}));
    pinnedPosts = (Array.isArray(data.pins) ? data.pins : []).map(p => p.post || p).filter(Boolean);
  } catch (_) { pinnedPosts = []; }
  renderPinBanner();
}

function jumpToPinned() {
  if (!pinnedPosts.length) return;
  const id = pinBanner?.dataset?.postId || pinnedPosts[0].id;
  const el = feed.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("menu-open");
    setTimeout(() => el.classList.remove("menu-open"), 900);
  } else {
    showToast("Pinned message is older than the loaded feed. Scroll up to load it.");
  }
}

async function reportPost(post) {
  openReportModal(post);
}

function postInfoText(post) {
  const when = new Date(Number(post.timestamp || Date.now())).toLocaleString();
  const edited = post.editedAt ? new Date(post.editedAt).toLocaleString() : "no";
  return `Sent: ${when}\nEdited: ${edited}`;
}

async function showPostInfo(post) {
  try {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(post.id)}/info`);
    if (!res.ok) { showToast(postInfoText(post)); return; }
    const data = await parseJsonSafe(res);
    const when = new Date(Number(data.timestamp || Date.now())).toLocaleString();
    const edited = data.editedAt ? new Date(data.editedAt).toLocaleString() : "no";
    showToast(`Sent: ${when} · Edited: ${edited} · Reads: ${Number(data.readCount || 0)}`);
  } catch (_) { showToast(postInfoText(post)); }
}

function enterSelectMode(initialPost) {
  selectMode = true;
  selectedPostIds.clear();
  if (initialPost && initialPost.id) selectedPostIds.add(initialPost.id);
  document.body.classList.add("selecting");
  if (msgSelectBar) { msgSelectBar.style.display = "flex"; msgSelectBar.setAttribute("aria-hidden","false"); }
  syncSelectUi();
  feed.querySelectorAll(".post-select").forEach(cb => { cb.checked = selectedPostIds.has(cb.closest(".post")?.dataset?.id); });
}

function exitSelectMode() {
  selectMode = false;
  selectedPostIds.clear();
  document.body.classList.remove("selecting");
  if (msgSelectBar) { msgSelectBar.style.display = "none"; msgSelectBar.setAttribute("aria-hidden","true"); }
  feed.querySelectorAll(".post-select").forEach(cb => { cb.checked = false; });
  syncSelectUi();
}

function selectedPosts() {
  const out = [];
  feed.querySelectorAll("section.post[data-id]").forEach(sec => {
    if (selectedPostIds.has(sec.dataset.id)) out.push({ id: sec.dataset.id, section: sec, post: sec._post });
  });
  return out;
}

function syncSelectUi() {
  const items = selectedPosts();
  if (msgSelectCount) msgSelectCount.textContent = `${items.length} selected`;
  const allCanDelete = items.length > 0 && items.every(i => i.post && canDeleteForEveryone(i.post));
  if (msgSelectDelete) msgSelectDelete.disabled = !allCanDelete;
  if (msgSelectStar) msgSelectStar.disabled = items.length === 0;
  if (msgSelectCopy) msgSelectCopy.disabled = items.length === 0;
}

async function deleteSelected() {
  const items = selectedPosts();
  if (!items.length) return;
  if (!items.every(i => i.post && canDeleteForEveryone(i.post))) { showToast("You can only delete your own selected messages."); return; }
  for (const item of items) { await deletePost(item.id, item.section); }
  exitSelectMode();
}

async function starSelected() {
  for (const item of selectedPosts()) { if (item.post) await starPost(item.post); }
  exitSelectMode();
}

async function copySelected() {
  const text = selectedPosts().map(i => {
    const p = i.post || {};
    const parts = [];
    if (p.text) parts.push(p.text);
    for (const f of (p.files || [])) parts.push(f.original || f.filename || "attachment");
    return parts.join(" ");
  }).filter(Boolean).join("\n");
  if (!text) return;
  try { await navigator.clipboard.writeText(text); showToast("Copied."); } catch (_) { showToast("Could not copy."); }
  exitSelectMode();
}

function reactionButton(emoji, label, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "msg-menu-react";
  b.textContent = emoji;
  b.setAttribute("role", "menuitem");
  b.setAttribute("aria-label", label);
  b.addEventListener("click", onClick);
  return b;
}

function renderQuickReactions(post) {
  msgMenuReactions.classList.remove("palette");
  msgMenuReactions.innerHTML = "";
  if (post.encrypted) return;
  MENU_REACTIONS.forEach(emoji => {
    msgMenuReactions.appendChild(reactionButton(emoji, `React with ${emoji}`, async () => {
      closeMsgMenu(); await toggleReaction(post.id, emoji);
    }));
  });
  msgMenuReactions.appendChild(reactionButton("+", "More reactions", () => {
    renderReactionPalette(post);
    if (menuState.anchorRect) positionMenu(menuState.anchorRect);
  }));
}

function renderReactionPalette(post) {
  msgMenuReactions.classList.add("palette");
  msgMenuReactions.innerHTML = "";
  msgMenuReactions.appendChild(reactionButton("←", "Back to quick reactions", () => {
    renderQuickReactions(post);
    if (menuState.anchorRect) positionMenu(menuState.anchorRect);
  }));
  MENU_MORE_REACTIONS.slice(0, 24).forEach(emoji => {
    msgMenuReactions.appendChild(reactionButton(emoji, `React with ${emoji}`, async () => {
      closeMsgMenu(); await toggleReaction(post.id, emoji);
    }));
  });
}

function buildMenu(post, section) {
  renderQuickReactions(post);
  msgMenuItems.innerHTML = "";
  msgMenuItems.appendChild(menuItem("Reply", async () => setReplyTo(post), { icon: "reply" }));
  msgMenuItems.appendChild(menuItem("Copy", async () => copyPostText(post), { icon: "copy" }));
  if (FORWARD_ON && !post.encrypted) {
    msgMenuItems.appendChild(menuItem("Forward", async () => openForwardModal(post), { icon: "forward" }));
  }
  if (canPinInCurrentRoom()) {
    msgMenuItems.appendChild(menuItem(isPinned(post.id) ? "Unpin" : "Pin", async () => togglePinPost(post), { icon: "star" }));
  }
  msgMenuItems.appendChild(menuItem("Star", async () => starPost(post), { icon: "star" }));
  msgMenuItems.appendChild(menuDivider());
  msgMenuItems.appendChild(menuItem("Select", async () => enterSelectMode(post), { icon: "select" }));
  msgMenuItems.appendChild(menuDivider());
  if (postIsOwn(post)) {
    if (canEditPost(post) && !post.encrypted) msgMenuItems.appendChild(menuItem("Edit", async () => startEditPost(post, section), { icon: "edit" }));
    msgMenuItems.appendChild(menuItem("Info", async () => showPostInfo(post), { icon: "info" }));
  } else if (REPORTS_ON) {
    msgMenuItems.appendChild(menuItem("Report", async () => reportPost(post), { icon: "report" }));
  }
  const canDeleteEveryone = canDeleteForEveryone(post);
  if (canDeleteEveryone || MESSAGE_MENU_ON) {
    msgMenuItems.appendChild(menuDivider());
    if (canDeleteEveryone) msgMenuItems.appendChild(menuItem("Delete for everyone", async () => deletePost(post.id, section), { danger: true, icon: "delete" }));
    msgMenuItems.appendChild(menuItem("Delete for me", async () => hidePostForMe(post, section), { danger: true, icon: "hide" }));
  }
}

function positionMenu(anchorRect) {
  msgMenu.style.display = "block";
  msgMenu.style.visibility = "hidden";
  const mw = msgMenu.offsetWidth || 340;
  const mh = msgMenu.offsetHeight || 300;
  let left = anchorRect.right - mw;
  let top = anchorRect.bottom + 8;
  if (left < 8) left = 8;
  if (left + mw > window.innerWidth - 8) left = window.innerWidth - mw - 8;
  if (top + mh > window.innerHeight - 8) top = anchorRect.top - mh - 8;
  if (top < 8) top = 8;
  msgMenu.style.left = left + "px";
  msgMenu.style.top = top + "px";
  msgMenu.style.visibility = "visible";
  msgMenu.setAttribute("aria-hidden", "false");
}

function openMsgMenu(post, section, trigger, anchorRect) {
  if (!MESSAGE_MENU_ON || !msgMenu || !post || !section) return;
  closeMsgMenu();
  const rect = anchorRect || (trigger || section.querySelector(".bubble") || section).getBoundingClientRect();
  menuState = { post, section, trigger: trigger || null, anchorRect: rect };
  section.classList.add("menu-open");
  buildMenu(post, section);
  positionMenu(rect);
  const first = msgMenu.querySelector(".msg-menu-react, .msg-menu-item");
  if (first) try { first.focus({ preventScroll: true }); } catch (_) { first.focus(); }
}

function wireMessageMenu(section, post) {
  if (!MESSAGE_MENU_ON) return;
  const bubble = section.querySelector(".bubble");
  if (!bubble) return;
  bubble.tabIndex = 0;
  section._post = post;
  section.classList.toggle("select-mode", selectMode);

  let chevron = bubble.querySelector(".msg-chevron");
  if (!chevron) {
    chevron = document.createElement("button");
    chevron.type = "button";
    chevron.className = "msg-chevron";
    chevron.setAttribute("aria-label", "Message actions");
    chevron.textContent = "▾";
    bubble.appendChild(chevron);
  }
  chevron.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (selectMode) return;
    openMsgMenu(post, section, chevron, chevron.getBoundingClientRect());
  });

  bubble.addEventListener("contextmenu", (e) => {
    if (selectMode) return;
    const sel = window.getSelection && window.getSelection();
    if (sel && sel.toString().trim()) return;
    e.preventDefault();
    openMsgMenu(post, section, bubble, { top: e.clientY, bottom: e.clientY, left: e.clientX, right: e.clientX, width: 0, height: 0 });
  });

  let pressTimer = null;
  let startX = 0; let startY = 0;
  bubble.addEventListener("touchstart", (e) => {
    if (selectMode) return;
    if (!e.touches || e.touches.length !== 1) return;
    startX = e.touches[0].clientX; startY = e.touches[0].clientY;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      pressTimer = null;
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      // Suppress the synthetic click a touch browser fires after a long press.
      suppressMenuClick = true;
      setTimeout(() => { suppressMenuClick = false; }, 600);
      openMsgMenu(post, section, bubble, bubble.getBoundingClientRect());
    }, 500);
  }, { passive: true });
  bubble.addEventListener("touchmove", (e) => {
    if (!pressTimer || !e.touches || !e.touches.length) return;
    const dx = Math.abs(e.touches[0].clientX - startX);
    const dy = Math.abs(e.touches[0].clientY - startY);
    if (dx > 10 || dy > 10) { clearTimeout(pressTimer); pressTimer = null; }
  }, { passive: true });
  bubble.addEventListener("touchend", () => { clearTimeout(pressTimer); pressTimer = null; }, { passive: true });
  bubble.addEventListener("touchcancel", () => { clearTimeout(pressTimer); pressTimer = null; }, { passive: true });

  bubble.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON" || tag === "A") return;
      e.preventDefault();
      openMsgMenu(post, section, bubble, bubble.getBoundingClientRect());
    }
  });

  let cb = section.querySelector(".post-select");
  if (!cb) {
    cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "post-select";
    cb.setAttribute("aria-label", "Select message");
    cb.addEventListener("change", () => {
      if (cb.checked) selectedPostIds.add(post.id); else selectedPostIds.delete(post.id);
      syncSelectUi();
    });
    section.insertBefore(cb, section.firstChild);
  }
  cb.checked = selectedPostIds.has(post.id);
}

document.addEventListener("click", (e) => {
  if (suppressMenuClick) { suppressMenuClick = false; e.preventDefault(); e.stopPropagation(); return; }
  if (!msgMenu || msgMenu.style.display === "none") return;
  if (msgMenu.contains(e.target)) return;
  if (e.target && e.target.closest && e.target.closest(".msg-chevron")) return;
  closeMsgMenu();
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (forwardOverlay && forwardOverlay.classList.contains("show")) { e.preventDefault(); closeForwardModal(); return; }
    if (reportOverlay && reportOverlay.classList.contains("show")) { e.preventDefault(); closeReportModal(); return; }
    if (msgMenu && msgMenu.style.display !== "none") { e.preventDefault(); closeMsgMenu(); return; }
    if (selectMode) { exitSelectMode(); return; }
  }
  if (!msgMenu || msgMenu.style.display === "none") return;
  const items = [...msgMenu.querySelectorAll(".msg-menu-react, .msg-menu-item")];
  if (!items.length) return;
  const idx = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); (items[(idx + 1) % items.length] || items[0]).focus(); }
  else if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); (items[(idx - 1 + items.length) % items.length] || items[0]).focus(); }
  else if (e.key === "Home") { e.preventDefault(); items[0].focus(); }
  else if (e.key === "End") { e.preventDefault(); items[items.length - 1].focus(); }
});
window.addEventListener("scroll", (e) => {
  if (!msgMenu || msgMenu.style.display === "none") return;
  if (msgMenu.contains(e.target)) return; // scrolling the reaction palette keeps it open
  closeMsgMenu();
}, true);
window.addEventListener("resize", () => { if (msgMenu && msgMenu.style.display !== "none") closeMsgMenu(); });

if (msgSelectCancel) msgSelectCancel.addEventListener("click", exitSelectMode);
if (msgSelectDelete) msgSelectDelete.addEventListener("click", () => { deleteSelected().catch(() => showToast("Could not delete selected messages.")); });
if (msgSelectStar) msgSelectStar.addEventListener("click", () => { starSelected().catch(() => showToast("Could not star selected messages.")); });
if (msgSelectCopy) msgSelectCopy.addEventListener("click", () => { copySelected().catch(() => showToast("Could not copy selected messages.")); });

async function openStarred() {
  if (!starredOverlay) return;
  starredOverlay.style.display = "flex";
  starredOverlay.setAttribute("aria-hidden", "false");
  if (starredList) starredList.innerHTML = "<div class='notify-modal-sub'>Loading...</div>";
  try {
    const res = await apiFetch("/api/posts/starred?limit=50");
    if (!res.ok) { if (starredList) starredList.innerHTML = "<div class='notify-modal-sub'>Could not load starred messages.</div>"; return; }
    const items = await parseJsonSafe(res);
    if (!starredList) return;
    starredList.innerHTML = "";
    if (!Array.isArray(items) || !items.length) { starredList.innerHTML = "<div class='notify-modal-sub'>No starred messages.</div>"; return; }
    items.forEach(post => {
      const row = document.createElement("div");
      row.style.padding = "8px 0";
      row.style.borderBottom = "1px solid var(--border)";
      const meta = document.createElement("div");
      meta.style.fontSize = ".75rem"; meta.style.color = "var(--text-sub)";
      meta.textContent = (post.author || "?") + " · " + formatTime(post.timestamp);
      const body = document.createElement("div");
      body.style.whiteSpace = "pre-wrap"; body.style.wordBreak = "break-word";
      body.textContent = post.text || (post.files && post.files[0] ? (post.files[0].original || "Attachment") : "");
      row.appendChild(meta); row.appendChild(body);
      starredList.appendChild(row);
    });
  } catch (_) {
    if (starredList) starredList.innerHTML = "<div class='notify-modal-sub'>Could not load starred messages.</div>";
  }
}
function closeStarred() {
  if (!starredOverlay) return;
  starredOverlay.style.display = "none";
  starredOverlay.setAttribute("aria-hidden", "true");
}
if (starredBtn) starredBtn.addEventListener("click", openStarred);
if (starredClose) starredClose.addEventListener("click", closeStarred);
if (starredOverlay) starredOverlay.addEventListener("click", (e) => { if (e.target === starredOverlay) closeStarred(); });
if (forwardClose) forwardClose.addEventListener("click", closeForwardModal);
const forwardCancel = document.getElementById("forward-cancel");
if (forwardCancel) forwardCancel.addEventListener("click", closeForwardModal);
if (forwardOverlay) forwardOverlay.addEventListener("click", (e) => { if (e.target === forwardOverlay) closeForwardModal(); });
if (forwardSend) forwardSend.addEventListener("click", () => { submitForward().catch(() => showToast("Could not forward message.")); });
if (reportClose) reportClose.addEventListener("click", closeReportModal);
if (reportOverlay) reportOverlay.addEventListener("click", (e) => { if (e.target === reportOverlay) closeReportModal(); });
if (reportSend) reportSend.addEventListener("click", () => { submitReport().catch(() => {}); });
if (pinBanner) {
  pinBanner.addEventListener("click", (e) => { if (e.target && e.target.id === "pin-banner-btn") return; jumpToPinned(); });
  pinBanner.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); jumpToPinned(); } });
}
if (pinBannerBtn) pinBannerBtn.addEventListener("click", (e) => { e.stopPropagation(); jumpToPinned(); });


async function loadPosts() {
  const epoch = feedEpoch;
  const roomId = currentRoomId;
  try {
    const res = await apiFetch(`/api/posts?limit=${PAGE_SIZE}${roomQuery()}`);
    if (epoch !== feedEpoch) return;
    if (!res.ok) {
      const { error } = await parseJsonSafe(res);
      throw new Error(error || `Server error ${res.status}`);
    }
    const posts = await parseJsonSafe(res);
    if (epoch !== feedEpoch) return;
    await decryptPostsForDisplay(posts);

    posts.forEach(post => {
      if (feed.querySelector(`[data-id="${post.id}"]`)) return;
      feed.appendChild(createPostElement(post));
    });

    cacheFeedPage(roomId, posts);
    hasOlderPosts = posts.length === PAGE_SIZE;
    syncOlderControl();
    rebuildDecorations();
    syncEmptyState();
    scrollToBottom(false);
    if (roomId && document.visibilityState === "visible") markRoomReadSoon(roomId, true);
    if (roomId) applyReadReceipts(roomId);

  } catch (err) {
    console.error("loadPosts failed:", err);
    if (epoch === feedEpoch) showToast("Could not load posts - is the server running?");
  }
}

async function loadOlderPosts() {
  if (loadingOlder || !hasOlderPosts) return;
  const oldest = feed.querySelector("section.post");
  if (!oldest) return;
  const epoch = feedEpoch;
  const roomId = currentRoomId;

  loadingOlder = true;
  loadOlderBtn.disabled = true;
  loadOlderBtn.textContent = "Loading...";

  try {
    const before = Number(oldest.dataset.ts);
    const res = await apiFetch(`/api/posts?limit=${PAGE_SIZE}&before=${before}${roomQuery()}`);
    if (!res.ok) throw new Error(`Server error ${res.status}`);
    const posts = await parseJsonSafe(res);
    if (epoch !== feedEpoch || roomId !== currentRoomId) return;

    const fresh = posts.filter(post => !feed.querySelector(`[data-id="${post.id}"]`));
    await decryptPostsForDisplay(fresh);
    // Keep the viewport anchored: prepending shifts everything down by the new
    // content height, so compensate or the page jumps under the reader.
    const heightBefore = document.documentElement.scrollHeight;
    const topBefore    = window.scrollY;

    const anchor = feed.querySelector("section.post");
    fresh.forEach(post => feed.insertBefore(createPostElement(post), anchor));

    if (fresh.length) {
      rebuildDecorations();
      syncEmptyState();
      window.scrollTo(window.scrollX, topBefore + (document.documentElement.scrollHeight - heightBefore));
    }

    hasOlderPosts = posts.length === PAGE_SIZE && fresh.length > 0;
    syncOlderControl();

  } catch (err) {
    console.error("loadOlderPosts failed:", err);
    if (epoch === feedEpoch) showToast("Could not load older posts.");
  } finally {
    loadingOlder = false;
    loadOlderBtn.disabled = false;
    loadOlderBtn.textContent = "Load older posts";
  }
}


function setReplyTo(post) {
  replyToPost = post ? { id: post.id, author: post.author, text: (post.text || "").slice(0, 80) } : null;
  if (replyBar) {
    replyBar.classList.toggle("show", !!replyToPost);
    if (replyBarText) replyBarText.textContent = replyToPost ? `Replying to ${replyToPost.author}: ${replyToPost.text || "(attachment)"}` : "";
  }
  input.focus();
}
if (replyBarCancel) replyBarCancel.addEventListener("click", () => setReplyTo(null));

async function toggleReaction(postId, emoji) {
  try {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}/reactions`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ emoji }),
    });
    if (!res.ok) return;
    const data = await parseJsonSafe(res);
    applyReactionUpdate(postId, data.reactions || [], data.myReactions || []);
  } catch (_) {}
}

function applyReactionUpdate(postId, reactions, myReactions) {
  const section = feed.querySelector(`[data-id="${CSS.escape(postId)}"]`);
  if (!section) return;
  const prevMine = [];
  if (myReactions === undefined) {
    section.querySelectorAll(".reaction-chip.mine").forEach(ch => { if (ch.dataset.emoji) prevMine.push(ch.dataset.emoji); });
  }
  const mine = myReactions === undefined ? prevMine : (myReactions || []);
  const existing = section.querySelector(".reactions");
  const postLike = { id: postId, reactions, myReactions: mine };
  const next = renderReactions(postLike);
  if (existing) existing.replaceWith(next); else {
    const picker = section.querySelector(".reaction-picker");
    if (picker) picker.insertAdjacentElement("beforebegin", next);
    else section.querySelector(".bubble").appendChild(next);
  }
}

async function startEditPost(post, section) {
  const next = window.prompt("Edit message", post.text || "");
  if (next == null) return;
  const text = next.trim();
  if (!text || text === post.text) return;
  try {
    const res = await apiFetch(`/api/posts/${post.id}/edit`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text })
    });
    if (!res.ok) { const e = await parseJsonSafe(res); showToast(e.error || "Could not edit post."); return; }
    const updated = await parseJsonSafe(res);
    const fresh = createPostElement(updated);
    section.replaceWith(fresh);
    applyReadReceipts(currentRoomId);
  } catch (_) { showToast("Could not edit post."); }
}

// ============================================================
//  Offline outbox helpers (Phase 1)
// ============================================================
function buildPostForm(payload, id) {
  const fd = new FormData();
  if (id) fd.append("id", id);
  if (payload.text) fd.append("text", payload.text);
  if (payload.roomId) fd.append("room", payload.roomId);
  if (payload.replyTo) fd.append("replyTo", payload.replyTo);
  if (payload.encrypted) {
    fd.append("ciphertext", payload.ciphertext || "");
    fd.append("nonce", payload.nonce || "");
    fd.append("key_id", payload.key_id || "");
    fd.append("enc_version", String(payload.enc_version || 1));
  }
  (payload.files || []).forEach(f => fd.append("files", f.blob || f, f.name || "attachment"));
  return fd;
}

function draftKey() { return currentUserId ? `walltap:draft:${currentUserId}:${currentRoomId || "public"}` : ""; }
function saveDraft() {
  const key = draftKey();
  if (!key) return;
  try {
    const v = input.value || "";
    if (v.trim()) localStorage.setItem(key, v.slice(0, 2000));
    else localStorage.removeItem(key);
  } catch (_) {}
}
function clearDraft() {
  const key = draftKey();
  if (key) { try { localStorage.removeItem(key); } catch (_) {} }
}
function purgeUserDrafts(userId) {
  if (!userId) return;
  try {
    const prefix = `walltap:draft:${userId}:`;
    Object.keys(localStorage).filter(k => k.startsWith(prefix)).forEach(k => localStorage.removeItem(k));
  } catch (_) {}
}
function restoreDraft() {
  const key = draftKey();
  if (!key) return;
  try { input.value = localStorage.getItem(key) || ""; } catch (_) { input.value = ""; }
  input.style.height = "auto";
  updateSendBtn();
}

function clearComposer() {
  clearDraft();
  input.value = "";
  input.style.height = "auto";
  fileLabel.classList.remove("has-file");
  clearAttachments();
  setReplyTo(null);
  updateSendBtn();
}

function removePendingPost(id, revoke = true) {
  const section = feed.querySelector(`[data-id="${CSS.escape(id)}"][data-pending="1"]`);
  if (!section) return;
  if (revoke && section._objectUrls) section._objectUrls.forEach(url => URL.revokeObjectURL(url));
  section.remove();
  rebuildDecorations();
  syncEmptyState();
}

function renderPendingPost(item) {
  const files = (item.files || []).map(f => {
    const url = URL.createObjectURL(f.blob);
    return { filename: f.name, original: f.name, size: f.size, mimetype: f.type, url };
  });
  const section = createPostElement({
    id: item.id,
    text: item.text,
    author: currentUser || "you",
    authorId: currentUserId,
    roomId: item.roomId,
    timestamp: item.createdAt,
    files,
    reactions: [],
    myReactions: [],
  });
  section._objectUrls = files.map(f => f.url);
  section.dataset.pending = "1";
  section.classList.toggle("failed", !!item.failed);
  const ticks = section.querySelector(".post-ticks");
  if (ticks) {
    ticks.textContent = item.failed ? "!" : "\u23F3";
    ticks.title = item.failed ? "Failed - tap to retry or delete" : "Queued";
    ticks.setAttribute("aria-label", ticks.title);
    if (item.failed) {
      ticks.addEventListener("click", async () => {
        try { await WalltapOutbox.update(item.id, { failed: false, nextAttemptAt: 0, lastError: "" }); } catch (_) {}
        section.classList.remove("failed");
        ticks.textContent = "\u23F3";
        ticks.title = "Queued";
        await updateOutboxStatus();
        flushOutbox();
      });
    }
  }
  const picker = section.querySelector(".reaction-picker");
  if (picker) picker.remove();
  const actions = section.querySelector(".post-actions");
  if (actions) actions.remove();
  const del = section.querySelector(".post-delete");
  if (del && window.WalltapOutbox) {
    const fresh = del.cloneNode(true);
    fresh.title = item.failed ? "Delete failed post" : "Cancel queued post";
    fresh.setAttribute("aria-label", fresh.title);
    fresh.addEventListener("click", async () => {
      try { await WalltapOutbox.remove(item.id); } catch (_) {}
      removePendingPost(item.id);
      await updateOutboxStatus();
      showToast(item.failed ? "Failed post deleted." : "Queued post cancelled.");
    });
    del.replaceWith(fresh);
  }
  return section;
}

async function renderPendingPosts() {
  if (!OUTBOX_ON || !window.WalltapOutbox || !currentUserId) return;
  try {
    const rows = await WalltapOutbox.all();
    rows.filter(item => item
      && item.kind !== "delete"
      && item.authorId === currentUserId
      && (item.roomId || null) === (currentRoomId || null))
      .forEach(item => {
        if (!feed.querySelector(`[data-id="${CSS.escape(item.id)}"]`)) {
          appendPost(renderPendingPost(item), false);
        }
      });
  } catch (_) {}
}

async function queuePost(payload) {
  if (!OUTBOX_ON || !window.WalltapOutbox) {
    showToast("Offline queue is unavailable. Your message was not sent.");
    return null;
  }
  try {
    try { await WalltapOutbox.prune({ userId: currentUserId }); } catch (_) {}
    const item = await WalltapOutbox.enqueue({
      ...payload,
      id: WalltapOutbox.newId(),
      authorId: currentUserId,
      createdAt: Date.now(),
    });
    localIds.add(item.id);
    appendPost(renderPendingPost(item));
    await updateOutboxStatus();
    logEvent("message_queued", { id: item.id, room_id: item.roomId || null });
    try { await requestOutboxSync(); } catch (_) {}
    showToast("Saved offline - sending when you're back.");
    return item;
  } catch (err) {
    console.error("queuePost failed:", err);
    showToast(err && err.code === "OUTBOX_FULL" ? "Offline storage is full. Send or delete some queued messages first." : "Could not save offline. Your message was not sent.");
    return null;
  }
}

function composerPayload() {
  return {
    text: input.value.trim(),
    roomId: currentRoomId,
    replyTo: replyToPost && replyToPost.id ? replyToPost.id : null,
    files: attachments.map(f => ({ name: f.name, type: f.type, size: f.size, blob: f })),
  };
}

async function requestOutboxSync() {
  const reg = await ensureServiceWorker();
  if (reg && reg.sync && reg.sync.register) {
    try { await reg.sync.register("walltap-outbox"); } catch (_) {}
  }
}

async function updateOutboxStatus() {
  if (!outboxStatus || !window.WalltapOutbox) return;
  let queued = 0;
  try {
    const rows = await WalltapOutbox.all();
    const mine = rows.filter(item => currentUserId && item && item.authorId === currentUserId);
    queued = mine.filter(item => !item.failed).length;
  } catch (_) {}
  outboxStatus.textContent = queued ? `${queued} message${queued === 1 ? "" : "s"} queued` : "";
  outboxStatus.classList.toggle("show", queued > 0);
  if (netBanner) {
    const offline = navigator.onLine === false;
    netBanner.classList.toggle("show", offline && queued > 0);
    if (netBannerText) netBannerText.textContent = offline && queued > 0
      ? `Offline - ${queued} message${queued === 1 ? "" : "s"} waiting` : "";
  }
}

function isNetworkError(err) {
  if (!err) return false;
  return err.name === "TypeError" || /failed to fetch|networkerror|load failed/i.test(err.message || "");
}

async function postQueuedPayload(payload, id) {
  return apiFetch(`/api/posts${payload.roomId ? "?room=" + encodeURIComponent(payload.roomId) : ""}`, {
    method: "POST",
    body: buildPostForm(payload, id),
  });
}

async function sendQueuedPost(item) {
  if (!currentUserId || currentUserId !== item.authorId) {
    const err = new Error("Queued post belongs to a different account.");
    err.permanent = true;
    throw err;
  }
  let payload = { ...item };
  let res = await postQueuedPayload(payload, item.id);

  if (res.status === 401 && supabase) {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (!error && data && data.session) {
        applySession(data.session);
        res = await postQueuedPayload(payload, item.id);
      }
    } catch (_) {}
  }

  if (res.status === 400) {
    const body = await parseJsonSafe(res);
    // A reply target may have been deleted while offline; keep the message by
    // dropping only the quote, then retry once.
    if (/reply target/i.test(body.error || "")) {
      await WalltapOutbox.update(item.id, { replyTo: null });
      payload = { ...payload, replyTo: null };
      res = await postQueuedPayload(payload, item.id);
    } else {
      const err = new Error(body.error || "Queued post was rejected.");
      err.permanent = true;
      throw err;
    }
  }

  if (res.status === 409) {
    const err = new Error("Post id was already used.");
    err.permanent = true;
    throw err;
  }
  if (res.status === 429) {
    const err = new Error("Server is busy. Retrying shortly.");
    const retryAfter = Number(res.headers.get("Retry-After"));
    err.retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`Server error ${res.status}`);
    if (WalltapOutbox.isPermanentStatus(res.status)) err.permanent = true;
    throw err;
  }
  logEvent("message_flushed", { id: item.id, room_id: item.roomId || null });
  return parseJsonSafe(res);
}

async function replacePendingWithPost(post) {
  if (!post || !post.id) return;
  localIds.add(post.id);
  removePendingPost(post.id, true);
  if ((post.roomId || null) !== (currentRoomId || null)) {
    if (post.roomId) {
      const room = roomById(post.roomId);
      if (room) room.unread = Math.min(99, (room.unread || 0) + 1);
    } else {
      publicUnread = Math.min(99, publicUnread + 1);
    }
    renderRoomsBar();
    return;
  }
  if (feed.querySelector(`[data-id="${CSS.escape(post.id)}"]`)) return;
  await decryptPostForDisplay(post);
  appendPost(createPostElement(post));
  if (post.roomId && document.visibilityState === "visible") markRoomReadSoon(post.roomId);
}

async function sendQueuedDelete(item) {
  if (!currentUserId || currentUserId !== item.authorId) {
    const err = new Error("Queued erase belongs to a different account.");
    err.permanent = true;
    throw err;
  }
  const send = () => apiFetch(`/api/posts/${encodeURIComponent(item.postId)}`, { method: "DELETE" });
  let res = await send();
  if (res.status === 401 && supabase) {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (!error && data && data.session) {
        applySession(data.session);
        res = await send();
      }
    } catch (_) {}
  }
  if (res.status === 404) return { ok: true }; // already erased on the server
  if (res.status === 429) {
    const err = new Error("Server is busy. Retrying shortly.");
    const retryAfter = Number(res.headers.get("Retry-After"));
    err.retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`Server error ${res.status}`);
    if (WalltapOutbox.isPermanentStatus(res.status)) err.permanent = true;
    throw err;
  }
  return { ok: true };
}

async function queueDelete(postId, roomId) {
  if (!OUTBOX_ON || !window.WalltapOutbox || !currentUserId || !postId) return false;
  try {
    await WalltapOutbox.enqueueDelete({
      postId,
      roomId: roomId || null,
      authorId: currentUserId,
      createdAt: Date.now(),
    });
    requestOutboxSync().catch(() => {});
    return true;
  } catch (err) {
    console.error("queueDelete failed:", err);
    showToast("Could not save the erase offline. Try again when online.");
    return false;
  }
}

async function flushOutbox() {
  if (!OUTBOX_ON || !window.WalltapOutbox || !currentUserId || !accessToken || outboxFlushing) return;
  if (navigator.onLine === false) return;
  outboxFlushing = true;
  await updateOutboxStatus();
  const userId = currentUserId;
  const mine = item => userId && item && item.authorId === userId;
  try {
    await WalltapOutbox.flush(sendQueuedPost, { filter: mine });
    await WalltapOutbox.flushDeletes(sendQueuedDelete, { filter: mine });
    // Re-sync after replay so server-side tombstones (including erases queued
    // here) are applied to any cached page as well.
    syncFeed().catch(() => {});
  } catch (err) {
    console.error("outbox flush failed:", err);
  } finally {
    outboxFlushing = false;
    await updateOutboxStatus();
  }
}

// ============================================================
//  submitPost()
// ============================================================
async function preparePayloadForSend(payload) {
  if (!payload.roomId) return payload;
  const room = roomById(payload.roomId);
  if (!room || room.mode !== "secret" || !SECRET_ROOMS_ON) return payload;
  if (payload.files && payload.files.length) throw new Error("Encrypted attachments are not supported yet in secret rooms.");
  const postId = payload.id || (window.WalltapOutbox ? WalltapOutbox.newId() : undefined);
  const enc = await encryptOutgoing(payload.roomId, payload.text || "", postId);
  return { ...payload, id: postId, text: "", encrypted: true, ...enc };
}

async function submitPost() {
  if (postBtn.disabled) return;
  if (recorder) return;

  const text = input.value.trim();
  if (!text && attachments.length === 0) return;

  let payload = composerPayload();

  postBtn.disabled   = true;
  postBtn.classList.add("sending");

  try {
    payload = await preparePayloadForSend(payload);
    if (navigator.onLine === false) {
      const queued = await queuePost(payload);
      if (queued) clearComposer();
      return;
    }

    const id = window.WalltapOutbox ? WalltapOutbox.newId() : undefined;
    const res = await postQueuedPayload(payload, id);

    if (res.status === 503 || res.status === 0) {
      const err = new Error("Server unavailable");
      err.offline = true;
      throw err;
    }
    if (!res.ok) {
      const { error } = await parseJsonSafe(res);
      throw new Error(error || `Server error ${res.status}`);
    }

    const newPost = await parseJsonSafe(res);
    await decryptPostForDisplay(newPost);
    localIds.add(newPost.id);
    if (!firstPostSentThisSession) {
      firstPostSentThisSession = true;
      setTimeout(showOptinPrompt, 600);
    }

    if (!feed.querySelector(`[data-id="${newPost.id}"]`)) {
      const section = createPostElement(newPost);
      appendPost(section);
    }

    clearComposer();

  } catch (err) {
    console.error("submitPost failed:", err);
    if (err.offline || isNetworkError(err)) {
      const queued = await queuePost(payload);
      if (queued) clearComposer();
    } else {
      showToast(`Could not post: ${err.message}`);
    }
  } finally {
    postBtn.disabled         = false;
    postBtn.classList.remove("sending");
    updateSendBtn();
    input.focus();
  }
}


// ============================================================
//  deletePost(id, sectionEl)
// ============================================================
async function deletePost(id, sectionEl) {
  // A queued post never reached the server: deleting it cancels the outbox item.
  if (sectionEl && sectionEl.dataset.pending === "1") {
    try { if (window.WalltapOutbox) await WalltapOutbox.remove(id); } catch (_) {}
    removePendingPost(id);
    updateOutboxStatus();
    showToast("Queued post cancelled.");
    return;
  }

  const eraseOffline = async () => {
    if (!await queueDelete(id, currentRoomId)) return;
    sectionEl.remove();
    removeFromFeedCache(currentRoomId, id);
    syncEmptyState();
    showToast("Erased offline - will sync when you're back online.");
  };

  if (navigator.onLine === false) { await eraseOffline(); return; }

  try {
    const res = await apiFetch(`/api/posts/${id}`, { method: "DELETE" });
    if (res.status === 404) {
      sectionEl.remove();
      removeFromFeedCache(currentRoomId, id);
      syncEmptyState();
      return;
    }
    if (!res.ok) {
      const { error } = await parseJsonSafe(res);
      throw new Error(error || `Server error ${res.status}`);
    }

    sectionEl.classList.add("erasing");
    setTimeout(() => {
      sectionEl.remove();
      removeFromFeedCache(currentRoomId, id);
      syncEmptyState();
    }, 230);

  } catch (err) {
    if (isNetworkError(err)) { await eraseOffline(); return; }
    console.error("deletePost failed:", err);
    showToast(`Could not erase that post: ${err.message}`);
  }
}


// ============================================================
//  Attachment helpers
// ============================================================
const MAX_FILES = 5;

function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function addAttachment(file) {
  if (attachments.length >= MAX_FILES) {
    showToast(`Maximum ${MAX_FILES} files per post.`);
    return;
  }
  attachments.push(file);
  renderAttachments();
  updateSendBtn();
}

function removeAttachment(index) {
  const file = attachments[index];
  attachments.splice(index, 1);
  if (file && file._thumbUrl) URL.revokeObjectURL(file._thumbUrl);
  renderAttachments();
  updateSendBtn();
}

function clearAttachments() {
  attachments.forEach(file => {
    if (file._thumbUrl) URL.revokeObjectURL(file._thumbUrl);
  });
  attachments = [];
  renderAttachments();
  updateSendBtn();
}

function renderAttachments() {
  attachPrev.innerHTML = "";
  attachPrev.classList.toggle("has-files", attachments.length > 0);
  fileLabel.classList.toggle("has-file", attachments.length > 0);
  attachments.forEach((file, i) => {
    const chip = document.createElement("div");
    chip.classList.add("attach-chip");

    const thumb = document.createElement("div");
    thumb.classList.add("attach-thumb");
    if (file.type && file.type.startsWith("image/")) {
      if (!file._thumbUrl) file._thumbUrl = URL.createObjectURL(file);
      const img = document.createElement("img");
      img.src = file._thumbUrl;
      img.alt = "";
      thumb.appendChild(img);
    } else {
      thumb.textContent = "📄";
    }
    chip.appendChild(thumb);

    const info = document.createElement("div");
    info.classList.add("attach-info");
    const name = document.createElement("div");
    name.classList.add("attach-name");
    name.textContent = file.name;
    const size = document.createElement("div");
    size.classList.add("attach-size");
    size.textContent = formatBytes(file.size);
    info.appendChild(name);
    info.appendChild(size);
    chip.appendChild(info);

    const rm = document.createElement("button");
    rm.classList.add("attach-remove");
    rm.textContent = "✕";
    rm.setAttribute("aria-label", "Remove attachment");
    rm.addEventListener("click", () => removeAttachment(i));
    chip.appendChild(rm);

    attachPrev.appendChild(chip);
  });
}

function updateSendBtn() {
  if (recorder) { postBtn.disabled = true; return; }
  postBtn.disabled = input.value.trim().length === 0 && attachments.length === 0;
}


// ============================================================
//  Voice notes (hold or tap to record, slide/button to cancel,
//  preview before send, send through the normal outbox path)
// ============================================================
const REC_MAX_SECONDS = 120;
const REC_WAVE_BARS = 18;

function updateRecTimer() {
  const m = Math.floor(recSeconds / 60);
  const s = recSeconds % 60;
  recTime.textContent = `${m}:${s.toString().padStart(2, "0")}`;
  if (recSeconds >= REC_MAX_SECONDS) stopRecording();
}

function initWaveform() {
  if (!recWaveform) return;
  recWaveform.textContent = "";
  for (let i = 0; i < REC_WAVE_BARS; i++) recWaveform.appendChild(document.createElement("span"));
}

function stopWaveform() {
  if (recWaveTimer) { clearInterval(recWaveTimer); recWaveTimer = null; }
  if (recAudioCtx) { try { recAudioCtx.close(); } catch (_) {} recAudioCtx = null; }
  recAnalyser = null;
}

function startWaveform(stream) {
  initWaveform();
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !stream) return;
  try {
    recAudioCtx = new AC();
    const src = recAudioCtx.createMediaStreamSource(stream);
    recAnalyser = recAudioCtx.createAnalyser();
    recAnalyser.fftSize = 256;
    src.connect(recAnalyser);
    const data = new Uint8Array(recAnalyser.frequencyBinCount);
    recWaveTimer = setInterval(() => {
      if (!recAnalyser || !recWaveform) return;
      recAnalyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      const h = Math.max(3, Math.min(18, Math.round(3 + rms * 90)));
      const bars = recWaveform.children;
      for (let i = 0; i < bars.length - 1; i++) bars[i].style.height = bars[i + 1].style.height || "3px";
      if (bars.length) bars[bars.length - 1].style.height = `${h}px`;
    }, 120);
  } catch (_) {
    stopWaveform();
  }
}

async function startRecording() {
  if (!VOICE_NOTES_ON || recorder || pendingVoiceBlob) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === "undefined") {
    showToast("Voice recording isn't supported in this browser.");
    return;
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    console.error("mic denied:", err);
    showToast("Microphone permission was denied.");
    return;
  }
  recStream = stream;

  try {
    const mimeType = MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";
    recorder = mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);
    recMime   = recorder.mimeType || mimeType || "audio/webm";
    recChunks = [];
    recCancelled = false;

    recorder.addEventListener("dataavailable", e => {
      if (e.data && e.data.size) recChunks.push(e.data);
    });

    recorder.addEventListener("stop", () => {
      const chunks = recChunks;
      const mime = recMime;
      const seconds = recSeconds;
      const cancelled = recCancelled;
      recChunks = [];
      recCancelled = false;
      if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
      if (cancelled) return;
      const blob = new Blob(chunks, { type: mime });
      if (blob.size > 0) showVoicePreview(blob, seconds);
      else showToast("Recording was empty.");
    });

    recorder.addEventListener("error", () => {
      stopRecording({ cancel: true });
      showToast("Recording failed.");
    });

    recorder.start();
    startRecUi();
    startWaveform(stream);
  } catch (err) {
    console.error("mic start failed:", err);
    recorder = null;
    stream.getTracks().forEach(t => t.stop());
    recStream = null;
    stopWaveform();
    clearRecUi();
    showToast("Could not start recording.");
  }
}

function stopRecording({ cancel = false } = {}) {
  if (!recorder) return;
  const r = recorder;
  recorder = null;
  recCancelled = !!cancel;
  recHoldStarted = false;
  clearRecUi();
  if (r.state !== "inactive") r.stop();
  else if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
}

function startRecUi() {
  micBtn.classList.add("recording");
  recSeconds = 0;
  updateRecTimer();
  recStatus.classList.add("show");
  initWaveform();
  recTimer = setInterval(() => {
    recSeconds++;
    updateRecTimer();
  }, 1000);
}

function showVoicePreview(blob, seconds) {
  pendingVoiceBlob = blob;
  const ext = String(blob.type || "").includes("mp4") ? "mp4" : "webm";
  pendingVoiceFile = new File([blob], `voice-note.${ext}`, {
    type: blob.type || "audio/webm",
    lastModified: Date.now()
  });
  if (voicePreviewAudio) {
    voicePreviewAudio.src = URL.createObjectURL(blob);
    voicePreviewAudio.playbackRate = 1;
  }
  if (voicePreviewDuration) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    voicePreviewDuration.textContent = `Voice note · ${m}:${s.toString().padStart(2, "0")}`;
  }
  if (voicePreview) voicePreview.classList.add("show");
}

function closeVoicePreview() {
  if (voicePreview) voicePreview.classList.remove("show");
  if (voicePreviewAudio) {
    if (voicePreviewAudio.src) URL.revokeObjectURL(voicePreviewAudio.src);
    voicePreviewAudio.removeAttribute("src");
  }
  pendingVoiceBlob = null;
  pendingVoiceFile = null;
}

async function toggleMic() {
  if (recorder) { stopRecording(); return; }
  await startRecording();
}

// ============================================================
//  Rooms
// ============================================================
function roomById(id) { return myRooms.find(r => r.id === id) || null; }
function currentRoom() { return currentRoomId ? roomById(currentRoomId) : null; }
function roomQuery() { return currentRoomId ? `&room=${encodeURIComponent(currentRoomId)}` : ""; }
function canModerateHere() { const r = currentRoom(); return !!(r && r.role === "owner"); }
function inviteLink(room) { return `${location.origin}/?join=${room.inviteCode}`; }

function renderRoomsBar() {
  if (!roomsScroll) return;
  roomsScroll.textContent = "";
  const makeChip = (label, active, badge, onClick, muted) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "room-chip" + (active ? " active" : "") + (muted ? " muted" : "");
    if (muted) b.setAttribute("aria-label", `${label} (muted)`);
    const t = document.createElement("span");
    t.className = "room-chip-name";
    t.textContent = label;
    b.appendChild(t);
    if (badge > 0) {
      const n = document.createElement("span");
      n.className = "room-badge";
      n.textContent = badge > 99 ? "99+" : String(badge);
      b.appendChild(n);
    }
    b.addEventListener("click", onClick);
    return b;
  };
  roomsScroll.appendChild(makeChip("Public board", currentRoomId === null, currentRoomId === null ? 0 : publicUnread, () => switchRoom(null)));
  for (const r of myRooms) {
    const muted = isRoomMuted(r.id);
    roomsScroll.appendChild(makeChip(r.name, r.id === currentRoomId,
      (r.id === currentRoomId || muted) ? 0 : (r.unread || 0),
      () => switchRoom(r.id), muted));
  }
  if (roomInfoBtn) roomInfoBtn.style.display = currentRoomId ? "" : "none";
  const rm = currentRoom();
  if (boardSubtitle) boardSubtitle.textContent = rm ? `online - ${rm.name}` : "online - public board";
  if (feedEmpty) {
    feedEmpty.textContent = rm ? "No messages in this room yet. Say hello." : "The board is clean. Write the first thing.";
  }
}

function clearFeed() {
  [...feed.children].forEach(el => { if (el.id !== "feed-empty") el.remove(); });
  hasOlderPosts = false;
  syncOlderControl();
  syncEmptyState();
}

async function loadRooms() {
  try {
    const res = await apiFetch("/api/rooms");
    if (res.ok) {
      const data = await parseJsonSafe(res);
      myRooms = (data && Array.isArray(data.rooms)) ? data.rooms : [];
      if (currentRoomId && !roomById(currentRoomId)) {
        currentRoomId = null; feedEpoch++; clearFeed(); loadPosts();
      } else if (currentRoomId) {
        loadRoomReadState(currentRoomId);
      }
    }
  } catch (_) {}
  renderRoomsBar();
}

function markRoomRead(roomId, upTo) {
  const body = upTo ? JSON.stringify({ upTo }) : undefined;
  apiFetch(`/api/rooms/${roomId}/read`, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body,
  }).catch(() => {});
}
function latestVisiblePostTs(roomId) {
  if (roomId !== currentRoomId) return 0;
  let max = 0;
  feed.querySelectorAll("section.post").forEach(el => {
    const ts = Number(el.dataset.ts || 0);
    if (ts > max) max = ts;
  });
  return max;
}
function markRoomReadSoon(roomId, force) {
  const now = Date.now();
  if (!force && now - lastReadPing < 5000) return;
  lastReadPing = now;
  markRoomRead(roomId, latestVisiblePostTs(roomId));
}

function setRoomReadState(roomId, userId, upTo) {
  if (!roomId || !userId) return;
  const ts = Number(upTo) || 0;
  const room = (roomReadState[roomId] = roomReadState[roomId] || {});
  if (ts > (room[userId] || 0)) room[userId] = ts;
}
function roomSeenByOther(roomId, ts) {
  const state = roomReadState[roomId] || {};
  for (const [uid, seenAt] of Object.entries(state)) {
    if (uid !== currentUserId && Number(seenAt) >= Number(ts)) return true;
  }
  return false;
}
function applyReadReceipts(roomId) {
  if (!roomId || roomId !== currentRoomId) return;
  const show = RECEIPTS_ON && notifPrefs.read_receipts !== false;
  feed.querySelectorAll("section.post.own:not([data-pending=\"1\"])").forEach(section => {
    const ticks = section.querySelector(".post-ticks");
    if (!ticks) return;
    const seen = show && roomSeenByOther(roomId, Number(section.dataset.ts || 0));
    ticks.textContent = (show && seen) ? "\u2713\u2713" : "\u2713";
    ticks.classList.toggle("seen", !!(show && seen));
  });
}

function clearTyping(roomId, userId) {
  const room = typingTimers[roomId];
  if (!room) return;
  if (userId) {
    clearTimeout(room[userId]);
    delete room[userId];
  } else {
    Object.values(room).forEach(clearTimeout);
    typingTimers[roomId] = {};
  }
  renderTypingStatus(roomId);
}
function renderTypingStatus(roomId) {
  if (!typingStatus) return;
  if (roomId !== currentRoomId) { typingStatus.textContent = ""; typingStatus.classList.remove("show"); return; }
  const ids = Object.keys((typingTimers[roomId] || {})).filter((v, i, a) => a.indexOf(v) === i);
  if (!ids.length) { typingStatus.textContent = ""; typingStatus.classList.remove("show"); return; }
  const names = ids.map(id => {
    const m = (roomMembersState[roomId] || []).find(x => x.userId === id);
    return m && m.name ? m.name : null;
  }).filter(Boolean);
  if (names.length === 1) typingStatus.textContent = `${names[0]} is typing...`;
  else if (names.length === 2) typingStatus.textContent = `${names[0]} and ${names[1]} are typing...`;
  else if (names.length > 2) typingStatus.textContent = "Several people are typing...";
  else typingStatus.textContent = "Someone is typing...";
  typingStatus.classList.add("show");
}
function noteTyping(roomId, userId) {
  if (!TYPING_ON || !roomId || !userId || userId === currentUserId) return;
  const room = (typingTimers[roomId] = typingTimers[roomId] || {});
  clearTimeout(room[userId]);
  room[userId] = setTimeout(() => clearTyping(roomId, userId), 3000);
  renderTypingStatus(roomId);
}
async function sendTyping() {
  if (!TYPING_ON || !currentRoomId) return;
  const now = Date.now();
  if (now - lastTypingSent < 2000) return;
  lastTypingSent = now;
  try { await apiFetch(`/api/rooms/${currentRoomId}/typing`, { method: "POST" }); } catch (_) {}
}

async function switchRoom(roomId) {
  if (roomId === currentRoomId) return;
  if (currentRoomId) markRoomRead(currentRoomId, latestVisiblePostTs(currentRoomId));
  clearTyping(currentRoomId);
  currentRoomId = roomId;
  feedEpoch++;
  clearFeed();
  pinnedPosts = [];
  renderPinBanner();
  if (roomId) { const r = roomById(roomId); if (r) r.unread = 0; markRoomReadSoon(roomId, true); loadRoomReadState(roomId); }
  else { publicUnread = 0; if (typingStatus) { typingStatus.textContent = ""; typingStatus.classList.remove("show"); } }
  renderRoomsBar();
  if (roomId && SECRET_ROOMS_ON) refreshSecretRoomState(roomId).catch(() => {});
  restoreDraft();
  renderCachedFeed(roomId);
  await renderPendingPosts();
  await syncFeed();
  await loadPosts();
  if (roomId) {
    applyReadReceipts(roomId);
    loadRoomPins().catch(() => {});
  } else {
    renderPinBanner();
  }
}

function openRoomsModal() {
  if (roomsError) roomsError.textContent = "";
  if (roomsOverlay) roomsOverlay.style.display = "flex";
  if (roomNameInput) roomNameInput.focus();
}
function closeRoomsModal() { if (roomsOverlay) roomsOverlay.style.display = "none"; }
function closeRoomInfo() { if (roomInfoOverlay) roomInfoOverlay.style.display = "none"; roomInfoOpen = false; }

async function createRoom() {
  const name = (roomNameInput?.value || "").trim();
  if (name.length < 2) { if (roomsError) roomsError.textContent = "Room name must be 2-40 characters."; return; }
  const secretToggle = document.getElementById("room-secret-toggle");
  const wantSecret = !!(SECRET_ROOMS_ON && secretToggle && secretToggle.checked);
  if (wantSecret) {
    const ok = confirm("Create a secret room?\n\nMessages will be end-to-end encrypted on your devices. If you reset your password with a recovery code and do not have a key backup or another trusted device, secret-room messages may become permanently unreadable on a new device.");
    if (!ok) return;
  }
  roomCreateBtn.disabled = true; roomsError.textContent = "";
  try {
    if (wantSecret) await ensureE2eeReady();
    const res = await apiFetch("/api/rooms", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ name, mode: wantSecret ? "secret" : "normal" }) });
    const data = await parseJsonSafe(res);
    if (!res.ok) { roomsError.textContent = (data && data.error) || "Could not create the room."; return; }
    myRooms.push(data.room);
    if (wantSecret && data.room && data.room.id) {
      await createSecretRoomKey(data.room.id);
    }
    if (roomNameInput) roomNameInput.value = "";
    if (secretToggle) secretToggle.checked = false;
    closeRoomsModal();
    await switchRoom(data.room.id);
    openRoomInfo();
    if (wantSecret) openE2eeBackupModal("backup").catch(() => {});
  } catch (e) { console.error("createRoom failed", e); roomsError.textContent = "Could not create the room."; }
  finally { roomCreateBtn.disabled = false; }
}

async function joinRoom(code, fromLink) {
  const clean = String(code || "").trim();
  if (!clean) { if (roomsError) roomsError.textContent = "Enter an invite code."; return; }
  roomJoinBtn.disabled = true; if (roomsError) roomsError.textContent = "";
  try {
    const res = await apiFetch("/api/rooms/join", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ code: clean }) });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      const msg = (data && data.error) || "Could not join the room.";
      if (fromLink) showToast(msg); else if (roomsError) roomsError.textContent = msg;
      return;
    }
    const existing = myRooms.find(r => r.id === data.room.id);
    if (existing) Object.assign(existing, data.room); else myRooms.push(data.room);
    if (roomCodeInput) roomCodeInput.value = "";
    closeRoomsModal();
    await switchRoom(data.room.id);
    showToast(`Joined ${data.room.name}.`);
  } catch (_) {
    const msg = "Could not join the room.";
    if (fromLink) showToast(msg); else if (roomsError) roomsError.textContent = msg;
  } finally { roomJoinBtn.disabled = false; }
}

async function handleDeepLinks() {
  const p = new URLSearchParams(location.search);
  const code = p.get("join");
  const room = p.get("room");
  if (!code && !room) return;
  // keep ?n= handled already? we removed n earlier; preserve none
  p.delete("join"); p.delete("room");
  const q = p.toString();
  history.replaceState(null, "", location.pathname + (q ? "?" + q : "") + location.hash);
  if (code) {
    if (confirm("Join the room from this invite link?")) await joinRoom(code, true);
  } else if (room && roomById(room)) {
    await switchRoom(room);
  }
}

// ── E2EE secret rooms (Phase 5 hardening) ───────────────────
let e2eeReady = false;
const e2eeGranted = new Map();       // roomId -> Set("userId:deviceId")
const e2eeKeyHistory = new Map();    // "roomId:keyId" -> raw room key
const e2eeUndecrypted = new Map();   // postId -> encrypted post awaiting key access
const e2eeRefreshing = new Set();
const e2eeLastRequest = new Map();

function currentSecretKey(roomId) { return e2eeRoomKeys.get(roomId) || null; }
function archiveE2eeKey(roomId, keyId, rawKey) {
  if (roomId && keyId && rawKey) e2eeKeyHistory.set(`${roomId}:${keyId}`, rawKey);
}
function archivedE2eeKey(roomId, keyId) {
  return keyId ? (e2eeKeyHistory.get(`${roomId}:${keyId}`) || null) : null;
}
function isSecretRoom(roomId) {
  const r = roomById(roomId);
  return !!(r && r.mode === "secret");
}

async function ensureE2eeReady() {
  if (!SECRET_ROOMS_ON || e2eeReady || !window.WalltapE2EE) return e2eeReady;
  try {
    const rec = await window.WalltapE2EE.ensureDeviceKeypair();
    const res = await apiFetch("/api/e2ee/keys", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: window.WalltapE2EE.getDeviceId(), publicJwk: rec.publicJwk })
    });
    if (!res.ok) return false;
    e2eeReady = true;
  } catch (e) { console.error("E2EE init failed:", e); }
  return e2eeReady;
}

async function e2eeKeyState(roomId) {
  const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/keys?deviceId=${encodeURIComponent(window.WalltapE2EE.getDeviceId())}`);
  if (!res.ok) return null;
  return parseJsonSafe(res).catch(() => null);
}

async function ensureRoomKey(roomId, force = false) {
  if (!SECRET_ROOMS_ON || !roomId || !window.WalltapE2EE) return null;
  const cached = e2eeRoomKeys.get(roomId);
  if (cached && !force) return cached;
  await ensureE2eeReady();
  const state = await e2eeKeyState(roomId);
  if (!state || !state.activeKeyId) return null;
  const deviceId = window.WalltapE2EE.getDeviceId();
  const wraps = Array.isArray(state.wraps) ? state.wraps : [];
  const wrap = wraps.find(w => (w.key_id || w.keyId) === state.activeKeyId && w.recipient_device_id === deviceId)
    || wraps.find(w => (w.key_id || w.keyId) === state.activeKeyId);
  if (!wrap) return null;
  const rec = await window.WalltapE2EE.ensureDeviceKeypair();
  try {
    const rawKey = await window.WalltapE2EE.unwrapRoomKey(wrap, rec.privateJwk);
    const entry = { keyId: state.activeKeyId, key: rawKey };
    archiveE2eeKey(roomId, entry.keyId, rawKey);
    e2eeRoomKeys.set(roomId, entry);
    return entry;
  } catch (_) {
    return null;
  }
}

async function createSecretRoomKey(roomId) {
  await ensureE2eeReady();
  const deviceId = window.WalltapE2EE.getDeviceId();
  const rec = await window.WalltapE2EE.ensureDeviceKeypair();
  const roomKey = await window.WalltapE2EE.createRoomKey();
  const keyId = window.WalltapE2EE.newKeyId();
  const wrapped = await window.WalltapE2EE.wrapRoomKey(roomKey, rec.publicJwk);
  const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/keys`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      activate: true, senderDeviceId: deviceId,
      wraps: [{ keyId, recipientUserId: currentUserId, recipientDeviceId: deviceId, ...wrapped }]
    })
  });
  if (!res.ok) throw new Error("Failed to store room key");
  archiveE2eeKey(roomId, keyId, roomKey);
  e2eeRoomKeys.set(roomId, { keyId, key: roomKey });
  e2eeGranted.set(roomId, new Set([`${currentUserId}:${deviceId}`]));
  return { keyId, key: roomKey };
}

async function memberPublicKeys(roomId) {
  const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/member-keys`);
  if (!res.ok) return [];
  const data = await parseJsonSafe(res).catch(() => ({}));
  return Array.isArray(data.keys) ? data.keys : [];
}

async function grantSecretRoomKeys(roomId, state) {
  const entry = currentSecretKey(roomId);
  if (!entry || !state || !state.activeKeyId || entry.keyId !== state.activeKeyId) return;
  const keys = await memberPublicKeys(roomId);
  if (!keys.length) return;
  if (!e2eeGranted.has(roomId)) e2eeGranted.set(roomId, new Set());
  const granted = e2eeGranted.get(roomId);
  const missing = keys.filter(k => !granted.has(`${k.user_id}:${k.device_id}`));
  if (!missing.length) return;
  const wraps = [];
  for (const k of missing) {
    const wrapped = await window.WalltapE2EE.wrapRoomKey(entry.key, k.public_jwk);
    wraps.push({
      keyId: entry.keyId, recipientUserId: k.user_id, recipientDeviceId: k.device_id, ...wrapped
    });
  }
  const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/keys`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ senderDeviceId: window.WalltapE2EE.getDeviceId(), keyId: entry.keyId, wraps })
  });
  if (res.ok) {
    // Only mark wraps as granted when the server still has the same active key.
    const after = await e2eeKeyState(roomId).catch(() => null);
    if (!after || after.activeKeyId === entry.keyId) {
      for (const k of missing) granted.add(`${k.user_id}:${k.device_id}`);
    }
  }
}

async function rotateSecretRoomKey(roomId, state) {
  const entry = currentSecretKey(roomId);
  if (!entry || !state || !state.rotationNeeded || entry.keyId !== state.activeKeyId) return;
  const room = roomById(roomId);
  if (!room || room.role !== "owner") return;
  const keys = await memberPublicKeys(roomId);
  if (!keys.length) return;
  const newKey = await window.WalltapE2EE.createRoomKey();
  const newKeyId = window.WalltapE2EE.newKeyId();
  const wraps = [];
  for (const k of keys) {
    const wrapped = await window.WalltapE2EE.wrapRoomKey(newKey, k.public_jwk);
    wraps.push({ keyId: newKeyId, recipientUserId: k.user_id, recipientDeviceId: k.device_id, ...wrapped });
  }
  if (!wraps.some(w => w.recipientUserId === currentUserId)) {
    const rec = await window.WalltapE2EE.ensureDeviceKeypair();
    const wrapped = await window.WalltapE2EE.wrapRoomKey(newKey, rec.publicJwk);
    wraps.push({
      keyId: newKeyId, recipientUserId: currentUserId, recipientDeviceId: window.WalltapE2EE.getDeviceId(), ...wrapped
    });
  }
  const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/rotate`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ newKeyId, senderDeviceId: window.WalltapE2EE.getDeviceId(), wraps })
  });
  if (!res.ok) return;
  archiveE2eeKey(roomId, newKeyId, newKey);
  e2eeRoomKeys.set(roomId, { keyId: newKeyId, key: newKey });
  e2eeGranted.set(roomId, new Set(wraps.map(w => `${w.recipientUserId}:${w.recipientDeviceId}`)));
  showToast("Encryption key rotated for this room.");
}

async function refreshSecretRoomState(roomId) {
  if (!SECRET_ROOMS_ON || !roomId || !isSecretRoom(roomId) || !window.WalltapE2EE) return;
  if (e2eeRefreshing.has(roomId)) return;
  e2eeRefreshing.add(roomId);
  try {
    if (!(await ensureE2eeReady())) return;
    const state = await e2eeKeyState(roomId);
    if (!state) return;
    if (state.rotationNeeded) {
      if (!currentSecretKey(roomId)) await ensureRoomKey(roomId, true);
      await rotateSecretRoomKey(roomId, state);
    }
    const entry = await ensureRoomKey(roomId);
    if (entry) {
      await grantSecretRoomKeys(roomId, state);
      await retryUndecryptedPosts(roomId);
    } else {
      const last = e2eeLastRequest.get(roomId) || 0;
      if (Date.now() - last > 10_000) {
        e2eeLastRequest.set(roomId, Date.now());
        await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/key-request`, { method: "POST" }).catch(() => {});
      }
    }
    updateE2eeRoomStatus(roomId);
  } catch (_) {} finally {
    e2eeRefreshing.delete(roomId);
  }
}

function updateE2eeRoomStatus(roomId) {
  const box = document.getElementById("e2ee-room-box");
  const status = document.getElementById("e2ee-room-status");
  if (!box || !status) return;
  const secret = isSecretRoom(roomId);
  box.style.display = (SECRET_ROOMS_ON && secret) ? "" : "none";
  if (!secret) return;
  const hasKey = !!currentSecretKey(roomId);
  status.textContent = hasKey
    ? "Active. Messages are encrypted on this device. Save a backup before resetting your password."
    : "Waiting for key access — an existing member on another device must grant you the room key.";
  if (roomInfoExport) roomInfoExport.style.display = (EXPORT_ON && !secret) ? "" : "none";
  if (roomInfoGroupCall) roomInfoGroupCall.style.display = GROUP_CALLS_ON ? "" : "none";
}

async function encryptOutgoing(roomId, text, postId) {
  const entry = await ensureRoomKey(roomId);
  if (!entry) throw new Error("Missing room key. Waiting for another member to grant access.");
  const aad = window.WalltapE2EE.aadForPost({
    encVersion: 1, roomId, keyId: entry.keyId, id: postId, authorId: currentUserId
  });
  const env = await window.WalltapE2EE.encryptText(entry.key, text, aad);
  return { ciphertext: env.ciphertext, nonce: env.nonce, key_id: entry.keyId, enc_version: env.encVersion };
}

async function decryptPostForDisplay(post) {
  if (!post || !post.encrypted) return post;
  if (!SECRET_ROOMS_ON || !window.WalltapE2EE || !post.roomId) { post.text = "🔒 Encrypted message"; return post; }
  try {
    let key = archivedE2eeKey(post.roomId, post.keyId)
      || (currentSecretKey(post.roomId) && currentSecretKey(post.roomId).keyId === post.keyId ? currentSecretKey(post.roomId).key : null);
    if (!key) {
      const entry = await ensureRoomKey(post.roomId);
      if (entry && entry.keyId === post.keyId) key = entry.key;
    }
    if (!key) {
      post.text = "🔒 Encrypted message (key not available on this device)";
      e2eeUndecrypted.set(post.id, post);
      return post;
    }
    post.text = await window.WalltapE2EE.decryptText(key, post, window.WalltapE2EE.aadForPost(post));
    e2eeUndecrypted.delete(post.id);
  } catch (_) {
    post.text = "🔒 Encrypted message (cannot decrypt on this device)";
    e2eeUndecrypted.set(post.id, post);
  }
  return post;
}

async function retryUndecryptedPosts(roomId) {
  if (!e2eeUndecrypted.size) return;
  for (const [id, post] of [...e2eeUndecrypted]) {
    if (post.roomId !== roomId) continue;
    await decryptPostForDisplay(post);
    const el = feed.querySelector(`[data-id="${CSS.escape(id)}"] .post-text`);
    if (el && !post.text.startsWith("🔒")) el.textContent = post.text;
  }
}

async function decryptPostsForDisplay(posts) {
  if (!Array.isArray(posts)) return posts;
  for (const p of posts) await decryptPostForDisplay(p);
  return posts;
}

async function openE2eeBackupModal(mode) {
  const overlay = document.getElementById("e2ee-backup-overlay");
  const title = document.getElementById("e2ee-backup-title");
  const help = document.getElementById("e2ee-backup-help");
  const text = document.getElementById("e2ee-backup-text");
  const download = document.getElementById("e2ee-backup-download");
  const apply = document.getElementById("e2ee-backup-apply");
  const err = document.getElementById("e2ee-backup-err");
  if (!overlay || !text) return;
  err.textContent = "";
  if (mode === "backup") {
    title.textContent = "Encryption backup key";
    help.textContent = "Save this private key somewhere safe. If you reset your password with a recovery code, you can restore access to your secret rooms on a new device with this backup. Anyone with this backup can read your secret-room messages.";
    text.value = await window.WalltapE2EE.exportBackup();
    text.readOnly = true;
    download.style.display = "";
    apply.textContent = "Copy";
    apply.onclick = async () => {
      try { await navigator.clipboard.writeText(text.value); err.textContent = "Copied to clipboard."; }
      catch (_) { text.select(); err.textContent = "Select and copy the key above."; }
    };
  } else {
    title.textContent = "Restore encryption backup";
    help.textContent = "Paste your Walltap encryption backup key. This restores this device's identity so existing secret-room key wraps addressed to it can be decrypted.";
    text.value = "";
    text.readOnly = false;
    download.style.display = "none";
    apply.textContent = "Restore";
    apply.onclick = async () => {
      try {
        await window.WalltapE2EE.importBackup(text.value);
        e2eeReady = false;
        e2eeRoomKeys.clear();
        e2eeGranted.clear();
        await ensureE2eeReady();
        await refreshSecretRoomState(currentRoomId);
        overlay.style.display = "none";
        showToast("Encryption backup restored.");
      } catch (e) { err.textContent = e.message || "Invalid backup."; }
    };
  }
  overlay.style.display = "flex";
}

// ── Group calls (LiveKit, room-scoped) ──────────────────────
let groupCallRoom = null;
let groupCallLocalTracks = [];
let groupCallAudioEnabled = true;
let groupCallVideoEnabled = true;

function setGroupCallStatus(msg) { if (groupCallStatus) groupCallStatus.textContent = msg; }

async function ensureLiveKitClient() {
  if (window.LivekitClient) return window.LivekitClient;
  await new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/livekit-client/dist/livekit-client.umd.min.js";
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error("load failed"));
    document.head.appendChild(s);
  });
  if (!window.LivekitClient) throw new Error("LiveKit unavailable");
  return window.LivekitClient;
}

function clearGroupCallGrid() { if (groupCallGrid) groupCallGrid.textContent = ""; }

function renderGroupParticipantTile(identity, label, track, kind) {
  if (!groupCallGrid) return;
  let tile = groupCallGrid.querySelector(`[data-lk-id="${CSS.escape(identity)}"][data-lk-kind="${kind}"]`);
  if (!track) {
    if (tile) tile.remove();
    return;
  }
  if (!tile) {
    tile = document.createElement("div");
    tile.dataset.lkId = identity;
    tile.dataset.lkKind = kind;
    tile.style.cssText = "position:relative;background:#073642;border-radius:10px;overflow:hidden;min-height:160px;display:flex;align-items:center;justify-content:center;";
    const meta = document.createElement("div");
    meta.className = "lk-meta";
    meta.style.cssText = "position:absolute;left:8px;bottom:8px;background:rgba(0,0,0,.55);color:#fff;padding:2px 8px;border-radius:999px;font-size:12px;";
    meta.textContent = label;
    tile.appendChild(meta);
    groupCallGrid.appendChild(tile);
  }
  const meta = tile.querySelector(".lk-meta");
  if (meta) meta.textContent = label;
  if (kind === "video") {
    let video = tile.querySelector("video");
    if (!video) {
      video = document.createElement("video");
      video.autoplay = true; video.playsInline = true;
      video.muted = identity === String(currentUserId);
      video.style.cssText = "width:100%;height:100%;object-fit:cover;display:block;";
      tile.insertBefore(video, tile.firstChild);
    }
    track.attach(video);
  } else {
    let audio = tile.querySelector("audio");
    if (!audio) {
      audio = document.createElement("audio");
      audio.autoplay = true;
      audio.style.display = "none";
      tile.appendChild(audio);
    }
    track.attach(audio);
  }
}

function detachGroupParticipant(identity) {
  if (!groupCallGrid) return;
  groupCallGrid.querySelectorAll(`[data-lk-id="${CSS.escape(identity)}"]`).forEach(el => el.remove());
}

function wireGroupRoom(room, LK) {
  room
    .on(LK.RoomEvent.TrackSubscribed, (track, pub, participant) => {
      const name = participant.name || participant.identity || "user";
      renderGroupParticipantTile(participant.identity, name, track, track.kind === "video" ? "video" : "audio");
    })
    .on(LK.RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
      try { track.detach(); } catch (_) {}
      // remove only this kind
      if (groupCallGrid) {
        groupCallGrid.querySelectorAll(`[data-lk-id="${CSS.escape(participant.identity)}"][data-lk-kind="${track.kind === "video" ? "video" : "audio"}"]`).forEach(el => el.remove());
      }
    })
    .on(LK.RoomEvent.ParticipantDisconnected, (participant) => {
      detachGroupParticipant(participant.identity);
      setGroupCallStatus(`${room.remoteParticipants.size + 1} in call`);
    })
    .on(LK.RoomEvent.ParticipantConnected, () => {
      setGroupCallStatus(`${room.remoteParticipants.size + 1} in call`);
    })
    .on(LK.RoomEvent.Disconnected, () => {
      setGroupCallStatus("Disconnected.");
    });
}

async function joinGroupCall() {
  if (!GROUP_CALLS_ON) { showToast("Group calls are not available."); return; }
  const r = currentRoom();
  if (!r) { showToast("Open a room first."); return; }
  if (groupCallRoom) { if (groupCallOverlay) groupCallOverlay.style.display = "flex"; return; }
  if (groupCallTitle) groupCallTitle.textContent = `Group call — ${r.name}`;
  if (groupCallOverlay) { groupCallOverlay.style.display = "flex"; groupCallOverlay.setAttribute("aria-hidden", "false"); }
  clearGroupCallGrid();
  setGroupCallStatus("Connecting…");
  try {
    const res = await apiFetch("/api/livekit/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: r.id }),
    });
    const data = await parseJsonSafe(res).catch(() => ({}));
    if (!res.ok || !data || !data.token || !data.url) {
      setGroupCallStatus("Could not join group call.");
      return;
    }
    const LK = await ensureLiveKitClient();
    const room = new LK.Room({ adaptiveStream: true, dynacast: true });
    wireGroupRoom(room, LK);
    await room.connect(data.url, data.token);
    groupCallRoom = room;
    groupCallAudioEnabled = true;
    groupCallVideoEnabled = true;

    // Publish local media (best effort).
    try {
      const tracks = await LK.createLocalTracks({ audio: true, video: true });
      groupCallLocalTracks = tracks;
      for (const t of tracks) {
        await room.localParticipant.publishTrack(t);
        const kind = t.kind === "video" ? "video" : "audio";
        renderGroupParticipantTile(room.localParticipant.identity, `${currentUser || "You"} (you)`, t, kind);
      }
    } catch (_) {
      // Try audio only.
      try {
        const tracks = await LK.createLocalTracks({ audio: true, video: false });
        groupCallLocalTracks = tracks;
        for (const t of tracks) {
          await room.localParticipant.publishTrack(t);
          renderGroupParticipantTile(room.localParticipant.identity, `${currentUser || "You"} (you)`, t, "audio");
        }
        groupCallVideoEnabled = false;
      } catch (_) {
        setGroupCallStatus("Connected (no mic/camera permission).");
      }
    }
    setGroupCallStatus(`${room.remoteParticipants.size + 1} in call`);
  } catch (err) {
    console.error("Group call join failed:", err);
    setGroupCallStatus("Could not join group call.");
  }
}

async function leaveGroupCall() {
  const room = groupCallRoom;
  groupCallRoom = null;
  for (const t of groupCallLocalTracks) { try { t.stop(); } catch (_) {} }
  groupCallLocalTracks = [];
  if (room) { try { await room.disconnect(); } catch (_) {} }
  clearGroupCallGrid();
  setGroupCallStatus("Not connected.");
  if (groupCallOverlay) { groupCallOverlay.style.display = "none"; groupCallOverlay.setAttribute("aria-hidden", "true"); }
}

function toggleGroupCallMute() {
  if (!groupCallRoom) return;
  groupCallAudioEnabled = !groupCallAudioEnabled;
  groupCallRoom.localParticipant.setMicrophoneEnabled(groupCallAudioEnabled).catch(() => {});
  if (groupCallMute) groupCallMute.textContent = groupCallAudioEnabled ? "Mute" : "Unmute";
}

function toggleGroupCallVideo() {
  if (!groupCallRoom) return;
  groupCallVideoEnabled = !groupCallVideoEnabled;
  groupCallRoom.localParticipant.setCameraEnabled(groupCallVideoEnabled).catch(() => {});
  if (groupCallVideo) groupCallVideo.textContent = groupCallVideoEnabled ? "Camera off" : "Camera on";
}

async function openRoomInfo() {
  const r = currentRoom();
  if (!r) return;
  roomInfoTitle.textContent = r.name;
  roomInfoCode.textContent = r.inviteCode || "";
  roomInfoRotate.style.display = r.role === "owner" ? "" : "none";
  roomInfoDelete.style.display = r.role === "owner" ? "" : "none";
  if (roomInfoGroupCall) roomInfoGroupCall.style.display = GROUP_CALLS_ON ? "" : "none";
  if (roomInfoExport) roomInfoExport.style.display = (EXPORT_ON && r.mode !== "secret") ? "" : "none";
  if (SECRET_ROOMS_ON && r.mode === "secret") refreshSecretRoomState(r.id).catch(() => {});
  updateE2eeRoomStatus(r.id);
  roomInfoError.textContent = "";
  roomInfoCopy.textContent = "Copy invite link";
  if (roomInfoMute) roomInfoMute.value = isRoomMuted(r.id) ?
    (r.mutedUntil && !/^9999-/.test(String(r.mutedUntil)) ? "until" : "always") : "off";
  if (roomInfoMute && roomInfoMute.querySelector('option[value="until"]')) {
    roomInfoMute.querySelector('option[value="until"]').textContent = r.mutedUntil ?
      `Muted until ${new Date(r.mutedUntil).toLocaleString()}` : "Muted";
  }
  roomInfoOverlay.style.display = "flex";
  roomInfoOpen = true;
  await refreshRoomMembers();
}

async function loadRoomReadState(roomId) {
  if (!roomId) return;
  try {
    const res = await apiFetch(`/api/rooms/${roomId}/members`);
    if (!res.ok) return;
    const data = await parseJsonSafe(res);
    const members = (data && data.members) || [];
    roomMembersState[roomId] = members;
    for (const m of members) setRoomReadState(roomId, m.userId, m.lastReadAt);
    if (roomId === currentRoomId) applyReadReceipts(roomId);
  } catch (_) {}
}

async function refreshRoomMembers() {
  const r = currentRoom(); if (!r) return;
  try {
    const res = await apiFetch(`/api/rooms/${r.id}/members`);
    if (!res.ok) return;
    const data = await parseJsonSafe(res);
    const members = (data && data.members) || [];
    roomMembersState[r.id] = members;
    for (const m of members) setRoomReadState(r.id, m.userId, m.lastReadAt);
    const meMember = members.find(m => m.userId === currentUserId);
    if (meMember && meMember.mutedUntil !== undefined) {
      r.mutedUntil = meMember.mutedUntil;
      r.muted = !!meMember.muted;
    }
    roomInfoMembers.textContent = "";
    for (const m of members) {
      const row = document.createElement("div");
      row.className = "room-member";
      const left = document.createElement("span");
      left.className = "room-member-meta";
      const nameEl = document.createElement("span");
      nameEl.textContent = m.name || "member";
      if (m.role === "owner") { const tag=document.createElement("span"); tag.className="tag"; tag.textContent="owner"; nameEl.appendChild(tag); }
      left.appendChild(nameEl);
      if (m.lastSeen) {
        const seen = document.createElement("span");
        seen.className = "room-member-lastseen";
        seen.textContent = `last seen ${m.lastSeen}`;
        left.appendChild(seen);
      }
      row.appendChild(left);
      if (r.role === "owner" && m.userId !== currentUserId) {
        const btn = document.createElement("button");
        btn.type="button"; btn.textContent="Remove";
        btn.addEventListener("click", async () => {
          if (!confirm(`Remove ${m.name} from ${r.name}?`)) return;
          const rr = await apiFetch(`/api/rooms/${r.id}/kick`, { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ userId: m.userId }) });
          if (rr.ok) refreshRoomMembers(); else showToast("Could not remove member.");
        });
        row.appendChild(btn);
      }
      roomInfoMembers.appendChild(row);
    }
  } catch (_) {}
}

async function setRoomMute(duration) {
  const r = currentRoom(); if (!r || duration === "until") return;
  const body = duration === "off" ? { muted: false } : { duration };
  try {
    const res = await apiFetch(`/api/rooms/${r.id}/mute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      if (roomInfoError) roomInfoError.textContent = (data && data.error) || "Could not update mute setting.";
      if (roomInfoMute) roomInfoMute.value = isRoomMuted(r.id) ? "always" : "off";
      return;
    }
    r.mutedUntil = data.mutedUntil;
    r.muted = !!data.muted;
    if (roomInfoError) roomInfoError.textContent = "";
    renderRoomsBar();
  } catch (_) {
    if (roomInfoError) roomInfoError.textContent = "Could not update mute setting.";
  }
}

async function rotateInvite() {
  const r = currentRoom(); if (!r) return;
  if (!confirm("Make a new invite code? The old code/link will stop working.")) return;
  const res = await apiFetch(`/api/rooms/${r.id}/rotate-code`, { method:"POST" });
  const data = await parseJsonSafe(res);
  if (!res.ok) { roomInfoError.textContent = (data && data.error) || "Could not change code."; return; }
  r.inviteCode = data.inviteCode;
  roomInfoCode.textContent = r.inviteCode;
}

async function leaveCurrentRoom() {
  const r = currentRoom(); if (!r) return;
  if (!confirm(`Leave ${r.name}?`)) return;
  const res = await apiFetch(`/api/rooms/${r.id}/leave`, { method:"POST" });
  if (!res.ok) { roomInfoError.textContent = "Could not leave room."; return; }
  myRooms = myRooms.filter(x => x.id !== r.id);
  closeRoomInfo();
  currentRoomId = null; feedEpoch++; clearFeed(); renderRoomsBar(); await loadPosts();
  showToast(`You left ${r.name}.`);
}

async function deleteCurrentRoom() {
  const r = currentRoom(); if (!r) return;
  if (!confirm(`Delete ${r.name} for everyone? Its messages will be erased.`)) return;
  const res = await apiFetch(`/api/rooms/${r.id}`, { method:"DELETE" });
  if (!res.ok) { roomInfoError.textContent = "Could not delete room."; return; }
  myRooms = myRooms.filter(x => x.id !== r.id);
  closeRoomInfo();
  currentRoomId = null; feedEpoch++; clearFeed(); renderRoomsBar(); await loadPosts();
  showToast(`${r.name} was deleted.`);
}

function dropRoom(roomId, message) {
  const was = roomById(roomId);
  myRooms = myRooms.filter(r => r.id !== roomId);
  if (currentRoomId === roomId) { currentRoomId = null; feedEpoch++; clearFeed(); loadPosts(); }
  closeRoomInfo();
  renderRoomsBar();
  if (message || was) showToast(message || `You left ${was ? was.name : "the room"}.`);
}

async function handleRoomActivity(payload) {
  if (!payload || !payload.roomId) return;
  const room = roomById(payload.roomId);
  if (payload.kind === "kicked") {
    if (room && payload.userId === currentUserId) dropRoom(payload.roomId, `You were removed from ${room.name}.`);
    return;
  }
  if (!room) return;
  if (["member-joined", "key-grant-needed", "keys-updated", "key-rotated", "key-rotation-needed"].includes(payload.kind)) {
    if (room.mode === "secret") {
      e2eeRoomKeys.delete(payload.roomId);
      refreshSecretRoomState(payload.roomId).catch(() => {});
    }
  }
  if (payload.kind === "created") {
    if (localIds.has(payload.postId)) { localIds.delete(payload.postId); return; }
    if (payload.roomId !== currentRoomId) {
      if (!isRoomMuted(payload.roomId)) room.unread = Math.min(99, (room.unread || 0) + 1);
      renderRoomsBar();
      return;
    }
    if (feed.querySelector(`[data-id="${payload.postId}"]`)) return;
    const epoch = feedEpoch;
    try {
      const res = await apiFetch(`/api/posts/${payload.postId}`);
      if (!res.ok) return;
      const post = await decryptPostForDisplay(await parseJsonSafe(res));
      if (epoch !== feedEpoch || currentRoomId !== payload.roomId) return;
      appendPost(createPostElement(post));
      if (document.visibilityState === "visible") markRoomReadSoon(payload.roomId);
      applyReadReceipts(payload.roomId);
    } catch (_) {}
  } else if (payload.kind === "read") {
    if (payload.userId && payload.userId !== currentUserId) clearTyping(payload.roomId, payload.userId);
    setRoomReadState(payload.roomId, payload.userId, payload.upTo);
    applyReadReceipts(payload.roomId);
  } else if (payload.kind === "typing") {
    noteTyping(payload.roomId, payload.userId);
  } else if (payload.kind === "reaction" || payload.kind === "edited") {
    if (payload.roomId !== currentRoomId || !payload.postId) return;
    if (feed.querySelector(`[data-id="${CSS.escape(payload.postId)}"]`)) {
      try {
        const res = await apiFetch(`/api/posts/${payload.postId}`);
        if (!res.ok) return;
        const post = await decryptPostForDisplay(await parseJsonSafe(res));
        const section = feed.querySelector(`[data-id="${CSS.escape(payload.postId)}"]`);
        if (section) { section.replaceWith(createPostElement(post)); applyReadReceipts(payload.roomId); }
      } catch (_) {}
    }
  } else if (payload.kind === "deleted") {
    if (payload.roomId !== currentRoomId) return;
    const section = feed.querySelector(`[data-id="${payload.postId}"]`);
    if (section) { section.classList.add("erasing"); setTimeout(() => { section.remove(); rebuildDecorations(); syncEmptyState(); }, 230); }
    if (PINS_ON && payload.postId) {
      const before = pinnedPosts.length;
      pinnedPosts = pinnedPosts.filter(p => p.id !== payload.postId);
      if (pinnedPosts.length !== before) renderPinBanner();
    }
  } else if (payload.kind === "pinned" || payload.kind === "unpinned") {
    if (payload.roomId !== currentRoomId) return;
    if (PINS_ON) loadRoomPins().catch(() => {});
  } else if (payload.kind === "room-deleted") {
    dropRoom(payload.roomId, `${room.name} was deleted.`);
  } else if (payload.kind === "owner-changed" || payload.kind === "member-joined") {
    loadRooms();
    if (roomInfoOpen && currentRoomId === payload.roomId) refreshRoomMembers();
  }
}

function clearRecUi() {
  micBtn.classList.remove("recording");
  if (recTimer) { clearInterval(recTimer); recTimer = null; }
  recStatus.classList.remove("show");
  stopWaveform();
  updateSendBtn();
}


// ── Composer event listeners ──────────────────────────────────
postBtn.addEventListener("click", submitPost);
if (!VOICE_NOTES_ON && micBtn) micBtn.style.display = "none";
let recStartX = 0, recStartY = 0;
micBtn.addEventListener("pointerdown", (e) => {
  if (!VOICE_NOTES_ON) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  if (recorder || pendingVoiceBlob) return;
  recPointerStart = Date.now();
  recHoldStarted = true;
  recStartX = e.clientX; recStartY = e.clientY;
  startRecording();
});
document.addEventListener("pointerup", () => {
  if (!recHoldStarted) return;
  recHoldStarted = false;
  recSuppressClick = true; // the following click belongs to this pointer gesture
  if (recorder && Date.now() - recPointerStart >= 450) stopRecording();
});
document.addEventListener("pointercancel", () => {
  if (!recHoldStarted) return;
  recHoldStarted = false;
  if (recorder) stopRecording({ cancel: true });
});
document.addEventListener("pointermove", (e) => {
  if (!recorder || !recHoldStarted) return;
  if (e.clientX - recStartX < -90 || Math.abs(e.clientY - recStartY) > 110) {
    stopRecording({ cancel: true });
    showToast("Recording cancelled.");
  }
});
micBtn.addEventListener("click", () => {
  if (recSuppressClick) { recSuppressClick = false; return; }
  toggleMic();
});
if (recCancelBtn) recCancelBtn.addEventListener("click", () => {
  if (!recorder) return;
  stopRecording({ cancel: true });
  showToast("Recording cancelled.");
});
if (voiceSend) voiceSend.addEventListener("click", () => {
  if (!pendingVoiceFile) return;
  addAttachment(pendingVoiceFile);
  closeVoicePreview();
  submitPost();
});
if (voiceDiscard) voiceDiscard.addEventListener("click", closeVoicePreview);
loadOlderBtn.addEventListener("click", loadOlderPosts);


input.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    submitPost();
  }
});

fileInput.addEventListener("change", () => {
  [...fileInput.files].forEach(f => addAttachment(f));
  fileInput.value = "";
  fileLabel.classList.toggle("has-file", attachments.length > 0);
});

document.addEventListener("paste", e => {
  if (authOverlay.classList.contains("hidden") === false) return;
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  let added = 0;
  for (const item of items) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) { addAttachment(file); added++; }
  }
  if (added > 0) e.preventDefault();
});

let dragDepth = 0;
function hasFiles(types) {
  return types && Array.prototype.indexOf.call(types, "Files") !== -1;
}
document.addEventListener("dragenter", e => {
  if (!hasFiles(e.dataTransfer && e.dataTransfer.types)) return;
  if (authOverlay.classList.contains("hidden") === false) return;
  e.preventDefault();
  dragDepth++;
  dropOverlay.classList.add("show");
});
document.addEventListener("dragover", e => {
  if (!hasFiles(e.dataTransfer && e.dataTransfer.types)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
});
document.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.remove("show");
});
document.addEventListener("drop", e => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.remove("show");
  if (authOverlay.classList.contains("hidden") === false) return;
  if (e.dataTransfer && e.dataTransfer.files) {
    [...e.dataTransfer.files].forEach(f => addAttachment(f));
  }
});

input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 130) + "px";
  updateSendBtn();
  saveDraft();
  if (input.value.trim()) sendTyping();
});


// ── Auth helpers ──────────────────────────────────────────────

// Accounts are username-first. Supabase Auth is email-only, so a username is
// mapped onto a synthetic address in a domain that can never receive mail
// (no MX record). Real emails typed by legacy users are passed through
// untouched, so existing accounts keep working. Because a synthetic address
// has no inbox, recovery for those accounts is admin-mediated — see
// walltap-admin/netlify/functions/send-reset.js.
const USERNAME_DOMAIN = "walltap.local";
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,39}$/;

function normaliseLogin(raw) {
  const value = String(raw || "").trim();
  if (!value) return { error: "Enter your username." };
  if (value.includes("@")) {
    const email = value.toLowerCase();
    return {
      email,
      username: email.split("@")[0],
      // Catch someone pasting the synthetic address itself (the admin
      // dashboard shows these), which would otherwise be treated as a real
      // inbox and silently dead-end on the reset path.
      synthetic: email.endsWith(`@${USERNAME_DOMAIN}`)
    };
  }
  const username = value.toLowerCase();
  if (!USERNAME_RE.test(username)) {
    return { error: "Usernames are 3-40 characters: letters, numbers, dot, dash or underscore." };
  }
  return { email: `${username}@${USERNAME_DOMAIN}`, username, synthetic: true };
}

function displayNameOf(user) {
  const md = user.user_metadata || {};
  return md.display_name || md.username || (user.email || "").split("@")[0] || "user";
}

function applySession(session) {
  const nextId = session && session.user ? session.user.id : null;
  if (nextId !== currentUserId) {
    feedEpoch++;
    clearFeed();
    lastSyncAt = 0;
    if (nextId && window.WalltapOutbox) WalltapOutbox.prune({ userId: nextId }).catch(() => {});
  }
  if (session && session.user) {
    accessToken   = session.access_token || null;
    currentUserId = nextId;
    currentUser   = displayNameOf(session.user);
    if (notifyBtn) notifyBtn.style.display = "";
    if (starredBtn) starredBtn.style.display = MESSAGE_MENU_ON ? "" : "none";
  } else {
    accessToken   = null;
    currentUserId = null;
    currentUser   = null;
    if (notifyBtn) notifyBtn.style.display = "none";
    if (starredBtn) starredBtn.style.display = "none";
  }
}

function setMainAuthVisible(v) {
  authSubtitle.classList.toggle("hidden", !v);
  authEmail.classList.toggle("hidden", !v);
  authPass.classList.toggle("hidden", !v);
  authBtn.classList.toggle("hidden", !v);
  authError.classList.toggle("hidden", !v);
  authToggle.classList.toggle("hidden", !v);
  authForgot.classList.toggle("hidden", !v);
}

function syncAuthToggle() {
  authBtn.textContent    = isLogin ? "Sign in" : "Create account";
  authToggle.textContent = isLogin ? "No account? Create one" : "Already have an account? Sign in";
  authPass.setAttribute("autocomplete", isLogin ? "current-password" : "new-password");
}

function showSignInForm() {
  resetPanel.classList.add("hidden");
  if (recoveryCodePanel) recoveryCodePanel.classList.add("hidden");
  setMainAuthVisible(true);
  resetError.textContent = "";
}

function showResetRequest() {
  resetPanel.classList.remove("hidden");
  setMainAuthVisible(false);
  resetRequestGroup.classList.remove("hidden");
  recoveryPanel.classList.add("hidden");
  if (recoveryCodePanel) recoveryCodePanel.classList.add("hidden");
  if (resetUseCode) resetUseCode.classList.remove("hidden");
  resetNote.textContent = "Enter your username and we'll tell you how to get back in.";
  resetError.textContent = "";
}

function showRecoveryCodePanel() {
  resetPanel.classList.remove("hidden");
  setMainAuthVisible(false);
  resetRequestGroup.classList.add("hidden");
  recoveryPanel.classList.add("hidden");
  if (recoveryCodePanel) recoveryCodePanel.classList.remove("hidden");
  if (resetUseCode) resetUseCode.classList.add("hidden");
  resetNote.textContent = "Enter one of the recovery codes you saved.";
  resetError.textContent = "";
  if (recoveryUsername && !recoveryUsername.value) recoveryUsername.value = resetEmail.value.trim();
  if (recoveryUsername) recoveryUsername.focus();
}

function enterRecoveryMode() {
  authOverlay.classList.remove("hidden");
  resetPanel.classList.remove("hidden");
  setMainAuthVisible(false);
  resetRequestGroup.classList.add("hidden");
  if (recoveryCodePanel) recoveryCodePanel.classList.add("hidden");
  if (resetUseCode) resetUseCode.classList.add("hidden");
  recoveryPanel.classList.remove("hidden");
  resetNote.textContent = "Choose a new password.";
  resetError.textContent = "";
}

function enterApp() {
  const secretToggle = document.getElementById("room-secret-toggle");
  if (secretToggle && secretToggle.closest("label")) {
    secretToggle.closest("label").style.display = SECRET_ROOMS_ON ? "" : "none";
  }
  if (SECRET_ROOMS_ON) {
    ensureE2eeReady().catch(() => {});
    if (currentRoomId) refreshSecretRoomState(currentRoomId).catch(() => {});
  }
  authOverlay.classList.add("hidden");
  headerUser.textContent = currentUser || "";
  if (notifyBtn) notifyBtn.style.display = "";
  renderRoomsBar();
  restoreDraft();
  renderCachedFeed(currentRoomId);
  renderPendingPosts().catch(() => {});
  syncFeed().catch(() => {});
  loadPosts();
  loadRooms().then(() => handleDeepLinks());
  connectRealtime();
  connectCalls();
  loadIceServers().catch(() => {});
  if (SEARCH_ON && searchBtn) searchBtn.style.display = "";
  if (CALL_LOG_ON && callLogBtn) callLogBtn.style.display = "";
  loadMissedCalls().catch(() => {});
  handlePendingCallPush().catch(() => {});
  updateOutboxStatus();
  flushOutbox();
  logEvent("page_view");
}

function showSignInOverlay() {
  if (notifyBtn) notifyBtn.style.display = "none";
  if (searchBtn) searchBtn.style.display = "none";
  if (callLogBtn) callLogBtn.style.display = "none";
  closeCallLog();
  authOverlay.classList.remove("hidden");
  showSignInForm();
}


function notifTz() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (_) { return "UTC"; }
}

function setUnread(n) {
  unreadCount = Math.max(0, n|0);
  if (notifyBadge) {
    notifyBadge.textContent = String(unreadCount);
    notifyBadge.style.display = unreadCount > 0 ? "" : "none";
  }
  document.title = unreadCount > 0 ? "(" + unreadCount + ") Walltap" : "Walltap";
  if (navigator.setAppBadge) {
    if (unreadCount > 0) navigator.setAppBadge(unreadCount).catch(() => {});
    else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  }
}

function clearUnread() { setUnread(0); }

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;" }[c]));
}

function renderPostText(text) {
  // escape then highlight @mentions
  const safe = escapeHtml(text || "");
  return safe.replace(/(^|\s)@([a-zA-Z0-9._-]{1,40})\b/g, (m, lead, name) => {
    return lead + '<span class="mention">@' + name + '</span>';
  });
}

function fillQuietHourSelects() {
  if (!prefQuietStart || !prefQuietEnd) return;
  const makeOpts = (sel, allowEmpty) => {
    sel.innerHTML = "";
    if (allowEmpty) {
      const o = document.createElement("option");
      o.value = ""; o.textContent = "Off";
      sel.appendChild(o);
    }
    for (let h=0; h<24; h++) {
      const o = document.createElement("option");
      o.value = String(h);
      o.textContent = String(h).padStart(2,"0") + ":00";
      sel.appendChild(o);
    }
  };
  makeOpts(prefQuietStart, true);
  makeOpts(prefQuietEnd, true);
}

function applyPrefsToForm(p) {
  if (!p) return;
  notifPrefs = { ...notifPrefs, ...p };
  if (prefMessages) prefMessages.checked = !!notifPrefs.messages;
  if (prefMentions) prefMentions.checked = !!notifPrefs.mentions;
  if (prefCalls) prefCalls.checked = !!notifPrefs.calls;
  if (prefDigest) prefDigest.checked = !!notifPrefs.digest;
  if (prefReadReceipts) prefReadReceipts.checked = notifPrefs.read_receipts !== false;
  if (prefLastSeen) prefLastSeen.checked = notifPrefs.last_seen_visible !== false;
  if (prefQuietStart) prefQuietStart.value = (notifPrefs.quiet_start === null || notifPrefs.quiet_start === undefined) ? "" : String(notifPrefs.quiet_start);
  if (prefQuietEnd) prefQuietEnd.value = (notifPrefs.quiet_end === null || notifPrefs.quiet_end === undefined) ? "" : String(notifPrefs.quiet_end);
}

async function loadNotificationPrefs() {
  try {
    const res = await apiFetch("/api/notification-prefs");
    if (!res.ok) return;
    const data = await parseJsonSafe(res);
    if (data && data.prefs) applyPrefsToForm(data.prefs);
  } catch (_) {}
}

async function saveNotificationPrefs() {
  const body = {
    messages: !!prefMessages?.checked,
    mentions: !!prefMentions?.checked,
    calls: !!prefCalls?.checked,
    digest: !!prefDigest?.checked,
    read_receipts: prefReadReceipts ? !!prefReadReceipts.checked : true,
    last_seen_visible: prefLastSeen ? !!prefLastSeen.checked : true,
    quiet_start: prefQuietStart && prefQuietStart.value !== "" ? Number(prefQuietStart.value) : null,
    quiet_end: prefQuietEnd && prefQuietEnd.value !== "" ? Number(prefQuietEnd.value) : null,
    tz: notifTz()
  };
  try {
    const res = await apiFetch("/api/notification-prefs", { method:"PUT", headers:{"Content-Type":"application/json"}, body: JSON.stringify(body) });
    const data = await parseJsonSafe(res);
    if (!res.ok) throw new Error((data && data.error) || "Could not save.");
    if (data && data.prefs) applyPrefsToForm(data.prefs);
    if (notifyModalMsg) notifyModalMsg.textContent = "Saved.";
    setTimeout(() => { if (notifyModalMsg) notifyModalMsg.textContent = ""; }, 1500);
  } catch (err) {
    if (notifyModalMsg) notifyModalMsg.textContent = err.message || "Could not save.";
  }
}

function openNotifyModal() {
  if (!notifyModal) return;
  notifyModal.style.display = "flex";
  notifyModal.setAttribute("aria-hidden", "false");
  if (notifyModalMsg) notifyModalMsg.textContent = "";
  if (recoveryCodesMsg) recoveryCodesMsg.textContent = "";
  if (recoveryCodesOut) { recoveryCodesOut.textContent = ""; recoveryCodesOut.classList.add("hidden"); }
  if (recoveryGenPass) recoveryGenPass.value = "";
  loadNotificationPrefs();
}
function closeNotifyModal() {
  if (!notifyModal) return;
  notifyModal.style.display = "none";
  notifyModal.setAttribute("aria-hidden", "true");
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
  return out;
}

async function ensureServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    // register() can resolve while the worker is still installing; subscribe()
    // needs an active worker, so wait for it before returning the registration.
    if (navigator.serviceWorker.ready) {
      try { await navigator.serviceWorker.ready; } catch (_) {}
    }
    return reg;
  } catch (_) { return null; }
}

async function getExistingPushSubscription() {
  const reg = await ensureServiceWorker();
  if (!reg || !reg.pushManager) return null;
  try { return await reg.pushManager.getSubscription(); } catch (_) { return null; }
}

async function enablePushNotifications(source) {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    showToast("Notifications are not supported on this browser.");
    return false;
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    showToast("Notification permission was not granted.");
    return false;
  }
  const reg = await ensureServiceWorker();
  if (!reg) { showToast("Could not enable notifications."); return false; }
  try {
    const keyRes = await apiFetch("/api/push/key");
    if (!keyRes.ok) { showToast("Push is not configured on this server (missing VAPID keys)."); return false; }
    const { key } = await parseJsonSafe(keyRes);
    if (!key) { showToast("Push is not configured on this server (missing VAPID keys)."); return false; }
    const wantedKey = urlBase64ToUint8Array(key);
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options && sub.options.applicationServerKey) {
      // A key change invalidates existing subscriptions; resubscribe instead of
      // saving one the server's VAPID pair can never deliver to.
      const current = new Uint8Array(sub.options.applicationServerKey);
      const same = current.length === wantedKey.length &&
        current.every((value, i) => value === wantedKey[i]);
      if (!same) {
        try { await sub.unsubscribe(); } catch (_) {}
        sub = null;
      }
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wantedKey });
    }
    pushSubscription = sub;
    const saveRes = await apiFetch("/api/push/subscribe", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({ subscription: sub.toJSON ? sub.toJSON() : sub })
    });
    if (!saveRes.ok) { showToast("Could not save notification subscription."); return false; }
    logEvent("optin_accepted", { source: source || "settings" });
    showToast("Notifications enabled.");
    return true;
  } catch (err) {
    console.warn("enablePushNotifications failed:", err);
    showToast("Could not enable notifications.");
    return false;
  }
}

function shouldShowOptinPrompt() {
  try {
    if (!("Notification" in window)) return false;
    if (Notification.permission === "granted" || Notification.permission === "denied") return false;
    const until = Number(localStorage.getItem("walltap_optin_later_until") || "0");
    if (until && Date.now() < until) return false;
    return true;
  } catch (_) { return false; }
}

function showOptinPrompt() {
  if (!notifyOptin || !shouldShowOptinPrompt()) return;
  notifyOptin.style.display = "flex";
  apiFetch("/api/log-event", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ event_type:"optin_shown", metadata:{ source:"first_message" } }) }).catch(() => {});
}
function hideOptinPrompt() { if (notifyOptin) notifyOptin.style.display = "none"; }

function rememberOptinLater() {
  try { localStorage.setItem("walltap_optin_later_until", String(Date.now() + 7 * 24 * 60 * 60 * 1000)); } catch (_) {}
}

function trackVisitAndMaybeInstall() {
  try {
    const n = Number(localStorage.getItem("walltap_visits") || "0") + 1;
    localStorage.setItem("walltap_visits", String(n));
    return n;
  } catch (_) { return 1; }
}

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}
function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

function maybeShowInstallPrompt() {
  if (!installPromptEl || isStandalone()) return;
  const visits = Number((() => { try { return localStorage.getItem("walltap_visits") || "0"; } catch(_) { return "0"; } })());
  const laterUntil = Number((() => { try { return localStorage.getItem("walltap_install_later_until") || "0"; } catch(_) { return "0"; } })());
  if (laterUntil && Date.now() < laterUntil) return;
  if (visits < 2) return;
  if (isIos()) {
    if (installPromptText) installPromptText.textContent = "On iPhone/iPad: tap Share, then Add to Home Screen to get notifications.";
    if (installPromptBtn) installPromptBtn.style.display = "none";
    installPromptEl.style.display = "flex";
    return;
  }
  if (deferredInstallPrompt) {
    if (installPromptBtn) installPromptBtn.style.display = "";
    installPromptEl.style.display = "flex";
  }
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  maybeShowInstallPrompt();
});

async function handleInstallClick() {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  try { await deferredInstallPrompt.userChoice; } catch (_) {}
  deferredInstallPrompt = null;
  if (installPromptEl) installPromptEl.style.display = "none";
}

function hideInstallPrompt() {
  if (installPromptEl) installPromptEl.style.display = "none";
  try { localStorage.setItem("walltap_install_later_until", String(Date.now() + 7 * 24 * 60 * 60 * 1000)); } catch (_) {}
}

function handleVisibilityForUnread() {
  if (document.visibilityState === "visible") {
    clearUnread();
    apiFetch("/api/notifications/seen", { method:"POST" }).catch(() => {});
    loadMissedCalls().catch(() => {});
  }
}

function handleNotificationClickFromUrl() {
  try {
    const p = new URLSearchParams(location.search);
    const n = p.get("n");
    if (n) {
      logEvent("notification_clicked", { type: String(n).slice(0, 40) });
      if (n === "call" && CALL_ID_RE.test(String(p.get("callId") || ""))) {
        pendingCallId = p.get("callId");
      }
      p.delete("n");
      p.delete("callId");
      const q = p.toString();
      history.replaceState(null, "", location.pathname + (q ? "?" + q : "") + location.hash);
    }
  } catch (_) {}
}

function initNotifications() {
  fillQuietHourSelects();
  if (notifyBtn) notifyBtn.addEventListener("click", openNotifyModal);
  if (notifyClose) notifyClose.addEventListener("click", closeNotifyModal);
  if (searchBtn) searchBtn.addEventListener("click", openSearch);
  if (searchClose) searchClose.addEventListener("click", closeSearch);
  if (searchRun) searchRun.addEventListener("click", () => { runSearch().catch(() => {}); });
  if (searchInput) searchInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runSearch().catch(() => {}); } });
  if (searchOverlay) searchOverlay.addEventListener("click", (e) => { if (e.target === searchOverlay) closeSearch(); });
  if (callLogBtn) callLogBtn.addEventListener("click", openCallLog);
  if (callLogClose) callLogClose.addEventListener("click", closeCallLog);
  if (callLogOverlay) callLogOverlay.addEventListener("click", (e) => { if (e.target === callLogOverlay) closeCallLog(); });
  if (notifyModal) notifyModal.addEventListener("click", (e) => { if (e.target === notifyModal) closeNotifyModal(); });
  if (notifySave) notifySave.addEventListener("click", saveNotificationPrefs);
  if (notifyEnablePush) notifyEnablePush.addEventListener("click", () => enablePushNotifications("settings"));
  if (notifyOptinEnable) notifyOptinEnable.addEventListener("click", async () => { hideOptinPrompt(); await enablePushNotifications("optin"); });
  if (notifyOptinLater) notifyOptinLater.addEventListener("click", () => { rememberOptinLater(); hideOptinPrompt(); });
  if (installPromptBtn) installPromptBtn.addEventListener("click", handleInstallClick);
  if (installPromptLater) installPromptLater.addEventListener("click", hideInstallPrompt);
  document.addEventListener("visibilitychange", handleVisibilityForUnread);
  window.addEventListener("focus", () => { clearUnread(); apiFetch("/api/notifications/seen", { method:"POST" }).catch(() => {}); });
  handleNotificationClickFromUrl();
  ensureServiceWorker();
  trackVisitAndMaybeInstall();
  setTimeout(maybeShowInstallPrompt, 1500);
}

async function checkAuth() {
  if (!supabase) {
    authOverlay.classList.remove("hidden");
    authError.textContent = "Supabase is not configured on the server.";
    return;
  }
  try {
    const { data } = await supabase.auth.getSession();
    applySession(data.session);

    if (isRecoveryLink && data.session) { enterRecoveryMode(); return; }
    if (data.session) enterApp();
    else showSignInOverlay();
  } catch (err) {
    console.error("checkAuth failed:", err);
    showSignInOverlay();
  }
}

async function handleAuth() {
  if (!supabase) return;
  const password = authPass.value;
  const login    = normaliseLogin(authEmail.value);

  if (login.error) {
    authError.textContent = login.error;
    return;
  }
  if (!password) {
    authError.textContent = "Enter your password.";
    return;
  }

  authBtn.disabled = true;
  authBtn.textContent = isLogin ? "Signing in…" : "Creating account…";
  authError.textContent = "";

  try {
    if (isLogin) {
      let result = await supabase.auth.signInWithPassword({ email: login.email, password });

      // A username sign-in can miss for a reason that isn't the password:
      // accounts created before the username system have real emails, so the
      // synthetic <username>@walltap.local address doesn't exist. Resolve the
      // stored email once and retry — typing your username must always work.
      if (result.error && login.synthetic && /invalid login credentials/i.test(result.error.message)) {
        const tokens = await legacyLogin(login.username, password);
        if (tokens) {
          const retry = await supabase.auth.setSession(tokens);
          if (!retry.error && retry.data && retry.data.session) result = retry;
        }
      }

      if (result.error) throw result.error;
      applySession(result.data.session);
      enterApp();
    } else {
      // display_name drives profiles.username via the auth.users trigger, so the
      // username chosen here is the name shown on posts.
      const { data, error } = await supabase.auth.signUp({
        email: login.email,
        password,
        options: { data: { display_name: login.username } }
      });
      if (error) throw error;
      if (data.session) {
        applySession(data.session);
        enterApp();
      } else {
        showToast("Check your email to confirm your account, then sign in.");
        isLogin = true;
      }
    }
  } catch (err) {
    authError.textContent = friendlyAuthError(err, isLogin);
  } finally {
    authBtn.disabled = false;
    syncAuthToggle();
  }
}

// Supabase errors leak the email-shaped identity ("User already registered"),
// which is meaningless against a username login and tells an attacker whether a
// name is taken. Map them to something a person can act on.
function friendlyAuthError(err, wasLogin) {
  const msg = (err && err.message) || "Something went wrong.";
  if (/already registered|already been registered/i.test(msg)) {
    return "That username is taken. Try signing in, or pick another.";
  }
  if (/invalid login credentials/i.test(msg)) {
    return "Wrong username or password.";
  }
  if (/password should be at least/i.test(msg)) {
    return "Password must be at least 6 characters.";
  }
  if (/email rate limit|too many requests|rate_limit/i.test(msg)) {
    return "Too many attempts. Wait a minute and try again.";
  }
  if (/failed to fetch|network/i.test(msg)) {
    return "Could not reach the server. Check your connection.";
  }
  if (!wasLogin && /signups not allowed|not allowed/i.test(msg)) {
    return "Signups are closed on this server.";
  }
  return msg;
}

async function handleLogout() {
  const priorUserId = currentUserId;
  try { if (supabase) await supabase.auth.signOut(); } catch (_) {}
  if (priorUserId && window.WalltapOutbox) {
    try { await WalltapOutbox.removeByUser(priorUserId); } catch (_) {}
  }
  purgeUserDrafts(priorUserId);
  purgeUserFeeds(priorUserId);
  lastSyncAt = 0;
  if (realtime) realtime.unsubscribe();
  if (callChannel) { try { callChannel.unsubscribe(); } catch (_) {} callChannel = null; }
  teardownCall();
  location.reload();
}

async function handleResetRequest() {
  const raw = resetEmail.value.trim();
  if (!raw) return;
  if (!supabase) { resetError.textContent = "Supabase is not configured."; return; }

  const login = normaliseLogin(raw);
  if (login.error) { resetError.textContent = login.error; return; }

  // A synthetic address has no inbox, so Supabase's email would bounce and the
  // user would wait forever. Say who can actually help instead.
  if (login.synthetic) {
    resetError.textContent = "";
    resetNote.textContent =
      `"${login.username}" can't receive email. Ask an admin to send you a reset link — ` +
      `they can generate one from the admin dashboard.`;
    return;
  }

  resetRequestBtn.disabled    = true;
  resetRequestBtn.textContent = "Sending…";
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(login.email, {
      redirectTo: window.location.origin + "/?recovery=1"
    });
    if (error) throw error;
    resetNote.textContent = "If an account exists for that email, a reset link has been sent.";
    resetError.textContent = "";
  } catch (err) {
    resetError.textContent = friendlyAuthError(err, true);
  } finally {
    resetRequestBtn.disabled    = false;
    resetRequestBtn.textContent = "Send reset link";
  }
}

async function handleRecoveryConfirm() {
  const pass  = recoveryNewPass.value;
  const pass2 = recoveryConfirmPass.value;
  if (pass.length < 6) { resetError.textContent = "Password must be at least 6 characters."; return; }
  if (pass !== pass2)  { resetError.textContent = "Passwords don't match."; return; }
  if (!supabase)       { resetError.textContent = "Supabase is not configured."; return; }

  recoveryConfirmBtn.disabled    = true;
  recoveryConfirmBtn.textContent = "Saving…";
  try {
    const { error } = await supabase.auth.updateUser({ password: pass });
    if (error) throw error;
    history.replaceState(null, "", location.pathname);
    await supabase.auth.signOut();
    applySession(null);
    showToast("Password updated. Sign in with your new password.");
    showSignInForm();
    authPass.focus();
  } catch (err) {
    resetError.textContent = err.message || "Something went wrong.";
  } finally {
    recoveryConfirmBtn.disabled    = false;
    recoveryConfirmBtn.textContent = "Set new password";
  }
}

async function handleRecoveryCodeReset() {
  const username = recoveryUsername ? recoveryUsername.value.trim() : "";
  const code     = recoveryCodeInput ? recoveryCodeInput.value.trim() : "";
  const pass     = recoveryCodeNewPass ? recoveryCodeNewPass.value : "";
  const pass2    = recoveryCodeConfirmPass ? recoveryCodeConfirmPass.value : "";
  resetError.textContent = "";

  if (!username) { resetError.textContent = "Enter your username."; return; }
  if (!code)     { resetError.textContent = "Enter a recovery code."; return; }
  if (pass.length < 6) { resetError.textContent = "Password must be at least 6 characters."; return; }
  if (pass !== pass2)  { resetError.textContent = "Passwords don't match."; return; }
  if (!supabase) { resetError.textContent = "Supabase is not configured."; return; }

  recoveryCodeBtn.disabled    = true;
  recoveryCodeBtn.textContent = "Resetting…";
  try {
    const res = await fetch("/api/recovery/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, code, password: pass })
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) throw new Error((data && data.error) || "Could not reset the password.");

    if (data.access_token && data.refresh_token) {
      await supabase.auth.setSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token
      });
      history.replaceState(null, "", location.pathname);
      const { data: sess } = await supabase.auth.getSession();
      if (sess && sess.session) { applySession(sess.session); enterApp(); }
      showToast("Password updated. You're signed in.");
    } else {
      if (recoveryCodePanel) recoveryCodePanel.classList.add("hidden");
      if (resetUseCode) resetUseCode.classList.remove("hidden");
      resetRequestGroup.classList.remove("hidden");
      resetNote.textContent = "Password updated. Sign in with your new password.";
    }
  } catch (err) {
    resetError.textContent = err.message || "Could not reset the password.";
  } finally {
    recoveryCodeBtn.disabled    = false;
    recoveryCodeBtn.textContent = "Reset password";
  }
}

async function handleGenerateRecoveryCodes() {
  const password = recoveryGenPass ? recoveryGenPass.value : "";
  if (recoveryCodesMsg) recoveryCodesMsg.textContent = "";
  if (!password) {
    if (recoveryCodesMsg) recoveryCodesMsg.textContent = "Enter your current password.";
    return;
  }
  recoveryGenerateBtn.disabled    = true;
  recoveryGenerateBtn.textContent = "Generating…";
  try {
    const res = await apiFetch("/api/recovery-codes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password })
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) throw new Error((data && data.error) || "Could not generate recovery codes.");
    if (recoveryCodesOut) {
      recoveryCodesOut.textContent = (data.codes || []).join("\n");
      recoveryCodesOut.classList.remove("hidden");
    }
    if (recoveryGenPass) recoveryGenPass.value = "";
    if (recoveryCodesMsg) {
      recoveryCodesMsg.textContent = "Save these now. Each code works once and they won't be shown again.";
    }
  } catch (err) {
    if (recoveryCodesMsg) recoveryCodesMsg.textContent = err.message || "Could not generate recovery codes.";
  } finally {
    recoveryGenerateBtn.disabled    = false;
    recoveryGenerateBtn.textContent = "Generate codes";
  }
}


// ── Realtime — live updates via Supabase Realtime broadcast on
// the shared "board" channel (event parity with the old SSE stream).
// The server broadcasts post-created / post-deleted with the full
// post payload (already signed file URLs); the channel is private so
// the realtime.messages RLS policies apply (see server.js SCHEMA_SQL).
function connectRealtime() {
  if (!supabase || !accessToken) return;
  if (realtime) realtime.unsubscribe();
  if (supabase.realtime && typeof supabase.realtime.setAuth === "function") {
    supabase.realtime.setAuth(accessToken);
  }
  realtime = supabase
    .channel("board", { config: { private: true } })
    .on("broadcast", { event: "post-created" }, ({ payload }) => {
      if (currentRoomId) { publicUnread = Math.min(99, publicUnread + 1); renderRoomsBar(); return; }
      if (localIds.has(payload.id)) { localIds.delete(payload.id); return; }
      if (feed.querySelector(`[data-id="${payload.id}"]`)) return;
      const section = createPostElement(payload);
      appendPost(section);
      if (document.visibilityState !== "visible") {
        setUnread(unreadCount + 1);
      }
    })
    .on("broadcast", { event: "post-deleted" }, ({ payload }) => {
      if (currentRoomId) return;
      if (localIds.has(payload.id)) { localIds.delete(payload.id); return; }
      const section = feed.querySelector(`[data-id="${payload.id}"]`);
      if (!section) return;
      section.classList.add("erasing");
      setTimeout(() => { section.remove(); rebuildDecorations(); syncEmptyState(); }, 230);
    })
    .on("broadcast", { event: "post-reacted" }, ({ payload }) => {
      if (currentRoomId || !payload || !payload.postId) return;
      applyReactionUpdate(payload.postId, payload.reactions || [], undefined);
    })
    .on("broadcast", { event: "post-edited" }, ({ payload }) => {
      if (currentRoomId || !payload || !payload.id) return;
      const section = feed.querySelector(`[data-id="${CSS.escape(payload.id)}"]`);
      if (!section) return;
      fetchPostById(payload.id).then(post => {
        if (!post) return;
        const fresh = createPostElement(post);
        section.replaceWith(fresh);
        applyReadReceipts(currentRoomId);
      }).catch(() => {});
    })
    .on("broadcast", { event: "room-activity" }, ({ payload }) => {
      handleRoomActivity(payload);
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        // A dropped channel can miss broadcasts; sync once when it comes back.
        if (realtimeWasDisconnected) {
          realtimeWasDisconnected = false;
          syncFeed().catch(() => {});
        }
        return;
      }
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        realtimeWasDisconnected = true;
        console.warn("Realtime channel disconnected:", status);
      }
    });
}

// ============================================================
//  Calls — 1:1 WebRTC voice/video via Supabase Realtime.
//  Signaling runs on a private "calls" channel (presence shows
//  who's online + targeted broadcast messages carry the call
//  flow: invite → accept/decline/busy → offer → answer → ICE).
//  Peer-to-peer media needs TURN for hostile NATs; ICE starts
//  with STUN and picks up TURN when the server has credentials
//  configured (see GET /api/ice-servers).
// ============================================================

async function loadIceServers() {
  if (iceLoaded) return CALL_ICE;
  try {
    const res = await apiFetch("/api/ice-servers");
    if (res.ok) {
      const data = await parseJsonSafe(res);
      if (data && Array.isArray(data.iceServers) && data.iceServers.length) {
        CALL_ICE = data.iceServers;
      }
    }
  } catch (err) {
    console.warn("ice-servers failed:", err);
  }
  iceLoaded = true;
  return CALL_ICE;
}

function inCall() {
  return callState !== "idle";
}

function newCallId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Presence is keyed per device by Supabase realtime; one user with several tabs
// has several keys. Dedupe by user id so the online bar never flips.
function dedupePresenceState(state, selfId) {
  const peers = new Map();
  if (!state || typeof state !== "object") return peers;
  for (const key of Object.keys(state)) {
    const entries = state[key];
    if (!Array.isArray(entries)) continue;
    for (const p of entries) {
      if (!p || !p.id || p.id === selfId) continue;
      if (!peers.has(p.id)) peers.set(p.id, String(p.name || "user").slice(0, 40));
    }
  }
  return peers;
}

function presenceDeviceCount(state, userId) {
  if (!state || typeof state !== "object" || !userId) return 0;
  let n = 0;
  for (const key of Object.keys(state)) {
    const entries = state[key];
    if (Array.isArray(entries) && entries.some(p => p && p.id === userId)) n++;
  }
  return n;
}

function signalMatchesCall(payload) {
  return !payload || !callId || !payload.callId || payload.callId === callId;
}

function sendCallSignal(event, payload = {}) {
  if (!callChannel || callChannel.state !== "joined") return;
  try {
    callChannel.send({ type: "broadcast", event, payload: { ...payload, callId } });
  } catch (_) {}
}

async function reportCallOutcome(outcome, id = callId) {
  if (!id || !CALL_ID_RE.test(id)) return;
  try {
    await apiFetch(`/api/calls/${encodeURIComponent(id)}/event`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome })
    });
  } catch (_) {}
}

async function loadCallState(id) {
  if (!CALL_ID_RE.test(String(id || ""))) return null;
  try {
    const res = await apiFetch(`/api/calls/${encodeURIComponent(id)}`);
    if (!res.ok) return null;
    return await parseJsonSafe(res);
  } catch (_) { return null; }
}

function currentPresencePeers() {
  if (!callChannel || typeof callChannel.presenceState !== "function") return new Map();
  return dedupePresenceState(callChannel.presenceState() || {}, currentUserId);
}

function renderOnlineUsers() {
  if (!onlineBar || !onlineList) return;
  const peers = currentPresencePeers();
  const peerIds = new Set(peers.keys());
  document.body.classList.toggle("has-peers", peerIds.size > 0);
  if (peerIds.size === 0) {
    onlineBar.classList.add("hidden-bar");
    onlineList.innerHTML = "";
    return;
  }
  onlineBar.classList.remove("hidden-bar");
  onlineList.innerHTML = "";
  for (const [id, name] of peers) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "online-chip";
    chip.title = `Call ${name}`;
    chip.setAttribute("aria-label", `Call ${name}`);

    const dot = document.createElement("span");
    dot.className = "pdot";
    const label = document.createElement("span");
    label.textContent = name;
    const icon = document.createElement("span");
    icon.className = "call-ic";
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="2" y="4" width="14" height="12" rx="2"/><path d="m16 9 6-3v8l-6-3z"/></svg>';

    chip.appendChild(dot);
    chip.appendChild(label);
    chip.appendChild(icon);
    chip.addEventListener("click", () => startCall(id, name));
    onlineList.appendChild(chip);
  }
}

function connectCalls() {
  if (!supabase || !accessToken) return;
  if (callChannel) {
    try { callChannel.unsubscribe(); } catch (_) {}
    callChannel = null;
  }

  try {
    deviceId = window.crypto && typeof window.crypto.randomUUID === "function"
      ? window.crypto.randomUUID() : String(Math.random()).slice(2);
  } catch (_) { deviceId = String(Math.random()).slice(2); }
  lastPresenceState = {};

  callChannel = supabase
    .channel("calls", { config: { private: true } })
    .on("presence", { event: "sync" }, () => refreshPresence())
    .on("presence", { event: "join" }, () => refreshPresence())
    .on("presence", { event: "leave" }, () => refreshPresence())
    .on("broadcast", { event: "call-invite" },  ({ payload }) => handleCallInvite(payload))
    .on("broadcast", { event: "call-accept" },  ({ payload }) => handleCallAccept(payload))
    .on("broadcast", { event: "call-decline" }, ({ payload }) => handleCallDecline(payload))
    .on("broadcast", { event: "call-busy" },   ({ payload }) => handleCallBusy(payload))
    .on("broadcast", { event: "call-cancel" },  ({ payload }) => handleCallCancel(payload))
    .on("broadcast", { event: "call-end" },    ({ payload }) => handleCallEnd(payload))
    .on("broadcast", { event: "call-error" },  ({ payload }) => handleCallError(payload))
    .on("broadcast", { event: "call-offer" },  ({ payload }) => handleCallOffer(payload))
    .on("broadcast", { event: "call-answer" }, ({ payload }) => handleCallAnswer(payload))
    .on("broadcast", { event: "call-ice" },    ({ payload }) => handleCallIce(payload))
    .subscribe(async (status) => {
      if (status === "CHANNEL_ERROR") console.error("Calls channel error.");
      if (status === "CLOSED") console.warn("Calls channel closed.");
      if (status === "SUBSCRIBED") {
        try {
          await callChannel.track({ id: currentUserId, name: currentUser || "user", deviceId });
        } catch (_) {}
        refreshPresence();
      }
    });
}

function refreshPresence() {
  const before = lastPresenceState;
  const after = callChannel && typeof callChannel.presenceState === "function"
    ? callChannel.presenceState() || {} : {};
  lastPresenceState = after;
  renderOnlineUsers();
  // Only hang up when the peer's LAST device disconnects; one tab closing out
  // of several must not flip the online state or drop the call.
  const lastDeviceGone = presenceDeviceCount(before, callPeerId) > 0
    && presenceDeviceCount(after, callPeerId) === 0;
  if (inCall() && callPeerId && lastDeviceGone) {
    showToast(`${callPeerName} went offline.`);
    teardownCall();
  }
}

// ── Local media ──────────────────────────────────────────────
async function getLocalStream(withVideo) {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo });
  } catch (err) {
    console.error("getUserMedia failed:", err);
    showToast(withVideo
      ? "Camera / microphone permission was denied."
      : "Microphone permission was denied.");
    return null;
  }
}

function attachLocalVideo() {
  if (localStream) callLocalVideo.srcObject = localStream;
  micEnabled = true;
  camEnabled = true;
  muteBtn.classList.remove("active-toggle");
  camBtn.classList.remove("active-toggle");
}

// ── Outgoing call ────────────────────────────────────────────
async function startCall(peerId, peerName) {
  if (inCall()) { showToast("You're already in a call."); return; }
  if (recorder) { showToast("Stop the voice note before calling."); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia ||
      typeof RTCPeerConnection === "undefined") {
    showToast("Calls aren't supported in this browser.");
    return;
  }

  // Claim the call slot BEFORE awaiting the permission prompt. getUserMedia
  // yields across a real user gesture, so with the state set afterwards two fast
  // clicks both passed the inCall() guard: the second overwrote localStream
  // without stopping the first, leaving that camera live with no UI to end it.
  callId       = newCallId();
  callPeerId   = peerId;
  callPeerName = peerName;
  callState    = "outgoing";

  const stream = await getLocalStream(true);
  if (!stream) {
    callState = "idle";
    callId = null;
    callPeerId = null;
    callPeerName = null;
    return;
  }
  if (callState !== "outgoing") return;
  localStream  = stream;

  sendCallSignal("call-invite", {
    to: peerId,
    fromUser: { id: currentUserId, name: currentUser },
    mode: "video",
    callId
  });
  // Server registers the call, enforces busy across devices, and sends a push
  // with this callId when the callee isn't recently active (TTL 30s).
  const registeredId = callId;
  apiFetch("/api/call/notify", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ to: peerId, callId: registeredId })
  }).then(async (res) => {
    if (callId !== registeredId || callState !== "outgoing") return;
    if (res.status === 409) {
      showToast(`${peerName} is already in a call.`);
      reportCallOutcome("busy", registeredId);
      teardownCall();
    } else if (res.status === 410) {
      showToast("Call expired.");
      teardownCall();
    }
  }).catch(() => {});

  showActiveCall(peerName, "Ringing…");
  attachLocalVideo();
  callLogEvent("call_started", { direction: "outbound", mode: "video" });

  ringTimer = setTimeout(() => {
    if (callState !== "outgoing" || callId !== registeredId) return;
    reportCallOutcome("timeout", registeredId);
    showToast(`${peerName} didn't answer.`);
    endCall({ internal: true });
  }, CALL_TIMEOUT);
}

// ── Incoming call ────────────────────────────────────────────
function showIncomingCall(peerId, peerName, id, durationMs) {
  callId = id;
  callPeerId = peerId;
  callPeerName = peerName;
  callState = "incoming";
  incomingName.textContent = peerName;
  incomingAvatar.textContent = (peerName.trim()[0] || "?").toUpperCase();
  incomingCall.classList.remove("hidden-call");
  callLogEvent("call_received", { mode: "video" });
  startRing();

  ringTimer = setTimeout(() => {
    if (callState !== "incoming" || callId !== id) return;
    reportCallOutcome("missed", id);
    stopRing();
    incomingCall.classList.add("hidden-call");
    callState = "idle";
    callId = null;
    callPeerId = null;
    callPeerName = null;
    showToast("Missed call.");
    loadMissedCalls();
  }, durationMs);
}

async function handleCallInvite(payload) {
  if (!payload || payload.to !== currentUserId || !payload.fromUser) return;
  const id = String(payload.callId || "");
  if (!CALL_ID_RE.test(id) || (callId && callId === id)) return;
  if (inCall()) {
    sendCallSignal("call-busy", { to: payload.fromUser.id, callId: id });
    reportCallOutcome("busy", id);
    return;
  }
  // Server-state check prevents a stale broadcast or a second device from
  // ringing after the call was answered or expired (30s ring window).
  const st = await loadCallState(id);
  if (!st || st.state !== "ringing" || st.callee !== currentUserId) return;
  const remaining = Math.min(CALL_TIMEOUT, Number(st.remainingMs) || 0);
  if (remaining <= 0) return;
  if (inCall()) {
    sendCallSignal("call-busy", { to: payload.fromUser.id, callId: id });
    reportCallOutcome("busy", id);
    return;
  }
  const peerName = String((st.callerName || payload.fromUser.name || "user")).slice(0, 40);
  showIncomingCall(st.caller, peerName, id, remaining);
}

async function acceptCall() {
  if (callState !== "incoming") return;
  const id = callId;
  stopRing();
  clearTimeout(ringTimer);
  ringTimer = null;
  incomingCall.classList.add("hidden-call");

  const stream = await getLocalStream(true);
  if (!stream) {
    // No media permission → let the caller know instead of hanging.
    sendCallSignal("call-error", { to: callPeerId });
    callState = "idle";
    callId = null;
    callPeerId = null;
    callPeerName = null;
    return;
  }

  const peerId = callPeerId;
  callState = "connecting";
  localStream = stream;
  reportCallOutcome("answered", id);
  showActiveCall(callPeerName, "Connecting…");
  attachLocalVideo();
  // Build the peer connection before telling the caller we accepted, otherwise
  // its offer can arrive while ICE config is still loading and be dropped.
  await createPeerConnection();
  if (callState !== "connecting" || !pc || callId !== id) return;
  sendCallSignal("call-accept", { to: peerId, callId: id });
}

function declineCall() {
  if (callState !== "incoming") return;
  stopRing();
  clearTimeout(ringTimer);
  ringTimer = null;
  sendCallSignal("call-decline", { to: callPeerId });
  reportCallOutcome("declined");
  incomingCall.classList.add("hidden-call");
  callState = "idle";
  callId = null;
  callPeerId = null;
  callPeerName = null;
  renderOnlineUsers();
}

// ── Peer connection ──────────────────────────────────────────
// Even with TURN configured, a peer behind a restrictive corporate firewall can
// fail to produce a candidate pair. The browser then sits in "connecting"
// indefinitely with the camera still recording, so arm a deadline for the
// connect phase and fail it loudly instead of hanging.
const CONNECT_TIMEOUT_MS = 30000;
let connectTimer = null;

function armConnectTimeout() {
  clearConnectTimeout();
  connectTimer = setTimeout(() => {
    connectTimer = null;
    if (callState !== "connecting") return;
    showToast("Could not connect — the network blocked the call.");
    endCall({ reason: "connect-timeout" });
  }, CONNECT_TIMEOUT_MS);
}

function clearConnectTimeout() {
  if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
}

async function createPeerConnection() {
  await loadIceServers();
  pc = new RTCPeerConnection({ iceServers: CALL_ICE });
  pc.onicecandidate = (e) => {
    if (e.candidate && callChannel && callPeerId) {
      sendCallSignal("call-ice", { to: callPeerId, candidate: e.candidate.toJSON() });
    }
  };
  pc.ontrack = (e) => {
    if (e.streams && e.streams[0]) {
      remoteStream = e.streams[0];
      callRemoteVideo.srcObject = remoteStream;
      callFallback.classList.add("hidden");
      if (callState !== "active") { callState = "active"; startCallTimer(); }
      clearConnectTimeout();
    }
  };
  pc.onconnectionstatechange = () => {
    const st = pc.connectionState;
    if (st === "connected") clearConnectTimeout();
    if ((st === "failed" || st === "closed") && inCall()) {
      clearConnectTimeout();
      showToast("The call dropped.");
      teardownCall();
    }
  };
  // "disconnected" is transient on a normal network, but if ICE has genuinely
  // given up it only reports here on some browsers.
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === "failed" && inCall()) {
      clearConnectTimeout();
      showToast("The call dropped.");
      teardownCall();
    }
  };
  if (localStream) {
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  }
  pendingIce = [];
}

function flushPendingIce() {
  while (pendingIce.length) {
    const c = pendingIce.shift();
    if (pc) pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
  }
}

async function handleCallAccept(payload) {
  if (!payload || payload.to !== currentUserId || !signalMatchesCall(payload)) return;
  if (callState !== "outgoing") return;
  clearTimeout(ringTimer);
  ringTimer = null;
  callState = "connecting";
  setCallStateLabel("Connecting…");
  armConnectTimeout();
  await createPeerConnection();
  if (callState !== "connecting" || !pc) return;
  pc.createOffer()
    .then((offer) => pc.setLocalDescription(offer))
    .then(() => sendCallSignal("call-offer", { to: callPeerId, sdp: pc.localDescription }))
    .catch((err) => {
      console.error("createOffer failed:", err);
      teardownCall();
    });
}

async function handleCallOffer(payload) {
  if (!payload || payload.to !== currentUserId || !pc || !payload.sdp || !signalMatchesCall(payload)) return;
  // A second tab answered on our behalf — quietly stop ringing here.
  if (callState === "incoming") {
    stopRing();
    clearTimeout(ringTimer);
    ringTimer = null;
    incomingCall.classList.add("hidden-call");
    callState = "idle";
    callPeerId = null;
    callPeerName = null;
    return;
  }
  if (callState !== "connecting") return;
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
    flushPendingIce();
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    sendCallSignal("call-answer", { to: callPeerId, sdp: pc.localDescription });
  } catch (err) {
    console.error("Answer failed:", err);
    teardownCall();
  }
}

async function handleCallAnswer(payload) {
  if (!payload || payload.to !== currentUserId || !pc || !payload.sdp || !signalMatchesCall(payload)) return;
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
    flushPendingIce();
  } catch (err) {
    console.error("Remote answer failed:", err);
    teardownCall();
  }
}

async function handleCallIce(payload) {
  if (!payload || payload.to !== currentUserId || !payload.candidate || !pc || !signalMatchesCall(payload)) return;
  if (!pc.remoteDescription) { pendingIce.push(payload.candidate); return; }
  await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
}

// ── Call-terminating events ──────────────────────────────────
function handleCallDecline(payload) {
  if (!payload || payload.to !== currentUserId || !signalMatchesCall(payload)) return;
  if (callState !== "outgoing") return;
  clearTimeout(ringTimer);
  ringTimer = null;
  reportCallOutcome("declined");
  showToast(`${callPeerName} declined the call.`);
  teardownCall();
}

function handleCallBusy(payload) {
  if (!payload || payload.to !== currentUserId || !signalMatchesCall(payload)) return;
  if (callState !== "outgoing") return;
  clearTimeout(ringTimer);
  ringTimer = null;
  reportCallOutcome("busy");
  showToast(`${callPeerName} is already in a call.`);
  teardownCall();
}

function handleCallCancel(payload) {
  if (!payload || payload.to !== currentUserId || !signalMatchesCall(payload)) return;
  if (callState !== "incoming") return;
  stopRing();
  clearTimeout(ringTimer);
  ringTimer = null;
  reportCallOutcome("canceled");
  inputCallIdle();
  showToast("The caller canceled.");
}

function handleCallEnd(payload) {
  if (!payload || payload.to !== currentUserId || !signalMatchesCall(payload)) return;
  if (!inCall()) return;
  reportCallOutcome("completed");
  showToast("The call ended.");
  teardownCall();
}

function handleCallError(payload) {
  if (!payload || payload.to !== currentUserId || !signalMatchesCall(payload)) return;
  if (callState !== "outgoing") return;
  clearTimeout(ringTimer);
  ringTimer = null;
  reportCallOutcome("failed");
  showToast(`${callPeerName} couldn't start the call.`);
  teardownCall();
}

// ── End / teardown ───────────────────────────────────────────
function inputCallIdle() {
  incomingCall.classList.add("hidden-call");
  callState = "idle";
  callId = null;
  callPeerId = null;
  callPeerName = null;
  renderOnlineUsers();
}

function endCall(opts = {}) {
  if (!inCall()) { teardownCall(); return; }
  const wasActive = callState === "active";
  const outcome = callState === "outgoing" ? "canceled"
    : callState === "incoming" ? "declined" : "completed";
  if (!opts.internal && callPeerId && callChannel) {
    const ev = callState === "outgoing" ? "call-cancel"
      : callState === "incoming" ? "call-decline"
      : "call-end";
    sendCallSignal(ev, { to: callPeerId });
  }
  reportCallOutcome(outcome);
  if (wasActive) {
    callLogEvent("call_ended", { duration_seconds: callSeconds });
  }
  teardownCall();
}

function teardownCall() {
  clearTimeout(ringTimer);
  ringTimer = null;
  clearConnectTimeout();
  stopRing();
  stopCallTimer();

  if (pc) {
    try {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.close();
    } catch (_) {}
    pc = null;
  }
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  if (remoteStream) { remoteStream = null; }

  pendingIce = [];
  callSeconds = 0;
  callLocalVideo.srcObject = null;
  callRemoteVideo.srcObject = null;
  callFallback.classList.remove("hidden");
  callFallback.textContent = "Connecting…";

  incomingCall.classList.add("hidden-call");
  activeCall.classList.add("hidden-call");

  callState = "idle";
  callId = null;
  callPeerId = null;
  callPeerName = null;
  renderOnlineUsers();
}

function callLogEvent(type, meta) {
  logEvent(type, { ...meta, peer_id: callPeerId, peer_name: callPeerName });
}

// ── Missed-call log (Phase 3, behind call_log) ───────────────
async function loadMissedCalls() {
  if (!CALL_LOG_ON || !currentUserId) return;
  try {
    const res = await apiFetch("/api/calls/missed");
    if (!res.ok) return;
    const data = await parseJsonSafe(res);
    missedCalls = Array.isArray(data.missed) ? data.missed : [];
    const unread = Math.max(0, Number(data.unread) || 0);
    if (callLogBadge) {
      callLogBadge.textContent = unread > 99 ? "99+" : String(unread);
      callLogBadge.style.display = unread > 0 ? "" : "none";
    }
    if (callLogOpen) renderMissedCalls();
  } catch (_) {}
}

function renderMissedCalls() {
  if (!callLogList) return;
  callLogList.innerHTML = "";
  if (!missedCalls.length) {
    const empty = document.createElement("div");
    empty.className = "call-log-empty";
    empty.textContent = "No missed calls yet.";
    callLogList.appendChild(empty);
    return;
  }
  for (const item of missedCalls) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "call-log-item" + (item.unread ? " unread" : "");
    const label = document.createElement("span");
    label.textContent = `Missed call from ${item.callerName || "user"}`;
    const when = document.createElement("span");
    when.className = "call-log-when";
    const t = Date.parse(item.startedAt);
    when.textContent = Number.isFinite(t)
      ? new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
      : "";
    btn.appendChild(label);
    btn.appendChild(when);
    btn.addEventListener("click", () => {
      closeCallLog();
      if (inCall()) { showToast("You're already in a call."); return; }
      startCall(item.caller, item.callerName || "user");
    });
    callLogList.appendChild(btn);
  }
}

function openCallLog() {
  if (!CALL_LOG_ON || !callLogOverlay) return;
  callLogOpen = true;
  callLogOverlay.style.display = "flex";
  callLogOverlay.setAttribute("aria-hidden", "false");
  renderMissedCalls();
  if (callLogBadge) callLogBadge.style.display = "none";
  apiFetch("/api/calls/missed/seen", { method: "POST" }).catch(() => {});
}

function closeCallLog() {
  callLogOpen = false;
  if (callLogOverlay) {
    callLogOverlay.style.display = "none";
    callLogOverlay.setAttribute("aria-hidden", "true");
  }
}

// ── Search (Phase 4) ─────────────────────────────────────────
let searchOpen = false;
function openSearch() {
  if (!SEARCH_ON || !searchOverlay) return;
  searchOpen = true;
  searchOverlay.style.display = "flex";
  searchOverlay.setAttribute("aria-hidden", "false");
  if (searchStatus) searchStatus.textContent = "";
  if (searchInput) { searchInput.focus(); searchInput.select(); }
}
function closeSearch() {
  searchOpen = false;
  if (searchOverlay) { searchOverlay.style.display = "none"; searchOverlay.setAttribute("aria-hidden", "true"); }
}
async function runSearch() {
  if (!SEARCH_ON) return;
  const q = String(searchInput ? searchInput.value : "").trim();
  if (q.length < 2) { if (searchStatus) searchStatus.textContent = "Enter at least 2 characters."; return; }
  if (searchStatus) searchStatus.textContent = "Searching…";
  if (searchResults) searchResults.textContent = "";
  try {
    const roomParam = currentRoomId ? `&room=${encodeURIComponent(currentRoomId)}` : "";
    const res = await apiFetch(`/api/search?q=${encodeURIComponent(q)}&limit=20&offset=0${roomParam}`);
    const data = await parseJsonSafe(res).catch(() => ({}));
    if (!res.ok) { if (searchStatus) searchStatus.textContent = (data && data.error) || "Search failed."; return; }
    const posts = Array.isArray(data.posts) ? data.posts : [];
    if (searchStatus) searchStatus.textContent = posts.length ? `${posts.length} result${posts.length === 1 ? "" : "s"}` : "No results.";
    if (!searchResults) return;
    searchResults.textContent = "";
    for (const p of posts) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "call-log-item";
      const label = document.createElement("span");
      label.textContent = `${p.author || "user"}: ${(p.text || "(attachment)").slice(0, 120)}`;
      const when = document.createElement("span");
      when.className = "call-log-when";
      when.textContent = p.timestamp ? new Date(Number(p.timestamp)).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
      btn.appendChild(label);
      btn.appendChild(when);
      btn.addEventListener("click", async () => {
        closeSearch();
        if (p.roomId && p.roomId !== currentRoomId) await switchRoom(p.roomId);
        else if (!p.roomId && currentRoomId) await switchRoom(null);
      });
      searchResults.appendChild(btn);
    }
  } catch (_) {
    if (searchStatus) searchStatus.textContent = "Search failed.";
  }
}

// A tapped call push carries its callId; restore that call only if it is still
// ringing (server-authoritative, ≤30s). Stale callIds are silently ignored.
async function handlePendingCallPush() {
  const id = pendingCallId;
  pendingCallId = null;
  if (!id || !CALL_ID_RE.test(id)) return;
  const st = await loadCallState(id);
  if (!st || st.state !== "ringing" || inCall()) return;
  const remaining = Math.min(CALL_TIMEOUT, Number(st.remainingMs) || 0);
  if (remaining <= 0) return;
  if (st.callee === currentUserId) {
    showIncomingCall(st.caller, st.callerName || "user", id, remaining);
  } else if (st.caller === currentUserId) {
    const peerName = st.calleeName || "user";
    callId = id;
    callPeerId = st.callee;
    callPeerName = peerName;
    callState = "outgoing";
    showActiveCall(peerName, "Ringing…");
    ringTimer = setTimeout(() => {
      if (callState !== "outgoing" || callId !== id) return;
      reportCallOutcome("timeout", id);
      showToast(`${peerName} didn't answer.`);
      endCall({ internal: true });
    }, remaining);
  }
}

// ── Call controls (mute / camera / timer) ────────────────────
function toggleMute() {
  if (!localStream) return;
  const on = localStream.getAudioTracks().some(t => t.enabled);
  localStream.getAudioTracks().forEach(t => t.enabled = !on);
  micEnabled = !on;
  muteBtn.classList.toggle("active-toggle", !micEnabled);
}

function toggleCamera() {
  if (!localStream) return;
  const on = localStream.getVideoTracks().some(t => t.enabled);
  localStream.getVideoTracks().forEach(t => t.enabled = !on);
  camEnabled = !on;
  camBtn.classList.toggle("active-toggle", !camEnabled);
}

function showActiveCall(name, label) {
  callPeerNameEl.textContent = name;
  setCallStateLabel(label);
  activeCall.classList.remove("hidden-call");
}

function setCallStateLabel(text) {
  if (callStateEl) callStateEl.textContent = text;
}

function formatDuration(totalSec) {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function startCallTimer() {
  if (callTimer) return;
  callTimerStart = Date.now();
  tickCallTimer();
  callTimer = setInterval(tickCallTimer, 1000);
}

function tickCallTimer() {
  if (!callTimerStart) return;
  callSeconds = Math.floor((Date.now() - callTimerStart) / 1000);
  setCallStateLabel(formatDuration(callSeconds));
}

function stopCallTimer() {
  if (callTimer) { clearInterval(callTimer); callTimer = null; }
  callTimerStart = null;
}

// ── Ringtone (WebAudio, no asset file) ───────────────────────
function startRing() {
  if (ringPulseTimer || !window.AudioContext) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (Ctx) {
    try {
      ringCtx = new Ctx();
      ringGain = ringCtx.createGain();
      ringGain.gain.value = 0;
      ringGain.connect(ringCtx.destination);
      ringOsc = ringCtx.createOscillator();
      ringOsc.type = "sine";
      ringOsc.frequency.value = 620;
      ringOsc.connect(ringGain);
      ringOsc.start();
    } catch (_) {}
  }
  let audible = false;
  ringPulseTimer = setInterval(() => {
    if (!ringCtx || !ringGain) return;
    audible = !audible;
    ringGain.gain.setTargetAtTime(audible ? 0.05 : 0, ringCtx.currentTime, 0.05);
  }, 450);
}

function stopRing() {
  // Only the pulse lives here. ringTimer is the call ringing/no-answer timeout
  // and is cleared explicitly by every state transition that ends the ringing.
  if (ringPulseTimer) { clearInterval(ringPulseTimer); ringPulseTimer = null; }
  if (ringOsc) { try { ringOsc.stop(); } catch (_) {} ringOsc = null; }
  if (ringCtx) { try { ringCtx.close(); } catch (_) {} ringCtx = null; ringGain = null; }
}

// ── Calls event listeners ────────────────────────────────────
acceptCallBtn.addEventListener("click", acceptCall);
declineCallBtn.addEventListener("click", declineCall);
muteBtn.addEventListener("click", toggleMute);
camBtn.addEventListener("click", toggleCamera);
hangupBtn.addEventListener("click", () => endCall());

window.addEventListener("pagehide", () => {
  if (inCall()) endCall({ internal: true });
});

// Keep our cached token/identity fresh as Supabase refreshes sessions.
if (supabase) {
  supabase.auth.onAuthStateChange((_event, session) => {
    const previousUserId = currentUserId;
    applySession(session);
    if (session && currentUser) headerUser.textContent = currentUser;
    if (!session && previousUserId) {
      if (window.WalltapOutbox) WalltapOutbox.removeByUser(previousUserId).catch(() => {});
      purgeUserDrafts(previousUserId);
      purgeUserFeeds(previousUserId);
      lastSyncAt = 0;
    }
    if (session) flushOutbox(); else updateOutboxStatus();
  });
}


// ── Auth event listeners ─────────────────────────────────────
authBtn.addEventListener("click", handleAuth);

authEmail.addEventListener("keydown", e => {
  if (e.key === "Enter") { e.preventDefault(); authPass.focus(); }
});
authPass.addEventListener("keydown", e => {
  if (e.key === "Enter") { e.preventDefault(); handleAuth(); }
});

authToggle.addEventListener("click", () => {
  isLogin = !isLogin;
  authError.textContent = "";
  syncAuthToggle();
});

authForgot.addEventListener("click", showResetRequest);
resetBack.addEventListener("click", showSignInForm);
resetRequestBtn.addEventListener("click", handleResetRequest);
resetUseCode.addEventListener("click", showRecoveryCodePanel);
recoveryConfirmBtn.addEventListener("click", handleRecoveryConfirm);
recoveryCodeBtn.addEventListener("click", handleRecoveryCodeReset);
recoveryGenerateBtn.addEventListener("click", handleGenerateRecoveryCodes);
resetEmail.addEventListener("keydown", e => {
  if (e.key === "Enter") { e.preventDefault(); handleResetRequest(); }
});
recoveryNewPass.addEventListener("keydown", e => {
  if (e.key === "Enter") { e.preventDefault(); recoveryConfirmPass.focus(); }
});
recoveryConfirmPass.addEventListener("keydown", e => {
  if (e.key === "Enter") { e.preventDefault(); handleRecoveryConfirm(); }
});
if (recoveryCodeConfirmPass) recoveryCodeConfirmPass.addEventListener("keydown", e => {
  if (e.key === "Enter") { e.preventDefault(); handleRecoveryCodeReset(); }
});
if (recoveryGenPass) recoveryGenPass.addEventListener("keydown", e => {
  if (e.key === "Enter") { e.preventDefault(); handleGenerateRecoveryCodes(); }
});

logoutBtn.addEventListener("click", handleLogout);

// ── Header height ─────────────────────────────────────────────
// The online-people sidebar and the mobile strip stick directly under the
// header, so publish its real height as --header-h (it varies at breakpoints).
function syncHeaderHeight() {
  const h = document.querySelector(".board-header");
  if (h) {
    document.documentElement.style.setProperty("--header-h", h.offsetHeight + "px");
  }
}
window.addEventListener("resize", syncHeaderHeight);
window.addEventListener("orientationchange", syncHeaderHeight);
syncHeaderHeight();

// ── Init ─────────────────────────────────────────────────────
window.addEventListener("online", () => {
  renderCachedFeed(currentRoomId);
  renderPendingPosts().catch(() => {});
  if (realtime) { try { realtime.unsubscribe(); } catch (_) {} realtime = null; }
  connectRealtime();
  syncFeed().catch(() => {});
  flushOutbox();
});
if (netBannerRetry) netBannerRetry.addEventListener("click", () => {
  renderCachedFeed(currentRoomId);
  syncFeed().catch(() => {});
  flushOutbox();
});
window.addEventListener("walltap:outbox-change", updateOutboxStatus);
window.addEventListener("walltap:outbox-sent", (e) => {
  const item = e.detail && e.detail.item;
  if (item && item.kind === "delete") {
    // The erase was already hidden locally when it was queued; no toast needed.
    flushOutbox();
    return;
  }
  replacePendingWithPost(e.detail && e.detail.post).catch(() => {});
  showToast("Queued message sent.");
  flushOutbox();
});
window.addEventListener("walltap:outbox-failed", (e) => {
  const id = e.detail && e.detail.item && e.detail.item.id;
  if (e.detail && e.detail.permanent) {
    const section = feed.querySelector(`[data-id="${CSS.escape(id)}"][data-pending="1"]`);
    if (section) {
      section.classList.add("failed");
      const ticks = section.querySelector(".post-ticks");
      if (ticks) {
        ticks.textContent = "!";
        ticks.title = "Failed - tap to retry or delete";
        ticks.onclick = async () => {
          try { await WalltapOutbox.update(id, { failed: false, nextAttemptAt: 0, lastError: "" }); } catch (_) {}
          section.classList.remove("failed");
          if (ticks) ticks.textContent = "\u23F3";
          flushOutbox();
        };
      }
      showToast("Message failed - tap ! to retry or delete it.");
    }
  } else {
    removePendingPost(id);
    showToast("Queued message expired and was removed.");
  }
  logEvent("message_failed", { id: id || null });
  updateOutboxStatus();
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data && e.data.type === "walltap-flush-outbox") flushOutbox();
  });
}
setInterval(() => {
  if (navigator.onLine !== false) { flushOutbox(); syncFeed(); }
  if (CALL_LOG_ON && document.visibilityState === "visible") loadMissedCalls().catch(() => {});
}, 60000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  syncFeed().catch(() => {});
  flushOutbox();
});
window.addEventListener("offline", updateOutboxStatus);
window.addEventListener("online", updateOutboxStatus);
updateOutboxStatus();

syncAuthToggle();
updateSendBtn();
if (isRecoveryLink) enterRecoveryMode();
initNotifications();
checkAuth();

// Rooms UI wiring
if (roomsAddBtn) roomsAddBtn.addEventListener('click', openRoomsModal);
if (roomsClose) roomsClose.addEventListener('click', closeRoomsModal);
if (roomsOverlay) roomsOverlay.addEventListener('click', (e) => { if (e.target === roomsOverlay) closeRoomsModal(); });
if (roomCreateBtn) roomCreateBtn.addEventListener('click', createRoom);
if (roomNameInput) roomNameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); createRoom(); } });
if (roomJoinBtn) roomJoinBtn.addEventListener('click', () => joinRoom(roomCodeInput ? roomCodeInput.value : '', false));
if (roomCodeInput) roomCodeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); joinRoom(roomCodeInput.value, false); } });
if (roomInfoBtn) roomInfoBtn.addEventListener('click', openRoomInfo);
if (roomInfoClose) roomInfoClose.addEventListener('click', closeRoomInfo);
if (roomInfoOverlay) roomInfoOverlay.addEventListener('click', (e) => { if (e.target === roomInfoOverlay) closeRoomInfo(); });
if (roomInfoCopy) roomInfoCopy.addEventListener('click', async () => {
  const r = currentRoom(); if (!r) return;
  const link = inviteLink(r);
  try { await navigator.clipboard.writeText(link); roomInfoCopy.textContent = 'Copied!'; setTimeout(()=>{ roomInfoCopy.textContent='Copy invite link'; }, 1200); }
  catch (_) { prompt('Copy invite link:', link); }
});
if (roomInfoRotate) roomInfoRotate.addEventListener('click', rotateInvite);
if (roomInfoLeave) roomInfoLeave.addEventListener('click', leaveCurrentRoom);
if (roomInfoDelete) roomInfoDelete.addEventListener('click', deleteCurrentRoom);
if (roomInfoExport) roomInfoExport.addEventListener('click', async () => {
  const r = currentRoom(); if (!r) return;
  try {
    const res = await apiFetch(`/api/rooms/${encodeURIComponent(r.id)}/export?format=json`);
    if (!res.ok) { if (roomInfoError) roomInfoError.textContent = "Export failed."; return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `walltap-room-${r.id}-export.json`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (_) { if (roomInfoError) roomInfoError.textContent = "Export failed."; }
});
if (roomInfoMute) roomInfoMute.addEventListener('change', () => setRoomMute(roomInfoMute.value));
if (SECRET_ROOMS_ON) {
  const backupBtn = document.getElementById("e2ee-backup-btn");
  const restoreBtn = document.getElementById("e2ee-restore-btn");
  const backupOverlay = document.getElementById("e2ee-backup-overlay");
  const backupClose = document.getElementById("e2ee-backup-close");
  const backupDownload = document.getElementById("e2ee-backup-download");
  if (backupBtn) backupBtn.addEventListener('click', () => openE2eeBackupModal('backup').catch(() => {}));
  if (restoreBtn) restoreBtn.addEventListener('click', () => openE2eeBackupModal('restore').catch(() => {}));
  if (backupClose && backupOverlay) backupClose.addEventListener('click', () => { backupOverlay.style.display = "none"; });
  if (backupOverlay) backupOverlay.addEventListener('click', (e) => { if (e.target === backupOverlay) backupOverlay.style.display = "none"; });
  if (backupDownload) backupDownload.addEventListener('click', () => {
    const val = document.getElementById("e2ee-backup-text")?.value || "";
    const blob = new Blob([val], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = "walltap-encryption-backup.json";
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  });
}
if (roomInfoGroupCall) roomInfoGroupCall.addEventListener('click', () => { joinGroupCall().catch(() => {}); });
if (groupCallClose) groupCallClose.addEventListener('click', () => { leaveGroupCall().catch(() => {}); });
if (groupCallLeave) groupCallLeave.addEventListener('click', () => { leaveGroupCall().catch(() => {}); });
if (groupCallMute) groupCallMute.addEventListener('click', toggleGroupCallMute);
if (groupCallVideo) groupCallVideo.addEventListener('click', toggleGroupCallVideo);
if (groupCallOverlay) groupCallOverlay.addEventListener('click', (e) => { if (e.target === groupCallOverlay) leaveGroupCall().catch(() => {}); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && currentRoomId) markRoomReadSoon(currentRoomId);
});
})();
