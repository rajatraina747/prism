import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { flushSaves, useDebouncedSave } from '@/lib/pending-saves';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('debounced saves', () => {
  it('saves only the newest value, once', () => {
    const save = vi.fn();
    const { rerender } = renderHook(({ v }) => useDebouncedSave(v, save), { initialProps: { v: 1 } });
    rerender({ v: 2 });
    vi.advanceTimersByTime(300);
    expect(save.mock.calls).toEqual([[2]]);
    flushSaves();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('is saved at once when the app is quitting, and not again after', () => {
    const save = vi.fn();
    renderHook(() => useDebouncedSave('changed', save));
    flushSaves();
    expect(save.mock.calls).toEqual([['changed']]);
    vi.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('is saved when the page goes away', () => {
    const save = vi.fn();
    renderHook(() => useDebouncedSave('changed', save));
    window.dispatchEvent(new Event('pagehide'));
    expect(save).toHaveBeenCalledTimes(1);
  });
});
