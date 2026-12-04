import { Rnnoise, type DenoiseState } from '@shiguredo/rnnoise-wasm';
import {
  defaultVoice,
  validVoiceSettings,
  type VoiceSettings,
} from './settings';
import { VoiceDynamics } from './dynamics';

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: typeof AudioWorkletProcessor,
): void;

class VoiceProcessor extends AudioWorkletProcessor {
  private settings: VoiceSettings = {
    ...defaultVoice,
    enabled: false,
    denoise: 'off',
  };
  private denoiser?: DenoiseState;
  private loading?: Promise<void>;
  private frame = new Float32Array(480);
  private position = 0;
  private fifo = new Float32Array(2048);
  private read = 0;
  private write = 480;
  private count = 480;
  private block = new Float32Array(128);
  private dynamics = new VoiceDynamics(sampleRate);
  private destroyed = false;
  private failed = false;
  private revision = 0;
  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent) => {
      if (event.data?.type === 'destroy') {
        this.destroyed = true;
        this.denoiser?.destroy();
        this.denoiser = undefined;
        this.port.close();
        return;
      }
      if (
        event.data?.type === 'configure' &&
        validVoiceSettings(event.data.settings)
      ) {
        const revision = ++this.revision;
        this.settings = event.data.settings;
        this.position = 0;
        this.read = 0;
        this.write = 480;
        this.count = 480;
        this.fifo.fill(0);
        void this.configure()
          .then(() => {
            if (!this.destroyed && revision === this.revision)
              this.port.postMessage({
                type: 'configured',
                id: event.data.id,
                denoise: this.settings.enabled ? this.settings.denoise : 'off',
              });
          })
          .catch(() => {
            if (!this.destroyed) {
              this.failed = true;
              this.port.postMessage({ type: 'failed' });
            }
          });
      }
    };
    this.port.postMessage({ type: 'ready' });
  }
  private async configure() {
    if (
      !this.settings.enabled ||
      this.settings.denoise !== 'rnnoise' ||
      this.denoiser
    )
      return;
    if (sampleRate !== 48000) throw new Error('RNNoise requires 48 kHz');
    this.loading ||= Rnnoise.load().then((rnnoise) => {
      if (rnnoise.frameSize !== 480)
        throw new Error('Unexpected RNNoise frame size');
      if (!this.destroyed) this.denoiser = rnnoise.createDenoiseState();
    });
    await this.loading;
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.destroyed) return false;
    const input = inputs[0]?.[0],
      output = outputs[0]?.[0];
    if (!output) return true;
    if (!input) {
      output.fill(0);
      return true;
    }
    // Web Audio render quanta are currently 128 samples; explicitly fail safely if changed.
    if (input.length !== this.block.length) {
      output.set(input);
      if (!this.failed) {
        this.failed = true;
        this.port.postMessage({ type: 'failed' });
      }
      return true;
    }
    try {
      if (
        this.settings.enabled &&
        this.settings.denoise === 'rnnoise' &&
        this.denoiser &&
        !this.failed
      ) {
        for (let i = 0; i < input.length; i++) {
          this.frame[this.position++] = input[i] * 32768;
          if (this.position === 480) {
            this.denoiser.processFrame(this.frame);
            for (let j = 0; j < 480; j++) {
              this.fifo[this.write] = this.frame[j] / 32768;
              this.write = (this.write + 1) % this.fifo.length;
            }
            this.count += 480;
            this.position = 0;
          }
          this.block[i] = this.count > 0 ? this.fifo[this.read] : 0;
          if (this.count > 0) {
            this.read = (this.read + 1) % this.fifo.length;
            this.count--;
          }
        }
      } else this.block.set(input);
      this.dynamics.process(this.block, output, this.settings);
    } catch {
      output.set(input);
      this.failed = true;
      this.settings = { ...this.settings, enabled: false, denoise: 'off' };
      this.port.postMessage({ type: 'failed' });
    }
    return true;
  }
}
registerProcessor('studio-voice', VoiceProcessor);
