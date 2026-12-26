import { expect, it } from 'vitest';
import { trackerList } from '../trackers';

const LIST = ['udp://a.example:1/announce', 'udp://b.example:2/announce', 'https://c.example/announce'];

// Pasted into a one-line box, a list's line breaks become spaces, and every
// tracker but the first was lost (2.11).
it.each(['\n', '\r\n', '\n\n', ' ', ', ', ',\n', '\t'])('reads a list parted by %j', between => {
  expect(trackerList(` ${LIST.join(between)}\n`)).toEqual(LIST);
});

it('has nothing in an empty one', () => {
  expect(trackerList(' \n')).toEqual([]);
});
