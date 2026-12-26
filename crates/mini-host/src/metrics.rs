//! `host.metrics`: how much of this computer Mini itself uses (CONTRACT § 3.13).
//!
//! Read-only, and only about Mini: the host process, the web-content processes of its windows, engine packs, `host.service`
//! helpers and terminal shells, plus the size of Mini's own folders. Nothing here ever reports another program: every process
//! that is reported is a descendant of the host (or, for macOS WebKit helpers, one the system says Mini is responsible for),
//! and the test `no_foreign_processes_are_reported` pins that.
//!
//! Cost. Nothing runs in the background. A call samples on demand: a full process-table scan at most every 5 s (to find
//! children), and between scans a refresh of only the pids already found (a few dozen `/proc` reads), never more often than
//! once a second whatever the callers do. CPU is the change in each process's accumulated CPU time over the wall time between
//! two samples (100 % = one core), so it needs no global clock and is the same on every OS. Disk sizes come from a walk of
//! the profile that runs at most every 3 to 30 s on request (by what a walk takes) and otherwise is at most two minutes old; calls never wait for it.
//! The three layers (sampling, classification, disk) are separate and pure where they can be, so they are tested without
//! processes (`ProcTable` fakes the process table).
//!
//! Layout: `Proc`/`Hints`/`classify` (who owns which process), `Sampler` (CPU deltas, history), `scan`/`categorize` (disk),
//! `Limiter`, the capability at the bottom. Registration in the host is three lines in `lib.rs` (see there).

use crate::service::Services;
use crate::engines::Engines;
use crate::state::{HostState, S};
use mini_contract::{now_ms, Actor, BoxFuture, CapCall, CapOutput, Capability, ErrorCode, MiniError, MiniResult, RequestStatus, SideEffect};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};

pub const CAPABILITY: &str = "host.metrics";
pub const OPS: &[&str] = &["snapshot", "history", "disk", "reveal", "clearCache"];

/// Samples closer together than this are served from the last one.
pub const MIN_SAMPLE: Duration = Duration::from_millis(1000);
/// What callers are told to poll at.
pub const POLL_HINT_MS: u64 = 2000;
/// The process table is scanned in full at this interval (children appear and go); in between only known pids are read.
const TOPOLOGY_EVERY: Duration = Duration::from_secs(5);
/// Points kept for charts: five minutes at the poll hint.
pub const HISTORY_CAP: usize = 150;
/// A disk walk older than this is started again by the next call; a requested refresh is honoured at most this often, sooner
/// where a walk is quick (`refresh_gap`).
const DISK_TTL: Duration = Duration::from_secs(120);
const DISK_MIN_REFRESH: Duration = Duration::from_secs(30);
/// Never more often than this, however quick a walk is.
const DISK_LEAST_REFRESH: Duration = Duration::from_secs(3);
const DISK_BUDGET: Duration = Duration::from_secs(8);
const DISK_MAX_ENTRIES: usize = 400_000;
/// Calls per app inside the window; above it a call is `conflict` with `detail.reason: "rate_limited"`.
pub const CALLS_PER_WINDOW: usize = 40;
pub const CALL_WINDOW: Duration = Duration::from_secs(10);

// ---------------------------------------------------------------- counters (health)

static INFLIGHT: AtomicUsize = AtomicUsize::new(0);
static WS_OPEN: [AtomicUsize; 3] = [AtomicUsize::new(0), AtomicUsize::new(0), AtomicUsize::new(0)];

#[derive(Clone, Copy, Debug)]
pub enum WsKind {
    Events = 0,
    Pty = 1,
    Service = 2,
}

/// Counts an open WebSocket until dropped. Held by the three socket handlers (`ws.rs`, `service.rs`).
pub struct WsGuard(usize);

impl Drop for WsGuard {
    fn drop(&mut self) {
        WS_OPEN[self.0].fetch_sub(1, Ordering::Relaxed);
    }
}

pub fn ws_guard(kind: WsKind) -> WsGuard {
    WS_OPEN[kind as usize].fetch_add(1, Ordering::Relaxed);
    WsGuard(kind as usize)
}

/// Middleware that counts requests being handled (response head not yet produced).
pub async fn track_http(req: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            INFLIGHT.fetch_sub(1, Ordering::Relaxed);
        }
    }
    INFLIGHT.fetch_add(1, Ordering::Relaxed);
    let _g = Guard;
    next.run(req).await
}

// ---------------------------------------------------------------- process ownership (pure)

#[derive(Clone, Debug, PartialEq)]
pub struct Proc {
    pub pid: u32,
    pub ppid: Option<u32>,
    /// Executable name only: no arguments, no path.
    pub name: String,
    /// Accumulated CPU time in milliseconds.
    pub cpu_ms: u64,
    /// Resident memory in bytes.
    pub rss: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Kind {
    Host,
    Webview,
    Engine,
    Service,
    Terminal,
    Other,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Host => "host",
            Kind::Webview => "webview",
            Kind::Engine => "engine",
            Kind::Service => "service",
            Kind::Terminal => "terminal",
            Kind::Other => "other",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct GroupKey {
    pub kind: Kind,
    /// Stable across samples: `host`, `webview`, `webview:<app>`, `engine:<pack>`, `service:<app>/<id>`, `terminal`, `other`.
    pub id: String,
    pub label: String,
    pub app_id: Option<String>,
}

impl GroupKey {
    fn new(kind: Kind, id: impl Into<String>, label: impl Into<String>, app_id: Option<String>) -> Self {
        Self { kind, id: id.into(), label: label.into(), app_id }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Member {
    pub key: GroupKey,
    /// The process the group was found by (the shell, the helper, the engine's browser process).
    pub root: bool,
}

/// What the host itself knows about processes it started. Pids here are *hints*: a pid only counts when the process table
/// shows it below the host, so a recycled pid can never pull in a stranger.
#[derive(Clone, Debug, Default)]
pub struct Hints {
    pub self_pid: u32,
    /// (app id, service id, pid)
    pub services: Vec<(String, String, u32)>,
    /// (pack id, browser pid)
    pub engines: Vec<(String, u32)>,
    /// (owner app id, shell pid)
    pub terminals: Vec<(Option<String>, u32)>,
    /// Web-content processes the window layer attributes to an app (see [`set_webview_processes`]).
    pub webviews: Vec<(Option<String>, u32)>,
}

impl Hints {
    fn pids(&self) -> Vec<u32> {
        let mut v: Vec<u32> = self.services.iter().map(|s| s.2).chain(self.engines.iter().map(|e| e.1)).chain(self.terminals.iter().map(|t| t.1)).chain(self.webviews.iter().map(|w| w.1)).collect();
        v.sort_unstable();
        v.dedup();
        v
    }
}

pub use crate::os::Os;

/// A web-content process of any engine: WebKitGTK (WebKitWebProcess, WebKitNetworkProcess, WebKitGPUProcess), WKWebView
/// (com.apple.WebKit.WebContent / .Networking / .GPU) and WebView2 (msedgewebview2.exe).
pub fn is_web_process(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.contains("webkit") || n.contains("webview2") || n.contains("webcontent") || n.contains("web content")
}

fn web_role(name: &str) -> &'static str {
    let n = name.to_ascii_lowercase();
    if n.contains("network") {
        "network"
    } else if n.contains("gpu") || n.contains("graphics") {
        "graphics"
    } else {
        "page"
    }
}

fn subtree(root: u32, kids: &HashMap<u32, Vec<u32>>) -> Vec<u32> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut stack = vec![root];
    while let Some(p) = stack.pop() {
        if !seen.insert(p) {
            continue;
        }
        out.push(p);
        if let Some(k) = kids.get(&p) {
            stack.extend(k.iter().copied());
        }
    }
    out
}

/// Decides which processes in `table` are Mini's and which group each belongs to. Everything not returned is not Mini's.
///
/// Rules, in order: the host process; then below the host, terminal shells, `host.service` helpers and engine browsers
/// claim their whole subtrees (the hints name the roots; the table decides whether they really are below the host); what is
/// left below the host is a web process by name, or "other". On macOS, WebKit's helpers are not children of the app, so a
/// `com.apple.WebKit.*` process counts only when the system's own responsibility record names the host
/// (`resp(pid) == host`); without that answer it is left out rather than guessed. Processes the window layer attributes to an
/// app (`hints.webviews`) are trusted when their name is a web process's.
pub fn classify(table: &[Proc], hints: &Hints, os: Os, resp: &mut dyn FnMut(u32) -> Option<u32>) -> HashMap<u32, Member> {
    let me = hints.self_pid;
    let idx: HashMap<u32, &Proc> = table.iter().map(|p| (p.pid, p)).collect();
    let mut kids: HashMap<u32, Vec<u32>> = HashMap::new();
    for p in table {
        if let Some(pp) = p.ppid.filter(|pp| *pp != p.pid) {
            kids.entry(pp).or_default().push(p.pid);
        }
    }
    let mut out: HashMap<u32, Member> = HashMap::new();
    if !idx.contains_key(&me) {
        return out;
    }
    out.insert(me, Member { key: GroupKey::new(Kind::Host, "host", "Mini", None), root: true });
    let mine: HashSet<u32> = subtree(me, &kids).into_iter().collect();

    let claim = |out: &mut HashMap<u32, Member>, root: u32, key: GroupKey| {
        if root == me || !mine.contains(&root) || out.contains_key(&root) {
            return;
        }
        for pid in subtree(root, &kids) {
            if pid != me && !out.contains_key(&pid) {
                out.insert(pid, Member { key: key.clone(), root: pid == root });
            }
        }
    };
    for (owner, pid) in &hints.terminals {
        claim(&mut out, *pid, GroupKey::new(Kind::Terminal, "terminal", "Terminals", owner.clone()));
    }
    for (app, id, pid) in &hints.services {
        claim(&mut out, *pid, GroupKey::new(Kind::Service, format!("service:{app}/{id}"), id.clone(), Some(app.clone())));
    }
    for (pack, pid) in &hints.engines {
        claim(&mut out, *pid, GroupKey::new(Kind::Engine, format!("engine:{pack}"), "Browser engine", Some(pack.clone())));
    }
    // Window layer attribution: web processes that belong to an app's pages.
    for (app, pid) in &hints.webviews {
        let Some(p) = idx.get(pid) else { continue };
        if out.contains_key(pid) || !is_web_process(&p.name) {
            continue;
        }
        // The hook only names the app; whether the process is Mini's is still decided by the table (below the host, or the
        // system's own responsibility record on macOS).
        if !(mine.contains(pid) || (os == Os::Mac && resp(*pid) == Some(me))) {
            continue;
        }
        let key = match app {
            Some(a) => GroupKey::new(Kind::Webview, format!("webview:{a}"), "Pages", Some(a.clone())),
            None => GroupKey::new(Kind::Webview, "webview", "Web pages", None),
        };
        out.insert(*pid, Member { key, root: false });
    }
    // Everything else below the host.
    let mut rest: Vec<u32> = mine.iter().copied().filter(|p| !out.contains_key(p)).collect();
    rest.sort_unstable();
    for pid in rest {
        let name = idx[&pid].name.as_str();
        let key = if is_web_process(name) { GroupKey::new(Kind::Webview, "webview", "Web pages", None) } else { GroupKey::new(Kind::Other, "other", "Helper processes", None) };
        out.insert(pid, Member { key, root: false });
    }
    // macOS: WebKit's XPC helpers hang off launchd, not off the app.
    if os == Os::Mac {
        for p in table {
            if !out.contains_key(&p.pid) && p.name.starts_with("com.apple.WebKit.") && resp(p.pid) == Some(me) {
                out.insert(p.pid, Member { key: GroupKey::new(Kind::Webview, "webview", "Web pages", None), root: false });
            }
        }
    }
    out
}

// ---------------------------------------------------------------- sampler

pub trait ProcTable: Send {
    /// Every process the operating system lets us read.
    fn all(&mut self) -> Vec<Proc>;
    /// Only these pids (those that still exist).
    fn some(&mut self, pids: &[u32]) -> Vec<Proc>;
    /// The process the system holds responsible for `pid` (macOS only).
    fn responsible(&mut self, _pid: u32) -> Option<u32> {
        None
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ProcSample {
    pub pid: u32,
    pub name: String,
    pub cpu: f64,
    pub rss: u64,
    pub root: bool,
}

#[derive(Clone, Debug)]
pub struct GroupSample {
    pub key: GroupKey,
    pub cpu: f64,
    pub rss: u64,
    pub procs: Vec<ProcSample>,
}

#[derive(Clone, Debug)]
pub struct Sample {
    pub at_ms: i64,
    pub groups: Vec<GroupSample>,
    pub cpu: f64,
    pub rss: u64,
    pub processes: usize,
}

#[derive(Clone, Debug)]
struct HistPoint {
    t: i64,
    cpu: f64,
    rss: u64,
    groups: Vec<(String, f64, u64)>,
}

pub struct Sampler {
    table: Box<dyn ProcTable>,
    os: Os,
    members: HashMap<u32, Member>,
    hint_pids: Vec<u32>,
    last_full: Option<Instant>,
    prev: HashMap<u32, u64>,
    prev_at: Option<Instant>,
    last: Option<(Instant, Arc<Sample>)>,
    history: VecDeque<HistPoint>,
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

impl Sampler {
    pub fn new(table: Box<dyn ProcTable>, os: Os) -> Self {
        Self { table, os, members: HashMap::new(), hint_pids: Vec::new(), last_full: None, prev: HashMap::new(), prev_at: None, last: None, history: VecDeque::new() }
    }

    /// True once two samples exist, so CPU figures mean something.
    pub fn has_baseline(&self) -> bool {
        self.prev_at.is_some() && self.history.len() >= 2
    }

    /// A sample now, or the last one when it is younger than [`MIN_SAMPLE`] (`false` in the second field).
    pub fn sample(&mut self, now: Instant, wall_ms: i64, hints: &Hints) -> (Arc<Sample>, bool) {
        if let Some((at, s)) = &self.last {
            if now.saturating_duration_since(*at) < MIN_SAMPLE {
                return (s.clone(), false);
            }
        }
        let hint_pids = hints.pids();
        let full = self.members.is_empty() || self.last_full.is_none_or(|t| now.saturating_duration_since(t) >= TOPOLOGY_EVERY) || hint_pids != self.hint_pids;
        let procs: Vec<Proc> = if full {
            let all = self.table.all();
            let table = &mut self.table;
            let mut resp = |pid: u32| table.responsible(pid);
            self.members = classify(&all, hints, self.os, &mut resp);
            self.last_full = Some(now);
            self.hint_pids = hint_pids;
            all.into_iter().filter(|p| self.members.contains_key(&p.pid)).collect()
        } else {
            let pids: Vec<u32> = self.members.keys().copied().collect();
            self.table.some(&pids).into_iter().filter(|p| self.members.contains_key(&p.pid)).collect()
        };
        let dt_ms = self.prev_at.map(|t| now.saturating_duration_since(t).as_secs_f64() * 1000.0).filter(|d| *d > 0.0);
        let mut by_group: BTreeMap<GroupKey, GroupSample> = BTreeMap::new();
        let mut next_prev = HashMap::with_capacity(procs.len());
        for p in &procs {
            let Some(m) = self.members.get(&p.pid) else { continue };
            let cpu = match (dt_ms, self.prev.get(&p.pid)) {
                (Some(dt), Some(before)) => round1(p.cpu_ms.saturating_sub(*before) as f64 / dt * 100.0),
                _ => 0.0,
            };
            next_prev.insert(p.pid, p.cpu_ms);
            let g = by_group.entry(m.key.clone()).or_insert_with(|| GroupSample { key: m.key.clone(), cpu: 0.0, rss: 0, procs: Vec::new() });
            g.cpu += cpu;
            g.rss += p.rss;
            g.procs.push(ProcSample { pid: p.pid, name: p.name.clone(), cpu, rss: p.rss, root: m.root });
        }
        self.prev = next_prev;
        self.prev_at = Some(now);
        let mut groups: Vec<GroupSample> = by_group.into_values().collect();
        for g in &mut groups {
            g.cpu = round1(g.cpu);
            g.procs.sort_by_key(|p| (!p.root, p.pid));
        }
        let sample = Arc::new(Sample {
            at_ms: wall_ms,
            cpu: round1(groups.iter().map(|g| g.cpu).sum()),
            rss: groups.iter().map(|g| g.rss).sum(),
            processes: procs.len(),
            groups,
        });
        self.history.push_back(HistPoint {
            t: wall_ms,
            cpu: sample.cpu,
            rss: sample.rss,
            groups: sample.groups.iter().map(|g| (g.key.id.clone(), g.cpu, g.rss)).collect(),
        });
        while self.history.len() > HISTORY_CAP {
            self.history.pop_front();
        }
        self.last = Some((now, sample.clone()));
        (sample, true)
    }

    pub fn history_json(&self, since: Option<i64>) -> Value {
        let pts: Vec<Value> = self
            .history
            .iter()
            .filter(|p| since.is_none_or(|s| p.t > s))
            .map(|p| {
                let mut g = Map::new();
                for (id, cpu, rss) in &p.groups {
                    g.insert(id.clone(), json!([cpu, rss]));
                }
                json!({ "t": p.t, "cpu": p.cpu, "rssBytes": p.rss, "g": g })
            })
            .collect();
        json!({ "intervalMs": POLL_HINT_MS, "capacity": HISTORY_CAP, "samples": pts })
    }
}

/// The JSON form of a sample. Privacy: inside terminals only the shell itself is named; what the person runs there is summed.
pub fn sample_json(s: &Sample) -> Value {
    let groups: Vec<Value> = s
        .groups
        .iter()
        .map(|g| {
            let mut procs: Vec<Value> = Vec::new();
            if g.key.kind == Kind::Terminal {
                let (mut n, mut cpu, mut rss) = (0usize, 0.0f64, 0u64);
                for p in &g.procs {
                    if p.root {
                        procs.push(json!({ "pid": p.pid, "name": p.name, "role": "shell", "cpu": p.cpu, "rssBytes": p.rss }));
                    } else {
                        n += 1;
                        cpu += p.cpu;
                        rss += p.rss;
                    }
                }
                if n > 0 {
                    procs.push(json!({ "pid": null, "name": format!("{n} program{} run in the shells", if n == 1 { "" } else { "s" }), "role": "children", "count": n, "cpu": round1(cpu), "rssBytes": rss }));
                }
            } else if g.key.kind == Kind::Other {
                for p in &g.procs {
                    procs.push(json!({ "pid": p.pid, "name": "helper", "role": "helper", "cpu": p.cpu, "rssBytes": p.rss }));
                }
            } else {
                for p in &g.procs {
                    let role = match g.key.kind {
                        Kind::Webview => web_role(&p.name),
                        Kind::Host => "main",
                        _ if p.root => "main",
                        _ => "child",
                    };
                    procs.push(json!({ "pid": p.pid, "name": p.name, "role": role, "cpu": p.cpu, "rssBytes": p.rss }));
                }
            }
            json!({
                "id": g.key.id, "kind": g.key.kind.as_str(), "label": g.key.label, "appId": g.key.app_id,
                "processes": g.procs.len(), "cpu": g.cpu, "rssBytes": g.rss, "procs": procs,
            })
        })
        .collect();
    json!({ "t": s.at_ms, "totals": { "cpu": s.cpu, "rssBytes": s.rss, "processes": s.processes }, "groups": groups })
}

// ---------------------------------------------------------------- the real process table

struct SysTable {
    sys: sysinfo::System,
}

fn refresh_kind() -> sysinfo::ProcessRefreshKind {
    // CPU time and memory only; no command lines, environments or executables are ever read.
    sysinfo::ProcessRefreshKind::nothing().with_cpu().with_memory().without_tasks()
}

fn to_proc(p: &sysinfo::Process) -> Proc {
    Proc { pid: p.pid().as_u32(), ppid: p.parent().map(|p| p.as_u32()), name: p.name().to_string_lossy().into_owned(), cpu_ms: p.accumulated_cpu_time(), rss: p.memory() }
}

impl ProcTable for SysTable {
    fn all(&mut self) -> Vec<Proc> {
        self.sys.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true, refresh_kind());
        self.sys.processes().values().map(to_proc).collect()
    }
    fn some(&mut self, pids: &[u32]) -> Vec<Proc> {
        let list: Vec<sysinfo::Pid> = pids.iter().map(|p| sysinfo::Pid::from_u32(*p)).collect();
        self.sys.refresh_processes_specifics(sysinfo::ProcessesToUpdate::Some(&list), true, refresh_kind());
        list.iter().filter_map(|p| self.sys.process(*p)).map(to_proc).collect()
    }
    #[cfg(target_os = "macos")]
    fn responsible(&mut self, pid: u32) -> Option<u32> {
        responsible_pid(pid)
    }
}

/// `responsibility_get_pid_responsible_for_pid` (libSystem, used by Activity Monitor to group helpers under their app). It needs
/// no permission. Looked up at run time so an OS without it simply answers `None`.
#[cfg(target_os = "macos")]
fn responsible_pid(pid: u32) -> Option<u32> {
    type F = unsafe extern "C" fn(libc::pid_t) -> libc::pid_t;
    static SYM: OnceLock<Option<F>> = OnceLock::new();
    let f = SYM.get_or_init(|| {
        // SAFETY: dlsym with a NUL-terminated name; the symbol, when present, has this signature.
        let p = unsafe { libc::dlsym(libc::RTLD_DEFAULT, c"responsibility_get_pid_responsible_for_pid".as_ptr()) };
        if p.is_null() {
            None
        } else {
            // SAFETY: see above.
            Some(unsafe { std::mem::transmute::<*mut libc::c_void, F>(p) })
        }
    });
    let f = (*f)?;
    // SAFETY: plain syscall wrapper taking a pid.
    let r = unsafe { f(pid as libc::pid_t) };
    (r > 0).then_some(r as u32)
}

// ---------------------------------------------------------------- the window layer's hook

/// Web-content processes attributed to an app. The window layer (`mini-desktop`) can supply them where its engine can name the
/// process of a page (WKWebView, WebView2); without it the web processes are still found, just not split by app.
pub type WebviewProcessSource = Arc<dyn Fn() -> Vec<(Option<String>, u32)> + Send + Sync>;

static WEBVIEW_SOURCE: Mutex<Option<WebviewProcessSource>> = Mutex::new(None);

pub fn set_webview_processes(f: impl Fn() -> Vec<(Option<String>, u32)> + Send + Sync + 'static) {
    *WEBVIEW_SOURCE.lock().unwrap() = Some(Arc::new(f));
}

/// Installed apps that declare an engine block, once each in install order: the one app-list read a
/// Resources poll needs (W10 #6). `hints` and `running_packs` only ask the engine manager about these.
fn engine_packs(state: &HostState) -> Vec<String> {
    let mut seen = HashSet::new();
    let apps = state.store.app_list().unwrap_or_default();
    apps.into_iter().filter(|a| a.manifest.engine_block().is_some() && seen.insert(a.id.clone())).map(|a| a.id).collect()
}

fn webview_hints() -> Vec<(Option<String>, u32)> {
    let f = WEBVIEW_SOURCE.lock().unwrap().clone();
    f.map(|f| f()).unwrap_or_default()
}

// ---------------------------------------------------------------- disk

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Cat {
    Data,
    Browser,
    Caches,
    Engines,
    Apps,
    Services,
    Logs,
}

pub const CATS: &[Cat] = &[Cat::Data, Cat::Browser, Cat::Caches, Cat::Engines, Cat::Apps, Cat::Services, Cat::Logs];

impl Cat {
    pub fn id(self) -> &'static str {
        match self {
            Cat::Data => "data",
            Cat::Browser => "browser",
            Cat::Caches => "caches",
            Cat::Engines => "engines",
            Cat::Apps => "apps",
            Cat::Services => "services",
            Cat::Logs => "logs",
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Cat::Data => "Mini data",
            Cat::Browser => "Browser data",
            Cat::Caches => "Caches",
            Cat::Engines => "Engine packs",
            Cat::Apps => "App packages",
            Cat::Services => "App helpers",
            Cat::Logs => "Logs",
        }
    }
}

/// Folder names that hold a browser's rebuildable disk cache (Chromium and WebView2 profiles, WebKit).
const CACHE_DIRS: &[&str] = &["cache", "code cache", "gpucache", "grshadercache", "shadercache", "dawncache", "dawngraphitecache", "dawnwebgpucache", "caches", "networkcache", "webkitcache"];

fn is_cache_dir(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    CACHE_DIRS.contains(&n.as_str())
}

/// What a cache folder holds, by its name: copies of pages, code prepared to run, or drawing work kept for the graphics card.
fn cache_kind(dir: &str) -> &'static str {
    match dir.to_ascii_lowercase().as_str() {
        "code cache" => "scripts",
        "gpucache" | "grshadercache" | "shadercache" | "dawncache" | "dawngraphitecache" | "dawnwebgpucache" => "graphics",
        _ => "pages",
    }
}

/// The kinds of cache `clearCache` can be narrowed to (`kinds`). A download that has not finished is a cache too, but never cleared.
pub const CLEARABLE_KINDS: &[&str] = &["pages", "scripts", "graphics"];

/// The plain kinds inside a category, with their labels: what the disk space map can open. Sizes and these kinds are all that
/// leaves the host: never the name of a file, a folder, a site or a project. A category that is not here is one thing.
fn kinds_of(c: Cat) -> &'static [(&'static str, &'static str)] {
    match c {
        Cat::Data => &[
            ("saved", "Notes, chats and app data"),
            ("files", "Files in Mini's own folders"),
            ("copies", "Safety copies"),
            ("voice", "Voice downloads"),
            ("tools", "Tools for apps and projects"),
            ("updates", "Updates of Mini"),
            ("other", "Settings and the rest"),
        ],
        Cat::Browser => &[("profile", "Sign-ins and history"), ("sites", "Kept by websites"), ("addons", "Browser add-ons"), ("private", "Private windows")],
        Cat::Caches => &[("pages", "Copies of pages"), ("scripts", "Prepared page code"), ("graphics", "Prepared graphics"), ("downloads", "Unfinished downloads")],
        Cat::Logs => &[("mini", "Mini's own"), ("browser", "From browsers"), ("helpers", "From app helpers")],
        Cat::Engines | Cat::Apps | Cat::Services => &[],
    }
}

/// Folders a browser keeps for the sites themselves (Chromium, WebView2 and WebKit), in lower case.
const SITE_DIRS: &[&str] = &["indexeddb", "local storage", "session storage", "service worker", "file system", "databases", "blob_storage", "websql", "localstorage", "sessionstorage", "storage", "serviceworkers", "cachestorage", "websitedata"];

/// Which of its category's `kinds_of` one file is, from its place in the profile alone.
fn kind_of(cat: Cat, parts: &[&str]) -> &'static str {
    let first = parts.first().copied().unwrap_or("");
    let dirs = &parts[..parts.len().saturating_sub(1)];
    match cat {
        Cat::Data => match first {
            f if f.starts_with("mini.db") => "saved",
            "workspaces" => "files",
            "db-copies" | "service-copies" => "copies",
            "speech" => "voice",
            "runtimes" | "sandbox" | "mcp" | "pty-host" => "tools",
            "updates" => "updates",
            _ => "other",
        },
        Cat::Browser if first == "private" => "private",
        Cat::Browser => {
            let has = |f: &dyn Fn(&str) -> bool| dirs.iter().skip(1).any(|d| f(&d.to_ascii_lowercase()));
            if has(&|d| SITE_DIRS.contains(&d)) {
                "sites"
            } else if has(&|d| d == "extensions") {
                "addons"
            } else {
                "profile"
            }
        }
        // The outermost cache folder says it, as it is the one `clear_caches` removes whole.
        Cat::Caches if parts.get(2) == Some(&".download") => "downloads",
        Cat::Caches => dirs.iter().skip(if first == "engines" { 4 } else { 1 }).find(|d| is_cache_dir(d)).map_or("pages", |d| cache_kind(d)),
        Cat::Logs => match first {
            "engines" => "browser",
            "services" => "helpers",
            _ => "mini",
        },
        Cat::Engines | Cat::Apps | Cat::Services => "",
    }
}

/// Where one file of the profile counts. `parts` is the path below the profile, split into components. The second value is
/// the engine pack whose cache it is when Mini can clear it (a Chromium pack's own disk cache; never while that pack runs).
pub fn categorize(parts: &[&str]) -> (Cat, Option<String>) {
    let Some(first) = parts.first() else { return (Cat::Data, None) };
    let last = parts.last().copied().unwrap_or("");
    let is_log = last.to_ascii_lowercase().ends_with(".log");
    match *first {
        "packages" => (Cat::Apps, None),
        "logs" => (Cat::Logs, None),
        "services" if is_log => (Cat::Logs, None),
        "services" => (Cat::Services, None),
        "engines" => {
            let Some(pack) = parts.get(1) else { return (Cat::Engines, None) };
            match parts.get(2).copied() {
                // Partial downloads: counted as cache, but not cleared (a download may be running).
                Some(".download") => (Cat::Caches, None),
                Some("profiles") => {
                    // `parts[3]` is the store, `parts[4..]` the browser's own tree.
                    let cache = parts.iter().skip(4).take(parts.len().saturating_sub(5)).any(|c| is_cache_dir(c));
                    if cache {
                        (Cat::Caches, Some((*pack).to_string()))
                    } else if is_log {
                        (Cat::Logs, None)
                    } else {
                        (Cat::Browser, None)
                    }
                }
                _ if is_log => (Cat::Logs, None),
                _ => (Cat::Engines, None),
            }
        }
        "webdata" | "private" => {
            if *first == "webdata" && parts.iter().skip(1).take(parts.len().saturating_sub(2)).any(|c| is_cache_dir(c)) {
                (Cat::Caches, None)
            } else {
                (Cat::Browser, None)
            }
        }
        _ if is_log => (Cat::Logs, None),
        _ => (Cat::Data, None),
    }
}

#[derive(Clone, Debug, Default)]
pub struct DiskResult {
    pub at_ms: i64,
    pub partial: bool,
    pub bytes: BTreeMap<Cat, u64>,
    pub files: BTreeMap<Cat, u64>,
    /// Bytes of clearable cache per engine pack.
    pub clearable: BTreeMap<String, u64>,
    /// Bytes and files by kind inside a category (`kinds_of`).
    pub kinds: BTreeMap<(Cat, &'static str), (u64, u64)>,
    /// `clearable` by pack and kind of cache.
    pub clearable_kinds: BTreeMap<(String, &'static str), u64>,
}

/// Walks `profile` once, adding up file sizes by category. Symlinks are never followed. Stops at the budget and says so.
pub fn scan(profile: &Path, budget: Duration, max_entries: usize) -> DiskResult {
    let started = Instant::now();
    let mut res = DiskResult { at_ms: now_ms(), ..Default::default() };
    let mut stack: Vec<(PathBuf, Vec<String>)> = vec![(profile.to_path_buf(), Vec::new())];
    let mut seen = 0usize;
    'walk: while let Some((dir, rel)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > max_entries || started.elapsed() > budget {
                res.partial = true;
                break 'walk;
            }
            let Ok(ft) = e.file_type() else { continue };
            let name = e.file_name().to_string_lossy().into_owned();
            if ft.is_dir() {
                let mut r = rel.clone();
                r.push(name);
                stack.push((e.path(), r));
            } else if ft.is_file() {
                let len = e.metadata().map(|m| m.len()).unwrap_or(0);
                let mut parts: Vec<&str> = rel.iter().map(String::as_str).collect();
                parts.push(&name);
                let (cat, pack) = categorize(&parts);
                *res.bytes.entry(cat).or_default() += len;
                *res.files.entry(cat).or_default() += 1;
                let kind = kind_of(cat, &parts);
                if !kind.is_empty() {
                    let k = res.kinds.entry((cat, kind)).or_default();
                    k.0 += len;
                    k.1 += 1;
                }
                if let Some(p) = pack {
                    *res.clearable_kinds.entry((p.clone(), kind)).or_default() += len;
                    *res.clearable.entry(p).or_default() += len;
                }
            }
        }
    }
    res
}

/// Deletes the rebuildable caches of engine packs that are not running: all of them, or only the `kinds` named (`CLEARABLE_KINDS`).
/// Returns bytes freed, folders removed and the packs skipped. What was freed is measured: a folder that could not be removed whole
/// counts only for what is gone from it.
pub fn clear_caches(profile: &Path, running: &HashSet<String>, kinds: Option<&HashSet<String>>) -> (u64, usize, Vec<String>) {
    let (mut freed, mut removed, mut skipped) = (0u64, 0usize, Vec::new());
    let engines = profile.join("engines");
    let Ok(packs) = std::fs::read_dir(&engines) else { return (0, 0, skipped) };
    for pack in packs.flatten() {
        let Ok(ft) = pack.file_type() else { continue };
        if !ft.is_dir() {
            continue;
        }
        let id = pack.file_name().to_string_lossy().into_owned();
        let profiles = pack.path().join("profiles");
        if !profiles.is_dir() {
            continue;
        }
        if running.contains(&id) {
            skipped.push(id);
            continue;
        }
        // Folders named like a cache, at most six levels below `profiles/<store>`, never through a link.
        let mut stack = vec![(profiles, 0usize)];
        while let Some((dir, depth)) = stack.pop() {
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let Ok(ft) = e.file_type() else { continue };
                if !ft.is_dir() {
                    continue;
                }
                let name = e.file_name().to_string_lossy().into_owned();
                if depth >= 1 && is_cache_dir(&name) {
                    if kinds.is_some_and(|k| !k.contains(cache_kind(&name))) {
                        continue;
                    }
                    let before = dir_size(&e.path());
                    if std::fs::remove_dir_all(e.path()).is_ok() {
                        removed += 1;
                        freed += before;
                    } else {
                        freed += before.saturating_sub(dir_size(&e.path()));
                    }
                } else if depth < 7 {
                    stack.push((e.path(), depth + 1));
                }
            }
        }
    }
    (freed, removed, skipped)
}

pub(crate) fn dir_size(p: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![p.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            match e.file_type() {
                Ok(ft) if ft.is_dir() => stack.push(e.path()),
                Ok(ft) if ft.is_file() => total += e.metadata().map(|m| m.len()).unwrap_or(0),
                _ => {}
            }
        }
    }
    total
}

/// How long after the start of one walk a requested one may start: twenty times what the last took, so walking stays a small part of
/// the time on any disk, and a person who counts, clears and counts again gets real sizes and not old ones.
fn refresh_gap(took: Duration) -> Duration {
    (took * 20).clamp(DISK_LEAST_REFRESH, DISK_MIN_REFRESH)
}

/// The `disk` object of an answer. `parts` are the plain kinds inside a category that have anything in them. `beforeAt` and `beforeBytes`
/// are there when an earlier whole count of this run can be compared with a whole count now: half a count would show as a change.
fn disk_result_json(r: &DiskResult, first: Option<&DiskResult>, scanning: bool, running: &HashSet<String>) -> Value {
    let before = first.filter(|f| !r.partial && f.at_ms < r.at_ms);
    let clearable: u64 = r.clearable.iter().filter(|(p, _)| !running.contains(*p)).map(|(_, b)| *b).sum();
    let clearable_kind = |kind: &str| -> u64 { r.clearable_kinds.iter().filter(|((p, k), _)| *k == kind && !running.contains(p)).map(|(_, b)| *b).sum() };
    let cats: Vec<Value> = CATS
        .iter()
        .map(|c| {
            let caches = *c == Cat::Caches;
            let mut v = json!({
                "id": c.id(), "label": c.label(),
                "bytes": r.bytes.get(c).copied().unwrap_or(0), "files": r.files.get(c).copied().unwrap_or(0),
                "clearable": caches,
                "clearableBytes": if caches { clearable } else { 0 },
            });
            if let Some(f) = before {
                v["beforeBytes"] = json!(f.bytes.get(c).copied().unwrap_or(0));
            }
            let parts: Vec<Value> = kinds_of(*c)
                .iter()
                .filter_map(|(id, label)| {
                    let (bytes, files) = r.kinds.get(&(*c, *id)).copied()?;
                    let mut p = json!({ "id": id, "label": label, "bytes": bytes, "files": files, "clearableBytes": if caches { clearable_kind(id) } else { 0 } });
                    if let Some(f) = before {
                        p["beforeBytes"] = json!(f.kinds.get(&(*c, *id)).map_or(0, |k| k.0));
                    }
                    Some(p)
                })
                .collect();
            if !kinds_of(*c).is_empty() {
                v["parts"] = json!(parts);
            }
            v
        })
        .collect();
    let mut out = json!({ "scanning": scanning, "scannedAt": r.at_ms, "partial": r.partial, "totalBytes": r.bytes.values().sum::<u64>(), "categories": cats });
    if let Some(f) = before {
        out["beforeAt"] = json!(f.at_ms);
    }
    out
}

/// The `kinds` of a `clearCache` call: none given means every kind that can be cleared; anything unknown, or an empty list, is refused.
fn asked_kinds(args: &Value) -> MiniResult<Option<HashSet<String>>> {
    let Some(v) = args.get("kinds").filter(|v| !v.is_null()) else { return Ok(None) };
    let wrong = || MiniError::invalid(format!("kinds must be a list of one or more of {}.", CLEARABLE_KINDS.join(", ")));
    let list = v.as_array().filter(|l| !l.is_empty()).ok_or_else(wrong)?;
    list.iter().map(|k| k.as_str().filter(|k| CLEARABLE_KINDS.contains(k)).map(str::to_string).ok_or_else(wrong)).collect::<MiniResult<HashSet<_>>>().map(Some)
}

#[derive(Default)]
struct DiskCache {
    result: Option<(Instant, DiskResult)>,
    scanning: bool,
    last_started: Option<Instant>,
    /// The first whole count since Mini started, to say what grew since. Kept in memory only.
    first: Option<DiskResult>,
    /// How long the last walk took.
    took: Duration,
    /// How many times caches were cleared, so a count that was running then is not taken for the sizes after it.
    cleared: usize,
}

// ---------------------------------------------------------------- rate limit

/// At most `max` hits per `window`; the error says how long to wait.
pub struct Limiter {
    window: Duration,
    max: usize,
    hits: VecDeque<Instant>,
}

impl Limiter {
    pub fn new(window: Duration, max: usize) -> Self {
        Self { window, max, hits: VecDeque::new() }
    }
    pub fn allow(&mut self, now: Instant) -> Result<(), Duration> {
        while self.hits.front().is_some_and(|t| now.saturating_duration_since(*t) >= self.window) {
            self.hits.pop_front();
        }
        if self.hits.len() >= self.max {
            let oldest = *self.hits.front().expect("non-empty when at max");
            return Err(self.window.saturating_sub(now.saturating_duration_since(oldest)));
        }
        self.hits.push_back(now);
        Ok(())
    }
}

// ---------------------------------------------------------------- the capability

type Opener = Box<dyn Fn(&Path) -> MiniResult<()> + Send + Sync>;

struct Inner {
    profile: PathBuf,
    services: Arc<Services>,
    engines: Arc<Engines>,
    state: OnceLock<Weak<HostState>>,
    sampler: Mutex<Sampler>,
    limits: Mutex<HashMap<String, Limiter>>,
    disk: Arc<Mutex<DiskCache>>,
    lag: Mutex<VecDeque<f64>>,
    opener: Opener,
    info: OnceLock<Value>,
}

pub struct MetricsCap {
    inner: Arc<Inner>,
}

impl MetricsCap {
    pub fn new(profile: &Path, services: Arc<Services>, engines: Arc<Engines>) -> Self {
        let mut sys = sysinfo::System::new().ok();
        if let Some(s) = sys.as_mut() {
            s.refresh_memory();
        }
        let table: Box<dyn ProcTable> = match sys {
            Some(sys) => Box::new(SysTable { sys }),
            None => Box::new(NoTable),
        };
        Self::with_parts(profile, services, engines, Sampler::new(table, Os::current()), Box::new(open_in_file_manager))
    }

    fn with_parts(profile: &Path, services: Arc<Services>, engines: Arc<Engines>, sampler: Sampler, opener: Opener) -> Self {
        Self {
            inner: Arc::new(Inner {
                profile: profile.to_path_buf(),
                services,
                engines,
                state: OnceLock::new(),
                sampler: Mutex::new(sampler),
                limits: Mutex::new(HashMap::new()),
                disk: Arc::new(Mutex::new(DiskCache::default())),
                lag: Mutex::new(VecDeque::new()),
                opener,
                info: OnceLock::new(),
            }),
        }
    }

    pub fn bind(&self, state: &S) {
        let _ = self.inner.state.set(Arc::downgrade(state));
    }
}

struct NoTable;
impl ProcTable for NoTable {
    fn all(&mut self) -> Vec<Proc> {
        Vec::new()
    }
    fn some(&mut self, _: &[u32]) -> Vec<Proc> {
        Vec::new()
    }
}

/// Opens a folder in the operating system's file manager. Only ever called with a path the host built itself.
fn open_in_file_manager(p: &Path) -> MiniResult<()> {
    let refused = |_| MiniError::new(ErrorCode::UnsupportedRole, "This computer has no file manager Mini can open.");
    if crate::os::Os::current().is_linux() {
        return crate::linux_desktop::open_folder(p).map_err(refused);
    }
    let program = if cfg!(windows) { "explorer" } else { "open" };
    std::process::Command::new(program)
        .arg(p)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(refused)
}

fn rate_limited(retry: Duration) -> MiniError {
    MiniError::new(ErrorCode::Conflict, "System Monitor is asking too often. Try again in a moment.")
        .with_detail(json!({ "reason": "rate_limited", "retryAfterMs": retry.as_millis() as u64 }))
}

impl Inner {
    fn state(&self) -> MiniResult<S> {
        self.state.get().and_then(Weak::upgrade).ok_or_else(|| MiniError::internal("the host is shutting down"))
    }

    fn check_rate(&self, who: &str, now: Instant) -> MiniResult<()> {
        let mut l = self.limits.lock().unwrap();
        // Bounded: a handful of apps exist; drop idle entries if something odd fills it.
        if l.len() > 64 {
            l.clear();
        }
        l.entry(who.to_string()).or_insert_with(|| Limiter::new(CALL_WINDOW, CALLS_PER_WINDOW)).allow(now).map_err(rate_limited)
    }

    fn hints(&self, state: &HostState, packs: &[String]) -> Hints {
        let mut h = Hints { self_pid: std::process::id(), ..Default::default() };
        h.services = self.services.running_pids();
        for id in packs {
            for pid in self.engines.chromium.running_pids(id) {
                h.engines.push((id.clone(), pid));
            }
        }
        if let Some(pty) = &state.pty {
            for (owner, info) in pty.sessions() {
                if info["status"].as_str() == Some("running") {
                    if let Some(pid) = info["pid"].as_u64() {
                        h.terminals.push((owner, pid as u32));
                    }
                }
            }
        }
        h.webviews = webview_hints();
        h
    }

    fn running_packs(&self, packs: &[String]) -> HashSet<String> {
        packs.iter().filter(|id| !self.engines.chromium.running_pids(id).is_empty()).cloned().collect()
    }

    fn host_info(&self, role: &str) -> Value {
        let base = self.info.get_or_init(|| {
            let mut sys = sysinfo::System::new().ok();
            if let Some(s) = sys.as_mut() {
                s.refresh_memory();
            }
            json!({
                "version": env!("CARGO_PKG_VERSION"),
                "os": std::env::consts::OS,
                "arch": std::env::consts::ARCH,
                "osVersion": sysinfo::System::long_os_version().ok(),
                "kernel": sysinfo::System::kernel_version().ok(),
                "cores": std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1),
                "totalMemoryBytes": sys.map(|s| s.total_memory()).unwrap_or(0),
            })
        });
        let mut v = base.clone();
        v["role"] = json!(role);
        v["pid"] = json!(std::process::id());
        v
    }

    fn record_lag(&self, ms: f64) -> (f64, f64) {
        let mut l = self.lag.lock().unwrap();
        l.push_back(ms);
        while l.len() > 10 {
            l.pop_front();
        }
        (ms, l.iter().copied().fold(0.0, f64::max))
    }

    /// Starts a disk walk unless one runs or the last one is recent enough. Returns whether a walk is now running.
    fn kick_disk(&self, force: bool) {
        let mut d = self.disk.lock().unwrap();
        if d.scanning {
            return;
        }
        let now = Instant::now();
        let stale = d.result.as_ref().is_none_or(|(at, _)| now.saturating_duration_since(*at) >= DISK_TTL);
        let allowed = d.last_started.is_none_or(|t| now.saturating_duration_since(t) >= refresh_gap(d.took));
        if !((stale && allowed) || (force && allowed) || d.result.is_none()) {
            return;
        }
        d.scanning = true;
        d.last_started = Some(now);
        drop(d);
        let cache = self.disk.clone();
        let profile = self.profile.clone();
        std::thread::spawn(move || {
            // Caches cleared while it counted: what it counted is gone, so it counts again rather than answer with old sizes.
            let (res, mut d) = loop {
                let started = Instant::now();
                let cleared = cache.lock().unwrap().cleared;
                let res = scan(&profile, DISK_BUDGET, DISK_MAX_ENTRIES);
                let mut d = cache.lock().unwrap();
                if d.cleared == cleared {
                    d.took = started.elapsed();
                    break (res, d);
                }
            };
            if d.first.is_none() && !res.partial {
                d.first = Some(res.clone());
            }
            d.result = Some((Instant::now(), res));
            d.scanning = false;
        });
    }

    fn disk_json(&self, running: &HashSet<String>) -> Value {
        let d = self.disk.lock().unwrap();
        let Some((_, r)) = &d.result else {
            return json!({ "scanning": d.scanning, "scannedAt": null, "partial": false, "totalBytes": 0, "categories": [] });
        };
        disk_result_json(r, d.first.as_ref(), d.scanning, running)
    }

    async fn wait_disk(&self, max: Duration) {
        let end = Instant::now() + max;
        while self.disk.lock().unwrap().scanning && Instant::now() < end {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    async fn take_sample(self: &Arc<Self>, state: &S, packs: &[String]) -> MiniResult<(Arc<Sample>, bool)> {
        let hints = self.hints(state, packs);
        let me = self.clone();
        let t0 = Instant::now();
        // How late a brand-new task gets to run on the host's runtime: the closest cheap measure of event-loop lag.
        let lag_ms = tokio::spawn(async move { t0.elapsed().as_secs_f64() * 1000.0 }).await.unwrap_or(0.0);
        self.record_lag(lag_ms);
        tokio::task::spawn_blocking(move || {
            let mut s = me.sampler.lock().unwrap();
            if !s.has_baseline() {
                // The very first look has nothing to compare with: take two samples a moment apart.
                let _ = s.sample(Instant::now(), now_ms(), &hints);
                std::thread::sleep(Duration::from_millis(300));
            }
            s.sample(Instant::now(), now_ms(), &hints)
        })
        .await
        .map_err(|_| MiniError::internal("the sampler stopped"))
    }
}

fn manage_allowed(constraints: &Value) -> bool {
    constraints.get("manage").and_then(Value::as_bool) == Some(true)
}

impl Capability for MetricsCap {
    fn id(&self) -> &'static str {
        CAPABILITY
    }
    fn ops(&self) -> &'static [&'static str] {
        OPS
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "reveal" | "clearCache" => SideEffect::Local,
            _ => SideEffect::None,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let me = self.inner.clone();
        Box::pin(async move {
            let who = match &call.actor {
                Actor::App { app_id } | Actor::Agent { app_id, .. } => app_id.clone(),
                Actor::User | Actor::System => "user".into(),
                _ => return Err(MiniError::forbidden("Only an app can read Mini's resource use.")),
            };
            me.check_rate(&who, Instant::now())?;
            let state = me.state()?;
            let out = match call.op.as_str() {
                "snapshot" => {
                    let packs = engine_packs(&state);
                    let (sample, fresh) = me.take_sample(&state, &packs).await?;
                    me.kick_disk(false);
                    if call.args.get("wait").and_then(Value::as_bool) == Some(true) {
                        me.wait_disk(Duration::from_secs(10)).await;
                    }
                    let running = me.running_packs(&packs);
                    let (lag, lag_max) = {
                        let l = me.lag.lock().unwrap();
                        (l.back().copied().unwrap_or(0.0), l.iter().copied().fold(0.0, f64::max))
                    };
                    let pending = state.store.request_list(Some(RequestStatus::Pending), 1000).map(|r| r.len()).unwrap_or(0);
                    let mut v = sample_json(&sample);
                    v["cached"] = json!(!fresh);
                    v["intervalMs"] = json!(POLL_HINT_MS);
                    v["minIntervalMs"] = json!(MIN_SAMPLE.as_millis() as u64);
                    v["host"] = me.host_info(&state.role);
                    v["uptimeMs"] = json!(state.started.elapsed().as_millis() as u64);
                    v["health"] = json!({
                        "eventLoopLagMs": (lag * 100.0).round() / 100.0,
                        "eventLoopLagMaxMs": (lag_max * 100.0).round() / 100.0,
                        "websockets": { "events": WS_OPEN[0].load(Ordering::Relaxed), "terminals": WS_OPEN[1].load(Ordering::Relaxed), "helpers": WS_OPEN[2].load(Ordering::Relaxed) },
                        "inflightRequests": INFLIGHT.load(Ordering::Relaxed).saturating_sub(1),
                        "pendingApprovals": pending,
                    });
                    v["disk"] = me.disk_json(&running);
                    let mut notes: Vec<&str> = Vec::new();
                    if Os::current() == Os::Mac && !sample.groups.iter().any(|g| g.key.kind == Kind::Webview) {
                        notes.push("macOS did not name Mini's web content processes, so they are not counted.");
                    }
                    v["notes"] = json!(notes);
                    v
                }
                "history" => {
                    let _ = me.take_sample(&state, &engine_packs(&state)).await?;
                    let since = call.args.get("since").and_then(Value::as_i64);
                    me.sampler.lock().unwrap().history_json(since)
                }
                "disk" => {
                    let force = call.args.get("refresh").and_then(Value::as_bool) == Some(true);
                    me.kick_disk(force);
                    if call.args.get("wait").and_then(Value::as_bool) == Some(true) {
                        me.wait_disk(Duration::from_secs(10)).await;
                    }
                    let running = me.running_packs(&engine_packs(&state));
                    me.disk_json(&running)
                }
                "reveal" | "clearCache" => {
                    if !manage_allowed(&call.constraints) {
                        return Err(MiniError::forbidden("This app may read Mini's resource use but was not given permission to open or clear its folders."));
                    }
                    let cat = call.args.get("category").and_then(Value::as_str).unwrap_or("");
                    if cat != "caches" {
                        return Err(MiniError::invalid("category must be \"caches\": only caches Mini can rebuild may be opened or cleared."));
                    }
                    if call.op == "reveal" {
                        if state.role == "server" {
                            return Err(MiniError::new(ErrorCode::UnsupportedRole, "Opening a folder needs the Mini window."));
                        }
                        let dir = ["engines", "webdata"].iter().map(|d| me.profile.join(d)).find(|d| d.is_dir()).unwrap_or_else(|| me.profile.clone());
                        (me.opener)(&dir)?;
                        json!({ "opened": true })
                    } else {
                        let kinds = asked_kinds(&call.args)?;
                        let running = me.running_packs(&engine_packs(&state));
                        let profile = me.profile.clone();
                        let (freed, removed, skipped) = tokio::task::spawn_blocking(move || clear_caches(&profile, &running, kinds.as_ref())).await.map_err(|_| MiniError::internal("clearing stopped"))?;
                        // The next look must walk again.
                        {
                            let mut d = me.disk.lock().unwrap();
                            d.last_started = None;
                            d.result = None;
                            d.cleared += 1;
                        }
                        me.kick_disk(true);
                        json!({ "freedBytes": freed, "folders": removed, "skippedRunning": skipped })
                    }
                }
                other => return Err(MiniError::not_found(format!("host.metrics has no operation {other}."))),
            };
            Ok(CapOutput::Json(out))
        })
    }
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn p(pid: u32, ppid: u32, name: &str, cpu_ms: u64, rss: u64) -> Proc {
        Proc { pid, ppid: Some(ppid), name: name.into(), cpu_ms, rss }
    }

    /// A process table shaped like a Linux desktop: Mini with its web processes, an engine, a helper, a shell; and strangers.
    fn table() -> Vec<Proc> {
        vec![
            p(1, 0, "systemd", 0, 10),
            p(100, 1, "mini", 1000, 50_000_000),
            p(101, 100, "WebKitWebProcess", 500, 80_000_000),
            p(102, 100, "WebKitNetworkProcess", 100, 20_000_000),
            p(103, 100, "bwrap", 0, 1_000_000),
            p(104, 103, "WebKitWebProcess", 200, 60_000_000),
            p(200, 100, "chrome", 3000, 200_000_000),
            p(201, 200, "chrome", 1000, 150_000_000),
            p(202, 201, "chrome", 400, 90_000_000),
            p(300, 100, "language-server", 800, 70_000_000),
            p(301, 300, "node", 100, 40_000_000),
            p(400, 100, "zsh", 50, 5_000_000),
            p(401, 400, "secret-project-server", 900, 120_000_000),
            p(500, 1, "firefox", 9000, 900_000_000),
            p(501, 500, "WebKitWebProcess", 10, 1_000_000_000),
            p(600, 1, "mini", 77, 77_000_000),
            p(601, 600, "WebKitWebProcess", 77, 77_000_000),
            p(602, 600, "zsh", 1, 1),
            p(700, 1, "com.apple.WebKit.WebContent", 5, 99_000_000),
            p(701, 1, "com.apple.WebKit.Networking", 5, 98_000_000),
            p(702, 1, "com.apple.WebKit.WebContent", 5, 97_000_000),
        ]
    }

    fn hints() -> Hints {
        Hints {
            self_pid: 100,
            services: vec![("dev.mini.editor".into(), "lsp".into(), 300)],
            engines: vec![("dev.mini.engine.chromium".into(), 200)],
            terminals: vec![(Some("dev.mini.terminal".into()), 400)],
            webviews: vec![],
        }
    }

    fn pids(m: &HashMap<u32, Member>) -> Vec<u32> {
        let mut v: Vec<u32> = m.keys().copied().collect();
        v.sort_unstable();
        v
    }

    #[test]
    fn maps_the_process_tree_to_groups() {
        let m = classify(&table(), &hints(), Os::Linux, &mut |_| None);
        assert_eq!(pids(&m), vec![100, 101, 102, 103, 104, 200, 201, 202, 300, 301, 400, 401]);
        let id = |pid: u32| m[&pid].key.id.as_str();
        assert_eq!(id(100), "host");
        for w in [101, 102, 104] {
            assert_eq!(id(w), "webview", "web process {w}");
        }
        assert_eq!(id(103), "other", "the sandbox helper is not a web process");
        for e in [200, 201, 202] {
            assert_eq!(id(e), "engine:dev.mini.engine.chromium");
        }
        assert!(m[&200].root && !m[&201].root);
        assert_eq!(id(300), "service:dev.mini.editor/lsp");
        assert_eq!(id(301), "service:dev.mini.editor/lsp");
        assert_eq!(id(401), "terminal", "what runs in a shell belongs to the terminal group");
        assert_eq!(m[&400].key.app_id.as_deref(), Some("dev.mini.terminal"));
    }

    #[test]
    fn no_foreign_processes_are_reported() {
        // Even when a hint names a stranger's pid (a recycled pid, a bug), the table decides: it is not below the host.
        let mut h = hints();
        h.terminals.push((None, 500));
        h.services.push(("dev.x".into(), "x".into(), 600));
        h.engines.push(("dev.y".into(), 1));
        h.webviews.push((Some("dev.z".into()), 501));
        let m = classify(&table(), &h, Os::Linux, &mut |_| None);
        for foreign in [1, 500, 501, 600, 601, 602, 700, 701, 702] {
            assert!(!m.contains_key(&foreign), "{foreign} is not Mini's");
        }
        // And it never reaches the output either.
        let mut s = Sampler::new(Box::new(FakeTable::new(table())), Os::Linux);
        let (sample, _) = s.sample(Instant::now(), 1, &h);
        let json = sample_json(&sample).to_string();
        for needle in ["firefox", "systemd", "\"pid\":500", "\"pid\":600", "\"pid\":1,"] {
            assert!(!json.contains(needle), "{needle} leaked: {json}");
        }
    }

    #[test]
    fn a_hint_for_a_dead_host_reports_nothing() {
        let mut h = hints();
        h.self_pid = 4242;
        assert!(classify(&table(), &h, Os::Linux, &mut |_| None).is_empty());
    }

    #[test]
    fn macos_webkit_helpers_count_only_when_the_system_says_mini_is_responsible() {
        let mut resp = |pid: u32| match pid {
            700 | 701 => Some(100),
            702 => Some(500),
            _ => None,
        };
        let m = classify(&table(), &hints(), Os::Mac, &mut resp);
        assert!(m.contains_key(&700) && m.contains_key(&701), "attributed helpers are Mini's");
        assert!(!m.contains_key(&702), "another app's helper is not");
        // No answer from the system: nothing is guessed.
        let m = classify(&table(), &hints(), Os::Mac, &mut |_| None);
        assert!(!m.contains_key(&700) && !m.contains_key(&701));
        // And the rule is off elsewhere: a Linux table never consults it.
        let m = classify(&table(), &hints(), Os::Linux, &mut |_| Some(100));
        assert!(!m.contains_key(&700));
    }

    #[test]
    fn window_layer_attribution_splits_web_processes_by_app() {
        let mut h = hints();
        h.webviews = vec![(Some("dev.mini.browser".into()), 101), (None, 104), (Some("dev.mini.browser".into()), 300 /* a service: ignored */)];
        let m = classify(&table(), &h, Os::Linux, &mut |_| None);
        assert_eq!(m[&101].key.id, "webview:dev.mini.browser");
        assert_eq!(m[&101].key.app_id.as_deref(), Some("dev.mini.browser"));
        assert_eq!(m[&104].key.id, "webview");
        assert_eq!(m[&300].key.kind, Kind::Service, "a service is not re-labelled by a hint");
    }

    /// A table whose CPU counters and members the test moves between samples.
    struct FakeTable {
        procs: Arc<Mutex<Vec<Proc>>>,
        full_scans: Arc<AtomicUsize>,
    }
    impl FakeTable {
        fn new(v: Vec<Proc>) -> Self {
            Self { procs: Arc::new(Mutex::new(v)), full_scans: Arc::new(AtomicUsize::new(0)) }
        }
    }
    impl ProcTable for FakeTable {
        fn all(&mut self) -> Vec<Proc> {
            self.full_scans.fetch_add(1, Ordering::SeqCst);
            self.procs.lock().unwrap().clone()
        }
        fn some(&mut self, pids: &[u32]) -> Vec<Proc> {
            self.procs.lock().unwrap().iter().filter(|p| pids.contains(&p.pid)).cloned().collect()
        }
    }

    #[test]
    fn cpu_is_the_change_in_cpu_time_over_wall_time() {
        let t = FakeTable::new(table());
        let procs = t.procs.clone();
        let mut s = Sampler::new(Box::new(t), Os::Linux);
        let t0 = Instant::now();
        let (first, fresh) = s.sample(t0, 1000, &hints());
        assert!(fresh);
        assert_eq!(first.cpu, 0.0, "no baseline yet");
        // Two seconds later the host burned 1000 ms of CPU (50 % of a core) and the engine browser 4000 ms (200 %).
        for p in procs.lock().unwrap().iter_mut() {
            match p.pid {
                100 => p.cpu_ms += 1000,
                200 => p.cpu_ms += 4000,
                _ => {}
            }
        }
        let (next, _) = s.sample(t0 + Duration::from_secs(2), 3000, &hints());
        let g = |id: &str| next.groups.iter().find(|g| g.key.id == id).unwrap();
        assert_eq!(g("host").cpu, 50.0);
        assert_eq!(g("engine:dev.mini.engine.chromium").cpu, 200.0);
        assert_eq!(next.cpu, 250.0);
        assert_eq!(next.rss, g("host").rss + g("webview").rss + g("other").rss + g("engine:dev.mini.engine.chromium").rss + g("service:dev.mini.editor/lsp").rss + g("terminal").rss);
    }

    #[test]
    fn a_young_sample_is_served_from_cache_and_full_scans_are_rare() {
        let t = FakeTable::new(table());
        let scans = t.full_scans.clone();
        let mut s = Sampler::new(Box::new(t), Os::Linux);
        let t0 = Instant::now();
        assert!(s.sample(t0, 1, &hints()).1);
        assert!(!s.sample(t0 + Duration::from_millis(400), 2, &hints()).1, "within a second: cached");
        assert!(s.sample(t0 + Duration::from_millis(2000), 3, &hints()).1);
        assert!(s.sample(t0 + Duration::from_millis(4000), 4, &hints()).1);
        assert_eq!(scans.load(Ordering::SeqCst), 1, "only the first sample scanned the whole table");
        assert!(s.sample(t0 + Duration::from_millis(5500), 5, &hints()).1);
        assert_eq!(scans.load(Ordering::SeqCst), 2, "the table is rescanned every five seconds");
        // A new helper (a changed hint) is found at once.
        let mut h = hints();
        h.terminals.push((None, 401));
        assert!(s.sample(t0 + Duration::from_millis(7000), 6, &h).1);
        assert_eq!(scans.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn terminals_show_the_shell_and_sum_up_what_runs_in_it() {
        let mut s = Sampler::new(Box::new(FakeTable::new(table())), Os::Linux);
        let (sample, _) = s.sample(Instant::now(), 1, &hints());
        let v = sample_json(&sample);
        let term = v["groups"].as_array().unwrap().iter().find(|g| g["kind"] == "terminal").unwrap();
        let names: Vec<&str> = term["procs"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
        assert_eq!(names[0], "zsh");
        assert!(!v.to_string().contains("secret-project-server"), "what a person runs in a terminal is not named");
        assert!(names[1].contains("1 program"));
        // Unknown descendants of the host are "helper", not their own names.
        let other = v["groups"].as_array().unwrap().iter().find(|g| g["kind"] == "other").unwrap();
        assert_eq!(other["procs"][0]["name"], "helper");
    }

    #[test]
    fn history_is_bounded_and_can_be_read_from_a_point() {
        let mut s = Sampler::new(Box::new(FakeTable::new(table())), Os::Linux);
        let t0 = Instant::now();
        for i in 0..(HISTORY_CAP + 20) as u64 {
            s.sample(t0 + Duration::from_secs(2 * i), 1000 + 2000 * i as i64, &hints());
        }
        let all = s.history_json(None);
        assert_eq!(all["samples"].as_array().unwrap().len(), HISTORY_CAP);
        let last_t = all["samples"].as_array().unwrap().last().unwrap()["t"].as_i64().unwrap();
        let tail = s.history_json(Some(last_t - 3000));
        assert_eq!(tail["samples"].as_array().unwrap().len(), 2);
        assert!(all["samples"][0]["g"]["host"].is_array());
    }

    #[test]
    fn the_limiter_allows_a_burst_then_waits_and_forgets() {
        let mut l = Limiter::new(Duration::from_secs(10), 3);
        let t0 = Instant::now();
        assert!(l.allow(t0).is_ok() && l.allow(t0).is_ok() && l.allow(t0 + Duration::from_secs(1)).is_ok());
        let wait = l.allow(t0 + Duration::from_secs(2)).unwrap_err();
        assert_eq!(wait, Duration::from_secs(8), "told how long until the oldest call leaves the window");
        assert!(l.allow(t0 + Duration::from_secs(10)).is_ok(), "two calls left the window");
        let e = rate_limited(wait);
        assert_eq!(e.code, ErrorCode::Conflict);
        assert_eq!(e.detail.as_ref().unwrap()["reason"], "rate_limited");
        assert_eq!(e.detail.as_ref().unwrap()["retryAfterMs"], 8000);
    }

    #[test]
    fn categorizes_the_profile() {
        use Cat::*;
        let c = |p: &str| categorize(&p.split('/').collect::<Vec<_>>());
        assert_eq!(c("mini.db"), (Data, None));
        assert_eq!(c("mini.db-wal"), (Data, None));
        assert_eq!(c("vault/items.json"), (Data, None));
        assert_eq!(c("packages/dev.mini.notes-1.0.0.minipkg"), (Apps, None));
        assert_eq!(c("services/dev.mini.editor/data.bin"), (Services, None));
        assert_eq!(c("services/dev.mini.editor/server.log"), (Logs, None));
        assert_eq!(c("logs/host.log"), (Logs, None));
        assert_eq!(c("engines/dev.mini.engine.chromium/124.0/chrome"), (Engines, None));
        assert_eq!(c("engines/dev.mini.engine.chromium/.download/124.0.zip.part"), (Caches, None));
        assert_eq!(c("engines/dev.mini.engine.chromium/profiles/personal/Default/Cookies"), (Browser, None));
        assert_eq!(c("engines/dev.mini.engine.chromium/profiles/personal/Default/Cache/data_1"), (Caches, Some("dev.mini.engine.chromium".into())));
        assert_eq!(c("engines/dev.mini.engine.chromium/profiles/personal/GrShaderCache/x"), (Caches, Some("dev.mini.engine.chromium".into())));
        assert_eq!(c("engines/dev.mini.engine.chromium/profiles/personal/Default/Code Cache/js/a"), (Caches, Some("dev.mini.engine.chromium".into())));
        // A file merely *named* cache is not a cache folder.
        assert_eq!(c("engines/dev.mini.engine.chromium/profiles/personal/Default/Cache"), (Browser, None));
        assert_eq!(c("webdata/personal/cookies.sqlite"), (Browser, None));
        assert_eq!(c("webdata/personal/WebKitCache/x"), (Caches, None), "counted as cache, but never cleared while the window runs");
        assert_eq!(c("webdata/webview2/EBWebView/Default/GPUCache/data_0"), (Caches, None));
        assert_eq!(c("private/tmp123/Default/History"), (Browser, None));
    }

    fn write(root: &Path, rel: &str, len: usize) {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, vec![b'x'; len]).unwrap();
    }

    fn fixture() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        let r = d.path();
        write(r, "mini.db", 1000);
        write(r, "packages/a.minipkg", 300);
        write(r, "services/dev.x/state.bin", 50);
        write(r, "services/dev.x/out.log", 7);
        write(r, "engines/p/1.0/chrome", 4000);
        write(r, "engines/p/.download/1.0.zip.part", 20);
        write(r, "engines/p/profiles/personal/Default/Cookies", 60);
        write(r, "engines/p/profiles/personal/Default/Cache/data_1", 500);
        write(r, "engines/p/profiles/personal/Default/Code Cache/js/a", 100);
        write(r, "engines/q/profiles/personal/Default/Cache/data_1", 11);
        write(r, "webdata/personal/cookies.sqlite", 9);
        write(r, "webdata/personal/WebKitCache/blob", 3);
        d
    }

    #[test]
    fn scan_adds_up_files_by_category() {
        let d = fixture();
        let r = scan(d.path(), Duration::from_secs(5), 10_000);
        assert!(!r.partial);
        let b = |c: Cat| r.bytes.get(&c).copied().unwrap_or(0);
        assert_eq!(b(Cat::Data), 1000);
        assert_eq!(b(Cat::Apps), 300);
        assert_eq!(b(Cat::Services), 50);
        assert_eq!(b(Cat::Logs), 7);
        assert_eq!(b(Cat::Engines), 4000);
        assert_eq!(b(Cat::Browser), 60 + 9);
        assert_eq!(b(Cat::Caches), 20 + 500 + 100 + 11 + 3);
        assert_eq!(r.clearable.get("p"), Some(&600));
        assert_eq!(r.clearable.get("q"), Some(&11));
        assert_eq!(r.files[&Cat::Caches], 5);
    }

    #[test]
    fn the_kinds_inside_a_category_add_up_and_name_no_file() {
        let d = fixture();
        write(d.path(), "workspaces/personal/secret plan.txt", 40);
        write(d.path(), "db-copies/x.db", 30);
        write(d.path(), "engines/p/profiles/personal/Default/IndexedDB/https_bank.example_0/1", 70);
        write(d.path(), "engines/p/profiles/personal/Default/Extensions/abc/1.js", 5);
        write(d.path(), "engines/p/profiles/personal/Default/GPUCache/data_1", 25);
        write(d.path(), "webdata/personal/view.log", 2);
        let r = scan(d.path(), Duration::from_secs(5), 10_000);
        for c in CATS.iter().filter(|c| !kinds_of(**c).is_empty()) {
            let sum: u64 = r.kinds.iter().filter(|((k, _), _)| k == c).map(|(_, v)| v.0).sum();
            assert_eq!(sum, r.bytes.get(c).copied().unwrap_or(0), "{c:?}");
        }
        assert!(r.kinds.keys().all(|(c, k)| kinds_of(*c).iter().any(|(id, _)| id == k)), "every kind has a label");
        let v = disk_result_json(&r, None, false, &["q".to_string()].into());
        let cat = |id: &str| v["categories"].as_array().unwrap().iter().find(|c| c["id"] == id).unwrap().clone();
        let part = |c: &str, id: &str| cat(c)["parts"].as_array().unwrap().iter().find(|p| p["id"] == id).cloned().unwrap_or(Value::Null);
        assert_eq!(part("caches", "pages")["bytes"], 500 + 11 + 3);
        assert_eq!(part("caches", "pages")["clearableBytes"], 500, "not Mini's own window, and not a browser that runs");
        assert_eq!((part("caches", "scripts")["clearableBytes"].clone(), part("caches", "graphics")["clearableBytes"].clone()), (json!(100), json!(25)));
        assert_eq!(part("caches", "downloads")["clearableBytes"], 0);
        assert_eq!((part("browser", "sites")["bytes"].clone(), part("browser", "addons")["bytes"].clone(), part("browser", "profile")["bytes"].clone()), (json!(70), json!(5), json!(71)));
        assert_eq!((part("data", "files")["bytes"].clone(), part("data", "copies")["bytes"].clone(), part("data", "saved")["bytes"].clone()), (json!(40), json!(30), json!(1000)));
        assert_eq!(part("data", "voice"), Value::Null, "nothing of a kind, no line for it");
        assert!(cat("engines").get("parts").is_none());
        assert!(v.get("beforeAt").is_none());
        let text = v.to_string();
        for name in ["secret", "personal", "bank", "abc", "data_1", "dev.x", "Default"] {
            assert!(!text.contains(name), "{name} left the host");
        }
    }

    #[test]
    fn growth_is_told_only_between_two_whole_counts() {
        let d = fixture();
        let mut first = scan(d.path(), Duration::from_secs(5), 10_000);
        first.at_ms -= 60_000;
        write(d.path(), "engines/p/profiles/personal/Default/Cache/data_2", 200);
        let now = scan(d.path(), Duration::from_secs(5), 10_000);
        let none = HashSet::new();
        let v = disk_result_json(&now, Some(&first), false, &none);
        assert_eq!(v["beforeAt"], first.at_ms);
        let caches = v["categories"].as_array().unwrap().iter().find(|c| c["id"] == "caches").unwrap();
        assert_eq!(caches["bytes"].as_u64().unwrap() - caches["beforeBytes"].as_u64().unwrap(), 200);
        assert_eq!(caches["parts"][0]["bytes"].as_u64().unwrap() - caches["parts"][0]["beforeBytes"].as_u64().unwrap(), 200);
        assert!(disk_result_json(&now, Some(&now), false, &none).get("beforeAt").is_none(), "nothing to compare a count with itself");
        let half = DiskResult { partial: true, ..now };
        assert!(disk_result_json(&half, Some(&first), false, &none).get("beforeAt").is_none());
    }

    #[test]
    fn a_quick_disk_may_be_counted_again_sooner_than_a_slow_one() {
        assert_eq!(refresh_gap(Duration::from_millis(5)), DISK_LEAST_REFRESH);
        assert_eq!(refresh_gap(Duration::from_millis(500)), Duration::from_secs(10));
        assert_eq!(refresh_gap(DISK_BUDGET), DISK_MIN_REFRESH);
    }

    #[test]
    fn clearing_some_kinds_leaves_the_others() {
        let d = fixture();
        write(d.path(), "engines/p/profiles/personal/Default/GPUCache/data_1", 25);
        let only = asked_kinds(&json!({ "kinds": ["scripts"] })).unwrap();
        assert_eq!(clear_caches(d.path(), &HashSet::new(), only.as_ref()), (100, 1, vec![]));
        let r = d.path().join("engines/p/profiles/personal/Default");
        assert!(r.join("Cache/data_1").exists() && r.join("GPUCache/data_1").exists() && !r.join("Code Cache").exists());
        assert_eq!(asked_kinds(&json!({})).unwrap(), None);
        for bad in [json!([]), json!(["downloads"]), json!(["pages", "cookies"]), json!("pages"), json!([1])] {
            assert_eq!(asked_kinds(&json!({ "kinds": bad })).unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
        }
    }

    #[test]
    fn scan_stops_at_its_budget_and_says_so() {
        let d = fixture();
        let r = scan(d.path(), Duration::from_secs(5), 3);
        assert!(r.partial);
    }

    #[test]
    fn clearing_removes_only_rebuildable_caches_of_engines_that_are_not_running() {
        let d = fixture();
        let running: HashSet<String> = ["q".to_string()].into();
        let (freed, folders, skipped) = clear_caches(d.path(), &running, None);
        assert_eq!(freed, 600);
        assert_eq!(folders, 2, "Cache and Code Cache of pack p");
        assert_eq!(skipped, vec!["q".to_string()]);
        let r = d.path();
        assert!(!r.join("engines/p/profiles/personal/Default/Cache").exists());
        assert!(!r.join("engines/p/profiles/personal/Default/Code Cache").exists());
        assert!(r.join("engines/p/profiles/personal/Default/Cookies").exists(), "browser data stays");
        assert!(r.join("engines/q/profiles/personal/Default/Cache/data_1").exists(), "a running engine's cache stays");
        assert!(r.join("engines/p/1.0/chrome").exists() && r.join("engines/p/.download/1.0.zip.part").exists());
        assert!(r.join("mini.db").exists() && r.join("webdata/personal/WebKitCache/blob").exists());
    }

    #[cfg(unix)]
    #[test]
    fn scan_and_clear_do_not_follow_links_out_of_the_profile() {
        let outside = tempfile::tempdir().unwrap();
        write(outside.path(), "precious.txt", 5000);
        let d = fixture();
        std::os::unix::fs::symlink(outside.path(), d.path().join("engines/p/profiles/personal/Default/GPUCache")).unwrap();
        let r = scan(d.path(), Duration::from_secs(5), 10_000);
        assert!(r.bytes.values().sum::<u64>() < 5000 + 6000, "the link target is not counted");
        clear_caches(d.path(), &HashSet::new(), None);
        assert!(outside.path().join("precious.txt").exists(), "nothing outside the profile is touched");
    }

    #[test]
    fn real_process_table_finds_this_test_process() {
        let mut sys = sysinfo::System::new().expect("sysinfo supports this platform");
        sys.refresh_memory();
        let mut t = SysTable { sys };
        let me = std::process::id();
        let all = t.all();
        let mine = all.iter().find(|p| p.pid == me).expect("the test process is in the table");
        assert!(mine.rss > 0 && mine.ppid.is_some());
        assert!(!mine.name.is_empty());
        let some = t.some(&[me, u32::MAX - 7]);
        assert_eq!(some.len(), 1, "a pid that does not exist is skipped");
        // And a classification of the real table reports at least the host, and only things below it.
        let h = Hints { self_pid: me, ..Default::default() };
        let m = classify(&all, &h, Os::current(), &mut |_| None);
        assert!(m.contains_key(&me));
        let by_pid: HashMap<u32, &Proc> = all.iter().map(|p| (p.pid, p)).collect();
        for pid in m.keys() {
            let mut cur = *pid;
            let mut hops = 0;
            while cur != me && hops < 64 {
                cur = by_pid.get(&cur).and_then(|p| p.ppid).unwrap_or(0);
                hops += 1;
                if cur == 0 {
                    break;
                }
            }
            assert_eq!(cur, me, "{pid} is not below the test process");
        }
    }

    /// Not a pass/fail test: `cargo test -p mini-host --lib metrics::tests::sampling_cost -- --ignored --nocapture` prints what one
    /// look costs on this computer (the whole process table is read on a full scan, so it grows with the programs running).
    #[test]
    #[ignore = "measurement"]
    fn sampling_cost() {
        let mut sys = sysinfo::System::new().expect("sysinfo supports this platform");
        sys.refresh_memory();
        let mut s = Sampler::new(Box::new(SysTable { sys }), Os::current());
        let hints = Hints { self_pid: std::process::id(), ..Default::default() };
        let (mut full, mut light) = (Vec::new(), Vec::new());
        let t0 = Instant::now();
        for i in 0..24u64 {
            // Pretend 2 s have passed each time; every third look is a full scan (the real rule is every 5 s).
            let now = t0 + Duration::from_secs(2 * (i + 1));
            let started = Instant::now();
            s.sample(now, 1_700_000_000_000 + (i as i64) * 2000, &hints);
            let took = started.elapsed().as_secs_f64() * 1000.0;
            if i % 3 == 0 { full.push(took) } else { light.push(took) }
        }
        let mean = |v: &[f64]| v.iter().sum::<f64>() / v.len().max(1) as f64;
        let table = SysTable { sys: sysinfo::System::new().unwrap() }.all().len();
        let (f, l) = (mean(&full), mean(&light));
        // One full look in three, one light look otherwise, one look per 2 s.
        let cpu = (f + 2.0 * l) / 3.0 / 2000.0 * 100.0;
        println!("sampling cost: {table} processes on the computer; full scan {f:.2} ms, light look {l:.2} ms; at one look per 2 s about {cpu:.3}% of one core ({} build)", if cfg!(debug_assertions) { "debug" } else { "release" });
    }

    #[test]
    fn websocket_guards_count_while_alive() {
        let before = WS_OPEN[WsKind::Service as usize].load(Ordering::SeqCst);
        let g = ws_guard(WsKind::Service);
        assert_eq!(WS_OPEN[WsKind::Service as usize].load(Ordering::SeqCst), before + 1);
        drop(g);
        assert_eq!(WS_OPEN[WsKind::Service as usize].load(Ordering::SeqCst), before);
    }

    #[test]
    fn only_caches_can_be_opened_or_cleared_and_only_with_the_manage_grant() {
        assert!(manage_allowed(&json!({ "manage": true })));
        assert!(!manage_allowed(&json!({})));
        assert!(!manage_allowed(&json!({ "manage": "yes" })));
        assert_eq!(MetricsCap::new_for_test_side("snapshot"), SideEffect::None);
        assert_eq!(MetricsCap::new_for_test_side("history"), SideEffect::None);
        assert_eq!(MetricsCap::new_for_test_side("disk"), SideEffect::None);
        assert_eq!(MetricsCap::new_for_test_side("reveal"), SideEffect::Local);
        assert_eq!(MetricsCap::new_for_test_side("clearCache"), SideEffect::Local);
    }

    impl MetricsCap {
        fn new_for_test_side(op: &str) -> SideEffect {
            let d = tempfile::tempdir().unwrap();
            let cap = MetricsCap::new(d.path(), Services::new(d.path()), Engines::new(d.path(), None));
            cap.op_side_effect(op)
        }
    }
}
