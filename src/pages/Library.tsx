import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ChevronDown, CircleCheck, LayoutGrid, Library as LibraryIcon, List, Search } from 'lucide-react';
import { ConfirmDialog, EmptyActions, EmptyState } from '@/components/common';
import { MoreMenu, SelectionBar } from '@/components/common/list';
import { Moving } from '@/components/common/motion';
import { FilterTabs, PageHeader, PickMenu, SearchField, Segments } from '@/components/common/page';
import { VirtualList } from '@/components/common/VirtualList';
import { ConvertDialog } from '@/components/convert/ConvertDialog';
import { Activity } from '@/components/library/Activity';
import { LibraryItem } from '@/components/library/LibraryItem';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { useFindShortcut } from '@/hooks/use-find-shortcut';
import { useMissing } from '@/hooks/use-missing';
import { usePlayerAvailable } from '@/hooks/use-player-available';
import { useRetryElsewhere } from '@/hooks/use-retry-elsewhere';
import { playAFile, playInPrism } from '@/lib/play';
import { TRASH_NAME } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/datetime';
import { formatBytes, isTorrentUrl } from '@/services';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { useHistory, useQueueActions, useSettings, useStats } from '@/stores/AppProvider';
import { queueAgain } from '@/stores/build-item';
import { convertItem, convertSource, type ConvertChoice, type ConvertSource } from '@/stores/convert';
import { LIBRARY_SORTS, baseName, gridColumns, ownPaths, relocated, sortHistory, trashTarget } from '@/stores/library';
import type { Stats } from '@/stores/stats';
import { categoriesInUse, labelsInUse, nextSelection } from '@/stores/transfers';
import type { HistoryItem } from '@/types/models';
import { locale, t } from '@/i18n';

/** The Library shows finished media ('media'); what didn't finish (failed
 * and cancelled) is the same list in 'attention' mode, shown under
 * Downloads → Needs attention (2.6 redesign). */
type Mode = 'media' | 'attention';
type FilterTab = 'all' | 'video' | 'audio' | 'torrent' | 'missing' | 'failed' | 'canceled';

const MODE_TABS: Record<Mode, FilterTab[]> = {
  media: ['all', 'video', 'audio', 'torrent', 'missing'],
  attention: ['all', 'failed', 'canceled'],
};

function inMode(item: HistoryItem, mode: Mode): boolean {
  return mode === 'media' ? item.status === 'completed' : item.status === 'failed' || item.status === 'canceled';
}

/** What a finished download is, for the Library's tabs. */
function mediaKind(item: HistoryItem): 'video' | 'audio' | 'torrent' {
  if (isTorrentUrl(item.metadata.source.url)) return 'torrent';
  if (item.settings.audioOnly) return 'audio';
  return 'video';
}

function matchesTab(item: HistoryItem, tab: FilterTab, missing: Set<string>): boolean {
  switch (tab) {
    case 'all': return true;
    case 'video': case 'audio': case 'torrent': return mediaKind(item) === tab;
    case 'missing': return missing.has(item.id);
    default: return item.status === tab;
  }
}

/** Everything ever downloaded, in one line for beside the page's name. */
function summary(stats: Stats): string {
  return stats.completed + stats.failed + stats.canceled === 0
    ? t('library.activity.nothingYet')
    : t('library.activity.summary', { completed: stats.completed.toLocaleString(locale()), size: formatBytes(stats.bytes), since: formatDate(stats.since) });
}

/** Under Needs attention, ⌘F is for the box of the page it's on. */
const NO_INPUT = { current: null };

/** Between the grid's cells, and what's under a cell's picture: its name, its
 * facts and its controls. */
const GRID_GAP = 20;
const GRID_TEXT_HEIGHT = 98;

export default function Library() {
  return <LibraryView mode="media" />;
}

/** "Play a file": the picker, and the files played recently (which play
 * again from wherever they are; Rust kept the list). */
function PlayFileMenu() {
  const [recent, setRecent] = useState<import('@/lib/player-window').RecentMedia[]>([]);
  const load = () => {
    import('@/lib/player-window').then(m => m.recentMedia()).then(setRecent).catch(() => setRecent([]));
  };
  return (
    <DropdownMenu onOpenChange={o => { if (o) load(); }}>
      <DropdownMenuTrigger asChild>
        <Button className="pr-2" title={t('library.page.playAnyAudioOrVideo')}>{t('common.empty.playFile')} <ChevronDown /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuItem onSelect={playAFile}>{t('library.page.chooseFile')}</DropdownMenuItem>
        {recent.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t('library.page.recent')}</DropdownMenuLabel>
            {recent.map(r => (
              <DropdownMenuItem key={r.path} onSelect={() => playInPrism(r.path, r.title)} title={r.path}><span className="truncate">{r.title}</span></DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => import('@/lib/player-window').then(m => m.clearRecentMedia()).then(() => setRecent([])).catch(() => {})}>
              {t('library.page.clearRecent')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Everything that has finished, one way or another, in tabs. Long libraries
 * are windowed: only what's near the viewport is mounted. */
export function LibraryView({ mode, search: pageSearch }: {
  mode: Mode;
  /** What's in the search box of the page this is on, when it isn't one. */
  search?: string;
}) {
  const attention = mode === 'attention';
  const { items: allItems, removeFromHistory, removeManyFromHistory, restoreHistory, changeHistory } = useHistory();
  const items = useMemo(() => allItems.filter(i => inMode(i, mode)), [allItems, mode]);
  const { addToQueue } = useQueueActions();
  const { stats } = useStats();
  const { preferences, updatePreference } = useSettings();
  const { libraryView, librarySort: sort, listDensity } = preferences;
  const [params] = useSearchParams();
  const [showActivity, setShowActivity] = useState(!attention && params.get('activity') === '1');
  const [picked, setTab] = useState<FilterTab>('all');
  const [ownSearch, setSearch] = useState('');
  const search = pageSearch ?? ownSearch;
  const searchRef = useRef<HTMLInputElement>(null);
  useFindShortcut(attention ? NO_INPUT : searchRef);
  const [category, setCategory] = useState<string | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  // What the question about the Trash is about; it stays while that closes.
  const [trash, setTrash] = useState<{ open: boolean; items: HistoryItem[] }>({ open: false, items: [] });
  // One torrent's files at a time keeps a list tidy.
  const [filesOf, setFilesOf] = useState<string | null>(null);
  // Multi-select, using the same click/shift/meta rules as Downloads rather
  // than a second selection model that would drift from it.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const playerAvailable = usePlayerAvailable();
  const service = useService();

  // Queue the same video again with its original settings. For failed items the
  // stale failure entry is dropped (a successful retry shouldn't leave it
  // behind); completed/canceled entries stay put.
  const requeue = useCallback((item: HistoryItem) => {
    addToQueue(queueAgain(item));
    if (item.status === 'failed') removeFromHistory(item.id);
    toast.success(t(item.status === 'failed' ? 'library.page.retrying' : 'library.page.queuedAgain', { title: item.metadata.title }));
  }, [addToQueue, removeFromHistory]);

  const retryElsewhere = useRetryElsewhere();
  const requeueElsewhere = useCallback((item: HistoryItem) => {
    void retryElsewhere(item.settings.destination, destination =>
      requeue({ ...item, settings: { ...item.settings, destination } }));
  }, [retryElsewhere, requeue]);

  const locate = useCallback((item: HistoryItem) => {
    const { filePath, outputFolder, files = [], metadata: { title } } = item;
    service.locateDownload(ownPaths(item)[0], files)
      .then(found => {
        if (!found) return;
        changeHistory(item.id, i => relocated(i, found));
        if (found.files.length >= files.length) {
          toast.success(t('library.page.located', { title }));
          return;
        }
        // The row now lists only these. A folder too far down does that too.
        toast.success(t('library.page.locatedSome', { found: found.files.length, count: files.length, title }), {
          action: { label: t('library.page.undo'), onClick: () => changeHistory(item.id, i => ({ ...i, filePath, outputFolder, files })) },
          duration: 8000,
        });
      })
      .catch(e => toast.error(errorText(e).message));
  }, [service, changeHistory]);

  // Files the convert dialog is open for, if it is.
  const [converting, setConverting] = useState<ConvertSource[] | null>(null);
  const startConverting = (sources: ConvertSource[], choice: ConvertChoice) => {
    setConverting(null);
    for (const s of sources) addToQueue(convertItem(s, choice, preferences.defaultSaveFolder));
    toast.success(t('convert.queued', { count: sources.length, title: sources[0].title }));
  };
  const pickAndConvert = () => {
    service.pickConvertFiles()
      .then(files => { if (files.length > 0) setConverting(files); })
      .catch(e => toast.error(t('convert.pickFailed', { error: errorText(e).message })));
  };

  const categories = useMemo(() => categoriesInUse(items), [items]);
  // Survives a category being cleared out of the library entirely.
  const activeCategory = category && categories.some(c => c.id === category) ? category : null;
  const labels = useMemo(() => labelsInUse(items, preferences.labels), [items, preferences.labels]);
  const activeLabel = label && labels.some(l => l.id === label) ? label : null;
  const labelNames = useMemo(
    () => Object.fromEntries(preferences.labels.map(l => [l.id, l.name])),
    [preferences.labels],
  );
  const missing = useMissing(items);

  const tabs = MODE_TABS[mode].map(id => ({ id, label: t(`library.tabs.${id}`), count: items.filter(i => matchesTab(i, id, missing)).length }));
  // Failed and cancelled are only told apart when there are both.
  const hasTabs = !attention || tabs.every(({ count }) => count > 0);
  const tab = hasTabs ? picked : 'all';
  const inTab = useMemo(() => items.filter(i => matchesTab(i, tab, missing)), [items, tab, missing]);
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return inTab.filter(i =>
      (!activeCategory || i.settings.categoryId === activeCategory)
      && (!activeLabel || (i.settings.labelIds?.includes(activeLabel) ?? false))
      && (!q || i.metadata.title.toLowerCase().includes(q)));
  }, [inTab, search, activeCategory, activeLabel]);
  const sorted = useMemo(() => sortHistory(filtered, sort), [filtered, sort]);
  // Follows the order on screen, so shift-select picks the run the user sees.
  const orderedIds = useMemo(() => sorted.map(i => i.id), [sorted]);

  // Columns come from the list's real width rather than a breakpoint guess, so
  // a narrow window gets one readable column instead of three cramped ones.
  const listRef = useRef<HTMLDivElement>(null);
  const [listWidth, setListWidth] = useState(0);
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => setListWidth(entries[0].contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Needs attention is always a list: what matters there is the reason and its
  // buttons, which a cell has no room for, and there is no picture to show.
  const columns = !attention && libraryView === 'grid' ? gridColumns(listWidth) : 1;
  const grid = columns > 1;
  const cellWidth = (listWidth - GRID_GAP * (columns - 1)) / columns;

  const toggleFiles = useCallback((id: string) => setFilesOf(cur => (cur === id ? null : id)), []);
  const onSelect = useCallback((id: string, mods: { shift: boolean; meta: boolean }) => {
    setSelected(cur => {
      const next = nextSelection(cur, anchor, orderedIds, id, mods);
      setAnchor(next.anchor);
      return next.selection;
    });
  }, [anchor, orderedIds]);
  // Only what is both selected and currently visible: a filter or tab change
  // shouldn't act on rows the user can no longer see.
  const selectedItems = useMemo(() => sorted.filter(i => selected.has(i.id)), [sorted, selected]);
  const clearSelection = useCallback(() => { setSelected(new Set()); setAnchor(null); }, []);
  const convertible = useMemo(
    () => selectedItems.flatMap(i => (missing.has(i.id) ? [] : convertSource(i) ?? [])),
    [selectedItems, missing],
  );

  const revealSelected = () => {
    for (const item of selectedItems) {
      const target = item.filePath ?? item.outputFolder ?? item.settings.destination;
      if (target) service.showInFolder(target).catch(() => {});
    }
  };

  // Records only — the files are untouched, so an undo can simply put the
  // entries back rather than having to restore anything from disk.
  const remove = useCallback((removed: HistoryItem[]) => {
    removeManyFromHistory(removed.map(i => i.id));
    clearSelection();
    toast(t(attention ? 'library.page.removedFromList' : 'library.page.removed', { count: removed.length }), {
      action: { label: t('library.page.undo'), onClick: () => removed.forEach(restoreHistory) },
      duration: 8000,
    });
  }, [attention, removeManyFromHistory, restoreHistory, clearSelection]);

  // A real file, or a torrent's own folder, never the folder a download was
  // saved into (see trashTarget): that is the whole download folder, and
  // trashing it would take every other download with it.
  // Never a Missing row: its file is already gone, and one missing path made
  // the whole all-or-nothing request fail (Windows test run 2026-09-26).
  const trashable = useCallback((of: HistoryItem[]) => of.flatMap(i => {
    const target = missing.has(i.id) ? undefined : trashTarget(i);
    return target ? [{ item: i, ...target }] : [];
  }), [missing]);
  const askToTrash = useCallback((of: HistoryItem[]) => setTrash({ open: true, items: of }), []);
  const doomed = trashable(trash.items);
  const doomedFolders = doomed.filter(d => d.folder).map(d => baseName(d.paths[0]));

  const moveToTrash = async () => {
    setTrash(cur => ({ ...cur, open: false }));
    try {
      const count = await service.moveToTrash(doomed.flatMap(d => d.paths));
      removeManyFromHistory(doomed.map(d => d.item.id));
      clearSelection();
      // No Undo offered: the files are in the OS Trash now, and restoring the
      // entries would leave them pointing at paths that have moved. The Trash
      // itself is the undo.
      toast.success(t('library.page.trashed', { count, trash: TRASH_NAME }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('library.page.trashFailed', { trash: TRASH_NAME }));
    }
  };

  const ask = { label: t('library.page.ask', { action: t(`library.clearConfirm.${tab}`) }), run: () => setConfirmClear(true), disabled: inTab.length === 0 };
  const narrowed = !!search || !!activeCategory || !!activeLabel;

  return (
    <div className={cn(!attention && 'page-container')}>
      {!attention && (
        <PageHeader title={t('shell.nav.library')} note={summary(stats)}>
          <Button aria-expanded={showActivity} onClick={() => setShowActivity(o => !o)} className={cn(showActivity && 'bg-muted text-foreground')}>{t('library.activity.title')}</Button>
          <Button onClick={pickAndConvert}>{t('convert.pick')}</Button>
          {playerAvailable && <PlayFileMenu />}
          {items.length > 0 && (
            <MoreMenu
              label={t('library.page.libraryActions')}
              actions={[
                !grid && {
                  label: t(listDensity === 'compact' ? 'library.page.comfortable' : 'library.page.compact'),
                  run: () => updatePreference('listDensity', listDensity === 'compact' ? 'comfortable' : 'compact'),
                },
                null,
                // Only this mode's entries in this tab: the Library's Clear never
                // removes what's waiting under Needs attention, or the other way round.
                ask,
              ]}
            />
          )}
        </PageHeader>
      )}

      {showActivity && <Activity />}

      <Tabs value={tab} onValueChange={v => setTab(v as FilterTab)}>
        {items.length > 0 && !attention && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <FilterTabs label={t('library.page.filterLibrary')} value={tab} tabs={tabs} />
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {categories.length > 0 && (
                <PickMenu label={t('library.page.filterByCategory')} value={activeCategory} onPick={setCategory} options={[{ id: null, label: t('queue.allCategories') }, ...categories.map(c => ({ id: c.id, label: c.name }))]} />
              )}
              {labels.length > 0 && (
                <PickMenu label={t('library.page.filterByLabel')} value={activeLabel} onPick={setLabel} options={[{ id: null, label: t('queue.allLabels') }, ...labels.map(l => ({ id: l.id, label: l.name || t('queue.unnamed') }))]} />
              )}
              <PickMenu label={t('library.page.sortLibrary')} prefix={t('queue.sortPrefix')} value={sort} onPick={id => updatePreference('librarySort', id)} options={LIBRARY_SORTS} align="end" />
              <Segments
                label={t('library.page.layout')}
                value={libraryView}
                onPick={id => updatePreference('libraryView', id)}
                options={[{ id: 'grid', label: t('library.page.asGrid'), icon: LayoutGrid }, { id: 'list', label: t('library.page.asList'), icon: List }]}
              />
              <SearchField ref={searchRef} value={search} onChange={setSearch} placeholder={t('library.page.searchLibrary')} label={t('library.page.searchLibrary2')} className="w-52" />
            </div>
          </div>
        )}
        {/* One is dealt with from its own row. */}
        {items.length > 1 && attention && (
          <div className="mt-2 mb-1 flex items-center justify-between gap-2">
            {hasTabs
              ? <FilterTabs label={t('library.page.filterLibrary')} value={tab} tabs={tabs} />
              : <h2 className="text-sm font-semibold text-foreground">{t('library.page.didntFinish', { count: items.length })}</h2>}
            <Button onClick={ask.run} disabled={ask.disabled}>{ask.label}</Button>
          </div>
        )}

        <TabsContent ref={listRef} value={tab}>
          <Moving order={orderedIds.join()} view={[tab, search, activeCategory, activeLabel, sort, columns].join()}>
            {sorted.length > 0 ? (
              <VirtualList
                items={sorted}
                getKey={item => item.id}
                columns={columns}
                estimateSize={grid ? cellWidth * 9 / 16 + GRID_TEXT_HEIGHT : listDensity === 'compact' ? 48 : 74}
                gap={grid ? GRID_GAP : 0}
                aria-label={t('library.page.tabDownloads', { tab: t(`library.tabs.${tab}`) })}
                role="listbox"
                aria-multiselectable
                renderItem={item => (
                  <LibraryItem
                    item={item}
                    grid={grid}
                    density={listDensity}
                    missing={missing.has(item.id)}
                    selected={selected.has(item.id)}
                    filesShown={filesOf === item.id}
                    playerAvailable={playerAvailable}
                    labelNames={labelNames}
                    onSelect={onSelect}
                    onToggleFiles={toggleFiles}
                    onRequeue={requeue}
                    onRequeueElsewhere={requeueElsewhere}
                    onLocate={locate}
                    onConvert={setConverting}
                    onRemove={remove}
                    onTrash={askToTrash}
                  />
                )}
              />
            ) : narrowed ? (
              <EmptyState
                icon={Search}
                title={t('queue.noMatches')}
                description={search ? t('queue.nothingMatches', { search }) : t('library.page.noneFiled')}
              />
            ) : attention ? (
              <EmptyState
                icon={CircleCheck}
                title={t('library.page.nothingNeedsAttention')}
                description={t('library.page.downloadsThatFailOrAre')}
                className="py-8"
              />
            ) : (
              <EmptyState
                icon={LibraryIcon}
                title={t(`library.tabEmpty.${tab}`)}
                description={t('library.page.everythingYouDownloadEndsUp')}
                action={<EmptyActions play={playerAvailable} />}
              />
            )}
          </Moving>
        </TabsContent>

        {selectedItems.length > 0 && (
          <SelectionBar
            count={selectedItems.length}
            label={t('library.page.selectionActions')}
            onClear={clearSelection}
            actions={[
              { label: t('library.page.downloadAgain'), run: () => selectedItems.forEach(requeue) },
              convertible.length > 0 && { label: t('convert.action'), run: () => setConverting(convertible) },
              { label: t('library.page.showInFolder'), run: revealSelected },
              { label: t('library.page.remove'), run: () => remove(selectedItems) },
              trashable(selectedItems).length > 0 && { label: t('library.page.trashAsk', { trash: TRASH_NAME }), run: () => askToTrash(selectedItems), danger: true },
            ]}
          />
        )}
      </Tabs>

      <ConvertDialog
        open={converting !== null}
        sources={converting ?? []}
        onClose={() => setConverting(null)}
        onConvert={choice => { if (converting) startConverting(converting, choice); }}
      />

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title={attention ? t('library.clear.attentionTitle') : t(`library.clearTitle.${tab}`)}
        description={t(attention ? 'library.clear.fromList' : 'library.clear.fromLibrary', { count: inTab.length })}
        confirmLabel={t(`library.clearConfirm.${tab}`)}
        destructive
        onConfirm={() => removeManyFromHistory(inTab.map(i => i.id))}
      />

      <ConfirmDialog
        open={trash.open}
        onOpenChange={open => setTrash(cur => ({ ...cur, open }))}
        title={t('library.trash.title', { count: doomed.length, trash: TRASH_NAME })}
        description={[
          t('library.trash.body', { trash: TRASH_NAME }),
          doomedFolders.length > 0
            && t('library.trash.folders', { count: doomedFolders.length, names: doomedFolders.map(n => `“${n}”`).join(', ') }),
          trash.items.length > doomed.length
            && t('library.trash.noFile', { count: trash.items.length - doomed.length }),
        ].filter(Boolean).join(' ')}
        confirmLabel={t('library.page.moveToTrash', { trash: TRASH_NAME })}
        destructive
        onConfirm={moveToTrash}
      />
    </div>
  );
}
