import { useEffect } from 'react';
import { toast } from 'sonner';
import { t } from '@/i18n';
import { browserName, currentTrip, endTrip } from '@/lib/browser-sign-in';
import { useSignInRetry } from '@/hooks/use-sign-in-retry';

const TOAST = 'after-sign-in';

/** Back from signing in: offer to retry everything on that site that failed
 * for want of it. Offered, not done, because Prism can't tell whether the
 * sign-in happened. Asked again on each return until used, dismissed or
 * fifteen minutes old. */
export function SignInReturn() {
  const { find, retry } = useSignInRetry();
  useEffect(() => {
    const onFocus = () => {
      const trip = currentTrip();
      if (!trip) return;
      const { count } = find(trip.url, false);
      if (count === 0) return;
      toast(t('common.failure.afterSignIn', { count }), {
        id: TOAST,
        description: t('common.failure.afterSignInNote', { browser: browserName(trip.browser) }),
        duration: 20_000,
        action: { label: t('common.retry'), onClick: () => { endTrip(); retry(trip.url, false); } },
        onDismiss: endTrip,
      });
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [find, retry]);
  return null;
}
