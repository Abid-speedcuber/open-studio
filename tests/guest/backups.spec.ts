import { test, expect } from '@playwright/test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const uploadModule = '/@fs' + resolve('packages/recording/src/upload.ts');
const settingsModule =
  '/@fs' + resolve('packages/recording/src/backup-settings.ts');
test('phone ZIP export preserves originals, keeps numeric package order, offers sharing and remembers the allowance', async ({
  page,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'studio-phone-backup-'));
  try {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'showSaveFilePicker', {
        configurable: true,
        value: undefined,
      });
      Object.defineProperty(navigator, 'canShare', { value: () => true });
      Object.defineProperty(navigator, 'share', {
        value: async (value: ShareData) => {
          (window as unknown as { sharedBackup: string }).sharedBackup =
            value.files![0].name;
        },
      });
    });
    await page.goto('/');
    await page.evaluate(async (module) => {
      await (await import(module)).pendingPackageSummary();
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('open-studio-pending-recordings', 3);
        request.onsuccess = () => {
          const db = request.result,
            tx = db.transaction(['packages', 'metadata'], 'readwrite');
          const sessionId = crypto.randomUUID(),
            participantId = crypto.randomUUID();
          for (let sequence = 0; sequence < 13; sequence++)
            tx.objectStore('packages').put({
              id: `${sessionId}:${participantId}:audio:legacy:${sequence}`,
              size: 1,
              segment: {
                sessionId,
                participantId,
                sequence,
                kind: 'audio',
                startMs: sequence * 1000,
                endMs: (sequence + 1) * 1000,
                mime: 'audio/webm',
                container: 'webm-stream',
                bytes: new Uint8Array([sequence]).buffer,
              },
            });
          tx.objectStore('metadata').put(13, 'bytes');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      });
    }, uploadModule);
    const download = page.waitForEvent('download');
    await page
      .getByRole('button', { name: 'Download backup ZIP', exact: true })
      .click();
    const file = await download,
      path = join(root, 'backup.zip');
    expect(file.suggestedFilename()).toMatch(/\.zip$/);
    await file.saveAs(path);
    const { stdout } = await exec(
      process.platform === 'win32' ? 'python' : 'python3',
      [
        '-c',
        'import zipfile,json,struct,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; assert "recover-pending.py" in z.namelist(); p=[z.read(n) for n in sorted(z.namelist()) if n.endswith(".ospacket")]; print(json.dumps([json.loads(b[4:4+struct.unpack(">I",b[:4])[0]])["sequence"] for b in p]))',
        path,
      ],
    );
    expect(JSON.parse(stdout)).toEqual(Array.from({ length: 13 }, (_, i) => i));
    await page
      .getByRole('button', { name: 'Share exported ZIP', exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { sharedBackup: string }).sharedBackup,
        ),
      )
      .toMatch(/\.zip$/);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('button', { name: 'Guest backups', exact: true })
      .click();
    const budget = page.getByLabel('Guest backup allowance (GB)', {
      exact: true,
    });
    await expect(budget).toHaveValue('1.5');
    await budget.fill('2');
    await budget.blur();
    await page
      .getByRole('button', { name: 'Close settings', exact: true })
      .click();
    page.on('dialog', (dialog) => void dialog.accept());
    await page.reload();
    const result = await page.evaluate(async (module) => {
      const upload = await import(module);
      return upload.pendingPackageSummary();
    }, uploadModule);
    expect(result).toEqual({ count: 13, bytes: 13 });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('button', { name: 'Guest backups', exact: true })
      .click();
    await expect(
      page.getByLabel('Guest backup allowance (GB)', { exact: true }),
    ).toHaveValue('2');
    expect((await readFile(path)).subarray(0, 2).toString()).toBe('PK');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('backup cap rejects only new packages and paused call-first uploads still stage durably', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(
    async ({ uploadModule, settingsModule }) => {
      const { GuestUpload, pendingPackageSummary } = await import(uploadModule);
      const { configureGuestBackupGB } = await import(settingsModule);
      await pendingPackageSummary();
      configureGuestBackupGB(0.01);
      const sessionId = crypto.randomUUID(),
        participantId = crypto.randomUUID();
      const segment = {
        sessionId,
        participantId,
        kind: 'audio',
        sequence: 1,
        startMs: 1000,
        endMs: 2000,
        mime: 'audio/webm',
        container: 'webm-stream',
        bytes: new ArrayBuffer(8),
      };
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('open-studio-pending-recordings', 3);
        request.onsuccess = () => {
          const db = request.result,
            tx = db.transaction(['packages', 'metadata'], 'readwrite');
          tx.objectStore('packages').put({
            id: 'older-backup',
            size: 9999996,
            segment: { ...segment, sequence: 0, bytes: new ArrayBuffer(4) },
          });
          tx.objectStore('metadata').put(9999996, 'bytes');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
      const offline = { open: () => new Promise<RTCDataChannel>(() => {}) };
      const first = new GuestUpload(offline, 'a'.repeat(64));
      let refused = false;
      try {
        await first.write(segment);
      } catch {
        refused = true;
      }
      first.close();
      const before = await pendingPackageSummary();
      configureGuestBackupGB(0.02);
      const second = new GuestUpload(offline, 'a'.repeat(64));
      second.setCallPressure({ connected: true, lossFraction: 0.2 });
      await second.write(segment);
      const after = await pendingPackageSummary();
      second.close();
      return { refused, before, after };
    },
    { uploadModule, settingsModule },
  );
  expect(result).toEqual({
    refused: true,
    before: { count: 1, bytes: 9999996 },
    after: { count: 2, bytes: 10000004 },
  });
});

test('low phone storage blocks new packages without deleting existing recordings', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(
    async ({ uploadModule, settingsModule }) => {
      const { GuestUpload, pendingPackageSummary } = await import(uploadModule);
      const {
        configureGuestBackupGB,
        refreshGuestBackupStorage,
        guestBackupLimitBytes,
        guestBackupStorageStatus,
      } = await import(settingsModule);
      await pendingPackageSummary();
      configureGuestBackupGB(1.5);
      let available = 1e9;
      Object.defineProperty(navigator.storage, 'estimate', {
        value: async () => ({ quota: available, usage: 0 }),
      });
      await refreshGuestBackupStorage(0, true);
      const reduced = guestBackupLimitBytes();
      const segment = {
        sessionId: crypto.randomUUID(),
        participantId: crypto.randomUUID(),
        kind: 'audio',
        sequence: 0,
        startMs: 0,
        endMs: 1000,
        mime: 'audio/webm',
        container: 'webm-stream',
        bytes: new ArrayBuffer(4),
      };
      const offline = { open: () => new Promise<RTCDataChannel>(() => {}) };
      const first = new GuestUpload(offline, 'a'.repeat(64));
      first.setCallPressure({ connected: false });
      await first.write(segment);
      first.close();
      available = 100e6;
      await refreshGuestBackupStorage(4, true);
      const exhausted = guestBackupLimitBytes();
      const second = new GuestUpload(offline, 'a'.repeat(64));
      let refused = false;
      try {
        await second.write({ ...segment, sequence: 1 });
      } catch {
        refused = true;
      }
      second.close();
      const retained = await pendingPackageSummary();
      available = 10e9;
      await refreshGuestBackupStorage(4, true);
      return {
        reduced,
        exhausted,
        refused,
        retained,
        restored: guestBackupLimitBytes(),
        requested: guestBackupStorageStatus().requestedBytes,
      };
    },
    { uploadModule, settingsModule },
  );
  expect(result).toEqual({
    reduced: Math.floor((1e9 - 256 * 1024 * 1024) / 2),
    exhausted: 0,
    refused: true,
    retained: { count: 1, bytes: 4 },
    restored: 1.5e9,
    requested: 1.5e9,
  });
});
