import type { DownloadItem, DownloadCategory, PostCompletionAction } from '@/types/models';
import { queueReducer, type QueueAction } from '@/stores/queue-reducer';

/** A change to one item's settings, as the queue reducer takes it. */
export type ItemChange = QueueAction & { id: string };

/**
 * One edit for several downloads at once. Every field left undefined is left
 * as it is on each item; null clears it (back to the setting, or no limit).
 */
export interface BulkEdit {
  category?: DownloadCategory | null;
  addLabels?: string[];
  removeLabels?: string[];
  /** null = follow the setting. */
  whenComplete?: PostCompletionAction | null;
  /** RFC 3339; null = no start time. */
  startAt?: string | null;
  /** Bytes per second; null or 0 = no limit. */
  speedLimit?: number | null;
}

export type BulkField = 'category' | 'labels' | 'whenComplete' | 'startAt' | 'speedLimit';

/** The reducer actions one item needs, field by field. */
function fieldChanges(item: DownloadItem, edit: BulkEdit): Partial<Record<BulkField, ItemChange>> {
  const id = item.id;
  const out: Partial<Record<BulkField, ItemChange>> = {};
  if (edit.category !== undefined) out.category = { type: 'setCategory', id, category: edit.category };
  const add = edit.addLabels ?? [];
  const remove = edit.removeLabels ?? [];
  if (add.length > 0 || remove.length > 0) {
    const current = item.settings.labelIds ?? [];
    const next = [...current.filter(l => !remove.includes(l)), ...add.filter(l => !current.includes(l) && !remove.includes(l))];
    out.labels = { type: 'setLabels', id, labelIds: next };
  }
  if (edit.whenComplete !== undefined) out.whenComplete = { type: 'setWhenComplete', id, action: edit.whenComplete };
  if (edit.startAt !== undefined) out.startAt = { type: 'setStartAt', id, startAt: edit.startAt };
  if (edit.speedLimit !== undefined) out.speedLimit = { type: 'setSpeedLimit', id, bytesPerSec: edit.speedLimit };
  return out;
}

export interface BulkPlan {
  /** Every change to send, in order; the provider folds each item's into one. */
  changes: ItemChange[];
  /** How many of the items each field can still be changed on. A start time
   * only applies to what is queued, a speed limit to what isn't running:
   * the reducer's own guards decide, so this can't drift from them. */
  applies: Record<BulkField, number>;
  /** Items whose settings actually end up different. */
  changed: number;
}

export function bulkEditPlan(items: DownloadItem[], edit: BulkEdit): BulkPlan {
  const applies: Record<BulkField, number> = { category: 0, labels: 0, whenComplete: 0, startAt: 0, speedLimit: 0 };
  const changes: ItemChange[] = [];
  let changed = 0;
  for (const item of items) {
    let current = item;
    for (const [field, action] of Object.entries(fieldChanges(item, edit)) as [BulkField, ItemChange][]) {
      const [next] = queueReducer([current], action);
      // The reducer hands the item back untouched when its guard refuses.
      if (next === current) continue;
      applies[field] += 1;
      changes.push(action);
      current = next;
    }
    if (JSON.stringify(current.settings) !== JSON.stringify(item.settings)) changed += 1;
  }
  return { changes, applies, changed };
}

/** Failed downloads among these: the ones Retry acts on. */
export function retryable(items: DownloadItem[]): DownloadItem[] {
  return items.filter(i => i.status === 'failed');
}
