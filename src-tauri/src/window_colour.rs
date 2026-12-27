//! What a window shows until its page is drawn, and at its edges while it's
//! resized: the page's own colour. Left alone that's white, and Prism started
//! with half a second of it.

use tauri::{window::Color, Manager, Theme, WebviewWindow};

/// `--background` in src/index.css. The main window is made in the dark one
/// (tauri.conf.json), as that's what Prism starts in.
const DARK: Color = Color(19, 20, 22, 255);
const LIGHT: Color = Color(249, 250, 250, 255);

/// Give a new window the colour of the theme that's set. When the theme
/// changes, the page does it (src/hooks/use-theme-sync.ts).
pub(crate) fn match_theme(window: &WebviewWindow) {
    let theme = crate::read_setting(window.app_handle(), "theme");
    let light = match theme.as_ref().and_then(|t| t.as_str()) {
        Some("light") => true,
        Some("system") => matches!(window.theme(), Ok(Theme::Light)),
        _ => false,
    };
    let _ = window.set_background_color(Some(if light { LIGHT } else { DARK }));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// "225 6% 8%", as index.css has it.
    fn from_hsl(value: &str) -> Color {
        let n: Vec<f64> = value.split(' ').map(|n| n.trim_end_matches('%').parse().unwrap()).collect();
        let (hue, saturation, lightness) = (n[0] / 30.0, n[1] / 100.0, n[2] / 100.0);
        let channel = |offset: f64| {
            let k = (offset + hue) % 12.0;
            let a = saturation * f64::min(lightness, 1.0 - lightness);
            ((lightness - a * f64::min(k - 3.0, 9.0 - k).clamp(-1.0, 1.0)) * 255.0).round() as u8
        };
        Color(channel(0.0), channel(8.0), channel(4.0), 255)
    }

    #[test]
    fn a_window_starts_in_the_colour_of_its_page() {
        let css = include_str!("../../src/index.css");
        let pages: Vec<Color> =
            css.lines().filter_map(|l| l.trim().strip_prefix("--background: ")).map(|v| from_hsl(v.trim_end_matches(';'))).collect();
        assert_eq!(pages, [DARK, LIGHT], "dark first, then .light");

        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let made = conf["app"]["windows"][0]["backgroundColor"].as_str().unwrap();
        assert_eq!(made, format!("#{:02x}{:02x}{:02x}", DARK.0, DARK.1, DARK.2));
    }
}
