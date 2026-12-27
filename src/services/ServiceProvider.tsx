import { createContext, useContext, useState, useEffect, type ComponentProps, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import type { IPrismService } from './types';
import { errorText } from './errors';
import { Reading } from '@/components/common/motion';
import { Button } from '@/components/ui/button';
import { publicAsset } from "@/lib/public-asset";
import { t } from '@/i18n';

const ServiceContext = createContext<IPrismService | null>(null);

export function useService(): IPrismService {
  const ctx = useContext(ServiceContext);
  if (!ctx) throw new Error('useService must be used within ServiceProvider');
  return ctx;
}

// `isTauri()` checks the internals the runtime always injects — it does not
// need `withGlobalTauri` (off, so page scripts get no `window.__TAURI__`).
function detectEnvironment(): 'tauri' | 'web' {
  return typeof window !== 'undefined' && isTauri() ? 'tauri' : 'web';
}

async function createService(): Promise<IPrismService> {
  let service: IPrismService;
  if (detectEnvironment() === 'tauri') {
    // Dynamic import so the Tauri module is only loaded in desktop builds
    const { TauriPrismService } = await import('./tauri');
    service = new TauriPrismService();
  } else {
    // …and the demo's stand-in only in the web demo.
    const { MockPrismService } = await import('./mock');
    service = new MockPrismService();
  }
  // Preload persistence data before UI renders
  await service.init?.();
  return service;
}

/** Provide an already-constructed service synchronously — no async init, no
 * loading splash. For the About window, and component tests. */
export function StaticServiceProvider({ service, children }: { service: IPrismService; children: ReactNode }) {
  return <ServiceContext.Provider value={service}>{children}</ServiceContext.Provider>;
}

/** The logo and a few words in the middle of the window: there's no app yet. */
function Alone({ children, ...props }: ComponentProps<'div'>) {
  return (
    <div className="flex h-screen w-full flex-col items-center justify-center bg-background p-8 text-center" {...props}>
      <img src={publicAsset("logo-nobg.webp")} alt={t('common.appName')} className="mb-3 size-24" />
      {children}
    </div>
  );
}

/** Prism is mostly there before this has anything to say. */
function Starting() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 500);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <Alone role="status">
      <span className="text-sm text-muted-foreground">{t('common.loading')}</span>
      <span className="relative mt-3 h-0.5 w-24 overflow-hidden"><Reading /></span>
    </Alone>
  );
}

export function ServiceProvider({ children }: { children: ReactNode }) {
  const [service, setService] = useState<IPrismService | null>(null);

  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    createService()
      .then(s => { if (live) setService(s); })
      .catch(e => {
        console.error('Prism could not start', e);
        if (live) setFailure(errorText(e).message);
      });
    return () => { live = false; };
  }, [attempt]);

  if (failure !== null) {
    return (
      <Alone role="alert">
        <h1 className="text-base font-semibold text-foreground">{t('common.startFailed.title')}</h1>
        <p className="mt-1 max-w-[420px] text-sm wrap-break-word text-foreground">{failure}</p>
        <p className="mt-1 max-w-[420px] text-sm text-pretty text-muted-foreground">{t('common.startFailed.hint')}</p>
        <Button variant="primary" className="mt-4" onClick={() => { setFailure(null); setAttempt(n => n + 1); }}>
          {t('common.tryAgain')}
        </Button>
      </Alone>
    );
  }

  if (!service) return <Starting />;

  return (
    <ServiceContext.Provider value={service}>
      {children}
    </ServiceContext.Provider>
  );
}
