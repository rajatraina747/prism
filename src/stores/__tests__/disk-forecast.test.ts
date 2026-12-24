import { describe, expect, it } from 'vitest';
import type { DownloadItem } from '@/types/models';
import { folderNeeds, shortfalls } from '@/stores/disk-forecast';

const GB = 1e9;
const format = (fileSize: number) => ({ id: 'f', label: '1080p', resolution: '1080p', container: 'mp4', codec: 'h264', fileSize, quality: 'high' as const });

function item(over: Omit<Partial<DownloadItem>, 'settings'> & { settings?: Partial<DownloadItem['settings']> } = {}): DownloadItem {
  const { settings, ...rest } = over;
  return {
    id: 'x', status: 'queued', progress: 0, speed: 0, eta: 0, downloadedBytes: 0, totalBytes: 0, retryAttempt: 0,
    metadata: { title: 'T', duration: 1, thumbnail: '', source: { url: 'https://e.com', domain: 'e.com', addedAt: '' }, formats: [] },
    ...rest,
    settings: { format: null, destination: '/a', filename: 't', startImmediately: true, ...settings },
  };
}
const need = (...items: DownloadItem[]) => folderNeeds(items)[0];

describe('what the queue still needs', () => {
  it('counts what is left of a direct download, with no second copy', () => {
    expect(need(item({ kind: 'direct', status: 'downloading', totalBytes: 10 * GB, downloadedBytes: 4 * GB })))
      .toEqual({ folder: '/a', bytes: 6 * GB, merge: 0, unknown: 0 });
  });

  it('leaves room to join one video at a time, not all of them', () => {
    const got = need(item({ settings: { format: format(3 * GB) } }), item({ settings: { format: format(5 * GB) } }));
    expect(got).toMatchObject({ bytes: 8 * GB, merge: 5 * GB });
  });

  it('takes the format’s size while yt-dlp has only counted the picture', () => {
    const got = need(item({ status: 'downloading', totalBytes: 4 * GB, downloadedBytes: 1 * GB, settings: { format: format(5 * GB) } }));
    expect(got.bytes).toBe(4 * GB);
  });

  it('needs only the second copy once everything is fetched', () => {
    const got = need(item({ status: 'downloading', stage: 'processing', totalBytes: 4 * GB, settings: { format: format(5 * GB) } }));
    expect(got).toMatchObject({ bytes: 0, merge: 5 * GB });
  });

  it('ignores what is paused, held or seeding', () => {
    expect(folderNeeds((['paused', 'ready', 'seeding', 'failed'] as const).map(status => item({ status, totalBytes: GB })))).toEqual([]);
  });

  it('counts only the picked files of a torrent', () => {
    const files = [{ name: 'a', size: 2 * GB, progress: 0 }, { name: 'b', size: 30 * GB, progress: 0 }];
    expect(need(item({ kind: 'torrent', status: 'downloading', totalBytes: 32 * GB, files, settings: { selectedFiles: [0] } })).bytes).toBe(2 * GB);
    expect(need(item({ kind: 'torrent', totalBytes: 32 * GB, files })).bytes).toBe(32 * GB);
  });

  it('says when a size isn’t known instead of guessing', () => {
    const got = need(
      item(),
      item({ kind: 'convert' }),
      item({ settings: { format: format(5 * GB), clipStart: '0:10' } }),
      item({ settings: { format: format(5 * GB), audioOnly: true } }),
      item({ kind: 'convert', settings: { convertMaxBytes: GB } }),
    );
    expect(got).toEqual({ folder: '/a', bytes: GB, merge: 0, unknown: 4 });
  });
});

describe('which disks fall short', () => {
  const n = (folder: string, bytes: number, merge = 0, unknown = 0) => ({ folder, bytes, merge, unknown });
  const d = (disk: string, freeBytes: number) => ({ disk, freeBytes });

  it('adds up folders that share a disk', () => {
    const disks = [d('1', 9 * GB), d('1', 9 * GB)];
    expect(shortfalls([n('/a', 4 * GB), n('/b', 6 * GB, 0, 2)], disks))
      .toEqual([{ folder: '/b', otherFolders: 1, needed: 10 * GB, free: 9 * GB, unknown: 2 }]);
  });

  it('keeps separate disks apart, worst first', () => {
    const got = shortfalls([n('/a', 4 * GB), n('/b', 9 * GB), n('/c', GB)], [d('1', 3 * GB), d('2', GB), d('3', 2 * GB)]);
    expect(got.map(s => s.folder)).toEqual(['/b', '/a']);
  });

  it('counts the room joining needs', () => {
    expect(shortfalls([n('/a', 5 * GB, 5 * GB)], [d('1', 8 * GB)])).toHaveLength(1);
    expect(shortfalls([n('/a', 5 * GB, 5 * GB)], [d('1', 10 * GB)])).toEqual([]);
  });

  it('says nothing about a disk it couldn’t read', () => {
    expect(shortfalls([n('/a', 5 * GB), n('/b', 5 * GB)], [null, undefined])).toEqual([]);
  });
});
