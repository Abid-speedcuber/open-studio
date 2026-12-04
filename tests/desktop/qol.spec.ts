import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('confirms exit, notifies admission/consent, preserves reconnect identity and local listening choices', async ({
  browser,
}, testInfo) => {
  test.setTimeout(120000);
  const root = await mkdtemp(join(tmpdir(), 'studio-qol-')),
    destination = join(root, 'recordings');
  await mkdir(destination);
  const executablePath = process.env.STUDIO_DESKTOP_EXECUTABLE;
  const app = await electron.launch({
    executablePath,
    args: [
      `--user-data-dir=${join(root, 'profile')}`,
      ...(executablePath ? [] : ['.']),
    ],
  });
  const context = await browser.newContext();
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
      await window.studioDesktop!.savePreferences(prefs);
    });
    await host.reload();
    await host
      .getByRole('button', { name: 'Create studio', exact: true })
      .click();
    await host.getByRole('button', { name: 'Invite', exact: true }).click();
    const invite = await host
      .getByLabel('Guest invitation', { exact: true })
      .inputValue();
    const guest = await context.newPage();
    await guest.addInitScript(() => {
      const Original = window.WebSocket;
      const state = { sockets: [] as WebSocket[], identities: [] as string[] };
      (window as unknown as { testConnections: typeof state }).testConnections =
        state;
      window.WebSocket = class extends Original {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          state.sockets.push(this);
          this.addEventListener('message', (event) => {
            try {
              const message = JSON.parse(String(event.data));
              if (message.type === 'welcome')
                state.identities.push(message.self);
            } catch {
              /* Binary media is separate. */
            }
          });
        }
      };
    });
    await guest.goto(invite);
    await guest.getByLabel('Display name').fill('Returning guest');
    await guest
      .getByRole('button', { name: 'Join studio', exact: true })
      .click();
    await expect(
      host.getByText('1 waiting to join', { exact: true }),
    ).toBeVisible();
    await host
      .getByRole('button', { name: 'Request recording consent', exact: true })
      .click();
    await expect(
      guest.getByRole('dialog', { name: 'Recording consent' }),
    ).toBeVisible();
    await guest
      .getByRole('button', { name: 'Accept recording & continue' })
      .click();
    await host.getByRole('button', { name: 'Admit', exact: true }).click();
    await expect(guest.getByText('In studio', { exact: true })).toBeVisible();
    await host.getByRole('button', { name: 'Lock room', exact: true }).click();
    await host.getByLabel('Returning guest options').click();
    const volume = host.getByLabel('Returning guest volume');
    await volume.focus();
    await volume.press('End');
    await expect(volume).toHaveValue('2');
    await host.getByRole('button', { name: 'Deafen', exact: true }).click();
    await expect(
      host.getByRole('button', { name: 'Undeafen', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await host.getByRole('button', { name: 'Undeafen', exact: true }).click();
    await expect(volume).toHaveValue('2');
    await guest.evaluate(() => {
      const state = (
        window as unknown as { testConnections: { sockets: WebSocket[] } }
      ).testConnections;
      state.sockets
        .find(
          (ws) =>
            ws.url.endsWith('/socket') && ws.readyState === WebSocket.OPEN,
        )!
        .close(4000, 'Synthetic transient interruption');
    });
    await expect
      .poll(() =>
        guest.evaluate(
          () =>
            (window as unknown as { testConnections: { identities: string[] } })
              .testConnections.identities.length,
        ),
      )
      .toBe(2);
    const identities = await guest.evaluate(
      () =>
        (window as unknown as { testConnections: { identities: string[] } })
          .testConnections.identities,
    );
    expect(identities[1]).toBe(identities[0]);
    await expect(guest.getByText('In studio', { exact: true })).toBeVisible();
    await expect(
      guest.getByLabel('Allow the host to record my call audio and video'),
    ).toBeChecked();
    await expect(
      host.getByRole('button', { name: 'Admit', exact: true }),
    ).toHaveCount(0);
    await expect(volume).toHaveValue('2');
    await guest
      .getByRole('button', { name: 'Leave studio', exact: true })
      .click();
    await guest
      .getByRole('button', { name: 'Stay in studio', exact: true })
      .click();
    await expect(guest.getByText('In studio', { exact: true })).toBeVisible();
    await host
      .getByRole('button', { name: 'Unlock room', exact: true })
      .click();
    await host.getByLabel('Auto-admit guests', { exact: true }).check();
    const late = await context.newPage();
    await late.goto(invite);
    await late.getByLabel('Display name').fill('Auto guest');
    await late
      .getByRole('button', { name: 'Join studio', exact: true })
      .click();
    await expect(late.getByText('In studio', { exact: true })).toBeVisible();
    await expect(
      host.getByRole('button', { name: 'Admit', exact: true }),
    ).toHaveCount(0);
    await host.screenshot({
      path: testInfo.outputPath('studio-qol.png'),
      fullPage: true,
    });
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].close(),
    );
    await expect(
      host.getByRole('dialog', { name: 'End studio for everyone?' }),
    ).toBeVisible();
    await host
      .getByRole('button', { name: 'Stay in studio', exact: true })
      .click();
    await expect(late.getByText('In studio', { exact: true })).toBeVisible();
    await host
      .getByRole('button', { name: 'Leave studio', exact: true })
      .click();
    await host.getByRole('button', { name: 'End studio', exact: true }).click();
    await expect(
      host.getByRole('heading', { name: 'Studio setup' }),
    ).toBeVisible();
    expect(
      (await host.evaluate(() => window.studioDesktop!.info())).serverRunning,
    ).toBe(false);
    expect(
      (await host.evaluate(() => window.studioDesktop!.getPreferences()))
        .autoAdmit,
    ).toBe(true);
  } finally {
    await context.close();
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});
