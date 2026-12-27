<p align="center">
  <img src="public/logo-nobg.webp" alt="Prism" width="120" />
</p>

<h1 align="center">Prism</h1>

<p align="center">
  <strong>Premium media downloader for macOS, Windows, and Linux</strong><br/>
  Download from YouTube, Instagram, TikTok, and 1000+ sites — plus magnet links and <code>.torrent</code> files.<br/>
  Powered by yt-dlp and librqbit.<br/>
  <em>by RainaCorp</em>
</p>

<p align="center">
  <a href="https://github.com/rajatraina747/prism/actions/workflows/ci.yml"><img src="https://github.com/rajatraina747/prism/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/rajatraina747/prism/releases/latest"><img src="https://img.shields.io/github/v/release/rajatraina747/prism?label=latest" alt="Latest Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/rajatraina747/prism" alt="License" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-blue" alt="Platform" />
</p>

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/app-light.png" />
    <img src="docs/screenshots/app-dark.png" alt="Prism's Downloads page: two videos and a torrent under way, and the latest finished ones" width="800" />
  </picture>
</p>
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/library-light.jpg" />
    <img src="docs/screenshots/library-dark.jpg" alt="Prism's Library: a grid of films, each with a Play button" width="800" />
  </picture>
</p>

## Features

### Download

- **One place to add anything** — The Add button (⌘N / ⌘L from any page) takes video links, magnets, `.torrent` files and lists of links; or drop any of them anywhere in the window. Links opened from your browser ask before Prism fetches anything.
- **The quality you pick** — Up to 4K, with a warning if a site delivers less.
- **Audio your way** — The site's original audio untouched, MP3 at 128–320 kbps, M4A, or Opus. Prism shows what the source actually is, so you don't pay for a bigger file that sounds no better.
- **Playlists and batches** — Paste several links at once, or pick the videos you want from a playlist.
- **Smart mode** — Paste a link and it starts, in your usual quality or a preset. Playlists still ask which videos.
- **Presets** — Save a set of download choices under a name, and pick it the next time you add something.
- **Add-time options** — Hold a download, start it at a set time, give it its own speed limit or a when-finished action, clip a video or split it by chapter.
- **Direct downloads** — Plain file links (disk images, archives, documents) download over several connections, resume after a pause or a crash, and can be checked against a SHA-256.
- **Sign-in and age-restricted videos** — Use cookies from Safari, Chrome, Firefox, Edge, or Brave. Prism checks whether the sign-in works, and opens the video in that browser when you need to sign in.
- **Subscriptions** — Watch channels, playlists, and RSS/Atom feeds (podcasts, torrent feeds). New items are queued automatically, filtered by keywords or a title pattern you can preview first.
- **From your browser** — Extensions for Firefox and Chrome/Edge, or a bookmarklet. Copy a video link and Prism offers to fetch it; the menu bar icon has Paste & Download.

### Torrents

- **Magnets and `.torrent` files** — In the same queue as your videos. Pick which files to grab, watch peers and share ratio live, and stop seeding when it's done, at a ratio you set, or never.
- **Create a torrent** — Share a file or folder of your own: Add → Create a torrent… makes the `.torrent` and its magnet link, and shares it if you like. Prism only ever reads the files you share. For people outside your home to connect, your router needs UPnP or a forwarded port.

### Stay in control

- **Downloads page** — Add links and follow what's running on one page. Pause, resume where it left off, retry, reorder by dragging, all from the keyboard if you like. Set how many run at once and how fast.
- **Edit in bulk** — Select several downloads to retry the failed ones, or change their category, labels, start time or speed limit together.
- **Quiet hours** — Hold or throttle downloads, torrents included, during part of the day.
- **Failures that say what to do** — Automatic retries on network trouble, a warning before the disk fills, and a fix offered for sign-in walls, full disks and unwritable folders.
- **Self-updating engine** — Update the bundled yt-dlp from Settings when sites change, no app update needed.

### Watch, keep and convert

- **Built-in player (macOS & Windows)** — Play any download, or any audio or video file on your computer (⌘O, or drop it on the player), powered by embedded mpv: HDR on HDR displays, multichannel audio, subtitle and audio tracks, resume where you left off, Previous/Next through a folder or playlist, frame step, screenshots and A-B loop. Plays files inside torrents while they're still downloading. On a Mac, open video and audio from Finder with Open With → Prism.
- **Library** — A searchable poster grid of everything you've downloaded, with your totals and download speed over time. Stays fast with thousands of entries, and helps you find files that have moved.
- **Convert** — Turn finished downloads, or any video or audio file you pick, into MP4 (H.264 or HEVC), MP3, M4A or Opus. Shrink to a picture size or a file size, or trim. Uses your hardware encoder where there is one, and keeps the original.
- **Plays on your iPhone** — On a Mac, the few downloads QuickTime, iMessage and iOS can't open (VP9/AV1, Opus) are re-encoded to H.264/AAC automatically (Settings → Downloads).
- **Rich media files** — Thumbnails, metadata, and chapter markers embedded, and SponsorBlock to mark or cut sponsor segments.

### Private by design

- **Privacy-first** — All data stays on your machine. No accounts, no telemetry, no tracking. Crash reporting is off unless you turn it on, and contains no personal data or download history.
- **Native apps** for macOS (Apple Silicon), Windows and Linux, with signed updates, in dark and light.

See [ROADMAP.md](ROADMAP.md) for what's next, how releases work and the security model.

## Requirements

**ffmpeg** is needed for anything beyond a plain single-stream download: merging separate video and
audio streams (every YouTube quality above 720p), audio extraction (MP3/M4A/Opus), the embedded
thumbnails/metadata/chapters, SponsorBlock, and the MP4 remux.

**It ships with Prism on every platform** — an LGPL build, pinned by checksum, and used in
preference to anything already on your machine, so a download behaves the same everywhere and
doesn't depend on what happens to be installed. macOS gets the toolchain Prism builds itself from
pinned sources; Windows and Linux get BtbN's LGPL builds of the same ffmpeg branch.

yt-dlp, Deno and the player's libmpv are bundled too. **Nothing needs installing.**

## Download

**macOS (Apple Silicon) — Homebrew:**

```sh
brew install --cask rajatraina747/prism/prism-downloader
```

Use the full name. Homebrew's own catalogue has a different app called
`prism` (GraphPad Prism), and a bare `brew install --cask prism` or
`brew upgrade --cask prism` installs that instead. To update:
`brew upgrade --cask rajatraina747/prism/prism-downloader`, or
**Settings → General → Updates** inside Prism.

Or get the latest release for your platform:

| Platform | Download |
|----------|----------|
| macOS 13.3 or later (Apple Silicon) | [Prism.dmg](https://github.com/rajatraina747/prism/releases/latest) |
| Windows | [Prism-setup.exe](https://github.com/rajatraina747/prism/releases/latest) |
| Linux | [AppImage / deb / rpm](https://github.com/rajatraina747/prism/releases/latest) |
| Web Demo | [Try in your browser](https://rajatraina747.github.io/prism/) |

> **macOS note:** Prism is signed but not notarized (no paid Apple developer account), so macOS
> shows "Apple could not verify Prism is free of malware" the first time. On **macOS 15 and later**
> the right-click → Open trick no longer works: open the app once, then go to
> **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. Or, from a terminal:
>
> ```sh
> xattr -dr com.apple.quarantine /Applications/Prism.app
> ```
>
> The Homebrew cask above avoids the dialog on most setups. In-app updates carry the same signature,
> so this only happens on first install.
>
> **Windows note:** Windows may show a SmartScreen warning — click "More info" then "Run anyway".

## Send to Prism from your browser

Prism registers the `prism://` URL scheme, and there are two ways to use it:

**Browser extension (Firefox, Chrome, Edge)** — a toolbar button and right-click
menu ("Download this page/link in Prism"). Each release attaches both builds
(`prism-downloader-firefox-*.zip`, `prism-downloader-chromium-*.zip`); build and
install steps are in [extension/README.md](extension/README.md).

**Bookmarklet (any browser)** — save this to your bookmarks bar, then click it
on any video page:

```
javascript:location.href='prism://add?url='+encodeURIComponent(location.href)
```

Either way, Prism opens (or comes to the front), fetches the video, and shows the quality picker.

**Magnet & .torrent links** — Prism registers as a handler for `magnet:` links
and `.torrent` files. After installing, set Prism as your default in your OS's
default-apps settings (an existing client like µTorrent keeps the default until
you change it), then clicking a magnet on a torrent site opens Prism with the
file picker. You can also just paste a magnet into the URL box any time.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, TypeScript 6, Tailwind CSS 4, shadcn/ui |
| Desktop | Tauri v2 (Rust backend) |
| Download Engines | yt-dlp + Deno (bundled) · librqbit (embedded BitTorrent) |
| Build | Vite 8 |

## Development

You need Node 22 or later and Rust. Fetch the [bundled binaries](#bundled-binaries-yt-dlp-deno-libmpv)
once before starting the desktop app. Setting up a Windows machine, the checks to run and the code's
rules are in [ROADMAP.md → Developing](ROADMAP.md#developing).

```bash
# Install dependencies
npm ci

# Start web dev server (mock downloads)
npm run dev

# Start Tauri desktop app
npm run dev:tauri

# Run tests
npm test                 # unit & component (Vitest)
npx playwright test      # end-to-end against the web demo
cd src-tauri && cargo test --lib

# Regenerate the README screenshots (with `npm run dev` running)
node scripts/readme-screenshots.mjs

# Production build (desktop)
npm run build:tauri
```

### Bundled binaries (yt-dlp, Deno, libmpv)

Every third-party binary that ships inside a release is pinned by version **and SHA-256** in
[`scripts/sidecars.lock`](scripts/sidecars.lock). Fetch them (verified) with:

```bash
scripts/fetch-sidecars.sh macos            # or windows / linux
scripts/fetch-sidecars.sh macos --player   # also assembles the embedded player's libmpv tree
```

CI uses the same script, so a release can never pick up an unverified "latest" build. To move to newer
upstream releases, run `scripts/update-sidecars.sh`, review the lockfile diff, and commit.

Releasing, and the updater signing key, are covered in [ROADMAP.md → Releasing](ROADMAP.md#releasing).

## Security

Found a security issue? Please **don't open a public issue**. Report it privately:
**[Report a vulnerability](https://github.com/rajatraina747/prism/security/advisories/new)**.
Include the Prism version (Settings → Privacy & advanced → About & legal), your OS, what an attacker can do and what they
need first (a web page, a crafted `.torrent`, local access…), and steps to reproduce. You'll
hear back within a week. Only the latest release gets fixes; Prism updates itself from
Settings → General → Updates. Problems in yt-dlp, librqbit, mpv or Tauri themselves belong upstream.

## Project Structure

```
src/                # The interface (React)
├── components/     # add, queue, library, subscriptions, media-details, convert, layout, common, ui
├── pages/          # Queue (the Downloads page), Library, Player, Subscriptions, Settings, …
├── stores/         # State and its rules: queue, history, settings, subscriptions, presets, …
├── services/       # Talks to the desktop app, or to a mock in the web demo
├── locales/en/     # Every piece of text
└── hooks/ lib/ types/ test/

src-tauri/          # The desktop app (Rust)
├── src/            # Queue, engines (yt-dlp, torrents, direct downloads), player, updater
├── capabilities/   # Which commands each window may call
├── vendor/         # Patched copy of the mpv plugin
├── binaries/ ytdlp/ lib/   # Bundled Deno, yt-dlp and libmpv (fetched, not in git)
└── icons/

extension/          # Browser extension for Firefox, Chrome and Edge
e2e/                # Browser tests against the web demo
scripts/            # Bundled-binary pins, media toolchain, extension build, screenshots
```

## License

Prism's source code is [MIT](LICENSE) — Copyright 2025-2026 RainaCorp.

The **release builds** also contain third-party software under its own licenses: yt-dlp (its release
builds are GPL-3.0-or-later as a whole), Deno (MIT), librqbit (Apache-2.0), and the embedded player's
libraries. Both desktop builds use an **LGPL** mpv and FFmpeg — macOS from the toolchain Prism builds
itself from pinned sources (`scripts/build-media-macos.sh`, `scripts/toolchain.lock`), Windows from
zhongfly's LGPL build — so no GPL codec (x264, x265, Rubber Band) is linked into either. The build
refuses to publish if one appears.

As the LGPL requires, the corresponding source for the macOS libraries is published beside the
binaries on the `media-toolchain-*` release pinned in `scripts/sidecars.lock`: every upstream
tarball byte for byte, together with the script that patches and builds them. Their license texts
ship inside the Mac app, in `Contents/Resources/lib/licenses`. What Prism is built with is listed
under Settings → Privacy & advanced → About & legal → Open source licenses, with the version and
license of each.

---

<p align="center">
  Built with care by <strong>RainaCorp</strong>
</p>
