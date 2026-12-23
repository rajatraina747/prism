import { toast } from 'sonner';
import { t } from '@/i18n';
import type { CookieBrowser } from '@/types/models';
import type { IPrismService } from '@/services/types';
import type { ClassifiedError, EngineErrorCode } from '@/services/errors';

type OpensBrowser = Pick<IPrismService, 'openInBrowser'>;

export interface BrowserSignIn {
  hint: string;
  label: string;
  open: () => void;
}

export const browserName = (browser: CookieBrowser) => t(`settings.page.${browser}`);

/** Open a page in the browser Prism takes cookies from, or say it couldn't. */
export function openInCookieBrowser(service: OpensBrowser, browser: CookieBrowser, url: string) {
  service.openInBrowser(browser, url)
    .catch(() => toast.error(t('common.failure.openInFailed', { browser: browserName(browser) })));
}

/** The way out of a sign-in wall once a cookie browser is chosen: open the
 * page there and sign in. That browser is often not the one used every day,
 * so "choose a browser where you're logged in" alone leads nowhere. Null when
 * no browser is chosen, or when signing in isn't what's missing. */
export function browserSignIn(
  service: OpensBrowser,
  browser: CookieBrowser | 'none',
  problem: Pick<ClassifiedError, 'category'>,
  engineCode: EngineErrorCode | undefined,
  url: string | undefined,
): BrowserSignIn | null {
  if (browser === 'none' || problem.category !== 'auth' || engineCode === 'cookies_blocked') return null;
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const name = browserName(browser);
  return {
    hint: t('errors.authInBrowser', { browser: name }),
    label: t('common.failure.openIn', { browser: name }),
    open: () => openInCookieBrowser(service, browser, url),
  };
}
