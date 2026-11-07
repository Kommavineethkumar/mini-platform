//! The desktop process: host on a tokio runtime (background threads), Tao event loop on the main thread.

use crate::cap::{janitor, Core, MainThread, NativeCmd, Timeouts, WebviewCap};
use crate::events::{EventSink, HostSink};
use crate::ipc::{self, ShellIpc, WindowOp};
use crate::native::{MainView, Native, NativeNote, Notify, Reply};
use crate::registry::Registry;
use crate::window_state::{MonitorRect, WindowState, MIN_HEIGHT, MIN_WIDTH};
use crate::{scripts, DesktopOptions};
use anyhow::Context as _;
use mini_contract::{BoxFuture, Capability, Event as HostEvent, HostEnv, MiniError, MiniResult};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::rc::Rc;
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

/// Menu commands that the shell handles (only the macOS menu bar sends them).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) enum MenuAction {
    Settings,
    ToggleSidebar,
    Reload,
}

/// Messages to the main thread.
pub(crate) enum UserEvent {
    Native(NativeCmd, Reply),
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Menu(MenuAction),
    /// A shell message that needs the window state (occlusion, viewport, appearance).
    Shell(ShellIpc),
    /// Something finished on the main thread (a snapshot, a shell reload).
    Note(NativeNote),
    /// Tests and tools: look at the window from another thread.
    Probe(Probe),
    Quit,
}

pub(crate) enum Probe {
    ShellEval(String, tokio::sync::oneshot::Sender<String>),
    Frames(tokio::sync::oneshot::Sender<Value>),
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
}

impl Ready {
    /// Run a script in the shell page and get its JSON result text (tests and tools only).
    pub async fn shell_eval(&self, script: &str) -> Option<String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.proxy.lock().unwrap_or_else(|e| e.into_inner()).send_event(UserEvent::Probe(Probe::ShellEval(script.to_string(), tx))).ok()?;
        tokio::time::timeout(Duration::from_secs(10), rx).await.ok()?.ok()
    }

    /// Where the native pages really are: `{frames:[{id,x,y,w,h,visible,want}], occluded, viewport}` in window
    /// logical pixels (tests and tools only).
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
        .with_maximized(saved.maximized);
    if let (Some(x), Some(y)) = (saved.x, saved.y) {
        wb = wb.with_position(LogicalPosition::new(x, y));
    }
    #[cfg(target_os = "macos")]
    {
        use tao::platform::macos::WindowBuilderExtMacOS;
        // Traffic lights float over the sidebar; the shell draws the rest of the title bar.
        wb = wb.with_titlebar_transparent(true).with_fullsize_content_view(true).with_title_hidden(true);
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

    // Requests from the shell page.
    let ipc_handler: Box<dyn Fn(String)> = {
        let window = window.clone();
        let proxy = proxy.clone();
        Box::new(move |body| match ipc::parse(&body) {
            Ok(ShellIpc::Window(WindowOp::Minimize)) => window.set_minimized(true),
            Ok(ShellIpc::Window(WindowOp::Zoom)) => window.set_maximized(!window.is_maximized()),
            Ok(ShellIpc::Window(WindowOp::Close)) => {
                let _ = proxy.send_event(UserEvent::Quit);
            }
            Ok(ShellIpc::Window(WindowOp::StartDrag)) => {
                let _ = window.drag_window();
            }
            Ok(ShellIpc::OpenExternal(url)) => {
                if let Err(e) = ipc::open_external(&url) {
                    tracing::debug!("could not open a link: {}", e.message);
                }
            }
            // These need the pages: handled in the event loop (we are inside a webview callback here).
            Ok(msg @ (ShellIpc::Occlude { .. } | ShellIpc::OcclusionPainted { .. } | ShellIpc::Viewport { .. } | ShellIpc::Window(WindowOp::Appearance(_)))) => {
                let _ = proxy.send_event(UserEvent::Shell(msg));
            }
            Err(e) => tracing::debug!("ignored a shell message: {}", e.message),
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
            window: window.clone(),
            profile: &profile,
            host_url: host_url.clone(),
            token: running.shell_token.clone(),
            dev_tools: opts.dev_tools,
            ipc: ipc_handler,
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
        });
    }

    let mut finisher = Finisher { running: Some(running), rt: rt.handle().clone(), profile: profile.clone(), done: false };
    let mut last_normal = saved;
    let mut dirty = false;
    let mut next_tick = Instant::now() + TICK;
    #[cfg(target_os = "macos")]
    let mut menu_target = None;
    #[cfg(target_os = "macos")]
    let menu_proxy = proxy.clone();
    let title = opts.title.clone();
    let dev = opts.dev_tools;
    let _ = (&title, dev);

    event_loop.run_return(|event, _target, control_flow| {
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
                native.resize_main();
            }
            Event::UserEvent(UserEvent::Native(cmd, reply)) => native.exec(cmd, reply),
            Event::UserEvent(UserEvent::Shell(msg)) => match msg {
                ShellIpc::Occlude { on } => native.occlude(on),
                ShellIpc::OcclusionPainted { seq } => native.occlusion_painted(seq),
                ShellIpc::Viewport { w, h } => native.set_viewport(w, h),
                ShellIpc::Window(WindowOp::Appearance(a)) => native.set_appearance(a),
                _ => {}
            },
            Event::UserEvent(UserEvent::Note(note)) => native.note(note),
            Event::UserEvent(UserEvent::Probe(Probe::ShellEval(script, tx))) => native.eval_shell(&script, Box::new(move |r| {
                let _ = tx.send(r);
            })),
            Event::UserEvent(UserEvent::Probe(Probe::Frames(tx))) => {
                let _ = tx.send(native.frames());
            }
            Event::UserEvent(UserEvent::Menu(action)) => match action {
                MenuAction::Settings => sink.emit(HostEvent::new("view.open", json!({ "appId": "core", "viewId": "settings", "slot": "pane" }))),
                MenuAction::ToggleSidebar => native.run_in_shell(&scripts::shell_command_script("toggleSidebar")),
                MenuAction::Reload => native.reload_main(),
            },
            Event::UserEvent(UserEvent::Quit) | Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                last_normal = capture(native.window(), last_normal);
                finisher.finish(&mut native, last_normal);
                exit = true;
            }
            Event::WindowEvent { event: WindowEvent::Resized(_), .. } => {
                native.resize_main();
                dirty = true;
            }
            Event::WindowEvent { event: WindowEvent::Moved(_), .. } => dirty = true,
            // The Dock's Quit (macOS) ends the loop without a Quit message from us.
            Event::LoopDestroyed => {
                last_normal = capture(native.window(), last_normal);
                finisher.finish(&mut native, last_normal);
            }
            _ => {}
        }

        if exit {
            *control_flow = ControlFlow::Exit;
            return;
        }
        native.tick_occlusion();
        let now = Instant::now();
        if now >= next_tick {
            next_tick = now + TICK;
            native.tick();
            if dirty {
                dirty = false;
                last_normal = capture(native.window(), last_normal);
                last_normal.save(&profile);
            }
        }
        if native.has_children() || dirty {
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
    });

    #[cfg(target_os = "macos")]
    drop(menu_target);
    // Views, then window, then the runtime.
    drop(native);
    drop(window);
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

/// Current geometry, unless the window is maximized, fullscreen or minimized (then keep the last normal size).
fn capture(window: &Window, last: WindowState) -> WindowState {
    let maximized = window.is_maximized();
    if maximized || window.fullscreen().is_some() || window.is_minimized() {
        return WindowState { maximized, ..last };
    }
    let sf = window.scale_factor();
    let size = window.inner_size().to_logical::<f64>(sf);
    let pos = window.outer_position().ok().map(|p| p.to_logical::<f64>(sf));
    WindowState { width: size.width, height: size.height, x: pos.map(|p| p.x), y: pos.map(|p| p.y), maximized: false }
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
