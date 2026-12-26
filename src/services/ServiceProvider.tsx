import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import type { IPrismService } from './types';
import { errorText } from './errors';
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
 * loading splash. For component tests that render service consumers. */
export function StaticServiceProvider({ service, children }: { service: IPrismService; children: ReactNode }) {
  return <ServiceContext.Provider value={service}>{children}</ServiceContext.Provider>;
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
      <div role="alert" className="flex h-screen w-full flex-col items-center justify-center gap-3 bg-background p-8 text-center">
        <img src={publicAsset("logo-nobg.webp")} alt="" className="w-10 h-10" />
        <h1 className="text-sm font-medium text-foreground">{t('common.startFailed.title')}</h1>
        <p className="max-w-[420px] wrap-break-word text-xs text-muted-foreground">{failure}</p>
        <p className="max-w-[420px] text-xs text-muted-foreground">{t('common.startFailed.hint')}</p>
        <button
          type="button"
          onClick={() => { setFailure(null); setAttempt(n => n + 1); }}
          className="px-4 py-2 rounded-lg bg-primary-fill text-xs font-medium text-primary-foreground hover:bg-primary-fill/90 transition-colors"
        >
          {t('common.tryAgain')}
        </button>
      </div>
    );
  }

  if (!service) {
    // Minimal loading state while service initializes
    return (
      <div className="flex h-screen w-full items-center justify-center bg-background">
        <div className="flex items-center gap-3">
          <img src={publicAsset("logo-nobg.webp")} alt={t('common.appName')} className="w-10 h-10 animate-pulse" />
          <span className="text-sm text-muted-foreground">{t('common.loading')}</span>
        </div>
      </div>
    );
  }

  return (
    <ServiceContext.Provider value={service}>
      {children}
    </ServiceContext.Provider>
  );
}
