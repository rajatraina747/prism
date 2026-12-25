# Prism — roadmap and project notes

The one working document for Prism: where things stand, what's next, how to
release, and the rules the code follows. `README.md` is the public page and
`RELEASE_NOTES.md` is the next release's notes (the release workflow reads it
verbatim). Everything else lives here.

Older reviews, audits and test plans (July–November 2026) were folded in on
2026-11-05. Their text is still in git; see [History](#history). Code comments
such as `REVIEW 2026-09-26 M4` refer to findings in those reviews.

---

## Status

- **Latest release:** v2.11.0: Smart mode, making and sharing your own
  torrents, and fixes for the frozen player and the Paste button crash.
  Earlier releases are summarised in [History](#history).
- **Not tried by hand yet:** the Convert dialog, Locate, Check sign-in with a
  signed-in browser, the torrent limit with real torrents, and converting on
  Windows or Linux.

Last full review: **2026-12-23**, of code, screens, performance, dependencies
and housekeeping. No High or Critical findings. Rust still owns every trust
decision, each window has only its own commands, and mpv is locked down. The
new code since 2026-11-05 (player queue, Recent files, Open With, About
window, private-network guard, audio picker, i18n) follows the same rules.
Measured in the web demo: 500 queued items and 2,000 Library entries scroll
with no long tasks (details under Performance).

---

## Next up

### Before 2.7.1

From the 2026-12-23 review. The audit gates went in with #49.

- [x] **`cargo audit` fails.** Six advisories have fixes: serde_json ×3 (one
  is a stack overflow on untrusted input), url, cookie and quinn-udp. Updated
  in `Cargo.lock`. RUSTSEC-2026-0620 (curve25519-dalek, via pgp) is ignored in
  `.cargo/audit.toml`, with the reason written there: the AVX-512 code builds
  only on nightly, and the one key Prism verifies is RSA.
- [x] **`npm audit --audit-level=high` fails** on react-router 7.18.4. Its two
  advisories are server-side rendering and the turbo-stream data loader,
  neither of which this client-only app uses, but the gate fails anyway. Now
  7.18.8, and postcss-selector-parser is at 6.1.6.
- [x] **Fix the Windows port-test flake.** Run 42991523710 (main, 2026-11-11)
  failed `a_port_held_on_one_address_counts_as_taken` and
  `a_stopped_session_frees_its_port_for_the_next` together. The PR run of the
  same code passed. Both tests take an ephemeral port, let it go, and expect it
  still to be theirs. Retry on a fresh port, or hold it until the engine binds.
  Don't `#[ignore]` them: they guard the 2026-09-26 qBittorrent bug.
  Cause: `port_in_use_elsewhere` checks UDP too, and the tests only made sure
  the TCP port was free; other tests' DHT and uTP sockets held the UDP twin.
  `free_port()` now finds a port free on both, and each test retries on a
  fresh one if something grabs it in between.
- [x] **Repin yt-dlp and Deno.** The bundled yt-dlp is 2026.08.19; upstream is
  at 2026.12.12. Automatic engine updates are off by default, so a new install
  starts with a four-month-old engine until the user presses Update. Deno is
  at v2.9.6; upstream is at v2.9.10. Run `scripts/update-sidecars.sh`. If the
  media pins move too, run `scripts/mirror-media.sh` (BtbN has already deleted
  `autobuild-2026-11-01`, so builds rely on the mirror). Done: yt-dlp
  2026.12.12 and Deno v2.9.10. The media pins stay put, so there's no new
  mirror. The macOS build listed a real YouTube video's formats with Deno.
- [x] **README for 2.7.1.** "Audio your way: MP3, M4A, or Opus" predates the
  picker: say Original plus the MP3 rates. Done, plus a line for add-time
  options.

### Bugs and robustness (review 2026-12-23)

- [x] **Sign-in problems only showed up as failed downloads.** Settings has
  "Check sign-in", which asks YouTube through the chosen browser and says
  which of these it is: signed in, signed out, blocked by the system, locked,
  in use, no cookies, or no answer (`sign_in.rs`). A blocked store on a Mac
  gets a button to Full Disk Access. Back from signing in, everything on that
  site that failed for want of it can be retried at once.
- [x] **A sign-in wall led nowhere if the cookie browser wasn't signed in**
  (reported 2026-12-23). With Browser cookies on Chrome but YouTube only
  signed in elsewhere, Prism just said to choose a browser. It now opens the
  video in that browser (`browsers.rs`) from the failed row, the Add box and
  the failure toast, and Settings has "Open YouTube in Chrome" beside the
  choice.
- [x] **A failed subscription check didn't say why** (reported 2026-12-23).
  Rust's error object was neither a string nor an `Error`, so every reason
  read "Check failed". The cause here was Safari's cookies without Full Disk
  Access, which was also misread as a sign-in wall: it has its own code now
  (`cookies_blocked`). Lists saved as "Playlist (286 videos)" take their real
  name at the next check.
- [x] **More torrents ran than the limit allowed** (reported 2026-12-23).
  With 3 allowed, a 4th and 5th started after a few minutes. A torrent
  stops holding a slot when it's slow (qBittorrent's "don't count slow
  torrents"), but slow meant the speed at that instant: librqbit averages
  over 5 seconds, healthy torrents go quiet that long all the time, and the
  start check runs every second. The engine now counts `slowSecs`: five
  minutes in a row under 1 KB/s, not counting file checks. A magnet that
  never reports (no metadata yet) still frees its slot after five minutes.
- [x] **The player froze on its first frame after busy torrents** (reported
  2026-12-25, 2.10.0, but as old as the player). macOS allows an app 256 open
  files, and three torrents used them all. Audio first set up in that state
  stays broken until the app restarts, and the video waits for the audio clock.
  Reproduced outside Prism. `file_limit.rs` raises the limit at launch.
- [x] **The Paste button could crash the app** (2.10.0, macOS 27.4 beta,
  2026-12-26). It was the one place that read the clipboard through the page
  (`navigator.clipboard`), so WebKit put up its own "Paste" bubble and crashed
  looking up that word. Prism had also run out of open files that session,
  which may be why the lookup failed; not proven. The button now uses the
  native reader, like the rest of Prism.
- [x] **Files opened together from different folders lost track.** Resume
  positions, sibling subtitles and Recent files stayed on the first.
  `PlayerState` now remembers the opened-together list, and
  `player_now_playing` follows mpv to anything on it.
- [x] **A folder playlist plays files Prism didn't download.** Kept on purpose
  (Rajat, 2026-12-24): it suits a season of episodes. See Security model.
- [x] **A failed start left a spinner forever.** The window now says what
  went wrong and has Try again.
- [x] **The page's own saves weren't flushed on quit.** Every deliberate Quit
  (and an update) now asks the page to save and waits up to 1.5 s for it
  (`lifecycle::quit_now`, `lib/pending-saves.ts`). Logging out or shutting
  down the computer still ends Prism without asking.
- [x] **The web demo's `/player` threw.** It says the player is part of the
  desktop app.
- [x] **Behind a LAN proxy Prism's setting doesn't know about** (`HTTPS_PROXY`
  naming `proxy.lan`), `PublicOnlyResolver` did refuse the proxy's own name,
  so every public file link and feed failed. That one name is now let through,
  asked of the code reqwest itself uses. The filter stays on for the rest
  (`NO_PROXY` hosts connect directly), and a site still can't redirect there.

### Interface (review 2026-12-23)

From screenshots of every page at 1200×800 and 900×600 in both themes.

- [x] **One date format.** "Dec 23, 2026" everywhere, from `lib/datetime.ts`.
- [x] **Sentence case, as the vocabulary rule says**, for the status chip,
  section labels and buttons. Page names (Privacy Policy) and the Mac menu
  keep their capitals. The Settings subtitle is gone.
- [x] **Transfer rows line up.** Percent, size, speed and ETA come first, in
  fixed widths; what differs per row (quality, peers) comes after.
- [x] **Library cards.** No empty strip (`GRID_CARD_HEIGHT` 214). A card leads
  with a labelled Play or Open, then folder and Convert, with the rest named
  under More. List rows keep every button.
- [x] **Selecting in the Library shifted the grid.** The selection bar now
  sticks to the bottom of the window. (`.page-container` no longer has its own
  `overflow`, which had stopped anything inside from sticking.)
- [x] **Small click targets** (under 24 px, WCAG 2.2 2.5.8): every dialog's
  close button, and "Back to Settings".
- [x] **Collapsed sidebar** (under 1000 px): the counts sit clear of the icons.

### Performance (review 2026-12-23)

Measured in the web demo (a dev build, so a packaged build is faster), at
1200×800. With 500 queued items: first paint at 420 ms, three long tasks while
loading (99 ms at worst), none while scrolling, about 735 DOM nodes. With a
2,000-entry Library: 524 ms, 56 ms at worst, none while scrolling.
Virtualization holds, and progress events are batched every 250 ms in Rust.
"Progress in its own store" stays shelved.

- [x] **The demo's mock service loaded with the desktop app.** It's its own
  chunk now, fetched only by the web demo. (`services/index.ts` re-exported it
  until the Vite 8 upgrade, whose warning caught that.)
- [x] **A pointless dynamic import** of `@/lib/nav-bus`, which Vite warned
  about on every build.

### Dependencies (review 2026-12-23)

Upgrade only to versions at least two weeks old, one major per commit.

- [x] **Vite 5 → 8 and Vitest 3 → 5**, together because each needs the other,
  with `@vitejs/plugin-react` in place of the SWC one. This drops the old
  esbuild that let websites read the dev server. 36 screens compared before
  and after: no visible change.
- [x] **ESLint 9 → 10, jest-dom 6 → 8, sonner 1 → 2, lucide-react 0.462 → 1.x,
  i18next 26 → 27, @sentry/react 10 → 11.** The React Compiler lint rules that
  object to refs kept for long-lived callbacks are off. Crash reports now
  come from an allowlist of integrations, and a test reads what the real SDK
  would send. The licences page is tested against package.json.
- [x] **Tailwind 3 → 4, tailwind-merge 2 → 3.** The theme lives in
  `src/index.css`; there is no tailwind.config.ts. It needs Safari 16.4, so
  the app now asks for macOS 13.3 (ffmpeg and mpv already needed 13.0).
  Every screen, menu and dialog was compared in WebKit and Chromium. One
  visible change: selected items have the faint tint `bg-primary/12` always
  asked for, which Tailwind 3 had no `/12` for.
- [x] **TypeScript 5.8 → 6.0.** It can't go to 7 yet: typescript-eslint
  (8.77) only accepts TypeScript below 6.1.
- [ ] **TypeScript 6 → 7**, once typescript-eslint supports it.
- [x] **Tauri 2.12 → 2.13** (npm and crates together), its plugins, Radix,
  @tanstack/react-virtual and the other minors. Compared in 28 screens: no
  visible change.
- [x] **pgp 0.20 → 0.22.** The signature test against yt-dlp's real
  `SHA2-256SUMS.sig` passes.
- [ ] **pgp 0.22 → 0.23**, out 2026-12-19, so from January. It should drop the
  curve25519-dalek ignore in `.cargo/audit.toml`; check the rsa and
  crypto-bigint ones too.

### Hygiene

- [ ] About window on Windows and Linux, which can't be run from this Mac
  (added in 2.6.4).
- [x] Files still named after the Dashboard, which merged into Downloads in
  2.5.1: the link box and setup card are in `components/add/`, and their browser
  tests in `e2e/link-box.spec.ts`.
- [x] Clean up the remote branches. Everything merged into main is deleted.

### Player

- [ ] **"Open with" on Windows, without claiming the default.** Register under
  `OpenWithProgids` with an NSIS hook instead of `fileAssociations`. Arguments
  are already handled.
- [ ] **Linux player.** Measure the effort before promising it.
- [ ] Subtitle search (OpenSubtitles, user's own API key). Low priority.

### 2.7

Agreed 2026-11-11, in this order. The rest ship as 2.7.x or one 2.7.1,
decided after 2.7.0.

- [x] **2.7.0 i18n scaffold.** Released 2026-11-11. How it works is under
  [Developing → Text and translation](#text-and-translation).
- [x] **Audio quality picker** (#48, 2.7.1).
  - Original (no re-encode), MP3 V0/320/256/192/128, M4A, Opus. Per download
    in the details dialog and the batch/playlist options; Settings holds the
    default (`audioQuality`, settings version 2; `audioFormat` migrates and is
    left in the file for older builds). Fixed per item when queued.
  - Rust whitelists the names (`src-tauri/src/audio.rs`) and builds the
    yt-dlp arguments there. Original is `-x` alone, which only remuxes.
  - The dialog shows the source yt-dlp would take: "Source: Opus 106 kbps".
    A fixed MP3 rate well above it says "Bigger file, same sound".
  - Not done: per-subscription audio quality (subscriptions use the setting),
    and the source line describes the original track, not a chosen dub.
- [x] **Add-time options:** hold, start after, when it finishes, speed
  limit, clip and split by chapter, checksum. A "More options" panel in the
  Add sheet, the batch and playlist choices, and the details dialog's
  Advanced settings. `applyAddOptions` (`stores/build-item.ts`) puts each
  only where it means something. Per-item speed limits are read when the
  item starts, and quiet hours keep the slower of the two.
- [x] **Bulk retry and edit; per-item speed limit** (#54). Selecting several downloads adds Retry (failed
  ones only) and Edit…: category, labels (add or remove), when it finishes,
  start after, speed limit, each "Leave as is" until set. `bulkEditPlan`
  (`stores/bulk-edit.ts`) runs each change through the reducer's own guards,
  so the dialog says "Applies to 2 of 5" when some can't take it, and
  `changeItems` folds an item's changes into one update. The detail panel
  edits one download's speed limit (not while it runs: read at start).
- [x] **Custom presets** (#55). A Preset menu and "Save as
  preset" in the batch and playlist choices and the details dialog; Settings
  → Downloads renames and removes them. A preset holds video or audio, the
  quality, hold, when it finishes and the speed limit, never a clip,
  checksum or start time. `stores/presets.ts` has the rules and drops
  malformed ones, since backups carry them. Not offered when only torrents
  or file links are added.

### Features (later, roughly in order)

- [x] **Convert, in the app.** The engine had been there since 2.3.6 with no
  button. Library rows, a selection, a torrent's files and "Convert files…"
  (any file picked in Rust's dialog) open `ConvertDialog`. Choices: six
  formats, a smaller picture, a file-size limit, a trim. It runs as a queue
  item (`stores/convert.ts`, `convert.rs`), and the original is kept.
  - A size limit sets the bitrates and, when they get thin, the picture size;
    an attempt that still comes out over is redone lower, up to three times.
  - When it can't go to plan: a folder that can't be written to → the
    download folder; subtitles MP4 can't hold → converted without them; an
    unreadable file → every format is offered; no ffmpeg → the dialog says so.
  - Dropped files can't be converted: the webview hides their paths. The
    message says where to go instead.
- [x] **Free-space forecast.** Downloads warns when what is queued and running
  won't fit on a disk, before it fills (`stores/disk-forecast.ts`,
  `disk_space`). It counts what's left of each download plus one copy of the
  largest video, which joining picture and sound needs for a moment. Paused
  and held downloads don't count; ones with no size yet are said to be missing.
  Not covered: the disk "Move completed" sends files to.
- [x] **Missing files and unwritable folders.** A missing Library row offers
  Locate… (`locate_download`: a Rust picker, same kind of file only, recorded
  in the ledger; a drive outside home becomes an allowed folder) and Download
  again. A download that failed because its folder can't be written to or the
  disk is full offers "Choose another folder…", then to use it for all. Not
  done: locating a multi-file torrent's folder.
- [ ] Sequential "watch while downloading" per torrent. librqbit has no piece
  priorities yet; the stream already prioritizes what it reads.
- [x] Copy magnet / source link from the Library row menu, for failed and
  missing entries too.
- [x] Subscriptions: a per-feed regex filter and a dry run ("Preview these rules").
  The pattern narrows the keywords, runs in Rust (so it cannot hang), and a
  broken one fails the check before anything is marked seen.
- [x] A video the queue refuses (a download folder Prism isn't allowed to write
  to) stays unseen, so its subscription tries it again.
- [x] Speed history chart (24h/7d) in the Library's Activity strip. Rust notes
  the queue's speed in 15-minute buckets (speed.rs) and keeps 7 days.
- [ ] Capture for unsupported pages (a webview that sniffs media requests).
- [ ] Safari Web Extension (free to build, needs Xcode).
- [ ] Optional LAN web UI: off by default, token-guarded.
- [x] Torrent creation (Add downloads → Create a torrent…): a file or folder,
  with trackers and private if wanted, then save the .torrent, copy its magnet
  or share it (`make_torrent.rs`). Shared files are the user's, so the engine
  gets a storage that can only read (`own_files.rs`): nothing Prism does can
  change, move or delete them, and they aren't listed in the Library. Each
  launch reads them again in full before sharing, since the engine's saved
  state would bring them back with a storage that writes.
- [x] A magnet shared on the same network (or the same computer) is found by
  asking for it (`lookup` in torrent.rs); librqbit's lookup only listens.
- [ ] Say whether people outside can reach a share. With no UPnP on the router
  and no forwarded port they mostly can't, and nothing tells the user.
- [ ] librqbit 9 also tells the session's extra trackers about a private
  torrent that has one tracker of its own. Prism refuses to share a private
  torrent it made while extra trackers are set; one added from elsewhere isn't
  covered.
- [x] Smart mode: links start without the details dialog, as video or audio at
  the default quality, or by a preset (`stores/smart-mode.ts`). It settles how,
  never what: playlists still ask which videos (one after another when several
  links hold some), a torrent on its own which files, and a link from outside
  Prism still needs an OK. A video downloaded before asks too.
- [ ] Progress in its own store. Profile a busy queue first; it may not be
  worth it.

### Waiting on someone else

- [ ] Firefox Add-ons and Edge Add-ons submission: needs Rajat's accounts. Steps
  are in `extension/README.md`.
- [ ] winget manifest: once there are Windows users.
- [ ] librqbit 9 has no API for: per-tracker status, adding trackers to a
  running torrent, sequential download or piece priorities, availability,
  moving a torrent, per-torrent limits after add, encryption. The UI says so
  rather than faking it. Upstream PRs only; they never block a release.
- [ ] Sparse/preallocated file control: only if users ask.

### Deliberately not doing

- Paid Apple notarization: ad-hoc signing plus the Homebrew cask instead.
- A custom download engine: yt-dlp is the moat.
- Premium-host accounts à la JDownloader.
- Mobile.

---

## Releasing

1. **Bump the version** in `package.json`, `package-lock.json` (top two
   entries), `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and
   `src-tauri/Cargo.lock`. Write `RELEASE_NOTES.md`.
2. **Branch and PR** (`hotfix/X.Y.Z` or a feature branch). Merge once CI is green.
3. **Tag on main:** `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. **Approve the build.** The three build jobs wait on the `release`
   environment. Approve it under **Review deployments**. A run takes about 17
   minutes.
5. **Check the draft before publishing:**
   - 16 assets.
   - `latest.json` has 9 platforms.
   - Every signature carries key ID `39f3e4ae0ac6fafb`:
     ```sh
     gh release download vX.Y.Z -p latest.json
     python3 -c "import json,base64; d=json.load(open('latest.json')); print({base64.b64decode(base64.b64decode(v['signature']).decode().splitlines()[1])[2:10].hex() for v in d['platforms'].values()})"
     ```
6. **Publish:** `gh release edit vX.Y.Z --draft=false --latest`. Until then, the
   release is a draft and the in-app updater won't see it.
7. **Bump the cask.** In `rajatraina747/homebrew-prism`, edit
   `Casks/prism-downloader.rb`: set `version`, and `sha256` to the
   `shasum -a 256` of `Prism_X.Y.Z_aarch64.dmg`.

### When GitHub has no Mac runner

As for 2.8.0. Cancel the Mac job, then build at the tag, in a separate worktree:

1. `npm ci`, then `scripts/fetch-sidecars.sh macos --player`.
2. `CI=true CARGO_PROFILE_RELEASE_STRIP=false APPLE_SIGNING_IDENTITY=- npx
   tauri build` (macOS 27's `strip` breaks the compiler's plug-ins), with
   `TAURI_SIGNING_PRIVATE_KEY` and its password set as below. Without
   `RUSTFLAGS="--remap-path-prefix …"` and `CFLAGS`/`CXXFLAGS`
   `-ffile-prefix-map=…` for the home folder and the worktree, their paths end
   up in the app: check with `strings`.
3. `node scripts/build-extension.mjs`.
4. Rename the updater archive to `Prism_aarch64.app.tar.gz` (and its `.sig`),
   and add `darwin-aarch64` and `darwin-aarch64-app` to `latest.json`.
5. Upload to the draft, compare each asset's digest on GitHub with the local
   `sha256`, then carry on from step 5 above.

Crash reporting is off in such a build: `SENTRY_DSN` lives only on GitHub.

### The signing key

The updater installs only what verifies against the minisign public key in
`tauri.conf.json` (`plugins.updater.pubkey`). Whoever holds the private key can
push code to every installed copy.

| What | Where |
|---|---|
| Private key | GitHub → Environments → `release` → secret `TAURI_SIGNING_PRIVATE_KEY`. No repo-level copy. |
| Local copy | `~/.tauri/prism.key` on Rajat's Mac. Keep an offline backup too. If both are lost, no update can ever verify again. |
| Password | None. It would sit in the same environment as the key and add nothing (decided 2026-09-26). |
| Protection | The `release` environment needs Rajat's approval and allows `v*` tags only. A tag ruleset stops anyone but admins creating or moving `v*` tags. |

- **Yearly check:** the backup's `.pub` must match:
  ```sh
  [ "$(cat prism.key.pub)" = "$(jq -r .plugins.updater.pubkey src-tauri/tauri.conf.json)" ]
  ```
- **Rotation takes two releases:**
  1. `npx tauri signer generate -w prism-new.key`.
  2. Release N is signed with the **old** key and ships the **new** pubkey.
  3. `gh secret set TAURI_SIGNING_PRIVATE_KEY --env release < prism-new.key`.
  4. Release N+1 onward uses the new key.
  - If the old key is compromised, ship N fast and remove old releases an
    attacker could replay: the updater has no downgrade protection.

---

## Security model

How to report a vulnerability is in the README. The rules the code follows:

- **The page is untrusted.** Every path the webview names is checked in Rust:
  - `validate_open_path`: inside home, Downloads or a picked folder, and off the
    deny-list.
  - `ledger::require_recorded`: something Prism downloaded.
  - `is_openable_media`: media types only.
  - The exceptions are files the user picked in a dialog Rust showed, or dropped
    on the player (`player::UserPicked`, session-only), and files picked to
    convert (`convert_source`, kept so a queued conversion survives a restart).
  - Next and Previous play the other audio and video in the same folder, whether
    or not Prism downloaded them. Rust builds that list, never the page, and
    mpv's limits below apply to every file on it.
- **Each window gets only its own commands.**
  - `capabilities/default.json` is the main window; `capabilities/player.json`
    is the player.
  - Engine and queue commands are granted to no window.
  - Guarded by `every_command_is_declared_and_granted_to_the_right_window`.
- **Downloads are strangers' files.**
  - They are quarantine-flagged.
  - Every ffmpeg/ffprobe run gets `-protocol_whitelist file,pipe`.
  - mpv runs with `config=no`, `load-scripts=no`, `access-references=no` and
    no ytdl hook.
- **Stream server** (torrent play-while-downloading):
  - Binds 127.0.0.1 on a random port.
  - A 32-byte token per launch, checked in constant time.
  - A `Host` check, and no CORS.
- **Bundled binaries:**
  - Pinned and SHA-256-checked (`scripts/sidecars.lock`).
  - yt-dlp self-updates are checked against yt-dlp's PGP-signed checksum list.
  - The engine's `*.sha256` / `*.tree-sha256` records catch tampering by the
    webview and corruption, not local malware.
- **Licensing:** the media stack is LGPL-only, so there is no x264/x265.
  - Convert and the re-encode use VideoToolbox, NVENC, QSV, AMF, Media
    Foundation, OpenH264 or Kvazaar, whichever works (`encoders.rs`).
  - `media.yml` checks each platform.
- **Upstream issues:** report to yt-dlp, librqbit, mpv or Tauri, unless Prism
  makes the problem worse.

---

## Developing

- **Checks:**
  - `npx vitest run`
  - `npx tsc --noEmit -p tsconfig.app.json`
  - `npx eslint .`
  - in `src-tauri`: `cargo clippy --all-targets -- -D warnings` and `cargo test --lib`
  - `npx playwright test` when UI flows change
  - `PRISM_TEST_FFMPEG=<path> cargo test --lib encoders` exercises a real
    ffmpeg.
- **Audits:** `npm audit --omit=dev`, and `cargo audit` in `src-tauri`. Never
  use `--no-fetch`: that uses a stale database.
- **Gotchas:**
  - Never run `cargo fmt`. The repo isn't rustfmt-formatted, and it rewrites the
    whole crate even when given one file.
  - CI's stable clippy is newer than local rustc, so new lints may only show
    there.
  - Don't `pkill -f vite`: it kills other projects' dev servers.
  - No Co-Authored-By trailers in this repo.
  - `src-tauri/target` grows without bound; prune it now and then.
  - `e2e/extension.spec.ts` needs full Chromium. Playwright's headless shell
    can't load extensions, so locally it times out; CI runs it properly.
- **Web demo:** `npx vite --port 8097 --host 127.0.0.1 --strictPort`. Set
  `localStorage.prism_splash_seen = '1'` to skip the splash.
- **Windows build machine**, one-time setup:
  - Install Git for Windows (for Git Bash).
  - Install 7-Zip and add it to `PATH`.
  - Install Node 22+.
  - Install Rust (MSVC toolchain) and Visual Studio Build Tools (C++).
  - Windows 10 also needs WebView2.
  - Then: `npm ci`, `bash scripts/fetch-sidecars.sh windows --player`,
    `npm run dev:tauri`.
  - Keep test data apart with
    `npx tauri dev --config "{\"identifier\":\"com.rainacorp.prism.dev\"}"`.
  - Without the signing key, build with
    `--config "{\"bundle\":{\"createUpdaterArtifacts\":false}}"`.
  - Data is in `%APPDATA%\com.rainacorp.prism\`; the log is in
    `%LOCALAPPDATA%\com.rainacorp.prism\logs\`.

### Interface rules

Set in the 2.5–2.6 overhaul; ESLint enforces the first.

- **Type scale:** 12 / 13 / 14 / 16 / 20 / 24 px tokens. No `text-[Npx]`, and
  no muted text below /80.
- **One page layout:** the title once per page, `.page-container` for width.
  Downloads is a centred column by choice (the Hybrid home, 2026-11-08).
- **Sidebar:** the large logo, "by RainaCorp" and the RainaCorp mark at its
  foot stay. Below 1000 px it collapses to icons.
- **Empty states** offer the action as a button ("Add a link", "Play a file").
- **Destructive actions:** an undo toast when it can be undone, a confirm
  dialog only for deleting files.
- **Disabled controls** say why in a tooltip.
- **Vocabulary:** Downloads, Library, Subscriptions, Cancelled; sentence case.

### Text and translation

- All UI text, aria labels, tooltips, toasts and store messages come from
  `src/locales/en/<area>.json` (`add.json` → `add.*`) through `t()` from
  `src/i18n.ts`, with `_one`/`_other` plurals. The language is fixed at
  startup. Byte sizes, speeds and ETAs format through the catalog and `Intl`;
  dates keep the OS locale on purpose.
- Error suggestions are looked up by `PrismError.code` (`errors.*`).
- Rust's menus, tray, quit dialog, notifications and window titles come from
  `src/locales/en/native.json`, compiled in by `src-tauri/src/i18n.rs`.
- Guards: ESLint `i18next/no-literal-string` on JSX text; a vitest that every
  `t('…')` key exists; a Rust test that every `"native.…"` key exists; and an
  e2e sweep under the pseudo-locale (`localStorage.prism_locale = "pseudo"`,
  dev only).
- The legal pages stay English: a translated policy is a legal text of its own.
- To add a language: copy `src/locales/en` to `src/locales/<code>`, load it in
  `src/i18n.ts` and `src-tauri/src/i18n.rs`, and add a picker.

---

## History

What shipped is in git and in each release's notes.

**Releases since 2.4:**

- **2.11.0**: Smart mode, Create a torrent, magnets found on the local network,
  the open-file limit (frozen player), the Paste button crash.
- **2.10.0** (2026-12-25): the download speed chart, copy link on every
  Library entry, Tauri 2.13, TypeScript 6, pgp 0.22.
- **2.9.0** (2026-12-25): subscription title patterns and preview, refused
  videos tried again, error-only crash reports, Vite 8, Tailwind 4, Sentry 11.
  Needs macOS 13.3, and the cask says so.
- **2.8.1** (2026-12-24): the free-space forecast, named actions on Library
  cards, small fixes. Mac files built locally again, so no crash reporting.
- **2.8.0** (2026-12-24): Convert, sign-in checks, presets, bulk retry and
  edit, locating missing files, saving on quit. Its Mac files were built
  locally, so that build has no opt-in crash reporting.
- **2.7.2** (tagged 2026-12-23, never published): shipped in 2.8.0.
- **2.7.1** (2026-12-23): the audio quality picker, add-time options, the
  torrent limit fix, yt-dlp 2026.12.12.
- **2.7.0** (2026-11-11): every string through `src/locales/en`.
- **2.6.4** (2026-11-11): the AirPods crash fix. mpv 0.41's CoreAudio output
  left a device-change listener behind, and the next audio-device change
  crashed Prism even with the player closed. macOS now starts with
  `ao=avfoundation,coreaudio`. When the media toolchain moves to an mpv that
  registers the listener after the steps that can fail, reconsider the order.
  Also Prism's own About window, and rusqlite 0.41 (RUSTSEC-2026-0459).
- **2.6.3** (2026-11-09): disabled actions say why, per-subscription options,
  audio or quality chosen before a batch starts.
- **2.6.0–2.6.2** (2026-11-08): the interface overhaul, Open With Prism on
  macOS, the torrent space check, the private-network guards.
- **2.5.x** (unreleased stages, shipped in 2.6.0): Downloads home (Dashboard
  and Transfers merged), the Library as media with the Activity strip
  (Statistics retired), Settings in 5 tabs with search, player round 2
  (folder playlists, Recent files, frame step, screenshot, A-B loop, aspect,
  `?` sheet).
- **2.4.0** (2026-11-05): play any file, the yt-dlp self-update fix,
  `defaultQuality`, the media mirror, Apple re-encode on macOS only.

**Plans folded into the above.** The 2.4 hygiene list, player round 2 and the
interface overhaul (its audit, target structure and stages) were checklists
here until 2026-12-23. Every item shipped except those still under Next up.
Their text is in this file's git history. The overhaul's standing rules are
under [Interface rules](#interface-rules).

**Older documents**, folded in on 2026-11-05, can be read at commit `d48d7b7`,
e.g. `git show d48d7b7:docs/REVIEW-2026-09-28.md`:

- `docs/AUDIT-2026-07.md`, `docs/AUDIT-2026-09.md`: the first audits.
- `docs/REVIEW-2026-09-14.md`, `-09-23`, `-09-28`, `-11-01`, `-11-05`: the
  reviews behind 2.0.x to 2.4.
- `docs/WORKPLAN-2026-11-01.md`: the checklist from the 11-01 review.
- `docs/RELEASE-KEYS.md`, `SECURITY.md`: now [Releasing](#releasing) and
  [Security model](#security-model).
- `docs/WINDOWS-TEST-PLAN.md`, `docs/WINDOWS-TEST-RESULTS-2026-09-26.md`: the
  2.3 Windows test pass.
- The previous `ROADMAP.md`: shipped arcs from v1.0 to 2.3.
