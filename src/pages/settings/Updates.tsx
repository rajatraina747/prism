import React from 'react';
import { toast } from 'sonner';
import { BusyButton } from '@/components/common/form';
import { Bar } from '@/components/common/list';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { formatReleaseNotes } from '@/services';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { checkForAppUpdate, formatUpdateProgress, installAppUpdate, useUpdateCheck, useUpdateInstall } from '@/stores/app-update';
import { useSettings } from '@/stores/AppProvider';
import { publishEngineInfo, useEngineStatus } from '@/stores/engine-status';
import { Group, Setting, SwitchSetting } from './parts';
import { t } from '@/i18n';

/** How what's beside a button is getting on. Something `found` stands out. */
function Status({ found, children }: { found?: boolean; children: React.ReactNode }) {
  return <p role="status" className={cn('min-w-0 text-sm tabular-nums', found ? 'text-foreground' : 'text-muted-foreground')}>{children}</p>;
}

function AppUpdate() {
  const service = useService();
  const found = useUpdateCheck();
  const install = useUpdateInstall();
  const { installing, downloaded, total } = install;
  const [version, setVersion] = React.useState('');
  React.useEffect(() => { service.getAppVersion().then(setVersion).catch(() => {}); }, [service]);
  // "The latest" was true when it was looked up, which may be days ago.
  const [asked, setAsked] = React.useState(false);

  const start = async () => {
    try {
      await installAppUpdate(onProgress => service.installUpdate(onProgress));
      // Installing starts Prism again. Still here? Then it didn't.
      toast.success(t('settings.updates.installed'));
    } catch (e) {
      toast.error(t('settings.updates.failed', { error: errorText(e).message }));
    }
  };

  const available = found.state === 'available';
  const status = installing ? t('settings.updates.downloading', { progress: formatUpdateProgress(install) })
    : found.state === 'checking' ? t('settings.updates.checking')
    : available ? t('about.update.availableVersion', { version: found.version })
    : asked && found.state === 'latest' ? t('settings.updates.latest')
    : asked && found.state === 'failed' ? t('settings.updates.checkFailed', { error: found.error })
    : version && t('settings.updates.version', { version });

  return (
    <Setting
      label={t('settings.updates.check')}
      group
      footer={
        <>
          {installing && <div className="mt-2 max-w-lg"><Bar progress={total ? (downloaded / total) * 100 : 0} busy={!total} moving /></div>}
          {available && found.notes && (
            <div
              role="region"
              aria-label={t('about.releaseNotes')}
              tabIndex={0}
              className="mt-2 max-h-56 max-w-lg overflow-y-auto rounded-md border px-2.5 py-2 text-xs whitespace-pre-line text-muted-foreground"
            >
              {formatReleaseNotes(found.notes)}
            </div>
          )}
        </>
      }
    >
      <BusyButton busy={found.state === 'checking'} disabled={installing} onClick={() => { setAsked(true); void checkForAppUpdate(service); }}>
        {t('settings.updates.checkNow')}
      </BusyButton>
      {available && (
        <Button variant="primary" aria-disabled={installing || undefined} onClick={installing ? undefined : () => void start()}>{t('settings.updates.install')}</Button>
      )}
      <Status found={available && !installing}>{status}</Status>
    </Setting>
  );
}

function EngineUpdate() {
  const service = useService();
  const engine = useEngineStatus();
  const [version, setVersion] = React.useState<string | null>(null);
  const [updating, setUpdating] = React.useState(false);
  React.useEffect(() => {
    service.getEngineVersion().then(setVersion).catch(() => {});
    service.getEngineInfo().then(publishEngineInfo).catch(() => {});
  }, [service]);

  const update = async () => {
    setUpdating(true);
    try {
      const now = await service.updateEngine();
      setVersion(now);
      service.getEngineInfo().then(publishEngineInfo).catch(() => {});
      toast.success(t('shell.engineUpdated', { version: now }));
    } catch (e) {
      toast.error(t('settings.updates.engineFailed', { error: errorText(e).message }));
    } finally {
      setUpdating(false);
    }
  };

  const current = version ?? engine?.activeVersion;
  return (
    <Setting label={t('settings.updates.engine')} note={t('settings.updates.engineNote')} group words={['yt-dlp']}>
      <BusyButton busy={updating} onClick={() => void update()}>{t('settings.updates.engineUpdate')}</BusyButton>
      <Status found={engine?.updateAvailable && !updating}>
        {updating ? t('settings.updates.engineUpdating')
          : engine?.updateAvailable ? t('settings.updates.engineAvailable', { current, latest: engine.latest })
          : current && t('settings.updates.engineVersion', { version: current })}
      </Status>
    </Setting>
  );
}

export function Updates() {
  const { preferences: p, updatePreference } = useSettings();
  return (
    <Group id="updates" title={t('settings.updates.title')}>
      <SwitchSetting
        label={t('settings.updates.auto')}
        note={t('settings.updates.autoNote')}
        checked={p.autoUpdate}
        onChange={v => updatePreference('autoUpdate', v)}
      />
      <AppUpdate />
      <EngineUpdate />
      <SwitchSetting
        label={t('settings.updates.engineCheck')}
        note={t('settings.updates.engineCheckNote')}
        checked={p.engineAutoCheck}
        onChange={v => updatePreference('engineAutoCheck', v)}
      />
      <SwitchSetting
        label={t('settings.updates.engineAuto')}
        note={t('settings.updates.engineAutoNote')}
        checked={p.engineAutoUpdate}
        onChange={v => updatePreference('engineAutoUpdate', v)}
      />
    </Group>
  );
}
