import React, { useState } from 'react';
import { ChevronDown, FileOutput, FolderOpen, Play, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Controls, Cover, Facts, IconButton, ListRow, MoreMenu, RightClickMenu, type MenuEntry } from '@/components/common/list';
import { FailureNote } from '@/components/common/FailureNote';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TRASH_NAME } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { formatDateTime, formatDay } from '@/lib/datetime';
import { playInPrism } from '@/lib/play';
import { formatBytes, isTorrentUrl } from '@/services';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { convertSource, isMediaFile, presetName, type ConvertSource } from '@/stores/convert';
import { baseName, delivered, trashTarget } from '@/stores/library';
import { torrentFilePath } from '@/stores/torrent-item';
import type { HistoryItem, ListDensity } from '@/types/models';
import { t } from '@/i18n';

const say = (e: unknown) => toast.error(errorText(e).message);

/** One finished (or unfinished) download: a line of a list, or a cell of the
 * grid with its picture on top. Both say and offer the same. */
export const LibraryItem = React.memo(function LibraryItem({
  item, grid = false, density, missing, selected, filesShown, playerAvailable, labelNames,
  onSelect, onToggleFiles, onRequeue, onRequeueElsewhere, onLocate, onConvert, onRemove, onTrash,
}: {
  item: HistoryItem;
  grid?: boolean;
  density?: ListDensity;
  /** Its file has been moved or deleted outside Prism. */
  missing: boolean;
  selected: boolean;
  /** In a list, a torrent's files are shown under it. */
  filesShown: boolean;
  playerAvailable: boolean;
  labelNames: Record<string, string>;
  onSelect: (id: string, mods: { shift: boolean; meta: boolean }) => void;
  onToggleFiles: (id: string) => void;
  onRequeue: (item: HistoryItem) => void;
  onRequeueElsewhere: (item: HistoryItem) => void;
  onLocate: (item: HistoryItem) => void;
  onConvert: (sources: ConvertSource[]) => void;
  onRemove: (items: HistoryItem[]) => void;
  onTrash: (items: HistoryItem[]) => void;
}) {
  const service = useService();
  // Undefined until it's first opened: most never are.
  const [filesOpen, setFilesOpen] = useState<boolean>();
  const { status, settings, files = [] } = item;
  const { title, source: { url } } = item.metadata;
  const isFailed = status === 'failed';
  const isTorrent = isTorrentUrl(url);
  const here = status === 'completed' && !missing;
  const several = files.length > 1;

  // Older torrents were recorded without a path of their own; the folder they
  // were saved to still finds them.
  const place = here ? item.filePath ?? (isTorrent ? item.outputFolder ?? settings.destination : undefined) : undefined;
  // One file, of a kind that plays: several are a folder, which nothing can.
  const media = here && !several && item.filePath && isMediaFile(item.filePath) ? item.filePath : undefined;
  const convertible = here ? convertSource(item) : null;
  const again = settings.convertPreset ? t('convert.again') : t('library.page.downloadAgain');

  const playInApp = media !== undefined && playerAvailable && { label: t('library.page.playInPrism'), run: () => playInPrism(media, title) };
  const playElsewhere = media !== undefined && { label: t('library.page.openInDefaultPlayer'), run: () => { service.openFile(media).catch(say); } };
  const play = playInApp || playElsewhere;
  const show = place !== undefined && { label: t('library.page.showInFolder'), run: () => { service.showInFolder(place).catch(() => toast.error(t('library.page.fileNotFound'))); } };
  const convert = convertible && { label: t('convert.action'), run: () => onConvert([convertible]) };
  const showFiles = several && status === 'completed' && {
    label: t('library.page.files'),
    run: () => { if (grid) setFilesOpen(true); else onToggleFiles(item.id); },
  };
  const locate = missing && { label: t('library.page.locate'), run: () => onLocate(item) };
  const requeue = { label: isFailed ? t('common.retry') : again, run: () => onRequeue(item) };
  const remove = { label: status === 'completed' ? t('library.page.removeFromLibrary') : t('library.page.remove'), run: () => onRemove([item]) };
  // Whatever became of the file, its link still works elsewhere. A conversion
  // came from a file on this computer, so it has none.
  const magnet = /^magnet:/i.test(url);
  const copy = !settings.convertPreset && /^(https?|magnet):/i.test(url) && {
    label: t(magnet ? 'queue.actions.copyMagnet' : 'queue.actions.copySource'),
    run: () => {
      service.copyToClipboard(url)
        .then(() => toast.success(t(magnet ? 'queue.table.magnetCopied' : 'queue.table.linkCopied')))
        .catch(() => toast.error(t('queue.table.copyFailed')));
    },
  };
  const menu: MenuEntry[] = [
    playInApp, playElsewhere, showFiles, show, convert, locate, requeue,
    null,
    copy,
    null,
    remove,
    here && !!trashTarget(item) && { label: t('library.page.trashAsk', { trash: TRASH_NAME }), run: () => onTrash([item]), danger: true },
  ];

  const filesLabel = t('library.page.showFiles', { count: files.length, title });
  const filesCount = t('queue.table.files', { count: files.length });
  const controls = (
    <Controls className={cn(grid && 'mt-2')}>
      {play && (grid
        ? <Button variant="quiet" className="pr-2.5 pl-2" aria-label={play.label} title={play.label} onClick={play.run}><Play strokeWidth={1.8} /> {t(playInApp ? 'library.page.play' : 'library.page.open')}</Button>
        : <IconButton icon={Play} label={play.label} onClick={play.run} />)}
      {grid && here && showFiles && <Button variant="quiet" className="px-2.5" aria-label={filesLabel} onClick={showFiles.run}>{filesCount}</Button>}
      {show && <IconButton icon={FolderOpen} label={show.label} onClick={show.run} />}
      {convert && <IconButton icon={FileOutput} label={convert.label} onClick={convert.run} />}
      {locate && <Button variant="quiet" className="px-2" title={t(several ? 'library.page.locateFolderHint' : 'library.page.locateHint')} onClick={locate.run}>{locate.label}</Button>}
      {(missing || status === 'canceled') && (
        <Button variant="quiet" className="min-w-0 shrink px-2" onClick={requeue.run}><span className="truncate">{again}</span></Button>
      )}
      {status !== 'completed' && <IconButton icon={Trash2} label={remove.label} onClick={remove.run} />}
      <MoreMenu actions={menu} label={t('common.moreActionsFor', { title })} />
    </Controls>
  );

  const state = isFailed ? <span className="text-destructive">{t('common.status.failed')}</span>
    : status === 'canceled' ? t('common.status.canceled')
    : missing ? <span title={t('library.page.theFileHasBeenMoved')}>{t('library.tabs.missing')}</span>
    : item.seeding ? <span className="text-primary" title={t('library.page.finishedDownloadingAndStillUploading')}>{t('common.status.seeding')}</span>
    : undefined;
  const got = delivered(item);
  const tags = [settings.categoryName, ...(settings.labelIds ?? []).map(id => labelNames[id])].filter(Boolean).join(t('common.separator'));
  const what = [
    got && (got.asked
      ? <span className="text-warning" title={t('library.page.shortfallTitle', { requested: got.asked, actual: got.quality })}>{t('library.page.shortfall', { requested: got.asked, actual: got.quality })}</span>
      : got.quality),
    settings.convertPreset ? presetName(settings.convertPreset) : settings.audioOnly && t('library.tabs.audio'),
  ];
  const size = item.fileSize > 0 && formatBytes(item.fileSize);

  const pick = (e: React.MouseEvent) => {
    // A click on one of its controls is that control's, not a selection.
    if ((e.target as HTMLElement).closest('button, input, a, [role="button"]')) return false;
    onSelect(item.id, { shift: e.shiftKey, meta: e.metaKey || e.ctrlKey });
    return true;
  };

  return (
    <RightClickMenu actions={menu}>
      <div
        role="option"
        aria-selected={selected}
        data-moves={item.id}
        onClick={pick}
        onDoubleClick={e => { const main = play || (here && showFiles); if (pick(e) && main) main.run(); }}
        className={cn(grid ? '-m-2 rounded-lg p-2' : '-mx-2.5 rounded-md px-2.5', selected ? 'bg-selected' : 'hover:bg-secondary/50')}
      >
        {grid ? (
          <>
            <Cover item={item} size="grid" />
            {/* Always the height of two lines and one: cells in a row line up. */}
            <div className="mt-2 h-13.5">
              <h4 className="line-clamp-2 text-sm font-medium wrap-break-word text-foreground" title={title}><Breakable text={title} /></h4>
              <p className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums">
                <Facts facts={[state, ...what, size, several && !here && filesCount, formatDay(item.completedAt), tags]} />
              </p>
            </div>
            {controls}
          </>
        ) : (
          <ListRow
            density={density}
            picture={<Cover item={item} size={density} />}
            title={title}
            state={
              <span className="font-normal text-muted-foreground">
                {tags && <span title={t('queue.table.filed', { tags })} className={cn(state && 'mr-3')}>{tags}</span>}
                <span className="font-medium">{state}</span>
              </span>
            }
            facts={
              // Columns, as on Downloads: size and date line up from row to row.
              <div className="flex items-center gap-3.5">
                <div className="flex h-4 min-w-0 flex-wrap gap-x-3.5 overflow-hidden whitespace-nowrap">
                  {size && <span className="min-w-16">{size}</span>}
                  <span className="min-w-34">{formatDateTime(item.completedAt)}</span>
                  {what.some(Boolean) && <span><Facts facts={what} /></span>}
                </div>
                {showFiles && (
                  <Button size="sm" className="-my-1 h-5 px-1.5" aria-expanded={filesShown} aria-label={filesLabel} onClick={showFiles.run}>
                    {filesCount} <ChevronDown className={cn('transition-transform', filesShown && 'rotate-180')} />
                  </Button>
                )}
              </div>
            }
            actions={controls}
          >
            {isFailed && item.error
              ? <FailureNote error={item.error} url={url} onRetry={requeue.run} onChooseFolder={() => onRequeueElsewhere(item)} />
              : filesShown && <TorrentFiles item={item} missing={missing} playerAvailable={playerAvailable} onConvert={onConvert} />}
          </ListRow>
        )}
        {filesOpen !== undefined && (
          <Dialog open={filesOpen} onOpenChange={setFilesOpen}>
            {/* Clicks in a portal still bubble through React to the cell, which
                would select it. It opens on the list, not on the first button. */}
            <DialogContent
              className="max-w-2xl"
              onClick={e => e.stopPropagation()}
              onOpenAutoFocus={e => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}
            >
              <DialogHeader>
                <DialogTitle className="line-clamp-2" title={title}>{title}</DialogTitle>
                <DialogDescription>{filesCount}</DialogDescription>
              </DialogHeader>
              <DialogBody>
                <TorrentFiles item={item} missing={missing} playerAvailable={playerAvailable} onConvert={s => { setFilesOpen(false); onConvert(s); }} />
              </DialogBody>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </RightClickMenu>
  );
});

/** Release names are one long word: they may break after a dot or an
 * underscore instead of anywhere. */
function Breakable({ text }: { text: string }) {
  return text.split(/(?<=[._])(?=\S)/).map((part, i) => <React.Fragment key={i}>{i > 0 && <wbr />}{part}</React.Fragment>);
}

/** A torrent's files, each with what can be done with it (nothing, while
 * they're `missing`). */
function TorrentFiles({ item, missing, playerAvailable, onConvert }: {
  item: HistoryItem; missing: boolean; playerAvailable: boolean; onConvert: (sources: ConvertSource[]) => void;
}) {
  const service = useService();
  return (
    <ul className="space-y-1 text-xs">
      {(item.files ?? []).map(({ name, size }) => {
        const path = torrentFilePath(item, name);
        const title = baseName(name);
        const media = isMediaFile(name);
        const open = () => { service.openFile(path).catch(say); };
        return (
          <li key={name} className="flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-foreground" title={name}>{name}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{formatBytes(size)}</span>
            {!missing && (
              <Controls className="*:size-6">
                {media && (playerAvailable
                  ? <IconButton icon={Play} label={t('library.page.playInPrism')} aria-label={t('details.playInPrismLabel', { name })} onClick={() => playInPrism(path, title)} />
                  : <IconButton icon={Play} label={t('library.page.openInDefaultPlayer')} aria-label={t('details.openLabel', { name })} onClick={open} />)}
                <IconButton icon={FolderOpen} label={t('library.page.showInFolder')} aria-label={t('details.showLabel', { name })} onClick={() => service.showInFolder(path).catch(() => toast.error(t('library.page.fileNotFound')))} />
                {media && (
                  <MoreMenu
                    label={t('common.moreActionsFor', { title: name })}
                    actions={[
                      playerAvailable && { label: t('library.page.openInDefaultPlayer'), run: open },
                      { label: t('convert.action'), run: () => onConvert([{ path, title }]) },
                    ]}
                  />
                )}
              </Controls>
            )}
          </li>
        );
      })}
    </ul>
  );
}
