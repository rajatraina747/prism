import { test, expect, type Page } from '@playwright/test';

const PODCASTS = { id: 'pod', name: 'Podcasts', audioOnly: true, quality: '1080p', audioQuality: 'm4a', options: { hold: true, speedLimitMBps: 2 } };
const SMALL = { id: 'small', name: 'Small video', audioOnly: false, quality: '480p', options: {} };

async function start(page: Page, presets: unknown[] = []) {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript((presets) => {
    localStorage.setItem('prism_splash_seen', '1');
    // Once: a reload must read back what the app saved.
    if (!localStorage.getItem('prism_settings')) {
      localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false, presets }));
    }
  }, presets);
}

async function openBatch(page: Page) {
  await page.goto('/library');
  await page.getByRole('button', { name: /^Add/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add downloads' });
  await dialog.getByRole('textbox', { name: 'Links to add' }).fill('https://youtube.com/watch?v=one\nhttps://youtube.com/watch?v=two');
  return dialog;
}

test('save a batch’s choices as a preset, and find it after a reload', async ({ page }) => {
  await start(page);
  let dialog = await openBatch(page);
  await expect(dialog.getByLabel('Preset', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Audio only' }).click();
  await dialog.getByLabel('Audio quality').selectOption('mp3-192');
  await dialog.getByRole('button', { name: 'Save as preset' }).click();
  await dialog.getByRole('textbox', { name: 'Preset name' }).fill('Lectures');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByLabel('Preset', { exact: true }).locator('option:checked')).toHaveText('Lectures');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('prism_settings') ?? '{}').presets?.length)).toBe(1);

  await page.reload();
  dialog = await openBatch(page);
  await dialog.getByLabel('Preset', { exact: true }).selectOption({ label: 'Lectures' });
  await expect(dialog.getByLabel('Audio quality')).toHaveValue('mp3-192');
});

test('a preset’s choices reach every download in the batch', async ({ page }) => {
  await start(page, [PODCASTS]);
  const dialog = await openBatch(page);
  await dialog.getByLabel('Preset', { exact: true }).selectOption('pod');
  await dialog.getByRole('button', { name: 'Add 2' }).click();
  await expect(page.getByText(/2 added/)).toBeVisible({ timeout: 15000 });
  const items = await page.evaluate(() => JSON.parse(localStorage.getItem('prism_queue') ?? '[]'));
  expect(items).toHaveLength(2);
  for (const item of items) {
    expect(item.status).toBe('ready');
    expect(item.settings).toMatchObject({ audioOnly: true, audioQuality: 'm4a', speedLimit: 2097152 });
  }
});

test('a single video takes a preset, and its hold doesn’t stay for the next one', async ({ page }) => {
  await start(page, [PODCASTS, SMALL]);
  await page.goto('/');
  const box = page.getByPlaceholder(/Paste a video URL/);
  await box.fill('https://youtube.com/watch?v=one');
  await page.getByRole('button', { name: 'Fetch' }).click();
  const dialog = page.getByRole('dialog');
  const menu = dialog.getByLabel('Preset', { exact: true });
  await menu.selectOption('small');
  await expect(menu).toHaveValue('small');
  await menu.selectOption('pod');
  await expect(menu).toHaveValue('pod');
  await expect(dialog.getByRole('checkbox', { name: /Start/ })).not.toBeChecked();
  await expect(dialog.getByRole('spinbutton', { name: 'Speed limit in MB/s' })).toHaveValue('2');
  if (process.env.SHOTS) await page.waitForTimeout(800);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/details.png` });
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await box.fill('https://youtube.com/watch?v=two');
  await page.getByRole('button', { name: 'Fetch' }).click();
  await expect(dialog.getByRole('checkbox', { name: /Start/ })).toBeChecked();
});

test('Settings renames and removes presets', async ({ page }) => {
  await start(page, [PODCASTS, SMALL]);
  await page.goto('/settings');
  const search = page.getByRole('textbox', { name: /search/i }).or(page.getByRole('searchbox'));
  await search.first().fill('presets');
  const name = page.getByRole('textbox', { name: 'Preset 1 name' });
  await expect(page.getByText('M4A (AAC) · best · Hold · 2 MB/s')).toBeVisible();
  if (process.env.SHOTS) await page.waitForTimeout(800);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/settings.png` });
  // A name in use is refused, and the box goes back to what's stored.
  await name.fill('small VIDEO');
  await name.press('Enter');
  await expect(page.getByText(/already a preset called/)).toBeVisible();
  await expect(name).toHaveValue('Podcasts');
  await name.fill('Shows');
  await name.press('Enter');
  await page.getByRole('button', { name: 'Remove preset Small video' }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('prism_settings') ?? '{}').presets
    .map((p: { name: string }) => p.name))).toEqual(['Shows']);
});
