import { defineConfig } from '@playwright/test';

// NextURL normalizes loopback addresses to localhost on redirects.
const baseURL = 'http://localhost:3286';

export default defineConfig({
  testDir: './tests',
  use: { baseURL },
  webServer: {
    command: 'npm run build && npm run start -- --hostname 127.0.0.1 --port 3286',
    env: { NEXT_DIST_DIR: '.next-prod' },
    url: baseURL,
    timeout: 120_000,
  },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1280, height: 960 } } },
    {
      name: 'phone',
      use: { browserName: 'webkit', isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } },
    },
  ],
});
