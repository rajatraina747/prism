import { test, expect } from '@playwright/test';

// Each of these broke, without any error, when Tailwind 4 replaced 3.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  });
  await page.goto('/library');
});

const css = (el: import('@playwright/test').Locator, property: string) =>
  el.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), property);

test('pop-up messages use the app\'s colours, not the library\'s', async ({ page }) => {
  await page.getByRole('button', { name: /^Add/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add downloads' });
  await dialog.getByRole('textbox', { name: 'Links to add' }).fill('https://example.com/a.zip\nhttps://example.com/b.zip');
  await dialog.getByRole('button', { name: 'Add 2' }).click();
  const toast = page.locator('[data-sonner-toast]').first();
  await expect(toast).toBeVisible();
  expect(await css(toast, 'background-color')).toBe(await css(page.locator('body'), 'background-color'));
});

test('buttons show the hand cursor', async ({ page }) => {
  expect(await css(page.getByRole('button', { name: /^Add/ }).first(), 'cursor')).toBe('pointer');
});

test('a ring shows where the keyboard is, and not what was clicked', async ({ page }) => {
  const add = page.getByRole('button', { name: /^Add/ }).first();
  const ring = (el: import('@playwright/test').Locator) => css(el, 'outline-style');
  await add.click();
  // Closing hands the focus back by script, which a browser takes for the
  // keyboard's doing.
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(add).toBeFocused();
  expect(await ring(add)).toBe('none');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(add).toBeFocused();
  expect(await ring(add)).toBe('solid');
  // In its own colour at once. What had another without a ring faded from it.
  const without = page.getByRole('link', { name: 'Library' });
  await expect.poll(() => css(add, 'outline-color')).toBe(await css(without, 'outline-color'));
});

test('a dialog that opens by itself shows no ring until the keyboard is used', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const { pushDeepLink } = await import('/src/lib/deep-link-bus.ts' as string);
    pushDeepLink('https://example.com/video', 'external');
  });
  const ignore = page.getByRole('dialog').getByRole('button', { name: 'Ignore' });
  await expect(ignore).toBeFocused();
  expect(await css(ignore, 'outline-style')).toBe('none');
  await page.keyboard.press('Tab');
  expect(await css(page.getByRole('dialog').getByRole('button', { name: 'Add' }), 'outline-style')).toBe('solid');
});

test('a dialog opened from a menu hands the focus back to its button', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('prism_history', JSON.stringify([{
    id: 'a', status: 'completed', completedAt: '2026-12-20T10:00:00Z', fileSize: 1, filePath: '/v/Alpha.mkv',
    metadata: { title: 'Alpha', duration: 1, thumbnail: '', source: { url: 'https://example.com/a', domain: 'example.com', addedAt: '2026-12-20T10:00:00Z' }, formats: [] },
    settings: { format: null, destination: '/v', filename: 'Alpha', startImmediately: true },
  }])));
  await page.reload();
  const more = page.getByRole('button', { name: 'More actions for Alpha' });
  await more.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: /Trash|Recycle/ }).press('Enter');
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(more).toBeFocused();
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
