import { useSettings } from '@/stores/AppProvider';
import { Group, SwitchSetting, TextSetting } from './parts';
import { t } from '@/i18n';

export function Network() {
  const { preferences: p, updatePreference } = useSettings();
  return (
    <Group id="connection" title={t('settings.network.connection')}>
      <TextSetting
        label={t('settings.network.proxy')}
        help="proxy"
        note={t('settings.network.proxyNote')}
        value={p.proxyUrl}
        onCommit={v => updatePreference('proxyUrl', v)}
        placeholder="socks5h://127.0.0.1:9050"
      />
      <SwitchSetting
        label={t('settings.network.ipv4')}
        help="ipv4"
        note={t('settings.network.ipv4Note')}
        checked={p.forceIpv4}
        onChange={v => updatePreference('forceIpv4', v)}
      />
      <SwitchSetting
        label={t('settings.network.browser')}
        note={t('settings.network.browserNote')}
        checked={p.browserUserAgent}
        onChange={v => updatePreference('browserUserAgent', v)}
      />
    </Group>
  );
}
