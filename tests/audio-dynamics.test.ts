import { it, expect } from 'vitest';
import { VoiceDynamics } from '../packages/audio/src/dynamics';
import {
  defaultVoice,
  voicePresets,
  validVoiceSettings,
  amplitudeDb,
  type VoiceSettings,
} from '../packages/audio/src/settings';
function render(settings: VoiceSettings, amplitude: number, seconds = 1) {
  const dynamics = new VoiceDynamics(48000),
    output: number[] = [];
  for (let n = 0; n < 48000 * seconds; n += 128) {
    const input = Float32Array.from(
      { length: 128 },
      (_, i) => amplitude * Math.sin((2 * Math.PI * 1000 * (n + i)) / 48000),
    );
    const block = new Float32Array(128);
    dynamics.process(input, block, settings);
    output.push(...block);
  }
  return output;
}
function rms(samples: number[]) {
  return Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
}
it('voice presets have real bounded parameters; invalid/nonfinite DSP values are rejected', () => {
  expect(voicePresets).toHaveLength(9);
  voicePresets.forEach((p) =>
    expect(validVoiceSettings(p.settings)).toBe(true),
  );
  expect(validVoiceSettings({ ...defaultVoice, gainDb: NaN })).toBe(false);
  expect(validVoiceSettings({ ...defaultVoice, ratio: 100 })).toBe(false);
  expect(validVoiceSettings({ ...defaultVoice, limiter: 'yes' })).toBe(false);
});
it('original-sound bypass preserves samples after its documented 5ms safety delay', () => {
  const output = render({ ...defaultVoice, enabled: false }, 0.25);
  const expected = 0.25 / Math.sqrt(2);
  expect(rms(output.slice(240))).toBeCloseTo(expected, 3);
  expect(output.slice(0, 240).every((x) => x === 0)).toBe(true);
});
it('speech compression reduces sustained loud input', () => {
  const clean = { ...defaultVoice, expander: false, limiter: false, gainDb: 0 };
  const bypass = render({ ...clean, compressor: false }, 0.8);
  const compressed = render(clean, 0.8);
  expect(amplitudeDb(rms(compressed.slice(24000)))).toBeLessThan(
    amplitudeDb(rms(bypass.slice(24000))) - 8,
  );
});
it('gentle expansion attenuates quiet background instead of abruptly hard-gating it', () => {
  const clean = {
    ...defaultVoice,
    compressor: false,
    limiter: false,
    gainDb: 0,
  };
  const expanded = render(clean, 0.0008),
    bypass = render({ ...clean, expander: false }, 0.0008);
  expect(rms(expanded.slice(24000))).toBeGreaterThan(0);
  expect(amplitudeDb(rms(expanded.slice(24000)))).toBeLessThan(
    amplitudeDb(rms(bypass.slice(24000))) - 6,
  );
});
it('limiter bounds hot signals to -1 dBFS and sanitizes nonfinite input', () => {
  const output = render(
    { ...defaultVoice, compressor: false, expander: false, gainDb: 12 },
    1.5,
  );
  expect(Math.max(...output.map(Math.abs))).toBeLessThanOrEqual(
    10 ** (-1 / 20) + 1e-7,
  );
  const dynamics = new VoiceDynamics(48000),
    block = new Float32Array(128);
  dynamics.process(new Float32Array(128).fill(NaN), block, defaultVoice);
  expect(block.every(Number.isFinite)).toBe(true);
});
