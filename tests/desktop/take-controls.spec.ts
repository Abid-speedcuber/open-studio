import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('host-owned take survives guest devices, exclusion decisions and leave; mobile audio popup dismisses normally', async ({
  browser,
}) => {
  test.setTimeout(150000);
  const root = await mkdtemp(join(tmpdir(), 'studio-take-controls-')),
    destination = join(root, 'takes');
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
    permissions: ['camera', 'microphone'],
    viewport: { width: 390, height: 844 },
  });
  try {
    const host = await app.firstWindow();
    await expect(
      host.getByRole('heading', { name: 'Studio setup' }),
    ).toBeVisible();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [path],
      });
    }, destination);
    await host
      .getByRole('button', { name: 'Choose recording folder', exact: true })
      .click();
    await host.evaluate(async () => {
      const prefs = await window.studioDesktop!.getPreferences();
      prefs.name = 'Host';
      prefs.host.port = 0;
      prefs.autoAdmit = true;
      prefs.notificationVolume = 0;
      await window.studioDesktop!.savePreferences(prefs);
    });
    await host.reload();
    await host
      .getByRole('button', { name: 'Enable microphone & camera', exact: true })
      .click();
    await expect(
      host.getByRole('button', { name: 'Configure devices', exact: true }),
    ).toBeVisible();
    await host
      .getByRole('button', { name: 'Create studio', exact: true })
      .click();
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    const chip = host.locator('header .recording-chip');
    await expect(chip).toContainText('RECORDING');
    const take = (await readdir(destination))[0];
    await host.getByRole('button', { name: 'Invite', exact: true }).click();
    const invite = await host
      .getByLabel('Guest invitation', { exact: true })
      .inputValue();
    const guest = await context.newPage();
    await guest.goto(invite);
    guest.on('pageerror', (error) =>
      console.log('Guest page error:', error.message),
    );
    await guest.getByLabel('Display name', { exact: true }).fill('Guest');
    await guest
      .getByRole('button', { name: 'Join studio', exact: true })
      .click();
    await guest
      .getByRole('button', { name: 'Accept recording & continue', exact: true })
      .click();
    await expect(guest.getByText('In studio', { exact: true })).toBeVisible();
    await guest
      .getByRole('button', { name: 'Enable microphone', exact: true })
      .click();
    await guest
      .getByRole('dialog', { name: 'Change capture devices?' })
      .getByRole('button', { name: 'Change capture', exact: true })
      .click();
    await expect(
      guest.getByRole('button', { name: 'Mute microphone', exact: true }),
    ).toBeVisible();
    await guest.waitForTimeout(1500);
    await guest
      .getByRole('button', { name: 'Enable camera', exact: true })
      .click();
    await guest
      .getByRole('dialog', { name: 'Change capture devices?' })
      .getByRole('button', { name: 'Change capture', exact: true })
      .click();
    await expect(
      guest.getByRole('button', { name: 'Turn camera off', exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await expect(chip).toContainText('RECORDING');
    await host
      .getByRole('button', { name: 'Device settings', exact: true })
      .click();
    const microphone = host.getByLabel('Microphone', { exact: true });
    const device = await microphone
      .locator('option')
      .evaluateAll((options) =>
        options
          .map((option) => (option as HTMLOptionElement).value)
          .find(Boolean),
      );
    if (!device) throw new Error('No fake microphone enumerated');
    await microphone.selectOption(device);
    await host
      .getByRole('dialog', { name: 'Change capture devices?' })
      .getByRole('button', { name: 'Change capture', exact: true })
      .click();
    await host
      .getByRole('button', { name: 'Close settings', exact: true })
      .click();
    await expect(chip).toContainText('RECORDING');
    // Standard popup dismissal on a phone viewport: outside tap and Escape.
    await guest.getByLabel('Host options', { exact: true }).click();
    const panel = guest.getByRole('group', {
      name: 'Host audio options',
      exact: true,
    });
    await expect(panel).toBeVisible();
    await guest.getByRole('heading', { name: 'Studio', exact: true }).click();
    await expect(panel).not.toBeVisible();
    await guest.getByLabel('Host options', { exact: true }).click();
    await guest.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();
    // A request changes no recording state until host approval.
    await guest
      .getByRole('button', { name: 'Request recording exclusion', exact: true })
      .click();
    await expect(
      guest.getByRole('button', { name: 'Exclusion requested', exact: true }),
    ).toBeVisible();
    await expect(chip).toContainText('RECORDING');
    await host
      .getByRole('button', {
        name: 'Decline recording exclusion for Guest',
        exact: true,
      })
      .click();
    await guest
      .getByRole('button', { name: 'Request recording exclusion', exact: true })
      .click();
    await host
      .getByRole('button', {
        name: 'Approve recording exclusion for Guest',
        exact: true,
      })
      .click();
    await expect(
      guest.getByText('Excluded from this recording by the host.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(chip).toContainText('RECORDING');
    await host
      .getByRole('button', { name: 'Require recording', exact: true })
      .click();
    await guest
      .getByRole('button', { name: 'Accept recording & continue', exact: true })
      .click();
    await expect(
      guest
        .locator('.stage .compile-strip')
        .filter({ hasText: 'Recording locally · uploading to host' }),
    )
      .toBeVisible({ timeout: 15000 })
      .catch(async (error) => {
        console.log(
          'Guest after renewed consent:',
          await guest.locator('body').innerText(),
        );
        throw error;
      });
    await guest.waitForTimeout(2000);
    await guest
      .getByRole('button', { name: 'Leave studio', exact: true })
      .click();
    await guest.getByRole('button', { name: 'Leave now', exact: true }).click();
    await expect(chip).toContainText('RECORDING');
    await host.waitForTimeout(1200);
    expect(await readdir(destination)).toEqual([take]);
    await host
      .getByRole('button', { name: 'Stop recording', exact: true })
      .click();
    await expect(host.getByText('Take saved', { exact: true })).toBeVisible({
      timeout: 70000,
    });
    const manifest = JSON.parse(
      await readFile(join(destination, take, 'session.json'), 'utf8'),
    );
    expect(manifest.state).toBe('saved');
    expect(manifest.participants).toHaveLength(2);
    const entries = (
      await readFile(join(destination, take, 'segments.jsonl'), 'utf8')
    )
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const guestId = manifest.participants.find(
      (person: { name: string }) => person.name === 'Guest',
    ).id;
    const audio = entries.filter(
      (entry) => entry.participantId === guestId && entry.kind === 'audio',
    );
    expect(
      new Set(audio.map((entry) => entry.epoch)).size,
    ).toBeGreaterThanOrEqual(2);
    const result = await host.evaluate(
      (id) => window.studioDesktop!.compile(id),
      take,
    );
    expect(result.state).toBe('completed');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await context.close();
    await rm(root, { recursive: true, force: true });
  }
});
