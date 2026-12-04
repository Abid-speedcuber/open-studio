import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('saves source packages after a short signaling interruption and pause/resume', async ({
  browser,
}) => {
  test.setTimeout(120000);
  const root = await mkdtemp(join(tmpdir(), 'studio-record-smoke-')),
    destination = join(root, 'recordings');
  await mkdir(destination);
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
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (String(url).endsWith('/socket'))
            (window as unknown as { testSignal: WebSocket }).testSignal = this;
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
    await host
      .getByRole('button', { name: 'Leave studio', exact: true })
      .click();
    await host.getByRole('button', { name: 'End studio', exact: true }).click();
  } finally {
    await context.close();
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});
