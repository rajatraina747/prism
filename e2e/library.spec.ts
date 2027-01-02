import { test, expect } from '@playwright/test';

const COUNT = 500;

/** A long library must stay light: only rows near the viewport are mounted. */
test.describe('Library', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((count) => {
      const history = Array.from({ length: count }, (_, i) => ({
        id: `h${i}`,
        metadata: {
          title: `Library entry ${i}`,
          duration: 60,
          thumbnail: '',
          source: { url: `https://example.com/v/${i}`, domain: 'example.com', addedAt: '2026-09-01T00:00:00Z' },
          formats: [],
        },
        settings: { format: null, destination: '~/Downloads/Prism', filename: `entry-${i}`, retryCount: 3, startImmediately: true },
        status: 'completed',
        completedAt: new Date(Date.UTC(2026, 8, 1, 0, i)).toISOString(),
        fileSize: 1024 * 1024,
      }));
      localStorage.setItem('prism_history', JSON.stringify(history));
      sessionStorage.setItem('prism_splash_seen', '1');
    }, COUNT);
  });

  test('windows a long list and still reaches the last entry', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByRole('tab', { name: new RegExp(`All\\s*${COUNT}`) })).toBeVisible();
    // Newest first by default, and the fixture stamps entry i one minute later
    // than entry i-1 — so the highest-numbered entry is the one at the top.
    await expect(page.getByText(`Library entry ${COUNT - 1}`, { exact: true })).toBeVisible();

    // Rows are options of a multi-select listbox, not plain list items — the
    // list is selectable now, and that is what a screen reader is told.
    const mounted = await page.getByRole('option').count();
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThan(100);

    // Scroll the page's scroller to the end; the last row gets mounted.
    await page.locator('main').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(page.getByText('Library entry 0', { exact: true })).toBeVisible();
    expect(await page.getByRole('option').count()).toBeLessThan(100);
  });

  // Ordering had no coverage of its own, so changing the default sort surfaced
  // as a confusing failure in the windowing test instead of here.
  test('sorts newest first, and can be switched to oldest', async ({ page }) => {
    await page.goto('/library');
    const firstRow = page.getByRole('option').first();
    await expect(firstRow).toContainText(`Library entry ${COUNT - 1}`);

    await page.getByRole('button', { name: 'Sort library' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Oldest first' }).click();
    await expect(firstRow).toContainText('Library entry 0');
  });

  test('opens as a poster grid and can switch to a list and back', async ({ page }) => {
    await page.goto('/library');
    // Posters first since 2.6: the Library is where watching starts.
    const layout = page.getByRole('radiogroup', { name: 'Layout' });
    await expect(layout.getByRole('radio', { name: 'Show as a grid' })).toBeChecked();
    await layout.getByRole('radio', { name: 'Show as a list' }).check();
    // Still a selectable listbox — the layout changes, not the meaning, so a
    // screen reader is told the same thing either way.
    expect(await page.getByRole('option').count()).toBeGreaterThan(0);
    await layout.getByRole('radio', { name: 'Show as a grid' }).check();
    expect(await page.getByRole('option').count()).toBeGreaterThan(0);
  });

  test('search narrows the list', async ({ page }) => {
    await page.goto('/library');
    await page.getByRole('textbox', { name: 'Search library' }).fill('entry 42');
    await expect(page.getByText('Library entry 42', { exact: true })).toBeVisible();
    await expect(page.getByText('Library entry 43', { exact: true })).toHaveCount(0);
  });

  // A torrent's files can be reached from the poster grid too: the count opens
  // them in a dialog, so the card keeps its size (2026-11-05).
  test('a torrent\'s files open from its cell without selecting it, and from a row without moving it', async ({ page }) => {
    await page.addInitScript(() => {
      const history = JSON.parse(localStorage.getItem('prism_history') ?? '[]');
      history.unshift({
        ...history[0],
        id: 'torrent-1',
        metadata: { ...history[0].metadata, title: 'Season pack', source: { ...history[0].metadata.source, url: 'magnet:?xt=urn:btih:abc' } },
        completedAt: '2027-01-01T00:00:00Z',
        files: [{ index: 0, name: 'Episode 1.mkv', size: 1000 }, { index: 1, name: 'Episode 2.mkv', size: 2000 }],
      });
      localStorage.setItem('prism_history', JSON.stringify(history));
    });
    await page.goto('/library');
    await page.getByRole('button', { name: /Show the 2 files in Season pack/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Episode 1.mkv')).toBeVisible();
    await expect(dialog.getByText('Episode 2.mkv')).toBeVisible();
    await expect(page.getByRole('option', { selected: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    // It has nothing to play, so a double-click shows what's in it.
    await page.getByRole('option', { name: /Season pack/ }).dblclick({ position: { x: 40, y: 40 } });
    await expect(dialog.getByText('Episode 1.mkv')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByRole('radio', { name: 'Show as a list' }).check();
    const row = page.getByRole('option', { name: /Season pack/ });
    const title = row.getByRole('heading', { name: 'Season pack' });
    const before = await title.boundingBox();
    await row.getByRole('button', { name: /Show the 2 files/ }).click();
    await expect(row.getByText('Episode 2.mkv')).toBeVisible();
    expect(await title.boundingBox()).toEqual(before);
  });

  test('a removed entry can be put back', async ({ page }) => {
    await page.goto('/library');
    const first = page.getByRole('option').first();
    await first.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove from Library' }).click();
    await expect(first).toContainText(`Library entry ${COUNT - 2}`);
    await expect(page.getByRole('tab', { name: new RegExp(`All\\s*${COUNT - 1}`) })).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(first).toContainText(`Library entry ${COUNT - 1}`);
  });

  test('⌘F puts the cursor in the search box', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByRole('textbox', { name: 'Search library' })).toBeVisible();
    // After clicking a card, too: the selectable list handles its own keys.
    await page.getByRole('option').first().click();
    await page.keyboard.press('ControlOrMeta+f');
    await expect(page.getByRole('textbox', { name: 'Search library' })).toBeFocused();
  });
});
