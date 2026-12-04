import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('first setup remains usable in a local studio and while Windows opens the token browser', async () => {
  test.setTimeout(60000);
  const root = await mkdtemp(join(tmpdir(), 'studio-ngrok-controls-')),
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
  try {
    const page = await app.firstWindow();
    await expect(
      page.getByRole('heading', { name: 'Studio setup' }),
    ).toBeVisible();
    await app.evaluate(({ dialog, shell }, destination) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [destination],
      });
      shell.openExternal = () => new Promise<void>(() => {});
    }, destination);
    await page.getByRole('button', { name: 'Choose recording folder' }).click();
    await page.evaluate(async () => {
      const prefs = await window.studioDesktop!.getPreferences();
      prefs.host.port = 0;
      await window.studioDesktop!.savePreferences(prefs);
    });
    await page.reload();
    await page
      .getByRole('button', { name: 'Create studio', exact: true })
      .click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('button', { name: 'Integrations', exact: true })
      .click();
    const setup = page.getByRole('button', {
      name: 'Set up ngrok',
      exact: true,
    });
    await expect(setup).toBeEnabled();
    await page
      .getByRole('button', { name: 'Get your account token', exact: true })
      .click();
    await expect(setup).toBeEnabled();
    await expect(
      page.getByLabel('ngrok account token', { exact: true }),
    ).toBeEnabled();
    await page
      .getByText('Install from a downloaded executable', { exact: true })
      .click();
    const imported = page.getByRole('button', {
      name: 'Import ngrok executable',
      exact: true,
    });
    await expect(imported).toBeEnabled();
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    });
    await imported.click();
    await expect(imported).toBeEnabled();
    await expect(setup).toBeEnabled();
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});
