import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('device acquisition keeps studio-entry text stable, raw defaults allow RNNoise opt-in, and ended tracks show off', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'studio-media-ui-'));
  const executablePath = process.env.STUDIO_DESKTOP_EXECUTABLE;
  const app = await electron.launch({
    executablePath,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--user-data-dir=${profile}`,
      ...(executablePath ? [] : ['.']),
    ],
  });
  try {
    const page = await app.firstWindow();
    await expect(
      page.getByRole('button', { name: 'Create studio', exact: true }),
    ).toBeVisible();
    await page.evaluate(() => {
      const capture = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        await new Promise<void>(
          (resolve) =>
            ((
              window as unknown as { releaseCapture: () => void }
            ).releaseCapture = resolve),
        );
        const stream = await capture(constraints);
        (
          window as unknown as { capturedAudio: MediaTrackSettings }
        ).capturedAudio = stream.getAudioTracks()[0].getSettings();
        return stream;
      };
    });
    await page
      .getByRole('button', { name: 'Enable microphone & camera', exact: true })
      .click();
    await page.waitForFunction(
      () =>
        typeof (window as unknown as { releaseCapture: unknown })
          .releaseCapture === 'function',
    );
    await expect(
      page.getByRole('button', { name: 'Create studio', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Opening studio…', { exact: true }),
    ).toHaveCount(0);
    await page.evaluate(() =>
      (window as unknown as { releaseCapture: () => void }).releaseCapture(),
    );
    await expect(
      page.getByRole('button', { name: 'Configure devices', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('button', { name: 'Voice & sound', exact: true })
      .click();
    await expect(page.getByLabel('Voice preset', { exact: true })).toHaveValue(
      'raw',
    );
    await expect(
      page.getByLabel('Voice enhancement', { exact: true }),
    ).not.toBeChecked();
    await page
      .getByLabel('Noise reduction', { exact: true })
      .selectOption('rnnoise');
    await expect(
      page.getByLabel('Voice enhancement', { exact: true }),
    ).toBeChecked();
    await expect(page.locator('.voice-status')).toContainText('RNNoise', {
      timeout: 20000,
    });
    await page.getByLabel('Voice preset', { exact: true }).selectOption('raw');
    await expect(page.locator('.voice-status')).toContainText(
      'Enhancement bypassed',
    );
    await page
      .getByRole('button', { name: 'Close settings', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Mute microphone', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Unmute microphone', exact: true }),
    ).toHaveClass(/off/);
    await page
      .getByRole('button', { name: 'Unmute microphone', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Mute microphone', exact: true }),
    ).not.toHaveClass(/off/);
    await page.evaluate(() => {
      const stream = (document.querySelector('.tile video') as HTMLVideoElement)
        .srcObject as MediaStream;
      stream.getVideoTracks().forEach((track) => track.stop());
    });
    await expect(
      page.getByRole('button', { name: 'Enable camera', exact: true }),
    ).toHaveClass(/off/);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
});
