import { describe, it, expect } from 'vitest';
import { itemsToStart, isSlowTorrent, SLOW_TORRENT_SECS } from '@/stores/slots';
import type { DownloadItem } from '@/types/models';

const NOW = new Date('2026-09-26T12:00:00Z');
const ago = (secs: number) => new Date(NOW.getTime() - secs * 1000).toISOString();

function item(id: string, over: Partial<DownloadItem>): DownloadItem {
  return {
    id,
    metadata: { title: id, duration: 0, thumbnail: '', source: { url: `https://x/${id}`, domain: 'x', addedAt: ago(0) }, formats: [] },
    settings: { format: null, destination: '/d', filename: id, retryCount: 0, startImmediately: true },
    status: 'queued', progress: 0, speed: 0, eta: 0, downloadedBytes: 0, totalBytes: 0, retryAttempt: 0,
    ...over,
  };
}

const all = () => true;

describe('itemsToStart', () => {
  // Regression (REVIEW 2026-09-26): dead magnets held every slot.
  it('stalled torrents no longer block a video', () => {
    const dead = [1, 2, 3].map(i => item(`t${i}`, { kind: 'torrent', status: 'downloading', peerlessSecs: SLOW_TORRENT_SECS, startedAt: ago(900) }));
    const video = item('v', { kind: 'http' });
    const picked = itemsToStart([...dead, video], { transfers: 3, torrents: 3 }, NOW, all);
    expect(picked.map(i => i.id)).toEqual(['v']);
  });

  it('keeps separate pools for torrents and everything else', () => {
    const running = item('t0', { kind: 'torrent', status: 'downloading', speed: 500_000, startedAt: ago(60) });
    const queue = [running, item('t1', { kind: 'torrent' }), item('t2', { kind: 'torrent' }), item('v1', { kind: 'http' }), item('d1', { kind: 'direct' })];
    const picked = itemsToStart(queue, { transfers: 1, torrents: 2 }, NOW, all);
    expect(picked.map(i => i.id)).toEqual(['t1', 'v1']);
  });

  it('frees the slot of a slow torrent so the next one can start', () => {
    const slow = item('t0', { kind: 'torrent', status: 'downloading', speed: 10, startedAt: ago(SLOW_TORRENT_SECS + 1) });
    const picked = itemsToStart([slow, item('t1', { kind: 'torrent' })], { transfers: 3, torrents: 1 }, NOW, all);
    expect(picked.map(i => i.id)).toEqual(['t1']);
  });

  it('respects what may not start yet', () => {
    const picked = itemsToStart([item('a', {}), item('b', {})], { transfers: 3, torrents: 3 }, NOW, i => i.id !== 'a');
    expect(picked.map(i => i.id)).toEqual(['b']);
  });
});

describe('isSlowTorrent', () => {
  it('a fresh torrent still finding peers is not slow', () => {
    expect(isSlowTorrent(item('t', { kind: 'torrent', status: 'downloading', speed: 0, startedAt: ago(30) }), NOW)).toBe(false);
  });
  it('seeding and non-torrents never are', () => {
    expect(isSlowTorrent(item('t', { kind: 'torrent', status: 'seeding', peerlessSecs: 9999 }), NOW)).toBe(false);
    expect(isSlowTorrent(item('v', { kind: 'http', status: 'downloading', startedAt: ago(9999) }), NOW)).toBe(false);
  });
});

// Reported 2026-12-23: with 3 torrents allowed, a 4th and 5th started after a
// few minutes, because one quiet 5-second window read as "slow".
describe('a quiet moment is not a slow torrent', () => {
  const now = new Date('2026-09-26T12:00:00Z');
  const running = (slowSecs: number): DownloadItem => ({
    id: 't', kind: 'torrent', status: 'downloading', speed: 0, slowSecs,
    startedAt: '2026-09-26T11:50:00Z',
  } as DownloadItem);

  it('needs five minutes in a row under the threshold', () => {
    expect(isSlowTorrent(running(4), now)).toBe(false);
    expect(isSlowTorrent(running(SLOW_TORRENT_SECS), now)).toBe(true);
  });

  it('still frees a magnet that never reported after five minutes', () => {
    const waiting = { id: 'm', kind: 'torrent', status: 'downloading', speed: 0, startedAt: '2026-09-26T11:50:00Z' } as DownloadItem;
    expect(isSlowTorrent(waiting, now)).toBe(true);
  });
});
