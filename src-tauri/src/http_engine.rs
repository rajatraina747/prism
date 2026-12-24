//! Direct-link downloads: plain HTTP(S) files that yt-dlp has no business
//! handling — disk images, archives, installers, documents.
//!
//! When the server supports byte ranges the file is fetched over several
//! connections, each writing its own region of a preallocated `.prismpart`
//! file. A small state file beside it records each region's progress, so a
//! pause, a crash or a relaunch resumes instead of starting over — as long as
//! the server still vouches for the same file (ETag or Last-Modified). A
//! failed connection retries from where it stopped. An optional SHA-256 is
//! checked before the file is moved into place. Progress and completion use
//! the same events as the other engines, so the queue treats it like any
//! other transfer.

use std::collections::HashMap;
use std::io::SeekFrom;
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use reqwest::header::{CONTENT_DISPOSITION, CONTENT_RANGE, CONTENT_TYPE, ETAG, IF_RANGE, LAST_MODIFIED, RANGE};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncSeekExt, AsyncWriteExt};

use crate::download_manager::{DownloadComplete, DownloadProgress};
use crate::errors::{ErrorCode, PrismError};

/// Connections per file when the server allows ranges.
const DEFAULT_CONNECTIONS: usize = 4;
/// Below this per-connection share, extra connections cost more than they win.
const MIN_SEGMENT: u64 = 4 * 1024 * 1024;
/// A segment's written bytes count as done only after they have been handed
/// to the OS, at most this many at a time (see `ranged`).
const PUBLISH_EVERY: u64 = 4 * 1024 * 1024;
/// Consecutive failures one connection survives before the download fails.
const SEGMENT_RETRIES: u32 = 5;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Silence on an open connection this long counts as a dropped connection.
const READ_TIMEOUT: Duration = Duration::from_secs(60);
const STATE_FLUSH: Duration = Duration::from_secs(2);
const PROGRESS_TICK: Duration = Duration::from_millis(500);
/// Direct downloads running at once (the same backstop yt-dlp runs have).
const MAX_CONCURRENT: usize = 16;

/// Free space a download of unknown size always leaves on the disk.
const DISK_RESERVE: u64 = 512 * 1024 * 1024;

const PART_SUFFIX: &str = ".prismpart";
const STATE_SUFFIX: &str = ".prismpart.json";

static SLOTS: LazyLock<Arc<tokio::sync::Semaphore>> =
    LazyLock::new(|| Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT)));

// ── Probing ─────────────────────────────────────────────────────────────

/// What a link turns out to be, from one tiny ranged request.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkProbe {
    pub final_url: String,
    pub filename: String,
    pub size: Option<u64>,
    pub accept_ranges: bool,
    pub content_type: Option<String>,
    /// Strong ETag or Last-Modified, sent as If-Range when resuming.
    #[serde(skip)]
    pub validator: Option<String>,
}

impl LinkProbe {
    /// An HTML page is a link to a site, not to a file.
    pub fn is_web_page(&self) -> bool {
        self.content_type.as_deref().is_some_and(|t| t.to_ascii_lowercase().starts_with("text/html"))
    }
}

pub(crate) async fn probe(client: &reqwest::Client, url: &str) -> Result<LinkProbe, PrismError> {
    let resp = client
        .get(url)
        .header(RANGE, "bytes=0-0")
        .send()
        .await
        .map_err(|e| network_error(&e))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(status_error(status).0);
    }
    let headers = resp.headers();
    let text = |name| headers.get(name).and_then(|v: &reqwest::header::HeaderValue| v.to_str().ok());
    let final_url = resp.url().to_string();
    let accept_ranges = status == StatusCode::PARTIAL_CONTENT;
    let size = if accept_ranges {
        text(CONTENT_RANGE).and_then(content_range_total)
    } else {
        resp.content_length().filter(|n| *n > 0)
    };
    let validator = text(ETAG)
        .filter(|etag| !etag.starts_with("W/"))
        .or_else(|| text(LAST_MODIFIED))
        .map(str::to_string);
    let filename = text(CONTENT_DISPOSITION)
        .and_then(filename_from_disposition)
        .or_else(|| filename_from_url(&final_url))
        .map(|name| crate::torrent::safe_folder_name(&name))
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "download".to_string());
    Ok(LinkProbe {
        final_url,
        filename,
        size,
        accept_ranges,
        content_type: text(CONTENT_TYPE).map(str::to_string),
        validator,
    })
}

/// `bytes 100-199/12345` → 100.
fn content_range_start(value: &str) -> Option<u64> {
    let range = value.trim().strip_prefix("bytes")?.trim_start();
    range.split_once('-')?.0.trim().parse().ok()
}

/// `bytes 0-0/12345` → 12345 (`*` means unknown).
fn content_range_total(value: &str) -> Option<u64> {
    value.rsplit_once('/')?.1.trim().parse().ok()
}

/// RFC 6266: `filename*=UTF-8''…` (percent-encoded) wins over `filename="…"`.
fn filename_from_disposition(header: &str) -> Option<String> {
    let mut plain = None;
    for part in header.split(';').map(str::trim) {
        let Some((key, value)) = part.split_once('=') else { continue };
        let value = value.trim().trim_matches('"');
        match key.trim().to_ascii_lowercase().as_str() {
            "filename*" => {
                let encoded = value.splitn(3, '\'').nth(2).unwrap_or(value);
                if let Some(decoded) = percent_decode(encoded).filter(|d| !d.is_empty()) {
                    return Some(decoded);
                }
            }
            "filename" if !value.is_empty() => plain = Some(value.to_string()),
            _ => {}
        }
    }
    plain
}

fn filename_from_url(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok()?;
    let last = parsed.path_segments()?.rev().find(|s| !s.is_empty())?;
    percent_decode(last).filter(|name| !name.is_empty())
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

// ── Transfer ────────────────────────────────────────────────────────────

/// One file to fetch.
#[derive(Debug, Clone)]
pub(crate) struct Job {
    /// The link the user added — the identity a resume is matched on
    /// (the final URL may be a signed redirect that changes every time).
    pub source: String,
    /// Where requests go (after redirects).
    pub url: String,
    pub dest: PathBuf,
    pub size: Option<u64>,
    pub ranges: bool,
    pub validator: Option<String>,
    pub sha256: Option<String>,
    pub connections: usize,
}

/// Shared with the progress ticker and the cancel command.
#[derive(Clone)]
pub(crate) struct Transfer {
    pub downloaded: Arc<AtomicU64>,
    pub cancel: Arc<AtomicBool>,
    pub verifying: Arc<AtomicBool>,
    pub limiter: Arc<RateLimiter>,
    pub global: Arc<RateLimiter>,
}

impl Transfer {
    pub fn new(speed_limit: u64, global: Arc<RateLimiter>) -> Self {
        Transfer {
            downloaded: Arc::new(AtomicU64::new(0)),
            cancel: Arc::new(AtomicBool::new(false)),
            verifying: Arc::new(AtomicBool::new(false)),
            limiter: Arc::new(RateLimiter::new(speed_limit)),
            global,
        }
    }
}

#[derive(Debug)]
pub(crate) enum Halt {
    /// Stopped by the user; the partial file and its state stay for a resume.
    Cancelled,
    Failed(PrismError),
}

/// Download `job`, verify it, and move it into place. Returns the final path
/// (which differs from `job.dest` if a file of that name appeared meanwhile).
pub(crate) async fn transfer(client: &reqwest::Client, job: &Job, t: &Transfer) -> Result<PathBuf, Halt> {
    let part = with_suffix(&job.dest, PART_SUFFIX);
    let state_path = with_suffix(&job.dest, STATE_SUFFIX);

    let mut fresh = false;
    loop {
        let result = match job.size {
            Some(size) if job.ranges && size > 0 => ranged(client, job, t, &part, &state_path, size, fresh).await,
            _ => {
                claim_single_stream(&state_path, job).await;
                single_stream(client, job, t, &part).await
            }
        };
        match result {
            Ok(()) => break,
            // The server now serves a different file: start over, once.
            Err(Stop::Restart) if !fresh => {
                log::warn!("direct download: the file changed on the server; starting over");
                fresh = true;
            }
            Err(Stop::Restart) => {
                return Err(Halt::Failed(PrismError::new(
                    ErrorCode::Network,
                    "The file kept changing on the server while it downloaded",
                )))
            }
            Err(Stop::Cancelled) => return Err(Halt::Cancelled),
            Err(Stop::Failed(e)) => return Err(Halt::Failed(e)),
        }
    }

    if let Some(expected) = &job.sha256 {
        t.verifying.store(true, Ordering::Relaxed);
        let path = part.clone();
        let actual = tauri::async_runtime::spawn_blocking(move || crate::engine::sha256_file(&path))
            .await
            .map_err(|e| Halt::Failed(PrismError::new(ErrorCode::Unknown, format!("Checksum check failed: {e}"))))?
            .map_err(|e| Halt::Failed(io_error(e)))?;
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = tokio::fs::remove_file(&part).await;
            let _ = tokio::fs::remove_file(&state_path).await;
            return Err(Halt::Failed(
                PrismError::new(ErrorCode::Checksum, "The downloaded file doesn't match the expected SHA-256")
                    .with_detail(format!("expected {expected}\nactual   {actual}")),
            ));
        }
    }

    let dest = free_destination(&job.dest);
    tokio::fs::rename(&part, &dest).await.map_err(|e| Halt::Failed(io_error(e)))?;
    let _ = tokio::fs::remove_file(&state_path).await;
    Ok(dest)
}

enum Stop {
    Cancelled,
    Restart,
    Failed(PrismError),
}

/// One contiguous byte range of the file and how much of it is written.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Segment {
    start: u64,
    /// Inclusive. Can move down while running: a free connection may take
    /// over the second half (`next_segment`).
    end: u64,
    /// Bytes written *and handed to the OS* — what the saved state may claim
    /// (C-5).
    done: u64,
    /// Bytes written so far, flushed or not: where the connection really is.
    /// Splitting goes by this, so a new connection starts where the old one
    /// will actually stop, not up to `PUBLISH_EVERY` behind it. Not saved.
    #[serde(skip, default)]
    reached: u64,
    /// A connection is working on it (not saved: nothing is, after a restart).
    #[serde(skip, default)]
    busy: bool,
}

impl Segment {
    fn len(&self) -> u64 {
        self.end - self.start + 1
    }
    fn finished(&self) -> bool {
        self.done >= self.len()
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PartState {
    source: String,
    size: u64,
    validator: Option<String>,
    segments: Vec<Segment>,
}

fn plan_segments(size: u64, connections: usize) -> Vec<Segment> {
    let count = (size / MIN_SEGMENT).clamp(1, connections.max(1) as u64);
    let share = size / count;
    (0..count)
        .map(|i| {
            let start = i * share;
            let end = if i + 1 == count { size - 1 } else { start + share - 1 };
            Segment { start, end, done: 0, reached: 0, busy: false }
        })
        .collect()
}

/// The segment a free connection should fetch next, marked busy: one nobody
/// is on, else the second half of the one with most left to do — so a slow
/// connection's tail is shared out instead of the download waiting on it
/// alone (REVIEW 2026-09-26). None when nothing is worth splitting.
fn next_segment(segments: &mut Vec<Segment>) -> Option<usize> {
    if let Some(i) = segments.iter().position(|s| !s.finished() && !s.busy) {
        segments[i].busy = true;
        return Some(i);
    }
    let (victim, remaining) = segments
        .iter()
        .enumerate()
        .filter(|(_, s)| !s.finished())
        .map(|(i, s)| (i, s.len().saturating_sub(s.done.max(s.reached))))
        .max_by_key(|&(_, left)| left)?;
    if remaining < 2 * MIN_SEGMENT {
        return None;
    }
    let from = segments[victim].start + segments[victim].done.max(segments[victim].reached);
    let split = from + remaining / 2;
    let end = segments[victim].end;
    segments[victim].end = split - 1;
    segments.push(Segment { start: split, end, done: 0, reached: 0, busy: true });
    Some(segments.len() - 1)
}

/// Segments to resume from, if the saved state matches this exact file.
/// Without a validator there's no way to know the server's file is the same
/// one, so there's no resume.
async fn saved_segments(state_path: &Path, part: &Path, job: &Job, size: u64) -> Option<Vec<Segment>> {
    job.validator.as_ref()?;
    let state: PartState = serde_json::from_str(&tokio::fs::read_to_string(state_path).await.ok()?).ok()?;
    let part_len = tokio::fs::metadata(part).await.ok()?.len();
    let mut expected_start = 0;
    for seg in &state.segments {
        if seg.start != expected_start || seg.end < seg.start || seg.done > seg.len() {
            return None;
        }
        expected_start = seg.end + 1;
    }
    (state.source == job.source
        && state.size == size
        && state.validator == job.validator
        && part_len == size
        && expected_start == size)
        .then_some(state.segments)
}

/// Bytes of a `size`-byte download from `source` still to be written to
/// `dest`: all of it, less what a saved partial download of that same file
/// already holds.
fn still_needed(size: u64, dest: &Path, source: &str) -> u64 {
    let have = std::fs::read_to_string(with_suffix(dest, STATE_SUFFIX))
        .ok()
        .and_then(|text| serde_json::from_str::<PartState>(&text).ok())
        .filter(|state| state.source == source && state.size == size)
        .map(|state| state.segments.iter().map(|s| s.done.min(s.len())).sum::<u64>())
        .unwrap_or(0);
    size.saturating_sub(have)
}

async fn save_state(state_path: &Path, job: &Job, size: u64, segments: &[Segment]) {
    // No part file, nothing to resume: a Cancel deleted both while the
    // workers were still stopping, and the final save put the state file back
    // (Windows test run 2026-09-26). The part is the state file's name less
    // `.json`.
    let part = state_path.with_extension("");
    if !tokio::fs::try_exists(&part).await.unwrap_or(false) {
        return;
    }
    // In file order: splits append, and a resume checks the ranges are contiguous.
    let mut segments = segments.to_vec();
    segments.sort_by_key(|s| s.start);
    let state = PartState {
        source: job.source.clone(),
        size,
        validator: job.validator.clone(),
        segments,
    };
    let Ok(text) = serde_json::to_string(&state) else { return };
    // Every byte the state counts reached the OS before this snapshot (see
    // `ranged`); make it reach the disk before the state says so (C-5).
    if let Ok(file) = tokio::fs::OpenOptions::new().write(true).open(&part).await {
        if file.sync_data().await.is_err() {
            return;
        }
    }
    let tmp = with_suffix(state_path, ".tmp");
    if tokio::fs::write(&tmp, text).await.is_ok() {
        let _ = tokio::fs::rename(&tmp, state_path).await;
    }
}

async fn ranged(
    client: &reqwest::Client,
    job: &Job,
    t: &Transfer,
    part: &Path,
    state_path: &Path,
    size: u64,
    fresh: bool,
) -> Result<(), Stop> {
    let resumed = if fresh { None } else { saved_segments(state_path, part, job, size).await };
    let plan = match resumed {
        Some(segments) => {
            log::info!("direct download: resuming {} of {size} bytes", segments.iter().map(|s| s.done).sum::<u64>());
            segments
        }
        None => {
            let file = tokio::fs::File::create(part).await.map_err(|e| Stop::Failed(io_error(e)))?;
            // Reserve the whole file up front: out-of-space shows up now, not at 90%.
            file.set_len(size).await.map_err(|e| Stop::Failed(io_error(e)))?;
            let plan = plan_segments(size, job.connections);
            save_state(state_path, job, size, &plan).await;
            plan
        }
    };
    t.downloaded.store(plan.iter().map(|s| s.done).sum(), Ordering::Relaxed);

    // One worker per connection; each takes segments until none is left
    // (`next_segment`), so a resumed plan with more pieces than connections
    // still uses only as many.
    let count = job.connections.max(1);
    let segments = Arc::new(std::sync::Mutex::new(plan));
    let halt = Arc::new(AtomicBool::new(false));
    let workers: Vec<_> = (0..count)
        .map(|_| {
            let (client, job, part, segments, t, halt) =
                (client.clone(), job.clone(), part.to_path_buf(), segments.clone(), t.clone(), halt.clone());
            tauri::async_runtime::spawn(async move { fetch_segments(&client, &job, &part, &segments, &t, &halt).await })
        })
        .collect();

    // Persist progress while the workers run, so a crash loses seconds, not the file.
    let flushing = Arc::new(AtomicBool::new(true));
    let flusher = {
        let (flushing, segments, job, state_path) =
            (flushing.clone(), segments.clone(), job.clone(), state_path.to_path_buf());
        tauri::async_runtime::spawn(async move {
            while flushing.load(Ordering::Relaxed) {
                tokio::time::sleep(STATE_FLUSH).await;
                let snapshot = segments.lock().map(|s| s.clone()).unwrap_or_default();
                save_state(&state_path, &job, size, &snapshot).await;
            }
        })
    };

    let mut outcome: Result<(), Stop> = Ok(());
    for worker in workers {
        let result = worker.await.unwrap_or_else(|e| {
            Err(Stop::Failed(PrismError::new(ErrorCode::Unknown, format!("Download worker stopped: {e}"))))
        });
        // Report the most meaningful stop: cancel over restart over failure.
        outcome = match (outcome, result) {
            (Err(Stop::Cancelled), _) | (_, Err(Stop::Cancelled)) => Err(Stop::Cancelled),
            (Err(Stop::Restart), _) | (_, Err(Stop::Restart)) => Err(Stop::Restart),
            (Err(e), _) | (_, Err(e)) => Err(e),
            (Ok(()), Ok(())) => Ok(()),
        };
    }
    flushing.store(false, Ordering::Relaxed);
    let _ = flusher.await;
    let snapshot = segments.lock().map(|s| s.clone()).unwrap_or_default();
    save_state(state_path, job, size, &snapshot).await;
    if outcome.is_ok() && !snapshot.iter().all(Segment::finished) {
        return Err(Stop::Failed(PrismError::new(ErrorCode::Network, "The download ended before the whole file arrived")));
    }
    outcome
}

enum Attempt {
    Retry(PrismError),
    Fatal(PrismError),
    Restart,
    Cancelled,
}

/// One connection: fetch segments one after another until none is left.
async fn fetch_segments(
    client: &reqwest::Client,
    job: &Job,
    part: &Path,
    segments: &std::sync::Mutex<Vec<Segment>>,
    t: &Transfer,
    halt: &AtomicBool,
) -> Result<(), Stop> {
    loop {
        let next = segments.lock().ok().and_then(|mut s| next_segment(&mut s));
        let Some(index) = next else { return Ok(()) };
        fetch_segment(client, job, part, index, segments, t, halt).await?;
        if halt.load(Ordering::Relaxed) {
            return Ok(());
        }
    }
}

async fn fetch_segment(
    client: &reqwest::Client,
    job: &Job,
    part: &Path,
    index: usize,
    segments: &std::sync::Mutex<Vec<Segment>>,
    t: &Transfer,
    halt: &AtomicBool,
) -> Result<(), Stop> {
    let mut failures = 0u32;
    loop {
        if t.cancel.load(Ordering::Relaxed) {
            return Err(Stop::Cancelled);
        }
        // A sibling connection failed; its error is the one reported.
        if halt.load(Ordering::Relaxed) {
            return Ok(());
        }
        let Some(seg) = segments.lock().ok().map(|s| s[index]) else {
            return Err(Stop::Failed(PrismError::new(ErrorCode::Unknown, "Download state was lost")));
        };
        if seg.finished() {
            return Ok(());
        }
        match fetch_range(client, job, part, index, seg, segments, t).await {
            Ok(()) => failures = 0,
            Err(Attempt::Cancelled) => return Err(Stop::Cancelled),
            Err(Attempt::Restart) => {
                halt.store(true, Ordering::Relaxed);
                return Err(Stop::Restart);
            }
            Err(Attempt::Fatal(e)) => {
                halt.store(true, Ordering::Relaxed);
                return Err(Stop::Failed(e));
            }
            Err(Attempt::Retry(e)) => {
                failures += 1;
                if failures > SEGMENT_RETRIES {
                    halt.store(true, Ordering::Relaxed);
                    return Err(Stop::Failed(e));
                }
                backoff(failures, &t.cancel).await;
            }
        }
    }
}

async fn fetch_range(
    client: &reqwest::Client,
    job: &Job,
    part: &Path,
    index: usize,
    seg: Segment,
    segments: &std::sync::Mutex<Vec<Segment>>,
    t: &Transfer,
) -> Result<(), Attempt> {
    let from = seg.start + seg.done;
    let mut request = client.get(&job.url).header(RANGE, format!("bytes={from}-{}", seg.end));
    if let Some(validator) = &job.validator {
        request = request.header(IF_RANGE, validator);
    }
    let mut resp = request.send().await.map_err(|e| Attempt::Retry(network_error(&e)))?;
    match resp.status() {
        // A 206 must be the range asked for. A server (or a cache in front of
        // one) that answers with some other part would otherwise be written at
        // `from` and corrupt the file silently (REVIEW 2026-09-23 B-9).
        StatusCode::PARTIAL_CONTENT => {
            let start = resp
                .headers()
                .get(CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .and_then(content_range_start);
            // Fatal, not a retry: the same server will most likely answer
            // the same way, and the saved state still lets a retry resume.
            if start != Some(from) {
                return Err(Attempt::Fatal(PrismError::new(
                    ErrorCode::Network,
                    format!("The server sent a different part of the file than was asked for (wanted byte {from})"),
                )));
            }
        }
        // A full body instead of the range: If-Range failed, the file changed.
        StatusCode::OK => return Err(Attempt::Restart),
        status => {
            let (error, retry) = status_error(status);
            return Err(if retry { Attempt::Retry(error) } else { Attempt::Fatal(error) });
        }
    }

    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .open(part)
        .await
        .map_err(|e| Attempt::Fatal(io_error(e)))?;
    file.seek(SeekFrom::Start(from)).await.map_err(|e| Attempt::Fatal(io_error(e)))?;

    let mut position = from;
    // Bytes written but not yet counted in `done`. The saved state is what a
    // resume trusts, so it may only count bytes the OS has: tokio's
    // `write_all` returns once a chunk is buffered, and a crash then left the
    // state claiming bytes the (preallocated) file held as zeros — resumed as
    // zeros, unnoticed without a checksum (REVIEW 2026-09-28 C-5). Counted
    // after a flush; `save_state` syncs the file before it writes the state.
    let mut unpublished = 0u64;
    let publish = |bytes: u64| {
        if let Ok(mut s) = segments.lock() {
            let len = s[index].len();
            s[index].done = (s[index].done + bytes).min(len);
        }
    };
    // The end is read afresh for every chunk: another connection may have
    // taken over the second half of this segment (`next_segment`).
    let current_end = || segments.lock().map(|s| s[index].end).unwrap_or(seg.end);
    while position <= current_end() {
        if t.cancel.load(Ordering::Relaxed) {
            if file.flush().await.is_ok() {
                publish(unpublished);
            }
            return Err(Attempt::Cancelled);
        }
        let Some(chunk) = resp.chunk().await.map_err(|e| Attempt::Retry(network_error(&e)))? else {
            if file.flush().await.is_ok() {
                publish(unpublished);
            }
            return Err(Attempt::Retry(PrismError::new(ErrorCode::Network, "The connection closed early")));
        };
        let end = current_end();
        if position > end {
            break;
        }
        let room = (end + 1 - position) as usize;
        let chunk = if chunk.len() > room { chunk.slice(..room) } else { chunk };
        let n = chunk.len() as u64;
        t.limiter.acquire(n).await;
        t.global.acquire(n).await;
        file.write_all(&chunk).await.map_err(|e| Attempt::Fatal(io_error(e)))?;
        position += n;
        unpublished += n;
        if let Ok(mut s) = segments.lock() {
            s[index].reached = position - s[index].start;
        }
        if unpublished >= PUBLISH_EVERY {
            file.flush().await.map_err(|e| Attempt::Fatal(io_error(e)))?;
            publish(unpublished);
            unpublished = 0;
        }
        t.downloaded.fetch_add(n, Ordering::Relaxed);
    }
    file.flush().await.map_err(|e| Attempt::Fatal(io_error(e)))?;
    publish(unpublished);
    Ok(())
}

/// No ranges (or no size): one connection from the start; a failure restarts it.
/// A single-stream download can't resume (it restarts from byte 0), so it
/// saved no state — and without one, a retry after a failure or a relaunch
/// didn't recognise its own `.prismpart`: it chose `name (1)` and left the old
/// part file, possibly many GB, behind for good (REVIEW 2026-09-28 C-6). A
/// state naming only the source lets `choose_destination` hand the same path
/// back; it has no segments and no validator, so nothing ever resumes from it.
async fn claim_single_stream(state_path: &Path, job: &Job) {
    let state = PartState { source: job.source.clone(), size: 0, validator: None, segments: Vec::new() };
    let Ok(text) = serde_json::to_string(&state) else { return };
    let tmp = with_suffix(state_path, ".tmp");
    if tokio::fs::write(&tmp, text).await.is_ok() {
        let _ = tokio::fs::rename(&tmp, state_path).await;
    }
}

async fn single_stream(client: &reqwest::Client, job: &Job, t: &Transfer, part: &Path) -> Result<(), Stop> {
    let mut failures = 0u32;
    loop {
        match stream_whole(client, job, t, part).await {
            Ok(()) => return Ok(()),
            Err(Attempt::Cancelled) => return Err(Stop::Cancelled),
            Err(Attempt::Restart) => return Err(Stop::Restart),
            Err(Attempt::Fatal(e)) => return Err(Stop::Failed(e)),
            Err(Attempt::Retry(e)) => {
                failures += 1;
                if failures > SEGMENT_RETRIES {
                    return Err(Stop::Failed(e));
                }
                backoff(failures, &t.cancel).await;
            }
        }
    }
}

async fn stream_whole(client: &reqwest::Client, job: &Job, t: &Transfer, part: &Path) -> Result<(), Attempt> {
    t.downloaded.store(0, Ordering::Relaxed);
    let mut resp = client.get(&job.url).send().await.map_err(|e| Attempt::Retry(network_error(&e)))?;
    if !resp.status().is_success() {
        let (error, retry) = status_error(resp.status());
        return Err(if retry { Attempt::Retry(error) } else { Attempt::Fatal(error) });
    }
    let mut file = tokio::fs::File::create(part).await.map_err(|e| Attempt::Fatal(io_error(e)))?;
    // A server that never says how big the file is could stream forever and
    // fill the disk (REVIEW 2026-09-26 L6). Without a size, stop while some
    // room is still left; with one, hyper already refuses a longer body.
    let cap = stream_cap(job.size, part.parent().and_then(|dir| fs2::available_space(dir).ok()));
    let mut written = 0u64;
    while let Some(chunk) = resp.chunk().await.map_err(|e| Attempt::Retry(network_error(&e)))? {
        if t.cancel.load(Ordering::Relaxed) {
            return Err(Attempt::Cancelled);
        }
        let n = chunk.len() as u64;
        if written.saturating_add(n) > cap {
            return Err(Attempt::Fatal(PrismError::new(
                ErrorCode::DiskFull,
                "The server kept sending past the free disk space, with no size given — stopped",
            )));
        }
        t.limiter.acquire(n).await;
        t.global.acquire(n).await;
        file.write_all(&chunk).await.map_err(|e| Attempt::Fatal(io_error(e)))?;
        written += n;
        t.downloaded.fetch_add(n, Ordering::Relaxed);
    }
    file.flush().await.map_err(|e| Attempt::Fatal(io_error(e)))?;
    match job.size {
        Some(size) if written != size => {
            Err(Attempt::Retry(PrismError::new(ErrorCode::Network, "The connection closed before the whole file arrived")))
        }
        _ => Ok(()),
    }
}

/// Most bytes one connection may write: unbounded when the server gave a
/// size (hyper refuses a longer body), else the free space minus a reserve.
fn stream_cap(size: Option<u64>, free: Option<u64>) -> u64 {
    match (size, free) {
        (Some(_), _) | (None, None) => u64::MAX,
        (None, Some(free)) => free.saturating_sub(DISK_RESERVE),
    }
}

/// 0.5 s, 1 s, 2 s … capped at 10 s; returns early on cancel.
async fn backoff(failures: u32, cancel: &AtomicBool) {
    let total = Duration::from_millis(250u64.saturating_mul(1 << failures.min(10))).min(Duration::from_secs(10));
    let started = Instant::now();
    while started.elapsed() < total && !cancel.load(Ordering::Relaxed) {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Bytes-per-second token bucket; 0 = unlimited. Bursts up to one second.
pub struct RateLimiter {
    bps: AtomicU64,
    bucket: tokio::sync::Mutex<(Instant, f64)>,
}

impl RateLimiter {
    pub fn new(bps: u64) -> Self {
        RateLimiter { bps: AtomicU64::new(bps), bucket: tokio::sync::Mutex::new((Instant::now(), 0.0)) }
    }

    pub fn set(&self, bps: u64) {
        self.bps.store(bps, Ordering::Relaxed);
    }

    async fn acquire(&self, bytes: u64) {
        let bps = self.bps.load(Ordering::Relaxed);
        if bps == 0 {
            return;
        }
        let wait = {
            let mut bucket = self.bucket.lock().await;
            let now = Instant::now();
            let rate = bps as f64;
            let refilled = bucket.1 + now.duration_since(bucket.0).as_secs_f64() * rate;
            bucket.0 = now;
            bucket.1 = refilled.min(rate) - bytes as f64;
            if bucket.1 < 0.0 {
                Duration::from_secs_f64(-bucket.1 / rate)
            } else {
                Duration::ZERO
            }
        };
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
    }
}

// ── Helpers ─────────────────────────────────────────────────────────────

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(suffix);
    PathBuf::from(name)
}

/// `wanted`, then `name (1).ext`, `name (2).ext`… up to a bound.
fn numbered(wanted: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    let parent = wanted.parent().unwrap_or(Path::new(""));
    let stem = wanted.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = wanted.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    std::iter::once(wanted.to_path_buf()).chain((1..10_000).map(move |n| parent.join(format!("{stem} ({n}){ext}"))))
}

/// Where a direct download writes.
///
/// Before 2.0.1 an unfinished download of the same *name* was resumed,
/// whoever it belonged to: two links that both end in `/latest/download` took
/// one path, the second failed the first's source check, and it truncated the
/// first's `.prismpart` (REVIEW 2026-09-23 B-4). Now a path is taken only
///
/// - when this id held it last time (a pause or retry resumes its own file), or
/// - when its saved state names this same source (a resume after relaunch), or
/// - when nothing is there: no file, no `.prismpart`, no state.
///
/// Never a path another running download has reserved (`taken`).
pub(crate) fn choose_destination(wanted: &Path, source: &str, previous: Option<&Path>, taken: &[PathBuf]) -> PathBuf {
    let is_taken = |p: &Path| taken.iter().any(|t| t == p);
    if let Some(prev) = previous {
        if !is_taken(prev) && numbered(wanted).any(|c| c == prev) {
            return prev.to_path_buf();
        }
    }
    let ours = |p: &Path| {
        std::fs::read_to_string(with_suffix(p, STATE_SUFFIX))
            .ok()
            .and_then(|t| serde_json::from_str::<PartState>(&t).ok())
            .is_some_and(|state| state.source == source)
    };
    let free = |p: &Path| !p.exists() && !with_suffix(p, PART_SUFFIX).exists() && !with_suffix(p, STATE_SUFFIX).exists();
    numbered(wanted)
        .find(|c| !is_taken(c) && (ours(c) || free(c)))
        .unwrap_or_else(|| wanted.to_path_buf())
}

/// `name.ext`, or `name (1).ext`, `name (2).ext`… — never an existing file.
/// A path next to `wanted` that nothing occupies yet. Shared with the
/// converter: "never overwrite someone's file" deserves one implementation.
pub(crate) fn free_destination(wanted: &Path) -> PathBuf {
    numbered(wanted).find(|candidate| !candidate.exists()).unwrap_or_else(|| wanted.to_path_buf())
}

fn network_error(e: &reqwest::Error) -> PrismError {
    if refused_private_address(e) {
        return PrismError::new(ErrorCode::InvalidInput, PRIVATE_ADDRESS_HELP);
    }
    let code = if e.is_timeout() { ErrorCode::Timeout } else { ErrorCode::Network };
    PrismError::new(code, format!("Connection problem: {e}"))
}

/// The error for an HTTP status, and whether retrying the request can help.
fn status_error(status: StatusCode) -> (PrismError, bool) {
    let (code, retry) = match status.as_u16() {
        401 | 403 => (ErrorCode::Forbidden, false),
        404 | 410 => (ErrorCode::Unavailable, false),
        416 => (ErrorCode::Network, true),
        429 => (ErrorCode::RateLimited, true),
        500..=599 => (ErrorCode::Network, true),
        _ => (ErrorCode::Unknown, false),
    };
    (PrismError::new(code, format!("The server answered HTTP {status}")), retry)
}

fn io_error(e: std::io::Error) -> PrismError {
    let code = match e.raw_os_error() {
        // ENOSPC (unix) / ERROR_DISK_FULL (Windows)
        #[cfg(unix)]
        Some(28) => ErrorCode::DiskFull,
        #[cfg(windows)]
        Some(112) => ErrorCode::DiskFull,
        _ if e.kind() == std::io::ErrorKind::PermissionDenied => ErrorCode::Permission,
        _ => ErrorCode::Unknown,
    };
    PrismError::new(code, format!("Could not write the file: {e}"))
}

fn checked_url(url: &str) -> Result<url::Url, PrismError> {
    url::Url::parse(url.trim())
        .ok()
        .filter(|u| matches!(u.scheme(), "http" | "https"))
        .ok_or_else(|| PrismError::new(ErrorCode::InvalidInput, "Direct downloads need an http(s) link"))
}

/// The proxy setting as reqwest's proxy. HTTP(S) and SOCKS alike: SOCKS
/// used to be refused here, so anyone who set one found every direct
/// download failing (REVIEW 2026-09-26). `socks5h` resolves names at the
/// proxy, as a privacy proxy should.
fn proxy_for(url: &str) -> Result<reqwest::Proxy, PrismError> {
    reqwest::Proxy::all(url).map_err(|e| PrismError::new(ErrorCode::InvalidInput, format!("Invalid proxy: {e}")))
}

/// A current browser's User-Agent. Many file hosts and CDNs refuse, or send
/// an error page to, a client that doesn't look like a browser; the setting
/// ("Identify as a browser", on by default) chooses it over Prism's own.
#[cfg(target_os = "macos")]
const BROWSER_USER_AGENT: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
#[cfg(target_os = "windows")]
const BROWSER_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const BROWSER_USER_AGENT: &str =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

/// A Referer a download may send: an http(s) URL of sane length. Some hosts
/// serve a file only to the page that links it.
pub(crate) fn valid_referer(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.len() > 2048 || s.chars().any(char::is_control) {
        return None;
    }
    let u = url::Url::parse(s).ok()?;
    (matches!(u.scheme(), "http" | "https") && u.host_str().is_some()).then(|| u.to_string())
}

/// For URLs a remote site chose (thumbnails in a video's metadata): never
/// follows a redirect to a loopback, private or link-local address.
pub(crate) fn client_public_only(app: &AppHandle) -> Result<reqwest::Client, PrismError> {
    build_client(app, None, true)
}

/// Whether `ip` is an address on the public internet: not this machine, the
/// LAN, link-local (cloud metadata lives at 169.254.169.254), carrier NAT,
/// unique-local IPv6, multicast or reserved space. An IPv4 address carried
/// inside IPv6 (mapped, compatible or NAT64) is judged as that IPv4 address.
pub(crate) fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _] = v4.octets();
            !(v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_multicast()
                || a == 0
                || a >= 240
                || (a == 100 && (64..128).contains(&b))
                || (a == 192 && b == 0 && c == 0)
                || (a == 198 && (18..20).contains(&b)))
        }
        IpAddr::V6(v6) => {
            let seg = v6.segments();
            let embedded = |high: u16, low: u16| Ipv4Addr::new((high >> 8) as u8, high as u8, (low >> 8) as u8, low as u8);
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_public_ip(IpAddr::V4(v4));
            }
            // NAT64 (64:ff9b::/96), and the old IPv4-compatible form.
            if seg[..6] == [0x64, 0xff9b, 0, 0, 0, 0] || (seg[..6] == [0; 6] && !v6.is_loopback() && !v6.is_unspecified()) {
                return is_public_ip(IpAddr::V4(embedded(seg[6], seg[7])));
            }
            let first = seg[0];
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (first & 0xfe00) == 0xfc00 // unique local
                || (first & 0xffc0) == 0xfe80 // link local
                || (first & 0xffc0) == 0xfec0) // site local
        }
    }
}

/// Why a connection was refused. A type of its own so `network_error` can
/// find it behind reqwest's wrapping and say what happened.
#[derive(Debug)]
struct PrivateAddress;

impl std::fmt::Display for PrivateAddress {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a public link led to a private network address")
    }
}

impl std::error::Error for PrivateAddress {}

const PRIVATE_ADDRESS_HELP: &str =
    "This link leads to an address on a private network, so Prism didn't follow it. If the device is yours, paste a link that uses its local address";

/// Whether this request failed because it was refused a private address.
pub(crate) fn refused_private_address(e: &reqwest::Error) -> bool {
    let mut source: Option<&(dyn std::error::Error + 'static)> = Some(e);
    while let Some(err) = source {
        if err.is::<PrivateAddress>() {
            return true;
        }
        source = err.source();
    }
    false
}

/// Looks names up as usual, then drops every answer that isn't on the public
/// internet. Checking a name before connecting isn't enough: it can resolve
/// differently the second time, and this is the lookup the connection uses.
///
/// The computer's own proxy is let through by name. It's the user's choice, it
/// is often on the LAN (`proxy.lan`), and refusing it failed every download.
struct PublicOnlyResolver {
    system_proxies: Vec<String>,
}

impl reqwest::dns::Resolve for PublicOnlyResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let is_proxy = self.system_proxies.iter().any(|p| p.eq_ignore_ascii_case(name.as_str()));
        Box::pin(async move {
            let allowed: Vec<std::net::SocketAddr> = tokio::net::lookup_host((name.as_str(), 0))
                .await?
                .filter(|a| is_proxy || is_public_ip(a.ip()))
                .collect();
            if allowed.is_empty() {
                return Err(Box::new(PrivateAddress) as Box<dyn std::error::Error + Send + Sync>);
            }
            Ok(Box::new(allowed.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// The host names of the proxies reqwest finds by itself (`HTTPS_PROXY` and
/// the like). Asked of the same code reqwest uses, so the two agree.
fn proxy_names(matcher: &hyper_util::client::proxy::matcher::Matcher) -> Vec<String> {
    ["http://example.com/", "https://example.com/"]
        .iter()
        .filter_map(|url| matcher.intercept(&url.parse().ok()?))
        .filter_map(|proxy| proxy.uri().host().map(str::to_string))
        .collect()
}

/// Keeps a client on the public internet, however a remote server answers:
/// no redirect to a private address and no DNS answer pointing at one. Behind
/// a proxy, the proxy does the lookups (and may itself be on the LAN), so only
/// addresses written out in a redirect can be checked.
pub(crate) fn stay_on_public_internet(builder: reqwest::ClientBuilder, behind_proxy: bool) -> reqwest::ClientBuilder {
    let system_proxies = if behind_proxy {
        Vec::new()
    } else {
        proxy_names(&hyper_util::client::proxy::matcher::Matcher::from_system())
    };
    stay_public(builder, behind_proxy, system_proxies)
}

fn stay_public(builder: reqwest::ClientBuilder, behind_proxy: bool, system_proxies: Vec<String>) -> reqwest::ClientBuilder {
    let refused = system_proxies.clone();
    let builder = builder.redirect(reqwest::redirect::Policy::custom(move |attempt| {
        let private = attempt.url().host().is_some_and(|h| match h {
            url::Host::Ipv4(ip) => !is_public_ip(IpAddr::V4(ip)),
            url::Host::Ipv6(ip) => !is_public_ip(IpAddr::V6(ip)),
            // The proxy's own name is allowed for connecting through it, not as
            // somewhere a site can send Prism.
            url::Host::Domain(d) => d.eq_ignore_ascii_case("localhost") || refused.iter().any(|p| p.eq_ignore_ascii_case(d)),
        });
        if private {
            attempt.error(PrivateAddress)
        } else if attempt.previous().len() >= 10 {
            attempt.error("too many redirects")
        } else {
            attempt.follow()
        }
    }));
    if behind_proxy {
        builder
    } else {
        builder.dns_resolver(Arc::new(PublicOnlyResolver { system_proxies }))
    }
}

/// Whether a link the user gave Prism plainly names something on their own
/// network: a private address, or a name only a local network can answer.
/// Decided from the text alone. What a name resolves to can't show intent,
/// because whoever runs a public domain chooses its DNS answers.
pub(crate) fn names_local_network(url: &str) -> bool {
    let Ok(url) = url::Url::parse(url) else { return false };
    match url.host() {
        Some(url::Host::Ipv4(ip)) => !is_public_ip(ip.into()),
        Some(url::Host::Ipv6(ip)) => !is_public_ip(ip.into()),
        Some(url::Host::Domain(name)) => {
            let name = name.trim_end_matches('.').to_ascii_lowercase();
            !name.contains('.')
                || [".localhost", ".local", ".lan", ".home", ".internal", ".intranet", ".home.arpa"]
                    .iter()
                    .any(|suffix| name.ends_with(suffix))
        }
        None => false,
    }
}

/// The direct engine's client for a link the user gave it, sending `referer`
/// with every request. A public link stays public; a NAS link can reach the NAS.
fn client_with(app: &AppHandle, url: &str, referer: Option<&str>) -> Result<reqwest::Client, PrismError> {
    build_client(app, referer, !names_local_network(url))
}

fn build_client(app: &AppHandle, referer: Option<&str>, public_only: bool) -> Result<reqwest::Client, PrismError> {
    let agent = if crate::setting_bool(app, "browserUserAgent", true) {
        BROWSER_USER_AGENT
    } else {
        concat!("Prism/", env!("CARGO_PKG_VERSION"))
    };
    let mut builder = reqwest::Client::builder()
        .user_agent(agent)
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT);
    let proxy = crate::proxy_url(app);
    builder = if public_only {
        stay_on_public_internet(builder, proxy.is_some())
    } else {
        builder.redirect(reqwest::redirect::Policy::limited(10))
    };
    if crate::force_ipv4(app) {
        builder = builder.local_address(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
    }
    if let Some(proxy) = proxy {
        builder = builder.proxy(proxy_for(&proxy)?);
    }
    if let Some(value) = referer.and_then(|r| reqwest::header::HeaderValue::from_str(r).ok()) {
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert(reqwest::header::REFERER, value);
        builder = builder.default_headers(headers);
    }
    builder
        .build()
        .map_err(|e| PrismError::new(ErrorCode::Unknown, format!("Failed to create HTTP client: {e}")))
}

// ── Commands ────────────────────────────────────────────────────────────

pub struct HttpEngine {
    active: tokio::sync::Mutex<HashMap<String, Arc<AtomicBool>>>,
    global: Arc<RateLimiter>,
    /// The path each download writes to (id → path), claimed atomically with
    /// choosing it so two downloads with one name can't share a file (B-4).
    /// Kept while an item is paused, so it resumes into its own file; freed
    /// when it finishes or fails.
    reserved: tokio::sync::Mutex<HashMap<String, PathBuf>>,
}

impl HttpEngine {
    /// Direct downloads in progress (for the quit confirmation).
    pub async fn active_count(&self) -> usize {
        self.active.lock().await.len()
    }

    pub fn new() -> Self {
        HttpEngine {
            active: tokio::sync::Mutex::new(HashMap::new()),
            global: Arc::new(RateLimiter::new(0)),
            reserved: tokio::sync::Mutex::new(HashMap::new()),
        }
    }
}

/// What a link is: a file (name, size, resumable) or a web page.
#[tauri::command]
pub async fn probe_direct_link(app: AppHandle, url: String, referer: Option<String>) -> Result<LinkProbe, PrismError> {
    let url = checked_url(&url)?;
    let referer = referer.as_deref().and_then(valid_referer);
    probe(&client_with(&app, url.as_str(), referer.as_deref())?, url.as_str()).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn start_http_download(
    app: AppHandle,
    id: String,
    url: String,
    output_dir: String,
    filename: Option<String>,
    sha256: Option<String>,
    speed_limit: Option<u64>,
    filename_template: Option<String>,
    template_vars: Option<crate::template::TemplateVars>,
    // The page the link was found on, for hosts that check it.
    referer: Option<String>,
) -> Result<(), PrismError> {
    // Taken before the first await: the probe can take over a minute, and a
    // stop in that time must be seen (B-5).
    let ticket = crate::jobs::begin(&id);
    let source = checked_url(&url)?;
    let sha256 = sha256.map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty());
    if sha256.as_deref().is_some_and(|s| s.len() != 64 || !s.chars().all(|c| c.is_ascii_hexdigit())) {
        return Err(PrismError::new(ErrorCode::InvalidInput, "A SHA-256 checksum is 64 hexadecimal characters"));
    }
    let dir = crate::validate_download_path(&output_dir, &crate::picked_dirs(&app))
        .map_err(|e| PrismError::new(ErrorCode::Permission, e))?;
    let dir = PathBuf::from(dir);
    tokio::fs::create_dir_all(&dir).await.map_err(io_error)?;

    let referer = referer.as_deref().and_then(valid_referer);
    let client = client_with(&app, source.as_str(), referer.as_deref())?;
    let link = probe(&client, source.as_str()).await?;
    if link.is_web_page() {
        return Err(PrismError::new(ErrorCode::Unsupported, "That link opens a web page, not a file"));
    }
    let wanted = match filename_template.filter(|t| !t.trim().is_empty()) {
        // A file name template names it and may add subfolders; the server's
        // own name is its {filename}.
        Some(template) => {
            let mut vars = template_vars.unwrap_or_default();
            vars.filename = Some(link.filename.clone());
            let rel = crate::template::render(&template, &vars)
                .map_err(|e| PrismError::new(ErrorCode::InvalidInput, format!("File name template: {e}")))?;
            let path = dir.join(rel);
            crate::validate_download_path(&path.to_string_lossy(), &crate::picked_dirs(&app))
                .map_err(|e| PrismError::new(ErrorCode::Permission, e))?;
            if let Some(parent) = path.parent() {
                tokio::fs::create_dir_all(parent).await.map_err(io_error)?;
            }
            path
        }
        None => dir.join(
            filename
                .map(|f| crate::torrent::safe_folder_name(&f))
                .filter(|f| !f.is_empty())
                .unwrap_or_else(|| link.filename.clone()),
        ),
    };
    let slot = SLOTS.clone().try_acquire_owned().map_err(|_| {
        PrismError::new(ErrorCode::Busy, format!("Too many direct downloads running at once (limit {MAX_CONCURRENT})"))
    })?;
    let engine = app.state::<HttpEngine>();
    // Resume only this download's own unfinished file; never overwrite or
    // share anyone else's (see `choose_destination`).
    let dest = {
        let mut reserved = engine.reserved.lock().await;
        let previous = reserved.remove(&id);
        let taken: Vec<PathBuf> = reserved.values().cloned().collect();
        // Disk checks, off the async workers. The lock is held throughout so
        // two downloads with one name can't both be given the same path.
        let (candidate, link_source) = (wanted.clone(), source.as_str().to_owned());
        let dest = tauri::async_runtime::spawn_blocking(move || {
            choose_destination(&candidate, &link_source, previous.as_deref(), &taken)
        })
        .await
        .map_err(|e| PrismError::new(ErrorCode::Unknown, format!("Couldn't choose where to save: {e}")))?;
        reserved.insert(id.clone(), dest.clone());
        dest
    };
    // Space for what is still to come: a resumed download already holds the
    // bytes it has, and a 90%-done file used to be refused for want of room
    // for all of it (REVIEW 2026-09-26).
    if let Some(size) = link.size {
        let (folder, file, link_source) = (dir.clone(), dest.clone(), source.as_str().to_owned());
        let space = tauri::async_runtime::spawn_blocking(move || {
            fs2::available_space(&folder).ok().map(|available| (available, still_needed(size, &file, &link_source)))
        })
        .await
        .ok()
        .flatten();
        if let Some((available, needed)) = space {
            if available < needed {
                // The path stays reserved: freeing space and retrying resumes it.
                return Err(PrismError::new(
                    ErrorCode::DiskFull,
                    format!("Not enough disk space: need {} MB free, have {} MB", needed / 1_048_576, available / 1_048_576),
                ));
            }
        }
    }
    let transfer_state = Transfer::new(speed_limit.unwrap_or(0), engine.global.clone());
    {
        let mut active = engine.active.lock().await;
        if ticket.cancelled() {
            // The path stays reserved for this id: a resume goes back to it.
            log::info!("direct download {id}: stopped before it started");
            return Ok(());
        }
        if let Some(previous) = active.insert(id.clone(), transfer_state.cancel.clone()) {
            previous.store(true, Ordering::Relaxed);
        }
    }
    drop(ticket);
    let job = Job {
        source: source.to_string(),
        url: link.final_url.clone(),
        dest,
        size: link.size,
        ranges: link.accept_ranges,
        validator: link.validator.clone(),
        sha256,
        connections: DEFAULT_CONNECTIONS,
    };
    log::info!(
        "direct download {id}: started ({})",
        if job.ranges && job.size.is_some() { "ranged" } else { "single stream" }
    );

    tauri::async_runtime::spawn(async move {
        let _slot = slot;
        let finished = Arc::new(AtomicBool::new(false));
        let ticker = tauri::async_runtime::spawn(progress_ticker(
            app.clone(),
            id.clone(),
            job.size,
            transfer_state.clone(),
            finished.clone(),
        ));
        let result = transfer(&client, &job, &transfer_state).await;
        finished.store(true, Ordering::Relaxed);
        let _ = ticker.await;

        // Superseded or cancelled: whoever stopped this run owns the id now.
        let engine = app.state::<HttpEngine>();
        {
            let mut active = engine.active.lock().await;
            match active.get(&id) {
                Some(current) if Arc::ptr_eq(current, &transfer_state.cancel) => {
                    active.remove(&id);
                }
                _ => return,
            }
        }
        // Finished or failed: the name is free again. (A failed download's
        // state file still names its source, so a retry resumes it.)
        engine.reserved.lock().await.remove(&id);
        let complete = match result {
            Err(Halt::Cancelled) => return,
            Ok(path) => {
                let path = path.to_string_lossy().into_owned();
                // Disk work (a move can be a copy across volumes): off the
                // async workers (REVIEW 2026-09-26 M3).
                let finish_app = app.clone();
                let finished = tauri::async_runtime::spawn_blocking(move || {
                    let path = crate::postprocess::move_file(&finish_app, &path).unwrap_or(path);
                    crate::quarantine::mark_downloaded(&path);
                    crate::ledger::record(&finish_app, &path);
                    let file_size = std::fs::metadata(&path).ok().map(|m| m.len());
                    (path, file_size)
                })
                .await;
                let Ok((path, file_size)) = finished else {
                    log::warn!("direct download {id}: finishing the file failed");
                    crate::finished::emit(
                        &app,
                        DownloadComplete {
                            id: id.clone(),
                            success: false,
                            error: Some(PrismError::new(ErrorCode::Unknown, "Finishing the downloaded file failed")),
                            file_path: None,
                            file_size: None,
                            actual_height: None,
                            output_folder: None,
                        },
                    );
                    return;
                };
                log::info!("direct download {id}: finished");
                DownloadComplete {
                    id: id.clone(),
                    success: true,
                    error: None,
                    file_path: Some(path),
                    file_size,
                    actual_height: None,
                    output_folder: None,
                }
            }
            Err(Halt::Failed(error)) => {
                log::warn!("direct download {id}: failed: {}", error.summary);
                DownloadComplete {
                    id: id.clone(),
                    success: false,
                    error: Some(error),
                    file_path: None,
                    file_size: None,
                    actual_height: None,
                    output_folder: None,
                }
            }
        };
        crate::finished::emit(&app, complete);
    });
    Ok(())
}

async fn progress_ticker(app: AppHandle, id: String, size: Option<u64>, t: Transfer, finished: Arc<AtomicBool>) {
    let mut last_bytes = t.downloaded.load(Ordering::Relaxed);
    let mut last_at = Instant::now();
    let mut speed = 0.0f64;
    while !finished.load(Ordering::Relaxed) {
        tokio::time::sleep(PROGRESS_TICK).await;
        let bytes = t.downloaded.load(Ordering::Relaxed);
        let elapsed = last_at.elapsed().as_secs_f64().max(0.001);
        let instant = bytes.saturating_sub(last_bytes) as f64 / elapsed;
        speed = if speed == 0.0 { instant } else { speed * 0.7 + instant * 0.3 };
        (last_bytes, last_at) = (bytes, Instant::now());
        let total = size.unwrap_or(0);
        crate::queue::emit_progress(
            &app,
            &id,
            &DownloadProgress {
                id: id.clone(),
                downloaded_bytes: bytes,
                total_bytes: total,
                progress: if total > 0 { (bytes as f64 / total as f64 * 100.0).min(100.0) } else { 0.0 },
                speed,
                eta: if speed > 0.0 && total > bytes { (total - bytes) as f64 / speed } else { 0.0 },
                stage: t.verifying.load(Ordering::Relaxed).then_some("processing"),
            },
        );
    }
}

/// Stop a direct download, keeping the partial file so it can resume.
#[tauri::command]
pub async fn cancel_http_download(app: AppHandle, id: String) -> Result<(), String> {
    crate::jobs::cancel(&id);
    if let Some(cancel) = app.state::<HttpEngine>().active.lock().await.remove(&id) {
        cancel.store(true, Ordering::Relaxed);
    }
    Ok(())
}

/// Cancel, not pause: stop a direct download and delete its preallocated
/// `.prismpart` (full size on disk from the first byte) and state file, and
/// free its name (Windows test run 2026-09-26: a cancelled 1 GB download left
/// 1 GB behind).
pub async fn discard_http_download(app: &AppHandle, id: &str) {
    crate::jobs::cancel(id);
    let engine = app.state::<HttpEngine>();
    let claimed = engine.reserved.lock().await.remove(id);
    if let Some(cancel) = engine.active.lock().await.remove(id) {
        cancel.store(true, Ordering::Relaxed);
    }
    let Some(dest) = claimed else { return };
    let files = vec![with_suffix(&dest, PART_SUFFIX), with_suffix(&dest, STATE_SUFFIX)];
    log::info!("direct download {id}: removing its partial file");
    let _ = tauri::async_runtime::spawn_blocking(move || crate::postprocess::remove_files(&files)).await;
}

/// Session-wide limit for direct downloads (quiet hours), on top of per-item limits.
#[tauri::command]
pub async fn set_http_rate_limit(app: AppHandle, bytes_per_second: u64) -> Result<(), String> {
    app.state::<HttpEngine>().global.set(bytes_per_second);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;

    // Regression (REVIEW 2026-09-26): a resume needs room for the rest only.
    #[test]
    fn a_resume_needs_space_only_for_what_is_left() {
        let dir = std::env::temp_dir().join(format!("prism-still-needed-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dest = dir.join("big.iso");
        assert_eq!(still_needed(1000, &dest, "https://a/big.iso"), 1000, "nothing saved yet");
        let state = PartState {
            source: "https://a/big.iso".into(),
            size: 1000,
            validator: Some("\"v1\"".into()),
            segments: vec![Segment { start: 0, end: 499, done: 500, reached: 0, busy: false }, Segment { start: 500, end: 999, done: 400, reached: 0, busy: false }],
        };
        std::fs::write(with_suffix(&dest, STATE_SUFFIX), serde_json::to_string(&state).unwrap()).unwrap();
        assert_eq!(still_needed(1000, &dest, "https://a/big.iso"), 100);
        assert_eq!(still_needed(1000, &dest, "https://b/other.iso"), 1000, "another file's state");
        assert_eq!(still_needed(2000, &dest, "https://a/big.iso"), 2000, "the file changed size");
        let _ = std::fs::remove_dir_all(&dir);
    }

    const MIB: u64 = 1024 * 1024;

    fn seg(start: u64, end: u64, done: u64, busy: bool) -> Segment {
        Segment { start, end, done, reached: 0, busy }
    }

    // R5.2: a free connection takes the second half of the biggest remainder.
    #[test]
    fn a_free_connection_splits_the_largest_remainder() {
        let mut plan = vec![seg(0, 16 * MIB - 1, 16 * MIB, false), seg(16 * MIB, 64 * MIB - 1, 8 * MIB, true)];
        let taken = next_segment(&mut plan).unwrap();
        assert_eq!(taken, 2);
        // The busy one had 40 MiB left from 24 MiB: it keeps 24–44, the new one 44–64.
        assert_eq!(plan[1].end, 44 * MIB - 1);
        assert_eq!(plan[2], seg(44 * MIB, 64 * MIB - 1, 0, true));
        // Every byte is still covered exactly once.
        let mut sorted = plan.clone();
        sorted.sort_by_key(|s| s.start);
        assert!(sorted.windows(2).all(|w| w[0].end + 1 == w[1].start));
        assert_eq!(sorted.last().unwrap().end, 64 * MIB - 1);
    }

    #[test]
    fn unclaimed_segments_go_first_and_small_tails_are_left_alone() {
        let mut plan = vec![seg(0, 9, 0, true), seg(10, 19, 0, false)];
        assert_eq!(next_segment(&mut plan), Some(1));
        assert!(plan[1].busy);
        // Both busy and too small to split: nothing to do.
        assert_eq!(next_segment(&mut plan), None);
    }

    #[test]
    fn only_plain_web_pages_are_sent_as_referers() {
        assert_eq!(valid_referer("https://example.com/page?x=1").as_deref(), Some("https://example.com/page?x=1"));
        assert_eq!(valid_referer("file:///etc/passwd"), None);
        assert_eq!(valid_referer("https://a.com/\r\nX-Evil: 1"), None);
        assert_eq!(valid_referer(&format!("https://a.com/{}", "x".repeat(3000))), None);
    }

    #[test]
    fn every_proxy_scheme_prism_accepts_works_for_direct_downloads() {
        for url in ["http://127.0.0.1:8080", "https://proxy.example:443", "socks5://127.0.0.1:1080", "socks5h://u:p@127.0.0.1:1080", "socks4://127.0.0.1:1080"] {
            assert!(crate::parse_proxy_url(url).is_some(), "{url} is not a proxy the setting accepts");
            let proxy = proxy_for(url).unwrap_or_else(|e| panic!("{url}: {}", e.summary));
            reqwest::Client::builder().proxy(proxy).build().unwrap_or_else(|e| panic!("{url}: {e}"));
        }
    }

    #[test]
    fn reads_the_start_of_a_content_range() {
        assert_eq!(content_range_start("bytes 100-199/1000"), Some(100));
        assert_eq!(content_range_start("bytes 0-0/*"), Some(0));
        assert_eq!(content_range_start("bytes */1000"), None);
        assert_eq!(content_range_start("items 1-2/3"), None);
    }

    #[test]
    fn plans_segments_that_cover_the_file_exactly() {
        let size = 10 * 1024 * 1024 + 7;
        let plan = plan_segments(size, 4);
        assert_eq!(plan.len(), 2, "10 MiB at 4 MiB minimum share → 2 connections");
        assert_eq!(plan[0].start, 0);
        assert_eq!(plan.last().unwrap().end, size - 1);
        for pair in plan.windows(2) {
            assert_eq!(pair[0].end + 1, pair[1].start);
        }
        assert_eq!(plan_segments(100, 4), vec![Segment { start: 0, end: 99, done: 0, reached: 0, busy: false }]);
        assert_eq!(plan_segments(64 * 1024 * 1024, 4).len(), 4);
    }

    #[test]
    fn reads_filenames_from_headers_and_urls() {
        assert_eq!(filename_from_disposition(r#"attachment; filename="report.pdf""#).as_deref(), Some("report.pdf"));
        assert_eq!(
            filename_from_disposition(r#"attachment; filename="fallback.txt"; filename*=UTF-8''na%C3%AFve%20file.txt"#).as_deref(),
            Some("naïve file.txt")
        );
        assert_eq!(filename_from_disposition("inline"), None);
        assert_eq!(filename_from_url("https://x.org/pub/debian-13.5.0-amd64-netinst.iso?sig=1").as_deref(), Some("debian-13.5.0-amd64-netinst.iso"));
        assert_eq!(filename_from_url("https://x.org/a%20b.zip").as_deref(), Some("a b.zip"));
        // Regression (REVIEW 2026-09-26 L6): no size means the disk's free
        // space, less a reserve, is the limit.
        assert_eq!(stream_cap(Some(10), Some(5)), u64::MAX);
        assert_eq!(stream_cap(None, Some(DISK_RESERVE + 100)), 100);
        assert_eq!(stream_cap(None, Some(10)), 0);
        assert_eq!(stream_cap(None, None), u64::MAX);
        // An escape at the very end decodes too.
        assert_eq!(filename_from_url("https://x.org/a%20").as_deref(), Some("a "));
        assert_eq!(filename_from_url("https://x.org/"), None);
        assert_eq!(content_range_total("bytes 0-0/12345"), Some(12345));
        assert_eq!(content_range_total("bytes 0-0/*"), None);
    }

    // ── A tiny HTTP server with optional Range support ──────────────────

    struct Server {
        body: Vec<u8>,
        ranges: bool,
        etag: std::sync::Mutex<String>,
        /// Cut the first response after this many body bytes.
        drop_first_after: Option<usize>,
        /// Answer every range with the file's first bytes instead, labelled
        /// honestly: a server that ignores where a range starts.
        wrong_ranges: bool,
        dropped: AtomicBool,
        bytes_sent: AtomicU64,
    }

    impl Server {
        fn new(size: usize, ranges: bool) -> Arc<Self> {
            let body = (0..size).map(|i| (i * 31 % 251) as u8).collect();
            Arc::new(Server {
                body,
                ranges,
                etag: std::sync::Mutex::new("\"v1\"".into()),
                drop_first_after: None,
                wrong_ranges: false,
                dropped: AtomicBool::new(false),
                bytes_sent: AtomicU64::new(0),
            })
        }
    }

    async fn serve(server: Arc<Server>) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tauri::async_runtime::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                tauri::async_runtime::spawn(handle(socket, server.clone()));
            }
        });
        format!("http://{addr}/files/test.bin")
    }

    async fn handle(mut socket: tokio::net::TcpStream, server: Arc<Server>) {
        loop {
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            while !request.ends_with(b"\r\n\r\n") {
                match socket.read(&mut byte).await {
                    Ok(1) => request.push(byte[0]),
                    _ => return,
                }
            }
            let text = String::from_utf8_lossy(&request).to_ascii_lowercase();
            let header = |name: &str| {
                text.lines().find_map(|l| l.strip_prefix(&format!("{name}:")).map(|v| v.trim().to_string()))
            };
            let len = server.body.len();
            let etag = server.etag.lock().unwrap().clone();
            let if_range_ok = header("if-range").is_none_or(|v| v == etag.to_ascii_lowercase());
            let range = header("range").filter(|_| server.ranges && if_range_ok).and_then(|r| {
                let (a, b) = r.strip_prefix("bytes=")?.split_once('-')?;
                let start: usize = a.parse().ok()?;
                let end: usize = if b.is_empty() { len - 1 } else { b.parse::<usize>().ok()?.min(len - 1) };
                Some((start, end))
            });
            let (status, start, end) = match range {
                Some((s, e)) if server.wrong_ranges => ("206 Partial Content", 0, e - s),
                Some((s, e)) => ("206 Partial Content", s, e),
                None => ("200 OK", 0, len - 1),
            };
            let mut head = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nContent-Type: application/octet-stream\r\nETag: {etag}\r\n",
                end - start + 1
            );
            if server.ranges {
                head.push_str("Accept-Ranges: bytes\r\n");
            }
            if range.is_some() {
                head.push_str(&format!("Content-Range: bytes {start}-{end}/{len}\r\n"));
            }
            head.push_str("\r\n");
            if socket.write_all(head.as_bytes()).await.is_err() {
                return;
            }
            let mut slice = &server.body[start..=end];
            if let Some(cut) = server.drop_first_after {
                if slice.len() > cut && !server.dropped.swap(true, Ordering::SeqCst) {
                    slice = &slice[..cut];
                    let _ = socket.write_all(slice).await;
                    server.bytes_sent.fetch_add(slice.len() as u64, Ordering::Relaxed);
                    return; // connection drops mid-body
                }
            }
            for piece in slice.chunks(64 * 1024) {
                if socket.write_all(piece).await.is_err() {
                    return;
                }
                server.bytes_sent.fetch_add(piece.len() as u64, Ordering::Relaxed);
            }
        }
    }

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
            let dir = std::env::temp_dir().join(format!("prism-http-{tag}-{}-{nanos}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn only_addresses_on_the_public_internet_count_as_public() {
        for private in [
            "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
            "0.1.2.3", "224.0.0.1", "240.0.0.1", "255.255.255.255", "192.0.0.8", "198.18.0.1", "192.0.2.1",
            "::1", "::", "fc00::1", "fd12::1", "fe80::1", "fec0::1", "ff02::1",
            "::ffff:192.168.1.1", "::192.168.1.1", "64:ff9b::a00:1",
        ] {
            assert!(!is_public_ip(private.parse().unwrap()), "{private}");
        }
        for public in ["1.1.1.1", "8.8.8.8", "100.128.0.1", "198.20.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808"] {
            assert!(is_public_ip(public.parse().unwrap()), "{public}");
        }
    }

    #[test]
    fn a_link_names_the_local_network_only_in_its_own_text() {
        for local in [
            "http://192.168.1.20/film.mkv", "http://[fd12::1]/x", "http://localhost:9117/feed", "http://nas/x",
            "http://nas.local/x", "http://NAS.LAN./x", "http://server.home.arpa/x", "http://a.internal/x",
        ] {
            assert!(names_local_network(local), "{local}");
        }
        for public in ["https://example.com/x", "https://8.8.8.8/x", "https://evil.example/localhost", "https://local.example.com/x", "not a url"] {
            assert!(!names_local_network(public), "{public}");
        }
    }

    /// Answers every connection with `response`, returning the port.
    async fn answering(response: String) -> u16 {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let response = response.clone();
                tokio::spawn(async move {
                    use tokio::io::AsyncReadExt;
                    let mut request = [0u8; 2048];
                    let _ = stream.read(&mut request).await;
                    let _ = stream.write_all(response.as_bytes()).await;
                    let _ = stream.shutdown().await;
                });
            }
        });
        port
    }

    const OK: &str = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";

    fn public_client() -> reqwest::Client {
        stay_on_public_internet(reqwest::Client::builder().no_proxy(), false).build().unwrap()
    }

    #[tokio::test]
    async fn a_name_answering_only_with_private_addresses_is_refused() {
        let port = answering(OK.to_string()).await;
        let url = format!("http://localhost:{port}/x");
        let err = public_client().get(&url).send().await.expect_err("refused");
        assert!(refused_private_address(&err), "{err:?}");
        assert_eq!(network_error(&err).summary, PRIVATE_ADDRESS_HELP);
        assert_eq!(test_client().get(&url).send().await.unwrap().status(), 200, "the plain client still reaches it");
    }

    #[tokio::test]
    async fn a_redirect_to_a_private_address_is_refused() {
        let target = answering(OK.to_string()).await;
        let bounce = answering(format!(
            "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{target}/secret\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ))
        .await;
        let url = format!("http://127.0.0.1:{bounce}/x");
        let err = public_client().get(&url).send().await.expect_err("refused");
        assert!(refused_private_address(&err), "{err:?}");
        assert_eq!(test_client().get(&url).send().await.unwrap().status(), 200, "a NAS link may redirect within the LAN");
    }

    /// A public-only client on a computer whose proxy is `localhost:port`,
    /// told about that proxy or not.
    fn behind_system_proxy(port: u16, names: Vec<String>) -> reqwest::Client {
        let proxy = reqwest::Proxy::all(format!("http://localhost:{port}")).unwrap();
        stay_public(reqwest::Client::builder().no_proxy().proxy(proxy), false, names).build().unwrap()
    }

    #[tokio::test]
    async fn a_system_proxy_on_the_lan_is_not_refused() {
        let port = answering(OK.to_string()).await;
        let matcher = hyper_util::client::proxy::matcher::Matcher::builder().all(format!("http://localhost:{port}")).build();
        let names = proxy_names(&matcher);
        assert_eq!(names, ["localhost", "localhost"]);
        let url = "http://example.com/x";
        let err = behind_system_proxy(port, Vec::new()).get(url).send().await.expect_err("the bug this guards against");
        assert!(refused_private_address(&err), "{err:?}");
        assert_eq!(behind_system_proxy(port, names).get(url).send().await.unwrap().status(), 200);
    }

    #[tokio::test]
    async fn a_site_cannot_redirect_to_the_system_proxy() {
        let port = answering("HTTP/1.1 302 Found\r\nLocation: http://proxy.lan/admin\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()).await;
        let client = behind_system_proxy(port, vec!["localhost".into(), "proxy.lan".into()]);
        let err = client.get("http://example.com/x").send().await.expect_err("refused");
        assert!(refused_private_address(&err), "{err:?}");
    }

    #[test]
    fn no_system_proxy_means_no_names_let_through() {
        assert!(proxy_names(&hyper_util::client::proxy::matcher::Matcher::builder().build()).is_empty());
    }

    // Reaches the real internet: the guard must not get in the way of normal
    // links. `cargo test --lib -- --ignored public_names`.
    #[tokio::test]
    #[ignore]
    async fn public_names_still_work_through_the_guard() {
        let status = public_client().get("https://example.com/").send().await.unwrap().status();
        assert!(status.is_success(), "{status}");
    }

    fn test_client() -> reqwest::Client {
        reqwest::Client::builder().no_proxy().read_timeout(Duration::from_secs(5)).build().unwrap()
    }

    async fn job_for(client: &reqwest::Client, url: &str, dir: &Path, sha256: Option<String>) -> Job {
        let link = probe(client, url).await.unwrap();
        Job {
            source: url.to_string(),
            url: link.final_url,
            dest: dir.join(&link.filename),
            size: link.size,
            ranges: link.accept_ranges,
            validator: link.validator,
            sha256,
            connections: DEFAULT_CONNECTIONS,
        }
    }

    const TEN_MIB: usize = 10 * 1024 * 1024 + 123;

    #[test]
    fn ranged_download_arrives_intact_over_several_connections() {
        tauri::async_runtime::block_on(async {
            let server = Server::new(TEN_MIB, true);
            let url = serve(server.clone()).await;
            let tmp = TempDir::new("ranged");
            let client = test_client();
            let job = job_for(&client, &url, &tmp.0, None).await;
            assert!(job.ranges);
            assert_eq!(job.size, Some(TEN_MIB as u64));

            let path = transfer(&client, &job, &Transfer::new(0, Arc::new(RateLimiter::new(0)))).await.unwrap();
            assert_eq!(path, tmp.0.join("test.bin"));
            assert!(std::fs::read(&path).unwrap() == server.body);
            assert!(!with_suffix(&path, PART_SUFFIX).exists());
            assert!(!with_suffix(&path, STATE_SUFFIX).exists());
        });
    }

    // R5.2: with connections taking over each other's remainders, the file
    // still arrives byte for byte, and nothing is fetched twice over.
    #[test]
    fn shared_out_segments_still_make_the_exact_file() {
        tauri::async_runtime::block_on(async {
            const FORTY_MIB: usize = 40 * 1024 * 1024 + 7;
            let server = Server::new(FORTY_MIB, true);
            let url = serve(server.clone()).await;
            let tmp = TempDir::new("stealing");
            let client = test_client();
            let mut job = job_for(&client, &url, &tmp.0, None).await;
            job.connections = 3;
            let path = transfer(&client, &job, &Transfer::new(0, Arc::new(RateLimiter::new(0)))).await.unwrap();
            assert!(std::fs::read(&path).unwrap() == server.body);
            let sent = server.bytes_sent.load(Ordering::Relaxed);
            // A split connection may finish the chunk it's reading: a little
            // overlap, never whole segments.
            assert!(sent < FORTY_MIB as u64 + 8 * 1024 * 1024, "{sent} bytes sent for a {FORTY_MIB}-byte file");
        });
    }

    // Regression (REVIEW 2026-09-23 B-9): a 206 for the wrong range was
    // written where the asked-for range belonged.
    #[test]
    fn a_206_for_the_wrong_range_fails_instead_of_corrupting() {
        tauri::async_runtime::block_on(async {
            let mut server = Server::new(TEN_MIB, true);
            Arc::get_mut(&mut server).unwrap().wrong_ranges = true;
            let url = serve(server.clone()).await;
            let tmp = TempDir::new("wrongrange");
            let client = test_client();
            let job = job_for(&client, &url, &tmp.0, None).await;
            match transfer(&client, &job, &Transfer::new(0, Arc::new(RateLimiter::new(0)))).await {
                Err(Halt::Failed(e)) => assert!(e.summary.contains("different part"), "{}", e.summary),
                other => panic!("expected a failure, got {other:?}"),
            }
            assert!(!job.dest.exists());
        });
    }

    #[test]
    fn server_without_ranges_uses_one_stream() {
        tauri::async_runtime::block_on(async {
            let server = Server::new(300_000, false);
            let url = serve(server.clone()).await;
            let tmp = TempDir::new("single");
            let client = test_client();
            let job = job_for(&client, &url, &tmp.0, None).await;
            assert!(!job.ranges);
            let path = transfer(&client, &job, &Transfer::new(0, Arc::new(RateLimiter::new(0)))).await.unwrap();
            assert!(std::fs::read(path).unwrap() == server.body);
        });
    }

    #[test]
    fn a_dropped_connection_resumes_where_it_stopped() {
        tauri::async_runtime::block_on(async {
            let mut server = Server::new(TEN_MIB, true);
            Arc::get_mut(&mut server).unwrap().drop_first_after = Some(1024 * 1024);
            let url = serve(server.clone()).await;
            let tmp = TempDir::new("drop");
            let client = test_client();
            // The probe's 1-byte response is too short to be cut; the first cut
            // lands on a real segment.
            let job = job_for(&client, &url, &tmp.0, None).await;
            let path = transfer(&client, &job, &Transfer::new(0, Arc::new(RateLimiter::new(0)))).await.unwrap();
            assert!(server.dropped.load(Ordering::SeqCst), "the test server should have cut a connection");
            assert!(std::fs::read(path).unwrap() == server.body);
        });
    }

    #[test]
    fn checksum_mismatch_fails_and_leaves_no_file() {
        tauri::async_runtime::block_on(async {
            let server = Server::new(200_000, true);
            let url = serve(server).await;
            let tmp = TempDir::new("sha");
            let client = test_client();
            let job = job_for(&client, &url, &tmp.0, Some("0".repeat(64))).await;
            match transfer(&client, &job, &Transfer::new(0, Arc::new(RateLimiter::new(0)))).await {
                Err(Halt::Failed(e)) => assert_eq!(e.code, ErrorCode::Checksum),
                other => panic!("expected a checksum failure, got {other:?}"),
            }
            assert!(!job.dest.exists());
            assert!(!with_suffix(&job.dest, PART_SUFFIX).exists());
        });
    }

    #[test]
    fn matching_checksum_passes() {
        tauri::async_runtime::block_on(async {
            let server = Server::new(200_000, true);
            let expected = {
                use sha2::{Digest, Sha256};
                Sha256::digest(&server.body).iter().map(|b| format!("{b:02x}")).collect::<String>()
            };
            let url = serve(server).await;
            let tmp = TempDir::new("sha-ok");
            let client = test_client();
            let job = job_for(&client, &url, &tmp.0, Some(expected)).await;
            assert!(transfer(&client, &job, &Transfer::new(0, Arc::new(RateLimiter::new(0)))).await.is_ok());
        });
    }

    #[test]
    fn a_cancelled_download_resumes_without_refetching_what_it_has() {
        tauri::async_runtime::block_on(async {
            let server = Server::new(TEN_MIB, true);
            let url = serve(server.clone()).await;
            let tmp = TempDir::new("resume");
            let client = test_client();
            let job = job_for(&client, &url, &tmp.0, None).await;

            // Slow enough to stop half way: ~1.25 s for the whole file.
            let first = Transfer::new(8 * 1024 * 1024, Arc::new(RateLimiter::new(0)));
            let watcher = {
                let first = first.clone();
                tauri::async_runtime::spawn(async move {
                    while first.downloaded.load(Ordering::Relaxed) < TEN_MIB as u64 / 2 {
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                    first.cancel.store(true, Ordering::Relaxed);
                })
            };
            assert!(matches!(transfer(&client, &job, &first).await, Err(Halt::Cancelled)));
            let _ = watcher.await;
            assert!(with_suffix(&job.dest, STATE_SUFFIX).exists(), "state kept for the resume");

            let sent_before = server.bytes_sent.load(Ordering::Relaxed);
            let path = transfer(&client, &job, &Transfer::new(0, Arc::new(RateLimiter::new(0)))).await.unwrap();
            let refetched = server.bytes_sent.load(Ordering::Relaxed) - sent_before;
            assert!(std::fs::read(path).unwrap() == server.body);
            assert!(refetched < TEN_MIB as u64 * 3 / 4, "resume refetched {refetched} bytes of {TEN_MIB}");
        });
    }

    #[test]
    fn a_changed_file_is_downloaded_again_from_the_start() {
        tauri::async_runtime::block_on(async {
            let server = Server::new(TEN_MIB, true);
            let url = serve(server.clone()).await;
            let tmp = TempDir::new("changed");
            let client = test_client();
            let job = job_for(&client, &url, &tmp.0, None).await;
            let first = Transfer::new(8 * 1024 * 1024, Arc::new(RateLimiter::new(0)));
            let stopper = {
                let first = first.clone();
                tauri::async_runtime::spawn(async move {
                    while first.downloaded.load(Ordering::Relaxed) < TEN_MIB as u64 / 3 {
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                    first.cancel.store(true, Ordering::Relaxed);
                })
            };
            let _ = transfer(&client, &job, &first).await;
            let _ = stopper.await;

            // The server now vouches for a different file.
            *server.etag.lock().unwrap() = "\"v2\"".into();
            let job = job_for(&client, &url, &tmp.0, None).await;
            let path = transfer(&client, &job, &Transfer::new(0, Arc::new(RateLimiter::new(0)))).await.unwrap();
            assert!(std::fs::read(path).unwrap() == server.body);
        });
    }

    #[test]
    fn never_overwrites_an_existing_file() {
        let tmp = TempDir::new("free");
        let wanted = tmp.0.join("disc.iso");
        assert_eq!(free_destination(&wanted), wanted);
        std::fs::write(&wanted, b"x").unwrap();
        assert_eq!(free_destination(&wanted), tmp.0.join("disc (1).iso"));
        std::fs::write(tmp.0.join("disc (1).iso"), b"x").unwrap();
        assert_eq!(free_destination(&wanted), tmp.0.join("disc (2).iso"));
    }

    // Regression (REVIEW 2026-09-23 B-4): two links with one file name
    // shared a path, and the second truncated the first's partial file.
    #[test]
    fn same_named_downloads_never_share_a_file() {
        let tmp = TempDir::new("names");
        let wanted = tmp.0.join("download");
        let (a, b) = ("https://a.example/latest/download", "https://b.example/latest/download");

        // A second download while the first is running.
        let first = choose_destination(&wanted, a, None, &[]);
        assert_eq!(first, wanted);
        assert_eq!(choose_destination(&wanted, b, None, std::slice::from_ref(&first)), tmp.0.join("download (1)"));

        // Another source's unfinished file on disk is left alone.
        let state = PartState { source: a.into(), size: 1, validator: Some("\"v\"".into()), segments: vec![] };
        std::fs::write(with_suffix(&wanted, STATE_SUFFIX), serde_json::to_string(&state).unwrap()).unwrap();
        std::fs::write(with_suffix(&wanted, PART_SUFFIX), b"partial").unwrap();
        assert_eq!(choose_destination(&wanted, b, None, &[]), tmp.0.join("download (1)"));
        assert_eq!(std::fs::read(with_suffix(&wanted, PART_SUFFIX)).unwrap(), b"partial");

        // …but its own source resumes it, after a relaunch as well.
        assert_eq!(choose_destination(&wanted, a, None, &[]), wanted);

        // A paused item resumes into the numbered path it was given.
        let second = tmp.0.join("download (1)");
        assert_eq!(choose_destination(&wanted, b, Some(&second), std::slice::from_ref(&wanted)), second);
        // A previous path that doesn't belong to this name is ignored.
        assert_eq!(choose_destination(&wanted, b, Some(&tmp.0.join("other")), std::slice::from_ref(&wanted)), second);
    }

    // Regression (REVIEW 2026-09-28 C-6): a single-stream download's retry
    // didn't know its own `.prismpart`, chose `name (1)` and orphaned it.
    #[test]
    fn a_single_stream_retry_reuses_its_own_part_file() {
        let tmp = TempDir::new("single");
        let wanted = tmp.0.join("stream.bin");
        let source = "https://a.example/stream";
        let job = Job {
            source: source.into(),
            url: source.into(),
            dest: wanted.clone(),
            size: None,
            ranges: false,
            validator: None,
            sha256: None,
            connections: 1,
        };
        tauri::async_runtime::block_on(claim_single_stream(&with_suffix(&wanted, STATE_SUFFIX), &job));
        std::fs::write(with_suffix(&wanted, PART_SUFFIX), b"half").unwrap();
        assert_eq!(choose_destination(&wanted, source, None, &[]), wanted, "its own part file, not a new name");
        assert_eq!(choose_destination(&wanted, "https://b.example/other", None, &[]), tmp.0.join("stream (1).bin"));
    }

    #[test]
    fn rate_limiter_paces_bytes() {
        tauri::async_runtime::block_on(async {
            let limiter = RateLimiter::new(100_000);
            let started = Instant::now();
            for _ in 0..30 {
                limiter.acquire(10_000).await; // 300 KB at 100 KB/s
            }
            let elapsed = started.elapsed();
            assert!(elapsed >= Duration::from_millis(1800), "too fast: {elapsed:?}");
            assert!(elapsed < Duration::from_secs(5), "too slow: {elapsed:?}");
        });
    }
}
