//! Sharing files the user already has, from a torrent Prism made
//! (make_torrent.rs).
//!
//! Every other torrent's files are Prism's: it wrote them, so it may resize,
//! overwrite, move, quarantine or delete them. These are the user's. So Rust
//! keeps its own record of which torrent shares what, where the page can't
//! write it, and the engine reads such files through a storage that can do
//! nothing but read.

use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use librqbit::storage::{BoxStorageFactory, StorageFactory, TorrentStorage};
use librqbit::{ManagedTorrentShared, TorrentMetadata};
use tauri::{AppHandle, Manager};

const MAX_RECORDS: usize = 2_000;

static LOCK: Mutex<()> = Mutex::new(());

fn record_file(app: &AppHandle) -> Option<PathBuf> {
    // Beside the ledger: a folder the page can't write to.
    app.path().app_data_dir().ok().map(|d| d.join("ledger").join("own-files.json"))
}

/// `[info hash, path]` pairs, oldest first. Missing = none; unreadable is an
/// error, since "none" would mean "these files are Prism's to change".
fn read(file: &Path) -> Result<Vec<(String, PathBuf)>, String> {
    match std::fs::read_to_string(file) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("Couldn't read the record of shared files: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(format!("Couldn't read the record of shared files: {e}")),
    }
}

fn add(file: &Path, hash: &str, path: &Path) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let mut list = read(file)?;
    list.retain(|(h, p)| !(h == hash && p == path));
    list.push((hash.to_string(), path.to_path_buf()));
    if list.len() > MAX_RECORDS {
        list.drain(..list.len() - MAX_RECORDS);
    }
    let failed = |e: std::io::Error| format!("Couldn't save the record of shared files: {e}");
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(failed)?;
    }
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(&list).map_err(|e| e.to_string())?).map_err(failed)?;
    std::fs::rename(&tmp, file).map_err(failed)
}

/// Remember that the torrent `hash` shares the user's own `path`.
pub fn remember(app: &AppHandle, hash: &str, path: &Path) -> Result<(), String> {
    add(&record_file(app).ok_or("Could not resolve the app data directory")?, hash, path)
}

fn same_folder(a: &Path, b: &Path) -> bool {
    let canon = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    canon(a) == canon(b)
}

fn find(list: Vec<(String, PathBuf)>, hash: &str, destination: &Path) -> Option<PathBuf> {
    list.into_iter()
        .rev()
        .find(|(h, p)| h == hash && p.parent().is_some_and(|dir| same_folder(dir, destination)))
        .map(|(_, p)| p)
}

/// The user's own file or folder that `url` shares from `destination`, if it
/// is one. The same torrent sent to another folder is an ordinary download.
pub fn shared_from(app: &AppHandle, url: &str, destination: &str) -> Result<Option<PathBuf>, String> {
    let (Some(file), Some(hash)) = (record_file(app), crate::magnet_info_hash(url)) else { return Ok(None) };
    let list = {
        let _guard = LOCK.lock().unwrap_or_else(|p| p.into_inner());
        read(&file)?
    };
    Ok(find(list, &hash, Path::new(&crate::expand_tilde(destination))))
}

/// Info hash and path of everything shared this way.
pub fn all(app: &AppHandle) -> Result<Vec<(String, PathBuf)>, String> {
    let Some(file) = record_file(app) else { return Ok(Vec::new()) };
    let _guard = LOCK.lock().unwrap_or_else(|p| p.into_inner());
    read(&file)
}

/// The folder the engine looks in: a shared folder itself, or the one a
/// shared file is in.
pub fn engine_folder(path: &Path) -> PathBuf {
    if path.is_dir() {
        return path.to_path_buf();
    }
    path.parent().map(Path::to_path_buf).unwrap_or_default()
}

pub const CHANGED: &str =
    "The shared files have changed or gone since this torrent was made. Make a new torrent to share them as they are now.";

/// Storage that reads files under `root` and never changes one.
#[derive(Clone)]
pub struct ReadOnly {
    root: PathBuf,
}

impl ReadOnly {
    pub fn factory(root: PathBuf) -> BoxStorageFactory {
        Box::new(ReadOnly { root })
    }
}

impl StorageFactory for ReadOnly {
    type Storage = Box<dyn TorrentStorage>;

    fn create(&self, _: &ManagedTorrentShared, _: &TorrentMetadata) -> anyhow::Result<Self::Storage> {
        Ok(Box::new(ReadOnlyFiles { root: self.root.clone(), files: Vec::new(), last: Mutex::new(None) }))
    }

    // librqbit refuses to save a torrent whose storage isn't its own kind, and
    // a refused save is a refused torrent. The saved entry must never be
    // loaded, though: it would come back with the ordinary storage, which
    // writes. torrent.rs drops these entries before every engine start.
    fn is_type_id(&self, _: std::any::TypeId) -> bool {
        true
    }

    fn clone_box(&self) -> BoxStorageFactory {
        Box::new(self.clone())
    }
}

struct ReadOnlyFiles {
    root: PathBuf,
    files: Vec<PathBuf>,
    /// The file read last, kept open. One at a time: a folder of 20,000 files
    /// would use up what the system lets a program have open.
    last: Mutex<Option<(usize, Arc<File>)>>,
}

impl ReadOnlyFiles {
    fn open(&self, id: usize) -> anyhow::Result<Arc<File>> {
        let mut last = self.last.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((_, file)) = last.as_ref().filter(|(open, _)| *open == id) {
            return Ok(file.clone());
        }
        let path = self.files.get(id).ok_or_else(|| anyhow::anyhow!("no such file"))?;
        let file = Arc::new(File::open(path)?);
        *last = Some((id, file.clone()));
        Ok(file)
    }
}

#[cfg(unix)]
fn read_at(file: &File, buf: &mut [u8], offset: u64) -> std::io::Result<()> {
    std::os::unix::fs::FileExt::read_exact_at(file, buf, offset)
}

#[cfg(windows)]
fn read_at(file: &File, mut buf: &mut [u8], mut offset: u64) -> std::io::Result<()> {
    use std::os::windows::fs::FileExt;
    while !buf.is_empty() {
        match file.seek_read(buf, offset)? {
            0 => return Err(std::io::ErrorKind::UnexpectedEof.into()),
            n => {
                buf = &mut buf[n..];
                offset += n as u64;
            }
        }
    }
    Ok(())
}

impl TorrentStorage for ReadOnlyFiles {
    fn init(&mut self, _: &ManagedTorrentShared, metadata: &TorrentMetadata) -> anyhow::Result<()> {
        self.files = metadata.file_infos.iter().map(|f| self.root.join(&f.relative_filename)).collect();
        for (path, info) in self.files.iter().zip(&metadata.file_infos) {
            if !std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() == info.len) {
                anyhow::bail!(CHANGED);
            }
        }
        Ok(())
    }

    fn pread_exact(&self, file_id: usize, offset: u64, buf: &mut [u8]) -> anyhow::Result<()> {
        Ok(read_at(&*self.open(file_id)?, buf, offset)?)
    }

    fn pwrite_all(&self, _: usize, _: u64, _: &[u8]) -> anyhow::Result<()> {
        anyhow::bail!(CHANGED)
    }

    // The rest would change the user's files, so they do nothing.
    fn remove_file(&self, _: usize, _: &Path) -> anyhow::Result<()> {
        Ok(())
    }

    fn remove_directory_if_empty(&self, _: &Path) -> anyhow::Result<()> {
        Ok(())
    }

    fn ensure_file_length(&self, _: usize, _: u64) -> anyhow::Result<()> {
        Ok(())
    }

    fn take(&self) -> anyhow::Result<Box<dyn TorrentStorage>> {
        Ok(Box::new(ReadOnlyFiles { root: self.root.clone(), files: self.files.clone(), last: Mutex::new(None) }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_torrent_is_the_users_only_where_they_shared_it_from() {
        let dir = std::env::temp_dir().join(format!("prism-own-{}", std::process::id()));
        let (here, there) = (dir.join("here"), dir.join("there"));
        std::fs::create_dir_all(&here).unwrap();
        std::fs::create_dir_all(&there).unwrap();
        let file = dir.join("ledger").join("own-files.json");
        let hash = "a".repeat(40);
        assert!(read(&file).unwrap().is_empty(), "no record yet");
        add(&file, &hash, &here.join("Show")).unwrap();
        add(&file, &hash, &here.join("Show")).unwrap();
        assert_eq!(read(&file).unwrap().len(), 1);

        let list = || read(&file).unwrap();
        // Known even while the files are missing: it must not turn into a
        // download that writes there.
        assert_eq!(find(list(), &hash, &here), Some(here.join("Show")));
        assert_eq!(find(list(), &hash, &there), None);
        assert_eq!(find(list(), &"b".repeat(40), &here), None);

        std::fs::write(&file, "{ damaged").unwrap();
        assert!(read(&file).is_err(), "damaged is not the same as none");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
