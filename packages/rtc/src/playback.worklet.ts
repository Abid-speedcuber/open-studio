/** Continuous PCM playback: tolerate packet jitter without cancelling audible samples. */
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: typeof AudioWorkletProcessor,
): void;
class LivePlayback extends AudioWorkletProcessor {
  private samples = new Float32Array(8192);
  private read = 0;
  private write = 0;
  private phase = 0;
  private playing = false;
  private target = 1920; // 120 ms at 16 kHz; increases after real underflows.
  private last = 0;
  private fade = 0;
  private stopped = false;
  constructor() {
    super();
    this.port.onmessage = (event) => {
      if (event.data === 'stop') {
        this.stopped = true;
        return;
      }
      const bytes = event.data as ArrayBuffer;
      if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== 640) return;
      const pcm = new DataView(bytes);
      for (let i = 0; i < 320; i++)
        this.samples[this.write++ % this.samples.length] =
          pcm.getInt16(i * 2, true) / 32768;
      // Bound TCP catch-up latency. Never accumulate seconds of old speech.
      if (this.write - this.read > 5120) {
        this.read = this.write - this.target;
        this.phase = 0;
        this.fade = 0;
      }
    };
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.stopped) return false;
    const output = outputs[0]?.[0];
    if (!output) return true;
    for (let i = 0; i < output.length; i++) {
      let queued = this.write - this.read;
      if (!this.playing && queued >= this.target) {
        this.playing = true;
        this.fade = 0;
      }
      if (this.playing && queued < 2) {
        this.playing = false;
        this.phase = 0;
        this.target = Math.min(3840, this.target + 320);
      }
      if (this.playing) {
        const a = this.samples[this.read % this.samples.length];
        const b = this.samples[(this.read + 1) % this.samples.length];
        const value = a + (b - a) * this.phase;
        // A tiny ramp avoids a click at startup/rebuffer boundaries.
        this.fade = Math.min(1, this.fade + 1 / 128);
        this.last = value * this.fade;
        output[i] = this.last;
        queued = this.write - this.read;
        const correction =
          queued > this.target + 1280
            ? 1.005
            : queued < this.target / 2
              ? 0.995
              : 1;
        this.phase += (16000 / sampleRate) * correction;
        while (this.phase >= 1) {
          this.phase--;
          this.read++;
        }
      } else {
        this.last *= 0.99;
        output[i] = this.last;
      }
    }
    for (let channel = 1; channel < outputs[0].length; channel++)
      outputs[0][channel].set(output);
    return true;
  }
}
registerProcessor('studio-live-playback', LivePlayback);
export {};
