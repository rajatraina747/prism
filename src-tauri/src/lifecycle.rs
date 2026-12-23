//! Closing the window, and quitting.
//!
//! Downloads run in this process, so ending it ends them: yt-dlp is killed,
//! torrents stop seeding, direct downloads stop mid-file. Closing the window
//! used to do exactly that, with no warning, while the tray icon suggested
//! Prism would carry on in the background. Now:
//!
//! - closing the main window hides it (the `closeToTray` setting, on by
//!   default) and the work carries on; the tray, the Dock, a second launch or
//!   the "show Prism" hotkey bring it back;
//! - every deliberate Quit — the tray, the menu (⌘Q included), closing the
//!   window with `closeToTray` off — asks first while anything is running.
//!
//! ⌘Q is only catchable because the menu's Quit is Prism's own item
//! (`app_menu.rs`): the predefined one calls `-[NSApp terminate:]`, which
//! reaches Rust as `RunEvent::Exit`, too late to ask anything.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager};

/// Whether the tray icon was created. Without it a hidden window can only be
/// reached again through the Dock (macOS) or a second launch.
static TRAY_AVAILABLE: AtomicBool = AtomicBool::new(false);

pub(crate) fn set_tray_available(available: bool) {
    TRAY_AVAILABLE.store(available, Ordering::SeqCst);
}

/// Whether closing the main window hides it rather than quitting: the
/// setting, and somewhere to bring it back from.
pub(crate) fn close_to_tray(app: &AppHandle) -> bool {
    let reachable = cfg!(target_os = "macos") || TRAY_AVAILABLE.load(Ordering::SeqCst);
    reachable && crate::setting_bool(app, "closeToTray", true)
}

/// Downloads, direct downloads and torrents (seeding included) running now.
pub(crate) async fn active_work(app: &AppHandle) -> usize {
    let videos = app.state::<crate::DownloadManager>().active_count().await;
    let direct = app.state::<crate::http_engine::HttpEngine>().active_count().await;
    let torrents = app.state::<crate::torrent::TorrentManager>().active_count().await;
    videos + direct + torrents
}

/// The question asked before quitting with `active` transfers running.
pub(crate) fn quit_prompt(active: usize) -> String {
    crate::i18n::t_with("native.quit.prompt", &[("count", &active)])
}

/// Set while the quit question is on screen, so a second Quit (a double ⌘Q)
/// doesn't stack another dialog on the first.
static ASKING: AtomicBool = AtomicBool::new(false);

/// The page has saved what it was holding (`page_saved`).
static PAGE_SAVED: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// How long a quit waits for the page: enough for its few small writes, and
/// short enough that a page that is stuck, or never loaded, isn't noticed.
const PAGE_SAVE_WAIT: std::time::Duration = std::time::Duration::from_millis(1500);

/// Quit now. Settings, the Library and statistics are the page's to save,
/// and wait a moment before they are, so it is asked to save them first.
pub(crate) async fn quit_now(app: &AppHandle) {
    use tauri::Emitter;
    let saved = PAGE_SAVED.notified();
    tokio::pin!(saved);
    // Listening before asking: an answer can't slip in between.
    saved.as_mut().enable();
    if app.get_webview_window("main").is_some() && app.emit_to("main", "save-now", ()).is_ok()
        && tokio::time::timeout(PAGE_SAVE_WAIT, saved).await.is_err()
    {
        log::warn!("quit: the page didn't answer in time; its last changes may not be saved");
    }
    app.exit(0);
}

#[tauri::command]
pub async fn page_saved() {
    PAGE_SAVED.notify_waiters();
}

/// Quit, asking first if anything is running.
pub(crate) fn request_quit(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let active = active_work(&app).await;
        if active == 0 {
            quit_now(&app).await;
            return;
        }
        if ASKING.swap(true, Ordering::SeqCst) {
            return;
        }
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
        crate::show_main_window(&app);
        let quit_app = app.clone();
        app.dialog()
            .message(quit_prompt(active))
            .title(crate::i18n::t("native.quit.title"))
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(crate::i18n::t("native.quit.confirm"), crate::i18n::t("native.quit.keep")))
            .show(move |quit| {
                ASKING.store(false, Ordering::SeqCst);
                if quit {
                    log::info!("quit confirmed with {active} transfer(s) running");
                    tauri::async_runtime::spawn(async move { quit_now(&quit_app).await });
                }
            });
    });
}

/// Shown once per launch, the first time the window is hidden on a platform
/// where a hidden window leaves nothing on screen to say Prism is still
/// there (Windows, Linux — macOS keeps the Dock icon).
static TOLD_ABOUT_TRAY: AtomicBool = AtomicBool::new(false);

/// The main window's close button: hide, or quit (asking first).
pub(crate) fn on_main_close_requested(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    let app = window.app_handle();
    api.prevent_close();
    if close_to_tray(app) {
        let _ = window.hide();
        if cfg!(not(target_os = "macos")) && !TOLD_ABOUT_TRAY.swap(true, Ordering::SeqCst) {
            use tauri_plugin_notification::NotificationExt;
            let _ = app
                .notification()
                .builder()
                .title(crate::i18n::t("native.background.title"))
                .body(crate::i18n::t("native.background.body"))
                .show();
        }
    } else {
        request_quit(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_prompt_counts_what_would_stop() {
        assert!(quit_prompt(1).starts_with("1 transfer is"));
        assert!(quit_prompt(3).starts_with("3 transfers are"));
    }
}
