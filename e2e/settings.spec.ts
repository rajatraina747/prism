import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

const CATEGORY = { destination: '', filenameTemplate: '', domains: [], kinds: [] };

/** Prism with these settings, on this tab. */
async function start(page: Page, section = '', settings: Record<string, unknown> = {}) {
  await page.addInitScript((s) => {
    sessionStorage.setItem('prism_splash_seen', '1');
    if (!localStorage.getItem('prism_settings')) {
      localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false, ...s }));
    }
  }, settings);
  await page.goto(section ? `/settings?section=${section}` : '/settings');
}
const saved = (page: Page, key: string) => page.evaluate(k => JSON.parse(localStorage.getItem('prism_settings') ?? '{}')[k], key);
const search = (page: Page) => page.getByRole('textbox', { name: 'Search settings' });

test.describe('Settings', () => {
  test('each tab opens on its own settings', async ({ page }) => {
    await start(page);
    const tabs = page.getByRole('tablist', { name: 'Settings sections' });
    await expect(tabs.getByRole('tab', { selected: true })).toHaveText('General');
    for (const [name, first] of [
      ['Downloads', 'Sign-in'], ['Speed & schedule', 'Queue'], ['Files', 'Saving'], ['Torrents', 'Seeding'],
      ['Network', 'Connection'], ['Privacy & advanced', 'Diagnostics'], ['General', 'Notifications'],
    ]) {
      await tabs.getByRole('tab', { name }).click();
      await expect(page.getByRole('tabpanel', { name }).getByRole('heading').first()).toHaveText(first);
    }
  });

  test('changes the theme', async ({ page }) => {
    await start(page);
    await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' }).check();
    await expect(page.locator('html')).toHaveClass(/light/);

    // The next start is light before Prism's own code is there: here it never comes.
    const code = page.waitForRequest(/\/src\/main\.tsx/);
    await page.route(/\/src\/main\.tsx/, () => {});
    await page.reload({ waitUntil: 'commit' });
    await code;
    await expect(page.locator('html')).toHaveClass('light');
    await expect(page.locator('#root')).toBeEmpty();
  });

  test('resets everything, after asking', async ({ page }) => {
    await start(page, 'privacy', { theme: 'light' });
    await page.getByRole('button', { name: 'Reset to defaults…' }).click();
    const question = page.getByRole('alertdialog', { name: 'Reset all settings?' });
    await expect(question).toContainText('categories, labels, presets and watch folders are removed');
    await question.getByRole('button', { name: 'Reset everything' }).click();
    await expect(page.locator('html')).not.toHaveClass(/light/);
  });

  // They open below the window: only the button's words seemed to change.
  test('advanced torrent settings are behind a disclosure, and come into view', async ({ page }) => {
    await start(page, 'torrents');
    await expect(page.getByRole('switch', { name: 'DHT' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show advanced settings' }).click();
    await expect(page.getByRole('switch', { name: 'DHT' })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Restart engine' })).toBeInViewport({ ratio: 1 });
  });

  // "Change" on the quiet hours notice used to open a tab with quiet hours
  // more than a screen further down.
  test('what leads to one group lands on it', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await page.clock.setFixedTime(new Date('2026-12-27T10:00:00'));
    await start(page, '', { scheduleEnabled: true, scheduleStartHour: 8, scheduleEndHour: 20 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Change', exact: true }).click();
    await expect(page.getByRole('switch', { name: 'Quiet hours' })).toBeInViewport();
    await expect(page.getByRole('tab', { selected: true })).toHaveText('Speed & schedule');
    // Another tab starts at its top.
    await page.getByRole('main').evaluate(main => main.scrollTo(0, main.scrollHeight));
    await page.getByRole('tab', { name: 'Files' }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeInViewport();
    await expect(page).toHaveURL(/section=files$/);
  });

  test('search finds a setting in any tab, by its name, what can be chosen and what it brings', async ({ page }) => {
    await start(page);
    await search(page).fill('dht');
    await expect(page.getByRole('switch', { name: 'DHT' })).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Theme' })).toHaveCount(0);
    await search(page).fill('dark');
    await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'DHT' })).toHaveCount(0);
    // Its speed only shows once quiet hours are on.
    await search(page).fill('quiet speed');
    await expect(page.getByRole('switch', { name: 'Quiet hours' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Quiet hours' })).toHaveAccessibleDescription(/^Speed & schedule · /);
    await search(page).fill('zebra');
    await expect(page.getByRole('status').getByText('Nothing matches “zebra”')).toBeVisible();
    await search(page).press('Escape');
    await expect(page.getByRole('tab', { selected: true })).toHaveText('General');
  });

  test('a tab ends the search when it is picked, not when it is passed over', async ({ page }) => {
    await start(page);
    await search(page).fill('proxy');
    const proxy = page.getByRole('textbox', { name: 'Proxy' });
    await expect(proxy).toBeVisible();
    await page.getByRole('tab', { name: 'General' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Downloads' })).toBeFocused();
    await expect(proxy).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(search(page)).toHaveValue('');
    await expect(page.getByRole('heading', { name: 'Sign-in' })).toBeVisible();
  });

  test('a pasted list of trackers keeps them all', async ({ page }) => {
    await start(page, 'torrents/peers');
    const box = page.getByRole('textbox', { name: 'Extra trackers' });
    await box.fill('udp://a.example:1/announce\n\nudp://b.example:2/announce udp://c.example:3/announce\n');
    await box.blur();
    await expect(box).toHaveValue('udp://a.example:1/announce\nudp://b.example:2/announce\nudp://c.example:3/announce');
    await expect.poll(() => saved(page, 'extraTrackers')).toBe('udp://a.example:1/announce\nudp://b.example:2/announce\nudp://c.example:3/announce');
  });

  // It was saved as it was typed: a download starting on the way failed.
  test('file names that cannot be made are not saved', async ({ page }) => {
    await start(page, 'files', { filenameTemplate: '{title}' });
    const names = page.getByRole('textbox', { name: 'File names', exact: true });
    await names.fill('{uploader}/{title');
    await expect(page.getByRole('alert')).toHaveText(/no matching }\. Not saved/);
    await names.press('Enter');
    await names.fill('{uploader}/{title}');
    await expect(page.getByText('e.g. Rick Astley/Never Gonna Give You Up.mp4')).toBeVisible();
    expect(await saved(page, 'filenameTemplate')).toBe('{title}');
    await names.press('Enter');
    await expect.poll(() => saved(page, 'filenameTemplate')).toBe('{uploader}/{title}');
  });

  test('a category taken out can be put back where it was', async ({ page }) => {
    await start(page, 'files', { categories: [
      { ...CATEGORY, id: 'a', name: 'Science' }, { ...CATEGORY, id: 'b', name: 'Music' },
    ] });
    await page.getByRole('button', { name: 'Remove category Science' }).click();
    await expect(page.getByRole('textbox', { name: 'Category 1 name' })).toHaveValue('Music');
    // Added since, and it stays.
    await page.getByRole('button', { name: 'Add a category' }).click();
    await expect(page.getByRole('textbox', { name: 'Category 2 name' })).toBeFocused();
    await page.keyboard.type('Podcasts');
    await page.keyboard.press('Enter');
    await page.locator('[data-sonner-toast]').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await saved(page, 'categories')).map((c: { name: string }) => c.name)).toEqual(['Science', 'Music', 'Podcasts']);
  });

  test('says so when quiet hours would never apply', async ({ page }) => {
    await start(page, 'speed/quiet-hours', { scheduleEnabled: true, scheduleStartHour: 9, scheduleEndHour: 17 });
    const until = page.getByRole('spinbutton', { name: 'Until' });
    await until.fill('9');
    await until.press('Enter');
    await expect(page.getByText('They start and end at the same hour, so they never apply')).toBeVisible();
  });

  test('exports a backup and imports it back', async ({ page }) => {
    await start(page, 'files');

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
