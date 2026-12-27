import { Field } from '@/components/common/form';
import { Button } from '@/components/ui/button';
import { useSettings } from '@/stores/AppProvider';
import { BrowserCookies } from './BrowserCookies';
import { DownloadLocation } from './DownloadLocation';
import { FfmpegMissing } from './FfmpegMissing';
import { Group } from './parts';
import { t } from '@/i18n';

/** What decides whether a first download works, just as it is in Settings:
 * where it goes, and whose sign-in to use where one is needed. */
export default function FirstSetup({ onDone }: { onDone: () => void }) {
  const { preferences: p, updatePreference } = useSettings();
  return (
    <div className="mb-8 space-y-6">
      <FfmpegMissing />
      <Group id="first" title={t('setup.title')} note={t('setup.note')}>
        <DownloadLocation firstLaunch />
        <BrowserCookies value={p.cookiesFromBrowser} onChange={v => updatePreference('cookiesFromBrowser', v)} />
        <Field><Button onClick={onDone}>{t('common.done')}</Button></Field>
      </Group>
    </div>
  );
}
