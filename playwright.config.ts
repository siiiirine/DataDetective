import { defineConfig, devices } from '@playwright/test';

// SITE_URL=https://… tests a published site instead of the local build.
const site = process.env['SITE_URL'];

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 240_000,
  // Python and the million-row check are memory-heavy, so browsers are not run without limit.
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: site ?? 'http://localhost:4173', actionTimeout: 10_000,
    // Movement is tested on its own in media.spec.ts; elsewhere it would only add waiting.
    contextOptions: { reducedMotion: 'reduce' }, 
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  ...(site ? {} : { webServer: { command: 'npm run preview', url: 'http://localhost:4173', reuseExistingServer: !process.env['CI'] } }),
});
