import { resolve } from 'node:path';
import { test, expect, type WebSocketRoute } from '@playwright/test';
const invite =
  '/#' +
  new URLSearchParams({
    room: '12345678-1234-1234-1234-123456789abc',
    invite: 'a'.repeat(64),
    signal: 'http://127.0.0.1:5181',
  });
for (const width of [320, 390])
  test(`guest controls remain usable at ${width}px after joining without a mic`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.routeWebSocket('**/rooms/*/socket', (socket) =>
      socket.onMessage((raw) => {
        if (JSON.parse(String(raw)).type === 'auth')
          socket.send(
            JSON.stringify({
              v: 1,
              type: 'welcome',
              self: 'guest-test',
              locked: false,
              recording: { active: false, takeId: '' },
              peers: [
                {
                  id: 'guest-test',
                  role: 'guest',
                  name: 'Guest',
                  admitted: true,
                  consent: true,
                },
              ],
            }),
          );
      }),
    );
    await page.goto(invite);
    await page
      .getByRole('button', { name: 'Join without mic', exact: true })
      .click();
    const mic = page.getByRole('button', {
      name: 'Enable microphone',
      exact: true,
    });
    await expect(mic).toBeVisible();
    for (const name of [
      'Enable microphone',
      'Turn camera off',
      'Request recording exclusion',
      'Leave studio',
    ]) {
      const bounds = await page
        .getByRole('button', { name, exact: true })
        .boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(720);
    }
    await mic.click();
    await expect(
      page.getByRole('button', { name: 'Mute microphone', exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await page
      .getByRole('button', { name: 'Mute microphone', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Unmute microphone', exact: true }),
    ).toHaveClass(/off/);
    await page
      .getByRole('button', { name: 'Turn camera off', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Turn camera on', exact: true }),
    ).toHaveClass(/off/);
    await page
      .getByRole('button', { name: 'Turn camera on', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Turn camera off', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Download backup ZIP', exact: true }),
    ).toHaveCount(0);
  });
for (const ending of ['host ended', 'kicked'])
  test(`${ending} clears all live media and offers retained ZIP recovery`, async ({
    page,
  }, testInfo) => {
    let signal!: WebSocketRoute;
    await page.addInitScript(() => {
      const connections: RTCPeerConnection[] = [],
        tracks: MediaStreamTrack[] = [];
      const Peer = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Peer {
        constructor(config?: RTCConfiguration) {
          super(config);
          connections.push(this);
        }
      };
      const get = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await get(constraints);
        tracks.push(...stream.getTracks());
        return stream;
      };
      (
        window as unknown as {
          meetingTest: {
            connections: RTCPeerConnection[];
            tracks: MediaStreamTrack[];
            remote?: MediaStreamTrack;
          };
        }
      ).meetingTest = { connections, tracks };
    });
    await page.routeWebSocket('**/rooms/*/socket', (socket) => {
      signal = socket;
      socket.onMessage((raw) => {
        if (JSON.parse(String(raw)).type !== 'auth') return;
        socket.send(
          JSON.stringify({
            v: 1,
            type: 'welcome',
            self: 'guest-test',
            mediaToken: 'a'.repeat(64),
            recordingTransport: 'webrtc',
            locked: false,
            recording: {
              active: true,
              takeId: '12345678-1234-1234-1234-123456789abc',
            },
            peers: [
              {
                id: 'guest-test',
                role: 'guest',
                name: 'Guest',
                admitted: true,
                consent: true,
              },
              {
                id: 'host-test',
                role: 'host',
                name: 'Host',
                admitted: true,
                consent: true,
              },
            ],
          }),
        );
      });
    });
    await page.goto(invite);
    await page
      .getByRole('button', { name: 'Join studio', exact: true })
      .click();
    const counter = page.locator('.guest-transfer-count');
    await expect(counter).toHaveText(/0\/[1-9][0-9]*/, { timeout: 15000 });
    const width = (await counter.boundingBox())!.width;
    const previous = await counter.textContent();
    await expect.poll(() => counter.textContent()).not.toBe(previous);
    expect((await counter.boundingBox())!.width).toBe(width);
    await expect(
      page.getByRole('button', { name: 'Download backup ZIP', exact: true }),
    ).toHaveCount(0);
    await page.evaluate(() => {
      const state = (
        window as unknown as {
          meetingTest: {
            connections: RTCPeerConnection[];
            tracks: MediaStreamTrack[];
            remote?: MediaStreamTrack;
          };
        }
      ).meetingTest;
      const pc = state.connections.find(
        (connection) => connection.getTransceivers().length > 0,
      )!;
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 180;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#00ff00';
      context.fillRect(0, 0, 320, 180);
      const track = canvas.captureStream(10).getVideoTracks()[0];
      state.remote = track;
      pc.ontrack!({ track } as RTCTrackEvent);
    });
    await expect
      .poll(() =>
        page
          .locator('article.tile video')
          .nth(1)
          .evaluate((video: HTMLVideoElement) => video.videoWidth),
      )
      .toBeGreaterThan(0);
    if (ending === 'host ended')
      await page.screenshot({ path: testInfo.outputPath('active-guest.png') });
    if (ending === 'host ended')
      signal.send(
        JSON.stringify({
          v: 1,
          type: 'studio-ended',
          reason: 'The host ended the studio.',
        }),
      );
    else signal.close({ code: 4003, reason: 'Removed by host' });
    await expect(
      page.getByRole('heading', {
        name: ending === 'host ended' ? 'Studio ended' : 'Removed from studio',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator('article.tile video')).toHaveCount(0);
    await expect(page.locator('.control-dock')).toHaveCount(0);
    expect(
      await page.evaluate(() => {
        const state = (
          window as unknown as {
            meetingTest: {
              connections: RTCPeerConnection[];
              tracks: MediaStreamTrack[];
              remote?: MediaStreamTrack;
            };
          }
        ).meetingTest;
        return (
          state.tracks.every((track) => track.readyState === 'ended') &&
          state.remote?.readyState === 'ended' &&
          state.connections.every((pc) => pc.connectionState === 'closed')
        );
      }),
    ).toBe(true);
    await expect(
      page.getByRole('button', { name: 'Download backup ZIP', exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await page.screenshot({ path: testInfo.outputPath('ended-guest.png') });
    page.on('dialog', (dialog) => void dialog.accept());
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Download backup ZIP', exact: true }),
    ).toBeVisible();
  });

test('network interruption reveals ZIP recovery and leaving preserves access to it', async ({
  page,
}) => {
  let signal!: WebSocketRoute,
    joins = 0;
  await page.addInitScript(() =>
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: undefined,
    }),
  );
  await page.routeWebSocket('**/rooms/*/socket', (socket) => {
    signal = socket;
    socket.onMessage((raw) => {
      if (JSON.parse(String(raw)).type !== 'auth' || ++joins > 1) return;
      socket.send(
        JSON.stringify({
          v: 1,
          type: 'welcome',
          self: 'guest-test',
          locked: false,
          mediaToken: 'a'.repeat(64),
          recordingTransport: 'webrtc',
          recording: {
            active: true,
            takeId: '12345678-1234-1234-1234-123456789abc',
          },
          peers: [
            {
              id: 'guest-test',
              role: 'guest',
              name: 'Guest',
              admitted: true,
              consent: true,
            },
          ],
        }),
      );
    });
  });
  await page.goto(invite);
  await page.getByRole('button', { name: 'Join studio', exact: true }).click();
  await expect(page.getByText('In studio', { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await page.evaluate(
    async (path) => {
      await (await import(path)).pendingPackageSummary();
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('open-studio-pending-recordings', 3);
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction(['packages', 'metadata'], 'readwrite');
          const sessionId = crypto.randomUUID(),
            participantId = crypto.randomUUID();
          tx.objectStore('packages').put({
            id: `${sessionId}:${participantId}:audio:legacy:0`,
            size: 4,
            segment: {
              sessionId,
              participantId,
              kind: 'audio',
              sequence: 0,
              startMs: 0,
              endMs: 1000,
              mime: 'audio/webm',
              container: 'webm-stream',
              bytes: new ArrayBuffer(4),
            },
          });
          tx.objectStore('metadata').put(4, 'bytes');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    '/@fs' + resolve('packages/recording/src/upload.ts'),
  );
  await expect(
    page.getByRole('button', { name: 'Download backup ZIP', exact: true }),
  ).toHaveCount(0);
  signal.close({ code: 1011, reason: 'Synthetic lost connection' });
  await expect(
    page.getByRole('button', { name: 'Download backup ZIP', exact: true }),
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download backup ZIP', exact: true })
    .click();
  expect((await download).suggestedFilename()).toMatch(/\.zip$/);
  await page.getByRole('button', { name: 'Leave studio', exact: true }).click();
  await page.getByRole('button', { name: 'Leave now', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Join studio', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Download backup ZIP', exact: true }),
  ).toBeVisible();
});
