import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FailureNote } from '../common/FailureNote';
import { StaticServiceProvider } from '@/services/ServiceProvider';
import { MockPrismService } from '@/services/mock';
import { toast } from 'sonner';
import type { EngineErrorCode } from '@/services/errors';
import type { AppPreferences } from '@/types/models';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
const platform = vi.hoisted(() => ({ IS_MAC: false }));
vi.mock('@/lib/platform', () => ({ get IS_MAC() { return platform.IS_MAC; } }));
let browser: AppPreferences['cookiesFromBrowser'];
vi.mock('@/stores/AppProvider', () => ({ useCookieBrowser: () => browser }));

const VIDEO = 'https://www.youtube.com/watch?v=abc';

function show(engineCode: EngineErrorCode = 'auth', url = VIDEO) {
  const service = new MockPrismService();
  const openInBrowser = vi.spyOn(service, 'openInBrowser').mockResolvedValue();
  render(
    <StaticServiceProvider service={service}>
      <FailureNote
        error={{ code: 'X', message: 'Sign in to confirm your age', category: 'auth', timestamp: '', engineCode, suggestion: 'stored advice' }}
        url={url}
        onRetry={vi.fn()}
      />
    </StaticServiceProvider>
  );
  return openInBrowser;
}

describe('FailureNote at a sign-in wall', () => {
  beforeEach(() => { browser = 'chrome'; vi.mocked(toast.error).mockClear(); });

  it('opens the video in the browser the cookies come from', () => {
    const openInBrowser = show();
    expect(screen.getByText(/Open it in Chrome, sign in there/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open in Chrome' }));
    expect(openInBrowser).toHaveBeenCalledWith('chrome', VIDEO);
    expect(screen.getByRole('button', { name: 'Set browser cookies' })).toBeTruthy();
  });

  it('says so when that browser won’t open', async () => {
    show().mockRejectedValue('no');
    fireEvent.click(screen.getByRole('button', { name: 'Open in Chrome' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't open Chrome. Is it installed?"));
  });

  it.each([
    ['no browser is chosen', 'none', 'auth', VIDEO],
    ['macOS refused the cookies', 'safari', 'cookies_blocked', VIDEO],
    ['the failure isn’t a sign-in', 'chrome', 'geo', VIDEO],
    ['there is no web page to open', 'chrome', 'auth', 'magnet:?xt=urn:btih:a'],
  ] as const)('offers nothing to open when %s', (_why, chosen, code, url) => {
    browser = chosen;
    show(code, url);
    expect(screen.queryByRole('button', { name: /^Open in/ })).toBeNull();
    expect(screen.getByText('stored advice')).toBeTruthy();
  });

  it('offers Full Disk Access where macOS refused the cookies', () => {
    platform.IS_MAC = true;
    show('cookies_blocked');
    expect(screen.getByRole('button', { name: 'Open Full Disk Access' })).toBeTruthy();
    platform.IS_MAC = false;
  });
});

describe('FailureNote when the folder is the problem', () => {
  const note = (engineCode: EngineErrorCode, onChooseFolder?: () => void) => render(
    <StaticServiceProvider service={new MockPrismService()}>
      <FailureNote error={{ code: 'X', message: 'nope', category: 'unknown', timestamp: '', engineCode, suggestion: 'stored advice' }} onRetry={vi.fn()} onChooseFolder={onChooseFolder} />
    </StaticServiceProvider>
  );

  it.each(['permission', 'disk_full'] as const)('offers another folder for %s', code => {
    const choose = vi.fn();
    note(code, choose);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another folder…' }));
    expect(choose).toHaveBeenCalled();
  });

  it('does not for other failures, or where nothing can act on it', () => {
    note('forbidden', vi.fn());
    note('permission');
    expect(screen.queryByRole('button', { name: 'Choose another folder…' })).toBeNull();
    expect(screen.getAllByText('stored advice')).toHaveLength(2);
  });
});
