import type { DownloadError, DownloadItem, HistoryItem, Subscription } from '@/types/models';
import { classifyError, type EngineErrorCode } from '@/services/errors';
import { siteKey } from '@/services/utils';

/** A failure older than this is history, not something to restart unasked. */
const RECENT_MS = 7 * 24 * 60 * 60_000;

/** The site an account belongs to: every YouTube address is one. */
export function signInSite(url: string): string | null {
  const host = siteKey(url);
  return host === 'youtu.be' || host?.endsWith('.youtube.com') ? 'youtube.com' : host;
}

export interface SignInFailures {
  queue: DownloadItem[];
  history: HistoryItem[];
  subscriptions: Subscription[];
  count: number;
}

/** Everything on `url`'s site that failed because Prism wasn't signed in. */
export function signInFailures({ url, includeBlocked, queue, history, subscriptions, now = Date.now() }: {
  url: string;
  /** Also what macOS refused the cookies for: only once they're known to be
   * readable, since signing in doesn't change that. */
  includeBlocked: boolean;
  queue: DownloadItem[];
  history: HistoryItem[];
  subscriptions: Subscription[];
  now?: number;
}): SignInFailures {
  const site = signInSite(url);
  const wanted = (from: string, message: string | undefined, code: EngineErrorCode | undefined) => {
    if (!site || !message || signInSite(from) !== site) return false;
    const problem = classifyError(message, code);
    return problem.category === 'auth' && (includeBlocked || problem.reason !== 'blocked');
  };
  const failed = (i: { status: string; metadata: { source: { url: string } }; error?: DownloadError }) =>
    i.status === 'failed' && wanted(i.metadata.source.url, i.error?.message, i.error?.engineCode);

  const inQueue = queue.filter(failed);
  const queued = new Set(queue.map(i => i.id));
  const inHistory = history.filter(h => failed(h) && !queued.has(h.id) && now - Date.parse(h.completedAt) < RECENT_MS);
  const subs = subscriptions.filter(s => s.enabled && wanted(s.url, s.lastError, s.lastErrorCode as EngineErrorCode | undefined));
  return { queue: inQueue, history: inHistory, subscriptions: subs, count: inQueue.length + inHistory.length + subs.length };
}
