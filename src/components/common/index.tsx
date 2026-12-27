import React from 'react';
import { useRemoteImagesAllowed } from '@/lib/remote-images';
import { useCachedThumb } from '@/lib/thumb-cache';
import { cn } from '@/lib/utils';
import { useService } from '@/services/ServiceProvider';
import { toast } from 'sonner';
import { type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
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

const LINK = 'text-foreground underline decoration-muted-foreground underline-offset-3 transition-colors hover:decoration-foreground';

/** A link among words, to a page of Prism's (`to`) or one outside it (`href`).
 * Underlined, as it's nothing but words. */
export function TextLink({ className, ...link }: { children: React.ReactNode; className?: string; title?: string } & ({ to: string } | { href: string })) {
  const look = cn(LINK, className);
  return 'to' in link ? <Link {...link} className={look} /> : <OutboundLink {...link} className={look} />;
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
  /** It's all there is on the page: in the middle of it, and its title. */
  page?: boolean;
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

export function EmptyState({ icon: Icon, title, description, action, page, className }: EmptyStateProps) {
  const Title = page ? 'h1' : 'h3';
  return (
    <div className={cn('flex flex-col items-center justify-center py-16 text-center', page && 'min-h-full', className)}>
      <Icon className="mb-3 size-6 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
      <Title className="text-base font-semibold text-foreground mb-1">{title}</Title>
      <p className="text-sm text-muted-foreground max-w-[340px] text-pretty">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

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
