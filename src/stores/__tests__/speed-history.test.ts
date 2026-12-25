import { describe, expect, it } from 'vitest';
import { speedSeries } from '../speed-history';

const now = new Date(2026, 11, 25, 15, 20); // local
const at = (...hm: [day: number, hour: number, minute: number]) => new Date(2026, 11, ...hm).getTime() / 1000;

describe('speedSeries', () => {
  it('ends with the bar now falls in and starts a day earlier', () => {
    const { bars } = speedSeries([], '24h', now);
    expect(bars).toHaveLength(96);
    expect(bars[95].from).toEqual(new Date(2026, 11, 25, 15, 15));
    expect(bars[0].from).toEqual(new Date(2026, 11, 24, 15, 30));
  });

  it('averages over the time something was downloading, not the clock', () => {
    const series = speedSeries([
      { at: at(25, 15, 15), bytes: 1000, secs: 10, peak: 300 },
      { at: at(25, 14, 0), bytes: 1000, secs: 40, peak: 50 },
    ], '24h', now);
    expect(series.bars[95]).toMatchObject({ average: 100, peak: 300 });
    expect(series.bars[94]).toMatchObject({ average: 0, peak: 0 });
    expect(series).toMatchObject({ average: 40, peak: 300 });
  });

  it('joins buckets into two-hour bars for the week and drops older ones', () => {
    const series = speedSeries([
      { at: at(25, 14, 0), bytes: 100, secs: 1, peak: 100 },
      { at: at(25, 15, 15), bytes: 300, secs: 1, peak: 300 },
      { at: at(18, 15, 45), bytes: 9999, secs: 1, peak: 9999 },
    ], '7d', now);
    expect(series.bars).toHaveLength(84);
    expect(series.bars[83]).toMatchObject({ from: new Date(2026, 11, 25, 14), average: 200, peak: 300 });
    expect(series.peak).toBe(300);
  });
});
