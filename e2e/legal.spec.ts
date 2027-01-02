import { test, expect, type Page } from '@playwright/test';

test.beforeEach(({ page }) => page.addInitScript(() => sessionStorage.setItem('prism_splash_seen', '1')));

/** The group of settings a link has landed on. */
const landedOn = (page: Page) => page.evaluate(() => document.activeElement?.closest('section[id]')?.id);

test('the version, release notes and bug reports are in Settings, where the About page leads', async ({ page }) => {
  await page.goto('/about');
  await expect(page).toHaveURL(/\/settings\?section=privacy\/legal$/);
  await expect.poll(() => landedOn(page)).toBe('legal');
  const about = page.getByRole('group', { name: 'About Prism' });
  await expect(about).toBeInViewport({ ratio: 1 });
  const version = (await about.getByText(/^Version /).textContent())!.replace('Version ', '');
  await expect(about.getByRole('link', { name: 'Release notes' })).toHaveAttribute('href', /\/prism\/releases$/);
  await expect(about.getByRole('link', { name: 'Report a bug' })).toHaveAttribute('href', new RegExp(`version=${version.replace(/\./g, '\\.')}$`));
  await page.getByRole('textbox', { name: 'Search settings' }).fill(version);
  await expect(about).toBeVisible();
});

for (const name of ['Privacy policy', 'Terms of service', 'Open source licenses']) {
  test(`${name}: opens from Settings and leads back to where it was`, async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto('/settings?section=privacy');
    await page.getByRole('button', { name }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toHaveClass(/bg-sidebar-accent/);
    // It scrolls by itself: what's only there for screen readers made the
    // window scroll as well.
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
    expect(await page.getByRole('main').evaluate(main => main.scrollHeight > main.clientHeight)).toBe(true);
    await page.getByRole('button', { name: 'Back to Settings' }).click();
    await expect.poll(() => landedOn(page)).toBe('legal');
    await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  });
}

test('can be read and left with the keyboard alone', async ({ page }) => {
  await page.goto('/settings?section=privacy/legal');
  await expect.poll(() => landedOn(page)).toBe('legal');
  await page.getByRole('button', { name: 'Terms of service' }).press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Terms of service');
  const scrolled = () => page.getByRole('main').evaluate(main => main.scrollTop);
  await page.keyboard.press('PageDown');
  await expect.poll(scrolled).toBeGreaterThan(200);
  await page.keyboard.press('Home');
  await expect.poll(scrolled).toBe(0);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Back to Settings' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => landedOn(page)).toBe('legal');
});

// A setting that moves takes the policy's way to it along, or this fails.
test('every setting the privacy policy names is where it says', async ({ page }) => {
  await page.goto('/privacy');
  const links = page.getByRole('main').getByRole('link', { name: /^Settings → / });
  await expect(links.first()).toBeVisible();
  const all = await links.evaluateAll(els => els.map(el => ({ href: el.getAttribute('href')!, way: el.textContent!.split(' → ').slice(1) })));
  expect(all.length).toBeGreaterThan(7);
  for (const [i, { href, way: [tab, group] }] of all.entries()) {
    await page.goto('/privacy');
    await links.nth(i).click();
    await expect(page.getByRole('tab', { selected: true })).toHaveText(tab);
    await expect.poll(() => landedOn(page), href).toBe(href.split('/').at(-1));
    const landed = page.locator(`section#${href.split('/').at(-1)}`);
    await expect(landed).toBeInViewport();
    if (group) await expect(landed).toHaveAccessibleName(group);
  }
});

test('the settings the policy sends you to are open, and stay where you are while you change them', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  // What would move is there at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/privacy');
  await page.getByRole('link', { name: 'Settings → Torrents → Engine' }).click();
  await expect(page.getByRole('region', { name: 'Engine' })).toBeInViewport({ ratio: 1 });
  const dht = page.getByRole('switch', { name: 'DHT' });
  // Its end out of view, where a page that went back to it would show.
  const at = () => page.getByRole('main').evaluate(main => main.scrollTop);
  await page.getByRole('main').evaluate(main => { main.scrollTop -= 120; });
  const before = await at();
  await dht.click();
  await expect(dht).not.toBeChecked();
  expect(await at()).toBe(before);
  await page.getByRole('button', { name: 'Hide advanced settings' }).click();
  await expect(dht).toHaveCount(0);
});
