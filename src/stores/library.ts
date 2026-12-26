import type { HistoryItem, LibrarySort, LocatedFiles } from '@/types/models';
import { torrentFilePath } from '@/stores/torrent-item';
import { t } from '@/i18n';

/** The orderings offered, with their labels — the same shape as FILTERS and
 * SORTS in stores/transfers.ts, so the two pages stay recognisably alike. */
export const LIBRARY_SORTS: { id: LibrarySort; label: string }[] = [
  { id: 'newest', label: t('library.sorts.newestFirst') },
  { id: 'oldest', label: t('library.sorts.oldestFirst') },
  { id: 'title', label: t('library.sorts.title') },
  { id: 'size', label: t('library.sorts.largestFirst') },
];

// Pure ordering for the Library page, kept out of the component the same way
// the Transfers list model lives in stores/transfers.ts.

/** Completion time as a number, treating an unparseable stamp as 0.
 *
 * A comparator that returns NaN doesn't just misplace one row — it scrambles
 * the whole sort, so one corrupt record is not allowed to take the page with
 * it. */
function completedAtMs(item: HistoryItem): number {
  const ms = Date.parse(item.completedAt);
  return Number.isNaN(ms) ? 0 : ms;
}

/** Order the Library.
 *
 * Every comparison falls back to newest-first when the primary key ties, so
 * the order is stable and predictable rather than depending on whatever order
 * history happened to be stored in. Returns a new array; the caller's list is
 * never sorted in place. */
export function sortHistory(items: HistoryItem[], sort: LibrarySort): HistoryItem[] {
  const newestFirst = (a: HistoryItem, b: HistoryItem) => completedAtMs(b) - completedAtMs(a);

  switch (sort) {
    case 'oldest':
      return [...items].sort((a, b) => completedAtMs(a) - completedAtMs(b));
    case 'title':
      return [...items].sort(
        (a, b) =>
          // Numeric so "Episode 2" sorts before "Episode 10", and base
          // sensitivity so case and accents don't split otherwise equal names.
          a.metadata.title.localeCompare(b.metadata.title, undefined, {
            sensitivity: 'base',
            numeric: true,
          }) || newestFirst(a, b),
      );
    case 'size':
      return [...items].sort((a, b) => (b.fileSize || 0) - (a.fileSize || 0) || newestFirst(a, b));
    case 'newest':
    default:
      return [...items].sort(newestFirst);
  }
}

/** The quality that came, and what was asked for when it came out lower.
 *
 * A vertical video is named by its short side but recorded by its height, so
 * "more" than was asked for is what was asked for: 1080p came out 1920 high. */
export function delivered(item: HistoryItem): { quality: string; asked?: string } | null {
  const asked = item.settings.format?.resolution || undefined;
  const got = item.actualHeight;
  if (got && asked && got < parseInt(asked, 10)) return { quality: `${got}p`, asked };
  const quality = asked ?? (got ? `${got}p` : undefined);
  return quality ? { quality } : null;
}

/** Columns a grid should use for a given width.
 *
 * Kept here rather than in the component so the breakpoints are testable and
 * in one place. The floor of 1 matters: at phone widths a "grid" is a list,
 * which is the honest answer rather than three unreadable columns. */
export function gridColumns(width: number): number {
  const TARGET = 240;
  if (!Number.isFinite(width) || width <= 0) return 1;
  return Math.max(1, Math.min(6, Math.floor(width / TARGET)));
}

/** Strip trailing separators so `/a/b/` and `/a/b` compare equal. */
function trimSeparators(p: string): string {
  return p.replace(/[\\/]+$/, '');
}

/** What a Library row has on disk: its file, or the folder a multi-file torrent
 * owns. One found again with Locate has no `filePath`, as the folder its files
 * are in now may hold other things; each file is its own instead. */
export function ownPaths(item: HistoryItem): string[] {
  if (item.filePath) return [item.filePath];
  const files = item.files ?? [];
  return item.outputFolder && files.length > 1 ? files.map(f => torrentFilePath(item, f.name)) : [];
}

/** What "Move to Trash" may take for one Library row. `folder` is set when that
 * is a whole folder, so the confirmation can name it (its contents go too).
 *
 * Never the folder the download was saved into. A single-file torrent's
 * `outputFolder` is the shared destination, and before 2.0.1 it could also be
 * recorded as its `filePath`; trashing that took every other download with it
 * (REVIEW 2026-09-23 B-3). Rust refuses such paths too; this keeps them out
 * of the request in the first place. */
export function trashTarget(item: HistoryItem): { paths: string[]; folder: boolean } | undefined {
  const paths = ownPaths(item);
  if (!item.filePath) return paths.length > 0 ? { paths, folder: false } : undefined;
  const candidate = trimSeparators(item.filePath);
  if (candidate === trimSeparators(item.settings.destination)) return undefined;
  const ownFolder = item.outputFolder !== undefined && candidate === trimSeparators(item.outputFolder);
  if (!ownFolder) return { paths, folder: false };
  // An output folder is only this row's to trash when the torrent had many
  // files, which is when it gets a folder of its own.
  return (item.files?.length ?? 0) > 1 ? { paths, folder: true } : undefined;
}

/** A missing row once Locate has found its files in `found.folder`. */
export function relocated(item: HistoryItem, found: LocatedFiles): HistoryItem {
  const filePath = found.files.length === 1 ? torrentFilePath({ ...item, outputFolder: found.folder }, found.files[0].name) : undefined;
  // Only a torrent lists its files; anything else is just its path.
  return item.files?.length ? { ...item, filePath, outputFolder: found.folder, files: found.files } : { ...item, filePath };
}

/** The last component of a path, for naming it in a dialog. */
export function baseName(p: string): string {
  const parts = trimSeparators(p).split(/[\\/]/);
  return parts[parts.length - 1] || p;
}
