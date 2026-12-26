//! What a link is: one video, or a list of them.
//!
//! The Dashboard used to guess from the URL (`/playlist`, `list=`) and then
//! ask yt-dlp one of two different questions. A guess that missed — a
//! channel (`/@name`), a SoundCloud set, a batch that skipped the guess
//! entirely — went to the single-video lookup, which on a list extracts every
//! entry in full and then fails to parse the result (REVIEW 2026-09-26).
//!
//! `inspect_url` asks once, with `-J --flat-playlist`: yt-dlp answers with a
//! single JSON document whose `_type` says which it is. A video comes back
//! with its formats, as before; a list comes back flat (titles and URLs, no
//! per-entry extraction), which is all the list dialog needs.

use serde::Serialize;
use tauri::AppHandle;

use crate::errors::{classify_output, ErrorCode, PrismError};
use crate::{MediaMetadata, PlaylistEntry, PlaylistInfo, YtDlpInfo, YtDlpPlaylistEntry};

/// A list can be long (a channel's whole catalogue, fetched page by page);
/// a single video answers in seconds.
const INSPECT_TIMEOUT_SECS: u64 = 300;

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Inspected {
    Video { metadata: Box<MediaMetadata> },
    Playlist { playlist: PlaylistInfo },
}

/// The URL to download one flat entry from. Recent yt-dlp gives a full URL;
/// otherwise the entry's page, or — for YouTube, which has always accepted it
/// — the watch URL rebuilt from the id. Never a YouTube URL for another
/// site's id: that used to turn every such entry into a broken link.
pub(crate) fn entry_url(entry: &YtDlpPlaylistEntry) -> Option<String> {
    let http = |u: &Option<String>| {
        u.as_deref()
            .map(str::trim)
            .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
            .map(str::to_string)
    };
    if let Some(url) = http(&entry.url).or_else(|| http(&entry.webpage_url)) {
        return Some(url);
    }
    let youtube = entry.ie_key.as_deref().is_some_and(|k| k.eq_ignore_ascii_case("youtube"));
    let id = entry.id.as_deref().or(entry.url.as_deref()).map(str::trim).filter(|id| !id.is_empty())?;
    (youtube && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        .then(|| format!("https://www.youtube.com/watch?v={id}"))
}

/// One flat entry as the list dialog shows it; None when it has no URL.
pub(crate) fn playlist_entry(entry: YtDlpPlaylistEntry) -> Option<PlaylistEntry> {
    let url = entry_url(&entry)?;
    let thumbnail = entry
        .thumbnails
        .and_then(|ts| ts.into_iter().rev().find_map(|t| t.url))
        .unwrap_or_default();
    Some(PlaylistEntry {
        url,
        title: entry.title.unwrap_or_else(|| "Unknown".into()),
        duration: entry.duration.unwrap_or(0.0),
        thumbnail,
        live_status: entry.live_status.filter(|s| !s.is_empty()),
    })
}

/// Read yt-dlp's `-J --flat-playlist` document.
pub(crate) fn inspected_from_json(doc: serde_json::Value, url: &str, keep_container: bool) -> Result<Inspected, String> {
    let is_list = doc.get("_type").and_then(|t| t.as_str()) == Some("playlist") || doc.get("entries").is_some();
    if !is_list {
        let info: YtDlpInfo = serde_json::from_value(doc).map_err(|e| format!("Failed to parse yt-dlp output: {e}"))?;
        return Ok(Inspected::Video { metadata: Box::new(crate::metadata_from_info(info, url, keep_container)) });
    }
    let title = doc.get("title").and_then(|t| t.as_str()).map(str::to_string);
    let raw: Vec<serde_json::Value> = doc
        .get("entries")
        .and_then(|e| e.as_array())
        .cloned()
        .unwrap_or_default();

    // A channel's front page lists its tabs (Videos, Live, Shorts), each a
    // nested list with its own entries. The Videos tab is what someone
    // pasting a channel means; failing that, the first tab with anything in it.
    let nested: Vec<&serde_json::Value> = raw
        .iter()
        .filter(|e| e.get("_type").and_then(|t| t.as_str()) == Some("playlist") && e.get("entries").is_some())
        .collect();
    let entries: Vec<serde_json::Value> = if !nested.is_empty() && nested.len() == raw.len() {
        let has_entries = |e: &&serde_json::Value| e["entries"].as_array().is_some_and(|a| !a.is_empty());
        let tab = nested
            .iter()
            .copied()
            .find(|e| has_entries(e) && e["title"].as_str().is_some_and(|t| t.ends_with(" - Videos")))
            .or_else(|| nested.iter().copied().find(has_entries));
        tab.and_then(|t| t["entries"].as_array().cloned()).unwrap_or_default()
    } else {
        raw
    };

    let entries: Vec<PlaylistEntry> = entries
        .into_iter()
        .filter_map(|e| serde_json::from_value::<YtDlpPlaylistEntry>(e).ok())
        .filter_map(playlist_entry)
        .collect();
    let title = title.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| format!("Playlist ({} videos)", entries.len()));
    Ok(Inspected::Playlist { playlist: PlaylistInfo { title, entries, feed_url: None, picture: None } })
}

/// The same document as a subscription reads it: everything in the list. For a
/// channel that is all its tabs, since any of them can have something new.
pub(crate) fn whole_list(doc: &serde_json::Value) -> PlaylistInfo {
    let mut entries = Vec::new();
    let mut feed_url = None;
    collect_entries(doc, &mut entries, &mut feed_url);
    if doc.get("entries").is_none() {
        // Not a list: one video, which is all there is to follow.
        entries.extend(serde_json::from_value::<YtDlpPlaylistEntry>(doc.clone()).ok().and_then(playlist_entry));
    }
    let text = |key: &str| doc.get(key).and_then(|v| v.as_str()).map(str::trim).filter(|t| !t.is_empty());
    let title = match (text("title"), text("channel")) {
        // The Videos tab by itself is still that channel.
        (Some(title), Some(channel)) if title.strip_suffix(" - Videos") == Some(channel) => channel.to_string(),
        (Some(title), _) => title.to_string(),
        (None, _) => format!("Playlist ({} videos)", entries.len()),
    };
    PlaylistInfo { title, entries, feed_url, picture: list_picture(doc) }
}

/// Entries keep their own site's URLs (`entry_url`). A list of YouTube videos
/// has an RSS feed, named by the id of the list they are in.
fn collect_entries(list: &serde_json::Value, entries: &mut Vec<PlaylistEntry>, feed_url: &mut Option<String>) {
    for value in list.get("entries").and_then(|e| e.as_array()).into_iter().flatten() {
        if value.get("entries").is_some() {
            collect_entries(value, entries, feed_url);
            continue;
        }
        if feed_url.is_none() && value.get("ie_key").and_then(|k| k.as_str()) == Some("Youtube") {
            *feed_url = list.get("id").and_then(|id| id.as_str()).and_then(crate::youtube_feed_url);
        }
        entries.extend(serde_json::from_value::<YtDlpPlaylistEntry>(value.clone()).ok().and_then(playlist_entry));
    }
}

/// The picture that stands for a list: a channel's own, or a cover. Not the
/// banner across a channel's page, which is a strip of nothing once it's cut
/// to a square. yt-dlp lists the largest last.
fn list_picture(doc: &serde_json::Value) -> Option<String> {
    let pictures = doc.get("thumbnails")?.as_array()?;
    let shape = |p: &serde_json::Value| Some(p.get("width")?.as_f64()? / p.get("height")?.as_f64()?);
    let is_banner = |p: &serde_json::Value| p.get("id").and_then(|id| id.as_str()).is_some_and(|id| id.contains("banner"));
    let url = pictures
        .iter()
        .rev()
        .find(|p| shape(p) == Some(1.0))
        .or_else(|| pictures.iter().rev().find(|p| shape(p).map_or(!is_banner(p), |s| s <= 2.0)))?
        .get("url")?
        .as_str()?;
    // YouTube makes any size asked for, and the largest is 900 px across.
    crate::rss::web_url(url).map(|u| u.replace("=s900-", "=s240-"))
}

/// How long a lookup's JSON stands in for a fresh extraction. The media URLs
/// inside it expire (YouTube's after about six hours); well inside that, and
/// a download that fails on it is retried from the page anyway.
const INFO_FRESH_FOR: std::time::Duration = std::time::Duration::from_secs(30 * 60);
/// Older than this, a cached lookup is swept away.
const INFO_KEEP_FOR: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

/// Where the lookup of `url` is kept: a folder the page can't write to (its
/// file access is top-level JSON only), named by a hash of the URL.
fn info_path(app: &AppHandle, url: &str) -> Option<std::path::PathBuf> {
    use sha2::{Digest, Sha256};
    use tauri::Manager;
    let digest = Sha256::digest(url.trim().as_bytes());
    let name: String = digest.iter().take(16).map(|b| format!("{b:02x}")).collect();
    Some(app.path().app_data_dir().ok()?.join("infojson").join(format!("{name}.json")))
}

/// Keep a video's lookup so its download can start from it (`--load-info-json`)
/// instead of extracting the page a second time — which on YouTube means
/// another yt-dlp start-up and another round of its JavaScript challenges.
fn remember_info(app: &AppHandle, urls: &[&str], json: &[u8]) {
    let Some(dir) = info_path(app, "").and_then(|p| p.parent().map(|d| d.to_path_buf())) else { return };
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    prune_older_than(&dir, INFO_KEEP_FOR);
    for url in urls {
        if let Some(path) = info_path(app, url) {
            let tmp = path.with_extension("tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }
}

fn prune_older_than(dir: &std::path::Path, age: std::time::Duration) {
    let now = std::time::SystemTime::now();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| now.duration_since(t).ok())
            .is_some_and(|a| a > age);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// A fresh lookup of `url`, if one was kept.
pub(crate) fn fresh_info(app: &AppHandle, url: &str) -> Option<std::path::PathBuf> {
    let path = info_path(app, url)?;
    let age = std::fs::metadata(&path).ok()?.modified().ok()?.elapsed().ok()?;
    (age < INFO_FRESH_FOR).then_some(path)
}

/// Forget a kept lookup (the download it fed failed).
pub(crate) fn forget_info(app: &AppHandle, url: &str) {
    if let Some(path) = info_path(app, url) {
        let _ = std::fs::remove_file(path);
    }
}

#[tauri::command]
pub async fn inspect_url(app: AppHandle, url: String, referer: Option<String>) -> Result<Inspected, PrismError> {
    let mut args: Vec<String> = vec!["-J".into(), "--flat-playlist".into(), "--no-warnings".into()];
    args.extend(crate::lookup_network_args(&app));
    // Embedded players (Vimeo's, among others) only answer the page they're on.
    if let Some(referer) = referer.as_deref().and_then(crate::http_engine::valid_referer) {
        args.push("--referer".into());
        args.push(referer);
    }
    // Options terminator + URL last (arg-injection defense; see parse_url).
    args.push("--".into());
    args.push(url.clone());

    let cmd = crate::engine::ytdlp_command(&app).map_err(|e| PrismError::new(ErrorCode::EngineMissing, e))?;
    let (code, stdout, stderr) = crate::run_ytdlp_capture(cmd.args(&args), INSPECT_TIMEOUT_SECS).await?;
    if code != Some(0) {
        let stderr = String::from_utf8_lossy(&stderr);
        log::warn!("link lookup failed: {}", crate::errors::redact(stderr.trim().lines().last().unwrap_or("no output")));
        return Err(classify_output(&stderr));
    }
    let doc: serde_json::Value = serde_json::from_slice(&stdout)
        .map_err(|e| PrismError::new(ErrorCode::Unknown, format!("Failed to parse yt-dlp output: {e}")))?;
    let inspected = inspected_from_json(doc, &url, crate::keep_original_container(&app))
        .map_err(|e| PrismError::new(ErrorCode::Unknown, e))?;
    if let Inspected::Video { metadata } = &inspected {
        let page = metadata.source.url.clone();
        let app = app.clone();
        let original = url.clone();
        // Also under the page URL the site reports, so a download started
        // from that URL reuses it — but only when it is on the same site. A
        // page could name any URL there, and a later download of that URL
        // would run with this site's formats and links (REVIEW 2026-09-28).
        let same_site = same_host(&original, &page);
        tauri::async_runtime::spawn_blocking(move || {
            let keys: Vec<&str> = if same_site { vec![&original, &page] } else { vec![&original] };
            remember_info(&app, &keys, &stdout)
        });
    }
    Ok(inspected)
}

/// Whether two URLs name the same host (ignoring a leading `www.`).
fn same_host(a: &str, b: &str) -> bool {
    let host = |u: &str| url::Url::parse(u).ok().and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_ascii_lowercase()));
    matches!((host(a), host(b)), (Some(x), Some(y)) if x == y)
}

#[cfg(test)]
mod tests {

    #[test]
    fn a_lookup_is_filed_under_another_url_only_on_the_same_site() {
        assert!(same_host("https://youtu.be/x", "https://youtu.be/x?t=1"));
        assert!(same_host("https://www.vimeo.com/1", "https://vimeo.com/1"));
        assert!(!same_host("https://evil.example/v", "https://www.youtube.com/watch?v=abc"));
    }

    use super::*;
    use serde_json::json;

    fn entry(v: serde_json::Value) -> YtDlpPlaylistEntry {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn entry_urls_keep_their_own_site() {
        assert_eq!(
            entry_url(&entry(json!({"url": "https://vimeo.com/123", "ie_key": "Vimeo"}))).as_deref(),
            Some("https://vimeo.com/123")
        );
        assert_eq!(
            entry_url(&entry(json!({"url": "dQw4w9WgXcQ", "ie_key": "Youtube", "id": "dQw4w9WgXcQ"}))).as_deref(),
            Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
        );
        // Another site's bare id is not a YouTube video.
        assert_eq!(entry_url(&entry(json!({"url": "12345", "ie_key": "Dailymotion"}))), None);
        assert_eq!(
            entry_url(&entry(json!({"url": "12345", "ie_key": "Dailymotion", "webpage_url": "https://www.dailymotion.com/video/12345"}))).as_deref(),
            Some("https://www.dailymotion.com/video/12345")
        );
    }

    #[test]
    fn a_video_document_is_a_video() {
        let doc = json!({"title": "Clip", "id": "abc", "extractor_key": "Vimeo", "formats": [], "webpage_url": "https://vimeo.com/1"});
        match inspected_from_json(doc, "https://vimeo.com/1", false).unwrap() {
            Inspected::Video { metadata } => assert_eq!(metadata.title, "Clip"),
            other => panic!("expected a video, got {other:?}"),
        }
    }

    #[test]
    fn a_list_keeps_its_real_title() {
        let doc = json!({"_type": "playlist", "title": "Road trip songs", "entries": [
            {"_type": "url", "ie_key": "Youtube", "url": "https://www.youtube.com/watch?v=a1", "title": "One", "duration": 60},
            {"_type": "url", "ie_key": "Youtube", "url": "https://www.youtube.com/watch?v=b2", "title": "Two"}
        ]});
        match inspected_from_json(doc, "u", false).unwrap() {
            Inspected::Playlist { playlist } => {
                assert_eq!(playlist.title, "Road trip songs");
                assert_eq!(playlist.entries.len(), 2);
                assert_eq!(playlist.entries[0].duration, 60.0);
            }
            other => panic!("expected a playlist, got {other:?}"),
        }
    }

    // As yt-dlp 2026.08.19 answers for youtube.com/@YouTube.
    #[test]
    fn a_channel_front_page_means_its_videos_tab() {
        let doc = json!({"_type": "playlist", "title": "YouTube", "entries": [
            {"_type": "playlist", "title": "YouTube - Live", "entries": [
                {"_type": "url", "ie_key": "Youtube", "url": "https://www.youtube.com/watch?v=live1", "title": "Live"}
            ]},
            {"_type": "playlist", "title": "YouTube - Videos", "entries": [
                {"_type": "url", "ie_key": "Youtube", "url": "https://www.youtube.com/watch?v=v1", "title": "V1"},
                {"_type": "url", "ie_key": "Youtube", "url": "https://www.youtube.com/watch?v=v2", "title": "V2"}
            ]}
        ]});
        match inspected_from_json(doc, "u", false).unwrap() {
            Inspected::Playlist { playlist } => {
                assert_eq!(playlist.title, "YouTube");
                assert_eq!(playlist.entries.iter().map(|e| e.title.as_str()).collect::<Vec<_>>(), ["V1", "V2"]);
            }
            other => panic!("expected a playlist, got {other:?}"),
        }
    }

    // As yt-dlp 2026.08.19 answers for a channel's front page.
    fn channel() -> serde_json::Value {
        json!({"_type": "playlist", "extractor_key": "YoutubeTab", "id": "@talks", "title": "Talks", "channel": "Talks",
            "thumbnails": [
                {"id": "0", "url": "https://yt3.example/wide=w2560-no-rj", "width": 2560, "height": 424},
                {"id": "banner_uncropped", "url": "https://yt3.example/wide=s0"},
                {"id": "7", "url": "https://yt3.example/face=s900-c-k-no-rj", "width": 900, "height": 900},
                {"id": "avatar_uncropped", "url": "https://yt3.example/face=s0"}
            ],
            "entries": [
                {"_type": "playlist", "id": "UCBR8-60-B28hp2BmDPdntcQ", "title": "Talks - Videos", "entries": [
                    {"_type": "url", "ie_key": "Youtube", "url": "https://www.youtube.com/watch?v=a1", "title": "One", "live_status": "is_upcoming"}
                ]},
                {"_type": "playlist", "id": "UCBR8-60-B28hp2BmDPdntcQ", "title": "Talks - Shorts", "entries": [
                    {"_type": "url", "ie_key": "Youtube", "url": "https://www.youtube.com/shorts/b2", "title": "Two"}
                ]}
            ]})
    }

    #[test]
    fn a_subscription_takes_all_of_a_channels_tabs() {
        let list = whole_list(&channel());
        assert_eq!(list.title, "Talks");
        assert_eq!(list.entries.iter().map(|e| e.title.as_str()).collect::<Vec<_>>(), ["One", "Two"]);
        assert_eq!(list.entries[0].live_status.as_deref(), Some("is_upcoming"));
        assert_eq!(list.feed_url.as_deref(), Some("https://www.youtube.com/feeds/videos.xml?channel_id=UCBR8-60-B28hp2BmDPdntcQ"));
        assert_eq!(
            crate::youtube_feed_url("PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf").as_deref(),
            Some("https://www.youtube.com/feeds/videos.xml?playlist_id=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf")
        );
        assert_eq!(crate::youtube_feed_url("x&y=1"), None);
    }

    #[test]
    fn a_channel_is_shown_by_its_own_picture_not_its_banner() {
        let mut doc = channel();
        assert_eq!(whole_list(&doc).picture.as_deref(), Some("https://yt3.example/face=s240-c-k-no-rj"));
        // A playlist only has its first video's.
        doc["thumbnails"] = json!([{"url": "https://i.example/s.jpg", "width": 168, "height": 94}, {"url": "https://i.example/m.jpg", "width": 336, "height": 188}]);
        assert_eq!(whole_list(&doc).picture.as_deref(), Some("https://i.example/m.jpg"));
        for none in [json!([]), json!(null), json!([channel()["thumbnails"][0], channel()["thumbnails"][1]]), json!([{"url": "file:///etc/hosts"}])] {
            doc["thumbnails"] = none;
            assert_eq!(whole_list(&doc).picture, None, "{}", doc["thumbnails"]);
        }
    }

    #[test]
    fn the_videos_tab_is_still_named_after_its_channel() {
        let tab = |title: &str| whole_list(&json!({"title": title, "channel": "Talks", "entries": []})).title;
        assert_eq!(tab("Talks - Videos"), "Talks");
        assert_eq!(tab("Talks - Shorts"), "Talks - Shorts");
        assert_eq!(tab("Road trip"), "Road trip");
        assert_eq!(tab(" "), "Playlist (0 videos)");
    }

    #[test]
    fn a_mixed_list_keeps_its_entries_own_sites() {
        let list = whole_list(&json!({"title": "Talks 2026", "entries": [
            {"_type": "url", "ie_key": "Vimeo", "url": "https://vimeo.com/22", "title": "Two"},
            {"_type": "url", "ie_key": "Dailymotion", "url": "x9", "title": "No URL"},
            null
        ]}));
        assert_eq!(list.feed_url, None, "no YouTube video in it");
        assert_eq!(list.entries.iter().map(|e| e.url.as_str()).collect::<Vec<_>>(), ["https://vimeo.com/22"]);
    }

    #[test]
    fn one_video_is_a_list_of_one() {
        let list = whole_list(&json!({"id": "1", "title": "Clip", "webpage_url": "https://vimeo.com/1", "formats": []}));
        assert_eq!((list.title.as_str(), list.entries.len()), ("Clip", 1));
        assert_eq!(list.entries[0].url, "https://vimeo.com/1");
        assert!(whole_list(&json!(null)).entries.is_empty());
    }
}
