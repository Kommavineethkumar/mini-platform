//! Chromium automation, pure part 4: what the host keeps for each page besides the engine (prompts, isolated
//! worlds, the frame sessions of out-of-process iframes, the logs) and the permission plumbing.

use super::autolog::{ConsoleEntry, NetEntry, NetTracker, Ring};
use super::sites::SiteCounts;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PromptKind {
    Dialog,
    Permission,
    Auth,
    FileChooser,
}

fn backstop_override() -> Option<u64> {
    static V: std::sync::OnceLock<Option<u64>> = std::sync::OnceLock::new();
    *V.get_or_init(|| std::env::var("MINI_PROMPT_BACKSTOP_MS").ok().and_then(|v| v.parse::<u64>().ok()).filter(|v| (200..=60_000).contains(v)))
}

/// The longest a prompt can be kept alive by `holdPrompt`, counted from when it was raised (CONTRACT § 3.1.1).
pub const MAX_HOLD: Duration = Duration::from_secs(30 * 60);

/// When a prompt raised at `created` expires if it is held at `now`: one backstop from now, never later than
/// `MAX_HOLD` after it was raised.
pub fn held_until(created: Instant, now: Instant, kind: PromptKind) -> Instant {
    (now + kind.timeout()).min(created + MAX_HOLD)
}

impl PromptKind {
    /// Unanswered after this long a prompt gets its safe answer (CONTRACT § 3.1.1).
    pub fn timeout(self) -> Duration {
        // `MINI_PROMPT_BACKSTOP_MS` (tests and tools only) replaces the 60 s of dialogs and permissions; sign-in and
        // file requests get twice that, as in the contract.
        let base_ms = backstop_override().unwrap_or(60_000);
        Duration::from_millis(match self {
            PromptKind::Dialog | PromptKind::Permission => base_ms,
            PromptKind::Auth | PromptKind::FileChooser => base_ms * 2,
        })
    }
    pub fn event(self) -> &'static str {
        match self {
            PromptKind::Dialog => "dialog",
            PromptKind::Permission => "permission",
            PromptKind::Auth => "authRequest",
            PromptKind::FileChooser => "fileChooser",
        }
    }
    pub fn of_op(op: &str) -> Option<PromptKind> {
        Some(match op {
            "answerDialog" => PromptKind::Dialog,
            "answerPermission" => PromptKind::Permission,
            "answerAuth" => PromptKind::Auth,
            "answerFileChooser" => PromptKind::FileChooser,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone)]
pub struct Prompt {
    pub kind: PromptKind,
    /// The CDP session the browser asked on (the answer goes back on it).
    pub session: String,
    /// Whatever finishing the prompt needs (backend node id, origin, hook id …).
    pub extra: Value,
    /// When it was raised, and when it gets its safe answer (moved later by `holdPrompt`, up to `MAX_HOLD`).
    pub created: Instant,
    pub deadline: Instant,
}

/// Why `take` failed.
#[derive(Debug, PartialEq, Eq)]
pub enum Untaken {
    NotFound,
    WrongKind(PromptKind),
}

/// An out-of-process iframe the page attached.
#[derive(Debug, Clone)]
pub struct Child {
    pub frame_id: String,
    /// The frame that holds the iframe (the browser's `parentFrameId`).
    pub parent: Option<String>,
}

#[derive(Debug, Clone, Copy)]
pub struct World {
    pub ctx: i64,
    /// The frame's document epoch when the world was recorded (see [`CtxInfo::epoch`]).
    epoch: u64,
}

#[derive(Debug, Clone)]
pub struct CtxInfo {
    pub origin: String,
    pub frame_id: String,
    /// The page agent's isolated world.
    pub isolated: bool,
    /// The frame's main-world context (`auxData.isDefault`): the one the page's own scripts run in.
    pub default: bool,
    /// Which document of its frame the context belongs to, set by [`PageAuto::add_ctx`]: each new main-world context
    /// starts a new epoch. The browser may report a document's contexts *before* the `Page.frameNavigated` that commits
    /// it, so a navigation forgets only contexts of earlier epochs, never the new document's.
    pub epoch: u64,
}

#[derive(Default)]
struct St {
    next: u64,
    prompts: HashMap<String, Prompt>,
    children: HashMap<String, Child>,
    /// `(session, frame)` → the isolated world running the page agent.
    worlds: HashMap<(String, String), World>,
    ctxs: HashMap<(String, i64), CtxInfo>,
    /// Frame id → its current document epoch (bumped by each new main-world context of the frame).
    epochs: HashMap<String, u64>,
    /// Page-agent document tag → frame id (to route a ref).
    routes: HashMap<String, String>,
    /// Main-frame navigations that started (for `navigated`).
    nav_started: u64,
    once_grants: Vec<(String, String, String)>,
    last_error_event: Option<Instant>,
    /// The pending wait's `watch`: which world's notices count, and until when.
    watch: Option<WatchArm>,
    last_dom_event: Option<Instant>,
    /// Visible hands: the `(session, frame)` whose overlay asked for presses on the agent's cursor.
    grab: Option<(String, String)>,
    last_grab_event: Option<Instant>,
    /// Gathered highlights: the `(session, frame)` whose marks asked for presses.
    mark_press: Option<(String, String)>,
    last_mark_event: Option<Instant>,
}

/// An armed `watch` (CONTRACT § 3.1.1): notices count only from the page agent's world of this frame.
#[derive(Debug, Clone)]
struct WatchArm {
    session: String,
    frame: String,
    until: Instant,
}

/// Least time between two `domChanged` events of one page (the page side holds 50 ms; this is the host's own cap).
pub const DOM_EVENT_GAP: Duration = Duration::from_millis(40);
/// Least time between two `overlayGrab` events of one page (a press is one event).
pub const GRAB_EVENT_GAP: Duration = Duration::from_millis(300);
/// How many failed documents a page remembers (its frames' too) until the main frame puts one's error page up.
const DOC_FAILURES_KEPT: usize = 8;
/// Longest `watch` lease (the page agent caps it the same way).
pub const WATCH_MAX: Duration = Duration::from_secs(120);

/// An in-flight page change ([`PageAuto::begin_mutation`]); dropping it settles the change and wakes the waiters.
pub struct MutationMark(Arc<PageAuto>);

impl Drop for MutationMark {
    fn drop(&mut self) {
        self.0.mutations.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
        self.0.signal.notify_waiters();
    }
}

pub struct PageAuto {
    st: Mutex<St>,
    console: Mutex<Ring<ConsoleEntry>>,
    network: Mutex<Ring<NetEntry>>,
    tracker: Mutex<NetTracker>,
    /// X-ray: the other origins this page's current document sent requests to (`origins`).
    sites: Mutex<SiteCounts>,
    /// Look again: what the current top document's response said about keeping a copy (`docCache`).
    doc: Mutex<super::sites::DocCache>,
    /// Documents that did not arrive, by loader, with Chrome's word for why: the latest few ([`PageAuto::doc_failed`]).
    doc_failures: Mutex<std::collections::VecDeque<(String, String)>>,
    /// Woken when a prompt opens (a dialog or a login prompt) and when an in-flight page change settles. Waiters
    /// recheck what they wait for: a wake-up says only that something may have changed.
    pub signal: tokio::sync::Notify,
    /// Page changes the agent issued (`scriptInput`, `focus`, …) whose answer has not come back yet: one paused inside
    /// a page handler (an `onfocus` alert) resumes, and keeps changing the page, once the dialog is answered.
    mutations: std::sync::atomic::AtomicUsize,
    /// The person's last right-click in the page: when, and whether the page took it for a menu of its own.
    menu: Mutex<Option<(Instant, bool)>>,
    /// Addresses the host asked this page to open; the newest one is in charge of it ([`PageAuto::ask_nav`]).
    asked: std::sync::atomic::AtomicU64,
    /// Pictures being taken of the page while nobody looks at it (chromium/agentops.rs `FramesForCapture`).
    pub captures: std::sync::atomic::AtomicUsize,
    /// Names of the permission hook's binding and answer function in the page.
    pub bind: String,
    pub done: String,
    /// The `watch` notice channel: a binding exposed only to the page agent's isolated world (never to page script),
    /// and the DOM event the agent's observer dispatches, which a forwarder in that world turns into a binding call.
    /// The event name is its own secret, not derived from the nonce (page script can see [`PageAuto::bind`]); a
    /// forged event only costs one extra check of a pending wait.
    pub watch_bind: String,
    pub watch_event: String,
}

/// How long a right-click's notice is waited for, and how much earlier than the question it may have come.
const MENU_WAIT: Duration = Duration::from_millis(120);
const MENU_BEFORE: Duration = Duration::from_millis(400);

/// The hook's word on a right-click (`{"m": true}`: the page took it), or `None` for any other payload.
pub fn parse_menu_notice(payload: &str) -> Option<bool> {
    match payload {
        r#"{"m":true}"# => Some(true),
        r#"{"m":false}"# => Some(false),
        _ => None,
    }
}

impl PageAuto {
    pub fn new(nonce: &str) -> PageAuto {
        PageAuto {
            st: Mutex::new(St::default()),
            console: Mutex::new(Ring::default()),
            network: Mutex::new(Ring::default()),
            tracker: Mutex::new(NetTracker::default()),
            sites: Mutex::new(SiteCounts::default()),
            doc: Mutex::new(super::sites::DocCache::default()),
            doc_failures: Mutex::default(),
            signal: tokio::sync::Notify::new(),
            mutations: std::sync::atomic::AtomicUsize::new(0),
            menu: Mutex::new(None),
            asked: std::sync::atomic::AtomicU64::new(0),
            captures: std::sync::atomic::AtomicUsize::new(0),
            bind: format!("__mp_{nonce}"),
            done: format!("__md_{nonce}"),
            watch_bind: format!("__mw_{nonce}"),
            watch_event: crate::state::random_token("__me"),
        }
    }

    // ---- the page's own right-click menu
    /// The page-world hook says a right-click is over, and whether the page took it.
    pub fn menu_notice(&self, taken: bool, now: Instant) {
        *self.menu.lock().unwrap() = Some((now, taken));
        self.signal.notify_waiters();
    }

    /// Whether the page took the right-click made just before `asked`. Its notice can come before or after the question, so it is
    /// waited for a moment ([`MENU_WAIT`]); without one (a frame of another process, a page that stopped) the page took nothing.
    pub async fn menu_taken(&self, asked: Instant) -> bool {
        let until = asked + MENU_WAIT;
        loop {
            let woken = self.signal.notified();
            tokio::pin!(woken);
            woken.as_mut().enable();
            {
                let mut menu = self.menu.lock().unwrap();
                if menu.is_some_and(|(at, _)| at + MENU_BEFORE >= asked) {
                    return menu.take().is_some_and(|(_, taken)| taken);
                }
            }
            if tokio::time::timeout_at(until.into(), woken).await.is_err() {
                return false;
            }
        }
    }

    // ---- watch (DOM-change notices of a pending wait)
    /// Arm (`Some((session, frame, lease))`, the lease capped at [`WATCH_MAX`]) or disarm (`None`) the page's
    /// DOM-change notices.
    pub fn watch(&self, arm: Option<(&str, &str, Duration)>, now: Instant) {
        self.st.lock().unwrap().watch = arm.map(|(session, frame, lease)| WatchArm { session: session.into(), frame: frame.into(), until: now + lease.min(WATCH_MAX) });
    }

    /// The `(session, frame)` whose page agent is armed, while the lease runs.
    pub fn watched(&self, now: Instant) -> Option<(String, String)> {
        let st = self.st.lock().unwrap();
        st.watch.as_ref().filter(|w| now < w.until).map(|w| (w.session.clone(), w.frame.clone()))
    }

    /// Main-frame navigation: the armed document is gone, and so are its notices.
    pub fn disarm_frame(&self, frame: &str) {
        let mut st = self.st.lock().unwrap();
        if st.watch.as_ref().is_some_and(|w| w.frame == frame) {
            st.watch = None;
        }
    }

    /// A notice came from world `ctx` of `session`: whether to send a `domChanged` event. Only while armed, only from
    /// the armed frame's current page-agent world, and at most once per [`DOM_EVENT_GAP`]; anything else is dropped.
    pub fn dom_notice(&self, session: &str, ctx: i64, now: Instant) -> bool {
        let mut st = self.st.lock().unwrap();
        let Some(w) = st.watch.as_ref() else { return false };
        if now >= w.until {
            st.watch = None;
            return false;
        }
        let from_armed = w.session == session && st.worlds.get(&(w.session.clone(), w.frame.clone())).is_some_and(|x| x.ctx == ctx);
        let emit = from_armed && st.last_dom_event.is_none_or(|t| now.duration_since(t) >= DOM_EVENT_GAP);
        if emit {
            st.last_dom_event = Some(now);
        }
        emit
    }

    // ---- Visible hands (presses on the agent's cursor)
    /// The overlay of `(session, frame)` asked for presses on the cursor (`Some`), or stopped asking or went (`None`).
    pub fn set_grab(&self, arm: Option<(&str, &str)>) {
        self.st.lock().unwrap().grab = arm.map(|(s, f)| (s.to_string(), f.to_string()));
    }

    /// A press notice came from world `ctx` of `session`: whether to send an `overlayGrab` event. Only while the overlay
    /// asks for presses, only from that frame's current page-agent world, at most one per [`GRAB_EVENT_GAP`]; one press
    /// is answered once (the overlay must ask again).
    pub fn grab_notice(&self, session: &str, ctx: i64, now: Instant) -> bool {
        let mut st = self.st.lock().unwrap();
        let Some((s, f)) = st.grab.clone() else { return false };
        let from_armed = s == session && st.worlds.get(&(s.clone(), f.clone())).is_some_and(|x| x.ctx == ctx);
        let emit = from_armed && st.last_grab_event.is_none_or(|t| now.duration_since(t) >= GRAB_EVENT_GAP);
        if emit {
            st.last_grab_event = Some(now);
            st.grab = None;
        }
        emit
    }

    /// The marks of `(session, frame)` asked for presses (`Some`), or were set without them or cleared (`None`).
    pub fn set_mark_press(&self, arm: Option<(&str, &str)>) {
        self.st.lock().unwrap().mark_press = arm.map(|(s, f)| (s.to_string(), f.to_string()));
    }

    /// A mark-press notice came from world `ctx` of `session`: whether to send a `marksPressed` event. Only while the
    /// marks ask for presses, only from that frame's current page-agent world, at most one per [`GRAB_EVENT_GAP`]. The
    /// marks stay pressable (unlike the cursor, which must ask again).
    pub fn mark_notice(&self, session: &str, ctx: i64, now: Instant) -> bool {
        let mut st = self.st.lock().unwrap();
        let Some((s, f)) = st.mark_press.clone() else { return false };
        let from_armed = s == session && st.worlds.get(&(s.clone(), f.clone())).is_some_and(|x| x.ctx == ctx);
        let emit = from_armed && st.last_mark_event.is_none_or(|t| now.duration_since(t) >= GRAB_EVENT_GAP);
        if emit {
            st.last_mark_event = Some(now);
        }
        emit
    }

    // ---- logs
    pub fn push_console(&self, e: ConsoleEntry, now: Instant) -> (u64, bool) {
        let error = e.level == "error";
        let seq = self.console.lock().unwrap().push(e);
        let mut st = self.st.lock().unwrap();
        let emit = error && st.last_error_event.is_none_or(|t| now.duration_since(t) >= Duration::from_secs(1));
        if emit {
            st.last_error_event = Some(now);
        }
        (seq, emit)
    }
    pub fn console_read(&self, since: Option<u64>, limit: usize, levels: &[String]) -> (Vec<(u64, ConsoleEntry)>, u64) {
        self.console.lock().unwrap().read(since, limit, |e| levels.is_empty() || levels.iter().any(|l| l == e.level))
    }
    pub fn network_event(&self, session: &str, method: &str, p: &Value, now: i64) {
        let done = self.tracker.lock().unwrap().event(session, method, p, now);
        self.push_finished(done);
    }
    pub fn network_read(&self, since: Option<u64>, limit: usize, now: i64) -> (Vec<(u64, NetEntry)>, u64) {
        let done = self.tracker.lock().unwrap().flush_answered(now);
        self.push_finished(done);
        self.network.lock().unwrap().read(since, limit, |_| true)
    }
    fn push_finished(&self, done: Vec<NetEntry>) {
        if done.is_empty() {
            return;
        }
        let mut sites = self.sites.lock().unwrap();
        let mut ring = self.network.lock().unwrap();
        for e in done {
            sites.note(&e.url, e.kind, e.failed);
            ring.push(e);
        }
    }

    // ---- X-ray
    /// The main frame committed a new document at `url`: its other origins are counted afresh.
    pub fn sites_start(&self, url: &str, now: i64) {
        self.sites.lock().unwrap().start(url, now);
    }
    /// The `origins` result (CONTRACT § 3.1.1); requests answered but still reading are counted first.
    pub fn sites_read(&self, now: i64) -> Value {
        let done = self.tracker.lock().unwrap().flush_answered(now);
        self.push_finished(done);
        self.sites.lock().unwrap().result(true)
    }

    /// A document response arrived (any frame; only the one the main frame commits is kept as the page's).
    pub fn doc_response(&self, loader: &str, cache_control: Option<&str>) {
        self.doc.lock().unwrap().response(loader, cache_control);
    }
    /// The main frame committed the document of `loader`.
    pub fn doc_commit(&self, loader: Option<&str>) {
        self.doc.lock().unwrap().commit(loader);
    }
    /// The document of `loader` did not arrive, and `why` (`net::ERR_…`).
    pub fn doc_failed(&self, loader: &str, why: &str) {
        let mut failures = self.doc_failures.lock().unwrap();
        failures.retain(|(l, _)| l != loader);
        if failures.len() >= DOC_FAILURES_KEPT {
            failures.pop_front();
        }
        failures.push_back((loader.to_string(), why.to_string()));
    }
    /// Why the document of `loader` did not arrive, when Chrome said so. Asked once, by the error page that took its place.
    pub fn doc_failure(&self, loader: Option<&str>) -> Option<String> {
        let mut failures = self.doc_failures.lock().unwrap();
        let at = failures.iter().position(|(l, _)| Some(l.as_str()) == loader)?;
        failures.remove(at).map(|(_, why)| why)
    }
    /// The `docCache` result (CONTRACT § 3.1.1).
    pub fn doc_cache_read(&self) -> Value {
        let top = self.sites.lock().unwrap().top().map(str::to_string);
        super::sites::doc_cache_result(top.as_deref(), self.doc.lock().unwrap().current())
    }

    /// The current document's origin and the hosts it and the other origins it reached have (X-ray, "Stored about you").
    pub fn sites_hosts(&self) -> (Option<String>, Vec<String>) {
        let s = self.sites.lock().unwrap();
        (s.top().map(str::to_string), s.hosts())
    }

    // ---- prompts
    pub fn add_prompt(&self, kind: PromptKind, session: &str, extra: Value) -> String {
        let mut st = self.st.lock().unwrap();
        st.next += 1;
        let id = format!("rq_{}_{}", st.next, &self.bind[self.bind.len().saturating_sub(4)..]);
        let now = Instant::now();
        st.prompts.insert(id.clone(), Prompt { kind, session: session.to_string(), extra, created: now, deadline: now + kind.timeout() });
        id
    }
    /// `holdPrompt`: push the prompt's backstop one full period past `now` (never past `MAX_HOLD` after it was
    /// raised). `None` when the prompt is gone. Returns the new deadline.
    pub fn hold_prompt(&self, id: &str, now: Instant) -> Option<Instant> {
        let mut st = self.st.lock().unwrap();
        let p = st.prompts.get_mut(id)?;
        p.deadline = p.deadline.max(held_until(p.created, now, p.kind));
        Some(p.deadline)
    }
    pub fn prompt_deadline(&self, id: &str) -> Option<Instant> {
        self.st.lock().unwrap().prompts.get(id).map(|p| p.deadline)
    }
    /// Take the prompt if its time has come (the expiry task).
    pub fn take_if_due(&self, id: &str, now: Instant) -> Option<Prompt> {
        let mut st = self.st.lock().unwrap();
        if st.prompts.get(id)?.deadline > now {
            return None;
        }
        st.prompts.remove(id)
    }
    pub fn take_prompt(&self, id: &str, kind: PromptKind) -> Result<Prompt, Untaken> {
        let mut st = self.st.lock().unwrap();
        match st.prompts.get(id) {
            None => Err(Untaken::NotFound),
            Some(p) if p.kind != kind => Err(Untaken::WrongKind(p.kind)),
            Some(_) => Ok(st.prompts.remove(id).expect("just seen")),
        }
    }
    /// Take a prompt whatever its kind (timeouts, page closing).
    pub fn take_any(&self, id: &str) -> Option<Prompt> {
        self.st.lock().unwrap().prompts.remove(id)
    }
    pub fn take_all(&self) -> Vec<(String, Prompt)> {
        self.st.lock().unwrap().prompts.drain().collect()
    }
    /// Count a page change as in flight until the returned mark is dropped (when its answer came back).
    pub fn begin_mutation(self: &Arc<Self>) -> MutationMark {
        self.mutations.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        MutationMark(self.clone())
    }
    pub fn mutations_in_flight(&self) -> usize {
        self.mutations.load(std::sync::atomic::Ordering::SeqCst)
    }
    pub fn dialog_open(&self) -> bool {
        self.st.lock().unwrap().prompts.values().any(|p| p.kind == PromptKind::Dialog)
    }
    /// Whether a dialog or a sign-in prompt waits for someone.
    pub fn prompt_open(&self) -> bool {
        self.dialog_open() || self.pending_of(PromptKind::Auth) > 0
    }
    /// The dialog prompt open on `session`, if any (it closed by itself).
    pub fn take_dialog_of(&self, session: &str) -> Option<String> {
        let mut st = self.st.lock().unwrap();
        let id = st.prompts.iter().find(|(_, p)| p.kind == PromptKind::Dialog && p.session == session).map(|(k, _)| k.clone())?;
        st.prompts.remove(&id);
        Some(id)
    }
    pub fn pending_of(&self, kind: PromptKind) -> usize {
        self.st.lock().unwrap().prompts.values().filter(|p| p.kind == kind).count()
    }

    // ---- sessions of out-of-process frames
    pub fn add_child(&self, session: &str, frame_id: &str, parent: Option<&str>) {
        self.st.lock().unwrap().children.insert(session.to_string(), Child { frame_id: frame_id.to_string(), parent: parent.map(String::from) });
    }
    pub fn remove_child(&self, session: &str) {
        let mut st = self.st.lock().unwrap();
        st.children.remove(session);
        st.worlds.retain(|(s, _), _| s != session);
        st.ctxs.retain(|(s, _), _| s != session);
    }
    pub fn has_child(&self, session: &str) -> bool {
        self.st.lock().unwrap().children.contains_key(session)
    }
    pub fn children(&self) -> Vec<(String, Child)> {
        let mut v: Vec<(String, Child)> = self.st.lock().unwrap().children.iter().map(|(k, c)| (k.clone(), c.clone())).collect();
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v
    }

    // ---- isolated worlds and contexts
    pub fn world(&self, session: &str, frame: &str) -> Option<World> {
        self.st.lock().unwrap().worlds.get(&(session.to_string(), frame.to_string())).copied()
    }
    pub fn set_world(&self, session: &str, frame: &str, ctx: i64) {
        let mut st = self.st.lock().unwrap();
        let epoch = st.epochs.get(frame).copied().unwrap_or(0);
        st.worlds.insert((session.to_string(), frame.to_string()), World { ctx, epoch });
    }
    /// A frame committed a new document (`Page.frameNavigated`): the worlds and contexts of its earlier documents are
    /// gone. The new document's main-world context may already have been reported (Chromium sends
    /// `Runtime.executionContextCreated` before `Page.frameNavigated`), and it started the current epoch, so it and
    /// anything recorded since are kept. A navigation reported before its context changes nothing here: the old
    /// document's contexts go with their `executionContextDestroyed`, or when the new main-world context supersedes them.
    pub fn forget_frame(&self, frame: &str) {
        let mut st = self.st.lock().unwrap();
        let current = st.epochs.get(frame).copied().unwrap_or(0);
        st.worlds.retain(|(_, f), w| f != frame || w.epoch >= current);
        st.ctxs.retain(|_, c| c.frame_id != frame || c.epoch >= current);
    }
    pub fn forget_ctx(&self, session: &str, ctx: i64) {
        let mut st = self.st.lock().unwrap();
        st.worlds.retain(|(s, _), w| !(s == session && w.ctx == ctx));
        st.ctxs.remove(&(session.to_string(), ctx));
    }
    pub fn forget_session_ctxs(&self, session: &str) {
        let mut st = self.st.lock().unwrap();
        st.worlds.retain(|(s, _), _| s != session);
        st.ctxs.retain(|(s, _), _| s != session);
    }
    /// Track a context the browser reported. A frame has one live main-world context: a new one starts a new document
    /// epoch and supersedes the frame's earlier main-world contexts (in any session: a frame that changed process
    /// reports its new context on the new session), whose destruction may be reported late or not at all.
    pub fn add_ctx(&self, session: &str, ctx: i64, mut info: CtxInfo) {
        let mut st = self.st.lock().unwrap();
        let epoch = st.epochs.entry(info.frame_id.clone()).or_insert(0);
        if info.default && !info.isolated {
            *epoch += 1;
            let frame = info.frame_id.clone();
            st.ctxs.retain(|_, c| !(c.frame_id == frame && c.default && !c.isolated));
        }
        info.epoch = st.epochs[&info.frame_id];
        st.ctxs.insert((session.to_string(), ctx), info);
    }
    pub fn ctx(&self, session: &str, ctx: i64) -> Option<CtxInfo> {
        self.st.lock().unwrap().ctxs.get(&(session.to_string(), ctx)).cloned()
    }
    pub fn has_frame(&self,frame:&str)->bool {
        self.st.lock().unwrap().ctxs.values().any(|c|c.frame_id==frame)
    }
    /// The live main-world context of `frame` (in whichever session runs it: a frame that changed process moves), if
    /// the browser has reported it. The newest document's, should an older one not be forgotten yet.
    pub fn frame_main_ctx(&self, frame: &str) -> Option<(String, i64)> {
        self.st.lock().unwrap().ctxs.iter()
            .filter(|(_, c)| c.frame_id == frame && c.default && !c.isolated)
            .max_by_key(|((_, id), c)| (c.epoch, *id))
            .map(|((session, id), _)| (session.clone(), *id))
    }
    /// The live main-world contexts (one per frame document), sorted for a stable command order.
    pub fn page_contexts(&self) -> Vec<(String,i64)> {
        let mut v: Vec<(String, i64)> = self.st.lock().unwrap().ctxs.iter().filter(|(_, c)| c.default && !c.isolated).map(|((session, id), _)| (session.clone(), *id)).collect();
        v.sort();
        v
    }
    pub fn cached_worlds(&self) -> Vec<(String, String, World)> {
        self.st.lock().unwrap().worlds.iter().map(|((s, f), w)| (s.clone(), f.clone(), *w)).collect()
    }

    // ---- refs
    pub fn set_route(&self, tag: &str, frame: &str) {
        let mut st = self.st.lock().unwrap();
        if st.routes.len() > 512 {
            st.routes.clear();
        }
        st.routes.insert(tag.to_string(), frame.to_string());
    }
    pub fn route(&self, tag: &str) -> Option<String> {
        self.st.lock().unwrap().routes.get(tag).cloned()
    }

    // ---- navigation counter
    /// The host asks this page to open an address: the number of that ask.
    pub fn ask_nav(&self) -> u64 {
        self.asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1
    }
    /// Whether no later address was asked for since `ask`.
    pub fn nav_in_charge(&self, ask: u64) -> bool {
        self.asked.load(std::sync::atomic::Ordering::SeqCst) == ask
    }
    pub fn nav_started(&self) -> u64 {
        self.st.lock().unwrap().nav_started
    }
    pub fn bump_nav(&self) {
        self.st.lock().unwrap().nav_started += 1;
        self.signal.notify_waiters();
    }

    // ---- one-time permission grants (revoked when the page leaves the origin)
    pub fn add_once(&self, origin: &str, embedding: &str, perm: &str) {
        let mut st = self.st.lock().unwrap();
        let t = (origin.to_string(), embedding.to_string(), perm.to_string());
        if !st.once_grants.contains(&t) {
            st.once_grants.push(t);
        }
    }
    pub fn take_once(&self) -> Vec<(String, String, String)> {
        std::mem::take(&mut self.st.lock().unwrap().once_grants)
    }
}

// ------------------------------------------------------------------------------------------ permissions

/// Contract name → the name `Browser.setPermission` takes.
pub const PERMISSIONS: &[(&str, &str)] = &[
    ("camera", "camera"),
    ("microphone", "microphone"),
    ("geolocation", "geolocation"),
    ("notifications", "notifications"),
    ("clipboard-read", "clipboard-read"),
    ("midi", "midi"),
    ("screen", "display-capture"),
];

pub fn cdp_permission(name: &str) -> Option<(&'static str, &'static str)> {
    PERMISSIONS.iter().find(|(n, _)| *n == name).copied()
}

/// `https://Host:443/x` → `https://host`; only http(s) origins count.
pub fn normalize_origin(origin: &str) -> Option<String> {
    let (scheme, rest) = origin.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority).to_ascii_lowercase();
    if authority.is_empty() {
        return None;
    }
    let authority = authority.strip_suffix(if scheme == "https" { ":443" } else { ":80" }).unwrap_or(&authority).to_string();
    Some(format!("{scheme}://{authority}"))
}

/// The hook's message through the binding: `{i: id, p: permission}`.
pub fn parse_binding(payload: &str) -> Option<(String, &'static str)> {
    if payload.len() > 200 {
        return None;
    }
    let v: Value = serde_json::from_str(payload).ok()?;
    let id = v["i"].as_str().filter(|i| !i.is_empty() && i.len() <= 40 && i.chars().all(|c| c.is_ascii_alphanumeric()))?;
    let p = v["p"].as_str()?;
    PERMISSIONS.iter().find(|(n, _)| *n == p).map(|(n, _)| (id.to_string(), *n))
}

/// Page-world script, run at document start in every frame. A powerful API waits until the host has answered
/// the person (it sets the browser's permission for the origin), then runs for real, so the page sees the
/// browser's own result: the API works after an allow and fails the way the browser fails after a deny.
const HOOK: &str = r#"(function () {
  var B = '__BIND__', D = '__DONE__';
  var send = globalThis[B];
  if (typeof send !== 'function') return;
  try { delete globalThis[B]; } catch (e) { /* kept */ }
  var waiting = Object.create(null), n = 0;
  try {
    Object.defineProperty(globalThis, D, { value: function (id) { var r = waiting[id]; if (r) { delete waiting[id]; r(); } }, configurable: true });
  } catch (e) { return; }
  // A right-click, once every listener has had it: whether the page took it for a menu of its own (`parse_menu_notice`).
  var later = setTimeout.bind(globalThis);
  addEventListener('contextmenu', function (e) {
    if (e.isTrusted) later(function () { try { send(e.defaultPrevented ? '{"m":true}' : '{"m":false}'); } catch (x) { /* the page is going */ } }, 0);
  }, true);
  function ask(p) {
    return new Promise(function (res) {
      var id = (++n) + 'x' + Math.random().toString(36).slice(2, 8);
      waiting[id] = res;
      try { send(JSON.stringify({ i: id, p: p })); } catch (e) { delete waiting[id]; res(); }
    });
  }
  function seq(list) { return list.reduce(function (pr, p) { return pr.then(function () { return ask(p); }); }, Promise.resolve()); }
  function put(obj, name, fn) { try { Object.defineProperty(obj, name, { value: fn, writable: true, configurable: true }); } catch (e) { /* ignore */ } }
  function wrap(obj, name, perms) {
    var o = obj && obj[name];
    if (typeof o !== 'function') return;
    put(obj, name, function () {
      var self = this, a = arguments, list = typeof perms === 'function' ? perms.apply(null, a) : perms;
      return seq(list).then(function () { return o.apply(self, a); });
    });
  }
  function wrapSync(obj, name, perm) {
    var o = obj && obj[name];
    if (typeof o !== 'function') return;
    put(obj, name, function () { var self = this, a = arguments; ask(perm).then(function () { o.apply(self, a); }); });
  }
  if (typeof Geolocation === 'function') {
    wrapSync(Geolocation.prototype, 'getCurrentPosition', 'geolocation');
    var watch = Geolocation.prototype.watchPosition, clear = Geolocation.prototype.clearWatch, ids = Object.create(null), next = 0;
    if (typeof watch === 'function') {
      put(Geolocation.prototype, 'watchPosition', function () {
        var self = this, a = arguments, mine = ++next, cancelled = false;
        ids[mine] = function () { cancelled = true; };
        ask('geolocation').then(function () { if (!cancelled) ids[mine] = watch.apply(self, a); });
        return mine;
      });
      put(Geolocation.prototype, 'clearWatch', function (id) {
        var real = ids[id]; delete ids[id];
        if (typeof real === 'function') real(); else if (real !== undefined) clear.call(this, real);
      });
    }
  }
  if (typeof MediaDevices === 'function') {
    wrap(MediaDevices.prototype, 'getUserMedia', function (c) { var l = []; if (c && c.video) l.push('camera'); if (c && c.audio) l.push('microphone'); return l; });
    wrap(MediaDevices.prototype, 'getDisplayMedia', ['screen']);
  }
  if (typeof Notification === 'function') wrap(Notification, 'requestPermission', ['notifications']);
  if (typeof Clipboard === 'function') { wrap(Clipboard.prototype, 'readText', ['clipboard-read']); wrap(Clipboard.prototype, 'read', ['clipboard-read']); }
  if (typeof Navigator === 'function') wrap(Navigator.prototype, 'requestMIDIAccess', ['midi']);
})();"#;

pub fn permission_hook_js(bind: &str, done: &str) -> String {
    HOOK.replace("__BIND__", bind).replace("__DONE__", done)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn prompts_are_taken_once_and_by_kind() {
        let a = PageAuto::new("abcdef123456");
        let id = a.add_prompt(PromptKind::Dialog, "s1", json!({}));
        assert!(a.dialog_open());
        assert_eq!(a.take_prompt(&id, PromptKind::Auth).unwrap_err(), Untaken::WrongKind(PromptKind::Dialog));
        assert!(a.dialog_open(), "a wrong kind leaves it pending");
        assert_eq!(a.take_prompt(&id, PromptKind::Dialog).unwrap().session, "s1");
        assert_eq!(a.take_prompt(&id, PromptKind::Dialog).unwrap_err(), Untaken::NotFound);
        assert!(!a.dialog_open());
        let id2 = a.add_prompt(PromptKind::Dialog, "s2", json!({}));
        assert_ne!(id, id2);
        assert_eq!(a.take_dialog_of("s2"), Some(id2));
        assert_eq!(PromptKind::Auth.timeout().as_secs(), 120);
        assert_eq!(PromptKind::of_op("answerPermission"), Some(PromptKind::Permission));
    }

    #[test]
    fn a_held_prompt_outlives_its_backstop_but_not_thirty_minutes() {
        let a = PageAuto::new("abcdef123456");
        let id = a.add_prompt(PromptKind::Permission, "s", json!({}));
        let t0 = Instant::now();
        let first = a.prompt_deadline(&id).unwrap();
        assert!(a.take_if_due(&id, t0).is_none(), "not due yet");
        // Held 50 s in: due one period after that, not after the original 60 s.
        let held = a.hold_prompt(&id, t0 + Duration::from_secs(50)).unwrap();
        assert!(held >= first + Duration::from_secs(49), "moved a period past the hold");
        assert!(a.take_if_due(&id, first + Duration::from_secs(5)).is_none(), "the original backstop no longer applies");
        // Holds never shorten, and never pass 30 minutes from creation.
        assert_eq!(a.hold_prompt(&id, t0).unwrap(), held);
        let far = a.hold_prompt(&id, t0 + Duration::from_secs(29 * 60 + 50)).unwrap();
        assert!(far <= first + MAX_HOLD, "capped");
        assert!(a.take_if_due(&id, far).is_some());
        assert!(a.hold_prompt(&id, t0).is_none(), "gone");
        assert_eq!(held_until(t0, t0 + Duration::from_secs(3600), PromptKind::Auth), t0 + MAX_HOLD);
    }

    #[tokio::test]
    async fn a_right_click_the_page_took_is_known_whichever_comes_first() {
        let a = PageAuto::new("abcdef123456");
        assert!(!a.menu_taken(Instant::now()).await, "no notice: the page took nothing");
        a.menu_notice(true, Instant::now());
        assert!(a.menu_taken(Instant::now()).await, "before the question");
        assert!(!a.menu_taken(Instant::now()).await, "one notice answers once");
        let (taken, ()) = tokio::join!(a.menu_taken(Instant::now()), async { a.menu_notice(true, Instant::now()) });
        assert!(taken, "after it");
        a.menu_notice(false, Instant::now());
        assert!(!a.menu_taken(Instant::now()).await);
        a.menu_notice(true, Instant::now());
        assert!(!a.menu_taken(Instant::now() + Duration::from_secs(2)).await, "an old one says nothing about this one");
        assert_eq!([r#"{"m":true}"#, r#"{"m":false}"#, r#"{"m":1}"#, r#"{"i":"a","p":"midi"}"#].map(parse_menu_notice), [Some(true), Some(false), None, None]);
    }

    fn ctx_info(frame: &str, isolated: bool, default: bool) -> CtxInfo {
        CtxInfo { origin: "http://a".into(), frame_id: frame.into(), isolated, default, epoch: 0 }
    }

    #[test]
    fn a_context_created_before_its_frame_navigated_survives_the_navigation() {
        let a = PageAuto::new("n");
        a.add_ctx("s", 1, ctx_info("F", false, true));
        a.add_ctx("s", 2, ctx_info("G", false, true));
        // Navigation of F: the new document's context (3) is reported, then the old one's destruction, then the commit.
        a.add_ctx("s", 3, ctx_info("F", false, true));
        assert!(a.ctx("s", 1).is_none(), "superseded by the frame's new main-world context");
        a.forget_ctx("s", 1);
        a.forget_frame("F");
        assert_eq!(a.page_contexts(), vec![("s".to_string(), 2), ("s".to_string(), 3)]);
        // A navigation reported before its context leaves the live ones alone; the new context then supersedes.
        a.forget_frame("G");
        assert!(a.ctx("s", 2).is_some());
        a.add_ctx("s", 4, ctx_info("G", false, true));
        assert_eq!(a.page_contexts(), vec![("s".to_string(), 3), ("s".to_string(), 4)]);
        // A frame that moved process reports its context on another session: the old session's is superseded too.
        a.add_ctx("child", 1, ctx_info("G", false, true));
        assert_eq!(a.page_contexts(), vec![("child".to_string(), 1), ("s".to_string(), 3)]);
        // Non-default, non-agent worlds (extensions, other tools) are not page contexts.
        a.add_ctx("s", 9, ctx_info("F", false, false));
        assert!(!a.page_contexts().contains(&("s".to_string(), 9)));
        assert!(a.ctx("s", 3).is_some(), "an extra world does not supersede the main world");
    }

    #[test]
    fn worlds_follow_documents() {
        let a = PageAuto::new("n");
        a.set_world("", "F", 4);
        a.add_ctx("", 4, ctx_info("F", true, false));
        assert_eq!(a.world("", "F").unwrap().ctx, 4);
        // The next document's main-world context is reported before its navigation: the old world goes, it stays.
        a.add_ctx("", 5, ctx_info("F", false, true));
        a.forget_frame("F");
        assert!(a.world("", "F").is_none() && a.ctx("", 4).is_none());
        assert_eq!(a.page_contexts(), vec![("".to_string(), 5)]);
        a.set_world("c", "G", 7);
        a.forget_ctx("c", 7);
        assert!(a.world("c", "G").is_none());
        a.add_child("c", "G", Some("T"));
        a.set_world("c", "G", 8);
        a.remove_child("c");
        assert!(a.world("c", "G").is_none() && !a.has_child("c"));
    }

    #[test]
    fn console_errors_raise_one_event_a_second() {
        let a = PageAuto::new("n");
        let e = |l: &'static str| ConsoleEntry { level: l, text: "x".into(), source: None, line: None, ts: 0 };
        let t0 = Instant::now();
        assert_eq!(a.push_console(e("error"), t0), (1, true));
        assert_eq!(a.push_console(e("error"), t0 + Duration::from_millis(200)), (2, false));
        assert_eq!(a.push_console(e("log"), t0 + Duration::from_secs(3)), (3, false));
        assert_eq!(a.push_console(e("error"), t0 + Duration::from_secs(3)), (4, true));
        let (rows, next) = a.console_read(None, 10, &["error".to_string()]);
        assert_eq!((rows.len(), next), (3, 4));
    }

    #[test]
    fn origins_and_bindings() {
        assert_eq!(normalize_origin("HTTPS://Example.com:443/a?b"), Some("https://example.com".into()));
        assert_eq!(normalize_origin("http://localhost:8080"), Some("http://localhost:8080".into()));
        assert_eq!(normalize_origin("null"), None);
        assert_eq!(normalize_origin("file:///x"), None);
        assert_eq!(parse_binding(r#"{"i":"1xabc","p":"camera"}"#), Some(("1xabc".into(), "camera")));
        assert_eq!(parse_binding(r#"{"i":"1x","p":"root"}"#), None);
        assert_eq!(parse_binding(r#"{"i":"a b","p":"midi"}"#), None);
        assert_eq!(parse_binding("not json"), None);
        assert_eq!(cdp_permission("screen"), Some(("screen", "display-capture")));
    }

    #[test]
    fn the_hook_carries_its_own_names() {
        let js = permission_hook_js("__mp_x", "__md_x");
        assert!(js.contains("'__mp_x'") && js.contains("'__md_x'") && !js.contains("__BIND__") && !js.contains("__DONE__"));
    }

    #[test]
    fn dom_notices_need_an_armed_watch_from_the_current_world() {
        let a = PageAuto::new("abcdef123456");
        let t0 = Instant::now();
        a.set_world("s1", "main", 7);
        assert!(!a.dom_notice("s1", 7, t0), "nothing armed: dropped");
        a.watch(Some(("s1", "main", Duration::from_secs(5))), t0);
        assert_eq!(a.watched(t0), Some(("s1".into(), "main".into())));
        assert!(!a.dom_notice("s2", 7, t0), "another session");
        assert!(!a.dom_notice("s1", 8, t0), "another world (page script or a stale document)");
        assert!(a.dom_notice("s1", 7, t0), "the first notice goes out at once");
        a.set_world("s1", "main", 9);
        assert!(!a.dom_notice("s1", 7, t0 + DOM_EVENT_GAP), "the old world after the agent's world was made again");
        assert!(a.dom_notice("s1", 9, t0 + DOM_EVENT_GAP));
    }

    #[test]
    fn a_press_on_the_cursor_counts_only_from_the_asking_world_and_once() {
        let a = PageAuto::new("abcdef123456");
        let t0 = Instant::now();
        a.set_world("s1", "main", 7);
        assert!(!a.grab_notice("s1", 7, t0), "the overlay did not ask for presses: dropped");
        a.set_grab(Some(("s1", "main")));
        assert!(!a.grab_notice("s2", 7, t0), "another session");
        assert!(!a.grab_notice("s1", 8, t0), "another world");
        assert!(a.grab_notice("s1", 7, t0));
        assert!(!a.grab_notice("s1", 7, t0 + GRAB_EVENT_GAP), "answered once: the overlay asks again for the next");
        a.set_grab(Some(("s1", "main")));
        assert!(!a.grab_notice("s1", 7, t0 + Duration::from_millis(10)), "inside the gap");
        assert!(a.grab_notice("s1", 7, t0 + GRAB_EVENT_GAP));
        a.set_grab(Some(("s1", "main")));
        a.set_grab(None);
        assert!(!a.grab_notice("s1", 7, t0 + Duration::from_secs(5)), "stopped asking");
    }

    #[test]
    fn dom_notices_are_coalesced() {
        let a = PageAuto::new("abcdef123456");
        let t0 = Instant::now();
        a.set_world("s1", "main", 7);
        a.watch(Some(("s1", "main", Duration::from_secs(5))), t0);
        assert!(a.dom_notice("s1", 7, t0));
        assert!(!a.dom_notice("s1", 7, t0 + Duration::from_millis(1)));
        assert!(!a.dom_notice("s1", 7, t0 + DOM_EVENT_GAP - Duration::from_millis(1)));
        assert!(a.dom_notice("s1", 7, t0 + DOM_EVENT_GAP));
        let sent = (0..100).filter(|i| a.dom_notice("s1", 7, t0 + DOM_EVENT_GAP + Duration::from_millis(*i))).count();
        assert_eq!(sent, 2, "100 ms of notices after one at the gap: at 40 and 80 ms only");
    }

    #[test]
    fn x_ray_counts_the_page_s_finished_requests_to_other_origins_per_document() {
        let a = PageAuto::new("n");
        let req = |id: &str, url: &str, ty: &str| {
            a.network_event("s1", "Network.requestWillBeSent", &json!({ "requestId": id, "request": { "url": url, "method": "GET" }, "type": ty, "timestamp": 1.0 }), 0);
            a.network_event("s1", "Network.loadingFinished", &json!({ "requestId": id, "timestamp": 1.1 }), 0);
        };
        a.sites_start("https://news.test/a", 5);
        req("1", "https://news.test/app.js", "Script");
        req("2", "https://ads.test/px", "Image");
        a.network_event("s1", "Network.requestWillBeSent", &json!({ "requestId": "3", "request": { "url": "https://ads.test/tag.js", "method": "GET" }, "type": "Script", "timestamp": 1.0 }), 0);
        a.network_event("s1", "Network.loadingFailed", &json!({ "requestId": "3", "timestamp": 1.2, "errorText": "net::ERR_BLOCKED_BY_CLIENT" }), 0);
        let v = a.sites_read(10);
        assert_eq!(v["top"], "https://news.test");
        assert_eq!(v["origins"], json!([{ "origin": "https://ads.test", "count": 2, "failed": 1, "kinds": ["image", "script"] }]));
        let (rows, _) = a.network_read(None, 10, 10);
        assert_eq!(rows.len(), 3, "the network log still gets every request");
        a.sites_start("https://other.test/", 20);
        assert_eq!(a.sites_read(21)["origins"], json!([]));
    }

    #[test]
    fn a_watch_disarms_on_zero_lease_end_and_navigation() {
        let a = PageAuto::new("abcdef123456");
        let t0 = Instant::now();
        a.set_world("s1", "main", 7);
        a.watch(Some(("s1", "main", Duration::from_secs(5))), t0);
        a.watch(None, t0);
        assert_eq!(a.watched(t0), None);
        assert!(!a.dom_notice("s1", 7, t0), "watch(0) disarms");

        a.watch(Some(("s1", "main", Duration::from_secs(1))), t0);
        assert!(a.watched(t0 + Duration::from_millis(999)).is_some());
        assert_eq!(a.watched(t0 + Duration::from_secs(1)), None);
        assert!(!a.dom_notice("s1", 7, t0 + Duration::from_secs(1)), "the lease ran out");
        assert!(!a.dom_notice("s1", 7, t0), "and a lapsed arm is cleared, not revived");

        a.watch(Some(("s1", "main", Duration::from_secs(5))), t0);
        a.disarm_frame("other");
        assert!(a.watched(t0).is_some(), "another frame's navigation leaves it armed");
        a.disarm_frame("main");
        assert_eq!(a.watched(t0), None);
        assert!(!a.dom_notice("s1", 7, t0), "navigation disarms");
    }

    #[test]
    fn a_watch_lease_is_capped_and_extendable() {
        let a = PageAuto::new("abcdef123456");
        let t0 = Instant::now();
        a.watch(Some(("s1", "main", Duration::from_secs(3600))), t0);
        assert!(a.watched(t0 + WATCH_MAX - Duration::from_millis(1)).is_some());
        assert_eq!(a.watched(t0 + WATCH_MAX), None);
        a.watch(Some(("s1", "main", Duration::from_secs(1))), t0);
        let t1 = t0 + Duration::from_millis(900);
        a.watch(Some(("s1", "main", Duration::from_secs(1))), t1);
        assert!(a.watched(t0 + Duration::from_millis(1500)).is_some(), "arming again extends the lease");
    }

    #[test]
    fn watch_names_are_per_page_secrets() {
        let (a, b) = (PageAuto::new("n1"), PageAuto::new("n2"));
        assert_ne!(a.watch_bind, b.watch_bind);
        assert_ne!(a.watch_event, b.watch_event);
        assert!(!a.watch_event.contains("n1"), "the event name is not derived from the nonce");
    }
}
