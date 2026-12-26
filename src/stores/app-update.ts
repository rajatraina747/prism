import { useSyncExternalStore } from 'react';
import { errorText } from '@/services/errors';
import type { IPrismService } from '@/services/types';
import { formatBytes } from '@/services/utils';
import { t } from '@/i18n';

// The app update being installed, kept outside any page. It used to live in
// the Settings page's state: leaving the page and coming back showed "Install
// Update" again, and a second click started a second download of the whole
// app beside the first. The launch-time "Update available" toast installs
// through here too, so there is one download however it was asked for.

export interface UpdateInstall {
  installing: boolean;
  downloaded: number;
  /** Bytes in the update, when the server said. */
  total: number | null;
}

const IDLE: UpdateInstall = { installing: false, downloaded: 0, total: null };

/** What the last look for a newer Prism found. */
export type UpdateCheck =
  | { state: 'idle' | 'checking' | 'latest' }
  | { state: 'available'; version?: string; notes?: string }
  | { state: 'failed'; error: string };

let state: UpdateInstall = IDLE;
let check: UpdateCheck = { state: 'idle' };
let running: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: UpdateInstall) {
  state = next;
  listeners.forEach(l => l());
}

function setCheck(next: UpdateCheck) {
  check = next;
  listeners.forEach(l => l());
}

export function getUpdateInstall(): UpdateInstall {
  return state;
}

export function subscribeUpdateInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUpdateInstall(): UpdateInstall {
  return useSyncExternalStore(subscribeUpdateInstall, getUpdateInstall, getUpdateInstall);
}

export function useUpdateCheck(): UpdateCheck {
  return useSyncExternalStore(subscribeUpdateInstall, () => check, () => check);
}

/** Look for a newer Prism. What it finds stays found: an update offered at
 * launch is in Settings too. */
export async function checkForAppUpdate(service: Pick<IPrismService, 'checkForUpdates'>): Promise<UpdateCheck> {
  setCheck({ state: 'checking' });
  try {
    const { available, version, notes, error } = await service.checkForUpdates();
    setCheck(available ? { state: 'available', version, notes } : error ? { state: 'failed', error } : { state: 'latest' });
  } catch (e) {
    setCheck({ state: 'failed', error: errorText(e).message });
  }
  return check;
}

/** Install the pending update, or join the install already running. */
export function installAppUpdate(
  install: (onProgress: (downloaded: number, total: number | null) => void) => Promise<void>,
): Promise<void> {
  if (running) return running;
  set({ installing: true, downloaded: 0, total: null });
  running = install((downloaded, total) => set({ installing: true, downloaded, total }))
    .finally(() => {
      running = null;
      set(IDLE);
    });
  return running;
}

/** "45% · 60.2 MB of 134.4 MB", or just the bytes when the size is unknown. */
export function formatUpdateProgress({ downloaded, total }: UpdateInstall): string {
  if (total && total > 0) {
    const pct = Math.min(100, Math.floor((downloaded / total) * 100));
    return t('notices.updateProgress', { pct, done: formatBytes(downloaded), total: formatBytes(total) });
  }
  return downloaded > 0 ? t('notices.updateBytes', { done: formatBytes(downloaded) }) : t('notices.updateStarting');
}
