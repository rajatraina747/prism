import React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DisabledReason } from '@/components/common/DisabledReason';
import { useService } from '@/services/ServiceProvider';
import { errorText } from '@/services/errors';
import { formatDuration } from '@/services';
import type { SourceInfo } from '@/services/types';
import type { ConvertPreset } from '@/types/models';
import { CONVERT_PRESETS, clockSeconds, isAudioPreset, presetName, sizesBelow, tooLongFor, trimProblem, type ConvertChoice, type ConvertSource } from '@/stores/convert';
import { t } from '@/i18n';

const field = 'max-w-full bg-input border border-border/40 rounded-md px-1.5 py-1 text-xs text-foreground outline-hidden focus:border-primary/50';
const LIMITS_MB = [10, 25, 50, 100];
const CUSTOM = 'custom';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 min-h-[28px]">
      <span className="w-24 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">{children}</div>
    </div>
  );
}

/** What to turn one or more files into. Mounted only while open, so every
 * opening starts from the usual choices. */
export function ConvertDialog({ sources, onClose, onConvert }: {
  sources: ConvertSource[];
  onClose: () => void;
  onConvert: (choice: ConvertChoice) => void;
}) {
  const service = useService();
  const single = sources.length === 1 ? sources[0] : null;
  const noPicture = sources.every(s => s.audioOnly);
  const [info, setInfo] = React.useState<SourceInfo | null>(null);
  // Two ways of not knowing: the file can't be read (try anyway), or it can't
  // be converted at all (gone, not allowed, no ffmpeg).
  const [unread, setUnread] = React.useState(false);
  const [refused, setRefused] = React.useState<string | null>(null);
  const [preset, setPreset] = React.useState<ConvertPreset>(noPicture ? 'mp3' : 'mp4-h264');
  const [height, setHeight] = React.useState('');
  const [limit, setLimit] = React.useState('');
  const [customMb, setCustomMb] = React.useState('');
  const [start, setStart] = React.useState('');
  const [end, setEnd] = React.useState('');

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
  const mb = limit === CUSTOM ? Number(customMb.replace(',', '.')) : Number(limit);
  const badLimit = canLimit && limit === CUSTOM && !(mb > 0);
  const trim = single ? trimProblem(start, end, duration) : null;
  // How much of it is kept, for judging the size limit.
  const kept = trim ? 0 : Math.min(clockSeconds(end) ?? duration, duration) - (clockSeconds(start) ?? 0);
  const tooLong = canLimit && tooLongFor(mb * 1_000_000, preset, kept);
  const problem = refused ?? (trim ? t(`convert.trimProblem.${trim}`) : badLimit ? t('convert.limitProblem') : tooLong ? t('convert.tooLong') : null);

  const submit = () => onConvert({
    preset,
    ...(canResize && height ? { maxHeight: Number(height) } : {}),
    ...(canLimit && mb > 0 ? { maxBytes: Math.round(mb * 1_000_000) } : {}),
    ...(single ? { start, end } : {}),
  });

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md border-border/40 bg-card" onClick={e => e.stopPropagation()}>
        <DialogHeader className="min-w-0">
          <DialogTitle className="text-base">{t('convert.title')}</DialogTitle>
          <DialogDescription className="text-xs truncate">
            {single ? single.title : t('convert.files', { count: sources.length })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 min-w-0">
          <Field label={t('convert.format')}>
            <select value={preset} onChange={e => setPreset(e.target.value as ConvertPreset)} aria-label={t('convert.format')} className={field}>
              {presets.map(p => <option key={p.id} value={p.id}>{presetName(p.id)}</option>)}
            </select>
            <p className="basis-full min-w-0 wrap-break-word text-xs text-muted-foreground">{t(`convert.about.${preset}`)}</p>
          </Field>

          {canResize && (
            <Field label={t('convert.picture')}>
              <select value={height} onChange={e => setHeight(e.target.value)} aria-label={t('convert.picture')} className={field}>
                <option value="">{info?.shortSide ? t('convert.sameKnown', { height: info.shortSide }) : t('convert.same')}</option>
                {sizesBelow(info?.shortSide).map(h => <option key={h} value={h}>{t('convert.height', { height: h })}</option>)}
              </select>
            </Field>
          )}

          {canLimit && (
            <Field label={t('convert.fileSize')}>
              <select value={limit} onChange={e => setLimit(e.target.value)} aria-label={t('convert.fileSize')} className={field}>
                <option value="">{t('convert.noLimit')}</option>
                {LIMITS_MB.map(n => <option key={n} value={n}>{t('convert.under', { size: n })}</option>)}
                <option value={CUSTOM}>{t('convert.custom')}</option>
              </select>
              {limit === CUSTOM && (
                <>
                  <input inputMode="decimal" value={customMb} onChange={e => setCustomMb(e.target.value)} aria-label={t('convert.customLabel')} className={`${field} w-16`} />
                  <span className="text-xs text-muted-foreground">{t('convert.mb')}</span>
                </>
              )}
              {limit && canResize && <p className="basis-full min-w-0 wrap-break-word text-xs text-muted-foreground">{t('convert.limitHint')}</p>}
            </Field>
          )}

          {single && (
            <Field label={t('convert.trim')}>
              <input inputMode="numeric" placeholder={t('options.from')} value={start} onChange={e => setStart(e.target.value)} aria-label={t('convert.trimFrom')} className={`${field} w-20`} />
              <span className="text-xs text-muted-foreground">–</span>
              <input inputMode="numeric" placeholder={t('options.to')} value={end} onChange={e => setEnd(e.target.value)} aria-label={t('convert.trimTo')} className={`${field} w-20`} />
              {duration > 0 && <span className="text-xs text-muted-foreground tabular-nums">{t('convert.of', { duration: formatDuration(duration) })}</span>}
              {preset === 'mp4-remux' && (start || end) && <p className="basis-full min-w-0 wrap-break-word text-xs text-muted-foreground">{t('convert.remuxTrim')}</p>}
            </Field>
          )}
        </div>

        <p role="status" className={`min-w-0 wrap-break-word text-xs ${problem ? 'text-destructive' : 'text-muted-foreground'}`}>
          {problem ?? (unread ? t('convert.unread') : t('convert.keepsOriginal'))}
        </p>

        <DialogFooter>
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors">
            {t('common.cancel')}
          </button>
          <DisabledReason reason={problem}>
            <button type="button" disabled={!!problem} onClick={submit} className="px-4 py-1.5 rounded-lg bg-primary-fill text-xs font-semibold text-primary-foreground hover:bg-primary-fill/90 transition-colors disabled:opacity-40">
              {t('convert.start')}
            </button>
          </DisabledReason>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
