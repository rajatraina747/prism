import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { SubscriptionsProvider, useSubscriptions } from '../SubscriptionsProvider';
import { DEFAULT_PREFERENCES, type Subscription } from '@/types/models';
import { classifyError, type EngineErrorCode } from '@/services/errors';

const sub: Subscription = {
  id: 'c1', url: 'https://www.youtube.com/@whatabout', title: 'Playlist (286 videos)', type: 'channel',
  addedAt: '2026-09-22T00:00:00Z', enabled: true, audioOnly: false, seenUrls: [],
  feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC1',
};
const service = {
  persistence: { loadSubscriptions: () => [sub], saveSubscriptions: vi.fn() },
  fetchRss: vi.fn(),
  parsePlaylist: vi.fn(),
  matchTitles: vi.fn(),
};
const actions = { addToQueue: vi.fn() };
const settings = { preferences: DEFAULT_PREFERENCES };
vi.mock('@/services/ServiceProvider', () => ({ useService: () => service }));
vi.mock('@/stores/AppProvider', () => ({ useQueueActions: () => actions, useSettings: () => settings }));

const wrapper = ({ children }: { children: ReactNode }) => <SubscriptionsProvider>{children}</SubscriptionsProvider>;

describe('a subscription check', () => {
  beforeEach(() => vi.clearAllMocks());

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
    expect(actions.addToQueue.mock.calls.map(([i]) => i.metadata.title)).toEqual(['Episode 1']);
    expect(result.current.items[0].seenUrls).toHaveLength(2);
  });

  it('a broken pattern fails the check without queueing or marking anything seen', async () => {
    service.fetchRss.mockResolvedValue({ title: 'T', entries: [] });
    service.parsePlaylist.mockResolvedValue({ title: 'T', entries: videos });
    service.matchTitles.mockRejectedValue({ code: 'bad_pattern', summary: "Prism can't read this pattern: unclosed group", retryable: false });
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    act(() => result.current.updateSubscription('c1', { titlePattern: '(' }));
    await act(() => result.current.checkNow('c1'));
    expect(actions.addToQueue).not.toHaveBeenCalled();
    expect(result.current.items[0].seenUrls).toEqual([]);
    expect(result.current.items[0].lastError).toContain('unclosed group');
    expect(classifyError('', result.current.items[0].lastErrorCode as EngineErrorCode).suggestion).toContain('pattern');
  });

  it('a preview queues nothing and marks nothing seen', async () => {
    service.parsePlaylist.mockResolvedValue({ title: 'T', entries: videos });
    const { result } = renderHook(() => useSubscriptions(), { wrapper });
    await act(async () => { expect(await result.current.previewFeed(result.current.items[0])).toHaveLength(2); });
    expect(actions.addToQueue).not.toHaveBeenCalled();
    expect(result.current.items[0].seenUrls).toEqual([]);
  });
});
