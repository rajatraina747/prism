import { describe, expect, it } from 'vitest';
import { buildSharedItem } from '@/stores/torrent-item';
import { folderNeeds } from '@/stores/disk-forecast';

describe("a torrent of the user's own files", () => {
  it('stays where the files are and needs no more disk', () => {
    const item = buildSharedItem('magnet:?xt=urn:btih:abc&dn=Mine', 'Mine', '/Users/me/Music');
    expect(item).toMatchObject({ kind: 'torrent', ownFiles: true, status: 'queued', settings: { destination: '/Users/me/Music' } });
    expect(folderNeeds([{ ...item, totalBytes: 5_000 }])).toEqual([]);
  });
});
