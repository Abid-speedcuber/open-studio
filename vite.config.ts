import { defineConfig } from 'vitest/config';
import { rnnoiseWorkletCompatibility } from './scripts/rnnoise-worklet-plugin.ts';
import { runtimeNotices } from './scripts/runtime-notices.ts';
export default defineConfig({
  plugins: [
    rnnoiseWorkletCompatibility(),
    {
      name: 'runtime-license-notices',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'assets/third-party-notices.txt',
          source: runtimeNotices(),
        });
      },
    },
  ],
  worker: { format: 'es', plugins: () => [rnnoiseWorkletCompatibility()] },
  root: 'apps/web',
  envDir: process.cwd(),
  base: process.env.BASE_PATH || './',
  build: {
    outDir:
      process.env.STUDIO_BROWSER_TEST === '1'
        ? '../../build/browser-tests'
        : '../../dist',
    emptyOutDir: true,
  },
  server: { port: 5173, strictPort: true },
  test: { root: process.cwd(), include: ['tests/**/*.test.ts'] },
});
