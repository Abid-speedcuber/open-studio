import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { Segment } from '../storage/store.ts';

/** Best-effort live exports. Durable source packages remain the recording authority. */
export class LiveRecordingCompiler {
  private tracks = new Map<
    string,
    { child: ChildProcess; sequence: number; done: Promise<void> }
  >();
  private closed = false;
  private timer: ReturnType<typeof setInterval>;
  private constructor(
    private directory: string,
    private executable: string,
    private video: { format: 'webm' | 'mp4'; bitrateMbps: number },
  ) {
    this.timer = setInterval(() => {
      void statfs(directory, { bigint: true })
        .then((space) => {
          if (space.bavail * space.bsize < 256n * 1024n * 1024n) this.cancel();
        })
        .catch(() => this.cancel());
    }, 2000);
  }
  static async start(
    directory: string,
    executable: string,
    video: { format: 'webm' | 'mp4'; bitrateMbps: number },
  ) {
    return new LiveRecordingCompiler(
      await mkdtemp(join(directory, 'export-live-')),
      executable,
      video,
    );
  }
  append(segment: Segment) {
    if (this.closed || segment.container !== 'webm-stream') return;
    const key = `${segment.participantId}_${segment.kind}_${segment.epoch || 'legacy'}`;
    let track = this.tracks.get(key);
    if (!track) {
      if (segment.sequence !== 0) return;
      // A device switch ends the preceding stream; do not leave idle encoders running.
      for (const [otherKey, other] of this.tracks) {
        if (otherKey.startsWith(`${segment.participantId}_${segment.kind}_`))
          other.child.stdin?.end();
      }
      const audio = segment.kind === 'audio';
      const extension = audio ? 'wav' : this.video.format;
      const args = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-nostdin',
        '-n',
        '-threads',
        '1',
        '-f',
        'webm',
        '-i',
        'pipe:0',
        ...(audio
          ? ['-vn', '-c:a', 'pcm_s16le', '-ar', '48000', '-rf64', 'auto']
          : this.video.format === 'webm'
            ? ['-an', '-c:v', 'copy']
            : [
                '-an',
                '-c:v',
                'libopenh264',
                '-b:v',
                String(Math.round(this.video.bitrateMbps * 1000000)),
                '-pix_fmt',
                'yuv420p',
                '-movflags',
                '+frag_keyframe+empty_moov',
              ]),
        join(this.directory, `${key}.${extension}`),
      ];
      const child = spawn(this.executable, args, {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      const done = new Promise<void>((resolve) => {
        child.once('error', () => resolve());
        child.once('close', () => resolve());
      });
      // Export failures never propagate into capture or durable host ACKs.
      child.stdin?.on('error', () => {
        child.kill();
      });
      track = { child, sequence: 0, done };
      this.tracks.set(key, track);
    }
    const input = track.child.stdin;
    if (segment.sequence < track.sequence) return; // Durable upload retry.
    if (
      segment.sequence !== track.sequence ||
      !input ||
      input.destroyed ||
      input.writableEnded ||
      input.writableLength + segment.bytes.byteLength > 16 * 1024 * 1024
    ) {
      track.child.kill();
      return;
    }
    track.sequence++;
    input.write(Buffer.from(new Uint8Array(segment.bytes)));
  }
  async finish() {
    this.closed = true;
    clearInterval(this.timer);
    const timeout = setTimeout(() => this.cancel(), 15000);
    try {
      for (const track of this.tracks.values()) track.child.stdin?.end();
      await Promise.all([...this.tracks.values()].map((t) => t.done));
    } finally {
      clearTimeout(timeout);
    }
  }
  cancel() {
    this.closed = true;
    clearInterval(this.timer);
    for (const track of this.tracks.values()) track.child.kill();
  }
}
