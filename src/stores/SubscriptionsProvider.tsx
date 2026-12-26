import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo, type ReactNode } from 'react';
import type { Subscription, PlaylistEntry, PlaylistInfo } from '@/types/models';
import { betterTitle, diffFeed, entryToDownloadItem, feedEntryAllowed, likelyFeedType, feedShowsNothingNew, youtubeVideoId } from '@/stores/subscription-check';
import { createLimiter } from '@/lib/limit';
import { useQueueActions, useSettings } from '@/stores/AppProvider';
import { useService } from '@/services/ServiceProvider';
import { mergeSubscriptions } from '@/stores/backup';
import { generateId } from '@/services/utils';
import { diagnostics } from '@/services/diagnostics';
import { errorText } from '@/services/errors';
import { toast } from 'sonner';
import { t } from '@/i18n';

/** Where a check that was asked for has got to. */
type CheckState = 'waiting' | 'checking';

interface SubscriptionActions {
  items: Subscription[];
  /** Parse the feed, seed seenUrls (only videos published after subscribing
   * are downloaded), and save. Throws if the URL can't be parsed as a feed. */
  addSubscription: (url: string) => Promise<Subscription>;
  removeSubscription: (id: string) => void;
  /** Put one back unchanged, where it was in the list. */
  restoreSubscription: (sub: Subscription, at: number) => void;
  /** Add the feeds from a backup this machine doesn't already follow. */
  importSubscriptions: (subs: Subscription[]) => void;
  toggleSubscription: (id: string) => void;
  setAudioOnly: (id: string, audioOnly: boolean) => void;
  /** Change a subscription's own options: keyword rules, category, quality, folder. */
  updateSubscription: (id: string, patch: Partial<Subscription>) => void;
  /** Check one subscription, several, or all enabled ones immediately. One
   * that is being checked already isn't checked again. */
  checkNow: (ids?: string | readonly string[]) => Promise<void>;
  /** The ones being checked now, by id. */
  checks: ReadonlyMap<string, CheckState>;
  /** The feed's newest videos, for trying rules on. Queues nothing and marks
   * nothing seen. */
  previewFeed: (sub: Subscription) => Promise<PlaylistEntry[]>;
  /** The titles a pattern matches; undefined with no pattern. Rejects with
   * the reason when it can't be read. */
  matchingTitles: (pattern: string | undefined, entries: PlaylistEntry[]) => Promise<ReadonlySet<string> | undefined>;
}

// How many newest feed entries a poll fetches. Seeding uses the same window,
// so anything that can ever appear in a future poll is already marked seen at
// subscribe time — entries below the window are older and can't re-enter it.
const POLL_WINDOW = 100;
// Subscriptions checked at once: each full check is a yt-dlp run.
const PARALLEL_CHECKS = 3;

const SubscriptionsContext = createContext<SubscriptionActions | null>(null);

export function useSubscriptions() {
  const ctx = useContext(SubscriptionsContext);
  if (!ctx) throw new Error('useSubscriptions must be used within SubscriptionsProvider');
  return ctx;
}

export function SubscriptionsProvider({ children }: { children: ReactNode }) {
  const service = useService();
  const { tryAddToQueue } = useQueueActions();
  const { preferences } = useSettings();

  const [subs, setSubs] = useState<Subscription[]>(() => service.persistence.loadSubscriptions());
  // No subscription is checked twice at once: the interval, the check at
  // startup and one by hand would each queue the same new entries.
  const checksRef = useRef(new Map<string, CheckState>());
  const [checks, setChecks] = useState<ReadonlyMap<string, CheckState>>(checksRef.current);
  const markCheck = useCallback((id: string, state?: CheckState) => {
    if (state) checksRef.current.set(id, state);
    else checksRef.current.delete(id);
    setChecks(new Map(checksRef.current));
  }, []);
  const [limitChecks] = useState(() => createLimiter(PARALLEL_CHECKS));
  // Live snapshots so the long-lived interval never works from stale closures.
  const subsRef = useRef(subs);
  subsRef.current = subs;
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;

  useEffect(() => { service.persistence.saveSubscriptions(subs); }, [subs, service]);

  // The single place that decides which fetcher a feed uses. Both return the
  // same shape, so everything downstream — the seen set, the keyword rules,
  // the category — is identical whichever one ran.
  const fetchFeed = useCallback(
    (type: 'channel' | 'rss', url: string): Promise<PlaylistInfo> =>
      type === 'rss' ? service.fetchRss(url, POLL_WINDOW) : service.parsePlaylist(url, POLL_WINDOW),
    [service],
  );

  const matchingTitles = useCallback(async (pattern: string | undefined, entries: PlaylistEntry[]) => {
    if (!pattern) return undefined;
    const titles = entries.map(e => e.title);
    const matched = await service.matchTitles(pattern, titles);
    return new Set(titles.filter((_, i) => matched[i]));
  }, [service]);

  const previewFeed = useCallback(
    async (sub: Subscription) => (await fetchFeed(sub.type ?? 'channel', sub.url)).entries,
    [fetchFeed],
  );

  /** `inFull`: without the shortcut, as a check of one by hand always is. */
  const checkOne = useCallback(async (id: string, inFull: boolean) => {
    const latest = () => subsRef.current.find(s => s.id === id);
    let sub = latest();
    if (!sub) return;
    const checkedAt = new Date().toISOString();
    try {
      // YouTube's own RSS feed first: it answers in a fraction of a
      // second, and when it shows nothing new the yt-dlp run is skipped.
      let feedIds: string[] | undefined;
      let feedTitle: string | undefined;
      if (sub.feedUrl && (sub.type ?? 'channel') === 'channel') {
        try {
          const rss = await service.fetchRss(sub.feedUrl, POLL_WINDOW);
          feedTitle = rss.title;
          // Now, not with the full check: that one may fail.
          if (betterTitle(sub.title, feedTitle) !== sub.title) {
            setSubs(prev => prev.map(s => (s.id === id ? { ...s, title: betterTitle(s.title, feedTitle) } : s)));
          }
          // The RSS feed has no picture, so one that was never looked for
          // takes a full check.
          if (!inFull && sub.picture !== undefined && feedShowsNothingNew(sub, rss.entries, new Date())) {
            setSubs(prev => prev.map(s => (s.id === id ? { ...s, lastCheckedAt: checkedAt, lastError: undefined, lastErrorCode: undefined } : s)));
            return;
          }
          feedIds = rss.entries.map(e => youtubeVideoId(e.url)).filter((id): id is string => id !== null);
        } catch {
          // The feed is only a shortcut; the full check still runs.
        }
      }
      const feed = await fetchFeed(sub.type ?? 'channel', sub.url);
      // Its options may have changed while the site answered, or it may be gone.
      sub = latest();
      if (!sub) return;
      // A broken pattern (from an edited backup, say) fails the check here,
      // before anything is marked seen.
      const diff = diffFeed(sub, feed.entries, await matchingTitles(sub.titlePattern, feed.entries));
      const { pendingUrls } = diff;
      // Refused entries still count as seen, so they aren't reconsidered
      // on every poll.
      const refused = diff.newEntries.filter(e => !feedEntryAllowed(e.url));
      if (refused.length > 0) {
        diagnostics.log('warn', `Subscription "${sub.title}": skipped ${refused.length} link(s) to a local or private address`);
      }
      const newEntries = diff.newEntries.filter(e => feedEntryAllowed(e.url));
      // What the queue turned down (a folder Prism may not write to) stays
      // unseen, so the next check tries it again.
      const turnedDown = new Set<string>();
      let addError: ReturnType<typeof errorText> | undefined;
      for (const entry of newEntries) {
        try {
          await tryAddToQueue(entryToDownloadItem(entry, sub, prefsRef.current));
        } catch (e) {
          turnedDown.add(entry.url);
          addError ??= errorText(e);
        }
      }
      const seenUrls = diff.seenUrls.filter(u => !turnedDown.has(u));
      const queued = newEntries.length - turnedDown.size;
      if (addError) {
        diagnostics.log('warn', `Subscription "${sub.title}": ${turnedDown.size} new video(s) couldn't be queued`, { error: addError.message });
      }
      if (queued > 0) {
        diagnostics.log('info', `Subscription "${sub.title}": queued ${queued} new video(s)`);
        if (prefsRef.current.notificationsEnabled) {
          toast(t('subscriptions.queued', { title: sub.title, count: queued }));
        }
      }
      if (pendingUrls.length > 0) {
        diagnostics.log('info', `Subscription "${sub.title}": ${pendingUrls.length} premiere(s) or live stream(s) waiting to air`);
      }
      setSubs(prev => prev.map(s =>
        s.id === id
          ? {
              ...s,
              seenUrls,
              pendingUrls,
              lastCheckedAt: checkedAt,
              // Absent, the next check is a full one: the quick look at the
              // RSS feed would call these videos known and skip them.
              lastFullCheckAt: addError ? undefined : checkedAt,
              lastError: addError?.message,
              // The queue refuses an item over its folder; its reasons
              // are plain text without a code.
              lastErrorCode: addError && (addError.engineCode ?? 'permission'),
              title: betterTitle(s.title, feedTitle ?? feed.title),
              picture: feed.picture ?? s.picture ?? '',
              feedUrl: s.feedUrl ?? feed.feedUrl,
              feedIds: feedIds ?? s.feedIds,
            }
          : s
      ));
    } catch (e) {
      // Rust rejects with its own error object, neither a string nor an
      // Error: every reason was shown as "Check failed".
      const { message, engineCode } = errorText(e, t('subscriptions.checkFailed'));
      diagnostics.log('warn', `Subscription check failed: ${sub?.title}`, { error: message });
      setSubs(prev => prev.map(s =>
        s.id === id ? { ...s, lastCheckedAt: checkedAt, lastError: message, lastErrorCode: engineCode } : s
      ));
    }
  }, [fetchFeed, matchingTitles, tryAddToQueue, service]);

  const runCheck = useCallback(async (only?: string | readonly string[]) => {
    const asked = typeof only === 'string' ? [only] : only;
    const targets = subsRef.current.filter(s => (asked ? asked.includes(s.id) : s.enabled) && !checksRef.current.has(s.id));
    await Promise.all(targets.map(({ id }) => {
      markCheck(id, 'waiting');
      return limitChecks(() => {
        markCheck(id, 'checking');
        return checkOne(id, !!asked);
      }).finally(() => markCheck(id));
    }));
  }, [checkOne, markCheck, limitChecks]);

  // Scheduler: one check shortly after launch, then on the configured interval.
  // It calls the latest runCheck through a ref: runCheck changes whenever the
  // categories or file name template do, and keying the timers on it re-armed
  // them on every keystroke in Settings — a full check of every feed fifteen
  // seconds after each edit (REVIEW 2026-09-28 P-10).
  const runCheckRef = useRef(runCheck);
  runCheckRef.current = runCheck;
  // Whether there are any, not how many: with the count here, each one added,
  // removed or put back had all of them checked again fifteen seconds later.
  const followsAny = subs.length > 0;
  useEffect(() => {
    if (!followsAny) return;
    const intervalMs = Math.max(5, preferences.subscriptionCheckIntervalMinutes) * 60_000;
    const startup = setTimeout(() => runCheckRef.current(), 15_000);
    const interval = setInterval(() => runCheckRef.current(), intervalMs);
    return () => {
      clearTimeout(startup);
      clearInterval(interval);
    };
  }, [followsAny, preferences.subscriptionCheckIntervalMinutes]);

  const addSubscription = useCallback(async (url: string): Promise<Subscription> => {
    const refuseTwin = (isTwin: (s: Subscription) => boolean) => {
      const twin = subsRef.current.find(isTwin);
      if (twin) throw new Error(t('subscriptions.already', { title: twin.title }));
    };
    refuseTwin(s => s.url === url);
    // Guess which kind of feed this is, then try the other one if the guess
    // was wrong — so the user pastes a URL and doesn't have to know, or care,
    // whether Prism reads it with yt-dlp or as RSS.
    const guess = likelyFeedType(url);
    let type: 'channel' | 'rss' = guess;
    let feed: PlaylistInfo;
    try {
      feed = await fetchFeed(guess, url);
    } catch (primary) {
      const other = guess === 'rss' ? 'channel' : 'rss';
      try {
        feed = await fetchFeed(other, url);
        type = other;
      } catch {
        // Report the guess's failure, not the fallback's: for a URL that looks
        // like a channel, "couldn't parse as a channel" is the useful message.
        throw primary;
      }
    }
    // The same channel under another address (a share link, its Videos tab)
    // has the same RSS feed and the same name.
    refuseTwin(s => !!feed.feedUrl && s.feedUrl === feed.feedUrl && betterTitle(s.title, feed.title) === feed.title);
    const now = new Date().toISOString();
    const sub: Subscription = {
      id: generateId(),
      url,
      type,
      title: feed.title,
      picture: feed.picture ?? '',
      addedAt: now,
      lastCheckedAt: now,
      enabled: true,
      audioOnly: false,
      seenUrls: feed.entries.map(e => e.url),
      feedUrl: feed.feedUrl,
    };
    setSubs(prev => [...prev, sub]);
    diagnostics.log('info', `Subscribed: ${sub.title} (${feed.entries.length} existing videos marked seen)`);
    return sub;
  }, [fetchFeed]);

  const removeSubscription = useCallback((id: string) => {
    setSubs(prev => prev.filter(s => s.id !== id));
  }, []);

  // Unchanged (seenUrls intact), so an undo doesn't re-download the channel's
  // back catalog.
  const restoreSubscription = useCallback((sub: Subscription, at: number) => {
    setSubs(prev => (prev.some(s => s.id === sub.id) ? prev : [...prev.slice(0, at), sub, ...prev.slice(at)]));
  }, []);

  const importSubscriptions = useCallback((incoming: Subscription[]) => {
    setSubs(prev => mergeSubscriptions(prev, incoming));
  }, []);

  const toggleSubscription = useCallback((id: string) => {
    setSubs(prev => prev.map(s => (s.id === id ? { ...s, enabled: !s.enabled } : s)));
  }, []);

  const setAudioOnly = useCallback((id: string, audioOnly: boolean) => {
    setSubs(prev => prev.map(s => (s.id === id ? { ...s, audioOnly } : s)));
  }, []);

  const updateSubscription = useCallback((id: string, patch: Partial<Subscription>) => {
    // Deliberately a patch rather than another setter per field: the rules are
    // several small options and the list would only grow.
    setSubs(prev => prev.map(s => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  const checkNow = useCallback((ids?: string | readonly string[]) => runCheck(ids), [runCheck]);

  // Memoised: a new object every render re-rendered every consumer (P-9).
  const value = useMemo(
    () => ({ items: subs, addSubscription, removeSubscription, restoreSubscription, importSubscriptions, toggleSubscription, setAudioOnly, updateSubscription, checkNow, checks, previewFeed, matchingTitles }),
    [subs, addSubscription, removeSubscription, restoreSubscription, importSubscriptions, toggleSubscription, setAudioOnly, updateSubscription, checkNow, checks, previewFeed, matchingTitles],
  );
  return (
    <SubscriptionsContext.Provider value={value}>
      {children}
    </SubscriptionsContext.Provider>
  );
}
