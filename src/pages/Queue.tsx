import React, { Suspense, lazy, useCallback, useMemo, useRef, useState } from 'react';
import { useQueue, useSettings, useHistory } from '@/stores/AppProvider';

// Failed and cancelled downloads, shown under Needs attention. The Library
// page owns that list (its rows, retry and missing-file logic); loaded only
// when the filter is opened, so the home page doesn't carry the Library.
const AttentionList = lazy(() => import('@/pages/Library').then(m => ({
  default: () => <m.LibraryView mode="attention" embedded />,
})));
import { useService } from '@/services/ServiceProvider';
import { QueueTable, type SelectMods } from '@/components/queue/QueueTable';
import { AddPanel } from '@/components/add/AddPanel';
import { useFindShortcut } from '@/hooks/use-find-shortcut';
import { DetailPanel } from '@/components/queue/DetailPanel';
import { BulkEditDialog } from '@/components/queue/BulkEditDialog';
import { retryable } from '@/stores/bulk-edit';
import { SessionFooter } from '@/components/queue/SessionFooter';
import { RecentDownloads, StatTiles } from '@/components/queue/HomeSummary';
import { EmptyState, ConfirmDialog, BulkButton } from '@/components/common';
import { QuietHoursBanner, useMinuteClock } from '@/components/common/QuietHoursBanner';
import { DiskForecastBanner } from '@/components/common/DiskForecastBanner';
import { quietHoursStatus } from '@/stores/schedule';
import { FILTERS, SORTS, filterCounts, visibleTransfers, nextSelection, isTransfer, categoriesInUse, labelsInUse } from '@/stores/transfers';
import { useTransferShortcuts, type TransferShortcutHandlers } from '@/hooks/use-transfer-shortcuts';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { ArrowDownToLine, Pause, Play, Search, ArrowUpDown, RefreshCw, RotateCcw, Trash2, Tag, Tags, X, SlidersHorizontal } from 'lucide-react';
import type { DownloadItem, TransfersFilter, TransfersSort } from '@/types/models';
import { useRetryElsewhere } from '@/hooks/use-retry-elsewhere';
import { t } from '@/i18n';

/** Up to this many transfers, the page has room for Recent downloads too. */
const SHORT_QUEUE = 3;
const RECENT_COUNT = 3;

export default function Queue() {
  const {
    items, pauseDownload, resumeDownload, cancelDownload, retryDownload, removeFromQueue,
    startAll, pauseAll, reorderQueue, updateTorrentFiles, setItemCategory, setItemLabels, setItemChecksum, setItemWhenComplete, setItemStartAt, setItemClip, setItemSpeedLimit, changeItems, retryInFolder, reannounceTorrent, recheckTorrent, removeWithData,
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

  // Selection + detail panel.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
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
  const openDetails = useCallback((id: string) => { setSelected(new Set([id])); setAnchor(id); setDetailsOpen(true); }, []);
  const selectedItems = useMemo(() => visibleItems.filter(i => selected.has(i.id)), [visibleItems, selected]);
  const detailItem = selectedItems.length === 1 ? selectedItems[0] : null;

  // Player availability for the Files tab actions.
  const [playerAvailable, setPlayerAvailable] = useState(false);
  React.useEffect(() => {
    import('@tauri-apps/api/core')
      .then(({ isTauri, invoke }) => (isTauri() ? invoke<boolean>('player_available') : false))
      .then(setPlayerAvailable)
      .catch(() => {});
  }, []);

  const showInFolder = useCallback((id: string) => {
    const item = latest.current.items.find(i => i.id === id);
    if (!item) return;
    service.showInFolder(item.filePath ?? item.settings.destination ?? '~/Downloads/Prism')
      .catch((e) => toast.error(e instanceof Error ? e.message : String(e)));
  }, [service]);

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
    toggleDetails: () => { if (detailItem) setDetailsOpen(o => !o); },
    removeSelected: () => { if (selectedItems.length > 0) setConfirmRemove(true); },
    updateTracker: () => {
      const torrents = selectedItems.filter(i => i.kind === 'torrent' && (i.status === 'downloading' || i.status === 'seeding'));
      torrents.forEach(i => reannounceTorrent(i.id));
    },
    clearSelection: () => { setSelected(new Set()); setDetailsOpen(false); },
  }), [orderedIds, anchor, forSelection, items, pauseDownload, resumeDownload, detailItem, selectedItems, reannounceTorrent]);
  useTransferShortcuts(shortcuts);

  const downloading = items.filter(i => i.status === 'downloading');
  const hasActive = downloading.length > 0 || items.some(i => i.status === 'seeding');
  const hasPaused = items.some(i => i.status === 'paused' || i.status === 'queued');
  const hasTorrents = activeItems.some(i => i.kind === 'torrent');
  const totalSpeed = downloading.reduce((sum, i) => sum + (i.speed || 0), 0);
  const subtitle = activeItems.length === 0 ? t('queue.subtitleEmpty') : t('queue.subtitle', { count: activeItems.length });

  const completedHistory = useMemo(() => historyItems.filter(i => i.status === 'completed'), [historyItems]);
  const totalDownloadedBytes = useMemo(() => completedHistory.reduce((s, i) => s + (i.fileSize || 0), 0), [completedHistory]);
  const recentDownloads = useMemo(() => completedHistory.slice(0, RECENT_COUNT), [completedHistory]);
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
      if (i.status === 'downloading' || i.status === 'seeding' || i.status === 'paused' || i.status === 'queued' || i.status === 'ready') cancelDownload(i.id);
      else removeFromQueue(i.id);
    });
    setSelected(new Set());
    setConfirmRemove(false);
  };

  return (
    <div className="page-container flex flex-col max-w-4xl mx-auto">
      <div className="relative page-header text-center">
        <h1 className="page-title">{t('shell.nav.downloads')}</h1>
        <p className="page-subtitle tabular-nums">{subtitle}</p>
        <div className="absolute right-0 top-0 flex gap-1.5">
          {hasActive && (
            <button onClick={pauseAll} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.97]">
              <Pause className="w-3 h-3" /> {t('queue.pauseAll')}
            </button>
          )}
          {hasPaused && (
            <button onClick={startAll} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/15 text-xs font-medium text-primary hover:bg-primary/20 transition-colors active:scale-[0.97]">
              <Play className="w-3 h-3" /> {t('queue.resumeAll')}
            </button>
          )}
        </div>
      </div>

      <AddPanel />

      <QuietHoursBanner className="mb-3" />
      <DiskForecastBanner items={items} className="mb-3" />

      <StatTiles
        active={downloading.length}
        speed={totalSpeed}
        completed={completedHistory.length}
        totalBytes={totalDownloadedBytes}
      />

      {/* `contents` keeps the page's flex layout: the Tabs root only ties the
          filter tabs to the list panel for assistive tech. */}
      <Tabs value={filter} onValueChange={(v) => setFilter(v as TransfersFilter)} className="contents">
      {/* Filter tabs + sort + search */}
      {(activeItems.length > 0 || attentionCount > 0) && (
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <TabsList aria-label={t('queue.filterLabel')} className="h-auto gap-1 bg-transparent p-0">
            {FILTERS.map(f => (
              <TabsTrigger
                key={f.id}
                value={f.id}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-xs font-medium transition-colors',
                  'text-muted-foreground hover:bg-secondary hover:text-secondary-foreground',
                  'data-[state=active]:bg-primary/12 data-[state=active]:text-primary data-[state=active]:shadow-none',
                  counts[f.id] === 0 && filter !== f.id && 'opacity-50',
                )}
              >
                {f.label}<span className="ml-1 tabular-nums opacity-60">{counts[f.id]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-muted-foreground hover:bg-secondary hover:text-secondary-foreground transition-colors" aria-label={t('queue.sortLabel')}>
                <ArrowUpDown className="w-3 h-3" /> {SORTS.find(s => s.id === sort)?.label}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-40">
              {SORTS.map(s => (
                <DropdownMenuItem key={s.id} onSelect={() => setSort(s.id)} className={cn('text-xs', sort === s.id && 'text-primary')}>{s.label}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {categories.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-muted-foreground hover:bg-secondary hover:text-secondary-foreground transition-colors" aria-label={t('queue.byCategory')}>
                  <Tag className="w-3 h-3" />
                  {activeCategory ? categories.find(c => c.id === activeCategory)?.name : t('queue.allCategories')}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuItem onSelect={() => setCategory(null)} className={cn('text-xs', !activeCategory && 'text-primary')}>{t('queue.allCategories')}</DropdownMenuItem>
                {categories.map(c => (
                  <DropdownMenuItem key={c.id} onSelect={() => setCategory(c.id)} className={cn('text-xs', activeCategory === c.id && 'text-primary')}>{c.name}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {labels.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-muted-foreground hover:bg-secondary hover:text-secondary-foreground transition-colors" aria-label={t('queue.byLabel')}>
                  <Tags className="w-3 h-3" />
                  {activeLabel ? labels.find(l => l.id === activeLabel)?.name : t('queue.allLabels')}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuItem onSelect={() => setLabel(null)} className={cn('text-xs', !activeLabel && 'text-primary')}>{t('queue.allLabels')}</DropdownMenuItem>
                {labels.map(l => (
                  <DropdownMenuItem key={l.id} onSelect={() => setLabel(l.id)} className={cn('text-xs', activeLabel === l.id && 'text-primary')}>{l.name || 'Unnamed'}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-input border border-border/40 ml-auto w-56">
            <Search className="w-3.5 h-3.5 text-muted-foreground" />
            <input
              type="text"
              value={search}
              ref={searchRef}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('queue.searchPlaceholder')}
              aria-label={t('queue.filterLabel')}
              className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-hidden min-w-0"
            />
          </div>
        </div>
      )}

      {/* Bulk action bar */}
      {selectedItems.length > 1 && (
        <div className="flex items-center gap-2 mb-2 px-3 py-1.5 rounded-lg bg-primary/8 border border-primary/20 text-xs animate-fade-in">
          <span className="text-foreground tabular-nums">{t('queue.selected', { count: selectedItems.length })}</span>
          <BulkButton icon={Pause} label={t('queue.pause')} onClick={() => forSelection(id => { const it = items.find(i => i.id === id); if (it && !(it.kind === 'convert' && it.status === 'downloading') && (it.status === 'downloading' || it.status === 'seeding' || it.status === 'queued')) pauseDownload(id); })} />
          <BulkButton icon={Play} label={t('queue.resume')} onClick={() => forSelection(id => { const it = items.find(i => i.id === id); if (it?.status === 'paused' || it?.status === 'ready') resumeDownload(id); })} />
          {retryable(selectedItems).length > 0 && (
            <BulkButton icon={RotateCcw} label={t('queue.retry')} onClick={retrySelected} />
          )}
          <BulkButton icon={SlidersHorizontal} label={t('queue.edit')} onClick={() => setBulkEditOpen(true)} />
          {selectedItems.some(i => i.kind === 'torrent') && (
            <BulkButton icon={RefreshCw} label={t('queue.updateTracker')} onClick={shortcuts.updateTracker} />
          )}
          <BulkButton icon={Trash2} label={t('queue.remove')} onClick={() => setConfirmRemove(true)} />
          <button onClick={() => setSelected(new Set())} aria-label={t('queue.clearSelection')} className="ml-auto p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      <div className={cn('flex flex-col', !showRecent && 'flex-1 min-h-[360px]')}>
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
          <TabsContent value={filter} className="flex-1 min-h-0 overflow-auto mt-0 focus-visible:ring-0 focus-visible:ring-offset-0">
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
              onUpdateFiles={updateTorrentFiles}
              onReannounce={reannounceTorrent}
              onRecheck={recheckTorrent}
              onRemoveWithData={setConfirmDelete}
              onMoveTop={canReorder ? moveToTop : undefined}
              onMoveBottom={canReorder ? moveToBottom : undefined}
              onShowInFolder={showInFolder}
              onOpenDetails={openDetails}
            />
          </TabsContent>
        )}

        {filter === 'errored' && (
          <Suspense fallback={null}>
            <AttentionList />
          </Suspense>
        )}

        {detailsOpen && detailItem && (
          <DetailPanel
            item={detailItem}
            height={preferences.detailPanelHeight}
            onHeightChange={(h) => updatePreference('detailPanelHeight', h)}
            onClose={() => setDetailsOpen(false)}
            onUpdateFiles={updateTorrentFiles}
            onReannounce={reannounceTorrent}
            onSetCategory={setItemCategory}
            onSetLabels={setItemLabels}
            onSetChecksum={setItemChecksum}
            onSetWhenComplete={setItemWhenComplete}
            onSetStartAt={setItemStartAt}
            onSetClip={setItemClip}
            onSetSpeedLimit={setItemSpeedLimit}
            playerAvailable={playerAvailable}
          />
        )}

        {showRecent && <RecentDownloads items={recentDownloads} playerAvailable={playerAvailable} />}

        <SessionFooter hasTorrents={hasTorrents} />
      </div>
      </Tabs>

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(o) => { if (!o) setConfirmDelete(null); }}
        title={t('queue.deleteTitle')}
        description={t('queue.deleteDescription', { title: items.find(i => i.id === confirmDelete)?.metadata.title ?? t('queue.theTorrent') })}
        confirmLabel={t('queue.deleteFiles')}
        destructive
        onConfirm={() => { if (confirmDelete) removeWithData(confirmDelete); setConfirmDelete(null); setSelected(new Set()); }}
      />
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t('queue.removeTitle', { count: selectedItems.length })}
        description={t('queue.removeDescription')}
        confirmLabel="Remove"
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

