import { useEffect } from 'react';
import { useService } from '@/services/ServiceProvider';
import { useSettings } from '@/stores/AppProvider';
import { applyTheme, subscribeTheme } from '@/lib/theme';

/** Applies the Theme setting to the page, and to the window round it. Call
 * once, in AppShell. */
export function useThemeSync() {
  const { preferences } = useSettings();
  const service = useService();
  useEffect(() => {
    applyTheme(preferences.theme);
  }, [preferences.theme]);
  // The window starts in the right one already: src-tauri/src/window_colour.rs.
  useEffect(() => subscribeTheme(() => {
    service.setWindowColour(getComputedStyle(document.body).backgroundColor).catch(() => {});
  }), [service]);
}
