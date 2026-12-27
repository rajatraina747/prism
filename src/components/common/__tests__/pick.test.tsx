import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Choices, TickList, Toggles } from '../pick';

describe('Choices', () => {
  const options = [{ id: 'hd', label: '1080p', facts: ['MP4', '274 MB'] }, { id: 'sd', label: '480p' }];

  it('picks one, and Enter on it goes on', () => {
    const [onPick, onEnter] = [vi.fn(), vi.fn()];
    render(<Choices aria-label="Quality" options={options} value="hd" onPick={onPick} onEnter={onEnter} autoFocus />);
    const hd = screen.getByRole('radio', { name: /1080p.*MP4.*274 MB/ });
    expect(hd).toBeChecked();
    expect(hd).toHaveFocus();
    fireEvent.click(screen.getByRole('radio', { name: '480p' }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith('sd');
    fireEvent.keyDown(hd, { key: 'Enter' });
    expect(onEnter).toHaveBeenCalledOnce();
  });
});

describe('TickList', () => {
  function List({ start = [] as number[], n = 5 }) {
    const [ticked, setTicked] = useState(new Set(start));
    return (
      <TickList label="Files" items={Array.from({ length: n }, (_, i) => `file ${i}`)} ticked={ticked} onChange={setTicked} estimateSize={28}>
        {name => <span>{name}</span>}
      </TickList>
    );
  }
  const row = (i: number) => screen.getByRole<HTMLInputElement>('checkbox', { name: `file ${i}` });
  const all = () => screen.getByRole<HTMLInputElement>('checkbox', { name: /^Select all/ });
  const ticked = () => screen.getAllByRole<HTMLInputElement>('checkbox', { name: /^file/ }).flatMap((box, i) => (box.checked ? [i] : []));

  it('ticks each, and all of them at once', () => {
    render(<List start={[1]} />);
    expect(screen.getByText('1 of 5')).toBeInTheDocument();
    expect(all().indeterminate).toBe(true);
    fireEvent.click(row(3));
    expect(ticked()).toEqual([1, 3]);
    fireEvent.click(all());
    expect(ticked()).toEqual([0, 1, 2, 3, 4]);
    expect(all()).toBeChecked();
    expect(all().indeterminate).toBe(false);
    fireEvent.click(all());
    expect(ticked()).toEqual([]);
  });

  it('ticks a run of them with Shift, whichever way it goes', () => {
    render(<List />);
    fireEvent.click(row(3));
    fireEvent.click(row(1), { shiftKey: true });
    expect(ticked()).toEqual([1, 2, 3]);
    // And takes a run off again.
    fireEvent.click(row(2), { shiftKey: true });
    expect(ticked()).toEqual([3]);
  });

  it('is one stop for the keyboard, with the arrows going through it', () => {
    render(<List />);
    const stops = () => screen.getAllByRole('checkbox').filter(box => box.tabIndex === 0).length;
    expect(stops()).toBe(2); // itself, and Select all
    row(0).focus();
    fireEvent.keyDown(row(0), { key: 'ArrowDown' });
    expect(row(1)).toHaveFocus();
    fireEvent.keyDown(row(1), { key: 'End' });
    expect(row(4)).toHaveFocus();
    fireEvent.keyDown(row(4), { key: 'ArrowDown' });
    expect(row(4)).toHaveFocus();
    fireEvent.keyDown(row(4), { key: 'PageUp' });
    expect(row(0)).toHaveFocus();
    expect(stops()).toBe(2);
  });
});

describe('Toggles', () => {
  it('hands over what is on, in the order they are in', () => {
    const onChange = vi.fn();
    const options = [{ id: 'en', label: 'English' }, { id: 'fr', label: 'French' }, { id: 'de', label: 'German' }];
    render(<Toggles label="Languages" options={options} chosen={['de']} onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'German', pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(onChange).toHaveBeenLastCalledWith(['en', 'de']);
    fireEvent.click(screen.getByRole('button', { name: 'German' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});
