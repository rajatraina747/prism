//! Library → Locate: the user shows where a missing download went, and it
//! counts as Prism's again.
//!
//! As with every picker, the dialog runs here: the page can't name a path, and
//! can only ask about a recorded download that is really gone. A folder
//! outside home (an external drive) becomes an allowed one, as if picked in
//! Settings.
//!
//! One file is picked itself. A torrent of several is looked for in a folder
//! the user picks, and only the files recognised there are recorded, never the
//! folder: it may hold anything, and a recorded folder can be trashed whole.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::{ledger, player};

/// How long to look through a folder: a network drive can be slow, and the
/// Library has nothing to show meanwhile.
const LOOK_FOR: Duration = Duration::from_secs(10);

/// A file, by its path inside the torrent (what the page asks about) or inside
/// `Located::folder` (what was found).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ListedFile {
    name: String,
    size: u64,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Located {
    folder: String,
    files: Vec<ListedFile>,
}

/// Whether `found` can stand in for a missing download: the same type of
/// file, or at least something the player takes.
fn stands_in_for(found: &Path, missing: &Path) -> bool {
    let ext = |p: &Path| p.extension().map(|e| e.to_string_lossy().to_lowercase());
    (ext(found).is_some() && ext(found) == ext(missing)) || player::is_playable(found)
}

/// Where each of `wanted` is in `folder`, if it is, and whether there was time
/// to look everywhere. Blocking.
///
/// The size has to be exactly right. So does the name, except for video and
/// audio: a renamed episode is still that episode, but a `.txt` of the same
/// size is often another download's. The page's names are only compared, never
/// followed.
fn find(folder: &Path, wanted: &[ListedFile], home: Option<&Path>, until: Instant) -> (Vec<Option<PathBuf>>, bool) {
    let name_of = |name: &str| name.rsplit(['/', '\\']).next().unwrap_or(name).to_lowercase();
    let type_of = |name: &str| Path::new(name).extension().unwrap_or_default().to_string_lossy().to_lowercase();
    let types: HashSet<String> = wanted.iter().map(|w| type_of(&w.name)).collect();
    let mut by_size: HashMap<u64, Vec<usize>> = HashMap::new();
    for (i, w) in wanted.iter().enumerate() {
        by_size.entry(w.size).or_default().push(i);
    }
    let mut found: Vec<Option<PathBuf>> = vec![None; wanted.len()];
    let mut renamed = Vec::new();
    let mut finished = true;
    // Nearest first, so a copy further down doesn't replace the one meant.
    let mut folders = VecDeque::from([folder.to_path_buf()]);
    'look: while let Some(dir) = folders.pop_front() {
        // One that can't be read is passed over.
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            if found.iter().all(Option::is_some) {
                break 'look;
            }
            if Instant::now() > until {
                finished = false;
                break 'look;
            }
            let name = entry.file_name().to_string_lossy().to_lowercase();
            let Ok(kind) = entry.file_type() else { continue };
            // Hidden: a drive's `.Trashes`, `._` copies. Links are neither a
            // file nor a folder here, and could lead anywhere.
            if name.starts_with('.') {
                continue;
            }
            if kind.is_dir() {
                // Never ~/Library and the like, even when home itself is picked.
                if home.is_none_or(|h| crate::denied_subtree(&entry.path(), h).is_none()) {
                    folders.push_back(entry.path());
                }
                continue;
            }
            if !kind.is_file() || !types.contains(&type_of(&name)) {
                continue;
            }
            let Ok(size) = entry.metadata().map(|m| m.len()) else { continue };
            let Some(same_size) = by_size.get(&size) else { continue };
            if let Some(&i) = same_size.iter().find(|&&i| found[i].is_none() && name_of(&wanted[i].name) == name) {
                found[i] = Some(entry.path());
            } else if player::is_playable(Path::new(&name)) {
                renamed.push((entry.path(), type_of(&name), size));
            }
        }
    }
    // Only what no file has the name of.
    for (path, kind, size) in renamed {
        if let Some(&i) = by_size[&size].iter().find(|&&i| found[i].is_none() && type_of(&wanted[i].name) == kind) {
            found[i] = Some(path);
        }
    }
    (found, finished)
}

/// The deepest folder all of `files` are in.
fn common_folder(files: &[&Path]) -> Option<PathBuf> {
    let mut folder = files.first()?.parent()?.to_path_buf();
    while !files.iter().all(|f| f.starts_with(&folder)) && folder.pop() {}
    Some(folder)
}

/// Record `files` (canonical, all in `folder`) as Prism's, allowing the folder
/// first when it is outside the ones Prism may use.
fn adopt(app: &AppHandle, folder: &Path, files: &[(&Path, u64)]) -> Result<Located, String> {
    if crate::path_is_allowed(folder, &crate::picked_dirs(app)).is_err() {
        crate::allow_picked_folder(app, folder)?;
    }
    let roots = crate::picked_dirs(app);
    for (path, _) in files {
        crate::path_is_allowed(path, &roots)?;
    }
    let listed = files.iter().map(|&(path, size)| {
        ledger::record(app, &crate::canonical_string(path));
        let inside = path.strip_prefix(folder).unwrap_or(path);
        let name = inside.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/");
        ListedFile { name, size }
    });
    Ok(Located { files: listed.collect(), folder: crate::canonical_string(folder) })
}

/// Ask where `missing` went. `files` is what a torrent held: with more than
/// one, the answer is a folder to find them in. None when cancelled.
#[tauri::command]
pub async fn locate_download(app: AppHandle, window: tauri::Window, missing: String, files: Vec<ListedFile>) -> Result<Option<Located>, String> {
    use tauri_plugin_dialog::DialogExt;
    if !ledger::missing(&app, std::slice::from_ref(&missing)).first().copied().unwrap_or(false) {
        return Err("That file isn't missing".into());
    }
    let old = PathBuf::from(crate::expand_tilde(&missing));
    let name = old.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let several = files.len() > 1;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let dialog = app.dialog().file().set_parent(&window);
    let done = move |picked| {
        let _ = tx.send(picked);
    };
    if several {
        dialog.set_title(format!("Which folder is {name} in now?")).pick_folder(done);
    } else {
        dialog.set_title(format!("Where is {name}?")).pick_file(done);
    }
    let Some(picked) = rx.await.map_err(|_| "File picker was closed".to_string())? else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| format!("Invalid file: {e}"))?;
    let resolved = path.canonicalize().map_err(|e| format!("Invalid file: {e}"))?;
    let located = tauri::async_runtime::spawn_blocking(move || {
        if !several {
            if !resolved.is_file() || !stands_in_for(&resolved, &old) {
                return Err(format!("That isn't the same kind of file as {name}"));
            }
            let size = std::fs::metadata(&resolved).map_err(|e| format!("Invalid file: {e}"))?.len();
            let folder = resolved.parent().ok_or("Invalid file")?;
            return adopt(&app, folder, &[(&resolved, size)]);
        }
        let home = dirs::home_dir().and_then(|h| h.canonicalize().ok());
        let (found, finished) = find(&resolved, &files, home.as_deref(), Instant::now() + LOOK_FOR);
        let found: Vec<(&Path, u64)> = found.iter().zip(&files).filter_map(|(p, w)| Some((p.as_deref()?, w.size))).collect();
        let Some(folder) = common_folder(&found.iter().map(|(p, _)| *p).collect::<Vec<_>>()) else {
            return Err(if finished {
                "None of this download's files are in that folder".into()
            } else {
                "There's too much in that folder to look through. Choose one closer to this download".into()
            });
        };
        adopt(&app, &folder, &found)
    })
    .await
    .map_err(|e| format!("Couldn't look there: {e}"))??;
    log::info!("library: a missing download was located ({} file(s))", located.files.len());
    Ok(Some(located))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Dir(PathBuf);
    impl Dir {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("prism-locate-{tag}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Dir(dir.canonicalize().unwrap())
        }
        fn put(&self, name: &str, size: usize) -> PathBuf {
            let path = self.0.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, vec![b'x'; size]).unwrap();
            path
        }
        fn look(&self, wanted: &[(&str, u64)]) -> Vec<Option<String>> {
            let wanted: Vec<_> = wanted.iter().map(|&(name, size)| ListedFile { name: name.into(), size }).collect();
            let (found, finished) = find(&self.0, &wanted, Some(&self.0.join("home")), Instant::now() + LOOK_FOR);
            assert!(finished);
            let inside = |p: PathBuf| p.strip_prefix(&self.0).unwrap().to_string_lossy().replace('\\', "/");
            found.into_iter().map(|p| p.map(inside)).collect()
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn some(name: &str) -> Option<String> {
        Some(name.into())
    }

    #[test]
    fn only_the_same_kind_of_file_replaces_a_missing_one() {
        let yes = |a: &str, b: &str| stands_in_for(Path::new(a), Path::new(b));
        assert!(yes("/x/disc.ISO", "/v/disc.iso"));
        assert!(yes("/x/clip.mkv", "/v/clip.mp4"), "converted elsewhere");
        assert!(!yes("/x/run.command", "/v/clip.mp4"));
        assert!(!yes("/x/id_rsa", "/v/README"));
    }

    #[test]
    fn files_are_found_wherever_they_went_in_the_folder() {
        let d = Dir::new("found");
        d.put("Shows/Season 1/Ep1.mkv", 10);
        d.put("Shows/Season 1/Show - s01e02.mkv", 20);
        d.put("Shows/Season 1/Ep1.srt", 3);
        d.put("holiday.mkv", 11);
        assert_eq!(
            d.look(&[("Pack/ep1.mkv", 10), ("Pack/ep2.mkv", 20), ("Subs/ep1.srt", 3), ("Pack/ep3.mkv", 30)]),
            [some("Shows/Season 1/Ep1.mkv"), some("Shows/Season 1/Show - s01e02.mkv"), some("Shows/Season 1/Ep1.srt"), None],
            "by name, or by size for a renamed video; one that isn't there is left out"
        );
    }

    // Recording a file lets the Library open and trash it, so a near miss must
    // not count.
    #[test]
    fn a_file_that_only_looks_alike_is_not_taken() {
        let d = Dir::new("alike");
        d.put("ep1.mkv", 11);
        d.put("Other film/readme.txt", 5);
        d.put("ep2.mp4", 20);
        assert_eq!(
            d.look(&[("ep1.mkv", 10), ("info.txt", 5), ("ep2.mkv", 20)]),
            [None, None, None],
            "another size, another download's text file, another type"
        );
    }

    #[test]
    fn a_name_wins_over_a_size_and_one_file_answers_once() {
        let d = Dir::new("once");
        d.put("a/first.flac", 10);
        d.put("b/02.flac", 10);
        assert_eq!(d.look(&[("01.flac", 10), ("02.flac", 10), ("03.flac", 10)]), [some("a/first.flac"), some("b/02.flac"), None]);
    }

    #[test]
    fn hidden_and_private_places_and_links_are_passed_over() {
        let d = Dir::new("skip");
        d.put(".Trashes/501/ep1.mkv", 10);
        d.put("._ep1.mkv", 10);
        let private = if cfg!(target_os = "macos") { "Library" } else if cfg!(windows) { "AppData" } else { "bin" };
        d.put(&format!("home/{private}/ep1.mkv"), 10);
        let elsewhere = Dir::new("skip-target");
        elsewhere.put("ep1.mkv", 10);
        #[cfg(unix)]
        std::os::unix::fs::symlink(&elsewhere.0, d.0.join("link")).unwrap();
        assert_eq!(d.look(&[("ep1.mkv", 10), ("ep2.mkv", 20)]), [None, None]);
        d.put("home/Movies/ep1.mkv", 10);
        assert_eq!(d.look(&[("ep1.mkv", 10), ("ep2.mkv", 20)]), [some("home/Movies/ep1.mkv"), None]);
    }

    #[test]
    fn looking_stops_when_time_is_up() {
        let d = Dir::new("time");
        d.put("ep1.mkv", 10);
        let wanted = [ListedFile { name: "ep1.mkv".into(), size: 10 }];
        let past = Instant::now().checked_sub(Duration::from_secs(1)).unwrap();
        assert_eq!(find(&d.0, &wanted, None, past), (vec![None], false));
    }

    #[test]
    fn the_folder_is_the_deepest_that_holds_them_all() {
        let of = |files: &[&str]| common_folder(&files.iter().map(Path::new).collect::<Vec<_>>());
        assert_eq!(of(&["/m/TV/S1/a.mkv", "/m/TV/S1/b.mkv"]), Some("/m/TV/S1".into()));
        assert_eq!(of(&["/m/TV/S1/a.mkv", "/m/TV/S10/b.mkv"]), Some("/m/TV".into()));
        assert_eq!(of(&["/m/TV/S1/a.mkv", "/m/TV/b.mkv"]), Some("/m/TV".into()));
        assert_eq!(of(&[]), None);
    }
}
