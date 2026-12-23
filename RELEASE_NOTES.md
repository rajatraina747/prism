<!--
Release notes for the NEXT tagged release. Edit this BEFORE tagging — the
Build & Release workflow reads it verbatim as the GitHub release body and the
in-app updater notes. This comment block is invisible in rendered markdown.
-->

## What's New

### Audio

- **Choose the audio quality.** Audio-only downloads now offer Original (the
  site's own audio, untouched: the best quality there is, and the fastest),
  MP3 at best/320/256/192/128 kbps, M4A or Opus. Pick it per download, or for
  a whole batch or playlist; Settings → Downloads sets the default, and your
  current format carries over.
- **See what the site actually serves.** The details show the source, such as
  "Source: Opus 106 kbps", and warn when a choice only makes a bigger file:
  a 320 kbps MP3 of a 106 kbps source sounds no better.

### Adding downloads

- **More options when you add something.** Hold it to start later by hand,
  start it at a set time, choose what happens when it finishes, or give it a
  speed limit of its own. A single video can be clipped to part of it or
  split by chapter, and a file link can be checked against its SHA-256. It's
  under "More options" in the Add window and the batch and playlist choices,
  and under Advanced settings when you pick a quality.

### Fixes

- **The torrent limit holds.** With 3 torrents allowed, adding more could
  still start a 4th and 5th after a few minutes. A torrent that's genuinely
  stuck still makes room for the next one; one that's just quiet for a
  moment no longer does.
- **Quiet hours no longer speed anything up.** A download with its own,
  lower speed limit keeps it during quiet hours.
- **Tall windows fit the screen.** The quality window, with its advanced
  settings open, could push Add to queue off a small screen. Every window
  now scrolls inside instead.

### Under the hood

- The bundled downloader engine is now yt-dlp 2026.12.12 (was 2026.08.19), so
  a fresh install works with sites that have changed since August. Deno is
  updated to 2.9.10.
- Security updates to Prism's libraries (serde_json, url, cookie, quinn-udp,
  react-router). None of the issues they fix were reachable in Prism.
