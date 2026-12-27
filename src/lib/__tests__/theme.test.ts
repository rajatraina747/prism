import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import beforeAnythingIsDrawn from '../../../public/theme.js?raw';
import type { ThemePref } from '../theme';

const root = document.documentElement;

beforeEach(() => { vi.resetModules(); localStorage.clear(); root.className = ''; });
afterEach(() => { vi.unstubAllGlobals(); });

describe.each(['light', 'dark'])('on a computer in %s mode', os => {
  it.each<[ThemePref | undefined, string]>([['light', 'light'], ['dark', 'dark'], ['system', os], [undefined, 'dark']])(
    'a start with the theme %s is %s from the first thing drawn', async (set, drawn) => {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes(os), addEventListener: () => {} }));
      if (set) (await import('../theme')).applyTheme(set);
      root.className = '';
      new Function(beforeAnythingIsDrawn)();
      expect(root.className).toBe(drawn);

      // Prism's own code agrees, so nothing changes when it comes.
      vi.resetModules();
      (await import('../theme')).initTheme();
      expect(root.className).toBe(drawn);
    });
});
