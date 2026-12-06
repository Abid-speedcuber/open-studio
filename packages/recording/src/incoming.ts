import { defaultVideo, type VideoQuality } from './quality';
import type { DesktopBridge } from '../../platform/src/index';
import { SourceCapture } from './source';
export type InputTrack = { participantId: string; stream: MediaStream };
/** Native host's local tracks only. Guests encode and upload from their own devices. */
export class IncomingRecorder {
  state: 'armed' | 'recording' | 'paused' | 'finalizing' | 'saved' | 'error' =
    'armed';
  saveFailed = false;
  private changingCapture = false;
  private startedAt = performance.now();
  private pausedAt = 0;
  private pausedMs = 0;
  private captures: SourceCapture[] = [];
  private failure?: Error;
  private final?: Promise<{ state: string; bytes: number; segments: number }>;
  private totals = { bytes: 0, segments: 0 };
  constructor(
    private bridge: DesktopBridge,
    private sessionId: string,
    private inputs: InputTrack[],
    private report: (value: {
      state: string;
      bytes: number;
      segments: number;
      error?: string;
    }) => void,
    private onFailure: (error: Error) => void,
    private video: VideoQuality = defaultVideo,
  ) {}
  private status(state: string) {
    this.report({ state, ...this.totals, error: this.failure?.message });
  }
  start() {
    if (this.state !== 'armed') return;
    this.state = 'recording';
    this.startedAt = performance.now();
    this.createCaptures(0);
  }
  private createCaptures(offset: number) {
    this.status('Recording local tracks');
    this.captures = this.inputs.map(
      (input) =>
        new SourceCapture(
          this.sessionId,
          input.participantId,
          input.stream,
          offset,
          async (segment) => {
            this.totals = await this.bridge.writeSegment(segment);
            this.status(
              this.state === 'recording'
                ? 'Recording local tracks'
                : this.state === 'paused'
                  ? 'Paused'
                  : 'Finalizing',
            );
          },
          (error) => this.fail(error),
          this.video,
        ),
    );
    for (const capture of this.captures) {
      capture.start();
      if (this.state === 'paused') capture.pause();
    }
  }
  setVideoEnabled(enabled: boolean) {
    for (const capture of this.captures) capture.setVideoEnabled(enabled);
  }
  timeMs() {
    return Math.max(
      0,
      (this.pausedAt || performance.now()) - this.startedAt - this.pausedMs,
    );
  }
  async pause() {
    if (this.state !== 'recording') return;
    this.state = 'paused';
    this.pausedAt = performance.now();
    for (const capture of this.captures) capture.pause();
    this.status('Paused');
    await this.bridge.recordEvent({ type: 'pause', timeMs: this.timeMs() });
  }
  async resume() {
    if (this.state !== 'paused') return;
    this.pausedMs += performance.now() - this.pausedAt;
    this.pausedAt = 0;
    this.state = 'recording';
    for (const capture of this.captures) capture.resume();
    this.status('Recording local tracks');
    await this.bridge.recordEvent({ type: 'resume', timeMs: this.timeMs() });
  }
  async beginCaptureChange() {
    this.changingCapture = true;
    await Promise.all(
      this.captures.map((capture) =>
        capture.stop().catch((error) => this.fail(error)),
      ),
    );
  }
  async endCaptureChange(inputs: InputTrack[]) {
    if (!this.changingCapture) return;
    this.changingCapture = false;
    if (!['recording', 'paused', 'error'].includes(this.state) || this.final)
      return;
    this.inputs = inputs;
    this.state = this.pausedAt ? 'paused' : 'recording';
    this.createCaptures(this.timeMs());
  }
  marker(label: string) {
    return this.bridge.recordEvent({
      type: 'marker',
      timeMs: this.timeMs(),
      label,
    });
  }
  private fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    this.state = 'error';
    this.status('Recording error');
    this.onFailure(error);
  }
  captureFailed(error: Error) {
    this.fail(error);
    for (const capture of this.captures) capture.abort(error);
  }
  abort(error: Error) {
    this.fail(error);
    return this.stop();
  }
  stop(interruption?: string) {
    if (interruption && !this.failure) this.failure = new Error(interruption);
    if (this.final) return this.final;
    this.saveFailed = false;
    if (!this.failure) this.state = 'finalizing';
    this.status('Finalizing');
    this.final = (async () => {
      await Promise.all(
        this.captures.map((capture) =>
          capture.stop().catch((error) => this.fail(error)),
        ),
      );
      const result = await this.bridge.finishRecording(
        this.failure?.message.slice(0, 200),
      );
      if (result.state === 'error' && result.error && !this.failure)
        this.failure = new Error(result.error);
      this.totals = { bytes: result.bytes, segments: result.segments };
      this.state = this.failure || result.state === 'error' ? 'error' : 'saved';
      this.status(
        this.state === 'error'
          ? 'Recording incomplete; recover persisted segments'
          : result.trackIssues?.length
            ? 'Saved with track warnings'
            : result.segments
              ? 'Saved to the host folder'
              : 'No media segments were captured',
      );
      return result;
    })().catch((error) => {
      this.final = undefined;
      this.saveFailed = true;
      this.state = 'error';
      this.report({
        state: 'Saving failed; retry',
        ...this.totals,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    });
    return this.final;
  }
}
