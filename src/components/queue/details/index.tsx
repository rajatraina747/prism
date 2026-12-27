import React from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useService } from '@/services/ServiceProvider';
import type { DownloadItem, ListDensity, TorrentDetails } from '@/types/models';
import { t } from '@/i18n';
import { Files } from './Files';
import { General } from './General';
import { Peers } from './Peers';
import { Trackers } from './Trackers';

const TABS = ['general', 'files', 'peers', 'trackers'] as const;
export type DetailsTab = (typeof TABS)[number];

/** What the engine knows of a torrent: its hash, its pieces, its trackers. */
function useTorrentDetails({ id, kind, status }: DownloadItem): TorrentDetails | null {
  const service = useService();
  const [details, setDetails] = React.useState<TorrentDetails | null>(null);
  const running = status === 'downloading' || status === 'seeding';
  const ask = kind === 'torrent' && (running || status === 'paused') && !details?.totalPieces;
  React.useEffect(() => {
    if (!ask) return;
    let here = true;
    const read = () => { service.getTorrentDetails(id).then(d => { if (here) setDetails(d); }).catch(() => {}); };
    read();
    // A magnet starts out as little more than a hash: the rest comes from peers.
    const timer = running ? setInterval(read, 5000) : undefined;
    return () => { here = false; clearInterval(timer); };
  }, [service, id, ask, running]);
  return details;
}

/** More about a download, opened under its row, so that's all it's about and
 * what the row says isn't said again. */
export const Details = React.memo(function Details({ id, item, tab, onDetails, playerAvailable, density }: {
  /** For the buttons that open them to point at. */
  id: string;
  item: DownloadItem;
  tab: DetailsTab;
  /** Goes to another tab, or puts them away. */
  onDetails: (id: string, tab: DetailsTab | null) => void;
  playerAvailable: boolean;
  density: ListDensity;
}) {
  const engine = useTorrentDetails(item);
  const general = <General item={item} engine={engine} />;
  return (
    <section
      id={id}
      data-details
      aria-label={t('details.label', { title: item.metadata.title })}
      onKeyDown={e => {
        // Not from a menu of its own, which is only its child to React.
        if (e.key !== 'Escape' || !e.currentTarget.contains(e.target as Node)) return;
        e.stopPropagation();
        e.currentTarget.parentElement?.querySelector<HTMLElement>('[role="option"]')?.focus();
        onDetails(item.id, null);
      }}
      className="@container scroll-mt-20 scroll-mb-6"
    >
      {/* Under the row's own words, or under all of it while that's narrow. */}
      <div className={cn('pt-1 pb-5', density === 'compact' ? '@min-[50rem]:pl-19' : '@min-[50rem]:pl-27')}>
        {item.kind !== 'torrent' ? general : (
          <Tabs value={tab} onValueChange={to => onDetails(item.id, to as DetailsTab)}>
            <TabsList aria-label={t('queue.actions.details')}>
              {TABS.map(id => <TabsTrigger key={id} value={id}>{t(`details.tabs.${id}`)}</TabsTrigger>)}
            </TabsList>
            {/* As tall as the first of them, whichever is open: going from one
                to another moves nothing. The others scroll inside that. */}
            <div className="relative mt-3 min-h-64">
              <TabsContent value="general" forceMount tabIndex={-1} className="data-[state=inactive]:invisible">{general}</TabsContent>
              <TabsContent value="files" tabIndex={-1} className="absolute inset-0"><Files item={item} playerAvailable={playerAvailable} /></TabsContent>
              <TabsContent value="peers" tabIndex={-1} className="absolute inset-0"><Peers item={item} /></TabsContent>
              <TabsContent value="trackers" tabIndex={-1} className="absolute inset-0"><Trackers item={item} engine={engine} /></TabsContent>
            </div>
          </Tabs>
        )}
      </div>
    </section>
  );
});
