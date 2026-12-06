export type DenoiseMode = 'off' | 'browser' | 'rnnoise';
export type VoiceSettings = {
  preset: string;
  enabled: boolean;
  denoise: DenoiseMode;
  highPassHz: number;
  warmthDb: number;
  presenceDb: number;
  expander: boolean;
  gateDb: number;
  compressor: boolean;
  thresholdDb: number;
  ratio: number;
  gainDb: number;
  limiter: boolean;
};
export const defaultVoice: VoiceSettings = {
  preset: 'voice',
  enabled: true,
  denoise: 'rnnoise',
  highPassHz: 80,
  warmthDb: 1,
  presenceDb: 1.5,
  expander: true,
  gateDb: -52,
  compressor: true,
  thresholdDb: -24,
  ratio: 2.5,
  gainDb: 3,
  limiter: true,
};
export const rawVoice: VoiceSettings = {
  ...defaultVoice,
  preset: 'raw',
  enabled: false,
  denoise: 'off',
  highPassHz: 20,
  warmthDb: 0,
  presenceDb: 0,
  expander: false,
  compressor: false,
  gainDb: 0,
  limiter: false,
};
type Preset = {
  id: string;
  name: string;
  description: string;
  settings: VoiceSettings;
};
function preset(
  id: string,
  name: string,
  description: string,
  overrides: Partial<VoiceSettings>,
): Preset {
  return {
    id,
    name,
    description,
    settings: { ...defaultVoice, ...overrides, preset: id },
  };
}
export const voicePresets = [
  preset(
    'voice',
    'Voice clarity',
    'Balanced speech cleanup and gentle leveling.',
    {},
  ),
  preset(
    'raw',
    'Raw studio microphone',
    'No added voice effects. Echo cancellation is separately configurable; keep it on when using speakers.',
    { ...rawVoice },
  ),
  preset(
    'broadcast',
    'Dynamic broadcast microphone',
    'Less rumble, a little warmth and firmer leveling.',
    {
      denoise: 'browser',
      highPassHz: 70,
      warmthDb: 2,
      presenceDb: 1,
      thresholdDb: -22,
      ratio: 3,
    },
  ),
  preset(
    'laptop',
    'Laptop microphone',
    'Reduce fan noise and low-frequency desk vibration.',
    { highPassHz: 110, warmthDb: 1.5, presenceDb: 1, gateDb: -48 },
  ),
  preset(
    'phone',
    'Smartphone microphone',
    'Speech cleanup with restrained brightness.',
    { highPassHz: 100, warmthDb: 0, presenceDb: 0.5, gainDb: 2 },
  ),
  preset(
    'noisy',
    'Noisy environment',
    'RNNoise plus gentle expansion between phrases.',
    { highPassHz: 100, gateDb: -45, warmthDb: 0 },
  ),
  preset(
    'room',
    'Untreated room',
    'Restrained EQ and less gain; room echo may remain.',
    { warmthDb: -1, presenceDb: 0.5, gainDb: 1, ratio: 2 },
  ),
  preset(
    'chat',
    'Voice chat',
    'RNNoise and speech leveling. Keep native echo cancellation on for speakers.',
    { highPassHz: 100, ratio: 3 },
  ),
  preset(
    'music',
    'Music / original sound',
    'Bypass added processing. Disable native echo cancellation and automatic gain for music.',
    { ...rawVoice },
  ),
];
export function validVoiceSettings(v: unknown): v is VoiceSettings {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  if (
    typeof s.preset !== 'string' ||
    s.preset.length > 40 ||
    !['off', 'browser', 'rnnoise'].includes(String(s.denoise))
  )
    return false;
  for (const key of ['enabled', 'expander', 'compressor', 'limiter'])
    if (typeof s[key] !== 'boolean') return false;
  for (const [key, min, max] of [
    ['highPassHz', 20, 200],
    ['warmthDb', -6, 6],
    ['presenceDb', -6, 6],
    ['gateDb', -70, -30],
    ['thresholdDb', -40, -6],
    ['ratio', 1, 6],
    ['gainDb', -12, 12],
  ] as const)
    if (
      typeof s[key] !== 'number' ||
      !Number.isFinite(s[key]) ||
      s[key] < min ||
      s[key] > max
    )
      return false;
  return true;
}
export function dbToGain(db: number) {
  return 10 ** (db / 20);
}
export function amplitudeDb(value: number) {
  return Math.max(-96, 20 * Math.log10(Math.max(0.000001, Math.abs(value))));
}
