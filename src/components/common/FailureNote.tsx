import type { DownloadError } from '@/types/models';
import { classifyError, conciseError } from '@/services/errors';
import { Button } from '@/components/ui/button';
import { requestNavigate, COOKIES_SETTINGS_PATH, ENGINE_SETTINGS_PATH } from '@/lib/nav-bus';
import { IS_MAC } from '@/lib/platform';
import { browserSignIn, openFullDiskAccess } from '@/lib/browser-sign-in';
import { useService } from '@/services/ServiceProvider';
import { useCookieBrowser } from '@/stores/AppProvider';
import { useTranslation } from 'react-i18next';

/** Why a download failed and what to do about it: the suggestion first, the
 * engine's own words (one line; full text on hover) beneath, then the fix.
 * Retry is always offered — classification is a best guess — but the fix that
 * matters (browser cookies) comes first. Used on Downloads rows and in the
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
    <div className="space-y-1 text-xs">
      <p className="text-foreground">{signIn?.hint ?? folderHint ?? error.suggestion ?? suggestion}</p>
      <p className="truncate text-muted-foreground" title={error.detail ?? error.message}>{conciseError(error.message)}</p>
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        {signIn && <Button size="sm" onClick={signIn.open}>{signIn.label}</Button>}
        {chooseFolder && <Button size="sm" onClick={chooseFolder}>{t('common.failure.chooseFolder')}</Button>}
        {canFixAccess && <Button size="sm" onClick={() => openFullDiskAccess(service)}>{t('common.failure.openFullDiskAccess')}</Button>}
        {action === 'cookies' && <Button size="sm" onClick={() => requestNavigate(COOKIES_SETTINGS_PATH)}>{t('common.failure.setCookies')}</Button>}
        {action === 'engine' && <Button size="sm" onClick={() => requestNavigate(ENGINE_SETTINGS_PATH)}>{t('common.failure.updateEngine')}</Button>}
        <Button size="sm" onClick={onRetry}>{retryLabel ?? t('common.retry')}</Button>
      </div>
    </div>
  );
}
