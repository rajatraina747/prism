import React from 'react';
import { FolderOpen } from 'lucide-react';
import { toast } from 'sonner';
import { DisabledReason } from '@/components/common/DisabledReason';
import { BusyButton, fieldIds, LinesField } from '@/components/common/form';
import { Button } from '@/components/ui/button';
import { trackerList } from '@/lib/trackers';
import { isSameFolder } from '@/services';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { useQueue, useQueueActions, useSettings } from '@/stores/AppProvider';
import { importedTorrentItems } from '@/stores/torrent-item';
import { Advanced, ChoiceSetting, Group, NumberSetting, Setting, SwitchSetting, TextSetting } from './parts';
import { useRemove } from './use-remove';
import { t } from '@/i18n';

function Trackers() {
  const { preferences, updatePreference } = useSettings();
  const id = React.useId();
  return (
    <Setting label={t('settings.torrents.trackers')} help="trackers" note={t('settings.torrents.trackersNote')} id={id}>
      <LinesField
        id={id}
        aria-describedby={fieldIds(id).note}
        value={trackerList(preferences.extraTrackers).join('\n')}
        onCommit={v => updatePreference('extraTrackers', trackerList(v).join('\n'))}
        placeholder="udp://tracker.example.org:1337/announce"
        className="font-mono"
      />
    </Setting>
  );
}

const CLIENTS = [
  { id: 'qbittorrent', name: 'qBittorrent', button: t('settings.importTorrents.qbit'), none: t('settings.importTorrents.noneQbit') },
  { id: 'transmission', name: 'Transmission', button: t('settings.importTorrents.transmission'), none: t('settings.importTorrents.noneTransmission') },
] as const;

/** Bring torrents over from another app (client_import.rs). */
function Import() {
  const service = useService();
  const { preferences } = useSettings();
  const { items: queue, addToQueue } = useQueue();
  const [from, setFrom] = React.useState<string>();

  const bringIn = async ({ id, name, none }: (typeof CLIENTS)[number]) => {
    setFrom(id);
    try {
      const found = await service.importTorrentClient(id);
      if (!found) return;
      if (found.torrents.length === 0) {
        toast.error(none);
        return;
      }
      const items = importedTorrentItems(found.torrents, queue, preferences.defaultSaveFolder);
      items.forEach(addToQueue);
      const already = found.torrents.length - items.length;
      toast.success(t('settings.importTorrents.added', { count: items.length, client: name }), {
        description: [
          t('settings.importTorrents.startHint'),
          already > 0 && t('settings.importTorrents.already', { count: already }),
          found.skipped > 0 && t('settings.importTorrents.skipped', { count: found.skipped }),
        ].filter(Boolean).join(' '),
        duration: 10000,
      });
    } catch (e) {
      toast.error(t('settings.importTorrents.failed', { client: name, error: errorText(e).message }));
    } finally {
      setFrom(undefined);
    }
  };

  return (
    <Setting label={t('settings.importTorrents.label')} note={t('settings.importTorrents.description')} group>
      {CLIENTS.map(client => {
        const waiting = !!from && from !== client.id;
        return (
          <DisabledReason key={client.id} reason={waiting ? t('settings.importTorrents.busy') : null}>
            <BusyButton busy={from === client.id} disabled={waiting} onClick={() => void bringIn(client)}>{client.button}</BusyButton>
          </DisabledReason>
        );
      })}
    </Setting>
  );
}

function WatchFolders() {
  const service = useService();
  const { preferences: { watchFolders, defaultSaveFolder }, updatePreference } = useSettings();
  const remove = useRemove('watchFolders');

  const add = async () => {
    const path = await service.pickDirectory('watch').catch(() => null);
    if (!path) return;
    // Prism's own downloads land there: watching it would re-add every
    // .torrent it downloads. Rust skips such a folder too; this says why.
    if (isSameFolder(path, defaultSaveFolder)) {
      toast.error(t('settings.torrents.watchIsDownloads'));
      return;
    }
    updatePreference('watchFolders', now => (now.some(f => f.path === path) ? now : [...now, { path, enabled: true }]));
  };

  return (
    <Setting label={t('settings.torrents.watch')} note={t('settings.torrents.watchNote')} group words={watchFolders.map(f => f.path)}>
      <div className="w-full space-y-2">
        {watchFolders.map(folder => (
          <div key={folder.path} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm text-foreground" title={folder.path}>{folder.path}</span>
            <Button aria-label={t('settings.torrents.watchStop', { path: folder.path })} onClick={() => remove(folder, folder.path)}>{t('queue.remove')}</Button>
          </div>
        ))}
        <Button onClick={() => void add()}><FolderOpen /> {t('settings.torrents.watchAdd')}</Button>
      </div>
    </Setting>
  );
}

/** Has the engine take the settings above now, not at the next launch. */
function RestartEngine() {
  const { restartTorrentEngine } = useQueueActions();
  const [busy, setBusy] = React.useState(false);
  const restart = async () => {
    setBusy(true);
    try {
      await restartTorrentEngine();
      toast.success(t('settings.restartEngine.done'));
    } catch (e) {
      toast.error(t('settings.restartEngine.failed', { error: errorText(e).message }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Setting label={t('settings.restartEngine.label')} note={t('settings.restartEngine.description')}>
      <BusyButton busy={busy} onClick={() => void restart()}>{t('settings.restartEngine.button')}</BusyButton>
    </Setting>
  );
}

export function Torrents() {
  const { preferences: p, updatePreference } = useSettings();
  const minutes = t('settings.speed.minutes');
  return (
    <>
      <Group id="seeding" title={t('settings.torrents.seeding')}>
        <ChoiceSetting
          label={t('settings.torrents.done')}
          note={t('settings.torrents.doneNote')}
          options={[
            { id: 'stop', label: t('settings.torrents.stop') },
            { id: 'ratio', label: t('settings.torrents.ratio') },
            { id: 'seed', label: t('settings.torrents.seed') },
          ]}
          words={[t('settings.torrents.target'), t('settings.torrents.timeLimit')]}
          value={p.seedingPolicy}
          onPick={v => updatePreference('seedingPolicy', v)}
        />
        {p.seedingPolicy === 'ratio' && (
          <NumberSetting
            label={t('settings.torrents.target')}
            help="ratio"
            note={t('settings.torrents.targetNote')}
            value={p.seedRatioTarget}
            onCommit={v => updatePreference('seedRatioTarget', v)}
            min={0.1}
            max={10}
            step={0.1}
          />
        )}
        {p.seedingPolicy !== 'stop' && (
          <NumberSetting
            label={t('settings.torrents.timeLimit')}
            note={t('settings.torrents.timeLimitNote')}
            value={p.seedTimeLimitMinutes}
            onCommit={v => updatePreference('seedTimeLimitMinutes', v)}
            min={0}
            max={525600}
            unit={minutes}
          />
        )}
      </Group>

      <Group id="peers" title={t('settings.torrents.peers')}>
        <Trackers />
        <NumberSetting
          label={t('settings.torrents.giveUp')}
          note={t('settings.torrents.giveUpNote')}
          value={p.torrentGiveUpMinutes}
          onCommit={v => updatePreference('torrentGiveUpMinutes', v)}
          min={0}
          max={10080}
          unit={minutes}
        />
      </Group>

      <Group id="adding" title={t('settings.torrents.adding')}>
        <Import />
        <WatchFolders />
      </Group>

      <Advanced holds="engine">
        <Group id="engine" title={t('settings.torrents.engine')} note={t('settings.torrents.engineNote')}>
          <SwitchSetting
            label={t('settings.torrents.dht')}
            help="dht"
            note={t(p.proxyUrl ? 'settings.torrents.dhtProxy' : 'settings.torrents.dhtNote')}
            checked={p.torrentDht}
            onChange={v => updatePreference('torrentDht', v)}
          />
          <SwitchSetting
            label={t('settings.torrents.lsd')}
            help="lsd"
            note={t('settings.torrents.lsdNote')}
            checked={p.torrentLsd}
            onChange={v => updatePreference('torrentLsd', v)}
          />
          <SwitchSetting
            label={t('settings.torrents.utp')}
            help="utp"
            note={t(p.proxyUrl ? 'settings.torrents.utpProxy' : 'settings.torrents.utpNote')}
            checked={p.torrentUtp}
            onChange={v => updatePreference('torrentUtp', v)}
          />
          <SwitchSetting
            label={t('settings.torrents.upnp')}
            help="upnp"
            note={t('settings.torrents.upnpNote')}
            checked={p.torrentUpnp}
            onChange={v => updatePreference('torrentUpnp', v)}
          />
          <NumberSetting
            label={t('settings.torrents.port')}
            note={t('settings.torrents.portNote')}
            value={p.torrentListenPort}
            onCommit={v => updatePreference('torrentListenPort', v)}
            min={1024}
            max={65535}
          />
          <NumberSetting
            label={t('settings.torrents.maxPeers')}
            note={t('settings.torrents.maxPeersNote')}
            value={p.torrentPeerLimit}
            onCommit={v => updatePreference('torrentPeerLimit', v)}
            min={0}
            max={10000}
          />
          <TextSetting
            label={t('settings.torrents.blocklist')}
            help="blocklist"
            note={t('settings.torrents.blocklistNote')}
            value={p.blocklistUrl}
            onCommit={v => updatePreference('blocklistUrl', v)}
            placeholder="https://example.com/blocklist.p2p.gz"
          />
          <RestartEngine />
        </Group>
      </Advanced>
    </>
  );
}
