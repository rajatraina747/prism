import { describe, expect, it } from 'vitest';
import { formatBucket, formatDate, formatDay } from '@/lib/datetime';

describe('dates', () => {
  it('shows a day bucket as that day, in every time zone', () => {
    // As UTC this would be 23 November anywhere west of Greenwich.
    expect(formatBucket('2026-11-24')).toBe(new Date(2026, 10, 24).toLocaleDateString(undefined, { dateStyle: 'medium' }));
    expect(formatBucket('2026-11')).toContain('2026');
    expect(formatBucket('2026-11')).not.toContain('24');
  });

  it('leaves out the year while it is this one', () => {
    const now = new Date(2026, 11, 26);
    expect(formatDay('2026-12-21T12:00:00Z', now)).not.toContain('2026');
    expect(formatDay('2025-12-21T12:00:00Z', now)).toBe(formatDate('2025-12-21T12:00:00Z'));
  });

  it('shows a damaged stamp as a dash', () => {
    expect(formatDate('nonsense')).toBe('—');
    expect(formatDay('nonsense')).toBe('—');
  });
});
