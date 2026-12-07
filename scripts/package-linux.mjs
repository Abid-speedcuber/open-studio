import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  linuxArchitectures,
  linuxPackageNames,
  packageConfiguration,
} from './linux-packaging.ts';
import {
  checked,
  prepareLinuxPackagingTools,
} from './linux-packaging-tools.mjs';

const arch = process.env.STUDIO_BUILD_ARCH || 'x64';
if (process.platform !== 'linux' || !linuxArchitectures[arch])
  throw new Error('Use an x64/arm64 Linux target');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const argument = process.argv.slice(2);
const options = {};
for (let i = 0; i < argument.length; i += 2) {
  if (!['--input', '--output'].includes(argument[i]) || !argument[i + 1])
    throw new Error(
      'Usage: node scripts/package-linux.mjs [--input <portable-directory>] [--output <directory>]',
    );
  options[argument[i]] = argument[i + 1];
}
const input = resolve(
  options['--input'] || `release/open-studio-${pkg.version}-linux-${arch}`,
);
const destination = resolve(options['--output'] || 'release');
const marker = JSON.parse(
  await readFile(join(input, 'build-info.json'), 'utf8'),
);
if (
  marker.version !== pkg.version ||
  marker.arch !== arch ||
  marker.platform !== 'linux' ||
  marker.product !== pkg.name
)
  throw new Error('Build a matching Linux portable directory first');
for (const file of [
  'open-studio',
  'chrome-sandbox',
  'resources/app/vendor/ffmpeg/ffmpeg',
]) {
  if (!(await stat(join(input, file))).isFile())
    throw new Error(`Missing portable component: ${file}`);
}

// File extensions cannot make newer libc requirements compatible with older
// distributions. Enforce the declared Ubuntu 22.04 / Debian 12 baseline.
async function checkAbi(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await checkAbi(path);
      continue;
    }
    if (!entry.isFile()) continue;
    const file = await open(path, 'r'),
      magic = Buffer.alloc(4);
    try {
      await file.read(magic, 0, 4, 0);
    } finally {
      await file.close();
    }
    if (!magic.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) continue;
    const result = spawnSync('readelf', ['--version-info', path], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    });
    if (result.error || result.status !== 0)
      throw new Error(`Cannot inspect Linux ABI: ${path}`);
    for (const match of result.stdout.matchAll(
      /Name: (GLIBC|GLIBCXX)_(\d+(?:\.\d+)+)/g,
    )) {
      const version = match[2].split('.').map(Number),
        limit = match[1] === 'GLIBC' ? [2, 35, 0] : [3, 4, 29];
      let newer = false;
      for (let i = 0; i < Math.max(version.length, limit.length); i++) {
        if ((version[i] || 0) !== (limit[i] || 0)) {
          newer = (version[i] || 0) > (limit[i] || 0);
          break;
        }
      }
      if (newer)
        throw new Error(
          `${relative(input, path)} requires ${match[1]}_${match[2]}. Rebuild on the Ubuntu 22.04 Linux workflow before packaging.`,
        );
    }
  }
}
await checkAbi(input);
const tools = await prepareLinuxPackagingTools(arch);
await mkdir('build/linux-packages', { recursive: true });
await mkdir(destination, { recursive: true });
const work = await mkdtemp(resolve('build/linux-packages/stage-'));
const output = join(work, 'output');
await mkdir(output);
const names = linuxPackageNames(pkg.version, arch);
try {
  const app = join(work, 'app');
  await cp(input, app, { recursive: true });
  await chmod(join(app, 'chrome-sandbox'), 0o4755);
  for (const file of [
    'open-studio',
    'open-studio.desktop',
    'open-studio.svg',
    'io.github.abidspeedcuber.OpenStudio.metainfo.xml',
  ])
    await copyFile(join('assets/linux', file), join(work, file));
  await chmod(join(work, 'open-studio'), 0o755);
  const png = join(work, 'open-studio.png');
  if (
    spawnSync('rsvg-convert', ['--version'], { stdio: 'ignore' }).status === 0
  ) {
    checked('rsvg-convert', [
      '--width',
      '512',
      '--height',
      '512',
      '--output',
      png,
      join(work, 'open-studio.svg'),
    ]);
  } else {
    checked('convert', [
      '-background',
      'none',
      join(work, 'open-studio.svg'),
      '-resize',
      '512x512',
      png,
    ]);
  }
  checked('desktop-file-validate', [join(work, 'open-studio.desktop')]);
  await mkdir(join(app, 'resources/app/assets'), { recursive: true });
  await copyFile(png, join(app, 'resources/app/assets/open-studio.png'));
  const config = join(work, 'nfpm.json');
  await writeFile(
    config,
    JSON.stringify(packageConfiguration(work, pkg.version, arch), null, 2),
  );
  for (const format of ['deb', 'rpm', 'archlinux']) {
    if (format === 'archlinux')
      await rename(join(app, 'chrome-sandbox'), join(work, 'chrome-sandbox'));
    try {
      checked(tools.nfpm, [
        'package',
        '--config',
        config,
        '--packager',
        format,
        '--target',
        join(output, names[format]),
      ]);
    } finally {
      if (format === 'archlinux')
        await rename(join(work, 'chrome-sandbox'), join(app, 'chrome-sandbox'));
    }
  }

  const appDir = join(work, 'Open-Studio.AppDir');
  await mkdir(join(appDir, 'usr/lib'), { recursive: true });
  await rename(app, join(appDir, 'usr/lib/open-studio'));
  await copyFile('assets/linux/AppRun', join(appDir, 'AppRun'));
  await chmod(join(appDir, 'AppRun'), 0o755);
  for (const file of [
    'open-studio.desktop',
    'open-studio.svg',
    'open-studio.png',
  ])
    await copyFile(join(work, file), join(appDir, file));
  await symlink('open-studio.png', join(appDir, '.DirIcon'));
  const metadata = join(appDir, 'usr/share/metainfo');
  await mkdir(metadata, { recursive: true });
  await copyFile(
    join(work, 'io.github.abidspeedcuber.OpenStudio.metainfo.xml'),
    join(metadata, 'io.github.abidspeedcuber.OpenStudio.metainfo.xml'),
  );
  const vendor = join(
    appDir,
    'usr/lib/open-studio/resources/app/vendor/appimage-runtime',
  );
  await mkdir(vendor, { recursive: true });
  await copyFile(
    tools.source,
    join(vendor, 'type2-runtime-20251108-source.tar.gz'),
  );
  await copyFile(tools.fuse, join(vendor, 'fuse-3.15.0-source.tar.xz'));
  for (const [source, member, destination] of [
    [tools.source, 'type2-runtime-20251108/LICENSE', 'LICENSE'],
    [tools.fuse, 'fuse-3.15.0/LGPL2.txt', 'libfuse-LGPL2.txt'],
  ]) {
    const result = spawnSync('tar', ['-xOf', source, member], {
      encoding: 'utf8',
    });
    if (result.error || result.status !== 0)
      throw new Error('Could not include AppImage runtime license');
    await writeFile(join(vendor, destination), result.stdout);
  }
  await writeFile(
    join(vendor, 'BUILDING.txt'),
    'Unmodified AppImage type2-runtime 20251108. Official runtime SHA-256 is pinned in scripts/linux-packaging-tools.mjs. Corresponding runtime and LGPL libfuse sources are included. Runtime build instructions and the libfuse patch are in the runtime source archive under BUILD.md and scripts/.\nhttps://github.com/AppImage/type2-runtime/tree/20251108\n',
  );
  checked(
    tools.appimagetool,
    [
      '--no-appstream',
      '--comp',
      'zstd',
      '--mksquashfs-opt',
      '-processors',
      '--mksquashfs-opt',
      '2',
      '--runtime-file',
      tools.runtime,
      appDir,
      join(output, names.appimage),
    ],
    {
      env: {
        ...process.env,
        ARCH: linuxArchitectures[arch].linux,
        VERSION: pkg.version,
      },
    },
  );
  await chmod(join(output, names.appimage), 0o755);
  for (const name of Object.values(names)) {
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(join(output, name)))
      hash.update(bytes);
    await writeFile(
      join(output, name + '.sha256'),
      `${hash.digest('hex')}  ${name}\n`,
    );
    await rename(join(output, name), join(destination, name));
    await rename(
      join(output, name + '.sha256'),
      join(destination, name + '.sha256'),
    );
    console.log(`Built Linux package: ${join(destination, name)}`);
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
