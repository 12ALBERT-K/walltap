import { test, expect } from '@playwright/test';

// Browser-level coverage for "never lose a message". Run against a static
// server on http://localhost:4173/ (same setup as notify-ui.spec.mjs).
const BASE = 'http://localhost:4173/';

function session(id = 'u1') {
  return {
    access_token: 'test-token',
    refresh_token: 'test-refresh',
    user: { id, email: 'alice@walltap.local', user_metadata: { username: 'alice', display_name: 'alice' } },
  };
}

async function stubApp(page, { getPosts = () => [], tombstones = () => [], onPost, onDelete } = {}) {
  // Keep the test's fake client: the real UMD bundle would overwrite it.
  await page.route('**/vendor/supabase.js', route => route.fulfill({
    contentType: 'application/javascript', body: '/* mocked by outbox-ui.spec.mjs */',
  }));
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.SUPABASE_URL='https://example.supabase.co';"
      + "window.SUPABASE_ANON_KEY='anon';window.OUTBOX_ENABLED=true;",
  }));

  const current = { getPosts, tombstones, onPost, onDelete };
  await page.route(/\/api\/posts(?:\?.*)?$/, async route => {
    const req = route.request();
    if (req.method() === 'POST') {
      const raw = req.postData() || '';
      const id = (raw.match(/name="id"\r?\n\r?\n([^\r\n]+)/) || [])[1] || `srv-${Date.now()}`;
      const text = (raw.match(/name="text"\r?\n\r?\n([^\r\n]*)/) || [])[1] || '';
      current.onPost?.({ id, text });
      return route.fulfill({ status: 201, json: {
        id, text, authorId: 'u1', author: 'alice', roomId: null, replyTo: null,
        editedAt: null, timestamp: Date.now(), reactions: [], myReactions: [], files: [],
      } });
    }
    return route.fulfill({ json: current.getPosts() });
  });
  await page.route('**/api/posts/sync', route => route.fulfill({ json: {
    posts: [], edited: [], tombstones: current.tombstones(), serverTime: Date.now(),
  } }));
  await page.route('**/api/posts/*', async route => {
    const req = route.request();
    if (req.method() === 'DELETE') {
      const id = decodeURIComponent(req.url().split('/').pop());
      current.onDelete?.(id);
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 404, json: { error: 'Not found.' } });
  });

  await page.route('**/api/rooms**', route => route.fulfill({ json: { rooms: [] } }));
  await page.route('**/api/ice-servers', route => route.fulfill({ json: { iceServers: [] } }));
  await page.route('**/api/push/key', route => route.fulfill({ status: 404, json: { error: 'Push not configured.' } }));
  await page.route('**/api/notification-prefs', route => route.fulfill({ json: {
    prefs: { messages: true, mentions: true, calls: true, digest: true, quiet_start: null, quiet_end: null, tz: 'UTC' },
  } }));
  await page.route('**/api/log-event', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/notifications/seen', route => route.fulfill({ json: { ok: true } }));

  await page.addInitScript((s) => {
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
              on() { return ch; },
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
  }, session());
}

test('offline send is queued, then flushed exactly once over the same id', async ({ page, context }) => {
  const posts = [];
  await stubApp(page, { onPost: p => posts.push(p) });
  await page.goto(BASE);
  await expect(page.locator('#post-input')).toBeVisible();

  await context.setOffline(true);
  await page.locator('#post-input').fill('offline hello');
  await page.locator('#post-btn').click();
  await expect(page.locator('section.post[data-pending="1"]')).toHaveCount(1);
  await expect(page.locator('#net-banner')).toContainText('Offline - 1 message waiting');
  expect(posts).toHaveLength(0);

  const queuedId = await page.locator('section.post[data-pending="1"]').getAttribute('data-id');
  await context.setOffline(false);
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0].id).toBe(queuedId);
  await expect(page.locator('section.post[data-pending="1"]')).toHaveCount(0);
  await expect(page.locator(`section.post[data-id="${queuedId}"]`)).toHaveCount(1);
  await expect(page.locator('#net-banner')).toBeHidden();
});

test('offline erase is queued and its tombstone is applied on reconnect', async ({ page, context }) => {
  const erasedId = 'srv-erase-1';
  const deletes = [];
  let live = [{
    id: erasedId, text: 'erase me', authorId: 'u1', author: 'alice', roomId: null,
    replyTo: null, editedAt: null, timestamp: Date.now(), reactions: [], myReactions: [], files: [],
  }];
  await stubApp(page, {
    getPosts: () => live,
    tombstones: () => deletes.length ? [{ id: erasedId, deletedAt: new Date().toISOString() }] : [],
    onDelete: id => { deletes.push(id); live = []; },
  });
  await page.goto(BASE);
  const post = page.locator(`section.post[data-id="${erasedId}"]`);
  await expect(post).toBeVisible();

  await context.setOffline(true);
  await post.locator('.post-delete').click();
  await expect(post).toHaveCount(0);

  await context.setOffline(false);
  await expect.poll(() => deletes.length).toBe(1);
  expect(deletes[0]).toBe(erasedId);

  // No ghost from the per-user page cache after a reload.
  await page.reload();
  await expect(page.locator(`section.post[data-id="${erasedId}"]`)).toHaveCount(0);
});
