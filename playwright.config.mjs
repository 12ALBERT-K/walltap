import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.mjs/,
  fullyParallel: false,
  use: {
    baseURL: 'http://localhost:4173/',
    viewport: { width: 1280, height: 720 },
  },
  webServer: {
    command: 'node scripts/static-server.js',
    url: 'http://localhost:4173/',
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
