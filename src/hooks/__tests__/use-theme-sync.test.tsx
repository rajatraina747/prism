import { act, renderHook } from '@testing-library/react';
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MockPrismService } from '@/services/mock';
import { StaticServiceProvider } from '@/services/ServiceProvider';
import { TauriPrismService } from '@/services/tauri';
import { useThemeSync } from '../use-theme-sync';

const settings = vi.hoisted(() => ({ theme: 'dark' }));
vi.mock('@/stores/AppProvider', () => ({ useSettings: () => ({ preferences: settings }) }));

afterEach(() => {
  clearMocks();
  document.body.removeAttribute('style');
});

it('gives the window the colour of the page when the theme changes', async () => {
  const service = new MockPrismService();
  const colour = vi.spyOn(service, 'setWindowColour');
  const wrapper = ({ children }: { children: ReactNode }) => <StaticServiceProvider service={service}>{children}</StaticServiceProvider>;
  const { rerender, unmount } = renderHook(() => useThemeSync(), { wrapper });
  // It starts in the right one.
  expect(colour).not.toHaveBeenCalled();

  document.body.style.backgroundColor = 'rgb(249, 250, 250)';
  settings.theme = 'light';
  act(() => rerender());
  expect(document.documentElement).toHaveClass('light');
  expect(colour.mock.calls).toEqual([['rgb(249, 250, 250)']]);
  unmount();
});

it('tells the window and the page in it', async () => {
  const calls: unknown[] = [];
  mockWindows('main');
  mockIPC((command, args) => { calls.push([command, args]); });
  await new TauriPrismService().setWindowColour('rgb(249, 250, 250)');
  expect(calls).toEqual([
    ['plugin:window|set_background_color', { label: 'main', value: [249, 250, 250] }],
    ['plugin:webview|set_webview_background_color', { label: 'main', value: [249, 250, 250] }],
  ]);
});
