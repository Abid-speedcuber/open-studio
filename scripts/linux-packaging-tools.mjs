import { access, chmod, mkdir, open, readFile, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

export function checked(program, args, options = {}) {
  const result = spawnSync(program, args, {
    stdio: 'inherit',
    shell: false,
    ...options,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `${program} failed: ${result.error?.message || result.status}`,
    );
}

const hashes = {
  x64: {
    nfpm: '2afaa5ffb5e3493402e31e7c67a5a1fb42133e3f66fc315ca0051934125561c7',
    tool: 'ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0',
    runtime: '2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d',
  },
  arm64: {
    nfpm: 'd4eee71839e92c68cbd3b101640bad32d2856fc551acae0635be9118e48c9d9c',
    tool: 'f0837e7448a0c1e4e650a93bb3e85802546e60654ef287576f46c71c126a9158',
    runtime: '00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444',
  },
};

async function download(url, target, expected) {
  const hash = async () =>
    createHash('sha256')
      .update(await readFile(target))
      .digest('hex');
  try {
    if ((await hash()) === expected) return;
  } catch {
    /* First download. */
  }
  console.log(`Downloading pinned packaging tool: ${url}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(300000) });
  if (!response.ok || !response.body)
    throw new Error(`Download failed: ${response.status} ${url}`);
  const temporary = target + '.part',
    file = await open(temporary, 'w');
  const digest = createHash('sha256');
  let bytes = 0;
  try {
    for await (const part of response.body) {
      bytes += part.length;
      if (bytes > 128 * 1024 * 1024)
        throw new Error('Packaging tool exceeds download limit');
      digest.update(part);
      await file.writeFile(part);
    }
  } finally {
    await file.close();
  }
  if (digest.digest('hex') !== expected)
    throw new Error(`Packaging tool checksum mismatch: ${url}`);
  await rename(temporary, target);
}

export async function prepareLinuxPackagingTools(targetArch) {
  if (
    process.platform !== 'linux' ||
    !hashes[process.arch] ||
    !hashes[targetArch]
  )
    throw new Error(
      'Linux packaging requires an x64 or arm64 Linux host/target',
    );
  const root = resolve(
    'build/linux-packaging-tools',
    'nfpm-2.49.0-appimagetool-1.9.1-runtime-20251108',
    process.arch,
  );
  await mkdir(root, { recursive: true });
  const host = process.arch === 'x64' ? 'x86_64' : 'arm64';
  const machine = process.arch === 'x64' ? 'x86_64' : 'aarch64';
  const target = targetArch === 'x64' ? 'x86_64' : 'aarch64';
  const archive = join(root, 'nfpm.tar.gz'),
    tool = join(root, 'appimagetool.AppImage');
  const runtime = join(root, `runtime-${target}`),
    source = join(root, 'runtime-source.tar.gz'),
    fuse = join(root, 'fuse-3.15.0.tar.xz');
  await Promise.all([
    download(
      `https://github.com/goreleaser/nfpm/releases/download/v2.49.0/nfpm_2.49.0_Linux_${host}.tar.gz`,
      archive,
      hashes[process.arch].nfpm,
    ),
    download(
      `https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-${machine}.AppImage`,
      tool,
      hashes[process.arch].tool,
    ),
    download(
      `https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-${target}`,
      runtime,
      hashes[targetArch].runtime,
    ),
    download(
      'https://codeload.github.com/AppImage/type2-runtime/tar.gz/refs/tags/20251108',
      source,
      '4c4f6df4647c9f01f871d7edd3716d8aeeffda9d22ffbebe3fccd95a6ab52c95',
    ),
    download(
      'https://github.com/libfuse/libfuse/releases/download/fuse-3.15.0/fuse-3.15.0.tar.xz',
      fuse,
      '70589cfd5e1cff7ccd6ac91c86c01be340b227285c5e200baa284e401eea2ca0',
    ),
  ]);
  checked('tar', ['-xzf', archive, '-C', root, 'nfpm']);
  await chmod(tool, 0o755);
  const appRun = join(root, 'squashfs-root', 'AppRun');
  try {
    await access(appRun);
  } catch {
    checked(tool, ['--appimage-extract'], { cwd: root, stdio: 'ignore' });
  }
  return {
    nfpm: join(root, 'nfpm'),
    appimagetool: appRun,
    runtime,
    source,
    fuse,
  };
}
