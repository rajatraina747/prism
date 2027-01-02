import { test, expect, type Page } from '@playwright/test';
import { pick } from './pick';

const PODCASTS = { id: 'pod', name: 'Podcasts', audioOnly: true, quality: '1080p', audioQuality: 'm4a', options: { hold: true, speedLimitMBps: 2 } };
const SMALL = { id: 'small', name: 'Small video', audioOnly: false, quality: '480p', options: {} };

async function start(page: Page, presets: unknown[] = []) {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript((presets) => {
    sessionStorage.setItem('prism_splash_seen', '1');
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
  await expect(dialog.getByRole('button', { name: /^Preset:/ })).toHaveCount(0);
  await dialog.getByRole('radio', { name: 'Audio only' }).check();
  await pick(dialog, 'Audio quality', 'MP3 · 192 kbps');
  await dialog.getByRole('button', { name: 'Save as preset…' }).click();
  await dialog.getByRole('textbox', { name: 'Preset name' }).fill('Lectures');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  // The box for its name goes, and the keyboard carries on from the menu.
  await expect(dialog.getByRole('button', { name: 'Preset: Lectures' })).toBeFocused();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('prism_settings') ?? '{}').presets?.length)).toBe(1);

  await page.reload();
  dialog = await openBatch(page);
  await pick(dialog, 'Preset', 'Lectures');
  await expect(dialog.getByRole('button', { name: 'Audio quality: MP3 · 192 kbps' })).toBeVisible();
});

test('a preset’s choices reach every download in the batch', async ({ page }) => {
  await start(page, [PODCASTS]);
  const dialog = await openBatch(page);
  await pick(dialog, 'Preset', 'Podcasts');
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
  await pick(dialog, 'Preset', 'Small video');
  await expect(dialog.getByRole('button', { name: 'Preset: Small video' })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /^480p/ })).toBeChecked();
  await pick(dialog, 'Preset', 'Podcasts');
  await expect(dialog.getByRole('button', { name: 'Preset: Podcasts' })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'By hand' })).toBeChecked();
  // It's behind "More options", which opens rather than have it set unseen.
  await expect(dialog.getByRole('spinbutton', { name: 'Speed limit in MB/s' })).toHaveValue('2');
  if (process.env.SHOTS) await page.waitForTimeout(800);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/details.png` });
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await box.fill('https://youtube.com/watch?v=two');
  await page.getByRole('button', { name: 'Fetch' }).click();
  await expect(dialog.getByRole('radio', { name: 'Right away' })).toBeChecked();
});

test('Settings renames and removes presets', async ({ page }) => {
  await start(page, [PODCASTS, SMALL]);
  await page.goto('/settings');
  await page.getByRole('textbox', { name: 'Search settings' }).fill('presets');
  const name = page.getByRole('textbox', { name: 'Preset 1 name' });
  await expect(page.getByText('M4A (AAC) · best · Start by hand · 2 MB/s')).toBeVisible();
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
