import React from 'react';
import { useNavigate } from 'react-router-dom';
import type {
  DownloadItem, DownloadCategory, TorrentDetails, TorrentPeer, PostCompletionAction,
} from '@/types/models';
import { useService } from '@/services/ServiceProvider';
import { useSettings } from '@/stores/AppProvider';
import { normalizeSha256 } from '@/stores/checksum';
import { presetName } from '@/stores/convert';
import { torrentFilePath } from '@/stores/torrent-item';
import { formatBytes, formatSpeed, formatEta } from '@/services/utils';
import { PiecesBar } from '@/components/queue/PiecesBar';
import { ProgressBar, CommitInput } from '@/components/common';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { X, RefreshCw, FolderOpen, Play, MonitorPlay, Folder, ChevronRight } from 'lucide-react';
import { DisabledReason } from '@/components/common/DisabledReason';
import { shortPeerAddress } from './peer-address';
import { t, locale } from '@/i18n';
import { formatDateTime, toLocalDateTimeInput } from '@/lib/datetime';

export interface DetailPanelProps {
  item: DownloadItem | null;
  height: number;
  onHeightChange: (h: number) => void;
  onClose: () => void;
  onUpdateFiles?: (id: string, onlyFiles: number[]) => void;
  onReannounce?: (id: string) => void;
  onSetCategory?: (id: string, category: DownloadCategory | null) => void;
  onSetLabels?: (id: string, labelIds: string[]) => void;
  onSetChecksum?: (id: string, sha256: string | null) => void;
  onSetWhenComplete?: (id: string, action: PostCompletionAction | null) => void;
  onSetStartAt?: (id: string, startAt: string | null) => void;
  onSetClip?: (id: string, clipStart: string | null, clipEnd: string | null, splitChapters: boolean) => void;
  onSetSpeedLimit?: (id: string, bytesPerSec: number | null) => void;
  playerAvailable?: boolean;
}

const MIN_H = 160;
const MIB = 1024 * 1024;
const MAX_H = 600;
type Tab = 'general' | 'files' | 'peers' | 'trackers' | 'speed';

/**
 * qBittorrent-style detail panel under the transfers list. Tabs poll only
 * while visible (peers every 2 s, details once per item), and the speed
 * graph keeps its own 60-sample ring buffer per item.
 */
export function DetailPanel({ item, height, onHeightChange, onClose, onUpdateFiles, onReannounce, onSetCategory, onSetLabels, onSetChecksum, onSetWhenComplete, onSetStartAt, onSetClip, onSetSpeedLimit, playerAvailable }: DetailPanelProps) {
  const [tab, setTab] = React.useState<Tab>('general');
  const isTorrent = item?.kind === 'torrent';
  const isConvert = item?.kind === 'convert';
  React.useEffect(() => {
    if (!isTorrent && (tab === 'files' || tab === 'peers' || tab === 'trackers')) setTab('general');
    if (isConvert && tab === 'speed') setTab('general');
  }, [isTorrent, isConvert, tab]);

  // Drag-to-resize from the top edge. The height is local while dragging
  // and saved once, on release: saving it per mouse move re-rendered every
  // settings consumer in the app and queued a settings.json write each time
  // (REVIEW 2026-09-28).
  const [liveHeight, setLiveHeight] = React.useState<number | null>(null);
  const shown = liveHeight ?? height;
  const clampH = (h: number) => Math.min(MAX_H, Math.max(MIN_H, h));
  const dragging = React.useRef<{ startY: number; startH: number; last: number } | null>(null);
  const onHandleDown = (e: React.MouseEvent) => {
    dragging.current = { startY: e.clientY, startH: height, last: height };
    const move = (ev: MouseEvent) => {
      if (!dragging.current) return;
      const next = clampH(dragging.current.startH + (dragging.current.startY - ev.clientY));
      dragging.current.last = next;
      setLiveHeight(next);
    };
    const up = () => {
      if (dragging.current && dragging.current.last !== height) onHeightChange(dragging.current.last);
      dragging.current = null;
      setLiveHeight(null);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    e.preventDefault();
  };

  if (!item) return null;

  return (
    <section
      aria-label={t('details.label')}
      className="mt-3 glass-strong rounded-xl flex flex-col animate-fade-in"
      style={{ height: shown }}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('details.resize')}
        aria-valuenow={shown}
        aria-valuemin={MIN_H}
        aria-valuemax={MAX_H}
        tabIndex={0}
        onMouseDown={onHandleDown}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowUp' ? 20 : e.key === 'ArrowDown' ? -20 : 0;
          if (step) { e.preventDefault(); e.stopPropagation(); onHeightChange(clampH(height + step)); }
        }}
        className="h-2 -mt-1 cursor-row-resize flex items-center justify-center group"
      >
        <div className="w-10 h-0.5 rounded-full bg-border group-hover:bg-primary/60 transition-colors" />
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="flex-1 min-h-0 flex flex-col px-3 pb-3">
        <div className="flex items-center gap-2">
          <TabsList className="h-8">
            <TabsTrigger value="general" className="text-xs h-6">{t('details.tabs.general')}</TabsTrigger>
            {isTorrent && <TabsTrigger value="files" className="text-xs h-6">{t('details.tabs.files')}</TabsTrigger>}
            {isTorrent && <TabsTrigger value="peers" className="text-xs h-6">{t('details.tabs.peers')}</TabsTrigger>}
            {isTorrent && <TabsTrigger value="trackers" className="text-xs h-6">{t('details.tabs.trackers')}</TabsTrigger>}
            {!isConvert && <TabsTrigger value="speed" className="text-xs h-6">{t('details.tabs.speed')}</TabsTrigger>}
          </TabsList>
          <span className="text-xs text-foreground truncate flex-1 min-w-0" title={item.metadata.title}>{item.metadata.title}</span>
          <button onClick={onClose} aria-label={t('details.close')} className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <TabsContent value="general" className="flex-1 min-h-0 mt-2"><GeneralTab item={item} onReannounce={onReannounce} onSetCategory={onSetCategory} onSetLabels={onSetLabels} onSetChecksum={onSetChecksum} onSetWhenComplete={onSetWhenComplete} onSetStartAt={onSetStartAt} onSetClip={onSetClip} onSetSpeedLimit={onSetSpeedLimit} /></TabsContent>
        {isTorrent && <TabsContent value="files" className="flex-1 min-h-0 mt-2"><FilesTab item={item} onUpdateFiles={onUpdateFiles} playerAvailable={playerAvailable} /></TabsContent>}
        {isTorrent && <TabsContent value="peers" className="flex-1 min-h-0 mt-2"><PeersTab item={item} active={tab === 'peers'} /></TabsContent>}
        {isTorrent && <TabsContent value="trackers" className="flex-1 min-h-0 mt-2"><TrackersTab item={item} onReannounce={onReannounce} /></TabsContent>}
        <TabsContent value="speed" className="flex-1 min-h-0 mt-2"><SpeedTab item={item} /></TabsContent>
      </Tabs>
    </section>
  );
}

// ── General ─────────────────────────────────────────────────────────────

function useDetails(item: DownloadItem): TorrentDetails | null {
  const service = useService();
  const [details, setDetails] = React.useState<TorrentDetails | null>(null);
  const live = item.kind === 'torrent' && (item.status === 'downloading' || item.status === 'seeding' || item.status === 'paused');
  React.useEffect(() => {
    if (!live) { setDetails(null); return; }
    let cancelled = false;
    const load = () => service.getTorrentDetails(item.id).then(d => { if (!cancelled) setDetails(d); }).catch(() => {});
    load();
    // Metadata resolves later for magnets — poll slowly until we have it.
    const t = setInterval(() => { if (!details || details.totalBytes === 0) load(); }, 5000);
    return () => { cancelled = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service, item.id, live]);
  return details;
}

function Row({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline gap-3 text-xs py-0.5">
      <span className="w-28 shrink-0 text-muted-foreground">{label}</span>
      <span className={cn('text-foreground min-w-0 truncate', mono && 'font-mono')}>{children}</span>
    </div>
  );
}

function GeneralTab({ item, onReannounce, onSetCategory, onSetLabels, onSetChecksum, onSetWhenComplete, onSetStartAt, onSetClip, onSetSpeedLimit }: {
  item: DownloadItem;
  onReannounce?: (id: string) => void;
  onSetCategory?: (id: string, category: DownloadCategory | null) => void;
  onSetLabels?: (id: string, labelIds: string[]) => void;
  onSetChecksum?: (id: string, sha256: string | null) => void;
  onSetWhenComplete?: (id: string, action: PostCompletionAction | null) => void;
  onSetStartAt?: (id: string, startAt: string | null) => void;
  onSetClip?: (id: string, clipStart: string | null, clipEnd: string | null, splitChapters: boolean) => void;
  onSetSpeedLimit?: (id: string, bytesPerSec: number | null) => void;
}) {
  const service = useService();
  const { preferences } = useSettings();
  const details = useDetails(item);
  // A category the item was filed under and that has since been deleted still
  // labels it — keep it in the list so picking something else is a choice, not
  // a side effect of opening the menu.
  const filedUnderMissing = !!item.settings.categoryId
    && !preferences.categories.some(c => c.id === item.settings.categoryId);
  const isTorrent = item.kind === 'torrent';
  const isConvert = item.kind === 'convert';
  const dest = item.settings.destination || '~/Downloads/Prism';
  const when = (iso?: string) => (iso ? formatDateTime(iso) : '—');
  return (
    <ScrollArea className="h-full pr-2">
      {isTorrent && item.pieces && item.pieces.length > 0 && (
        <div className="mb-2">
          <PiecesBar pieces={item.pieces} height="h-2.5" />
          <p className="text-xs text-muted-foreground mt-1">{t('details.pieces')}{details ? t('details.piecesCount', { count: details.totalPieces, pieces: details.totalPieces.toLocaleString(locale()), size: formatBytes(details.pieceLength) }) : ''}</p>
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6">
        <div>
          <Row label={t('details.status')}>{isConvert && item.status === 'downloading' ? t('common.status.converting') : t(`common.status.${item.status}`)}{!isConvert && item.stage === 'processing' ? t('details.processing') : ''}</Row>
          <Row label={t('details.size')}>{item.totalBytes > 0 ? formatBytes(item.totalBytes) : isTorrent ? t('details.sizePending') : '—'}</Row>
          {isConvert && item.settings.convertPreset && <Row label={t('convert.format')}>{presetName(item.settings.convertPreset)}</Row>}
          {!isConvert && <Row label={t('details.downloaded')}>{t('details.downloadedValue', { size: formatBytes(item.downloadedBytes), percent: item.progress.toFixed(1) })}</Row>}
          {isTorrent && <Row label={t('details.uploaded')}>{t('details.uploadedValue', { size: formatBytes(item.uploadedBytes ?? 0), ratio: (item.ratio ?? 0).toFixed(2) })}</Row>}
          {!isConvert && <Row label={t('details.tabs.speed')}>{t('details.down', { speed: formatSpeed(item.speed) })}{isTorrent ? t('details.upSuffix', { speed: formatSpeed(item.uploadSpeed ?? 0) }) : ''}</Row>}
          <Row label={t('queue.sorts.eta')}>{formatEta(item.eta)}</Row>
          {isTorrent && <Row label={t('details.tabs.peers')}>{t('details.peersValue', { connected: item.peers ?? 0, seen: item.peersSeen ?? 0 })}{(item.peerlessSecs ?? 0) >= 60 ? t('details.peerless', { time: formatEta(item.peerlessSecs ?? 0) }) : ''}</Row>}
        </div>
        <div>
          {/* A conversion lands beside its original: known once it's done. */}
          {(!isConvert || item.filePath) && <Row label={t('details.savePath')}>
            <button
              className="hover:text-primary transition-colors inline-flex items-center gap-1 max-w-full"
              onClick={() => service.showInFolder(item.filePath ?? dest).catch((e) => toast.error(String(e)))}
              title={t('queue.actions.showInFolder')}
            >
              <FolderOpen className="w-3 h-3 shrink-0" /><span className="truncate">{isConvert ? item.filePath : dest}</span>
            </button>
          </Row>}
          {onSetCategory && !isConvert && (
            <Row label={t('details.category')}>
              <select
                value={item.settings.categoryId ?? ''}
                onChange={(e) => onSetCategory(item.id, preferences.categories.find(c => c.id === e.target.value) ?? null)}
                aria-label={t('details.category')}
                className="bg-input border border-border/40 rounded-md px-1.5 py-0.5 text-xs text-foreground outline-hidden focus:border-primary/50 max-w-[180px]"
              >
                <option value="">{t('details.none')}</option>
                {preferences.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                {filedUnderMissing && (
                  <option value={item.settings.categoryId}>{item.settings.categoryName ?? t('details.deletedCategory')}</option>
                )}
              </select>
              {item.status === 'queued' ? '' : t('details.categoryWhileRunning')}
            </Row>
          )}
          {/* Only before it starts, and only for a plain file download: the
              engine is handed the expected hash when it opens the file. */}
          {onSetChecksum && item.kind === 'direct' && item.status === 'queued' && (
            <ChecksumRow item={item} onSetChecksum={onSetChecksum} />
          )}
          {/* Only while it can still finish: setting this on something already
              finished would promise something that has already happened. */}
          {onSetWhenComplete && item.status !== 'completed' && (
            <Row label={t('details.whenFinishes')}>
              <select
                value={item.settings.whenComplete ?? ''}
                onChange={(e) => onSetWhenComplete(
                  item.id,
                  (e.target.value || null) as PostCompletionAction | null,
                )}
                aria-label={t('details.whenFinishes')}
                className="bg-input border border-border/40 rounded-md px-1.5 py-0.5 text-xs text-foreground outline-hidden focus:border-primary/50 max-w-[180px]"
              >
                <option value="">{t('details.finish.default')}</option>
                <option value="nothing">{t('details.finish.nothing')}</option>
                <option value="notify">{t('details.finish.notify')}</option>
                <option value="open">{t('details.finish.open')}</option>
                <option value="reveal">{t('queue.actions.showInFolder')}</option>
              </select>
            </Row>
          )}
          {/* Only while it is still queued: this holds the item back, and one
              already running is past the point of being held. It delays this
              download alone — the rest of the queue carries on without it. */}
          {onSetStartAt && item.status === 'queued' && (
            <Row label={t('details.startAfter')}>
              <input
                type="datetime-local"
                value={toLocalDateTimeInput(item.settings.startAt)}
                onChange={(e) => onSetStartAt(
                  item.id,
                  e.target.value ? new Date(e.target.value).toISOString() : null,
                )}
                aria-label={t('details.startAfter')}
                className="bg-input border border-border/40 rounded-md px-1.5 py-0.5 text-xs text-foreground outline-hidden focus:border-primary/50 max-w-[180px]"
              />
            </Row>
          )}
          {/* Read when the download starts, so it changes any time it isn't
              running; on one that is, it shows what it was started with. */}
          {onSetSpeedLimit && !isConvert && item.status !== 'completed' && (
            <Row label={t('details.speedLimit')}>
              {item.status === 'downloading' || item.status === 'seeding' ? (
                item.settings.speedLimit ? formatSpeed(item.settings.speedLimit) : t('details.speedNone')
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <CommitInput
                    inputMode="decimal"
                    placeholder={t('details.speedNone')}
                    value={item.settings.speedLimit ? String(+(item.settings.speedLimit / MIB).toFixed(2)) : ''}
                    onCommit={(v) => {
                      const mbps = Number(v.replace(',', '.'));
                      if (v.trim() !== '' && !(mbps >= 0)) return;
                      onSetSpeedLimit(item.id, v.trim() === '' || mbps === 0 ? null : Math.round(mbps * MIB));
                    }}
                    aria-label={t('options.speedLabel')}
                    className="bg-input border border-border/40 rounded-md px-1.5 py-0.5 text-xs text-foreground outline-hidden focus:border-primary/50 w-20"
                  />
                  <span className="text-muted-foreground">{t('details.speedPaused')}</span>
                </span>
              )}
            </Row>
          )}
          {/* yt-dlp only, and only before it starts: --download-sections means
              nothing to the torrent or direct engines, and a range on a file
              already downloading describes a cut of something being written.
              The range is checked again in Rust, which is what actually
              refuses an end before a start. */}
          {onSetClip && item.status === 'queued' && !isTorrent && !isConvert && item.kind !== 'direct' && (
            <>
              <Row label={t('details.clip')}>
                <span className="inline-flex items-center gap-1">
                  <CommitInput
                    inputMode="numeric"
                    placeholder={t('options.from')}
                    value={item.settings.clipStart ?? ''}
                    onCommit={(v) => onSetClip(
                      item.id,
                      v || null,
                      item.settings.clipEnd ?? null,
                      item.settings.splitChapters ?? false,
                    )}
                    aria-label={t('details.clipFrom')}
                    className="bg-input border border-border/40 rounded-md px-1.5 py-0.5 text-xs text-foreground outline-hidden focus:border-primary/50 w-20"
                  />
                  <span className="text-muted-foreground">–</span>
                  <CommitInput
                    inputMode="numeric"
                    placeholder={t('options.to')}
                    value={item.settings.clipEnd ?? ''}
                    onCommit={(v) => onSetClip(
                      item.id,
                      item.settings.clipStart ?? null,
                      v || null,
                      item.settings.splitChapters ?? false,
                    )}
                    aria-label={t('details.clipTo')}
                    className="bg-input border border-border/40 rounded-md px-1.5 py-0.5 text-xs text-foreground outline-hidden focus:border-primary/50 w-20"
                  />
                  <span className="text-muted-foreground">{t('details.clipExample')}</span>
                </span>
              </Row>
              {/* Ignored when a range is set, so it is only offered without one. */}
              {!item.settings.clipStart && !item.settings.clipEnd && (
                <Row label={t('details.splitChapters')}>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={item.settings.splitChapters ?? false}
                      onChange={(e) => onSetClip(item.id, null, null, e.target.checked)}
                      aria-label={t('details.splitChapters')}
                      className="accent-primary"
                    />
                    <span className="text-xs text-muted-foreground">{t('details.splitHint')}</span>
                  </label>
                </Row>
              )}
            </>
          )}
          <Row label={t('details.added')}>{when(item.addedAt)}</Row>
          <Row label={t('details.started')}>{when(item.startedAt)}</Row>
          {isTorrent && details && <Row label={t('details.infoHash')} mono>{details.infoHash}</Row>}
          {isTorrent && details && <Row label={t('details.tabs.files')}>{details.fileCount}{t('common.separator')}{details.private ? t('details.private') : t('details.public')}</Row>}
          {!isTorrent && <Row label={t('details.source')}>{item.metadata.source.domain}</Row>}
          {!isTorrent && item.settings.format && <Row label={t('details.format')}>{item.settings.format.resolution} · {item.settings.format.container.toUpperCase()}</Row>}
          {isTorrent && onReannounce && (item.status === 'downloading' || item.status === 'seeding') && (
            <button onClick={() => onReannounce(item.id)} className="mt-1 inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-secondary text-xs text-secondary-foreground hover:bg-secondary/80 transition-colors">
              <RefreshCw className="w-3 h-3" /> {t('queue.updateTracker')}
            </button>
          )}
        </div>
      </div>
      {onSetLabels && preferences.labels.length > 0 && (
        <div className="flex items-baseline gap-3 mt-2 pt-2 border-t border-border/20">
          <span className="w-28 shrink-0 text-xs text-muted-foreground">{t('details.labels')}</span>
          <span className="flex flex-wrap gap-1">
            {preferences.labels.map(label => {
              const on = item.settings.labelIds?.includes(label.id) ?? false;
              return (
                <button
                  key={label.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    const current = item.settings.labelIds ?? [];
                    onSetLabels(item.id, on ? current.filter(x => x !== label.id) : [...current, label.id]);
                  }}
                  className={cn(
                    'px-1.5 py-0.5 rounded-md text-xs border transition-colors',
                    on
                      ? 'bg-primary/15 border-primary/40 text-primary'
                      : 'bg-input border-border/40 text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label.name || 'Unnamed'}
                </button>
              );
            })}
          </span>
        </div>
      )}
    </ScrollArea>
  );
}

/** The SHA-256 a finished file has to match. Typed into a draft and committed
 * on blur, so a half-typed hash is never read as "stop checking"; a value that
 * isn't a SHA-256 is left in the box with a hint rather than stored. */
function ChecksumRow({ item, onSetChecksum }: {
  item: DownloadItem;
  onSetChecksum: (id: string, sha256: string | null) => void;
}) {
  const stored = item.settings.sha256 ?? '';
  const [draft, setDraft] = React.useState(stored);
  React.useEffect(() => { setDraft(stored); }, [item.id, stored]);
  const invalid = draft.trim() !== '' && normalizeSha256(draft) === null;
  const commit = () => {
    if (invalid) return;
    onSetChecksum(item.id, draft.trim() === '' ? null : normalizeSha256(draft));
  };
  return (
    <Row label={t('details.sha')}>
      <span className="flex flex-col gap-0.5">
        <input
          type="text"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={e => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
          placeholder={t('details.shaPlaceholder')}
          spellCheck={false}
          aria-label={t('details.sha')}
          aria-invalid={invalid}
          className={cn(
            'w-64 max-w-full bg-input border rounded-md px-1.5 py-0.5 text-xs font-mono text-foreground outline-hidden',
            invalid ? 'border-destructive/60' : 'border-border/40 focus:border-primary/50',
          )}
        />
        {invalid && <span className="text-xs text-destructive">{t('details.shaInvalid')}</span>}
      </span>
    </Row>
  );
}

// ── Files ───────────────────────────────────────────────────────────────

/** Whether to offer "Play now" for a file. The list in
 * src-tauri/src/stream_server.rs is the authority — it refuses anything else —
 * so this only decides whether the button is worth showing. */
const STREAMABLE = [
  'mp4', 'mkv', 'webm', 'avi', 'mov', 'm4v', 'mpg', 'mpeg', 'ts', 'm2ts', 'wmv', 'flv', 'ogv',
  'mp3', 'm4a', 'flac', 'opus', 'ogg', 'wav', 'aac',
];

function isStreamable(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase();
  return !!ext && ext !== name.toLowerCase() && STREAMABLE.includes(ext);
}

interface FileNode { index: number; name: string; size: number; progress: number }
interface FolderNode { path: string; files: FileNode[]; size: number; done: number }

function groupByFolder(files: FileNode[]): FolderNode[] {
  const map = new Map<string, FolderNode>();
  for (const f of files) {
    const parts = f.name.split('/');
    const dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    const node = map.get(dir) ?? { path: dir, files: [], size: 0, done: 0 };
    node.files.push(f);
    node.size += f.size;
    node.done += f.size * (f.progress / 100);
    map.set(dir, node);
  }
  return [...map.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function FilesTab({ item, onUpdateFiles, playerAvailable }: { item: DownloadItem; onUpdateFiles?: (id: string, onlyFiles: number[]) => void; playerAvailable?: boolean }) {
  const service = useService();
  const files: FileNode[] = (item.files ?? []).map((f, index) => ({ index, ...f }));
  const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
  if (files.length === 0) {
    return <p className="text-xs text-muted-foreground px-1">{t('details.filesPending')}</p>;
  }
  const canEdit = !!onUpdateFiles && !item.ownFiles && (item.status === 'downloading' || item.status === 'paused');
  const dest = (item.outputFolder || item.settings.destination || '~/Downloads/Prism').replace(/\/+$/, '');
  const folders = groupByFolder(files);
  const selectedSet = item.settings.selectedFiles;
  const isSelected = (i: number) => selectedSet?.includes(i) ?? true;
  const toggle = (i: number) => {
    const current = selectedSet ?? files.map(f => f.index);
    const next = isSelected(i) ? current.filter(x => x !== i) : [...current, i].sort((a, b) => a - b);
    if (next.length === 0) { toast.error(t('queue.table.keepOne')); return; }
    onUpdateFiles?.(item.id, next);
  };
  const errToast = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));

  return (
    <ScrollArea className="h-full pr-2">
      <div className="space-y-1">
        {folders.map(folder => {
          const isCollapsed = collapsed.has(folder.path);
          return (
            <div key={folder.path || '(root)'}>
              {folder.path && (
                <button
                  onClick={() => setCollapsed(s => { const n = new Set(s); if (n.has(folder.path)) n.delete(folder.path); else n.add(folder.path); return n; })}
                  className="w-full flex items-center gap-1.5 text-xs text-foreground py-0.5 hover:text-primary transition-colors"
                  aria-expanded={!isCollapsed}
                >
                  <ChevronRight className={cn('w-3 h-3 transition-transform', !isCollapsed && 'rotate-90')} />
                  <Folder className="w-3 h-3 text-muted-foreground" />
                  <span className="truncate">{folder.path}</span>
                  <span className="ml-auto text-muted-foreground tabular-nums">{formatBytes(folder.size)} · {folder.size > 0 ? Math.round((folder.done / folder.size) * 100) : 100}%</span>
                </button>
              )}
              {!isCollapsed && folder.files.map(f => {
                const sel = isSelected(f.index);
                const base = f.name.split('/').pop() ?? f.name;
                const full = torrentFilePath(item, f.name);
                const complete = f.progress >= 100;
                // Opening and playing are for what Prism downloaded.
                const canOpen = complete && !item.ownFiles;
                return (
                  <div key={f.index} className={cn('flex items-center gap-2 text-xs py-0.5 tabular-nums', folder.path && 'pl-6')}>
                    {canEdit ? (
                      <input type="checkbox" checked={sel} onChange={() => toggle(f.index)} aria-label={t('queue.table.downloadFile', { name: base })} className="w-3 h-3 accent-primary shrink-0 cursor-pointer" />
                    ) : <span className="w-3" />}
                    <span className={cn('truncate flex-1 text-foreground', !sel && 'line-through opacity-50')} title={f.name}>{base}</span>
                    <span className="w-16 text-right text-muted-foreground">{formatBytes(f.size)}</span>
                    <div className="w-24"><ProgressBar value={sel ? f.progress : 0} /></div>
                    <span className="w-9 text-right text-muted-foreground">{sel ? `${f.progress.toFixed(0)}%` : '—'}</span>
                    <span className="flex items-center gap-0.5 w-16 justify-end">
                      {/* Play while it downloads. Only for files the torrent is
                          actually fetching: selecting one here would mean
                          dropping every other file the user chose. */}
                      {!complete && !item.ownFiles && sel && playerAvailable && isStreamable(base) && (
                        <button title={t('details.playNow')} aria-label={t('details.playNowLabel', { name: base })} className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground"
                          onClick={() => import('@/lib/player-window').then(({ openInPlayer }) => openInPlayer({ stream: { torrentId: item.id, fileIdx: f.index }, title: base })).catch(errToast)}>
                          <MonitorPlay className="w-3 h-3" />
                        </button>
                      )}
                      {canOpen && playerAvailable && (
                        <button title={t('details.playInPrism')} aria-label={t('details.playInPrismLabel', { name: base })} className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground"
                          onClick={() => import('@/lib/player-window').then(({ openInPlayer }) => openInPlayer({ path: full, title: base })).catch(errToast)}>
                          <MonitorPlay className="w-3 h-3" />
                        </button>
                      )}
                      {canOpen && (
                        <button title={t('details.open')} aria-label={t('details.openLabel', { name: base })} className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground" onClick={() => service.openFile(full).catch(errToast)}>
                          <Play className="w-3 h-3" />
                        </button>
                      )}
                      <button title={t('queue.actions.showInFolder')} aria-label={t('details.showLabel', { name: base })} className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground" onClick={() => service.showInFolder(complete ? full : dest).catch(errToast)}>
                        <FolderOpen className="w-3 h-3" />
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </ScrollArea>
  );
}

// ── Peers ───────────────────────────────────────────────────────────────

function PeersTab({ item, active }: { item: DownloadItem; active: boolean }) {
  const service = useService();
  const [peers, setPeers] = React.useState<TorrentPeer[] | null>(null);
  const live = item.status === 'downloading' || item.status === 'seeding';
  React.useEffect(() => {
    if (!active || !live) return;
    let cancelled = false;
    const poll = () => service.getTorrentPeers(item.id).then(p => { if (!cancelled) setPeers(p); }).catch(() => { if (!cancelled) setPeers([]); });
    poll();
    const t = setInterval(poll, 2000);
    return () => { cancelled = true; clearInterval(t); };
  }, [service, item.id, active, live]);

  if (!live) return <p className="text-xs text-muted-foreground px-1">{t('details.peersInactive')}</p>;
  if (peers === null) return <p className="text-xs text-muted-foreground px-1">{t('details.peersLoading')}</p>;
  if (peers.length === 0) {
    return (
      <p className="text-xs text-muted-foreground px-1">
        {t('details.noPeers')}
      </p>
    );
  }
  const liveCount = peers.filter(p => p.state === 'live').length;
  // librqbit's peer states (`PeerState::name`); anything new shows as-is.
  const peerState = (s: string) => (['queued', 'connecting', 'live', 'dead', 'not needed'].includes(s) ? t(`details.peerStates.${s.replace(' ', '_')}`) : s);
  return (
    // ScrollArea's inner wrapper grows to fit its content; made a block here so
    // the table is held to the panel's width and can't run off the edge.
    <ScrollArea className="h-full pr-2 [&_[data-radix-scroll-area-viewport]>div]:block!">
      {/* Fixed columns: long addresses and client names truncate, numbers stay on one line. */}
      <table className="w-full table-fixed text-xs tabular-nums [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
        <thead className="text-muted-foreground">
          <tr className="text-left">
            <th className="font-medium py-1 pr-2">{t('details.peerTable.address')}</th>
            <th className="font-medium py-1 pr-2">{t('details.peerTable.client')}</th>
            <th className="w-10 font-medium py-1 pr-2">{t('details.peerTable.via')}</th>
            <th className="w-20 font-medium py-1 pr-2">{t('details.peerTable.state')}</th>
            <th className="w-20 font-medium py-1 pr-2 text-right">{t('details.peerTable.down')}</th>
            <th className="w-20 font-medium py-1 pr-2 text-right">{t('details.peerTable.up')}</th>
            <th className="w-20 font-medium py-1 pr-2 text-right">{t('details.downloaded')}</th>
            <th className="w-18 font-medium py-1 text-right">{t('details.uploaded')}</th>
          </tr>
        </thead>
        <tbody>
          {peers.map(p => (
            <tr key={p.addr} className={cn('border-t border-border/20', p.state !== 'live' && 'opacity-60')}>
              <td className="py-1 pr-2 font-mono text-foreground truncate" title={p.addr}>{shortPeerAddress(p.addr)}</td>
              <td className="py-1 pr-2 truncate" title={p.client ?? undefined}>{p.client ?? '—'}</td>
              <td className="py-1 pr-2 truncate">{p.kind}</td>
              <td className="py-1 pr-2 truncate" title={p.errors > 0 ? t('details.peerErrorsTitle', { state: peerState(p.state), count: p.errors }) : undefined}>{peerState(p.state)}{p.errors > 0 ? t('details.peerErrors', { count: p.errors }) : ''}</td>
              <td className="py-1 pr-2 text-right">{formatSpeed(p.downBps)}</td>
              <td className="py-1 pr-2 text-right">{formatSpeed(p.upBps)}</td>
              <td className="py-1 pr-2 text-right">{formatBytes(p.downloaded)}</td>
              <td className="py-1 text-right">{formatBytes(p.uploaded)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground mt-2">{t('details.peerSummary', { live: liveCount, other: peers.length - liveCount })}</p>
    </ScrollArea>
  );
}

// ── Trackers ────────────────────────────────────────────────────────────

function TrackersTab({ item, onReannounce }: { item: DownloadItem; onReannounce?: (id: string) => void }) {
  const details = useDetails(item);
  const navigate = useNavigate();
  const { preferences } = useSettings();
  const extra = preferences.extraTrackers.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
  const live = item.status === 'downloading' || item.status === 'seeding';
  return (
    <ScrollArea className="h-full pr-2">
      <div className="flex items-center gap-2 mb-2">
        {onReannounce && (
          <DisabledReason reason={live ? null : t('details.onlyLive')}>
            <button disabled={!live} onClick={() => onReannounce(item.id)} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-secondary text-xs text-secondary-foreground hover:bg-secondary/80 transition-colors disabled:opacity-50">
              <RefreshCw className="w-3 h-3" /> {t('queue.updateTracker')}
            </button>
          </DisabledReason>
        )}
        <button onClick={() => navigate('/settings')} className="text-xs text-muted-foreground hover:text-foreground transition-colors">{t('details.addTrackers')}</button>
      </div>
      {details ? (
        details.trackers.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('details.noTrackers')}</p>
        ) : (
          <ul className="space-y-0.5">
            {details.trackers.map(t => (
              <li key={t} className="text-xs font-mono text-foreground truncate" title={t}>{t}</li>
            ))}
          </ul>
        )
      ) : (
        <p className="text-xs text-muted-foreground">{t('details.trackersPending')}</p>
      )}
      {extra.length > 0 && (
        <div className="mt-3">
          <p className="text-xs text-muted-foreground mb-1">{t('details.extraTrackers')}</p>
          <ul className="space-y-0.5">{extra.map(t => <li key={t} className="text-xs font-mono text-muted-foreground truncate" title={t}>{t}</li>)}</ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground mt-3">
        {t('details.announceNote')}
      </p>
    </ScrollArea>
  );
}

// ── Speed ───────────────────────────────────────────────────────────────

const SAMPLES = 60;

function SpeedTab({ item }: { item: DownloadItem }) {
  const ring = React.useRef<{ id: string; down: number[]; up: number[] }>({ id: item.id, down: [], up: [] });
  const [, force] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    if (ring.current.id !== item.id) ring.current = { id: item.id, down: [], up: [] };
    const r = ring.current;
    r.down.push(item.speed || 0);
    r.up.push(item.uploadSpeed || 0);
    if (r.down.length > SAMPLES) r.down.shift();
    if (r.up.length > SAMPLES) r.up.shift();
    force();
  }, [item.id, item.speed, item.uploadSpeed, item.progress]);

  const { down, up } = ring.current;
  const max = Math.max(1, ...down, ...up);
  const W = 600, H = 80;
  const path = (xs: number[]) => xs.map((v, i) => `${(i / (SAMPLES - 1)) * W},${H - (v / max) * (H - 4) - 2}`).join(' ');
  const padLeft = (xs: number[]) => [...Array(SAMPLES - xs.length).fill(0), ...xs];
  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center gap-4 text-xs text-muted-foreground mb-1">
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-primary inline-block" /> {t('details.down', { speed: formatSpeed(item.speed || 0) })}</span>
        {item.kind === 'torrent' && <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-success inline-block" /> {t('details.up', { speed: formatSpeed(item.uploadSpeed || 0) })}</span>}
        <span className="ml-auto">{t('details.peak', { speed: formatSpeed(max), seconds: SAMPLES })}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="flex-1 w-full min-h-0 rounded-lg bg-secondary/40" role="img" aria-label={t('details.speedChart')}>
        <polyline fill="none" stroke="hsl(var(--primary))" strokeWidth="1.5" points={path(padLeft(down))} vectorEffect="non-scaling-stroke" />
        {item.kind === 'torrent' && <polyline fill="none" stroke="hsl(var(--success))" strokeWidth="1.5" points={path(padLeft(up))} vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  );
}
