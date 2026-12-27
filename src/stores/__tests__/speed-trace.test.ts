import { afterEach, describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { noteSpeeds, stretches, TRACE_MS, useSpeedTrace } from '../speed-trace';
import type { DownloadItem } from '@/types/models';

const item = (over: Partial<DownloadItem> = {}) => ({ id: 'a', status: 'downloading', speed: 100, ...over }) as DownloadItem;
const trace = (id = 'a') => renderHook(() => useSpeedTrace(id)).result.current;
const START = 1_000_000;

afterEach(() => { noteSpeeds([]); });

describe('noteSpeeds', () => {
  it('follows what is running, both ways', () => {
    noteSpeeds([item(), item({ id: 'b', kind: 'torrent', status: 'seeding', speed: 0, uploadSpeed: 40 })], START);
    noteSpeeds([item({ speed: 200 })], START + 1000);
    expect(trace()).toEqual([{ at: START, down: 100, up: 0 }, { at: START + 1000, down: 200, up: 0 }]);
  });

  it('keeps what a paused one has, and forgets one that has left the queue', () => {
    noteSpeeds([item(), item({ id: 'b' })], START);
    noteSpeeds([item({ status: 'paused', speed: 0 })], START + 1000);
    expect(trace()).toEqual([{ at: START, down: 100, up: 0 }]);
    expect(trace('b')).toEqual([]);
  });

  it('goes back so far and no further', () => {
    noteSpeeds([item()], START);
    noteSpeeds([item()], START + 1000);
    noteSpeeds([item()], START + TRACE_MS);
    expect(trace().map(m => m.at)).toEqual([START + 1000, START + TRACE_MS]);
  });

  it('leaves out what has no speed: one that is waiting, and a conversion', () => {
    noteSpeeds([item({ status: 'queued' }), item({ id: 'b', kind: 'convert' })], START);
    expect(trace()).toEqual([]);
    expect(trace('b')).toEqual([]);
  });
});

describe('stretches', () => {
  // The old chart drew a line down to nothing and back over every pause.
  it('stops where it stopped, and starts again where it went on', () => {
    const at = (s: number) => ({ at: START + s * 1000, down: 1, up: 0 });
    expect(stretches([at(0), at(1), at(2), at(60), at(61)]).map(run => run.length)).toEqual([3, 2]);
    expect(stretches([])).toEqual([]);
  });
});
