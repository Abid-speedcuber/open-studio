import { spawn, type ChildProcess } from 'node:child_process';
import {
  open,
  lstat,
  realpath,
  mkdtemp,
  writeFile,
  unlink,
  statfs,
} from 'node:fs/promises';
import { join, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import type { CompileStatus } from '../../packages/platform/src/index.ts';
type Entry = {
  file: string;
  participantId: string;
  kind: 'audio' | 'video';
  sequence: number;
  container?: 'webm-stream';
  epoch?: string;
  startMs: number;
  endMs: number;
  bytes: number;
  sha256: string;
};
async function jsonFile(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if ((await file.stat()).size > 65536)
      throw new Error('Session metadata too large');
    return JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
}
/** FFmpeg only receives generated argument arrays and verified recording-root paths. */
export class RecordingCompiler {
  private child?: ChildProcess;
  private cancelled = false;
  private status: CompileStatus = {
    state: 'idle',
    completed: 0,
    total: 0,
    message: '',
  };
  getStatus() {
    return { ...this.status };
  }
  cancel() {
    this.cancelled = true;
    this.child?.kill();
  }
  async compile(
    root: string,
    sessionId: string,
    executable: string,
    video: { format: 'webm' | 'mp4'; bitrateMbps: number } = {
      format: 'webm',
      bitrateMbps: 2,
    },
  ): Promise<CompileStatus> {
    if (
      !['webm', 'mp4'].includes(video.format) ||
      !Number.isFinite(video.bitrateMbps) ||
      video.bitrateMbps < 0.5 ||
      video.bitrateMbps > 20
    )
      throw new Error('Invalid video export options');
    if (this.status.state === 'running')
      throw new Error('A compilation is already running');
    if (!/^[a-f0-9-]{36}$/.test(sessionId))
      throw new Error('Invalid recording session');
    this.status = {
      state: 'running',
      completed: 0,
      total: 0,
      message: 'Verifying original packages',
      progress: 0,
    };
    this.cancelled = false;
    const lists: string[] = [];
    try {
      const parent = await realpath(root),
        directory = join(parent, sessionId);
      if (
        (await lstat(directory)).isSymbolicLink() ||
        !(await realpath(directory)).startsWith(parent + sep)
      )
        throw new Error('Unauthorized recording directory');
      const manifest = await jsonFile(join(directory, 'session.json'));
      if (
        !Array.isArray(manifest.participants) ||
        manifest.participants.length > 32
      )
        throw new Error('Invalid session participants');
      const groups = new Map<string, Entry[]>();
      const epochSequences = new Map<string, number>();
      const journal = await open(
        join(directory, 'segments.jsonl'),
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      let carry = '',
        count = 0;
      const accept = async (line: string) => {
        if (!line) return;
        const e = JSON.parse(line) as Entry;
        if (
          ++count > 200000 ||
          !manifest.participants.some(
            (p: { id: string }) => p.id === e.participantId,
          ) ||
          (e.container !== undefined && e.container !== 'webm-stream') ||
          (e.epoch !== undefined && !/^[a-f0-9-]{36}$/.test(e.epoch)) ||
          !['audio', 'video'].includes(e.kind) ||
          e.file !==
            `${e.participantId}_${e.kind}${e.epoch ? '_' + e.epoch : ''}_${String(e.sequence).padStart(8, '0')}.webm` ||
          !/^[a-f0-9-]{36}$/.test(e.participantId) ||
          !Number.isSafeInteger(e.sequence) ||
          e.sequence < 0 ||
          !Number.isFinite(e.startMs) ||
          !Number.isFinite(e.endMs) ||
          e.startMs < 0 ||
          e.endMs < e.startMs ||
          e.bytes < 1 ||
          e.bytes > 8 * 1024 * 1024 ||
          !/^[a-f0-9]{64}$/.test(e.sha256)
        )
          throw new Error('Invalid recording journal');
        const key = e.participantId + '_' + e.kind;
        const group = groups.get(key) || [];
        if (group.length && group[0].container !== e.container)
          throw new Error('Mixed recording container formats');
        const epochKey = key + ':' + (e.epoch || 'legacy');
        if (e.sequence !== (epochSequences.get(epochKey) || 0))
          throw new Error(
            'Missing or duplicate package; recover the take first',
          );
        const info = await lstat(join(directory, e.file));
        if (!info.isFile() || info.isSymbolicLink() || info.size !== e.bytes)
          throw new Error('Original package missing or invalid');
        const file = await open(
          join(directory, e.file),
          constants.O_RDONLY | constants.O_NOFOLLOW,
        );
        const hash = createHash('sha256');
        try {
          for await (const chunk of file.createReadStream({
            autoClose: false,
            highWaterMark: 65536,
          })) {
            if (this.cancelled) throw new Error('Compilation cancelled');
            hash.update(chunk);
          }
        } finally {
          await file.close();
        }
        if (hash.digest('hex') !== e.sha256)
          throw new Error('Original package integrity verification failed');
        epochSequences.set(epochKey, e.sequence + 1);
        group.push(e);
        groups.set(key, group);
      };
      try {
        for await (const chunk of journal.createReadStream({
          encoding: 'utf8',
          autoClose: false,
          highWaterMark: 4096,
        })) {
          carry += String(chunk);
          let newline;
          while ((newline = carry.indexOf('\n')) >= 0) {
            if (newline > 4096) throw new Error('Journal line too large');
            await accept(carry.slice(0, newline));
            carry = carry.slice(newline + 1);
          }
          if (carry.length > 4096) throw new Error('Journal line too large');
        }
        if (carry) throw new Error('Incomplete journal; verify recovery first');
      } finally {
        await journal.close();
      }
      if (!groups.size)
        throw new Error('No complete media packages to compile');
      const output = await mkdtemp(join(directory, 'export-'));
      this.status.directory = output;
      this.status.total = groups.size;
      this.status.progress = 0.05;
      const report: {
        files: string[];
        gaps: {
          participantId: string;
          kind: string;
          startMs: number;
          endMs: number;
        }[];
        notes: string[];
      } = {
        files: [],
        gaps: [],
        notes: [
          ...(Array.isArray(manifest.trackIssues)
            ? manifest.trackIssues.map((issue: unknown) =>
                String(issue).slice(0, 200),
              )
            : []),
          ...(manifest.stopReason
            ? [
                'Recording stopped: ' +
                  String(manifest.stopReason).slice(0, 200),
              ]
            : []),
          ...(['recording', 'error'].includes(manifest.state)
            ? [
                'Incomplete take: uncommitted capture may be missing. ' +
                  String(manifest.error || 'Recording was interrupted').slice(
                    0,
                    200,
                  ),
              ]
            : []),
          'WAV audio is decoded from the captured Opus source; it is not lossless microphone capture.',
          'Intentional pauses are removed from the take timeline.',
          'Source-device clocks are not drift-corrected; late arrival offsets are approximate.',
          'Video timestamp gaps may hold the last frame. Originals and metadata remain unchanged.',
        ],
      };
      const audioExports = new Map<string, string>();
      for (const entries of [...groups.values()].sort((a, b) =>
        a[0].kind.localeCompare(b[0].kind),
      )) {
        if (this.cancelled) throw new Error('Compilation cancelled');
        const periodMap = new Map<string, Entry[]>();
        for (const entry of entries) {
          const key = entry.epoch || 'legacy';
          const period = periodMap.get(key) || [];
          period.push(entry);
          periodMap.set(key, period);
        }
        const periods = [...periodMap.values()].sort(
          (a, b) => a[0].startMs - b[0].startMs,
        );
        const first = periods[0][0];
        const person = manifest.participants.find(
          (p: { id: string }) => p.id === first.participantId,
        );
        const name =
          String(person.name)
            .normalize('NFKD')
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .slice(0, 48) || 'Participant';
        const base = `${name}_${first.participantId.slice(0, 8)}_${first.kind}`;
        const continuous =
          first.container === 'webm-stream' && periods.length === 1;
        const list = join(
          directory,
          `compile-${randomUUID()}.${continuous ? 'webm' : 'ffconcat'}`,
        );
        lists.push(list);
        const assemble = async (parts: Entry[], path: string) => {
          const output = await open(path, 'wx', 0o600);
          try {
            for (const entry of parts) {
              if (this.cancelled) throw new Error('Compilation cancelled');
              const input = await open(
                join(directory, entry.file),
                constants.O_RDONLY | constants.O_NOFOLLOW,
              );
              try {
                for await (const chunk of input.createReadStream({
                  autoClose: false,
                  highWaterMark: 65536,
                })) {
                  const space = await statfs(root, { bigint: true });
                  if (space.bavail * space.bsize < 256n * 1024n * 1024n)
                    throw new Error('Disk reserve reached during assembly');
                  await output.writeFile(chunk);
                }
              } finally {
                await input.close();
              }
            }
          } finally {
            await output.close();
          }
        };
        if (continuous) await assemble(periods[0], list);
        else {
          const parts: { file: string; startMs: number; endMs: number }[] = [];
          if (first.container === 'webm-stream') {
            // Each device/capture period is one independent WebM stream. Assemble
            // its fragments before concatenating periods; never splice EBML headers.
            for (const period of periods) {
              const filename = `compile-${randomUUID()}.webm`;
              const path = join(directory, filename);
              lists.push(path);
              await assemble(period, path);
              parts.push({
                file: filename,
                startMs: period[0].startMs,
                endMs: period.at(-1)!.endMs,
              });
            }
          } else parts.push(...entries);
          let contents = 'ffconcat version 1.0\n';
          parts.forEach((part, index) => {
            contents += `file '${part.file}'\n`;
            const next = parts[index + 1];
            if (next) {
              const duration = (next.startMs - part.startMs) / 1000;
              if (duration <= 0)
                throw new Error('Invalid capture period timeline');
              contents += `duration ${duration.toFixed(6)}\n`;
              if (next.startMs - part.endMs > 20)
                report.gaps.push({
                  participantId: first.participantId,
                  kind: first.kind,
                  startMs: part.endMs,
                  endMs: next.startMs,
                });
            }
          });
          await writeFile(list, contents, { flag: 'wx', mode: 0o600 });
        }
        const filename =
          base +
          (first.kind === 'audio'
            ? '.wav'
            : video.format === 'mp4'
              ? '.mp4'
              : '.webm');
        const target = join(output, filename);
        const companionAudio =
          first.kind === 'video' && video.format === 'mp4'
            ? audioExports.get(first.participantId)
            : undefined;
        this.status.message = `Compiling ${name} ${first.kind}`;
        const progressPath = join(output, `progress-${randomUUID()}.txt`);
        lists.push(progressPath);
        const args = [
          '-hide_banner',
          '-loglevel',
          'error',
          '-nostdin',
          '-progress',
          progressPath,
          '-nostats',
          '-n',
          ...(first.kind === 'video'
            ? ['-itsoffset', (first.startMs / 1000).toFixed(6)]
            : []),
          ...(!continuous ? ['-f', 'concat', '-safe', '1'] : []),
          '-i',
          list,
          ...(companionAudio ? ['-i', companionAudio] : []),
          ...(first.kind === 'audio'
            ? [
                '-vn',
                '-af',
                `aresample=async=1:first_pts=0,adelay=${Math.round(first.startMs)}:all=1`,
                '-c:a',
                'pcm_s16le',
                '-ar',
                '48000',
                '-rf64',
                'auto',
              ]
            : video.format === 'mp4'
              ? [
                  ...(companionAudio
                    ? [
                        '-map',
                        '0:v:0',
                        '-map',
                        '1:a:0',
                        '-c:a',
                        'aac',
                        '-b:a',
                        '192000',
                      ]
                    : ['-an']),
                  '-c:v',
                  'libopenh264',
                  '-b:v',
                  String(Math.round(video.bitrateMbps * 1000000)),
                  '-pix_fmt',
                  'yuv420p',
                  '-movflags',
                  '+faststart',
                ]
              : ['-an', '-c:v', 'copy']),
          target,
        ];
        const durationUs = entries.reduce(
          (duration, entry) => Math.max(duration, entry.endMs * 1000),
          1,
        );
        await this.run(executable, args, root, progressPath, (timeUs) => {
          this.status.progress = Math.min(
            0.99,
            0.05 +
              (0.95 *
                (this.status.completed + Math.min(1, timeUs / durationUs))) /
                this.status.total,
          );
        });
        if (first.kind === 'audio')
          audioExports.set(first.participantId, target);
        report.files.push(filename);
        this.status.completed++;
        this.status.progress = Math.min(
          0.99,
          0.05 + (0.95 * this.status.completed) / this.status.total,
        );
      }
      await writeFile(
        join(output, 'export-report.json'),
        JSON.stringify(report, null, 2),
        { flag: 'wx', mode: 0o600 },
      );
      this.status = {
        ...this.status,
        state: 'completed',
        progress: 1,
        message: 'Independent tracks compiled. Original packages preserved.',
      };
      return this.getStatus();
    } catch (error) {
      this.status = {
        ...this.status,
        state: this.cancelled ? 'cancelled' : 'error',
        message: error instanceof Error ? error.message : 'Compilation failed',
      };
      throw error;
    } finally {
      for (const list of lists) await unlink(list).catch(() => {});
    }
  }
  private run(
    executable: string,
    args: string[],
    root: string,
    progressPath: string,
    onProgress: (timeUs: number) => void,
  ) {
    return new Promise<void>((resolve, reject) => {
      const child = spawn(executable, args, {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      this.child = child;
      let errors = '';
      const readProgress = async () => {
        let file;
        try {
          file = await open(
            progressPath,
            constants.O_RDONLY | constants.O_NOFOLLOW,
          );
          const size = (await file.stat()).size;
          const bytes = Buffer.alloc(Math.min(4096, size));
          await file.read(
            bytes,
            0,
            bytes.length,
            Math.max(0, size - bytes.length),
          );
          const matches = [
            ...bytes.toString('utf8').matchAll(/^out_time_us=(\d+)/gm),
          ];
          if (matches.length) onProgress(Number(matches.at(-1)![1]));
        } catch {
          /* Progress is unavailable until FFmpeg starts writing it. */
        } finally {
          await file?.close();
        }
      };
      child.stderr?.on('data', (data) => {
        errors = (errors + String(data)).slice(-4096);
      });
      const interval = setInterval(() => {
        void readProgress();
        void statfs(root, { bigint: true })
          .then((s) => {
            if (s.bavail * s.bsize < 256n * 1024n * 1024n) {
              errors = 'Disk reserve reached during compilation';
              child.kill();
            }
          })
          .catch(() => child.kill());
      }, 1000);
      child.once('error', () => {
        clearInterval(interval);
        this.child = undefined;
        reject(
          new Error(
            'FFmpeg could not start. Select its executable in Settings.',
          ),
        );
      });
      child.once('close', (code) => {
        clearInterval(interval);
        this.child = undefined;
        if (code === 0 && !this.cancelled) resolve();
        else
          reject(
            new Error(
              this.cancelled
                ? 'Compilation cancelled'
                : errors || 'FFmpeg compilation failed',
            ),
          );
      });
    });
  }
}
