import React, { useState, useRef, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { ClipboardPaste, Link2, Loader2, AlertCircle, FileText, ListPlus } from 'lucide-react';
import { DisabledReason } from '@/components/common/DisabledReason';
import { useService } from '@/services/ServiceProvider';
import { t } from '@/i18n';

interface UrlInputProps {
  onSubmit: (url: string) => void;
  onBatchSubmit?: (urls: string[]) => void;
  isLoading?: boolean;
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
  /** The line under the box, in place of what it accepts. */
  hint?: string;
  /** Sits at the end of that line. */
  aside?: React.ReactNode;
}

function extractUrls(text: string): string[] {
  return text
    .split(/[\n\r]+/)
    .map(line => line.trim())
    .filter(line => line.length > 4 && /^(https?:\/\/|magnet:\?)/i.test(line));
}

export function UrlInput({ onSubmit, onBatchSubmit, isLoading, error, errorHint, errorActions, onErrorClear, clearSignal, hint, aside }: UrlInputProps) {
  const service = useService();
  const [url, setUrl] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (clearSignal) setUrl('');
  }, [clearSignal]);

  const handleSubmit = () => {
    const trimmed = url.trim();
    if (!trimmed) return;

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
      }
    } catch {
      inputRef.current?.focus();
    }
  };

  const handleFileRead = useCallback((file: File) => {
    if (!file.name.match(/\.(txt|text|csv|list|urls)$/i) && file.type !== 'text/plain') return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      if (!text) return;
      const urls = extractUrls(text);
      if (urls.length > 0 && onBatchSubmit) {
        onBatchSubmit(urls);
      } else if (urls.length === 1) {
        setUrl(urls[0]);
        onSubmit(urls[0]);
      }
    };
    reader.readAsText(file);
  }, [onBatchSubmit, onSubmit]);

  // Drops land in the window-level handler (useDropToAdd in AppShell), which
  // also takes .torrent files; this box only highlights while hovered.
  const handleDrop = useCallback(() => setIsDragOver(false), []);

  const handleFileInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileRead(file);
    e.target.value = '';
  }, [handleFileRead]);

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
    <div className="animate-fade-in">
      <div
        className={cn(
          'relative rounded-xl border transition-all duration-200',
          isDragOver
            ? 'border-primary/60 bg-primary/5 shadow-[0_0_0_3px_hsl(var(--primary)/0.1)]'
            : error
              ? 'border-destructive/40 bg-destructive/5'
              : 'border-border/60 bg-card/50 hover:border-border focus-within:border-primary/40 focus-within:shadow-[0_0_0_3px_hsl(var(--primary)/0.08)]'
        )}
        onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
      >
        <div className="flex items-center gap-3 px-4 py-3">
          <Link2 className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.8} />
          <input
            ref={inputRef}
            type="text"
            value={url}
            onChange={(e) => { setUrl(e.target.value); if (error) onErrorClear?.(); }}
            onKeyDown={handleKeyDown}
            onPaste={handleInputPaste}
            aria-label={t('add.url.label')}
            placeholder={t('add.url.placeholder')}
            className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-hidden"
            disabled={isLoading}
          />
          {isLoading && <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />}

          {/* Import file button */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.text,.csv,.list,.urls"
            className="hidden"
            onChange={handleFileInput}
          />
          <DisabledReason reason={isLoading ? t('add.url.waitReading') : null}>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoading}
              title={t('add.url.importFile')}
              aria-label={t('add.url.importFile')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-secondary/60 hover:bg-secondary text-xs font-medium text-secondary-foreground transition-colors active:scale-[0.97] disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
            </button>
          </DisabledReason>

          <DisabledReason reason={isLoading ? t('add.url.waitReading') : null}>
            <button
              onClick={handlePaste}
              disabled={isLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary hover:bg-secondary/80 text-xs font-medium text-secondary-foreground transition-colors active:scale-[0.97] disabled:opacity-50"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              {t('add.paste')}
            </button>
          </DisabledReason>
          <DisabledReason reason={isLoading ? t('add.url.alreadyReading') : !url.trim() ? t('add.pasteFirst') : null}>
            <button
              onClick={handleSubmit}
              disabled={isLoading || !url.trim()}
              className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-xs font-semibold text-primary-foreground transition-colors active:scale-[0.97] disabled:opacity-40"
            >
              {isLoading ? t('add.url.parsing') : t('add.url.fetch')}
            </button>
          </DisabledReason>
        </div>

        {isDragOver && (
          <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-primary/5 backdrop-blur-xs pointer-events-none">
            <div className="flex items-center gap-2">
              <ListPlus className="w-4 h-4 text-primary" />
              <span className="text-sm font-medium text-primary">{t('add.dropHint')}</span>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 mt-2.5 px-1 animate-fade-in">
          <AlertCircle className="w-3.5 h-3.5 text-destructive shrink-0 mt-px" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-destructive wrap-break-word">{error}</p>
            {errorHint && <p className="text-xs text-muted-foreground mt-0.5">{errorHint}</p>}
          </div>
          {errorActions?.map(({ label, onClick }) => (
            <button
              key={label}
              onClick={onClick}
              className="shrink-0 px-2 py-1 rounded-md bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.97]"
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <div className="mt-2.5 px-1 flex items-center justify-between gap-3">
        <p className="min-w-0 text-xs text-muted-foreground">{hint ?? t('add.url.supports')}</p>
        {aside}
      </div>
    </div>
  );
}
