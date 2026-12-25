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

interface SubscriptionActions {
  items: Subscription[];
  /** Parse the feed, seed seenUrls (only videos published after subscribing
   * are downloaded), and save. Throws if the URL can't be parsed as a feed. */
  addSubscription: (url: string) => Promise<Subscription>;
  removeSubscription: (id: string) => void;
  restoreSubscription: (sub: Subscription) => void;
  /** Add the feeds from a backup this machine doesn't already follow. */
  importSubscriptions: (subs: Subscription[]) => void;
  toggleSubscription: (id: string) => void;
  setAudioOnly: (id: string, audioOnly: boolean) => void;
  /** Change a subscription's own options: keyword rules, category, quality, folder. */
  updateSubscription: (id: string, patch: Partial<Subscription>) => void;
  /** Check one subscription, several, or all enabled ones immediately. */
  checkNow: (ids?: string | readonly string[]) => Promise<void>;
  checking: boolean;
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
  const [checking, setChecking] = useState(false);
  // Serializes checks: the interval tick, manual checkNow, and startup check
  // must not overlap or a slow feed would double-enqueue its new entries.
  const checkingRef = useRef(false);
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

  const runCheck = useCallback(async (only?: string | readonly string[]) => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    try {
      const targets = subsRef.current.filter(s => (only ? (typeof only === 'string' ? s.id === only : only.includes(s.id)) : s.enabled));
      const limit = createLimiter(PARALLEL_CHECKS);
      const checkOne = async (sub: Subscription) => {
        const checkedAt = new Date().toISOString();
        try {
          // YouTube's own RSS feed first: it answers in a fraction of a
          // second, and when it shows nothing new the yt-dlp run is skipped.
          // A check by hand always runs in full.
          let feedIds: string[] | undefined;
          let feedTitle: string | undefined;
          if (sub.feedUrl && (sub.type ?? 'channel') === 'channel') {
            try {
              const rss = await service.fetchRss(sub.feedUrl, POLL_WINDOW);
              feedTitle = rss.title;
              // Now, not with the full check: that one may fail.
              if (betterTitle(sub.title, feedTitle) !== sub.title) {
                setSubs(prev => prev.map(s => (s.id === sub.id ? { ...s, title: betterTitle(s.title, feedTitle) } : s)));
              }
              if (!only && feedShowsNothingNew(sub, rss.entries, new Date())) {
                setSubs(prev => prev.map(s => (s.id === sub.id ? { ...s, lastCheckedAt: checkedAt, lastError: undefined, lastErrorCode: undefined } : s)));
                return;
              }
              feedIds = rss.entries.map(e => youtubeVideoId(e.url)).filter((id): id is string => id !== null);
            } catch {
              // The feed is only a shortcut; the full check still runs.
            }
          }
          const feed = await fetchFeed(sub.type ?? 'channel', sub.url);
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
            s.id === sub.id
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
                  feedUrl: s.feedUrl ?? feed.feedUrl,
                  feedIds: feedIds ?? s.feedIds,
                }
              : s
          ));
        } catch (e) {
          // Rust rejects with its own error object, neither a string nor an
          // Error: every reason was shown as "Check failed".
          const { message, engineCode } = errorText(e, t('subscriptions.checkFailed'));
          diagnostics.log('warn', `Subscription check failed: ${sub.title}`, { error: message });
          setSubs(prev => prev.map(s =>
            s.id === sub.id ? { ...s, lastCheckedAt: checkedAt, lastError: message, lastErrorCode: engineCode } : s
          ));
        }
      };
      await Promise.all(targets.map(sub => limit(() => checkOne(sub))));
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }, [fetchFeed, matchingTitles, tryAddToQueue, service]);

  // Scheduler: one check shortly after launch, then on the configured interval.
  // It calls the latest runCheck through a ref: runCheck changes whenever the
  // categories or file name template do, and keying the timers on it re-armed
  // them on every keystroke in Settings — a full check of every feed fifteen
  // seconds after each edit (REVIEW 2026-09-28 P-10).
  const runCheckRef = useRef(runCheck);
  runCheckRef.current = runCheck;
  useEffect(() => {
    if (subs.length === 0) return;
    const intervalMs = Math.max(5, preferences.subscriptionCheckIntervalMinutes) * 60_000;
    const startup = setTimeout(() => runCheckRef.current(), 15_000);
    const interval = setInterval(() => runCheckRef.current(), intervalMs);
    return () => {
      clearTimeout(startup);
      clearInterval(interval);
    };
  }, [subs.length, preferences.subscriptionCheckIntervalMinutes]);

  const addSubscription = useCallback(async (url: string): Promise<Subscription> => {
    if (subsRef.current.some(s => s.url === url)) {
      throw new Error('Already subscribed to this URL');
    }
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
    const sub: Subscription = {
      id: generateId(),
      url,
      type,
      title: feed.title,
      addedAt: new Date().toISOString(),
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

  // Put back a just-removed subscription unchanged (seenUrls intact), so an
  // undo doesn't re-download the channel's back catalog.
  const restoreSubscription = useCallback((sub: Subscription) => {
    setSubs(prev => (prev.some(s => s.id === sub.id) ? prev : [...prev, sub]));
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
    () => ({ items: subs, addSubscription, removeSubscription, restoreSubscription, importSubscriptions, toggleSubscription, setAudioOnly, updateSubscription, checkNow, checking, previewFeed, matchingTitles }),
    [subs, addSubscription, removeSubscription, restoreSubscription, importSubscriptions, toggleSubscription, setAudioOnly, updateSubscription, checkNow, checking, previewFeed, matchingTitles],
  );
  return (
    <SubscriptionsContext.Provider value={value}>
      {children}
    </SubscriptionsContext.Provider>
  );
}
