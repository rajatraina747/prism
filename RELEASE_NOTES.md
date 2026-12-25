<!--
Release notes for the NEXT tagged release. Edit this BEFORE tagging — the
Build & Release workflow reads it verbatim as the GitHub release body and the
in-app updater notes. This comment block is invisible in rendered markdown.
-->

## What's New

- **Smart mode.** Paste a link and it starts, in your usual quality or one of
  your presets, without asking how. Playlists still ask which videos, and
  torrents which files. It's off until you turn it on in the Add window or in
  Settings.
- **Create a torrent from your own files.** Choose Add → Create a torrent…,
  pick a file or folder, and Prism makes the .torrent file and its magnet link.
  It can share it for you too, and only ever reads the files you share. For
  people outside your home to connect, your router may need to allow it, either
  with UPnP or by forwarding Prism's torrent port.

## Fixed

- On a Mac, videos could freeze on the first frame, or play no sound, after
  busy torrents had used up all the files macOS lets an app open. Prism now
  asks for a much higher limit.
- The Paste button could crash Prism on a Mac.
- Magnet links shared by another computer on your network, or by another app
  on the same one, are found much sooner.
- Torrents could fail to start while another torrent app was using the same
  network port.

The Mac version needs macOS 13.3 or later.
