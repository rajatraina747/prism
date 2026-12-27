import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AboutPanel } from './AboutWindow';
import { StaticServiceProvider } from '@/services/ServiceProvider';
import type { IPrismService, UpdateCheckResult } from '@/services/types';

function setup(result: UpdateCheckResult) {
  const service = {
    getAppVersion: vi.fn().mockResolvedValue('2.6.4'),
    checkForUpdates: vi.fn().mockResolvedValue(result),
    openExternal: vi.fn().mockResolvedValue(undefined),
  };
  const showInMain = vi.fn();
  render(
    <StaticServiceProvider service={service as unknown as IPrismService}><AboutPanel showInMain={showInMain} /></StaticServiceProvider>,
  );
  return { service, showInMain };
}
const check = () => screen.getByRole('button', { name: 'Check for updates' });

describe('AboutPanel', () => {
  it('shows the one version number', async () => {
    setup({ available: false });
    expect(await screen.findByText('Version 2.6.4')).toBeTruthy();
  });

  it('says so when up to date', async () => {
    setup({ available: false });
    expect(screen.getByRole('status')).toHaveTextContent('');
    fireEvent.click(check());
    expect(screen.getByRole('status')).toHaveTextContent('Checking…');
    await vi.waitFor(() => expect(screen.getByRole('status')).toHaveTextContent("You're on the latest version"));
  });

  it('sends an available update to Settings', async () => {
    const { showInMain } = setup({ available: true, version: '2.7.0' });
    fireEvent.click(check());
    fireEvent.click(await screen.findByRole('button', { name: 'Open Settings' }));
    expect(screen.getByRole('status')).toHaveTextContent('Version 2.7.0 is available');
    expect(showInMain).toHaveBeenCalledWith('updates');
  });

  it('says why the check failed, and can check again', async () => {
    const { service } = setup({ available: false, error: 'timed out' });
    fireEvent.click(check());
    await vi.waitFor(() => expect(screen.getByRole('status')).toHaveTextContent("Couldn't check for updates: timed out"));
    fireEvent.click(check());
    expect(service.checkForUpdates).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('timed out'));
  });

  it('checks once at a time', async () => {
    const { service } = setup({ available: false });
    fireEvent.click(check());
    fireEvent.click(check());
    await vi.waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('latest'));
    expect(service.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('opens licenses in the main window and links in the browser', async () => {
    const { service, showInMain } = setup({ available: false });
    await screen.findByText('Version 2.6.4');
    fireEvent.click(screen.getByRole('button', { name: 'Licenses' }));
    expect(showInMain).toHaveBeenCalledWith('licenses');
    fireEvent.click(screen.getByRole('link', { name: 'Report a bug' }));
    expect(service.openExternal).toHaveBeenCalledWith(expect.stringMatching(/bug_report\.yml&version=2\.6\.4$/));
    fireEvent.click(screen.getByRole('link', { name: 'RainaCorp' }));
    expect(service.openExternal).toHaveBeenLastCalledWith('https://www.rainacorp.co.uk');
  });
});
