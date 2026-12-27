import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PlaylistModal, PRESELECT_LIMIT } from '../media-details/PlaylistModal';
import type { PlaylistInfo } from '@/types/models';

// The preset menu reads the saved presets; none here.
vi.mock('@/stores/AppProvider', () => ({
  useSettings: () => ({ preferences: { presets: [] }, updatePreference: vi.fn() }),
}));

function list(n: number): PlaylistInfo {
  return {
    title: `List of ${n}`,
    entries: Array.from({ length: n }, (_, i) => ({ url: `https://example.com/v/${i}`, title: `Video ${i}`, duration: 60, thumbnail: '' })),
  };
}

function open(playlist: PlaylistInfo) {
  render(<PlaylistModal open onClose={vi.fn()} playlist={playlist} onQueueSelected={vi.fn()} />);
}

// Windows test run 2026-09-26: a channel's 1,212 uploads opened all ticked,
// so one click queued every one of them.
describe('PlaylistModal selection', () => {
  it('opens a playlist with every entry ticked', () => {
    open(list(3));
    expect(screen.getByRole('checkbox', { name: /Select all.*3 of 3/ })).toBeChecked();
  });

  it('opens a long list with nothing ticked and nothing to add yet', () => {
    const n = PRESELECT_LIMIT + 1;
    open(list(n));
    expect(screen.getByRole('checkbox', { name: new RegExp(`Select all.*0 of ${n}`) })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Add 0 videos' })).toBeDisabled();
  });

  it('hands over the ones that are ticked, and how to download them', () => {
    const onQueue = vi.fn();
    render(<PlaylistModal open onClose={vi.fn()} playlist={list(3)} onQueueSelected={onQueue} defaultChoice={{ audioOnly: false, quality: '720p' }} />);
    expect(screen.getByRole('button', { name: 'Quality: 720p' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Video 1/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Audio only' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 videos' }));
    expect(onQueue).toHaveBeenCalledWith([expect.objectContaining({ title: 'Video 0' }), expect.objectContaining({ title: 'Video 2' })], { audioOnly: true, quality: '720p' });
  });
});
