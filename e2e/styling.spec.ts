import { test, expect } from '@playwright/test';

// Each of these broke, without any error, when Tailwind 4 replaced 3.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  });
  await page.goto('/library');
});

const css = (el: import('@playwright/test').Locator, property: string) =>
  el.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), property);

test('pop-up messages use the app\'s colours, not the library\'s', async ({ page }) => {
  const add = page.getByRole('button', { name: /^Add/ }).first();
  const primary = await css(add, 'background-color');
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Add downloads' });
  await dialog.getByRole('textbox', { name: 'Links to add' }).fill('https://example.com/a.zip\nhttps://example.com/b.zip');
  await dialog.getByRole('button', { name: 'Add 2' }).click();
  const toast = page.locator('[data-sonner-toast]').first();
  await expect(toast).toBeVisible();
  expect(await css(toast, 'background-color')).toBe(await css(page.locator('body'), 'background-color'));
  await expect.poll(() => css(toast.locator('[data-button]'), 'background-color')).toBe(primary);
});

test('buttons show the hand cursor', async ({ page }) => {
  expect(await css(page.getByRole('button', { name: /^Add/ }).first(), 'cursor')).toBe('pointer');
});

test('dialogs open in place rather than sliding across the window', async ({ page }) => {
  await page.evaluate(() => {
    window.addEventListener('animationstart', (e) => {
      const el = e.target as HTMLElement;
      if (el.getAttribute('role') !== 'dialog') return;
      const centre = () => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
      const [a] = el.getAnimations();
      a.pause(); a.currentTime = 0; const from = centre();
      a.finish(); const to = centre();
      document.body.dataset.moved = String(Math.max(Math.abs(from[0] - to[0]), Math.abs(from[1] - to[1])));
    }, true);
  });
  await page.getByRole('button', { name: /^Add/ }).first().click();
  await expect(page.locator('body')).toHaveAttribute('data-moved', /./);
  expect(Number(await page.locator('body').getAttribute('data-moved'))).toBeLessThan(20);
});
