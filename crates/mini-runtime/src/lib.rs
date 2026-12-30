//! Headless worker runtime for Mini app actions (QuickJS via rquickjs).
//!
//! [`QuickJsExecutor`] implements [`mini_contract::WorkerExecutor`]. Each call runs in a QuickJS context
//! of its own, which no other call ever runs in, on a small pool of dedicated OS threads (never on the
//! host's tokio workers), so a CPU-bound or stuck worker cannot stall the host. The context is built ahead
//! of the call (bridges installed, prelude evaluated) and waits in the thread's pool; once the caller has
//! its answer the used context is dropped and collected and a new one is built for the next call. Compiled
//! module bytecode is cached per app version (keyed by version, package sha256 and the worker file's size +
//! mtime) and dropped after it has been idle for `Limits::idle_ms`; waiting contexts are dropped after
//! `IDLE_RUNTIME_TRIM_SECS`. So an idle app costs only its cached bytecode (typically a few KB) and an idle
//! host costs nothing until the first worker call spawns the pool threads.
//!
//! Inside the worker, `ctx.cap(...)` and `ctx.invoke(...)` are bridged to the host's
//! [`HostEnv::cap`] / [`HostEnv::invoke`]; their futures run on the host's tokio runtime.

use convert::{ConvertError, Text};
use mini_contract::{
    now_ms, ActivityEvent, Actor, CapOutput, Context, ErrorCode, Handler, HostEnv, InstalledApp,
    InvokeRequest, InvokeResponse, MiniError, MiniResult, RunStats, WorkerExecutor,
};
use rquickjs::{
    function::Async, Array, AsyncContext, AsyncRuntime, CatchResultExt, CaughtError, Coerced, Ctx,
    Function, Module, Object, Promise, TypedArray, Value as JsValue,
};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::{mpsc, oneshot, Notify};

pub use mini_contract;

mod budget;
mod convert;
mod tz;
mod weburl;

const PRELUDE: &str = include_str!("prelude.js");
// The `Intl` shim is a module of its own, evaluated in a context only when the worker first uses `Intl`.
const INTL: &str = include_str!("intl.js");
// Compiled once per process; never freed, so a context may keep pointing into them.
static PRELUDE_BYTECODE: OnceLock<Vec<u8>> = OnceLock::new();
static INTL_BYTECODE: OnceLock<Vec<u8>> = OnceLock::new();
const MAX_POOLED_RUNTIMES_PER_THREAD: usize = 4;
const MAX_CACHED_BYTECODE: usize = 256;
const MAX_CACHED_BYTECODE_BYTES: usize = 32 * 1024 * 1024;
const IDLE_RUNTIME_TRIM_SECS: u64 = 30;
const GC_THRESHOLD_BYTES: usize = 2 * 1024 * 1024;

struct CancelToken {
    flag: AtomicBool,
    notify: Notify,
}

impl CancelToken {
    fn new() -> Self {
        Self {
            flag: AtomicBool::new(false),
            notify: Notify::new(),
        }
    }

    fn cancel(&self) -> bool {
        let was = self.flag.swap(true, Ordering::SeqCst);
        self.notify.notify_waiters();
        !was
    }

    fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::Relaxed)
    }

    async fn wait(&self) {
        if self.flag.load(Ordering::Acquire) {
            return;
        }
        let notified = self.notify.notified();
        if self.flag.load(Ordering::Acquire) {
            return;
        }
        notified.await;
    }
}

/// Resource limits for worker calls.
#[derive(Debug, Clone)]
pub struct Limits {
    /// Timeout when the action does not set `timeoutMs` (ms). Default 30 000.
    pub default_timeout_ms: u64,
    /// Upper bound for an action's `timeoutMs` (ms). Default 600 000.
    pub max_timeout_ms: u64,
    /// QuickJS heap limit per call (bytes). Default 64 MB.
    pub heap_bytes: usize,
    /// QuickJS stack limit (bytes). Default 1 MB; pool threads get `stack_bytes + 4 MB` of native stack.
    pub stack_bytes: usize,
    /// Number of pool threads (spawned lazily on first call). Default: min(available cores, 4), at least 2.
    pub threads: usize,
    /// Maximum accepted, unsettled worker calls across all apps.
    pub max_outstanding: usize,
    /// Maximum accepted, unsettled worker calls for one app.
    pub max_outstanding_per_app: usize,
    /// Drop cached bytecode of apps idle this long (ms). Default 5 minutes.
    pub idle_ms: u64,
    /// Max size of the worker source file (bytes). Default 8 MB.
    pub max_source_bytes: u64,
    /// Max log lines kept per call (for activity detail / error detail). Default 100.
    pub max_log_lines: usize,
}

impl Default for Limits {
    fn default() -> Self {
        let cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(2);
        Self {
            default_timeout_ms: 30_000,
            max_timeout_ms: 600_000,
            heap_bytes: 64 * 1024 * 1024,
            stack_bytes: 1024 * 1024,
            threads: cores.clamp(2, 4),
            max_outstanding: 32,
            max_outstanding_per_app: 16,
            idle_ms: 5 * 60 * 1000,
            max_source_bytes: 8 * 1024 * 1024,
            max_log_lines: 100,
        }
    }
}

/// The QuickJS worker executor. Cheap to clone (shared inner state).
#[derive(Clone)]
pub struct QuickJsExecutor {
    inner: Arc<Inner>,
}

struct Inner {
    limits: Limits,
    pool: OnceLock<Vec<PoolThread>>,
    cache: std::sync::RwLock<HashMap<CacheMapKey, CacheEntry>>,
    /// Verified canonical worker paths keyed by `(dir, rel)` with zero-alloc borrowed lookups to avoid 2× `canonicalize()` per call.
    path_cache: std::sync::RwLock<HashMap<PathCacheKey, PathBuf>>,
    /// Calls in flight: `(call id, app id, cancel token)`, so `stop(app)` can cancel them immediately.
    running: Mutex<Vec<(u64, String, Arc<CancelToken>)>>,
    next_call: AtomicUsize,
    admission: Mutex<Admission>,
    /// Calls that found no context waiting and built one before they could run.
    cold_starts: AtomicUsize,
    /// Worker sources compiled to bytecode (cache misses that reached the compiler).
    compiles: AtomicUsize,
    /// Compile locks of the worker versions being compiled right now, keyed `(app id, worker, version)`.
    flights: Mutex<HashMap<(String, String, String), Weak<CompileLock>>>,
    /// QuickJS runtimes created, over all pool threads (a runtime serves context after context while calls end cleanly).
    runtimes: Arc<AtomicUsize>,
    /// Tests: how many of the next pool thread starts fail.
    #[cfg(test)]
    fail_spawns: AtomicUsize,
    /// Prepared contexts waiting for a call, over all pool threads.
    pooled: Arc<AtomicUsize>,
}

#[derive(Default)]
struct Admission {
    total: usize,
    apps: HashMap<String, usize>,
}

/// Owned by the job until execution and cleanup finish, even if its caller drops.
struct AdmissionPermit {
    inner: Arc<Inner>,
    app_id: String,
}
impl Drop for AdmissionPermit {
    fn drop(&mut self) {
        let mut a = lock(&self.inner.admission);
        a.total -= 1;
        let count = a.apps.get_mut(&self.app_id).expect("admitted app");
        *count -= 1;
        if *count == 0 {
            a.apps.remove(&self.app_id);
        }
    }
}

/// What a pool thread's load counts for a call it is running, and for one it has answered and is cleaning up
/// after: a new call goes to an idle thread first, then to one that is only cleaning up, and never queues
/// behind a running call while such a thread exists.
const LOAD_RUNNING: usize = 2;
const LOAD_RETIRING: usize = 1;

/// One job's share of its thread's load, taken off as the job goes: down to `LOAD_RETIRING` when the call is
/// answered, the rest when the job is over (however it ends).
struct LoadShare {
    load: Arc<AtomicUsize>,
    held: usize,
}

impl LoadShare {
    fn answered(&mut self) {
        let done = self.held.saturating_sub(LOAD_RETIRING);
        self.held -= done;
        self.load.fetch_sub(done, Ordering::SeqCst);
    }
}

impl Drop for LoadShare {
    fn drop(&mut self) {
        self.load.fetch_sub(self.held, Ordering::SeqCst);
    }
}

/// One pool thread, as the dispatcher sees it.
struct PoolThread {
    index: usize,
    /// The thread's queue. `None` while the thread is down (it could not be started, or its queue closed); the
    /// dispatcher restarts it, at most once per [`POOL_THREAD_RESTART_EVERY`].
    tx: Mutex<Option<mpsc::UnboundedSender<Job>>>,
    /// When the dispatcher last tried to (re)start the thread.
    started_at: Mutex<Instant>,
    load: Arc<AtomicUsize>,
    /// Non-zero while the thread runs JavaScript (see [`budget::Timed`]): a job sent to it now waits for that script.
    in_js: Arc<AtomicUsize>,
}

/// How often the dispatcher tries to bring back a pool thread that is down.
const POOL_THREAD_RESTART_EVERY: Duration = Duration::from_secs(1);

impl PoolThread {
    /// The thread's queue when the thread is up.
    fn sender(&self) -> Option<mpsc::UnboundedSender<Job>> {
        let mut tx = lock(&self.tx);
        if tx.as_ref().is_some_and(|t| t.is_closed()) {
            tracing::error!(
                "worker pool thread {} stopped; it is restarted on a later call",
                self.index
            );
            *tx = None;
        }
        tx.clone()
    }

    /// Starts the thread again when it is down and the last try is long enough ago.
    fn revive(&self, inner: &Arc<Inner>) {
        if lock(&self.tx).is_some() {
            return;
        }
        {
            let mut at = lock(&self.started_at);
            if at.elapsed() < POOL_THREAD_RESTART_EVERY {
                return;
            }
            *at = Instant::now();
        }
        match spawn_pool_thread(inner, self.index, self.load.clone(), self.in_js.clone()) {
            Ok(tx) => *lock(&self.tx) = Some(tx),
            Err(e) => tracing::error!(
                "worker pool thread {} could not be restarted: {e}",
                self.index
            ),
        }
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
struct CacheKey {
    version: String,
    sha256: String,
    path: PathBuf,
    len: u64,
    mtime: Option<SystemTime>,
}

struct CacheEntry {
    key: CacheKey,
    bytecode: Arc<Vec<u8>>,
    last_used_ms: std::sync::atomic::AtomicU64,
}

#[derive(Clone, PartialEq, Eq)]
struct CacheMapKey(String, String);

trait CacheMapKeyLike {
    fn parts(&self) -> (&str, &str);
}

impl CacheMapKeyLike for CacheMapKey {
    #[inline]
    fn parts(&self) -> (&str, &str) {
        (self.0.as_str(), self.1.as_str())
    }
}

impl CacheMapKeyLike for (&str, &str) {
    #[inline]
    fn parts(&self) -> (&str, &str) {
        (self.0, self.1)
    }
}

impl<'a> std::borrow::Borrow<dyn CacheMapKeyLike + 'a> for CacheMapKey {
    #[inline]
    fn borrow(&self) -> &(dyn CacheMapKeyLike + 'a) {
        self
    }
}

impl PartialEq for dyn CacheMapKeyLike + '_ {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.parts() == other.parts()
    }
}

impl Eq for dyn CacheMapKeyLike + '_ {}

impl std::hash::Hash for dyn CacheMapKeyLike + '_ {
    #[inline]
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        self.parts().hash(state);
    }
}

impl std::hash::Hash for CacheMapKey {
    #[inline]
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        self.parts().hash(state);
    }
}

#[derive(Clone, PartialEq, Eq)]
struct PathCacheKey(PathBuf, String);

trait PathCacheKeyLike {
    fn parts(&self) -> (&Path, &str);
}

impl PathCacheKeyLike for PathCacheKey {
    #[inline]
    fn parts(&self) -> (&Path, &str) {
        (self.0.as_path(), self.1.as_str())
    }
}

impl PathCacheKeyLike for (&Path, &str) {
    #[inline]
    fn parts(&self) -> (&Path, &str) {
        (self.0, self.1)
    }
}

impl<'a> std::borrow::Borrow<dyn PathCacheKeyLike + 'a> for PathCacheKey {
    #[inline]
    fn borrow(&self) -> &(dyn PathCacheKeyLike + 'a) {
        self
    }
}

impl PartialEq for dyn PathCacheKeyLike + '_ {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.parts() == other.parts()
    }
}

impl Eq for dyn PathCacheKeyLike + '_ {}

impl std::hash::Hash for dyn PathCacheKeyLike + '_ {
    #[inline]
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        self.parts().hash(state);
    }
}

impl std::hash::Hash for PathCacheKey {
    #[inline]
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        self.parts().hash(state);
    }
}

#[inline]
fn now_u64() -> u64 {
    now_ms().max(0) as u64
}

enum Code {
    Bytecode(Arc<Vec<u8>>),
    Source(String, CompileSink),
}

/// Held while one call compiles a worker version (see [`CompileSink`]).
type CompileLock = tokio::sync::Mutex<()>;

/// Where a call that compiles the worker puts the bytecode: into the cache the moment it compiles, whatever the
/// module or the action does next (a worker that throws still compiles once). Holds the worker version's compile
/// lock until then, so concurrent first calls wait for this bytecode instead of compiling their own; dropped
/// without storing (a syntax error, a cancelled call), it lets the next waiter compile.
struct CompileSink {
    inner: Arc<Inner>,
    app_id: String,
    rel_worker: String,
    key: CacheKey,
    _flight: tokio::sync::OwnedMutexGuard<()>,
}

impl CompileSink {
    fn store(self, bytecode: Vec<u8>) {
        self.inner
            .store_bytecode(self.app_id, self.rel_worker, self.key, bytecode);
    }
}

struct Job {
    app: InstalledApp,
    action: String,
    input: Value,
    actor: Actor,
    context: Context,
    task: Option<String>,
    env: Arc<dyn HostEnv>,
    rel_worker: String,
    timeout: Duration,
    cancel: Arc<CancelToken>,
    host: Option<tokio::runtime::Handle>,
    reply: oneshot::Sender<MiniResult<(Value, RunStats)>>,
    /// Where to store freshly compiled bytecode.
    inner: Arc<Inner>,
    permit: AdmissionPermit,
}

struct LogLine {
    level: String,
    text: String,
    at: i64,
}

impl QuickJsExecutor {
    pub fn new(limits: Limits) -> Self {
        Self {
            inner: Arc::new(Inner {
                limits,
                pool: OnceLock::new(),
                cache: std::sync::RwLock::new(HashMap::new()),
                path_cache: std::sync::RwLock::new(HashMap::new()),
                running: Mutex::new(Vec::new()),
                next_call: AtomicUsize::new(1),
                admission: Mutex::new(Admission::default()),
                cold_starts: AtomicUsize::new(0),
                compiles: AtomicUsize::new(0),
                flights: Mutex::new(HashMap::new()),
                runtimes: Arc::new(AtomicUsize::new(0)),
                pooled: Arc::new(AtomicUsize::new(0)),
                #[cfg(test)]
                fail_spawns: AtomicUsize::new(0),
            }),
        }
    }

    pub fn limits(&self) -> &Limits {
        &self.inner.limits
    }

    /// How many calls so far found no prepared context waiting on their pool thread and built one first (the
    /// first call on a thread, a call after an idle spell, more calls at once than contexts waiting).
    pub fn cold_starts(&self) -> usize {
        self.inner.cold_starts.load(Ordering::Relaxed)
    }

    /// How many times a worker's source was compiled to bytecode (each a bytecode cache miss).
    pub fn compiles(&self) -> usize {
        self.inner.compiles.load(Ordering::Relaxed)
    }

    /// How many QuickJS runtimes have been created. A runtime is used again after a call that ended normally or
    /// threw an ordinary error; it is replaced after a timeout, a stop, running out of heap or stack, or leftovers.
    pub fn runtimes_started(&self) -> usize {
        self.inner.runtimes.load(Ordering::Relaxed)
    }

    /// How many prepared contexts are waiting for a call right now, over all pool threads. Zero once the
    /// executor has been idle for a while: they are dropped like idle bytecode.
    pub fn pooled_contexts(&self) -> usize {
        self.inner.pooled.load(Ordering::Relaxed)
    }

    /// Number of apps with cached bytecode (after evicting idle entries).
    pub fn cached_apps(&self) -> usize {
        self.inner.evict_idle();
        self.inner.cache.read().unwrap_or_else(|e| e.into_inner()).len()
    }

    /// Drop cached bytecode for an app (e.g. on uninstall or update). Versions are also checked on every call.
    pub fn invalidate(&self, app_id: &str) {
        self.inner
            .cache
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|k, _| k.0 != app_id);
        self.inner
            .path_cache
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
    }
}

impl Default for QuickJsExecutor {
    fn default() -> Self {
        Self::new(Limits::default())
    }
}

impl Inner {
    fn admit(self: &Arc<Self>, app_id: &str) -> MiniResult<AdmissionPermit> {
        let mut a = lock(&self.admission);
        let app_count = a.apps.get(app_id).copied().unwrap_or(0);
        if a.total >= self.limits.max_outstanding
            || app_count >= self.limits.max_outstanding_per_app
        {
            return Err(MiniError::rate_limited(
                "Mini is busy running app actions. Try again when some work finishes.",
                1000,
            ));
        }
        a.total += 1;
        *a.apps.entry(app_id.to_owned()).or_default() += 1;
        Ok(AdmissionPermit {
            inner: self.clone(),
            app_id: app_id.to_owned(),
        })
    }

    fn pool(self: &Arc<Self>) -> &[PoolThread] {
        self.pool.get_or_init(|| {
            (0..self.limits.threads.max(1))
                .map(|index| {
                    let (load, in_js) =
                        (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
                    let tx = spawn_pool_thread(self, index, load.clone(), in_js.clone())
                        .inspect_err(|e| {
                            tracing::error!("worker pool thread {index} could not start: {e}")
                        })
                        .ok();
                    PoolThread {
                        index,
                        tx: Mutex::new(tx),
                        started_at: Mutex::new(Instant::now()),
                        load,
                        in_js,
                    }
                })
                .collect()
        })
    }

    /// Hands a job to a pool thread: one that is up, under its share of the calls, and not running JavaScript right now
    /// (a long script there would hold the job up) if there is one, the least loaded among equals. Threads that are down
    /// are restarted on the way; the job comes back as an error only when no thread takes it.
    fn dispatch(self: &Arc<Self>, mut job: Job) -> MiniResult<()> {
        let pool = self.pool();
        // A thread's fair share of the calls the executor accepts at once.
        let cap = self.limits.max_outstanding.div_ceil(pool.len()).max(1) * LOAD_RUNNING;
        // Fast path: pick the single best thread without heap allocation or sorting.
        type Candidate<'a> = ((bool, bool, usize, usize), &'a PoolThread, mpsc::UnboundedSender<Job>);
        let mut best: Option<Candidate<'_>> = None;
        for t in pool {
            t.revive(self);
            let Some(tx) = t.sender() else { continue };
            let load = t.load.load(Ordering::Acquire);
            let rank = (load >= cap, t.in_js.load(Ordering::Acquire) > 0, load, t.index);
            if best.as_ref().is_none_or(|(br, _, _)| rank < *br) {
                best = Some((rank, t, tx));
            }
        }
        if let Some((_, t, tx)) = best {
            t.load.fetch_add(LOAD_RUNNING, Ordering::SeqCst);
            match tx.send(job) {
                Ok(()) => return Ok(()),
                Err(mpsc::error::SendError(back)) => {
                    t.load.fetch_sub(LOAD_RUNNING, Ordering::SeqCst);
                    job = back;
                    t.sender();
                }
            }
        }
        // Rare fallback if the winning thread closed between sender() and send(): try any remaining live thread.
        for t in pool {
            t.revive(self);
            let Some(tx) = t.sender() else { continue };
            t.load.fetch_add(LOAD_RUNNING, Ordering::SeqCst);
            match tx.send(job) {
                Ok(()) => return Ok(()),
                Err(mpsc::error::SendError(back)) => {
                    t.load.fetch_sub(LOAD_RUNNING, Ordering::SeqCst);
                    job = back;
                    t.sender();
                }
            }
        }
        Err(MiniError::internal("worker runtime is not running"))
    }

    fn evict_idle(&self) {
        let now = now_u64();
        let idle_ms = self.limits.idle_ms;
        let any_expired = {
            let c = self.cache.read().unwrap_or_else(|e| e.into_inner());
            c.values()
                .any(|e| now.saturating_sub(e.last_used_ms.load(Ordering::Relaxed)) >= idle_ms)
        };
        if any_expired {
            let mut c = self.cache.write().unwrap_or_else(|e| e.into_inner());
            c.retain(|_, e| now.saturating_sub(e.last_used_ms.load(Ordering::Relaxed)) < idle_ms);
        }
    }

    /// Zero-stat, zero-alloc lookup for immutable installed packages (`source != "dev"` and non-empty `sha256`).
    fn lookup_immutable(
        &self,
        app_id: &str,
        rel_worker: &str,
        version: &str,
        sha256: &str,
    ) -> Option<Arc<Vec<u8>>> {
        let now = now_u64();
        let idle_ms = self.limits.idle_ms;
        let query = (app_id, rel_worker);
        let c = self.cache.read().unwrap_or_else(|e| e.into_inner());
        match c.get(&query as &dyn CacheMapKeyLike) {
            Some(e)
                if now.saturating_sub(e.last_used_ms.load(Ordering::Relaxed)) < idle_ms
                    && e.key.version == version
                    && e.key.sha256 == sha256 =>
            {
                e.last_used_ms.store(now, Ordering::Relaxed);
                Some(e.bytecode.clone())
            }
            _ => None,
        }
    }

    fn lookup(&self, app_id: &str, rel_worker: &str, key: &CacheKey) -> Option<Arc<Vec<u8>>> {
        let now = now_u64();
        let idle_ms = self.limits.idle_ms;
        let query = (app_id, rel_worker);
        let stale = {
            let c = self.cache.read().unwrap_or_else(|e| e.into_inner());
            match c.get(&query as &dyn CacheMapKeyLike) {
                Some(e)
                    if &e.key == key
                        && now.saturating_sub(e.last_used_ms.load(Ordering::Relaxed)) < idle_ms =>
                {
                    e.last_used_ms.store(now, Ordering::Relaxed);
                    return Some(e.bytecode.clone());
                }
                Some(_) => true,
                None => false,
            }
        };
        if stale {
            self.cache
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&query as &dyn CacheMapKeyLike);
        }
        None
    }

    fn store_bytecode(&self, app_id: String, rel_worker: String, key: CacheKey, bc: Vec<u8>) {
        let now = now_u64();
        let incoming_bytes = bc.len();
        let map_key = CacheMapKey(app_id, rel_worker);
        let mut c = self.cache.write().unwrap_or_else(|e| e.into_inner());
        // Drop an existing copy of this key first so count and byte totals reflect the replacement accurately.
        c.remove(&map_key);
        let total_bytes: usize = c.values().map(|e| e.bytecode.len()).sum();
        if c.len() >= MAX_CACHED_BYTECODE
            || total_bytes.saturating_add(incoming_bytes) > MAX_CACHED_BYTECODE_BYTES
        {
            let idle_ms = self.limits.idle_ms;
            c.retain(|_, e| now.saturating_sub(e.last_used_ms.load(Ordering::Relaxed)) < idle_ms);
            let mut cur_bytes: usize = c.values().map(|e| e.bytecode.len()).sum();
            while !c.is_empty()
                && (c.len() >= MAX_CACHED_BYTECODE
                    || cur_bytes.saturating_add(incoming_bytes) > MAX_CACHED_BYTECODE_BYTES)
            {
                let Some(oldest) = c
                    .iter()
                    .min_by_key(|(_, e)| e.last_used_ms.load(Ordering::Relaxed))
                    .map(|(k, _)| k.clone())
                else {
                    break;
                };
                if let Some(removed) = c.remove(&oldest) {
                    cur_bytes = cur_bytes.saturating_sub(removed.bytecode.len());
                }
            }
        }
        c.insert(
            map_key,
            CacheEntry {
                key,
                bytecode: Arc::new(bc),
                last_used_ms: std::sync::atomic::AtomicU64::new(now),
            },
        );
    }
    /// The compile lock of one worker version, shared by the calls that want it right now.
    fn flight(&self, app_id: &str, rel_worker: &str, version: &str) -> Arc<CompileLock> {
        let mut flights = lock(&self.flights);
        flights.retain(|_, f| f.strong_count() > 0);
        let key = (app_id.to_owned(), rel_worker.to_owned(), version.to_owned());
        if let Some(f) = flights.get(&key).and_then(Weak::upgrade) {
            return f;
        }
        let f = Arc::new(CompileLock::new(()));
        flights.insert(key, Arc::downgrade(&f));
        f
    }

    fn resolve_worker_path(&self, app: &InstalledApp, rel: &str) -> MiniResult<PathBuf> {
        let rel_path = Path::new(rel);
        if rel_path.is_absolute()
            || rel_path
                .components()
                .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
        {
            return Err(MiniError::invalid(
                "entry.worker must be a relative path inside the package",
            ));
        }
        if app.source != "dev" {
            let query = (app.dir.as_path(), rel);
            if let Some(p) = self
                .path_cache
                .read()
                .unwrap_or_else(|e| e.into_inner())
                .get(&query as &dyn PathCacheKeyLike)
            {
                return Ok(p.clone());
            }
        }
        let dir = app.dir.canonicalize().map_err(|e| {
            MiniError::not_found(format!("package folder missing for {}: {e}", app.id))
        })?;
        let full = dir.join(rel_path).canonicalize().map_err(|e| {
            MiniError::not_found(format!("worker file missing for {}: {e}", app.id))
        })?;
        if !full.starts_with(&dir) {
            return Err(MiniError::invalid(
                "entry.worker escapes the package folder",
            ));
        }
        if app.source != "dev" {
            let mut map = self.path_cache.write().unwrap_or_else(|e| e.into_inner());
            if map.len() > 256 {
                map.clear();
            }
            map.insert(PathCacheKey(app.dir.clone(), rel.to_string()), full.clone());
        }
        Ok(full)
    }
}

/// Starts pool thread `index`, answering its queue. Thread 0 also sweeps the bytecode cache.
fn spawn_pool_thread(
    inner: &Arc<Inner>,
    index: usize,
    load: Arc<AtomicUsize>,
    in_js: Arc<AtomicUsize>,
) -> std::io::Result<mpsc::UnboundedSender<Job>> {
    #[cfg(test)]
    if inner.fail_spawns.load(Ordering::SeqCst) > 0 {
        inner.fail_spawns.fetch_sub(1, Ordering::SeqCst);
        return Err(std::io::Error::other("injected start failure"));
    }
    let native_stack = inner.limits.stack_bytes + 4 * 1024 * 1024;
    let limits = inner.limits.clone();
    let cache = (index == 0).then(|| Arc::downgrade(inner));
    let (pooled, started) = (inner.pooled.clone(), inner.runtimes.clone());
    let (tx, mut rx) = mpsc::unbounded_channel::<Job>();
    let load_t = load;
    std::thread::Builder::new()
        .name(format!("mini-js-{index}"))
        .stack_size(native_stack)
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_current_thread()
                .enable_time()
                .build()
            {
                Ok(rt) => rt,
                Err(e) => {
                    tracing::error!("worker pool thread could not start: {e}");
                    return;
                }
            };
            let local = tokio::task::LocalSet::new();
            let rt_pool = RuntimePool::new(pooled, started, in_js);
            local.block_on(&rt, async move {
                // A prepared context waits no longer than an app's bytecode does, and never long: what an idle
                // thread holds is gone after one or two sweeps.
                let trim_age = Duration::from_secs(IDLE_RUNTIME_TRIM_SECS)
                    .min(Duration::from_millis(limits.idle_ms.max(20)));
                let sweep_every = trim_age;
                let start = tokio::time::Instant::now() + sweep_every;
                let mut sweep = tokio::time::interval_at(start, sweep_every);
                sweep.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                loop {
                    let job = tokio::select! {
                        job = rx.recv() => job,
                        _ = sweep.tick() => {
                            rt_pool.trim(trim_age);
                            if let Some(inner) = cache.as_ref().and_then(Weak::upgrade) {
                                inner.evict_idle();
                            }
                            continue;
                        }
                    };
                    let Some(job) = job else { break };
                    let share = LoadShare {
                        load: load_t.clone(),
                        held: LOAD_RUNNING,
                    };
                    let limits = limits.clone();
                    let pool = rt_pool.clone();
                    tokio::task::spawn_local(run_job(job, limits, pool, share));
                }
            });
        })?;
    Ok(tx)
}

/// Sets `cancel` when the caller drops the future (so the interrupt handler stops the JS) and
/// removes the call from the in-flight list.
struct CancelOnDrop {
    cancel: Arc<CancelToken>,
    inner: Arc<Inner>,
    call_id: u64,
}
impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.cancel.cancel();
        lock(&self.inner.running).retain(|(id, _, _)| *id != self.call_id);
    }
}

impl WorkerExecutor for QuickJsExecutor {
    fn run(
        &self,
        app: InstalledApp,
        action: String,
        input: Value,
        actor: Actor,
        context: Context,
        task: Option<String>,
        env: Arc<dyn HostEnv>,
    ) -> mini_contract::BoxFuture<'static, MiniResult<Value>> {
        let f = self.run_measured(app, action, input, actor, context, task, env);
        Box::pin(async move { f.await.map(|(v, _)| v) })
    }

    fn run_measured(
        &self,
        app: InstalledApp,
        action: String,
        input: Value,
        actor: Actor,
        context: Context,
        task: Option<String>,
        env: Arc<dyn HostEnv>,
    ) -> mini_contract::BoxFuture<'static, MiniResult<(Value, RunStats)>> {
        let inner = self.inner.clone();
        Box::pin(async move {
            let limits = &inner.limits;
            let def = app.manifest.action(&action).ok_or_else(|| {
                MiniError::not_found(format!("{} has no action {action}", app.manifest.name))
            })?;
            if def.handler != Handler::Worker {
                return Err(MiniError::invalid(format!(
                    "action {action} is handled by the app's UI, not its worker"
                )));
            }
            // The app's small worker for what its widgets read, when it has one: loading the file is most of what such a call costs.
            let rel_worker = app
                .manifest
                .worker_for(&action)
                .ok_or_else(|| MiniError::invalid(format!("{} has no worker", app.manifest.name)))?
                .to_string();
            let rel_path = Path::new(&rel_worker);
            if rel_path.is_absolute()
                || rel_path
                    .components()
                    .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
            {
                return Err(MiniError::invalid(
                    "entry.worker must be a relative path inside the package",
                ));
            }
            let timeout_ms = def
                .timeout_ms
                .unwrap_or(limits.default_timeout_ms)
                .clamp(1, limits.max_timeout_ms);

            let permit = inner.admit(&app.id)?;
            let cancel = Arc::new(CancelToken::new());
            let call_id = inner.next_call.fetch_add(1, Ordering::SeqCst) as u64;
            lock(&inner.running).push((call_id, app.id.clone(), cancel.clone()));
            let _guard = CancelOnDrop {
                cancel: cancel.clone(),
                inner: inner.clone(),
                call_id,
            };
            let (reply, rx) = oneshot::channel();
            let job = Job {
                app,
                action,
                input,
                actor,
                context,
                task,
                env,
                rel_worker,
                timeout: Duration::from_millis(timeout_ms),
                cancel,
                host: tokio::runtime::Handle::try_current().ok(),
                reply,
                inner: inner.clone(),
                permit,
            };
            inner.dispatch(job)?;
            rx.await
                .unwrap_or_else(|_| Err(MiniError::internal("worker runtime stopped")))
        })
    }

    fn stop(&self, app_id: &str) -> usize {
        let running = lock(&self.inner.running);
        let mut n = 0;
        for (_, app, cancel) in running.iter() {
            if app == app_id && cancel.cancel() {
                n += 1;
            }
        }
        n
    }
}

// ---------------------------------------------------------------- execution

/// Host-side services lent to one call, shared (one `Arc`) by the JS bridge functions.
struct Bridge {
    env: Arc<dyn HostEnv>,
    actor: Actor,
    app_id: String,
    app_name: String,
    context: Context,
    task: Option<String>,
    host: Option<tokio::runtime::Handle>,
    deadline: Instant,
    logs: Arc<Mutex<Vec<LogLine>>>,
    max_log_lines: usize,
    /// The most a value the worker hands to the host may cost (`Limits::heap_bytes`).
    max_value_bytes: usize,
    /// Streams this call reads as they come (`ctx.capStream`), by the number the worker holds. Dropped with the call.
    streams: Mutex<HashMap<u32, Arc<OpenStream>>>,
}

/// One capability stream a worker is reading. Dropping it stops the host's side of it.
struct OpenStream {
    rx: tokio::sync::Mutex<StreamEnd>,
    host: AbortOnDrop,
}

struct StreamEnd {
    rx: tokio::sync::mpsc::UnboundedReceiver<MiniResult<Value>>,
    /// An error that came after chunks the worker has not had yet: told on its next read.
    failed: Option<MiniError>,
}

/// Counts what a stream hands to a worker. All of it together has the limit of one value handed across.
struct StreamLimit {
    max_bytes: usize,
    bytes: usize,
    chunks: usize,
}

impl StreamLimit {
    fn new(max_bytes: usize) -> Self {
        Self {
            max_bytes,
            bytes: 0,
            chunks: 0,
        }
    }

    fn take(&mut self, chunk: &Value) -> MiniResult<()> {
        if self.chunks >= MAX_STREAM_CHUNKS {
            return Err(MiniError::invalid(
                "capability stream is too long for a worker",
            ));
        }
        self.chunks += 1;
        self.bytes = self.bytes.saturating_add(json_len(chunk));
        if self.bytes > self.max_bytes {
            return Err(MiniError::invalid(format!(
                "capability stream is too large for a worker (limit {} MB)",
                self.max_bytes / (1024 * 1024)
            )));
        }
        Ok(())
    }
}

/// The call a context is running, if any. The bridge functions are installed when the context is built, ahead
/// of the call, and read the call from here: it is empty until the call starts and again once it is over.
/// (`Arc<Mutex<..>>`, not `Rc<RefCell<..>>`: rquickjs is built with `parallel`, which wants what crosses into
/// `async_with` to be `Send`. Only the pool thread ever touches it.)
type Slot = Arc<Mutex<Option<Arc<Bridge>>>>;

fn active(slot: &Slot) -> MiniResult<Arc<Bridge>> {
    lock(slot)
        .clone()
        .ok_or_else(|| MiniError::internal("the worker call is over"))
}

/// Aborts a host task when the JS side stops waiting for it (timeout, cancel).
struct AbortOnDrop(tokio::task::AbortHandle);
impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

const MAX_STREAM_CHUNKS: usize = 100_000;
/// Streams one worker call may read at once with `ctx.capStream`.
const MAX_OPEN_STREAMS: usize = 8;

/// How many bytes `v` is as JSON, without building the text.
fn json_len(v: &Value) -> usize {
    struct Count(usize);
    impl std::io::Write for Count {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0 += b.len();
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut n = Count(0);
    let _ = serde_json::to_writer(&mut n, v);
    n.0
}
const MAX_LOG_LINE: usize = 4096;
const INVOKE_WAIT_MS: u64 = 120_000;

/// What the prelude's `unwrap` reads: `{ok: value}` or `{err: {code, message, detail}}`.
fn envelope<'js>(ctx: &Ctx<'js>, res: MiniResult<Value>) -> rquickjs::Result<JsValue<'js>> {
    let out = Object::new(ctx.clone())?;
    match res {
        Ok(v) => out.prop("ok", convert::data(convert::json_to_js(ctx, &v)?))?,
        Err(e) => {
            let e = serde_json::to_value(&e).unwrap_or_else(
                |_| json!({ "code": "internal", "message": "unserializable result" }),
            );
            out.prop("err", convert::data(convert::json_to_js(ctx, &e)?))?
        }
    }
    Ok(out.into_value())
}

/// Why a value the worker handed over could not be read.
enum ArgStop<'js> {
    /// Reading it threw (a `toJSON`, a getter, a cycle): the thrown value, for the worker to catch.
    Thrown(JsValue<'js>),
    Invalid(String),
}

/// A value the worker hands to the host, read as `JSON.stringify` would write it; `{}` for `undefined` and for
/// what JSON cannot say (a function, a symbol).
fn read_arg<'js>(ctx: &Ctx<'js>, v: JsValue<'js>, max_bytes: usize) -> Result<Value, ArgStop<'js>> {
    if v.is_undefined() {
        return Ok(json!({}));
    }
    match convert::js_to_json(ctx, v, max_bytes) {
        Ok(v) => Ok(v.unwrap_or_else(|| json!({}))),
        Err(ConvertError::Js(e)) if e.is_exception() => Err(ArgStop::Thrown(ctx.catch())),
        Err(ConvertError::Js(e)) => Err(ArgStop::Invalid(e.to_string())),
        Err(ConvertError::Invalid(m)) => Err(ArgStop::Invalid(m)),
        Err(ConvertError::TooLarge) => Err(ArgStop::Invalid("the value is too large".into())),
    }
}

/// What the bridge function answers when `read_arg` stopped: the thrown value again, or an `invalid` envelope.
fn arg_stopped<'js>(
    ctx: &Ctx<'js>,
    stop: ArgStop<'js>,
    what: &str,
) -> rquickjs::Result<JsValue<'js>> {
    match stop {
        ArgStop::Thrown(v) => Err(ctx.throw(v)),
        ArgStop::Invalid(m) => envelope(
            ctx,
            Err(MiniError::invalid(format!("{what} is not JSON: {m}"))),
        ),
    }
}

impl Bridge {
    fn remaining(&self) -> Duration {
        self.deadline.saturating_duration_since(Instant::now())
    }

    async fn on_host<F>(&self, f: F) -> MiniResult<Value>
    where
        F: std::future::Future<Output = MiniResult<Value>> + Send + 'static,
    {
        match &self.host {
            Some(h) => {
                let jh = h.spawn(f);
                let _abort = AbortOnDrop(jh.abort_handle());
                jh.await
                    .unwrap_or_else(|_| Err(MiniError::internal("host call failed")))
            }
            None => f.await,
        }
    }

    async fn cap(&self, capability: String, op: String, args: Value) -> MiniResult<Value> {
        let fut = self.env.cap(
            self.actor.clone(),
            self.app_id.clone(),
            self.context.clone(),
            capability,
            op,
            args,
        );
        let max_bytes = self.max_value_bytes;
        self.on_host(async move {
            match fut.await? {
                CapOutput::Json(v) => Ok(v),
                CapOutput::Stream(mut s) => {
                    use futures_util::StreamExt;
                    let mut chunks = Vec::new();
                    // The chunks become one value in the worker: the same byte limit as any value handed across.
                    let mut limit = StreamLimit::new(max_bytes);
                    while let Some(c) = s.next().await {
                        limit.take(&c)?;
                        chunks.push(c);
                    }
                    Ok(Value::Array(chunks))
                }
            }
        })
        .await
    }

    /// `ctx.capStream`: starts the same capability call as [`Bridge::cap`] and answers the number to read it by.
    fn stream_open(&self, capability: String, op: String, args: Value) -> MiniResult<Value> {
        let mut streams = lock(&self.streams);
        if streams.len() >= MAX_OPEN_STREAMS {
            return Err(MiniError::invalid(format!(
                "a worker call may read at most {MAX_OPEN_STREAMS} streams at once"
            )));
        }
        let fut = self.env.cap(
            self.actor.clone(),
            self.app_id.clone(),
            self.context.clone(),
            capability,
            op,
            args,
        );
        let mut limit = StreamLimit::new(self.max_value_bytes);
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let pump = async move {
            match fut.await {
                Err(e) => drop(tx.send(Err(e))),
                Ok(CapOutput::Json(v)) => drop(tx.send(limit.take(&v).map(|()| v))),
                Ok(CapOutput::Stream(mut s)) => {
                    use futures_util::StreamExt;
                    while let Some(c) = s.next().await {
                        let part = limit.take(&c).map(|()| c);
                        let over = part.is_err();
                        if tx.send(part).is_err() || over {
                            break;
                        }
                    }
                }
            }
        };
        let task = match &self.host {
            Some(h) => h.spawn(pump),
            None => tokio::spawn(pump),
        };
        let id = streams.keys().max().map_or(1, |n| n.wrapping_add(1));
        streams.insert(
            id,
            Arc::new(OpenStream {
                rx: tokio::sync::Mutex::new(StreamEnd { rx, failed: None }),
                host: AbortOnDrop(task.abort_handle()),
            }),
        );
        Ok(json!(id))
    }

    /// Everything a stream has sent since the last read, waiting for the first of it; null once it is over.
    async fn stream_next(&self, id: u32) -> MiniResult<Value> {
        let Some(open) = lock(&self.streams).get(&id).cloned() else {
            return Ok(Value::Null);
        };
        let mut end = open.rx.lock().await;
        let first = match end.failed.take() {
            Some(e) => Some(Err(e)),
            None => end.rx.recv().await,
        };
        let mut chunks = match first {
            Some(Ok(c)) => vec![c],
            Some(Err(e)) => {
                self.stream_close(id);
                return Err(e);
            }
            None => {
                self.stream_close(id);
                return Ok(Value::Null);
            }
        };
        while let Ok(part) = end.rx.try_recv() {
            match part {
                Ok(c) => chunks.push(c),
                Err(e) => {
                    end.failed = Some(e);
                    break;
                }
            }
        }
        Ok(Value::Array(chunks))
    }

    fn stream_close(&self, id: u32) {
        if let Some(open) = lock(&self.streams).remove(&id) {
            // A read may still be waiting on it and hold it: stopping the host's side ends that read.
            open.host.0.abort();
        }
    }

    async fn invoke(&self, action: String, input: Value) -> MiniResult<Value> {
        // Agents stay agents (their rules and Ask/Full mode keep applying); anyone else calls as the app.
        let actor = if self.actor.is_agentic() {
            self.actor.clone()
        } else {
            Actor::App {
                app_id: self.app_id.clone(),
            }
        };
        let wait_ms = (self.remaining().as_millis() as u64).min(INVOKE_WAIT_MS);
        let req = InvokeRequest {
            action,
            input,
            context: Some(self.context.clone()),
            task: self.task.clone(),
            wait_ms,
            stain: None,
            private: None,
            claim: None,
            idempotency_key: None,
            attended: false,
        };
        let fut = self.env.invoke(actor, req);
        self.on_host(async move {
            match fut.await? {
                InvokeResponse::Ok { output, .. } => Ok(output),
                InvokeResponse::Pending {
                    request,
                    expires_at,
                    ..
                } => Err(MiniError::new(
                    ErrorCode::Timeout,
                    "The person has not decided on this request yet",
                )
                .with_detail(json!({ "request": request, "expiresAt": expires_at }))),
                InvokeResponse::Denied { error, .. } => Err(error),
            }
        })
        .await
    }

    /// `ctx.widgets.update(widgetId, data)`: hand new `WidgetData` for one of the app's own widgets to the widget runtime.
    fn widget_update(&self, widget: String, input: Value, data: Value) -> MiniResult<Value> {
        self.env
            .widget_push(&self.app_id, &self.context, &widget, &input, data)
    }

    async fn sleep(&self, ms: f64) {
        let ms = if ms.is_finite() && ms > 0.0 {
            ms as u64
        } else {
            0
        };
        let d = Duration::from_millis(ms);
        if d >= self.remaining() {
            // Would fire after the call's deadline: never fire; the call times out instead.
            std::future::pending::<()>().await;
        }
        tokio::time::sleep(d).await;
    }

    fn log(&self, level: &str, text: &str) {
        let text: String = if text.len() > MAX_LOG_LINE {
            let mut end = MAX_LOG_LINE;
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            format!("{}…", &text[..end])
        } else {
            text.to_string()
        };
        // What an app prints can be the person's own content (a chat, a page). The host log gets the text only
        // when asked for (`MINI_LOG_APP_CONSOLE=1`, developing an app); otherwise a line with the length. The
        // caller still receives the full `logs` of the call (data protection, log hygiene).
        let shown: &str = if app_console_in_log() {
            &text
        } else {
            "(text withheld from the host log)"
        };
        match level {
            "error" if tracing::enabled!(target: "mini_worker", tracing::Level::ERROR) => {
                let len = text.chars().count();
                tracing::error!(target: "mini_worker", app = %self.app_id, chars = len, "{shown}")
            }
            "warn" if tracing::enabled!(target: "mini_worker", tracing::Level::WARN) => {
                let len = text.chars().count();
                tracing::warn!(target: "mini_worker", app = %self.app_id, chars = len, "{shown}")
            }
            "debug" if tracing::enabled!(target: "mini_worker", tracing::Level::DEBUG) => {
                let len = text.chars().count();
                tracing::debug!(target: "mini_worker", app = %self.app_id, chars = len, "{shown}")
            }
            _ if tracing::enabled!(target: "mini_worker", tracing::Level::INFO) => {
                let len = text.chars().count();
                tracing::info!(target: "mini_worker", app = %self.app_id, chars = len, "{shown}")
            }
            _ => {}
        }
        let mut logs = lock(&self.logs);
        if logs.len() < self.max_log_lines {
            logs.push(LogLine {
                level: level.to_string(),
                text,
                at: now_ms(),
            });
        }
    }
}

/// Installs the private bridge functions the prelude captures. They belong to the context, not to a call: each
/// reads the running call from `slot` when it is called.
fn install_bridges<'js>(ctx: &Ctx<'js>, slot: &Slot) -> rquickjs::Result<()> {
    let g = ctx.globals();
    let s = slot.clone();
    g.set(
        "__mini_log",
        Function::new(ctx.clone(), move |Text(level): Text, Text(text): Text| {
            if let Ok(b) = active(&s) {
                b.log(&level, &text);
            }
        })?,
    )?;
    let s = slot.clone();
    g.set(
        "__mini_cap",
        Function::new(
            ctx.clone(),
            Async(
                move |ctx: Ctx<'js>, Text(capability): Text, Text(op): Text, args: JsValue<'js>| {
                    // The args are read now, while the worker's statement runs, as `JSON.stringify(args)` was.
                    let call = active(&s).map(|b| (read_arg(&ctx, args, b.max_value_bytes), b));
                    async move {
                        match call {
                            Ok((Ok(args), b)) => envelope(&ctx, b.cap(capability, op, args).await),
                            Ok((Err(stop), _)) => arg_stopped(&ctx, stop, "capability args"),
                            Err(e) => envelope(&ctx, Err(e)),
                        }
                    }
                },
            ),
        )?,
    )?;
    let s = slot.clone();
    g.set(
        "__mini_stream_open",
        Function::new(
            ctx.clone(),
            move |ctx: Ctx<'js>, Text(capability): Text, Text(op): Text, args: JsValue<'js>| {
                let call = active(&s).map(|b| (read_arg(&ctx, args, b.max_value_bytes), b));
                match call {
                    Ok((Ok(args), b)) => envelope(&ctx, b.stream_open(capability, op, args)),
                    Ok((Err(stop), _)) => arg_stopped(&ctx, stop, "capability args"),
                    Err(e) => envelope(&ctx, Err(e)),
                }
            },
        )?,
    )?;
    let s = slot.clone();
    g.set(
        "__mini_stream_next",
        Function::new(
            ctx.clone(),
            Async(move |ctx: Ctx<'js>, id: u32| {
                let call = active(&s);
                async move {
                    match call {
                        Ok(b) => envelope(&ctx, b.stream_next(id).await),
                        Err(e) => envelope(&ctx, Err(e)),
                    }
                }
            }),
        )?,
    )?;
    let s = slot.clone();
    g.set(
        "__mini_stream_close",
        Function::new(ctx.clone(), move |id: u32| {
            if let Ok(b) = active(&s) {
                b.stream_close(id);
            }
        })?,
    )?;
    let s = slot.clone();
    g.set(
        "__mini_invoke",
        Function::new(
            ctx.clone(),
            Async(move |ctx: Ctx<'js>, Text(action): Text, input: JsValue<'js>| {
                let call = active(&s).map(|b| (read_arg(&ctx, input, b.max_value_bytes), b));
                async move {
                    match call {
                        Ok((Ok(input), b)) => envelope(&ctx, b.invoke(action, input).await),
                        Ok((Err(stop), _)) => arg_stopped(&ctx, stop, "action input"),
                        Err(e) => envelope(&ctx, Err(e)),
                    }
                }
            }),
        )?,
    )?;
    let s = slot.clone();
    g.set(
        "__mini_widget_update",
        Function::new(
            ctx.clone(),
            move |ctx: Ctx<'js>, Text(widget): Text, input: JsValue<'js>, data: JsValue<'js>| {
                let b = match active(&s) {
                    Ok(b) => b,
                    Err(e) => return envelope(&ctx, Err(e)),
                };
                let input = match read_arg(&ctx, input, b.max_value_bytes) {
                    Ok(v) => v,
                    Err(stop) => return arg_stopped(&ctx, stop, "widget input"),
                };
                let data = match read_arg(&ctx, data, b.max_value_bytes) {
                    Ok(v) => v,
                    Err(stop) => return arg_stopped(&ctx, stop, "widget data"),
                };
                envelope(&ctx, b.widget_update(widget, input, data))
            },
        )?,
    )?;
    let s = slot.clone();
    g.set(
        "__mini_sleep",
        Function::new(
            ctx.clone(),
            Async(move |ms: f64| {
                let b = active(&s);
                async move {
                    match b {
                        Ok(b) => b.sleep(ms).await,
                        // No call is running: a timer of nobody's never fires.
                        Err(_) => std::future::pending::<()>().await,
                    }
                }
            }),
        )?,
    )?;
    // Time-zone questions for the `Intl` shim (intl.js): undefined for a name that is not an IANA zone.
    g.set(
        "__mini_tz",
        Function::new(ctx.clone(), |Text(zone): Text, epoch_ms: f64| {
            tz::lookup(&zone, epoch_ms)
        })?,
    )?;
    g.set(
        "__mini_tz_default",
        Function::new(ctx.clone(), tz::default_zone)?,
    )?;
    // The `Intl` shim itself, evaluated the first time the worker asks: answers its `installIntl` function.
    g.set(
        "__mini_intl",
        Function::new(
            ctx.clone(),
            |ctx: Ctx<'js>| -> rquickjs::Result<JsValue<'js>> {
                let module = match INTL_BYTECODE.get() {
                    // SAFETY: produced by `Module::write` of this same QuickJS build in this process.
                    Some(bc) => unsafe { Module::load(ctx.clone(), bc)? },
                    None => {
                        let m = Module::declare(ctx.clone(), "__mini_intl.js", INTL)?;
                        if let Ok(bc) = m.write(rquickjs::module::WriteOptions::default()) {
                            let _ = INTL_BYTECODE.set(bc);
                        }
                        m
                    }
                };
                // No imports and no top-level await: the module is evaluated when `eval` returns.
                let (module, _done) = module.eval()?;
                module.namespace()?.get("default")
            },
        )?,
    )?;
    // `URL` in the prelude: the parts of an address in the prelude's order, or undefined when it is none.
    g.set(
        "__mini_url",
        Function::new(
            ctx.clone(),
            |Text(text): Text, base: rquickjs::function::Opt<Option<Text>>| {
                weburl::parse(&text, base.0.flatten().map(|t| t.0).as_deref())
            },
        )?,
    )?;
    g.set(
        "__mini_url_set",
        Function::new(
            ctx.clone(),
            |Text(href): Text, Text(part): Text, Text(value): Text| {
                weburl::set(&href, &part, &value)
            },
        )?,
    )?;
    g.set(
        "__mini_sha256",
        Function::new(ctx.clone(), |bytes: TypedArray<'js, u8>| {
            use sha2::Digest;
            // SAFETY: no JS executes while `slice` is borrowed here.
            let slice = unsafe { bytes.as_bytes() }.unwrap_or(&[]);
            sha2::Sha256::digest(slice).to_vec()
        })?,
    )?;
    g.set(
        "__mini_uuid",
        Function::new(ctx.clone(), || uuid::Uuid::new_v4().to_string())?,
    )?;
    g.set(
        "__mini_random",
        Function::new(ctx.clone(), |n: usize| {
            use rand::RngCore;
            let n = n.min(65536);
            let mut out = vec![0u8; n];
            rand::rng().fill_bytes(&mut out);
            out
        })?,
    )?;
    g.set(
        "__miniUtf8Decode",
        Function::new(ctx.clone(), |bytes: TypedArray<'js, u8>| {
            // SAFETY: no JS executes while `slice` is borrowed inside `from_utf8_lossy`.
            let slice = unsafe { bytes.as_bytes() }.unwrap_or(&[]);
            String::from_utf8_lossy(slice).into_owned()
        })?,
    )?;
    g.set(
        "__miniUtf8Encode",
        Function::new(
            ctx.clone(),
            |ctx: Ctx<'js>, text: rquickjs::String<'js>| -> rquickjs::Result<TypedArray<'js, u8>> {
                TypedArray::new(ctx, convert::utf8_bytes(&text)?)
            },
        )?,
    )?;
    Ok(())
}

fn caught_to_error<'js>(ctx: &Ctx<'js>, e: CaughtError<'js>) -> MiniError {
    match e {
        CaughtError::Exception(exc) => {
            let obj: &Object<'js> = exc.as_object();
            // As `exc.message()` and `exc.stack()` read them, but half an emoji does not cost the whole text.
            let coerced = |key: &str| {
                let read = obj.get::<_, Option<Coerced<rquickjs::String>>>(key);
                read.ok().flatten().and_then(|s| convert::text(&s.0).ok())
            };
            let message = coerced("message").unwrap_or_else(|| "worker threw an error".into());
            let stack = coerced("stack");
            let plain = |key: &str| obj.get::<_, Option<Text>>(key).ok().flatten().map(|t| t.0);
            let name = plain("name");
            let code = plain("code")
                .and_then(|c| serde_json::from_value::<ErrorCode>(Value::String(c)).ok());
            let detail_in: Option<Value> = obj
                .get::<_, JsValue<'js>>("detail")
                .ok()
                .filter(|v| !v.is_undefined())
                .and_then(|v| convert::stringified(ctx, v))
                .and_then(|s| serde_json::from_str(&s).ok());
            let mut detail = serde_json::Map::new();
            if let Some(s) = stack {
                detail.insert("stack".into(), Value::String(s));
            }
            if let Some(n) = name {
                detail.insert("name".into(), Value::String(n));
            }
            if let Some(d) = detail_in {
                detail.insert("detail".into(), d);
            }
            MiniError::new(code.unwrap_or(ErrorCode::WorkerError), message)
                .with_detail(Value::Object(detail))
        }
        CaughtError::Value(v) => {
            let text =
                convert::stringified(ctx, v).unwrap_or_else(|| "worker threw a value".into());
            MiniError::new(ErrorCode::WorkerError, format!("worker threw {text}"))
        }
        CaughtError::Error(e) => MiniError::new(ErrorCode::WorkerError, e.to_string()),
    }
}

/// Manifest defaults with the person's saved values on top (`HostEnv::app_settings`, CR R2).
fn settings_for(app: &InstalledApp, env: &dyn HostEnv, context: &Context) -> Value {
    let mut out = settings_defaults(app);
    if let Ok(Value::Object(saved)) = env.app_settings(&app.id, context) {
        if let Value::Object(m) = &mut out {
            for (k, v) in saved {
                // null means "unset": keep the manifest default.
                if !v.is_null() {
                    m.insert(k, v);
                }
            }
        }
    }
    out
}

fn settings_defaults(app: &InstalledApp) -> Value {
    let mut m = serde_json::Map::new();
    for s in &app.manifest.settings {
        if let Some(d) = &s.default {
            m.insert(s.key.clone(), d.clone());
        }
    }
    Value::Object(m)
}

/// A runtime with one context no call has run in: the bridges are installed and the prelude is evaluated, so a
/// call only has to load the worker module and run. A context serves exactly one call and is then dropped.
struct Pristine {
    ctx: AsyncContext,
    rt: AsyncRuntime,
    slot: Slot,
    since: Instant,
}

/// The pristine runtimes of one pool thread, the newest last, and the executor's count of all its threads'.
/// Trimmed by the thread's sweep, so a thread nobody calls keeps none.
#[derive(Clone)]
struct RuntimePool {
    waiting: Rc<RefCell<Vec<Pristine>>>,
    count: Arc<AtomicUsize>,
    /// The executor's count of runtimes created.
    started: Arc<AtomicUsize>,
    /// The thread's "in JS" count (see [`PoolThread::in_js`]).
    in_js: Arc<AtomicUsize>,
}

impl RuntimePool {
    fn new(count: Arc<AtomicUsize>, started: Arc<AtomicUsize>, in_js: Arc<AtomicUsize>) -> Self {
        Self {
            waiting: Rc::new(RefCell::new(Vec::with_capacity(
                MAX_POOLED_RUNTIMES_PER_THREAD,
            ))),
            count,
            started,
            in_js,
        }
    }

    fn take(&self) -> Option<Pristine> {
        let taken = self.waiting.borrow_mut().pop();
        if taken.is_some() {
            self.count.fetch_sub(1, Ordering::Relaxed);
        }
        taken
    }

    fn has_room(&self) -> bool {
        self.waiting.borrow().len() < MAX_POOLED_RUNTIMES_PER_THREAD
    }

    /// Keeps `p` for a later call, unless the pool filled up meanwhile.
    fn put(&self, p: Pristine) {
        if self.has_room() {
            self.waiting.borrow_mut().push(p);
            self.count.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Drops the runtimes that have waited `age` or longer.
    fn trim(&self, age: Duration) {
        let old: Vec<Pristine> = {
            let mut waiting = self.waiting.borrow_mut();
            let (keep, old) = waiting.drain(..).partition(|p| p.since.elapsed() < age);
            *waiting = keep;
            old
        };
        self.count.fetch_sub(old.len(), Ordering::Relaxed);
    }
}

impl Drop for RuntimePool {
    fn drop(&mut self) {
        // The last handle of a thread that is ending: its runtimes go with it.
        if Rc::strong_count(&self.waiting) == 1 {
            self.count
                .fetch_sub(self.waiting.borrow().len(), Ordering::Relaxed);
        }
    }
}

/// Builds a pristine context, on `rt` when one is given (a runtime whose last context is gone and collected).
async fn pristine(
    rt: Option<AsyncRuntime>,
    limits: &Limits,
    rt_pool: &RuntimePool,
) -> MiniResult<Pristine> {
    let rt = match rt {
        Some(rt) => rt,
        None => {
            let rt = AsyncRuntime::new()
                .map_err(|e| MiniError::internal(format!("cannot start worker runtime: {e}")))?;
            rt_pool.started.fetch_add(1, Ordering::Relaxed);
            rt.set_gc_threshold(GC_THRESHOLD_BYTES).await;
            rt.set_memory_limit(limits.heap_bytes).await;
            rt.set_max_stack_size(limits.stack_bytes).await;
            rt
        }
    };
    let ctx = AsyncContext::full(&rt)
        .await
        .map_err(|e| MiniError::internal(format!("cannot create worker context: {e}")))?;
    let slot: Slot = Arc::new(Mutex::new(None));
    let s = slot.clone();
    ctx.async_with(async move |ctx| -> MiniResult<()> {
        let r: rquickjs::Result<()> = async {
            install_bridges(&ctx, &s)?;
            let prelude = match PRELUDE_BYTECODE.get() {
                // SAFETY: produced by `Module::write` of this same QuickJS build in this process.
                Some(bc) => unsafe { Module::load(ctx.clone(), bc)? },
                None => {
                    let m = Module::declare(ctx.clone(), "__mini_prelude.js", PRELUDE)?;
                    if let Ok(bc) = m.write(rquickjs::module::WriteOptions::default()) {
                        let _ = PRELUDE_BYTECODE.set(bc);
                    }
                    m
                }
            };
            let (_, done) = prelude.eval()?;
            done.into_future::<()>().await
        }
        .await;
        r.catch(&ctx).map_err(|e| caught_to_error(&ctx, e))
    })
    .await
    .map_err(|e| MiniError::internal(format!("cannot prepare worker context: {e}")))?
    .map_err(|e| MiniError::internal(format!("cannot prepare worker context: {}", e.message)))?;
    Ok(Pristine {
        ctx,
        rt,
        slot,
        since: Instant::now(),
    })
}

/// What a call leaves behind, to be cleaned up after the caller has its answer. Fields drop in this order: the
/// context before its runtime, the bytecode last.
struct Used {
    ctx: AsyncContext,
    rt: AsyncRuntime,
    /// The call ran to its end (a result or an ordinary error) without hitting a limit: the runtime may serve
    /// another context.
    reusable: bool,
    /// The call ended in an error.
    failed: bool,
    /// The worker's bytecode, kept until the context that loaded it is gone.
    bytecode: Option<Arc<Vec<u8>>>,
}

/// Frees what a call left and puts a pristine context in the pool for the next one. Runs after the reply is
/// sent, so none of it (dropping the context, the collection, a new context, the prelude) is time a caller
/// waits for; the thread still counts as loaded meanwhile, so the next call prefers another thread.
async fn retire(used: Used, limits: &Limits, rt_pool: &RuntimePool) {
    let Used {
        ctx,
        rt,
        reusable,
        failed,
        bytecode,
    } = used;
    if reusable && failed {
        // Nothing of the failed call may stay reachable from the runtime: drop a pending exception, if any.
        ctx.with(|ctx| drop(ctx.catch())).await;
    }
    drop(ctx);
    let rt = if reusable {
        rt.set_interrupt_handler(None).await;
        // A timer or a host call the worker did not wait for is still queued in the runtime and would run
        // inside whichever call came next: such a runtime is not used again, and they die with it.
        if rt.is_job_pending().await {
            drop(rt);
            None
        } else {
            // The context is a cycle of its own globals: only a collection frees it. Done here, every time, the
            // collector has nothing to do in the middle of a call and what the call allocated is given back now.
            rt.run_gc().await;
            Some(rt)
        }
    } else {
        drop(rt);
        None
    };
    drop(bytecode);
    if !rt_pool.has_room() {
        return;
    }
    if let Ok(p) = pristine(rt, limits, rt_pool).await {
        rt_pool.put(p);
    }
}

async fn run_job(job: Job, limits: Limits, rt_pool: RuntimePool, mut share: LoadShare) {
    let (limits, rt_pool) = (&limits, &rt_pool);
    let Job {
        app,
        action,
        input,
        actor,
        context,
        task,
        env,
        rel_worker,
        timeout,
        cancel,
        host,
        reply,
        inner,
        permit,
    } = job;
    let deadline = Instant::now() + timeout;
    tz::follow_system();
    // The context first: a call that compiles the worker then holds the compile lock only while it compiles.
    // (Taken in its own statement: the pool's borrow must end before the `await` below.)
    let pooled = rt_pool.take();
    let fresh = match pooled {
        Some(p) => p,
        None => {
            inner.cold_starts.fetch_add(1, Ordering::Relaxed);
            match pristine(None, limits, rt_pool).await {
                Ok(p) => p,
                Err(e) => {
                    drop(permit);
                    share.answered();
                    let _ = reply.send(Err(e));
                    return;
                }
            }
        }
    };
    let code = match resolve_code(
        &inner,
        &app,
        &rel_worker,
        limits,
        deadline,
        timeout,
        &cancel,
    )
    .await
    {
        Ok(code) => code,
        Err(e) => {
            // No call ran in the context: it waits for the next one.
            rt_pool.put(fresh);
            drop(permit);
            share.answered();
            let _ = reply.send(Err(e));
            return;
        }
    };

    let logs = Arc::new(Mutex::new(Vec::new()));
    let bridge = Arc::new(Bridge {
        env: env.clone(),
        actor: actor.clone(),
        app_id: app.id.clone(),
        app_name: app.manifest.name.clone(),
        context: context.clone(),
        task: task.clone(),
        host,
        deadline,
        logs: logs.clone(),
        max_log_lines: limits.max_log_lines,
        max_value_bytes: limits.heap_bytes,
        streams: Mutex::new(HashMap::new()),
    });
    let meta_val = json!({
        "actor": actor,
        "context": context,
        "task": task,
        "deadlineAt": now_ms() + bridge.remaining().as_millis() as i64,
        // The org's published policy for this context (CONTRACT § 4), `{}` outside an org.
        "policy": env.org_policy(&context),
        "settings": settings_for(&app, env.as_ref(), &context),
        "country": env.person_country(),
        "app": { "id": app.id, "version": app.version, "name": app.manifest.name },
    });
    let stats = Arc::new(Mutex::new(RunStats::default()));
    let (res, used) = execute(
        &bridge,
        limits,
        rt_pool,
        fresh,
        code,
        &rel_worker,
        &action,
        &input,
        &meta_val,
        timeout,
        cancel,
        stats.clone(),
    )
    .await;
    let measured = *lock(&stats);

    // The lines are moved out (the call is over, nothing logs to them any more) and made JSON once: the error detail
    // gets a copy only when there is an error to attach them to; the activity event takes them.
    let lines = std::mem::take(&mut *lock(&logs));
    let line_count = lines.len();
    let lines = Value::Array(
        lines
            .into_iter()
            .map(|l| json!({ "level": l.level, "text": l.text, "at": l.at }))
            .collect(),
    );
    let res = match res {
        Err(mut e) if line_count > 0 => {
            let mut d = match e.detail.take() {
                Some(Value::Object(m)) => m,
                Some(other) => {
                    let mut m = serde_json::Map::new();
                    m.insert("detail".into(), other);
                    m
                }
                None => serde_json::Map::new(),
            };
            d.insert("logs".into(), lines.clone());
            e.detail = Some(Value::Object(d));
            Err(e)
        }
        other => other,
    };
    if line_count > 0 {
        let ev = ActivityEvent {
            id: mini_contract::new_id("act"),
            at: now_ms(),
            actor: actor.clone(),
            app_id: Some(app.id.clone()),
            kind: "worker.log".into(),
            action: Some(action.clone()),
            summary: format!(
                "{} worker logged {line_count} line{}",
                bridge.app_name,
                if line_count == 1 { "" } else { "s" }
            ),
            result: if res.is_ok() {
                "ok".into()
            } else {
                "error".into()
            },
            detail: json!({ "logs": lines }),
            task: task.clone(),
            context: Some(context.clone()),
        };
        let env = env.clone();
        if let Some(h) = &bridge.host {
            let _ = h.spawn_blocking(move || env.log_activity(ev)).await;
        } else {
            env.log_activity(ev);
        }
    }
    // The call's slot is given back before its answer, not after: a caller that calls again the moment it has
    // the answer is not told the app is still busy with the call it just finished.
    // So is the thread's load: from here the thread is only cleaning up.
    drop(permit);
    share.answered();
    let _ = reply.send(res.map(|v| (v, measured)));
    if let Some(used) = used {
        retire(used, limits, rt_pool).await;
    }
}

/// How a worker's bytecode is kept. Without its source text: QuickJS puts a copy of each function's source into the bytecode, only for
/// `Function.prototype.toString`, which doubled what a kept worker takes and what every call has to load. Line numbers stay, so an
/// error still says where it happened.
fn cached_form() -> rquickjs::module::WriteOptions {
    rquickjs::module::WriteOptions {
        strip_source: true,
        ..Default::default()
    }
}

/// The worker's code for a call: its cached bytecode, or its source for the call to compile. Concurrent first calls
/// of one worker version compile it once: one holds the version's compile lock until its bytecode is cached (see
/// [`CompileSink`]); the others wait for that, within their deadline and until stopped, then load the bytecode.
async fn resolve_code(
    inner: &Arc<Inner>,
    app: &InstalledApp,
    rel_worker: &str,
    limits: &Limits,
    deadline: Instant,
    timeout: Duration,
    cancel: &CancelToken,
) -> MiniResult<Code> {
    if app.source != "dev" && !app.sha256.is_empty() {
        if let Some(bc) = inner.lookup_immutable(&app.id, rel_worker, &app.version, &app.sha256) {
            return Ok(Code::Bytecode(bc));
        }
    }
    let path = inner.resolve_worker_path(app, rel_worker)?;
    let meta = std::fs::metadata(&path)
        .map_err(|e| MiniError::not_found(format!("worker file missing for {}: {e}", app.id)))?;
    if meta.len() > limits.max_source_bytes {
        return Err(MiniError::invalid("worker file is too large"));
    }
    let key = CacheKey {
        version: app.version.clone(),
        sha256: app.sha256.clone(),
        path,
        len: meta.len(),
        mtime: meta.modified().ok(),
    };
    if let Some(bc) = inner.lookup(&app.id, rel_worker, &key) {
        return Ok(Code::Bytecode(bc));
    }
    let flight = inner.flight(&app.id, rel_worker, &app.version).lock_owned();
    let flight = tokio::select! {
        guard = flight => guard,
        _ = tokio::time::sleep_until(tokio::time::Instant::from_std(deadline)) => return Err(timeout_error(timeout)),
        _ = cancel.wait() => return Err(stopped_error()),
    };
    if let Some(bc) = inner.lookup(&app.id, rel_worker, &key) {
        return Ok(Code::Bytecode(bc));
    }
    let src = std::fs::read_to_string(&key.path)
        .map_err(|e| MiniError::internal(format!("cannot read worker for {}: {e}", app.id)))?;
    inner.compiles.fetch_add(1, Ordering::Relaxed);
    let sink = CompileSink {
        inner: inner.clone(),
        app_id: app.id.clone(),
        rel_worker: rel_worker.to_owned(),
        key,
        _flight: flight,
    };
    Ok(Code::Source(src, sink))
}

fn timeout_error(timeout: Duration) -> MiniError {
    MiniError::new(
        ErrorCode::Timeout,
        format!("The action took longer than {} ms", timeout.as_millis()),
    )
    .with_detail(json!({ "timeoutMs": timeout.as_millis() as u64 }))
}

fn stopped_error() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "The app was stopped.")
}

/// The message for an error that is QuickJS running out of heap or stack (judged on its own message), if it is one.
fn exhaustion_message(e: &MiniError, heap_mb: usize) -> Option<String> {
    let lower = e.message.to_ascii_lowercase();
    if lower.contains("out of memory") {
        Some(format!("The worker ran out of memory (limit {heap_mb} MB)"))
    } else if lower.contains("stack overflow") || lower.contains("maximum call stack size exceeded")
    {
        Some("The worker overflowed its stack (too much recursion)".into())
    } else {
        None
    }
}

/// Runs one call in a pristine context. Answers the result and what the call used, which the caller retires once
/// the reply is sent.
#[allow(clippy::too_many_arguments)]
async fn execute(
    bridge: &Arc<Bridge>,
    limits: &Limits,
    rt_pool: &RuntimePool,
    fresh: Pristine,
    code: Code,
    module_name: &str,
    action: &str,
    input: &Value,
    meta: &Value,
    timeout: Duration,
    cancel: Arc<CancelToken>,
    stats: Arc<Mutex<RunStats>>,
) -> (MiniResult<Value>, Option<Used>) {
    let deadline = bridge.deadline;
    let timed_out = Arc::new(AtomicBool::new(false));
    let bytecode = match &code {
        Code::Bytecode(b) => Some(b.clone()),
        Code::Source(..) => None,
    };
    let in_js = rt_pool.in_js.clone();
    let Pristine { ctx, rt, slot, .. } = fresh;
    *lock(&slot) = Some(bridge.clone());
    {
        let to = timed_out.clone();
        let c = cancel.clone();
        let mut ticks: u32 = 0;
        rt.set_interrupt_handler(Some(Box::new(move || {
            if c.is_cancelled() {
                return true;
            }
            // QuickJS invokes this handler every ~10k bytecode ops; sample `Instant::now()` every 32 ticks to avoid
            // excessive clock syscalls in tight loops while keeping deadline accuracy within a few milliseconds.
            ticks = ticks.wrapping_add(1);
            if (ticks & 31) == 0 && Instant::now() >= deadline {
                to.store(true, Ordering::Relaxed);
                return true;
            }
            false
        })))
        .await;
    }

    let name = module_name.to_string();
    let action = action.to_string();
    let heap_mb = limits.heap_bytes / (1024 * 1024);
    let max_value_bytes = limits.heap_bytes;
    // Compiling the worker happens once for a version, on whichever call comes first after an install, an update or a start.
    // It is Mini's work and not the action's, so it is measured apart and taken off what the call is said to have used.
    let compiling = Arc::new(AtomicU64::new(0));
    let compiled = compiling.clone();

    let fut = ctx.async_with(async move |ctx| -> MiniResult<Value> {
        let r: Result<Value, ConvertError> = async {
            let module = match code {
                // SAFETY: the bytes were produced by `Module::write` of this same QuickJS build
                // in this process (never read from disk or the network).
                Code::Bytecode(bc) => unsafe { Module::load(ctx.clone(), &bc)? },
                Code::Source(src, sink) => {
                    let t = budget::thread_cpu();
                    let m = Module::declare(ctx.clone(), name.as_str(), src)?;
                    // Cached now, before the module runs: a worker whose evaluation or action throws still compiles once.
                    sink.store(m.write(cached_form())?);
                    let took = budget::thread_cpu().saturating_sub(t);
                    compiling.fetch_add(took.as_micros() as u64, Ordering::Relaxed);
                    m
                }
            };
            let (module, done) = module.eval()?;
            done.into_future::<()>().await?;
            let ns = module.namespace()?;
            let run: Function = ctx.globals().get("__miniRun")?;
            let meta = convert::json_to_js(&ctx, meta)?;
            let input = convert::json_to_js(&ctx, input)?;
            let p: Promise = run.call((ns, action.as_str(), input, meta))?;
            let out: Array = p.into_future::<Array>().await?;
            // What `JSON.stringify(out === undefined ? null : out)` said, `null` when it said nothing.
            Ok(convert::js_to_json(&ctx, out.get(0)?, max_value_bytes)?.unwrap_or(Value::Null))
        }
        .await;
        r.map_err(|e| match e {
            ConvertError::Js(e) => caught_to_error(&ctx, CaughtError::from_error(&ctx, e)),
            ConvertError::Invalid(m) => MiniError::new(
                ErrorCode::WorkerError,
                format!("worker returned invalid JSON: {m}"),
            ),
            ConvertError::TooLarge => MiniError::new(
                ErrorCode::WorkerError,
                format!("The worker's result is too large (limit {heap_mb} MB)"),
            ),
        })
    });
    // The time spent *running* the worker's JavaScript: the sum of this future's polls. Awaiting the host (a capability, an
    // action, a timer) is not counted, so it is the CPU the widget runtime budgets (AK19), not the wall time of the call.
    let fut = budget::Timed::new(fut, stats.clone(), in_js);
    // `Some` when the call ran to its end; `None` when the deadline or a stop cut it off mid-flight.
    let ended = tokio::select! {
        r = tokio::time::timeout_at(tokio::time::Instant::from_std(deadline), fut) => r.ok(),
        _ = cancel.wait() => None,
    };
    // The call is over: whatever it left in the runtime no longer reaches the host through the bridges.
    *lock(&slot) = None;
    let job_failed = matches!(&ended, Some(Err(_)));
    let ended = match ended {
        Some(Ok(result)) => Some(result),
        Some(Err(error)) => {
            let error = ctx
                .with(|ctx| match error.into_value(&ctx) {
                    Ok(value) => {
                        let thrown = ctx.throw(value);
                        caught_to_error(&ctx, CaughtError::from_error(&ctx, thrown))
                    }
                    Err(_) => MiniError::new(ErrorCode::WorkerError, error.to_string()),
                })
                .await;
            Some(Err(error))
        }
        None => None,
    };
    // Measured before the reply on purpose: the host judges this call's heap against the app's budget from it.
    let heap_used = rt.memory_usage().await.memory_used_size.max(0) as u64;
    {
        let mut s = lock(&stats);
        s.heap_bytes = heap_used;
        s.cpu_micros = s
            .cpu_micros
            .saturating_sub(compiled.load(Ordering::Relaxed));
    }

    let was_timed_out =
        timed_out.load(Ordering::Relaxed) || (ended.is_none() && !cancel.is_cancelled());
    let was_cancelled = cancel.is_cancelled();
    let exhausted = matches!(&ended, Some(Err(e)) if exhaustion_message(e, heap_mb).is_some());
    // A runtime serves the next context only after a call that ran to its end without hitting a limit: a result or
    // an ordinary JS error. A failed queued job also retains its exception in the runtime. Retire that runtime.
    let reusable = ended.is_some() && !was_timed_out && !was_cancelled && !exhausted && !job_failed;
    let failed = !matches!(ended, Some(Ok(_)));
    let used = Used {
        ctx,
        rt,
        reusable,
        failed,
        bytecode,
    };

    if was_timed_out {
        return (Err(timeout_error(timeout)), Some(used));
    }
    if was_cancelled {
        return (Err(stopped_error()), Some(used));
    }
    let res = ended
        .unwrap_or_else(|| Err(timeout_error(timeout)))
        .map_err(|mut e| {
            if let Some(message) = exhaustion_message(&e, heap_mb) {
                e.code = ErrorCode::WorkerError;
                e.message = message;
            }
            e
        });
    (res, Some(used))
}

/// Locks `m`, also when a panicking holder poisoned it: the maps, lists and counters behind these locks stay
/// consistent across a panic, and refusing them would silently switch off caching, `stop()` and the call logs.
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// `MINI_LOG_APP_CONSOLE=1`: let worker `console.*` text reach the host log (off by default, see `log`).
fn app_console_in_log() -> bool {
    static CACHED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *CACHED.get_or_init(|| std::env::var("MINI_LOG_APP_CONSOLE").is_ok_and(|v| v == "1"))
}

#[cfg(test)]
#[test]
fn bytecode_expires_without_another_worker_call() {
    let executor = QuickJsExecutor::new(Limits {
        threads: 1,
        idle_ms: 25,
        ..Limits::default()
    });
    let inner = &executor.inner;
    let key = CacheKey {
        version: "1".into(),
        sha256: String::new(),
        path: PathBuf::new(),
        len: 1,
        mtime: None,
    };
    inner.store_bytecode("fixture".into(), "worker.js".into(), key, vec![0]);
    assert_eq!(inner.cache.read().unwrap().len(), 1);
    inner.pool();

    let deadline = Instant::now() + Duration::from_secs(2);
    while !inner.cache.read().unwrap().is_empty() {
        assert!(Instant::now() < deadline, "idle bytecode remained resident");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[cfg(test)]
#[test]
fn admission_counts_running_and_releases_exactly_once() {
    let executor = QuickJsExecutor::new(Limits {
        max_outstanding: 2,
        max_outstanding_per_app: 1,
        ..Limits::default()
    });
    let a = executor.inner.admit("a").unwrap();
    assert_eq!(
        executor.inner.admit("a").err().unwrap().code,
        ErrorCode::RateLimited
    );
    let b = executor.inner.admit("b").unwrap();
    assert_eq!(
        executor.inner.admit("c").err().unwrap().code,
        ErrorCode::RateLimited
    );
    drop(a);
    let c = executor.inner.admit("c").unwrap();
    assert_eq!(
        executor.inner.admit("a").err().unwrap().code,
        ErrorCode::RateLimited
    );
    drop(c);
    drop(b);
    assert_eq!(executor.inner.admission.lock().unwrap().total, 0);
}

#[cfg(test)]
#[test]
fn a_pool_thread_that_is_down_is_skipped_and_restarted() {
    let executor = QuickJsExecutor::new(Limits {
        threads: 2,
        ..Limits::default()
    });
    let inner = executor.inner.clone();
    inner.fail_spawns.store(1, Ordering::SeqCst);
    let pool = inner.pool();
    assert!(
        pool[0].sender().is_none(),
        "the injected failure leaves thread 0 down"
    );
    assert!(pool[1].sender().is_some(), "the other thread starts");
    // Not before the restart interval…
    pool[0].revive(&inner);
    assert!(pool[0].sender().is_none());
    // …then it comes back.
    *lock(&pool[0].started_at) = Instant::now() - POOL_THREAD_RESTART_EVERY;
    pool[0].revive(&inner);
    assert!(pool[0].sender().is_some());

    // A thread whose queue closed (it stopped) is noticed and restarted the same way.
    let (closed, rx) = mpsc::unbounded_channel::<Job>();
    drop(rx);
    *lock(&pool[1].tx) = Some(closed);
    assert!(
        pool[1].sender().is_none(),
        "a closed queue marks the thread down"
    );
    *lock(&pool[1].started_at) = Instant::now() - POOL_THREAD_RESTART_EVERY;
    inner.fail_spawns.store(1, Ordering::SeqCst);
    pool[1].revive(&inner);
    assert!(
        pool[1].sender().is_none(),
        "a failed restart leaves it down, without a panic"
    );
    *lock(&pool[1].started_at) = Instant::now() - POOL_THREAD_RESTART_EVERY;
    pool[1].revive(&inner);
    assert!(pool[1].sender().is_some());
}

#[cfg(test)]
#[test]
fn json_len_counts_the_json_text() {
    for v in [
        json!(null),
        json!("héllo \"q\""),
        json!({"a": [1, 2.5, true], "b": {"c": "d"}}),
    ] {
        assert_eq!(json_len(&v), serde_json::to_vec(&v).unwrap().len());
    }
}
