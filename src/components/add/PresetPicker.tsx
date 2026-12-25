import { useState } from 'react';
import { BookmarkPlus } from 'lucide-react';
import { toast } from 'sonner';
import { DisabledReason } from '@/components/common/DisabledReason';
import { generateId } from '@/services';
import { useSettings } from '@/stores/AppProvider';
import { matchingPreset, presetNamed, savePreset, usablePresets, type PresetChoice } from '@/stores/presets';
import { t } from '@/i18n';

const input = 'px-2.5 py-1.5 rounded-md bg-input border border-border/40 text-xs text-foreground outline-hidden focus:border-primary/50';
const button = 'px-2.5 py-1.5 rounded-md bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors disabled:opacity-40';

/** Pick saved choices, or save the current ones. The menu shows whichever
 * preset the choices match now, so changing one of them goes back to None. */
export function PresetPicker({ current, onPick }: {
  current: PresetChoice;
  onPick: (preset: PresetChoice) => void;
}) {
  const { preferences, updatePreference } = useSettings();
  const [name, setName] = useState<string | null>(null);
  const presets = usablePresets(preferences.presets);
  const match = matchingPreset(presets, current);

  const save = () => {
    const trimmed = name?.trim();
    if (!trimmed) return;
    updatePreference('presets', savePreset(presets, trimmed, current, generateId()));
    toast.success(t('presets.saved', { name: trimmed }));
    setName(null);
  };

  if (name !== null) {
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <input
            autoFocus
            className={`${input} flex-1 min-w-0`}
            value={name}
            maxLength={40}
            placeholder={t('presets.name')}
            aria-label={t('presets.name')}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save(); } }}
          />
          <DisabledReason reason={name.trim() ? null : t('presets.nameFirst')}>
            <button type="button" disabled={!name.trim()} onClick={save} className={button}>
              {presetNamed(presets, name) ? t('presets.replace') : t('presets.save')}
            </button>
          </DisabledReason>
          <button type="button" onClick={() => setName(null)} className={button}>{t('common.cancel')}</button>
        </div>
        <p className="text-xs text-muted-foreground">{t('presets.keeps')}</p>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {presets.length > 0 && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {t('presets.label')}
          <select
            aria-label={t('presets.label')}
            className={`${input} max-w-[200px] cursor-pointer`}
            value={match?.id ?? ''}
            onChange={e => {
              const picked = presets.find(p => p.id === e.target.value);
              if (picked) onPick(picked);
            }}
          >
            {/* What the menu reads while nothing matches; not a choice. */}
            <option value="" disabled>{t('presets.none')}</option>
            {presets.map(p => <option key={p.id} value={p.id}>{p.name || t('presets.unnamed')}</option>)}
          </select>
        </label>
      )}
      {!match && (
        <button
          type="button"
          onClick={() => setName('')}
          className="flex items-center gap-1.5 py-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          <BookmarkPlus className="w-3 h-3" /> {t('presets.saveAs')}
        </button>
      )}
    </div>
  );
}
