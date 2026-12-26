import { NumberField } from '@/components/common/form';
import { useSettings } from '@/stores/AppProvider';
import { COMPLETION_CHOICES } from '@/stores/completion';
import { DAY_NAMES } from '@/stores/schedule';
import { cn } from '@/lib/utils';
import { ChoiceSetting, Group, NumberSetting, Setting, SwitchSetting } from './parts';
import { t } from '@/i18n';

// Torrent limits are kept in KB/s, as the engine takes them, and shown in MB/s
// so the three limits read the same.
const toMBps = (kbps: number) => Math.round((kbps / 1024) * 100) / 100;
const toKBps = (mbps: number) => Math.round(mbps * 1024);

/** The days quiet hours start on. */
function Days({ chosen, onChange }: { chosen: number[]; onChange: (days: number[]) => void }) {
  return (
    <div className="flex h-7 gap-0.5 rounded-md bg-secondary p-0.5">
      {DAY_NAMES.map((name, day) => {
        const on = chosen.includes(day);
        return (
          <button
            key={name}
            type="button"
            aria-pressed={on}
            aria-label={name}
            onClick={() => onChange(on ? chosen.filter(d => d !== day) : [...chosen, day].sort((a, b) => a - b))}
            className={cn(
              'h-6 rounded-sm px-2 text-sm font-medium transition-colors',
              on ? 'bg-primary-fill text-primary-foreground' : 'text-secondary-foreground hover:text-foreground',
            )}
          >
            {name.slice(0, 3)}
          </button>
        );
      })}
    </div>
  );
}

export function Speed() {
  const { preferences: p, updatePreference } = useSettings();
  const mbps = t('settings.speed.mbps');
  const minutes = t('settings.speed.minutes');
  const never = p.scheduleStartHour === p.scheduleEndHour;
  return (
    <>
      <Group id="queue" title={t('settings.speed.queue')}>
        <NumberSetting
          label={t('settings.speed.downloads')}
          note={t('settings.speed.downloadsNote')}
          value={p.maxConcurrentDownloads}
          onCommit={v => updatePreference('maxConcurrentDownloads', v)}
          min={1}
          max={10}
        />
        <NumberSetting
          label={t('settings.speed.torrents')}
          note={t('settings.speed.torrentsNote')}
          value={p.maxConcurrentTorrents}
          onCommit={v => updatePreference('maxConcurrentTorrents', v)}
          min={1}
          max={20}
        />
        <NumberSetting
          label={t('settings.speed.retries')}
          note={t('settings.speed.retriesNote')}
          value={p.defaultRetryCount}
          onCommit={v => updatePreference('defaultRetryCount', v)}
          min={0}
          max={10}
        />
        <NumberSetting
          label={t('settings.speed.subscriptions')}
          note={t('settings.speed.subscriptionsNote')}
          value={p.subscriptionCheckIntervalMinutes}
          onCommit={v => updatePreference('subscriptionCheckIntervalMinutes', v)}
          min={5}
          max={1440}
          unit={minutes}
        />
        <SwitchSetting
          label={t('settings.speed.background')}
          note={t('settings.speed.backgroundNote')}
          checked={p.closeToTray}
          onChange={v => updatePreference('closeToTray', v)}
        />
      </Group>

      <Group id="limits" title={t('settings.speed.limits')} note={t('settings.speed.limitsNote')}>
        <NumberSetting
          label={t('settings.speed.videos')}
          note={t('settings.speed.videosNote')}
          value={p.bandwidthLimit}
          onCommit={v => updatePreference('bandwidthLimit', v)}
          min={0}
          max={10000}
          step={0.5}
          unit={mbps}
        />
        <NumberSetting
          label={t('settings.speed.torrentDown')}
          note={t('settings.speed.torrentDownNote')}
          value={toMBps(p.torrentDownloadLimitKBps)}
          onCommit={v => updatePreference('torrentDownloadLimitKBps', toKBps(v))}
          min={0}
          max={10000}
          step={0.1}
          unit={mbps}
        />
        <NumberSetting
          label={t('settings.speed.torrentUp')}
          note={t('settings.speed.torrentUpNote')}
          value={toMBps(p.torrentUploadLimitKBps)}
          onCommit={v => updatePreference('torrentUploadLimitKBps', toKBps(v))}
          min={0}
          max={10000}
          step={0.1}
          unit={mbps}
        />
      </Group>

      <Group
        id="quiet-hours"
        title={t('settings.speed.quietHours')}
        note={t('settings.speed.quietHoursNote')}
        toggle={{
          checked: p.scheduleEnabled,
          onChange: v => updatePreference('scheduleEnabled', v),
          words: [t('settings.speed.hours'), t('settings.speed.slow'), t('settings.speed.quietSpeed'), t('settings.speed.days')],
        }}
      >
        {p.scheduleEnabled && (
          <>
            <Setting
              label={t('settings.speed.hours')}
              note={never ? <span className="text-warning">{t('settings.speed.never')}</span> : t('settings.speed.hoursNote')}
              group
            >
              <NumberField aria-label={t('settings.speed.fromHour')} value={p.scheduleStartHour} onCommit={v => updatePreference('scheduleStartHour', v)} min={0} max={23} className="w-16" />
              <span className="text-sm text-muted-foreground">:00 {t('settings.speed.until')}</span>
              <NumberField aria-label={t('settings.speed.untilHour')} value={p.scheduleEndHour} onCommit={v => updatePreference('scheduleEndHour', v)} min={0} max={23} className="w-16" />
              <span className="text-sm text-muted-foreground">:00</span>
            </Setting>
            <ChoiceSetting
              label={t('settings.speed.during')}
              note={t('settings.speed.duringNote')}
              options={[{ id: 'limit', label: t('settings.speed.slow') }, { id: 'pause', label: t('settings.speed.hold') }]}
              value={p.scheduleMode}
              onPick={v => updatePreference('scheduleMode', v)}
            />
            {p.scheduleMode === 'limit' && (
              <NumberSetting
                label={t('settings.speed.quietSpeed')}
                note={t('settings.speed.quietSpeedNote')}
                value={p.scheduleLimitMBps}
                onCommit={v => updatePreference('scheduleLimitMBps', v)}
                min={1}
                max={1000}
                unit={mbps}
              />
            )}
            <Setting label={t('settings.speed.days')} note={t('settings.speed.daysNote')} group>
              <Days chosen={p.scheduleDays ?? []} onChange={v => updatePreference('scheduleDays', v)} />
            </Setting>
          </>
        )}
      </Group>

      <Group id="done" title={t('settings.speed.done')}>
        <ChoiceSetting
          menu
          label={t('settings.speed.eachDone')}
          note={t('settings.speed.eachDoneNote')}
          options={COMPLETION_CHOICES}
          value={p.defaultWhenComplete}
          onPick={v => updatePreference('defaultWhenComplete', v)}
        />
        <ChoiceSetting
          menu
          label={t('settings.speed.allDone')}
          note={t('settings.speed.allDoneNote')}
          options={[
            { id: 'nothing', label: t('settings.speed.nothing') },
            { id: 'sleep', label: t('settings.speed.sleep') },
            { id: 'shutdown', label: t('settings.speed.shutdown') },
            { id: 'quit', label: t('settings.speed.quit') },
          ]}
          words={[t('settings.speed.seeding')]}
          value={p.whenDoneAction}
          onPick={v => updatePreference('whenDoneAction', v)}
        />
        {p.whenDoneAction !== 'nothing' && (
          <ChoiceSetting
            label={t('settings.speed.seeding')}
            note={t('settings.speed.seedingNote')}
            options={[{ id: 'wait', label: t('settings.speed.wait') }, { id: 'ignore', label: t('settings.speed.dontWait') }]}
            value={p.whenDoneIgnoresSeeding ? 'ignore' : 'wait'}
            onPick={v => updatePreference('whenDoneIgnoresSeeding', v === 'ignore')}
          />
        )}
      </Group>
    </>
  );
}
