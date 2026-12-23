import React from 'react';
import { DisabledReason } from '@/components/common/DisabledReason';
import { useSignInRetry } from '@/hooks/use-sign-in-retry';
import { t } from '@/i18n';
import { browserName, openFullDiskAccess, openInCookieBrowser } from '@/lib/browser-sign-in';
import { IS_MAC, IS_WINDOWS } from '@/lib/platform';
import { classifyError, errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import type { SignInState } from '@/services/types';
import type { AppPreferences, CookieBrowser } from '@/types/models';
import { Select, SettingRow } from './controls';

const YOUTUBE = 'https://www.youtube.com/';
const BUTTON = 'px-2 py-1 rounded-md bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.97] disabled:opacity-50';

type Result = { state: SignInState } | { state: 'unknown'; reason: string };

export function BrowserCookies({ value, onChange }: {
  value: AppPreferences['cookiesFromBrowser'];
  onChange: (value: AppPreferences['cookiesFromBrowser']) => void;
}) {
  const service = useService();
  const [checking, setChecking] = React.useState(false);
  const [result, setResult] = React.useState<Result | null>(null);
  // An answer about a browser no longer chosen is dropped.
  const asked = React.useRef(0);
  React.useEffect(() => {
    asked.current++;
    setChecking(false);
    setResult(null);
  }, [value]);

  const check = async (browser: CookieBrowser) => {
    const turn = ++asked.current;
    setChecking(true);
    setResult(null);
    const found = await service.checkSignIn(browser).then(
      (state): Result => ({ state }),
      (e): Result => {
        const { message, engineCode } = errorText(e);
        return { state: 'unknown', reason: classifyError(message, engineCode).suggestion };
      },
    );
    if (turn !== asked.current) return;
    setResult(found);
    setChecking(false);
  };

  return (
    <SettingRow
      label={t('settings.page.browserCookies')}
      help={[t('settings.help.cookies.term'), t('settings.help.cookies.text')]}
      description={t('settings.page.useABrowsersSignIn')}
      footer={value !== 'none' && (
        <div className="flex flex-wrap items-center gap-2 pb-2.5">
          <DisabledReason reason={checking ? t('settings.page.checkingSignInWhy') : null}>
            <button type="button" disabled={checking} onClick={() => void check(value)} className={BUTTON}>
              {checking ? t('settings.page.checkingSignIn') : t('settings.page.checkSignIn')}
            </button>
          </DisabledReason>
          <button type="button" onClick={() => openInCookieBrowser(service, value, YOUTUBE)} className={BUTTON}>
            {t('settings.page.openYouTubeIn', { browser: browserName(value) })}
          </button>
          {/* Always there, so a screen reader hears the answer arrive. */}
          <div role="status" className="basis-full empty:hidden">
            {result && <Answer result={result} browser={value} />}
          </div>
        </div>
      )}
    >
      <Select
        value={value}
        options={[
          { value: 'none', label: t('settings.page.off') },
          { value: 'safari', label: t('settings.page.safari') },
          { value: 'chrome', label: t('settings.page.chrome') },
          { value: 'firefox', label: t('settings.page.firefox') },
          { value: 'edge', label: t('settings.page.edge') },
          { value: 'brave', label: t('settings.page.brave') },
        ]}
        onChange={onChange}
      />
    </SettingRow>
  );
}

function answerText(result: Result, browser: CookieBrowser): string {
  const name = browserName(browser);
  if (result.state === 'unknown') return t('settings.page.signIn.unknown', { reason: result.reason });
  if (result.state === 'blocked') return t('errors.cookiesBlocked');
  // Windows has no prompt to accept: for Chromium browsers it's final.
  if (result.state === 'locked' && IS_WINDOWS) return t('settings.page.signIn.lockedWindows', { browser: name });
  return t(`settings.page.signIn.${result.state}`, { browser: name });
}

function Answer({ result, browser }: { result: Result; browser: CookieBrowser }) {
  const service = useService();
  return (
    <div className="space-y-1.5">
      <p className={result.state === 'signed_in' ? 'text-xs text-success' : 'text-xs text-foreground'}>{answerText(result, browser)}</p>
      {result.state === 'blocked' && IS_MAC && (
        <button type="button" onClick={() => openFullDiskAccess(service)} className={BUTTON}>
          {t('common.failure.openFullDiskAccess')}
        </button>
      )}
      {result.state === 'signed_in' && <RetryFailed />}
    </div>
  );
}

/** Only mounted once there's an answer: it follows the queue. */
function RetryFailed() {
  const { find, retry } = useSignInRetry();
  const { count } = find(YOUTUBE, true);
  if (count === 0) return null;
  return (
    <button type="button" onClick={() => retry(YOUTUBE, true)} className={BUTTON}>
      {t('common.failure.retryAll', { count })}
    </button>
  );
}
