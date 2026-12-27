import { describe, expect, it } from 'vitest';
import cargo from '../../../../src-tauri/Cargo.toml?raw';
import manifest from '../../../../package.json';
import lock from '../../../../package-lock.json';
import { CREDITS, versions } from '../credits';

const credits = new Map(CREDITS.flatMap(group => group.items).map(credit => [credit.name, credit]));

/** What's credited under another name than its own. */
const AS: [RegExp, string][] = [
  [/^npm:@tauri-apps\/|^cargo:tauri(-plugin-(?!libmpv)|$)/, 'Tauri and its plugins'],
  [/^npm:tauri-plugin-libmpv-api/, 'tauri-plugin-libmpv'],
  [/^npm:@radix-ui\//, 'Radix UI'],
  [/^npm:react(-dom)?$/, 'React'],
  [/^npm:react-router-dom/, 'React Router'],
  [/^npm:lucide-react/, 'Lucide'],
  [/^npm:sonner/, 'Sonner'],
  [/^npm:@tanstack\/react-virtual/, 'TanStack Virtual'],
  [/^npm:@sentry\/react/, 'Sentry SDK for React'],
  [/^cargo:sentry/, 'Sentry SDK for Rust'],
  [/^cargo:librqbit/, 'librqbit'],
  [/^cargo:pgp/, 'rPGP'],
  [/^cargo:rusqlite/, 'rusqlite, with SQLite'],
  [/^cargo:reqwest/, 'reqwest, with rustls'],
  [/^cargo:tokio/, 'Tokio'],
  [/^cargo:serde/, 'Serde'],
  [/^cargo:sha[12]$/, 'RustCrypto hashes'],
  [/^cargo:objc2/, 'objc2'],
  [/^pin:YTDLP/, 'yt-dlp'],
  [/^pin:DENO/, 'Deno'],
  [/^pin:LIBMPV_WRAPPER/, 'libmpv-wrapper'],
  [/^pin:MPV_WINBUILD/, 'mpv, built by zhongfly'],
  [/^pin:BTBN_FFMPEG/, 'FFmpeg, built by BtbN'],
  [/^pin:LCMS2/, 'Little CMS'],
];
const creditedAs = (key: string) => {
  const own = key.replace(/^\w+:/, '').replace(/_/g, ' ');
  const name = AS.find(([pattern]) => pattern.test(key))?.[1] ?? own;
  return credits.get(name) ?? [...credits.values()].find(credit => credit.name.replace(/_/g, ' ').toLowerCase() === name.toLowerCase());
};

/** What Cargo.toml asks for, without what's only for building and testing. */
const crates = cargo.split(/^\[/m)
  .filter(section => /^(target\..+\.)?dependencies\]/.test(section))
  .flatMap(section => [...section.matchAll(/^([\w-]+) = (?:"([\d.]+)"|\{(.*))/gm)]
    .map(([, name, version, rest]) => ({ name, asked: version ?? rest.match(/version = "([\d.]+)"/)?.[1] })));

// The page said React 18 and Vite 5 long after both had moved on, and left
// out libraries whose licenses ask to be named.
describe('the licenses page', () => {
  const ships = [
    ...Object.keys(manifest.dependencies).map(name => `npm:${name}`),
    ...crates.map(crate => `cargo:${crate.name}`),
    ...Object.keys(versions).filter(key => key.startsWith('pin:')),
  ];

  it('names everything that ships', () => {
    expect(ships.length).toBeGreaterThan(80);
    expect(ships.filter(key => !creditedAs(key))).toEqual([]);
  });

  it('knows the version of all but what is several packages', () => {
    expect([...credits.values()].filter(credit => !credit.version).map(credit => credit.name))
      .toEqual(['RustCrypto hashes', 'Radix UI', 'shadcn/ui']);
  });

  it.each(Object.keys(manifest.dependencies))('gives the license %s has', name => {
    const { license } = (lock.packages as Record<string, { license?: string }>)[`node_modules/${name}`];
    expect(creditedAs(`npm:${name}`)!.license.split(' or ').sort()).toEqual(license!.split(' OR ').sort());
  });

  // Some are in the tree at more than one version.
  it.each(crates.filter(crate => crate.asked))('has $name at a version Prism asks for', ({ name, asked }) => {
    const same = asked!.split('.').slice(0, asked!.startsWith('0.') ? 2 : 1).join('.');
    expect(`${versions[`cargo:${name}`]}.`).toMatch(new RegExp(`^${same.replace('.', '\\.')}\\.`));
  });
});
