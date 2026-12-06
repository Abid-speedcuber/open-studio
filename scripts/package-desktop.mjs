import {
  mkdir,
  cp,
  readFile,
  writeFile,
  rename,
  readdir,
  access,
  mkdtemp,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { downloadArtifact } from '@electron/get';
import { product } from '../packages/platform/src/product.ts';
import { auditWindowsDependencies } from './windows-dependencies.ts';
// marjuk06 start
import {
  isWindowsSigningConfigured,
  signWindowsBinary,
} from './windows-signing.mjs';
// marjuk06end
const flag =
  process.argv[2] || (process.platform === 'win32' ? '--windows' : '--linux');
if (!['--windows', '--linux'].includes(flag))
  throw new Error('Use --windows or --linux');
const platform = flag === '--windows' ? 'win32' : 'linux',
  label = platform === 'win32' ? 'windows' : 'linux',
  arch = process.env.STUDIO_BUILD_ARCH || 'x64';
if (!['x64', 'arm64'].includes(arch))
  throw new Error('Supported architectures: x64, arm64');
const require = createRequire(import.meta.url),
  electronDir = dirname(require.resolve('electron/package.json'));
const electron = JSON.parse(
  await readFile(join(electronDir, 'package.json'), 'utf8'),
);
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const slug = product.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
await mkdir('build/runtimes', { recursive: true });
let runtime = join(electronDir, 'dist');
if (platform !== process.platform || arch !== process.arch) {
  const checksums = JSON.parse(
    await readFile(join(electronDir, 'checksums.json'), 'utf8'),
  );
  const zip = await downloadArtifact({
    version: electron.version,
    artifactName: 'electron',
    platform,
    arch,
    checksums,
  });
  runtime = await mkdtemp(
    resolve('build/runtimes', platform + '-' + arch + '-'),
  );
  let extracted = false;
  for (const python of process.platform === 'win32'
    ? ['python', 'python3', 'py']
    : ['python3', 'python']) {
    const result = spawnSync(
      python,
      [
        fileURLToPath(new URL('./extract-runtime.py', import.meta.url)),
        zip,
        runtime,
        join(electronDir, 'checksums.json'),
      ],
      { stdio: 'inherit', shell: false },
    );
    if (result.error?.code === 'ENOENT') continue;
    if (result.status !== 0) throw new Error('Runtime extraction failed');
    extracted = true;
    break;
  }
  if (!extracted)
    throw new Error('Cross-platform builds require Python 3.11+.');
}
await access(join(runtime, platform === 'win32' ? 'electron.exe' : 'electron'));
await mkdir('release', { recursive: true });
const name = `${slug}-${pkg.version}-${label}-${arch}`,
  target = resolve('release', name),
  stage = await mkdtemp(resolve('release', '.stage-'));
for (const file of await readdir(runtime))
  await cp(join(runtime, file), join(stage, file), {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
const app = join(stage, 'resources', 'app');
await mkdir(app);
await cp('dist', join(app, 'dist'), { recursive: true });
const toolRoot = resolve('build/tools/ffmpeg', `${platform}-${arch}`);
const ffmpegBuild = JSON.parse(
  await readFile(join(toolRoot, 'build-info.json'), 'utf8'),
);
if (
  ffmpegBuild.platform !== platform ||
  ffmpegBuild.arch !== arch ||
  ffmpegBuild.license !== 'LGPL-2.1-or-later'
)
  throw new Error('Prepare the target LGPL FFmpeg before packaging');
if (
  createHash('sha256')
    .update(await readFile(join(toolRoot, ffmpegBuild.binary)))
    .digest('hex') !== ffmpegBuild.binarySha256
)
  throw new Error('Bundled FFmpeg integrity check failed');
const vendor = join(app, 'vendor', 'ffmpeg');
await mkdir(vendor, { recursive: true });
for (const file of ffmpegBuild.files) {
  if (
    typeof file !== 'string' ||
    file.includes('/') ||
    file.includes('\\') ||
    file.includes('..')
  )
    throw new Error('Invalid bundled tool file');
  await cp(join(toolRoot, file), join(vendor, file));
}

await mkdir(join(app, 'build'));
await cp('build/desktop', join(app, 'build', 'desktop'), { recursive: true });
await mkdir(join(app, 'node_modules'));
await cp('node_modules/ws', join(app, 'node_modules', 'ws'), {
  recursive: true,
});
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'README.md'])
  await cp(file, join(app, file));
await writeFile(
  join(app, 'package.json'),
  JSON.stringify(
    {
      name: pkg.name,
      productName: product.name,
      version: pkg.version,
      description: 'Self-hosted podcast studio',
      main: pkg.main,
      type: 'module',
      license: 'MIT',
      dependencies: { ws: pkg.dependencies.ws },
    },
    null,
    2,
  ),
);
const executable = slug + (platform === 'win32' ? '.exe' : '');
await rename(
  join(stage, platform === 'win32' ? 'electron.exe' : 'electron'),
  join(stage, executable),
);
const marker = {
  product: pkg.name,
  version: pkg.version,
  platform,
  arch,
  electron: electron.version,
};
if (platform === 'win32') {
  // marjuk06 start
  if (isWindowsSigningConfigured()) {
    console.log('Signing Windows application binaries...');
    await signWindowsBinary(join(vendor, 'ffmpeg.exe'));
    await signWindowsBinary(join(stage, executable));
  }
  // marjuk06end
  const audit = await auditWindowsDependencies(stage);
  await writeFile(
    join(stage, 'windows-dependencies.json'),
    JSON.stringify(audit, null, 2),
  );
  console.log(
    `Windows import audit passed: ${audit.binaries} PE binaries; no missing non-system DLLs.`,
  );
}
await writeFile(
  join(stage, 'build-info.json'),
  JSON.stringify(marker, null, 2),
);
try {
  const previous = JSON.parse(
    await readFile(join(target, 'build-info.json'), 'utf8'),
  );
  if (previous.product !== pkg.name)
    throw new Error('Existing output is not a recognized build');
  await mkdir('release/archive', { recursive: true });
  await rename(target, resolve('release/archive', name + '-' + Date.now()));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  try {
    await access(target);
    throw new Error(
      'Output exists without a build marker; move it aside before building.',
      { cause: error },
    );
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}
await rename(stage, target);
console.log(`Built ${label}/${arch}: ${join(target, executable)}`);
console.log(
  platform === 'win32'
    ? 'Portable Windows directory. Copy the entire folder to Windows and launch open-studio.exe. Unsigned; Windows runtime testing is still required.'
    : 'Portable Linux directory. Run the launcher from a desktop session.',
);
