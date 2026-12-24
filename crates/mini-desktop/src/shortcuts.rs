//! System-wide shortcuts (CR IS1, docs/research/hyper-key.md): the shell asks for one with
//! `{type:"shortcut.register", name:"voice", accelerator:"Control+Alt+Shift+Super+KeyM"}`; the desktop registers it with the
//! operating system, calls `window.__MINI_SHELL__.shortcut(name, "down" | "up")` on the key going down and coming up (so
//! hold-to-talk works from any application), and answers with `shortcutResult({name, ok, reason?})`.
//! `globalShortcuts({supported, reason?})` says whether any of it can work in this session.
//!
//! Backends: the `global-hotkey` crate on macOS (Carbon), Windows (RegisterHotKey with release polling) and X11 (XGrabKey), and the
//! `org.freedesktop.portal.GlobalShortcuts` portal on Wayland, where an X grab silently never fires for other applications.
//! There is no real Hyper modifier: "Hyper" is Control+Alt+Shift+Super held together, and this module treats it as such.
//!
//! Everything but the two backends is plain data and runs in the unit tests on every platform.

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

/// Modifiers and one physical key (a `KeyboardEvent.code`), as parsed from the shell's native accelerator.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Accel {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub meta: bool,
    pub code: String,
}

impl Accel {
    /// `Control+Alt+Shift+Super+KeyM` (only the modifiers that are on).
    pub fn native(&self) -> String {
        [self.ctrl.then_some("Control"), self.alt.then_some("Alt"), self.shift.then_some("Shift"), self.meta.then_some("Super"), Some(self.code.as_str())]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join("+")
    }
    fn mods(&self) -> usize {
        [self.ctrl, self.alt, self.shift, self.meta].iter().filter(|m| **m).count()
    }
}

fn is_fkey(code: &str) -> bool {
    code.strip_prefix('F').and_then(|n| n.parse::<u8>().ok()).is_some_and(|n| (1..=24).contains(&n)) && !code.starts_with("F0")
}

fn known_code(code: &str) -> bool {
    let b = code.as_bytes();
    if code.len() == 4 && code.starts_with("Key") && b[3].is_ascii_uppercase() {
        return true;
    }
    if code.len() == 6 && code.starts_with("Digit") && b[5].is_ascii_digit() {
        return true;
    }
    if is_fkey(code) {
        return true;
    }
    if let Some(rest) = code.strip_prefix("Numpad") {
        return !rest.is_empty() && rest.len() <= 12 && rest.bytes().all(|c| c.is_ascii_alphanumeric());
    }
    matches!(
        code,
        "Space" | "Enter" | "Tab" | "Backspace" | "Escape" | "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Minus" | "Equal" | "BracketLeft" | "BracketRight" | "Backslash" | "Semicolon" | "Quote" | "Comma" | "Period" | "Slash" | "Backquote" | "Home" | "End" | "PageUp" | "PageDown" | "Insert" | "Delete"
    )
}

/// Parse the native form the shell sends: `+`-separated modifiers (`Control`, `Alt`, `Shift`, `Super`; the usual aliases are read
/// too) and then one physical key code. Never a letter: `KeyM`, not `m`.
pub fn parse_accelerator(s: &str) -> Result<Accel, String> {
    if s.is_empty() || s.len() > 64 {
        return Err("That is not a shortcut.".into());
    }
    let parts: Vec<&str> = s.split('+').map(str::trim).collect();
    if parts.iter().any(|p| p.is_empty()) {
        return Err("That is not a shortcut.".into());
    }
    let (key, mods) = parts.split_last().expect("not empty");
    let mut a = Accel { ctrl: false, alt: false, shift: false, meta: false, code: String::new() };
    for m in mods {
        match m.to_ascii_lowercase().as_str() {
            "control" | "ctrl" => a.ctrl = true,
            "alt" | "option" | "opt" => a.alt = true,
            "shift" => a.shift = true,
            "super" | "meta" | "cmd" | "command" | "win" | "windows" => a.meta = true,
            _ => return Err(format!("{m} is not a modifier key.")),
        }
    }
    if !known_code(key) {
        return Err(format!("{key} is not a key Mini can use for a shortcut."));
    }
    a.code = (*key).to_string();
    Ok(a)
}

/// The operating system; the shared enum, under the name this module has always used.
pub use mini_host::os::Os as Platform;

/// Windows opens Microsoft 365 for Ctrl+Alt+Shift+Win plus one of these keys (docs/research/hyper-key.md).
const OFFICE_KEYS: [&str; 10] = ["KeyW", "KeyT", "KeyY", "KeyO", "KeyP", "KeyD", "KeyL", "KeyX", "KeyN", "Space"];

/// Why this shortcut can never be registered here, in a sentence for the person; None when it may be tried.
pub fn refusal(a: &Accel, platform: Platform) -> Option<String> {
    if a.mods() == 0 && !is_fkey(&a.code) {
        return Some("Add a modifier key (Ctrl, Alt, Shift or the system key). A shortcut without one would swallow typing in every other application.".into());
    }
    if platform == Platform::Windows && a.code == "F12" {
        return Some("Windows keeps F12 for debuggers. Choose another key.".into());
    }
    if platform == Platform::Windows && a.mods() == 4 && OFFICE_KEYS.contains(&a.code.as_str()) {
        return Some("Windows uses that combination to open Microsoft 365. Choose another key.".into());
    }
    None
}

/// What the person is told when the operating system itself would not take the shortcut.
pub fn os_refusal(detail: &str) -> String {
    let d = detail.trim();
    if d.is_empty() {
        "Another application already uses that shortcut.".into()
    } else {
        format!("The system would not register that shortcut ({d}). Another application may use it.")
    }
}

fn valid_name(name: &str) -> bool {
    let mut c = name.chars();
    c.next().is_some_and(|f| f.is_ascii_lowercase()) && name.len() <= 32 && c.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

// ----------------------------------------------------------------------------------------------- session and notes

/// Can system-wide shortcuts work in this session, and if not, why (told to the person, who still has the in-window shortcut).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Support {
    pub supported: bool,
    pub reason: Option<String>,
}

impl Support {
    pub fn yes() -> Support {
        Support { supported: true, reason: None }
    }
    pub fn no(reason: impl Into<String>) -> Support {
        Support { supported: false, reason: Some(reason.into()) }
    }
    /// The argument of `__MINI_SHELL__.globalShortcuts`.
    pub fn json(&self) -> Value {
        match &self.reason {
            Some(r) if !self.supported => json!({ "supported": false, "reason": r }),
            _ => json!({ "supported": self.supported }),
        }
    }
}

/// How a Linux session takes global shortcuts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Session {
    X11,
    Wayland,
    None,
}

/// Wayland versus X11, from the environment (`env` is `std::env::var` in the app; a table in the tests). A Wayland session with
/// XWayland has `DISPLAY` too, but X grabs only see keys typed into X windows there, so Wayland wins.
pub fn linux_session(env: &dyn Fn(&str) -> Option<String>) -> Session {
    let set = |k: &str| env(k).is_some_and(|v| !v.is_empty());
    let kind = env("XDG_SESSION_TYPE").unwrap_or_default().to_ascii_lowercase();
    if kind == "wayland" || (set("WAYLAND_DISPLAY") && kind != "x11") {
        Session::Wayland
    } else if set("DISPLAY") {
        Session::X11
    } else {
        Session::None
    }
}

/// What the backend tells the app loop (it lives on the main thread; backends run elsewhere too).
#[derive(Debug, Clone, PartialEq)]
pub enum Note {
    Fired { name: String, down: bool },
    /// The answer to a register, `{name, ok, reason?}`.
    Result(Value),
    /// The session turned out to support (or not support) system-wide shortcuts.
    Status(Support),
}
pub type Emit = Arc<dyn Fn(Note) + Send + Sync>;
/// A backend's answer to one registration.
pub type Done = Box<dyn FnOnce(Result<(), String>) + Send>;

pub trait Backend {
    /// Register `a` for `name`, replacing the name's earlier shortcut once the new one is taken (a failure leaves the old one).
    fn register(&mut self, name: &str, a: &Accel, done: Done);
    fn unregister(&mut self, name: &str);
}

// ----------------------------------------------------------------------------------------------- the registry

#[derive(Default)]
struct Inner {
    table: HashMap<String, Accel>,
    held: HashSet<String>,
}

pub struct Shortcuts {
    platform: Platform,
    support: Support,
    pending: bool,
    backend: Option<Box<dyn Backend>>,
    inner: Arc<Mutex<Inner>>,
    emit: Emit,
}

impl Shortcuts {
    pub fn with_backend(platform: Platform, support: Support, backend: Option<Box<dyn Backend>>, emit: Emit) -> Shortcuts {
        Shortcuts { platform, support, pending: false, backend, inner: Arc::default(), emit }
    }

    /// The right backend for this session.
    pub fn for_session(emit: Emit) -> Shortcuts {
        let platform = Platform::current();
        #[cfg(target_os = "linux")]
        {
            match linux_session(&|k| std::env::var(k).ok()) {
                Session::Wayland => {
                    // The portal's answer arrives later (`Note::Status`); until then the session counts as able.
                    let b = portal::Portal::start(emit.clone());
                    let mut shortcuts = Shortcuts::with_backend(platform, Support::yes(), Some(Box::new(b)), emit);
                    shortcuts.pending = true;
                    return shortcuts;
                }
                Session::None => return Shortcuts::with_backend(platform, Support::no("There is no graphical display for a system-wide shortcut."), None, emit),
                Session::X11 => {
                    if let Some(why) = x11_unreachable() {
                        return Shortcuts::with_backend(platform, Support::no(why), None, emit);
                    }
                }
            }
        }
        match Hotkeys::new(emit.clone()) {
            Ok(h) => Shortcuts::with_backend(platform, Support::yes(), Some(Box::new(h)), emit),
            Err(e) => Shortcuts::with_backend(platform, Support::no(format!("System-wide shortcuts are not available here ({e}).")), None, emit),
        }
    }

    pub fn support(&self) -> &Support {
        &self.support
    }
    pub(crate) fn pending(&self) -> bool {
        self.pending
    }
    pub fn set_support(&mut self, s: Support) {
        self.pending = false;
        self.support = s;
    }

    /// The registered shortcut of `name`.
    pub fn get(&self, name: &str) -> Option<Accel> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).table.get(name).cloned()
    }

    /// `shortcut.register`: the answer goes out as a `Note::Result` (now, or when the backend has one).
    pub fn register(&mut self, name: &str, accelerator: &str) {
        let emit = self.emit.clone();
        let answer = move |r: Result<(), String>, name: &str| {
            let v = match r {
                Ok(()) => json!({ "name": name, "ok": true }),
                Err(reason) => json!({ "name": name, "ok": false, "reason": reason }),
            };
            emit(Note::Result(v));
        };
        if !valid_name(name) {
            return answer(Err("That shortcut has no valid name.".into()), name);
        }
        if !self.support.supported {
            return answer(Err(self.support.reason.clone().unwrap_or_else(|| "System-wide shortcuts do not work in this session.".into())), name);
        }
        let a = match parse_accelerator(accelerator) {
            Ok(a) => a,
            Err(e) => return answer(Err(e), name),
        };
        if let Some(why) = refusal(&a, self.platform) {
            return answer(Err(why), name);
        }
        let (other, same) = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            (inner.table.iter().find(|(n, x)| n.as_str() != name && **x == a).map(|(n, _)| n.clone()), inner.table.get(name) == Some(&a))
        };
        if let Some(other) = other {
            return answer(Err(format!("Mini already uses that shortcut for {other}.")), name);
        }
        if same {
            return answer(Ok(()), name);
        }
        let Some(backend) = self.backend.as_mut() else {
            return answer(Err("System-wide shortcuts are not available here.".into()), name);
        };
        let inner = self.inner.clone();
        let (n, accel) = (name.to_string(), a.clone());
        let emit = self.emit.clone();
        backend.register(
            name,
            &a,
            Box::new(move |r| {
                if r.is_ok() {
                    inner.lock().unwrap_or_else(|e| e.into_inner()).table.insert(n.clone(), accel);
                }
                let v = match r {
                    Ok(()) => json!({ "name": n, "ok": true }),
                    Err(reason) => json!({ "name": n, "ok": false, "reason": reason }),
                };
                emit(Note::Result(v));
            }),
        );
    }

    pub fn unregister(&mut self, name: &str) {
        let had = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.held.remove(name);
            inner.table.remove(name).is_some()
        };
        if had {
            if let Some(b) = self.backend.as_mut() {
                b.unregister(name);
            }
        }
    }

    /// A key event from the backend: the phase to hand the shell, or None for a repeat (Windows repeats presses while held), a
    /// release without a press, or a name that is no longer registered.
    pub fn fire(&self, name: &str, down: bool) -> Option<&'static str> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if !inner.table.contains_key(name) {
            return None;
        }
        if down {
            inner.held.insert(name.to_string()).then_some("down")
        } else {
            inner.held.remove(name).then_some("up")
        }
    }
}

// ----------------------------------------------------------------------------------------------- global-hotkey (macOS, Windows, X11)

use global_hotkey::hotkey::HotKey;
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
use std::str::FromStr;

/// `global-hotkey`: Carbon on macOS, RegisterHotKey on Windows (the crate polls for the release), XGrabKey on X11. Created on the main
/// thread, where macOS and Windows deliver the events.
pub struct Hotkeys {
    manager: GlobalHotKeyManager,
    keys: HashMap<String, HotKey>,
    ids: Arc<Mutex<HashMap<u32, String>>>,
}

impl Hotkeys {
    pub fn new(emit: Emit) -> Result<Hotkeys, String> {
        let manager = GlobalHotKeyManager::new().map_err(|e| e.to_string())?;
        let ids: Arc<Mutex<HashMap<u32, String>>> = Arc::default();
        let map = ids.clone();
        GlobalHotKeyEvent::set_event_handler(Some(move |e: GlobalHotKeyEvent| {
            let name = map.lock().unwrap_or_else(|x| x.into_inner()).get(&e.id).cloned();
            if let Some(name) = name {
                emit(Note::Fired { name, down: e.state == HotKeyState::Pressed });
            }
        }));
        Ok(Hotkeys { manager, keys: HashMap::new(), ids })
    }
}

fn hotkey_of(a: &Accel) -> Result<HotKey, String> {
    HotKey::from_str(&a.native()).map_err(|e| e.to_string())
}

fn map_error(e: global_hotkey::Error) -> String {
    match e {
        global_hotkey::Error::AlreadyRegistered(_) => os_refusal(""),
        global_hotkey::Error::FailedToRegister(m) => os_refusal(&m),
        other => os_refusal(&other.to_string()),
    }
}

impl Backend for Hotkeys {
    fn register(&mut self, name: &str, a: &Accel, done: Done) {
        let hk = match hotkey_of(a) {
            Ok(h) => h,
            Err(e) => return done(Err(e)),
        };
        // The same combination under another name is the registry's conflict; the same one again is a no-op.
        if let Err(e) = self.manager.register(hk) {
            return done(Err(map_error(e)));
        }
        let old = self.keys.insert(name.to_string(), hk);
        {
            let mut ids = self.ids.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(old) = old.filter(|o| o.id() != hk.id()) {
                let _ = self.manager.unregister(old);
                ids.remove(&old.id());
            }
            ids.insert(hk.id(), name.to_string());
        }
        done(Ok(()));
    }

    fn unregister(&mut self, name: &str) {
        if let Some(hk) = self.keys.remove(name) {
            let _ = self.manager.unregister(hk);
            self.ids.lock().unwrap_or_else(|e| e.into_inner()).remove(&hk.id());
        }
    }
}

/// An X server that does not answer makes the crate's grab thread end quietly, after `register` has already said Ok; look first.
#[cfg(target_os = "linux")]
fn x11_unreachable() -> Option<String> {
    let display = std::env::var("DISPLAY").ok()?;
    // `:N` and `:N.S` are local sockets; `host:N` is TCP and is left to the crate.
    let num = display.strip_prefix(':')?.split('.').next()?;
    if num.is_empty() || !num.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    match std::os::unix::net::UnixStream::connect(format!("/tmp/.X11-unix/X{num}")) {
        Ok(_) => None,
        Err(_) => Some(format!("The X display {display} does not answer, so a system-wide shortcut cannot be registered.")),
    }
}

// ----------------------------------------------------------------------------------------------- Wayland: the GlobalShortcuts portal

/// The portal's trigger text for `a` (the XDG shortcuts form: `CTRL+ALT+SHIFT+LOGO+m`). It is a preference: the compositor shows
/// it to the person, who may bind something else.
pub fn portal_trigger(a: &Accel) -> String {
    let key = match a.code.as_str() {
        c if c.len() == 4 && c.starts_with("Key") => c[3..].to_ascii_lowercase(),
        c if c.len() == 6 && c.starts_with("Digit") => c[5..].to_string(),
        "Space" => "space".into(),
        "Enter" => "Return".into(),
        "Backspace" => "BackSpace".into(),
        "ArrowUp" => "Up".into(),
        "ArrowDown" => "Down".into(),
        "ArrowLeft" => "Left".into(),
        "ArrowRight" => "Right".into(),
        "Minus" => "minus".into(),
        "Equal" => "equal".into(),
        "BracketLeft" => "bracketleft".into(),
        "BracketRight" => "bracketright".into(),
        "Backslash" => "backslash".into(),
        "Semicolon" => "semicolon".into(),
        "Quote" => "apostrophe".into(),
        "Comma" => "comma".into(),
        "Period" => "period".into(),
        "Slash" => "slash".into(),
        "Backquote" => "grave".into(),
        "PageUp" => "Prior".into(),
        "PageDown" => "Next".into(),
        other => other.strip_prefix("Numpad").map_or_else(|| other.to_string(), |n| format!("KP_{n}")),
    };
    [a.ctrl.then_some("CTRL"), a.alt.then_some("ALT"), a.shift.then_some("SHIFT"), a.meta.then_some("LOGO")]
        .into_iter()
        .flatten()
        .map(String::from)
        .chain(std::iter::once(key))
        .collect::<Vec<_>>()
        .join("+")
}

#[cfg(target_os = "linux")]
mod portal {
    //! `org.freedesktop.portal.GlobalShortcuts` over D-Bus (zbus' blocking API on a worker thread, so the event loop never waits for a
    //! compositor dialog). The portal tells the person what it bound; `ListShortcuts` afterwards is the guard against a compositor
    //! that accepts the call and then never delivers a key: no entry back, no `ok`.
    use super::*;
    use std::sync::mpsc::{channel, Receiver, Sender};
    use std::time::Duration;
    use zbus::blocking::{Connection, Proxy};
    use zbus::zvariant::{ObjectPath, OwnedObjectPath, OwnedValue, Value as ZValue};

    const DEST: &str = "org.freedesktop.portal.Desktop";
    const PATH: &str = "/org/freedesktop/portal/desktop";
    const IFACE: &str = "org.freedesktop.portal.GlobalShortcuts";
    /// A person has to confirm the binding in the compositor's dialog; give up waiting after this.
    const WAIT: Duration = Duration::from_secs(90);

    enum Cmd {
        Bind { name: String, trigger: String, done: Done },
        Forget(String),
    }

    pub struct Portal {
        tx: Sender<Cmd>,
    }

    impl Portal {
        pub fn start(emit: Emit) -> Portal {
            let (tx, rx) = channel();
            let known: Arc<Mutex<HashSet<String>>> = Arc::default();
            std::thread::Builder::new().name("mini-portal-shortcuts".into()).spawn(move || worker(rx, emit, known)).ok();
            Portal { tx }
        }
    }

    impl Backend for Portal {
        fn register(&mut self, name: &str, a: &Accel, done: Done) {
            let cmd = Cmd::Bind { name: name.to_string(), trigger: portal_trigger(a), done };
            if let Err(e) = self.tx.send(cmd) {
                if let Cmd::Bind { done, .. } = e.0 {
                    done(Err("The shortcut service stopped.".into()));
                }
            }
        }
        fn unregister(&mut self, name: &str) {
            let _ = self.tx.send(Cmd::Forget(name.to_string()));
        }
    }

    /// One session per shortcut: the portal lets an application bind the shortcuts of a session once, and Mini's are asked for (and
    /// changed) one at a time.
    struct Live {
        conn: Connection,
        sessions: HashMap<String, OwnedObjectPath>,
    }

    /// What the desktop's own shortcut dialog and settings call it.
    fn description(name: &str) -> &'static str {
        match name {
            "palette" => "Search in Mini",
            "menubar" => "Open Mini's menu bar window",
            _ => "Talk to Mini (hold to speak)",
        }
    }

    fn token(prefix: &str) -> String {
        use std::sync::atomic::{AtomicU64, Ordering};
        static N: AtomicU64 = AtomicU64::new(0);
        format!("{prefix}{}_{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed))
    }

    /// Call a portal method that answers through a `Request` object: subscribe to its `Response` first, then call.
    fn call_with_request(conn: &Connection, proxy: &Proxy<'_>, method: &str, make: &dyn Fn(&str) -> Result<(), String>) -> Result<HashMap<String, OwnedValue>, String> {
        let tok = token("mini");
        let sender = conn.unique_name().map(|n| n.as_str().trim_start_matches(':').replace('.', "_")).ok_or("No D-Bus name.")?;
        let path = format!("/org/freedesktop/portal/desktop/request/{sender}/{tok}");
        let req = Proxy::new(conn, DEST, path, "org.freedesktop.portal.Request").map_err(|e| e.to_string())?;
        let mut responses = req.receive_signal("Response").map_err(|e| e.to_string())?;
        let _ = (proxy, method);
        make(&tok)?;
        let msg = responses.next().ok_or("The shortcut service did not answer.")?;
        let (code, results): (u32, HashMap<String, OwnedValue>) = msg.body().deserialize().map_err(|e| e.to_string())?;
        match code {
            0 => Ok(results),
            1 => Err("The shortcut was not confirmed.".into()),
            _ => Err("The desktop refused to bind the shortcut.".into()),
        }
    }

    fn connect(emit: &Emit, known: &Arc<Mutex<HashSet<String>>>) -> Result<Live, String> {
        let conn = Connection::session().map_err(|_| "This session has no D-Bus session bus, so Mini cannot register a system-wide shortcut.".to_string())?;
        let proxy = Proxy::new(&conn, DEST, PATH, IFACE).map_err(|e| e.to_string())?;
        let version: u32 = proxy
            .get_property("version")
            .map_err(|_| "This desktop has no global shortcut service (GNOME before 48 and some Wayland compositors lack it).".to_string())?;
        let _ = version;
        // Press and release come back as signals on the interface.
        for (signal, down) in [("Activated", true), ("Deactivated", false)] {
            let proxy = Proxy::new(&conn, DEST, PATH, IFACE).map_err(|e| e.to_string())?;
            let (emit, known) = (emit.clone(), known.clone());
            std::thread::Builder::new()
                .name(format!("mini-portal-{signal}"))
                .spawn(move || {
                    let Ok(it) = proxy.receive_signal(signal) else { return };
                    for msg in it {
                        if let Ok((_session, id, _ts, _opts)) = msg.body().deserialize::<(OwnedObjectPath, String, u64, HashMap<String, OwnedValue>)>() {
                            if known.lock().unwrap_or_else(|e| e.into_inner()).contains(&id) {
                                emit(Note::Fired { name: id, down });
                            }
                        }
                    }
                })
                .ok();
        }
        let live = Live { conn, sessions: HashMap::new() };
        // Asked for now, so a desktop that has the service and refuses to use it counts as unable from the start.
        close(&live, &open_session(&live)?);
        Ok(live)
    }

    fn open_session(live: &Live) -> Result<OwnedObjectPath, String> {
        let proxy = Proxy::new(&live.conn, DEST, PATH, IFACE).map_err(|e| e.to_string())?;
        let tok = token("mini_session");
        let results = call_with_request(&live.conn, &proxy, "CreateSession", &|req_tok| {
            let mut opts: HashMap<&str, ZValue<'_>> = HashMap::new();
            opts.insert("handle_token", ZValue::from(req_tok.to_string()));
            opts.insert("session_handle_token", ZValue::from(tok.clone()));
            proxy.call_method("CreateSession", &(opts,)).map(|_| ()).map_err(|e| e.to_string())
        })
        .map_err(|e| format!("This desktop would not start a shortcut session ({e})."))?;
        let session: String = results.get("session_handle").and_then(|v| v.try_clone().ok()).and_then(|v| String::try_from(v).ok()).ok_or("The shortcut service gave no session.")?;
        OwnedObjectPath::try_from(session).map_err(|e| e.to_string())
    }

    /// Let a session go, and the shortcut bound in it.
    fn close(live: &Live, session: &OwnedObjectPath) {
        if let Ok(p) = Proxy::new(&live.conn, DEST, session.as_str(), "org.freedesktop.portal.Session") {
            let _ = p.call_method("Close", &());
        }
    }

    /// Bind `name` in a session of its own, and let go of the one it had once the new one holds (a refusal leaves the old one).
    fn bind(live: &mut Live, name: &str, trigger: &str) -> Result<(), String> {
        let session = open_session(live)?;
        if let Err(e) = bind_in(live, &session, name, trigger) {
            close(live, &session);
            return Err(e);
        }
        if let Some(old) = live.sessions.insert(name.to_string(), session) {
            close(live, &old);
        }
        Ok(())
    }

    fn bind_in(live: &Live, session: &OwnedObjectPath, name: &str, trigger: &str) -> Result<(), String> {
        let proxy = Proxy::new(&live.conn, DEST, PATH, IFACE).map_err(|e| e.to_string())?;
        let session = ObjectPath::try_from(session.as_str()).map_err(|e| e.to_string())?;
        call_with_request(&live.conn, &proxy, "BindShortcuts", &|req_tok| {
            let mut props: HashMap<&str, ZValue<'_>> = HashMap::new();
            props.insert("description", ZValue::from(description(name)));
            props.insert("preferred_trigger", ZValue::from(trigger.to_string()));
            let shortcuts = vec![(name.to_string(), props)];
            let mut opts: HashMap<&str, ZValue<'_>> = HashMap::new();
            opts.insert("handle_token", ZValue::from(req_tok.to_string()));
            proxy.call_method("BindShortcuts", &(&session, shortcuts, "", opts)).map(|_| ()).map_err(|e| e.to_string())
        })?;
        // The guard: the compositor must list what it bound. An empty list is a session that will never fire.
        let listed = call_with_request(&live.conn, &proxy, "ListShortcuts", &|req_tok| {
            let mut opts: HashMap<&str, ZValue<'_>> = HashMap::new();
            opts.insert("handle_token", ZValue::from(req_tok.to_string()));
            proxy.call_method("ListShortcuts", &(&session, opts)).map(|_| ()).map_err(|e| e.to_string())
        })?;
        let shortcuts: Vec<(String, HashMap<String, OwnedValue>)> = listed.get("shortcuts").and_then(|v| v.try_clone().ok()).and_then(|v| Vec::try_from(v).ok()).unwrap_or_default();
        if shortcuts.iter().any(|(id, _)| id == name) {
            Ok(())
        } else {
            Err("This desktop accepted the shortcut but did not keep it, so it would never fire.".into())
        }
    }

    fn worker(rx: Receiver<Cmd>, emit: Emit, known: Arc<Mutex<HashSet<String>>>) {
        let mut live: Option<Result<Live, String>> = None;
        for cmd in rx {
            match cmd {
                Cmd::Forget(name) => {
                    known.lock().unwrap_or_else(|e| e.into_inner()).remove(&name);
                    if let Some(Ok(l)) = live.as_mut() {
                        if let Some(session) = l.sessions.remove(&name) {
                            close(l, &session);
                        }
                    }
                }
                Cmd::Bind { name, trigger, done } => {
                    if live.is_none() {
                        let l = connect(&emit, &known);
                        emit(Note::Status(match &l {
                            Ok(_) => Support::yes(),
                            Err(e) => Support::no(e.clone()),
                        }));
                        live = Some(l);
                    }
                    let once: Arc<Mutex<Option<Done>>> = Arc::new(Mutex::new(Some(done)));
                    let finish = |once: &Arc<Mutex<Option<Done>>>, r: Result<(), String>| {
                        if let Some(d) = once.lock().unwrap_or_else(|e| e.into_inner()).take() {
                            d(r);
                        }
                    };
                    // If the compositor never answers its dialog, the person still gets a result.
                    let watchdog = once.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(WAIT);
                        if let Some(d) = watchdog.lock().unwrap_or_else(|e| e.into_inner()).take() {
                            d(Err("The desktop did not confirm the shortcut in time.".into()));
                        }
                    });
                    match live.as_mut().expect("set above") {
                        Err(e) => finish(&once, Err(e.clone())),
                        Ok(l) => {
                            known.lock().unwrap_or_else(|e| e.into_inner()).insert(name.clone());
                            let r = bind(l, &name, &trigger);
                            if r.is_err() && !l.sessions.contains_key(&name) {
                                known.lock().unwrap_or_else(|e| e.into_inner()).remove(&name);
                            }
                            finish(&once, r);
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acc(s: &str) -> Accel {
        parse_accelerator(s).unwrap()
    }

    struct Fake {
        taken: Vec<String>,
        fail: Option<String>,
    }
    impl Backend for Fake {
        fn register(&mut self, name: &str, a: &Accel, done: Done) {
            match &self.fail {
                Some(e) => done(Err(e.clone())),
                None => {
                    self.taken.push(format!("{name}={}", a.native()));
                    done(Ok(()))
                }
            }
        }
        fn unregister(&mut self, name: &str) {
            self.taken.retain(|t| !t.starts_with(&format!("{name}=")));
        }
    }

    fn rig(platform: Platform, fail: Option<&str>) -> (Shortcuts, Arc<Mutex<Vec<Note>>>) {
        let notes: Arc<Mutex<Vec<Note>>> = Arc::default();
        let n = notes.clone();
        let emit: Emit = Arc::new(move |note| n.lock().unwrap().push(note));
        (Shortcuts::with_backend(platform, Support::yes(), Some(Box::new(Fake { taken: vec![], fail: fail.map(String::from) })), emit), notes)
    }

    #[test]
    fn portal_probe_can_revoke_initial_optimistic_support() {
        let (mut shortcuts, _) = rig(Platform::Linux, None);
        shortcuts.pending = true;
        assert!(shortcuts.pending());
        assert!(shortcuts.support().supported);
        shortcuts.set_support(Support::no("No portal"));
        assert!(!shortcuts.pending());
        assert!(!shortcuts.support().supported);
    }

    fn last(notes: &Arc<Mutex<Vec<Note>>>) -> Value {
        match notes.lock().unwrap().last().cloned() {
            Some(Note::Result(v)) => v,
            other => panic!("expected a result, got {other:?}"),
        }
    }

    #[test]
    fn native_accelerators_parse_with_all_four_modifiers() {
        let a = acc("Control+Alt+Shift+Super+KeyM");
        assert!(a.ctrl && a.alt && a.shift && a.meta);
        assert_eq!(a.code, "KeyM");
        assert_eq!(a.native(), "Control+Alt+Shift+Super+KeyM");
        assert_eq!(acc("Super+Shift+Space").native(), "Shift+Super+Space");
        assert_eq!(acc("Ctrl+F5").native(), "Control+F5");
        for bad in ["", "m", "Shift+", "Shift+m", "Hyper+KeyM", "Control+KeyM+Shift", "Control+Key", "Control+F25", "Control+F0", "+KeyM", &"a".repeat(80)] {
            assert!(parse_accelerator(bad).is_err(), "{bad:?} must not parse");
        }
    }

    #[test]
    fn the_platforms_refuse_what_they_keep_for_themselves() {
        assert!(refusal(&acc("KeyM"), Platform::Linux).is_some(), "a bare letter would swallow typing");
        assert!(refusal(&acc("F5"), Platform::Linux).is_none(), "function keys may stand alone");
        assert!(refusal(&acc("Control+F12"), Platform::Windows).is_some());
        assert!(refusal(&acc("Control+F12"), Platform::Mac).is_none());
        for k in ["KeyW", "KeyT", "KeyY", "KeyO", "KeyP", "KeyD", "KeyL", "KeyX", "KeyN", "Space"] {
            let a = acc(&format!("Control+Alt+Shift+Super+{k}"));
            assert!(refusal(&a, Platform::Windows).unwrap().contains("Microsoft 365"), "{k}");
            assert!(refusal(&a, Platform::Linux).is_none() && refusal(&a, Platform::Mac).is_none(), "{k} is free off Windows");
        }
        assert!(refusal(&acc("Control+Alt+Shift+Super+KeyM"), Platform::Windows).is_none(), "Hyper+M is not an Office key");
    }

    #[test]
    fn the_linux_session_decides_the_backend() {
        let env = |pairs: &'static [(&'static str, &'static str)]| move |k: &str| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string());
        assert_eq!(linux_session(&env(&[("DISPLAY", ":0")])), Session::X11);
        assert_eq!(linux_session(&env(&[("DISPLAY", ":0"), ("XDG_SESSION_TYPE", "x11")])), Session::X11);
        assert_eq!(linux_session(&env(&[("XDG_SESSION_TYPE", "wayland"), ("WAYLAND_DISPLAY", "wayland-0")])), Session::Wayland);
        assert_eq!(linux_session(&env(&[("DISPLAY", ":0"), ("WAYLAND_DISPLAY", "wayland-0")])), Session::Wayland, "XWayland grabs never see other applications' keys");
        assert_eq!(linux_session(&env(&[("DISPLAY", ":1"), ("WAYLAND_DISPLAY", "wayland-0"), ("XDG_SESSION_TYPE", "x11")])), Session::X11);
        assert_eq!(linux_session(&env(&[])), Session::None);
    }

    #[test]
    fn the_portal_is_asked_for_a_trigger_in_the_xdg_form() {
        assert_eq!(portal_trigger(&acc("Control+Alt+Shift+Super+KeyM")), "CTRL+ALT+SHIFT+LOGO+m");
        assert_eq!(portal_trigger(&acc("Super+Shift+Space")), "SHIFT+LOGO+space");
        assert_eq!(portal_trigger(&acc("Control+Digit1")), "CTRL+1");
        assert_eq!(portal_trigger(&acc("Alt+F5")), "ALT+F5");
        assert_eq!(portal_trigger(&acc("Alt+PageUp")), "ALT+Prior");
    }

    #[test]
    fn registering_answers_ok_replaces_by_name_and_reports_conflicts() {
        let (mut s, notes) = rig(Platform::Linux, None);
        s.register("voice", "Control+Alt+Shift+Super+KeyM");
        assert_eq!(last(&notes), json!({"name": "voice", "ok": true}));
        assert_eq!(s.get("voice").unwrap().code, "KeyM");
        // same again: still ok, nothing to do
        s.register("voice", "Control+Alt+Shift+Super+KeyM");
        assert_eq!(last(&notes)["ok"], true);
        // replacing by name
        s.register("voice", "Control+Shift+Space");
        assert_eq!(s.get("voice").unwrap().native(), "Control+Shift+Space");
        // a second name cannot take the same chord
        s.register("palette", "Control+Shift+Space");
        let r = last(&notes);
        assert_eq!(r["ok"], false);
        assert!(r["reason"].as_str().unwrap().contains("voice"), "{r}");
        assert!(s.get("palette").is_none());
        // refusals and bad input answer with a reason
        s.register("voice", "KeyM");
        assert!(last(&notes)["reason"].as_str().unwrap().contains("modifier"));
        s.register("voice", "nonsense");
        assert_eq!(last(&notes)["ok"], false);
        s.register("Bad Name", "Control+KeyM");
        assert_eq!(last(&notes)["ok"], false);
        assert_eq!(s.get("voice").unwrap().native(), "Control+Shift+Space", "a failed register leaves the old shortcut");
    }

    #[test]
    fn the_operating_systems_refusal_is_passed_on_and_nothing_is_kept() {
        let (mut s, notes) = rig(Platform::Linux, Some("taken"));
        s.register("voice", "Control+Shift+KeyV");
        let r = last(&notes);
        assert_eq!(r["ok"], false);
        assert_eq!(r["reason"], "taken");
        assert!(s.get("voice").is_none());
        assert!(os_refusal("").contains("already uses"));
    }

    #[test]
    fn a_session_without_global_shortcuts_says_so_instead_of_pretending() {
        let emit: Emit = Arc::new(|_| {});
        let mut s = Shortcuts::with_backend(Platform::Linux, Support::no("This Wayland session has no shortcut service."), None, emit);
        assert_eq!(s.support().json(), json!({"supported": false, "reason": "This Wayland session has no shortcut service."}));
        assert_eq!(Support::yes().json(), json!({"supported": true}));
        let notes: Arc<Mutex<Vec<Note>>> = Arc::default();
        let n = notes.clone();
        s.emit = Arc::new(move |note| n.lock().unwrap().push(note));
        s.register("voice", "Control+Shift+KeyV");
        assert_eq!(last(&notes)["reason"], "This Wayland session has no shortcut service.");
    }

    #[test]
    fn press_and_release_pass_once_each_and_repeats_are_dropped() {
        let (mut s, _notes) = rig(Platform::Linux, None);
        s.register("voice", "Control+Shift+KeyV");
        assert_eq!(s.fire("voice", false), None, "a release without a press");
        assert_eq!(s.fire("voice", true), Some("down"));
        assert_eq!(s.fire("voice", true), None, "Windows repeats the press while the key is held");
        assert_eq!(s.fire("voice", false), Some("up"));
        assert_eq!(s.fire("voice", false), None);
        assert_eq!(s.fire("other", true), None);
        s.unregister("voice");
        assert_eq!(s.fire("voice", true), None, "gone after unregister");
    }
}
