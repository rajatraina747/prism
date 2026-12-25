import type { DownloadItem } from '@/types/models';
import type { DiskSpace } from '@/services/types';

/** What the queue still has to write into one folder. */
export interface FolderNeed {
  folder: string;
  bytes: number;
  /** The largest video still to come: joining its picture and sound writes a
   * second copy before the first is removed (Rust checks for the same). */
  merge: number;
  /** Downloads nobody knows the size of yet, so not in `bytes`. */
  unknown: number;
}

export interface Shortfall {
  /** The folder that needs most on this disk, and how many others share it. */
  folder: string;
  otherFolders: number;
  needed: number;
  free: number;
  unknown: number;
}

/** Bytes this item will be when finished, or 0 when that isn't known. */
function finalSize(item: DownloadItem): number {
  const { settings } = item;
  // Only a ceiling for a conversion, and only when the user set one.
  if (item.kind === 'convert') return settings.convertMaxBytes ?? 0;
  if (item.kind === 'torrent') {
    // While a torrent starts up the engine reports all of it, whatever was
    // picked (see `bytes_still_needed` in torrent.rs), so count the picked files.
    const picked = settings.selectedFiles && item.files?.filter((_, index) => settings.selectedFiles!.includes(index));
    return picked?.length ? picked.reduce((sum, f) => sum + f.size, 0) : item.totalBytes;
  }
  // The size on offer is the whole video's.
  if (settings.clipStart || settings.clipEnd) return 0;
  // yt-dlp counts the sound only once it reaches it; the format has both.
  return Math.max(item.totalBytes, settings.audioOnly ? 0 : settings.format?.fileSize ?? 0);
}

/** What queued and running downloads still need, by folder. Paused and held
 * ones don't count: nothing will be written until the user says so. */
export function folderNeeds(items: DownloadItem[]): FolderNeed[] {
  const needs = new Map<string, FolderNeed>();
  for (const item of items) {
    if (item.status !== 'queued' && item.status !== 'downloading') continue;
    if (item.ownFiles) continue; // already there
    const folder = item.settings.destination;
    const need = needs.get(folder) ?? { folder, bytes: 0, merge: 0, unknown: 0 };
    needs.set(folder, need);
    const size = finalSize(item);
    if (size <= 0) {
      need.unknown += 1;
      continue;
    }
    if (item.stage !== 'processing') need.bytes += Math.max(0, size - item.downloadedBytes);
    const joins = (!item.kind || item.kind === 'http') && !item.settings.audioOnly;
    if (joins) need.merge = Math.max(need.merge, size);
  }
  return [...needs.values()];
}

/** The disks that can't hold what is headed for them, worst first. Folders
 * whose disk couldn't be read are left out rather than guessed at. */
export function shortfalls(needs: FolderNeed[], disks: (DiskSpace | null | undefined)[]): Shortfall[] {
  const byDisk = new Map<string, { free: number; needs: FolderNeed[] }>();
  needs.forEach((need, i) => {
    const space = disks[i];
    if (!space) return;
    const disk = byDisk.get(space.disk) ?? { free: space.freeBytes, needs: [] };
    disk.needs.push(need);
    byDisk.set(space.disk, disk);
  });
  return [...byDisk.values()]
    .map(({ free, needs: on }) => {
      const sorted = [...on].sort((a, b) => b.bytes - a.bytes);
      return {
        folder: sorted[0].folder,
        otherFolders: sorted.length - 1,
        needed: sorted.reduce((sum, n) => sum + n.bytes, 0) + Math.max(...sorted.map(n => n.merge)),
        free,
        unknown: sorted.reduce((sum, n) => sum + n.unknown, 0),
      };
    })
    .filter(s => s.needed > s.free)
    .sort((a, b) => (b.needed - b.free) - (a.needed - a.free));
}
