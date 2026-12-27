import { test, expect } from '@playwright/test';

test.describe('Navigation', () => {
  test('opens on Downloads, with the link box', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toContainText('Downloads');
    await expect(page.getByPlaceholder(/Paste a video URL/i)).toBeVisible();
  });

  test('navigates back to Downloads', async ({ page }) => {
    await page.goto('/library');
    await page.click('a[href="/"]');
    await expect(page.locator('h1')).toContainText('Downloads');
  });

  test('the old Transfers address opens Downloads', async ({ page }) => {
    await page.goto('/queue');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('h1')).toContainText('Downloads');
  });

  test('navigates to Library page', async ({ page }) => {
    await page.goto('/');
    await page.click('a[href="/library"]');
    await expect(page.locator('h1')).toContainText('Library');
  });

  test('old routes redirect to Library', async ({ page }) => {
    for (const old of ['/downloads', '/failed', '/history']) {
      await page.goto(old);
      await expect(page.locator('h1')).toContainText('Library');
    }
  });

  test('navigates to Settings page', async ({ page }) => {
    await page.goto('/');
    await page.click('a[href="/settings"]');
    await expect(page.locator('h1')).toContainText('Settings');
  });

  test('says so when there is no such page, and leads back', async ({ page }) => {
    await page.goto('/nonexistent');
    await expect(page.locator('h1')).toHaveText("This page doesn't exist");
    await expect(page.getByText("There's nothing at /nonexistent")).toBeVisible();
    await page.getByRole('button', { name: 'Back to Downloads' }).click();
    await expect(page.locator('h1')).toHaveText('Downloads');
  });

  test('sidebar shows active state for current route', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.locator('a[href="/settings"]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('aside a[aria-current]')).toHaveCount(1);
  });
});
