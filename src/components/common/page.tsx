import React from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { locale, t } from '@/i18n';

// What the top of every page is made of (ROADMAP, Design language).

/** The page's name, what's going on beside it, and what you can do about the
 * whole page at the end. All on one line, so nothing moves as the note changes. */
export function PageHeader({ title, note, back, children }: {
  title: string;
  note?: React.ReactNode;
  /** The way back, for a page that another one leads to. */
  back?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="mb-4 flex min-h-7 items-baseline gap-3">
      {back && <div className="shrink-0 self-center">{back}</div>}
      <h1 className="page-title shrink-0">{title}</h1>
      {note && <p className="min-w-0 truncate text-sm text-muted-foreground tabular-nums">{note}</p>}
      {children && <div className="ml-auto flex shrink-0 items-center gap-2 self-center">{children}</div>}
    </header>
  );
}

/** Tabs that narrow a list. Empty ones are left out, except the open one. */
export function FilterTabs<T extends string>({ label, tabs, value }: {
  label: string;
  tabs: { id: T; label: string; count: number }[];
  value: T;
}) {
  return (
    <TabsList aria-label={label}>
      {tabs.filter((tab, i) => i === 0 || tab.count > 0 || tab.id === value).map(tab => (
        <TabsTrigger key={tab.id} value={tab.id}>
          {tab.label}<span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{tab.count.toLocaleString(locale())}</span>
        </TabsTrigger>
      ))}
    </TabsList>
  );
}

/** One of a few, all in view: a period, a layout. */
export function Segments<T extends string | number>({ label, options, value, onPick, ...aria }: {
  label: string;
  /** With an icon, the label is its tooltip and what assistive tech says. */
  options: { id: T; label: string; icon?: React.ElementType }[];
  value: T;
  onPick: (id: T) => void;
  'aria-describedby'?: string;
}) {
  const name = React.useId();
  return (
    <div role="radiogroup" aria-label={label} {...aria} className="flex h-7 shrink-0 rounded-md bg-secondary p-0.5">
      {options.map(({ id, label, icon: Icon }) => (
        <label
          key={id}
          title={Icon && label}
          className={cn(
            'relative flex h-6 items-center rounded-sm text-sm font-medium whitespace-nowrap text-secondary-foreground transition-colors hover:text-foreground has-checked:bg-muted has-checked:text-foreground outline-ring keys:has-focus-visible:outline-2',
            Icon ? 'px-1.5' : 'px-2.5',
          )}
        >
          <input type="radio" name={name} checked={id === value} onChange={() => onPick(id)} aria-label={label} className="absolute inset-0 cursor-pointer appearance-none outline-hidden" />
          {Icon ? <Icon className="size-4" strokeWidth={1.8} aria-hidden="true" /> : label}
        </label>
      ))}
    </div>
  );
}

/** Escape empties it, and so does its button. */
export const SearchField = React.forwardRef<HTMLInputElement, {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  className?: string;
}>(function SearchField({ value, onChange, placeholder, label, className }, ref) {
  const box = React.useRef<HTMLInputElement>(null);
  React.useImperativeHandle(ref, () => box.current!);
  return (
    <label className={cn('flex h-7 items-center gap-2 rounded-md border bg-input px-2.5 focus-within:border-ring', className)}>
      <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <input
        ref={box}
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape' && value) { onChange(''); e.stopPropagation(); } }}
        placeholder={placeholder}
        aria-label={label}
        className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-hidden"
      />
      {value && (
        <button
          type="button"
          aria-label={t('common.clearSearch')}
          title={t('common.clearSearch')}
          onClick={() => { onChange(''); box.current?.focus(); }}
          className="-mr-1.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </label>
  );
});

/** Shows what's chosen; the choices are in the menu under it. */
export function PickMenu<T extends string | null>({ label, prefix, none, value, options, onPick, align = 'start', size, className, ...aria }: {
  label: string;
  /** Said before what's chosen, when that alone wouldn't say what it's for. */
  prefix?: string;
  /** Said while none of them is. */
  none?: string;
  value: T;
  options: { id: T; label: string }[];
  onPick: (id: T) => void;
  align?: 'start' | 'end';
  size?: 'sm';
  className?: string;
  'aria-describedby'?: string;
}) {
  const chosen = options.find(o => o.id === value)?.label ?? none ?? options[0]?.label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size={size} className={cn('max-w-64 pr-2', className)} aria-label={t('common.chosen', { label, value: chosen })} title={label} {...aria}>
          {prefix && <span className="text-muted-foreground">{prefix}</span>}
          <span className="truncate">{chosen}</span> <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="min-w-40">
        {options.map(o => (
          <DropdownMenuCheckboxItem key={o.id ?? ''} checked={o.id === value} onSelect={() => onPick(o.id)}>{o.label}</DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
