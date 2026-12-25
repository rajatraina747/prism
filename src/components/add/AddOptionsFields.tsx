import React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { t } from '@/i18n';
import { fromLocalDateTimeInput, toLocalDateTimeInput } from '@/lib/datetime';
import { normalizeSha256 } from '@/stores/checksum';
import { countAddOptions } from '@/stores/build-item';
import type { AddOptions, PostCompletionAction } from '@/types/models';

const input = 'bg-input border border-border/40 rounded-md px-1.5 py-1 text-xs text-foreground outline-hidden focus:border-primary/50';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 min-h-[28px]">
      <span className="w-28 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">{children}</div>
    </div>
  );
}

/**
 * "More options" for what is being added: hold, a start time, what to do when
 * it finishes, a speed limit of its own, and — for a single video or file —
 * a clip or the checksum it must match. Collapsed by default; the button says
 * how many are set.
 */
export function AddOptionsFields({ value, onChange, clip = false, checksum = false, speedHint, hold = true, alwaysOpen = false }: {
  value: AddOptions;
  onChange: (next: AddOptions) => void;
  /** Offer a clip and split-by-chapter (one yt-dlp video). */
  clip?: boolean;
  /** Offer the expected SHA-256 (one direct file). */
  checksum?: boolean;
  /** The setting's limit, shown as the speed box's placeholder. */
  speedHint?: string;
  /** Offer Hold (the details dialog has its own Start immediately). */
  hold?: boolean;
  /** Inside a section that is already a disclosure: no button of its own. */
  alwaysOpen?: boolean;
}) {
  const [expanded, setOpen] = React.useState(false);
  const open = alwaysOpen || expanded;
  const set = <K extends keyof AddOptions>(key: K, v: AddOptions[K] | undefined) => {
    const next = { ...value };
    if (v === undefined || v === '' || v === false) delete next[key];
    else next[key] = v;
    onChange(next);
  };
  const count = countAddOptions(value);
  const shaInvalid = !!value.sha256 && normalizeSha256(value.sha256) === null;

  return (
    <div className="space-y-2">
      {!alwaysOpen && <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
      >
        {open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        {count > 0 ? t('options.moreSet', { count }) : t('options.more')}
      </button>}
      {open && (
        <div className="space-y-1.5 px-3 py-2.5 rounded-lg bg-secondary/40 border border-border/30">
          {hold && <Field label={t('options.hold')}>
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" className="accent-primary" checked={!!value.hold} onChange={e => set('hold', e.target.checked)} aria-label={t('options.hold')} />
              <span className="text-xs text-muted-foreground">{t('options.holdHint')}</span>
            </label>
          </Field>}
          <Field label={t('details.startAfter')}>
            <input
              type="datetime-local"
              className={`${input} max-w-[190px]`}
              value={toLocalDateTimeInput(value.startAt)}
              onChange={e => set('startAt', fromLocalDateTimeInput(e.target.value) ?? undefined)}
              aria-label={t('details.startAfter')}
            />
          </Field>
          <Field label={t('details.whenFinishes')}>
            <select
              className={input}
              value={value.whenComplete ?? ''}
              onChange={e => set('whenComplete', (e.target.value || undefined) as PostCompletionAction | undefined)}
              aria-label={t('details.whenFinishes')}
            >
              <option value="">{t('details.finish.default')}</option>
              <option value="nothing">{t('details.finish.nothing')}</option>
              <option value="notify">{t('details.finish.notify')}</option>
              <option value="open">{t('details.finish.open')}</option>
              <option value="reveal">{t('queue.actions.showInFolder')}</option>
            </select>
          </Field>
          <Field label={t('options.speed')}>
            <input
              type="number"
              min={0}
              step={0.5}
              inputMode="decimal"
              className={`${input} w-24`}
              placeholder={speedHint ?? t('options.speedDefault')}
              value={value.speedLimitMBps ?? ''}
              onChange={e => set('speedLimitMBps', e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)))}
              aria-label={t('options.speedLabel')}
            />
            <span className="text-xs text-muted-foreground">{t('options.speedUnit')}</span>
          </Field>
          {clip && (
            <>
              <Field label={t('details.clip')}>
                <input className={`${input} w-20`} inputMode="numeric" placeholder={t('options.from')} value={value.clipStart ?? ''} onChange={e => set('clipStart', e.target.value)} aria-label={t('details.clipFrom')} />
                <span className="text-muted-foreground">–</span>
                <input className={`${input} w-20`} inputMode="numeric" placeholder={t('options.to')} value={value.clipEnd ?? ''} onChange={e => set('clipEnd', e.target.value)} aria-label={t('details.clipTo')} />
                <span className="text-xs text-muted-foreground">{t('details.clipExample')}</span>
              </Field>
              {!value.clipStart && !value.clipEnd && (
                <Field label={t('details.splitChapters')}>
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" className="accent-primary" checked={!!value.splitChapters} onChange={e => set('splitChapters', e.target.checked)} aria-label={t('details.splitChapters')} />
                    <span className="text-xs text-muted-foreground">{t('details.splitHint')}</span>
                  </label>
                </Field>
              )}
            </>
          )}
          {checksum && (
            <Field label={t('details.sha')}>
              <input
                className={`${input} w-64 max-w-full font-mono ${shaInvalid ? 'border-destructive/60' : ''}`}
                spellCheck={false}
                placeholder={t('details.shaPlaceholder')}
                value={value.sha256 ?? ''}
                onChange={e => set('sha256', e.target.value.trim())}
                aria-label={t('details.sha')}
                aria-invalid={shaInvalid}
              />
              {shaInvalid && <span className="text-xs text-destructive">{t('details.shaInvalid')}</span>}
            </Field>
          )}
        </div>
      )}
    </div>
  );
}
