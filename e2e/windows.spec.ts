import { test, expect, type Page } from '@playwright/test';

// What every dialog does, whatever is in it (ROADMAP, Design language).

async function start(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => {
    sessionStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  });
  await page.goto('/');
}

async function openVideo(page: Page) {
  const box = page.getByPlaceholder(/Paste a video URL/);
  await box.fill('https://youtube.com/watch?v=one');
  await box.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 5000 });
  return { box, dialog };
}

test('it grows downwards, so what was pressed stays under the pointer', async ({ page }) => {
  await start(page, 1200, 800);
  await page.getByRole('button', { name: /^Add/ }).click();
  const dialog = page.getByRole('dialog');
  const links = dialog.getByRole('textbox', { name: 'Links to add' });
  const before = await links.boundingBox();
  const { height } = (await dialog.boundingBox())!;
  await links.fill('https://youtube.com/watch?v=one\nhttps://youtube.com/watch?v=two');
  await expect(dialog.getByRole('radio', { name: 'Audio only' })).toBeVisible();
  expect((await dialog.boundingBox())!.height).toBeGreaterThan(height + 100);
  expect(await links.boundingBox()).toEqual(before);
});

test('with little room, what you open comes into view and the buttons stay', async ({ page }) => {
  await start(page, 900, 600);
  const { dialog } = await openVideo(page);
  const add = dialog.getByRole('button', { name: 'Add to queue' });
  await expect(add).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: 'More options' }).click();
  await expect(dialog.getByRole('switch', { name: /Split/ })).toBeInViewport({ ratio: 1 });
  await expect(add).toBeInViewport({ ratio: 1 });
});

test('closing it hands the keyboard back to the link box', async ({ page }) => {
  await start(page, 1200, 800);
  const { box, dialog } = await openVideo(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(box).toBeFocused();
});
