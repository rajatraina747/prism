import { useState } from 'react';
import { toast } from 'sonner';
import { CommitInput } from '@/components/common';
import { audioQualityLabel } from '@/lib/audio-quality';
import { useSettings } from '@/stores/AppProvider';
import { presetNamed, usablePresets } from '@/stores/presets';
import { QUALITY_CHOICES, type AddPreset } from '@/types/models';
import { t } from '@/i18n';

const FINISH = {
  nothing: 'details.finish.nothing',
  notify: 'details.finish.notify',
  open: 'details.finish.open',
  reveal: 'queue.actions.showInFolder',
} as const;

/** What a preset does, in the add dialogs' own words. */
function summary({ audioOnly, quality, audioQuality, options }: AddPreset): string {
  const speed = options.speedLimitMBps;
  return [
    audioOnly
      ? (audioQuality ? audioQualityLabel(audioQuality) : t('add.batch.audioOnly'))
      : QUALITY_CHOICES.find(c => c.value === quality)?.label,
    options.hold && t('presets.hold'),
    options.whenComplete && t(FINISH[options.whenComplete]),
    speed !== undefined && (speed > 0 ? t('presets.speed', { mbps: speed }) : t('presets.unlimited')),
  ].filter(Boolean).join(t('common.separator'));
}

/** Rename and remove. Presets are made where the choices are, when adding. */
export function PresetList() {
  const { preferences, updatePreference } = useSettings();
  const presets = usablePresets(preferences.presets);
  // Bumped to put the stored name back in the box after a refused rename.
  const [refused, setRefused] = useState(0);
  if (presets.length === 0) return <span className="text-xs text-muted-foreground">{t('presets.settings.empty')}</span>;

  const rename = (preset: AddPreset, name: string) => {
    const trimmed = name.trim();
    const taken = presetNamed(presets, trimmed);
    if (!trimmed || (taken && taken.id !== preset.id)) {
      if (taken) toast.error(t('presets.settings.taken', { name: taken.name }));
      setRefused(n => n + 1);
      return;
    }
    updatePreference('presets', presets.map(p => (p.id === preset.id ? { ...p, name: trimmed } : p)));
  };

  return (
    <div className="flex flex-col items-end gap-2">
      {presets.map((preset, index) => (
        <div key={preset.id} className="flex flex-col items-end gap-0.5">
          <div className="flex items-center gap-1.5">
            <CommitInput
              key={refused}
              value={preset.name}
              maxLength={40}
              onCommit={name => rename(preset, name)}
              aria-label={t('presets.settings.nameOf', { n: index + 1 })}
              className="w-36 px-2 py-1 rounded-md bg-input border border-border/40 text-xs text-foreground outline-hidden"
            />
            <button
              type="button"
              aria-label={t('presets.settings.remove', { name: preset.name || index + 1 })}
              onClick={() => updatePreference('presets', presets.filter(p => p.id !== preset.id))}
              className="px-2 py-1 rounded-md bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.97]"
            >
              {t('queue.remove')}
            </button>
          </div>
          <span className="text-xs text-muted-foreground">{summary(preset)}</span>
        </div>
      ))}
    </div>
  );
}
