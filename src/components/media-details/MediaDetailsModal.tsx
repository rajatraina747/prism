import { IS_MAC } from '@/lib/platform';
import React, { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { qualityFromStored, type AddOptions, type AudioQuality, type BatchChoice, type DefaultQuality, type MediaMetadata, type DownloadItem, type FormatOption } from '@/types/models';
import { formatBytes, formatDuration, sanitizeFilename } from '@/services';
import { useSettings } from '@/stores/AppProvider';
import { useService } from '@/services/ServiceProvider';
import { cn } from '@/lib/utils';
import { Thumb } from '@/components/common';
import {
  Clock, Film, User, ChevronDown, ChevronUp,
  FolderOpen, FileText, Music, Subtitles,
} from 'lucide-react';
import { applyAddOptions, buildItem } from '@/stores/build-item';
import { DisabledReason } from '@/components/common/DisabledReason';
import { t } from '@/i18n';
import { AudioQualitySelect } from '@/components/add/AudioQualitySelect';
import { AddOptionsFields } from '@/components/add/AddOptionsFields';
import { PresetPicker } from '@/components/add/PresetPicker';
import { pickFormatForQuality } from '@/components/add/add-items';
import { applyPreset, presetChoice, type PresetChoice } from '@/stores/presets';
import { audioExtension, audioHint, sourceLabel } from '@/lib/audio-quality';

const SUBTITLE_LANGUAGES = [
  { value: 'en', label: t('add.details.english') },
  { value: 'es', label: t('add.details.spanish') },
  { value: 'fr', label: t('add.details.french') },
  { value: 'de', label: t('add.details.german') },
  { value: 'pt', label: t('add.details.portuguese') },
  { value: 'ja', label: t('add.details.japanese') },
  { value: 'ko', label: t('add.details.korean') },
  { value: 'zh', label: t('add.details.chinese') },
  { value: 'ar', label: t('add.details.arabic') },
  { value: 'hi', label: t('add.details.hindi') },
  { value: 'it', label: t('add.details.italian') },
  { value: 'ru', label: t('add.details.russian') },
];

interface MediaDetailsModalProps {
  open: boolean;
  onClose: () => void;
  metadata: MediaMetadata | null;
  onAddToQueue: (item: DownloadItem) => void;
  preferredResolution?: string;
}

export function MediaDetailsModal({ open, onClose, metadata, onAddToQueue, preferredResolution }: MediaDetailsModalProps) {
  const { preferences } = useSettings();
  const service = useService();
  const [selectedFormat, setSelectedFormat] = useState<FormatOption | null>(null);
  // The quality a preset asked for, which this video may not have: the row
  // picked for it can be lower. Forgotten once a row is picked by hand.
  const [presetQuality, setPresetQuality] = useState<DefaultQuality | null>(null);
  const [filename, setFilename] = useState('');
  const [startImmediately, setStartImmediately] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [audioOnly, setAudioOnly] = useState(false);
  const [audioQuality, setAudioQuality] = useState<AudioQuality>(preferences.audioQuality);
  const [options, setOptions] = useState<AddOptions>({});
  const [downloadSubtitles, setDownloadSubtitles] = useState(false);
  const [subtitleLanguage, setSubtitleLanguage] = useState('en');
  // Codes chosen from the uploader's own subtitles, when the site lists them.
  const [subtitleCodes, setSubtitleCodes] = useState<string[]>([]);
  const [embedSubtitles, setEmbedSubtitles] = useState(false);
  // '' = the original track.
  const [audioLanguage, setAudioLanguage] = useState('');
  // Per-download destination override; null = use the Settings default.
  const [destination, setDestination] = useState<string | null>(null);

  React.useEffect(() => {
    if (metadata) {
      setDestination(null);
      let pick: FormatOption | null = null;
      if (preferredResolution && preferredResolution !== 'Best') {
        pick = metadata.formats.find(f => f.resolution === preferredResolution) || null;
      }
      setSelectedFormat(pick || metadata.formats[0] || null);
      setPresetQuality(null);
      setStartImmediately(true);
      setFilename(sanitizeFilename(metadata.title));
      setAudioOnly(false);
      setAudioQuality(preferences.audioQuality);
      setOptions({});
      setDownloadSubtitles(false);
      setEmbedSubtitles(false);
      setAudioLanguage('');
      // Start from the uploader's English subtitles when there are any.
      const listed = metadata.subtitleLanguages ?? [];
      const english = listed.find(l => l.code === 'en' || l.code.startsWith('en-'));
      setSubtitleCodes(english ? [english.code] : listed.slice(0, 1).map(l => l.code));
    }
  }, [metadata, preferredResolution, preferences.audioQuality]);

  if (!metadata) return null;

  const fileExtension = audioOnly ? audioExtension(audioQuality, metadata.audioSource) : (selectedFormat?.container || 'mp4');
  const source = sourceLabel(metadata.audioSource);
  const listedSubtitles = metadata.subtitleLanguages ?? [];
  const audioTracks = metadata.audioTracks ?? [];

  // The dialog's choices as a preset sees them.
  const choice: BatchChoice = {
    audioOnly,
    quality: presetQuality ?? qualityFromStored(selectedFormat?.resolution) ?? 'best',
    audioQuality,
    options: { ...options, hold: !startImmediately },
  };
  const pickPreset = (preset: PresetChoice) => {
    const { hold, ...rest } = applyPreset(choice, preset).options ?? {};
    setAudioOnly(preset.audioOnly);
    if (preset.audioQuality) setAudioQuality(preset.audioQuality);
    setSelectedFormat(pickFormatForQuality(metadata.formats, preset.quality) ?? null);
    setPresetQuality(preset.quality);
    setOptions(rest);
    setStartImmediately(!hold);
    // Show what the preset set in there, rather than changing it unseen.
    if (rest.whenComplete || rest.speedLimitMBps !== undefined) setShowAdvanced(true);
  };

  const handleAdd = () => {
    if (!audioOnly && !selectedFormat) return;
    const speedLimitBytes = preferences.bandwidthLimit > 0
      ? preferences.bandwidthLimit * 1024 * 1024
      : 0;

    const item = applyAddOptions(buildItem({
      metadata,
      settings: {
        format: audioOnly ? null : selectedFormat,
        destination: destination ?? preferences.defaultSaveFolder,
        filename,
        startImmediately,
        audioOnly,
        audioQuality: audioOnly ? audioQuality : undefined,
        downloadSubtitles: downloadSubtitles && (listedSubtitles.length === 0 || subtitleCodes.length > 0),
        subtitleLanguage: downloadSubtitles
          ? (listedSubtitles.length > 0 ? subtitleCodes.join(',') : subtitleLanguage)
          : undefined,
        embedSubtitles: downloadSubtitles && embedSubtitles && !audioOnly,
        audioLanguage: audioLanguage || undefined,
        speedLimit: speedLimitBytes || undefined,
      },
      totalBytes: audioOnly ? undefined : selectedFormat?.fileSize,
    }), options);
    onAddToQueue(item);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent className="glass-strong max-w-lg border-border/40 bg-card/95 p-0 gap-0">
        <DialogHeader className="p-5 pb-0">
          <DialogTitle className="text-base font-semibold text-foreground pr-6 leading-snug">
            {metadata.title}
          </DialogTitle>
        </DialogHeader>

        <div className="p-5 min-w-0 space-y-4">
          {/* Thumbnail + Info */}
          <div className="flex gap-4">
            <Thumb src={metadata.thumbnail} className="w-36 h-20 rounded-lg" />
            <div className="flex-1 space-y-1.5 text-xs text-muted-foreground">
              <div className="flex items-center gap-1.5"><Clock className="w-3 h-3" /> {formatDuration(metadata.duration)}</div>
              {metadata.uploader && <div className="flex items-center gap-1.5"><User className="w-3 h-3" /> {metadata.uploader}</div>}
              <div className="flex items-center gap-1.5"><Film className="w-3 h-3" /> {metadata.source.domain}</div>
            </div>
          </div>

          <PresetPicker current={presetChoice(choice)} onPick={pickPreset} />

          {/* Audio Only Toggle */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => setAudioOnly(false)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors active:scale-[0.97]',
                !audioOnly
                  ? 'bg-primary/15 text-primary border border-primary/30'
                  : 'bg-secondary/50 text-secondary-foreground hover:bg-secondary border border-transparent'
              )}
            >
              <Film className="w-3 h-3" />
              {t('add.batch.video')}
            </button>
            <button
              onClick={() => setAudioOnly(true)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors active:scale-[0.97]',
                audioOnly
                  ? 'bg-primary/15 text-primary border border-primary/30'
                  : 'bg-secondary/50 text-secondary-foreground hover:bg-secondary border border-transparent'
              )}
            >
              <Music className="w-3 h-3" />
              {t('add.batch.audioOnly')}
            </button>
          </div>

          {/* Format Selection — only for video mode */}
          {!audioOnly && (
            <div>
              <label className="panel-header block">{t('add.details.qualityFormat')}</label>
              {/* Cap the list — some sites return a dozen formats, which would
                  otherwise push the dialog (and its Add button) off-screen. */}
              <div className="grid grid-cols-1 gap-1.5 max-h-56 overflow-y-auto pr-1">
                {/* Key/compare by label — labels are unique (the backend de-dupes
                    by label), while ids are yt-dlp filter strings that can
                    collide when two labels resolve to the same height. */}
                {metadata.formats.map(fmt => (
                  <button
                    key={fmt.label}
                    onClick={() => { setSelectedFormat(fmt); setPresetQuality(null); }}
                    className={cn(
                      'flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors active:scale-[0.98]',
                      selectedFormat?.label === fmt.label
                        ? 'bg-primary/12 border border-primary/30 text-foreground'
                        : 'bg-secondary/50 border border-transparent text-secondary-foreground hover:bg-secondary'
                    )}
                  >
                    <span className="font-medium">{fmt.label}</span>
                    <span className="flex items-center gap-3 text-muted-foreground">
                      <span>{fmt.resolution}</span>
                      <span className="uppercase">{fmt.container}</span>
                      <span className="tabular-nums">{fmt.fileSize > 0 ? formatBytes(fmt.fileSize) : '—'}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Not for "Video" (the site didn't say which codec): the note
              would read "Video video plays in…" and guess. */}
          {!audioOnly && selectedFormat?.playsEverywhere === false && selectedFormat.codec !== 'Video' && (
            <p className="text-xs text-muted-foreground -mt-2">
              {IS_MAC
                ? t('add.details.codecMac', { codec: selectedFormat.codec })
                : t('add.details.codecOther', { codec: selectedFormat.codec })}
            </p>
          )}

          {/* Audio quality: the choice, what the site serves, and what the
              choice does with it (re-encoding can't add quality). */}
          {audioOnly && (
            <div className="space-y-1.5 px-3 py-2.5 rounded-lg bg-secondary/50 border border-border/30">
              <div className="flex items-center gap-3">
                <Music className="w-4 h-4 text-primary shrink-0" />
                <span className="text-xs font-medium text-foreground">{t('audio.label')}</span>
                <AudioQualitySelect className="ml-auto" value={audioQuality} onChange={setAudioQuality} />
              </div>
              {source && <p className="text-xs text-muted-foreground">{source}</p>}
              <p className="text-xs text-muted-foreground">{audioHint(audioQuality, metadata.audioSource)}</p>
            </div>
          )}

          {/* Filename */}
          <div>
            <label className="panel-header block">{t('add.details.filename')}</label>
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-input border border-border/40">
              <FileText className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="flex-1 bg-transparent text-xs text-foreground outline-none"
              />
              <span className="text-xs text-muted-foreground">.{fileExtension}</span>
            </div>
          </div>

          {/* Subtitles */}
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={downloadSubtitles}
                onChange={(e) => setDownloadSubtitles(e.target.checked)}
                className="rounded border-border"
              />
              <Subtitles className="w-3 h-3 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">{t('add.details.subtitles')}</span>
            </label>
            {downloadSubtitles && listedSubtitles.length === 0 && (
              <select
                value={subtitleLanguage}
                onChange={e => setSubtitleLanguage(e.target.value)}
                className="px-2 py-1 rounded-md bg-input border border-border/40 text-xs text-foreground outline-none cursor-pointer"
              >
                {SUBTITLE_LANGUAGES.map(l => (
                  <option key={l.value} value={l.value}>{l.label}</option>
                ))}
              </select>
            )}
            {downloadSubtitles && !audioOnly && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={embedSubtitles}
                  onChange={(e) => setEmbedSubtitles(e.target.checked)}
                  className="rounded border-border"
                />
                <span className="text-xs text-muted-foreground">{t('add.details.embedSubs')}</span>
              </label>
            )}
          </div>
          {downloadSubtitles && listedSubtitles.length > 0 && (
            // The uploader's own subtitles, several at once.
            <div className="flex flex-wrap gap-1.5 -mt-2 max-h-24 overflow-y-auto">
              {listedSubtitles.map(l => {
                const on = subtitleCodes.includes(l.code);
                return (
                  <button
                    key={l.code}
                    type="button"
                    onClick={() => setSubtitleCodes(codes => on ? codes.filter(c => c !== l.code) : [...codes, l.code])}
                    className={cn(
                      'px-2 py-0.5 rounded-md text-xs border transition-colors',
                      on ? 'bg-primary/12 border-primary/30 text-foreground' : 'bg-secondary/50 border-transparent text-muted-foreground hover:bg-secondary',
                    )}
                  >
                    {l.name}
                  </button>
                );
              })}
            </div>
          )}

          {/* Audio track (dubs) */}
          {audioTracks.length > 1 && (
            <div className="flex items-center gap-3">
              <Music className="w-3 h-3 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">{t('library.tabs.audio')}</span>
              <select
                value={audioLanguage}
                onChange={e => setAudioLanguage(e.target.value)}
                className="px-2 py-1 rounded-md bg-input border border-border/40 text-xs text-foreground outline-none cursor-pointer"
              >
                {audioTracks.map(t => (
                  <option key={t.code} value={t.original ? '' : t.code}>
                    {t.name}{t.original ? ' · original' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Advanced */}
          <button
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            {showAdvanced ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            {t('add.details.advanced')}
          </button>

          {showAdvanced && (
            <div className="space-y-3 pl-1 animate-fade-in">
              <div>
                <label className="text-xs uppercase tracking-wider text-muted-foreground mb-1 block">{t('add.details.destination')}</label>
                <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-input border border-border/40">
                  <FolderOpen className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span className="flex-1 min-w-0 truncate text-xs text-muted-foreground">
                    {destination ?? preferences.defaultSaveFolder}
                  </span>
                  <button
                    onClick={async () => {
                      const dir = await service.pickDirectory().catch(() => null);
                      if (dir) setDestination(dir);
                    }}
                    className="shrink-0 px-2 py-1 rounded-md text-xs font-medium text-primary hover:bg-primary/10 transition-colors active:scale-[0.97]"
                  >
                    {t('add.details.change')}
                  </button>
                </div>
              </div>
              <AddOptionsFields
                alwaysOpen
                clip
                hold={false}
                value={options}
                onChange={setOptions}
                speedHint={preferences.bandwidthLimit > 0 ? t('options.speedFromSetting', { mbps: preferences.bandwidthLimit }) : undefined}
              />
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-between pt-2 border-t border-border/30">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={startImmediately}
                onChange={(e) => setStartImmediately(e.target.checked)}
                className="rounded border-border"
              />
              <span className="text-xs text-muted-foreground">{t('add.details.startNow')}</span>
            </label>

            <div className="flex gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.97]"
              >
                {t('common.cancel')}
              </button>
              <DisabledReason reason={!audioOnly && !selectedFormat ? t('add.details.chooseQuality') : null}>
                <button
                  onClick={handleAdd}
                  disabled={!audioOnly && !selectedFormat}
                  className="px-4 py-2 rounded-lg bg-primary text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors active:scale-[0.97] disabled:opacity-40"
                >
                  {t('add.details.addToQueue')}
                </button>
              </DisabledReason>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
