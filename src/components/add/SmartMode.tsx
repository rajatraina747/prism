import React from 'react';
import { PickMenu } from '@/components/common/page';
import { Switch } from '@/components/common/Switch';
import { cn } from '@/lib/utils';
import { audioQualityLabel } from '@/lib/audio-quality';
import { useSettings } from '@/stores/AppProvider';
import { usablePresets } from '@/stores/presets';
import { SMART_AUDIO, SMART_VIDEO, smartModeAs } from '@/stores/smart-mode';
import { QUALITY_CHOICES } from '@/types/models';
import { t } from '@/i18n';

/** Every way Smart mode can download, in words. */
function useSmartWays(): { id: string; label: string }[] {
  const { preferences: p } = useSettings();
  const quality = p.defaultQuality ?? '1080p';
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(t('common.separator'));
  return [
    { id: SMART_VIDEO, label: join(t('add.batch.video'), QUALITY_CHOICES.find(c => c.value === quality)?.label) },
    { id: SMART_AUDIO, label: join(t('add.batch.audioOnly'), audioQualityLabel(p.audioQuality)) },
    ...usablePresets(p.presets).map(x => ({ id: x.id, label: x.name || t('presets.unnamed') })),
  ];
}

/** Which way Smart mode downloads: the defaults, or a saved preset. */
export function SmartModeSelect() {
  const { preferences, updatePreference } = useSettings();
  const ways = useSmartWays();
  return (
    <select
      aria-label={t('add.smart.as')}
      value={smartModeAs(preferences)}
      onChange={e => updatePreference('smartModeAs', e.target.value)}
      className="cursor-pointer rounded-md border bg-input px-2.5 py-1.5 text-xs text-foreground outline-hidden focus:border-ring"
    >
      {ways.map(w => <option key={w.id} value={w.id}>{w.label}</option>)}
    </select>
  );
}

/** Under the link box: the switch and, while it's on, how links download. */
export function SmartModeBar() {
  const { preferences, updatePreference } = useSettings();
  const on = preferences.smartMode === true;
  const id = React.useId();
  const ways = useSmartWays();
  return (
    <div className="mt-2 flex min-h-7 items-center gap-2 text-xs text-muted-foreground">
      <Switch checked={on} onChange={v => updatePreference('smartMode', v)} aria-labelledby={id} title={t('add.smart.hint')} />
      <span id={id} className={cn(on && 'text-foreground')}>{t('add.smart.label')}</span>
      {on && (
        <>
          <span>{t('add.smart.on')}</span>
          <PickMenu label={t('add.smart.as')} value={smartModeAs(preferences)} options={ways} onPick={v => updatePreference('smartModeAs', v)} size="sm" />
        </>
      )}
    </div>
  );
}
