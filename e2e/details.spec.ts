import { test, expect, type Page } from '@playwright/test';
import { pick } from './pick';

// What opens under a download (ROADMAP, Design language).

const download = (id: string, title: string, over: object = {}) => ({
  id,
  metadata: { title, duration: 600, thumbnail: '', source: { url: `https://example.com/${id}`, domain: 'example.com', addedAt: '2026-12-20T10:00:00Z' }, formats: [] },
  settings: { format: null, destination: '~/Downloads/Prism', filename: id, startImmediately: true },
  status: 'paused', progress: 10, speed: 0, eta: 0, downloadedBytes: 1e8, totalBytes: 1e9, retryAttempt: 0,
  ...over,
});

const film = (name: string, progress: number) => [`Films/${name}/${name}.mkv`, `Films/${name}/Subs/English.srt`].map(name => ({ name, size: 5e8, progress }));
const torrent = {
  kind: 'torrent',
  metadata: { ...download('t', 'Two films').metadata, source: { url: `magnet:?xt=urn:btih:${'c'.repeat(40)}&tr=udp%3A%2F%2Ftracker.example%3A1337`, domain: 'magnet', addedAt: '2026-12-20T10:00:00Z' } },
  files: [...film('One', 100), ...film('Two', 20), { name: 'Films/Read me.txt', size: 1000, progress: 100 }],
};

async function start(page: Page, queue: object[], size = { width: 1200, height: 800 }) {
  await page.setViewportSize(size);
  await page.addInitScript(queue => {
    sessionStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_queue', JSON.stringify(queue));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  }, queue);
  await page.goto('/');
}

const row = (page: Page, title: string) => page.getByRole('option', { name: new RegExp(`^${title},`) });
const button = (page: Page, title: string) => row(page, title).getByRole('button', { name: 'Details', exact: true });
const details = (page: Page, title: string) => page.getByRole('region', { name: `Details of ${title}`, exact: true });
const saved = (page: Page, id: string) => page.evaluate(id => JSON.parse(localStorage.getItem('prism_queue') ?? '[]').find((i: { id: string }) => i.id === id)?.settings, id);

// In 2.11.0 they opened below everything, out of sight of a longer list.
test('they open under their row, and in view', async ({ page }) => {
  await start(page, Array.from({ length: 12 }, (_, i) => download(`d${i}`, `Film ${i}`)));
  await button(page, 'Film 11').click();
  await expect(details(page, 'Film 11')).toBeInViewport({ ratio: 1 });
  const under = await details(page, 'Film 11').evaluate(el => el.getBoundingClientRect().top - el.parentElement!.querySelector('[role="option"]')!.getBoundingClientRect().bottom);
  expect(under).toBeCloseTo(0, 0);
  await expect(button(page, 'Film 11')).toHaveAttribute('aria-expanded', 'true');
});

test('whatever else is open stays, so what’s pressed never moves', async ({ page }) => {
  await start(page, ['Alpha', 'Bravo', 'Charlie'].map(title => download(title, title)), { width: 1200, height: 1100 });
  const bravo = button(page, 'Bravo');
  await button(page, 'Alpha').click();
  // Once it has stopped moving.
  await bravo.click({ trial: true });
  const pressed = await bravo.boundingBox();
  for (const open of [1, 0]) {
    await bravo.click();
    await expect(details(page, 'Bravo')).toHaveCount(open);
    await expect(details(page, 'Alpha')).toBeVisible();
    await bravo.click({ trial: true });
    expect(await bravo.boundingBox()).toEqual(pressed);
  }
});

test('a double-click opens them, and its second click selects no words', async ({ page }) => {
  await start(page, ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'].map(title => download(title, title)));
  // Chrome selects nothing in what can be dragged, so where it can't be.
  await page.getByPlaceholder(/^Filter downloads/).fill('Alpha');
  const word = { position: { x: 12, y: 8 } };
  await row(page, 'Alpha').getByRole('heading').dblclick(word);
  await expect(details(page, 'Alpha')).toBeVisible();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
  await row(page, 'Alpha').getByRole('heading').dblclick(word);
  await expect(details(page, 'Alpha')).toHaveCount(0);
});

test('what can’t be used stays in its box, says why, and is never saved', async ({ page }) => {
  await start(page, [
    download('v', 'A video', { status: 'ready', progress: 0, downloadedBytes: 0 }),
    download('f', 'A file', { status: 'ready', progress: 0, downloadedBytes: 0, kind: 'direct' }),
  ]);
  await button(page, 'A video').click();
  const video = details(page, 'A video');
  const to = video.getByRole('textbox', { name: 'Clip to' });
  await to.fill('soon');
  await to.press('Enter');
  await expect(video.getByRole('alert')).toHaveText("The end isn't a time. Try 1:23");
  await expect(to).toHaveValue('soon');
  await video.getByRole('textbox', { name: 'Clip from' }).fill('0:30');
  await video.getByRole('textbox', { name: 'Clip from' }).press('Enter');
  expect(await saved(page, 'v')).not.toHaveProperty('clipStart');
  await to.fill('4:30');
  await to.press('Enter');
  await expect(video.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => saved(page, 'v')).toMatchObject({ clipStart: '0:30', clipEnd: '4:30' });

  await button(page, 'A file').click();
  const file = details(page, 'A file');
  const sha = file.getByRole('textbox', { name: 'Expected SHA-256' });
  await sha.fill('AB'.repeat(32));
  await sha.press('Enter');
  await expect.poll(async () => (await saved(page, 'f')).sha256).toBe('ab'.repeat(32));
  // The box shows it as it's saved, before anything else is typed in it.
  await expect(sha).toHaveValue('ab'.repeat(32));
  await sha.fill('9f86d081');
  await sha.press('Enter');
  await expect(file.getByRole('alert')).toHaveText("That isn't a SHA-256 (64 hex characters)");
  await expect(sha).toHaveValue('9f86d081');
  expect((await saved(page, 'f')).sha256).toBe('ab'.repeat(32));
});

// Each change went out with all the other settings as the page last had them,
// so the second of two quick ones put the first back.
test('two quick changes are both kept', async ({ page }) => {
  await start(page, [download('a', 'Alpha')]);
  await button(page, 'Alpha').click();
  const box = details(page, 'Alpha').getByRole('spinbutton', { name: 'Speed limit in MB/s' });
  await box.fill('1.5');
  // Leaving the box sets the limit, and the menu's choice follows at once.
  await pick(details(page, 'Alpha'), 'When it finishes', 'Show in folder');
  await expect.poll(() => saved(page, 'a')).toMatchObject({ speedLimit: 1572864, whenComplete: 'reveal' });
});

test('the keyboard goes in and comes back out to the row', async ({ page }) => {
  await start(page, [download('a', 'Alpha'), download('b', 'Bravo')]);
  await row(page, 'Alpha').click();
  await page.keyboard.press('Enter');
  const alpha = details(page, 'Alpha');
  await expect(alpha).toBeVisible();
  await expect(row(page, 'Alpha')).toBeFocused();

  // Escape puts away a menu, and only that.
  const menu = alpha.getByRole('button', { name: /^When it finishes:/ });
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(alpha).toBeVisible();
  // In a box it takes back what was typed, and only that.
  const box = alpha.getByRole('spinbutton', { name: 'Speed limit in MB/s' });
  await box.fill('9');
  await page.keyboard.press('Escape');
  await expect(box).toHaveValue('');
  await expect(alpha).toBeVisible();

  await menu.focus();
  await page.keyboard.press('Escape');
  await expect(alpha).toHaveCount(0);
  await expect(row(page, 'Alpha')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'Bravo')).toBeFocused();
});

test('a torrent’s files open from its row, and any of them can be left out', async ({ page }) => {
  await start(page, [download('t', 'Two films', torrent)]);
  const files = row(page, 'Two films').getByRole('button', { name: '5 files' });
  await files.click();
  const own = details(page, 'Two films');
  await expect(own.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
  const list = own.getByRole('list', { name: 'Files' }).getByRole('listitem');
  await expect(list).toHaveText([/^Read me\.txt.*100%/, /^One2 files.*100%/, /^One\.mkv/, /^Subs\/English\.srt/, /^Two2 files.*20%/, /^Two\.mkv/, /^Subs\/English\.srt/]);

  // A folder stands for what's in it.
  const tick = (name: string) => own.getByRole('checkbox', { name: `Download ${name}`, exact: true });
  await tick('Two').click();
  await expect(own.getByText('3 of 5')).toBeVisible();
  await expect.poll(async () => (await saved(page, 't')).selectedFiles).toEqual([0, 1, 4]);
  await expect(list.nth(5)).toContainText('Skipped');
  await tick('One').click();
  await tick('Read me.txt').click();
  await expect(page.getByText('At least one file must stay selected')).toBeVisible();
  await expect(tick('Read me.txt')).toBeChecked();
  // Left out, and there all the same.
  await expect(list.nth(2)).toContainText('100%');

  await files.click();
  await expect(own).toHaveCount(0);
});

// Paused before a restart, it said its files were waiting for a peer.
test('a torrent that isn’t running says when its files are listed', async ({ page }) => {
  await start(page, [download('t', 'Two films', { ...torrent, files: undefined, progress: 48 })]);
  await button(page, 'Two films').click();
  const own = details(page, 'Two films');
  await own.getByRole('tab', { name: 'Files' }).click();
  await expect(own.getByRole('tabpanel')).toHaveText("Its files are listed once it's running.");
});

test('to the keyboard a torrent’s files are one stop, and the arrows go through them', async ({ page }) => {
  await start(page, [download('t', 'Two films', torrent)]);
  await row(page, 'Two films').getByRole('button', { name: '5 files' }).click();
  const own = details(page, 'Two films');
  const list = own.getByRole('list', { name: 'Files' });
  await expect(list.getByRole('listitem')).toHaveCount(7);
  expect(await list.evaluate(el => [...el.querySelectorAll<HTMLElement>('button, input')].filter(c => c.tabIndex === 0).length)).toBe(1);
  const tick = (name: string) => own.getByRole('checkbox', { name: `Download ${name}`, exact: true });
  await tick('Read me.txt').focus();
  await page.keyboard.press('ArrowDown');
  await expect(tick('One')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const folder = list.getByRole('button', { name: /^One/ });
  await expect(folder).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await expect(list.getByRole('listitem')).toHaveCount(5);
  await page.keyboard.press('End');
  await expect(list.getByRole('listitem').last().getByRole('checkbox')).toBeFocused();
});

test('a list of hundreds stays where it’s scrolled to when an open one goes by', async ({ page }) => {
  await start(page, Array.from({ length: 300 }, (_, i) => download(`d${i}`, `Film ${i}`)));
  await button(page, 'Film 3').click();
  await expect(details(page, 'Film 3')).toBeVisible();
  const box = page.locator('main');
  const top = () => box.evaluate(el => Math.round(el.scrollTop));
  await box.evaluate(el => { el.scrollTop = 9000; });
  await expect(details(page, 'Film 3')).toHaveCount(0);
  // Back up, to where it's there again but not in view.
  await expect.poll(async () => {
    if (await details(page, 'Film 3').count()) return 'there';
    await box.evaluate(el => { el.scrollTop -= 60; });
    return 'not yet';
  }, { intervals: [30], timeout: 20_000 }).toBe('there');
  const before = await top();
  await page.waitForTimeout(600);
  expect(await top()).toBe(before);
  await expect(details(page, 'Film 3')).not.toBeInViewport();
});
