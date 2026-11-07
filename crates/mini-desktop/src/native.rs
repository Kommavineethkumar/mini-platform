//! Everything that touches a window or a webview. Runs on the main thread only.
//!
//! Layout: the shell webview fills the window; every child (browser tab) is a native webview placed
//! over it by [`NativeCmd::SetBounds`]. macOS: `WebViewBuilder::build_as_child` (an `NSView` subview of
//! the window's content view). Linux: a `GtkOverlay` in tao's vbox; the shell is its main child and each
//! tab is an overlay child positioned with alignment, margins and a size request.

use crate::cap::NativeCmd;
use crate::events::{Emitter, EventSink};
use crate::ops::{allow_child_navigation, allow_shell_navigation, host_of, scheme_of, Bounds, Store};
use crate::registry::Registry;
use crate::scripts;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use tao::window::Window;
use wry::{NewWindowResponse, PageLoadEvent, WebView, WebViewBuilder};

#[cfg(target_os = "linux")]
use gtk::prelude::*;
#[cfg(target_os = "linux")]
use wry::{WebViewBuilderExtUnix, WebViewExtUnix};
#[cfg(target_os = "macos")]
use wry::{WebViewBuilderExtDarwin, WebViewExtMacOS};

/// Reply channel for one native command.
pub type Reply = tokio::sync::oneshot::Sender<MiniResult<Value>>;
type ReplySlot = Arc<Mutex<Option<Reply>>>;

/// Fixed identifiers of the persistent website data stores on macOS 14+ (older systems share the default store).
#[cfg(target_os = "macos")]
const SHELL_STORE_ID: [u8; 16] = *b"mini.store.shell";
#[cfg(target_os = "macos")]
const PERSONAL_STORE_ID: [u8; 16] = *b"mini.store.perso";
#[cfg(target_os = "macos")]
const AGENT_STORE_ID: [u8; 16] = *b"mini.store.agent";

/// Per-store persistent web contexts (Linux). On macOS the data stores are selected by identifier.
struct Contexts {
    #[cfg(target_os = "linux")]
    shell: wry::WebContext,
    #[cfg(target_os = "linux")]
    personal: wry::WebContext,
    #[cfg(target_os = "linux")]
    agent: wry::WebContext,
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
}

#[cfg(target_os = "linux")]
fn restrict(dir: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
}

struct Child {
    view: WebView,
    store: Store,
}

#[cfg(target_os = "linux")]
type Layer = gtk::Overlay;
#[cfg(target_os = "macos")]
type Layer = ();

/// Which page is the "current" one in a store; Linux shares one download hook per store, so it
/// attributes a download to the page that was active last.
type ActiveMap = Arc<Mutex<HashMap<Store, String>>>;

pub struct Native {
    // Field order is drop order: pages first, then the shell view, then contexts, then the window.
    children: HashMap<String, Child>,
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
}

pub struct MainView<'a> {
    pub window: Rc<Window>,
    pub profile: &'a Path,
    pub host_url: String,
    pub token: String,
    pub dev_tools: bool,
    pub ipc: Box<dyn Fn(String) + 'static>,
}

/// `$HOME/Downloads`, created on demand.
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
        let MainView { window, profile, host_url, token, dev_tools, ipc } = view;
        #[allow(unused_mut)]
        let mut contexts = Contexts::new(profile);

        let platform = if cfg!(target_os = "macos") { "macos" } else { "linux" };
        let size = window.inner_size().to_logical::<f64>(window.scale_factor());
        let full = Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height };

        let nav_host = host_url.clone();
        let ext_host = host_url.clone();
        // Per-launch secret the shell's init script (main frame only) adds to every IPC message.
        let ipc_nonce = crate::ipc::new_nonce();
        let ipc_check = ipc_nonce.clone();
        let builder = {
            #[cfg(target_os = "linux")]
            let b = WebViewBuilder::new_with_web_context(&mut contexts.shell);
            #[cfg(target_os = "macos")]
            let b = WebViewBuilder::new().with_data_store_identifier(SHELL_STORE_ID);
            b
        }
        .with_url(&host_url)
        .with_initialization_script(scripts::shell_init_script(&token, &host_url, platform, dev_tools, &ipc_nonce))
        .with_devtools(dev_tools)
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

        #[cfg(target_os = "macos")]
        {
            // Resize with the window without waiting for our Resized handler.
            use objc2_app_kit::NSAutoresizingMaskOptions;
            let wk = main.webview();
            wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
        }
        let _ = main.focus();

        Ok(Native {
            children: HashMap::new(),
            main,
            contexts,
            layer,
            download_hook_stores: HashSet::new(),
            window,
            registry,
            sink,
            active: Arc::new(Mutex::new(HashMap::new())),
            downloads: downloads_dir(),
        })
    }

    #[cfg(target_os = "macos")]
    fn build_main(builder: WebViewBuilder<'_>, window: &Window) -> anyhow::Result<(WebView, Layer)> {
        // As a child of the content view (not `build`), so child webviews can be stacked on top of it.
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
        Ok((view, overlay))
    }

    pub fn window(&self) -> &Window {
        &self.window
    }

    pub fn has_children(&self) -> bool {
        !self.children.is_empty()
    }

    /// Keep the shell view as large as the window (macOS child views do not follow the window by themselves).
    pub fn resize_main(&self) {
        #[cfg(target_os = "macos")]
        {
            let size = self.window.inner_size().to_logical::<f64>(self.window.scale_factor());
            let _ = self.main.set_bounds(Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height }.to_rect());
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
            other => {
                let r = self.exec_sync(other);
                answer(&slot, r);
            }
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
                self.child(&id)?.view.set_visible(visible).map_err(to_mini)?;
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
            NativeCmd::Eval { .. } | NativeCmd::Find { .. } | NativeCmd::Fill { .. } => Err(MiniError::internal("deferred command in the synchronous path")),
        }
    }

    fn place(&self, id: &str, bounds: Bounds) -> MiniResult<()> {
        let c = self.child(id)?;
        #[cfg(target_os = "macos")]
        {
            c.view.set_bounds(bounds.to_rect()).map_err(to_mini)?;
        }
        #[cfg(target_os = "linux")]
        {
            let gw = c.view.webview();
            place_gtk(&gw, bounds);
        }
        Ok(())
    }

    fn close(&mut self, id: &str) -> MiniResult<()> {
        let removed = self.children.remove(id);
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

        // The builder borrows `self.contexts` (Linux); everything else is a clone or a disjoint field.
        let builder = builder_for(&mut self.contexts, store)
            .with_url(url)
            .with_bounds(bounds.to_rect())
            .with_visible(visible)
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

        #[cfg(target_os = "macos")]
        let view = builder.build_as_child(&*window);
        #[cfg(target_os = "linux")]
        let view = build_overlay_child(builder, &layer, id, bounds, visible);
        #[cfg(target_os = "linux")]
        let _ = &window;
        let view = view.map_err(|e| MiniError::internal(format!("Could not open the page: {e}")))?;

        self.children.insert(id.to_string(), Child { view, store });
        self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(store, id.to_string());
        Ok(())
    }
}

/// Position an overlay child: alignment is START/START, so margins are x/y and the size request is w/h.
#[cfg(target_os = "linux")]
fn place_gtk(widget: &impl IsA<gtk::Widget>, b: Bounds) {
    let (x, y, w, h) = b.to_px();
    widget.set_margin_start(x.clamp(0, 32_000));
    widget.set_margin_top(y.clamp(0, 32_000));
    widget.set_size_request(w, h);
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
fn build_overlay_child(builder: WebViewBuilder<'_>, overlay: &gtk::Overlay, id: &str, bounds: Bounds, visible: bool) -> wry::Result<WebView> {
    let scratch = gtk::Box::new(gtk::Orientation::Vertical, 0);
    let view = builder.build_gtk(&scratch)?;
    let gw = view.webview();
    scratch.remove(&gw);
    gw.set_widget_name(id);
    gw.set_halign(gtk::Align::Start);
    gw.set_valign(gtk::Align::Start);
    place_gtk(&gw, bounds);
    overlay.add_overlay(&gw);
    view.set_visible(visible)?;
    Ok(view)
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
    #[cfg(target_os = "linux")]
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
