import React from 'react';
import { ChevronRight, ExternalLink, FolderOpen, Play } from 'lucide-react';
import { toast } from 'sonner';
import { Bar, Controls, IconButton } from '@/components/common/list';
import { Tick } from '@/components/common/pick';
import { VirtualList } from '@/components/common/VirtualList';
import { useOneStop } from '@/hooks/use-one-stop';
import { playInPrism, playWhileItDownloads } from '@/lib/play';
import { cn } from '@/lib/utils';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { formatBytes } from '@/services/utils';
import { useQueueActions } from '@/stores/AppProvider';
import { isMediaFile } from '@/stores/convert';
import { byFolder, torrentFilePath } from '@/stores/torrent-item';
import type { DownloadItem, TorrentFileInfo } from '@/types/models';
import { locale, t } from '@/i18n';

/** With more files than this, folders start out closed. */
const LONG = 40;
const NONE: TorrentFileInfo[] = [];
const say = (e: unknown) => { toast.error(errorText(e).message); };

/** A line of the list: a folder, or a file by its place in the torrent. */
type Row =
  | { folder: string; open: boolean; files: number[] }
  | { folder?: undefined; name: string; inside: boolean; files: [number] };

/** What's in a torrent: how far along each file is, what can be done with it,
 * and which of them to get. */
export function Files({ item, playerAvailable }: { item: DownloadItem; playerAvailable: boolean }) {
  const service = useService();
  const { updateTorrentFiles } = useQueueActions();
  const { status, ownFiles, settings: { selectedFiles } } = item;
  const files = item.files ?? NONE;

  // The list comes again as it goes on, and the names in it stay the same.
  const names = files.map(f => f.name).join('\0');
  const groups = React.useMemo(() => (names ? byFolder(names.split('\0')) : []), [names]);
  /** Folders that have been opened, or closed if they started out open. */
  const [turned, setTurned] = React.useState<ReadonlySet<string>>(new Set());
  const rows = groups.flatMap(({ folder, files: those }): Row[] => {
    // One file in a folder needs no folder to open: it's the start of its name.
    if (!folder || those.length === 1) return those.map(f => ({ name: folder ? `${folder}/${f.name}` : f.name, inside: false, files: [f.index] }));
    const open = files.length > LONG === turned.has(folder);
    return [{ folder, open, files: those.map(f => f.index) }, ...(open ? those.map((f): Row => ({ name: f.name, inside: true, files: [f.index] })) : [])];
  });

  // None chosen means all of them.
  const chosen = React.useMemo(() => new Set(selectedFiles ?? files.keys()), [selectedFiles, files]);
  const canChoose = files.length > 1 && !ownFiles && (status === 'downloading' || status === 'paused');
  const last = React.useRef(0);
  const choose = (those: number[], on: boolean) => {
    const next = new Set(chosen);
    for (const i of those) {
      if (on) next.add(i);
      else next.delete(i);
    }
    if (next.size === 0) toast.error(t('queue.table.keepOne'));
    else updateTorrentFiles(item.id, [...next].sort((a, b) => a - b));
  };
  const tick = (row: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const from = (e.nativeEvent as MouseEvent).shiftKey ? Math.min(last.current, rows.length - 1) : row;
    last.current = row;
    choose(rows.slice(Math.min(from, row), Math.max(from, row) + 1).flatMap(r => r.files), e.target.checked);
  };

  const controlsOf = (row: Row) => {
    if (row.folder !== undefined) return [canChoose && 'tick', 'open'];
    const { progress } = files[row.files[0]];
    const here = progress >= 100 && !ownFiles;
    const plays = isMediaFile(row.name) && playerAvailable && !ownFiles && (here || chosen.has(row.files[0]));
    return [canChoose && 'tick', plays && 'play', here && 'elsewhere', 'show'];
  };
  const { list, onKeyDown, stop } = useOneStop(rows.length, row => controlsOf(rows[row]).filter(c => c !== false));

  if (files.length === 0) return <p className="text-xs text-pretty text-muted-foreground">{t(status === 'downloading' ? 'details.filesPending' : 'details.filesLater')}</p>;

  const size = (those: number[]) => those.reduce((n, i) => n + files[i].size, 0);
  const wanted = [...chosen].filter(i => files[i]);
  return (
    <div className="flex max-h-full flex-col rounded-md border text-xs text-muted-foreground tabular-nums">
      {canChoose && (
        <label className="flex items-center gap-2.5 border-b px-2.5 py-1.5">
          <Tick checked={wanted.length === files.length} some={wanted.length < files.length} onChange={e => choose([...files.keys()], e.target.checked)} />
          <span className="font-medium text-foreground">{t('common.selectAll')}</span>
          <span className="ml-auto">
            {t('common.someOf', { some: wanted.length.toLocaleString(locale()), all: files.length.toLocaleString(locale()) })}
            {t('common.separator')}{formatBytes(size(wanted))}
          </span>
        </label>
      )}
      <div ref={list} onKeyDown={onKeyDown} className="flex min-h-0 flex-col">
        <VirtualList
          items={rows}
          getKey={row => row.folder !== undefined ? `folder:${row.folder}` : row.files[0]}
          estimateSize={28}
          gap={0}
          scroll="self"
          role="list"
          aria-label={t('details.tabs.files')}
          className="overflow-y-scroll py-1"
          renderItem={(row, n) => {
            const controls = controlsOf(row);
            const those = row.files.filter(i => chosen.has(i));
            // One that wasn't chosen can be there all the same.
            const counted = those.length > 0 ? those : row.files;
            const total = size(counted);
            const progress = total > 0 ? counted.reduce((sum, i) => sum + files[i].size * files[i].progress, 0) / total : 100;
            const skipped = those.length === 0 && progress < 100;
            const label = row.folder ?? row.name;
            const box = canChoose && (
              <Tick
                aria-label={t('queue.table.downloadFile', { name: label })}
                checked={those.length === row.files.length}
                some={those.length > 0 && those.length < row.files.length}
                onChange={e => tick(n, e)}
                {...stop(n, 'tick')}
              />
            );
            const figures = (
              <>
                <span className="w-16 shrink-0 text-right">{formatBytes(size(row.files))}</span>
                <span className="w-12 shrink-0">{!skipped && progress > 0 && progress < 100 && <Bar progress={progress} moving={status === 'downloading'} />}</span>
                <span className="w-12 shrink-0 text-right">{skipped ? t('details.skipped') : `${Math.floor(progress)}%`}</span>
              </>
            );
            if (row.folder !== undefined) {
              const { folder, open } = row;
              const turn = () => setTurned(was => {
                const now = new Set(was);
                if (!now.delete(folder)) now.add(folder);
                return now;
              });
              return (
                <div role="listitem" className="flex min-h-7 items-center gap-2.5 pr-1 pl-2.5">
                  {box}
                  <button type="button" aria-expanded={open} onClick={turn} className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch text-left font-medium text-foreground" {...stop(n, 'open')}>
                    <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} aria-hidden="true" />
                    <span className="truncate" title={folder}>{folder}</span>
                    <span className="shrink-0 font-normal text-muted-foreground">{t('queue.table.files', { count: row.files.length })}</span>
                  </button>
                  {figures}
                  <span className="w-18.5 shrink-0" />
                </div>
              );
            }
            const [index] = row.files;
            const { name } = files[index];
            const path = torrentFilePath(item, name);
            const here = files[index].progress >= 100;
            const file = name.split(/[\\/]/).pop()!;
            const words = <span className={cn('truncate', !skipped && 'text-foreground')} title={name}>{row.name}</span>;
            return (
              <div role="listitem" className={cn('flex min-h-7 items-center gap-2.5 pr-1 pl-2.5', row.inside && 'pl-7.5')}>
                {box ? <label className="flex min-w-0 flex-1 items-center gap-2.5">{box}{words}</label> : <span className="flex min-w-0 flex-1">{words}</span>}
                {figures}
                <Controls className="w-18.5 justify-end *:size-6">
                  {controls.includes('play') && (
                    <IconButton
                      icon={Play}
                      label={t(here ? 'details.playInPrism' : 'details.playNow')}
                      aria-label={t(here ? 'details.playInPrismLabel' : 'details.playNowLabel', { name: file })}
                      onClick={() => (here ? playInPrism(path, file) : playWhileItDownloads({ torrentId: item.id, fileIdx: index }, file))}
                      {...stop(n, 'play')}
                    />
                  )}
                  {controls.includes('elsewhere') && (
                    <IconButton icon={ExternalLink} label={t('details.open')} aria-label={t('details.openLabel', { name: file })} onClick={() => { service.openFile(path).catch(say); }} {...stop(n, 'elsewhere')} />
                  )}
                  {/* Until it's there, the folder it goes to. */}
                  <IconButton
                    icon={FolderOpen}
                    label={t('queue.actions.showInFolder')}
                    aria-label={t('details.showLabel', { name: file })}
                    onClick={() => { service.showInFolder(here ? path : item.outputFolder ?? item.settings.destination).catch(say); }}
                    {...stop(n, 'show')}
                  />
                </Controls>
              </div>
            );
          }}
        />
      </div>
    </div>
  );
}
