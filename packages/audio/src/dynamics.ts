import { dbToGain, amplitudeDb, type VoiceSettings } from './settings';

/** Bounded mono speech dynamics. All state is fixed-size; used on the audio thread. */
export class VoiceDynamics {
  private power = 0;
  private gain = 1;
  private expansion = 1;
  private limitGain = 1;
  private delay: Float32Array;
  private cursor = 0;
  private detector: number;
  private attack: number;
  private release: number;
  private expandAttack: number;
  private expandRelease: number;
  private limitRelease: number;
  constructor(sampleRate: number) {
    this.delay = new Float32Array(Math.ceil(sampleRate * 0.005));
    this.detector = Math.exp(-1 / (sampleRate * 0.01));
    this.attack = Math.exp(-1 / (sampleRate * 0.008));
    this.release = Math.exp(-1 / (sampleRate * 0.15));
    this.expandAttack = Math.exp(-1 / (sampleRate * 0.003));
    this.expandRelease = Math.exp(-1 / (sampleRate * 0.18));
    this.limitRelease = Math.exp(-1 / (sampleRate * 0.08));
  }
  process(input: Float32Array, output: Float32Array, settings: VoiceSettings) {
    const makeup = settings.enabled ? dbToGain(settings.gainDb) : 1;
    const ceiling = dbToGain(-1);
    for (let i = 0; i < input.length; i++) {
      const x = Number.isFinite(input[i]) ? input[i] : 0;
      this.power = this.detector * this.power + (1 - this.detector) * x * x;
      // Only compute logarithms at control rate (once per render quantum).
      if (i === 0) {
        const db = amplitudeDb(Math.sqrt(this.power));
        const over = Math.max(0, db - settings.thresholdDb);
        this.targetGain =
          settings.enabled && settings.compressor
            ? dbToGain(-over * (1 - 1 / settings.ratio))
            : 1;
        this.targetExpansion =
          settings.enabled && settings.expander
            ? dbToGain(
                Math.max(-18, Math.min(0, (db - settings.gateDb) * 0.65)),
              )
            : 1;
      }
      const coefficient =
        this.targetGain < this.gain ? this.attack : this.release;
      this.gain = coefficient * this.gain + (1 - coefficient) * this.targetGain;
      const ecoeff =
        this.targetExpansion > this.expansion
          ? this.expandAttack
          : this.expandRelease;
      this.expansion =
        ecoeff * this.expansion + (1 - ecoeff) * this.targetExpansion;
      const y = x * this.gain * this.expansion * makeup;
      const desired =
        settings.enabled && settings.limiter
          ? Math.min(1, ceiling / Math.max(Math.abs(y), 1e-9))
          : 1;
      this.limitGain =
        desired < this.limitGain
          ? desired
          : this.limitRelease * this.limitGain +
            (1 - this.limitRelease) * desired;
      const delayed = this.delay[this.cursor];
      this.delay[this.cursor] = y;
      this.cursor = (this.cursor + 1) % this.delay.length;
      // Safety ceiling catches inter-quantum transients; lookahead handles the usual peaks.
      output[i] =
        settings.enabled && settings.limiter
          ? Math.max(-ceiling, Math.min(ceiling, delayed * this.limitGain))
          : delayed;
    }
  }
  private targetGain = 1;
  private targetExpansion = 1;
}
