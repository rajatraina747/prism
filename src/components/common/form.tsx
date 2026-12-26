import React from 'react';
import { CircleHelp, FolderOpen } from 'lucide-react';
import { CommitInput } from '@/components/common';
import { Reading } from '@/components/common/motion';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useService } from '@/services/ServiceProvider';
import type { IPrismService } from '@/services/types';
import { t } from '@/i18n';

// What a list of options is made of (ROADMAP, Design language).

/** Names down the left and what sets them beside it, so either can be read
 * straight down. */
export function Fields({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('grid grid-cols-[8.5rem_minmax(0,1fr)] items-start gap-x-4 gap-y-2 text-muted-foreground', className)} {...props} />;
}

export interface FieldProps {
  /** Without a name it's more about the one above. */
  label?: string;
  /** It turns the rest of its group on, and names it. */
  heading?: boolean;
  /** The box or switch it names. A menu or a button has a name of its own. */
  id?: string;
  /** Several things set it, and it names them all. */
  group?: boolean;
  /** A term in the name, and what it means. */
  help?: { term: string; text: string };
  /** What it does, in smaller words. `noteId` is for a menu to point at it. */
  note?: React.ReactNode;
  noteId?: string;
  /** The note goes beside what sets it, which is as small as a switch. */
  beside?: boolean;
  /** What setting it leads to. Last, so nothing above it moves. */
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function Field({ label, heading, id, group, help, note, noteId, beside, footer, children }: FieldProps) {
  const own = React.useId();
  const ids = fieldIds(id ?? own);
  const describes = noteId ?? ids.note;
  const Name = heading ? 'h2' : 'span';
  return (
    <>
      {label && (
        <div className="flex items-start gap-1 py-1.25 text-sm">
          <Name id={ids.name} className={cn(heading && 'font-semibold')}>{id ? <label htmlFor={id}>{label}</label> : label}</Name>
          {help && <HelpTip {...help} />}
        </div>
      )}
      <div
        className="col-start-2 min-w-0"
        {...group && { role: 'group', 'aria-labelledby': ids.name, 'aria-describedby': note ? describes : undefined }}
      >
        <div className={cn(beside && 'flex items-start gap-2.5 py-1.5')}>
          {beside ? children : <div className="flex min-w-0 items-center gap-2">{children}</div>}
          {note && <p id={describes} className={cn('max-w-lg text-xs text-pretty text-muted-foreground', !beside && 'mt-1')}>{note}</p>}
        </div>
        {footer}
      </div>
    </>
  );
}

/** What a field's name and note are called, for what sets it to point at. */
export function fieldIds(id: string) {
  return { name: `${id}-name`, note: `${id}-note` };
}

/** What a term of art means. */
function HelpTip({ term, text }: { term: string; text: string }) {
  // A click would close it again.
  const stay = (e: React.SyntheticEvent) => e.preventDefault();
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={t('common.whatIs', { term })}
          onPointerDown={stay}
          onClick={stay}
          className="-my-0.75 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
        >
          <CircleHelp className="size-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">{text}</TooltipContent>
    </Tooltip>
  );
}

const BOX = 'min-w-0 text-ellipsis rounded-md border bg-input px-2.5 text-sm text-foreground outline-hidden focus:border-ring aria-invalid:border-destructive';
const AS_TYPED = { spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off', autoComplete: 'off' };

/** A box to type in. What's typed counts once you leave it, or on Enter. */
export function TextField({ className, ...props }: React.ComponentProps<typeof CommitInput>) {
  return <CommitInput {...AS_TYPED} {...props} className={cn(BOX, 'h-7 w-full', className)} />;
}

/** A box for a number, which is kept between `min` and `max`, and whole unless
 * it goes up by less than one. A step of its arrows counts at once; what's
 * typed counts once you leave it, or on Enter. */
export function NumberField({ value, onCommit, min, max, step = 1, className, ...props }: {
  value: number;
  onCommit: (value: number) => void;
  min: number;
  max: number;
  step?: number;
} & Omit<React.ComponentProps<'input'>, 'value' | 'min' | 'max' | 'step' | 'type' | 'onChange' | 'onBlur' | 'onKeyDown'>) {
  const [draft, setDraft] = React.useState(String(value));
  React.useEffect(() => { setDraft(String(value)); }, [value]);
  const commit = (text: string) => {
    const typed = text.trim() === '' ? NaN : Number(text);
    const kept = step < 1 ? typed : Math.round(typed);
    const next = Number.isFinite(kept) ? Math.min(max, Math.max(min, kept)) : value;
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <input
      type="number"
      {...props}
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={e => {
        setDraft(e.target.value);
        if (!(e.nativeEvent as InputEvent).inputType) commit(e.target.value);
      }}
      onBlur={() => commit(draft)}
      onKeyDown={e => {
        if (e.key === 'Enter') commit(draft);
        if (e.key === 'Escape') { setDraft(String(value)); e.stopPropagation(); }
      }}
      className={cn(BOX, 'h-7 w-20 tabular-nums', className)}
    />
  );
}

/** A box for a list, one to a line, as tall as what's in it. It counts once
 * you leave it. */
export function LinesField({ value, onCommit, className, ...props }: {
  value: string;
  onCommit: (value: string) => void;
} & Omit<React.ComponentProps<'textarea'>, 'value' | 'rows' | 'onChange' | 'onBlur' | 'onKeyDown'>) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => { setDraft(value); }, [value]);
  return (
    <textarea
      {...AS_TYPED}
      {...props}
      rows={Math.min(10, Math.max(3, draft.split('\n').length))}
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { if (draft !== value) onCommit(draft); }}
      onKeyDown={e => { if (e.key === 'Escape') { setDraft(value); e.stopPropagation(); } }}
      className={cn(BOX, 'block w-full resize-none py-1.25', className)}
    />
  );
}

/** A folder, and the way to another. */
export function FolderField({ label, path, purpose, onPick }: {
  /** What it's for. */
  label: string;
  /** Where it is, or what to say while there's none. */
  path: string;
  purpose?: Parameters<IPrismService['pickDirectory']>[0];
  onPick: (path: string) => void;
}) {
  const service = useService();
  const choose = async () => {
    const dir = await service.pickDirectory(purpose).catch(() => null);
    if (dir) onPick(dir);
  };
  return (
    <Button
      className="max-w-full min-w-0 shrink"
      aria-label={t('common.chosen', { label, value: path })}
      title={`${t('common.chooseFolder')}\n${path}`}
      onClick={() => void choose()}
    >
      <FolderOpen /> <span className="truncate">{path}</span>
    </Button>
  );
}

/** A button for something that takes a while. It stays a button while it's at
 * work, so the keyboard doesn't lose its place, and as wide as it was. */
export function BusyButton({ busy, onClick, className, children, ...props }: ButtonProps & { busy: boolean }) {
  return (
    <Button aria-disabled={busy || undefined} onClick={busy ? undefined : onClick} className={cn('relative overflow-hidden', className)} {...props}>
      {children}
      {busy && <span className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden"><Reading /></span>}
    </Button>
  );
}
