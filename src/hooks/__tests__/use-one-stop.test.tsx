import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useOneStop } from '../use-one-stop';

function List({ rows }: { rows: string[][] }) {
  const { list, onKeyDown, stop } = useOneStop(rows.length, row => rows[row]);
  return (
    <div ref={list} onKeyDown={onKeyDown}>
      <div>{rows.flatMap((controls, row) => controls.map(control => <button key={control + row} {...stop(row, control)}>{control} {row}</button>))}</div>
    </div>
  );
}
const press = (...keys: string[]) => { for (const key of keys) fireEvent.keyDown(document.activeElement!, { key }); };

describe('useOneStop', () => {
  it('keeps to the same control from row to row, by way of ones that lack it', () => {
    render(<List rows={[['tick', 'play', 'show'], ['tick', 'open'], ['tick', 'play', 'show']]} />);
    screen.getByText('tick 0').focus();
    press('ArrowRight');
    expect(screen.getByText('play 0')).toHaveFocus();
    press('ArrowDown');
    expect(screen.getByText('tick 1')).toHaveFocus();
    press('ArrowDown');
    expect(screen.getByText('play 2')).toHaveFocus();
    press('ArrowRight', 'ArrowRight', 'ArrowDown');
    expect(screen.getByText('show 2')).toHaveFocus();
    press('Home');
    expect(screen.getByText('show 0')).toHaveFocus();
  });

  it('is always one stop, wherever it was left', () => {
    const { rerender } = render(<List rows={[['tick', 'show'], ['tick', 'show'], ['tick', 'show']]} />);
    const stops = () => screen.getAllByRole('button').filter(b => b.tabIndex === 0).map(b => b.textContent);
    expect(stops()).toEqual(['tick 0']);
    act(() => { screen.getByText('show 2').focus(); });
    expect(stops()).toEqual(['show 2']);
    // The row it was on has gone.
    rerender(<List rows={[['tick', 'show']]} />);
    expect(stops()).toEqual(['show 0']);
  });
});
