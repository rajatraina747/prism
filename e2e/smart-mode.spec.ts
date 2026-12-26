import { test, expect, type Page } from '@playwright/test';

const PODCASTS = { id: 'pod', name: 'Podcasts', audioOnly: true, quality: '1080p', audioQuality: 'm4a', options: { hold: true } };

async function start(page: Page, settings: object = {}, history: object[] = []) {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript(([settings, history]) => {
    localStorage.setItem('prism_splash_seen', '1');
    if (!localStorage.getItem('prism_settings')) {
      localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false, ...settings }));
      localStorage.setItem('prism_history', JSON.stringify(history));
    }
  }, [settings, history] as const);
  await page.goto('/');
}

const queue = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('prism_queue') ?? '[]'));
const box = (page: Page) => page.getByPlaceholder(/Paste a video URL/);
/** Several links at once, pasted as they were copied: one to a line. */
async function addList(page: Page, text: string) {
  await box(page).evaluate((el, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
  await page.getByRole('button', { name: 'Fetch' }).click();
}
async function add(page: Page, link: string) {
  await box(page).fill(link);
  await page.getByRole('button', { name: 'Fetch' }).click();
}

test('switched on under the link box, a video starts without a dialog', async ({ page }) => {
  await start(page, { defaultQuality: '720p' });
  await page.getByRole('switch', { name: 'Smart mode' }).click();
  await expect(page.getByRole('button', { name: 'Smart mode downloads' })).toHaveText(/^Video/);
  await add(page, 'https://youtube.com/watch?v=one');
  await expect(page.getByText(/^Added to queue/)).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(box(page)).toHaveValue('');
  const [item] = await queue(page);
  expect(item.settings.format.resolution).toBe('720p');
  expect(item.settings.startImmediately).toBe(true);
  // What it picked isn't a choice made for this site.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('prism_settings') ?? '{}').perSitePresets ?? {})).toEqual({});

  await page.getByRole('switch', { name: 'Smart mode' }).click();
  await add(page, 'https://youtube.com/watch?v=two');
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 15000 });
});

test('a preset decides how, and applies to several links at once', async ({ page }) => {
  await start(page, { smartMode: true, smartModeAs: 'pod', presets: [PODCASTS] });
  await expect(page.getByRole('button', { name: 'Smart mode downloads' })).toHaveText('Podcasts');
  await addList(page, 'https://youtube.com/watch?v=one\nhttps://youtube.com/watch?v=two');
  await expect(page.getByText(/2 added/)).toBeVisible({ timeout: 15000 });
  const items = await queue(page);
  expect(items).toHaveLength(2);
  for (const item of items) {
    expect(item.status).toBe('ready');
    expect(item.settings).toMatchObject({ audioOnly: true, audioQuality: 'm4a' });
  }
});

test('playlists still ask which videos, also among several links', async ({ page }) => {
  await start(page, { smartMode: true, smartModeAs: 'audio' });
  await addList(page, 'https://youtube.com/playlist?list=PL1\nhttps://youtube.com/watch?v=two\nhttps://youtube.com/playlist?list=PL2');
  const dialog = page.getByRole('dialog');
  const all = dialog.getByRole('checkbox', { name: /Select all/ });
  await expect(all).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/1 added/)).toBeVisible({ timeout: 15000 });
  expect(await queue(page)).toHaveLength(1);
  // It starts on Smart mode's way, and the second list waits its turn.
  await expect(dialog.getByRole('button', { name: 'Audio only' })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(all).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await queue(page)).toHaveLength(1);
});

test('a video downloaded before still asks', async ({ page }) => {
  const url = 'https://youtube.com/watch?v=old';
  await start(page, { smartMode: true }, [{
    id: 'old',
    metadata: { title: 'Old', duration: 60, thumbnail: '', source: { url, domain: 'youtube.com', addedAt: '2026-09-01T00:00:00Z' }, formats: [] },
    settings: { format: null, destination: '~/Downloads/Prism', filename: 'Old', startImmediately: true },
    status: 'completed', completedAt: '2026-09-01T00:00:00Z', fileSize: 1024,
  }]);
  await add(page, url);
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 15000 });
  expect(await queue(page)).toHaveLength(0);
});

test('Settings has the switch and the choice', async ({ page }) => {
  await start(page, { presets: [PODCASTS] });
  await page.goto('/settings');
  await page.getByRole('textbox', { name: 'Search settings' }).fill('smart');
  const choice = page.getByRole('button', { name: /^Smart mode downloads:/ });
  await expect(choice).toHaveCount(0);
  await page.getByRole('switch', { name: 'Smart mode' }).click();
  await choice.click();
  await page.getByRole('menuitemcheckbox', { name: 'Podcasts' }).click();
  await expect.poll(() => page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('prism_settings') ?? '{}');
    return [s.smartMode, s.smartModeAs];
  })).toEqual([true, 'pod']);
});
