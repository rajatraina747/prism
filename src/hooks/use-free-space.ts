import { useEffect, useState } from 'react';
import { useService } from '@/services/ServiceProvider';

/** What's left on a folder's disk; null until that's known, or when it can't be. */
export function useFreeSpace(folder?: string): number | null {
  const service = useService();
  const [free, setFree] = useState<number | null>(null);
  useEffect(() => {
    if (!folder) return;
    let live = true;
    service.freeSpace(folder).then(f => { if (live) setFree(f); }, () => { if (live) setFree(null); });
    return () => { live = false; };
  }, [folder, service]);
  return free;
}
