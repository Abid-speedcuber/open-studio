import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('stages ahead of ACKs and safely changes destination while a take is active', async ({
  browser,
}) => {
  test.setTimeout(120000);
  const root = await mkdtemp(join(tmpdir(), 'studio-record-smoke-')),
    destination = join(root, 'recordings');
  await mkdir(destination);
  const nextDestination = join(root, 'next-recordings');
  await mkdir(nextDestination);
  const executablePath = process.env.STUDIO_DESKTOP_EXECUTABLE;
  const app = await electron.launch({
    executablePath,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--user-data-dir=${join(root, 'profile')}`,
      ...(executablePath ? [] : ['.']),
    ],
  });
  const context = await browser.newContext({
    permissions: ['microphone', 'camera'],
  });
  try {
    const host = await app.firstWindow();
    await expect(
      host.getByRole('heading', { name: 'Studio setup' }),
    ).toBeVisible();
    await app.evaluate(({ dialog }, destination) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [destination],
      });
    }, destination);
    await host.getByRole('button', { name: 'Choose recording folder' }).click();
    await host.evaluate(async () => {
      const prefs = await window.studioDesktop!.getPreferences();
      prefs.host.port = 0;
      prefs.notificationVolume = 0;
      prefs.voice.enabled = false;
      await window.studioDesktop!.savePreferences(prefs);
    });
    await host.reload();
    await host
      .getByRole('button', { name: 'Enable microphone & camera' })
      .click();
    await expect(
      host.locator('.tile-label').getByText('Devices ready'),
    ).toBeVisible({ timeout: 20000 });
    await host
      .getByRole('button', { name: 'Create studio', exact: true })
      .click();
    await host.getByRole('button', { name: 'Invite', exact: true }).click();
    const invite = await host
        .getByLabel('Guest invitation', { exact: true })
        .inputValue(),
      guest = await context.newPage();
    await guest.addInitScript(() => {
      const held = {
        active: true,
        acks: [] as { socket: RTCDataChannel; data: string }[],
      };
      (window as unknown as { heldUploads: typeof held }).heldUploads = held;
      const bind = (channel: RTCDataChannel) => {
        channel.addEventListener('message', (event) => {
          if (
            held.active &&
            typeof event.data === 'string' &&
            JSON.parse(event.data).type === 'ack'
          ) {
            event.stopImmediatePropagation();
            held.acks.push({ socket: channel, data: event.data });
          }
        });
      };
      const Peer = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Peer {
        constructor(config?: RTCConfiguration) {
          super(config);
          this.addEventListener('datachannel', (event) => bind(event.channel));
        }
        createDataChannel(label: string, options?: RTCDataChannelInit) {
          const channel = super.createDataChannel(label, options);
          bind(channel);
          return channel;
        }
      };
    });
    await guest.goto(invite);
    await guest
      .getByRole('button', { name: 'Enable microphone & camera' })
      .click();
    await expect(
      guest.locator('.tile-label').getByText('Devices ready'),
    ).toBeVisible({ timeout: 20000 });
    await guest
      .getByRole('button', { name: 'Join studio', exact: true })
      .click();
    await host.getByRole('button', { name: 'Admit', exact: true }).click();
    await guest
      .getByLabel('Allow the host to record my call audio and video')
      .check();
    await expect(
      host.getByRole('button', { name: 'Start recording', exact: true }),
    ).toBeEnabled({ timeout: 15000 });
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect(
      guest.getByText('Recording locally · uploading to host', { exact: true }),
    ).toBeVisible();
    await expect
      .poll(
        () =>
          guest.evaluate(async () => {
            return await new Promise<number>((resolve, reject) => {
              const open = indexedDB.open('open-studio-pending-recordings');
              open.onsuccess = () => {
                const db = open.result;
                const request = db
                  .transaction('packages')
                  .objectStore('packages')
                  .count();
                request.onsuccess = () => {
                  resolve(request.result);
                  db.close();
                };
                request.onerror = () => reject(request.error);
              };
              open.onerror = () => reject(open.error);
            });
          }),
        { timeout: 10000 },
      )
      .toBeGreaterThanOrEqual(4);
    await host.getByRole('button', { name: 'Settings', exact: true }).click();
    await host
      .getByRole('button', { name: 'Voice & sound', exact: true })
      .click();
    await expect(
      host.getByRole('checkbox', { name: 'Voice enhancement', exact: true }),
    ).toBeEnabled();
    await host.getByRole('button', { name: 'Recording', exact: true }).click();
    await expect(host.locator('.folder-picker')).toBeEnabled();
    await host.locator('.folder-picker').click();
    await host
      .getByRole('dialog', { name: 'Choose a new recording folder?' })
      .getByRole('button', { name: 'Cancel', exact: true })
      .click();
    expect(
      (await host.evaluate(() => window.studioDesktop!.info())).destination,
    ).toBe(destination);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [path],
      });
    }, nextDestination);
    await host.locator('.folder-picker').click();
    await host
      .getByRole('dialog', { name: 'Choose a new recording folder?' })
      .getByRole('button', { name: 'Choose folder', exact: true })
      .click();
    await expect
      .poll(() =>
        host.evaluate(
          async () => (await window.studioDesktop!.info()).destination,
        ),
      )
      .toBe(nextDestination);
    await host
      .getByRole('button', { name: 'Close settings', exact: true })
      .click();
    await expect(host.locator('header .recording-chip')).toContainText(
      'RECORDING',
    );
    expect(await readdir(nextDestination)).toHaveLength(0);
    await guest.evaluate(() => {
      const held = (
        window as unknown as {
          heldUploads: {
            active: boolean;
            acks: { socket: RTCDataChannel; data: string }[];
          };
        }
      ).heldUploads;
      held.active = false;
      for (const ack of held.acks)
        ack.socket.dispatchEvent(
          new MessageEvent('message', { data: ack.data }),
        );
      held.acks = [];
    });
    await guest.evaluate(() =>
      (window as unknown as { testSignal: WebSocket }).testSignal.close(
        4000,
        'Synthetic short interruption',
      ),
    );
    await host
      .getByRole('button', { name: 'Pause recording', exact: true })
      .click();
    await expect(guest.locator('header .recording-chip')).toHaveText('PAUSED');
    await host
      .getByRole('button', { name: 'Resume recording', exact: true })
      .click();
    await expect(guest.locator('header .recording-chip')).toContainText(
      'RECORDING',
    );
    await host.waitForTimeout(3500);
    await host
      .getByRole('button', { name: 'Stop recording', exact: true })
      .click();
    await expect(host.getByText('Take saved', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(
      guest.getByText('Saved on host', { exact: true }),
    ).toBeVisible();
    const take = (await readdir(destination))[0],
      directory = join(destination, take);
    const manifest = JSON.parse(
      await readFile(join(directory, 'session.json'), 'utf8'),
    );
    expect(manifest.state).toBe('saved');
    expect(manifest.participants).toHaveLength(2);
    const entries = (await readFile(join(directory, 'segments.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(new Set(entries.map((entry) => entry.participantId)).size).toBe(2);
    for (const person of manifest.participants)
      for (const kind of ['audio', 'video']) {
        const track = entries.filter(
          (entry) => entry.participantId === person.id && entry.kind === kind,
        );
        expect(track.length).toBeGreaterThan(0);
        expect(track.map((entry) => entry.sequence)).toEqual(
          track.map((_entry, i) => i),
        );
      }
    // The next take uses the new folder; the completed first take stays intact.
    await expect(
      host.getByRole('button', { name: 'Start recording', exact: true }),
    ).toBeEnabled();
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect(
      guest.getByText('Recording locally · uploading to host', { exact: true }),
    ).toBeVisible();
    await host.waitForTimeout(1800);
    await host.getByRole('button', { name: 'Settings', exact: true }).click();
    await host.getByRole('button', { name: 'Devices', exact: true }).click();
    await host
      .getByLabel('Microphone', { exact: true })
      .selectOption({ index: 1 });
    const change = host.getByRole('dialog', {
      name: 'Change capture devices?',
    });
    await expect(change).toBeVisible();
    await change.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(host.locator('header .recording-chip')).toContainText(
      'RECORDING',
    );
    await host
      .getByLabel('Microphone', { exact: true })
      .selectOption({ index: 1 });
    await change
      .getByRole('button', { name: 'Finish take and continue', exact: true })
      .click();
    await expect(host.getByText('Take saved', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await host
      .getByRole('button', { name: 'Close settings', exact: true })
      .click();
    await expect(host.getByText('In studio', { exact: true })).toBeVisible();
    await expect(host.getByText('Take saved', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    expect(await readdir(nextDestination)).toHaveLength(1);
    expect(
      (await readdir(destination)).filter((name) => name === take),
    ).toHaveLength(1);
    // Inject an upload rejection after the next native disk commit. A failed
    // take must retain its backup and normal Leave must not silently bypass it.
    await guest.evaluate(() => {
      const held = (
        window as unknown as {
          heldUploads: { active: boolean; acks: unknown[] };
        }
      ).heldUploads;
      held.active = true;
      held.acks = [];
    });
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect
      .poll(() =>
        guest.evaluate(
          () =>
            (window as unknown as { heldUploads: { acks: unknown[] } })
              .heldUploads.acks.length,
        ),
      )
      .toBeGreaterThan(0);
    await guest.evaluate(() => {
      const held = (
        window as unknown as {
          heldUploads: {
            active: boolean;
            acks: { socket: RTCDataChannel; data: string }[];
          };
        }
      ).heldUploads;
      held.active = false;
      held.acks[0].socket.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({
            type: 'error',
            message: 'Synthetic host persistence rejection',
          }),
        }),
      );
    });
    await expect(
      guest.getByText(
        'Upload incomplete · pending packages retained on this device',
        { exact: false },
      ),
    ).toBeVisible();
    await guest
      .getByRole('button', { name: 'Leave studio', exact: true })
      .click();
    const leave = guest.getByRole('dialog', { name: 'Leave studio?' });
    await leave.getByRole('button', { name: 'Leave now', exact: true }).click();
    await expect(leave.getByText(/still pending on this device/)).toBeVisible();
    await leave
      .getByRole('button', { name: 'Download backup and leave', exact: true })
      .click();
    const download = guest.waitForEvent('download');
    await guest
      .getByRole('dialog', { name: 'Leave with pending uploads?' })
      .getByRole('button', { name: 'Download backup and leave', exact: true })
      .click();
    await (await download).saveAs(join(root, 'retained.ospack'));
    await expect(leave).not.toBeVisible();
    guest.once('dialog', (dialog) => void dialog.accept());
    await guest.reload();
    await expect(
      guest.getByRole('button', {
        name: 'Download recording backup',
        exact: true,
      }),
    ).toBeVisible();
    // The final synthetic failure intentionally leaves the host drain incomplete;
    // teardown exits only this isolated test app, preserving no user-side state.
  } finally {
    await context.close();
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});
