import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { downloadArtifact } from '@electron/get';
const require = createRequire(import.meta.url);
const directory = dirname(require.resolve('electron/package.json'));
const version = JSON.parse(
  await readFile(join(directory, 'package.json'), 'utf8'),
).version;
const install = spawnSync(process.execPath, [join(directory, 'install.js')], {
  stdio: 'inherit',
});
if (install.status === 0) process.exit(0);
if (process.platform !== 'linux')
  throw new Error(
    'Electron runtime extraction failed. See upstream system requirements.',
  );
// Some older Linux CPUs cannot execute the native ZIP extractor. Preserve the
// official artifact/checksum verification and use Python's bounded extractor.
const zip = await downloadArtifact({
  version,
  artifactName: 'electron',
  platform: process.platform,
  arch: process.arch,
  checksums: JSON.parse(
    await readFile(join(directory, 'checksums.json'), 'utf8'),
  ),
});
const fallback = spawnSync(
  'python3',
  [new URL('./unpack-electron.py', import.meta.url).pathname, zip, directory],
  { stdio: 'inherit' },
);
if (fallback.status !== 0)
  throw new Error('Electron runtime extraction failed');
