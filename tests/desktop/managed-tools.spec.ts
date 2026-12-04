import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
test('in-app account setup downloads a private ngrok, keeps secrets out of its config and never starts a tunnel', async ({
  browserName,
}, info) => {
  expect(browserName).toBe('chromium');
  test.skip(
    process.env.STUDIO_TEST_LIVE_AGENT !== '1',
    'Explicit live official-agent download smoke test; no tunnel/account authentication is performed',
  );
  test.setTimeout(180000);
  const root = await mkdtemp(join(tmpdir(), 'studio-agent-ui-')),
    executablePath = process.env.STUDIO_DESKTOP_EXECUTABLE;
  const app = await electron.launch({
    executablePath,
    args: [`--user-data-dir=${root}`, ...(executablePath ? [] : ['.'])],
  });
  try {
    const page = await app.firstWindow();
    await expect(page.getByLabel('Display name')).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('button', { name: 'Integrations', exact: true })
      .click();
    await expect(
      page.getByText('Included with Open Studio · Ready', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Choose ngrok executable/ }),
    ).toHaveCount(0);
    const token = 'synthetic-account-token-for-ui-test';
    await page.getByLabel('ngrok account token', { exact: true }).fill(token);
    await page
      .getByRole('button', { name: 'Connect ngrok account', exact: true })
      .click();
    await expect(page.getByText(/ngrok 3\.\d+\.\d+.*Ready/)).toBeVisible({
      timeout: 125000,
    });
    await expect(
      page.getByLabel('ngrok account token', { exact: true }),
    ).toHaveValue('');
    const status = await page.evaluate(() =>
      window.studioDesktop!.toolStatus(),
    );
    expect(status.ngrokTokenConfigured).toBe(true);
    expect(status.ngrok.startsWith(resolve(root))).toBe(true);
    expect(status.managedAgent.state).toBe('ready');
    expect(status.tunnel.state).toBe('stopped');
    const config = join(root, 'tools', 'ngrok', 'ngrok.yml');
    const text = await readFile(config, 'utf8');
    expect(text).toContain('web_addr: false');
    expect(text).not.toContain(token);
    const checked = await exec(
      status.ngrok,
      ['config', 'check', '--config', config],
      {
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            ([key]) => !key.toUpperCase().startsWith('NGROK_'),
          ),
        ),
      },
    );
    expect(checked.stdout).toContain('Valid configuration');
    await page.screenshot({
      path: info.outputPath('managed-tools.png'),
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.studioDesktop!.getPreferences()))
            .host.connectionMode,
      )
      .toBe('ngrok');
    expect(
      await readFile(join(root, 'preferences.json'), 'utf8'),
    ).not.toContain(token);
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
