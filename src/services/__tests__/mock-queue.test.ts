import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MockPrismService } from '../mock';
import type { ArchivedEntry, QueuePatch } from '@/stores/remote-queue';
import { buildItem, linkMetadata } from '@/stores/build-item';
import type { SessionStats } from '@/types/models';

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const item = (id = 'a') => ({
  ...buildItem({ metadata: linkMetadata('https://example.com/v', 'A video', 'example.com'), settings: { format: null, destination: '~/dl', filename: 'x' } }),
  id,
  totalBytes: 1_000_000,
});

// REVIEW 2026-09-28 A-1: the web demo's queue behind Rust's interface.
describe('MockQueue', () => {
  it('starts what is added, reports patches, and archives what finishes', async () => {
    const service = new MockPrismService();
    vi.spyOn(Math, 'random').mockReturnValue(0.99); // no simulated failure
    const patches: QueuePatch[] = [];
    const archived: ArchivedEntry[] = [];
    service.queue.subscribe({ changed: p => patches.push(p), archived: e => archived.push(...e), notice: () => {}, whenDone: () => {} });
    await service.queue.add(item());
    expect(patches[patches.length - 1]?.items.some(i => i.id === 'a' && i.status === 'downloading')).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(archived.map(e => e.history.status)).toEqual(['completed']);
    expect((await service.queue.snapshot()).items).toHaveLength(0);
  });

  it('pauses and resumes', async () => {
    const service = new MockPrismService();
    service.queue.subscribe({ changed: () => {}, archived: () => {}, notice: () => {}, whenDone: () => {} });
    await service.queue.add(item('b'));
    await service.queue.pause('b');
    expect((await service.queue.snapshot()).items[0].status).toBe('paused');
    await service.queue.resume('b');
    expect((await service.queue.snapshot()).items[0].status).toBe('downloading');
  });

  // The demo made its totals up: 15 peers under a torrent with 23.
  it('counts the peers its torrents have, and none once they are paused', async () => {
    const service = new MockPrismService();
    let stats: SessionStats | undefined;
    service.onSessionStats(s => { stats = s; });
    for (const id of ['a', 'b']) await service.queue.add({ ...item(id), kind: 'torrent', totalBytes: 1e12 });
    await vi.advanceTimersByTimeAsync(1000);
    const [a, b] = (await service.queue.snapshot()).items;
    expect(a.peers).toBeGreaterThan(0);
    expect(stats).toMatchObject({ activeTorrents: 2, peersLive: a.peers! + b.peers!, uploadBps: a.uploadSpeed! + b.uploadSpeed! });
    await service.queue.pauseAll();
    await vi.advanceTimersByTimeAsync(0);
    expect(stats).toMatchObject({ activeTorrents: 0, peersLive: 0, uploadBps: 0 });
  });
});
