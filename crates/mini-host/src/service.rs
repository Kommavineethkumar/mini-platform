//! `host.service`: long-running helper processes owned by an app (CONTRACT § 3.5).
//!
//! `host.process` runs are bounded (output and time) and `host.pty` is for people's terminals, so an
//! app that needs a helper that keeps running (an engine pack such as a Chromium build speaking CDP, a
//! local language server …) starts it here:
//!
//! * `start {id, command, args?, readyTimeoutMs?, transport?, workspace?, unusedStopMs?}` → `{service}`. `command` must be one of the
//!   `commands` the manifest declares (and the person accepted at install). In `args` (and in a
//!   declared command) `${port}` becomes a free loopback port the host picked, `${dataDir}` the app's
//!   own folder `<profile>/services/<appId>`. With `${port}` the call returns once the helper accepts
//!   connections on it. Starting an id that is already running returns it (`alreadyRunning: true`).
//!   With `workspace: true` the helper works in the caller's workspace folder instead of `${dataDir}`; the app
//!   must also hold `host.fs` for that folder. `unusedStopMs` ends a stdio helper nobody is connected to.
//!   With `confined: true` in the manifest, `${appDir}` is the installed package (so an app brings its server with it), the
//!   system holds the helper to the app's own files, and each workspace has its own helper and folder (service_data.rs).
//! * `request {id, path, method?, body?}`: a worker's way to a running helper.
//! * `stop {id}` → `{stopped}`: SIGTERM to the helper's process group, SIGKILL after 3 s.
//! * `status {id?}` → `{service}` or `{services}`, with live memory/CPU of the whole process group (Linux).
//! * `probe {}` → `{commands: [{command, path}]}`: which declared commands exist on this machine.
//!
//! Helpers belong to the app. They are killed when it is stopped, disabled or uninstalled, and when the
//! host stops (on Linux also if the host dies: `PR_SET_PDEATHSIG`). Uninstall with purge deletes
//! `<profile>/services/<appId>`. An unexpected exit emits `service.exited` to the app.
//!
//! The app iframe reaches the helper through a loopback proxy, `GET|PUT|POST|WS
//! /api/v1/service/{appId}/{id}/{path}`, authenticated with the app's own token (header, or `?token=`
//! on WebSocket upgrades), so its CSP never has to allow arbitrary local ports. Proxied responses carry
//! `Content-Security-Policy: sandbox`: a helper's HTML can never run with the host's origin.

use crate::auth::Caller;
use crate::dispatch::GRANTED_BY_REQUEST;
use crate::error::{err, forbidden, ApiError};
use crate::state::{HostState, S};
use axum::body::{Body, Bytes};
use axum::extract::ws::{Message as AxMsg, WebSocket, WebSocketUpgrade};
use axum::extract::{FromRequestParts, Path as AxPath, Request, State};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::{Extension, Router};
use futures_util::{SinkExt, StreamExt};
use mini_contract::{
    now_ms, Actor, BoxFuture, CapCall, CapOutput, Capability, ErrorCode, Event, InstalledApp, MiniError, MiniResult,
    RuleDecision, ScopeKind, SideEffect,
};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::sync::{oneshot, watch};
use tokio::time::Instant;

pub const CAPABILITY: &str = "host.service";
pub const OPS: &[&str] = &["start", "stop", "status", "probe", "request"];
pub const MAX_PER_APP: usize = 4;
pub const MAX_TOTAL: usize = 16;
const LOG_TAIL: usize = 16 * 1024;
const DEFAULT_READY_MS: u64 = 15_000;
const MAX_READY_MS: u64 = 60_000;
const STOP_GRACE: Duration = Duration::from_secs(3);
const MAX_ARGS: usize = 64;
const MAX_ARG_LEN: usize = 4096;
const MAX_PROXY_BODY: usize = 2 * 1024 * 1024;
/// stdio helpers (CR IDE1): the largest message body forwarded either way, the largest header block,
/// and how many parsed stdout messages wait for the app before the helper is held back.
const MAX_FRAME: usize = 64 << 20;
const MAX_FRAME_HEADER: usize = 8 * 1024;
const STDIO_QUEUE: usize = 256;
/// `unusedStopMs`: how long a stdio helper may run with no socket open.
const UNUSED_STOP_MS: std::ops::RangeInclusive<u64> = 5_000..=600_000;
const MAX_PROXY_RESPONSE: usize = 32 * 1024 * 1024;
const PROXY_TIMEOUT: Duration = Duration::from_secs(30);
/// Environment passed to helpers; everything else (tokens, keys) stays in the host.
const PASS_ENV: &[&str] = &[
    "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "XDG_RUNTIME_DIR", "DISPLAY",
    "WAYLAND_DISPLAY", "FONTCONFIG_PATH",
];

// ---------------------------------------------------------------- registry

struct Svc {
    app_id: String,
    id: String,
    /// Its key among the app's helpers and its place in the proxy path: `id`, or one per workspace for a confined helper
    /// (service_data.rs).
    key: String,
    command: String,
    path: PathBuf,
    args: Vec<String>,
    /// `Some` when it was started with `workspace: true`: the workspace folder it works in.
    workspace: Option<PathBuf>,
    port: Option<u16>,
    /// The package folder it runs from (`${appDir}`, or a confined helper): an update has another.
    own_dir: Option<PathBuf>,
    pid: Option<u32>,
    started_at: i64,
    log: Mutex<VecDeque<u8>>,
    /// `Some` once the process ended: `{code, signal, at, expected}`.
    exit: Mutex<Option<Value>>,
    /// Asks the supervisor to end the process; `true` = right now (SIGKILL).
    kill: Mutex<Option<oneshot::Sender<bool>>>,
    done: watch::Receiver<bool>,
    stopping: std::sync::atomic::AtomicBool,
    /// The data of an app's own server has reached its limit ([`Room`]): it may be read and deleted, not added to.
    full: std::sync::atomic::AtomicBool,
    /// Why Mini ended it, when it took more than its share.
    over: Mutex<Option<String>>,
    /// `Some` for `transport: "stdio"`: the helper's stdin and stdout, reached by the owning app over
    /// one WebSocket at a time (CR IDE1).
    stdio: Option<StdioPipes>,
}

/// The pipes of a stdio helper. They are taken by the one connected socket and put back when it closes,
/// so a reconnect continues the same stream (a frame half-read by the parser task is never lost).
struct StdioPipes {
    /// `None` while a socket holds them. Also the lock that decides between a socket opening and an unused stop.
    free: Mutex<Option<Pipes>>,
    /// Since when no socket has been open; `None` while one is.
    unused_since: watch::Sender<Option<Instant>>,
}

struct Pipes {
    stdin: tokio::process::ChildStdin,
    /// Whole message bodies parsed out of stdout's `Content-Length` frames.
    out: tokio::sync::mpsc::Receiver<Vec<u8>>,
}

/// One socket's hold on the pipes, from before its upgrade until it ends, however it ends.
struct StdioSession {
    svc: Arc<Svc>,
    pipes: Option<Pipes>,
    /// A frame is being written. Dropped then (a revoked token), stdin holds half a frame and nothing can follow it.
    writing: bool,
}

impl StdioSession {
    fn open(svc: &Arc<Svc>) -> Result<Self, ApiError> {
        let stdio = svc.stdio.as_ref().ok_or_else(|| err(ErrorCode::NotFound, "That service has no socket."))?;
        let mut free = stdio.free.lock().unwrap();
        if svc.is_stopping() {
            return Err(err(ErrorCode::NotFound, "That service is not running."));
        }
        let pipes = free.take().ok_or_else(|| err(ErrorCode::Conflict, "Another connection is already using this service."))?;
        stdio.unused_since.send_replace(None);
        Ok(Self { svc: svc.clone(), pipes: Some(pipes), writing: false })
    }
}

impl Drop for StdioSession {
    fn drop(&mut self) {
        let Some(stdio) = self.svc.stdio.as_ref() else { return };
        let mut free = stdio.free.lock().unwrap();
        if !self.writing {
            *free = self.pipes.take();
        }
        stdio.unused_since.send_replace(Some(Instant::now()));
    }
}

impl Svc {
    fn running(&self) -> bool {
        !*self.done.borrow()
    }
    fn is_stopping(&self) -> bool {
        self.stopping.load(std::sync::atomic::Ordering::Relaxed)
    }
    /// The app asked for this running helper again: an unused stop counts from now. False when it is already ending.
    fn renew(&self) -> bool {
        let Some(stdio) = self.stdio.as_ref() else { return !self.is_stopping() };
        let _free = stdio.free.lock().unwrap();
        if self.is_stopping() {
            return false;
        }
        stdio.unused_since.send_if_modified(|since| since.replace(Instant::now()).is_some());
        true
    }
    fn proxy(&self) -> String {
        format!("/api/v1/service/{}/{}", self.app_id, self.key)
    }
    /// `stats`: a sample from `Services::stats_for` (empty for a helper known to have exited).
    fn view(&self, stats: &HashMap<u32, GroupStats>) -> Value {
        let exit = self.exit.lock().unwrap().clone();
        let tail = {
            let l = self.log.lock().unwrap();
            let (a, b) = l.as_slices();
            let mut v = Vec::with_capacity(a.len() + b.len());
            v.extend_from_slice(a);
            v.extend_from_slice(b);
            // last 2 KB in the summary; full tail with status {id, log: true}
            String::from_utf8_lossy(&v).into_owned()
        };
        let running = self.running();
        json!({
            "id": self.id,
            "appId": self.app_id,
            "command": self.command,
            "path": self.path.to_string_lossy(),
            "args": self.args,
            "workspace": self.workspace.as_ref().map(|w| w.to_string_lossy()),
            "pid": self.pid,
            "port": self.port,
            "transport": if self.stdio.is_some() { "stdio" } else { "tcp" },
            "running": running,
            "startedAt": self.started_at,
            "exit": exit,
            "proxy": self.proxy(),
            "stats": if running { self.pid.and_then(|p| stats.get(&p)).map(GroupStats::json) } else { None },
            "logTail": tail_chars(&tail, 2048),
        })
    }
}

fn tail_chars(s: &str, n: usize) -> String {
    let count = s.chars().count();
    if count <= n {
        return s.to_string();
    }
    s.chars().skip(count - n).collect()
}

/// What an app's own server may take of the computer, for one workspace. The system holds each process to the memory and each file
/// to the disk space ([`mini_caps::confine::hold_down`]); [`keep_to_room`] looks at the whole of it.
#[derive(Debug, Clone, Copy)]
pub struct Room {
    pub memory: u64,
    pub disk: u64,
    pub programs: u32,
    /// The time between two looks while nothing is near a limit.
    pub look: Duration,
}

impl Default for Room {
    fn default() -> Self {
        Self { memory: 2 << 30, disk: 10 << 30, programs: 64, look: Duration::from_secs(5) }
    }
}

/// All helpers of one host. Shared by the capability, the proxy routes and the lifecycle watcher.
pub struct Services {
    profile: PathBuf,
    map: Mutex<HashMap<(String, String), Arc<Svc>>>,
    state: OnceLock<Weak<HostState>>,
    /// Apps whose data is being copied or put back: nothing of theirs starts meanwhile ([`Services::hold`]).
    held: Mutex<std::collections::HashSet<String>>,
    /// One start of the same helper at a time: a second would replace the first in `map`, and nothing could stop that one.
    starting: Mutex<HashMap<(String, String), Turn>>,
    room: Mutex<Room>,
    /// The last process-table sample (see `stats_for`). A tokio mutex: held across the blocking sample so callers that arrive
    /// meanwhile wait for it instead of starting their own.
    stats: tokio::sync::Mutex<Option<StatsSample>>,
    #[cfg(test)]
    samples: std::sync::atomic::AtomicUsize,
}

/// The turn to start one helper.
type Turn = Weak<tokio::sync::Mutex<()>>;

/// While it lives, no helper of the app runs or starts ([`Services::hold`]).
pub struct Held {
    of: Arc<Services>,
    app_id: String,
}

impl Drop for Held {
    fn drop(&mut self) {
        self.of.held.lock().unwrap().remove(&self.app_id);
    }
}

/// How long one process-table sample answers status calls.
const STATS_TTL: Duration = Duration::from_secs(2);

struct StatsSample {
    at: std::time::Instant,
    /// The process groups it covered (sorted).
    pgids: Vec<u32>,
    groups: HashMap<u32, GroupStats>,
}

impl Services {
    pub fn new(profile: impl Into<PathBuf>) -> Arc<Self> {
        Arc::new(Self {
            profile: profile.into(),
            map: Mutex::new(HashMap::new()),
            state: OnceLock::new(),
            held: Default::default(),
            starting: Default::default(),
            room: Default::default(),
            stats: tokio::sync::Mutex::new(None),
            #[cfg(test)]
            samples: Default::default(),
        })
    }

    /// Memory and CPU of the running helpers in `list`, keyed by process group. One blocking pass over the process table
    /// (on the blocking pool, never a runtime worker) covers every running helper of every app, and answers for about 2 s;
    /// a helper the last pass did not cover (just started) takes a fresh one.
    async fn stats_for(&self, list: &[Arc<Svc>]) -> HashMap<u32, GroupStats> {
        let want: Vec<u32> = list.iter().filter(|s| s.running()).filter_map(|s| s.pid).collect();
        if want.is_empty() {
            return HashMap::new();
        }
        let mut cache = self.stats.lock().await;
        if let Some(c) = cache.as_ref().filter(|c| c.at.elapsed() < STATS_TTL && want.iter().all(|p| c.pgids.binary_search(p).is_ok())) {
            return c.groups.clone();
        }
        let mut pgids: Vec<u32> = self.map.lock().unwrap().values().filter(|s| s.running()).filter_map(|s| s.pid).collect();
        pgids.extend_from_slice(&want);
        pgids.sort_unstable();
        pgids.dedup();
        #[cfg(test)]
        self.samples.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let p = pgids.clone();
        let groups = tokio::task::spawn_blocking(move || sample_groups(&p)).await.unwrap_or_default();
        *cache = Some(StatsSample { at: std::time::Instant::now(), pgids, groups: groups.clone() });
        groups
    }

    pub fn bind(&self, state: &S) {
        let _ = self.state.set(Arc::downgrade(state));
    }

    /// For servers that start from now on.
    pub fn set_room(&self, room: Room) {
        *self.room.lock().unwrap() = room;
    }

    pub fn profile(&self) -> &Path {
        &self.profile
    }

    /// Stop every helper of an app and keep any from starting until the guard goes. It waits for them: call it off the async
    /// runtime.
    pub fn hold(self: &Arc<Self>, app_id: &str) -> Held {
        self.held.lock().unwrap().insert(app_id.to_string());
        let list = self.of_app(app_id);
        for s in &list {
            s.stopping.store(true, std::sync::atomic::Ordering::Relaxed);
            if let Some(tx) = s.kill.lock().unwrap().take() {
                let _ = tx.send(false);
            }
        }
        let until = std::time::Instant::now() + STOP_GRACE + Duration::from_secs(2);
        while list.iter().any(|s| s.running()) && std::time::Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        let mut map = self.map.lock().unwrap();
        for s in list {
            if s.running() {
                kill_group(s.pid, true);
            }
            map.remove(&(s.app_id.clone(), s.key.clone()));
        }
        drop(map);
        Held { of: self.clone(), app_id: app_id.to_string() }
    }

    /// Delete what an app's servers saved, and its copies: the app is removed with its data. The caller keeps them from running ([`Self::hold`]).
    pub fn delete_data(&self, app_id: &str) {
        crate::service_data::forget(&self.profile, app_id);
        let dir = self.data_dir(app_id);
        if dir.starts_with(self.profile.join("services")) && dir.exists() {
            if let Err(e) = std::fs::remove_dir_all(&dir) {
                tracing::warn!(app = app_id, error = %e, "could not delete service data");
            }
        }
    }

    /// `<profile>/services/<appId>`.
    pub fn data_dir(&self, app_id: &str) -> PathBuf {
        self.profile.join("services").join(app_id)
    }

    fn get(&self, app_id: &str, id: &str) -> Option<Arc<Svc>> {
        self.map.lock().unwrap().get(&(app_id.to_string(), id.to_string())).cloned()
    }

    /// Drop a helper from the list, unless its id already belongs to a newer one.
    fn forget(&self, svc: &Arc<Svc>) {
        let key = (svc.app_id.clone(), svc.key.clone());
        let mut map = self.map.lock().unwrap();
        if map.get(&key).is_some_and(|s| Arc::ptr_eq(s, svc)) {
            map.remove(&key);
        }
    }

    fn of_app(&self, app_id: &str) -> Vec<Arc<Svc>> {
        let mut v: Vec<Arc<Svc>> = self.map.lock().unwrap().values().filter(|s| s.app_id == app_id).cloned().collect();
        v.sort_by(|a, b| a.id.cmp(&b.id));
        v
    }

    /// `(app id, service id, pid)` of every running helper, for `host.metrics` (metrics.rs).
    pub fn running_pids(&self) -> Vec<(String, String, u32)> {
        self.map.lock().unwrap().values().filter(|s| s.running()).filter_map(|s| s.pid.map(|p| (s.app_id.clone(), s.id.clone(), p))).collect()
    }

    /// Number of helpers still running (all apps).
    pub fn running_count(&self) -> usize {
        self.map.lock().unwrap().values().filter(|s| s.running()).count()
    }

    /// The apps that have a helper (running or not): "Pause background work" stops them all (background.rs).
    pub fn app_ids(&self) -> Vec<String> {
        let mut v: Vec<String> = self.map.lock().unwrap().values().map(|s| s.app_id.clone()).collect();
        v.sort();
        v.dedup();
        v
    }

    /// Stop every helper of an app (stop, disable, uninstall). Returns how many were running.
    pub async fn stop_app(&self, app_id: &str) -> usize {
        self.stop_list(self.of_app(app_id)).await
    }

    /// Stop the helpers of an app that work in a workspace folder (it may no longer use that folder).
    async fn stop_in_workspace(&self, app_id: &str) -> usize {
        self.stop_list(self.of_app(app_id).into_iter().filter(|s| s.workspace.is_some()).collect()).await
    }

    async fn stop_list(&self, list: Vec<Arc<Svc>>) -> usize {
        let mut n = 0;
        for s in list {
            if s.running() {
                n += 1;
            }
            stop_svc(&s, false).await;
            self.forget(&s);
        }
        n
    }

    /// SIGKILL every helper's process group now (host shutdown). Synchronous on purpose.
    pub fn kill_all_now(&self) {
        let list: Vec<Arc<Svc>> = self.map.lock().unwrap().drain().map(|(_, v)| v).collect();
        for s in list {
            s.stopping.store(true, std::sync::atomic::Ordering::Relaxed);
            kill_group(s.pid, true);
            if let Some(tx) = s.kill.lock().unwrap().take() {
                let _ = tx.send(true);
            }
        }
    }

    /// Follow app lifecycle events until `stop` flips, then kill what is left.
    pub fn watch(self: &Arc<Self>, state: S, mut stop: watch::Receiver<bool>) {
        let me = self.clone();
        let mut rx = state.events.subscribe();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    ev = rx.recv() => match ev {
                        Ok(ev) => me.on_event(&ev).await,
                        // Dropped events may have held a disable, uninstall or revoke: check what is left instead.
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => me.reconcile(&state).await,
                        Err(_) => break,
                    },
                    _ = stop.changed() => break,
                }
                if *stop.borrow() {
                    break;
                }
            }
            me.kill_all_now();
        });
    }

    /// Stop the helpers of every app that no longer has an enabled install with an active `host.service` allow.
    async fn reconcile(&self, state: &S) {
        let mut stopped = 0;
        for id in self.app_ids() {
            let installs = match state.store.apps_by_id(&id) {
                Ok(v) => v,
                Err(_) => continue,
            };
            // The same rule the broker applies: an allow for the install's scope, or a per-user request decision.
            let allowed = |capability: &str| {
                let grants = state.store.grants_for(&id, capability).ok()?;
                Some(installs.iter().any(|app| {
                    app.enabled
                        && grants
                            .iter()
                            .find(|g| g.scope == app.scope || (g.scope.kind == ScopeKind::User && g.granted_by == GRANTED_BY_REQUEST))
                            .is_some_and(|g| g.decision == RuleDecision::Allow)
                }))
            };
            if allowed(CAPABILITY) == Some(false) {
                stopped += self.stop_app(&id).await;
            } else if allowed("host.fs") == Some(false) {
                stopped += self.stop_in_workspace(&id).await;
            }
        }
        if stopped > 0 {
            tracing::info!(stopped, "stopped app services after missed events");
        }
    }

    async fn on_event(self: &Arc<Self>, ev: &Event) {
        match ev.kind.as_str() {
            "apps.changed" => {
                let change = ev.payload.get("change").and_then(Value::as_str).unwrap_or_default();
                if let (Some(app), true) =
                    (ev.payload.get("appId").and_then(Value::as_str), matches!(change, "uninstalled" | "disabled" | "stopped"))
                {
                    // Off the watch loop: a slow stop must not let the event bus overflow behind it.
                    let (me, app, change) = (self.clone(), app.to_string(), change.to_string());
                    tokio::spawn(async move {
                        let n = me.stop_app(&app).await;
                        if n > 0 {
                            tracing::info!(app, change, n, "stopped app services");
                        }
                    });
                }
            }
            "activity.appended" => {
                let a = ev.payload.get("activity");
                let kind = a.and_then(|a| a.get("kind")).and_then(Value::as_str);
                let app = a.and_then(|a| a.get("appId")).and_then(Value::as_str);
                // The person revoked `host.service`: the helpers it allowed must not keep running (PL-28, CR EN4).
                let revoked = a.and_then(|a| a.get("detail")).and_then(|d| d.get("capability")).and_then(Value::as_str);
                // Without `host.fs` the ones working in the workspace folder go.
                if let (Some("grant.revoked"), Some(capability @ (CAPABILITY | "host.fs")), Some(app)) = (kind, revoked, app) {
                    let (me, app, all) = (self.clone(), app.to_string(), capability == CAPABILITY);
                    tokio::spawn(async move {
                        let n = if all { me.stop_app(&app).await } else { me.stop_in_workspace(&app).await };
                        if n > 0 {
                            tracing::info!(app, n, "stopped app services after the grant was revoked");
                        }
                    });
                }
            }
            _ => {}
        }
    }
}

async fn stop_svc(s: &Arc<Svc>, now: bool) {
    s.stopping.store(true, std::sync::atomic::Ordering::Relaxed);
    if let Some(tx) = s.kill.lock().unwrap().take() {
        let _ = tx.send(now);
    }
    let mut done = s.done.clone();
    let _ = tokio::time::timeout(STOP_GRACE + Duration::from_secs(2), async {
        while !*done.borrow() {
            if done.changed().await.is_err() {
                break;
            }
        }
    })
    .await;
}

/// Ends a stdio helper once no socket has been open for `after`.
async fn stop_when_unused(svc: Arc<Svc>, after: Duration) {
    let Some(stdio) = svc.stdio.as_ref() else { return };
    let (mut since, mut done) = (stdio.unused_since.subscribe(), svc.done.clone());
    loop {
        let from = *since.borrow_and_update();
        tokio::select! {
            _ = done.changed() => return,
            _ = since.changed() => {}
            _ = tokio::time::sleep_until(from.unwrap_or_else(Instant::now) + after), if from.is_some() => {
                {
                    // Under the lock a socket takes to open: either it was first, or it finds the helper stopping.
                    let _free = stdio.free.lock().unwrap();
                    if *stdio.unused_since.borrow() != from {
                        continue;
                    }
                    svc.stopping.store(true, std::sync::atomic::Ordering::Relaxed);
                }
                tracing::info!(app = svc.app_id, id = svc.id, "stopped an unused app service");
                stop_svc(&svc, false).await;
                return;
            }
        }
    }
}

/// SIGKILLs a helper's process group once: on [`GroupGuard::kill`], or on drop if that never ran.
struct GroupGuard(Option<u32>);

impl GroupGuard {
    fn kill(mut self) {
        kill_group(self.0.take(), true);
    }
}

impl Drop for GroupGuard {
    fn drop(&mut self) {
        kill_group(self.0.take(), true);
    }
}

fn kill_group(pid: Option<u32>, hard: bool) {
    #[cfg(unix)]
    if let Some(pid) = pid {
        // The helper leads its own process group (process_group(0)), so this reaches its children too.
        unsafe {
            libc::kill(-(pid as i32), if hard { libc::SIGKILL } else { libc::SIGTERM });
        }
    }
    #[cfg(windows)]
    if let Some(pid) = pid {
        let mut cmd = std::process::Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T"]);
        if hard {
            cmd.arg("/F");
        }
        let _ = cmd.output();
    }
    #[cfg(not(any(unix, windows)))]
    let _ = (pid, hard);
}

// ---------------------------------------------------------------- capability

pub struct ServiceCap(pub Arc<Services>);

/// Whether a capability call starts a helper in the workspace folder. The broker then also needs the app's `host.fs`
/// ([`check_workspace_grant`]) and, from a surface, that the surface lists it.
pub(crate) fn asks_workspace(capability: &str, op: &str, args: &Value) -> bool {
    capability == CAPABILITY && op == "start" && args.get("workspace") == Some(&Value::Bool(true))
}

/// The workspace folder is `host.fs`'s to open: the app must both declare and be granted it as a root.
pub(crate) fn check_workspace_grant(state: &HostState, app: &InstalledApp) -> MiniResult<()> {
    let declared = app.manifest.declares("host.fs").is_some_and(|c| mini_caps::grants_workspace(&Value::Object(c.constraints.clone())));
    let granted = match crate::dispatch::grant_constraints(state, app, "host.fs") {
        Ok(c) => mini_caps::grants_workspace(&c),
        Err(e) if matches!(e.code, ErrorCode::CapabilityNotDeclared | ErrorCode::CapabilityNotGranted) => false,
        Err(e) => return Err(e),
    };
    if declared && granted {
        return Ok(());
    }
    Err(MiniError::forbidden(format!("{} may not use this workspace's folder, so it cannot run a helper there.", app.manifest.name))
        .with_detail(json!({ "reason": "workspace_not_granted" })))
}

impl Capability for ServiceCap {
    fn id(&self) -> &'static str {
        CAPABILITY
    }
    fn ops(&self) -> &'static [&'static str] {
        OPS
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "status" | "probe" => SideEffect::None,
            "stop" => SideEffect::Local,
            _ => SideEffect::External,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let svcs = self.0.clone();
        Box::pin(async move {
            // The app whose code makes the call (set by the host from the worker or view, never from the arguments), whoever
            // it acts for: a worker answering the person, an agent or another app reaches its own helper and no other's
            // (the rule `schedule` has, schedule.rs `owner`).
            let app_id = match (&call.actor, call.app_id.as_deref()) {
                (_, Some(app)) if !app.is_empty() => app.to_string(),
                (Actor::App { app_id }, None) if !app_id.is_empty() => app_id.clone(),
                _ => return Err(MiniError::forbidden("Only the app itself can manage its services.")),
            };
            let confined = is_confined(&call.constraints);
            let key_of = |id: &str| crate::service_data::slot(&svcs, &app_id, id, &call.context, confined).key;
            let out = match call.op.as_str() {
                "start" => {
                    let folder = || mini_caps::workspace_root(call.env.as_ref(), &call.context);
                    start(&svcs, &app_id, &call.context, &call.constraints, &call.args, folder).await?
                }
                "request" => request(&svcs, &app_id, &key_of(&service_id(&call.args)?), &call.context, &call.args).await?,
                "stop" => {
                    let id = key_of(&service_id(&call.args)?);
                    match svcs.get(&app_id, &id) {
                        Some(s) => {
                            let was = s.running();
                            stop_svc(&s, false).await;
                            svcs.forget(&s);
                            json!({ "stopped": was })
                        }
                        None => json!({ "stopped": false }),
                    }
                }
                "status" => match call.args.get("id").filter(|v| !v.is_null()) {
                    Some(_) => {
                        let id = key_of(&service_id(&call.args)?);
                        let full_log = call.args.get("log").and_then(Value::as_bool).unwrap_or(false);
                        let svc = svcs.get(&app_id, &id);
                        let stats = svcs.stats_for(svc.as_slice()).await;
                        json!({ "service": svc.map(|s| {
                            let mut v = s.view(&stats);
                            if full_log { v["log"] = Value::String(String::from_utf8_lossy(&s.log.lock().unwrap().iter().copied().collect::<Vec<u8>>()).into_owned()); }
                            v
                        }) })
                    }
                    None => {
                        let mut list = svcs.of_app(&app_id);
                        list.retain(|s| s.key == key_of(&s.id));
                        let stats = svcs.stats_for(&list).await;
                        json!({ "services": list.iter().map(|s| s.view(&stats)).collect::<Vec<_>>() })
                    }
                },
                "probe" => {
                    let dir = svcs.data_dir(&app_id);
                    let folder = mini_caps::workspace_root(call.env.as_ref(), &call.context).ok();
                    let list: Vec<Value> = allowlist(&call.constraints)
                        .iter()
                        .map(|c| {
                            let path = resolve_command(c, &dir);
                            let mut v = json!({ "command": c, "path": path.as_ref().map(|p| p.to_string_lossy().into_owned()) });
                            if path.zip(std::env::home_dir()).is_some_and(|(p, home)| rustup_lacks(&p, &home.join(".rustup"), folder.as_deref())) {
                                v["absent"] = Value::Bool(true);
                            }
                            v
                        })
                        .collect();
                    json!({ "commands": list, "dataDir": dir.to_string_lossy() })
                }
                other => return Err(MiniError::not_found(format!("host.service has no operation {other}."))),
            };
            Ok(CapOutput::Json(out))
        })
    }
}

fn service_id(args: &Value) -> MiniResult<String> {
    let id = args.get("id").and_then(Value::as_str).ok_or_else(|| MiniError::invalid("`id` is required"))?;
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
        return Err(MiniError::invalid("`id` must be 1–64 characters of A-Z a-z 0-9 . _ -"));
    }
    Ok(id.to_string())
}

/// `not_running` tells the app that this request reached nothing, so it may start its helper and send it again (sdk/js helper.ts).
fn not_running() -> MiniError {
    MiniError::not_found("That service is not running.").with_detail(json!({ "reason": "not_running" }))
}

fn updating() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "The app is being updated. Try again in a moment.").with_detail(json!({ "reason": "updating" }))
}

/// Wait a little for a language that is on its way (the person agreed to it in the install review); a slow line says how far it is,
/// and whoever asked tries again.
async fn bring(r: &'static mini_caps::runtimes::Runtime, wait_ms: u64) -> MiniResult<()> {
    let task = tokio::spawn(mini_caps::runtimes::ensure(r));
    match tokio::time::timeout(Duration::from_millis(wait_ms), task).await {
        Ok(done) => done.map_err(|e| MiniError::internal(e.to_string()))?,
        // The download goes on without this caller.
        Err(_) => {
            let percent = mini_caps::runtimes::progress(r).unwrap_or(0);
            Err(MiniError::new(ErrorCode::Conflict, format!("Mini is getting {} ready for this app: {percent}% so far.", r.label)).with_detail(json!({ "reason": "getting_ready", "runtime": r.id, "percent": percent })))
        }
    }
}

fn is_confined(constraints: &Value) -> bool {
    constraints.get("confined").and_then(Value::as_bool) == Some(true)
}

fn allowlist(constraints: &Value) -> Vec<String> {
    constraints
        .get("commands")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|c| c.as_str().map(String::from)).collect())
        .unwrap_or_default()
}

fn expand(s: &str, data_dir: &Path, port: Option<u16>) -> String {
    let mut out = s.replace("${dataDir}", &data_dir.to_string_lossy());
    if let Some(p) = port {
        out = out.replace("${port}", &p.to_string());
    }
    out
}

/// A declared command → an executable file: an absolute path (after `${dataDir}`), or a name on `PATH`.
pub fn resolve_command(entry: &str, data_dir: &Path) -> Option<PathBuf> {
    let e = expand(entry, data_dir, None);
    let is_exec = |p: &Path| -> bool {
        let Ok(m) = std::fs::metadata(p) else { return false };
        if !m.is_file() {
            return false;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            m.permissions().mode() & 0o111 != 0
        }
        #[cfg(not(unix))]
        true
    };
    let check_path = |p: &Path| -> Option<PathBuf> {
        if is_exec(p) {
            return Some(p.to_path_buf());
        }
        #[cfg(windows)]
        {
            for ext in ["exe", "cmd", "bat"] {
                let with_ext = p.with_extension(ext);
                if is_exec(&with_ext) {
                    return Some(with_ext);
                }
            }
        }
        None
    };

    let p = Path::new(&e);
    if p.is_absolute() {
        return check_path(p);
    }
    if e.contains('/') || e.contains('\\') || e.is_empty() {
        return None;
    }
    let path = std::env::var_os("PATH")?;
    #[allow(unused_mut)]
    let mut names = vec![e.as_str()];
    #[cfg(windows)]
    {
        if e == "python3" {
            names.push("python");
        } else if e == "python" {
            names.push("python3");
        }
    }
    for name in names {
        if let Some(found) = std::env::split_paths(&path).filter_map(|d| check_path(&d.join(name))).next() {
            return Some(found);
        }
    }
    None
}

/// rustup leaves a stand-in under the name of every tool it could install, and running one can download a toolchain. So
/// whether the tool is really there for `folder` is read from rustup's own files, and nothing is run. True only when it is
/// sure: `path` is a stand-in, and the toolchain rustup would take in `folder` does not hold the tool.
fn rustup_lacks(path: &Path, rustup_home: &Path, folder: Option<&Path>) -> bool {
    let (Some(name), rustup) = (path.file_name(), path.with_file_name(format!("rustup{}", std::env::consts::EXE_SUFFIX))) else { return false };
    if rustup.file_name() == Some(name) {
        return false;
    }
    // A link to rustup, or a copy of it where links are not used.
    let real = |p: &Path| std::fs::canonicalize(p).ok();
    let size = |p: &Path| std::fs::metadata(p).ok().map(|m| m.len());
    if real(&rustup).is_none() || (real(path) != real(&rustup) && size(path) != size(&rustup)) {
        return false;
    }
    let Ok(installed) = std::fs::read_dir(rustup_home.join("toolchains")) else { return false };
    let Some(wanted) = rustup_toolchain(rustup_home, folder) else { return false };
    // "stable" and "1.80.0" are kept with the computer's own kind after them.
    !installed.flatten().any(|t| {
        let is = t.file_name().to_string_lossy().into_owned();
        is.strip_prefix(&wanted).is_some_and(|rest| rest.is_empty() || rest.starts_with('-')) && t.path().join("bin").join(name).is_file()
    })
}

/// The toolchain rustup takes in `folder`, by its own order: from the folder outwards what its settings or a `rust-toolchain`
/// file say, then the default. None when that can't be told.
fn rustup_toolchain(rustup_home: &Path, folder: Option<&Path>) -> Option<String> {
    let plain = |v: &str| v.trim().trim_matches(['"', '\'']).to_string();
    let settings = std::fs::read_to_string(rustup_home.join("settings.toml")).ok()?;
    let (mut default, mut overrides, mut section) = (None, HashMap::new(), "");
    for line in settings.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
        if line.starts_with('[') {
            section = line;
        } else if let Some((k, v)) = line.rsplit_once('=') {
            if section == "[overrides]" {
                overrides.insert(PathBuf::from(plain(&k.replace("\\\\", "\\"))), plain(v));
            } else if k.trim() == "default_toolchain" {
                default = Some(plain(v));
            }
        }
    }
    for dir in folder.into_iter().flat_map(Path::ancestors) {
        if let Some(t) = overrides.get(dir) {
            return Some(t.clone());
        }
        let Some(text) = ["rust-toolchain", "rust-toolchain.toml"].iter().find_map(|f| std::fs::read_to_string(dir.join(f)).ok()) else { continue };
        if !text.contains('[') {
            return text.split_whitespace().next().map(String::from);
        }
        let channel = text.lines().filter_map(|l| l.split_once('=')).find(|(k, _)| k.trim() == "channel");
        return channel.map(|(_, v)| plain(v.split('#').next().unwrap_or(v)));
    }
    default
}

/// `request {id, path, method?, body?}` → `{status, contentType, body}`: a worker has no HTTP of its own, so its actions (and
/// through them the agent, a schedule or another app) reach the app's own running helper here. `body` goes out as JSON.
async fn request(svcs: &Arc<Services>, app_id: &str, key: &str, ctx: &mini_contract::Context, args: &Value) -> MiniResult<Value> {
    let path = args.get("path").and_then(Value::as_str).unwrap_or("/");
    if !path.starts_with('/') || path.len() > 8192 || path.split('?').next().is_some_and(|p| p.contains("..")) || path.bytes().any(|b| b <= b' ' || b == 0x7f) {
        return Err(MiniError::invalid("`path` must start with / and be a plain, encoded path."));
    }
    let method = args.get("method").and_then(Value::as_str).unwrap_or("GET");
    if !matches!(method, "GET" | "POST" | "PUT" | "DELETE") {
        return Err(MiniError::invalid("`method` must be GET, POST, PUT or DELETE."));
    }
    let body = match args.get("body") {
        None | Some(Value::Null) => Vec::new(),
        Some(v) => serde_json::to_vec(v).map_err(|e| MiniError::invalid(e.to_string()))?,
    };
    if body.len() > MAX_PROXY_BODY {
        return Err(MiniError::invalid("The request is larger than 2 MB."));
    }
    let running = svcs.get(app_id, key).filter(|v| v.running());
    let team = svcs.state.get().and_then(Weak::upgrade).filter(|s| running.is_none() && crate::team_server::known(s, ctx, app_id));
    let (status, ctype, bytes) = if let Some(state) = team {
        let (status, ctype, bytes) = crate::team_server::ask(&state, app_id, ctx, method, path, Some((body, "application/json".into()))).await.map_err(|e| e.0)?;
        (status, ctype, Bytes::from(bytes))
    } else {
        let svc = running.ok_or_else(not_running)?;
        has_room(&svc, method)?;
        let port = svc.port.ok_or_else(|| MiniError::invalid("That service has no port."))?;
        tokio::time::timeout(PROXY_TIMEOUT, http_forward(port, method, path, (!body.is_empty()).then_some("application/json"), &body))
            .await
            .map_err(|_| MiniError::new(ErrorCode::Timeout, "The service did not answer in time."))?
            .map_err(no_answer)?
    };
    let is_json = ctype.as_deref().is_some_and(|c| c.contains("json"));
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let body = if is_json { serde_json::from_str(&text).unwrap_or(Value::String(text)) } else { Value::String(text) };
    Ok(json!({ "status": status, "contentType": ctype, "body": body }))
}

/// In a trial of an app this whole Mini is held to the project's folder and to a few ports: its apps' servers get those.
fn free_port() -> MiniResult<u16> {
    if let Ok(list) = std::env::var(mini_caps::confine::TRIAL_PORTS) {
        let free = list.split(',').filter_map(|p| p.trim().parse::<u16>().ok()).find(|p| std::net::TcpListener::bind(("127.0.0.1", *p)).is_ok());
        return free.ok_or_else(|| MiniError::new(ErrorCode::Conflict, "This trial has no port left for another server."));
    }
    let l = std::net::TcpListener::bind(("127.0.0.1", 0)).map_err(|e| MiniError::internal(format!("no free port: {e}")))?;
    Ok(l.local_addr().map_err(|e| MiniError::internal(e.to_string()))?.port())
}

fn app_row(state: &S, app_id: &str, ctx: &mini_contract::Context) -> MiniResult<Arc<mini_contract::InstalledApp>> {
    match crate::apps::visible_app_arc(state, ctx, app_id)? {
        Some(a) => Ok(a),
        None => crate::apps::find_app_arc(state, app_id)?.ok_or_else(|| MiniError::forbidden("This app is not installed.")),
    }
}

/// The installed package's own folder: `${appDir}` in a helper's arguments, so an app can bring its server with it.
fn app_dir(svcs: &Services, app_id: &str, ctx: &mini_contract::Context) -> MiniResult<PathBuf> {
    let state = svcs.state.get().and_then(Weak::upgrade).ok_or_else(|| MiniError::internal("the host is stopping"))?;
    let app = app_row(&state, app_id, ctx)?;
    std::fs::canonicalize(&app.dir).map_err(|e| MiniError::internal(format!("the app's folder: {e}")))
}

fn gigabytes(bytes: u64) -> String {
    if bytes >= 1 << 30 { format!("{} GB", bytes >> 30) } else { format!("{} MB", bytes >> 20) }
}

/// Looks now and then at all an app's own server has started and saved, and ends it when that is more than its [`Room`].
async fn keep_to_room(svcs: Weak<Services>, svc: Arc<Svc>, room: Room, data: PathBuf) {
    let mut done = svc.done.clone();
    let (mut wait, mut looks) = (room.look, 0u32);
    loop {
        // The disk at once and then every sixth time: that look goes through every file.
        if looks % 6 == 0 {
            let dir = data.clone();
            let used = tokio::task::spawn_blocking(move || crate::service_data::size(&dir)).await.unwrap_or(0);
            svc.full.store(used >= room.disk, std::sync::atomic::Ordering::Relaxed);
            // What it goes on writing of its own accord ends it.
            if used >= room.disk + room.disk / 4 {
                return over(&svc, format!("It saved more than its {} on this computer.", gigabytes(room.disk))).await;
            }
        }
        looks += 1;
        tokio::select! {
            _ = done.wait_for(|d| *d) => return,
            _ = tokio::time::sleep(wait) => {}
        }
        let Some(all) = svcs.upgrade() else { return };
        let now = all.stats_for(std::slice::from_ref(&svc)).await;
        drop(all);
        let Some(g) = svc.pid.and_then(|p| now.get(&p)) else { continue };
        if g.memory_bytes > room.memory {
            return over(&svc, format!("It used more than its {} of memory.", gigabytes(room.memory))).await;
        }
        if g.processes > room.programs {
            return over(&svc, format!("It started more than its {} programs.", room.programs)).await;
        }
        let near = g.memory_bytes > room.memory / 2 || g.processes > room.programs / 8;
        wait = if near { room.look / 5 } else { room.look };
    }
}

async fn over(svc: &Arc<Svc>, why: String) {
    log_bytes(svc, format!("Mini stopped this server. {why}\n").as_bytes());
    *svc.over.lock().unwrap() = Some(why);
    stop_svc(svc, true).await;
}

/// Nothing more goes in once the data is at its limit. Reading and deleting still work, so the person can make room.
fn has_room(svc: &Svc, method: &str) -> MiniResult<()> {
    if svc.full.load(std::sync::atomic::Ordering::Relaxed) && matches!(method, "POST" | "PUT") {
        return Err(MiniError::new(ErrorCode::Conflict, "This app's space on this computer is full. Delete something in it first.").with_detail(json!({ "reason": "full" })));
    }
    Ok(())
}

/// `folder` finds the caller's workspace folder; asked only for `workspace: true`.
async fn start(
    svcs: &Arc<Services>,
    app_id: &str,
    ctx: &mini_contract::Context,
    constraints: &Value,
    args: &Value,
    folder: impl FnOnce() -> MiniResult<PathBuf>,
) -> MiniResult<Value> {
    let id = service_id(args)?;
    if svcs.state.get().and_then(Weak::upgrade).is_some_and(|st| crate::background::paused(&st)) {
        return Err(MiniError::new(ErrorCode::Conflict, "Background work is paused. Resume it from Mini's icon menu or in Settings › General › Background, then start the service.").with_detail(json!({ "reason": "background_paused" })));
    }
    let command = args.get("command").and_then(Value::as_str).ok_or_else(|| MiniError::invalid("`command` is required"))?;
    let allowed = allowlist(constraints);
    if !allowed.iter().any(|c| c == command) {
        return Err(MiniError::forbidden(format!("`{command}` is not one of the services this app may run")));
    }
    if svcs.held.lock().unwrap().contains(app_id) {
        return Err(updating());
    }
    let confined = is_confined(constraints);
    let stdio = match args.get("transport") {
        None | Some(Value::Null) => false,
        Some(v) if v == "tcp" => false,
        Some(v) if v == "stdio" => true,
        Some(_) => return Err(MiniError::invalid("`transport` must be \"tcp\" or \"stdio\"")),
    };
    let unused_stop = match args.get("unusedStopMs") {
        None | Some(Value::Null) => None,
        Some(_) if !stdio => return Err(MiniError::invalid("`unusedStopMs` is for the stdio transport")),
        Some(v) => Some(v.as_u64().filter(|ms| UNUSED_STOP_MS.contains(ms)).map(Duration::from_millis).ok_or_else(|| {
            MiniError::invalid(format!("`unusedStopMs` must be a whole number from {} to {}", UNUSED_STOP_MS.start(), UNUSED_STOP_MS.end()))
        })?),
    };
    // The broker checked the app's `host.fs` (`check_workspace_grant`); which folder it is comes from the call's context alone.
    let workspace = match args.get("workspace") {
        None | Some(Value::Null | Value::Bool(false)) => None,
        Some(Value::Bool(true)) if confined => {
            return Err(MiniError::invalid("`workspace` is not for a confined helper: the system holds it to the app's own files"))
        }
        Some(Value::Bool(true)) => Some(folder()?),
        Some(_) => return Err(MiniError::invalid("`workspace` is true or false: an app cannot name a folder")),
    };
    let slot = crate::service_data::slot(svcs, app_id, &id, ctx, confined);
    let key = slot.key;
    let one = {
        let mut all = svcs.starting.lock().unwrap();
        all.retain(|_, w| w.strong_count() > 0);
        let known = all.get(&(app_id.to_string(), key.clone())).and_then(Weak::upgrade);
        known.unwrap_or_else(|| {
            let new = Arc::new(tokio::sync::Mutex::new(()));
            all.insert((app_id.to_string(), key.clone()), Arc::downgrade(&new));
            new
        })
    };
    let _one = one.lock().await;
    if let Some(state) = svcs.state.get().and_then(Weak::upgrade).filter(|_| confined && ctx.account.is_some()) {
        let version = app_row(&state, app_id, ctx)?.version.clone();
        if let Some(team) = crate::team_server::start(&state, app_id, &version, &id, &key, ctx).await? {
            // It ran here until the team began to share it. What it saved stays on this computer.
            if let Some(s) = svcs.get(app_id, &key) {
                stop_svc(&s, false).await;
            }
            return Ok(team);
        }
    }
    if let Some(s) = svcs.get(app_id, &key) {
        // The app was updated while its helper ran: the new version's screen must not talk to the old version's server.
        if s.running() && s.own_dir.is_some() && s.own_dir != Some(app_dir(svcs, app_id, ctx)?) {
            stop_svc(&s, false).await;
        }
        if s.running() && s.workspace != workspace {
            return Err(MiniError::new(ErrorCode::Conflict, "This helper is already running in another folder. Stop it first.")
                .with_detail(json!({ "reason": "other_workspace" })));
        }
        if s.running() && !s.renew() {
            // It is ending: wait for that, then start a new one.
            stop_svc(&s, false).await;
        }
        if s.running() {
            let stats = svcs.stats_for(std::slice::from_ref(&s)).await;
            let mut v = s.view(&stats);
            v["alreadyRunning"] = Value::Bool(true);
            return Ok(json!({ "service": v }));
        }
        svcs.forget(&s);
    }
    let raw_args: Vec<String> = match args.get("args") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(a)) => a
            .iter()
            .map(|v| v.as_str().map(String::from).ok_or_else(|| MiniError::invalid("`args` must be strings")))
            .collect::<MiniResult<_>>()?,
        Some(_) => return Err(MiniError::invalid("`args` must be a list of strings")),
    };
    if raw_args.len() > MAX_ARGS || raw_args.iter().any(|a| a.len() > MAX_ARG_LEN || a.contains('\0')) {
        return Err(MiniError::invalid(format!("`args`: at most {MAX_ARGS} strings of at most {MAX_ARG_LEN} bytes, no NUL")));
    }
    let ready_ms = args.get("readyTimeoutMs").and_then(Value::as_u64).unwrap_or(DEFAULT_READY_MS).clamp(100, MAX_READY_MS);
    {
        let map = svcs.map.lock().unwrap();
        let mine = map.values().filter(|s| s.app_id == app_id && s.running()).count();
        let all = map.values().filter(|s| s.running()).count();
        if mine >= MAX_PER_APP || all >= MAX_TOTAL {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                format!("Too many helpers running (at most {MAX_PER_APP} per app, {MAX_TOTAL} in all). Stop one first."),
            ));
        }
    }
    let data_dir = slot.dir;
    if confined {
        crate::service_data::settle(svcs, app_id);
    }
    std::fs::create_dir_all(&data_dir).map_err(|e| MiniError::internal(format!("could not create the service folder: {e}")))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(svcs.profile.join("services"), std::fs::Permissions::from_mode(0o700));
        let _ = std::fs::set_permissions(svcs.data_dir(app_id), std::fs::Permissions::from_mode(0o700));
    }
    // An app held to its own files runs on Node.js or Python as Mini brings them, when the computer has none to rely on.
    if confined && std::env::var_os(mini_caps::confine::TRIAL_PORTS).is_none() {
        mini_caps::confine::possible()?; // said before a language is downloaded for nothing
    }
    let language = mini_caps::runtimes::for_command(command).filter(|_| confined);
    if let Some(r) = language.and_then(|_| mini_caps::runtimes::missing(command)) {
        bring(r, ready_ms).await?;
    }
    let path = match language {
        Some(_) => mini_caps::runtimes::find(command),
        None => resolve_command(command, &data_dir),
    }
        .ok_or_else(|| MiniError::not_found(format!("`{command}` is not installed on this machine")).with_detail(json!({ "reason": "command_missing", "command": command })))?;
    let wants_port = raw_args.iter().any(|a| a.contains("${port}"));
    if stdio && wants_port {
        return Err(MiniError::invalid("A stdio helper has no port: drop `${port}` or the stdio transport."));
    }
    let port = if wants_port { Some(free_port()?) } else { None };
    // `confined: true` in the manifest: the system holds the helper to the app's own files, its own data folder and its own
    // port, with no way out to the network (mini-caps confine.rs). Where that cannot be done, it does not start.
    let own_dir = if confined || raw_args.iter().any(|a| a.contains("${appDir}")) { Some(app_dir(svcs, app_id, ctx)?) } else { None };
    let argv: Vec<String> = raw_args
        .iter()
        .map(|a| match &own_dir {
            Some(d) => expand(&a.replace("${appDir}", &d.to_string_lossy()), &data_dir, port),
            None => expand(a, &data_dir, port),
        })
        .collect();

    // macOS does not start a held program inside another one, and in a trial everything is held already.
    let held_already = cfg!(target_os = "macos") && std::env::var_os(mini_caps::confine::TRIAL_PORTS).is_some();
    let room = *svcs.room.lock().unwrap();
    let mut cmd = if confined && !held_already {
        let data = std::fs::canonicalize(&data_dir).map_err(|e| MiniError::internal(e.to_string()))?;
        let limits = mini_caps::confine::Confine { read: own_dir.clone().into_iter().chain(mini_caps::runtimes::root()).collect(), write: vec![data], ports: port.into_iter().collect(), network: false, alone: true };
        let mut held = mini_caps::confine::command(&path, &limits)?;
        mini_caps::confine::hold_down(&mut held, room.memory, room.disk);
        held
    } else {
        tokio::process::Command::new(&path)
    };
    let stdin = if stdio { Stdio::piped() } else { Stdio::null() };
    cmd.args(&argv).current_dir(workspace.as_ref().unwrap_or(&data_dir)).env_clear().stdin(stdin).stdout(Stdio::piped()).stderr(Stdio::piped());
    for k in PASS_ENV {
        if let Some(v) = std::env::var_os(k) {
            cmd.env(k, v);
        }
    }
    if confined {
        cmd.env("HOME", &data_dir).env("TMPDIR", &data_dir);
    }
    cmd.kill_on_drop(true);
    // A held one already leads a session, and so a group, of its own.
    #[cfg(unix)]
    if !confined || held_already {
        cmd.process_group(0);
    }
    #[cfg(target_os = "linux")]
    unsafe {
        // If the host dies without cleaning up, the kernel kills the helper. The kernel means the thread that started it: a tokio
        // worker, which lives as long as the runtime unless `block_in_place` runs on it. That turns the worker into a spare
        // thread that ends after ten idle seconds, and takes every helper, MCP server and browser it started with it. So nothing
        // in the host uses it (the test below); blocking work goes to `spawn_blocking`.
        cmd.pre_exec(|| {
            libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
            Ok(())
        });
    }
    // From here until it is in `map`, no update can begin, so the update either finds it there and stops it, or kept it from starting.
    let svc = {
        let gate = svcs.held.lock().unwrap();
        if gate.contains(app_id) {
            return Err(updating());
        }
        // Or a removal: what is in `map` when it begins, it stops.
        if let Some(st) = svcs.state.get().and_then(Weak::upgrade) {
            crate::apps::refuse_removed_id(&st, app_id, None, "This app")?;
        }
        let mut child = cmd.spawn().map_err(|e| MiniError::internal(format!("could not start `{command}`: {e}")))?;
        let pid = child.id();
        let (kill_tx, kill_rx) = oneshot::channel::<bool>();
        let (done_tx, done_rx) = watch::channel(false);
        let mut stdout_frames = None;
        let pipes = if stdio {
            let (tx, out) = tokio::sync::mpsc::channel(STDIO_QUEUE);
            stdout_frames = Some(tx);
            Some(StdioPipes {
                free: Mutex::new(child.stdin.take().map(|stdin| Pipes { stdin, out })),
                unused_since: watch::Sender::new(Some(Instant::now())),
            })
        } else {
            None
        };
        let svc = Arc::new(Svc {
            app_id: app_id.to_string(),
            id: id.clone(),
            key: key.clone(),
            command: command.to_string(),
            path: path.clone(),
            args: argv,
            workspace,
            port,
            own_dir: own_dir.clone(),
            pid,
            started_at: now_ms(),
            log: Mutex::new(VecDeque::new()),
            exit: Mutex::new(None),
            kill: Mutex::new(Some(kill_tx)),
            done: done_rx,
            stopping: std::sync::atomic::AtomicBool::new(false),
            full: std::sync::atomic::AtomicBool::new(false),
            over: Mutex::new(None),
            stdio: pipes,
        });
        if let Some(out) = child.stdout.take() {
            match stdout_frames {
                Some(tx) => {
                    tokio::spawn(read_frames(out, tx, svc.clone()));
                }
                None => {
                    tokio::spawn(drain(out, svc.clone()));
                }
            }
        }
        if let Some(err) = child.stderr.take() {
            tokio::spawn(drain(err, svc.clone()));
        }
        // Supervisor: owns the child; records how it ended; tells the app if it was not asked to stop.
        {
            let svc = svc.clone();
            let state = svcs.state.get().cloned();
            // Armed until the helper's group is killed below. Made outside the task so it also fires if the task is
            // dropped before it first runs: when the runtime shuts down without `kill_all_now`, `kill_on_drop` alone
            // would kill only the leader and orphan what it started.
            let group = GroupGuard(svc.pid);
            tokio::spawn(async move {
                let status = tokio::select! {
                    st = child.wait() => st.ok(),
                    now = kill_rx => {
                        let hard = now.unwrap_or(true);
                        kill_group(svc.pid, hard);
                        match tokio::time::timeout(STOP_GRACE, child.wait()).await {
                            Ok(st) => st.ok(),
                            Err(_) => {
                                kill_group(svc.pid, true);
                                let _ = child.kill().await;
                                child.wait().await.ok()
                            }
                        }
                    }
                };
                // Whatever the helper left behind in its group goes too.
                group.kill();
                let (code, signal) = exit_parts(status);
                let over = svc.over.lock().unwrap().clone();
                let expected = over.is_none() && svc.is_stopping();
                *svc.exit.lock().unwrap() = Some(json!({ "code": code, "signal": signal, "at": now_ms(), "over": over, "expected": expected }));
                let _ = done_tx.send(true);
                if let Some(st) = state.and_then(|w| w.upgrade()) {
                    st.emit(
                        Event::new(
                            "service.exited",
                            json!({ "appId": svc.app_id, "id": svc.id, "proxy": svc.proxy(), "code": code, "signal": signal, "expected": expected, "over": over }),
                        )
                        .for_app(&svc.app_id),
                    );
                    crate::background::announce_changed(&st, "service");
                }
            });
        }
        svcs.map.lock().unwrap().insert((app_id.to_string(), key.clone()), svc.clone());
        drop(gate);
        svc
    };
    if let Some(after) = unused_stop {
        tokio::spawn(stop_when_unused(svc.clone(), after));
    }
    if confined {
        tokio::spawn(keep_to_room(Arc::downgrade(svcs), svc.clone(), room, data_dir.clone()));
    }
    if let Some(st) = svcs.state.get().and_then(|w| w.upgrade()) {
        crate::background::announce_changed(&st, "service");
    }

    if let Some(p) = port {
        let deadline = tokio::time::Instant::now() + Duration::from_millis(ready_ms);
        loop {
            if !svc.running() {
                let v = svc.view(&HashMap::new());
                svcs.map.lock().unwrap().remove(&(app_id.to_string(), key.clone()));
                return Err(MiniError::new(ErrorCode::UpstreamError, format!("`{command}` exited before it was ready"))
                    .with_detail(json!({ "reason": "exited", "exit": v["exit"], "logTail": v["logTail"] })));
            }
            if tokio::net::TcpStream::connect(("127.0.0.1", p)).await.is_ok() {
                break;
            }
            if tokio::time::Instant::now() >= deadline {
                let v = svc.view(&HashMap::new()); // only `logTail` is used: no sample
                stop_svc(&svc, true).await;
                svcs.map.lock().unwrap().remove(&(app_id.to_string(), key.clone()));
                return Err(MiniError::new(ErrorCode::Timeout, format!("`{command}` did not open its port within {ready_ms} ms"))
                    .with_detail(json!({ "reason": "not_ready", "logTail": v["logTail"] })));
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
    let stats = svcs.stats_for(std::slice::from_ref(&svc)).await;
    Ok(json!({ "service": svc.view(&stats) }))
}

#[cfg(unix)]
fn exit_parts(st: Option<std::process::ExitStatus>) -> (Option<i32>, Option<i32>) {
    use std::os::unix::process::ExitStatusExt;
    match st {
        Some(s) => (s.code(), s.signal()),
        None => (None, None),
    }
}
#[cfg(not(unix))]
fn exit_parts(st: Option<std::process::ExitStatus>) -> (Option<i32>, Option<i32>) {
    (st.and_then(|s| s.code()), None)
}

/// Reads `Content-Length` framed messages (LSP / DAP base protocol) from a stdio helper's stdout and
/// queues each body for the app's socket. Bytes that are not a frame header (a helper printing a
/// banner before its first message) go to the log, as do frames too large to forward; the stream
/// then resynchronises on the next header. A full queue waits (back pressure on the helper).
async fn read_frames<R: AsyncRead + Unpin>(mut r: R, tx: tokio::sync::mpsc::Sender<Vec<u8>>, svc: Arc<Svc>) {
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        loop {
            match take_frame(&mut buf) {
                // A failed send means the service is gone; keep reading so the helper never blocks on write.
                Frame::Body(body) => drop(tx.send(body).await),
                Frame::Junk(bytes) => log_bytes(&svc, &bytes),
                Frame::Need => break,
            }
        }
        match r.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
    }
}

enum Frame {
    Body(Vec<u8>),
    /// Bytes to drop from the stream (logged).
    Junk(Vec<u8>),
    Need,
}

/// One step of the stdout parser over the bytes read so far.
fn take_frame(buf: &mut Vec<u8>) -> Frame {
    let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") else {
        // No header end yet. A header block is small; anything past the cap is noise.
        if buf.len() > MAX_FRAME_HEADER {
            return Frame::Junk(std::mem::take(buf));
        }
        return Frame::Need;
    };
    let head = String::from_utf8_lossy(&buf[..end]).into_owned();
    let len = head.lines().filter_map(|l| l.split_once(':')).find_map(|(k, v)| {
        k.trim().eq_ignore_ascii_case("content-length").then(|| v.trim().parse::<usize>().ok()).flatten()
    });
    let Some(len) = len else {
        return Frame::Junk(buf.drain(..end + 4).collect());
    };
    if len > MAX_FRAME {
        return Frame::Junk(buf.drain(..end + 4).collect());
    }
    if buf.len() < end + 4 + len {
        return Frame::Need;
    }
    let mut body: Vec<u8> = buf.drain(..end + 4 + len).collect();
    body.drain(..end + 4);
    Frame::Body(body)
}

fn log_bytes(svc: &Svc, bytes: &[u8]) {
    let mut l = svc.log.lock().unwrap();
    l.extend(bytes);
    while l.len() > LOG_TAIL {
        l.pop_front();
    }
}

/// Bridges an app's socket to a stdio helper: each text or binary message is one body, sent to stdin
/// with its `Content-Length` header; each stdout frame comes back as one text message (binary when it
/// is not UTF-8). One socket at a time; a second is refused before the upgrade.
async fn bridge_stdio(sock: WebSocket, mut session: StdioSession) {
    use AxMsg as M;
    let StdioSession { svc, pipes: Some(pipes), writing } = &mut session else { return };
    let mut done = svc.done.clone();
    let (mut tx, mut rx) = sock.split();
    loop {
        tokio::select! {
            m = rx.next() => match m {
                Some(Ok(m @ (M::Text(_) | M::Binary(_)))) => {
                    *writing = true;
                    // The helper may be writing more than its pipe holds before it reads: its output is taken meanwhile, or both would
                    // wait for each other for good.
                    let data = m.into_data();
                    let mut write = std::pin::pin!(write_frame(&mut pipes.stdin, &data));
                    let written = loop {
                        tokio::select! {
                            r = &mut write => break r.is_ok(),
                            body = pipes.out.recv() => match body {
                                Some(body) => if tx.send(frame_message(body)).await.is_err() { break false },
                                None => break false,
                            },
                            _ = done.changed() => break false,
                        }
                    };
                    if !written { break; }
                    *writing = false;
                }
                Some(Ok(M::Ping(_) | M::Pong(_))) => {}
                _ => break,
            },
            body = pipes.out.recv() => match body {
                Some(body) => if tx.send(frame_message(body)).await.is_err() { break; },
                None => break,
            },
            _ = done.changed() => break,
        }
    }
    // The pipes go back before the app hears that the socket closed, so its reconnect finds them.
    drop(session);
    let _ = tx.send(M::Close(None)).await;
}

fn frame_message(body: Vec<u8>) -> AxMsg {
    match String::from_utf8(body) {
        Ok(s) => AxMsg::Text(s.into()),
        Err(e) => AxMsg::Binary(e.into_bytes().into()),
    }
}

async fn write_frame(w: &mut tokio::process::ChildStdin, body: &[u8]) -> std::io::Result<()> {
    w.write_all(format!("Content-Length: {}\r\n\r\n", body.len()).as_bytes()).await?;
    w.write_all(body).await?;
    w.flush().await
}

async fn drain<R: AsyncRead + Unpin>(mut r: R, svc: Arc<Svc>) {
    let mut buf = [0u8; 8192];
    loop {
        match r.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let mut l = svc.log.lock().unwrap();
                l.extend(&buf[..n]);
                while l.len() > LOG_TAIL {
                    l.pop_front();
                }
            }
        }
    }
}

/// Memory and CPU of one process group.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct GroupStats {
    processes: u32,
    memory_bytes: u64,
    cpu_ms: u64,
}

impl GroupStats {
    fn json(&self) -> Value {
        json!({ "processes": self.processes, "memoryBytes": self.memory_bytes, "cpuMs": self.cpu_ms })
    }
}

/// Memory and CPU of a helper's whole process group. Blocking: one pass over the process table.
pub fn group_stats(pgid: u32) -> Option<Value> {
    sample_groups(&[pgid]).get(&pgid).map(GroupStats::json)
}

/// One blocking pass over the process table for all of `pgids` (Linux: `/proc`; macOS: a single `ps`). A group with no
/// process left is absent on macOS and zero on Linux, as before.
fn sample_groups(pgids: &[u32]) -> HashMap<u32, GroupStats> {
    if pgids.is_empty() {
        return HashMap::new();
    }
    #[cfg(target_os = "linux")]
    {
        let tick = unsafe { libc::sysconf(libc::_SC_CLK_TCK) }.max(1) as u64;
        let page = unsafe { libc::sysconf(libc::_SC_PAGESIZE) }.max(1) as u64;
        let Ok(dir) = std::fs::read_dir("/proc") else { return HashMap::new() };
        // `cpu_ms` holds clock ticks until the end, so the rounding is the same as for one group.
        let mut out: HashMap<u32, GroupStats> = pgids.iter().map(|&g| (g, GroupStats::default())).collect();
        for e in dir.flatten() {
            let name = e.file_name();
            let Some(pid) = name.to_str().and_then(|s| s.parse::<u32>().ok()) else { continue };
            let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else { continue };
            // Fields after the `(comm)`: state ppid pgrp … utime(14) stime(15) … rss(24).
            let Some(rest) = stat.rfind(')').map(|i| &stat[i + 2..]) else { continue };
            let f: Vec<&str> = rest.split_whitespace().collect();
            if f.len() < 22 {
                continue;
            }
            let Some(g) = f[2].parse::<u32>().ok().and_then(|pgrp| out.get_mut(&pgrp)) else { continue };
            g.processes += 1;
            g.cpu_ms += f[11].parse::<u64>().unwrap_or(0) + f[12].parse::<u64>().unwrap_or(0);
            // Proportional set size is fairer for multi-process engines (shared pages counted once).
            let pss = std::fs::read_to_string(format!("/proc/{pid}/smaps_rollup")).ok().and_then(|s| {
                s.lines().find(|l| l.starts_with("Pss:")).and_then(|l| l.split_whitespace().nth(1)).and_then(|kb| kb.parse::<u64>().ok())
            });
            g.memory_bytes += match pss {
                Some(kb) => kb * 1024,
                None => f[21].parse::<u64>().unwrap_or(0) * page,
            };
        }
        for g in out.values_mut() {
            g.cpu_ms = g.cpu_ms * 1000 / tick;
        }
        out
    }
    #[cfg(target_os = "macos")]
    {
        let Ok(output) = std::process::Command::new("ps").args(["-axo", "pid=,pgid=,rss=,time="]).output() else { return HashMap::new() };
        if !output.status.success() {
            return HashMap::new();
        }
        parse_groups(&String::from_utf8_lossy(&output.stdout), pgids)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        HashMap::new()
    }
}

#[cfg(any(target_os = "macos", test))]
fn parse_groups(output: &str, pgids: &[u32]) -> HashMap<u32, GroupStats> {
    let mut out: HashMap<u32, GroupStats> = HashMap::new();
    for line in output.lines() {
        let fields: Vec<_> = line.split_whitespace().collect();
        if fields.len() != 4 || fields[0].parse::<u32>().is_err() { continue; }
        let Some(pgid) = fields[1].parse::<u32>().ok().filter(|g| pgids.contains(g)) else { continue };
        let Some(rss) = fields[2].parse::<u64>().ok().and_then(|v| v.checked_mul(1024)) else { continue };
        let time = fields[3];
        let (days, time) = match time.split_once('-') {
            Some((days, time)) => match days.parse::<u64>() { Ok(days) => (days, time), Err(_) => continue },
            None => (0, time),
        };
        let parts: Vec<_> = time.split(':').collect();
        let (hours, minutes, seconds) = match parts.as_slice() {
            [minutes, seconds] => (Some(0), minutes.parse::<u64>().ok(), *seconds),
            [hours, minutes, seconds] => (hours.parse::<u64>().ok(), minutes.parse::<u64>().ok(), *seconds),
            _ => continue,
        };
        let (Some(hours), Some(minutes), Ok(seconds)) = (hours, minutes, seconds.parse::<f64>()) else { continue };
        if !seconds.is_finite() || !(0.0..60.0).contains(&seconds) { continue; }
        let Some(ms) = days.checked_mul(24).and_then(|v| v.checked_add(hours)).and_then(|v| v.checked_mul(60)).and_then(|v| v.checked_add(minutes)).and_then(|v| v.checked_mul(60_000)).and_then(|v| v.checked_add((seconds * 1000.0).round() as u64)) else { continue };
        let g = out.entry(pgid).or_default();
        g.processes += 1;
        g.memory_bytes = g.memory_bytes.saturating_add(rss);
        g.cpu_ms = g.cpu_ms.saturating_add(ms);
    }
    out
}

#[cfg(test)]
fn parse_group_stats(output: &str, pgid: u32) -> Option<Value> {
    parse_groups(output, &[pgid]).get(&pgid).map(GroupStats::json)
}

// ---------------------------------------------------------------- loopback proxy

/// `ANY /api/v1/service/{appId}/{id}[/{*path}]`, merged into the host router (before CORS).
pub fn router(state: S, services: Arc<Services>) -> Router {
    Router::new()
        .route("/api/v1/service/{app}/{id}", any(proxy_root))
        .route("/api/v1/service/{app}/{id}/{*path}", any(proxy_path))
        .layer(Extension(services))
        .with_state(state)
}

async fn proxy_root(
    State(s): State<S>,
    Extension(svcs): Extension<Arc<Services>>,
    AxPath((app, id)): AxPath<(String, String)>,
    req: Request,
) -> Response {
    proxy(s, svcs, app, id, String::new(), req).await.unwrap_or_else(|e| e.into_response())
}

async fn proxy_path(
    State(s): State<S>,
    Extension(svcs): Extension<Arc<Services>>,
    AxPath((app, id, path)): AxPath<(String, String, String)>,
    req: Request,
) -> Response {
    proxy(s, svcs, app, id, path, req).await.unwrap_or_else(|e| e.into_response())
}

fn strip_token(query: Option<&str>) -> String {
    let q: Vec<&str> = query.unwrap_or("").split('&').filter(|p| !p.is_empty() && !p.starts_with("token=")).collect();
    if q.is_empty() {
        String::new()
    } else {
        format!("?{}", q.join("&"))
    }
}

async fn proxy(s: S, svcs: Arc<Services>, app: String, id: String, path: String, req: Request) -> Result<Response, ApiError> {
    let (mut parts, body) = req.into_parts();
    let caller = Caller::from_request_parts(&mut parts, &s).await?;
    if caller.kind != mini_store::TokenKind::App || caller.app_id.as_deref() != Some(app.as_str()) {
        return Err(forbidden("Only the app that started this service can reach it."));
    }
    let local = svcs.get(&app, &id).filter(|v| v.running());
    // The app's server on the team's Portal: the view's own workspace says whose, and must be the one the path was made for.
    let team = match (id.strip_suffix(crate::team_server::MARK), caller.view_authority.as_ref()) {
        (Some(slot), Some(view)) => slot.split_once('~').filter(|(name, _)| crate::service_data::slot(&svcs, &app, name, &view.context, true).key == slot).map(|_| view.context.clone()),
        _ => None,
    };
    if let Some(ctx) = team {
        // As it was sent, still encoded: /api/v1/service/{app}/{id}/<this>
        let sent = parts.uri.path().splitn(7, '/').nth(6).unwrap_or_default().to_string();
        let (method, target) = (proxy_method(&parts)?, proxy_target(&sent, parts.uri.query())?);
        let kind = parts.headers.get(axum::http::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string();
        let body = axum::body::to_bytes(body, MAX_PROXY_BODY).await.map_err(|_| err(ErrorCode::InvalidInput, "Request body too large."))?;
        let (status, ctype, bytes) = crate::team_server::ask(&s, &app, &ctx, &method, &target, Some((body.to_vec(), kind))).await?;
        return Ok(proxied(status, ctype, bytes.into()));
    }
    let svc = local.ok_or_else(|| ApiError::from(not_running()))?;
    // A view belongs to one workspace: it does not reach the server that holds another one's data.
    if let Some(view) = caller.view_authority.as_ref().filter(|_| svc.key != svc.id) {
        if crate::service_data::slot(&svcs, &app, &svc.id, &view.context, true).key != svc.key {
            return Err(err(ErrorCode::NotFound, "That service is not running."));
        }
    }
    if svc.stdio.is_some() {
        if !path.is_empty() {
            return Err(err(ErrorCode::InvalidInput, "A stdio service is reached at its own address, with no path."));
        }
        // Refused before the upgrade while another socket holds the pipes.
        let session = StdioSession::open(&svc)?;
        let ws = WebSocketUpgrade::from_request_parts(&mut parts, &s)
            .await
            .map_err(|_| err(ErrorCode::InvalidInput, "A stdio service is reached over a WebSocket."))?;
        return Ok(ws.max_message_size(MAX_FRAME).on_upgrade(move |sock| async move {
            tokio::select! {
                biased;
                _ = crate::auth::wait_until_invalid(&s, &caller.token_hash) => {},
                _ = bridge_stdio(sock, session) => {},
            }
        }));
    }
    let port = svc.port.ok_or_else(|| err(ErrorCode::NotFound, "That service has no port."))?;
    let target = proxy_target(&path, parts.uri.query())?;
    let is_ws = parts
        .headers
        .get(axum::http::header::UPGRADE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
    if is_ws {
        let ws = WebSocketUpgrade::from_request_parts(&mut parts, &s)
            .await
            .map_err(|e| err(ErrorCode::InvalidInput, format!("Bad WebSocket upgrade: {e}")))?;
        let done = svc.done.clone();
        return Ok(ws.max_message_size(64 << 20).on_upgrade(move |sock| async move {
            tokio::select! {
                biased;
                _ = crate::auth::wait_until_invalid(&s, &caller.token_hash) => {},
                _ = bridge_ws(sock, port, target, done) => {},
            }
        }));
    }
    let method = proxy_method(&parts)?;
    has_room(&svc, &method).map_err(ApiError::from)?;
    let content_type = parts.headers.get(axum::http::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).map(String::from);
    let body = axum::body::to_bytes(body, MAX_PROXY_BODY).await.map_err(|_| err(ErrorCode::InvalidInput, "Request body too large."))?;
    let (status, ctype, bytes) = tokio::time::timeout(PROXY_TIMEOUT, http_forward(port, &method, &target, content_type.as_deref(), &body))
        .await
        .map_err(|_| err(ErrorCode::Timeout, "The service did not answer in time."))?
        .map_err(|e| ApiError::from(no_answer(e)))?;
    Ok(proxied(status, ctype, bytes))
}

fn proxy_target(path: &str, query: Option<&str>) -> Result<String, ApiError> {
    if path.contains("..") || path.contains('\\') || path.bytes().any(|b| b < 0x20) {
        return Err(err(ErrorCode::InvalidInput, "Bad path."));
    }
    Ok(format!("/{path}{}", strip_token(query)))
}

fn proxy_method(parts: &axum::http::request::Parts) -> Result<String, ApiError> {
    let method = parts.method.as_str();
    if !matches!(method, "GET" | "HEAD" | "PUT" | "POST" | "DELETE") {
        return Err(err(ErrorCode::InvalidInput, "Only GET, HEAD, PUT, POST and DELETE are proxied."));
    }
    Ok(method.to_string())
}

fn proxied(status: u16, ctype: Option<String>, bytes: Bytes) -> Response {
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
    let h = resp.headers_mut();
    if let Some(ct) = ctype.and_then(|c| HeaderValue::from_str(&c).ok()) {
        h.insert(axum::http::header::CONTENT_TYPE, ct);
    }
    h.insert(axum::http::header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert(axum::http::header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("sandbox"));
    resp
}

/// What the person reads when [`http_forward`] fails: an answer that is too large, or that ended half way, is not "no answer".
fn no_answer(e: std::io::Error) -> MiniError {
    let say = match e.kind() {
        std::io::ErrorKind::FileTooLarge => "The service's answer is larger than 32 MB. Ask for less at a time.".to_string(),
        std::io::ErrorKind::UnexpectedEof => "The service stopped in the middle of its answer.".to_string(),
        _ => format!("The service did not answer: {e}"),
    };
    MiniError::new(ErrorCode::UpstreamError, say)
}

/// Minimal HTTP/1.1 client for loopback helpers (no proxy env, no TLS). Returns status, content type, body.
pub async fn http_forward(port: u16, method: &str, target: &str, content_type: Option<&str>, body: &[u8]) -> std::io::Result<(u16, Option<String>, Bytes)> {
    let mut sock = tokio::net::TcpStream::connect(("127.0.0.1", port)).await?;
    let mut head = format!("{method} {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\nAccept: */*\r\n");
    if let Some(ct) = content_type {
        if !ct.contains(['\r', '\n']) {
            head.push_str(&format!("Content-Type: {ct}\r\n"));
        }
    }
    if !body.is_empty() || matches!(method, "PUT" | "POST") {
        head.push_str(&format!("Content-Length: {}\r\n", body.len()));
    }
    head.push_str("\r\n");
    sock.write_all(head.as_bytes()).await?;
    sock.write_all(body).await?;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    let bad = |m: &str| std::io::Error::new(std::io::ErrorKind::InvalidData, m.to_string());
    let header_end;
    loop {
        let n = sock.read(&mut chunk).await?;
        if n == 0 {
            return Err(bad("connection closed before the headers"));
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = i;
            break;
        }
        if buf.len() > 64 * 1024 {
            return Err(bad("headers too large"));
        }
    }
    let head = String::from_utf8_lossy(&buf[..header_end]).into_owned();
    let mut lines = head.split("\r\n");
    let status: u16 = lines.next().and_then(|l| l.split_whitespace().nth(1)).and_then(|c| c.parse().ok()).ok_or_else(|| bad("bad status line"))?;
    let (mut ctype, mut length, mut chunked) = (None, None, false);
    for l in lines {
        if let Some((k, v)) = l.split_once(':') {
            let (k, v) = (k.trim().to_ascii_lowercase(), v.trim());
            match k.as_str() {
                "content-type" => ctype = Some(v.to_string()),
                "content-length" => length = v.parse::<usize>().ok(),
                "transfer-encoding" => chunked = v.to_ascii_lowercase().contains("chunked"),
                _ => {}
            }
        }
    }
    let mut rest = buf.split_off(header_end + 4);
    let no_body = method == "HEAD" || status == 204 || status == 304 || (100..200).contains(&status);
    if !no_body {
        loop {
            if let (Some(l), false) = (length, chunked) {
                if rest.len() >= l {
                    rest.truncate(l);
                    break;
                }
            }
            if rest.len().max(length.unwrap_or(0)) > MAX_PROXY_RESPONSE {
                return Err(std::io::ErrorKind::FileTooLarge.into());
            }
            let n = sock.read(&mut chunk).await?;
            if n == 0 {
                // It said how long the answer is and closed before that (a crash): half of it must not pass for the whole.
                if length.is_some() && !chunked {
                    return Err(std::io::ErrorKind::UnexpectedEof.into());
                }
                break;
            }
            rest.extend_from_slice(&chunk[..n]);
        }
    } else {
        rest.clear();
    }
    if chunked {
        rest = dechunk(&rest).ok_or(std::io::ErrorKind::UnexpectedEof)?;
    }
    Ok((status, ctype, Bytes::from(rest)))
}

fn dechunk(mut b: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let i = b.windows(2).position(|w| w == b"\r\n")?;
        let size_s = std::str::from_utf8(&b[..i]).ok()?.split(';').next()?.trim().to_string();
        let size = usize::from_str_radix(&size_s, 16).ok()?;
        b = &b[i + 2..];
        if size == 0 {
            return Some(out);
        }
        // The size is what the app's server wrote: it can be any number.
        if size.checked_add(2).is_none_or(|whole| b.len() < whole) {
            return None;
        }
        out.extend_from_slice(&b[..size]);
        b = &b[size + 2..];
    }
}

async fn bridge_ws(client: WebSocket, port: u16, target: String, mut done: watch::Receiver<bool>) {
    let _open = crate::metrics::ws_guard(crate::metrics::WsKind::Service);
    let upstream = match tokio::net::TcpStream::connect(("127.0.0.1", port)).await {
        Ok(tcp) => {
            let _ = tcp.set_nodelay(true);
            let cfg = tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default().max_message_size(Some(64 << 20)).max_frame_size(Some(64 << 20));
            tokio_tungstenite::client_async_with_config(format!("ws://127.0.0.1:{port}{target}"), tcp, Some(cfg)).await.map(|(s, _)| s)
        }
        Err(e) => Err(tokio_tungstenite::tungstenite::Error::Io(e)),
    };
    let mut client = client;
    let upstream = match upstream {
        Ok(u) => u,
        Err(e) => {
            tracing::debug!(error = %e, "service websocket connect failed");
            let _ = client.send(AxMsg::Close(None)).await;
            return;
        }
    };
    use tokio_tungstenite::tungstenite::Message as TMsg;
    let (mut up_tx, mut up_rx) = upstream.split();
    let (mut cl_tx, mut cl_rx) = client.split();
    loop {
        tokio::select! {
            m = cl_rx.next() => match m {
                Some(Ok(AxMsg::Text(t))) => if up_tx.send(TMsg::Text(t.as_str().into())).await.is_err() { break },
                Some(Ok(AxMsg::Binary(b))) => if up_tx.send(TMsg::Binary(b)).await.is_err() { break },
                Some(Ok(AxMsg::Ping(p))) => { let _ = cl_tx.send(AxMsg::Pong(p)).await; }
                Some(Ok(AxMsg::Pong(_))) => {}
                Some(Ok(AxMsg::Close(_))) | None | Some(Err(_)) => break,
            },
            m = up_rx.next() => match m {
                Some(Ok(TMsg::Text(t))) => if cl_tx.send(AxMsg::Text(t.as_str().into())).await.is_err() { break },
                Some(Ok(TMsg::Binary(b))) => if cl_tx.send(AxMsg::Binary(b)).await.is_err() { break },
                Some(Ok(TMsg::Ping(p))) => { let _ = up_tx.send(TMsg::Pong(p)).await; }
                Some(Ok(TMsg::Pong(_))) | Some(Ok(TMsg::Frame(_))) => {}
                Some(Ok(TMsg::Close(_))) | None | Some(Err(_)) => break,
            },
            _ = done.changed() => break,
        }
    }
    let _ = cl_tx.send(AxMsg::Close(None)).await;
    let _ = up_tx.close().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frames(buf: &mut Vec<u8>) -> Vec<Result<String, String>> {
        let mut out = Vec::new();
        loop {
            match take_frame(buf) {
                Frame::Body(b) => out.push(Ok(String::from_utf8(b).unwrap())),
                Frame::Junk(b) => out.push(Err(String::from_utf8_lossy(&b).into_owned())),
                Frame::Need => return out,
            }
        }
    }

    #[test]
    fn stdio_frames_split_join_and_resync() {
        // Two frames in one read, header case and extra headers ignored.
        let mut b = b"Content-Length: 2\r\n\r\n{}content-length: 3\r\nContent-Type: x\r\n\r\n[1]".to_vec();
        assert_eq!(frames(&mut b), vec![Ok("{}".into()), Ok("[1]".into())]);
        assert!(b.is_empty());
        // A frame split across reads waits for the rest.
        let mut b = b"Content-Length: 5\r\n\r\nab".to_vec();
        assert!(frames(&mut b).is_empty());
        b.extend_from_slice(b"cdeX");
        assert_eq!(frames(&mut b), vec![Ok("abcde".into())]);
        assert_eq!(b, b"X");
        // A banner without a length is logged and skipped; an oversized frame's header too.
        let mut b = format!("starting up\r\n\r\nContent-Length: {}\r\n\r\n", MAX_FRAME + 1).into_bytes();
        assert_eq!(frames(&mut b).len(), 2);
        // Header noise past the cap is dropped rather than buffered forever.
        let mut b = vec![b'x'; MAX_FRAME_HEADER + 1];
        assert!(matches!(take_frame(&mut b), Frame::Junk(_)));
        assert!(b.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_rustup_stand_in_is_told_from_the_tool_without_running_it() {
        let dir = tempfile::tempdir().unwrap();
        let (bin, home, work) = (dir.path().join("bin"), dir.path().join("rustup"), dir.path().join("work/crate"));
        for d in [&bin, &work, &home.join("toolchains/stable-x/bin"), &home.join("toolchains/1.80.0-x/bin")] {
            std::fs::create_dir_all(d).unwrap();
        }
        let write = |p: PathBuf, text: &str| std::fs::write(p, text).unwrap();
        write(bin.join("rustup"), "the installer");
        write(bin.join("own-tool"), "a program of its own");
        std::os::unix::fs::symlink("rustup", bin.join("rust-analyzer")).unwrap();
        write(home.join("settings.toml"), "version = \"12\"\ndefault_toolchain = \"stable-x\"\n\n[overrides]\n");
        write(home.join("toolchains/1.80.0-x/bin/rust-analyzer"), "x");
        let lacks = |name: &str| rustup_lacks(&bin.join(name), &home, Some(&work));
        assert!(lacks("rust-analyzer"), "the default toolchain has none");
        assert!(!lacks("own-tool") && !lacks("rustup"));
        // A folder further out names the toolchain that has it.
        write(dir.path().join("work/rust-toolchain.toml"), "[toolchain]\nchannel = \"1.80.0\" # pinned\n");
        assert!(!lacks("rust-analyzer"));
        // One that is not installed: rustup would download it.
        write(work.join("rust-toolchain"), "1.81.0\n");
        assert!(lacks("rust-analyzer"));
        write(work.join("rust-toolchain"), "[toolchain]\npath = \"/own/build\"\n");
        assert!(!lacks("rust-analyzer"), "not known, so nothing is claimed");
        write(home.join("settings.toml"), &format!("default_toolchain = \"1.80.0-x\"\n[overrides]\n\"{}\" = \"stable-x\"\n", work.display()));
        assert!(lacks("rust-analyzer"));
    }

    #[test]
    fn parses_macos_group_stats() {
        let ps = " 12 42 100 1:02.50\n13 42 200 1:02:03.25\n14 7 999 0:01.00\n15 42 bad 0:01.00\n";
        assert_eq!(parse_group_stats(ps, 42), Some(json!({"processes": 2, "memoryBytes": 307200, "cpuMs": 3785750})));
        assert_eq!(parse_group_stats(ps, 99), None);
        assert_eq!(parse_group_stats("1 42 1 64:47.96", 42).unwrap()["cpuMs"], 3887960);
        assert_eq!(parse_group_stats("1 42 1 1-02:03:04.00", 42).unwrap()["cpuMs"], 93784000);
    }

    /// Before: the runtime dropping the supervisor killed only the leader (`kill_on_drop`); its children lived on.
    #[cfg(unix)]
    #[test]
    fn a_supervisor_dropped_with_its_runtime_kills_the_helpers_whole_group() {
        let dir = tempfile::tempdir().unwrap();
        let svcs = Services::new(dir.path());
        let pid_file = dir.path().join("grandchild.pid");
        let script = format!("sleep 30 & echo $! > '{}'; wait", pid_file.display());
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let started = runtime.block_on(start(&svcs, "dev.test", &Default::default(), &json!({"commands": ["sh"]}), &json!({"id": "g", "command": "sh", "args": ["-c", script]}), || unreachable!()));
        assert!(started.is_ok(), "{started:?}");
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let grandchild = loop {
            if let Some(pid) = std::fs::read_to_string(&pid_file).ok().and_then(|s| s.trim().parse::<i32>().ok()) {
                break pid;
            }
            assert!(std::time::Instant::now() < deadline, "the helper never started its child");
            std::thread::sleep(Duration::from_millis(10));
        };
        assert_eq!(unsafe { libc::kill(grandchild, 0) }, 0);
        drop(runtime);
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while unsafe { libc::kill(grandchild, 0) } == 0 {
            assert!(std::time::Instant::now() < deadline, "the helper's child outlived its supervisor");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn group_stats_finds_own_process_group() {
        let pgid = unsafe { libc::getpgrp() } as u32;
        let stats = group_stats(pgid).expect("own process group is visible");
        assert!(stats["processes"].as_u64().unwrap() > 0);
        assert!(stats["memoryBytes"].as_u64().unwrap() > 0);
    }

    #[test]
    fn one_ps_pass_reads_every_wanted_group() {
        let ps = " 12 42 100 1:02.50\n13 42 200 1:02:03.25\n14 7 999 0:01.00\n15 8 1 0:00.01\n16 42 bad 0:01.00\n";
        let g = parse_groups(ps, &[42, 7, 99]);
        assert_eq!(g.len(), 2, "unwanted (8) and absent (99) groups are left out: {g:?}");
        assert_eq!(g[&42], GroupStats { processes: 2, memory_bytes: 307200, cpu_ms: 3785750 });
        assert_eq!(g[&7], GroupStats { processes: 1, memory_bytes: 999 * 1024, cpu_ms: 1000 });
        assert!(parse_groups(ps, &[]).is_empty());
    }

    /// Before: every `status` ran `ps` (or scanned `/proc`) once per helper, on a runtime worker. Now one sample covers all
    /// running helpers and answers for `STATS_TTL`; a helper it did not cover, or an old sample, takes a new one.
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[test]
    fn status_reuses_one_sample_for_all_helpers_for_two_seconds() {
        use std::sync::atomic::Ordering;
        let dir = tempfile::tempdir().unwrap();
        let svcs = Services::new(dir.path());
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let allow = json!({ "commands": ["sh"] });
        runtime.block_on(async {
            for id in ["a", "b"] {
                let r = start(&svcs, "dev.test", &Default::default(), &allow, &json!({ "id": id, "command": "sh", "args": ["-c", "sleep 30"] }), || unreachable!()).await;
                assert!(r.as_ref().is_ok_and(|v| v["service"]["stats"]["processes"].as_u64() >= Some(1)), "{r:?}");
            }
            assert_eq!(svcs.samples.load(Ordering::Relaxed), 2, "each new helper is sampled once at start");
            let list = svcs.of_app("dev.test");
            for _ in 0..5 {
                let stats = svcs.stats_for(&list).await;
                for s in &list {
                    assert!(s.view(&stats)["stats"]["processes"].as_u64() >= Some(1), "{stats:?}");
                }
                svcs.stats_for(&list[..1]).await;
            }
            assert_eq!(svcs.samples.load(Ordering::Relaxed), 2, "status calls within the window reuse the sample");
            if let Some(c) = svcs.stats.lock().await.as_mut() {
                c.at = c.at.checked_sub(STATS_TTL).unwrap();
            }
            let stats = svcs.stats_for(&list).await;
            assert_eq!(svcs.samples.load(Ordering::Relaxed), 3, "an old sample is taken again");
            assert_eq!(stats.len(), 2);
            assert!(svcs.stats_for(&[]).await.is_empty());
            assert_eq!(svcs.samples.load(Ordering::Relaxed), 3, "nothing running: no sample");
        });
        drop(runtime);
    }

    /// Before: a `Lagged` bus was skipped, so a disable that never reached the watcher left the helper running.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_lagged_bus_stops_the_helpers_of_an_app_that_is_no_longer_enabled() {
        use mini_contract::{Grant, Scope};
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = host.state.clone();
        let scope = Scope { kind: ScopeKind::User, id: None };
        let bytes = crate::apps::local_package_bytes("dev.mini.notes").unwrap();
        let crate::apps::InstallOutcome::Installed(app) = crate::apps::begin_install(&state, bytes, scope.clone(), "local", false, true).unwrap() else {
            panic!("the bundled app installs without a review");
        };
        state
            .store
            .grant_insert(&Grant {
                id: "gr_service".into(),
                app_id: app.id.clone(),
                capability: CAPABILITY.into(),
                constraints: json!({}),
                scope: scope.clone(),
                decision: RuleDecision::Allow,
                granted_by: "user".into(),
                created_at: now_ms(),
                expires_at: None,
            })
            .unwrap();
        let args = json!({"id": "g", "command": "sh", "args": ["-c", "sleep 30"]});
        start(&host.services, &app.id, &Default::default(), &json!({"commands": ["sh"]}), &args, || unreachable!()).await.unwrap();

        host.services.reconcile(&state).await;
        assert_eq!(host.services.running_count(), 1, "an enabled, allowed app keeps its helper");

        // One in the workspace folder also needs `host.fs`, which a missed revoke has taken back.
        for g in state.store.grants_for(&app.id, "host.fs").unwrap() {
            state.store.grant_delete(&g.id).unwrap();
        }
        let args = json!({"id": "w", "command": "sh", "args": ["-c", "sleep 30"], "workspace": true});
        start(&host.services, &app.id, &Default::default(), &json!({"commands": ["sh"]}), &args, || Ok(dir.path().to_path_buf())).await.unwrap();
        host.services.reconcile(&state).await;
        assert_eq!(host.services.running_pids().iter().map(|p| p.1.as_str()).collect::<Vec<_>>(), ["g"]);

        // Disable straight in the store, then overflow the bus before the watcher reads a single event.
        state.store.app_set_enabled(&app.id, &scope, false).unwrap();
        let (stop_tx, stop_rx) = watch::channel(false);
        host.services.watch(state.clone(), stop_rx);
        for i in 0..2000 {
            state.emit(Event::new("test.noise", json!({ "i": i })));
        }
        let deadline = std::time::Instant::now() + Duration::from_secs(15);
        while host.services.running_count() > 0 {
            assert!(std::time::Instant::now() < deadline, "the helper of a disabled app outlived a missed event");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let _ = stop_tx.send(true);
    }

    #[tokio::test]
    async fn a_confined_helper_has_no_workspace_folder() {
        let dir = tempfile::tempdir().unwrap();
        let svcs = Services::new(dir.path());
        let args = json!({ "id": "w", "command": "sh", "workspace": true });
        let held = json!({ "commands": ["sh"], "confined": true });
        let e = start(&svcs, "dev.test", &Default::default(), &held, &args, || unreachable!()).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput);
        assert_eq!(svcs.running_count(), 0);
    }

    #[test]
    fn strips_only_the_token() {
        assert_eq!(strip_token(Some("token=abc&x=1")), "?x=1");
        assert_eq!(strip_token(Some("token=abc")), "");
        assert_eq!(strip_token(None), "");
        assert_eq!(strip_token(Some("a=1&b=2")), "?a=1&b=2");
    }

    /// See `PR_SET_PDEATHSIG` above: a worker thread that ends kills what it started.
    #[test]
    fn no_worker_thread_is_given_away() {
        fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    sources(&p, out);
                } else if p.extension().is_some_and(|x| x == "rs") {
                    out.push(p);
                }
            }
        }
        let crates = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let mut files = Vec::new();
        for krate in ["mini-host", "mini-caps", "mini-runtime", "mini-desktop", "mini"] {
            sources(&crates.join(krate).join("src"), &mut files);
        }
        let call = concat!("block_in_", "place(");
        let users: Vec<_> = files.into_iter().filter(|f| std::fs::read_to_string(f).unwrap().contains(call)).collect();
        assert!(users.is_empty(), "{users:?}");
    }

    #[test]
    fn dechunks() {
        assert_eq!(dechunk(b"3\r\nabc\r\n2;x=y\r\nde\r\n0\r\n\r\n").unwrap(), b"abcde");
        assert!(dechunk(b"5\r\nab").is_none());
        assert!(dechunk(b"ffffffffffffffff\r\nabc").is_none());
    }

    #[test]
    fn expands_placeholders() {
        let d = Path::new("/p/services/app");
        assert_eq!(expand("--port=${port}", d, Some(9)), "--port=9");
        assert_eq!(expand("--user-data-dir=${dataDir}/x", d, None), "--user-data-dir=/p/services/app/x");
    }

    #[cfg(unix)] // looks up `sh` and /bin/sh
    #[test]
    fn resolves_commands() {
        let d = Path::new("/nonexistent");
        assert!(resolve_command("sh", d).is_some(), "sh is on PATH");
        assert!(resolve_command("/bin/sh", d).is_some());
        assert!(resolve_command("../sh", d).is_none());
        assert!(resolve_command("no-such-command-xyz", d).is_none());
        assert!(resolve_command("${dataDir}/chrome", d).is_none());
    }

    #[test]
    fn ids_are_checked() {
        assert!(service_id(&json!({ "id": "cdp-1" })).is_ok());
        assert!(service_id(&json!({ "id": "../x" })).is_err());
        assert!(service_id(&json!({ "id": "" })).is_err());
        assert!(service_id(&json!({})).is_err());
    }
}
