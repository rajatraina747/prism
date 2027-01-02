import { test, expect, type Page } from '@playwright/test';

// Under the dev-only pseudo-locale every catalog string is accented and
// bracketed (⟦Ðóŵñĺóáďš~~~⟧), so plain English left on screen is a string that
// skipped t(). User data (titles, paths, URLs) and fixed tokens are allowed.
const ALLOWED = [
  /^[\d\s.,:%/·×↑↓—–+\-()≥~…⟦⟧▾▸]*$/, // numbers, units' punctuation
  /^(B|KB|MB|GB|TB|s|m|h|p|ETA)$/,
  /^(Ctrl|Alt|Shift)\+/, // the shortcut modifier off macOS (MOD_KEY)
  /^(\d+p|4K|HDR|SDR|MP3|M4A|OPUS|MKV|MP4|H\.264|HEVC|AV1|VP9)$/i,
  /youtube|https?:|~\/|\/Users\//i,
  /Night Shift|BluRay|x265|magnet:|torrent$|\[[0-9a-f:.]+\]|^[\w.-]+\/[\d.]+/i, // seeded user data, peer addresses, client ids
  /\.(iso|txt|mkv|mp4)$|^udp:|^(tcp|utp)$|\d{4}, \d{1,2}:\d{2}|^\d{1,2} \w{3} \d{4}|^\w{3} \d{1,2}, \d{4}/i, // file names, transports, OS-formatted dates
  /^(qBittorrent|Transmission|libtorrent|Deluge|rqbit|µTorrent) [\d.]+$/, // peer clients
  /^(yt-dlp|ffmpeg|Prism|RainaCorp|rainacorp\.co\.uk|DHT|uTP|UPnP|LSD|PEX|SponsorBlock|IPv4|IPv6|socks5h?|qBittorrent|Transmission|Safari|Chrome|Firefox|Edge|Brave)$/,
];

async function untranslated(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || el.closest('[data-user-content], script, style, svg, input, textarea, select option[value=""]')) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const text = (n.textContent ?? '').trim();
      if (!text || text.includes('⟦') || text.includes('⟧')) continue;
      if (!/[A-Za-z]{2}/.test(text)) continue;
      out.add(text);
    }
    return [...out];
  });
}

const TORRENT = { id: 't1', kind: 'torrent', metadata: { title: 'Night Shift (2016) S01-S06 (1080p BluRay x265)', duration: 0, thumbnail: '', source: { url: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), domain: 'torrent', addedAt: '2026-11-01T10:00:00Z' }, formats: [] },
  settings: { format: null, destination: '~/Downloads/Prism', filename: 'x', startImmediately: true }, status: 'downloading', progress: 80.3, speed: 1782579, uploadSpeed: 193000, eta: 3180, downloadedBytes: 20800000000, totalBytes: 26000000000, retryAttempt: 0, peers: 13, peersSeen: 768, ratio: 0.004, uploadedBytes: 1000 };

// Not started yet, so it can be given everything there is to give.
const HELD = { ...TORRENT, kind: undefined, id: 'h1', status: 'ready', progress: 0, downloadedBytes: 0, metadata: { ...TORRENT.metadata, title: 'Held (1080p BluRay)', duration: 600, source: { ...TORRENT.metadata.source, url: 'https://youtube.com/watch?v=held' } } };

const ROUTES = ['/', '/subscriptions', '/library', '/settings', '/about-window', '/player', '/nowhere'];

test('pseudo-locale: no hard-coded English on the main screens', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('prism_locale', 'pseudo');
    sessionStorage.setItem('prism_splash_seen', '1');
  });
  const found: Record<string, string[]> = {};
  for (const route of ROUTES) {
    await page.goto(route);
    await page.waitForTimeout(400);
    const left = (await untranslated(page)).filter(s => !ALLOWED.some(re => re.test(s)));
    if (left.length) found[route] = left;
  }
  // A running torrent, its row and every tab of its details.
  await page.addInitScript((q) => {
    localStorage.setItem('prism_queue', JSON.stringify(q));
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  }, [TORRENT, HELD]);
  await page.goto('/');
  await page.locator('[aria-label*="Night Shift"]').first().dblclick();
  const detailTabs = page.getByRole('tablist').last().getByRole('tab');
  await expect(detailTabs).toHaveCount(4);
  for (const [i, tab] of ['general', 'files', 'peers', 'trackers'].entries()) {
    await detailTabs.nth(i).click();
    await page.waitForTimeout(250);
    const left = (await untranslated(page)).filter(s => !ALLOWED.some(re => re.test(s)));
    if (left.length) found[`/ details:${tab}`] = left;
  }
  await page.locator('[aria-label*="Held ("]').first().dblclick();
  await expect(page.getByRole('spinbutton')).toBeVisible();
  const held = (await untranslated(page)).filter(s => !ALLOWED.some(re => re.test(s)));
  if (held.length) found['/ details of one that is held'] = held;
  for (const tab of ['downloads', 'speed', 'files', 'torrents', 'network', 'privacy']) {
    await page.goto(`/settings?section=${tab}`);
    await page.waitForTimeout(300);
    const left = (await untranslated(page)).filter(s => !ALLOWED.some(re => re.test(s)));
    if (left.length) found[`/settings?section=${tab}`] = left;
  }
  expect(found).toEqual({});
});

// What the web demo answers with, as a site or a torrent would.
const ANSWERS = /^(Advanced TypeScript|Building Resilient|The Art of|Deep Dive|Kubernetes|React Server|Designing for|Machine Learning|TechConf|DevMaster|CodeCraft|Engineering Daily|DesignLab|ByteSize|Mock Playlist|Ubuntu|SHA256SUMS|Field recordings)|^\d+p\d* · /;

test('pseudo-locale: no hard-coded English in the windows that add something', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('prism_locale', 'pseudo');
    sessionStorage.setItem('prism_splash_seen', '1');
    localStorage.setItem('prism_settings', JSON.stringify({ setupCardDismissed: true, clipboardWatchEnabled: false }));
  });
  // Found by what they are, as their words are what's being looked at.
  const dialog = page.getByRole('dialog');
  const more = dialog.locator('[aria-expanded="false"]:not([aria-haspopup])');
  const links = dialog.locator('textarea').first();
  const found: Record<string, string[]> = {};
  const look = async (window: string) => {
    const left = (await untranslated(page)).filter(s => ![...ALLOWED, ANSWERS].some(re => re.test(s)));
    if (left.length) found[window] = left;
  };
  const get = async (link: string) => {
    await page.goto('/');
    const box = page.locator('main').getByRole('textbox').first();
    await box.fill(link);
    await box.press('Enter');
    await expect(dialog.locator('input').first()).toBeVisible({ timeout: 5000 });
  };
  await get('https://youtube.com/watch?v=one');
  await more.click();
  await look('a video');
  await dialog.getByRole('radio').nth(1).check();
  await look('only its sound');
  await get('https://youtube.com/playlist?list=PL1');
  await more.click();
  await look('a playlist');
  await get(`magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=Ubuntu`);
  await look('a torrent');
  await page.goto('/');
  await expect(page.locator('main').getByRole('textbox').first()).toBeVisible();
  await page.keyboard.press('ControlOrMeta+l');
  await links.fill('https://example.com/a.zip');
  await more.click();
  await look('a file');
  await links.fill('https://youtube.com/watch?v=one\nhttps://youtube.com/watch?v=two');
  await look('several links');
  // Below the options: making a torrent, Cancel, Add.
  await dialog.locator('button:not([aria-label])').nth(-3).click();
  await expect(dialog.getByRole('switch')).toBeVisible();
  await look('making a torrent');
  await dialog.locator('button:not([aria-label])').nth(1).click();
  await dialog.locator('button:not([aria-label])').last().click();
  await expect(dialog.getByRole('switch')).toHaveCount(0);
  await look('a torrent that is made');
  expect(found).toEqual({});
});
