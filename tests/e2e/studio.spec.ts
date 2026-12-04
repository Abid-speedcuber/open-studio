import { test, expect, type Browser, type Page } from '@playwright/test';
async function createHost(page: Page) {
  await page.goto('/');
  await page.getByLabel('Display name').fill('Host');
  await page
    .getByRole('button', { name: 'Enable microphone & camera' })
    .click();
  await expect(
    page.locator('.tile-label').getByText('Devices ready'),
  ).toBeVisible({ timeout: 20000 });
  await page
    .getByRole('button', { name: 'Create studio', exact: true })
    .click();
  await expect(
    page.locator('.sidebar').getByText('Host · You', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  return await page
    .getByLabel('Guest invitation', { exact: true })
    .inputValue();
}
async function joinGuest(browser: Browser, url: string, name: string) {
  const context = await browser.newContext({
    permissions: ['microphone', 'camera'],
  });
  const page = await context.newPage();
  await page.goto(url);
  await page.getByLabel('Display name').fill(name);
  await page
    .getByRole('button', { name: 'Enable microphone & camera' })
    .click();
  await expect(
    page.locator('.tile-label').getByText('Devices ready'),
  ).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Join studio', exact: true }).click();
  await expect(
    page.getByText('Waiting for host admission', { exact: true }),
  ).toBeVisible();
  return { context, page };
}
async function assertMedia(page: Page, remoteName: string) {
  const tile = page.locator('.tile').filter({ hasText: remoteName });
  await expect(tile.getByText('connected', { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      tile.locator('video').evaluate((video: HTMLVideoElement) => ({
        hasVideo: video.videoWidth > 0,
        ready: video.readyState,
        tracks:
          (video.srcObject as MediaStream | null)?.getAudioTracks().length || 0,
      })),
    )
    .toMatchObject({ hasVideo: true, tracks: 1 });
  await expect(tile.locator('small')).toContainText(
    /[1-9][0-9]* audio packets received/,
  );
}
test('two browsers exchange actual audio/video after explicit host admission', async ({
  page,
  browser,
}, testInfo) => {
  const invite = await createHost(page);
  const guest = await joinGuest(browser, invite, 'Guest');
  await expect(guest.page.locator('.tile')).toHaveCount(1);
  await page.getByRole('button', { name: 'Admit', exact: true }).click();
  await assertMedia(page, 'Guest');
  await assertMedia(guest.page, 'Host');
  await page.screenshot({
    path: testInfo.outputPath('two-person-studio.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const targetId = await page
    .getByLabel('Microphone', { exact: true })
    .locator('option')
    .filter({ hasText: 'Fake Audio Input 1' })
    .getAttribute('value');
  await page
    .getByLabel('Microphone', { exact: true })
    .selectOption({ label: 'Fake Audio Input 1' });
  await page
    .getByRole('button', { name: 'Voice & sound', exact: true })
    .click();
  await expect(page.getByText(/Fake Audio Input 1 ·/)).toBeVisible();
  expect(targetId).toBeTruthy();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await assertMedia(guest.page, 'Host');
  await page
    .getByRole('button', { name: 'Mute microphone', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Unmute microphone' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() =>
      page
        .locator('.tile video')
        .first()
        .evaluate(
          (v: HTMLVideoElement) =>
            (v.srcObject as MediaStream).getAudioTracks()[0].enabled,
        ),
    )
    .toBe(false);
  await guest.page.getByRole('button', { name: 'Leave studio' }).click();
  await guest.page
    .getByRole('button', { name: 'Leave now', exact: true })
    .click();
  await expect(page.locator('.tile')).toHaveCount(1);
  await guest.context.close();
});
test('four-person mesh exchanges video on all twelve directed edges', async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const invite = await createHost(page);
  const guests = [];
  for (let i = 1; i <= 3; i++) {
    const guest = await joinGuest(browser, invite, `Guest ${i}`);
    guests.push(guest);
    await page.getByRole('button', { name: 'Admit', exact: true }).click();
  }
  await expect(page.locator('.tile')).toHaveCount(4);
  for (const p of [page, ...guests.map((g) => g.page)]) {
    await expect
      .poll(() =>
        p
          .locator('.tile video')
          .evaluateAll(
            (videos) =>
              videos.filter((v) => (v as HTMLVideoElement).videoWidth > 0)
                .length,
          ),
      )
      .toBe(4);
    await expect(
      p.locator('.tile-label').getByText('connected', { exact: true }),
    ).toHaveCount(3);
  }
  for (const g of guests) await g.context.close();
});
test('room capabilities and host-only controls are enforced by the coordinator', async ({
  page,
}) => {
  const invite = await createHost(page);
  const params = new URL(invite).hash.slice(1);
  const room = new URLSearchParams(params).get('room');
  const denied = await page.evaluate(async (room) => {
    return await new Promise<string>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:8787/rooms/${room}/socket`);
      ws.onopen = () =>
        ws.send(
          JSON.stringify({
            v: 1,
            type: 'auth',
            token: '0'.repeat(64),
            name: 'Intruder',
          }),
        );
      ws.onclose = (e) => resolve(e.reason);
    });
  }, room);
  expect(denied).toContain('invalid');
  const forbidden = await page.evaluate(async (invite) => {
    const p = new URLSearchParams(new URL(invite).hash.slice(1));
    return await new Promise<string>((resolve) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:8787/rooms/${p.get('room')}/socket`,
      );
      ws.onopen = () =>
        ws.send(
          JSON.stringify({
            v: 1,
            type: 'auth',
            token: p.get('invite'),
            name: 'Guest',
          }),
        );
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.type === 'welcome')
          ws.send(JSON.stringify({ v: 1, type: 'lock', locked: true }));
        if (m.type === 'error') resolve(m.message);
      };
    });
  }, invite);
  expect(forbidden).toBe('Host permission required');
});

test('room locking rejects additional invitations on the server', async ({
  page,
}) => {
  const invite = await createHost(page);
  await page.getByRole('button', { name: 'Lock room', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Unlock room', exact: true }),
  ).toBeVisible();
  const result = await page.evaluate(async (invite) => {
    const p = new URLSearchParams(new URL(invite).hash.slice(1));
    return await new Promise<string>((resolve) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:8787/rooms/${p.get('room')}/socket`,
      );
      ws.onopen = () =>
        ws.send(
          JSON.stringify({
            v: 1,
            type: 'auth',
            token: p.get('invite'),
            name: 'Late guest',
          }),
        );
      ws.onclose = (e) => resolve(e.reason);
    });
  }, invite);
  expect(result).toContain('locked');
});
test('guest preflight fits a narrow mobile viewport', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'Create studio', exact: true }),
  ).toBeDisabled();
  await expect(page.getByLabel('Display name')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('mobile-preflight.png'),
    fullPage: true,
  });
});
