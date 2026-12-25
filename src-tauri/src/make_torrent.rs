//! Making a `.torrent` from the user's own file or folder.
//!
//! The page never names a path: Rust shows the dialog, keeps what was picked,
//! and the page asks for that to be hashed, saved or shared.
//!
//! Prism's own rather than librqbit's `create_torrent`, which has one piece
//! size, no progress or cancel, takes files in whatever order the disk lists
//! them (so the same folder makes a different torrent each time), and includes
//! `.DS_Store`.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use sha1::{Digest, Sha1};
use tauri::{AppHandle, Emitter};

const MAX_FILES: usize = 20_000;
const MAX_TRACKERS: usize = 32;
const MIN_PIECE: u64 = 16 * 1024;
const MAX_PIECE: u64 = 16 * 1024 * 1024;
/// Pieces to aim for: enough to share well, few enough for a small `.torrent`.
const WANTED_PIECES: u64 = 1_500;

struct SourceFile {
    /// Path inside the torrent, one part per folder.
    parts: Vec<String>,
    path: PathBuf,
    len: u64,
}

struct Source {
    path: PathBuf,
    name: String,
    folder: bool,
    files: Vec<SourceFile>,
    size: u64,
    /// Hidden files and links, left out.
    skipped: usize,
}

struct Made {
    hash: String,
    name: String,
    path: PathBuf,
    magnet: String,
    private: bool,
    bytes: Vec<u8>,
}

static SOURCE: Mutex<Option<PathBuf>> = Mutex::new(None);
static MADE: Mutex<Option<Made>> = Mutex::new(None);
static CANCEL: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicBool = AtomicBool::new(false);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// A name as it goes in the torrent. Torrents hold UTF-8 names only.
fn utf8(name: Option<&std::ffi::OsStr>) -> Result<String, String> {
    let name = name.ok_or("Choose a file or a folder, not a whole disk")?;
    name.to_str().map(str::to_string).ok_or_else(|| format!("\"{}\" has a name a torrent can't hold", name.to_string_lossy()))
}

fn hidden(name: &str) -> bool {
    name.starts_with('.') || ["thumbs.db", "desktop.ini"].contains(&name.to_ascii_lowercase().as_str())
}

/// What a torrent of `path` would hold. Blocking.
fn scan(path: &Path) -> Result<Source, String> {
    let unreadable = |p: &Path, e: std::io::Error| format!("Couldn't read {}: {e}", p.display());
    let name = utf8(path.file_name())?;
    let meta = std::fs::metadata(path).map_err(|e| unreadable(path, e))?;
    let mut source = Source { path: path.to_path_buf(), name, folder: meta.is_dir(), files: Vec::new(), size: 0, skipped: 0 };
    if source.folder {
        let mut stack = vec![(path.to_path_buf(), Vec::<String>::new())];
        while let Some((dir, parts)) = stack.pop() {
            for entry in std::fs::read_dir(&dir).map_err(|e| unreadable(&dir, e))? {
                let entry = entry.map_err(|e| unreadable(&dir, e))?;
                let kind = entry.file_type().map_err(|e| unreadable(&entry.path(), e))?;
                // Hidden files are the system's, or private (.git, .env). A
                // link could lead anywhere outside the folder.
                if hidden(&entry.file_name().to_string_lossy()) || !(kind.is_dir() || kind.is_file()) {
                    source.skipped += 1;
                    continue;
                }
                let mut parts = parts.clone();
                parts.push(utf8(Some(&entry.file_name()))?);
                if kind.is_dir() {
                    stack.push((entry.path(), parts));
                    continue;
                }
                if source.files.len() == MAX_FILES {
                    return Err(format!("That folder has more than {MAX_FILES} files, too many for one torrent"));
                }
                let len = entry.metadata().map_err(|e| unreadable(&entry.path(), e))?.len();
                source.files.push(SourceFile { parts, path: entry.path(), len });
            }
        }
        source.files.sort_by(|a, b| a.parts.cmp(&b.parts));
    } else {
        source.files.push(SourceFile { parts: vec![source.name.clone()], path: path.to_path_buf(), len: meta.len() });
    }
    source.size = source.files.iter().map(|f| f.len).sum();
    if source.size == 0 {
        return Err("There's nothing in there to share".into());
    }
    Ok(source)
}

fn piece_size(total: u64) -> u64 {
    (total / WANTED_PIECES).max(1).next_power_of_two().clamp(MIN_PIECE, MAX_PIECE)
}

/// The SHA-1 of every piece, files read end to end. None if cancelled.
fn hash_pieces(files: &[SourceFile], piece: u64, cancel: &AtomicBool, progress: &mut dyn FnMut(u64)) -> Result<Option<Vec<u8>>, String> {
    let mut pieces = Vec::new();
    let mut hasher = Sha1::new();
    let mut in_piece = 0u64;
    let mut done = 0u64;
    let mut buf = vec![0u8; 1024 * 1024];
    for f in files {
        let failed = |e: std::io::Error| format!("Couldn't read {}: {e}", f.path.display());
        let mut file = std::fs::File::open(&f.path).map_err(failed)?;
        let mut left = f.len;
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Ok(None);
            }
            // One byte past the end, to notice a file still being written.
            let want = left.max(1).min(buf.len() as u64).min(piece - in_piece) as usize;
            let n = file.read(&mut buf[..want]).map_err(failed)?;
            if (n == 0) != (left == 0) {
                return Err(format!("{} changed while it was being read. Try again once it is finished.", f.path.display()));
            }
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            left -= n as u64;
            in_piece += n as u64;
            done += n as u64;
            if in_piece == piece {
                pieces.extend_from_slice(&hasher.finalize_reset());
                in_piece = 0;
            }
            progress(done);
        }
    }
    if in_piece > 0 {
        pieces.extend_from_slice(&hasher.finalize_reset());
    }
    Ok(Some(pieces))
}

/// Just enough bencoding to write a torrent. Dictionary keys must be written
/// in byte order; the callers below do.
#[derive(Default)]
struct Bencode(Vec<u8>);

impl Bencode {
    fn raw(&mut self, b: &[u8]) -> &mut Self {
        self.0.extend_from_slice(b);
        self
    }
    fn bytes(&mut self, b: &[u8]) -> &mut Self {
        self.raw(format!("{}:", b.len()).as_bytes()).raw(b)
    }
    fn text(&mut self, s: &str) -> &mut Self {
        self.bytes(s.as_bytes())
    }
    fn int(&mut self, n: u64) -> &mut Self {
        self.raw(format!("i{n}e").as_bytes())
    }
}

fn encode(source: &Source, piece: u64, pieces: &[u8], trackers: &[String], private: bool, created: u64) -> Vec<u8> {
    let mut b = Bencode::default();
    b.raw(b"d");
    if let Some(first) = trackers.first() {
        b.text("announce").text(first).text("announce-list").raw(b"l");
        for t in trackers {
            b.raw(b"l").text(t).raw(b"e");
        }
        b.raw(b"e");
    }
    b.text("created by").text("Prism").text("creation date").int(created).text("info").raw(b"d");
    if source.folder {
        b.text("files").raw(b"l");
        for f in &source.files {
            b.raw(b"d").text("length").int(f.len).text("path").raw(b"l");
            for part in &f.parts {
                b.text(part);
            }
            b.raw(b"ee");
        }
        b.raw(b"e");
    } else {
        b.text("length").int(source.size);
    }
    b.text("name").text(&source.name).text("piece length").int(piece).text("pieces").bytes(pieces);
    if private {
        b.text("private").int(1);
    }
    b.raw(b"ee");
    b.0
}

/// The trackers typed in, each checked: one dropped in silence would be a
/// torrent nobody finds.
fn parse_trackers(raw: &str) -> Result<Vec<String>, String> {
    let mut out: Vec<String> = Vec::new();
    for t in raw.split(['\n', ',']).map(str::trim).filter(|t| !t.is_empty()) {
        let Some(ok) = crate::parse_extra_trackers(t).into_iter().next() else {
            return Err(format!("\"{t}\" isn't a tracker address. They start with http://, https:// or udp://"));
        };
        if !out.contains(&ok) {
            out.push(ok);
        }
    }
    if out.len() > MAX_TRACKERS {
        return Err(format!("At most {MAX_TRACKERS} trackers"));
    }
    Ok(out)
}

fn magnet(hash: &str, name: &str, trackers: &[String]) -> String {
    let mut m = crate::magnet_for(hash, name);
    for t in trackers {
        m.push_str("&tr=");
        m.extend(url::form_urlencoded::byte_serialize(t.as_bytes()));
    }
    m
}

/// Hash `source` and build its torrent. None if cancelled. Blocking.
fn build(source: &Source, trackers: &[String], private: bool, cancel: &AtomicBool, progress: &mut dyn FnMut(u64)) -> Result<Option<Made>, String> {
    let piece = piece_size(source.size);
    let Some(pieces) = hash_pieces(&source.files, piece, cancel, progress)? else { return Ok(None) };
    let created = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let bytes = encode(source, piece, &pieces, trackers, private, created);
    if bytes.len() as u64 > crate::MAX_TORRENT_FILE_BYTES {
        return Err("That is too much for one torrent. Share it in parts.".into());
    }
    // Read back by the engine that will share it.
    let (hash, _) = crate::torrent_identity(&bytes).ok_or("The torrent didn't come out right")?;
    let magnet = magnet(&hash, &source.name, trackers);
    Ok(Some(Made { hash, name: source.name.clone(), path: source.path.clone(), magnet, private, bytes }))
}

// ── Commands ─────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct TorrentSourceInfo {
    name: String,
    folder: bool,
    files: usize,
    size: u64,
    skipped: usize,
}

/// Choose what to make a torrent of. None if cancelled.
#[tauri::command]
pub async fn pick_torrent_source(app: AppHandle, window: tauri::Window, folder: bool) -> Result<Option<TorrentSourceInfo>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let dialog = app.dialog().file().set_parent(&window);
    let done = move |picked| {
        let _ = tx.send(picked);
    };
    if folder {
        dialog.set_title("Choose a folder to share").pick_folder(done);
    } else {
        dialog.set_title("Choose a file to share").pick_file(done);
    }
    let Some(picked) = rx.await.map_err(|_| "File picker was closed".to_string())? else { return Ok(None) };
    let path = picked.into_path().map_err(|e| format!("Invalid file: {e}"))?;
    let source = tauri::async_runtime::spawn_blocking(move || {
        let path = path.canonicalize().map_err(|e| format!("Couldn't read {}: {e}", path.display()))?;
        scan(&path)
    })
    .await
    .map_err(|e| e.to_string())??;
    *lock(&SOURCE) = Some(source.path.clone());
    Ok(Some(TorrentSourceInfo {
        name: source.name,
        folder: source.folder,
        files: source.files.len(),
        size: source.size,
        skipped: source.skipped,
    }))
}

#[derive(Serialize)]
pub struct MadeTorrent {
    name: String,
    /// Absent for a private torrent, which can't be found by magnet.
    #[serde(skip_serializing_if = "Option::is_none")]
    magnet: Option<String>,
}

#[derive(Serialize, Clone)]
struct Progress {
    done: u64,
    total: u64,
}

/// Hash what was picked and make its torrent, kept until the next one. None
/// if cancelled.
#[tauri::command]
pub async fn make_torrent(app: AppHandle, trackers: String, private: bool) -> Result<Option<MadeTorrent>, String> {
    let trackers = parse_trackers(&trackers)?;
    if private && trackers.is_empty() {
        return Err("A private torrent needs a tracker".into());
    }
    let path = lock(&SOURCE).clone().ok_or("Choose a file or folder first")?;
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("Another torrent is being made".into());
    }
    CANCEL.store(false, Ordering::SeqCst);
    let made = tauri::async_runtime::spawn_blocking(move || {
        // Looked at again: it may have changed since it was picked.
        let source = scan(&path)?;
        let mut last = Instant::now();
        build(&source, &trackers, private, &CANCEL, &mut |done| {
            if done == source.size || last.elapsed() >= Duration::from_millis(150) {
                last = Instant::now();
                let _ = app.emit("torrent-making", Progress { done, total: source.size });
            }
        })
    })
    .await;
    BUSY.store(false, Ordering::SeqCst);
    let Some(made) = made.map_err(|e| e.to_string())?? else { return Ok(None) };
    log::info!("made a torrent: {} ({} bytes of metadata)", made.hash, made.bytes.len());
    let out = MadeTorrent { name: made.name.clone(), magnet: (!made.private).then(|| made.magnet.clone()) };
    *lock(&MADE) = Some(made);
    Ok(Some(out))
}

#[tauri::command]
pub async fn cancel_make_torrent() {
    CANCEL.store(true, Ordering::SeqCst);
}

/// Save the torrent just made where the user says. False if cancelled.
#[tauri::command]
pub async fn save_made_torrent(app: AppHandle, window: tauri::Window) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let (name, bytes) = lock(&MADE).as_ref().map(|m| (m.name.clone(), m.bytes.clone())).ok_or("Make a torrent first")?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_parent(&window)
        .set_title("Save the torrent")
        .set_file_name(format!("{name}.torrent"))
        .add_filter("Torrent", &["torrent"])
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });
    let Some(picked) = rx.await.map_err(|_| "File picker was closed".to_string())? else { return Ok(false) };
    let path = picked.into_path().map_err(|e| format!("Invalid file: {e}"))?;
    tokio::fs::write(&path, bytes).await.map_err(|e| format!("Couldn't save the torrent: {e}"))?;
    Ok(true)
}

#[derive(Serialize)]
pub struct SharedTorrent {
    magnet: String,
    /// The queue item's destination: the folder the shared thing is in.
    folder: String,
}

/// Get the torrent just made ready to share: its details stored for the
/// engine, and its files recorded as the user's own (own_files.rs). The page
/// then queues the magnet like any other.
#[tauri::command]
pub async fn share_made_torrent(app: AppHandle) -> Result<SharedTorrent, String> {
    let (hash, name, path, magnet, private, bytes) = lock(&MADE)
        .as_ref()
        .map(|m| (m.hash.clone(), m.name.clone(), m.path.clone(), m.magnet.clone(), m.private, m.bytes.clone()))
        .ok_or("Make a torrent first")?;
    // librqbit 9 tells the session's extra trackers about a private torrent
    // that has one tracker of its own.
    if private && !crate::extra_trackers(&app).is_empty() {
        return Err("Prism would also tell your additional trackers about this private torrent. Clear them in Settings to share it.".into());
    }
    let folder = path.parent().ok_or("Choose a file or a folder, not a whole disk")?;
    let folder = crate::canonical_string(folder);
    tauri::async_runtime::spawn_blocking(move || {
        // The record first: without it the engine would treat the files as its own.
        crate::own_files::remember(&app, &hash, &path)?;
        crate::store_torrent_bytes(&app, &name, &bytes)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(SharedTorrent { magnet, folder })
}

/// A torrent of `path`, for torrent.rs's tests.
#[cfg(test)]
pub(crate) fn test_torrent(path: &Path) -> Vec<u8> {
    build(&scan(path).unwrap(), &[], false, &AtomicBool::new(false), &mut |_| {}).unwrap().unwrap().bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("prism-make-{tag}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            TempDir(dir.canonicalize().unwrap())
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    static GO: AtomicBool = AtomicBool::new(false);

    fn make(source: &Source, private: bool) -> Made {
        build(source, &["udp://t.example:80/announce".into(), "https://t.example/a?k=1&b".into()], private, &GO, &mut |_| {}).unwrap().unwrap()
    }

    #[test]
    fn a_folder_leaves_out_hidden_files_and_links_and_is_the_same_every_time() {
        let tmp = TempDir::new("folder");
        let dir = tmp.0.join("Sommeré 24");
        std::fs::create_dir_all(dir.join("b")).unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        for (p, text) in [("z.txt", "zz"), ("b/a.txt", "aaa"), ("empty.bin", ""), (".env", "secret"), (".git/x", "x"), ("Thumbs.db", "x")] {
            std::fs::write(dir.join(p), text).unwrap();
        }
        let mut hidden = 3;
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc/hosts", dir.join("link")).unwrap();
            hidden += 1;
        }
        let source = scan(&dir).unwrap();
        let names: Vec<String> = source.files.iter().map(|f| f.parts.join("/")).collect();
        assert_eq!(names, ["b/a.txt", "empty.bin", "z.txt"]);
        assert_eq!((source.size, source.skipped), (5, hidden));

        let made = make(&source, false);
        assert_eq!(made.hash, make(&scan(&dir).unwrap(), false).hash);
        assert_ne!(made.hash, make(&source, true).hash, "private is part of a torrent's identity");
        let t = librqbit::torrent_from_bytes(&made.bytes).unwrap();
        let info = t.info.data.validate().unwrap();
        assert_eq!(info.name().unwrap(), source.name);
        assert_eq!(info.iter_file_details().count(), 3);
        assert!(librqbit::torrent_from_bytes(&make(&source, true).bytes).unwrap().info.data.private);
        assert_eq!(crate::magnet_info_hash(&made.magnet), Some(made.hash.clone()));
        assert_eq!(crate::magnet_trackers(&made.magnet), ["udp://t.example:80/announce", "https://t.example/a?k=1&b"]);
    }

    /// Pieces cross file edges, and a size that divides evenly has no spare
    /// piece at the end.
    #[test]
    fn pieces_run_across_files() {
        let tmp = TempDir::new("pieces");
        let data: Vec<u8> = (0..MIN_PIECE * 3).map(|n| (n % 251) as u8).collect();
        std::fs::write(tmp.0.join("a"), &data[..20_000]).unwrap();
        std::fs::write(tmp.0.join("b"), &data[20_000..]).unwrap();
        let source = scan(&tmp.0).unwrap();
        let mut seen = 0;
        let pieces = hash_pieces(&source.files, MIN_PIECE, &GO, &mut |n| seen = n).unwrap().unwrap();
        let expected: Vec<u8> = data.chunks(MIN_PIECE as usize).flat_map(|c| Sha1::digest(c).to_vec()).collect();
        assert_eq!(pieces, expected);
        assert_eq!(seen, source.size);

        assert!(hash_pieces(&source.files, MIN_PIECE, &AtomicBool::new(true), &mut |_| {}).unwrap().is_none(), "cancelled");
        for changed in [&data[..100], &data[..30_000]] {
            std::fs::write(tmp.0.join("a"), changed).unwrap();
            assert!(hash_pieces(&source.files, MIN_PIECE, &GO, &mut |_| {}).is_err(), "changed since it was looked at");
        }
    }

    #[test]
    fn nothing_to_share_is_said() {
        let tmp = TempDir::new("none");
        std::fs::write(tmp.0.join("empty"), "").unwrap();
        assert!(scan(&tmp.0).is_err());
        assert!(scan(Path::new("/")).is_err());
    }

    #[test]
    fn piece_sizes_grow_with_the_size() {
        assert_eq!(piece_size(1), MIN_PIECE);
        assert_eq!(piece_size(1_500 * 1024 * 1024), 1024 * 1024);
        assert_eq!(piece_size(u64::MAX / 2), MAX_PIECE);
    }

    #[test]
    fn a_bad_tracker_is_refused_not_dropped() {
        assert_eq!(parse_trackers(" udp://a.example:1/announce\n\nhttps://b.example/a, udp://a.example:1/announce").unwrap().len(), 2);
        assert!(parse_trackers("https://ok.example/a\nnonsense").unwrap_err().contains("nonsense"));
        assert!(parse_trackers("").unwrap().is_empty());
    }
}
