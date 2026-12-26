import React from 'react';
import { Check, Minus } from 'lucide-react';
import { VirtualList } from '@/components/common/VirtualList';
import { cn } from '@/lib/utils';
import { locale, t } from '@/i18n';

// What things are picked from (ROADMAP, Design language).

const ROW = 'flex items-center gap-2.5 px-2.5 text-sm text-foreground select-none transition-colors hover:bg-secondary/50 outline-ring -outline-offset-2 keys:has-focus-visible:outline-2';

/** One of a list, all in view, with what tells them apart in columns. */
export function Choices<T extends string>({ options, value, onPick, onEnter, autoFocus, ...named }: {
  options: { id: T; label: string; facts?: React.ReactNode[] }[];
  value?: T;
  onPick: (id: T) => void;
  /** Enter, on the chosen one. */
  onEnter?: () => void;
  autoFocus?: boolean;
} & Pick<React.AriaAttributes, 'aria-label' | 'aria-labelledby' | 'aria-describedby'>) {
  const name = React.useId();
  return (
    <div
      role="radiogroup"
      {...named}
      onKeyDown={e => { if (e.key === 'Enter') onEnter?.(); }}
      // Eight rows; a ninth is scrolled to.
      className="max-h-58.5 w-full overflow-y-auto rounded-md border py-1"
    >
      {options.map(({ id, label, facts }) => (
        <label key={id} className={cn(ROW, 'h-7 has-checked:bg-selected')}>
          <input
            type="radio"
            name={name}
            checked={id === value}
            autoFocus={autoFocus && id === value}
            onChange={() => onPick(id)}
            className="size-4 shrink-0 appearance-none rounded-full border border-muted-foreground bg-input outline-hidden checked:border-5 checked:border-primary-fill checked:bg-white"
          />
          <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
          {facts?.map((fact, i) => <span key={i} className="min-w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{fact}</span>)}
        </label>
      ))}
    </div>
  );
}

/** `some`: only some of what it stands for. */
function Tick({ some = false, ref, ...props }: { some?: boolean; ref?: (box: HTMLInputElement | null) => void } & Omit<React.ComponentProps<'input'>, 'ref' | 'type'>) {
  return (
    <span className="relative inline-flex shrink-0">
      <input
        type="checkbox"
        ref={box => { if (box) box.indeterminate = some; ref?.(box); }}
        className="peer size-4 appearance-none rounded-sm border border-muted-foreground bg-input outline-hidden checked:border-primary-fill checked:bg-primary-fill indeterminate:border-primary-fill indeterminate:bg-primary-fill"
        {...props}
      />
      <Check className="pointer-events-none absolute inset-0.5 hidden size-3 text-primary-foreground peer-checked:block peer-indeterminate:hidden" strokeWidth={3} aria-hidden="true" />
      <Minus className="pointer-events-none absolute inset-0.5 hidden size-3 text-primary-foreground peer-indeterminate:block" strokeWidth={3} aria-hidden="true" />
    </span>
  );
}

/** Any of a list, in a box that scrolls by itself: each by itself, all at once,
 * or with Shift from the last one to this. To the keyboard it's one stop, and
 * the arrows go through it. */
export function TickList<T>({ label, items, ticked, onChange, facts, estimateSize, children }: {
  label: string;
  items: T[];
  /** Which ones, by their place in the list. */
  ticked: ReadonlySet<number>;
  onChange: (ticked: Set<number>) => void;
  /** What they come to, after how many there are. */
  facts?: React.ReactNode;
  /** How tall a row is. */
  estimateSize: number;
  children: (item: T) => React.ReactNode;
}) {
  const list = React.useRef<HTMLDivElement>(null);
  // Where the keyboard is in it. A long list only has the rows near the ones in
  // view, so it may take a moment for that one to be there.
  const [at, setAt] = React.useState(0);
  const going = React.useRef(false);
  const last = React.useRef(0);
  const all = ticked.size === items.length;

  const tick = (i: number, on: boolean, run: boolean) => {
    const next = new Set(ticked);
    const from = run ? last.current : i;
    for (let n = Math.min(from, i); n <= Math.max(from, i); n++) {
      if (on) next.add(n);
      else next.delete(n);
    }
    last.current = i;
    onChange(next);
  };

  const go = (e: React.KeyboardEvent) => {
    const end = items.length - 1;
    const by = { ArrowUp: -1, ArrowDown: 1, PageUp: -8, PageDown: 8, Home: -end, End: end }[e.key];
    if (by === undefined) return;
    e.preventDefault();
    const to = Math.min(end, Math.max(0, at + by));
    if (to === at) return;
    const box = list.current?.firstElementChild;
    if (box && e.key === 'Home') box.scrollTop = 0;
    if (box && e.key === 'End') box.scrollTop = box.scrollHeight;
    going.current = true;
    setAt(to);
  };

  return (
    <div className="min-w-0 overflow-hidden rounded-md border">
      <label className={cn(ROW, 'border-b py-1.5')}>
        <Tick checked={all} some={ticked.size > 0 && !all} onChange={() => onChange(new Set(all ? [] : items.keys()))} />
        <span className="font-medium">{t('common.selectAll')}</span>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{t('common.someOf', { some: ticked.size.toLocaleString(locale()), all: items.length.toLocaleString(locale()) })}{facts}</span>
      </label>
      <div ref={list} onKeyDown={go}>
        <VirtualList
          items={items}
          // By place: a playlist can have the same video in it twice.
          getKey={(_, i) => i}
          estimateSize={estimateSize}
          gap={0}
          scroll="self"
          role="group"
          aria-label={label}
          // Room for its scroll bar comes off the rows, so their figures are
          // always under the ones above.
          className="max-h-[min(24rem,42dvh)] overflow-y-scroll py-1"
          renderItem={(item, i) => (
            <label className={cn(ROW, 'py-1 pr-1')}>
              <Tick
                checked={ticked.has(i)}
                tabIndex={i === at ? 0 : -1}
                onFocus={() => setAt(i)}
                onChange={e => tick(i, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)}
                ref={box => {
                  if (!box || i !== at || !going.current) return;
                  going.current = false;
                  box.focus();
                }}
              />
              {children(item)}
            </label>
          )}
        />
      </div>
    </div>
  );
}

/** Any of a few, all in view. */
export function Toggles<T extends string | number>({ label, options, chosen, onChange }: {
  /** Unless the field it's in names it (`group`). */
  label?: string;
  /** `name` is what assistive tech says, when the label is short for it. */
  options: { id: T; label: string; name?: string }[];
  chosen: T[];
  /** In the order of the options. */
  onChange: (chosen: T[]) => void;
}) {
  return (
    <div role={label && 'group'} aria-label={label} className="flex w-fit flex-wrap gap-0.5 rounded-md bg-secondary p-0.5">
      {options.map(({ id, label, name }) => {
        const on = chosen.includes(id);
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            aria-label={name}
            onClick={() => onChange(options.map(o => o.id).filter(o => chosen.includes(o) !== (o === id)))}
            className={cn(
              'h-6 rounded-sm px-2 text-sm font-medium transition-colors',
              on ? 'bg-primary-fill text-primary-foreground' : 'text-secondary-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
