import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common';
import { Segments } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { formatBucket, formatDate, formatDateTime, formatTimeRange } from '@/lib/datetime';
import { formatBytes } from '@/services';
import { useService } from '@/services/ServiceProvider';
import { formatSpeed } from '@/services/utils';
import { useStats } from '@/stores/AppProvider';
import { speedSeries, type SpeedPeriod, type SpeedSample } from '@/stores/speed-history';
import { ACTIVITY_PERIODS, chartBuckets, engineTotals, periodTotals, topBy, type ActivityPeriod, type StatsEngine } from '@/stores/stats';
import { t, locale } from '@/i18n';

// Charts are drawn by hand, the way the player's speed graph is: a handful of
// bars doesn't justify a charting library, and these stay in step with the
// app's own colours for free.

const ENGINE_LABELS: Record<StatsEngine, string> = {
  ytdlp: t('library.activity.engines.ytdlp'),
  torrent: t('library.activity.engines.torrent'),
  direct: t('library.activity.engines.direct'),
};

const SPEED_PERIODS: { id: SpeedPeriod; label: string }[] = [
  { id: '24h', label: t('library.activity.speedPeriods.24h') },
  { id: '7d', label: t('library.activity.speedPeriods.7d') },
];

const number = (n: number) => n.toLocaleString(locale());

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold text-foreground tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

const heading = 'text-sm font-semibold text-foreground';
/** A heading and a chart. The two beside each other share their rows, so the
 * charts stay level when one's heading takes more room. */
const chart = 'row-span-2 grid min-w-0 grid-rows-subgrid gap-y-0';

/** The most first. The bars go by size; the count rides along. */
function Breakdown({ title, rows, empty }: {
  title: string;
  rows: { key: string; items: number; bytes: number }[];
  empty: string;
}) {
  const most = Math.max(1, ...rows.map(r => r.bytes));
  return (
    <div className="min-w-0">
      <h3 className={heading}>{title}</h3>
      {rows.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">{empty}</p> : (
        <ul className="mt-2 space-y-2">
          {rows.map(row => (
            <li key={row.key}>
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className="truncate text-foreground" title={row.key}>{row.key}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{formatBytes(row.bytes)}{t('common.separator')}{number(row.items)}</span>
              </div>
              <div className="mt-1 h-1 rounded-full bg-primary/70" style={{ width: `${Math.max(1, (row.bytes / most) * 100)}%` }} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Bars over time, with what the first and last stand for underneath. The
 * whole column answers the pointer, not just the bar, or a short bar can't be
 * pointed at. */
function TimeBars({ bars, label, from, to }: {
  bars: { key: string; value: number; title: string }[];
  label: string;
  from: string;
  to: string;
}) {
  const tallest = Math.max(1, ...bars.map(b => b.value));
  return (
    <div className="mt-3">
      <div className="flex h-24 border-b" role="img" aria-label={label}>
        {bars.map(b => (
          <div key={b.key} title={b.title} className="group flex min-w-0 flex-1 items-end px-px">
            {b.value > 0 && (
              <div
                className="w-full rounded-t-sm bg-primary/70 transition-colors group-hover:bg-primary"
                style={{ height: `${Math.max(3, (b.value / tallest) * 100)}%` }}
              />
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground">
        <span>{from}</span>
        <span>{to}</span>
      </div>
    </div>
  );
}

/** How fast downloads went, over the last day or week. `samples` is null
 * until they are read. */
function SpeedChart({ samples, failed }: { samples: SpeedSample[] | null; failed: boolean }) {
  const [period, setPeriod] = useState<SpeedPeriod>('24h');
  const series = useMemo(() => speedSeries(samples ?? [], period), [samples, period]);
  const figures = { average: formatSpeed(series.average), peak: formatSpeed(series.peak) };
  const when = (bar: (typeof series.bars)[number]) => formatTimeRange(bar.from, bar.to, period === '7d');
  return (
    <div className={chart}>
      <div className="flex flex-wrap items-center gap-x-3">
        <h3 className={`${heading} flex h-7 items-center`}>{t('library.activity.speedTitle')}</h3>
        {series.peak > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">{t('library.activity.speedSummary', figures)}</span>
        )}
        <div className="ml-auto">
          <Segments label={t('library.activity.speedPeriod')} options={SPEED_PERIODS} value={period} onPick={setPeriod} />
        </div>
      </div>
      {series.peak > 0 ? (
        <TimeBars
          bars={series.bars.map(b => ({
            key: b.from.toISOString(),
            value: b.average,
            title: b.average > 0
              ? t('library.activity.speedBar', { when: when(b), average: formatSpeed(b.average), peak: formatSpeed(b.peak) })
              : t('library.activity.speedBarIdle', { when: when(b) }),
          }))}
          label={t('library.activity.speedChartLabel', { ...figures, period: SPEED_PERIODS.find(p => p.id === period)?.label })}
          from={formatDateTime(series.bars[0].from.toISOString())}
          to={t('library.activity.now')}
        />
      ) : (samples || failed) && (
        <p className="mt-2 text-xs text-muted-foreground">{t(failed ? 'library.activity.speedFailed' : 'library.activity.speedEmpty')}</p>
      )}
    </div>
  );
}

/** Lifetime download counters, over the Library when asked for: a page of its
 * own until 2.6, which it didn't need. */
export function Activity() {
  const { stats, resetStats } = useStats();
  const [period, setPeriod] = useState<ActivityPeriod>(30);
  const [confirmReset, setConfirmReset] = useState(false);
  const service = useService();
  const [speed, setSpeed] = useState<{ samples: SpeedSample[] | null; failed: boolean }>({ samples: null, failed: false });
  const readSpeed = useCallback(() => {
    service.speedHistory()
      .then(samples => setSpeed({ samples, failed: false }))
      // What was read before is still true; only say so when there is nothing.
      .catch(() => setSpeed(s => (s.samples ? s : { samples: null, failed: true })));
  }, [service]);
  useEffect(() => {
    readSpeed();
    const timer = setInterval(readSpeed, 60_000);
    return () => clearInterval(timer);
  }, [readSpeed]);
  const days = useMemo(() => chartBuckets(stats, period), [stats, period]);
  const inPeriod = useMemo(() => periodTotals(stats, period), [stats, period]);
  const periodLabel = ACTIVITY_PERIODS.find(p => p.id === period)?.label ?? '';
  const categories = useMemo(() => topBy(stats.byCategory), [stats]);

  return (
    <section aria-label={t('library.activity.title')} className="mb-5 space-y-6 border-b pb-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segments label={t('library.activity.period')} options={ACTIVITY_PERIODS} value={period} onPick={setPeriod} />
        <Button onClick={() => setConfirmReset(true)}>{t('library.activity.reset')}</Button>
      </div>

      <dl className="flex flex-wrap gap-x-12 gap-y-3">
        <Figure label={t('library.activity.downloaded', { period: periodLabel })} value={formatBytes(inPeriod.bytes)} />
        <Figure label={t('library.activity.completed', { period: periodLabel })} value={number(inPeriod.items)} />
        {/* Only completions are kept per day, so these two are lifetime figures. */}
        <Figure label={t('library.activity.failedAllTime')} value={number(stats.failed)} />
        <Figure label={t('library.activity.canceledAllTime')} value={number(stats.canceled)} />
        {/* Upload is only ever counted live — nothing in history records it, so
            it can't be backfilled. Saying so beats showing a number that looks
            like a lifetime total and isn't. */}
        {stats.uploadedSince && (
          <Figure
            label={t('library.activity.uploaded')}
            value={formatBytes(stats.uploadedBytes)}
            hint={t('library.activity.uploadedHint', { since: formatDate(stats.uploadedSince) })}
          />
        )}
      </dl>

      <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
        <div className={chart}>
          <h3 className={`${heading} flex h-7 items-center`}>
            {period === 'all' ? t('library.activity.allTimeByMonth') : period === 365 ? t('library.activity.yearByMonth') : t('library.activity.lastPeriod', { period: periodLabel })}
          </h3>
          {inPeriod.bytes === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">{t('library.activity.chartEmpty')}</p>
          ) : (
            <TimeBars
              bars={days.map(d => ({
                key: d.label,
                value: d.bytes,
                title: t('library.activity.bar', { label: formatBucket(d.label), size: formatBytes(d.bytes), count: d.items }),
              }))}
              label={t('library.activity.chartLabel', { period: periodLabel })}
              from={days[0] ? formatBucket(days[0].label) : ''}
              to={days.length > 0 ? formatBucket(days[days.length - 1].label) : ''}
            />
          )}
        </div>
        <SpeedChart {...speed} />
        <Breakdown
          title={t('library.activity.byEngine')}
          rows={engineTotals(stats).filter(e => e.items > 0).sort((a, b) => b.bytes - a.bytes).map(e => ({ key: ENGINE_LABELS[e.engine], items: e.items, bytes: e.bytes }))}
          empty={t('library.activity.engineEmpty')}
        />
        <Breakdown title={t('library.activity.bySite')} rows={topBy(stats.bySite)} empty={t('library.activity.siteEmpty')} />
        {categories.length > 0 && <Breakdown title={t('library.activity.byCategory')} rows={categories} empty="" />}
      </div>

      <p className="text-xs text-muted-foreground">{t('library.activity.footnote')}</p>

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={t('library.activity.resetTitle')}
        description={t('library.activity.resetDescription')}
        confirmLabel={t('library.activity.resetConfirm')}
        destructive
        onConfirm={() => {
          resetStats();
          setConfirmReset(false);
          service.clearSpeedHistory().catch(() => toast.error(t('library.activity.speedClearFailed'))).finally(readSpeed);
        }}
      />
    </section>
  );
}
