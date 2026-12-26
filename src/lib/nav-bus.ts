// Lets code outside a route component (toasts fired from AppProvider, rows
// deep in a list) ask the app shell — which owns `navigate` — to go somewhere.

/** Where "Set browser cookies" lands. One place to change if Settings moves. */
export const COOKIES_SETTINGS_PATH = '/settings?section=downloads';
/** Where "Update engine" lands. */
export const ENGINE_SETTINGS_PATH = '/settings?section=general/updates';

let listener: ((path: string) => void) | null = null;

export function requestNavigate(path: string) {
  listener?.(path);
}

export function onNavigateRequest(cb: (path: string) => void): () => void {
  listener = cb;
  return () => {
    if (listener === cb) listener = null;
  };
}

// The Add sheet belongs to the shell too: an empty page's "Add a link"
// button opens the same sheet as ⌘N rather than sending people elsewhere.
let addListener: (() => void) | null = null;

export function requestAdd() {
  addListener?.();
}

export function onAddRequest(cb: () => void): () => void {
  addListener = cb;
  return () => {
    if (addListener === cb) addListener = null;
  };
}
