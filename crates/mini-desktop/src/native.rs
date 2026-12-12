//! Everything that touches a window or a webview. Runs on the main thread only.
//!
//! Windows: the main window and any number of pop-out windows (one app view each). Every window has its own
//! shell webview, occlusion state and viewport; every child (browser tab) belongs to the window of the frame
//! that created it (`Child::window`) and closes with it.
//!
//! Layout: the shell webview fills the window; every child (browser tab) is a native webview placed
//! over it by [`NativeCmd::SetBounds`]. macOS: `WebViewBuilder::build_as_child` (an `NSView` subview of
//! the window's content view). Linux: a `GtkOverlay` in tao's vbox; the shell is its main child and each
//! tab is an overlay child positioned with alignment, margins and a size request. Windows: like macOS, a
//! child HWND (wry's `build_as_child`) per page, moved with `set_bounds`; one WebView2 environment and one
//! profile per store.

use crate::app::UserEvent;
use crate::automation::{self, CaptureArea, CookiePolicy, ImageFormat, RawEvent};
use crate::autoshared::Shared;
use crate::cap::{NativeCmd, OwnerTicket};
use crate::edge::{Debounce, Edge};
use crate::events::{Emitter, EventSink};
use crate::ipc::{GrowEdge, StageOp, WindowRequest};
use crate::magnet;
use crate::memory_pressure::PressureLevel;
use crate::registry::{WindowInfo, MAIN_WINDOW};
use crate::binding::{notice_request, rebind_steps, restore_may_switch, settle, Binding, NoticeClick, RebindStep, Environments, Generation, OpenFor, Remembered, Settle, SwitchReply, Ticket};
use mini_host::environments::BindError;
use mini_host::os::Os;
use crate::window_state::{full_stage_width, grown_width, place_pop, plan_restore, pop_key, strip_width, EnvironmentId, MonitorRect, OpenPop, OpenPops, PopStates, POP_WORKSPACE, WindowState, MAX_POP_WINDOWS, MIN_HEIGHT, MIN_WIDTH, POP_MIN_HEIGHT, POP_MIN_WIDTH, STRIP_MIN_WIDTH};
use crate::geometry::{self, Viewport};
use crate::occlusion::{Effect, Mode, Occlusion, Shot};
use crate::ops::{allow_child_navigation, scheme_of, Bounds, Store};
use crate::registry::Registry;
use crate::scripts;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::rc::{Rc, Weak};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event_loop::EventLoopWindowTarget;
use tao::window::{Window, WindowBuilder, WindowId};
use wry::{NewWindowResponse, PageLoadEvent, WebView, WebViewBuilder};

#[cfg(target_os = "linux")]
use gtk::prelude::*;
#[cfg(target_os = "linux")]
use wry::{WebViewBuilderExtUnix, WebViewExtUnix};
#[cfg(target_os = "macos")]
use wry::{WebViewBuilderExtDarwin, WebViewExtMacOS};
#[cfg(windows)]
use wry::{WebViewBuilderExtWindows, WebViewExtWindows};

/// Reply channel for one native command.
pub type Reply = crate::autoshared::Reply;
type ReplySlot = Arc<Mutex<Option<Reply>>>;

/// Things that finish later on the main thread and must come back to [`Native`] through the event loop.
#[derive(Debug)]
pub enum NativeNote {
    /// A snapshot for occlusion in window `win`: base64 JPEG ([`crate::occlusion::SNAPSHOT_FORMAT`]), or why it failed.
    Shot { win: String, gen: u64, id: String, data: Result<String, String> },
    /// The shell page of window `win` started loading (a reload): whatever it held is gone.
    ShellLoading { win: String },
    /// The web content process behind window `win`'s shell page ended (macOS took its memory back, or it crashed): the
    /// web view is an empty pane until its page is loaded again.
    ShellGone { win: String },
    /// The person pressed a pointer in a native page. Its owning shell receives no DOM event.
    PagePress { page: String, owner_gen: u64 },
    /// Pop-out `win`'s shell answered warm handoff `seq` (`__MINI_SHELL__.popParams` returned `accepted`). `answer_opener`:
    /// the `opener` window's `window.open` request `nonce` still waits for this answer; false for a *late* answer (the opener
    /// was already told `unconfirmed`), which still counts for what the window holds (`Pop::params`).
    PopHandoffAnswered { opener: String, win: String, nonce: String, params: Value, accepted: bool, seq: u64, answer_opener: bool },
    /// A handoff waited [`PopHandoff::WAIT`] for pop-out `win`'s shell to load: withdraw it (if still waiting) and refuse.
    PopHandoffExpired { win: String, nonce: String },
    /// The shell was handed a handoff but its answer did not come back within [`PopHandoff::ANSWER_DEADLINE`] (a
    /// callback lost to a reload, a hung evaluation). Whether it was accepted is unknown: the opener is told so.
    PopHandoffUnconfirmed { opener: String, win: String, nonce: String },
    /// A background scan of the installed applications finished ([`Native::refresh_system_apps`]).
    SystemAppsScanned(Vec<crate::sysapps::SystemApp>),
    /// An agent call found no agent in the document: run it again with the bundle ([`AgentCall::run`]).
    AgentNeedsBundle(AgentCall),
}

/// Posts a [`NativeNote`] to the event loop.
pub type Notify = Arc<dyn Fn(NativeNote) + Send + Sync>;

/// How often a shell whose web content process ended is loaded again: [`ShellRevivals::LIMIT`] times within
/// [`ShellRevivals::WINDOW`], per window. A page that ends its process every time it loads is then left alone rather
/// than reloaded for ever.
#[derive(Default)]
struct ShellRevivals(HashMap<String, VecDeque<Instant>>);

impl ShellRevivals {
    const LIMIT: usize = 3;
    const WINDOW: std::time::Duration = std::time::Duration::from_secs(60);

    /// Whether window `win`'s shell may be loaded again at `now`; a yes is counted.
    fn allow(&mut self, win: &str, now: Instant) -> bool {
        let seen = self.0.entry(win.to_string()).or_default();
        while seen.front().is_some_and(|t| now.duration_since(*t) > Self::WINDOW) {
            seen.pop_front();
        }
        if seen.len() >= Self::LIMIT {
            return false;
        }
        seen.push_back(now);
        true
    }
}

/// Done callback of a snapshot: base64 PNG or an error message.
type SnapDone = Box<dyn FnOnce(Result<String, String>) + 'static>;

fn window_occlusion_mode() -> Mode {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    { Mode::Lift }
    #[cfg(windows)]
    Mode::Snapshot
}

// macOS 27 observes the shell WKWebView's class. Never replace it there.
// Menus already catch every outside click, so they need no hit-test override.
#[cfg(target_os = "macos")]
fn can_override_hit_test() -> bool {
    objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion().majorVersion < 27
}

fn allow_live_overlay(lift: bool, backdrop: bool, supports_pass_through: bool) -> bool {
    lift && (backdrop || supports_pass_through)
}

#[test]
fn a_backdrop_allows_live_pages_without_webview_class_swizzling() {
    assert!(allow_live_overlay(true, true, false));
    assert!(!allow_live_overlay(true, false, false));
    assert!(!allow_live_overlay(false, true, false));
    assert!(allow_live_overlay(true, false, true));
}

/// Fixed identifiers of the persistent website data stores on macOS 14+ (older systems share the default store).
#[cfg(target_os = "macos")]
const SHELL_STORE_ID: [u8; 16] = *b"mini.store.shell";
#[cfg(target_os = "macos")]
const PERSONAL_STORE_ID: [u8; 16] = *b"mini.store.perso";
#[cfg(target_os = "macos")]
const AGENT_STORE_ID: [u8; 16] = *b"mini.store.agent";

/// The data store identifier of a project profile (macOS 14+): `mprj` and 12 bytes of two FNV-1a hashes of the key,
/// so the same project always opens the same store and two projects practically never share one.
pub fn project_store_id(key: &str) -> [u8; 16] {
    let fnv = |seed: u64| key.bytes().fold(seed, |h, b| (h ^ b as u64).wrapping_mul(0x0000_0100_0000_01b3));
    let (a, b) = (fnv(0xcbf2_9ce4_8422_2325), fnv(0x84222325_cbf29ce4));
    let mut id = *b"mprj____________";
    id[4..12].copy_from_slice(&a.to_be_bytes());
    id[12..16].copy_from_slice(&b.to_be_bytes()[..4]);
    id
}

/// The data store of a remote environment's shell windows: the first 16 bytes of SHA-256 of its id, so it is stable
/// across launches and distinct per environment (and, being a hash, never one of the fixed stores' readable ids).
/// macOS only: WebView2 and WebKitGTK select their stores otherwise.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn environment_store_id(env_id: &str) -> [u8; 16] {
    let hex = mini_host::state::sha256_hex(env_id.as_bytes());
    let mut id = [0u8; 16];
    for (i, byte) in id.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap_or_default();
    }
    id
}

// WKWebView's default UA omits Safari's Version token, causing some sites to serve
// a reduced WebKit experience. Restrict this to Browser's page views, not the shell.
#[cfg(target_os = "macos")]
const SAFARI_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";
#[cfg(target_os = "macos")]
const SAFARI_NAVIGATOR: &str = r#"(() => {
  const properties = { vendor: 'Apple Computer, Inc.', platform: 'MacIntel', userAgentData: undefined };
  for (const [key, value] of Object.entries(properties)) {
    try { Object.defineProperty(Navigator.prototype, key, { configurable: true, get: () => value }); } catch (_) {}
  }
})();"#;

/// WebView2 profiles (Windows): one user data folder, one profile per store, so one browser process tree.
#[cfg(windows)]
const SHELL_PROFILE: &str = "mini-shell";
#[cfg(windows)]
const PERSONAL_PROFILE: &str = "mini-personal";
#[cfg(windows)]
const AGENT_PROFILE: &str = "mini-agent";

/// Per-store persistent web contexts (Linux). On macOS the data stores are selected by identifier; on Windows
/// by profile name inside one WebView2 environment.
struct Contexts {
    #[cfg(target_os = "linux")]
    shell: wry::WebContext,
    #[cfg(target_os = "linux")]
    personal: wry::WebContext,
    #[cfg(target_os = "linux")]
    agent: wry::WebContext,
    /// Linux: one more context per project profile (`<profile>/webdata/project-<key>`), made on first use.
    #[cfg(target_os = "linux")]
    projects: HashMap<String, wry::WebContext>,
    #[cfg(target_os = "linux")]
    root: PathBuf,
    /// Windows: the one user data folder (`<profile>/webdata/webview2`)...
    #[cfg(windows)]
    web: wry::WebContext,
    /// ... and the environment the shell view created in it, shared by every page.
    #[cfg(windows)]
    env: Option<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment>,
}

impl Contexts {
    #[cfg(target_os = "linux")]
    fn new(profile: &Path) -> Contexts {
        let make = |name: &str| {
            let dir = profile.join("webdata").join(name);
            let _ = std::fs::create_dir_all(&dir);
            restrict(&dir);
            wry::WebContext::new(Some(dir))
        };
        Contexts { shell: make("shell"), personal: make("personal"), agent: make("agent"), projects: HashMap::new(), root: profile.to_path_buf() }
    }

    #[cfg(target_os = "macos")]
    fn new(profile: &Path) -> Contexts {
        // WKWebView keeps its data in the system's per-app store; just make sure the folder the docs mention exists.
        let _ = std::fs::create_dir_all(profile.join("webdata"));
        Contexts {}
    }

    #[cfg(windows)]
    fn new(profile: &Path) -> Contexts {
        let dir = profile.join("webdata").join("webview2");
        let _ = std::fs::create_dir_all(&dir);
        Contexts { web: wry::WebContext::new(Some(dir)), env: None }
    }
}

#[cfg(target_os = "linux")]
fn restrict(dir: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
}

/// What a page keeps for automation: nothing on Linux (its signals hold what they need), the DevTools
/// handle on Windows.
#[cfg(target_os = "linux")]
type AutoPage = ();
#[cfg(windows)]
type AutoPage = crate::auto_win::Page;
#[cfg(target_os = "macos")]
type AutoPage = crate::auto_mac::Page;

struct Child {
    view: WebView,
    #[cfg(target_os = "macos")]
    container: crate::macos::ChildContainer,
    /// Automation state of the page (Windows: its DevTools handle).
    #[allow(dead_code)]
    auto: AutoPage,
    /// The window the page lives in (`main` or a pop-out's id).
    window: String,
    store: Store,
    /// Last bounds the app asked for, in shell CSS pixels (where a snapshot is painted).
    bounds: Bounds,
}

impl Child {
    fn apply_muted(&self, muted: bool) -> MiniResult<()> {
        #[cfg(target_os = "macos")]
        {
            if crate::auto_mac::set_audio_muted(&self.view, muted) { return Ok(()); }
            Err(automation::err::unsupported("This webview cannot mute all page audio."))
        }
        #[cfg(target_os = "linux")]
        {
            webkit2gtk::WebViewExt::set_is_muted(&self.view.webview(), muted);
            Ok(())
        }
        #[cfg(windows)]
        {
            use windows::core::Interface;
            let view = self.view.webview().cast::<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8>()
                .map_err(|_| automation::err::unsupported("This webview cannot mute all page audio."))?;
            unsafe { view.SetIsMuted(muted) }.map_err(|e| MiniError::internal(format!("Could not mute the page: {e}")))
        }
    }

    fn set_visible(&self, visible: bool) -> MiniResult<()> {
        self.view.set_visible(visible).map_err(to_mini)?;
        #[cfg(target_os = "macos")]
        self.container.set_visible(visible);
        Ok(())
    }
}

/// A hidden, never-shown page that only exists so a store's cookie manager can be reached when the store has
/// no open page (Linux and Windows reach a store's cookies through one of its webviews). Created on the first
/// cookie call for the store, kept until quit.
#[cfg(any(target_os = "linux", windows))]
struct Keeper {
    view: WebView,
    /// Linux: the box the hidden view lives in (it is never put in the window).
    #[cfg(target_os = "linux")]
    _scratch: gtk::Box,
}

/// Linux: the overlay holding the shell view and the pages, and where each page goes. GtkOverlay asks
/// `get-child-position` for every child, so a page gets exactly its rect (alignment plus a size request
/// lets the webview's natural width win, so a page could not shrink).
#[cfg(target_os = "linux")]
#[derive(Clone)]
struct Layer {
    overlay: gtk::Overlay,
    positions: Rc<std::cell::RefCell<HashMap<String, gtk::gdk::Rectangle>>>,
}
#[cfg(any(target_os = "macos", windows))]
type Layer = ();

/// Take a replaced shell's layer out of its window (Linux packs one overlay per shell into the window's box).
#[cfg(target_os = "linux")]
fn drop_layer(window: &Window, layer: &Layer) {
    use gtk::prelude::*;
    use tao::platform::unix::WindowExtUnix;
    if let Some(vbox) = window.default_vbox() {
        vbox.remove(&layer.overlay);
    }
}
#[cfg(any(target_os = "macos", windows))]
fn drop_layer(_window: &Window, _layer: &Layer) {}

/// Which page is the "current" one in a store; Linux shares one download hook per store, so it
/// attributes a download to the page that was active last.
type ActiveMap = Arc<Mutex<HashMap<Store, String>>>;

/// What kind of window a [`WinCtx`] is.
enum WinKind {
    Main,
    Pop(Box<Pop>),
}

/// A pop-out (runtime) window: it opens with one app view and may come to hold several.
struct Pop {
    /// Made by the desktop when the window opens (`rt_…`); the shell reads it as `__MINI__.runtimeId`.
    runtime_id: String,
    /// The view the window was opened with; the geometry key and the reuse lookup still use it.
    app_id: String,
    view_id: String,
    params: Option<Value>,
    handoff: std::cell::RefCell<PopHandoff>,
    /// What the window shows now, as its shell last reported (`runtime.views`, at most 4).
    views: Vec<WindowInfo>,
    title: String,
    /// Geometry is remembered under this key (`<app>/<view>`).
    key: String,
    /// Last geometry while the window was normal (not maximized, full screen or minimized).
    state: WindowState,
    dirty: bool,
}

/// Warm handoffs (`view.params`) for a pop-out. The pop-out's shell decides admission
/// (ui/shell/src/state/popHandoff.ts: its queue cap, and whether it could save the handoff), so the opener's
/// `window.open` answer waits for the shell's: `__MINI_SHELL__.popParams` is evaluated with a callback and its return
/// value (`true` = accepted) becomes the answer ([`NativeNote::PopHandoffAnswered`]). While the shell cannot take one yet
/// (still loading, or reloading) native holds it, unanswered, until the shell is ready, or refuses it after [`Self::WAIT`]
/// ([`NativeNote::PopHandoffExpired`]) so the opener hears before its own timeout. The opener closes its source view only
/// on `ok:true`, so a refusal anywhere leaves the source owning what it had.
#[derive(Default)]
struct PopHandoff {
    ready: bool,
    pending: VecDeque<PendingHandoff>,
    /// Handoffs handed to the shell so far, in order (each post's `seq`; the shell takes them in that order).
    posted: u64,
    /// The `seq` of the newest accepted handoff `Pop::params` follows: an older answer that comes later changes nothing.
    params_seq: u64,
}

#[derive(Debug, Clone, PartialEq)]
struct PendingHandoff {
    opener: String,
    nonce: String,
    params: Value,
}

#[derive(Debug, PartialEq, Eq)]
enum Admit {
    /// The shell is ready: evaluate it now and answer from its return value.
    Now,
    /// Held until the shell is ready (or [`PopHandoff::WAIT`] passes).
    Held,
}

impl PopHandoff {
    /// Same cap as the shell's queue (`MAX_POP_HANDOFFS`): more than the shell could ever take is refused here.
    const MAX_PENDING: usize = 64;
    /// How long a handoff waits for a loading shell. With [`Self::ANSWER_DEADLINE`] below the opener's `ANSWER_MS`
    /// (8 s, ui/shell/src/state/popWindows.ts), so the opener hears native's outcome rather than its own timeout.
    const WAIT: std::time::Duration = std::time::Duration::from_secs(5);
    /// How long native waits for the shell's answer once the handoff was handed to it. Past this the outcome is
    /// *unconfirmed* (answered as such, never as accepted or refused); a later answer is dropped.
    const ANSWER_DEADLINE: std::time::Duration = std::time::Duration::from_millis(1500);

    #[cfg(test)]
    fn deliver(&mut self, nonce: &str, params: &Value) -> Result<Admit, String> {
        self.deliver_from(MAIN_WINDOW, nonce, params)
    }

    fn deliver_from(&mut self, opener: &str, nonce: &str, params: &Value) -> Result<Admit, String> {
        if self.ready { return Ok(Admit::Now); }
        if self.pending.len() >= Self::MAX_PENDING {
            return Err("The window is still loading and its handoff queue is full. Try again.".into());
        }
        self.pending.push_back(PendingHandoff { opener: opener.to_string(), nonce: nonce.to_string(), params: params.clone() });
        Ok(Admit::Held)
    }

    /// The shell (re)loads. Nothing is re-queued: what it accepted is in its own saved state, and replaying it would hand
    /// the view the same params twice (a tab moved elsewhere since would be taken back). Held handoffs keep waiting.
    fn loading(&mut self) {
        self.ready = false;
    }

    /// The shell is ready: the held handoffs to evaluate now, in order.
    fn ready(&mut self) -> VecDeque<PendingHandoff> {
        self.ready = true;
        std::mem::take(&mut self.pending)
    }

    /// Take back a handoff that is still held (its wait ran out). `None` once it was handed to the shell.
    fn withdraw(&mut self, nonce: &str) -> Option<PendingHandoff> {
        let i = self.pending.iter().position(|h| h.nonce == nonce)?;
        self.pending.remove(i)
    }

    /// The `seq` of the next handoff handed to the shell.
    fn next_post(&mut self) -> u64 {
        self.posted += 1;
        self.posted
    }

    /// The shell accepted handoff `seq` (on time or late): should `Pop::params` follow it? Only when it is newer than
    /// the one it follows now, so answers that arrive out of order never move it back to older params.
    fn accepted(&mut self, seq: u64) -> bool {
        if seq <= self.params_seq { return false; }
        self.params_seq = seq;
        true
    }
}

/// The shell's `popParams` return value, as the evaluation callback reports it. Anything but `true` (no hook yet, an
/// exception, a refusal) is a refusal: native never claims a handoff the shell did not accept.
fn shell_accepted(raw: &str) -> bool {
    raw.trim() == "true"
}

/// One outcome per handoff: the first of the shell's answer, a failed evaluation, or the deadline takes it; the others
/// find it gone. So the opener never hears two answers, and never "refused" after "accepted" (or the reverse).
type AnswerSlot<T> = Arc<Mutex<Option<T>>>;
fn take_answer<T>(slot: &AnswerSlot<T>) -> Option<T> {
    slot.lock().unwrap_or_else(|e| e.into_inner()).take()
}

/// Hand `params` (the window's handoff `seq`) to pop-out `win`'s shell and answer `opener`'s request `nonce` from
/// what the shell returns, or as unconfirmed when nothing comes back within [`PopHandoff::ANSWER_DEADLINE`]. The
/// shell's answer is always reported, even after the deadline: the opener hears only one outcome (the slot), but an
/// acceptance that comes late still means the window holds these params.
fn post_handoff(view: &WebView, notify: &Notify, opener: &str, win: &str, nonce: String, params: Value, seq: u64) {
    let script = scripts::pop_params_script(&params);
    // The opener's one answer: taken by the first of the shell's answer, a failed evaluation, or the deadline.
    let slot: AnswerSlot<()> = Arc::new(Mutex::new(Some(())));
    let answer = slot.clone();
    let (late_notify, late_opener, late_win, late_nonce, late_params) =
        (notify.clone(), opener.to_string(), win.to_string(), nonce.clone(), params.clone());
    let r = view.evaluate_script_with_callback(&script, move |raw| {
        let answer_opener = take_answer(&answer).is_some();
        late_notify(NativeNote::PopHandoffAnswered {
            opener: late_opener.clone(), win: late_win.clone(), nonce: late_nonce.clone(), params: late_params.clone(), accepted: shell_accepted(&raw), seq, answer_opener,
        });
    });
    if let Err(e) = r {
        tracing::debug!("pop-out handoff script failed: {e}");
        // The script did not run: the shell was not handed anything, so this is a refusal, not an unknown.
        if take_answer(&slot).is_some() {
            notify(NativeNote::PopHandoffAnswered { opener: opener.to_string(), win: win.to_string(), nonce, params, accepted: false, seq, answer_opener: true });
        }
        return;
    }
    let (notify, opener, win) = (notify.clone(), opener.to_string(), win.to_string());
    std::thread::spawn(move || {
        std::thread::sleep(PopHandoff::ANSWER_DEADLINE);
        if take_answer(&slot).is_some() {
            notify(NativeNote::PopHandoffUnconfirmed { opener, win, nonce });
        }
    });
}

/// Refuse a held handoff that is still waiting after [`PopHandoff::WAIT`].
fn expire_handoff_later(notify: &Notify, win: &str, nonce: &str) {
    let (notify, win, nonce) = (notify.clone(), win.to_string(), nonce.to_string());
    std::thread::spawn(move || {
        std::thread::sleep(PopHandoff::WAIT);
        notify(NativeNote::PopHandoffExpired { win, nonce });
    });
}

/// macOS: the native Liquid Glass under a window's shell, made when the shell turns glass on and dropped (restoring
/// the plain vibrancy look) when it turns it off. Elsewhere nothing.
#[cfg(target_os = "macos")]
type GlassSlot = Option<crate::glass::GlassLayer>;
#[cfg(not(target_os = "macos"))]
type GlassSlot = ();

/// One window: its shell webview, the overlay (Linux) holding that and the pages, and the per-window
/// occlusion and viewport state. Fields drop in order: the glass, the view, the layer, then the window.
struct WinCtx {
    glass: GlassSlot,
    main: WebView,
    /// Linux: the overlay holding the shell view and the pages. Elsewhere nothing.
    #[allow(dead_code)]
    layer: Layer,
    window: Rc<Window>,
    kind: WinKind,
    occlusion: Occlusion,
    viewport: Viewport,
    /// Stage mode "strip": the full-stage width to return to (and to remember on disk). `None` on the full stage.
    full_width: Option<f64>,
    /// Where the shell comes from: local or a remote environment's endpoint. Pop-outs opened from here inherit it.
    binding: Binding,
    /// The environment written to disk for this window, kept apart from `binding` (see [`Remembered`]).
    remembered: Remembered,
    /// The window's latest environment request: only its outcome applies (see [`Generation`]).
    generation: Generation,
    /// The kinds of message refused to this window's shell, so each is logged once.
    refused: HashSet<&'static str>,
    /// Whether the window was in full screen when its shell was last told (see [`Native::push_full_screen`]).
    full_screen: bool,
}

impl WinCtx {
    /// The smallest full-stage size of this kind of window.
    fn full_min(&self) -> (f64, f64) {
        match self.kind {
            WinKind::Main => (MIN_WIDTH, MIN_HEIGHT),
            WinKind::Pop(_) => (POP_MIN_WIDTH, POP_MIN_HEIGHT),
        }
    }
}

/// A geometry as it is remembered: a window shrunk to the strip is remembered at its full-stage width.
fn remembered(state: WindowState, full_width: Option<f64>) -> WindowState {
    match full_width {
        Some(width) if !state.maximized => WindowState { width, ..state },
        _ => state,
    }
}

/// The logical rectangles of the monitors a window can see.
fn monitors_of(window: &Window) -> Vec<MonitorRect> {
    window
        .available_monitors()
        .map(|m| {
            let sf = m.scale_factor();
            let p = m.position().to_logical::<f64>(sf);
            let s = m.size().to_logical::<f64>(sf);
            (p.x, p.y, s.width, s.height)
        })
        .collect()
}

/// The logical rectangle of the monitor a window is on.
fn monitor_of(window: &Window) -> Option<MonitorRect> {
    let m = window.current_monitor()?;
    let sf = m.scale_factor();
    let (p, s) = (m.position().to_logical::<f64>(sf), m.size().to_logical::<f64>(sf));
    Some((p.x, p.y, s.width, s.height))
}

/// Builds the IPC handler of a window: `(window id, the window)`. The handler holds the window weakly (the
/// webview owns the handler, and a strong reference would keep a closed window alive).
pub type MakeIpc = Rc<dyn Fn(crate::ipc::Sender, Weak<Window>) -> Box<dyn Fn(String) + 'static>>;

/// What [`Native::open_window`] did.
#[derive(Debug, Clone, PartialEq)]
pub struct Opened {
    pub window_id: String,
    /// The view already had a window (same app, view and params): it was brought to the front.
    pub reused: bool,
    /// The answer to the opener waits for the pop-out shell's admission of the handoff ([`PopHandoff`]): native sends it.
    pub answer_later: bool,
}

/// A pop-out that was closed (what "move back to the main window" needs).
#[derive(Debug, Clone, PartialEq)]
pub struct PopClosed {
    pub app_id: String,
    pub view_id: String,
    pub params: Option<Value>,
}

/// A window showing the Chromium engine's inspector page (developer mode). It is a plain, private web view: no Mini
/// token, no IPC, and it may only navigate on the validated broker's loopback port.
struct InspWin {
    url: String,
    title: String,
    page_id: Option<String>,
    origin_window: String,
    allowed_port: Arc<std::sync::atomic::AtomicU16>,
    // Drop order: the view, the layer, then the window.
    #[allow(dead_code)] // owned so the inspector page lives as long as its window
    view: WebView,
    #[allow(dead_code)]
    layer: Layer,
    window: Rc<Window>,
}

/// The update path only receives title setters; it cannot create, navigate, or focus a window.
fn update_inspector_titles<'a, F: FnMut(&str)>(windows: impl Iterator<Item = (Option<&'a str>, &'a mut String, F)>, page_id: &str, title: &str) -> usize {
    let mut updated = 0;
    for (page, stored, mut set_title) in windows {
        if page == Some(page_id) {
            set_title(title);
            *stored = title.to_owned();
            updated += 1;
        }
    }
    updated
}

/// Keep navigation on the broker's validated origin, including `/json/` and DevTools assets.
fn inspector_navigation_allowed(url: &str, port: u16) -> bool {
    url.starts_with(&format!("http://127.0.0.1:{port}/"))
}

const MAX_INSPECTORS: usize = 8;
/// How often the clipboard is looked at while a Mini window is on screen (macOS keeps no change notification).
const CLIPBOARD_POLL: std::time::Duration = std::time::Duration::from_millis(1500);
/// How often an idle page on screen has its URL looked at, for changes no event reports (`pushState`).
const URL_POLL_IDLE: std::time::Duration = std::time::Duration::from_secs(2);
/// How long after a press in a page, a command to a page or a noticed URL change the URL is looked at every tick: the
/// moments a single-page app changes its route, often several times in a row.
const URL_POLL_HOT: std::time::Duration = std::time::Duration::from_secs(5);

/// When [`Native::tick`] looks at the URLs of the pages on screen. Every tick while hot (see [`URL_POLL_HOT`]), else
/// every [`URL_POLL_IDLE`]. A look not taken while no page was on screen stays due, so a window coming back on screen
/// gets its look at the next tick, as before.
#[derive(Debug, Clone, Copy)]
struct UrlPoll {
    due: Instant,
    hot_until: Instant,
}

impl UrlPoll {
    fn new(now: Instant) -> Self {
        Self { due: now, hot_until: now }
    }

    /// Something that may change a page's URL without a load event happened: look every tick for a while.
    fn activity(&mut self, now: Instant) {
        self.hot_until = self.hot_until.max(now + URL_POLL_HOT);
    }

    /// Whether a tick at `now` should look (and so whether the 500 ms tick is wanted while a page is on screen).
    fn wanted(&self, now: Instant) -> bool {
        now >= self.due || now < self.hot_until
    }

    /// The next look, for the event loop's wake-up, when it is not wanted yet; a wanted one rides the tick instead (a
    /// past deadline would make the loop spin until the tick comes round).
    fn deadline(&self, now: Instant) -> Option<Instant> {
        (!self.wanted(now)).then_some(self.due)
    }

    fn looked(&mut self, now: Instant, changed: bool) {
        self.due = now + URL_POLL_IDLE;
        if changed {
            self.activity(now);
        }
    }
}

pub const PALETTE_WINDOW: &str = "palette";
pub const MENUBAR_WINDOW: &str = "menubar";
/// The notch island window (macOS, `island.notch`).
pub const ISLAND_WINDOW: &str = "island";

/// How an auxiliary window is dressed.
#[derive(Debug, Clone, Copy)]
enum AuxStyle {
    /// Floating glass panel with this corner radius (palette, menu bar popover).
    Glass(f64),
    /// The quick-entry palette: floating glass that takes the keyboard without activating Mini (macOS; elsewhere as `Glass`).
    QuickEntry(f64),
    /// The notch island: above the menu bar, no glass, no shadow; the page draws the shape.
    Island,
}
const PALETTE_W: f64 = 680.0;
const PALETTE_H: f64 = 470.0;
const MENUBAR_W: f64 = 328.0;
const MENUBAR_H: f64 = 380.0;
/// How long a hidden palette or menu bar popover keeps its webview (and the WebContent process behind it): reopening
/// within this is instant; after it the window is let go and the next open builds it again, as its first open did.
const AUX_KEEP_HIDDEN: std::time::Duration = std::time::Duration::from_secs(60);
/// Hidden auxiliary webviews are let go only on macOS (the one platform where an auxiliary window is already dropped
/// mid-session, the island).
const RELEASE_HIDDEN_AUX: bool = Os::current().is_mac();

/// When a hidden palette or menu bar popover is let go: [`AUX_KEEP_HIDDEN`] after it was hidden (at once if memory was
/// already tight), never while shown.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
struct AuxIdle(Option<Instant>);

impl AuxIdle {
    fn shown(&mut self) {
        self.0 = None;
    }

    /// Hidden at `now`; under `pressure` Warning or worse the deadline is `now`, so the next deadline check lets it go.
    fn hidden(&mut self, now: Instant, pressure: PressureLevel) {
        self.0 = Some(if pressure >= PressureLevel::Warning { now } else { now + AUX_KEEP_HIDDEN });
    }

    fn deadline(self) -> Option<Instant> {
        self.0
    }

    /// Hidden for the whole grace period.
    fn due(self, now: Instant) -> bool {
        self.0.is_some_and(|d| d <= now)
    }
}

/// Whether a palette or menu bar popover is let go now: never while shown, nor if it was never hidden on a platform
/// that releases (`idle` unset); otherwise once hidden for [`AUX_KEEP_HIDDEN`], or at once when memory is tight
/// (`pressure` Warning or worse).
fn aux_release_due(shown: bool, idle: AuxIdle, now: Instant, pressure: PressureLevel) -> bool {
    !shown && idle.deadline().is_some() && (pressure >= PressureLevel::Warning || idle.due(now))
}

struct AuxWin {
    view: WebView,
    #[allow(dead_code)]
    layer: Layer,
    window: Rc<Window>,
    shown: bool,
    /// Palette and menu bar popover only: when this hidden window is let go.
    idle: AuxIdle,
    /// The window takes the keyboard without activating Mini (the quick-entry palette on macOS).
    non_activating: bool,
}

pub struct Native {
    // Field order is drop order: pages first, then the windows (shell views, then windows), then contexts.
    children: HashMap<String, Child>,
    /// Inspector windows of the Chromium engine (`insp_N`), by our id.
    inspectors: BTreeMap<String, InspWin>,
    /// Floating global command palette window (`palette`).
    palette: Option<AuxWin>,
    /// Floating menu bar extra popover window (`menubar`).
    menubar: Option<AuxWin>,
    /// The notch island window (`island`): exists only while the setting is on.
    island: Option<AuxWin>,
    /// `island.notch` as the host last reported it.
    island_on: bool,
    /// The island shows its expanded card (the pointer is over it).
    island_expanded: bool,
    /// A disposable desktop rehearsal leaves system services alone.
    desktop_services: bool,
    /// In-memory clipboard history (cleared immediately when locked).
    clipboard: crate::clipboard::ClipboardHistory,
    /// Cached list of installed OS applications and when it was last refreshed.
    system_apps: Vec<crate::sysapps::SystemApp>,
    system_apps_scanned_at: Option<Instant>,
    /// A scan runs on a background thread right now: never start a second one.
    system_apps_scanning: Arc<std::sync::atomic::AtomicBool>,
    /// Writes the window-state files off the main thread.
    saver: crate::window_state::Saver,
    /// When the clipboard is looked at next (macOS, while a window is visible); `None`: not polled.
    next_clipboard_poll: Option<Instant>,
    /// Whether the host currently reports Mini as locked.
    locked: bool,
    /// The OS memory pressure last settled ([`Native::release_hidden_aux_now`]); Warning or worse lets hidden aux go at once.
    pressure: PressureLevel,
    /// Latest redacted background snapshot JSON for the menu bar popover.
    last_snapshot: Value,
    /// The main shell's latest summary of what Mini is doing, relayed to the menu bar popover (crate::glance).
    glance: crate::glance::GlanceCache,
    /// Developer mode as the host last said: shell and page views allow their own inspector while it is on.
    developer_mode: bool,
    /// Reduce transparency is "Off" in Settings: windows keep their glass under the system's Reduce Transparency.
    forced_glass: bool,
    #[cfg(any(target_os = "linux", windows))]
    keepers: HashMap<Store, Keeper>,
    /// `main` first, then pop-outs by id.
    windows: BTreeMap<String, WinCtx>,
    /// Background Mini: the main window is hidden (closed with the process kept). It keeps its shell and pages, so showing it
    /// again restores the state with nothing reloaded.
    main_hidden: std::cell::Cell<bool>,
    /// The main window's runtime, made once per launch.
    main_runtime_id: String,
    /// App windows in the order they last had the keyboard, most recent last.
    last_focused: Vec<String>,
    contexts: Contexts,
    /// tao's window ids to ours.
    by_tao: HashMap<WindowId, String>,
    next_window: u64,
    /// Stores that already have a download hook (Linux shares one hook per store; unused on macOS).
    download_hook_stores: HashSet<Store>,
    registry: Registry,
    sink: Arc<dyn EventSink>,
    /// Prompts waiting for an answer, remembered permissions and cookie policies (automation).
    shared: Rc<Shared>,
    active: ActiveMap,
    downloads: Option<PathBuf>,
    notify: Notify,
    /// Limits `nativeClick` / `windowBlur` calls into the shells (see [`crate::edge`]).
    edge: Debounce,
    /// Shells loaded again after their web content process ended ([`NativeNote::ShellGone`]).
    shell_revivals: ShellRevivals,
    profile: PathBuf,
    pop_states: PopStates,
    pop_states_dirty: bool,
    /// When the pages on screen next have their URL looked at ([`Native::tick`]).
    url_poll: UrlPoll,
    /// The pop-outs that are open, saved for the next launch (`windows-open.json`).
    open_pops: OpenPops,
    /// No saving of the open set: while the saved windows come back, and once the app is quitting (the windows that
    /// close then are still "open" for the next launch).
    open_pops_frozen: bool,
    /// The app is quitting: every window was hidden at once ([`Native::hide_for_quit`]) and nothing brings one back.
    quitting: bool,
    /// Pages that moved while their window's overlay holds occlusion, by window then page: only the latest place of
    /// each page is kept, and [`Native::flush_occlusion_moves`] tells each shell once per event-loop pass.
    occlusion_moves: BTreeMap<String, BTreeMap<String, Value>>,
    /// The workspace the open pop-outs belong to (their key in `open_pops`); [`POP_WORKSPACE`] until the host says.
    pop_workspace: String,
    // What every new window's shell needs.
    dev_tools: bool,
    vibrant: bool,
    make_ipc: MakeIpc,
    /// The page each window shows now: every shell message is judged by the page that sent it (see [`crate::ipc::admit`]).
    bridges: crate::ipc::Bridges,
    /// The running host's shell (`environments.local`, also what the auxiliary windows load) and the remote
    /// environments a window can be switched to.
    environments: Environments,
    /// The main window's title on local.
    local_title: String,
    /// Windows: what is behind the windows (Mica, Acrylic or nothing).
    #[cfg(windows)]
    backdrop: crate::win::Backdrop,
    /// Windows: the backdrop this start asked for (an opaque `backdrop` then means the system could not draw it).
    #[cfg(windows)]
    backdrop_wanted: crate::win::Backdrop,
}

pub struct MainView<'a> {
    pub window: Rc<Window>,
    pub profile: &'a Path,
    pub dev_tools: bool,
    pub desktop_services: bool,
    pub make_ipc: MakeIpc,
    pub notify: Notify,
    /// The window is glass: the shell keeps its chrome transparent (macOS vibrancy, Windows Mica or Acrylic).
    pub vibrant: bool,
    /// What the shell painted behind everything at the last start (window_state::Ground), for the first frame.
    pub ground: Option<crate::window_state::Ground>,
    /// The running host's shell and the remote environments.
    pub environments: Environments,
    /// The environment the main window was on at the last quit (`None`: local).
    pub environment: Option<EnvironmentId>,
    #[cfg(windows)]
    pub backdrop: crate::win::Backdrop,
    #[cfg(windows)]
    pub backdrop_wanted: crate::win::Backdrop,
}

/// What building one shell webview needs besides the window.
struct ShellSpec {
    /// The shell's ground at the last start: the web view and the window's appearance start from it (main window only).
    ground: Option<crate::window_state::Ground>,
    window_id: String,
    /// The environment the shell shows: `None` for the running host. A remote one gets its own data store.
    env: Option<EnvironmentId>,
    url: String,
    /// The init scripts and engine switches: from `env`'s binding ([`ShellSetup::for_binding`]).
    setup: ShellSetup,
    host_url: String,
    dev_tools: bool,
    desktop_services: bool,
    vibrant: bool,
    ipc: Box<dyn Fn(String) + 'static>,
    /// The per-window secret the shell's init script adds to every IPC message.
    ipc_nonce: String,
    notify: Notify,
}

/// The platform as the shell names it (`window.__MINI__.platform`).
const PLATFORM: &str = Os::current().id();

/// The geometry of a window while it is normal; when it is maximized, full screen or minimized, the last
/// normal geometry (with the maximized flag). The environment is carried over from `last`: geometry never changes it.
pub fn capture_state(window: &Window, last: WindowState) -> WindowState {
    let maximized = window.is_maximized();
    // In full screen the frame from before it stays, and so does whether that frame was maximized.
    #[cfg(target_os = "macos")]
    let full = window.fullscreen().is_some() || crate::macos::is_full_screen(window);
    #[cfg(not(target_os = "macos"))]
    let full = window.fullscreen().is_some();
    if full {
        return WindowState { fullscreen: true, ..last };
    }
    if maximized || window.is_minimized() {
        return WindowState { maximized, fullscreen: false, ..last };
    }
    let sf = window.scale_factor();
    let size = window.inner_size().to_logical::<f64>(sf);
    let pos = window.outer_position().ok().map(|p| p.to_logical::<f64>(sf));
    WindowState { width: size.width, height: size.height, x: pos.map(|p| p.x), y: pos.map(|p| p.y), maximized: false, fullscreen: false, environment: last.environment }
}

fn monitor_rects(target: &EventLoopWindowTarget<UserEvent>) -> Vec<MonitorRect> {
    target
        .available_monitors()
        .map(|m| {
            let sf = m.scale_factor();
            let p = m.position().to_logical::<f64>(sf);
            let s = m.size().to_logical::<f64>(sf);
            (p.x, p.y, s.width, s.height)
        })
        .collect()
}

fn tray_logical_anchor(target: &EventLoopWindowTarget<UserEvent>, px: f64, py: f64, pw: f64, ph: f64) -> (f64, f64, f64, f64) {
    for m in target.available_monitors() {
        let mp = m.position();
        let ms = m.size();
        let (mx, my, mw, mh) = (mp.x as f64, mp.y as f64, ms.width as f64, ms.height as f64);
        if px >= mx && px < mx + mw && py >= my && py < my + mh {
            let sf = m.scale_factor();
            return (px / sf, py / sf, pw / sf, ph / sf);
        }
    }
    let sf = target.available_monitors().next().map(|m| m.scale_factor()).unwrap_or(1.0);
    (px / sf, py / sf, pw / sf, ph / sf)
}

/// The Downloads folder, created on demand (Windows: the known folder, which may be redirected).
#[cfg(windows)]
pub fn downloads_dir() -> Option<PathBuf> {
    crate::win::downloads_dir()
}

/// `$HOME/Downloads`, created on demand.
#[cfg(not(windows))]
pub fn downloads_dir() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    let dir = home.join("Downloads");
    let _ = std::fs::create_dir_all(&dir);
    Some(dir)
}

/// Keep a download inside the downloads folder, whatever name the page suggested.
pub fn confine_download(downloads: &Path, wanted: &Path) -> PathBuf {
    if wanted.parent() == Some(downloads) && wanted.file_name().is_some() {
        return wanted.to_path_buf();
    }
    let name = wanted
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty() && *n != "." && *n != "..")
        .unwrap_or("download");
    downloads.join(name)
}

impl Native {
    pub fn new(view: MainView<'_>, registry: Registry, sink: Arc<dyn EventSink>) -> anyhow::Result<Native> {
        let MainView { window, profile, dev_tools, desktop_services, make_ipc, notify, vibrant, ground, environments, environment, #[cfg(windows)] backdrop, #[cfg(windows)] backdrop_wanted } = view;
        #[allow(unused_mut)]
        let mut contexts = Contexts::new(profile);

        // The main window opens on local at once; a remembered environment is opened in the background and the
        // window switches to it when that succeeds (see `Native::start_restore`), so launch never waits on it.
        let local_title = window.title();
        let binding = environments.local.clone();
        // Per-window secret the shell's init script (main frame only) adds to every IPC message.
        let ipc_nonce = crate::ipc::new_nonce();
        let main_runtime_id = crate::ipc::new_runtime_id();
        let mut bridges = crate::ipc::Bridges::default();
        let main_sender = bridges.issue(MAIN_WINDOW, binding.env);
        let spec = ShellSpec {
            ground,
            window_id: MAIN_WINDOW.to_string(),
            env: binding.env,
            url: binding.url.clone(),
            setup: ShellSetup::for_binding(
                &binding,
                &scripts::WindowInit { window_id: MAIN_WINDOW, pop: false, runtime_id: &main_runtime_id },
                dev_tools,
                &ipc_nonce,
                vibrant,
            ),
            host_url: binding.url.clone(),
            dev_tools,
            desktop_services,
            vibrant,
            ipc: make_ipc(main_sender.clone(), Rc::downgrade(&window)),
            ipc_nonce,
            notify: notify.clone(),
        };
        let (main, layer) = build_shell(&mut contexts, &window, spec)?;
        // Every page (and every pop-out's shell) shares the shell's WebView2 environment (and so its browser processes).
        #[cfg(windows)]
        {
            contexts.env = Some(main.environment());
        }
        window_chrome(&window, &main, false);
        bridges.install(&main_sender);

        let mut by_tao = HashMap::new();
        by_tao.insert(window.id(), MAIN_WINDOW.to_string());
        let mut windows = BTreeMap::new();
        windows.insert(
            MAIN_WINDOW.to_string(),
            WinCtx { glass: Default::default(), main, layer, window, kind: WinKind::Main, occlusion: Occlusion::with_mode(window_occlusion_mode()), viewport: Viewport::default(), full_width: None, binding, remembered: Remembered::new(environment), generation: Generation::default(), refused: HashSet::new(), full_screen: false },
        );

        let shared = Shared::new(profile, registry.clone(), sink.clone());
        Ok(Native {
            children: HashMap::new(),
            inspectors: BTreeMap::new(),
            palette: None,
            menubar: None,
            island: None,
            island_on: false,
            island_expanded: false,
            desktop_services,
            clipboard: crate::clipboard::ClipboardHistory::default(),
            system_apps: Vec::new(),
            system_apps_scanned_at: None,
            system_apps_scanning: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            saver: crate::window_state::Saver::spawn(),
            next_clipboard_poll: None,
            locked: false,
            pressure: PressureLevel::Normal,
            glance: crate::glance::GlanceCache::default(),
            last_snapshot: json!({
                "locked": false,
                "services": 0,
                "routines": 0,
                "pendingApprovals": 0,
                "pausedUntil": Value::Null,
                "keepRunning": false,
            }),
            developer_mode: false,
            forced_glass: false,
            #[cfg(any(target_os = "linux", windows))]
            keepers: HashMap::new(),
            windows,
            main_hidden: std::cell::Cell::new(false),
            main_runtime_id,
            last_focused: vec![MAIN_WINDOW.to_string()],
            contexts,
            by_tao,
            next_window: 1,
            download_hook_stores: HashSet::new(),
            registry,
            sink,
            shared,
            active: Arc::new(Mutex::new(HashMap::new())),
            downloads: downloads_dir(),
            notify,
            edge: Debounce::default(),
            shell_revivals: ShellRevivals::default(),
            profile: profile.to_path_buf(),
            pop_states: PopStates::load(profile),
            pop_states_dirty: false,
            url_poll: UrlPoll::new(Instant::now()),
            open_pops: OpenPops::load(profile),
            open_pops_frozen: false,
            quitting: false,
            occlusion_moves: BTreeMap::new(),
            pop_workspace: POP_WORKSPACE.to_string(),
            dev_tools,
            vibrant,
            make_ipc,
            bridges,
            environments,
            local_title,
            #[cfg(windows)]
            backdrop,
            #[cfg(windows)]
            backdrop_wanted,
        })
    }

    #[cfg(any(target_os = "macos", windows))]
    fn build_main(builder: WebViewBuilder<'_>, window: &Window) -> anyhow::Result<(WebView, Layer)> {
        // As a child of the content view / window (not `build`), so child webviews can be stacked on top of it.
        let view = builder.build_as_child(window)?;
        // macOS: the file panel is Mini's, not wry's (which panics when macOS gives no panel).
        #[cfg(target_os = "macos")]
        if let Some(mtm) = objc2_foundation::MainThreadMarker::new() {
            use wry::WebViewExtMacOS as _;
            crate::auto_mac_ui::install_open_panel(mtm, &view.webview());
            // The shell's web view is the first one made, and every later one is the same class.
            crate::macos::give_pages_the_edit_chords(&view.webview());
        }
        Ok((view, ()))
    }

    #[cfg(target_os = "linux")]
    fn build_main(builder: WebViewBuilder<'_>, window: &Window) -> anyhow::Result<(WebView, Layer)> {
        use tao::platform::unix::WindowExtUnix;
        let vbox = window.default_vbox().ok_or_else(|| anyhow::anyhow!("the window has no GTK container"))?;
        let overlay = gtk::Overlay::new();
        vbox.pack_start(&overlay, true, true, 0);
        overlay.show();
        let view = builder.build_gtk(&overlay)?;
        // Diagnostics: MINI_WEBVIEW_CONSOLE=1 prints the shell's and app frames' console to stdout.
        if std::env::var("MINI_WEBVIEW_CONSOLE").is_ok_and(|v| v == "1") {
            use webkit2gtk::SettingsExt as _;
            if let Some(settings) = webkit2gtk::WebViewExt::settings(&view.webview()) {
                settings.set_enable_write_console_messages_to_stdout(true);
            }
        }
        let positions: Rc<std::cell::RefCell<HashMap<String, gtk::gdk::Rectangle>>> = Rc::default();
        {
            let positions = positions.clone();
            overlay.connect_get_child_position(move |_, child| positions.borrow().get(child.widget_name().as_str()).copied());
        }
        Ok((view, Layer { overlay, positions }))
    }

    // ------------------------------------------------------------ windows

    fn win(&self, id: &str) -> Option<&WinCtx> {
        self.windows.get(id)
    }

    /// Our id of a tao window (`main`, `win_2`, …).
    pub fn window_id_of(&self, id: WindowId) -> Option<&str> {
        self.by_tao.get(&id).map(String::as_str)
    }

    pub fn is_pop(&self, id: &str) -> bool {
        matches!(self.win(id).map(|w| &w.kind), Some(WinKind::Pop(_)))
    }

    pub fn is_inspector(&self, id: &str) -> bool {
        self.inspectors.contains_key(id)
    }

    /// The menu accelerator reaches us even when the shell is not the native first responder.
    pub fn inspect_focused(&self) {
        let Some((id, _)) = self.windows.iter().find(|(_, w)| w.window.is_focused()) else { return };
        if self.developer_mode {
            #[cfg(target_os = "macos")]
            if let Some(child) = self.children.values().find(|c| c.window == *id && crate::macos::has_keyboard_focus(&c.view.webview())) {
                if let Err(error) = inspect_view(child, None, None) { tracing::warn!(%error, "Could not inspect the focused page"); }
                return;
            }
        }
        self.run_in_shell_of(id, &scripts::shell_command_script("browser.inspect"));
    }

    pub fn focus_shell_of(&self, win: &str) {
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get(win) {
            crate::macos::focus_webview(&w.main.webview());
        }
        #[cfg(not(target_os = "macos"))]
        let _ = win;
    }

    /// Show the engine's inspector page in its own window (`devtools.window`, from the host only). The address was
    /// validated by the capability; it is checked again here because this is what loads it.
    pub fn open_inspector(&mut self, target: &EventLoopWindowTarget<UserEvent>, url: &str, title: &str, page_id: Option<String>, origin_window: Option<String>) -> MiniResult<Value> {
        if !self.desktop_services {
            return Err(MiniError::forbidden("Inspector windows are unavailable in a hidden desktop rehearsal."));
        }
        let port = automation::validate_inspector_url(url)?;
        let origin_window = origin_window.or_else(|| self.windows.iter().find(|(_, w)| w.window.is_focused()).map(|(id, _)| id.clone()));
        if let Some(w) = self.inspectors.values_mut().find(|w| match &page_id {
            Some(page) => w.page_id.as_ref() == Some(page),
            None => w.url == url,
        }) {
            if w.url != url {
                let previous_port = w.allowed_port.swap(port, std::sync::atomic::Ordering::Relaxed);
                if let Err(error) = w.view.load_url(url) {
                    w.allowed_port.store(previous_port, std::sync::atomic::Ordering::Relaxed);
                    return Err(to_mini(error));
                }
                w.url = url.to_string();
            }
            if w.title != title {
                w.window.set_title(title);
                w.title = title.to_string();
            }
            if let Some(origin) = origin_window { w.origin_window = origin; }
            w.window.set_minimized(false);
            focus_os_window(&w.window);
            let _ = w.view.focus();
            return Ok(json!({}));
        }
        if self.inspectors.len() >= MAX_INSPECTORS {
            return Err(MiniError::new(ErrorCode::Conflict, "Too many inspectors are open. Close one and try again."));
        }
        let window = Rc::new(
            WindowBuilder::new()
                .with_title(title.to_string())
                .with_inner_size(LogicalSize::new(1100.0, 760.0))
                .with_min_inner_size(LogicalSize::new(480.0, 320.0))
                .build(target)
                .map_err(|e| MiniError::internal(format!("Mini could not open the inspector window: {e}")))?,
        );
        let size = window.inner_size().to_logical::<f64>(window.scale_factor());
        let full = Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height };
        let allowed_port = Arc::new(std::sync::atomic::AtomicU16::new(port));
        let navigation_port = allowed_port.clone();
        let builder = WebViewBuilder::new()
            .with_url(url)
            .with_incognito(true)
            .with_devtools(true)
            .with_bounds(full.to_rect())
            .with_clipboard(self.desktop_services)
            .with_accept_first_mouse(true)
            .with_navigation_handler(move |u| inspector_navigation_allowed(&u, navigation_port.load(std::sync::atomic::Ordering::Relaxed)))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny);
        let (view, layer) = Native::build_main(builder, &window).map_err(|e| MiniError::internal(format!("Mini could not open the inspector: {e}")))?;
        focus_os_window(&window);
        let _ = view.focus();
        let id = format!("insp_{}", self.next_window);
        self.next_window += 1;
        self.by_tao.insert(window.id(), id.clone());
        self.inspectors.insert(id, InspWin { url: url.to_string(), title: title.to_string(), page_id, origin_window: origin_window.unwrap_or_else(|| MAIN_WINDOW.to_string()), allowed_port, view, layer, window });
        Ok(json!({}))
    }

    pub fn close_inspector(&mut self, id: &str) -> bool {
        let Some(w) = self.inspectors.remove(id) else { return false };
        self.by_tao.remove(&w.window.id());
        let restore_focus = w.window.is_focused();
        let origin = w.origin_window.clone();
        w.window.set_visible(false);
        drop(w);
        if restore_focus && !self.quitting {
            if let Some(origin) = self.windows.get(&origin).filter(|w| (origin != MAIN_WINDOW || self.main_visible()) && w.window.is_visible()) {
                focus_ctx(origin);
            } else if self.main_visible() {
                focus_ctx(&self.windows[MAIN_WINDOW]);
            } else if let Some(next) = self.primary().and_then(|p| self.windows.get(p)) {
                focus_ctx(next);
            }
        }
        true
    }

    fn close_inspectors_for_page(&mut self, page_id: &str) -> usize {
        let ids: Vec<_> = self.inspectors.iter().filter(|(_, w)| w.page_id.as_deref() == Some(page_id)).map(|(id, _)| id.clone()).collect();
        for id in &ids { self.close_inspector(id); }
        ids.len()
    }

    /// Keep an inspector's view as large as its window (macOS and Windows child views do not follow by themselves).
    pub fn resize_inspector(&mut self, id: &str) {
        #[cfg(any(target_os = "macos", windows))]
        if let Some(w) = self.inspectors.get(id) {
            let size = w.window.inner_size().to_logical::<f64>(w.window.scale_factor());
            let _ = w.view.set_bounds(Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height }.to_rect());
        }
        #[cfg(target_os = "linux")]
        let _ = id;
    }

    /// Developer mode changed (`devtools.mode`): the shell views (and with them Mini's own app frames) and every page view
    /// get, or lose, the engine's own Inspect Element.
    fn set_developer_mode(&mut self, enabled: bool) {
        self.developer_mode = enabled;
        for w in self.windows.values() {
            set_view_devtools(&w.main, enabled);
        }
        if let Some(p) = &self.palette {
            set_view_devtools(&p.view, enabled);
        }
        if let Some(m) = &self.menubar {
            set_view_devtools(&m.view, enabled);
        }
        for c in self.children.values() {
            set_view_devtools(&c.view, enabled);
        }
        if !enabled {
            let open: Vec<String> = self.inspectors.keys().cloned().collect();
            for id in open {
                self.close_inspector(&id);
            }
        }
    }

    /// Whether the 500 ms tick has work: pages on screen whose URL may change without an event, or window geometry to
    /// save. Pages in a hidden, minimized or fully covered window are not polled (their next look is when the window
    /// is back on screen), so a Mini with no window on screen sleeps until an event arrives. The clipboard has its own,
    /// slower, visibility-gated schedule ([`Native::tick_clipboard`]). Idle pages on screen are looked at every
    /// [`URL_POLL_IDLE`] through [`Native::next_deadline`]; the tick runs only while a look is due or hot ([`UrlPoll`]).
    pub fn needs_tick(&self) -> bool {
        let geometry_dirty = self.pop_states_dirty || self.windows.values().any(|w| matches!(&w.kind, WinKind::Pop(p) if p.dirty));
        let url_wanted = self.url_poll.wanted(Instant::now());
        tick_needed(self.children.values().map(|c| url_wanted && self.window_on_screen(&c.window)), geometry_dirty)
    }

    /// The idle URL look, as a wake-up, while a page is on screen (none on screen: nothing to look at, so no wake-up).
    fn url_poll_deadline(&self, now: Instant) -> Option<Instant> {
        self.url_poll.deadline(now).filter(|_| self.children.values().any(|c| self.window_on_screen(&c.window)))
    }

    /// Whether the window `id` is on screen: shown, not minimized, and (macOS) not entirely covered by other windows.
    fn window_on_screen(&self, id: &str) -> bool {
        self.windows.get(id).is_some_and(|w| on_screen(&w.window))
    }

    /// Bring the main window to the front (a pop-out asked for something in it). A hidden main window is shown, and every
    /// shell learns that it is back.
    pub fn focus_main(&self) {
        let w = &self.windows[MAIN_WINDOW];
        let was_hidden = self.main_hidden.replace(false);
        if was_hidden {
            w.window.set_visible(true);
        }
        focus_ctx(w);
        if was_hidden {
            self.push_windows(None);
        }
    }

    /// Close the main window without ending the process (background Mini, or other windows are open). The window, its shell
    /// and its pages stay alive, only hidden. It no longer counts as a window that had the keyboard: the pop-out that had
    /// it last gets it (as when a pop-out closes), and the shells learn that the main window is off screen and which
    /// window is the primary one now. [`Native::focus_main`] brings it back.
    pub fn hide_main(&mut self) {
        let was_hidden = self.main_hidden.replace(true);
        self.windows[MAIN_WINDOW].window.set_visible(false);
        let next = front_after_main_hides(&mut self.last_focused, |id| matches!(self.windows.get(id).map(|w| &w.kind), Some(WinKind::Pop(_))));
        if let Some(w) = next.as_deref().and_then(|id| self.windows.get(id)) {
            focus_ctx(w);
        }
        if !was_hidden {
            self.push_windows(None);
        }
    }

    /// Bring an app window to the front: un-minimized and focused, the main window shown if it was hidden. `false` when
    /// there is no such window.
    pub fn focus_window(&self, id: &str) -> bool {
        if id == MAIN_WINDOW {
            self.focus_main();
            return true;
        }
        let Some(w) = self.win(id) else { return false };
        focus_ctx(w);
        true
    }

    /// Is `id` an open app window (the main window or a pop-out)?
    pub fn has_window(&self, id: &str) -> bool {
        self.windows.contains_key(id)
    }

    /// The environment app window `id` shows (`Some(None)` for the running host), or `None` when there is no such
    /// window.
    pub fn window_environment(&self, id: &str) -> Option<Option<EnvironmentId>> {
        self.windows.get(id).map(|w| w.binding.env)
    }

    /// An app window got the keyboard: remember the order. `true` when the primary window changed.
    pub fn focused(&mut self, id: &str) -> bool {
        if !self.windows.contains_key(id) {
            return false;
        }
        let before = self.primary().map(str::to_string);
        self.last_focused.retain(|w| w != id);
        self.last_focused.push(id.to_string());
        before.as_deref() != self.primary()
    }

    /// The app window on screen that had the keyboard last: the one that answers a host `view.open`.
    pub fn primary(&self) -> Option<&str> {
        self.last_focused.iter().rev().map(String::as_str).find(|id| self.windows.contains_key(*id) && (*id != MAIN_WINDOW || self.main_visible()))
    }

    /// Make sure the main window is usable after it comes back: when it is smaller than its minimum or off every screen
    /// it is brought back in; otherwise the size the person set is left alone.
    pub fn restore_main_size(&self) {
        let w = &self.windows[MAIN_WINDOW];
        let window = &w.window;
        if window.is_maximized() || window.fullscreen().is_some() {
            return;
        }
        let monitors = monitors_of(window);
        let now = capture_state(window, WindowState::default());
        // A window shrunk to the strip is narrow on purpose.
        let min = if w.full_width.is_some() { (STRIP_MIN_WIDTH, MIN_HEIGHT) } else { (MIN_WIDTH, MIN_HEIGHT) };
        let too_small = now.width < min.0 || now.height < min.1;
        let off_screen = match (now.x, now.y) {
            (Some(x), Some(y)) if !monitors.is_empty() => {
                let (cx, cy) = (x + now.width / 2.0, y + now.height / 2.0);
                !monitors.iter().any(|&(mx, my, mw, mh)| cx >= mx && cx < mx + mw && cy >= my && cy < my + mh)
            }
            _ => false,
        };
        if !too_small && !off_screen {
            return;
        }
        let fixed = now.sanitized_with(&monitors, min, (crate::window_state::DEFAULT_WIDTH, crate::window_state::DEFAULT_HEIGHT));
        window.set_inner_size(LogicalSize::new(fixed.width, fixed.height));
        if let (Some(x), Some(y)) = (fixed.x, fixed.y) {
            window.set_outer_position(LogicalPosition::new(x, y));
        }
        tracing::debug!(width = fixed.width, height = fixed.height, "the main window was brought back to a usable size");
    }

    /// The main window's geometry as it is remembered (see [`capture_state`]); in the strip, its full-stage width.
    pub fn main_state(&self, last: WindowState) -> WindowState {
        let w = &self.windows[MAIN_WINDOW];
        WindowState { environment: w.remembered.saved(), ..remembered(capture_state(&w.window, last), w.full_width) }
    }

    /// The environment the main window remembers (what [`Native::main_state`] writes).
    pub fn main_environment(&self) -> Option<EnvironmentId> {
        self.win(MAIN_WINDOW).and_then(|w| w.remembered.saved())
    }

    /// Stage mode: shrink the window to the launcher strip, or bring back its full-stage width. The left edge and the
    /// height stay. Nothing happens in full screen; a maximized window is restored first.
    pub fn stage(&mut self, id: &str, op: StageOp) {
        let Some(w) = self.windows.get_mut(id) else { return };
        let window = &w.window;
        if window.fullscreen().is_some() {
            return;
        }
        if window.is_maximized() {
            window.set_maximized(false);
        }
        let sf = window.scale_factor();
        let size = window.inner_size().to_logical::<f64>(sf);
        let pos = window.outer_position().ok().map(|p| p.to_logical::<f64>(sf));
        let full_min = w.full_min();
        let width = match op {
            StageOp::Strip { width } => {
                // Only the first step into the strip records the width to come back to.
                if w.full_width.is_none() {
                    w.full_width = Some(size.width.max(full_min.0));
                }
                window.set_min_inner_size(Some(LogicalSize::new(STRIP_MIN_WIDTH, full_min.1)));
                strip_width(width, full_min.0)
            }
            StageOp::Full => {
                let width = full_stage_width(w.full_width.take(), size.width, full_min.0, monitor_of(window).map(|m| m.2));
                window.set_min_inner_size(Some(LogicalSize::new(full_min.0, full_min.1)));
                width
            }
        };
        if (width - size.width).abs() >= 0.5 {
            window.set_inner_size(LogicalSize::new(width, size.height));
            // Keep the left edge (and the top) where they were, whatever the platform anchors a resize on.
            if let Some(p) = pos {
                window.set_outer_position(LogicalPosition::new(p.x, p.y));
            }
        }
        tracing::debug!(window = %id, ?op, width, "stage resize");
    }

    /// Make a window wider at one edge by `by` logical pixels, no further than its screen. Nothing happens while it is
    /// maximized, full screen or shrunk to the strip. (tao reports whole monitors, not the area free of bars and docks.)
    pub fn grow(&mut self, id: &str, edge: GrowEdge, by: f64) {
        let Some(w) = self.windows.get(id) else { return };
        let window = &w.window;
        if window.is_maximized() || window.fullscreen().is_some() || window.is_minimized() || w.full_width.is_some() {
            return;
        }
        let GrowEdge::Right = edge;
        let sf = window.scale_factor();
        let size = window.inner_size().to_logical::<f64>(sf);
        let Some(pos) = window.outer_position().ok().map(|p| p.to_logical::<f64>(sf)) else { return };
        let width = grown_width(pos.x, size.width, by, monitor_of(window));
        if width - size.width >= 0.5 {
            window.set_inner_size(LogicalSize::new(width, size.height));
            window.set_outer_position(LogicalPosition::new(pos.x, pos.y));
        }
    }

    /// A pop-out's shell reported the views it shows now. `true` when the list changed.
    pub fn set_views(&mut self, id: &str, views: Vec<WindowInfo>) -> bool {
        let Some(WinCtx { kind: WinKind::Pop(p), .. }) = self.windows.get_mut(id) else { return false };
        if p.views == views {
            return false;
        }
        p.views = views.clone();
        self.registry.set_window_views(id, views);
        true
    }

    /// The title a window goes by in another window's shell (the magnetic banner).
    pub fn window_title(&self, id: &str) -> String {
        match self.win(id) {
            Some(WinCtx { kind: WinKind::Pop(p), .. }) => p.title.clone(),
            Some(w) => w.window.title(),
            None => String::new(),
        }
    }

    /// Logical outer rectangles of the app windows on screen (not hidden, minimized or full screen), for magnetic proximity.
    pub fn window_rects(&self) -> Vec<(String, magnet::Rect)> {
        self.windows
            .iter()
            .filter(|(id, w)| (id.as_str() != MAIN_WINDOW || self.main_visible()) && !w.window.is_minimized() && w.window.fullscreen().is_none())
            .filter_map(|(id, w)| {
                let sf = w.window.scale_factor();
                let pos = w.window.outer_position().ok()?.to_logical::<f64>(sf);
                let size = w.window.outer_size().to_logical::<f64>(sf);
                Some((id.clone(), magnet::Rect { x: pos.x, y: pos.y, w: size.width, h: size.height }))
            })
            .collect()
    }

    /// Is the main window on screen (not hidden by background Mini)?
    pub fn main_visible(&self) -> bool {
        !self.main_hidden.get()
    }

    /// How many pop-out windows are open (they count as windows for the Dock icon and for "the last window").
    pub fn pop_count(&self) -> usize {
        self.windows.values().filter(|w| matches!(w.kind, WinKind::Pop(_))).count()
    }

    /// The start of a login-item launch: the window exists (the shell loads in it) but is not shown.
    pub fn start_hidden(&mut self) {
        self.hide_main();
    }

    /// Open `req` in its own window, or bring the one that already shows it to the front. `from` is the window that asked:
    /// the new one is placed beside it (else beside the main window when that is on screen, else where the system likes).
    /// The new window is on the environment of `from`.
    pub fn open_window(&mut self, target: &EventLoopWindowTarget<UserEvent>, req: &WindowRequest, from: &str) -> Result<Opened, String> {
        let binding = self.win(from).map_or_else(|| self.environments.local.clone(), |w| w.binding.clone());
        let remembered = Remembered::new(binding.env);
        self.open_window_placed(target, req, from, None, binding, remembered)
    }

    /// [`Native::open_window`], with the geometry to use when it is a restored window (else the one remembered for the view)
    /// and the environment it is on (and remembers). Only a window on the same environment is reused.
    fn open_window_placed(
        &mut self,
        target: &EventLoopWindowTarget<UserEvent>,
        req: &WindowRequest,
        from: &str,
        placed: Option<WindowState>,
        binding: Binding,
        remembered: Remembered,
    ) -> Result<Opened, String> {
        let plan = resolve_pop_open(
            self.windows.iter().filter(|(_, w)| w.binding.env == binding.env).filter_map(|(id, w)| match &w.kind {
                WinKind::Pop(p) => Some((id.as_str(), p.app_id.as_str(), p.view_id.as_str(), p.params.as_ref(), p.views.as_slice())),
                _ => None,
            }),
            req,
        );
        match plan {
            PopOpenPlan::ReuseInstance(win_id) => {
                if let Some(w) = self.windows.get(&win_id) {
                    let mut answer_later = false;
                    if let WinKind::Pop(p) = &w.kind {
                        if let Some(params) = &req.params {
                            // `p.params` (what "move back" carries) follows only what the shell accepts (`PopHandoffAnswered`).
                            let mut handoff = p.handoff.borrow_mut();
                            match handoff.deliver_from(from, &req.nonce, params)? {
                                Admit::Now => {
                                    let seq = handoff.next_post();
                                    drop(handoff);
                                    post_handoff(&w.main, &self.notify, from, &win_id, req.nonce.clone(), params.clone(), seq);
                                }
                                Admit::Held => expire_handoff_later(&self.notify, &win_id, &req.nonce),
                            }
                            answer_later = true;
                        }
                    }
                    focus_ctx(w);
                    return Ok(Opened { window_id: win_id, reused: true, answer_later });
                }
            }
            PopOpenPlan::ReuseMatching(id) => {
                if let Some(w) = self.windows.get(&id) {
                    focus_ctx(w);
                    return Ok(Opened { window_id: id, reused: true, answer_later: false });
                }
            }
            PopOpenPlan::NotFound => return Err("pop_not_found".to_string()),
            PopOpenPlan::CreateNew => {}
        }
        let open = self.windows.values().filter(|w| matches!(w.kind, WinKind::Pop(_))).count();
        if open >= MAX_POP_WINDOWS {
            return Err("Too many windows are open. Close one and try again.".to_string());
        }
        let key = pop_key(&req.app_id, &req.view_id);
        let monitors = monitor_rects(target);
        let anchor = {
            let on_screen = |id: &str| self.windows.get(id).filter(|w| (id != MAIN_WINDOW || self.main_visible()) && !w.window.is_minimized());
            on_screen(from).or_else(|| on_screen(MAIN_WINDOW)).and_then(|w| w.window.outer_position().ok().map(|p| p.to_logical::<f64>(w.window.scale_factor()))).map(|p| (p.x, p.y))
        };
        let geometry = match placed {
            Some(state) => place_pop(Some(state), anchor, open, &monitors),
            None => place_pop(self.pop_states.get(&key), anchor, open, &monitors),
        };

        let mut wb = WindowBuilder::new()
            .with_title(req.title.clone())
            .with_inner_size(LogicalSize::new(geometry.width, geometry.height))
            .with_min_inner_size(LogicalSize::new(POP_MIN_WIDTH, POP_MIN_HEIGHT))
            .with_maximized(geometry.maximized);
        if let (Some(x), Some(y)) = (geometry.x, geometry.y) {
            wb = wb.with_position(LogicalPosition::new(x, y));
        }
        // The same title bar as the main window (titlebar.rs): on macOS transparent over glass with the traffic lights in the
        // shell's slim bar; on Windows and Linux the native one.
        wb = crate::titlebar::TitleBar::current().apply(wb);
        #[cfg(target_os = "macos")]
        {
            wb = wb.with_transparent(true);
        }
        #[cfg(windows)]
        if self.backdrop != crate::win::Backdrop::None {
            wb = wb.with_transparent(true);
        }
        let window = Rc::new(wb.build(target).map_err(|e| format!("Mini could not open a new window: {e}"))?);
        #[cfg(windows)]
        crate::win::apply_backdrop(&window, self.backdrop);

        let id = format!("win_{}", self.next_window);
        self.next_window += 1;
        let ipc_nonce = crate::ipc::new_nonce();
        let runtime_id = crate::ipc::new_runtime_id();
        let sender = self.bridges.issue(&id, binding.env);
        let spec = ShellSpec {
            ground: None,
            window_id: id.clone(),
            env: binding.env,
            url: crate::ipc::pop_url(&binding.url, req),
            setup: ShellSetup::for_binding(
                &binding,
                &scripts::WindowInit { window_id: &id, pop: true, runtime_id: &runtime_id },
                self.dev_tools,
                &ipc_nonce,
                self.vibrant,
            ),
            host_url: binding.url.clone(),
            dev_tools: self.dev_tools,
            desktop_services: self.desktop_services,
            vibrant: self.vibrant,
            ipc: (self.make_ipc)(sender.clone(), Rc::downgrade(&window)),
            ipc_nonce,
            notify: self.notify.clone(),
        };
        let (main, layer) = match build_shell(&mut self.contexts, &window, spec) {
            Ok(v) => v,
            Err(e) => {
                window.set_visible(false);
                return Err(format!("Mini could not open a new window: {e}"));
            }
        };
        window_chrome(&window, &main, true);
        self.bridges.install(&sender);
        set_view_devtools(&main, self.developer_mode);
        focus_os_window(&window);
        let _ = main.focus();

        self.by_tao.insert(window.id(), id.clone());
        let first = WindowInfo { app_id: req.app_id.clone(), view_id: req.view_id.clone() };
        self.registry.add_window(&id, first.clone());
        let pop = Pop {
            runtime_id,
            app_id: req.app_id.clone(),
            view_id: req.view_id.clone(),
            params: req.params.clone(),
            handoff: std::cell::RefCell::new(PopHandoff::default()),
            views: vec![first],
            title: req.title.clone(),
            key,
            state: geometry,
            dirty: false,
        };
        self.windows.insert(id.clone(), WinCtx { glass: Default::default(), main, layer, window, kind: WinKind::Pop(Box::new(pop)), occlusion: Occlusion::with_mode(window_occlusion_mode()), viewport: Viewport::default(), full_width: None, binding, remembered, generation: Generation::default(), refused: HashSet::new(), full_screen: false });
        // A new window opens in front.
        self.focused(&id);
        tracing::debug!(window = %id, app = %req.app_id, view = %req.view_id, "pop-out window opened");
        self.save_open_pops();
        Ok(Opened { window_id: id, reused: false, answer_later: false })
    }

    /// Close a pop-out: its pages first (they `closed`-event like any closed page), then its view and window.
    /// The main window is never closed here. Returns what the window opened with. The keyboard goes to the main window
    /// when it is on screen, else to the pop-out that had it last.
    pub fn close_pop(&mut self, id: &str) -> Option<PopClosed> {
        if !self.is_pop(id) {
            return None;
        }
        for page in self.registry.ids_in_window(id) {
            let _ = self.close(&page);
        }
        // Pages the registry does not know (a create that gave up) still go with their window.
        let stray: Vec<String> = self.children.iter().filter(|(_, c)| c.window == id).map(|(page, _)| page.clone()).collect();
        for page in stray {
            let _ = self.close(&page);
        }
        let mut ctx = self.windows.remove(id)?;
        self.bridges.forget(id);
        self.by_tao.remove(&ctx.window.id());
        self.edge.forget(id);
        self.registry.remove_window(id);
        self.last_focused.retain(|w| w != id);
        let full_width = ctx.full_width;
        let WinKind::Pop(pop) = &mut ctx.kind else { return None };
        // Handoffs still waiting for this window's shell will never be taken: the opener hears so now.
        for held in std::mem::take(&mut pop.handoff.get_mut().pending) {
            self.answer_handoff(&held.opener, id, &held.nonce, Err("That window closed before it could take the request."));
        }
        let state = remembered(capture_state(&ctx.window, pop.state), full_width);
        self.pop_states.set(&pop.key, state);
        self.pop_states.save_with(&self.profile, &self.saver);
        self.pop_states_dirty = false;
        let closed = PopClosed { app_id: pop.app_id.clone(), view_id: pop.view_id.clone(), params: pop.params.clone() };
        ctx.window.set_visible(false);
        drop(ctx);
        let main = &self.windows[MAIN_WINDOW];
        if self.quitting {
            // Every window is already off screen: focusing one would show it again.
        } else if self.main_visible() {
            focus_ctx(main);
        } else if let Some(next) = self.last_focused.iter().rev().find_map(|w| self.windows.get(w).filter(|c| matches!(c.kind, WinKind::Pop(_)))) {
            focus_ctx(next);
        }
        tracing::debug!(window = %id, "pop-out window closed");
        self.save_open_pops();
        Some(closed)
    }

    /// A pop-out's native title follows its view's title.
    pub fn set_pop_title(&mut self, id: &str, title: &str) {
        if let Some(WinCtx { window, kind: WinKind::Pop(p), .. }) = self.windows.get_mut(id) {
            if !title.trim().is_empty() && p.title != title {
                p.title = title.to_string();
                #[cfg(target_os = "macos")]
                {
                    use tao::platform::macos::WindowExtMacOS;
                    // Tao queues set_title asynchronously; set it here on the main thread so placement follows it.
                    let ns = window.ns_window() as *const objc2_app_kit::NSWindow;
                    // SAFETY: the live Tao window is used on the main thread.
                    if let Some(ns) = unsafe { ns.as_ref() } {
                        ns.setTitle(&objc2_foundation::NSString::from_str(title));
                        crate::macos::place_traffic_lights(window, true);
                    }
                }
                #[cfg(not(target_os = "macos"))]
                window.set_title(title);
            }
        }
    }

    /// A pop-out stays above other windows, or takes its normal place again. The main window never floats.
    pub fn set_pop_float(&mut self, id: &str, on: bool) {
        if let Some(WinCtx { window, kind: WinKind::Pop(_), .. }) = self.windows.get(id) {
            window.set_always_on_top(on);
        }
    }

    /// The window moved or changed size: pop-outs remember it (written by [`Native::tick`]).
    pub fn window_changed(&mut self, id: &str) {
        if let Some(WinCtx { window, kind: WinKind::Pop(p), full_width, .. }) = self.windows.get_mut(id) {
            p.state = remembered(capture_state(window, p.state), *full_width);
            p.dirty = true;
        }
    }

    /// The open pop-outs as the shells want them, one row per view a window shows: `[{id, appId, viewId, runtimeId, title}]`
    /// (windows in id order, so the oldest window showing an app comes first).
    /// `visible` says which windows the recipient may learn about.
    fn pop_list(&self, visible: impl Fn(&str) -> bool) -> Value {
        let mut rows = Vec::new();
        for (id, w) in &self.windows {
            if let WinKind::Pop(p) = &w.kind {
                if visible(id) {
                    rows.extend(p.views.iter().map(|v| json!({ "id": id, "appId": v.app_id, "viewId": v.view_id, "runtimeId": p.runtime_id, "title": p.title })));
                }
            }
        }
        Value::Array(rows)
    }

    /// What goes with the window list: is the main window on screen, and which window had the keyboard last (when
    /// the recipient may learn about it).
    fn windows_meta(&self, visible: impl Fn(&str) -> bool) -> Value {
        json!({ "mainVisible": self.main_visible(), "primary": self.primary().filter(|p| visible(p)) })
    }

    /// The window list for window `recipient`'s shell: every window for a window of this computer; for a window
    /// bound to a remote environment, only that environment's own windows (never the titles or ids of this
    /// computer's windows or another environment's).
    fn windows_script_for(&self, recipient: &str) -> String {
        let visible = |id: &str| self.bridges.listed_to(recipient, id);
        scripts::windows_script(&self.pop_list(visible), &self.windows_meta(visible))
    }

    /// Tell every window's shell which pop-outs exist (`only`: just that window).
    pub fn push_windows(&self, only: Option<&str>) {
        for (id, w) in &self.windows {
            if only.is_none_or(|o| o == id) {
                let _ = w.main.evaluate_script(&self.windows_script_for(id));
                // A shell asks for the list once its hooks are installed: it is ready for the handoffs that waited.
                if only.is_some() {
                    if let WinKind::Pop(p) = &w.kind {
                        let ready = p.handoff.borrow_mut().ready();
                        for held in ready {
                            let seq = p.handoff.borrow_mut().next_post();
                            post_handoff(&w.main, &self.notify, &held.opener, id, held.nonce, held.params, seq);
                        }
                    }
                }
            }
        }
    }

    /// Answer `opener`'s `window.open` request `nonce` for a handoff to pop-out `win`.
    fn answer_unconfirmed(&self, opener: &str, win: &str, nonce: &str) {
        let reply = json!({ "nonce": nonce, "ok": false, "unconfirmed": true, "windowId": win, "error": "That window did not confirm the request. It may still apply it: check the window before you try again." });
        self.run_in_shell_of(opener, &scripts::window_result_script(&reply));
    }

    fn answer_handoff(&self, opener: &str, win: &str, nonce: &str, outcome: Result<(), &str>) {
        let reply = match outcome {
            Ok(()) => json!({ "nonce": nonce, "ok": true, "windowId": win, "reused": true }),
            Err(error) => json!({ "nonce": nonce, "ok": false, "error": error }),
        };
        self.run_in_shell_of(opener, &scripts::window_result_script(&reply));
    }

    /// The windows that are open: `[{id, kind, appId, viewId, title, runtimeId, views, visible, x, y, w, h, pages}]` (tests and tools).
    pub fn windows_json(&self) -> Value {
        let rows: Vec<Value> = self
            .windows
            .iter()
            .map(|(id, w)| {
                let sf = w.window.scale_factor();
                let size = w.window.inner_size().to_logical::<f64>(sf);
                let pos = w.window.outer_position().ok().map(|p| p.to_logical::<f64>(sf));
                let pages = self.children.values().filter(|c| &c.window == id).count();
                let (kind, app, view, title, runtime, views) = match &w.kind {
                    WinKind::Main => ("main", Value::Null, Value::Null, Value::Null, self.main_runtime_id.as_str(), Value::Null),
                    WinKind::Pop(p) => ("pop", json!(p.app_id), json!(p.view_id), json!(p.title), p.runtime_id.as_str(), p.views.iter().map(|v| json!({ "appId": v.app_id, "viewId": v.view_id })).collect()),
                };
                let visible = id != MAIN_WINDOW || self.main_visible();
                json!({ "id": id, "kind": kind, "appId": app, "viewId": view, "title": title, "runtimeId": runtime, "views": views, "visible": visible, "x": pos.map(|p| p.x), "y": pos.map(|p| p.y), "w": size.width, "h": size.height, "pages": pages })
            })
            .collect();
        Value::Array(rows)
    }

    /// Keep a window's shell view as large as the window (macOS and Windows child views do not follow the
    /// window by themselves), and re-place its pages: their AppKit frames are measured from the bottom, which moved.
    pub fn resize_window(&mut self, id: &str) {
        let Some(w) = self.windows.get(id) else { return };
        #[cfg(any(target_os = "macos", windows))]
        {
            let size = w.window.inner_size().to_logical::<f64>(w.window.scale_factor());
            let _ = w.main.set_bounds(Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height }.to_rect());
        }
        #[cfg(target_os = "macos")]
        crate::macos::place_traffic_lights(&w.window, matches!(w.kind, WinKind::Pop(_)));
        #[cfg(target_os = "linux")]
        let _ = w;
        // Entering and leaving full screen both resize the window.
        self.push_full_screen(id, false);
        self.replace_all(id);
    }

    /// Tell window `id`'s shell whether the window is in full screen, when that changed since it was last told
    /// (`force`: tell it anyway, for a shell that has just loaded). The shell releases the room it keeps for macOS's
    /// window buttons while they are hidden there.
    pub fn push_full_screen(&mut self, id: &str, force: bool) {
        let Some(w) = self.windows.get_mut(id) else { return };
        #[cfg(target_os = "macos")]
        let on = crate::macos::is_full_screen(&w.window);
        #[cfg(not(target_os = "macos"))]
        let on = w.window.fullscreen().is_some();
        if on == w.full_screen && !force {
            return;
        }
        w.full_screen = on;
        let _ = w.main.evaluate_script(&scripts::full_screen_script(on));
    }

    /// Tell window `id`'s shell whether the window is key (`key`), so it dims its chrome while the window is not. macOS
    /// only: the shells of other platforms are never told, and keep their chrome as it is. Windows without a shell of
    /// their own (palette, menu bar popover, island) are not in the table and are skipped.
    pub fn push_window_key(&self, id: &str, key: bool) {
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get(id) {
            let _ = w.main.evaluate_script(&scripts::window_key_script(key));
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (id, key);
    }

    /// The same, with the window's state as it is now: for a shell that has just loaded, which missed the events.
    pub fn push_window_key_now(&self, id: &str) {
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get(id) {
            self.push_window_key(id, crate::macos::is_key_window(&w.window));
        }
        #[cfg(not(target_os = "macos"))]
        let _ = id;
    }

    pub fn resize_main(&mut self) {
        self.resize_window(MAIN_WINDOW);
    }

    /// Follow the shell's theme (macOS window appearance, the Windows title bar and Mica; on Linux the app-wide GTK
    /// dark preference, or the desktop's own for System: see `gtk_appearance.rs`).
    pub fn set_appearance(&self, id: &str, appearance: crate::ipc::Appearance) {
        #[cfg(target_os = "macos")]
        if id == MAIN_WINDOW {
            if let Some(p) = &self.palette {
                crate::macos::set_appearance(&p.window, appearance);
            }
            if let Some(m) = &self.menubar {
                crate::macos::set_appearance(&m.window, appearance);
            }
        }
        let Some(w) = self.win(id) else { return };
        #[cfg(target_os = "macos")]
        {
            crate::macos::set_appearance(&w.window, appearance);
            // AppKit lays the title bar out again inside `setAppearance:`: its container returns to its own height while
            // the window buttons keep the origin computed for ours, which left them flush with the window's top edge (18 pt
            // above their row) from a light/dark change until the next resize. Put them back on their row now.
            crate::macos::place_traffic_lights(&w.window, matches!(w.kind, WinKind::Pop(_)));
        }
        #[cfg(windows)]
        crate::win::set_appearance(&w.window, appearance, self.backdrop);
        #[cfg(target_os = "linux")]
        {
            let _ = w;
            crate::gtk_appearance::set_appearance(appearance);
        }
    }

    /// Settings › Appearance › Window backdrop: save a new choice (it takes effect at the next start, since the main
    /// window cannot become transparent once created), then tell the asking shell what is saved, what this start asked
    /// for, what the window really shows, and whether `MINI_WINDOWS_BACKDROP` overrides the choice.
    pub fn backdrop(&self, id: &str, choice: Option<crate::window_state::Backdrop>, profile: &std::path::Path) {
        use crate::window_state::Backdrop;
        if let Some(b) = choice {
            b.save_with(profile, self.saver());
        }
        let saved = choice.unwrap_or_else(|| Backdrop::load(profile));
        #[cfg(windows)]
        let (wanted, active) = (self.backdrop_wanted, self.backdrop);
        #[cfg(not(windows))]
        let (wanted, active) = (Backdrop::None, Backdrop::None);
        self.run_in_shell_of(id, &Backdrop::state_script(saved, wanted, active, Backdrop::env_override()));
    }

    /// The person's Reduce transparency choice is "Off" (`on`) or no longer is: every shell window keeps its glass while
    /// the system's Reduce Transparency is on, or follows the system again. Any window may say so; the choice is one
    /// per profile, so it applies to all of them and to the windows opened later.
    pub fn set_forced_glass(&mut self, on: bool) {
        self.forced_glass = on;
        let ids: Vec<String> = self.windows.keys().cloned().collect();
        for id in ids {
            self.apply_forced_glass(&id);
        }
    }

    /// The system's Reduce Transparency, Increase Contrast or Low Power Mode changed: every window, key or not, takes
    /// it up. Native Liquid Glass that the machine can no longer draw, or should not while saving power, is taken down
    /// and its shell told, so it falls back to Classic.
    pub fn display_options_changed(&mut self) {
        let ids: Vec<String> = self.windows.keys().cloned().collect();
        for id in ids {
            #[cfg(target_os = "macos")]
            if let Some(w) = self.windows.get_mut(&id) {
                let low_power = crate::engine_warmup::low_power_mode();
                if w.glass.is_some() && (low_power || !crate::glass::supported()) {
                    w.glass = None;
                }
                // Every shell hears the new state, glass or not: support may have come back, and contrast may differ.
                let script = crate::glass::state_script(crate::glass::supported(), w.glass.is_some(), crate::glass::increase_contrast(), low_power);
                let _ = w.main.evaluate_script(&script);
            }
            self.apply_forced_glass(&id);
        }
    }

    /// Bring window `id` in line with [`Native::set_forced_glass`] (macOS; nothing elsewhere).
    fn apply_forced_glass(&self, id: &str) {
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get(id) {
            crate::macos::set_forced_glass(&w.window, self.forced_glass, w.glass.is_some());
        }
        #[cfg(not(target_os = "macos"))]
        let _ = id;
    }

    /// A shell reported its viewport size: learn WebKit's top inset (if any) and re-place that window's pages.
    pub fn set_viewport(&mut self, id: &str, css_w: f64, css_h: f64) {
        let Some(w) = self.windows.get_mut(id) else { return };
        let size = w.window.inner_size().to_logical::<f64>(w.window.scale_factor());
        if w.viewport.learn(size.width, size.height, css_w, css_h) {
            if w.viewport.top_inset > 0.0 {
                tracing::warn!(window = %id, inset = w.viewport.top_inset, "the shell starts below the window's top; pages are placed with that offset");
            }
            self.replace_all(id);
        }
    }

    /// A shell's native Liquid Glass: `config` turns it on or off and picks the wallpaper and the light, answering with
    /// whether glass is supported and on; `sync` shows exactly the listed panels and `pointer` moves the sheen (both
    /// ignored while glass is off). Glass is macOS 26 only: elsewhere `config` answers unsupported and the rest does
    /// nothing.
    pub fn glass(&mut self, id: &str, msg: crate::glass::GlassIpc) {
        use crate::glass::{state_script, GlassIpc};
        let Some(w) = self.windows.get_mut(id) else { return };
        #[cfg(target_os = "macos")]
        match msg {
            GlassIpc::Config { enabled, wallpaper, reflection } => {
                // Reduce transparency "Off" keeps asking for glass under the system's Reduce Transparency, which
                // native glass cannot be drawn under: the window stays Classic, with the forced blur behind it.
                // Low Power Mode keeps the window solid: a shell that has not heard of it yet may still ask for glass.
                let low_power = crate::engine_warmup::low_power_mode();
                if !enabled || low_power || !crate::glass::supported() {
                    w.glass = None;
                } else if w.glass.is_none() {
                    w.glass = crate::glass::GlassLayer::install(&w.main.webview());
                }
                let contrast = crate::glass::increase_contrast();
                if let Some(g) = &mut w.glass {
                    g.set_wallpaper(wallpaper.as_deref());
                    g.set_contrast(contrast);
                    g.set_reflection(reflection);
                }
                let _ = w.main.evaluate_script(&state_script(crate::glass::supported(), w.glass.is_some(), contrast, low_power));
                // Taking glass down shows the vibrancy view again; forced glass decides afresh whether it stays shown.
                self.apply_forced_glass(id);
            }
            GlassIpc::Sync(panels) => {
                if let Some(g) = &mut w.glass {
                    g.apply(&panels, w.viewport, w.window.scale_factor());
                }
            }
            GlassIpc::Pointer { x, y } => {
                if let Some(g) = &mut w.glass {
                    g.point(x, y);
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        if let GlassIpc::Config { .. } = msg {
            let _ = w.main.evaluate_script(&state_script(false, false, false, false));
        }
    }

    /// App window `id` became key (`true`) or stopped being key: its glass dims while it is not. Becoming key also
    /// re-reads Increase Contrast (changing it in System Settings takes the keyboard away and back) and, when it
    /// changed, tells the shell again with the glass state.
    pub fn glass_key(&mut self, id: &str, key: bool) {
        // The system's Reduce Transparency may have changed while the window was not key (there is no observer for it).
        if key && self.forced_glass {
            self.apply_forced_glass(id);
        }
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get_mut(id) {
            let Some(g) = &mut w.glass else { return };
            g.set_active(key);
            let contrast = crate::glass::increase_contrast();
            if key && g.set_contrast(contrast) {
                let _ = w.main.evaluate_script(&crate::glass::state_script(crate::glass::supported(), true, contrast, crate::engine_warmup::low_power_mode()));
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (id, key);
    }

    fn replace_all(&mut self, win: &str) {
        let all: Vec<(String, Bounds)> = self.children.iter().filter(|(_, c)| c.window == win).map(|(id, c)| (id.clone(), c.bounds)).collect();
        for (id, b) in all {
            let _ = self.place(&id, b);
        }
    }

    /// Where the pages really are (window logical pixels, top-left origin of their own window) and whether
    /// they are shown. For tests and tools (the Linux alignment check). The occlusion fields describe the main
    /// window; `windows` lists every window.
    pub fn frames(&self) -> Value {
        let mut out: Vec<Value> = self
            .children
            .iter()
            .filter_map(|(id, c)| {
                let w = self.win(&c.window)?;
                let (b, shown) = native_frame(&c.view, &w.main, w.window.scale_factor());
                Some(json!({ "id": id, "window": c.window, "x": b.x, "y": b.y, "w": b.w, "h": b.h, "visible": shown, "want": { "x": c.bounds.x, "y": c.bounds.y, "w": c.bounds.w, "h": c.bounds.h } }))
            })
            .collect();
        out.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        let m = &self.windows[MAIN_WINDOW];
        json!({
            "frames": out,
            "occluded": m.occlusion.hiding(),
            "occlusion": { "active": m.occlusion.active(), "seq": m.occlusion.generation() },
            "viewport": { "zoom": m.viewport.zoom, "topInset": m.viewport.top_inset },
            "windows": self.windows_json(),
        })
    }

    /// Run a script in a window's shell and hand its JSON result to `done` (tests and tools only).
    pub fn eval_shell_in(&self, id: &str, script: &str, done: Box<dyn FnOnce(String) + Send + 'static>) {
        let Some(w) = self.win(id) else {
            done(String::new());
            return;
        };
        let slot = Arc::new(Mutex::new(Some(done)));
        let r = w.main.evaluate_script_with_callback(script, move |raw| {
            if let Some(f) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                f(raw);
            }
        });
        if let Err(e) = r {
            tracing::debug!("shell script failed: {e}");
        }
    }

    /// Send native input to a window's shell view (tests and tools only). `Err` says why nothing was sent.
    pub fn input_shell_in(&self, id: &str, events: &[crate::automation::RawEvent]) -> Result<(), String> {
        let Some(w) = self.win(id) else { return Err(format!("There is no window {id}.")) };
        #[cfg(target_os = "macos")]
        {
            crate::auto_mac::input(&w.main, events).map_err(|e| e.message)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (w, events);
            Err("Native input to the shell view is only available on macOS.".into())
        }
    }

    /// Take a picture of a window's shell view as drawn and hand it to `done` (tests and tools only).
    pub fn capture_shell_in(&self, id: &str, done: SnapDone) {
        match self.win(id) {
            Some(w) => snapshot(&w.main, done),
            None => done(Err(format!("There is no window {id}."))),
        }
    }

    // ------------------------------------------------------------ occlusion (CONTRACT § 5), per window

    /// A window's shell holds (`on`, also its heartbeat) or releases occlusion. Only that window's pages are swapped
    /// (or, `lift` on macOS, drawn under the lifted shell).
    pub fn occlude(&mut self, win: &str, on: bool, lift: bool, backdrop: bool) {
        #[cfg(target_os = "macos")]
        let lift = allow_live_overlay(lift, backdrop, can_override_hit_test());
        #[cfg(not(target_os = "macos"))]
        let lift = allow_live_overlay(lift, backdrop, true);
        if !self.windows.contains_key(win) { return; }
        let fx = if on {
            let visible = self.visible_pages(win);
            self.windows.get_mut(win).unwrap().occlusion.on(visible, lift, Instant::now())
        } else {
            self.windows.get_mut(win).unwrap().occlusion.off()
        };
        self.apply(win, fx);
    }

    /// The ids of window `win`'s visible pages, sorted.
    fn visible_pages(&self, win: &str) -> Vec<String> {
        let mut visible: Vec<String> = self
            .children
            .iter()
            .filter(|(id, c)| c.window == win && self.registry.get(id).is_some_and(|e| e.visible))
            .map(|(id, _)| id.clone())
            .collect();
        visible.sort();
        visible
    }

    /// Where a lifted shell's overlays are (`overlayRects`, lifted generation `seq`).
    pub fn overlay_region(&mut self, win: &str, seq: u64, region: crate::occlusion::Region) {
        let Some(w) = self.windows.get_mut(win) else { return };
        let fx = w.occlusion.region(seq, region);
        self.apply(win, fx);
    }

    /// The lifted shell's geometry in window logical points: its visible pages and overlay boxes.
    #[cfg(target_os = "macos")]
    fn lift_geometry(&self, win: &str) -> Option<crate::lift::Geometry> {
        use crate::occlusion::Rect;
        let w = self.windows.get(win)?;
        let region = w.occlusion.lift_region()?;
        let rect = |b: Bounds| Rect { x: b.x, y: b.y, w: b.w, h: b.h };
        let pages = self
            .children
            .iter()
            .filter(|(id, c)| c.window == win && self.registry.get(id).is_some_and(|e| e.visible))
            .map(|(_, c)| rect(w.viewport.to_window(c.bounds)))
            .collect();
        let zoom = if w.viewport.zoom.is_finite() && w.viewport.zoom > 0.0 { w.viewport.zoom } else { 1.0 };
        let boxes = region
            .boxes
            .iter()
            .map(|b| (rect(w.viewport.to_window(Bounds { x: b.rect.x, y: b.rect.y, w: b.rect.w, h: b.rect.h })), b.radius * zoom))
            .collect();
        Some(crate::lift::Geometry { pages, boxes, modal: region.modal, keyboard: region.keyboard })
    }

    /// Linux: shape this window's pages around the lifted shell's overlay boxes (`lift_gtk`). `false` when a shown
    /// page cannot be shaped (the caller falls back to snapshots).
    #[cfg(target_os = "linux")]
    fn shape_pages(&self, win: &str) -> bool {
        use crate::occlusion::Rect;
        use gtk::prelude::*;
        let Some(w) = self.windows.get(win) else { return false };
        let Some(region) = w.occlusion.lift_region() else { return false };
        let rect = |b: Bounds| Rect { x: b.x, y: b.y, w: b.w, h: b.h };
        let scale = w.window.scale_factor();
        let pages: Vec<crate::lift_gtk::Page> = self
            .children
            .iter()
            .filter(|(_, c)| c.window == win)
            .map(|(id, c)| crate::lift_gtk::Page {
                widget: c.view.webview().upcast(),
                rect: rect(geometry::snap(w.viewport.to_window(c.bounds), scale)),
                shown: self.registry.get(id).is_some_and(|e| e.visible),
            })
            .collect();
        let boxes = region.boxes.iter().map(|b| rect(w.viewport.to_window(Bounds { x: b.rect.x, y: b.rect.y, w: b.rect.w, h: b.rect.h }))).collect();
        let g = crate::lift_gtk::Geometry { boxes, modal: region.modal, keyboard: region.keyboard };
        crate::lift_gtk::shape(&w.main.webview().upcast(), &pages, &g)
    }

    /// Redraw a lifted shell's mask and hit region (a page moved, opened, closed or changed visibility).
    fn refresh_lift(&mut self, win: &str) {
        #[cfg(target_os = "macos")]
        if let Some(g) = self.lift_geometry(win) {
            crate::lift::update(&self.windows[win].main.webview(), g);
        }
        #[cfg(target_os = "linux")]
        let _ = self.shape_pages(win);
        #[cfg(windows)]
        let _ = win;
    }

    pub fn occlusion_painted(&mut self, win: &str, seq: u64) {
        let Some(w) = self.windows.get_mut(win) else { return };
        let fx = w.occlusion.painted(seq);
        self.apply(win, fx);
    }

    pub fn note(&mut self, note: NativeNote) {
        match note {
            NativeNote::Shot { win, gen, id, data } => {
                let shot = match (data, self.children.get(&id)) {
                    (Ok(data), Some(c)) => Some(Shot { id: id.clone(), x: c.bounds.x, y: c.bounds.y, w: c.bounds.w, h: c.bounds.h, data }),
                    (Err(e), _) => {
                        tracing::debug!(page = %id, "snapshot failed: {e}");
                        None
                    }
                    _ => None,
                };
                let Some(w) = self.windows.get_mut(&win) else { return };
                let fx = w.occlusion.shot(gen, &id, shot, Instant::now());
                self.apply(&win, fx);
            }
            NativeNote::PopHandoffAnswered { opener, win, nonce, params, accepted, seq, answer_opener } => {
                if accepted {
                    // On time or late, the window holds these params now (unless a newer handoff was accepted first).
                    if let Some(WinCtx { kind: WinKind::Pop(p), .. }) = self.windows.get_mut(&win) {
                        if p.handoff.get_mut().accepted(seq) { p.params = Some(params); }
                    }
                }
                if !answer_opener {
                    tracing::debug!(window = %win, seq, accepted, "late pop-out handoff answer (the opener was told unconfirmed)");
                } else if accepted {
                    self.answer_handoff(&opener, &win, &nonce, Ok(()));
                } else {
                    self.answer_handoff(&opener, &win, &nonce, Err("That window could not take the request. Try again when it is ready."));
                }
            }
            NativeNote::SystemAppsScanned(apps) => self.system_apps_scanned(apps),
            NativeNote::AgentNeedsBundle(call) => match self.child(&call.id) {
                Ok(c) => call.run_with_bundle(c),
                Err(e) => call.finish(Err(e)),
            },
            NativeNote::PopHandoffUnconfirmed { opener, win, nonce } => {
                // Unknown, not refused: the shell may hold it (saved) and deliver it. The opener keeps its source view
                // (it closes it only on `ok:true`), so the worst case is a duplicate, never a lost view.
                self.answer_unconfirmed(&opener, &win, &nonce);
            }
            NativeNote::PopHandoffExpired { win, nonce } => {
                let withdrawn = match self.windows.get_mut(&win) {
                    Some(WinCtx { kind: WinKind::Pop(p), .. }) => p.handoff.get_mut().withdraw(&nonce),
                    _ => None,
                };
                if let Some(held) = withdrawn {
                    self.answer_handoff(&held.opener, &win, &nonce, Err("That window is still loading. Try again in a moment."));
                }
            }
            NativeNote::PagePress { page, owner_gen } => {
                let Some(owner) = self.registry.get(&page) else { return };
                if !owner.visible || owner.owner_gen != owner_gen { return; }
                // A press is when a single-page app changes route: look at URLs every tick for a while.
                self.url_poll.activity(Instant::now());
                let dismiss = self.edge.allow(&owner.window, Edge::PagePress, Instant::now());
                self.run_in_shell_of(&owner.window, &crate::scripts::native_page_press_script(&owner.view_instance, dismiss));
            }
            NativeNote::ShellGone { win } => {
                // Nothing in the window can ask for this: the page went with its process. The shell restores its panes
                // from what it saved, as after any reload.
                if !self.shell_revivals.allow(&win, Instant::now()) {
                    tracing::warn!(window = %win, "the shell's web content process keeps ending; not loading it again");
                    return;
                }
                let Some(w) = self.win(&win) else { return };
                tracing::warn!(window = %win, "the shell's web content process ended; loading the shell again");
                if let Err(error) = w.main.reload() {
                    tracing::warn!(window = %win, "could not load the shell again: {error}");
                }
            }
            NativeNote::ShellLoading { win } => {
                // A reloaded shell holds nothing: never leave pages hidden behind it.
                let Some(w) = self.windows.get_mut(&win) else { return };
                if let WinKind::Pop(p) = &mut w.kind { p.handoff.get_mut().loading(); }
                let fx = w.occlusion.off();
                self.apply(&win, fx);
            }
        }
    }

    /// Occlusion timers (lost acknowledgement, slow snapshots, expired lease), for every window; also the prompts'
    /// expiry and the release of a palette or menu bar popover hidden long enough.
    pub fn tick_occlusion(&mut self) {
        let now = Instant::now();
        // Prompts nobody answered get their safe answer (CONTRACT § 3.1.1).
        self.shared.expire(now);
        self.release_hidden_aux(now, self.pressure);
        if !self.windows.values().any(|w| w.occlusion.next_deadline().is_some_and(|d| d <= now)) {
            return;
        }
        let ids: Vec<String> = self
            .windows
            .iter()
            .filter(|(_, w)| w.occlusion.next_deadline().is_some_and(|d| d <= now))
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            let Some(w) = self.windows.get_mut(&id) else { continue };
            let fx = w.occlusion.tick(now);
            self.apply(&id, fx);
        }
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        let aux = [&self.palette, &self.menubar].into_iter().flatten().filter_map(|a| a.idle.deadline());
        // The idle URL look wakes the loop; once due it makes `needs_tick` true and runs with the tick.
        let url = self.url_poll_deadline(Instant::now());
        self.windows.values().filter_map(|w| w.occlusion.next_deadline()).chain(self.shared.next_deadline()).chain(aux).chain(url).min()
    }

    /// The OS memory pressure settled at `level`: at Warning or worse, let go of a hidden palette and menu bar popover
    /// now instead of after [`AUX_KEEP_HIDDEN`]; one hidden later, while it stays there, goes at the next deadline check.
    /// A shown one stays; Normal lets nothing go early.
    pub fn release_hidden_aux_now(&mut self, level: PressureLevel) {
        self.pressure = level;
        self.release_hidden_aux(Instant::now(), level);
    }

    /// Let go of the palette and menu bar popover hidden for [`AUX_KEEP_HIDDEN`] (or hidden at all, under `pressure`;
    /// see [`aux_release_due`]): their webviews and WebContent processes go; the next open builds them again through
    /// the same [`Native::build_aux`] call as the first open (same URL, token, CSP and bridge rules). Nothing keeps a reference: the tao id leaves `by_tao` and the window's bridge is forgotten, so a late message from the old page is stale.
    fn release_hidden_aux(&mut self, now: Instant, pressure: PressureLevel) {
        for (id, slot) in [(PALETTE_WINDOW, &mut self.palette), (MENUBAR_WINDOW, &mut self.menubar)] {
            if !slot.as_ref().is_some_and(|a| aux_release_due(a.shown, a.idle, now, pressure)) {
                continue;
            }
            let Some(a) = slot.take() else { continue };
            self.by_tao.remove(&a.window.id());
            self.bridges.forget(id);
            a.window.set_visible(false);
            tracing::debug!(aux = %id, "released a hidden auxiliary window");
        }
    }

    fn apply(&mut self, win: &str, effects: Vec<Effect>) {
        for fx in effects {
            match fx {
                Effect::Snapshot { gen, ids } => {
                    for id in ids {
                        let Some(c) = self.children.get(&id) else {
                            let more = self.windows.get_mut(win).map(|w| w.occlusion.forget(&id, Instant::now())).unwrap_or_default();
                            self.apply(win, more);
                            continue;
                        };
                        let notify = self.notify.clone();
                        let (page, window) = (id.clone(), win.to_string());
                        snapshot(&c.view, Box::new(move |data| notify(NativeNote::Shot { win: window, gen, id: page, data })));
                    }
                }
                Effect::Paint { gen, shots } => {
                    let mut msg = crate::occlusion::paint_message(gen, &shots);
                    // An empty window is already hidden. Failed captures can also have no shots but still need Hide.
                    msg["waitForHide"] = json!(!self.windows[win].occlusion.hiding());
                    self.run_in_shell_of(win, &scripts::occlusion_script(&msg));
                }
                Effect::Hide => {
                    let mut hidden = true;
                    for c in self.children.values().filter(|c| c.window == win) {
                        if let Err(error) = c.set_visible(false) {
                            tracing::warn!(window = %win, %error, "could not hide native page for overlay");
                            hidden = false;
                        }
                    }
                    // The same confirmation follows either the shell's paint acknowledgement or the native deadline.
                    if hidden {
                        if let Some(gen) = self.windows[win].occlusion.generation() {
                            self.run_in_shell_of(win, &format!("window.__MINI_SHELL__?.occlusionHidden?.({gen})"));
                        }
                    }
                }
                Effect::Show => {
                    for (id, c) in self.children.iter().filter(|(_, c)| c.window == win) {
                        if self.registry.get(id).is_some_and(|e| e.visible) {
                            let _ = c.set_visible(true);
                        }
                    }
                }
                Effect::Clear { gen } => self.run_in_shell_of(win, &scripts::occlusion_script(&json!({ "seq": gen, "pages": [], "done": true }))),
                Effect::Lift { gen } => {
                    #[cfg(target_os = "macos")]
                    let lifted = match (self.windows.get(win), self.lift_geometry(win)) {
                        (Some(w), Some(g)) => crate::lift::lift(&w.main.webview(), g, can_override_hit_test()),
                        _ => false,
                    };
                    #[cfg(target_os = "linux")]
                    let lifted = self.shape_pages(win);
                    #[cfg(windows)]
                    let lifted = false;
                    if lifted {
                        self.run_in_shell_of(win, &scripts::occlusion_script(&json!({ "seq": gen, "lifted": true, "pages": [] })));
                    } else {
                        // Never again for this window: snapshots for this hold and every later one.
                        tracing::debug!(window = %win, "could not lift the shell; using snapshots");
                        let visible = self.visible_pages(win);
                        let more = self.windows.get_mut(win).map(|w| w.occlusion.give_up_lifting(visible, Instant::now())).unwrap_or_default();
                        self.apply(win, more);
                    }
                }
                Effect::Lower => {
                    #[cfg(target_os = "macos")]
                    if let Some(w) = self.windows.get(win) {
                        crate::lift::lower(&w.main.webview());
                    }
                    #[cfg(target_os = "linux")]
                    if let Some(w) = self.windows.get(win) {
                        use gtk::prelude::*;
                        let pages: Vec<gtk::Widget> = self.children.values().filter(|c| c.window == win).map(|c| c.view.webview().upcast()).collect();
                        crate::lift_gtk::lower(&w.main.webview().upcast(), &pages);
                    }
                }
                Effect::Region => self.refresh_lift(win),
            }
        }
    }

    /// Is this window's occlusion hiding its pages right now?
    fn hiding(&self, win: &str) -> bool {
        self.win(win).is_some_and(|w| w.occlusion.hiding())
    }

    /// `environment.switch` from window `win`'s shell. Every switch, back to local included, takes the window's
    /// next [`Generation`], so it supersedes any open still in flight (a launch restore or an earlier switch): that
    /// open's outcome is dropped when it arrives (see [`settle`]). Local, the environment the window is already on,
    /// and anything that cannot be opened are answered here; a remote environment is opened off the main thread
    /// and the outcome comes back to [`Native::environment_opened`].
    pub fn switch_environment(&mut self, win: &str, id: &str) {
        let Some(w) = self.windows.get_mut(win) else { return };
        let generation = w.generation.advance();
        let current = w.binding.env;
        let reply = if id == crate::ipc::LOCAL_ENVIRONMENT {
            if current.is_some() {
                // `rebind` answers in the shell that asked, before replacing it.
                if self.rebind(win, self.environments.local.clone(), true) {
                    self.remember(win, None);
                }
                return;
            }
            // Already on local (say after a failed restore): choosing local is now what is remembered.
            self.remember(win, None);
            SwitchReply::Ok
        } else {
            match EnvironmentId::remote(id) {
                Some(env) if current == Some(env) => {
                    self.remember(win, Some(env));
                    SwitchReply::Ok
                }
                Some(env) if self.environments.start_open(win, env, Ticket { why: OpenFor::Switch, generation }) => return,
                // Not an environment id, or this Mini cannot open environments.
                _ => SwitchReply::Unknown,
            }
        };
        self.run_in_shell_of(win, &scripts::environment_result_script(&reply.to_json()));
    }

    /// Record that `win` now shows `env`; a pop-out's change is written to `windows-open.json` at once (the main
    /// window's is noticed by the event loop, see [`Native::main_environment`]).
    fn remember(&mut self, win: &str, env: Option<EnvironmentId>) {
        let changed = self.windows.get_mut(win).is_some_and(|w| w.remembered.now_showing(env));
        if changed && self.is_pop(win) {
            self.save_open_pops();
        }
    }

    /// A window built on local whose remembered environment is remote: open it in the background (the outcome
    /// comes back to [`Native::environment_opened`]) under the window's next [`Generation`], so a switch the
    /// person makes meanwhile wins.
    fn start_restore(&mut self, win: &str) {
        let Some(w) = self.windows.get_mut(win) else { return };
        let Some(id) = w.remembered.saved() else { return };
        if w.binding.env == Some(id) {
            return;
        }
        let generation = w.generation.advance();
        if !self.environments.start_open(win, id, Ticket { why: OpenFor::Restore(id), generation }) {
            tracing::info!(window = %win, environment = %id.as_str(), "this Mini cannot open environments; the window stays on local and keeps what it remembers");
        }
    }

    /// The page each window shows now, which every shell message is checked against (see [`crate::ipc::admit`]).
    pub fn bridges(&self) -> &crate::ipc::Bridges {
        &self.bridges
    }

    /// Refuse `kind` to window `win`'s shell, logging it once per window and kind (the kind only, never a payload).
    pub fn refuse_remote(&mut self, win: &str, kind: &'static str) {
        if self.windows.get_mut(win).is_some_and(|w| w.refused.insert(kind)) {
            tracing::debug!(window = %win, kind, "refused a message from a window bound to a remote environment");
        }
    }

    /// Restore the main window's remembered environment, once the event loop runs.
    pub fn start_main_restore(&mut self) {
        self.start_restore(MAIN_WINDOW);
    }

    /// The end of an open started by [`Native::switch_environment`] or a launch restore. An outcome the window
    /// no longer wants (closed, or superseded by a newer request) is dropped unanswered (see [`settle`]): the
    /// page acts on its newer request's reply.
    pub fn environment_opened(&mut self, win: &str, ticket: Ticket, opened: Result<mini_host::environments::Opened, BindError>) {
        let latest = self.win(win).map(|w| w.generation);
        if settle(latest, ticket) == Settle::Drop {
            tracing::debug!(window = %win, why = ?ticket.why, "a superseded environment open was dropped");
            return;
        }
        match ticket.why {
            OpenFor::Switch => self.finish_switch(win, opened),
            OpenFor::Restore(id) => self.finish_restore(win, id, opened),
        }
    }

    /// A click on a notice from environment `env`, `open` being its server's `view.open` payload (or `null`). It
    /// goes only to that environment: a pop-out on it showing the view (reused or new), or with no view to open, a
    /// window already on it brought to the front. No window is ever switched to the environment (that would close
    /// what it shows). When no window is on the environment yet, the caller opens it and comes back to
    /// [`Native::notice_opened`].
    pub fn notice_clicked(&mut self, target: &EventLoopWindowTarget<UserEvent>, env: &str, open: &Value) -> NoticeClick {
        let Some(id) = EnvironmentId::remote(env) else { return NoticeClick::Done };
        let on_env = self.windows.iter().find(|(_, w)| w.binding.env.as_ref() == Some(&id)).map(|(win, w)| (win.clone(), w.binding.clone()));
        let Some(req) = notice_request(open, on_env.as_ref().map_or("", |(_, b)| b.name.as_str())) else {
            match on_env {
                Some((win, _)) => _ = self.focus_window(&win),
                None => tracing::info!(env, "a notice with no view to open, and no window on its environment"),
            }
            return NoticeClick::Done;
        };
        match on_env {
            Some((_, binding)) => {
                self.open_notice_view(target, &req, binding);
                NoticeClick::Done
            }
            None => match self.environments.manager.clone() {
                Some(manager) => NoticeClick::Open(manager),
                None => NoticeClick::Done,
            },
        }
    }

    /// The end of the open a [`NoticeClick::Open`] started: the notice's view, in a pop-out on the environment.
    pub fn notice_opened(&mut self, target: &EventLoopWindowTarget<UserEvent>, open: &Value, opened: Result<mini_host::environments::Opened, BindError>) {
        let binding = match opened.map(Binding::remote) {
            Ok(Some(binding)) => binding,
            Ok(None) => return,
            Err(error) => {
                tracing::warn!("a notice's environment did not open: {error}");
                return;
            }
        };
        if let Some(req) = notice_request(open, &binding.name) {
            self.open_notice_view(target, &req, binding);
        }
    }

    fn open_notice_view(&mut self, target: &EventLoopWindowTarget<UserEvent>, req: &WindowRequest, binding: Binding) {
        let remembered = Remembered::new(binding.env);
        match self.open_window_placed(target, req, MAIN_WINDOW, None, binding, remembered) {
            Ok(o) if !o.reused => self.push_windows(None),
            Ok(_) => {}
            Err(error) => tracing::debug!(app = %req.app_id, view = %req.view_id, "a notice's view did not open: {error}"),
        }
    }

    /// A switch's open came back: rebuild the shell on it and answer the page. The detail of a failure goes to
    /// the log, never to the page.
    fn finish_switch(&mut self, win: &str, opened: Result<mini_host::environments::Opened, BindError>) {
        let reply = match opened {
            Ok(opened) => match Binding::remote(opened) {
                // `rebind` answers in the shell that asked, before replacing it.
                Some(binding) => {
                    self.rebind(win, binding, true);
                    return;
                }
                None => SwitchReply::Unknown,
            },
            Err(e) => {
                tracing::info!(window = %win, "environment switch failed: {e}");
                SwitchReply::of_bind_error(&e)
            }
        };
        self.run_in_shell_of(win, &scripts::environment_result_script(&reply.to_json()));
    }

    /// A launch restore's open came back. Nobody asked, so nobody is answered. The window switches only if the
    /// person has not opened pages on local meanwhile ([`restore_may_switch`]); otherwise it stays on local for
    /// this run and keeps the stored environment for the next launch, as after a failed restore.
    fn finish_restore(&mut self, win: &str, id: EnvironmentId, opened: Result<mini_host::environments::Opened, BindError>) {
        match opened {
            Ok(opened) => {
                let pages = self.registry.ids_in_window(win).len();
                if !restore_may_switch(pages) {
                    tracing::info!(window = %win, environment = %id.as_str(), pages, "the window stays on local: pages were opened before the restore finished");
                    return;
                }
                match Binding::remote(opened) {
                    Some(binding) => {
                        if !self.rebind(win, binding, false) {
                            tracing::info!(window = %win, environment = %id.as_str(), "the window stays on local: its shell could not be rebuilt");
                        }
                    }
                    None => self.remember(win, None),
                }
            }
            Err(e) => {
                tracing::info!(window = %win, environment = %id.as_str(), "the window stays on local: {e}");
                let changed = self.windows.get_mut(win).is_some_and(|w| w.remembered.restore_failed(&e));
                if changed && self.is_pop(win) {
                    self.save_open_pops();
                }
            }
        }
    }

    /// Rebuild window `win`'s shell on `binding`: its own token and URL, a fresh IPC nonce and runtime origin.
    /// The new shell is built first; only once it exists are the window's pages closed (they belong to the shell
    /// it leaves) and the old webview dropped. If the build fails nothing is closed: the old shell, its pages,
    /// binding, nonce and origin all stay, and false comes back. When a shell `asked` (an explicit switch), its
    /// reply (`ok`, or `failed` when the build failed) is evaluated in the OLD webview, the page that asked, before
    /// it is replaced; the order is [`rebind_steps`].
    fn rebind(&mut self, win: &str, binding: Binding, asked: bool) -> bool {
        let Some(w) = self.windows.get(win) else { return false };
        let (pop, runtime_id, url) = match &w.kind {
            WinKind::Main => (false, self.main_runtime_id.clone(), binding.url.clone()),
            WinKind::Pop(p) => {
                let req = WindowRequest { app_id: p.app_id.clone(), view_id: p.view_id.clone(), params: p.params.clone(), title: p.title.clone(), nonce: String::new(), new_instance: false, instance: None };
                (true, p.runtime_id.clone(), crate::ipc::pop_url(&binding.url, &req))
            }
        };
        let window = w.window.clone();
        let ipc_nonce = crate::ipc::new_nonce();
        // The new page speaks for the window only once installed: until then the old one keeps its own bridge.
        let sender = self.bridges.issue(win, binding.env);
        let spec = ShellSpec {
            ground: None,
            window_id: win.to_owned(),
            env: binding.env,
            url,
            setup: ShellSetup::for_binding(
                &binding,
                &scripts::WindowInit { window_id: win, pop, runtime_id: &runtime_id },
                self.dev_tools,
                &ipc_nonce,
                self.vibrant,
            ),
            host_url: binding.url.clone(),
            dev_tools: self.dev_tools,
            desktop_services: self.desktop_services,
            vibrant: self.vibrant,
            ipc: (self.make_ipc)(sender.clone(), Rc::downgrade(&window)),
            ipc_nonce,
            notify: self.notify.clone(),
        };
        let mut built = match build_shell(&mut self.contexts, &window, spec) {
            Ok(v) => Some(v),
            Err(e) => {
                tracing::warn!(window = %win, "could not rebuild the shell for another environment: {e}");
                None
            }
        };
        let ok = built.is_some();
        for step in rebind_steps(ok, asked) {
            match step {
                // The old shell is still the window's `main` here: the reply reaches the page that asked.
                RebindStep::Reply(reply) => self.run_in_shell_of(win, &scripts::environment_result_script(&reply.to_json())),
                RebindStep::ClosePages => {
                    for page in self.registry.ids_in_window(win) {
                        let _ = self.close(&page);
                    }
                }
                RebindStep::ReplaceShell => {
                    let Some((main, layer)) = built.take() else { continue };
                    self.replace_shell(win, &window, pop, main, layer, &binding);
                    // From here the old page's queued messages are dropped, whatever they ask.
                    self.bridges.install(&sender);
                }
            }
        }
        if ok {
            if let Some(w) = self.windows.get_mut(win) {
                w.binding = binding;
                tracing::debug!(window = %win, environment = ?w.binding.env, "window switched environment");
            }
        }
        ok
    }

    /// Install a freshly built shell (`main`, `layer`) in window `win` and drop the old one, its glass, occlusion
    /// and viewport state with it; `binding` is the one the new shell was built on.
    fn replace_shell(&mut self, win: &str, window: &Rc<Window>, pop: bool, main: WebView, layer: Layer, binding: &Binding) {
        window_chrome(window, &main, pop);
        set_view_devtools(&main, self.developer_mode);
        if !pop {
            window.set_title(&binding.main_title(&self.local_title));
        }
        let Some(w) = self.windows.get_mut(win) else { return };
        drop_layer(window, &std::mem::replace(&mut w.layer, layer));
        w.glass = Default::default();
        w.occlusion = Occlusion::new();
        w.viewport = Viewport::default();
        w.remembered.now_showing(binding.env);
        // Dropping the old webview removes it from the window; on Linux its overlay goes too.
        drop(std::mem::replace(&mut w.main, main));
        let _ = w.main.focus();
        if pop {
            self.save_open_pops();
        }
    }

    /// Run a script in the main window's shell.
    pub fn run_in_shell(&self, script: &str) {
        self.run_in_shell_of(MAIN_WINDOW, script);
    }

    /// A Mini window lost the keyboard (to another window or another app): the shell closes its pop-up menus.
    /// Auxiliary floating windows (`palette`, `menubar`) hide cleanly on blur.
    pub fn window_blurred(&mut self, win: &str) {
        if win == PALETTE_WINDOW {
            self.hide_palette();
            return;
        }
        if win == MENUBAR_WINDOW {
            self.hide_menubar();
            return;
        }
        if self.is_inspector(win) || !self.windows.contains_key(win) {
            return;
        }
        if self.edge.allow(win, Edge::WindowBlur, Instant::now()) {
            self.run_in_shell_of(win, &scripts::window_blur_script());
        }
    }

    /// Run a script in one window's shell.
    pub fn run_in_shell_of(&self, win: &str, script: &str) {
        if let Some(w) = self.win(win) {
            let _ = w.main.evaluate_script(script);
        }
    }

    pub fn is_aux(&self, id: &str) -> bool {
        id == PALETTE_WINDOW || id == MENUBAR_WINDOW || id == ISLAND_WINDOW
    }

    pub fn hide_aux(&mut self, id: &str) {
        if id == PALETTE_WINDOW {
            self.hide_palette();
        } else if id == MENUBAR_WINDOW {
            self.hide_menubar();
        } else if id == ISLAND_WINDOW {
            // The island has nothing to close: asked to go away, it folds back to its compact shape.
            self.set_island_expanded(false);
        }
    }

    pub fn resize_aux(&self, id: &str) {
        #[cfg(any(target_os = "macos", windows))]
        {
            let aux = match id {
                PALETTE_WINDOW => self.palette.as_ref(),
                MENUBAR_WINDOW => self.menubar.as_ref(),
                ISLAND_WINDOW => self.island.as_ref(),
                _ => None,
            };
            if let Some(a) = aux {
                let size = a.window.inner_size().to_logical::<f64>(a.window.scale_factor());
                let _ = a.view.set_bounds(Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height }.to_rect());
            }
        }
        #[cfg(target_os = "linux")]
        let _ = id;
    }

    fn build_aux(&mut self, target: &EventLoopWindowTarget<UserEvent>, id: &str, url: String, title: &str, w: f64, h: f64, style: AuxStyle) -> Option<AuxWin> {
        let wb = crate::titlebar::floating_panel_builder(title, w, h);
        let window = match wb.build(target) {
            Ok(win) => Rc::new(win),
            Err(e) => {
                tracing::warn!(aux = %id, "could not create auxiliary window: {e}");
                return None;
            }
        };
        #[cfg(target_os = "macos")]
        let mut non_activating = false;
        #[cfg(not(target_os = "macos"))]
        let non_activating = false;
        #[cfg(target_os = "macos")]
        match style {
            AuxStyle::Glass(corner_radius) | AuxStyle::QuickEntry(corner_radius) => {
                if matches!(style, AuxStyle::QuickEntry(_)) {
                    non_activating = crate::macos::configure_quick_entry_panel(&window, corner_radius);
                } else {
                    crate::macos::configure_floating_panel(&window, corner_radius);
                }
                // The shell's theme as the main window has it (a rebuilt palette must not fall back to the system's).
                if let Some(main) = self.windows.get(MAIN_WINDOW) {
                    crate::macos::copy_appearance(&main.window, &window);
                }
            }
            AuxStyle::Island => crate::macos::configure_island_panel(&window),
        }
        #[cfg(not(target_os = "macos"))]
        let _ = style;

        let ipc_nonce = crate::ipc::new_nonce();
        let runtime_id = crate::ipc::new_runtime_id();
        // This computer's own palette, menu bar or island: known by id, with the full bridge.
        let sender = self.bridges.issue(id, None);
        let spec = ShellSpec {
            ground: None,
            window_id: id.to_string(),
            // Auxiliary windows always show the running host.
            env: None,
            url,
            setup: ShellSetup::for_binding(
                &self.environments.local,
                &scripts::WindowInit { window_id: id, pop: false, runtime_id: &runtime_id },
                self.dev_tools,
                &ipc_nonce,
                self.vibrant,
            ),
            host_url: self.environments.local.url.clone(),
            dev_tools: self.dev_tools,
            desktop_services: self.desktop_services,
            vibrant: self.vibrant,
            ipc: (self.make_ipc)(sender.clone(), Rc::downgrade(&window)),
            ipc_nonce,
            notify: self.notify.clone(),
        };
        let (view, layer) = match build_shell(&mut self.contexts, &window, spec) {
            Ok(v) => v,
            Err(e) => {
                window.set_visible(false);
                tracing::warn!(aux = %id, "could not create auxiliary shell view: {e}");
                return None;
            }
        };
        #[cfg(target_os = "macos")]
        {
            use objc2_app_kit::NSAutoresizingMaskOptions;
            let wk = view.webview();
            wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
            crate::macos::no_content_insets(&wk);
        }
        set_view_devtools(&view, self.developer_mode);
        self.bridges.install(&sender);
        self.by_tao.insert(window.id(), id.to_string());
        Some(AuxWin { view, layer, window, shown: false, idle: AuxIdle::default(), non_activating })
    }

    /// Start a scan of the installed applications when the cached list is older than a minute (or `force`). The scan
    /// reads `/Applications` and friends on a background thread, never on the main thread, and only one runs at a time;
    /// its result comes back as [`NativeNote::SystemAppsScanned`]. Until then the cached list is what is shown.
    pub fn refresh_system_apps(&mut self, force: bool) {
        if !self.desktop_services { return; }
        use std::sync::atomic::Ordering;
        let stale = self.system_apps_scanned_at.is_none_or(|at| at.elapsed() > std::time::Duration::from_secs(60));
        if !(force || stale) || self.system_apps_scanning.swap(true, Ordering::AcqRel) {
            return;
        }
        let (scanning, notify) = (self.system_apps_scanning.clone(), self.notify.clone());
        let spawned = std::thread::Builder::new().name("mini-sysapps".into()).spawn(move || {
            let apps = crate::sysapps::scan_installed_apps();
            scanning.store(false, Ordering::Release);
            notify(NativeNote::SystemAppsScanned(apps));
        });
        if let Err(e) = spawned {
            self.system_apps_scanning.store(false, Ordering::Release);
            tracing::debug!("could not start the installed-apps scan: {e}");
        }
    }

    /// A background scan finished: keep the list and hand it to the palette and the main shell when it changed.
    fn system_apps_scanned(&mut self, apps: Vec<crate::sysapps::SystemApp>) {
        self.system_apps_scanned_at = Some(Instant::now());
        if apps == self.system_apps {
            return;
        }
        self.system_apps = apps;
        let apps_script = scripts::system_apps_script(&json!(self.system_apps));
        if let Some(p) = &self.palette {
            let _ = p.view.evaluate_script(&apps_script);
        }
        if let Some(w) = self.windows.get(MAIN_WINDOW) {
            let _ = w.main.evaluate_script(&apps_script);
        }
    }

    pub fn push_palette_state(&mut self) {
        // The cached list goes out now; a stale one is rescanned in the background and pushed again when it changes.
        self.refresh_system_apps(false);
        let cb_json = if self.locked { json!([]) } else { json!(self.clipboard.list()) };
        let cb_script = scripts::clipboard_history_script(&cb_json);
        let apps_script = scripts::system_apps_script(&json!(self.system_apps));
        if let Some(p) = &self.palette {
            let _ = p.view.evaluate_script(&scripts::palette_shown_script(p.shown, self.locked));
            let _ = p.view.evaluate_script(&cb_script);
            let _ = p.view.evaluate_script(&apps_script);
        }
        self.send_clipboard_history(&cb_script);
        if let Some(w) = self.windows.get(MAIN_WINDOW) {
            let _ = w.main.evaluate_script(&apps_script);
        }
    }

    /// Run a clipboard-history script in every window allowed to see the person's clipboard
    /// ([`clipboard_history_windows`]): never in one bound to another computer.
    fn send_clipboard_history(&self, script: &str) {
        let ids = clipboard_history_windows(self.windows.iter().map(|(id, w)| (id.as_str(), w.binding.env.as_ref())));
        for id in ids {
            if let Some(w) = self.windows.get(id) {
                let _ = w.main.evaluate_script(script);
            }
        }
    }

    pub fn push_menubar_state(&self) {
        if let Some(m) = &self.menubar {
            let _ = m.view.evaluate_script(&scripts::menubar_shown_script(m.shown, &self.last_snapshot));
            match self.glance.latest() {
                Some(model) => {
                    let _ = m.view.evaluate_script(&scripts::glance_script(model));
                }
                // Nothing to show yet (the popover came up before the main shell published): ask for it.
                None => self.run_in_shell(&scripts::glance_watch_script(m.shown, true)),
            }
        }
    }

    /// The main shell published a new glance model: keep it and hand it to every presenter that exists.
    /// False when the model is refused (crate::glance), and the presenters keep what they had.
    pub fn accept_glance(&mut self, model: Value) -> bool {
        if !self.glance.accept(model) {
            return false;
        }
        if let Some(model) = self.glance.latest() {
            let script = scripts::glance_script(model);
            for presenter in [&self.menubar, &self.island].into_iter().flatten() {
                let _ = presenter.view.evaluate_script(&script);
            }
        }
        true
    }

    /// What the tray icon carries for the latest glance model.
    pub fn glance_mark(&self) -> crate::glance::TrayMark {
        self.glance.mark()
    }

    /// Whether `win` is a window that presents the glance model and may ask the main shell to act on it.
    pub fn is_glance_presenter(&self, win: &str) -> bool {
        win == MENUBAR_WINDOW || win == ISLAND_WINDOW
    }

    /// Run a script in a glance presenter's page; nothing happens when that presenter does not exist.
    pub fn run_in_glance_presenter(&self, win: &str, script: &str) {
        let presenter = match win {
            MENUBAR_WINDOW => self.menubar.as_ref(),
            ISLAND_WINDOW => self.island.as_ref(),
            _ => None,
        };
        if let Some(p) = presenter {
            let _ = p.view.evaluate_script(script);
        }
    }

    /// The island page mounted: give it the latest glance model (or ask the main shell for one).
    pub fn push_island_state(&self) {
        let Some(i) = &self.island else { return };
        match self.glance.latest() {
            Some(model) => {
                let _ = i.view.evaluate_script(&scripts::glance_script(model));
            }
            None => self.run_in_shell(&scripts::glance_watch_script(self.menubar.as_ref().is_some_and(|m| m.shown), true)),
        }
    }

    /// The island page asked for its expanded card or its compact shape.
    pub fn set_island_expanded(&mut self, expanded: bool) {
        if self.island_expanded != expanded {
            self.island_expanded = expanded;
            self.place_island();
        }
    }

    /// Bring the island in line with the setting and with what there is to show: create its window when the setting
    /// turns on, destroy it when it turns off, and in between show, hide and place it. Cheap enough to call on every
    /// glance model, snapshot and main-window move. Only macOS draws an island; elsewhere this does nothing.
    pub fn sync_island(&mut self, target: &EventLoopWindowTarget<UserEvent>) {
        if !Os::current().is_mac() || !self.island_on {
            if let Some(i) = self.island.take() {
                self.by_tao.remove(&i.window.id());
                i.window.set_visible(false);
            }
            self.island_expanded = false;
            return;
        }
        if self.island.is_none() {
            let url = crate::ipc::island_url(&self.environments.local.url);
            self.island = self.build_aux(target, ISLAND_WINDOW, url, "Mini Island", crate::island::PILL_W, crate::island::PILL_H, AuxStyle::Island);
        }
        let fullscreen = self.windows.get(MAIN_WINDOW).is_some_and(|w| w.window.fullscreen().is_some());
        let presenting = self.glance.latest().and_then(|m| m.get("audience")).and_then(Value::as_str) == Some("presenting");
        let show = crate::island::should_show(true, &self.glance.counts(), fullscreen, presenting);
        if !show {
            self.island_expanded = false;
        }
        if show {
            self.place_island();
        }
        if let Some(i) = self.island.as_mut() {
            if i.shown != show {
                i.shown = show;
                if show {
                    #[cfg(target_os = "macos")]
                    crate::macos::show_without_focus(&i.window);
                } else {
                    i.window.set_visible(false);
                }
            }
        }
    }

    /// Move and size the island window to its compact or expanded rectangle on the screen that has the notch.
    fn place_island(&mut self) {
        #[cfg(target_os = "macos")]
        if let (Some(i), Some(screen)) = (self.island.as_ref(), crate::macos::island_screen()) {
            let g = crate::island::geometry(&screen);
            let r = if self.island_expanded { g.expanded } else { g.compact };
            i.window.set_inner_size(LogicalSize::new(r.w, r.h));
            i.window.set_outer_position(LogicalPosition::new(r.x, r.y));
            let _ = i.view.set_bounds(Bounds { x: 0.0, y: 0.0, w: r.w, h: r.h }.to_rect());
            let _ = i.view.evaluate_script(&scripts::island_shape_script(g.has_notch, screen.safe_top, self.island_expanded));
        }
    }

    /// Whether the floating palette is on screen.
    pub fn palette_shown(&self) -> bool {
        self.palette.as_ref().is_some_and(|p| p.shown)
    }

    /// The app window (the main window or a pop-out, never the palette or another aux window) that has the keyboard now,
    /// if any: Mini is frontmost and one of its windows is key.
    pub fn key_app_window(&self) -> Option<String> {
        self.windows.iter().find(|(_, w)| w.window.is_focused()).map(|(id, _)| id.clone())
    }

    pub fn toggle_palette(&mut self, target: &EventLoopWindowTarget<UserEvent>) {
        if self.palette.as_ref().is_some_and(|p| p.shown) {
            self.hide_palette();
            return;
        }
        self.hide_menubar();
        if self.palette.is_none() {
            let url = crate::ipc::palette_url(&self.environments.local.url);
            self.palette = self.build_aux(target, PALETTE_WINDOW, url, "Mini Command Palette", PALETTE_W, PALETTE_H, AuxStyle::QuickEntry(14.0));
        }
        // What was copied since the last poll is in the history the palette shows (the stale apps rescan in
        // `push_palette_state`, off the main thread).
        self.poll_clipboard_now();
        let monitor = {
            #[cfg(target_os = "macos")]
            {
                crate::macos::mouse_screen_work_area()
            }
            #[cfg(not(target_os = "macos"))]
            {
                None
            }
        }
        .or_else(|| monitor_rects(target).into_iter().next())
        .unwrap_or((0.0, 0.0, 1440.0, 900.0));
        let (x, y, w, h) = crate::window_state::palette_rect(monitor, PALETTE_W, PALETTE_H);

        if let Some(p) = self.palette.as_mut() {
            p.window.set_inner_size(LogicalSize::new(w, h));
            p.window.set_outer_position(LogicalPosition::new(x, y));
            #[cfg(any(target_os = "macos", windows))]
            let _ = p.view.set_bounds(Bounds { x: 0.0, y: 0.0, w, h }.to_rect());
            // `set_visible` makes the window key; a non-activating one does so without bringing Mini or its other
            // windows forward, and hiding it leaves the app the person came from frontmost.
            p.window.set_visible(true);
            #[cfg(target_os = "macos")]
            let keyed = p.non_activating && crate::macos::is_key_window(&p.window);
            #[cfg(not(target_os = "macos"))]
            let keyed = false;
            if !keyed {
                focus_os_window(&p.window);
            }
            let _ = p.view.focus();
            p.shown = true;
            p.idle.shown();
        }
        self.push_palette_state();
    }

    pub fn hide_palette(&mut self) {
        if let Some(p) = self.palette.as_mut() {
            if p.shown {
                p.shown = false;
                if RELEASE_HIDDEN_AUX {
                    p.idle.hidden(Instant::now(), self.pressure);
                }
                p.window.set_visible(false);
                let _ = p.view.evaluate_script(&scripts::palette_shown_script(false, self.locked));
            }
        }
    }

    pub fn toggle_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>, phys_x: f64, phys_y: f64, phys_w: f64, phys_h: f64) {
        if self.menubar.as_ref().is_some_and(|m| m.shown) {
            self.hide_menubar();
            return;
        }
        self.hide_palette();
        if self.menubar.is_none() {
            let url = crate::ipc::menubar_url(&self.environments.local.url);
            self.menubar = self.build_aux(target, MENUBAR_WINDOW, url, "Mini", MENUBAR_W, MENUBAR_H, AuxStyle::Glass(12.0));
        }
        let anchor = tray_logical_anchor(target, phys_x, phys_y, phys_w, phys_h);
        let work_area = {
            #[cfg(target_os = "macos")]
            {
                crate::macos::screen_work_area_for_point(anchor.0 + anchor.2 / 2.0, anchor.1 + anchor.3 / 2.0)
            }
            #[cfg(not(target_os = "macos"))]
            {
                None
            }
        }
        .or_else(|| monitor_rects(target).into_iter().next())
        .unwrap_or((0.0, 0.0, 1440.0, 900.0));
        let (x, y, w, h) = crate::window_state::popover_rect(anchor, work_area, MENUBAR_W, MENUBAR_H);

        if let Some(m) = self.menubar.as_mut() {
            m.window.set_inner_size(LogicalSize::new(w, h));
            m.window.set_outer_position(LogicalPosition::new(x, y));
            #[cfg(any(target_os = "macos", windows))]
            let _ = m.view.set_bounds(Bounds { x: 0.0, y: 0.0, w, h }.to_rect());
            m.window.set_visible(true);
            focus_os_window(&m.window);
            let _ = m.view.focus();
            m.shown = true;
            m.idle.shown();
            let _ = m.view.evaluate_script(&scripts::menubar_shown_script(true, &self.last_snapshot));
            if let Some(model) = self.glance.latest() {
                let _ = m.view.evaluate_script(&scripts::glance_script(model));
            }
            // The main shell watches the widgets placed in the menu bar only while the popover is on screen.
            self.run_in_shell(&scripts::glance_watch_script(true, self.glance.latest().is_none()));
        }
    }

    pub fn hide_menubar(&mut self) {
        if let Some(m) = self.menubar.as_mut() {
            if m.shown {
                m.shown = false;
                if RELEASE_HIDDEN_AUX {
                    m.idle.hidden(Instant::now(), self.pressure);
                }
                m.window.set_visible(false);
                let _ = m.view.evaluate_script(&scripts::menubar_shown_script(false, &self.last_snapshot));
                self.run_in_shell(&scripts::glance_watch_script(false, false));
            }
        }
    }

    pub fn sync_background_snapshot(&mut self, snap: &mini_host::background::Snapshot) {
        self.island_on = self.desktop_services && snap.prefs.island;
        let locked = snap.glance.locked;
        self.locked = locked;
        self.last_snapshot = if locked {
            json!({
                "locked": true,
                "services": 0,
                "routines": 0,
                "pendingApprovals": 0,
                "pausedUntil": Value::Null,
                "keepRunning": snap.prefs.keep_running,
            })
        } else {
            json!({
                "locked": false,
                "services": snap.glance.services,
                "routines": snap.glance.routines,
                "pendingApprovals": snap.glance.pending_approvals,
                "pausedUntil": snap.glance.paused_until,
                "keepRunning": snap.prefs.keep_running,
            })
        };
        if locked {
            self.clipboard.clear();
            let empty_cb = scripts::clipboard_history_script(&json!([]));
            if let Some(p) = &self.palette {
                let _ = p.view.evaluate_script(&scripts::palette_shown_script(p.shown, true));
                let _ = p.view.evaluate_script(&empty_cb);
            }
            self.send_clipboard_history(&empty_cb);
        } else if let Some(p) = &self.palette {
            if p.shown {
                let _ = p.view.evaluate_script(&scripts::palette_shown_script(true, false));
            }
        }
        if let Some(m) = &self.menubar {
            let _ = m.view.evaluate_script(&scripts::menubar_shown_script(m.shown, &self.last_snapshot));
        }
    }

    /// The Dock badge for the latest glance model.
    pub fn glance_badge(&self) -> Option<String> {
        self.glance.badge()
    }

    pub fn clear_clipboard(&mut self) {
        self.clipboard.clear();
        #[cfg(target_os = "macos")]
        if self.desktop_services { crate::macos::clear_pasteboard(); }
        let empty_cb = scripts::clipboard_history_script(&json!([]));
        if let Some(p) = &self.palette {
            let _ = p.view.evaluate_script(&empty_cb);
        }
        self.send_clipboard_history(&empty_cb);
    }

    /// Whether the clipboard is worth watching now: macOS, unlocked, and the palette shown or Mini the active app with a
    /// window on screen. A hidden, minimized, covered or background Mini does not wake the main thread for it; it looks
    /// at once when the app becomes active ([`Native::poll_clipboard_now`]) or a window shows.
    fn clipboard_watched(&self) -> bool {
        if !self.desktop_services { return false; }
        clipboard_watch_needed(
            Os::current().is_mac() && !self.locked,
            self.palette.as_ref().is_some_and(|p| p.shown),
            app_active(),
            self.windows.values().any(|w| on_screen(&w.window)),
        )
    }

    /// Look at the clipboard now (the palette opens, a window gets the keyboard) and restart the poll interval.
    pub fn poll_clipboard_now(&mut self) {
        self.poll_clipboard();
        self.next_clipboard_poll = self.clipboard_watched().then(|| Instant::now() + CLIPBOARD_POLL);
    }

    /// Poll the clipboard when due and say when it is due next (`None`: not watched, nothing to wake up for). A window
    /// that just came on screen polls at once: something may have been copied while Mini was hidden.
    pub fn tick_clipboard(&mut self, now: Instant) -> Option<Instant> {
        if !self.clipboard_watched() {
            self.next_clipboard_poll = None;
            return None;
        }
        if self.next_clipboard_poll.is_none_or(|t| t <= now) {
            self.poll_clipboard();
            self.next_clipboard_poll = Some(now + CLIPBOARD_POLL);
        }
        self.next_clipboard_poll
    }

    fn poll_clipboard(&mut self) {
        if !self.desktop_services || self.locked {
            return;
        }
        #[cfg(target_os = "macos")]
        {
            let cc = crate::macos::pasteboard_change_count();
            if self.clipboard.observe_change(cc) {
                if let Some(text) = crate::macos::pasteboard_text() {
                    let now_ms = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0);
                    if self.clipboard.push(text, now_ms) {
                        if let Some(p) = &self.palette {
                            if p.shown {
                                let _ = p.view.evaluate_script(&scripts::clipboard_history_script(&json!(self.clipboard.list())));
                            }
                        }
                    }
                }
            }
        }
    }

    pub fn tile_active_window(&mut self, op: crate::window_state::TileOp, target: &EventLoopWindowTarget<UserEvent>) -> Option<String> {
        let win_id = self.primary().map(str::to_string).unwrap_or_else(|| MAIN_WINDOW.to_string());
        if win_id == MAIN_WINDOW && !self.main_visible() {
            self.focus_main();
        }
        let work_areas = {
            #[cfg(target_os = "macos")]
            {
                let mut areas = crate::macos::all_screen_work_areas();
                if areas.is_empty() {
                    areas = monitor_rects(target);
                }
                areas
            }
            #[cfg(not(target_os = "macos"))]
            {
                monitor_rects(target)
            }
        };
        if work_areas.is_empty() {
            return None;
        }
        let w = self.windows.get_mut(&win_id)?;
        if w.window.fullscreen().is_some() {
            return None;
        }
        if w.window.is_maximized() {
            w.window.set_maximized(false);
        }
        w.full_width = None;
        let full_min = w.full_min();
        w.window.set_min_inner_size(Some(LogicalSize::new(full_min.0, full_min.1)));
        let sf = w.window.scale_factor();
        let size = w.window.inner_size().to_logical::<f64>(sf);
        let pos = w.window.outer_position().ok().map(|p| p.to_logical::<f64>(sf)).unwrap_or(LogicalPosition::new(0.0, 0.0));
        let cx = pos.x + size.width / 2.0;
        let cy = pos.y + size.height / 2.0;
        let cur_idx = work_areas
            .iter()
            .position(|&(mx, my, mw, mh)| cx >= mx && cx < mx + mw && cy >= my && cy < my + mh)
            .unwrap_or(0);
        let target_idx = if op == crate::window_state::TileOp::NextScreen && work_areas.len() > 1 {
            (cur_idx + 1) % work_areas.len()
        } else {
            cur_idx
        };
        let (tx, ty, tw, th) = crate::window_state::tile_rect(op, (pos.x, pos.y, size.width, size.height), work_areas[target_idx]);
        w.window.set_outer_position(LogicalPosition::new(tx, ty));
        w.window.set_inner_size(LogicalSize::new(tw, th));
        focus_ctx(w);
        self.resize_window(&win_id);
        if win_id != MAIN_WINDOW {
            self.window_changed(&win_id);
        }
        Some(win_id)
    }

    /// Close every page and every pop-out, and release the views (before the main window goes away).
    /// The saver that writes this app's window-state files (the event loop saves the main window's through it too).
    pub fn saver(&self) -> &crate::window_state::Saver {
        &self.saver
    }

    /// The app is quitting: take every window off screen at once (main, pop-outs, inspectors, palette, menu bar,
    /// island), before the state flush and the host stop that follow. Nothing is forgotten (geometry was taken, and
    /// [`Native::shutdown`] still closes each window properly), and no later close brings a window back to the front.
    pub fn hide_for_quit(&mut self) {
        self.quitting = true;
        for w in self.windows.values() {
            w.window.set_visible(false);
        }
        for i in self.inspectors.values() {
            i.window.set_visible(false);
        }
        if let Some(p) = &self.palette {
            p.window.set_visible(false);
        }
        if let Some(m) = &self.menubar {
            m.window.set_visible(false);
        }
        if let Some(i) = &self.island {
            i.window.set_visible(false);
        }
    }

    pub fn shutdown(&mut self) {
        self.shared.drain();
        if let Some(p) = self.palette.take() {
            self.by_tao.remove(&p.window.id());
            p.window.set_visible(false);
        }
        if let Some(m) = self.menubar.take() {
            self.by_tao.remove(&m.window.id());
            m.window.set_visible(false);
        }
        if let Some(i) = self.island.take() {
            self.by_tao.remove(&i.window.id());
            i.window.set_visible(false);
        }
        let ids: Vec<String> = self.children.keys().cloned().collect();
        for id in ids {
            let _ = self.close(&id);
        }
        #[cfg(any(target_os = "linux", windows))]
        self.keepers.clear();
        let open: Vec<String> = self.inspectors.keys().cloned().collect();
        for id in open {
            self.close_inspector(&id);
        }
        // The pop-outs still open now are the ones to bring back; the set stays frozen while the app goes.
        self.put_away_pops();
    }

    /// Close every pop-out without forgetting it: take each one's last geometry, save the set under the current
    /// workspace, and keep that set as it is while they close (a quit, or a switch to another workspace). Leaves the
    /// open set frozen.
    fn put_away_pops(&mut self) {
        for w in self.windows.values_mut() {
            if let WinKind::Pop(p) = &mut w.kind {
                p.state = remembered(capture_state(&w.window, p.state), w.full_width);
            }
        }
        self.save_open_pops();
        self.open_pops_frozen = true;
        let pops: Vec<String> = self.windows.iter().filter(|(_, w)| matches!(w.kind, WinKind::Pop(_))).map(|(id, _)| id.clone()).collect();
        for id in pops {
            self.close_pop(&id);
        }
    }

    /// The host's active workspace is `workspace` (at launch, and on every `context.changed`). The first time, a set
    /// saved before the workspace was known becomes this workspace's. On a real switch the old workspace's pop-outs
    /// are put away (still saved under it) and the new one's come back. The same workspace again changes nothing, and
    /// so does anything once the app is quitting.
    pub fn set_pop_workspace(&mut self, target: &EventLoopWindowTarget<UserEvent>, workspace: &str, reopen: bool) {
        let workspace = workspace.trim();
        if workspace.is_empty() || workspace == self.pop_workspace || self.open_pops_frozen {
            return;
        }
        if self.pop_workspace == POP_WORKSPACE {
            // Windows already open (none at launch; the unkeyed set if the workspace could not be read then) are
            // simply the new workspace's from now on.
            if self.open_pops.adopt_unkeyed(workspace) {
                self.open_pops.save_with(&self.profile, &self.saver);
            }
            self.pop_workspace = workspace.to_string();
            return;
        }
        self.put_away_pops();
        self.open_pops_frozen = false;
        self.pop_workspace = workspace.to_string();
        self.restore_pops(target, reopen);
    }

    /// Save the pop-outs that are open now (in the order they opened) unless the file already says so.
    fn save_open_pops(&mut self) {
        if self.open_pops_frozen {
            return;
        }
        let mut open: Vec<(&String, &Pop, Option<EnvironmentId>)> =
            self.windows.iter().filter_map(|(id, w)| if let WinKind::Pop(p) = &w.kind { Some((id, &**p, w.remembered.saved())) } else { None }).collect();
        open.sort_by(|a, b| (a.0.len(), a.0).cmp(&(b.0.len(), b.0)));
        let set: Vec<OpenPop> = open
            .into_iter()
            .map(|(_, p, environment)| OpenPop {
                app_id: p.app_id.clone(),
                view_id: p.view_id.clone(),
                params: p.params.clone(),
                title: p.title.clone(),
                geometry: WindowState { environment, ..p.state },
            })
            .collect();
        if self.open_pops.set(&self.pop_workspace, set) {
            self.open_pops.save_with(&self.profile, &self.saver);
        }
    }

    /// Bring back the pop-outs that were open at the last quit, each at its own saved place (put back on a screen
    /// that exists) with its view and params, for the current workspace. At launch, and after a workspace switch.
    pub fn restore_pops(&mut self, target: &EventLoopWindowTarget<UserEvent>, reopen: bool) {
        let saved = self.open_pops.for_restore(&self.pop_workspace, reopen).to_vec();
        if saved.is_empty() {
            return;
        }
        self.open_pops_frozen = true;
        let monitors = monitor_rects(target);
        for (n, (pop, geometry)) in plan_restore(&saved, None, &monitors).into_iter().enumerate() {
            // Every pop-out comes back on the running host at once; its remembered environment is opened in the
            // background and it switches when that succeeds.
            let req = WindowRequest { app_id: pop.app_id, view_id: pop.view_id, params: pop.params, title: pop.title, nonce: format!("restore_{n}"), new_instance: true, instance: None };
            let remembered = Remembered::new(pop.geometry.environment);
            match self.open_window_placed(target, &req, MAIN_WINDOW, Some(geometry), self.environments.local.clone(), remembered) {
                Ok(opened) if !opened.reused => self.start_restore(&opened.window_id),
                // A reused window: cannot happen today (`new_instance` with no `instance` always creates one, see
                // `resolve_pop_open`). Were it reused, it keeps the environment it is on: restoring would rebuild a
                // shell the person is already using.
                Ok(_) => {}
                Err(e) => tracing::debug!(app = %req.app_id, view = %req.view_id, "pop-out not restored: {e}"),
            }
        }
        self.open_pops_frozen = false;
        self.save_open_pops();
        self.push_windows(None);
    }

    /// Notice URL changes that produce no page-load event (single-page apps, `pushState`), update clipboard history,
    /// and write the geometry of pop-outs that moved. URLs are looked at on the [`UrlPoll`] schedule only: every tick
    /// shortly after activity, else every [`URL_POLL_IDLE`]. The `pushState` change of a page on screen (W1) is still
    /// noticed: within a tick when it follows a press or a command, within [`URL_POLL_IDLE`] otherwise.
    pub fn tick(&mut self) {
        let now = Instant::now();
        let on_screen: Vec<&String> = self.children.iter().filter(|(_, c)| self.window_on_screen(&c.window)).map(|(id, _)| id).collect();
        if !on_screen.is_empty() && self.url_poll.wanted(now) {
            let changed: Vec<(String, String)> = on_screen
                .into_iter()
                .filter_map(|id| current_url(&self.children[id].view).filter(|u| !u.is_empty()).map(|u| (id.clone(), u)))
                .filter(|(id, url)| self.registry.get(id).is_some_and(|e| &e.url != url))
                .collect();
            self.url_poll.looked(now, !changed.is_empty());
            for (id, url) in changed {
                self.note_url(&id, &url);
            }
        }
        let mut open_changed = false;
        for w in self.windows.values_mut() {
            if let WinKind::Pop(p) = &mut w.kind {
                if p.dirty {
                    p.dirty = false;
                    p.state = remembered(capture_state(&w.window, p.state), w.full_width);
                    self.pop_states.set(&p.key, p.state);
                    self.pop_states_dirty = true;
                    open_changed = true;
                }
            }
        }
        if open_changed {
            self.save_open_pops();
        }
        if self.pop_states_dirty {
            self.pop_states_dirty = false;
            self.pop_states.save_with(&self.profile, &self.saver);
        }
    }

    fn note_url(&self, id: &str, url: &str) {
        if self.registry.set_url(id, url) {
            if let Some(e) = self.registry.get(id) {
                Emitter { sink: self.sink.clone(), app_id: e.app_id, id: id.to_string() }.emit("navigated", json!({ "url": url }));
            }
        }
    }

    fn child(&self, id: &str) -> MiniResult<&Child> {
        self.children.get(id).ok_or_else(|| MiniError::not_found("That page is not open."))
    }

    fn mark_active(&self, id: &str) {
        if let Some(c) = self.children.get(id) {
            self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(c.store, id.to_string());
        }
    }

    /// Run one command. Commands that wait for the page (`eval`, `find`, fill) answer from a callback.
    pub fn exec(&mut self, cmd: NativeCmd, reply: Reply) {
        // A command (an automation click, an `eval`) may move a single-page app to another route without a load.
        self.url_poll.activity(Instant::now());
        let ticket = cmd.ticket(&self.registry);
        let cmd = match cmd.check_owner(&self.registry) {
            Ok(cmd) => cmd,
            Err(error) => { let _ = reply.send(Err(error)); return; }
        };
        let slot: ReplySlot = Arc::new(Mutex::new(Some(reply)));
        let answer = |slot: &ReplySlot, r: MiniResult<Value>| {
            if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let _ = tx.send(r);
            }
        };
        match cmd {
            NativeCmd::Eval { id, script } => {
                let r = self.child(&id).and_then(|c| {
                    let slot = slot.clone();
                    c.view
                        .evaluate_script_with_callback(&scripts::eval_wrapper(&script), move |raw| {
                            if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                                let _ = tx.send(scripts::parse_eval_reply(&raw));
                            }
                        })
                        .map_err(to_mini)
                });
                if let Err(e) = r {
                    answer(&slot, Err(e));
                }
            }
            NativeCmd::Find { id, text, backwards } => {
                let r = self.child(&id).and_then(|c| find(&c.view, &text, backwards, slot.clone()));
                if let Err(e) = r {
                    answer(&slot, Err(e));
                }
            }
            NativeCmd::Fill { id, username, password } => {
                // The script holds the secrets; it is handed to the page and dropped, never logged.
                let r = self.child(&id).and_then(|c| {
                    let slot = slot.clone();
                    c.view
                        .evaluate_script_with_callback(&scripts::fill_script(&username, &password), move |raw| {
                            if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                                let _ = tx.send(scripts::parse_fill_reply(&raw));
                            }
                        })
                        .map_err(to_mini)
                });
                if let Err(e) = r {
                    answer(&slot, Err(e));
                }
            }
            NativeCmd::Capture { id, area, format, quality } => match self.child(&id) {
                Ok(c) => {
                    let slot = slot.clone();
                    capture_view(c, area, format, quality, Box::new(move |r| reply_with(&slot, r)));
                }
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::Agent { id, func, args } => match self.child(&id) {
                Ok(c) => AgentCall { id, func, args, reply: AgentReply::Text, ticket, slot: slot.clone() }.run(c, &self.notify),
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::Frames { id } => match self.child(&id) {
                Ok(c) => AgentCall { id, func: "frames".into(), args: vec![], reply: AgentReply::Result, ticket, slot: slot.clone() }.run(c, &self.notify),
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::SetStorePolicy { store, policy } => self.set_store_policy(store, policy, slot),
            NativeCmd::NativeInput { id, events } => match self.child(&id) {
                Ok(c) => {
                    let slot = slot.clone();
                    native_input(c, &events, ticket, Box::new(move |r| reply_with(&slot, r.map(|()| {
                        if Os::current().is_mac() { json!({ "delivered": true, "trusted": false }) } else { json!({ "trusted": true }) }
                    }))));
                }
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::Answer(a) => {
                let taken = slot.lock().unwrap_or_else(|e| e.into_inner()).take();
                if let Some(reply) = taken {
                    self.shared.answer(a, reply);
                }
            }
            NativeCmd::Hold { id, request_id } => {
                let r = self.child(&id).and_then(|_| self.shared.hold(&id, &request_id));
                answer(&slot, r);
            }
            NativeCmd::PickFiles { .. } | NativeCmd::CookiesExport { .. } | NativeCmd::SiteData { .. } | NativeCmd::ClearStore { .. } | NativeCmd::CookiesImport { .. }
                if !self.desktop_services => {
                    answer(&slot, Err(MiniError::forbidden("Access to system files or persistent website data is unavailable in a desktop rehearsal.")));
                }
            NativeCmd::PickFiles { window, multiple, accept } => match self.windows.get(&window) {
                Some(w) => {
                    let slot = slot.clone();
                    crate::picker::pick(
                        &w.window,
                        multiple,
                        &accept,
                        Box::new(move |paths| {
                            let list: Vec<String> = paths.iter().map(|p| p.display().to_string()).collect();
                            reply_with(&slot, Ok(json!({ "paths": list })));
                        }),
                    );
                }
                None => answer(&slot, Err(MiniError::not_found("That window was closed."))),
            },
            NativeCmd::CookiesExport { store } => self.cookies_export(store, slot),
            NativeCmd::SiteData { store } => self.site_data(store, slot),
            NativeCmd::ClearStore { store } => self.clear_store(store, slot),
            NativeCmd::CookiesImport { store, cookies } => self.cookies_import(store, cookies, slot),
            NativeCmd::SetBlocked { id, hosts } => match self.child(&id) {
                Ok(c) => {
                    let (slot, n) = (slot.clone(), hosts.len());
                    set_blocked(c, &id, &hosts, Box::new(move |r| reply_with(&slot, r.map(|()| json!({ "ok": true, "blocked": n })))));
                }
                Err(e) => answer(&slot, Err(e)),
            },
            other => {
                let r = self.exec_sync(other);
                answer(&slot, r);
            }
        }
    }

    // ------------------------------------------------------------------ cookies (CONTRACT § 3.6)

    /// The webview that stands for a store's cookies: one of its open pages, else a hidden page made for it.
    #[cfg(any(target_os = "linux", windows))]
    fn store_view(&mut self, store: Store) -> MiniResult<&WebView> {
        if self.children.values().any(|c| c.store == store) {
            return self.children.values().find(|c| c.store == store).map(|c| &c.view).ok_or_else(|| MiniError::internal("The page went away."));
        }
        if !self.keepers.contains_key(&store) {
            let keeper = self.build_keeper(store)?;
            self.keepers.insert(store, keeper);
        }
        Ok(&self.keepers[&store].view)
    }

    #[cfg(target_os = "linux")]
    fn build_keeper(&mut self, store: Store) -> MiniResult<Keeper> {
        let scratch = gtk::Box::new(gtk::Orientation::Vertical, 0);
        let view = builder_for(&mut self.contexts, store).with_url("about:blank").build_gtk(&scratch).map_err(|e| MiniError::internal(format!("Could not reach the cookie store: {e}")))?;
        Ok(Keeper { view, _scratch: scratch })
    }

    #[cfg(windows)]
    fn build_keeper(&mut self, store: Store) -> MiniResult<Keeper> {
        let hidden = Bounds { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
        let view = builder_for(&mut self.contexts, store)
            .with_url("about:blank")
            .with_bounds(hidden.to_rect())
            .with_visible(false)
            .with_focused(false)
            .build_as_child(&*self.windows[MAIN_WINDOW].window)
            .map_err(|e| MiniError::internal(format!("Could not reach the cookie store: {e}")))?;
        Ok(Keeper { view })
    }

    fn cookies_export(&mut self, store: Store, slot: ReplySlot) {
        // Before macOS 14 a project store would be the shared default store: never read it as the project's.
        if let Err(e) = store_supported(store) {
            return reply_with(&slot, Err(e));
        }
        let done: Box<dyn FnOnce(Result<Vec<crate::cookies::Cookie>, String>)> =
            Box::new(move |r| reply_with(&slot, r.map(crate::cookies::export_json).map_err(MiniError::internal)));
        #[cfg(target_os = "macos")]
        crate::macos::export_cookies(store_identifier(store), done);
        #[cfg(target_os = "linux")]
        match self.store_view(store).map(cookie_manager) {
            Ok(Some(cm)) => crate::gtk_cookies::export(&cm, done),
            Ok(None) => done(Err("The cookie store is not available.".into())),
            Err(e) => done(Err(e.message)),
        }
        #[cfg(windows)]
        match self.store_view(store).map(|v| v.webview()) {
            Ok(wv) => crate::win::export_cookies(&wv, done),
            Err(e) => done(Err(e.message)),
        }
    }

    /// `siteData` (X-ray): which other kinds of site data the store keeps per domain. WebKitGTK lists them from the
    /// store's data manager; other engines answer `unsupported` for now, and the Browser leaves the line out.
    fn site_data(&mut self, store: Store, slot: ReplySlot) {
        if let Err(e) = store_supported(store) {
            return reply_with(&slot, Err(e));
        }
        #[cfg(target_os = "linux")]
        match self.store_view(store) {
            Ok(v) => crate::auto_gtk::site_data(v, Box::new(move |r| reply_with(&slot, r))),
            Err(e) => reply_with(&slot, Err(e)),
        }
        #[cfg(not(target_os = "linux"))]
        reply_with(&slot, Err(automation::err::unsupported("This engine cannot list other site data yet.")));
    }

    /// `clearStore`: every kind of site data of one project profile, and its remembered permissions. The Browser closes
    /// the profile's tabs first; a page still open keeps what it has in memory until it is closed.
    fn clear_store(&mut self, store: Store, slot: ReplySlot) {
        if !matches!(store, Store::Project(_)) {
            return reply_with(&slot, Err(MiniError::invalid("Only a project profile can be cleared on its own.")));
        }
        if let Err(e) = store_supported(store) {
            return reply_with(&slot, Err(e));
        }
        self.shared.forget_store(store);
        let open = self.children.values().filter(|c| c.store == store).count();
        #[cfg(target_os = "macos")]
        crate::macos::clear_store(store_identifier(store), Box::new(move |r| reply_with(&slot, r.map(|()| json!({ "cleared": true, "openPages": open })).map_err(MiniError::internal))));
        #[cfg(not(target_os = "macos"))]
        {
            let _ = open;
            reply_with(&slot, Err(MiniError::new(ErrorCode::UnsupportedRole, "Clearing one project profile is not built for this system yet.")));
        }
    }

    fn cookies_import(&mut self, store: Store, cookies: Vec<crate::cookies::Cookie>, slot: ReplySlot) {
        if let Err(e) = store_supported(store) {
            return reply_with(&slot, Err(e));
        }
        let done: Box<dyn FnOnce(Result<crate::cookies::Report, String>)> = Box::new(move |r| reply_with(&slot, r.map(|r| r.to_json()).map_err(MiniError::internal)));
        #[cfg(target_os = "macos")]
        crate::macos::import_cookies(store_identifier(store), cookies, done);
        #[cfg(target_os = "linux")]
        match self.store_view(store).map(cookie_manager) {
            Ok(Some(cm)) => crate::gtk_cookies::import(&cm, cookies, done),
            Ok(None) => done(Err("The cookie store is not available.".into())),
            Err(e) => done(Err(e.message)),
        }
        #[cfg(windows)]
        match self.store_view(store).map(|v| v.webview()) {
            Ok(wv) => done(crate::win::import_cookies(&wv, cookies)),
            Err(e) => done(Err(e.message)),
        }
    }

    /// `setStorePolicy`: remembered for pages opened later and applied to the store's open pages. Replies when
    /// every open page has answered; a page whose engine cannot apply it makes the call `unsupported`.
    fn set_store_policy(&mut self, store: Store, policy: CookiePolicy, slot: ReplySlot) {
        self.shared.set_policy(store, policy);
        let pages: Vec<&Child> = self.children.values().filter(|c| c.store == store).collect();
        if pages.is_empty() {
            return reply_with(&slot, Ok(json!({})));
        }
        let left = Rc::new(std::cell::Cell::new(pages.len()));
        let failed = Rc::new(std::cell::Cell::new(false));
        for c in pages {
            let (slot, left, failed) = (slot.clone(), left.clone(), failed.clone());
            apply_policy(
                c,
                policy,
                Box::new(move |ok| {
                    failed.set(failed.get() || !ok);
                    left.set(left.get() - 1);
                    if left.get() == 0 {
                        reply_with(&slot, if failed.get() { Err(automation::err::unsupported("This engine cannot change the third-party cookie policy of an open page.")) } else { Ok(json!({})) });
                    }
                }),
            );
        }
        // the hidden page that holds the store's cookies when no page is open (it is not a tab: policy only)
        #[cfg(target_os = "linux")]
        for k in self.keeper_views(store) {
            crate::auto_gtk::apply_policy(k, policy);
        }
        #[cfg(not(target_os = "linux"))]
        let _ = self.keeper_views(store);
    }

    /// The hidden view that holds a store's cookies when no page of it is open, if one was made.
    fn keeper_views(&self, store: Store) -> Vec<&WebView> {
        #[cfg(any(target_os = "linux", windows))]
        {
            self.keepers.get(&store).map(|k| vec![&k.view]).unwrap_or_default()
        }
        #[cfg(target_os = "macos")]
        {
            let _ = store;
            Vec::new()
        }
    }

    fn exec_sync(&mut self, cmd: NativeCmd) -> MiniResult<Value> {
        match cmd {
            NativeCmd::Create { id, app_id, view_instance: _, window, url, bounds, store, visible, third_party } => {
                self.create(&id, &app_id, &window, &url, bounds, store, visible, third_party)?;
                Ok(json!({ "id": id }))
            }
            NativeCmd::Adopt { id, app_id, view_instance, fence } => {
                let child = self.child(&id)?;
                self.registry.adopt(&id, &app_id, &view_instance, &child.window, fence)
            }
            NativeCmd::Owned { .. } => Err(MiniError::internal("ownership wrapper was not checked")),
            NativeCmd::UpdateInspectorTitle { page_id, title } => {
                let updated = update_inspector_titles(self.inspectors.values_mut().map(|w| {
                    (w.page_id.as_deref(), &mut w.title, |title: &str| w.window.set_title(title))
                }), &page_id, &title);
                Ok(json!({ "updated": updated }))
            }
            NativeCmd::CloseInspectorPage { page_id } => {
                Ok(json!({ "closed": self.close_inspectors_for_page(&page_id) }))
            }
            NativeCmd::Navigate { id, url } => {
                if !self.desktop_services && !crate::ops::allow_shell_navigation(&self.environments.local.url, &url) {
                    return Err(MiniError::forbidden("Desktop rehearsals can open only fixture pages."));
                }
                let c = self.child(&id)?;
                c.view.load_url(&url).map_err(to_mini)?;
                self.registry.set_loading(&id, true);
                self.mark_active(&id);
                Ok(json!({}))
            }
            NativeCmd::SetBounds { id, bounds } => {
                self.place(&id, bounds)?;
                Ok(json!({}))
            }
            NativeCmd::SetMuted { id, muted } => {
                let c = self.children.get_mut(&id).ok_or_else(|| MiniError::not_found("That page is not open."))?;
                c.apply_muted(muted)?;
                Ok(json!({ "ok": true, "muted": muted }))
            }
            NativeCmd::SetVisible { id, visible } => {
                // While its window is occluded a shown page stays hidden natively until the overlay closes.
                let native = visible && !self.hiding(&self.child(&id)?.window);
                self.child(&id)?.set_visible(native)?;
                self.registry.set_visible(&id, visible);
                if visible {
                    self.mark_active(&id);
                }
                Ok(json!({}))
            }
            NativeCmd::Back { id } => {
                let view = &self.child(&id)?.view;
                let navigated = view.can_go_back().map_err(to_mini)?;
                if navigated { view.go_back().map_err(to_mini)?; }
                Ok(json!({ "navigated": navigated }))
            }
            NativeCmd::Forward { id } => {
                let view = &self.child(&id)?.view;
                let navigated = view.can_go_forward().map_err(to_mini)?;
                if navigated { view.go_forward().map_err(to_mini)?; }
                Ok(json!({ "navigated": navigated }))
            }
            NativeCmd::Reload { id } => {
                self.child(&id)?.view.reload().map_err(to_mini)?;
                Ok(json!({}))
            }
            NativeCmd::Stop { id } => {
                self.child(&id)?.view.evaluate_script("window.stop()").map_err(to_mini)?;
                Ok(json!({}))
            }
            NativeCmd::Close { id } => {
                self.close(&id)?;
                Ok(json!({}))
            }
            NativeCmd::Zoom { id, factor } => {
                self.child(&id)?.view.zoom(factor).map_err(to_mini)?;
                Ok(json!({}))
            }
            NativeCmd::Inspect { id, mode, point } => {
                inspect_view(self.child(&id)?, mode.as_deref(), point)?;
                Ok(json!({}))
            }
            NativeCmd::SetDeveloperMode { enabled: true } if !self.desktop_services => {
                Err(MiniError::forbidden("Developer tools are unavailable in a hidden desktop rehearsal."))
            }
            NativeCmd::SetDeveloperMode { enabled } => {
                self.set_developer_mode(enabled);
                Ok(json!({}))
            }
            NativeCmd::OpenInspectorWindow { .. } => Err(MiniError::internal("the inspector window is opened by the event loop")),
            NativeCmd::Eval { .. }
            | NativeCmd::Find { .. }
            | NativeCmd::Fill { .. }
            | NativeCmd::Capture { .. }
            | NativeCmd::Agent { .. }
            | NativeCmd::Frames { .. }
            | NativeCmd::Answer(_)
            | NativeCmd::Hold { .. }
            | NativeCmd::PickFiles { .. }
            | NativeCmd::NativeInput { .. }
            | NativeCmd::SetStorePolicy { .. }
            | NativeCmd::SetBlocked { .. }
            | NativeCmd::CookiesExport { .. }
            | NativeCmd::SiteData { .. }
            | NativeCmd::ClearStore { .. }
            | NativeCmd::CookiesImport { .. } => Err(MiniError::internal("deferred command in the synchronous path")),
        }
    }

    /// Put a page where the app asked (`bounds` in shell CSS pixels): shell zoom and top inset, then whole
    /// device pixels, then (macOS) AppKit's bottom-left origin. See [`crate::geometry`].
    fn place(&mut self, id: &str, bounds: Bounds) -> MiniResult<()> {
        let win = self.children.get(id).map(|c| c.window.clone()).ok_or_else(|| MiniError::not_found("That page is not open."))?;
        let w = self.windows.get(&win).ok_or_else(|| MiniError::not_found("That page's window was closed."))?;
        let scale = w.window.scale_factor();
        let target = geometry::snap(w.viewport.to_window(bounds), scale);
        let hiding = w.occlusion.hiding().then(|| w.occlusion.generation()).flatten();
        let c = self.children.get_mut(id).ok_or_else(|| MiniError::not_found("That page is not open."))?;
        c.bounds = bounds;
        #[cfg(target_os = "macos")]
        {
            c.container.place(&c.view.webview(), target);
        }
        #[cfg(target_os = "linux")]
        {
            let gw = c.view.webview();
            place_gtk(&self.windows[&win].layer, id, &gw, target);
        }
        #[cfg(windows)]
        {
            let _ = c.view.set_bounds(target.to_rect());
        }
        if let Some(seq) = hiding {
            // Keep the picture where the page would be, once per event-loop pass however often the page moved.
            let mv = json!({ "seq": seq, "id": id, "x": bounds.x, "y": bounds.y, "w": bounds.w, "h": bounds.h });
            self.occlusion_moves.entry(win).or_default().insert(id.to_string(), mv);
        }
        Ok(())
    }

    /// Tell each shell where its hidden pages moved since the last pass, in one script per window. A move made
    /// under an older occlusion generation is ignored by the shell (it checks `seq`). A lifted shell's mask and hit
    /// region follow its pages instead (moved, opened, closed, shown or hidden this pass; unchanged geometry is a
    /// no-op).
    pub fn flush_occlusion_moves(&mut self) {
        for (win, moves) in std::mem::take(&mut self.occlusion_moves) {
            let moves: Vec<Value> = moves.into_values().collect();
            self.run_in_shell_of(&win, &scripts::occlusion_moves_script(&moves));
        }
        let lifted: Vec<String> = self.windows.iter().filter(|(_, w)| w.occlusion.lifted()).map(|(id, _)| id.clone()).collect();
        for win in lifted {
            self.refresh_lift(&win);
        }
    }

    /// Close every native page owned by a shell view instance that just closed.
    pub fn close_pages_for_instance(&mut self, view_instance: &str) {
        for id in self.registry.ids_for_instance(view_instance) {
            let _ = self.close(&id);
        }
    }

    /// Close every native page of an app the person stopped, whatever view instance owns it.
    pub fn close_pages_for_app(&mut self, app_id: &str) {
        for id in self.registry.ids_for(app_id, None) {
            let _ = self.close(&id);
        }
    }

    fn close(&mut self, id: &str) -> MiniResult<()> {
        self.close_inspectors_for_page(id);
        // Whatever the page was waiting for is answered (dismissed, denied, cancelled) before it goes.
        self.shared.drop_page(id);
        let removed = self.children.remove(id);
        let win = removed.as_ref().map(|c| c.window.clone());
        #[cfg(target_os = "linux")]
        crate::auto_gtk::forget_blocked(id);
        #[cfg(target_os = "linux")]
        if let Some(w) = win.as_ref().and_then(|w| self.windows.get(w)) {
            w.layer.positions.borrow_mut().remove(id);
        }
        if let Some(w) = win.as_ref().and_then(|w| self.windows.get_mut(w)) {
            let fx = w.occlusion.forget(id, Instant::now());
            self.apply(win.as_deref().unwrap_or(MAIN_WINDOW), fx);
        }
        let entry = self.registry.remove(id);
        self.active.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, v| v != id);
        // Dropping the WebView destroys it (removes it from the window).
        drop(removed);
        if let Some(e) = entry {
            Emitter { sink: self.sink.clone(), app_id: e.app_id, id: id.to_string() }.emit("closed", Value::Null);
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn create(&mut self, id: &str, app_id: &str, win: &str, url: &str, bounds: Bounds, store: Store, visible: bool, third_party: Option<CookiePolicy>) -> MiniResult<()> {
        // The capability removes the registry entry when it gave up waiting; then there is nothing to build.
        if !self.registry.contains(id) {
            return Err(MiniError::new(ErrorCode::Conflict, "The page was cancelled before it opened."));
        }
        store_supported(store)?;
        let em = Emitter { sink: self.sink.clone(), app_id: app_id.to_string(), id: id.to_string() };
        let reg = self.registry.clone();
        let shared = self.shared.clone();
        let active = self.active.clone();
        let downloads = self.downloads.clone();
        // The window the page goes into (it may have closed since the capability routed the call).
        let Some(w) = self.windows.get(win) else {
            return Err(MiniError::not_found("That window was closed."));
        };
        let window = w.window.clone();
        #[cfg(target_os = "linux")]
        let layer = w.layer.clone();
        let fixture_origin = (!self.desktop_services).then(|| self.environments.local.url.clone());
        if fixture_origin.as_deref().is_some_and(|origin| !crate::ops::allow_shell_navigation(origin, url)) {
            return Err(MiniError::forbidden("Desktop rehearsals can open only fixture pages."));
        }

        // While its window is occluded a new page starts hidden; it appears when the overlay closes.
        let shown = visible && !w.occlusion.hiding();
        let first = geometry::snap(w.viewport.to_window(bounds), window.scale_factor());
        #[cfg(target_os = "macos")]
        let container = crate::macos::mount_page_container(&window, first, shown)
            .ok_or_else(|| MiniError::internal("Could not find the native page container."))?;
        #[cfg(target_os = "macos")]
        let first = Bounds { x: 0.0, y: 0.0, ..first };
        // The builder borrows `self.contexts` (Linux); everything else is a clone or a disjoint field.
        let builder = builder_for(&mut self.contexts, if self.desktop_services { store } else { Store::Private })
            .with_url(url)
            .with_bounds(first.to_rect())
            .with_visible(shown)
            .with_focused(false)
            .with_accept_first_mouse(true)
            .with_back_forward_navigation_gestures(true)
            .with_navigation_handler(move |url| fixture_origin.as_deref()
                .map_or_else(|| allow_child_navigation(&url), |origin| crate::ops::allow_shell_navigation(origin, &url)))
            .with_on_page_load_handler({
                let (em, reg, active, id) = (em.clone(), reg.clone(), active.clone(), id.to_string());
                move |event, url| match event {
                    PageLoadEvent::Started => {
                        active.lock().unwrap_or_else(|e| e.into_inner()).insert(store, id.clone());
                        reg.set_loading(&id, true);
                        // X-ray: requests from here on belong to the new document.
                        reg.with_logs(&id, |l| l.page_started(&url));
                        if reg.set_url(&id, &url) {
                            em.emit("navigated", json!({ "url": url }));
                        }
                        em.emit("loading", json!({ "url": url }));
                    }
                    PageLoadEvent::Finished => {
                        reg.set_loading(&id, false);
                        if reg.set_url(&id, &url) {
                            em.emit("navigated", json!({ "url": url }));
                        }
                        let title = reg.get(&id).map(|e| e.title).unwrap_or_default();
                        em.emit("loaded", json!({ "url": url, "title": title }));
                    }
                }
            })
            .with_document_title_changed_handler({
                let (em, reg, id) = (em.clone(), reg.clone(), id.to_string());
                move |title| {
                    if reg.set_title(&id, &title) {
                        em.emit("title", json!({ "title": title }));
                    }
                }
            })
            .with_new_window_req_handler({
                let em = em.clone();
                move |url, _features| {
                    // A popup becomes a new tab in the Browser app; never a stray native window.
                    if matches!(scheme_of(&url).as_deref(), Some("http") | Some("https")) {
                        em.emit("newWindow", json!({ "url": url }));
                    }
                    NewWindowResponse::Deny
                }
            });

        #[cfg(target_os = "macos")]
        let builder = if app_id == "dev.mini.browser" {
            builder.with_user_agent(SAFARI_USER_AGENT).with_initialization_script_for_main_only(SAFARI_NAVIGATOR, false)
        } else {
            builder
        };

        let builder = match downloads {
            Some(dir) => with_download_hooks(builder, store, &em, dir, &mut self.download_hook_stores, &reg, &self.sink, &active),
            None => builder,
        };

        // Console (and, where the engine has no network feed of its own, network) hooks, at document start in
        // every frame; they report through wry's IPC with a nonce only they know.
        let nonce = crate::ipc::new_nonce();
        let mut hooks = automation::hooks_script(&nonce, !Os::current().is_windows(), !crate::autostate::NETWORK_COMPLETE);
        if app_id == "dev.mini.browser" && store != Store::Agent {
            let peek = include_str!("../../../assets/automation/page-peek.js");
            hooks.push_str(&peek.replace("__MINI_NONCE__", &nonce));
        }
        let on_hook = {
            let (page, notify, registry) = (id.to_string(), self.notify.clone(), reg.clone());
            let shared = shared.clone();
            move |body: &str| {
                if shared.hook(&page, body, &nonce) {
                    if let Some(owner) = registry.get(&page).filter(|e| e.visible) {
                        notify(NativeNote::PagePress { page: page.clone(), owner_gen: owner.owner_gen });
                    }
                }
            }
        };
        #[cfg(windows)]
        let frame_hook = Rc::new(on_hook.clone());
        let builder = builder
            .with_initialization_script_for_main_only(hooks, false)
            .with_ipc_handler(move |req| on_hook(req.body()));

        #[cfg(target_os = "macos")]
        let view = builder.build_as_child(&container);
        #[cfg(windows)]
        let view = builder.build_as_child(&*window);
        #[cfg(target_os = "linux")]
        let view = build_overlay_child(builder, &layer, id, first, shown);
        #[cfg(target_os = "linux")]
        let _ = &window;
        let view = view.map_err(|e| MiniError::internal(format!("Could not open the page: {e}")))?;
        #[cfg(windows)]
        if let Err(error) = observe_frame_messages(&view, frame_hook) {
            tracing::warn!(%error, "Could not observe presses in embedded frames");
        }
        #[cfg(target_os = "macos")]
        if app_id == "dev.mini.browser" {
            crate::macos::configure_browser_page(&view.webview(), SAFARI_USER_AGENT);
        }
        #[cfg(target_os = "macos")]
        container.fit(&view.webview());
        // Prompts, permissions, logins, file choosers and the network log; then the cookie policy.
        #[allow(clippy::let_unit_value)]
        let auto = attach_automation(&view, &shared, id);
        if let Some(p) = third_party {
            if store != Store::Private {
                shared.set_policy(store, p);
            }
        }
        set_view_devtools(&view, self.developer_mode);
        let child = Child {
            view,
            #[cfg(target_os = "macos")]
            container,
            auto, window: win.to_string(), store, bounds,
        };
        apply_policy(&child, third_party.unwrap_or_else(|| shared.policy(store)), Box::new(|_| {}));
        self.children.insert(id.to_string(), child);
        self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(store, id.to_string());
        // wry rounds the first frame to whole points (pixels); put it exactly where `place` would.
        #[cfg(any(target_os = "macos", windows))]
        self.place(id, bounds)?;
        Ok(())
    }
}

/// WebView2 delivers iframe IPC to the individual frame, separately from wry's main-frame handler.
#[cfg(windows)]
fn observe_frame_messages(view: &WebView, on_message: Rc<dyn Fn(&str)>) -> windows::core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Frame2, ICoreWebView2Frame7, ICoreWebView2FrameCreatedEventArgs, ICoreWebView2_4};
    use webview2_com::{FrameChildFrameCreatedEventHandler, FrameCreatedEventHandler, FrameWebMessageReceivedEventHandler};
    use windows::core::Interface;

    fn attach(args: Option<ICoreWebView2FrameCreatedEventArgs>, on_message: Rc<dyn Fn(&str)>) -> windows::core::Result<()> {
        let Some(args) = args else { return Ok(()) };
        // SAFETY: these COM callbacks run on the WebView UI thread. Each frame owns its subscriptions.
        unsafe {
            let frame = args.Frame()?;
            let receive = on_message.clone();
            let messages = FrameWebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut value = windows::core::PWSTR::null();
                    if args.TryGetWebMessageAsString(&mut value).is_ok() {
                        receive(&webview2_com::take_pwstr(value));
                    }
                }
                Ok(())
            }));
            let mut token = 0;
            frame.cast::<ICoreWebView2Frame2>()?.add_WebMessageReceived(&messages, &mut token)?;
            if let Ok(parent) = frame.cast::<ICoreWebView2Frame7>() {
                let children = FrameChildFrameCreatedEventHandler::create(Box::new(move |_, args| attach(args, on_message.clone())));
                parent.add_FrameCreated(&children, &mut token)?;
            }
        }
        Ok(())
    }

    let frames = FrameCreatedEventHandler::create(Box::new(move |_, args| attach(args, on_message.clone())));
    let mut token = 0;
    // SAFETY: the WebView retains the callback for its lifetime on the UI thread.
    unsafe { view.webview().cast::<ICoreWebView2_4>()?.add_FrameCreated(&frames, &mut token) }
}

/// A script wry adds to a shell webview before any page script runs: in the main frame only, or in every frame.
#[derive(Debug, Clone, PartialEq, Eq)]
struct InitScript {
    source: String,
    main_frame_only: bool,
}

/// How a shell webview is set up for the environment it shows, beyond its page. Startup, a pop-out and a rebind
/// all get it from [`ShellSetup::for_binding`], and [`build_shell`] applies exactly this, so the clipboard rules
/// come and go with the binding: a rebind builds a new webview (new preferences) from the new binding.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ShellSetup {
    /// The initialization scripts, in the order they run.
    scripts: Vec<InitScript>,
    /// Switch script clipboard access off in the engine itself (macOS; Linux and Windows have `with_clipboard`).
    engine_clipboard_off: bool,
}

impl ShellSetup {
    /// A shell bound to `env` (`None`: this computer). Another computer's shell first gets the clipboard guard in
    /// every frame, so no page script (nor a frame it makes) runs with a working clipboard, and the engine's own
    /// clipboard switches off; then, like every shell, its own init script in the main frame. A local shell gets
    /// only the latter: exactly what `with_initialization_script` gave it, with the engine's defaults.
    fn new(env: Option<&EnvironmentId>, init_script: String) -> Self {
        let remote = env.is_some();
        let guard = remote.then(|| InitScript { source: scripts::CLIPBOARD_GUARD.to_owned(), main_frame_only: false });
        let scripts = guard.into_iter().chain([InitScript { source: init_script, main_frame_only: true }]).collect();
        ShellSetup { scripts, engine_clipboard_off: remote }
    }

    /// The setup of a shell window bound to `binding`.
    fn for_binding(binding: &Binding, window: &scripts::WindowInit<'_>, dev_tools: bool, ipc_nonce: &str, vibrant: bool) -> Self {
        Self::new(binding.env.as_ref(), binding.init_script(window, PLATFORM, dev_tools, ipc_nonce, vibrant))
    }

    /// Each script with the `for_main_only` wry is given for it, in order: what `build_shell` passes to
    /// `with_initialization_script_for_main_only`.
    fn wry_scripts(&self) -> Vec<(&str, bool)> {
        self.scripts.iter().map(|s| (s.source.as_str(), s.main_frame_only)).collect()
    }

    /// The steps [`build_shell`] takes, in order. When the engine's clipboard switches apply (macOS), the webview
    /// is built with no URL, switched, and only then loads: the switches are on before the page's first request,
    /// and the init scripts (installed by the build) still run before its first script. Otherwise (a local
    /// window, or Linux/Windows where the engine layer is a builder setting) wry loads as part of the build.
    fn build_steps(&self) -> &'static [ShellStep] {
        if self.engine_clipboard_off && Os::current().is_mac() {
            &[ShellStep::Build { load: false }, ShellStep::SwitchClipboardOff, ShellStep::Load]
        } else {
            &[ShellStep::Build { load: true }]
        }
    }
}

/// One step of building a shell webview (see [`ShellSetup::build_steps`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ShellStep {
    /// Build the webview with its init scripts installed; with `load`, wry also starts loading the shell's URL.
    Build { load: bool },
    /// Switch script clipboard access off in the engine (macOS).
    SwitchClipboardOff,
    /// Start loading the shell's URL.
    Load,
}

/// The windows that may be sent the person's clipboard history (or anything taken from the clipboard): the main
/// window, and only while it shows this computer. A window bound to another computer never gets it, and a
/// pop-out never did. The floating palette, always this computer's page, is not a window here.
fn clipboard_history_windows<'a>(windows: impl IntoIterator<Item = (&'a str, Option<&'a EnvironmentId>)>) -> Vec<&'a str> {
    windows.into_iter().filter(|(id, env)| *id == MAIN_WINDOW && env.is_none()).map(|(id, _)| id).collect()
}

/// The shell webview of a window (the main one, or a pop-out's): token injection, the IPC nonce, navigation
/// limited to the host's origin, links out to the system browser. Linux also gets the overlay for pages.
fn build_shell(contexts: &mut Contexts, window: &Window, spec: ShellSpec) -> anyhow::Result<(WebView, Layer)> {
    let ShellSpec { ground, window_id, env, url, mut setup, host_url, dev_tools, desktop_services, vibrant, ipc, ipc_nonce, notify } = spec;
    // Another computer's shell: no programmatic clipboard, and only plain web links leave for the system browser.
    let remote = env.is_some();
    setup.engine_clipboard_off |= !desktop_services;
    let steps = setup.build_steps();
    #[cfg(not(target_os = "macos"))]
    let _ = env;
    let size = window.inner_size().to_logical::<f64>(window.scale_factor());
    let full = Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height };

    let nav_host = host_url.clone();
    let ext_host = host_url.clone();
    let ipc_check = ipc_nonce;
    #[cfg(target_os = "macos")]
    let (gone_note, gone_win) = (notify.clone(), window_id.clone());
    let reload_note = notify;
    let builder = {
        #[cfg(target_os = "linux")]
        let b = WebViewBuilder::new_with_web_context(&mut contexts.shell);
        #[cfg(target_os = "macos")]
        let b = {
            let _ = &contexts;
            // A remote environment's shell is served from `127.0.0.1:<port>`, and ports are reused: its storage
            // (localStorage, IndexedDB, cookies) lives in a store of its own environment, never the local shell's
            // nor a removed environment's that had the same port.
            if desktop_services {
                WebViewBuilder::new().with_data_store_identifier(env.map_or(SHELL_STORE_ID, |env| environment_store_id(env.as_str())))
            } else {
                WebViewBuilder::new().with_incognito(true).with_focused(false)
            }
        };
        // The shell is a page of Mini, not a browser: no F5, Ctrl+F, Ctrl+P or F12 of Edge's own. Every window's
        // shell shares the first one's environment (one set of browser processes) once there is one.
        #[cfg(windows)]
        let b = match contexts.env.clone() {
            Some(env) => WebViewBuilder::new().with_environment(env),
            None => WebViewBuilder::new_with_web_context(&mut contexts.web),
        }
        .with_profile_name(SHELL_PROFILE)
        .with_browser_accelerator_keys(false);
        b
    };
    // `with_initialization_script_for_main_only(_, true)` is what `with_initialization_script` does.
    let builder = setup
        .wry_scripts()
        .into_iter()
        .fold(builder, |b, (source, main_only)| b.with_initialization_script_for_main_only(source, main_only))
    .with_devtools(dev_tools)
    // macOS and Windows with a backdrop: the window is glass; the shell paints only its cards.
    .with_transparent(vibrant)
    .with_on_page_load_handler(move |event, _url| {
        if matches!(event, PageLoadEvent::Started) {
            reload_note(NativeNote::ShellLoading { win: window_id.clone() });
        }
    })
    .with_clipboard(desktop_services && !remote)
    .with_accept_first_mouse(true)
    .with_bounds(full.to_rect())
    .with_ipc_handler({
        let origin = host_url.clone();
        move |req| {
            // Only the shell's own pages may talk to the desktop (the URL is the frame's on macOS, the main frame's on Linux).
            // App iframes can reach WebKit's handler too, so the message must also carry the nonce.
            if crate::ops::same_origin(&origin, &req.uri().to_string()) {
                match crate::ipc::open_envelope(req.body(), &ipc_check) {
                    Some(msg) => ipc(msg),
                    None => tracing::debug!("ignored an IPC message without the shell's nonce"),
                }
            }
        }
    })
    // Off its origin a shell navigation is cancelled; another computer's shell has a plain web link opened in the
    // system browser instead (the same rule as its links), so it can never show anything but its endpoint.
    .with_navigation_handler(move |url| match crate::ipc::shell_navigation(&nav_host, &url, remote) {
        crate::ipc::Navigation::Allow => true,
        crate::ipc::Navigation::OpenOutside if !desktop_services => false,
        crate::ipc::Navigation::OpenOutside => {
            if let Err(e) = crate::ipc::open_external(&url) {
                tracing::debug!("not opening a link from the shell: {}", e.message);
            }
            false
        }
        crate::ipc::Navigation::Cancel => {
            // The URL comes from the page: only whether it was another computer's shell is logged.
            tracing::debug!(remote, "blocked a navigation of the shell");
            false
        }
    })
    .with_new_window_req_handler(move |url, _features| {
        // `target="_blank"` links in the shell open in the system browser.
        if !desktop_services || url.starts_with(&ext_host) {
            return NewWindowResponse::Deny;
        }
        if remote && !crate::ipc::remote_link_allowed(&url) {
            tracing::debug!("a remote environment's shell asked to open a link it may not");
            return NewWindowResponse::Deny;
        }
        if let Err(e) = crate::ipc::open_external(&url) {
            tracing::debug!("not opening a link from the shell: {}", e.message);
        }
        NewWindowResponse::Deny
    });
    // The steps run back to back, before the run loop turns: an unloaded webview is never shown.
    // Until the page paints, the web view shows the ground the shell last painted (its theme pack's colour, in its
    // scheme), not the engine's white. A glass window is transparent: its first frame is the window's appearance, set here.
    let builder = match ground {
        Some(g) => {
            #[cfg(target_os = "macos")]
            crate::macos::set_appearance(window, if g.dark { crate::ipc::Appearance::Dark } else { crate::ipc::Appearance::Light });
            if vibrant { builder } else { builder.with_background_color((g.rgb[0], g.rgb[1], g.rgb[2], 255)) }
        }
        None => builder,
    };
    // macOS ends a web content process to take its memory back (and one can crash). The web view is then an empty pane
    // with no page left to ask for anything, so native is told and loads the shell again ([`NativeNote::ShellGone`]).
    #[cfg(target_os = "macos")]
    let builder = builder.with_on_web_content_process_terminate_handler(move || gone_note(NativeNote::ShellGone { win: gone_win.clone() }));
    let mut builder = Some(builder);
    let mut built: Option<(WebView, Layer)> = None;
    for step in steps {
        match (*step, &built) {
            (ShellStep::Build { load }, None) => {
                let Some(b) = builder.take() else { anyhow::bail!("a shell webview is built once") };
                built = Some(Native::build_main(if load { b.with_url(&url) } else { b }, window)?);
            }
            #[cfg(target_os = "macos")]
            (ShellStep::SwitchClipboardOff, Some((view, _))) => {
                // Once per window that lacks a switch (no page data), so no such remote window is silent.
                let off = crate::macos::switch_off_script_clipboard(view);
                if !off.all() {
                    if !desktop_services {
                        anyhow::bail!("This WebKit cannot isolate script clipboard access for a desktop rehearsal.");
                    }
                    tracing::warn!(?off, "this WebKit lacks an engine clipboard switch: a remote window is then only script-guarded");
                }
            }
            (ShellStep::Load, Some((view, _))) => view.load_url(&url)?,
            (step, _) => anyhow::bail!("shell build step {step:?} out of order"),
        }
    }
    built.ok_or_else(|| anyhow::anyhow!("the shell webview was not built"))
}

/// Platform chrome of a freshly built window: macOS autoresizing, no content insets, glass and traffic lights
/// (the main window's on the sidebar's first row, a pop-out's on its slim title bar); keyboard focus for the shell.
fn window_chrome(window: &Window, main: &WebView, pop: bool) {
    #[cfg(target_os = "macos")]
    {
        // Resize with the window without waiting for our Resized handler.
        use objc2_app_kit::NSAutoresizingMaskOptions;
        let wk = main.webview();
        wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
        // CSS y = 0 must be the window's top edge, not below the (transparent) title bar.
        crate::macos::no_content_insets(&wk);
        // Glass behind the transparent shell, and the traffic lights where the shell's bar has room for them.
        crate::macos::install_vibrancy(window);
        crate::macos::place_traffic_lights(window, pop);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, pop);
    let _ = main.focus();
}

/// Position an overlay child exactly (see [`Layer`]): the rect is handed to `get-child-position`.
#[cfg(target_os = "linux")]
fn place_gtk(layer: &Layer, id: &str, widget: &impl IsA<gtk::Widget>, b: Bounds) {
    let (x, y, w, h) = b.to_px();
    layer.positions.borrow_mut().insert(id.to_string(), gtk::gdk::Rectangle::new(x.clamp(-32_000, 32_000), y.clamp(-32_000, 32_000), w, h));
    widget.queue_resize();
    layer.overlay.queue_resize();
}

#[cfg(target_os = "macos")]
fn builder_for(_contexts: &mut Contexts, store: Store) -> WebViewBuilder<'_> {
    let b = WebViewBuilder::new();
    match store {
        Store::Personal => b.with_data_store_identifier(PERSONAL_STORE_ID),
        Store::Agent => b.with_data_store_identifier(AGENT_STORE_ID),
        Store::Private => b.with_incognito(true),
        Store::Project(k) => b.with_data_store_identifier(project_store_id(k.key())),
    }
}

/// A project page needs a store of its own. Before macOS 14 every WKWebView shares the default store, so a project page
/// would silently use the personal profile's accounts: it is refused instead (the Browser says why).
#[cfg(target_os = "macos")]
fn store_supported(store: Store) -> MiniResult<()> {
    if matches!(store, Store::Project(_)) && !crate::macos::separate_stores() {
        return Err(MiniError::new(ErrorCode::UnsupportedRole, "Project profiles need macOS 14 or later: this Mac keeps every page in one store.")
            .with_detail(json!({ "reason": "store_unavailable", "store": store.as_str() })));
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn store_supported(_store: Store) -> MiniResult<()> {
    Ok(())
}

/// Every page lives in the shell's WebView2 environment; the store picks the profile (own cookies, storage and
/// cache), and `private` is WebView2's InPrivate mode (nothing is kept).
#[cfg(windows)]
fn builder_for(contexts: &mut Contexts, store: Store) -> WebViewBuilder<'_> {
    let b = match contexts.env.clone() {
        Some(env) => WebViewBuilder::new().with_environment(env),
        None => WebViewBuilder::new(),
    };
    match store {
        Store::Personal => b.with_profile_name(PERSONAL_PROFILE),
        Store::Agent => b.with_profile_name(AGENT_PROFILE),
        Store::Private => b.with_incognito(true),
        // Not built or run on Windows yet (docs/design/browser-project-identities.md).
        Store::Project(k) => b.with_profile_name(format!("mini-{}", k.name())),
    }
}

#[cfg(target_os = "linux")]
fn builder_for(contexts: &mut Contexts, store: Store) -> WebViewBuilder<'_> {
    match store {
        Store::Personal => WebViewBuilder::new_with_web_context(&mut contexts.personal),
        Store::Agent => WebViewBuilder::new_with_web_context(&mut contexts.agent),
        Store::Private => WebViewBuilder::new().with_incognito(true),
        // Not built or run on Linux yet (docs/design/browser-project-identities.md).
        Store::Project(k) => {
            let root = contexts.root.clone();
            let ctx = contexts.projects.entry(k.name().to_string()).or_insert_with(|| {
                let dir = root.join("webdata").join(k.name());
                let _ = std::fs::create_dir_all(&dir);
                restrict(&dir);
                wry::WebContext::new(Some(dir))
            });
            WebViewBuilder::new_with_web_context(ctx)
        }
    }
}

/// Download handling. macOS: one delegate per webview, so the page is known. Linux: WebKit connects
/// the hook to the shared context, so a second hook would double every event; register one per store
/// and attribute the download to the page that was active last. Private pages have their own context.
#[allow(clippy::too_many_arguments, unused_variables)]
fn with_download_hooks<'a>(
    builder: WebViewBuilder<'a>,
    store: Store,
    own: &Emitter,
    downloads: PathBuf,
    registered: &mut HashSet<Store>,
    registry: &Registry,
    sink: &Arc<dyn EventSink>,
    active: &ActiveMap,
) -> WebViewBuilder<'a> {
    // Who gets the event: this page, or (shared Linux context) whichever page of the store was active last.
    let shared = Os::current().is_linux() && store != Store::Private;
    if shared && !registered.insert(store) {
        return builder;
    }
    let target = {
        let (own, registry, sink, active) = (own.clone(), registry.clone(), sink.clone(), active.clone());
        Arc::new(move || -> Option<Emitter> {
            if !shared {
                return Some(own.clone());
            }
            let id = active.lock().unwrap_or_else(|e| e.into_inner()).get(&store).cloned()?;
            let entry = registry.get(&id)?;
            Some(Emitter { sink: sink.clone(), app_id: entry.app_id, id })
        })
    };
    let on_start = {
        let target = target.clone();
        move |url: String, path: &mut PathBuf| {
            *path = confine_download(&downloads, path);
            if let Some(em) = target() {
                let filename = path.file_name().map(|n| n.to_string_lossy().to_string());
                em.emit("download", json!({ "state": "started", "url": url, "path": path.to_string_lossy(), "filename": filename }));
            }
            true
        }
    };
    builder.with_download_started_handler(on_start).with_download_completed_handler(move |url, path, ok| {
        if let Some(em) = target() {
            em.emit(
                "download",
                json!({ "state": if ok { "completed" } else { "failed" }, "url": url, "path": path.map(|p| p.to_string_lossy().to_string()) }),
            );
        }
    })
}

/// wry puts a GtkFixed child at a size request; we want an overlay child, so build into a scratch box
/// and move the widget over.
#[cfg(target_os = "linux")]
fn build_overlay_child(builder: WebViewBuilder<'_>, layer: &Layer, id: &str, bounds: Bounds, visible: bool) -> wry::Result<WebView> {
    let scratch = gtk::Box::new(gtk::Orientation::Vertical, 0);
    let view = builder.build_gtk(&scratch)?;
    let gw = view.webview();
    scratch.remove(&gw);
    gw.set_widget_name(id);
    // FILL: the widget takes exactly the rect `get-child-position` gives it (START would shrink it to its
    // natural size inside that rect).
    gw.set_halign(gtk::Align::Fill);
    gw.set_valign(gtk::Align::Fill);
    place_gtk(layer, id, &gw, bounds);
    layer.overlay.add_overlay(&gw);
    view.set_visible(visible)?;
    Ok(view)
}

/// Take a JPEG snapshot ([`crate::occlusion::SNAPSHOT_FORMAT`]) of a page as it is on screen. The callback runs
/// later, on the main thread. macOS: `WKWebView takeSnapshotWithConfiguration`. Linux:
/// `webkit_web_view_get_snapshot`. Windows: `CoreWebView2.CapturePreview`.
fn snapshot(view: &WebView, done: SnapDone) {
    #[cfg(target_os = "macos")]
    {
        crate::macos::snapshot(&view.webview(), crate::macos::SnapFormat::Jpeg, done);
    }
    #[cfg(windows)]
    {
        crate::win::capture_jpeg(&view.webview(), done);
    }
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::WebViewExt as _;
        let wk = view.webview();
        wk.snapshot(webkit2gtk::SnapshotRegion::Visible, webkit2gtk::SnapshotOptions::NONE, None::<&gtk::gio::Cancellable>, move |res| {
            done(res.map_err(|e| e.to_string()).and_then(|surface| surface_to_jpeg(&surface)));
        });
    }
}

/// A cairo surface (WebKitGTK snapshot) as base64 JPEG at [`crate::occlusion::JPEG_QUALITY`].
#[cfg(target_os = "linux")]
fn surface_to_jpeg(surface: &gtk::cairo::Surface) -> Result<String, String> {
    use base64::Engine as _;
    let image = gtk::cairo::ImageSurface::try_from(surface.clone()).map_err(|_| "the snapshot is not an image".to_string())?;
    let (w, h) = (image.width(), image.height());
    if w <= 0 || h <= 0 {
        return Err("the snapshot is empty".into());
    }
    let pixbuf = gtk::gdk::pixbuf_get_from_surface(surface, 0, 0, w, h).ok_or("could not read the snapshot")?;
    // gdk-pixbuf's JPEG saver takes the quality as a 0..100 string and ignores the surface's alpha channel.
    let quality = ((crate::occlusion::JPEG_QUALITY * 100.0).round() as u8).to_string();
    let jpeg = pixbuf.save_to_bufferv("jpeg", &[("quality", quality.as_str())]).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(jpeg))
}

/// Where a page's native view is (window logical pixels, top-left) and whether it is shown.
fn native_frame(view: &WebView, main: &WebView, scale: f64) -> (Bounds, bool) {
    #[cfg(target_os = "macos")]
    {
        let _ = (main, scale);
        crate::macos::frame_of(&view.webview())
    }
    #[cfg(windows)]
    {
        // wry reports the child window's rect in physical pixels of the top-level window.
        let _ = main;
        let r = view.bounds().unwrap_or_default();
        let (p, s) = (r.position.to_logical::<f64>(scale), r.size.to_logical::<f64>(scale));
        (Bounds { x: p.x, y: p.y, w: s.width, h: s.height }, crate::win::is_visible(&view.controller()))
    }
    #[cfg(target_os = "linux")]
    {
        let _ = scale;
        // Relative to the shell view, whose (0, 0) is the shell's CSS (0, 0).
        let gw = view.webview();
        let a = gw.allocation();
        let (x, y) = gw.translate_coordinates(&main.webview(), 0, 0).unwrap_or((a.x(), a.y()));
        let shown = gw.is_visible() && gw.is_mapped();
        (Bounds { x: x as f64, y: y as f64, w: a.width() as f64, h: a.height() as f64 }, shown)
    }
}

/// Answer a command that finished later (from a platform callback).
fn reply_with(slot: &ReplySlot, r: MiniResult<Value>) {
    if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let _ = tx.send(r);
    }
}

/// The fixed data store identifier of a store (macOS 14+; older systems share the default store).
#[cfg(target_os = "macos")]
fn store_identifier(store: Store) -> Option<[u8; 16]> {
    match store {
        Store::Personal => Some(PERSONAL_STORE_ID),
        Store::Agent => Some(AGENT_STORE_ID),
        Store::Private => None,
        Store::Project(k) => Some(project_store_id(k.key())),
    }
}

/// The WebKitGTK cookie manager of the web context a page belongs to.
#[cfg(target_os = "linux")]
fn cookie_manager(view: &WebView) -> Option<webkit2gtk::CookieManager> {
    use webkit2gtk::{WebViewExt as _, WebsiteDataManagerExt as _};
    view.webview().website_data_manager().and_then(|m| m.cookie_manager())
}

// ------------------------------------------------------------------------------------------ automation

/// Run an agent expression in the page's isolated world; the callback gets the agent's JSON text.
///
/// `ticket` was validated by [`Native::exec`] in this turn. GTK and macOS issue the script in this same turn, so only
/// WebView2 (whose world lookup answers from a later callback) re-validates it before issuing.
fn eval_agent(c: &Child, script: &str, ticket: OwnerTicket, done: Box<dyn FnOnce(MiniResult<String>)>) {
    #[cfg(target_os = "linux")]
    {
        drop(ticket);
        crate::auto_gtk::eval_isolated(&c.view, script, done);
    }
    #[cfg(windows)]
    c.auto.eval_isolated(script, ticket, done);
    #[cfg(target_os = "macos")]
    {
        drop(ticket);
        c.auto.eval_isolated(script, done);
    }
}

/// How an [`AgentCall`]'s raw answer reaches its reply.
pub enum AgentReply {
    /// The agent's JSON text as is (`NativeCmd::Agent`; the caller unwraps it).
    Text,
    /// Unwrapped here into its result ([`automation::unwrap_agent`]).
    Result,
}

/// One page-agent call. The agent is installed at document start, so the first try sends only the call
/// ([`automation::agent_call`]); a document the install missed answers [`automation::AGENT_MISSING`], and the call comes
/// back through the event loop ([`NativeNote::AgentNeedsBundle`]) to run once more with the bundle in front.
pub struct AgentCall {
    pub id: String,
    pub func: String,
    pub args: Vec<Value>,
    pub reply: AgentReply,
    pub ticket: OwnerTicket,
    pub slot: ReplySlot,
}

impl std::fmt::Debug for AgentCall {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AgentCall").field("id", &self.id).field("func", &self.func).finish_non_exhaustive()
    }
}

impl AgentCall {
    /// First try, without the bundle. `ticket` was validated by [`Native::exec`] in this turn.
    fn run(self, c: &Child, notify: &Notify) {
        let script = automation::agent_call(&self.func, &self.args);
        let ticket = self.ticket.clone();
        let notify = notify.clone();
        eval_agent(
            c,
            &script,
            ticket,
            Box::new(move |r| match r {
                Ok(raw) if automation::agent_missing(&raw) => notify(NativeNote::AgentNeedsBundle(self)),
                r => self.finish(r),
            }),
        );
    }

    /// Second try, from a later turn: re-checks the ticket, then sends the bundle with the call.
    fn run_with_bundle(self, c: &Child) {
        if let Err(e) = self.ticket.validate() {
            return self.finish(Err(e));
        }
        let script = automation::agent_script(&self.func, &self.args);
        let ticket = self.ticket.clone();
        eval_agent(c, &script, ticket, Box::new(move |r| self.finish(r)));
    }

    fn finish(self, r: MiniResult<String>) {
        match self.reply {
            AgentReply::Text => reply_with(&self.slot, r.map(Value::String)),
            AgentReply::Result => reply_with(&self.slot, r.and_then(|raw| automation::unwrap_agent(&raw))),
        }
    }
}

/// Connect the engine's prompt, permission, login, file chooser and network feeds for a page.
fn attach_automation(view: &WebView, shared: &Rc<Shared>, id: &str) -> AutoPage {
    #[cfg(target_os = "linux")]
    crate::auto_gtk::attach(view, crate::auto_gtk::Attach { shared: shared.clone(), page: id.to_string() });
    #[cfg(windows)]
    return crate::auto_win::attach(view, shared, id);
    #[cfg(target_os = "macos")]
    return crate::auto_mac::attach(view, shared, id);
}

/// Third-party cookie policy for a page; `done(false)` when the engine cannot apply it.
fn apply_policy(c: &Child, policy: CookiePolicy, done: Box<dyn FnOnce(bool)>) {
    #[cfg(target_os = "linux")]
    {
        crate::auto_gtk::apply_policy(&c.view, policy);
        done(true);
    }
    #[cfg(windows)]
    c.auto.set_policy(policy, done);
    #[cfg(target_os = "macos")]
    c.auto.set_policy(policy, done);
}

/// `setBlocked` (BRW-20): WebKitGTK compiles the hosts into a content filter on the page. WKWebView and WebView2 do not
/// block yet (`unsupported`): their rule lists need a build and a check on those systems first.
fn set_blocked(c: &Child, id: &str, hosts: &[String], done: Box<dyn FnOnce(MiniResult<()>)>) {
    #[cfg(target_os = "linux")]
    crate::auto_gtk::set_blocked(&c.view, id, hosts, done);
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (c, id, hosts);
        done(Err(automation::err::unsupported("This engine cannot block sites on a page yet.")));
    }
}

/// Native input; the callback runs when the page has taken the events. `unsupported` means the caller
/// should run the page script instead.
///
/// `ticket` as for [`eval_agent`]: WebView2 sends each event from the previous one's callback and re-validates it
/// before every send; GTK and macOS deliver the whole batch in this turn.
fn native_input(c: &Child, events: &[RawEvent], ticket: OwnerTicket, done: Box<dyn FnOnce(MiniResult<()>)>) {
    #[cfg(target_os = "linux")]
    {
        drop(ticket);
        done(crate::auto_gtk::send_input(&c.view, events));
    }
    #[cfg(windows)]
    c.auto.native_input(events, ticket, done);
    #[cfg(target_os = "macos")]
    {
        drop(ticket);
        c.auto.native_input(events, done);
    }
}

/// Allow (or stop allowing) the engine's own Inspect Element on a view: WebKitGTK `enable-developer-extras`, WebView2
/// `AreDevToolsEnabled`, WKWebView `isInspectable` (macOS 13.3+) and the developer-extras preference.
fn set_view_devtools(view: &WebView, enabled: bool) {
    #[cfg(target_os = "linux")]
    crate::auto_gtk::set_devtools(view, enabled);
    #[cfg(windows)]
    crate::auto_win::set_devtools(view, enabled);
    #[cfg(target_os = "macos")]
    crate::auto_mac::set_devtools(view, enabled);
}

fn inspect_view(c: &Child, mode: Option<&str>, point: Option<(f64, f64)>) -> MiniResult<()> {
    if mode == Some("point") || point.is_some() {
        return Err(crate::automation::err::unsupported("Point inspection on built-in pages uses the native context menu."));
    }
    #[cfg(target_os = "linux")]
    return crate::auto_gtk::inspect(&c.view, mode);
    #[cfg(windows)]
    { let _ = mode; c.auto.inspect() }
    #[cfg(target_os = "macos")]
    return crate::auto_mac::inspect(&c.view, mode);
}

/// `capture` with an area and format.
fn capture_view(c: &Child, area: CaptureArea, format: ImageFormat, quality: u8, done: Box<dyn FnOnce(MiniResult<Value>)>) {
    #[cfg(target_os = "linux")]
    crate::auto_gtk::capture(&c.view, area, format, quality, done);
    #[cfg(windows)]
    c.auto.capture(area, format, quality, done);
    #[cfg(target_os = "macos")]
    {
        // WKWebView's snapshot is the viewport as PNG; other areas and formats are not done yet.
        let _ = quality;
        use crate::macos::SnapFormat;
        let kind = match (area, format) {
            (CaptureArea::Viewport, ImageFormat::Png) => SnapFormat::Png,
            (CaptureArea::Thumbnail, ImageFormat::Png) => SnapFormat::Thumbnail,
            _ => {
                done(Err(automation::err::unsupported("This engine can capture the viewport as PNG only.")));
                return;
            }
        };
        let width = c.bounds.w;
        crate::macos::snapshot(
            &c.view.webview(),
            kind,
            Box::new(move |png| {
                done(png.map_err(|e| MiniError::internal(format!("Could not capture the page: {e}"))).and_then(|p| {
                    let (w, h) = automation::png_dimensions_b64(&p).ok_or_else(|| MiniError::internal("The capture is not a PNG."))?;
                    let scale = if kind == SnapFormat::Thumbnail && width > 0.0 { f64::from(w) / width } else { 1.0 };
                    Ok(automation::capture_result("image/png", p, w, h, scale))
                }))
            }),
        );
    }
}

fn to_mini(e: wry::Error) -> MiniError {
    MiniError::internal(format!("The page could not do that: {e}"))
}

/// The page's committed URL, without wry's `unwrap` on a missing URL (macOS panics before the first load).
fn current_url(view: &WebView) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let wk = view.webview();
        let url = unsafe { wk.URL() }?;
        let s = url.absoluteString()?;
        Some(s.to_string())
    }
    #[cfg(any(target_os = "linux", windows))]
    {
        view.url().ok()
    }
}

/// In-page search. macOS 11+: `WKWebView.findString`. Otherwise `window.find`.
fn find(view: &WebView, text: &str, backwards: bool, slot: ReplySlot) -> MiniResult<()> {
    #[cfg(target_os = "macos")]
    {
        if mac_find(view, text, backwards, slot.clone()) {
            return Ok(());
        }
    }
    view.evaluate_script_with_callback(&scripts::find_script(text, backwards), move |raw| {
        if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let r = scripts::parse_eval_reply(&raw).map(|v| json!({ "found": v.get("result").and_then(|b| b.as_bool()).unwrap_or(false) }));
            let _ = tx.send(r);
        }
    })
    .map_err(to_mini)
}

#[cfg(target_os = "macos")]
fn mac_find(view: &WebView, text: &str, backwards: bool, slot: ReplySlot) -> bool {
    use block2::RcBlock;
    use objc2::sel;
    use objc2_foundation::{MainThreadMarker, NSObjectProtocol, NSString};
    use objc2_web_kit::{WKFindConfiguration, WKFindResult};
    use std::ptr::NonNull;

    let Some(mtm) = MainThreadMarker::new() else { return false };
    let wk = view.webview();
    // `findString:withConfiguration:completionHandler:` exists since macOS 11.
    if !wk.respondsToSelector(sel!(findString:withConfiguration:completionHandler:)) {
        return false;
    }
    unsafe {
        let config = WKFindConfiguration::new(mtm);
        config.setBackwards(backwards);
        config.setCaseSensitive(false);
        config.setWraps(true);
        let handler = RcBlock::new(move |result: NonNull<WKFindResult>| {
            let found = result.as_ref().matchFound();
            if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let _ = tx.send(Ok(json!({ "found": found })));
            }
        });
        wk.findString_withConfiguration_completionHandler(&NSString::from_str(text), Some(&config), &handler);
    }
    true
}

#[derive(Debug, PartialEq, Eq)]
enum PopOpenPlan {
    ReuseInstance(String),
    ReuseMatching(String),
    CreateNew,
    NotFound,
}

fn resolve_pop_open<'a>(pops: impl IntoIterator<Item = (&'a str, &'a str, &'a str, Option<&'a Value>, &'a [WindowInfo])>, req: &WindowRequest) -> PopOpenPlan {
    let list: Vec<(&str, &str, &str, Option<&Value>, &[WindowInfo])> = pops.into_iter().collect();
    if let Some(inst) = req.instance.as_deref() {
        let win_id = inst.strip_prefix("pop_").unwrap_or(inst);
        if list.iter().any(|(id, app_id, view_id, _, views)| *id == win_id && ((*app_id == req.app_id && *view_id == req.view_id) || views.iter().any(|v| v.app_id == req.app_id && v.view_id == req.view_id))) {
            return PopOpenPlan::ReuseInstance(win_id.to_string());
        }
        return if req.new_instance { PopOpenPlan::CreateNew } else { PopOpenPlan::NotFound };
    }
    if !req.new_instance {
        // The view a window opened with matches with its params; a view that joined it later matches by app and view.
        if let Some((id, _, _, _, _)) = list.iter().find(|(_, app_id, view_id, params, views)| {
            let shown = views.iter().any(|v| v.app_id == req.app_id && v.view_id == req.view_id);
            let opened_with = *app_id == req.app_id && *view_id == req.view_id;
            shown && (!opened_with || *params == req.params.as_ref())
        }) {
            return PopOpenPlan::ReuseMatching((*id).to_string());
        }
    }
    PopOpenPlan::CreateNew
}

/// Bring an OS window forward without queuing tao's async `activateIgnoringOtherApps(true)` on macOS when Mini is
/// already active (which makes macOS Full Screen Spaces bounce back to the outgoing Space).
fn focus_os_window(window: &Window) {
    #[cfg(target_os = "macos")]
    crate::macos::focus_window(window);
    #[cfg(not(target_os = "macos"))]
    window.set_focus();
}

/// Whether the 500 ms tick has work: some open page's window is on screen (`pages_on_screen`, one per page), or
/// window geometry waits to be saved.
fn tick_needed(mut pages_on_screen: impl Iterator<Item = bool>, geometry_dirty: bool) -> bool {
    geometry_dirty || pages_on_screen.any(|shown| shown)
}

/// Whether the clipboard poll runs: `allowed` (macOS, unlocked), and the palette shown or Mini the active app with a
/// window on screen.
fn clipboard_watch_needed(allowed: bool, palette_shown: bool, app_active: bool, window_on_screen: bool) -> bool {
    allowed && (palette_shown || (app_active && window_on_screen))
}

/// Shown, not minimized, and (macOS) not entirely covered by other windows.
fn on_screen(window: &Window) -> bool {
    window.is_visible() && !window.is_minimized() && !os_occluded(window)
}

#[cfg(target_os = "macos")]
fn os_occluded(window: &Window) -> bool {
    crate::macos::window_occluded(window)
}

#[cfg(not(target_os = "macos"))]
fn os_occluded(_window: &Window) -> bool {
    false
}

#[cfg(target_os = "macos")]
fn app_active() -> bool {
    crate::macos::app_active()
}

#[cfg(not(target_os = "macos"))]
fn app_active() -> bool {
    true
}

fn focus_ctx(w: &WinCtx) {
    w.window.set_minimized(false);
    focus_os_window(&w.window);
    let _ = w.main.focus();
}

/// The main window was hidden: take it out of the focus order (oldest first), and say which window gets the keyboard:
/// the pop-out that had it last. The order keeps only that pop-out moved to the front; `None` when no pop-out is open.
fn front_after_main_hides(order: &mut Vec<String>, is_pop: impl Fn(&str) -> bool) -> Option<String> {
    order.retain(|w| w != MAIN_WINDOW);
    let at = order.iter().rposition(|w| is_pop(w))?;
    let next = order.remove(at);
    order.push(next.clone());
    Some(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn a_hidden_palette_is_let_go_after_the_grace_period_and_not_before() {
        let t0 = Instant::now();
        let mut idle = AuxIdle::default();
        // Built and shown: never released.
        idle.shown();
        assert_eq!(idle.deadline(), None);
        assert!(!idle.due(t0 + Duration::from_secs(3600)));
        // Hidden: kept for the whole grace period, released at its end.
        idle.hidden(t0, PressureLevel::Normal);
        assert_eq!(idle.deadline(), Some(t0 + AUX_KEEP_HIDDEN));
        assert_eq!(AUX_KEEP_HIDDEN, Duration::from_secs(60));
        assert!(!idle.due(t0));
        assert!(!idle.due(t0 + Duration::from_millis(59_999)));
        assert!(idle.due(t0 + AUX_KEEP_HIDDEN));
    }

    #[test]
    fn reopening_within_the_grace_period_keeps_the_webview_and_restarts_the_clock() {
        let t0 = Instant::now();
        let mut idle = AuxIdle::default();
        idle.hidden(t0, PressureLevel::Normal);
        // Reopened at 59 s: the tick at 60 s finds nothing due (and no deadline is left to wake the loop for).
        idle.shown();
        assert_eq!(idle.deadline(), None);
        assert!(!idle.due(t0 + AUX_KEEP_HIDDEN));
        // Hidden again at 70 s: a full grace period from then, not from the first hide.
        let t1 = t0 + Duration::from_secs(70);
        idle.hidden(t1, PressureLevel::Normal);
        assert!(!idle.due(t0 + Duration::from_secs(129)));
        assert!(idle.due(t1 + AUX_KEEP_HIDDEN));
        // Quick open/close cycles never release: count the releases over 1000 of them, 1 s apart.
        let mut releases = 0;
        let mut now = t0;
        for _ in 0..1000 {
            idle.hidden(now, PressureLevel::Normal);
            now += Duration::from_secs(1);
            releases += usize::from(idle.due(now));
            idle.shown();
        }
        assert_eq!(releases, 0);
    }

    #[test]
    fn a_shell_whose_process_ended_is_loaded_again_but_not_for_ever() {
        let mut revivals = ShellRevivals::default();
        let t0 = Instant::now();
        let at = |secs: u64| t0 + std::time::Duration::from_secs(secs);
        // Three in a minute, then no more: a page that ends its process on every load is left alone.
        assert!(revivals.allow("main", at(0)));
        assert!(revivals.allow("main", at(5)));
        assert!(revivals.allow("main", at(10)));
        assert!(!revivals.allow("main", at(15)));
        // Each window is counted on its own.
        assert!(revivals.allow("pop_1", at(15)));
        // An hour of ordinary use later the window is helped again.
        assert!(revivals.allow("main", at(3600)));
    }

    #[test]
    fn every_shell_web_view_reports_its_process_ending() {
        // One place builds a shell web view (main window and pop-outs); it must hand the ending to native, which reloads.
        let src = include_str!("native.rs");
        let builds = src.matches(".with_on_web_content_process_terminate_handler(move || gone_note(NativeNote::ShellGone").count();
        assert_eq!(builds, 2, "the builder and this test");
        assert!(src.contains("if let Err(error) = w.main.reload() {"), "ShellGone must load the shell again");
    }

    #[test]
    fn memory_pressure_at_warning_or_worse_lets_a_hidden_palette_go_at_once() {
        let t0 = Instant::now();
        let mut idle = AuxIdle::default();
        idle.hidden(t0, PressureLevel::Normal);
        // Released the moment it is hidden: 0 ms of the 60 s grace kept.
        assert!(aux_release_due(false, idle, t0, PressureLevel::Warning));
        assert!(aux_release_due(false, idle, t0, PressureLevel::Critical));
        // Never hidden (or not on a platform that releases): nothing to let go, whatever the pressure.
        assert!(!aux_release_due(false, AuxIdle::default(), t0, PressureLevel::Critical));
    }

    #[test]
    fn normal_memory_pressure_keeps_the_grace_period() {
        let t0 = Instant::now();
        let mut idle = AuxIdle::default();
        idle.hidden(t0, PressureLevel::Normal);
        assert!(!aux_release_due(false, idle, t0, PressureLevel::Normal));
        assert!(!aux_release_due(false, idle, t0 + AUX_KEEP_HIDDEN - Duration::from_millis(1), PressureLevel::Normal));
        assert!(aux_release_due(false, idle, t0 + AUX_KEEP_HIDDEN, PressureLevel::Normal));
    }

    #[test]
    fn a_palette_hidden_while_pressure_stays_at_warning_is_due_at_once() {
        // Warning settled at t0 (stored in `Native`); nothing was hidden then. The palette is shown, then hidden at 5 min.
        let t0 = Instant::now();
        let level = PressureLevel::Warning;
        let mut idle = AuxIdle::default();
        idle.shown();
        let t1 = t0 + Duration::from_secs(300);
        idle.hidden(t1, level);
        // Its deadline is the hide itself, so the loop's `next_deadline() <= now` check ticks and lets it go: 0 ms, not 60 s.
        assert_eq!(idle.deadline(), Some(t1));
        assert!(idle.due(t1));
        assert!(aux_release_due(false, idle, t1, level));
        // Back at Normal, a hide keeps the full grace period again.
        idle.shown();
        idle.hidden(t1, PressureLevel::Normal);
        assert_eq!(idle.deadline(), Some(t1 + AUX_KEEP_HIDDEN));
        assert!(!aux_release_due(false, idle, t1, PressureLevel::Normal));
    }

    #[test]
    fn a_shown_palette_or_popover_is_never_let_go() {
        let t0 = Instant::now();
        let mut idle = AuxIdle::default();
        // Even with a stale deadline left over, a shown window stays, at any pressure and any time.
        idle.hidden(t0, PressureLevel::Normal);
        for level in [PressureLevel::Normal, PressureLevel::Warning, PressureLevel::Critical] {
            assert!(!aux_release_due(true, idle, t0 + Duration::from_secs(3600), level));
        }
        idle.shown();
        assert!(!aux_release_due(true, idle, t0, PressureLevel::Critical));
    }

    #[test]
    fn a_rebuilt_palette_or_popover_loads_the_address_of_its_first_open() {
        // The address carries no per-build secret (the token and the IPC nonce go in the init script, made by the same
        // `build_aux` call both times), so a rebuild after a release loads exactly what the first open did.
        let host = "http://127.0.0.1:43210/";
        assert_eq!(crate::ipc::palette_url(host), "http://127.0.0.1:43210/?palette=1");
        assert_eq!(crate::ipc::palette_url(host), crate::ipc::palette_url(host));
        assert_eq!(crate::ipc::menubar_url(host), "http://127.0.0.1:43210/?menubar=1");
    }

    #[test]
    fn an_idle_page_has_its_url_looked_at_slowly_and_activity_makes_it_fast() {
        let t0 = Instant::now();
        let mut poll = UrlPoll::new(t0);
        // The first look is due at once (a window that just came on screen is looked at on the next tick).
        assert!(poll.wanted(t0));
        assert_eq!(poll.deadline(t0), None, "a due look rides the tick, never a past wake-up");
        poll.looked(t0, false);
        // Idle: no tick for URLs until URL_POLL_IDLE, and the loop sleeps until then (was every 500 ms).
        let half = t0 + std::time::Duration::from_millis(500);
        assert!(!poll.wanted(half));
        assert_eq!(poll.deadline(half), Some(t0 + URL_POLL_IDLE));
        assert!(poll.wanted(t0 + URL_POLL_IDLE));
        // A press (or a command) makes every tick look for URL_POLL_HOT, so a pushState after a click is noticed
        // within a tick, as in W1.
        poll.activity(half);
        for ms in [500u64, 1000, 1500, 4900] {
            assert!(poll.wanted(half + std::time::Duration::from_millis(ms)), "hot at +{ms} ms");
            poll.looked(half + std::time::Duration::from_millis(ms), false);
        }
        let cooled = half + URL_POLL_HOT + std::time::Duration::from_millis(100);
        assert!(!poll.wanted(cooled), "back to the slow schedule once the activity is over");
        // A noticed change keeps it hot (routes often change several times in a row).
        let mut poll = UrlPoll::new(t0);
        poll.looked(t0, true);
        assert!(poll.wanted(t0 + std::time::Duration::from_millis(500)));
        // Never earlier than the idle schedule while idle: at most 1 / URL_POLL_IDLE wake-ups a second.
        assert!(URL_POLL_IDLE >= std::time::Duration::from_secs(2) && URL_POLL_IDLE <= std::time::Duration::from_secs(5));
    }

    #[test]
    fn the_tick_runs_only_for_pages_on_screen_or_geometry_to_save() {
        // No pages, nothing to save: the loop sleeps until an event.
        assert!(!tick_needed(std::iter::empty(), false));
        // Pages open, but every window they are in is hidden, minimized or covered: no URL polling.
        assert!(!tick_needed([false, false, false].into_iter(), false));
        // One page on screen is enough (its `pushState` URL changes are noticed).
        assert!(tick_needed([false, true].into_iter(), false));
        // Geometry still to write is written even with every window hidden.
        assert!(tick_needed([false].into_iter(), true));
        assert!(tick_needed(std::iter::empty(), true));
    }

    #[test]
    fn the_clipboard_is_watched_only_while_mini_is_active_and_on_screen() {
        // allowed, palette shown, app active, window on screen
        assert!(clipboard_watch_needed(true, false, true, true));
        assert!(!clipboard_watch_needed(true, false, false, true), "another app is active");
        assert!(!clipboard_watch_needed(true, false, true, false), "no window on screen");
        assert!(clipboard_watch_needed(true, true, false, false), "the palette shows over another app");
        assert!(!clipboard_watch_needed(false, true, true, true), "locked, or not macOS");
    }

    fn remote_binding() -> Binding {
        let env = EnvironmentId::remote("env_0123456789ab").unwrap();
        Binding { env: Some(env), name: "Studio".into(), url: "http://127.0.0.1:53111".into(), token: "wtok_remote".into() }
    }

    fn local_binding() -> Binding {
        Binding::local("http://127.0.0.1:7410", "wsh_local")
    }

    /// What a shell on `binding` is built with: the very call startup, a pop-out and a rebind make.
    fn setup_for(binding: &Binding) -> ShellSetup {
        ShellSetup::for_binding(binding, &scripts::WindowInit { window_id: MAIN_WINDOW, pop: false, runtime_id: "rt_1" }, false, "nonce_1", false)
    }

    fn has_guard(setup: &ShellSetup) -> bool {
        setup.wry_scripts().iter().any(|(source, _)| *source == scripts::CLIPBOARD_GUARD)
    }

    #[test]
    fn a_remote_window_gets_the_clipboard_guard_and_a_local_one_does_not() {
        let binding = remote_binding();
        let init = binding.init_script(&scripts::WindowInit { window_id: MAIN_WINDOW, pop: false, runtime_id: "rt_1" }, PLATFORM, false, "nonce_1", false);
        let setup = setup_for(&binding);
        let remote = setup.wry_scripts();
        // The guard comes first, so nothing else in the page (the shell's own init script included) runs before it.
        assert_eq!(remote[0].0, scripts::CLIPBOARD_GUARD);
        assert_eq!(remote.last(), Some(&(init.as_str(), true)));
        // A local window gets exactly what it had before: only its init script, in the main frame.
        let local = local_binding();
        let init = local.init_script(&scripts::WindowInit { window_id: MAIN_WINDOW, pop: false, runtime_id: "rt_1" }, PLATFORM, false, "nonce_1", false);
        assert_eq!(setup_for(&local).wry_scripts(), vec![(init.as_str(), true)]);
    }

    #[test]
    fn the_clipboard_guard_is_injected_into_every_frame() {
        // `wry_scripts` is what `build_shell` hands to `with_initialization_script_for_main_only(source, main_only)`.
        let setup = setup_for(&remote_binding());
        let guard: Vec<_> = setup.wry_scripts().into_iter().filter(|(source, _)| *source == scripts::CLIPBOARD_GUARD).collect();
        assert_eq!(guard, vec![(scripts::CLIPBOARD_GUARD, false)], "the guard must reach sub-frames, not the main frame only");
    }

    // A rebind builds a new shell from the new binding through `ShellSetup::for_binding`: scripts and engine
    // switches both follow the new binding, and the old webview (with its preferences) is dropped.
    #[test]
    fn a_rebind_to_local_drops_the_clipboard_guard() {
        let (before, after) = (setup_for(&remote_binding()), setup_for(&local_binding()));
        assert!(has_guard(&before) && before.engine_clipboard_off);
        assert!(!has_guard(&after) && !after.engine_clipboard_off);
        assert!(after.wry_scripts().iter().all(|(source, _)| !source.contains("wtok_remote")));
    }

    #[test]
    fn a_rebind_to_remote_adds_it() {
        let (before, after) = (setup_for(&local_binding()), setup_for(&remote_binding()));
        assert!(!has_guard(&before) && !before.engine_clipboard_off);
        assert!(has_guard(&after) && after.engine_clipboard_off);
        assert!(after.wry_scripts().iter().any(|(source, _)| source.contains("wtok_remote")));
    }

    #[test]
    fn a_remote_window_gets_the_engine_clipboard_switches_and_a_local_one_does_not() {
        assert!(setup_for(&remote_binding()).engine_clipboard_off);
        assert!(!setup_for(&local_binding()).engine_clipboard_off);
        // Auxiliary windows always show the running host.
        assert!(!ShellSetup::new(None, "init".into()).engine_clipboard_off);
        // The private WebKit names the switches use, asked of this machine's WebKit (none is guessed). WebKit's
        // feature list can only be read on the main thread, which a test thread is not; the methods the
        // switches are sent through can be asked from anywhere. So under `cargo test` the main-thread assertion
        // below never runs: that every feature exists is confirmed by the live check (task-20-report.md).
        #[cfg(target_os = "macos")]
        {
            let methods = crate::macos::engine_clipboard_selectors_present();
            eprintln!("WebKit clipboard switch methods (toggles, script clipboard, DOM paste): {methods:?}");
            assert_eq!(methods, (true, true, true));
            if let Some(mtm) = objc2_foundation::MainThreadMarker::new() {
                let found = crate::macos::engine_clipboard_switches_present(mtm);
                eprintln!("WebKit engine clipboard switches on this machine: {found:?}");
                assert!(found.all(), "{found:?}");
            }
        }
    }

    // R1: the engine switches are on before a remote page starts loading. `build_shell` takes exactly these
    // steps, in this order; a remote shell is built with no URL so nothing loads until the switches are on.
    #[test]
    fn a_remote_window_is_switched_off_before_its_page_loads() {
        let remote = setup_for(&remote_binding()).build_steps();
        #[cfg(target_os = "macos")]
        {
            assert_eq!(remote, [ShellStep::Build { load: false }, ShellStep::SwitchClipboardOff, ShellStep::Load]);
            let switched = remote.iter().position(|s| *s == ShellStep::SwitchClipboardOff);
            let loaded = remote.iter().position(|s| matches!(s, ShellStep::Load | ShellStep::Build { load: true }));
            assert!(switched < loaded, "loading before switching: {remote:?}");
        }
        // Linux and Windows: the engine layer is a builder setting, so the build loads as it always did.
        #[cfg(not(target_os = "macos"))]
        assert_eq!(remote, [ShellStep::Build { load: true }]);
        // A local window's build is unchanged: one step, which loads.
        assert_eq!(setup_for(&local_binding()).build_steps(), [ShellStep::Build { load: true }]);
    }

    #[test]
    fn clipboard_history_is_never_pushed_to_a_remote_window() {
        let remote = remote_binding().env;
        // A main window bound to another computer gets none, and neither does any pop-out.
        assert!(clipboard_history_windows([(MAIN_WINDOW, remote.as_ref()), ("pop_1", None)]).is_empty());
        assert_eq!(clipboard_history_windows([(MAIN_WINDOW, None), ("pop_1", remote.as_ref()), ("pop_2", None)]), vec![MAIN_WINDOW]);
    }

    #[test]
    fn environment_store_ids_are_stable_distinct_and_never_a_fixed_store() {
        let (a, b) = (environment_store_id("env_0123456789ab"), environment_store_id("env_ba9876543210"));
        assert_eq!(a, environment_store_id("env_0123456789ab"), "stable across launches");
        assert_ne!(a, b);
        // SHA-256("abc") starts ba7816bf 8f01cfea 414140de 5dae2223.
        assert_eq!(environment_store_id("abc"), [0xba, 0x78, 0x16, 0xbf, 0x8f, 0x01, 0xcf, 0xea, 0x41, 0x41, 0x40, 0xde, 0x5d, 0xae, 0x22, 0x23]);
        #[cfg(target_os = "macos")]
        for fixed in [SHELL_STORE_ID, PERSONAL_STORE_ID, AGENT_STORE_ID] {
            assert_ne!(a, fixed);
        }
    }

    #[test]
    fn project_store_ids_are_stable_distinct_and_never_a_fixed_store() {
        let (a, b) = (project_store_id("acme"), project_store_id("beta"));
        assert_eq!(a, project_store_id("acme"));
        assert_ne!(a, b);
        assert_eq!(&a[..4], b"mprj");
        #[cfg(target_os = "macos")]
        for fixed in [SHELL_STORE_ID, PERSONAL_STORE_ID, AGENT_STORE_ID] {
            assert_ne!(a, fixed);
        }
        let many: std::collections::HashSet<[u8; 16]> = (0..2000).map(|i| project_store_id(&format!("p{i}"))).collect();
        assert_eq!(many.len(), 2000);
    }

    fn held(nonce: &str, params: Value) -> PendingHandoff {
        PendingHandoff { opener: MAIN_WINDOW.into(), nonce: nonce.into(), params }
    }

    #[test]
    fn pop_handoffs_wait_for_shell_and_are_never_replayed_by_a_reload() {
        let mut handoff = PopHandoff::default();
        let first = json!({"tabId": "first"});
        let second = json!({"tabId": "second"});
        handoff.loading(); // Initial load: its cold params are in the URL.
        assert_eq!(handoff.deliver("n1", &first), Ok(Admit::Held));
        assert_eq!(handoff.deliver("n2", &second), Ok(Admit::Held));
        handoff.loading(); // A repeated load neither drops nor duplicates what waits.
        assert_eq!(handoff.ready(), VecDeque::from([held("n1", first.clone()), held("n2", second.clone())]));
        assert_eq!(handoff.deliver("n3", &first), Ok(Admit::Now)); // Ready: evaluated at once, answered from the shell.
        assert!(handoff.ready().is_empty());
        handoff.loading(); // Shell reload: what it accepted is not queued again.
        assert!(handoff.ready().is_empty());
        handoff.loading();
        assert_eq!(handoff.deliver("n4", &second), Ok(Admit::Held));
        assert_eq!(handoff.ready(), VecDeque::from([held("n4", second)]));
    }

    #[test]
    fn a_late_or_out_of_order_acceptance_moves_the_window_params_forward_only() {
        let mut handoff = PopHandoff::default();
        let first = handoff.next_post();
        let second = handoff.next_post();
        assert!(handoff.accepted(second)); // the newer answer came back first
        assert!(!handoff.accepted(first)); // the older one, late: `Pop::params` stays on the newer params
        assert!(!handoff.accepted(second)); // a repeat changes nothing
        let third = handoff.next_post();
        assert!(handoff.accepted(third)); // a late acceptance of a newer handoff still counts
        assert_eq!((first, second, third), (1, 2, 3));
    }

    #[test]
    fn pop_handoffs_reject_overflow_without_discarding_accepted_requests() {
        let mut handoff = PopHandoff::default();
        for i in 0..PopHandoff::MAX_PENDING {
            assert_eq!(handoff.deliver(&format!("n{i}"), &json!(i)), Ok(Admit::Held));
        }
        assert!(handoff.deliver("over", &json!("overflow")).is_err());
        let pending = handoff.ready();
        assert_eq!(pending.len(), PopHandoff::MAX_PENDING);
        assert_eq!(pending.front(), Some(&held("n0", json!(0))));
        assert_eq!(pending.back(), Some(&held(&format!("n{}", PopHandoff::MAX_PENDING - 1), json!(PopHandoff::MAX_PENDING - 1))));
    }

    #[test]
    fn a_held_pop_handoff_is_withdrawn_when_its_wait_runs_out_but_not_after_the_shell_took_it() {
        let mut handoff = PopHandoff::default();
        assert_eq!(handoff.deliver("late", &json!(1)), Ok(Admit::Held));
        assert_eq!(handoff.deliver("kept", &json!(2)), Ok(Admit::Held));
        assert_eq!(handoff.withdraw("late"), Some(held("late", json!(1))));
        assert_eq!(handoff.withdraw("late"), None);
        assert_eq!(handoff.ready(), VecDeque::from([held("kept", json!(2))]));
        assert_eq!(handoff.withdraw("kept"), None); // handed to the shell: its answer, not the timer, decides
        // Held for the wait, then handed over and answered within the deadline: still before the opener's own timeout.
        assert!(PopHandoff::WAIT + PopHandoff::ANSWER_DEADLINE < std::time::Duration::from_millis(8000));
    }

    #[test]
    fn a_pop_handoff_has_one_outcome_whether_the_answer_or_the_deadline_comes_first() {
        // The deadline fires first (the callback was lost): unconfirmed; the late answer finds nothing to report.
        let slot: AnswerSlot<&str> = Arc::new(Mutex::new(Some("n1")));
        let late = slot.clone();
        assert_eq!(take_answer(&slot), Some("n1"));
        assert_eq!(take_answer(&late), None);
        // The answer comes first: the deadline finds nothing.
        let slot: AnswerSlot<&str> = Arc::new(Mutex::new(Some("n2")));
        let deadline = slot.clone();
        assert_eq!(take_answer(&slot), Some("n2"));
        assert_eq!(take_answer(&deadline), None);
    }

    #[test]
    fn only_a_shell_that_returned_true_accepted_a_pop_handoff() {
        assert!(shell_accepted("true"));
        assert!(shell_accepted(" true\n"));
        for raw in ["false", "", "null", "undefined", "\"true\"", "{}"] {
            assert!(!shell_accepted(raw), "{raw:?} must count as refused");
        }
    }

    #[test]
    fn resolve_pop_open_handles_targeted_instances_missing_fallbacks_and_new_instances() {
        let p2_params = json!({"tabId": "t1"});
        let p2_views = [
            WindowInfo { app_id: "com.mini.browser".into(), view_id: "main".into() },
            WindowInfo { app_id: "dev.mini.notes".into(), view_id: "main".into() },
        ];
        let pops = [("win_2", "com.mini.browser", "main", Some(&p2_params), &p2_views[..])];
        let mk = |app: &str, instance: Option<&str>, new_instance: bool, params: Option<Value>| WindowRequest {
            app_id: app.into(),
            view_id: "main".into(),
            params,
            title: "Win".into(),
            nonce: "n1".into(),
            new_instance,
            instance: instance.map(str::to_string),
        };
        assert_eq!(resolve_pop_open(pops, &mk("com.mini.browser", Some("pop_win_2"), false, Some(json!({"tabId": "t2"})))), PopOpenPlan::ReuseInstance("win_2".into()));
        assert_eq!(resolve_pop_open(pops, &mk("com.mini.browser", Some("win_2"), false, None)), PopOpenPlan::ReuseInstance("win_2".into()));
        assert_eq!(resolve_pop_open(pops, &mk("com.mini.browser", Some("pop_win_9"), false, Some(json!({"tabId": "t2"})))), PopOpenPlan::NotFound);
        assert_eq!(resolve_pop_open(pops, &mk("com.mini.browser", None, false, Some(json!({"tabId": "t1"})))), PopOpenPlan::ReuseMatching("win_2".into()));
        assert_eq!(resolve_pop_open(pops, &mk("com.mini.browser", None, true, Some(json!({"tabId": "t1"})))), PopOpenPlan::CreateNew);
        assert_eq!(resolve_pop_open(pops, &mk("dev.mini.notes", None, false, Some(json!({"note": "n_1"})))), PopOpenPlan::ReuseMatching("win_2".into()));
    }

    #[test]
    fn inspector_title_updates_only_existing_matching_pages() {
        let mut windows = [(Some("a"), "Old".to_string(), Vec::<String>::new()), (Some("b"), "Other".to_string(), Vec::new()), (Some("a"), "Second".to_string(), Vec::new())];
        let update = |windows: &mut [(Option<&str>, String, Vec<String>)], page: &str, title: &str| {
            update_inspector_titles(windows.iter_mut().map(|(id, stored, calls)| (*id, stored, |text: &str| calls.push(text.to_owned()))), page, title)
        };
        assert_eq!(update(&mut windows,"missing","No new window"),0);
        assert!(windows.iter().all(|(_,_,calls)| calls.is_empty()));
        assert_eq!(update(&mut windows,"a","New title"),2);
        assert_eq!(windows[0].1,"New title");
        assert_eq!(windows[2].1,"New title");
        assert_eq!(windows[1].1,"Other");
        assert!(windows[1].2.is_empty());
        assert_eq!(windows.len(),3);
    }

    #[test]
    fn macos_menu_leaves_backquote_and_tilde_window_cycling_to_the_os() {
        // Binding "`" or "~" in NSMenu races macOS's own `_cycleWindows:` (Symbolic HotKey 27) and bounces focus back and forth.
        let src = include_str!("macos.rs");
        for banned in ["miniCycleWindows", "\", \"`\",", "\", \"~\",", "CycleWindows"] {
            assert!(!src.contains(banned), "macos.rs must not intercept ⌘` / ⌘~: found {banned:?}");
        }
    }

    #[test]
    fn hiding_the_main_window_hands_the_keyboard_to_the_last_pop_out() {
        let order = |ids: &[&str]| ids.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let open = |id: &str| id.starts_with("win_");
        // the main window had the keyboard: the pop-out before it is next, and is the primary window from now on
        let mut o = order(&["win_2", "win_3", MAIN_WINDOW]);
        assert_eq!(front_after_main_hides(&mut o, open).as_deref(), Some("win_3"));
        assert_eq!(o, order(&["win_2", "win_3"]));
        // the main window was behind: the front pop-out stays in front
        let mut o = order(&[MAIN_WINDOW, "win_3", "win_2"]);
        assert_eq!(front_after_main_hides(&mut o, open).as_deref(), Some("win_2"));
        assert_eq!(o, order(&["win_3", "win_2"]));
        // ids of windows that closed are skipped
        let mut o = order(&["win_2", "gone", MAIN_WINDOW]);
        assert_eq!(front_after_main_hides(&mut o, |id| id == "win_2").as_deref(), Some("win_2"));
        assert_eq!(o, order(&["gone", "win_2"]));
        // no pop-out (background Mini): nothing to focus; hiding twice changes nothing
        let mut o = order(&[MAIN_WINDOW]);
        assert_eq!(front_after_main_hides(&mut o, open), None);
        assert!(o.is_empty());
        assert_eq!(front_after_main_hides(&mut o, open), None);
    }

    #[test]
    fn downloads_stay_in_the_downloads_folder() {
        let dl = Path::new("/home/me/Downloads");
        assert_eq!(confine_download(dl, Path::new("/home/me/Downloads/a.pdf")), PathBuf::from("/home/me/Downloads/a.pdf"));
        assert_eq!(confine_download(dl, Path::new("/etc/cron.d/evil")), PathBuf::from("/home/me/Downloads/evil"));
        assert_eq!(confine_download(dl, Path::new("/home/me/Downloads/sub/x.zip")), PathBuf::from("/home/me/Downloads/x.zip"));
        assert_eq!(confine_download(dl, Path::new("/")), PathBuf::from("/home/me/Downloads/download"));
        assert_eq!(confine_download(dl, Path::new("..")), PathBuf::from("/home/me/Downloads/download"));
    }

    #[test]
    fn navigation_allows_broker_paths_only_on_the_validated_origin() {
        for path in ["devtools/inspector.html", "devtools/front_end/app.js", "json/list", "json/version", ""] {
            assert!(inspector_navigation_allowed(&format!("http://127.0.0.1:43211/{path}"), 43211));
        }
        for url in ["http://127.0.0.1:43212/json/list", "http://127.0.0.1:43211.evil.test/", "http://127.0.0.1:43211@evil.test/", "https://127.0.0.1:43211/", "http://localhost:43211/", "file:///tmp/devtools.html"] {
            assert!(!inspector_navigation_allowed(url, 43211), "{url}");
        }
    }
}
