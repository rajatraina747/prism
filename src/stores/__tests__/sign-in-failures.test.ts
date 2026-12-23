import { describe, it, expect } from 'vitest';
import { signInFailures, signInSite } from '../sign-in-failures';
import type { DownloadItem, HistoryItem, Subscription } from '@/types/models';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const YT = 'https://www.youtube.com/watch?v=a';
const row = (id: string, url: string, engineCode: string, over = {}) => ({
  id, status: 'failed', metadata: { title: id, source: { url } }, settings: {},
  error: { message: 'failed', engineCode }, completedAt: '2026-12-22T12:00:00Z', ...over,
});
const sub = (id: string, code?: string, over = {}) =>
  ({ id, url: 'https://www.youtube.com/@c', enabled: true, lastError: code && 'failed', lastErrorCode: code, ...over }) as Subscription;

const find = (includeBlocked: boolean, queue: unknown[], history: unknown[] = [], subscriptions: Subscription[] = []) => {
  const f = signInFailures({ url: 'https://www.youtube.com/', includeBlocked, queue: queue as DownloadItem[], history: history as HistoryItem[], subscriptions, now: NOW });
  expect(f.count).toBe(f.queue.length + f.history.length + f.subscriptions.length);
  return [...f.queue, ...f.history, ...f.subscriptions].map(i => i.id);
};

describe('signInFailures', () => {
  it('takes every YouTube address as one site', () => {
    expect(['https://youtu.be/a', 'https://music.youtube.com/x', 'https://m.youtube.com/x', YT].map(signInSite)).toEqual(Array(4).fill('youtube.com'));
    expect(signInSite('https://notyoutube.com/x')).toBe('notyoutube.com');
    expect(signInSite('magnet:?xt=urn:btih:a')).toBeNull();
  });

  it('finds sign-in failures on that site only', () => {
    expect(find(false, [
      row('yes', YT, 'auth'), row('short', 'https://youtu.be/b', 'auth'),
      row('other-site', 'https://vimeo.com/1', 'auth'), row('other-reason', YT, 'geo'),
      row('running', YT, 'auth', { status: 'downloading' }),
    ])).toEqual(['yes', 'short']);
  });

  it('includes refused cookies only when they are known to work now', () => {
    const queue = [row('blocked', YT, 'cookies_blocked')];
    expect(find(false, queue)).toEqual([]);
    expect(find(true, queue)).toEqual(['blocked']);
  });

  it('counts a failure once, and leaves old ones alone', () => {
    expect(find(false, [row('both', YT, 'auth')], [
      row('both', YT, 'auth'), row('recent', YT, 'auth'), row('old', YT, 'auth', { completedAt: '2026-11-01T00:00:00Z' }),
    ])).toEqual(['both', 'recent']);
  });

  it('includes subscriptions that are on and failing', () => {
    expect(find(false, [], [], [sub('failing', 'auth'), sub('fine'), sub('off', 'auth', { enabled: false })])).toEqual(['failing']);
  });
});
