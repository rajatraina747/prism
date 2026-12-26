import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useLinkProblem } from '../use-link-problem';
import type { ErrorText } from '@/services/errors';

const LINK = 'https://www.youtube.com/@talks';
const service = { openInBrowser: vi.fn(() => Promise.resolve()) };
let browser = 'none';
vi.mock('@/services/ServiceProvider', () => ({ useService: () => service }));
vi.mock('@/stores/AppProvider', () => ({ useCookieBrowser: () => browser }));

const retry = vi.fn();
const problem = (error: ErrorText | null, url = LINK) => renderHook(() => useLinkProblem(error, url, retry)).result.current;
const labels = (error: ErrorText, url?: string) => problem(error, url).errorActions?.map(a => a.label);

describe('useLinkProblem', () => {
  beforeEach(() => { browser = 'none'; vi.clearAllMocks(); });

  it('says nothing when nothing is wrong, and only what Prism itself has to say', () => {
    expect(problem(null)).toEqual({ error: null });
    expect(problem({ message: "You're already subscribed to Talks" })).toEqual({ error: "You're already subscribed to Talks" });
  });

  it('leaves the engine’s noise out, and offers what can put it right', () => {
    const network = problem({ message: 'yt-dlp error: WARNING: x\nERROR: [youtube] abc: Read timed out', engineCode: 'network' });
    expect(network.error).toBe('Read timed out');
    expect(network.errorHint).toBeTruthy();
    network.errorActions?.[0].onClick();
    expect(network.errorActions?.map(a => a.label)).toEqual(['Retry']);
    expect(retry).toHaveBeenCalledWith(LINK);
  });

  it('opens the page to sign in on, in the browser the cookies come from', () => {
    const wall: ErrorText = { message: 'Sign in to confirm your age', engineCode: 'auth' };
    expect(labels(wall)).toEqual(['Set browser cookies']);
    browser = 'firefox';
    expect(labels(wall)).toEqual(['Open in Firefox', 'Set browser cookies']);
    problem(wall).errorActions?.[0].onClick();
    expect(service.openInBrowser).toHaveBeenCalledWith('firefox', LINK);
  });

  it('has no Retry without a link to try', () => {
    expect(labels({ message: 'Read timed out', engineCode: 'network' }, '')).toEqual([]);
  });
});
