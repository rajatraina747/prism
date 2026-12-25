import { usablePresets } from '@/stores/presets';
import type { AppPreferences, BatchChoice } from '@/types/models';

/** The two built-in ways; anything else in `smartModeAs` is a preset's id. */
export const SMART_VIDEO = 'video';
export const SMART_AUDIO = 'audio';

type SmartPreferences = Pick<AppPreferences, 'smartMode' | 'smartModeAs' | 'presets' | 'defaultQuality' | 'audioQuality'>;

/** Which way is chosen. A preset that has since been removed reads as video,
 * in the menu and in what it does alike. */
export function smartModeAs({ smartModeAs: as, presets }: Pick<SmartPreferences, 'smartModeAs' | 'presets'>): string {
  return as === SMART_AUDIO || usablePresets(presets).some(p => p.id === as) ? as : SMART_VIDEO;
}

/**
 * How Smart mode downloads a link, or null while it's off and Prism asks.
 * It settles *how* (video or audio, the quality, a preset's options), never
 * *what*: a playlist still asks which videos and a torrent which files.
 */
export function smartChoice(p: SmartPreferences): BatchChoice | null {
  if (p.smartMode !== true) return null;
  const as = smartModeAs(p);
  const preset = usablePresets(p.presets).find(x => x.id === as);
  if (preset) {
    return {
      audioOnly: preset.audioOnly,
      quality: preset.quality,
      audioQuality: preset.audioQuality ?? p.audioQuality,
      options: { ...preset.options },
    };
  }
  return { audioOnly: as === SMART_AUDIO, quality: p.defaultQuality ?? '1080p', audioQuality: p.audioQuality };
}
