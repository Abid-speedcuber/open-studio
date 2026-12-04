import { copyFile, mkdir } from 'node:fs/promises';
await mkdir('build/desktop/apps/desktop/src', { recursive: true });
await copyFile(
  'apps/desktop/src/preload.cjs',
  'build/desktop/apps/desktop/src/preload.cjs',
);
