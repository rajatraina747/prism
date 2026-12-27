import React from 'react';
import { FolderOpen } from 'lucide-react';
import { toast } from 'sonner';
import { ChecksumField, ClipFields, FinishField, LimitField, StartField } from '@/components/add/fields';
import { OutboundLink } from '@/components/common';
import { Field, Fields } from '@/components/common/form';
import { PickMenu } from '@/components/common/page';
import { Toggles } from '@/components/common/pick';
import { PiecesBar } from '@/components/queue/PiecesBar';
import { Button } from '@/components/ui/button';
import { audioQualityLabel } from '@/lib/audio-quality';
import { formatDateTime } from '@/lib/datetime';
import { cn } from '@/lib/utils';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { formatBytes, formatEta, formatSpeed, shortUrl } from '@/services/utils';
import { useQueueActions, useSettings } from '@/stores/AppProvider';
import { normalizeSha256 } from '@/stores/checksum';
import { presetName, trimProblem } from '@/stores/convert';
import { isWaiting } from '@/stores/queue-reducer';
import { magnetFacts } from '@/stores/torrent-item';
import type { DownloadItem, TorrentDetails } from '@/types/models';
import { locale, t } from '@/i18n';
import { SpeedChart } from './SpeedChart';

const MIB = 1024 * 1024;

const listed = (facts: (string | false | undefined)[]) => facts.filter(Boolean).join(t('common.separator'));

/** What a download is on the left, and what it's set to do on the right. */
export function General({ item, engine }: { item: DownloadItem; engine: TorrentDetails | null }) {
  const pieces = item.kind === 'torrent' && item.status !== 'seeding' && item.pieces?.length ? item.pieces : undefined;
  return (
    <div className="space-y-4 text-sm">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] items-start gap-x-8">
        <About item={item} engine={engine} />
        <OwnSettings item={item} />
      </div>
      <dl className={NAMED}>
        {(pieces || !!engine?.totalPieces) && (
          <Fact name={t('details.pieces')}>
            {pieces && <PiecesBar pieces={pieces} height="h-2" className="flex-1" />}
            {!!engine?.totalPieces && (
              <span className="shrink-0 tabular-nums">{t('details.piecesOf', { pieces: engine.totalPieces.toLocaleString(locale()), size: formatBytes(engine.pieceLength) })}</span>
            )}
          </Fact>
        )}
        <SpeedChart item={item} />
      </dl>
    </div>
  );
}

/** Names down the left. */
const NAMED = 'grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3';

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="py-0.75 text-muted-foreground">{name}</dt>
      <dd className="flex min-h-6 min-w-0 items-center gap-2 text-foreground">{children}</dd>
    </>
  );
}

/** One that's a line of words, however long. */
function Line({ name, className, children }: { name: string; className?: string; children?: string }) {
  if (!children) return null;
  return <Fact name={name}><span className={cn('truncate', className)} title={children}>{children}</span></Fact>;
}

/** Somewhere on this computer, and the way there. A long one keeps its end,
 * which is what tells it from another. */
function Place({ name, path }: { name: string; path: string }) {
  const service = useService();
  return (
    <Fact name={name}>
      <Button
        size="sm"
        className="max-w-full min-w-0 shrink"
        aria-label={t('common.chosen', { label: t('queue.actions.showInFolder'), value: path })}
        title={`${t('queue.actions.showInFolder')}\n${path}`}
        onClick={() => { service.showInFolder(path).catch(e => toast.error(errorText(e).message)); }}
      >
        <FolderOpen /> <span dir="rtl" className="truncate"><bdi dir="ltr">{path}</bdi></span>
      </Button>
    </Fact>
  );
}

/** Everything about it that its row doesn't say. */
function About({ item, engine }: { item: DownloadItem; engine: TorrentDetails | null }) {
  const service = useService();
  const { metadata, settings, status, kind } = item;
  const { source: { url } } = metadata;
  const { format, clipStart: start, clipEnd: end } = settings;
  const isTorrent = kind === 'torrent';
  const isConvert = kind === 'convert';
  const infoHash = isTorrent ? engine?.infoHash ?? magnetFacts(url).infoHash : undefined;
  const folder = item.filePath ?? item.outputFolder ?? settings.destination;
  const copyHash = () => {
    service.copyToClipboard(infoHash!)
      .then(() => toast.success(t('details.hashCopied')))
      .catch(e => toast.error(errorText(e).message));
  };
  const { peers = 0, peersConnecting = 0, peersSeen = 0, peerlessSecs = 0 } = item;

  return (
    // Down a little, to be in line with what's set beside it.
    <dl className={cn(NAMED, 'pt-0.5')}>
      {isConvert
        ? <Place name={t('details.original')} path={url} />
        : <Place name={t(item.ownFiles ? 'details.sharedFrom' : 'details.savedIn')} path={folder} />}
      {!isTorrent && !isConvert && (
        <Fact name={t('details.source')}>
          {/* A file's own address would only download it again. */}
          {kind === 'direct'
            ? <span className="truncate" title={url}>{shortUrl(url)}</span>
            : <OutboundLink href={url} title={url} className="truncate text-primary hover:underline">{shortUrl(url)}</OutboundLink>}
        </Fact>
      )}
      <Line name={t('details.format')}>
        {settings.convertPreset ? presetName(settings.convertPreset)
          : settings.audioOnly ? listed([t('add.batch.audioOnly'), settings.audioQuality && audioQualityLabel(settings.audioQuality)])
          : format ? listed([format.resolution, format.container.toUpperCase(), format.codec, format.fps === 60 && t('details.fps60'), format.hdr && t('details.hdr')])
          : undefined}
      </Line>
      <Line name={t('details.atMost')}>
        {listed([
          settings.convertMaxHeight !== undefined && t('convert.height', { height: settings.convertMaxHeight }),
          settings.convertMaxBytes !== undefined && formatBytes(settings.convertMaxBytes),
        ])}
      </Line>
      {settings.downloadSubtitles && (
        <Line name={t('add.details.subtitles')}>
          {listed([
            settings.subtitleLanguage?.split(',').map(code => metadata.subtitleLanguages?.find(l => l.code === code)?.name ?? code).join(', '),
            t(settings.embedSubtitles ? 'add.details.subtitlesIn.inside' : 'add.details.subtitlesIn.file'),
          ])}
        </Line>
      )}
      <Line name={t('details.audioTrack')}>{settings.audioLanguage && (metadata.audioTracks?.find(a => a.code === settings.audioLanguage)?.name ?? settings.audioLanguage)}</Line>
      {/* Once it has started, what it was started with. */}
      {(!isWaiting(item) || isConvert) && (
        <>
          <Line name={t('details.clip')}>
            {start && end ? t('details.clipRange', { start, end }) : start ? t('details.clipAfter', { start }) : end && t('details.clipUntil', { end })}
          </Line>
          <Line name={t('details.chapters')}>{settings.splitChapters ? t('details.splitHint') : undefined}</Line>
          <Line name={t('details.sha')} className="font-mono text-xs">{settings.sha256}</Line>
        </>
      )}
      {isTorrent && (
        <>
          {(status === 'downloading' || status === 'seeding') && (
            <Line name={t('details.tabs.peers')}>
              {listed([
                peers > 0 ? t('details.connected', { count: peers }) : peerlessSecs >= 60 ? t('details.noneFor', { time: formatEta(peerlessSecs) }) : t('details.none'),
                peersSeen > 0 && t('details.seen', { count: peersSeen }),
                peersConnecting > 0 && t('details.connecting', { count: peersConnecting }),
              ])}
            </Line>
          )}
          <Line name={t('details.uploaded')}>{t('details.uploadedValue', { size: formatBytes(item.uploadedBytes ?? 0), ratio: (item.ratio ?? 0).toFixed(2) })}</Line>
          <Line name={t('details.seededFor')}>{item.seededSecs ? formatEta(item.seededSecs) : undefined}</Line>
          <Line name={t('details.privacy')}>{engine?.totalPieces ? t(engine.private ? 'details.private' : 'details.public') : undefined}</Line>
        </>
      )}
      {infoHash && (
        <Fact name={t('details.infoHash')}>
          <span className="truncate font-mono text-xs" title={infoHash}>{infoHash}</span>
          <Button size="sm" aria-label={t('details.copyHash')} onClick={copyHash}>{t('details.copy')}</Button>
        </Fact>
      )}
      <Line name={t('details.added')}>{item.addedAt && formatDateTime(item.addedAt)}</Line>
      <Line name={t('details.started')}>{item.startedAt && formatDateTime(item.startedAt)}</Line>
    </dl>
  );
}

/** What's in a few boxes: what was typed, until that's what it's set to. What
 * can't be used stays there, with the reason beside it, and goes no further. */
function useTyped<T>(set: T, usable: (typed: T) => boolean, save: (typed: T) => void) {
  const [typed, setTyped] = React.useState<{ value: T } | null>(null);
  const now = JSON.stringify(set);
  React.useEffect(() => { setTyped(null); }, [now]);
  const change = (value: T) => {
    setTyped({ value });
    if (usable(value)) save(value);
  };
  return [typed ? typed.value : set, change] as const;
}

/** What's set for this one. What it can't be given any more isn't there. */
function OwnSettings({ item }: { item: DownloadItem }) {
  const { id, metadata, settings, status, kind } = item;
  const { preferences: { categories, labels } } = useSettings();
  const queue = useQueueActions();
  const waiting = isWaiting(item);
  const running = status === 'downloading' || status === 'seeding';
  const isConvert = kind === 'convert';
  const { categoryId, categoryName, startAt, speedLimit, clipStart, clipEnd, splitChapters } = settings;

  const [clip, setClip] = useTyped(
    { clipStart, clipEnd, splitChapters },
    typed => !trimProblem(typed.clipStart, typed.clipEnd, metadata.duration),
    typed => queue.setItemClip(id, typed.clipStart ?? null, typed.clipEnd ?? null, typed.splitChapters ?? false),
  );
  const [sha, setSha] = useTyped(
    settings.sha256 ?? '',
    typed => !typed || normalizeSha256(typed) !== null,
    typed => queue.setItemChecksum(id, typed || null),
  );

  // One it was filed under and that has been deleted since is still its name.
  const filed = categoryId && !categories.some(c => c.id === categoryId) ? [{ id: categoryId, label: categoryName ?? t('details.deletedCategory') }] : [];
  const category = t('details.category');

  return (
    <Fields className="grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3">
      {!isConvert && categories.length + filed.length > 0 && (
        <Field label={category} note={!waiting && t('details.categoryNote')}>
          <PickMenu
            label={category}
            value={categoryId ?? null}
            options={[{ id: null, label: t('details.none') }, ...categories.map(c => ({ id: c.id, label: c.name || t('common.unnamed') })), ...filed]}
            onPick={to => queue.setItemCategory(id, categories.find(c => c.id === to) ?? null)}
          />
        </Field>
      )}
      {labels.length > 0 && (
        <Field label={t('details.labels')} group>
          <Toggles
            options={labels.map(l => ({ id: l.id, label: l.name || t('common.unnamed') }))}
            chosen={settings.labelIds ?? []}
            onChange={labelIds => queue.setItemLabels(id, labelIds)}
          />
        </Field>
      )}
      {!item.ownFiles && <FinishField value={settings.whenComplete} onChange={action => queue.setItemWhenComplete(id, action ?? null)} />}
      {status === 'queued' && <StartField ways={['now', 'time']} value={{ startAt }} onChange={to => queue.setItemStartAt(id, to.startAt ?? null)} />}
      {!isConvert && (running ? (
        <Field label={t('options.speed')} note={t('details.limitNote')}>
          <span className="py-1.25 text-sm text-foreground">{speedLimit ? formatSpeed(speedLimit) : t('details.noLimit')}</span>
        </Field>
      ) : (
        // It's read when the download starts.
        <LimitField
          mbps={speedLimit ? +(speedLimit / MIB).toFixed(2) : undefined}
          onChange={mbps => queue.setItemSpeedLimit(id, mbps ? Math.round(mbps * MIB) : null)}
        />
      ))}
      {waiting && (!kind || kind === 'http') && <ClipFields value={clip} duration={metadata.duration} onChange={patch => setClip({ ...clip, ...patch })} />}
      {waiting && kind === 'direct' && <ChecksumField value={sha} onChange={to => setSha(to ?? '')} />}
    </Fields>
  );
}
