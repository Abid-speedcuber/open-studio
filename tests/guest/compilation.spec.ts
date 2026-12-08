import { test, expect } from '@playwright/test';
import { defaultPreferences } from '../../packages/platform/src/preferences';
for (const mode of ['end', 'never'] as const)
  test(`${mode} compilation shows a progress toast and the appropriate manual control`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const room = '12345678-1234-1234-1234-123456789abc';
    await page.addInitScript(
      ({ prefs, room }) => {
        let segments = 0,
          bytes = 0,
          progress = 0;
        let status = { state: 'idle', completed: 0, total: 1, message: '' };
        const bridge = {
          getPreferences: async () => prefs,
          savePreferences: async () => ({ secretsSaved: true }),
          info: async () => ({
            platform: 'linux',
            version: 'test',
            destination: '/isolated-test',
            availableBytes: 1e10,
          }),
          onRequestLeave: () => () => {},
          startHost: async () => ({
            id: room,
            token: 'a'.repeat(64),
            guestToken: 'b'.repeat(64),
            role: 'host',
            endpoint: location.origin,
            guestUrl: location.origin,
          }),
          beginRecording: async () => ({
            id: room,
            directory: '/isolated-test/take',
          }),
          writeSegment: async (segment: { bytes: ArrayBuffer }) => ({
            bytes: (bytes += segment.bytes.byteLength),
            segments: ++segments,
          }),
          finishRecording: async () => ({ state: 'saved', segments, bytes }),
          failRecording: async () => {},
          recordEvent: async () => {},
          setObsEnabled: async () => ({
            enabled: false,
            viewers: 0,
            sources: [],
          }),
          obsStatus: async () => ({ enabled: false, viewers: 0, sources: [] }),
          toolStatus: async () => ({ compilation: { ...status, progress } }),
          compile: async () => {
            status = {
              state: 'running',
              completed: 0,
              total: 1,
              message: 'Compiling track',
            };
            await new Promise<void>((resolve) => {
              (
                window as unknown as { finishCompile: () => void }
              ).finishCompile = resolve;
            });
            status = {
              state: 'completed',
              completed: 1,
              total: 1,
              message: 'Done',
            };
            return { ...status, progress: 1 };
          },
          cancelCompile: async () => {},
        };
        (window as unknown as { studioDesktop: unknown }).studioDesktop =
          bridge;
        (
          window as unknown as { setCompileProgress: (value: number) => void }
        ).setCompileProgress = (value) => {
          progress = value;
        };
      },
      {
        prefs: {
          ...defaultPreferences,
          autoCompile: mode,
          name: 'Host',
          notificationVolume: 0,
        },
        room,
      },
    );
    let revision = 0;
    await page.routeWebSocket('**/rooms/*/socket', (socket) => {
      socket.onMessage((raw) => {
        const message = JSON.parse(String(raw));
        if (!['auth', 'recording'].includes(message.type)) return;
        socket.send(
          JSON.stringify({
            v: 1,
            type: message.type === 'auth' ? 'welcome' : 'roster',
            self: room,
            locked: false,
            recording: {
              active: !!message.active,
              paused: false,
              takeId: room,
              revision: revision++,
            },
            peers: [
              {
                id: room,
                name: 'Host',
                role: 'host',
                admitted: true,
                consent: true,
                connected: true,
              },
            ],
          }),
        );
      });
    });
    await page.goto('/');
    await page
      .getByRole('button', { name: 'Enable microphone & camera', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Create studio', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect(page.locator('header .recording-chip')).toContainText(
      'RECORDING',
    );
    await page
      .getByRole('button', { name: 'Stop recording', exact: true })
      .click();
    const manual = page.getByRole('button', {
      name: 'Compile recordings',
      exact: true,
    });
    if (mode === 'never') {
      await expect(manual).toBeVisible();
      await expect(page.getByRole('progressbar')).toHaveCount(0);
      await manual.click();
    } else await expect(manual).toHaveCount(0);
    const ring = page.getByRole('progressbar', {
      name: 'Compilation progress',
    });
    await expect(ring).toBeVisible();
    await page.evaluate(() =>
      (
        window as unknown as { setCompileProgress: (p: number) => void }
      ).setCompileProgress(0.55),
    );
    await expect(ring).toHaveAttribute('aria-valuenow', '55');
    await page.evaluate(() =>
      (window as unknown as { finishCompile: () => void }).finishCompile(),
    );
    await expect(ring).toHaveCount(0);
    await expect(
      page.getByText(
        'Tracks compiled. Open the recording folder to find the export.',
      ),
    ).toBeVisible();
  });
