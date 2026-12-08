import { it, expect, afterEach } from 'vitest';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LiveRecordingCompiler } from '../native/export/live';
const exec = promisify(execFile);
const available = spawnSync('ffmpeg', ['-version']).status === 0;
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
it.skipIf(!available)(
  'streams fragmented audio/video into valid live exports, ignoring ACK retries',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'studio-live-'));
    roots.push(root);
    const compiler = await LiveRecordingCompiler.start(root, 'ffmpeg', {
      format: 'webm',
      bitrateMbps: 2,
    });
    try {
      for (const kind of ['audio', 'video'] as const) {
        const source = join(root, `${kind}.webm`);
        await exec('ffmpeg', [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          kind === 'audio'
            ? 'sine=frequency=440:sample_rate=48000'
            : 'testsrc2=size=160x90:rate=15',
          '-t',
          '0.5',
          ...(kind === 'audio'
            ? ['-c:a', 'libopus']
            : ['-c:v', 'libvpx', '-deadline', 'realtime']),
          source,
        ]);
        const bytes = await readFile(source);
        const participantId = randomUUID(),
          epoch = randomUUID();
        for (
          let offset = 0, sequence = 0;
          offset < bytes.length;
          offset += 512, sequence++
        ) {
          const segment = {
            sessionId: randomUUID(),
            participantId,
            epoch,
            kind,
            sequence,
            container: 'webm-stream' as const,
            startMs: 0,
            endMs: 500,
            mime: `${kind}/webm`,
            bytes: Uint8Array.from(bytes.subarray(offset, offset + 512)).buffer,
          };
          compiler.append(segment);
          compiler.append(segment);
        }
      }
      await compiler.finish();
      const directory = join(
        root,
        (await readdir(root)).find((name) => name.startsWith('export-live-'))!,
      );
      const files = await readdir(directory);
      expect(files).toHaveLength(2);
      for (const file of files) {
        const { stdout } = await exec('ffprobe', [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'json',
          join(directory, file),
        ]);
        expect(
          Number(JSON.parse(stdout).format.duration),
        ).toBeGreaterThanOrEqual(0.49);
      }
    } finally {
      compiler.cancel();
    }
  },
  15000,
);
it('missing FFmpeg never rejects package acceptance or finishing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-live-failure-'));
  roots.push(root);
  const compiler = await LiveRecordingCompiler.start(
    root,
    join(root, 'missing-ffmpeg'),
    { format: 'webm', bitrateMbps: 2 },
  );
  compiler.append({
    sessionId: randomUUID(),
    participantId: randomUUID(),
    epoch: randomUUID(),
    kind: 'audio',
    sequence: 0,
    container: 'webm-stream',
    startMs: 0,
    endMs: 100,
    mime: 'audio/webm',
    bytes: new ArrayBuffer(16),
  });
  await expect(compiler.finish()).resolves.toBeUndefined();
});
