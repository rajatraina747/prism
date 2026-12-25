import { Zap } from 'lucide-react';
import { cn } from '@/lib/utils';
import { audioQualityLabel } from '@/lib/audio-quality';
import { useSettings } from '@/stores/AppProvider';
import { usablePresets } from '@/stores/presets';
import { SMART_AUDIO, SMART_VIDEO, smartModeAs } from '@/stores/smart-mode';
import { QUALITY_CHOICES } from '@/types/models';
import { t } from '@/i18n';

/** Every way Smart mode can download, in words. */
function useSmartWays(): { value: string; label: string }[] {
  const { preferences: p } = useSettings();
  const quality = p.defaultQuality ?? '1080p';
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(t('common.separator'));
  return [
    { value: SMART_VIDEO, label: join(t('add.batch.video'), QUALITY_CHOICES.find(c => c.value === quality)?.label) },
    { value: SMART_AUDIO, label: join(t('add.batch.audioOnly'), audioQualityLabel(p.audioQuality)) },
    ...usablePresets(p.presets).map(x => ({ value: x.id, label: x.name || t('presets.unnamed') })),
  ];
}

/** Which way Smart mode downloads: the defaults, or a saved preset. */
export function SmartModeSelect({ className }: { className?: string }) {
  const { preferences, updatePreference } = useSettings();
  const ways = useSmartWays();
  return (
    <select
      aria-label={t('add.smart.as')}
      value={smartModeAs(preferences)}
      onChange={e => updatePreference('smartModeAs', e.target.value)}
      className={cn('px-2.5 py-1.5 rounded-md bg-input border border-border/40 text-xs text-foreground outline-hidden focus:border-primary/50 cursor-pointer', className)}
    >
      {ways.map(w => <option key={w.value} value={w.value}>{w.label}</option>)}
    </select>
  );
}

/** Under the link box: the switch, and while it's on, how links download. */
export function SmartModeBar() {
  const { preferences, updatePreference } = useSettings();
  const on = preferences.smartMode === true;
  return (
    <div className="flex items-center gap-2 shrink-0">
      {on && <SmartModeSelect className="py-1 max-w-[220px]" />}
      <button
        type="button"
        role="switch"
        aria-checked={on}
        title={t('add.smart.hint')}
        onClick={() => updatePreference('smartMode', !on)}
        className={cn(
          'flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors active:scale-[0.97] border',
          on ? 'bg-primary/15 text-primary border-primary/30' : 'bg-secondary/50 text-secondary-foreground hover:bg-secondary border-transparent',
        )}
      >
        <Zap className="w-3 h-3" /> {t('add.smart.label')}
      </button>
    </div>
  );
}
