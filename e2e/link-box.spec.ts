import { test, expect } from '@playwright/test';

test.describe('Link box', () => {
  test('shows URL input', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByPlaceholder(/Paste a video URL/i)).toBeVisible();
  });

  test('offers Paste while empty, and Fetch or a fresh start once there is a link', async ({ page }) => {
    await page.goto('/');
    const box = page.getByPlaceholder(/Paste a video URL/i);
    const paste = page.getByRole('button', { name: 'Paste' });
    const fetch = page.getByRole('button', { name: 'Fetch' });
    await expect(paste).toBeVisible();
    await expect(fetch).toHaveCount(0);
    await box.fill('https://youtube.com/watch?v=test');
    await expect(fetch).toBeEnabled();
    await expect(paste).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear the link' }).click();
    await expect(box).toHaveValue('');
    await expect(box).toBeFocused();
  });

  test('submitting a URL shows the media details modal', async ({ page }) => {
    await page.goto('/');
    await page.getByPlaceholder(/Paste a video URL/i).fill('https://youtube.com/watch?v=test');
    await page.getByRole('button', { name: 'Fetch' }).click();

    // Wait for the mock service to parse (800-2000ms)
    await expect(page.getByText(/Add to Queue/i)).toBeVisible({ timeout: 5000 });
  });

  test('Enter on a video that is in a playlist asks which of the two', async ({ page }) => {
    await page.goto('/');
    const box = page.getByPlaceholder(/Paste a video URL/i);
    await box.fill('https://www.youtube.com/watch?v=abc&list=PL123');
    await box.press('Enter');
    const question = page.getByRole('dialog', { name: 'This link is part of a playlist' });
    // It used to be answered by the same press of the key, and was closing by now.
    await expect(question).toHaveAttribute('data-state', 'open');
    const justThis = question.getByRole('button', { name: 'Just this video' });
    await expect(justThis).toBeFocused();
    await justThis.press('Enter');
    await expect(question).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Add to queue/i })).toBeVisible({ timeout: 5000 });
  });

  test('audio only offers the audio quality, with the source and what a choice does', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('prism_splash_seen', '1'));
    await page.goto('/');
    await page.getByPlaceholder(/Paste a video URL/i).fill('https://youtube.com/watch?v=audio');
    await page.getByRole('button', { name: 'Fetch' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Audio only' }).click({ timeout: 5000 });

    const select = dialog.getByLabel('Audio quality');
    await expect(select).toHaveValue('mp3-v0');
    await expect(dialog.getByText('Source: Opus 141 kbps')).toBeVisible();
    await select.selectOption('mp3-320');
    await expect(dialog.getByText('Bigger file, same sound: the source is only 141 kbps.')).toBeVisible();
    await select.selectOption('original');
    await expect(dialog.getByText(/Keeps the site's own audio/)).toBeVisible();

    await dialog.getByRole('button', { name: /Add to queue/i }).click();
    const items = await page.evaluate(() => JSON.parse(localStorage.getItem('prism_queue') ?? '[]'));
    expect(items.at(-1).settings).toMatchObject({ audioOnly: true, audioQuality: 'original' });
  });
});
