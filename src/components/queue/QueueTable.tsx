import React, { useState, useRef, useCallback } from 'react';
import type { DownloadItem, ListDensity } from '@/types/models';
import { Bar, Controls, Cover, IconButton, ListRow, MoreMenu, RightClickMenu, type MenuEntry } from '@/components/common/list';
import { PiecesBar } from '@/components/queue/PiecesBar';
import { formatBytes, formatSpeed, formatEta } from '@/services';
import { presetName } from '@/stores/convert';
import { FailureNote } from '@/components/common/FailureNote';
import { INTERNAL_DRAG_TYPE } from '@/hooks/use-drop-to-add';
import { useEnded } from '@/hooks/use-ended';
import { useService } from '@/services/ServiceProvider';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { VirtualList } from '@/components/common/VirtualList';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ChevronDown, GripVertical, Info, Pause, Play, Trash2, X } from 'lucide-react';
import { t } from '@/i18n';

/** Everything a row can ask the page to do. Torrent-only handlers are optional
 * so the table also works for plain HTTP queues (and older tests). */
export interface QueueRowActions {
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  /** Retry into another folder, when this one can't be saved to. */
  onRetryElsewhere?: (item: DownloadItem) => void;
  onRemove: (id: string) => void;
  onReorder?: (fromIndex: number, toIndex: number) => void;
  onUpdateFiles?: (id: string, onlyFiles: number[]) => void;
  onReannounce?: (id: string) => void;
  onRecheck?: (id: string) => void;
  onRemoveWithData?: (id: string) => void;
  onMoveTop?: (id: string) => void;
  onMoveBottom?: (id: string) => void;
  onShowInFolder?: (id: string) => void;
  onOpenDetails?: (id: string) => void;
}

export interface SelectMods { shift: boolean; meta: boolean }


interface QueueTableProps extends QueueRowActions {
  items: DownloadItem[];
  selectedIds?: Set<string>;
  onSelect?: (id: string, mods: SelectMods) => void;
  /** Quiet hours are holding new downloads until this time ("07:00"). */
  heldUntil?: string;
  /** Label id → name, so a row can show its labels without reading settings
   * (the table is also rendered on its own, in tests and the web demo). */
  labelNames?: Record<string, string>;
  /** How tightly rows are packed. Optional with a default, because the table
   * is also rendered on its own in tests and the web demo. */
  density?: ListDensity;
}

export function QueueTable({ items, selectedIds, onSelect, onReorder, heldUntil, labelNames, density = 'comfortable', ...actions }: QueueTableProps) {
  // Roving tabindex: one row is in the tab order — the first selected one,
  // else the first row — and arrow keys (global shortcuts) move from there.
  const focusIndex = Math.max(0, items.findIndex(i => selectedIds?.has(i.id)));
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const dragNodeRef = useRef<HTMLDivElement | null>(null);

  const handleDragStart = useCallback((e: React.DragEvent, index: number) => {
    setDragIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
    // Tells the window-level drop-to-add that this drag is a reorder.
    e.dataTransfer.setData(INTERNAL_DRAG_TYPE, String(index));
    if (e.currentTarget instanceof HTMLElement) {
      dragNodeRef.current = e.currentTarget as HTMLDivElement;
      e.currentTarget.style.opacity = '0.5';
    }
  }, []);

  const handleDragEnd = useCallback(() => {
    if (dragNodeRef.current) dragNodeRef.current.style.opacity = '1';
    setDragIndex(null);
    setOverIndex(null);
    dragNodeRef.current = null;
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setOverIndex(index);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent, toIndex: number) => {
    e.preventDefault();
    const fromIndex = dragIndex;
    if (fromIndex !== null && fromIndex !== toIndex && onReorder) onReorder(fromIndex, toIndex);
    setDragIndex(null);
    setOverIndex(null);
  }, [dragIndex, onReorder]);

  return (
    // Own provider so the table also works outside App's root provider
    // (tests, the web demo's isolated renders); nesting providers is fine.
    <TooltipProvider delayDuration={400}>
    {/* Windowed past 100 rows (REVIEW 2026-09-23 P-1): a queue of a few
        hundred playlist items rendered every row on every progress tick. */}
    <VirtualList
      items={items}
      getKey={item => item.id}
      estimateSize={density === 'compact' ? 62 : 74}
      gap={0}
      threshold={100}
      role="listbox"
      aria-label={t('queue.table.label')}
      aria-multiselectable={onSelect ? true : undefined}
      renderItem={(item, index) => {
        const isDropTarget = overIndex === index && dragIndex !== null && dragIndex !== index;
        const isBeingDragged = dragIndex === index;

        return (
          <div
            role="presentation"
            data-moves={item.id}
            draggable={!!onReorder}
            onDragStart={(e) => handleDragStart(e, index)}
            onDragEnd={handleDragEnd}
            onDragOver={(e) => handleDragOver(e, index)}
            onDrop={(e) => handleDrop(e, index)}
            className={cn(
              // Where it will land, on the edge it will land against.
              isDropTarget && dragIndex < index && 'shadow-[0_2px_0_hsl(var(--primary))]',
              isDropTarget && dragIndex > index && 'shadow-[0_-2px_0_hsl(var(--primary))]',
              isBeingDragged && 'opacity-50',
            )}
          >
            <QueueRow
              item={item}
              index={index}
              count={items.length}
              selected={selectedIds?.has(item.id) ?? false}
              focusable={index === focusIndex}
              heldUntil={heldUntil}
              labelNames={labelNames}
              density={density}
              onSelect={onSelect}
              onReorder={onReorder}
              {...actions}
            />
          </div>
        );
      }}
    />
    </TooltipProvider>
  );
}

const QueueRow = React.memo(function QueueRow({
  item, index, count, selected, focusable, heldUntil, labelNames, density = 'comfortable', onSelect,
  onPause, onResume, onCancel, onRetry, onRetryElsewhere, onRemove, onReorder, onUpdateFiles,
  onReannounce, onRecheck, onRemoveWithData, onMoveTop, onMoveBottom, onShowInFolder, onOpenDetails,
}: QueueRowActions & {
  item: DownloadItem; index: number; count: number;
  selected: boolean;
  focusable: boolean;
  heldUntil?: string;
  labelNames?: Record<string, string>;
  density?: ListDensity;
  onSelect?: (id: string, mods: SelectMods) => void;
}) {
  // When the keyboard moves the selection, move focus with it — but only if
  // focus is already in the list, so a background change never steals it.
  const rowRef = useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = rowRef.current;
    if (selected && el && document.activeElement !== el && document.activeElement?.closest('[role="listbox"]') === el.closest('[role="listbox"]')) {
      el.focus();
    }
  }, [selected]);
  const service = useService();
  const copyLink = useCallback(() => {
    service.copyToClipboard(item.metadata.source.url)
      .then(() => toast.success(item.kind === 'torrent' ? t('queue.table.magnetCopied') : t('queue.table.linkCopied')))
      .catch(() => toast.error(t('queue.table.copyFailed')));
  }, [service, item.metadata.source.url, item.kind]);

  const { status, progress } = item;
  const isActive = status === 'downloading';
  const isPaused = status === 'paused';
  // Added with "Start immediately" off: waits for Start.
  const isHeld = status === 'ready';
  const isSeeding = status === 'seeding';
  const isFailed = status === 'failed';
  const isQueued = status === 'queued';
  // Here for a second more, before it's in the Library.
  const isDone = status === 'completed';
  const isTorrent = item.kind === 'torrent';
  const isConvert = item.kind === 'convert';
  const isLive = isActive || isSeeding;
  // Under way or part of the way there, rather than waiting or over.
  const isPartial = isActive || isPaused;
  // Showing live numbers, rather than waiting, converting or finishing up.
  const isTransferring = isActive && !isConvert && !item.retryAt && item.stage !== 'processing';
  // Nobody to download from, so there are no figures: the row says why instead.
  const isAlone = isTorrent && isTransferring && !item.peers && !item.speed && !item.uploadSpeed;
  const ended = useEnded(status);
  const [showFiles, setShowFiles] = useState(false);
  const files = item.files ?? [];
  const hasFiles = isTorrent && files.length > 1 && (isLive || isPaused);
  const format = item.settings.format;

  // Quality and what comes with it: a torrent and a conversion have none.
  const what = [
    item.settings.audioOnly ? t('add.batch.audioOnly') : format && `${format.resolution} ${format.container.toUpperCase()}`,
    item.settings.downloadSubtitles && t('queue.table.subs'),
  ].filter(Boolean).join(t('common.separator'));
  const upload = <span title={t('queue.table.uploadSpeed')} className="min-w-19">{t('queue.table.up', { speed: formatSpeed(item.uploadSpeed ?? 0) })}</span>;
  const ratio = <span title={t('queue.table.shareRatio')}>{t('queue.table.ratio', { ratio: (item.ratio ?? 0).toFixed(2) })}</span>;
  const facts = isActive && item.retryAt ? <span title={item.retryReason}>{item.retryReason?.split(' — ')[0]}</span>
    : isActive && item.stage === 'processing' && !isConvert ? <span>{t('queue.table.processing')}</span>
    : isConvert ? (
      <>
        {isActive && progress > 0 && <span className="min-w-10 text-foreground">{percent(progress)}</span>}
        <span>{presetName(item.settings.convertPreset ?? 'mp4-h264')}</span>
        {isActive && item.eta > 0 && <span>{t('queue.table.timeLeft', { time: formatEta(item.eta) })}</span>}
      </>
    ) : isSeeding ? (
      <>
        {upload}
        <span>{t('queue.session.peers', { count: item.peers ?? 0 })}</span>
        {ratio}
        {item.uploadedBytes !== undefined && <span>{t('queue.table.uploaded', { size: formatBytes(item.uploadedBytes) })}</span>}
        {item.totalBytes > 0 && <span>{formatBytes(item.totalBytes)}</span>}
      </>
    ) : (
      // Fixed columns first, each as wide as its longest figure, so they line
      // up from row to row and don't shuffle along as they change; what differs
      // between rows comes after. 100% is for when it's there.
      <>
        {(isPartial || isDone) && <span className="min-w-10 text-foreground">{isDone ? percent(100) : `${Math.min(99.9, progress).toFixed(1)}%`}</span>}
        {isPartial || isDone ? (
          <span className="min-w-34">
            {isDone ? formatBytes(item.totalBytes)
              : item.totalBytes > 0
              ? t('queue.table.progressBytes', { done: formatBytes(item.downloadedBytes), total: formatBytes(item.totalBytes) })
              : isTorrent ? t('queue.table.sizePending') : formatBytes(item.downloadedBytes)}
          </span>
        ) : item.totalBytes > 0 && <span>{formatBytes(item.totalBytes)}</span>}
        {!isAlone && (isTransferring || isDone) && (
          <>
            <span className="min-w-16.5 text-foreground">{isTransferring && formatSpeed(item.speed)}</span>
            <span className="min-w-18.5 text-foreground">{isTransferring && item.eta > 0 && t('queue.table.timeLeft', { time: formatEta(item.eta) })}</span>
            {isTorrent && isTransferring && upload}
          </>
        )}
        {what && <span>{what}</span>}
        {isTorrent && isTransferring && <SwarmHealth item={item} />}
        {isTorrent && isTransferring && (item.ratio ?? 0) > 0 && ratio}
      </>
    );
  // Where it's filed.
  const tags = [item.settings.categoryName, ...(item.settings.labelIds ?? []).map(id => labelNames?.[id])].filter(Boolean).join(t('common.separator'));

  const handleClick = (e: React.MouseEvent) => {
    // Clicks on controls inside the row shouldn't change the selection.
    if ((e.target as HTMLElement).closest('button, input, a, [role="button"]')) return;
    onSelect?.(item.id, { shift: e.shiftKey, meta: e.metaKey || e.ctrlKey });
  };

  const menu: MenuEntry[] = [
    onOpenDetails && { label: t('queue.actions.details'), run: () => onOpenDetails(item.id) },
    // A conversion can't pick up where it left off, only stop.
    isLive && !isConvert && { label: t('queue.pause'), run: () => onPause(item.id) },
    isPaused && { label: t('queue.resume'), run: () => onResume(item.id) },
    isHeld && { label: t('queue.actions.start'), run: () => onResume(item.id) },
    isFailed && { label: t('common.retry'), run: () => onRetry(item.id) },
    isTorrent && isLive && onReannounce && { label: t('queue.updateTracker'), run: () => onReannounce(item.id) },
    isTorrent && (isLive || isPaused) && onRecheck && { label: t('queue.actions.recheck'), run: () => onRecheck(item.id) },
    null,
    !isDone && onMoveTop && { label: t('queue.actions.moveTop'), run: () => onMoveTop(item.id), disabled: index === 0 },
    !isDone && onMoveBottom && { label: t('queue.actions.moveBottom'), run: () => onMoveBottom(item.id), disabled: index === count - 1 },
    null,
    !isConvert && { label: isTorrent ? t('queue.actions.copyMagnet') : t('queue.actions.copySource'), run: copyLink },
    onShowInFolder && { label: t('queue.actions.showInFolder'), run: () => onShowInFolder(item.id) },
    null,
    (isActive || isPaused || isSeeding || isQueued || isHeld) && { label: isSeeding ? t('queue.actions.stopSeeding') : t('common.cancel'), run: () => onCancel(item.id) },
    isFailed && { label: t('queue.remove'), run: () => onRemove(item.id) },
    isTorrent && !isDone && !item.ownFiles && onRemoveWithData && { label: t('queue.actions.removeDelete'), run: () => onRemoveWithData(item.id), danger: true },
  ];

  return (
    <RightClickMenu actions={menu}>
      <div
        ref={rowRef}
        role="option"
        aria-selected={selected}
        aria-label={t('queue.table.rowLabel', { title: item.metadata.title, status: t(`common.status.${status}`) })}
        tabIndex={focusable ? 0 : -1}
        data-selected={selected || undefined}
        onClick={handleClick}
        onDoubleClick={() => onOpenDetails?.(item.id)}
        className={cn('group/row relative -mx-2.5 rounded-md px-2.5', selected ? 'bg-selected' : 'hover:bg-secondary/50')}
      >
        {/* Also a keyboard control: focus it and use the arrow keys. */}
        {onReorder && count > 1 && (
          <div
            role="button"
            tabIndex={0}
            data-reorder-handle
            className="absolute inset-y-0 -left-4 flex w-4 cursor-grab items-center text-muted-foreground/80 hover:text-foreground focus:text-foreground active:cursor-grabbing"
            title={t('queue.table.dragTitle')}
            aria-label={t('queue.table.reorder', { title: item.metadata.title, position: index + 1, count })}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
              // The handle owns the arrows: without this the Transfers
              // shortcuts also moved the selection on the same keypress.
              e.preventDefault();
              e.stopPropagation();
              if (e.key === 'ArrowUp' && index > 0) onReorder(index, index - 1);
              else if (e.key === 'ArrowDown' && index < count - 1) onReorder(index, index + 1);
            }}
          >
            <GripVertical className="size-4" strokeWidth={1.5} />
          </div>
        )}
        <ListRow
          density={density}
          picture={<Cover item={item} size={density} />}
          title={item.metadata.title}
          state={
            <>
              {tags && <span title={t('queue.table.filed', { tags })} className="mr-3 font-normal text-muted-foreground">{tags}</span>}
              <RowState item={item} heldUntil={heldUntil} />
            </>
          }
          bar={(isPartial || isDone) && (
            <>
              <Bar progress={progress} moving={isDone || (isActive && !item.retryAt)} busy={isActive && item.stage === 'processing' && progress <= 0} ended={ended} />
              {isPartial && density !== 'compact' && !!item.pieces?.length && <PiecesBar pieces={item.pieces} height="h-[3px]" className="opacity-80" />}
            </>
          )}
          facts={
            <div className="flex items-center gap-4">
              {/* One line: changing numbers mustn't make the row jump, so
                  what doesn't fit is left to Details. */}
              <div className="flex h-4 min-w-0 flex-1 flex-wrap gap-x-3.5 overflow-hidden whitespace-nowrap">{facts}</div>
              {hasFiles && (
                <Button size="sm" className="-my-1 h-5 px-1.5" aria-expanded={showFiles} onClick={() => setShowFiles(v => !v)}>
                  {t('queue.table.files', { count: files.length })}
                  <ChevronDown className={cn('transition-transform', showFiles && 'rotate-180')} aria-hidden="true" />
                </Button>
              )}
            </div>
          }
          actions={
            // Kept in place, unseen, while it's Done: nothing jumps along.
            <Controls className={cn(isDone && 'invisible')}>
              {onOpenDetails && <IconButton icon={Info} label={t('queue.actions.details')} onClick={() => onOpenDetails(item.id)} />}
              {(isLive || isDone) && !isConvert && <IconButton icon={Pause} label={t('queue.pause')} onClick={() => onPause(item.id)} />}
              {isPaused && <IconButton icon={Play} label={t('queue.resume')} onClick={() => onResume(item.id)} />}
              {isHeld && <IconButton icon={Play} label={t('queue.actions.start')} onClick={() => onResume(item.id)} />}
              {isFailed
                ? <IconButton icon={Trash2} label={t('queue.remove')} onClick={() => onRemove(item.id)} />
                : <IconButton icon={X} label={isSeeding ? t('queue.actions.stopSeeding') : t('common.cancel')} onClick={() => onCancel(item.id)} />}
              <MoreMenu actions={menu} label={t('common.moreActionsFor', { title: item.metadata.title })} />
            </Controls>
          }
        >
          {isFailed && item.error ? (
            <FailureNote error={item.error} url={item.metadata.source.url} onRetry={() => onRetry(item.id)} onChooseFolder={onRetryElsewhere && (() => onRetryElsewhere(item))} />
          ) : hasFiles && showFiles && (
            <RowFiles item={item} onUpdateFiles={!item.ownFiles && isPartial ? onUpdateFiles : undefined} />
          )}
        </ListRow>
      </div>
    </RightClickMenu>
  );
});

const percent = (n: number) => `${Math.floor(n)}%`;

/** How it's doing, in a word or two: green while it's getting on with it,
 * amber or red when it needs you. */
function RowState({ item, heldUntil }: { item: DownloadItem; heldUntil?: string }) {
  const { status } = item;
  if (status === 'failed') return <span className="text-destructive">{t('common.status.failed')}</span>;
  if (status === 'queued' && heldUntil) return <span className="text-warning">{t('queue.table.held', { time: heldUntil })}</span>;
  if (status === 'downloading' && item.retryAt) return <RetryCountdown at={item.retryAt} reason={item.retryReason} />;
  const now = (text: string) => <span className="text-primary">{text}</span>;
  if (status === 'completed') return now(t('common.done'));
  if (status === 'seeding') return now(t('common.status.seeding'));
  if (status === 'downloading') return now(t(item.kind === 'convert' ? 'common.status.converting' : item.stage === 'processing' ? 'queue.table.finishing' : 'common.status.downloading'));
  return <span className="text-muted-foreground">{status === 'queued' ? t('queue.table.waiting') : t(`common.status.${status}`)}</span>;
}

/** A torrent's files at a glance; the details panel has the whole tree. Which
 * ones download can be changed on the way (uTorrent-style skip). */
function RowFiles({ item, onUpdateFiles }: { item: DownloadItem; onUpdateFiles?: (id: string, onlyFiles: number[]) => void }) {
  const files = item.files ?? [];
  // None picked means all of them.
  const chosen = item.settings.selectedFiles ?? files.map((_, i) => i);
  const toggle = (i: number) => {
    const next = chosen.includes(i) ? chosen.filter(x => x !== i) : [...chosen, i].sort((a, b) => a - b);
    if (next.length === 0) { toast.error(t('queue.table.keepOne')); return; }
    onUpdateFiles?.(item.id, next);
  };
  return (
    <ul className="space-y-1 text-xs text-muted-foreground tabular-nums">
      {files.map((f, i) => {
        const on = chosen.includes(i);
        const name = f.name.split('/').pop();
        return (
          <li key={i} className="flex items-center gap-2">
            {onUpdateFiles && (
              <input
                type="checkbox"
                checked={on}
                aria-label={t('queue.table.downloadFile', { name })}
                className="size-3 shrink-0 cursor-pointer accent-primary"
                onChange={() => toggle(i)}
              />
            )}
            <span className={cn('min-w-0 flex-1 truncate', !on && 'line-through opacity-60')} title={f.name}>{name}</span>
            <span>{formatBytes(f.size)}</span>
            <span className="w-9 text-right">{on ? percent(f.progress) : '—'}</span>
          </li>
        );
      })}
    </ul>
  );
}

/// "Retrying in m:ss", counting down, while the queue waits to retry a failure
/// by itself (a rate limit waits minutes).
function RetryCountdown({ at, reason }: { at: string; reason?: string }) {
  const [now, setNow] = useState(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const secs = Math.max(0, Math.round((Date.parse(at) - now) / 1000));
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  return (
    <span className="text-warning" title={reason}>
      {secs > 0 ? t('queue.table.retryIn', { clock }) : t('queue.table.retrying')}
    </span>
  );
}

/// Who there is to download from. Nobody connected reads very differently
/// depending on whether the swarm has peers we just can't reach yet, and how
/// long it's been that way.
function SwarmHealth({ item }: { item: DownloadItem }) {
  const peers = item.peers ?? 0;
  const seen = item.peersSeen ?? 0;
  const connecting = item.peersConnecting ?? 0;
  const peerless = item.peerlessSecs ?? 0;
  const since = peerless >= 60 ? ` · ${formatEta(peerless)}` : '';
  if (peers > 0) {
    return <span title={seen > peers ? t('queue.swarm.discovered', { count: seen }) : undefined}>{t('queue.session.peers', { count: peers })}</span>;
  }
  if (connecting > 0) {
    return <span>{t('queue.swarm.connecting', { count: connecting })}</span>;
  }
  if (seen > 0) {
    return <span className="text-warning" title={t('queue.swarm.unreachableTitle')}>{t('queue.swarm.unreachable', { count: seen })}{since}</span>;
  }
  return (
    <span title={t('queue.swarm.searchingTitle')}>
      {t('queue.swarm.searching')}{since || '…'}
    </span>
  );
}
