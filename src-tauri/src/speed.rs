//! How fast downloads have been going: a week of 15-minute buckets, for the
//! speed chart in the Library's Activity strip.
//!
//! The queue reports its total speed about once a second. Each bucket keeps
//! the bytes that moved, for how long anything was moving, and the fastest
//! moment, so an average means "while downloading" and an idle night doesn't
//! drag it down. Nothing here says what was downloaded.

use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::AppHandle;

use crate::queue_rules::{self as rules, Item};

/// One bucket. Divides every time zone's offset, so local hours line up.
const BUCKET_SECS: i64 = 15 * 60;
/// Kept this long: the longest period the chart offers, plus the part-bucket
/// its first bar may start in.
const KEEP_SECS: i64 = 7 * 24 * 3600 + 2 * 3600;
const SAMPLE_EVERY: Duration = Duration::from_secs(1);
/// A longer gap means the computer slept or the loop was held up; the speed
/// seen now says nothing about the time in between.
const LONGEST_GAP: Duration = Duration::from_secs(5);
/// Written at most this often; quitting writes the rest.
const SAVE_EVERY: Duration = Duration::from_secs(60);

#[derive(Debug, Default, Clone, Copy, PartialEq)]
struct Bucket {
    bytes: f64,
    secs: f64,
    peak: f64,
}

/// A bucket as the page gets it. `at` is its start, in Unix seconds.
#[derive(Debug, Serialize, PartialEq)]
pub struct SpeedSample {
    at: i64,
    bytes: f64,
    secs: f64,
    peak: f64,
}

struct Recorder {
    last_sample: Option<Instant>,
    last_save: Option<Instant>,
    /// Not written yet.
    pending: BTreeMap<i64, Bucket>,
}

static RECORDER: Mutex<Recorder> = Mutex::new(Recorder { last_sample: None, last_save: None, pending: BTreeMap::new() });

impl Recorder {
    /// Count `speed` (bytes a second) as having held since the last sample.
    fn sample(&mut self, speed: f64, at: Instant, unix: i64) {
        let gap = self.last_sample.replace(at).map(|t| at.saturating_duration_since(t));
        let Some(gap) = gap.filter(|g| *g <= LONGEST_GAP) else { return };
        if speed <= 0.0 {
            return;
        }
        let bucket = self.pending.entry(unix - unix.rem_euclid(BUCKET_SECS)).or_default();
        bucket.bytes += speed * gap.as_secs_f64();
        bucket.secs += gap.as_secs_f64();
        bucket.peak = bucket.peak.max(speed);
    }

    /// Put back what couldn't be written.
    fn restore(&mut self, buckets: BTreeMap<i64, Bucket>) {
        for (at, b) in buckets {
            let into = self.pending.entry(at).or_default();
            into.bytes += b.bytes;
            into.secs += b.secs;
            into.peak = into.peak.max(b.peak);
        }
    }
}

fn recorder() -> std::sync::MutexGuard<'static, Recorder> {
    RECORDER.lock().unwrap_or_else(|p| p.into_inner())
}

/// Everything arriving over the connection right now. Conversions don't use
/// it, and a file being processed keeps its last speed on the row.
pub fn total(items: &[Item]) -> f64 {
    items
        .iter()
        .filter(|i| rules::status(i) == "downloading" && rules::kind(i) != "convert")
        .filter(|i| i.get("stage").is_none_or(serde_json::Value::is_null))
        .map(|i| rules::num(i, "speed").max(0.0))
        .sum()
}

pub fn sample_due() -> bool {
    recorder().last_sample.is_none_or(|t| t.elapsed() >= SAMPLE_EVERY)
}

/// Note the queue's speed. True when it is time to `save`.
pub fn sample(speed: f64) -> bool {
    let mut r = recorder();
    r.sample(speed, Instant::now(), chrono::Utc::now().timestamp());
    !r.pending.is_empty() && r.last_save.is_none_or(|t| t.elapsed() >= SAVE_EVERY)
}

fn write(conn: &mut Connection, buckets: &BTreeMap<i64, Bucket>, now: i64) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    {
        let mut put = tx.prepare(
            "INSERT INTO speed (at, bytes, secs, peak) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (at) DO UPDATE SET bytes = bytes + excluded.bytes, secs = secs + excluded.secs, peak = max(peak, excluded.peak)",
        )?;
        for (at, b) in buckets {
            put.execute(params![at, b.bytes, b.secs, b.peak])?;
        }
    }
    tx.execute("DELETE FROM speed WHERE at < ?1", params![now - KEEP_SECS])?;
    tx.commit()
}

fn read(conn: &Connection, now: i64) -> rusqlite::Result<Vec<SpeedSample>> {
    // A clock that was once wrong may have left samples in the future.
    conn.prepare("SELECT at, bytes, secs, peak FROM speed WHERE at >= ?1 AND at <= ?2 ORDER BY at")?
        .query_map(params![now - KEEP_SECS, now], |r| {
            Ok(SpeedSample { at: r.get(0)?, bytes: r.get(1)?, secs: r.get(2)?, peak: r.get(3)? })
        })?
        .collect()
}

/// Write what is waiting. Blocking. The buckets are taken inside the
/// database's turn, so a clear can't be undone by a save already under way.
pub fn save(app: &AppHandle) {
    let saved = crate::store::with_db(app, |conn| save_pending(conn).map_err(|e| e.to_string()));
    if let Err(e) = saved {
        log::warn!("speed: couldn't save the speed history ({e})");
    }
}

fn save_pending(conn: &mut Connection) -> rusqlite::Result<()> {
    let buckets = {
        let mut r = recorder();
        r.last_save = Some(Instant::now());
        std::mem::take(&mut r.pending)
    };
    if buckets.is_empty() {
        return Ok(());
    }
    write(conn, &buckets, chrono::Utc::now().timestamp()).inspect_err(|_| recorder().restore(buckets))
}

/// The last week, oldest first, up to the last second.
#[tauri::command]
pub async fn speed_history(app: AppHandle) -> Result<Vec<SpeedSample>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::store::with_db(&app, |conn| {
            if let Err(e) = save_pending(conn) {
                log::warn!("speed: couldn't save the speed history ({e})");
            }
            read(conn, chrono::Utc::now().timestamp()).map_err(|e| format!("Database: {e}"))
        })
    })
    .await
    .map_err(|e| format!("Database: {e}"))?
}

/// Forget it all, with the other statistics.
#[tauri::command]
pub async fn speed_history_clear(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::store::with_db(&app, |conn| {
            conn.execute("DELETE FROM speed", []).map_err(|e| format!("Database: {e}"))?;
            recorder().pending.clear();
            Ok(())
        })
    })
    .await
    .map_err(|e| format!("Database: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn new() -> Recorder {
        Recorder { last_sample: None, last_save: None, pending: BTreeMap::new() }
    }

    fn item(status: &str, kind: &str, speed: u64) -> Item {
        json!({"id": "a", "status": status, "kind": kind, "speed": speed}).as_object().unwrap().clone()
    }

    #[test]
    fn only_what_is_arriving_counts() {
        let mut processing = item("downloading", "http", 50);
        processing.insert("stage".into(), json!("processing"));
        let items = [
            item("downloading", "http", 100),
            item("downloading", "torrent", 20),
            item("downloading", "convert", 7),
            item("paused", "http", 9),
            processing,
        ];
        assert_eq!(total(&items), 120.0);
    }

    #[test]
    fn samples_add_up_per_bucket_and_skip_idle_time_and_sleep() {
        let (mut r, t) = (new(), Instant::now());
        let at = |s: u64| t + Duration::from_secs(s);
        r.sample(100.0, at(0), 1000); // nothing to measure from yet
        r.sample(100.0, at(1), 1001);
        r.sample(300.0, at(2), 1002);
        r.sample(0.0, at(3), 1003); // idle
        r.sample(500.0, at(3603), 4603); // slept for an hour
        assert_eq!(r.pending, BTreeMap::from([(900, Bucket { bytes: 400.0, secs: 2.0, peak: 300.0 })]));
        r.sample(500.0, at(3604), 4604);
        assert_eq!(r.pending[&4500], Bucket { bytes: 500.0, secs: 1.0, peak: 500.0 });
    }

    #[test]
    fn saves_add_to_a_bucket_and_old_ones_go() {
        let dir = std::env::temp_dir().join(format!("prism-speed-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = crate::store::open_at(&dir.join("prism.db")).unwrap();
        let now = 2_000_000_000;
        let one = |at: i64, bytes: f64, peak: f64| BTreeMap::from([(at, Bucket { bytes, secs: 1.0, peak })]);
        write(&mut conn, &one(now - 900, 10.0, 10.0), now).unwrap();
        write(&mut conn, &one(now - 900, 5.0, 5.0), now).unwrap();
        write(&mut conn, &one(now + 9000, 1.0, 1.0), now).unwrap();
        assert_eq!(read(&conn, now).unwrap(), vec![SpeedSample { at: now - 900, bytes: 15.0, secs: 2.0, peak: 10.0 }]);
        let later = now + KEEP_SECS;
        write(&mut conn, &one(later, 1.0, 1.0), later).unwrap();
        let left: i64 = conn.query_row("SELECT count(*) FROM speed", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 2, "the week-old bucket is gone");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_save_keeps_its_buckets() {
        let mut r = new();
        r.pending.insert(900, Bucket { bytes: 1.0, secs: 1.0, peak: 1.0 });
        r.restore(BTreeMap::from([(900, Bucket { bytes: 2.0, secs: 1.0, peak: 2.0 })]));
        assert_eq!(r.pending[&900], Bucket { bytes: 3.0, secs: 2.0, peak: 2.0 });
    }
}
