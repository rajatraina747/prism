import React from 'react';
import { ArrowDownToLine, FileOutput, Magnet, MoreHorizontal, Music, X } from 'lucide-react';
import { Thumb } from '@/components/common';
import { Button } from '@/components/ui/button';
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { DownloadSettings, ListDensity, MediaMetadata } from '@/types/models';
import { Reading, Refraction } from '@/components/common/motion';
import { coverText } from '@/lib/cover-text';
import { cn } from '@/lib/utils';
import { isTorrentUrl } from '@/services';
import { t } from '@/i18n';

// What every list in the app is made of (ROADMAP, Design language).

/** An icon with a name: in the tooltip, and for assistive tech. */
export const IconButton = React.forwardRef<HTMLButtonElement, {
  icon: React.ElementType;
  label: string;
} & Omit<React.ComponentPropsWithoutRef<typeof Button>, 'children' | 'size'>>(function IconButton({ icon: Icon, label, ...props }, ref) {
  return (
    <Tooltip delayDuration={400}>
      <TooltipTrigger asChild>
        <Button ref={ref} variant="quiet" size="icon" aria-label={label} {...props}><Icon strokeWidth={1.8} /></Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">{label}</TooltipContent>
    </Tooltip>
  );
});

const COVERS = { compact: 'w-16', comfortable: 'w-24', grid: 'w-full text-2xl' };

/** A download's picture, or what stands in for one. */
export function Cover({ item: { metadata, settings, files, filePath }, size = 'comfortable' }: {
  item: { metadata: MediaMetadata; settings: DownloadSettings; files?: { name: string }[]; filePath?: string };
  size?: keyof typeof COVERS;
}) {
  const isTorrent = isTorrentUrl(metadata.source.url);
  const Kind = settings.convertPreset ? FileOutput : isTorrent ? Magnet : settings.audioOnly ? Music : ArrowDownToLine;
  return (
    <Thumb
      src={metadata.thumbnail}
      className={cn('aspect-video', COVERS[size])}
      fallbackText={coverText(metadata.title, files?.length === 1 ? files[0].name : isTorrent ? null : filePath)}
      fallbackIcon={<Kind className={size === 'grid' ? 'size-6' : 'size-4'} strokeWidth={1.5} />}
    />
  );
}

/** What can be done with a row, on one strip. Always there: a control that
 * only shows once you point at it is one nobody finds. A hairline of the page
 * between them says how many there are. */
export function Controls({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'flex min-w-0 shrink-0 items-center gap-px',
        '[&>button]:rounded-none [&>button]:bg-secondary [&>button]:text-secondary-foreground [&>button:hover]:bg-muted [&>button:hover]:text-foreground',
        // It stays lit while what it opens is open.
        '[&>button[aria-expanded=true]]:bg-muted [&>button[aria-expanded=true]]:text-foreground',
        '[&>button:first-child]:rounded-l-md [&>button:last-child]:rounded-r-md',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A few facts on one line, with dots between them. */
export function Facts({ facts }: { facts: React.ReactNode[] }) {
  return facts.filter(Boolean).map((fact, i) => (
    <React.Fragment key={i}>{i > 0 && t('common.separator')}<span>{fact}</span></React.Fragment>
  ));
}

/** How far along something is. The second a step takes is about how often
 * progress is heard, so it glides instead of jumping. */
export function Bar({ progress, moving, busy, ended }: {
  /** 0–100. */
  progress: number;
  /** Getting there now, rather than paused. */
  moving?: boolean;
  /** At work, with no telling how far along. */
  busy?: boolean;
  /** It got there just now, in front of you. */
  ended?: boolean;
}) {
  return (
    <div className="relative h-1 overflow-hidden rounded-full bg-muted">
      {ended ? <Refraction /> : busy ? <Reading /> : (
        <div
          className={cn('absolute inset-0 rounded-full transition-transform duration-1000 ease-linear', moving ? 'bg-primary' : 'bg-muted-foreground/60')}
          style={{ transform: `translateX(${Math.min(100, Math.max(0, progress)) - 100}%)` }}
        />
      )}
    </div>
  );
}

/** As tall as the picture, so more under the text moves none of the row. */
const TALL = { compact: 'min-h-9', comfortable: 'min-h-13.5' };

/** One entry in a list, without a box around it: what it is, how it's doing,
 * and what can be done with it. */
export function ListRow({ picture, title, state, bar, facts, actions, density = 'comfortable', children }: {
  picture?: React.ReactNode;
  title: string;
  /** How it's doing, in a word or two. */
  state?: React.ReactNode;
  /** Its progress, for something on its way. */
  bar?: React.ReactNode;
  /** One line under the title. */
  facts: React.ReactNode;
  actions?: React.ReactNode;
  density?: ListDensity;
  /** More about it, under all of that: a longer word beside the controls
   * leaves it as wide as it was. */
  children?: React.ReactNode;
}) {
  // Over the end of its bar, or beside what can be done about it.
  const word = state && <span className="shrink-0 text-xs font-medium tabular-nums">{state}</span>;
  return (
    <div className={cn('flex items-start gap-3', density === 'compact' ? 'py-1.5' : 'py-2.5')}>
      {picture}
      <div className="min-w-0 flex-1">
        <div className={cn('flex gap-3', TALL[density])}>
          <div className="flex min-w-0 flex-1 flex-col justify-center">
            <div className="flex items-baseline gap-4">
              <h4 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={title}>{title}</h4>
              {bar && word}
            </div>
            {bar && <div className="my-1.5 space-y-0.5">{bar}</div>}
            <div className={cn('text-xs text-muted-foreground tabular-nums', !bar && 'mt-0.5')}>{facts}</div>
          </div>
          <div className="flex shrink-0 items-center gap-3">{!bar && word}{actions}</div>
        </div>
        {children && <div className="mt-1 pb-1">{children}</div>}
      </div>
    </div>
  );
}

interface MenuAction {
  label: string;
  run: () => void;
  danger?: boolean;
  disabled?: boolean;
}
/** `null` draws a divider; ones with nothing on a side of them are dropped. */
export type MenuEntry = MenuAction | null | false | undefined;

function entries(all: MenuEntry[]): (MenuAction | null)[] {
  const some = all.filter((e): e is MenuAction | null => e === null || !!e);
  return some.filter((e, i) => e !== null || (i > 0 && some[i - 1] !== null && some.slice(i).some(x => x !== null)));
}

const danger = 'text-destructive focus:text-destructive';

/** Everything else that can be done, behind ⋯. */
export function MoreMenu({ actions, label }: { actions: MenuEntry[]; label: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" aria-label={label} title={t('common.moreActions')}>
          <MoreHorizontal strokeWidth={1.8} />
        </Button>
      </DropdownMenuTrigger>
      {/* Clicks in a portal still bubble through React to the row. */}
      <DropdownMenuContent align="end" className="min-w-52" onClick={e => e.stopPropagation()}>
        {entries(actions).map((a, i) => a === null
          ? <DropdownMenuSeparator key={i} />
          : <DropdownMenuItem key={a.label} disabled={a.disabled} onSelect={a.run} className={cn(a.danger && danger)}>{a.label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same menu, on a right-click anywhere on the row. */
export function RightClickMenu({ actions, children }: { actions: MenuEntry[]; children: React.ReactNode }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-52" onClick={e => e.stopPropagation()}>
        {entries(actions).map((a, i) => a === null
          ? <ContextMenuSeparator key={i} />
          : <ContextMenuItem key={a.label} disabled={a.disabled} onSelect={a.run} className={cn(a.danger && danger)}>{a.label}</ContextMenuItem>)}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** What can be done with the selected rows. It floats at the foot of the
 * window: above the list, it pushed every row down as it appeared. */
export function SelectionBar({ count, label, actions, onClear }: {
  count: number;
  label: string;
  actions: (MenuAction | false)[];
  onClear: () => void;
}) {
  return (
    <div role="toolbar" aria-label={label} className="sticky bottom-4 z-20 mx-auto mt-3 flex w-fit animate-rise flex-wrap items-center gap-1 rounded-lg border bg-popover p-1.5 shadow-lg">
      <span className="px-2 text-sm text-foreground tabular-nums">{t('queue.selected', { count })}</span>
      {actions.map(a => a && (
        <Button key={a.label} variant="quiet" className={cn('px-2 text-foreground', a.danger && 'text-destructive hover:text-destructive')} onClick={a.run}>{a.label}</Button>
      ))}
      <Button variant="quiet" size="icon" aria-label={t('queue.clearSelection')} title={t('queue.clearSelection')} onClick={onClear}><X /></Button>
    </div>
  );
}
