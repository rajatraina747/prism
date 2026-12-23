import { useEffect } from 'react';

// Saves waiting out their debounce. Quitting used to drop them: a setting
// changed just before ⌘Q never reached the disk. Now Rust asks the page to
// save before it exits (`save-now`, lifecycle.rs), and so does an update.
const pending = new Set<() => void>();

/** Run every waiting save now. */
export function flushSaves(): void {
  for (const run of [...pending]) run();
}

// A reload or a closed tab (the web demo) has no Rust to ask.
if (typeof window !== 'undefined') window.addEventListener('pagehide', flushSaves);

/** Save `value` once it has stopped changing for `ms`. `save` must keep its
 * identity between renders. */
export function useDebouncedSave<T>(value: T, save: (value: T) => void, ms = 300): void {
  useEffect(() => {
    const run = () => {
      clearTimeout(timer);
      pending.delete(run);
      save(value);
    };
    const timer = setTimeout(run, ms);
    pending.add(run);
    return () => {
      clearTimeout(timer);
      pending.delete(run);
    };
  }, [value, save, ms]);
}
