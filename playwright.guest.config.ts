import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/guest',
  outputDir: 'test-results/guest',
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: 'http://127.0.0.1:5181',
    permissions: ['microphone', 'camera'],
    viewport: { width: 390, height: 844 },
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    },
  },
  webServer: {
    command: 'npm run dev -- --port 5181',
    url: 'http://127.0.0.1:5181',
    reuseExistingServer: false,
  },
});
