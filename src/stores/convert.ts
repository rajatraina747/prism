import type { ConvertPreset, DownloadItem, HistoryItem } from '@/types/models';
import { buildItem, linkMetadata } from '@/stores/build-item';
import { baseName } from '@/stores/library';
import { t } from '@/i18n';

/** A file to convert: from the Library, or picked in Rust's dialog. */
export interface ConvertSource {
  path: string;
  title: string;
  /** Seconds; 0 or absent when nothing has said. */
  duration?: number;
  thumbnail?: string;
  /** Known to have no picture. */
  audioOnly?: boolean;
}

export interface ConvertChoice {
  preset: ConvertPreset;
  /** The most the picture's shorter side may be; absent = as it is. */
  maxHeight?: number;
  maxBytes?: number;
  start?: string;
  end?: string;
}

export const CONVERT_PRESETS: { id: ConvertPreset; audio: boolean }[] = [
  { id: 'mp4-h264', audio: false },
  { id: 'mp4-hevc', audio: false },
  { id: 'mp4-remux', audio: false },
  { id: 'mp3', audio: true },
  { id: 'm4a', audio: true },
  { id: 'opus', audio: true },
];

export const isAudioPreset = (preset: ConvertPreset) => CONVERT_PRESETS.some(p => p.id === preset && p.audio);
export const presetName = (preset: ConvertPreset) => t(`convert.preset.${preset}`);

/** Heights smaller than the source, or all of them when it isn't known. */
export function sizesBelow(shortSide: number | null | undefined): number[] {
  return [2160, 1440, 1080, 720, 480, 360].filter(h => !shortSide || h < shortSide);
}

/** "1:23", "0:01:23" or "83" in seconds; null when it isn't a time. The same
 * rule as clip.rs, which has the last word. */
export function clockSeconds(text: string): number | null {
  const clean = text.trim();
  if (!/^\d{1,3}(:[0-5]?\d){0,2}(\.\d{1,3})?$/.test(clean)) return null;
  return clean.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

export type TrimProblem = 'start' | 'end' | 'order' | 'beyond';

/** What is wrong with the times of a trim or a clip, or null. */
export function trimProblem(start = '', end = '', duration = 0): TrimProblem | null {
  const from = start.trim() ? clockSeconds(start) : 0;
  const to = end.trim() ? clockSeconds(end) : null;
  if (from === null) return 'start';
  if (end.trim() && to === null) return 'end';
  if (to !== null && to <= from) return 'order';
  if (duration > 0 && from >= duration) return 'beyond';
  return null;
}

/** Too long to fit in `maxBytes` at any quality worth having. The floors are
 * convert.rs's, which has the last word; an unknown length can't be judged. */
export function tooLongFor(maxBytes: number, preset: ConvertPreset, seconds: number): boolean {
  if (!(seconds > 0) || !(maxBytes > 0)) return false;
  const kbps = (maxBytes * 8) / 1000 / seconds * 0.95;
  return kbps < (isAudioPreset(preset) ? 24 : 128);
}

/** Audio or video, by its name: what can be played and converted. player.rs has
 * the same list, and the last word. */
export const isMediaFile = (name: string) =>
  /\.(mp4|m4v|mkv|webm|mov|avi|flv|wmv|mpe?g|m?ts|m2ts|3gp|ogv|vob|mp3|m4a|aac|opus|og[ga]|wav|flac|aiff?|wma)$/i.test(name);

/** The Library row's own file, when it has one that can be converted: not a
 * multi-file torrent, whose path is its folder. */
export function convertSource(item: HistoryItem): ConvertSource | null {
  if (item.status !== 'completed' || !item.filePath || (item.files?.length ?? 0) > 1) return null;
  if (!isMediaFile(item.filePath)) return null;
  // A clip or an earlier trim is shorter than the video it came from.
  const whole = !item.settings.clipStart && !item.settings.clipEnd;
  return {
    path: item.filePath,
    title: item.metadata.title,
    duration: whole ? item.metadata.duration : 0,
    thumbnail: item.metadata.thumbnail,
    audioOnly: item.settings.audioOnly,
  };
}

/** A conversion as a queue item. The new file goes beside the original;
 * `fallbackFolder` is for when it can't. */
export function convertItem(source: ConvertSource, choice: ConvertChoice, fallbackFolder: string): DownloadItem {
  const { preset } = choice;
  const remux = preset === 'mp4-remux';
  const start = choice.start?.trim();
  const end = choice.end?.trim();
  return buildItem({
    kind: 'convert',
    metadata: linkMetadata(source.path, source.title, baseName(source.path), {
      duration: source.duration ?? 0,
      thumbnail: source.thumbnail ?? '',
    }),
    settings: {
      format: null,
      destination: fallbackFolder,
      filename: source.title,
      convertPreset: preset,
      ...(isAudioPreset(preset) ? { audioOnly: true } : {}),
      ...(choice.maxHeight && !remux && !isAudioPreset(preset) ? { convertMaxHeight: choice.maxHeight } : {}),
      ...(choice.maxBytes && !remux ? { convertMaxBytes: choice.maxBytes } : {}),
      ...(start ? { clipStart: start } : {}),
      ...(end ? { clipEnd: end } : {}),
    },
  });
}
