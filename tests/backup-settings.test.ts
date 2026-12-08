import { it, expect, vi, afterEach } from 'vitest';
import {
  configureGuestBackupGB,
  guestBackupLimitBytes,
  guestBackupStorageStatus,
  refreshGuestBackupStorage,
  GUEST_STORAGE_RESERVE_BYTES,
  UNKNOWN_GUEST_STORAGE_LIMIT_BYTES,
} from '../packages/recording/src/backup-settings';
afterEach(() => {
  vi.unstubAllGlobals();
  configureGuestBackupGB(1.5);
});
it('reduces the allowance for low available storage, reserving space for ZIP export and a cushion', async () => {
  configureGuestBackupGB(1.5);
  vi.stubGlobal('navigator', {
    storage: { estimate: async () => ({ quota: 1e9, usage: 0 }) },
  });
  await refreshGuestBackupStorage(0, true);
  const cap = guestBackupLimitBytes();
  expect(cap).toBe(Math.floor((1e9 - GUEST_STORAGE_RESERVE_BYTES) / 2));
  expect(cap * 2 + GUEST_STORAGE_RESERVE_BYTES).toBeLessThanOrEqual(1e9);
  expect(guestBackupStorageStatus().requestedBytes).toBe(1.5e9);
});
it('uses the requested allowance with enough space, and a conservative fallback when estimates fail', async () => {
  vi.stubGlobal('navigator', {
    storage: { estimate: async () => ({ quota: 10e9, usage: 0 }) },
  });
  configureGuestBackupGB(1.5);
  await refreshGuestBackupStorage(0, true);
  expect(guestBackupLimitBytes()).toBe(1.5e9);
  vi.stubGlobal('navigator', {
    storage: {
      estimate: async () => {
        throw new Error('Unavailable');
      },
    },
  });
  await refreshGuestBackupStorage(0, true);
  expect(guestBackupLimitBytes()).toBe(UNKNOWN_GUEST_STORAGE_LIMIT_BYTES);
  configureGuestBackupGB(0.01);
  expect(guestBackupLimitBytes()).toBe(10e6);
});
