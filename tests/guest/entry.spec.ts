import { test, expect } from '@playwright/test';
for (const choice of [
  { button: 'Join studio', audio: true, video: true },
  { button: 'Join without mic', audio: false, video: true },
  { button: 'Join without video', audio: true, video: false },
  { button: 'Join without mic and video', audio: false, video: false },
  { button: 'Join studio', audio: true, video: true, denied: true },
])
  test(`${choice.button}${choice.denied ? ' with device permission denied' : ''} accepts disclosed permissions and requests only chosen devices`, async ({
    page,
  }, testInfo) => {
    let authentication: Record<string, unknown> | undefined;
    await page.routeWebSocket('**/rooms/*/socket', (socket) => {
      socket.onMessage((raw) => {
        const message = JSON.parse(String(raw));
        if (message.type !== 'auth') return;
        authentication = message;
        socket.send(
          JSON.stringify({
            v: 1,
            type: 'welcome',
            self: 'guest-test',
            locked: false,
            obsActive: true,
            recording: { active: false, takeId: '' },
            peers: [
              {
                id: 'guest-test',
                name: message.name,
                role: 'guest',
                admitted: true,
                consent: true,
                obsConsent: true,
              },
            ],
          }),
        );
      });
    });
    await page.addInitScript((denied) => {
      const calls: MediaStreamConstraints[] = [];
      (window as unknown as { captureRequests: typeof calls }).captureRequests =
        calls;
      const original = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        calls.push(constraints || {});
        if (denied)
          throw new DOMException('Permission denied', 'NotAllowedError');
        return original(constraints);
      };
    }, !!choice.denied);
    await page.goto(
      '/#' +
        new URLSearchParams({
          room: '12345678-1234-1234-1234-123456789abc',
          invite: 'a'.repeat(64),
          signal: 'http://127.0.0.1:5181',
        }),
    );
    await expect(page.getByRole('button')).toHaveCount(4);
    await expect(page.getByRole('textbox', { name: 'Join as' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Join as' }).fill('Custom guest');
    if (choice.button === 'Join studio' && !choice.denied)
      await page.screenshot({ path: testInfo.outputPath('guest-entry.png') });
    await expect(
      page.getByText(/By choosing a join option, you agree/),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { captureRequests: unknown[] }).captureRequests
            .length,
      ),
    ).toBe(0);
    await page
      .getByRole('button', { name: choice.button, exact: true })
      .click();
    await expect(page.getByText('In studio', { exact: true })).toBeVisible({
      timeout: 15000,
    });
    expect(authentication).toMatchObject({
      type: 'auth',
      joinConsent: 'recording-and-broadcast-v1',
    });
    expect(authentication?.name).toBe('Custom guest');
    const requests = await page.evaluate(
      () =>
        (window as unknown as { captureRequests: MediaStreamConstraints[] })
          .captureRequests,
    );
    expect(requests).toHaveLength(choice.audio || choice.video ? 1 : 0);
    if (requests.length) {
      expect(!!requests[0].audio).toBe(choice.audio);
      expect(!!requests[0].video).toBe(choice.video);
    }
    await expect(
      page.getByRole('button', {
        name: 'Request recording exclusion',
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByLabel('OBS output is enabled', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    if (!choice.audio || choice.denied)
      await expect(
        page.getByRole('button', { name: 'Enable microphone', exact: true }),
      ).toHaveClass(/off/);
    if (!choice.video || choice.denied)
      await expect(
        page.getByRole('button', { name: 'Enable camera', exact: true }),
      ).toHaveClass(/off/);
  });
