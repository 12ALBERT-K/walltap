import { test, expect } from '@playwright/test';

test('settings modal saves prefs and opt-in shows only after first message', async ({ page }) => {
  // Keep the test's fake client: the real UMD bundle would overwrite it.
  await page.route('**/vendor/supabase.js', route => route.fulfill({
    contentType: 'application/javascript', body: '/* mocked by notify-ui.spec.mjs */',
  }));
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.SUPABASE_URL='https://example.supabase.co';window.SUPABASE_ANON_KEY='anon';"
  }));

  const prefs = { messages:true, mentions:true, calls:true, digest:true, quiet_start:null, quiet_end:null, tz:'UTC' };
  await page.route('**/api/notification-prefs', async route => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      Object.assign(prefs, body);
      return route.fulfill({ json: { prefs } });
    }
    return route.fulfill({ json: { prefs } });
  });
  await page.route('**/api/push/key', route => route.fulfill({ status: 404, json: { error: 'Push not configured.' } }));
  await page.route('**/api/posts**', route => route.fulfill({ json: [] }));
  await page.route('**/api/log-event', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/notifications/seen', route => route.fulfill({ json: { ok: true } }));

  await page.addInitScript(() => {
    window.supabase = {
      createClient() {
        return {
          auth: {
            getSession: async () => ({ data: { session: { access_token: 't', user: { id: 'u1', email: 'alice@walltap.local', user_metadata: { username: 'alice' } } } } }),
            onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
            signOut: async () => ({})
          },
          channel() { return { on(){ return this; }, subscribe(){ return this; }, send(){}, unsubscribe(){} }; },
          removeChannel(){},
          from(){ return { insert: async()=>({error:null}) }; }
        };
      }
    };
    Object.defineProperty(Notification, 'permission', { get: () => 'default', configurable: true });
  });

  await page.goto('http://localhost:4173/');
  await expect(page.locator('#logout-btn')).toBeVisible();
  await expect(page.locator('#notify-optin')).toBeHidden();
  await page.locator('#notify-btn').click();
  await expect(page.locator('#notify-modal')).toBeVisible();
  await page.locator('#pref-messages').uncheck();
  await page.locator('#pref-quiet-start').selectOption('22');
  await page.locator('#pref-quiet-end').selectOption('7');
  await page.locator('#notify-save').click();
  await expect(page.locator('#notify-modal-msg')).toHaveText('Saved.');
  await expect(page.locator('#notify-optin')).toBeHidden();
});
