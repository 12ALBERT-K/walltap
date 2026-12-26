import { test, expect } from '@playwright/test';

// Browser coverage for Phase 2C: privacy prefs, named typing, room mute,
// last seen, and voice notes queued through the offline outbox.
const BASE = 'http://localhost:4173/';
const ROOM_ID = '11111111-1111-4111-8111-111111111111';
const SESSION = {
  access_token: 'test-token',
  refresh_token: 'test-refresh',
  user: { id: 'u1', email: 'alice@walltap.local', user_metadata: { username: 'alice', display_name: 'alice' } },
};

async function stubApp(page, opts = {}) {
  const state = {
    prefs: { messages: true, mentions: true, calls: true, digest: true, quiet_start: null, quiet_end: null,
      read_receipts: true, last_seen_visible: true, tz: 'UTC' },
    room: { id: ROOM_ID, name: 'Squad', role: 'member', inviteCode: 'ABCD', unread: 2,
      mutedUntil: null, muted: false },
    members: [
      { userId: 'u1', name: 'alice', role: 'member', lastReadAt: 0, lastSeen: 'today', muted: false, mutedUntil: null },
      { userId: 'u2', name: 'bob', role: 'owner', lastReadAt: 0, lastSeen: null, muted: false, mutedUntil: null },
    ],
    posts: [],
    muteCalls: [],
    postCalls: [],
    ...opts,
  };

  await page.route('**/vendor/supabase.js', route => route.fulfill({
    contentType: 'application/javascript', body: '/* mocked by phase2c-ui.spec.mjs */',
  }));
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.SUPABASE_URL='https://example.supabase.co';"
      + "window.SUPABASE_ANON_KEY='anon';window.OUTBOX_ENABLED=true;"
      + "window.typing=true;window.receipts=true;window.voice_notes=true;",
  }));
  await page.route('**/api/notification-prefs', async route => {
    if (route.request().method() === 'PUT') {
      Object.assign(state.prefs, route.request().postDataJSON());
      return route.fulfill({ json: { prefs: state.prefs } });
    }
    return route.fulfill({ json: { prefs: state.prefs } });
  });
  await page.route('**/api/rooms**', route => route.fulfill({ json: { rooms: [state.room] } }));
  await page.route(`**/api/rooms/${ROOM_ID}/members`, route => route.fulfill({
    json: { members: state.members, you: 'u1' },
  }));
  await page.route(`**/api/rooms/${ROOM_ID}/mute`, async route => {
    const body = route.request().postDataJSON();
    state.muteCalls.push(body);
    if (body.muted === false || body.duration === 'off') {
      state.room.mutedUntil = null;
      state.room.muted = false;
    } else {
      state.room.mutedUntil = '9999-12-31T23:59:59.000Z';
      state.room.muted = true;
    }
    return route.fulfill({ json: { ok: true, roomId: ROOM_ID, mutedUntil: state.room.mutedUntil, muted: state.room.muted } });
  });
  await page.route(`**/api/rooms/${ROOM_ID}/pins`, route => route.fulfill({ json: { pins: [] } }));
  await page.route('**/api/posts/sync', route => route.fulfill({ json: {
    posts: [], edited: [], tombstones: [], serverTime: Date.now(),
  } }));
  await page.route(/\/api\/posts(?:\?.*)?$/, async route => {
    const req = route.request();
    if (req.method() === 'POST') {
      const raw = req.postData() || '';
      const id = (raw.match(/name="id"\r?\n\r?\n([^\r\n]+)/) || [])[1] || `srv-${Date.now()}`;
      state.postCalls.push(raw);
      return route.fulfill({ status: 201, json: {
        id, text: '', authorId: 'u1', author: 'alice', roomId: null, replyTo: null,
        editedAt: null, timestamp: Date.now(), reactions: [], myReactions: [], files: [],
      } });
    }
    return route.fulfill({ json: state.posts });
  });
  await page.route('**/api/push/key', route => route.fulfill({ status: 404, json: { error: 'Push not configured.' } }));
  await page.route('**/api/ice-servers', route => route.fulfill({ json: { iceServers: [] } }));
  await page.route('**/api/log-event', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/notifications/seen', route => route.fulfill({ json: { ok: true } }));

  await page.addInitScript((s) => {
    window.__channelHandlers = {};
    window.__emitActivity = function(payload) {
      (window.__channelHandlers.broadcast || []).forEach(({ filter, handler }) => {
        if (!filter || !filter.event || filter.event === 'room-activity') handler({ payload });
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
              on(type, filter, cb) {
                const handler = typeof filter === 'function' ? filter : cb;
                if (typeof handler === 'function') {
                  (window.__channelHandlers[type] = window.__channelHandlers[type] || [])
                    .push({ filter: typeof filter === 'object' ? filter : null, handler });
                }
                return ch;
              },
              subscribe() { return ch; },
              send() {},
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
    class FakeMediaRecorder {
      constructor(stream, opts) {
        this.stream = stream;
        this.state = 'inactive';
        this.mimeType = (opts && opts.mimeType) || 'audio/webm';
        this._listeners = {};
      }
      static isTypeSupported() { return true; }
      addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        const blob = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: this.mimeType });
        (this._listeners.dataavailable || []).forEach(fn => fn({ data: blob }));
        (this._listeners.stop || []).forEach(fn => fn());
      }
    }
    window.MediaRecorder = FakeMediaRecorder;
  }, SESSION);

  return state;
}

test('privacy prefs expose and save read receipts and last seen toggles', async ({ page }) => {
  const state = await stubApp(page);
  await page.goto(BASE);
  await page.locator('#notify-btn').click();
  await expect(page.locator('#pref-read-receipts')).toBeChecked();
  await expect(page.locator('#pref-last-seen')).toBeChecked();
  await page.locator('#pref-read-receipts').uncheck();
  await page.locator('#pref-last-seen').uncheck();
  await page.locator('#notify-save').click();
  await expect(page.locator('#notify-modal-msg')).toHaveText('Saved.');
  expect(state.prefs.read_receipts).toBe(false);
  expect(state.prefs.last_seen_visible).toBe(false);
});

test('named typing indicator and room mute with coarse last seen', async ({ page }) => {
  const state = await stubApp(page);
  await page.goto(BASE);
  await page.locator('.room-chip', { hasText: 'Squad' }).click();
  await expect(page.locator('#room-info-btn')).toBeVisible();
  // Members loaded -> typing indicator resolves the sender's display name.
  await expect.poll(() => page.evaluate(() => (window.__channelHandlers.broadcast || []).length > 0)).toBe(true);
  await page.evaluate((roomId) => {
    window.__emitActivity({ roomId, kind: 'typing', userId: 'u2', at: Date.now() });
  }, ROOM_ID);
  await expect(page.locator('#typing-status')).toContainText('bob is typing...');

  await page.locator('#room-info-btn').click();
  await expect(page.locator('.room-member-lastseen')).toContainText('last seen today');
  await page.locator('#roominfo-mute').selectOption('8h');
  await expect.poll(() => state.muteCalls.length).toBe(1);
  expect(state.muteCalls[0]).toEqual({ duration: '8h' });
  await expect(page.locator('.room-chip', { hasText: 'Squad' })).toHaveClass(/muted/);
  await expect(page.locator('.room-chip', { hasText: 'Squad' }).locator('.room-badge')).toHaveCount(0);

  await page.locator('#roominfo-mute').selectOption('off');
  await expect.poll(() => state.muteCalls.length).toBe(2);
  expect(state.muteCalls[1]).toEqual({ muted: false });
});

test('voice note records, previews, and queues through the offline outbox', async ({ page, context }) => {
  const state = await stubApp(page);
  await page.goto(BASE);
  await expect(page.locator('#mic-btn')).toBeVisible();
  await context.setOffline(true);

  // Hold >= 450ms then release to finalize the recording.
  const box = await page.locator('#mic-btn').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.locator('#rec-status')).toHaveClass(/show/);
  await expect(page.locator('#rec-waveform span')).toHaveCount(18);
  await page.waitForTimeout(550);
  await page.mouse.up();

  await expect(page.locator('#voice-preview')).toHaveClass(/show/);
  await expect(page.locator('#rec-status')).not.toHaveClass(/show/);
  await expect(page.locator('#voice-preview-duration')).toContainText('Voice note');
  await page.locator('#voice-send').click();

  await expect(page.locator('section.post[data-pending="1"]')).toHaveCount(1);
  await expect(page.locator('#net-banner')).toContainText('Offline - 1 message waiting');
  expect(state.postCalls).toHaveLength(0);

  await context.setOffline(false);
  await expect.poll(() => state.postCalls.length).toBe(1);
  expect(state.postCalls[0]).toContain('voice-note.webm');
  await expect(page.locator('section.post[data-pending="1"]')).toHaveCount(0);
  await expect(page.locator('#net-banner')).toBeHidden();
});

test('voice note recording can be cancelled via the cancel button', async ({ page, context }) => {
  await stubApp(page);
  await page.goto(BASE);
  await context.setOffline(true);
  await page.locator('#mic-btn').click();
  await expect(page.locator('#rec-status')).toHaveClass(/show/);
  await page.locator('#rec-cancel-btn').click();
  await expect(page.locator('#rec-status')).not.toHaveClass(/show/);
  await expect(page.locator('#voice-preview')).not.toHaveClass(/show/);
  await expect(page.locator('section.post')).toHaveCount(0);
});
