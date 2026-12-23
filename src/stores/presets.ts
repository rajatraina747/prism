import { isAudioQuality } from '@/lib/audio-quality';
import { QUALITY_CHOICES, type AddOptions, type AddPreset, type BatchChoice } from '@/types/models';

/** What a preset holds, without its name: the add dialogs' current choices. */
export type PresetChoice = Omit<AddPreset, 'id' | 'name'>;

const FINISH = ['nothing', 'notify', 'open', 'reveal'];

/** The options that make sense again on another download. A clip, a checksum
 * and a start time belong to one, so they never get in. */
function reusable(options: AddOptions | undefined): AddPreset['options'] {
  const out: AddPreset['options'] = {};
  if (options?.hold === true) out.hold = true;
  if (options?.whenComplete && FINISH.includes(options.whenComplete)) out.whenComplete = options.whenComplete;
  const speed = options?.speedLimitMBps;
  if (typeof speed === 'number' && Number.isFinite(speed) && speed >= 0) out.speedLimitMBps = speed;
  return out;
}

export function presetChoice(choice: BatchChoice): PresetChoice {
  return {
    audioOnly: choice.audioOnly,
    quality: choice.quality,
    audioQuality: choice.audioQuality,
    options: reusable(choice.options),
  };
}

/** The choices with a preset's in place of them. What a preset never holds
 * (a clip, a start time, a checksum) stays as it was typed. */
export function applyPreset(choice: BatchChoice, preset: PresetChoice): BatchChoice {
  const kept = { ...choice.options };
  delete kept.hold;
  delete kept.whenComplete;
  delete kept.speedLimitMBps;
  return {
    audioOnly: preset.audioOnly,
    quality: preset.quality,
    audioQuality: preset.audioQuality ?? choice.audioQuality,
    options: { ...kept, ...reusable(preset.options) },
  };
}

/** Whether two sets of choices download the same way: the video quality
 * says nothing about an audio download, nor the audio quality about a video. */
function sameChoice(a: PresetChoice, b: PresetChoice): boolean {
  return a.audioOnly === b.audioOnly
    && (a.audioOnly ? a.audioQuality === b.audioQuality : a.quality === b.quality)
    && !!a.options.hold === !!b.options.hold
    && a.options.whenComplete === b.options.whenComplete
    && a.options.speedLimitMBps === b.options.speedLimitMBps;
}

export function matchingPreset(presets: AddPreset[], choice: PresetChoice): AddPreset | undefined {
  return presets.find(p => sameChoice(p, choice));
}

/** The preset already using a name, whatever its case. */
export function presetNamed(presets: AddPreset[], name: string): AddPreset | undefined {
  const wanted = name.trim().toLowerCase();
  return wanted ? presets.find(p => p.name.trim().toLowerCase() === wanted) : undefined;
}

/** Save under a name. One already using it (whatever the case) is replaced,
 * so the menu never lists two the user can't tell apart. */
export function savePreset(presets: AddPreset[], name: string, choice: PresetChoice, id: string): AddPreset[] {
  const trimmed = name.trim();
  if (!trimmed) return presets;
  const existing = presetNamed(presets, trimmed);
  const saved: AddPreset = { ...choice, id: existing?.id ?? id, name: trimmed };
  return existing ? presets.map(p => (p === existing ? saved : p)) : [...presets, saved];
}

/** The stored presets this build can use. They also arrive from backup files,
 * so a malformed one is skipped rather than breaking the add dialogs. */
export function usablePresets(stored: unknown): AddPreset[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((p): AddPreset[] => {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || typeof p.name !== 'string') return [];
    if (!QUALITY_CHOICES.some(c => c.value === p.quality)) return [];
    return [{
      id: p.id,
      name: p.name,
      audioOnly: p.audioOnly === true,
      quality: p.quality,
      audioQuality: isAudioQuality(p.audioQuality) ? p.audioQuality : undefined,
      options: reusable(p.options),
    }];
  });
}
