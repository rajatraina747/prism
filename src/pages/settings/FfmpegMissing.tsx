import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Trans } from 'react-i18next';
import { BusyButton } from '@/components/common/form';
import { IS_MAC, IS_WINDOWS } from '@/lib/platform';
import { useService } from '@/services/ServiceProvider';
import { Looking } from './query';
import { t } from '@/i18n';

const SYSTEM = IS_MAC ? 'mac' : IS_WINDOWS ? 'windows' : 'linux';

/** Says so when ffmpeg isn't there, and how to get it. */
export function FfmpegMissing() {
  const service = useService();
  const { query } = React.useContext(Looking);
  const [missing, setMissing] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const check = React.useCallback(() => {
    setChecking(true);
    service.ffmpegAvailable().then(there => setMissing(!there), () => {}).finally(() => setChecking(false));
  }, [service]);
  React.useEffect(check, [check]);
  if (!missing || query) return null;
  return (
    <div className="flex items-start gap-2.5">
      <AlertTriangle className="mt-px size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="max-w-2xl min-w-0">
        <p className="text-sm font-medium text-foreground">{t('setup.ffmpeg.notFound')}</p>
        <p className="mt-0.5 mb-2 text-xs text-pretty text-muted-foreground">
          {t('setup.ffmpeg.needed')}{' '}
          <Trans i18nKey={`setup.ffmpeg.get.${SYSTEM}`} components={{ code: <span className="font-mono text-foreground" /> }} />
        </p>
        <BusyButton busy={checking} onClick={check}>{t('setup.ffmpeg.checkAgain')}</BusyButton>
      </div>
    </div>
  );
}
