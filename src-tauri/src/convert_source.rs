//! Which files may be converted: Prism's own downloads (ledger.rs), and any
//! file the user chose in the dialog here.
//!
//! The page never names a new file. It asks for the dialog, Rust shows it, and
//! what the user picks is remembered on disk, so a conversion still waiting in
//! the queue works after a restart. Being on this list allows converting and
//! nothing else: not opening, not trashing.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Manager};

use crate::encoders::SourceInfo;

const MAX_PICKED: usize = 500;

static PICKED: Mutex<Option<Vec<String>>> = Mutex::new(None);

fn list_file(app: &AppHandle) -> Option<PathBuf> {
    // Beside the ledger: a folder the page can't write to.
    app.path().app_data_dir().ok().map(|d| d.join("ledger").join("convert-sources.json"))
}

fn with_picked<T>(app: &AppHandle, f: impl FnOnce(&mut Vec<String>) -> T) -> T {
    let mut guard = PICKED.lock().unwrap_or_else(|p| p.into_inner());
    let list = guard.get_or_insert_with(|| {
        list_file(app)
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    });
    f(list)
}

/// Add to the list, newest last, dropping the oldest past the cap.
fn remember(list: &mut Vec<String>, path: &str) {
    list.retain(|p| p != path);
    list.push(path.to_string());
    if list.len() > MAX_PICKED {
        list.drain(..list.len() - MAX_PICKED);
    }
}

/// The canonical path of a file that may be converted, or why it may not.
pub fn allowed(app: &AppHandle, path: &str) -> Result<String, String> {
    if with_picked(app, |list| list.iter().any(|p| p == path)) {
        // Resolved again: a link put in its place since isn't what was picked.
        let now = Path::new(path).canonicalize().map_err(|_| "That file isn't there any more".to_string())?;
        if crate::canonical_string(&now) == path {
            return Ok(path.to_string());
        }
    }
    let path = crate::validate_open_path(path, false, &crate::picked_dirs(app))?;
    crate::ledger::require_recorded(app, &path)?;
    Ok(path)
}

#[derive(serde::Serialize)]
pub struct PickedSource {
    path: String,
    title: String,
}

/// "Convert a file…": the dialog, and what was chosen. Empty if cancelled.
#[tauri::command]
pub async fn pick_convert_files(app: AppHandle, window: tauri::Window) -> Result<Vec<PickedSource>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_parent(&window)
        .set_title("Choose files to convert")
        .add_filter("Audio and video", crate::player::PLAYABLE_EXTENSIONS)
        .pick_files(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = rx.await.map_err(|_| "File picker was closed".to_string())?.unwrap_or_default();
    let mut out = Vec::new();
    for file in picked {
        let Ok(path) = file.into_path() else { continue };
        let Ok(path) = path.canonicalize() else { continue };
        // The filter is a suggestion; "All files" gets past it.
        if !path.is_file() || !crate::player::is_playable(&path) {
            continue;
        }
        let title = path.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        out.push(PickedSource { path: crate::canonical_string(&path), title });
    }
    let saved = with_picked(&app, |list| {
        for f in &out {
            remember(list, &f.path);
        }
        serde_json::to_string(list).ok()
    });
    if let (Some(file), Some(text)) = (list_file(&app), saved) {
        // Without it this session still works; only a restart forgets.
        let written = file.parent().map(std::fs::create_dir_all).transpose().and_then(|_| std::fs::write(&file, text));
        if let Err(e) = written {
            log::warn!("couldn't save the list of files to convert: {e}");
        }
    }
    Ok(out)
}

/// What the convert dialog needs to know about a file. None when ffprobe
/// can't say: the dialog then offers everything and ffmpeg has the last word.
#[tauri::command]
pub async fn convert_source_info(app: AppHandle, path: String) -> Result<Option<SourceInfo>, String> {
    let path = allowed(&app, &path)?;
    let Some(ffmpeg) = crate::find_ffmpeg_blocking(&app).await else {
        return Err("Converting needs ffmpeg, which isn't installed".into());
    };
    Ok(crate::encoders::probe(&ffmpeg, &path).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_keeps_the_newest_and_each_once() {
        let mut list: Vec<String> = Vec::new();
        for n in 0..MAX_PICKED + 5 {
            remember(&mut list, &n.to_string());
        }
        assert_eq!((list.len(), list[0].as_str()), (MAX_PICKED, "5"));
        remember(&mut list, "5");
        assert_eq!((list.len(), list.last().unwrap().as_str()), (MAX_PICKED, "5"));
    }
}
