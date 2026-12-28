import { test, expect } from '@playwright/test';

const BASE = 'http://localhost:4173/';

function session(id = 'u1') {
  return {
    access_token: 'test-token',
    refresh_token: 'test-refresh',
    user: { id, email: 'alice@walltap.local', user_metadata: { username: 'alice', display_name: 'alice' } },
  };
}

async function stubApp(page, { posts = [], flag = "window.message_menu=true;" } = {}) {
  await page.route('**/vendor/supabase.js', route => route.fulfill({
    contentType: 'application/javascript', body: '/* mocked by message-menu-ui.spec.mjs */',
  }));
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.SUPABASE_URL='https://example.supabase.co';window.SUPABASE_ANON_KEY='anon';window.OUTBOX_ENABLED=true;" + flag,
  }));
  await page.route(/\/api\/posts(?:\?.*)?$/, async route => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: posts });
    return route.fulfill({ status: 201, json: {} });
  });
  await page.route('**/api/posts/*/star', route => route.fulfill({ json: { id: posts[0].id, starred: true } }));
  await page.route('**/api/posts/*/hide', route => route.fulfill({ json: { id: posts[0].id, hidden: true } }));
  await page.route('**/api/posts/*/info', route => route.fulfill({ json: { id: posts[0].id, authorId: 'u1', timestamp: Date.now(), editedAt: null, roomId: null, readCount: 0 } }));
  await page.route('**/api/posts/*/report', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/posts/*/forward', route => route.fulfill({ json: { ok: true, count: 1 } }));
  await page.route('**/api/posts/*/reactions', route => route.fulfill({ json: { postId: posts[0].id, reactions: [{ emoji: '👍', count: 1 }], myReactions: ['👍'], reacted: true } }));
  await page.route('**/api/rooms**', route => route.fulfill({ json: { rooms: [] } }));
  await page.route('**/api/ice-servers', route => route.fulfill({ json: { iceServers: [] } }));
  await page.route('**/api/push/key', route => route.fulfill({ status: 404, json: { error: 'Push not configured.' } }));
  await page.route('**/api/notification-prefs', route => route.fulfill({ json: { prefs: { messages:true, mentions:true, calls:true, digest:true, quiet_start:null, quiet_end:null, tz:'UTC' } } }));
  await page.route('**/api/log-event', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/notifications/seen', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/posts/sync**', route => route.fulfill({ json: { posts: [], edited: [], tombstones: [], serverTime: Date.now() } }));

  await page.addInitScript((s) => {
    window.supabase = { createClient() { return {
      auth: { getSession: async () => ({ data: { session: s } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), refreshSession: async () => ({ data: { session: s }, error: null }), signOut: async () => ({}) },
      realtime: { setAuth() {} },
      channel() { const ch = { on() { return ch; }, subscribe() { return ch; }, send() {}, unsubscribe() {} }; return ch; },
      removeChannel() {}, from() { return { insert: async()=>({error:null}), select() { return { eq: async()=>({data:[],error:null}) }; } }; },
    }; } };
    Object.defineProperty(Notification, 'permission', { get: () => 'default', configurable: true });
  }, session());
}

test('message menu opens by click, supports keyboard, and closes on Escape', async ({ page }) => {
  const now = Date.now();
  const posts = [{ id: 'p1', text: 'hello world', authorId: 'u1', author: 'alice', roomId: null, replyTo: null, editedAt: null, timestamp: now, reactions: [], myReactions: [], files: [] }];
  await stubApp(page, { posts });
  await page.goto(BASE);
  const post = page.locator('section.post[data-id="p1"]');
  await expect(post).toBeVisible();
  await post.hover();
  await post.locator('.msg-chevron').click();
  const menu = page.locator('#msg-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Reply' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Info' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Delete for everyone' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Delete for me' })).toBeVisible();
  // keyboard navigation
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('message menu stays in viewport near bottom and closes on outside click', async ({ page }) => {
  const now = Date.now();
  const posts = Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i, text: 'msg ' + i, authorId: 'u1', author: 'alice', roomId: null, replyTo: null, editedAt: null, timestamp: now + i, reactions: [], myReactions: [], files: [] }));
  await stubApp(page, { posts });
  await page.goto(BASE);
  const last = page.locator('section.post[data-id="p11"]');
  await expect(last).toBeVisible();
  await last.hover();
  await last.locator('.msg-chevron').click();
  const menu = page.locator('#msg-menu');
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual((await page.viewportSize()).height + 2);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await expect(menu).toBeHidden();
});

test('reaction pill sits above the menu, offers 6 quick emoji and a 24-emoji palette', async ({ page }) => {
  const now = Date.now();
  const posts = [{ id: 'p1', text: 'reactable', authorId: 'u1', author: 'alice', roomId: null, replyTo: null, editedAt: null, timestamp: now, reactions: [], myReactions: [], files: [] }];
  await stubApp(page, { posts });
  await page.goto(BASE);
  const post = page.locator('section.post[data-id="p1"]');
  await post.hover();
  await post.locator('.msg-chevron').click();
  const menu = page.locator('#msg-menu');
  await expect(menu).toHaveAttribute('role', 'menu');
  const pill = page.locator('#msg-menu-reactions');
  const items = page.locator('#msg-menu-items');
  const pillBox = await pill.boundingBox();
  const itemsBox = await items.boundingBox();
  expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(itemsBox.y + 2);
  await expect(pill.locator('.msg-menu-react')).toHaveCount(7); // 6 quick + "+"
  await pill.getByRole('menuitem', { name: 'More reactions' }).click();
  await expect(pill.locator('.msg-menu-react')).toHaveCount(25); // back + 24 curated
  await pill.getByRole('menuitem', { name: 'React with 👍' }).click();
  await expect(menu).toBeHidden();
  await expect(post.locator('.reaction-chip.mine')).toContainText('👍');
});

test('keyboard focus opens the menu, arrows navigate, and Escape returns focus to the bubble', async ({ page }) => {
  const now = Date.now();
  const posts = [{ id: 'p1', text: 'keyboard', authorId: 'u2', author: 'bob', roomId: null, replyTo: null, editedAt: null, timestamp: now, reactions: [], myReactions: [], files: [] }];
  await stubApp(page, { posts, flag: "window.MESSAGE_MENU_ENABLED=true;" }); // legacy alias still works
  await page.goto(BASE);
  const bubble = page.locator('section.post[data-id="p1"] .bubble');
  await bubble.focus();
  await page.keyboard.press('Enter');
  const menu = page.locator('#msg-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Report' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Info' })).toHaveCount(0);
  const first = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label'));
  await page.keyboard.press('ArrowDown');
  const second = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label'));
  expect(second).not.toBe(first);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(bubble).toBeFocused();
});

test('reaction controls live only in the menu; chips reopen it and encrypted posts show none', async ({ page }) => {
  const now = Date.now();
  const base = { authorId: 'u1', author: 'alice', roomId: null, replyTo: null, editedAt: null, timestamp: now, files: [] };
  const posts = [
    { ...base, id: 'p1', text: 'reactable', reactions: [{ emoji: '👍', count: 1 }], myReactions: ['👍'] },
    { ...base, id: 'p2', text: '', encrypted: true, ciphertext: 'AAAA', nonce: 'AAAA', keyId: 'k1', encVersion: 1,
      reactions: [{ emoji: '👍', count: 1 }], myReactions: ['👍'] },
  ];
  await stubApp(page, { posts });
  await page.goto(BASE);
  const p1 = page.locator('section.post[data-id="p1"]');
  await expect(p1.locator('.reaction-picker')).toHaveCount(0);
  const chip = p1.locator('.reaction-chip');
  await expect(chip).toContainText('👍 1');
  await chip.click();
  await expect(page.locator('#msg-menu')).toBeVisible();
  await expect(page.locator('#msg-menu-reactions .msg-menu-react')).toHaveCount(7);

  const p2 = page.locator('section.post[data-id="p2"]');
  await expect(p2.locator('.reaction-chip')).toHaveCount(0);
  await expect(p2.locator('.reaction-picker')).toHaveCount(0);
  await p2.locator('.bubble').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#msg-menu')).toBeVisible();
  await expect(page.locator('#msg-menu-reactions .msg-menu-react')).toHaveCount(0);
});

test('message_menu=0 hides the chevron and starred view', async ({ page }) => {
  const now = Date.now();
  const posts = [{ id: 'p1', text: 'hidden menu', authorId: 'u1', author: 'alice', roomId: null, replyTo: null, editedAt: null, timestamp: now, reactions: [], myReactions: [], files: [] }];
  await stubApp(page, { posts, flag: 'window.message_menu=false;' });
  await page.goto(BASE);
  const post = page.locator('section.post[data-id="p1"]');
  await expect(post).toBeVisible();
  await expect(post.locator('.msg-chevron')).toHaveCount(0);
  await expect(page.locator('#starred-btn')).toBeHidden();
});
