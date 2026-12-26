import { test, expect, type Locator, type Page } from '@playwright/test';

function seed(page: Page, view: 'grid' | 'list' = 'list') {
  return page.addInitScript((libraryView) => {
    const item = (i: number, extra: object = {}) => ({
      id: `h${i}`,
      metadata: {
        title: i === 4 ? 'Short' : `A finished video with a fairly long name that needs two lines, number ${i}`, duration: 60, thumbnail: '', formats: [],
        source: { url: `https://example.com/v/${i}`, domain: 'example.com', addedAt: '2026-09-01T00:00:00Z' },
      },
      settings: { format: null, destination: '~/Downloads/Prism', filename: `v${i}`, retryCount: 3, startImmediately: true },
      status: 'completed', filePath: `/x/v${i}.mp4`, fileSize: 1024 * 1024,
      completedAt: new Date(Date.UTC(2026, 8, 1, 0, i)).toISOString(),
      ...extra,
    });
    localStorage.setItem('prism_history', JSON.stringify([
      ...Array.from({ length: 6 }, (_, i) => item(i)),
      item(9, { status: 'failed', error: { code: 'network', message: 'No answer' } }),
    ]));
    localStorage.setItem('prism_settings', JSON.stringify({ libraryView }));
    localStorage.setItem('prism_splash_seen', '1');
  }, view);
}

for (const width of [800, 1200]) {
  test(`Library cells keep their actions inside and line up at ${width}px`, async ({ page }) => {
    await seed(page, 'grid');
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/library');
    const cells = page.getByRole('option');
    await expect(cells.first().getByRole('button', { name: 'Open in default player' })).toHaveText('Open');
    const fit = (cell: Locator) => cell.evaluate(el => {
      const box = el.getBoundingClientRect();
      const buttons = [...el.querySelectorAll('button')].map(b => b.getBoundingClientRect());
      return {
        inside: Math.max(...buttons.map(b => b.right)) <= box.right && Math.max(...buttons.map(b => b.bottom)) <= box.bottom,
        clear: Math.min(...buttons.map(b => b.top)) > el.querySelector('p')!.getBoundingClientRect().bottom,
        top: Math.min(...buttons.map(b => b.top)),
      };
    });
    // One's title takes two lines and the other's one: their buttons are level.
    const [a, b] = [await fit(cells.nth(0)), await fit(cells.nth(1))];
    expect([a.inside, a.clear, b.inside, b.clear]).toEqual([true, true, true, true]);
    expect(a.top).toBe(b.top);
  });
}

test('a card names the rest of its actions under More, without selecting the card', async ({ page }) => {
  await seed(page, 'grid');
  await page.goto('/library');
  const cards = page.getByRole('option');
  await expect(cards).toHaveCount(6);
  await cards.first().getByRole('button', { name: /^More actions for/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Download again' })).toBeVisible();
  await page.getByRole('menuitem', { name: /^Remove from/ }).click();
  await expect(cards).toHaveCount(5);
  await expect(page.getByRole('toolbar')).toHaveCount(0);
});

test('close and back buttons are at least 24px', async ({ page }) => {
  await seed(page);
  for (const path of ['/about', '/licenses', '/privacy', '/terms']) {
    await page.goto(path);
    const box = await page.getByRole('button', { name: 'Back to Settings' }).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(24);
  }
  await page.goto('/');
  await page.getByRole('button', { name: /^Add/ }).click();
  const close = page.getByRole('dialog').getByRole('button', { name: 'Close' });
  // Polled: the dialog zooms in from 95%.
  await expect.poll(async () => {
    const box = await close.boundingBox();
    return Math.min(box!.width, box!.height);
  }).toBeGreaterThanOrEqual(24);
});

test('the collapsed sidebar keeps the count clear of its icon', async ({ page }) => {
  await seed(page);
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto('/');
  const link = page.getByRole('link', { name: /^Downloads/ });
  const icon = (await link.locator('svg').boundingBox())!;
  const count = (await link.getByTitle(/failed/i).boundingBox())!;
  expect(count.x >= icon.x + icon.width || count.y + count.height <= icon.y).toBe(true);
});

test('the web demo says the player needs the desktop app', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/player');
  await expect(page.getByRole('heading', { name: 'The player is part of the desktop app' })).toBeVisible();
  expect(errors).toEqual([]);
});
