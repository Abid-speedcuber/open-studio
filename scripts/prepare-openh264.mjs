import { mkdir, readFile, writeFile, open, access, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { resolve, join, relative } from 'node:path';
import { availableParallelism } from 'node:os';
const version = '2.7.0';
const sha256 =
  '5178775c8b440073e70920e97d195efff721c0e56d0a78cc82c919e95d54924d';
const hash = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
function checked(program, args, cwd) {
  const result = spawnSync(program, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `${program}: ${result.error?.message || result.stderr?.slice(-2000)}`,
    );
  return result.stdout;
}
export async function prepareOpenH264(platform, arch, crossPrefix) {
  const root = resolve('build/tools'),
    target = join(root, 'openh264', `${platform}-${arch}`),
    source = join(root, 'source', `openh264-${version}`),
    work = join(target, '.work'),
    prefix = join(target, 'installed');
  const archive = resolve('build/tool-downloads', `openh264-${version}.tar.gz`);
  await mkdir('build/tool-downloads', { recursive: true });
  let cached = false;
  try {
    cached = (await hash(archive)) === sha256;
  } catch {
    /* First build. */
  }
  if (!cached) {
    console.log(`Downloading pinned OpenH264 ${version} source`);
    const response = await fetch(
      `https://codeload.github.com/cisco/openh264/tar.gz/refs/tags/v${version}`,
      { signal: AbortSignal.timeout(300000) },
    );
    if (!response.ok || !response.body)
      throw new Error('OpenH264 source download failed');
    const out = await open(archive, 'w');
    let bytes = 0;
    try {
      for await (const part of response.body) {
        bytes += part.length;
        if (bytes > 128 * 1024 * 1024)
          throw new Error('OpenH264 source exceeds download limit');
        await out.writeFile(part);
      }
    } finally {
      await out.close();
    }
  }
  if ((await hash(archive)) !== sha256)
    throw new Error('OpenH264 source checksum mismatch');
  await mkdir(join(root, 'source'), { recursive: true });
  try {
    await access(join(source, 'Makefile'));
  } catch {
    const tarArchive = relative(process.cwd(), archive).replaceAll('\\', '/');
    const tarDestination = relative(
      process.cwd(),
      join(root, 'source'),
    ).replaceAll('\\', '/');
    const listing = checked('tar', ['-tzf', tarArchive]);
    if (
      listing
        .split('\n')
        .some((p) => p.startsWith('/') || p.split('/').includes('..'))
    )
      throw new Error('Unsafe OpenH264 archive');
    checked('tar', ['-xzf', tarArchive, '-C', tarDestination]);
  }
  await mkdir(work, { recursive: true });
  const library = join(prefix, 'lib', 'libopenh264.a');
  const buildPrefix =
    process.platform === 'win32'
      ? checked('cygpath', ['-u', prefix]).trim()
      : prefix;
  const args = [
    '-f',
    relative(work, join(source, 'Makefile')).replaceAll('\\', '/'),
    `OS=${platform === 'win32' ? 'mingw_nt' : 'linux'}`,
    `ARCH=${arch === 'x64' ? 'x86_64' : 'arm64'}`,
    'USE_ASM=No',
    'BUILDTYPE=Release',
    `CC=${crossPrefix}gcc`,
    `CXX=${crossPrefix}g++`,
    `AR=${crossPrefix}ar`,
    `PREFIX=${buildPrefix}`,
    '-j',
    String(Math.min(2, availableParallelism())),
    'install-static',
  ];
  let ready = false;
  try {
    const info = JSON.parse(
      await readFile(join(target, 'build-info.json'), 'utf8'),
    );
    await access(join(prefix, 'include', 'wels', 'codec_api.h'));
    await access(join(prefix, 'lib', 'pkgconfig', 'openh264.pc'));
    ready =
      info.sha256 === sha256 &&
      info.recipe === 1 &&
      info.librarySha256 === (await hash(library));
  } catch {
    /* Build. */
  }
  if (!ready) {
    // Generated dependency files can retain paths from another checkout.
    await rm(work, { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    checked(crossPrefix + 'g++', ['--version']);
    console.log(
      `Building static OpenH264: ${platform}/${arch}; ${join(target, 'build.log')}`,
    );
    const log = await open(join(target, 'build.log'), 'w');
    try {
      await new Promise((resolve, reject) => {
        const child = spawn('make', args, {
          cwd: work,
          stdio: ['ignore', log.fd, log.fd],
          windowsHide: true,
          shell: false,
        });
        child.on('error', reject);
        child.on('exit', (code) =>
          code === 0
            ? resolve()
            : reject(new Error('OpenH264 build failed; inspect build.log')),
        );
      });
    } finally {
      await log.close();
    }
    await writeFile(
      join(target, 'build-info.json'),
      JSON.stringify(
        {
          version,
          sha256,
          recipe: 1,
          librarySha256: await hash(library),
          args,
        },
        null,
        2,
      ),
    );
  }
  // make install writes an absolute prefix. Cached toolchains may be restored
  // into a different checkout path, so resolve it from the .pc file instead.
  const pkgConfig = join(prefix, 'lib', 'pkgconfig', 'openh264.pc');
  const metadata = await readFile(pkgConfig, 'utf8');
  const relocatable = metadata
    .replace(/^prefix=.*$/m, 'prefix=${pcfiledir}/../..')
    .replace(/^libdir=.*$/m, 'libdir=${prefix}/lib')
    .replace(/^includedir=.*$/m, 'includedir=${prefix}/include');
  if (metadata !== relocatable) await writeFile(pkgConfig, relocatable);
  return {
    version,
    sha256,
    prefix,
    archive,
    license: join(source, 'LICENSE'),
    args,
    librarySha256: await hash(library),
  };
}
