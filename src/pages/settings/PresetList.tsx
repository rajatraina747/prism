import { useState } from 'react';
import { toast } from 'sonner';
import { TextField } from '@/components/common/form';
import { Button } from '@/components/ui/button';
import { audioQualityLabel } from '@/lib/audio-quality';
import { useSettings } from '@/stores/AppProvider';
import { presetNamed, usablePresets } from '@/stores/presets';
import { QUALITY_CHOICES, type AddPreset } from '@/types/models';
import { Setting } from './parts';
import { useRemove } from './use-remove';
import { t } from '@/i18n';

/** What a preset does, in the add dialogs' own words. */
function summary({ audioOnly, quality, audioQuality, options }: AddPreset): string {
  const speed = options.speedLimitMBps;
  return [
    audioOnly
      ? (audioQuality ? audioQualityLabel(audioQuality) : t('add.batch.audioOnly'))
      : QUALITY_CHOICES.find(c => c.value === quality)?.label,
    options.hold && t('presets.hold'),
    options.whenComplete && t(`details.finish.${options.whenComplete}`),
    speed !== undefined && (speed > 0 ? t('presets.speed', { mbps: speed }) : t('presets.unlimited')),
  ].filter(Boolean).join(t('common.separator'));
}

/** Rename and remove. Presets are made where the choices are, when adding. */
export function PresetList() {
  const { preferences, updatePreference } = useSettings();
  const presets = usablePresets(preferences.presets);
  const remove = useRemove('presets');
  // Bumped to put the stored name back in the box after a refused rename.
  const [refused, setRefused] = useState(0);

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
    <Setting label={t('presets.settings.label')} note={t('presets.settings.description')} group words={presets.map(p => p.name)}>
      {presets.length === 0 ? <p className="py-1.25 text-sm text-muted-foreground">{t('presets.settings.empty')}</p> : (
        <div className="w-full space-y-2">
          {presets.map((preset, index) => (
            <div key={preset.id} className="flex items-center gap-2">
              <TextField
                key={refused}
                value={preset.name}
                maxLength={40}
                onCommit={name => rename(preset, name)}
                aria-label={t('presets.settings.nameOf', { n: index + 1 })}
                className="w-40 shrink-0"
              />
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={summary(preset)}>{summary(preset)}</span>
              <Button aria-label={t('presets.settings.remove', { name: preset.name || index + 1 })} onClick={() => remove(preset, preset.name || t('presets.unnamed'))}>
                {t('queue.remove')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </Setting>
  );
}
