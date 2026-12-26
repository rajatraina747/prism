import { describe, expect, it } from 'vitest';
import { coverText, initials } from '../cover-text';

describe('coverText', () => {
  it.each([
    ['Harbour Lights and the Lost Compass S01E02 1080p WEB H264-GROUP', 'S01E02'],
    ['show.s3e7.720p.hdtv.x264', 'S03E07'],
    ['Grand.Prix.2026x11.Race.UHD.4K-HLG', '2026x11'],
    ['Motor Show 17x01 720p', '17x01'],
    ['Night Shift (2016) Season 1-6 S01-S06 + Extras (1080p BluRay x265)', 'S01–S06'],
    ['Island Days Season  9 Complete 144 - 195 720p HDTV x264', 'S09'],
    ['The.Kitchen.S02.1080p.WEB', 'S02'],
    ['Metropolis (1927) 1080p BrRip x264', '1927'],
    ['ubuntu-26.04-desktop-amd64.iso', 'ISO'],
  ])('%s → %s', (title, text) => { expect(coverText(title)).toBe(text); });

  it('goes by the file when the name has no kind of its own', () => {
    expect(coverText('Some Game', 'Some.Game.rar')).toBe('RAR');
  });

  it("reads no kind into a folder's name", () => {
    expect(coverText('Motor.Show', null)).toBeNull();
  });

  it('takes no resolution, codec or version for a year, an episode or a kind', () => {
    expect(coverText('A Film 1920x1080 2160p x264')).toBeNull();
    expect(coverText('Some Game (v1.2.4.0)')).toBeNull();
  });
});

describe('initials', () => {
  it.each([
    ['Garden Studio', 'GS'],
    ['What on earth!? – talks', 'WO'],
    ['99% Curious', '9C'],
    ['talks', 'T'],
    ['日本 語', '日語'],
    ['!?', null],
  ])('%s → %s', (name, text) => { expect(initials(name)).toBe(text); });
});
