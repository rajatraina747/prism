import { useCookieBrowser } from '@/stores/AppProvider';
import { useService } from '@/services/ServiceProvider';
import { classifyError, conciseError, type ErrorText } from '@/services/errors';
import { browserSignIn } from '@/lib/browser-sign-in';
import { requestNavigate, COOKIES_SETTINGS_PATH, ENGINE_SETTINGS_PATH } from '@/lib/nav-bus';
import { t } from '@/i18n';

type Fix = { label: string; onClick: () => void };

/** A link that couldn't be read, for the box it's in: the engine's line, what
 * to do about it, and what can put it right, likeliest first. What Prism
 * itself has to say (you're already subscribed) needs no advice. */
export function useLinkProblem(error: ErrorText | null, url: string, retry: (url: string) => void): {
  error: string | null;
  errorHint?: string;
  errorActions?: Fix[];
} {
  const service = useService();
  const cookieBrowser = useCookieBrowser();
  if (!error?.engineCode) return { error: error?.message ?? null };
  const problem = classifyError(error.message, error.engineCode);
  const signIn = browserSignIn(service, cookieBrowser, problem, url);
  const fixes: (Fix | false | null)[] = [
    signIn && { label: signIn.label, onClick: signIn.open },
    problem.action === 'cookies' && { label: t('common.failure.setCookies'), onClick: () => requestNavigate(COOKIES_SETTINGS_PATH) },
    problem.action === 'engine' && { label: t('common.failure.updateEngine'), onClick: () => requestNavigate(ENGINE_SETTINGS_PATH) },
    problem.action === 'retry' && !!url && { label: t('common.retry'), onClick: () => retry(url) },
  ];
  return {
    error: conciseError(error.message),
    errorHint: signIn?.hint ?? problem.suggestion,
    errorActions: fixes.filter((fix): fix is Fix => !!fix),
  };
}
