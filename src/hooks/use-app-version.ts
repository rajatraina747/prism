import { useEffect, useState } from 'react';
import { useService } from '@/services/ServiceProvider';

/** Prism's version. Empty until it's known. */
export function useAppVersion(): string {
  const service = useService();
  const [version, setVersion] = useState('');
  useEffect(() => { service.getAppVersion().then(setVersion).catch(() => {}); }, [service]);
  return version;
}
