//! How many files and connections Prism may have open at once.
//!
//! macOS starts an app with 256, and a few busy torrents use them all: every
//! peer is one. What fails then isn't only the next connection. macOS audio
//! set up for the first time while none are left stays broken until the app
//! restarts (`kAudioFormatUnsupportedDataFormatError`), and the player, which
//! follows the audio clock, sat on its first frame (reported 2026-12-25).

/// Plenty for the torrents Prism runs, and the most macOS takes from an app
/// whose hard limit is "unlimited" (`OPEN_MAX`).
#[cfg(unix)]
const WANTED: libc::rlim_t = 10_240;

/// The soft limit to ask for: up to what's allowed, never lower than now.
#[cfg(unix)]
fn target(soft: libc::rlim_t, hard: libc::rlim_t) -> Option<libc::rlim_t> {
    let wanted = WANTED.min(hard);
    (wanted > soft).then_some(wanted)
}

/// Raise the limit for this process. Call it before anything opens files. A
/// refusal leaves things as they were.
#[cfg(unix)]
pub fn raise() {
    let mut limit = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
    // SAFETY: both calls only read or write the struct they are handed.
    unsafe {
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) != 0 {
            return;
        }
        if let Some(soft) = target(limit.rlim_cur, limit.rlim_max) {
            limit.rlim_cur = soft;
            libc::setrlimit(libc::RLIMIT_NOFILE, &limit);
        }
    }
}

/// Windows has no such limit on handles or sockets.
#[cfg(not(unix))]
pub fn raise() {}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn asks_for_more_but_never_past_the_hard_limit_or_below_now() {
        assert_eq!(target(256, libc::RLIM_INFINITY), Some(WANTED));
        assert_eq!(target(1024, 4096), Some(4096));
        assert_eq!(target(WANTED, libc::RLIM_INFINITY), None);
        assert_eq!(target(1_048_576, 1_048_576), None);
    }

    #[test]
    fn raises_this_process() {
        raise();
        let mut now = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        // SAFETY: writes the struct it is handed.
        assert_eq!(unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut now) }, 0);
        assert!(now.rlim_cur >= WANTED.min(now.rlim_max));
    }
}
