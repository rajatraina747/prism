import React from 'react';

const ONE = [''];

/** To the keyboard a list is one stop: the arrows go through it, and along a
 * row that has more than one control. A long list only has the rows near the
 * ones in view, so it may take a moment for the one they go to to be there. */
export function useOneStop(rows: number, controlsOf: (row: number) => string[] = () => ONE) {
  /** Goes on what's around the list that scrolls. */
  const list = React.useRef<HTMLDivElement>(null);
  const [at, setAt] = React.useState({ row: 0, control: '' });
  const going = React.useRef(false);
  const row = Math.max(0, Math.min(at.row, rows - 1));
  /** The control they were on, or the first of a row that hasn't got it. */
  const reached = (r: number) => {
    const all = controlsOf(r);
    return all.includes(at.control) ? at.control : all[0];
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const last = rows - 1;
    const by = { ArrowUp: -1, ArrowDown: 1, PageUp: -8, PageDown: 8, Home: -last, End: last }[e.key];
    const along = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const all = controlsOf(row);
    if (by === undefined && (along === undefined || all.length < 2)) return;
    e.preventDefault();
    const to = {
      row: Math.min(last, Math.max(0, row + (by ?? 0))),
      control: along ? all[all.indexOf(reached(row)) + along] ?? at.control : at.control,
    };
    if (to.row === row && to.control === at.control) return;
    const box = list.current?.firstElementChild;
    if (box && e.key === 'Home') box.scrollTop = 0;
    if (box && e.key === 'End') box.scrollTop = box.scrollHeight;
    going.current = true;
    setAt(to);
  };

  /** For each control in the list. */
  const stop = (r: number, control = '') => {
    const here = r === row && control === reached(r);
    return {
      tabIndex: here ? 0 : -1,
      onFocus: () => { if (!going.current) setAt({ row: r, control }); },
      ref: (el: HTMLElement | null) => {
        if (!el || !here || !going.current) return;
        el.focus();
        going.current = false;
      },
    };
  };

  return { list, onKeyDown, stop };
}
