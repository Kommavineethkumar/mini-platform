//! The desktop process: host on a tokio runtime (background threads), Tao event loop on the main thread.

use crate::background::{self, CloseDecision, TrayCommand};
use crate::bgrun::{self, BgRuntime};
use crate::binding::{Binding, Environments};
use crate::cap::{janitor, Core, MainThread, NativeCmd, Timeouts, WebviewCap};
use crate::events::{EventSink, HostSink};
use crate::ipc::{self, InCallback, ShellIpc, WindowOp};
use crate::magnet;
use crate::native::{MainView, MakeIpc, Native, NativeNote, Notify, PopClosed, Reply};
use crate::registry::{Registry, MAIN_WINDOW};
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
use tao::event_loop::{ControlFlow, EventLoop, EventLoopBuilder, EventLoopProxy};
use tao::platform::run_return::EventLoopExtRunReturn;
use tao::window::{Window, WindowBuilder};

/// How often the main thread looks for URL changes that fire no page event, and saves the window state.
const TICK: Duration = Duration::from_millis(500);
/// How often the host is asked whether apps that own pages are still allowed to.
const JANITOR_EVERY: Duration = Duration::from_secs(5);
const MEMORY_SAMPLE_EVERY: Duration = Duration::from_secs(5);

/// How long a window has to answer `runtimeAbsorb` before the sender is told nothing was taken.
pub(crate) const ANSWER_MS: u64 = 8000;
/// At most this many transfers wait for an answer at once.
const MAX_PENDING_SENDS: usize = 32;

/// A `runtime.send` the target has not answered yet.
#[derive(Debug, Clone, PartialEq)]
struct PendingSend {
    from: String,
    to: String,
    close_source: bool,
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
    /// The source asked to close, and every view was taken.
    close_source: bool,
}

/// The transfers in flight, by nonce. Pure bookkeeping, so it is tested without an event loop.
#[derive(Default)]
struct PendingSends(HashMap<String, PendingSend>);

impl PendingSends {
    /// Remember a send. `false` when the nonce is already in use or too many are waiting (nothing is recorded).
    fn add(&mut self, nonce: &str, from: &str, to: &str, close_source: bool, views: usize, now: Instant) -> bool {
        if self.0.contains_key(nonce) || self.0.len() >= MAX_PENDING_SENDS {
            return false;
        }
        self.0.insert(nonce.to_string(), PendingSend { from: from.to_string(), to: to.to_string(), close_source, views, at: now });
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
        let close_source = p.close_source && accepted.len() == p.views;
        Some(SendOutcome { from: p.from, to: p.to, accepted, close_source })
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

/// Are all mouse buttons up? `None` where the OS is not asked (the tracker then waits for the window to settle).
fn mouse_released() -> Option<bool> {
    #[cfg(target_os = "macos")]
    {
        Some(objc2_app_kit::NSEvent::pressedMouseButtons() == 0)
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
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
    /// Left click on the tray icon: toggle the native menu bar popover anchored below `(x, y, w, h)`.
    TrayPopover { x: f64, y: f64, w: f64, h: f64 },
    /// The host's active workspace changed (`context.changed`): swap the pop-out windows to that workspace's.
    WorkspaceChanged(String),
    /// Show the main window: a second launch, or the CLI, asked.
    OpenRequest,
    /// The main window asked to close: quit, or hide it and keep running (background Mini).
    CloseMain,
    /// A remote environment that window `.0` asked to switch to (or is restoring) finished opening, or failed to.
    EnvironmentOpened(String, crate::binding::Ticket, Result<mini_host::environments::Opened, mini_host::environments::BindError>),
    /// A notice from remote environment `.0` was clicked; `.1` is its server's `view.open` payload (or `null`).
    NoticeClicked(String, serde_json::Value),
    /// The environment a clicked notice needed opened (no window was on it): `.0` is the notice's `open`.
    NoticeOpened(serde_json::Value, Result<mini_host::environments::Opened, mini_host::environments::BindError>),
    Quit,
}

pub(crate) enum Probe {
    /// `(window id, script, answer)`
    ShellEval(String, String, tokio::sync::oneshot::Sender<String>),
    Frames(tokio::sync::oneshot::Sender<Value>),
    Windows(tokio::sync::oneshot::Sender<Value>),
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

    /// Ask the app to quit (same as closing the window).
    pub fn quit(&self) {
        (self.quit)()
    }
    /// A handle that can be moved to another thread.
    pub fn quitter(&self) -> Arc<dyn Fn() + Send + Sync> {
        self.quit.clone()
    }
}

/// Run the desktop app. Blocks on the main thread until the window is closed.
pub fn run(builder: HostBuilder, opts: DesktopOptions) -> anyhow::Result<()> {
    run_with(builder, opts, |_| {})
}

/// Like [`run`], with a callback that runs on the main thread right before the event loop starts.
pub fn run_with(builder: HostBuilder, opts: DesktopOptions, on_ready: impl FnOnce(Ready)) -> anyhow::Result<()> {
    if !crate::display_available_with(|k| std::env::var(k).ok()) {
        anyhow::bail!(crate::NO_DISPLAY_MESSAGE);
    }
    // Windows: WebView2 must be installed (checked while the console, if any, can still show the message); then
    // a double-clicked Mini drops the console window it was given.
    #[cfg(windows)]
    {
        crate::win::require_webview2()?;
        if !opts.dev_tools && std::env::var_os("MINI_KEEP_CONSOLE").is_none() {
            crate::win::detach_console_if_alone();
        }
    }
    let profile = builder.profile_dir.clone();

    // The event loop first: on Linux it initialises GTK, which the web contexts need.
    let mut event_loop: EventLoop<UserEvent> = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    // Host: tokio worker threads in the background; this thread only waits for it to come up.
    let registry = Registry::new();
    let sink = HostSink::new();
    let core = Core::new(registry.clone(), Arc::new(LoopExecutor { proxy: Mutex::new(proxy.clone()) }), Timeouts::default());
    let cap = Arc::new(WebviewCap::new(core.clone()));
    let builder = builder.role("desktop").capability(cap.clone());
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).thread_name("mini-host").enable_all().build().context("starting the runtime")?;
    let running = rt
        .block_on(async {
            let host = builder.build()?;
            host.serve().await
        })
        .context("starting the Mini host")?;
    let host_url = running.url();
    let env = running.env();
    sink.attach(env.clone());
    rt.spawn(janitor(core.clone(), env.clone(), JANITOR_EVERY));
    {
        let proxy = proxy.clone();
        rt.spawn(async move {
            wait_for_signal().await;
            let _ = proxy.send_event(UserEvent::Quit);
        });
    }
    tracing::info!(url = %host_url, "Mini host is up; opening the window");

    // Background Mini (AK20): what the OS can do (tray, login item) is reported to the host so Settings can say it; a launch by the
    // login item (`--background`) with the setting on opens without a window.
    let bg_handle = running.background();
    let delivery = running.delivery();
    let bg_paths = bgrun::paths(&profile);
    let facts: bgrun::SharedFacts = Arc::new(Mutex::new(bgrun::initial_facts(&bg_paths)));
    facts.lock().unwrap_or_else(|e| e.into_inner()).report(&bg_handle);
    let initial = bg_handle.snapshot();
    let icon_possible = facts.lock().unwrap_or_else(|e| e.into_inner()).tray.is_ok();
    let login_launch = background::background_flag(std::env::args()) || crate::bgrun::launched_by_login_item(&facts);
    let start_hidden = background::start_hidden(login_launch, &initial.prefs, icon_possible);

    // Window.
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
        .with_visible(!start_hidden);
    if let (Some(x), Some(y)) = (saved.x, saved.y) {
        wb = wb.with_position(LogicalPosition::new(x, y));
    }
    // The Mini icon: taskbar and title bar on Windows and Linux; on macOS the Dock icon of a bare binary.
    wb = wb.with_window_icon(crate::icon::window_icon());
    #[cfg(target_os = "macos")]
    crate::icon::set_macos_app_icon();
    // The title bar (titlebar.rs): on macOS transparent, the traffic lights floating over the sidebar and the shell drawing
    // the rest; on Windows and Linux the operating system's own, so Snap Layouts, Aero Snap and the window manager's
    // controls keep working.
    wb = crate::titlebar::TitleBar::current().apply(wb);
    #[cfg(target_os = "macos")]
    {
        // Glass window: NSVisualEffectView behind a transparent shell (see native.rs / macos.rs).
        wb = wb.with_transparent(true);
    }
    // Windows: the native title bar and frame stay (opaque, dark when the shell is). A Mica or Acrylic backdrop
    // is opt-in (`MINI_WINDOWS_BACKDROP=mica|acrylic`) and needs a transparent window.
    #[cfg(windows)]
    let wanted_backdrop = crate::win::Backdrop::from_env();
    #[cfg(windows)]
    if wanted_backdrop != crate::win::Backdrop::None {
        wb = wb.with_transparent(true);
    }
    let window = Rc::new(wb.build(&event_loop).context("opening the window")?);
    #[cfg(windows)]
    let backdrop = crate::win::apply_backdrop(&window, wanted_backdrop);
    // A glass window: the shell keeps its chrome transparent (`mini-vibrant`) and paints only its cards.
    #[cfg(windows)]
    let vibrant = backdrop != crate::win::Backdrop::None;
    #[cfg(not(windows))]
    let vibrant = cfg!(target_os = "macos");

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
                    Err(e) => return tracing::debug!("ignored a shell message: {}", e.message),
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
    let mut native = Native::new(
        MainView {
            window,
            profile: &profile,
            environments: Environments {
                manager: running.environments(),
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
            make_ipc,
            notify,
            vibrant,
            #[cfg(windows)]
            backdrop,
        },
        registry.clone(),
        sink_dyn,
    )
    .context("creating the shell view")?;

    {
        let shell_token = running.shell_token.clone();
        let quit_proxy = Mutex::new(proxy.clone());
        on_ready(Ready {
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
    crate::notifications::report_windows(&delivery, !start_hidden, 0, false);
    if start_hidden {
        native.start_hidden();
        #[cfg(target_os = "macos")]
        {
            // No Dock icon until a window opens (the icon in the menu bar is the way back).
            use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
            event_loop.set_activation_policy(ActivationPolicy::Accessory);
            bgrt.started_without_dock();
        }
    }
    rt.spawn(bgrun::watch(bg_handle.clone(), proxy.clone(), facts, bg_paths));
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
    crate::notifications::start(delivery.clone(), remote_notices, rt.handle());
    let rt_handle = rt.handle().clone();
    // Pop-out windows are kept per workspace: the one active now picks the set that comes back at launch, and a switch
    // later swaps the sets.
    let launch_workspace = running.current_workspace();
    rt.spawn(watch_workspace(delivery.events(), proxy.clone()));

    let mut finisher = Finisher { running: Some(running), rt: rt.handle().clone(), profile: profile.clone(), done: false };
    let mut last_normal = saved;
    let mut dirty = false;
    let mut magnet_state = magnet::Tracker::default();
    let mut pending_sends = PendingSends::default();
    let mut shortcuts: Option<crate::shortcuts::Shortcuts> = None;
    let mut next_tick = Instant::now() + TICK;
    let mut next_memory_sample = Instant::now();
    let mut memory_pressure = crate::memory_pressure::PressureMonitor::new(next_memory_sample);
    #[cfg(target_os = "macos")]
    let mut menu_target = None;
    #[cfg(target_os = "macos")]
    let menu_proxy = proxy.clone();
    let title = opts.title.clone();
    let dev = opts.dev_tools;
    let _ = (&title, dev);

    event_loop.run_return(|event, target, control_flow| {
        *control_flow = ControlFlow::Wait;
        let mut exit = false;
        match event {
            Event::NewEvents(StartCause::Init) => {
                #[cfg(target_os = "macos")]
                {
                    if let Some(mtm) = objc2_foundation::MainThreadMarker::new() {
                        menu_target = Some(crate::macos::install(mtm, menu_proxy.clone(), &title, dev));
                    }
                }
                native.sync_background_snapshot(&bg_handle.snapshot());
                native.sync_island(target);
                let s = shortcuts.get_or_insert_with(|| {
                    let sp = Mutex::new(proxy.clone());
                    crate::shortcuts::Shortcuts::for_session(Arc::new(move |note| {
                        let _ = sp.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Shortcut(note));
                    }))
                });
                let palette_accel = if cfg!(target_os = "macos") { "Super+Shift+KeyK" } else { "Control+Shift+KeyK" };
                s.register("palette", palette_accel);
                native.resize_main();
                // The pop-outs that were open in this workspace at the last quit come back.
                if let Some(ws) = &launch_workspace {
                    native.set_pop_workspace(target, ws);
                }
                native.restore_pops(target);
                // The main window (on local until then) goes back to its remembered environment in the background.
                native.start_main_restore();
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
                        ShellIpc::OpenExternal(url) => {
                            if let Err(e) = ipc::open_external(&url) {
                                tracing::debug!("could not open a link: {}", e.message);
                            }
                        }
                        ShellIpc::Occlude { on } => native.occlude(&win, on),
                        ShellIpc::OcclusionPainted { seq } => native.occlusion_painted(&win, seq),
                        ShellIpc::Viewport { w, h } => native.set_viewport(&win, w, h),
                        ShellIpc::Glass(g) => native.glass(&win, g),
                        ShellIpc::Window(WindowOp::Appearance(a)) => native.set_appearance(&win, a),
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
                            } else if !pending_sends.add(&send.nonce, &win, &send.to, send.close_source, send.views.len(), Instant::now()) {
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
                                native.run_in_shell_of(&done.from, &scripts::runtime_sent_script(&msg));
                                // A merge: the source closes once everything arrived. The target is on screen, so this never quits.
                                if done.close_source && native.close_pop(&done.from).is_some() {
                                    window_gone(&native, &mut magnet_state, &mut pending_sends, &done.from);
                                    native.push_windows(None);
                                }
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
                        // "Attach here": the other window sends everything it holds with the normal send protocol.
                        ShellIpc::RuntimePull { window_id, edge } => match check_move(native.window_environment(&window_id), native.window_environment(&win)) {
                            Move::Allowed if window_id != win => {
                                native.run_in_shell_of(&window_id, &scripts::runtime_send_all_script(&json!({ "to": win, "edge": edge.as_str() })));
                            }
                            Move::OtherEnvironment => tracing::debug!(window = %win, from = %window_id, "refused to pull views from a window on another environment"),
                            _ => {}
                        },
                        ShellIpc::ViewClosed { view_instance } => native.close_pages_for_instance(&view_instance),
                        ShellIpc::AppStopped { app_id } => native.close_pages_for_app(&app_id),
                        ShellIpc::Window(WindowOp::Title(t)) => native.set_pop_title(&win, &t),
                        ShellIpc::Windows => native.push_windows(Some(&win)),
                        // System-wide shortcuts belong to the main window's shell (the voice island lives there).
                        ShellIpc::Shortcut(_) if win != MAIN_WINDOW => tracing::debug!("a pop-out asked for a system-wide shortcut"),
                        ShellIpc::Shortcut(op) => {
                            let s = shortcuts.get_or_insert_with(|| {
                                let sp = Mutex::new(proxy.clone());
                                crate::shortcuts::Shortcuts::for_session(Arc::new(move |note| {
                                    let _ = sp.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Shortcut(note));
                                }))
                            });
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
                            native.hide_palette();
                            bgrt.open(&native, target);
                            native.run_in_shell(&scripts::palette_dispatch_script(&payload));
                        }
                        // The glance relay: only the main window publishes and answers, only a presenter asks (crate::glance).
                        ShellIpc::Glance { model } if win == MAIN_WINDOW => {
                            if !native.accept_glance(model) {
                                tracing::debug!("the shell published a glance model that was refused");
                            }
                            bgrt.set_mark(native.glance_mark());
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
                        ShellIpc::MenubarClose => native.hide_menubar(),
                        ShellIpc::MenubarReady => native.push_menubar_state(),
                        // Only the island's own page shapes the island.
                        ShellIpc::IslandReady if win == crate::native::ISLAND_WINDOW => native.push_island_state(),
                        ShellIpc::IslandExpand { expanded } if win == crate::native::ISLAND_WINDOW => native.set_island_expanded(expanded),
                        ShellIpc::IslandReady | ShellIpc::IslandExpand { .. } => tracing::debug!(%win, "an island message from a window that is not the island"),
                        ShellIpc::MenubarAction { op, params } => {
                            native.hide_menubar();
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
                                    let _ = proxy.send_event(UserEvent::Quit);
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
                        ShellIpc::LaunchSystemApp { path } => {
                            native.hide_palette();
                            if let Err(e) = crate::sysapps::launch_app(&path) {
                                tracing::warn!("could not launch application: {}", e.message);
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
                        ShellIpc::AppMenuSync { title, items } => {
                            #[cfg(target_os = "macos")]
                            if let Some(mc) = &menu_target {
                                mc.update_app_menu(&title, &items);
                            }
                            #[cfg(not(target_os = "macos"))]
                            let _ = (title, items);
                        }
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
                                    native.toggle_palette(target);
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
            Event::UserEvent(UserEvent::Background(snap)) => {
                native.sync_background_snapshot(&snap);
                native.sync_island(target);
                bgrt.apply(snap);
            }
            Event::UserEvent(UserEvent::WorkspaceChanged(ws)) => native.set_pop_workspace(target, &ws),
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
                    let _ = proxy.send_event(UserEvent::Quit);
                }
            },
            Event::UserEvent(UserEvent::TrayPopover { x, y, w, h }) => {
                native.toggle_menubar(target, x, y, w, h);
            }
            Event::UserEvent(UserEvent::Quit) | Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                last_normal = native.main_state(last_normal);
                finisher.finish(&mut native, last_normal);
                exit = true;
            }
            // A window lost the keyboard: its shell closes pop-up menus. The hook only evaluates a script; it never moves focus.
            Event::WindowEvent { window_id, event: WindowEvent::Focused(false), .. } => {
                if let Some(id) = native.window_id_of(window_id).map(str::to_string) {
                    native.glass_key(&id, false);
                    native.window_blurred(&id);
                }
                crate::notifications::report_windows(&delivery, native.main_visible(), native.pop_count(), false);
            }
            Event::WindowEvent { window_id, event: WindowEvent::Focused(true), .. } => {
                // The window that had the keyboard last answers a host `view.open`: the shells learn when that changes.
                if let Some(id) = native.window_id_of(window_id).map(str::to_string) {
                    native.glass_key(&id, true);
                    if !native.is_aux(&id) {
                        // The OS may nudge a window while it activates: that is not a drag towards another window.
                        magnet_state.note_focused(&id, Instant::now());
                        if native.focused(&id) {
                            native.push_windows(None);
                        }
                    }
                }
                crate::notifications::report_windows(&delivery, native.main_visible(), native.pop_count(), true);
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
                    if !native.is_aux(&id) {
                        if id == MAIN_WINDOW {
                            dirty = true;
                        } else if !native.is_inspector(&id) {
                            native.window_changed(&id);
                        }
                        // Magnetic proximity: the window being moved is the source, whichever it is.
                        if !native.is_inspector(&id) {
                            // Only a drag starts an offer: windows also report moves when they get the keyboard (Cmd-`).
                            let mouse_down = mouse_released().map(|released| !released);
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
        bgrt.sync_dock(&native, target);
        native.tick_occlusion();
        let now = Instant::now();
        // The person let go of a window near another one: its shell starts the attach countdown.
        if magnet_state.waiting_for_release() {
            push_magnet(&native, magnet_state.tick(mouse_released(), now));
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
                last_normal.save(&profile);
            }
        }
        if now >= next_memory_sample {
            next_memory_sample = now + MEMORY_SAMPLE_EVERY;
            if let Some(level) = memory_pressure.observe(crate::memory_pressure::sample(), now) {
                sink.emit(HostEvent::new("memoryPressure", json!({ "level": level.as_str() })));
            }
        }
        if native.needs_tick() || dirty {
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
            let until = match *control_flow {
                ControlFlow::WaitUntil(u) => u.min(next_memory_sample),
                _ => next_memory_sample,
            };
            // Finer than the tick: the release of a window dragged near another, and unanswered transfers.
            let until = if magnet_state.waiting_for_release() { until.min(now + magnet::POLL) } else { until };
            let until = pending_sends.next_deadline().map_or(until, |t| until.min(t));
            *control_flow = ControlFlow::WaitUntil(until);
        }
    });

    #[cfg(target_os = "macos")]
    drop(menu_target);
    // The icon first (it must not outlive the process on any OS), then views, then window, then the runtime.
    drop(bgrt);
    drop(native);
    rt.shutdown_timeout(Duration::from_secs(2));
    Ok(())
}

/// Stops the host and saves state once, whichever way the app ends.
struct Finisher {
    running: Option<RunningHost>,
    rt: tokio::runtime::Handle,
    profile: std::path::PathBuf,
    done: bool,
}

impl Finisher {
    fn finish(&mut self, native: &mut Native, state: WindowState) {
        if self.done {
            return;
        }
        self.done = true;
        native.shutdown();
        state.save(&self.profile);
        if let Some(running) = self.running.take() {
            let rt = self.rt.clone();
            let _ = rt.block_on(async { tokio::time::timeout(Duration::from_secs(5), running.stop()).await });
        }
    }
}

/// Turn the host's `context.changed` events into [`UserEvent::WorkspaceChanged`]. A lagging receiver skips ahead (the
/// next change still arrives, and the main thread ignores a repeat of the workspace it has). Ends with the host.
async fn watch_workspace(mut events: tokio::sync::broadcast::Receiver<HostEvent>, proxy: EventLoopProxy<UserEvent>) {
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
async fn wait_for_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        if let Ok(mut term) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = term.recv() => {}
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    #[test]
    fn pending_send_resolves_for_the_right_nonce_and_window() {
        let mut p = PendingSends::default();
        let t0 = Instant::now();
        assert!(p.add("s-1", "win_2", "main", false, 3, t0));
        assert!(!p.add("s-1", "win_3", "main", false, 1, t0), "a nonce in use is refused");
        // an unknown nonce, and an answer from a window the views did not go to (even the source itself), are ignored
        assert_eq!(p.answer("s-9", "main", &[0], t0 + ms(10)), None);
        assert_eq!(p.answer("s-1", "win_3", &[0, 1, 2], t0 + ms(10)), None);
        assert_eq!(p.answer("s-1", "win_2", &[0, 1, 2], t0 + ms(10)), None);
        // the target's answer resolves it, once; indexes beyond what was sent are dropped
        let done = p.answer("s-1", "main", &[2, 0, 7, 2], t0 + ms(20)).unwrap();
        assert_eq!(done, SendOutcome { from: "win_2".into(), to: "main".into(), accepted: vec![0, 2], close_source: false });
        assert_eq!(p.answer("s-1", "main", &[0], t0 + ms(30)), None);
        assert_eq!(p.next_deadline(), None);
    }

    #[test]
    fn pending_send_closes_the_source_only_when_every_view_was_accepted() {
        let mut p = PendingSends::default();
        let t0 = Instant::now();
        let mut outcome = |nonce: &str, close: bool, accepted: &[usize]| {
            assert!(p.add(nonce, "win_2", "win_3", close, 2, t0));
            p.answer(nonce, "win_3", accepted, t0).unwrap().close_source
        };
        assert!(outcome("a", true, &[0, 1]));
        assert!(outcome("b", true, &[1, 0, 1]), "order and repeats do not matter");
        assert!(!outcome("c", true, &[0]), "one view stayed behind: the window stays");
        assert!(!outcome("d", true, &[]));
        assert!(!outcome("e", true, &[0, 5]), "an index that was never sent is not a view");
        assert!(!outcome("f", false, &[0, 1]), "not asked to close");
    }

    #[test]
    fn pending_send_expires_after_answer_ms() {
        let mut p = PendingSends::default();
        let t0 = Instant::now();
        assert!(p.add("s-1", "win_2", "main", true, 1, t0));
        assert!(p.add("s-2", "win_3", "main", true, 1, t0 + ms(500)));
        assert_eq!(p.next_deadline(), Some(t0 + ms(ANSWER_MS)));
        assert!(p.expire(t0 + ms(ANSWER_MS - 1)).is_empty());
        // an answer that comes too late moves nothing and closes nothing; the source hears from the expiry
        assert_eq!(p.answer("s-1", "main", &[0], t0 + ms(ANSWER_MS)), None);
        assert_eq!(p.expire(t0 + ms(ANSWER_MS)), vec![("s-1".to_string(), "win_2".to_string())]);
        assert!(p.expire(t0 + ms(ANSWER_MS)).is_empty(), "told once");
        // the other is still in time
        assert!(p.answer("s-2", "main", &[0], t0 + ms(ANSWER_MS)).unwrap().close_source);
    }

    #[test]
    fn pending_send_fails_when_a_window_closes_and_stays_bounded() {
        let mut p = PendingSends::default();
        let t0 = Instant::now();
        assert!(p.add("a", "win_2", "win_3", true, 1, t0));
        assert!(p.add("b", "win_3", "main", true, 1, t0));
        assert!(p.add("c", "main", "win_4", false, 1, t0));
        // win_3 closes: what was on its way there failed (the source is told); what it sent is forgotten
        assert_eq!(p.window_closed("win_3"), vec![("a".to_string(), "win_2".to_string())]);
        assert_eq!(p.answer("b", "main", &[0], t0), None);
        assert!(p.answer("c", "win_4", &[0], t0).is_some());
        for i in 0..MAX_PENDING_SENDS {
            assert!(p.add(&format!("n{i}"), "win_2", "main", false, 1, t0));
        }
        assert!(!p.add("one-too-many", "win_2", "main", false, 1, t0));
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
}
