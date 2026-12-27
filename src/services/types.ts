import type { CookieBrowser, MediaMetadata, DownloadItem, HistoryItem, LocatedFiles, AppPreferences, DiagnosticsEntry, PlaylistInfo, InspectResult, Subscription, TorrentFileInfo, TorrentFileEntry, TorrentPeer, TorrentDetails, SessionStats, WhenDoneAction, GlobalShortcuts, ShortcutAction, ConvertPreset } from '@/types/models';

export type { ConvertPreset };
import type { EngineError } from '@/services/errors';
import type { SpeedSample } from '@/stores/speed-history';

export interface SourceInfo {
  /** 0 when the file doesn't say. */
  durationSecs: number;
  /** The picture's shorter side. */
  shortSide: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
}

/** What the user chose to make a torrent of. */
export interface TorrentSource {
  name: string;
  folder: boolean;
  files: number;
  size: number;
  /** Hidden files and links, left out. */
  skipped: number;
}

export interface MadeTorrent {
  name: string;
  /** Absent for a private torrent, which a magnet can't lead to. */
  magnet?: string;
}

export type SignInState = 'signed_in' | 'signed_out' | 'blocked' | 'no_cookies' | 'locked' | 'in_use';

export type ProgressCallback = (data: {
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
  speed: number;
  eta: number;
  // HTTP-only: 'processing' while ffmpeg merges/extracts/embeds. The key is
  // always sent (possibly undefined) so a stale stage clears on the next tick.
  stage?: 'processing';
  // Torrent-only swarm stats; undefined for HTTP downloads.
  uploadSpeed?: number;
  peers?: number;
  peersSeen?: number;
  peersConnecting?: number;
  ratio?: number;
  files?: TorrentFileInfo[];
  uploadedBytes?: number;
  peerlessSecs?: number;
  pieces?: number[];
  // Torrent-only: download finished, now seeding. Drives downloading→seeding.
  seeding?: boolean;
}) => void;

export type CompletionCallback = (
  success: boolean,
  /** A structured EngineError from Rust; the web demo passes plain text. */
  error?: EngineError | string,
  filePath?: string,
  fileSize?: number,
  actualHeight?: number,
  /** Torrents: the folder the files were written to (a multi-file torrent
   * gets its own `<destination>/<name>` folder). */
  outputFolder?: string,
) => void;

/** Where a link came from. `external`: the OS handed it to Prism (a browser's
 * magnet:/prism:// link, a .torrent opened from Finder/Explorer) — nothing
 * proves the user meant it, so the UI confirms before any network action.
 * `app`: the user put it there inside Prism (tray Paste & Download, a drop). */
export type LinkOrigin = 'external' | 'app';

/** Mirrors `EngineInfo` in src-tauri/src/engine.rs. */
export interface EngineInfo {
  active: 'managed' | 'bundled';
  /** Null for a self-updated engine from before 2.0 (version never recorded). */
  activeVersion: string | null;
  bundledVersion: string;
  managedVersion: string | null;
  latest: string | null;
  checkedAt: string | null;
  updateAvailable: boolean;
}

/** Mirrors `TemplateVars` in src-tauri/src/template.rs. */
export interface TemplateVars {
  title?: string;
  uploader?: string;
  site?: string;
  id?: string;
  /** `YYYYMMDD` or RFC 3339. */
  date?: string;
  resolution?: string;
  /** The server's file name (direct links), extension included. */
  filename?: string;
  category?: string;
}

/** Mirrors `LinkProbe` in src-tauri/src/http_engine.rs. */
export interface LinkProbe {
  finalUrl: string;
  filename: string;
  size: number | null;
  acceptRanges: boolean;
  contentType: string | null;
}

/** Mirrors `DiskSpace` in src-tauri/src/lib.rs. */
export interface DiskSpace {
  /** The same for every folder on one disk; means nothing else. */
  disk: string;
  freeBytes: number;
}

export interface StorageSummary {
  folder: string;
  files: number;
  bytes: number;
  freeBytes: number;
  /** The walk stopped early — treat `files`/`bytes` as a floor. */
  partial: boolean;
}

/** A download already holding the same content. Mirrors `IndexEntry` in
 * src-tauri/src/content_index.rs. */
export interface ContentMatch {
  path: string;
  title: string;
  recordedAt: string;
}

export interface UpdateCheckResult {
  available: boolean;
  version?: string;
  notes?: string;
  error?: string;
}

export interface IPrismService {
  // Initialize the service (preload persistence data from disk)
  init?(): Promise<void>;
  /** True for the browser demo (simulated downloads, localStorage). The
   * shell shows a badge so a mock can never pass for the real app. */
  readonly isDemo?: boolean;

  // URL parsing & metadata
  parseUrl(url: string): Promise<MediaMetadata>;
  /** One lookup that says whether a link is a video (with its formats) or a
   * list (flat entries) — for anything a person adds. */
  inspectUrl(url: string, referer?: string): Promise<InspectResult>;
  /** For each path, whether it is a recorded download no longer on disk. */
  missingFiles(paths: string[]): Promise<boolean[]>;
  /** Flat-parse a playlist/channel feed. `limit` caps to the newest N entries
   * (used by subscription polling; omit for full imports). */
  parsePlaylist(url: string, limit?: number): Promise<PlaylistInfo>;
  /** List a torrent's files without downloading (for the file picker). `dest`
   * is the intended destination directory. */
  parseTorrent(magnet: string, dest: string): Promise<TorrentFileEntry[]>;

  /** The queue: Rust's on the desktop (src-tauri/src/queue.rs), and in the
   * browser demo its stand-in, services/mock-queue.ts. */
  readonly queue: RemoteQueue;
  /** Library entries Rust removed (a torrent deleted with its files). */
  onLibraryRemoved?(handler: (ids: string[]) => void): () => void;

  /** "Update tracker": fresh announce to trackers/DHT/LSD; keeps progress. */
  reannounceTorrent(id: string): Promise<void>;
  /** "Force re-check": hash every piece on disk again. */
  recheckTorrent(id: string): Promise<void>;
  /** Peers of a live torrent (Peers tab; poll while visible). */
  getTorrentPeers(id: string): Promise<TorrentPeer[]>;
  /** Static facts about an active torrent (detail panel). */
  getTorrentDetails(id: string): Promise<TorrentDetails>;
  /** Session-wide engine stats stream (transfers footer). Returns unsubscribe. */
  onSessionStats(handler: (stats: SessionStats) => void): () => void;

  // File system operations
  openFile(filePath: string): Promise<void>;
  showInFolder(filePath: string): Promise<void>;
  /** Open an http(s) link in the user's browser — `target="_blank"` is inert
   *  inside the webview, so every outbound link goes through this. */
  openExternal(url: string): Promise<void>;
  /** Open an http(s) link in one particular browser: the one whose cookies
   *  Prism uses, so signing in there is what the next try sees. Rejects when
   *  that browser isn't installed. */
  openInBrowser(browser: CookieBrowser, url: string): Promise<void>;
  /** Whether that browser's cookies are signed in to YouTube. Rejects when
   *  there was no answer (offline, engine missing), which isn't a "no". */
  checkSignIn(browser: CookieBrowser): Promise<SignInState>;
  /** Ask where a missing Library file went, or which folder a torrent's
   *  `files` are in now. Null when cancelled; rejects when it isn't there. May
   *  find only some of several. */
  locateDownload(missing: string, files: LocatedFiles['files']): Promise<LocatedFiles | null>;
  /** The last week's download speed in 15-minute buckets, oldest first. */
  speedHistory(): Promise<SpeedSample[]>;
  clearSpeedHistory(): Promise<void>;
  /** Show a dialog for files to convert. Rust remembers what was chosen;
   *  empty when cancelled. */
  pickConvertFiles(): Promise<{ path: string; title: string }[]>;
  /** What a file holds. Null when it can't be read; rejects when it can't be
   *  converted at all (gone, not Prism's, no ffmpeg). */
  convertSourceInfo(path: string): Promise<SourceInfo | null>;
  /** macOS's Full Disk Access list. Rejects where it can't be opened. */
  openFullDiskAccess(): Promise<void>;
  /** Native folder picker; `purpose` sets its title (default: the download folder). */
  pickDirectory(purpose?: 'download' | 'move' | 'category' | 'watch'): Promise<string | null>;
  getDefaultDownloadPath(): Promise<string>;
  /** What a folder is holding and what its disk has left. The walk is capped,
   * so `partial` means the totals are a floor rather than a final answer. */
  storageSummary(folder: string): Promise<StorageSummary>;
  /** What's left on a folder's disk, without looking into the folder: macOS
   * asks before an app reads what's in Downloads. Null when it can't be told. */
  freeSpace(folder: string): Promise<number | null>;
  /** The window's own colour, seen at its edges while it's resized: a CSS `rgb()`. */
  setWindowColour(rgb: string): Promise<void>;
  /** Which disk each folder is on and what it has left, in the order asked.
   * Null (or missing) where that can't be told. */
  diskSpace(folders: string[]): Promise<(DiskSpace | null)[]>;
  /** Move finished downloads to the OS Trash — recoverable there, unlike a
   * delete. Returns how many items were moved. */
  moveToTrash(paths: string[]): Promise<number>;

  /** Read an RSS/Atom feed, taking each entry's enclosure where it has one.
   * Returns the same shape as `parsePlaylist` so subscription checking doesn't
   * have to care which fetcher ran. */
  fetchRss(url: string, limit?: number): Promise<PlaylistInfo>;
  /** Which titles a subscription's pattern matches, in order, ignoring case.
   * Rejects with a readable reason when the pattern is broken. */
  matchTitles(pattern: string, titles: string[]): Promise<boolean[]>;

  /** Register the user's global hotkeys, replacing whatever was registered
   * before. Rejects with the first accelerator the OS wouldn't give us —
   * usually because another application already holds it. */
  setShortcuts(shortcuts: GlobalShortcuts): Promise<void>;
  /** A registered global hotkey fired. Returns an unsubscribe function. */
  onShortcut(handler: (action: ShortcutAction) => void): () => void;

  /** Dock (macOS) and taskbar (Windows) progress, 0–100. `null` hides the bar.
   * What the number *is* comes from src/stores/progress.ts. */
  setProgress(percent: number | null, paused: boolean): Promise<void>;

  /** Record a finished file in the content index, and say whether the same
   * content was already there under a different name or from a different URL.
   * Only answerable once the file exists, so this runs after a download rather
   * than before one. */
  indexDownload(path: string, title: string): Promise<ContentMatch | null>;

  /** Someone chose something from the application menu. The payload is either
   * `add` or `nav:<path>` — the menu names an intent, and the shell decides
   * what that means, so navigation keeps going through one place. Returns an
   * unsubscribe function. */
  onMenuAction(handler: (action: string) => void): () => void;



  // Clipboard
  copyToClipboard(text: string): Promise<void>;
  readClipboard(): Promise<string>;

  /** OS-level notification — reaches the user when the window is hidden or in
   * the tray, where in-app toasts are invisible. Best-effort (no-op if the OS
   * denies permission). */
  notify(title: string, body: string): Promise<void>;
  /** Sleep, shut down, or quit once the queue has finished. Deciding *when* is
   * src/stores/completion.ts; this only carries it out. */
  whenDone(action: WhenDoneAction): Promise<void>;

  // Deep links (prism://add?url=..., magnet:, .torrent files, tray paste) —
  // handler receives the extracted URL and where it came from.
  // Returns an unsubscribe function.
  onDeepLink(handler: (url: string, origin: LinkOrigin) => void): () => void;
  /** A dropped `.torrent` (bytes only — drops carry no path). Returns a magnet
   * for it; the engine adds it from the stored bytes. */
  importTorrentFile(name: string, bytes: Uint8Array): Promise<string>;
  /** Native "Open .torrent" picker; null when cancelled or unavailable. */
  pickTorrentFile(): Promise<string | null>;
  /** Show a dialog for a file or folder to make a torrent of. Rust keeps what
   *  was chosen, for the calls below; null when cancelled. */
  pickTorrentSource(folder: boolean): Promise<TorrentSource | null>;
  /** Read it and make the torrent. Null when cancelled. */
  makeTorrent(trackers: string, isPrivate: boolean): Promise<MadeTorrent | null>;
  cancelMakeTorrent(): Promise<void>;
  onTorrentMaking(handler: (done: number, total: number) => void): () => void;
  /** Save the torrent just made where the user picks; false if cancelled. */
  saveMadeTorrent(): Promise<boolean>;
  /** Get the torrent just made ready to be queued: its magnet, and the folder
   *  its files are in. */
  shareMadeTorrent(): Promise<{ magnet: string; folder: string }>;

  // System
  exportLogs(logs: DiagnosticsEntry[]): Promise<void>;
  /** Save a backup file where the user picks; false if they cancelled. */
  saveBackup(json: string, suggestedName: string): Promise<boolean>;
  /** Pick another client's folder and read its torrents; null if cancelled. */
  importTorrentClient(client: 'qbittorrent' | 'transmission'): Promise<{ torrents: { magnet: string; savePath: string | null }[]; skipped: number } | null>;
  /** Read a backup file the user picks; null if they cancelled. */
  openBackup(): Promise<string | null>;
  /** Whether ffmpeg is installed — merges, embedding, and SponsorBlock need it. */
  ffmpegAvailable(): Promise<boolean>;
  checkForUpdates(): Promise<UpdateCheckResult>;
  installUpdate(onProgress?: (downloaded: number, total: number | null) => void): Promise<void>;
  getAppVersion(): Promise<string>;

  // yt-dlp engine management — the engine can be updated independently of the app
  getEngineVersion(): Promise<string>;
  updateEngine(): Promise<string>;
  resetEngine(): Promise<void>;
  /** Which engine runs and whether a newer yt-dlp exists (no network). */
  getEngineInfo(): Promise<EngineInfo>;
  /** Ask GitHub for the newest yt-dlp; reuses a lookup under a day old unless `force`. */
  checkEngineUpdate(force?: boolean): Promise<EngineInfo>;
  /** What an http(s) link points at — a file (name, size) or a web page. */
  probeDirectLink(url: string, referer?: string): Promise<LinkProbe>;
  /** The relative path a file name template produces for `vars`; rejects with
   * the template's mistake (unknown placeholder, unclosed brace). */
  previewFilenameTemplate(template: string, vars: TemplateVars): Promise<string>;

  // Persistence
  persistence: {
    loadQueue(): DownloadItem[];
    saveQueue(items: DownloadItem[]): void;
    loadHistory(): HistoryItem[];
    saveHistory(items: HistoryItem[]): void;
    loadSettings(): AppPreferences | null;
    saveSettings(prefs: AppPreferences): void;
    loadSubscriptions(): Subscription[];
    saveSubscriptions(subs: Subscription[]): void;
    /** Download counters. Their own record rather than a view of history,
     * which is capped and forgets. */
    loadStats(): unknown;
    saveStats(stats: unknown): void;
  };
}

/** The page's handle on Rust's queue: its actions, and its events. */
export interface RemoteQueue {
  /** The queue, and the number of the last patch it reflects. */
  snapshot(): Promise<{ items: DownloadItem[]; seq: number }>;
  add(item: DownloadItem): Promise<void>;
  remove(id: string): Promise<void>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
  retry(id: string): Promise<void>;
  pauseAll(): Promise<void>;
  resumeAll(): Promise<void>;
  clearCompleted(): Promise<void>;
  reorder(from: number, to: number): Promise<void>;
  /** Change some of an item's settings while it is still `onlyIf` (a start that
   * happened meanwhile keeps what it started with). */
  setSettings(id: string, changes: import('@/stores/remote-queue').SettingsChange, onlyIf?: DownloadItem['status']): Promise<boolean>;
  updateTorrentFiles(id: string, files: number[]): Promise<void>;
  removeWithData(id: string): Promise<void>;
  restartTorrentEngine(): Promise<number>;
  cancelWhenDone(): Promise<void>;
  /** Listen to the queue; returns the function that stops listening. */
  subscribe(handlers: {
    changed: (patch: import('@/stores/remote-queue').QueuePatch) => void;
    archived: (entries: import('@/stores/remote-queue').ArchivedEntry[]) => void;
    notice: (notice: import('@/stores/remote-queue').QueueNotice) => void;
    whenDone: (countdown: { action: import('@/types/models').WhenDoneAction; seconds: number }) => void;
    /** More work arrived while the countdown ran, so Rust called it off. */
    whenDoneCalledOff?: () => void;
  }): () => void;
}
