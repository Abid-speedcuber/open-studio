import { defaultVideo, type VideoQuality } from './quality';
import type { DesktopBridge } from '../../platform/src/index';
import { SourceCapture } from './source';
export type InputTrack = { participantId: string; stream: MediaStream };
/** Native host's local tracks only. Guests encode and upload from their own devices. */
export class IncomingRecorder {
  state: 'armed' | 'recording' | 'paused' | 'finalizing' | 'saved' | 'error' =
    'armed';
  saveFailed = false;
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
    this.status('Recording local tracks');
    this.captures = this.inputs.map(
      (input) =>
        new SourceCapture(
          this.sessionId,
          input.participantId,
          input.stream,
          0,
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
    for (const capture of this.captures) capture.start();
  }
  setVideoEnabled(enabled: boolean) {
    for (const capture of this.captures) capture.setVideoEnabled(enabled);
  }
  timeMs() {
    return this.captures[0]?.timeMs() || 0;
  }
  async pause() {
    if (this.state !== 'recording') return;
    this.state = 'paused';
    for (const capture of this.captures) capture.pause();
    this.status('Paused');
    await this.bridge.recordEvent({ type: 'pause', timeMs: this.timeMs() });
  }
  async resume() {
    if (this.state !== 'paused') return;
    this.state = 'recording';
    for (const capture of this.captures) capture.resume();
    this.status('Recording local tracks');
    await this.bridge.recordEvent({ type: 'resume', timeMs: this.timeMs() });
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
  abort(error: Error) {
    this.fail(error);
    return this.stop();
  }
  stop() {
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
