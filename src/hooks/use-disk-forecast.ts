import { useEffect, useRef, useState } from 'react';
import type { DownloadItem } from '@/types/models';
import { useService } from '@/services/ServiceProvider';
import { folderNeeds, shortfalls, type Shortfall } from '@/stores/disk-forecast';

const REFRESH_MS = 30_000;
/** Adding a playlist changes the queue many times in a row: ask once. */
const SETTLE_MS = 400;

/** Disks the queue won't fit on. Read again when what's in the queue changes
 * and every 30 seconds, not on every progress tick: free space and what's left
 * to download have to be taken at the same moment to be compared. */
export function useDiskForecast(items: DownloadItem[]): Shortfall[] {
  const service = useService();
  const [short, setShort] = useState<Shortfall[]>([]);
  const latest = useRef(items);
  latest.current = items;
  // `stage` too: a finished stream no longer needs its room.
  const waiting = items
    .filter(i => i.status === 'queued' || i.status === 'downloading')
    .map(i => `${i.id}:${i.stage ?? ''}:${i.settings.destination}`)
    .join('|');

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const needs = folderNeeds(latest.current);
      try {
        const disks = needs.length > 0 ? await service.diskSpace(needs.map(n => n.folder)) : [];
        if (live) setShort(shortfalls(needs, disks));
      } catch {
        // Can't tell, so say nothing: each download still checks as it starts.
        if (live) setShort([]);
      }
      // After the answer, not on an interval: a slow network share mustn't pile up calls.
      if (live && needs.length > 0) timer = setTimeout(check, REFRESH_MS);
    };
    timer = setTimeout(check, waiting ? SETTLE_MS : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [service, waiting]);

  return short;
}
