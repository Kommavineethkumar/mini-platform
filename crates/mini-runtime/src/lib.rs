//! Headless worker runtime for Mini app actions (QuickJS via rquickjs).
//!
//! [`QuickJsExecutor`] implements [`mini_contract::WorkerExecutor`]. Each call runs in a fresh
//! QuickJS runtime + context on a small pool of dedicated OS threads (never on the host's tokio
//! workers), so a CPU-bound or stuck worker cannot stall the host. Compiled module bytecode is cached
//! per app version (keyed by version, package sha256 and the worker file's size + mtime) and dropped
//! after it has been idle for `Limits::idle_ms`. Nothing else is kept between calls, so an idle app
//! costs only its cached bytecode (typically a few KB) and an idle host costs nothing until the
//! first worker call spawns the pool threads.
//!
//! Inside the worker, `ctx.cap(...)` and `ctx.invoke(...)` are bridged to the host's
//! [`HostEnv::cap`] / [`HostEnv::invoke`]; their futures run on the host's tokio runtime.

use mini_contract::{
    now_ms, ActivityEvent, Actor, CapOutput, Context, ErrorCode, Handler, HostEnv, InstalledApp, InvokeRequest,
    InvokeResponse, MiniError, MiniResult, RunStats, WorkerExecutor,
};
use rquickjs::{function::Async, AsyncContext, AsyncRuntime, CatchResultExt, CaughtError, Ctx, Function, Module, Object, Promise, TypedArray, Value as JsValue};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::{mpsc, oneshot, Notify};

pub use mini_contract;

mod budget;
mod tz;

// The `Intl` shim runs first, in the same module: it captures `__mini_tz` / `__mini_tz_default` from the
// global object and deletes them, before the prelude proper hides the other private bridges.
const PRELUDE: &str = concat!(include_str!("intl.js"), "\n", include_str!("prelude.js"));
static PRELUDE_BYTECODE: OnceLock<Arc<Vec<u8>>> = OnceLock::new();
const MAX_POOLED_RUNTIMES_PER_THREAD: usize = 4;
const MAX_CACHED_BYTECODE: usize = 256;
const IDLE_RUNTIME_TRIM_SECS: u64 = 30;
const GC_TRIGGER_BYTES: u64 = 1024 * 1024;
const GC_THRESHOLD_BYTES: usize = 2 * 1024 * 1024;

struct CancelToken {
    flag: AtomicBool,
    notify: Notify,
}

impl CancelToken {
    fn new() -> Self {
        Self { flag: AtomicBool::new(false), notify: Notify::new() }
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
    /// Drop cached bytecode of apps idle this long (ms). Default 5 minutes.
    pub idle_ms: u64,
    /// Max size of the worker source file (bytes). Default 8 MB.
    pub max_source_bytes: u64,
    /// Max log lines kept per call (for activity detail / error detail). Default 100.
    pub max_log_lines: usize,
}

impl Default for Limits {
    fn default() -> Self {
        let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
        Self {
            default_timeout_ms: 30_000,
            max_timeout_ms: 600_000,
            heap_bytes: 64 * 1024 * 1024,
            stack_bytes: 1024 * 1024,
            threads: cores.clamp(2, 4),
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
    cache: Mutex<HashMap<(String, String), CacheEntry>>,
    /// Verified canonical worker paths keyed by `(app.dir, rel_worker)` to avoid 2× `canonicalize()` per call.
    path_cache: Mutex<HashMap<(PathBuf, String), PathBuf>>,
    /// Calls in flight: `(call id, app id, cancel token)`, so `stop(app)` can cancel them immediately.
    running: Mutex<Vec<(u64, String, Arc<CancelToken>)>>,
    next_call: AtomicUsize,
}

struct PoolThread {
    tx: mpsc::UnboundedSender<Job>,
    load: Arc<AtomicUsize>,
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
    last_used: Instant,
}

enum Code {
    Bytecode(Arc<Vec<u8>>),
    Source(String),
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
}

#[derive(Debug, Clone, serde::Serialize)]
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
                cache: Mutex::new(HashMap::new()),
                path_cache: Mutex::new(HashMap::new()),
                running: Mutex::new(Vec::new()),
                next_call: AtomicUsize::new(1),
            }),
        }
    }

    pub fn limits(&self) -> &Limits {
        &self.inner.limits
    }

    /// Number of apps with cached bytecode (after evicting idle entries).
    pub fn cached_apps(&self) -> usize {
        self.inner.evict_idle();
        self.inner.cache.lock().map(|c| c.len()).unwrap_or(0)
    }

    /// Drop cached bytecode for an app (e.g. on uninstall or update). Versions are also checked on every call.
    pub fn invalidate(&self, app_id: &str) {
        if let Ok(mut c) = self.inner.cache.lock() {
            c.retain(|(id, _), _| id != app_id);
        }
        if let Ok(mut p) = self.inner.path_cache.lock() {
            p.clear();
        }
    }
}

impl Default for QuickJsExecutor {
    fn default() -> Self {
        Self::new(Limits::default())
    }
}

impl Inner {
    fn pool(self: &Arc<Self>) -> &[PoolThread] {
        self.pool.get_or_init(|| {
            (0..self.limits.threads.max(1))
                .map(|i| {
                    let cache = (i == 0).then(|| Arc::downgrade(self));
                    spawn_pool_thread(i, self.limits.stack_bytes + 4 * 1024 * 1024, self.limits.clone(), cache)
                })
                .collect()
        })
    }

    fn evict_idle(&self) {
        let idle = Duration::from_millis(self.limits.idle_ms);
        if let Ok(mut c) = self.cache.lock() {
            c.retain(|_, e| e.last_used.elapsed() < idle);
        }
    }

    /// Zero-stat lookup for immutable installed packages (`source != "dev"` and non-empty `sha256`).
    fn lookup_immutable(&self, app_id: &str, rel_worker: &str, version: &str, sha256: &str) -> Option<Arc<Vec<u8>>> {
        let idle = Duration::from_millis(self.limits.idle_ms);
        let mut c = self.cache.lock().ok()?;
        let key = (app_id.to_string(), rel_worker.to_string());
        match c.get_mut(&key) {
            Some(e) if e.last_used.elapsed() < idle && e.key.version == version && e.key.sha256 == sha256 => {
                e.last_used = Instant::now();
                Some(e.bytecode.clone())
            }
            _ => None,
        }
    }

    fn lookup(&self, app_id: &str, rel_worker: &str, key: &CacheKey) -> Option<Arc<Vec<u8>>> {
        let idle = Duration::from_millis(self.limits.idle_ms);
        let mut c = self.cache.lock().ok()?;
        let map_key = (app_id.to_string(), rel_worker.to_string());
        match c.get_mut(&map_key) {
            Some(e) if &e.key == key && e.last_used.elapsed() < idle => {
                e.last_used = Instant::now();
                Some(e.bytecode.clone())
            }
            Some(_) => {
                // Version, file, or TTL changed: invalidate.
                c.remove(&map_key);
                None
            }
            None => None,
        }
    }

    fn store_bytecode(&self, app_id: String, rel_worker: String, key: CacheKey, bc: Vec<u8>) {
        if let Ok(mut c) = self.cache.lock() {
            if c.len() >= MAX_CACHED_BYTECODE && !c.contains_key(&(app_id.clone(), rel_worker.clone())) {
                // Evict expired entries first, then the single oldest entry.
                let idle = Duration::from_millis(self.limits.idle_ms);
                c.retain(|_, e| e.last_used.elapsed() < idle);
                if c.len() >= MAX_CACHED_BYTECODE {
                    if let Some(oldest) = c.iter().min_by_key(|(_, e)| e.last_used).map(|(k, _)| k.clone()) {
                        c.remove(&oldest);
                    }
                }
            }
            c.insert((app_id, rel_worker), CacheEntry { key, bytecode: Arc::new(bc), last_used: Instant::now() });
        }
    }
    fn resolve_worker_path(&self, app: &InstalledApp, rel: &str) -> MiniResult<PathBuf> {
        let rel_path = Path::new(rel);
        if rel_path.is_absolute() || rel_path.components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
            return Err(MiniError::invalid("entry.worker must be a relative path inside the package"));
        }
        let cache_key = (app.dir.clone(), rel.to_string());
        if app.source != "dev" {
            if let Ok(map) = self.path_cache.lock() {
                if let Some(p) = map.get(&cache_key) {
                    return Ok(p.clone());
                }
            }
        }
        let dir = app
            .dir
            .canonicalize()
            .map_err(|e| MiniError::not_found(format!("package folder missing for {}: {e}", app.id)))?;
        let full = dir
            .join(rel_path)
            .canonicalize()
            .map_err(|e| MiniError::not_found(format!("worker file missing for {}: {e}", app.id)))?;
        if !full.starts_with(&dir) {
            return Err(MiniError::invalid("entry.worker escapes the package folder"));
        }
        if app.source != "dev" {
            if let Ok(mut map) = self.path_cache.lock() {
                if map.len() > 256 {
                    map.clear();
                }
                map.insert(cache_key, full.clone());
            }
        }
        Ok(full)
    }
}

fn spawn_pool_thread(index: usize, native_stack: usize, limits: Limits, cache: Option<Weak<Inner>>) -> PoolThread {
    let (tx, mut rx) = mpsc::unbounded_channel::<Job>();
    let load = Arc::new(AtomicUsize::new(0));
    let load_t = load.clone();
    std::thread::Builder::new()
        .name(format!("mini-js-{index}"))
        .stack_size(native_stack)
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_current_thread().enable_time().build() {
                Ok(rt) => rt,
                Err(e) => {
                    tracing::error!("worker pool thread could not start: {e}");
                    return;
                }
            };
            let local = tokio::task::LocalSet::new();
            let rt_pool: Rc<RefCell<Vec<(AsyncRuntime, Instant)>>> = Rc::new(RefCell::new(Vec::with_capacity(MAX_POOLED_RUNTIMES_PER_THREAD)));
            local.block_on(&rt, async move {
                let trim_age = Duration::from_secs(IDLE_RUNTIME_TRIM_SECS);
                let sweep_every = if cache.is_some() {
                    Duration::from_millis(limits.idle_ms.max(20)).min(trim_age)
                } else {
                    trim_age
                };
                let start = tokio::time::Instant::now() + sweep_every;
                let mut sweep = tokio::time::interval_at(start, sweep_every);
                sweep.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                loop {
                    let job = tokio::select! {
                        job = rx.recv() => job,
                        _ = sweep.tick() => {
                            rt_pool.borrow_mut().retain(|(_, at)| at.elapsed() < trim_age);
                            if let Some(inner) = cache.as_ref().and_then(Weak::upgrade) {
                                inner.evict_idle();
                            }
                            continue;
                        }
                    };
                    let Some(job) = job else { break };
                    let load = load_t.clone();
                    let limits = limits.clone();
                    let pool = rt_pool.clone();
                    tokio::task::spawn_local(async move {
                        run_job(job, &limits, &pool).await;
                        load.fetch_sub(1, Ordering::SeqCst);
                    });
                }
            });
        })
        .expect("spawn worker pool thread");
    PoolThread { tx, load }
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
        if let Ok(mut r) = self.inner.running.lock() {
            r.retain(|(id, _, _)| *id != self.call_id);
        }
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
            let def = app
                .manifest
                .action(&action)
                .ok_or_else(|| MiniError::not_found(format!("{} has no action {action}", app.manifest.name)))?;
            if def.handler != Handler::Worker {
                return Err(MiniError::invalid(format!("action {action} is handled by the app's UI, not its worker")));
            }
            let rel_worker = app
                .manifest
                .entry
                .worker
                .as_deref()
                .ok_or_else(|| MiniError::invalid(format!("{} has no worker", app.manifest.name)))?
                .to_string();
            let rel_path = Path::new(&rel_worker);
            if rel_path.is_absolute() || rel_path.components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
                return Err(MiniError::invalid("entry.worker must be a relative path inside the package"));
            }
            let timeout_ms = def.timeout_ms.unwrap_or(limits.default_timeout_ms).clamp(1, limits.max_timeout_ms);

            let cancel = Arc::new(CancelToken::new());
            let call_id = inner.next_call.fetch_add(1, Ordering::SeqCst) as u64;
            if let Ok(mut r) = inner.running.lock() {
                r.push((call_id, app.id.clone(), cancel.clone()));
            }
            let _guard = CancelOnDrop { cancel: cancel.clone(), inner: inner.clone(), call_id };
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
            };
            // Least-loaded pool thread.
            let pool = inner.pool();
            let t = pool.iter().min_by_key(|t| t.load.load(Ordering::SeqCst)).expect("pool has threads");
            t.load.fetch_add(1, Ordering::SeqCst);
            if t.tx.send(job).is_err() {
                t.load.fetch_sub(1, Ordering::SeqCst);
                return Err(MiniError::internal("worker runtime is not running"));
            }
            rx.await.unwrap_or_else(|_| Err(MiniError::internal("worker runtime stopped")))
        })
    }

    fn stop(&self, app_id: &str) -> usize {
        let Ok(running) = self.inner.running.lock() else { return 0 };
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

/// Host-side services lent to one call, shared by the JS bridge functions.
#[derive(Clone)]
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
}

/// Aborts a host task when the JS side stops waiting for it (timeout, cancel).
struct AbortOnDrop(tokio::task::AbortHandle);
impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

const MAX_STREAM_CHUNKS: usize = 100_000;
const MAX_LOG_LINE: usize = 4096;
const INVOKE_WAIT_MS: u64 = 120_000;

fn envelope(res: MiniResult<Value>) -> String {
    let v = match res {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "err": e }),
    };
    serde_json::to_string(&v).unwrap_or_else(|_| r#"{"err":{"code":"internal","message":"unserializable result"}}"#.into())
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
                jh.await.unwrap_or_else(|_| Err(MiniError::internal("host call failed")))
            }
            None => f.await,
        }
    }

    async fn cap(&self, capability: String, op: String, args: String) -> String {
        let args: Value = match serde_json::from_str(&args) {
            Ok(v) => v,
            Err(e) => return envelope(Err(MiniError::invalid(format!("capability args are not JSON: {e}")))),
        };
        let fut = self.env.cap(self.actor.clone(), self.app_id.clone(), self.context.clone(), capability, op, args);
        let res = self
            .on_host(async move {
                match fut.await? {
                    CapOutput::Json(v) => Ok(v),
                    CapOutput::Stream(mut s) => {
                        use futures_util::StreamExt;
                        let mut chunks = Vec::new();
                        while let Some(c) = s.next().await {
                            if chunks.len() >= MAX_STREAM_CHUNKS {
                                return Err(MiniError::invalid("capability stream is too long for a worker"));
                            }
                            chunks.push(c);
                        }
                        Ok(Value::Array(chunks))
                    }
                }
            })
            .await;
        envelope(res)
    }

    async fn invoke(&self, action: String, input: String) -> String {
        let input: Value = match serde_json::from_str(&input) {
            Ok(v) => v,
            Err(e) => return envelope(Err(MiniError::invalid(format!("action input is not JSON: {e}")))),
        };
        // Agents stay agents (their rules and Ask/Full mode keep applying); anyone else calls as the app.
        let actor = if self.actor.is_agentic() { self.actor.clone() } else { Actor::App { app_id: self.app_id.clone() } };
        let wait_ms = (self.remaining().as_millis() as u64).min(INVOKE_WAIT_MS);
        let req = InvokeRequest { action, input, context: Some(self.context.clone()), task: self.task.clone(), wait_ms };
        let fut = self.env.invoke(actor, req);
        let res = self
            .on_host(async move {
                match fut.await? {
                    InvokeResponse::Ok { output, .. } => Ok(output),
                    InvokeResponse::Pending { request, expires_at, .. } => Err(MiniError::new(
                        ErrorCode::Timeout,
                        "The person has not decided on this request yet",
                    )
                    .with_detail(json!({ "request": request, "expiresAt": expires_at }))),
                    InvokeResponse::Denied { error, .. } => Err(error),
                }
            })
            .await;
        envelope(res)
    }

    /// `ctx.widgets.update(widgetId, data)`: hand new `WidgetData` for one of the app's own widgets to the widget runtime.
    fn widget_update(&self, widget: String, input: String, data: String) -> String {
        let res = (|| {
            let input: Value = if input.is_empty() { json!({}) } else { serde_json::from_str(&input).map_err(|e| MiniError::invalid(format!("widget input is not JSON: {e}")))? };
            let data: Value = serde_json::from_str(&data).map_err(|e| MiniError::invalid(format!("widget data is not JSON: {e}")))?;
            self.env.widget_push(&self.app_id, &self.context, &widget, &input, data)
        })();
        envelope(res)
    }

    async fn sleep(&self, ms: f64) {
        let ms = if ms.is_finite() && ms > 0.0 { ms as u64 } else { 0 };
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
        let shown: &str = if app_console_in_log() { &text } else { "(text withheld from the host log)" };
        let len = text.chars().count();
        match level {
            "error" => tracing::error!(target: "mini_worker", app = %self.app_id, chars = len, "{shown}"),
            "warn" => tracing::warn!(target: "mini_worker", app = %self.app_id, chars = len, "{shown}"),
            "debug" => tracing::debug!(target: "mini_worker", app = %self.app_id, chars = len, "{shown}"),
            _ => tracing::info!(target: "mini_worker", app = %self.app_id, chars = len, "{shown}"),
        }
        if let Ok(mut logs) = self.logs.lock() {
            if logs.len() < self.max_log_lines {
                logs.push(LogLine { level: level.to_string(), text, at: now_ms() });
            }
        }
    }
}

fn install_bridges<'js>(ctx: &Ctx<'js>, b: &Bridge) -> rquickjs::Result<()> {
    let g = ctx.globals();
    let bl = b.clone();
    g.set(
        "__mini_log",
        Function::new(ctx.clone(), move |level: String, text: String| {
            bl.log(&level, &text);
        })?,
    )?;
    let bc = b.clone();
    g.set(
        "__mini_cap",
        Function::new(
            ctx.clone(),
            Async(move |capability: String, op: String, args: String| {
                let b = bc.clone();
                async move { b.cap(capability, op, args).await }
            }),
        )?,
    )?;
    let bi = b.clone();
    g.set(
        "__mini_invoke",
        Function::new(
            ctx.clone(),
            Async(move |action: String, input: String| {
                let b = bi.clone();
                async move { b.invoke(action, input).await }
            }),
        )?,
    )?;
    let bw = b.clone();
    g.set(
        "__mini_widget_update",
        Function::new(ctx.clone(), move |widget: String, input: String, data: String| bw.widget_update(widget, input, data))?,
    )?;
    let bs = b.clone();
    g.set(
        "__mini_sleep",
        Function::new(
            ctx.clone(),
            Async(move |ms: f64| {
                let b = bs.clone();
                async move { b.sleep(ms).await }
            }),
        )?,
    )?;
    // Time-zone questions for the `Intl` shim (intl.js): undefined for a name that is not an IANA zone.
    g.set("__mini_tz", Function::new(ctx.clone(), |zone: String, epoch_ms: f64| tz::lookup(&zone, epoch_ms))?)?;
    g.set("__mini_tz_default", Function::new(ctx.clone(), tz::default_zone)?)?;
    g.set("__mini_uuid", Function::new(ctx.clone(), || uuid::Uuid::new_v4().to_string())?)?;
    g.set(
        "__mini_random",
        Function::new(ctx.clone(), |n: usize| {
            let n = n.min(65536);
            let mut out = Vec::with_capacity(n);
            while out.len() < n {
                out.extend_from_slice(uuid::Uuid::new_v4().as_bytes());
            }
            out.truncate(n);
            out
        })?,
    )?;
    g.set(
        "__mini_utf8",
        Function::new(ctx.clone(), |bytes: TypedArray<'js, u8>| {
            // SAFETY: no JS executes while `slice` is borrowed inside `from_utf8_lossy`.
            let slice = unsafe { bytes.as_bytes() }.unwrap_or(&[]);
            String::from_utf8_lossy(slice).into_owned()
        })?,
    )?;
    Ok(())
}

fn caught_to_error<'js>(ctx: &Ctx<'js>, e: CaughtError<'js>) -> MiniError {
    match e {
        CaughtError::Exception(exc) => {
            let message = exc.message().unwrap_or_else(|| "worker threw an error".into());
            let stack = exc.stack();
            let obj: &Object<'js> = exc.as_object();
            let name: Option<String> = obj.get::<_, Option<String>>("name").ok().flatten();
            let code = obj
                .get::<_, Option<String>>("code")
                .ok()
                .flatten()
                .and_then(|c| serde_json::from_value::<ErrorCode>(Value::String(c)).ok());
            let detail_in: Option<Value> = obj
                .get::<_, JsValue<'js>>("detail")
                .ok()
                .filter(|v| !v.is_undefined())
                .and_then(|v| ctx.json_stringify(v).ok().flatten())
                .and_then(|s| s.to_string().ok())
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
            MiniError::new(code.unwrap_or(ErrorCode::WorkerError), message).with_detail(Value::Object(detail))
        }
        CaughtError::Value(v) => {
            let text = ctx
                .json_stringify(v)
                .ok()
                .flatten()
                .and_then(|s| s.to_string().ok())
                .unwrap_or_else(|| "worker threw a value".into());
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

async fn run_job(job: Job, limits: &Limits, rt_pool: &Rc<RefCell<Vec<(AsyncRuntime, Instant)>>>) {
    let Job { app, action, input, actor, context, task, env, rel_worker, timeout, cancel, host, reply, inner } = job;
    let immutable = app.source != "dev" && !app.sha256.is_empty();
    let (code, cache_key) = if let Some(bc) = immutable
        .then(|| inner.lookup_immutable(&app.id, &rel_worker, &app.version, &app.sha256))
        .flatten()
    {
        (Code::Bytecode(bc), None)
    } else {
        let path = match inner.resolve_worker_path(&app, &rel_worker) {
            Ok(p) => p,
            Err(e) => {
                let _ = reply.send(Err(e));
                return;
            }
        };
        let meta = match std::fs::metadata(&path) {
            Ok(m) => m,
            Err(e) => {
                let _ = reply.send(Err(MiniError::not_found(format!("worker file missing for {}: {e}", app.id))));
                return;
            }
        };
        if meta.len() > limits.max_source_bytes {
            let _ = reply.send(Err(MiniError::invalid("worker file is too large")));
            return;
        }
        let cache_key = CacheKey {
            version: app.version.clone(),
            sha256: app.sha256.clone(),
            path: path.clone(),
            len: meta.len(),
            mtime: meta.modified().ok(),
        };
        let code = match inner.lookup(&app.id, &rel_worker, &cache_key) {
            Some(bc) => Code::Bytecode(bc),
            None => match std::fs::read_to_string(&cache_key.path) {
                Ok(src) => Code::Source(src),
                Err(e) => {
                    let _ = reply.send(Err(MiniError::internal(format!("cannot read worker for {}: {e}", app.id))));
                    return;
                }
            },
        };
        (code, Some(cache_key))
    };

    let logs = Arc::new(Mutex::new(Vec::new()));
    let bridge = Bridge {
        env: env.clone(),
        actor: actor.clone(),
        app_id: app.id.clone(),
        app_name: app.manifest.name.clone(),
        context: context.clone(),
        task: task.clone(),
        host,
        deadline: Instant::now() + timeout,
        logs: logs.clone(),
        max_log_lines: limits.max_log_lines,
    };
    let meta_val = json!({
        "actor": actor,
        "context": context,
        "task": task,
        "deadlineAt": now_ms() + bridge.remaining().as_millis() as i64,
        // The org's published policy for this context (CONTRACT § 4), `{}` outside an org.
        "policy": env.org_policy(&context),
        "settings": settings_for(&app, env.as_ref(), &context),
        "app": { "id": app.id, "version": app.version, "name": app.manifest.name },
    });
    let stats = Arc::new(Mutex::new(RunStats::default()));
    let res = execute(&bridge, limits, rt_pool, code, &rel_worker, &action, &input, &meta_val, timeout, cancel, stats.clone()).await;
    let res = match res {
        Ok((out, compiled)) => {
            if let (Some(bc), Some(key)) = (compiled, cache_key) {
                inner.store_bytecode(app.id.clone(), rel_worker.clone(), key, bc);
            }
            Ok(out)
        }
        Err(e) => Err(e),
    };
    let measured = stats.lock().map(|s| *s).unwrap_or_default();

    let lines = logs.lock().map(|l| l.clone()).unwrap_or_default();
    let res = match res {
        Err(mut e) if !lines.is_empty() => {
            let mut d = match e.detail.take() {
                Some(Value::Object(m)) => m,
                Some(other) => {
                    let mut m = serde_json::Map::new();
                    m.insert("detail".into(), other);
                    m
                }
                None => serde_json::Map::new(),
            };
            d.insert("logs".into(), json!(lines));
            e.detail = Some(Value::Object(d));
            Err(e)
        }
        other => other,
    };
    if !lines.is_empty() {
        env.log_activity(ActivityEvent {
            id: mini_contract::new_id("act"),
            at: now_ms(),
            actor: actor.clone(),
            app_id: Some(app.id.clone()),
            kind: "worker.log".into(),
            action: Some(action.clone()),
            summary: format!("{} worker logged {} line{}", bridge.app_name, lines.len(), if lines.len() == 1 { "" } else { "s" }),
            result: if res.is_ok() { "ok".into() } else { "error".into() },
            detail: json!({ "logs": lines }),
            task: task.clone(),
            context: Some(context.clone()),
        });
    }
    let _ = reply.send(res.map(|v| (v, measured)));
}

#[allow(clippy::too_many_arguments)]
async fn execute(
    bridge: &Bridge,
    limits: &Limits,
    rt_pool: &Rc<RefCell<Vec<(AsyncRuntime, Instant)>>>,
    code: Code,
    module_name: &str,
    action: &str,
    input: &Value,
    meta: &Value,
    timeout: Duration,
    cancel: Arc<CancelToken>,
    stats: Arc<Mutex<RunStats>>,
) -> MiniResult<(Value, Option<Vec<u8>>)> {
    let timeout_err = || {
        MiniError::new(ErrorCode::Timeout, format!("The action took longer than {} ms", timeout.as_millis()))
            .with_detail(json!({ "timeoutMs": timeout.as_millis() as u64 }))
    };
    let deadline = bridge.deadline;
    let timed_out = Arc::new(AtomicBool::new(false));
    // Bytecode is loaded with JS_READ_OBJ_ROM_DATA (QuickJS may reference it): keep it alive
    // until after the context is gone. Declared before the runtime/context so it drops after them.
    let _keep_bytecode = match &code {
        Code::Bytecode(b) => Some(b.clone()),
        Code::Source(_) => None,
    };
    let prelude_bc = PRELUDE_BYTECODE.get().cloned();
    // Taken in its own statement: the pool's borrow must end before the `await` below.
    let pooled = rt_pool.borrow_mut().pop();
    let rt = match pooled {
        Some((rt, _)) => rt,
        None => {
            let rt = AsyncRuntime::new().map_err(|e| MiniError::internal(format!("cannot start worker runtime: {e}")))?;
            rt.set_gc_threshold(GC_THRESHOLD_BYTES).await;
            rt
        }
    };
    rt.set_memory_limit(limits.heap_bytes).await;
    rt.set_max_stack_size(limits.stack_bytes).await;
    {
        let to = timed_out.clone();
        let c = cancel.clone();
        rt.set_interrupt_handler(Some(Box::new(move || {
            if c.is_cancelled() {
                return true;
            }
            if Instant::now() >= deadline {
                to.store(true, Ordering::Relaxed);
                return true;
            }
            false
        })))
        .await;
    }
    let ctx = AsyncContext::full(&rt).await.map_err(|e| MiniError::internal(format!("cannot create worker context: {e}")))?;

    let b = bridge.clone();
    let input_json = serde_json::to_string(input).unwrap_or_else(|_| "null".into());
    let meta_json = serde_json::to_string(meta).unwrap_or_else(|_| "{}".into());
    let name = module_name.to_string();
    let action = action.to_string();
    let heap_mb = limits.heap_bytes / (1024 * 1024);

    let fut = ctx.async_with(async move |ctx| -> MiniResult<(String, Option<Vec<u8>>)> {
        let r: rquickjs::Result<(String, Option<Vec<u8>>)> = async {
            install_bridges(&ctx, &b)?;
            let prelude_mod = match &prelude_bc {
                // SAFETY: produced by `Module::write` of this same QuickJS build in this process.
                Some(bc) => unsafe { Module::load(ctx.clone(), bc)? },
                None => {
                    let m = Module::declare(ctx.clone(), "__mini_prelude.js", PRELUDE)?;
                    if let Ok(bc) = m.write(rquickjs::module::WriteOptions::default()) {
                        let _ = PRELUDE_BYTECODE.set(Arc::new(bc));
                    }
                    m
                }
            };
            let (_, prelude_done) = prelude_mod.eval()?;
            prelude_done.into_future::<()>().await?;
            let (module, compiled) = match code {
                // SAFETY: the bytes were produced by `Module::write` of this same QuickJS build
                // in this process (never read from disk or the network).
                Code::Bytecode(bc) => (unsafe { Module::load(ctx.clone(), &bc)? }, None),
                Code::Source(src) => {
                    let m = Module::declare(ctx.clone(), name.as_str(), src)?;
                    let bc = m.write(rquickjs::module::WriteOptions::default())?;
                    (m, Some(bc))
                }
            };
            let (module, done) = module.eval()?;
            done.into_future::<()>().await?;
            let ns = module.namespace()?;
            let run: Function = ctx.globals().get("__miniRun")?;
            let p: Promise = run.call((ns, action.as_str(), input_json.as_str(), meta_json.as_str()))?;
            let out: String = p.into_future::<String>().await?;
            Ok((out, compiled))
        }
        .await;
        r.catch(&ctx).map_err(|e| caught_to_error(&ctx, e))
    });
    // The time spent *running* the worker's JavaScript: the sum of this future's polls. Awaiting the host (a capability, an
    // action, a timer) is not counted, so it is the CPU the widget runtime budgets (AK19), not the wall time of the call.
    let fut = budget::Timed::new(fut, stats.clone());
    let res = tokio::select! {
        r = tokio::time::timeout_at(tokio::time::Instant::from_std(deadline), fut) => match r {
            Ok(r) => r,
            Err(_) => Err(timeout_err()),
        },
        _ = cancel.wait() => Err(MiniError::internal("the call was cancelled")),
    };
    let heap_used = rt.memory_usage().await.memory_used_size.max(0) as u64;
    if let Ok(mut st) = stats.lock() {
        st.heap_bytes = heap_used;
    }
    drop(ctx);

    let was_timed_out = timed_out.load(Ordering::Relaxed);
    let was_cancelled = cancel.is_cancelled();
    let res_ok = res.is_ok();
    // Return healthy runtimes to the per-thread pool so warm calls reuse QuickJS runtime state while
    // still getting a fresh isolated AsyncContext. The pool thread trims them even when work stops.
    if res_ok && !was_timed_out && !was_cancelled && rt_pool.borrow().len() < MAX_POOLED_RUNTIMES_PER_THREAD {
        rt.set_interrupt_handler(None).await;
        if heap_used > GC_TRIGGER_BYTES {
            rt.run_gc().await;
        }
        rt_pool.borrow_mut().push((rt, Instant::now()));
    } else {
        drop(rt);
    }

    if was_timed_out {
        return Err(timeout_err());
    }
    if was_cancelled {
        return Err(MiniError::new(ErrorCode::Conflict, "The app was stopped."));
    }
    let (out, compiled) = res.map_err(|mut e| {
        let lower = e.message.to_ascii_lowercase();
        if lower.contains("out of memory") {
            e.code = ErrorCode::WorkerError;
            e.message = format!("The worker ran out of memory (limit {heap_mb} MB)");
        } else if lower.contains("stack overflow") {
            e.code = ErrorCode::WorkerError;
            e.message = "The worker overflowed its stack (too much recursion)".into();
        }
        e
    })?;
    let value: Value = serde_json::from_str(&out)
        .map_err(|e| MiniError::new(ErrorCode::WorkerError, format!("worker returned invalid JSON: {e}")))?;
    Ok((value, compiled))
}

/// `MINI_LOG_APP_CONSOLE=1`: let worker `console.*` text reach the host log (off by default, see `log`).
fn app_console_in_log() -> bool {
    std::env::var("MINI_LOG_APP_CONSOLE").is_ok_and(|v| v == "1")
}

#[cfg(test)]
#[test]
fn bytecode_expires_without_another_worker_call() {
    let executor = QuickJsExecutor::new(Limits { threads: 1, idle_ms: 25, ..Limits::default() });
    let inner = &executor.inner;
    let key = CacheKey { version: "1".into(), sha256: String::new(), path: PathBuf::new(), len: 1, mtime: None };
    inner.store_bytecode("fixture".into(), "worker.js".into(), key, vec![0]);
    assert_eq!(inner.cache.lock().unwrap().len(), 1);
    inner.pool();

    let deadline = Instant::now() + Duration::from_secs(2);
    while !inner.cache.lock().unwrap().is_empty() {
        assert!(Instant::now() < deadline, "idle bytecode remained resident");
        std::thread::sleep(Duration::from_millis(10));
    }
}
