// Regenerates docs/screenshots: the real interface, as it looks once installed,
// filled with Blender's open movies (CC BY) instead of anyone's history.
//
//   npx playwright install webkit   # once: what the Mac app is drawn with
//   npm run dev                     # in another terminal (http://localhost:8080)
//   node scripts/readme-screenshots.mjs
//
// The web demo's stand-in for Rust runs the downloads, so their progress is
// live. Everything else is told it's the app: it has the player ("Play a
// file…", the Play buttons) and no "Demo" next to its name.

import { webkit } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
const OUT = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));

const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();

// YouTube id, title, seconds, height, and its thumbnail if there's no large one.
const FILMS = [
  ['aqz-KE-bpKQ', 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film', 635, 2160],
  ['eRsGyueVLvQ', 'Sintel - Open Movie by Blender Foundation', 888, 1080, 'hqdefault'],
  ['WhWc3b3KhnY', 'Spring - Blender Open Movie', 464, 2160],
  ['_cMxraX_5RE', 'Sprite Fright - Blender Open Movie', 629, 2160],
  ['Y-rmzh0PI3c', 'Cosmos Laundromat - First Cycle. Official Blender Foundation release.', 730, 1080],
  ['UXqq0ZvbOnk', 'CHARGE - Blender Open Movie', 265, 2160],
  ['mN0zPOpADL4', 'Agent 327: Operation Barbershop', 231, 1080],
  ['u9lj-c29dxI', 'WING IT! - Blender Open Movie', 235, 2160],
  ['SkVqJ1SGeL0', 'Caminandes 3: Llamigos', 150, 1080],
  ['PVGeM40dABA', 'Coffee Run - Blender Open Movie', 184, 1080],
  ['pKmSdY56VtY', 'HERO – Blender Grease Pencil Showcase', 237, 1080],
  ['lqiN98z6Dak', 'Glass Half - Blender animated cartoon', 193, 1080],
  ['R6MlUcmOul8', 'Tears of Steel - Blender VFX Open Movie', 734, 1080],
];

const entry = (id, { title, duration = 0, thumbnail = '', url, domain, format = null }, bytes, rest) => ({
  id,
  metadata: { title, duration, thumbnail, source: { url, domain, addedAt: ago(1) }, formats: [] },
  settings: { format, destination: '~/Downloads/Prism', filename: title, startImmediately: true },
  totalBytes: bytes,
  ...rest,
});

function film([id, title, duration, height, thumbnail = 'maxresdefault'], rest) {
  const bytes = duration * (height > 1080 ? 2.4e6 : 0.9e6);
  return entry(id, {
    title, duration, domain: 'youtube.com', url: `https://www.youtube.com/watch?v=${id}`,
    thumbnail: `https://i.ytimg.com/vi/${id}/${thumbnail}.jpg`,
    format: { id, label: `${height}p MP4`, resolution: `${height}p`, container: 'mp4', codec: 'H.264', fileSize: bytes, quality: 'high' },
  }, bytes, rest(bytes, height));
}

const underWay = (progress) => (bytes) => ({ status: 'downloading', progress, downloadedBytes: bytes * progress / 100, speed: 0, eta: 0, retryAttempt: 0 });
const queue = [
  film(FILMS[0], underWay(62)),
  film(FILMS[1], underWay(35)),
  entry('torrent', { title: 'Elephants Dream (2006)', url: `magnet:?xt=urn:btih:${'e'.repeat(40)}`, domain: 'magnet' }, 2.1e9, { kind: 'torrent', ...underWay(48)(2.1e9) }),
];
const history = FILMS.slice(2).map((f, i) => film(f, (bytes, height) => ({
  status: 'completed', completedAt: ago(2 + i * i * 5), fileSize: bytes, actualHeight: height, filePath: `/Prism/${f[0]}.mp4`,
})));

/** Replace text in one of the page's modules, or stop: the pictures would be
 * of the demo without anyone noticing. */
async function rewrite(page, module, from, to) {
  await page.route(`**/src/services/${module}*`, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (!from.test(body)) throw new Error(`${module} no longer has ${from}: update scripts/readme-screenshots.mjs`);
    await route.fulfill({ response, body: body.replace(from, to) });
  });
}

const browser = await webkit.launch();
try {
  for (const theme of ['dark', 'light']) {
    // As big as the window opens.
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2, colorScheme: theme, locale: 'en-GB' });
    page.on('pageerror', (e) => { throw e; });
    await rewrite(page, 'ServiceProvider.tsx', /detectEnvironment\(\) === ['"]tauri['"]/, 'false');
    await rewrite(page, 'mock.ts', /isDemo = true/, 'isDemo = false');
    await page.addInitScript((stored) => {
      sessionStorage.setItem('prism_splash_seen', '1');
      for (const [key, value] of Object.entries(stored)) localStorage.setItem(`prism_${key}`, JSON.stringify(value));
      let id = 0;
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (command) => (command === 'player_available' ? true : command.startsWith('plugin:event') ? ++id : null),
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    }, {
      queue, history,
      settings: { theme, setupCardDismissed: true, clipboardWatchEnabled: false, notificationsEnabled: false, soundEnabled: false, engineAutoCheck: false },
    });

    // The Library is mostly photographs: 3 MB as a PNG.
    for (const [path, file, as] of [['/', `app-${theme}.png`], ['/library', `library-${theme}.jpg`, { type: 'jpeg', quality: 88 }]]) {
      await page.goto(`${BASE}${path}`);
      await page.getByRole('button', { name: /^Play a file/ }).waitFor();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2500); // the pictures, and a few steps of progress
      await page.screenshot({ path: `${OUT}${file}`, ...as });
      console.log(`wrote docs/screenshots/${file}`);
    }
    await page.close();
  }
} finally {
  await browser.close();
}
