import React from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common';
import { Button } from '@/components/ui/button';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { useHistory, useSettings } from '@/stores/AppProvider';
import { buildBackup, describeImport, parseBackup, type PrismBackup } from '@/stores/backup';
import { useSubscriptions } from '@/stores/SubscriptionsProvider';
import { Setting } from './parts';
import { t } from '@/i18n';

/** Settings, Library and subscriptions to a file and back (stores/backup.ts). */
export function Backup() {
  const service = useService();
  const { preferences, importSettings } = useSettings();
  const { items: history, importHistory } = useHistory();
  const { items: subscriptions, importSubscriptions } = useSubscriptions();
  const [pending, setPending] = React.useState<PrismBackup | null>(null);

  const save = async () => {
    try {
      const appVersion = await service.getAppVersion().catch(() => '');
      const backup = buildBackup({ settings: preferences, history, subscriptions, appVersion });
      const day = new Date().toISOString().slice(0, 10);
      if (await service.saveBackup(JSON.stringify(backup, null, 2), `prism-backup-${day}.json`)) {
        toast.success(t('settings.backup.saved', {
          entries: t('settings.backup.entries', { count: history.length }),
          subscriptions: t('settings.backup.subscriptions', { count: subscriptions.length }),
        }));
      }
    } catch (e) {
      toast.error(t('settings.backup.saveFailed', { error: errorText(e).message }));
    }
  };

  const choose = async () => {
    try {
      const text = await service.openBackup();
      if (text === null) return;
      const parsed = parseBackup(text);
      if (parsed.ok) setPending(parsed.backup);
      else toast.error(parsed.error);
    } catch (e) {
      toast.error(t('settings.backup.readFailed', { error: errorText(e).message }));
    }
  };

  const bringIn = () => {
    if (!pending) return;
    importSettings(pending.settings);
    importHistory(pending.history);
    importSubscriptions(pending.subscriptions);
    setPending(null);
    toast.success(t('settings.backup.imported'));
  };

  const coming = pending && describeImport(pending, { history, subscriptions });
  return (
    <>
      <Setting label={t('settings.backup.label')} note={t('settings.backup.description')} group words={[t('settings.backup.export'), t('settings.backup.import')]}>
        <Button onClick={() => void save()}>{t('settings.backup.export')}</Button>
        <Button onClick={() => void choose()}>{t('settings.backup.import')}</Button>
      </Setting>
      <ConfirmDialog
        open={!!coming}
        onOpenChange={open => { if (!open) setPending(null); }}
        title={t('settings.backup.confirmTitle')}
        description={coming ? [
          coming.settings && t('settings.backup.replacesSettings'),
          t('settings.backup.willAdd', {
            entries: t('settings.backup.newEntries', { count: coming.newLibraryEntries }),
            subscriptions: t('settings.backup.newSubscriptions', { count: coming.newSubscriptions }),
          }),
        ].filter(Boolean).join(' ') : ''}
        confirmLabel={t('settings.backup.confirm')}
        onConfirm={bringIn}
      />
    </>
  );
}
