import { offerUndo } from '@/lib/offer-undo';
import { useSettings } from '@/stores/AppProvider';
import type { AppPreferences } from '@/types/models';
import { t } from '@/i18n';

type Lists = Pick<AppPreferences, 'categories' | 'labels' | 'presets' | 'watchFolders'>;
type Entry = { id: string } | { path: string };
const idOf = (entry: Entry) => ('id' in entry ? entry.id : entry.path);

/** Takes one out of a list, with an Undo that puts it back where it was. */
export function useRemove<K extends keyof Lists>(key: K) {
  const { preferences, updatePreference } = useSettings();
  return (entry: Lists[K][number], name: string) => {
    const list = preferences[key] as Entry[];
    const at = list.findIndex(other => idOf(other) === idOf(entry));
    const gone = list[at];
    const change = (next: (now: Entry[]) => Entry[]) => updatePreference(key, now => next(now as Entry[]) as AppPreferences[K]);
    change(now => now.filter(other => idOf(other) !== idOf(entry)));
    offerUndo(t('settings.files.removed', { name }), () => change(now => [...now.slice(0, at), gone, ...now.slice(at)]));
  };
}
