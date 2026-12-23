//! Whether the browser chosen under Browser cookies is signed in to YouTube,
//! asked before a download fails rather than after (2026-12-23: every
//! subscription check failed for two weeks because macOS refused Safari's
//! cookies, and nothing said so).

use crate::errors::{self, PrismError};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SignIn {
    SignedIn,
    SignedOut,
    /// The system won't let Prism open the cookie store.
    Blocked,
    /// Never used here, or not installed.
    NoCookies,
    /// Encrypted, and the key was refused (Keychain) or can't be had (Chrome
    /// on Windows).
    Locked,
    /// Held open by the running browser (Windows).
    InUse,
}

/// Longer than a lookup needs: macOS may be waiting for an answer about
/// Chrome's Keychain entry.
const TIMEOUT_SECS: u64 = 90;

/// Read yt-dlp's verdict on `:ytsubs`, a page only an account has. Anything
/// that isn't an answer about the sign-in is an error, never "signed out".
fn verdict(code: Option<i32>, stderr: &str) -> Result<SignIn, PrismError> {
    let lower = stderr.to_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|n| lower.contains(n));
    if errors::cookies_blocked(stderr) {
        return Ok(SignIn::Blocked);
    }
    if has(&["could not find"]) && has(&["cookies database"]) {
        return Ok(SignIn::NoCookies);
    }
    if has(&["could not copy"]) && has(&["cookie database"]) {
        return Ok(SignIn::InUse);
    }
    // An expired session still exits 0, with an empty list and this warning.
    let refused = has(&["no longer valid", "login details are needed"]);
    if code == Some(0) && !refused {
        return Ok(SignIn::SignedIn);
    }
    // Only when it mattered: one odd cookie that won't decrypt is normal.
    if has(&["failed to decrypt", "cannot decrypt", "find-generic-password failed", "failed to read password"]) {
        return Ok(SignIn::Locked);
    }
    if refused {
        return Ok(SignIn::SignedOut);
    }
    Err(errors::classify_output(stderr))
}

/// The page passes the browser, because settings.json is saved a moment after
/// the choice is made. No items are asked for: only whether it opens.
#[tauri::command]
pub async fn check_sign_in(app: tauri::AppHandle, browser: String) -> Result<SignIn, PrismError> {
    if !crate::is_cookie_browser(&browser) {
        return Err(PrismError::new(errors::ErrorCode::InvalidInput, "Unknown browser"));
    }
    let mut args: Vec<String> =
        ["--flat-playlist", "--playlist-items", "0", "--dump-single-json", "--no-download"].map(String::from).into();
    args.extend(crate::network_args(&app, Some(browser)));
    args.extend(["--".into(), ":ytsubs".into()]);
    let (code, _, stderr) = crate::run_ytdlp_capture(crate::lookup_command(&app)?.args(&args), TIMEOUT_SECS).await?;
    let found = verdict(code, &String::from_utf8_lossy(&stderr));
    log::info!("sign-in check: {}", found.as_ref().map_or_else(|e| format!("no answer ({:?})", e.code), |s| format!("{s:?}")));
    found
}

/// System Settings at Full Disk Access. Errors where there is no such page,
/// and the page then says where to look instead.
#[tauri::command]
pub async fn open_full_disk_access() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        const PANE: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";
        let opened = tauri::async_runtime::spawn_blocking(|| std::process::Command::new("/usr/bin/open").arg(PANE).output()).await;
        if matches!(opened, Ok(Ok(o)) if o.status.success()) {
            return Ok(());
        }
    }
    Err("Couldn't open System Settings".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    // What yt-dlp printed for each case (2026-12-23), paths shortened.
    #[test]
    fn each_answer_is_told_apart() {
        for (code, stderr, want) in [
            (0, "", SignIn::SignedIn),
            (0, "WARNING: Your yt-dlp version (2026.08.19) is older than 90 days!", SignIn::SignedIn),
            (0, "WARNING: [youtube:tab] The provided YouTube account cookies are no longer valid. They have likely been rotated", SignIn::SignedOut),
            (1, "ERROR: [youtube:subscriptions] Login details are needed to download this content. Use --cookies-from-browser or --cookies", SignIn::SignedOut),
            (1, "ERROR: [Errno 1] Operation not permitted: '/Users/a/Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'", SignIn::Blocked),
            (1, "ERROR: [Errno 13] Permission denied: '/tmp/ff/cookies.sqlite'", SignIn::Blocked),
            (1, "ERROR: could not find chrome cookies database in \"/tmp/none\"", SignIn::NoCookies),
            (1, "ERROR: Could not copy Chrome cookie database. See  https://github.com/yt-dlp/yt-dlp/issues/7271", SignIn::InUse),
            (1, "ERROR: Failed to decrypt with DPAPI. See  https://github.com/yt-dlp/yt-dlp/issues/10927", SignIn::Locked),
            (1, "WARNING: find-generic-password failed\nWARNING: cannot decrypt v10 cookies: no key found\nERROR: [youtube:subscriptions] Login details are needed to download this content.", SignIn::Locked),
            (0, "WARNING: cannot decrypt v11 cookies: no key found", SignIn::SignedIn),
        ] {
            assert_eq!(verdict(Some(code), stderr).unwrap(), want, "{stderr}");
        }
    }

    #[test]
    fn no_answer_is_not_signed_out() {
        let offline = verdict(Some(1), "ERROR: [youtube:tab] Unable to download webpage: <urlopen error [Errno 8] nodename nor servname provided>");
        assert_eq!(offline.unwrap_err().code, errors::ErrorCode::Network);
        assert!(verdict(None, "").is_err());
    }
}
