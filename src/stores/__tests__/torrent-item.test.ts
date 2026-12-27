import { describe, it, expect } from 'vitest';
import { buildTorrentItem, byFolder, folderAndName, importedTorrentItems, magnetFacts } from '../torrent-item';

const A = 'magnet:?xt=urn:btih:AAAA&dn=Show';
const B = 'magnet:?xt=urn:btih:bbbb&dn=Film';

describe('importedTorrentItems', () => {
  it('adds each torrent paused, in its own folder or the default', () => {
    const items = importedTorrentItems(
      [{ magnet: A, savePath: '/Volumes/Media/TV' }, { magnet: B, savePath: null }],
      [],
      '~/Downloads/Prism',
    );
    expect(items.map(i => [i.status, i.settings.destination, i.kind])).toEqual([
      ['paused', '/Volumes/Media/TV', 'torrent'],
      ['paused', '~/Downloads/Prism', 'torrent'],
    ]);
    expect(items.every(i => i.settings.startImmediately === false)).toBe(true);
  });

  it('skips torrents already in the queue, and duplicates within the import', () => {
    const queued = buildTorrentItem('magnet:?xt=urn:btih:aaaa', '/dl');
    const items = importedTorrentItems([{ magnet: A, savePath: null }, { magnet: B, savePath: null }, { magnet: B, savePath: null }], [queued], '/dl');
    expect(items.map(i => i.metadata.source.url)).toEqual([B]);
  });
});

describe('folderAndName', () => {
  // A dozen "English.srt" couldn't be told apart.
  it('says which folder each is in, without the one they are all in', () => {
    expect(folderAndName(['Films/One/one.mkv', 'Films/One/Subs/English.srt', 'Films/Two/Subs/English.srt', 'Films/Read me.txt'])).toEqual([
      { file: 'one.mkv', folder: 'One' },
      { file: 'English.srt', folder: 'One/Subs' },
      { file: 'English.srt', folder: 'Two/Subs' },
      { file: 'Read me.txt', folder: '' },
    ]);
  });

  it('takes one file, none, and names written on Windows', () => {
    expect(folderAndName(['disc.iso'])).toEqual([{ file: 'disc.iso', folder: '' }]);
    expect(folderAndName([])).toEqual([]);
    expect(folderAndName(['Show\\S1\\one.mkv', 'Show\\S2\\one.mkv'])).toEqual([{ file: 'one.mkv', folder: 'S1' }, { file: 'one.mkv', folder: 'S2' }]);
  });
});

describe('byFolder', () => {
  it('puts the files by their first folder, in the order a person would, and each keeps its place', () => {
    expect(byFolder(['Show/Season 10/e1.mkv', 'Show/Season 2/e10.mkv', 'Show/Season 2/Before/e1.srt', 'Show/Season 2/e9.mkv', 'Show/Read me.txt'])).toEqual([
      { folder: '', files: [{ index: 4, name: 'Read me.txt' }] },
      { folder: 'Season 2', files: [{ index: 3, name: 'e9.mkv' }, { index: 1, name: 'e10.mkv' }, { index: 2, name: 'Before/e1.srt' }] },
      { folder: 'Season 10', files: [{ index: 0, name: 'e1.mkv' }] },
    ]);
  });
});

describe('magnetFacts', () => {
  it('reads what a magnet link says of itself', () => {
    const hash = 'c'.repeat(40);
    expect(magnetFacts(`magnet:?dn=A+film&xt=urn:btih:${hash}&tr=udp%3A%2F%2Fone.example%3A1337&tr=https://two.example/announce`))
      .toEqual({ infoHash: hash, trackers: ['udp://one.example:1337', 'https://two.example/announce'] });
  });

  it('has nothing to say of a .torrent file', () => {
    expect(magnetFacts('/Users/me/film.torrent')).toEqual({ trackers: [] });
    expect(magnetFacts('https://example.com/film.torrent?xt=urn:btih:abc')).toEqual({ trackers: [] });
  });
});
