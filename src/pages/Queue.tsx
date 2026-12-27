import React, { Suspense, lazy, useCallback, useMemo, useRef, useState } from 'react';
import { useQueue, useSettings, useHistory } from '@/stores/AppProvider';

// Failed and cancelled downloads, shown under Needs attention. The Library
// page owns that list (its rows, retry and missing-file logic); loaded only
// when the filter is opened, so the home page doesn't carry the Library.
const AttentionList = lazy(() => import('@/pages/Library').then(m => ({
  default: ({ search }: { search: string }) => <m.LibraryView mode="attention" search={search} />,
})));
// Seen once, so not in the main bundle either.
const FirstSetup = lazy(() => import('./settings/FirstSetup'));
import { useService } from '@/services/ServiceProvider';
import { QueueTable, type SelectMods } from '@/components/queue/QueueTable';
import { AddPanel } from '@/components/add/AddPanel';
import { useFindShortcut } from '@/hooks/use-find-shortcut';
import { usePlayerAvailable } from '@/hooks/use-player-available';
import type { DetailsTab } from '@/components/queue/details';
import { BulkEditDialog } from '@/components/queue/BulkEditDialog';
import { retryable } from '@/stores/bulk-edit';
import { SessionFooter } from '@/components/queue/SessionFooter';
import { RecentDownloads } from '@/components/queue/RecentDownloads';
import { EmptyState, ConfirmDialog } from '@/components/common';
import { FilterTabs, PageHeader, PickMenu, SearchField } from '@/components/common/page';
import { SelectionBar } from '@/components/common/list';
import { Moving } from '@/components/common/motion';
import { Button } from '@/components/ui/button';
import { QuietHoursBanner, useMinuteClock } from '@/components/common/QuietHoursBanner';
import { DiskForecastBanner } from '@/components/common/DiskForecastBanner';
import { quietHoursStatus } from '@/stores/schedule';
import { FILTERS, SORTS, filterCounts, visibleTransfers, nextSelection, isTransfer, categoriesInUse, labelsInUse } from '@/stores/transfers';
import { useTransferShortcuts, type TransferShortcutHandlers } from '@/hooks/use-transfer-shortcuts';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { formatSpeed } from '@/services';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { ArrowDownToLine, Pause, Play, Search } from 'lucide-react';
import type { DownloadItem, TransfersFilter, TransfersSort } from '@/types/models';
import { useRetryElsewhere } from '@/hooks/use-retry-elsewhere';
import { t } from '@/i18n';

/** Up to this many transfers, the page has room for Recent downloads too. */
const SHORT_QUEUE = 3;
const RECENT_COUNT = 3;

export default function Queue() {
  const {
    items, pauseDownload, resumeDownload, cancelDownload, retryDownload, removeFromQueue,
    startAll, pauseAll, reorderQueue, changeItems, retryInFolder, reannounceTorrent, recheckTorrent, removeWithData,
    moveToTop, moveToBottom,
  } = useQueue();
  const { preferences, updatePreference } = useSettings();
  const service = useService();

  // Cancel is a single click on a possibly hours-old download — no confirm
  // dialog, but a few seconds to undo, and undoing picks the download up where
  // it stopped instead of starting it again.
  // The row callbacks read the queue through this ref rather than closing
  // over it: `items` changes on every progress tick, and a callback that
  // changed with it broke every row's memo, so the whole list re-rendered
  // several times a second (REVIEW 2026-09-28 P-8). Assigned below, each render.
  const latest = useRef({ items, visibleItems: [] as typeof items, orderedIds: [] as string[], anchor: null as string | null, selected: new Set<string>() });
  latest.current.items = items;

  const cancelWithUndo = useCallback((id: string) => {
    const item = latest.current.items.find(i => i.id === id);
    if (item?.status === 'seeding') {
      // Ending a seed is finishing, not cancelling: there is nothing to undo.
      cancelDownload(id);
      return;
    }
    const title = item?.metadata.title ?? 'download';

    // Paused for the length of the toast rather than cancelled outright, and
    // cancelled when the toast goes. A cancel deletes what the download wrote,
    // so this is the only undo that gets it back: Undo resumes from where it
    // stopped. Every kind works this way now. Undoing a yt-dlp or direct
    // download used to remove the cancelled item and add it again under the
    // same id — two calls the queue could take in either order, the second
    // dropping the first — and restart it from nothing (REVIEW 2026-09-28
    // C-8). The wording says "Canceling" because the row reads Paused until then.
    const wasRunning = item?.status === 'downloading' || item?.status === 'queued';
    let undone = false;
    const finish = () => { if (!undone) cancelDownload(id); };
    if (wasRunning) pauseDownload(id);
    toast(t('queue.canceling', { title }), {
      action: {
        label: t('common.undo'),
        // Clicking the action also dismisses the toast, so the flag is what
        // stops the dismissal handler cancelling what was just resumed.
        onClick: () => { undone = true; if (wasRunning) resumeDownload(id); },
      },
      onAutoClose: finish,
      onDismiss: finish,
      duration: 6000,
    });
  }, [cancelDownload, pauseDownload, resumeDownload]);

  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useFindShortcut(searchRef);
  // Kept local, like the search box: a filter you can't see the effect of is
  // worse after a restart than a fresh list.
  const [category, setCategory] = useState<string | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const filter = preferences.transfersFilter;
  const sort = preferences.transfersSort;
  const setFilter = (f: TransfersFilter) => updatePreference('transfersFilter', f);
  const setSort = (s: TransfersSort) => updatePreference('transfersSort', s);

  const now = useMinuteClock();
  const quiet = quietHoursStatus(preferences, now);
  const activeItems = useMemo(() => items.filter(isTransfer), [items]);
  const { items: historyItems } = useHistory();
  const attentionCount = useMemo(
    () => historyItems.filter(i => i.status === 'failed' || i.status === 'canceled').length,
    [historyItems],
  );
  const counts = useMemo(() => {
    const c = filterCounts(activeItems);
    return { ...c, errored: c.errored + attentionCount };
  }, [activeItems, attentionCount]);
  // Nothing downloaded yet, and what to set before that hasn't been seen to.
  const isFirst = !preferences.setupCardDismissed && items.length === 0 && historyItems.length === 0;
  const linkBox = useRef<HTMLDivElement>(null);
  const finishSetup = () => {
    updatePreference('setupCardDismissed', true);
    // What comes next.
    linkBox.current?.querySelector('input')?.focus();
  };
  const categories = useMemo(() => categoriesInUse(activeItems), [activeItems]);
  const labelNames = useMemo(
    () => Object.fromEntries(preferences.labels.map(l => [l.id, l.name])),
    [preferences.labels],
  );
  // Heal the filter when its last transfer is archived, rather than leaving
  // the list mysteriously empty under a category that is no longer there.
  const activeCategory = category && categories.some(c => c.id === category) ? category : null;
  const labels = useMemo(() => labelsInUse(activeItems, preferences.labels), [activeItems, preferences.labels]);
  const activeLabel = label && labels.some(l => l.id === label) ? label : null;
  const visibleItems = useMemo(
    () => visibleTransfers(items, filter, sort, search, { categoryId: activeCategory, labelId: activeLabel }),
    [items, filter, sort, search, activeCategory, activeLabel],
  );
  const orderedIds = useMemo(() => visibleItems.map(i => i.id), [visibleItems]);

  // Reorder only under "Added" order with no search: any other view maps
  // visible indexes onto a different order than the queue's.
  const canReorder = sort === 'added' && !search && filter === 'all' && !activeCategory && !activeLabel;
  latest.current.visibleItems = visibleItems;
  latest.current.orderedIds = orderedIds;
  const reorderVisible = useCallback((fromIndex: number, toIndex: number) => {
    const { items, visibleItems } = latest.current;
    const fromId = visibleItems[fromIndex]?.id;
    const toId = visibleItems[toIndex]?.id;
    const from = items.findIndex(i => i.id === fromId);
    const to = items.findIndex(i => i.id === toId);
    if (from !== -1 && to !== -1) reorderQueue(from, to);
  }, [reorderQueue]);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  // Which have their details open, and on which tab. Any number of them: if
  // one closed another, the row that was clicked would move away.
  const [details, setDetails] = useState<ReadonlyMap<string, DetailsTab>>(new Map());
  const showDetails = useCallback((id: string, tab: DetailsTab | null) => setDetails(was => {
    const now = new Map(was);
    if (tab) now.set(id, tab);
    else now.delete(id);
    return now;
  }), []);
  // Which torrent the question is about; it stays while that closes.
  const [deleting, setDeleting] = useState({ open: false, id: '', title: '' });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  latest.current.anchor = anchor;
  latest.current.selected = selected;
  // Worked out here, not inside a state updater: an updater must be pure,
  // and this one set the anchor too (run twice under StrictMode).
  const onSelect = useCallback((id: string, mods: SelectMods) => {
    const { selected, anchor, orderedIds } = latest.current;
    const next = nextSelection(selected, anchor, orderedIds, id, mods);
    setSelected(next.selection);
    setAnchor(next.anchor);
  }, []);
  const selectedItems = useMemo(() => visibleItems.filter(i => selected.has(i.id)), [visibleItems, selected]);

  const playerAvailable = usePlayerAvailable();

  const showInFolder = useCallback((id: string) => {
    const item = latest.current.items.find(i => i.id === id);
    if (!item) return;
    service.showInFolder(item.filePath ?? item.settings.destination ?? '~/Downloads/Prism')
      .catch((e) => toast.error(e instanceof Error ? e.message : String(e)));
  }, [service]);

  const askToDelete = useCallback((id: string) => {
    const title = latest.current.items.find(i => i.id === id)?.metadata.title ?? '';
    setDeleting({ open: true, id, title });
  }, []);

  const forSelection = useCallback((fn: (id: string) => void) => selectedItems.forEach(i => fn(i.id)), [selectedItems]);

  const retryElsewhere = useRetryElsewhere();
  const retryItemElsewhere = useCallback((item: DownloadItem) => {
    void retryElsewhere(item.settings.destination, folder => retryInFolder(item.id, folder));
  }, [retryElsewhere, retryInFolder]);

  const shortcuts = useMemo<TransferShortcutHandlers>(() => ({
    moveSelection: (delta) => {
      if (orderedIds.length === 0) return;
      const currentIdx = anchor ? orderedIds.indexOf(anchor) : -1;
      const nextIdx = Math.min(orderedIds.length - 1, Math.max(0, currentIdx + delta));
      const id = orderedIds[nextIdx];
      setSelected(new Set([id]));
      setAnchor(id);
    },
    selectAll: () => { setSelected(new Set(orderedIds)); },
    togglePauseSelected: () => {
      forSelection(id => {
        const it = items.find(i => i.id === id);
        if (!it) return;
        // A conversion can't be paused, only stopped.
        if (it.kind === 'convert' && it.status === 'downloading') return;
        if (it.status === 'downloading' || it.status === 'seeding' || it.status === 'queued') pauseDownload(id);
        else if (it.status === 'paused' || it.status === 'ready') resumeDownload(id);
      });
    },
    toggleDetails: () => {
      if (selectedItems.length !== 1) return;
      const [{ id }] = selectedItems;
      showDetails(id, details.has(id) ? null : 'general');
    },
    removeSelected: () => { if (selectedItems.length > 0) setConfirmRemove(true); },
    updateTracker: () => {
      const torrents = selectedItems.filter(i => i.kind === 'torrent' && (i.status === 'downloading' || i.status === 'seeding'));
      torrents.forEach(i => reannounceTorrent(i.id));
    },
    clearSelection: () => { setSelected(new Set()); setDetails(new Map()); },
  }), [orderedIds, anchor, forSelection, items, pauseDownload, resumeDownload, details, showDetails, selectedItems, reannounceTorrent]);
  useTransferShortcuts(shortcuts);

  const downloading = items.filter(i => i.status === 'downloading');
  const hasActive = downloading.length > 0 || items.some(i => i.status === 'seeding');
  const hasPaused = items.some(i => i.status === 'paused' || i.status === 'queued');
  const hasTorrents = activeItems.some(i => i.kind === 'torrent');
  const totalSpeed = downloading.reduce((sum, i) => sum + (i.speed || 0), 0);
  const note = [
    counts.downloading > 0 && t('queue.note.downloading', { count: counts.downloading }),
    totalSpeed > 0 && formatSpeed(totalSpeed),
    counts.seeding > 0 && t('queue.note.seeding', { count: counts.seeding }),
    counts.queued > 0 && t('queue.note.waiting', { count: counts.queued }),
    counts.paused > 0 && t('queue.note.paused', { count: counts.paused }),
  ].filter(Boolean).join(t('common.separator'));

  // Not what's still in the list above: a finished one is in both for a
  // moment, and a torrent for as long as it's shared.
  const listed = activeItems.map(i => i.id).join();
  const recentDownloads = useMemo(() => {
    const above = new Set(listed.split(','));
    return historyItems.filter(i => i.status === 'completed' && !above.has(i.id)).slice(0, RECENT_COUNT);
  }, [historyItems, listed]);
  // A few downloads need no sorting or searching: everything is in view.
  const narrowed = filter !== 'all' || !!search || !!activeCategory || !!activeLabel;
  const isLong = activeItems.length > SHORT_QUEUE || (activeItems.length > 0 && narrowed) || (filter === 'errored' && counts.errored > SHORT_QUEUE);
  // With nothing in the list the filter bar is hidden, so a leftover search
  // can't be seen or cleared and mustn't decide what shows.
  const showRecent = recentDownloads.length > 0 && filter !== 'errored'
    && (activeItems.length === 0 || (activeItems.length <= SHORT_QUEUE && !search));

  const retrySelected = () => {
    const failed = retryable(selectedItems);
    failed.forEach(i => retryDownload(i.id));
    toast.success(t('queue.retrying', { count: failed.length }));
  };

  const removeSelectedNow = () => {
    selectedItems.forEach(i => {
      // Finished while the question was open: it's on its way to the Library.
      if (i.status === 'completed') return;
      if (i.status === 'downloading' || i.status === 'seeding' || i.status === 'paused' || i.status === 'queued' || i.status === 'ready') cancelDownload(i.id);
      else removeFromQueue(i.id);
    });
    setSelected(new Set());
    setConfirmRemove(false);
  };

  return (
    <div className="page-container flex flex-col max-w-4xl mx-auto">
      <PageHeader title={t('shell.nav.downloads')} note={note}>
        {hasActive && <Button onClick={pauseAll}><Pause /> {t('queue.pauseAll')}</Button>}
        {hasPaused && <Button onClick={startAll}><Play /> {t('queue.resumeAll')}</Button>}
      </PageHeader>

      <div ref={linkBox}><AddPanel /></div>
      {isFirst && <Suspense fallback={null}><FirstSetup onDone={finishSetup} /></Suspense>}

      <QuietHoursBanner className="mb-3" />
      <DiskForecastBanner items={items} className="mb-3" />

      {/* `contents` keeps the page's flex layout: the Tabs root only ties the
          filter tabs to the list panel for assistive tech. */}
      <Tabs value={filter} onValueChange={(v) => setFilter(v as TransfersFilter)} className="contents">
      {(isLong || attentionCount > 0 || filter !== 'all') && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <FilterTabs label={t('queue.filterLabel')} value={filter} tabs={FILTERS.map(f => ({ ...f, count: counts[f.id] }))} />
          {isLong && (
            <div className="ml-auto flex items-center gap-2">
              {/* What needs attention is mostly over, and newest first. */}
              {filter !== 'errored' && categories.length > 0 && (
                <PickMenu label={t('queue.byCategory')} value={activeCategory} onPick={setCategory} options={[{ id: null, label: t('queue.allCategories') }, ...categories.map(c => ({ id: c.id, label: c.name }))]} />
              )}
              {filter !== 'errored' && labels.length > 0 && (
                <PickMenu label={t('queue.byLabel')} value={activeLabel} onPick={setLabel} options={[{ id: null, label: t('queue.allLabels') }, ...labels.map(l => ({ id: l.id, label: l.name || t('queue.unnamed') }))]} />
              )}
              {filter !== 'errored' && <PickMenu label={t('queue.sortLabel')} prefix={t('queue.sortPrefix')} value={sort} onPick={setSort} options={SORTS} align="end" />}
              <SearchField ref={searchRef} value={search} onChange={setSearch} placeholder={t('queue.searchPlaceholder')} label={t('queue.filterLabel')} className="w-52" />
            </div>
          )}
        </div>
      )}

      <Moving
        order={[...orderedIds.map(id => (details.has(id) ? `${id}+` : id)), '', ...(showRecent ? recentDownloads.map(i => i.id) : [])].join()}
        view={[filter, search, activeCategory, activeLabel].join()}
        className={cn('flex flex-col', !showRecent && 'flex-1')}
      >
        {(filter === 'errored' && visibleItems.length === 0) || (showRecent && activeItems.length === 0) ? null : activeItems.length === 0 ? (
          <EmptyState
            icon={ArrowDownToLine}
            title={t('queue.emptyTitle')}
            description={t('queue.emptyDescription')}
          />
        ) : visibleItems.length === 0 ? (
          <EmptyState
            icon={Search}
            title={t('queue.noMatches')}
            description={search ? t('queue.nothingMatches', { search }) : t(`queue.nothingIn.${filter}`)}
          />
        ) : (
          <TabsContent value={filter}>
            <QueueTable
              items={visibleItems}
              density={preferences.listDensity}
              heldUntil={quiet?.mode === 'pause' ? quiet.until : undefined}
              labelNames={labelNames}
              selectedIds={selected}
              onSelect={onSelect}
              onPause={pauseDownload}
              onResume={resumeDownload}
              onCancel={cancelWithUndo}
              onRetry={retryDownload}
              onRetryElsewhere={retryItemElsewhere}
              onRemove={removeFromQueue}
              onReorder={canReorder ? reorderVisible : undefined}
              onReannounce={reannounceTorrent}
              onRecheck={recheckTorrent}
              onRemoveWithData={askToDelete}
              onMoveTop={canReorder ? moveToTop : undefined}
              onMoveBottom={canReorder ? moveToBottom : undefined}
              onShowInFolder={showInFolder}
              details={details}
              onDetails={showDetails}
              playerAvailable={playerAvailable}
            />
          </TabsContent>
        )}

        {filter === 'errored' && (
          <Suspense fallback={null}>
            <AttentionList search={isLong ? search : ''} />
          </Suspense>
        )}

        {showRecent && <RecentDownloads items={recentDownloads} playerAvailable={playerAvailable} density={preferences.listDensity} />}

        <SessionFooter hasTorrents={hasTorrents} />
      </Moving>

      {selectedItems.length > 1 && (
        <SelectionBar
          count={selectedItems.length}
          label={t('queue.selectionActions')}
          onClear={() => setSelected(new Set())}
          actions={[
            { label: t('queue.pause'), run: () => forSelection(id => { const it = items.find(i => i.id === id); if (it && !(it.kind === 'convert' && it.status === 'downloading') && (it.status === 'downloading' || it.status === 'seeding' || it.status === 'queued')) pauseDownload(id); }) },
            { label: t('queue.resume'), run: () => forSelection(id => { const it = items.find(i => i.id === id); if (it?.status === 'paused' || it?.status === 'ready') resumeDownload(id); }) },
            retryable(selectedItems).length > 0 && { label: t('queue.retry'), run: retrySelected },
            { label: t('queue.edit'), run: () => setBulkEditOpen(true) },
            selectedItems.some(i => i.kind === 'torrent') && { label: t('queue.updateTracker'), run: shortcuts.updateTracker },
            { label: t('queue.remove'), run: () => setConfirmRemove(true) },
          ]}
        />
      )}
      </Tabs>

      <ConfirmDialog
        open={deleting.open}
        onOpenChange={open => setDeleting(d => ({ ...d, open }))}
        title={t('queue.deleteTitle')}
        description={t('queue.deleteDescription', { title: deleting.title })}
        confirmLabel={t('queue.deleteFiles')}
        destructive
        onConfirm={() => { removeWithData(deleting.id); setDeleting(d => ({ ...d, open: false })); setSelected(new Set()); }}
      />
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t('queue.removeTitle', { count: selectedItems.length })}
        description={t('queue.removeDescription')}
        confirmLabel={t('queue.remove')}
        destructive
        onConfirm={removeSelectedNow}
      />
      <BulkEditDialog
        open={bulkEditOpen}
        onOpenChange={setBulkEditOpen}
        items={selectedItems}
        onApply={(changes, changed) => {
          changeItems(changes);
          toast.success(t('queue.bulkEdit.done', { count: changed }));
        }}
      />
    </div>
  );
}

