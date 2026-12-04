import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('host preferences survive app restart without starting a server', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-profile-'));
  const executablePath = process.env.STUDIO_DESKTOP_EXECUTABLE;
  const args = [`--user-data-dir=${root}`, ...(executablePath ? [] : ['.'])];
  let app = await electron.launch({ args, executablePath });
  try {
    let page = await app.firstWindow();
    await page.getByLabel('Display name').fill('Remember me');
    await page.getByLabel('Session title').fill('Saved episode');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'light', exact: true }).click();
    await page
      .getByRole('button', { name: 'Voice & sound', exact: true })
      .click();
    await page
      .getByLabel('Voice preset', { exact: true })
      .selectOption('laptop');
    await page.getByRole('button', { name: 'Connection', exact: true }).click();
    await page.getByLabel('Connection method').selectOption('ngrok');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.studioDesktop!.getPreferences()).name,
        ),
      )
      .toBe('Remember me');
    await app.close();
    app = await electron.launch({ args, executablePath });
    page = await app.firstWindow();
    await expect(page.getByLabel('Display name')).toHaveValue('Remember me');
    await expect(page.getByLabel('Session title')).toHaveValue('Saved episode');
    expect(
      await page.evaluate(() => document.documentElement.dataset.theme),
    ).toBe('light');
    const prefs = await page.evaluate(() =>
      window.studioDesktop!.getPreferences(),
    );
    expect(prefs.host.connectionMode).toBe('ngrok');
    expect(prefs.voice).toMatchObject({
      preset: 'laptop',
      denoise: 'rnnoise',
      highPassHz: 110,
    });
    expect(
      (await page.evaluate(() => window.studioDesktop!.info())).serverRunning,
    ).toBe(false);
  } finally {
    await app.close();
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
  }
});
