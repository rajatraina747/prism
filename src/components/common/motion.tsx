import React from 'react';

// What moves in the app (ROADMAP, Design language): only what has just
// changed, once. The CSS half is under "Motion" in index.css.

/** CSS answers to "Reduce motion" by itself; this is for what's moved here. */
export function mayMove() {
  return typeof Element.prototype.animate === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Lights up what you've been brought to, as it may not be at the top. */
export function pointOut(el: HTMLElement) {
  if (!mayMove()) return;
  const lit = (colour: string) => ({ backgroundColor: colour, boxShadow: `0 0 0 10px ${colour}` });
  el.animate([lit('hsl(var(--primary) / 0.16)'), lit('hsl(var(--primary) / 0)')], { duration: 1400, easing: 'ease-out' });
}

/** Brings what has just been opened into view, as it may be below the window.
 * For its `ref`. */
export function bringIntoView(el: HTMLElement | null) {
  el?.scrollIntoView({ block: 'nearest', behavior: mayMove() ? 'smooth' : 'auto' });
}

const SETTLE: KeyframeAnimationOptions = { duration: 280, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
const LEAVE: KeyframeAnimationOptions = { duration: 140, easing: 'ease-out', fill: 'forwards' };

type Places = Map<string, { el: HTMLElement; at: DOMRect }>;

/** Lists whose rows slide to their new places when some come, go or trade
 * places. Everything that should travel carries `data-moves` with a name that
 * stays its own, from one list to the next. New ones settle in; ones that are
 * gone fade where they were.
 *
 * A class, because only `getSnapshotBeforeUpdate` can see where everything is
 * just before the page changes. */
export class Moving extends React.Component<{
  /** Which rows there are, in order: things move when this changes. */
  order: string;
  /** What's being shown. Another filter or search just shows its rows. */
  view?: string;
  className?: string;
  children: React.ReactNode;
}> {
  private box = React.createRef<HTMLDivElement>();
  /** React renders nothing in here, so rows it has let go of can fade in it. */
  private gone = React.createRef<HTMLDivElement>();
  private running: Animation[] = [];

  private places(): Places {
    const all = this.box.current?.querySelectorAll<HTMLElement>('[data-moves]') ?? [];
    return new Map([...all].map(el => [el.dataset.moves!, { el, at: el.getBoundingClientRect() }]));
  }

  getSnapshotBeforeUpdate(prev: Readonly<Moving['props']>): Places | null {
    const { order, view } = this.props;
    return prev.order !== order && prev.view === view && mayMove() ? this.places() : null;
  }

  componentDidUpdate(_props: unknown, _state: unknown, before: Places | null) {
    if (!before) return;
    // Measured above wherever a slide had got to; from here on, where things rest.
    this.running.forEach(a => a.cancel());
    const now = this.places();
    const run = (el: HTMLElement, frames: Keyframe[], how = SETTLE) => {
      const animation = el.animate(frames, how);
      this.running.push(animation);
      return animation;
    };
    this.running = [];
    for (const [name, { el, at }] of now) {
      const was = before.get(name)?.at;
      if (!was) {
        run(el, [{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }]);
        continue;
      }
      const [x, y] = [was.left - at.left, was.top - at.top];
      const far = Math.round(Math.hypot(x, y));
      if (far < 1) continue;
      // To another line of a grid: it would fly across all the others.
      if (Math.abs(x) >= 1 && Math.abs(y) >= 1) {
        run(el, [{ opacity: 0 }, { opacity: 1 }]);
        continue;
      }
      // They pass each other: the one with furthest to go is on top, and none
      // shows through another.
      const solid = { zIndex: far, backgroundColor: 'hsl(var(--background))' };
      run(el, [{ transform: `translate(${x}px, ${y}px)`, ...solid }, { transform: 'none', ...solid }]);
    }
    const layer = this.gone.current;
    if (!layer) return;
    const origin = layer.getBoundingClientRect();
    for (const [name, { el, at }] of before) {
      if (now.has(name) || el.isConnected) continue;
      delete el.dataset.moves;
      Object.assign(el.style, {
        position: 'absolute', margin: '0',
        left: `${at.left - origin.left}px`, top: `${at.top - origin.top}px`, width: `${at.width}px`,
      });
      layer.append(el);
      run(el, [{ opacity: 1 }, { opacity: 0 }], LEAVE).finished.then(() => el.remove(), () => el.remove());
    }
  }

  render() {
    return (
      // Isolated: what's on top in here stays under menus and dialogs.
      <div ref={this.box} className={this.props.className} style={{ position: 'relative', isolation: 'isolate' }}>
        {this.props.children}
        <div ref={this.gone} aria-hidden="true" className="pointer-events-none absolute inset-0" />
      </div>
    );
  }
}

/** A light passing along the line it's in, while something is at work and
 * there's no telling how far along it is. */
export function Reading() {
  return <span aria-hidden="true" className="reading" />;
}

/** A download ending: light runs along its line and leaves as the spectrum,
 * as it does in the logo. It plays once, when it appears. */
export function Refraction() {
  return (
    <span aria-hidden="true" className="refraction absolute inset-0 overflow-hidden">
      <span className="refraction-colours" />
      <span className="refraction-light" />
    </span>
  );
}
