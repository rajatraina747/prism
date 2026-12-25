import { test, expect, type Page } from '@playwright/test';

const entry = (id: string, url: string, over: object = {}) => ({
  id,
  metadata: { title: id, duration: 60, thumbnail: '', source: { url, domain: 'example.com', addedAt: '2026-09-01T00:00:00Z' }, formats: [] },
  settings: { format: null, destination: '~/Downloads/Prism', filename: id, retryCount: 3, startImmediately: true },
  status: 'completed',
  completedAt: '2026-09-01T00:00:00Z',
  fileSize: 1024,
  ...over,
});

async function open(page: Page, path: string, speed: object[], history: object[] = []) {
  await page.addInitScript(([s, h]) => {
    localStorage.setItem('prism_splash_seen', '1');
    if (!localStorage.getItem('prism_speed')) localStorage.setItem('prism_speed', JSON.stringify(s));
    localStorage.setItem('prism_history', JSON.stringify(h));
  }, [speed, history] as const);
  await page.goto(path);
}

const MB = 1024 * 1024;
const hoursAgo = (h: number) => Math.floor((Date.now() / 1000 - h * 3600) / 900) * 900;

test('the speed chart shows the last day or week, and a reset clears it', async ({ page }) => {
  await open(page, '/library?activity=1', [
    { at: hoursAgo(72), bytes: 400 * MB, secs: 10, peak: 50 * MB },
    { at: hoursAgo(2), bytes: 100 * MB, secs: 10, peak: 20 * MB },
  ]);
  await expect(page.getByText('Average 10.0 MB/s · fastest 20.0 MB/s')).toBeVisible();
  await page.getByRole('radiogroup', { name: 'Speed period' }).getByRole('radio', { name: '7 days' }).click();
  await expect(page.getByText('Average 25.0 MB/s · fastest 50.0 MB/s')).toBeVisible();

  await page.getByRole('button', { name: 'Reset statistics…' }).click();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.getByText('Nothing downloaded in this time.', { exact: false })).toBeVisible();
});

test('a Library entry offers the link it came from, when it has one', async ({ page }) => {
  await open(page, '/library', [], [
    entry('web', 'https://example.com/v/1'),
    entry('swarm', 'magnet:?xt=urn:btih:0123456789012345678901234567890123456789', { kind: 'torrent' }),
    entry('converted', '/demo/in.mkv', { settings: { ...entry('x', '').settings, convertPreset: 'mp3' } }),
  ]);
  const row = (name: string) => page.getByRole('option').filter({ hasText: name });
  const copy = /Copy (magnet|source) link/;
  // A grid keeps the action in its menu, a list shows it as a button.
  const label = async (name: string) => {
    await expect(row(name)).toBeVisible();
    const menu = row(name).getByRole('button', { name: /^More actions/ });
    if (!(await menu.count())) return row(name).getByRole('button', { name: copy });
    await menu.click();
    return page.getByRole('menuitem', { name: copy });
  };
  await expect(await label('web')).toHaveAccessibleName('Copy source link');
  await page.keyboard.press('Escape');
  await expect(await label('converted')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(await label('swarm')).toHaveAccessibleName('Copy magnet link');
});
