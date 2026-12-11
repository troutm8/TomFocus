import { addAction, expect, signIn, signedIn, synced, test, titles } from './fixtures';

test('edits sync between two browsers', async ({ newDevice }) => {
  const a = await newDevice();
  await signedIn(a);
  await addAction(a, 'Buy milk');
  await synced(a);

  const b = await newDevice();
  await signedIn(b);
  await expect.poll(() => titles(b)).toContain('Buy milk');

  await b.locator('[data-task-input]').first().fill('Buy oat milk');
  await synced(b);
  await a.locator('.sync-main').click();
  await expect.poll(() => titles(a)).toContain('Buy oat milk');
});

test('a wrong password is refused, and repeated guessing is locked out', async ({ newDevice }) => {
  const page = await newDevice();
  await signIn(page, 'not it');
  await expect(page.locator('.login-error')).toHaveText('Wrong password');
  for (let i = 0; i < 9; i++) {
    await page.evaluate(() =>
      fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"x"}' }),
    );
  }
  await signIn(page); // even the right password, once locked
  await expect(page.locator('.login-error')).toContainText('Too many sign-in attempts');
});

test('"Sign out everywhere" signs out other browsers and clears their copy', async ({ newDevice }) => {
  const a = await newDevice();
  const b = await newDevice();
  await signedIn(a);
  await addAction(a, 'Private plan');
  await synced(a);
  await signedIn(b);
  await expect.poll(() => titles(b)).toContain('Private plan');

  await a.locator('.sync-logout').click();
  await a.locator('.signout-menu button', { hasText: 'everywhere' }).click();
  await expect(a.locator('.login-card')).toBeVisible();

  await b.locator('.sync-main').click();
  await expect(b.locator('.login-card')).toBeVisible();
  await expect
    .poll(() => b.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('tomfocus-data') ?? '{}').state?.tasks ?? {})))
    .toEqual([]);
});

test('edits made offline survive the session ending, and sync after signing in', async ({ newDevice, request }) => {
  const a = await newDevice();
  await signedIn(a);
  await a.context().setOffline(true);
  await addAction(a, 'Written on the train');
  await a.waitForTimeout(600);
  await request.get('/__test/end-sessions');
  await a.context().setOffline(false);
  await a.reload();
  await expect(a.locator('.login-card')).toBeVisible();
  await signedIn(a);
  await synced(a);

  const b = await newDevice();
  await signedIn(b);
  await expect.poll(() => titles(b)).toContain('Written on the train');
});

test('a backup can be restored', async ({ newDevice }) => {
  const page = await newDevice();
  await signedIn(page);
  await addAction(page, 'Original title');
  await synced(page);
  await synced(page); // the next sync makes the day's backup

  await page.locator('[data-task-input]').first().fill('Changed by mistake');
  await synced(page);

  await page.getByRole('button', { name: 'Import' }).click();
  const list = page.locator('.backup-list li');
  await expect(list.first()).toContainText('Daily');
  await list.filter({ hasText: 'Daily' }).getByRole('button', { name: 'Restore' }).click();
  await expect(page.locator('.import-summary')).toContainText('Restored the backup');
  await page.locator('.import-dialog .modal-actions').getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('1'); // Inbox
  await expect.poll(() => titles(page)).toEqual(['Original title']);

  // What was there before the restore was backed up too.
  await page.getByRole('button', { name: 'Import' }).click();
  await expect(page.locator('.backup-list')).toContainText('Before a restore');
});

test('the server sends security headers', async ({ request }) => {
  const res = await request.get('/');
  const h = res.headers();
  expect(h['content-security-policy']).toContain("script-src 'self'");
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['x-content-type-options']).toBe('nosniff');
});
