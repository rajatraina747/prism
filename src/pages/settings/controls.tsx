import { SettingsQuery, SettingsGroupTitle, matchesQuery } from './query';
import React from 'react';
import type { StorageSummary } from '@/services/types';
import { CommitInput } from '@/components/common';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { ChevronRight, ChevronDown, HelpCircle } from 'lucide-react';
import { t, locale } from '@/i18n';


// ── Accessible setting rows ──
// Every control inside a SettingRow is labelled by the row's label and
// described by its description, so assistive tech announces "Listen port,
// 4240, Incoming peer connections use this port" instead of "4240".

const RowIds = React.createContext<{ labelId: string; descId?: string } | null>(null);

function useRowA11y() {
  const ids = React.useContext(RowIds);
  return ids ? { 'aria-labelledby': ids.labelId, 'aria-describedby': ids.descId } : {};
}

/** A small (?) that explains a term of art in place. */
export function HelpTip({ term, text }: { term: string; text: string }) {
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={t('settings.whatIs', { term })}
          className="inline-flex text-muted-foreground hover:text-muted-foreground focus-visible:text-foreground transition-colors"
        >
          <HelpCircle className="w-3 h-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">{text}</TooltipContent>
    </Tooltip>
  );
}

/** Bring torrents over from qBittorrent or Transmission (client_import.rs). */
export function SettingRow({ label, description, help, footer, children }: {
  label: string;
  description?: string;
  /** [term, explanation] for jargon in the label. */
  help?: [string, string];
  /** Full width under the row, for what the control leads to. */
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = React.useId();
  const query = React.useContext(SettingsQuery);
  const group = React.useContext(SettingsGroupTitle);
  const labelId = `${id}-label`;
  const descId = description ? `${id}-desc` : undefined;
  if (!matchesQuery(query, label, description, help?.[0], help?.[1], group)) return null;
  const row = (
    <div data-setting-row className="flex items-center justify-between py-2.5 min-h-[40px]">
      <div className="flex-1 min-w-0 mr-4">
        <p className="text-xs font-medium text-foreground flex items-center gap-1.5">
          <span id={labelId}>{label}</span>
          {help && <HelpTip term={help[0]} text={help[1]} />}
        </p>
        {description && <p id={descId} className="text-xs text-muted-foreground mt-0.5">{description}</p>}
      </div>
      <div className="shrink-0">
        <RowIds.Provider value={{ labelId, descId }}>{children}</RowIds.Provider>
      </div>
    </div>
  );
  return footer ? <div>{row}{footer}</div> : row;
}

export function SettingGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    // A group with no matching rows hides while searching.
    <section aria-label={title} className="pt-3 first:pt-0 [&:not(:has([data-setting-row]))]:hidden">
      <h3 className="panel-header mb-1">{title}</h3>
      <div className="divide-y divide-border/30">
        <SettingsGroupTitle.Provider value={title}>{children}</SettingsGroupTitle.Provider>
      </div>
    </section>
  );
}

/** Progressive disclosure for settings most people never need. */
export function Advanced({ children }: { children: React.ReactNode }) {
  const [openState, setOpen] = React.useState(false);
  // Searching looks inside advanced settings too.
  const query = React.useContext(SettingsQuery);
  const open = openState || query.trim() !== '';
  const id = React.useId();
  return (
    <div className="pt-3">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-controls={id}
        className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
      >
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        {open ? t('settings.advanced.hide') : t('settings.advanced.show')}
      </button>
      {open && <div id={id} className="mt-1">{children}</div>}
    </div>
  );
}

export function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const a11y = useRowA11y();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      {...a11y}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative w-9 h-5 rounded-full transition-colors duration-200 active:scale-[0.95]',
        checked ? 'bg-primary' : 'bg-muted'
      )}
    >
      <div className={cn(
        'absolute top-0.5 w-4 h-4 rounded-full bg-foreground transition-transform duration-200',
        checked ? 'translate-x-4' : 'translate-x-0.5'
      )} />
    </button>
  );
}

/** What the download folder is holding, above the setting that chooses it.
 *
 * The loader is passed in rather than the service: this sits outside the
 * Settings component, so reaching for a `service` from here would bind to
 * something that isn't in scope. */
export function StorageTile({ folder, load }: { folder: string; load: () => Promise<StorageSummary> }) {
  const [summary, setSummary] = React.useState<StorageSummary | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    setSummary(null);
    setFailed(false);
    load()
      .then(s => { if (!cancelled) setSummary(s); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
    // `load` closes over the folder, which is the only thing that changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder]);

  const size = (bytes: number) => {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let n = bytes, i = 0;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
  };

  return (
    <div className="mb-3 px-3 py-2.5 rounded-xl bg-secondary/30 border border-border/20">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs text-muted-foreground">{t('settings.folder.inThisFolder')}</span>
        {failed ? (
          <span className="text-xs text-muted-foreground">{t('settings.folder.unreadable')}</span>
        ) : summary ? (
          <span className="text-xs text-foreground tabular-nums">
            {t(summary.partial ? 'settings.folder.summaryAtLeast' : 'settings.folder.summary', { size: size(summary.bytes), count: summary.files, files: summary.files.toLocaleString(locale()) })}
            <span className="text-muted-foreground">{t('settings.folder.free', { size: size(summary.freeBytes) })}</span>
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">{t('settings.folder.measuring')}</span>
        )}
      </div>
      {summary?.partial && (
        <p className="text-xs text-muted-foreground/80 mt-0.5">
          {t('settings.folder.partial')}
        </p>
      )}
    </div>
  );
}

export function Select<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const a11y = useRowA11y();
  return (
    <select
      value={value}
      {...a11y}
      onChange={e => onChange(e.target.value as T)}
      className="px-2.5 py-1.5 rounded-md bg-input border border-border/40 text-xs text-foreground outline-hidden cursor-pointer"
    >
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** Numeric field that keeps what you type (so "1." and "" are allowed mid-edit)
 * and clamps to [min, max] when you leave it. */
export function NumberInput({ value, onChange, min, max, step, unit }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; unit?: string;
}) {
  const a11y = useRowA11y();
  const [text, setText] = React.useState(String(value));
  const focused = React.useRef(false);
  React.useEffect(() => { if (!focused.current) setText(String(value)); }, [value]);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  return (
    <div className="flex items-center gap-1.5">
      <input
        type="number"
        inputMode={step && step < 1 ? 'decimal' : 'numeric'}
        value={text}
        {...a11y}
        onFocus={() => { focused.current = true; }}
        onChange={e => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(n);
        }}
        onBlur={() => {
          focused.current = false;
          const n = Number(text);
          const next = text.trim() === '' || !Number.isFinite(n) ? clamp(value) : clamp(n);
          onChange(next);
          setText(String(next));
        }}
        min={min}
        max={max}
        step={step}
        className="w-20 px-2.5 py-1.5 rounded-md bg-input border border-border/40 text-xs text-foreground outline-hidden tabular-nums text-right"
      />
      {unit && <span className="text-xs text-muted-foreground" aria-hidden="true">{unit}</span>}
    </div>
  );
}

export function TextInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const a11y = useRowA11y();
  return (
    <CommitInput
      value={value}
      {...a11y}
      onCommit={onChange}
      placeholder={placeholder}
      spellCheck={false}
      autoComplete="off"
      className="w-56 px-2.5 py-1.5 rounded-md bg-input border border-border/40 text-xs text-foreground outline-hidden font-mono placeholder:text-muted-foreground"
    />
  );
}

