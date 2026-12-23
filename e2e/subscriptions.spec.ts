import { test, expect, type Page } from '@playwright/test';

const channel = {
  id: 'c1',
  url: 'https://www.youtube.com/@talks',
  title: 'Talks Channel',
  type: 'channel',
  addedAt: '2026-11-01T10:00:00Z',
  enabled: true,
  audioOnly: false,
  seenUrls: [],
};

async function seed(page: Page, categories: unknown[] = []) {
  await page.addInitScript(({ channel, categories }) => {
    localStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_subscriptions', JSON.stringify([channel]));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false, categories }));
  }, { channel, categories });
  await page.goto('/subscriptions');
}

test.describe('Subscription options', () => {
  test('quality and category are saved and shown on the row', async ({ page }) => {
    await seed(page, [{ id: 'talks', name: 'Lectures', destination: '/media/lectures', filenameTemplate: '', domains: [], kinds: [] }]);
    await page.getByRole('button', { name: 'Download options' }).click();

    await page.getByLabel('Quality').selectOption('720p');
    await page.getByLabel('Category').selectOption('talks');

    await expect(page.locator('span', { hasText: /^720p$/ })).toBeVisible();
    await expect(page.locator('span', { hasText: /^Lectures$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /media\/lectures/ })).toBeVisible();

    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('prism_subscriptions') ?? '[]')[0]))
      .toMatchObject({ quality: '720p', categoryId: 'talks' });
  });

  test('audio-only has no quality to choose', async ({ page }) => {
    await seed(page);
    await page.getByRole('button', { name: 'Switch to audio-only downloads' }).click();
    await page.getByRole('button', { name: 'Download options' }).click();
    await expect(page.getByLabel('Quality')).toHaveCount(0);
  });

  test('a disabled button says why', async ({ page }) => {
    await seed(page);
    await page.getByRole('button', { name: 'Subscribe', exact: true }).hover({ force: true });
    await expect(page.getByRole('tooltip')).toHaveText('Paste a feed link first');
  });
});

test('a failed check says why, and offers the setting that fixes it', async ({ page }) => {
  await page.addInitScript((sub) => {
    localStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_subscriptions', JSON.stringify([sub]));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  }, { ...channel, lastError: "[Errno 1] Operation not permitted: '[browser profile]'", lastErrorCode: 'cookies_blocked' });
  await page.goto('/subscriptions');
  await expect(page.getByText(/Full Disk Access/)).toBeVisible();
  if (process.env.SHOTS) await page.waitForTimeout(800);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sub-error.png` });
  await page.getByRole('button', { name: 'Set browser cookies' }).click();
  await expect(page).toHaveURL(/settings/);
});

test('a sign-in wall opens the page in the browser cookies come from', async ({ page }) => {
  await page.addInitScript((sub) => {
    localStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_subscriptions', JSON.stringify([sub]));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false, cookiesFromBrowser: 'chrome' }));
    window.open = (url) => { document.title = `opened ${url}`; return null; };
  }, { ...channel, lastError: 'Sign in to confirm your age', lastErrorCode: 'auth' });
  await page.goto('/subscriptions');
  await page.getByRole('button', { name: 'Open in Chrome' }).click();
  await expect(page).toHaveTitle(`opened ${channel.url}`);
  await page.getByRole('button', { name: 'Set browser cookies' }).click();
  await page.getByRole('button', { name: 'Open YouTube in Chrome' }).click();
  await expect(page).toHaveTitle('opened https://www.youtube.com/');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/open-youtube.png` });
  await page.getByRole('combobox', { name: 'Browser cookies' }).selectOption('none');
  await expect(page.getByRole('button', { name: /^Open YouTube/ })).toHaveCount(0);
});
