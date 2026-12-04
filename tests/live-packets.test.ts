import { it, expect } from 'vitest';
import { validLivePacket } from '../packages/protocol/src/live';
it('bounds PCM and image dimensions before decoding untrusted live packets', () => {
  expect(validLivePacket(Uint8Array.from([4]))).toBe(true);
  const pcm = new Uint8Array(641);
  pcm[0] = 1;
  expect(validLivePacket(pcm)).toBe(true);
  expect(validLivePacket(pcm.subarray(0, 640))).toBe(false);
  const jpeg = Uint8Array.from([
    2, 255, 216, 255, 192, 0, 8, 8, 0, 180, 1, 64, 0,
  ]);
  expect(validLivePacket(jpeg)).toBe(true);
  jpeg[10] = 127;
  expect(validLivePacket(jpeg)).toBe(false);
  expect(validLivePacket(new Uint8Array(64000))).toBe(false);
});
