import React from 'react';
import { useRemoteImagesAllowed } from '@/lib/remote-images';
import { useCachedThumb } from '@/lib/thumb-cache';
import type { DownloadStatus } from '@/types/models';
import { cn } from '@/lib/utils';
import { useService } from '@/services/ServiceProvider';
import { toast } from 'sonner';
import { ArrowLeft, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogFooter,
  AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { requestAdd } from '@/lib/nav-bus';
import { t } from '@/i18n';

// ── Commit Input ──
// A text box that hands its value on when you leave it or press Enter, not on
// every keystroke; Escape puts back what was there. For values something acts
// on: a list re-parsed per keystroke ate every comma typed into it, a global
// shortcut was registered (and could grab a key system-wide) for each letter,
// and a clip range went to Rust and back per keystroke, toasting an error for
// every half-typed time (REVIEW 2026-09-28 C-11–C-13).
export function CommitInput({
  value, onCommit, className, ...rest
}: {
  value: string;
  onCommit: (value: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown'>) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => { setDraft(value); }, [value]);
  return (
    <input
      type="text"
      {...rest}
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { if (draft !== value) onCommit(draft); }}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { setDraft(value); e.stopPropagation(); }
      }}
      className={className}
    />
  );
}

// ── Outbound Link ──
// Every link that leaves the app. A plain <a target="_blank"> does nothing in
// the webview — wry only opens a new window if the app installs a handler, and
// we don't — so the click is routed to the OS browser instead. It stays a real
// <a href> so it still reads (and middle-clicks) as a link in the web demo.
export function OutboundLink({
  href, children, className, title, style,
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
  title?: string;
  style?: React.CSSProperties;
}) {
  const service = useService();
  return (
    <a
      href={href}
      title={title}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      style={style}
      onClick={(e) => {
        e.preventDefault();
        service.openExternal(href).catch(() => toast.error(t('common.openLinkFailed')));
      }}
    >
      {children}
    </a>
  );
}

// ── Back to Settings ──
// About and the legal pages live under Settings. The negative margin keeps the
// text where it was while the target is 24px tall.
export function BackToSettings() {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => navigate('/settings?section=privacy')}
      className="flex items-center gap-1.5 -mt-1 py-1 mb-2 text-xs text-muted-foreground hover:text-foreground transition-colors"
    >
      <ArrowLeft className="w-3.5 h-3.5" />
      {t('about.backToSettings')}
    </button>
  );
}

// ── Confirm Dialog ──
// One-question confirmation for destructive actions. Prefer an undo toast for
// per-item actions; use this for bulk/irreversible ones (clear all, reset).
interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open, onOpenChange, title, description, confirmLabel = 'Confirm', destructive, onConfirm,
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="glass-strong max-w-sm border-border/40 bg-card/95">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-base">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-xs">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="px-4 py-2 h-auto rounded-lg bg-secondary border-0 text-xs font-medium text-secondary-foreground hover:bg-secondary/80 hover:text-secondary-foreground">
            {t('common.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className={cn(
              'px-4 py-2 h-auto rounded-lg text-xs font-semibold',
              destructive
                ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
                : 'bg-primary text-primary-foreground hover:bg-primary/90',
            )}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ── Empty State ──
interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}

/** The buttons an empty page offers: add a link, and play a file when the
 * player is there. Opens the shell's own Add sheet and file picker. */
export function EmptyActions({ play = false }: { play?: boolean }) {
  return (
    <div className="flex items-center justify-center gap-2">
      <button
        type="button"
        onClick={() => requestAdd()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
      >
        {t('common.empty.addLink')}
      </button>
      {play && (
        <button
          type="button"
          onClick={() => import('@/lib/player-window').then(({ pickAndPlay }) => pickAndPlay()).catch(() => {})}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/80 transition-colors"
        >
          {t('common.empty.playFile')}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center py-16 text-center animate-fade-in', className)}>
      <div className="mb-4 rounded-2xl bg-secondary/50 p-4">
        <Icon className="h-8 w-8 text-muted-foreground" strokeWidth={1.5} />
      </div>
      <h3 className="text-sm font-medium text-foreground mb-1">{title}</h3>
      <p className="text-xs text-muted-foreground max-w-[280px] text-pretty">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

// ── Status Badge ──
const STATUS_CONFIG: Record<DownloadStatus, { label: string; className: string }> = {
  queued: { label: t('common.status.queued'), className: 'bg-secondary text-secondary-foreground' },
  parsing: { label: t('common.status.parsing'), className: 'bg-warning/15 text-warning animate-pulse-soft' },
  ready: { label: t('common.status.ready'), className: 'bg-primary/15 text-primary' },
  downloading: { label: t('common.status.downloading'), className: 'bg-primary/15 text-primary animate-pulse-soft' },
  seeding: { label: t('common.status.seeding'), className: 'bg-success/15 text-success animate-pulse-soft' },
  paused: { label: t('common.status.paused'), className: 'bg-warning/15 text-warning' },
  completed: { label: t('common.status.completed'), className: 'bg-success/15 text-success' },
  failed: { label: t('common.status.failed'), className: 'bg-destructive/15 text-destructive' },
  canceled: { label: t('common.status.canceled'), className: 'bg-muted text-muted-foreground' },
};

export function StatusBadge({ status, converting = false }: { status: DownloadStatus; converting?: boolean }) {
  const config = STATUS_CONFIG[status];
  return (
    <span className={cn('inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium', config.className)}>
      {converting && status === 'downloading' ? t('common.status.converting') : config.label}
    </span>
  );
}

// ── Progress Bar ──
interface ProgressBarProps {
  value: number;
  className?: string;
  size?: 'sm' | 'md';
  animated?: boolean;
}

export function ProgressBar({ value, className, size = 'sm', animated = true }: ProgressBarProps) {
  const height = size === 'sm' ? 'h-1' : 'h-1.5';
  return (
    <div className={cn('w-full rounded-full bg-secondary overflow-hidden', height, className)}>
      <div
        className={cn(
          'h-full rounded-full bg-primary transition-[width] duration-300 ease-out',
          animated && value < 100 && value > 0 && 'bg-gradient-to-r from-primary to-primary/80'
        )}
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}

// ── Panel ──
interface PanelProps {
  title?: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
  style?: React.CSSProperties;
}

export function Panel({ title, children, className, action, style }: PanelProps) {
  return (
    <div className={cn('panel', className)} style={style}>
      {(title || action) && (
        <div className="flex items-center justify-between mb-3">
          {title && <span className="panel-header mb-0">{title}</span>}
          {action}
        </div>
      )}
      {children}
    </div>
  );
}

// ── Bulk action button ──
// The button used in a multi-select bar. Shared rather than defined per page:
// two copies of the same bar drift apart, and a bulk action that looks
// different on one screen reads as a different action.
export function BulkButton({ icon: Icon, label, onClick }: {
  icon: React.ElementType;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1 px-2 py-1 rounded-md bg-secondary text-xs text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.97]"
    >
      <Icon className="w-3 h-3" /> {label}
    </button>
  );
}

// ── Thumbnail with graceful fallback ──
// Video thumbnails are remote (often expiring CDN) URLs — render a neutral
// placeholder when the URL is missing or fails to load, instead of the
// browser's broken-image tile.
interface ThumbProps {
  src?: string;
  className?: string;
  fallbackIcon?: React.ReactNode;
}

export function Thumb({ src, className, fallbackIcon }: ThumbProps) {
  const [failed, setFailed] = React.useState(false);
  // Remote pictures bypass the proxy; with one set they aren't loaded (M6)
  // — unless Prism keeps a local copy, fetched through the proxy.
  const remoteAllowed = useRemoteImagesAllowed();
  const remote = !!src && /^https?:/i.test(src);
  const local = useCachedThumb(src);
  const shown = local ?? (remote && !remoteAllowed ? null : src);
  if (!shown || failed || local === undefined) {
    return (
      <div className={cn('rounded-md bg-secondary flex items-center justify-center shrink-0', className)}>
        {fallbackIcon}
      </div>
    );
  }
  return (
    <img
      src={shown}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className={cn('rounded-md object-cover bg-secondary shrink-0', className)}
    />
  );
}
