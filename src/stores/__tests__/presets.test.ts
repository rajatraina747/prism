import { describe, it, expect } from 'vitest';
import { applyPreset, matchingPreset, presetChoice, savePreset, usablePresets } from '../presets';
import type { AddPreset, BatchChoice } from '@/types/models';

const preset = (over: Partial<AddPreset> = {}): AddPreset => ({
  id: 'p1', name: 'Podcasts', audioOnly: true, quality: '1080p', audioQuality: 'm4a', options: {}, ...over,
});

describe('presetChoice', () => {
  it('leaves out what belongs to one download', () => {
    const choice: BatchChoice = {
      audioOnly: false, quality: '720p', audioQuality: 'm4a',
      options: { hold: true, whenComplete: 'open', speedLimitMBps: 0, startAt: '2027-01-01T00:00:00Z', clipStart: '1:00', clipEnd: '2:00', splitChapters: true, sha256: 'a'.repeat(64) },
    };
    // 0 is a choice (unlimited), not an absence.
    expect(presetChoice(choice).options).toEqual({ hold: true, whenComplete: 'open', speedLimitMBps: 0 });
  });
});

describe('applyPreset', () => {
  it('replaces what a preset holds and keeps the rest', () => {
    const next = applyPreset(
      { audioOnly: false, quality: '720p', audioQuality: 'opus', options: { hold: true, speedLimitMBps: 5, startAt: '2027-01-01T00:00:00Z' } },
      preset({ options: { whenComplete: 'notify' } }),
    );
    expect(next).toEqual({
      audioOnly: true, quality: '1080p', audioQuality: 'm4a',
      options: { startAt: '2027-01-01T00:00:00Z', whenComplete: 'notify' },
    });
  });
});

describe('matchingPreset', () => {
  it('ignores the video quality of an audio preset, and the reverse', () => {
    expect(matchingPreset([preset()], { ...preset(), quality: '480p' })?.id).toBe('p1');
    expect(matchingPreset([preset({ audioOnly: false })], { ...preset({ audioOnly: false }), audioQuality: 'opus' })?.id).toBe('p1');
    expect(matchingPreset([preset()], { ...preset(), audioQuality: 'opus' })).toBeUndefined();
  });

  it('treats hold: false as not held', () => {
    expect(matchingPreset([preset()], { ...preset(), options: { hold: false } })?.id).toBe('p1');
  });
});

describe('savePreset', () => {
  it('adds, and replaces one of the same name whatever its case', () => {
    const added = savePreset([preset()], ' Films ', preset({ audioOnly: false }), 'p2');
    expect(added.map(p => [p.id, p.name])).toEqual([['p1', 'Podcasts'], ['p2', 'Films']]);
    const replaced = savePreset(added, 'podcasts', preset({ audioQuality: 'opus' }), 'p3');
    expect(replaced).toHaveLength(2);
    expect(replaced[0]).toMatchObject({ id: 'p1', name: 'podcasts', audioQuality: 'opus' });
  });

  it('needs a name', () => {
    expect(savePreset([], '  ', preset(), 'p2')).toEqual([]);
  });
});

describe('usablePresets', () => {
  it('skips what a backup file got wrong instead of breaking the dialogs', () => {
    expect(usablePresets(undefined)).toEqual([]);
    expect(usablePresets([null, 'x', { id: 1 }, preset({ quality: '9000p' as never })])).toEqual([]);
    const [p] = usablePresets([{ id: 'a', name: 'A', audioOnly: 'yes', quality: 'best', audioQuality: 'flac', options: { speedLimitMBps: -1, whenComplete: 'run', startAt: 'x' } }]);
    expect(p).toEqual({ id: 'a', name: 'A', audioOnly: false, quality: 'best', audioQuality: undefined, options: {} });
  });
});
