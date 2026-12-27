import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { setThumbResolver } from '@/lib/thumb-cache';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { save as dialogSave, open as dialogOpen } from '@tauri-apps/plugin-dialog';
import { writeTextFile, readTextFile, rename, BaseDirectory } from '@tauri-apps/plugin-fs';
import { loadJson, saveJson, type JsonFs } from '@/lib/json-store';
import { reportStoreProblem, setStoreProblemLogger } from '@/lib/store-problems';
import { createLatestWriter, createHistoryWriter } from '@/lib/db-writers';
import { writeText, readText } from '@tauri-apps/plugin-clipboard-manager';
import { onOpenUrl, getCurrent as getCurrentDeepLinks } from '@tauri-apps/plugin-deep-link';
import { relaunch } from '@tauri-apps/plugin-process';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';

import type { CookieBrowser, MediaMetadata, DownloadItem, HistoryItem, LocatedFiles, AppPreferences, DiagnosticsEntry, PlaylistInfo, InspectResult, Subscription, TorrentFileEntry, TorrentPeer, TorrentDetails, SessionStats, WhenDoneAction, GlobalShortcuts, ShortcutAction } from '@/types/models';
import type { SignInState, SourceInfo, TorrentSource, MadeTorrent, IPrismService, UpdateCheckResult, LinkOrigin, EngineInfo, LinkProbe, TemplateVars, StorageSummary, DiskSpace, ContentMatch, RemoteQueue } from './types';
import type { QueuePatch, ArchivedEntry, QueueNotice } from '@/stores/remote-queue';
import { isTorrentUrl, parsePrismDeepLink } from './utils';
import { flushSaves } from '@/lib/pending-saves';
import { createWriteQueue } from '@/lib/write-queue';
import type { SpeedSample } from '@/stores/speed-history';
import { t } from '@/i18n';

// Persistence file names (stored in app data directory). The webview's fs
// capability covers exactly `$APPDATA/*.json` (+ `.json.tmp`), top level only —
// everything Rust owns under app data (torrent session, .torrent cache, the
// self-updated yt-dlp) is out of its reach. Rust creates the directory.
const FILES = {
  queue: 'queue.json',
  history: 'history.json',
  settings: 'settings.json',
  subscriptions: 'subscriptions.json',
  stats: 'stats.json',
} as const;

const appDataFs: JsonFs = {
  read: file => readTextFile(file, { baseDir: BaseDirectory.AppData }),
  write: (file, text) => writeTextFile(file, text, { baseDir: BaseDirectory.AppData }),
  rename: (from, to) => rename(from, to, {
    oldPathBaseDir: BaseDirectory.AppData,
    newPathBaseDir: BaseDirectory.AppData,
  }),
};

// A damaged file is set aside and its backup loaded, never silently replaced
// by the fallback (lib/json-store.ts).
function readJson<T>(file: string, fallback: T): Promise<T> {
  return loadJson(appDataFs, file, fallback, reportStoreProblem);
}

// Write-then-rename (keeping the previous copy as `.bak.json`) through a
// per-file queue, so two saves of one file never share the `.tmp` at once.
// A save that fails is reported rather than swallowed.
const writeJsonText = createWriteQueue(
  (file, text) => saveJson(appDataFs, file, text),
  file => reportStoreProblem({ kind: 'save-failed', file }),
);

/** What `store_load` returns (src-tauri/src/store.rs). */
interface StoreSnapshot {
  queue: unknown[];
  history: unknown[];
  subscriptions: unknown;
  stats: unknown;
  /** The database was damaged and set aside under this name. */
  recoveredFrom?: string;
  /** What replaced it: the last launch's backup, or the pre-2.3 JSON files. */
  recoveredWith?: 'backup' | 'older-files';
}

const failedSave = (file: string) => () => reportStoreProblem({ kind: 'save-failed', file });
// The database (store.rs): documents replaced whole, newest wins; the
// Library saved as the rows that changed (lib/db-writers.ts). The queue is
// Rust's (queue.rs) and saved by Rust: the page has no command to write it.
const historyWriter = createHistoryWriter<HistoryItem>(
  ({ put, remove, clear }) => invoke('store_update_history', { put, remove, clear }),
  failedSave('history.json'),
);
const subscriptionsWriter = createLatestWriter<unknown>(data => invoke('store_save_doc', { name: 'subscriptions', data }), failedSave('subscriptions.json'));
const statsWriter = createLatestWriter<unknown>(data => invoke('store_save_doc', { name: 'stats', data }), failedSave('stats.json'));

// Writes on their way to the disk, for a quit to wait for.
const writing = new Set<Promise<void>>();
function track(write: Promise<void>): void {
  const done: Promise<void> = write.catch(() => {}).finally(() => writing.delete(done));
  writing.add(done);
}

/** Save everything still waiting, and wait until it is written. */
async function saveEverything(): Promise<void> {
  flushSaves();
  await Promise.all(writing);
}

async function writeJson(file: string, data: unknown): Promise<void> {
  // Serialised now, so what is saved is the data as it was at this call.
  await writeJsonText(file, JSON.stringify(data));
}

// The launch deep link belongs to the process, not to any one subscription:
// `getCurrent()` keeps returning it on Windows/Linux (it is parsed from argv at
// startup), so it is read once and handed to the first live subscriber.
let launchLinksPromise: Promise<string[]> | null = null;
// Remembered for the webview session too: a reload re-ran this and showed the
// launch link's confirmation card again, even after Ignore (Windows test run
// 2026-09-26). sessionStorage outlives a reload but not the app.
const LAUNCH_LINKS_KEY = 'prism.launchLinksDelivered';
let launchLinksDelivered = (() => {
  try { return sessionStorage.getItem(LAUNCH_LINKS_KEY) === '1'; } catch { return false; }
})();

function readLaunchLinks(): Promise<string[]> {
  // Scheme deep links (prism://, magnet:) come from the deep-link plugin;
  // `.torrent` files Prism was launched with arrive as plain argv on
  // Windows/Linux and are reported by the Rust side (validated there again
  // before the engine ever sees them).
  launchLinksPromise ??= Promise.all([
    getCurrentDeepLinks().then(urls => urls ?? []).catch(() => [] as string[]),
    (async () => {
      try {
        return (await invoke<string[]>('get_launch_torrent_files')) ?? [];
      } catch {
        return [] as string[];
      }
    })(),
  ]).then(([links, files]) => [...links, ...files]);
  return launchLinksPromise;
}

/** Rust's queue (src-tauri/src/queue.rs), as the page sees it. */
const rustQueue: RemoteQueue = {
  snapshot: () => invoke<{ items: DownloadItem[]; seq: number }>('queue_snapshot'),
  add: item => invoke('queue_add', { item }),
  remove: id => invoke('queue_remove', { id }),
  pause: id => invoke('queue_pause', { id }),
  resume: id => invoke('queue_resume', { id }),
  cancel: id => invoke('queue_cancel', { id }),
  retry: id => invoke('queue_retry', { id }),
  pauseAll: () => invoke('queue_pause_all'),
  resumeAll: () => invoke('queue_resume_all'),
  clearCompleted: () => invoke('queue_clear_completed'),
  reorder: (from, to) => invoke('queue_reorder', { from, to }),
  setSettings: (id, changes, onlyIf) => invoke<boolean>('queue_set_settings', { id, changes, onlyIf: onlyIf ?? null }),
  updateTorrentFiles: (id, files) => invoke('queue_update_torrent_files', { id, files }),
  removeWithData: id => invoke('queue_remove_with_data', { id }),
  restartTorrentEngine: () => invoke<number>('queue_restart_torrent_engine'),
  cancelWhenDone: () => invoke('when_done_cancel'),
  subscribe(handlers) {
    const stops: Promise<UnlistenFn>[] = [
      listen<QueuePatch>('queue-changed', e => handlers.changed(e.payload)),
      listen<ArchivedEntry[]>('queue-archived', e => handlers.archived(e.payload)),
      listen<QueueNotice>('queue-notice', e => handlers.notice(e.payload)),
      listen<{ action: WhenDoneAction; seconds: number }>('when-done-countdown', e => handlers.whenDone(e.payload)),
      listen('when-done-cancelled', () => handlers.whenDoneCalledOff?.()),
    ];
    return () => { stops.forEach(p => p.then(stop => stop()).catch(() => {})); };
  },
};

// Data-file problems go to Prism.log as well as the toast (settings.json is
// read here, in the page, so Rust wouldn't otherwise know).
setStoreProblemLogger(p => {
  invoke('log_store_problem', { kind: p.kind, file: p.file, keptAs: 'keptAs' in p ? p.keptAs : null }).catch(() => {});
});

export class TauriPrismService implements IPrismService {
  private _initDone = false;
  readonly queue = rustQueue;

  onLibraryRemoved(handler: (ids: string[]) => void): () => void {
    const stop = listen<string[]>('library-removed', e => handler(e.payload));
    return () => { stop.then(f => f()).catch(() => {}); };
  }

  async init(): Promise<void> {
    // Thumbnails from a local copy, fetched once through the proxy.
    setThumbResolver(async url => convertFileSrc(await invoke<string>('cache_thumbnail', { url })));
    await this.persistence._ensureLoaded();
    this._initDone = true;
    // Rust is about to quit and waits (briefly) for this (lifecycle.rs).
    void listen('save-now', () => { void saveEverything().finally(() => invoke('page_saved')); }).catch(() => {});
  }

  async parseUrl(url: string): Promise<MediaMetadata> {
    return invoke<MediaMetadata>('parse_url', { url });
  }

  async missingFiles(paths: string[]): Promise<boolean[]> {
    return invoke<boolean[]>('missing_files', { paths });
  }

  async inspectUrl(url: string, referer?: string): Promise<InspectResult> {
    return invoke<InspectResult>('inspect_url', { url, referer: referer ?? null });
  }

  async parsePlaylist(url: string, limit?: number): Promise<PlaylistInfo> {
    return invoke<PlaylistInfo>('parse_playlist', { url, limit: limit ?? null });
  }

  async parseTorrent(magnet: string, dest: string): Promise<TorrentFileEntry[]> {
    return invoke<TorrentFileEntry[]>('parse_torrent', { magnet, outputPath: dest });
  }

  async reannounceTorrent(id: string): Promise<void> {
    await invoke('reannounce_torrent', { id });
  }

  async recheckTorrent(id: string): Promise<void> {
    await invoke('recheck_torrent', { id });
  }

  async getTorrentPeers(id: string): Promise<TorrentPeer[]> {
    return await invoke<TorrentPeer[]>('torrent_peers', { id });
  }

  async getTorrentDetails(id: string): Promise<TorrentDetails> {
    return await invoke<TorrentDetails>('torrent_details', { id });
  }

  onSessionStats(handler: (stats: SessionStats) => void): () => void {
    let unlisten: UnlistenFn | null = null;
    let cancelled = false;
    listen<SessionStats>('torrent-session-stats', (e) => {
      if (!cancelled) handler(e.payload);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
      unlisten = null;
    };
  }

  async openFile(filePath: string): Promise<void> {
    await invoke('open_file', { path: filePath });
  }

  async showInFolder(filePath: string): Promise<void> {
    await invoke('show_in_folder', { path: filePath });
  }

  async openExternal(url: string): Promise<void> {
    await invoke('open_external', { url });
  }

  async openInBrowser(browser: CookieBrowser, url: string): Promise<void> {
    await invoke('open_in_browser', { browser, url });
  }

  async checkSignIn(browser: CookieBrowser): Promise<SignInState> {
    return invoke<SignInState>('check_sign_in', { browser });
  }

  speedHistory(): Promise<SpeedSample[]> {
    return invoke('speed_history');
  }

  clearSpeedHistory(): Promise<void> {
    return invoke('speed_history_clear');
  }

  async locateDownload(missing: string, files: LocatedFiles['files']): Promise<LocatedFiles | null> {
    return invoke('locate_download', { missing, files });
  }

  async pickConvertFiles(): Promise<{ path: string; title: string }[]> {
    return invoke('pick_convert_files');
  }

  async convertSourceInfo(path: string): Promise<SourceInfo | null> {
    return invoke('convert_source_info', { path });
  }

  async openFullDiskAccess(): Promise<void> {
    await invoke('open_full_disk_access');
  }

  async pickDirectory(purpose?: 'download' | 'move' | 'category' | 'watch'): Promise<string | null> {
    // The picker runs in Rust so the user's choice itself becomes an allowed
    // download root (external drives, NAS) — see `pick_download_dir`.
    return await invoke<string | null>('pick_download_dir', { purpose });
  }

  async getDefaultDownloadPath(): Promise<string> {
    return invoke<string>('get_default_download_path');
  }

  async copyToClipboard(text: string): Promise<void> {
    await writeText(text);
  }

  async readClipboard(): Promise<string> {
    return (await readText()) ?? '';
  }

  async whenDone(action: WhenDoneAction): Promise<void> {
    // Rust refuses anything but a known action; the string never reaches a shell.
    await invoke('when_done', { action });
  }

  async notify(title: string, body: string): Promise<void> {
    try {
      let granted = await isPermissionGranted();
      if (!granted) {
        granted = (await requestPermission()) === 'granted';
      }
      if (granted) sendNotification({ title, body });
    } catch { /* notifications unavailable — in-app toast already covers it */ }
  }

  onDeepLink(handler: (url: string, origin: LinkOrigin) => void): () => void {
    let unlisten: UnlistenFn | null = null;
    let trayUnlisten: UnlistenFn | null = null;
    let fileUnlisten: UnlistenFn | null = null;
    let watchUnlisten: UnlistenFn | null = null;
    let cancelled = false;

    // Everything the OS delivers is `external`: a web page can open magnet:
    // and prism:// links without the user meaning to, so Downloads asks
    // before parsing (which already reaches the network).
    const extract = (urls: string[]) => {
      if (cancelled) return;
      for (const raw of urls) {
        const trimmed = raw.trim();
        // Magnet links / .torrent files go to the torrent add flow. Everything
        // else must be a prism://add?url=... deep link.
        if (isTorrentUrl(trimmed)) {
          handler(trimmed, 'external');
          continue;
        }
        const url = parsePrismDeepLink(raw);
        if (url) handler(url, 'external');
      }
    };

    // Link that launched the app (cold start). On Windows/Linux the plugin
    // keeps this value for the whole process lifetime, so a second read
    // replays the launch link — deliver it exactly once. (Not marked delivered
    // if this subscription was torn down first, so a remount still gets it.)
    if (!launchLinksDelivered) {
      readLaunchLinks().then(urls => {
        if (cancelled || launchLinksDelivered) return;
        launchLinksDelivered = true;
        try { sessionStorage.setItem(LAUNCH_LINKS_KEY, '1'); } catch { /* memory only */ }
        extract(urls);
      });
    }
    // Links arriving while running
    onOpenUrl(extract).then(fn => {
      if (cancelled) fn();
      else unlisten = fn;
    }).catch(() => {});

    // Tray "Paste & Download" — the Rust side already validated http(s),
    // but re-check here since any window code could emit this event name.
    listen<string>('quick-add-url', (event) => {
      if (cancelled) return;
      try {
        const u = new URL(event.payload);
        // The user clicked the tray item — in-app intent, no confirmation.
        if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'magnet:') handler(event.payload, 'app');
      } catch { /* not a URL — ignore */ }
    }).then(fn => {
      if (cancelled) fn();
      else trayUnlisten = fn;
    }).catch(() => {});

    // A .torrent opened while Prism is running (Windows/Linux second-instance
    // argv, forwarded by the Rust single-instance handler). Same add flow as a
    // magnet: file picker + confirmation; Rust re-validates the path.
    listen<string>('open-torrent-file', (event) => {
      if (cancelled) return;
      if (isTorrentUrl(event.payload)) handler(event.payload.trim(), 'external');
    }).then(fn => {
      if (cancelled) fn();
      else fileUnlisten = fn;
    }).catch(() => {});

    // Found in a watch folder the user configured. Always the confirmation
    // card: anything can put a .txt or a .torrent in a watched Downloads
    // folder, a web page included (REVIEW 2026-09-23 S-1, 2026-09-26 H2).
    // Rust marks every link `confirm: true`; the flag is not trusted here.
    listen<{ url: string; confirm: boolean }[]>('watch-folder-links', (event) => {
      if (cancelled) return;
      for (const link of event.payload ?? []) {
        const trimmed = typeof link?.url === 'string' ? link.url.trim() : '';
        if (trimmed) handler(trimmed, 'external');
      }
    }).then(fn => {
      if (cancelled) fn();
      else watchUnlisten = fn;
    }).catch(() => {});

    return () => {
      cancelled = true;
      watchUnlisten?.();
      watchUnlisten = null;
      fileUnlisten?.();
      fileUnlisten = null;
      unlisten?.();
      unlisten = null;
      trayUnlisten?.();
      trayUnlisten = null;
    };
  }

  async importTorrentFile(name: string, bytes: Uint8Array): Promise<string> {
    // Raw bytes as the request body, not a JSON array of numbers (about 4×
    // the size on the wire); the name is a percent-encoded header.
    return invoke<string>('import_torrent_file', bytes, {
      headers: { 'x-prism-torrent-name': encodeURIComponent(name) },
    });
  }

  async pickTorrentFile(): Promise<string | null> {
    // The path goes through the normal add flow; Rust validates it again.
    const picked = await dialogOpen({
      multiple: false,
      directory: false,
      filters: [{ name: t('notices.filters.torrent'), extensions: ['torrent'] }],
    });
    return typeof picked === 'string' ? picked : null;
  }

  async pickTorrentSource(folder: boolean): Promise<TorrentSource | null> {
    return invoke('pick_torrent_source', { folder });
  }

  async makeTorrent(trackers: string, isPrivate: boolean): Promise<MadeTorrent | null> {
    return invoke('make_torrent', { trackers, private: isPrivate });
  }

  async cancelMakeTorrent(): Promise<void> {
    await invoke('cancel_make_torrent');
  }

  onTorrentMaking(handler: (done: number, total: number) => void): () => void {
    const stop = listen<{ done: number; total: number }>('torrent-making', e => handler(e.payload.done, e.payload.total));
    stop.catch(() => {});
    return () => { stop.then(fn => fn()).catch(() => {}); };
  }

  async saveMadeTorrent(): Promise<boolean> {
    return invoke('save_made_torrent');
  }

  async shareMadeTorrent(): Promise<{ magnet: string; folder: string }> {
    return invoke('share_made_torrent');
  }

  async exportLogs(logs: DiagnosticsEntry[]): Promise<void> {
    const path = await dialogSave({
      defaultPath: 'prism-logs.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (path) {
      await writeTextFile(path, JSON.stringify(logs, null, 2));
    }
  }

  async saveBackup(json: string, suggestedName: string): Promise<boolean> {
    const path = await dialogSave({
      defaultPath: suggestedName,
      filters: [{ name: t('notices.filters.backup'), extensions: ['json'] }],
    });
    if (!path) return false;
    await writeTextFile(path, json);
    return true;
  }

  async importTorrentClient(client: 'qbittorrent' | 'transmission') {
    return invoke<{ torrents: { magnet: string; savePath: string | null }[]; skipped: number } | null>('import_torrent_client', { client });
  }

  async openBackup(): Promise<string | null> {
    // Rust shows the dialog and reads the file: the main window's fs access
    // is limited to Prism's own data files, and stays that way.
    return invoke<string | null>('open_backup_file');
  }

  async ffmpegAvailable(): Promise<boolean> {
    return invoke<boolean>('ffmpeg_available').catch(() => true);
  }

  async storageSummary(folder: string): Promise<StorageSummary> {
    return invoke<StorageSummary>('storage_summary', { folder });
  }

  async freeSpace(folder: string): Promise<number | null> {
    return invoke<number | null>('free_space', { path: folder });
  }

  async setWindowColour(rgb: string): Promise<void> {
    const [red, green, blue] = rgb.match(/\d+/g)!.map(Number);
    const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    await getCurrentWebviewWindow().setBackgroundColor([red, green, blue]);
  }

  async diskSpace(folders: string[]): Promise<(DiskSpace | null)[]> {
    return invoke<(DiskSpace | null)[]>('disk_space', { folders });
  }

  async moveToTrash(paths: string[]): Promise<number> {
    return invoke<number>('move_to_trash', { paths });
  }

  async fetchRss(url: string, limit?: number): Promise<PlaylistInfo> {
    return invoke<PlaylistInfo>('rss_fetch', { url, limit });
  }

  async matchTitles(pattern: string, titles: string[]): Promise<boolean[]> {
    return invoke<boolean[]>('match_titles', { pattern, titles });
  }

  async setShortcuts(shortcuts: GlobalShortcuts): Promise<void> {
    return invoke('set_shortcuts', { shortcuts });
  }

  async setProgress(percent: number | null, paused: boolean): Promise<void> {
    return invoke('set_progress', { percent, paused });
  }

  async indexDownload(path: string, title: string): Promise<ContentMatch | null> {
    return invoke<ContentMatch | null>('index_download', { path, title });
  }

  onMenuAction(handler: (action: string) => void): () => void {
    let unlisten: UnlistenFn | undefined;
    let cancelled = false;
    listen<string>('menu-action', e => handler(e.payload)).then(fn => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => { cancelled = true; unlisten?.(); };
  }

  onShortcut(handler: (action: ShortcutAction) => void): () => void {
    let unlisten: UnlistenFn | undefined;
    let cancelled = false;
    listen<ShortcutAction>('shortcut-action', e => handler(e.payload)).then(fn => {
      // Unsubscribed before the listener finished attaching.
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => { cancelled = true; unlisten?.(); };
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    // The check runs in Rust (`check_app_update`) so its HTTP client can carry
    // a connect timeout — see src-tauri/src/updater.rs. One retry for a
    // transient failure; the error text is the real cause, not a generic line.
    let lastError = t('subscriptions.checkFailed');
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const info = await invoke<{ available: boolean; version: string | null; notes: string | null }>('check_app_update');
        return info.available
          ? { available: true, version: info.version ?? undefined, notes: info.notes ?? undefined }
          : { available: false };
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        if (attempt === 0) await new Promise(r => setTimeout(r, 1000));
      }
    }
    return { available: false, error: lastError };
  }

  async installUpdate(onProgress?: (downloaded: number, total: number | null) => void): Promise<void> {
    const unlisten = await listen<{ downloaded: number; total: number | null }>('app-update-progress', (e) => {
      onProgress?.(e.payload.downloaded, e.payload.total);
    });
    try {
      // On Windows the installer ends Prism itself.
      await saveEverything();
      await invoke('install_app_update');
    } finally {
      unlisten();
    }
    // Explicitly relaunch — installing doesn't always restart on macOS
    await saveEverything();
    await relaunch();
  }

  async getAppVersion(): Promise<string> {
    return invoke<string>('get_app_version');
  }

  async getEngineVersion(): Promise<string> {
    return invoke<string>('get_ytdlp_version');
  }

  async updateEngine(): Promise<string> {
    return invoke<string>('update_ytdlp');
  }

  async resetEngine(): Promise<void> {
    await invoke('reset_ytdlp');
  }

  async getEngineInfo(): Promise<EngineInfo> {
    return invoke<EngineInfo>('get_engine_info');
  }

  async checkEngineUpdate(force = false): Promise<EngineInfo> {
    return invoke<EngineInfo>('check_engine_update', { force });
  }

  async probeDirectLink(url: string, referer?: string): Promise<LinkProbe> {
    return invoke<LinkProbe>('probe_direct_link', { url, referer: referer ?? null });
  }

  async previewFilenameTemplate(template: string, vars: TemplateVars): Promise<string> {
    return invoke<string>('preview_filename_template', { template, vars });
  }

  persistence = {
    // Data is preloaded by init() before the UI renders.
    // Writes go to both the in-memory cache and disk.
    _queueCache: [] as DownloadItem[],
    _historyCache: [] as HistoryItem[],
    _settingsCache: null as AppPreferences | null,
    _subscriptionsCache: [] as Subscription[],
    // Shape-checked by stores/stats.ts on the way in, like settings.
    _statsCache: null as unknown,
    _loaded: false,

    async _ensureLoaded() {
      if (this._loaded) return;
      this._loaded = true;
      // The queue, Library, subscriptions and statistics live in the
      // database (src-tauri/src/store.rs); settings stay in settings.json,
      // which Rust reads. If the database can't be read at all, the JSON
      // files it was first copied from are the fallback.
      let snapshot: StoreSnapshot;
      try {
        snapshot = await invoke<StoreSnapshot>('store_load');
        if (snapshot.recoveredFrom) {
          // It used to say "started it fresh" even when the old JSON files
          // were loaded (Windows test run 2026-09-26, G2).
          const kind = snapshot.recoveredWith === 'backup' ? 'recovered' : 'rebuilt';
          reportStoreProblem({ kind, file: 'prism.db', keptAs: snapshot.recoveredFrom });
        }
      } catch {
        reportStoreProblem({ kind: 'reset', file: 'prism.db', keptAs: null });
        snapshot = {
          queue: await readJson<DownloadItem[]>(FILES.queue, []),
          history: await readJson<HistoryItem[]>(FILES.history, []),
          subscriptions: await readJson<Subscription[] | null>(FILES.subscriptions, null),
          stats: await readJson<unknown>(FILES.stats, null),
        };
      }
      this._queueCache = (snapshot.queue as DownloadItem[]).map(i => ({
        ...i,
        status: i.status === 'downloading' ? 'queued' as const : i.status,
        speed: 0,
        eta: 0,
      }));
      this._historyCache = snapshot.history as HistoryItem[];
      historyWriter.seed(this._historyCache);
      this._settingsCache = await readJson<AppPreferences | null>(FILES.settings, null);
      this._subscriptionsCache = (snapshot.subscriptions as Subscription[] | null) ?? [];
      this._statsCache = snapshot.stats ?? null;
    },

    loadQueue(): DownloadItem[] {
      return this._queueCache;
    },

    // Never called on the desktop (AppProvider skips it when `service.queue`
    // is Rust's); kept only to satisfy the interface the web demo shares.
    saveQueue: (items: DownloadItem[]) => {
      this.persistence._queueCache = items;
    },

    loadHistory(): HistoryItem[] {
      return this._historyCache;
    },

    saveHistory: (items: HistoryItem[]) => {
      this.persistence._historyCache = items;
      if (this._initDone) track(historyWriter.save(items));
    },

    loadSettings(): AppPreferences | null {
      return this._settingsCache;
    },

    saveSettings: (prefs: AppPreferences) => {
      this.persistence._settingsCache = prefs;
      if (this._initDone) track(writeJson(FILES.settings, prefs));
    },

    loadSubscriptions(): Subscription[] {
      return this._subscriptionsCache;
    },

    saveSubscriptions: (subs: Subscription[]) => {
      this.persistence._subscriptionsCache = subs;
      if (this._initDone) track(subscriptionsWriter(subs));
    },

    loadStats(): unknown {
      return this._statsCache;
    },

    saveStats: (stats: unknown) => {
      this.persistence._statsCache = stats;
      if (this._initDone) track(statsWriter(stats));
    },
  };
}
