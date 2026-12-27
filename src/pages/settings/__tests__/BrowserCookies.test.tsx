import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserCookies } from '../BrowserCookies';
import { StaticServiceProvider } from '@/services/ServiceProvider';
import { MockPrismService } from '@/services/mock';
import type { SignInState } from '@/services/types';
import { TooltipProvider } from '@/components/ui/tooltip';
import { toast } from 'sonner';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
const platform = vi.hoisted(() => ({ IS_MAC: true, IS_WINDOWS: false }));
vi.mock('@/lib/platform', () => ({ get IS_MAC() { return platform.IS_MAC; }, get IS_WINDOWS() { return platform.IS_WINDOWS; } }));
const retry = vi.fn();
let failed = 0;
vi.mock('@/hooks/use-sign-in-retry', () => ({ useSignInRetry: () => ({ find: () => ({ count: failed }), retry }) }));

type Choice = 'chrome' | 'safari' | 'firefox' | 'none';

function setup(answer: () => Promise<SignInState>, value: Choice = 'chrome') {
  const service = new MockPrismService();
  vi.spyOn(service, 'checkSignIn').mockImplementation(answer);
  const tree = (v: Choice) => (
    <StaticServiceProvider service={service}><TooltipProvider><BrowserCookies value={v} onChange={vi.fn()} /></TooltipProvider></StaticServiceProvider>
  );
  const view = render(tree(value));
  return { service, choose: (v: Choice) => view.rerender(tree(v)) };
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('BrowserCookies', () => {
  beforeEach(() => { failed = 0; platform.IS_MAC = true; platform.IS_WINDOWS = false; retry.mockClear(); vi.mocked(toast.error).mockClear(); });

  it('has nothing to check while cookies are off', () => {
    setup(async () => 'signed_in', 'none');
    expect(screen.queryByRole('button', { name: 'Check sign-in' })).toBeNull();
  });

  it('says what a Mac asks for, of the browser that is chosen', () => {
    const { choose } = setup(async () => 'signed_in', 'none');
    const needs = () => screen.queryByText(/Full Disk Access/)?.textContent ?? screen.queryByText(/Keychain/)?.textContent;
    expect(needs()).toBeUndefined();
    choose('safari');
    expect(needs()).toMatch(/site\. Safari needs Full Disk Access for Prism, in System Settings/);
    choose('chrome');
    expect(needs()).toMatch(/site\. With Chrome, your Mac asks for Keychain access once\.$/);
    choose('firefox');
    expect(needs()).toBeUndefined();
    platform.IS_MAC = false;
    choose('chrome');
    expect(needs()).toBeUndefined();
  });

  it.each([
    ['signed_in', /Chrome is signed in to YouTube/],
    ['signed_out', /Chrome isn't signed in to YouTube/],
    ['blocked', /isn't allowed to read/],
    ['no_cookies', /found no Chrome cookies/],
    ['locked', /couldn't unlock Chrome's cookies/],
    ['in_use', /Close it completely/],
  ] as const)('says what %s means', async (state, text) => {
    setup(async () => state);
    press('Check sign-in');
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('says there was no answer, rather than "signed out", when the check fails', async () => {
    setup(() => Promise.reject({ code: 'network', summary: 'offline', retryable: true }));
    press('Check sign-in');
    expect(await screen.findByText(/No answer from YouTube\. Check your connection/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check sign-in' })).toHaveProperty('disabled', false);
  });

  it('opens Full Disk Access on a Mac, or says where it is', async () => {
    setup(async () => 'blocked');
    press('Check sign-in');
    fireEvent.click(await screen.findByRole('button', { name: 'Open Full Disk Access' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Privacy & Security')));
  });

  it('has no Full Disk Access button elsewhere', async () => {
    platform.IS_MAC = false;
    setup(async () => 'blocked');
    press('Check sign-in');
    await screen.findByText(/isn't allowed to read/);
    expect(screen.queryByRole('button', { name: 'Open Full Disk Access' })).toBeNull();
  });

  it('points Windows to Firefox when the cookies are locked', async () => {
    platform.IS_MAC = false; platform.IS_WINDOWS = true;
    setup(async () => 'locked');
    press('Check sign-in');
    expect(await screen.findByText(/Choose Firefox instead/)).toBeTruthy();
  });

  it('drops an answer about a browser no longer chosen', async () => {
    let answer: (s: SignInState) => void = () => {};
    const { choose } = setup(() => new Promise(r => { answer = r; }));
    press('Check sign-in');
    choose('firefox');
    answer('signed_out');
    await Promise.resolve();
    expect(screen.queryByText(/isn't signed in/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Check sign-in' })).toHaveProperty('disabled', false);
  });

  it('offers to retry what failed once signed in', async () => {
    failed = 3;
    setup(async () => 'signed_in');
    press('Check sign-in');
    fireEvent.click(await screen.findByRole('button', { name: 'Retry 3 that failed' }));
    expect(retry).toHaveBeenCalledWith('https://www.youtube.com/', true);
  });
});
