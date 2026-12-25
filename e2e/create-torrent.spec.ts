import { test, expect, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.addInitScript(() => {
    localStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^Add/ }).click();
  await page.getByRole('button', { name: 'Create a torrent…' }).click();
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Create a torrent' });

test('a folder is made into a torrent and shared', async ({ page }) => {
  await expect(dialog(page).getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
  await dialog(page).getByRole('button', { name: 'Choose a folder…' }).click();
  await expect(dialog(page).getByText(/12 files.*1 hidden file or link left out/)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog(page).getByText('Field recordings is ready to share.')).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'Copy magnet link' })).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Start sharing' }).click();
  await expect(dialog(page)).toHaveCount(0);

  const row = page.getByRole('option', { name: /Field recordings/ });
  await expect(row).toHaveAccessibleName(/Seeding/);
  // Nothing here may offer to delete the user's own files.
  await row.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Stop seeding' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /delete/i })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Stop seeding' }).click();
  await expect(row).toHaveCount(0);
  await page.goto('/library');
  await expect(page.getByText('Field recordings')).toHaveCount(0);
});

test('a private torrent needs a tracker and has no magnet', async ({ page }) => {
  await dialog(page).getByRole('button', { name: 'Choose a file…' }).click();
  await dialog(page).getByRole('checkbox', { name: /Private/ }).check();
  await expect(dialog(page).getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
  await dialog(page).getByRole('textbox', { name: /Trackers/ }).fill('https://t.example/announce');
  await dialog(page).getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog(page).getByRole('button', { name: 'Save .torrent…' })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'Copy magnet link' })).toHaveCount(0);
});
