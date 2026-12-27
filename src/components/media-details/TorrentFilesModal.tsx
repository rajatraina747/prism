import React from 'react';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Reading } from '@/components/common/motion';
import { TickList } from '@/components/common/pick';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { formatBytes } from '@/services';
import { folderAndName } from '@/stores/torrent-item';
import type { TorrentFileEntry } from '@/types/models';
import { t } from '@/i18n';

interface FilesProps {
  onClose: () => void;
  title: string;
  /** Null while they're being fetched. */
  files: TorrentFileEntry[] | null;
  onConfirm: (selectedIndices: number[]) => void;
  /** Where it will download to, for "Y free" and refusing what won't fit. */
  destination?: string;
}

/** Which files of a torrent to download: all of them, unless some are left out. */
export function TorrentFilesModal({ open, ...props }: FilesProps & { open: boolean }) {
  return (
    <Dialog open={open} onOpenChange={props.onClose}>
      {/* On itself: Cancel is all there is to press yet. */}
      <DialogContent className="max-w-xl" onOpenAutoFocus={e => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}>
        <Files {...props} />
      </DialogContent>
    </Dialog>
  );
}

function Files({ onClose, title, files, onConfirm, destination }: FilesProps) {
  const free = useFreeSpace(destination);
  const main = React.useRef<HTMLButtonElement>(null);
  // Enter goes on once the list is there, unless the keyboard has been put
  // somewhere else meanwhile.
  React.useEffect(() => {
    if (files && document.activeElement?.getAttribute('role') === 'dialog') main.current?.focus();
  }, [files]);
  // Undefined until something is changed: all of them.
  const [picked, setPicked] = React.useState<Set<number>>();
  const ticked = React.useMemo(() => picked ?? new Set(files?.keys()), [picked, files]);
  const rows = React.useMemo(() => {
    const places = folderAndName(files?.map(f => f.name) ?? []);
    return files?.map((file, i) => ({ ...file, ...places[i] }));
  }, [files]);
  const chosen = files?.filter((_, i) => ticked.has(i)) ?? [];
  const size = chosen.reduce((sum, f) => sum + f.size, 0);
  // What's already on disk from an earlier run isn't counted off; close enough
  // to stop a selection that plainly won't fit.
  const tooBig = free !== null && size > free;
  const blocked = !files ? t('add.torrent.stillFetching')
    : chosen.length === 0 ? t('add.torrent.selectOne')
    : tooBig ? t('add.torrent.tooBig', { size: formatBytes(free) })
    : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle className="line-clamp-2" title={title}>{title}</DialogTitle>
        <DialogDescription>{t('add.torrent.which')}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        {rows ? (
          <TickList
            label={t('add.torrent.listLabel')}
            items={rows}
            ticked={ticked}
            onChange={setPicked}
            estimateSize={28}
            facts={
              <span className={cn(tooBig && 'text-destructive')}>
                {t('common.separator')}{t('add.torrent.selected', { size: formatBytes(size) })}
                {free !== null && t('common.separator') + t('settings.folder.free', { size: formatBytes(free) })}
              </span>
            }
          >
            {({ name, folder, file, size }) => (
              <>
                {/* The name first: several "English.srt" differ in where they are. */}
                <span className="min-w-0 flex-1 truncate" title={name}>
                  {file}{folder && <span className="ml-2 text-xs text-muted-foreground">{folder}</span>}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatBytes(size)}</span>
              </>
            )}
          </TickList>
        ) : (
          <div role="status" className="relative flex h-40 items-center justify-center overflow-hidden rounded-md border text-sm text-muted-foreground">
            <span className="absolute inset-x-0 top-0 h-0.5 overflow-hidden"><Reading /></span>
            {t('add.torrent.fetching')}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <DisabledReason reason={blocked}>
          <Button ref={main} variant="primary" disabled={!!blocked} onClick={() => onConfirm(chosen.map(f => f.index))}>
            {files ? t('add.torrent.download', { count: chosen.length }) : t('add.torrent.downloadAny')}
          </Button>
        </DisabledReason>
      </DialogFooter>
    </>
  );
}

/** What's free on a folder's disk; null when that isn't known (the web demo). */
function useFreeSpace(folder?: string) {
  const [free, setFree] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!folder) return;
    let live = true;
    import('@tauri-apps/api/core')
      .then(({ isTauri, invoke }) => (isTauri() ? invoke<number | null>('free_space', { path: folder }) : null))
      .then(f => { if (live) setFree(typeof f === 'number' ? f : null); })
      .catch(() => { if (live) setFree(null); });
    return () => { live = false; };
  }, [folder]);
  return free;
}
