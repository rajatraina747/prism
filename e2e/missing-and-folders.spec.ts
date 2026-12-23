import { test, expect, type Page } from '@playwright/test';

const row = (id: string, title: string, over: object = {}) => ({
  id,
  metadata: { title, duration: 185, thumbnail: '', source: { url: `https://example.com/${id}`, domain: 'example.com', addedAt: '2026-12-20T10:00:00Z' }, formats: [] },
  settings: { format: null, destination: '~/Downloads/Prism', filename: title, startImmediately: true },
  status: 'completed', completedAt: '2026-12-20T10:00:00Z', fileSize: 50_000_000, filePath: `/v/${title}.mkv`,
  ...over,
});
const active = (id: string, title: string, over: object) => ({
  id, kind: 'http',
  metadata: { title, duration: 0, thumbnail: '', source: { url: `https://example.com/${id}`, domain: 'example.com', addedAt: '2026-12-23T10:00:00Z' }, formats: [] },
  settings: { format: null, destination: '~/Downloads/Prism', filename: id, startImmediately: true },
  status: 'failed', progress: 0, speed: 0, eta: 0, downloadedBytes: 0, totalBytes: 0, retryAttempt: 0, ...over,
});

const seed = (page: Page, history: object[], queue: object[] = []) => page.addInitScript(([h, q]) => {
  localStorage.setItem('prism_splash_seen', '1');
  if (!localStorage.getItem('prism_history')) localStorage.setItem('prism_history', JSON.stringify(h));
  if (!localStorage.getItem('prism_queue')) localStorage.setItem('prism_queue', JSON.stringify(q));
  if (!localStorage.getItem('prism_settings')) localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
}, [history, queue]);

test('a missing file can be located, and then plays its part again', async ({ page }) => {
  await seed(page, [row('a', 'Moved', { filePath: '/gone/Moved.mkv' }), row('b', 'Here')]);
  await page.goto('/library');
  const moved = page.getByRole('option', { name: /Moved/ });
  await expect(moved.getByRole('button', { name: 'Download again' })).toBeVisible();
  await expect(moved.getByRole('button', { name: 'Show in folder' })).toHaveCount(0);
  await moved.getByRole('button', { name: 'Locate…' }).click();
  await expect(page.getByText('Found Moved')).toBeVisible();
  await expect(moved.getByRole('button', { name: 'Locate…' })).toHaveCount(0);
  await expect(moved.getByRole('button', { name: 'Show in folder' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('prism_history')!)[0].filePath)).toBe('/demo/found/Moved.mkv');
});

test('selecting in the Library moves nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 700 });
  await seed(page, Array.from({ length: 30 }, (_, i) => row(`h${i}`, `Video ${i}`)));
  await page.goto('/library');
  const cards = page.getByRole('option');
  await expect(cards.nth(4)).toBeVisible();
  const before = await cards.nth(4).boundingBox();
  await cards.nth(0).click({ position: { x: 20, y: 20 } });
  const bar = page.getByRole('toolbar', { name: 'Selected items' });
  await expect(bar).toBeInViewport({ ratio: 1 });
  expect(await cards.nth(4).boundingBox()).toEqual(before);
});

test('a folder that cannot be written to is changed from the failed row', async ({ page }) => {
  page.on('dialog', d => void d.accept('/Volumes/Other'));
  await seed(page, [], [active('x', 'No access', {
    error: { code: 'DOWNLOAD_FAILED', engineCode: 'permission', message: 'Permission denied', category: 'permission', timestamp: '2026-12-23T10:00:00Z' },
  })]);
  await page.goto('/');
  await expect(page.getByText("Prism can't save to this folder. Choose another one")).toBeVisible();
  await page.getByRole('button', { name: 'Choose another folder…' }).click();
  await expect.poll(() => page.evaluate(() => {
    const i = JSON.parse(localStorage.getItem('prism_queue')!)[0];
    return [i.status !== 'failed', i.settings.destination !== '~/Downloads/Prism'];
  })).toEqual([true, true]);
});

test('the numbers of different downloads line up', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await seed(page, [], [
    active('p', 'Video', { status: 'downloading', totalBytes: 9e8, settings: { format: { id: '1', label: '', resolution: '1080p', container: 'mp4', codec: '', fileSize: 9e8, quality: '' }, destination: '~/Downloads/Prism', filename: 'p', startImmediately: true } }),
    active('q', 'File', { kind: 'direct', status: 'downloading', totalBytes: 2e7 }),
  ]);
  await page.goto('/');
  const speeds = page.getByRole('option').getByText(/ETA/);
  await expect(speeds).toHaveCount(2);
  const [a, b] = [await speeds.nth(0).boundingBox(), await speeds.nth(1).boundingBox()];
  expect(Math.abs(a!.x - b!.x)).toBeLessThan(1);
});
