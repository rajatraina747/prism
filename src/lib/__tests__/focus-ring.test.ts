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
  expect(usingKeys()).toBe(false);
});
