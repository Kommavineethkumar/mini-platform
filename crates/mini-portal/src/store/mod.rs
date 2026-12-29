//! Repository layer. Business logic talks to [`Tx`] only, so a Postgres backend can implement the
//! same trait later. SQL in the SQLite backend is kept portable (TEXT ids, INTEGER unix-ms, TEXT JSON).

pub mod announcement;
pub mod builder_starters;
pub mod doc_review;
pub mod knowledge;
pub mod check_digest;
pub mod escalation;
pub mod workspace_access;
pub mod profiles;
pub mod project_access_request;
pub mod project_shares;
pub mod external_review;
pub mod review_coverage;
pub mod sqlite;
pub mod time_away;
pub mod vibe;
pub mod webhook_inbox;
pub use sqlite::{app_keeping, collab_past, deleted_tasks};

use crate::events::EventHub;
use crate::model::*;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use std::sync::Arc;

/// `(request id, state, decided-at, stored reason)` of a recent request with the same idempotency key.
pub type GatewayIdempotencyCandidate = (String, String, i64, Option<String>);

/// Creation identity without a copy of the template's name or contents.
pub struct TemplateCreation {
    pub closed: bool,
    pub template_id: Option<String>,
    pub created_at: i64,
}

/// Immutable result of one explicitly reviewed rollout promotion attempt.
pub struct RolloutPromotionOutcome {
    pub review: String,
    pub version: String,
    pub recorded: bool,
    pub decided_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaybookRef {
    pub publisher_id: String,
    pub playbook_id: String,
    pub revision: i64,
    pub method_hash: String,
}

pub struct PlaybookSuccessor {
    pub reference: PlaybookRef,
    pub comparison: Option<serde_json::Value>,
}

#[derive(Debug, Clone)]
pub struct PlaybookRow {
    pub project_id: String,
    pub publisher_id: String,
    pub playbook_id: String,
    pub revision: i64,
    pub method_hash: String,
    pub title: String,
    pub method: serde_json::Value,
    pub published_at: i64,
    pub retired_at: Option<i64>,
}

pub struct PreparedPacket {
    pub id: String,
    pub project_id: String,
    pub packet_id: String,
    pub base_revision: i64,
    pub expires_at: i64,
    pub closed_at: Option<i64>,
}

pub struct PacketReservation {
    pub author_id: String,
    pub base_revision: i64,
    pub expires_at: i64,
    pub closed_at: Option<i64>,
}

pub struct PacketRevision {
    pub revision: i64,
    pub author_id: String,
    pub snapshot_id: String,
    pub published_at: i64,
    pub content_hash: String,
}

/// A portfolio: the projects a program lead coordinates, and who may look in as a limited viewer.
#[derive(Debug, Clone)]
pub struct PortfolioRow {
    pub id: String,
    pub org_id: String,
    pub name: String,
    pub lead_user_id: String,
    pub created_at: i64,
    pub project_ids: Vec<String>,
    pub viewer_ids: Vec<String>,
}

/// One commitment (`kind` is `milestone` or `task`) its owning project chose to share into a portfolio.
/// Withdrawing keeps the row (so a dependency on it can say "no longer visible").
#[derive(Debug, Clone)]
pub struct PortfolioShare {
    pub id: String,
    pub portfolio_id: String,
    pub project_id: String,
    pub kind: String,
    pub item_id: String,
    pub shared_by: String,
    pub shared_at: i64,
    pub withdrawn_at: Option<i64>,
}

/// A milestone or task in one project that depends on a shared commitment of another.
#[derive(Debug, Clone)]
pub struct PortfolioDependency {
    pub id: String,
    pub portfolio_id: String,
    pub share_id: String,
    pub dependent_kind: String,
    pub dependent_id: String,
    pub dependent_project_id: String,
    pub created_by: String,
    pub created_at: i64,
}

/// The lead's "reviewed" mark: what the portfolio looked like then (`snapshot`, JSON), so a later read can say what changed.
#[derive(Debug, Clone)]
pub struct PortfolioReview {
    pub id: String,
    pub portfolio_id: String,
    pub reviewed_by: String,
    pub reviewed_at: i64,
    pub snapshot: String,
}

/// SQL narrowing of an org's tasks ([`Tx::tasks_for_org_query`]). Every condition keeps at least the tasks the
/// caller's exact filter keeps (the caller still applies it): it only spares reading the rest.
#[derive(Debug, Default)]
pub struct OrgTaskQuery {
    /// `assignee = ?`.
    pub assignee: Option<String>,
    /// `assignee LIKE ?` (a prefix such as `bot:<owner>/%`).
    pub assignee_like: Option<String>,
    /// Given by this address to a person other than it.
    pub given_by: Option<String>,
    /// No address and no free-text agent.
    pub unassigned: bool,
    /// A bot, or a free-text agent.
    pub bots: bool,
    /// No address and this free-text agent.
    pub assignee_label: Option<String>,
    pub column: Option<String>,
    /// `Some(None)`: no milestone.
    pub milestone: Option<Option<String>>,
    /// Keyset: only the tasks after this `(created_at, id)` in `created_at DESC, id` order.
    pub after: Option<(i64, String)>,
    pub limit: Option<usize>,
}


/// Private metadata proving a single saved-presenter page share. No page content is kept here.
pub struct WalkthroughShareReceipt {
    pub started: i64,
    pub epoch: i64,
    pub revision: i64,
    pub step: i64,
    pub expires_at: i64,
}

/// One unit of work inside a database transaction (concrete SQLite transaction).
pub type Tx<'a> = sqlite::SqliteTx<'a>;


/// Granular invalidation metadata collected during a write transaction so `Store` can perform
/// surgical O(1) cache evictions and live-stream updates instead of wiping 1M+ cached entries.
#[derive(Debug, Default)]
pub struct DirtyInfo {
    pub global_auth: bool,
    pub global_perm: bool,
    pub revoked_token_hashes: Vec<String>,
    pub evicted_token_hashes: Vec<String>,
    pub dirty_perm_users: Vec<String>,
    pub dirty_conversations: Vec<String>,
    pub membership_deltas: Vec<crate::events::MembershipDelta>,
}

#[derive(Debug, Clone, Copy)]
pub enum CountTable {
    Users,
    Orgs,
    Devices,
    Listings,
    Invites,
    AuditRows,
}

/// Result of one job inside a batched write transaction.
pub struct BatchJobOut {
    pub res: MiniResult<()>,
    pub audit: Vec<AuditRow>,
    pub dirty: DirtyInfo,
}

/// The database backend (concrete SQLite backend).
pub type Backend = sqlite::SqliteBackend;


const CACHE_SHARDS: usize = 256;
const AUTH_SHARD_MAX: usize = 8192; // 256 * 8192 = 2,097,152 cached Mini clients (> 10L / 1M!)
const VIS_SHARD_MAX: usize = 16384; // 256 * 16384 = 4,194,304 visibility entries
const PRESENCE_SHARD_MAX: usize = 8192;
const WRITE_BATCH_MAX: usize = 64;

#[derive(Clone)]
struct CachedAuth {
    caller: Arc<crate::service::Caller>,
    expires_at: i64,
    last_used_at: i64,
    auth_ver: u64,
}

/// Cached scope access for zero-SQLite `POST .../presence` heartbeats.
#[derive(Clone)]
pub struct CachedCollabPresenceAccess {
    pub org_id: Arc<str>,
    pub workspace_id: Arc<str>,
    pub project_id: Option<Arc<str>>,
    pub collab_role: &'static str,
    pub(crate) perm_ver: u64,
    pub(crate) user_perm_ver: u64,
    /// The version of the levels of an app made in Builder, for its rooms.
    pub(crate) level_ver: u64,
}

#[derive(Clone)]
struct TouchEntry {
    device_id: Option<String>,
    at: i64,
}

#[inline]
fn shard_idx<K: std::hash::Hash + ?Sized>(key: &K) -> usize {
    use std::hash::Hasher;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    key.hash(&mut h);
    (h.finish() as usize) & (CACHE_SHARDS - 1)
}

#[inline]
fn digest_shard(digest: &[u8; 32]) -> usize {
    (digest[0] as usize) & (CACHE_SHARDS - 1)
}

type WriteJob = Box<dyn FnMut(&mut Tx<'_>) -> MiniResult<()> + Send>;
type DbJob = Box<dyn FnOnce() + Send + 'static>;

struct QueuedWrite {
    run: WriteJob,
    finish: Box<dyn FnOnce(MiniResult<()>) + Send + 'static>,
}

pub(crate) const WRITE_BACKLOG: usize = 64;
const READ_BACKLOG: usize = 512;

struct ReadQueue {
    jobs: std::sync::Mutex<(std::collections::VecDeque<DbJob>, bool)>,
    cv: std::sync::Condvar,
    capacity: usize,
    accepted: std::sync::atomic::AtomicU64,
}

impl ReadQueue {
    fn new(capacity: usize) -> Arc<Self> {
        Arc::new(Self {
            jobs: std::sync::Mutex::new((std::collections::VecDeque::new(), false)),
            cv: std::sync::Condvar::new(),
            capacity,
            accepted: std::sync::atomic::AtomicU64::new(0),
        })
    }
    fn push(&self, job: DbJob) -> MiniResult<()> {
        let mut g = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if g.0.len() >= self.capacity {
            return Err(MiniError::new(ErrorCode::RateLimited, "The Portal database is busy. Try again shortly.")
                .with_detail(serde_json::json!({"code": "database_busy", "retryAfterMs": 1000})));
        }
        g.0.push_back(job);
        self.accepted.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.cv.notify_one();
        Ok(())
    }
    fn close(&self) {
        let mut g = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        g.1 = true;
        self.cv.notify_all();
    }
}

struct WriteQueue {
    jobs: std::sync::Mutex<(std::collections::VecDeque<QueuedWrite>, bool)>,
    cv: std::sync::Condvar,
    capacity: usize,
}

impl WriteQueue {
    fn new(capacity: usize) -> Arc<Self> {
        Arc::new(Self {
            jobs: std::sync::Mutex::new((std::collections::VecDeque::new(), false)),
            cv: std::sync::Condvar::new(),
            capacity,
        })
    }
    fn push(&self, job: QueuedWrite) -> MiniResult<()> {
        let mut g = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if g.0.len() >= self.capacity {
            return Err(MiniError::new(ErrorCode::RateLimited, "The Portal database is busy. Try again shortly.")
                .with_detail(serde_json::json!({"code": "database_busy", "retryAfterMs": 1000})));
        }
        g.0.push_back(job);
        self.cv.notify_one();
        Ok(())
    }
    fn close(&self) {
        let mut g = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        g.1 = true;
        self.cv.notify_all();
    }
}

/// Dedicated OS worker threads for SQLite read/write transactions so long-running Tokio
/// `spawn_blocking` tasks (e.g. 30-minute streaming LLM gateway proxy calls or Argon2)
/// can never starve or deadlock database access.
struct DbPool {
    write_q: Arc<WriteQueue>,
    read_q: Arc<ReadQueue>,
}

impl DbPool {
    fn new(
        reader_threads: usize,
        backend: Arc<sqlite::SqliteBackend>,
        events: Arc<EventHub>,
        caches: Arc<StoreCaches>,
        versions: Arc<VersionState>,
    ) -> Self {
        let write_q = WriteQueue::new(WRITE_BACKLOG);
        let read_q = ReadQueue::new(READ_BACKLOG);
        Self::spawn_writer(write_q.clone(), backend, events, caches, versions);
        let readers = reader_threads.clamp(2, 32);
        for i in 0..readers {
            Self::spawn_reader(&format!("portal-db-r{i}"), read_q.clone());
        }
        Self { write_q, read_q }
    }

    fn spawn_writer(
        q: Arc<WriteQueue>,
        backend: Arc<sqlite::SqliteBackend>,
        events: Arc<EventHub>,
        caches: Arc<StoreCaches>,
        versions: Arc<VersionState>,
    ) {
        let spawned = std::thread::Builder::new().name("portal-db-w".into()).spawn(move || loop {
            let mut batch: Vec<QueuedWrite> = {
                let mut g = q.jobs.lock().unwrap_or_else(|e| e.into_inner());
                loop {
                    if !g.0.is_empty() {
                        let take = g.0.len().min(WRITE_BATCH_MAX);
                        break g.0.drain(..take).collect();
                    }
                    if g.1 {
                        break Vec::new();
                    }
                    g = q.cv.wait(g).unwrap_or_else(|e| e.into_inner());
                }
            };
            if batch.is_empty() {
                break;
            }
            let mut runs: Vec<WriteJob> = Vec::with_capacity(batch.len());
            let mut finishes: Vec<Box<dyn FnOnce(MiniResult<()>) + Send + 'static>> =
                Vec::with_capacity(batch.len());
            for item in batch.drain(..) {
                runs.push(item.run);
                finishes.push(item.finish);
            }
            let outcomes = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                backend.run_write_batch(&mut runs)
            }));
            match outcomes {
                Ok(results) => {
                    for (outcome, finish) in results.into_iter().zip(finishes) {
                        if outcome.res.is_ok() {
                            apply_dirty_info(&versions, &caches, &events, outcome.dirty);
                            events.publish_audit(&outcome.audit);
                        }
                        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            finish(outcome.res);
                        }));
                    }
                }
                Err(_) => {
                    tracing::error!(thread = "portal-db-w", "a database write batch panicked; transactions were rolled back");
                    drop(finishes);
                }
            }
        });
        if let Err(e) = spawned {
            tracing::error!(thread = "portal-db-w", error = %e, "could not start database writer thread");
        }
    }

    fn spawn_reader(name: &str, q: Arc<ReadQueue>) {
        let thread = name.to_string();
        let spawned = std::thread::Builder::new().name(name.into()).spawn(move || loop {
            let job = {
                let mut g = q.jobs.lock().unwrap_or_else(|e| e.into_inner());
                loop {
                    if let Some(j) = g.0.pop_front() {
                        break Some(j);
                    }
                    if g.1 {
                        break None;
                    }
                    g = q.cv.wait(g).unwrap_or_else(|e| e.into_inner());
                }
            };
            match job {
                Some(j) => {
                    if std::panic::catch_unwind(std::panic::AssertUnwindSafe(j)).is_err() {
                        tracing::error!(thread = %thread, "a database job panicked; its transaction was rolled back");
                    }
                }
                None => break,
            }
        });
        if let Err(e) = spawned {
            tracing::error!(thread = %name, error = %e, "could not start a database worker thread");
        }
    }
}

impl Drop for DbPool {
    fn drop(&mut self) {
        self.write_q.close();
        self.read_q.close();
    }
}

/// Zero-allocation lookup key for `PresenceShard` (eliminates 4 String allocs per collab presence heartbeat).
struct PresenceKey {
    org: Box<str>,
    scope_kind: Box<str>,
    scope_id: Box<str>,
    user_id: Box<str>,
}

trait PresenceKeyParts {
    fn parts(&self) -> (&str, &str, &str, &str);
}

impl PresenceKeyParts for PresenceKey {
    #[inline]
    fn parts(&self) -> (&str, &str, &str, &str) {
        (&self.org, &self.scope_kind, &self.scope_id, &self.user_id)
    }
}

impl PresenceKeyParts for (&str, &str, &str, &str) {
    #[inline]
    fn parts(&self) -> (&str, &str, &str, &str) {
        *self
    }
}

impl<'a> std::borrow::Borrow<dyn PresenceKeyParts + 'a> for PresenceKey {
    #[inline]
    fn borrow(&self) -> &(dyn PresenceKeyParts + 'a) {
        self
    }
}

impl std::hash::Hash for dyn PresenceKeyParts + '_ {
    #[inline]
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) {
        self.parts().hash(h);
    }
}

impl PartialEq for dyn PresenceKeyParts + '_ {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.parts() == other.parts()
    }
}

impl Eq for dyn PresenceKeyParts + '_ {}

impl std::hash::Hash for PresenceKey {
    #[inline]
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) {
        self.parts().hash(h);
    }
}

impl PartialEq for PresenceKey {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.parts() == other.parts()
    }
}

impl Eq for PresenceKey {}

/// Identity hasher for already-uniform 32-byte SHA-256 token digests in `StoreCaches::auth`.
#[derive(Default)]
struct DigestIdentityHasher(u64);

impl std::hash::Hasher for DigestIdentityHasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        if bytes.len() >= 8 {
            let off = if bytes.len() >= 16 { 8 } else { 0 };
            self.0 = u64::from_ne_bytes(bytes[off..off + 8].try_into().unwrap_or([0; 8]));
        }
    }
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}

type DigestHashMap<V> =
    std::collections::HashMap<[u8; 32], V, std::hash::BuildHasherDefault<DigestIdentityHasher>>;

type PresenceShard = std::collections::HashMap<PresenceKey, CachedCollabPresenceAccess>;
/// One shard of the visibility cache: `(global_perm_ver, user_perm_ver, conv_perm_ver, visible)`.
type VisShard = std::collections::HashMap<VisKey, (u64, u64, u64, bool)>;

struct VisKey {
    org: String,
    user: String,
    audience: crate::events::Audience,
}

trait VisKeyParts {
    fn parts(&self) -> (&str, &str, &crate::events::Audience);
}

impl VisKeyParts for VisKey {
    fn parts(&self) -> (&str, &str, &crate::events::Audience) {
        (&self.org, &self.user, &self.audience)
    }
}

impl VisKeyParts for (&str, &str, &crate::events::Audience) {
    fn parts(&self) -> (&str, &str, &crate::events::Audience) {
        (self.0, self.1, self.2)
    }
}

impl<'a> std::borrow::Borrow<dyn VisKeyParts + 'a> for VisKey {
    fn borrow(&self) -> &(dyn VisKeyParts + 'a) {
        self
    }
}

impl std::hash::Hash for dyn VisKeyParts + '_ {
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) {
        self.parts().hash(h);
    }
}

impl PartialEq for dyn VisKeyParts + '_ {
    fn eq(&self, other: &Self) -> bool {
        self.parts() == other.parts()
    }
}

impl Eq for dyn VisKeyParts + '_ {}

impl std::hash::Hash for VisKey {
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) {
        self.parts().hash(h);
    }
}

impl PartialEq for VisKey {
    fn eq(&self, other: &Self) -> bool {
        self.parts() == other.parts()
    }
}

impl Eq for VisKey {}

struct VersionState {
    /// Incremented ONLY on global auth flushes (e.g. set_operator or non-SQLite backend).
    global_auth_ver: std::sync::atomic::AtomicU64,
    /// Incremented on every auth-mutating commit (used to prevent stale cache fills racing with revocations).
    auth_write_seq: std::sync::atomic::AtomicU64,
    /// Incremented ONLY on global perm flushes (org/policy/workspace/project deletion).
    perm_ver: std::sync::atomic::AtomicU64,
    /// Sharded per-user permission version counters so 1 user's scope change never flushes 999,999 others.
    user_perm_vers: Vec<std::sync::RwLock<std::collections::HashMap<String, u64>>>,
    /// Sharded per-conversation permission version counters.
    conv_perm_vers: Vec<std::sync::RwLock<std::collections::HashMap<String, u64>>>,
}

impl VersionState {
    fn new() -> Self {
        Self {
            global_auth_ver: std::sync::atomic::AtomicU64::new(0),
            auth_write_seq: std::sync::atomic::AtomicU64::new(0),
            perm_ver: std::sync::atomic::AtomicU64::new(0),
            user_perm_vers: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(std::collections::HashMap::new()))
                .collect(),
            conv_perm_vers: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(std::collections::HashMap::new()))
                .collect(),
        }
    }

    #[inline]
    fn user_perm_ver(&self, user_id: &str) -> u64 {
        let idx = shard_idx(user_id);
        self.user_perm_vers[idx]
            .read()
            .ok()
            .and_then(|g| g.get(user_id).copied())
            .unwrap_or(0)
    }

    fn bump_user_perm_ver(&self, user_id: &str) {
        let idx = shard_idx(user_id);
        if let Ok(mut g) = self.user_perm_vers[idx].write() {
            let e = g.entry(user_id.to_string()).or_insert(0);
            *e += 1;
        }
    }

    #[inline]
    fn conv_perm_ver(&self, conv_id: &str) -> u64 {
        let idx = shard_idx(conv_id);
        self.conv_perm_vers[idx]
            .read()
            .ok()
            .and_then(|g| g.get(conv_id).copied())
            .unwrap_or(0)
    }

    fn bump_conv_perm_ver(&self, conv_id: &str) {
        let idx = shard_idx(conv_id);
        if let Ok(mut g) = self.conv_perm_vers[idx].write() {
            let e = g.entry(conv_id.to_string()).or_insert(0);
            *e += 1;
        }
    }
}

struct StoreCaches {
    auth: Vec<std::sync::RwLock<DigestHashMap<CachedAuth>>>,
    vis: Vec<std::sync::RwLock<VisShard>>,
    presence: Vec<std::sync::RwLock<PresenceShard>>,
    touches: Vec<std::sync::Mutex<std::collections::HashMap<String, TouchEntry>>>,
    touch_flushing: std::sync::atomic::AtomicBool,
}

impl StoreCaches {
    fn new() -> Self {
        Self {
            auth: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(DigestHashMap::default()))
                .collect(),
            vis: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(std::collections::HashMap::new()))
                .collect(),
            presence: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(std::collections::HashMap::new()))
                .collect(),
            touches: (0..CACHE_SHARDS)
                .map(|_| std::sync::Mutex::new(std::collections::HashMap::new()))
                .collect(),
            touch_flushing: std::sync::atomic::AtomicBool::new(false),
        }
    }
}

fn apply_dirty_info(
    versions: &VersionState,
    caches: &StoreCaches,
    events: &EventHub,
    dirty: DirtyInfo,
) {
    if dirty.global_auth {
        versions.auth_write_seq.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        versions.global_auth_ver.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    } else {
        if !dirty.revoked_token_hashes.is_empty() {
            versions.auth_write_seq.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let mut digests = Vec::with_capacity(dirty.revoked_token_hashes.len());
            for hex_hash in &dirty.revoked_token_hashes {
                if let Some(d) = crate::events::hex_to_digest(hex_hash) {
                    let idx = digest_shard(&d);
                    if let Ok(mut wg) = caches.auth[idx].write() {
                        wg.remove(&d);
                    }
                    digests.push(d);
                } else {
                    // Non-hex test hash (e.g. "h"): fall back safely to global auth bump.
                    versions.global_auth_ver.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                }
            }
            events.revoke_tokens(&digests);
        }
        if !dirty.evicted_token_hashes.is_empty() {
            versions.auth_write_seq.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            for hex_hash in &dirty.evicted_token_hashes {
                if let Some(d) = crate::events::hex_to_digest(hex_hash) {
                    let idx = digest_shard(&d);
                    if let Ok(mut wg) = caches.auth[idx].write() {
                        wg.remove(&d);
                    }
                } else {
                    versions.global_auth_ver.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                }
            }
        }
    }
    if dirty.global_perm {
        versions.perm_ver.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }
    for uid in &dirty.dirty_perm_users {
        versions.bump_user_perm_ver(uid);
    }
    for cid in &dirty.dirty_conversations {
        versions.bump_conv_perm_ver(cid);
    }
    if !dirty.membership_deltas.is_empty() || dirty.global_perm {
        events.apply_membership_deltas(&dirty.membership_deltas, dirty.global_perm);
    }
}

struct StoreInner {
    backend: Arc<sqlite::SqliteBackend>,
    db_pool: DbPool,
    events: Arc<EventHub>,
    health: Arc<crate::health::HealthBoard>,
    versions: Arc<VersionState>,
    caches: Arc<StoreCaches>,
}

/// Async front of a [`Backend`]: single-Arc handle (8 bytes, 1 atomic refcount on clone) backed
/// by dedicated DB worker threads with group-commit write batching and 1M-scale sharded caches.
#[derive(Clone)]
pub struct Store(Arc<StoreInner>);

impl Store {
    pub fn new(backend: Arc<sqlite::SqliteBackend>) -> Self {
        Self::with_readers(backend, 4)
    }

    pub fn with_readers(backend: Arc<sqlite::SqliteBackend>, reader_threads: usize) -> Self {
        let events = Arc::new(EventHub::new());
        let health = Arc::new(crate::health::HealthBoard::default());
        let versions = Arc::new(VersionState::new());
        let caches = Arc::new(StoreCaches::new());
        let db_pool = DbPool::new(
            reader_threads,
            backend.clone(),
            events.clone(),
            caches.clone(),
            versions.clone(),
        );
        Self(Arc::new(StoreInner {
            backend,
            db_pool,
            events,
            health,
            versions,
            caches,
        }))
    }

    pub fn auth_version(&self) -> u64 {
        self.0.versions.auth_write_seq.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub(crate) fn global_auth_version(&self) -> u64 {
        self.0.versions.global_auth_ver.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub fn perm_version(&self) -> u64 {
        self.0.versions.perm_ver.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub(crate) fn user_perm_version(&self, user_id: &str) -> u64 {
        self.0.versions.user_perm_ver(user_id)
    }

    pub(crate) fn conv_perm_version(&self, conv_id: &str) -> u64 {
        self.0.versions.conv_perm_ver(conv_id)
    }

    /// Read transactions queued since the store opened.
    pub fn read_count(&self) -> u64 {
        self.0.db_pool.read_q.accepted.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Lock-free / read-locked peek of a cached token digest's expiry (0 DB reads).
    pub(crate) fn peek_digest_expires(&self, digest: &[u8; 32]) -> Option<i64> {
        let gver = self.global_auth_version();
        let idx = digest_shard(digest);
        let g = self.0.caches.auth[idx].read().ok()?;
        let e = g.get(digest)?;
        (e.auth_ver == gver).then_some(e.expires_at)
    }

    /// Fast-path liveness check for SSE keepalive ticks (0 SQLite queries, 0 allocations when valid).
    pub(crate) fn is_digest_live_fast(&self, digest: &[u8; 32], now: i64) -> bool {
        let gver = self.global_auth_version();
        let idx = digest_shard(digest);
        if let Ok(g) = self.0.caches.auth[idx].read() {
            if let Some(entry) = g.get(digest) {
                if entry.auth_ver == gver && entry.expires_at > now && !entry.caller.device_pending() {
                    let stale = now - entry.last_used_at > crate::service::token_touch_ms();
                    if stale {
                        let caller = entry.caller.clone();
                        drop(g);
                        if let Ok(mut wg) = self.0.caches.auth[idx].write() {
                            if let Some(e) = wg.get_mut(digest) {
                                e.last_used_at = now;
                                e.expires_at = now + crate::service::TOKEN_TTL_MS;
                            }
                        }
                        self.enqueue_touch(&caller, now);
                    }
                    return true;
                }
            }
        }
        false
    }

    /// Authenticate a pre-hashed bearer token digest (32 bytes) using the 256-shard 1M+ cache.
    pub(crate) async fn authenticate_digest_cached(
        &self,
        digest: &[u8; 32],
    ) -> MiniResult<(Arc<crate::service::Caller>, bool, i64)> {
        let gver = self.global_auth_version();
        let wseq = self.auth_version();
        let now = mini_contract::now_ms();
        let idx = digest_shard(digest);
        if let Ok(g) = self.0.caches.auth[idx].read() {
            if let Some(entry) = g.get(digest) {
                if entry.auth_ver == gver && entry.expires_at > now {
                    let stale = now - entry.last_used_at > crate::service::token_touch_ms();
                    let caller = entry.caller.clone();
                    let expires_at = entry.expires_at;
                    drop(g);
                    if stale {
                        if let Ok(mut wg) = self.0.caches.auth[idx].write() {
                            if let Some(e) = wg.get_mut(digest) {
                                e.last_used_at = now;
                                e.expires_at = now + crate::service::TOKEN_TTL_MS;
                            }
                        }
                        self.enqueue_touch(&caller, now);
                    }
                    return Ok((caller, stale, expires_at));
                }
            }
        }
        let hash_owned = hex::encode(digest);
        let (caller, stale, expires_at, last_used_at) = self
            .read(move |tx| crate::service::authenticate_hash(tx, &hash_owned))
            .await?;
        let caller = Arc::new(caller);
        if let Ok(mut wg) = self.0.caches.auth[idx].write() {
            // Fill only when no auth write landed since this lookup began. A revocation bumps the auth sequence and
            // then evicts its tokens under this shard's lock, so the check is made while holding that lock: made before
            // taking it, a revocation could land in between and this would put back the entry it had just evicted,
            // keeping a signed-out session signed in.
            if wseq == self.auth_version() && gver == self.global_auth_version() {
                if wg.len() >= AUTH_SHARD_MAX {
                    wg.retain(|_, e| e.auth_ver == gver && e.expires_at > now);
                    if wg.len() >= AUTH_SHARD_MAX {
                        // Evict half instead of catastrophic full-shard clear.
                        let mut drop_n = wg.len() / 2;
                        wg.retain(|_, _| {
                            if drop_n > 0 {
                                drop_n -= 1;
                                false
                            } else {
                                true
                            }
                        });
                    }
                }
                wg.insert(
                    *digest,
                    CachedAuth {
                        caller: caller.clone(),
                        expires_at: if stale { now + crate::service::TOKEN_TTL_MS } else { expires_at },
                        last_used_at: if stale { now } else { last_used_at },
                        auth_ver: gver,
                    },
                );
            }
        }
        if stale {
            self.enqueue_touch(&caller, now);
        }
        Ok((caller, stale, expires_at))
    }

    /// Authenticate a pre-hashed hex bearer token using the sharded cache.
    pub async fn authenticate_hash_cached(
        &self,
        token_hash: &str,
    ) -> MiniResult<(crate::service::Caller, bool, i64)> {
        if let Some(digest) = crate::events::hex_to_digest(token_hash) {
            let (caller, stale, exp) = self.authenticate_digest_cached(&digest).await?;
            return Ok(((*caller).clone(), stale, exp));
        }
        let hash_owned = token_hash.to_string();
        let (caller, stale, expires_at, _) = self
            .read(move |tx| crate::service::authenticate_hash(tx, &hash_owned))
            .await?;
        if stale {
            self.enqueue_touch(&caller, mini_contract::now_ms());
        }
        Ok((caller, stale, expires_at))
    }

    /// Authenticate a raw bearer token using the sharded cache + batched sliding expiry refresh.
    pub async fn authenticate_cached(
        &self,
        raw: &str,
    ) -> MiniResult<(crate::service::Caller, i64)> {
        if raw.is_empty() || raw.len() > 200 {
            return Err(MiniError::new(
                mini_contract::ErrorCode::Unauthenticated,
                "Sign in again: your session is missing or expired.",
            ));
        }
        let digest = crate::events::sha256_digest(raw);
        let (caller, _, expires_at) = self.authenticate_digest_cached(&digest).await?;
        Ok(((*caller).clone(), expires_at))
    }

    /// Check cached audience visibility for `(org_id, user_id, audience)` gated by granular versions.
    pub fn get_vis_cached(
        &self,
        org_id: &str,
        user_id: &str,
        audience: &crate::events::Audience,
    ) -> Option<bool> {
        let pver = self.perm_version();
        let uver = self.user_perm_version(user_id);
        let cver = match audience {
            crate::events::Audience::Conversation(cid) | crate::events::Audience::Message(cid, _) => {
                self.conv_perm_version(cid)
            }
            _ => 0,
        };
        let key = (org_id, user_id, audience);
        let idx = shard_idx(&key);
        let g = self.0.caches.vis[idx].read().ok()?;
        let &(cp, cu, cc, vis) = g.get(&key as &dyn VisKeyParts)?;
        (cp == pver && cu == uver && cc == cver).then_some(vis)
    }

    pub fn put_vis_cached(
        &self,
        org_id: &str,
        user_id: &str,
        audience: crate::events::Audience,
        ver: u64,
        visible: bool,
    ) {
        if ver != self.perm_version() {
            return;
        }
        let uver = self.user_perm_version(user_id);
        let cver = match &audience {
            crate::events::Audience::Conversation(cid) | crate::events::Audience::Message(cid, _) => {
                self.conv_perm_version(cid)
            }
            _ => 0,
        };
        let idx = shard_idx(&(org_id, user_id, &audience));
        let key = VisKey { org: org_id.to_string(), user: user_id.to_string(), audience };
        if let Ok(mut wg) = self.0.caches.vis[idx].write() {
            if wg.len() >= VIS_SHARD_MAX {
                wg.retain(|_, (v, _, _, _)| *v == ver);
                if wg.len() >= VIS_SHARD_MAX {
                    let mut drop_n = wg.len() / 2;
                    wg.retain(|_, _| {
                        if drop_n > 0 {
                            drop_n -= 1;
                            false
                        } else {
                            true
                        }
                    });
                }
            }
            wg.insert(key, (ver, uver, cver, visible));
        }
    }

    /// Cached collab presence access lookup (0 SQLite reads and 0 heap allocations on cursor/drag heartbeats!).
    pub fn get_presence_access(
        &self,
        org: &str,
        scope_kind: &str,
        scope_id: &str,
        user_id: &str,
    ) -> Option<CachedCollabPresenceAccess> {
        let pver = self.perm_version();
        let uver = self.user_perm_version(user_id);
        let lookup = (org, scope_kind, scope_id, user_id);
        let idx = shard_idx(&lookup);
        let g = self.0.caches.presence[idx].read().ok()?;
        let entry = g.get(&lookup as &dyn PresenceKeyParts)?;
        (entry.perm_ver == pver && entry.user_perm_ver == uver).then(|| entry.clone())
    }

    pub fn put_presence_access(
        &self,
        org: &str,
        scope_kind: &str,
        scope_id: &str,
        user_id: &str,
        access: CachedCollabPresenceAccess,
    ) {
        let pver = access.perm_ver;
        if pver != self.perm_version() || access.user_perm_ver != self.user_perm_version(user_id) {
            return;
        }
        let lookup = (org, scope_kind, scope_id, user_id);
        let idx = shard_idx(&lookup);
        let key = PresenceKey {
            org: org.into(),
            scope_kind: scope_kind.into(),
            scope_id: scope_id.into(),
            user_id: user_id.into(),
        };
        if let Ok(mut wg) = self.0.caches.presence[idx].write() {
            if wg.len() >= PRESENCE_SHARD_MAX {
                wg.retain(|_, e| e.perm_ver == pver);
                if wg.len() >= PRESENCE_SHARD_MAX {
                    wg.clear();
                }
            }
            wg.insert(key, access);
        }
    }

    /// Enqueue a sliding-expiry touch to be flushed in a single batched write transaction,
    /// eliminating per-request writer contention across 1M+ connected Minis.
    pub fn enqueue_touch(&self, caller: &crate::service::Caller, now: i64) {
        let idx = shard_idx(&caller.token_id);
        {
            let mut g = self.0.caches.touches[idx]
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            g.insert(
                caller.token_id.clone(),
                TouchEntry {
                    device_id: caller.device_id.clone(),
                    at: now,
                },
            );
        }
        if self
            .0
            .caches
            .touch_flushing
            .compare_exchange(
                false,
                true,
                std::sync::atomic::Ordering::AcqRel,
                std::sync::atomic::Ordering::Acquire,
            )
            .is_ok()
        {
            let store = self.clone();
            if let Ok(handle) = tokio::runtime::Handle::try_current() {
                handle.spawn(async move {
                    loop {
                        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                        let mut batch = Vec::new();
                        for shard in &store.0.caches.touches {
                            let mut g = shard.lock().unwrap_or_else(|e| e.into_inner());
                            if !g.is_empty() {
                                for (token_id, entry) in g.drain() {
                                    batch.push((token_id, entry));
                                }
                            }
                        }
                        if !batch.is_empty() {
                            for chunk in batch.chunks(2000) {
                                let items: Vec<(String, Option<String>, i64)> = chunk
                                    .iter()
                                    .map(|(tid, e)| (tid.clone(), e.device_id.clone(), e.at))
                                    .collect();
                                let _ = store
                                    .write(move |tx| {
                                        for (tid, dev, at) in items {
                                            let _ = tx.touch_token(
                                                &tid,
                                                at,
                                                at + crate::service::TOKEN_TTL_MS,
                                            );
                                            if let Some(d) = dev {
                                                let _ = tx.touch_device(&d, at);
                                            }
                                        }
                                        Ok(())
                                    })
                                    .await;
                            }
                        }
                        store
                            .0
                            .caches
                            .touch_flushing
                            .store(false, std::sync::atomic::Ordering::Release);
                        let any_left = store.0.caches.touches.iter().any(|s| {
                            !s.lock().unwrap_or_else(|e| e.into_inner()).is_empty()
                        });
                        if !any_left
                            || store
                                .0
                                .caches
                                .touch_flushing
                                .compare_exchange(
                                    false,
                                    true,
                                    std::sync::atomic::Ordering::AcqRel,
                                    std::sync::atomic::Ordering::Acquire,
                                )
                                .is_err()
                        {
                            break;
                        }
                    }
                });
            } else {
                self.0
                    .caches
                    .touch_flushing
                    .store(false, std::sync::atomic::Ordering::Release);
            }
        }
    }

    /// What the portal has seen of its live parts (`GET /admin/health`).
    pub fn health(&self) -> &Arc<crate::health::HealthBoard> {
        &self.0.health
    }

    /// The real-time event hub for this store.
    pub fn events(&self) -> &Arc<EventHub> {
        &self.0.events
    }

    /// Read-only (deferred) transaction.
    pub async fn read<T, F>(&self, f: F) -> MiniResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&mut Tx<'_>) -> MiniResult<T> + Send + 'static,
    {
        let backend = self.0.backend.clone();
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.0.db_pool.read_q.push(Box::new(move || {
            let res = backend_run(&backend, false, f).map(|(out, _, _)| out);
            let _ = tx.send(res);
        }))?;
        rx.await
            .map_err(|_| MiniError::internal("database worker cancelled"))?
    }

    /// Write (immediate) transaction; everything inside commits or rolls back together.
    pub async fn write<T, F>(&self, f: F) -> MiniResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&mut Tx<'_>) -> MiniResult<T> + Send + 'static,
    {
        self.write_after_commit(f, |_, out| out).await
    }

    /// On a successful commit, run `after_commit` on the write worker after publishing audit events
    /// and before sending the result. Dropping an already queued write's future leaves its callback in place.
    pub(crate) async fn write_after_commit<T, U, F, C>(&self, f: F, after_commit: C) -> MiniResult<U>
    where
        T: Send + 'static,
        U: Send + 'static,
        F: FnOnce(&mut Tx<'_>) -> MiniResult<T> + Send + 'static,
        C: FnOnce(&EventHub, T) -> U + Send + 'static,
    {
        let hub = self.0.events.clone();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let out_slot: Arc<std::sync::Mutex<Option<T>>> = Arc::new(std::sync::Mutex::new(None));
        let out_write = out_slot.clone();
        let mut f = Some(f);
        let run: WriteJob = Box::new(move |db| {
            let func = f
                .take()
                .ok_or_else(|| MiniError::internal("transaction closure ran twice"))?;
            let val = func(db)?;
            *out_write.lock().unwrap_or_else(|e| e.into_inner()) = Some(val);
            Ok(())
        });
        let finish: Box<dyn FnOnce(MiniResult<()>) + Send + 'static> = Box::new(move |res| {
            let mapped = res.and_then(|()| {
                let val = out_slot
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .take()
                    .ok_or_else(|| MiniError::internal("transaction produced no result"))?;
                Ok(after_commit(&hub, val))
            });
            let _ = tx.send(mapped);
        });
        self.0.db_pool.write_q.push(QueuedWrite { run, finish })?;
        rx.await
            .map_err(|_| MiniError::internal("database worker cancelled"))?
    }

    /// Synchronous variant for use inside blocking code.
    pub fn write_blocking<T, F>(&self, f: F) -> MiniResult<T>
    where
        F: FnOnce(&mut Tx<'_>) -> MiniResult<T>,
    {
        let (out, audit, dirty) = backend_run(&self.0.backend, true, f)?;
        apply_dirty_info(&self.0.versions, &self.0.caches, &self.0.events, dirty);
        self.0.events.publish_audit(&audit);
        Ok(out)
    }
}

/// Runs `f` in one transaction. The audit rows it wrote are returned only when the transaction committed.
fn backend_run<T, F>(
    backend: &sqlite::SqliteBackend,
    write: bool,
    f: F,
) -> MiniResult<(T, Vec<AuditRow>, DirtyInfo)>
where
    F: FnOnce(&mut Tx<'_>) -> MiniResult<T>,
{
    let mut f = Some(f);
    let mut out = None;
    let mut audit = Vec::new();
    let mut dirty = DirtyInfo::default();
    backend.run(write, &mut |tx| {
        let f = f
            .take()
            .ok_or_else(|| MiniError::internal("transaction closure ran twice"))?;
        out = Some(f(tx)?);
        audit = tx.take_audit_log();
        dirty = tx.take_dirty_info();
        Ok(())
    })?;
    let out = out.ok_or_else(|| MiniError::internal("transaction produced no result"))?;
    Ok((out, audit, dirty))
}
