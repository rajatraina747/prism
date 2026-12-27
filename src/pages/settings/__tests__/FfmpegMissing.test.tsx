import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FfmpegMissing } from '../FfmpegMissing';
import { Looking } from '../query';
import { StaticServiceProvider } from '@/services/ServiceProvider';
import { MockPrismService } from '@/services/mock';

function setup(there: () => Promise<boolean>, query = '') {
  const service = new MockPrismService();
  vi.spyOn(service, 'ffmpegAvailable').mockImplementation(there);
  render(
    <StaticServiceProvider service={service}>
      <Looking value={{ query, tab: '' }}><FfmpegMissing /></Looking>
    </StaticServiceProvider>,
  );
  return act(async () => {});
}
const title = () => screen.queryByText('ffmpeg not found');

describe('FfmpegMissing', () => {
  it('says nothing while ffmpeg is there, or while something else is looked for', async () => {
    await setup(async () => true);
    expect(title()).toBeNull();
    await setup(async () => false, 'proxy');
    expect(title()).toBeNull();
  });

  it('says what needs it, and goes once a check finds it', async () => {
    let there = false;
    await setup(async () => there);
    expect(title()).toBeTruthy();
    expect(screen.getByText(/thumbnails and chapters, and for SponsorBlock/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await act(async () => {});
    expect(title()).toBeTruthy();
    there = true;
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(title()).toBeNull());
  });
});
