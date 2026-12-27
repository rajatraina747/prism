import React from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common';
import { ProjectLinks } from '@/components/ProjectLinks';
import { Button } from '@/components/ui/button';
import { useAppVersion } from '@/hooks/use-app-version';
import { diagnostics } from '@/services/diagnostics';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { useSettings } from '@/stores/AppProvider';
import { ChoiceSetting, Group, Setting, SwitchSetting } from './parts';
import { t } from '@/i18n';

function Reset() {
  const { resetToDefaults } = useSettings();
  const [asking, setAsking] = React.useState(false);
  return (
    <>
      <Setting label={t('settings.privacy.reset')} note={t('settings.privacy.resetNote')} words={[t('settings.privacy.resetButton')]}>
        <Button onClick={() => setAsking(true)}>{t('settings.privacy.resetButton')}</Button>
      </Setting>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('settings.privacy.resetAsk')}
        description={t('settings.privacy.resetAskNote')}
        confirmLabel={t('settings.privacy.resetYes')}
        destructive
        onConfirm={() => { resetToDefaults(); toast.success(t('settings.privacy.resetDone')); }}
      />
    </>
  );
}

function About() {
  const version = useAppVersion();
  const line = t('about.versionLine', { version });
  return (
    <Setting label={t('settings.privacy.about')} note={t('settings.privacy.aboutNote')} group words={[line, t('about.releaseNotes'), t('about.reportBug')]}>
      {version && <span className="text-sm tabular-nums">{line}</span>}
      <ProjectLinks version={version} />
    </Setting>
  );
}

const DOCUMENTS = [
  { path: '/privacy', name: t('settings.privacy.policy') },
  { path: '/terms', name: t('settings.privacy.terms') },
  { path: '/licenses', name: t('settings.privacy.licenses') },
];

export function Privacy() {
  const { preferences: p, updatePreference } = useSettings();
  const service = useService();
  const navigate = useNavigate();
  const said = async (work: Promise<unknown>, done: string) => {
    try {
      await work;
      toast.success(done);
    } catch (e) {
      toast.error(errorText(e).message);
    }
  };
  return (
    <>
      <Group id="diagnostics" title={t('settings.privacy.diagnostics')}>
        <ChoiceSetting
          label={t('settings.privacy.logLevel')}
          note={t('settings.privacy.logLevelNote')}
          options={[
            { id: 'error', label: t('settings.privacy.error') },
            { id: 'warn', label: t('settings.privacy.warn') },
            { id: 'info', label: t('settings.privacy.info') },
            { id: 'debug', label: t('settings.privacy.debug') },
          ]}
          value={p.logLevel}
          onPick={v => updatePreference('logLevel', v)}
        />
        <Setting label={t('settings.privacy.logs')} note={t('settings.privacy.logsNote')} group>
          <Button onClick={() => void said(service.exportLogs(diagnostics.getLogs()), t('settings.privacy.exported'))}>{t('settings.privacy.export')}</Button>
        </Setting>
        <SwitchSetting
          label={t('settings.privacy.crash')}
          note={t('settings.privacy.crashNote')}
          checked={p.crashReportingEnabled}
          onChange={v => updatePreference('crashReportingEnabled', v)}
        />
      </Group>

      <Group id="clear" title={t('settings.privacy.clear')}>
        <Setting label={t('settings.privacy.history')} note={t('settings.privacy.historyNote')} group>
          <Button onClick={() => void said(isTauri() ? invoke('forget_playback_history') : Promise.resolve(), t('settings.privacy.forgotten'))}>
            {t('settings.privacy.forget')}
          </Button>
        </Setting>
        <Reset />
      </Group>

      <Group id="legal" title={t('settings.privacy.legal')}>
        <About />
        <Setting label={t('settings.privacy.documents')} note={t('settings.privacy.disclaimer')} group words={DOCUMENTS.map(d => d.name)}>
          {DOCUMENTS.map(({ path, name }) => <Button key={path} onClick={() => void navigate(path)}>{name}</Button>)}
        </Setting>
      </Group>
    </>
  );
}
