//! Converting a finished file to another format.
//!
//! This module is the part that decides *what* to run and *what ffmpeg said* —
//! both pure, so the arguments and the progress arithmetic can be tested
//! without spawning anything. Running it goes through `spawn.rs` like every
//! other child process, so a conversion is killed with its process group on
//! unix and its Job Object on Windows rather than being left behind.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::download_manager::{DownloadComplete, DownloadProgress};
use crate::encoders::{bitrate_args, encoder_args, Codec, SourceInfo};
use crate::errors::{ErrorCode, PrismError};
use crate::spawn::{Child, CommandSpec, Event};

/// A conversion in progress, so it can be stopped.
#[derive(Default)]
struct Running {
    /// None between two passes (see `convert`).
    child: Option<Child>,
    stop: Arc<AtomicBool>,
    /// This run's own file, removed if Prism quits before it's finished.
    output: PathBuf,
}

/// Conversions currently running, so one can be stopped.
///
/// Without this, cancelling a conversion would signal the three download
/// engines — none of which owns it — and ffmpeg would keep going with nothing
/// left in the UI pointing at it. `Child::kill` takes the process group on
/// unix and the Job Object on Windows, so nothing is left behind.
fn running() -> &'static Mutex<HashMap<String, Running>> {
    static RUNNING: OnceLock<Mutex<HashMap<String, Running>>> = OnceLock::new();
    RUNNING.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Stop a running conversion. A no-op for an id this doesn't own, so the
/// frontend can signal every engine without knowing which one has the job.
#[tauri::command]
pub async fn cancel_convert(id: String) -> Result<(), String> {
    crate::jobs::cancel(&id);
    if let Some(run) = running().lock().ok().and_then(|mut map| map.remove(&id)) {
        run.stop.store(true, Ordering::SeqCst);
        if let Some(child) = run.child {
            child.kill();
        }
    }
    Ok(())
}

/// Stop every running conversion when Prism exits. Each ffmpeg runs in its
/// own process group, so quitting Prism didn't take ffmpeg with it (REVIEW
/// 2026-09-23 B-6). Its half-written file goes too: under its real name it
/// would pass for a finished one.
pub fn kill_all() {
    let runs: Vec<Running> = running().lock().map(|mut map| map.drain().map(|(_, r)| r).collect()).unwrap_or_default();
    for run in &runs {
        run.stop.store(true, Ordering::SeqCst);
    }
    crate::spawn::stop_all(&runs.iter().filter_map(|r| r.child.as_ref()).collect::<Vec<_>>());
    for run in &runs {
        let _ = std::fs::remove_file(&run.output);
    }
}

/// The conversions offered. Deliberately a short list of destinations people
/// actually want, rather than a codec matrix: every extra option here is one
/// more way to produce a file that won't play.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Preset {
    /// H.264 + AAC in MP4. The safe default: plays everywhere.
    Mp4H264,
    /// HEVC + AAC in MP4. Smaller, but fussier about players.
    Mp4Hevc,
    /// Re-wrap only — no re-encode — when the streams are already fine.
    Mp4Remux,
    Mp3,
    M4a,
    Opus,
}

impl Preset {
    /// The extension the result should carry.
    pub fn extension(self) -> &'static str {
        match self {
            Preset::Mp4H264 | Preset::Mp4Hevc | Preset::Mp4Remux => "mp4",
            Preset::Mp3 => "mp3",
            Preset::M4a => "m4a",
            Preset::Opus => "opus",
        }
    }

    pub fn is_audio(self) -> bool {
        matches!(self, Preset::Mp3 | Preset::M4a | Preset::Opus)
    }

    /// The video codec this preset encodes to, if it encodes video at all.
    pub fn video_codec(self) -> Option<Codec> {
        match self {
            Preset::Mp4H264 => Some(Codec::H264),
            Preset::Mp4Hevc => Some(Codec::Hevc),
            _ => None,
        }
    }
}

/// What a conversion changes besides the format.
#[derive(Debug, Default, Clone, PartialEq)]
struct Tweaks {
    /// Seconds to skip, and how long to keep (None: to the end).
    start: f64,
    length: Option<f64>,
    short_side: Option<u32>,
    video_kbps: Option<u32>,
    audio_kbps: Option<u32>,
    no_subtitles: bool,
}

/// One conversion, as the queue asks for it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub input: String,
    pub preset: Preset,
    /// "1:23" or seconds, as typed (clip.rs).
    #[serde(default)]
    pub start: Option<String>,
    #[serde(default)]
    pub end: Option<String>,
    /// The file must come out no larger than this.
    #[serde(default)]
    pub max_bytes: Option<u64>,
    /// 1080, 720…: the most the picture's shorter side may be.
    #[serde(default)]
    pub max_height: Option<u32>,
    /// What the item says the length is, for when ffprobe can't.
    #[serde(default)]
    pub duration_secs: f64,
    /// Where the result goes when it can't go beside the original.
    #[serde(default)]
    pub fallback_dir: Option<String>,
}

/// Below these there is nothing worth watching or hearing.
const MIN_VIDEO_KBPS: f64 = 80.0;
const MIN_AUDIO_KBPS: f64 = 24.0;

/// Bitrates that bring `secs` of `preset` in under `max_bytes`, and the
/// picture size that still looks right at them.
fn fit(preset: Preset, secs: f64, max_bytes: u64, short_side: Option<u32>) -> Result<Tweaks, String> {
    if !(secs.is_finite() && secs > 0.0) {
        return Err("Prism can't tell how long this file is, so it can't aim for a size".into());
    }
    let too_long = || Err("That's too long to fit in that size. Choose a larger size, or trim it".to_string());
    // 5% kept back for the container and the encoder's overshoot.
    let total = max_bytes as f64 * 8.0 / 1000.0 / secs * 0.95;
    let Some(codec) = preset.video_codec() else {
        if preset == Preset::Mp4Remux {
            return Err("Changing only the container can't make a file smaller. Choose H.264 or HEVC".into());
        }
        if total < MIN_AUDIO_KBPS {
            return too_long();
        }
        let usual = match preset {
            Preset::Opus => 160.0,
            _ => 256.0,
        };
        return Ok(Tweaks { audio_kbps: Some(total.min(usual) as u32), ..Default::default() });
    };
    let audio = if total > 1500.0 { 128.0 } else if total > 500.0 { 96.0 } else { 48.0 };
    let video = total - audio;
    if video < MIN_VIDEO_KBPS {
        return too_long();
    }
    // HEVC looks about as good at two thirds of the rate.
    let worth = if codec == Codec::Hevc { video * 1.5 } else { video };
    let side = match worth as u32 {
        0..=350 => 240,
        351..=700 => 360,
        701..=1300 => 480,
        1301..=3000 => 720,
        3001..=9000 => 1080,
        9001..=20000 => 1440,
        _ => 2160,
    };
    let side = short_side.map_or(side, |s| s.min(side));
    // A short clip with a generous limit isn't padded out to fill it.
    let usual = crate::encoders::kbps_for(codec, Some(side));
    Ok(Tweaks { short_side: Some(side), video_kbps: Some((video as u32).min(usual)), audio_kbps: Some(audio as u32), ..Default::default() })
}

/// The full argument list for a conversion.
///
/// `-nostdin` because a child reading the terminal would hang on a stray
/// keypress; `-progress pipe:1` with `-nostats` because the machine-readable
/// stream is what this parses, and the human one would only interleave with
/// it. The output path is last.
///
/// `encoder` is the video encoder `encoders::pick` found for the preset's
/// codec (ignored by presets that don't encode video); `height` sizes the
/// bitrate for encoders that only take one.
fn ffmpeg_args(preset: Preset, encoder: &str, height: Option<u32>, input: &str, output: &str, tweaks: &Tweaks) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-nostdin".into(),
        "-loglevel".into(),
        "error".into(),
        "-progress".into(),
        "pipe:1".into(),
        "-nostats".into(),
        // The input is a download, so its contents are a stranger's: a
        // torrent's `movie.mkv` can really be an HLS or concat playlist, and
        // ffmpeg would follow its entries to any URL or local file. Local
        // files only, and nothing they reference elsewhere (REVIEW
        // 2026-09-26 M4). Must precede `-i` to apply to it.
        "-protocol_whitelist".into(),
        "file,pipe".into(),
    ];
    // Before `-i`: seeks straight there instead of decoding up to it.
    if tweaks.start > 0.0 {
        args.extend(["-ss".into(), format!("{:.3}", tweaks.start)]);
    }
    args.extend(["-i".into(), input.into()]);
    if let Some(length) = tweaks.length {
        args.extend(["-t".into(), format!("{length:.3}")]);
    }
    if let Some(side) = tweaks.short_side {
        // The shorter side, so a phone video turned upright shrinks the same
        // way; never enlarged, and always even, as encoders need.
        args.extend(["-vf".into(), format!("scale='if(gt(iw,ih),-2,min({side},trunc(iw/2)*2))':'if(gt(iw,ih),min({side},trunc(ih/2)*2),-2)'")]);
    }
    if tweaks.no_subtitles {
        args.push("-sn".into());
    }
    let video = |codec| match tweaks.video_kbps {
        Some(kbps) => bitrate_args(encoder, kbps),
        None => encoder_args(encoder, codec, height, ""),
    };
    // A size limit sets the sound's rate too; otherwise each format's own.
    let sound = |usual: &str| tweaks.audio_kbps.map_or_else(|| usual.to_string(), |k| format!("{k}k"));

    match preset {
        Preset::Mp4H264 => {
            args.extend(video(Codec::H264));
            args.extend([
                "-c:a".into(), "aac".into(),
                "-b:a".into(), sound("192k"),
                // Lets a player start before the whole file has arrived.
                "-movflags".into(), "+faststart".into(),
            ]);
        }
        Preset::Mp4Hevc => {
            args.extend(video(Codec::Hevc));
            args.extend([
                "-c:a".into(), "aac".into(),
                "-b:a".into(), sound("192k"),
                // Without this tag QuickTime won't open an HEVC mp4 at all.
                "-tag:v".into(), "hvc1".into(),
                "-movflags".into(), "+faststart".into(),
            ]);
        }
        Preset::Mp4Remux => args.extend([
            "-c".into(), "copy".into(),
            "-movflags".into(), "+faststart".into(),
        ]),
        Preset::Mp3 => args.extend([
            "-vn".into(),
            "-c:a".into(), "libmp3lame".into(),
            if tweaks.audio_kbps.is_some() { "-b:a".into() } else { "-q:a".into() },
            sound("2"),
        ]),
        Preset::M4a => args.extend([
            "-vn".into(),
            "-c:a".into(), "aac".into(),
            "-b:a".into(), sound("256k"),
        ]),
        Preset::Opus => args.extend([
            "-vn".into(),
            "-c:a".into(), "libopus".into(),
            "-b:a".into(), sound("160k"),
        ]),
    }

    // The output is a file `reserve_output` just created, empty, for this run
    // alone — so overwriting it is the point, not a risk.
    args.push("-y".into());
    args.push(output.into());
    args
}

/// What the last `-progress` block said.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct ConvertProgress {
    /// Position in the output, in microseconds.
    pub out_time_us: u64,
    /// Bytes written so far.
    pub total_size: u64,
    /// Multiple of real time, e.g. 2.5 means 2.5 seconds encoded per second.
    pub speed: f64,
    /// ffmpeg reported `progress=end`.
    pub done: bool,
}

/// Fold one line of ffmpeg's `-progress` stream into `state`.
///
/// Returns true when the line closed a block (`progress=continue` or
/// `progress=end`), which is the point at which the values are consistent and
/// worth reporting. Anything unrecognised is ignored rather than treated as an
/// error: ffmpeg adds keys between versions, and a new one shouldn't break a
/// conversion.
pub fn apply_progress_line(line: &str, state: &mut ConvertProgress) -> bool {
    let Some((key, value)) = line.trim().split_once('=') else {
        return false;
    };
    let value = value.trim();

    match key.trim() {
        "out_time_us" | "out_time_ms" => {
            // Despite the name, ffmpeg reports out_time_ms in microseconds too.
            if let Ok(v) = value.parse::<u64>() {
                state.out_time_us = v;
            }
        }
        "total_size" => {
            if let Ok(v) = value.parse::<u64>() {
                state.total_size = v;
            }
        }
        "speed" => {
            // "1.23x", or "N/A" before the first frame is written.
            if let Ok(v) = value.trim_end_matches('x').trim().parse::<f64>() {
                state.speed = v;
            }
        }
        "progress" => {
            state.done = value == "end";
            return true;
        }
        _ => {}
    }
    false
}

/// How far along, 0–100, or None when it can't honestly be said.
///
/// ffmpeg's progress stream carries a position but no total, so the duration
/// has to come from the item being converted. When that is unknown — a stream
/// with no duration, or metadata that never arrived — the answer is None and
/// the UI shows activity rather than a number invented from nothing.
pub fn percent(progress: &ConvertProgress, duration_secs: f64) -> Option<f64> {
    if !duration_secs.is_finite() || duration_secs <= 0.0 {
        return None;
    }
    let elapsed = progress.out_time_us as f64 / 1_000_000.0;
    Some((elapsed / duration_secs * 100.0).clamp(0.0, 100.0))
}

/// Where a converted file should land: beside the original, with the preset's
/// extension, and never on top of something that already exists.
pub fn output_path(input: &Path, preset: Preset) -> PathBuf {
    let stem = input.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let wanted = input
        .parent()
        .unwrap_or(Path::new(""))
        .join(format!("{stem}.{}", preset.extension()));
    // Converting an mp4 to mp4 would otherwise want the input's own name.
    let wanted = if wanted == input {
        input
            .parent()
            .unwrap_or(Path::new(""))
            .join(format!("{stem} (converted).{}", preset.extension()))
    } else {
        wanted
    };
    crate::http_engine::free_destination(&wanted)
}

/// Claim the output file for one conversion by creating it, empty, before
/// ffmpeg runs.
///
/// Choosing a free name isn't enough on its own: two conversions of the same
/// file (a double-click) chose the same name, the second ffmpeg refused to
/// overwrite, and its failure cleanup deleted the first one's output (REVIEW
/// 2026-09-26 M5). Creating the file with `create_new` makes the name this
/// run's alone; a name taken meanwhile just moves on to the next free one.
pub fn reserve_output(input: &Path, preset: Preset) -> std::io::Result<PathBuf> {
    for _ in 0..32 {
        let candidate = output_path(input, preset);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&candidate) {
            Ok(_) => return Ok(candidate),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::other("no free name for the converted file"))
}

/// Reserve the result's file: beside the original, or in `fallback` when that
/// folder can't be written to (a read-only drive, a camera's card) or isn't
/// one Prism may open files in afterwards.
fn reserve_somewhere(source: &Path, preset: Preset, beside: bool, fallback: Option<&Path>) -> std::io::Result<PathBuf> {
    let first = if beside { reserve_output(source, preset) } else { Err(std::io::ErrorKind::PermissionDenied.into()) };
    match (first, fallback) {
        (Err(e), Some(dir)) => {
            log::info!("convert: can't write beside the original ({e}); using the download folder");
            std::fs::create_dir_all(dir)?;
            reserve_output(&dir.join(source.file_name().unwrap_or_default()), preset)
        }
        (first, _) => first,
    }
}

/// How one ffmpeg run ended.
enum Pass {
    Done,
    Stopped,
    Failed(PrismError),
}

/// Run ffmpeg once, reporting how far it has got.
async fn pass(id: &str, ffmpeg: &str, args: &[String], secs: f64, on_progress: &(dyn Fn(&ConvertProgress, f64) + Send + Sync)) -> Pass {
    let (mut events, child) = match CommandSpec::new(ffmpeg).args(args).spawn() {
        Ok(pair) => pair,
        Err(e) => return Pass::Failed(PrismError::new(ErrorCode::Unknown, format!("Couldn't start ffmpeg: {e}"))),
    };
    // Registered, or already stopped between two passes.
    let unwanted = match running().lock() {
        Ok(mut map) => match map.get_mut(id) {
            Some(run) => {
                run.child = Some(child);
                None
            }
            None => Some(child),
        },
        Err(_) => Some(child),
    };
    if let Some(child) = unwanted {
        child.kill();
        return Pass::Stopped;
    }

    let mut state = ConvertProgress::default();
    let mut stderr_tail = String::new();
    let mut line = String::new();
    let mut code: Option<i32> = None;
    while let Some(event) = events.recv().await {
        match event {
            Event::Stdout(chunk) => {
                line.push_str(&String::from_utf8_lossy(&chunk));
                // ffmpeg writes one key=value per line; a chunk may hold
                // several, or half of one.
                while let Some(at) = line.find('\n') {
                    let complete: String = line.drain(..=at).collect();
                    if apply_progress_line(&complete, &mut state) {
                        on_progress(&state, secs);
                    }
                }
            }
            Event::Stderr(chunk) => {
                // Only the tail matters: ffmpeg puts the reason last.
                stderr_tail.push_str(&String::from_utf8_lossy(&chunk));
                if stderr_tail.len() > 4096 {
                    let mut cut = stderr_tail.len() - 4096;
                    while !stderr_tail.is_char_boundary(cut) {
                        cut += 1;
                    }
                    stderr_tail.drain(..cut);
                }
            }
            Event::Terminated(status) => {
                code = status;
                break;
            }
        }
    }
    // A killed ffmpeg exits non-zero, which is not a failure worth reporting
    // as one — the user asked for it to stop.
    let stopped = running().lock().map(|mut map| map.get_mut(id).map(|run| run.child = None).is_none()).unwrap_or(true);
    if stopped {
        return Pass::Stopped;
    }
    if code == Some(0) {
        return Pass::Done;
    }
    Pass::Failed(ffmpeg_error(stderr_tail.trim()))
}

/// ffmpeg's own words, with the failures the user can act on told apart.
fn ffmpeg_error(detail: &str) -> PrismError {
    let lower = detail.to_lowercase();
    if lower.contains("no space left") {
        return PrismError::new(ErrorCode::DiskFull, "The disk is full").with_detail(detail);
    }
    if lower.contains("does not contain any stream") || lower.contains("matches no streams") {
        return PrismError::new(ErrorCode::Format, "This file has nothing in it to make that format from").with_detail(detail);
    }
    PrismError::new(ErrorCode::Unknown, "ffmpeg couldn't convert that file").with_detail(detail)
}

/// Everything about one conversion that is settled before it runs.
struct Plan {
    ffmpeg: String,
    source: PathBuf,
    destination: PathBuf,
    preset: Preset,
    encoder: &'static str,
    height: Option<u32>,
    tweaks: Tweaks,
    /// Length of the result, 0 when unknown.
    secs: f64,
    max_bytes: Option<u64>,
}

/// Run a plan, falling back where a plainer attempt can still give what was
/// asked for: subtitles that MP4 can't hold are left out, and a result over
/// the size limit is made again at a lower rate.
async fn convert(id: &str, plan: &Plan, on_progress: &(dyn Fn(&ConvertProgress, f64) + Send + Sync)) -> Pass {
    let mut tweaks = plan.tweaks.clone();
    let mut resized = 0;
    loop {
        let args = ffmpeg_args(plan.preset, plan.encoder, plan.height, &plan.source.to_string_lossy(), &plan.destination.to_string_lossy(), &tweaks);
        match pass(id, &plan.ffmpeg, &args, plan.secs, on_progress).await {
            Pass::Failed(e) if plan.preset.extension() == "mp4" && !tweaks.no_subtitles && e.code != ErrorCode::DiskFull => {
                log::info!("convert {id}: failed ({}); trying without subtitles", e.detail.as_deref().unwrap_or(&e.summary));
                tweaks.no_subtitles = true;
            }
            Pass::Done => {
                let size = plan.destination.metadata().map(|m| m.len()).unwrap_or(0);
                let Some(max) = plan.max_bytes.filter(|max| size > *max) else { return Pass::Done };
                if resized == 3 {
                    return Pass::Failed(PrismError::new(ErrorCode::Unknown, "Prism couldn't get it under that size. Choose a larger size, or trim it"));
                }
                resized += 1;
                let shrink = max as f64 / size as f64 * 0.95;
                log::info!("convert {id}: {size} bytes is over {max}; again at {shrink:.2} of the rate");
                let less = |k: Option<u32>, least: f64| k.map(|k| (k as f64 * shrink).max(least) as u32);
                if tweaks.video_kbps.is_some() {
                    tweaks.video_kbps = less(tweaks.video_kbps, MIN_VIDEO_KBPS / 2.0);
                } else {
                    tweaks.audio_kbps = less(tweaks.audio_kbps, 8.0);
                }
            }
            other => return other,
        }
    }
}

/// Convert a file, reporting through the queue like any download.
#[tauri::command]
pub async fn convert_file(app: AppHandle, id: String, job: Job) -> Result<(), String> {
    // Taken before the first await, so a stop that arrives meanwhile is seen.
    let ticket = crate::jobs::begin(&id);
    let source = PathBuf::from(crate::convert_source::allowed(&app, &job.input)?);
    if !source.is_file() {
        return Err("That file isn't there any more".into());
    }
    let ffmpeg = crate::find_ffmpeg_blocking(&app)
        .await
        .ok_or_else(|| "Converting needs ffmpeg, which isn't installed".to_string())?;
    // Without an answer (no ffprobe beside this ffmpeg) the item's own length
    // is used, and ffmpeg is left to say what it can't do.
    let info = crate::encoders::probe(&ffmpeg, &source.to_string_lossy()).await.unwrap_or(SourceInfo {
        duration_secs: job.duration_secs,
        short_side: None,
        has_video: true,
        has_audio: true,
    });
    if job.preset.video_codec().is_some() && !info.has_video {
        return Err("This file has no picture. Choose an audio format".into());
    }
    if job.preset.is_audio() && !info.has_audio {
        return Err("This file has no sound to convert".into());
    }

    let (start, end) = crate::clip::range(job.start.as_deref(), job.end.as_deref())?;
    let full = info.duration_secs;
    if full > 0.0 && start >= full {
        return Err("The start time is after the end of the file".into());
    }
    let stop = match end {
        Some(end) if full > 0.0 => Some(end.min(full)),
        end => end,
    };
    let secs = stop.unwrap_or(full) - start;
    let secs = if secs.is_finite() { secs.max(0.0) } else { 0.0 };

    let short_side = job.max_height.filter(|h| (100..=4320).contains(h));
    let sized = match job.max_bytes.filter(|b| *b > 0) {
        Some(max) => fit(job.preset, secs, max, short_side)?,
        None => Tweaks { short_side: short_side.filter(|_| job.preset.video_codec().is_some()), ..Default::default() },
    };
    let tweaks = Tweaks { start, length: stop.map(|_| secs), ..sized };

    // The bundled ffmpeg is LGPL, so it has no x264/x265: find what it does
    // have that works on this machine (VideoToolbox, a GPU, OpenH264…).
    let encoder = match job.preset.video_codec() {
        Some(codec) => crate::encoders::pick(&ffmpeg, codec).await.ok_or_else(|| crate::encoders::missing(codec))?,
        None => "",
    };
    let height = match (info.short_side, tweaks.short_side) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };

    if ticket.cancelled() {
        log::info!("convert {id}: stopped before it started");
        return Ok(());
    }
    // From here the destination is this run's own file, so removing it on
    // failure can only ever remove what this run made.
    let picked = crate::picked_dirs(&app);
    let fallback = job.fallback_dir.as_deref().and_then(|d| crate::validate_download_path(d, &picked).ok()).map(PathBuf::from);
    let beside = source.parent().is_some_and(|dir| crate::path_is_allowed(dir, &picked).is_ok());
    let destination = reserve_somewhere(&source, job.preset, beside, fallback.as_deref())
        .map_err(|e| format!("Couldn't create the converted file: {e}"))?;
    let plan = Plan { ffmpeg, source, destination, preset: job.preset, encoder, height, tweaks, secs, max_bytes: job.max_bytes.filter(|b| *b > 0) };

    let stop = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = running().lock() {
        map.insert(id.clone(), Running { child: None, stop, output: plan.destination.clone() });
    }
    // A stop that came while the file was being made: the queue looks again
    // once this returns (`stopped_while_starting`) and finds the entry above.
    tauri::async_runtime::spawn(async move {
        let _ticket = ticket;
        let report = {
            let (app, id) = (app.clone(), id.clone());
            move |state: &ConvertProgress, secs: f64| {
                let left = secs - state.out_time_us as f64 / 1_000_000.0;
                crate::queue::emit_progress(
                    &app,
                    &id,
                    &DownloadProgress {
                        id: id.clone(),
                        downloaded_bytes: state.total_size,
                        total_bytes: 0,
                        progress: percent(state, secs).unwrap_or(0.0),
                        speed: 0.0,
                        eta: if state.speed > 0.0 && left > 0.0 { left / state.speed } else { 0.0 },
                        stage: Some("processing"),
                    },
                );
            }
        };
        let outcome = convert(&id, &plan, &report).await;
        let still_wanted = running().lock().map(|mut map| map.remove(&id).is_some()).unwrap_or(true);
        let ok = matches!(outcome, Pass::Done) && still_wanted && plan.destination.is_file();
        let error = match outcome {
            Pass::Failed(e) if still_wanted => Some(e),
            _ => None,
        };
        if ok {
            crate::ledger::record(&app, &plan.destination.to_string_lossy());
        } else {
            // A partial file is not a result anyone asked for.
            let _ = std::fs::remove_file(&plan.destination);
        }
        crate::finished::emit(
            &app,
            DownloadComplete {
                id: id.clone(),
                success: ok,
                error,
                file_path: ok.then(|| plan.destination.to_string_lossy().into_owned()),
                file_size: if ok { plan.destination.metadata().ok().map(|m| m.len()) } else { None },
                actual_height: None,
                output_folder: None,
            },
        );
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn preset_args(preset: Preset, encoder: &str, height: Option<u32>, input: &str, output: &str) -> Vec<String> {
        ffmpeg_args(preset, encoder, height, input, output, &Tweaks::default())
    }

    fn fold(lines: &[&str]) -> (ConvertProgress, usize) {
        let mut state = ConvertProgress::default();
        let mut blocks = 0;
        for line in lines {
            if apply_progress_line(line, &mut state) {
                blocks += 1;
            }
        }
        (state, blocks)
    }

    #[test]
    fn the_output_is_the_last_argument() {
        let args = preset_args(Preset::Mp4H264, "h264_videotoolbox", None, "/in.mkv", "/out.mp4");
        assert_eq!(args.last().unwrap(), "/out.mp4");
        // It overwrites only the empty file `reserve_output` created for it.
        assert_eq!(args[args.len() - 2], "-y");
        // The input is named, not concatenated into anything.
        let i = args.iter().position(|a| a == "-i").unwrap();
        assert_eq!(args[i + 1], "/in.mkv");
    }

    // Regression (REVIEW 2026-09-26 M5): two conversions of one file each get
    // their own output, and something already there is never taken.
    #[test]
    fn each_conversion_reserves_its_own_output() {
        let dir = std::env::temp_dir().join(format!("prism-convert-reserve-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let input = dir.join("clip.mkv");
        std::fs::write(&input, b"source").unwrap();
        std::fs::write(dir.join("clip.mp3"), b"someone else's").unwrap();

        let first = reserve_output(&input, Preset::Mp3).unwrap();
        let second = reserve_output(&input, Preset::Mp3).unwrap();
        assert_ne!(first, second, "a second conversion must not share the first one's file");
        assert_ne!(first, dir.join("clip.mp3"), "an existing file is never the output");
        assert!(first.exists() && second.exists(), "both names are claimed on disk");
        assert_eq!(std::fs::read(dir.join("clip.mp3")).unwrap(), b"someone else's");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // Regression (REVIEW 2026-09-26 M4): a download disguised as a playlist
    // must not send ffmpeg to the network or to other local files.
    #[test]
    fn the_input_is_read_with_local_protocols_only() {
        for preset in [Preset::Mp4H264, Preset::Mp4Hevc, Preset::Mp4Remux, Preset::Mp3, Preset::M4a, Preset::Opus] {
            let args = preset_args(preset, "libopenh264", None, "/in.mkv", "/out.mp4");
            let whitelist = args.iter().position(|a| a == "-protocol_whitelist").expect("whitelist set");
            assert_eq!(args[whitelist + 1], "file,pipe", "{preset:?}");
            let input = args.iter().position(|a| a == "-i").unwrap();
            assert!(whitelist < input, "{preset:?}: the whitelist must come before -i to apply to it");
        }
    }

    #[test]
    fn every_preset_asks_for_the_machine_readable_progress_stream() {
        for preset in [Preset::Mp4H264, Preset::Mp4Hevc, Preset::Mp4Remux, Preset::Mp3, Preset::M4a, Preset::Opus] {
            let args = preset_args(preset, "libopenh264", None, "in", "out");
            assert!(args.windows(2).any(|w| w[0] == "-progress" && w[1] == "pipe:1"), "{preset:?}");
            assert!(args.iter().any(|a| a == "-nostats"), "{preset:?}");
        }
    }

    #[test]
    fn audio_presets_drop_the_video_stream() {
        for preset in [Preset::Mp3, Preset::M4a, Preset::Opus] {
            assert!(preset_args(preset, "libopenh264", None, "in", "out").iter().any(|a| a == "-vn"), "{preset:?}");
        }
    }

    #[test]
    fn hevc_carries_the_tag_quicktime_needs() {
        let args = preset_args(Preset::Mp4Hevc, "hevc_videotoolbox", None, "in", "out");
        assert!(args.windows(2).any(|w| w[0] == "-tag:v" && w[1] == "hvc1"));
    }

    // Regression: the bundled LGPL ffmpeg has no x264/x265, so the presets
    // must use whatever encoder was picked rather than naming libx264.
    #[test]
    fn video_presets_use_the_picked_encoder() {
        let h = preset_args(Preset::Mp4H264, "h264_videotoolbox", None, "in", "out");
        assert!(h.windows(2).any(|w| w == ["-c:v", "h264_videotoolbox"]));
        let x = preset_args(Preset::Mp4Hevc, "libkvazaar", Some(720), "in", "out");
        assert!(x.windows(2).any(|w| w == ["-c:v", "libkvazaar"]));
        for a in [h, x] {
            assert!(!a.iter().any(|s| s == "libx264" || s == "libx265"));
        }
    }

    #[test]
    fn a_remux_re_encodes_nothing() {
        let args = preset_args(Preset::Mp4Remux, "", None, "in", "out");
        assert!(args.windows(2).any(|w| w[0] == "-c" && w[1] == "copy"));
    }

    #[test]
    fn a_block_is_only_reported_when_it_closes() {
        let (state, blocks) = fold(&[
            "out_time_us=5000000",
            "total_size=1048576",
            "speed=2.5x",
            "progress=continue",
        ]);
        assert_eq!(blocks, 1, "only the progress= line closes a block");
        assert_eq!(state.out_time_us, 5_000_000);
        assert_eq!(state.total_size, 1_048_576);
        assert_eq!(state.speed, 2.5);
        assert!(!state.done);
    }

    #[test]
    fn the_end_of_the_stream_is_recognised() {
        let (state, _) = fold(&["out_time_us=9000000", "progress=end"]);
        assert!(state.done);
    }

    #[test]
    fn nonsense_and_unknown_keys_are_ignored() {
        // ffmpeg gains keys between versions, and "N/A" appears before the
        // first frame. Neither should stop a conversion.
        let (state, blocks) = fold(&["speed=N/A", "bitrate=N/A", "something_new=1", "no equals sign", ""]);
        assert_eq!(blocks, 0);
        assert_eq!(state, ConvertProgress::default());
    }

    #[test]
    fn out_time_ms_is_microseconds_too_despite_its_name() {
        let (state, _) = fold(&["out_time_ms=2500000", "progress=continue"]);
        assert_eq!(state.out_time_us, 2_500_000);
    }

    #[test]
    fn percent_needs_a_duration_to_be_honest_about() {
        let p = ConvertProgress { out_time_us: 30_000_000, ..Default::default() };
        assert_eq!(percent(&p, 60.0), Some(50.0));
        assert_eq!(percent(&p, 0.0), None, "no duration means no percentage");
        assert_eq!(percent(&p, f64::NAN), None);
    }

    #[test]
    fn percent_never_runs_past_the_end() {
        // ffmpeg can report a position slightly past the source duration.
        let p = ConvertProgress { out_time_us: 61_000_000, ..Default::default() };
        assert_eq!(percent(&p, 60.0), Some(100.0));
    }

    #[test]
    fn a_trim_seeks_before_the_input_and_bounds_the_length() {
        let t = Tweaks { start: 90.0, length: Some(30.5), ..Default::default() };
        let a = ffmpeg_args(Preset::Mp4Remux, "", None, "in", "out", &t);
        let at = |x: &str| a.iter().position(|y| y == x).unwrap();
        assert_eq!((&*a[at("-ss") + 1], &*a[at("-t") + 1]), ("90.000", "30.500"));
        assert!(at("-ss") < at("-i") && at("-i") < at("-t"));
    }

    #[test]
    fn a_size_limit_sets_rates_that_add_up_to_it() {
        for (preset, secs, mb) in [(Preset::Mp4H264, 60.0, 10), (Preset::Mp4Hevc, 600.0, 25), (Preset::Mp3, 3600.0, 50), (Preset::Mp4H264, 7200.0, 200)] {
            let max = mb * 1_000_000;
            let t = fit(preset, secs, max, None).unwrap();
            let kbps = t.video_kbps.unwrap_or(0) + t.audio_kbps.unwrap();
            assert!(kbps as f64 * 1000.0 / 8.0 * secs <= max as f64, "{preset:?} {secs}s in {mb} MB: {kbps} kbps");
        }
    }

    #[test]
    fn a_size_limit_that_cant_be_met_says_so() {
        assert!(fit(Preset::Mp4H264, 7200.0, 10_000_000, None).unwrap_err().contains("too long"));
        assert!(fit(Preset::Mp4H264, 0.0, 10_000_000, None).unwrap_err().contains("how long"));
        assert!(fit(Preset::Mp4Remux, 60.0, 10_000_000, None).unwrap_err().contains("H.264"));
    }

    #[test]
    fn a_generous_limit_is_not_padded_out_and_a_chosen_size_wins() {
        let t = fit(Preset::Mp4H264, 10.0, 500_000_000, Some(720)).unwrap();
        assert_eq!((t.short_side, t.video_kbps), (Some(720), Some(5000)));
        let small = fit(Preset::Mp4H264, 300.0, 16_000_000, Some(1080)).unwrap();
        assert!(small.short_side.unwrap() <= 480, "1080p at that rate would be mush: {small:?}");
    }

    #[test]
    fn a_folder_that_cant_be_written_falls_back() {
        let dir = std::env::temp_dir().join(format!("prism-convert-fallback-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let gone = dir.join("not-there").join("clip.mkv");
        let out = reserve_somewhere(&gone, Preset::Mp3, true, Some(&dir.join("dl"))).unwrap();
        assert_eq!(out, dir.join("dl").join("clip.mp3"));
        assert!(reserve_somewhere(&gone, Preset::Mp3, true, None).is_err());
        // Beside is possible but not allowed: the fallback is used.
        let here = dir.join("clip.mkv");
        assert_eq!(reserve_somewhere(&here, Preset::Mp4H264, false, Some(&dir.join("dl"))).unwrap(), dir.join("dl").join("clip.mp4"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The real thing (PRISM_TEST_FFMPEG): formats, a trim, a size limit, an
    /// upright video, subtitles MP4 can't hold, and a stop.
    #[test]
    fn real_conversions() {
        let Ok(ffmpeg) = std::env::var("PRISM_TEST_FFMPEG") else { return };
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let dir = std::env::temp_dir().join(format!("prism-convert-real-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("s.srt"), "1\n00:00:01,000 --> 00:00:03,000\nhello\n").unwrap();
        let make = |name: &str, size: &str, extra: &[&str]| {
            let out = dir.join(name);
            let mut c = std::process::Command::new(&ffmpeg);
            c.args(["-v", "error", "-f", "lavfi", "-i", &format!("testsrc2=s={size}:r=30:d=20,noise=alls=30:allf=t"), "-f", "lavfi", "-i", "sine=d=20"]);
            c.args(extra).args(["-c:v", "mpeg4", "-q:v", "3", "-c:a", "aac"]).arg(&out);
            assert!(c.status().unwrap().success(), "{name}");
            out
        };
        let wide = make("wide.mkv", "1920x1080", &["-i", dir.join("s.srt").to_str().unwrap(), "-map", "0", "-map", "1", "-map", "2", "-c:s", "srt"]);
        let tall = make("tall.mkv", "1080x1920", &[]);
        rt.block_on(async {
            let go = |source: PathBuf, preset: Preset, tweaks: Tweaks, secs: f64, max: Option<u64>| {
                let ffmpeg = ffmpeg.clone();
                async move {
                    let encoder = match preset.video_codec() {
                        Some(c) => crate::encoders::pick(&ffmpeg, c).await.unwrap(),
                        None => "",
                    };
                    let destination = reserve_output(&source, preset).unwrap();
                    let id = destination.to_string_lossy().into_owned();
                    running().lock().unwrap().insert(id.clone(), Running { output: destination.clone(), ..Default::default() });
                    let plan = Plan { ffmpeg: ffmpeg.clone(), source, destination: destination.clone(), preset, encoder, height: Some(1080), tweaks, secs, max_bytes: max };
                    let seen = Mutex::new(0.0f64);
                    let outcome = convert(&id, &plan, &|p, secs| *seen.lock().unwrap() = percent(p, secs).unwrap_or(0.0)).await;
                    if let Pass::Failed(e) = &outcome {
                        panic!("{preset:?}: {e} {:?}", e.detail);
                    }
                    assert!(matches!(outcome, Pass::Done));
                    let info = crate::encoders::probe(&ffmpeg, &destination.to_string_lossy()).await.unwrap();
                    let size = destination.metadata().unwrap().len();
                    eprintln!("{preset:?} {encoder}: {info:?} {size} bytes, last progress {:.0}%", seen.lock().unwrap());
                    (info, size)
                }
            };
            for preset in [Preset::Mp4H264, Preset::Mp4Hevc, Preset::Mp4Remux, Preset::Mp3, Preset::M4a, Preset::Opus] {
                let (info, _) = go(wide.clone(), preset, Tweaks::default(), 20.0, None).await;
                assert!((info.duration_secs - 20.0).abs() < 0.5 && info.has_video != preset.is_audio(), "{preset:?} {info:?}");
            }
            let trim = Tweaks { start: 5.0, length: Some(4.0), ..Default::default() };
            let (info, _) = go(wide.clone(), Preset::Mp4H264, trim, 4.0, None).await;
            assert!((info.duration_secs - 4.0).abs() < 0.3, "{info:?}");
            for preset in [Preset::Mp4H264, Preset::Mp4Hevc, Preset::Mp3] {
                for max in [1_000_000, 3_000_000] {
                    let max = if preset.is_audio() { max / 10 } else { max };
                    let (info, size) = go(tall.clone(), preset, fit(preset, 20.0, max, None).unwrap(), 20.0, Some(max)).await;
                    assert!(size <= max, "{preset:?}: {size} is over {max}");
                    assert!(info.short_side.is_none_or(|s| s < 1080 && s % 2 == 0), "{info:?}");
                }
            }
            // A stop kills it, and the next pass never starts.
            let id = "real-stop".to_string();
            let destination = reserve_output(&wide, Preset::Mp4H264).unwrap();
            running().lock().unwrap().insert(id.clone(), Running { output: destination.clone(), ..Default::default() });
            let encoder = crate::encoders::pick(&ffmpeg, Codec::H264).await.unwrap();
            let plan = Plan { ffmpeg: ffmpeg.clone(), source: wide.clone(), destination, preset: Preset::Mp4H264, encoder, height: None, tweaks: Tweaks::default(), secs: 20.0, max_bytes: None };
            let stopper = async {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                cancel_convert(id.clone()).await.unwrap();
            };
            let (outcome, ()) = tokio::join!(convert(&id, &plan, &|_, _| {}), stopper);
            assert!(matches!(outcome, Pass::Stopped));
        });
        let _ = std::fs::remove_dir_all(&dir);
    }
}
