import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises';
import { resolve, join, relative } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const arch = process.env.STUDIO_BUILD_ARCH || 'x64';
if (arch !== 'x64')
  throw new Error(
    'The Windows installer currently targets x64; ARM64 retains portable packaging.',
  );
const app = resolve('release', `open-studio-${pkg.version}-windows-${arch}`),
  source = resolve('scripts/windows-installer.nsi');
const marker = JSON.parse(await readFile(join(app, 'build-info.json'), 'utf8'));
if (
  marker.version !== pkg.version ||
  marker.platform !== 'win32' ||
  marker.arch !== arch
)
  throw new Error('Build the matching Windows portable directory first.');
const audit = JSON.parse(
  await readFile(join(app, 'windows-dependencies.json'), 'utf8'),
);
if (audit.missing?.length)
  throw new Error('Windows DLL dependency audit did not pass');
await stat(join(app, 'open-studio.exe'));
await mkdir('build/installer', { recursive: true });
const output = resolve(
    'release',
    `Open-Studio-${pkg.version}-Setup-${arch}.exe`,
  ),
  include = resolve('build/installer/uninstall-files.nsh');
const files = [],
  directories = [];
async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink())
      throw new Error('Installer input contains a symlink');
    if (entry.isDirectory()) {
      directories.push(path);
      await walk(path);
    } else if (entry.isFile()) files.push(path);
  }
}
await walk(app);
const nsisEscape = (value) =>
  value
    .replaceAll('$', () => '$$')
    .replaceAll('"', '$\\"')
    .replaceAll('/', '\\');
await writeFile(
  include,
  files
    .map((file) => `Delete "$INSTDIR\\${nsisEscape(relative(app, file))}"`)
    .concat(
      directories
        .sort((a, b) => b.length - a.length)
        .map(
          (directory) =>
            `RMDir "$INSTDIR\\${nsisEscape(relative(app, directory))}"`,
        ),
    )
    .join('\n') + '\n',
);
let compiler = process.env.STUDIO_NSIS || 'makensis',
  paths = [app, source, output, include];
if (process.platform !== 'win32') {
  const located = spawnSync('which', [compiler], {
    encoding: 'utf8',
  }).stdout?.trim();
  if (located) {
    const info = await stat(located);
    if (
      info.size < 4096 &&
      (await readFile(located, 'utf8')).includes('wine ')
    ) {
      const converted = spawnSync('winepath', ['-w', ...paths], {
        encoding: 'utf8',
        env: { ...process.env, WINEDEBUG: '-all' },
      });
      if (converted.status !== 0)
        throw new Error(
          'Could not convert installer paths for the Wine NSIS compiler',
        );
      paths = converted.stdout.trim().split(/\r?\n/);
      if (paths.length !== 4) throw new Error('Invalid NSIS compiler paths');
    }
  }
}
console.log('Building Windows setup wizard (complete app and FFmpeg included)');
await new Promise((resolve, reject) => {
  const child = spawn(
    compiler,
    [
      '-V2',
      `-DAPP_DIR=${paths[0]}`,
      `-DVERSION=${pkg.version}`,
      `-DOUTPUT=${paths[2]}`,
      `-DUNINSTALL_LIST=${paths[3]}`,
      paths[1],
    ],
    {
      stdio: 'inherit',
      shell: false,
      windowsHide: true,
      env: { ...process.env, WINEDEBUG: '-all' },
    },
  );
  child.once('error', () =>
    reject(
      new Error(
        'NSIS is required to build the installer. Install NSIS and put makensis on PATH, or set STUDIO_NSIS.',
      ),
    ),
  );
  child.once('exit', (code) =>
    code === 0
      ? resolve()
      : reject(new Error('Windows installer compilation failed')),
  );
});
const info = await stat(output);
if (info.size < 1024 * 1024)
  throw new Error('Installer output is unexpectedly small');
const digest = createHash('sha256')
  .update(await readFile(output))
  .digest('hex');
await writeFile(
  output + '.sha256',
  `${digest}  ${output.split(/[\\/]/).at(-1)}\n`,
);
console.log(
  `Windows installer ready: ${output} (${Math.round(info.size / 1024 / 1024)} MiB)`,
);
