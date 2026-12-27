import React from 'react';
import { Film } from 'lucide-react';
import { applyAddOptions, buildItem } from '@/stores/build-item';
import { applyPreset, presetChoice, type PresetChoice } from '@/stores/presets';
import { useSettings } from '@/stores/AppProvider';
import { pickFormatForQuality } from '@/components/add/add-items';
import { MoreOptions, SaveToField, StartField, WayField } from '@/components/add/fields';
import { PresetField } from '@/components/add/PresetField';
import { Thumb } from '@/components/common';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Field, fieldIds, Fields, TextField } from '@/components/common/form';
import { Facts } from '@/components/common/list';
import { bringIntoView } from '@/components/common/motion';
import { PickMenu, Segments } from '@/components/common/page';
import { Choices, Toggles } from '@/components/common/pick';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AUDIO_CHOICES, audioExtension, audioHint, sourceLabel } from '@/lib/audio-quality';
import { IS_MAC } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { formatBytes, formatDuration, sanitizeFilename } from '@/services';
import { qualityFromStored, type AddOptions, type AudioQuality, type BatchChoice, type DefaultQuality, type DownloadItem, type FormatOption, type MediaMetadata } from '@/types/models';
import { t } from '@/i18n';

/** Offered when the site doesn't say which there are. */
const LANGUAGES = Object.entries({
  en: 'english', es: 'spanish', fr: 'french', de: 'german', pt: 'portuguese', ja: 'japanese',
  ko: 'korean', zh: 'chinese', ar: 'arabic', hi: 'hindi', it: 'italian', ru: 'russian',
}).map(([id, name]) => ({ id, label: t(`add.details.${name}`) }));

interface DetailsProps {
  onClose: () => void;
  metadata: MediaMetadata;
  onAddToQueue: (item: DownloadItem) => void;
  preferredResolution?: string;
}

/** One video, and how to download it. */
export function MediaDetailsModal({ open, metadata, ...props }: Omit<DetailsProps, 'metadata'> & { open: boolean; metadata: MediaMetadata | null }) {
  return (
    <Dialog open={open && !!metadata} onOpenChange={props.onClose}>
      <DialogContent className="max-w-xl">{metadata && <Details metadata={metadata} {...props} />}</DialogContent>
    </Dialog>
  );
}

/** Where a video's subtitles go. */
type Subtitles = 'none' | 'file' | 'inside';

function Details({ metadata, onClose, onAddToQueue, preferredResolution }: DetailsProps) {
  const { preferences } = useSettings();
  const { formats, audioSource, subtitleLanguages: listed = [], audioTracks = [] } = metadata;
  const id = React.useId();
  const [audioOnly, setAudioOnly] = React.useState(false);
  const [format, setFormat] = React.useState<FormatOption | undefined>(() => formats.find(f => f.resolution === preferredResolution) ?? formats[0]);
  // The quality a preset asked for, which this video may not have: the one
  // picked for it can be lower. Forgotten once one is picked by hand.
  const [presetQuality, setPresetQuality] = React.useState<DefaultQuality | null>(null);
  const [audioQuality, setAudioQuality] = React.useState<AudioQuality>(preferences.audioQuality);
  // '' = the original track.
  const [audioLanguage, setAudioLanguage] = React.useState('');
  const [filename, setFilename] = React.useState(() => sanitizeFilename(metadata.title));
  const [subtitles, setSubtitles] = React.useState<Subtitles>('none');
  const [language, setLanguage] = React.useState('en');
  // Several of the uploader's own. It starts on their English ones, if any.
  const [codes, setCodes] = React.useState(() => {
    const first = listed.find(l => l.code === 'en' || l.code.startsWith('en-')) ?? listed[0];
    return first ? [first.code] : [];
  });
  // Undefined = the folder in Settings.
  const [folder, setFolder] = React.useState<string | undefined>();
  const [options, setOptions] = React.useState<AddOptions>({});

  const plays = playsOn(format, formats);
  // There's no picture to put them in.
  const subtitlesIn = audioOnly && subtitles === 'inside' ? 'file' : subtitles;
  const languages = listed.length > 0 ? codes.join(',') : language;

  // The choices as a preset sees them.
  const choice: BatchChoice = {
    audioOnly,
    quality: presetQuality ?? qualityFromStored(format?.resolution) ?? 'best',
    audioQuality,
    options,
  };
  const pickPreset = (preset: PresetChoice) => {
    const next = applyPreset(choice, preset);
    setAudioOnly(next.audioOnly);
    setAudioQuality(next.audioQuality ?? audioQuality);
    setFormat(pickFormatForQuality(formats, next.quality));
    setPresetQuality(next.quality);
    setOptions(next.options ?? {});
  };

  const blocked = !audioOnly && !format;
  const add = () => {
    if (blocked) return;
    const { bandwidthLimit } = preferences;
    onAddToQueue(applyAddOptions(buildItem({
      metadata,
      settings: {
        format: audioOnly ? null : format!,
        destination: folder ?? preferences.defaultSaveFolder,
        filename,
        audioOnly,
        audioQuality: audioOnly ? audioQuality : undefined,
        downloadSubtitles: subtitlesIn !== 'none' && languages !== '',
        subtitleLanguage: subtitlesIn !== 'none' ? languages : undefined,
        embedSubtitles: subtitlesIn === 'inside',
        audioLanguage: audioLanguage || undefined,
        speedLimit: bandwidthLimit > 0 ? bandwidthLimit * 1024 * 1024 : undefined,
      },
      totalBytes: audioOnly ? undefined : format?.fileSize,
    }), options));
    onClose();
  };

  return (
    <>
      <DialogHeader className="flex gap-4 space-y-0">
        <Thumb src={metadata.thumbnail} className="aspect-video w-36" fallbackIcon={<Film className="size-6" strokeWidth={1.5} />} />
        <div className="min-w-0 flex-1 space-y-1">
          <DialogTitle className="line-clamp-3" title={metadata.title}>{metadata.title}</DialogTitle>
          <DialogDescription>
            <Facts facts={[metadata.duration > 0 && formatDuration(metadata.duration), metadata.uploader, metadata.source.domain]} />
          </DialogDescription>
        </div>
      </DialogHeader>

      <DialogBody>
        <Fields>
          <PresetField current={presetChoice(choice)} onPick={pickPreset} />
          <WayField audioOnly={audioOnly} onChange={setAudioOnly} />
          {audioOnly ? (
            <Field id={`${id}-audio`} label={t('audio.label')} note={[sourceLabel(audioSource), audioHint(audioQuality, audioSource)].filter(Boolean).join('. ')}>
              <Choices
                aria-labelledby={fieldIds(`${id}-audio`).name}
                aria-describedby={fieldIds(`${id}-audio`).note}
                options={AUDIO_CHOICES}
                value={audioQuality}
                onPick={setAudioQuality}
                onEnter={add}
              />
            </Field>
          ) : (
            <Field id={`${id}-video`} label={t('add.batch.quality')} note={plays}>
              <Choices
                autoFocus
                aria-labelledby={fieldIds(`${id}-video`).name}
                aria-describedby={plays ? fieldIds(`${id}-video`).note : undefined}
                // By label: those are all different, while two ids can be the
                // same filter when two labels come to one height.
                options={formats.map(f => ({ id: f.label, label: f.label, facts: [f.container.toUpperCase(), f.fileSize > 0 ? formatBytes(f.fileSize) : '—'] }))}
                value={format?.label}
                onPick={label => { setFormat(formats.find(f => f.label === label)); setPresetQuality(null); }}
                onEnter={add}
              />
            </Field>
          )}
          {audioTracks.length > 1 && (
            <Field label={t('add.details.audioTrack')}>
              <PickMenu
                label={t('add.details.audioTrack')}
                value={audioLanguage}
                options={audioTracks.map(({ code, name, original }) => ({ id: original ? '' : code, label: original ? t('add.details.original', { name }) : name }))}
                onPick={setAudioLanguage}
              />
            </Field>
          )}
          <Field id={`${id}-file`} label={t('add.details.filename')}>
            <TextField id={`${id}-file`} value={filename} onCommit={setFilename} />
            <span className="shrink-0 text-sm">.{audioOnly ? audioExtension(audioQuality, audioSource) : format?.container ?? 'mp4'}</span>
          </Field>
          <Field
            label={t('add.details.subtitles')}
            footer={subtitlesIn !== 'none' && (
              <div ref={bringIntoView} className="mt-2">
                {listed.length > 0 ? (
                  <Toggles label={t('add.details.languages')} options={listed.map(l => ({ id: l.code, label: l.name }))} chosen={codes} onChange={setCodes} />
                ) : (
                  <PickMenu label={t('add.details.languages')} value={language} options={LANGUAGES} onPick={setLanguage} />
                )}
              </div>
            )}
          >
            <Segments
              label={t('add.details.subtitles')}
              options={(audioOnly ? ['none', 'file'] as const : ['none', 'file', 'inside'] as const).map(id => ({ id, label: t(`add.details.subtitlesIn.${id}`) }))}
              value={subtitlesIn}
              onPick={setSubtitles}
            />
          </Field>
          <StartField value={options} onChange={setOptions} />
          <MoreOptions
            clip
            duration={metadata.duration}
            value={options}
            onChange={setOptions}
            others={folder ? 1 : 0}
            speedHint={preferences.bandwidthLimit > 0 ? t('options.speedFromSetting', { mbps: preferences.bandwidthLimit }) : undefined}
          >
            <SaveToField path={folder ?? preferences.defaultSaveFolder} own={!!folder} onChange={setFolder} />
          </MoreOptions>
        </Fields>
      </DialogBody>

      <DialogFooter>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <DisabledReason reason={blocked ? t('add.details.chooseQuality') : null}>
          <Button variant="primary" disabled={blocked} onClick={add}>{t('add.details.addToQueue')}</Button>
        </DisabledReason>
      </DialogFooter>
    </>
  );
}

/** What can play it. A longer word about one of them has its room under all of
 * them, so what's below stays where it is. */
function playsOn(format: FormatOption | undefined, among: FormatOption[]) {
  const picky = among.some(f => f.playsEverywhere === false);
  // The site didn't say what it's in: "Video" is all there is to go by.
  if (!picky && (!format || format.codec === 'Video')) return null;
  return (
    <span className={cn('block', picky && 'min-h-8')}>
      {format?.playsEverywhere === false
        ? t(IS_MAC ? 'add.details.codecMac' : 'add.details.codecOther', { codec: format.codec })
        : t('add.details.playsAnywhere')}
    </span>
  );
}
