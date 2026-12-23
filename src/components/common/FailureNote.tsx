import type { DownloadError } from '@/types/models';
import { classifyError, conciseError } from '@/services/errors';
import { requestNavigate, COOKIES_SETTINGS_PATH, ENGINE_SETTINGS_PATH } from '@/lib/nav-bus';
import { IS_MAC } from '@/lib/platform';
import { browserSignIn, openFullDiskAccess } from '@/lib/browser-sign-in';
import { useService } from '@/services/ServiceProvider';
import { useCookieBrowser } from '@/stores/AppProvider';
import { useTranslation } from 'react-i18next';

const PRIMARY = 'px-2 py-1 rounded-md bg-primary/15 text-xs font-medium text-primary hover:bg-primary/25 transition-colors active:scale-[0.97]';
const SECONDARY = 'px-2 py-1 rounded-md bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.97]';

/** Why a download failed and what to do about it: the suggestion first, the
 * engine's own words (one line; full text on hover) beneath, then the fix.
 * Retry is always offered — classification is a best guess — but the fix that
 * matters (browser cookies) comes first. Used on Transfers rows and in the
 * Library. */
export function FailureNote({ error, url, onRetry, onChooseFolder, retryLabel }: {
  error: DownloadError;
  /** The page that failed, to open where a sign-in is needed. */
  url?: string;
  onRetry: () => void;
  /** Retry into another folder: offered when this one can't be saved to. */
  onChooseFolder?: () => void;
  retryLabel?: string;
}) {
  const { t } = useTranslation();
  const service = useService();
  const cookieBrowser = useCookieBrowser();
  const problem = classifyError(error.message, error.engineCode);
  const { suggestion, action } = problem;
  // Only macOS has the setting; elsewhere the advice to pick another browser stands.
  const canFixAccess = IS_MAC && problem.reason === 'blocked';
  const chooseFolder = problem.category === 'permission' || problem.category === 'storage' ? onChooseFolder : undefined;
  const folderHint = chooseFolder && (problem.category === 'permission' ? t('common.failure.cantWrite') : t('common.failure.diskFull'));
  const signIn = browserSignIn(service, cookieBrowser, problem, url);
  return (
    <div className="mt-1.5 space-y-1">
      <p className="text-xs text-destructive">{signIn?.hint ?? folderHint ?? error.suggestion ?? suggestion}</p>
      <p className="text-xs text-muted-foreground truncate" title={error.detail ?? error.message}>{conciseError(error.message)}</p>
      <div className="flex items-center gap-1.5 pt-0.5">
        {signIn && (
          <button type="button" onClick={signIn.open} className={PRIMARY}>
            {signIn.label}
          </button>
        )}
        {chooseFolder && (
          <button type="button" onClick={chooseFolder} className={PRIMARY}>
            {t('common.failure.chooseFolder')}
          </button>
        )}
        {canFixAccess && (
          <button type="button" onClick={() => openFullDiskAccess(service)} className={PRIMARY}>
            {t('common.failure.openFullDiskAccess')}
          </button>
        )}
        {action === 'cookies' && (
          <button
            type="button"
            onClick={() => requestNavigate(COOKIES_SETTINGS_PATH)}
            className={signIn || canFixAccess ? SECONDARY : PRIMARY}
          >
            {t('common.failure.setCookies')}
          </button>
        )}
        {action === 'engine' && (
          <button
            type="button"
            onClick={() => requestNavigate(ENGINE_SETTINGS_PATH)}
            className={PRIMARY}
          >
            {t('common.failure.updateEngine')}
          </button>
        )}
        <button
          type="button"
          onClick={onRetry}
          className={SECONDARY}
        >
          {retryLabel ?? t('common.retry')}
        </button>
      </div>
    </div>
  );
}
