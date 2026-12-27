import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Dialog, DialogContent, DialogTitle } from '../dialog';
import { keepPlace } from '../floating';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('keepPlace', () => {
  function setup(height: number) {
    let resized = () => {};
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { resized = cb; } observe() {} disconnect() {} });
    vi.stubGlobal('innerHeight', 800);
    const el = document.createElement('div');
    let now = height;
    Object.defineProperty(el, 'offsetHeight', { get: () => now });
    const stop = keepPlace(el);
    return { top: () => parseInt(el.style.top), grow: (to: number) => { now = to; resized(); }, stop: stop! };
  }

  // What was pressed is still under the pointer: the old ones were centred, so
  // everything in them moved up as more came into them.
  it('leaves the top where it opened as more comes into it', () => {
    const { top, grow } = setup(300);
    expect(top()).toBe(200);
    grow(500);
    expect(top()).toBe(200);
    grow(250);
    expect(top()).toBe(200);
  });

  it('moves up only to keep its foot in the window', () => {
    const { top, grow } = setup(300);
    grow(700);
    expect(top()).toBe(84);
    grow(768);
    expect(top()).toBe(16);
  });

  it('finds a new place when the window changes size, until it closes', () => {
    const { top, stop } = setup(300);
    vi.stubGlobal('innerHeight', 500);
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(top()).toBe(80);
    stop();
    vi.stubGlobal('innerHeight', 800);
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(top()).toBe(80);
  });
});

describe('Dialog', () => {
  function Box() {
    const [text, setText] = useState('');
    return <input aria-label="Name" value={text} onChange={e => setText(e.target.value)} />;
  }
  const dialog = (open: boolean, links: number) => (
    <Dialog open={open}><DialogContent aria-describedby={undefined}><DialogTitle>Add {links} links</DialogTitle><Box /></DialogContent></Dialog>
  );
  /** It takes a moment to fade out, which jsdom doesn't do by itself. */
  const fading = () => {
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation(el => {
      const style = real(el);
      return new Proxy(style, { get: (of, key) => (key === 'animationName' ? el.getAttribute('data-state') === 'closed' ? 'fade-out' : 'fade-in' : Reflect.get(of, key)) });
    });
  };

  it('goes on showing what it did while it fades out', () => {
    fading();
    const { rerender } = render(dialog(true, 4));
    // What it was about is let go of as it closes.
    rerender(dialog(false, 0));
    expect(screen.getByText('Add 4 links')).toBeInTheDocument();
  });

  it('starts afresh each time, even while the last one is still fading', () => {
    fading();
    const { rerender } = render(dialog(true, 4));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'typed' } });
    rerender(dialog(false, 0));
    rerender(dialog(true, 2));
    expect(screen.getByText('Add 2 links')).toBeInTheDocument();
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('');
  });
});
