import { describe, expect, it } from 'vitest';
import { clockSeconds, convertItem, convertSource, isMediaFile, sizesBelow, tooLongFor, trimProblem } from '@/stores/convert';
import { queueAgain } from '@/stores/build-item';
import { backfillFromHistory, resetStats } from '@/stores/stats';
import type { HistoryItem } from '@/types/models';

const row = (over: Partial<HistoryItem> = {}): HistoryItem => ({
  id: 'h1',
  metadata: { title: 'Holiday', duration: 185, thumbnail: 't.jpg', source: { url: 'https://example.com/v', domain: 'example.com', addedAt: '' }, formats: [] },
  settings: { format: null, destination: '/v', filename: 'Holiday', startImmediately: true },
  status: 'completed',
  completedAt: '2026-12-20T10:00:00Z',
  fileSize: 1000,
  filePath: '/v/Holiday.mkv',
  ...over,
} as HistoryItem);

describe('convert', () => {
  it('reads times the way clip.rs does', () => {
    expect(clockSeconds('83')).toBe(83);
    expect(clockSeconds('1:23')).toBe(83);
    expect(clockSeconds('1:01:23.5')).toBe(3683.5);
    for (const bad of ['', 'abc', '1:2:3:4', '-5', '1:']) expect(clockSeconds(bad)).toBeNull();
  });

  it('says what is wrong with a trim', () => {
    expect(trimProblem('', '', 100)).toBeNull();
    expect(trimProblem('x', '', 100)).toBe('start');
    expect(trimProblem('', 'x', 100)).toBe('end');
    expect(trimProblem('0:20', '0:10', 100)).toBe('order');
    expect(trimProblem('2:00', '', 100)).toBe('beyond');
    // An unknown length can't rule anything out.
    expect(trimProblem('2:00', '', 0)).toBeNull();
  });

  it('spots a size limit that is out of reach', () => {
    expect(tooLongFor(100_000_000, 'mp4-h264', 7200)).toBe(true);
    expect(tooLongFor(200_000_000, 'mp4-h264', 7200)).toBe(false);
    expect(tooLongFor(100_000_000, 'mp3', 7200)).toBe(false);
    expect(tooLongFor(1, 'mp3', 0)).toBe(false);
  });

  it('offers only smaller pictures, or all when the size is unknown', () => {
    expect(sizesBelow(1080)).toEqual([720, 480, 360]);
    expect(sizesBelow(null)).toHaveLength(6);
  });

  it('knows which Library rows have a file to convert', () => {
    expect(convertSource(row())).toMatchObject({ path: '/v/Holiday.mkv', duration: 185 });
    expect(convertSource(row({ status: 'failed' }))).toBeNull();
    expect(convertSource(row({ filePath: undefined }))).toBeNull();
    expect(convertSource(row({ filePath: '/v/disc.iso' }))).toBeNull();
    // A clip is shorter than the video its metadata describes.
    expect(convertSource(row({ settings: { ...row().settings, clipEnd: '0:10' } }))?.duration).toBe(0);
  });

  it('queues only the settings the format can use', () => {
    const src = { path: '/v/Holiday.mkv', title: 'Holiday' };
    const all = { maxHeight: 720, maxBytes: 25_000_000, start: ' 0:10 ', end: '' };
    const mp4 = convertItem(src, { preset: 'mp4-h264', ...all }, '/d');
    expect(mp4).toMatchObject({ kind: 'convert', status: 'queued', metadata: { source: { url: '/v/Holiday.mkv', domain: 'Holiday.mkv' } } });
    expect(mp4.settings).toMatchObject({ convertMaxHeight: 720, convertMaxBytes: 25_000_000, clipStart: '0:10', destination: '/d' });
    expect(mp4.settings.clipEnd).toBeUndefined();
    const mp3 = convertItem(src, { preset: 'mp3', ...all }, '/d').settings;
    expect(mp3.convertMaxHeight).toBeUndefined();
    expect(mp3.convertMaxBytes).toBe(25_000_000);
    const remux = convertItem(src, { preset: 'mp4-remux', ...all }, '/d').settings;
    expect([remux.convertMaxHeight, remux.convertMaxBytes]).toEqual([undefined, undefined]);
  });

  it('converts again from the Library, and counts as no download', () => {
    const converted = row({ settings: { ...row().settings, convertPreset: 'mp3' } });
    expect(queueAgain(converted).kind).toBe('convert');
    const empty = resetStats();
    expect(backfillFromHistory(empty, [converted])).toBe(empty);
  });

  it('tells media from other files', () => {
    expect(isMediaFile('A.MKV')).toBe(true);
    expect(isMediaFile('a.m2ts')).toBe(true);
    expect(isMediaFile('a.srt')).toBe(false);
  });
});
