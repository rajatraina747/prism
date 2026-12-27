import { test, expect, type Page } from '@playwright/test';

// Nothing saved yet: no settings, and the splash hasn't been seen.
const splash = (page: Page) => page.locator('.splash');
const setup = (page: Page) => page.getByRole('region', { name: 'Before your first download' });
/** The app is there, with nothing over it. Asked at once: a splash goes by itself. */
async function noSplash(page: Page) {
  await expect(setup(page)).toBeVisible();
  expect(await splash(page).count()).toBe(0);
}
/** Straight to the app. */
const seen = (page: Page) => page.addInitScript(() => localStorage.setItem('prism_splash_seen', '1'));

test.describe('The splash', () => {
  test('takes both logos to their places in the sidebar, once', async ({ page }) => {
    // How far each is from its place, and whether the sidebar's own is waiting
    // for it, in the last frame there was a splash.
    await page.addInitScript(() => {
      const look = () => {
        const flying = [...document.querySelectorAll<HTMLElement>('.splash [data-home]')];
        if (flying.length > 0) {
          Object.assign(window, { landed: flying.map(el => {
            const home = document.querySelector<HTMLElement>(`aside img[src="${el.dataset.home}"]`)!;
            const [a, b] = [el, home].map(e => e.getBoundingClientRect());
            return { off: Math.max(...[a.x - b.x, a.y - b.y, a.width - b.width].map(Math.abs)), waiting: home.style.visibility === 'hidden' };
          }) });
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.goto('/');
    await expect(splash(page)).toBeVisible();
    await expect(splash(page)).toHaveCount(0, { timeout: 10_000 });
    const landed = await page.evaluate(() => (window as unknown as { landed: { off: number; waiting: boolean }[] }).landed);
    expect(landed.map(l => l.waiting)).toEqual([true, true]);
    // They're swapped for the sidebar's own, so a jump would show.
    expect(Math.max(...landed.map(l => l.off))).toBeLessThan(2);
    for (const name of ['logo-nobg', 'rainacorp-logo']) await expect(page.locator(`aside img[src*="${name}"]`)).toBeVisible();

    // Even if nothing was saved meanwhile.
    await page.addInitScript(() => localStorage.removeItem('prism_settings'));
    await page.reload();
    await noSplash(page);
  });

  for (const [how, end] of [
    ['a key', (page: Page) => page.keyboard.press('Shift')],
    ['a click', (page: Page) => page.mouse.click(400, 300)],
  ] as const) {
    test(`${how} ends it`, async ({ page }) => {
      await page.goto('/');
      await expect(splash(page)).toBeVisible();
      await end(page);
      // By itself it takes two and a half seconds.
      await expect(splash(page)).toHaveCount(0, { timeout: 1000 });
      await expect(page.locator('aside img').first()).toBeVisible();
    });
  }

  test('there is none with Reduce motion, or for someone with settings', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await noSplash(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('prism_settings', '{}'); });
    await page.reload();
    await noSplash(page);
  });
});

test.describe('Before your first download', () => {
  test('sets the folder and the browser, and Done leads to the link box', async ({ page }) => {
    await seen(page);
    await page.goto('/');
    // Only what's free: reading the folder makes macOS ask about Downloads.
    await expect(setup(page).getByText('120.0 GB free', { exact: true })).toBeVisible();
    page.on('dialog', d => d.accept('/Volumes/Films'));
    await setup(page).getByRole('button', { name: 'Download location: ~/Downloads/Prism' }).click();
    await expect(setup(page).getByRole('button', { name: 'Download location: /Volumes/Films' })).toBeVisible();
    await setup(page).getByRole('button', { name: 'Browser cookies: Off' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Firefox' }).click();
    await expect(setup(page).getByRole('button', { name: 'Open YouTube in Firefox' })).toBeVisible();

    await setup(page).getByRole('button', { name: 'Done' }).click();
    await expect(setup(page)).toHaveCount(0);
    await expect(page.getByPlaceholder(/Paste a video URL/)).toBeFocused();
    await expect(page.getByText('Nothing downloading')).toBeVisible();

    await page.goto('/settings?section=files');
    await expect(page.getByRole('button', { name: 'Download location: /Volumes/Films' })).toBeVisible();
    await page.goto('/');
    await expect(page.getByText('Nothing downloading')).toBeVisible();
    await expect(setup(page)).toHaveCount(0);
  });

  test('is over once there is a download', async ({ page }) => {
    await seen(page);
    await page.goto('/');
    await expect(setup(page)).toBeVisible();
    await page.getByPlaceholder(/Paste a video URL/).fill('https://example.com/first.zip');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('option', { name: /first\.zip/ })).toBeVisible();
    await expect(setup(page)).toHaveCount(0);
  });
});
