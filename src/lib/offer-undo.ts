import { toast } from 'sonner';
import { t } from '@/i18n';

/** Say what's gone, with a way back for a moment. */
export function offerUndo(message: string, undo: () => void) {
  toast(message, { action: { label: t('common.undo'), onClick: undo }, duration: 6000 });
}
