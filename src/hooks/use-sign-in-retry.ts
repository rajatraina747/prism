import { useCallback, useRef } from 'react';
import { useHistory, useQueue } from '@/stores/AppProvider';
import { useSubscriptions } from '@/stores/SubscriptionsProvider';
import { signInFailures, type SignInFailures } from '@/stores/sign-in-failures';
import { queueAgain } from '@/stores/build-item';

/** What failed for want of a sign-in on a site, and a way to try it all
 * again. Read when asked, not kept, so a toast's button acts on what is
 * still failed by the time it's pressed. */
export function useSignInRetry() {
  const { items, retryDownload, addToQueue } = useQueue();
  const { items: history, removeFromHistory } = useHistory();
  const { items: subscriptions, checkNow } = useSubscriptions();
  const live = useRef({ items, history, subscriptions });
  live.current = { items, history, subscriptions };

  const find = useCallback((url: string, includeBlocked: boolean): SignInFailures => {
    const { items, history, subscriptions } = live.current;
    return signInFailures({ url, includeBlocked, queue: items, history, subscriptions });
  }, []);

  const retry = useCallback((url: string, includeBlocked: boolean): number => {
    const found = find(url, includeBlocked);
    for (const item of found.queue) retryDownload(item.id);
    for (const item of found.history) {
      addToQueue(queueAgain(item));
      removeFromHistory(item.id);
    }
    if (found.subscriptions.length > 0) void checkNow(found.subscriptions.map(s => s.id));
    return found.count;
  }, [find, retryDownload, addToQueue, removeFromHistory, checkNow]);

  return { find, retry };
}
