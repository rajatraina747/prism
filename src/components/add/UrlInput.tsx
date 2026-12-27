import React, { useState, useRef, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { ClipboardPaste, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Reading } from '@/components/common/motion';
import { useService } from '@/services/ServiceProvider';
import { t } from '@/i18n';

interface UrlInputProps {
  /** What it's for, in words. Downloads' own when left out; a link dropped
   * anywhere in the window is a download, so only that one lights up for it. */
  words?: { label: string; placeholder: string; submit: string; busy: string };
  onSubmit: (url: string) => void;
  onBatchSubmit?: (urls: string[]) => void;
  isLoading?: boolean;
  /** How far along several links are, 0–1. */
  progress?: number;
  error?: string | null;
  /** What to do about `error`, shown beneath it. */
  errorHint?: string;
  /** What can fix `error` (Retry, Set browser cookies), likeliest first. */
  errorActions?: { label: string; onClick: () => void }[];
  /** Called when the user edits the URL, so a stale parse error can be dismissed. */
  onErrorClear?: () => void;
  /** Bumped by the parent once what was typed is queued: the box clears.
   * A failed lookup leaves it as it was, so Retry still has the link. */
  clearSignal?: number;
}

function extractUrls(text: string): string[] {
  return text
    .split(/[\n\r]+/)
    .map(line => line.trim())
    .filter(line => line.length > 4 && /^(https?:\/\/|magnet:\?)/i.test(line));
}

export function UrlInput({ words, onSubmit, onBatchSubmit, isLoading, progress, error, errorHint, errorActions, onErrorClear, clearSignal }: UrlInputProps) {
  const service = useService();
  const [url, setUrl] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (clearSignal) setUrl('');
  }, [clearSignal]);

  const handleSubmit = () => {
    const trimmed = url.trim();
    if (!trimmed || isLoading) return;

    // Check for multiple URLs (newline-separated)
    const urls = extractUrls(trimmed);
    if (urls.length > 1 && onBatchSubmit) {
      onBatchSubmit(urls);
      setUrl('');
    } else if (trimmed) {
      onSubmit(trimmed);
    }
  };

  const handlePaste = async () => {
    try {
      // Through the service, never navigator.clipboard: on macOS that makes
      // WebKit put up its own "Paste" bubble, and WebKit crashed the whole app
      // while drawing it (2026-12-26).
      const text = await service.readClipboard();
      if (!text.trim()) {
        inputRef.current?.focus();
        return;
      }
      const urls = extractUrls(text);
      if (urls.length > 1 && onBatchSubmit) {
        onBatchSubmit(urls);
      } else if (text.trim()) {
        setUrl(text.trim());
        onSubmit(text.trim());
        // The button that was pressed gives way to what's being read.
        inputRef.current?.focus();
      }
    } catch {
      inputRef.current?.focus();
    }
  };

  // Drops land in the window-level handler (useDropToAdd in AppShell), which
  // also takes .torrent files; this box only highlights while hovered.
  const handleDrop = useCallback(() => setIsDragOver(false), []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    // This press ends here. A question the link opens takes the focus at once,
    // and its first button was pressed by the same Enter.
    e.preventDefault();
    handleSubmit();
  };

  // Detect multi-line paste in input — just set text, don't auto-submit
  const handleInputPaste = useCallback((e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData('text/plain');
    const urls = extractUrls(text);
    if (urls.length > 1) {
      e.preventDefault();
      setUrl(text.trim());
    }
  }, []);

  return (
    <div>
      <div
        className={cn(
          'relative flex h-11 items-center gap-1.5 overflow-hidden rounded-lg border bg-input pl-4 pr-2 transition-colors focus-within:border-ring',
          isDragOver ? 'border-ring' : error && 'border-destructive',
        )}
        onDragOver={(e) => { e.preventDefault(); setIsDragOver(!words); }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
      >
        <input
          ref={inputRef}
          type="text"
          value={url}
          onChange={(e) => { setUrl(e.target.value); if (error) onErrorClear?.(); }}
          onKeyDown={handleKeyDown}
          onPaste={isLoading ? undefined : handleInputPaste}
          aria-label={words?.label ?? t('add.url.label')}
          placeholder={isDragOver ? t('add.dropHint') : words?.placeholder ?? t('add.url.placeholder')}
          className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-hidden"
          // Not disabled: that would lose the keyboard its place, and the
          // window a link opens hands the focus back to here.
          readOnly={isLoading}
        />
        {isLoading ? (
          <span role="status" className="px-2 text-sm text-muted-foreground">{words?.busy ?? t('add.url.parsing')}</span>
        ) : url.trim() ? (
          <>
            <Button variant="quiet" size="icon" aria-label={t('add.url.clear')} title={t('add.url.clear')} onClick={() => { setUrl(''); onErrorClear?.(); inputRef.current?.focus(); }}><X /></Button>
            <Button variant="primary" onClick={handleSubmit}>{words?.submit ?? t('add.url.fetch')}</Button>
          </>
        ) : (
          <Button onClick={handlePaste}><ClipboardPaste /> {t('add.paste')}</Button>
        )}
        {(isLoading || progress !== undefined) && (
          <span className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden" aria-hidden="true">
            {isLoading
              ? <Reading />
              : <span className="absolute inset-0 origin-left bg-primary transition-transform duration-300 ease-out" style={{ transform: `scaleX(${progress})` }} />}
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className="mt-2 flex items-start gap-2 px-4">
          <div className="min-w-0 flex-1 text-sm">
            <p className="wrap-break-word text-destructive">{error}</p>
            {errorHint && <p className="mt-0.5 text-muted-foreground">{errorHint}</p>}
          </div>
          {errorActions?.map(({ label, onClick }) => <Button key={label} onClick={onClick}>{label}</Button>)}
        </div>
      )}
    </div>
  );
}
