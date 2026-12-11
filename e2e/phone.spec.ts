import type { Page } from '@playwright/test';
import { expect, signedIn, synced, test, titles } from './fixtures';

/** Real touch events (Playwright's tap alone can't swipe). */
async function swipe(page: Page, rowIndex: number, dx: number) {
  const cdp = await page.context().newCDPSession(page);
  const box = (await page.locator('.row-wrap').nth(rowIndex).boundingBox())!;
  const y = box.y + box.height / 2;
  const x0 = dx > 0 ? box.x + 60 : box.x + box.width - 60;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
  await touch('touchStart', x0);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', x0 + (dx * i) / 10);
    await page.waitForTimeout(16);
  }
  await touch('touchEnd');
}

test('phone: add an action, swipe to flag and to complete', async ({ newDevice }) => {
  const page = await newDevice();
  await signedIn(page);
  await expect(page.locator('.tabbar')).toBeVisible();

  await page.locator('.fab').click();
  await page.keyboard.type('Call the plumber');
  await page.keyboard.press('Enter'); // next action
  await page.keyboard.type('Renew registration');
  await page.keyboard.press('Escape');
  await expect.poll(() => titles(page)).toEqual(['Call the plumber', 'Renew registration']);

  await swipe(page, 1, -220);
  await expect(page.locator('.row-wrap').nth(1).locator('.row-flag')).toHaveClass(/on/);

  await swipe(page, 0, 220);
  await expect(page.locator('.row-wrap').nth(0).locator('.row')).toHaveClass(/avail-completed/);
  await synced(page);
});
