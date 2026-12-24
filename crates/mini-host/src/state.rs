//! Shared host state: store, event bus, tokens, registries.

use crate::backends::{PtyApi, VaultApi};
use mini_contract::{
    new_id, now_ms, ActivityEvent, Actor, Capability, Context, Event, Grant, InstalledApp, MiniError, MiniResult, WorkerExecutor,
};
use mini_store::{AccountRow, LocalWorkspace, Store, TokenKind, TokenRow};
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU16, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;
use tokio::sync::{broadcast, oneshot};

mod wire;
pub use wire::{WireBus, WireEvent};

pub type S = Arc<HostState>;

pub struct PendingUi {
    pub app_id: String,
    pub tx: oneshot::Sender<MiniResult<Value>>,
}

pub struct PendingReview {
    pub id: String,
    pub bytes: Vec<u8>,
    pub manifest: mini_contract::Manifest,
    pub sha256: String,
    pub scope: mini_contract::Scope,
    pub source: String,
    pub required: bool,
    pub created_at: i64,
    /// The existing install (another publisher or source) this one replaces, when the person asked.
    pub replaces: Option<serde_json::Value>,
    /// Set when this is an update of the installed version: what it adds (updates.rs).
    pub update: Option<crate::updates::UpdateInfo>,
    /// Manual Portal updates recheck this exact install and context on confirmation.
    pub portal_update: Option<crate::updates::PortalUpdateReview>,
}

pub(crate) const FRAME_EVENT: &str = "webview.frame";

/// A `webview.frame`, serialised once for the owning app's event sockets (ws.rs). Frames are large (a whole picture) and
/// come many times a second, so they skip the global bus, whose every subscriber (host tasks, the shell, each socket's
/// revocation watch) would deep-copy each picture only to drop it. Only the owning app's tokens ever see a frame.
pub struct Frame {
    pub app_id: String,
    /// The event as a text socket sends it. Serialised lazily on first text read when `binary` is present,
    /// so binary-only viewers skip the per-frame JSON serialisation of the base64 picture.
    text: std::sync::OnceLock<Option<axum::extract::ws::Utf8Bytes>>,
    /// Kept only when `text` was deferred (moved by value from `send_frame`, zero clone).
    event: Option<Event>,
    /// The same frame in the binary form of [`frame_wire`](crate::engines::chromium::frame_wire), encoded once and shared
    /// by every socket that asked for binary frames (ws.rs, `?frames=binary`). `None` when no such socket was open as
    /// the frame was sent, or when the binary form cannot carry it; those sockets then get `text`, which they also read.
    pub binary: Option<bytes::Bytes>,
}

impl Frame {
    /// Page id carried by this frame. Zero-allocation slice from the `MWF1` binary header (~5 ns),
    /// with fallback to the JSON payload for text-only frames.
    #[inline]
    pub fn page_id(&self) -> Option<&str> {
        if let Some(b) = self.binary.as_ref() {
            const HDR: usize = crate::engines::chromium::frame_wire::HEADER_LEN;
            if b.len() >= HDR && &b[0..4] == crate::engines::chromium::frame_wire::MAGIC {
                let id_len = usize::from(b[6]);
                if id_len > 0 && HDR + id_len <= b.len() {
                    return std::str::from_utf8(&b[HDR..HDR + id_len]).ok();
                }
            }
        }
        self.event.as_ref()?.payload.get("id")?.as_str()
    }

    /// The event serialised as JSON text, computed at most once and shared across text sockets.
    pub fn text(&self) -> Option<axum::extract::ws::Utf8Bytes> {
        self.text
            .get_or_init(|| {
                if let Some(ev) = self.event.as_ref() {
                    return serde_json::to_string(ev).ok().map(Into::into);
                }
                self.binary
                    .as_ref()
                    .and_then(|b| crate::engines::chromium::frame_wire::binary_to_text_event(&self.app_id, b))
                    .map(Into::into)
            })
            .clone()
    }
}

/// Held by an event socket that takes `webview.frame` as binary messages, for as long as it wants frames. While any is
/// held, [`HostState::send_frame`] also encodes each frame in the binary form; with none, nothing is encoded.
pub(crate) struct BinaryFrames(Arc<AtomicUsize>);

impl Drop for BinaryFrames {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

/// The settings cache: the store revision it was read at, and the settings.
type CachedSettings = Option<(u64, Arc<serde_json::Map<String, Value>>)>;
/// The rules cache: the store revision it was read at, the pre-indexed rules, and when the earliest one expires.
type CachedRules = Option<(u64, Arc<crate::rule_index::RuleIndex>, Option<i64>)>;

/// Cached immutable app asset file in RAM (`version~sha256` packages only).
#[derive(Clone)]
pub struct CachedAppFile {
    pub bytes: axum::body::Bytes,
    pub etag: Arc<str>,
    pub ctype: Arc<str>,
    pub gz: Option<axum::body::Bytes>,
    /// Pre-stamped HTML (with versioned `/shared/v1/kit.css?v=...`) and its pre-gzipped bytes, computed once per process.
    pub stamped_bytes: Option<axum::body::Bytes>,
    pub stamped_gz: Option<axum::body::Bytes>,
    pub last_used: u64,
}

impl CachedAppFile {
    pub fn mem_bytes(&self) -> usize {
        self.bytes
            .len()
            .saturating_add(self.gz.as_ref().map_or(0, |g| g.len()))
            .saturating_add(self.stamped_bytes.as_ref().map_or(0, |b| b.len()))
            .saturating_add(self.stamped_gz.as_ref().map_or(0, |g| g.len()))
    }
}

/// Bounded in-memory LRU cache of immutable app asset files (evicts least-recently-used entries when over budget).
#[derive(Default)]
pub struct AppFileCache {
    pub rev: u64,
    pub tick: u64,
    pub total_bytes: usize,
    pub entries: HashMap<(String, String, String), CachedAppFile>,
}

impl AppFileCache {
    pub fn next_tick(&mut self) -> u64 {
        self.tick = self.tick.wrapping_add(1);
        self.tick
    }

    pub fn insert_lru(&mut self, rev: u64, key: (String, String, String), mut entry: CachedAppFile) {
        if self.rev != rev {
            self.rev = rev;
            self.total_bytes = 0;
            self.entries.clear();
        }
        if let Some(old) = self.entries.remove(&key) {
            self.total_bytes = self.total_bytes.saturating_sub(old.mem_bytes());
        }
        let add = entry.mem_bytes();
        while self.total_bytes.saturating_add(add) > APP_FILE_CACHE_MAX_BYTES && !self.entries.is_empty() {
            let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, v)| v.last_used)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            if let Some(removed) = self.entries.remove(&oldest) {
                self.total_bytes = self.total_bytes.saturating_sub(removed.mem_bytes());
            }
        }
        entry.last_used = self.next_tick();
        self.total_bytes = self.total_bytes.saturating_add(add);
        self.entries.insert(key, entry);
    }

    fn evict_other(&mut self, keep: &(String, String, String)) {
        while self.total_bytes > APP_FILE_CACHE_MAX_BYTES && self.entries.len() > 1 {
            let Some(oldest) = self
                .entries
                .iter()
                .filter(|(k, _)| *k != keep)
                .min_by_key(|(_, v)| v.last_used)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            if let Some(removed) = self.entries.remove(&oldest) {
                self.total_bytes = self.total_bytes.saturating_sub(removed.mem_bytes());
            }
        }
    }

    pub fn attach_gz(&mut self, rev: u64, key: &(String, String, String), gz: axum::body::Bytes) {
        if self.rev != rev {
            return;
        }
        if let Some(slot) = self.entries.get_mut(key) {
            if slot.gz.is_none() {
                let gz_len = gz.len();
                slot.gz = Some(gz);
                self.total_bytes = self.total_bytes.saturating_add(gz_len);
            }
        }
        self.evict_other(key);
    }

    pub fn attach_stamped(
        &mut self,
        rev: u64,
        key: &(String, String, String),
        stamped_bytes: axum::body::Bytes,
        stamped_gz: Option<axum::body::Bytes>,
    ) {
        if self.rev != rev {
            return;
        }
        if let Some(slot) = self.entries.get_mut(key) {
            if slot.stamped_bytes.is_none() {
                self.total_bytes = self.total_bytes.saturating_add(stamped_bytes.len());
                slot.stamped_bytes = Some(stamped_bytes);
            }
            if slot.stamped_gz.is_none() {
                if let Some(gz) = stamped_gz {
                    self.total_bytes = self.total_bytes.saturating_add(gz.len());
                    slot.stamped_gz = Some(gz);
                }
            }
        }
        self.evict_other(key);
    }
}

pub const APP_FILE_CACHE_MAX_BYTES: usize = 32 * 1024 * 1024;
pub const APP_FILE_CACHE_MAX_ITEM: usize = 4 * 1024 * 1024;

/// How many contexts keep an [`ActionIndex`] at once (the oldest goes first).
pub const ACTION_INDEX_CONTEXTS: usize = 8;

/// Fast word-at-a-time non-cryptographic hasher for internal bounded host caches (`ActionIndex`, `RuleIndex`, `HostCaches`).
#[derive(Default)]
pub struct FxHasher(u64);

const FX_K: u64 = 0x517cc1b727220a95;

impl FxHasher {
    #[inline]
    fn mix_u64(&mut self, word: u64) {
        self.0 = (self.0.rotate_left(5) ^ word).wrapping_mul(FX_K);
    }
}

impl std::hash::Hasher for FxHasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let (chunks, rem) = bytes.as_chunks::<8>();
        for &chunk in chunks {
            self.mix_u64(u64::from_ne_bytes(chunk));
        }
        if !rem.is_empty() {
            let mut tail = [0u8; 8];
            tail[..rem.len()].copy_from_slice(rem);
            self.mix_u64(u64::from_ne_bytes(tail));
        }
    }
    #[inline]
    fn write_u8(&mut self, i: u8) {
        self.mix_u64(u64::from(i));
    }
    #[inline]
    fn write_usize(&mut self, i: usize) {
        self.mix_u64(i as u64);
    }
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}

pub type FxHashMap<K, V> = HashMap<K, V, std::hash::BuildHasherDefault<FxHasher>>;

/// Who answers an action id in one context ([`ActionIndex`]): indexes into [`ActionIndex::apps`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ActionSlot {
    /// The app and the position of the action in its manifest.
    One(usize, usize),
    /// The first two visible apps that declare it, in visible order: nothing runs.
    Conflict(usize, usize),
}

/// `dispatch::find_action`'s answers for one context: every action id the enabled visible apps declare there. Built from one
/// [`HostState::cached_apps`] list and held with it, so it is stale as soon as that list is replaced: every app write (install,
/// update, uninstall, enable/disable, the namespace quarantine) bumps the store's app revision, which replaces the list.
pub struct ActionIndex {
    pub apps: Arc<Vec<InstalledApp>>,
    /// The context fields visibility reads (`apps::scope_in_context`).
    pub workspace: String,
    pub project: Option<String>,
    pub org: Option<String>,
    pub actions: FxHashMap<String, ActionSlot>,
}

impl ActionIndex {
    /// Run [`crate::apps::visible_indices`] (the scope-winner and namespace rules) once and record each enabled winner's actions.
    fn build(apps: Arc<Vec<InstalledApp>>, ctx: &Context) -> Self {
        let mut actions: FxHashMap<String, ActionSlot> = FxHashMap::default();
        for (i, enabled) in crate::apps::visible_indices(&apps, ctx) {
            if !enabled {
                continue;
            }
            for (k, def) in apps[i].manifest.actions.iter().enumerate() {
                match actions.get_mut(def.id.as_str()) {
                    None => {
                        actions.insert(def.id.clone(), ActionSlot::One(i, k));
                    }
                    // A second app declares it; an id repeated in one manifest is answered by its first entry (`Manifest::action`).
                    Some(slot) => {
                        if let ActionSlot::One(first, _) = *slot {
                            if first != i {
                                *slot = ActionSlot::Conflict(first, i);
                            }
                        }
                    }
                }
            }
        }
        ActionIndex { apps, workspace: ctx.workspace.clone(), project: ctx.project.clone(), org: ctx.org.clone(), actions }
    }

    fn is_for(&self, apps: &Arc<Vec<InstalledApp>>, ctx: &Context) -> bool {
        Arc::ptr_eq(&self.apps, apps) && self.workspace == ctx.workspace && self.project == ctx.project && self.org == ctx.org
    }
}

/// Zero-allocation lookup key for two-string cache maps (`grants`).
pub(crate) trait StrPairRef {
    fn pair(&self) -> (&str, &str);
}
impl std::hash::Hash for dyn StrPairRef + '_ {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        let (a, b) = self.pair();
        a.hash(state);
        0xffu8.hash(state);
        b.hash(state);
    }
}
impl PartialEq for dyn StrPairRef + '_ {
    fn eq(&self, other: &Self) -> bool {
        self.pair() == other.pair()
    }
}
impl Eq for dyn StrPairRef + '_ {}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct StrPairKey(pub(crate) Box<str>, pub(crate) Box<str>);
impl StrPairRef for StrPairKey {
    #[inline]
    fn pair(&self) -> (&str, &str) {
        (&self.0, &self.1)
    }
}
impl std::hash::Hash for StrPairKey {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        (self as &dyn StrPairRef).hash(state);
    }
}
impl<'a> std::borrow::Borrow<dyn StrPairRef + 'a> for StrPairKey {
    #[inline]
    fn borrow(&self) -> &(dyn StrPairRef + 'a) {
        self
    }
}
pub(crate) struct StrPairLookup<'a>(pub(crate) &'a str, pub(crate) &'a str);
impl StrPairRef for StrPairLookup<'_> {
    #[inline]
    fn pair(&self) -> (&str, &str) {
        (self.0, self.1)
    }
}

/// Zero-allocation lookup key for `visible_apps` cache (`(app_id, workspace, project, org)`).
pub(crate) trait VisibleAppKeyRef {
    fn tuple(&self) -> (&str, &str, Option<&str>, Option<&str>);
}
impl std::hash::Hash for dyn VisibleAppKeyRef + '_ {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        let (id, ws, proj, org) = self.tuple();
        id.hash(state);
        0xffu8.hash(state);
        ws.hash(state);
        0xffu8.hash(state);
        proj.hash(state);
        0xffu8.hash(state);
        org.hash(state);
    }
}
impl PartialEq for dyn VisibleAppKeyRef + '_ {
    fn eq(&self, other: &Self) -> bool {
        self.tuple() == other.tuple()
    }
}
impl Eq for dyn VisibleAppKeyRef + '_ {}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct VisibleAppKey {
    pub(crate) id: Box<str>,
    pub(crate) workspace: Box<str>,
    pub(crate) project: Option<Box<str>>,
    pub(crate) org: Option<Box<str>>,
}
impl VisibleAppKeyRef for VisibleAppKey {
    #[inline]
    fn tuple(&self) -> (&str, &str, Option<&str>, Option<&str>) {
        (&self.id, &self.workspace, self.project.as_deref(), self.org.as_deref())
    }
}
impl std::hash::Hash for VisibleAppKey {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        (self as &dyn VisibleAppKeyRef).hash(state);
    }
}
impl<'a> std::borrow::Borrow<dyn VisibleAppKeyRef + 'a> for VisibleAppKey {
    #[inline]
    fn borrow(&self) -> &(dyn VisibleAppKeyRef + 'a) {
        self
    }
}
pub(crate) struct VisibleAppLookup<'a>(pub(crate) &'a str, pub(crate) &'a str, pub(crate) Option<&'a str>, pub(crate) Option<&'a str>);
impl VisibleAppKeyRef for VisibleAppLookup<'_> {
    #[inline]
    fn tuple(&self) -> (&str, &str, Option<&str>, Option<&str>) {
        (self.0, self.1, self.2, self.3)
    }
}

/// Versioned in-memory read-through caches on `HostState`, automatically invalidated by `Store`'s atomic revision counters.
#[derive(Default)]
pub struct HostCaches {
    pub(crate) patches: RwLock<HashMap<String, crate::apps::dev_patch::Patch>>,
    pub apps: RwLock<Option<(u64, Arc<Vec<InstalledApp>>)>>,
    /// Per-context action lookups over `apps` (at most [`ACTION_INDEX_CONTEXTS`]), see [`HostState::action_index`].
    pub action_index: RwLock<Vec<Arc<ActionIndex>>>,
    pub settings: RwLock<CachedSettings>,
    pub active: RwLock<Option<(u64, Context)>>,
    pub rules: RwLock<CachedRules>,
    #[allow(clippy::type_complexity)]
    pub(crate) grants: RwLock<(u64, FxHashMap<StrPairKey, (Arc<Vec<Grant>>, Option<i64>)>)>,
    pub tokens: crate::token_cache::TokenCache,
    pub agent_touch: Mutex<HashMap<String, Instant>>,
    /// `(caller, idempotency key)` of every keyed call running in this host process (receipts.rs).
    pub invokes_in_flight: Mutex<HashSet<(String, String)>>,
    /// `(app_revision, (app_id, version) -> (canonical_root, csp_header, sha256, is_dev))`
    #[allow(clippy::type_complexity)]
    pub app_assets: RwLock<(u64, HashMap<(String, String), (PathBuf, String, String, bool)>)>,
    pub app_files: RwLock<AppFileCache>,
    /// Keyed by `(store workspace revision, workspaces_forgotten)`.
    #[allow(clippy::type_complexity)]
    pub workspaces: RwLock<Option<((u64, u64), Arc<Vec<LocalWorkspace>>)>>,
    /// Bumped by [`HostState::forget_cached_workspaces`] after a write the store's revision does not count.
    pub workspaces_forgotten: std::sync::atomic::AtomicU64,
    pub accounts: RwLock<Option<(u64, Arc<Vec<AccountRow>>)>>,
    pub data_versions: RwLock<(u64, FxHashMap<String, u32>)>,
    pub app_settings: RwLock<(u64, FxHashMap<String, Arc<Value>>)>,
    #[allow(clippy::type_complexity)]
    pub icons: RwLock<(u64, HashMap<String, (axum::body::Bytes, Arc<str>)>)>,
    /// Per-(app_id, workspace) in-memory sidebar entries cache with coalesced SQLite write-behind.
    pub sidebar: Mutex<HashMap<(String, String), crate::sidebar::SidebarBucket>>,
    /// This host's id on bot claims (`botwork::host_id`): made once, never changed.
    pub bot_host_id: std::sync::OnceLock<String>,
    /// What a pause of background work passed over (botwork.rs). One host's own: another in the same process has its own pauses.
    pub(crate) bot_held: std::sync::Mutex<crate::botwork::Held>,
    /// Bounded SWR cache of per-account portal catalog entries: `(account_id, path) -> (fetched_at, entries)`.
    #[allow(clippy::type_complexity)]
    pub portal_catalog: RwLock<HashMap<(String, String), (Instant, Vec<Value>)>>,
    /// Keys currently undergoing background SWR refresh (deduplicates concurrent portal fetches).
    pub portal_catalog_refreshing: Mutex<HashSet<(String, String)>>,
    /// Monotonic generation bumped whenever `portal_catalog` changes or is invalidated.
    pub portal_catalog_gen: std::sync::atomic::AtomicU64,
    /// Pre-serialized and pre-gzipped `/api/v1/catalog` body (`?swr=1` / `?local=1`) keyed by mode + context + revisions.
    pub catalog_swr_body: RwLock<Option<CachedCatalogBody>>,
    /// `(app_revision, (app_id, workspace, project, org) -> visible Arc<InstalledApp>)` — eliminates
    /// deep-cloning 80–135 KB manifests and per-lookup key String allocations on every capability call.
    #[allow(clippy::type_complexity)]
    pub(crate) visible_apps: RwLock<(u64, FxHashMap<VisibleAppKey, Option<Arc<InstalledApp>>>)>,
    /// `(kv_leash_flagged_revision, task -> flagged)` — O(1) check in `leash::run_flagged`.
    pub leash_flagged: RwLock<(u64, FxHashMap<String, bool>)>,
    /// `(leash_revision, (line_id, task) -> flagged_when_counted)` — skips 500-row SQLite scan in `leash::note_use`.
    #[allow(clippy::type_complexity)]
    pub leash_counted: RwLock<(u64, FxHashMap<(String, String), bool>)>,
    /// `((kv_core_revision, account_revision), (account, org) -> Arc<policy::Effective>)` — avoids deep-cloning org policy JSON on every agent dispatch.
    #[allow(clippy::type_complexity)]
    pub effective_policy: RwLock<((u64, u64), FxHashMap<(String, String), Arc<crate::policy::Effective>>)>,
}

pub struct CachedCatalogBody {
    pub key: String,
    pub at: Instant,
    pub etag: String,
    pub raw: axum::body::Bytes,
    pub gz: Option<axum::body::Bytes>,
}

pub struct HostState {
    /// This state's own `Arc`, for code reached through `&HostState` that must hand an owned `S` on (the data migration of an
    /// update gives the worker a `HostEnv`, Task 13). Set once at construction; upgrading fails only while the host shuts down.
    pub me: std::sync::Weak<HostState>,
    pub store: Arc<Store>,
    /// Keyring, lock state and the migration of sealed data (protect.rs).
    pub protection: Arc<crate::protect::DataProtection>,
    pub profile: PathBuf,
    pub local_portal: crate::local_portal::LocalPortal,
    /// The always-on portal behind personal workspaces; `None` unless the builder asked for one.
    pub personal_portal: Option<crate::local_portal::LocalPortal>,
    pub relay: Arc<crate::relay::Relay>,
    /// Chat channels to Mini's agent (channels/): adapters, accounts and pairing.
    pub channels: Arc<crate::channels::Channels>,
    pub model_discovery_targets: Vec<crate::model_discovery::Runtime>,
    /// Auto-register detected coding agents (see `agent_autoreg`).
    pub detect_agents: bool,
    pub port: AtomicU16,
    /// Local app file grants belong to the host that issued them.
    pub(crate) app_file_grants: Mutex<crate::grants::Grants<()>>,
    pub dev: bool,
    pub role: String,
    pub(crate) desktop_capabilities: std::sync::OnceLock<std::sync::Weak<dyn mini_contract::desktop_capabilities::Provider>>,
    pub started: Instant,
    /// Host events, each wrapped once by [`HostState::emit`]: a subscriber's receive bumps a count instead of copying the event.
    pub events: broadcast::Sender<Arc<Event>>,
    /// `webview.frame` events, which [`HostState::emit`] keeps off `events` (see [`Frame`]).
    pub frames: broadcast::Sender<Arc<Frame>>,
    /// How many event sockets take frames as binary messages now ([`BinaryFrames`], [`HostState::binary_frames`]).
    pub(crate) binary_frame_sockets: Arc<AtomicUsize>,
    /// The same events as `events`, for the event sockets (ws.rs): serialised once per audience, with high-rate keyed
    /// updates (titles, progress) coalesced to one per key per frame (see [`WireBus`]). Host tasks keep reading `events`.
    pub wire: WireBus,
    /// The engine whose pages send `frames`, asked for their newest when a socket lost some ([`HostState::frames_after_lag`]).
    pub frame_source: std::sync::OnceLock<std::sync::Weak<crate::engines::chromium::Chromium>>,
    /// Finished downloads the person may keep a copy of in the workspace's folder (engines/kept_downloads.rs).
    pub kept_downloads: crate::engines::kept_downloads::KeptDownloads,
    /// Helpers apps keep running (service.rs).
    pub services: Arc<crate::service::Services>,
    /// Ids of requests that changed status (decided or expired).
    pub decided: broadcast::Sender<String>,
    pub caps: HashMap<String, Arc<dyn Capability>>,
    pub worker: Option<Arc<dyn WorkerExecutor>>,
    pub vault: Option<Arc<dyn VaultApi>>,
    pub pty: Option<Arc<dyn PtyApi>>,
    pub ui_pending: Mutex<HashMap<String, PendingUi>>,
    pub reviews: Mutex<HashMap<String, PendingReview>>,
    pub ended_tasks: Mutex<HashSet<String>>,
    /// Apps whose stored data is being moved to a new version or put back (Task 13): other writes to it are refused meanwhile.
    pub moving: crate::apps::migrate::Moving,
    /// The changes agent runs listed first, and what the person's one yes to each list still covers (together.rs).
    pub together: crate::together::Lists,
    /// Sessions apps publish with `notify/sessions` (chats, runs, anything with a view to reopen): app id → rows. In memory only: a
    /// session is a thing that is happening now, and an app republishes when it starts.
    pub app_sessions: Mutex<HashMap<String, Vec<Value>>>,
    /// `net.fetch` questions waiting for the person, so requests sent at once share one card (net_ask.rs).
    pub net_asks: crate::net_ask::Queues,
    /// Task id → owner (`app:<id>` or `external:<agentId>`), first agentic user wins (CR: endTask).
    pub task_owners: Mutex<HashMap<String, String>>,
    /// MCP sessions of external agents (guests, TRUST-HOST.md Part 5): session id (the invocation `task`) → when the host first
    /// saw it (ms epoch). In memory only; the ledger and the guest card show it as the session's timer.
    pub guest_sessions: Mutex<HashMap<String, i64>>,
    /// Labs "Stain": the address-like tokens agent runs read on web pages, per run, with the site (stain_origins.rs). In
    /// memory only, bounded, a day long.
    pub stain_origins: Mutex<crate::stain_origins::Index>,
    /// The names behind the ids an agent acts on, for the words of its approval cards (item_names.rs). In memory only, bounded.
    pub item_names: Mutex<crate::item_names::Index>,
    /// ACP agents kept for the next turn of their conversations (acp_session.rs).
    pub(crate) acp_sessions: crate::acp_session::Sessions,
    pub shell_token: String,
    pub cli_token: String,
    pub ui_dir: Option<PathBuf>,
    /// Published org policy and team skills of the connected portals (orgdata.rs).
    pub org_cache: Mutex<crate::orgdata::OrgCache>,
    /// `portal.api` GET answers kept for the callers that asked with `maxAgeMs` (portal_reads.rs).
    pub portal_reads: Mutex<crate::portal_reads::PortalReads>,
    /// Who a team's people are heard from right now (people_here.rs).
    pub(crate) people_here: Mutex<crate::people_here::PeopleHere>,
    /// When the current activity-row window of each app's reads of another app's action started (dispatch.rs, CR KI3).
    pub cross_reads: Mutex<std::collections::HashMap<String, i64>>,
    /// When the last logged round of each app's own action that found nothing to do was (dispatch.rs `idle_round_again`).
    pub idle_rounds: Mutex<std::collections::HashMap<String, i64>>,
    /// MCP servers the host uses as a client (mcp_client.rs).
    pub mcp: Arc<crate::mcp_client::McpHub>,
    /// Background Mini: the pause, what the desktop reported, requests to show a window (background.rs).
    pub background: crate::background::Shared,
    /// The link clicked outside Mini that waits for the shell (links.rs).
    pub links: crate::links::Inbox,
    /// The lightweight widget runtime: data, watchers and budgets of every widget on screen (widgetrt.rs).
    pub widgets: crate::widgetrt::Hub,
    /// Services and background tasks: triggers, runs, budgets (bgwork.rs).
    pub bgwork: crate::bgwork::Hub,
    /// The folders whose new files start a schedule (schedule/watching.rs).
    pub watching: crate::schedule::Watching,
    /// Proactive top-bar activities: rate limits and what is live (proactive.rs, AK18).
    pub proactive: crate::proactive::Hub,
    /// The live entries that are up, for a shell that starts or comes back (live_entries.rs).
    pub live_entries: crate::live_entries::Hub,
    /// Remote control plane, shell mirror and mobile/relay pairing (`dev.mini.remote`, remote.rs).
    pub remote: crate::remote::Hub,
    pub event_sync_started: std::sync::atomic::AtomicBool,
    pub watching_orgs: Mutex<HashSet<(String, String)>>,
    pub token_changed: tokio::sync::Notify,
    pub caches: HostCaches,
}

impl Drop for HostState {
    fn drop(&mut self) {
        crate::sidebar::flush_all_dirty(self);
    }
}

pub fn random_token(prefix: &str) -> String {
    let mut b = [0u8; 32];
    rand::rng().fill_bytes(&mut b);
    format!("{prefix}_{}", hex::encode(b))
}

#[inline]
pub fn hash_token_bytes(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

pub fn hash_token(token: &str) -> String {
    hex::encode(hash_token_bytes(token))
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

impl HostState {
    /// This state as an owned `S`; `None` only while the host is being dropped.
    pub fn arc(&self) -> Option<S> {
        self.me.upgrade()
    }

    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    pub fn set_port(&self, p: u16) {
        self.port.store(p, Ordering::Relaxed)
    }

    pub fn emit(&self, mut event: Event) {
        if event.kind == FRAME_EVENT {
            self.send_frame(event);
            return;
        }
        // Before anyone hears of it, so an app that presses at once finds its download known.
        if event.kind == "webview.event" {
            self.kept_downloads.note(&mut event);
        }
        if matches!(
            event.kind.as_str(),
            "relay.status" | "relay.sessions" | "relay.sessions.changed" | "apps.changed" | "agents.changed"
        ) {
            self.token_changed.notify_waiters();
        }
        // Before it is sent, so whoever hears of a change finds it in the list too; and also when nobody listens.
        self.live_entries.hear(&event);
        let has_wire = self.wire.has_receivers();
        let has_events = self.events.receiver_count() > 0;
        if !has_wire && !has_events {
            return;
        }
        let event = Arc::new(event);
        if has_wire && has_events {
            self.wire.publish(event.clone());
            let _ = self.events.send(event);
        } else if has_wire {
            self.wire.publish(event);
        } else {
            let _ = self.events.send(event);
        }
    }

    /// Encode a `webview.frame` event outside any page-table lock so base64 decoding and wire packing never block other tabs.
    pub(crate) fn encode_frame(&self, event: Event) -> Option<Arc<Frame>> {
        // Nobody is listening: not even the serialisation is needed. A frame without an owner has no app to go to.
        if self.frames.receiver_count() == 0 {
            return None;
        }
        let app_id = event.app_id.clone()?;
        // Encoded once here, for every binary socket of the app to share; skipped while there is none.
        let binary = (self.binary_frame_sockets.load(Ordering::Relaxed) > 0)
            .then(|| crate::engines::chromium::frame_wire::encode_fields(&event.payload))
            .flatten()
            .map(bytes::Bytes::from);
        let text = std::sync::OnceLock::new();
        let kept_event = if binary.is_some() {
            // Defer JSON serialisation until a text socket actually asks for it.
            Some(event)
        } else {
            let Ok(s) = serde_json::to_string(&event) else { return None };
            let _ = text.set(Some(s.into()));
            None
        };
        Some(Arc::new(Frame { app_id, text, event: kept_event, binary }))
    }

    /// Wrap an already-encoded binary `MWF1` frame with zero JSON AST allocation or base64 retention.
    /// Legacy text sockets still work via lazy reconstruction in [`Frame::text`].
    pub(crate) fn encode_binary_frame(&self, app_id: &str, binary: bytes::Bytes) -> Option<Arc<Frame>> {
        if self.frames.receiver_count() == 0 {
            return None;
        }
        Some(Arc::new(Frame {
            app_id: app_id.to_owned(),
            text: std::sync::OnceLock::new(),
            event: None,
            binary: Some(binary),
        }))
    }

    /// Whether any event socket is currently subscribed to frames.
    #[inline]
    pub(crate) fn has_frame_receivers(&self) -> bool {
        self.frames.receiver_count() > 0
    }

    /// Publish an already-encoded frame onto the broadcast channel (fast O(1) send safe inside a short critical section).
    pub(crate) fn publish_frame(&self, frame: Arc<Frame>) -> Option<Arc<Frame>> {
        self.frames.send(frame.clone()).ok().map(|_| frame)
    }

    /// Send a `webview.frame` to its app's event sockets: the frame as sent, `None` when it went nowhere.
    pub(crate) fn send_frame(&self, event: Event) -> Option<Arc<Frame>> {
        let frame = self.encode_frame(event)?;
        self.publish_frame(frame)
    }

    /// Count an event socket that takes frames as binary messages until the returned guard is dropped.
    pub(crate) fn binary_frames(&self) -> BinaryFrames {
        self.binary_frame_sockets.fetch_add(1, Ordering::Relaxed);
        BinaryFrames(self.binary_frame_sockets.clone())
    }

    /// An event socket of `app_id` fell behind `frames` (`rx`) and lost some. Returns the newest frame of each of the app's
    /// pages, to send in their place, with `rx` moved past every frame sent before them (see
    /// [`Chromium::latest_frames`](crate::engines::chromium::Chromium::latest_frames)). With no engine, nothing.
    pub fn frames_after_lag(&self, app_id: &str, rx: &mut broadcast::Receiver<Arc<Frame>>) -> Vec<Arc<Frame>> {
        self.frame_source.get().and_then(std::sync::Weak::upgrade).map(|source| source.latest_frames(app_id, rx)).unwrap_or_default()
    }

    /// Mint a token, store only its hash.
    pub fn mint_token(
        &self,
        kind: TokenKind,
        app_id: Option<&str>,
        agent_id: Option<&str>,
        meta: Value,
        ttl_ms: Option<i64>,
    ) -> MiniResult<(String, Option<i64>)> {
        self.mint_token_until(kind, app_id, agent_id, meta, ttl_ms.map(|t| now_ms() + t))
    }

    /// Like `mint_token`, but with an absolute expiry (epoch ms). A token bounded by another token's expiry must be
    /// minted with that bound, not with a TTL worked out from it: the clock moves between the two reads.
    pub fn mint_token_until(
        &self,
        kind: TokenKind,
        app_id: Option<&str>,
        agent_id: Option<&str>,
        meta: Value,
        expires_at: Option<i64>,
    ) -> MiniResult<(String, Option<i64>)> {
        let prefix = match kind {
            TokenKind::Shell => "msh",
            TokenKind::App => "mapp",
            TokenKind::AgentRun => "mrun",
            TokenKind::External => "mext",
            TokenKind::Cli => "mcli",
        };
        let token = random_token(prefix);
        self.store.token_insert(&TokenRow {
            hash: hash_token(&token),
            kind,
            app_id: app_id.map(Into::into),
            agent_id: agent_id.map(Into::into),
            meta,
            created_at: now_ms(),
            expires_at,
        })?;
        Ok((token, expires_at))
    }

    pub fn activity(&self, ev: ActivityEvent) {
        if let Err(e) = self.store.activity_insert(&ev) {
            tracing::warn!(error = %e, "could not write activity");
            return;
        }
        let mut event = Event::new("activity.appended", json!({ "activity": ev }));
        if let Actor::App { app_id } = &ev.actor {
            // app-originated rows are still visible to the shell; tag for filtering.
            event.payload.insert("appId".into(), Value::String(app_id.clone()));
        }
        self.emit(event);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn log(
        &self,
        actor: &Actor,
        app_id: Option<&str>,
        kind: &str,
        action: Option<&str>,
        summary: impl Into<String>,
        result: &str,
        detail: Value,
        task: Option<&str>,
        context: Option<&Context>,
    ) {
        self.activity(ActivityEvent {
            id: new_id("act"),
            at: now_ms(),
            actor: actor.clone(),
            app_id: app_id.map(Into::into),
            kind: kind.into(),
            action: action.map(Into::into),
            summary: summary.into(),
            result: result.into(),
            detail,
            task: task.map(Into::into),
            context: context.cloned(),
        });
    }

    /// Cached full app list, invalidated automatically on any app mutation in `Store`.
    pub fn cached_apps(&self) -> MiniResult<Arc<Vec<InstalledApp>>> {
        let rev = self.store.app_revision();
        if let Ok(g) = self.caches.apps.read() {
            if let Some((r, ref list)) = *g {
                if r == rev {
                    return Ok(list.clone());
                }
            }
        }
        let mut apps = self.store.app_list()?;
        for app in &mut apps {
            if app.enabled && crate::apps::legacy_package_mismatch(self, app) {
                app.enabled = false;
            }
        }
        if self.dev {
            let patches = self.caches.patches.read().unwrap_or_else(|e| e.into_inner());
            for app in &mut apps {
                if let Some(patch) = patches.get(&app.id) {
                    patch.apply(app);
                }
            }
        }
        let list = Arc::new(apps);
        if let Ok(mut g) = self.caches.apps.write() {
            *g = Some((rev, list.clone()));
        }
        Ok(list)
    }

    /// The [`ActionIndex`] of `ctx` over the current [`cached_apps`](Self::cached_apps) list, built on first use and whenever that
    /// list was replaced. A hit allocates nothing.
    pub fn action_index(&self, ctx: &Context) -> MiniResult<Arc<ActionIndex>> {
        let apps = self.cached_apps()?;
        if let Ok(g) = self.caches.action_index.read() {
            if let Some(hit) = g.iter().find(|ix| ix.is_for(&apps, ctx)) {
                return Ok(hit.clone());
            }
        }
        let index = Arc::new(ActionIndex::build(apps.clone(), ctx));
        if let Ok(mut g) = self.caches.action_index.write() {
            // Indexes of an older list are dead; so is another build of this context that raced this one.
            g.retain(|ix| Arc::ptr_eq(&ix.apps, &apps) && !ix.is_for(&apps, ctx));
            if g.len() >= ACTION_INDEX_CONTEXTS {
                g.remove(0);
            }
            g.push(index.clone());
        }
        Ok(index)
    }

    /// Cached core settings map, invalidated automatically on any setting mutation in `Store`.
    pub fn cached_settings(&self) -> MiniResult<Arc<serde_json::Map<String, Value>>> {
        let rev = self.store.settings_revision();
        if let Ok(g) = self.caches.settings.read() {
            if let Some((r, ref map)) = *g {
                if r == rev {
                    return Ok(map.clone());
                }
            }
        }
        let map = Arc::new(self.store.settings_all()?);
        if let Ok(mut g) = self.caches.settings.write() {
            *g = Some((rev, map.clone()));
        }
        Ok(map)
    }

    pub fn setting_cached(&self, key: &str) -> MiniResult<Option<Value>> {
        Ok(self.cached_settings()?.get(key).cloned())
    }

    /// Drops the cached workspace list after a write that bypasses `Store`'s workspace revision (a backup restore
    /// inserts its workspaces in its own transaction).
    pub fn forget_cached_workspaces(&self) {
        self.caches.workspaces_forgotten.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }

    /// Cached local workspaces list, invalidated automatically on any workspace mutation in `Store`.
    pub fn cached_workspaces(&self) -> MiniResult<Arc<Vec<LocalWorkspace>>> {
        // The host's own count is read first, so a list read across a `forget` is stored under the old key and missed.
        let forgotten = self.caches.workspaces_forgotten.load(std::sync::atomic::Ordering::SeqCst);
        let rev = (self.store.workspace_revision(), forgotten);
        if let Ok(g) = self.caches.workspaces.read() {
            if let Some((r, ref list)) = *g {
                if r == rev {
                    return Ok(list.clone());
                }
            }
        }
        let list = Arc::new(self.store.workspace_list()?);
        if let Ok(mut g) = self.caches.workspaces.write() {
            *g = Some((rev, list.clone()));
        }
        Ok(list)
    }

    pub fn cached_workspace(&self, id: &str) -> MiniResult<Option<LocalWorkspace>> {
        Ok(self.cached_workspaces()?.iter().find(|w| w.id == id).cloned())
    }

    /// Cached portal accounts list, invalidated automatically on any account mutation in `Store`.
    pub fn cached_accounts(&self) -> MiniResult<Arc<Vec<AccountRow>>> {
        let rev = self.store.account_revision();
        if let Ok(g) = self.caches.accounts.read() {
            if let Some((r, ref list)) = *g {
                if r == rev {
                    return Ok(list.clone());
                }
            }
        }
        let list = Arc::new(self.store.account_list()?);
        if let Ok(mut g) = self.caches.accounts.write() {
            *g = Some((rev, list.clone()));
        }
        Ok(list)
    }

    pub fn cached_account(&self, id: &str) -> MiniResult<Option<AccountRow>> {
        Ok(self.cached_accounts()?.iter().find(|a| a.id == id).cloned())
    }

    /// Cached `core:data-version` per app_id (0 when none recorded), invalidated only on `core:data-version` KV mutations.
    pub fn cached_data_version(&self, app_id: &str) -> MiniResult<u32> {
        let rev = self.store.kv_data_version_revision();
        if let Ok(g) = self.caches.data_versions.read() {
            if g.0 == rev {
                if let Some(&v) = g.1.get(app_id) {
                    return Ok(v);
                }
            }
        }
        let v = self
            .store
            .kv_get(crate::apps::migrate::DATA_VERSION_NS, app_id)?
            .and_then(|val| val.as_u64())
            .map_or(0, |n| n as u32);
        if let Ok(mut g) = self.caches.data_versions.write() {
            if g.0 != rev || g.1.len() > 256 {
                g.0 = rev;
                g.1.clear();
            }
            g.1.insert(app_id.to_string(), v);
        }
        Ok(v)
    }

    /// Cached raw `core:app-settings` JSON object per app_id, invalidated only on `core:app-settings` KV mutations.
    pub fn cached_app_settings_raw(&self, app_id: &str) -> MiniResult<Arc<Value>> {
        let rev = self.store.kv_app_settings_revision();
        if let Ok(g) = self.caches.app_settings.read() {
            if g.0 == rev {
                if let Some(val) = g.1.get(app_id) {
                    return Ok(val.clone());
                }
            }
        }
        let val = Arc::new(self.store.kv_get("core:app-settings", app_id)?.unwrap_or_else(|| json!({})));
        if let Ok(mut g) = self.caches.app_settings.write() {
            if g.0 != rev || g.1.len() > 256 {
                g.0 = rev;
                g.1.clear();
            }
            g.1.insert(app_id.to_string(), val.clone());
        }
        Ok(val)
    }

    /// Update a single app's cached raw `core:app-settings` entry in place when its write advanced
    /// `kv_app_settings_revision` by 1, preserving all other apps' cached entries across Lab/setting toggles.
    pub fn update_cached_app_settings(&self, app_id: &str, val: Arc<Value>, before_rev: u64, after_rev: u64) {
        if let Ok(mut g) = self.caches.app_settings.write() {
            if g.0 == before_rev && after_rev == before_rev.wrapping_add(1) && g.1.len() <= 256 {
                g.0 = after_rev;
                g.1.insert(app_id.to_string(), val);
            } else {
                g.0 = after_rev;
                g.1.clear();
                g.1.insert(app_id.to_string(), val);
            }
        }
    }

    /// Cached live grants for `app_id × capability`, invalidated on grant mutations or earliest expiry.
    pub fn cached_grants_for(&self, app_id: &str, capability: &str) -> MiniResult<Arc<Vec<Grant>>> {
        let rev = self.store.grants_revision();
        if let Ok(g) = self.caches.grants.read() {
            if g.0 == rev {
                let lookup = StrPairLookup(app_id, capability);
                if let Some((list, exp)) = g.1.get(&lookup as &dyn StrPairRef) {
                    if exp.is_none_or(|e| now_ms() < e) {
                        return Ok(list.clone());
                    }
                }
            }
        }
        let list = self.store.grants_for(app_id, capability)?;
        let earliest_exp = list.iter().filter_map(|x| x.expires_at).min();
        let arc = Arc::new(list);
        if let Ok(mut g) = self.caches.grants.write() {
            if g.0 != rev || g.1.len() > 4096 {
                g.0 = rev;
                g.1.clear();
            }
            g.1.insert(StrPairKey(app_id.into(), capability.into()), (arc.clone(), earliest_exp));
        }
        Ok(arc)
    }

    /// The active context; creates the first local workspace ("Personal") on a fresh profile.
    pub fn current_context(&self) -> MiniResult<Context> {
        let rev = self.store.active_revision();
        if let Ok(g) = self.caches.active.read() {
            if let Some((r, ref ctx)) = *g {
                if r == rev {
                    return Ok(ctx.clone());
                }
            }
        }
        if let Some(c) = self.store.active_get()? {
            if let Ok(mut g) = self.caches.active.write() {
                *g = Some((rev, c.clone()));
            }
            return Ok(c);
        }
        let list = self.store.workspace_list()?;
        let ws = match list.into_iter().next() {
            Some(w) => w,
            None => self.create_local_workspace("Personal", None)?,
        };
        let ctx = Context { workspace: ws.id, ..Default::default() };
        self.store.active_set(&ctx)?;
        let rev2 = self.store.active_revision();
        if let Ok(mut g) = self.caches.active.write() {
            *g = Some((rev2, ctx.clone()));
        }
        Ok(ctx)
    }

    pub fn create_local_workspace(&self, name: &str, folder: Option<String>) -> MiniResult<LocalWorkspace> {
        let name = mini_contract::workspace_name(name)?;
        let folder = folder.as_deref().map(folder_from).transpose()?;
        let ws = LocalWorkspace { id: format!("local:{}", new_id("ws")), name, folder, created_at: now_ms() };
        self.store.workspace_insert(&ws)?;
        Ok(ws)
    }

    /// The folder a team workspace has on this computer (D104), or `None`. `workspace` is its id here (`acct_…/ws_…`).
    pub fn team_folder(&self, workspace: &str) -> MiniResult<Option<String>> {
        Ok(self.store.kv_get(TEAM_FOLDERS, workspace)?.and_then(|v| v.as_str().map(String::from)))
    }

    /// Every team workspace's folder on this computer, by workspace id.
    pub fn team_folders(&self) -> MiniResult<HashMap<String, String>> {
        let rows = self.store.kv_get_prefix(TEAM_FOLDERS, "")?;
        Ok(rows.into_iter().filter_map(|(id, v)| v.as_str().map(|f| (id, f.to_string()))).collect())
    }

    /// Give a team workspace a folder on this computer, or take it away (the files stay). The caller checks the folder and
    /// that the workspace is the person's.
    pub fn set_team_folder(&self, workspace: &str, folder: Option<&str>) -> MiniResult<()> {
        match folder {
            Some(f) => self.store.kv_set(TEAM_FOLDERS, workspace, &Value::String(f.to_string())),
            None => self.store.kv_delete(TEAM_FOLDERS, workspace).map(|_| ()),
        }
    }

    /// An account was removed from this computer: forget which folders its workspaces had. The files stay.
    pub fn forget_team_folders(&self, account: &str) -> MiniResult<()> {
        for (workspace, _) in self.store.kv_get_prefix(TEAM_FOLDERS, &format!("{account}/"))? {
            self.store.kv_delete(TEAM_FOLDERS, &workspace)?;
        }
        Ok(())
    }

    pub fn seed_starter_workspace(&self, ws_id: &str) -> MiniResult<LocalWorkspace> {
        let missing = || MiniError::new(mini_contract::ErrorCode::NotFound, "That workspace does not exist.");
        let ws = self.store.workspace_get(ws_id)?.ok_or_else(missing)?;
        if ws.folder.as_deref().is_some_and(|folder| std::path::Path::new(folder).is_dir()) {
            return Ok(ws);
        }
        let workspaces = self.profile.join("workspaces");
        let dir = workspaces.join("personal");
        let io_error = |e: std::io::Error| MiniError::new(mini_contract::ErrorCode::Internal, format!("Could not seed workspace: {e}"));
        for path in [&workspaces, &dir] {
            if !path.exists() {
                std::fs::create_dir_all(path).map_err(io_error)?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700)).map_err(io_error)?;
                }
            }
        }
        let dir = dir.canonicalize().unwrap_or(dir);
        for (name, content) in [
            ("Welcome to Mini.md", include_str!("starter/welcome.md")),
            ("Scratchpad.md", include_str!("starter/scratchpad.md")),
        ] {
            use std::io::Write;
            match std::fs::OpenOptions::new().write(true).create_new(true).open(dir.join(name)) {
                Ok(mut file) => file.write_all(content.as_bytes()).map_err(io_error)?,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {},
                Err(e) => return Err(io_error(e)),
            }
        }
        let folder = dir.to_string_lossy().into_owned();
        self.store.workspace_update(ws_id, None, Some(Some(folder.as_str())))?;
        self.store.workspace_get(ws_id)?.ok_or_else(missing)
    }

    pub fn agent_mode(&self) -> String {
        match self.setting_cached("agent.mode") {
            Ok(Some(Value::String(s))) if matches!(s.as_str(), "ask" | "full" | "read") => s,
            _ => "ask".into(),
        }
    }

    pub fn packages_dir(&self) -> PathBuf {
        self.profile.join("packages")
    }

    pub fn vault(&self) -> MiniResult<&Arc<dyn VaultApi>> {
        self.vault.as_ref().ok_or_else(crate::backends::vault_unavailable)
    }
}

/// Which folder each team workspace has on this computer, by workspace id. Only this host reads it: it is never sent to a
/// portal, so nobody else learns a path of the person's.
const TEAM_FOLDERS: &str = "core:team-folders";

/// A folder as the person typed it, checked: a leading `~` is their home folder, and what is stored is the full path.
pub fn folder_from(raw: &str) -> MiniResult<String> {
    let folder = expand_home(raw)?;
    let folder = folder.to_str().ok_or_else(|| MiniError::invalid("Folder must be a path Mini can read."))?.to_string();
    validate_folder(&folder)?;
    Ok(folder)
}

/// A typed path with a leading `~` made the person's home folder. Not checked.
pub(crate) fn expand_home(raw: &str) -> MiniResult<PathBuf> {
    let raw = raw.trim();
    Ok(match raw.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(std::path::is_separator) => {
            let home = std::env::home_dir().ok_or_else(|| MiniError::invalid("Your home folder could not be found."))?;
            let rest = rest.trim_start_matches(std::path::is_separator);
            if rest.is_empty() { home } else { home.join(rest) }
        }
        _ => PathBuf::from(raw),
    })
}

pub fn validate_folder(f: &str) -> MiniResult<()> {
    let p = std::path::Path::new(f);
    if !p.is_absolute() {
        return Err(MiniError::invalid("Folder must be an absolute path."));
    }
    if !p.is_dir() {
        return Err(MiniError::invalid("Folder does not exist."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bare_state() -> (tempfile::TempDir, S) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        (dir, state)
    }

    fn team_account() -> AccountRow {
        AccountRow {
            id: "acct1".into(),
            portal_url: "http://127.0.0.1:9".into(),
            user: json!({ "id": "u1" }),
            me: json!({ "orgs": [{ "id": "org1", "workspaces": [{ "id": "w1", "projects": [{ "id": "p1" }] }] }] }),
            status: "online".into(),
            token_item: None,
            created_at: 0,
            updated_at: 0,
        }
    }

    /// A team workspace's folder is this computer's, for the workspace and its projects, and goes with the membership.
    #[test]
    fn a_team_folder_follows_the_address_and_the_membership() {
        let (_dir, state) = bare_state();
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().to_str().unwrap();
        state.store.account_upsert(&team_account()).unwrap();
        let ctx = |account: Option<&str>, workspace: &str, project: Option<&str>| Context {
            account: account.map(String::from),
            org: Some("org1".into()),
            workspace: workspace.into(),
            project: project.map(String::from),
        };
        let env = crate::env::host_env(&state);
        assert_eq!(env.workspace_folder(&ctx(Some("acct1"), "acct1/w1", None)), None);
        state.set_team_folder("acct1/w1", Some(path)).unwrap();
        assert_eq!(env.workspace_folder(&ctx(Some("acct1"), "acct1/w1", None)), Some(PathBuf::from(path)));
        assert_eq!(env.workspace_folder(&ctx(Some("acct1"), "acct1/w1", Some("p1"))), Some(PathBuf::from(path)));
        // Another workspace, a project that is not there, or an address with no account opens nothing.
        assert_eq!(env.workspace_folder(&ctx(Some("acct1"), "acct1/w2", None)), None);
        assert_eq!(env.workspace_folder(&ctx(Some("acct1"), "acct1/w1", Some("p2"))), None);
        assert_eq!(env.workspace_folder(&ctx(None, "acct1/w1", None)), None);
        // Taken out of the workspace: the folder is no longer opened for it.
        state.store.account_upsert(&AccountRow { me: json!({ "orgs": [] }), ..team_account() }).unwrap();
        assert_eq!(env.workspace_folder(&ctx(Some("acct1"), "acct1/w1", None)), None);
        state.forget_team_folders("acct1").unwrap();
        assert!(state.team_folders().unwrap().is_empty());
        assert!(folder.path().is_dir(), "the files stay");
    }

    /// Only a personal workspace whose record names no folder is known to have none (project hooks rely on this).
    #[test]
    fn a_personal_workspace_is_unbound_only_when_its_record_says_so() {
        let (_dir, state) = bare_state();
        let env = crate::env::host_env(&state);
        let unbound = |id: &str| env.personal_workspace_unbound(&Context { workspace: id.into(), ..Default::default() });
        let plain = state.create_local_workspace("Plain", None).unwrap();
        assert!(unbound(&plain.id));
        let folder = tempfile::tempdir().unwrap();
        let bound = state.create_local_workspace("Bound", Some(folder.path().to_str().unwrap().into())).unwrap();
        assert!(!unbound(&bound.id));
        folder.close().unwrap();
        assert!(!unbound(&bound.id), "a folder that is set but gone from the disk is not proof");
        assert!(!unbound("local:unknown"));
        assert!(!unbound("acct1/w1"), "a team workspace is answered by workspace_folder");
    }

    #[test]
    fn a_typed_folder_may_start_at_home() {
        let home = std::env::home_dir().expect("tests run with a home folder");
        assert_eq!(folder_from(" ~ ").unwrap(), home.to_str().unwrap());
        assert_eq!(folder_from("~nobody").unwrap_err().code, mini_contract::ErrorCode::InvalidInput);
        assert_eq!(folder_from("projects/mini").unwrap_err().code, mini_contract::ErrorCode::InvalidInput);
    }

    /// Every subscriber gets the one event [`HostState::emit`] wrapped, not a copy, and it goes out byte for byte as before.
    #[test]
    fn emit_shares_one_event_with_every_subscriber() {
        let (_dir, state) = bare_state();
        let (mut a, mut b) = (state.events.subscribe(), state.events.subscribe());
        let event = Event::new("activity.appended", json!({ "activity": { "id": "act_1" } })).for_app("dev.acme.notes");
        let wire = serde_json::to_string(&event).unwrap();
        state.emit(event);
        let (a, b) = (a.try_recv().unwrap(), b.try_recv().unwrap());
        assert!(Arc::ptr_eq(&a, &b), "one allocation, shared");
        assert_eq!(serde_json::to_string(&*a).unwrap(), wire);
    }

    /// What one `activity.appended` costs the bus with `n` subscribers. tokio's broadcast clones the value on every receive:
    /// the `Sender<Event>` the bus used to be deep-copies the event (kind, payload map) once per subscriber (kept here as a
    /// control); the real bus, [`HostState::emit`] on `Sender<Arc<Event>>`, bumps a count.
    #[test]
    #[ignore = "bench: cargo test -p mini-host --release --lib -- --ignored --nocapture bench_event_bus_fanout"]
    fn bench_event_bus_fanout() {
        let row = ActivityEvent {
            id: new_id("act"),
            at: now_ms(),
            actor: Actor::App { app_id: "dev.acme.notes".into() },
            app_id: Some("dev.acme.notes".into()),
            kind: "action.invoke".into(),
            action: Some("notes.create.v1".into()),
            summary: "Created a note".into(),
            result: "ok".into(),
            detail: json!({ "input": { "title": "Groceries", "body": "milk, eggs, bread", "tags": ["home", "list"] }, "ms": 12 }),
            task: Some("task_1".into()),
            context: Some(Context { workspace: "local:ws_1".into(), ..Default::default() }),
        };
        let mut event = Event::new("activity.appended", json!({ "activity": row }));
        event.payload.insert("appId".into(), Value::String("dev.acme.notes".into()));
        let events = 20_000;
        for subscribers in [1usize, 4, 16] {
            let (tx, _) = broadcast::channel::<Event>(1024);
            let mut rxs: Vec<_> = (0..subscribers).map(|_| tx.subscribe()).collect();
            let t = Instant::now();
            for _ in 0..events {
                tx.send(event.clone()).unwrap();
                for rx in &mut rxs {
                    std::hint::black_box(rx.try_recv().unwrap());
                }
            }
            let deep = t.elapsed().as_secs_f64() * 1e6 / events as f64;
            let (_dir, state) = bare_state();
            let mut rxs: Vec<_> = (0..subscribers).map(|_| state.events.subscribe()).collect();
            let listening = state.events.receiver_count();
            let t = Instant::now();
            for _ in 0..events {
                state.emit(event.clone());
                for rx in &mut rxs {
                    std::hint::black_box(rx.try_recv().unwrap());
                }
            }
            let bus = t.elapsed().as_secs_f64() * 1e6 / events as f64;
            println!(
                "BENCH event bus, {subscribers} subscribers ({listening} on the host bus): Event copy {deep:.2} us/event, \
                 HostState::emit {bus:.2} us/event"
            );
        }
    }
}
