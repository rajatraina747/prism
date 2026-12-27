import { describe, it, expect } from 'vitest';
import { applyQueuePatch, changeSettings, settingsChange } from '@/stores/remote-queue';
import type { DownloadItem, DownloadSettings } from '@/types/models';

const item = (id: string, status: DownloadItem['status'] = 'queued', progress = 0) =>
  ({ id, status, progress } as unknown as DownloadItem);

describe('applyQueuePatch', () => {
  it('replaces changed items, drops removed ones and appends new ones', () => {
    const q = [item('a'), item('b'), item('c')];
    const next = applyQueuePatch(q, { items: [item('b', 'downloading', 40), item('d')], removed: ['a'] });
    expect(next.map(i => [i.id, i.status, i.progress])).toEqual([['b', 'downloading', 40], ['c', 'queued', 0], ['d', 'queued', 0]]);
  });

  it('follows a new order', () => {
    const next = applyQueuePatch([item('a'), item('b'), item('c')], { items: [], removed: [], order: ['c', 'a', 'b'] });
    expect(next.map(i => i.id)).toEqual(['c', 'a', 'b']);
  });

  it('an item removed and changed in one patch stays removed', () => {
    expect(applyQueuePatch([item('a')], { items: [item('a', 'completed')], removed: ['a'] })).toEqual([]);
  });

  it('keeps the same objects for items that did not change', () => {
    const b = item('b');
    const next = applyQueuePatch([item('a'), b], { items: [item('a', 'paused')], removed: [] });
    expect(next[1]).toBe(b);
  });
});

describe('a change to an item’s settings', () => {
  const settings = (over: Partial<DownloadSettings> = {}) => ({ format: null, destination: '/d', filename: 'x', labelIds: ['l1'], ...over }) as DownloadSettings;

  it('is only what differs, with null for what has gone', () => {
    expect(settingsChange(settings(), settings({ speedLimit: 1024, labelIds: ['l1', 'l2'] }))).toEqual({ speedLimit: 1024, labelIds: ['l1', 'l2'] });
    expect(settingsChange(settings(), settings({ labelIds: undefined }))).toEqual({ labelIds: null });
    expect(settingsChange(settings(), settings())).toEqual({});
  });

  it('leaves the others, and those that were null already', () => {
    expect(changeSettings(settings(), { labelIds: null, speedLimit: 1024 })).toEqual({ format: null, destination: '/d', filename: 'x', speedLimit: 1024 });
  });
});
