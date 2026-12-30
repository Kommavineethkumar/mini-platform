//! The `host.webview` capability: validates a call, checks who owns the page, and hands a native
//! command to the main thread (behind the [`MainThread`] trait, so the routing is testable without a window).

use crate::automation::{Answer, AutoOp, CaptureArea, CookiePolicy, ImageFormat, RawEvent};
use crate::ops::{Bounds, Op, PdfOptions, Secret, Store};
use crate::registry::{Entry, Registry};
use mini_contract::{
    new_id, Actor, BoxFuture, CapCall, CapOutput, Capability, Context, ErrorCode, HostEnv, MiniError, MiniResult, SideEffect,
};
use mini_host::engines::stay_out::StayOut;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

/// The id of a page to come.
pub fn new_page_id() -> String {
    new_id("wv")
}

/// A validated, ownership-checked request for the main thread.
#[derive(Debug)]
pub enum NativeCmd {
    Create { id: String, app_id: String, view_instance: String, window: String, url: String, bounds: Bounds, store: Store, visible: bool, third_party: Option<CookiePolicy>, start_ground: Option<String>, start_hold: Vec<String>, stay_out: Option<StayOut>, way_out: Option<u16>, page_menu: bool, popups: bool, popup: bool },
    Adopt { id: String, app_id: String, view_instance: String, fence: Option<u64> },
    /// Recheck ownership on the UI thread, after any earlier queued adoption has completed. `gen`: the page's ownership
    /// generation when the command was queued; any adoption since (even one back to `view_instance`) refuses it.
    Owned { id: String, app_id: String, view_instance: String, gen: u64, command: Box<NativeCmd> },
    Navigate { id: String, url: String },
    /// `radius`: bottom-corner radius in shell CSS px (macOS rounds the page's two bottom corners; elsewhere ignored).
    SetBounds { id: String, bounds: Bounds, radius: f64 },
    SetMuted { id: String, muted: bool },
    /// `setBlocked` (BRW-20): third-party hosts the page may not load from; empty lifts the block.
    SetBlocked { id: String, hosts: Vec<String> },
    SetVisible { id: String, visible: bool },
    /// Put this page above the other pages of its window. Order otherwise follows when each was opened.
    Front { id: String },
    Back { id: String },
    Forward { id: String },
    Reload { id: String },
    Stop { id: String },
    /// By the download's own record, not the page's: it goes on after its page is closed.
    CancelDownload { id: String, app: String, download: String },
    Close { id: String },
    Eval { id: String, script: String },
    Find { id: String, text: String, backwards: bool },
    Fill { id: String, username: Secret, password: Secret },
    Zoom { id: String, factor: f64 },
    /// `{mime, data, width, height, scale}`: base64 image of the page (no `data:` prefix). `area` is already
    /// resolved (never a ref): the viewport, the whole page, or a rectangle in viewport CSS pixels.
    Capture { id: String, area: CaptureArea, format: ImageFormat, quality: u8 },
    /// Print the page (CR IDE3). `pdf: None` opens the system print dialog and replies `{}` once it is shown;
    /// `Some` replies `{mime: "application/pdf", data}` (base64). Engines that cannot print answer `unsupported`.
    Print { id: String, pdf: Option<PdfOptions> },
    /// Run `__miniAutomation.<func>(...args)` (assets/automation/page-agent.js) in the page's isolated world.
    /// Replies with the JSON text the agent returned (see [`crate::automation::unwrap_agent`]).
    Agent { id: String, func: String, args: Vec<Value> },
    /// `{frames:[…]}` (the agent's list, or the engine's own where it knows more).
    Frames { id: String },
    /// Send these as native input to the page. Replies `{trusted: true}`, or `unsupported` when this engine
    /// cannot deliver native input to the page now (the caller then falls back to the page script).
    NativeInput { id: String, events: Vec<RawEvent> },
    /// Answer a pending dialog, permission, auth or file chooser prompt. Replies `{}` (`{picked}` for a file chooser).
    Answer(Answer),
    /// Open the engine's web inspector for the page.
    Inspect { id: String, mode: Option<String>, point: Option<(f64, f64)> },
    /// Show the Chromium engine's inspector page (already validated) in its own window.
    OpenInspectorWindow { url: String, title: String, page_id: Option<String>, origin_window: Option<String> },
    CloseInspectorPage { page_id: String },
    UpdateInspectorTitle { page_id: String, title: String },
    /// Developer mode changed: the shell and page views allow (or stop allowing) their own inspector.
    SetDeveloperMode { enabled: bool },
    /// `holdPrompt`: keep a pending prompt of the page alive past its backstop.
    Hold { id: String, request_id: String },
    /// Show the operating system's open dialog over `window`. Replies `{paths}` (empty when the person cancelled).
    PickFiles { window: String, multiple: bool, accept: Vec<String> },
    /// Third-party cookie policy of a store, for pages opened later and (where the engine allows) open ones.
    SetStorePolicy { store: Store, policy: CookiePolicy },
    /// `{cookies}`: every cookie of the store's engine storage.
    CookiesExport { store: Store },
    /// `{entries:[{domain, kinds, bytes}]}`: which other kinds of site data (X-ray, [`mini_host::engines::sites::DATA_KINDS`])
    /// the store keeps per domain, `bytes` null where the engine does not know the size. Never a name.
    SiteData { store: Store },
    /// `{cleared: true}` once every kind of site data of the (project) store is gone.
    ClearStore { store: Store },
    /// `{imported, skipped}`. The cookies are already validated; the engine may still refuse some.
    CookiesImport { store: Store, cookies: Vec<crate::cookies::Cookie> },
}

impl NativeCmd {
    /// Must be called in the same UI-thread turn that executes the command (adoption is also a UI command).
    pub(crate) fn check_owner(self, registry: &Registry) -> MiniResult<Self> {
        match self {
            Self::Owned { id, app_id, view_instance, gen, command } => {
                registry.owned_generation(&id, &app_id, &view_instance, gen)?;
                Ok(*command)
            }
            command => Ok(command),
        }
    }

    /// The ownership this command acts under, for engines whose work spans later UI turns (WebView2 answers every
    /// DevTools call from a callback): they re-validate it immediately before each further call they issue, because
    /// an adoption can run on the UI thread between two of those callbacks. Take it before [`Self::check_owner`].
    pub(crate) fn ticket(&self, registry: &Registry) -> OwnerTicket {
        match self {
            Self::Owned { id, app_id, view_instance, gen, .. } => OwnerTicket {
                registry: Some(registry.clone()),
                owner: Some((id.clone(), PageOwner { app_id: app_id.clone(), view_instance: view_instance.clone(), gen: *gen })),
            },
            _ => OwnerTicket::unowned(),
        }
    }
}

/// A command's ownership snapshot, re-checkable from a later UI turn. Unowned commands (agents and Mini itself, the
/// explicit trusted path) always pass. See [`NativeCmd::ticket`].
#[derive(Clone, Default)]
pub struct OwnerTicket {
    registry: Option<Registry>,
    owner: Option<(String, PageOwner)>,
}

impl OwnerTicket {
    pub fn unowned() -> Self {
        Self::default()
    }

    /// Must run on the UI thread (which also runs adoptions), in the same turn that issues the guarded call.
    pub fn validate(&self) -> MiniResult<()> {
        match (&self.registry, &self.owner) {
            (Some(registry), Some((id, o))) => registry.owned_generation(id, &o.app_id, &o.view_instance, o.gen).map(|_| ()),
            _ => Ok(()),
        }
    }
}

/// Why a [`send_in_order`] chain stopped.
#[derive(Debug)]
pub enum ChainError {
    /// The ticket no longer holds (the page was adopted away since the command was checked); nothing more was sent.
    Ownership(MiniError),
    /// The engine refused or failed the call; its error text.
    Engine(String),
}

/// One engine send: issue `call` now, and report its completion from whichever later UI turn the engine answers in.
pub type SendFn<C> = Rc<dyn Fn(C, Box<dyn FnOnce(Result<(), String>)>)>;

/// Send `calls` one after the other, each from the previous one's completion, re-validating `ticket` immediately
/// before every send (in the turn that issues it): an adoption that runs between two completions stops the chain
/// before the next call reaches the page. `done` gets the first failure.
pub fn send_in_order<C: 'static>(mut calls: VecDeque<C>, ticket: OwnerTicket, send: SendFn<C>, done: Box<dyn FnOnce(Result<(), ChainError>)>) {
    let Some(call) = calls.pop_front() else { return done(Ok(())) };
    if let Err(e) = ticket.validate() {
        return done(Err(ChainError::Ownership(e)));
    }
    let next = send.clone();
    send(
        call,
        Box::new(move |r| match r {
            Ok(()) => send_in_order(calls, ticket, next, done),
            Err(e) => done(Err(ChainError::Engine(e))),
        }),
    );
}

/// The view a page-acting op (`input`) acts for, snapshotted when the op arrived: every native command it issues is
/// wrapped in [`NativeCmd::Owned`] under this generation, so the UI thread (which also runs adoptions) refuses each
/// one once the page was adopted away, even if it was adopted back since (A-B-A). Agents and Mini itself act with no
/// owner: the explicit trusted path, on whichever view shows the page.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageOwner {
    pub app_id: String,
    pub view_instance: String,
    pub gen: u64,
}

impl PageOwner {
    pub(crate) fn wrap(&self, id: &str, command: NativeCmd) -> NativeCmd {
        NativeCmd::Owned { id: id.to_string(), app_id: self.app_id.clone(), view_instance: self.view_instance.clone(), gen: self.gen, command: Box::new(command) }
    }
}

/// Runs native commands on the thread that owns the window. The reply carries the op result.
pub trait MainThread: Send + Sync + 'static {
    fn run(&self, cmd: NativeCmd) -> BoxFuture<'static, MiniResult<Value>>;
}

/// How long the main thread gets to answer.
#[derive(Debug, Clone, Copy)]
pub struct Timeouts {
    pub native: Duration,
    pub script: Duration,
    /// After a click or key press, how long to watch for the page starting a navigation (`navigated`).
    pub settle: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Timeouts { native: Duration::from_secs(10), script: Duration::from_secs(20), settle: Duration::from_millis(120) }
    }
}

pub struct Core {
    pub registry: Registry,
    pub(crate) main: Arc<dyn MainThread>,
    pub(crate) timeouts: Timeouts,
}

impl Core {
    pub fn new(registry: Registry, main: Arc<dyn MainThread>, timeouts: Timeouts) -> Arc<Core> {
        Arc::new(Core { registry, main, timeouts })
    }

    pub(crate) async fn send(&self, cmd: NativeCmd, limit: Duration) -> MiniResult<Value> {
        match tokio::time::timeout(limit, self.main.run(cmd)).await {
            Ok(r) => r,
            Err(_) => Err(MiniError::new(ErrorCode::Timeout, "The page took too long to answer.")),
        }
    }

    /// The app a call acts for. Apps (and workers or agents acting through an app) act for
    /// themselves; `fillCredentials` is host-internal and acts for the app named in its arguments.
    fn caller(call: &CapCall, op: &Op) -> MiniResult<String> {
        match (&call.actor, op) {
            (Actor::System, Op::FillCredentials { app_id, .. }) => Ok(app_id.clone()),
            (_, Op::FillCredentials { .. }) => Err(MiniError::forbidden("Logins are filled in by Mini itself; apps cannot call this directly.")),
            // No page is involved: the host asks for a store, under whatever app id it routes the call.
            (Actor::System, Op::CookiesExport { .. } | Op::CookiesImport { .. }) => Ok(call.app_id.clone().unwrap_or_else(|| "mini".to_string())),
            (_, Op::CookiesExport { .. } | Op::CookiesImport { .. }) => Err(MiniError::forbidden("Cookies are carried between engines by Mini itself; apps cannot use this.")),
            (Actor::System, Op::PickFiles { .. }) => Ok(call.app_id.clone().unwrap_or_else(|| "mini".to_string())),
            (_, Op::PickFiles { .. }) => Err(MiniError::forbidden("Mini shows file dialogs itself; apps cannot call this.")),
            (Actor::System, Op::DevtoolsWindow { .. } | Op::DevtoolsTitle { .. } | Op::DevtoolsClose { .. } | Op::DevtoolsMode { .. }) => Ok(call.app_id.clone().unwrap_or_else(|| "mini".to_string())),
            (_, Op::DevtoolsWindow { .. } | Op::DevtoolsTitle { .. } | Op::DevtoolsClose { .. } | Op::DevtoolsMode { .. }) => Err(MiniError::forbidden("Mini opens its own inspector windows; apps cannot call this.")),
            (_, Op::ClearStore { .. }) if call.actor.is_agentic() || call.app_id.as_deref() != Some("dev.mini.browser") => {
                Err(MiniError::forbidden("Only the person, in Browser, can clear a project profile."))
            }
            (Actor::System, _) => Err(MiniError::forbidden("Only apps can use webviews.")),
            _ => call.app_id.clone().ok_or_else(|| MiniError::forbidden("Only apps can use webviews.")),
        }
    }

    pub async fn handle(&self, call: CapCall) -> MiniResult<Value> {
        // Cookies are credentials: refuse every actor but the host itself before even reading the payload.
        if call.op.starts_with("cookies.") && !matches!(call.actor, Actor::System) {
            return Err(MiniError::forbidden("Cookies are carried between engines by Mini itself; apps cannot use this."));
        }
        if call.op.starts_with("files.") && !matches!(call.actor, Actor::System) {
            return Err(MiniError::forbidden("Mini shows file dialogs itself; apps cannot call this."));
        }
        if call.op.starts_with("devtools.") && !matches!(call.actor, Actor::System) {
            return Err(MiniError::forbidden("Mini opens its own inspector windows; apps cannot call this."));
        }
        let op = Op::parse(&call.op, &call.args)?;
        // Inspect Element: never an agent, and only with developer mode on (the host's router vouches for it).
        if let Op::Auto(AutoOp::Inspect { developer_mode, .. }) = &op {
            crate::automation::inspect_gate(&call.actor, *developer_mode)?;
        }
        // The person chooses files, never an agent.
        if let Op::Auto(a) = &op {
            crate::automation::file_pick_gate(&call.actor, a)?;
        }
        let app = Self::caller(&call, &op)?;
        if let Some(id) = op.target_id() {
            self.registry.owned_by(id, &app)?;
        }
        tracing::debug!(op = %call.op, app = %app, "host.webview");
        let native = self.timeouts.native;
        let script = self.timeouts.script;
        match op {
            Op::Create { url, bounds, store, view_instance, visible, third_party, start_ground, start_hold, stay_out, page_menu, popups, popup } => {
                // The page goes into the window of the frame that asks (a pop-out's frame, else the main window).
                let window = self.registry.route(&app, &view_instance)?;
                // The page of a window that another page opened has its id already (`native/popups.rs`).
                let taken = popup.is_some();
                let id = popup.unwrap_or_else(new_page_id);
                if taken && self.registry.contains(&id) {
                    return Err(MiniError::new(ErrorCode::Conflict, "That window has its tab already."));
                }
                let way = match &stay_out {
                    // Only a private page has a store of its own; any other shares one, way out included, with the person's pages.
                    Some(rule) if store == Store::Private && rule.guards_connections() && crate::way_out::direct().await => Some(self.registry.way_out(&id, rule).await?),
                    _ => None,
                };
                let way_out = way.as_ref().map(|w| w.port());
                let loading = url != "about:blank";
                self.registry.insert(
                    &id,
                    Entry {
                        app_id: app.clone(),
                        view_instance: view_instance.clone(),
                        adopted: false,
                        adopt_fence: 0,
                        owner_gen: 0,
                        window: window.clone(),
                        context: call.context.clone(),
                        store,
                        url: url.clone(),
                        title: String::new(),
                        loading,
                        load_events: 0,
                        visible,
                    },
                )?;
                let cmd = NativeCmd::Create { id: id.clone(), app_id: app, view_instance, window, url, bounds, store, visible, third_party, start_ground, start_hold, stay_out, way_out, page_menu, popups, popup: taken };
                if let Some(way) = way {
                    self.registry.keep_way_out(&id, way);
                }
                match self.send(cmd, native).await {
                    Ok(made) => Ok(json!({ "id": id, "loading": made["loading"].as_bool().unwrap_or(loading), "url": made["url"], "title": made["title"] })),
                    Err(e) => {
                        // Removing the entry also tells a late-running create on the main thread to stand down.
                        self.registry.remove(&id);
                        Err(e)
                    }
                }
            }
            Op::Adopt { id, fence } => {
                let instance = caller_instance(&call.args)?.ok_or_else(|| MiniError::invalid("adopt requires the caller's viewInstance."))?;
                self.send(NativeCmd::Adopt { id, app_id: app, view_instance: instance.to_string(), fence }, native).await
            }
            Op::Navigate { id, url } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::Navigate { id: id.clone(), url }).await?;
                Ok(json!({}))
            }
            Op::SetMuted { id, muted } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::SetMuted { id: id.clone(), muted }).await?;
                Ok(json!({ "ok": true, "muted": muted }))
            }
            Op::SetBlocked { id, hosts } => self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::SetBlocked { id: id.clone(), hosts }).await,
            Op::SetBounds { id, bounds, radius } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::SetBounds { id: id.clone(), bounds, radius }).await?;
                Ok(json!({}))
            }
            Op::Show { id, front } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::SetVisible { id: id.clone(), visible: true }).await?;
                if front {
                    self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::Front { id: id.clone() }).await?;
                }
                Ok(json!({}))
            }
            Op::Hide { id } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::SetVisible { id: id.clone(), visible: false }).await?;
                Ok(json!({}))
            }
            Op::Back { id } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::Back { id: id.clone() }).await
            }
            Op::Forward { id } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::Forward { id: id.clone() }).await
            }
            Op::Reload { id } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::Reload { id: id.clone() }).await?;
                Ok(json!({}))
            }
            Op::Stop { id } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::Stop { id: id.clone() }).await?;
                Ok(json!({}))
            }
            Op::CancelDownload { id, download } => self.send(NativeCmd::CancelDownload { id, app: app.clone(), download }, native).await,
            Op::Close { id } => {
                self.send_owned(&id, &app, caller_instance(&call.args)?, NativeCmd::Close { id: id.clone() }).await?;
                Ok(json!({}))
            }
            Op::CloseAll { view_instance } => {
                let instance = view_instance.as_deref().or(caller_instance(&call.args)?);
                let ids = self.registry.ids_for(&app, instance);
                let mut closed = 0;
                for id in &ids {
                    // Snapshot and recheck the owner in the UI queue, just like an individual close.
                    if self.send_owned(id, &app, instance, NativeCmd::Close { id: id.clone() }).await.is_ok() {
                        closed += 1;
                    }
                }
                Ok(json!({ "closed": closed }))
            }
            Op::Eval { id, script: js } => self.send(NativeCmd::Eval { id, script: js }, script).await,
            Op::Find { id, text, backwards } => self.send(NativeCmd::Find { id, text, backwards }, script).await,
            Op::FillCredentials { id, username, password, site, .. } => {
                let url = self.registry.get(&id).map(|e| e.url).unwrap_or_default();
                if !(url.starts_with("http://") || url.starts_with("https://")) {
                    return Err(MiniError::invalid("Open the site's login page before filling a login."));
                }
                // A login is only ever filled into a page of its own site (or a subdomain of it).
                if !crate::ops::login_site_matches(&site, &url) {
                    return Err(MiniError::forbidden(format!(
                        "This login is saved for {}, not for the page that is open.",
                        crate::ops::site_host(&site).unwrap_or_else(|| "another site".into())
                    )));
                }
                self.send(NativeCmd::Fill { id, username, password }, script).await
            }
            Op::Zoom { id, factor } => {
                self.send(NativeCmd::Zoom { id, factor }, native).await?;
                Ok(json!({}))
            }
            Op::List => Ok(json!({ "webviews": self.registry.list_json(&app) })),
            Op::Capture { id, area, format, quality } => self.capture(&id, area, format, quality).await,
            Op::Print { id, pdf } => self.send(NativeCmd::Print { id, pdf }, self.timeouts.script).await,
            // An app types and clicks only as its view, under the generation seen now; agents and the person act on
            // whichever view shows the page (the trusted path).
            Op::Auto(AutoOp::Input(mut a)) => {
                if matches!(call.actor, Actor::App { .. }) {
                    a.owner = Some(self.page_owner(&a.id, &app, caller_instance(&call.args)?)?);
                }
                self.input(a).await
            }
            Op::Auto(a) => self.auto(a).await,
            Op::DevtoolsWindow { url, title, page_id, origin_window } => {
                self.send(NativeCmd::OpenInspectorWindow { url, title, page_id, origin_window }, native).await?;
                Ok(json!({}))
            }
            Op::DevtoolsTitle { page_id, title } => self.send(NativeCmd::UpdateInspectorTitle { page_id, title }, native).await,
            Op::DevtoolsClose { page_id } => self.send(NativeCmd::CloseInspectorPage { page_id }, native).await,
            Op::DevtoolsMode { enabled } => {
                self.send(NativeCmd::SetDeveloperMode { enabled }, native).await?;
                Ok(json!({}))
            }
            Op::PickFiles { multiple, accept, view_instance } => {
                // The dialog opens over the window that shows the view (a pop-out's frame, else the main window). The
                // person may take minutes; the reply holds real paths and goes only to the host.
                let window = self.registry.route(&app, &view_instance)?;
                self.send(NativeCmd::PickFiles { window, multiple, accept }, Duration::from_secs(600)).await
            }
            Op::CookiesExport { store } => self.send(NativeCmd::CookiesExport { store }, script).await,
            Op::ClearStore { store, check_only } => {
                if !crate::capabilities::current_browser().clear_project_store {
                    return Err(MiniError::new(ErrorCode::UnsupportedRole, "Clearing a project profile is unavailable on this system."));
                }
                if check_only {
                    return Ok(json!({"supported": true}));
                }
                self.send(NativeCmd::ClearStore { store }, script).await
            }
            Op::CookiesImport { store, cookies } => {
                // Expired and malformed cookies are counted, not sent.
                let (ok, skipped_here) = crate::cookies::partition_importable(cookies, crate::cookies::now_ms());
                let mut report = if ok.is_empty() { json!({ "imported": 0, "skipped": 0 }) } else { self.send(NativeCmd::CookiesImport { store, cookies: ok }, script).await? };
                if let Some(n) = report.get("skipped").and_then(|n| n.as_u64()) {
                    report["skipped"] = json!(n + skipped_here as u64);
                }
                tracing::debug!(imported = %report["imported"], skipped = %report["skipped"], "cookies imported");
                Ok(report)
            }
        }
    }

    async fn send_owned(&self, id: &str, app: &str, instance: Option<&str>, command: NativeCmd) -> MiniResult<Value> {
        let owned = self.page_owner(id, app, instance)?.wrap(id, command);
        self.send(owned, self.timeouts.native).await
    }

    /// The caller's view must be the one page `id` is bound to now; its ownership generation is snapshotted.
    fn page_owner(&self, id: &str, app: &str, instance: Option<&str>) -> MiniResult<PageOwner> {
        let entry = self.registry.owned_instance(id, app, instance)?;
        Ok(PageOwner { app_id: app.to_string(), view_instance: entry.view_instance, gen: entry.owner_gen })
    }

    /// Send a command for page `id`, checked against `owner` on the UI thread when there is one.
    pub(crate) async fn send_page(&self, owner: Option<&PageOwner>, id: &str, command: NativeCmd, timeout: Duration) -> MiniResult<Value> {
        let command = match owner {
            Some(o) => o.wrap(id, command),
            None => command,
        };
        self.send(command, timeout).await
    }

    async fn close_one(&self, id: &str) {
        // Host revocation is best effort; the UI thread removes the entry when it closes the page.
        let _ = self.send(NativeCmd::Close { id: id.to_string() }, self.timeouts.native).await;
    }

    /// Close every page an app owns (the app was disabled, uninstalled or lost the capability).
    pub async fn close_owner(&self, app_id: &str) -> usize {
        let ids = self.registry.ids_for(app_id, None);
        for id in &ids {
            self.close_one(id).await;
        }
        ids.len()
    }
}

/// The host routes a frame's identity in `viewInstance`; `instance` is accepted for direct callers.
fn caller_instance(args: &Value) -> MiniResult<Option<&str>> {
    let value = args.get("viewInstance").or_else(|| args.get("instance"));
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if !s.is_empty() && s.len() <= 128 && !s.chars().any(char::is_control) => Ok(Some(s)),
        _ => Err(MiniError::invalid("viewInstance must be 1 to 128 printable characters.")),
    }
}

/// The capability object registered with the host (`HostBuilder::capability`).
pub struct WebviewCap {
    core: Arc<Core>,
}

impl WebviewCap {
    pub fn new(core: Arc<Core>) -> Self {
        Self { core }
    }
}

impl Capability for WebviewCap {
    fn id(&self) -> &'static str {
        "host.webview"
    }

    fn ops(&self) -> &'static [&'static str] {
        crate::ops::OPS
    }

    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            // Cookies are credentials: both directions are treated like filling a login.
            "navigate" | "eval" | "fillCredentials" | "cookies.export" | "cookies.import" => SideEffect::External,
            // Acting on a page, and answering what a page asks for (a camera, a login), is acting on the outside world.
            "input" | "answerDialog" | "answerPermission" | "answerAuth" | "answerFileChooser" => SideEffect::External,
            "setStorePolicy" | "clearStore" | "devtools.window" | "devtools.close" | "devtools.mode" => SideEffect::Local,
            // Reading what is on screen, and the console and network of the page, change nothing.
            _ => SideEffect::None,
        }
    }

    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let core = self.core.clone();
        Box::pin(async move { core.handle(call).await.map(CapOutput::Json) })
    }
}

/// Host events after which an app may no longer be allowed `host.webview`: installs and removals, a revoked grant (logged
/// as activity), org rules and policy.
pub(crate) fn janitor_wakes(e: &mini_contract::Event) -> bool {
    matches!(e.kind.as_str(), "apps.changed" | "rules.changed" | "context.changed" | "contexts.changed")
        || (e.kind == "activity.appended"
            && e.payload.get("activity").and_then(|a| a.get("kind")).and_then(Value::as_str).is_some_and(|k| k.starts_with("grant.")))
}

/// Close the pages of apps that were uninstalled, disabled or lost the capability. Checks after a host event that can
/// change that ([`janitor_wakes`]; a burst is one check) and, in case one was missed, every `every`. Asks the host's own
/// checked path (`env.cap` → `list`), which fails with `forbidden` for such apps; with no pages a check costs nothing.
pub async fn janitor(core: Arc<Core>, env: Arc<dyn HostEnv>, mut events: tokio::sync::broadcast::Receiver<Arc<mini_contract::Event>>, every: Duration) {
    use tokio::sync::broadcast::error::RecvError;
    let mut live = true;
    loop {
        let at = tokio::time::Instant::now() + every;
        loop {
            tokio::select! {
                r = events.recv(), if live => match r {
                    Ok(e) if !janitor_wakes(&e) => continue,
                    Err(RecvError::Closed) => { live = false; continue; }
                    // A missed event (`Lagged`) may have been one that matters.
                    _ => {
                        tokio::time::sleep(Duration::from_millis(100)).await;
                        while events.try_recv().is_ok() {}
                        break;
                    }
                },
                _ = tokio::time::sleep_until(at) => break,
            }
        }
        for (app, ctx) in core.registry.owners() {
            if let Err(e) = probe(&env, &app, ctx).await {
                if matches!(e.code, ErrorCode::Forbidden | ErrorCode::CapabilityNotGranted | ErrorCode::CapabilityNotDeclared | ErrorCode::NotFound) {
                    let n = core.close_owner(&app).await;
                    tracing::info!(app = %app, closed = n, "closed pages of an app that can no longer use host.webview");
                }
            }
        }
    }
}

async fn probe(env: &Arc<dyn HostEnv>, app: &str, ctx: Context) -> MiniResult<CapOutput> {
    env.cap(Actor::App { app_id: app.to_string() }, app.to_string(), ctx, "host.webview".into(), "list".into(), json!({})).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::{ActivityEvent, ApprovalRequest, InvokeRequest, InvokeResponse};
    use std::path::PathBuf;
    use std::cell::RefCell;
    use std::sync::Mutex;

    /// Records native commands and answers like a window would.
    #[derive(Default)]
    struct Mock {
        registry: Registry,
        seen: Mutex<Vec<String>>,
        fail_create: Mutex<bool>,
        hang: Mutex<bool>,
    }

    impl Mock {
        fn seen(&self) -> Vec<String> {
            self.seen.lock().unwrap().clone()
        }
    }

    impl MainThread for Arc<Mock> {
        fn run(&self, cmd: NativeCmd) -> BoxFuture<'static, MiniResult<Value>> {
            let this = self.clone();
            Box::pin(async move {
                let cmd = cmd.check_owner(&this.registry)?;
                let label = match &cmd {
                    NativeCmd::Create { id, app_id, view_instance, window, url, store, .. } => format!("create {id} {app_id} {view_instance} {window} {url} {store:?}"),
                    NativeCmd::Navigate { id, url } => format!("navigate {id} {url}"),
                    NativeCmd::SetMuted { id, muted } => format!("muted {id} {muted}"),
                    NativeCmd::SetBlocked { id, hosts } => format!("blocked {id} {}", hosts.join(",")),
                    NativeCmd::UpdateInspectorTitle { page_id, title } => format!("inspector-title {page_id} {title}"),
                    NativeCmd::SetBounds { id, bounds, radius } => format!("bounds {id} {},{},{},{} r{radius}", bounds.x, bounds.y, bounds.w, bounds.h),
                    NativeCmd::SetVisible { id, visible } => format!("visible {id} {visible}"),
                    NativeCmd::Front { id } => format!("front {id}"),
                    NativeCmd::Back { id } => format!("back {id}"),
                    NativeCmd::Forward { id } => format!("forward {id}"),
                    NativeCmd::Reload { id } => format!("reload {id}"),
                    NativeCmd::Stop { id } => format!("stop {id}"),
                    NativeCmd::CancelDownload { id, app, download } => format!("cancelDownload {id} {app} {download}"),
                    NativeCmd::Close { id } => format!("close {id}"),
                    NativeCmd::Eval { id, script } => format!("eval {id} {script}"),
                    NativeCmd::Find { id, text, backwards } => format!("find {id} {text} {backwards}"),
                    NativeCmd::Fill { id, .. } => format!("fill {id}"),
                    NativeCmd::Zoom { id, factor } => format!("zoom {id} {factor}"),
                    NativeCmd::Capture { id, .. } => format!("capture {id}"),
                    NativeCmd::Print { id, pdf } => format!("print {id} {}", pdf.is_some()),
                    NativeCmd::Agent { id, func, .. } => format!("agent {id} {func}"),
                    NativeCmd::Frames { id } => format!("frames {id}"),
                    NativeCmd::NativeInput { id, events } => format!("native {id} {}", events.len()),
                    NativeCmd::Answer(a) => format!("answer {} {}", a.id, a.request_id),
                    NativeCmd::Inspect { id, point: Some((x,y)), .. } => format!("inspect {id} at {x},{y}"),
                    NativeCmd::Inspect { id, .. } => format!("inspect {id}"),
                    NativeCmd::OpenInspectorWindow { url, .. } => format!("devtools.window {url}"),
                    NativeCmd::Adopt { id, .. } => format!("adopt {id}"),
                    NativeCmd::Owned { .. } => unreachable!("mock unwraps owned commands"),
                    NativeCmd::CloseInspectorPage { page_id } => format!("devtools.close {page_id}"),
                    NativeCmd::SetDeveloperMode { enabled } => format!("devtools.mode {enabled}"),
                    NativeCmd::SetStorePolicy { store, policy } => format!("policy {store:?} {}", policy.as_str()),
                    NativeCmd::Hold { id, request_id } => format!("hold {id} {request_id}"),
                    NativeCmd::PickFiles { window, multiple, .. } => format!("pick files in {window} multiple={multiple}"),
                    NativeCmd::CookiesExport { store } => format!("cookies.export {store:?}"),
                    NativeCmd::SiteData { store } => format!("siteData {store:?}"),
                    NativeCmd::ClearStore { store } => format!("clearStore {}", store.as_str()),
                    NativeCmd::CookiesImport { store, cookies } => format!("cookies.import {store:?} {}", cookies.len()),
                };
                this.seen.lock().unwrap().push(label);
                if *this.hang.lock().unwrap() {
                    std::future::pending::<()>().await;
                }
                match cmd {
                    NativeCmd::Create { .. } if *this.fail_create.lock().unwrap() => Err(MiniError::internal("no display")),
                    NativeCmd::Adopt { id, app_id, view_instance, fence } => {
                        let window = this.registry.owned_by(&id, &app_id)?.window;
                        this.registry.adopt(&id, &app_id, &view_instance, &window, fence)
                    }
                    NativeCmd::Close { id } => { this.registry.remove(&id); Ok(json!({})) }
                    NativeCmd::Back { .. } => Ok(json!({ "navigated": false })),
                    NativeCmd::Forward { .. } => Ok(json!({ "navigated": true })),
                    NativeCmd::Eval { .. } => Ok(json!({ "result": 42 })),
                    NativeCmd::Find { .. } => Ok(json!({ "found": true })),
                    NativeCmd::Fill { .. } => Ok(json!({ "filled": true })),
                    NativeCmd::NativeInput { .. } => Ok(json!({ "trusted": true })),
                    NativeCmd::Capture { .. } => Ok(json!({ "mime": "image/png", "data": "iVBORw0KGgo=", "width": 2, "height": 2, "scale": 1.0 })),
                    NativeCmd::Print { pdf: Some(_), .. } => Ok(json!({ "mime": "application/pdf", "data": "JVBERi0=" })),
                    NativeCmd::Print { pdf: None, .. } => Ok(json!({})),
                    NativeCmd::CookiesExport { .. } => Ok(json!({ "cookies": [] })),
                    NativeCmd::SiteData { .. } => Ok(json!({ "entries": [] })),
                    NativeCmd::SetBlocked { hosts, .. } => Ok(json!({ "ok": true, "blocked": hosts.len() })),
                    // like an engine that refuses one cookie
                    NativeCmd::CookiesImport { cookies, .. } => Ok(json!({ "imported": cookies.len() - 1, "skipped": 1 })),
                    _ => Ok(json!({})),
                }
            })
        }
    }

    struct NoEnv;
    impl HostEnv for NoEnv {
        fn profile_dir(&self) -> PathBuf {
            PathBuf::new()
        }
        fn workspace_folder(&self, _: &Context) -> Option<PathBuf> {
            None
        }
        fn emit(&self, _: mini_contract::Event) {}
        fn log_activity(&self, _: ActivityEvent) {}
        fn kv_get(&self, _: &str, _: &str) -> MiniResult<Option<Value>> {
            Ok(None)
        }
        fn kv_set(&self, _: &str, _: &str, _: &Value) -> MiniResult<()> {
            Ok(())
        }
        fn kv_delete(&self, _: &str, _: &str) -> MiniResult<()> {
            Ok(())
        }
        fn kv_list(&self, _: &str, _: &str) -> MiniResult<Vec<String>> {
            Ok(vec![])
        }
        fn vault_secret(&self, _: &str, _: &str) -> MiniResult<String> {
            Err(MiniError::forbidden("no"))
        }
        fn invoke(&self, _: Actor, _: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
            Box::pin(async { Err(MiniError::internal("unused")) })
        }
        fn cap(&self, actor: Actor, app_id: String, _: Context, _: String, _: String, _: Value) -> BoxFuture<'static, MiniResult<CapOutput>> {
            // behaves like the host: uninstalled apps are forbidden
            Box::pin(async move {
                if app_id == "gone" {
                    Err(MiniError::forbidden("This app is not installed."))
                } else if app_id == "flaky" {
                    Err(MiniError::internal("db busy"))
                } else {
                    let _ = actor;
                    Ok(CapOutput::Json(json!({})))
                }
            })
        }
        fn ask(&self, _: ApprovalRequest, _: u64) -> BoxFuture<'static, MiniResult<ApprovalRequest>> {
            Box::pin(async { Err(MiniError::internal("unused")) })
        }
    }

    fn setup() -> (WebviewCap, Arc<Mock>, Registry) {
        let mock = Arc::new(Mock::default());
        let registry = mock.registry.clone();
        let core = Core::new(registry.clone(), Arc::new(mock.clone()), Timeouts { native: Duration::from_millis(200), script: Duration::from_millis(200), settle: Duration::ZERO });
        (WebviewCap::new(core), mock, registry)
    }

    fn call(actor: Actor, app: Option<&str>, op: &str, args: Value) -> CapCall {
        CapCall {
            actor,
            app_id: app.map(String::from),
            context: Context { workspace: "local:ws_1".into(), ..Default::default() },
            op: op.into(),
            args,
            constraints: json!({}),
            env: Arc::new(NoEnv),
        }
    }

    fn app_call(app: &str, op: &str, args: Value) -> CapCall {
        call(Actor::App { app_id: app.into() }, Some(app), op, args)
    }

    async fn run(cap: &WebviewCap, c: CapCall) -> MiniResult<Value> {
        match cap.call(c).await? {
            CapOutput::Json(v) => Ok(v),
            CapOutput::Stream(_) => panic!("unexpected stream"),
        }
    }

    async fn create(cap: &WebviewCap, app: &str, inst: &str) -> String {
        let v = run(
            cap,
            app_call(app, "create", json!({"url": "https://example.com/", "bounds": {"x": 1, "y": 2, "w": 300, "h": 200}, "viewInstance": inst})),
        )
        .await
        .unwrap();
        v["id"].as_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn history_returns_native_outcome() {
        let (cap, _, _) = setup();
        let id = create(&cap, "app", "i1").await;
        assert_eq!(run(&cap, app_call("app", "back", json!({ "id": id }))).await.unwrap()["navigated"], false);
        assert_eq!(run(&cap, app_call("app", "forward", json!({ "id": id }))).await.unwrap()["navigated"], true);
    }

    #[test]
    fn side_effect_classes_follow_the_contract() {
        let (cap, _, _) = setup();
        for op in ["navigate", "eval", "fillCredentials", "cookies.export", "cookies.import"] {
            assert_eq!(cap.op_side_effect(op), SideEffect::External, "{op}");
        }
        for op in ["create", "setBounds", "show", "hide", "back", "forward", "reload", "stop", "close", "closeAll", "find", "zoom", "list", "capture", "print", "snapshot", "frames", "console", "network", "inspect", "overlay"] {
            assert_eq!(cap.op_side_effect(op), SideEffect::None, "{op}");
        }
        for op in ["input", "answerDialog", "answerPermission", "answerAuth", "answerFileChooser"] {
            assert_eq!(cap.op_side_effect(op), SideEffect::External, "{op}");
        }
        assert_eq!(cap.op_side_effect("setStorePolicy"), SideEffect::Local);
        for op in crate::automation::AUTO_OPS {
            assert!(cap.ops().contains(op), "{op} is advertised");
        }
        assert_eq!(cap.id(), "host.webview");
        assert!(cap.ops().contains(&"fillCredentials"));
        assert!(cap.ops().contains(&"cookies.export") && cap.ops().contains(&"cookies.import"));
    }

    #[tokio::test]
    async fn create_registers_then_forwards_to_the_main_thread() {
        let (cap, mock, reg) = setup();
        let id = create(&cap, "dev.mini.browser", "vi_1").await;
        assert!(id.starts_with("wv_"));
        assert_eq!(reg.get(&id).unwrap().app_id, "dev.mini.browser");
        assert_eq!(mock.seen(), vec![format!("create {id} dev.mini.browser vi_1 main https://example.com/ Personal")]);
    }

    #[tokio::test]
    async fn a_failed_create_leaves_nothing_behind() {
        let (cap, mock, reg) = setup();
        *mock.fail_create.lock().unwrap() = true;
        let r = run(&cap, app_call("a", "create", json!({"bounds": {"x":0,"y":0,"w":1,"h":1}, "viewInstance": "v"}))).await;
        assert_eq!(r.unwrap_err().code, ErrorCode::Internal);
        assert!(reg.is_empty());
    }

    #[tokio::test]
    async fn the_page_of_a_window_that_a_page_opened_keeps_its_id_and_goes_to_one_tab() {
        let (cap, _, reg) = setup();
        let take = |app: &'static str| app_call(app, "create", json!({"url": "https://signin.example/", "bounds": {"x":0,"y":0,"w":1,"h":1}, "viewInstance": "v", "popup": "wv_born"}));
        assert_eq!(run(&cap, take("a")).await.unwrap()["id"], "wv_born");
        assert_eq!(run(&cap, take("a")).await.unwrap_err().code, ErrorCode::Conflict);
        assert_eq!(run(&cap, take("b")).await.unwrap_err().code, ErrorCode::Conflict);
        assert_eq!(reg.get("wv_born").unwrap().app_id, "a", "the first tab still has it");
    }

    #[tokio::test]
    async fn apps_cannot_touch_each_others_pages() {
        let (cap, mock, _) = setup();
        let id = create(&cap, "a", "v").await;
        for (op, args) in [
            ("navigate", json!({"id": id, "url": "https://evil.example/"})),
            ("eval", json!({"id": id, "script": "document.cookie"})),
            ("close", json!({"id": id})),
            ("setBounds", json!({"id": id, "bounds": {"x":0,"y":0,"w":1,"h":1}})),
            ("show", json!({"id": id})),
            ("zoom", json!({"id": id, "factor": 2})),
            ("capture", json!({"id": id})),
            ("print", json!({"id": id, "toPdf": true})),
        ] {
            let e = run(&cap, app_call("b", op, args)).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden, "{op}");
        }
        // nothing but the create reached the window
        assert_eq!(mock.seen().len(), 1);
        // an unknown id is simply not found
        let e = run(&cap, app_call("b", "close", json!({"id": "wv_nope"}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound);
        // the owner still can
        assert_eq!(run(&cap, app_call("a", "eval", json!({"id": id, "script": "1+1"}))).await.unwrap(), json!({"result": 42}));
    }


    #[tokio::test]
    async fn pages_follow_the_window_of_the_frame_that_creates_them() {
        use crate::registry::{pop_instance, WindowInfo};
        let (cap, mock, reg) = setup();
        reg.add_window("win_1", WindowInfo { app_id: "dev.mini.browser".into(), view_id: "main".into() });
        // a frame of the pop-out: the page goes into that window, and the books say so
        let inst = pop_instance("win_1");
        let id = create(&cap, "dev.mini.browser", &inst).await;
        assert_eq!(reg.get(&id).unwrap().window, "win_1");
        assert_eq!(mock.seen(), vec![format!("create {id} dev.mini.browser {inst} win_1 https://example.com/ Personal")]);
        // a frame of the main window
        let main_id = create(&cap, "dev.mini.browser", "v_main1").await;
        assert_eq!(reg.get(&main_id).unwrap().window, "main");
        assert_eq!(reg.ids_in_window("win_1"), vec![id.clone()]);
        // another app cannot use the pop-out, and nothing reaches the window for it
        let n = mock.seen().len();
        let e = run(&cap, app_call("dev.other", "create", json!({"bounds": {"x":0,"y":0,"w":1,"h":1}, "viewInstance": inst}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        // once the window is closed its instance cannot create pages (they would otherwise land in the main window)
        reg.remove_window("win_1");
        let e = run(&cap, app_call("dev.mini.browser", "create", json!({"bounds": {"x":0,"y":0,"w":1,"h":1}, "viewInstance": inst}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound);
        assert_eq!(mock.seen().len(), n);
        assert_eq!(reg.len(), 2);
    }

    #[tokio::test]
    async fn fill_credentials_is_host_internal_and_checks_the_owner() {
        let (cap, mock, _) = setup();
        let id = create(&cap, "dev.mini.browser", "v").await;
        let args = |app: &str| json!({"id": id, "username": "me", "password": "pw", "appId": app, "site": "example.com"});

        // an app (even the owner) cannot call it
        let e = run(&cap, app_call("dev.mini.browser", "fillCredentials", args("dev.mini.browser"))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        // the user actor cannot either
        let e = run(&cap, call(Actor::User, Some("dev.mini.browser"), "fillCredentials", args("dev.mini.browser"))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        // system on behalf of another app: the appId does not own the page
        let e = run(&cap, call(Actor::System, Some("mini"), "fillCredentials", args("dev.other"))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        // system on behalf of the owner works
        let ok = run(&cap, call(Actor::System, Some("mini"), "fillCredentials", args("dev.mini.browser"))).await.unwrap();
        assert_eq!(ok, json!({"filled": true}));
        assert_eq!(mock.seen().last().unwrap(), &format!("fill {id}"));
        // a login for another site is not filled into this page
        let n = mock.seen().len();
        for other in ["evil.example", "example.com.evil.example", "com", ""] {
            let a = json!({"id": id, "username": "me", "password": "pw", "appId": "dev.mini.browser", "site": other});
            let e = run(&cap, call(Actor::System, Some("mini"), "fillCredentials", a)).await.unwrap_err();
            assert!(matches!(e.code, ErrorCode::Forbidden | ErrorCode::InvalidInput), "{other}: {e:?}");
        }
        assert_eq!(mock.seen().len(), n, "nothing reached the page");
        // system cannot use any other op
        let e = run(&cap, call(Actor::System, Some("mini"), "close", json!({"id": id}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
    }

    fn cookie_json(name: &str, expires: Value) -> Value {
        json!({"name": name, "value": "secret-cookie-value", "domain": ".example.com", "path": "/", "expires": expires, "httpOnly": true, "secure": true, "sameSite": "lax"})
    }

    #[tokio::test]
    async fn cookies_are_for_the_host_only() {
        let (cap, mock, _) = setup();
        let export = json!({"store": "personal"});
        let import = json!({"store": "personal", "cookies": [cookie_json("a", Value::Null)]});
        // apps (even with a webview of their own), users, agents and workers are all refused, and nothing reaches the window
        let id = create(&cap, "dev.mini.browser", "v").await;
        let n = mock.seen().len();
        let actors = [
            call(Actor::App { app_id: "dev.mini.browser".into() }, Some("dev.mini.browser"), "cookies.export", export.clone()),
            call(Actor::App { app_id: "dev.mini.browser".into() }, Some("dev.mini.browser"), "cookies.import", import.clone()),
            call(Actor::User, Some("dev.mini.browser"), "cookies.export", export.clone()),
            call(Actor::User, None, "cookies.import", import.clone()),
            call(Actor::Agent { run_id: "run_1".into(), app_id: "dev.mini.agent".into() }, Some("dev.mini.agent"), "cookies.export", export.clone()),
            // refused before the payload is even parsed
            call(Actor::App { app_id: "a".into() }, Some("a"), "cookies.import", json!({"store": "nope", "cookies": 3})),
        ];
        for c in actors {
            let e = run(&cap, c).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
            assert!(!e.message.contains("secret-cookie-value"));
        }
        assert_eq!(mock.seen().len(), n);
        // the host may, under any app id or none
        let v = run(&cap, call(Actor::System, Some("dev.mini.browser"), "cookies.export", export.clone())).await.unwrap();
        assert_eq!(v, json!({"cookies": []}));
        let v = run(&cap, call(Actor::System, None, "cookies.export", json!({"store": "agent"}))).await.unwrap();
        assert_eq!(v, json!({"cookies": []}));
        assert_eq!(&mock.seen()[n..], ["cookies.export Personal", "cookies.export Agent"]);
        let _ = id;
    }

    #[tokio::test]
    async fn only_the_browser_clears_a_project_profile() {
        let (cap, mock, _) = setup();
        let args = json!({"store": "project-acme"});
        let n = mock.seen().len();
        for c in [
            call(Actor::App { app_id: "a".into() }, Some("a"), "clearStore", args.clone()),
            call(Actor::Agent { run_id: "run_1".into(), app_id: "dev.mini.browser".into() }, Some("dev.mini.browser"), "clearStore", args.clone()),
        ] {
            assert_eq!(run(&cap, c).await.unwrap_err().code, ErrorCode::Forbidden);
        }
        assert_eq!(mock.seen().len(), n);
        let browser = Actor::App { app_id: "dev.mini.browser".into() };
        let check = run(&cap, call(browser.clone(), Some("dev.mini.browser"), "clearStore.check", args.clone())).await;
        assert_eq!(mock.seen().len(), n, "checking never queues native deletion");
        let clear = run(&cap, call(browser, Some("dev.mini.browser"), "clearStore", args)).await;
        if let Err(e) = check {
            assert_eq!(e.code, ErrorCode::UnsupportedRole);
            assert_eq!(clear.unwrap_err().code, ErrorCode::UnsupportedRole);
            assert_eq!(mock.seen().len(), n);
        } else {
            clear.unwrap();
            assert_eq!(&mock.seen()[n..], ["clearStore project-acme"]);
        }
        assert_eq!(cap.op_side_effect("clearStore"), SideEffect::Local);
    }

    #[tokio::test]
    async fn cookie_import_counts_what_it_does_not_send() {
        let (cap, mock, _) = setup();
        let far = json!(4_102_444_800_000i64);
        let args = json!({"store": "personal", "cookies": [
            cookie_json("ok1", far.clone()), cookie_json("ok2", Value::Null),
            cookie_json("old", json!(1000)),                                  // expired: skipped here
            {"name": "bad name;", "value": "v", "domain": "a.test", "path": "/"}, // invalid: skipped here
            {"name": "chips", "value": "v", "domain": "a.test", "path": "/", "partitionKey": "https://top.test"}, // partitioned: skipped here
        ]});
        // the mock's engine refuses one more of the two it receives
        let v = run(&cap, call(Actor::System, Some("x"), "cookies.import", args)).await.unwrap();
        assert_eq!(v, json!({"imported": 1, "skipped": 4}));
        assert_eq!(mock.seen(), ["cookies.import Personal 2"]);
        // nothing importable: the engine is not even asked
        let none = json!({"store": "agent", "cookies": [cookie_json("old", json!(5))]});
        let v = run(&cap, call(Actor::System, Some("x"), "cookies.import", none)).await.unwrap();
        assert_eq!(v, json!({"imported": 0, "skipped": 1}));
        assert_eq!(mock.seen().len(), 1);
        // private is refused, and so are malformed arguments; the message never repeats a value
        for bad in [json!({"store": "private", "cookies": []}), json!({"store": "personal"}), json!({"store": "personal", "cookies": [{"name": "n", "value": "secret-cookie-value"}]})] {
            let e = run(&cap, call(Actor::System, Some("x"), "cookies.import", bad)).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidInput);
            assert!(!e.message.contains("secret-cookie-value"));
        }
    }

    #[tokio::test]
    async fn inspect_is_refused_without_developer_mode_and_for_agents() {
        let (cap, mock, _) = setup();
        let id = create(&cap, "dev.mini.browser", "v").await;
        let n = mock.seen().len();
        // a bare call (the host's router always sets the flag; nothing else does) is refused
        let e = run(&cap, app_call("dev.mini.browser", "inspect", json!({"id": id}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert_eq!(e.detail.unwrap()["reason"], "developer_mode_off");
        let e = run(&cap, app_call("dev.mini.browser", "inspect", json!({"id": id, "developerMode": false}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        // agents never inspect, even when the flag says developer mode is on
        for actor in [Actor::Agent { run_id: "r".into(), app_id: "dev.mini.browser".into() }, Actor::External { agent_id: "x".into(), name: "X".into() }] {
            let e = run(&cap, call(actor, Some("dev.mini.browser"), "inspect", json!({"id": id, "developerMode": true}))).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden);
        }
        assert_eq!(mock.seen().len(), n, "nothing reached the window");
        // with developer mode on, the owner opens it; another app still cannot
        run(&cap, app_call("dev.mini.browser", "inspect", json!({"id": id, "developerMode": true}))).await.unwrap();
        assert_eq!(mock.seen().last().unwrap(), &format!("inspect {id}"));
        let e = run(&cap, app_call("dev.other", "inspect", json!({"id": id, "developerMode": true}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
    }

    #[tokio::test]
    async fn inspector_windows_and_developer_mode_are_for_the_host_only() {
        let (cap, mock, _) = setup();
        let url = "http://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/AB12";
        let n = mock.seen().len();
        for op_args in [("devtools.window", json!({"url": url})), ("devtools.mode", json!({"enabled": true}))] {
            for actor in [Actor::App { app_id: "dev.mini.browser".into() }, Actor::User, Actor::Agent { run_id: "r".into(), app_id: "a".into() }] {
                let e = run(&cap, call(actor, Some("dev.mini.browser"), op_args.0, op_args.1.clone())).await.unwrap_err();
                assert_eq!(e.code, ErrorCode::Forbidden, "{}", op_args.0);
            }
        }
        assert_eq!(mock.seen().len(), n);
        // the host may, but only with the engine's own inspector address
        run(&cap, call(Actor::System, None, "devtools.window", json!({"url": url, "title": "Inspect page"}))).await.unwrap();
        run(&cap, call(Actor::System, None, "devtools.mode", json!({"enabled": true}))).await.unwrap();
        assert_eq!(&mock.seen()[n..], [format!("devtools.window {url}"), "devtools.mode true".to_string()]);
        for bad in ["https://evil.example/", "http://127.0.0.1:43211/devtools/inspector.html?ws=evil.example/devtools/page/AB12"] {
            let e = run(&cap, call(Actor::System, None, "devtools.window", json!({"url": bad}))).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidInput, "{bad}");
        }
        assert_eq!(mock.seen().len(), n + 2);
    }

    #[tokio::test]
    async fn fill_requires_a_web_page() {
        let (cap, _, _) = setup();
        let v = run(&cap, app_call("a", "create", json!({"bounds": {"x":0,"y":0,"w":1,"h":1}, "viewInstance": "v"}))).await.unwrap();
        let id = v["id"].as_str().unwrap();
        let e = run(&cap, call(Actor::System, Some("mini"), "fillCredentials", json!({"id": id, "username": "u", "password": "p", "appId": "a", "site": "example.com"}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput);
    }

    #[tokio::test]
    async fn close_and_close_all_clear_the_books() {
        let (cap, mock, reg) = setup();
        let a1 = create(&cap, "a", "v1").await;
        let a2 = create(&cap, "a", "v2").await;
        let b1 = create(&cap, "b", "v1").await;
        run(&cap, app_call("a", "close", json!({"id": a1}))).await.unwrap();
        assert!(!reg.contains(&a1));
        // closeAll with an instance only closes that instance
        let n = run(&cap, app_call("a", "closeAll", json!({"viewInstance": "v2"}))).await.unwrap();
        assert_eq!(n, json!({"closed": 1}));
        assert!(!reg.contains(&a2));
        assert!(reg.contains(&b1));
        let n = run(&cap, app_call("b", "closeAll", json!({}))).await.unwrap();
        assert_eq!(n, json!({"closed": 1}));
        assert!(reg.is_empty());
        assert!(mock.seen().iter().filter(|s| s.starts_with("close ")).count() == 3);
    }

    #[tokio::test]
    async fn a_late_fenced_adoption_cannot_take_a_page_back_from_a_later_winner() {
        let (cap, _mock, reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        let adopt = |instance: &str, fence: Option<u64>| {
            let mut args = json!({"id": id, "instance": instance});
            if let Some(f) = fence { args["fence"] = json!(f); }
            app_call("a", "adopt", args)
        };
        // The winner (token 5) gets there first; the paused mover's adoption (token 3) arrives afterwards.
        let won = run(&cap, adopt("winner", Some(5))).await.unwrap();
        assert_eq!((won["adopted"].clone(), won["fence"].clone()), (json!(true), json!(5)), "the token is echoed");
        let late = run(&cap, adopt("mover", Some(3))).await.unwrap();
        assert_eq!(late, json!({"id": id, "adopted": false, "reason": "fenced", "fence": 5}));
        assert_eq!(run(&cap, adopt("mover", Some(5))).await.unwrap()["reason"], "fenced", "an equal token is not newer");
        assert_eq!(reg.owned_instance(&id, "a", Some("winner")).unwrap().view_instance, "winner");
        // The previous holder takes it back after the mover's transaction went stale: a higher token.
        assert_eq!(run(&cap, adopt("pane_a", Some(6))).await.unwrap()["adopted"], true);
        assert_eq!(reg.owned_instance(&id, "a", Some("pane_a")).unwrap().adopt_fence, 6);
        // A tokenless (older or stale) caller cannot rebind the page once fencing took part: the fenced holder keeps it.
        let stale = run(&cap, adopt("pane_c", None)).await.unwrap();
        assert_eq!(stale, json!({"id": id, "adopted": false, "reason": "fenced", "fence": 6}));
        assert_eq!(reg.owned_instance(&id, "a", Some("pane_a")).unwrap().view_instance, "pane_a");
        // Re-adopting by the view it is bound to rebinds nothing and still works without a token.
        let same = run(&cap, adopt("pane_a", None)).await.unwrap();
        assert_eq!((same["adopted"].clone(), same.get("fence").cloned()), (json!(true), None));
    }

    #[tokio::test]
    async fn tokenless_adoption_works_until_fencing_takes_part() {
        let (cap, _mock, reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        // Older callers (no token) keep working on pages no fenced adoption touched, and are not echoed one.
        let legacy = run(&cap, app_call("a", "adopt", json!({"id": id, "instance": "pane_c"}))).await.unwrap();
        assert_eq!((legacy["adopted"].clone(), legacy.get("fence").cloned()), (json!(true), None));
        assert_eq!(reg.owned_instance(&id, "a", Some("pane_c")).unwrap().view_instance, "pane_c");
    }

    #[tokio::test]
    async fn an_invalid_fence_is_refused_before_the_page_is_looked_up() {
        // The Browser's capability probe: an unknown id with an invalid token. A fencing host answers invalid_input
        // (it validates the token first); an older host answers not_found. Nothing is adopted either way.
        let (cap, _mock, _reg) = setup();
        let _id = create(&cap, "a", "pane_a").await;
        let err = run(&cap, app_call("a", "adopt", json!({"id": "wv_missing", "instance": "pane_b", "fence": -1}))).await.unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidInput);
        assert!(err.message.contains("fence"), "{}", err.message);
    }

    #[tokio::test]
    async fn a_page_goes_above_the_others_only_when_asked_and_only_by_its_owner() {
        let (cap, mock, _reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        let before = mock.seen().len();
        run(&cap, app_call("a", "show", json!({"id": id, "viewInstance": "pane_a"}))).await.unwrap();
        run(&cap, app_call("a", "show", json!({"id": id, "viewInstance": "pane_a", "front": true}))).await.unwrap();
        assert_eq!(&mock.seen()[before..], [format!("visible {id} true"), format!("visible {id} true"), format!("front {id}")]);
        assert!(run(&cap, app_call("a", "show", json!({"id": id, "viewInstance": "pane_b", "front": true}))).await.is_err());
        assert!(run(&cap, app_call("b", "show", json!({"id": id, "viewInstance": "pane_a", "front": true}))).await.is_err());
    }

    #[tokio::test]
    async fn adoption_preserves_state_and_fences_previous_instance_cleanup() {
        let (cap, mock, reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        reg.set_title(&id, "Live session");
        let queued = |command| NativeCmd::Owned { id: id.clone(), app_id: "a".into(), view_instance: "pane_a".into(), gen: 0, command: Box::new(command) };
        let stale = [
            queued(NativeCmd::Close { id: id.clone() }),
            queued(NativeCmd::SetVisible { id: id.clone(), visible: false }),
            queued(NativeCmd::SetBounds { id: id.clone(), bounds: Bounds { x: 0.0, y: 0.0, w: 10.0, h: 10.0 }, radius: 0.0 }),
        ];
        let before = mock.seen().len();
        let adopted = run(&cap, app_call("a", "adopt", json!({"id": id, "instance": "pane_b"}))).await.unwrap();
        assert_eq!(adopted, json!({"id": id, "adopted": true, "kind": "native", "url": "https://example.com/", "title": "Live session", "loading": true}));
        assert_eq!(&mock.seen()[before..], [format!("adopt {id}")], "adoption never creates or closes a native page");
        for cmd in stale {
            assert_eq!(cmd.check_owner(&reg).unwrap_err().code, ErrorCode::Forbidden);
        }
        for (op, extra) in [("hide", json!({})), ("close", json!({})), ("setBounds", json!({"bounds": {"x": 0, "y": 0, "w": 10, "h": 10}}))] {
            for instance in [Some("pane_a"), None] {
                let mut args = extra.clone();
                args["id"] = json!(id);
                if let Some(instance) = instance { args["viewInstance"] = json!(instance); }
                assert_eq!(run(&cap, app_call("a", op, args)).await.unwrap_err().code, ErrorCode::Forbidden);
            }
        }
        assert_eq!(run(&cap, app_call("a", "closeAll", json!({"viewInstance": "pane_a"}))).await.unwrap()["closed"], 0);
        assert_eq!(run(&cap, app_call("a", "closeAll", json!({}))).await.unwrap()["closed"], 0);
        assert!(reg.get(&id).unwrap().visible);
        run(&cap, app_call("a", "hide", json!({"id": id, "viewInstance": "pane_b"}))).await.unwrap();
        run(&cap, app_call("a", "close", json!({"id": id, "viewInstance": "pane_b"}))).await.unwrap();
        assert!(!reg.contains(&id));
    }

    #[tokio::test]
    async fn cross_window_adoption_and_foreign_apps_leave_owner_untouched() {
        use crate::registry::WindowInfo;
        let (cap, _, reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        reg.add_window("win_1", WindowInfo { app_id: "a".into(), view_id: "main".into() });
        let result = run(&cap, app_call("a", "adopt", json!({"id": id, "viewInstance": "pop_win_1"}))).await.unwrap();
        assert_eq!(result, json!({"id": id, "adopted": false, "reason": "cross_window"}));
        assert_eq!(reg.get(&id).unwrap().view_instance, "pane_a");
        assert!(!reg.get(&id).unwrap().adopted);
        assert_eq!(run(&cap, app_call("b", "adopt", json!({"id": id, "viewInstance": "pane_b"}))).await.unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(run(&cap, app_call("a", "adopt", json!({"id": id}))).await.unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(run(&cap, app_call("a", "adopt", json!({"id": id, "viewInstance": "pop_missing"}))).await.unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(reg.get(&id).unwrap().view_instance, "pane_a");
    }

    #[tokio::test]
    async fn inspector_page_close_is_host_only_and_accepts_window_alias() {
        let (cap, mock, _) = setup();
        for (op, args) in [("devtools.close", json!({"pageId": "page1"})), ("devtools.window", json!({"closePageId": "page1"}))] {
            assert_eq!(run(&cap, app_call("a", op, args.clone())).await.unwrap_err().code, ErrorCode::Forbidden);
            run(&cap, call(Actor::System, None, op, args)).await.unwrap();
            assert_eq!(mock.seen().last().unwrap(), "devtools.close page1");
        }
    }

    #[tokio::test]
    async fn capture_returns_a_png_of_the_owners_page() {
        let (cap, mock, _) = setup();
        let id = create(&cap, "a", "v").await;
        let v = run(&cap, app_call("a", "capture", json!({"id": id}))).await.unwrap();
        assert!(v["png"].as_str().unwrap().starts_with("iVBOR"));
        assert_eq!(mock.seen().last().unwrap(), &format!("capture {id}"));
    }

    #[tokio::test]
    async fn print_opens_the_dialog_or_returns_a_pdf_of_the_owners_page() {
        let (cap, mock, _) = setup();
        let id = create(&cap, "a", "v").await;
        let v = run(&cap, app_call("a", "print", json!({"id": id}))).await.unwrap();
        assert_eq!(v, json!({}));
        assert_eq!(mock.seen().last().unwrap(), &format!("print {id} false"));
        let v = run(&cap, app_call("a", "print", json!({"id": id, "toPdf": true}))).await.unwrap();
        assert_eq!(v["mime"], "application/pdf");
        assert!(v["data"].as_str().unwrap().starts_with("JVBER"));
        assert_eq!(mock.seen().last().unwrap(), &format!("print {id} true"));
    }

    #[tokio::test]
    async fn list_shows_only_the_callers_pages() {
        let (cap, _, _) = setup();
        let a = create(&cap, "a", "v").await;
        let _b = create(&cap, "b", "v").await;
        let v = run(&cap, app_call("a", "list", json!({}))).await.unwrap();
        assert_eq!(v["webviews"].as_array().unwrap().len(), 1);
        assert_eq!(v["webviews"][0]["id"], a.as_str());
        assert_eq!(v["webviews"][0]["url"], "https://example.com/");
        assert_eq!(v["webviews"][0]["loading"], true);
    }

    #[tokio::test]
    async fn a_main_thread_that_never_answers_times_out() {
        let (cap, mock, reg) = setup();
        *mock.hang.lock().unwrap() = true;
        let e = run(&cap, app_call("a", "create", json!({"bounds": {"x":0,"y":0,"w":1,"h":1}, "viewInstance": "v"}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Timeout);
        assert!(reg.is_empty());
    }

    #[tokio::test]
    async fn invalid_input_never_reaches_the_window() {
        let (cap, mock, _) = setup();
        let e = run(&cap, app_call("a", "create", json!({"url": "file:///etc/passwd", "bounds": {"x":0,"y":0,"w":1,"h":1}, "viewInstance": "v"}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput);
        let e = run(&cap, call(Actor::User, None, "list", json!({}))).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert!(mock.seen().is_empty());
    }

    #[tokio::test]
    async fn janitor_closes_pages_of_apps_the_host_no_longer_allows() {
        let (cap, _mock, reg) = setup();
        let gone = create(&cap, "gone", "v").await;
        let flaky = create(&cap, "flaky", "v").await;
        let fine = create(&cap, "fine", "v").await;
        let env: Arc<dyn HostEnv> = Arc::new(NoEnv);
        // No event at all: the fallback poll still finds it.
        let (_tx, rx) = tokio::sync::broadcast::channel(8);
        let task = tokio::spawn(janitor(cap.core.clone(), env, rx, Duration::from_millis(20)));
        tokio::time::sleep(Duration::from_millis(150)).await;
        task.abort();
        assert!(!reg.contains(&gone), "uninstalled app's page must be closed");
        assert!(reg.contains(&flaky), "a transient error must not close pages");
        assert!(reg.contains(&fine));
    }

    fn host_event(kind: &str, payload: Value) -> Arc<mini_contract::Event> {
        Arc::new(mini_contract::Event::new(kind, payload))
    }

    #[test]
    fn the_janitor_wakes_for_installs_revocations_and_policy_only() {
        for (kind, payload) in [
            ("apps.changed", json!({"appId": "gone", "change": "uninstalled"})),
            ("rules.changed", json!({})),
            ("contexts.changed", json!({})),
            ("activity.appended", json!({"activity": {"kind": "grant.revoked"}})),
        ] {
            assert!(janitor_wakes(&host_event(kind, payload)), "{kind}");
        }
        for (kind, payload) in [
            ("webview.frame", json!({})),
            ("request.created", json!({})),
            ("activity.appended", json!({"activity": {"kind": "action.invoke"}})),
            ("activity.appended", json!({})),
        ] {
            assert!(!janitor_wakes(&host_event(kind, payload)), "{kind}");
        }
    }

    /// Counts the checks the janitor makes; `gone` is refused once `uninstalled` is set.
    struct CountingEnv {
        checks: std::sync::atomic::AtomicUsize,
        uninstalled: std::sync::atomic::AtomicBool,
    }

    impl CountingEnv {
        fn new() -> Arc<Self> {
            Arc::new(CountingEnv { checks: Default::default(), uninstalled: Default::default() })
        }
        fn checks(&self) -> usize {
            self.checks.load(std::sync::atomic::Ordering::SeqCst)
        }
    }

    impl HostEnv for CountingEnv {
        fn profile_dir(&self) -> PathBuf {
            PathBuf::new()
        }
        fn workspace_folder(&self, _: &Context) -> Option<PathBuf> {
            None
        }
        fn ask(&self, _: ApprovalRequest, _: u64) -> BoxFuture<'static, MiniResult<ApprovalRequest>> {
            Box::pin(async { Err(MiniError::internal("unused")) })
        }
        fn emit(&self, _: mini_contract::Event) {}
        fn log_activity(&self, _: ActivityEvent) {}
        fn kv_get(&self, _: &str, _: &str) -> MiniResult<Option<Value>> {
            Ok(None)
        }
        fn kv_set(&self, _: &str, _: &str, _: &Value) -> MiniResult<()> {
            Ok(())
        }
        fn kv_delete(&self, _: &str, _: &str) -> MiniResult<()> {
            Ok(())
        }
        fn kv_list(&self, _: &str, _: &str) -> MiniResult<Vec<String>> {
            Ok(vec![])
        }
        fn vault_secret(&self, _: &str, _: &str) -> MiniResult<String> {
            Err(MiniError::forbidden("no"))
        }
        fn invoke(&self, _: Actor, _: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
            Box::pin(async { Err(MiniError::internal("unused")) })
        }
        fn cap(&self, _: Actor, app_id: String, _: Context, _: String, _: String, _: Value) -> BoxFuture<'static, MiniResult<CapOutput>> {
            self.checks.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let gone = app_id == "gone" && self.uninstalled.load(std::sync::atomic::Ordering::SeqCst);
            Box::pin(async move { if gone { Err(MiniError::forbidden("This app is not installed.")) } else { Ok(CapOutput::Json(json!({}))) } })
        }
    }

    #[tokio::test]
    async fn the_janitor_wakes_on_apps_changed() {
        let (cap, _mock, reg) = setup();
        let gone = create(&cap, "gone", "v").await;
        let fine = create(&cap, "fine", "v").await;
        let counting = CountingEnv::new();
        let env: Arc<dyn HostEnv> = counting.clone();
        // Roomy enough not to lag: a lagged receiver wakes the janitor on purpose.
        let (tx, rx) = tokio::sync::broadcast::channel(64);
        // A fallback far away: only an event can wake it within this test.
        let task = tokio::spawn(janitor(cap.core.clone(), env, rx, Duration::from_secs(3600)));
        counting.uninstalled.store(true, std::sync::atomic::Ordering::SeqCst);
        for _ in 0..20 {
            tx.send(host_event("webview.frame", json!({}))).unwrap();
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
        assert_eq!(counting.checks(), 0, "unrelated traffic must not wake the janitor");
        assert!(reg.contains(&gone));
        tx.send(host_event("apps.changed", json!({"appId": "gone", "change": "uninstalled"}))).unwrap();
        let t0 = std::time::Instant::now();
        while reg.contains(&gone) && t0.elapsed() < Duration::from_secs(5) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        task.abort();
        assert!(!reg.contains(&gone), "the uninstalled app's page closes on apps.changed");
        assert!(reg.contains(&fine));
    }

    /// `cargo test -p mini-desktop bench_janitor -- --ignored --nocapture`: checks over 10 idle minutes with one page
    /// open, time scaled 1000:1 (old: 30 s poll; new: 300 s fallback).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore]
    async fn bench_janitor_idle_checks() {
        for (name, every) in [("before", Duration::from_millis(30)), ("after", Duration::from_millis(300))] {
            let (cap, _mock, _reg) = setup();
            let _page = create(&cap, "fine", "v").await;
            let counting = CountingEnv::new();
            let env: Arc<dyn HostEnv> = counting.clone();
            let (_tx, rx) = tokio::sync::broadcast::channel(8);
            let task = tokio::spawn(janitor(cap.core.clone(), env, rx, every));
            tokio::time::sleep(Duration::from_millis(610)).await;
            task.abort();
            eprintln!("janitor {name}: wake-ups per 10 idle min = {}", counting.checks());
        }
    }
    #[tokio::test]
    async fn a_command_queued_before_an_aba_handback_is_refused() {
        // A→B→A: pane_a queues close/hide/navigate while it owns the page, B adopts it, then pane_a adopts it back. The
        // instance matches again, but the ownership generation does not, so the stale commands never touch the page.
        for fenced in [false, true] {
            let (cap, mock, reg) = setup();
            let id = create(&cap, "a", "pane_a").await;
            let snap = reg.owned_instance(&id, "a", Some("pane_a")).unwrap().owner_gen;
            let queued = |command| NativeCmd::Owned { id: id.clone(), app_id: "a".into(), view_instance: "pane_a".into(), gen: snap, command: Box::new(command) };
            let stale = [
                queued(NativeCmd::Close { id: id.clone() }),
                queued(NativeCmd::SetVisible { id: id.clone(), visible: false }),
                queued(NativeCmd::Navigate { id: id.clone(), url: "https://stale.example/".into() }),
            ];
            let adopt = |instance: &str, fence: u64| {
                let mut args = json!({"id": id, "instance": instance});
                if fenced { args["fence"] = json!(fence); }
                app_call("a", "adopt", args)
            };
            assert_eq!(run(&cap, adopt("pane_b", 1)).await.unwrap()["adopted"], true);
            assert_eq!(run(&cap, adopt("pane_a", 2)).await.unwrap()["adopted"], true);
            assert_eq!(reg.owned_instance(&id, "a", Some("pane_a")).unwrap().view_instance, "pane_a");
            for cmd in stale {
                assert_eq!(cmd.check_owner(&reg).unwrap_err().code, ErrorCode::Forbidden, "fenced={fenced}");
            }
            // The page is untouched, and the current owner's own commands (snapshotted now) still go through.
            assert!(reg.contains(&id));
            let before = mock.seen().len();
            run(&cap, app_call("a", "navigate", json!({"id": id, "url": "https://fresh.example/", "instance": "pane_a"}))).await.unwrap();
            run(&cap, app_call("a", "hide", json!({"id": id, "instance": "pane_a"}))).await.unwrap();
            assert_eq!(mock.seen()[before..].len(), 2);
            // A view that lost the page cannot navigate it either.
            assert_eq!(run(&cap, app_call("a", "navigate", json!({"id": id, "url": "https://x.example/", "instance": "pane_b"}))).await.unwrap_err().code, ErrorCode::Forbidden);
        }
    }

    type Sent = Box<dyn FnOnce(Result<(), String>)>;

    /// A WebView2-style engine: each send is recorded, and its completion is held until the test releases it, as a
    /// later UI turn would deliver it.
    #[derive(Default)]
    struct PausedEngine {
        sent: RefCell<Vec<u32>>,
        pending: RefCell<VecDeque<Sent>>,
    }

    impl PausedEngine {
        fn sender(self: &Rc<Self>) -> SendFn<u32> {
            let this = self.clone();
            Rc::new(move |call, sent| {
                this.sent.borrow_mut().push(call);
                this.pending.borrow_mut().push_back(sent);
            })
        }
        /// Deliver the oldest held completion (the next UI turn).
        fn complete(&self, r: Result<(), String>) {
            let sent = self.pending.borrow_mut().pop_front().expect("a send is waiting");
            sent(r);
        }
    }

    type Outcome = Rc<RefCell<Option<Result<(), ChainError>>>>;
    type ChainDone = Box<dyn FnOnce(Result<(), ChainError>)>;
    fn outcome() -> (Outcome, ChainDone) {
        let slot: Outcome = Rc::default();
        let out = slot.clone();
        (slot, Box::new(move |r| *out.borrow_mut() = Some(r)))
    }

    #[tokio::test]
    async fn an_adoption_between_input_callbacks_stops_the_remaining_events() {
        let (cap, _mock, reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        let gen = reg.owned_instance(&id, "a", Some("pane_a")).unwrap().owner_gen;
        let cmd = NativeCmd::Owned { id: id.clone(), app_id: "a".into(), view_instance: "pane_a".into(), gen, command: Box::new(NativeCmd::NativeInput { id: id.clone(), events: vec![] }) };
        let ticket = cmd.ticket(&reg);
        cmd.check_owner(&reg).unwrap();

        let engine = Rc::new(PausedEngine::default());
        let (out, done) = outcome();
        send_in_order(VecDeque::from([1, 2, 3]), ticket, engine.sender(), done);
        assert_eq!(*engine.sent.borrow(), [1], "the first event goes out in the checking turn");

        engine.complete(Ok(()));
        assert_eq!(*engine.sent.borrow(), [1, 2]);

        // Between two completions, another view adopts the page (and even hands it back: A→B→A).
        run(&cap, app_call("a", "adopt", json!({"id": id, "instance": "pane_b"}))).await.unwrap();
        run(&cap, app_call("a", "adopt", json!({"id": id, "instance": "pane_a"}))).await.unwrap();
        engine.complete(Ok(()));

        assert_eq!(*engine.sent.borrow(), [1, 2], "no event is issued after the ownership changed");
        assert!(engine.pending.borrow().is_empty());
        let result = out.borrow_mut().take();
        match result {
            Some(Err(ChainError::Ownership(e))) => assert_eq!(e.code, ErrorCode::Forbidden),
            other => panic!("expected an ownership refusal, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn an_input_chain_runs_to_the_end_while_ownership_holds_and_stops_on_engine_errors() {
        let (cap, _mock, reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        let gen = reg.owned_instance(&id, "a", Some("pane_a")).unwrap().owner_gen;
        let owned = || NativeCmd::Owned { id: id.clone(), app_id: "a".into(), view_instance: "pane_a".into(), gen, command: Box::new(NativeCmd::NativeInput { id: id.clone(), events: vec![] }) };

        let engine = Rc::new(PausedEngine::default());
        let (out, done) = outcome();
        send_in_order(VecDeque::from([1, 2]), owned().ticket(&reg), engine.sender(), done);
        engine.complete(Ok(()));
        engine.complete(Ok(()));
        assert_eq!(*engine.sent.borrow(), [1, 2]);
        assert!(matches!(out.borrow_mut().take(), Some(Ok(()))));

        let engine = Rc::new(PausedEngine::default());
        let (out, done) = outcome();
        send_in_order(VecDeque::from([1, 2]), owned().ticket(&reg), engine.sender(), done);
        engine.complete(Err("boom".into()));
        assert_eq!(*engine.sent.borrow(), [1]);
        assert!(matches!(out.borrow_mut().take(), Some(Err(ChainError::Engine(e))) if e == "boom"));

        // Unowned (agent / trusted) commands carry no ticket constraint, even across adoptions.
        let engine = Rc::new(PausedEngine::default());
        let (out, done) = outcome();
        send_in_order(VecDeque::from([1, 2]), NativeCmd::NativeInput { id: id.clone(), events: vec![] }.ticket(&reg), engine.sender(), done);
        run(&cap, app_call("a", "adopt", json!({"id": id, "instance": "pane_b"}))).await.unwrap();
        engine.complete(Ok(()));
        engine.complete(Ok(()));
        assert!(matches!(out.borrow_mut().take(), Some(Ok(()))));
    }

    #[tokio::test]
    async fn a_ticket_checked_after_a_paused_world_lookup_refuses_the_script_once_adopted() {
        // WebView2's eval: the world lookup answers in a later turn, then the script is issued only if the ticket
        // still holds there. Model that turn boundary directly.
        let (cap, _mock, reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        let gen = reg.owned_instance(&id, "a", Some("pane_a")).unwrap().owner_gen;
        let cmd = NativeCmd::Owned { id: id.clone(), app_id: "a".into(), view_instance: "pane_a".into(), gen, command: Box::new(NativeCmd::Frames { id: id.clone() }) };
        let ticket = cmd.ticket(&reg);
        assert!(ticket.validate().is_ok());
        run(&cap, app_call("a", "adopt", json!({"id": id, "instance": "pane_b"}))).await.unwrap();
        assert_eq!(ticket.validate().unwrap_err().code, ErrorCode::Forbidden);
    }

    #[tokio::test]
    async fn every_adoption_bumps_the_ownership_generation_even_back_to_the_same_view() {
        let (cap, _mock, reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        let gen = |reg: &Registry| reg.get(&id).unwrap().owner_gen;
        assert_eq!(gen(&reg), 0);
        run(&cap, app_call("a", "adopt", json!({"id": id, "instance": "pane_a"}))).await.unwrap();
        assert_eq!(gen(&reg), 1, "a tokenless re-adoption by the bound view still starts a new ownership");
        run(&cap, app_call("a", "adopt", json!({"id": id, "instance": "pane_b", "fence": 4}))).await.unwrap();
        assert_eq!(gen(&reg), 2);
        // A refused adoption changes nothing.
        assert_eq!(run(&cap, app_call("a", "adopt", json!({"id": id, "instance": "pane_c", "fence": 3}))).await.unwrap()["reason"], "fenced");
        assert_eq!(gen(&reg), 2);
    }

    #[tokio::test]
    async fn mute_checks_app_and_instance_including_queued_adoption() {
        let (cap, mock, reg) = setup();
        assert!(cap.ops().contains(&"setMuted"));
        let id = create(&cap, "a", "pane_a").await;
        assert_eq!(run(&cap, app_call("a", "setMuted", json!({"id":id,"muted":true}))).await.unwrap(), json!({"ok":true,"muted":true}));
        let queued = NativeCmd::Owned { id:id.clone(), app_id:"a".into(), view_instance:"pane_a".into(), gen:0, command:Box::new(NativeCmd::SetMuted{id:id.clone(),muted:false}) };
        run(&cap, app_call("a", "adopt", json!({"id":id,"viewInstance":"pane_b"}))).await.unwrap();
        assert_eq!(queued.check_owner(&reg).unwrap_err().code, ErrorCode::Forbidden);
        let before = mock.seen().len();
        for args in [json!({"id":id,"muted":false}), json!({"id":id,"muted":false,"viewInstance":"pane_a"})] {
            assert_eq!(run(&cap, app_call("a","setMuted",args)).await.unwrap_err().code, ErrorCode::Forbidden);
        }
        assert_eq!(run(&cap, app_call("b","setMuted",json!({"id":id,"muted":false,"viewInstance":"pane_b"}))).await.unwrap_err().code, ErrorCode::Forbidden);
        for value in [Value::Null,json!("true"),json!(1)] {
            assert_eq!(run(&cap, app_call("a","setMuted",json!({"id":id,"muted":value,"viewInstance":"pane_b"}))).await.unwrap_err().code, ErrorCode::InvalidInput);
        }
        assert_eq!(mock.seen().len(),before);
        assert_eq!(run(&cap, app_call("a","setMuted",json!({"id":id,"muted":false,"viewInstance":"pane_b"}))).await.unwrap(),json!({"ok":true,"muted":false}));
    }

    #[tokio::test]
    async fn blocking_hosts_is_for_the_page_s_own_view_and_takes_plain_host_names_only() {
        let (cap, mock, _reg) = setup();
        assert!(cap.ops().contains(&"setBlocked"));
        let id = create(&cap, "a", "pane_a").await;
        assert_eq!(run(&cap, app_call("a", "setBlocked", json!({"id": id, "hosts": ["Ads.Example.com", "ads.example.com", "t.co"]}))).await.unwrap(), json!({"ok": true, "blocked": 2}));
        assert!(mock.seen().iter().any(|s| s == &format!("blocked {id} ads.example.com,t.co")), "{:?}", mock.seen());
        let before = mock.seen().len();
        assert_eq!(run(&cap, app_call("b", "setBlocked", json!({"id": id, "hosts": []}))).await.unwrap_err().code, ErrorCode::Forbidden);
        for hosts in [Value::Null, json!("t.co"), json!(["*.t.co"]), json!(["t.co/x"])] {
            assert_eq!(run(&cap, app_call("a", "setBlocked", json!({"id": id, "hosts": hosts}))).await.unwrap_err().code, ErrorCode::InvalidInput);
        }
        assert_eq!(mock.seen().len(), before);
        assert_eq!(run(&cap, app_call("a", "setBlocked", json!({"id": id, "hosts": []}))).await.unwrap(), json!({"ok": true, "blocked": 0}));
    }

    #[tokio::test]
    async fn input_acts_only_as_the_bound_view_and_a_paused_input_is_refused_after_adoption() {
        let (cap, mock, reg) = setup();
        let id = create(&cap, "a", "pane_a").await;
        let click = |view: Option<&str>| {
            let mut a = json!({"id": id, "action": "click", "point": {"x": 5, "y": 6}});
            if let Some(v) = view {
                a["viewInstance"] = json!(v);
            }
            a
        };
        run(&cap, app_call("a", "input", click(Some("pane_a")))).await.unwrap();
        assert!(mock.seen().iter().any(|l| l.starts_with(&format!("native {id} "))), "{:?}", mock.seen());
        // A paused input snapshotted the owner before an A-B-A adoption: each of its commands is refused on the UI thread.
        let paused = PageOwner { app_id: "a".into(), view_instance: "pane_a".into(), gen: reg.get(&id).unwrap().owner_gen };
        run(&cap, app_call("a", "adopt", json!({"id": id, "viewInstance": "pane_b"}))).await.unwrap();
        let before = mock.seen().len();
        for view in [Some("pane_a"), None] {
            assert_eq!(run(&cap, app_call("a", "input", click(view))).await.unwrap_err().code, ErrorCode::Forbidden);
        }
        assert_eq!(run(&cap, app_call("b", "input", click(Some("pane_b")))).await.unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(mock.seen().len(), before, "a refused input reaches no window");
        run(&cap, app_call("a", "adopt", json!({"id": id, "viewInstance": "pane_a"}))).await.unwrap();
        for cmd in [NativeCmd::NativeInput { id: id.clone(), events: vec![] }, NativeCmd::Agent { id: id.clone(), func: "focus".into(), args: vec![] }] {
            assert_eq!(paused.wrap(&id, cmd).check_owner(&reg).unwrap_err().code, ErrorCode::Forbidden);
        }
        // The current view still types; so does an agent (the trusted path), whatever view it names.
        run(&cap, app_call("a", "input", click(Some("pane_a")))).await.unwrap();
        let agent = Actor::Agent { run_id: "r".into(), app_id: "a".into() };
        run(&cap, call(agent, Some("a"), "input", click(Some("pane_zzz")))).await.unwrap();
    }

    #[tokio::test]
    async fn point_coordinates_and_title_updates_reach_distinct_native_commands() {
        let (cap,mock,_) = setup();
        let id=create(&cap,"a","pane_a").await;
        run(&cap,app_call("a","inspect",json!({"id":id,"developerMode":true,"mode":"point","x":12.5,"y":24}))).await.unwrap();
        assert_eq!(mock.seen().last().unwrap(),&format!("inspect {id} at 12.5,24"));
        let before=mock.seen().len();
        run(&cap,call(Actor::System,None,"devtools.window",json!({"pageId":id,"title":"Changed title","updateOnly":true}))).await.unwrap();
        assert_eq!(&mock.seen()[before..], &[format!("inspector-title {id} Changed title")]);
        assert_eq!(run(&cap,app_call("a","devtools.window",json!({"pageId":id,"title":"Forged","updateOnly":true}))).await.unwrap_err().code,ErrorCode::Forbidden);
        assert!(run(&cap,call(Actor::System,None,"devtools.window",json!({"title":"Missing page","updateOnly":true}))).await.is_err());
    }

}
