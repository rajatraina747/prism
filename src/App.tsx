import { useState, useCallback, lazy, Suspense } from "react";
import { MonitorPlay } from "lucide-react";
import { useService } from "@/services/ServiceProvider";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ServiceProvider } from "@/services/ServiceProvider";
import { AppProvider } from "@/stores/AppProvider";
import { SubscriptionsProvider } from "@/stores/SubscriptionsProvider";
import { SignInReturn } from "@/components/layout/SignInReturn";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { EmptyState } from "@/components/common";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/layout/AppShell";
import { mayMove } from "@/components/common/motion";
import { SplashScreen } from "@/components/SplashScreen";
import Downloads from "@/pages/Queue";
import NotFound from "@/pages/NotFound";

// The first screen is in the main bundle; every other page loads when it is
// first opened. All of them were one 686 KB chunk parsed at launch, the legal
// pages and the 1,267-line Settings included (REVIEW 2026-09-28 P-12).
const Subscriptions = lazy(() => import("@/pages/Subscriptions"));
const Library = lazy(() => import("@/pages/Library"));
const Settings = lazy(() => import("@/pages/Settings"));
const PrivacyPolicy = lazy(() => import("@/pages/legal/PrivacyPolicy"));
const TermsOfService = lazy(() => import("@/pages/legal/TermsOfService"));
const OpenSourceLicenses = lazy(() => import("@/pages/legal/OpenSourceLicenses"));
import { publicAsset, routerBasename } from "@/lib/public-asset";
import { isTauri } from "@tauri-apps/api/core";
import { t } from "@/i18n";

// Branded splash on the very first launch only — on every later launch the app
// is ready almost immediately (persistence preloads before render), so a fixed
// multi-second overlay is pure friction for a utility opened many times a day.
const SPLASH_SEEN_KEY = 'prism_splash_seen';

// The dedicated player window loads /player and must render ONLY the player:
// mounting the app providers there would spawn a second download orchestrator
// (AppProvider auto-start, subscription scheduler) alongside the main
// window's. Lazy so the main window never loads the mpv API at startup.
const PlayerWindow = lazy(() => import("@/pages/Player"));
const isPlayerWindow = window.location.pathname.endsWith("/player");

// The About window, for the same reason: this panel and nothing else.
const AboutWindow = lazy(() => import("@/pages/AboutWindow"));
const isAboutWindow = window.location.pathname.endsWith("/about-window");

/** The splash, on a first launch only: nothing saved yet. The webview-storage
 * flag alone isn't enough, because that storage belongs to the bundle
 * identifier, which changed in 2.0 — upgraded users arrive with their
 * settings but an empty store. Settings are preloaded before this renders. */
function FirstRunSplash() {
  const service = useService();
  const [show, setShow] = useState(() => {
    if (!mayMove()) return false;
    try {
      if (localStorage.getItem(SPLASH_SEEN_KEY)) return false;
    } catch { /* private mode */ }
    return service.persistence.loadSettings() === null;
  });
  const finish = useCallback(() => {
    setShow(false);
    try { localStorage.setItem(SPLASH_SEEN_KEY, '1'); } catch { /* private mode */ }
  }, []);
  return show ? <SplashScreen onFinished={finish} /> : null;
}

/** The player is mpv in a desktop window; a browser opening /player (the web
 * demo) gets told so instead of an error. */
function DesktopOnly() {
  return (
    <main className="h-screen bg-background">
      <EmptyState
        page
        icon={MonitorPlay}
        title={t('player.desktopOnly.title')}
        description={t('player.desktopOnly.body')}
        action={<Button asChild><a href={publicAsset("")}>{t('common.notFound.home')}</a></Button>}
      />
    </main>
  );
}

const App = () => {
  if (isPlayerWindow) {
    if (!isTauri()) return <DesktopOnly />;
    return (
      <Suspense fallback={null}>
        <PlayerWindow />
      </Suspense>
    );
  }

  if (isAboutWindow) {
    return (
      <Suspense fallback={null}>
        <AboutWindow />
      </Suspense>
    );
  }

  return (
    <>
      <ServiceProvider>
        <FirstRunSplash />
        <TooltipProvider>
          <Sonner />
          <BrowserRouter basename={routerBasename()}>
            <AppProvider>
            <SubscriptionsProvider>
            <SignInReturn />
            <AppShell>
              <ErrorBoundary>
              <Suspense fallback={null}>
              <Routes>
                {/* Downloads is the home page: the Dashboard and Transfers merged in 2.5.1. */}
                <Route path="/" element={<Downloads />} />
                <Route path="/queue" element={<Navigate to="/" replace />} />
                <Route path="/subscriptions" element={<Subscriptions />} />
                <Route path="/library" element={<Library />} />
                {/* Statistics folded into the Library's Activity strip in 2.6. */}
                <Route path="/statistics" element={<Navigate to="/library?activity=1" replace />} />
                {/* Old routes — Downloads/Failed/History merged into Library */}
                <Route path="/downloads" element={<Navigate to="/library" replace />} />
                <Route path="/failed" element={<Navigate to="/library" replace />} />
                <Route path="/history" element={<Navigate to="/library" replace />} />
                <Route path="/settings" element={<Settings />} />
                {/* What was on the About page is in Settings. */}
                <Route path="/about" element={<Navigate to="/settings?section=privacy/legal" replace />} />
                <Route path="/privacy" element={<PrivacyPolicy />} />
                <Route path="/terms" element={<TermsOfService />} />
                <Route path="/licenses" element={<OpenSourceLicenses />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
              </Suspense>
              </ErrorBoundary>
            </AppShell>
            </SubscriptionsProvider>
            </AppProvider>
          </BrowserRouter>
        </TooltipProvider>
      </ServiceProvider>
    </>
  );
};

export default App;
