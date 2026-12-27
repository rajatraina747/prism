import React from 'react';
import { RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Button } from '@/components/ui/button';
import { trackerList } from '@/lib/trackers';
import { useQueueActions, useSettings } from '@/stores/AppProvider';
import { magnetFacts } from '@/stores/torrent-item';
import type { DownloadItem, TorrentDetails } from '@/types/models';
import { t } from '@/i18n';

function Addresses({ label, trackers }: { label: string; trackers: string[] }) {
  return (
    <ul aria-label={label} className="space-y-1 font-mono text-xs text-foreground">
      {trackers.map(address => <li key={address} className="truncate" title={address}>{address}</li>)}
    </ul>
  );
}

/** Who a torrent asks for peers. */
export function Trackers({ item, engine }: { item: DownloadItem; engine: TorrentDetails | null }) {
  const navigate = useNavigate();
  const { reannounceTorrent } = useQueueActions();
  const { preferences } = useSettings();
  const running = item.status === 'downloading' || item.status === 'seeding';
  const own = engine?.trackers ?? magnetFacts(item.metadata.source.url).trackers;
  // A private torrent only ever asks its own.
  const added = engine?.private ? [] : trackerList(preferences.extraTrackers).filter(address => !own.includes(address));
  return (
    <div role="group" aria-label={t('details.tabs.trackers')} tabIndex={0} className="h-full space-y-3 overflow-y-auto text-xs text-muted-foreground">
      <div className="flex gap-2">
        <DisabledReason reason={running ? null : t('details.onlyRunning')}>
          <Button disabled={!running} onClick={() => reannounceTorrent(item.id)}><RefreshCw /> {t('queue.updateTracker')}</Button>
        </DisabledReason>
        <Button onClick={() => navigate('/settings?section=torrents/peers')}>{t('details.addTrackers')}</Button>
      </div>
      {own.length + added.length > 0 && <p className="max-w-xl text-pretty">{t('details.trackersNote')}</p>}
      {own.length > 0 ? <Addresses label={t('details.tabs.trackers')} trackers={own} />
        : <p className="max-w-xl text-pretty">{t(engine ? 'details.noTrackers' : 'details.trackersPending')}</p>}
      {added.length > 0 && (
        <>
          <p>{t('details.addedTrackers')}</p>
          <Addresses label={t('details.addedTrackers')} trackers={added} />
        </>
      )}
    </div>
  );
}
