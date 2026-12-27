import type { Locator, Page } from '@playwright/test';

/** Choose from one of the app's menus: a button that says what it's on. */
export async function pick(within: Page | Locator, menu: string, choice: string) {
  const button = within.getByRole('button', { name: new RegExp(`^${menu}:`) });
  await button.click();
  await button.page().getByRole('menuitemcheckbox', { name: choice, exact: true }).click();
}
