import { useCallback } from 'react';
import { toast } from 'sonner';
import { useSettings } from '@/stores/AppProvider';
import { useService } from '@/services/ServiceProvider';
import { errorText } from '@/services/errors';
import { t } from '@/i18n';

/** Ask for another folder and retry a download there. When the folder that
 * failed is the default one, the next download would fail the same way, so
 * making the new one the default is offered. */
export function useRetryElsewhere() {
  const service = useService();
  const { preferences: { defaultSaveFolder }, updatePreference } = useSettings();
  return useCallback(async (failedFolder: string, retry: (folder: string) => void) => {
    let folder: string | null;
    try {
      folder = await service.pickDirectory();
    } catch (e) {
      toast.error(errorText(e).message);
      return;
    }
    if (!folder) return;
    const chosen = folder;
    retry(chosen);
    if (failedFolder === defaultSaveFolder && chosen !== defaultSaveFolder) {
      toast(t('notices.savingElsewhere', { folder: chosen }), {
        action: { label: t('notices.useForAll'), onClick: () => updatePreference('defaultSaveFolder', chosen) },
        duration: 10000,
      });
    }
  }, [service, defaultSaveFolder, updatePreference]);
}
