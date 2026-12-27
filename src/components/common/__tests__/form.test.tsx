import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { fromLocalDateTimeInput } from '@/lib/datetime';
import { BusyButton, Field, LinesField, NumberField, TimeField } from '../form';

/** As a browser reports typing. The box's arrows report no `inputType`. */
const type = (box: HTMLElement, value: string) => fireEvent.input(box, { target: { value }, inputType: 'insertText' });

describe('NumberField', () => {
  function setup(value = 3) {
    const onCommit = vi.fn();
    render(<NumberField aria-label="At once" value={value} onCommit={onCommit} min={1} max={10} />);
    return { box: screen.getByRole<HTMLInputElement>('spinbutton', { name: 'At once' }), onCommit };
  }

  // Each half-typed number used to be put to use: 35 at once, on the way from 3
  // to 5.
  it('counts what is typed once you leave it, within its limits', () => {
    const { box, onCommit } = setup();
    type(box, '50');
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(10);
    expect(box.value).toBe('10');
  });

  // The queue rounds down what it's given: 2.5 at once was 2, and said 2.5.
  it('keeps whole numbers, unless it goes up by less than one', () => {
    const { box, onCommit } = setup();
    type(box, '4.6');
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenLastCalledWith(5);
    render(<NumberField aria-label="Ratio" value={1} onCommit={onCommit} min={0.1} max={10} step={0.1} />);
    const ratio = screen.getByRole('spinbutton', { name: 'Ratio' });
    type(ratio, '1.5');
    fireEvent.blur(ratio);
    expect(onCommit).toHaveBeenLastCalledWith(1.5);
  });

  it('counts on Enter, and a step of its arrows at once', () => {
    const { box, onCommit } = setup();
    type(box, '7');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onCommit).toHaveBeenLastCalledWith(7);
    fireEvent.input(box, { target: { value: '4' } });
    expect(onCommit).toHaveBeenLastCalledWith(4);
  });

  it('goes back to what it was on Escape, and when left empty', () => {
    const { box, onCommit } = setup();
    type(box, '8');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box.value).toBe('3');
    type(box, '');
    fireEvent.blur(box);
    expect(box.value).toBe('3');
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('a NumberField that can be left empty', () => {
  it('has no number when it is empty, and keeps to its limits otherwise', () => {
    const onCommit = vi.fn();
    const { rerender } = render(<NumberField optional aria-label="Limit" placeholder="As set" onCommit={onCommit} min={0} max={10} step={0.5} />);
    const box = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Limit' });
    fireEvent.blur(box);
    expect(onCommit).not.toHaveBeenCalled();
    type(box, '2.5');
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenLastCalledWith(2.5);
    rerender(<NumberField optional aria-label="Limit" value={2.5} onCommit={onCommit} min={0} max={10} step={0.5} />);
    type(box, '');
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenLastCalledWith(undefined);
  });
});

describe('TimeField', () => {
  const at = fromLocalDateTimeInput('2026-12-27T18:00')!;
  function setup() {
    const onCommit = vi.fn();
    render(<TimeField aria-label="Start at" value={at} onCommit={onCommit} />);
    return { box: screen.getByLabelText<HTMLInputElement>('Start at'), onCommit };
  }

  // Typing 2027 over 2026 goes by way of the years 2, 20 and 202.
  it('counts once you leave it, not at every key', () => {
    const { box, onCommit } = setup();
    fireEvent.change(box, { target: { value: '0202-12-27T18:00' } });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '2027-12-27T18:00' } });
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(fromLocalDateTimeInput('2027-12-27T18:00'));
  });

  it('always has a time in it', () => {
    const { box, onCommit } = setup();
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(box.value).toBe('2026-12-27T18:00');
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('LinesField', () => {
  it('keeps line breaks, and counts once you leave it', () => {
    const onCommit = vi.fn();
    render(<LinesField aria-label="Trackers" value="" onCommit={onCommit} />);
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Trackers' });
    fireEvent.change(box, { target: { value: 'udp://a\nudp://b' } });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith('udp://a\nudp://b');
  });
});

describe('Field', () => {
  it('names and describes its box', () => {
    render(<Field label="Proxy" id="p" note="Empty means direct"><input id="p" aria-describedby="p-note" /></Field>);
    const box = screen.getByRole('textbox', { name: 'Proxy' });
    expect(document.getElementById(box.getAttribute('aria-describedby')!)?.textContent).toBe('Empty means direct');
  });

  it('names a group of things that set it', () => {
    render(<Field label="Backup" group note="To a file"><button type="button">Export…</button></Field>);
    const group = screen.getByRole('group', { name: 'Backup' });
    expect(document.getElementById(group.getAttribute('aria-describedby')!)?.textContent).toBe('To a file');
  });
});

describe('BusyButton', () => {
  it('stays a button the keyboard can be on while it works, and does nothing more', () => {
    const onClick = vi.fn();
    const { rerender } = render(<BusyButton busy={false} onClick={onClick}>Check now</BusyButton>);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Check now' });
    fireEvent.click(button);
    rerender(<BusyButton busy onClick={onClick}>Check now</BusyButton>);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });
});
