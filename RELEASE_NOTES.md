<!--
Release notes for the NEXT tagged release. Edit this BEFORE tagging — the
Build & Release workflow reads it verbatim as the GitHub release body and the
in-app updater notes. This comment block is invisible in rendered markdown.
-->

> **Mac: this version needs macOS 13.3 or later.** If your Mac is on an older
> macOS, update that first, or stay on Prism 2.8.1.

## What's New

- **Finer control over subscriptions.** Give a subscription a pattern (a
  regular expression) and it only downloads titles that match, on top of the
  keywords you already have.
- **Try your rules first.** "Preview these rules" lists the newest videos and
  says which would download, and why the others wouldn't. Nothing is downloaded.
- **Easier to see where you are.** The selected page, tab or filter now has a
  tinted background.

## Fixed

- A subscription could miss a video for good if Prism wasn't allowed to write
  to its download folder. It now tells you, and tries again at the next check.
- Crash reports, if you turned them on, send less: only the error itself. Some
  could include a full web address, and Prism also sent a small message each
  time it opened.
- The list of open-source licences is complete and up to date.

Most of the libraries Prism is built with were also updated.
