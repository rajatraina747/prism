import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { DownloadItem } from '@/types/models';

// How fast each download has just been going, for its details. It's followed
// from the moment it starts, so there's something to see when they're opened.
// Kept in memory only: what a whole day looked like is in Library → Activity.

export interface SpeedMoment {
  /** In ms, as the clock has it. */
  at: number;
  /** Bytes a second. */
  down: number;
  up: number;
}

const SECOND = 1000;
/** How far back it goes. */
export const TRACE_MS = 5 * 60 * SECOND;
/** Longer than this without a word and it wasn't running, or the window was
 * hidden: nothing is drawn over that. */
const GAP_MS = 5 * SECOND;

const isRunning = (i: DownloadItem) => (i.status === 'downloading' || i.status === 'seeding') && i.kind !== 'convert';

const NOTHING: SpeedMoment[] = [];
let traces: ReadonlyMap<string, SpeedMoment[]> = new Map();
const listeners = new Set<() => void>();

/** Takes down how fast each one is going now. One that has stopped keeps what
 * it has until it goes on, and one that has left the queue is forgotten. */
export function noteSpeeds(items: DownloadItem[], now = Date.now()) {
  traces = new Map(items.flatMap(item => {
    const before = traces.get(item.id) ?? NOTHING;
    const trace = isRunning(item)
      ? [...before.filter(m => m.at > now - TRACE_MS), { at: now, down: item.speed || 0, up: item.uploadSpeed || 0 }]
      : before;
    return trace.length > 0 ? [[item.id, trace] as const] : [];
  }));
  listeners.forEach(tell => tell());
}

/** Follows the downloads that are running, once a second. */
export function useSpeedTraces(items: DownloadItem[]) {
  const latest = useRef(items);
  latest.current = items;
  const running = items.some(isRunning);
  useEffect(() => {
    if (!running) return;
    const note = () => noteSpeeds(latest.current);
    note();
    const timer = setInterval(note, SECOND);
    return () => clearInterval(timer);
  }, [running]);
}

function subscribe(tell: () => void) {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

/** One download's last few minutes, oldest first. */
export function useSpeedTrace(id: string): SpeedMoment[] {
  return useSyncExternalStore(subscribe, () => traces.get(id) ?? NOTHING);
}

/** The stretches it was running for. */
export function stretches(moments: SpeedMoment[]): SpeedMoment[][] {
  const all: SpeedMoment[][] = [];
  moments.forEach((m, i) => {
    if (i === 0 || m.at - moments[i - 1].at > GAP_MS) all.push([]);
    all[all.length - 1].push(m);
  });
  return all;
}
