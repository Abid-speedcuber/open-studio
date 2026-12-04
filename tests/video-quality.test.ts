import { it, expect } from 'vitest';
import {
  defaultVideo,
  validVideo,
  videoConstraints,
} from '../packages/recording/src/quality';
import {
  validatePreferences,
  defaultPreferences,
} from '../packages/platform/src/preferences';
it('accepts bounded video choices and rejects invalid persisted targets/formats', () => {
  expect(validVideo(defaultVideo)).toBe(true);
  for (const value of [
    { height: '720', fps: 30, bitrateMbps: 3 },
    { height: 720, fps: 1000, bitrateMbps: 3 },
    { height: 720, fps: 30, bitrateMbps: Infinity },
    { height: 720, fps: 30, bitrateMbps: 0.1 },
  ])
    expect(validVideo(value)).toBe(false);
  const prefs = structuredClone(defaultPreferences);
  prefs.video = { height: 1080, fps: 60, bitrateMbps: 12 };
  prefs.videoExport = 'mp4';
  expect(validatePreferences(prefs).video).toEqual(prefs.video);
  expect(videoConstraints(prefs.video)).toMatchObject({
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    frameRate: { ideal: 60, max: 60 },
  });
  expect(() => validatePreferences({ ...prefs, videoExport: 'shell' })).toThrow(
    'export format',
  );
});
