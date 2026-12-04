import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/desktop',
  outputDir: 'test-results/native',
  workers: 1,
  timeout: 120000,
  use: {
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    },
  },
  reporter: 'list',
});
