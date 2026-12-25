import React, { useState, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueue, useHistory, useSettings } from '@/stores/AppProvider';
import { useService } from '@/services/ServiceProvider';
import { toast } from 'sonner';
import { UrlInput } from '@/components/dashboard/UrlInput';
import { SetupCard } from '@/components/dashboard/SetupCard';
import { MediaDetailsModal } from '@/components/media-details/MediaDetailsModal';
import { PlaylistModal } from '@/components/media-details/PlaylistModal';
import { TorrentFilesModal } from '@/components/media-details/TorrentFilesModal';
import { qualityFromStored, type BatchChoice, type DefaultQuality, type MediaMetadata, type DownloadItem, type PlaylistInfo, type PlaylistEntry, type InspectResult, type TorrentFileEntry } from '@/types/models';
import { buildTorrentItem } from '@/stores/torrent-item';
import { findDuplicate, findMediaDuplicate } from '@/stores/dedupe';
import { isTorrentUrl, isDirectFileUrl, isFormatlessLookup, torrentDisplayName, siteKey, mixVideoUrl } from '@/services';
import { useClipboardWatcher } from '@/hooks/use-clipboard-watcher';
import { consumeDeepLinks } from '@/lib/deep-link-bus';
import { createLimiter } from '@/lib/limit';
import { referrerFor } from '@/lib/referrers';
import { COOKIES_SETTINGS_PATH, ENGINE_SETTINGS_PATH } from '@/lib/nav-bus';
import { browserSignIn } from '@/lib/browser-sign-in';
import { classifyError, conciseError, errorText, type ErrorText } from '@/services/errors';
import { Loader2, Film, ListMusic } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { applyAddOptions } from '@/stores/build-item';
import { smartChoice } from '@/stores/smart-mode';
import { BATCH_LOOKUPS, qualityToFormat, videoItem, buildDirectItem, watchWithListInfo, describeExternalLink, playlistEntryItem, mayBeVideo } from './add-items';
import { BatchOptions } from './BatchOptions';
import { SmartModeBar } from './SmartMode';
import { t } from '@/i18n';

/** Everything that adds things: the link box, the first-run setup card, the
 * batch progress line, and the dialogs a lookup opens (quality, playlist,
 * torrent files, external links). Shown at the top of Downloads; it was the
 * Dashboard until 2.5.1. */
export function AddPanel() {
  const { items: queueItems, addToQueue } = useQueue();
  const { items: historyItems } = useHistory();
  const { preferences, updatePreference } = useSettings();
  const service = useService();
  const navigate = useNavigate();
  const [parseError, setParseError] = useState<ErrorText | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [parsedMetadata, setParsedMetadata] = useState<MediaMetadata | null>(null);
  const [showMediaModal, setShowMediaModal] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ total: number; done: number } | null>(null);
  // The quality used when Prism doesn't ask: this site's remembered one while
  // its link is open, else Settings → Default quality.
  const [siteQuality, setSiteQuality] = useState<DefaultQuality | null>(null);
  const quality: DefaultQuality = siteQuality ?? preferences.defaultQuality ?? '1080p';
  // How links download while Smart mode is on; null = ask.
  const smart = useMemo(() => smartChoice(preferences), [preferences]);
  // Links Smart mode is looking up. No dialog holds the second of two quick
  // pastes back, and the queue doesn't have the first one yet.
  const smartLookups = useRef(new Set<string>());
  const queueItemsRef = useRef(queueItems);
  queueItemsRef.current = queueItems;
  // Several links that haven't been told how to download yet.
  const [pendingBatch, setPendingBatch] = useState<string[] | null>(null);
  const [batchChoice, setBatchChoice] = useState<BatchChoice>({ audioOnly: false, quality, audioQuality: preferences.audioQuality });

  // Playlist state
  const [parsedPlaylist, setParsedPlaylist] = useState<PlaylistInfo | null>(null);
  const [showPlaylistModal, setShowPlaylistModal] = useState(false);
  // Lists found among several links added in Smart mode: each still asks which
  // of its videos to download, one after another.
  const [waitingLists, setWaitingLists] = useState<PlaylistInfo[]>([]);
  React.useEffect(() => {
    if (parsedPlaylist || waitingLists.length === 0) return;
    setParsedPlaylist(waitingLists[0]);
    setShowPlaylistModal(true);
    setWaitingLists(q => q.slice(1));
  }, [parsedPlaylist, waitingLists]);

  // Torrent file-picker state
  const [showTorrentModal, setShowTorrentModal] = useState(false);
  const [torrentUrl, setTorrentUrl] = useState<string>('');
  const [torrentFiles, setTorrentFiles] = useState<TorrentFileEntry[] | null>(null); // null = loading

  // A watch URL that also names a playlist — ask which the user meant.
  const [listChoice, setListChoice] = useState<{ videoUrl: string; playlistUrl: string } | null>(null);
  // Bumped once something typed in the link box is queued, which clears it.
  const [queuedCount, setQueuedCount] = useState(0);

  // Parse errors get the same treatment as failed downloads: the engine's
  // line, what to do, and the action that can fix it.
  const parseProblem = useMemo(() => {
    if (!parseError) return null;
    const problem = classifyError(parseError.message, parseError.engineCode);
    const signIn = browserSignIn(service, preferences.cookiesFromBrowser, problem, lastParsedUrlRef.current);
    return { message: conciseError(parseError.message), suggestion: signIn?.hint ?? problem.suggestion, action: problem.action, signIn };
  }, [parseError, preferences.cookiesFromBrowser, service]);

  // Ref indirection so the clipboard watcher callback stays stable
  const handleUrlSubmitRef = useRef<(url: string) => void>(() => {});
  // Declared below handleUrlSubmit, which needs it for formatless lookups.
  const downloadAsFileRef = useRef<(url: string) => Promise<void>>(async () => {});
  // The link behind the current parse error, for its Retry action.
  const lastParsedUrlRef = useRef('');
  const handleBatchSubmitRef = useRef<(urls: string[], choice?: BatchChoice) => void>(() => {});
  // Monotonic token so a slow parseTorrent (up to ~45s) can't populate or close a
  // modal the user has since moved on from. Bumped on new parse / close / confirm.
  const torrentParseIdRef = useRef(0);
  // Set when the user cancels a playlist/batch run; the parse loops check it
  // each iteration and stop, keeping whatever was queued so far.
  const abortBulkRef = useRef(false);

  // Links buffered by AppShell so ones arriving on other pages aren't lost.
  // Links from outside Prism — a browser's magnet:/prism:// link, a .torrent
  // the OS opened — wait for an explicit OK (S-6): a web page can fire them
  // with no user intent, and even the lookup reaches the network (a magnet
  // joins the swarm for metadata; a URL runs yt-dlp with the user's browser
  // cookies). In-app links (tray paste, drops) go straight in.
  const [externalLinks, setExternalLinks] = useState<string[]>([]);
  React.useEffect(() => consumeDeepLinks((urls, origin, choice) => {
    if (origin === 'external') {
      setExternalLinks(q => [...q, ...urls.filter(u => !q.includes(u))]);
      return;
    }
    // Several links at once (Add sheet, a drop), or one that came with
    // choices (a file link with its checksum): the batch flow, which parses
    // and queues each with them.
    if (urls.length > 1 || choice) {
      handleBatchSubmitRef.current(urls, choice);
      return;
    }
    handleUrlSubmitRef.current(urls[0]);
  }), []);
  const pendingExternalLink = externalLinks[0] ?? null;
  const settleExternalLink = useCallback((add: boolean) => {
    const url = externalLinks[0];
    setExternalLinks(q => q.slice(1));
    if (add && url) handleUrlSubmitRef.current(url);
  }, [externalLinks]);

  // Offer to fetch video URLs found on the clipboard when the app regains
  // focus — a user-controlled setting, since it means reading the clipboard.
  useClipboardWatcher(useCallback((url: string) => {
    toast(t('add.panel.clipboardLink'), {
      description: url,
      action: { label: t('add.panel.fetch'), onClick: () => handleUrlSubmitRef.current(url) },
      duration: 8000,
    });
  }, []), preferences.clipboardWatchEnabled);

  const handleUrlSubmit = useCallback(async (url: string) => {
    setParseError(null);
    // Skip an exact re-add of something already downloading; warn (but allow) a
    // re-download of something already in history.
    const dup = findDuplicate(url, queueItems, historyItems);
    if (dup === 'queue') { toast.warning(t('add.panel.alreadyQueued')); return; }
    if (dup === 'completed') { toast.info(t('add.panel.downloadedBefore')); }
    // Direct file links (disk images, archives, documents) skip yt-dlp and go
    // straight to the queue.
    if (isDirectFileUrl(url)) {
      const item = applyAddOptions(buildDirectItem(
        url,
        preferences.defaultSaveFolder,
        preferences.bandwidthLimit > 0 ? preferences.bandwidthLimit * 1024 * 1024 : undefined,
      ), smart?.options);
      addToQueue(item);
      setQueuedCount(n => n + 1);
      toast.success(t('add.panel.added', { title: item.metadata.title }));
      return;
    }
    // Torrents skip yt-dlp entirely. Fetch the file list first so the user can
    // pick which files to download, then queue on confirm.
    if (isTorrentUrl(url)) {
      const parseId = ++torrentParseIdRef.current;
      setTorrentUrl(url);
      setTorrentFiles(null); // loading
      // Defer the open past the current Enter/click event — opening a Radix
      // dialog synchronously in the same event lets its dismiss layer catch the
      // trailing interaction and close it instantly.
      setTimeout(() => setShowTorrentModal(true), 0);
      service.parseTorrent(url, preferences.defaultSaveFolder)
        .then(files => { if (torrentParseIdRef.current === parseId) setTorrentFiles(files); })
        .catch((err) => {
          if (torrentParseIdRef.current !== parseId) return; // superseded — ignore
          setShowTorrentModal(false);
          toast.error(typeof err === 'string' ? err : (err?.message || t('add.panel.torrentUnreadable')));
        });
      return;
    }
    // Ambiguous watch-page URL that also names a playlist: ask before parsing.
    // Both answers re-enter this handler with an unambiguous URL (a bare watch
    // URL or a /playlist URL), so neither can re-trigger the prompt.
    const ambiguous = watchWithListInfo(url);
    if (ambiguous) {
      setListChoice(ambiguous);
      return;
    }
    // Pre-select the quality last picked on this site before the details modal opens.
    const host = siteKey(url);
    setSiteQuality((host ? qualityFromStored(preferences.perSitePresets[host]) : undefined) ?? null);
    if (smart) {
      if (smartLookups.current.has(url)) return;
      smartLookups.current.add(url);
    }
    setIsParsing(true);
    try {
      lastParsedUrlRef.current = url;
      // One lookup says whether this is a video or a list (a playlist, a
      // channel, an album…) — no guessing from the URL.
      const target = mixVideoUrl(url) ?? url;
      let found = await service.inspectUrl(target, referrerFor(url));
      if (found.kind === 'playlist') {
        const { entries } = found.playlist;
        if (entries.length > 1) {
          setParsedPlaylist(found.playlist);
          setShowPlaylistModal(true);
          return;
        }
        if (entries.length === 0) {
          setParseError({ message: t('add.panel.emptyList') });
          return;
        }
        // A list of one is that one video.
        found = await service.inspectUrl(entries[0].url);
        if (found.kind !== 'video') {
          setParseError({ message: t('add.panel.linkUnreadable') });
          return;
        }
      }
      const { metadata } = found;
      // A plain file yt-dlp's generic extractor mistook for a video.
      if (isFormatlessLookup(metadata)) {
        await downloadAsFileRef.current(url);
        return;
      }
      // The same video under a URL the check above didn't recognise: now the
      // lookup has named it (extractor + the site's own id), ask again.
      let downloadedBefore = dup === 'completed';
      if (dup === null) {
        const again = findMediaDuplicate(metadata.mediaKey, queueItemsRef.current, historyItems);
        if (again === 'queue') { toast.warning(t('add.panel.alreadyQueued')); return; }
        if (again === 'completed') {
          toast.info(t('add.panel.downloadedBefore'));
          downloadedBefore = true;
        }
      }
      // Smart mode doesn't ask, except about a video already downloaded: that
      // may not be wanted twice.
      if (smart && !downloadedBefore) {
        const item = videoItem(
          metadata,
          smart,
          preferences.defaultSaveFolder,
          preferences.bandwidthLimit > 0 ? preferences.bandwidthLimit * 1024 * 1024 : undefined,
          url,
        );
        addToQueue(item);
        setQueuedCount(n => n + 1);
        toast.success(t('add.panel.addedToQueue', { title: metadata.title }));
        return;
      }
      setParsedMetadata(metadata);
      setShowMediaModal(true);
    } catch (err: unknown) {
      // Tauri commands reject with a structured EngineError; the web demo throws Errors.
      setParseError(errorText(err, t('add.panel.parseFailed')));
    } finally {
      smartLookups.current.delete(url);
      setIsParsing(false);
    }
  }, [service, preferences.defaultSaveFolder, preferences.perSitePresets, preferences.bandwidthLimit, queueItems, historyItems, addToQueue, smart]);
  handleUrlSubmitRef.current = handleUrlSubmit;

  // yt-dlp couldn't read the link, but it may still be a plain file.
  const downloadAsFile = useCallback(async (url: string) => {
    try {
      const probe = await service.probeDirectLink(url, referrerFor(url));
      if (probe.contentType?.toLowerCase().startsWith('text/html')) {
        toast.error(t('add.panel.webPage'));
        return;
      }
      setParseError(null);
      const item = applyAddOptions(buildDirectItem(
        url,
        preferences.defaultSaveFolder,
        preferences.bandwidthLimit > 0 ? preferences.bandwidthLimit * 1024 * 1024 : undefined,
        probe.filename,
      ), smart?.options);
      if (probe.size) item.totalBytes = probe.size;
      addToQueue(item);
      setQueuedCount(n => n + 1);
      toast.success(t('add.panel.added', { title: item.metadata.title }));
    } catch (err) {
      toast.error(errorText(err, t('add.panel.readFailed')).message);
    }
  }, [service, preferences.defaultSaveFolder, preferences.bandwidthLimit, addToQueue, smart]);
  downloadAsFileRef.current = downloadAsFile;

  // `askLists` leaves a list among the links for the list dialog, for when
  // nobody has been asked anything yet (Smart mode).
  const runBatch = useCallback(async (urls: string[], { audioOnly, quality: batchQuality, audioQuality: chosenAudio, options }: BatchChoice, askLists = false) => {
    const audioQuality = audioOnly ? chosenAudio ?? preferences.audioQuality : undefined;
    setParseError(null);
    setBatchProgress({ total: urls.length, done: 0 });
    abortBulkRef.current = false;

    const speedLimitBytes = preferences.bandwidthLimit > 0
      ? preferences.bandwidthLimit * 1024 * 1024
      : 0;

    const added: DownloadItem[] = [];
    let skipped = 0;
    let failed = 0;
    let lists = 0;
    // Look links up four at a time, ahead of the loop below, which still adds
    // them in the order they were given. One at a time, each paying yt-dlp's
    // start-up, a long batch took many minutes.
    const limit = createLimiter(BATCH_LOOKUPS);
    const lookups = new Map<number, Promise<InspectResult>>();
    urls.forEach((url, i) => {
      if (isTorrentUrl(url) || isDirectFileUrl(url) || findDuplicate(url, queueItems, []) === 'queue') return;
      const lookup = limit(() => abortBulkRef.current
        ? Promise.reject(new Error('Stopped'))
        : service.inspectUrl(mixVideoUrl(url) ?? url, referrerFor(url)));
      lookup.catch(() => { /* reported when the loop reaches it */ });
      lookups.set(i, lookup);
    });
    for (let i = 0; i < urls.length; i++) {
      if (abortBulkRef.current) break;
      try {
        // Skip anything already downloading — including earlier entries in this
        // same batch (queueItems state hasn't re-rendered mid-loop).
        if (findDuplicate(urls[i], [...queueItems, ...added], []) === 'queue') {
          skipped++;
          setBatchProgress({ total: urls.length, done: i + 1 });
          continue;
        }
        if (isTorrentUrl(urls[i])) {
          const t = applyAddOptions(buildTorrentItem(urls[i], preferences.defaultSaveFolder), options);
          added.push(t);
          addToQueue(t);
          setBatchProgress({ total: urls.length, done: i + 1 });
          continue;
        }
        if (isDirectFileUrl(urls[i])) {
          const d = applyAddOptions(buildDirectItem(urls[i], preferences.defaultSaveFolder, speedLimitBytes || undefined), options);
          added.push(d);
          addToQueue(d);
          setBatchProgress({ total: urls.length, done: i + 1 });
          continue;
        }
        const found = await (lookups.get(i) ?? service.inspectUrl(mixVideoUrl(urls[i]) ?? urls[i]));
        if (found.kind === 'playlist') {
          if (askLists && found.playlist.entries.length > 1) {
            const list = found.playlist;
            lists++;
            setWaitingLists(q => [...q, list]);
            setBatchProgress({ total: urls.length, done: i + 1 });
            continue;
          }
          // A list in a batch: every entry, as if chosen in the list dialog.
          const listFormat = qualityToFormat(batchQuality);
          for (const entry of found.playlist.entries) {
            if (findDuplicate(entry.url, [...queueItems, ...added], []) === 'queue') {
              skipped++;
              continue;
            }
            const item = applyAddOptions(playlistEntryItem(entry, listFormat, preferences.defaultSaveFolder, speedLimitBytes || undefined, audioOnly, audioQuality), options);
            added.push(item);
            addToQueue(item);
          }
          setBatchProgress({ total: urls.length, done: i + 1 });
          continue;
        }
        const { metadata } = found;
        // A plain file the generic extractor mistook for a video: queue it as
        // a direct download (a web page is a failure, as in downloadAsFile).
        if (isFormatlessLookup(metadata)) {
          const probe = await service.probeDirectLink(urls[i], referrerFor(urls[i]));
          if (probe.contentType?.toLowerCase().startsWith('text/html')) {
            failed++;
          } else {
            const d = applyAddOptions(buildDirectItem(urls[i], preferences.defaultSaveFolder, speedLimitBytes || undefined, probe.filename), options);
            if (probe.size) d.totalBytes = probe.size;
            added.push(d);
            addToQueue(d);
          }
          setBatchProgress({ total: urls.length, done: i + 1 });
          continue;
        }
        // Two URLs for the same video, one of them already queued (or earlier
        // in this batch): the lookup's mediaKey says so where the URLs don't.
        if (findMediaDuplicate(metadata.mediaKey, [...queueItems, ...added], []) === 'queue') {
          skipped++;
          setBatchProgress({ total: urls.length, done: i + 1 });
          continue;
        }
        const item = videoItem(metadata, { audioOnly, quality: batchQuality, audioQuality, options }, preferences.defaultSaveFolder, speedLimitBytes || undefined, urls[i]);
        added.push(item);
        addToQueue(item);
      } catch {
        failed++;
      }
      setBatchProgress({ total: urls.length, done: i + 1 });
    }

    setBatchProgress(null);
    const parts = [t('add.panel.batch.added', { count: added.length })];
    if (skipped > 0) parts.push(t('add.panel.batch.skipped', { count: skipped }));
    if (failed > 0) parts.push(t('add.panel.batch.failed', { count: failed }));
    if (abortBulkRef.current) parts.push(t('add.panel.batch.stopped'));
    // Only lists: their dialog says it all.
    if (lists > 0 && lists === urls.length) return;
    (failed > 0 ? toast.warning : toast.info)(parts.join(t('common.separator')));
  }, [addToQueue, service, preferences.bandwidthLimit, preferences.defaultSaveFolder, preferences.audioQuality, queueItems]);

  // Every way of adding several links comes through here. Nothing starts
  // until the list has been told how to download, unless there's nothing to
  // choose (only torrents and file links).
  const defaultQuality = preferences.defaultQuality ?? '1080p';
  const handleBatchSubmit = useCallback((urls: string[], choice?: BatchChoice) => {
    if (choice || smart || !urls.some(mayBeVideo)) {
      void runBatch(urls, choice ?? smart ?? { audioOnly: false, quality: defaultQuality }, !choice && !!smart);
      return;
    }
    // Deferred past the current click or Enter, which a Radix dialog opened
    // in the same event can take as a click outside and close itself.
    setTimeout(() => {
      setPendingBatch(prev => [...new Set([...(prev ?? []), ...urls])]);
    }, 0);
  }, [runBatch, defaultQuality, smart]);
  // The next list starts from the defaults, not from the last one's choice.
  React.useEffect(() => {
    if (!pendingBatch) setBatchChoice({ audioOnly: false, quality: defaultQuality, audioQuality: preferences.audioQuality });
  }, [pendingBatch, defaultQuality, preferences.audioQuality]);

  const handleAddToQueue = useCallback((item: DownloadItem) => {
    // The page the link came from, if the extension said (lib/referrers.ts).
    const referer = item.settings.referer ?? referrerFor(lastParsedUrlRef.current) ?? referrerFor(item.metadata.source.url);
    if (referer) item = { ...item, settings: { ...item.settings, referer } };
    addToQueue(item);
    setParsedMetadata(null);
    setQueuedCount(n => n + 1);
    toast.success(t('add.panel.addedToQueue', { title: item.metadata.title }), {
      action: { label: t('add.panel.viewQueue'), onClick: () => navigate('/queue') },
    });
    // Remember the quality picked on this site for next time. Key through
    // siteKey so the read path (raw input URL) and write path (yt-dlp's
    // webpage_url_domain) agree on the same normalized host.
    const host = siteKey(item.metadata.source.domain);
    const picked = qualityFromStored(item.settings.format?.resolution);
    if (host && picked && !item.settings.audioOnly && item.kind !== 'torrent') {
      updatePreference('perSitePresets', { ...preferences.perSitePresets, [host]: picked });
    }
  }, [addToQueue, updatePreference, preferences.perSitePresets, navigate]);

  const handleTorrentConfirm = useCallback((indices: number[]) => {
    // All files selected → leave selectedFiles undefined (download everything).
    const allSelected = torrentFiles ? indices.length === torrentFiles.length : true;
    const item = buildTorrentItem(torrentUrl, preferences.defaultSaveFolder, allSelected ? undefined : indices);
    addToQueue(item);
    toast.success(t('add.panel.addedTorrent', { title: item.metadata.title }));
    torrentParseIdRef.current++; // invalidate any in-flight parse
    setShowTorrentModal(false);
    setTorrentFiles(null);
    setTorrentUrl('');
    setQueuedCount(n => n + 1);
  }, [torrentUrl, torrentFiles, preferences.defaultSaveFolder, addToQueue]);

  // Queue playlist entries instantly from the flat-parse data (title, duration,
  // thumbnail are already known). No per-video yt-dlp round-trips — the selected
  // preset becomes a synthesized format filter, and each item resolves the rest
  // when its download starts. A 100-video playlist queues in one click.
  const handlePlaylistQueue = useCallback((entries: PlaylistEntry[], choice: BatchChoice) => {
    const speedLimitBytes = preferences.bandwidthLimit > 0
      ? preferences.bandwidthLimit * 1024 * 1024
      : 0;
    const format = qualityToFormat(choice.quality);

    for (const entry of entries) {
      addToQueue(applyAddOptions(playlistEntryItem(entry, format, preferences.defaultSaveFolder, speedLimitBytes || undefined, choice.audioOnly, choice.audioQuality ?? preferences.audioQuality), choice.options));
    }

    setShowPlaylistModal(false);
    setQueuedCount(n => n + 1);
    setParsedPlaylist(null);
    toast.success(t('add.panel.playlistAdded', { count: entries.length }));
    navigate('/queue');
  }, [addToQueue, preferences.bandwidthLimit, preferences.defaultSaveFolder, preferences.audioQuality, navigate]);

  handleBatchSubmitRef.current = handleBatchSubmit;

  return (
    <div className="mb-4">

      {/* URL Input */}
      <UrlInput
        onSubmit={handleUrlSubmit}
        onBatchSubmit={handleBatchSubmit}
        isLoading={isParsing}
        error={parseProblem?.message ?? null}
        errorHint={parseProblem?.suggestion}
        errorActions={parseProblem?.action === 'cookies'
          ? [
              ...(parseProblem.signIn ? [{ label: parseProblem.signIn.label, onClick: parseProblem.signIn.open }] : []),
              { label: t('add.panel.setBrowserCookies'), onClick: () => navigate(COOKIES_SETTINGS_PATH) },
            ]
          : parseProblem?.action === 'engine'
            ? [{ label: t('add.panel.updateEngine'), onClick: () => navigate(ENGINE_SETTINGS_PATH) }]
            : parseError?.engineCode === 'unsupported' && lastParsedUrlRef.current
              ? [{ label: t('add.panel.downloadAsAFile'), onClick: () => void downloadAsFile(lastParsedUrlRef.current) }]
              : parseProblem?.action === 'retry' && lastParsedUrlRef.current
                ? [{ label: t('add.panel.retry'), onClick: () => handleUrlSubmit(lastParsedUrlRef.current) }]
                : undefined}
        onErrorClear={() => setParseError(null)}
        clearSignal={queuedCount}
        hint={smart ? t('add.smart.on') : undefined}
        aside={<SmartModeBar />}
      />

      {/* First-run setup: destination, ffmpeg, cookies. Dismissible. */}
      <SetupCard />

      {/* Batch progress indicator */}
      {batchProgress && (
        <div className="mt-3 flex items-center gap-3 px-4 py-2.5 rounded-xl bg-primary/8 border border-primary/20 animate-fade-in">
          <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-foreground">
              {t('add.panel.batchProgress', { done: batchProgress.done, total: batchProgress.total })}
            </p>
            <div className="mt-1.5 w-full h-1 rounded-full bg-secondary overflow-hidden">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                style={{ width: `${(batchProgress.done / batchProgress.total) * 100}%` }}
              />
            </div>
          </div>
          <button
            onClick={() => { abortBulkRef.current = true; }}
            className="shrink-0 px-2.5 py-1 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors active:scale-[0.97]"
          >
            {t('add.panel.stop')}
          </button>
        </div>
      )}

      {/* Media Details Modal */}
      <MediaDetailsModal
        open={showMediaModal}
        onClose={() => setShowMediaModal(false)}
        metadata={parsedMetadata}
        onAddToQueue={handleAddToQueue}
        preferredResolution={quality === 'best' ? 'Best' : quality}
      />

      {/* Playlist Modal */}
      <PlaylistModal
        open={showPlaylistModal}
        onClose={() => { setShowPlaylistModal(false); setParsedPlaylist(null); }}
        playlist={parsedPlaylist}
        onQueueSelected={handlePlaylistQueue}
        defaultChoice={smart ?? { audioOnly: false, quality, audioQuality: preferences.audioQuality }}
      />

      {/* Several links from the link box, a drop or the tray: how to get them. */}
      <Dialog open={!!pendingBatch} onOpenChange={(open) => { if (!open) setPendingBatch(null); }}>
        <DialogContent className="glass-strong max-w-sm border-border/40 bg-card/95">
          <DialogHeader>
            <DialogTitle className="text-base">
              {t('add.panel.addLinks', { count: pendingBatch?.length ?? 0 })}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t('add.panel.batchHint')}
            </DialogDescription>
          </DialogHeader>
          <BatchOptions value={batchChoice} onChange={setBatchChoice} />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingBatch(null)}
              className="px-4 py-2 rounded-lg bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.97]"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => {
                if (pendingBatch) void runBatch(pendingBatch, batchChoice);
                setPendingBatch(null);
              }}
              className="px-4 py-2 rounded-lg bg-primary text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors active:scale-[0.97]"
            >
              {t('add.sheet.addMany', { count: pendingBatch?.length ?? 0 })}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Video-or-playlist choice for ambiguous watch?v=…&list=… links */}
      <Dialog open={!!listChoice} onOpenChange={(open) => { if (!open) setListChoice(null); }}>
        <DialogContent className="glass-strong max-w-sm border-border/40 bg-card/95">
          <DialogHeader>
            <DialogTitle className="text-base">{t('add.panel.inPlaylist')}</DialogTitle>
            <DialogDescription className="text-xs">
              {t('add.panel.inPlaylistHint')}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2 pt-1">
            <button
              onClick={() => {
                const target = listChoice!.videoUrl;
                setListChoice(null);
                handleUrlSubmitRef.current(target);
              }}
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-primary text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors active:scale-[0.98]"
            >
              <Film className="w-3.5 h-3.5" /> {t('add.panel.justThis')}
            </button>
            <button
              onClick={() => {
                const target = listChoice!.playlistUrl;
                setListChoice(null);
                handleUrlSubmitRef.current(target);
              }}
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.98]"
            >
              <ListMusic className="w-3.5 h-3.5" /> {t('add.panel.wholePlaylist')}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirmation for links opened from outside Prism (S-6). "Ignore" is
          first so it takes initial focus — Enter never adds by accident. */}
      <Dialog open={!!pendingExternalLink} onOpenChange={(open) => { if (!open) settleExternalLink(false); }}>
        <DialogContent className="glass-strong max-w-md border-border/40 bg-card/95">
          <DialogHeader>
            <DialogTitle className="text-base">
              {pendingExternalLink && isTorrentUrl(pendingExternalLink) ? t('add.panel.externalTorrent') : t('add.panel.externalLink')}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t('add.panel.externalHint')}
            </DialogDescription>
          </DialogHeader>
          {pendingExternalLink && (
            <div className="space-y-1.5 min-w-0">
              <p className="text-xs font-medium text-foreground truncate">{describeExternalLink(pendingExternalLink)}</p>
              <p className="max-h-24 overflow-auto rounded-md bg-secondary/60 px-2.5 py-2 font-mono text-xs text-muted-foreground break-all">
                {pendingExternalLink}
              </p>
              {referrerFor(pendingExternalLink) && (
                // Sent as the Referer with this download: the page said it came
                // from here, so show it (REVIEW 2026-09-28).
                <p className="text-xs text-muted-foreground truncate">
                  {t('add.panel.fromPage', { page: referrerFor(pendingExternalLink) })}
                </p>
              )}
              {externalLinks.length > 1 && (
                <p className="text-xs text-muted-foreground">{t('add.panel.moreWaiting', { count: externalLinks.length - 1 })}</p>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={() => settleExternalLink(false)}
              className="px-3 py-1.5 rounded-lg bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors active:scale-[0.97]"
            >
              {t('add.panel.ignore')}
            </button>
            <button
              onClick={() => settleExternalLink(true)}
              className="px-3 py-1.5 rounded-lg bg-primary text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors active:scale-[0.97]"
            >
              {t('add.sheet.add')}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Torrent file picker */}
      <TorrentFilesModal
        open={showTorrentModal}
        onClose={() => { torrentParseIdRef.current++; setShowTorrentModal(false); setTorrentFiles(null); setTorrentUrl(''); }}
        title={torrentDisplayName(torrentUrl)}
        files={torrentFiles}
        onConfirm={handleTorrentConfirm}
        destination={preferences.defaultSaveFolder}
      />
    </div>
  );
}
