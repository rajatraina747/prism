import React, { useState, useRef, useCallback } from 'react';
import type { DownloadItem, ListDensity } from '@/types/models';
import { StatusBadge, ProgressBar, Thumb } from '@/components/common';
import { PiecesBar } from '@/components/queue/PiecesBar';
import { formatBytes, formatSpeed, formatEta } from '@/services';
import { presetName } from '@/stores/convert';
import { FailureNote } from '@/components/common/FailureNote';
import { INTERNAL_DRAG_TYPE } from '@/hooks/use-drop-to-add';
import { useService } from '@/services/ServiceProvider';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { VirtualList } from '@/components/common/VirtualList';
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from '@/components/ui/tooltip';
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { FileOutput,
  Pause, Play, X, RotateCcw, Trash2, GripVertical, ArrowDownToLine, Link, Magnet, RefreshCw,
  ShieldCheck, ArrowUpToLine, ArrowDownToLine as ToBottom, FolderOpen, Info, Trash,
} from 'lucide-react';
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
      estimateSize={72}
      gap={6}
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
            draggable={!!onReorder}
            onDragStart={(e) => handleDragStart(e, index)}
            onDragEnd={handleDragEnd}
            onDragOver={(e) => handleDragOver(e, index)}
            onDrop={(e) => handleDrop(e, index)}
            className={cn(
              'transition-all duration-200',
              isDropTarget && dragIndex !== null && dragIndex < index && 'translate-y-1 border-b-2 border-b-primary/40',
              isDropTarget && dragIndex !== null && dragIndex > index && '-translate-y-1 border-t-2 border-t-primary/40',
              isBeingDragged && 'opacity-50 scale-[0.98]',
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

  const isActive = item.status === 'downloading';
  const isPaused = item.status === 'paused';
  // Added with "Start immediately" off: waits for Start.
  const isHeld = item.status === 'ready';
  const isSeeding = item.status === 'seeding';
  const isFailed = item.status === 'failed';
  const isQueued = item.status === 'queued';
  const isTerminal = item.status === 'completed' || item.status === 'canceled';
  const isTorrent = item.kind === 'torrent';
  const isConvert = item.kind === 'convert';
  const isLive = isActive || isSeeding;
  const [showFiles, setShowFiles] = useState(false);
  const files = item.files ?? [];
  const sizeKnown = item.totalBytes > 0;
  // Showing live numbers, rather than waiting, converting or finishing up.
  const isTransferring = isActive && !isConvert && !item.retryAt && item.stage !== 'processing';
  const what = !isConvert && (
    <>
      {item.settings.audioOnly ? (
        <span className="text-primary/80 whitespace-nowrap">{t('add.batch.audioOnly')}</span>
      ) : item.settings.format ? (
        <span className="whitespace-nowrap">{item.settings.format.resolution} · {item.settings.format.container.toUpperCase()}</span>
      ) : null}
      {item.settings.downloadSubtitles && <span>{t('queue.table.subs')}</span>}
    </>
  );

  const handleClick = (e: React.MouseEvent) => {
    // Clicks on controls inside the row shouldn't change the selection.
    if ((e.target as HTMLElement).closest('button, input, a, [role="button"]')) return;
    onSelect?.(item.id, { shift: e.shiftKey, meta: e.metaKey || e.ctrlKey });
  };

  const row = (
    <div
      ref={rowRef}
      role="option"
      aria-selected={selected}
      aria-label={t('queue.table.rowLabel', { title: item.metadata.title, status: t(`common.status.${item.status}`) })}
      tabIndex={focusable ? 0 : -1}
      data-selected={selected || undefined}
      onClick={handleClick}
      onDoubleClick={() => onOpenDetails?.(item.id)}
      className={cn(
        'surface-row rounded-xl animate-fade-in cursor-default transition-shadow',
        density === 'compact' ? 'p-2' : 'p-3.5',
        selected && 'ring-1 ring-primary/60 bg-primary/5',
      )}
      style={{ animationDelay: `${Math.min(index, 10) * 40}ms` }}
    >
      <div className="flex items-start gap-3">
        {/* Drag Handle — also a keyboard control: focus it and use arrow keys */}
        {onReorder && (
          <div
            role="button"
            tabIndex={0}
            data-reorder-handle
            className="flex items-center justify-center w-5 h-12 shrink-0 cursor-grab active:cursor-grabbing text-muted-foreground hover:text-muted-foreground focus:text-muted-foreground transition-colors"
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
            <GripVertical className="w-4 h-4" strokeWidth={1.5} />
          </div>
        )}

        {/* Thumbnail — Thumb falls back to a neutral tile (torrents have none) */}
        <Thumb
          src={item.metadata.thumbnail}
          className="w-20 h-12"
          fallbackIcon={isTorrent
            ? <Magnet className="w-4 h-4 text-muted-foreground" />
            : <ArrowDownToLine className="w-4 h-4 text-muted-foreground" />}
        />

        {/* Info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <KindBadge kind={isConvert ? 'convert' : isTorrent ? 'torrent' : 'direct'} />
            <h4 className="text-xs font-medium text-foreground truncate">{item.metadata.title}</h4>
            {item.settings.categoryName && (
              <span
                title={t('queue.table.category', { name: item.settings.categoryName })}
                className="shrink-0 px-1.5 py-0.5 rounded-md bg-secondary/70 text-xs font-medium text-muted-foreground max-w-24 truncate"
              >
                {item.settings.categoryName}
              </span>
            )}
            {item.settings.labelIds?.map(id => labelNames?.[id]).filter(Boolean).map(name => (
              <span
                key={name}
                title={t('queue.table.labelName', { name })}
                className="shrink-0 px-1.5 py-0.5 rounded-md bg-primary/10 text-xs font-medium text-primary/90 max-w-24 truncate"
              >
                {name}
              </span>
            ))}
            <StatusBadge status={item.status} converting={isConvert} />
          </div>

          {/* Progress bar for active/paused/seeding, with the pieces map beneath for torrents */}
          {(isActive || isPaused || isSeeding) && (
            <div className="mb-1.5 space-y-0.5">
              <ProgressBar value={item.progress} />
              {isTorrent && item.pieces && item.pieces.length > 0 && !isSeeding && (
                <PiecesBar pieces={item.pieces} height="h-[3px]" className="opacity-80" />
              )}
            </div>
          )}

          {/* Stats row */}
          {/* While transferring it stays one line: changing numbers mustn't make
              the row jump, so whatever doesn't fit (the last stats) is hidden.
              They're all in the details panel. */}
          <div className={cn(
            'flex items-center gap-4 text-xs text-muted-foreground tabular-nums flex-wrap',
            isTransferring && 'h-4 content-start overflow-hidden',
          )}>
            {!isTransferring && what}
            {isActive && item.retryAt ? (
              <RetryCountdown at={item.retryAt} reason={item.retryReason} />
            ) : isConvert && (isActive || isQueued) ? (
              <ConvertStatus item={item} active={isActive} />
            ) : isActive && item.stage === 'processing' ? (
              <span className="text-primary/80">{t('queue.table.processing')}</span>
            ) : isActive && (
              <>
                {/* Fixed columns, so they line up from row to row; what differs
                    between rows comes after. */}
                <span className="min-w-11">{item.progress.toFixed(1)}%</span>
                <span className="min-w-34 whitespace-nowrap">
                  {sizeKnown
                    ? t('queue.table.progressBytes', { done: formatBytes(item.downloadedBytes), total: formatBytes(item.totalBytes) })
                    : isTorrent ? t('queue.table.sizePending') : formatBytes(item.downloadedBytes)}
                </span>
                <span className="min-w-18 whitespace-nowrap">{formatSpeed(item.speed)}</span>
                <span className="min-w-20 whitespace-nowrap">{t('queue.table.eta', { eta: formatEta(item.eta) })}</span>
                {isTorrent && <span title={t('queue.table.uploadSpeed')} className="min-w-20 whitespace-nowrap">{t('queue.table.up', { speed: formatSpeed(item.uploadSpeed ?? 0) })}</span>}
                {what}
                {isTorrent && <SwarmHealth item={item} />}
                {isTorrent && (item.ratio ?? 0) > 0 && <span title={t('queue.table.shareRatio')}>{t('queue.table.ratio', { ratio: (item.ratio ?? 0).toFixed(2) })}</span>}
              </>
            )}
            {isSeeding && (
              <>
                <span className="text-success">{t('common.status.seeding')}</span>
                <span>↑ {formatSpeed(item.uploadSpeed ?? 0)}</span>
                <span>{t('queue.session.peers', { count: item.peers ?? 0 })}</span>
                <span>{t('queue.table.ratio', { ratio: (item.ratio ?? 0).toFixed(2) })}</span>
                {item.uploadedBytes !== undefined && <span>{t('queue.table.uploaded', { size: formatBytes(item.uploadedBytes) })}</span>}
              </>
            )}
            {isPaused && (
              <span>
                {sizeKnown
                  ? t('queue.table.pausedProgress', { done: formatBytes(item.downloadedBytes), total: formatBytes(item.totalBytes), percent: item.progress.toFixed(1) })
                  : t('queue.table.pausedPending', { done: formatBytes(item.downloadedBytes) })}
              </span>
            )}
            {isQueued && (heldUntil
              ? <span className="text-warning">{t('queue.table.held', { time: heldUntil })}</span>
              : <span>{t('queue.table.waiting')}</span>)}
          </div>

          {isFailed && item.error && (
            <FailureNote error={item.error} url={item.metadata.source.url} onRetry={() => onRetry(item.id)} onChooseFolder={onRetryElsewhere && (() => onRetryElsewhere(item))} />
          )}

          {/* Multi-file torrent breakdown (quick glance; the detail panel has the full tree) */}
          {isTorrent && files.length > 1 && (isActive || isSeeding || isPaused) && (
            <div className="mt-1.5">
              <button
                onClick={() => setShowFiles(v => !v)}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                {showFiles ? '▾' : '▸'} {t('queue.table.files', { count: files.length })}
              </button>
              {showFiles && (
                <div className="mt-1 space-y-0.5">
                  {files.map((f, i) => {
                    // Selection is editable mid-download (uTorrent-style skip):
                    // absent selectedFiles means "all files".
                    const fileSelected = item.settings.selectedFiles?.includes(i) ?? true;
                    const canEdit = !!onUpdateFiles && !item.ownFiles && (isActive || isPaused);
                    return (
                      <div key={i} className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                        {canEdit && (
                          <input
                            type="checkbox"
                            checked={fileSelected}
                            aria-label={t('queue.table.downloadFile', { name: f.name.split('/').pop() })}
                            className="w-3 h-3 accent-primary shrink-0 cursor-pointer"
                            onChange={() => {
                              const current = item.settings.selectedFiles ?? files.map((_, idx) => idx);
                              const next = fileSelected
                                ? current.filter(x => x !== i)
                                : [...current, i].sort((a, b) => a - b);
                              if (next.length === 0) {
                                toast.error(t('queue.table.keepOne'));
                                return;
                              }
                              onUpdateFiles(item.id, next);
                            }}
                          />
                        )}
                        <span className={cn('truncate flex-1', !fileSelected && 'line-through opacity-50')} title={f.name}>
                          {f.name.split('/').pop()}
                        </span>
                        <span>{formatBytes(f.size)}</span>
                        <span className="w-9 text-right">{fileSelected ? `${f.progress.toFixed(0)}%` : '—'}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1 shrink-0">
          {onOpenDetails && (
            <ActionButton icon={Info} onClick={() => onOpenDetails(item.id)} tooltip={t('queue.actions.details')} />
          )}
          {!isConvert && (
            <ActionButton
              icon={Link}
              onClick={copyLink}
              tooltip={isTorrent ? t('queue.actions.copyMagnet') : t('queue.actions.copySource')}
            />
          )}
          {isTorrent && isLive && onReannounce && (
            <ActionButton icon={RefreshCw} onClick={() => onReannounce(item.id)} tooltip={t('queue.updateTracker')} />
          )}
          {/* A conversion can't pick up where it left off, only stop. */}
          {isLive && !isConvert && (
            <ActionButton icon={Pause} onClick={() => onPause(item.id)} tooltip={t('queue.pause')} />
          )}
          {isPaused && (
            <ActionButton icon={Play} onClick={() => onResume(item.id)} tooltip={t('queue.resume')} />
          )}
          {isHeld && (
            <ActionButton icon={Play} onClick={() => onResume(item.id)} tooltip={t('queue.actions.start')} />
          )}
          {(isActive || isPaused || isSeeding || isQueued || isHeld) && (
            <ActionButton icon={X} onClick={() => onCancel(item.id)} tooltip={isSeeding ? t('queue.actions.stopSeeding') : t('common.cancel')} />
          )}
          {(isTerminal || isFailed) && (
            <ActionButton icon={Trash2} onClick={() => onRemove(item.id)} tooltip={t('queue.remove')} />
          )}
        </div>
      </div>
    </div>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        {onOpenDetails && <ContextMenuItem onSelect={() => onOpenDetails(item.id)}><Info className="w-3.5 h-3.5 mr-2" />{t('queue.actions.details')}</ContextMenuItem>}
        {isLive && !isConvert && <ContextMenuItem onSelect={() => onPause(item.id)}><Pause className="w-3.5 h-3.5 mr-2" />{t('queue.pause')}</ContextMenuItem>}
        {isPaused && <ContextMenuItem onSelect={() => onResume(item.id)}><Play className="w-3.5 h-3.5 mr-2" />{t('queue.resume')}</ContextMenuItem>}
        {isHeld && <ContextMenuItem onSelect={() => onResume(item.id)}><Play className="w-3.5 h-3.5 mr-2" />{t('queue.actions.start')}</ContextMenuItem>}
        {isFailed && <ContextMenuItem onSelect={() => onRetry(item.id)}><RotateCcw className="w-3.5 h-3.5 mr-2" />{t('common.retry')}</ContextMenuItem>}
        {isTorrent && isLive && onReannounce && (
          <ContextMenuItem onSelect={() => onReannounce(item.id)}><RefreshCw className="w-3.5 h-3.5 mr-2" />{t('queue.updateTracker')}</ContextMenuItem>
        )}
        {isTorrent && (isLive || isPaused) && onRecheck && (
          <ContextMenuItem onSelect={() => onRecheck(item.id)}><ShieldCheck className="w-3.5 h-3.5 mr-2" />{t('queue.actions.recheck')}</ContextMenuItem>
        )}
        {(onMoveTop || onMoveBottom) && <ContextMenuSeparator />}
        {onMoveTop && <ContextMenuItem disabled={index === 0} onSelect={() => onMoveTop(item.id)}><ArrowUpToLine className="w-3.5 h-3.5 mr-2" />{t('queue.actions.moveTop')}</ContextMenuItem>}
        {onMoveBottom && <ContextMenuItem disabled={index === count - 1} onSelect={() => onMoveBottom(item.id)}><ToBottom className="w-3.5 h-3.5 mr-2" />{t('queue.actions.moveBottom')}</ContextMenuItem>}
        <ContextMenuSeparator />
        {!isConvert && <ContextMenuItem onSelect={copyLink}><Link className="w-3.5 h-3.5 mr-2" />{isTorrent ? t('queue.actions.copyMagnet') : t('queue.actions.copySource')}</ContextMenuItem>}
        {onShowInFolder && <ContextMenuItem onSelect={() => onShowInFolder(item.id)}><FolderOpen className="w-3.5 h-3.5 mr-2" />{t('queue.actions.showInFolder')}</ContextMenuItem>}
        <ContextMenuSeparator />
        {(isActive || isPaused || isSeeding || isQueued) && (
          <ContextMenuItem onSelect={() => onCancel(item.id)}><X className="w-3.5 h-3.5 mr-2" />{isSeeding ? t('queue.actions.stopSeeding') : t('common.cancel')}</ContextMenuItem>
        )}
        {(isTerminal || isFailed) && (
          <ContextMenuItem onSelect={() => onRemove(item.id)}><Trash2 className="w-3.5 h-3.5 mr-2" />{t('queue.remove')}</ContextMenuItem>
        )}
        {isTorrent && !item.ownFiles && onRemoveWithData && (
          <ContextMenuItem className="text-destructive focus:text-destructive" onSelect={() => onRemoveWithData(item.id)}>
            <Trash className="w-3.5 h-3.5 mr-2" />{t('queue.actions.removeDelete')}
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
});

/** What a conversion is making, and how far along it is. The percentage is
 * left out when the file's length isn't known. */
function ConvertStatus({ item, active }: { item: DownloadItem; active: boolean }) {
  const format = presetName(item.settings.convertPreset ?? 'mp4-h264');
  if (!active) return <span>{format}</span>;
  return (
    <>
      <span className="text-primary/80">
        {item.progress > 0
          ? t('convert.progress', { format, percent: Math.floor(item.progress) })
          : t('convert.working', { format })}
      </span>
      {item.eta > 0 && <span>{t('convert.timeLeft', { time: formatEta(item.eta) })}</span>}
    </>
  );
}

function KindBadge({ kind }: { kind: 'torrent' | 'convert' | 'direct' }) {
  const Icon = kind === 'torrent' ? Magnet : kind === 'convert' ? FileOutput : Link;
  const label = kind === 'torrent' ? t('queue.table.bittorrent') : kind === 'convert' ? t('convert.badge') : t('queue.table.direct');
  return (
    <span
      className="inline-flex items-center justify-center w-4 h-4 rounded bg-secondary/70 text-muted-foreground shrink-0"
      title={label}
      aria-label={label}
    >
      <Icon className="w-2.5 h-2.5" strokeWidth={2} />
    </span>
  );
}

/// "Retrying in m:ss — why", counting down, while the queue waits to retry a
/// failure by itself (a rate limit waits minutes). Replaces the last speed and
/// ETA, which read as a stalled download.
function RetryCountdown({ at, reason }: { at: string; reason?: string }) {
  const [now, setNow] = useState(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const secs = Math.max(0, Math.round((Date.parse(at) - now) / 1000));
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  // The reason without its advice ("… — wait a few minutes, then retry"),
  // which the countdown already is; the whole text stays in the tooltip.
  const short = reason?.split(' — ')[0];
  return (
    <span className="text-warning" title={reason}>
      {secs > 0 ? t('queue.table.retryIn', { clock }) : t('queue.table.retrying')}{short ? ` — ${short}` : ''}
    </span>
  );
}

/// Peer count with swarm-health context. 0 connected reads very differently
/// depending on whether the swarm has peers we just can't reach yet, and how
/// long it's been that way.
export function SwarmHealth({ item }: { item: DownloadItem }) {
  const peers = item.peers ?? 0;
  const seen = item.peersSeen ?? 0;
  const connecting = item.peersConnecting ?? 0;
  const peerless = item.peerlessSecs ?? 0;
  const since = peerless >= 60 ? ` · ${formatEta(peerless)}` : '';
  if (peers > 0) {
    return <span title={t('queue.swarm.discovered', { count: seen })}>{t('queue.session.peers', { count: peers })}{seen > peers ? t('queue.swarm.seen', { count: seen }) : ''}</span>;
  }
  if (connecting > 0) {
    return <span className="text-primary/80">{t('queue.swarm.connecting', { count: connecting })}</span>;
  }
  if (seen > 0) {
    return <span className="text-warning" title={t('queue.swarm.unreachableTitle')}>{t('queue.swarm.unreachable', { count: seen })}{since}</span>;
  }
  return (
    <span className="text-muted-foreground" title={t('queue.swarm.searchingTitle')}>
      {t('queue.swarm.searching')}{since || '…'}
    </span>
  );
}

function ActionButton({ icon: Icon, onClick, tooltip }: { icon: React.ElementType; onClick: () => void; tooltip: string }) {
  return (
    <Tooltip delayDuration={400}>
      <TooltipTrigger asChild>
        <button
          onClick={onClick}
          aria-label={tooltip}
          className="p-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors active:scale-[0.95]"
        >
          <Icon className="w-3.5 h-3.5" strokeWidth={1.8} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">{tooltip}</TooltipContent>
    </Tooltip>
  );
}
