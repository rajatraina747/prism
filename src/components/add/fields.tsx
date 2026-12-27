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
import { formatDuration } from '@/services/utils';
import { countAddOptions } from '@/stores/build-item';
import { normalizeSha256 } from '@/stores/checksum';
import { COMPLETION_CHOICES } from '@/stores/completion';
import { trimProblem } from '@/stores/convert';
import type { AddOptions, PostCompletionAction } from '@/types/models';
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
export function StartField({ value, onChange, ways = ['now', 'time', 'hand'] }: Options & { ways?: ('now' | 'time' | 'hand')[] }) {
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
        options={ways.map(id => ({ id, label: t(`options.start.${id}`) }))}
        value={how}
        onPick={id => onChange(changed(value, { hold: id === 'hand' || undefined, startAt: id === 'time' ? nextHour() : undefined }))}
      />
    </Field>
  );
}

/** The rest, behind a button that says how much of it is set. It opens by
 * itself when a preset sets something in it, rather than change it unseen. */
export function MoreOptions({ value, onChange, clip, duration, checksum, speedHint, others = 0, children }: Options & {
  /** One video: a clip of it, or a file for each chapter. */
  clip?: boolean;
  /** How long that is, in seconds. */
  duration?: number;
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
          <Rest value={value} onChange={onChange} clip={clip} duration={duration} checksum={checksum} speedHint={speedHint} />
          {open === 'hand' && <div ref={bringIntoView} className="-mt-2" />}
        </>
      )}
    </>
  );
}

function Rest({ value, onChange, clip, duration, checksum, speedHint }: React.ComponentProps<typeof MoreOptions>) {
  const set = (patch: Partial<AddOptions>) => onChange(changed(value, patch));
  return (
    <>
      <FinishField value={value.whenComplete} onChange={whenComplete => set({ whenComplete })} />
      <LimitField mbps={value.speedLimitMBps} without={speedHint ?? t('options.speedDefault')} onChange={speedLimitMBps => set({ speedLimitMBps })} />
      {clip && <ClipFields value={value} duration={duration} onChange={set} />}
      {checksum && <ChecksumField value={value.sha256} onChange={sha256 => set({ sha256 })} />}
    </>
  );
}

/** What happens once it's there. */
export function FinishField({ value, onChange }: { value?: PostCompletionAction; onChange: (value?: PostCompletionAction) => void }) {
  const label = t('details.whenFinishes');
  return (
    <Field label={label}>
      <PickMenu
        label={label}
        value={value ?? null}
        options={[{ id: null, label: t('details.finish.default') }, ...COMPLETION_CHOICES]}
        onPick={action => onChange(action ?? undefined)}
      />
    </Field>
  );
}

/** The most it may use, in MB/s. */
export function LimitField({ mbps, without, onChange }: {
  mbps?: number;
  /** What goes while there's none of its own, when that isn't no limit at all. */
  without?: string;
  onChange: (mbps?: number) => void;
}) {
  return (
    <Field label={t('options.speed')}>
      <NumberField
        optional
        aria-label={t('options.speedLabel')}
        value={mbps}
        onCommit={onChange}
        min={0}
        max={10000}
        step={0.5}
        placeholder={without ?? t('details.noLimit')}
        className="w-28"
      />
      <span className="text-sm">{t(without ? 'options.speedUnit' : 'settings.speed.mbps')}</span>
    </Field>
  );
}

type Clip = Pick<AddOptions, 'clipStart' | 'clipEnd' | 'splitChapters'>;

/** Part of a video, or a file for each of its chapters. */
export function ClipFields({ value, duration, onChange }: {
  value: Clip;
  /** How long the whole of it is, in seconds, when that's known. */
  duration?: number;
  onChange: (patch: Clip) => void;
}) {
  const id = React.useId();
  const clipped = !!value.clipStart || !!value.clipEnd;
  const problem = trimProblem(value.clipStart, value.clipEnd, duration);
  const box = (end: 'clipStart' | 'clipEnd', label: string, placeholder: string, bad: boolean) => (
    <TextField
      aria-label={label}
      aria-invalid={bad}
      aria-describedby={bad ? `${id}-bad` : undefined}
      placeholder={placeholder}
      value={value[end] ?? ''}
      onCommit={at => onChange({ [end]: at.trim() || undefined })}
      className="w-18"
    />
  );
  return (
    <>
      <Field label={t('details.clip')} footer={problem && <Bad id={`${id}-bad`}>{t(`convert.trimProblem.${problem}`)}</Bad>}>
        <div className="flex flex-wrap items-center gap-2">
          {box('clipStart', t('details.clipFrom'), t('options.from'), problem === 'start' || problem === 'beyond')}
          –
          {box('clipEnd', t('details.clipTo'), t('options.to'), problem === 'end' || problem === 'order')}
          <span className="text-sm tabular-nums">{duration ? t('convert.of', { duration: formatDuration(duration) }) : t('details.clipExample')}</span>
        </div>
      </Field>
      <Field id={`${id}-split`} label={t('details.splitChapters')} note={t('details.splitHint')} beside>
        <DisabledReason reason={clipped ? t('options.notWithClip') : null}>
          <Switch
            id={`${id}-split`}
            checked={!!value.splitChapters && !clipped}
            disabled={clipped}
            onChange={on => onChange({ splitChapters: on || undefined })}
            aria-labelledby={fieldIds(`${id}-split`).name}
            aria-describedby={fieldIds(`${id}-split`).note}
          />
        </DisabledReason>
      </Field>
    </>
  );
}

/** What a file has to match once it's here. */
export function ChecksumField({ value, onChange }: { value?: string; onChange: (value?: string) => void }) {
  const id = React.useId();
  const bad = !!value && normalizeSha256(value) === null;
  return (
    <Field id={id} label={t('details.sha')} footer={bad && <Bad id={`${id}-bad`}>{t('details.shaInvalid')}</Bad>}>
      <TextField
        id={id}
        placeholder={t('details.shaPlaceholder')}
        value={value ?? ''}
        onCommit={sha256 => onChange(sha256.trim() || undefined)}
        aria-invalid={bad}
        aria-describedby={bad ? `${id}-bad` : undefined}
        className="font-mono placeholder:font-sans"
      />
    </Field>
  );
}

/** Why what's in the box above can't be used. */
function Bad({ id, children }: { id: string; children: React.ReactNode }) {
  return <p role="alert" id={id} className="mt-1 text-xs text-destructive">{children}</p>;
}
