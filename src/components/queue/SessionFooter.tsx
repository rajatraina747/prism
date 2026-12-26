import React from 'react';
import { useService } from '@/services/ServiceProvider';
import { formatSpeed } from '@/services/utils';
import type { SessionStats } from '@/types/models';
import { Facts } from '@/components/common/list';
import { useTranslation } from 'react-i18next';

/** How the torrent engine is doing, in one quiet line: what no row already
 * says. Renders nothing until the engine has started (no torrent added yet). */
export function SessionFooter({ hasTorrents }: { hasTorrents: boolean }) {
  const { t } = useTranslation();
  const service = useService();
  const [stats, setStats] = React.useState<SessionStats | null>(null);

  React.useEffect(() => {
    if (!hasTorrents) return;
    return service.onSessionStats(setStats);
  }, [service, hasTorrents]);

  if (!hasTorrents || !stats) return null;

  return (
    <footer aria-label={t('queue.session.label')} data-moves="session" className="mt-3 text-xs text-muted-foreground tabular-nums">
      <Facts
        facts={[
          <span title={t('queue.session.up')}>{t('queue.table.up', { speed: formatSpeed(stats.uploadBps) })}</span>,
          <span title={t('queue.session.peersTitle', { seen: stats.peersSeen, connecting: stats.peersConnecting })}>{t('queue.session.peers', { count: stats.peersLive })}</span>,
          <span title={t('queue.session.dhtTitle')}>{stats.dht ? t('queue.session.dhtNodes', { count: stats.dhtNodes }) : t('queue.session.dhtOff')}</span>,
          stats.upnp ? t('queue.session.upnpOn') : t('queue.session.upnpOff'),
          stats.utp && t('queue.session.utpOn'),
          <span title={t('queue.session.incoming')}>{stats.listenPort ? t('queue.session.port', { port: stats.listenPort }) : t('queue.session.noPort')}</span>,
        ]}
      />
    </footer>
  );
}
