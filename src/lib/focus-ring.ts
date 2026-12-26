/** Focus rings are for finding your way with the keyboard. Script moves the
 * focus too, to a menu that was clicked or a dialog that came up by itself, and
 * browsers draw a ring for that as if you had tabbed to it. So index.css goes
 * by what's being used: `data-keys` is there while it's the keyboard. */
export function ringsForKeysOnly() {
  const { dataset } = document.documentElement;
  window.addEventListener('pointerdown', () => { delete dataset.keys; }, true);
  window.addEventListener('keydown', e => {
    // ⌘C on something that was clicked isn't finding your way. ⌥Tab is: on a
    // Mac it's what gets to a button, unless Keyboard navigation is on.
    if (e.metaKey || e.ctrlKey || (e.altKey && e.key !== 'Tab') || e.key === 'Shift' || e.key === 'Alt') return;
    dataset.keys = '';
  }, true);
}

/** Whether the keyboard is what's being used. */
export const usingKeys = () => 'keys' in document.documentElement.dataset;
