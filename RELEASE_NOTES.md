<!--
Release notes for the NEXT tagged release. Edit this BEFORE tagging — the
Build & Release workflow reads it verbatim as the GitHub release body and the
in-app updater notes. This comment block is invisible in rendered markdown.
-->

## What's New

- **A new look, on every page and in every window.** The boxes are gone, what
  you need to know about a download is in its row, and what you can click looks
  like it. Nothing has been taken away, but some things have moved: see below.
- **A download's details open right under it.** They used to open below the
  whole list, often out of sight. A torrent's files are in their folders, each
  with how far along it is, and buttons to play it, open it or show it in its
  folder.
- **Torrents you've moved can be found again.** Locate works for torrents with
  several files too: choose the folder they're in now, and Prism recognises
  them there, even videos you've renamed.
- **Subscriptions show their channel's picture,** and one slow channel no longer
  holds up the others.
- **Settings are in shorter tabs.** Search finds every option in them, and a
  category, label, preset or watch folder you remove can be put back.
- **The privacy policy has been checked against the app, and corrected.** For
  example, it said yt-dlp is only updated when you ask. In fact Prism looks for
  a new version every day, unless you turn that off.

## Where things are now

- A download's link, and Update tracker, are in its ⋯ menu. A right-click opens
  the same menu.
- In Settings, global shortcuts are under General, clipboard link detection
  under Downloads, watch folders and importing torrents under Torrents, and
  Reset to defaults under Privacy & advanced.
- About and the legal pages are in Settings, under Privacy & advanced.
- To add a text file full of links, open it from the Add window or drop it on
  Prism.

## Fixed

- After a restart, a torrent could fail with nothing wrong with it, or download
  while its row said "Queued".
- A torrent's upload total and seeding time started again at zero each time you
  opened Prism, so it could go on sharing past the limit you'd set.
- Only the first tracker of a list pasted into Settings was used.
- When you changed two of a download's settings quickly, the first change could
  be lost.
- File name patterns and numbers in Settings were used while you were still
  typing them, so a download that started just then could fail.
- Prism opened with a white window, and with a flash of dark if you use the
  light theme.
- Upright videos were reported as lower quality than you'd asked for.
- Recent downloads offered to play files that had been moved away.

The Mac version needs macOS 13.3 or later.
