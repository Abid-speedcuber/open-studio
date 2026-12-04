import { readFile, writeFile, readdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';

const compilerLicense =
  '/*\nMIT License\n\nCopyright (c) 2026 Open Studio contributors\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n*/\n';

export type LauncherOptions = {
  appExecutable: string;
  ffmpeg: string;
  format: 'webm' | 'mp4';
  bitrateMbps: number;
  platform?: string;
  engineSource?: string;
};
const shellQuote = (value: string) =>
  "'" + value.replaceAll("'", "'\\''") + "'";
const batchValue = (value: string) => value.replaceAll('%', '%%');

/** Keep the exact compiler with the take: future app updates cannot change its assembly rules. */
export async function writeRecordingLauncher(
  directory: string,
  options: LauncherOptions,
) {
  const engine =
    options.engineSource ??
    (await readFile(new URL('./compiler.js', import.meta.url), 'utf8'));
  const config = JSON.stringify({
    ffmpeg: options.ffmpeg,
    format: options.format,
    bitrateMbps: options.bitrateMbps,
  });
  const runner = `// Open Studio recording compiler. Original packages are never overwritten.
import { readFile, access } from 'node:fs/promises';
import { dirname, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RecordingCompiler } from './compile-engine.mjs';
const config = ${config};
const directory = dirname(fileURLToPath(import.meta.url));
try {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--mp4', '--webm', '--interrupted'].includes(arg)))
    throw new Error('Usage: compile-recording [--mp4 | --webm] [--interrupted]');
  const manifest = JSON.parse(await readFile(join(directory, 'session.json'), 'utf8'));
  if (manifest.id !== basename(directory)) throw new Error('Keep the recording folder’s original ID name.');
  if (manifest.state === 'recording' && !args.includes('--interrupted'))
    throw new Error('This take may still be recording. Close the studio first, then run with --interrupted to compile committed packages.');
  let ffmpeg = process.env.OPEN_STUDIO_FFMPEG || config.ffmpeg;
  if (!process.env.OPEN_STUDIO_FFMPEG) {
    try { await access(ffmpeg); } catch { ffmpeg = 'ffmpeg'; }
  }
  const compiler = new RecordingCompiler();
  process.once('SIGINT', () => compiler.cancel());
  const progress = setInterval(() => console.log(compiler.getStatus().message), 5000);
  try {
    console.log('Verifying and compiling saved packages. Originals will be preserved.');
    const result = await compiler.compile(dirname(directory), basename(directory), ffmpeg, {
      format: args.includes('--mp4') ? 'mp4' : args.includes('--webm') ? 'webm' : config.format,
      bitrateMbps: config.bitrateMbps,
    });
    console.log('Export saved to: ' + result.directory);
  } finally { clearInterval(progress); }
} catch (error) {
  console.error(error.message || String(error));
  console.error('If needed, set OPEN_STUDIO_FFMPEG to your FFmpeg executable.');
  process.exitCode = 1;
}
`;
  // Do not replace scripts users may have customized. Write the launcher last.
  const put = async (name: string, contents: string, mode = 0o600) => {
    try {
      await writeFile(join(directory, name), contents, { flag: 'wx', mode });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  };
  await put('compile-engine.mjs', compilerLicense + engine);
  await put('compile-recording.mjs', runner);
  await put(
    'COMPILING.txt',
    `Close the studio before compiling this take.
Linux: open a terminal here and run sh compile-recording.sh
Windows: double-click compile-recording.bat
Optional flags: --mp4 or --webm; default is the host's saved export format.
Interrupted take: close the studio, then add --interrupted to compile committed packages.
Outputs go into a new export-* folder. Original packages are preserved.
Keep session.json, segments.jsonl, all packages and the three compiler files together.
Keep this folder's original ID name. Missing/corrupt packages require app recovery first.
The script uses your installed Open Studio runtime and FFmpeg. If the app moved,
set OPEN_STUDIO_APP to its executable, or install Node.js 24+ and FFmpeg on PATH.
Set OPEN_STUDIO_FFMPEG to override the FFmpeg executable if necessary.
`,
  );
  if ((options.platform ?? process.platform) === 'win32') {
    await put(
      'compile-recording.bat',
      `@echo off\r\nsetlocal DisableDelayedExpansion\r\nif not defined OPEN_STUDIO_APP set "OPEN_STUDIO_APP=${batchValue(options.appExecutable)}"\r\nset "ELECTRON_RUN_AS_NODE=1"\r\nif exist "%OPEN_STUDIO_APP%" (\r\n  "%OPEN_STUDIO_APP%" "%~dp0compile-recording.mjs" %*\r\n) else (\r\n  node "%~dp0compile-recording.mjs" %*\r\n)\r\nset "COMPILE_EXIT=%ERRORLEVEL%"\r\necho.\r\npause\r\nexit /b %COMPILE_EXIT%\r\n`,
    );
  } else {
    await put(
      'compile-recording.sh',
      `#!/bin/sh\n# Run: sh compile-recording.sh [--mp4 | --webm] [--interrupted]\nscript_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1\napp_executable=\${OPEN_STUDIO_APP:-${shellQuote(options.appExecutable)}}\nexport ELECTRON_RUN_AS_NODE=1\nif [ -f "$app_executable" ]; then\n  exec "$app_executable" "$script_dir/compile-recording.mjs" "$@"\nfi\nexec node "$script_dir/compile-recording.mjs" "$@"\n`,
      0o700,
    );
  }
}

/** Backfill older takes without reading media or altering their manifests. */
export async function addMissingRecordingLaunchers(
  root: string,
  options: LauncherOptions,
) {
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries.slice(0, 2000)) {
    if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name)) continue;
    const directory = join(root, entry.name);
    try {
      const path = join(directory, 'session.json');
      const info = await lstat(path);
      if (!info.isFile() || info.size > 65536) continue;
      const manifest = JSON.parse(await readFile(path, 'utf8'));
      if (
        manifest.version === 1 &&
        manifest.id === entry.name &&
        Array.isArray(manifest.participants)
      )
        await writeRecordingLauncher(directory, options);
    } catch (error) {
      console.warn(
        'Could not add recording compiler:',
        entry.name,
        String(error),
      );
    }
  }
}
