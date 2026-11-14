//! Chromium automation, pure part 4: what the host keeps for each page besides the engine (prompts, isolated
//! worlds, the frame sessions of out-of-process iframes, the logs) and the permission plumbing.

use super::autolog::{ConsoleEntry, NetEntry, NetTracker, Ring};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;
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
}

#[derive(Debug, Clone)]
pub struct CtxInfo {
    pub origin: String,
    pub frame_id: String,
    pub isolated: bool,
}

#[derive(Default)]
struct St {
    next: u64,
    prompts: HashMap<String, Prompt>,
    children: HashMap<String, Child>,
    /// `(session, frame)` → the isolated world running the page agent.
    worlds: HashMap<(String, String), World>,
    ctxs: HashMap<(String, i64), CtxInfo>,
    /// Page-agent document tag → frame id (to route a ref).
    routes: HashMap<String, String>,
    /// Main-frame navigations that started (for `navigated`).
    nav_started: u64,
    once_grants: Vec<(String, String, String)>,
    last_error_event: Option<Instant>,
}

pub struct PageAuto {
    st: Mutex<St>,
    console: Mutex<Ring<ConsoleEntry>>,
    network: Mutex<Ring<NetEntry>>,
    tracker: Mutex<NetTracker>,
    /// Woken when a dialog opens: input waiting for the page must stop waiting (the page is blocked).
    pub signal: tokio::sync::Notify,
    /// Names of the permission hook's binding and answer function in the page.
    pub bind: String,
    pub done: String,
}

impl PageAuto {
    pub fn new(nonce: &str) -> PageAuto {
        PageAuto {
            st: Mutex::new(St::default()),
            console: Mutex::new(Ring::default()),
            network: Mutex::new(Ring::default()),
            tracker: Mutex::new(NetTracker::default()),
            signal: tokio::sync::Notify::new(),
            bind: format!("__mp_{nonce}"),
            done: format!("__md_{nonce}"),
        }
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
        let mut ring = self.network.lock().unwrap();
        for e in done {
            ring.push(e);
        }
    }
    pub fn network_read(&self, since: Option<u64>, limit: usize, now: i64) -> (Vec<(u64, NetEntry)>, u64) {
        let done = self.tracker.lock().unwrap().flush_answered(now);
        {
            let mut ring = self.network.lock().unwrap();
            for e in done {
                ring.push(e);
            }
        }
        self.network.lock().unwrap().read(since, limit, |_| true)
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
    pub fn dialog_open(&self) -> bool {
        self.st.lock().unwrap().prompts.values().any(|p| p.kind == PromptKind::Dialog)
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
        self.st.lock().unwrap().worlds.insert((session.to_string(), frame.to_string()), World { ctx });
    }
    /// A frame got a new document: its world and contexts are gone.
    pub fn forget_frame(&self, frame: &str) {
        let mut st = self.st.lock().unwrap();
        st.worlds.retain(|(_, f), _| f != frame);
        st.ctxs.retain(|_, c| c.frame_id != frame);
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
    pub fn add_ctx(&self, session: &str, ctx: i64, info: CtxInfo) {
        self.st.lock().unwrap().ctxs.insert((session.to_string(), ctx), info);
    }
    pub fn ctx(&self, session: &str, ctx: i64) -> Option<CtxInfo> {
        self.st.lock().unwrap().ctxs.get(&(session.to_string(), ctx)).cloned()
    }
    pub fn has_frame(&self,frame:&str)->bool {
        self.st.lock().unwrap().ctxs.values().any(|c|c.frame_id==frame)
    }
    pub fn page_contexts(&self) -> Vec<(String,i64)> {
        self.st.lock().unwrap().ctxs.iter().filter(|(_,c)|!c.isolated).map(|((session,id),_)|(session.clone(),*id)).collect()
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
    pub fn nav_started(&self) -> u64 {
        self.st.lock().unwrap().nav_started
    }
    pub fn bump_nav(&self) {
        self.st.lock().unwrap().nav_started += 1;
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

    #[test]
    fn worlds_follow_documents() {
        let a = PageAuto::new("n");
        a.set_world("", "F", 4);
        a.add_ctx("", 4, CtxInfo { origin: "http://a".into(), frame_id: "F".into(), isolated: true });
        assert_eq!(a.world("", "F").unwrap().ctx, 4);
        a.forget_frame("F");
        assert!(a.world("", "F").is_none() && a.ctx("", 4).is_none());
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
}
