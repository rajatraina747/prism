import { test, expect, type Page } from '@playwright/test';
import { pick } from './pick';

const row = (id: string, title: string, file: string | null) => ({
  id,
  metadata: { title, duration: 185, thumbnail: '', source: { url: `https://example.com/${id}`, domain: 'example.com', addedAt: '2026-12-20T10:00:00Z' }, formats: [] },
  settings: { format: null, destination: '~/Downloads/Prism', filename: title, startImmediately: true },
  status: 'completed', completedAt: '2026-12-20T10:00:00Z', fileSize: 50_000_000,
  ...(file ? { filePath: file } : {}),
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript(h => {
    sessionStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_library_layout', 'list');
    localStorage.setItem('prism_history', JSON.stringify(h));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  }, [row('a', 'Alpha', '/v/Alpha.mkv'), row('b', 'Bravo', '/v/Bravo.mp4'), row('c', 'Disc image', '/v/disc.iso')]);
  await page.goto('/library');
});

const queued = (page: Page) => page.evaluate(() =>
  JSON.parse(localStorage.getItem('prism_queue') ?? '[]').map((i: { kind: string; settings: Record<string, unknown> }) => ({ kind: i.kind, ...i.settings })));

test('one Library file is converted, smaller and trimmed', async ({ page }) => {
  await page.getByRole('option', { name: /Alpha/ }).hover();
  await page.getByRole('option', { name: /Alpha/ }).getByRole('button', { name: 'Convert…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('of 3:05')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Picture: Same as the original (1080p)' })).toBeVisible();
  await pick(dialog, 'Picture', '720p');
  await pick(dialog, 'File size', 'Under 25 MB');
  const to = dialog.getByRole('textbox', { name: 'Keep to' });
  await dialog.getByRole('textbox', { name: 'Keep from' }).fill('1:00');
  await to.fill('0:30');
  await expect(dialog.getByRole('button', { name: 'Convert' })).toBeDisabled();
  // Half a time isn't a mistake yet, so it's said once you leave the box.
  await expect(dialog.getByRole('status')).toHaveText(/^The original is kept/);
  await to.blur();
  await expect(dialog.getByRole('status')).toHaveText('The end has to come after the start');
  await to.fill('1:30');
  await dialog.getByRole('button', { name: 'Convert' }).click();
  await expect(page.getByText('Converting Alpha')).toBeVisible();
  expect(await queued(page)).toMatchObject([
    { kind: 'convert', convertPreset: 'mp4-h264', convertMaxHeight: 720, convertMaxBytes: 25_000_000, clipStart: '1:00', clipEnd: '1:30' },
  ]);
  // It runs in Downloads, and can be stopped but not paused.
  await page.getByRole('link', { name: /Downloads/ }).first().click();
  const running = page.getByRole('option', { name: /Alpha/ });
  await expect(running).toContainText('Converting');
  await expect(running).toContainText('MP4 (H.264)');
  await expect(running.getByRole('button', { name: 'Pause' })).toHaveCount(0);
});

test('several at once, leaving out what is not audio or video', async ({ page }) => {
  await page.getByRole('option', { name: /Alpha/ }).click();
  await page.getByRole('option', { name: /Disc image/ }).click({ modifiers: ['Shift'] });
  await page.getByRole('toolbar', { name: 'Selected items' }).getByRole('button', { name: 'Convert…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('2 files, all to the same format')).toBeVisible();
  // A trim is for one file.
  await expect(dialog.getByRole('textbox', { name: 'Keep from' })).toHaveCount(0);
  await pick(dialog, 'Format', 'MP3');
  await dialog.getByRole('button', { name: 'Convert' }).click();
  expect((await queued(page)).map((q: { convertPreset?: unknown }) => q.convertPreset)).toEqual(['mp3', 'mp3']);
});

test('a file from outside the Library', async ({ page }) => {
  await page.getByRole('button', { name: 'Convert files…' }).click();
  await expect(page.getByRole('dialog').getByText('Holiday')).toBeVisible();
});

test('the dialog has no hard-coded English and fits a narrow window', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('prism_locale', 'pseudo'));
  await page.setViewportSize({ width: 640, height: 600 });
  await page.reload();
  await page.locator('main header button').nth(1).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/^[A-Za-z ,.']{4,}$/)).toHaveText(['Holiday']);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(640);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});
