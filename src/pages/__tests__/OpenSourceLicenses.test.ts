import { describe, expect, it } from 'vitest';
import page from '../OpenSourceLicenses.tsx?raw';
import manifest from '../../../package.json?raw';

/** Packages the page lists under a product name rather than their own. */
const LISTED_AS: Record<string, string> = {
  react: 'React',
  'react-dom': 'React',
  'react-router-dom': 'React Router',
  'lucide-react': 'Lucide Icons',
  sonner: 'Sonner',
  '@sentry/react': 'Sentry SDK (React + Rust)',
  '@tanstack/react-virtual': 'TanStack Virtual',
  'tauri-plugin-libmpv-api': 'tauri-plugin-libmpv',
};
const listedAs = (pkg: string) =>
  pkg.startsWith('@radix-ui/') ? 'Radix UI' : pkg.startsWith('@tauri-apps/') ? 'Tauri' : LISTED_AS[pkg] ?? pkg;

// The page said React 18 and Vite 5 long after both had moved on, and left
// out libraries whose licences ask to be named.
describe('the licences page', () => {
  const shipped = Object.entries((JSON.parse(manifest) as { dependencies: Record<string, string> }).dependencies);

  it.each(shipped)('names %s at its current major version', (pkg, range) => {
    const version = page.split(`name: '${listedAs(pkg)}', version: '`)[1]?.split("'")[0];
    expect(version, `${pkg} is missing from the page`).toBeDefined();
    // shadcn wraps Radix 1.x and 2.x parts under one entry.
    if (!pkg.startsWith('@radix-ui/')) expect(parseInt(version!)).toBe(parseInt(range.replace(/\D*/, '')));
  });
});
