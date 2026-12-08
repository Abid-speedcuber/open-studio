import { prepareOpenH264 } from './prepare-openh264.mjs';
import {
  mkdir,
  readFile,
  writeFile,
  copyFile,
  access,
  open,
  rm,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { join, resolve, relative } from 'node:path';
const version = '8.1.4',
  sha256 = '8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac';
const platform =
  process.argv[2] === '--windows'
    ? 'win32'
    : process.argv[2] === '--linux'
      ? 'linux'
      : process.platform;
const arch =
  process.env.STUDIO_BUILD_ARCH ||
  (['--windows', '--linux'].includes(process.argv[2]) ? 'x64' : process.arch);
if (!['linux', 'win32'].includes(platform) || !['x64', 'arm64'].includes(arch))
  throw new Error('FFmpeg supports Linux/Windows x64/arm64 targets');
const root = resolve('build/tools'),
  target = join(root, 'ffmpeg', `${platform}-${arch}`),
  binary = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
try {
  const previous = JSON.parse(
    await readFile(join(target, 'build-info.json'), 'utf8'),
  );
  await access(join(target, binary));
  if (
    previous.sha256 === sha256 &&
    previous.recipe === 3 &&
    previous.binarySha256 === (await hash(join(target, binary)))
  ) {
    console.log(`Bundled FFmpeg ready: ${platform}/${arch}`);
    process.exit(0);
  }
} catch {
  /* Prepare the pinned source build. */
}
await mkdir(target, { recursive: true });
await mkdir(join(root, 'source'), { recursive: true });
await mkdir('build/tool-downloads', { recursive: true });
const archive = resolve('build/tool-downloads', `ffmpeg-${version}.tar.xz`);
async function hash(path) {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}
let cached = false;
try {
  cached = (await hash(archive)) === sha256;
} catch {
  /* Download once. */
}
if (!cached) {
  console.log(`Downloading FFmpeg ${version} source`);
  const response = await fetch(
    `https://ffmpeg.org/releases/ffmpeg-${version}.tar.xz`,
    { signal: AbortSignal.timeout(120000) },
  );
  if (!response.ok || !response.body)
    throw new Error('FFmpeg source download failed');
  let total = 0;
  const file = await open(archive, 'w');
  try {
    for await (const part of response.body) {
      total += part.length;
      if (total > 32 * 1024 * 1024)
        throw new Error('Source archive exceeds its bound');
      await file.writeFile(part);
    }
  } finally {
    await file.close();
  }
}
if ((await hash(archive)) !== sha256)
  throw new Error('FFmpeg source checksum mismatch');
function checked(program, args, cwd, env = process.env) {
  const result = spawnSync(program, args, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    shell: false,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `${program} failed: ${result.error?.message || result.stderr?.slice(-2500) || result.stdout?.slice(-2500)}`,
    );
  return result.stdout;
}
const source = join(root, 'source', `ffmpeg-${version}`);
try {
  await access(join(source, 'configure'));
} catch {
  const tarArchive = relative(process.cwd(), archive).replaceAll('\\', '/');
  const tarDestination = relative(
    process.cwd(),
    join(root, 'source'),
  ).replaceAll('\\', '/');
  const listing = checked('tar', ['-tf', tarArchive]);
  if (
    listing
      .split('\n')
      .some((p) => p.startsWith('/') || p.split('/').includes('..'))
  )
    throw new Error('Unsafe source archive');
  checked('tar', ['-xf', tarArchive, '-C', tarDestination]);
}
const cross = platform !== process.platform || arch !== process.arch;
const prefix = cross
  ? platform === 'win32'
    ? arch === 'x64'
      ? 'x86_64-w64-mingw32-'
      : 'aarch64-w64-mingw32-'
    : arch === 'arm64'
      ? 'aarch64-linux-gnu-'
      : 'x86_64-linux-gnu-'
  : '';
checked(prefix + 'gcc', ['--version']);
checked('make', ['--version']);
const codec = await prepareOpenH264(platform, arch, prefix);
const work = join(target, '.work');
// FFmpeg's generated Makefile embeds the source checkout's absolute path.
// Reconfigure from fresh intermediates after a checkout/cache has moved.
let previousSource = '';
try {
  previousSource = await readFile(join(work, '.studio-source-path'), 'utf8');
} catch {
  /* Older build caches have no location marker. */
}
if (previousSource !== source) await rm(work, { recursive: true, force: true });
await mkdir(work, { recursive: true });
await writeFile(join(work, '.studio-source-path'), source);
const args = [
  '--disable-everything',
  '--disable-autodetect',
  '--disable-network',
  '--disable-doc',
  '--disable-debug',
  '--disable-x86asm',
  '--disable-gpl',
  '--disable-nonfree',
  '--disable-version3',
  '--disable-shared',
  '--enable-static',
  '--enable-small',
  '--disable-programs',
  '--enable-ffmpeg',
  '--disable-avdevice',
  '--enable-protocol=file,pipe',
  '--enable-demuxer=concat,matroska,wav',
  '--enable-muxer=wav,webm,matroska,mp4,mov',
  '--enable-libopenh264',
  '--pkg-config-flags=--static',
  '--enable-decoder=opus,vorbis,vp8,vp9,pcm_s16le,pcm_s24le,pcm_f32le',
  '--enable-encoder=pcm_s16le,libopenh264,aac',
  '--enable-bsf=h264_mp4toannexb,extract_extradata',
  '--enable-parser=opus,vorbis,vp8,vp9',
  '--enable-filter=aresample,adelay,anull,abuffer,abuffersink,aformat,format,atrim,asetpts',
  ...(platform === 'win32'
    ? [
        '--target-os=mingw32',
        '--extra-ldflags=-static',
        '--extra-libs=-lstdc++ -lwinpthread',
      ]
    : []),
  ...(cross
    ? [
        '--enable-cross-compile',
        '--pkg-config=pkg-config',
        `--arch=${arch === 'x64' ? 'x86_64' : 'aarch64'}`,
        `--cross-prefix=${prefix}`,
      ]
    : []),
];
console.log(`Configuring minimal LGPL FFmpeg for ${platform}/${arch}`);
const pkgConfigDirectory =
  process.platform === 'win32'
    ? checked('cygpath', ['-u', join(codec.prefix, 'lib', 'pkgconfig')]).trim()
    : join(codec.prefix, 'lib', 'pkgconfig');
checked(
  'bash',
  [relative(work, join(source, 'configure')).replaceAll('\\', '/'), ...args],
  work,
  {
    ...process.env,
    PKG_CONFIG_PATH: pkgConfigDirectory,
    PKG_CONFIG_LIBDIR: pkgConfigDirectory,
  },
);
const configuration = await readFile(join(work, 'config.h'), 'utf8');
if (
  !['GPL', 'NONFREE', 'VERSION3'].every((key) =>
    configuration.includes(`#define CONFIG_${key} 0`),
  )
)
  throw new Error('FFmpeg license configuration was not LGPL-only');
console.log(`Compiling FFmpeg; log: ${join(target, 'build.log')}`);
const log = await open(join(target, 'build.log'), 'w');
try {
  await new Promise((resolve, reject) => {
    const child = spawn(
      'make',
      ['-j', String(Math.min(4, availableParallelism()))],
      {
        cwd: work,
        stdio: ['ignore', log.fd, log.fd],
        windowsHide: true,
        shell: false,
      },
    );
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error('FFmpeg build failed; inspect build.log')),
    );
  });
} finally {
  await log.close();
}
await copyFile(join(work, binary), join(target, binary));
await copyFile(archive, join(target, `ffmpeg-${version}-source.tar.xz`));
await copyFile(
  codec.archive,
  join(target, `openh264-${codec.version}-source.tar.gz`),
);
await copyFile(codec.license, join(target, 'OpenH264-LICENSE'));
await writeFile(
  join(target, 'OpenH264-BUILD.json'),
  JSON.stringify(codec, null, 2),
);
for (const file of ['COPYING.LGPLv2.1', 'LICENSE.md'])
  await copyFile(join(source, file), join(target, file));
await writeFile(
  join(target, 'BUILDING.txt'),
  `FFmpeg ${version}, independently executed command-line utility (LGPL-2.1-or-later).\nSource archive included; SHA-256 ${sha256}\nUnpack the source, make a separate build directory, run its configure script with the following arguments, then make. Install gcc/make/bash for Linux; MinGW gcc/make/bash for Windows or cross builds. OpenH264 2.7.0 (BSD-2-Clause) is statically linked for H.264 MP4 exports. Its source, license and build arguments are included alongside FFmpeg. Build it with the included OpenH264-BUILD.json arguments first, then set PKG_CONFIG_PATH/PKG_CONFIG_LIBDIR to its private installed lib/pkgconfig before configuring FFmpeg.\n${JSON.stringify(args, null, 2)}\n`,
);
await writeFile(
  join(target, 'build-info.json'),
  JSON.stringify(
    {
      version,
      sha256,
      recipe: 3,
      openh264: {
        version: codec.version,
        sha256: codec.sha256,
        librarySha256: codec.librarySha256,
      },
      binarySha256: await hash(join(target, binary)),
      platform,
      arch,
      license: 'LGPL-2.1-or-later',
      binary,
      configure: args,
      compiler: checked(prefix + 'gcc', ['--version']).split('\n')[0],
      files: [
        binary,
        `ffmpeg-${version}-source.tar.xz`,
        `openh264-${codec.version}-source.tar.gz`,
        'OpenH264-LICENSE',
        'OpenH264-BUILD.json',
        'COPYING.LGPLv2.1',
        'LICENSE.md',
        'BUILDING.txt',
        'build-info.json',
      ],
    },
    null,
    2,
  ),
);
console.log(`Built private FFmpeg: ${join(target, binary)}`);
