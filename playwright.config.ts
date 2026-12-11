import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests against the full app (scripts/dev-server.ts: built app + API + in-memory Postgres).
 * Run `npm run build` first, then `npm run e2e`.
 */
const PORT = 4175;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1, // tests share one server and reset its database
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1300, height: 850 } }, testIgnore: /phone/ },
    { name: 'phone', use: { ...devices['iPhone 15'], browserName: 'chromium' }, testMatch: /phone/ },
  ],
  webServer: {
    command: 'npx tsx scripts/dev-server.ts',
    url: `http://localhost:${PORT}/api/session`,
    env: { PORT: String(PORT), TOMFOCUS_TEST: '1', APP_PASSWORD: 'secret' },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
