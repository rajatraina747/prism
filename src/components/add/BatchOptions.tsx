import { Field, Fields } from '@/components/common/form';
import { PickMenu } from '@/components/common/page';
import { AUDIO_CHOICES } from '@/lib/audio-quality';
import { applyPreset, presetChoice } from '@/stores/presets';
import { DEFAULT_PREFERENCES, QUALITY_CHOICES, type BatchChoice } from '@/types/models';
import { MoreOptions, StartField, WayField } from './fields';
import { PresetField } from './PresetField';
import { t } from '@/i18n';

/** How to download every video in a list, or several links at once. */
export function BatchOptions({ value, onChange }: { value: BatchChoice; onChange: (choice: BatchChoice) => void }) {
  const change = (patch: Partial<BatchChoice>) => onChange({ ...value, ...patch });
  const options = { value: value.options ?? {}, onChange: (options: BatchChoice['options']) => change({ options }) };
  return (
    <Fields>
      <PresetField current={presetChoice(value)} onPick={preset => onChange(applyPreset(value, preset))} />
      <WayField audioOnly={value.audioOnly} onChange={audioOnly => change({ audioOnly })} />
      {value.audioOnly ? (
        <Field label={t('audio.label')}>
          <PickMenu
            label={t('audio.label')}
            value={value.audioQuality ?? DEFAULT_PREFERENCES.audioQuality}
            options={AUDIO_CHOICES}
            onPick={audioQuality => change({ audioQuality })}
          />
        </Field>
      ) : (
        <Field label={t('add.batch.quality')}>
          <PickMenu
            label={t('add.batch.quality')}
            value={value.quality}
            options={QUALITY_CHOICES.map(c => ({ id: c.value, label: c.label }))}
            onPick={quality => change({ quality })}
          />
        </Field>
      )}
      <StartField {...options} />
      <MoreOptions {...options} />
    </Fields>
  );
}
