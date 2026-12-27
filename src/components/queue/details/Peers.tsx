import React from 'react';
import { cn } from '@/lib/utils';
import { useService } from '@/services/ServiceProvider';
import { formatBytes, formatSpeed } from '@/services/utils';
import type { DownloadItem, TorrentPeer } from '@/types/models';
import { t } from '@/i18n';
import { shortPeerAddress } from '../peer-address';

/** A big swarm has thousands it isn't connected to. The connected ones come
 * first, and there can't be as many of those as this. */
const MOST = 300;

/** The engine's words for how it stands with one, in ours. A new one shows as
 * it is. */
const STATES: Record<string, string> = {
  live: t('details.peerStates.connected'),
  connecting: t('details.peerStates.connecting'),
  queued: t('details.peerStates.queued'),
  dead: t('details.peerStates.dead'),
  'not needed': t('details.peerStates.not_needed'),
};

const COLUMNS = [
  { id: 'address', width: 'w-43' },
  { id: 'client' },
  { id: 'via', width: 'w-8' },
  { id: 'state', width: 'w-28' },
  { id: 'down', width: 'w-17', number: true },
  { id: 'up', width: 'w-17', number: true },
  { id: 'downloaded', width: 'w-21', number: true },
  { id: 'uploaded', width: 'w-18', number: true },
];

/** Who a torrent is getting it from and giving it to. */
export function Peers({ item: { id, status } }: { item: DownloadItem }) {
  const service = useService();
  const [peers, setPeers] = React.useState<TorrentPeer[] | null>(null);
  const running = status === 'downloading' || status === 'seeding';
  React.useEffect(() => {
    if (!running) return;
    let here = true;
    const read = () => { service.getTorrentPeers(id).then(p => { if (here) setPeers(p); }).catch(() => { if (here) setPeers([]); }); };
    read();
    const timer = setInterval(read, 2000);
    return () => { here = false; clearInterval(timer); };
  }, [service, id, running]);

  if (!running || !peers?.length) {
    return <p className="text-xs text-pretty text-muted-foreground">{t(!running ? 'details.peersInactive' : peers ? 'details.noPeers' : 'details.peersLoading')}</p>;
  }
  const cell = 'truncate py-1 pr-2 first:pl-2.5 last:pr-2.5';
  return (
    <div role="group" aria-label={t('details.tabs.peers')} tabIndex={0} className="max-h-full overflow-y-auto rounded-md border">
      {/* Long addresses and names are cut, so the figures stay in line. */}
      <table className="w-full table-fixed text-left text-xs text-muted-foreground tabular-nums">
        <thead className="sticky top-0 bg-background shadow-[0_1px_0_hsl(var(--border))]">
          <tr>
            {COLUMNS.map(({ id, width, number }) => <th key={id} className={cn(cell, 'py-1.5 font-medium', width, number && 'text-right')}>{t(`details.peerTable.${id}`)}</th>)}
          </tr>
        </thead>
        <tbody>
          {peers.slice(0, MOST).map(p => {
            const state = STATES[p.state] ?? p.state;
            const errors = p.errors > 0 && t('details.peerErrors', { count: p.errors });
            return (
              <tr key={p.addr} className={cn(p.state === 'live' && 'text-foreground')}>
                <td className={cn(cell, 'font-mono')} title={p.addr}>{shortPeerAddress(p.addr)}</td>
                <td className={cell} title={p.client ?? undefined}>{p.client ?? '—'}</td>
                <td className={cell}>{p.kind}</td>
                <td className={cell} title={[state, errors].filter(Boolean).join(t('common.separator'))}>{state}{errors && ` (${t('details.peerErrorsShort', { count: p.errors })})`}</td>
                <td className={cn(cell, 'text-right')}>{formatSpeed(p.downBps)}</td>
                <td className={cn(cell, 'text-right')}>{formatSpeed(p.upBps)}</td>
                <td className={cn(cell, 'text-right')}>{formatBytes(p.downloaded)}</td>
                <td className={cn(cell, 'text-right')}>{formatBytes(p.uploaded)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {peers.length > MOST && <p className="px-2.5 py-1.5 text-xs text-muted-foreground">{t('details.morePeers', { count: peers.length - MOST })}</p>}
    </div>
  );
}
