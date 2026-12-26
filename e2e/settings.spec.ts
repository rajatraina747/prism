import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

test.describe('Settings', () => {
  test('displays settings sections as tabs', async ({ page }) => {
    await page.goto('/settings');
    const sections = page.getByRole('tablist', { name: 'Settings sections' });
    for (const name of ['General', 'Downloads', 'Torrents', 'Network', 'Privacy & advanced']) {
      await expect(sections.getByRole('tab', { name })).toBeVisible();
    }
  });

  test('can switch to Appearance section and change theme', async ({ page }) => {
    await page.goto('/settings');
    // Appearance is under General, the tab Settings opens on.
    // The select is labelled by its row, not just positioned next to it.
    await page.getByRole('combobox', { name: 'Theme' }).selectOption('light');
    await expect(page.locator('html')).toHaveClass(/light/);
  });

  test('Reset to defaults button is visible', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByText('Reset to defaults')).toBeVisible();
  });

  test('can navigate between settings sections', async ({ page }) => {
    await page.goto('/settings');

    await page.getByRole('tab', { name: 'Downloads' }).click();
    await expect(page.getByRole('spinbutton', { name: 'Max concurrent downloads' })).toBeVisible();

    await page.getByRole('tab', { name: 'General' }).click();
    await expect(page.getByRole('switch', { name: 'Sound effects' })).toBeVisible();
  });

  // The other tabs' sections stay in the page, hidden, and used to leave their
  // spacing under the last row.
  test('every tab has as much room under its last row as above its first', async ({ page }) => {
    await page.goto('/settings');
    for (const name of ['General', 'Downloads', 'Torrents', 'Network', 'Privacy & advanced']) {
      await page.getByRole('tab', { name }).click();
      const [above, below] = await page.locator('.panel').evaluate(panel => {
        const box = panel.getBoundingClientRect();
        const lines: DOMRect[] = [];
        const range = document.createRange();
        const texts = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) { range.selectNodeContents(texts.currentNode); lines.push(...range.getClientRects()); }
        return [Math.min(...lines.map(r => r.top)) - box.top, box.bottom - Math.max(...lines.map(r => r.bottom))];
      });
      expect(Math.abs(above - below), name).toBeLessThan(6);
    }
  });

  test('advanced torrent settings are behind a disclosure', async ({ page }) => {
    await page.goto('/settings?section=bittorrent');
    await expect(page.getByRole('switch', { name: 'DHT' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show advanced settings' }).click();
    await expect(page.getByRole('switch', { name: 'DHT' })).toBeVisible();
  });

  test('old section links still land on the right section', async ({ page }) => {
    for (const old of ['downloads', 'video', 'speed']) {
      await page.goto(`/settings?section=${old}`);
      await expect(page.getByRole('combobox', { name: 'Browser cookies' })).toBeVisible();
    }
    await page.goto('/settings?section=updates');
    await expect(page.getByRole('tab', { name: 'General', selected: true })).toBeVisible();
  });

  test('search finds a setting in any tab, advanced ones included', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('searchbox', { name: 'Search settings' }).fill('dht');
    await expect(page.getByRole('switch', { name: 'DHT' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveCount(0);
    await page.getByRole('searchbox', { name: 'Search settings' }).fill('theme');
    await expect(page.getByRole('combobox', { name: 'Theme' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'DHT' })).toHaveCount(0);
  });

  test('exports a backup and imports it back', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('tab', { name: 'Downloads' }).click();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export…' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^prism-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const file = await download.path();
    const backup = JSON.parse(readFileSync(file, 'utf8'));
    expect(backup.format).toBe('prism-export');
    expect(backup.settings.defaultSaveFolder).toBeUndefined();

    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Import…' }).click(),
    ]);
    await chooser.setFiles(file);
    await expect(page.getByRole('alertdialog', { name: 'Import this backup?' })).toBeVisible();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByText('Backup imported')).toBeVisible();
  });
});
