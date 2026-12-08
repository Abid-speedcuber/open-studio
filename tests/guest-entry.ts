import { expect, type Page } from '@playwright/test';
/** Exercise the public join screen, then optionally change the generated name. */
export async function joinStudioGuest(
  page: Page,
  name?: string,
  choice = 'Join studio',
) {
  await page.getByRole('button', { name: choice, exact: true }).click();
  await expect(page.locator('.status-pill')).toHaveText(
    /In studio|Waiting for host admission/,
  );
  if (!name) return;
  await page.getByRole('button', { name: 'Participants', exact: true }).click();
  const input = page.getByLabel('Display name', { exact: true });
  await input.fill(name);
  await input.blur();
  await page
    .getByRole('button', { name: 'Close participants', exact: true })
    .click();
}
