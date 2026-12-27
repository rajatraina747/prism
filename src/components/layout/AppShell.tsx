import React from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useQueue, useQueueActions, useHistory, useSettings } from '@/stores/AppProvider';
import { useEngineStatus, publishEngineInfo } from '@/stores/engine-status';
import { useService } from '@/services/ServiceProvider';
import { useThemeSync } from '@/hooks/use-theme-sync';
import { useDropToAdd } from '@/hooks/use-drop-to-add';
import { usePlayerAvailable } from '@/hooks/use-player-available';
import { pushDeepLink } from '@/lib/deep-link-bus';
import type { BatchChoice } from '@/types/models';
import { setRemoteImagesAllowed } from '@/lib/remote-images';
import { onNavigateRequest, onAddRequest } from '@/lib/nav-bus';
import { onStoreProblem, describeStoreProblem } from '@/lib/store-problems';
import { AddSheet, MOD_KEY } from '@/components/add/AddSheet';
import { CreateTorrentDialog } from '@/components/add/CreateTorrentDialog';
import { OutboundLink } from '@/components/common';
import { toast } from 'sonner';
import {
  ArrowDownToLine,
  Library as LibraryIcon,
  Rss,
  Settings2,
  Plus,
  PlayCircle,
} from 'lucide-react';
import { publicAsset } from "@/lib/public-asset";
import { COMPANY_URL } from '@/lib/links';
import { playAFile } from '@/lib/play';
import { t } from '@/i18n';

const NAV_ITEMS = [
  { path: '/', icon: ArrowDownToLine, label: t('shell.nav.downloads') },
  { path: '/subscriptions', icon: Rss, label: t('shell.nav.subscriptions') },
  { path: '/library', icon: LibraryIcon, label: t('shell.nav.library') },
] as const;

/** Pages reached from Settings, which keep Settings lit in the sidebar. */
const UNDER_SETTINGS = ['/privacy', '/terms', '/licenses'];

/** One place to go. Below 1000px only its icon shows. */
function NavItem({ path, icon: Icon, label, current, children }: {
  path: string; icon: React.ElementType; label: string;
  /** Lit without being open: Settings, while on a page under it. */
  current?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <NavLink
      to={path}
      end={path === '/'}
      title={label}
      className={({ isActive }) => cn(
        ROW, 'relative max-[999px]:py-2.5',
        isActive || current ? 'bg-sidebar-accent text-sidebar-accent-foreground [&_svg]:text-primary' : QUIET,
      )}
    >
      <Icon className="size-4 shrink-0" strokeWidth={1.8} />
      <span className="max-[999px]:sr-only">{label}</span>
      {children}
    </NavLink>
  );
}

const ROW = 'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors max-[999px]:justify-center max-[999px]:px-0';
const QUIET = 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground';
/** A number at the end of a row; over the icon's corner when that's all there is. */
const COUNT = 'text-xs font-normal tabular-nums max-[999px]:absolute max-[999px]:right-1.5 max-[999px]:top-0';

function SidebarNav({ onAdd }: { onAdd: () => void }) {
  const { items: queueItems } = useQueue();
  const { items: historyItems } = useHistory();
  const activeCount = queueItems.filter(i => i.status === 'downloading' || i.status === 'queued').length;
  const failedCount = historyItems.filter(i => i.status === 'failed').length;
  const engine = useEngineStatus();
  const playerAvailable = usePlayerAvailable();
  const service = useService();
  const { pathname } = useLocation();

  return (
    <aside aria-label={t('shell.navigation')} className="w-[220px] min-w-[220px] max-[999px]:w-16 max-[999px]:min-w-16 h-screen flex flex-col border-r border-sidebar-border bg-sidebar select-none">
      {/* Brand. Below 1000px the sidebar is icons only, and this is the logo. */}
      <div className="flex flex-col items-center gap-1.5 px-4 pt-5 pb-4 max-[999px]:h-[72px] max-[999px]:justify-center max-[999px]:p-0">
        <img src={publicAsset("logo-nobg.webp")} alt={t('common.appName')} className="size-24 object-contain shrink-0 max-[999px]:size-11" />
        <div className="min-w-0 text-center max-[999px]:sr-only">
          <p className="text-base font-semibold tracking-tight text-foreground leading-tight whitespace-nowrap flex items-center justify-center gap-2">
            {t('common.appName')}
            {service.isDemo && (
              <span
                title={t('shell.demoTitle')}
                className="text-warning text-xs font-medium"
              >
                {t('shell.demo')}
              </span>
            )}
          </p>
          <p className="text-xs text-muted-foreground leading-tight whitespace-nowrap">{t('common.byCompany')}</p>
        </div>
      </div>

      <div className="space-y-1 px-3 max-[999px]:px-2">
        <button
          type="button"
          onClick={onAdd}
          title={t('shell.addTitle', { key: `${MOD_KEY}N` })}
          aria-keyshortcuts={MOD_KEY === '⌘' ? 'Meta+N' : 'Control+N'}
          className={cn(ROW, 'bg-primary-fill text-primary-foreground hover:bg-primary-fill/90 max-[999px]:py-2.5')}
        >
          <Plus className="size-4 shrink-0" strokeWidth={2} />
          <span className="max-[999px]:sr-only">{t('shell.add')}</span>
          <kbd className="ml-auto font-sans text-xs font-normal opacity-80 max-[999px]:hidden">{MOD_KEY}N</kbd>
        </button>
        {playerAvailable && (
          <button
            type="button"
            onClick={playAFile}
            title={t('shell.playTitle', { key: `${MOD_KEY}O` })}
            aria-keyshortcuts={MOD_KEY === '⌘' ? 'Meta+O' : 'Control+O'}
            className={cn(ROW, 'bg-sidebar-accent text-sidebar-accent-foreground hover:bg-muted max-[999px]:py-2.5')}
          >
            <PlayCircle className="size-4 shrink-0" strokeWidth={1.8} />
            <span className="max-[999px]:sr-only">{t('common.empty.playFile')}</span>
            <kbd className="ml-auto font-sans text-xs font-normal text-muted-foreground max-[999px]:hidden">{MOD_KEY}O</kbd>
          </button>
        )}
      </div>

      <nav className="mt-5 flex-1 space-y-0.5 overflow-y-auto px-3 max-[999px]:px-2">
        {NAV_ITEMS.map(item => (
          <NavItem key={item.path} {...item}>
            {/* Failed ones wait under Downloads, in Needs attention. */}
            {item.path === '/' && (activeCount > 0 || failedCount > 0) && (
              <span className="ml-auto flex gap-2 max-[999px]:contents">
                {activeCount > 0 && <span className={cn(COUNT, 'text-muted-foreground')}>{activeCount}</span>}
                {failedCount > 0 && (
                  <span title={t('shell.failedCount', { count: failedCount })} className={cn(COUNT, 'text-destructive', activeCount > 0 && 'max-[999px]:top-auto max-[999px]:bottom-0')}>{failedCount}</span>
                )}
              </span>
            )}
          </NavItem>
        ))}
      </nav>

      <div className="px-3 pb-3 max-[999px]:px-2">
        <OutboundLink
          href={COMPANY_URL}
          title={t('shell.companyLink')}
          className="flex flex-col items-center gap-1 py-2 mb-2 rounded-md text-muted-foreground hover:text-foreground transition-colors group"
        >
          <img src={publicAsset("rainacorp-logo.webp")} alt="" className="w-7 h-7 object-contain opacity-70 group-hover:opacity-100 transition-opacity" />
          <span className="text-xs font-semibold tracking-wide whitespace-nowrap max-[999px]:sr-only">{t('shell.product')}</span>
          <span className="text-xs whitespace-nowrap max-[999px]:sr-only">{t('shell.domain')}</span>
        </OutboundLink>
        <NavItem path="/settings" icon={Settings2} label={t('shell.nav.settings')} current={UNDER_SETTINGS.includes(pathname)}>
          {engine?.updateAvailable && (
            <span
              title={t('shell.engineAvailable', { version: engine.latest })}
              aria-label={t('shell.engineUpdate')}
              className="ml-auto w-2 h-2 rounded-full bg-primary max-[999px]:absolute max-[999px]:top-1 max-[999px]:right-3"
            />
          )}
        </NavItem>
      </div>

    </aside>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  useThemeSync();
  const service = useService();
  const navigate = useNavigate();

  // react-router rebuilds `navigate` on every location change, so keep it in a
  // ref: with it in the dep array the deep-link subscription would be torn down
  // and rebuilt on every page switch.
  const navigateRef = React.useRef(navigate);
  React.useLayoutEffect(() => { navigateRef.current = navigate; }, [navigate]);

  // Deep links can arrive on any page; buffer them and jump to Downloads,
  // which drains the buffer and submits the URL (after confirming, for links
  // from outside the app).
  React.useEffect(() => service.onDeepLink((url, origin) => {
    pushDeepLink(url, origin);
    navigateRef.current('/');
  }), [service]);

  // Navigation asked for from outside a route (e.g. a failure toast's
  // "Set browser cookies").
  React.useEffect(() => onNavigateRequest((path) => navigateRef.current(path)), []);
  // A damaged or unsaveable data file is worth a word (lib/json-store.ts).
  React.useEffect(() => onStoreProblem((p) => {
    const { title, description } = describeStoreProblem(p);
    (p.kind === 'recovered' ? toast.warning : toast.error)(title, { description, duration: 15000 });
  }), []);

  // Engine freshness: an hourly look at a lookup Rust caches for a day, so
  // GitHub is asked at most daily. Offline or rate-limited just means no nudge.
  const { preferences } = useSettings();
  const { engineAutoCheck, engineAutoUpdate } = preferences;

  // No thumbnails straight from the sites while a proxy is set (M6).
  React.useEffect(() => {
    setRemoteImagesAllowed(!preferences.proxyUrl?.trim());
  }, [preferences.proxyUrl]);
  React.useEffect(() => {
    if (service.isDemo || !engineAutoCheck) return;
    let cancelled = false;
    const run = async () => {
      try {
        const info = await service.checkEngineUpdate(false);
        if (cancelled) return;
        publishEngineInfo(info);
        if (info.updateAvailable && engineAutoUpdate) {
          const version = await service.updateEngine();
          toast.success(t('shell.engineUpdated', { version }));
          publishEngineInfo(await service.getEngineInfo());
        }
      } catch { /* try again on the next tick */ }
    };
    void run();
    const timer = setInterval(() => void run(), 60 * 60 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [service, engineAutoCheck, engineAutoUpdate]);

  const addLinks = React.useCallback((links: string[], choice?: BatchChoice) => {
    pushDeepLink(links, 'app', choice);
    navigateRef.current('/');
  }, []);

  // Global hotkeys. Rust owns the registration (see src-tauri/src/shortcuts.rs)
  // and tells us which one fired. "Show Prism" never arrives here — raising a
  // hidden window is Rust's job.
  const { pauseAll } = useQueueActions();
  // Compared by value: `preferences.shortcuts` is a fresh object whenever
  // settings are saved, and re-registering system-wide keys on every render
  // would be a lot of churn for nothing.
  const shortcutsKey = JSON.stringify(preferences.shortcuts);
  React.useEffect(() => {
    if (service.isDemo) return;
    service.setShortcuts(JSON.parse(shortcutsKey)).catch((e: unknown) => {
      toast.error(e instanceof Error ? e.message : t('shell.shortcutFailed'));
    });
  }, [service, shortcutsKey]);

  React.useEffect(() => service.onShortcut(async (action) => {
    if (action === 'pauseAll') {
      pauseAll();
      return;
    }
    if (action === 'addFromClipboard') {
      try {
        const text = (await service.readClipboard()).trim();
        if (text) addLinks([text]);
        else toast(t('shell.clipboardEmpty'));
      } catch {
        toast.error(t('shell.clipboardFailed'));
      }
    }
  }), [service, pauseAll, addLinks]);

  // One Add surface: the sheet (sidebar button, ⌘N / ⌘L from any page)…
  // Every page scrolls in this one <main>, so a new page would open at the
  // previous page's scroll position (the Library opened with its title
  // scrolled out of view). Back to the top on each route change.
  const mainRef = React.useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  React.useLayoutEffect(() => { if (mainRef.current) mainRef.current.scrollTop = 0; }, [pathname]);
  const [addOpen, setAddOpen] = React.useState(false);
  const [creatingTorrent, setCreatingTorrent] = React.useState(false);
  React.useEffect(() => onAddRequest(() => setAddOpen(true)), []);
  // Files opened with Prism from Finder / Explorer (Rust queues them, so a
  // cold start's arrive before this listens).
  React.useEffect(() => {
    let unlisten: (() => void) | undefined;
    let live = true;
    (async () => {
      const { isTauri } = await import('@tauri-apps/api/core');
      if (!isTauri() || !live) return;
      const { playOpenedMedia } = await import('@/lib/player-window');
      const { listen } = await import('@tauri-apps/api/event');
      const play = () => playOpenedMedia().catch((e) => toast.error(t('shell.playFailed', { error: e instanceof Error ? e.message : String(e) })));
      unlisten = await listen('open-media-file', play);
      if (!live) { unlisten(); return; }
      play();
    })();
    return () => { live = false; unlisten?.(); };
  }, []);

  // The application menu names an intent; deciding what it means belongs here,
  // with the rest of the navigation, rather than in Rust.
  React.useEffect(() => service.onMenuAction(action => {
    if (action === 'add') {
      setAddOpen(true);
      return;
    }
    if (action === 'open-media') {
      playAFile();
      return;
    }
    if (action.startsWith('nav:')) {
      navigateRef.current(action.slice('nav:'.length));
    }
  }), [service]);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N' || e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setAddOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // …and drops anywhere in the window — the drop is the intent.
  const dragging = useDropToAdd(
    (name, bytes) => service.importTorrentFile(name, bytes),
    ({ links, errors }) => {
      errors.forEach(msg => toast.error(msg));
      if (links.length > 0) addLinks(links);
    },
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      <SidebarNav onAdd={() => setAddOpen(true)} />
      <AddSheet open={addOpen} onOpenChange={setAddOpen} onAdd={addLinks} onCreateTorrent={() => setCreatingTorrent(true)} />
      <CreateTorrentDialog open={creatingTorrent} onClose={() => setCreatingTorrent(false)} />
      {dragging && (
        <div aria-hidden="true" className="fixed inset-0 z-60 m-2 pointer-events-none flex items-center justify-center rounded-lg border-2 border-primary bg-background/90 text-lg font-semibold text-foreground">
          {t('shell.dropToAdd')}
        </div>
      )}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Always room for the scroll bar, or a page that grows past the window
            shifts sideways (`scrollbar-gutter` isn't kept by WebKit). */}
        <main ref={mainRef} className="flex-1 overflow-x-auto overflow-y-scroll">
          {children}
        </main>
      </div>
    </div>
  );
}
