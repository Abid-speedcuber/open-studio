export const DEFAULT_GUEST_BACKUP_GB = 1.5;
const KEY = 'open-studio-guest-backup-gb';
export function validGuestBackupGB(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0.01 &&
    Number.isSafeInteger(Math.round(value * 1e9))
  );
}
export function guestBackupGB() {
  try {
    const value = Number(localStorage.getItem(KEY));
    if (validGuestBackupGB(value)) return value;
  } catch {
    /* Storage may be unavailable in private/restricted contexts. */
  }
  return DEFAULT_GUEST_BACKUP_GB;
}
let currentGB = guestBackupGB();
export function guestBackupLimitBytes() {
  return Math.min(
    Math.round(currentGB * 1e9),
    storageBudget?.limitBytes ?? UNKNOWN_GUEST_STORAGE_LIMIT_BYTES,
  );
}
export function configureGuestBackupGB(value: number) {
  if (!validGuestBackupGB(value))
    throw new Error('Enter a guest backup allowance of at least 0.01 GB');
  currentGB = value;
  try {
    localStorage.setItem(KEY, String(value));
  } catch {
    /* The in-memory setting still applies. */
  }
}

export const GUEST_STORAGE_RESERVE_BYTES = 256 * 1024 * 1024;
export const UNKNOWN_GUEST_STORAGE_LIMIT_BYTES = 128 * 1024 * 1024;
let storageBudget:
  | { limitBytes: number; availableBytes?: number; checkedAt: number }
  | undefined;
let checkingStorage: Promise<void> | undefined;
/** Reserve room for a ZIP copy as well as a free-space cushion. */
export function guestBackupCapacity(
  pendingBytes: number,
  availableBytes: number,
) {
  const reserve = Math.max(GUEST_STORAGE_RESERVE_BYTES, availableBytes * 0.1);
  return Math.max(0, Math.floor((availableBytes - reserve + pendingBytes) / 2));
}
export function guestBackupStorageStatus() {
  return {
    requestedBytes: Math.round(currentGB * 1e9),
    limitBytes: guestBackupLimitBytes(),
    availableBytes: storageBudget?.availableBytes,
    estimated: storageBudget?.availableBytes !== undefined,
  };
}
export async function refreshGuestBackupStorage(
  pendingBytes: number,
  force = false,
) {
  if (checkingStorage) return checkingStorage;
  if (!force && storageBudget && Date.now() - storageBudget.checkedAt < 5000)
    return;
  checkingStorage = (async () => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const estimate =
        typeof navigator !== 'undefined' && navigator.storage?.estimate
          ? await Promise.race([
              navigator.storage.estimate(),
              new Promise<undefined>((resolve) => {
                timeout = setTimeout(() => resolve(undefined), 1000);
              }),
            ])
          : undefined;
      if (
        estimate &&
        typeof estimate.quota === 'number' &&
        Number.isFinite(estimate.quota) &&
        estimate.quota >= 0 &&
        typeof estimate.usage === 'number' &&
        Number.isFinite(estimate.usage) &&
        estimate.usage >= 0
      ) {
        const availableBytes = Math.max(0, estimate.quota - estimate.usage);
        storageBudget = {
          availableBytes,
          limitBytes: guestBackupCapacity(pendingBytes, availableBytes),
          checkedAt: Date.now(),
        };
        return;
      }
    } catch {
      /* A conservative fallback is used when storage cannot be estimated. */
    } finally {
      clearTimeout(timeout);
    }
    storageBudget = {
      limitBytes: UNKNOWN_GUEST_STORAGE_LIMIT_BYTES,
      checkedAt: Date.now(),
    };
  })().finally(() => {
    checkingStorage = undefined;
  });
  return checkingStorage;
}
