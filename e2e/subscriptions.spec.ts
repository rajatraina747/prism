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

test('rules can be tried on the feed before anything is downloaded', async ({ page }) => {
  await page.addInitScript((sub) => {
    localStorage.setItem('prism_splash_seen', '1');
    if (!localStorage.getItem('prism_subscriptions')) localStorage.setItem('prism_subscriptions', JSON.stringify([sub]));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  }, { ...channel, type: 'rss', url: 'https://pod.example.com/feed.xml' }); // the demo's feed: Episode 1 to 5
  await page.goto('/subscriptions');
  await page.getByRole('button', { name: 'Download options' }).click();
  await page.getByRole('button', { name: 'Preview these rules' }).click();
  await expect(page.getByText(/^5 of the newest 5 videos pass/)).toBeVisible();

  const pattern = page.getByLabel(/matching a pattern/);
  await pattern.fill('^episode [12]$');
  await pattern.press('Enter');
  await expect(page.getByText(/^2 of the newest 5 videos pass/)).toBeVisible();
  await page.getByLabel('Never download titles containing').fill('episode 2');
  await page.getByLabel('Never download titles containing').press('Enter');
  await expect(page.getByText(/^1 of the newest 5 videos pass/)).toBeVisible();
  const rows = page.getByRole('list', { name: /Newest videos/ }).getByRole('listitem');
  await expect(rows).toHaveText([/Would download/, /Has a word to avoid/, /Doesn't match/, /Doesn't match/, /Doesn't match/]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rules.png` });

  // A broken one says so, and the last good one stays.
  await pattern.fill('(oops');
  await pattern.press('Enter');
  await expect(page.getByRole('alert')).toContainText('The previous pattern still applies');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('prism_subscriptions')!)[0]);
  expect(saved.titlePattern).toBe('^episode [12]$');
  expect(saved.seenUrls).toEqual([]);
  await page.goto('/');
  await expect(page.getByText('Nothing downloading')).toBeVisible();
});

test('a failed check says why, and offers the setting that fixes it', async ({ page }) => {
  await page.addInitScript((sub) => {
    localStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_subscriptions', JSON.stringify([sub]));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  }, { ...channel, lastError: "[Errno 1] Operation not permitted: '[browser profile]'", lastErrorCode: 'cookies_blocked' });
  await page.goto('/subscriptions');
  await expect(page.getByText(/turn on Full Disk Access/)).toBeVisible();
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

test('back from signing in, what failed can be retried at once', async ({ page }) => {
  await page.addInitScript((sub) => {
    localStorage.setItem('prism_splash_seen', '1');
    if (!localStorage.getItem('prism_subscriptions')) localStorage.setItem('prism_subscriptions', JSON.stringify([sub]));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false, cookiesFromBrowser: 'chrome' }));
    window.open = () => null;
  }, { ...channel, lastError: 'Sign in to confirm your age', lastErrorCode: 'auth' });
  await page.goto('/subscriptions');
  const back = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await back();
  await expect(page.getByText(/^Signed in\?/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Open in Chrome' }).click();
  await back();
  await expect(page.getByText('Signed in? 1 download or check can be tried again')).toBeVisible();
  if (process.env.SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOTS}/return.png` }); }
  const retry = page.locator('[data-sonner-toast]').getByRole('button', { name: 'Retry' });
  const colour = (e: Element) => getComputedStyle(e).backgroundColor;
  expect(await retry.evaluate(colour)).toBe(await page.getByRole('button', { name: /^Add/ }).first().evaluate(colour));
  await retry.click();
  await expect(page.getByRole('button', { name: 'Open in Chrome' })).toHaveCount(0);

  await page.goto('/settings?section=video');
  await page.getByRole('button', { name: 'Check sign-in' }).click();
  await expect(page.getByRole('status').getByText(/Chrome is signed in to YouTube/)).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/check.png` });
});
