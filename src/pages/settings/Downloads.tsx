import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Trans } from 'react-i18next';
import { useSmartWays } from '@/components/add/SmartMode';
import { AUDIO_QUALITIES, audioQualityLabel } from '@/lib/audio-quality';
import { IS_MAC } from '@/lib/platform';
import { useService } from '@/services/ServiceProvider';
import { useSettings } from '@/stores/AppProvider';
import { smartModeAs } from '@/stores/smart-mode';
import { QUALITY_CHOICES } from '@/types/models';
import { BrowserCookies } from './BrowserCookies';
import { ChoiceSetting, Group, SwitchSetting } from './parts';
import { PresetList } from './PresetList';
import { Looking } from './query';
import { t } from '@/i18n';

/** Says so when ffmpeg isn't there, and how to get it. */
function FfmpegMissing() {
  const service = useService();
  const { query } = React.useContext(Looking);
  const [missing, setMissing] = React.useState(false);
  React.useEffect(() => { service.ffmpegAvailable().then(ok => setMissing(!ok)).catch(() => {}); }, [service]);
  if (!missing || query) return null;
  return (
    <div className="flex items-start gap-2.5">
      <AlertTriangle className="mt-px size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="max-w-2xl min-w-0">
        <p className="text-sm font-medium text-foreground">{t('setup.ffmpeg.notFound')}</p>
        <p className="mt-0.5 text-xs text-pretty text-muted-foreground">
          <Trans i18nKey="settings.downloads.ffmpegMissing" components={{ code: <span className="font-mono text-foreground" /> }} />
        </p>
      </div>
    </div>
  );
}

export function Downloads() {
  const { preferences: p, updatePreference } = useSettings();
  const smartWays = useSmartWays();
  return (
    <>
      <FfmpegMissing />

      <Group id="sign-in" title={t('settings.downloads.signIn')}>
        <BrowserCookies value={p.cookiesFromBrowser} onChange={v => updatePreference('cookiesFromBrowser', v)} />
      </Group>

      <Group id="links" title={t('settings.downloads.links')}>
        <SwitchSetting
          label={t('add.smart.label')}
          note={t('add.smart.description')}
          words={[t('add.smart.as')]}
          checked={p.smartMode === true}
          onChange={v => updatePreference('smartMode', v)}
        />
        {p.smartMode && (
          <ChoiceSetting
            menu
            label={t('add.smart.as')}
            note={t('add.smart.asDescription')}
            options={smartWays}
            value={smartModeAs(p)}
            onPick={v => updatePreference('smartModeAs', v)}
          />
        )}
        <SwitchSetting
          label={t('settings.downloads.clipboard')}
          note={t('settings.downloads.clipboardNote')}
          checked={p.clipboardWatchEnabled}
          onChange={v => updatePreference('clipboardWatchEnabled', v)}
        />
        <PresetList />
      </Group>

      <Group id="quality" title={t('settings.downloads.quality')}>
        <ChoiceSetting
          menu
          label={t('settings.downloads.defaultQuality')}
          note={t('settings.downloads.defaultQualityNote')}
          options={QUALITY_CHOICES.map(c => ({ id: c.value, label: c.label }))}
          value={p.defaultQuality ?? '1080p'}
          onPick={v => updatePreference('defaultQuality', v)}
        />
        <ChoiceSetting
          menu
          label={t('audio.label')}
          note={t('settings.downloads.audioQualityNote')}
          options={AUDIO_QUALITIES.map(q => ({ id: q, label: audioQualityLabel(q) }))}
          value={p.audioQuality}
          onPick={v => updatePreference('audioQuality', v)}
        />
        <SwitchSetting
          label={t('settings.downloads.container')}
          help="container"
          note={t('settings.downloads.containerNote')}
          checked={p.keepOriginalContainer}
          onChange={v => updatePreference('keepOriginalContainer', v)}
        />
        <SwitchSetting
          label={t('settings.downloads.apple')}
          note={t('settings.downloads.appleNote')}
          checked={p.applePlayable ?? IS_MAC}
          onChange={v => updatePreference('applePlayable', v)}
        />
        <ChoiceSetting
          label={t('settings.downloads.sponsorblock')}
          help="sponsorblock"
          note={t('settings.downloads.sponsorblockNote')}
          options={[
            { id: 'off', label: t('settings.downloads.off') },
            { id: 'mark', label: t('settings.downloads.mark') },
            { id: 'remove', label: t('settings.downloads.cut') },
          ]}
          value={p.sponsorBlock}
          onPick={v => updatePreference('sponsorBlock', v)}
        />
      </Group>
    </>
  );
}
