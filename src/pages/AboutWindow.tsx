import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { TextLink } from '@/components/common';
import { BusyButton } from '@/components/common/form';
import { ProjectLinks } from '@/components/ProjectLinks';
import { Button } from '@/components/ui/button';
import { useAppVersion } from '@/hooks/use-app-version';
import { COMPANY_URL } from '@/lib/links';
import { publicAsset } from '@/lib/public-asset';
import { cn } from '@/lib/utils';
import { StaticServiceProvider, useService } from '@/services/ServiceProvider';
import type { IPrismService } from '@/services/types';
import { checkForAppUpdate, type UpdateCheck } from '@/stores/app-update';
import { t } from '@/i18n';

type Destination = 'updates' | 'licenses';

export function AboutPanel({ showInMain }: { showInMain: (destination: Destination) => void }) {
  const service = useService();
  const version = useAppVersion();
  const [update, setUpdate] = useState<UpdateCheck>({ state: 'idle' });

  const check = async () => {
    setUpdate({ state: 'checking' });
    setUpdate(await checkForAppUpdate(service));
  };

  const said = update.state === 'checking' ? t('settings.updates.checking')
    : update.state === 'available' ? t('about.update.availableVersion', { version: update.version })
    : update.state === 'latest' ? t('settings.updates.latest')
    : update.state === 'failed' ? t('settings.updates.checkFailed', { error: update.error })
    : '';

  return (
    <main className="flex h-screen flex-col items-center overflow-hidden bg-background px-6 text-center select-none">
      {/* Under the macOS traffic lights: the window has no title bar to drag by. */}
      <div data-tauri-drag-region className="h-8 shrink-0 self-stretch" />

      <img src={publicAsset('logo-nobg.webp')} alt="" draggable={false} className="-my-1 size-36 shrink-0 object-contain" />
      <h1 className="sr-only">{t('common.appName')}</h1>
      <p className="text-xs text-muted-foreground">{t('about.tagline')}</p>

      <p className="mt-4 min-h-4.5 text-sm font-medium tabular-nums">{version && t('about.versionLine', { version })}</p>
      <div className="mt-2">
        {update.state === 'available'
          ? <Button variant="primary" onClick={() => showInMain('updates')}>{t('about.update.openSettings')}</Button>
          : <BusyButton busy={update.state === 'checking'} onClick={() => void check()}>{t('settings.updates.check')}</BusyButton>}
      </div>
      {/* What it says takes up to two lines, which are always there. */}
      <p role="status" title={said} className={cn('mt-2 line-clamp-2 min-h-8 text-xs', update.state === 'available' ? 'text-foreground' : 'text-muted-foreground')}>{said}</p>

      <div className="mt-auto flex flex-wrap justify-center gap-2">
        <ProjectLinks version={version} />
        <Button onClick={() => showInMain('licenses')}>{t('about.licenses')}</Button>
      </div>
      <p className="py-4 text-xs text-muted-foreground">
        {t('about.by')} <TextLink href={COMPANY_URL}>{t('common.companyName')}</TextLink>
      </p>
    </main>
  );
}

/** The window itself. Deliberately skips the service's `init()`, which loads
 * the app's saved data: this window has neither the need nor the permission. */
export default function AboutWindow() {
  const [service, setService] = useState<IPrismService | null>(null);

  useEffect(() => {
    const load: Promise<IPrismService> = isTauri()
      ? import('@/services/tauri').then(m => new m.TauriPrismService())
      : import('@/services/mock').then(m => new m.MockPrismService());
    load.then(setService).catch(() => {});
  }, []);

  if (!service) return null;

  const showInMain = (destination: Destination) => {
    if (isTauri()) invoke('about_show_in_main', { destination }).catch(() => {});
  };
  return <StaticServiceProvider service={service}><AboutPanel showInMain={showInMain} /></StaticServiceProvider>;
}
