import { test, expect } from '@playwright/test';

// Browser coverage for Phase 3: multi-device presence dedupe, missed-call
// header log, callId push restoration, busy signals, and the call_log flag.
const BASE = 'http://localhost:4173/';
const CALL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STALE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const U1 = 'u1';
const U2 = 'u2';
const SESSION = {
  access_token: 'test-token',
  refresh_token: 'test-refresh',
  user: { id: U1, email: 'alice@walltap.local', user_metadata: { username: 'alice', display_name: 'alice' } },
};

async function stubApp(page, opts = {}) {
  const state = {
    callLogEnabled: true,
    callState: { state: 'ringing', callId: CALL_ID, caller: U2, callee: U1,
      callerName: 'bob', calleeName: 'alice', startedAt: Date.now(), remainingMs: 30000 },
    notifyStatus: 200,
    notifyCallId: CALL_ID,
    missed: [{ id: CALL_ID, caller: U2, callerName: 'bob',
      startedAt: new Date().toISOString(), reason: 'missed', unread: true }],
    unread: 1,
    seenCalls: 0,
    presence: {},
    ...opts,
  };
  state.outcomes = [];
  state.notifyCalls = [];

  await page.route('**/vendor/supabase.js', route => route.fulfill({
    contentType: 'application/javascript', body: '/* mocked by phase3-ui.spec.mjs */',
  }));
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.SUPABASE_URL='https://example.supabase.co';"
      + "window.SUPABASE_ANON_KEY='anon';window.OUTBOX_ENABLED=true;"
      + `window.call_log=${state.callLogEnabled};window.typing=true;window.receipts=true;`
      + "window.voice_notes=true;window.forward=true;window.pins=true;window.reports=true;",
  }));
  await page.route('**/api/notification-prefs', route => route.fulfill({
    json: { prefs: { messages: true, mentions: true, calls: true, digest: true,
      quiet_start: null, quiet_end: null, read_receipts: true, last_seen_visible: true, tz: 'UTC' } },
  }));
  await page.route('**/api/rooms**', route => route.fulfill({ json: { rooms: [] } }));
  await page.route('**/api/posts/sync', route => route.fulfill({ json: {
    posts: [], edited: [], tombstones: [], serverTime: Date.now(),
  } }));
  await page.route(/\/api\/posts(?:\?.*)?$/, route => route.fulfill({ json: [] }));
  await page.route('**/api/push/key', route => route.fulfill({ status: 404, json: { error: 'Push not configured.' } }));
  await page.route('**/api/ice-servers', route => route.fulfill({ json: { iceServers: [] } }));
  await page.route('**/api/log-event', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/notifications/seen', route => route.fulfill({ json: { ok: true } }));

  await page.route('**/api/call/notify', async route => {
    const body = route.request().postDataJSON();
    state.notifyCalls.push(body);
    return route.fulfill({ status: state.notifyStatus, json: {
      ok: state.notifyStatus === 200, callId: body.callId || state.notifyCallId,
      busy: state.notifyStatus === 409,
    } });
  });
  await page.route('**/api/calls/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/api/calls/missed/seen' && req.method() === 'POST') {
      state.seenCalls++;
      state.unread = 0;
      state.missed = state.missed.map(m => ({ ...m, unread: false }));
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/api/calls/missed' && req.method() === 'GET') {
      return route.fulfill({ json: { missed: state.missed, unread: state.unread } });
    }
    const eventMatch = path.match(/^\/api\/calls\/([^/]+)\/event$/);
    if (eventMatch && req.method() === 'POST') {
      const outcome = (req.postDataJSON() || {}).outcome;
      state.outcomes.push({ callId: eventMatch[1], outcome });
      return route.fulfill({ json: { ok: true } });
    }
    const stateMatch = path.match(/^\/api\/calls\/([^/]+)$/);
    if (stateMatch && req.method() === 'GET') {
      if (stateMatch[1] === state.callState.callId) return route.fulfill({ json: state.callState });
      return route.fulfill({ status: 404, json: { error: 'Not found.' } });
    }
    return route.fulfill({ status: 404, json: { error: 'Not found.' } });
  });

  await page.addInitScript((s) => {
    window.__channelHandlers = {};
    window.__signals = [];
    window.__presence = {};
    window.__setPresence = (p) => {
      window.__presence = p;
      (window.__channelHandlers.presence || []).forEach(({ handler }) => handler());
    };
    window.__emitBroadcast = (event, payload) => {
      (window.__channelHandlers.broadcast || []).forEach(({ filter, handler }) => {
        if (!filter || filter.event === event) handler({ payload });
      });
    };
    window.supabase = {
      createClient() {
        return {
          auth: {
            getSession: async () => ({ data: { session: s } }),
            onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
            refreshSession: async () => ({ data: { session: s }, error: null }),
            signOut: async () => ({}),
          },
          realtime: { setAuth() {} },
          channel() {
            const ch = {
              state: 'joined',
              on(type, filter, cb) {
                const handler = typeof filter === 'function' ? filter : cb;
                if (typeof handler === 'function') {
                  (window.__channelHandlers[type] = window.__channelHandlers[type] || [])
                    .push({ filter: typeof filter === 'object' ? filter : null, handler });
                }
                return ch;
              },
              subscribe(cb) { if (cb) cb('SUBSCRIBED'); return ch; },
              track: async () => ({ error: null }),
              send(msg) { window.__signals.push(msg); },
              presenceState: () => window.__presence,
              unsubscribe() {},
            };
            return ch;
          },
          removeChannel() {},
          from() {
            return {
              insert: async () => ({ error: null }),
              select() { return { eq: async () => ({ data: [], error: null }) }; },
            };
          },
        };
      },
    };
    Object.defineProperty(Notification, 'permission', { get: () => 'default', configurable: true });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    });
    window.RTCPeerConnection = class {
      addEventListener() {}
      addTrack() {}
      close() {}
      setLocalDescription() { return Promise.resolve(); }
      setRemoteDescription() { return Promise.resolve(); }
      createOffer() { return Promise.resolve({ type: 'offer', sdp: 'v=0' }); }
      createAnswer() { return Promise.resolve({ type: 'answer', sdp: 'v=0' }); }
    };
  }, SESSION);

  return state;
}

test('presence dedupe across two tabs: online stays until last device disconnects', async ({ page }) => {
  await stubApp(page);
  await page.goto(BASE);
  await expect.poll(() => page.evaluate(() => !!window.__setPresence)).toBe(true);

  // Peer bob has two tabs; own user alice has two tabs (self must be ignored).
  await page.evaluate(() => window.__setPresence({
    'alice:tab1': [{ id: 'u1', name: 'alice', deviceId: 'd0' }],
    'alice:tab2': [{ id: 'u1', name: 'alice', deviceId: 'd1' }],
    'bob:tab1': [{ id: 'u2', name: 'bob', deviceId: 'd2' }],
    'bob:tab2': [{ id: 'u2', name: 'bob', deviceId: 'd3' }],
  }));
  await expect(page.locator('#online-bar')).not.toHaveClass(/hidden-bar/);
  await expect(page.locator('.online-chip')).toHaveCount(1);
  await expect(page.locator('.online-chip')).toContainText('bob');

  // One bob tab closes: still online (dedupe by user id).
  await page.evaluate(() => window.__setPresence({
    'alice:tab1': [{ id: 'u1', name: 'alice', deviceId: 'd0' }],
    'bob:tab2': [{ id: 'u2', name: 'bob', deviceId: 'd3' }],
  }));
  await expect(page.locator('#online-bar')).not.toHaveClass(/hidden-bar/);
  await expect(page.locator('.online-chip')).toHaveCount(1);

  // Last bob tab closes: offline.
  await page.evaluate(() => window.__setPresence({
    'alice:tab1': [{ id: 'u1', name: 'alice', deviceId: 'd0' }],
  }));
  await expect(page.locator('#online-bar')).toHaveClass(/hidden-bar/);
  await expect(page.locator('.online-chip')).toHaveCount(0);
});

test('missed-call header log shows badge, list, clears on open, and calls back', async ({ page }) => {
  const state = await stubApp(page);
  await page.goto(BASE);
  await expect(page.locator('#call-log-btn')).toBeVisible();
  await expect(page.locator('#call-log-badge')).toHaveText('1');

  await page.locator('#call-log-btn').click();
  await expect(page.locator('#call-log-overlay')).toBeVisible();
  await expect(page.locator('.call-log-item')).toHaveCount(1);
  await expect(page.locator('.call-log-item')).toContainText('Missed call from bob');
  expect(state.seenCalls).toBe(1);
  await expect(page.locator('#call-log-badge')).toBeHidden();

  await page.locator('.call-log-item').click();
  await expect(page.locator('#call-log-overlay')).toBeHidden();
  await expect.poll(() => state.notifyCalls.length).toBe(1);
  expect(state.notifyCalls[0]).toEqual({ to: 'u2', callId: expect.any(String) });
  expect(state.notifyCalls[0].callId).toMatch(/^[0-9a-f-]{36}$/i);
});

test('call push with callId opens that call; stale callIds ignored', async ({ page }) => {
  await stubApp(page);
  await page.goto(`${BASE}?n=call&callId=${CALL_ID}`);
  await expect(page.locator('#incoming-call')).not.toHaveClass(/hidden-call/);
  await expect(page.locator('#incoming-name')).toHaveText('bob');
  await expect(page.locator('#incoming-call')).toBeVisible();
});

test('stale callId in a tapped push is ignored', async ({ page }) => {
  await stubApp(page);
  await page.goto(`${BASE}?n=call&callId=${STALE_ID}`);
  await page.waitForTimeout(300);
  await expect(page.locator('#incoming-call')).toHaveClass(/hidden-call/);
});

test('busy handling: second simultaneous invite sends call-busy and reports busy', async ({ page }) => {
  const state = await stubApp(page);
  await page.goto(BASE);
  await expect.poll(() => page.evaluate(() => (window.__channelHandlers.broadcast || []).length)).toBeGreaterThan(0);

  // Accept an incoming call (state incoming), then a second invite arrives.
  await page.evaluate((id) => window.__emitBroadcast('call-invite', {
    to: 'u1', callId: id, fromUser: { id: 'u2', name: 'bob' }, mode: 'video',
  }), CALL_ID);
  await expect(page.locator('#incoming-call')).not.toHaveClass(/hidden-call/);
  await page.locator('#call-accept-btn').click();
  await expect(page.locator('#active-call')).not.toHaveClass(/hidden-call/);

  await page.evaluate(() => window.__emitBroadcast('call-invite', {
    to: 'u1', callId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    fromUser: { id: 'u3', name: 'carol' }, mode: 'video',
  }));
  await expect.poll(() => page.evaluate(() => window.__signals.some(m => m.event === 'call-busy'))).toBe(true);
  const busySignal = await page.evaluate(() => window.__signals.find(m => m.event === 'call-busy'));
  expect(busySignal.payload.to).toBe('u3');
  await expect.poll(() => state.outcomes.some(o => o.outcome === 'busy')).toBe(true);
});

test('call_log=0 hides the missed-call header button', async ({ page }) => {
  await stubApp(page, { callLogEnabled: false });
  await page.goto(BASE);
  await expect(page.locator('#call-log-btn')).toBeHidden();
});
