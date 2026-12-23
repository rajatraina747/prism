//! Opening a page in the browser whose cookies Prism uses.
//!
//! Signing in only helps in that browser, and it needn't be the default one:
//! someone who browses in Safari may point Prism at Chrome, which they never
//! open and aren't signed in to (2026-12-23).

use std::process::Command;

struct Browser {
    /// The `cookiesFromBrowser` setting's name for it.
    id: &'static str,
    name: &'static str,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    mac_app: &'static str,
    /// Under Program Files or the user's local app data.
    #[cfg_attr(not(windows), allow(dead_code))]
    windows_exe: &'static str,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    linux: &'static [&'static str],
}

const BROWSERS: &[Browser] = &[
    Browser { id: "safari", name: "Safari", mac_app: "Safari", windows_exe: "", linux: &[] },
    Browser {
        id: "chrome",
        name: "Chrome",
        mac_app: "Google Chrome",
        windows_exe: r"Google\Chrome\Application\chrome.exe",
        linux: &["google-chrome", "google-chrome-stable"],
    },
    Browser { id: "firefox", name: "Firefox", mac_app: "Firefox", windows_exe: r"Mozilla Firefox\firefox.exe", linux: &["firefox"] },
    Browser {
        id: "edge",
        name: "Edge",
        mac_app: "Microsoft Edge",
        windows_exe: r"Microsoft\Edge\Application\msedge.exe",
        linux: &["microsoft-edge", "microsoft-edge-stable"],
    },
    Browser {
        id: "brave",
        name: "Brave",
        mac_app: "Brave Browser",
        windows_exe: r"BraveSoftware\Brave-Browser\Application\brave.exe",
        linux: &["brave-browser", "brave"],
    },
];

/// The browser and link to open, or why not. The page names a browser from
/// the list, never a program, and the link is http(s) only: as one argument
/// that starts with its scheme, it can't be taken for an option.
fn checked(browser: &str, url: &str) -> Result<(&'static Browser, String), String> {
    let found = BROWSERS.iter().find(|b| b.id == browser).ok_or("Unknown browser")?;
    Ok((found, crate::validate_external_url(url)?))
}

#[cfg(target_os = "macos")]
fn launch(browser: &Browser, url: &str) -> bool {
    Command::new("/usr/bin/open").args(["-a", browser.mac_app, url]).output().is_ok_and(|o| o.status.success())
}

#[cfg(windows)]
fn launch(browser: &Browser, url: &str) -> bool {
    if browser.windows_exe.is_empty() {
        return false;
    }
    ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
        .iter()
        .filter_map(std::env::var_os)
        .map(|dir| std::path::PathBuf::from(dir).join(browser.windows_exe))
        .find(|exe| exe.is_file())
        .is_some_and(|exe| Command::new(exe).arg(url).spawn().is_ok())
}

#[cfg(target_os = "linux")]
fn launch(browser: &Browser, url: &str) -> bool {
    browser.linux.iter().any(|bin| match Command::new(bin).arg(url).spawn() {
        Ok(mut child) => {
            // Reaped when it exits, which for a first window is when it closes.
            std::thread::spawn(move || child.wait());
            true
        }
        Err(_) => false,
    })
}

#[tauri::command]
pub async fn open_in_browser(browser: String, url: String) -> Result<(), String> {
    let (browser, url) = checked(&browser, &url)?;
    let opened = tauri::async_runtime::spawn_blocking(move || launch(browser, &url)).await.unwrap_or(false);
    if opened {
        Ok(())
    } else {
        Err(format!("Couldn't open {}. Is it installed?", browser.name))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listed_browsers_and_web_links_are_opened() {
        assert!(checked("chrome", "https://www.youtube.com/watch?v=a").is_ok());
        for browser in ["none", "", "Google Chrome", "/bin/sh", "chrome --headless"] {
            assert!(checked(browser, "https://www.youtube.com").is_err(), "{browser}");
        }
        for url in ["file:///etc/passwd", "javascript:alert(1)", "--incognito", "prism://add?url=x"] {
            assert!(checked("chrome", url).is_err(), "{url}");
        }
    }

    #[test]
    fn every_cookie_browser_can_be_opened() {
        // The list `cookies_browser` (lib.rs) accepts from the setting.
        for id in ["safari", "chrome", "firefox", "edge", "brave"] {
            assert!(BROWSERS.iter().any(|b| b.id == id), "{id}");
        }
    }
}
