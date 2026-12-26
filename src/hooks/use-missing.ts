import { useEffect, useMemo, useRef, useState } from 'react';
import { useService } from '@/services/ServiceProvider';
import { ownPaths } from '@/stores/library';
import type { HistoryItem } from '@/types/models';

/** Which finished downloads have nothing left on disk: moved or deleted
 * outside Prism. Checked when they're first shown and whenever their files
 * change. */
export function useMissing(items: HistoryItem[]): Set<string> {
  const service = useService();
  const [missing, setMissing] = useState<Set<string>>(() => new Set());
  // Keyed on the files themselves, not the list object: every Library change
  // (a label, a removal) sent up to 5,000 paths to be checked again, even
  // when none of them changed. Debounced so a burst of finishes is one check
  // (REVIEW 2026-09-28 P-11).
  const onDisk = useMemo(
    () => items.filter(i => i.status === 'completed').flatMap(i => ownPaths(i).map(path => ({ id: i.id, path }))).slice(0, 5000),
    [items],
  );
  const onDiskKey = useMemo(() => onDisk.map(f => `${f.id}\u0000${f.path}`).join('\n'), [onDisk]);
  const onDiskRef = useRef(onDisk);
  onDiskRef.current = onDisk;
  useEffect(() => {
    const files = onDiskRef.current;
    if (files.length === 0) { setMissing(new Set()); return; }
    let live = true;
    const timer = setTimeout(() => {
      service.missingFiles(files.map(f => f.path))
        .then(gone => {
          if (!live) return;
          // One is missing when nothing of it is left.
          const left = new Set(files.filter((_, n) => !gone[n]).map(f => f.id));
          setMissing(new Set(files.map(f => f.id).filter(id => !left.has(id))));
        })
        .catch(() => { /* a convenience: rows just don't say */ });
    }, 500);
    return () => { live = false; clearTimeout(timer); };
  }, [onDiskKey, service]);
  return missing;
}
