import React from 'react';
import { FolderField } from '@/components/common/form';
import { useFreeSpace } from '@/hooks/use-free-space';
import { formatBytes } from '@/services';
import { useService } from '@/services/ServiceProvider';
import type { StorageSummary } from '@/services/types';
import { useSettings } from '@/stores/AppProvider';
import { Setting } from './parts';
import { locale, t } from '@/i18n';

/** Where downloads go. On the first launch only the room there is looked up:
 * counting what's in the folder makes macOS ask about Downloads, over the
 * splash, before anything has been downloaded. */
export function DownloadLocation({ firstLaunch = false }: { firstLaunch?: boolean }) {
  const { preferences: { defaultSaveFolder: folder }, updatePreference } = useSettings();
  return (
    <Setting label={t('settings.files.location')} note={t('settings.files.locationNote')} group>
      <div className="min-w-0">
        <FolderField label={t('settings.files.location')} path={folder} onPick={v => updatePreference('defaultSaveFolder', v)} />
        <p className="mt-1 min-h-4 text-xs text-foreground tabular-nums">
          {firstLaunch ? <Room folder={folder} /> : <FolderContents folder={folder} />}
        </p>
      </div>
    </Setting>
  );
}

function Room({ folder }: { folder: string }) {
  const free = useFreeSpace(folder);
  return free !== null && t('settings.folder.free', { size: formatBytes(free) });
}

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
      {[
        found.files > 0 && t(found.partial ? 'settings.folder.summaryAtLeast' : 'settings.folder.summary', facts),
        t('settings.folder.free', { size: formatBytes(found.freeBytes) }),
      ].filter(Boolean).join(t('common.separator'))}
      {found.partial && <><br />{t('settings.folder.partial')}</>}
    </>
  );
}
