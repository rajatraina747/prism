//! BitTorrent engine. Wraps librqbit behind a `TorrentManager` that mirrors
//! `download_manager::DownloadManager`: it emits the same `download-progress-{id}` /
//! `download-complete-{id}` events so torrents flow through the existing queue, plus
//! torrent-only swarm stats and a `seeding` flag.
//!
//! Trust boundary: file names inside a torrent come from untrusted metadata. Writes
//! are confined to `output_folder` and librqbit is responsible for rejecting
//! path-traversal (`../`) entries — we never join those names ourselves except for
//! the top-level torrent name (also librqbit-provided) when resolving an open path.
//!
//! What librqbit 9 does and doesn't give us shapes this module: pause/unpause
//! keeps piece state and re-announces (our "update tracker"); per-peer counters
//! exist but per-peer speeds are differenced here; the have-pieces bitfield is
//! only reachable through `librqbit::api::Api`; there is no per-tracker status,
//! no live tracker add, no sequential mode, no per-torrent limits after add.

use std::collections::{HashMap, HashSet};
use std::num::NonZeroU32;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

use librqbit::api::{Api, TorrentIdOrHash};
use librqbit::dht::DhtPersistenceConfig;
use librqbit::limits::LimitsConfig;
use librqbit::{
    torrent_from_bytes, AddTorrent, AddTorrentOptions, AddTorrentResponse, ConnectionOptions, DhtSessionConfig,
    ListenerMode, ListenerOptions, Magnet, ManagedTorrent, Session, SessionOptions,
    SessionPersistenceConfig, TorrentStats, TorrentStatsState,
};

use crate::download_manager::DownloadComplete;

/// Default listen port; overridable via the `torrentListenPort` setting.
pub const DEFAULT_LISTEN_PORT: u16 = 4240;

/// What the engine is allowed to receive as a torrent source. Built by
/// `lib::resolve_torrent_source`, which is the only place raw webview input is
/// turned into one of these — a bare string is never handed to librqbit.
#[derive(Clone)]
pub enum TorrentSource {
    /// A `magnet:` link or an http(s) URL of a `.torrent` file.
    Url(String),
    /// `.torrent` bytes already validated by the caller (OS file association,
    /// or the on-disk metadata cache for a magnet we resolved before). `key`
    /// identifies it (the original magnet/path); `trackers` carries a magnet's
    /// `tr=` announce URLs, which the cached bytes alone don't preserve.
    Bytes {
        key: String,
        bytes: Vec<u8>,
        trackers: Vec<String>,
    },
}

impl TorrentSource {
    fn key(&self) -> &str {
        match self {
            TorrentSource::Url(u) => u,
            TorrentSource::Bytes { key, .. } => key,
        }
    }

    fn trackers(&self) -> Vec<String> {
        match self {
            TorrentSource::Url(_) => Vec::new(),
            TorrentSource::Bytes { trackers, .. } => trackers.clone(),
        }
    }

    fn into_add(self) -> AddTorrent<'static> {
        match self {
            TorrentSource::Url(u) => AddTorrent::Url(std::borrow::Cow::Owned(u)),
            TorrentSource::Bytes { bytes, .. } => AddTorrent::from_bytes(bytes),
        }
    }
}

/// Session-wide engine settings, read from settings.json at engine start
/// (see `lib::torrent_session_config`). The session is created once per app
/// run, so most of these apply on the next launch.
#[derive(Clone, Default)]
pub struct SessionConfig {
    /// socks5(h):// proxy for peers, http trackers and a .torrent fetched by
    /// its address. librqbit reaches UDP trackers and the blocklist directly,
    /// which Settings and the privacy policy say.
    pub socks_proxy: Option<String>,
    pub blocklist_url: Option<String>,
    /// Open a router port via UPnP for inbound peers.
    pub upnp: bool,
    /// Join the DHT (off = tracker-only).
    pub dht: bool,
    /// Also accept/make uTP connections (librqbit default is TCP only).
    pub utp: bool,
    /// Local Service Discovery (find peers on the LAN).
    pub lsd: bool,
    pub listen_port: u16,
    /// Max connected peers per torrent (None = engine default).
    pub peer_limit: Option<usize>,
    /// Extra announce URLs applied to every torrent.
    pub trackers: Vec<String>,
    /// Where librqbit persists session state + have-pieces bitfields so a
    /// restart resumes without a full re-hash. None = no persistence.
    pub persistence_dir: Option<PathBuf>,
    /// Where resolved `.torrent` metadata is cached (`<infohash>.torrent`) so a
    /// retry of a magnet knows its size and files without any peers.
    pub torrent_cache_dir: Option<PathBuf>,
    /// Which single-file torrent wrote which file into a shared destination
    /// (see `single_file_dir`). None = no record, so no file is ever treated
    /// as a torrent's own.
    pub claims_file: Option<PathBuf>,
    /// Fail a torrent that has been peerless this long (None = never — the
    /// uTorrent/Vuze behaviour; it just keeps announcing).
    pub give_up_after: Option<Duration>,
    /// Stop seeding after this long regardless of ratio (None = no limit).
    pub seed_time_limit: Option<Duration>,
}

const BYTES_PER_MIB: f64 = 1024.0 * 1024.0;

/// While a torrent has had no connected peers for this many consecutive
/// seconds, nudge trackers + DHT + LSD again (pause/unpause keeps piece
/// state and issues a fresh `started` announce). uTorrent re-announces on
/// roughly this cadence when starved, too.
pub(crate) const REANNOUNCE_EVERY_SECS: u64 = 300;

/// Re-send the (static) file list at most this often — per-file progress refreshes
/// on this cadence while the cheap top-line stats update every second. The
/// pieces bitmap rides along on the same cadence.
const FILE_LIST_EMIT_EVERY_SECS: u64 = 5;

/// How often the pieces torrents have are written down while they run, for the
/// ends Prism isn't told about: a crash, or Windows shutting down.
const SAVE_PIECES_EVERY: Duration = Duration::from_secs(60);

/// Buckets in the downsampled pieces bar sent to the UI.
pub(crate) const PIECE_BUCKETS: usize = 200;

/// librqbit's handle type (not re-exported at the crate root).
type ManagedTorrentHandle = Arc<ManagedTorrent>;

// ── Public payloads ─────────────────────────────────────────────────────

/// What to do once a torrent finishes downloading. Sourced from the user's
/// `seedingPolicy` + `seedRatioTarget` settings (see lib::seeding_policy).
#[derive(Clone, Copy)]
pub enum SeedingPolicy {
    /// Stop uploading the moment the download completes.
    Stop,
    /// Seed until the share ratio (uploaded / downloaded) reaches the target.
    Ratio(f64),
    /// Seed until the user stops the item manually.
    Forever,
}

/// One entry in a multi-file torrent. Field names are single words so they map
/// 1:1 to the frontend model with no camelCase translation.
#[derive(Clone, Serialize)]
pub struct TorrentFile {
    pub name: String,
    pub size: u64,
    pub progress: f64,
}

/// A file listed from a torrent's metadata before downloading — used by the
/// file-selection modal. `index` is what librqbit's `only_files` expects.
#[derive(Clone, Serialize)]
pub struct TorrentFileEntry {
    pub index: usize,
    pub name: String,
    pub size: u64,
}

/// Progress payload. Field names match download_manager::DownloadProgress so the
/// frontend's existing listener reads the shared fields, plus torrent-only extras.
#[derive(Clone, Serialize)]
pub struct TorrentProgress {
    pub id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub progress: f64,
    pub speed: f64,
    pub eta: f64,
    pub upload_speed: f64,
    pub peers: u32,
    /// Swarm-health detail: peers discovered (connected or not) and mid-
    /// handshake. 0 connected / 0 seen = dead swarm; 0 connected / many seen
    /// = connectivity problem. Distinguishing those is the point.
    pub peers_seen: u32,
    pub peers_connecting: u32,
    pub ratio: f64,
    /// Lifetime bytes uploaded for this item (librqbit's own counter resets on
    /// every pause; this one doesn't).
    pub uploaded_bytes: u64,
    /// Seconds spent seeding, over every run of the item.
    pub seeded_secs: u64,
    /// Consecutive seconds with zero connected peers (0 while connected).
    pub peerless_secs: u64,
    /// Consecutive seconds downloading slower than
    /// `queue_rules::SLOW_TORRENT_BPS` (0 while faster, finished, or checking
    /// its files). What "slow" means for a slot: a sustained crawl, not one
    /// quiet moment in librqbit's 5-second speed average.
    pub slow_secs: u64,
    pub seeding: bool,
    /// The torrent's files with per-file progress. Omitted (not just empty) on
    /// ticks where we don't re-send the list, so the frontend keeps the last one.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<TorrentFile>,
    /// Have-pieces bitmap downsampled to `PIECE_BUCKETS` buckets (0–255 =
    /// fraction of that bucket's pieces we have). Same cadence as `files`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pieces: Vec<u8>,
    /// Once the download has finished: where its files are (seeding keeps
    /// them there until it ends), so the Library can list it while it seeds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_folder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
}

/// One connected (or recently seen) peer, for the Peers tab.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerRow {
    pub addr: String,
    pub client: Option<String>,
    /// tcp | utp | socks | unknown
    pub kind: String,
    /// queued | connecting | live | dead | not needed
    pub state: String,
    pub down_bps: f64,
    pub up_bps: f64,
    pub downloaded: u64,
    pub uploaded: u64,
    pub errors: u32,
}

/// Static facts about a torrent, for the General/Trackers tabs.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TorrentDetails {
    pub info_hash: String,
    pub name: Option<String>,
    pub output_folder: String,
    pub total_bytes: u64,
    pub total_pieces: u32,
    pub piece_length: u32,
    pub private: bool,
    pub trackers: Vec<String>,
    pub file_count: usize,
    pub added_at: String,
    pub state: String,
}

/// Session-wide numbers for the transfers footer.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStats {
    pub download_bps: f64,
    pub upload_bps: f64,
    pub peers_live: u32,
    pub peers_connecting: u32,
    pub peers_seen: u32,
    pub dht_nodes: usize,
    pub listen_port: Option<u16>,
    pub upnp: bool,
    pub dht: bool,
    pub utp: bool,
    pub active_torrents: usize,
}

// ── Manager state ───────────────────────────────────────────────────────

struct ActiveTorrent {
    handle: ManagedTorrentHandle,
    output_dir: String,
    /// `output_dir` when it is this torrent's own folder, not the shared
    /// destination: the one folder a Cancel or a move may tidy away.
    own_dir: Option<String>,
    /// Shares the user's own files (own_files.rs): never moved, flagged or
    /// deleted.
    users_files: bool,
    /// Uploaded bytes from earlier runs and live phases of this item: starts
    /// at the queue's saved total, and grows on every pause/reannounce/recheck,
    /// since librqbit's counter restarts.
    uploaded_offset: u64,
    /// Previous per-peer counters, for speed differencing in `peers()`.
    peer_prev: HashMap<String, (u64, u64, Instant)>,
    /// One-shot requests serviced by the poll loop on its next tick.
    reannounce_requested: bool,
    recheck_requested: bool,
    added_at: String,
}

type SessionSlot = Arc<Mutex<Option<(Arc<Session>, Arc<Api>)>>>;

/// Cap on cached parsed-torrent metadata so parsing many torrents without
/// downloading them can't grow memory without bound.
const RESOLVED_CACHE_CAP: usize = 16;

pub struct TorrentManager {
    /// One librqbit session (+ its `Api`, the only way to the pieces
    /// bitfield) for the whole app, created lazily on first torrent.
    session: SessionSlot,
    /// Active torrents by queue id. Removal is the cancel signal for the poll
    /// loop.
    active: Arc<Mutex<HashMap<String, ActiveTorrent>>>,
    /// Session-wide rate limits (download, upload). Applied at session creation
    /// and updated live — user limits merged with Quiet Hours by the frontend.
    limits: Arc<Mutex<LimitsConfig>>,
    /// `.torrent` bytes resolved by `list_files` or a completed add, keyed by
    /// source, so `start_torrent` can add from bytes instead of re-fetching
    /// magnet metadata from peers.
    resolved: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    /// Config the session was (or will be) created with — for the stats event.
    cfg: Arc<Mutex<SessionConfig>>,
}

/// Lazily create and cache the shared librqbit session, and start the
/// session-stats emitter alongside it.
async fn ensure_session(
    app: &AppHandle,
    slot: &SessionSlot,
    active: &Arc<Mutex<HashMap<String, ActiveTorrent>>>,
    default_dir: &str,
    limits: LimitsConfig,
    cfg: SessionConfig,
) -> anyhow::Result<Arc<Session>> {
    if let Some((s, _)) = slot.lock().await.as_ref() {
        return Ok(s.clone());
    }
    // One start at a time (two would fight over the listen port), but the
    // slot itself isn't held while it runs: binding, the blocklist fetch and
    // restoring the saved session can take a while, and pause, resume, rate
    // limits and the stream server all wait on the slot (REVIEW 2026-09-28 P-7).
    static STARTING: Mutex<()> = Mutex::const_new(());
    let _starting = STARTING.lock().await;
    if let Some((s, _)) = slot.lock().await.as_ref() {
        return Ok(s.clone());
    }
    // The saved queue (store.rs), read once at engine start to drop persisted
    // torrents no queue item refers to any more. None (the database couldn't
    // be read) drops nothing. The rest come back paused (`prepare_persisted`).
    //
    // The user's own files (own_files.rs) are dropped whatever the queue says:
    // restored, they would get librqbit's ordinary storage, which writes. Their
    // items add them again, checked, through the read-only one.
    let saved_queue = crate::store::queue_items(app);
    if let Some(dir) = &cfg.persistence_dir {
        let own = crate::own_files::all(app).map_err(anyhow::Error::msg)?;
        let own: HashSet<String> = own.into_iter().map(|(hash, _)| hash).collect();
        let queue = saved_queue.as_deref().map(queue_torrents);
        let wants = |hash: &str, folder: &Path| !own.contains(hash) && queue.as_ref().is_none_or(|q| q.wants(hash, folder));
        let dropped = prepare_persisted(dir, &wants)?;
        if !dropped.is_empty() {
            log::info!(
                "torrent session: dropped {} torrent(s) no queue item wants: {}",
                dropped.len(),
                dropped.join(", ")
            );
        }
    }
    let session = start_session(default_dir, limits, &cfg).await?;
    pause_restored(&session).await;
    let api = Arc::new(Api::new(session.clone(), None));
    *slot.lock().await = Some((session.clone(), api.clone()));
    spawn_session_stats(app.clone(), session.clone(), api, slot.clone(), active.clone(), cfg);
    Ok(session)
}

/// The DHT's settings: Prism's own saved state, and any free port.
///
/// librqbit's default keeps the state, last port included, in one file for
/// every program built on it, and won't start without that very port. With
/// another copy of Prism open, or anything else on that port, no torrent
/// could start at all (test copy, 2026-12-26). The port needn't stay the
/// same: other nodes learn it from each message.
fn dht_config(dir: Option<&Path>) -> DhtSessionConfig {
    DhtSessionConfig {
        port: Some(0),
        persistence: Some(DhtPersistenceConfig {
            config_filename: dir.map(|d| d.join("dht.json")),
            ..Default::default()
        }),
        ..Default::default()
    }
}

/// Create the librqbit session, falling back to other listen addresses when
/// the configured one can't be bound.
async fn start_session(default_dir: &str, limits: LimitsConfig, cfg: &SessionConfig) -> anyhow::Result<Arc<Session>> {
    let build = |listen_addr: std::net::SocketAddr, ipv4_only: bool| {
        let defaults = SessionOptions::default();
        SessionOptions {
            listen: Some(ListenerOptions {
                listen_addr,
                enable_upnp_port_forwarding: cfg.upnp,
                mode: if cfg.utp { ListenerMode::TcpAndUtp } else { ListenerMode::TcpOnly },
                ..Default::default()
            }),
            ipv4_only,
            connect: Some(ConnectionOptions {
                // librqbit only supports socks5; http proxies are ignored for torrents.
                proxy_url: cfg
                    .socks_proxy
                    .clone()
                    .filter(|p| p.to_ascii_lowercase().starts_with("socks5")),
                ..Default::default()
            }),
            dht: cfg.dht.then(|| dht_config(cfg.persistence_dir.as_deref())),
            disable_local_service_discovery: !cfg.lsd,
            peer_limit: cfg.peer_limit,
            // Session state + have-pieces bitfields on disk: a relaunch spot-checks
            // a few pieces instead of re-hashing gigabytes.
            persistence: cfg
                .persistence_dir
                .clone()
                .map(|folder| SessionPersistenceConfig::Json { folder: Some(folder) }),
            fastresume: cfg.persistence_dir.is_some(),
            ratelimits: limits,
            // Standard p2p-format IP blocklist, fetched once per session.
            blocklist_url: cfg.blocklist_url.clone(),
            // Already scheme-checked and bounded in lib::parse_extra_trackers.
            trackers: cfg
                .trackers
                .iter()
                .filter_map(|t| url::Url::parse(t).ok())
                .collect(),
            ..defaults
        }
    };
    // The configured port on every address first, then IPv4 alone (a
    // machine with IPv6 switched off can't bind `[::]`), then any free port
    // (another client already holds this one). Before, a taken port meant no
    // torrent could start at all (REVIEW 2026-09-26).
    let mut session = None;
    let mut last_error = None;
    // On Windows librqbit's own bind can't tell that the port is taken: it
    // shares it with another client's listeners (Windows test run 2026-09-26,
    // D12), and inbound peers then reach that client, not Prism. Ask first.
    let held_elsewhere = port_in_use_elsewhere(cfg.listen_port);
    if held_elsewhere {
        log::warn!("torrent session: port {} is used by another program; picking a free one", cfg.listen_port);
    }
    for (addr, ipv4_only) in listen_attempts(cfg.listen_port) {
        if held_elsewhere && addr.port() == cfg.listen_port {
            continue;
        }
        match Session::new_with_opts(PathBuf::from(default_dir), build(addr, ipv4_only)).await {
            Ok(s) => {
                if addr.port() != cfg.listen_port || ipv4_only {
                    log::warn!("torrent session: listening on {addr} instead of port {} on all addresses", cfg.listen_port);
                }
                session = Some(s);
                break;
            }
            Err(e) => {
                log::warn!("torrent session: couldn't start on {addr}: {e:#}");
                last_error = Some(e);
            }
        }
    }
    let Some(session) = session else {
        return Err(last_error.unwrap_or_else(|| anyhow::anyhow!("no listen address to try")));
    };
    Ok(session)
}

/// Whether another program already holds `port` for TCP or UDP, on any
/// address. A throwaway socket bound to the wildcard with SO_EXCLUSIVEADDRUSE
/// fails if any other socket uses the port, even on one specific address or
/// with SO_REUSEADDR — the cases a plain bind (librqbit's) quietly shares.
#[cfg(windows)]
fn port_in_use_elsewhere(port: u16) -> bool {
    use socket2::{Domain, Protocol, Socket, Type};
    use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr};
    use std::os::windows::io::AsRawSocket;
    use windows_sys::Win32::Networking::WinSock::{setsockopt, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, WSAEACCES, WSAEADDRINUSE};

    let taken = |ty: Type, proto: Protocol| -> bool {
        // Dual-stack IPv6 covers both families; IPv4 alone where IPv6 is off.
        let (socket, addr) = match Socket::new(Domain::IPV6, ty, Some(proto)) {
            Ok(s) if s.set_only_v6(false).is_ok() => (s, SocketAddr::from((Ipv6Addr::UNSPECIFIED, port))),
            _ => match Socket::new(Domain::IPV4, ty, Some(proto)) {
                Ok(s) => (s, SocketAddr::from((Ipv4Addr::UNSPECIFIED, port))),
                Err(_) => return false,
            },
        };
        let on: i32 = 1;
        // SAFETY: a valid socket handle and a live 4-byte int for the option.
        unsafe {
            setsockopt(
                socket.as_raw_socket() as usize,
                SOL_SOCKET,
                SO_EXCLUSIVEADDRUSE,
                (&on as *const i32).cast(),
                std::mem::size_of::<i32>() as i32,
            );
        }
        match socket.bind(&addr.into()) {
            Ok(()) => false,
            Err(e) => matches!(e.raw_os_error(), Some(WSAEADDRINUSE) | Some(WSAEACCES)),
        }
    };
    taken(Type::STREAM, Protocol::TCP) || taken(Type::DGRAM, Protocol::UDP)
}

/// Elsewhere a bind that would share the port fails on its own.
#[cfg(not(windows))]
fn port_in_use_elsewhere(_port: u16) -> bool {
    false
}

/// Listen addresses to try, in order, with whether to stay on IPv4.
fn listen_attempts(port: u16) -> [(std::net::SocketAddr, bool); 4] {
    use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr};
    [
        (SocketAddr::from((Ipv6Addr::UNSPECIFIED, port)), false),
        (SocketAddr::from((Ipv4Addr::UNSPECIFIED, port)), true),
        (SocketAddr::from((Ipv6Addr::UNSPECIFIED, 0)), false),
        (SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0)), true),
    ]
}

/// Pause every torrent librqbit restored running.
///
/// `prepare_persisted` has them come back paused; this is for a saved session
/// it couldn't rewrite. A restored torrent belongs to a queue item that may not
/// start yet (queued behind others, or paused), and one that finished before
/// 2.0.1 seeded invisibly on every launch (REVIEW 2026-09-23 B-2).
async fn pause_restored(session: &Arc<Session>) {
    let restored: Vec<ManagedTorrentHandle> = session.with_torrents(|torrents| {
        torrents
            .filter(|(_, h)| !h.is_paused())
            .map(|(_, h)| h.clone())
            .collect()
    });
    for h in &restored {
        if let Err(e) = session.pause(h).await {
            log::warn!("torrent session: could not pause restored torrent {}: {e}", h.info_hash().as_string());
        }
    }
    if !restored.is_empty() {
        log::info!("torrent session: paused {} restored torrent(s) until a queue item adopts them", restored.len());
    }
}

/// The torrents the page's saved queue still refers to, in any status.
#[derive(Default)]
struct QueueTorrents {
    /// Lower-case hex info hashes of magnet and local `.torrent` sources.
    hashes: HashSet<String>,
    /// For a source whose hash can't be known offline (an http `.torrent`
    /// link): the folder it wrote to, and the names that folder could have.
    folders: Vec<PathBuf>,
    names: HashSet<String>,
}

impl QueueTorrents {
    fn wants(&self, info_hash: &str, output_folder: &Path) -> bool {
        self.hashes.contains(info_hash)
            || self.folders.iter().any(|f| same_dir(output_folder, &f.to_string_lossy()))
            || output_folder
                .file_name()
                .is_some_and(|n| self.names.contains(n.to_string_lossy().as_ref()))
    }
}

/// The torrents a saved queue refers to.
fn queue_torrents(items: &[serde_json::Value]) -> QueueTorrents {
    let mut queue = QueueTorrents::default();
    for item in items {
        let url = item["metadata"]["source"]["url"].as_str().unwrap_or_default();
        if item["kind"] != "torrent" && !url.to_ascii_lowercase().starts_with("magnet:") {
            continue;
        }
        match source_info_hash(url) {
            Some(hash) => {
                queue.hashes.insert(hash);
            }
            None => {
                if let Some(folder) = item["outputFolder"].as_str().filter(|f| !f.is_empty()) {
                    queue.folders.push(PathBuf::from(folder));
                }
                for name in [&item["settings"]["filename"], &item["metadata"]["title"]] {
                    if let Some(name) = name.as_str().filter(|n| !n.is_empty()) {
                        queue.names.insert(name.to_string());
                    }
                }
            }
        }
    }
    queue
}

/// Info hash of a magnet or a local `.torrent` file; None for an http link.
fn source_info_hash(url: &str) -> Option<String> {
    if url.to_ascii_lowercase().starts_with("magnet:") {
        return crate::magnet_info_hash(url);
    }
    // A single-letter "scheme" is a Windows drive, so a path.
    let path = match url::Url::parse(url) {
        Ok(u) if u.scheme() == "file" => u.to_file_path().ok()?,
        Ok(u) if u.scheme().len() > 1 => return None,
        _ => PathBuf::from(url),
    };
    if std::fs::metadata(&path).ok()?.len() > crate::MAX_TORRENT_FILE_BYTES {
        return None;
    }
    crate::torrent_identity(&std::fs::read(&path).ok()?).map(|(hash, _)| hash)
}

/// Make librqbit's persisted session ready to load: drop the torrents no queue
/// item wants, and mark the rest paused. Returns the dropped info hashes.
///
/// Doing either after the load is too late. librqbit re-creates a restored
/// torrent's files as it adds it, so a torrent removed from the Library brought
/// back a folder of empty files on every launch. And it starts what it adds,
/// where a pause can be lost (`unpause`): a torrent ran before its turn, or
/// failed when that came. `add_or_adopt` starts each one its item adopts, so a
/// relaunch resumes without re-hashing; until then it uses no network.
///
/// Only the session entry and librqbit's own `<hash>.torrent`/`<hash>.bitv` go;
/// data on disk is never touched. An entry this can't read is left alone. Fails
/// only if an unwanted entry could be neither dropped nor the session cleared.
fn prepare_persisted(dir: &Path, wants: &dyn Fn(&str, &Path) -> bool) -> std::io::Result<Vec<String>> {
    let db = dir.join("session.json");
    let Some(mut root) = std::fs::read_to_string(&db)
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
    else {
        return Ok(Vec::new());
    };
    let Some(torrents) = root.get_mut("torrents").and_then(|t| t.as_object_mut()) else {
        return Ok(Vec::new());
    };
    let mut dropped = Vec::new();
    torrents.retain(|_, t| {
        let hash = t["info_hash"].as_str().unwrap_or_default().to_ascii_lowercase();
        let folder = t["output_folder"].as_str().unwrap_or_default();
        if hash.len() != 40 || folder.is_empty() || wants(&hash, Path::new(folder)) {
            return true;
        }
        dropped.push(hash);
        false
    });
    let kept: HashSet<String> = torrents
        .values()
        .filter_map(|t| t["info_hash"].as_str())
        .map(|h| h.to_ascii_lowercase())
        .collect();
    let mut started = false;
    for entry in torrents.values_mut().filter_map(|t| t.as_object_mut()) {
        started |= entry.insert("is_paused".into(), true.into()) != Some(true.into());
    }
    if started || !dropped.is_empty() {
        let tmp = dir.join("session.json.tmp");
        let written = serde_json::to_vec(&root)
            .ok()
            .and_then(|bytes| std::fs::write(&tmp, bytes).ok())
            .and_then(|_| std::fs::rename(&tmp, &db).ok());
        if written.is_none() {
            let _ = std::fs::remove_file(&tmp);
            log::warn!("torrent session: could not rewrite {}", db.display());
            // Pausing can wait (`pause_restored`); an unwanted torrent must not
            // load. Without the session every torrent is checked again, which
            // only takes time.
            if !dropped.is_empty() {
                std::fs::remove_file(&db)?;
                return Ok(dropped);
            }
        }
    }
    // Metainfo and have-pieces files of anything no longer in the session:
    // the entries just dropped, and any a librqbit delete left behind.
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(hash) = name.strip_suffix(".torrent").or_else(|| name.strip_suffix(".bitv")) else {
            continue;
        };
        if hash.len() == 40 && hash.chars().all(|c| c.is_ascii_hexdigit()) && !kept.contains(&hash.to_ascii_lowercase()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    Ok(dropped)
}

/// Write down which pieces the torrents have, where the engine's own list
/// (`<hash>.bitv`) is behind.
///
/// librqbit 9 writes it after every 16 MiB of new pieces and when a torrent
/// completes, but not when one is paused or the session stops. What came in
/// since then was downloaded again after a restart: an hour's work, for a slow
/// torrent.
///
/// Written in place, as librqbit does it. A list only ever gains pieces, so a
/// write that is cut short, or crosses one of librqbit's, leaves it behind and
/// never wrong. One that can't be written stays as it was.
fn save_pieces(session: &Session, api: &Api, dir: &Path) {
    use std::io::{ErrorKind, Write};
    let torrents = session.with_torrents(|all| all.map(|(id, h)| (id, h.info_hash().as_string())).collect::<Vec<_>>());
    for (id, hash) in torrents {
        // None while its files are being checked, or after an error.
        let Ok((have, _)) = api.api_dump_haves(TorrentIdOrHash::from(id)) else { continue };
        let have = have.as_raw_slice();
        let file = dir.join(format!("{hash}.bitv"));
        // No list, or another length: not one to correct.
        if !std::fs::read(&file).is_ok_and(|saved| saved.len() == have.len() && saved != have) {
            continue;
        }
        match std::fs::OpenOptions::new().write(true).open(&file).and_then(|mut f| f.write_all(have)) {
            Err(e) if e.kind() != ErrorKind::NotFound => log::warn!("torrent {hash}: couldn't save its pieces: {e}"),
            _ => {}
        }
    }
}

/// Emit `torrent-session-stats` once a second while torrents are active
/// (every 5 s otherwise) for the transfers footer, and save their pieces once
/// a minute.
fn spawn_session_stats(
    app: AppHandle,
    session: Arc<Session>,
    api: Arc<Api>,
    slot: SessionSlot,
    active: Arc<Mutex<HashMap<String, ActiveTorrent>>>,
    cfg: SessionConfig,
) {
    tauri::async_runtime::spawn(async move {
        let mut pieces_saved = Instant::now();
        loop {
            // A restart replaced this session: its successor reports now.
            let current = slot.lock().await.as_ref().is_some_and(|(s, _)| Arc::ptr_eq(s, &session));
            if !current {
                return;
            }
            let active_count = active.lock().await.len();
            let snap = session.stats_snapshot();
            let dht_nodes = session
                .get_dht()
                .map(|d| {
                    let s = d.stats();
                    s.routing_table_size + s.routing_table_size_v6
                })
                .unwrap_or(0);
            let _ = app.emit(
                "torrent-session-stats",
                SessionStats {
                    download_bps: snap.download_speed.mbps * BYTES_PER_MIB,
                    upload_bps: snap.upload_speed.mbps * BYTES_PER_MIB,
                    peers_live: snap.peers.live,
                    peers_connecting: snap.peers.connecting,
                    peers_seen: snap.peers.seen,
                    dht_nodes,
                    listen_port: session.listen_addr().map(|a| a.port()),
                    upnp: cfg.upnp,
                    dht: cfg.dht,
                    utp: cfg.utp,
                    active_torrents: active_count,
                },
            );
            if active_count > 0 && pieces_saved.elapsed() >= SAVE_PIECES_EVERY {
                pieces_saved = Instant::now();
                if let Some(dir) = cfg.persistence_dir.clone() {
                    let (session, api) = (session.clone(), api.clone());
                    let _ = tauri::async_runtime::spawn_blocking(move || save_pieces(&session, &api, &dir)).await;
                }
            }
            tokio::time::sleep(Duration::from_secs(if active_count > 0 { 1 } else { 5 })).await;
        }
    });
}

impl TorrentManager {
    pub fn new() -> Self {
        Self {
            session: Arc::new(Mutex::new(None)),
            active: Arc::new(Mutex::new(HashMap::new())),
            limits: Arc::new(Mutex::new(LimitsConfig::default())),
            resolved: Arc::new(Mutex::new(HashMap::new())),
            cfg: Arc::new(Mutex::new(SessionConfig::default())),
        }
    }

    /// Stop the engine so the next torrent starts a new one with the settings
    /// as they are now — DHT, uTP, listen port, blocklist… — without
    /// relaunching Prism. Every torrent leaves the engine's watch (their poll
    /// loops end quietly: removal is their stop signal), is paused, and the
    /// session stops. Its persisted state stays, so the new session restores
    /// them paused and each resumed item adopts its own torrent without
    /// hashing its data again. The page resumes whatever was running.
    /// Returns how many torrents were running.
    pub async fn restart(&self) -> usize {
        let running: Vec<ActiveTorrent> = self.active.lock().await.drain().map(|(_, t)| t).collect();
        let old = self.session.lock().await.take();
        if let Some((session, api)) = old {
            for torrent in &running {
                let _ = session.pause(&torrent.handle).await;
            }
            if let Some(dir) = &self.cfg.lock().await.persistence_dir {
                save_pieces(&session, &api, dir);
            }
            session.stop().await;
        }
        log::info!("torrent engine restarted ({} torrent(s) were running)", running.len());
        running.len()
    }

    /// Save the pieces torrents have, as Prism ends.
    pub async fn save_on_exit(&self) {
        let engine = self.session.lock().await.clone();
        if let (Some((session, api)), Some(dir)) = (engine, &self.cfg.lock().await.persistence_dir) {
            save_pieces(&session, &api, dir);
        }
    }

    /// Torrents downloading or seeding (for the quit confirmation).
    pub async fn active_count(&self) -> usize {
        self.active.lock().await.len()
    }

    async fn session(&self) -> Option<Arc<Session>> {
        self.session.lock().await.as_ref().map(|(s, _)| s.clone())
    }

    /// The `Api` half of the session slot — the only route to the piece
    /// bitfield and to a file stream of a torrent still downloading.
    pub async fn api(&self) -> Option<Arc<Api>> {
        self.session.lock().await.as_ref().map(|(_, a)| a.clone())
    }

    /// What the stream server needs to serve one file: librqbit's own id for
    /// the torrent, and the file's name and length. Keeps librqbit's types
    /// inside this module, and refuses an index the torrent doesn't have
    /// rather than letting the server ask for it.
    pub async fn stream_target(
        &self,
        id: &str,
        file_idx: usize,
    ) -> Result<(TorrentIdOrHash, String, u64), String> {
        let handle = self.handle_of(id).await?;
        let file = handle
            .with_metadata(|m| {
                m.file_infos
                    .get(file_idx)
                    .map(|fi| (fi.relative_filename.to_string_lossy().into_owned(), fi.len))
            })
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "That file is not in this torrent".to_string())?;
        Ok((TorrentIdOrHash::from(handle.id()), file.0, file.1))
    }

    /// Set the session-wide download/upload rate limits (bytes/sec; None = unlimited).
    /// Applies live if a session exists, and is remembered for the next one.
    pub async fn set_rate_limit(&self, download_bps: Option<NonZeroU32>, upload_bps: Option<NonZeroU32>) {
        *self.limits.lock().await = LimitsConfig { upload_bps, download_bps };
        if let Some(session) = self.session().await {
            session.ratelimits.set_download_bps(download_bps);
            session.ratelimits.set_upload_bps(upload_bps);
        }
    }

    async fn remember_resolved(&self, key: String, bytes: Vec<u8>) {
        let mut cache = self.resolved.lock().await;
        if cache.len() >= RESOLVED_CACHE_CAP && !cache.contains_key(&key) {
            if let Some(k) = cache.keys().next().cloned() {
                cache.remove(&k);
            }
        }
        cache.insert(key, bytes);
    }

    /// Resolve a torrent's file list *without* downloading (list-only add). For a
    /// magnet this fetches metadata from peers/DHT first, so it can take a few
    /// seconds — hence the timeout. Used to populate the file-selection modal.
    pub async fn list_files(
        &self,
        app: &AppHandle,
        source: TorrentSource,
        output_dir: String,
        cfg: SessionConfig,
    ) -> Result<Vec<TorrentFileEntry>, String> {
        *self.cfg.lock().await = cfg.clone();
        let current_limits = *self.limits.lock().await;
        let session = ensure_session(app, &self.session, &self.active, &output_dir, current_limits, cfg.clone())
            .await
            .map_err(|e| format!("Failed to start torrent engine: {e}"))?;

        let key = source.key().to_string();
        let opts = AddTorrentOptions {
            list_only: true,
            output_folder: Some(output_dir),
            trackers: Some(source.trackers()).filter(|t| !t.is_empty()),
            ..Default::default()
        };
        let resp = tokio::time::timeout(
            Duration::from_secs(45),
            lookup(&session, &key, cfg.lsd, session.add_torrent(source.into_add(), Some(opts))),
        )
        .await
        .map_err(|_| "Timed out fetching torrent metadata (no peers?)".to_string())?
        .map_err(|e| format!("Failed to read torrent: {e}"))?;

        match resp {
            AddTorrentResponse::ListOnly(lo) => {
                let entries: Vec<TorrentFileEntry> = lo
                    .info
                    .iter_file_details()
                    .enumerate()
                    .map(|(index, d)| TorrentFileEntry {
                        index,
                        name: d.filename.to_string(),
                        size: d.len,
                    })
                    .collect();
                // Cache the parsed .torrent (memory + disk) so start_torrent and
                // any later retry skip the metadata fetch.
                cache_torrent_bytes(cfg.torrent_cache_dir.as_deref(), &lo.info_hash.as_string(), &lo.torrent_bytes);
                self.remember_resolved(key, lo.torrent_bytes.to_vec()).await;
                Ok(entries)
            }
            _ => Err("Torrent did not return a file list".into()),
        }
    }

    /// Start (or resume) a magnet/`.torrent` download into `output_dir`. Emits
    /// progress until the seed policy is satisfied, then a completion event.
    /// Proxy, blocklist, UPnP, DHT etc. come from `cfg` (session-wide);
    /// `download_limit` (bytes/sec) caps this torrent alone. `users_files` is
    /// set when it shares the user's own file or folder (own_files.rs).
    /// `before` is what the item uploaded, and how long it seeded, in earlier
    /// runs, so its ratio and seed time carry on across restarts.
    #[allow(clippy::too_many_arguments)]
    pub fn start_torrent(
        &self,
        app: AppHandle,
        id: String,
        source: TorrentSource,
        output_dir: String,
        policy: SeedingPolicy,
        only_files: Option<Vec<usize>>,
        cfg: SessionConfig,
        download_limit: Option<u64>,
        users_files: Option<PathBuf>,
        before: SeededBefore,
    ) {
        // Taken now, before the task's first await: fetching a magnet's
        // metadata can take 45 s, and a stop in that time must be seen (B-5).
        let ticket = crate::jobs::begin(&id);
        let session_slot = self.session.clone();
        let active = self.active.clone();
        let limits_slot = self.limits.clone();
        let resolved = self.resolved.clone();
        let cfg_slot = self.cfg.clone();

        tauri::async_runtime::spawn(async move {
            *cfg_slot.lock().await = cfg.clone();
            let current_limits = *limits_slot.lock().await;
            let session = match ensure_session(&app, &session_slot, &active, &output_dir, current_limits, cfg.clone()).await {
                Ok(s) => s,
                Err(e) => return emit_failure(&app, &id, format!("Failed to start torrent engine: {e}")),
            };
            let api = session_slot.lock().await.as_ref().map(|(_, a)| a.clone());

            let add_params = AddParams {
                source: source.clone(),
                output_dir: output_dir.clone(),
                only_files: only_files.clone(),
                download_limit,
                peer_limit: cfg.peer_limit,
                cache_dir: cfg.torrent_cache_dir.clone(),
                fallback_name: fallback_folder_name(&source),
                claims_file: cfg.claims_file.clone(),
                users_files: users_files.clone(),
                lsd: cfg.lsd,
            };
            let users_files = users_files.is_some();

            // `output_dir` from here on is the folder the files actually go
            // in (a subfolder of the destination for multi-file torrents).
            //
            // A magnet with no peers can wait for its metadata forever, and a
            // stop has to reach it (Windows test run 2026-09-26, D8: cancelled
            // magnets lingered). Dropping the add ends it.
            let mut adding = std::pin::pin!(add_or_adopt(&session, &active, &resolved, &add_params));
            let added = loop {
                match tokio::time::timeout(Duration::from_millis(500), adding.as_mut()).await {
                    Ok(result) => break Some(result),
                    Err(_) if ticket.cancelled() => break None,
                    Err(_) => {}
                }
            };
            let (handle, output_dir) = match added {
                Some(Ok(pair)) => pair,
                Some(Err(e)) => return emit_failure(&app, &id, e),
                None => {
                    // Nothing was added; a Cancel also takes the (empty) folder
                    // made for it.
                    if take_discard(&id) && !users_files {
                        let own = effective_output_dir(&add_params.output_dir, None, &add_params.fallback_name);
                        if !same_dir(Path::new(&own), &add_params.output_dir) {
                            let _ = tauri::async_runtime::spawn_blocking(move || {
                                crate::postprocess::remove_empty_tree(Path::new(&own))
                            })
                            .await;
                        }
                    }
                    log::info!("torrent {id}: stopped before it started");
                    return;
                }
            };
            // Its own folder (a multi-file torrent's, or a single file's that
            // would have clashed) — never the shared destination.
            let own_dir = (!users_files && !same_dir(Path::new(&output_dir), &add_params.output_dir)).then(|| output_dir.clone());

            // Removed while it was being added: take it back out of the
            // session, or it would download and seed with no queue item to
            // show it. Files are kept for a pause, deleted for a Cancel.
            if ticket.cancelled() {
                let discard = take_discard(&id) && !users_files;
                let _ = session.delete(TorrentIdOrHash::from(handle.id()), discard).await;
                if let (true, Some(dir)) = (discard, own_dir) {
                    let _ = tauri::async_runtime::spawn_blocking(move || {
                        crate::postprocess::remove_empty_tree(Path::new(&dir))
                    })
                    .await;
                }
                log::info!("torrent {id}: stopped before it started");
                return;
            }
            drop(ticket);

            active.lock().await.insert(
                id.clone(),
                ActiveTorrent {
                    handle: handle.clone(),
                    output_dir: output_dir.clone(),
                    own_dir: own_dir.clone(),
                    users_files,
                    uploaded_offset: before.uploaded_bytes,
                    peer_prev: HashMap::new(),
                    reannounce_requested: false,
                    recheck_requested: false,
                    added_at: chrono::Utc::now().to_rfc3339(),
                },
            );

            let mut handle = handle;
            let mut ticks: u64 = 0;
            let mut peerless = PeerlessWatch::new();
            let mut slow_secs: u64 = 0;
            let mut seed_clock = SeedClock::new(before.seeded_secs);
            let mut cached_bytes = false;
            // Where the finished files are, worked out once when it finishes.
            let mut finished_at: Option<Option<String>> = None;
            // Free space is checked once, when the size is first known.
            let mut space_checked = false;

            loop {
                // Removal from the map is the cancel signal — exit without emitting
                // completion; the reducer's cancel guard already won that race.
                let (reannounce, recheck) = {
                    let mut map = active.lock().await;
                    let Some(entry) = map.get_mut(&id) else { return };
                    let flags = (entry.reannounce_requested, entry.recheck_requested);
                    entry.reannounce_requested = false;
                    entry.recheck_requested = false;
                    flags
                };

                // One-shot requests from the UI, serviced inside a single tick so
                // the paused branch below never sees the internal pause.
                if recheck {
                    fold_uploaded(&active, &id, &handle).await;
                    let _ = session.delete(TorrentIdOrHash::from(handle.id()), false).await;
                    match add_or_adopt(&session, &active, &resolved, &add_params).await {
                        Ok((h, dir)) => {
                            handle = h;
                            if let Some(entry) = active.lock().await.get_mut(&id) {
                                entry.handle = handle.clone();
                                entry.output_dir = dir;
                                entry.peer_prev.clear();
                            }
                        }
                        Err(e) => {
                            active.lock().await.remove(&id);
                            return emit_failure(&app, &id, format!("Re-check failed: {e}"));
                        }
                    }
                } else if reannounce {
                    reannounce_now(&session, &active, &id, &handle).await;
                    peerless.on_reannounce();
                }

                // Cache the .torrent bytes once metadata is known (magnets resolve
                // it from peers) so a retry never needs the swarm to learn its size.
                if !cached_bytes {
                    if let Ok((hash, bytes)) = handle.with_metadata(|m| (handle.info_hash().as_string(), m.torrent_bytes.to_vec())) {
                        cache_torrent_bytes(cfg.torrent_cache_dir.as_deref(), &hash, &bytes);
                        {
                            let mut cache = resolved.lock().await;
                            cache.insert(source.key().to_string(), bytes);
                        }
                        cached_bytes = true;
                    }
                }

                // Read after the requests above, which bank the live counter: the
                // total reported here is saved, and the next run starts from it.
                let Some(uploaded_offset) = active.lock().await.get(&id).map(|e| e.uploaded_offset) else { return };
                let stats = handle.stats();

                // Once the size is known, refuse up front if what's left won't
                // fit, rather than fail on a full disk at 99% (the check
                // yt-dlp downloads already get).
                if let Some(remaining) = bytes_still_needed(&stats).filter(|_| !space_checked && !users_files) {
                    space_checked = true;
                    if let Some(free) = crate::free_space_near(Path::new(&output_dir)) {
                        if free < remaining {
                            active.lock().await.remove(&id);
                            leave_session(&session, &handle, &id).await;
                            return emit_failure(
                                &app,
                                &id,
                                format!(
                                    "Not enough disk space: need ~{} MB free, have {} MB",
                                    remaining / 1_048_576,
                                    free / 1_048_576
                                ),
                            );
                        }
                    }
                }

                // Fail fast on an engine error (disk full, unrecoverable, …).
                if matches!(stats.state, TorrentStatsState::Error) {
                    active.lock().await.remove(&id);
                    leave_session(&session, &handle, &id).await;
                    let msg = stats.error.unwrap_or_else(|| "Torrent failed".to_string());
                    return emit_failure(&app, &id, msg);
                }

                // The user's own files are only ever read. Checked and not
                // whole means they changed; there is nothing to download.
                if users_files && !stats.finished && !matches!(stats.state, TorrentStatsState::Initializing { .. }) {
                    active.lock().await.remove(&id);
                    leave_session(&session, &handle, &id).await;
                    return emit_failure(&app, &id, crate::own_files::CHANGED.into());
                }

                // A paused torrent stays in the loop (cancel and resume still
                // work through the live handle) but emits nothing — the
                // frontend already renders it as paused.
                if handle.is_paused() {
                    repeat_lost_pause(&session, &active, &id, &handle).await;
                    seed_clock.tick(Instant::now(), false);
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    continue;
                }

                let (speed, upload_speed, peers, peers_seen, peers_connecting) = match &stats.live {
                    Some(l) => (
                        l.download_speed.mbps * BYTES_PER_MIB,
                        l.upload_speed.mbps * BYTES_PER_MIB,
                        l.snapshot.peer_stats.live,
                        l.snapshot.peer_stats.seen,
                        l.snapshot.peer_stats.connecting,
                    ),
                    None => (0.0, 0.0, 0, 0, 0),
                };

                // Peerless bookkeeping: never fail on its own (a dead-looking
                // swarm routinely comes back); re-announce every few minutes and
                // only give up if the user asked for a limit.
                let starved = matches!(stats.state, TorrentStatsState::Live)
                    && !stats.finished
                    && peers == 0;
                let peerless_secs = peerless.tick(stats.progress_bytes, starved);
                slow_secs = slow_tick(slow_secs, stats.finished, matches!(stats.state, TorrentStatsState::Initializing { .. }), speed);
                if let Some(limit) = cfg.give_up_after {
                    if peerless_secs >= limit.as_secs() {
                        active.lock().await.remove(&id);
                        leave_session(&session, &handle, &id).await;
                        return emit_failure(
                            &app,
                            &id,
                            format!(
                                "No peers found for {} — stopped by the \"give up\" limit in Settings",
                                human_minutes(limit)
                            ),
                        );
                    }
                }
                if peerless.reannounce_due() {
                    reannounce_now(&session, &active, &id, &handle).await;
                    peerless.on_reannounce();
                    log::info!("torrent {id}: peerless for {peerless_secs}s, re-announced");
                }

                let uploaded = uploaded_offset + stats.uploaded_bytes;
                let progress = if stats.total_bytes > 0 {
                    stats.progress_bytes as f64 / stats.total_bytes as f64 * 100.0
                } else {
                    0.0
                };
                let ratio = if stats.progress_bytes > 0 {
                    uploaded as f64 / stats.progress_bytes as f64
                } else {
                    0.0
                };
                let eta = if speed > 0.0 {
                    stats.total_bytes.saturating_sub(stats.progress_bytes) as f64 / speed
                } else {
                    0.0
                };

                // The file list and pieces bitmap are re-sent periodically (and
                // when finished) rather than every second.
                let periodic = ticks.is_multiple_of(FILE_LIST_EMIT_EVERY_SECS) || stats.finished;
                let files = if periodic {
                    file_breakdown(&handle, &stats.file_progress)
                } else {
                    Vec::new()
                };
                let pieces = if periodic {
                    api.as_ref()
                        .and_then(|a| a.api_dump_haves(TorrentIdOrHash::from(handle.id())).ok())
                        .map(|(bf, total)| downsample_pieces(&(0..total as usize).map(|i| bf[i]).collect::<Vec<bool>>(), PIECE_BUCKETS))
                        .unwrap_or_default()
                } else {
                    Vec::new()
                };

                let seeded_for = seed_clock.tick(Instant::now(), stats.finished);
                if stats.finished && finished_at.is_none() {
                    log::info!("torrent {id}: downloaded; seeding");
                    let path = resolve_completion_path(&handle, &output_dir);
                    // Downloaded is when the files become the user's: flag and
                    // record them now, not when seeding ends (which may be days,
                    // or never), or Open and Play are refused meanwhile. Doing
                    // it again after a move is harmless; the ledger dedupes.
                    let single_file = handle.with_metadata(|m| m.file_infos.len() == 1).unwrap_or(false);
                    let (finish_app, p, dir) = (app.clone(), path.clone(), output_dir.clone());
                    if !users_files {
                        let _ = tauri::async_runtime::spawn_blocking(move || {
                            quarantine_torrent(single_file, p.as_deref(), &dir);
                            record_finished(&finish_app, single_file, p.as_deref(), &dir);
                        })
                        .await;
                    }
                    finished_at = Some(path);
                }
                crate::queue::emit_progress(
                    &app,
                    &id,
                    &TorrentProgress {
                        id: id.clone(),
                        downloaded_bytes: stats.progress_bytes,
                        total_bytes: stats.total_bytes,
                        progress,
                        speed,
                        eta,
                        upload_speed,
                        peers,
                        peers_seen,
                        peers_connecting,
                        ratio,
                        uploaded_bytes: uploaded,
                        seeded_secs: seeded_for.as_secs(),
                        peerless_secs,
                        slow_secs,
                        seeding: stats.finished,
                        // Known once the add returns, so a finished file can be opened
                        // while the rest still downloads.
                        output_folder: Some(output_dir.clone()),
                        file_path: finished_at.clone().flatten(),
                        files,
                        pieces,
                    },
                );

                if stats.finished && seeding_complete(policy, ratio, cfg.seed_time_limit, seeded_for) {
                    log::info!(
                        "torrent {id}: seeding done (ratio {ratio:.2} after {} min)",
                        seeded_for.as_secs() / 60
                    );
                    break;
                }

                ticks += 1;
                tokio::time::sleep(Duration::from_secs(1)).await;
            }

            active.lock().await.remove(&id);
            let total = handle.stats().total_bytes;
            let file_path = resolve_completion_path(&handle, &output_dir);
            let single_file = handle.with_metadata(|m| m.file_infos.len() == 1).unwrap_or(false);
            // Seeding is over, so take the torrent out of the session, keeping
            // its files. Leaving it in kept it uploading after "Completed", and
            // librqbit re-added it on every launch (REVIEW 2026-09-23 B-2).
            // It must go before the move: a torrent still in the session would
            // point at the old folder.
            if let Err(e) = session.delete(TorrentIdOrHash::from(handle.id()), false).await {
                log::warn!("torrent {id}: could not leave the session after seeding: {e}");
            }
            // Quarantine, the move (a copy, across volumes: possibly many GB)
            // and the ledger are all disk work, kept off the async workers
            // that every other command and progress event runs on (REVIEW
            // 2026-09-26 M3).
            let finish_app = app.clone();
            let own_dir = own_dir.clone();
            let finished = tauri::async_runtime::spawn_blocking(move || {
                if users_files {
                    return (file_path, output_dir);
                }
                quarantine_torrent(single_file, file_path.as_deref(), &output_dir);
                // A multi-file torrent owns its folder and moves as one; a
                // single-file torrent sits in the shared destination, so only its
                // own file moves.
                let (file_path, output_dir) = if single_file {
                    let moved = file_path
                        .as_deref()
                        .and_then(|path| crate::postprocess::move_file(&finish_app, path));
                    // A single file in a folder of its own (`name [hash]`, when
                    // the name clashed) leaves that folder empty (D9).
                    if let (Some(_), Some(dir)) = (&moved, &own_dir) {
                        crate::postprocess::remove_empty_tree(Path::new(dir));
                    }
                    (moved.or(file_path), output_dir)
                } else {
                    match crate::postprocess::move_folder(&finish_app, &output_dir) {
                        Some(moved) => {
                            let rebased = match file_path.as_deref() {
                                Some(path) if path == output_dir => Some(moved.clone()),
                                Some(path) => std::path::Path::new(path)
                                    .file_name()
                                    .map(|name| std::path::Path::new(&moved).join(name).to_string_lossy().into_owned()),
                                None => None,
                            };
                            (rebased, moved)
                        }
                        None => (file_path, output_dir),
                    }
                };
                // Recorded as finished: the file, or the folder a multi-file
                // torrent owns. Never a single file's folder, the shared destination.
                record_finished(&finish_app, single_file, file_path.as_deref(), &output_dir);
                (file_path, output_dir)
            })
            .await;
            let Ok((file_path, output_dir)) = finished else {
                return emit_failure(&app, &id, "Finishing the torrent's files failed".into());
            };
            log::info!("torrent {id}: completed ({total} bytes)");
            crate::finished::emit(
                &app,
                DownloadComplete {
                    id: id.clone(),
                    success: true,
                    error: None,
                    file_path,
                    file_size: Some(total),
                    actual_height: None,
                    output_folder: Some(output_dir),
                },
            );
        });
    }

    async fn handle_of(&self, id: &str) -> Result<ManagedTorrentHandle, String> {
        self.active
            .lock()
            .await
            .get(id)
            .map(|e| e.handle.clone())
            .ok_or_else(|| "Torrent is not active".to_string())
    }

    /// Pause an active torrent in place. The handle stays in the session and
    /// the poll loop keeps running, so resuming needs no re-add and no hash
    /// re-check of what's already on disk (unlike cancel + re-add).
    pub async fn pause_torrent(&self, id: &str) -> Result<(), String> {
        let handle = self.handle_of(id).await?;
        let session = self.session().await.ok_or("Torrent engine is not running")?;
        fold_uploaded(&self.active, id, &handle).await;
        session.pause(&handle).await.map_err(|e| e.to_string())
    }

    /// Resume a torrent paused with `pause_torrent`.
    pub async fn resume_torrent(&self, id: &str) -> Result<(), String> {
        let handle = self.handle_of(id).await?;
        let session = self.session().await.ok_or("Torrent engine is not running")?;
        unpause(&session, &handle).await
    }

    /// "Update tracker": ask the poll loop to re-announce on its next tick.
    pub async fn reannounce_torrent(&self, id: &str) -> Result<(), String> {
        let mut map = self.active.lock().await;
        let entry = map.get_mut(id).ok_or("Torrent is not active")?;
        entry.reannounce_requested = true;
        Ok(())
    }

    /// "Force re-check": drop the persisted bitfield and re-add so every piece
    /// is hashed again. Serviced by the poll loop.
    pub async fn recheck_torrent(&self, id: &str) -> Result<(), String> {
        let mut map = self.active.lock().await;
        let entry = map.get_mut(id).ok_or("Torrent is not active")?;
        entry.recheck_requested = true;
        Ok(())
    }

    /// Change which files of an active torrent are downloaded (the queue's
    /// file list is editable mid-download, like uTorrent's per-file skip).
    pub async fn update_file_selection(&self, id: &str, only_files: Vec<usize>) -> Result<(), String> {
        if only_files.is_empty() {
            return Err("At least one file must stay selected".into());
        }
        let handle = self.handle_of(id).await?;
        let session = self.session().await.ok_or("Torrent engine is not running")?;
        let set: std::collections::HashSet<usize> = only_files.into_iter().collect();
        session.update_only_files(&handle, &set).await.map_err(|e| e.to_string())
    }

    /// Connected/seen peers with speeds differenced since the previous call.
    pub async fn peers(&self, id: &str) -> Result<Vec<PeerRow>, String> {
        let mut map = self.active.lock().await;
        let entry = map.get_mut(id).ok_or("Torrent is not active")?;
        let live = entry.handle.live().ok_or("Torrent is not live")?;
        let filter = serde_json::from_value(serde_json::json!({ "state": "all" }))
            .map_err(|e| e.to_string())?;
        let snap = live.per_peer_stats_snapshot(filter);
        let now = Instant::now();
        let mut rows: Vec<PeerRow> = snap
            .peers
            .into_iter()
            .map(|(addr, ps)| {
                let fetched = ps.counters.fetched_bytes;
                let uploaded = ps.counters.uploaded_bytes;
                let (down_bps, up_bps) = match entry.peer_prev.get(&addr) {
                    Some((pf, pu, t)) => {
                        let dt = now.duration_since(*t).as_secs_f64().max(0.001);
                        (
                            fetched.saturating_sub(*pf) as f64 / dt,
                            uploaded.saturating_sub(*pu) as f64 / dt,
                        )
                    }
                    None => (0.0, 0.0),
                };
                entry.peer_prev.insert(addr.clone(), (fetched, uploaded, now));
                PeerRow {
                    addr,
                    client: ps.client_name.clone(),
                    kind: ps
                        .conn_kind
                        .map(|k| k.to_string().to_ascii_lowercase())
                        .unwrap_or_else(|| "unknown".into()),
                    state: ps.state.to_string(),
                    down_bps,
                    up_bps,
                    downloaded: fetched,
                    uploaded,
                    errors: ps.counters.errors,
                }
            })
            .collect();
        // Live first, then by download rate.
        rows.sort_by(|a, b| {
            (b.state == "live")
                .cmp(&(a.state == "live"))
                .then(b.down_bps.partial_cmp(&a.down_bps).unwrap_or(std::cmp::Ordering::Equal))
        });
        entry.peer_prev.retain(|_, (_, _, t)| now.duration_since(*t) < Duration::from_secs(600));
        Ok(rows)
    }

    /// Static facts for the detail panel.
    pub async fn details(&self, id: &str) -> Result<TorrentDetails, String> {
        let map = self.active.lock().await;
        let entry = map.get(id).ok_or("Torrent is not active")?;
        let h = &entry.handle;
        let (total_bytes, total_pieces, piece_length, private, file_count) = h
            .with_metadata(|m| {
                let lengths = m.lengths();
                (
                    lengths.total_length(),
                    lengths.total_pieces(),
                    lengths.default_piece_length(),
                    m.info.info().private,
                    m.file_infos.len(),
                )
            })
            .unwrap_or((0, 0, 0, false, 0));
        let mut trackers: Vec<String> = h.shared().trackers.iter().map(|u| u.to_string()).collect();
        trackers.sort();
        Ok(TorrentDetails {
            info_hash: h.info_hash().as_string(),
            name: h.name(),
            output_folder: h.output_folder().to_string_lossy().into_owned(),
            total_bytes,
            total_pieces,
            piece_length,
            private,
            trackers,
            file_count,
            added_at: entry.added_at.clone(),
            state: h.with_state(|s| s.name().to_string()),
        })
    }

    /// Stop a torrent and drop it from the session. `delete_files` also removes
    /// the data on disk; otherwise a later re-add resumes from what's there.
    /// Returns whether it was active.
    ///
    /// Stopping a *finished* (seeding) torrent is a success, not a cancel: the
    /// download itself completed, the user is only ending the upload phase — so
    /// emit the same success completion the poll loop would, letting the
    /// frontend record it as completed with an openable path.
    pub async fn cancel_torrent(&self, app: &AppHandle, id: &str, delete_files: bool) -> bool {
        // Seen by a start still fetching metadata, which tidies up itself.
        if delete_files {
            mark_discard(id);
        }
        crate::jobs::cancel(id);
        let entry = self.active.lock().await.remove(id);
        match entry {
            Some(ActiveTorrent { handle: h, output_dir, own_dir, users_files, .. }) => {
                take_discard(id);
                let stats = h.stats();
                if stats.finished && !delete_files {
                    let file_path = resolve_completion_path(&h, &output_dir);
                    let single_file = h.with_metadata(|m| m.file_infos.len() == 1).unwrap_or(false);
                    // Disk work, off the async workers (M3).
                    let (finish_app, path, dir) = (app.clone(), file_path.clone(), output_dir.clone());
                    if !users_files {
                        let _ = tauri::async_runtime::spawn_blocking(move || {
                            quarantine_torrent(single_file, path.as_deref(), &dir);
                            record_finished(&finish_app, single_file, path.as_deref(), &dir);
                        })
                        .await;
                    }
                    log::info!("torrent {id}: seeding stopped by user; completed");
                    crate::finished::emit(
                        app,
                        DownloadComplete {
                            id: id.to_string(),
                            success: true,
                            error: None,
                            file_path,
                            file_size: Some(stats.total_bytes),
                            actual_height: None,
                            output_folder: Some(output_dir),
                        },
                    );
                }
                if let Some(session) = self.session().await {
                    let _ = session.delete(TorrentIdOrHash::from(h.id()), delete_files && !users_files).await;
                }
                // librqbit deletes the torrent's files, not the folders it made.
                if let (true, Some(dir)) = (delete_files, own_dir) {
                    let _ = tauri::async_runtime::spawn_blocking(move || {
                        crate::postprocess::remove_empty_tree(Path::new(&dir))
                    })
                    .await;
                }
                true
            }
            None => {
                // Nothing running and no start on its way to read the mark:
                // left in place, the marks piled up forever (C-4).
                if !crate::jobs::is_pending(id) {
                    take_discard(id);
                }
                false
            }
        }
    }

    /// Cancel of a torrent that isn't running — paused, or stopped before a
    /// restart — deletes what it downloaded too. Before, only a running one's
    /// data went, and a stopped one's stayed on disk (REVIEW 2026-09-28 C-4).
    /// Only this torrent's own files go, found from its metainfo, and only
    /// where they can be proven its own; anything uncertain is left alone.
    pub async fn discard_stopped(&self, app: &AppHandle, destination: &str, url: &str, cfg: &SessionConfig) {
        let Some(hash) = source_info_hash(url) else { return };
        // The user's own files, or no telling: leave them.
        if !matches!(crate::own_files::shared_from(app, url, destination), Ok(None)) {
            return;
        }
        // Restored by the session at launch and still in it, paused.
        if let Some(session) = self.session().await {
            let managed = session.with_torrents(|mut t| {
                Iterator::find(&mut t, |(_, h)| h.info_hash().as_string() == hash).map(|(id, _)| id)
            });
            if let Some(managed) = managed {
                let running = self.active.lock().await.values().any(|e| e.handle.id() == managed);
                if !running {
                    let _ = session.delete(TorrentIdOrHash::from(managed), true).await;
                }
            }
        }
        let bytes = cfg
            .torrent_cache_dir
            .as_deref()
            .and_then(|dir| std::fs::read(dir.join(format!("{hash}.torrent"))).ok());
        let (dest, url, claims, app) = (crate::expand_tilde(destination), url.to_string(), cfg.claims_file.clone(), app.clone());
        let _ = tauri::async_runtime::spawn_blocking(move || {
            // Never what an earlier item finished: the same torrent downloaded
            // before, into the same place.
            let finished = |p: &Path| crate::ledger::is_finished_download(&app, p);
            if let Some(bytes) = bytes {
                discard_stopped_files(&dest, &hash, &bytes, claims.as_deref(), &finished);
            }
            discard_stopped_magnet(&dest, &url);
        })
        .await;
    }
}

/// Delete a stopped torrent's own files. A multi-file torrent's folder is
/// used only if it holds nothing but this torrent's files; a single file only
/// if the claims record says this info hash wrote it. Blocking.
fn discard_stopped_files(dest: &str, hash: &str, bytes: &[u8], claims: Option<&Path>, finished: &dyn Fn(&Path) -> bool) {
    let files = torrent_files(bytes);
    match parse_layout(bytes) {
        Some(TorrentLayout::MultiFile { .. }) => {
            let named = effective_output_dir(dest, Some(bytes), "torrent");
            let short = &hash[..hash.len().min(8)];
            for dir in [named.clone(), format!("{named} [{short}]")] {
                let dir = PathBuf::from(dir);
                let any_finished = finished(&dir) || files.iter().any(|(rel, _)| finished(&dir.join(rel)));
                if dir.is_dir() && holds_only(&dir, &files) && !any_finished {
                    let doomed: Vec<PathBuf> = files.iter().map(|(rel, _)| dir.join(rel)).filter(|p| p.is_file()).collect();
                    crate::postprocess::remove_files(&doomed);
                    crate::postprocess::remove_empty_tree(&dir);
                }
            }
        }
        Some(TorrentLayout::SingleFile { file: Some(file), .. }) => {
            let Some(claims) = claims else { return };
            let stem = file.file_name().map(|n| safe_folder_name(&n.to_string_lossy())).unwrap_or_default();
            let own = Path::new(dest).join(format!("{stem} [{}]", &hash[..hash.len().min(8)]));
            for target in [Path::new(dest).join(&file), own.join(&file)] {
                if claimed_by(claims, &target).as_deref() == Some(hash) && target.is_file() && !finished(&target) {
                    crate::postprocess::remove_files(std::slice::from_ref(&target));
                }
            }
            crate::postprocess::remove_empty_tree(&own);
        }
        _ => {}
    }
}

// ── Cancel = discard ────────────────────────────────────────────────────

/// Torrents whose stop should delete what they wrote (Cancel, "Remove and
/// delete files") rather than keep it (Pause). A start still fetching
/// metadata has no handle yet to delete, so it checks here when it stops.
fn discards() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static DISCARDS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> = std::sync::OnceLock::new();
    DISCARDS.get_or_init(Default::default)
}

fn mark_discard(id: &str) {
    if let Ok(mut set) = discards().lock() {
        set.insert(id.to_string());
    }
}

/// Whether a discard was asked for `id`, clearing the request.
fn take_discard(id: &str) -> bool {
    discards().lock().map(|mut set| set.remove(id)).unwrap_or(false)
}

/// Tidy up after a *stopped* magnet that is then cancelled. Transfers pauses
/// first and cancels a few seconds later (its Undo window), so the start that
/// made the magnet's folder already ended as a pause, and nothing running
/// knows the folder any more. Before its metadata arrives that folder is
/// always `<destination>/<fallback name>`: remove it if it is still empty
/// (a finished download's folder never is). Blocking.
pub(crate) fn discard_stopped_magnet(destination: &str, url: &str) {
    if !url.trim_start().to_ascii_lowercase().starts_with("magnet:") {
        return;
    }
    let dest = crate::expand_tilde(destination);
    let own = effective_output_dir(&dest, None, &fallback_folder_name(&TorrentSource::Url(url.to_string())));
    if !same_dir(Path::new(&own), &dest) {
        crate::postprocess::remove_empty_tree(Path::new(&own));
    }
}

impl Default for TorrentManager {
    fn default() -> Self {
        Self::new()
    }
}

// ── Add / adopt ─────────────────────────────────────────────────────────

#[derive(Clone)]
struct AddParams {
    source: TorrentSource,
    /// The user's destination. The torrent's *effective* folder is derived
    /// from it per `effective_output_dir` (multi-file torrents get a subfolder).
    output_dir: String,
    only_files: Option<Vec<usize>>,
    download_limit: Option<u64>,
    peer_limit: Option<usize>,
    /// Disk cache for resolved metainfo (see `cache_torrent_bytes`).
    cache_dir: Option<PathBuf>,
    /// Folder name to use when the metainfo can't be resolved before adding.
    fallback_name: String,
    /// See `SessionConfig::claims_file`.
    claims_file: Option<PathBuf>,
    /// The user's own file or folder this shares (own_files.rs).
    users_files: Option<PathBuf>,
    /// Whether local discovery is on.
    lsd: bool,
}

/// Run a magnet lookup, asking the local network for the torrent meanwhile.
///
/// librqbit's own lookup (`list_only`) only listens there, and a sharer speaks
/// up by itself every five minutes: a torrent shared from this computer or the
/// next one went unfound, since most routers don't lead a public address back
/// inside. Asked, a sharer answers at once. (BEP 14; nothing is asked when
/// local discovery is off.)
async fn lookup<T>(session: &Session, magnet: &str, lsd: bool, found: impl std::future::Future<Output = T>) -> T {
    let question = crate::magnet_info_hash(magnet)
        .zip(session.announce_port())
        .filter(|_| lsd)
        .map(|(hash, port)| lsd_question(&hash, port));
    let ask = async {
        if let (Some(question), Ok(socket)) = (question, tokio::net::UdpSocket::bind("0.0.0.0:0").await) {
            // The first once the lookup is listening; again, as UDP gets lost.
            for wait in [300, 2_000, 6_000, 12_000] {
                tokio::time::sleep(Duration::from_millis(wait)).await;
                if let Err(e) = socket.send_to(question.as_bytes(), LSD_GROUP).await {
                    log::debug!("couldn't ask the local network for a torrent: {e}");
                }
            }
        }
        std::future::pending::<()>().await
    };
    tokio::select! {
        result = found => result,
        () = ask => unreachable!("never ends"),
    }
}

const LSD_GROUP: &str = "239.192.152.143:6771";

fn lsd_question(hash: &str, port: u16) -> String {
    format!("BT-SEARCH * HTTP/1.1\r\nHost: {LSD_GROUP}\r\nPort: {port}\r\nInfohash: {hash}\r\n\r\n\r\n")
}

/// Metainfo bytes for the add, resolving them from the swarm if needed.
///
/// The layout (single file vs multi-file, and the name) decides the output
/// folder, so it has to be known *before* the real add. Bytes are usually in
/// hand already — the file picker ran `list_files`, or an earlier run cached
/// them — and a magnet added without the picker (batch paste, deep link) gets
/// a bounded list-only add here, which is exactly what the picker does.
async fn metainfo_for_add(
    session: &Arc<Session>,
    resolved: &Arc<Mutex<HashMap<String, Vec<u8>>>>,
    p: &AddParams,
) -> Option<Vec<u8>> {
    if let Some(bytes) = resolved.lock().await.get(p.source.key()) {
        return Some(bytes.clone());
    }
    if let TorrentSource::Bytes { bytes, .. } = &p.source {
        return Some(bytes.clone());
    }
    let opts = AddTorrentOptions {
        list_only: true,
        output_folder: Some(p.output_dir.clone()),
        trackers: Some(p.source.trackers()).filter(|t| !t.is_empty()),
        ..Default::default()
    };
    let fetched = tokio::time::timeout(
        Duration::from_secs(45),
        lookup(session, p.source.key(), p.lsd, session.add_torrent(p.source.clone().into_add(), Some(opts))),
    )
    .await;
    match fetched {
        Ok(Ok(AddTorrentResponse::ListOnly(lo))) => {
            let bytes = lo.torrent_bytes.to_vec();
            cache_torrent_bytes(p.cache_dir.as_deref(), &lo.info_hash.as_string(), &bytes);
            resolved.lock().await.insert(p.source.key().to_string(), bytes.clone());
            Some(bytes)
        }
        // Restored by the persisted session: its metadata may already be there.
        Ok(Ok(AddTorrentResponse::AlreadyManaged(_, h))) => {
            h.with_metadata(|m| m.torrent_bytes.to_vec()).ok()
        }
        _ => None,
    }
}

/// Add the torrent, or adopt one the persisted session already restored.
/// Returns the handle and the folder its files live in.
async fn add_or_adopt(
    session: &Arc<Session>,
    active: &Arc<Mutex<HashMap<String, ActiveTorrent>>>,
    resolved: &Arc<Mutex<HashMap<String, Vec<u8>>>>,
    p: &AddParams,
) -> Result<(ManagedTorrentHandle, String), String> {
    let bytes = metainfo_for_add(session, resolved, p).await;
    let effective = match bytes.as_deref().and_then(parse_layout) {
        // Where the files already are, which nothing here may choose otherwise.
        _ if p.users_files.is_some() => {
            let folder = p.users_files.as_deref().map(crate::own_files::engine_folder).unwrap_or_default();
            if !folder.is_dir() {
                return Err(crate::own_files::CHANGED.into());
            }
            folder.to_string_lossy().into_owned()
        }
        // A single file goes straight into the shared destination — unless
        // that would put it on top of a file it didn't write, or give it a
        // hidden name there (REVIEW 2026-09-26 H1).
        Some(TorrentLayout::SingleFile { file: Some(file), info_hash }) => {
            let dest = Path::new(&p.output_dir);
            let target = dest.join(&file);
            let managed_here = session.with_torrents(|mut torrents| {
                // Through the reference: the iterator is a trait object.
                Iterator::any(&mut torrents, |(_, h)| {
                    h.info_hash().as_string() == info_hash && same_dir(h.output_folder(), &p.output_dir)
                })
            });
            let ours = managed_here
                || p.claims_file.as_deref().is_some_and(|f| claimed_by(f, &target).as_deref() == Some(info_hash.as_str()));
            let dir = single_file_dir(&p.output_dir, &file, &info_hash, ours);
            if same_dir(Path::new(&dir), &p.output_dir) {
                if let Some(f) = p.claims_file.as_deref() {
                    record_claim(f, &target, &info_hash);
                }
            } else {
                log::info!("torrent {info_hash}: its file would clash in the destination; using its own folder");
            }
            dir
        }
        // A multi-file torrent gets `<dest>/<name>` — unless that folder is
        // already there and not this torrent's: another pack with the same
        // name ("Season 1"), or a folder of the user's (REVIEW 2026-09-28 S-2).
        Some(TorrentLayout::MultiFile { info_hash, .. }) => {
            let named = effective_output_dir(&p.output_dir, bytes.as_deref(), &p.fallback_name);
            let managed_here = session.with_torrents(|mut torrents| {
                Iterator::any(&mut torrents, |(_, h)| {
                    h.info_hash().as_string() == info_hash && same_dir(h.output_folder(), &named)
                })
            });
            let ours = managed_here
                || p.claims_file.as_deref().is_some_and(|f| claimed_by(f, Path::new(&named)).as_deref() == Some(info_hash.as_str()));
            let files = bytes.as_deref().map(torrent_files).unwrap_or_default();
            let dir = multi_file_dir(&named, &info_hash, ours, &files);
            if dir != named {
                log::info!("torrent {info_hash}: \"{named}\" is taken; using its own folder");
            }
            if let Some(f) = p.claims_file.as_deref() {
                record_claim(f, Path::new(&dir), &info_hash);
            }
            dir
        }
        _ => effective_output_dir(&p.output_dir, bytes.as_deref(), &p.fallback_name),
    };

    // Two *different* torrents must never share a folder — that is the
    // 1.8.0 bug (two flat packs with identical inner file names writing into
    // one file). Same info hash is fine: that's a retry/re-check of this item.
    let our_hash = bytes
        .as_deref()
        .and_then(|b| torrent_from_bytes(b).ok())
        .map(|t| t.info_hash.as_string());
    if !same_dir(std::path::Path::new(&effective), &p.output_dir) {
        let clash = active.lock().await.values().any(|e| {
            same_dir(std::path::Path::new(&e.output_dir), &effective)
                && our_hash.as_deref() != Some(e.handle.info_hash().as_string().as_str())
        });
        if clash {
            return Err(format!(
                "Another torrent is already downloading into \"{}\". Finish or remove it first.",
                std::path::Path::new(&effective)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default()
            ));
        }
    }
    std::fs::create_dir_all(&effective)
        .map_err(|e| format!("Failed to create download directory: {e}"))?;

    // Up to 2 attempts: a resume can race the previous pause's session
    // delete and come back AlreadyManaged — reclaim the orphan and retry.
    let mut attempt = 0;
    loop {
        attempt += 1;
        let add = match &bytes {
            Some(b) => AddTorrent::from_bytes(b.clone()),
            None => p.source.clone().into_add(),
        };
        let opts = AddTorrentOptions {
            output_folder: Some(effective.clone()),
            // None = all files; Some(indices) downloads only the picked ones.
            only_files: p.only_files.clone(),
            // Resume-after-pause re-adds a torrent whose partial files are
            // already on disk; librqbit's storage otherwise opens files with
            // create_new and fails with "file exists". Existing data is
            // hash-checked on add, not blindly trusted or truncated.
            overwrite: true,
            ratelimits: LimitsConfig {
                download_bps: p
                    .download_limit
                    .and_then(|l| NonZeroU32::new(l.min(u32::MAX as u64) as u32)),
                upload_bps: None,
            },
            peer_limit: p.peer_limit,
            trackers: Some(p.source.trackers()).filter(|t| !t.is_empty()),
            storage_factory: p.users_files.is_some().then(|| crate::own_files::ReadOnly::factory(PathBuf::from(&effective))),
            ..Default::default()
        };
        match session.add_torrent(add, Some(opts)).await {
            Ok(AddTorrentResponse::Added(_, h)) => return Ok((h, effective)),
            Ok(AddTorrentResponse::AlreadyManaged(managed_id, h)) => {
                // A handle owned by another queue item is a genuine duplicate —
                // cancelling one item must not delete the torrent out from under
                // the other.
                let owned_elsewhere = active
                    .lock()
                    .await
                    .values()
                    .any(|e| e.handle.id() == managed_id);
                if owned_elsewhere {
                    return Err("This torrent is already in the queue.".into());
                }
                // Restored by the persisted session (or a paused run whose delete
                // hasn't settled). If it points at the same folder, adopt it —
                // that's what makes a relaunch resume in seconds instead of
                // re-hashing — otherwise drop it and add afresh. (A torrent
                // persisted by 1.8.0 into the flat destination is therefore
                // re-added into its own folder; the release notes say so.)
                // Never for the user's files: it may not have the read-only storage.
                let same_folder = p.users_files.is_none() && same_dir(h.output_folder(), &effective);
                if same_folder && attempt < 3 {
                    if let Some(files) = &p.only_files {
                        let set: std::collections::HashSet<usize> = files.iter().copied().collect();
                        let _ = session.update_only_files(&h, &set).await;
                    }
                    if h.is_paused() {
                        unpause(session, &h).await?;
                        start_after_restore_check(session, &h);
                    }
                    return Ok((h, effective));
                }
                if attempt >= 2 {
                    return Err("This torrent is already in the queue.".into());
                }
                let _ = session.delete(TorrentIdOrHash::from(managed_id), false).await;
            }
            Ok(AddTorrentResponse::ListOnly(_)) => {
                return Err("Torrent added in list-only mode".into());
            }
            Err(e) => return Err(format!("Failed to add torrent: {e}")),
        }
    }
}

fn same_dir(a: &std::path::Path, b: &str) -> bool {
    let canon = |p: &std::path::Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    canon(a) == canon(std::path::Path::new(b))
}

/// Start a paused torrent, or one that is only marked as paused.
///
/// librqbit loses a pause that lands while it checks a torrent's files: the
/// quick check of one it has seen before never looks for it, and a full check
/// may be just ending. The torrent runs on, marked as paused, and refuses to be
/// started ("torrent is already live"). Running is all that's asked for here.
async fn unpause(session: &Arc<Session>, h: &ManagedTorrentHandle) -> Result<(), String> {
    match session.unpause(h).await {
        Err(e) if !matches!(h.stats().state, TorrentStatsState::Live) => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Pause again a torrent whose pause got lost (`unpause`): it would download
/// and share with its row saying it's paused.
async fn repeat_lost_pause(
    session: &Arc<Session>,
    active: &Arc<Mutex<HashMap<String, ActiveTorrent>>>,
    id: &str,
    h: &ManagedTorrentHandle,
) {
    if h.is_paused() && matches!(h.stats().state, TorrentStatsState::Live) {
        log::info!("torrent {id}: its pause was lost in a file check; pausing it again");
        fold_uploaded(active, id, h).await;
        let _ = session.pause(h).await;
    }
}

/// Make sure an adopted torrent actually starts once its restore check ends.
///
/// A torrent restored paused has its check started with `start_paused = true`
/// (librqbit 9). An `unpause` that lands while that check runs only
/// clears the paused flag (`try_start_check` is already taken), and when the
/// check finishes it parks the torrent in Paused anyway — with the flag
/// saying it isn't. So after "Restart engine" (and on a relaunch) a resumed
/// torrent sat at 0 peers until someone paused and resumed it by hand
/// (Windows test run 2026-09-26, D13). Flag clear + state Paused is exactly
/// that case: a user's pause sets the flag, so it is never overridden here.
/// However long the check takes: a big torrent on a slow disk can need hours.
fn start_after_restore_check(session: &Arc<Session>, h: &ManagedTorrentHandle) {
    let (session, h) = (session.clone(), h.clone());
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = h.wait_until_initialized() => {}
            _ = session.cancellation_token().cancelled() => return,
        }
        if !h.is_paused() && matches!(h.stats().state, TorrentStatsState::Paused) {
            log::info!("torrent {}: came out of its restore check paused; starting it", h.info_hash().as_string());
            if let Err(e) = session.unpause(&h).await {
                log::warn!("torrent {}: could not start after its restore check: {e}", h.info_hash().as_string());
            }
        }
    });
}

/// Pause + unpause: librqbit keeps the piece state and issues a fresh
/// `started` announce to every tracker plus a DHT lookup and LSD announce.
async fn reannounce_now(
    session: &Arc<Session>,
    active: &Arc<Mutex<HashMap<String, ActiveTorrent>>>,
    id: &str,
    handle: &ManagedTorrentHandle,
) {
    if handle.is_paused() {
        return;
    }
    fold_uploaded(active, id, handle).await;
    if session.pause(handle).await.is_ok() {
        if let Err(e) = session.unpause(handle).await {
            log::warn!("torrent {id}: unpause after reannounce failed: {e}");
        }
    }
}

/// librqbit's uploaded counter lives in the live state and restarts on every
/// pause; bank it before the state goes away.
async fn fold_uploaded(
    active: &Arc<Mutex<HashMap<String, ActiveTorrent>>>,
    id: &str,
    handle: &ManagedTorrentHandle,
) {
    let live_uploaded = handle.stats().uploaded_bytes;
    if let Some(entry) = active.lock().await.get_mut(id) {
        entry.uploaded_offset = entry.uploaded_offset.saturating_add(live_uploaded);
    }
}

/// Persist `.torrent` bytes as `<dir>/<infohash>.torrent`. Best-effort.
fn cache_torrent_bytes(dir: Option<&std::path::Path>, info_hash: &str, bytes: &[u8]) {
    let Some(dir) = dir else { return };
    if bytes.is_empty() {
        return;
    }
    let _ = std::fs::create_dir_all(dir);
    let path = dir.join(format!("{}.torrent", info_hash.to_ascii_lowercase()));
    if !path.exists() {
        let _ = std::fs::write(path, bytes);
    }
}

fn human_minutes(d: Duration) -> String {
    let m = d.as_secs() / 60;
    if m >= 120 && m.is_multiple_of(60) {
        format!("{} hours", m / 60)
    } else {
        format!("{} minutes", m)
    }
}

// ── Helpers ─────────────────────────────────────────────────────────────

/// Resolve an openable path for a finished torrent.
///
/// `<output_dir>/<torrent name>` covers single-file torrents (the file — Play
/// works) and torrents with a root folder (Show-in-Folder reveals it). But a
/// flat multi-file torrent writes its files *directly* into `output_dir`, so
/// that path doesn't exist — fall back to the lone file, then to the files'
/// shared top-level component, then to the output directory itself. A `None`
/// here used to leave the Library row with no Play/reveal actions at all.
///
/// The output directory is a fallback only for a multi-file torrent, which
/// owns it (`effective_output_dir` gives it its own folder). A single-file
/// torrent's output directory is the shared destination: recorded as its
/// path, "Move to Trash" on that row trashed every download (REVIEW
/// 2026-09-23 B-3).
fn resolve_completion_path(handle: &ManagedTorrentHandle, output_dir: &str) -> Option<String> {
    let base = PathBuf::from(output_dir);
    let existing = |p: PathBuf| p.exists().then(|| p.to_string_lossy().into_owned());

    if let Some(name) = handle.name() {
        if let Some(p) = existing(base.join(&name)) {
            return Some(p);
        }
    }

    let rels: Vec<PathBuf> = handle
        .with_metadata(|m| {
            m.file_infos
                .iter()
                .map(|fi| fi.relative_filename.clone())
                .collect()
        })
        .unwrap_or_default();

    if let [only] = rels.as_slice() {
        if let Some(p) = existing(base.join(only)) {
            return Some(p);
        }
    }
    let mut firsts = rels
        .iter()
        .filter_map(|r| r.components().next().map(|c| c.as_os_str().to_owned()));
    if let Some(first) = firsts.next() {
        if firsts.all(|f| f == first) {
            if let Some(p) = existing(base.join(&first)) {
                return Some(p);
            }
        }
    }

    if rels.len() > 1 {
        existing(base)
    } else {
        None
    }
}

/// Tell the ledger what a finished torrent left: a single-file torrent's file,
/// or the folder a multi-file torrent owns (see `ledger.rs`).
fn record_finished(app: &AppHandle, single_file: bool, file_path: Option<&str>, output_dir: &str) {
    if single_file {
        if let Some(path) = file_path {
            crate::ledger::record(app, path);
        }
    } else {
        crate::ledger::record(app, output_dir);
    }
}

/// Quarantine-flag what a finished torrent wrote (file names are untrusted
/// metadata, so an executable payload gets the OS download checks when
/// opened outside Prism): a single file's own file — its folder may be the
/// shared destination — or the whole folder a multi-file torrent owns, in
/// one recursive call rather than a process per file (REVIEW 2026-09-26 M3:
/// 5,000 files was 5,000 `xattr` runs).
fn quarantine_torrent(single_file: bool, file_path: Option<&str>, output_dir: &str) {
    match (single_file, file_path) {
        (true, Some(path)) => crate::quarantine::mark_downloaded(path),
        (true, None) => {}
        (false, _) => crate::quarantine::mark_downloaded(output_dir),
    }
}

/// What an item did in its earlier runs, as the queue saved it.
#[derive(Debug, Default, Clone, Copy, PartialEq, serde::Deserialize)]
pub struct SeededBefore {
    pub uploaded_bytes: u64,
    pub seeded_secs: u64,
}

/// How long a torrent has seeded, over all its runs: only time spent seeding,
/// so not while it is paused, being checked, or Prism is closed.
struct SeedClock {
    total: Duration,
    /// The last tick, if it was seeding then.
    last: Option<Instant>,
}

impl SeedClock {
    fn new(secs_before: u64) -> Self {
        Self { total: Duration::from_secs(secs_before), last: None }
    }

    /// Call on every poll; returns the total so far.
    fn tick(&mut self, now: Instant, seeding: bool) -> Duration {
        if let (true, Some(last)) = (seeding, self.last) {
            self.total = self.total.saturating_add(now.saturating_duration_since(last));
        }
        self.last = seeding.then_some(now);
        self.total
    }
}

/// Whether seeding is done and the item should complete, per the user's policy
/// and the optional seed-time limit (which applies to every policy but Stop).
pub(crate) fn seeding_complete(
    policy: SeedingPolicy,
    ratio: f64,
    time_limit: Option<Duration>,
    seeded_for: Duration,
) -> bool {
    if matches!(policy, SeedingPolicy::Stop) {
        return true;
    }
    if time_limit.is_some_and(|l| seeded_for >= l) {
        return true;
    }
    match policy {
        SeedingPolicy::Stop => true,
        SeedingPolicy::Ratio(target) => ratio >= target,
        SeedingPolicy::Forever => false,
    }
}

/// Tracks how long a torrent has been *peerless* (live, not finished, zero
/// connected peers, no progress). `tick` is called once per second and returns
/// the current consecutive peerless seconds; any progress or any non-starved
/// tick resets it. `reannounce_due` fires every `REANNOUNCE_EVERY_SECS` of
/// peerlessness; the caller acknowledges with `on_reannounce`.
/// One second of the slow-torrent count: up while the torrent crawls, back to
/// 0 the moment it moves properly. Checking its files (Initializing) is work,
/// not slowness, and a finished torrent has nothing left to fetch.
pub(crate) fn slow_tick(secs: u64, finished: bool, checking: bool, bytes_per_sec: f64) -> u64 {
    if finished || checking || bytes_per_sec >= crate::queue_rules::SLOW_TORRENT_BPS {
        0
    } else {
        secs + 1
    }
}

pub(crate) struct PeerlessWatch {
    last_progress: u64,
    secs: u64,
    since_reannounce: u64,
}

impl PeerlessWatch {
    pub(crate) fn new() -> Self {
        Self { last_progress: 0, secs: 0, since_reannounce: 0 }
    }

    pub(crate) fn tick(&mut self, progress_bytes: u64, starved: bool) -> u64 {
        if progress_bytes > self.last_progress || !starved {
            self.last_progress = self.last_progress.max(progress_bytes);
            self.secs = 0;
            self.since_reannounce = 0;
            return 0;
        }
        self.secs += 1;
        self.since_reannounce += 1;
        self.secs
    }

    pub(crate) fn reannounce_due(&self) -> bool {
        self.secs > 0 && self.since_reannounce >= REANNOUNCE_EVERY_SECS
    }

    pub(crate) fn on_reannounce(&mut self) {
        self.since_reannounce = 0;
    }
}

/// Collapse a have-pieces bitmap into `buckets` bytes, each the fraction
/// (0–255) of its pieces that are present. An empty/degenerate input yields
/// an empty vec so the UI hides the bar.
pub(crate) fn downsample_pieces(have: &[bool], buckets: usize) -> Vec<u8> {
    if have.is_empty() || buckets == 0 {
        return Vec::new();
    }
    let n = have.len();
    let buckets = buckets.min(n);
    (0..buckets)
        .map(|b| {
            let start = b * n / buckets;
            let end = ((b + 1) * n / buckets).max(start + 1).min(n);
            let slice = &have[start..end];
            let got = slice.iter().filter(|&&h| h).count();
            (got * 255 / slice.len()) as u8
        })
        .collect()
}

/// Per-file breakdown for a torrent (empty until metadata resolves).
/// `file_progress` is parallel to the metadata's `file_infos`.
fn file_breakdown(handle: &ManagedTorrentHandle, file_progress: &[u64]) -> Vec<TorrentFile> {
    handle
        .with_metadata(|m| {
            m.file_infos
                .iter()
                .enumerate()
                .map(|(i, fi)| {
                    let done = file_progress.get(i).copied().unwrap_or(0);
                    TorrentFile {
                        name: fi.relative_filename.to_string_lossy().into_owned(),
                        size: fi.len,
                        progress: if fi.len > 0 {
                            done as f64 / fi.len as f64 * 100.0
                        } else {
                            100.0
                        },
                    }
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

/// Take a torrent that failed out of the session, keeping its files for a
/// Retry to resume. Left in, it kept announcing and downloading with no row
/// to show or stop it until the next launch pruned it (REVIEW 2026-09-28 D-3).
/// How much more disk the files chosen for this torrent need, or `None` until
/// the engine can say. While a torrent initializes, librqbit reports the whole
/// torrent as `total_bytes` whatever was selected, so a 25 GB pick from a
/// 150 GB torrent looks like 150 GB.
fn bytes_still_needed(stats: &TorrentStats) -> Option<u64> {
    let selection_known = matches!(stats.state, TorrentStatsState::Live | TorrentStatsState::Paused);
    (selection_known && stats.total_bytes > 0 && !stats.finished)
        .then(|| stats.total_bytes.saturating_sub(stats.progress_bytes))
}

async fn leave_session(session: &Session, handle: &ManagedTorrentHandle, id: &str) {
    if let Err(e) = session.delete(TorrentIdOrHash::from(handle.id()), false).await {
        log::warn!("torrent {id}: could not leave the session after failing: {e}");
    }
}

fn emit_failure(app: &AppHandle, id: &str, message: String) {
    log::warn!("torrent {id}: failed: {message}");
    crate::finished::emit(
        app,
        DownloadComplete {
            id: id.to_string(),
            success: false,
            error: Some(crate::errors::classify_output(&message)),
            file_path: None,
            file_size: None,
            actual_height: None,
            output_folder: None,
        },
    );
}

// ── Output folder ───────────────────────────────────────────────────────

/// How a torrent lays its files out, read from its metainfo.
enum TorrentLayout {
    /// `file` is where librqbit writes it, relative to the output folder.
    SingleFile { file: Option<PathBuf>, info_hash: String },
    MultiFile { name: Option<String>, info_hash: String },
}

fn parse_layout(bytes: &[u8]) -> Option<TorrentLayout> {
    let t = torrent_from_bytes(bytes).ok()?;
    let info_hash = t.info_hash.as_string();
    let info = t.info.data.validate().ok()?;
    // librqbit's own rule: fewer than two files = no subfolder.
    if info.iter_file_details().count() < 2 {
        let file = info.iter_file_details().next().map(|d| d.filename.to_pathbuf());
        return Some(TorrentLayout::SingleFile { file, info_hash });
    }
    Some(TorrentLayout::MultiFile {
        name: info.name().map(|n| n.into_owned()),
        info_hash,
    })
}

/// Where a torrent's files go. Mirrors librqbit's default when no output
/// folder is given (and every classic client): a multi-file torrent gets its
/// own `<dest>/<name>` folder; a single-file torrent lands in `dest` itself.
/// Prism passes an explicit folder (per-download destinations), which
/// disabled that default — so two flat packs with identical inner names
/// (`02.Race.Session.mp4` in every F1 weekend) wrote into the same files.
///
/// Without metainfo (`bytes` = None: a magnet whose metadata couldn't be
/// fetched in time) the layout is unknown, so the torrent gets a folder named
/// `fallback_name` — one level too many for a single-file torrent, never a
/// collision. The torrent's name is untrusted metadata; it is reduced to a
/// single safe path component before use.
pub(crate) fn effective_output_dir(dest: &str, bytes: Option<&[u8]>, fallback_name: &str) -> String {
    let sub = match bytes.and_then(parse_layout) {
        Some(TorrentLayout::SingleFile { .. }) => return dest.to_string(),
        Some(TorrentLayout::MultiFile { name, info_hash }) => name
            .map(|n| safe_folder_name(&n))
            .filter(|n| !n.is_empty())
            .unwrap_or(info_hash),
        None => safe_folder_name(fallback_name),
    };
    let sub = if sub.is_empty() { "torrent".to_string() } else { sub };
    PathBuf::from(dest).join(sub).to_string_lossy().into_owned()
}

/// One path component from an untrusted name: separators, control
/// characters and the characters Windows forbids become `_`; leading and
/// trailing dots/whitespace go (so `..` and `.` can't come back); the length
/// is capped so a hostile name can't exceed filesystem limits.
pub(crate) fn safe_folder_name(raw: &str) -> String {
    const BAD: &[char] = &['/', '\\', ':', '*', '?', '"', '<', '>', '|'];
    let cleaned: String = raw
        .chars()
        .map(|c| if BAD.contains(&c) || c.is_control() { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    // In bytes, not characters (a 200-character CJK name is 600 bytes), and
    // never a name Windows reserves for a device (REVIEW 2026-09-28).
    let mut out = crate::template::cap_bytes(trimmed, 200).trim_end_matches(['.', ' ']).to_string();
    if crate::template::is_windows_device_name(&out) {
        out.insert(0, '_');
    }
    out
}

/// Where a single-file torrent's file goes: the destination itself, as every
/// client does — or, when that is unsafe, a folder of its own inside it.
///
/// librqbit adds with `overwrite: true` (a resume must reopen its own partial
/// file), so a torrent whose file name matched something already in the
/// destination rewrote that file piece by piece. And the name is the
/// torrent's to choose: `.zshenv` straight into a folder a shell reads is
/// the worst of it (REVIEW 2026-09-26 H1). So the destination is used only
/// when nothing is at that path yet, or what is there is this torrent's own
/// (`ours`: the session already has it there, or the claims record says this
/// info hash wrote it); a hidden or `.desktop` name never goes there at all.
///
/// The fallback folder is named after the file plus a short info hash, so it
/// is the same on every retry (a resume finds its partial file) and never
/// shared with another torrent.
pub(crate) fn single_file_dir(dest: &str, file: &Path, info_hash: &str, ours: bool) -> String {
    let first = file.components().next().map(|c| c.as_os_str().to_string_lossy().into_owned()).unwrap_or_default();
    let unsafe_name = first.starts_with('.')
        || file.extension().is_some_and(|e| e.eq_ignore_ascii_case("desktop"));
    let occupied = std::fs::symlink_metadata(Path::new(dest).join(file)).is_ok();
    if !unsafe_name && (!occupied || ours) {
        return dest.to_string();
    }
    let stem = file.file_name().map(|n| safe_folder_name(&n.to_string_lossy())).unwrap_or_default();
    let stem = if stem.is_empty() { "torrent".to_string() } else { stem };
    let short = &info_hash[..info_hash.len().min(8)];
    PathBuf::from(dest).join(format!("{stem} [{short}]")).to_string_lossy().into_owned()
}

/// Where a multi-file torrent's files go: its `<dest>/<name>` folder when
/// that is free or already its own, else `<name> [hash8]` beside it.
///
/// librqbit adds with `overwrite: true`, so a second, different torrent with
/// the same name opened the first one's finished files and rewrote every
/// piece that didn't match — and the ledger then vouched for the whole
/// folder, whatever else was in it (REVIEW 2026-09-28 S-2). `ours` is the
/// session or the claims record saying this info hash is there. A folder
/// from before claims were kept for multi-file torrents counts as its own
/// only if everything in it is one of its files, no larger than it should be.
pub(crate) fn multi_file_dir(named: &str, info_hash: &str, ours: bool, files: &[(PathBuf, u64)]) -> String {
    let dir = Path::new(named);
    if ours || std::fs::symlink_metadata(dir).is_err() || holds_only(dir, files) {
        return named.to_string();
    }
    let short = &info_hash[..info_hash.len().min(8)];
    format!("{named} [{short}]")
}

/// Whether every file under `dir` is one of `files` (relative path, length)
/// and no longer than that. A symlink, an unknown file or a walk that runs
/// long all say no.
fn holds_only(dir: &Path, files: &[(PathBuf, u64)]) -> bool {
    const MAX_ENTRIES: usize = 20_000;
    let expected: HashMap<&Path, u64> = files.iter().map(|(p, len)| (p.as_path(), *len)).collect();
    let mut stack = vec![dir.to_path_buf()];
    let mut seen = 0;
    while let Some(folder) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&folder) else { return false };
        for entry in entries.flatten() {
            seen += 1;
            if seen > MAX_ENTRIES {
                return false;
            }
            let Ok(meta) = std::fs::symlink_metadata(entry.path()) else { return false };
            if meta.is_dir() {
                stack.push(entry.path());
                continue;
            }
            let Ok(rel) = entry.path().strip_prefix(dir).map(Path::to_path_buf) else { return false };
            match expected.get(rel.as_path()) {
                Some(len) if meta.is_file() && meta.len() <= *len => {}
                _ => return false,
            }
        }
    }
    true
}

/// A torrent's files as (path inside its folder, length).
fn torrent_files(bytes: &[u8]) -> Vec<(PathBuf, u64)> {
    let Ok(t) = torrent_from_bytes(bytes) else { return Vec::new() };
    let Ok(info) = t.info.data.validate() else { return Vec::new() };
    info.iter_file_details().map(|d| (d.filename.to_pathbuf(), d.len)).collect()
}

/// Claims kept. Oldest go first; a claim only matters while its torrent can
/// still be resumed.
const MAX_CLAIMS: usize = 5000;

fn claims_lock() -> &'static std::sync::Mutex<()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    &LOCK
}

/// `[path, info hash]` pairs, oldest first. Unreadable = none.
fn read_claims(file: &Path) -> Vec<(String, String)> {
    std::fs::read_to_string(file)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// The info hash that wrote `target`, if a single-file torrent did.
fn claimed_by(file: &Path, target: &Path) -> Option<String> {
    let _guard = claims_lock().lock().unwrap_or_else(|p| p.into_inner());
    let key = target.to_string_lossy();
    read_claims(file).into_iter().rev().find(|(p, _)| *p == key).map(|(_, h)| h)
}

/// Record that `info_hash` writes `target`. Best-effort: without the record a
/// later resume just gets its own folder instead of reusing the file.
fn record_claim(file: &Path, target: &Path, info_hash: &str) {
    let _guard = claims_lock().lock().unwrap_or_else(|p| p.into_inner());
    let key = target.to_string_lossy().into_owned();
    let mut claims = read_claims(file);
    if claims.last().is_some_and(|(p, h)| *p == key && h == info_hash) {
        return;
    }
    claims.retain(|(p, _)| *p != key);
    claims.push((key, info_hash.to_string()));
    if claims.len() > MAX_CLAIMS {
        let excess = claims.len() - MAX_CLAIMS;
        claims.drain(..excess);
    }
    let Some(dir) = file.parent() else { return };
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    let Ok(text) = serde_json::to_string(&claims) else { return };
    let tmp = file.with_extension("json.tmp");
    if std::fs::write(&tmp, text).is_ok() {
        let _ = std::fs::rename(&tmp, file);
    }
}

/// Folder name for a torrent whose metainfo isn't known at add time: the
/// magnet's display name, else its info hash, else something from the URL.
pub(crate) fn fallback_folder_name(source: &TorrentSource) -> String {
    let from_url = |u: &str| {
        u.trim_end_matches('/')
            .rsplit(['/', '\\'])
            .next()
            .map(|s| s.trim_end_matches(".torrent"))
            .filter(|s| !s.is_empty())
            .unwrap_or("torrent")
            .to_string()
    };
    match source {
        TorrentSource::Url(u) if u.to_ascii_lowercase().starts_with("magnet:") => Magnet::parse(u)
            .ok()
            .and_then(|m| {
                m.name
                    .clone()
                    .filter(|n| !n.trim().is_empty())
                    .or_else(|| m.as_id20().map(|h| h.as_string()))
            })
            .unwrap_or_else(|| "torrent".to_string()),
        TorrentSource::Url(u) => from_url(u),
        TorrentSource::Bytes { key, .. } => from_url(key),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NONE: Option<Duration> = None;
    const ZERO: Duration = Duration::ZERO;

    #[test]
    fn seeding_policy_decisions() {
        assert!(seeding_complete(SeedingPolicy::Stop, 0.0, NONE, ZERO));
        assert!(!seeding_complete(SeedingPolicy::Forever, 999.0, NONE, ZERO));
        assert!(!seeding_complete(SeedingPolicy::Ratio(1.0), 0.99, NONE, ZERO));
        assert!(seeding_complete(SeedingPolicy::Ratio(1.0), 1.0, NONE, ZERO));
        assert!(seeding_complete(SeedingPolicy::Ratio(2.0), 2.5, NONE, ZERO));
    }

    #[test]
    fn seed_time_limit_ends_seeding_for_ratio_and_forever() {
        let limit = Some(Duration::from_secs(60));
        assert!(!seeding_complete(SeedingPolicy::Forever, 0.0, limit, Duration::from_secs(59)));
        assert!(seeding_complete(SeedingPolicy::Forever, 0.0, limit, Duration::from_secs(60)));
        assert!(!seeding_complete(SeedingPolicy::Ratio(5.0), 0.1, limit, Duration::from_secs(10)));
        assert!(seeding_complete(SeedingPolicy::Ratio(5.0), 0.1, limit, Duration::from_secs(61)));
    }

    #[test]
    fn seed_time_carries_on_from_earlier_runs_and_skips_pauses() {
        let start = Instant::now();
        let at = |secs| start + Duration::from_secs(secs);
        let limit = Some(Duration::from_secs(60));

        // 50 seconds seeded before Prism was restarted.
        let mut clock = SeedClock::new(50);
        assert_eq!(clock.tick(at(0), false).as_secs(), 50, "checking its files isn't seeding");
        assert_eq!(clock.tick(at(100), true).as_secs(), 50);
        assert_eq!(clock.tick(at(105), true).as_secs(), 55);
        // Paused for an hour, then resumed.
        assert_eq!(clock.tick(at(106), false).as_secs(), 55);
        assert_eq!(clock.tick(at(3706), true).as_secs(), 55);
        assert!(!seeding_complete(SeedingPolicy::Forever, 0.0, limit, clock.tick(at(3710), true)));
        assert!(seeding_complete(SeedingPolicy::Forever, 0.0, limit, clock.tick(at(3711), true)));

        // A torrent added afresh starts at 0.
        assert_eq!(SeedClock::new(0).tick(at(0), true), Duration::ZERO);
    }

    #[test]
    fn peerless_counts_only_consecutive_starved_ticks() {
        let mut w = PeerlessWatch::new();
        // Progress each tick → never peerless, even with zero peers.
        assert_eq!(w.tick(10, true), 0);
        assert_eq!(w.tick(20, true), 0);
        // Frozen and peerless: counts up.
        assert_eq!(w.tick(20, true), 1);
        assert_eq!(w.tick(20, true), 2);
        // Peers connected / hash-checking / seeding → reset.
        assert_eq!(w.tick(20, false), 0);
        assert_eq!(w.tick(20, true), 1);
        // Progress → reset.
        assert_eq!(w.tick(100, true), 0);
    }

    #[test]
    fn peerless_never_fails_by_itself_but_reannounces_on_cadence() {
        let mut w = PeerlessWatch::new();
        for _ in 0..(REANNOUNCE_EVERY_SECS - 1) {
            w.tick(0, true);
            assert!(!w.reannounce_due());
        }
        w.tick(0, true);
        assert!(w.reannounce_due());
        w.on_reannounce();
        assert!(!w.reannounce_due());
        // Keeps counting (the UI shows the elapsed time); due again a cadence later.
        for _ in 0..REANNOUNCE_EVERY_SECS {
            w.tick(0, true);
        }
        assert!(w.reannounce_due());
        assert!(w.tick(0, true) > 2 * REANNOUNCE_EVERY_SECS);
    }

    #[test]
    fn pieces_downsample_to_fill_fractions() {
        assert!(downsample_pieces(&[], 10).is_empty());
        let all = vec![true; 400];
        assert!(downsample_pieces(&all, 4).iter().all(|&b| b == 255));
        let none = vec![false; 400];
        assert!(downsample_pieces(&none, 4).iter().all(|&b| b == 0));
        // First half have, second half not.
        let mut half = vec![true; 200];
        half.extend(vec![false; 200]);
        assert_eq!(downsample_pieces(&half, 4), vec![255, 255, 0, 0]);
        // Fewer pieces than buckets: one bucket per piece.
        assert_eq!(downsample_pieces(&[true, false, true], 200), vec![255, 0, 255]);
    }

    #[test]
    fn human_minutes_reads_naturally() {
        assert_eq!(human_minutes(Duration::from_secs(60)), "1 minutes");
        assert_eq!(human_minutes(Duration::from_secs(90 * 60)), "90 minutes");
        assert_eq!(human_minutes(Duration::from_secs(3 * 3600)), "3 hours");
    }

    // Minimal bencoded metainfo. One 16 KiB piece covers every file here, so
    // `pieces` is a single 20-byte hash (validation checks the count).
    fn single_file_torrent(name: &str) -> Vec<u8> {
        let mut b = format!("d4:infod6:lengthi10e4:name{}:{}12:piece lengthi16384e6:pieces20:", name.len(), name).into_bytes();
        b.extend([0u8; 20]);
        b.extend(b"ee");
        b
    }

    fn multi_file_torrent(name: &str, files: &[&str]) -> Vec<u8> {
        let mut b = b"d4:infod5:filesl".to_vec();
        for f in files {
            b.extend(format!("d6:lengthi5e4:pathl{}:{}ee", f.len(), f).into_bytes());
        }
        b.extend(format!("e4:name{}:{}12:piece lengthi16384e6:pieces20:", name.len(), name).into_bytes());
        b.extend([0u8; 20]);
        b.extend(b"ee");
        b
    }

    // Regression (REVIEW 2026-09-28 C-4): cancelling a stopped torrent left
    // its data. Only its own files go, and never a finished download's.
    #[test]
    fn a_stopped_torrent_discards_only_its_own_files() {
        let dest = std::env::temp_dir().join(format!("prism-c4-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dest);
        let bytes = multi_file_torrent("Pack", &["a.bin", "b.bin"]);
        let hash = crate::torrent_identity(&bytes).unwrap().0;
        let d = dest.to_string_lossy().into_owned();
        let never = |_: &Path| false;

        std::fs::create_dir_all(dest.join("Pack")).unwrap();
        std::fs::write(dest.join("Pack/a.bin"), b"xx").unwrap();
        discard_stopped_files(&d, &hash, &bytes, None, &never);
        assert!(!dest.join("Pack").exists(), "its partial files and folder go");

        std::fs::create_dir_all(dest.join("Pack")).unwrap();
        std::fs::write(dest.join("Pack/a.bin"), b"xx").unwrap();
        std::fs::write(dest.join("Pack/notes.txt"), b"mine").unwrap();
        discard_stopped_files(&d, &hash, &bytes, None, &never);
        assert!(dest.join("Pack/notes.txt").exists() && dest.join("Pack/a.bin").exists(), "a folder that isn't only its own is left alone");
        std::fs::remove_file(dest.join("Pack/notes.txt")).unwrap();

        let finished = |p: &Path| p.ends_with("Pack/a.bin");
        discard_stopped_files(&d, &hash, &bytes, None, &finished);
        assert!(dest.join("Pack/a.bin").exists(), "an earlier item's finished download stays");
        let _ = std::fs::remove_dir_all(&dest);
    }

    /// `dest` joined with one component, in this platform's separator (what
    /// `effective_output_dir` produces: `\` on Windows).
    fn under(dest: &str, name: &str) -> String {
        Path::new(dest).join(name).to_string_lossy().into_owned()
    }

    #[test]
    fn multi_file_torrents_get_their_own_folder() {
        let dest = "/tmp/dl";
        let abu = multi_file_torrent("F1.2024x24.Abu-Dhabi", &["01.Buildup.mp4", "02.Race.mp4"]);
        let qatar = multi_file_torrent("F1.2024x23.Qatar", &["01.Buildup.mp4", "02.Race.mp4"]);
        let a = effective_output_dir(dest, Some(&abu), "fallback");
        let q = effective_output_dir(dest, Some(&qatar), "fallback");
        assert_eq!(a, under(dest, "F1.2024x24.Abu-Dhabi"));
        assert_eq!(q, under(dest, "F1.2024x23.Qatar"));
        assert_ne!(a, q, "same inner file names must never share a folder");
    }

    #[test]
    fn single_file_torrents_stay_in_the_destination() {
        let t = single_file_torrent("debian.iso");
        assert_eq!(effective_output_dir("/tmp/dl", Some(&t), "fallback"), "/tmp/dl");
        // A `files` list with one entry counts as single-file too (librqbit's rule).
        let one = multi_file_torrent("Pack", &["only.mkv"]);
        assert_eq!(effective_output_dir("/tmp/dl", Some(&one), "fallback"), "/tmp/dl");
    }

    // Regression (REVIEW 2026-09-26 H1): a single-file torrent never lands on
    // top of a file it didn't write, and never under a hidden name.
    #[test]
    fn a_single_file_goes_elsewhere_when_the_destination_is_taken_or_unsafe() {
        let dest = std::env::temp_dir().join(format!("prism-single-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dest);
        std::fs::create_dir_all(&dest).unwrap();
        let d = dest.to_string_lossy().into_owned();
        let hash = "0123456789abcdef0123456789abcdef01234567";
        let own = |name: &str| dest.join(format!("{name} [01234567]")).to_string_lossy().into_owned();

        // Nothing there: the destination itself, as before.
        assert_eq!(single_file_dir(&d, Path::new("film.mkv"), hash, false), d);

        // Someone else's file of that name: its own folder, and the file is left alone.
        std::fs::write(dest.join("film.mkv"), b"precious").unwrap();
        assert_eq!(single_file_dir(&d, Path::new("film.mkv"), hash, false), own("film.mkv"));
        assert_eq!(std::fs::read(dest.join("film.mkv")).unwrap(), b"precious");
        // Its own partial file (a resume): the destination.
        assert_eq!(single_file_dir(&d, Path::new("film.mkv"), hash, true), d);

        // Hidden or launcher names never go into the destination, even its own.
        assert_eq!(single_file_dir(&d, Path::new(".zshenv"), hash, true), own("zshenv"));
        assert_eq!(single_file_dir(&d, Path::new("run.DESKTOP"), hash, false), own("run.DESKTOP"));
        let _ = std::fs::remove_dir_all(&dest);
    }

    // REVIEW 2026-09-26 M3: one recursive call flags every file a multi-file
    // torrent owns; a single file's shared folder is left alone.
    #[cfg(target_os = "macos")]
    #[test]
    fn quarantine_covers_a_torrents_own_files_only() {
        let root = std::env::temp_dir().join(format!("prism-qt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("Pack/sub")).unwrap();
        std::fs::write(root.join("Pack/sub/ep1.mkv"), b"x").unwrap();
        std::fs::write(root.join("single.mkv"), b"x").unwrap();
        std::fs::write(root.join("neighbour.txt"), b"x").unwrap();
        let flagged = |p: &Path| {
            std::process::Command::new("xattr").args(["-p", "com.apple.quarantine"]).arg(p).output().unwrap().status.success()
        };
        quarantine_torrent(false, None, &root.join("Pack").to_string_lossy());
        assert!(flagged(&root.join("Pack/sub/ep1.mkv")), "nested file of the torrent's folder");
        quarantine_torrent(true, Some(&root.join("single.mkv").to_string_lossy()), &root.to_string_lossy());
        assert!(flagged(&root.join("single.mkv")));
        assert!(!flagged(&root.join("neighbour.txt")), "the shared destination's other files are not the torrent's");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn claims_record_which_torrent_wrote_a_file() {
        let dir = std::env::temp_dir().join(format!("prism-claims-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("ledger").join("torrent-claims.json");
        let target = Path::new("/dl/film.mkv");
        assert_eq!(claimed_by(&file, target), None, "no record, no claim");
        record_claim(&file, target, "aaaa");
        assert_eq!(claimed_by(&file, target).as_deref(), Some("aaaa"));
        // A later torrent writing the same path takes the claim over.
        record_claim(&file, target, "bbbb");
        assert_eq!(claimed_by(&file, target).as_deref(), Some("bbbb"));
        assert_eq!(read_claims(&file).len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_layout_uses_the_fallback_name() {
        assert_eq!(effective_output_dir("/tmp/dl", None, "Some Magnet"), under("/tmp/dl", "Some Magnet"));
        assert_eq!(effective_output_dir("/tmp/dl", Some(b"not a torrent"), "x"), under("/tmp/dl", "x"));
        // A fallback that sanitizes to nothing still yields a subfolder.
        assert_eq!(effective_output_dir("/tmp/dl", None, ".."), under("/tmp/dl", "torrent"));
    }

    #[test]
    fn hostile_names_become_one_safe_component() {
        let t = multi_file_torrent("../../evil", &["a", "b"]);
        assert_eq!(effective_output_dir("/tmp/dl", Some(&t), "f"), under("/tmp/dl", "_.._evil"));
        assert_eq!(safe_folder_name("a/b\\c:d*e?f\"g<h>i|j"), "a_b_c_d_e_f_g_h_i_j");
        assert_eq!(safe_folder_name("  .hidden.  "), "hidden");
        assert_eq!(safe_folder_name("con\u{0}trol"), "con_trol");
        assert_eq!(safe_folder_name("..").len(), 0);
        assert_eq!(safe_folder_name(&"x".repeat(500)).len(), 200);
    }

    // Regression (REVIEW 2026-09-28): a torrent's (untrusted) name could be
    // a Windows device name, or 600 bytes of CJK under a 200-character cap.
    #[test]
    fn folder_names_every_platform_can_store() {
        assert_eq!(safe_folder_name("CON"), "_CON");
        assert_eq!(safe_folder_name("nul.txt"), "_nul.txt");
        let wide = safe_folder_name(&"日本語".repeat(100));
        assert!(wide.len() <= 200 && wide.starts_with("日本語"), "{} bytes", wide.len());
    }

    #[test]
    fn fallback_name_comes_from_the_magnet_or_url() {
        let dn = TorrentSource::Url("magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&dn=My%20Show".into());
        assert_eq!(fallback_folder_name(&dn), "My Show");
        let bare = TorrentSource::Url("magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a".into());
        assert_eq!(fallback_folder_name(&bare), "c12fe1c06bba254a9dc9f519b335aa7c1367a88a");
        let http = TorrentSource::Url("https://example.com/files/thing.torrent".into());
        assert_eq!(fallback_folder_name(&http), "thing");
        let file = TorrentSource::Bytes { key: "/Users/x/Downloads/pack.torrent".into(), bytes: vec![], trackers: vec![] };
        assert_eq!(fallback_folder_name(&file), "pack");
    }

    // Regression (REVIEW 2026-09-28 S-2): a second "Season 1" pack, or a
    // folder of the user's, was written into with overwrite on.
    #[test]
    fn a_multi_file_torrent_never_writes_into_a_folder_it_does_not_own() {
        let dest = std::env::temp_dir().join(format!("prism-s2-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dest);
        std::fs::create_dir_all(&dest).unwrap();
        let hash = "0123456789abcdef0123456789abcdef01234567";
        let files = vec![(PathBuf::from("E01.mkv"), 100), (PathBuf::from("Extras/E01.srt"), 10)];
        let named = |n: &str| dest.join(n).to_string_lossy().into_owned();

        assert_eq!(multi_file_dir(&named("Fresh"), hash, false, &files), named("Fresh"), "free: its name");

        std::fs::create_dir_all(dest.join("Season 1")).unwrap();
        std::fs::write(dest.join("Season 1/E01.mkv"), vec![0u8; 500]).unwrap();
        assert_eq!(multi_file_dir(&named("Season 1"), hash, false, &files), named("Season 1 [01234567]"), "another pack's larger file");
        assert_eq!(multi_file_dir(&named("Season 1"), hash, true, &files), named("Season 1"), "claimed: its own");

        std::fs::create_dir_all(dest.join("Documents")).unwrap();
        std::fs::write(dest.join("Documents/thesis.docx"), b"x").unwrap();
        assert_eq!(multi_file_dir(&named("Documents"), hash, false, &files), named("Documents [01234567]"), "a user's folder");

        std::fs::create_dir_all(dest.join("Resumed/Extras")).unwrap();
        std::fs::write(dest.join("Resumed/E01.mkv"), vec![0u8; 40]).unwrap();
        std::fs::write(dest.join("Resumed/Extras/E01.srt"), b"x").unwrap();
        assert_eq!(multi_file_dir(&named("Resumed"), hash, false, &files), named("Resumed"), "its own partial files from before claims");
        let _ = std::fs::remove_dir_all(&dest);
    }

    /// The tests that bind a port and then expect it free (or taken) take
    /// turns: run in parallel, one released an ephemeral port and the other
    /// was handed it at once (Windows CI, 2026-09-28).
    static PORT_TESTS: Mutex<()> = Mutex::const_new(());

    /// A port free for TCP *and* UDP on every address, as `start_session`
    /// wants it. A free TCP port alone isn't enough: on Windows the two share
    /// one ephemeral range, and other tests' DHT and uTP sockets hold UDP
    /// ports, so the UDP twin of a fresh TCP port was sometimes taken and
    /// `port_in_use_elsewhere` rightly said so (Windows CI, 2026-11-11).
    fn free_port() -> u16 {
        for _ in 0..50 {
            let tcp = std::net::TcpListener::bind(("0.0.0.0", 0)).unwrap();
            let port = tcp.local_addr().unwrap().port();
            let udp = std::net::UdpSocket::bind(("0.0.0.0", port));
            drop(tcp);
            if udp.is_ok() {
                drop(udp);
                if !port_in_use_elsewhere(port) {
                    return port;
                }
            }
        }
        panic!("no port free for both TCP and UDP");
    }

    // A session with no network at all, persisting into `dir`.
    async fn offline_session(dir: &std::path::Path) -> Arc<Session> {
        Session::new_with_opts(
            dir.join("dl"),
            SessionOptions {
                dht: None,
                listen: None,
                disable_local_service_discovery: true,
                persistence: Some(SessionPersistenceConfig::Json { folder: Some(dir.join("session")) }),
                fastresume: true,
                ..Default::default()
            },
        )
        .await
        .expect("session")
    }

    fn stats_in(state: TorrentStatsState, total_bytes: u64, progress_bytes: u64, finished: bool) -> TorrentStats {
        TorrentStats {
            state,
            file_progress: Vec::new(),
            error: None,
            progress_bytes,
            uploaded_bytes: 0,
            total_bytes,
            finished,
            live: None,
        }
    }

    // Regression (2.6.0): picking 25 GB from a 150 GB torrent failed with "Not
    // enough disk space", because the check read the whole torrent's size
    // while the engine was still initializing.
    #[test]
    fn the_space_check_waits_until_the_selection_is_known() {
        const GB: u64 = 1_000_000_000;
        let initializing = TorrentStatsState::Initializing { paused: false };
        assert_eq!(bytes_still_needed(&stats_in(initializing, 150 * GB, 0, false)), None);
        assert_eq!(bytes_still_needed(&stats_in(TorrentStatsState::Error, 150 * GB, 0, false)), None);
        assert_eq!(bytes_still_needed(&stats_in(TorrentStatsState::Live, 25 * GB, 5 * GB, false)), Some(20 * GB));
        assert_eq!(bytes_still_needed(&stats_in(TorrentStatsState::Paused, 25 * GB, 0, false)), Some(25 * GB));
        assert_eq!(bytes_still_needed(&stats_in(TorrentStatsState::Live, 25 * GB, 25 * GB, true)), None);
    }

    // What the fix relies on, against the real engine: once initialized, the
    // size it reports is the files that were picked.
    #[tokio::test]
    async fn the_engine_reports_only_the_selected_files_once_initialized() {
        const FILE: usize = 2 * 1024 * 1024;
        const PIECE: u32 = 16 * 1024;
        let dir = std::env::temp_dir().join(format!("prism-selected-size-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let source = dir.join("source");
        std::fs::create_dir_all(&source).unwrap();
        std::fs::write(source.join("a.bin"), vec![1u8; FILE]).unwrap();
        std::fs::write(source.join("b.bin"), vec![2u8; FILE]).unwrap();

        let created = librqbit::create_torrent(
            &source,
            librqbit::CreateTorrentOptions { name: None, trackers: vec![], piece_length: Some(PIECE) },
            &librqbit::spawn_utils::BlockingSpawner::new(1),
        )
        .await
        .expect("torrent");
        let session = offline_session(&dir).await;
        let handle = session
            .add_torrent(
                AddTorrent::from_bytes(created.as_bytes().unwrap()),
                Some(AddTorrentOptions {
                    paused: true,
                    only_files: Some(vec![0]),
                    output_folder: Some(dir.join("out").to_string_lossy().into_owned()),
                    ..Default::default()
                }),
            )
            .await
            .expect("added")
            .into_handle()
            .expect("handle");

        let mut needed = None;
        for _ in 0..200 {
            needed = bytes_still_needed(&handle.stats());
            if needed.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let needed = needed.expect("the engine finished initializing") as usize;
        // A piece on the boundary between the two files counts towards both.
        assert!((FILE..=FILE + PIECE as usize).contains(&needed), "needed {needed} of two {FILE}-byte files");
        session.stop().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    // Regression (REVIEW 2026-09-26): a listen port already in use meant no
    // torrent could start.
    #[tokio::test]
    async fn a_taken_listen_port_falls_back_to_a_free_one() {
        let _ports = PORT_TESTS.lock().await;
        let dir = std::env::temp_dir().join(format!("prism-listen-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let taken = std::net::TcpListener::bind(("::", 0))
            .or_else(|_| std::net::TcpListener::bind(("0.0.0.0", 0)))
            .unwrap();
        let port = taken.local_addr().unwrap().port();
        let cfg = SessionConfig { listen_port: port, ..Default::default() };
        let session = start_session(&dir.join("dl").to_string_lossy(), LimitsConfig::default(), &cfg)
            .await
            .expect("a session despite the taken port");
        let bound = session.listen_addr().expect("listening").port();
        assert_ne!(bound, port, "can't share the taken port");
        session.stop().await;
        drop(taken);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // Windows test run 2026-09-26, D8: Transfers pauses before it cancels, so
    // a peerless magnet's folder was left behind.
    #[test]
    fn a_stopped_magnet_leaves_no_empty_folder() {
        let dest = std::env::temp_dir().join(format!("prism-stopped-magnet-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dest);
        std::fs::create_dir_all(dest.join("Quiet Magnet")).unwrap();
        std::fs::create_dir_all(dest.join("Busy Magnet")).unwrap();
        std::fs::write(dest.join("Busy Magnet/part.bin"), b"x").unwrap();
        let d = dest.to_string_lossy().into_owned();
        discard_stopped_magnet(&d, "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Quiet%20Magnet");
        discard_stopped_magnet(&d, "magnet:?xt=urn:btih:89abcdef0123456789abcdef0123456789abcdef&dn=Busy%20Magnet");
        discard_stopped_magnet(&d, "https://example.com/not-a-magnet.torrent");
        assert!(!dest.join("Quiet Magnet").exists(), "empty: removed");
        assert!(dest.join("Busy Magnet/part.bin").exists(), "anything with a file stays");
        assert!(dest.exists(), "never the destination");
        let _ = std::fs::remove_dir_all(&dest);
    }

    #[test]
    fn slowness_counts_only_a_sustained_crawl() {
        let mut secs = 0;
        for _ in 0..10 {
            secs = slow_tick(secs, false, false, 0.0);
        }
        assert_eq!(secs, 10);
        assert_eq!(slow_tick(secs, false, false, 50_000.0), 0, "moving again: back to 0");
        assert_eq!(slow_tick(secs, false, true, 0.0), 0, "checking files isn't slow");
        assert_eq!(slow_tick(secs, true, false, 0.0), 0, "finished isn't slow");
    }

    // Windows test run 2026-09-26, D12: qBittorrent held the port on each
    // specific address; Prism's wildcard bind shared it and never fell back.
    #[cfg(windows)]
    #[test]
    fn a_port_held_on_one_address_counts_as_taken() {
        let _ports = PORT_TESTS.blocking_lock();
        // Being taken is checked every time. Being free again is checked on a
        // port nobody else holds, and tried again on a fresh one if some other
        // socket in this test binary grabs it in between.
        for _ in 0..3 {
            let port = free_port();
            let Ok(other_app) = std::net::TcpListener::bind(("127.0.0.1", port)) else { continue };
            assert!(port_in_use_elsewhere(port), "held on 127.0.0.1 only");
            drop(other_app);
            if !port_in_use_elsewhere(port) {
                return;
            }
        }
        panic!("the port never counted as free again once it was let go");
    }

    // R4.6: a restart stops the session and the next one takes the same
    // port — the old listener must really have let go of it.
    #[tokio::test]
    async fn a_stopped_session_frees_its_port_for_the_next() {
        let _ports = PORT_TESTS.lock().await;
        let dir = std::env::temp_dir().join(format!("prism-restart-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dl = dir.join("dl").to_string_lossy().into_owned();
        // What's under test is the restart keeping the port, so the first
        // session has to get it. If another socket in this binary took it
        // between `free_port` and the bind, try again on a fresh one.
        let mut first_try = None;
        for _ in 0..3 {
            let port = free_port();
            let cfg = SessionConfig { listen_port: port, ..Default::default() };
            let session = start_session(&dl, LimitsConfig::default(), &cfg).await.expect("first session");
            if session.listen_addr().unwrap().port() == port {
                first_try = Some((cfg, session));
                break;
            }
            session.stop().await;
        }
        let (cfg, first) = first_try.expect("the first session never got the port it asked for");
        let port = cfg.listen_port;
        first.stop().await;
        drop(first);
        tokio::time::sleep(Duration::from_millis(200)).await;
        let second = start_session(&dl, LimitsConfig::default(), &cfg).await.expect("second session");
        assert_eq!(second.listen_addr().unwrap().port(), port, "the restarted engine lost its port");
        second.stop().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    // Regression (REVIEW 2026-09-23 B-2): librqbit restarts every persisted
    // torrent at startup, so one left in the session seeded on every launch
    // with no queue item showing it.
    #[tokio::test]
    async fn restored_torrents_come_back_paused() {
        let dir = std::env::temp_dir().join(format!("prism-b2-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("dl")).unwrap();

        let first = offline_session(&dir).await;
        let added = first
            .add_torrent(
                AddTorrent::from_bytes(single_file_torrent("leaked.bin")),
                Some(AddTorrentOptions { overwrite: true, ..Default::default() }),
            )
            .await
            .expect("add");
        assert!(matches!(added, AddTorrentResponse::Added(..)));
        first.stop().await;
        drop(first);

        let second = offline_session(&dir).await;
        let restored = second.with_torrents(|t| t.map(|(_, h)| h.clone()).collect::<Vec<_>>());
        assert_eq!(restored.len(), 1, "librqbit should have restored the torrent");
        assert!(!restored[0].is_paused(), "precondition: librqbit restarts restored torrents");

        pause_restored(&second).await;
        assert!(restored[0].is_paused());
        second.stop().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn params_for(bytes: Vec<u8>, dir: &Path) -> AddParams {
        AddParams {
            source: TorrentSource::Bytes { key: "k".into(), bytes, trackers: vec![] },
            output_dir: dir.join("dl").to_string_lossy().into_owned(),
            only_files: None,
            download_limit: None,
            peer_limit: None,
            cache_dir: None,
            fallback_name: "fallback".into(),
            claims_file: None,
            users_files: None,
            lsd: false,
        }
    }

    async fn is_live_soon(h: &ManagedTorrentHandle) -> bool {
        for _ in 0..50 {
            if matches!(h.stats().state, TorrentStatsState::Live) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        false
    }

    // Regression: a restored torrent ran before its turn, or failed when that
    // came ("torrent is already live"), when the pause that was to hold it
    // back got lost in its file check.
    #[tokio::test]
    async fn a_restored_torrent_waits_for_its_item() {
        let dir = std::env::temp_dir().join(format!("prism-restored-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("dl")).unwrap();
        let params = params_for(single_file_torrent("later.bin"), &dir);
        let (active, resolved) = (Arc::default(), Arc::default());
        let first = offline_session(&dir).await;
        let (h, _) = add_or_adopt(&first, &active, &resolved, &params).await.expect("add");
        assert!(is_live_soon(&h).await, "precondition: running when Prism quits");
        first.stop().await;
        drop((first, h));

        // Once left alone until its check is over, once adopted before that.
        for wait in [true, false] {
            assert!(prepare_persisted(&dir.join("session"), &|_, _| true).unwrap().is_empty());
            let session = offline_session(&dir).await;
            let restored = session.with_torrents(|t| t.map(|(_, h)| h.clone()).next()).expect("restored");
            assert!(restored.is_paused(), "started by itself");
            if wait {
                restored.wait_until_initialized().await.unwrap();
                assert!(matches!(restored.stats().state, TorrentStatsState::Paused), "ran before its turn");
            }
            let (h, _) = add_or_adopt(&session, &active, &resolved, &params).await.expect("adopt");
            assert!(is_live_soon(&h).await, "its turn came and it didn't start");
            assert!(!h.is_paused());
            session.stop().await;
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_pause_lost_in_a_file_check_is_put_right() {
        let dir = std::env::temp_dir().join(format!("prism-lost-pause-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("dl")).unwrap();
        let session = offline_session(&dir).await;
        let lost_pause = async |name: &str| {
            let bytes = single_file_torrent(name);
            // Which pieces it has, so it gets the quick check.
            let pieces = format!("{}.bitv", crate::torrent_identity(&bytes).unwrap().0);
            std::fs::write(dir.join("session").join(pieces), [0]).unwrap();
            let opts = AddTorrentOptions { overwrite: true, ..Default::default() };
            let added = session.add_torrent(AddTorrent::from_bytes(bytes), Some(opts)).await.expect("add");
            let AddTorrentResponse::Added(_, h) = added else { panic!("not added") };
            session.pause(&h).await.unwrap();
            assert!(is_live_soon(&h).await && h.is_paused(), "precondition: librqbit loses the pause");
            h
        };

        lost_pause("resumed.bin").await;
        let params = params_for(single_file_torrent("resumed.bin"), &dir);
        let (resumed, _) = add_or_adopt(&session, &Arc::default(), &Arc::default(), &params).await.expect("it runs already");
        assert!(!resumed.is_paused());
        assert!(matches!(resumed.stats().state, TorrentStatsState::Live));

        let paused = lost_pause("paused.bin").await;
        repeat_lost_pause(&session, &Arc::default(), "t", &paused).await;
        assert!(paused.is_paused());
        assert!(matches!(paused.stats().state, TorrentStatsState::Paused));

        session.stop().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    // The wait has no time limit, so it has to end with the engine, or every
    // "Restart engine" would leave one behind.
    #[tokio::test]
    async fn waiting_for_a_check_ends_with_the_engine() {
        let dir = std::env::temp_dir().join(format!("prism-check-wait-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("dl")).unwrap();
        let session = offline_session(&dir).await;
        let opts = AddTorrentOptions { overwrite: true, ..Default::default() };
        let bytes = single_file_torrent("checking.bin");
        let added = session.add_torrent(AddTorrent::from_bytes(bytes), Some(opts)).await.expect("add");
        let AddTorrentResponse::Added(_, h) = added else { panic!("not added") };
        // A full check does stop for a pause, and then never ends.
        session.pause(&h).await.unwrap();
        start_after_restore_check(&session, &h);
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(matches!(h.stats().state, TorrentStatsState::Initializing { .. }), "precondition");

        session.stop().await;
        let engine = Arc::downgrade(&session);
        drop((session, h));
        for _ in 0..50 {
            if engine.strong_count() == 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(engine.strong_count(), 0, "a stopped engine is still held");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // Regression (REVIEW 2026-09-28 D-3): a failed or given-up torrent stayed
    // in the session, downloading with no row to show or stop it.
    #[tokio::test]
    async fn a_failed_torrent_leaves_the_session() {
        let dir = std::env::temp_dir().join(format!("prism-d3-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("dl")).unwrap();
        let session = offline_session(&dir).await;
        let added = session
            .add_torrent(
                AddTorrent::from_bytes(single_file_torrent("failed.bin")),
                Some(AddTorrentOptions { overwrite: true, ..Default::default() }),
            )
            .await
            .expect("add");
        let AddTorrentResponse::Added(_, handle) = added else { panic!("not added") };
        leave_session(&session, &handle, "t").await;
        assert_eq!(session.with_torrents(|t| t.count()), 0, "nothing left running");
        session.stop().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    // Regression: a torrent removed from the Library stayed in the persisted
    // session, and librqbit re-created its folder, full of empty files, on
    // every launch.
    #[tokio::test]
    async fn torrents_no_queue_item_wants_leave_the_session_before_it_loads() {
        let dir = std::env::temp_dir().join(format!("prism-orphans-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("dl")).unwrap();

        let wanted = single_file_torrent("wanted.bin");
        let linked = single_file_torrent("linked.bin");
        let orphan = single_file_torrent("orphan.bin");
        let hash = |b: &[u8]| crate::torrent_identity(b).unwrap().0;
        let first = offline_session(&dir).await;
        for (bytes, folder) in [(&wanted, "wanted"), (&linked, "linked"), (&orphan, "orphan")] {
            first
                .add_torrent(
                    AddTorrent::from_bytes(bytes.clone()),
                    Some(AddTorrentOptions {
                        output_folder: Some(dir.join("dl").join(folder).to_string_lossy().into_owned()),
                        overwrite: true,
                        ..Default::default()
                    }),
                )
                .await
                .expect("add");
        }
        first.stop().await;
        drop(first);
        // Removed from the Library, and its folder deleted by hand.
        std::fs::remove_dir_all(dir.join("dl").join("orphan")).unwrap();

        // One item by magnet; one by an http link, known only by its folder.
        let queue = serde_json::json!([
            { "kind": "torrent", "metadata": { "source": { "url": format!("magnet:?xt=urn:btih:{}", hash(&wanted)) } } },
            {
                "kind": "torrent",
                "metadata": { "title": "Linked", "source": { "url": "https://example.com/linked.torrent" } },
                "settings": { "filename": "Linked" },
                "outputFolder": dir.join("dl").join("linked"),
            },
        ]);
        let session_dir = dir.join("session");
        let dropped = prepare_persisted(&session_dir, &|h, f| queue_torrents(queue.as_array().unwrap()).wants(h, f)).unwrap();
        assert_eq!(dropped, vec![hash(&orphan)]);
        assert!(!session_dir.join(format!("{}.torrent", hash(&orphan))).exists());
        assert!(session_dir.join(format!("{}.torrent", hash(&wanted))).exists());

        let second = offline_session(&dir).await;
        let mut restored = second.with_torrents(|t| t.map(|(_, h)| h.info_hash().as_string()).collect::<Vec<_>>());
        restored.sort();
        let mut expected = vec![hash(&wanted), hash(&linked)];
        expected.sort();
        assert_eq!(restored, expected);
        assert!(!dir.join("dl").join("orphan").exists(), "the orphan's folder came back");
        second.stop().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The user's own files: shared from where they are, and nothing the
    /// engine does writes to them, resizes them or deletes them.
    #[tokio::test]
    async fn the_users_own_files_are_only_ever_read() {
        let dir = std::env::temp_dir().join(format!("prism-share-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mine = dir.join("Mine");
        std::fs::create_dir_all(mine.join("empty folder")).unwrap();
        std::fs::write(mine.join("a.bin"), vec![1u8; 40_000]).unwrap();
        std::fs::write(mine.join("b.bin"), vec![2u8; 10]).unwrap();
        let bytes = crate::make_torrent::test_torrent(&mine);
        let (hash, _) = crate::torrent_identity(&bytes).unwrap();
        let session = offline_session(&dir).await;
        let params = AddParams {
            source: TorrentSource::Bytes { key: "k".into(), bytes: bytes.clone(), trackers: vec![] },
            output_dir: dir.to_string_lossy().into_owned(),
            only_files: None,
            download_limit: None,
            peer_limit: None,
            cache_dir: None,
            fallback_name: "Mine".into(),
            claims_file: None,
            users_files: Some(mine.clone()),
            lsd: false,
        };
        let (active, resolved) = (Arc::default(), Arc::default());

        let (h, folder) = add_or_adopt(&session, &active, &resolved, &params).await.expect("add");
        assert_eq!(folder, mine.to_string_lossy());
        h.wait_until_initialized().await.unwrap();
        assert!(h.stats().finished, "whole, so it seeds at once");
        session.delete(TorrentIdOrHash::from(h.id()), true).await.unwrap();
        assert_eq!(std::fs::read(mine.join("a.bin")).unwrap(), vec![1u8; 40_000]);
        assert!(mine.join("b.bin").exists() && mine.join("empty folder").exists(), "deleting left them");

        // Edited, same size: the check fails, and the edit stays.
        std::fs::write(mine.join("b.bin"), vec![3u8; 10]).unwrap();
        let (h, _) = add_or_adopt(&session, &active, &resolved, &params).await.expect("add");
        h.wait_until_initialized().await.unwrap();
        assert!(!h.stats().finished);
        assert_eq!(std::fs::read(mine.join("b.bin")).unwrap(), vec![3u8; 10]);

        // Saved in the session, and dropped before one could load it.
        session.stop().await;
        let dropped = prepare_persisted(&dir.join("session"), &|h, _| h != hash).unwrap();
        assert_eq!(dropped, vec![hash.clone()]);

        // Longer than it was, or gone: refused before the engine opens a thing.
        let session = offline_session(&dir).await;
        std::fs::write(mine.join("b.bin"), vec![2u8; 11]).unwrap();
        assert!(add_or_adopt(&session, &active, &resolved, &params).await.is_err());
        assert_eq!(std::fs::metadata(mine.join("b.bin")).unwrap().len(), 11);
        std::fs::remove_file(mine.join("b.bin")).unwrap();
        assert!(add_or_adopt(&session, &active, &resolved, &params).await.is_err());
        assert!(!mine.join("b.bin").exists(), "not made again");
        session.stop().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// What Prism makes and shares, another client can download, whole.
    #[tokio::test(flavor = "multi_thread")]
    async fn someone_else_can_download_what_is_shared() {
        let dir = std::env::temp_dir().join(format!("prism-swarm-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mine = dir.join("Mine");
        std::fs::create_dir_all(mine.join("sub")).unwrap();
        std::fs::create_dir_all(dir.join("got")).unwrap();
        let data: Vec<u8> = (0..300_000u32).map(|n| (n % 241) as u8).collect();
        std::fs::write(mine.join("a.bin"), &data).unwrap();
        std::fs::write(mine.join("sub").join("b.bin"), &data[..77_777]).unwrap();
        let bytes = crate::make_torrent::test_torrent(&mine);

        let local = |listen: bool| SessionOptions {
            dht: None,
            disable_local_service_discovery: true,
            listen: listen.then(|| ListenerOptions {
                listen_addr: ([127, 0, 0, 1], 0).into(),
                mode: ListenerMode::TcpOnly,
                ..Default::default()
            }),
            ..Default::default()
        };
        let sharer = Session::new_with_opts(dir.clone(), local(true)).await.unwrap();
        let params = AddParams {
            source: TorrentSource::Bytes { key: "k".into(), bytes: bytes.clone(), trackers: vec![] },
            output_dir: dir.to_string_lossy().into_owned(),
            only_files: None,
            download_limit: None,
            peer_limit: None,
            cache_dir: None,
            fallback_name: "Mine".into(),
            claims_file: None,
            users_files: Some(mine.clone()),
            lsd: false,
        };
        let (h, _) = add_or_adopt(&sharer, &Arc::default(), &Arc::default(), &params).await.expect("share");
        h.wait_until_initialized().await.unwrap();

        let other = Session::new_with_opts(dir.join("got"), local(false)).await.unwrap();
        let opts = AddTorrentOptions {
            output_folder: Some(dir.join("got").to_string_lossy().into_owned()),
            initial_peers: Some(vec![sharer.listen_addr().expect("listening")]),
            ..Default::default()
        };
        let AddTorrentResponse::Added(_, got) = other.add_torrent(AddTorrent::from_bytes(bytes), Some(opts)).await.unwrap() else {
            panic!("not added")
        };
        tokio::time::timeout(Duration::from_secs(30), got.wait_until_completed()).await.expect("in time").unwrap();
        assert_eq!(std::fs::read(dir.join("got").join("a.bin")).unwrap(), data);
        assert_eq!(std::fs::read(dir.join("got").join("sub").join("b.bin")).unwrap(), &data[..77_777]);
        other.stop().await;
        sharer.stop().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    // Regression (2.12.0): the engine writes its list of pieces every 16 MiB, so
    // what a slow torrent got since was downloaded again after a restart.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_restart_keeps_the_pieces_got_since_the_engine_last_saved() {
        const PIECE: usize = 32 * 1024;
        const HALF: usize = 20;
        let dir = std::env::temp_dir().join(format!("prism-pieces-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for d in ["whole", "half", "got"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
        }
        let mut data: Vec<u8> = (0..2 * HALF * PIECE).map(|n| (n % 251) as u8).collect();
        std::fs::write(dir.join("whole").join("a.bin"), &data).unwrap();
        let torrent = librqbit::create_torrent(
            &dir.join("whole").join("a.bin"),
            librqbit::CreateTorrentOptions { name: None, trackers: vec![], piece_length: Some(PIECE as u32) },
            &librqbit::spawn_utils::BlockingSpawner::new(1),
        )
        .await
        .expect("torrent");
        let (hash, bytes) = (torrent.info_hash().as_string(), torrent.as_bytes().unwrap());

        // Whoever shares it has only the first half, so the download stops there.
        data[HALF * PIECE..].fill(0);
        std::fs::write(dir.join("half").join("a.bin"), &data).unwrap();
        let options = |listen: bool| SessionOptions {
            dht: None,
            disable_local_service_discovery: true,
            listen: listen.then(|| ListenerOptions {
                listen_addr: ([127, 0, 0, 1], 0).into(),
                mode: ListenerMode::TcpOnly,
                ..Default::default()
            }),
            persistence: (!listen).then(|| SessionPersistenceConfig::Json { folder: Some(dir.join("session")) }),
            fastresume: !listen,
            ..Default::default()
        };
        let into = |folder: &str| Some(dir.join(folder).to_string_lossy().into_owned());
        let sharer = Session::new_with_opts(dir.join("half"), options(true)).await.unwrap();
        let opts = AddTorrentOptions { overwrite: true, output_folder: into("half"), ..Default::default() };
        let shared = sharer.add_torrent(AddTorrent::from_bytes(bytes.clone()), Some(opts)).await.unwrap().into_handle().unwrap();
        shared.wait_until_initialized().await.unwrap();

        let ours = Session::new_with_opts(dir.join("got"), options(false)).await.unwrap();
        let opts = AddTorrentOptions {
            output_folder: into("got"),
            initial_peers: Some(vec![sharer.listen_addr().expect("listening")]),
            ..Default::default()
        };
        let got = ours.add_torrent(AddTorrent::from_bytes(bytes), Some(opts)).await.unwrap().into_handle().unwrap();
        let half = (HALF * PIECE) as u64;
        for _ in 0..300 {
            if got.stats().progress_bytes == half {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(got.stats().progress_bytes, half, "half of it came over");

        let list = dir.join("session").join(format!("{hash}.bitv"));
        let saved = || std::fs::read(&list).unwrap().iter().map(|b| b.count_ones() as usize).sum::<usize>();
        assert_eq!(saved(), 0, "precondition: librqbit hasn't written them down");
        let engine = TorrentManager::new();
        engine.cfg.lock().await.persistence_dir = Some(dir.join("session"));
        *engine.session.lock().await = Some((ours.clone(), Arc::new(Api::new(ours.clone(), None))));
        engine.save_on_exit().await;
        assert_eq!(saved(), HALF, "written as Prism closes");
        std::fs::write(&list, vec![0; std::fs::read(&list).unwrap().len()]).unwrap();
        engine.restart().await;
        assert_eq!(saved(), HALF, "and as the engine restarts");
        sharer.stop().await;
        drop((got, ours));

        let next = Session::new_with_opts(dir.join("got"), options(false)).await.unwrap();
        let restored = next.with_torrents(|t| t.map(|(_, h)| h.clone()).next()).expect("restored");
        restored.wait_until_initialized().await.unwrap();
        assert_eq!(restored.stats().progress_bytes, half, "nothing to download again");
        next.stop().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Two copies of Prism, or Prism and another librqbit program, can both
    /// use the DHT: neither insists on a port or shares a file.
    #[test]
    fn the_dht_shares_no_port_or_file() {
        let dht = dht_config(Some(Path::new("/data/torrent-session")));
        assert_eq!(dht.port, Some(0), "any free one, not the one saved");
        let file = dht.persistence.unwrap().config_filename.unwrap();
        assert_eq!(file, Path::new("/data/torrent-session").join("dht.json"));
    }

    /// A magnet shared on this network is found by asking, with no DHT or
    /// tracker. Needs multicast, which CI machines don't all have.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs a network with multicast"]
    async fn a_magnet_shared_nearby_is_found_by_asking() {
        let dir = std::env::temp_dir().join(format!("prism-nearby-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("got")).unwrap();
        let mine = dir.join("mine.bin");
        std::fs::write(&mine, vec![7u8; 50_000]).unwrap();
        let bytes = crate::make_torrent::test_torrent(&mine);
        let (hash, _) = crate::torrent_identity(&bytes).unwrap();
        let options = || SessionOptions {
            dht: None,
            listen: Some(ListenerOptions { listen_addr: ([0, 0, 0, 0], 0).into(), mode: ListenerMode::TcpOnly, ..Default::default() }),
            ..Default::default()
        };
        let sharer = Session::new_with_opts(dir.clone(), options()).await.unwrap();
        let opts = AddTorrentOptions { overwrite: true, ..Default::default() };
        sharer.add_torrent(AddTorrent::from_bytes(bytes), Some(opts)).await.unwrap();
        tokio::time::sleep(Duration::from_secs(3)).await;

        let other = Session::new_with_opts(dir.join("got"), options()).await.unwrap();
        let magnet = format!("magnet:?xt=urn:btih:{hash}");
        let opts = AddTorrentOptions { list_only: true, ..Default::default() };
        let add = other.add_torrent(AddTorrent::from_url(&magnet), Some(opts));
        let found = tokio::time::timeout(Duration::from_secs(15), lookup(&other, &magnet, true, add)).await;
        assert!(matches!(found, Ok(Ok(AddTorrentResponse::ListOnly(_)))));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
