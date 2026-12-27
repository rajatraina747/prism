import { toast } from 'sonner';
import type { PlayerStream } from '@/lib/player-window';
import { errorText } from '@/services/errors';
import { t } from '@/i18n';

// Opening the player from a page. The dynamic imports keep the Tauri window
// APIs out of the web demo's bundle.

/** A file Prism downloaded. */
export function playInPrism(path: string, title: string) {
  import('@/lib/player-window')
    .then(({ openInPlayer }) => openInPlayer({ path, title }))
    .catch(e => toast.error(t('library.page.playerFailed', { error: errorText(e).message })));
}

/** One of a torrent's files, from what's there of it. */
export function playWhileItDownloads(stream: PlayerStream, title: string) {
  import('@/lib/player-window')
    .then(({ openInPlayer }) => openInPlayer({ stream, title }))
    .catch(e => toast.error(t('library.page.playerFailed', { error: errorText(e).message })));
}

/** "Play a file…" (⌘O): any audio or video on this computer, picked in a
 * dialog Rust shows. */
export function playAFile() {
  import('@/lib/player-window')
    .then(({ pickAndPlay }) => pickAndPlay())
    .catch(e => toast.error(t('shell.playFailed', { error: errorText(e).message })));
}
