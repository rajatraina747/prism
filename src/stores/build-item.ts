import type { AddOptions, HistoryItem, DownloadItem, DownloadKind, DownloadSettings, MediaMetadata } from '@/types/models';
import { generateId, isDirectFileUrl, isTorrentUrl } from '@/services/utils';
import { normalizeSha256 } from '@/stores/checksum';

/** What a new queue item is made of: where it came from, and its settings. */
export interface NewItem {
  /** Absent = yt-dlp, as it always has been. */
  kind?: DownloadKind;
  metadata: MediaMetadata;
  settings: Omit<DownloadSettings, 'retryCount' | 'startImmediately'> & { startImmediately?: boolean };
  /** The size, if something already knows it (a chosen format, a history
   * row). Unknown is 0, which every view shows as unknown — not a guess. */
  totalBytes?: number;
}

/**
 * The one way a queue item is made. There were eight, and they disagreed: a
 * size placeholder of 500 MB (shown as "x / 476.8 MB" and skewing the Dock's
 * byte-weighted progress), 10 MB or 0; a retryCount copied three ways and
 * read by nothing (REVIEW 2026-09-28 A-2). An item added with "Start
 * immediately" off is held ('ready') until the user starts it.
 */
export function buildItem({ kind, metadata, settings, totalBytes }: NewItem): DownloadItem {
  const startImmediately = settings.startImmediately ?? true;
  return {
    id: generateId(),
    metadata,
    settings: { ...settings, startImmediately },
    status: startImmediately ? 'queued' : 'ready',
    progress: 0,
    speed: 0,
    eta: 0,
    downloadedBytes: 0,
    totalBytes: totalBytes && totalBytes > 0 ? totalBytes : 0,
    retryAttempt: 0,
    ...(kind ? { kind } : {}),
  };
}

/** A Library row as a new download, queued now whatever it was held for then. */
export function queueAgain(item: HistoryItem): DownloadItem {
  const { url } = item.metadata.source;
  return buildItem({
    metadata: item.metadata,
    settings: { ...item.settings, startImmediately: true },
    totalBytes: item.totalBytes || item.settings.format?.fileSize,
    kind: item.settings.convertPreset ? 'convert' : isTorrentUrl(url) ? 'torrent' : isDirectFileUrl(url) ? 'direct' : undefined,
  });
}

/** Metadata for a link nothing has looked up yet. */
export function linkMetadata(url: string, title: string, domain: string, extra: Partial<MediaMetadata> = {}): MediaMetadata {
  return {
    title,
    duration: 0,
    thumbnail: '',
    source: { url, domain, addedAt: new Date().toISOString() },
    formats: [],
    ...extra,
  };
}

/** A start time worth keeping: a valid date still in the future. */
function futureTime(iso: string | undefined, now: number): string | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > now ? new Date(ms).toISOString() : undefined;
}

/**
 * Add-time choices (2.7) on a freshly built item. Each applies where it means
 * something and is dropped elsewhere: a clip only to yt-dlp items, a checksum
 * only to direct files, a start time only while it is still ahead.
 */
export function applyAddOptions(item: DownloadItem, options: AddOptions | undefined, now = Date.now()): DownloadItem {
  if (!options) return item;
  const settings = { ...item.settings };
  let status = item.status;
  if (options.hold) {
    settings.startImmediately = false;
    if (status === 'queued') status = 'ready';
  }
  // Held is held: it doesn't start by itself at a time either.
  const startAt = options.hold ? undefined : futureTime(options.startAt, now);
  if (startAt) settings.startAt = startAt;
  if (options.whenComplete) settings.whenComplete = options.whenComplete;
  if (options.speedLimitMBps !== undefined) {
    if (options.speedLimitMBps > 0) settings.speedLimit = Math.round(options.speedLimitMBps * 1024 * 1024);
    else delete settings.speedLimit;
  }
  const ytdlp = !item.kind || item.kind === 'http';
  if (ytdlp) {
    const clipStart = options.clipStart?.trim();
    const clipEnd = options.clipEnd?.trim();
    if (clipStart) settings.clipStart = clipStart;
    if (clipEnd) settings.clipEnd = clipEnd;
    if (options.splitChapters && !clipStart && !clipEnd) settings.splitChapters = true;
  }
  if (item.kind === 'direct') {
    const sha = normalizeSha256(options.sha256);
    if (sha) settings.sha256 = sha;
  }
  return { ...item, settings, status };
}

/** How many of the ones behind "More options" are set. When it starts is always
 * in view. */
export function countAddOptions(o: AddOptions): number {
  return [o.whenComplete, o.speedLimitMBps !== undefined, o.clipStart || o.clipEnd, o.splitChapters, o.sha256]
    .filter(Boolean).length;
}
