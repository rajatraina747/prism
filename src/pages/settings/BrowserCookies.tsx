import React from 'react';
import { BusyButton } from '@/components/common/form';
import { PickMenu } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { useSignInRetry } from '@/hooks/use-sign-in-retry';
import { t } from '@/i18n';
import { browserName, openFullDiskAccess, openInCookieBrowser } from '@/lib/browser-sign-in';
import { IS_MAC, IS_WINDOWS } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { classifyError, errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import type { SignInState } from '@/services/types';
import type { AppPreferences, CookieBrowser } from '@/types/models';
import { Setting } from './parts';

const YOUTUBE = 'https://www.youtube.com/';
const BROWSERS = (['safari', 'chrome', 'firefox', 'edge', 'brave'] as const).map(id => ({ id, label: browserName(id) }));

type Result = { state: SignInState } | { state: 'unknown'; reason: string };

/** What a Mac has to allow before Prism can read this browser's cookies. */
function whatItNeeds(browser: CookieBrowser): string | false {
  if (browser === 'safari') return t('settings.downloads.cookiesSafari');
  return browser !== 'firefox' && t('settings.downloads.cookiesKeychain', { browser: browserName(browser) });
}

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
    <Setting
      label={t('settings.downloads.cookies')}
      note={[t('settings.downloads.cookiesNote'), value !== 'none' && IS_MAC && whatItNeeds(value)].filter(Boolean).join(' ')}
      group
      words={BROWSERS.map(b => b.label)}
      footer={
        // Always there, so a screen reader hears the answer arrive.
        <div role="status" className="mt-2 max-w-lg text-sm text-foreground empty:hidden">
          {checking ? t('settings.downloads.checking') : result && value !== 'none' && <Answer result={result} browser={value} />}
        </div>
      }
    >
      <div className="flex min-w-0 flex-wrap gap-2">
        <PickMenu label={t('settings.downloads.cookies')} value={value} options={[{ id: 'none', label: t('settings.downloads.off') }, ...BROWSERS]} onPick={onChange} />
        {value !== 'none' && (
          <>
            <BusyButton busy={checking} onClick={() => void check(value)}>{t('settings.downloads.check')}</BusyButton>
            <Button onClick={() => openInCookieBrowser(service, value, YOUTUBE)}>{t('settings.downloads.openYouTube', { browser: browserName(value) })}</Button>
          </>
        )}
      </div>
    </Setting>
  );
}

function answerText(result: Result, browser: CookieBrowser): string {
  const name = browserName(browser);
  if (result.state === 'unknown') return t('settings.downloads.answer.unknown', { reason: result.reason });
  if (result.state === 'blocked') return t('errors.cookiesBlocked');
  // Windows has no prompt to accept: for Chromium browsers it's final.
  if (result.state === 'locked' && IS_WINDOWS) return t('settings.downloads.answer.lockedWindows', { browser: name });
  return t(`settings.downloads.answer.${result.state}`, { browser: name });
}

function Answer({ result, browser }: { result: Result; browser: CookieBrowser }) {
  const service = useService();
  return (
    <>
      <p className={cn(result.state === 'signed_in' && 'text-success')}>{answerText(result, browser)}</p>
      {result.state === 'blocked' && IS_MAC && (
        <Button className="mt-2" onClick={() => openFullDiskAccess(service)}>{t('common.failure.openFullDiskAccess')}</Button>
      )}
      {result.state === 'signed_in' && <RetryFailed />}
    </>
  );
}

/** Only mounted once there's an answer: it follows the queue. */
function RetryFailed() {
  const { find, retry } = useSignInRetry();
  const { count } = find(YOUTUBE, true);
  if (count === 0) return null;
  return <Button className="mt-2" onClick={() => retry(YOUTUBE, true)}>{t('common.failure.retryAll', { count })}</Button>;
}
