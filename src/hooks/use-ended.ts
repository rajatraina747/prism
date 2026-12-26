import { useLayoutEffect, useRef, useState } from 'react';

/** True from the moment a download ends, for the row that was showing it. */
export function useEnded(status: string): boolean {
  const last = useRef(status);
  const [ended, setEnded] = useState(false);
  useLayoutEffect(() => {
    if (last.current === status) return;
    setEnded(last.current === 'downloading' && (status === 'completed' || status === 'seeding'));
    last.current = status;
  }, [status]);
  return ended;
}
