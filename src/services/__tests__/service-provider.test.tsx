import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ServiceProvider } from '@/services/ServiceProvider';
import { MockPrismService } from '@/services/mock';

afterEach(() => vi.restoreAllMocks());

describe('ServiceProvider', () => {
  const proto = MockPrismService.prototype as { init?: () => Promise<void> };
  const before = proto.init;
  afterEach(() => { proto.init = before; vi.useRealTimers(); });

  it('says why a start failed, and Try again starts it', async () => {
    let broken = true;
    proto.init = async () => { if (broken) throw new Error('database is locked'); };
    render(<ServiceProvider><p>the app</p></ServiceProvider>);
    expect(await screen.findByText('database is locked')).toBeTruthy();
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('the app')).toBeTruthy();
  });

  it('says it is starting only when that takes a while', async () => {
    vi.useFakeTimers();
    proto.init = () => new Promise(() => {});
    render(<ServiceProvider><p>the app</p></ServiceProvider>);
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(screen.queryByRole('status')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
  });
});
