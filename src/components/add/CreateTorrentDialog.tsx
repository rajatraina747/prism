import React from 'react';
import { File, Folder } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DisabledReason } from '@/components/common/DisabledReason';
import { useService } from '@/services/ServiceProvider';
import { errorText } from '@/services/errors';
import { formatBytes } from '@/services';
import type { MadeTorrent, TorrentSource } from '@/services/types';
import { useQueueActions } from '@/stores/AppProvider';
import { buildSharedItem } from '@/stores/torrent-item';
import { t } from '@/i18n';

const secondary = 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors';
const primary = 'px-4 py-1.5 rounded-lg bg-primary-fill text-xs font-semibold text-primary-foreground hover:bg-primary-fill/90 transition-colors disabled:opacity-40';

/** Make a torrent of something the user has: choose it, wait while it is read,
 * then save the .torrent, copy its link or start sharing. Mounted only while
 * open, so every opening starts afresh. */
export function CreateTorrentDialog({ onClose }: { onClose: () => void }) {
  const service = useService();
  const { tryAddToQueue } = useQueueActions();
  const [source, setSource] = React.useState<TorrentSource | null>(null);
  const [trackers, setTrackers] = React.useState('');
  const [isPrivate, setPrivate] = React.useState(false);
  const [percent, setPercent] = React.useState<number | null>(null);
  const [made, setMade] = React.useState<MadeTorrent | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const making = percent !== null;

  // Closed half way: don't go on reading a big folder for nobody.
  React.useEffect(() => () => { service.cancelMakeTorrent().catch(() => {}); }, [service]);
  React.useEffect(() => service.onTorrentMaking((done, total) => {
    // Late news from a run already over must not bring its bar back.
    setPercent(p => (p === null ? p : total > 0 ? (done / total) * 100 : 0));
  }), [service]);

  const pick = (folder: boolean) => {
    setProblem(null);
    service.pickTorrentSource(folder)
      .then(found => { if (found) setSource(found); })
      .catch(e => setProblem(t('share.pickFailed', { error: errorText(e).message })));
  };

  const create = async () => {
    setProblem(null);
    setPercent(0);
    try {
      setMade(await service.makeTorrent(trackers, isPrivate));
    } catch (e) {
      setProblem(errorText(e).message);
    } finally {
      setPercent(null);
    }
  };

  const save = () => service.saveMadeTorrent()
    .then(saved => { if (saved) toast.success(t('share.saved')); })
    .catch(e => toast.error(errorText(e).message));

  const copy = (magnet: string) => service.copyToClipboard(magnet)
    .then(() => toast.success(t('share.magnetCopied')))
    .catch(() => toast.error(t('share.copyFailed')));

  const start = async (name: string) => {
    try {
      const { magnet, folder } = await service.shareMadeTorrent();
      await tryAddToQueue(buildSharedItem(magnet, name, folder));
      toast.success(t('share.started', { name }));
      onClose();
    } catch (e) {
      setProblem(t('share.failed', { error: errorText(e).message }));
    }
  };

  const blocked = !source ? t('share.pickFirst') : isPrivate && !trackers.trim() ? t('share.needsTracker') : null;
  const SourceIcon = source?.folder ? Folder : File;

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md border-border/40 bg-card">
        <DialogHeader className="min-w-0">
          <DialogTitle className="text-base">{t('share.title')}</DialogTitle>
          <DialogDescription className="text-xs wrap-break-word">
            {made ? t('share.ready', { name: made.name }) : t('share.description')}
          </DialogDescription>
        </DialogHeader>

        {made ? (
          <div className="space-y-3 min-w-0">
            <p className="text-xs text-muted-foreground">{made.magnet ? t('share.readyHint') : t('share.readyPrivateHint')}</p>
            <div className="flex items-center gap-2 flex-wrap">
              <button type="button" onClick={save} className={secondary}>{t('share.save')}</button>
              {made.magnet && <button type="button" onClick={() => copy(made.magnet!)} className={secondary}>{t('share.copyMagnet')}</button>}
            </div>
          </div>
        ) : making && source ? (
          <div className="space-y-2 min-w-0">
            <p className="text-xs text-muted-foreground truncate">{t('share.reading', { name: source.name })}</p>
            <div
              role="progressbar"
              aria-label={t('share.reading', { name: source.name })}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(percent)}
              className="h-1.5 rounded-full bg-secondary overflow-hidden"
            >
              <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
            </div>
          </div>
        ) : (
          <div className="space-y-4 min-w-0">
            {source ? (
              <div className="flex items-center gap-2.5 min-w-0 rounded-lg bg-input border border-border/40 px-3 py-2">
                <SourceIcon className="w-4 h-4 shrink-0 text-muted-foreground" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-foreground truncate" title={source.name}>{source.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('share.summary', { count: source.files, size: formatBytes(source.size) })}
                    {source.skipped > 0 && ` · ${t('share.skipped', { count: source.skipped })}`}
                  </p>
                </div>
                <button type="button" onClick={() => setSource(null)} className="shrink-0 text-xs text-primary hover:underline">{t('share.change')}</button>
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <button type="button" onClick={() => pick(false)} className={secondary}><File className="w-3.5 h-3.5" /> {t('share.pickFile')}</button>
                <button type="button" onClick={() => pick(true)} className={secondary}><Folder className="w-3.5 h-3.5" /> {t('share.pickFolder')}</button>
              </div>
            )}
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-foreground">{t('share.trackers')}</span>
              <textarea
                value={trackers}
                onChange={e => setTrackers(e.target.value)}
                rows={3}
                spellCheck={false}
                placeholder="udp://tracker.example.org:1337/announce"
                className="w-full resize-none rounded-lg bg-input border border-border/40 px-3 py-2 text-xs font-mono text-foreground outline-hidden focus:border-primary/40 placeholder:text-muted-foreground"
              />
              <span className="block text-xs text-muted-foreground">{t('share.trackersHint')}</span>
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={isPrivate} onChange={e => setPrivate(e.target.checked)} className="mt-0.5 accent-primary" />
              <span className="text-xs">
                <span className="font-medium text-foreground">{t('share.private')}</span>
                <span className="block text-muted-foreground">{t('share.privateHint')}</span>
              </span>
            </label>
          </div>
        )}

        {problem && <p role="alert" className="min-w-0 wrap-break-word text-xs text-destructive">{problem}</p>}

        <DialogFooter>
          <button type="button" onClick={making ? () => { service.cancelMakeTorrent().catch(() => {}); } : onClose} className={secondary}>
            {made ? t('common.close') : t('common.cancel')}
          </button>
          {made ? (
            <button type="button" onClick={() => start(made.name)} className={primary}>{t('share.start')}</button>
          ) : !making && (
            <DisabledReason reason={blocked}>
              <button type="button" disabled={!!blocked} onClick={create} className={primary}>{t('share.create')}</button>
            </DisabledReason>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
