import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url),
  vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
const env = {
  ...process.env,
  STUDIO_BROWSER_TEST: '1',
  VITE_ENABLE_WEB_HOST: 'true',
  VITE_SIGNALING_URL: 'http://127.0.0.1:8787',
};
await new Promise((resolve, reject) => {
  const build = spawn(process.execPath, [vite, 'build'], {
    stdio: 'inherit',
    env,
    shell: false,
  });
  build.once('error', reject);
  build.once('exit', (code) =>
    code === 0 ? resolve() : reject(new Error('Browser test build failed')),
  );
});
const preview = spawn(
  process.execPath,
  [vite, 'preview', '--host', '127.0.0.1', '--port', '5173', '--strictPort'],
  { stdio: 'inherit', env, shell: false },
);
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    preview.kill(signal);
  });
preview.once('exit', (code) => process.exit(code || 0));
