import { test, expect } from '@playwright/test';

const item = (id: string, title: string, status: string) => ({
  id, kind: 'direct',
  metadata: { title, duration: 0, thumbnail: '', source: { url: `https://example.com/${id}.zip`, domain: 'example.com', addedAt: '2026-12-23T10:00:00Z' }, formats: [] },
  settings: { format: null, destination: '~/Downloads/Prism', filename: id, startImmediately: true },
  status, progress: 0, speed: 0, eta: 0, downloadedBytes: 0, totalBytes: 1_000_000, retryAttempt: 0,
  ...(status === 'failed' ? { error: { code: 'DOWNLOAD_FAILED', message: 'boom', category: 'network', timestamp: '2026-12-23T10:00:00Z' } } : {}),
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript((q) => {
    localStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_queue', JSON.stringify(q));
    localStorage.setItem('prism_settings', JSON.stringify({
      setupCardDismissed: true, clipboardWatchEnabled: false,
      labels: [{ id: 'work', name: 'Work' }, { id: 'later', name: 'Later' }],
    }));
  }, [item('a', 'Alpha archive', 'paused'), item('b', 'Bravo archive', 'paused'), item('c', 'Charlie archive', 'failed')]);
  await page.goto('/');
});

async function selectAll(page: import('@playwright/test').Page) {
  await page.locator('[aria-label^="Alpha archive"]').first().click();
  await page.locator('[aria-label^="Charlie archive"]').first().click({ modifiers: ['Shift'] });
  await expect(page.getByText('3 selected')).toBeVisible();
}

test('bulk edit sets a speed limit and a label on every selected download', async ({ page }) => {
  await selectAll(page);
  await page.getByRole('button', { name: 'Edit…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Edit 3 downloads' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();

  await dialog.getByRole('combobox', { name: 'Speed limit' }).selectOption({ label: 'Limit to…' });
  await dialog.getByRole('spinbutton', { name: 'Speed limit in MB/s' }).fill('2');
  await dialog.getByRole('button', { name: 'Work: leave as is' }).click();
  // Start time reaches none of these: all paused or failed.
  await dialog.getByRole('combobox', { name: 'Start after' }).selectOption({ label: 'No start time' });
  await expect(dialog.getByText(/Applies to 0 of 3/)).toBeVisible();

  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Changed 3 downloads')).toBeVisible();

  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('prism_queue') ?? '[]')
    .map((i: { settings: { speedLimit?: number; labelIds?: string[] } }) => [i.settings.speedLimit, i.settings.labelIds]))).toEqual([
    [2097152, ['work']], [2097152, ['work']], [2097152, ['work']],
  ]);
});

test('Retry restarts only the failed ones in the selection', async ({ page }) => {
  await selectAll(page);
  // The failed row has a Retry of its own; the selection bar's comes first.
  await page.getByRole('button', { name: 'Retry', exact: true }).first().click();
  await expect(page.getByText('Retrying 1 download')).toBeVisible();
  await expect(page.locator('[aria-label^="Charlie archive"]').first()).not.toHaveAttribute('aria-label', /Failed/);
  await expect(page.locator('[aria-label^="Alpha archive"]').first()).toHaveAttribute('aria-label', /Paused/);
});

test('the detail panel changes one download’s speed limit', async ({ page }) => {
  await page.locator('[aria-label^="Alpha archive"]').first().dblclick();
  const box = page.getByRole('textbox', { name: 'Speed limit in MB/s' });
  await box.fill('1.5');
  await box.press('Enter');
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('prism_queue') ?? '[]')[0].settings.speedLimit)).toBe(1572864);
});
