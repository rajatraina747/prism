import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { feedShowsNothingNew } from '../subscription-check';
import { SubscriptionsProvider, useSubscriptions } from '../SubscriptionsProvider';
import { DEFAULT_PREFERENCES, type DownloadItem, type PlaylistInfo, type Subscription } from '@/types/models';
import { classifyError, type EngineErrorCode } from '@/services/errors';

const sub: Subscription = {
  id: 'c1', url: 'https://www.youtube.com/@whatabout', title: 'Playlist (286 videos)', type: 'channel',
  addedAt: '2026-09-22T00:00:00Z', enabled: true, audioOnly: false, seenUrls: [],
  feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC1',
};
let saved: Subscription[] = [sub];
const service = {
  persistence: { loadSubscriptions: () => saved, saveSubscriptions: vi.fn() },
  fetchRss: vi.fn(),
  parsePlaylist: vi.fn(),
  matchTitles: vi.fn(),
};
const actions = { tryAddToQueue: vi.fn(async (_: DownloadItem) => {}) };
const settings = { preferences: DEFAULT_PREFERENCES };
vi.mock('@/services/ServiceProvider', () => ({ useService: () => service }));
vi.mock('@/stores/AppProvider', () => ({ useQueueActions: () => actions, useSettings: () => settings }));

const wrapper = ({ children }: { children: ReactNode }) => <SubscriptionsProvider>{children}</SubscriptionsProvider>;

beforeEach(() => { vi.useRealTimers(); vi.clearAllMocks(); saved = [sub]; });

describe('a subscription check', () => {

  // Regression (2026-12-23): Safari's cookies were refused, and the row said
  // only "Check failed" because the reason came as Rust's own error object.
  it('keeps the reason Rust gave, and takes the feed’s name even so', async () => {
    service.fetchRss.mockResolvedValue({ title: 'What about it!?', entries: [] });
    service.parsePlaylist.mockRejectedValue({ code: 'cookies_blocked', summary: 'Operation not permitted', retryable: false });
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    await act(() => result.current.checkNow('c1'));
    await waitFor(() => expect(result.current.items[0]).toMatchObject({
      title: 'What about it!?', lastError: 'Operation not permitted', lastErrorCode: 'cookies_blocked',
    }));

    service.parsePlaylist.mockResolvedValue({ title: 'What about it!? - Videos', entries: [] });
    await act(() => result.current.checkNow('c1'));
    await waitFor(() => expect(result.current.items[0].lastError).toBeUndefined());
    expect(result.current.items[0].lastErrorCode).toBeUndefined();
    expect(result.current.items[0].title).toBe('What about it!?');
  });

  const videos = ['Episode 1', 'Vlog'].map((title, i) => ({ url: `https://www.youtube.com/watch?v=${i}`, title, duration: 1, thumbnail: '' }));

  it('queues only titles the pattern matches', async () => {
    service.fetchRss.mockResolvedValue({ title: 'T', entries: [] });
    service.parsePlaylist.mockResolvedValue({ title: 'T', entries: videos });
    service.matchTitles.mockResolvedValue([true, false]);
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    act(() => result.current.updateSubscription('c1', { titlePattern: '^Episode' }));
    await act(() => result.current.checkNow('c1'));
    expect(service.matchTitles).toHaveBeenCalledWith('^Episode', ['Episode 1', 'Vlog']);
    expect(actions.tryAddToQueue.mock.calls.map(([i]) => i.metadata.title)).toEqual(['Episode 1']);
    expect(result.current.items[0].seenUrls).toHaveLength(2);
  });

  it('a broken pattern fails the check without queueing or marking anything seen', async () => {
    service.fetchRss.mockResolvedValue({ title: 'T', entries: [] });
    service.parsePlaylist.mockResolvedValue({ title: 'T', entries: videos });
    service.matchTitles.mockRejectedValue({ code: 'bad_pattern', summary: "Prism can't read this pattern: unclosed group", retryable: false });
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    act(() => result.current.updateSubscription('c1', { titlePattern: '(' }));
    await act(() => result.current.checkNow('c1'));
    expect(actions.tryAddToQueue).not.toHaveBeenCalled();
    expect(result.current.items[0].seenUrls).toEqual([]);
    expect(result.current.items[0].lastError).toContain('unclosed group');
    expect(classifyError('', result.current.items[0].lastErrorCode as EngineErrorCode).suggestion).toContain('pattern');
  });

  // It used to mark them seen anyway, so they were never tried again.
  it('a video the queue turns down stays unseen, says why, and is tried again', async () => {
    const feed = videos.map((v, i) => ({ ...v, url: `https://www.youtube.com/watch?v=abcdefghij${i}` }));
    service.fetchRss.mockResolvedValue({ title: 'T', entries: feed });
    service.parsePlaylist.mockResolvedValue({ title: 'T', entries: feed });
    actions.tryAddToQueue.mockRejectedValueOnce('Path is outside your home folder');
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    await act(() => result.current.checkNow('c1'));
    expect(result.current.items[0]).toMatchObject({
      seenUrls: [feed[1].url], lastError: 'Path is outside your home folder', lastErrorCode: 'permission',
    });
    // The scheduled check may skip the full one when the RSS feed looks the same.
    expect(feedShowsNothingNew(result.current.items[0], feed, new Date())).toBe(false);

    actions.tryAddToQueue.mockClear();
    await act(() => result.current.checkNow('c1'));
    expect(actions.tryAddToQueue.mock.calls.map(([i]) => i.metadata.title)).toEqual(['Episode 1']);
    expect(result.current.items[0].seenUrls).toHaveLength(2);
    expect(result.current.items[0].lastError).toBeUndefined();
  });

  // One slow feed used to hold up every other one, and their buttons.
  it('a slow feed holds up nothing but itself, and is never checked twice at once', async () => {
    saved = ['c1', 'c2'].map(id => ({ ...sub, id, url: `https://video.example/${id}`, feedUrl: undefined }));
    let answer!: (list: PlaylistInfo) => void;
    service.parsePlaylist.mockImplementation((url: string) =>
      (url.endsWith('c1') ? new Promise(resolve => { answer = resolve; }) : Promise.resolve({ title: 'T', entries: [] })));
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    let slow!: Promise<void>;
    act(() => { slow = result.current.checkNow('c1'); });
    expect([...result.current.checks]).toEqual([['c1', 'checking']]);

    await act(() => result.current.checkNow());
    expect(service.parsePlaylist).toHaveBeenCalledTimes(2);
    expect(result.current.items.map(s => !!s.lastCheckedAt)).toEqual([false, true]);
    expect([...result.current.checks.keys()]).toEqual(['c1']);

    await act(async () => { answer({ title: 'T', entries: videos }); await slow; });
    expect(actions.tryAddToQueue).toHaveBeenCalledTimes(2);
    expect(result.current.checks.size).toBe(0);
  });

  it('checks three at a time, and the rest wait their turn', async () => {
    saved = ['c1', 'c2', 'c3', 'c4'].map(id => ({ ...sub, id, feedUrl: undefined }));
    const answers: (() => void)[] = [];
    service.parsePlaylist.mockImplementation(() => new Promise(resolve => { answers.push(() => resolve({ title: 'T', entries: [] })); }));
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    let all!: Promise<void>;
    act(() => { all = result.current.checkNow(); });
    expect([...result.current.checks.values()]).toEqual(['checking', 'checking', 'checking', 'waiting']);
    await act(async () => { answers[0](); });
    expect([...result.current.checks]).toEqual([['c2', 'checking'], ['c3', 'checking'], ['c4', 'checking']]);
    await act(async () => { answers.forEach(answer => answer()); await all; });
    expect(result.current.checks.size).toBe(0);
  });

  it('goes by the options there are when the site answers, and takes nothing once unsubscribed', async () => {
    saved = ['c1', 'c2'].map(id => ({ ...sub, id, feedUrl: undefined }));
    const answers: (() => void)[] = [];
    service.parsePlaylist.mockImplementation(() => new Promise(resolve => { answers.push(() => resolve({ title: 'T', entries: videos })); }));
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    let all!: Promise<void>;
    act(() => { all = result.current.checkNow(); });
    act(() => { result.current.updateSubscription('c1', { excludeKeywords: ['vlog'] }); result.current.removeSubscription('c2'); });
    await act(async () => { answers.forEach(answer => answer()); await all; });
    expect(actions.tryAddToQueue.mock.calls.map(([i]) => i.metadata.title)).toEqual(['Episode 1']);
    expect(result.current.items.map(s => s.id)).toEqual(['c1']);
  });

  it('one from before there were pictures gets its own at the next check', async () => {
    const seen = { title: 'Talks', entries: videos.map((v, i) => ({ ...v, url: `https://www.youtube.com/watch?v=abcdefghij${i}` })) };
    saved = [{ ...sub, title: 'Talks - Videos', seenUrls: seen.entries.map(e => e.url), feedIds: ['abcdefghij0', 'abcdefghij1'], lastFullCheckAt: new Date().toISOString() }];
    service.fetchRss.mockResolvedValue(seen);
    service.parsePlaylist.mockResolvedValue(seen);
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    await act(() => result.current.checkNow());
    expect(service.parsePlaylist).toHaveBeenCalledTimes(1);
    expect(result.current.items[0]).toMatchObject({ title: 'Talks', picture: '' });

    // It has none, so a quick look at the feed is enough from now on.
    await act(() => result.current.checkNow());
    expect(service.parsePlaylist).toHaveBeenCalledTimes(1);

    service.parsePlaylist.mockResolvedValue({ ...seen, picture: 'https://pictures.example/talks.jpg' });
    await act(() => result.current.checkNow('c1'));
    expect(result.current.items[0].picture).toBe('https://pictures.example/talks.jpg');
    expect(actions.tryAddToQueue).not.toHaveBeenCalled();
  });

  it('a preview queues nothing and marks nothing seen', async () => {
    service.parsePlaylist.mockResolvedValue({ title: 'T', entries: videos });
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    await act(async () => { expect(await result.current.previewFeed(result.current.items[0])).toHaveLength(2); });
    expect(actions.tryAddToQueue).not.toHaveBeenCalled();
    expect(result.current.items[0].seenUrls).toEqual([]);
  });
});

describe('subscribing', () => {
  it('knows a channel under another address, but its Shorts are a list of their own', async () => {
    saved = [{ ...sub, title: 'Talks - Videos' }];
    service.parsePlaylist.mockResolvedValue({ title: 'Talks', entries: [], feedUrl: sub.feedUrl });
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    await act(() => expect(result.current.addSubscription('https://youtube.com/@whatabout?si=shared')).rejects.toThrow(/already subscribed/));

    service.parsePlaylist.mockResolvedValue({ title: 'Talks - Shorts', entries: [], feedUrl: sub.feedUrl, picture: 'https://pictures.example/talks.jpg' });
    await act(async () => { await result.current.addSubscription('https://www.youtube.com/@whatabout/shorts'); });
    expect(result.current.items[1]).toMatchObject({ title: 'Talks - Shorts', picture: 'https://pictures.example/talks.jpg' });
  });

  it('counts as a check of that one, and leaves the others to theirs', async () => {
    vi.useFakeTimers();
    saved = [{ ...sub, feedUrl: undefined }];
    service.parsePlaylist.mockResolvedValue({ title: 'T', entries: [] });
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(service.parsePlaylist).toHaveBeenCalledTimes(1);

    await act(async () => { await result.current.addSubscription('https://video.example/talks'); });
    expect(service.parsePlaylist).toHaveBeenCalledTimes(2);
    expect(result.current.items[1].lastCheckedAt).toBe(new Date().toISOString());
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(service.parsePlaylist).toHaveBeenCalledTimes(2);

    await act(() => vi.advanceTimersByTimeAsync(DEFAULT_PREFERENCES.subscriptionCheckIntervalMinutes * 60_000));
    expect(service.parsePlaylist).toHaveBeenCalledTimes(4);
  });

  it('an undone unsubscribe goes back where it was', () => {
    saved = ['c1', 'c2', 'c3'].map(id => ({ ...sub, id }));
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    act(() => result.current.removeSubscription('c2'));
    act(() => result.current.restoreSubscription(saved[1], 1));
    expect(result.current.items.map(s => s.id)).toEqual(['c1', 'c2', 'c3']);
  });
});
