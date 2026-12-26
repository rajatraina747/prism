import { toast } from 'sonner';
import { t } from '@/i18n';
import type { CookieBrowser } from '@/types/models';
import type { IPrismService } from '@/services/types';
import type { ClassifiedError } from '@/services/errors';

type OpensBrowser = Pick<IPrismService, 'openInBrowser'>;

/** A page opened to sign in on, until the retry it was for is dealt with. */
export interface SignInTrip {
  browser: CookieBrowser;
  url: string;
  at: number;
}

const TRIP_LASTS_MS = 15 * 60_000;
let trip: SignInTrip | null = null;

/** The sign-in page opened lately, if any (sign-in-return.tsx asks on focus). */
export function currentTrip(now = Date.now()): SignInTrip | null {
  if (trip && now - trip.at > TRIP_LASTS_MS) trip = null;
  return trip;
}

export function endTrip() {
  trip = null;
}

/** Full Disk Access in System Settings, or where to find it by hand. */
export function openFullDiskAccess(service: Pick<IPrismService, 'openFullDiskAccess'>) {
  service.openFullDiskAccess().catch(() => toast.error(t('common.failure.fullDiskAccessFailed')));
}

export interface BrowserSignIn {
  hint: string;
  label: string;
  open: () => void;
}

export const browserName = (browser: CookieBrowser) => t(`common.browsers.${browser}`);

/** Open a page in the browser Prism takes cookies from, or say it couldn't. */
export function openInCookieBrowser(service: OpensBrowser, browser: CookieBrowser, url: string) {
  service.openInBrowser(browser, url)
    .then(() => { trip = { browser, url, at: Date.now() }; })
    .catch(() => toast.error(t('common.failure.openInFailed', { browser: browserName(browser) })));
}

/** The way out of a sign-in wall once a cookie browser is chosen: open the
 * page there and sign in. That browser is often not the one used every day,
 * so "choose a browser where you're logged in" alone leads nowhere. Null when
 * no browser is chosen, or when signing in isn't what's missing. */
export function browserSignIn(
  service: OpensBrowser,
  browser: CookieBrowser | 'none',
  problem: Pick<ClassifiedError, 'category' | 'reason'>,
  url: string | undefined,
): BrowserSignIn | null {
  if (browser === 'none' || problem.category !== 'auth' || problem.reason === 'blocked') return null;
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const name = browserName(browser);
  return {
    hint: t('errors.authInBrowser', { browser: name }),
    label: t('common.failure.openIn', { browser: name }),
    open: () => openInCookieBrowser(service, browser, url),
  };
}
