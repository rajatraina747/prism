import { useCallback, useState } from 'react';
import { RefreshCw, Rss } from 'lucide-react';
import { UrlInput } from '@/components/add/UrlInput';
import { EmptyState } from '@/components/common';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Moving } from '@/components/common/motion';
import { PageHeader, PickMenu } from '@/components/common/page';
import { useMinuteClock } from '@/components/common/QuietHoursBanner';
import { SubscriptionRow } from '@/components/subscriptions/SubscriptionRow';
import { Button } from '@/components/ui/button';
import { useLinkProblem } from '@/hooks/use-link-problem';
import { offerUndo } from '@/lib/offer-undo';
import { errorText, type ErrorText } from '@/services/errors';
import { useSettings } from '@/stores/AppProvider';
import { useSubscriptions } from '@/stores/SubscriptionsProvider';
import type { Subscription } from '@/types/models';
import { t } from '@/i18n';

/** What was pasted, as a web address; null when it isn't one. */
function asAddress(text: string): string | null {
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  return /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text) ? `https://${text}` : null;
}

/** How often to check, in minutes: the usual ones, and whatever is set. */
const intervals = (current: number) => [...new Set([15, 30, 60, 180, 360, 720, 1440, current])].sort((a, b) => a - b);
function everySoOften(minutes: number): string {
  if (minutes % 1440 === 0) return t('subscriptions.every.days', { count: minutes / 1440 });
  if (minutes % 60 === 0) return t('subscriptions.every.hours', { count: minutes / 60 });
  return t('subscriptions.every.minutes', { count: minutes });
}

export default function Subscriptions() {
  const { items, checks, checkNow, addSubscription, removeSubscription, restoreSubscription } = useSubscriptions();
  const { preferences: { subscriptionCheckIntervalMinutes: interval }, updatePreference } = useSettings();
  const now = useMinuteClock();

  const [adding, setAdding] = useState(false);
  const [refused, setRefused] = useState<{ error: ErrorText; url: string } | null>(null);
  const [addedCount, setAddedCount] = useState(0);
  const subscribe = useCallback(async (text: string) => {
    const url = asAddress(text);
    if (!url) {
      setRefused({ error: { message: t('subscriptions.box.notALink') }, url: '' });
      return;
    }
    setAdding(true);
    setRefused(null);
    try {
      await addSubscription(url);
      setAddedCount(n => n + 1);
    } catch (e) {
      setRefused({ error: errorText(e, t('subscriptions.unreadable')), url });
    } finally {
      setAdding(false);
    }
  }, [addSubscription]);
  const linkProblem = useLinkProblem(refused?.error ?? null, refused?.url ?? '', url => void subscribe(url));

  /** Whose options are open. Any number of them: if one closed another, the
   * button that was clicked would move away. */
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggleOptions = (id: string) => setOpen(was => {
    const now = new Set(was);
    if (!now.delete(id)) now.add(id);
    return now;
  });
  const unsubscribe = (sub: Subscription) => {
    const at = items.indexOf(sub);
    removeSubscription(sub.id);
    offerUndo(t('subscriptions.unsubscribed', { title: sub.title }), () => restoreSubscription(sub, at));
  };

  const enabled = items.filter(s => s.enabled);
  const failed = enabled.filter(s => s.lastError).length;
  const active = enabled.length - failed;
  const paused = items.length - enabled.length;
  const note = [
    active > 0 && t('subscriptions.note.active', { count: active }),
    paused > 0 && t('queue.note.paused', { count: paused }),
    failed > 0 && t('subscriptions.note.failed', { count: failed }),
  ].filter(Boolean).join(t('common.separator'));
  const cantCheck = enabled.length === 0 ? t('subscriptions.allPaused') : enabled.every(s => checks.has(s.id)) ? t('subscriptions.checkingAll') : null;

  return (
    <div className="page-container mx-auto max-w-4xl">
      <PageHeader title={t('shell.nav.subscriptions')} note={note}>
        {items.length > 0 && (
          <DisabledReason reason={cantCheck}>
            <Button disabled={!!cantCheck} onClick={() => void checkNow()}><RefreshCw /> {t('subscriptions.checkAll')}</Button>
          </DisabledReason>
        )}
      </PageHeader>

      <div className="mb-6">
        <UrlInput
          words={{
            label: t('subscriptions.box.label'),
            placeholder: t('subscriptions.box.placeholder'),
            submit: t('subscriptions.box.subscribe'),
            busy: t('subscriptions.box.busy'),
          }}
          onSubmit={text => void subscribe(text)}
          isLoading={adding}
          {...linkProblem}
          onErrorClear={() => setRefused(null)}
          clearSignal={addedCount}
        />
        <div className="mt-2 flex min-h-7 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>{t('subscriptions.onlyNew')}</span>
          <PickMenu
            label={t('subscriptions.interval')}
            value={String(interval)}
            options={intervals(interval).map(m => ({ id: String(m), label: everySoOften(m) }))}
            onPick={m => updatePreference('subscriptionCheckIntervalMinutes', Number(m))}
            size="sm"
          />
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState icon={Rss} title={t('subscriptions.emptyTitle')} description={t('subscriptions.emptyDescription')} />
      ) : (
        <Moving order={items.map(s => (open.has(s.id) ? `${s.id}+` : s.id)).join()}>
          {/* Newest first: what was just added settles in under the box. */}
          <div role="list" aria-label={t('subscriptions.listLabel')}>
            {[...items].reverse().map(sub => (
              <SubscriptionRow
                key={sub.id}
                sub={sub}
                now={now}
                optionsOpen={open.has(sub.id)}
                onToggleOptions={() => toggleOptions(sub.id)}
                onUnsubscribe={() => unsubscribe(sub)}
              />
            ))}
          </div>
        </Moving>
      )}
    </div>
  );
}
