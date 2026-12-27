import type { DownloadItem, DownloadSettings, HistoryItem } from '@/types/models';

// The desktop app's queue lives in Rust (src-tauri/src/queue.rs); the page
// keeps a copy to render, kept current by the patches Rust sends. Pure, so
// the one rule that matters — a patch applies exactly, in order — is tested.

/** What `queue-changed` carries: the items that changed (whole), the ones
 * removed, and the new order when it moved. */
export interface QueuePatch {
  /** Rust numbers every patch; a snapshot says which one it reflects. */
  seq?: number;
  items: DownloadItem[];
  removed: string[];
  order?: string[];
}

/** What `queue-archived` carries for each item that moved to the Library. */
export interface ArchivedEntry {
  history: HistoryItem;
  item: DownloadItem;
  /** 'final': the item left the queue (counted in statistics). 'seeding': a
   * torrent listed while it seeds; 'update': that entry changed. */
  stage?: 'final' | 'seeding' | 'update';
}

/** What `queue-notice` carries (queue.rs `Notice`). */
export interface QueueNotice {
  kind: 'completed' | 'failed' | 'quality' | 'skipped';
  id: string;
  title: string;
  /** A conversion, not a download. */
  converted?: boolean;
  message?: string;
  engineCode?: import('@/services/errors').EngineErrorCode;
  requested?: number;
  actual?: number;
}

/** What's different in an item's settings; null for what it no longer has. */
export type SettingsChange = { [K in keyof DownloadSettings]?: DownloadSettings[K] | null };

/** The page works a change out from the copy it has, which can be a moment
 * old: with the whole of the settings sent, a second change put the first back
 * (2026-12-27). */
export function settingsChange(before: DownloadSettings, after: DownloadSettings): SettingsChange {
  const keys = Object.keys({ ...before, ...after }) as (keyof DownloadSettings)[];
  return Object.fromEntries(keys
    .filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(key => [key, after[key] ?? null]));
}

/** As `change_settings` in queue_rules.rs does it. */
export function changeSettings(settings: DownloadSettings, change: SettingsChange): DownloadSettings {
  const next = { ...settings, ...change };
  for (const key of Object.keys(change) as (keyof DownloadSettings)[]) if (change[key] === null) delete next[key];
  return next as DownloadSettings;
}

export type RemoteQueueAction =
  | { type: 'snapshot'; items: DownloadItem[] }
  | { type: 'patch'; patch: QueuePatch };

export function applyQueuePatch(queue: DownloadItem[], patch: QueuePatch): DownloadItem[] {
  const removed = new Set(patch.removed);
  const changed = new Map(patch.items.map(i => [i.id, i]));
  // Rust sends a torrent's file list and piece map only when they change
  // (REVIEW 2026-09-28 P-4): a patch without them keeps the ones we have.
  const merged = (old: DownloadItem, incoming: DownloadItem): DownloadItem => ({
    ...incoming,
    ...(!('files' in incoming) && old.files ? { files: old.files } : {}),
    ...(!('pieces' in incoming) && old.pieces ? { pieces: old.pieces } : {}),
  });
  let next = queue.filter(i => !removed.has(i.id)).map(i => {
    const incoming = changed.get(i.id);
    return incoming ? merged(i, incoming) : i;
  });
  // Items new to the page (added, or changed before it saw them).
  const known = new Set(next.map(i => i.id));
  for (const item of patch.items) {
    if (!known.has(item.id) && !removed.has(item.id)) next.push(item);
  }
  if (patch.order) {
    const at = new Map(patch.order.map((id, n) => [id, n]));
    next = [...next].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity));
  }
  return next;
}

export function remoteQueueReducer(queue: DownloadItem[], action: RemoteQueueAction): DownloadItem[] {
  switch (action.type) {
    case 'snapshot':
      return action.items;
    case 'patch':
      return applyQueuePatch(queue, action.patch);
  }
}

/** The patches that arrived before the snapshot but are newer than it. The
 * page subscribes first and asks for the snapshot second; the answer can land
 * after a patch Rust sent later, and a snapshot that simply replaced the
 * queue then undid that patch — a removed item came back as a stale row
 * (REVIEW 2026-09-28 C-9). */
export function patchesAfter(early: QueuePatch[], snapshotSeq: number): QueuePatch[] {
  return early.filter(p => p.seq === undefined || p.seq > snapshotSeq);
}
