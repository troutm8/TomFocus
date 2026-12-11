import { type Browser, type Page, test as base, expect } from '@playwright/test';

export const PASSWORD = 'secret';

/** Opens a fresh browser (its own cookies and storage), collecting any security-policy violations or crashes. */
async function openApp(browser: Browser, problems: string[], options = {}): Promise<Page> {
  const ctx = await browser.newContext(options);
  await ctx.addInitScript(() =>
    document.addEventListener('securitypolicyviolation', (e) =>
      console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`),
    ),
  );
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && m.text().startsWith('CSP') && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(`Page error: ${e.message}`));
  page.on('dialog', (d) => void d.accept());
  await page.goto('/');
  return page;
}

export const test = base.extend<{ problems: string[]; newDevice: (options?: object) => Promise<Page> }>({
  // eslint-disable-next-line no-empty-pattern
  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    expect(problems, 'no security-policy violations or page errors').toEqual([]);
  },
  newDevice: async ({ browser, problems, request, contextOptions }, use) => {
    await request.get('/__test/reset');
    await use((options = {}) => openApp(browser, problems, { ...contextOptions, ...options }));
  },
});

export { expect };

export async function signIn(page: Page, password = PASSWORD) {
  await page.fill('input[type=password]', password);
  await page.click('button[type=submit]');
}

export async function signedIn(page: Page) {
  await signIn(page);
  await expect(page.locator('.sync-status.sync-synced')).toBeAttached();
}

export const titles = (page: Page) =>
  page.locator('[data-task-input]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));

/** Adds an Inbox action with the keyboard (desktop). */
export async function addAction(page: Page, title: string) {
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await page.keyboard.type(title);
  await page.keyboard.press('Escape');
}

/** Waits until local edits have reached the server. */
export async function synced(page: Page) {
  // The sync button is in the sidebar, which is a closed drawer on phones, so click it directly.
  await page.locator('.sync-main').dispatchEvent('click');
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('tomfocus-sync') ?? '{}').pending), { timeout: 10_000 })
    .toEqual({});
  await expect(page.locator('.sync-status.sync-synced')).toBeAttached();
}
