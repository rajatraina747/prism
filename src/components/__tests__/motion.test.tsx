import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, renderHook } from '@testing-library/react';
import { Moving } from '../common/motion';
import { useEnded } from '@/hooks/use-ended';

// jsdom lays nothing out and animates nothing: things are taken to be 100 by 50
// in so many columns, and what would have moved is noted down.
let columns: number;
let moves: { name: string | null; from: Keyframe }[];
let reduce: boolean;

beforeEach(() => {
  columns = 1;
  moves = [];
  reduce = false;
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }));
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const n = this.hasAttribute('data-moves') ? [...this.parentElement!.children].indexOf(this) : 0;
    return { left: (n % columns) * 100, top: Math.floor(n / columns) * 50, width: 100, height: 50 } as DOMRect;
  });
  Element.prototype.animate = function (this: Element, frames) {
    moves.push({ name: this.getAttribute('data-moves') ?? this.textContent, from: (frames as Keyframe[])[0] });
    return { cancel: () => {}, finished: Promise.resolve() } as unknown as Animation;
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (Element.prototype as Partial<Element>).animate;
});

const list = (names: string[], view = '') => (
  <Moving order={names.join()} view={view}>{names.map(n => <div key={n} data-moves={n}>{n}</div>)}</Moving>
);

describe('Moving', () => {
  it('slides what changed places, and fades what has gone', async () => {
    const { rerender, container } = render(list(['a', 'b', 'c']));
    expect(moves).toEqual([]);
    rerender(list(['a', 'c']));
    expect(moves.map(m => m.name)).toEqual(['c', 'b']);
    expect(moves[0].from.transform).toBe('translate(0px, 50px)');
    expect(moves[1].from).toEqual({ opacity: 1 });
    // Kept only until it has faded.
    await vi.waitFor(() => expect(container.textContent).toBe('ac'));
  });

  it('fades in what is new, and what moved to another line of a grid', () => {
    columns = 2;
    const { rerender } = render(list(['a', 'b', 'c']));
    rerender(list(['new', 'a', 'b', 'c']));
    expect(moves.map(m => [m.name, m.from.opacity, m.from.transform])).toEqual([
      ['new', 0, 'translateY(-10px)'],
      ['a', undefined, 'translate(-100px, 0px)'],
      ['b', 0, undefined],
      ['c', undefined, 'translate(-100px, 0px)'],
    ]);
  });

  it('moves nothing for another view of the list, or with Reduce motion', () => {
    const { rerender } = render(list(['a', 'b']));
    rerender(list(['b'], 'search'));
    reduce = true;
    rerender(list(['a', 'b'], 'search'));
    expect(moves).toEqual([]);
  });
});

describe('useEnded', () => {
  const run = (...statuses: string[]) => {
    const { result, rerender } = renderHook(({ s }) => useEnded(s), { initialProps: { s: statuses[0] } });
    return [result.current, ...statuses.slice(1).map(s => { rerender({ s }); return result.current; })];
  };

  it('is for a download that ended while it was on screen', () => {
    expect(run('downloading', 'downloading', 'completed')).toEqual([false, false, true]);
    expect(run('queued', 'downloading', 'seeding', 'paused')).toEqual([false, false, true, false]);
  });

  it('is not for one that was over already, failed or was paused', () => {
    expect(run('seeding', 'seeding')).toEqual([false, false]);
    expect(run('downloading', 'failed')).toEqual([false, false]);
    expect(run('downloading', 'paused', 'seeding')).toEqual([false, false, false]);
  });
});
