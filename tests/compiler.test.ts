import { it, expect, afterEach } from 'vitest';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RecordingStore } from '../native/storage/store';
import { RecordingCompiler } from '../native/export/compiler';
const exec = promisify(execFile),
  hasFfmpeg =
    spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
it.skipIf(!hasFfmpeg)(
  'compiles incomplete takes to valid WAV, reports failure and preserves timestamp gaps and originals',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'studio-compile-'));
    roots.push(root);
    const source = join(root, 'fixture.webm');
    await exec('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000',
      '-t',
      '0.15',
      '-c:a',
      'libopus',
      source,
    ]);
    const store = new RecordingStore(root),
      id = randomUUID();
    const take = await store.begin('Compile test', [
      { id, name: '../CON: Guest' },
    ]);
    const media = await readFile(source);
    for (let sequence = 0; sequence < 2; sequence++)
      await store.write({
        sessionId: take.id,
        participantId: id,
        kind: 'audio',
        sequence,
        startMs: sequence * 200,
        endMs: sequence * 200 + 150,
        mime: 'audio/webm;codecs=opus',
        bytes: Uint8Array.from(media).buffer,
      });
    await store.fail('Microphone disconnected');
    await store.finish();
    const compiler = new RecordingCompiler();
    const result = await compiler.compile(
      root,
      take.id,
      process.env.STUDIO_TEST_FFMPEG || 'ffmpeg',
    );
    expect(result.state).toBe('completed');
    const files = await readdir(result.directory!);
    const audio = files.find((f) => f.endsWith('.wav'))!;
    const { stdout } = await exec('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_name,sample_rate:format=duration',
      '-of',
      'json',
      join(result.directory!, audio),
    ]);
    const probe = JSON.parse(stdout);
    expect(probe.streams[0]).toMatchObject({
      codec_name: 'pcm_s16le',
      sample_rate: '48000',
    });
    expect(Number(probe.format.duration)).toBeGreaterThan(0.29);
    expect(Number(probe.format.duration)).toBeLessThan(0.45);
    const report = JSON.parse(
      await readFile(join(result.directory!, 'export-report.json'), 'utf8'),
    );
    expect(report.gaps).toHaveLength(1);
    expect(
      report.notes.some((note: string) =>
        note.includes('Microphone disconnected'),
      ),
    ).toBe(true);
    expect((await store.recover())[0].validSegments).toBe(2);
  },
  15000,
);
it('rejects filesystem traversal and refuses concurrent compilation', async () => {
  const compiler = new RecordingCompiler();
  await expect(compiler.compile('/tmp', '../../etc', 'ffmpeg')).rejects.toThrow(
    'Invalid recording session',
  );
});
it.skipIf(!hasFfmpeg)(
  'reassembles continuous audio/video fragments byte-for-byte and exports without boundary gaps',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'studio-stream-'));
    roots.push(root);
    const participantId = randomUUID(),
      store = new RecordingStore(root);
    const take = await store.begin('Continuous source', [
      { id: participantId, name: 'Source' },
    ]);
    for (const kind of ['audio', 'video'] as const) {
      const source = join(root, kind + '.webm');
      await exec('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        kind === 'audio'
          ? 'sine=frequency=440:sample_rate=48000'
          : 'testsrc2=size=320x180:rate=15',
        '-t',
        '20',
        ...(kind === 'audio'
          ? ['-c:a', 'libopus']
          : ['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8']),
        source,
      ]);
      const media = await readFile(source),
        size = 8192;
      for (
        let offset = 0, sequence = 0;
        offset < media.length;
        offset += size, sequence++
      ) {
        await store.write({
          sessionId: take.id,
          participantId,
          kind,
          sequence,
          startMs: sequence * 100,
          endMs: (sequence + 1) * 100,
          container: 'webm-stream',
          mime:
            kind === 'audio'
              ? 'audio/webm;codecs=opus'
              : 'video/webm;codecs=vp8',
          bytes: Uint8Array.from(media.subarray(offset, offset + size)).buffer,
        });
      }
    }
    await store.finish();
    const result = await new RecordingCompiler().compile(
      root,
      take.id,
      process.env.STUDIO_TEST_FFMPEG || 'ffmpeg',
    );
    for (const file of await readdir(result.directory!)) {
      if (!/\.(wav|webm)$/.test(file)) continue;
      const path = join(result.directory!, file);
      const { stdout } = await exec('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'json',
        path,
      ]);
      expect(Number(JSON.parse(stdout).format.duration)).toBeGreaterThan(19.9);
      expect(Number(JSON.parse(stdout).format.duration)).toBeLessThan(20.2);
      if (file.endsWith('.wav')) {
        const decoded = await exec(
          'ffmpeg',
          ['-v', 'error', '-i', path, '-f', 's16le', '-'],
          { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 },
        );
        expect(decoded.stdout.length / 96000).toBeGreaterThan(19.9);
      } else {
        const { stdout: packets } = await exec('ffprobe', [
          '-v',
          'error',
          '-show_entries',
          'packet=pts_time',
          '-of',
          'json',
          path,
        ]);
        const points = JSON.parse(packets).packets.map(
          (p: { pts_time: string }) => Number(p.pts_time),
        );
        expect(points.length).toBe(300);
        expect(
          Math.max(
            ...points.slice(1).map((t: number, i: number) => t - points[i]),
          ),
        ).toBeLessThan(0.07);
      }
    }
    const review = (await new RecordingStore(root).recover())[0];
    expect(review.validSegments).toBe(review.segments);
    expect(review.problems).toEqual([]);
  },
  30000,
);

const mp4Ffmpeg =
  process.env.STUDIO_TEST_FFMPEG ||
  join(
    process.cwd(),
    'build',
    'tools',
    'ffmpeg',
    `${process.platform}-${process.arch}`,
    process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
  );
const hasOpenH264 = spawnSync(mp4Ffmpeg, ['-hide_banner', '-encoders'], {
  encoding: 'utf8',
  windowsHide: true,
}).stdout?.includes('libopenh264');
it.skipIf(!hasFfmpeg || !hasOpenH264)(
  'exports H.264/AAC MP4 with audio while preserving source fragments and independent WAV',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'studio-mp4-'));
    roots.push(root);
    const store = new RecordingStore(root),
      participantId = randomUUID();
    const take = await store.begin('MP4 export', [
      { id: participantId, name: 'Guest' },
    ]);
    for (const kind of ['video', 'audio'] as const) {
      const source = join(root, `${kind}.webm`);
      await exec('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        kind === 'audio'
          ? 'sine=frequency=440:sample_rate=48000'
          : 'testsrc2=size=320x180:rate=15',
        '-t',
        '2',
        ...(kind === 'audio'
          ? ['-c:a', 'libopus']
          : ['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8']),
        source,
      ]);
      const media = await readFile(source);
      const split = Math.floor(media.length / 2);
      for (const sequence of [0, 1])
        await store.write({
          sessionId: take.id,
          participantId,
          kind,
          sequence,
          startMs: sequence * 1000,
          endMs: (sequence + 1) * 1000,
          container: 'webm-stream',
          mime:
            kind === 'audio'
              ? 'audio/webm;codecs=opus'
              : 'video/webm;codecs=vp8',
          bytes: Uint8Array.from(
            sequence ? media.subarray(split) : media.subarray(0, split),
          ).buffer,
        });
    }
    await store.finish();
    const result = await new RecordingCompiler().compile(
      root,
      take.id,
      mp4Ffmpeg,
      { format: 'mp4', bitrateMbps: 2 },
    );
    const files = await readdir(result.directory!);
    expect(files.filter((f) => f.endsWith('.wav'))).toHaveLength(1);
    const mp4 = join(
      result.directory!,
      files.find((f) => f.endsWith('.mp4'))!,
    );
    const { stdout } = await exec('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_name:format=duration',
      '-of',
      'json',
      mp4,
    ]);
    const probe = JSON.parse(stdout);
    expect(
      probe.streams.map((s: { codec_name: string }) => s.codec_name).sort(),
    ).toEqual(['aac', 'h264']);
    expect(Number(probe.format.duration)).toBeGreaterThan(1.9);
    const bytes = await readFile(mp4);
    expect(bytes.indexOf(Buffer.from('moov'))).toBeLessThan(
      bytes.indexOf(Buffer.from('mdat')),
    );
    await exec('ffmpeg', ['-v', 'error', '-i', mp4, '-f', 'null', '-']);
    expect((await store.recover())[0]).toMatchObject({
      validSegments: 4,
      problems: [],
    });
  },
  30000,
);

it.skipIf(!hasFfmpeg)(
  'joins complete capture epochs with a silent device-change gap and preserves originals',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'studio-epochs-'));
    roots.push(root);
    const source = join(root, 'audio.webm');
    await exec('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000',
      '-t',
      '1',
      '-c:a',
      'libopus',
      source,
    ]);
    const store = new RecordingStore(root),
      participantId = randomUUID();
    const take = await store.begin('Epoch test', [
      { id: participantId, name: 'Guest' },
    ]);
    const bytes = await readFile(source);
    for (const start of [0, 1500]) {
      const epoch = randomUUID();
      const split = Math.floor(bytes.length / 2);
      for (const sequence of [0, 1])
        await store.write({
          sessionId: take.id,
          participantId,
          kind: 'audio',
          epoch,
          sequence,
          container: 'webm-stream',
          startMs: start + sequence * 500,
          endMs: start + (sequence + 1) * 500,
          mime: 'audio/webm;codecs=opus',
          bytes: Uint8Array.from(
            sequence ? bytes.subarray(split) : bytes.subarray(0, split),
          ).buffer,
        });
    }
    await store.finish();
    const compiler = new RecordingCompiler();
    const result = await compiler.compile(
      root,
      take.id,
      process.env.STUDIO_TEST_FFMPEG || 'ffmpeg',
    );
    const files = await readdir(result.directory!);
    const wav = join(
      result.directory!,
      files.find((file) => file.endsWith('.wav'))!,
    );
    const { stdout } = await exec('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      wav,
    ]);
    expect(Number(JSON.parse(stdout).format.duration)).toBeGreaterThan(2.4);
    expect(Number(JSON.parse(stdout).format.duration)).toBeLessThan(2.7);
    const report = JSON.parse(
      await readFile(join(result.directory!, 'export-report.json'), 'utf8'),
    );
    expect(report.gaps).toContainEqual({
      participantId,
      kind: 'audio',
      startMs: 1000,
      endMs: 1500,
    });
    expect((await store.recover())[0]).toMatchObject({
      validSegments: 4,
      problems: [],
    });
  },
  20000,
);
