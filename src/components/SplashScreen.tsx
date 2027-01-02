import React from 'react';
import { publicAsset } from '@/lib/public-asset';
import { t } from '@/i18n';

/** How long the light is looked at before it goes. */
const LIT_MS = 1700;

/** Every time the app is started: light goes through the logo's prism, then both logos
 * go to their places in the sidebar and the app comes in round them. A click
 * or a key ends it. How it looks is under "The splash" in index.css. */
export function SplashScreen({ onFinished }: { onFinished: () => void }) {
  const root = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const splash = root.current;
    if (!splash) return;
    const fade = (part: string, delay: number, duration: number) =>
      splash.querySelectorAll(part).forEach(el => el.animate({ opacity: 0 }, { delay, duration, easing: 'ease-out', fill: 'forwards' }));
    const finish = (animations: Animation[]) => void Promise.all(animations.map(a => a.finished)).then(onFinished);

    // The sidebar's own logos stay out of sight until these have got there.
    const homes: HTMLElement[] = [];
    const showHomes = () => homes.forEach(home => { home.style.visibility = ''; });
    const goHome = () => {
      splash.style.pointerEvents = 'none';
      fade('.splash-beam', 0, 160);
      fade('.splash-fan, .splash-spark, .splash-name', 60, 200);
      fade('.splash-night', 420, 360);
      finish([...splash.querySelectorAll<HTMLElement>('[data-home]')].flatMap(el => {
        const home = document.querySelector<HTMLElement>(`aside img[src="${el.dataset.home}"]`);
        if (!home) return [];
        homes.push(home);
        const [from, to] = [el.getBoundingClientRect(), home.getBoundingClientRect()];
        const [x, y] = [to.x + to.width / 2 - from.x - from.width / 2, to.y + to.height / 2 - from.y - from.height / 2];
        const { opacity } = getComputedStyle(home);
        home.style.visibility = 'hidden';
        return el.animate(
          { transform: `translate(${x}px, ${y}px) scale(${to.width / from.width})`, opacity },
          { delay: 160, duration: 620, easing: 'cubic-bezier(0.4, 0, 0.1, 1)', fill: 'forwards' },
        );
      }));
    };
    const skip = () => {
      showHomes();
      finish([splash.animate({ opacity: 0 }, { duration: 150, fill: 'forwards' })]);
    };

    const timer = setTimeout(goHome, LIT_MS);
    window.addEventListener('keydown', skip, { once: true });
    window.addEventListener('pointerdown', skip, { once: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', skip);
      window.removeEventListener('pointerdown', skip);
      showHomes();
    };
  }, [onFinished]);

  const [logo, mark] = [publicAsset('logo-nobg.webp'), publicAsset('rainacorp-logo.webp')];
  return (
    <div ref={root} aria-hidden="true" className="splash">
      <div className="splash-night" />
      <div className="splash-stage">
        <span className="splash-beam" />
        <span className="splash-fan" />
        <div data-home={logo} className="absolute inset-0">
          <img src={logo} alt="" className="splash-unlit" />
          <img src={logo} alt="" className="splash-lit" />
        </div>
        <span className="splash-spark" />
      </div>
      <div className="splash-maker">
        <img data-home={mark} src={mark} alt="" className="size-14" />
        <span className="splash-name text-sm text-muted-foreground">{t('common.byCompany')}</span>
      </div>
    </div>
  );
}
