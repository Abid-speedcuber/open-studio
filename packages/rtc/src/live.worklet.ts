/** Bounded 20 ms wideband PCM packets for the HTTPS compatibility route. */
declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: typeof AudioWorkletProcessor,
): void;
class LiveAudio extends AudioWorkletProcessor {
  private packet = new Int16Array(320);
  private position = 0;
  private phase = 0;
  private sum = 0;
  private count = 0;
  private stopped = false;
  constructor() {
    super();
    this.port.onmessage = () => {
      this.stopped = true;
    };
  }
  process(inputs: Float32Array[][]) {
    if (this.stopped) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.sum += sample;
      this.count++;
      this.phase += 16000;
      if (this.phase >= sampleRate) {
        this.phase -= sampleRate;
        this.packet[this.position++] = Math.round(
          Math.max(-1, Math.min(1, this.sum / this.count)) * 32767,
        );
        this.sum = this.count = 0;
        if (this.position === 320) {
          this.port.postMessage(
            { bytes: this.packet.buffer, time: currentTime },
            [this.packet.buffer],
          );
          this.packet = new Int16Array(320);
          this.position = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('studio-live-audio', LiveAudio);
export {};
