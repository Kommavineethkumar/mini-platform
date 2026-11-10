//! The Chromium provider: `host.webview` pages on a headless Chromium driven over CDP
//! (CONTRACT § 3.6, BROWSER_ENGINES § 4.2).
//!
//! * One browser process per engine pack × store (`personal`, `agent` with persistent user-data
//!   dirs under `<profile>/engines/<packId>/profiles/`; `private` in a temporary dir deleted when
//!   it stops). Started on the first `create`, stopped when it has had no pages for the idle time
//!   (5 min), when the pack is uninstalled or its artifact deleted, and when Mini quits.
//! * Pages are off-screen: `Page.startScreencast` frames go to the owning app as `webview.frame`
//!   (flow control: at most [`FRAME_WINDOW`] unacknowledged frames, `frameAck`), and the app sends
//!   input back (`input`). Apps never see CDP.

use super::autostate::PageAuto;
use super::cdp::{Cdp, CdpEvent};
use super::cookies;
use super::launchcheck;
use super::Store;
use crate::state::HostState;
use mini_contract::{new_id, now_ms, Context, ErrorCode, Event, MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{oneshot, watch};

mod agentops;
mod automation;

pub use automation::{FilePicker, PickRequest};

pub const MAX_PER_APP: usize = 24;
pub const MAX_TOTAL: usize = 64;
/// Unacknowledged frames per page before the engine is paused.
pub const FRAME_WINDOW: u64 = 2;
pub const IDLE_DEFAULT: Duration = Duration::from_secs(300);
const STOP_GRACE: Duration = Duration::from_secs(3);
const MAX_INPUT_EVENTS: usize = 128;
pub const ID_PREFIX: &str = "cr_";
const PASS_ENV: &[&str] = &[
    "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "XDG_RUNTIME_DIR", "DISPLAY",
    "WAYLAND_DISPLAY", "FONTCONFIG_PATH", "SHELL", "__CF_USER_TEXT_ENCODING",
];

/// What is needed to start an engine pack's browser.
#[derive(Debug, Clone)]
pub struct Launch {
    pub pack: String,
    /// The pack's engine version (names the DRM probe cache).
    pub version: String,
    pub exe: PathBuf,
    /// `<profile>/engines/<packId>`
    pub root: PathBuf,
}

struct Browser {
    pack: String,
    store: Store,
    pid: Option<u32>,
    cdp: Arc<Cdp>,
    product: String,
    user_data: PathBuf,
    started_at: i64,
    /// Developer mode: the fixed loopback port this browser listens on, and whose exact origin it allows for DevTools sockets.
    dev_port: Option<u16>,
    launch: Launch,
    last_used: Mutex<Instant>,
    kill: Mutex<Option<oneshot::Sender<bool>>>,
    done: watch::Receiver<bool>,
}

impl Browser {
    fn running(&self) -> bool {
        !*self.done.borrow() && !self.cdp.is_closed()
    }
    fn touch(&self) {
        *self.last_used.lock().unwrap() = Instant::now();
    }
}

#[derive(Clone)]
struct Tab {
    app_id: String,
    view_instance: String,
    context: Context,
    store: Store,
    pack: String,
    target: String,
    session: String,
    url: String,
    title: String,
    loading: bool,
    visible: bool,
    width: u32,
    height: u32,
    scale: f64,
    quality: u8,
    seq: u64,
    acked: u64,
    /// Engine frames not acked yet because the app is behind (oldest first). Chrome keeps up to two
    /// frames in flight, so more than one can be held; each is acked once the app catches up.
    held_ack: Vec<Value>,
    main_frame: Option<String>,
    /// The frame size the running screencast was started with (`None` when not streaming).
    streaming: Option<(u32, u32)>,
    /// True while a stream is being restarted: frames still in flight from the old stream are
    /// acked and dropped, so they neither reach the app nor use up the new stream's ack window.
    restarting: bool,
    /// Automation state (CONTRACT § 3.1.1): logs, prompts, isolated worlds, out-of-process frames.
    auto: Arc<PageAuto>,
}

/// Everything a page needs to be opened (again) in a browser.
#[derive(Clone)]
struct TabSeed {
    app_id: String,
    view_instance: String,
    context: Context,
    store: Store,
    pack: String,
    size: (u32, u32),
    scale: f64,
    quality: u8,
    visible: bool,
    url: String,
}

#[derive(Default)]
pub struct Chromium {
    browsers: Mutex<HashMap<(String, Store), Arc<Browser>>>,
    starting: tokio::sync::Mutex<()>,
    tabs: Mutex<HashMap<String, Tab>>,
    /// Popups a page opened whose URL is not known yet: target → opener page id.
    popups: Mutex<HashMap<String, String>>,
    idle: Mutex<Option<Duration>>,
    state: OnceLock<Weak<HostState>>,
    /// Third-party cookie policy per store (`true` = block), set by `setStorePolicy`; without an entry the
    /// setting `browser.thirdPartyCookies` decides (default block).
    policy: Mutex<HashMap<Store, bool>>,
    /// Permission decisions kept with `remember: true`, for the life of the browser process:
    /// (pack, store, origin, permission) → allow.
    remembered: Mutex<HashMap<(String, Store, String, String), bool>>,
    /// The host's open-file dialog, if the host has one (`answerFileChooser` with `pick`).
    picker: OnceLock<Arc<dyn FilePicker>>,
    /// DRM key systems each pack's browser reported when probed (ER1), by pack id.
    drm: Mutex<HashMap<String, Vec<String>>>,
    /// Why the last start of each pack's browser failed (cleared by the next start that works): `{message, cause, at}`.
    /// Settings shows it on the engine's row, so an engine that cannot start is never just a page that does not open.
    start_errors: Mutex<HashMap<String, Value>>,
}

fn upstream(msg: impl Into<String>) -> MiniError {
    MiniError::new(ErrorCode::UpstreamError, msg)
}

impl Chromium {
    pub fn new(idle: Duration) -> Arc<Self> {
        let me = Self::default();
        *me.idle.lock().unwrap() = Some(idle);
        Arc::new(me)
    }

    pub fn bind(&self, state: &Arc<HostState>) {
        let _ = self.state.set(Arc::downgrade(state));
    }

    fn emit(&self, ev: Event) {
        if let Some(s) = self.state.get().and_then(|w| w.upgrade()) {
            s.emit(ev);
        }
    }

    fn page_event(&self, app: &str, id: &str, kind: &str, fields: Value) {
        let mut p = Map::new();
        p.insert("id".into(), json!(id));
        p.insert("event".into(), json!(kind));
        if let Value::Object(m) = fields {
            for (k, v) in m {
                if !matches!(k.as_str(), "id" | "event" | "appId" | "type") {
                    p.insert(k, v);
                }
            }
        }
        self.emit(Event::new("webview.event", Value::Object(p)).for_app(app));
    }

    pub fn idle(&self) -> Duration {
        self.idle.lock().unwrap().unwrap_or(IDLE_DEFAULT)
    }

    // ------------------------------------------------------------ browsers

    async fn browser(self: &Arc<Self>, launch: &Launch, store: Store) -> MiniResult<Arc<Browser>> {
        let key = (launch.pack.clone(), store);
        if let Some(b) = self.browsers.lock().unwrap().get(&key).cloned().filter(|b| b.running()) {
            b.touch();
            return Ok(b);
        }
        let _guard = self.starting.lock().await;
        if let Some(b) = self.browsers.lock().unwrap().get(&key).cloned().filter(|b| b.running()) {
            b.touch();
            return Ok(b);
        }
        let dev = self.state.get().and_then(|w| w.upgrade()).is_some_and(|s| super::devmode::effective(&s));
        let b = match self.launch(launch, store, dev).await {
            Ok(b) => b,
            Err(e) => {
                self.note_start_error(&launch.pack, &e);
                return Err(e);
            }
        };
        self.clear_start_error(&launch.pack);
        self.browsers.lock().unwrap().insert(key, b.clone());
        if self.drm_of(&launch.pack).is_none() {
            let (me, b2) = (self.clone(), b.clone());
            tokio::spawn(async move { me.probe_drm(&b2).await });
        }
        Ok(b)
    }

    /// The key systems the pack's browser reported, if it has been probed in this run.
    pub fn drm_of(&self, pack: &str) -> Option<Vec<String>> {
        self.drm.lock().unwrap().get(pack).cloned()
    }

    /// ER1: ask the browser which DRM key systems it supports, in a blank page that is closed straight away. The
    /// answer is kept in memory and next to the engine (per version). A browser that cannot answer leaves it unknown.
    async fn probe_drm(self: &Arc<Self>, b: &Arc<Browser>) {
        let cache = super::er1::drm_cache_path(&b.launch.root, &b.launch.version);
        if let Some(known) = super::er1::read_drm_cache(&cache) {
            self.drm.lock().unwrap().insert(b.pack.clone(), known);
            return;
        }
        let Ok(r) = b.cdp.send("Target.createTarget", json!({ "url": "about:blank" }), None).await else { return };
        let Some(target) = r["targetId"].as_str().map(String::from) else { return };
        let answer = async {
            let a = b.cdp.send("Target.attachToTarget", json!({ "targetId": target, "flatten": true }), None).await.ok()?;
            let sid = a["sessionId"].as_str()?.to_string();
            // `about:blank` is not a secure context, where the key-system API does not exist: use the browser's own page.
            b.cdp.send("Page.navigate", json!({ "url": "chrome://version/" }), Some(&sid)).await.ok()?;
            for _ in 0..40 {
                let r = b.cdp.send("Runtime.evaluate", json!({ "expression": "location.protocol === 'chrome:' && isSecureContext", "returnByValue": true }), Some(&sid)).await.ok()?;
                if r["result"]["value"] == json!(true) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
            let r = tokio::time::timeout(
                Duration::from_secs(10),
                b.cdp.send("Runtime.evaluate", json!({ "expression": super::er1::DRM_PROBE_JS, "awaitPromise": true, "returnByValue": true }), Some(&sid)),
            )
            .await
            .ok()?
            .ok()?;
            r["result"].get("value").filter(|_| r.get("exceptionDetails").is_none()).map(super::er1::clean_drm)
        }
        .await;
        b.cdp.post("Target.closeTarget", json!({ "targetId": target }), None);
        if let Some(list) = answer {
            super::er1::write_drm_cache(&cache, &list);
            self.drm.lock().unwrap().insert(b.pack.clone(), list);
        }
    }

    fn note_start_error(&self, pack: &str, e: &MiniError) {
        let cause = e.detail.as_ref().and_then(|d| d["cause"].as_str().or(d["reason"].as_str())).unwrap_or("start");
        tracing::warn!(pack, cause, error = %e.message, "the engine could not start");
        self.start_errors.lock().unwrap().insert(pack.to_string(), json!({ "message": e.message, "cause": cause, "at": now_ms() }));
    }

    fn clear_start_error(&self, pack: &str) {
        self.start_errors.lock().unwrap().remove(pack);
    }

    /// Why the pack's browser last failed to start, if it did and nothing has started since.
    pub fn start_error(&self, pack: &str) -> Option<Value> {
        self.start_errors.lock().unwrap().get(pack).cloned()
    }

    /// Make sure a browser of this pack is running for `store` (starting it if needed). Returns the product string.
    /// Used by "Try again" and by a switch, so an engine that cannot start is found out before anything depends on it.
    pub async fn ensure_started(self: &Arc<Self>, launch: &Launch, store: Store) -> MiniResult<String> {
        let b = self.browser(launch, store).await?;
        b.touch();
        Ok(b.product.clone())
    }

    /// Start a browser. `dev`: developer mode, so the browser gets a fixed loopback port chosen here and allows DevTools
    /// sockets from that port's exact origin. A port that is taken by the time Chrome binds it is retried with a new one.
    async fn launch(self: &Arc<Self>, launch: &Launch, store: Store, dev: bool) -> MiniResult<Arc<Browser>> {
        let mut attempts = if dev { 3 } else { 1 };
        let mut retried_lock = false;
        let mut last = None;
        while attempts > 0 {
            let port = if dev { Some(free_loopback_port()?) } else { None };
            match self.launch_once(launch, store, port).await {
                Ok(b) => return Ok(b),
                Err(e) => {
                    // A profile still held by a browser of an earlier run is cleared before each start; if one showed up
                    // in between, one more try finds it.
                    let in_use = e.detail.as_ref().is_some_and(|d| d["cause"] == "profile_in_use");
                    last = Some(e);
                    if in_use && !retried_lock {
                        retried_lock = true;
                        continue;
                    }
                    attempts -= 1;
                }
            }
        }
        Err(last.unwrap_or_else(|| MiniError::internal("the engine did not start")))
    }

    async fn launch_once(self: &Arc<Self>, launch: &Launch, store: Store, dev_port: Option<u16>) -> MiniResult<Arc<Browser>> {
        let user_data = match store {
            Store::Personal | Store::Agent => launch.root.join("profiles").join(store.as_str()),
            Store::Private => launch.root.join("private").join(new_id("p")),
        };
        std::fs::create_dir_all(&user_data).map_err(|e| MiniError::internal(format!("could not create the engine profile: {e}")))?;
        super::restrict(&launch.root);
        super::restrict(&user_data);
        let os = launchcheck::this_os();
        // The program is a program for this computer (a Mac's must be a Mac program for its processor), and any quarantine mark on
        // it is removed. A browser of an earlier run that is still holding this profile is stopped: on macOS nothing ends a child
        // whose parent died, and a second Chrome on the same profile hands over to it and exits.
        launchcheck::preflight(&launch.exe)?;
        if store != Store::Private {
            let dir = user_data.clone();
            if let Ok(Some(pid)) = tokio::task::spawn_blocking(move || launchcheck::reap_orphan(&dir)).await {
                tracing::warn!(pack = %launch.pack, pid, "stopped a browser from an earlier run that still held the engine's profile");
            }
        }
        let args = launch_args(&user_data, store, needs_no_sandbox(), dev_port);
        let mut cmd = tokio::process::Command::new(&launch.exe);
        cmd.args(&args).current_dir(&launch.root).env_clear().stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        for k in PASS_ENV {
            if let Some(v) = std::env::var_os(k) {
                cmd.env(k, v);
            }
        }
        cmd.kill_on_drop(true);
        #[cfg(unix)]
        cmd.process_group(0);
        #[cfg(target_os = "linux")]
        unsafe {
            cmd.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                Ok(())
            });
        }
        let mut child = cmd.spawn().map_err(|e| launchcheck::spawn_error(&e, os))?;
        let pid = child.id();
        let stderr = child.stderr.take().ok_or_else(|| MiniError::internal("no engine output"))?;
        let mut lines = BufReader::new(stderr).lines();
        let mut tail: VecDeque<String> = VecDeque::new();
        // The browser says where its DevTools socket is on stderr; the `DevToolsActivePort` file in the profile says the same,
        // so a browser that logs elsewhere (or whose line was lost) is found that way.
        enum Seen {
            Address(String),
            Ended,
        }
        let seen = tokio::time::timeout(launchcheck::start_timeout(os), async {
            loop {
                tokio::select! {
                    l = lines.next_line() => match l {
                        Ok(Some(l)) => {
                            if let Some(rest) = l.split("DevTools listening on ").nth(1) {
                                return Seen::Address(rest.trim().to_string());
                            }
                            tail.push_back(l);
                            if tail.len() > 20 {
                                tail.pop_front();
                            }
                        }
                        _ => return Seen::Ended,
                    },
                    _ = tokio::time::sleep(Duration::from_millis(250)) => {
                        if let Some(u) = launchcheck::read_active_port(&user_data) {
                            return Seen::Address(u);
                        }
                    }
                }
            }
        })
        .await;
        let ws = match seen {
            Ok(Seen::Address(u)) => u,
            other => {
                let log = tail.iter().cloned().collect::<Vec<_>>().join("\n");
                // How it ended, when it did: the exit status says more than the log ("killed by signal 9" is macOS refusing it).
                let mut code = None;
                #[allow(unused_mut)]
                let mut signal = None;
                let issue = if other.is_err() {
                    launchcheck::timeout_issue(os)
                } else {
                    if let Ok(Ok(status)) = tokio::time::timeout(Duration::from_secs(2), child.wait()).await {
                        code = status.code();
                        #[cfg(unix)]
                        {
                            use std::os::unix::process::ExitStatusExt;
                            signal = status.signal();
                        }
                    }
                    launchcheck::exit_issue(code, signal, &log, os)
                };
                super::kill_group(pid, true);
                let _ = child.kill().await;
                if store == Store::Private {
                    let _ = std::fs::remove_dir_all(&user_data);
                }
                return Err(launchcheck::start_error(&issue, code, signal, &log, os));
            }
        };
        // Keep draining the engine's output so it never blocks on a full pipe.
        tokio::spawn(async move { while let Ok(Some(_)) = lines.next_line().await {} });
        let (cdp, events) = match Cdp::connect(&ws).await {
            Ok(x) => x,
            Err(e) => {
                super::kill_group(pid, true);
                let _ = child.kill().await;
                let issue = launchcheck::StartIssue {
                    reason: "connect",
                    message: format!("Mini started the engine but could not connect to it ({}). You can try again, or use Built-in in Settings › Browser engine.", e.message),
                };
                return Err(launchcheck::start_error(&issue, None, None, &e.message, os));
            }
        };
        let product = cdp.send("Browser.getVersion", json!({}), None).await.ok().and_then(|v| v["product"].as_str().map(String::from)).unwrap_or_default();
        let _ = cdp.send("Target.setDiscoverTargets", json!({ "discover": true }), None).await;
        let _ = cdp.send("Browser.setDownloadBehavior", json!({ "behavior": "deny" }), None).await;
        let (kill_tx, kill_rx) = oneshot::channel::<bool>();
        let (done_tx, done_rx) = watch::channel(false);
        let b = Arc::new(Browser {
            pack: launch.pack.clone(),
            store,
            pid,
            cdp: cdp.clone(),
            product,
            user_data: user_data.clone(),
            started_at: now_ms(),
            dev_port,
            launch: launch.clone(),
            last_used: Mutex::new(Instant::now()),
            kill: Mutex::new(Some(kill_tx)),
            done: done_rx,
        });
        // Supervisor: owns the child; on stop asks the browser to close (it flushes its profile), then the group.
        {
            let me = Arc::downgrade(self);
            let b2 = b.clone();
            tokio::spawn(async move {
                tokio::select! {
                    _ = child.wait() => {}
                    hard = kill_rx => {
                        if !hard.unwrap_or(true) {
                            b2.cdp.post("Browser.close", json!({}), None);
                            if tokio::time::timeout(STOP_GRACE, child.wait()).await.is_err() {
                                super::kill_group(b2.pid, false);
                                if tokio::time::timeout(STOP_GRACE, child.wait()).await.is_err() {
                                    super::kill_group(b2.pid, true);
                                    let _ = child.kill().await;
                                }
                            }
                        } else {
                            super::kill_group(b2.pid, true);
                            let _ = child.kill().await;
                        }
                    }
                }
                super::kill_group(b2.pid, true);
                let _ = child.wait().await;
                let _ = done_tx.send(true);
                if b2.store == Store::Private {
                    let _ = std::fs::remove_dir_all(&b2.user_data);
                }
                if let Some(me) = me.upgrade() {
                    me.forget_browser(&b2);
                }
            });
        }
        // Event pump.
        {
            let me = Arc::downgrade(self);
            let pack = launch.pack.clone();
            tokio::spawn(async move {
                let mut events = events;
                while let Some(ev) = events.recv().await {
                    let Some(me) = me.upgrade() else { break };
                    me.on_event(&pack, store, ev);
                }
            });
        }
        tracing::info!(pack = %launch.pack, store = store.as_str(), pid = ?pid, developer_mode = dev_port.is_some(), "engine started");
        Ok(b)
    }

    /// A browser ended: drop it and every page it had.
    fn forget_browser(&self, b: &Arc<Browser>) {
        {
            let mut map = self.browsers.lock().unwrap();
            let key = (b.pack.clone(), b.store);
            if map.get(&key).is_some_and(|x| Arc::ptr_eq(x, b)) {
                map.remove(&key);
            }
        }
        let gone: Vec<(String, Tab)> = {
            let mut tabs = self.tabs.lock().unwrap();
            let ids: Vec<String> = tabs.iter().filter(|(_, t)| t.pack == b.pack && t.store == b.store).map(|(k, _)| k.clone()).collect();
            ids.into_iter().filter_map(|id| tabs.remove(&id).map(|t| (id, t))).collect()
        };
        for (id, t) in gone {
            self.page_event(&t.app_id, &id, "closed", json!({ "reason": "engine_stopped" }));
        }
        tracing::info!(pack = %b.pack, store = b.store.as_str(), "engine stopped");
    }

    async fn stop_browser(&self, b: &Arc<Browser>, hard: bool) {
        if let Some(tx) = b.kill.lock().unwrap().take() {
            let _ = tx.send(hard);
        }
        let mut done = b.done.clone();
        let _ = tokio::time::timeout(STOP_GRACE * 3, async {
            while !*done.borrow() {
                if done.changed().await.is_err() {
                    break;
                }
            }
        })
        .await;
    }

    /// Stop the browsers of one pack (uninstall, artifact deleted). Returns how many ran.
    pub async fn stop_pack(&self, pack: &str) -> usize {
        let list: Vec<Arc<Browser>> = self.browsers.lock().unwrap().values().filter(|b| b.pack == pack).cloned().collect();
        for b in &list {
            self.stop_browser(b, false).await;
        }
        list.len()
    }

    pub async fn stop_all(&self) {
        let list: Vec<Arc<Browser>> = self.browsers.lock().unwrap().values().cloned().collect();
        for b in &list {
            self.stop_browser(b, false).await;
        }
    }

    pub fn kill_all_now(&self) {
        let list: Vec<Arc<Browser>> = self.browsers.lock().unwrap().drain().map(|(_, b)| b).collect();
        for b in list {
            super::kill_group(b.pid, true);
            if let Some(tx) = b.kill.lock().unwrap().take() {
                let _ = tx.send(true);
            }
        }
    }

    /// Stop browsers that have had no pages for the idle time.
    pub async fn reap_idle(&self) -> usize {
        let idle = self.idle();
        let busy: Vec<(String, Store)> = self.tabs.lock().unwrap().values().map(|t| (t.pack.clone(), t.store)).collect();
        let list: Vec<Arc<Browser>> = self
            .browsers
            .lock()
            .unwrap()
            .iter()
            .filter(|(k, b)| !busy.contains(k) && b.last_used.lock().unwrap().elapsed() >= idle)
            .map(|(_, b)| b.clone())
            .collect();
        for b in &list {
            tracing::info!(pack = %b.pack, store = b.store.as_str(), "stopping an idle engine");
            self.stop_browser(b, false).await;
        }
        list.len()
    }

    /// Pids of a pack's running browsers, without the per-call process scan `running` does for its stats (host.metrics, metrics.rs).
    pub fn running_pids(&self, pack: &str) -> Vec<u32> {
        self.browsers.lock().unwrap().values().filter(|b| b.pack == pack && b.running()).filter_map(|b| b.pid).collect()
    }

    /// Running browsers of a pack, for the registry.
    pub fn running(&self, pack: &str) -> Vec<Value> {
        let tabs = self.tabs.lock().unwrap();
        let mut v: Vec<Value> = self
            .browsers
            .lock()
            .unwrap()
            .values()
            .filter(|b| b.pack == pack && b.running())
            .map(|b| {
                json!({
                    "store": b.store.as_str(),
                    "pid": b.pid,
                    "product": b.product,
                    "startedAt": b.started_at,
                    "pages": tabs.values().filter(|t| t.pack == pack && t.store == b.store).count(),
                    "stats": b.pid.and_then(crate::service::group_stats),
                })
            })
            .collect();
        v.sort_by(|a, b| a["store"].as_str().cmp(&b["store"].as_str()));
        v
    }

    // ------------------------------------------------------------ cookies

    pub async fn export_cookies(self: &Arc<Self>, launch: &Launch, store: Store) -> MiniResult<Vec<Value>> {
        let b = self.browser(launch, store).await?;
        b.touch();
        let r = cookies::export(&b.cdp).await;
        b.touch();
        r
    }

    pub async fn import_cookies(self: &Arc<Self>, launch: &Launch, store: Store, list: &[Value]) -> MiniResult<(usize, usize)> {
        let b = self.browser(launch, store).await?;
        b.touch();
        let r = cookies::import(&b.cdp, list).await;
        b.touch();
        r
    }

    // ------------------------------------------------------------ pages

    pub fn is_ours(id: &str) -> bool {
        id.starts_with(ID_PREFIX)
    }

    fn tab_of(&self, id: &str, app: &str) -> MiniResult<Tab> {
        match self.tabs.lock().unwrap().get(id) {
            None => Err(MiniError::not_found("That page is not open.")),
            Some(t) if t.app_id == app => Ok(t.clone()),
            Some(_) => Err(MiniError::forbidden("That page belongs to another app.")),
        }
    }

    fn browser_of(&self, t: &Tab) -> MiniResult<Arc<Browser>> {
        let b = self.browsers.lock().unwrap().get(&(t.pack.clone(), t.store)).cloned().filter(|b| b.running());
        let b = b.ok_or_else(|| upstream("The engine is not running."))?;
        b.touch();
        Ok(b)
    }

    /// Owned page → (page, its browser).
    fn owned(&self, id: &str, app: &str) -> MiniResult<(Tab, Arc<Browser>)> {
        let t = self.tab_of(id, app)?;
        let b = self.browser_of(&t)?;
        Ok((t, b))
    }

    pub fn ids_for(&self, app: &str, view_instance: Option<&str>) -> Vec<String> {
        let mut v: Vec<String> = self
            .tabs
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, t)| t.app_id == app && view_instance.is_none_or(|vi| t.view_instance == vi))
            .map(|(k, _)| k.clone())
            .collect();
        v.sort();
        v
    }

    pub fn owners(&self) -> Vec<String> {
        let mut v: Vec<String> = self.tabs.lock().unwrap().values().map(|t| t.app_id.clone()).collect();
        v.sort();
        v.dedup();
        v
    }

    pub fn list(&self, app: &str) -> Vec<Value> {
        let tabs = self.tabs.lock().unwrap();
        let mut rows: Vec<(&String, &Tab)> = tabs.iter().filter(|(_, t)| t.app_id == app).collect();
        rows.sort_by(|a, b| a.0.cmp(b.0));
        rows.into_iter()
            .map(|(id, t)| json!({ "id": id, "url": t.url, "title": t.title, "loading": t.loading, "engine": t.pack, "context": t.context.workspace }))
            .collect()
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn create(
        self: &Arc<Self>,
        launch: &Launch,
        app: &str,
        ctx: &Context,
        store: Store,
        view_instance: &str,
        url: &str,
        size: (u32, u32),
        scale: f64,
        visible: bool,
        quality: u8,
    ) -> MiniResult<String> {
        {
            let tabs = self.tabs.lock().unwrap();
            if tabs.len() >= MAX_TOTAL {
                return Err(MiniError::new(ErrorCode::Conflict, format!("Mini already has {MAX_TOTAL} pages open in this engine. Close some and try again.")));
            }
            if tabs.values().filter(|t| t.app_id == app).count() >= MAX_PER_APP {
                return Err(MiniError::new(ErrorCode::Conflict, format!("This app already has {MAX_PER_APP} pages open. Close some and try again.")));
            }
        }
        let b = self.browser(launch, store).await?;
        let id = format!("{ID_PREFIX}{}", new_id("wv"));
        let seed = TabSeed { app_id: app.to_string(), view_instance: view_instance.to_string(), context: ctx.clone(), store, pack: launch.pack.clone(), size, scale, quality, visible, url: url.to_string() };
        if let Err(e) = self.open_tab(&b, id.clone(), seed.clone()).await {
            // Turning developer mode on or off restarts the browser, and a page can be asked for in the moment between
            // `browser()` handing out the old one and the restart stopping it ("the engine closed the connection").
            // Wait for the restart to finish and open the page in the browser that replaced it; a browser that was not
            // replaced really failed.
            drop(self.starting.lock().await);
            let fresh = self.browser(launch, store).await?;
            if Arc::ptr_eq(&fresh, &b) {
                return Err(e);
            }
            tracing::debug!(error = %e.message, "the browser was replaced while a page opened; opening it in the new one");
            self.open_tab(&fresh, id.clone(), seed).await?;
        }
        Ok(id)
    }

    /// Open a target in `b` and register it as page `id` (a new page, or an existing page after its browser restarted).
    async fn open_tab(self: &Arc<Self>, b: &Arc<Browser>, id: String, seed: TabSeed) -> MiniResult<()> {
        let TabSeed { app_id: app, view_instance, context: ctx, store, pack, size, scale, quality, visible, url } = seed;
        let app = app.as_str();
        let r = b.cdp.send("Target.createTarget", json!({ "url": "about:blank" }), None).await?;
        let target = r["targetId"].as_str().ok_or_else(|| upstream("The engine did not open a page."))?.to_string();
        let r = b.cdp.send("Target.attachToTarget", json!({ "targetId": target, "flatten": true }), None).await?;
        let session = r["sessionId"].as_str().ok_or_else(|| upstream("The engine did not attach to the page."))?.to_string();
        let nonce: String = new_id("n").chars().filter(|c| c.is_ascii_alphanumeric()).rev().take(14).collect();
        self.tabs.lock().unwrap().insert(
            id.clone(),
            Tab {
                app_id: app.to_string(),
                view_instance,
                context: ctx,
                store,
                pack,
                target: target.clone(),
                session: session.clone(),
                url: "about:blank".into(),
                title: String::new(),
                loading: false,
                visible: false,
                width: size.0,
                height: size.1,
                scale,
                quality,
                seq: 0,
                acked: 0,
                held_ack: Vec::new(),
                main_frame: None,
                streaming: None,
                restarting: false,
                auto: Arc::new(PageAuto::new(&nonce)),
            },
        );
        let setup = async {
            let s = Some(session.as_str());
            b.cdp.send("Page.enable", json!({}), s).await?;
            let _ = b.cdp.send("Emulation.setFocusEmulationEnabled", json!({ "enabled": true }), s).await;
            b.cdp.send("Emulation.setDeviceMetricsOverride", metrics(size, scale), s).await?;
            self.auto_setup(b, &id, &session).await;
            if let Ok(tree) = b.cdp.send("Page.getFrameTree", json!({}), s).await {
                if let Some(f) = tree["frameTree"]["frame"]["id"].as_str() {
                    if let Some(t) = self.tabs.lock().unwrap().get_mut(&id) {
                        t.main_frame = Some(f.to_string());
                    }
                }
            }
            MiniResult::Ok(())
        };
        if let Err(e) = setup.await {
            self.tabs.lock().unwrap().remove(&id);
            b.cdp.post("Target.closeTarget", json!({ "targetId": target }), None);
            return Err(e);
        }
        if visible {
            self.set_visible(&id, app, true).await?;
        }
        if url != "about:blank" {
            if let Err(e) = self.navigate(&id, app, &url).await {
                tracing::debug!(error = %e.message, "first navigation failed");
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ developer mode

    /// Make every running browser match developer mode `want`: a browser started the other way is restarted (same
    /// profile, so cookies stay; its pages are opened again under the same ids and reload). Returns how many restarted.
    pub async fn reconcile_developer_mode(self: &Arc<Self>, want: bool) -> usize {
        let stale: Vec<Arc<Browser>> = self.browsers.lock().unwrap().values().filter(|b| b.running() && b.dev_port.is_some() != want).cloned().collect();
        let mut n = 0;
        for old in stale {
            if self.restart_browser(&old, want).await.is_ok() {
                n += 1;
            }
        }
        n
    }

    async fn restart_browser(self: &Arc<Self>, old: &Arc<Browser>, dev: bool) -> MiniResult<()> {
        let _guard = self.starting.lock().await;
        if !old.running() || old.dev_port.is_some() == dev {
            return Ok(());
        }
        // The pages leave our books first, so the browser ending does not tell their apps they were closed.
        let saved: Vec<(String, Tab)> = {
            let mut tabs = self.tabs.lock().unwrap();
            let ids: Vec<String> = tabs.iter().filter(|(_, t)| t.pack == old.pack && t.store == old.store).map(|(k, _)| k.clone()).collect();
            ids.into_iter().filter_map(|id| tabs.remove(&id).map(|t| (id, t))).collect()
        };
        for (id, t) in &saved {
            self.page_event(&t.app_id, id, "loading", json!({ "url": t.url }));
        }
        tracing::info!(pack = %old.pack, store = old.store.as_str(), developer_mode = dev, pages = saved.len(), "restarting the engine for developer mode");
        self.stop_browser(old, false).await;
        let key = (old.pack.clone(), old.store);
        let fresh = match self.launch(&old.launch, old.store, dev).await {
            Ok(b) => b,
            Err(e) => {
                for (id, t) in &saved {
                    self.page_event(&t.app_id, id, "closed", json!({ "reason": "engine_restart_failed" }));
                }
                return Err(e);
            }
        };
        self.browsers.lock().unwrap().insert(key, fresh.clone());
        for (id, t) in saved {
            let seed = TabSeed { app_id: t.app_id.clone(), view_instance: t.view_instance, context: t.context, store: t.store, pack: t.pack, size: (t.width, t.height), scale: t.scale, quality: t.quality, visible: t.visible, url: t.url };
            if let Err(e) = self.open_tab(&fresh, id.clone(), seed).await {
                tracing::debug!(error = %e.message, "could not reopen a page after the restart");
                self.page_event(&t.app_id, &id, "closed", json!({ "reason": "engine_restart_failed" }));
            }
        }
        Ok(())
    }

    /// The loopback port and target id of a page, for its inspector. Only a browser started in developer mode has a port.
    pub(super) fn inspector_target(&self, id: &str, app: &str) -> MiniResult<(u16, String)> {
        let t = self.tab_of(id, app)?;
        let b = self.browser_of(&t)?;
        match b.dev_port {
            Some(port) => Ok((port, t.target)),
            None => Err(MiniError::new(ErrorCode::Conflict, "Developer mode is still starting for this engine. Try again in a moment.").with_detail(json!({ "reason": "restarting" }))),
        }
    }

    /// Does any running browser of this pack have pages? (for the warning before developer mode reloads them)
    pub fn pages_open(&self) -> usize {
        self.tabs.lock().unwrap().len()
    }

    pub async fn navigate(&self, id: &str, app: &str, url: &str) -> MiniResult<()> {
        let (t, b) = self.owned(id, app)?;
        if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
            t.loading = true;
            t.url = url.to_string();
        }
        self.page_event(app, id, "loading", json!({ "url": url }));
        // A login prompt or a dialog can hold `Page.navigate` open until someone answers: return then, the page is loading.
        let notified = t.auto.signal.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        let r = tokio::select! {
            r = b.cdp.send("Page.navigate", json!({ "url": url }), Some(&t.session)) => r?,
            _ = &mut notified => return Ok(()),
        };
        if let Some(e) = r["errorText"].as_str().filter(|e| !e.is_empty()) {
            if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
                t.loading = false;
            }
            return Err(upstream(format!("Could not open {url}: {e}")));
        }
        Ok(())
    }

    pub async fn set_bounds(&self, id: &str, app: &str, size: (u32, u32), scale: Option<f64>) -> MiniResult<()> {
        let (t, b) = self.owned(id, app)?;
        let scale = scale.unwrap_or(t.scale);
        b.cdp.send("Emulation.setDeviceMetricsOverride", metrics(size, scale), Some(&t.session)).await?;
        let visible = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else { return Ok(()) };
            t.width = size.0;
            t.height = size.1;
            t.scale = scale;
            t.visible
        };
        if visible {
            self.start_screencast(id, false).await?;
        }
        Ok(())
    }

    /// Start the frame stream, or restart it when the size changed. `force` restarts it anyway
    /// (an explicit `show`: a fresh stream with a fresh ack window).
    async fn start_screencast(&self, id: &str, force: bool) -> MiniResult<()> {
        let t = self.tabs.lock().unwrap().get_mut(id).and_then(|t| {
            let w = (t.width as f64 * t.scale).round() as u32;
            let h = (t.height as f64 * t.scale).round() as u32;
            // Already streaming at this size: nothing to do (and the ack window stays as it is).
            if !force && t.streaming == Some((w, h)) {
                return None;
            }
            let restart = t.streaming.is_some();
            t.streaming = Some((w, h));
            t.restarting = restart;
            t.acked = t.seq;
            Some((std::mem::take(&mut t.held_ack), restart, t.clone()))
        });
        let Some((held, restart, t)) = t else { return Ok(()) };
        let b = self.browser_of(&t)?;
        // A restarted stream starts with a fresh window; the engine still waits for the held ack.
        // A stream that is being restarted is stopped first, so its held frame is never acked:
        // acking it would let one more frame of the old stream through after the restart.
        if !restart {
            for sid in held {
                b.cdp.post("Page.screencastFrameAck", json!({ "sessionId": sid }), Some(&t.session));
            }
        }
        let w = (t.width as f64 * t.scale).round() as u32;
        let h = (t.height as f64 * t.scale).round() as u32;
        // Chrome refuses a second startScreencast while one runs ("Screencast is already active"):
        // a resize restarts the stream with the new size instead.
        if restart {
            let _ = b.cdp.send("Page.stopScreencast", json!({}), Some(&t.session)).await;
        }
        let started = b
            .cdp
            .send(
                "Page.startScreencast",
                json!({ "format": "jpeg", "quality": t.quality, "maxWidth": w.max(1), "maxHeight": h.max(1), "everyNthFrame": 1 }),
                Some(&t.session),
            )
            .await;
        // Messages on the CDP socket are ordered: every frame of the old stream came before this reply.
        if let Some(tab) = self.tabs.lock().unwrap().get_mut(id) {
            tab.restarting = false;
            tab.acked = tab.seq;
        }
        started?;
        Ok(())
    }

    /// `show` streams frames, `hide` stops them (a hidden page costs no frames).
    pub async fn set_visible(&self, id: &str, app: &str, visible: bool) -> MiniResult<()> {
        let (t, b) = self.owned(id, app)?;
        if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
            t.visible = visible;
            if !visible {
                t.streaming = None;
            }
        }
        if visible {
            let _ = b.cdp.send("Target.activateTarget", json!({ "targetId": t.target }), None).await;
            self.start_screencast(id, true).await
        } else {
            let _ = b.cdp.send("Page.stopScreencast", json!({}), Some(&t.session)).await;
            Ok(())
        }
    }

    pub async fn history(&self, id: &str, app: &str, delta: i64) -> MiniResult<()> {
        let (t, b) = self.owned(id, app)?;
        let h = b.cdp.send("Page.getNavigationHistory", json!({}), Some(&t.session)).await?;
        let cur = h["currentIndex"].as_i64().unwrap_or(0);
        if let Some(e) = h["entries"].as_array().and_then(|a| a.get((cur + delta).max(-1) as usize)).filter(|_| cur + delta >= 0) {
            b.cdp.send("Page.navigateToHistoryEntry", json!({ "entryId": e["id"] }), Some(&t.session)).await?;
        }
        Ok(())
    }

    pub async fn simple(&self, id: &str, app: &str, method: &str, params: Value) -> MiniResult<Value> {
        let (t, b) = self.owned(id, app)?;
        b.cdp.send(method, params, Some(&t.session)).await
    }

    pub async fn close(&self, id: &str, app: &str) -> MiniResult<()> {
        let t = self.tab_of(id, app)?;
        self.tabs.lock().unwrap().remove(id);
        if let Ok(b) = self.browser_of(&t) {
            let _ = b.cdp.send("Target.closeTarget", json!({ "targetId": t.target }), None).await;
            b.touch();
        }
        self.page_event(app, id, "closed", json!({}));
        Ok(())
    }

    /// Close every page of an app (stopped, disabled, uninstalled).
    pub async fn close_owner(&self, app: &str) -> usize {
        let ids = self.ids_for(app, None);
        for id in &ids {
            let _ = self.close(id, app).await;
        }
        ids.len()
    }

    pub async fn eval(&self, id: &str, app: &str, script: &str) -> MiniResult<Value> {
        let (t, b) = self.owned(id, app)?;
        // A dialog stops the page's scripts: `Runtime.evaluate` would wait for it (up to the 20 s CDP limit).
        if t.auto.dialog_open() {
            return Err(super::autoplan::err::dialog_open());
        }
        let r = b
            .cdp
            .send("Runtime.evaluate", json!({ "expression": script, "returnByValue": true, "awaitPromise": true, "userGesture": true }), Some(&t.session))
            .await?;
        if let Some(ex) = r.get("exceptionDetails") {
            let msg = ex["exception"]["description"].as_str().or(ex["text"].as_str()).unwrap_or("The script failed.");
            return Err(MiniError::invalid(format!("The script failed: {}", msg.lines().next().unwrap_or(msg))));
        }
        Ok(r["result"].get("value").cloned().unwrap_or(Value::Null))
    }

    pub async fn page_url(&self, id: &str, app: &str) -> MiniResult<String> {
        Ok(self.tab_of(id, app)?.url)
    }

    /// The app has drawn frame `seq`: let the engine send more.
    pub fn frame_ack(&self, id: &str, app: &str, seq: u64) -> MiniResult<()> {
        let (t, b) = self.owned(id, app)?;
        let release = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(tab) = tabs.get_mut(id) else { return Ok(()) };
            if seq > tab.acked && seq <= tab.seq {
                tab.acked = seq;
            }
            if tab.seq - tab.acked < FRAME_WINDOW {
                std::mem::take(&mut tab.held_ack)
            } else {
                Vec::new()
            }
        };
        for sid in release {
            b.cdp.post("Page.screencastFrameAck", json!({ "sessionId": sid }), Some(&t.session));
        }
        Ok(())
    }

    pub async fn input(self: &Arc<Self>, id: &str, app: &str, events: &[Value]) -> MiniResult<usize> {
        if events.len() > MAX_INPUT_EVENTS {
            return Err(MiniError::invalid(format!("At most {MAX_INPUT_EVENTS} input events at a time.")));
        }
        let (t, b) = self.owned(id, app)?;
        let mut cmds = Vec::with_capacity(events.len());
        for e in events {
            cmds.push(input_command(e)?);
        }
        let n = cmds.len();
        let acts = cmds.iter().any(|(m, p)| *m != "Input.dispatchMouseEvent" || p["type"] == "mouseReleased");
        for (i, (method, params)) in cmds.into_iter().enumerate() {
            if i + 1 == n {
                // Wait for the last one, so a following `eval` sees its effect (but not past a dialog the click
                // opened: the page does not answer until the dialog is closed).
                self.send_guarded(&t, &b, method, params).await?;
            } else {
                b.cdp.post(method, params, Some(&t.session));
            }
        }
        if acts {
            // Headless Chromium reports some `document.title` changes late or not at all: look again
            // after input that may have changed it.
            self.later_title(id);
        }
        Ok(n)
    }

    pub(super) fn later_title(self: &Arc<Self>, id: &str) {
        let me = self.clone();
        let id = id.to_string();
        tokio::spawn(async move {
            for ms in [120u64, 500] {
                tokio::time::sleep(Duration::from_millis(ms)).await;
                me.refresh_title(&id).await;
            }
        });
    }

    // ------------------------------------------------------------ CDP events

    fn tab_by_session(&self, pack: &str, store: Store, session: Option<&str>) -> Option<(String, Tab)> {
        let s = session?;
        self.tabs.lock().unwrap().iter().find(|(_, t)| t.session == s && t.pack == pack && t.store == store).map(|(k, t)| (k.clone(), t.clone()))
    }

    fn tab_by_target(&self, pack: &str, store: Store, target: &str) -> Option<(String, Tab)> {
        self.tabs.lock().unwrap().iter().find(|(_, t)| t.target == target && t.pack == pack && t.store == store).map(|(k, t)| (k.clone(), t.clone()))
    }

    fn update<F: FnOnce(&mut Tab)>(&self, id: &str, f: F) {
        if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
            f(t);
        }
    }

    fn on_event(self: &Arc<Self>, pack: &str, store: Store, ev: CdpEvent) {
        if self.auto_event(pack, store, &ev) {
            return;
        }
        let p = &ev.params;
        match ev.method.as_str() {
            "Page.screencastFrame" => {
                let Some((id, _)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                let frame_sid = p["sessionId"].clone();
                let (seq, ack_now, app, scale, visible) = {
                    let mut tabs = self.tabs.lock().unwrap();
                    let Some(t) = tabs.get_mut(&id) else { return };
                    if !t.visible || t.restarting {
                        (0, true, String::new(), 1.0, false)
                    } else {
                        t.seq += 1;
                        let ack_now = t.seq - t.acked < FRAME_WINDOW;
                        if !ack_now {
                            t.held_ack.push(frame_sid.clone());
                        }
                        (t.seq, ack_now, t.app_id.clone(), t.scale, true)
                    }
                };
                if ack_now {
                    if let Some(b) = self.browsers.lock().unwrap().get(&(pack.to_string(), store)) {
                        b.cdp.post("Page.screencastFrameAck", json!({ "sessionId": frame_sid }), ev.session_id.as_deref());
                    }
                }
                if !visible {
                    return;
                }
                let m = &p["metadata"];
                // `width`/`height` are the picture's own pixels and `scale` is pixels per CSS pixel, as the picture really is: a
                // Retina Mac's browser can hand over a picture twice the size the emulated scale asked for (and Linux's, the
                // same size), and the Browser sizes its canvas and maps the pointer from these numbers.
                let (width, height, scale) = frame_geometry(p["data"].as_str().unwrap_or(""), m["deviceWidth"].as_f64(), m["deviceHeight"].as_f64(), scale);
                self.emit(
                    Event::new(
                        "webview.frame",
                        json!({
                            "id": id, "seq": seq, "mime": "image/jpeg", "data": p["data"],
                            "width": width, "height": height, "scale": scale,
                            "offsetTop": m["offsetTop"], "pageScale": m["pageScaleFactor"],
                        }),
                    )
                    .for_app(&app),
                );
            }
            "Page.frameNavigated" => {
                let Some((id, t)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                let f = &p["frame"];
                if f.get("parentId").is_some_and(|v| !v.is_null()) {
                    return;
                }
                let url = format!("{}{}", f["url"].as_str().unwrap_or(""), f["urlFragment"].as_str().unwrap_or(""));
                let bfcache = p["type"].as_str() == Some("BackForwardCacheRestore");
                self.update(&id, |t| {
                    t.url = url.clone();
                    t.main_frame = f["id"].as_str().map(String::from);
                    if bfcache {
                        t.loading = false;
                    }
                });
                self.page_event(&t.app_id, &id, "navigated", json!({ "url": url }));
                let me = self.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    me.refresh_title(&id).await;
                });
            }
            "Page.navigatedWithinDocument" => {
                let Some((id, t)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                if t.main_frame.as_deref().is_some_and(|f| Some(f) != p["frameId"].as_str()) {
                    return;
                }
                let url = p["url"].as_str().unwrap_or("").to_string();
                self.update(&id, |t| t.url = url.clone());
                self.page_event(&t.app_id, &id, "navigated", json!({ "url": url }));
            }
            "Page.frameStartedLoading" => {
                let Some((id, t)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                if t.main_frame.as_deref().is_some_and(|f| Some(f) != p["frameId"].as_str()) {
                    return;
                }
                self.update(&id, |t| t.loading = true);
                self.page_event(&t.app_id, &id, "loading", json!({ "url": t.url }));
            }
            "Page.loadEventFired" => {
                let Some((id, t)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                self.update(&id, |t| t.loading = false);
                let me = self.clone();
                tokio::spawn(async move {
                    me.refresh_title(&id).await;
                    let t2 = me.tabs.lock().unwrap().get(&id).cloned();
                    if let Some(t2) = t2 {
                        me.page_event(&t.app_id, &id, "loaded", json!({ "url": t2.url, "title": t2.title }));
                    }
                });
            }
            "Inspector.targetCrashed" => {
                let Some((id, t)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                self.tabs.lock().unwrap().remove(&id);
                self.page_event(&t.app_id, &id, "closed", json!({ "reason": "crashed" }));
            }
            "Target.targetInfoChanged" => {
                let info = &p["targetInfo"];
                let target = info["targetId"].as_str().unwrap_or("");
                if let Some(opener) = self.popups.lock().unwrap().get(target).cloned() {
                    let url = info["url"].as_str().unwrap_or("");
                    if !url.is_empty() && url != "about:blank" {
                        self.popups.lock().unwrap().remove(target);
                        self.popup(pack, store, &opener, target, url);
                    }
                    return;
                }
                let Some((id, t)) = self.tab_by_target(pack, store, target) else { return };
                if let Some(title) = info["title"].as_str().filter(|s| !s.is_empty() && *s != t.title) {
                    let title = title.to_string();
                    self.update(&id, |t| t.title = title.clone());
                    self.page_event(&t.app_id, &id, "title", json!({ "title": title }));
                }
                if let Some(url) = info["url"].as_str().filter(|s| !s.is_empty() && *s != t.url) {
                    let url = url.to_string();
                    self.update(&id, |t| t.url = url.clone());
                    self.page_event(&t.app_id, &id, "navigated", json!({ "url": url }));
                }
            }
            "Target.targetCreated" => {
                let info = &p["targetInfo"];
                if info["type"].as_str() != Some("page") {
                    return;
                }
                let (Some(target), Some(opener)) = (info["targetId"].as_str(), info["openerId"].as_str()) else { return };
                let Some((opener_id, _)) = self.tab_by_target(pack, store, opener) else { return };
                let url = info["url"].as_str().unwrap_or("");
                if url.is_empty() || url == "about:blank" {
                    self.popups.lock().unwrap().insert(target.to_string(), opener_id);
                } else {
                    self.popup(pack, store, &opener_id, target, url);
                }
            }
            "Target.targetDestroyed" | "Target.detachedFromTarget" => {
                let Some(target) = p["targetId"].as_str() else { return };
                self.popups.lock().unwrap().remove(target);
                if let Some((id, t)) = self.tab_by_target(pack, store, target) {
                    self.tabs.lock().unwrap().remove(&id);
                    self.page_event(&t.app_id, &id, "closed", json!({}));
                }
            }
            _ => {}
        }
    }

    /// A page asked for a new window: tell its app (`newWindow {url}`, as § 3.1) and close the
    /// engine's own popup; the app opens the URL in a page it owns.
    fn popup(&self, pack: &str, store: Store, opener_id: &str, target: &str, url: &str) {
        let app = self.tabs.lock().unwrap().get(opener_id).map(|t| t.app_id.clone());
        if let Some(app) = app {
            self.page_event(&app, opener_id, "newWindow", json!({ "url": url }));
        }
        if let Some(b) = self.browsers.lock().unwrap().get(&(pack.to_string(), store)) {
            b.cdp.post("Target.closeTarget", json!({ "targetId": target }), None);
        }
    }

    /// Headless Chromium does not always report late `<title>` changes: ask for the target's info.
    async fn refresh_title(&self, id: &str) {
        let Some(t) = self.tabs.lock().unwrap().get(id).cloned() else { return };
        let Ok(b) = self.browser_of(&t) else { return };
        let Ok(r) = b.cdp.send("Target.getTargetInfo", json!({ "targetId": t.target }), None).await else { return };
        if let Some(title) = r["targetInfo"]["title"].as_str().filter(|s| !s.is_empty() && *s != t.title) {
            let title = title.to_string();
            self.update(id, |t| t.title = title.clone());
            self.page_event(&t.app_id, id, "title", json!({ "title": title }));
        }
    }
}

/// The command line of a browser. Without developer mode the debugging port is random (`0`) and no origin is allowed.
/// With it, `dev_port` is the fixed loopback port Mini chose, and the one allowed origin is that port's own
/// (`http://127.0.0.1:<port>`, where Chrome serves its bundled DevTools frontend). Never a wildcard.
pub fn launch_args(user_data: &std::path::Path, store: Store, no_sandbox: bool, dev_port: Option<u16>) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "--headless=new".into(),
        format!("--remote-debugging-port={}", dev_port.unwrap_or(0)),
        "--remote-debugging-address=127.0.0.1".into(),
    ];
    // ponytail: one shared 2x backing surface supports both displays; streams are capped per page.
    // Headless macOS otherwise produces 1x frames even when page emulation requests 2x.
    if cfg!(target_os = "macos") {
        args.push("--force-device-scale-factor=2".into());
    }
    if let Some(port) = dev_port {
        args.push(format!("--remote-allow-origins={}", super::devmode::allowed_origin(port)));
    }
    args.extend([
        format!("--user-data-dir={}", user_data.display()),
        "--no-first-run".into(),
        "--no-default-browser-check".into(),
        "--disable-background-networking".into(),
        "--disable-component-update".into(),
        "--disable-sync".into(),
        "--disable-features=Translate,MediaRouter,OptimizationHints".into(),
        "--metrics-recording-only".into(),
        "--password-store=basic".into(),
        "--use-mock-keychain".into(),
        "--mute-audio".into(),
        "--window-size=1280,800".into(),
        // A page nobody is looking at in the browser's own window (all of them, here) must still render and be streamed:
        // on a Mac, Chrome throttles and pauses the pictures of windows it thinks are covered or in the background.
        "--disable-background-timer-throttling".into(),
        "--disable-backgrounding-occluded-windows".into(),
        "--disable-renderer-backgrounding".into(),
    ]);
    if store == Store::Private {
        args.push("--incognito".into());
    }
    // Chromium will not start its sandbox as root (containers). Only then is it turned off.
    if no_sandbox {
        args.insert(1, "--no-sandbox".into());
    }
    args.push("about:blank".into());
    args
}

/// The size of a JPEG in pixels, read from its start-of-frame marker. Only the first few KB of the base64 text are decoded.
pub fn jpeg_size(b64: &str) -> Option<(u32, u32)> {
    use base64::Engine;
    let head = &b64.as_bytes()[..b64.len().min(8192)];
    let head = &head[..head.len() - head.len() % 4];
    let b = base64::engine::general_purpose::STANDARD.decode(head).ok()?;
    if b.get(0..2)? != [0xFF, 0xD8] {
        return None;
    }
    let mut i = 2;
    while i + 4 <= b.len() {
        if b[i] != 0xFF {
            i += 1;
            continue;
        }
        let marker = b[i + 1];
        match marker {
            0xFF => i += 1,
            0xD8 | 0x01 | 0xD0..=0xD7 => i += 2,
            0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF => {
                let h = u16::from_be_bytes([*b.get(i + 5)?, *b.get(i + 6)?]) as u32;
                let w = u16::from_be_bytes([*b.get(i + 7)?, *b.get(i + 8)?]) as u32;
                return (w > 0 && h > 0).then_some((w, h));
            }
            _ => i += 2 + u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize,
        }
    }
    None
}

/// The numbers of a `webview.frame`: the picture's pixel size and its scale (pixels per CSS pixel). `device_*` are the page
/// size in CSS pixels from the frame's metadata, `asked` the scale the page was emulated at. When the picture cannot be read
/// (or the metadata is missing) the old numbers stand.
pub fn frame_geometry(b64: &str, device_w: Option<f64>, device_h: Option<f64>, asked: f64) -> (Value, Value, f64) {
    let css = |v: Option<f64>| v.filter(|v| v.is_finite() && *v >= 1.0);
    match (jpeg_size(b64), css(device_w), css(device_h)) {
        (Some((w, h)), Some(dw), _) => {
            let scale = ((w as f64 / dw) * 100.0).round() / 100.0;
            (json!(w), json!(h), if scale.is_finite() && (0.25..=8.0).contains(&scale) { scale } else { asked })
        }
        (Some((w, h)), None, _) => (json!(w), json!(h), asked),
        (None, dw, dh) => (dw.map(|v| json!(v)).unwrap_or(Value::Null), dh.map(|v| json!(v)).unwrap_or(Value::Null), asked),
    }
}

/// A free port on the loopback address, for a browser in developer mode.
fn free_loopback_port() -> MiniResult<u16> {
    let l = std::net::TcpListener::bind(("127.0.0.1", 0)).map_err(|e| MiniError::internal(format!("no free local port for the inspector: {e}")))?;
    l.local_addr().map(|a| a.port()).map_err(|e| MiniError::internal(e.to_string()))
}

fn metrics(size: (u32, u32), scale: f64) -> Value {
    json!({ "width": size.0, "height": size.1, "deviceScaleFactor": scale, "mobile": false })
}

fn needs_no_sandbox() -> bool {
    if std::env::var("MINI_ENGINE_NO_SANDBOX").is_ok_and(|v| v == "1") {
        return true;
    }
    #[cfg(unix)]
    {
        unsafe { libc::geteuid() == 0 }
    }
    #[cfg(not(unix))]
    false
}

fn num(e: &Value, k: &str) -> f64 {
    e.get(k).and_then(Value::as_f64).filter(|n| n.is_finite()).unwrap_or(0.0).clamp(-1e6, 1e6)
}

fn mods(e: &Value) -> u64 {
    e.get("modifiers").and_then(Value::as_u64).unwrap_or(0) & 0xF
}

fn button(e: &Value) -> &'static str {
    match e.get("button") {
        Some(Value::String(s)) => match s.as_str() {
            "left" => "left",
            "middle" => "middle",
            "right" => "right",
            "back" => "back",
            "forward" => "forward",
            _ => "none",
        },
        Some(Value::Number(n)) => match n.as_i64() {
            Some(0) => "left",
            Some(1) => "middle",
            Some(2) => "right",
            Some(3) => "back",
            Some(4) => "forward",
            _ => "none",
        },
        _ => "left",
    }
}

fn text_of(e: &Value, k: &str, max: usize) -> MiniResult<Option<String>> {
    match e.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.len() <= max => Ok(Some(s.clone())),
        Some(Value::String(_)) => Err(MiniError::invalid(format!("{k} is too long."))),
        Some(_) => Err(MiniError::invalid(format!("{k} must be a string."))),
    }
}

/// One `input` event → a CDP `Input.*` command (CONTRACT § 3.6):
/// * `{type:"mouse", action:"down"|"up"|"move", x, y, button?, buttons?, clickCount?, modifiers?}`
/// * `{type:"wheel", x, y, deltaX, deltaY, modifiers?}` (pixels)
/// * `{type:"key", action:"down"|"up"|"rawDown"|"char", key, code?, keyCode?, text?, modifiers?, repeat?}`
/// * `{type:"text", text}` (paste, committed IME text)
/// * `{type:"ime", text, selectionStart?, selectionEnd?, commit?}`
pub fn input_command(e: &Value) -> MiniResult<(&'static str, Value)> {
    let kind = e.get("type").and_then(Value::as_str).ok_or_else(|| MiniError::invalid("Each input event needs a type."))?;
    let action = e.get("action").and_then(Value::as_str).unwrap_or("");
    match kind {
        "mouse" => {
            let t = match action {
                "down" | "pressed" | "mousePressed" => "mousePressed",
                "up" | "released" | "mouseReleased" => "mouseReleased",
                "move" | "moved" | "mouseMoved" => "mouseMoved",
                _ => return Err(MiniError::invalid("mouse action must be down, up or move.")),
            };
            let moved = t == "mouseMoved";
            let click = e.get("clickCount").and_then(Value::as_u64).unwrap_or(if moved { 0 } else { 1 }).min(3);
            let btn = if moved && e.get("button").is_none() { "none" } else { button(e) };
            Ok((
                "Input.dispatchMouseEvent",
                json!({
                    "type": t, "x": num(e, "x"), "y": num(e, "y"), "modifiers": mods(e), "button": btn,
                    "buttons": e.get("buttons").and_then(Value::as_u64).unwrap_or(0) & 0x1F, "clickCount": click,
                }),
            ))
        }
        "wheel" => Ok((
            "Input.dispatchMouseEvent",
            json!({ "type": "mouseWheel", "x": num(e, "x"), "y": num(e, "y"), "deltaX": num(e, "deltaX"), "deltaY": num(e, "deltaY"), "modifiers": mods(e) }),
        )),
        "key" => {
            let key = text_of(e, "key", 64)?.unwrap_or_default();
            let code = text_of(e, "code", 64)?.unwrap_or_default();
            let vk = e.get("keyCode").and_then(Value::as_u64).unwrap_or(0).min(255);
            let m = mods(e);
            let mut text = text_of(e, "text", 64)?;
            let t = match action {
                "up" => "keyUp",
                "rawDown" => "rawKeyDown",
                "char" => "char",
                "down" | "" => {
                    // A printable key without Ctrl/Meta types its text; Enter types "\r".
                    if text.is_none() && key.chars().count() == 1 && m & (2 | 4) == 0 {
                        text = Some(key.clone());
                    }
                    if text.is_none() && key == "Enter" {
                        text = Some("\r".into());
                    }
                    if text.is_some() {
                        "keyDown"
                    } else {
                        "rawKeyDown"
                    }
                }
                _ => return Err(MiniError::invalid("key action must be down, up, rawDown or char.")),
            };
            let mut p = json!({
                "type": t, "modifiers": m, "key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk,
                "autoRepeat": e.get("repeat").and_then(Value::as_bool).unwrap_or(false),
            });
            if t != "keyUp" {
                if let Some(tx) = text {
                    p["text"] = json!(tx);
                    p["unmodifiedText"] = json!(tx);
                }
            }
            Ok(("Input.dispatchKeyEvent", p))
        }
        "text" => {
            let text = text_of(e, "text", 64 * 1024)?.ok_or_else(|| MiniError::invalid("text is required."))?;
            Ok(("Input.insertText", json!({ "text": text })))
        }
        "ime" => {
            let text = text_of(e, "text", 4096)?.unwrap_or_default();
            if e.get("commit").and_then(Value::as_bool).unwrap_or(false) {
                return Ok(("Input.insertText", json!({ "text": text })));
            }
            let len = text.encode_utf16().count() as u64;
            let start = e.get("selectionStart").and_then(Value::as_u64).unwrap_or(len).min(len);
            let end = e.get("selectionEnd").and_then(Value::as_u64).unwrap_or(start).clamp(start, len);
            Ok(("Input.imeSetComposition", json!({ "text": text, "selectionStart": start, "selectionEnd": end })))
        }
        other => Err(MiniError::invalid(format!("Unknown input type {other}."))),
    }
}

/// Fill a login into the page (port of the desktop's fill script). Secrets are embedded as
/// string literals and never echoed back.
pub fn fill_script(username: &str, password: &str) -> String {
    let js = |s: &str| serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into());
    format!(
        r#"(function(u,p){{
  function vis(el){{ return !!(el && (el.offsetWidth||el.offsetHeight||el.getClientRects().length)) && !el.disabled && !el.readOnly; }}
  function setv(el,v){{ var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'); if(d&&d.set){{d.set.call(el,v);}}else{{el.value=v;}}
    el.dispatchEvent(new Event('input',{{bubbles:true}})); el.dispatchEvent(new Event('change',{{bubbles:true}})); }}
  function kind(el){{ return (el.getAttribute('type')||'text').toLowerCase(); }}
  var a=document.activeElement, pw=null, user=null, inputs=Array.prototype.slice.call(document.querySelectorAll('input'));
  if(a&&a.tagName==='INPUT'&&kind(a)==='password'&&vis(a)) pw=a;
  if(!pw) pw=inputs.filter(function(i){{return kind(i)==='password'&&vis(i);}})[0]||null;
  var isUser=function(i){{ var k=kind(i); return (k==='text'||k==='email'||k==='tel'||k==='search')&&vis(i); }};
  if(a&&a.tagName==='INPUT'&&isUser(a)) user=a;
  if(!user){{ var pool=pw?inputs.filter(function(i){{return (!pw.form||i.form===pw.form)&&isUser(i)&&(i.compareDocumentPosition(pw)&Node.DOCUMENT_POSITION_FOLLOWING);}}):inputs.filter(function(i){{return isUser(i)&&/user|login|e-?mail|account|ident/i.test((i.name||'')+' '+(i.id||'')+' '+(i.getAttribute('autocomplete')||''));}});
    user=pw?(pool[pool.length-1]||null):(pool[0]||null); }}
  var r={{user:false,pass:false}}; if(user){{ setv(user,u); r.user=true; }} if(pw){{ setv(pw,p); r.pass=true; }}
  return r.user||r.pass;
}})({},{})"#,
        js(username),
        js(password)
    )
}

/// Bounds `{w, h}` (or `width`/`height`) → a viewport size in CSS px.
pub fn size_of(bounds: &Value) -> MiniResult<(u32, u32)> {
    let o = bounds.as_object().ok_or_else(|| MiniError::invalid("bounds must be an object {x, y, w, h}."))?;
    let get = |a: &str, b: &str| -> MiniResult<u32> {
        let v = o.get(a).or_else(|| o.get(b)).ok_or_else(|| MiniError::invalid(format!("bounds.{a} is required.")))?;
        let n = v.as_f64().filter(|n| n.is_finite()).ok_or_else(|| MiniError::invalid(format!("bounds.{a} must be a number.")))?;
        Ok(n.round().clamp(1.0, 8192.0) as u32)
    };
    Ok((get("w", "width")?, get("h", "height")?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_input_events() {
        let (m, p) = input_command(&json!({ "type": "mouse", "action": "down", "x": 10.4, "y": 20, "button": 0, "buttons": 1 })).unwrap();
        assert_eq!(m, "Input.dispatchMouseEvent");
        assert_eq!(p["type"], "mousePressed");
        assert_eq!(p["button"], "left");
        assert_eq!(p["clickCount"], 1);
        let (_, p) = input_command(&json!({ "type": "mouse", "action": "move", "x": 1, "y": 2 })).unwrap();
        assert_eq!(p["button"], "none");
        assert_eq!(p["clickCount"], 0);
        let (_, p) = input_command(&json!({ "type": "wheel", "x": 1, "y": 2, "deltaY": 120 })).unwrap();
        assert_eq!(p["type"], "mouseWheel");
        let (_, p) = input_command(&json!({ "type": "key", "action": "down", "key": "a", "code": "KeyA", "keyCode": 65 })).unwrap();
        assert_eq!(p["type"], "keyDown");
        assert_eq!(p["text"], "a");
        let (_, p) = input_command(&json!({ "type": "key", "action": "down", "key": "a", "modifiers": 2 })).unwrap();
        assert_eq!(p["type"], "rawKeyDown");
        let (_, p) = input_command(&json!({ "type": "key", "action": "down", "key": "Enter", "keyCode": 13 })).unwrap();
        assert_eq!(p["text"], "\r");
        let (m, _) = input_command(&json!({ "type": "text", "text": "hi" })).unwrap();
        assert_eq!(m, "Input.insertText");
        let (m, p) = input_command(&json!({ "type": "ime", "text": "日本", "selectionStart": 9 })).unwrap();
        assert_eq!(m, "Input.imeSetComposition");
        assert_eq!(p["selectionStart"], 2);
        let (m, _) = input_command(&json!({ "type": "ime", "text": "日本", "commit": true })).unwrap();
        assert_eq!(m, "Input.insertText");
        assert!(input_command(&json!({ "type": "mouse", "action": "fly" })).is_err());
        assert!(input_command(&json!({ "type": "raw", "method": "Browser.close" })).is_err());
    }

    #[test]
    fn mac_headless_uses_a_retina_backing_surface_for_every_store() {
        for store in [Store::Personal, Store::Private, Store::Agent] {
            let args = launch_args(std::path::Path::new("/p"), store, false, None);
            assert_eq!(args.iter().filter(|a| a.as_str() == "--force-device-scale-factor=2").count(), usize::from(cfg!(target_os = "macos")));
        }
    }

    #[test]
    fn launch_args_without_developer_mode_open_nothing() {
        let a = launch_args(std::path::Path::new("/p/personal"), Store::Personal, false, None);
        assert!(a.contains(&"--remote-debugging-port=0".to_string()));
        assert!(a.contains(&"--remote-debugging-address=127.0.0.1".to_string()));
        assert!(!a.iter().any(|x| x.contains("remote-allow-origins")), "{a:?}");
        assert!(a.contains(&"--user-data-dir=/p/personal".to_string()) && a.last().unwrap() == "about:blank");
        assert!(!a.contains(&"--no-sandbox".to_string()) && !a.contains(&"--incognito".to_string()));
        let p = launch_args(std::path::Path::new("/p/x"), Store::Private, true, None);
        assert!(p.contains(&"--incognito".to_string()));
        assert_eq!(p[1], "--no-sandbox");
    }

    #[test]
    fn mac_launch_arguments_keep_a_profile_path_with_spaces_whole_and_use_the_mac_safe_flags() {
        // Where a Mac keeps it: under "Application Support", with spaces, and the engine's own name has spaces too.
        let dir = std::path::Path::new("/Users/v/Library/Application Support/Mini/engines/dev.mini.engine.chromium/profiles/personal");
        let a = launch_args(dir, Store::Personal, false, None);
        let ud: Vec<&String> = a.iter().filter(|x| x.starts_with("--user-data-dir=")).collect();
        assert_eq!(ud.len(), 1, "one argument, not split at the spaces: {a:?}");
        assert_eq!(ud[0], "--user-data-dir=/Users/v/Library/Application Support/Mini/engines/dev.mini.engine.chromium/profiles/personal", "and not quoted either: Command passes it as it is");
        assert!(!a.iter().any(|x| x.contains('"') || x.contains('\'')), "no shell quoting in any argument: {a:?}");
        for flag in [
            "--headless=new", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
            // no Keychain prompt, no Keychain entry for the profile's passwords
            "--use-mock-keychain", "--password-store=basic",
            "--no-first-run", "--no-default-browser-check",
            // pictures keep coming for a window nobody sees
            "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
        ] {
            assert!(a.contains(&flag.to_string()), "{flag} missing from {a:?}");
        }
        // The sandbox stays on for a person (only root or MINI_ENGINE_NO_SANDBOX turn it off), and nothing is exposed beyond loopback.
        assert!(!a.contains(&"--no-sandbox".to_string()));
        assert!(!a.iter().any(|x| x.contains("remote-allow-origins")));
        assert_eq!(a.last().unwrap(), "about:blank");
    }

    /// A JPEG with only the markers that matter: SOI, APP0, SOF0 (height, width), EOI.
    fn tiny_jpeg(w: u16, h: u16) -> String {
        use base64::Engine;
        let mut b = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
        b.extend([0xFF, 0xC0, 0x00, 0x11, 8]);
        b.extend(h.to_be_bytes());
        b.extend(w.to_be_bytes());
        b.extend([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xFF, 0xD9]);
        base64::engine::general_purpose::STANDARD.encode(b)
    }

    #[test]
    fn frames_report_the_pictures_real_size_and_scale() {
        assert_eq!(jpeg_size(&tiny_jpeg(1600, 1000)), Some((1600, 1000)));
        assert_eq!(jpeg_size("not base64 at all!"), None);
        assert_eq!(jpeg_size("AAAA"), None);
        // A Retina Mac: the picture is twice the page's CSS size (metadata says 800x500) while the page was emulated at 2.
        let (w, h, s) = frame_geometry(&tiny_jpeg(1600, 1000), Some(800.0), Some(500.0), 2.0);
        assert_eq!((w, h, s), (json!(1600), json!(1000), 2.0));
        // Linux headless ignores the emulated scale for the picture: 800x500 at "scale 2" would have drawn a quarter of the
        // page and mapped every click wrong. Now the scale is what the picture is.
        let (w, h, s) = frame_geometry(&tiny_jpeg(800, 500), Some(800.0), Some(500.0), 2.0);
        assert_eq!((w, h, s), (json!(800), json!(500), 1.0));
        // Odd sizes round to two decimals; nonsense falls back to what was asked for.
        assert_eq!(frame_geometry(&tiny_jpeg(1203, 700), Some(802.0), Some(466.0), 1.0).2, 1.5);
        assert_eq!(frame_geometry(&tiny_jpeg(9000, 10), Some(1.0), Some(1.0), 1.0).2, 1.0);
        // No readable picture: the metadata's numbers, as before.
        assert_eq!(frame_geometry("", Some(800.0), Some(500.0), 2.0), (json!(800.0), json!(500.0), 2.0));
        assert_eq!(frame_geometry(&tiny_jpeg(640, 480), None, None, 2.0), (json!(640), json!(480), 2.0));
    }

    #[test]
    fn launch_args_in_developer_mode_allow_exactly_the_browsers_own_origin() {
        for port in [1u16, 9222, 43211, 65535] {
            let a = launch_args(std::path::Path::new("/p/personal"), Store::Agent, false, Some(port));
            assert!(a.contains(&format!("--remote-debugging-port={port}")));
            assert!(a.contains(&"--remote-debugging-address=127.0.0.1".to_string()), "loopback only");
            let origins: Vec<&String> = a.iter().filter(|x| x.contains("remote-allow-origins")).collect();
            assert_eq!(origins, [&format!("--remote-allow-origins=http://127.0.0.1:{port}")]);
            assert!(!a.iter().any(|x| x.contains('*')), "never a wildcard: {a:?}");
        }
        // the flags differ only by the two port-related ones, so toggling really changes the process
        let on = launch_args(std::path::Path::new("/p"), Store::Personal, false, Some(5000));
        let off = launch_args(std::path::Path::new("/p"), Store::Personal, false, None);
        assert_eq!(on.len(), off.len() + 1);
    }

    #[test]
    fn free_ports_are_real_loopback_ports() {
        let p = free_loopback_port().unwrap();
        assert!(p > 0);
    }

    #[test]
    fn sizes_are_clamped() {
        assert_eq!(size_of(&json!({ "x": 0, "y": 0, "w": 800.4, "h": 0 })).unwrap(), (800, 1));
        assert_eq!(size_of(&json!({ "width": 1e9, "height": 10 })).unwrap(), (8192, 10));
        assert!(size_of(&json!({ "w": "x", "h": 1 })).is_err());
    }

    #[test]
    fn fill_script_embeds_values_as_literals() {
        let s = fill_script("a\"b", "</script>");
        assert!(s.contains(r#""a\"b""#));
        assert!(s.ends_with(r#"})("a\"b","</script>")"#));
    }
}
