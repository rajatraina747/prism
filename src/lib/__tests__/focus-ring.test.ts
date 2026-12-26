import { expect, it } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { ringsForKeysOnly, usingKeys } from '../focus-ring';

it('shows focus rings while the keyboard is used to get around', () => {
  ringsForKeysOnly();
  expect(usingKeys()).toBe(false);
  fireEvent.keyDown(document.body, { key: 'Tab' });
  expect(usingKeys()).toBe(true);
  fireEvent.pointerDown(document.body);
  expect(usingKeys()).toBe(false);
  // A shortcut isn't getting around.
  fireEvent.keyDown(document.body, { key: 'c', metaKey: true });
  fireEvent.keyDown(document.body, { key: 'Shift' });
  fireEvent.keyDown(document.body, { key: 'Alt', altKey: true });
  fireEvent.keyDown(document.body, { key: 'n', altKey: true });
  expect(usingKeys()).toBe(false);
  // How a Mac gets to a button, unless Keyboard navigation is on.
  fireEvent.keyDown(document.body, { key: 'Tab', altKey: true });
  expect(usingKeys()).toBe(true);
});
