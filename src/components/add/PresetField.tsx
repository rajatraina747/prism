import React from 'react';
import { toast } from 'sonner';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Field, TextBox } from '@/components/common/form';
import { PickMenu } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { generateId } from '@/services';
import { useSettings } from '@/stores/AppProvider';
import { matchingPreset, presetNamed, savePreset, usablePresets, type PresetChoice } from '@/stores/presets';
import { t } from '@/i18n';

/** Pick saved choices, or save the ones made. The menu shows whichever preset
 * they match now, so changing one of them goes back to None. */
export function PresetField({ current, onPick }: {
  current: PresetChoice;
  onPick: (preset: PresetChoice) => void;
}) {
  const { preferences, updatePreference } = useSettings();
  const [name, setName] = React.useState<string | null>(null);
  const presets = usablePresets(preferences.presets);
  const match = matchingPreset(presets, current);

  // The box for a name goes, and the keyboard carries on from what's there.
  const first = React.useRef<HTMLSpanElement>(null);
  const named = React.useRef(false);
  React.useEffect(() => {
    if (name === null && named.current) first.current?.querySelector('button')?.focus();
    named.current = name !== null;
  }, [name]);

  const save = () => {
    const trimmed = name?.trim();
    if (!trimmed) return;
    updatePreference('presets', savePreset(presets, trimmed, current, generateId()));
    toast.success(t('presets.saved', { name: trimmed }));
    setName(null);
  };

  if (name !== null) return (
    <Field label={t('presets.label')} note={t('presets.keeps')}>
      <TextBox
        autoFocus
        value={name}
        maxLength={40}
        placeholder={t('presets.name')}
        aria-label={t('presets.name')}
        onChange={e => setName(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') save(); }}
      />
      <DisabledReason reason={name.trim() ? null : t('presets.nameFirst')}>
        <Button disabled={!name.trim()} onClick={save}>{t(presetNamed(presets, name) ? 'presets.replace' : 'presets.save')}</Button>
      </DisabledReason>
      <Button onClick={() => setName(null)}>{t('common.cancel')}</Button>
    </Field>
  );

  return (
    <Field label={t('presets.label')}>
      <span ref={first} className="contents">
        {presets.length > 0 && (
          <PickMenu
            label={t('presets.label')}
            value={match?.id ?? ''}
            none={t('presets.none')}
            options={presets.map(p => ({ id: p.id, label: p.name || t('common.unnamed') }))}
            onPick={id => onPick(presets.find(p => p.id === id)!)}
          />
        )}
        {!match && <Button onClick={() => setName('')}>{t('presets.saveAs')}</Button>}
      </span>
    </Field>
  );
}
