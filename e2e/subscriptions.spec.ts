import { test, expect, type Page } from '@playwright/test';
import { pick } from './pick';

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

async function seed(page: Page, { categories = [], subscriptions = [channel] }: { categories?: unknown[]; subscriptions?: unknown[] } = {}) {
  await page.addInitScript(({ subscriptions, categories }) => {
    sessionStorage.setItem('prism_splash_seen', '1');
    if (!localStorage.getItem('prism_subscriptions')) localStorage.setItem('prism_subscriptions', JSON.stringify(subscriptions));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false, categories }));
  }, { subscriptions, categories });
  await page.goto('/subscriptions');
}

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('prism_subscriptions') ?? '[]'));
const options = (page: Page) => page.getByRole('button', { name: 'Options', exact: true });
const rows = (page: Page) => page.getByRole('list', { name: 'Subscriptions' }).getByRole('listitem');

test.describe('Subscribing', () => {
  test('a new one goes on top, and the box is ready for the next', async ({ page }) => {
    await seed(page);
    const box = page.getByLabel('Channel, playlist or feed to subscribe to');
    await box.fill('youtube.com/@gardening');
    await box.press('Enter');
    await expect(page.getByText('Reading its videos…')).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).first()).toContainText('youtube.com/@gardening · Video · Checked just now');
    await expect(box).toHaveValue('');
    await expect(page.getByText('2 active')).toBeVisible();

    await box.fill('youtube.com/@gardening');
    await box.press('Enter');
    await expect(page.getByRole('alert')).toHaveText("You're already subscribed to gardening");
    await box.fill('my favourite channel');
    await box.press('Enter');
    await expect(page.getByRole('alert')).toContainText("That isn't a web address");
    await expect(rows(page)).toHaveCount(2);
  });

  test('an unsubscribe can be undone, and it goes back where it was', async ({ page }) => {
    await seed(page, { subscriptions: ['First', 'Second', 'Third'].map((title, i) => ({ ...channel, id: `c${i}`, title })) });
    await page.getByRole('button', { name: 'More actions for Second' }).click();
    await page.getByRole('menuitem', { name: 'Unsubscribe' }).click();
    await expect(rows(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(rows(page)).toHaveText([/Third/, /Second/, /First/]);
  });

  test('how often to check is set right there', async ({ page }) => {
    await seed(page);
    await expect(page.getByRole('button', { name: 'How often Prism checks: every 30 minutes' })).toBeVisible();
    await pick(page, 'How often Prism checks', 'every hour');
    await expect(page.getByRole('button', { name: 'How often Prism checks: every hour' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('prism_settings')!).subscriptionCheckIntervalMinutes)).toBe(60);
  });
});

test.describe('Subscription options', () => {
  test('quality and category are saved and shown on the row', async ({ page }) => {
    await seed(page, { categories: [{ id: 'talks', name: 'Lectures', destination: '/media/lectures', filenameTemplate: '', domains: [], kinds: [] }] });
    await options(page).click();
    await pick(page, 'Quality', '720p');
    await pick(page, 'Category', 'Lectures');

    await expect(rows(page)).toContainText('youtube.com/@talks · Video · 720p · Lectures · Not checked yet');
    await expect(page.getByRole('button', { name: 'Save to: /media/lectures' })).toBeVisible();
    await expect.poll(async () => (await saved(page))[0]).toMatchObject({ quality: '720p', categoryId: 'talks' });
  });

  test('audio-only has no quality to choose', async ({ page }) => {
    await seed(page);
    await rows(page).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Switch to audio-only downloads' }).click();
    await options(page).click();
    await expect(page.getByRole('radio', { name: 'Audio only' })).toBeChecked();
    await expect(page.getByRole('button', { name: /^Quality/ })).toHaveCount(0);
  });

  // "Checking…" beside the controls made what's open under the row narrower,
  // and everything in it jumped.
  test('stay where they are while it is checked', async ({ page }) => {
    await seed(page);
    await options(page).click();
    const field = page.getByLabel('Only titles with');
    const before = await field.boundingBox();
    await page.getByRole('button', { name: 'Check now' }).click();
    await expect(page.getByText('Checking…')).toBeVisible();
    expect(await field.boundingBox()).toEqual(before);
    await expect(rows(page)).toContainText('Checked just now');
    expect(await field.boundingBox()).toEqual(before);
  });

  test('come into view when they open below the window', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await seed(page, { subscriptions: Array.from({ length: 6 }, (_, i) => ({ ...channel, id: `s${i}`, title: `Channel ${i}` })) });
    await options(page).last().click();
    await expect(page.getByRole('button', { name: 'Preview these rules' })).toBeInViewport({ ratio: 1 });
  });

  test('stay open when another’s are, so what’s pressed never moves', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 1300 });
    await seed(page, { subscriptions: ['Below', 'Above'].map(title => ({ ...channel, id: title, title })) });
    await options(page).first().click();
    const below = options(page).last();
    // Once it has stopped moving.
    await below.click({ trial: true });
    const pressed = await below.boundingBox();
    await below.click();
    await expect(page.getByRole('button', { name: 'Preview these rules' })).toHaveCount(2);
    await below.click({ trial: true });
    expect(await below.boundingBox()).toEqual(pressed);
  });

  test('a disabled button says why', async ({ page }) => {
    await seed(page, { subscriptions: [{ ...channel, enabled: false }] });
    await page.getByRole('button', { name: 'Check all now' }).hover({ force: true });
    await expect(page.getByRole('tooltip')).toHaveText("They're all paused");
  });
});

test('rules can be tried on the feed before anything is downloaded', async ({ page }) => {
  // The demo's feed: Episode 1 to 5.
  await seed(page, { subscriptions: [{ ...channel, type: 'rss', url: 'https://pod.example.com/feed.xml' }] });
  await options(page).click();
  await page.getByRole('button', { name: 'Preview these rules' }).click();
  await expect(page.getByText(/^5 of the newest 5 videos pass/)).toBeVisible();

  const pattern = page.getByLabel('Title pattern');
  await pattern.fill('^episode [12]$');
  await pattern.press('Enter');
  await expect(page.getByText(/^2 of the newest 5 videos pass/)).toBeVisible();
  await page.getByLabel('Never titles with').fill('episode 2');
  await page.getByLabel('Never titles with').press('Enter');
  await expect(page.getByText(/^1 of the newest 5 videos pass/)).toBeVisible();
  const newest = page.getByRole('list', { name: /Newest videos/ }).getByRole('listitem');
  await expect(newest).toHaveText([/Would download/, /Has a word to avoid/, /Doesn't match/, /Doesn't match/, /Doesn't match/]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rules.png` });

  // A broken one says so, and the last good one stays.
  await pattern.fill('(oops');
  await pattern.press('Enter');
  await expect(page.getByRole('alert')).toContainText('The previous pattern still applies');
  const [sub] = await saved(page);
  expect(sub.titlePattern).toBe('^episode [12]$');
  expect(sub.seenUrls).toEqual([]);
  await pattern.press('Escape');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(pattern).toHaveValue('^episode [12]$');
  await page.goto('/');
  await expect(page.getByText('Nothing downloading')).toBeVisible();
});

test('a failed check says why, and offers the setting that fixes it', async ({ page }) => {
  await page.addInitScript((sub) => {
    sessionStorage.setItem('prism_splash_seen', '1');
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
    sessionStorage.setItem('prism_splash_seen', '1');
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
  await expect(page.getByRole('button', { name: 'Browser cookies: Chrome' })).toBeVisible();
  await pick(page, 'Browser cookies', 'Off');
  await expect(page.getByRole('button', { name: /^Open YouTube/ })).toHaveCount(0);
});

test('back from signing in, what failed can be retried at once', async ({ page }) => {
  await page.addInitScript((sub) => {
    sessionStorage.setItem('prism_splash_seen', '1');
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

  await page.goto('/settings?section=downloads');
  await page.getByRole('button', { name: 'Check sign-in' }).click();
  await expect(page.getByRole('status').getByText(/Chrome is signed in to YouTube/)).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/check.png` });
});
