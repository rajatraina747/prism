import React from 'react';
import { FolderField } from '@/components/common/form';
import { formatBytes } from '@/services';
import { useService } from '@/services/ServiceProvider';
import type { StorageSummary } from '@/services/types';
import { useSettings } from '@/stores/AppProvider';
import { Setting } from './parts';
import { locale, t } from '@/i18n';

/** Where downloads go. */
export function DownloadLocation() {
  const { preferences: { defaultSaveFolder: folder }, updatePreference } = useSettings();
  return (
    <Setting label={t('settings.files.location')} note={t('settings.files.locationNote')} group>
      <div className="min-w-0">
        <FolderField label={t('settings.files.location')} path={folder} onPick={v => updatePreference('defaultSaveFolder', v)} />
        <p className="mt-1 text-xs text-foreground tabular-nums"><FolderContents folder={folder} /></p>
      </div>
    </Setting>
  );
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
