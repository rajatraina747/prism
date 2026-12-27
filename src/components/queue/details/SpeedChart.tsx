import React from 'react';
import { formatDuration, formatSpeed } from '@/services/utils';
import { stretches, useSpeedTrace, type SpeedMoment } from '@/stores/speed-trace';
import type { DownloadItem } from '@/types/models';
import { t } from '@/i18n';

/** A download that has only just started has the whole width to grow into. */
const SHORTEST_MS = 60_000;
const [WIDE, HIGH] = [1000, 100];

const LINES = [
  { id: 'down', name: t('details.speed.down'), colour: 'hsl(var(--primary))' },
  { id: 'up', name: t('details.speed.up'), colour: 'hsl(var(--muted-foreground))' },
] as const;
type Line = (typeof LINES)[number];

/** How fast it has been going for the last few minutes. */
export function SpeedChart({ item: { id, status } }: { item: DownloadItem }) {
  const moments = useSpeedTrace(id);
  /** Where the pointer is over it, from 0 to 1. */
  const [pointed, setPointed] = React.useState<number | null>(null);
  if (moments.length < 2) return null;

  const end = moments[moments.length - 1].at;
  const start = Math.min(moments[0].at, end - SHORTEST_MS);
  const across = (at: number) => (at - start) / (end - start);
  const fastest = LINES.map(line => ({ line, speed: Math.max(...moments.map(m => m[line.id])) })).filter(f => f.speed > 0);
  const lines = fastest.length > 0 ? fastest.map(f => f.line) : LINES.slice(0, 1);
  const peak = Math.max(1, ...fastest.map(f => f.speed));
  const up = (m: SpeedMoment, line: Line) => 1 - m[line.id] / peak;

  const said = (parts: string[]) => parts.filter(Boolean).join(t('common.separator'));
  const speed = (line: Line, speed: number) => t(`details.speed.${line.id}At`, { speed: formatSpeed(speed) });
  const most = fastest.length > 0 ? t('details.speed.peak', { speed: said(fastest.map(f => speed(f.line, f.speed))) }) : '';
  const ago = (at: number) => t('details.speed.ago', { time: formatDuration(Math.round((end - at) / 1000)) });
  const at = pointed === null ? undefined
    : moments.reduce((near, m) => (Math.abs(across(m.at) - pointed) < Math.abs(across(near.at) - pointed) ? m : near));
  const running = status === 'downloading' || status === 'seeding';

  return (
    <>
      <dt className="py-0.75 text-muted-foreground">{t('details.speed.name')}</dt>
      <dd className="min-w-0 py-1 text-xs text-muted-foreground tabular-nums">
        <div className="flex min-h-4 justify-between gap-4">
          <span className="flex gap-4">
            {lines.length > 1 && lines.map(line => (
              <span key={line.id} className="flex items-center gap-1.5">
                <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: line.colour }} />{line.name}
              </span>
            ))}
          </span>
          <span className="truncate">{at ? said([ago(at.at), ...lines.map(line => speed(line, at[line.id]))]) : most}</span>
        </div>
        <div
          role="img"
          aria-label={said([t('details.speed.chart', { time: formatDuration(Math.round((end - start) / 1000)) }), most])}
          className="relative mt-1 h-16 border-b"
          onPointerMove={e => {
            const { left, width } = e.currentTarget.getBoundingClientRect();
            setPointed((e.clientX - left) / width);
          }}
          onPointerLeave={() => setPointed(null)}
        >
          <svg viewBox={`0 0 ${WIDE} ${HIGH}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
            {lines.map(line => stretches(moments).map(run => (
              <polyline
                key={`${line.id}${run[0].at}`}
                points={run.map(m => `${(across(m.at) * WIDE).toFixed(1)},${(up(m, line) * HIGH).toFixed(1)}`).join(' ')}
                fill="none"
                stroke={line.colour}
                strokeWidth="1.5"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ))).reverse()}
          </svg>
          {at && (
            <div className="pointer-events-none absolute inset-y-0 w-px bg-border" style={{ left: `${across(at.at) * 100}%` }}>
              {lines.map(line => (
                <span key={line.id} className="absolute -left-0.75 size-1.75 -translate-y-1/2 rounded-full ring-2 ring-background" style={{ top: `${up(at, line) * 100}%`, backgroundColor: line.colour }} />
              ))}
            </div>
          )}
        </div>
        <div className="mt-1 flex justify-between">
          <span>{ago(start)}</span>
          <span>{t(running ? 'details.speed.now' : 'common.status.paused')}</span>
        </div>
      </dd>
    </>
  );
}
