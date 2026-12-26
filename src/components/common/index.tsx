import React from 'react';
import { useRemoteImagesAllowed } from '@/lib/remote-images';
import { useCachedThumb } from '@/lib/thumb-cache';
import { cn } from '@/lib/utils';
import { useService } from '@/services/ServiceProvider';
import { toast } from 'sonner';
import { ArrowLeft, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogFooter,
  AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { requestAdd } from '@/lib/nav-bus';
import { playAFile } from '@/lib/play';
import { t } from '@/i18n';

// ── Commit Input ──
// A text box that hands its value on when you leave it or press Enter, not on
// every keystroke; Escape puts back what was there. For values something acts
// on: a list re-parsed per keystroke ate every comma typed into it, a global
// shortcut was registered (and could grab a key system-wide) for each letter,
// and a clip range went to Rust and back per keystroke, toasting an error for
// every half-typed time (REVIEW 2026-09-28 C-11–C-13).
export function CommitInput({
  value, onCommit, onEdit, className, ...rest
}: {
  value: string;
  onCommit: (value: string) => void;
  /** What's in the box has changed, and isn't handed on yet. */
  onEdit?: (text: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown'>) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => { setDraft(value); }, [value]);
  return (
    <input
      type="text"
      {...rest}
      value={draft}
      onChange={e => { setDraft(e.target.value); onEdit?.(e.target.value); }}
      onBlur={() => { if (draft !== value) onCommit(draft); }}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { setDraft(value); onEdit?.(value); e.stopPropagation(); }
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
      onClick={() => navigate('/settings?section=privacy/legal')}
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
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open, onOpenChange, title, description, confirmLabel, destructive, onConfirm,
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className={buttonVariants({ variant: destructive ? 'danger' : 'primary' })}>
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
      <Button variant="primary" onClick={() => requestAdd()}>{t('common.empty.addLink')}</Button>
      {play && (
        <Button onClick={playAFile}>{t('common.empty.playFile')}</Button>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center py-16 text-center', className)}>
      <Icon className="mb-3 size-6 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
      <h3 className="text-base font-semibold text-foreground mb-1">{title}</h3>
      <p className="text-sm text-muted-foreground max-w-[340px] text-pretty">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

// ── Progress Bar ──
interface ProgressBarProps {
  value: number;
  className?: string;
}

export function ProgressBar({ value, className }: ProgressBarProps) {
  return (
    <div className={cn('h-0.5 w-full bg-border', className)}>
      <div
        className="h-full bg-primary transition-[width] duration-300 ease-linear"
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}

export { Panel } from './Panel';

// ── Thumbnail with graceful fallback ──
// Video thumbnails are remote (often expiring CDN) URLs — render a neutral
// placeholder when the URL is missing or fails to load, instead of the
// browser's broken-image tile.
interface ThumbProps {
  src?: string;
  className?: string;
  /** Without a picture: a word that tells it from the next (`coverText`)… */
  fallbackText?: string | null;
  /** …or, when there's none to say, what kind of thing it is. */
  fallbackIcon?: React.ReactNode;
}

export function Thumb({ src, className, fallbackText, fallbackIcon }: ThumbProps) {
  const [failed, setFailed] = React.useState(false);
  // Remote pictures bypass the proxy; with one set they aren't loaded (M6)
  // — unless Prism keeps a local copy, fetched through the proxy.
  const remoteAllowed = useRemoteImagesAllowed();
  const remote = !!src && /^https?:/i.test(src);
  const local = useCachedThumb(src);
  const shown = local ?? (remote && !remoteAllowed ? null : src);
  if (!shown || failed || local === undefined) {
    return (
      <div aria-hidden="true" className={cn('flex shrink-0 items-center justify-center rounded-sm bg-cover text-xs font-semibold text-muted-foreground', className)}>
        {fallbackText ?? fallbackIcon}
      </div>
    );
  }
  return (
    <img
      src={shown}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className={cn('shrink-0 rounded-sm bg-cover object-cover', className)}
    />
  );
}
