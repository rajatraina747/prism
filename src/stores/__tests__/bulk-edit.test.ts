import { describe, it, expect } from 'vitest';
import { bulkEditPlan, retryable } from '../bulk-edit';
import { queueReducer } from '../queue-reducer';
import type { DownloadItem, DownloadCategory } from '@/types/models';

function makeItem(id: string, overrides: Partial<DownloadItem> = {}): DownloadItem {
  return {
    id,
    metadata: {
      title: `Video ${id}`,
      duration: 60,
      thumbnail: '',
      source: { url: `https://example.com/${id}`, domain: 'example.com', addedAt: '2026-12-23T00:00:00Z' },
      formats: [],
    },
    settings: {
      format: null,
      destination: '~/Downloads/Prism',
      filename: `Video ${id}`,
      retryCount: 3,
      startImmediately: true,
    },
    status: 'queued',
    progress: 0,
    speed: 0,
    eta: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    retryAttempt: 0,
    ...overrides,
  };
}

/** What each item ends up as once its changes are applied, as the provider does. */
function apply(items: DownloadItem[], plan: ReturnType<typeof bulkEditPlan>) {
  return items.map(item => plan.changes.filter(c => c.id === item.id).reduce((q, a) => queueReducer(q, a), [item])[0]);
}

const movies = { id: 'movies', name: 'Movies', destination: '~/Movies', filenameTemplate: '' } as DownloadCategory;

describe('bulkEditPlan', () => {
  it('changes nothing when every field is left as it is', () => {
    const plan = bulkEditPlan([makeItem('a'), makeItem('b')], {});
    expect(plan.changes).toEqual([]);
    expect(plan.changed).toBe(0);
  });

  it('sets a speed limit on everything not running, and says how many', () => {
    const items = [makeItem('a'), makeItem('b', { status: 'paused' }), makeItem('c', { status: 'downloading' })];
    const plan = bulkEditPlan(items, { speedLimit: 2 * 1024 * 1024 });
    expect(plan.applies.speedLimit).toBe(2);
    expect(plan.changed).toBe(2);
    const [a, b, c] = apply(items, plan);
    expect(a.settings.speedLimit).toBe(2097152);
    expect(b.settings.speedLimit).toBe(2097152);
    expect(c.settings.speedLimit).toBeUndefined();
  });

  it('clears a speed limit with null', () => {
    const items = [makeItem('a', { settings: { ...makeItem('a').settings, speedLimit: 500 } })];
    const [a] = apply(items, bulkEditPlan(items, { speedLimit: null }));
    expect(a.settings.speedLimit).toBeUndefined();
  });

  it('gives a start time only to what is queued', () => {
    const items = [makeItem('a'), makeItem('b', { status: 'paused' })];
    const plan = bulkEditPlan(items, { startAt: '2026-12-24T09:00:00.000Z' });
    expect(plan.applies.startAt).toBe(1);
    expect(apply(items, plan)[0].settings.startAt).toBe('2026-12-24T09:00:00.000Z');
  });

  it('adds and removes labels without touching the others', () => {
    const base = makeItem('a').settings;
    const items = [
      makeItem('a', { settings: { ...base, labelIds: ['keep', 'old'] } }),
      makeItem('b', { settings: { ...base, labelIds: ['new'] } }),
    ];
    const plan = bulkEditPlan(items, { addLabels: ['new'], removeLabels: ['old'] });
    const [a, b] = apply(items, plan);
    expect(a.settings.labelIds).toEqual(['keep', 'new']);
    // Already had "new" and never had "old": accepted, but nothing changes.
    expect(b.settings.labelIds).toEqual(['new']);
    expect(plan.changed).toBe(1);
  });

  it('files queued items under a category with its folder, running ones by name only', () => {
    const items = [makeItem('a'), makeItem('b', { status: 'downloading' })];
    const [a, b] = apply(items, bulkEditPlan(items, { category: movies }));
    expect(a.settings.categoryId).toBe('movies');
    expect(b.settings.categoryId).toBe('movies');
    expect(b.settings.destination).toBe('~/Downloads/Prism');
  });

  it('applies several fields to one item in order', () => {
    const items = [makeItem('a')];
    const plan = bulkEditPlan(items, { whenComplete: 'notify', speedLimit: 1024 });
    const [a] = apply(items, plan);
    expect(a.settings.whenComplete).toBe('notify');
    expect(a.settings.speedLimit).toBe(1024);
    expect(plan.changed).toBe(1);
  });
});

describe('retryable', () => {
  it('is the failed ones', () => {
    const items = [makeItem('a', { status: 'failed' }), makeItem('b', { status: 'paused' }), makeItem('c', { status: 'failed' })];
    expect(retryable(items).map(i => i.id)).toEqual(['a', 'c']);
  });
});
