import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ServiceProvider } from '@/services/ServiceProvider';
import { MockPrismService } from '@/services/mock';

afterEach(() => vi.restoreAllMocks());

describe('ServiceProvider', () => {
  it('says why a start failed, and Try again starts it', async () => {
    const proto = MockPrismService.prototype as { init?: () => Promise<void> };
    const before = proto.init;
    let broken = true;
    proto.init = async () => { if (broken) throw new Error('database is locked'); };
    try {
      render(<ServiceProvider><p>the app</p></ServiceProvider>);
      expect(await screen.findByText('database is locked')).toBeTruthy();
      broken = false;
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('the app')).toBeTruthy();
    } finally {
      proto.init = before;
    }
  });
});
