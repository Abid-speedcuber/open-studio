import { defaultVideo, type VideoQuality } from './quality';
import type { NativeSegment } from '../../platform/src/index';
/** Continuous local encoding. Timeslices are ordered stream fragments, not independent WebM files. */
export class SourceCapture {
  private epoch = crypto.randomUUID();
  private encoders: MediaRecorder[] = [];
  private videoClones = new Set<MediaStreamTrack>();
  private stopped = false;
  private failure?: Error;
  private started = performance.now();
  private pausedAt = 0;
  private pausedTotal = 0;
  private buffered = 0;
  private conversion: Promise<void> = Promise.resolve();
  private tasks = new Set<Promise<void>>();
  private stops: Promise<void>[] = [];
  constructor(
    private sessionId: string,
    private participantId: string,
    private stream: MediaStream,
    private offsetMs: number,
    private persist: (segment: NativeSegment) => Promise<void>,
    private onFailure: (error: Error) => void,
    private video: VideoQuality = defaultVideo,
  ) {}
  timeMs() {
    return (
      this.offsetMs +
      Math.max(
        0,
        (this.pausedAt || performance.now()) - this.started - this.pausedTotal,
      )
    );
  }
  start() {
    this.started = performance.now();
    try {
      for (const track of this.stream.getTracks()) {
        if (track.readyState !== 'live') continue;
        const kind = track.kind as 'audio' | 'video';
        const mime = (
          kind === 'audio'
            ? ['audio/webm;codecs=opus', 'audio/webm']
            : ['video/webm;codecs=vp8', 'video/webm']
        ).find((m) => MediaRecorder.isTypeSupported(m));
        if (!mime)
          throw new Error(
            `Local ${kind} recording is unsupported in this browser`,
          );
        // Give recording its own video-track adapter, separate from WebRTC's
        // bandwidth/CPU adaptation and replaceTrack lifecycle.
        const encodedTrack = kind === 'video' ? track.clone() : track;
        if (kind === 'video') this.videoClones.add(encodedTrack);
        const encoder = new MediaRecorder(new MediaStream([encodedTrack]), {
          mimeType: mime,
          audioBitsPerSecond: 256000,
          videoBitsPerSecond: this.video.bitrateMbps * 1000000,
        });
        let sequence = 0,
          startMs = this.offsetMs;
        encoder.ondataavailable = (event) => {
          const blob = event.data;
          if (!blob.size || this.failure) return;
          if (
            blob.size > 8 * 1024 * 1024 ||
            this.buffered + blob.size > 32 * 1024 * 1024
          ) {
            this.fail(
              new Error(
                'Recording upload cannot keep up. Pending packages are preserved; this take is incomplete.',
              ),
            );
            return;
          }
          this.buffered += blob.size;
          const endMs = this.timeMs();
          const metadata = {
            sessionId: this.sessionId,
            participantId: this.participantId,
            kind,
            sequence: sequence++,
            startMs,
            endMs,
            mime,
            container: 'webm-stream' as const,
            epoch: this.epoch,
          };
          startMs = endMs;
          this.conversion = this.conversion
            .then(async () => {
              const bytes = await blob.arrayBuffer();
              const task = this.persist({ ...metadata, bytes })
                .catch((error) => this.fail(error))
                .finally(() => {
                  this.buffered -= blob.size;
                  this.tasks.delete(task);
                });
              this.tasks.add(task);
            })
            .catch((error) => {
              this.buffered -= blob.size;
              this.fail(error);
            });
        };
        encoder.onerror = () =>
          this.fail(
            new Error(
              'Local media encoder failed; persisted packages remain recoverable.',
            ),
          );
        const stopped = new Promise<void>((resolve) => {
          encoder.onstop = () => {
            if (kind === 'video') {
              encodedTrack.stop();
              this.videoClones.delete(encodedTrack);
            }
            resolve();
            if (!this.stopped && !this.failure)
              this.fail(
                new Error(
                  `Local ${kind} capture ended unexpectedly; saved packages are preserved.`,
                ),
              );
          };
        });
        // Only include encoders that started successfully in the stop barrier.
        encoder.start(1000);
        this.stops.push(stopped);
        this.encoders.push(encoder);
      }
    } catch (error) {
      this.fail(error);
    }
  }
  abort(error: Error) {
    this.fail(error);
  }
  private fail(value: unknown) {
    if (this.failure) return;
    this.failure =
      value instanceof Error ? value : new Error('Local recording failed');
    for (const encoder of this.encoders)
      if (encoder.state !== 'inactive') encoder.stop();
    this.onFailure(this.failure);
  }
  setVideoEnabled(enabled: boolean) {
    for (const track of this.videoClones) track.enabled = enabled;
  }
  pause() {
    if (this.pausedAt || this.stopped) return;
    this.pausedAt = performance.now();
    for (const encoder of this.encoders)
      if (encoder.state === 'recording') {
        encoder.requestData();
        encoder.pause();
      }
  }
  resume() {
    if (!this.pausedAt || this.stopped) return;
    this.pausedTotal += performance.now() - this.pausedAt;
    this.pausedAt = 0;
    for (const encoder of this.encoders)
      if (encoder.state === 'paused') encoder.resume();
  }
  async stop() {
    if (!this.stopped) {
      this.stopped = true;
      for (const encoder of this.encoders)
        if (encoder.state !== 'inactive') encoder.stop();
    }
    await Promise.all(this.stops);
    for (const track of this.videoClones) track.stop();
    this.videoClones.clear();
    await this.conversion;
    while (this.tasks.size) await Promise.all([...this.tasks]);
    if (this.failure) throw this.failure;
  }
}
