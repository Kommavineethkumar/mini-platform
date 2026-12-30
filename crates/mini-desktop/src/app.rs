//! The desktop process: host on a tokio runtime (background threads), Tao event loop on the main thread.

use crate::background::{self, CloseDecision, TrayCommand, UserQuit};
use crate::bgrun::{self, BgRuntime};
use crate::binding::{Binding, Environments};
use crate::cap::{janitor, Core, MainThread, NativeCmd, Timeouts, WebviewCap};
use crate::events::{EventSink, HostSink};
use crate::ipc::{self, InCallback, ShellIpc, WindowOp};
use crate::magnet;
use crate::native::{MainView, MakeIpc, Native, NativeNote, Notify, PopClosed, Reply};
use crate::native::{MenubarAsk, MENUBAR_WINDOW};
use crate::registry::{Registry, MAIN_WINDOW};
use crate::unsaved::{self, Unsaved};
use crate::window_state::{EnvironmentId, MonitorRect, WindowState, MIN_HEIGHT, MIN_WIDTH};
use crate::{scripts, DesktopOptions};
use anyhow::Context as _;
use mini_contract::{BoxFuture, Capability, Event as HostEvent, HostEnv, MiniError, MiniResult};
use mini_host::background::{Background, Snapshot};
use mini_host::delivery::Delivery;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::rc::{Rc, Weak};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopProxy};
use crate::platform::{Backend, Current, reveal_main};
use tao::platform::run_return::EventLoopExtRunReturn;
use tao::window::{Window, WindowBuilder};

/// How often the main thread looks for URL changes that fire no page event, and saves the window state.
const TICK: Duration = Duration::from_millis(500);
/// How long a quit waits for the host to stop, then for the runtime's tasks (the window-state flush is separate and
/// always waited for). Every window is already off screen by then.
const HOST_STOP_WAIT: Duration = Duration::from_secs(3);
const RUNTIME_STOP_WAIT: Duration = Duration::from_secs(1);
/// The longest a quit may take, from its first step: past it the process ends with whatever teardown is left. Above
/// the bounded waits ([`QUIT_PREP_WAIT`], the 2 s state flush, [`HOST_STOP_WAIT`], [`RUNTIME_STOP_WAIT`]); it
/// catches only an unbounded step (a view or window that never closes), so an exit can never hang.
const QUIT_DEADLINE: Duration = Duration::from_secs(10);
/// How long a quit lets the shell's views save after it told them they are being discarded: the shell's own grace
/// (`DISCARD_GRACE_MS`, 300 ms, ui/shell/src/state/frameLru.ts) plus a margin. Counted from the moment they were
/// told; the windows go off screen meanwhile, so the person sees no extra delay.
const QUIT_PREP_WAIT: Duration = Duration::from_millis(500);

/// How much longer a quit still waits for the views to save, `elapsed` after it asked `asked` windows. Nothing when
/// no window was asked; never more than [`QUIT_PREP_WAIT`], and nothing once it has passed, answered or not.
fn quit_prep_left(asked: usize, elapsed: Duration) -> Duration {
    if asked == 0 {
        return Duration::ZERO;
    }
    QUIT_PREP_WAIT.saturating_sub(elapsed)
}

/// A `mini://` link that arrives this soon after launch (it may be the one that launched Mini) waits for the shell to load.
const STARTUP_LINK_GRACE: Duration = Duration::from_secs(4);
/// The most links held back during the startup grace.
const STARTUP_LINKS_MAX: usize = 4;

/// The links waiting out the startup grace: bounded, without repeats.
#[derive(Clone, Default)]
struct StartupLinks(Arc<Mutex<Vec<crate::deeplink::DeepLink>>>);

impl StartupLinks {
    /// Hold `link`; false when it is already held or the room is full.
    fn try_hold(&self, link: &crate::deeplink::DeepLink) -> bool {
        let mut held = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if held.len() >= STARTUP_LINKS_MAX || held.contains(link) {
            return false;
        }
        held.push(link.clone());
        true
    }

    fn release(&self, link: &crate::deeplink::DeepLink) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).retain(|l| l != link);
    }
}
/// How often the host is asked, with no event, whether apps that own pages are still allowed to. A fallback: the janitor
/// checks at once after `apps.changed`, a revoked grant or a policy change (`cap::janitor_wakes`), and a page of such an
/// app can do nothing through the host meanwhile anyway.
const JANITOR_EVERY: Duration = Duration::from_secs(300);
/// How often a runtime worker samples the OS memory pressure ([`watch_memory_pressure`]): the slower pace while memory
/// is normal and settled, the faster one while a change is being confirmed or the level is raised.
const MEMORY_SAMPLE_QUIET: Duration = Duration::from_secs(30);
const MEMORY_SAMPLE_BUSY: Duration = Duration::from_secs(5);

/// How long a window has to answer `runtimeAbsorb` before the sender is told nothing was taken.
pub(crate) const ANSWER_MS: u64 = 8000;
/// At most this many transfers wait for an answer at once.
const MAX_PENDING_SENDS: usize = 32;

/// A `runtime.send` the target has not answered yet.
#[derive(Debug, Clone, PartialEq)]
struct PendingSend {
    from: String,
    to: String,
    /// How many views were sent.
    views: usize,
    at: Instant,
}

/// What a target's answer means.
#[derive(Debug, Clone, PartialEq)]
struct SendOutcome {
    from: String,
    to: String,
    /// Indexes of the views the target took (each below the number sent, ascending).
    accepted: Vec<usize>,
}

/// The transfers in flight, by nonce. Pure bookkeeping, so it is tested without an event loop.
#[derive(Default)]
struct PendingSends(HashMap<String, PendingSend>);

impl PendingSends {
    /// Remember a send. `false` when the nonce is already in use or too many are waiting (nothing is recorded).
    fn add(&mut self, nonce: &str, from: &str, to: &str, views: usize, now: Instant) -> bool {
        if self.0.contains_key(nonce) || self.0.len() >= MAX_PENDING_SENDS {
            return false;
        }
        self.0.insert(nonce.to_string(), PendingSend { from: from.to_string(), to: to.to_string(), views, at: now });
        true
    }

    fn expired(p: &PendingSend, now: Instant) -> bool {
        now.saturating_duration_since(p.at) >= Duration::from_millis(ANSWER_MS)
    }

    /// Window `by` answered `nonce`. Only the window the views were sent to may answer, and only in time; anything else
    /// is ignored (a late answer leaves the entry for [`PendingSends::expire`], which tells the source).
    fn answer(&mut self, nonce: &str, by: &str, accepted: &[usize], now: Instant) -> Option<SendOutcome> {
        let p = self.0.get(nonce)?;
        if p.to != by || Self::expired(p, now) {
            return None;
        }
        let p = self.0.remove(nonce)?;
        let mut accepted: Vec<usize> = accepted.iter().copied().filter(|i| *i < p.views).collect();
        accepted.sort_unstable();
        accepted.dedup();
        Some(SendOutcome { from: p.from, to: p.to, accepted })
    }

    /// Sends nobody answered in time: `(nonce, source window)`. The source is told nothing was taken; nothing closes.
    fn expire(&mut self, now: Instant) -> Vec<(String, String)> {
        let mut gone: Vec<(String, String)> = self.0.iter().filter(|(_, p)| Self::expired(p, now)).map(|(n, p)| (n.clone(), p.from.clone())).collect();
        gone.sort();
        for (nonce, _) in &gone {
            self.0.remove(nonce);
        }
        gone
    }

    /// A window closed. Sends it was the target of fail (`(nonce, source window)`, for the source to be told); sends it
    /// made are forgotten.
    fn window_closed(&mut self, win: &str) -> Vec<(String, String)> {
        let mut failed: Vec<(String, String)> = self.0.iter().filter(|(_, p)| p.to == win && p.from != win).map(|(n, p)| (n.clone(), p.from.clone())).collect();
        failed.sort();
        self.0.retain(|_, p| p.to != win && p.from != win);
        failed
    }

    fn next_deadline(&self) -> Option<Instant> {
        self.0.values().map(|p| p.at + Duration::from_millis(ANSWER_MS)).min()
    }
}

/// Whether views may move between two app windows, given the environment each shows (`None`: no such window).
#[derive(Debug, PartialEq)]
enum Move {
    Allowed,
    /// The other window is gone.
    Closed,
    /// The windows show different environments: a view belongs to the environment that serves it.
    OtherEnvironment,
}

fn check_move(from: Option<Option<EnvironmentId>>, to: Option<Option<EnvironmentId>>) -> Move {
    match (from, to) {
        (Some(from), Some(to)) if from == to => Move::Allowed,
        (Some(_), Some(_)) => Move::OtherEnvironment,
        _ => Move::Closed,
    }
}

/// Tell a shell that its `runtime.send` moved nothing.
fn send_failed(native: &Native, from: &str, nonce: &str, reason: &str) {
    native.run_in_shell_of(from, &scripts::runtime_sent_script(&json!({ "nonce": nonce, "accepted": [], "reason": reason })));
}

/// Make the `__MINI_SHELL__.magnet(...)` calls the tracker asked for; each offer carries the peer's title for the banner.
fn push_magnet(native: &Native, pushes: impl IntoIterator<Item = magnet::Push>) {
    for mut p in pushes {
        if let Some(peer) = p.msg.get("peer").and_then(|v| v.as_str()).map(str::to_string) {
            p.msg["peerTitle"] = json!(native.window_title(&peer));
        }
        native.run_in_shell_of(&p.window, &scripts::magnet_script(&p.msg));
    }
}

/// Whether a window's close button closes it now. With changes in it that are not saved, its shell asks first (`closeWindow`).
fn may_close(native: &Native, unsaved: &mut Unsaved, id: &str) -> bool {
    match unsaved.close(id, Instant::now()) {
        unsaved::Close::Now => true,
        unsaved::Close::Ask => {
            native.run_in_shell_of(id, &scripts::shell_command_script("closeWindow"));
            false
        }
        unsaved::Close::Wait => false,
    }
}

/// Whether Quit quits now. Each window with changes in it that are not saved is shown and asks first (`quitUnsaved`), one at a time.
fn may_quit(native: &Native, unsaved: &mut Unsaved) -> bool {
    unsaved.only(|id| native.has_window(id));
    match unsaved.quit(Instant::now()) {
        (unsaved::Close::Ask, Some(id)) => {
            native.focus_window(&id);
            native.run_in_shell_of(&id, &scripts::shell_command_script("quitUnsaved"));
            false
        }
        (unsaved::Close::Wait, _) => false,
        _ => true,
    }
}

/// A window is gone (closed, or the main window hidden): end a magnetic offer it was part of, and fail the transfers
/// that were on their way to it.
fn window_gone(native: &Native, magnet: &mut magnet::Tracker, pending: &mut PendingSends, id: &str) {
    push_magnet(native, magnet.forget(id));
    for (nonce, from) in pending.window_closed(id) {
        send_failed(native, &from, &nonce, "That window was closed.");
    }
}

/// Close a pop-out the way its close button does: the window goes, every shell and the host learn it, and Mini quits
/// when it was the last thing on screen and nothing keeps Mini alive. Decided before the window is removed.
fn close_pop_window(native: &mut Native, bgrt: &mut BgRuntime, proxy: &EventLoopProxy<UserEvent>, delivery: &Delivery, id: &str) -> Option<PopClosed> {
    let decision = bgrt.close_pop(native);
    let closed = native.close_pop(id)?;
    native.push_windows(None);
    crate::notifications::report_windows(delivery, native.main_visible(), native.pop_count(), false);
    if decision == CloseDecision::CloseWindowThenQuit {
        tracing::info!(window = %id, "the last window closed and nothing keeps Mini running: quitting");
        let _ = proxy.send_event(UserEvent::Quit);
    }
    Some(closed)
}

/// Menu commands that the shell handles (only the macOS menu bar sends them).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) enum MenuAction {
    Settings,
    ToggleSidebar,
    Inspect,
    Reload,
    /// "All apps…" (⇧⌘A): the shell opens its launcher.
    AllApps,
    TogglePalette,
    PaletteGlobal,
    CloseView,
    CloseWindow,
    Lock,
    ToggleSkin,
    OpenWindows,
    /// "Edit Layout…" (⇧⌘E): the shell's layout editor on or off. A menu accelerator, so it works while a native page has focus.
    EditLayout,
    /// "Appearance & Layout…" (⇧⌘L): the shell's Look quick panel (theme, accent, density, text size, sidebar, panes). Runs in the
    /// window it was pressed in, so it also opens in a pop-out or runtime window; a menu accelerator, so it works while a native page has focus.
    QuickStyle,
    ShowMain,
    Shortcuts,
    Diagnostics,
    /// "Check for Updates…": the shell opens About and asks the host to look for a newer Mini.
    CheckUpdates,
    LayoutMode(u8),
    Tile(crate::window_state::TileOp),
    AppCommand(String),
}

/// Messages to the main thread.
pub(crate) enum UserEvent {
    Native(NativeCmd, Reply),
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Menu(MenuAction),
    /// A shell message that needs the window state (occlusion, viewport, appearance, windows), with the page that
    /// sent it.
    Shell(ipc::Sender, ShellIpc),
    /// Something finished on the main thread (a snapshot, a shell reload).
    Note(NativeNote),
    /// A system-wide shortcut fired, was answered, or the session's support became known.
    Shortcut(crate::shortcuts::Note),
    /// Tests and tools: look at the window from another thread.
    Probe(Probe),
    /// Background Mini (AK20): the host's settings or counts changed.
    Background(Snapshot),
    /// A click on the icon menu.
    Tray(TrayCommand),
    /// Linux: the program that draws the tray came or went (`tray::watch_host`).
    #[cfg(target_os = "linux")]
    TrayHost,
    /// Left click on the tray icon: toggle the native menu bar popover anchored below `(x, y, w, h)`.
    TrayPopover { x: f64, y: f64, w: f64, h: f64 },
    /// The picture of the screen the menu bar window asked for was taken, or there is none.
    ScreenPicture(crate::screen_picture::Want, crate::screen_picture::Outcome),
    /// The file dialog the menu bar window asked for closed: the first of [`crate::menubar_files::answers`], then one for each file.
    MenubarFiles(serde_json::Value),
    /// The folder dialog that `from` asked for closed; no path when the person cancelled.
    FolderPicked { from: ipc::Sender, id: String, path: Option<String> },
    /// The host's active workspace changed (`context.changed`): swap the pop-out windows to that workspace's.
    WorkspaceChanged(String),
    /// The OS memory pressure settled at a new level: at Warning or worse, hidden auxiliary webviews go at once.
    MemoryPressure(crate::memory_pressure::PressureLevel),
    /// Show the main window: a second launch, or the CLI, asked.
    OpenRequest,
    /// The main window asked to close: quit, or hide it and keep running (background Mini).
    CloseMain,
    /// The person asked Mini to quit (the app menu's Quit, the shell's quit, the icon menu's Quit). Like [`UserEvent::Quit`],
    /// except that while standalone apps are open Mini steps back instead: its windows go and its engine stays for them
    /// ([`background::user_quit`]). Signals, an update's restart and the tools' quit stay hard quits.
    UserQuit,
    /// How many of Fledge's standalone apps are open, whenever that changes (`bgrun::watch_standalone`).
    Standalone(usize),
    /// A remote environment that window `.0` asked to switch to (or is restoring) finished opening, or failed to.
    EnvironmentOpened(String, crate::binding::Ticket, Result<mini_host::environments::Opened, mini_host::environments::BindError>),
    /// A notice from remote environment `.0` was clicked; `.1` is its server's `view.open` payload (or `null`).
    NoticeClicked(String, serde_json::Value),
    /// The environment a clicked notice needed opened (no window was on it): `.0` is the notice's `open`.
    NoticeOpened(serde_json::Value, Result<mini_host::environments::Opened, mini_host::environments::BindError>),
    /// macOS: Mini became the active app (`activated`). Looks at the clipboard once.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Screen { activated: bool },
    /// macOS: a window was covered, uncovered or moved off-stage (Stage Manager). It only wakes the loop; no surface is
    /// closed, no shell is reloaded and the last CEF frame stays on its layer.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Occlusion,
    /// macOS: an accessibility display option (Reduce Transparency, Increase Contrast) changed in System Settings, or
    /// Low Power Mode went on or off. Linux: the desktop's accent colour changed.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    DisplayOptions,
    /// A validated `mini://` link, to act on now (one that arrived during startup is held back until the shell can hear it).
    DeepLink(crate::deeplink::DeepLink),
    /// An OS application picked in the palette started its launcher, but the launcher exited with an error. Holds the
    /// app's name, for the shell to tell the person.
    SystemAppFailed(String),
    /// Native 120Hz CEF surface lifecycle/bounds command.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    CefCmd(crate::cef_surface::CefUiCmd),
    #[cfg(target_os = "macos")]
    CefPrepared(String, u32),
    Quit,
}

pub(crate) enum Probe {
    /// `(window id, script, answer)`
    ShellEval(String, String, tokio::sync::oneshot::Sender<String>),
    Frames(tokio::sync::oneshot::Sender<Value>),
    Windows(tokio::sync::oneshot::Sender<Value>),
    /// `(window id, events, answer)`
    ShellInput(String, Vec<crate::automation::RawEvent>, tokio::sync::oneshot::Sender<Result<(), String>>),
    /// `(window id, answer)`
    ShellCapture(String, tokio::sync::oneshot::Sender<Result<String, String>>),
}

/// Sends native commands to the event loop and waits for the answer.
struct LoopExecutor {
    proxy: Mutex<EventLoopProxy<UserEvent>>,
}

impl MainThread for LoopExecutor {
    fn run(&self, cmd: NativeCmd) -> BoxFuture<'static, MiniResult<Value>> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let sent = self.proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Native(cmd, tx));
        Box::pin(async move {
            sent.map_err(|_| MiniError::internal("The window is closing."))?;
            rx.await.map_err(|_| MiniError::internal("The window closed before it answered."))?
        })
    }
}

/// Handed to the `on_ready` callback of [`run_with`] once the host is serving and the window exists
/// (used by tests and the smoke example; the real binary calls [`run`]).
pub struct Ready {
    /// Live backend support, including changes after the window opens.
    pub capabilities: Arc<crate::capabilities::Capabilities>,
    /// The `host.webview` capability registered with the host.
    pub capability: Arc<dyn Capability>,
    pub env: Arc<dyn HostEnv>,
    /// The runtime the host runs on.
    pub runtime: tokio::runtime::Handle,
    pub host_url: String,
    /// The shell token (full access to the host API). Only for tests and tools in the same process.
    pub shell_token: String,
    quit: Arc<dyn Fn() + Send + Sync>,
    proxy: Mutex<EventLoopProxy<UserEvent>>,
    background: Background,
}

impl Ready {
    /// Background Mini's handle: the settings in force, the icon menu's counts, pause and resume (tests and tools).
    pub fn background(&self) -> Background {
        self.background.clone()
    }

    /// Do what the main window's close button does: quit, or, with background Mini on, hide the window and keep running.
    pub fn close_main_window(&self) {
        let _ = self.proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::CloseMain);
    }

    /// Run a script in the shell page and get its JSON result text (tests and tools only).
    pub async fn shell_eval(&self, script: &str) -> Option<String> {
        self.shell_eval_in(MAIN_WINDOW, script).await
    }

    /// Like [`Ready::shell_eval`] in the shell of window `window` (`main` or a pop-out's id from [`Ready::windows`]).
    pub async fn shell_eval_in(&self, window: &str, script: &str) -> Option<String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Probe(Probe::ShellEval(window.to_string(), script.to_string(), tx))).ok()?;
        tokio::time::timeout(Duration::from_secs(10), rx).await.ok()?.ok()
    }

    /// The open windows: `[{id, kind: "main"|"pop", appId, viewId, title, x, y, w, h, pages}]` (tests and tools only).
    pub async fn windows(&self) -> Option<Value> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Probe(Probe::Windows(tx))).ok()?;
        tokio::time::timeout(Duration::from_secs(10), rx).await.ok()?.ok()
    }

    /// Where the native pages really are: `{frames:[{id,window,x,y,w,h,visible,want}], occluded, viewport, windows}` in
    /// logical pixels of their own window (tests and tools only).
    pub async fn frames(&self) -> Option<Value> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Probe(Probe::Frames(tx))).ok()?;
        tokio::time::timeout(Duration::from_secs(10), rx).await.ok()?.ok()
    }

    /// Send native input to the shell view of window `window`, as the automation of a native page does: pointer
    /// positions are CSS pixels of the window's content, and an event lands in whatever is there, an app's frame
    /// included. The error says why nothing was sent (tests and tools only; macOS for now).
    pub async fn shell_input(&self, window: &str, events: Vec<crate::automation::RawEvent>) -> Result<(), String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Probe(Probe::ShellInput(window.to_string(), events, tx)))
            .map_err(|_| "The window is closing.".to_string())?;
        tokio::time::timeout(Duration::from_secs(10), rx).await.map_err(|_| "The window did not answer.".to_string())?.map_err(|_| "The window closed before it answered.".to_string())?
    }

    /// Press and release one key through the OS (macOS: a Quartz event posted to this process), so it takes the route a
    /// key from the keyboard takes: key equivalents, the menu bar, then whatever has the keyboard. [`Ready::shell_input`]
    /// routes a key itself and cannot show which of them gets it. The error is `{ reason, message }`: `permission` when
    /// the OS has not let this process post events, `unsupported` elsewhere (tests and tools only).
    pub fn os_key(&self, key: &crate::automation::Key, mods: crate::automation::Mods) -> Result<(), Value> {
        #[cfg(target_os = "macos")]
        {
            use crate::auto_mac_ui::OsKeyRefusal;
            crate::auto_mac_ui::post_os_key(key, mods).map_err(|why| {
                let reason = if why == OsKeyRefusal::NotPermitted { "permission" } else { "unsupported" };
                serde_json::json!({ "reason": reason, "message": why.to_string() })
            })
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (key, mods);
            Err(serde_json::json!({ "reason": "unsupported", "message": "Keys can be sent through the OS on macOS only." }))
        }
    }

    /// A picture of the shell view of window `window` as it is drawn, app frames included: base64 in
    /// [`crate::occlusion::SNAPSHOT_FORMAT`] (tests and tools only).
    pub async fn shell_capture(&self, window: &str) -> Result<String, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Probe(Probe::ShellCapture(window.to_string(), tx)))
            .map_err(|_| "The window is closing.".to_string())?;
        tokio::time::timeout(Duration::from_secs(20), rx).await.map_err(|_| "The window did not answer.".to_string())?.map_err(|_| "The window closed before it answered.".to_string())?
    }

    /// Ask the app to quit (same as closing the window).
    pub fn quit(&self) {
        (self.quit)()
    }
    /// A handle that can be moved to another thread.
    pub fn quitter(&self) -> Arc<dyn Fn() + Send + Sync> {
        self.quit.clone()
    }
}

type HostStart = std::thread::JoinHandle<anyhow::Result<RunningHost>>;

/// Build and serve the host on a thread of its own (it waits on the runtime, as the main thread used to), so the main
/// thread can open the window meanwhile. [`join_host`] waits for the result.
fn start_host(rt: tokio::runtime::Handle, builder: HostBuilder) -> anyhow::Result<HostStart> {
    std::thread::Builder::new()
        .name("mini-host-start".into())
        .spawn(move || rt.block_on(async { builder.build()?.serve().await }))
        .context("starting the host thread")
}

/// The host started by [`start_host`]; a panic there goes on here, as it did when the host started on this thread.
fn join_host(start: HostStart) -> anyhow::Result<RunningHost> {
    start.join().unwrap_or_else(|panic| std::panic::resume_unwind(panic))
}

/// Run the desktop app. Blocks on the main thread until the window is closed. A start that fails says why in a message box
/// ([`crate::start_message`]) and is still returned.
pub fn run(builder: HostBuilder, opts: DesktopOptions) -> anyhow::Result<()> {
    use std::io::IsTerminal as _;
    let folder = builder.profile_dir.clone();
    // Every way out after the window is open ends the process, so an error here is always about the start.
    run_with(builder, opts, |_| {}).inspect_err(|e| {
        // Before the box, which stays up until the person closes it.
        tracing::error!("Mini did not start: {e:#}");
        if crate::start_message::shown(std::io::stderr().is_terminal(), &std::env::args().collect::<Vec<_>>()) {
            crate::satellite::message_box("Mini", &crate::start_message::words(e, &folder));
        }
    })
}

/// Like [`run`], with a callback that runs on the main thread right before the event loop starts.
pub fn run_with(builder: HostBuilder, opts: DesktopOptions, on_ready: impl FnOnce(Ready)) -> anyhow::Result<()> {
    run_inner(builder, opts, on_ready, true)
}

/// Opt-in entry for a native smoke fixture. Never takes a caller's Mini profile.
/// Uses a hidden window that never takes focus at launch. This isolates the desktop's OS services,
/// not arbitrary fixture code or web content.
#[cfg(all(feature = "desktop-rehearsal", target_os = "macos"))]
pub fn run_rehearsal(on_ready: impl FnOnce(Ready)) -> anyhow::Result<()> {
    let (profile, builder) = new_rehearsal_host()?;
    let result = run_inner(builder, DesktopOptions {
        title: format!("Mini desktop rehearsal {}", std::process::id()),
        dev_tools: false,
    }, on_ready, false);
    drop(profile);
    result
}

#[cfg(all(feature = "desktop-rehearsal", target_os = "macos"))]
fn new_rehearsal_host() -> anyhow::Result<(tempfile::TempDir, HostBuilder)> {
    let profile = tempfile::Builder::new().prefix("mini-desktop-rehearsal-").tempdir()?;
    let mut builder = HostBuilder::new(profile.path()).port(0).ui_dir(None)
        .memory_keystore().detect_agents(false).write_runtime_file(false)
        .capabilities(mini_host::default_capabilities().into_iter()
            .filter(|cap| cap.id() == "storage.kv")
            .collect());
    builder.model_discovery_targets.clear();
    Ok((profile, builder))
}

fn session_shortcuts(proxy: &EventLoopProxy<UserEvent>, capabilities: &crate::capabilities::Capabilities) -> crate::shortcuts::Shortcuts {
    let sp = Mutex::new(proxy.clone());
    let shortcuts = crate::shortcuts::Shortcuts::for_session(Arc::new(move |note| {
        let _ = sp.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Shortcut(note));
    }));
    if !shortcuts.pending() {
        capabilities.set_shortcuts(shortcuts.support().supported);
    }
    shortcuts
}

fn run_inner(builder: HostBuilder, opts: DesktopOptions, on_ready: impl FnOnce(Ready), desktop_services: bool) -> anyhow::Result<()> {
    // Startup milestones (debug log): window created, host up, shell URL loading, window shown (by first paint or the timeout).
    let started = Instant::now();
    let startup_links = StartupLinks::default();
    let since = |what: &str| tracing::debug!(ms = started.elapsed().as_millis() as u64, "startup: {what}");
    crate::platform::check_runtime(&opts)?;
    let profile = builder.profile_dir.clone();
    // A second launch on a profile Mini already runs on shows that Mini's window and ends here (a launch by the
    // login item just ends: Mini is already running). Anything else goes on and meets the profile lock as before.
    // A launch the operating system made for a clicked `mini://` link (Linux, Windows) carries the link as an argument:
    // the running Mini gets the link too, and a first launch keeps it for its own shell (below).
    let launch_link = crate::second_launch::link_argument(std::env::args());
    if std::fs::metadata(profile.join("runtime.json")).is_ok() {
        if let Some(link) = &launch_link {
            if crate::second_launch::ask_running_to_open_link(&profile, link) {
                tracing::info!("Mini is already running on this profile; gave it the link to open");
                return Ok(());
            }
        } else if (background::background_flag(std::env::args()) || background::for_own_apps_flag(std::env::args())) && crate::second_launch::running(&profile) {
            tracing::info!("Mini is already running on this profile; nothing to open");
            return Ok(());
        }
        if crate::second_launch::ask_running_to_open(&profile) {
            tracing::info!("Mini is already running on this profile; asked it to show its window");
            return Ok(());
        }
    }

    // An update on probation that never confirmed it started (`mini_host::app_update_install`): the previous Mini is back
    // in place, so start that and end here. Only a launch that will own the profile counts as a start of the new version,
    // which is why this comes after the second-launch checks above and before the host takes the profile.
    if desktop_services {
        if let Some(previous) = mini_host::app_update_install::on_start(&profile) {
            match previous.spawn() {
                Ok(()) => return Ok(()),
                Err(err) => tracing::warn!("could not start the previous Mini after an update that did not start: {err}"),
            }
        }
    }

    let (mut event_loop, startup) = crate::platform::event_loop(&profile, desktop_services);
    let proxy = event_loop.create_proxy();

    // Host: tokio worker threads in the background; this thread only waits for it to come up.
    let registry = Registry::new();
    let sink = HostSink::new();
    let core = Core::new(registry.clone(), Arc::new(LoopExecutor { proxy: Mutex::new(proxy.clone()) }), Timeouts::default());
    let cap = Arc::new(WebviewCap::new(core.clone()));
    let builder = builder.role("desktop").capability(cap.clone());
    // Reading and pressing in other programs. The host keeps it off until its Labs switch is on, and asks before each use.
    #[cfg(target_os = "macos")]
    let builder = builder.capability(Arc::new(crate::desktop::DesktopCap::new(Arc::new(crate::desktop_mac::MacBackend::new()))));
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(4, 8);
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(threads).thread_name("mini-host").enable_all().build().context("starting the runtime")?;
    // What the OS can do for background Mini (the login item's status asks SMAppService / launchd, the tray host may ask
    // D-Bus) is read on another thread while the host starts; the window needs it only after.
    let bg_paths = bgrun::paths(&profile);
    let facts_probe = desktop_services.then(|| {
        let paths = bg_paths.clone();
        std::thread::Builder::new().name("mini-bg-facts".into()).spawn(move || bgrun::initial_facts(&paths))
    });
    // The host comes up on its own thread (profile lock, store, app readiness, then the listener) while this thread opens
    // the window hidden; nothing is shown, and no shell URL or token exists here, until it is up. A host that fails
    // ends the launch with the window never shown.
    let host_start = start_host(rt.handle().clone(), builder)?;

    // Window: built hidden while the host starts; shown once the shell is loading in it (below).
    let monitors: Vec<MonitorRect> = event_loop
        .available_monitors()
        .map(|m| {
            let sf = m.scale_factor();
            let p = m.position().to_logical::<f64>(sf);
            let s = m.size().to_logical::<f64>(sf);
            (p.x, p.y, s.width, s.height)
        })
        .collect();
    let saved = WindowState::load(&profile).sanitized(&monitors);
    let mut wb = WindowBuilder::new()
        .with_title(opts.title.clone())
        .with_inner_size(LogicalSize::new(saved.width, saved.height))
        .with_min_inner_size(LogicalSize::new(MIN_WIDTH, MIN_HEIGHT))
        .with_maximized(saved.maximized)
        .with_visible(false);
    if !desktop_services {
        wb = wb.with_focused(false).with_focusable(false);
    }
    if let (Some(x), Some(y)) = (saved.x, saved.y) {
        wb = wb.with_position(LogicalPosition::new(x, y));
    }
    wb = crate::platform::configure_window(wb, desktop_services);
    // The title bar (titlebar.rs): on macOS transparent, the traffic lights floating over the sidebar and the shell drawing
    // the rest; on Windows and Linux the operating system's own, so Snap Layouts, Aero Snap and the window manager's
    // controls keep working.
    wb = crate::titlebar::TitleBar::current().apply(wb);
    let (wb, effects) = crate::platform::WindowEffects::prepare(wb, &profile);
    let window = wb.build(&event_loop);
    since("window created (hidden)");
    // The host's own failure comes first, as it did when the host started before the window; a window that cannot open
    // still waits for the host, which then stops as it did before.
    let running = join_host(host_start).context("starting the Mini host")?;
    since("host up");
    #[cfg(target_os = "macos")]
    running.set_cef_presenter(Arc::new(crate::cef_surface::DesktopCefPresenter::start(proxy.clone())));
    let mut cef_views = crate::cef_surface::mac_impl::CefViews::default();
    let window = Rc::new(window.context("opening the window")?);
    let effects = effects.apply(&window);
    if let Some(ground) = crate::window_state::Ground::load(&profile) {
        Current::ground(ground);
    }
    Current::dress(&window);

    let host_url = running.url();
    let env = running.env();
    sink.attach(env.clone());
    rt.spawn(janitor(core.clone(), env.clone(), running.background().events(), JANITOR_EVERY));
    // Every way the system asks a process to end (Ctrl-C, `kill`, a closed terminal, Ctrl-\) is a normal quit.
    #[cfg(unix)]
    for kind in QUIT_SIGNALS {
        let proxy = proxy.clone();
        rt.spawn(async move {
            if let Ok(mut stream) = tokio::signal::unix::signal(kind) {
                if stream.recv().await.is_some() {
                    let _ = proxy.send_event(UserEvent::Quit);
                }
            }
        });
    }
    #[cfg(not(unix))]
    {
        let proxy = proxy.clone();
        rt.spawn(async move {
            if tokio::signal::ctrl_c().await.is_ok() {
                let _ = proxy.send_event(UserEvent::Quit);
            }
        });
    }
    // "Install and restart" (Settings > About): the host has put the new Mini in place of this one. Leave a command behind
    // that starts it once this process has ended, then quit the normal way (views save, the host stops).
    if desktop_services {
        let proxy = proxy.clone();
        let mut events = running.background().events();
        rt.spawn(async move {
            loop {
                match events.recv().await {
                    Ok(event) if event.kind == "app.update.installed" => {
                        if let Some(Err(err)) = mini_host::app_update_install::restart_after_install().map(|restart| restart.spawn()) {
                            tracing::warn!("could not start the new Mini after the update; it starts the next time Mini is opened: {err}");
                        }
                        let _ = proxy.send_event(UserEvent::Quit);
                        break;
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    _ => {}
                }
            }
        });
    }
    tracing::info!(url = %host_url, "Mini host is up; opening the window");

    // Background Mini (AK20): what the OS can do (tray, login item) is reported to the host so Settings can say it; a launch by the
    // login item (`--background`) with the setting on opens without a window.
    let bg_handle = running.background();
    let delivery = running.delivery();
    let facts = if desktop_services {
        facts_probe.and_then(Result::ok).and_then(|t| t.join().ok()).unwrap_or_else(|| bgrun::initial_facts(&bg_paths))
    } else {
        bgrun::Facts { tray: Err("Unavailable in a desktop rehearsal.".into()), login: None }
    };
    let facts: bgrun::SharedFacts = Arc::new(Mutex::new(facts));
    let capabilities = Arc::new(crate::capabilities::Capabilities::new(facts.clone(), delivery.clone(), desktop_services));
    running.attach_desktop_capabilities(&capabilities)?;
    facts.lock().unwrap_or_else(|e| e.into_inner()).report(&bg_handle);
    // Settings only: the counts are SQLite reads the first window does not need; the watcher sends them at once.
    let initial = if desktop_services { bgrun::startup_snapshot(&bg_handle) } else { bg_handle.snapshot() };
    // A launch for a clicked link is never the login item's: it opens a window, and the link waits in the host until
    // the shell in that window asks for it (mini_host::links).
    let login_launch =
        desktop_services && launch_link.is_none() && (background::background_flag(std::env::args()) || crate::bgrun::launched_by_login_item(&facts));
    // At login the panel that draws the icon may come up after Mini. Waiting for it is only worth it when the icon decides
    // whether a window opens.
    #[cfg(target_os = "linux")]
    if background::start_hidden(login_launch, &initial.prefs, true) && facts.lock().unwrap_or_else(|e| e.into_inner()).tray.is_err() {
        let tray = crate::tray::wait_for_host(crate::tray::LOGIN_WAIT);
        let mut f = facts.lock().unwrap_or_else(|e| e.into_inner());
        f.tray = tray;
        f.report(&bg_handle);
    }
    let icon_possible = facts.lock().unwrap_or_else(|e| e.into_inner()).tray.is_ok();
    if let Some(link) = &launch_link {
        match crate::deeplink::parse(link) {
            // Said once the shell listens, as for a link macOS hands over while Mini starts (`Event::Opened` below).
            Some(route) => {
                let later = proxy.clone();
                let _ = std::thread::Builder::new().name("mini-deeplink".into()).spawn(move || {
                    std::thread::sleep(STARTUP_LINK_GRACE);
                    let _ = later.send_event(UserEvent::DeepLink(route));
                });
            }
            None => {
                bg_handle.open_link(link);
            }
        }
    }
    let link_bg = bg_handle.clone();
    // A standalone app started Mini's engine (`--for-own-apps`): no window and no Dock icon of Mini's own, whatever the
    // background setting says. It ends once the last standalone app has closed (`background::engine_done`).
    let for_own_apps = desktop_services && launch_link.is_none() && background::for_own_apps_flag(std::env::args());
    let start_hidden = !desktop_services || for_own_apps || background::start_hidden(login_launch, &initial.prefs, icon_possible);

    // Requests from a shell page: one handler per webview, carrying the identity of the page it was built for
    // (`ipc::Sender`: window, environment, webview). What it may run right here and what goes to the event loop is
    // decided by `ipc::in_callback`, with the same classifier the event loop's `ipc::admit` uses.
    let make_ipc: MakeIpc = {
        let proxy = proxy.clone();
        Rc::new(move |sender: ipc::Sender, window: Weak<Window>| {
            let proxy = proxy.clone();
            // Another computer's shell gets a bounded share of the log.
            let budget = std::cell::RefCell::new(ipc::LogBudget::default());
            Box::new(move |body: String| {
                let msg = match ipc::parse(&body) {
                    Ok(msg) => msg,
                    Err(e) => {
                        // Warn, so a shell that drifts from the contract shows in release logs; the budget keeps a
                        // remote page from filling the log with bad messages.
                        if budget.borrow_mut().take(Instant::now()).is_some() {
                            tracing::warn!(window = %sender.window(), "ignored a shell message: {}", e.message);
                        }
                        return;
                    }
                };
                match ipc::in_callback(&sender, msg) {
                    InCallback::Minimize => {
                        if let Some(w) = window.upgrade() {
                            w.set_minimized(true);
                        }
                    }
                    InCallback::Zoom => {
                        if let Some(w) = window.upgrade() {
                            w.set_maximized(!w.is_maximized());
                        }
                    }
                    InCallback::TitleDoubleClick => {
                        if let Some(w) = window.upgrade() {
                            Current::title_double_click(&w);
                        }
                    }
                    InCallback::StartDrag => {
                        if let Some(w) = window.upgrade() {
                            let _ = w.drag_window();
                        }
                    }
                    // This computer's main window: quit, or hide when background Mini is on (decided in the event loop).
                    InCallback::CloseMain => {
                        let _ = proxy.send_event(UserEvent::CloseMain);
                    }
                    // The shell's own console warnings and errors, for the log file (docs/dev/LOGS.md).
                    InCallback::Log { error, text } => {
                        let dropped = if sender.is_remote() { budget.borrow_mut().take(Instant::now()) } else { Some(0) };
                        let Some(dropped) = dropped else { return };
                        let level = if error { "error" } else { "warn" };
                        if dropped > 0 {
                            tracing::warn!(target: "mini_desktop::shell", window = %sender.window(), dropped, "dropped console lines of a remote shell");
                        }
                        tracing::warn!(target: "mini_desktop::shell", window = %sender.window(), remote = sender.is_remote(), level, "shell console: {text}")
                    }
                    // Everything else needs the pages or the window table: handled there (we are inside a webview
                    // callback here), after `ipc::admit` checked the sender.
                    InCallback::Forward(msg) => {
                        let _ = proxy.send_event(UserEvent::Shell(sender.clone(), msg));
                    }
                }
            })
        })
    };
    let notify: Notify = {
        let proxy = Mutex::new(proxy.clone());
        Arc::new(move |note| {
            let _ = proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Note(note));
        })
    };

    let sink_dyn: Arc<dyn EventSink> = sink.clone();
    let shown = (!start_hidden).then(|| Rc::clone(&window));
    // Unfold from the Dock (lab `labs.unfold`, macOS): the opening starts here, before the shell, so the flight covers
    // the start. The window then shows when the opening's warm sheet covers its place (see `opening.tick`).
    #[cfg(target_os = "macos")]
    let mut opening = (!start_hidden && !crate::window_state::restores_fullscreen(&saved))
        .then(|| crate::unfold_dock_mac::Overlay::begin(&profile, &window))
        .flatten();
    // Unfold played again over the open window (Labs): the window it hid, to bring back under the warm glass.
    #[cfg(target_os = "macos")]
    let mut replayed: Option<Rc<tao::window::Window>> = None;
    #[cfg(target_os = "macos")]
    let opening_script = opening.as_ref().map(|o| o.page_script());
    #[cfg(not(target_os = "macos"))]
    let opening_script: Option<String> = None;
    let mut native = Native::new(
        MainView {
            window,
            profile: &profile,
            environments: Environments {
                manager: if desktop_services { running.environments() } else { None },
                runtime: rt.handle().clone(),
                local: Binding::local(&host_url, &running.shell_token),
                opened: {
                    let proxy = Mutex::new(proxy.clone());
                    Arc::new(move |win, ticket, opened| {
                        let _ = proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::EnvironmentOpened(win, ticket, opened));
                    })
                },
            },
            environment: saved.environment,
            dev_tools: opts.dev_tools,
            desktop_services,
            make_ipc,
            notify,
            effects,
            ground: crate::window_state::Ground::load(&profile),
            opening: opening_script,
        },
        registry.clone(),
        sink_dyn,
    )
    .context("creating the shell view")?;
    since("shell URL loading");
    // The window appears once the page says its first frame is on screen (`firstPaint`), or after a short timeout if it never
    // does (a background launch stays hidden; see below).
    let mut reveal = shown.map(|window| (window, crate::window_state::Reveal::new(Instant::now(), &saved)));
    // GTK, the window and the shell view all came up, so this start counts as one that worked. A background launch
    // shows no window but got just as far, and must not count towards the XWayland fall back.
    startup.window_up(&profile);

    {
        let shell_token = running.shell_token.clone();
        let quit_proxy = Mutex::new(proxy.clone());
        on_ready(Ready {
            capabilities: capabilities.clone(),
            capability: cap.clone(),
            env: env.clone(),
            runtime: rt.handle().clone(),
            host_url: host_url.clone(),
            shell_token,
            quit: Arc::new(move || {
                let _ = quit_proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Quit);
            }),
            proxy: Mutex::new(proxy.clone()),
            background: bg_handle.clone(),
        });
    }

    let mut bgrt = BgRuntime::new(proxy.clone(), bg_handle.clone(), facts.clone(), initial);
    bgrt.set_motion(crate::unfold_dock::Pref::load(&profile));
    if desktop_services {
        // Fledge: while a standalone app is open, closing or quitting Mini keeps its engine; the watcher says when the last
        // one has gone.
        bgrt = bgrt.with_own_apps(running.own_apps());
        rt.spawn(bgrun::watch_standalone(running.own_apps(), proxy.clone(), for_own_apps));
        if for_own_apps {
            bgrt.started_for_own_apps();
            tracing::info!("Mini's engine started for a standalone app: no window of its own");
        }
    }
    crate::notifications::report_windows(&delivery, !start_hidden, 0, false);
    if start_hidden {
        native.start_hidden();
        #[cfg(target_os = "macos")]
        {
            if desktop_services {
                // No Dock icon until a window opens (the icon in the menu bar is the way back).
                use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
                event_loop.set_activation_policy(ActivationPolicy::Accessory);
                bgrt.started_without_dock();
            }
        }
    }
    if desktop_services {
        #[cfg(target_os = "linux")]
        crate::tray::watch_host(proxy.clone());
        rt.spawn(bgrun::watch(bg_handle.clone(), proxy.clone(), facts, bg_paths, bgrt.shown_watch()));
    } else {
        let quit = Mutex::new(proxy.clone());
        rt.spawn(async move {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let _ = quit.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Quit);
        });
    }
    // Native OS notifications (P3d): the host decides, this draws; the window events below tell the host when Mini is focused.
    // A desktop that is the client of remote environments also draws their notices; a click on one comes back here.
    let remote_notices = running.environments().map(|manager| {
        let proxy = Mutex::new(proxy.clone());
        crate::notifications::Remote {
            manager,
            on_click: Arc::new(move |env, open| {
                let _ = proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::NoticeClicked(env, open));
            }),
        }
    });
    if desktop_services {
        crate::notifications::start(delivery.clone(), remote_notices, rt.handle());
    }
    let rt_handle = rt.handle().clone();
    // Pop-out windows are kept per workspace: the one active now picks the set that comes back at launch, and a switch
    // later swaps the sets.
    let launch_workspace = running.current_workspace();
    rt.spawn(watch_workspace(delivery.events(), proxy.clone()));
    // Memory pressure is sampled on a runtime worker; the main thread wakes only for a settled change.
    rt.spawn(watch_memory_pressure(sink.clone(), proxy.clone()));
    // The page engines learn when Mini comes to the front or leaves it, and get a warm start after launch.
    let engines = running.engines();
    let mut foreground = crate::engine_warmup::Foreground::default();
    let mut stage = crate::engine_warmup::WindowStage::default();

    let mut finisher = Finisher { running: Some(running), rt: rt.handle().clone(), profile: profile.clone(), done: false, quit_at: None };
    let mut wakes = WakeCount::new(Instant::now());
    let mut last_normal = saved;
    let mut dirty = false;
    let mut menu = crate::platform::SystemMenu::default();
    let mut magnet_state = magnet::Tracker::default();
    let mut pending_sends = PendingSends::default();
    let mut unsaved = Unsaved::default();
    let mut shortcuts: Option<crate::shortcuts::Shortcuts> = None;
    let mut next_tick = Instant::now() + TICK;
    // Fledge: a standalone app was seen open in this run (the engine may end once the last one closes).
    let mut seen_standalone = false;
    // Started for a standalone app: the pop-outs of the last quit come back with the first window of Mini's, not before.
    let mut restore_later = for_own_apps;
    event_loop.run_return(|event, target, control_flow| {
        *control_flow = ControlFlow::Wait;
        let mut exit = false;
        match event {
            Event::NewEvents(StartCause::Init) => {
                #[cfg(target_os = "linux")]
                {
                    let proxy = proxy.clone();
                    crate::gtk_appearance::on_accent_change(move || {
                        let _ = proxy.send_event(UserEvent::DisplayOptions);
                    });
                }
                if desktop_services {
                    menu.install(&proxy, &opts);
                }
                native.sync_background_snapshot(bgrt.snapshot());
                native.sync_island(target);
                if desktop_services {
                    let s = shortcuts.get_or_insert_with(|| session_shortcuts(&proxy, &capabilities));
                    let palette_accel = if mini_host::os::Os::current().is_mac() { "Super+Shift+KeyK" } else { "Control+Shift+KeyK" };
                    s.register("palette", palette_accel);
                }
                native.resize_main();
                // The pop-outs that were open in this workspace at the last quit come back.
                let reopen = finisher.running.as_ref().is_some_and(|host| host.reopen_windows_and_tabs());
                if let Some(ws) = &launch_workspace {
                    native.set_pop_workspace(target, ws, reopen);
                }
                if !restore_later {
                    native.restore_pops(target, reopen);
                }
                // The main window (on local until then) goes back to its remembered environment in the background.
                native.start_main_restore();
                // The installed apps are scanned in the background now, so the first palette already lists them.
                if desktop_services {
                    native.refresh_system_apps(true);
                }
                // The default engine's personal browser is started a few seconds from now, off the startup path, so the
                // first page skips the cold start. Not for a background launch (no window to open pages in) and not
                // under memory pressure or in Low Power Mode (checked when the time comes).
                if desktop_services && crate::engine_warmup::should_prewarm(native.main_visible(), crate::memory_pressure::PressureLevel::Normal, false) {
                    let engines = mini_host::engines::WebviewRouter(engines.0.clone());
                    rt_handle.spawn(async move {
                        tokio::time::sleep(crate::engine_warmup::PREWARM_AFTER).await;
                        crate::engine_warmup::prewarm(engines).await;
                    });
                }
            }
            // Focus changes within one batch of events are settled here (see `engine_warmup::Foreground`).
            Event::MainEventsCleared => {
                if let Some(fg) = foreground.settle() {
                    engines.set_foreground(fg);
                }
            }
            // The inspector window needs the event loop target to be created.
            Event::UserEvent(UserEvent::Native(NativeCmd::OpenInspectorWindow { url, title, page_id, origin_window }, reply)) => {
                let _ = reply.send(native.open_inspector(target, &url, &title, page_id, origin_window));
            }
            Event::UserEvent(UserEvent::Native(cmd, reply)) => native.exec(cmd, reply),
            // Every shell message, from the page that sent it: dropped unless that page is the one its window shows
            // now; another computer's shell gets the reduced bridge, judged with the environment it was built for
            // (`ipc::admit`). A refused message does nothing and is logged once per window and kind.
            Event::UserEvent(UserEvent::Shell(sender, msg)) => match ipc::admit(&sender, msg, native.bridges(), native.primary()) {
                ipc::Verdict::Stale => tracing::debug!(window = %sender.window(), "dropped a message from a page its window no longer shows"),
                ipc::Verdict::Refused(kind) => native.refuse_remote(sender.window(), kind),
                ipc::Verdict::Run(msg) => {
                    let win = sender.window().to_string();
                    match msg {
                        ShellIpc::OpenExternal(_) | ShellIpc::LaunchSystemApp { .. } | ShellIpc::Shortcut(_) if !desktop_services => {}
                        ShellIpc::OpenExternal(url) => {
                            if let Err(e) = ipc::open_external(&url) {
                                tracing::debug!("could not open a link: {}", e.message);
                            }
                        }
                        ShellIpc::Occlude { on, lift, backdrop, region } => native.occlude(&win, on, lift, backdrop, region),
                        ShellIpc::OcclusionPainted { seq } => native.occlusion_painted(&win, seq),
                        ShellIpc::OverlayRects { seq, region } => native.overlay_region(&win, seq, region),
                        ShellIpc::Viewport { w, h } => native.set_viewport(&win, w, h),
                        ShellIpc::Glass(g) => native.glass(&win, g),
                        ShellIpc::PageKeys(keys) => native.set_page_keys(&win, keys),
                        ShellIpc::Window(WindowOp::FirstPaint) => {
                            #[cfg(target_os = "macos")]
                            let held = match opening.as_mut() {
                                Some(o) if win == crate::registry::MAIN_WINDOW && o.holds_reveal() => {
                                    o.painted(Instant::now());
                                    true
                                }
                                _ => false,
                            };
                            #[cfg(not(target_os = "macos"))]
                            let held = false;
                            if win == crate::registry::MAIN_WINDOW && !held {
                                if let Some((window, r)) = reveal.take() {
                                    reveal_main(&window, &r, crate::window_state::RevealCause::FirstPaint, &since);
                                }
                            }
                        }
                        ShellIpc::Window(WindowOp::Appearance(a)) => native.set_appearance(&win, a),
                        ShellIpc::Window(WindowOp::ForceGlass(on)) => native.set_forced_glass(on),
                        // The live web view takes the new ground; only the main window's is the next start's first frame.
                        ShellIpc::Window(WindowOp::Ground(ground)) => {
                            native.set_ground(&win, ground);
                            if win == crate::registry::MAIN_WINDOW {
                                ground.save_with(&profile, native.saver());
                            }
                        }
                        ShellIpc::Window(WindowOp::Backdrop(choice)) => native.backdrop(&win, choice, &profile),
                        // Unfold's switch, the motion setting and the theme's warm colour, for the next start's opening.
                        ShellIpc::Window(WindowOp::Unfold(pref)) => {
                            if win == crate::registry::MAIN_WINDOW {
                                pref.save_with(&profile, native.saver());
                                native.set_unfold(pref);
                                bgrt.set_motion(pref);
                            }
                        }
                        // The same, and play the opening now (the switch was just turned on): on macOS from the Dock
                        // over the desktop; where that cannot run, the page plays its own.
                        ShellIpc::Window(WindowOp::UnfoldPlay(pref)) => {
                            if win == crate::registry::MAIN_WINDOW {
                                pref.save_with(&profile, native.saver());
                                native.set_unfold(pref);
                                bgrt.set_motion(pref);
                                #[cfg(target_os = "macos")]
                                let flew = opening.is_none()
                                    && native.window_rc(&win).is_some_and(|w| match crate::unfold_dock_mac::Overlay::replay(&profile, pref, &w) {
                                        Some(o) => {
                                            opening = Some(o);
                                            replayed = Some(w);
                                            true
                                        }
                                        None => false,
                                    });
                                #[cfg(not(target_os = "macos"))]
                                let flew = false;
                                if !flew {
                                    native.run_in_shell_of(&win, "window.__MINI_UNFOLD__ && window.__MINI_UNFOLD__();");
                                }
                            }
                        }
                        // A pop-out closes alone, with its view and its pages (the main window's close is handled where the message arrives).
                        ShellIpc::Window(WindowOp::Close) => {
                            if native.is_aux(&win) {
                                native.hide_aux(&win);
                            } else if close_pop_window(&mut native, &mut bgrt, &proxy, &delivery, &win).is_some() {
                                window_gone(&native, &mut magnet_state, &mut pending_sends, &win);
                            }
                        }
                        // Never quits between closing the pop-out and showing the main window: the main window comes first.
                        ShellIpc::Window(WindowOp::MoveBack) => {
                            if let Some(closed) = native.close_pop(&win) {
                                window_gone(&native, &mut magnet_state, &mut pending_sends, &win);
                                magnet_state.note_programmatic(MAIN_WINDOW, Instant::now());
                                native.focus_main();
                                native.restore_main_size();
                                native.run_in_shell(&scripts::pop_back_script(&json!({ "appId": closed.app_id, "viewId": closed.view_id, "params": closed.params })));
                                native.push_windows(None);
                                crate::notifications::report_windows(&delivery, true, native.pop_count(), true);
                            }
                        }
                        ShellIpc::Window(WindowOp::ShowMain) => {
                            native.focus_main();
                            crate::notifications::report_windows(&delivery, true, native.pop_count(), true);
                        }
                        ShellIpc::Window(WindowOp::Stage(op)) => {
                            magnet_state.note_programmatic(&win, Instant::now());
                            native.stage(&win, op);
                            if win == MAIN_WINDOW {
                                dirty = true;
                            } else {
                                native.window_changed(&win);
                            }
                        }
                        ShellIpc::Window(WindowOp::Grow { edge, by }) => {
                            magnet_state.note_programmatic(&win, Instant::now());
                            native.grow(&win, edge, by);
                        }
                        ShellIpc::RuntimeViews(views) => {
                            if native.set_views(&win, views) {
                                native.push_windows(None);
                            }
                        }
                        ShellIpc::RuntimeSend(send) => {
                            let check = check_move(native.window_environment(&win), native.window_environment(&send.to));
                            if send.to == win {
                                send_failed(&native, &win, &send.nonce, "Those views are already in this window.");
                            } else if check == Move::Closed {
                                send_failed(&native, &win, &send.nonce, "That window was closed.");
                            } else if check == Move::OtherEnvironment {
                                tracing::debug!(window = %win, to = %send.to, "refused to move views to a window on another environment");
                                send_failed(&native, &win, &send.nonce, "That window shows another environment.");
                            } else if !pending_sends.add(&send.nonce, &win, &send.to, send.views.len(), Instant::now()) {
                                send_failed(&native, &win, &send.nonce, "Mini is still moving other views. Try again in a moment.");
                            } else {
                                // A hidden main window is shown before it is asked to take anything.
                                if send.to == MAIN_WINDOW && !native.main_visible() {
                                    magnet_state.note_programmatic(MAIN_WINDOW, Instant::now());
                                    native.focus_main();
                                    native.restore_main_size();
                                    crate::notifications::report_windows(&delivery, true, native.pop_count(), true);
                                }
                                native.run_in_shell_of(&send.to, &scripts::runtime_absorb_script(&json!({ "from": win, "edge": send.edge.as_str(), "nonce": send.nonce, "views": send.views })));
                            }
                        }
                        ShellIpc::RuntimeAbsorbed { nonce, accepted, reason } => {
                            // Only the window the views went to may answer; a late or stray answer is ignored.
                            if let Some(done) = pending_sends.answer(&nonce, &win, &accepted, Instant::now()) {
                                let mut msg = json!({ "nonce": nonce, "accepted": done.accepted });
                                if let Some(reason) = reason {
                                    msg["reason"] = json!(reason);
                                }
                                // The source applies these indexes to its current layout and closes itself if the merge emptied it.
                                native.run_in_shell_of(&done.from, &scripts::runtime_sent_script(&msg));
                                if !done.accepted.is_empty() {
                                    native.focus_window(&done.to);
                                    if done.to == MAIN_WINDOW {
                                        magnet_state.note_programmatic(MAIN_WINDOW, Instant::now());
                                        native.restore_main_size();
                                    }
                                }
                                crate::notifications::report_windows(&delivery, native.main_visible(), native.pop_count(), !done.accepted.is_empty());
                            }
                        }
                        ShellIpc::RuntimeFocus { window_id } => {
                            if native.focus_window(&window_id) {
                                crate::notifications::report_windows(&delivery, native.main_visible(), native.pop_count(), true);
                            }
                        }
                        // A tab pressed in one window's sidebar whose page another window holds: that window puts it in front.
                        ShellIpc::RuntimeShowTab { window_id, id } => {
                            if window_id != win && check_move(native.window_environment(&win), native.window_environment(&window_id)) == Move::Allowed {
                                native.run_in_shell_of(&window_id, &scripts::runtime_show_tab_script(&json!({ "id": id })));
                            }
                        }
                        // "Attach here": the other window sends everything it holds with the normal send protocol.
                        ShellIpc::RuntimePull { window_id, edge } => match check_move(native.window_environment(&window_id), native.window_environment(&win)) {
                            Move::Allowed if window_id != win => {
                                native.run_in_shell_of(&window_id, &scripts::runtime_send_all_script(&json!({ "to": win, "edge": edge.as_str() })));
                            }
                            Move::OtherEnvironment => tracing::debug!(window = %win, from = %window_id, "refused to pull views from a window on another environment"),
                            _ => {}
                        },
                        ShellIpc::ViewClosed { view_instance } => {
                            native.close_pages_for_instance(&view_instance);
                            if let Some(event) = view_closed_event(&view_instance) {
                                sink.emit(event);
                            }
                        }
                        ShellIpc::AppStopped { app_id } => native.close_pages_for_app(&app_id),
                        ShellIpc::WebviewBounds { id, view_instance, bounds, corners, phase } => {
                            if id.starts_with("cef_") {
                                let wb = native.to_window_bounds(&win, bounds);
                                // The radius is in the shell's pixels, as the bounds were.
                                cef_views.set_bounds_from_ipc(&id, wb, corners.unwrap_or_default().scaled(wb.2 / bounds.w), phase);
                                native.cef_pages_changed();
                                #[cfg(target_os = "macos")]
                                if let crate::ipc::PagePlacement::Preflight(ticket) = phase {
                                    let tx = proxy.clone();
                                    let window = win.clone();
                                    cef_views.on_prepared(&id, move || {
                                        let _ = tx.send_event(UserEvent::CefPrepared(window, ticket));
                                    });
                                } else if phase == crate::ipc::PagePlacement::Prepare {
                                    if let Some(ticket) = cef_views.prepare_reveal(&id, wb) {
                                        let tx = proxy.clone();
                                        native.after_shell_update(&win, move || {
                                            let cmd = crate::cef_surface::CefUiCmd::ShellPainted { id: id.clone(), ticket };
                                            let _ = tx.send_event(UserEvent::CefCmd(cmd));
                                        });
                                    }
                                }
                            } else {
                                native.place_from_ipc(&win, &id, &view_instance, bounds, corners);
                            }
                        }
                        ShellIpc::WebviewSlide { from_x, to_x, duration_ms, hold } => native.slide_pages_in_window(&win, from_x, to_x, duration_ms, hold),
                        ShellIpc::Window(WindowOp::Title(t)) => native.set_window_title(&win, &t),
                        ShellIpc::Window(WindowOp::Unsaved(on)) => unsaved.set(&win, on),
                        ShellIpc::Window(WindowOp::Float(on)) => native.set_pop_float(&win, on),
                        ShellIpc::Window(WindowOp::Fit(h)) => native.fit_piece(target, &win, h),
                        ShellIpc::Window(WindowOp::FullScreen(on)) => native.set_full_screen(&win, on),
                        ShellIpc::Window(WindowOp::PageKeyboard(instance)) => native.focus_page_of(&win, &instance),
                        ShellIpc::Windows => {
                            native.push_windows(Some(&win));
                            // A shell that has just loaded (or reloaded in full screen) learns the window's state too.
                            native.push_full_screen(&win, true);
                            // ...and whether it is key: it may have loaded in a window shown without focus.
                            native.push_window_key_now(&win);
                            #[cfg(target_os = "linux")]
                            native.push_desktop_accent(&win);
                        }
                        // System-wide shortcuts belong to the main window's shell (the voice island lives there).
                        ShellIpc::Shortcut(_) if win != MAIN_WINDOW => tracing::debug!("a pop-out asked for a system-wide shortcut"),
                        ShellIpc::Shortcut(op) => {
                            let s = shortcuts.get_or_insert_with(|| session_shortcuts(&proxy, &capabilities));
                            match op {
                                ipc::ShortcutIpc::Register { name, accelerator } => {
                                    // The shell learns first whether this session can do it at all (it toasts once if not).
                                    native.run_in_shell_of(&win, &scripts::global_shortcuts_script(&s.support().json()));
                                    s.register(&name, &accelerator);
                                }
                                ipc::ShortcutIpc::Unregister { name } => s.unregister(&name),
                            }
                        }
                        ShellIpc::OpenWindow(req) => {
                            // Any shell window may ask; the new window is placed beside the one that did.
                            let outcome = native.open_window(target, &req, &win);
                            // Placed beside the window that asked: near it, but nobody dragged it there.
                            if let Ok(o) = &outcome {
                                magnet_state.note_programmatic(&o.window_id, Instant::now());
                            }
                            if outcome.as_ref().is_ok_and(|o| !o.reused) {
                                native.push_windows(None);
                            }
                            let reply = match outcome {
                                // A handoff to a live pop-out: native answers once that window's shell accepted or refused it.
                                Ok(o) if o.answer_later => None,
                                Ok(o) => Some(json!({ "nonce": req.nonce, "ok": true, "windowId": o.window_id, "reused": o.reused })),
                                Err(error) => {
                                    tracing::debug!(app = %req.app_id, view = %req.view_id, "no new window: {error}");
                                    Some(json!({ "nonce": req.nonce, "ok": false, "error": error }))
                                }
                            };
                            if let Some(reply) = reply {
                                native.run_in_shell_of(&win, &scripts::window_result_script(&reply));
                            }
                        }
                        ShellIpc::PaletteClose => native.hide_palette(),
                        ShellIpc::PaletteReady => native.push_palette_state(),
                        ShellIpc::PaletteDispatch { payload } => {
                            // Something the main window does unseen: the person stays in the program they are in, and the
                            // palette says how it went and closes itself. Anything else brings Mini forward.
                            if !palette_pick_stays(&payload, native.has_window(MAIN_WINDOW)) {
                                native.hide_palette();
                                bgrt.open(&native, target);
                            }
                            native.run_in_shell(&scripts::palette_dispatch_script(&payload));
                        }
                        // The glance relay: only the main window publishes and answers, only a presenter asks (crate::glance).
                        ShellIpc::Glance { model } if win == MAIN_WINDOW => {
                            if !native.accept_glance(model) {
                                tracing::debug!("the shell published a glance model that was refused");
                            }
                            bgrt.set_glance(native.glance_mark(), native.glance_working());
                            if desktop_services {
                                menu.update_badge(|| native.glance_badge());
                            }
                            native.sync_island(target);
                        }
                        ShellIpc::GlanceAct { id, act } if native.is_glance_presenter(&win) => {
                            // Going somewhere in Mini: the popover closes and the main window comes forward, then the shell navigates.
                            if act.get("kind").and_then(|k| k.as_str()) == Some("open") {
                                native.hide_menubar();
                                bgrt.open(&native, target);
                            }
                            if native.has_window(MAIN_WINDOW) {
                                native.run_in_shell(&scripts::glance_dispatch_script(&win, &id, &act));
                            } else {
                                native.run_in_glance_presenter(&win, &scripts::glance_result_script(&id, false, Some("Mini is not open")));
                            }
                        }
                        ShellIpc::GlanceResult { to, id, ok, message } if win == MAIN_WINDOW => {
                            native.run_in_glance_presenter(&to, &scripts::glance_result_script(&id, ok, message.as_deref()));
                        }
                        ShellIpc::Glance { .. } | ShellIpc::GlanceAct { .. } | ShellIpc::GlanceResult { .. } => {
                            tracing::debug!(%win, "a glance message from a window that may not send it");
                        }
                        ShellIpc::MenubarClose => native.put_back_menubar(),
                        ShellIpc::MenubarDrag if win == MENUBAR_WINDOW => native.drag_menubar(target),
                        ShellIpc::MenubarKeep if win == MENUBAR_WINDOW => native.keep_menubar(),
                        ShellIpc::MenubarHold { on } if win == MENUBAR_WINDOW => native.hold_menubar(on),
                        ShellIpc::MenubarAsking { on } if win == MENUBAR_WINDOW => native.menubar_asking(on),
                        ShellIpc::MenubarMicSettings if win == MENUBAR_WINDOW => {
                            native.hide_menubar();
                            crate::screen_picture::open_microphone_settings();
                        }
                        ShellIpc::MenubarUnfolding if win == MENUBAR_WINDOW => native.unveil_menubar(),
                        ShellIpc::MenubarUnfolded if win == MENUBAR_WINDOW => native.menubar_unfolded(),
                        ShellIpc::MenubarFolding if win == MENUBAR_WINDOW => native.menubar_folding(),
                        ShellIpc::MenubarFolded if win == MENUBAR_WINDOW => native.menubar_folded(),
                        ShellIpc::MenubarDrag | ShellIpc::MenubarKeep | ShellIpc::MenubarHold { .. } | ShellIpc::MenubarAsking { .. } | ShellIpc::MenubarMicSettings | ShellIpc::MenubarUnfolding | ShellIpc::MenubarUnfolded | ShellIpc::MenubarFolding | ShellIpc::MenubarFolded => tracing::debug!(%win, "a menu bar message from a window that is not the menu bar's"),
                        ShellIpc::MenubarToggle => {
                            if native.toggle_menubar(target, MenubarAsk::Key(bgrt.icon_rect())) {
                                bgrt.icon_opened();
                            }
                        }
                        ShellIpc::MenubarReady => native.push_menubar_state(),
                        ShellIpc::MenubarSize { height } if win == crate::native::MENUBAR_WINDOW => native.size_menubar(target, height),
                        ShellIpc::MenubarSize { .. } => tracing::debug!(%win, "a menu bar size from a window that is not the menu bar's"),
                        // Only the menu bar window may ask for a picture of the screen, one press at a time.
                        ShellIpc::MenubarPicture { want } if win == crate::native::MENUBAR_WINDOW => {
                            use crate::screen_picture::{self as picture, Outcome};
                            if !native.pictures_offered().contains(&want) {
                                native.answer_picture(want, &Outcome::Failed);
                            } else if !picture::ask_permission() {
                                native.answer_picture(want, &Outcome::NotAllowed);
                            } else if let Some(screen) = native.step_aside(target) {
                                let tx = proxy.clone();
                                picture::take(want, screen, move |outcome| {
                                    let _ = tx.send_event(UserEvent::ScreenPicture(want, outcome));
                                });
                            }
                        }
                        ShellIpc::MenubarPictureSettings if win == crate::native::MENUBAR_WINDOW => {
                            native.hide_menubar();
                            crate::screen_picture::open_permission_settings();
                        }
                        // Labs is the main window's to speak for.
                        ShellIpc::MenubarPictureLab { on } if win == crate::registry::MAIN_WINDOW => native.set_picture_lab(on),
                        ShellIpc::MenubarPictureLab { .. } => tracing::debug!(%win, "the switch for screen pictures from a window that is not the main one"),
                        ShellIpc::MenubarFiles if win == crate::native::MENUBAR_WINDOW => {
                            if native.step_aside(target).is_some() {
                                let tx = proxy.clone();
                                crate::picker::pick_alone(Box::new(move |paths| {
                                    // Read off the main thread: a file may be on a slow disk or a network drive.
                                    std::thread::spawn(move || {
                                        for answer in crate::menubar_files::answers(&paths) {
                                            let _ = tx.send_event(UserEvent::MenubarFiles(answer));
                                        }
                                    });
                                }));
                            }
                        }
                        ShellIpc::FolderPick { id } => {
                            let tx = proxy.clone();
                            let (from, asked) = (sender.clone(), id.clone());
                            let done: crate::picker::Done = Box::new(move |paths| {
                                let path = paths.first().and_then(|p| p.to_str()).map(str::to_string);
                                let _ = tx.send_event(UserEvent::FolderPicked { from, id: asked, path });
                            });
                            // No dialog in a rehearsal, nor for a window that has no page of Mini's: the answer is the same as Cancel.
                            if !desktop_services || !native.pick_folder(&win, done) {
                                native.run_in_shell_of(&win, &scripts::folder_picked_script(&id, None));
                            }
                        }
                        ShellIpc::MenubarPicture { .. } | ShellIpc::MenubarPictureSettings | ShellIpc::MenubarFiles => tracing::debug!(%win, "a picture or files asked for by a window that is not the menu bar's"),
                        // Only the island's own page shapes the island.
                        ShellIpc::IslandReady if win == crate::native::ISLAND_WINDOW => native.push_island_state(),
                        ShellIpc::IslandExpand { expanded } if win == crate::native::ISLAND_WINDOW => native.set_island_expanded(expanded),
                        ShellIpc::IslandReady | ShellIpc::IslandExpand { .. } => tracing::debug!(%win, "an island message from a window that is not the island"),
                        // Only the main window has the sidebar a live card comes from.
                        ShellIpc::LiveCardOpen { size, held, back } if win == crate::registry::MAIN_WINDOW => native.open_live_card(target, size, held, back),
                        ShellIpc::LiveCardCarry if win == crate::registry::MAIN_WINDOW => native.carry_live_card(target),
                        ShellIpc::LiveCardDrop if win == crate::registry::MAIN_WINDOW => native.drop_live_card(target),
                        ShellIpc::LiveCardClose if win == crate::registry::MAIN_WINDOW => native.close_live_card(),
                        ShellIpc::LiveCardOpen { .. } | ShellIpc::LiveCardCarry | ShellIpc::LiveCardDrop | ShellIpc::LiveCardClose => tracing::debug!(%win, "a live card message from a window that is not the main one"),
                        ShellIpc::MenubarAction { op, params } => {
                            // A switch changes in place; everything else goes somewhere, so the popover gets out of the way.
                            if !matches!(op.as_str(), "pause" | "resume") {
                                native.hide_menubar();
                            }
                            match op.as_str() {
                                "open" => bgrt.open(&native, target),
                                "settings" => {
                                    bgrt.open(&native, target);
                                    sink.emit(HostEvent::new("view.open", json!({ "appId": "core", "viewId": "settings", "slot": "pane" })));
                                }
                                "running" => {
                                    bgrt.open(&native, target);
                                    sink.emit(HostEvent::new("view.open", json!({ "appId": "core", "viewId": "settings", "slot": "pane", "params": { "section": "running" } })));
                                }
                                "openApp" => {
                                    if let Some(app_id) = params.as_ref().and_then(|p| p.get("appId")).and_then(|v| v.as_str()) {
                                        bgrt.open(&native, target);
                                        sink.emit(HostEvent::new("view.open", json!({ "appId": app_id, "viewId": "main", "slot": "pane" })));
                                    }
                                }
                                "voice" => {
                                    bgrt.open(&native, target);
                                    native.run_in_shell(&scripts::shell_command_script("voice"));
                                }
                                "palette" => native.toggle_palette(target),
                                "pause" => {
                                    let bg = bg_handle.clone();
                                    rt_handle.spawn(async move {
                                        bg.pause(background::PAUSE_MINUTES).await;
                                    });
                                }
                                "resume" => bg_handle.resume(),
                                "quit" => {
                                    let _ = proxy.send_event(UserEvent::UserQuit);
                                }
                                _ => {}
                            }
                        }
                        ShellIpc::WindowTile { op } => {
                            native.hide_palette();
                            if native.tile_active_window(op, target).as_deref() == Some(MAIN_WINDOW) {
                                dirty = true;
                            }
                        }
                        ShellIpc::SystemAppIcons => native.send_system_app_icons(&win),
                        ShellIpc::LaunchSystemApp { path } => {
                            native.hide_palette();
                            // The person picked this app by its name, so the failure names it the same way; with
                            // no name the shell says "that app" in its own words.
                            let name = crate::sysapps::display_name(&path);
                            let tx = proxy.clone();
                            let failed_name = name.clone();
                            let on_failed = move || {
                                let _ = tx.send_event(UserEvent::SystemAppFailed(failed_name));
                            };
                            if let Err(e) = crate::sysapps::launch_app(&path, on_failed) {
                                tracing::warn!("could not launch application: {}", e.message);
                                native.run_in_shell(&scripts::system_app_failed_script(&name));
                            }
                        }
                        ShellIpc::ClipboardClear => native.clear_clipboard(),
                        // Opening starts a link and an endpoint: off the main thread, answered by `EnvironmentOpened`.
                        // A switch that changes what the main window remembers is saved at the next tick, not only on a move.
                        ShellIpc::EnvironmentSwitch { id } => {
                            let before = native.main_environment();
                            native.switch_environment(&win, &id);
                            dirty |= native.main_environment() != before;
                        }
                        ShellIpc::AppMenuSync { title, items } => menu.update(&title, &items),
                        _ => {}
                    }
                }
            },
            Event::UserEvent(UserEvent::Note(note)) => native.note(note),
            Event::UserEvent(UserEvent::EnvironmentOpened(win, ticket, opened)) => {
                let before = native.main_environment();
                native.environment_opened(&win, ticket, opened);
                dirty |= native.main_environment() != before;
            }
            // A remote notice goes only to its environment; opening that environment is off the main thread.
            Event::UserEvent(UserEvent::NoticeClicked(env, open)) => {
                if let crate::binding::NoticeClick::Open(manager) = native.notice_clicked(target, &env, &open) {
                    let proxy = proxy.clone();
                    rt_handle.spawn(async move {
                        let opened = manager.open(&env).await;
                        let _ = proxy.send_event(UserEvent::NoticeOpened(open, opened));
                    });
                }
            }
            Event::UserEvent(UserEvent::NoticeOpened(open, opened)) => native.notice_opened(target, &open, opened),
            Event::UserEvent(UserEvent::Shortcut(note)) => {
                use crate::shortcuts::Note;
                match note {
                    Note::Fired { name, down } => {
                        if let Some(phase) = shortcuts.as_ref().and_then(|s| s.fire(&name, down)) {
                            if name == "palette" {
                                if phase == "down" {
                                    match palette_key_route(native.palette_shown(), native.key_app_window()) {
                                        PaletteKey::Floating => native.toggle_palette(target),
                                        PaletteKey::WindowBar(win) => native.run_in_shell_of(&win, &scripts::shell_command_script("windowBar")),
                                    }
                                }
                            } else if name == MENUBAR_WINDOW {
                                // Handled here, so it answers while the main window is hidden and from any app.
                                if phase == "down" && native.toggle_menubar(target, MenubarAsk::Key(bgrt.icon_rect())) {
                                    bgrt.icon_opened();
                                }
                            } else {
                                native.run_in_shell(&scripts::shortcut_script(&name, phase));
                            }
                        }
                    }
                    Note::Result(r) => {
                        if r.get("name").and_then(|v| v.as_str()) == Some("palette") {
                            if r.get("ok").and_then(|v| v.as_bool()) == Some(false) {
                                tracing::debug!(reason = ?r.get("reason"), "global palette shortcut unavailable");
                            }
                        } else {
                            native.run_in_shell(&scripts::shortcut_result_script(&r));
                        }
                    }
                    Note::Status(st) => {
                        capabilities.set_shortcuts(st.supported);
                        if let Some(s) = shortcuts.as_mut() {
                            s.set_support(st.clone());
                        }
                        native.run_in_shell(&scripts::global_shortcuts_script(&st.json()));
                    }
                }
            }
            Event::UserEvent(UserEvent::Probe(Probe::ShellEval(win, script, tx))) => native.eval_shell_in(&win, &script, Box::new(move |r| {
                let _ = tx.send(r);
            })),
            Event::UserEvent(UserEvent::Probe(Probe::Windows(tx))) => {
                let _ = tx.send(native.windows_json());
            }
            Event::UserEvent(UserEvent::Probe(Probe::Frames(tx))) => {
                let _ = tx.send(native.frames());
            }
            Event::UserEvent(UserEvent::Probe(Probe::ShellInput(win, events, tx))) => {
                let _ = tx.send(native.input_shell_in(&win, &events));
            }
            Event::UserEvent(UserEvent::Probe(Probe::ShellCapture(win, tx))) => native.capture_shell_in(&win, Box::new(move |r| {
                let _ = tx.send(r);
            })),
            Event::UserEvent(UserEvent::Menu(action)) => {
                let win = native.primary().unwrap_or(MAIN_WINDOW).to_string();
                match action {
                    MenuAction::Settings => {
                        native.focus_main();
                        sink.emit(HostEvent::new("view.open", json!({ "appId": "core", "viewId": "settings", "slot": "pane" })));
                    }
                    MenuAction::ToggleSidebar => native.run_in_shell_of(&win, &scripts::shell_command_script("toggleSidebar")),
                    MenuAction::Inspect => native.inspect_focused(),
                    MenuAction::Reload => native.run_in_shell_of(&win, &scripts::shell_command_script("reloadView")),
                    MenuAction::AllApps => {
                        native.focus_main();
                        native.run_in_shell(&scripts::shell_command_script("openLauncher"));
                    }
                    MenuAction::TogglePalette => native.run_in_shell_of(&win, &scripts::shell_command_script("togglePalette")),
                    MenuAction::PaletteGlobal => native.toggle_palette(target),
                    MenuAction::CloseView => native.run_in_shell_of(&win, &scripts::shell_command_script("closeView")),
                    MenuAction::CloseWindow => native.run_in_shell_of(&win, &scripts::shell_command_script("closeWindow")),
                    MenuAction::Lock => {
                        native.focus_main();
                        native.run_in_shell(&scripts::shell_command_script("lockMini"));
                    }
                    MenuAction::ToggleSkin => native.run_in_shell_of(&win, &scripts::shell_command_script("toggleSkin")),
                    MenuAction::OpenWindows => native.run_in_shell_of(&win, &scripts::shell_command_script("openWindows")),
                    MenuAction::EditLayout => {
                        // Editing happens in the main window (pop-outs only show the saved layout).
                        native.focus_main();
                        native.run_in_shell(&scripts::shell_command_script("layoutEdit.toggle"));
                    }
                    MenuAction::QuickStyle => native.run_in_shell_of(&win, &scripts::shell_command_script("quickStyle.toggle")),
                    MenuAction::ShowMain => bgrt.open(&native, target),
                    MenuAction::Shortcuts => {
                        native.focus_main();
                        native.run_in_shell(&scripts::shell_command_script("openShortcuts"));
                    }
                    MenuAction::Diagnostics => {
                        native.focus_main();
                        sink.emit(HostEvent::new("view.open", json!({ "appId": "core", "viewId": "settings", "slot": "pane", "params": { "section": "diagnostics" } })));
                    }
                    MenuAction::CheckUpdates => {
                        native.focus_main();
                        native.run_in_shell(&scripts::shell_command_script("checkForUpdates"));
                    }
                    MenuAction::LayoutMode(cols) => native.run_in_shell_of(&win, &scripts::shell_command_script(&format!("layoutColumns.{cols}"))),
                    MenuAction::Tile(op) => {
                        if native.tile_active_window(op, target).as_deref() == Some(MAIN_WINDOW) {
                            dirty = true;
                        }
                    }
                    MenuAction::AppCommand(id) => {
                        if matches!(id.as_str(), "browser.newTab" | "browser.newPrivateTab" | "browser.focusAddress" | "browser.find") {
                            native.focus_shell_of(&win);
                        }
                        native.run_in_shell_of(&win, &scripts::app_menu_command_script(&id));
                    }
                }
            }
            // The main window's close button (or Quit) ends the app; a pop-out's closes just that window.
            Event::WindowEvent { window_id, event: WindowEvent::CloseRequested, .. } if native.window_id_of(window_id).is_some_and(|id| id != MAIN_WINDOW) => {
                if let Some(id) = native.window_id_of(window_id).map(str::to_string) {
                    if native.is_inspector(&id) {
                        native.close_inspector(&id);
                    } else if native.is_aux(&id) {
                        native.hide_aux(&id);
                    } else if !may_close(&native, &mut unsaved, &id) {
                        // Its shell asks, and closes the window on the person's press.
                    } else if close_pop_window(&mut native, &mut bgrt, &proxy, &delivery, &id).is_some() {
                        window_gone(&native, &mut magnet_state, &mut pending_sends, &id);
                    }
                }
            }
            // The main window's close: quit, or (background Mini on, icon up) hide it and keep running.
            Event::UserEvent(UserEvent::CloseMain) => {
                match bgrt.close_main(&mut native) {
                    CloseDecision::Quit => {
                        let _ = proxy.send_event(UserEvent::Quit);
                    }
                    // Hidden: it can no longer be attached to, or take views.
                    _ => window_gone(&native, &mut magnet_state, &mut pending_sends, MAIN_WINDOW),
                }
                crate::notifications::report_windows(&delivery, native.main_visible(), native.pop_count(), false);
            }
            Event::WindowEvent { window_id, event: WindowEvent::CloseRequested, .. } if native.window_id_of(window_id) == Some(MAIN_WINDOW) && !may_close(&native, &mut unsaved, MAIN_WINDOW) => {}
            Event::WindowEvent { window_id, event: WindowEvent::CloseRequested, .. } if native.window_id_of(window_id) == Some(MAIN_WINDOW) => {
                match bgrt.close_main(&mut native) {
                    CloseDecision::Quit => {
                        let _ = proxy.send_event(UserEvent::Quit);
                    }
                    // Hidden: it can no longer be attached to, or take views.
                    _ => window_gone(&native, &mut magnet_state, &mut pending_sends, MAIN_WINDOW),
                }
                crate::notifications::report_windows(&delivery, native.main_visible(), native.pop_count(), false);
            }
            // The person quit Mini: it ends, or, while standalone apps use its engine, it steps back. Its pop-outs close the
            // way their close buttons close them, the main window hides (its place saved as a quit saves it), the Dock icon
            // goes, and the engine stays until the last standalone app has closed.
            Event::UserEvent(UserEvent::UserQuit) if !may_quit(&native, &mut unsaved) => {}
            Event::UserEvent(UserEvent::UserQuit) => {
                let standalone = bgrt.standalone();
                match background::user_quit(standalone) {
                    UserQuit::Quit => {
                        let _ = proxy.send_event(UserEvent::Quit);
                    }
                    UserQuit::StepBack => {
                        tracing::info!(standalone, "Mini was quit while standalone apps use it: its windows go, its engine stays");
                        seen_standalone = true;
                        bgrt.step_back();
                        native.hide_palette();
                        for id in native.pop_ids() {
                            if close_pop_window(&mut native, &mut bgrt, &proxy, &delivery, &id).is_some() {
                                window_gone(&native, &mut magnet_state, &mut pending_sends, &id);
                            }
                        }
                        last_normal = native.main_state(last_normal);
                        last_normal.save_with(&profile, native.saver());
                        dirty = false;
                        if native.main_visible() {
                            native.hide_main();
                            window_gone(&native, &mut magnet_state, &mut pending_sends, MAIN_WINDOW);
                        }
                        crate::notifications::report_windows(&delivery, native.main_visible(), native.pop_count(), false);
                    }
                }
            }
            // Fledge: the number of standalone apps open changed. With none left, no window of Mini's own on screen and
            // nothing else keeping Mini (background Mini, unless the person quit it), the engine they kept running ends.
            Event::UserEvent(UserEvent::Standalone(open)) => {
                seen_standalone |= open > 0;
                let engine = bgrt.engine(&native, open, seen_standalone, for_own_apps, started.elapsed());
                if background::engine_done(&engine) {
                    tracing::info!("no standalone app is open and Mini has no window of its own: quitting");
                    let _ = proxy.send_event(UserEvent::Quit);
                }
            }
            Event::UserEvent(UserEvent::Background(snap)) => {
                native.sync_background_snapshot(&snap);
                native.sync_island(target);
                if desktop_services {
                    bgrt.apply(snap);
                }
            }
            Event::UserEvent(UserEvent::WorkspaceChanged(ws)) => native.set_pop_workspace(target, &ws, finisher.running.as_ref().is_some_and(|host| host.reopen_windows_and_tabs())),
            Event::UserEvent(UserEvent::MemoryPressure(level)) => native.release_hidden_aux_now(level),
            Event::UserEvent(UserEvent::OpenRequest) => bgrt.open(&native, target),
            // macOS: the app was opened again (Spotlight, Launchpad, the Dock) while it had no window on screen.
            #[cfg(target_os = "macos")]
            Event::Reopen { has_visible_windows, .. } => {
                if !has_visible_windows || (!native.main_visible() && native.pop_count() == 0) {
                    bgrt.open(&native, target);
                }
            }
            Event::UserEvent(UserEvent::Tray(cmd)) => match cmd {
                TrayCommand::Open => bgrt.open(&native, target),
                TrayCommand::MenuBar => {
                    if native.toggle_menubar(target, MenubarAsk::Key(bgrt.icon_rect())) {
                        bgrt.icon_opened();
                    }
                }
                TrayCommand::Settings => {
                    bgrt.open(&native, target);
                    let _ = proxy.send_event(UserEvent::Menu(MenuAction::Settings));
                }
                TrayCommand::Running => {
                    // AK11: the count line opens Settings, Running.
                    bgrt.open(&native, target);
                    native.focus_main();
                    sink.emit(HostEvent::new("view.open", json!({ "appId": "core", "viewId": "settings", "slot": "pane", "params": { "section": "running" } })));
                }
                TrayCommand::PauseOneHour => {
                    let bg = bg_handle.clone();
                    rt_handle.spawn(async move {
                        bg.pause(background::PAUSE_MINUTES).await;
                    });
                }
                TrayCommand::Resume => bg_handle.resume(),
                TrayCommand::Quit => {
                    let _ = proxy.send_event(UserEvent::UserQuit);
                }
            },
            #[cfg(target_os = "linux")]
            Event::UserEvent(UserEvent::TrayHost) => bgrt.tray_host_changed(),
            Event::UserEvent(UserEvent::TrayPopover { x, y, w, h }) => {
                if native.toggle_menubar(target, MenubarAsk::Icon((x, y, w, h))) {
                    bgrt.icon_opened();
                }
            }
            Event::UserEvent(UserEvent::ScreenPicture(want, outcome)) => native.picture_taken(target, want, &outcome),
            // Only to the page that asked: the window may have reloaded, or moved to another computer's shell, while the dialog was open.
            Event::UserEvent(UserEvent::FolderPicked { from, id, path }) => {
                if let ipc::Verdict::Run(ShellIpc::FolderPick { id }) = ipc::admit(&from, ShellIpc::FolderPick { id }, native.bridges(), None) {
                    native.run_in_shell_of(from.window(), &scripts::folder_picked_script(&id, path.as_deref()));
                }
            }
            Event::UserEvent(UserEvent::MenubarFiles(answer)) => native.files_picked(target, &answer),
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                if let Some((n, over)) = wakes.note(Instant::now()) {
                    tracing::debug!(timer_wakes = n, secs = over.as_secs(), "main-thread timer wake-ups");
                }
            }
            Event::UserEvent(UserEvent::DisplayOptions) => native.display_options_changed(),
            // macOS: another app, a web page or `open` handed Mini a link (also the one that launched it), as an Apple
            // event. Untrusted. Two readers share this one arm (a second `Event::Opened` arm would never run):
            // * the allow-listed navigation routes (`deeplink`: `mini://open`, `mini://settings[/<section>]`) are acted on
            //   here, and each only navigates;
            // * any other link goes to the host's one door for links from outside (`mini_host::links::arrived`), which
            //   carries a `mini://open?app=..&view=..` link only when the view it asks for opted in (`outsideLinks` in
            //   its manifest) and drops everything else: nothing is kept and no window is asked for. A carried link
            //   waits for the shell (the newest one only), a window is asked for (`OpenRequest`), and the shell's
            //   parser applies the same rule again with all its others.
            Event::Opened { urls } => {
                let mut for_shell = None;
                let mut routes = Vec::new();
                for url in &urls {
                    match crate::deeplink::parse(url.as_str()).filter(|_| desktop_services) {
                        Some(link) => routes.push(link),
                        None => for_shell = Some(url),
                    }
                }
                if let Some(url) = for_shell {
                    link_bg.open_link(url.as_str());
                }
                for link in routes {
                    let wait = STARTUP_LINK_GRACE.saturating_sub(started.elapsed());
                    if wait.is_zero() {
                        let _ = proxy.send_event(UserEvent::DeepLink(link));
                    } else {
                        // The shell is not listening yet: say it again once it is. Links are untrusted, so only a few
                        // wait at once (the rest are dropped), and a repeat of one already waiting is not queued.
                        if !startup_links.try_hold(&link) {
                            continue;
                        }
                        let held = startup_links.clone();
                        let later = Mutex::new(proxy.clone());
                        let _ = std::thread::Builder::new().name("mini-deeplink".into()).spawn(move || {
                            std::thread::sleep(wait);
                            held.release(&link);
                            let _ = later.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::DeepLink(link));
                        });
                    }
                }
            }
            Event::UserEvent(UserEvent::DeepLink(link)) => {
                bgrt.open(&native, target);
                native.focus_main();
                if let Some(open) = link.view_open() {
                    sink.emit(HostEvent::new("view.open", open));
                }
            }
            Event::UserEvent(UserEvent::SystemAppFailed(name)) => {
                tracing::warn!("application launcher exited with an error: {name}");
                native.run_in_shell(&scripts::system_app_failed_script(&name));
            }
            Event::UserEvent(UserEvent::Screen { activated }) => {
                if activated {
                    native.poll_clipboard_now();
                }
            }
            Event::UserEvent(UserEvent::Occlusion) => {
                // The engines hear only about windows whose state changed; they throttle (never sleep or reload) the
                // pages of an off-stage window and restore them when it is back.
                for (window, on_screen) in stage.changes(native.window_stage()) {
                    tracing::debug!(%window, on_screen, "a window was covered or uncovered; nothing is closed or reloaded");
                    engines.set_window_occluded(&window, !on_screen);
                }
            }
            #[cfg(target_os = "macos")]
            Event::UserEvent(UserEvent::CefPrepared(window, ticket)) => {
                native.run_in_shell_of(&window, &format!("window.dispatchEvent(new CustomEvent('mini:cef-prepared',{{detail:{ticket}}}))"));
            }
            Event::UserEvent(UserEvent::CefCmd(mut cmd)) => {
                let win = match &mut cmd {
                    crate::cef_surface::CefUiCmd::Create { window, bounds, .. } => {
                        let b = crate::ops::Bounds { x: bounds.0, y: bounds.1, w: bounds.2, h: bounds.3 };
                        *bounds = native.to_window_bounds(window, b);
                        native.window_rc(window)
                    }
                    crate::cef_surface::CefUiCmd::SetBounds { id, bounds, .. } => {
                        let b = crate::ops::Bounds { x: bounds.0, y: bounds.1, w: bounds.2, h: bounds.3 };
                        // The page's own window: a page in a pop-out is placed by that window's zoom and title bar,
                        // not the main window's.
                        let window = crate::cef_surface::window_of(id).unwrap_or_else(|| "main".to_string());
                        *bounds = native.to_window_bounds(&window, b);
                        None
                    }
                    _ => None,
                };
                // Input and paint commands do not change where a page is; the rest may.
                let placed = matches!(
                    cmd,
                    crate::cef_surface::CefUiCmd::Create { .. }
                        | crate::cef_surface::CefUiCmd::SetBounds { .. }
                        | crate::cef_surface::CefUiCmd::SetVisible { .. }
                        | crate::cef_surface::CefUiCmd::Close { .. }
                        | crate::cef_surface::CefUiCmd::Sleep { .. }
                );
                cef_views.handle_cmd(cmd, win);
                if placed {
                    native.cef_pages_changed();
                }
            }
            Event::UserEvent(UserEvent::Quit) | Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                menu.update_badge(|| None);
                last_normal = native.main_state(last_normal);
                finisher.finish(&mut native, last_normal);
                exit = true;
            }
            // A window lost the keyboard: its shell closes pop-up menus. The hook only evaluates a script; it never moves focus.
            Event::WindowEvent { window_id, event: WindowEvent::Focused(false), .. } => {
                if let Some(id) = native.window_id_of(window_id).map(str::to_string) {
                    native.glass_key(&id, false);
                    native.push_window_key(&id, false);
                    native.window_blurred(&id);
                }
                crate::notifications::report_windows(&delivery, native.main_visible(), native.pop_count(), false);
                foreground.focus(false);
            }
            Event::WindowEvent { window_id, event: WindowEvent::Focused(true), .. } => {
                // Coming back from another app: what was copied there shows in the history at once.
                native.poll_clipboard_now();
                // The window that had the keyboard last answers a host `view.open`: the shells learn when that changes.
                if let Some(id) = native.window_id_of(window_id).map(str::to_string) {
                    native.glass_key(&id, true);
                    native.push_window_key(&id, true);
                    native.window_fronted(&id);
                    if id == MENUBAR_WINDOW {
                        native.menubar_focused();
                    }
                    if !native.is_aux(&id) {
                        // The OS may nudge a window while it activates: that is not a drag towards another window.
                        magnet_state.note_focused(&id, Instant::now());
                        if native.focused(&id) {
                            native.push_windows(None);
                        }
                    }
                }
                crate::notifications::report_windows(&delivery, native.main_visible(), native.pop_count(), true);
                foreground.focus(true);
            }
            Event::WindowEvent { window_id, event: WindowEvent::Resized(_), .. } => {
                if let Some(id) = native.window_id_of(window_id).map(str::to_string) {
                    if native.is_inspector(&id) {
                        native.resize_inspector(&id);
                    } else if native.is_aux(&id) {
                        native.resize_aux(&id);
                    } else {
                        native.resize_window(&id);
                        if id == MAIN_WINDOW {
                            dirty = true;
                            // Entering or leaving full screen, or a changed display, moves or hides the island.
                            native.sync_island(target);
                        } else {
                            native.window_changed(&id);
                        }
                    }
                }
            }
            Event::WindowEvent { window_id, event: WindowEvent::Moved(_), .. } => {
                if let Some(id) = native.window_id_of(window_id).map(str::to_string) {
                    if id == MENUBAR_WINDOW {
                        native.menubar_moved();
                    } else if id == crate::native::LIVE_CARD_WINDOW {
                        native.live_card_moved();
                    } else if !native.is_aux(&id) {
                        if id == MAIN_WINDOW {
                            dirty = true;
                        } else if !native.is_inspector(&id) {
                            native.window_changed(&id);
                        }
                        // Magnetic proximity: only needed when at least two windows exist (a lone window cannot attach to itself).
                        if !native.is_inspector(&id) && native.pop_count() > 0 {
                            // Only a drag starts an offer: windows also report moves when they get the keyboard (Cmd-`).
                            let mouse_down = Current::mouse_released().map(|released| !released);
                            let pushes = magnet_state.moved(&id, &native.window_rects(), mouse_down, Instant::now());
                            push_magnet(&native, pushes);
                        }
                    }
                }
            }
            // The Dock's Quit (macOS) ends the loop without a Quit message from us.
            Event::LoopDestroyed => {
                last_normal = native.main_state(last_normal);
                finisher.finish(&mut native, last_normal);
            }
            _ => {}
        }

        if exit {
            *control_flow = ControlFlow::Exit;
            return;
        }
        // While Unfold's opening runs, it says when the window shows: under its warm sheet.
        #[cfg(target_os = "macos")]
        let held = match opening.as_mut() {
            Some(o) => {
                if o.tick(Instant::now()) {
                    if let Some((window, r)) = reveal.take() {
                        reveal_main(&window, &r, crate::window_state::RevealCause::FirstPaint, &since);
                    }
                    if let Some(w) = replayed.take() {
                        w.set_visible(true);
                        w.set_focus();
                    }
                }
                let held = o.holds_reveal();
                if o.is_closed() {
                    opening = None;
                    // Never leave the window hidden.
                    if let Some(w) = replayed.take() {
                        w.set_visible(true);
                    }
                }
                held
            }
            None => false,
        };
        #[cfg(not(target_os = "macos"))]
        let held = false;
        if let Some(cause) = reveal.as_ref().filter(|_| !held).and_then(|(_, r)| r.cause(false, Instant::now())) {
            if let Some((window, r)) = reveal.take() {
                reveal_main(&window, &r, cause, &since);
            }
        }
        if restore_later && native.main_visible() {
            // The first window of Mini's after a start for a standalone app: the pop-outs of the last quit come back now.
            restore_later = false;
            let reopen = finisher.running.as_ref().is_some_and(|host| host.reopen_windows_and_tabs());
            native.restore_pops(target, reopen);
        }
        bgrt.sync_dock(&native, target);
        bgrt.sync_shown(&native);
        // Pages that moved under an overlay this pass: one script per shell, not one per move.
        native.flush_occlusion_moves();
        let now = Instant::now();
        // Occlusion timers and prompt expiries run only when one is due (they are part of the wake-up below).
        if native.next_deadline().is_some_and(|t| t <= now) {
            native.tick_occlusion();
        }
        let next_clipboard = native.tick_clipboard(now);
        // The menu bar icon's next picture, while it moves, and the menu bar window coming out of it.
        let next_icon = bgrt.tick_icon(now);
        let next_menubar = native.tick_menubar(target, now);
        // The person let go of a window near another one: its shell starts the attach countdown.
        if magnet_state.waiting_for_release() {
            push_magnet(&native, magnet_state.tick(Current::mouse_released(), now));
        }
        for (nonce, from) in pending_sends.expire(now) {
            send_failed(&native, &from, &nonce, "The other window did not answer.");
        }
        if now >= next_tick {
            next_tick = now + TICK;
            native.tick();
            if dirty {
                dirty = false;
                last_normal = native.main_state(last_normal);
                last_normal.save_with(&profile, native.saver());
            }
        }
        if native.needs_tick() || dirty {
            // An idle stretch must not leave a past tick behind: the next one is a full tick from now.
            if next_tick <= now {
                next_tick = now + TICK;
            }
            *control_flow = ControlFlow::WaitUntil(next_tick);
        }
        // Occlusion timers (paint acknowledgement, lease) are finer than the tick.
        if let Some(t) = native.next_deadline() {
            let until = match *control_flow {
                ControlFlow::WaitUntil(u) => u.min(t),
                _ => t,
            };
            *control_flow = ControlFlow::WaitUntil(until);
        }
        if !matches!(*control_flow, ControlFlow::Exit) {
            // Finer than the tick: the release of a window dragged near another, unanswered transfers, and the
            // clipboard while a window is on screen. With none of them, the loop sleeps until an event comes.
            #[cfg(target_os = "macos")]
            let opening_deadline = opening.as_ref().and_then(|o| o.deadline());
            #[cfg(not(target_os = "macos"))]
            let opening_deadline: Option<Instant> = None;
            let wakeups = [
                match *control_flow {
                    ControlFlow::WaitUntil(u) => Some(u),
                    _ => None,
                },
                magnet_state.waiting_for_release().then(|| now + magnet::POLL),
                pending_sends.next_deadline(),
                next_clipboard,
                next_icon,
                next_menubar,
                reveal.as_ref().map(|(_, r)| r.deadline()),
                opening_deadline,
            ];
            *control_flow = match wakeups.into_iter().flatten().min() {
                Some(until) => ControlFlow::WaitUntil(until),
                None => ControlFlow::Wait,
            };
        }
    });

    menu.uninstall();
    // The icon first (it must not outlive the process on any OS), then views, then window, then the runtime.
    drop(bgrt);
    drop(native);
    rt.shutdown_timeout(RUNTIME_STOP_WAIT);
    if let Some(t) = finisher.quit_at {
        tracing::info!(ms = t.elapsed().as_millis() as u64, "quit: process ready to exit");
    }
    Ok(())
}

/// Stops the host and saves state once, whichever way the app ends.
struct Finisher {
    running: Option<RunningHost>,
    rt: tokio::runtime::Handle,
    profile: std::path::PathBuf,
    done: bool,
    /// When the quit began (for the timing log).
    quit_at: Option<Instant>,
}

impl Finisher {
    fn finish(&mut self, native: &mut Native, state: WindowState) {
        if self.done {
            return;
        }
        self.done = true;
        // Terminals kept in the background (setting: ask): ask before anything is hidden. Only "End them" ends them.
        if let Some(count) = mini_host::terminals_quit::quit_prompt(&self.profile) {
            if crate::quit_prompt::ask(count) == crate::quit_prompt::Answer::End {
                mini_host::terminals_quit::end_terminals_on_quit();
            }
        }
        let start = Instant::now();
        self.quit_at = Some(start);
        // The safety net: if teardown stalls, the process still ends. The window-state files were flushed (or given
        // up on) well before the deadline.
        let _ = std::thread::Builder::new().name("mini-quit-deadline".into()).spawn(|| {
            std::thread::sleep(QUIT_DEADLINE);
            tracing::warn!(secs = QUIT_DEADLINE.as_secs(), "quit: teardown overran its deadline; exiting now");
            std::process::exit(0);
        });
        // Tell the views they are going away, so they save (an unsaved draft, an open note) before any web view
        // closes. The host they save to keeps running until after the windows close.
        let asked = native.quit_prep();
        // Off screen first: what follows (the views' save, closing views, the state flush, the host stop) can take
        // seconds.
        native.hide_for_quit();
        tracing::info!(ms = start.elapsed().as_millis() as u64, "quit: windows hidden");
        let left = quit_prep_left(asked, start.elapsed());
        if !left.is_zero() {
            std::thread::sleep(left);
            tracing::info!(ms = start.elapsed().as_millis() as u64, "quit: views had their time to save");
        }
        native.shutdown();
        state.save_with(&self.profile, native.saver());
        // Every window-state file queued so far (the main window, the pop-outs just put away) is on disk before the
        // process can end.
        native.saver().flush(Duration::from_secs(2));
        if let Some(running) = self.running.take() {
            let rt = self.rt.clone();
            let _ = rt.block_on(async { tokio::time::timeout(HOST_STOP_WAIT, running.stop()).await });
        }
    }
}

/// The host event that tells the engines a shell view closed, so its CEF and Chromium pages close with it (the WebKit
/// pages close right here). Untagged: the host only acts on a `view.closed` the shell sent. A view without an instance
/// owns no page, so it sends nothing.
fn view_closed_event(view_instance: &str) -> Option<HostEvent> {
    (!view_instance.is_empty()).then(|| HostEvent::new("view.closed", json!({ "viewInstance": view_instance })))
}

/// Sample the OS memory pressure (every [`MEMORY_SAMPLE_QUIET`], or [`MEMORY_SAMPLE_BUSY`] while it moves) and tell
/// the host and the main thread ([`UserEvent::MemoryPressure`]) about a settled change. Runs on the runtime, off the
/// main thread; ends with it.
async fn watch_memory_pressure(sink: Arc<HostSink>, proxy: EventLoopProxy<UserEvent>) {
    let proxy = Mutex::new(proxy);
    let mut monitor = crate::memory_pressure::PressureMonitor::new(Instant::now());
    let mut first = true;
    loop {
        if !std::mem::take(&mut first) {
            tokio::time::sleep(monitor.next_sample(MEMORY_SAMPLE_QUIET, MEMORY_SAMPLE_BUSY)).await;
        }
        let Ok(raw) = tokio::task::spawn_blocking(crate::memory_pressure::sample).await else { return };
        if let Some(level) = monitor.observe(raw, Instant::now()) {
            sink.emit(HostEvent::new("memoryPressure", json!({ "level": level.as_str() })));
            let _ = proxy.lock().unwrap_or_else(|p| p.into_inner()).send_event(UserEvent::MemoryPressure(level));
        }
    }
}

/// Turn the host's `context.changed` events into [`UserEvent::WorkspaceChanged`]. A lagging receiver skips ahead (the
/// next change still arrives, and the main thread ignores a repeat of the workspace it has). Ends with the host.
async fn watch_workspace(mut events: tokio::sync::broadcast::Receiver<std::sync::Arc<HostEvent>>, proxy: EventLoopProxy<UserEvent>) {
    use tokio::sync::broadcast::error::RecvError;
    let proxy = Mutex::new(proxy);
    loop {
        match events.recv().await {
            Ok(e) if e.kind == "context.changed" => {
                if let Some(ws) = crate::window_state::changed_workspace(&e.payload) {
                    let _ = proxy.lock().unwrap_or_else(|p| p.into_inner()).send_event(UserEvent::WorkspaceChanged(ws));
                }
            }
            Ok(_) | Err(RecvError::Lagged(_)) => {}
            Err(RecvError::Closed) => return,
        }
    }
}

/// Resolves on Ctrl-C or SIGTERM.
/// The signals that quit Mini normally: SIGINT, SIGTERM, SIGHUP and SIGQUIT.
#[cfg(unix)]
const QUIT_SIGNALS: [tokio::signal::unix::SignalKind; 4] = {
    use tokio::signal::unix::SignalKind;
    [SignalKind::interrupt(), SignalKind::terminate(), SignalKind::hangup(), SignalKind::quit()]
};

/// Counts the main thread's timer wake-ups and reports them about once a minute (debug log; how idle Mini is).
struct WakeCount {
    since: Instant,
    n: u32,
}

impl WakeCount {
    fn new(now: Instant) -> Self {
        Self { since: now, n: 0 }
    }

    /// One timer wake-up at `now`. Once a minute or more has passed: the count and the span it covers, and a new count.
    fn note(&mut self, now: Instant) -> Option<(u32, Duration)> {
        self.n += 1;
        let over = now.saturating_duration_since(self.since);
        if over < Duration::from_secs(60) {
            return None;
        }
        let n = self.n;
        *self = Self::new(now);
        Some((n, over))
    }
}

/// Whether a pick of the floating palette leaves every window where it is: the shell marked it `quiet` (it adds, changes or takes
/// back something and shows nothing), and there is a main window to do it. Without one, Mini opens as for any other pick.
pub(crate) fn palette_pick_stays(payload: &serde_json::Value, main_window: bool) -> bool {
    main_window && payload.get("quiet").and_then(|q| q.as_bool()) == Some(true)
}

/// Where the global palette shortcut (⇧⌘K, Ctrl+Shift+K elsewhere) goes. The OS hands it to Mini before any window sees
/// the key, so while one of Mini's own windows has the keyboard it goes to that window's shell as its in-window ⇧⌘K
/// (the bar for the whole window, `ui/shell/src/frame/palette/barPanes.ts`). From any other app it toggles the floating
/// palette, and a press while the floating palette is up closes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PaletteKey {
    Floating,
    WindowBar(String),
}

pub(crate) fn palette_key_route(palette_shown: bool, key_app_window: Option<String>) -> PaletteKey {
    match key_app_window {
        Some(win) if !palette_shown => PaletteKey::WindowBar(win),
        _ => PaletteKey::Floating,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_quiet_pick_of_the_floating_palette_brings_nothing_forward() {
        use super::palette_pick_stays;
        let quiet = serde_json::json!({"kind": "action", "quiet": true});
        assert!(palette_pick_stays(&quiet, true));
        assert!(!palette_pick_stays(&quiet, false), "with no main window to do it, Mini opens");
        assert!(!palette_pick_stays(&serde_json::json!({"kind": "view"}), true), "opening something shows Mini");
        assert!(!palette_pick_stays(&serde_json::json!({"kind": "action", "quiet": "yes"}), true));
    }

    #[test]
    fn the_palette_key_opens_the_window_bar_inside_mini() {
        use super::{palette_key_route, PaletteKey};
        assert_eq!(palette_key_route(false, Some("main".into())), PaletteKey::WindowBar("main".into()));
        assert_eq!(palette_key_route(false, Some("pop-3".into())), PaletteKey::WindowBar("pop-3".into()));
        assert_eq!(palette_key_route(false, None), PaletteKey::Floating, "from another app it is the floating palette");
        assert_eq!(palette_key_route(true, None), PaletteKey::Floating, "a press while it is up closes it");
        assert_eq!(palette_key_route(true, Some("main".into())), PaletteKey::Floating);
    }

    #[test]
    fn a_closed_view_tells_the_host_so_its_engine_pages_close_too() {
        let e = super::view_closed_event("vi-7").expect("a view with an instance is announced");
        assert_eq!(e.kind, "view.closed");
        assert_eq!(serde_json::Value::Object(e.payload), serde_json::json!({ "viewInstance": "vi-7" }));
        assert!(e.app_id.is_none(), "untagged: the host only acts on the shell's own event");
        assert!(super::view_closed_event("").is_none(), "a view without an instance owns no page");
    }

    #[test]
    fn quit_waits_for_views_to_save_only_when_some_were_asked() {
        let d = Duration::ZERO;
        assert_eq!(super::quit_prep_left(0, d), Duration::ZERO, "no view asked: nothing to wait for");
        assert_eq!(super::quit_prep_left(2, d), super::QUIT_PREP_WAIT);
        let half = super::QUIT_PREP_WAIT / 2;
        assert_eq!(super::quit_prep_left(1, half), super::QUIT_PREP_WAIT - half, "hiding time counts");
        assert_eq!(super::quit_prep_left(1, super::QUIT_PREP_WAIT * 3), Duration::ZERO, "never past the budget");
        assert!(super::QUIT_PREP_WAIT + super::HOST_STOP_WAIT < super::QUIT_DEADLINE, "the save fits the deadline");
    }

    use super::*;

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    fn test_host(profile: &std::path::Path) -> HostBuilder {
        HostBuilder::new(profile).memory_keystore().port(0).ui_dir(None)
    }

    #[test]
    fn the_host_comes_up_on_its_own_thread_while_the_caller_goes_on() {
        let dir = tempfile::tempdir().unwrap();
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let t0 = Instant::now();
        let start = start_host(rt.handle().clone(), test_host(&dir.path().join("profile"))).unwrap();
        let caller_free = t0.elapsed();
        let running = join_host(start).unwrap();
        let host_up = t0.elapsed();
        // The window is built in the gap between these two (`cargo test -- --nocapture` prints them).
        eprintln!("startup: caller free after {caller_free:?}, host up after {host_up:?}");
        assert!(running.url().starts_with("http://") && running.addr.port() != 0, "{}", running.url());
        assert!(!running.shell_token.is_empty());
        rt.block_on(running.stop()).unwrap();
    }

    #[test]
    fn a_host_that_cannot_start_is_the_launch_error() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("profile");
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let first = join_host(start_host(rt.handle().clone(), test_host(&profile)).unwrap()).unwrap();
        // The profile is locked by the first host: the second never comes up, and nothing past it runs.
        let second = join_host(start_host(rt.handle().clone(), test_host(&profile)).unwrap());
        let error = format!("{:#}", second.err().expect("a second host on a locked profile"));
        assert!(error.contains("already in use"), "{error}");
        rt.block_on(first.stop()).unwrap();
    }

    #[test]
    fn timer_wake_ups_are_reported_about_once_a_minute() {
        let t0 = Instant::now();
        let mut w = WakeCount::new(t0);
        // The 500 ms tick for a minute: 120 wake-ups, reported once, then counting starts again.
        let mut reports = Vec::new();
        for i in 1..=120u64 {
            if let Some(r) = w.note(t0 + ms(500 * i)) {
                reports.push(r);
            }
        }
        assert_eq!(reports, vec![(120, Duration::from_secs(60))]);
        assert_eq!(w.note(t0 + ms(60_500)), None);
        // An idle Mini: one wake-up after a long sleep reports at once.
        let mut idle = WakeCount::new(t0);
        assert_eq!(idle.note(t0 + Duration::from_secs(600)), Some((1, Duration::from_secs(600))));
    }

    #[cfg(unix)]
    #[test]
    fn every_ordinary_end_signal_quits() {
        let raw: Vec<i32> = QUIT_SIGNALS.iter().map(|k| k.as_raw_value()).collect();
        // SIGINT, SIGTERM, SIGHUP, SIGQUIT (the same numbers on macOS and Linux).
        assert_eq!(raw, vec![2, 15, 1, 3]);
    }

    #[test]
    fn pending_send_resolves_for_the_right_nonce_and_window() {
        let mut p = PendingSends::default();
        let t0 = Instant::now();
        assert!(p.add("s-1", "win_2", "main", 3, t0));
        assert!(!p.add("s-1", "win_3", "main", 1, t0), "a nonce in use is refused");
        // an unknown nonce, and an answer from a window the views did not go to (even the source itself), are ignored
        assert_eq!(p.answer("s-9", "main", &[0], t0 + ms(10)), None);
        assert_eq!(p.answer("s-1", "win_3", &[0, 1, 2], t0 + ms(10)), None);
        assert_eq!(p.answer("s-1", "win_2", &[0, 1, 2], t0 + ms(10)), None);
        // the target's answer resolves it, once; indexes beyond what was sent are dropped
        let done = p.answer("s-1", "main", &[2, 0, 7, 2], t0 + ms(20)).unwrap();
        assert_eq!(done, SendOutcome { from: "win_2".into(), to: "main".into(), accepted: vec![0, 2] });
        assert_eq!(p.answer("s-1", "main", &[0], t0 + ms(30)), None);
        assert_eq!(p.next_deadline(), None);
    }

    #[test]
    fn pending_send_expires_after_answer_ms() {
        let mut p = PendingSends::default();
        let t0 = Instant::now();
        assert!(p.add("s-1", "win_2", "main", 1, t0));
        assert!(p.add("s-2", "win_3", "main", 1, t0 + ms(500)));
        assert_eq!(p.next_deadline(), Some(t0 + ms(ANSWER_MS)));
        assert!(p.expire(t0 + ms(ANSWER_MS - 1)).is_empty());
        // an answer that comes too late moves nothing and closes nothing; the source hears from the expiry
        assert_eq!(p.answer("s-1", "main", &[0], t0 + ms(ANSWER_MS)), None);
        assert_eq!(p.expire(t0 + ms(ANSWER_MS)), vec![("s-1".to_string(), "win_2".to_string())]);
        assert!(p.expire(t0 + ms(ANSWER_MS)).is_empty(), "told once");
        // the other is still in time
        assert_eq!(p.answer("s-2", "main", &[0], t0 + ms(ANSWER_MS)).unwrap().accepted, vec![0]);
    }

    #[test]
    fn pending_send_fails_when_a_window_closes_and_stays_bounded() {
        let mut p = PendingSends::default();
        let t0 = Instant::now();
        assert!(p.add("a", "win_2", "win_3", 1, t0));
        assert!(p.add("b", "win_3", "main", 1, t0));
        assert!(p.add("c", "main", "win_4", 1, t0));
        // win_3 closes: what was on its way there failed (the source is told); what it sent is forgotten
        assert_eq!(p.window_closed("win_3"), vec![("a".to_string(), "win_2".to_string())]);
        assert_eq!(p.answer("b", "main", &[0], t0), None);
        assert!(p.answer("c", "win_4", &[0], t0).is_some());
        for i in 0..MAX_PENDING_SENDS {
            assert!(p.add(&format!("n{i}"), "win_2", "main", 1, t0));
        }
        assert!(!p.add("one-too-many", "win_2", "main", 1, t0));
    }
}

#[cfg(test)]
mod move_tests {
    use super::*;

    fn env(id: &str) -> Option<EnvironmentId> {
        Some(EnvironmentId::new(id).expect("an environment id"))
    }

    #[test]
    fn views_move_only_between_windows_on_the_same_environment() {
        let (studio, laptop) = (env("env_0123456789ab"), env("env_ba9876543210"));
        // Same environment: local to local, remote to the same remote.
        assert_eq!(check_move(Some(None), Some(None)), Move::Allowed);
        assert_eq!(check_move(Some(studio), Some(studio)), Move::Allowed);
        // Both directions between local and a remote, and between two remotes.
        assert_eq!(check_move(Some(None), Some(studio)), Move::OtherEnvironment);
        assert_eq!(check_move(Some(studio), Some(None)), Move::OtherEnvironment);
        assert_eq!(check_move(Some(studio), Some(laptop)), Move::OtherEnvironment);
        assert_eq!(check_move(Some(laptop), Some(studio)), Move::OtherEnvironment);
        // A window that is gone.
        assert_eq!(check_move(Some(None), None), Move::Closed);
        assert_eq!(check_move(None, Some(studio)), Move::Closed);
    }

    #[test]
    fn the_launch_reads_settings_only_and_shows_nothing_until_the_watcher_has_read() {
        let dir = tempfile::tempdir().unwrap();
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let running = join_host(start_host(rt.handle().clone(), HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None)).unwrap()).unwrap();
        let bg = running.background();
        let first = bgrun::startup_snapshot(&bg);
        // The settings are the real ones (`start_hidden` and closing the window decide on them) …
        assert_eq!(first.prefs, bg.prefs());
        // … and nothing counts or watches the clipboard before the first full read says Mini is unlocked.
        assert!(first.glance.locked);
        assert_eq!((first.glance.pending_approvals, first.glance.services, first.glance.routines), (0, 0, 0));
        assert!(format!("{:?}", crate::background::menu_model(&first)).contains("Mini is locked"));
        rt.block_on(running.stop()).unwrap();
    }

    /// `cargo test -p mini-desktop bench_launch -- --ignored --nocapture`: the main thread's snapshot work before the
    /// first window step (before: two full reads, app.rs `initial` and the `Init` sync; after: one settings read).
    #[test]
    #[ignore]
    fn bench_launch_snapshot_work() {
        let dir = tempfile::tempdir().unwrap();
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let running = join_host(start_host(rt.handle().clone(), HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None)).unwrap()).unwrap();
        let bg = running.background();
        let median = |f: &dyn Fn()| {
            let mut v: Vec<Duration> = (0..201)
                .map(|_| {
                    let t = Instant::now();
                    f();
                    t.elapsed()
                })
                .collect();
            v.sort();
            v[100]
        };
        let before = median(&|| {
            std::hint::black_box(bg.snapshot());
            std::hint::black_box(bg.snapshot());
        });
        let after = median(&|| {
            std::hint::black_box(bgrun::startup_snapshot(&bg));
        });
        eprintln!("launch snapshot work on the main thread: before {before:?} (2 full reads), after {after:?} (settings only)");
        rt.block_on(running.stop()).unwrap();
    }
}

#[cfg(all(test, feature = "desktop-rehearsal", target_os = "macos"))]
#[tokio::test]
async fn rehearsal_hosts_have_private_temporary_profiles_and_no_system_providers() -> anyhow::Result<()> {
    let (first, builder) = new_rehearsal_host()?;
    let (second, _) = new_rehearsal_host()?;
    assert_ne!(first.path(), second.path());
    assert_eq!(builder.profile_dir, first.path());
    assert_eq!(builder.port, 0);
    assert!(!builder.detect_agents);
    assert!(builder.model_discovery_targets.is_empty());
    assert!(builder.os_keystore.is_some());
    assert!(!builder.write_runtime_file);
    assert!(builder.ui_dir.is_none());
    assert_eq!(builder.capabilities.iter().map(|cap| cap.id()).collect::<Vec<_>>(), ["storage.kv"]);
    let running = builder.build()?.serve().await?;
    assert!(running.url().starts_with("http://127.0.0.1:"));
    assert!(!first.path().join("runtime.json").exists());
    running.shutdown.shutdown();
    running.wait().await?;
    let first_path = first.path().to_path_buf();
    drop(first);
    assert!(!first_path.exists());
    assert!(second.path().exists());
    Ok(())
}
