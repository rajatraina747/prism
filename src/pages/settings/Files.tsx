import React from 'react';
import { X } from 'lucide-react';
import { fieldIds, FolderField, TextField } from '@/components/common/form';
import { Button } from '@/components/ui/button';
import { formatBytes, generateId } from '@/services';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import type { StorageSummary } from '@/services/types';
import { useSettings } from '@/stores/AppProvider';
import type { DownloadCategory } from '@/types/models';
import { Backup } from './Backup';
import { Group, Setting, SwitchSetting } from './parts';
import { useRemove } from './use-remove';
import { locale, t } from '@/i18n';

/** What's in the download folder now, and how much more fits. */
function FolderContents({ folder }: { folder: string }) {
  const service = useService();
  const [found, setFound] = React.useState<StorageSummary | 'measuring' | 'unreadable'>('measuring');
  React.useEffect(() => {
    let live = true;
    setFound('measuring');
    service.storageSummary(folder).then(s => { if (live) setFound(s); }, () => { if (live) setFound('unreadable'); });
    return () => { live = false; };
  }, [folder, service]);

  if (typeof found === 'string') return t(`settings.folder.${found}`);
  const facts = { size: formatBytes(found.bytes), count: found.files, files: found.files.toLocaleString(locale()) };
  return (
    <>
      {t(found.partial ? 'settings.folder.summaryAtLeast' : 'settings.folder.summary', facts)}
      {t('settings.folder.free', { size: formatBytes(found.freeBytes) })}
      {found.partial && <><br />{t('settings.folder.partial')}</>}
    </>
  );
}

/** What the example is made from. */
const SAMPLE = {
  title: 'Never Gonna Give You Up',
  uploader: 'Rick Astley',
  site: 'youtube.com',
  id: 'dQw4w9WgXcQ',
  date: '20091025',
  resolution: '1080p',
  category: 'Music',
};

/** How files are named. The code that names them says what comes of it, as it's
 * typed. What it can't use isn't saved: every download would fail on it. */
function NamesField({ value, onSave, example, ...box }: {
  value: string;
  onSave: (names: string) => void;
  /** Show what comes of it. What's wrong with it is always shown. */
  example?: boolean;
  id?: string;
  placeholder: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
}) {
  const service = useService();
  const [draft, setDraft] = React.useState(value);
  const [result, setResult] = React.useState<{ path: string } | { problem: string } | null>(null);
  React.useEffect(() => { setDraft(value); }, [value]);
  React.useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      service.previewFilenameTemplate(draft, SAMPLE).then(
        path => { if (live) setResult({ path }); },
        e => { if (live) setResult({ problem: errorText(e).message }); },
      );
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [draft, service]);
  const problem = result && 'problem' in result
    // One saved by an older Prism, which didn't check, is still in use.
    ? (draft === value ? result.problem : t('settings.files.namesKept', { problem: result.problem }))
    : null;

  return (
    <div className="min-w-48 flex-1">
      <TextField
        {...box}
        value={value}
        onEdit={setDraft}
        onCommit={names => { service.previewFilenameTemplate(names, SAMPLE).then(() => onSave(names), () => {}); }}
        aria-invalid={!!problem}
        className="font-mono placeholder:font-sans"
      />
      {problem ? <p role="alert" className="mt-1 text-xs text-destructive">{problem}</p>
        : example && <p className="mt-1 min-h-4 text-xs wrap-anywhere text-foreground">{result && 'path' in result && t('settings.files.namesExample', { path: result.path })}</p>}
    </div>
  );
}

function NamesSetting() {
  const { preferences, updatePreference } = useSettings();
  const id = React.useId();
  return (
    <Setting label={t('settings.files.names')} note={t('settings.files.namesNote')} id={id}>
      <NamesField
        id={id}
        aria-describedby={fieldIds(id).note}
        value={preferences.filenameTemplate}
        onSave={v => updatePreference('filenameTemplate', v)}
        placeholder="{title}"
        example
      />
    </Setting>
  );
}

function Categories() {
  const { preferences: { categories }, updatePreference } = useSettings();
  const remove = useRemove('categories');
  const [added, setAdded] = React.useState<string>();
  const change = (id: string, patch: Partial<DownloadCategory>) =>
    updatePreference('categories', now => now.map(c => (c.id === id ? { ...c, ...patch } : c)));
  const add = () => {
    const id = generateId();
    updatePreference('categories', now => [...now, { id, name: '', destination: '', filenameTemplate: '', domains: [], kinds: [] }]);
    setAdded(id);
  };
  return (
    <Setting label={t('settings.files.categories')} note={t('settings.files.categoriesNote')} group words={categories.map(c => c.name)}>
      <div className="w-full space-y-4">
        {categories.map((category, index) => {
          const n = index + 1;
          return (
            <div key={category.id} className="grid grid-cols-[10rem_minmax(0,1fr)_auto] items-start gap-2">
              <TextField
                autoFocus={category.id === added}
                value={category.name}
                onCommit={name => change(category.id, { name })}
                placeholder={t('settings.files.category.namePlaceholder')}
                aria-label={t('settings.files.category.name', { n })}
              />
              <TextField
                value={category.domains.join(', ')}
                onCommit={v => change(category.id, { domains: v.split(',').map(d => d.trim()).filter(Boolean) })}
                placeholder={t('settings.files.category.sitesPlaceholder')}
                aria-label={t('settings.files.category.sites', { n })}
              />
              <Button aria-label={t('settings.files.category.remove', { name: category.name || n })} onClick={() => remove(category, category.name || t('queue.unnamed'))}>
                {t('queue.remove')}
              </Button>
              <div className="col-span-3 flex flex-wrap items-start gap-2">
                <FolderField
                  label={t('settings.files.category.folder', { n })}
                  path={category.destination || t('settings.files.category.defaultFolder')}
                  purpose="category"
                  onPick={destination => change(category.id, { destination })}
                />
                {category.destination && <Button onClick={() => change(category.id, { destination: '' })}>{t('settings.files.category.useDefault')}</Button>}
                <NamesField
                  value={category.filenameTemplate}
                  onSave={filenameTemplate => change(category.id, { filenameTemplate })}
                  placeholder={t('settings.files.category.namesPlaceholder')}
                  aria-label={t('settings.files.category.names', { n })}
                />
              </div>
            </div>
          );
        })}
        <Button onClick={add}>{t('settings.files.category.add')}</Button>
      </div>
    </Setting>
  );
}

function Labels() {
  const { preferences: { labels }, updatePreference } = useSettings();
  const remove = useRemove('labels');
  const [added, setAdded] = React.useState<string>();
  const add = () => {
    const id = generateId();
    updatePreference('labels', now => [...now, { id, name: '' }]);
    setAdded(id);
  };
  return (
    <Setting label={t('settings.files.labels')} note={t('settings.files.labelsNote')} group words={labels.map(l => l.name)}>
      <div className="flex flex-wrap gap-2">
        {labels.map((label, index) => (
          <div key={label.id} className="relative w-36">
            <TextField
              autoFocus={label.id === added}
              value={label.name}
              onCommit={name => updatePreference('labels', now => now.map(l => (l.id === label.id ? { ...l, name } : l)))}
              placeholder={t('settings.files.label.namePlaceholder')}
              aria-label={t('settings.files.label.name', { n: index + 1 })}
              className="pr-7"
            />
            <button
              type="button"
              aria-label={t('settings.files.label.remove', { name: label.name || index + 1 })}
              title={t('queue.remove')}
              onClick={() => remove(label, label.name || t('queue.unnamed'))}
              className="absolute inset-y-0 right-0 flex w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}
        <Button onClick={add}>{t('settings.files.label.add')}</Button>
      </div>
    </Setting>
  );
}

export function Files() {
  const { preferences: p, updatePreference } = useSettings();
  return (
    <>
      <Group id="saving" title={t('settings.files.saving')}>
        <Setting label={t('settings.files.location')} note={t('settings.files.locationNote')} group>
          <div className="min-w-0">
            <FolderField label={t('settings.files.location')} path={p.defaultSaveFolder} onPick={v => updatePreference('defaultSaveFolder', v)} />
            <p className="mt-1 text-xs text-foreground tabular-nums"><FolderContents folder={p.defaultSaveFolder} /></p>
          </div>
        </Setting>
        <NamesSetting />
        <SwitchSetting
          label={t('settings.files.move')}
          note={t('settings.files.moveNote')}
          words={[t('settings.files.moveTo')]}
          checked={p.moveCompletedEnabled}
          onChange={v => updatePreference('moveCompletedEnabled', v)}
        />
        {p.moveCompletedEnabled && (
          <Setting label={t('settings.files.moveTo')}>
            <FolderField
              label={t('settings.files.moveTo')}
              path={p.moveCompletedTo || t('common.chooseFolder')}
              purpose="move"
              onPick={v => updatePreference('moveCompletedTo', v)}
            />
          </Setting>
        )}
      </Group>

      <Group id="sorting" title={t('settings.files.sorting')}>
        <Categories />
        <Labels />
      </Group>

      <Group id="backup" title={t('settings.files.backup')}>
        <Backup />
      </Group>
    </>
  );
}
