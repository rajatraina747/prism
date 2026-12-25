/** A 15-minute bucket of download speed, as Rust records it (speed.rs).
 * `secs` is how long anything was downloading, so bytes / secs is the average
 * while downloading. */
export interface SpeedSample {
  /** Its start, in Unix seconds. */
  at: number;
  bytes: number;
  secs: number;
  /** The fastest moment, in bytes a second. */
  peak: number;
}

export type SpeedPeriod = '24h' | '7d';

const MINUTE = 60_000;
/** Bars thin enough for the detail, wide enough to point at. */
const SHAPE: Record<SpeedPeriod, { width: number; count: number }> = {
  '24h': { width: 15 * MINUTE, count: 96 },
  '7d': { width: 120 * MINUTE, count: 84 },
};

export interface SpeedBar {
  from: Date;
  to: Date;
  /** Bytes a second while downloading; 0 when nothing was. */
  average: number;
  peak: number;
}

export interface SpeedSeries {
  bars: SpeedBar[];
  average: number;
  peak: number;
}

/** The period's bars, oldest first, ending with the one now falls in. */
export function speedSeries(samples: SpeedSample[], period: SpeedPeriod, now = new Date()): SpeedSeries {
  const { width, count } = SHAPE[period];
  // Bars start on local clock times (every other hour, every quarter).
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = midnight + (Math.floor((now.getTime() - midnight) / width) + 1) * width;
  const start = end - count * width;
  const sums = Array.from({ length: count }, () => ({ bytes: 0, secs: 0, peak: 0 }));
  const all = { bytes: 0, secs: 0, peak: 0 };
  for (const s of samples) {
    const sum = sums[Math.floor((s.at * 1000 - start) / width)];
    if (!sum) continue;
    for (const into of [sum, all]) {
      into.bytes += s.bytes;
      into.secs += s.secs;
      into.peak = Math.max(into.peak, s.peak);
    }
  }
  const average = (s: { bytes: number; secs: number }) => (s.secs > 0 ? s.bytes / s.secs : 0);
  return {
    bars: sums.map((s, i) => ({
      from: new Date(start + i * width),
      to: new Date(start + (i + 1) * width),
      average: average(s),
      peak: s.peak,
    })),
    average: average(all),
    peak: all.peak,
  };
}
