import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DownloadLocation } from '../DownloadLocation';
import { StaticServiceProvider } from '@/services/ServiceProvider';
import { MockPrismService } from '@/services/mock';
import type { StorageSummary } from '@/services/types';

vi.mock('@/stores/AppProvider', () => ({
  useSettings: () => ({ preferences: { defaultSaveFolder: '/Films' }, updatePreference: () => {} }),
}));

function setup(found: Partial<StorageSummary> | Error) {
  const service = new MockPrismService();
  vi.spyOn(service, 'storageSummary').mockImplementation(async folder => {
    if (found instanceof Error) throw found;
    return { folder, files: 0, bytes: 0, freeBytes: 5 * 1024 ** 3, partial: false, ...found };
  });
  render(<StaticServiceProvider service={service}><DownloadLocation /></StaticServiceProvider>);
}

// Reading it is what macOS asks about, and it asked over the splash.
it('leaves the folder alone on the first launch', async () => {
  const service = new MockPrismService();
  const read = vi.spyOn(service, 'storageSummary');
  const room = vi.spyOn(service, 'freeSpace').mockResolvedValue(5 * 1024 ** 3);
  render(<StaticServiceProvider service={service}><DownloadLocation firstLaunch /></StaticServiceProvider>);
  expect(await screen.findByText('5.0 GB free')).toBeTruthy();
  expect(room).toHaveBeenCalledWith('/Films');
  expect(read).not.toHaveBeenCalled();
});

describe('DownloadLocation', () => {
  it('says what is in the folder and what still fits', async () => {
    setup({ files: 1200, bytes: 2 * 1024 ** 3 });
    expect(await screen.findByText('2.0 GB · 1,200 files · 5.0 GB free')).toBeTruthy();
  });

  it('says only what fits while there is nothing in it', async () => {
    setup({});
    expect(await screen.findByText('5.0 GB free')).toBeTruthy();
  });

  it('says when it counted only part of a big one, or none of it', async () => {
    setup({ files: 90_000, bytes: 1024 ** 4, partial: true });
    expect(await screen.findByText(/^≥ 1\.0 TB · 90,000 files · 5\.0 GB free/)).toBeTruthy();
    setup(new Error('no such drive'));
    expect(await screen.findByText("Couldn't read it")).toBeTruthy();
  });
});
