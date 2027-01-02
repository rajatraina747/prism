import { test, expect, type Page } from '@playwright/test';

const finished = (n: number) => ({
  id: `done-${n}`,
  metadata: { title: `Finished ${n}`, duration: 60, source: { url: `https://example.com/${n}`, domain: 'example.com', addedAt: '2026-11-01T10:00:00Z' }, formats: [] },
  settings: { format: { id: 'x', label: '1080p', resolution: '1080p', container: 'mp4', codec: 'h264', fileSize: 1_000_000_000, quality: 'high' }, destination: '~/Downloads/Prism', filename: `f${n}`, retryCount: 3, startImmediately: false },
  status: 'completed',
  completedAt: '2026-11-01T11:00:00Z',
  fileSize: 1_000_000_000,
});

const paused = (n: number) => ({
  ...finished(n),
  id: `active-${n}`,
  metadata: { ...finished(n).metadata, title: `Active ${n}` },
  status: 'paused',
  completedAt: undefined,
  fileSize: undefined,
  totalBytes: 1_000_000_000,
  progress: 10,
  downloadedBytes: 100_000_000,
  speed: 0,
  eta: 0,
  retryAttempt: 0,
});

async function seed(page: Page, queueLength: number, over: object = {}, queue?: object[]) {
  await page.addInitScript(({ history, queue }) => {
    sessionStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_history', JSON.stringify(history));
    localStorage.setItem('prism_queue', JSON.stringify(queue));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  }, {
    history: [1, 2, 3, 4].map(n => ({ ...finished(n), ...over })),
    queue: queue ?? Array.from({ length: queueLength }, (_, i) => paused(i + 1)),
  });
  await page.goto('/');
}

test.describe('Downloads home', () => {
  test('an idle page shows recent downloads', async ({ page }) => {
    await seed(page, 0);
    await expect(page.getByText('Recent downloads')).toBeVisible();
    await expect(page.getByText('Finished 3')).toBeVisible();
    await expect(page.getByText('Finished 4')).toBeHidden();
    await expect(page.getByText('Nothing downloading')).toBeHidden();
  });

  test('a recent torrent of several files offers its folder, not Play', async ({ page }) => {
    await seed(page, 0, { filePath: '/v/Pack', outputFolder: '/v/Pack', files: [{ name: 'a.mkv', size: 1 }, { name: 'b.mkv', size: 1 }] });
    await expect(page.getByRole('button', { name: 'Show Finished 1 in folder' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Play Finished/ })).toHaveCount(0);
  });

  test('recent downloads give way once the queue is long', async ({ page }) => {
    await seed(page, 4);
    await expect(page.getByText('Active 4')).toBeVisible();
    await expect(page.getByText('Recent downloads')).toBeHidden();
  });

  test('a recent download that was moved away says so, and offers nothing that needs it', async ({ page }) => {
    await seed(page, 0, { filePath: '/gone/film.mp4' });
    await expect(page.getByText('Missing')).toHaveCount(3);
    await expect(page.getByRole('button', { name: /^(Open|Play|Show) Finished/ })).toHaveCount(0);
  });

  test('a download is seen to finish before it moves to Recent downloads', async ({ page }) => {
    await seed(page, 0, {}, [{ ...paused(1), kind: 'direct', status: 'downloading', totalBytes: 40_000_000, downloadedBytes: 39_000_000, progress: 97.5 }]);
    const row = page.getByRole('option', { name: /Active 1/ });
    await expect(row).toContainText('Done', { timeout: 15000 });
    await expect(row).toContainText('100%');
    // What it could do before is over; nothing takes its place under the pointer.
    await expect(row.getByRole('button')).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Recent downloads' }).getByText('Active 1')).toBeVisible();
  });

  test('a first run still explains the empty page', async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('prism_splash_seen', '1'));
    await page.goto('/');
    await expect(page.getByText('Nothing downloading')).toBeVisible();
    await expect(page.getByText('Recent downloads')).toBeHidden();
  });
});
