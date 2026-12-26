import React from 'react';
import { ChevronDown, Pause, Play, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Thumb } from '@/components/common';
import { FailureNote } from '@/components/common/FailureNote';
import { Controls, Facts, IconButton, ListRow, MoreMenu, RightClickMenu, type MenuEntry } from '@/components/common/list';
import { Reading } from '@/components/common/motion';
import { SubscriptionOptions } from '@/components/subscriptions/SubscriptionOptions';
import { Button } from '@/components/ui/button';
import { initials } from '@/lib/cover-text';
import { formatDateTime } from '@/lib/datetime';
import { cn } from '@/lib/utils';
import { shortUrl } from '@/services';
import type { EngineErrorCode } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { useSettings } from '@/stores/AppProvider';
import { useSubscriptions } from '@/stores/SubscriptionsProvider';
import type { Subscription } from '@/types/models';
import { t } from '@/i18n';

function checkedWhen(iso: string | undefined, now: Date): string {
  if (!iso) return t('subscriptions.checked.never');
  const mins = Math.floor((now.getTime() - Date.parse(iso)) / 60_000);
  if (mins < 1) return t('subscriptions.checked.now');
  if (mins < 60) return t('subscriptions.checked.minutes', { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t('subscriptions.checked.hours', { n: hours });
  return t('subscriptions.checked.days', { n: Math.floor(hours / 24) });
}

/** A name someone gave can be any length. */
const GIVEN_NAME = 'inline-block max-w-36 truncate align-bottom';

/** One channel, playlist or feed: what it takes, how its last check went, and
 * its own options, opened in place. */
export function SubscriptionRow({ sub, now, optionsOpen, onToggleOptions, onUnsubscribe }: {
  sub: Subscription;
  now: Date;
  optionsOpen: boolean;
  onToggleOptions: () => void;
  onUnsubscribe: () => void;
}) {
  const { checks, checkNow, toggleSubscription, updateSubscription } = useSubscriptions();
  const { preferences } = useSettings();
  const service = useService();
  const optionsId = React.useId();
  const check = checks.get(sub.id);
  const checkIt = () => void checkNow(sub.id);
  const toggle = () => toggleSubscription(sub.id);
  const pauseLabel = t(sub.enabled ? 'subscriptions.pause' : 'subscriptions.resume');

  const isFeed = sub.type === 'rss';
  const category = preferences.categories.find(c => c.id === sub.categoryId)?.name;
  const folder = sub.destination && (sub.destination.split(/[/\\]/).filter(Boolean).pop() ?? sub.destination);
  const rules = [
    [t('subscriptions.options.only'), sub.includeKeywords?.join(', ')],
    [t('subscriptions.options.never'), sub.excludeKeywords?.join(', ')],
    [t('subscriptions.pattern.label'), sub.titlePattern],
  ].filter(([, rule]) => rule).map(([label, value]) => t('common.chosen', { label, value }));

  const menu: MenuEntry[] = [
    { label: t('subscriptions.checkNow'), run: checkIt, disabled: !!check },
    { label: pauseLabel, run: toggle },
    { label: t(sub.audioOnly ? 'subscriptions.toVideo' : 'subscriptions.toAudio'), run: () => updateSubscription(sub.id, { audioOnly: !sub.audioOnly }) },
    { label: t('subscriptions.options.button'), run: onToggleOptions },
    null,
    { label: t('subscriptions.openPage'), run: () => { service.openExternal(sub.url).catch(() => toast.error(t('common.openLinkFailed'))); } },
    {
      label: t('subscriptions.copyLink'),
      run: () => {
        service.copyToClipboard(sub.url)
          .then(() => toast.success(t('queue.table.linkCopied')))
          .catch(() => toast.error(t('queue.table.copyFailed')));
      },
    },
    null,
    { label: t('subscriptions.unsubscribe'), run: onUnsubscribe },
  ];

  return (
    <RightClickMenu actions={menu}>
      <div role="listitem" aria-label={sub.title} data-moves={sub.id} className={cn('relative -mx-2.5 rounded-md px-2.5', !optionsOpen && 'hover:bg-secondary/50')}>
        <ListRow
          picture={
            <Thumb
              key={sub.picture}
              src={sub.picture}
              className={cn('size-13.5', !sub.enabled && 'opacity-60 grayscale')}
              fallbackText={initials(sub.title)}
            />
          }
          title={sub.title}
          state={
            check === 'checking' ? <span className="text-primary">{t('subscriptions.checking')}</span>
              : check === 'waiting' ? <span className="text-muted-foreground">{t('subscriptions.waiting')}</span>
              : !sub.enabled ? <span className="text-muted-foreground">{t('common.status.paused')}</span>
              : sub.lastError && <span className="text-destructive">{t('subscriptions.checkFailed')}</span>
          }
          facts={
            // Only the address gives way, and the rest once there's none left of
            // it: the picture and the name say whose it is.
            <div className="flex">
              <span className="min-w-0 truncate" title={sub.url}>{shortUrl(sub.url)}</span>
              <span className="shrink-0 whitespace-pre">{t('common.separator')}</span>
              <span className="max-w-[calc(100%-3.5rem)] shrink-0 truncate">
                <Facts
                  facts={[
                    isFeed && t('subscriptions.feed'),
                    sub.audioOnly ? t('add.batch.audioOnly') : !isFeed && t('add.batch.video'),
                    !isFeed && !sub.audioOnly && sub.quality,
                    category && <span className={GIVEN_NAME} title={category}>{category}</span>,
                    folder && <span className={GIVEN_NAME} title={sub.destination}>{t('subscriptions.to', { folder })}</span>,
                    rules.length > 0 && <span title={rules.join('\n')}>{t('subscriptions.filtered')}</span>,
                    <span title={sub.lastCheckedAt && formatDateTime(sub.lastCheckedAt)}>{checkedWhen(sub.lastCheckedAt, now)}</span>,
                  ]}
                />
              </span>
            </div>
          }
          actions={
            <Controls>
              <Button aria-expanded={optionsOpen} aria-controls={optionsOpen ? optionsId : undefined} onClick={onToggleOptions}>
                {t('subscriptions.options.button')} <ChevronDown className={cn('transition-transform', optionsOpen && 'rotate-180')} aria-hidden="true" />
              </Button>
              <IconButton icon={RefreshCw} label={t('subscriptions.checkNow')} disabled={!!check} onClick={checkIt} />
              <IconButton icon={sub.enabled ? Pause : Play} label={pauseLabel} onClick={toggle} />
              <MoreMenu actions={menu} label={t('common.moreActionsFor', { title: sub.title })} />
            </Controls>
          }
        >
          {(sub.lastError || optionsOpen) && (
            <div className="space-y-3">
              {sub.lastError && (
                <FailureNote
                  error={{
                    code: 'CHECK_FAILED',
                    message: sub.lastError,
                    category: 'unknown',
                    timestamp: sub.lastCheckedAt ?? sub.addedAt,
                    engineCode: sub.lastErrorCode as EngineErrorCode | undefined,
                  }}
                  url={sub.url}
                  onRetry={checkIt}
                />
              )}
              {optionsOpen && <SubscriptionOptions sub={sub} id={optionsId} />}
            </div>
          )}
        </ListRow>
        {check === 'checking' && <span className="absolute inset-x-2.5 bottom-0 h-0.5 overflow-hidden"><Reading /></span>}
      </div>
    </RightClickMenu>
  );
}
