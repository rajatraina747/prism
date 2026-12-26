import { describe, it, expect } from 'vitest';
import { applyAddOptions, buildItem, countAddOptions, linkMetadata } from '../build-item';

// REVIEW 2026-09-28 A-2: one way to make a queue item.
describe('buildItem', () => {
  const metadata = linkMetadata('https://example.com/v', 'A video', 'example.com');

  it('makes a queued item with no size guess and no dead retryCount', () => {
    const item = buildItem({ metadata, settings: { format: null, destination: '~/dl', filename: 'A video' } });
    expect(item.status).toBe('queued');
    expect(item.totalBytes).toBe(0);
    expect(item.settings.startImmediately).toBe(true);
    expect('retryCount' in item.settings).toBe(false);
    expect('kind' in item).toBe(false);
  });

  it('holds an item added with Start immediately off, and keeps a known size', () => {
    const item = buildItem({ kind: 'direct', metadata, settings: { format: null, destination: '~/dl', filename: 'x', startImmediately: false }, totalBytes: 1234 });
    expect(item.status).toBe('ready');
    expect(item.totalBytes).toBe(1234);
    expect(item.kind).toBe('direct');
  });

  it('gives every item its own id', () => {
    const settings = { format: null, destination: '~/dl', filename: 'x' };
    expect(buildItem({ metadata, settings }).id).not.toBe(buildItem({ metadata, settings }).id);
  });
});

// 2.7 add-time options: each lands only where it means something.
describe('applyAddOptions', () => {
  const metadata = linkMetadata('https://example.com/v', 'A video', 'example.com');
  const base = { format: null, destination: '~/dl', filename: 'x' };
  const now = Date.parse('2026-12-23T12:00:00Z');
  const sha = 'a'.repeat(64);

  it('leaves the item alone with no options', () => {
    const item = buildItem({ metadata, settings: base });
    expect(applyAddOptions(item, undefined, now)).toBe(item);
  });

  it('holds: added ready, not started', () => {
    const item = applyAddOptions(buildItem({ metadata, settings: base }), { hold: true }, now);
    expect(item.status).toBe('ready');
    expect(item.settings.startImmediately).toBe(false);
  });

  it('keeps a start time only while it is still ahead', () => {
    const ahead = applyAddOptions(buildItem({ metadata, settings: base }), { startAt: '2026-12-24T08:00:00Z' }, now);
    expect(ahead.settings.startAt).toBe('2026-12-24T08:00:00.000Z');
    const past = applyAddOptions(buildItem({ metadata, settings: base }), { startAt: '2026-12-22T08:00:00Z' }, now);
    expect(past.settings.startAt).toBeUndefined();
    const junk = applyAddOptions(buildItem({ metadata, settings: base }), { startAt: 'soon' }, now);
    expect(junk.settings.startAt).toBeUndefined();
  });

  it('sets a speed limit of its own in bytes, and 0 clears the setting\'s', () => {
    const limited = applyAddOptions(buildItem({ metadata, settings: base }), { speedLimitMBps: 2.5 }, now);
    expect(limited.settings.speedLimit).toBe(2.5 * 1024 * 1024);
    const fromSetting = buildItem({ metadata, settings: { ...base, speedLimit: 1024 } });
    expect(applyAddOptions(fromSetting, { speedLimitMBps: 0 }, now).settings.speedLimit).toBeUndefined();
  });

  it('clips only yt-dlp items, and split by chapter only without a clip', () => {
    const video = applyAddOptions(buildItem({ metadata, settings: base }), { clipStart: ' 1:00 ', clipEnd: '2:00', splitChapters: true }, now);
    expect(video.settings).toMatchObject({ clipStart: '1:00', clipEnd: '2:00' });
    expect(video.settings.splitChapters).toBeUndefined();
    const split = applyAddOptions(buildItem({ metadata, settings: base }), { splitChapters: true }, now);
    expect(split.settings.splitChapters).toBe(true);
    const file = applyAddOptions(buildItem({ kind: 'direct', metadata, settings: base }), { clipStart: '1:00' }, now);
    expect(file.settings.clipStart).toBeUndefined();
  });

  it('takes a checksum only for a direct file, and only a valid one', () => {
    const file = applyAddOptions(buildItem({ kind: 'direct', metadata, settings: base }), { sha256: `${sha.toUpperCase()}  disk.iso` }, now);
    expect(file.settings.sha256).toBe(sha);
    const bad = applyAddOptions(buildItem({ kind: 'direct', metadata, settings: base }), { sha256: 'abc' }, now);
    expect(bad.settings.sha256).toBeUndefined();
    const video = applyAddOptions(buildItem({ metadata, settings: base }), { sha256: sha }, now);
    expect(video.settings.sha256).toBeUndefined();
  });

  // A preset can say "by hand" to something that has just been given a time.
  it('holds what is held, whatever time it was given', () => {
    const held = applyAddOptions(buildItem({ metadata, settings: base }), { hold: true, startAt: '2026-12-24T08:00:00Z' }, now);
    expect(held.status).toBe('ready');
    expect(held.settings.startAt).toBeUndefined();
  });

  it('counts what is set behind "More options"', () => {
    expect(countAddOptions({})).toBe(0);
    // When it starts is always in view.
    expect(countAddOptions({ hold: true, startAt: '2026-12-24T08:00:00Z' })).toBe(0);
    expect(countAddOptions({ speedLimitMBps: 0, clipStart: '1:00', clipEnd: '2:00', whenComplete: 'open' })).toBe(3);
  });
});
