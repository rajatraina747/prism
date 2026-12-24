import { HardDrive } from 'lucide-react';
import type { DownloadItem } from '@/types/models';
import { useDiskForecast } from '@/hooks/use-disk-forecast';
import { formatBytes } from '@/services';
import { cn } from '@/lib/utils';
import { t } from '@/i18n';

/** Says before a disk fills up that the queue won't all fit on it. Goes away
 * by itself once it does. */
export function DiskForecastBanner({ items, className }: { items: DownloadItem[]; className?: string }) {
  const short = useDiskForecast(items);
  if (short.length === 0) return null;
  return (
    <div role="status" className={cn('flex items-start gap-2.5 px-3 py-2 rounded-lg bg-warning/10 border border-warning/25 text-xs', className)}>
      <HardDrive className="w-3.5 h-3.5 mt-px text-warning shrink-0" aria-hidden="true" />
      <div className="flex-1 min-w-0 space-y-0.5 text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
        <p className="font-medium text-foreground">{t('common.diskForecast.title')}</p>
        {short.map(s => {
          const values = { folder: s.folder, needed: formatBytes(s.needed), free: formatBytes(s.free) };
          return (
            <p key={s.folder}>
              {s.otherFolders > 0
                ? t('common.diskForecast.shortMore', { ...values, count: s.otherFolders })
                : t('common.diskForecast.short', values)}
              {s.unknown > 0 && ` ${t('common.diskForecast.unknown', { count: s.unknown })}`}
            </p>
          );
        })}
        <p>{t('common.diskForecast.hint')}</p>
      </div>
    </div>
  );
}
