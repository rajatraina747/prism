import React from 'react';
import { ChevronDown } from 'lucide-react';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Field, fieldIds, FolderField, NumberField, TextField, TimeField } from '@/components/common/form';
import { bringIntoView } from '@/components/common/motion';
import { PickMenu, Segments } from '@/components/common/page';
import { Switch } from '@/components/common/Switch';
import { Button } from '@/components/ui/button';
import { nextHour } from '@/lib/datetime';
import { cn } from '@/lib/utils';
import { countAddOptions } from '@/stores/build-item';
import { normalizeSha256 } from '@/stores/checksum';
import { COMPLETION_CHOICES } from '@/stores/completion';
import type { AddOptions } from '@/types/models';
import { t } from '@/i18n';

// What everything that adds something asks, in one set of words. Each is a
// `Field`, or some.

interface Options {
  value: AddOptions;
  onChange: (next: AddOptions) => void;
}

/** What's undefined in `patch` goes. */
function changed(options: AddOptions, patch: Partial<AddOptions>): AddOptions {
  return Object.fromEntries(Object.entries({ ...options, ...patch }).filter(([, v]) => v !== undefined));
}

/** The video, or only its sound. */
export function WayField({ audioOnly, onChange }: { audioOnly: boolean; onChange: (audioOnly: boolean) => void }) {
  const label = t('add.batch.way');
  return (
    <Field label={label}>
      <Segments
        label={label}
        options={[{ id: 'video', label: t('add.batch.video') }, { id: 'audio', label: t('add.batch.audioOnly') }]}
        value={audioOnly ? 'audio' : 'video'}
        onPick={way => onChange(way === 'audio')}
      />
    </Field>
  );
}

/** Which folder, and the way back to the usual one. */
export function SaveToField({ path, own, onChange }: {
  path: string;
  /** It isn't the usual one. */
  own: boolean;
  onChange: (path?: string) => void;
}) {
  const label = t('add.saveTo');
  return (
    <Field label={label}>
      <FolderField label={label} path={path} onPick={onChange} />
      {own && <Button onClick={() => onChange(undefined)}>{t('add.useDefault')}</Button>}
    </Field>
  );
}

/** The time to start at, and what becomes of one that has passed. */
export function StartTime(props: { value: string; onCommit: (value: string) => void }) {
  return (
    <>
      <TimeField aria-label={t('options.start.at')} {...props} />
      {new Date(props.value) <= new Date() && <p role="status" className="text-xs text-pretty">{t('options.start.past')}</p>}
    </>
  );
}

/** When it starts: as soon as it can, at a time, or not until it's told to. */
export function StartField({ value, onChange }: Options) {
  const { hold, startAt } = value;
  const label = t('options.start.label');
  const how = hold ? 'hand' : startAt ? 'time' : 'now';
  return (
    <Field
      label={label}
      note={how === 'hand' && t('options.start.handNote')}
      footer={how === 'time' && startAt && (
        <div ref={bringIntoView} className="mt-2 flex items-center gap-2.5">
          <StartTime value={startAt} onCommit={at => onChange(changed(value, { startAt: at }))} />
        </div>
      )}
    >
      <Segments
        label={label}
        options={(['now', 'time', 'hand'] as const).map(id => ({ id, label: t(`options.start.${id}`) }))}
        value={how}
        onPick={id => onChange(changed(value, { hold: id === 'hand' || undefined, startAt: id === 'time' ? nextHour() : undefined }))}
      />
    </Field>
  );
}

/** The rest, behind a button that says how much of it is set. It opens by
 * itself when a preset sets something in it, rather than change it unseen. */
export function MoreOptions({ value, onChange, clip, checksum, speedHint, others = 0, children }: Options & {
  /** One video: a clip of it, or a file for each chapter. */
  clip?: boolean;
  /** One file: the SHA-256 it has to match. */
  checksum?: boolean;
  /** The limit there is without one of its own. */
  speedHint?: string;
  /** More of them, which come first, and how many of those are set. */
  children?: React.ReactNode;
  others?: number;
}) {
  // Who opened it: you, or a preset.
  const [open, setOpen] = React.useState<false | 'hand' | 'preset'>(false);
  const set = countAddOptions(value) + others;
  const before = React.useRef(set);
  React.useEffect(() => {
    if (set > before.current) setOpen(open => open || 'preset');
    before.current = set;
  }, [set]);
  return (
    <>
      <Field>
        <Button aria-expanded={!!open} onClick={() => setOpen(open => !open && 'hand')}>
          {set > 0 ? t('options.moreSet', { count: set }) : t('options.more')}
          <ChevronDown className={cn('transition-transform', open && 'rotate-180')} />
        </Button>
      </Field>
      {open && (
        <>
          {children}
          <Rest value={value} onChange={onChange} clip={clip} checksum={checksum} speedHint={speedHint} />
          {open === 'hand' && <div ref={bringIntoView} className="-mt-2" />}
        </>
      )}
    </>
  );
}

function Rest({ value, onChange, clip, checksum, speedHint }: React.ComponentProps<typeof MoreOptions>) {
  const id = React.useId();
  const set = (patch: Partial<AddOptions>) => onChange(changed(value, patch));
  const clipped = !!value.clipStart || !!value.clipEnd;
  const badSha = !!value.sha256 && normalizeSha256(value.sha256) === null;
  return (
    <>
      <Field label={t('details.whenFinishes')}>
        <PickMenu
          label={t('details.whenFinishes')}
          value={value.whenComplete ?? null}
          options={[{ id: null, label: t('details.finish.default') }, ...COMPLETION_CHOICES]}
          onPick={whenComplete => set({ whenComplete: whenComplete ?? undefined })}
        />
      </Field>
      <Field label={t('options.speed')}>
        <NumberField
          optional
          aria-label={t('options.speedLabel')}
          value={value.speedLimitMBps}
          onCommit={speedLimitMBps => set({ speedLimitMBps })}
          min={0}
          max={10000}
          step={0.5}
          placeholder={speedHint ?? t('options.speedDefault')}
          className="w-28"
        />
        <span className="text-sm">{t('options.speedUnit')}</span>
      </Field>
      {clip && (
        <>
          <Field label={t('details.clip')}>
            <TextField aria-label={t('details.clipFrom')} placeholder={t('options.from')} value={value.clipStart ?? ''} onCommit={at => set({ clipStart: at.trim() || undefined })} className="w-20" />
            –
            <TextField aria-label={t('details.clipTo')} placeholder={t('options.to')} value={value.clipEnd ?? ''} onCommit={at => set({ clipEnd: at.trim() || undefined })} className="w-20" />
            <span className="text-sm">{t('details.clipExample')}</span>
          </Field>
          <Field id={`${id}-split`} label={t('details.splitChapters')} note={t('details.splitHint')} beside>
            <DisabledReason reason={clipped ? t('options.notWithClip') : null}>
              <Switch
                id={`${id}-split`}
                checked={!!value.splitChapters && !clipped}
                disabled={clipped}
                onChange={on => set({ splitChapters: on || undefined })}
                aria-labelledby={fieldIds(`${id}-split`).name}
                aria-describedby={fieldIds(`${id}-split`).note}
              />
            </DisabledReason>
          </Field>
        </>
      )}
      {checksum && (
        <Field
          id={`${id}-sha`}
          label={t('details.sha')}
          footer={badSha && <p role="alert" id={`${id}-bad`} className="mt-1 text-xs text-destructive">{t('details.shaInvalid')}</p>}
        >
          <TextField
            id={`${id}-sha`}
            placeholder={t('details.shaPlaceholder')}
            value={value.sha256 ?? ''}
            onCommit={sha256 => set({ sha256: sha256.trim() || undefined })}
            aria-invalid={badSha}
            aria-describedby={badSha ? `${id}-bad` : undefined}
            className="font-mono placeholder:font-sans"
          />
        </Field>
      )}
    </>
  );
}
