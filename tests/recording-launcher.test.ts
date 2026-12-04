import { it, expect } from 'vitest';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import ts from 'typescript';
import { RecordingStore } from '../native/storage/store';
import {
  writeRecordingLauncher,
  addMissingRecordingLaunchers,
} from '../native/export/launcher';
const exec = promisify(execFile);
it.skipIf(
  process.platform === 'win32' ||
    spawnSync('ffmpeg', ['-version']).status !== 0,
)(
  'backfills an interrupted take and compiles through its shell launcher without changing originals',
  async () => {
    const root = await mkdtemp(join(tmpdir(), "studio ' $ recording-"));
    try {
      const source = join(root, 'fixture.webm');
      await exec('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000',
        '-t',
        '0.1',
        '-c:a',
        'libopus',
        source,
      ]);
      const store = new RecordingStore(root),
        id = randomUUID();
      const take = await store.begin('Script test', [{ id, name: 'Guest' }]);
      const bytes = await readFile(source);
      await store.write({
        sessionId: take.id,
        participantId: id,
        kind: 'audio',
        sequence: 0,
        container: 'webm-stream',
        startMs: 0,
        endMs: 100,
        mime: 'audio/webm;codecs=opus',
        bytes: Uint8Array.from(bytes).buffer,
      });
      const manifest = await readFile(
        join(take.directory, 'session.json'),
        'utf8',
      );
      const engineSource = ts.transpileModule(
        await readFile('native/export/compiler.ts', 'utf8'),
        {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        },
      ).outputText;
      const options = {
        appExecutable: process.execPath,
        ffmpeg: 'ffmpeg',
        format: 'webm' as const,
        bitrateMbps: 2,
        engineSource,
      };
      await addMissingRecordingLaunchers(root, options);
      const script = join(take.directory, 'compile-recording.sh');
      await expect(exec('sh', [script])).rejects.toThrow();
      const result = await exec('sh', [script, '--interrupted']);
      expect(result.stdout).toContain('Export saved to:');
      const exports = (await readdir(take.directory)).filter((name) =>
        name.startsWith('export-'),
      );
      expect(exports).toHaveLength(1);
      expect(
        (await readdir(join(take.directory, exports[0]))).some((name) =>
          name.endsWith('.wav'),
        ),
      ).toBe(true);
      expect(await readFile(join(take.directory, 'session.json'), 'utf8')).toBe(
        manifest,
      );
      expect(
        await readFile(join(take.directory, `${id}_audio_00000000.webm`)),
      ).toEqual(bytes);
      await writeRecordingLauncher(take.directory, {
        ...options,
        platform: 'win32',
        appExecutable: 'C:\\Users\\a%name\\Open Studio\\open-studio.exe',
      });
      const batch = await readFile(
        join(take.directory, 'compile-recording.bat'),
        'utf8',
      );
      expect(batch).toContain('a%%name');
      expect(batch).toContain('DisableDelayedExpansion');
      expect(batch).toContain('pause');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  20000,
);
