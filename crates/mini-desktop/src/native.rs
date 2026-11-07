//! Everything that touches a window or a webview. Runs on the main thread only.
//!
//! Layout: the shell webview fills the window; every child (browser tab) is a native webview placed
//! over it by [`NativeCmd::SetBounds`]. macOS: `WebViewBuilder::build_as_child` (an `NSView` subview of
//! the window's content view). Linux: a `GtkOverlay` in tao's vbox; the shell is its main child and each
//! tab is an overlay child positioned with alignment, margins and a size request. Windows: like macOS, a
//! child HWND (wry's `build_as_child`) per page, moved with `set_bounds`; one WebView2 environment and one
//! profile per store.

use crate::cap::NativeCmd;
use crate::events::{Emitter, EventSink};
use crate::geometry::{self, Viewport};
use crate::occlusion::{Effect, Occlusion, Shot};
use crate::ops::{allow_child_navigation, allow_shell_navigation, host_of, scheme_of, Bounds, Store};
use crate::registry::Registry;
use crate::scripts;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tao::window::Window;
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
pub type Reply = tokio::sync::oneshot::Sender<MiniResult<Value>>;
type ReplySlot = Arc<Mutex<Option<Reply>>>;

/// Things that finish later on the main thread and must come back to [`Native`] through the event loop.
#[derive(Debug)]
pub enum NativeNote {
    /// A snapshot for occlusion: base64 PNG, or why it failed.
    Shot { gen: u64, id: String, png: Result<String, String> },
    /// The shell page started loading (a reload): whatever it held is gone.
    ShellLoading,
}

/// Posts a [`NativeNote`] to the event loop.
pub type Notify = Arc<dyn Fn(NativeNote) + Send + Sync>;

/// Done callback of a snapshot: base64 PNG or an error message.
type SnapDone = Box<dyn FnOnce(Result<String, String>) + 'static>;

/// Fixed identifiers of the persistent website data stores on macOS 14+ (older systems share the default store).
#[cfg(target_os = "macos")]
const SHELL_STORE_ID: [u8; 16] = *b"mini.store.shell";
#[cfg(target_os = "macos")]
const PERSONAL_STORE_ID: [u8; 16] = *b"mini.store.perso";
#[cfg(target_os = "macos")]
const AGENT_STORE_ID: [u8; 16] = *b"mini.store.agent";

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
        Contexts { shell: make("shell"), personal: make("personal"), agent: make("agent") }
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
    store: Store,
    /// Last bounds the app asked for, in shell CSS pixels (where a snapshot is painted).
    bounds: Bounds,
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

/// Which page is the "current" one in a store; Linux shares one download hook per store, so it
/// attributes a download to the page that was active last.
type ActiveMap = Arc<Mutex<HashMap<Store, String>>>;

pub struct Native {
    // Field order is drop order: pages first, then the shell view, then contexts, then the window.
    children: HashMap<String, Child>,
    #[cfg(any(target_os = "linux", windows))]
    keepers: HashMap<Store, Keeper>,
    main: WebView,
    contexts: Contexts,
    /// Linux: the overlay holding the shell view and the pages. macOS: nothing extra.
    #[allow(dead_code)]
    layer: Layer,
    /// Stores that already have a download hook (Linux shares one hook per store; unused on macOS).
    download_hook_stores: HashSet<Store>,
    window: Rc<Window>,
    registry: Registry,
    sink: Arc<dyn EventSink>,
    active: ActiveMap,
    downloads: Option<PathBuf>,
    notify: Notify,
    occlusion: Occlusion,
    viewport: Viewport,
    /// Windows: what is behind the window (Mica, Acrylic or nothing).
    #[cfg(windows)]
    backdrop: crate::win::Backdrop,
}

pub struct MainView<'a> {
    pub window: Rc<Window>,
    pub profile: &'a Path,
    pub host_url: String,
    pub token: String,
    pub dev_tools: bool,
    pub ipc: Box<dyn Fn(String) + 'static>,
    pub notify: Notify,
    /// The window is glass: the shell keeps its chrome transparent (macOS vibrancy, Windows Mica or Acrylic).
    pub vibrant: bool,
    #[cfg(windows)]
    pub backdrop: crate::win::Backdrop,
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
        let MainView { window, profile, host_url, token, dev_tools, ipc, notify, vibrant, #[cfg(windows)] backdrop } = view;
        #[allow(unused_mut)]
        let mut contexts = Contexts::new(profile);

        let platform = if cfg!(target_os = "macos") {
            "macos"
        } else if cfg!(windows) {
            "windows"
        } else {
            "linux"
        };
        let size = window.inner_size().to_logical::<f64>(window.scale_factor());
        let full = Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height };

        let nav_host = host_url.clone();
        let ext_host = host_url.clone();
        // Per-launch secret the shell's init script (main frame only) adds to every IPC message.
        let ipc_nonce = crate::ipc::new_nonce();
        let ipc_check = ipc_nonce.clone();
        let reload_note = notify.clone();
        let builder = {
            #[cfg(target_os = "linux")]
            let b = WebViewBuilder::new_with_web_context(&mut contexts.shell);
            #[cfg(target_os = "macos")]
            let b = WebViewBuilder::new().with_data_store_identifier(SHELL_STORE_ID);
            // The shell is a page of Mini, not a browser: no F5, Ctrl+F, Ctrl+P or F12 of Edge's own.
            #[cfg(windows)]
            let b = WebViewBuilder::new_with_web_context(&mut contexts.web).with_profile_name(SHELL_PROFILE).with_browser_accelerator_keys(false);
            b
        }
        .with_url(&host_url)
        .with_initialization_script(scripts::shell_init_script(&token, &host_url, platform, dev_tools, &ipc_nonce, vibrant))
        .with_devtools(dev_tools)
        // macOS and Windows with a backdrop: the window is glass; the shell paints only its cards.
        .with_transparent(vibrant)
        .with_on_page_load_handler(move |event, _url| {
            if matches!(event, PageLoadEvent::Started) {
                reload_note(NativeNote::ShellLoading);
            }
        })
        .with_clipboard(true)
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
        .with_navigation_handler(move |url| {
            let ok = allow_shell_navigation(&nav_host, &url);
            if !ok {
                tracing::debug!(host = ?host_of(&url), "blocked a navigation of the shell");
            }
            ok
        })
        .with_new_window_req_handler(move |url, _features| {
            // `target="_blank"` links in the shell open in the system browser.
            if url.starts_with(&ext_host) {
                return NewWindowResponse::Deny;
            }
            if let Err(e) = crate::ipc::open_external(&url) {
                tracing::debug!("not opening a link from the shell: {}", e.message);
            }
            NewWindowResponse::Deny
        });

        let (main, layer) = Self::build_main(builder, &window)?;
        // Every page shares the shell's WebView2 environment (and so its browser processes).
        #[cfg(windows)]
        {
            contexts.env = Some(main.environment());
        }

        #[cfg(target_os = "macos")]
        {
            // Resize with the window without waiting for our Resized handler.
            use objc2_app_kit::NSAutoresizingMaskOptions;
            let wk = main.webview();
            wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
            // CSS y = 0 must be the window's top edge, not below the (transparent) title bar.
            crate::macos::no_content_insets(&wk);
            // Glass behind the transparent shell, and the traffic lights on the sidebar's first row.
            crate::macos::install_vibrancy(&window);
            crate::macos::place_traffic_lights(&window);
        }
        let _ = main.focus();

        Ok(Native {
            children: HashMap::new(),
            #[cfg(any(target_os = "linux", windows))]
            keepers: HashMap::new(),
            main,
            contexts,
            layer,
            download_hook_stores: HashSet::new(),
            window,
            registry,
            sink,
            active: Arc::new(Mutex::new(HashMap::new())),
            downloads: downloads_dir(),
            notify,
            occlusion: Occlusion::new(),
            viewport: Viewport::default(),
            #[cfg(windows)]
            backdrop,
        })
    }

    #[cfg(any(target_os = "macos", windows))]
    fn build_main(builder: WebViewBuilder<'_>, window: &Window) -> anyhow::Result<(WebView, Layer)> {
        // As a child of the content view / window (not `build`), so child webviews can be stacked on top of it.
        Ok((builder.build_as_child(window)?, ()))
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

    pub fn window(&self) -> &Window {
        &self.window
    }

    pub fn has_children(&self) -> bool {
        !self.children.is_empty()
    }

    /// Keep the shell view as large as the window (macOS child views do not follow the window by themselves),
    /// and re-place the pages: their AppKit frames are measured from the bottom, which moved.
    pub fn resize_main(&mut self) {
        #[cfg(any(target_os = "macos", windows))]
        {
            let size = self.window.inner_size().to_logical::<f64>(self.window.scale_factor());
            let _ = self.main.set_bounds(Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height }.to_rect());
        }
        #[cfg(target_os = "macos")]
        crate::macos::place_traffic_lights(&self.window);
        self.replace_all();
    }

    /// Follow the shell's theme (macOS window appearance, the Windows title bar and Mica; nothing on Linux).
    pub fn set_appearance(&self, appearance: crate::ipc::Appearance) {
        #[cfg(target_os = "macos")]
        crate::macos::set_appearance(&self.window, appearance);
        #[cfg(windows)]
        crate::win::set_appearance(&self.window, appearance, self.backdrop);
        #[cfg(target_os = "linux")]
        let _ = appearance;
    }

    /// The shell reported its viewport size: learn WebKit's top inset (if any) and re-place the pages.
    pub fn set_viewport(&mut self, css_w: f64, css_h: f64) {
        let size = self.window.inner_size().to_logical::<f64>(self.window.scale_factor());
        if self.viewport.learn(size.width, size.height, css_w, css_h) {
            if self.viewport.top_inset > 0.0 {
                tracing::warn!(inset = self.viewport.top_inset, "the shell starts below the window's top; pages are placed with that offset");
            }
            self.replace_all();
        }
    }

    fn replace_all(&mut self) {
        let all: Vec<(String, Bounds)> = self.children.iter().map(|(id, c)| (id.clone(), c.bounds)).collect();
        for (id, b) in all {
            let _ = self.place(&id, b);
        }
    }

    /// Where the pages really are (window logical pixels, top-left origin) and whether they are shown.
    /// For tests and tools (the Linux alignment check).
    pub fn frames(&self) -> Value {
        let mut out: Vec<Value> = self
            .children
            .iter()
            .map(|(id, c)| {
                let (b, shown) = native_frame(&c.view, &self.main, self.window.scale_factor());
                json!({ "id": id, "x": b.x, "y": b.y, "w": b.w, "h": b.h, "visible": shown, "want": { "x": c.bounds.x, "y": c.bounds.y, "w": c.bounds.w, "h": c.bounds.h } })
            })
            .collect();
        out.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        json!({ "frames": out, "occluded": self.occlusion.hiding(), "occlusion": { "active": self.occlusion.active(), "seq": self.occlusion.generation() }, "viewport": { "zoom": self.viewport.zoom, "topInset": self.viewport.top_inset } })
    }

    /// Run a script in the shell and hand its JSON result to `done` (tests and tools only).
    pub fn eval_shell(&self, script: &str, done: Box<dyn FnOnce(String) + Send + 'static>) {
        let slot = Arc::new(Mutex::new(Some(done)));
        let r = self.main.evaluate_script_with_callback(script, move |raw| {
            if let Some(f) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                f(raw);
            }
        });
        if let Err(e) = r {
            tracing::debug!("shell script failed: {e}");
        }
    }

    // ------------------------------------------------------------ occlusion (CONTRACT § 5)

    /// The shell holds (`on`, also its heartbeat) or releases occlusion.
    pub fn occlude(&mut self, on: bool) {
        let fx = if on {
            let visible: Vec<String> = {
                let mut v: Vec<String> = self.children.keys().filter(|id| self.registry.get(id).is_some_and(|e| e.visible)).cloned().collect();
                v.sort();
                v
            };
            self.occlusion.on(visible, Instant::now())
        } else {
            self.occlusion.off()
        };
        self.apply(fx);
    }

    pub fn occlusion_painted(&mut self, seq: u64) {
        let fx = self.occlusion.painted(seq);
        self.apply(fx);
    }

    pub fn note(&mut self, note: NativeNote) {
        match note {
            NativeNote::Shot { gen, id, png } => {
                let shot = match (png, self.children.get(&id)) {
                    (Ok(png), Some(c)) => Some(Shot { id: id.clone(), x: c.bounds.x, y: c.bounds.y, w: c.bounds.w, h: c.bounds.h, png }),
                    (Err(e), _) => {
                        tracing::debug!(page = %id, "snapshot failed: {e}");
                        None
                    }
                    _ => None,
                };
                let fx = self.occlusion.shot(gen, &id, shot, Instant::now());
                self.apply(fx);
            }
            NativeNote::ShellLoading => {
                // A reloaded shell holds nothing: never leave pages hidden behind it.
                let fx = self.occlusion.off();
                self.apply(fx);
            }
        }
    }

    /// Occlusion timers (lost acknowledgement, slow snapshots, expired lease).
    pub fn tick_occlusion(&mut self) {
        let fx = self.occlusion.tick(Instant::now());
        self.apply(fx);
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        self.occlusion.next_deadline()
    }

    fn apply(&mut self, effects: Vec<Effect>) {
        for fx in effects {
            match fx {
                Effect::Snapshot { gen, ids } => {
                    for id in ids {
                        let Some(c) = self.children.get(&id) else {
                            let more = self.occlusion.forget(&id, Instant::now());
                            self.apply(more);
                            continue;
                        };
                        let notify = self.notify.clone();
                        let page = id.clone();
                        snapshot(&c.view, Box::new(move |png| notify(NativeNote::Shot { gen, id: page, png })));
                    }
                }
                Effect::Paint { gen, shots } => {
                    let pages: Vec<Value> = shots.iter().map(Shot::to_json).collect();
                    self.run_in_shell(&scripts::occlusion_script(&json!({ "seq": gen, "pages": pages })));
                }
                Effect::Hide => {
                    for c in self.children.values() {
                        let _ = c.view.set_visible(false);
                    }
                }
                Effect::Show => {
                    for (id, c) in &self.children {
                        if self.registry.get(id).is_some_and(|e| e.visible) {
                            let _ = c.view.set_visible(true);
                        }
                    }
                }
                Effect::Clear { gen } => self.run_in_shell(&scripts::occlusion_script(&json!({ "seq": gen, "pages": [], "done": true }))),
            }
        }
    }

    pub fn reload_main(&self) {
        let _ = self.main.reload();
    }

    pub fn run_in_shell(&self, script: &str) {
        let _ = self.main.evaluate_script(script);
    }

    /// Close every page and release the views (before the window goes away).
    pub fn shutdown(&mut self) {
        let ids: Vec<String> = self.children.keys().cloned().collect();
        for id in ids {
            let _ = self.close(&id);
        }
        #[cfg(any(target_os = "linux", windows))]
        self.keepers.clear();
    }

    /// Notice URL changes that produce no page-load event (single-page apps, `pushState`).
    pub fn tick(&mut self) {
        let changed: Vec<(String, String)> = self
            .children
            .iter()
            .filter_map(|(id, c)| current_url(&c.view).filter(|u| !u.is_empty()).map(|u| (id.clone(), u)))
            .filter(|(id, url)| self.registry.get(id).is_some_and(|e| &e.url != url))
            .collect();
        for (id, url) in changed {
            self.note_url(&id, &url);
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
            NativeCmd::Capture { id } => match self.child(&id) {
                Ok(c) => {
                    let slot = slot.clone();
                    snapshot(
                        &c.view,
                        Box::new(move |png| {
                            if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                                let _ = tx.send(png.map(|p| json!({ "png": p })).map_err(|e| MiniError::internal(format!("Could not capture the page: {e}"))));
                            }
                        }),
                    );
                }
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::CookiesExport { store } => self.cookies_export(store, slot),
            NativeCmd::CookiesImport { store, cookies } => self.cookies_import(store, cookies, slot),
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
            .build_as_child(&*self.window)
            .map_err(|e| MiniError::internal(format!("Could not reach the cookie store: {e}")))?;
        Ok(Keeper { view })
    }

    fn cookies_export(&mut self, store: Store, slot: ReplySlot) {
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

    fn cookies_import(&mut self, store: Store, cookies: Vec<crate::cookies::Cookie>, slot: ReplySlot) {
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

    fn exec_sync(&mut self, cmd: NativeCmd) -> MiniResult<Value> {
        match cmd {
            NativeCmd::Create { id, app_id, view_instance: _, url, bounds, store, visible } => {
                self.create(&id, &app_id, &url, bounds, store, visible)?;
                Ok(json!({ "id": id }))
            }
            NativeCmd::Navigate { id, url } => {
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
            NativeCmd::SetVisible { id, visible } => {
                // While occluded a shown page stays hidden natively until the overlay closes.
                let native = visible && !self.occlusion.hiding();
                self.child(&id)?.view.set_visible(native).map_err(to_mini)?;
                self.registry.set_visible(&id, visible);
                if visible {
                    self.mark_active(&id);
                }
                Ok(json!({}))
            }
            NativeCmd::Back { id } => {
                self.child(&id)?.view.go_back().map_err(to_mini)?;
                Ok(json!({}))
            }
            NativeCmd::Forward { id } => {
                self.child(&id)?.view.go_forward().map_err(to_mini)?;
                Ok(json!({}))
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
            NativeCmd::Eval { .. }
            | NativeCmd::Find { .. }
            | NativeCmd::Fill { .. }
            | NativeCmd::Capture { .. }
            | NativeCmd::CookiesExport { .. }
            | NativeCmd::CookiesImport { .. } => Err(MiniError::internal("deferred command in the synchronous path")),
        }
    }

    /// Put a page where the app asked (`bounds` in shell CSS pixels): shell zoom and top inset, then whole
    /// device pixels, then (macOS) AppKit's bottom-left origin. See [`crate::geometry`].
    fn place(&mut self, id: &str, bounds: Bounds) -> MiniResult<()> {
        let scale = self.window.scale_factor();
        let target = geometry::snap(self.viewport.to_window(bounds), scale);
        let c = self.children.get_mut(id).ok_or_else(|| MiniError::not_found("That page is not open."))?;
        c.bounds = bounds;
        #[cfg(target_os = "macos")]
        {
            crate::macos::set_frame(&c.view.webview(), target);
        }
        #[cfg(target_os = "linux")]
        {
            let gw = c.view.webview();
            place_gtk(&self.layer, id, &gw, target);
        }
        #[cfg(windows)]
        {
            let _ = c.view.set_bounds(target.to_rect());
        }
        if self.occlusion.hiding() {
            // Keep the picture where the page would be.
            if let Some(seq) = self.occlusion.generation() {
                let mv = json!({ "seq": seq, "id": id, "x": bounds.x, "y": bounds.y, "w": bounds.w, "h": bounds.h });
                self.run_in_shell(&scripts::occlusion_move_script(&mv));
            }
        }
        Ok(())
    }

    fn close(&mut self, id: &str) -> MiniResult<()> {
        let removed = self.children.remove(id);
        #[cfg(target_os = "linux")]
        self.layer.positions.borrow_mut().remove(id);
        let fx = self.occlusion.forget(id, Instant::now());
        self.apply(fx);
        let entry = self.registry.remove(id);
        self.active.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, v| v != id);
        // Dropping the WebView destroys it (removes it from the window).
        drop(removed);
        if let Some(e) = entry {
            Emitter { sink: self.sink.clone(), app_id: e.app_id, id: id.to_string() }.emit("closed", Value::Null);
        }
        Ok(())
    }

    fn create(&mut self, id: &str, app_id: &str, url: &str, bounds: Bounds, store: Store, visible: bool) -> MiniResult<()> {
        // The capability removes the registry entry when it gave up waiting; then there is nothing to build.
        if !self.registry.contains(id) {
            return Err(MiniError::new(ErrorCode::Conflict, "The page was cancelled before it opened."));
        }
        let em = Emitter { sink: self.sink.clone(), app_id: app_id.to_string(), id: id.to_string() };
        let reg = self.registry.clone();
        let active = self.active.clone();
        let window = self.window.clone();
        let downloads = self.downloads.clone();
        #[cfg(target_os = "linux")]
        let layer = self.layer.clone();

        // While occluded a new page starts hidden; it appears when the overlay closes.
        let shown = visible && !self.occlusion.hiding();
        let first = geometry::snap(self.viewport.to_window(bounds), self.window.scale_factor());
        // The builder borrows `self.contexts` (Linux); everything else is a clone or a disjoint field.
        let builder = builder_for(&mut self.contexts, store)
            .with_url(url)
            .with_bounds(first.to_rect())
            .with_visible(shown)
            .with_focused(false)
            .with_accept_first_mouse(true)
            .with_back_forward_navigation_gestures(true)
            .with_navigation_handler(|url| allow_child_navigation(&url))
            .with_on_page_load_handler({
                let (em, reg, active, id) = (em.clone(), reg.clone(), active.clone(), id.to_string());
                move |event, url| match event {
                    PageLoadEvent::Started => {
                        active.lock().unwrap_or_else(|e| e.into_inner()).insert(store, id.clone());
                        reg.set_loading(&id, true);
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

        let builder = match downloads {
            Some(dir) => with_download_hooks(builder, store, &em, dir, &mut self.download_hook_stores, &reg, &self.sink, &active),
            None => builder,
        };

        #[cfg(any(target_os = "macos", windows))]
        let view = builder.build_as_child(&*window);
        #[cfg(target_os = "linux")]
        let view = build_overlay_child(builder, &layer, id, first, shown);
        #[cfg(target_os = "linux")]
        let _ = &window;
        let view = view.map_err(|e| MiniError::internal(format!("Could not open the page: {e}")))?;

        self.children.insert(id.to_string(), Child { view, store, bounds });
        self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(store, id.to_string());
        // wry rounds the first frame to whole points (pixels); put it exactly where `place` would.
        #[cfg(any(target_os = "macos", windows))]
        self.place(id, bounds)?;
        Ok(())
    }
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
    }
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
    }
}

#[cfg(target_os = "linux")]
fn builder_for(contexts: &mut Contexts, store: Store) -> WebViewBuilder<'_> {
    match store {
        Store::Personal => WebViewBuilder::new_with_web_context(&mut contexts.personal),
        Store::Agent => WebViewBuilder::new_with_web_context(&mut contexts.agent),
        Store::Private => WebViewBuilder::new().with_incognito(true),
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
    let shared = cfg!(target_os = "linux") && store != Store::Private;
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

/// Take a PNG snapshot of a page as it is on screen. The callback runs later, on the main thread.
/// macOS: `WKWebView takeSnapshotWithConfiguration`. Linux: `webkit_web_view_get_snapshot`. Windows:
/// `CoreWebView2.CapturePreview`.
fn snapshot(view: &WebView, done: SnapDone) {
    #[cfg(target_os = "macos")]
    {
        crate::macos::snapshot(&view.webview(), done);
    }
    #[cfg(windows)]
    {
        crate::win::capture_png(&view.webview(), done);
    }
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::WebViewExt as _;
        let wk = view.webview();
        wk.snapshot(webkit2gtk::SnapshotRegion::Visible, webkit2gtk::SnapshotOptions::NONE, None::<&gtk::gio::Cancellable>, move |res| {
            done(res.map_err(|e| e.to_string()).and_then(|surface| surface_to_png(&surface)));
        });
    }
}

/// A cairo surface (WebKitGTK snapshot) as base64 PNG.
#[cfg(target_os = "linux")]
fn surface_to_png(surface: &gtk::cairo::Surface) -> Result<String, String> {
    use base64::Engine as _;
    let image = gtk::cairo::ImageSurface::try_from(surface.clone()).map_err(|_| "the snapshot is not an image".to_string())?;
    let (w, h) = (image.width(), image.height());
    if w <= 0 || h <= 0 {
        return Err("the snapshot is empty".into());
    }
    let pixbuf = gtk::gdk::pixbuf_get_from_surface(surface, 0, 0, w, h).ok_or("could not read the snapshot")?;
    let png = pixbuf.save_to_bufferv("png", &[]).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(png))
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
    }
}

/// The WebKitGTK cookie manager of the web context a page belongs to.
#[cfg(target_os = "linux")]
fn cookie_manager(view: &WebView) -> Option<webkit2gtk::CookieManager> {
    use webkit2gtk::{WebViewExt as _, WebsiteDataManagerExt as _};
    view.webview().website_data_manager().and_then(|m| m.cookie_manager())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downloads_stay_in_the_downloads_folder() {
        let dl = Path::new("/home/me/Downloads");
        assert_eq!(confine_download(dl, Path::new("/home/me/Downloads/a.pdf")), PathBuf::from("/home/me/Downloads/a.pdf"));
        assert_eq!(confine_download(dl, Path::new("/etc/cron.d/evil")), PathBuf::from("/home/me/Downloads/evil"));
        assert_eq!(confine_download(dl, Path::new("/home/me/Downloads/sub/x.zip")), PathBuf::from("/home/me/Downloads/x.zip"));
        assert_eq!(confine_download(dl, Path::new("/")), PathBuf::from("/home/me/Downloads/download"));
        assert_eq!(confine_download(dl, Path::new("..")), PathBuf::from("/home/me/Downloads/download"));
    }
}
