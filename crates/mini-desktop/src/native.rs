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

mod appearance;
mod auxiliary;
pub use auxiliary::MenubarAsk;
mod browser;
#[cfg(target_os = "linux")]
mod downloads_gtk;
mod inspector;
mod live_card;
mod overlays;
mod page_maker;
mod pages;
#[cfg(target_os = "linux")]
mod popups;
mod piece;
mod shell;
mod stores;

use shell::{build_shell, native_frame, snapshot, window_chrome};
use browser::{builder_for, store_supported, apply_policy, attach_automation, capture_view, eval_agent, inspect_view, native_input, print_view, set_blocked, set_view_devtools, AutoPage};
use crate::platform::{Backend, Current, on_screen};
use crate::app::UserEvent;
use crate::automation::{self, CookiePolicy};
use crate::autoshared::Shared;
use crate::cap::{NativeCmd, OwnerTicket};
use crate::edge::{Debounce, Edge};
use crate::events::{Emitter, EventSink};
use crate::ipc::{GrowEdge, StageOp, WindowRequest};
use crate::magnet;
use crate::memory_pressure::PressureLevel;
use crate::registry::{WindowInfo, MAIN_WINDOW};
use crate::binding::{notice_request, rebind_steps, restore_may_switch, settle, Binding, NoticeClick, RebindStep, Environments, Generation, OpenFor, Remembered, Settle, SwitchReply, Ticket};
use mini_host::engines::clean_download_name;
use mini_host::environments::BindError;
use mini_host::os::Os;
use crate::window_state::{full_stage_width, grown_width, place_pop, plan_restore, pop_key, strip_width, EnvironmentId, MonitorRect, OpenPop, OpenPops, PopStates, POP_WORKSPACE, WindowState, MAX_POP_WINDOWS, MIN_HEIGHT, MIN_WIDTH, POP_MIN_HEIGHT, POP_MIN_WIDTH, STRIP_MIN_WIDTH};
use crate::geometry::{self, Viewport};
use crate::occlusion::{Effect, Mode, Occlusion, Shot};
use crate::ops::{allow_child_navigation, scheme_of, Bounds, Store};
use mini_host::engines::stay_out::StayOut;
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
    /// Files are held over the menu bar window, or were let go on it: what its page is told ([`crate::menubar_files::drops`]).
    #[cfg(target_os = "linux")]
    MenubarDrop(Value),
    /// The shell page of window `win` started loading (a reload): whatever it held is gone.
    ShellLoading { win: String },
    /// The web content process behind window `win`'s shell page ended (macOS took its memory back, or it crashed): the
    /// web view is an empty pane until its page is loaded again.
    ShellGone { win: String },
    /// The person pressed a pointer in a native page. Its owning shell receives no DOM event.
    PagePress { page: String, owner_gen: u64 },
    /// The person pressed a shell shortcut, a Ctrl+Tab step or a run key in a native page: run `script` (one of the
    /// guarded calls in `scripts.rs`, built from a fixed name) in the shell of `window`.
    PageShell { window: String, script: String },
    /// A Browser page made before the person last moved a run key has loaded another document, whose script starts with the keys
    /// the page was made with: tell it the ones they have now.
    PageKeysStale { page: String },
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
    /// Some of the pictures that window `win` asked for ([`Native::send_system_app_icons`]).
    SystemAppIcons { win: String, icons: Vec<(String, crate::sysapp_icons::Icon)> },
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
    /// The event the page's own script listens for to learn which run keys the person moved (Browser pages of theirs only).
    keys_event: Option<String>,
    /// Last bounds the app asked for, in shell CSS pixels (where a snapshot is painted).
    bounds: Bounds,
    /// Last snapped window-coordinate bounds applied to the native view, to skip redundant OS layout calls.
    last_target: Option<Bounds>,
    /// Window logical height when `last_target` was applied (macOS AppKit bottom-left Y depends on window height).
    last_window_height: f64,
    /// Last corners (in scaled points) applied to the native container (macOS).
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    last_corners: Option<geometry::PageCorners>,
    /// Last native visibility applied to the OS webview, to skip redundant IPC on repeated show/hide calls.
    last_native_visible: std::cell::Cell<Option<bool>>,
    /// What the page does between its load events.
    watch: crate::page_watch::PageWatch,
}

impl Child {
    fn set_visible(&self, visible: bool) -> MiniResult<()> {
        if self.last_native_visible.get() == Some(visible) {
            return Ok(());
        }
        #[cfg(target_os = "linux")]
        if !visible {
            use gtk::prelude::Cast;
            crate::lift_gtk::leave_keyboard(self.view.webview().upcast_ref());
        }
        self.view.set_visible(visible).map_err(to_mini)?;
        #[cfg(target_os = "macos")]
        {
            self.container.set_visible(visible);
            if visible {
                self.container.sync_layout(&self.view.webview());
            }
        }
        self.last_native_visible.set(Some(visible));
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
    #[cfg(target_os = "macos")]
    _lights: Option<objc2::rc::Retained<crate::macos::TrafficLights>>,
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
    /// Last logical window size applied in [`Native::resize_window`], to skip duplicate resize bursts (Stage Manager / Wayland / snap).
    last_logical_size: Option<(f64, f64)>,
}

impl WinCtx {
    /// The smallest full-stage size of this kind of window.
    fn full_min(&self) -> (f64, f64) {
        match self.kind {
            WinKind::Main => (MIN_WIDTH, MIN_HEIGHT),
            WinKind::Pop(ref p) if piece::is_piece(&p.app_id, &p.view_id) => piece::MIN,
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

/// The live card's own window (Labs, `labs.sitecards`): one part of a web page, above other windows, wherever the person puts it.
pub const LIVE_CARD_WINDOW: &str = "livecard";

/// How an auxiliary window is dressed.
#[derive(Debug, Clone, Copy)]
enum AuxStyle {
    /// The palette and the menu bar window: a floating glass panel with this corner radius that takes the keyboard without activating
    /// Mini (macOS; elsewhere a plain floating window).
    QuickEntry(f64),
    /// A live card: the page fills the window and draws its rounded corners; above other windows, on every Space, and it takes the
    /// keyboard only from a press in it.
    LiveCard(f64),
    /// The notch island: above the menu bar, no glass, no shadow; the page draws the shape.
    Island,
}
const PALETTE_W: f64 = 680.0;
const PALETTE_H: f64 = 470.0;
const MENUBAR_W: f64 = 360.0;
/// The height a popover opens at until its page has said how tall its content is (`menubar.size`), and the bounds it is fitted within.
const MENUBAR_H: f64 = 380.0;
const MENUBAR_MIN_H: f64 = 200.0;
const MENUBAR_MAX_H: f64 = 600.0;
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
/// (`pressure` Warning or worse). One with something in it that exists nowhere else (`holds`) goes only when memory is critical.
fn aux_release_due(shown: bool, idle: AuxIdle, holds: bool, now: Instant, pressure: PressureLevel) -> bool {
    let due = if holds { pressure >= PressureLevel::Critical } else { pressure >= PressureLevel::Warning || idle.due(now) };
    !shown && idle.deadline().is_some() && due
}

struct AuxWin {
    view: WebView,
    #[allow(dead_code)]
    layer: Layer,
    window: Rc<Window>,
    shown: bool,
    /// Palette and menu bar popover only: when this hidden window is let go.
    idle: AuxIdle,
    /// Its page says a picture or copied text waits in it, unsent.
    holds: bool,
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
    /// The height last fitted to the popover's content, and where it hangs: the tray icon and the screen's work area.
    menubar_h: f64,
    menubar_state: auxiliary::Menubar,
    /// Whether that window unfolds from its icon (lab `labs.unfold`).
    unfold: crate::unfold_dock::Pref,
    /// The popover is off the screen while the system takes a picture for it or shows the file dialog: one at a time, and its page (the
    /// words in the box) is kept meanwhile.
    aside: bool,
    /// Pictures of the screen are turned on in Labs (`labs.winpicture`); only Windows asks (crate::screen_picture::offered).
    picture_lab: bool,
    /// The notch island window (`island`): exists only while the setting is on.
    island: Option<AuxWin>,
    /// The live card's own window (`livecard`): exists only while it is on screen.
    live_card: Option<AuxWin>,
    live_card_state: live_card::Place,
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
    /// Stores whose shared context already has its download hook (`downloads_gtk.rs`).
    #[cfg(target_os = "linux")]
    download_hook_stores: HashSet<Store>,
    #[cfg(target_os = "linux")]
    gtk_downloads: downloads_gtk::Downloads,
    registry: Registry,
    /// Windows that pages opened and no tab has taken yet.
    #[cfg(target_os = "linux")]
    newborns: popups::Newborns,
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
    /// The ground the main window's shell painted last (at the last start, then each theme or pack change): a shell
    /// built later (a pop-out, or one rebuilt for another environment) starts from it, not the engine's default.
    ground: Option<crate::window_state::Ground>,
    make_ipc: MakeIpc,
    /// The page each window shows now: every shell message is judged by the page that sent it (see [`crate::ipc::admit`]).
    bridges: crate::ipc::Bridges,
    /// The running host's shell (`environments.local`, also what the auxiliary windows load) and the remote
    /// environments a window can be switched to.
    environments: Environments,
    /// The main window's title on local.
    local_title: String,
    /// What the main window shows now, as its shell last said (Linux: the first half of its title).
    main_page: String,
    effects: crate::platform::WindowEffects,
}

pub struct MainView<'a> {
    pub window: Rc<Window>,
    pub profile: &'a Path,
    pub dev_tools: bool,
    pub desktop_services: bool,
    pub make_ipc: MakeIpc,
    pub notify: Notify,
    pub effects: crate::platform::WindowEffects,
    /// What the shell painted behind everything at the last start (window_state::Ground), for the first frame.
    pub ground: Option<crate::window_state::Ground>,
    /// The running host's shell and the remote environments.
    pub environments: Environments,
    /// The environment the main window was on at the last quit (`None`: local).
    pub environment: Option<EnvironmentId>,
    /// A script for the main window's first page when this start opens with Unfold's flight from the Dock
    /// (unfold_dock.rs): the page then leaves its own opening out.
    pub opening: Option<String>,
}

/// What building one shell webview needs besides the window.
struct ShellSpec {
    /// The main shell's latest ground ([`Native`]'s `ground`): the web view and the window's appearance start from it.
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

/// The main window's native title: what is open in it, then the window's own name.
fn main_window_title(page: &str, name: &str) -> String {
    if page.is_empty() || page == name { name.to_string() } else { format!("{page} - {name}") }
}

/// Whether the window is in full screen. On Linux the window manager's word counts, not the last request: it can end full
/// screen by itself.
fn is_full_screen(window: &Window) -> bool {
    if cfg!(target_os = "linux") { Current::full_screen(window) } else { window.fullscreen().is_some() }
}

/// The geometry of a window while it is normal; when it is maximized, full screen or minimized, the last
/// normal geometry (with the maximized flag). The environment is carried over from `last`: geometry never changes it.
pub fn capture_state(window: &Window, last: WindowState) -> WindowState {
    let maximized = window.is_maximized();
    // In full screen the frame from before it stays, and so does whether that frame was maximized.
    let full = is_full_screen(window) || Current::full_screen(window);
    if full {
        return WindowState { fullscreen: true, ..last };
    }
    if maximized || window.is_minimized() {
        return WindowState { maximized, fullscreen: false, ..last };
    }
    let sf = window.scale_factor();
    let size = Current::content_size(window);
    let pos = if Current::places_windows() {
        window.outer_position().ok().map(|p| p.to_logical::<f64>(sf))
    } else {
        // Wayland names no place (it reads 0, 0): keep the one a start under X11 left.
        last.x.zip(last.y).map(|(x, y)| LogicalPosition::new(x, y))
    };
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

/// `$HOME/Downloads`, created on demand. Linux: the desktop's own folder (`xdg-user-dirs`), whatever its name is.
#[cfg(not(windows))]
pub fn downloads_dir() -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    if let Some(dir) = mini_host::linux_desktop::downloads_dir() {
        let _ = std::fs::create_dir_all(&dir);
        return Some(dir);
    }
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    let dir = home.join("Downloads");
    let _ = std::fs::create_dir_all(&dir);
    Some(dir)
}

/// Where a download is saved: inside the downloads folder, under a name no entry there has yet, so a second
/// "report.pdf" becomes "report (1).pdf" instead of failing (WebKit never replaces a file). The name the engine
/// suggests was made unique against its own guess of the folder, which need not be this one, so it is checked again.
pub fn download_path(downloads: &Path, wanted: &Path) -> PathBuf {
    let path = confine_download(downloads, wanted);
    // `symlink_metadata`, not `exists`: a dangling link is taken too, so nothing is written through it.
    let taken = |p: &Path| p.symlink_metadata().is_ok();
    if !taken(&path) {
        return path;
    }
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (1u32..).map(|n| downloads.join(format!("{stem} ({n}){ext}"))).find(|p| !taken(p)).unwrap_or(path)
}

/// Keep a download inside the downloads folder, whatever name the page suggested, and without hidden characters in that name.
fn confine_download(downloads: &Path, wanted: &Path) -> PathBuf {
    let name = wanted.file_name().and_then(|n| n.to_str());
    if wanted.parent() == Some(downloads) && wanted.file_name().is_some() {
        return match name {
            Some(n) if clean_download_name(n) != n => downloads.join(named_or_default(clean_download_name(n))),
            _ => wanted.to_path_buf(),
        };
    }
    downloads.join(named_or_default(name.map(clean_download_name).unwrap_or_default()))
}

/// Whether the name the engine suggested has hidden characters that [`confine_download`] takes out.
fn hides_characters(wanted: &Path) -> bool {
    wanted.file_name().and_then(|n| n.to_str()).is_some_and(|n| clean_download_name(n) != n)
}

/// The name itself, or "download" when nothing usable is left of it.
fn named_or_default(name: String) -> String {
    if name.is_empty() || name == "." || name == ".." {
        "download".to_string()
    } else {
        name
    }
}

impl Native {
    pub fn new(view: MainView<'_>, registry: Registry, sink: Arc<dyn EventSink>) -> anyhow::Result<Native> {
        let MainView { window, profile, dev_tools, desktop_services, make_ipc, notify, effects, ground, environments, environment, opening } = view;
        let vibrant = effects.vibrant();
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
        let mut setup = ShellSetup::for_binding(
            &binding,
            &scripts::WindowInit { window_id: MAIN_WINDOW, pop: false, runtime_id: &main_runtime_id },
            dev_tools,
            &ipc_nonce,
            vibrant,
        );
        setup.scripts.extend(opening.map(|source| InitScript { source, main_frame_only: true }));
        let spec = ShellSpec {
            ground,
            window_id: MAIN_WINDOW.to_string(),
            env: binding.env,
            url: binding.url.clone(),
            setup,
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
            WinCtx {
                #[cfg(target_os = "macos")]
                _lights: crate::macos::watch_traffic_lights(&window, false),
                glass: Default::default(), main, layer, window, kind: WinKind::Main, occlusion: Occlusion::with_mode(window_occlusion_mode()), viewport: Viewport::default(), full_width: None, binding, remembered: Remembered::new(environment), generation: Generation::default(), refused: HashSet::new(), full_screen: false, last_logical_size: None },
        );

        #[cfg(all(target_os = "macos", feature = "desktop-rehearsal"))]
        if !desktop_services {
            crate::macos::check_traffic_lights(&windows[MAIN_WINDOW].window)?;
        }

        let shared = Shared::new(profile, registry.clone(), sink.clone());
        Ok(Native {
            children: HashMap::new(),
            inspectors: BTreeMap::new(),
            palette: None,
            menubar: None,
            menubar_h: MENUBAR_H,
            menubar_state: auxiliary::Menubar::default(),
            unfold: crate::unfold_dock::Pref::load(profile),
            aside: false,
            picture_lab: false,
            island: None,
            island_on: false,
            island_expanded: false,
            live_card: None,
            live_card_state: live_card::Place::default(),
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
            #[cfg(target_os = "linux")]
            download_hook_stores: HashSet::new(),
            #[cfg(target_os = "linux")]
            gtk_downloads: Default::default(),
            registry,
            #[cfg(target_os = "linux")]
            newborns: Default::default(),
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
            ground,
            make_ipc,
            bridges,
            environments,
            local_title,
            main_page: String::new(),
            effects,
        })
    }

    // ------------------------------------------------------------ windows

    fn win(&self, id: &str) -> Option<&WinCtx> {
        self.windows.get(id)
    }

    /// Clone the tao `Rc<Window>` for `id` (`main` or a pop-out).
    pub fn window_rc(&self, id: &str) -> Option<Rc<Window>> {
        self.windows.get(id).map(|w| w.window.clone())
    }

    /// Convert shell CSS `bounds` to window logical coords (zoom + `top_inset` + pixel snap), matching native pages.
    pub fn to_window_bounds(&self, win: &str, bounds: Bounds) -> (f64, f64, f64, f64) {
        let b = self.windows.get(win).map_or(bounds, |w| {
            let scale = w.window.scale_factor();
            geometry::snap(w.viewport.to_window(bounds), scale)
        });
        (b.x, b.y, b.w, b.h)
    }

    /// Our id of a tao window (`main`, `win_2`, …).
    pub fn window_id_of(&self, id: WindowId) -> Option<&str> {
        self.by_tao.get(&id).map(String::as_str)
    }

    pub fn is_pop(&self, id: &str) -> bool {
        matches!(self.win(id).map(|w| &w.kind), Some(WinKind::Pop(_)))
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

    /// Every window with whether it is on screen, for telling the page engines which windows are off stage.
    pub fn window_stage(&self) -> Vec<(String, bool)> {
        self.windows.iter().map(|(id, w)| (id.clone(), on_screen(&w.window))).collect()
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
        if window.is_maximized() || is_full_screen(window) {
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
        if is_full_screen(window) {
            return;
        }
        if window.is_maximized() {
            window.set_maximized(false);
        }
        let sf = window.scale_factor();
        let size = Current::content_size(window);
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
                // The full stage's minimum comes back only once the window is wide again (below). GTK grows a narrower window
                // to a new minimum by itself, and that size arrived after the one asked for: the window came back 960 wide.
                full_stage_width(w.full_width.take(), size.width, full_min.0, monitor_of(window).map(|m| m.2))
            }
        };
        if (width - size.width).abs() >= 0.5 {
            window.set_inner_size(LogicalSize::new(width, size.height));
            // Keep the left edge (and the top) where they were, whatever the platform anchors a resize on.
            if let Some(p) = pos {
                window.set_outer_position(LogicalPosition::new(p.x, p.y));
            }
        }
        if matches!(op, StageOp::Full) {
            window.set_min_inner_size(Some(LogicalSize::new(full_min.0, full_min.1)));
        }
        tracing::debug!(window = %id, ?op, width, "stage resize");
    }

    /// Make a window wider at one edge by `by` logical pixels, no further than its screen. Nothing happens while it is
    /// maximized, full screen or shrunk to the strip. (tao reports whole monitors, not the area free of bars and docks.)
    pub fn grow(&mut self, id: &str, edge: GrowEdge, by: f64) {
        let Some(w) = self.windows.get(id) else { return };
        let window = &w.window;
        if window.is_maximized() || is_full_screen(window) || window.is_minimized() || w.full_width.is_some() {
            return;
        }
        let GrowEdge::Right = edge;
        let sf = window.scale_factor();
        let size = Current::content_size(window);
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
            .filter(|(id, w)| (id.as_str() != MAIN_WINDOW || self.main_visible()) && !w.window.is_minimized() && !is_full_screen(&w.window))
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

    /// The pop-out windows open now, by id.
    pub fn pop_ids(&self) -> Vec<String> {
        self.windows.iter().filter(|(_, w)| matches!(w.kind, WinKind::Pop(_))).map(|(id, _)| id.clone()).collect()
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

        let small = piece::is_piece(&req.app_id, &req.view_id);
        let geometry = if small { piece::place(placed, geometry, req.params.as_ref()) } else { geometry };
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
        wb = if small {
            let wb = crate::titlebar::piece_builder(&req.title, geometry.width, geometry.height).with_min_inner_size(LogicalSize::new(piece::MIN.0, piece::MIN.1));
            match (geometry.x, geometry.y) { (Some(x), Some(y)) => wb.with_position(LogicalPosition::new(x, y)), _ => wb }
        } else {
            crate::titlebar::TitleBar::current().apply(wb)
        };
        let window = Rc::new(self.effects.build_pop(wb, target).map_err(|e| format!("Mini could not open a new window: {e}"))?);
        Current::dress(&window);

        let id = format!("win_{}", self.next_window);
        self.next_window += 1;
        let ipc_nonce = crate::ipc::new_nonce();
        let runtime_id = crate::ipc::new_runtime_id();
        let sender = self.bridges.issue(&id, binding.env);
        let spec = ShellSpec {
            ground: self.ground,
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
        #[cfg(target_os = "macos")]
        if small {
            crate::macos::keep_in_view(&window);
        }
        self.bridges.install(&sender);
        set_view_devtools(&main, self.developer_mode);
        Current::focus_os_window(&window);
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
        self.windows.insert(
            id.clone(),
            WinCtx {
                #[cfg(target_os = "macos")]
                _lights: crate::macos::watch_traffic_lights(&window, true),
                glass: Default::default(), main, layer, window, kind: WinKind::Pop(Box::new(pop)), occlusion: Occlusion::with_mode(window_occlusion_mode()), viewport: Viewport::default(), full_width: None, binding, remembered, generation: Generation::default(), refused: HashSet::new(), full_screen: false, last_logical_size: None },
        );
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
            let _ = self.close_with_view(&page);
        }
        // Pages the registry does not know (a create that gave up) still go with their window.
        let stray: Vec<String> = self.children.iter().filter(|(_, c)| c.window == id).map(|(page, _)| page.clone()).collect();
        for page in stray {
            let _ = self.close_with_view(&page);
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

    /// A pop-out's native title follows its view's title. On Linux the main window's does too ("Notes - Mini"): the title
    /// bar, the taskbar and the window switcher there show nothing else. (macOS hides it, Windows draws no title bar.)
    pub fn set_window_title(&mut self, id: &str, title: &str) {
        if id == MAIN_WINDOW {
            if Os::current().is_linux() {
                self.main_page = title.trim().to_string();
                self.show_main_title();
            }
            return;
        }
        if let Some(WinCtx { window, kind: WinKind::Pop(p), .. }) = self.windows.get_mut(id) {
            if !title.trim().is_empty() && p.title != title {
                p.title = title.to_string();
                Current::set_pop_title(window, title);
            }
        }
    }

    fn show_main_title(&self) {
        if let Some(w) = self.win(MAIN_WINDOW) {
            w.window.set_title(&main_window_title(&self.main_page, &w.binding.main_title(&self.local_title)));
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
                let size = Current::content_size(&w.window);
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

    pub fn resize_main(&mut self) {
        self.resize_window(MAIN_WINDOW);
    }

    fn replace_all(&mut self, win: &str) {
        let all: Vec<(String, Bounds)> = self.children.iter().filter(|(_, c)| c.window == win).map(|(id, c)| (id.clone(), c.bounds)).collect();
        for (id, b) in all {
            let _ = self.place(&id, b);
        }
    }

    /// Re-place every page in `win` on a window resize/maximize, predicting exact new CSS bounds
    /// immediately on Frame 0 so native pages resize in 1:1 lockstep with `NSWindow` instead of
    /// lagging 1–2 frames behind the shell's JS `window.onresize` round-trip.
    fn replace_all_resized(&mut self, win: &str, prev: Option<(f64, f64)>, next: (f64, f64)) {
        let Some((pw, ph)) = prev else {
            self.replace_all(win);
            return;
        };
        let dw = next.0 - pw;
        let dh = next.1 - ph;
        if dw.abs() < 0.01 && dh.abs() < 0.01 {
            self.replace_all(win);
            return;
        }
        let zoom = self.windows.get(win).map_or(1.0, |w| w.viewport.zoom);
        let zoom = if zoom.is_finite() && zoom > 0.0 { zoom } else { 1.0 };
        let dw_css = dw / zoom;
        let dh_css = dh / zoom;

        let mut min_x = f64::INFINITY;
        let mut max_r = f64::NEG_INFINITY;
        let mut pages: Vec<(String, Bounds)> = Vec::new();
        for (id, c) in &self.children {
            if c.window != win { continue; }
            if c.bounds.w >= 2.0 && c.bounds.h >= 2.0 {
                if c.bounds.x < min_x { min_x = c.bounds.x; }
                let r = c.bounds.x + c.bounds.w;
                if r > max_r { max_r = r; }
            }
            pages.push((id.clone(), c.bounds));
        }
        let stage_w = if min_x.is_finite() && max_r > min_x { max_r - min_x } else { 0.0 };
        for (id, b) in pages {
            let pred = if b.w >= 2.0 && b.h >= 2.0 {
                geometry::predict_resize_bounds(b, min_x, stage_w, dw_css, dh_css)
            } else {
                b
            };
            let _ = self.place(&id, pred);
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
        let report = json!({
            "frames": out,
            "occluded": m.occlusion.hiding(),
            "occlusion": { "active": m.occlusion.active(), "seq": m.occlusion.generation() },
            "viewport": { "zoom": m.viewport.zoom, "topInset": m.viewport.top_inset },
            "windows": self.windows_json(),
        });
        #[cfg(all(feature = "desktop-rehearsal", target_os = "macos"))]
        let report = {
            let mut report = report;
            report["overlayAbovePage"] = json!(crate::lift::rehearsal_overlay(&m.main.webview()));
            report
        };
        report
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
            ground: self.ground,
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
            // What the old shell showed is gone; the new one says what it shows.
            self.main_page.clear();
            window.set_title(&binding.main_title(&self.local_title));
        }
        let Some(w) = self.windows.get_mut(win) else { return };
        drop_layer(window, &std::mem::replace(&mut w.layer, layer));
        w.glass = Default::default();
        w.occlusion = Occlusion::new();
        w.viewport = Viewport::default();
        w.last_logical_size = None;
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
            self.menubar_blurred();
            return;
        }
        if self.is_inspector(win) || !self.windows.contains_key(win) {
            return;
        }
        if self.edge.allow(win, Edge::WindowBlur, Instant::now()) {
            self.run_in_shell_of(win, &scripts::window_blur_script());
        }
    }

    /// Window `win` came to the front: its shell hears it, also when the keyboard is inside an app. Only a script; it never
    /// moves focus. Not limited like `window_blurred`: the last of a burst is the one that counts.
    pub fn window_fronted(&mut self, win: &str) {
        if win == PALETTE_WINDOW || win == MENUBAR_WINDOW || self.is_inspector(win) || !self.windows.contains_key(win) {
            return;
        }
        self.run_in_shell_of(win, &scripts::window_focus_script());
    }

    /// Run a script in one window's shell.
    pub fn run_in_shell_of(&self, win: &str, script: &str) {
        if let Some(w) = self.win(win) {
            let _ = w.main.evaluate_script(script);
        }
    }

    /// The system's folder dialog over window `win`. False when Mini shows no such window; `done` is then not called.
    pub fn pick_folder(&self, win: &str, done: crate::picker::Done) -> bool {
        let Some(w) = self.windows.get(win) else { return false };
        crate::picker::pick_folder(&w.window, done);
        true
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
        if is_full_screen(&w.window) {
            return None;
        }
        if w.window.is_maximized() {
            w.window.set_maximized(false);
        }
        w.full_width = None;
        let full_min = w.full_min();
        w.window.set_min_inner_size(Some(LogicalSize::new(full_min.0, full_min.1)));
        let sf = w.window.scale_factor();
        let size = Current::content_size(&w.window);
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

    /// The app is quitting: ask the shell in every window to tell its running views they are being discarded, so they
    /// save (`window.__MINI_SHELL__.quitPrep`, ui/shell/src/state/frames.ts `quitPrep`). Fire and forget: the answer
    /// would come back on this (main) thread, which the quit keeps busy, so the caller waits a bounded time instead.
    /// The script is handed to each web view at once, and the views save over HTTP to the host, which runs off this
    /// thread. Returns how many windows were asked.
    pub fn quit_prep(&self) -> usize {
        const SCRIPT: &str = "window.__MINI_SHELL__&&typeof window.__MINI_SHELL__.quitPrep==='function'&&window.__MINI_SHELL__.quitPrep()";
        let mut asked = 0;
        for w in self.windows.values() {
            match w.main.evaluate_script(SCRIPT) {
                Ok(()) => asked += 1,
                Err(e) => tracing::debug!("quit: shell quit-prep script failed: {e}"),
            }
        }
        asked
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
        if let Some(c) = &self.live_card {
            c.window.set_visible(false);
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
        self.close_live_card();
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
        let on_screen: Vec<String> = self.children.iter().filter(|(_, c)| self.window_on_screen(&c.window)).map(|(id, _)| id.clone()).collect();
        if !on_screen.is_empty() && self.url_poll.wanted(now) {
            let told = on_screen.iter().filter(|id| self.look_at_page(id)).count();
            self.url_poll.looked(now, told > 0);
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

/// Answer a command that finished later (from a platform callback).
fn reply_with(slot: &ReplySlot, r: MiniResult<Value>) {
    if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let _ = tx.send(r);
    }
}

// ------------------------------------------------------------------------------------------ automation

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

fn to_mini(e: wry::Error) -> MiniError {
    MiniError::internal(format!("The page could not do that: {e}"))
}

#[derive(Debug, PartialEq, Eq)]
enum PopOpenPlan {
    ReuseInstance(String),
    ReuseMatching(String),
    CreateNew,
    NotFound,
}

/// One open pop window as `resolve_pop_open` sees it: `(window id, app id, view id, params, views)`.
type PopEntry<'a> = (&'a str, &'a str, &'a str, Option<&'a Value>, &'a [WindowInfo]);

fn resolve_pop_open<'a>(pops: impl IntoIterator<Item = PopEntry<'a>>, req: &WindowRequest) -> PopOpenPlan {
    let list: Vec<PopEntry<'_>> = pops.into_iter().collect();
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

fn focus_ctx(w: &WinCtx) {
    w.window.set_minimized(false);
    Current::focus_os_window(&w.window);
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
    fn the_menu_bar_window_opens_closes_and_never_reopens_on_the_press_that_closed_it() {
        use super::auxiliary::{menubar_press as press, MenubarPress as P};
        let ms = |n| Some(std::time::Duration::from_millis(n));
        assert_eq!(press(false, false, false, None), P::Open);
        assert_eq!(press(true, false, true, None), P::Close, "the same press closes it");
        // The press on the icon (Windows), or the held key (X11), takes the keyboard: that closes the window before the press is reported.
        assert_eq!(press(false, false, false, ms(120)), P::Nothing);
        assert_eq!(press(false, false, false, ms(900)), P::Open, "a later press is a new one");
        // Kept open, it comes to the front first and closes only when it already had the keyboard.
        assert_eq!(press(true, true, false, ms(9000)), P::Focus);
        assert_eq!(press(true, true, true, None), P::Close);
        assert_eq!(press(true, true, false, ms(120)), P::Close, "this press took the keyboard from it");
        assert_eq!(press(false, true, false, ms(120)), P::Open);
    }

    #[test]
    fn a_drag_tears_the_menu_bar_window_off_and_a_slipped_click_does_not() {
        use super::auxiliary::{torn, Drag};
        let now = std::time::Instant::now();
        assert!(!Drag::No.moves(now), "Mini moving it is no drag");
        assert!(Drag::Held.moves(now));
        assert!(Drag::Let(now).moves(now + std::time::Duration::from_millis(100)), "X11 reports the move after the button is up");
        assert!(!Drag::Let(now).moves(now + std::time::Duration::from_secs(2)));
        assert!(!torn(None, (500.0, 300.0)), "it was never put anywhere");
        assert!(!torn(Some((1072.0, 30.0)), (1074.0, 35.0)));
        assert!(torn(Some((1072.0, 30.0)), (1072.0, 39.0)));
        assert!(torn(Some((1072.0, 30.0)), (900.0, 30.0)));
        use crate::capabilities::Display;
        assert!(super::auxiliary::drag_tells_no_place(Display::Wayland), "a window never learns where it is there, so the drag itself has to count");
        for d in [Display::X11, Display::AppKit, Display::Win32] {
            assert!(!super::auxiliary::drag_tells_no_place(d), "{d:?} reports the move");
        }
    }

    #[test]
    fn the_menu_bar_window_leaves_the_way_it_came_and_never_by_force() {
        use super::auxiliary::{leave, Fade, Leave};
        use crate::unfold_dock::{Motion, Pref};
        let now = Instant::now();
        let lab = Pref { on: true, ..Pref::default() };
        let (hangs, elsewhere) = (true, false);
        assert!(matches!(leave(lab, false, false, hangs, now), Some(Leave::Fold(by)) if by > now && by <= now + Duration::from_millis(500)), "back into its icon, soon, whatever its page does");
        // Without the lab, or kept somewhere else, it fades where the system can do that.
        let fades = |l: Option<Leave>| if cfg!(windows) { l.is_none() } else { matches!(l, Some(Leave::Fade(_))) };
        assert!(fades(leave(lab, false, false, elsewhere, now)) && fades(leave(Pref::default(), false, false, hangs, now)));
        // Less motion, Mini's own setting or the system's, and anything that needs it off the screen: at once, as before.
        for (pref, calm, at_once) in [
            (lab, true, false),
            (Pref { motion: Motion::Reduced, ..lab }, false, false),
            (Pref { motion: Motion::Off, ..lab }, false, false),
            (Pref { motion: Motion::Reduced, ..Pref::default() }, false, false),
            (lab, false, true),
            (Pref { motion: Motion::Full, ..lab }, true, true),
        ] {
            assert_eq!((leave(pref, calm, at_once, hangs, now), leave(pref, calm, at_once, elsewhere, now)), (None, None), "{pref:?} {calm} {at_once}");
        }
        assert!(matches!(leave(Pref { motion: Motion::Full, ..lab }, true, false, hangs, now), Some(Leave::Fold(_))), "the person asked Mini for full motion");
        // A fade only gets fainter, and ends.
        let f = Fade::new(now);
        let steps: Vec<_> = (0..20).map(|i| f.at(now + Duration::from_millis(10 * i))).collect();
        assert_eq!(steps[0], Some(1.0));
        assert!(steps.windows(2).all(|w| w[1].unwrap_or(0.0) <= w[0].unwrap_or(0.0)));
        assert_eq!(f.at(now + Fade::LASTS), None);
        // A fade-in holds for one frame when waking a reused window, then rises monotonically to 1.0.
        let fi = super::auxiliary::FadeIn::new(now, 0.01, true);
        assert_eq!(fi.at(now), (0.01, false));
        let in_steps: Vec<_> = (0..20).map(|i| fi.at(now + Duration::from_millis(10 * i)).0).collect();
        assert!(in_steps.windows(2).all(|w| w[1] >= w[0]));
        assert_eq!(fi.at(now + Duration::from_millis(16) + super::auxiliary::FadeIn::LASTS), (1.0, true));
    }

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
        let shell = include_str!("native/shell.rs");
        assert_eq!(shell.matches("let gone = move || gone_note(NativeNote::ShellGone").count(), 1, "the shell builder");
        for each in ["terminate_handler(gone)", "auto_gtk::on_process_ended(&built.0, gone)", "auto_win::on_process_ended(&built.0, gone)"] {
            assert!(shell.contains(each), "{each}");
        }
        assert!(include_str!("native/overlays.rs").contains("if let Err(error) = w.main.reload() {"), "ShellGone must load the shell again");
    }

    #[test]
    fn every_shell_web_view_follows_the_theme_ground() {
        // A pop-out or a shell rebuilt for another environment starts from the latest ground, not the engine's default.
        let native = include_str!("native.rs");
        assert_eq!(native.matches(concat!("ground: ", "None")).count(), 0, "a shell built from native.rs without a ground");
        assert_eq!(native.matches(concat!("ground: ", "self.ground,")).count(), 2, "the pop-out and the environment rebuild");
        // The shell's Ground message reaches the live web view and is kept for those later shells.
        let app = include_str!("app.rs");
        let arm = &app[app.find("ShellIpc::Window(WindowOp::Ground(ground)) => {").expect("the Ground arm")..];
        assert!(arm[..arm.find("ShellIpc::Window(WindowOp::Backdrop").expect("the next arm")].contains("native.set_ground(&win, ground)"));
        let appearance = include_str!("native/appearance.rs");
        assert!(appearance.contains("self.ground = Some(ground);") && appearance.contains(".set_background_color((r, g, b, 255))"));
    }

    #[test]
    fn every_native_page_reports_its_process_ending() {
        // A page whose web content process ends must say so, or it stays a blank rectangle with no way to reload.
        let pages = include_str!("native/page_maker.rs");
        for each in ["terminate_handler(ended)", "auto_gtk::on_process_ended(&view, ended)", "auto_win::on_process_ended(&view, ended)"] {
            assert_eq!(pages.matches(each).count(), 1, "{each}");
        }
        assert!(pages.contains(r#"em.emit("loadError", json!({ "crashed": true"#), "the ending must reach the Browser as loadError");
    }

    #[test]
    fn memory_pressure_at_warning_or_worse_lets_a_hidden_palette_go_at_once() {
        let t0 = Instant::now();
        let mut idle = AuxIdle::default();
        idle.hidden(t0, PressureLevel::Normal);
        // Released the moment it is hidden: 0 ms of the 60 s grace kept.
        assert!(aux_release_due(false, idle, false, t0, PressureLevel::Warning));
        assert!(aux_release_due(false, idle, false, t0, PressureLevel::Critical));
        // Never hidden (or not on a platform that releases): nothing to let go, whatever the pressure.
        assert!(!aux_release_due(false, AuxIdle::default(), false, t0, PressureLevel::Critical));
    }

    #[test]
    fn normal_memory_pressure_keeps_the_grace_period() {
        let t0 = Instant::now();
        let mut idle = AuxIdle::default();
        idle.hidden(t0, PressureLevel::Normal);
        assert!(!aux_release_due(false, idle, false, t0, PressureLevel::Normal));
        assert!(!aux_release_due(false, idle, false, t0 + AUX_KEEP_HIDDEN - Duration::from_millis(1), PressureLevel::Normal));
        assert!(aux_release_due(false, idle, false, t0 + AUX_KEEP_HIDDEN, PressureLevel::Normal));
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
        assert!(aux_release_due(false, idle, false, t1, level));
        // Back at Normal, a hide keeps the full grace period again.
        idle.shown();
        idle.hidden(t1, PressureLevel::Normal);
        assert_eq!(idle.deadline(), Some(t1 + AUX_KEEP_HIDDEN));
        assert!(!aux_release_due(false, idle, false, t1, PressureLevel::Normal));
    }

    #[test]
    fn a_popover_with_something_unsent_in_it_is_let_go_only_when_memory_is_critical() {
        let t0 = Instant::now();
        let mut idle = AuxIdle::default();
        idle.hidden(t0, PressureLevel::Normal);
        let hours = t0 + Duration::from_secs(4 * 3600);
        assert!(!aux_release_due(false, idle, true, hours, PressureLevel::Normal), "a picture waits as long as the words do");
        assert!(!aux_release_due(false, idle, true, hours, PressureLevel::Warning));
        assert!(aux_release_due(false, idle, true, t0, PressureLevel::Critical));
        assert!(aux_release_due(false, idle, false, hours, PressureLevel::Normal), "sent, removed or locked away: as any other");
    }

    #[test]
    fn a_shown_palette_or_popover_is_never_let_go() {
        let t0 = Instant::now();
        let mut idle = AuxIdle::default();
        // Even with a stale deadline left over, a shown window stays, at any pressure and any time.
        idle.hidden(t0, PressureLevel::Normal);
        for level in [PressureLevel::Normal, PressureLevel::Warning, PressureLevel::Critical] {
            assert!(!aux_release_due(true, idle, false, t0 + Duration::from_secs(3600), level));
        }
        idle.shown();
        assert!(!aux_release_due(true, idle, false, t0, PressureLevel::Critical));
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

        // Hidden and right-to-left characters never reach the disk: the saved name is the one a person is shown.
        assert_eq!(
            confine_download(dl, Path::new("/home/me/Downloads/photo\u{202E}gpj.exe")),
            PathBuf::from("/home/me/Downloads/photogpj.exe")
        );
        assert_eq!(
            confine_download(dl, Path::new("/etc/in\u{200B}voice\u{FEFF}.pdf")),
            PathBuf::from("/home/me/Downloads/invoice.pdf")
        );
        assert_eq!(confine_download(dl, Path::new("/home/me/Downloads/\u{202E}\u{2066}")), PathBuf::from("/home/me/Downloads/download"));
        // The page's suggestion is told apart from a clean one, so the row can say characters were taken out.
        assert!(hides_characters(Path::new("/home/me/Downloads/photo\u{202E}gpj.exe")));
        assert!(!hides_characters(Path::new("/home/me/Downloads/photo.jpg")));
        assert!(!hides_characters(Path::new("/home/me/Downloads/👨\u{200D}👩.png")));
        // Letters of other scripts and emoji, including ones built with a joiner, are left alone.
        assert_eq!(confine_download(dl, Path::new("/home/me/Downloads/résumé 📄.pdf")), PathBuf::from("/home/me/Downloads/résumé 📄.pdf"));
        assert_eq!(
            confine_download(dl, Path::new("/home/me/Downloads/👨\u{200D}👩.png")),
            PathBuf::from("/home/me/Downloads/👨\u{200D}👩.png")
        );

        // A name already in the folder is never reused, so a second save never replaces (or fails on) the first.
        let dir = tempfile::tempdir().unwrap();
        let dl = dir.path();
        assert_eq!(download_path(dl, &dl.join("a.pdf")), dl.join("a.pdf"));
        std::fs::write(dl.join("a.pdf"), b"first").unwrap();
        assert_eq!(download_path(dl, &dl.join("a.pdf")), dl.join("a (1).pdf"));
        std::fs::write(dl.join("a (1).pdf"), b"second").unwrap();
        assert_eq!(download_path(dl, Path::new("/etc/a.pdf")), dl.join("a (2).pdf"));
        std::fs::write(dl.join("notes"), b"").unwrap();
        assert_eq!(download_path(dl, &dl.join("notes")), dl.join("notes (1)"));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dl.join("nowhere"), dl.join("link.txt")).unwrap();
            assert_eq!(download_path(dl, &dl.join("link.txt")), dl.join("link (1).txt"));
        }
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

#[test]
fn the_main_windows_title_says_what_is_open() {
    assert_eq!(main_window_title("Notes", "Mini"), "Notes - Mini");
    assert_eq!(main_window_title("", "Mini"), "Mini");
    assert_eq!(main_window_title("Mini", "Mini"), "Mini", "never the name twice");
    assert_eq!(main_window_title("Notes", "Studio: Mini"), "Notes - Studio: Mini");
}
