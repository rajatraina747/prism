use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};

use serde::Serialize;
use tauri::AppHandle;
use tokio::sync::Mutex;

use crate::errors::{classify_output, ErrorCode, PrismError};
use crate::spawn::{Child, Event};

/// Prefix of the progress lines yt-dlp prints for Prism (`PROGRESS_TEMPLATE`).
const PROGRESS_MARKER: &str = "PRISM:P=";
/// yt-dlp's own numbers, not its display strings: those were rounded
/// ("~ 120.50MiB") and turned back into bytes by Prism, losing precision and
/// any unit the pattern didn't know (REVIEW 2026-09-26). Missing fields print
/// `NA`. Fields: downloaded, total, estimated total, speed (B/s), ETA (s),
/// percent.
const PROGRESS_TEMPLATE: &str = "PRISM:P=%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress._percent)s";

/// yt-dlp download processes allowed at once (S-8). The UI caps concurrency
/// at 10; this is the backstop against a flood of `start_download` calls, so
/// it refuses rather than queues — a waiting run couldn't be cancelled.
const MAX_CONCURRENT_DOWNLOADS: usize = 16;
static DOWNLOAD_SLOTS: LazyLock<Arc<tokio::sync::Semaphore>> =
    LazyLock::new(|| Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT_DOWNLOADS)));

/// Longest stderr line kept as a failure message.
const MAX_ERROR_LINE: usize = 2000;
/// stderr kept for a failure's detail (the cause is at the end).
const MAX_STDERR_TAIL: usize = 16 * 1024;

fn clip_line(s: &str) -> String {
    match s.char_indices().nth(MAX_ERROR_LINE) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.to_string(),
    }
}

fn emit_start_failure(app: &AppHandle, id: String, error: PrismError) {
    crate::finished::emit(
        app,
        DownloadComplete {
            id,
            success: false,
            error: Some(error),
            file_path: None,
            file_size: None,
            actual_height: None,
            output_folder: None,
        },
    );
}

#[derive(Clone, Serialize)]
pub struct DownloadProgress {
    pub id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub progress: f64,
    pub speed: f64,
    pub eta: f64,
    /// Set to "processing" once yt-dlp hands off to ffmpeg (merge/extract/
    /// embed); absent while bytes are still coming down.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<&'static str>,
}

#[derive(Clone, Serialize)]
pub struct DownloadComplete {
    pub id: String,
    pub success: bool,
    pub error: Option<PrismError>,
    pub file_path: Option<String>,
    pub file_size: Option<u64>,
    /// Video height actually delivered (yt-dlp's after_move print), so the UI
    /// can flag silent quality degradation against the requested format.
    /// None for audio-only, torrents, and failures.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual_height: Option<u32>,
    /// Torrents: the folder the files were written to. A multi-file torrent
    /// gets its own `<destination>/<name>` folder, so the Library needs this
    /// (not the destination) to locate each file. None for yt-dlp downloads.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_folder: Option<String>,
}

struct ActiveDownload {
    child: Child,
    /// Cleared when the run is cancelled or superseded. Its reader task checks
    /// this before touching shared state or emitting: a process that outlived
    /// its kill must not keep streaming progress under the item's id.
    alive: Arc<AtomicBool>,
    /// The claimed `-o` template and when this run began: what a Cancel
    /// deletes is the files named after the template written since then.
    template: String,
    started: std::time::SystemTime,
}

impl ActiveDownload {
    /// Kill the whole run, forked worker included — see `crate::spawn` for
    /// why the direct child isn't enough.
    fn kill(self) {
        self.child.kill();
    }

    /// Kill it *and* disown the run, so its reader task goes quiet instead of
    /// competing with whoever owns the id now.
    fn stop(self) {
        self.alive.store(false, Ordering::SeqCst);
        self.kill();
    }
}

/// Per-download choices beyond the format: the dub and where subtitles go.
/// Already validated by `start_download`.
#[derive(Debug, Default, Clone)]
pub struct Extras {
    pub audio_language: Option<String>,
    pub embed_subtitles: bool,
    /// yt-dlp's download archive to consult and record in (subscriptions).
    pub archive: Option<std::path::PathBuf>,
    /// Sent as the Referer (validated by `http_engine::valid_referer`).
    pub referer: Option<String>,
    /// The download folder the template's subfolders hang from: "Move
    /// completed" keeps them and tidies up behind the file.
    pub move_root: Option<std::path::PathBuf>,
    /// Audio-only: the item's own choice; None = the setting.
    pub audio_quality: Option<crate::audio::AudioQuality>,
}

pub struct DownloadManager {
    downloads: Arc<Mutex<HashMap<String, ActiveDownload>>>,
    /// Output templates claimed by in-flight downloads (id → template).
    /// Consulted by the dedupe so two concurrent downloads of the same title
    /// never share intermediate files. Entries are removed when the download
    /// ends, so a paused/failed item keeps its template on retry (resuming
    /// its own `.part` files).
    reserved: Arc<Mutex<HashMap<String, String>>>,
}

impl DownloadManager {
    pub fn new() -> Self {
        Self {
            downloads: Arc::new(Mutex::new(HashMap::new())),
            reserved: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn start_download(
        &self,
        app: AppHandle,
        id: String,
        url: String,
        output_path: String,
        format_id: Option<String>,
        audio_only: bool,
        download_subtitles: bool,
        subtitle_language: Option<String>,
        speed_limit: Option<u64>,
        // Already validated into `*start-end` by `clip::section_arg`.
        clip_section: Option<String>,
        split_chapters: bool,
        // Whether the browser's cookies may go with this run at all; the
        // setting still has to be on too.
        use_cookies: bool,
        extras: Extras,
    ) {
        // Taken before the first await, so a stop that arrives meanwhile is seen.
        let ticket = crate::jobs::begin(&id);
        let downloads = self.downloads.clone();
        let reserved = self.reserved.clone();

        // One live download per item. A run for this id may still be going —
        // a kill that didn't take, or a double start from the frontend — and
        // two processes streaming progress under one id make the UI flicker
        // between them while two copies of the file download in parallel.
        // Superseding also frees the old template claim, so the replacement
        // resumes the same `.part` instead of dedupe-ing to a fresh copy.
        // (Bound the guard to this statement — killing a tree blocks.)
        let superseded = downloads.lock().await.remove(&id);
        if let Some(prev) = superseded {
            prev.stop();
            reserved.lock().await.remove(&id);
        }

        // Auto-number the template against disk AND other active downloads,
        // atomically with claiming it — concurrent adds of the same title
        // must land on distinct templates.
        let output_path = {
            let mut guard = reserved.lock().await;
            let taken: Vec<String> = guard.values().cloned().collect();
            let path = crate::dedupe_output_path(&output_path, &taken);
            guard.insert(id.clone(), path.clone());
            path
        };
        // Rust's record of what this item's runs write, which a later Cancel
        // of the paused item deletes by (queue::CLAIM).
        crate::queue::record_claim(&app, &id, &output_path);

        tauri::async_runtime::spawn(async move {
            // URL is appended last (after a `--` terminator) so it can't be
            // parsed as a yt-dlp option — see the note in lib::parse_url.
            let mut args = vec![
                "-o".into(),
                output_path.clone(),
                "--newline".into(),
                "--progress".into(),
                "--progress-template".into(),
                PROGRESS_TEMPLATE.into(),
            ];

            if audio_only {
                // Audio-only: the item's audio quality (else the setting), from
                // the chosen dub when there is one. See `crate::audio`.
                if let Some(lang) = &extras.audio_language {
                    args.push("-f".into());
                    args.push(crate::formats::with_audio_language("bestaudio", lang));
                }
                let quality = extras.audio_quality.unwrap_or_else(|| crate::audio_quality(&app));
                args.extend(quality.args());
            } else {
                let keep_container = crate::keep_original_container(&app);
                if !keep_container {
                    // Default: everything lands in an .mp4 (QuickTime/Finder
                    // friendly). VP9/AV1 in mp4 trips some players — the
                    // "keep original container" setting skips the remux and
                    // lets yt-dlp pick mkv/webm when the codecs need it.
                    args.push("--merge-output-format".into());
                    args.push("mp4".into());
                    args.push("--remux-video".into());
                    args.push("mp4".into());
                }

                let chain = format_id.clone().unwrap_or_else(|| {
                    "bestvideo[vcodec^=avc1]+bestaudio[acodec^=mp4a]/best[vcodec^=avc1]/bestvideo+bestaudio/best".into()
                });
                args.push("-f".into());
                args.push(match &extras.audio_language {
                    Some(lang) => crate::formats::with_audio_language(&chain, lang),
                    None => chain,
                });
                if !keep_container {
                    // Prefer H.264/AAC for QuickTime compatibility
                    args.push("-S".into());
                    args.push("vcodec:h264,acodec:m4a".into());
                }

                // Report the height actually delivered (stdout line
                // "PRISM:HEIGHT=N" once the file lands) so completion can
                // carry it.
                args.push("--print".into());
                args.push("after_move:PRISM:HEIGHT=%(height)s".into());
            }
            // Where the file really landed. Guessing it from the template
            // missed whenever yt-dlp rewrote the name, as it does for
            // `: ? * | " < >` on Windows, and the item completed with no Play
            // or Reveal (REVIEW 2026-09-23 B-7). --print implies --quiet,
            // which would silence the progress lines the UI parses;
            // --no-quiet restores them.
            args.push("--print".into());
            args.push(format!("after_move:{PATH_MARKER}%(filepath)s"));
            args.push("--no-quiet".into());

            let mut embed_subs = false;
            if download_subtitles {
                args.push("--write-subs".into());
                args.push("--write-auto-subs".into());
                let lang = subtitle_language.as_deref().unwrap_or("en");
                args.push("--sub-lang".into());
                args.push(lang.into());
                args.push("--sub-format".into());
                args.push("srt/vtt/best".into());
                // Inside the file (ffmpeg, checked below) rather than beside
                // it: one file that carries its subtitles to any player.
                if extras.embed_subtitles && !audio_only {
                    embed_subs = true;
                }
            }

            if let Some(limit) = speed_limit {
                if limit > 0 {
                    // Pass raw bytes/sec — dividing to KiB truncates limits under
                    // 1024 B/s to an invalid "0K"
                    args.push("--limit-rate".into());
                    args.push(limit.to_string());
                }
            }

            // Part of the video rather than all of it. The range arrives
            // already validated (clip.rs), so only digits and colons reach
            // here. --force-keyframes-at-cuts re-encodes around the
            // boundaries, so the cut lands where it was asked for instead of
            // at the nearest keyframe.
            if let Some(ref section) = clip_section {
                args.push("--download-sections".into());
                args.push(section.clone());
                args.push("--force-keyframes-at-cuts".into());
            } else if split_chapters {
                // Only without a clip: splitting the chapters of an excerpt
                // would be asking for two different cuts of one file.
                args.push("--split-chapters".into());
                // Chapter files have their own output template. Left at
                // yt-dlp's default it is relative to the working directory —
                // `/` for an app opened from the Finder — not the download
                // folder (REVIEW 2026-09-26 L5). Named after the main file, so
                // they sit beside it and share its name.
                args.push("-o".into());
                args.push(format!("chapter:{}", chapter_template(&output_path)));
            }

            if let Some(referer) = &extras.referer {
                args.push("--referer".into());
                args.push(referer.clone());
            }
            if let Some(archive) = &extras.archive {
                args.push("--download-archive".into());
                args.push(archive.to_string_lossy().into_owned());
            }

            // Every item is one video. A watch URL that also names a list
            // (`&list=`) would otherwise download the whole list into this
            // one item's name.
            args.push("--no-playlist".into());

            // Resume partial (.part) files from a previous paused/cancelled run.
            // The frontend reuses the same output template per queue item, so a
            // killed download picks up where it left off instead of restarting.
            args.push("--continue".into());

            // Fail fast on dead connections (default socket timeout is 20s but
            // stalls can still sit under the app's 5-minute inactivity kill),
            // and be generous retrying individual HLS/DASH fragments.
            args.push("--socket-timeout".into());
            args.push("30".into());
            args.push("--retries".into());
            args.push("10".into());
            args.push("--fragment-retries".into());
            args.push("10".into());

            if crate::force_ipv4(&app) {
                args.push("--force-ipv4".into());
            }

            // Fetch HLS/DASH fragments in parallel — the single biggest
            // throughput win on segmented streams (2–4× vs one connection).
            // Harmless for progressive downloads, where it's a no-op.
            args.push("-N".into());
            args.push("4".into());

            if let Some(browser) = crate::cookies_browser(&app).filter(|_| use_cookies) {
                args.push("--cookies-from-browser".into());
                args.push(browser);
            }

            args.extend(crate::ytdlp_proxy_args(&app));

            // Tell yt-dlp where ffmpeg is — Finder-launched apps may not have it in PATH
            let ffmpeg = crate::find_ffmpeg_blocking(&app).await;
            if let Some(ref ffmpeg_path) = ffmpeg {
                args.push("--ffmpeg-location".into());
                // The folder, not the binary: yt-dlp looks for ffprobe beside
                // what it is given, and both live in the same place whether
                // they are the bundled pair or a package manager's.
                args.push(
                    std::path::Path::new(ffmpeg_path)
                        .parent()
                        .map(|dir| dir.to_string_lossy().into_owned())
                        .unwrap_or_else(|| ffmpeg_path.clone()),
                );
            }

            // Embed cover art, tags, and chapter markers so files look right in
            // Finder and media players. Gated on ffmpeg: these postprocessors
            // fail the whole download when it's missing.
            if ffmpeg.is_some() {
                if embed_subs {
                    // --embed-subs asks for the subtitles itself; an explicit
                    // --write-subs tells yt-dlp they're wanted as files too, so
                    // the .srt copies were kept beside the video (Windows test
                    // run 2026-09-26). Auto-captions still come via
                    // --write-auto-subs.
                    args.retain(|a| a != "--write-subs");
                    args.push("--embed-subs".into());
                }
                args.push("--embed-thumbnail".into());
                args.push("--embed-metadata".into());
                if !audio_only {
                    args.push("--embed-chapters".into());
                }

                // SponsorBlock: cut sponsor segments out, or mark everything
                // the community has flagged as chapters. Both are ffmpeg
                // postprocessors, hence inside the gate.
                match crate::sponsorblock_mode(&app).as_deref() {
                    Some("remove") => {
                        args.push("--sponsorblock-remove".into());
                        args.push("sponsor,selfpromo,interaction".into());
                    }
                    Some("mark") if !audio_only => {
                        args.push("--sponsorblock-mark".into());
                        args.push("all".into());
                    }
                    _ => {}
                }
            }

            // Held for the life of this task, i.e. until the process is done.
            let Ok(_slot) = DOWNLOAD_SLOTS.clone().try_acquire_owned() else {
                log::warn!("download {id}: refused, {MAX_CONCURRENT_DOWNLOADS} already running");
                reserved.lock().await.remove(&id);
                emit_start_failure(
                    &app,
                    id,
                    PrismError::new(
                        ErrorCode::Busy,
                        format!("Too many downloads running at once (limit {})", MAX_CONCURRENT_DOWNLOADS),
                    ),
                );
                return;
            };

            // Start from the lookup made when this was added, while it's fresh:
            // no second extraction of the page. If that run fails before a
            // single byte arrives (an expired link inside it), it runs again
            // from the URL.
            let mut info = crate::lookup::fresh_info(&app, &url);
            let mut ticket = Some(ticket);
            let alive = Arc::new(AtomicBool::new(true));
            // Files this run writes are the ones modified from here on.
            let run_started = std::time::SystemTime::now() - std::time::Duration::from_secs(2);
            let outcome = 'attempt: loop {
                let mut run_args = args.clone();
                match &info {
                    Some(path) => {
                        run_args.push("--load-info-json".into());
                        run_args.push(path.to_string_lossy().into_owned());
                    }
                    None => {
                        // Options terminator + URL last (arg-injection defense; see lib::parse_url).
                        run_args.push("--".into());
                        run_args.push(url.clone());
                    }
                }
                let cmd = match crate::engine::ytdlp_command(&app) {
                    Ok(c) => c.args(&run_args),
                    Err(e) => {
                        reserved.lock().await.remove(&id);
                        emit_start_failure(
                            &app,
                            id,
                            PrismError::new(ErrorCode::EngineMissing, format!("Failed to find yt-dlp sidecar: {}", e)),
                        );
                        return;
                    }
                };

                let (mut rx, child) = match cmd.spawn() {
                    Ok(pair) => pair,
                    Err(e) => {
                        reserved.lock().await.remove(&id);
                        emit_start_failure(
                            &app,
                            id,
                            PrismError::new(ErrorCode::EngineMissing, format!("Failed to start yt-dlp: {}", e)),
                        );
                        return;
                    }
                };

                {
                    let mut map = downloads.lock().await;
                    // Stopped while it was being set up: nothing is tracking it,
                    // so end it here rather than let it run unowned (B-5). On the
                    // second attempt the cancel signal is `alive`.
                    let stopped = match ticket.take() {
                        Some(t) => t.cancelled(),
                        None => !alive.load(Ordering::SeqCst),
                    };
                    if stopped {
                        drop(map);
                        child.kill();
                        reserved.lock().await.remove(&id);
                        log::info!("download {id}: stopped before it started");
                        return;
                    }
                    map.insert(
                        id.clone(),
                        ActiveDownload { child, alive: alive.clone(), template: output_path.clone(), started: run_started },
                    );
                }
                log::info!("download {id}: yt-dlp started{}", if info.is_some() { " from its lookup" } else { "" });

                let mut success = false;
                // Prefer the last explicit "ERROR:" line for the failure message —
                // the last stderr line in general can be a progress fragment or
                // postprocessor chatter rather than the actual cause.
                let mut last_error = String::new();
                let mut last_stderr = String::new();
                // The failure's detail: redacted and capped again in PrismError.
                let mut stderr_tail = String::new();
                let mut timed_out = false;
                let mut actual_height: Option<u32> = None;
                let mut reported: Option<String> = None;
                let mut agg = PhaseAggregator::new();
                let mut in_archive = false;
                // yt-dlp prints a progress line per fragment/chunk — many per
                // second with -N. Each emit is an IPC hop plus a reducer pass and
                // a re-render, so cap the rate; the final 100% always goes out.
                let mut throttle = EmitThrottle::new(std::time::Duration::from_millis(250));

                loop {
                    // Cancelled, or superseded by a newer run for this id: stop
                    // reading rather than emit progress the item no longer owns.
                    if !alive.load(Ordering::Relaxed) {
                        return;
                    }
                    // ffmpeg postprocessing (merging a multi-GB file) can be silent
                    // for a long time — don't kill it as inactive.
                    let inactivity = std::time::Duration::from_secs(if agg.processing { 1800 } else { 300 });
                    match tokio::time::timeout(inactivity, rx.recv()).await {
                        Ok(Some(event)) => match event {
                            Event::Stdout(data) => {
                                let line = String::from_utf8_lossy(&data);
                                if line.contains("has already been recorded in the archive") {
                                    in_archive = true;
                                }
                                if let Some(h) = line.trim().strip_prefix("PRISM:HEIGHT=") {
                                    actual_height = h.parse().ok(); // "NA" → None
                                }
                                if let Some(path) = reported_path(&line) {
                                    reported = Some(path.to_string());
                                }
                                if agg.on_line(&line) {
                                    crate::queue::emit_progress(&app, &id, &agg.processing_event(&id));
                                }
                                if let Some(mut p) = parse_progress(&line, &id) {
                                    agg.apply(&mut p);
                                    if throttle.allow(p.progress) {
                                        crate::queue::emit_progress(&app, &id, &p);
                                    }
                                }
                            }
                            Event::Stderr(data) => {
                                let line = String::from_utf8_lossy(&data);
                                let trimmed = line.trim();
                                if !trimmed.is_empty() {
                                    last_stderr = clip_line(trimmed);
                                    if trimmed.starts_with("ERROR") {
                                        last_error = last_stderr.clone();
                                    }
                                    stderr_tail.push_str(&last_stderr);
                                    stderr_tail.push('\n');
                                    if stderr_tail.len() > MAX_STDERR_TAIL {
                                        let mut cut = stderr_tail.len() - MAX_STDERR_TAIL;
                                        while !stderr_tail.is_char_boundary(cut) {
                                            cut += 1;
                                        }
                                        stderr_tail.drain(..cut);
                                    }
                                }
                                if agg.on_line(&line) {
                                    crate::queue::emit_progress(&app, &id, &agg.processing_event(&id));
                                }
                                if let Some(mut p) = parse_progress(&line, &id) {
                                    agg.apply(&mut p);
                                    if throttle.allow(p.progress) {
                                        crate::queue::emit_progress(&app, &id, &p);
                                    }
                                }
                            }
                            Event::Terminated(code) => {
                                success = code == Some(0);
                                break;
                            }
                        },
                        Ok(None) => break,
                        Err(_) => {
                            // Inactivity timeout. Stays "alive" — this run still
                            // owns the id and reports its own failure, which is
                            // what drives the frontend's retry.
                            let stalled = downloads.lock().await.remove(&id);
                            if let Some(dl) = stalled {
                                dl.kill();
                            }
                            timed_out = true;
                            break;
                        }
                    }
                }

                // Cancelled or superseded while we were reading: the map entry and
                // the template claim belong to whoever stopped us (or to the run
                // that replaced us), and the completion is not ours to report.
                if !alive.load(Ordering::SeqCst) {
                    return;
                }

                if should_refetch(success, timed_out, info.is_some(), agg.bytes(), &last_error) {
                    log::info!("download {id}: its lookup didn't work ({}); starting from the URL", crate::errors::redact(&last_error));
                    crate::lookup::forget_info(&app, &url);
                    info = None;
                    continue 'attempt;
                }
                break 'attempt (success, last_error, last_stderr, stderr_tail, timed_out, actual_height, reported, in_archive);
            };
            let (success, mut last_error, last_stderr, stderr_tail, timed_out, actual_height, reported, in_archive) = outcome;
            // Skipped as already downloaded: nothing new on disk, and not a
            // failure either — the page drops the item.
            let success = success && !in_archive;
            if in_archive {
                last_error = "Already downloaded".into();
            }

            // VP9/AV1/Opus survive `--remux-video mp4` as-is and give a file
            // QuickTime, iMessage and iOS can't open. Re-encode just those
            // streams — on macOS by default, elsewhere only if asked
            // (`applePlayable`). Registered under this id while it runs so
            // Cancel reaches it; a failure leaves the original in place.
            if success && !audio_only && !crate::keep_original_container(&app) && crate::apple_playable(&app) {
                let target = reported
                    .clone()
                    .filter(|p| std::path::Path::new(p).is_file() && is_own_output(p, &output_path, run_started))
                    .or_else(|| find_output_file(&output_path));
                if let (Some(path), Some(ffmpeg_path)) = (target, crate::find_ffmpeg_blocking(&app).await) {
                    let registry = downloads.clone();
                    let progress_app = app.clone();
                    let progress_id = id.clone();
                    crate::queue::emit_progress(
                        &progress_app,
                        &progress_id,
                        &DownloadProgress {
                            id: progress_id.clone(),
                            downloaded_bytes: 0,
                            total_bytes: 0,
                            progress: 100.0,
                            speed: 0.0,
                            eta: 0.0,
                            stage: Some("processing"),
                        },
                    );
                    let alive_flag = alive.clone();
                    let reg_id = id.clone();
                    let tpl = output_path.clone();
                    let started = run_started;
                    let res = crate::playable::make_playable(
                        &ffmpeg_path,
                        &path,
                        |child| {
                            // The yt-dlp child has exited; hand its slot to ffmpeg.
                            if let Ok(mut map) = registry.try_lock() {
                                map.insert(
                                    reg_id,
                                    ActiveDownload { child, alive: alive_flag, template: tpl, started },
                                );
                            }
                        },
                        |pct| {
                            crate::queue::emit_progress(
                                &progress_app,
                                &progress_id,
                                &DownloadProgress {
                                    id: progress_id.clone(),
                                    downloaded_bytes: 0,
                                    total_bytes: 0,
                                    progress: pct,
                                    speed: 0.0,
                                    eta: 0.0,
                                    stage: Some("processing"),
                                },
                            );
                        },
                    )
                    .await;
                    match res {
                        Ok(true) => log::info!("download {id}: re-encoded to a QuickTime-playable mp4"),
                        Ok(false) => {}
                        Err(e) => log::warn!("download {id}: couldn't make it QuickTime-playable: {}", crate::errors::redact(&e)),
                    }
                    if !alive.load(Ordering::SeqCst) {
                        return;
                    }
                }
            }

            // Remove from active downloads and release the template claim
            {
                let mut map = downloads.lock().await;
                map.remove(&id);
            }
            reserved.lock().await.remove(&id);

            if last_error.is_empty() {
                last_error = last_stderr;
            }
            if success {
                log::info!("download {id}: finished");
            } else {
                log::warn!("download {id}: failed: {}", crate::errors::redact(&last_error));
            }

            // The move (a copy across volumes), quarantine and ledger are disk
            // work: off the async workers (REVIEW 2026-09-26 M3).
            let finish_app = app.clone();
            let move_root = extras.move_root.clone();
            let (final_path, file_size) = tauri::async_runtime::spawn_blocking(move || {
                let final_path = if success {
                    // "Move completed to" runs before completion is reported, so
                    // the Library records where the file actually ended up.
                    reported
                        .filter(|path| std::path::Path::new(path).is_file() && is_own_output(path, &output_path, run_started))
                        .or_else(|| find_output_file(&output_path))
                        .map(|path| {
                            let moved = match &move_root {
                                Some(root) => crate::postprocess::move_file_from(&finish_app, &path, root),
                                None => crate::postprocess::move_file(&finish_app, &path),
                            };
                            moved.unwrap_or(path)
                        })
                } else {
                    None
                };
                // Flag the finished file as an internet download so the OS
                // applies its usual checks if it's opened outside Prism —
                // and its subtitles and chapter files, which share its name
                // (L5).
                if let Some(p) = &final_path {
                    crate::quarantine::mark_downloaded(p);
                    crate::ledger::record(&finish_app, p);
                }
                if success {
                    for extra in companion_files(&output_path, run_started) {
                        crate::quarantine::mark_downloaded(&extra.to_string_lossy());
                    }
                }
                let file_size = final_path.as_ref().and_then(|p| std::fs::metadata(p).ok().map(|m| m.len()));
                (final_path, file_size)
            })
            .await
            .unwrap_or((None, None));

            crate::finished::emit(
                &app,
                DownloadComplete {
                    id,
                    success,
                    error: if success {
                        None
                    } else if timed_out {
                        Some(PrismError::new(ErrorCode::Timeout, "Download timed out (no activity for 5 minutes)"))
                    } else if in_archive {
                        Some(PrismError::new(ErrorCode::AlreadyDownloaded, "Already downloaded"))
                    } else if last_error.is_empty() {
                        Some(PrismError::new(ErrorCode::Unknown, "Download failed or was cancelled"))
                    } else {
                        // Classify on the one line that failed; earlier
                        // warnings (e.g. about cookies) must not steer it.
                        Some(classify_output(&last_error).with_detail(&stderr_tail))
                    },
                    file_path: final_path,
                    file_size,
                    actual_height: if success { actual_height } else { None },
                    output_folder: None,
                },
            );
        });
    }

    pub async fn cancel_download(&self, id: &str) -> bool {
        crate::jobs::cancel(id);
        let stopped = {
            let mut map = self.downloads.lock().await;
            match map.remove(id) {
                Some(dl) => {
                    dl.stop();
                    true
                }
                None => false,
            }
        };
        // Release the claim here rather than in the reader task: a stopped run
        // returns without touching shared state, and a leaked claim would push
        // the item's own retry onto a deduped path — a second copy of the file
        // instead of a resume.
        if stopped {
            self.reserved.lock().await.remove(id);
        }
        stopped
    }

    /// Cancel, not pause: stop the run and delete what it wrote — `.part`
    /// files, fragments, the thumbnail, subtitles — so nothing is left in the
    /// download folder (Windows test run 2026-09-26). Only files named after
    /// this run's own claimed template and written since it started go.
    pub async fn discard_download(&self, id: &str) {
        crate::jobs::cancel(id);
        let run = self.downloads.lock().await.remove(id);
        self.reserved.lock().await.remove(id);
        let Some(run) = run else { return };
        let (template, started) = (run.template.clone(), run.started);
        run.stop();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            let files = run_files(&template, started);
            if !files.is_empty() {
                log::info!("download {}: removing {} partial file(s)", template_file(&template, "*"), files.len());
            }
            discard_files(&template, files);
        })
        .await;
    }

    /// yt-dlp runs in progress (for the quit confirmation).
    pub async fn active_count(&self) -> usize {
        self.downloads.lock().await.len()
    }

    /// Kill every running download. Called on app exit: yt-dlp's forked worker
    /// outlives the app otherwise, and keeps downloading (and writing into the
    /// same files the next launch resumes) with nothing left to stop it.
    pub async fn kill_all(&self) {
        let running: Vec<ActiveDownload> = self.downloads.lock().await.drain().map(|(_, dl)| dl).collect();
        for dl in &running {
            dl.alive.store(false, Ordering::SeqCst);
        }
        // Asked to stop, then killed if they haven't within the grace period:
        // blocking, since the process is about to exit.
        let children: Vec<&Child> = running.iter().map(|dl| &dl.child).collect();
        crate::spawn::stop_all(&children);
        self.reserved.lock().await.clear();
    }
}

/// Rate-limits progress emits: at most one per `min_gap`, except that a
/// 100% line is never dropped (it's the one the UI must see).
struct EmitThrottle {
    min_gap: std::time::Duration,
    last: Option<std::time::Instant>,
}

impl EmitThrottle {
    fn new(min_gap: std::time::Duration) -> Self {
        Self { min_gap, last: None }
    }

    fn allow(&mut self, progress: f64) -> bool {
        let now = std::time::Instant::now();
        let due = match self.last {
            None => true,
            Some(t) => now.duration_since(t) >= self.min_gap,
        };
        if due || progress >= 100.0 {
            self.last = Some(now);
            true
        } else {
            false
        }
    }
}

/// Folds yt-dlp's sequential per-file progress into one forward-only stream.
/// A merged download fetches the video file, then the audio file (and possibly
/// subtitles), each restarting at 0% with its own total — displayed raw, the
/// bar snaps back and the size/ETA swing wildly at every boundary. This banks
/// the bytes of each finished file and rewrites events cumulatively, and flags
/// the trailing ffmpeg postprocessing (merge/extract/embed) so the UI can show
/// a label instead of a frozen 100%.
struct PhaseAggregator {
    /// Bytes from files that already finished downloading.
    done_prev: u64,
    /// Progress of the file currently downloading.
    cur_done: u64,
    cur_total: u64,
    processing: bool,
}

const POSTPROCESS_MARKERS: [&str; 7] = [
    "[Merger]",
    "[ExtractAudio]",
    "[VideoRemuxer]",
    "[EmbedThumbnail]",
    "[Metadata]",
    "[SponsorBlock]",
    "[Fixup",
];

impl PhaseAggregator {
    fn new() -> Self {
        Self { done_prev: 0, cur_done: 0, cur_total: 0, processing: false }
    }

    /// Inspect a non-progress output line. Returns true when it flips the
    /// download into postprocessing — the caller emits a synthetic event so
    /// the UI switches immediately (ffmpeg may then be silent for minutes).
    fn on_line(&mut self, line: &str) -> bool {
        let l = line.trim();
        if l.starts_with("[download] Destination:") {
            // Next file starts: bank whatever the previous one downloaded.
            self.done_prev += self.cur_done;
            self.cur_done = 0;
            self.cur_total = 0;
            return false;
        }
        if !self.processing && POSTPROCESS_MARKERS.iter().any(|m| l.starts_with(m)) {
            self.processing = true;
            return true;
        }
        false
    }

    /// Rewrite a per-file progress event into cumulative terms.
    fn apply(&mut self, p: &mut DownloadProgress) {
        self.cur_done = p.downloaded_bytes;
        self.cur_total = p.total_bytes;
        p.downloaded_bytes = self.done_prev + self.cur_done;
        // A stream with an unknown size reports total 0 — leave its raw
        // percent alone rather than dividing by a bogus cumulative total.
        if p.total_bytes > 0 {
            p.total_bytes = self.done_prev + self.cur_total;
            p.progress = (p.downloaded_bytes as f64 / p.total_bytes as f64 * 100.0).min(100.0);
        }
    }

    /// Bytes downloaded so far, across every file of the run.
    fn bytes(&self) -> u64 {
        self.done_prev + self.cur_done
    }

    /// Synthetic event marking the switch to ffmpeg postprocessing.
    fn processing_event(&self, id: &str) -> DownloadProgress {
        let done = self.done_prev + self.cur_done;
        DownloadProgress {
            id: id.to_string(),
            downloaded_bytes: done,
            total_bytes: done.max(self.done_prev + self.cur_total),
            progress: 100.0,
            speed: 0.0,
            eta: 0.0,
            stage: Some("processing"),
        }
    }
}

fn parse_progress(line: &str, id: &str) -> Option<DownloadProgress> {
    let fields: Vec<&str> = line.trim().strip_prefix(PROGRESS_MARKER)?.split('|').collect();
    if fields.len() < 6 {
        return None;
    }
    let num = |i: usize| fields[i].trim().parse::<f64>().ok().filter(|v| v.is_finite() && *v >= 0.0);
    let downloaded = num(0).unwrap_or(0.0) as u64;
    let total = num(1).or_else(|| num(2)).unwrap_or(0.0) as u64;
    let progress = num(5)
        .or_else(|| (total > 0).then_some(downloaded as f64 / total as f64 * 100.0))
        .unwrap_or(0.0)
        .min(100.0);
    Some(DownloadProgress {
        id: id.to_string(),
        downloaded_bytes: downloaded,
        total_bytes: total,
        progress,
        speed: num(3).unwrap_or(0.0),
        eta: num(4).unwrap_or(0.0),
        stage: None,
    })
}

/// Prefix of the stdout line yt-dlp prints with the finished file's path.
const PATH_MARKER: &str = "PRISM:PATH=";

/// Whether a reported path is this run's own file: in the template's folder
/// and written since the run began. The report is read from stdout, where
/// yt-dlp also prints what sites say; a line that only looked like the report
/// must not choose which file is moved, flagged and recorded as downloaded
/// (REVIEW 2026-09-28). Not matched on the name: on Windows yt-dlp rewrites
/// characters (`:` → `：`), which is why the report exists at all (B-7).
fn is_own_output(path: &str, template: &str, since: std::time::SystemTime) -> bool {
    let path = std::path::Path::new(path);
    let base = template_file(template, "");
    let canonical = |p: &std::path::Path| p.canonicalize().ok();
    let same_folder = match (path.parent().and_then(canonical), std::path::Path::new(&base).parent().and_then(canonical)) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    };
    // File times can be coarse (2 s on FAT).
    let recent = std::fs::metadata(path)
        .and_then(|m| m.modified())
        .is_ok_and(|t| t + std::time::Duration::from_secs(2) >= since);
    same_folder && recent
}

/// The path in a `PRISM:PATH=…` line. Only the line ending is trimmed: a
/// file name may start or end with spaces.
fn reported_path(line: &str) -> Option<&str> {
    let path = line.trim_end_matches(['\r', '\n']).strip_prefix(PATH_MARKER)?;
    (!path.is_empty() && path != "NA").then_some(path)
}

/// Whether a run that started from the stored lookup should run once more
/// from the URL. Nothing written means the lookup never worked. A 403 means
/// the site refused its links (they expire), however much arrived first:
/// subtitles download before the video, so a download with subtitles used to
/// fail outright and Retry reused the same dead links. yt-dlp resumes the
/// `.part` on the second run.
fn should_refetch(success: bool, timed_out: bool, from_lookup: bool, bytes: u64, last_error: &str) -> bool {
    if success || timed_out || !from_lookup {
        return false;
    }
    bytes == 0 || classify_output(last_error).code == ErrorCode::Forbidden
}

/// The file yt-dlp writes for an `-o` template ending in `.%(ext)s`: that
/// suffix becomes `.{ext}` and every escaped `%%` a literal `%`. Only the
/// suffix is replaced, so an escaped `%%(ext)s` inside a name stays literal.
pub(crate) fn template_file(template: &str, ext: &str) -> String {
    let base = template.strip_suffix(".%(ext)s").unwrap_or(template);
    format!("{}.{ext}", base.replace("%%", "%"))
}

/// yt-dlp's `chapter:` template for a download whose `-o` is `template`:
/// beside the main file, named after it, `%` escaping kept as it is.
fn chapter_template(template: &str) -> String {
    let base = template.strip_suffix(".%(ext)s").unwrap_or(template);
    format!("{base} - %(section_number)03d %(section_title)s.%(ext)s")
}

/// Discard what a *stopped* (paused, then cancelled) video left. `template`
/// is the claim its runs recorded (`queue::CLAIM`), which can still name a
/// finished download of the same title that an earlier, separate item
/// wrote. Partial files are always this download's; the thumbnail and
/// subtitles only when no finished media file shares the name. Blocking.
pub fn discard_stopped(template: &str, since: std::time::SystemTime) {
    let files = run_files(template, since);
    let finished_beside = find_output_file(template).is_some();
    let is_partial = |p: &std::path::Path| {
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        name.ends_with(".part") || name.contains(".part-Frag") || name.ends_with(".ytdl")
    };
    let doomed: Vec<_> = files.into_iter().filter(|p| is_partial(p) || !finished_beside).collect();
    if !doomed.is_empty() {
        log::info!("download {}: removing {} partial file(s)", template_file(template, "*"), doomed.len());
    }
    discard_files(template, doomed);
}

/// Delete what a cancelled run wrote. Pieces only a download in progress
/// has — `.part`, fragments, `.ytdl`, `.temp.` and `.fNNN.` intermediates —
/// are removed; anything that could be a finished file (the media, its
/// thumbnail, subtitles) goes to the Trash instead, so a mistake here is one
/// someone can undo (REVIEW 2026-09-28 D-1). Blocking.
fn discard_files(template: &str, files: Vec<std::path::PathBuf>) {
    let name = run_name(template);
    let (partial, whole): (Vec<_>, Vec<_>) = files.into_iter().partition(|p| {
        p.file_name()
            .and_then(|n| n.to_string_lossy().strip_prefix(name.as_str()).map(is_intermediate))
            .unwrap_or(false)
    });
    crate::postprocess::remove_files(&partial);
    if !whole.is_empty() {
        if let Err(e) = trash::delete_all(&whole) {
            log::warn!("couldn't move {} cancelled file(s) to the Trash: {e}", whole.len());
        }
    }
}

/// The `name.` every file of a run of `template` starts with.
fn run_name(template: &str) -> String {
    let base = template_file(template, "");
    std::path::Path::new(&base).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Whether `rest` (a run file's name after `name.`) is a piece only an
/// unfinished run leaves behind.
fn is_intermediate(rest: &str) -> bool {
    static INTERMEDIATE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"^(?:f[\w-]+|temp)\.|\.part(?:-Frag\d+(?:\.part)?)?$|\.ytdl$").unwrap()
    });
    INTERMEDIATE.is_match(rest)
}

/// Whether `rest` — a file name with the run's `name.` prefix taken off — is
/// one of the shapes a yt-dlp run writes: `ext`, `fNNN.ext`, `temp.ext`,
/// `LANG.subext`, each optionally with `.part`, `.part-FragN` or `.ytdl`.
/// Anything else only shares a prefix: `Episode 1.5 Special.mp4` is not a
/// file of the run named `Episode 1` (D-1).
fn is_run_suffix(rest: &str) -> bool {
    static SHAPE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(concat!(
            r"^(?:",
            r"(?:(?:f[\w-]+|temp)\.)?[A-Za-z0-9]{1,5}",
            r"|[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*\.(?:srt|vtt|ass|ssa|lrc|ttml|srv[123]|json3)",
            r")(?:\.part(?:-Frag\d+(?:\.part)?)?|\.ytdl)?$",
        ))
        .unwrap()
    });
    SHAPE.is_match(rest)
}

/// Everything a run of `template` wrote since `since`: the output, `.part`
/// and `.part-Frag` pieces, the thumbnail, subtitles — what Cancel discards.
fn run_files(template: &str, since: std::time::SystemTime) -> Vec<std::path::PathBuf> {
    // `name.` exactly: a parallel download of the same title is `name (1).…`
    // and must not match.
    let file = run_name(template);
    companion_files(template, since)
        .into_iter()
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_string_lossy().strip_prefix(file.as_str()).map(is_run_suffix))
                .unwrap_or(false)
        })
        .collect()
}

/// Files beside a finished download that share its name and were written
/// since `since`: subtitles (`name.en.srt`), chapter files (`name - 001
/// Intro.mp4`), the main file itself.
fn companion_files(template: &str, since: std::time::SystemTime) -> Vec<std::path::PathBuf> {
    let base = template_file(template, "");
    let base = base.strip_suffix('.').unwrap_or(&base);
    let base = std::path::Path::new(base);
    let (Some(dir), Some(prefix)) = (base.parent(), base.file_name().map(|n| n.to_string_lossy().into_owned())) else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(&prefix))
        .filter(|e| {
            e.metadata()
                .ok()
                .filter(|m| m.is_file())
                .and_then(|m| m.modified().ok())
                .is_some_and(|t| t >= since)
        })
        .map(|e| e.path())
        .collect()
}

/// Given an output template like `/path/to/video.%(ext)s`, find the actual
/// file on disk. Tries .mp4 first (most common due to --merge-output-format
/// and --remux-video), then falls back to other common extensions.
fn find_output_file(template: &str) -> Option<String> {
    let extensions = ["mp4", "mkv", "webm", "mov", "avi", "flv", "mp3", "m4a", "opus", "ogg", "wav"];
    for ext in extensions {
        let candidate = template_file(template, ext);
        if std::path::Path::new(&candidate).exists() {
            return Some(candidate);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cancel_takes_only_its_own_run_files() {
        let dir = std::env::temp_dir().join(format!("prism-runfiles-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for f in ["Clip.f137.mp4.part", "Clip.f137.mp4.part-Frag3", "Clip.webp", "Clip.en.srt", "Clip (1).f137.mp4.part", "Clipper.mp4"] {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        let template = format!("{}/Clip.%(ext)s", dir.to_string_lossy());
        let mut got: Vec<String> = run_files(&template, std::time::UNIX_EPOCH)
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        got.sort();
        assert_eq!(got, ["Clip.en.srt", "Clip.f137.mp4.part", "Clip.f137.mp4.part-Frag3", "Clip.webp"], "never another download's files");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // Regression (REVIEW 2026-09-28 D-1): a prefix is not a name. Cancelling
    // "Episode 1" deleted a finished "Episode 1.5 Special.mp4" beside it.
    #[test]
    fn a_cancel_never_takes_a_file_that_only_shares_the_prefix() {
        let dir = std::env::temp_dir().join(format!("prism-prefix-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let theirs = ["Episode 1.5 Special.mp4", "Episode 1.5.mp4", "Episode 1.final cut.mkv", "Episode 1.en.notes.txt"];
        let ours = ["Episode 1.f137.mp4.part", "Episode 1.f140.m4a", "Episode 1.temp.mp4", "Episode 1.en-US.vtt", "Episode 1.webp", "Episode 1.mp4.ytdl"];
        for f in theirs.iter().chain(ours.iter()) {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        let template = format!("{}/Episode 1.%(ext)s", dir.to_string_lossy());
        let mut got: Vec<String> = run_files(&template, std::time::UNIX_EPOCH)
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        got.sort();
        let mut want: Vec<&str> = ours.to_vec();
        want.sort();
        assert_eq!(got, want);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // D-1: only pieces an unfinished run leaves are unlinked; anything that
    // could be a finished file goes to the Trash.
    #[test]
    fn only_intermediates_are_deleted_outright() {
        for rest in ["f137.mp4.part", "f137.mp4", "mp4.part-Frag3", "mp4.part-Frag3.part", "temp.mp4", "mp4.ytdl"] {
            assert!(is_intermediate(rest), "{rest}");
        }
        for rest in ["mp4", "webp", "en.srt", "mkv"] {
            assert!(!is_intermediate(rest), "{rest}");
        }
        assert_eq!(run_name("/dl/Show.final.%(ext)s"), "Show.final.");
        assert!(!is_intermediate("mp4"), "Show.final.mp4 is the finished file, not an .f-intermediate");
    }

    // Regression (Windows test run 2026-09-26, D5/D6): a 403 after any bytes —
    // subtitles, or part of the video — was final, and Retry repeated it.
    #[test]
    fn a_refused_lookup_runs_again_from_the_url() {
        let refused = "ERROR: unable to download video data: HTTP Error 403: Forbidden";
        assert!(should_refetch(false, false, true, 0, "anything"), "nothing written: the lookup never worked");
        assert!(should_refetch(false, false, true, 218_297, refused), "subtitles arrived first");
        assert!(should_refetch(false, false, true, 19_500_000, refused), "part of the video arrived");
        assert!(!should_refetch(false, false, true, 19_500_000, "ERROR: Private video"), "other failures after bytes are final");
        assert!(!should_refetch(false, false, false, 0, refused), "already from the URL: only once");
        assert!(!should_refetch(false, true, true, 0, refused), "a stall is not a refusal");
        assert!(!should_refetch(true, false, true, 0, ""), "it worked");
    }

    // Regression (REVIEW 2026-09-28): a stdout line that looked like the
    // report could name any file.
    #[test]
    fn a_reported_path_must_be_this_runs_own_file() {
        let dir = std::env::temp_dir().join(format!("prism-reported-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("elsewhere")).unwrap();
        for f in ["Talk.mp4", "Talk - 001 Intro.mp4", "Q＆A： part.mp4", "elsewhere/Talk.mp4"] {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        let template = format!("{}/Talk.%(ext)s", dir.to_string_lossy());
        let since = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        let own = |f: &str, since| is_own_output(&dir.join(f).to_string_lossy(), &template, since);
        assert!(own("Talk.mp4", since) && own("Talk - 001 Intro.mp4", since));
        assert!(own("Q＆A： part.mp4", since), "a name yt-dlp rewrote is still its own");
        assert!(!own("elsewhere/Talk.mp4", since), "another folder");
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        assert!(!own("Talk.mp4", later), "a file from before the run");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_the_reported_path() {
        assert_eq!(reported_path("PRISM:PATH=C:\\dl\\Q＆A： part.mp4\r\n"), Some("C:\\dl\\Q＆A： part.mp4"));
        assert_eq!(reported_path("PRISM:PATH=/dl/ spaced .mp4\n"), Some("/dl/ spaced .mp4"));
        assert_eq!(reported_path("PRISM:PATH=NA\n"), None);
        assert_eq!(reported_path("[download] 50% of 10MiB"), None);
    }

    // Regression (REVIEW 2026-09-26 L5): chapter files go beside the main
    // file, not into the working directory.
    #[test]
    fn chapters_are_named_after_the_main_file() {
        assert_eq!(
            chapter_template("/dl/100%% Music/Talk.%(ext)s"),
            "/dl/100%% Music/Talk - %(section_number)03d %(section_title)s.%(ext)s"
        );
    }

    #[test]
    fn companions_are_this_runs_files_that_share_the_name() {
        let dir = std::env::temp_dir().join(format!("prism-companions-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Other.mp4"), b"x").unwrap();
        let since = std::time::SystemTime::now() - std::time::Duration::from_secs(1);
        for name in ["Talk.mp4", "Talk.en.srt", "Talk - 001 Intro.mp4"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        let template = dir.join("Talk.%(ext)s").to_string_lossy().into_owned();
        let mut found: Vec<String> = companion_files(&template, since)
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        found.sort();
        assert_eq!(found, ["Talk - 001 Intro.mp4", "Talk.en.srt", "Talk.mp4"]);
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        assert!(companion_files(&template, later).is_empty(), "files from before the run are not its own");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn template_file_unescapes_percent() {
        assert_eq!(template_file("/dl/100%% Music/a.%(ext)s", "mp4"), "/dl/100% Music/a.mp4");
        assert_eq!(template_file("/dl/a%%(ext)s.%(ext)s", "mkv"), "/dl/a%(ext)s.mkv");
    }

    // As yt-dlp 2026.08.19 prints PROGRESS_TEMPLATE.
    #[test]
    fn parses_yt_dlps_own_numbers() {
        let p = parse_progress("PRISM:P=3072|1915378|NA|1323021.0378889004|1|0.1603860961126211", "test-id").unwrap();
        assert_eq!(p.id, "test-id");
        assert_eq!(p.downloaded_bytes, 3072);
        assert_eq!(p.total_bytes, 1_915_378);
        assert!((p.speed - 1_323_021.04).abs() < 0.01);
        assert_eq!(p.eta, 1.0);
        assert!((p.progress - 0.16).abs() < 0.001);
    }

    #[test]
    fn an_estimated_total_stands_in_and_missing_numbers_are_zero() {
        // Fragmented streams (HLS/DASH) often only have an estimate.
        let p = parse_progress("PRISM:P=500|NA|1000.0|NA|NA|NA", "x").unwrap();
        assert_eq!(p.total_bytes, 1000);
        assert_eq!(p.progress, 50.0);
        assert_eq!((p.speed, p.eta), (0.0, 0.0));
        let p = parse_progress("PRISM:P=500|NA|NA|NA|NA|NA", "x").unwrap();
        assert_eq!((p.total_bytes, p.progress), (0, 0.0));
    }

    #[test]
    fn ignores_everything_else() {
        assert!(parse_progress("[download] Destination: video.mp4", "x").is_none());
        assert!(parse_progress("PRISM:PATH=/dl/a.mp4", "x").is_none());
        assert!(parse_progress("PRISM:P=1|2", "x").is_none());
    }

    fn parsed(line: &str) -> DownloadProgress {
        parse_progress(line, "x").unwrap()
    }

    #[test]
    fn aggregator_makes_video_plus_audio_cumulative() {
        const MIB: u64 = 1024 * 1024;
        let mut agg = PhaseAggregator::new();

        assert!(!agg.on_line("[download] Destination: clip.f616.mp4"));
        let mut p = parsed("PRISM:P=52428800|104857600|NA|0|0|50.0");
        agg.apply(&mut p);
        assert_eq!(p.total_bytes, 100 * MIB);
        assert!((p.progress - 50.0).abs() < 0.1);

        let mut p = parsed("PRISM:P=104857600|104857600|NA|0|0|100.0");
        agg.apply(&mut p);

        // Audio file starts: bar must NOT reset — bytes and total accumulate.
        assert!(!agg.on_line("[download] Destination: clip.f140.m4a"));
        let mut p = parsed("PRISM:P=1048576|10485760|NA|0|0|10.0");
        agg.apply(&mut p);
        assert_eq!(p.downloaded_bytes, 101 * MIB);
        assert_eq!(p.total_bytes, 110 * MIB);
        assert!(p.progress > 90.0 && p.progress < 93.0);

        let mut p = parsed("PRISM:P=10485760|10485760|NA|0|0|100.0");
        agg.apply(&mut p);
        assert!((p.progress - 100.0).abs() < 0.01);

        // Merge begins: flips to processing exactly once, at 100%.
        assert!(agg.on_line("[Merger] Merging formats into \"clip.mp4\""));
        assert!(!agg.on_line("[Merger] Merging formats into \"clip.mp4\""));
        let e = agg.processing_event("x");
        assert_eq!(e.stage, Some("processing"));
        assert_eq!(e.progress, 100.0);
        assert_eq!(e.downloaded_bytes, 110 * MIB);
    }

    #[test]
    fn aggregator_leaves_unknown_totals_alone() {
        let mut agg = PhaseAggregator::new();
        agg.on_line("[download] Destination: live.mp4");
        // No "of <size>" → total 0; percent passes through untouched.
        let mut p = parsed("PRISM:P=0|NA|NA|0|0|37.5");
        agg.apply(&mut p);
        assert_eq!(p.total_bytes, 0);
        assert!((p.progress - 37.5).abs() < 0.01);
    }

    #[test]
    fn throttle_caps_rate_but_never_drops_completion() {
        let mut t = EmitThrottle::new(std::time::Duration::from_secs(60));
        assert!(t.allow(1.0)); // first always passes
        assert!(!t.allow(2.0)); // too soon
        assert!(!t.allow(50.0));
        assert!(t.allow(100.0)); // completion passes regardless
        let mut t = EmitThrottle::new(std::time::Duration::ZERO);
        assert!(t.allow(1.0));
        assert!(t.allow(2.0)); // zero gap → everything passes
    }

    #[test]
    fn finds_output_file_by_extension() {
        let dir = std::env::temp_dir().join(format!("prism-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let template = dir.join("clip.%(ext)s").to_string_lossy().into_owned();
        assert_eq!(find_output_file(&template), None);
        let mp4 = dir.join("clip.mp4");
        std::fs::write(&mp4, b"x").unwrap();
        assert_eq!(find_output_file(&template), Some(mp4.to_string_lossy().into_owned()));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
