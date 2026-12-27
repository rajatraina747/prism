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

- **Latest release:** v2.12.0: the new look on every page and in every window,
  Locate for torrents with several files, and torrents that keep their turn and
  their seeding limits over a restart. Earlier releases are summarised in
  [History](#history).
- **Not tried by hand yet:** the Convert dialog, Locate for a torrent with
  several files, Check sign-in with a signed-in browser, the torrent limit with
  real torrents, converting on Windows or Linux, and in a packaged app the
  frozen-player and Paste button fixes.

Last full review: **2026-12-23**, of code, screens, performance, dependencies
and housekeeping. No High or Critical findings. Rust still owns every trust
decision, each window has only its own commands, and mpv is locked down. The
new code since 2026-11-05 (player queue, Recent files, Open With, About
window, private-network guard, audio picker, i18n) follows the same rules.
Measured in the web demo (a dev build, 1200×800): 500 queued items paint in
420 ms and 2,000 Library entries in 524 ms, and neither has a long task while
scrolling.

---

## Next up

Open work only. What's finished is in git, in each release's notes and under
[History](#history); what's worth knowing before changing it is under
[Design notes](#design-notes).

### Features (roughly in order)

- [ ] **Say whether people outside can reach a share.** With no UPnP on the
  router and no forwarded port they mostly can't, and nothing tells the user.
- [ ] **Capture for unsupported pages:** a webview that sniffs media requests.
- [ ] **Sequential "watch while downloading"** per torrent. librqbit has no
  piece priorities yet; the stream already prioritizes what it reads.
- [ ] **Safari Web Extension.** Free to build, needs Xcode.
- [ ] **Optional LAN web UI:** off by default, token-guarded.
- [ ] **Set a global shortcut by pressing it,** instead of typing
  "CmdOrCtrl+Shift+V".
- [ ] **A search box over a long playlist.** A channel can have a thousand
  videos to choose from.
- [ ] **Progress in its own store.** Profile a busy queue first; it may not be
  worth it.

### Player

- [ ] **"Open with" on Windows, without claiming the default.** Register under
  `OpenWithProgids` with an NSIS hook instead of `fileAssociations`. Arguments
  are already handled.
- [ ] **Linux player.** Measure the effort before promising it.
- [ ] **Subtitle search** (OpenSubtitles, user's own API key). Low priority.

### Known gaps

- [ ] librqbit 9 tells the session's extra trackers about a private torrent
  that has one tracker of its own. Prism refuses to share a private torrent it
  made while extra trackers are set; one added from elsewhere isn't covered.
- [ ] Subscriptions use the default audio quality; there is no choice per
  subscription.
- [ ] The buttons in a row are inside a `role="option"`, where older versions of
  VoiceOver don't find them. As a `grid` of `row`s every version would.
- [ ] The free-space warning doesn't cover the disk "Move completed" sends
  files to.
- [ ] After a restart, a torrent that's paused or waiting has no list of files
  until it runs, as the list isn't saved: none can be chosen or played, and a
  disk image loses its "ISO". The engine has the names and sizes. Choosing and
  playing would have to work for a torrent it hasn't started.
- [ ] License texts that should come with the app and don't: on Windows and Linux
  those of mpv, FFmpeg and their libraries, and everywhere those of the Rust and
  JavaScript libraries. The licenses page names them all and links to them.
- [ ] The About window hasn't been tried on Windows or Linux, which can't be
  run from this Mac (added in 2.6.4).

### Dependencies

Upgrade only to versions at least two weeks old, one major per commit.

- [ ] **TypeScript 6 → 7**, once typescript-eslint supports it (8.77 only
  accepts TypeScript below 6.1).
- [ ] **pgp 0.22 → 0.23**, out 2026-12-19, so from January. It should drop the
  curve25519-dalek ignore in `.cargo/audit.toml`; check the rsa and
  crypto-bigint ones too.
- [ ] **zbus 5 → 6** (Linux), once Tauri's single-instance and notification
  plugins use it. It drops the zbus ignore in `.cargo/audit.toml`.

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

## Design notes

Why things are the way they are, where the code alone doesn't say.

**Queue and torrents**

- A torrent stops holding a slot only after `slowSecs`: five minutes in a row
  under 1 KB/s, not counting file checks. Healthy torrents go quiet for seconds
  all the time, and judging by the speed of the moment let more run than the
  limit allows. A magnet with no file list yet frees its slot after five
  minutes too.
- librqbit writes down which pieces a torrent has every 16 MiB and when it
  completes, but not when it's paused or stopped. So Prism writes the list too,
  once a minute and as it closes (`save_pieces` in `torrent.rs`). Only a piece
  that was still coming in is started again.
- macOS allows an app 256 open files, and three busy torrents can use them all.
  Audio first set up in that state stays broken until the app restarts, which
  froze the player on its first frame. `file_limit.rs` raises the limit at
  launch.
- Files shared with Create a torrent are the user's own. The engine gets a
  storage that can only read (`own_files.rs`), they aren't listed in the
  Library, and each launch reads them again in full: the engine's saved state
  would bring them back with a storage that writes.
- `lookup` in `torrent.rs` asks the local network for a magnet, because
  librqbit's own lookup only listens, and sharers announce every five minutes.
- The page works out what an item's settings become from its own copy, which can
  be a quarter of a second old. So it sends only what's different, and Rust
  merges that (`change_settings`): with all of them sent, a limit typed just
  before a label was picked was lost (2026-12-27).
- Progress reaches the page four times a second, and what someone does at once
  (`until_next_flush` in `queue.rs`).
- Prism keeps its own DHT file and takes any free port. librqbit's defaults are
  shared by every program built on it, so a second one couldn't start.
- Tests that need a free port check TCP and UDP (`free_port()`), and retry.

**Adding and converting**

- Smart mode settles how, never what: playlists still ask which videos, a
  torrent on its own which files, and a link from outside Prism still needs an
  OK. A video downloaded before asks too (`stores/smart-mode.ts`).
- `applyAddOptions` (`stores/build-item.ts`) puts each add-time option only
  where it means something. A per-item speed limit is read when the item
  starts, and quiet hours keep the slower of the two.
- `bulkEditPlan` (`stores/bulk-edit.ts`) runs each change through the reducer's
  own guards, so the dialog can say "Applies to 2 of 5".
- A preset never holds a clip, checksum or start time. `stores/presets.ts`
  drops malformed ones, since backups carry them.
- Audio quality is fixed per item when queued. Rust whitelists the names and
  builds the yt-dlp arguments (`audio.rs`). Original is `-x` alone, which only
  remuxes. The "Source" line describes the original track, not a chosen dub.
- Convert keeps the original. A size limit sets the bitrates and, when they get
  thin, the picture size; an attempt over the limit is redone lower, up to
  three times. Dropped files can't be converted, as the webview hides their
  paths.
- The clipboard is read through the service, never `navigator.clipboard`: that
  makes WebKit show its own "Paste" bubble, which crashed 2.10.0 on macOS 27.4.

**Everything else**

- A blocked cookie store (`cookies_blocked`, Safari without Full Disk Access)
  is not a sign-in wall, and has its own code and button.
- Locate records the files it recognises in the folder the user picks, never
  the folder (`locate.rs`): a recorded folder can be trashed whole, and this one
  may hold anything. A Library row with several files and no `filePath` is one
  of these.
- A subscription's pattern runs in Rust, so it can't hang. A broken one fails
  the check before anything is marked seen, and a video the queue refuses stays
  unseen.
- A channel's picture comes only with a full check, as YouTube's RSS feed has
  none. `picture` is empty when it was looked for and there wasn't one; left
  out, it was never looked for, and the next check is a full one.
- Every deliberate Quit, and an update, asks the page to save and waits up to
  1.5 s (`lifecycle::quit_now`, `lib/pending-saves.ts`). Logging out or
  shutting down the computer ends Prism without asking.
- `PublicOnlyResolver` lets through the one name the system's proxy variables
  give, asked of the code reqwest itself uses. The filter stays on for the
  rest, and a site can't redirect there.
- The React Compiler lint rules are off: the code keeps refs on purpose, so
  long-lived callbacks don't re-render the queue on every progress tick.
- Crash reports come from an allowlist of Sentry integrations, and a test reads
  what the real SDK would send.
- The theme lives in `src/index.css`; there is no `tailwind.config.ts`.
  Tailwind 4 needs Safari 16.4, hence macOS 13.3.
- A window is in its page's colour before the page is drawn
  (`window_colour.rs`), and `public/theme.js` sets the theme before Prism's own
  code is there. Without them a start is white, then dark, whatever the theme:
  in a browser it doesn't show, so film a packaged app.
- On a first launch nothing looks into the download folder. macOS asks before an
  app reads what's in Downloads, and it asked over the splash. What's free on
  the disk can be told without.
- The licenses page takes its versions from the lock files when Prism is built
  (`scripts/shipped.ts`), and a test fails when something ships that it doesn't
  name. Kept by hand, it fell behind and left some out.
- The policy is also at rainacorp.co.uk/prism/privacy, which the extension
  stores link to. A change here has to be made there too.
- Keep the web demo's mock service out of `services/index.ts`: re-exporting it
  there loads it in the desktop app.

---

## Design language

How Prism looks and behaves, everywhere but in the player, which draws its
controls over a film. ESLint refuses what it can (`LOOK` in `eslint.config.js`).

**The rules**

- **Pictures, names and numbers are the interface.** No boxes round them: a
  heading, some room and a straight edge group things. A box is for what floats
  (menus, dialogs, the selection bar), is typed into, or scrolls by itself.
- **What can be clicked looks it before it's pointed at:** a filled button, or a
  strip of them. No control waits for the pointer to show. The first rows
  without boxes read as if nothing in them could be clicked (2026-12-26).
- **Taking a box away takes no fact away.** The state is in words, and figures
  sit in columns that stay put as they change. With no figures to show, a row
  says why.
- **Say it once.** No subtitle that repeats the title, no message about what the
  row already shows.
- **Colour means something.** Green is the main action, progress, and what's
  selected or open; amber needs you; red failed, or can't be undone. Everything
  else is grey, so pictures are the only other colour.
- **A link among words is underlined.** Its colour is that of the words, as
  green is for other things. A button that leads out of Prism looks like any
  other button.
- **Words before icons.** An icon by itself is for what's used all the time, and
  has a tooltip. Menus are words. No icon sits in a tinted tile.
- **Nothing shifts.** Opening or selecting something, a longer number or a
  longer page leave the rest where it was: keep the room for it, or let it float.
- **More about a row opens under it,** in view and as wide as the row. It doesn't
  say again what the row says, and what opened it stays lit. Any number can be
  open: if one closed another, what was clicked would move away. In 2.11.0 a
  download's details opened below the whole list, out of sight from the sixth
  download on.
- **A dialog grows downwards.** Its top stays where it opened, its buttons are
  always in view, and what's between them scrolls, with a line where it's cut
  off. Centred, its top jumped 75 px when a link was pasted into it.
- **A dialog shows what's usually chosen.** The rest is under "More options",
  which says how much of it is set, and opens by itself when a preset sets some.
- **What's typed counts once you leave the box,** or on Enter; Escape takes it
  back. What can't be used says why and isn't saved. While every key counted,
  going from 3 to 5 by way of 35 could start 16 downloads at once, and one that
  started while its file name was half typed failed (2026-12-27). Only in a box
  that a button waits on does every key count.
- **What leads somewhere lands on it.** A link to a setting opens
  `/settings?section=<tab>/<group>`, not the tab it's somewhere in.
- **The keyboard gets a ring and tooltips; a click gets neither**
  (`lib/focus-ring.ts`). A dialog hands the focus back to what opened it, and
  Escape closes only what's on top: a menu, not the dialog or the page under it.
- **Empty pages** offer the action as a button ("Add a link", "Play a file").
- **Destructive actions:** an undo toast when it can be undone, a question first
  only when it can't.
- **Disabled controls** say why in a tooltip.
- **Vocabulary:** Downloads, Library, Subscriptions, Cancelled; sentence case.
- **The sidebar** keeps the large logo, "by RainaCorp" and the RainaCorp mark at
  its foot. Below 1000 px it's icons. Downloads is a centred column by choice
  (2026-11-08).

**Motion** shows what has just changed, once. Pages and lists don't animate in,
nothing moves for decoration but the splash, and Reduce motion turns it all off.

| When | What moves |
|---|---|
| A download finishes | Light runs along its bar and leaves as the logo's spectrum; a second later the row moves to Recent downloads |
| A row comes, goes, opens or changes place | The others make room or close up (280 ms); one that's gone fades (140 ms) |
| Progress is heard | The bar glides there (1 s, about as often as it's heard) |
| Something works with no telling how long | A light passes along its line, or the foot of its box or row |
| Something floats | It fades in and out where it is (up to 200 ms). A dialog fades out as it was, whatever has become of what it showed |
| Something opens out of sight | The page, or the dialog's middle, moves until it's in view (`bringIntoView`) |
| A link leads to a group of settings | The group is lit for a moment (1.4 s, `pointOut`) |
| Prism opens for the first time | Light goes through the logo's prism and leaves as the spectrum; then both logos go to their places in the sidebar and the app comes in round them (2.5 s, or until a click or a key) |

**Sizes and colours** are tokens in `src/index.css`:

- **Text:** 20 page title, 16 dialog title, 14 the link box and empty pages, 13
  everything else, 12 facts under a name. Headings are semibold, names and
  buttons medium. Muted text is never below /80.
- **Corners:** 4 pictures, 6 controls and rows, 10 what floats.
- **Controls:** 28 high, or 24 inside a row or a note.
- **Greys:** `secondary` can be clicked, `cover` stands in for a picture and is
  quieter, `popover` floats. One `border`, at full strength.
- **Greens and reds** come in twos: `primary` for a line or words, `primary-fill`
  under white words. One of them can't be both and stay readable.

**Parts.** Use these. When one doesn't fit, change it for every page.

| For | Use |
|---|---|
| The top of a page | `PageHeader` (with `back` on a page behind another), `FilterTabs`, `Segments`, `SearchField`, `PickMenu` (`common/page.tsx`) |
| A list | `ListRow`, `Cover`, `Controls`, `IconButton`, `Bar`, `Facts`, `MoreMenu`, `RightClickMenu`, `SelectionBar` (`common/list.tsx`) |
| Rows that move | `Moving`, with `data-moves` on each (`common/motion.tsx`) |
| Many rows with controls | `useOneStop` (`hooks/use-one-stop.ts`): one stop for Tab, and the arrows go through them |
| A box for a link | `UrlInput` (`add/UrlInput.tsx`), and `useLinkProblem` for what went wrong and what can fix it |
| Options | `Fields` with a `Field` for each. In them `TextField`, `NumberField`, `TimeField`, `LinesField`, `FolderField`, and `BusyButton` for what takes a while; `TextBox` and `LinesBox` where every key counts (`common/form.tsx`) |
| One of two or three | `Segments`. Of a few with facts to compare, `Choices`; of any others, `PickMenu` |
| Any of a few | `Toggles`; of a long list, `TickList` (`common/pick.tsx`) |
| A dialog | `DialogHeader`, `DialogBody`, `DialogFooter`, with the main button last (`ui/dialog.tsx`). Keep it in the page and let `open` say whether it shows, or it can't fade out |
| How to download something | `WayField`, `StartField`, `SaveToField`, `FinishField`, `LimitField`, `ClipFields`, `ChecksumField`, `MoreOptions` (`add/fields.tsx`) and `PresetField`, so it's asked in the same words everywhere |
| A setting | A `Group` of `SwitchSetting`, `ChoiceSetting`, `NumberSetting`, `TextSetting`, or `Setting` for anything else (`pages/settings/parts.tsx`). Search finds it by its name, note and options; `words` adds what it brings |
| A button, a switch | `Button`: one `primary` per view, `quiet` only on a strip, in a field or in a bar. `Switch` |
| A question, an undo | `ConfirmDialog`, `offerUndo` (`lib/offer-undo.ts`) |
| Nothing to show, or no such page | `EmptyState` |
| A link among words | `TextLink` (`common/index.tsx`) |
| A page to read | `LegalPage`, with a `Part` for each subject (`pages/legal/parts.tsx`). `SettingLink` names a setting by the way to it, and lands on it |

**Redoing a page.** One at a time, and Rajat approves each before the next:

1. Take pictures of it in the installed version, with a library like his: over a
   thousand entries, most without a picture, many moved away.
2. List every fact and action on it. All of them are still there afterwards.
3. Build it from the parts above.
4. Look at it in both themes, at 1512, 1000 and 900 px (at 1000 the sidebar
   leaves a page the least room; a dialog at 900 × 600, the smallest the window
   goes), empty, with one entry, with many, and with long names; go through it
   with the keyboard only. A line hides what doesn't fit, so look for what's
   missing too.
5. Film what moves, and show him before and after.

---

## Developing

- **Checks:**
  - `npx vitest run` (needs Node 22 or later, as CI has)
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
- The legal pages (`src/pages/legal`) stay English: a translated policy is a
  legal text of its own.
- To add a language: copy `src/locales/en` to `src/locales/<code>`, load it in
  `src/i18n.ts` and `src-tauri/src/i18n.rs`, and add a picker.

---

## History

What shipped is in git and in each release's notes.

**Releases since 2.4:**

- **2.12.0**: the design language on every page and window, a download's details
  under its row, Locate for torrents with several files, channel pictures,
  seeding limits and waiting torrents over a restart, the policy corrected
  against the code.
- **2.11.0** (2026-12-26): Smart mode, Create a torrent, magnets found on the
  local network, the open-file limit (frozen player), the Paste button crash.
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

**Finished checklists** are in this file's git history: the 2.4 hygiene list,
player round 2 and the interface overhaul until 2026-12-23, and the 2.7 plan
and the 2026-12-23 review until 2026-12-26 (`git show v2.11.0:ROADMAP.md`).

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
