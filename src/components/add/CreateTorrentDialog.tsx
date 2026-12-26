import React from 'react';
import { File, Folder } from 'lucide-react';
import { toast } from 'sonner';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Field, fieldIds, Fields, LinesBox } from '@/components/common/form';
import { Bar, Facts } from '@/components/common/list';
import { Switch } from '@/components/common/Switch';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useService } from '@/services/ServiceProvider';
import { errorText } from '@/services/errors';
import { formatBytes } from '@/services';
import type { MadeTorrent, TorrentSource } from '@/services/types';
import { useQueueActions } from '@/stores/AppProvider';
import { buildSharedItem } from '@/stores/torrent-item';
import { t } from '@/i18n';

/** Make a torrent of something the user has: choose it, wait while it is read,
 * then save the .torrent, copy its link or start sharing. */
export function CreateTorrentDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-xl"><Create onClose={onClose} /></DialogContent>
    </Dialog>
  );
}

function Create({ onClose }: { onClose: () => void }) {
  const service = useService();
  const { tryAddToQueue } = useQueueActions();
  const id = React.useId();
  const [source, setSource] = React.useState<TorrentSource | null>(null);
  const [trackers, setTrackers] = React.useState('');
  const [isPrivate, setPrivate] = React.useState(false);
  const [percent, setPercent] = React.useState<number | null>(null);
  const [made, setMade] = React.useState<MadeTorrent | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);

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

  const reading = percent !== null;
  const blocked = !source ? t('share.pickFirst') : isPrivate && !trackers.trim() ? t('share.needsTracker') : null;
  const Kind = source?.folder ? Folder : File;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('share.title')}</DialogTitle>
        <DialogDescription className="wrap-break-word">
          {made ? t('share.ready', { name: made.name }) : t('share.description')}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-4">
        {made ? (
          <>
            <p className="text-sm text-pretty text-muted-foreground">{t(made.magnet ? 'share.readyHint' : 'share.readyPrivateHint')}</p>
            <div className="flex items-center gap-2">
              <Button onClick={save}>{t('share.save')}</Button>
              {made.magnet && <Button onClick={() => copy(made.magnet!)}>{t('share.copyMagnet')}</Button>}
            </div>
          </>
        ) : (
          // What it's being made of stays in view while it's read, and can't
          // be changed under it.
          <Fields inert={reading} className={reading ? 'opacity-60' : undefined}>
            <Field
              label={t('share.contents')}
              footer={source && (
                <div className="mt-2 flex items-start gap-2 text-sm">
                  <Kind className="mt-0.5 size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground" title={source.name}>{source.name}</p>
                    <p className="text-xs">
                      <Facts facts={[t('share.summary', { count: source.files, size: formatBytes(source.size) }), source.skipped > 0 && t('share.skipped', { count: source.skipped })]} />
                    </p>
                  </div>
                </div>
              )}
            >
              <Button onClick={() => pick(false)}><File /> {t('share.pickFile')}</Button>
              <Button onClick={() => pick(true)}><Folder /> {t('share.pickFolder')}</Button>
            </Field>
            <Field id={`${id}-trackers`} label={t('share.trackers')} note={t('share.trackersHint')}>
              <LinesBox
                id={`${id}-trackers`}
                aria-describedby={fieldIds(`${id}-trackers`).note}
                value={trackers}
                onChange={setTrackers}
                placeholder="udp://tracker.example.org:1337/announce"
                className="font-mono text-xs"
              />
            </Field>
            <Field id={`${id}-private`} label={t('share.private')} note={t('share.privateHint')} beside>
              <Switch
                id={`${id}-private`}
                checked={isPrivate}
                onChange={setPrivate}
                aria-labelledby={fieldIds(`${id}-private`).name}
                aria-describedby={fieldIds(`${id}-private`).note}
              />
            </Field>
          </Fields>
        )}
      </DialogBody>

      {problem && <p role="alert" className="wrap-break-word text-sm text-destructive">{problem}</p>}

      <DialogFooter>
        {reading && source && (
          <div
            role="progressbar"
            aria-label={t('share.reading', { name: source.name })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(percent)}
            className="mr-2 min-w-0 flex-1 space-y-1.5"
          >
            <p className="flex gap-3 text-xs text-muted-foreground tabular-nums">
              <span className="min-w-0 flex-1 truncate">{t('share.reading', { name: source.name })}</span>
              {`${Math.floor(percent)}%`}
            </p>
            <Bar progress={percent} moving />
          </div>
        )}
        {/* While it reads, this stops that, and the choices are still there. */}
        <Button onClick={reading ? () => { service.cancelMakeTorrent().catch(() => {}); } : onClose}>
          {t(made ? 'common.close' : 'common.cancel')}
        </Button>
        {made ? <Button variant="primary" onClick={() => start(made.name)}>{t('share.start')}</Button> : (
          // It stays where it is while it's at work, and so does the keyboard.
          <DisabledReason reason={blocked}>
            <Button variant="primary" disabled={!!blocked} aria-disabled={reading || undefined} onClick={reading ? undefined : create} className="aria-disabled:opacity-40">{t('share.create')}</Button>
          </DisabledReason>
        )}
      </DialogFooter>
    </>
  );
}
