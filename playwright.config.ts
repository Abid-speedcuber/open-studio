import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results/browser',
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    permissions: ['microphone', 'camera', 'clipboard-write'],
    channel: process.env.PLAYWRIGHT_CHANNEL,
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node scripts/serve-browser-tests.mjs',
      env: {
        VITE_ENABLE_WEB_HOST: 'true',
        VITE_SIGNALING_URL: 'http://127.0.0.1:8787',
      },
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev:signaling',
      url: 'http://127.0.0.1:8787',
      reuseExistingServer: !process.env.CI,
    },
  ],
  reporter: 'list',
});
