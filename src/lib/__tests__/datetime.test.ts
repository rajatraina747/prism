import { describe, expect, it } from 'vitest';
import { formatBucket, formatDate, formatDay, formatSoon, fromLocalDateTimeInput, nextHour, toLocalDateTimeInput } from '@/lib/datetime';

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

  it('says which day a time is on, unless that is today', () => {
    const now = new Date(2026, 11, 26, 22, 0);
    const time = (at: Date) => at.toLocaleTimeString(undefined, { timeStyle: 'short' });
    const today = new Date(2026, 11, 26, 23, 30);
    const tomorrow = new Date(2026, 11, 27, 5, 0);
    expect(formatSoon(today.toISOString(), now)).toBe(time(today));
    expect(formatSoon(tomorrow.toISOString(), now)).toContain('27');
    expect(formatSoon(tomorrow.toISOString(), now)).toContain(time(tomorrow));
  });

  it('shows a damaged stamp as a dash', () => {
    expect(formatDate('nonsense')).toBe('—');
    expect(formatDay('nonsense')).toBe('—');
  });

  // A year half typed (2027, by way of 202) isn't one the box takes unpadded.
  it('writes any year as the box wants it', () => {
    for (const year of ['0202', '2027']) {
      const typed = `${year}-01-02T07:30`;
      expect(toLocalDateTimeInput(fromLocalDateTimeInput(typed)!)).toBe(typed);
    }
  });

  it('offers the next hour on the clock', () => {
    expect(toLocalDateTimeInput(nextHour(new Date(2026, 11, 27, 9, 41)))).toBe('2026-12-27T10:00');
    expect(toLocalDateTimeInput(nextHour(new Date(2026, 11, 31, 23, 5)))).toBe('2027-01-01T00:00');
  });
});
