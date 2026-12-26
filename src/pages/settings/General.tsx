import { useSettings } from '@/stores/AppProvider';
import type { GlobalShortcuts } from '@/types/models';
import { ChoiceSetting, Group, SwitchSetting, TextSetting } from './parts';
import { Updates } from './Updates';
import { t } from '@/i18n';

const SHORTCUTS: [keyof GlobalShortcuts, example: string][] = [
  ['addFromClipboard', 'CmdOrCtrl+Shift+V'],
  ['showPrism', 'CmdOrCtrl+Shift+P'],
  ['pauseAll', 'CmdOrCtrl+Shift+Period'],
];

export function General() {
  const { preferences: p, updatePreference } = useSettings();
  return (
    <>
      <Group id="notifications" title={t('settings.general.notifications')}>
        <SwitchSetting
          label={t('settings.general.show')}
          note={t('settings.general.showNote')}
          checked={p.notificationsEnabled}
          onChange={v => updatePreference('notificationsEnabled', v)}
        />
        <SwitchSetting
          label={t('settings.general.sound')}
          note={t('settings.general.soundNote')}
          checked={p.soundEnabled}
          onChange={v => updatePreference('soundEnabled', v)}
        />
      </Group>

      <Group id="appearance" title={t('settings.general.appearance')}>
        <ChoiceSetting
          label={t('settings.general.theme')}
          options={[
            { id: 'dark', label: t('settings.general.dark') },
            { id: 'light', label: t('settings.general.light') },
            { id: 'system', label: t('settings.general.system') },
          ]}
          value={p.theme}
          onPick={v => updatePreference('theme', v)}
        />
      </Group>

      <Updates />

      <Group id="shortcuts" title={t('settings.general.shortcuts')} note={t('settings.general.shortcutsNote')}>
        {SHORTCUTS.map(([action, keys]) => (
          <TextSetting
            key={action}
            label={t(`settings.general.${action}`)}
            note={t(`settings.general.${action}Note`)}
            value={p.shortcuts[action]}
            onCommit={v => updatePreference('shortcuts', now => ({ ...now, [action]: v.trim() }))}
            placeholder={t('settings.general.forExample', { keys })}
            className="max-w-64"
          />
        ))}
      </Group>
    </>
  );
}
