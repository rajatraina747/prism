import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, type AddPreset } from '@/types/models';
import { smartChoice, smartModeAs } from '../smart-mode';

const PODCASTS: AddPreset = { id: 'pod', name: 'Podcasts', audioOnly: true, quality: '1080p', audioQuality: 'm4a', options: { hold: true } };
const prefs = { ...DEFAULT_PREFERENCES, smartMode: true, defaultQuality: '720p' as const, presets: [PODCASTS] };

describe('smart mode', () => {
  it('is off unless switched on', () => {
    expect(smartChoice(DEFAULT_PREFERENCES)).toBeNull();
    expect(smartChoice({ ...prefs, smartMode: 'yes' as unknown as boolean })).toBeNull();
  });

  it('downloads video or audio at the default quality', () => {
    expect(smartChoice(prefs)).toMatchObject({ audioOnly: false, quality: '720p' });
    expect(smartChoice({ ...prefs, smartModeAs: 'audio' })).toMatchObject({ audioOnly: true, audioQuality: prefs.audioQuality });
  });

  it('uses a preset, options and all', () => {
    expect(smartChoice({ ...prefs, smartModeAs: 'pod' })).toEqual({ audioOnly: true, quality: '1080p', audioQuality: 'm4a', options: { hold: true } });
  });

  it('goes back to video when its preset is removed', () => {
    const gone = { ...prefs, smartModeAs: 'pod', presets: [] };
    expect(smartModeAs(gone)).toBe('video');
    expect(smartChoice(gone)).toMatchObject({ audioOnly: false, quality: '720p' });
  });
});
