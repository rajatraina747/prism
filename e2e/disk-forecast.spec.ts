import { test, expect } from '@playwright/test';

// The demo service answers "2 GB free" for folders under /full/. The items
// start tomorrow, so they stay queued.
test('Downloads warns when the queue will not fit, until something is removed', async ({ page }) => {
  await page.addInitScript(() => {
    const item = (id: string, gb: number, destination: string) => ({
      id, kind: 'direct', status: 'queued', progress: 0, speed: 0, eta: 0, downloadedBytes: 0, totalBytes: gb * 1e9, retryAttempt: 0,
      metadata: { title: id, duration: 0, thumbnail: '', formats: [], source: { url: `https://example.com/${id}.iso`, domain: 'example.com', addedAt: '2026-12-01T00:00:00Z' } },
      settings: { format: null, destination, filename: id, startImmediately: true, startAt: new Date(Date.now() + 864e5).toISOString() },
    });
    sessionStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
    localStorage.setItem('prism_queue', JSON.stringify([item('big', 5, '/full/films'), item('small', 1, '/full/music'), item('fine', 9, '/home/x')]));
  });
  await page.goto('/');
  const warning = page.getByRole('status').filter({ hasText: 'Not everything in the queue will fit' });
  await expect(warning).toContainText('/full/films and 1 other folder on the same disk need about 5.6 GB, with 1.9 GB free.');
  await expect(warning).not.toContainText('/home/x');

  await page.getByText('big', { exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Cancel/ }).click();
  await expect(warning).toHaveCount(0);
});
