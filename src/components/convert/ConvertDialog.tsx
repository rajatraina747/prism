import React from 'react';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Field, Fields, NumberField, TextBox } from '@/components/common/form';
import { PickMenu } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useService } from '@/services/ServiceProvider';
import { errorText } from '@/services/errors';
import { formatDuration } from '@/services';
import type { SourceInfo } from '@/services/types';
import type { ConvertPreset } from '@/types/models';
import { CONVERT_PRESETS, clockSeconds, isAudioPreset, presetName, sizesBelow, tooLongFor, trimProblem, type ConvertChoice, type ConvertSource } from '@/stores/convert';
import { t } from '@/i18n';

/** The sizes offered, in MB. Any other can be typed. */
const LIMITS = [10, 25, 50, 100];
const NONE = 'none';
const OTHER = 'other';

interface ConvertProps {
  sources: ConvertSource[];
  onClose: () => void;
  onConvert: (choice: ConvertChoice) => void;
}

/** What to turn one or more files into. */
export function ConvertDialog({ open, ...props }: ConvertProps & { open: boolean }) {
  return (
    <Dialog open={open} onOpenChange={props.onClose}>
      <DialogContent className="max-w-xl"><Convert {...props} /></DialogContent>
    </Dialog>
  );
}

function Convert({ sources, onClose, onConvert }: ConvertProps) {
  const service = useService();
  const single = sources.length === 1 ? sources[0] : null;
  const noPicture = sources.every(s => s.audioOnly);
  const [info, setInfo] = React.useState<SourceInfo | null>(null);
  // Two ways of not knowing: the file can't be read (try anyway), or it can't
  // be converted at all (gone, not allowed, no ffmpeg).
  const [unread, setUnread] = React.useState(false);
  const [refused, setRefused] = React.useState<string | null>(null);
  const [preset, setPreset] = React.useState<ConvertPreset>(noPicture ? 'mp3' : 'mp4-h264');
  const [height, setHeight] = React.useState<string>(NONE);
  const [limit, setLimit] = React.useState<number | null>(null);
  // Its size is typed, rather than one of those offered.
  const [typed, setTyped] = React.useState(false);
  const [start, setStart] = React.useState('');
  const [end, setEnd] = React.useState('');
  // Half a time isn't a mistake yet.
  const [typing, setTyping] = React.useState(false);

  const path = single?.path;
  React.useEffect(() => {
    if (!path) return;
    let live = true;
    service.convertSourceInfo(path)
      .then(found => {
        if (!live) return;
        setInfo(found);
        setUnread(!found);
        if (found && !found.hasVideo) setPreset(p => (isAudioPreset(p) ? p : 'mp3'));
      })
      .catch(e => { if (live) setRefused(errorText(e).message); });
    return () => { live = false; };
  }, [path, service]);

  const audioOnly = info ? !info.hasVideo : noPicture;
  const duration = info?.durationSecs || single?.duration || 0;
  const presets = CONVERT_PRESETS.filter(p => (p.audio ? info?.hasAudio !== false : !audioOnly));
  const canResize = !isAudioPreset(preset) && preset !== 'mp4-remux';
  const canLimit = preset !== 'mp4-remux';
  const maxBytes = canLimit && limit ? Math.round(limit * 1_000_000) : 0;
  const trim = single ? trimProblem(start, end, duration) : null;
  // How much of it is kept, for judging the size limit.
  const kept = trim ? 0 : Math.min(clockSeconds(end) ?? duration, duration) - (clockSeconds(start) ?? 0);
  const problem = refused ?? (trim ? t(`convert.trimProblem.${trim}`) : tooLongFor(maxBytes, preset, kept) ? t('convert.tooLong') : null);
  const shown = typing ? refused : problem;

  const submit = () => onConvert({
    preset,
    ...(canResize && height !== NONE ? { maxHeight: Number(height) } : {}),
    ...(maxBytes > 0 ? { maxBytes } : {}),
    ...(single ? { start, end } : {}),
  });
  const time = { inputMode: 'numeric' as const, onFocus: () => setTyping(true), onBlur: () => setTyping(false), className: 'w-20 tabular-nums' };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('convert.title')}</DialogTitle>
        <DialogDescription className="truncate" title={single?.title}>
          {single ? single.title : t('convert.files', { count: sources.length })}
        </DialogDescription>
      </DialogHeader>

      <DialogBody>
        <Fields>
          <Field label={t('convert.format')} note={t(`convert.about.${preset}`)}>
            <PickMenu label={t('convert.format')} value={preset} options={presets.map(({ id }) => ({ id, label: presetName(id) }))} onPick={setPreset} />
          </Field>
          {canResize && (
            <Field label={t('convert.picture')}>
              <PickMenu
                label={t('convert.picture')}
                value={height}
                options={[
                  { id: NONE, label: info?.shortSide ? t('convert.sameKnown', { height: info.shortSide }) : t('convert.same') },
                  ...sizesBelow(info?.shortSide).map(h => ({ id: `${h}`, label: t('convert.height', { height: h }) })),
                ]}
                onPick={setHeight}
              />
            </Field>
          )}
          {canLimit && (
            <Field label={t('convert.fileSize')} note={limit && canResize && t('convert.limitHint')}>
              <PickMenu
                label={t('convert.fileSize')}
                value={typed ? OTHER : `${limit ?? NONE}`}
                options={[
                  { id: NONE, label: t('convert.noLimit') },
                  ...LIMITS.map(size => ({ id: `${size}`, label: t('convert.under', { size }) })),
                  { id: OTHER, label: t('convert.custom') },
                ]}
                onPick={id => {
                  setTyped(id === OTHER);
                  setLimit(id === NONE ? null : id === OTHER ? limit ?? 200 : Number(id));
                }}
              />
              {typed && limit !== null && (
                <>
                  <NumberField aria-label={t('convert.customLabel')} value={limit} onCommit={setLimit} min={1} max={100_000} />
                  <span className="text-sm">{t('convert.mb')}</span>
                </>
              )}
            </Field>
          )}
          {single && (
            <Field label={t('convert.trim')} note={preset === 'mp4-remux' && (start || end) && t('convert.remuxTrim')}>
              <TextBox aria-label={t('convert.trimFrom')} placeholder={t('options.from')} value={start} onChange={e => setStart(e.target.value)} {...time} />
              –
              <TextBox aria-label={t('convert.trimTo')} placeholder={t('options.to')} value={end} onChange={e => setEnd(e.target.value)} {...time} />
              {duration > 0 && <span className="text-sm tabular-nums">{t('convert.of', { duration: formatDuration(duration) })}</span>}
            </Field>
          )}
        </Fields>
      </DialogBody>

      {/* Two lines of room, so the buttons stay where they are. */}
      <p role="status" className={cn('min-h-8 text-xs text-pretty wrap-break-word', shown ? 'text-destructive' : 'text-muted-foreground')}>
        {shown ?? t(unread ? 'convert.unread' : 'convert.keepsOriginal')}
      </p>

      <DialogFooter>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <DisabledReason reason={problem}>
          <Button variant="primary" disabled={!!problem} onClick={submit}>{t('convert.start')}</Button>
        </DisabledReason>
      </DialogFooter>
    </>
  );
}
