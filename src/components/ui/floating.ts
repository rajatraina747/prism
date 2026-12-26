import * as React from "react";

// What dialogs and questions have in common.

/** The page behind one: dimmed, but still there. */
export const BEHIND = "floats fixed inset-0 z-50 bg-behind";

/** The window itself. How far down it goes is up to `keepPlace`. */
export const SURFACE =
  "floats fixed left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] -translate-x-1/2 flex-col gap-4 rounded-lg border bg-background p-6 text-foreground shadow-lg outline-hidden";
/** The room it leaves above and below: half of the 2rem in SURFACE. */
const MARGIN = 16;

/** It opens in the middle, or a little above. From then on its top stays where
 * it is as more or less comes into it, so what was pressed is still under the
 * pointer; it moves up only to keep its foot in the window. For its `ref`. */
export function keepPlace(el: HTMLElement | null) {
  if (!el) return;
  let top: number | undefined;
  const place = () => {
    const room = window.innerHeight - el.offsetHeight;
    top = Math.round(Math.max(MARGIN, Math.min(top ?? room * 0.4, room - MARGIN)));
    el.style.top = `${top}px`;
  };
  const afresh = () => { top = undefined; place(); };
  place();
  const resized = new ResizeObserver(place);
  resized.observe(el);
  window.addEventListener("resize", afresh);
  return () => {
    resized.disconnect();
    window.removeEventListener("resize", afresh);
  };
}

/** Whether it's open, for `useShown`. */
export const Open = React.createContext<boolean | undefined>(undefined);

/** What it shows stays in it as it fades out, whatever has become of that by
 * then: "Add 4 links" went by way of "Add 0 links". Every time it opens it
 * starts afresh, even while the last one is still fading. */
export function useShown(children: React.ReactNode) {
  const open = React.useContext(Open) !== false;
  const last = React.useRef({ open, times: 0, children }).current;
  if (open) {
    if (!last.open) last.times++;
    last.children = children;
  }
  last.open = open;
  return React.createElement(React.Fragment, { key: last.times }, last.children);
}

/** Goes first in one and notes what had the focus. Closing it hands the focus
 * back, so the keyboard carries on from there: Radix does that only for a
 * dialog's own trigger, and ours are opened by state. */
export function Opener({ hadRef }: { hadRef: React.RefObject<HTMLElement | null> }) {
  // The earliest effect there is: a field with `autoFocus` takes the focus
  // before any other one runs.
  React.useInsertionEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    // A menu is gone by the time the dialog closes; its button isn't.
    const button = from?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
    hadRef.current = button ? document.getElementById(button) : from;
  }, [hadRef]);
  return null;
}
