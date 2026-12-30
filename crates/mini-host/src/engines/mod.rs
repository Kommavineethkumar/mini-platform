//! Browser engines (CONTRACT § 3.6): the built-in ("system") engine plus downloadable engine
//! packs behind the same `host.webview` op set.
//!
//! * [`Engines`] is the registry: `GET /api/v1/engines`, artifact downloads
//!   (`POST|DELETE /api/v1/engines/{id}/download`), `POST /api/v1/engines/switch`, and the
//!   lifecycle (idle stop, pack uninstall, quit).
//! * [`WebviewRouter`] is the `host.webview` capability the host registers. It wraps the desktop's
//!   native provider (the system engine) and routes pages of engine packs to the Chromium provider
//!   ([`chromium`]), which speaks CDP. Ownership, limits and events are the same for both.
//!
//! Test and development overrides (environment, `<ID>` = the pack id upper-cased with every other
//! character turned into `_`, e.g. `DEV_MINI_ENGINE_CHROMIUM`):
//! * `MINI_ENGINE_ARTIFACT_<ID>=file:///…/chrome.zip` (or `https://…`): where the artifact is read
//!   from. The manifest's `sha256` and `size` are still checked.
//! * `MINI_ENGINE_LOCAL_<ID>=/usr/bin/google-chrome`: use an engine already on this machine instead
//!   of a download (the pack then counts as downloaded).
//! * `MINI_ENGINE_IDLE_MS`: idle time before a browser with no pages stops (default 5 min; a private one after 30 s at most).

pub mod autokeys;
pub mod autolog;
pub mod autoplan;
pub mod autostate;
pub mod cdp;
pub mod cef;
pub mod chromium;
pub mod cookies;
pub mod devmode;
pub mod discover;
pub mod er1;
pub mod guarded_way;
pub mod kept_downloads;
pub mod launchcheck;
pub mod sites;
pub mod stay_out;

#[cfg(test)]
mod download_tests;

use crate::api::JsonBody;
use crate::auth::Caller;
use crate::error::{err, forbidden, ApiError};
use crate::state::{HostState, S};
use axum::extract::{Path as AxPath, State};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use chromium::{Chromium, Launch};
use mini_contract::webview_data::{self, DataClear, DataClearResult};
use mini_contract::{
    now_ms, Actor, BoxFuture, CapCall, CapOutput, Capability, ErrorCode, Event, InstalledApp, MiniError, MiniResult, SideEffect,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fmt;
use std::io::{Read, Seek, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};
use tokio::sync::watch;

/// Characters that make a file name read differently from what it is: control characters, soft hyphen, zero-width and
/// bidirectional marks, overrides and isolates (a right-to-left override turns "photo<RLO>gpj.exe" into "photoexe.jpg"),
/// word joiner and invisible operators, the byte order mark, interlinear marks and the invisible tag characters. Joiners
/// (U+200C, U+200D) stay: emoji and several scripts need them. The browser's name check (`core/downloads.ts`) drops the same set.
fn is_hidden_name_char(c: char) -> bool {
    c.is_control()
        || matches!(c,
            '\u{00AD}' | '\u{061C}' | '\u{180E}' | '\u{200B}' | '\u{200E}'..='\u{200F}' | '\u{2028}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}' | '\u{FEFF}' | '\u{FFF9}'..='\u{FFFB}' | '\u{E0000}'..='\u{E007F}')
}

/// A downloaded file's name without its hidden characters, so the name on disk is the one a person is shown.
pub fn clean_download_name(name: &str) -> String {
    name.chars().filter(|c| !is_hidden_name_char(*c)).collect()
}

pub const SETTING: &str = "browser.engine";
pub const SYSTEM: &str = "system";
pub const CEF_ENGINE_ID: &str = "cef";
pub const PROTOCOL: &str = "mini.webview/1";
/// What a switch cannot carry across engines (CONTRACT § 3.6).
pub const NOT_MOVED: &[&str] = &["localStorage", "indexedDB", "serviceWorkers", "cache"];
const MARKER: &str = ".mini-engine.json";
/// Unpacked artifacts larger than this are refused (zip bombs).
const MAX_UNPACKED: u64 = 4 << 30;
/// Ops of § 3.1 (plus `closeAll`, `capture`) that every engine serves.
const BASE_OPS: &[&str] = &[
    "create", "navigate", "setBounds", "show", "hide", "back", "forward", "reload", "stop", "close", "closeAll", "eval", "find",
    "fillCredentials", "zoom", "list", "capture",
];
/// Ops added by § 3.6.
const ENGINE_OPS: &[&str] = &[
    "adopt", "syncCookies", "setMuted", "setBlocked", "edit", "hitTest", "cancelDownload", "answerDownload", "keepDownload",
    "frameAck", "input", "cookies.export", "cookies.import", "cookies.sync",
    // § 3.1.1
    "snapshot", "frames", "console", "network", "answerDialog", "answerPermission", "answerAuth", "answerFileChooser", "holdPrompt", "inspect", "overlay", "watch", "origins", "anchor", "marks", "stored", "docCache",
    "setStorePolicy", "setAppearance", "clearStore", "clearStore.check", "preconnect",
    "setKeepAlive", "data.clear",
    // What a page loaded in the background has to go by: free memory, a busy processor, the battery, a pause.
    "conditions",
    // Print: the downloadable Chromium engines save the page as a PDF (`chromium/print.rs`); the built-in engine opens the
    // system print dialog (`crates/mini-desktop`, CR IDE3). An engine's row says `features.page.print` where it works.
    "print",
];

/// `setAppearance {scheme}`: the `prefers-color-scheme` pages in the downloadable engines report. `"system"` (None)
/// follows the OS appearance, which is what they do with no override.
fn parse_color_scheme(scheme: &str) -> MiniResult<Option<&'static str>> {
    match scheme {
        "light" => Ok(Some("light")),
        "dark" => Ok(Some("dark")),
        "system" => Ok(None),
        _ => Err(MiniError::invalid("scheme must be \"light\", \"dark\" or \"system\".")),
    }
}
/// The answer of `conditions`. A fact the system does not give is left out: a caller then goes ahead without it.
fn conditions(sample: cef::ResourceSample, power: Option<crate::power::Power>, paused: bool, cut_off: bool) -> Value {
    let mut out = json!({ "paused": paused });
    if cut_off {
        out["online"] = json!(false);
    }
    if sample.total_mem_bytes > 0 {
        out["totalMemoryBytes"] = json!(sample.total_mem_bytes);
        out["availableMemoryBytes"] = json!(sample.available_mem_bytes);
        out["cpuUsedPct"] = json!((f64::from(sample.cpu_used_pct) * 10.0).round() / 10.0);
    }
    if let Some(power) = power {
        out["power"] = json!(power.as_str());
    }
    out
}

/// Whether nothing beyond this computer's own networks can be reached: the system has no route out, as with Wi-Fi off. It asks the
/// routing table (an address set aside for documentation stands for "anywhere"); connecting a datagram socket sends nothing. A proxy on
/// the own network may lead out without a route, so with one the answer is that nobody knows.
fn cut_off() -> bool {
    let proxied = guarded_way::proxy_in_env();
    let way = |own: &str, any: &str| std::net::UdpSocket::bind(own).is_ok_and(|s| s.connect(any).is_ok());
    !proxied && !way("0.0.0.0:0", "192.0.2.1:9") && !way("[::]:0", "[2001:db8::1]:9")
}

/// Host-internal op of a desktop provider: show the operating system's open dialog over a Mini window and return the
/// chosen paths (`{paths}` or `{cancelled: true}`). `Actor::System` only; apps and agents never reach it.
pub const PICK_FILES_OP: &str = "files.pick";

// ---------------------------------------------------------------- basics

/// The desktop's open dialog as a [`chromium::FilePicker`]: one `files.pick` call on the native provider. The
/// answer holds the real paths and goes no further than the engine.
struct SystemFilePicker {
    sys: Arc<dyn Capability>,
    state: Arc<OnceLock<Weak<HostState>>>,
}

impl chromium::FilePicker for SystemFilePicker {
    fn pick(&self, req: chromium::PickRequest) -> BoxFuture<'static, Option<Vec<PathBuf>>> {
        let sys = self.sys.clone();
        let state = self.state.get().and_then(|w| w.upgrade());
        Box::pin(async move {
            let state = state?;
            let call = CapCall {
                actor: Actor::System,
                app_id: Some(req.app_id.clone()),
                context: req.context.clone(),
                op: PICK_FILES_OP.into(),
                args: json!({ "multiple": req.multiple, "accept": req.accept, "viewInstance": req.view_instance }),
                constraints: json!({}),
                env: crate::env::host_env(&state),
            };
            match sys.call(call).await {
                Ok(CapOutput::Json(v)) => {
                    let paths: Vec<PathBuf> = v.get("paths").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(PathBuf::from).collect()).unwrap_or_default();
                    (!paths.is_empty()).then_some(paths)
                }
                Ok(_) => None,
                Err(e) => {
                    tracing::warn!(error = %e.message, "the file dialog failed");
                    None
                }
            }
        })
    }
}

/// Website data store of a page (CONTRACT § 3.1). `Project` is a separate persistent profile per Portal project
/// (`docs/design/browser-project-identities.md`): its own cookies, storage, cache and site permissions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Store {
    Personal,
    Agent,
    Private,
    Project(ProjectKey),
}

/// The key of a project profile: 1–32 of `a-z`, `0-9`, `-`, not starting or ending with `-`. Kept as the store name
/// `project-<key>` in a fixed buffer, so `Store` stays `Copy` and the name doubles as the profile folder name.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct ProjectKey {
    len: u8,
    buf: [u8; PROJECT_PREFIX.len() + PROJECT_KEY_MAX],
}

pub const PROJECT_PREFIX: &str = "project-";
pub const PROJECT_KEY_MAX: usize = 32;

impl ProjectKey {
    pub fn parse(key: &str) -> MiniResult<ProjectKey> {
        let ok = !key.is_empty()
            && key.len() <= PROJECT_KEY_MAX
            && key.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !key.starts_with('-')
            && !key.ends_with('-');
        if !ok {
            return Err(MiniError::invalid("project must be 1-32 lowercase letters, digits or dashes."));
        }
        let mut buf = [0u8; PROJECT_PREFIX.len() + PROJECT_KEY_MAX];
        let name = format!("{PROJECT_PREFIX}{key}");
        buf[..name.len()].copy_from_slice(name.as_bytes());
        Ok(ProjectKey { len: name.len() as u8, buf })
    }
    /// `project-<key>`.
    pub fn name(&self) -> &str {
        std::str::from_utf8(&self.buf[..self.len as usize]).unwrap_or("project-invalid")
    }
    /// `<key>` alone.
    pub fn key(&self) -> &str {
        &self.name()[PROJECT_PREFIX.len()..]
    }
}

impl fmt::Debug for ProjectKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ProjectKey({})", self.key())
    }
}

impl Store {
    pub fn as_str(&self) -> &str {
        match self {
            Store::Personal => "personal",
            Store::Agent => "agent",
            Store::Private => "private",
            Store::Project(k) => k.name(),
        }
    }
    pub fn parse(s: &str) -> MiniResult<Store> {
        match s {
            "personal" => Ok(Store::Personal),
            "agent" => Ok(Store::Agent),
            "private" => Ok(Store::Private),
            _ => match s.strip_prefix(PROJECT_PREFIX) {
                Some(k) => Ok(Store::Project(ProjectKey::parse(k)?)),
                None => Err(MiniError::invalid("store must be personal, agent, private or project-<key>.")),
            },
        }
    }
    /// Stores whose data lives in a profile folder that is kept (everything but `private`).
    pub fn persistent(&self) -> bool {
        !matches!(self, Store::Private)
    }
}

/// The artifact key for this machine: `mac-arm64`, `mac-x64`, `linux64`, `linux-arm64`, `win64`.
pub fn platform() -> &'static str {
    if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "mac-arm64"
        } else {
            "mac-x64"
        }
    } else if cfg!(target_os = "windows") {
        "win64"
    } else if cfg!(target_arch = "aarch64") {
        "linux-arm64"
    } else {
        "linux64"
    }
}

/// The `features.page` block of an engine row: what the Browser can expect from a script it runs in a page.
/// `evalReturnsValues` says whether the engine sends back what a script computed. Every engine does: the built-in
/// one and the Chromium ones always did, and the CEF engine since its result channel landed (C5). The flag stays so
/// that the Browser keeps its fail-safe for an engine that cannot, and for a host older than this field.
fn page_features() -> Value {
    json!({ "evalReturnsValues": true })
}

/// The `features.page` block of the built-in engine's row. `print` is `true` where `host.webview/print` opens the system
/// print dialog over the page: the desktop serves the op (CR IDE3) on macOS and Linux. On Windows the desktop answers
/// `unsupported` for now, so the row says nothing there and the Browser keeps its entry hidden.
fn system_page_features(serves_print: bool) -> Value {
    let mut page = page_features();
    if serves_print && cfg!(any(target_os = "macos", target_os = "linux")) {
        page["print"] = json!(true);
    }
    page
}

/// The `features.page` block of a downloadable engine's row. `print` is `true` only for a Chromium the host drives over
/// CDP, where `host.webview/print` saves the page as a PDF (`chromium/print.rs`, proven against a real Chrome by its own
/// test). The built-in engine and CEF do not say `true`: the Browser shows "Save as PDF" only where a row does.
fn pack_page_features(family: Option<&str>) -> Value {
    let mut page = page_features();
    if family == Some("chromium") {
        page["print"] = json!(true);
    }
    page
}

/// What a person can use on a page of the CEF engine today: the `features.automation` flags of its engine row. A flag is
/// `true` only when the feature works on a CEF page right now. The Browser reads `false` as "this engine cannot do it",
/// so it can hide the control or say so, instead of offering something that fails without a word.
const CEF_AUTOMATION: &[(&str, bool)] = &[
    ("snapshot", false),
    ("trustedInput", true),
    ("frames", false),
    ("console", false),
    ("network", false),
    ("dialogs", true),
    ("permissions", false),
    ("auth", false),
    ("fileChooser", false),
    ("inspect", true),
    ("isolatedWorld", false),
];

/// The page features of the CEF engine row, next to `evalReturnsValues` (see [`page_features`]). Same rule as
/// [`CEF_AUTOMATION`]: every flag starts `false`, and the phase that makes the feature real turns its own flag on in the
/// same change. `find` stays `false` until a search reports how many matches it found.
const CEF_PAGE: &[(&str, bool)] = &[
    ("find", false),
    ("contextMenu", false),
    ("download", false),
    ("fullscreen", false),
    ("print", false),
    ("popupWidgets", false),
    ("capture", false),
];

/// A table of flags as the JSON object an engine row carries.
fn flags(table: &[(&str, bool)]) -> Value {
    Value::Object(table.iter().map(|(name, on)| ((*name).to_string(), json!(on))).collect())
}

/// The `features` block of the CEF engine row. Every flag in it comes from the tables above, so the row cannot say more
/// than the host does. `profiles` is false because CEF keeps no store apart (see [`cef_serves`]): the Browser then never
/// picks it for a private, agent or project page.
fn cef_features() -> Value {
    let mut page = page_features();
    if let (Some(page), Value::Object(own)) = (page.as_object_mut(), flags(CEF_PAGE)) {
        page.extend(own);
    }
    json!({ "drm": [], "page": page, "automation": flags(CEF_AUTOMATION), "profiles": false })
}

/// What a person must be told when Mini switches between two engines, apart from what cannot be carried over (`NOT_MOVED`).
/// This is the only place the text lives: Settings shows what the host returns, so no copy elsewhere can go stale. The
/// change that makes sign-ins move to and from CEF changes this function.
fn switch_warnings(from: &str, to: &str) -> Vec<String> {
    if from != to && (from == CEF_ENGINE_ID || to == CEF_ENGINE_ID) {
        vec!["Sign-ins are not carried over yet.".to_string()]
    } else {
        Vec::new()
    }
}

/// Whether the CEF engine may open a page of this store. Until each store has its own browsing context, CEF has one
/// shared context and it belongs to the personal store, so a private, agent or project page must not open there: it
/// would share cookies and logins with the person's own pages.
fn cef_serves(store: Store) -> bool {
    store == Store::Personal
}

/// Where a `create` call opens its page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CreateRoute {
    /// The CEF engine.
    Cef,
    /// CEF was wanted and is running but cannot serve this store, so the built-in engine opens the page instead.
    BuiltIn,
    /// CEF was not wanted or is not running: the call goes to the engine it names, as it always did.
    Other,
}

/// Decides where a page opens. A page that is not the person's own must never open in the one CEF context all pages
/// share (see `cef_serves`), so a private, agent or project page goes to the built-in engine, which keeps each store
/// apart. The store is read only when CEF is going to serve the call.
fn create_route(wants_cef: bool, cef_enabled: bool, args: &Value) -> MiniResult<CreateRoute> {
    if !(wants_cef && cef_enabled) {
        return Ok(CreateRoute::Other);
    }
    Ok(if cef_serves(store_of(args)?) { CreateRoute::Cef } else { CreateRoute::BuiltIn })
}

/// The desktop window a view instance is in: a pop-out's frames are named `pop_<window>` or `pop_<window>.<item>` (the
/// desktop's `registry::window_of_instance`); every other view is in the main window.
fn window_of_view(view_instance: &str) -> &str {
    match view_instance.strip_prefix("pop_") {
        Some(rest) => rest.split_once('.').map_or(rest, |(window, _)| window),
        None => "main",
    }
}

/// Serves one op on an open page of the CEF engine. The caller has already checked that the page belongs to `app`.
///
/// An op CEF does not serve yet is refused as `unsupported` and never answered with a made-up success: a made-up
/// answer reads as "nothing found" or "nothing blocked" and the person trusts it. The Browser reads that refusal
/// and carries on without the feature. `setMuted` and `find` do real work today, and stay until their own changes.
async fn cef_page_op(eng: &Engines, id: &str, app: &str, op: &str, args: &Value) -> MiniResult<Value> {
    Ok(match op {
        "navigate" => {
            eng.cef.navigate(id, &validate_nav_url(arg_str(args, "url")?)?).await?;
            json!({})
        }
        "setBounds" => {
            let b = args.get("bounds").ok_or_else(|| MiniError::invalid("bounds is required."))?;
            let x = b.get("x").and_then(Value::as_f64).unwrap_or(0.0);
            let y = b.get("y").and_then(Value::as_f64).unwrap_or(0.0);
            let w = b.get("w").and_then(Value::as_f64).unwrap_or(1.0);
            let h = b.get("h").and_then(Value::as_f64).unwrap_or(1.0);
            let scale = args.get("scale").and_then(Value::as_f64).filter(|s| s.is_finite() && *s > 0.0);
            let radius = args.get("radius").and_then(Value::as_f64).unwrap_or(0.0);
            eng.cef.set_bounds(id, (x, y, w, h), scale, radius)?;
            json!({})
        }
        "show" => { eng.cef.set_visible(id, true).await?; json!({}) }
        // `reason: "occluded"` says the window went off screen or behind another: throttled, never put to sleep for that.
        "hide" => {
            let occluded = args.get("reason").and_then(Value::as_str) == Some("occluded");
            eng.cef.set_visible_because(id, false, occluded).await?;
            json!({})
        }
        "back" => { eng.cef.simple_op(id, "back").await?; json!({}) }
        "forward" => { eng.cef.simple_op(id, "forward").await?; json!({}) }
        "reload" => { eng.cef.simple_op(id, "reload").await?; json!({}) }
        "stop" => { eng.cef.simple_op(id, "stop").await?; json!({}) }
        "close" => { eng.cef.close(id)?; json!({}) }
        "zoom" => {
            let f = args.get("factor").and_then(Value::as_f64).unwrap_or(1.0).clamp(0.25, 5.0);
            eng.cef.zoom(id, f)?;
            json!({})
        }
        "setMuted" => {
            let m = opt_bool(args, "muted")?.unwrap_or(false);
            eng.cef.set_muted(id, m)?;
            json!({ "ok": true, "muted": m, "state": "confirmed" })
        }
        "setKeepAlive" => {
            let on = opt_bool(args, "on")?.ok_or_else(|| MiniError::invalid("on is required."))?;
            eng.cef.set_keep_alive(id, on)?;
            json!({ "ok": true, "applied": true })
        }
        "find" => {
            let text = args.get("text").and_then(Value::as_str).unwrap_or("");
            let back = opt_bool(args, "backwards")?.unwrap_or(false);
            eng.cef.find(id, text, back)?;
            // C31: the helper has no find-result handler yet, so the count is unknown. `features.page.find` says so.
            json!({ "found": !text.is_empty(), "count": 0, "index": 0 })
        }
        "eval" => {
            // The page's answer, or the error that says why there is none (see `CefRuntime::eval`).
            json!({ "result": eng.cef.eval(id, app, eval_script(args)?).await? })
        }
        // A page's alert, confirm or prompt: the answer, and keeping the request alive while a person decides. Other
        // kinds of request (permission, sign-in, file chooser) are not raised by this engine yet, so their answers stay
        // unsupported below.
        "answerDialog" => eng.cef.answer_dialog(id, app, args).await?,
        "holdPrompt" => eng.cef.hold_prompt(id, app, args)?,
        _ => return Err(autoplan::err::unsupported(format!("This page's engine does not support {op} yet."))),
    })
}

/// The answer to `create` for a page the built-in engine opened in place of CEF: it names the engine that really made the
/// page, so the Browser does not record CEF for it.
fn named_built_in(out: CapOutput) -> CapOutput {
    match out {
        CapOutput::Json(mut v) => {
            if let Some(o) = v.as_object_mut() {
                o.insert("engine".into(), json!(SYSTEM));
            }
            CapOutput::Json(v)
        }
        other => other,
    }
}

fn system_label() -> (&'static str, &'static str) {
    if cfg!(target_os = "macos") {
        ("WebKit (built in)", "webkit")
    } else if cfg!(target_os = "windows") {
        ("Microsoft Edge WebView2 (built in)", "chromium")
    } else {
        ("WebKitGTK (built in)", "webkit")
    }
}

fn env_key(pack: &str) -> String {
    pack.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).collect()
}

/// `MINI_ENGINE_LOCAL_<ID>`: an engine binary already on this machine.
fn local_override(pack: &str) -> Option<PathBuf> {
    let p = PathBuf::from(std::env::var_os(format!("MINI_ENGINE_LOCAL_{}", env_key(pack)))?);
    (p.is_absolute() && is_exec(&p)).then_some(p)
}

fn artifact_override(pack: &str) -> Option<String> {
    std::env::var(format!("MINI_ENGINE_ARTIFACT_{}", env_key(pack))).ok().filter(|v| !v.is_empty())
}

fn is_exec(p: &Path) -> bool {
    let Ok(m) = std::fs::metadata(p) else { return false };
    if !m.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        m.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    true
}

pub(crate) fn restrict(p: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o700));
    }
    let _ = p;
}

pub(crate) fn kill_group(pid: Option<u32>, hard: bool) {
    #[cfg(unix)]
    if let Some(pid) = pid {
        // Engines lead their own process group, so this reaches the renderers and GPU process too.
        unsafe {
            libc::kill(-(pid as i32), if hard { libc::SIGKILL } else { libc::SIGTERM });
        }
    }
    #[cfg(not(unix))]
    let _ = (pid, hard);
}

/// Delete everything in a pack folder except its `profiles`; the bytes freed. Blocking: call off the async workers.
fn free_download(root: &Path) -> u64 {
    let before = du(root);
    if let Ok(rd) = std::fs::read_dir(root) {
        for e in rd.flatten() {
            if e.file_name() == "profiles" {
                continue;
            }
            let p = e.path();
            let _ = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
        }
    }
    let after = du(root);
    update_du_cache(root, after);
    before.saturating_sub(after)
}

fn du(p: &Path) -> u64 {
    let Ok(m) = std::fs::symlink_metadata(p) else { return 0 };
    if m.is_dir() {
        std::fs::read_dir(p).map(|rd| rd.flatten().map(|e| du(&e.path())).sum()).unwrap_or(0)
    } else {
        m.len()
    }
}

struct DuCache {
    entries: std::collections::HashMap<PathBuf, (std::time::Instant, u64)>,
    in_flight: std::collections::HashSet<PathBuf>,
}

fn du_cache() -> &'static std::sync::Mutex<DuCache> {
    static CACHE: OnceLock<std::sync::Mutex<DuCache>> = OnceLock::new();
    CACHE.get_or_init(|| {
        std::sync::Mutex::new(DuCache {
            entries: std::collections::HashMap::new(),
            in_flight: std::collections::HashSet::new(),
        })
    })
}

/// Forget the size kept for `p`: a download was put there or removed, so the kept one is wrong.
fn du_forget(p: &Path) {
    if let Ok(mut g) = du_cache().lock() {
        g.entries.remove(p);
    }
}

fn update_du_cache(p: &Path, bytes: u64) {
    if let Ok(mut g) = du_cache().lock() {
        if g.entries.len() > 64 {
            g.entries.clear();
        }
        g.entries.insert(p.to_path_buf(), (std::time::Instant::now(), bytes));
    }
}

/// Cached `du(p)` with stale-while-revalidate (120s TTL) so `GET /api/v1/engines` never stalls
/// recursively `stat()`-ing thousands of Chromium/CEF bundle files on warm Settings opens.
fn du_cached(p: &Path) -> u64 {
    use std::time::{Duration, Instant};
    const TTL: Duration = Duration::from_secs(120);
    let now = Instant::now();
    if let Ok(mut g) = du_cache().lock() {
        if let Some(&(at, bytes)) = g.entries.get(p) {
            if now.duration_since(at) < TTL {
                return bytes;
            }
            if g.in_flight.insert(p.to_path_buf()) {
                let path = p.to_path_buf();
                std::thread::spawn(move || {
                    let fresh = du(&path);
                    if let Ok(mut g) = du_cache().lock() {
                        if g.entries.len() > 64 {
                            g.entries.clear();
                        }
                        g.entries.insert(path.clone(), (Instant::now(), fresh));
                        g.in_flight.remove(&path);
                    }
                });
            }
            return bytes;
        }
    }
    let bytes = du(p);
    update_du_cache(p, bytes);
    bytes
}

// ---------------------------------------------------------------- engine block

#[derive(Debug, Clone)]
pub struct Artifact {
    pub url: String,
    pub sha256: String,
    pub size: u64,
    pub entry: String,
    /// macOS: the Developer ID team the program must be signed by (ER1).
    pub team_id: Option<String>,
    /// Windows: text the Authenticode subject must contain (ER1).
    pub publisher: Option<String>,
}

#[derive(Debug, Clone)]
pub struct EngineSpec {
    pub family: String,
    pub version: String,
    pub artifacts: HashMap<String, Artifact>,
    pub features: Value,
    /// `stable` | `beta` | `developer` (CfT builds are `developer`: testing only, no auto-update).
    pub channel: String,
    /// Who built and signed the artifacts, e.g. `google-cft` (later: Mini's own signed CEF build).
    pub signer: Option<String>,
    /// Where the artifacts come from, e.g. `chrome-for-testing`. A field, so a later pack version
    /// can swap the source without any change for apps.
    pub source: Option<String>,
    /// `YYYY-MM-DD`: the upstream Chrome stable this build includes (ER1).
    pub min_upstream: Option<String>,
}

fn safe_rel(p: &str) -> bool {
    !p.is_empty() && !p.starts_with(['/', '\\']) && !p.contains(':') && p.split(['/', '\\']).all(|s| !s.is_empty() && s != ".." && s != ".")
}

impl EngineSpec {
    /// Parse and check a manifest's `engine` block.
    pub fn parse(v: &Value) -> MiniResult<EngineSpec> {
        let o = v.as_object().ok_or_else(|| MiniError::invalid("engine must be an object."))?;
        if let Some(p) = o.get("protocol").and_then(Value::as_str) {
            if p != PROTOCOL {
                return Err(MiniError::invalid(format!("engine.protocol must be {PROTOCOL}.")));
            }
        }
        let family = o.get("family").and_then(Value::as_str).unwrap_or("");
        if !matches!(family, "chromium" | "webkit") {
            return Err(MiniError::invalid("engine.family must be chromium or webkit."));
        }
        let version = o.get("version").and_then(Value::as_str).unwrap_or("");
        if version.is_empty() || version.len() > 64 || version.starts_with('.') || !version.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')) {
            return Err(MiniError::invalid("engine.version must be 1–64 of A-Z a-z 0-9 . - _"));
        }
        let mut artifacts = HashMap::new();
        if let Some(a) = o.get("artifacts").and_then(Value::as_object) {
            for (k, v) in a {
                let url = v.get("url").and_then(Value::as_str).unwrap_or("");
                let sha = v.get("sha256").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
                let size = v.get("size").and_then(Value::as_u64).unwrap_or(0);
                let entry = v.get("entry").and_then(Value::as_str).unwrap_or("");
                if !url.starts_with("https://") {
                    return Err(MiniError::invalid(format!("engine.artifacts.{k}.url must be https.")));
                }
                if sha.len() != 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Err(MiniError::invalid(format!("engine.artifacts.{k}.sha256 must be 64 hex digits.")));
                }
                if size == 0 || size > MAX_UNPACKED {
                    return Err(MiniError::invalid(format!("engine.artifacts.{k}.size is missing or too large.")));
                }
                if !safe_rel(entry) {
                    return Err(MiniError::invalid(format!("engine.artifacts.{k}.entry must be a relative path inside the artifact.")));
                }
                let pin = |key: &str, ok: fn(&str) -> bool| -> MiniResult<Option<String>> {
                    match v.get(key) {
                        None | Some(Value::Null) => Ok(None),
                        Some(Value::String(x)) if ok(x) => Ok(Some(x.clone())),
                        Some(_) => Err(MiniError::invalid(format!("engine.artifacts.{k}.{key} is not valid."))),
                    }
                };
                let (team_id, publisher) = (pin("teamId", er1::valid_team_id)?, pin("publisher", er1::valid_publisher)?);
                artifacts.insert(k.clone(), Artifact { url: url.into(), sha256: sha, size, entry: entry.into(), team_id, publisher });
            }
        }
        let label = |k: &str| -> MiniResult<Option<String>> {
            match o.get(k) {
                None | Some(Value::Null) => Ok(None),
                Some(Value::String(v)) if !v.is_empty() && v.len() <= 64 && v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')) => Ok(Some(v.clone())),
                Some(_) => Err(MiniError::invalid(format!("engine.{k} must be 1–64 of A-Z a-z 0-9 . - _"))),
            }
        };
        let channel = label("channel")?.unwrap_or_else(|| "stable".into());
        if !matches!(channel.as_str(), "stable" | "beta" | "developer") {
            return Err(MiniError::invalid("engine.channel must be stable, beta or developer."));
        }
        Ok(EngineSpec {
            family: family.into(),
            version: version.into(),
            artifacts,
            features: o.get("features").cloned().unwrap_or(json!({})),
            channel,
            signer: label("signer")?,
            source: label("source")?,
            min_upstream: match o.get("minUpstream") {
                None | Some(Value::Null) => None,
                Some(Value::String(d)) if er1::parse_date(d).is_some() => Some(d.clone()),
                Some(_) => return Err(MiniError::invalid("engine.minUpstream must be a date like 2026-10-28.")),
            },
        })
    }

    pub fn artifact(&self) -> Option<&Artifact> {
        self.artifacts.get(platform())
    }

    /// `{extensions?, devtools?, drm: [keySystems]}`. `drm` is empty here: the host fills it from a probe of the
    /// running browser (ER1), never from what the manifest claims.
    pub fn features_json(&self) -> Value {
        let f = &self.features;
        let mut out = json!({ "drm": [] });
        for k in ["extensions", "devtools", "codecs"] {
            if let Some(v) = f.get(k).filter(|v| !v.is_null()) {
                out[k] = v.clone();
            }
        }
        out
    }
}

// ---------------------------------------------------------------- packs on this host

fn engines_root(profile: &Path) -> PathBuf {
    profile.join("engines")
}

fn pack_root(profile: &Path, pack: &str) -> PathBuf {
    engines_root(profile).join(pack)
}

fn version_dir(profile: &Path, pack: &str, version: &str) -> PathBuf {
    pack_root(profile, pack).join(version)
}

fn is_downloaded(profile: &Path, pack: &str, spec: &EngineSpec) -> bool {
    version_dir(profile, pack, &spec.version).join(MARKER).is_file()
}

/// Installed engine packs (one per app id), with their parsed block.
fn packs(state: &HostState) -> MiniResult<Vec<(InstalledApp, MiniResult<EngineSpec>)>> {
    let mut out: Vec<(InstalledApp, MiniResult<EngineSpec>)> = Vec::new();
    let ctx = state.current_context()?;
    let visible = crate::apps::visible_apps(state, &ctx)?;
    for app in state.cached_apps()?.iter() {
        if app.manifest.engine_block().is_none() || out.iter().any(|(a, _)| a.id == app.id) {
            continue;
        }
        // Prefer the install visible here.
        let app = visible
            .iter()
            .find(|a| a.id == app.id && a.manifest.engine_block().is_some())
            .cloned()
            .unwrap_or_else(|| app.clone());
        let block = app.manifest.engine_block().cloned().unwrap_or_default();
        out.push((app, EngineSpec::parse(&block)));
    }
    out.sort_by(|a, b| a.0.id.cmp(&b.0.id));
    Ok(out)
}

fn find_pack(state: &HostState, id: &str) -> MiniResult<(InstalledApp, EngineSpec)> {
    let (app, spec) = packs(state)?.into_iter().find(|(a, _)| a.id == id).ok_or_else(|| MiniError::not_found(format!("No engine {id} is installed.")))?;
    Ok((app, spec?))
}

/// Engine packs the catalogue bundled with Mini offers, as `(id, name, engine block)`, read once. A row whose engine block
/// is not valid is left out: it could not be installed as an engine anyway.
fn catalog_packs() -> &'static [(String, String, EngineSpec)] {
    static CACHE: OnceLock<Vec<(String, String, EngineSpec)>> = OnceLock::new();
    CACHE.get_or_init(|| {
        let mut rows: Vec<(String, String, EngineSpec)> = crate::apps::parse_local_catalog()
            .into_iter()
            .filter_map(|p| {
                let spec = EngineSpec::parse(p.manifest.engine_block()?).ok()?;
                Some((p.listing.package_id, p.manifest.name, spec))
            })
            .collect();
        rows.sort_by(|a, b| a.0.cmp(&b.0));
        rows.dedup_by(|a, b| a.0 == b.0);
        rows
    })
}

/// A pack that can open pages now → how to start it.
fn usable(state: &HostState, id: &str) -> MiniResult<(InstalledApp, EngineSpec, Launch)> {
    let (app, spec) = find_pack(state, id)?;
    if !app.enabled {
        return Err(MiniError::forbidden(format!("{} is turned off.", app.manifest.name)).with_detail(json!({ "reason": "disabled" })));
    }
    // ER1: a build far behind Chrome's security fixes does not start (the default engine then falls back to Built-in).
    if let Some((days, level)) = spec.min_upstream.as_deref().and_then(|d| er1::staleness(d, now_ms() / 86_400_000)) {
        if level == er1::Level::Refused {
            return Err(MiniError::new(ErrorCode::Conflict, er1::staleness_text(days, level).unwrap_or_default()).with_detail(json!({ "reason": "stale", "staleDays": days })));
        }
    }
    let exe = match local_override(id) {
        Some(p) => p,
        None => {
            let art = spec
                .artifact()
                .ok_or_else(|| MiniError::new(ErrorCode::UnsupportedRole, format!("{} has no build for this computer ({}).", app.manifest.name, platform())).with_detail(json!({ "reason": "platform" })))?;
            if !is_downloaded(&state.profile, id, &spec) {
                return Err(MiniError::new(ErrorCode::Conflict, format!("{} is not downloaded yet.", app.manifest.name)).with_detail(json!({ "reason": "not_downloaded" })));
            }
            let p = version_dir(&state.profile, id, &spec.version).join(&art.entry);
            if !is_exec(&p) {
                return Err(MiniError::new(ErrorCode::Conflict, format!("{} is damaged; download it again.", app.manifest.name)).with_detail(json!({ "reason": "damaged" })));
            }
            if art.team_id.is_some() || art.publisher.is_some() {
                er1::verify_signer(art.team_id.as_deref(), art.publisher.as_deref(), &p).map_err(|m| MiniError::new(ErrorCode::Conflict, m).with_detail(json!({ "reason": "signature" })))?;
            }
            p
        }
    };
    if spec.family != "chromium" {
        return Err(MiniError::new(ErrorCode::UnsupportedRole, "Only Chromium engine packs can open pages in this version of Mini.").with_detail(json!({ "reason": "family" })));
    }
    let launch = Launch { pack: id.to_string(), version: spec.version.clone(), exe, root: pack_root(&state.profile, id) };
    Ok((app, spec, launch))
}

/// The core setting `browser.engine` (default `"system"`).
pub fn current(state: &HostState) -> String {
    state.store.setting_get(SETTING).ok().flatten().and_then(|v| v.as_str().map(String::from)).unwrap_or_else(|| SYSTEM.into())
}

/// Validate a new value of `browser.engine` (core settings PUT): `"system"` or a usable pack.
pub fn validate_setting(state: &HostState, v: &Value) -> MiniResult<()> {
    match v.as_str() {
        Some(SYSTEM) => Ok(()),
        Some(CEF_ENGINE_ID) if cfg!(target_os = "macos") => Ok(()),
        Some(id) => usable(state, id).map(|_| ()).map_err(|e| MiniError::invalid(format!("browser.engine: {}", e.message)).with_detail(json!({ "engine": id }))),
        None => Err(MiniError::invalid("browser.engine must be \"system\", \"cef\", or an engine pack id.")),
    }
}

// ---------------------------------------------------------------- the registry

#[derive(Debug, Clone)]
struct Progress {
    phase: &'static str,
    received: u64,
    total: u64,
    error: Option<String>,
}

pub struct Engines {
    /// Developer mode as last applied (to the window and to the Chromium pack); one sync at a time.
    dev_sync: tokio::sync::Mutex<Option<bool>>,
    profile: PathBuf,
    system: Option<Arc<dyn Capability>>,
    pub chromium: Arc<Chromium>,
    pub cef: Arc<cef::CefRuntime>,
    downloads: Mutex<HashMap<String, (Progress, Arc<AtomicBool>)>>,
    state: Arc<OnceLock<Weak<HostState>>>,
    ops: &'static [&'static str],
}

impl Engines {
    /// `system`: the desktop's native `host.webview` provider, if this host has a window.
    pub fn new(profile: impl Into<PathBuf>, system: Option<Arc<dyn Capability>>) -> Arc<Self> {
        let idle = std::env::var("MINI_ENGINE_IDLE_MS").ok().and_then(|v| v.parse::<u64>().ok()).map(Duration::from_millis).unwrap_or(chromium::IDLE_DEFAULT);
        let mut ops: Vec<&'static str> = BASE_OPS.to_vec();
        if let Some(s) = &system {
            for op in s.ops() {
                if !ops.contains(op) {
                    ops.push(op);
                }
            }
        }
        for op in ENGINE_OPS {
            if !ops.contains(op) {
                ops.push(op);
            }
        }
        let profile = profile.into();
        let me = Arc::new(Self {
            dev_sync: tokio::sync::Mutex::new(None),
            cef: cef::CefRuntime::new(profile.clone()),
            profile,
            system,
            chromium: Chromium::new(idle),
            downloads: Mutex::new(HashMap::new()),
            state: Arc::new(OnceLock::new()),
            ops: Box::leak(ops.into_boxed_slice()),
        });
        // A desktop that can show the operating system's open dialog is the Chromium pack's file picker.
        if let Some(sys) = me.system.as_ref().filter(|s| s.ops().contains(&PICK_FILES_OP)) {
            me.set_file_picker(Arc::new(SystemFilePicker { sys: sys.clone(), state: me.state.clone() }));
        }
        me
    }

    /// The host's open-file dialog for `answerFileChooser {pick: true}` on engine pages. The desktop registers it.
    pub fn set_file_picker(&self, p: Arc<dyn chromium::FilePicker>) {
        self.chromium.set_file_picker(p);
    }

    /// Register the desktop's native zero-copy GPU presenter for 120Hz CEF Chromium surfaces.
    pub fn set_cef_presenter(&self, p: Arc<dyn cef::CefSurfacePresenter>) {
        self.cef.set_presenter(p);
    }

    pub fn bind(&self, state: &S) {
        let _ = self.state.set(Arc::downgrade(state));
        self.chromium.bind(state);
        self.cef.bind_state(Arc::downgrade(state));
        let _ = state.frame_source.set(Arc::downgrade(&self.chromium));
    }

    fn state(&self) -> MiniResult<S> {
        self.state.get().and_then(|w| w.upgrade()).ok_or_else(|| MiniError::internal("the host is shutting down"))
    }

    fn system_has(&self, op: &str) -> bool {
        self.system.as_ref().is_some_and(|s| s.ops().contains(&op))
    }

    /// The fields of a registry row that come from a pack's engine block, the same for an installed pack and one the
    /// catalogue offers: family, version, `downloadBytes` (this computer's artifact), whether it can be used and why not,
    /// staleness (ER1), features (DRM empty: only a probe of the running browser fills it), channel, signer and source.
    fn spec_fields(&self, e: &mut Value, spec: &EngineSpec, enabled: bool, local: bool) {
        let art = spec.artifact();
        let stale = spec.min_upstream.as_deref().and_then(|d| er1::staleness(d, now_ms() / 86_400_000));
        let reason = if !enabled {
            Some("This engine is turned off.".to_string())
        } else if let Some((days, er1::Level::Refused)) = stale {
            er1::staleness_text(days, er1::Level::Refused)
        } else if art.is_none() && !local {
            Some(format!("This engine has no build for this computer ({}).", platform()))
        } else if spec.family != "chromium" {
            Some("Mini cannot run WebKit engine packs yet.".to_string())
        } else {
            None
        };
        e["family"] = json!(spec.family);
        e["version"] = json!(spec.version);
        e["downloadBytes"] = json!(art.map(|a| a.size));
        e["available"] = json!(reason.is_none());
        e["reason"] = json!(reason);
        e["features"] = spec.features_json();
        if let Some(md) = &spec.min_upstream {
            e["minUpstream"] = json!(md);
            e["startsUntil"] = json!(er1::starts_until(md));
        }
        if let Some((days, level)) = stale {
            e["staleDays"] = json!(days);
            e["stale"] = json!(level.as_str());
            e["warning"] = json!(er1::staleness_text(days, level));
        }
        e["features"]["automation"] = autoplan::features();
        if self.chromium.has_file_picker() {
            e["features"]["automation"]["filePicker"] = json!(true);
        }
        e["channel"] = json!(spec.channel);
        e["signer"] = json!(spec.signer);
        e["source"] = json!(spec.source);
    }

    /// `GET /api/v1/engines`.
    pub fn list(&self, state: &HostState) -> MiniResult<Vec<Value>> {
        let selected = current(state);
        let (label, family) = system_label();
        let drm: Vec<&str> = if cfg!(target_os = "macos") {
            vec!["com.apple.fps"]
        } else if cfg!(target_os = "windows") {
            vec!["com.microsoft.playready"]
        } else {
            vec![]
        };
        let mut out = vec![json!({
            "id": SYSTEM, "family": family, "label": label, "builtIn": true, "installed": true, "downloaded": true,
            "version": null, "downloadBytes": 0, "diskBytes": 0,
            "available": self.system.is_some(),
            "reason": if self.system.is_some() { Value::Null } else { json!("This Mini has no window (mini serve), so it has no built-in engine.") },
            "features": { "drm": drm, "page": system_page_features(self.system_has("print")), "automation": if self.system.is_some() {
                // CONTRACT § 3.1.1: what the built-in engine of this platform really does (crates/mini-desktop/src/auto_*.rs).
                // macOS: native input (NSEvent; scrolling falls back to the page script), prompts and the file panel are Mini's own
                // WKUIDelegate / WKNavigationDelegate in front of wry's (auto_mac_ui.rs; compiled, not yet run on a Mac); its network
                // log is timing only. `inspect` is the engine's capability; it works only while developer mode is on (devmode.rs).
                json!({
                    "snapshot": true, "trustedInput": true, "frames": true, "console": true,
                    "network": if cfg!(target_os = "macos") { json!("timing") } else { json!("full") },
                    "dialogs": true, "permissions": true, "auth": true,
                    "fileChooser": true, "inspect": true, "isolatedWorld": true,
                })
            } else {
                json!({ "snapshot": false, "trustedInput": false, "frames": false, "console": false, "network": false,
                    "dialogs": false, "permissions": false, "auth": false, "fileChooser": false, "inspect": false, "isolatedWorld": false })
            } }, "platform": platform(), "selected": selected == SYSTEM,
            "offscreen": false,
        })];
        let downloads = self.downloads.lock().unwrap().clone();
        let progress_of = |id: &str| downloads.get(id).map(|(p, _)| json!({ "phase": p.phase, "received": p.received, "total": p.total, "error": p.error }));
        let mut installed: Vec<String> = Vec::new();
        for (app, spec) in packs(state)? {
            installed.push(app.id.clone());
            if self.cef.enabled() && app.id == "dev.mini.engine.chromium" {
                continue;
            }
            let root = pack_root(&self.profile, &app.id);
            let local = local_override(&app.id).is_some();
            let mut e = json!({
                "id": app.id, "label": app.manifest.name, "builtIn": false, "installed": true, "enabled": app.enabled,
                "platform": platform(), "selected": selected == app.id, "download": progress_of(&app.id), "local": local,
                "diskBytes": du_cached(&root), "offscreen": true,
                "running": self.chromium.running(&app.id),
            });
            let mut family: Option<String> = None;
            match spec {
                Ok(spec) => {
                    family = Some(spec.family.clone());
                    self.spec_fields(&mut e, &spec, app.enabled, local);
                    e["downloaded"] = json!(local || is_downloaded(&self.profile, &app.id, &spec));
                    // DRM comes from asking the browser itself (probed on its first start, kept per version).
                    let probed = self.chromium.drm_of(&app.id).or_else(|| er1::read_drm_cache(&er1::drm_cache_path(&pack_root(&self.profile, &app.id), &spec.version)));
                    e["features"]["drm"] = json!(probed.clone().unwrap_or_default());
                    e["features"]["drmProbed"] = json!(probed.is_some());
                    // Why this engine last failed to start (cleared when it next starts): Settings shows it with "Try again".
                    e["startError"] = self.chromium.start_error(&app.id).unwrap_or(Value::Null);
                }
                Err(err) => {
                    e["family"] = Value::Null;
                    e["downloaded"] = json!(false);
                    e["available"] = json!(false);
                    e["reason"] = json!(format!("The engine block of this pack is not valid: {}", err.message));
                    e["features"] = json!({});
                }
            }
            e["features"]["page"] = pack_page_features(family.as_deref());
            out.push(e);
        }
        // EUX7: engine packs the bundled catalogue offers but this Mini has not installed, so a fresh profile can offer
        // Chromium. Picking one installs the pack, then downloads its engine; `downloadBytes` is this computer's artifact.
        for (id, name, spec) in catalog_packs() {
            if installed.contains(id) || (self.cef.enabled() && id == "dev.mini.engine.chromium") {
                continue;
            }
            let local = local_override(id).is_some();
            let mut e = json!({
                "id": id, "label": name, "builtIn": false, "installed": false, "downloaded": false,
                "platform": platform(), "selected": selected == *id, "download": progress_of(id), "local": local,
                "diskBytes": du_cached(&pack_root(&self.profile, id)), "offscreen": true, "running": [],
                "startError": null,
            });
            self.spec_fields(&mut e, spec, true, local);
            e["features"]["drmProbed"] = json!(false);
            e["features"]["page"] = pack_page_features(Some(spec.family.as_str()));
            out.push(e);
        }
        if self.cef.enabled() {
            let downloaded = cef::installed_cef(&self.profile).is_some();
            let progress = downloads.get(CEF_ENGINE_ID).map(|(p, _)| json!({ "phase": p.phase, "received": p.received, "total": p.total, "error": p.error }));
            let root = self.profile.join("engines").join("cef");
            let st = self.cef.stats();
            let res = {
                let s = self.cef.last_resource_sample();
                if s.total_mem_bytes > 0 { s } else { cef::sample_system_resources_cached() }
            };
            out.push(json!({
                "id": CEF_ENGINE_ID,
                "family": "chromium",
                "label": "Smooth Chromium",
                "builtIn": false,
                "installed": true,
                "enabled": true,
                "downloaded": downloaded,
                "version": "120Hz IOSurface",
                "downloadBytes": 140_000_000u64,
                "diskBytes": du_cached(&root),
                "available": true,
                "reason": Value::Null,
                "selected": selected == CEF_ENGINE_ID,
                "download": progress,
                "kind": "native",
                "offscreen": false,
                "memoryTier": st.tier.as_str(),
                "maxLiveTabs": st.max_live_tabs,
                "effectiveMaxLiveTabs": st.max_live_tabs,
                "targetFps": st.target_fps,
                "availableMemoryBytes": res.available_mem_bytes,
                "memoryUsedPct": res.mem_used_pct,
                "cpuUsedPct": res.cpu_used_pct,
                "running": if self.cef.is_running() || st.total_tabs > 0 { json!([{ "store": "personal", "pages": st.live_tabs, "hibernated": st.hibernated_tabs }]) } else { json!([]) },
                "platform": platform(),
                "features": cef_features(),
            }));
        }
        Ok(out)
    }

    // ------------------------------------------------------------ downloads

    fn set_progress(&self, id: &str, cancel: &Arc<AtomicBool>, p: Progress) {
        let mut downloads = self.downloads.lock().unwrap();
        if let Some((current, _)) = downloads.get_mut(id).filter(|(_, flag)| Arc::ptr_eq(flag, cancel) && !cancel.load(Ordering::Relaxed)) {
            self.record_progress(id, current, p);
        }
    }

    fn record_progress(&self, id: &str, current: &mut Progress, p: Progress) {
        if let Ok(s) = self.state() {
            s.emit(Event::new("engine.progress", json!({ "id": id, "phase": p.phase, "received": p.received, "total": p.total, "error": p.error })));
        }
        *current = p;
    }

    /// `POST /api/v1/engines/{id}/download`: start or resume; returns at once.
    pub fn start_download(self: &Arc<Self>, state: &HostState, id: &str) -> MiniResult<Value> {
        if id == CEF_ENGINE_ID {
            if !self.cef.enabled() {
                return Err(MiniError::new(ErrorCode::UnsupportedRole, "Smooth Chromium is only available on the Mac desktop app."));
            }
            if cef::installed_cef(&self.profile).is_some() {
                return Ok(json!({ "id": CEF_ENGINE_ID, "phase": "ready", "received": 0, "total": 0 }));
            }
            let cancel = Arc::new(AtomicBool::new(false));
            let p = Progress { phase: "downloading", received: 0, total: 0, error: None };
            {
                let mut d = self.downloads.lock().unwrap();
                if let Some((cur, _)) = d.get(CEF_ENGINE_ID) {
                    if cur.phase == "downloading" || cur.phase == "unpacking" {
                        return Ok(json!({ "id": CEF_ENGINE_ID, "phase": cur.phase, "received": cur.received, "total": cur.total }));
                    }
                }
                d.insert(CEF_ENGINE_ID.into(), (p.clone(), cancel.clone()));
            }
            state.emit(Event::new("engine.progress", json!({ "id": CEF_ENGINE_ID, "phase": "downloading", "received": 0, "total": 0 })));
            let me = self.clone();
            let profile = self.profile.clone();
            tokio::spawn(async move {
                let worker = me.clone();
                let flag = cancel.clone();
                let res = tokio::task::spawn_blocking(move || {
                    cef::install_with_progress(&profile, |phase, received, total| {
                        worker.set_progress(CEF_ENGINE_ID, &flag, Progress { phase, received, total, error: None });
                    })
                }).await;
                let error = match res {
                    Ok(Ok(_)) => None,
                    Ok(Err(e)) => Some(e.message),
                    Err(e) => Some(e.to_string()),
                };
                let ready = error.is_none();
                let removed = {
                    let mut downloads = me.downloads.lock().unwrap();
                    if let Some((cur, _)) = downloads.get_mut(CEF_ENGINE_ID).filter(|(_, flag)| Arc::ptr_eq(flag, &cancel) && !cancel.load(Ordering::Relaxed)) {
                        let p = Progress { phase: if ready { "ready" } else { "error" }, error, ..cur.clone() };
                        me.record_progress(CEF_ENGINE_ID, cur, p);
                    }
                    !downloads.contains_key(CEF_ENGINE_ID)
                };
                // The installer cannot be stopped, so one whose download was removed meanwhile still installs the pack and
                // sends no `ready` progress: tell Settings so it does not keep showing the pack as missing.
                if ready && removed {
                    if let Ok(s) = me.state() {
                        s.emit(Event::new("engines.changed", json!({ "id": CEF_ENGINE_ID })));
                    }
                }
            });
            return Ok(json!({ "id": CEF_ENGINE_ID, "phase": "downloading", "received": 0, "total": 0 }));
        }
        let (app, spec) = find_pack(state, id)?;
        let art = spec
            .artifact()
            .cloned()
            .ok_or_else(|| MiniError::new(ErrorCode::UnsupportedRole, format!("{} has no build for this computer ({}).", app.manifest.name, platform())))?;
        let url = artifact_override(id).unwrap_or_else(|| art.url.clone());
        Ok(self.start_artifact_download(id, spec.version, art, url))
    }

    fn start_artifact_download(self: &Arc<Self>, id: &str, version: String, art: Artifact, url: String) -> Value {
        let dest = version_dir(&self.profile, id, &version);
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut d = self.downloads.lock().unwrap();
            if dest.join(MARKER).is_file() {
                return json!({ "id": id, "phase": "ready", "received": art.size, "total": art.size });
            }
            if let Some((p, _)) = d.get(id) {
                if !matches!(p.phase, "ready" | "error" | "cancelled") {
                    return json!({ "id": id, "phase": p.phase, "received": p.received, "total": p.total, "alreadyRunning": true });
                }
            }
            d.insert(id.to_owned(), (Progress { phase: "downloading", received: 0, total: art.size, error: None }, cancel.clone()));
        }
        let me = self.clone();
        let id2 = id.to_string();
        let total = art.size;
        tokio::task::spawn_blocking(move || {
            if cancel.load(Ordering::Relaxed) {
                return;
            }
            let report = |phase, received| me.set_progress(&id2, &cancel, Progress { phase, received, total, error: None });
            let _writer = match lock_download(&me.profile, &id2) {
                Ok(writer) => writer,
                Err(e) => {
                    let error = Some(format!("Could not lock the engine download: {e}"));
                    me.set_progress(&id2, &cancel, Progress { phase: "error", received: 0, total, error });
                    return;
                }
            };
            if cancel.load(Ordering::Relaxed) {
                return;
            }
            if dest.join(MARKER).is_file() {
                report("ready", total);
                return;
            }
            let staging = pack_root(&me.profile, &id2).join(".download");
            let work = staging.join(download_key(&version, &art, &url));
            let result = prepare_download(&staging, &work)
                .and_then(|()| download(&work, &art, &url, &cancel, &report));

            let mut downloads = me.downloads.lock().unwrap();
            let current = downloads.get_mut(&id2)
                .filter(|(_, flag)| Arc::ptr_eq(flag, &cancel) && !cancel.load(Ordering::Relaxed));
            let Some((progress, _)) = current else {
                drop(downloads);
                discard_staging(&staging, &id2);
                return;
            };
            // Publish and record the terminal phase under the same cancellation boundary. Async handlers take this
            // lock too, so only renames happen under it: the trees moved aside are deleted after it is released.
            let replaced = staging.join("replaced");
            let result = result.and_then(|tmp| {
                set_aside(&dest, &replaced).map_err(|e| e.to_string())?;
                std::fs::rename(tmp, &dest).map_err(|e| e.to_string())
            });
            let progress_update = match result {
                Ok(()) => {
                    retire_staging(&staging, &id2);
                    du_forget(&pack_root(&me.profile, &id2));
                    tracing::info!(pack = %id2, %version, "engine downloaded");
                    Progress { phase: "ready", received: total, total, error: None }
                }
                Err(e) => {
                    let received = partial_len(&work);
                    if received == 0 || received >= total {
                        retire_staging(&staging, &id2);
                    }
                    tracing::warn!(pack = %id2, error = %e, "engine download failed");
                    Progress { phase: "error", received: if received < total { received } else { 0 }, total, error: Some(e) }
                }
            };
            me.record_progress(&id2, progress, progress_update);
            drop(downloads);
            discard_staging(&staging_trash(&staging), &id2);
            discard_staging(&replaced, &id2);
        });
        json!({ "id": id, "phase": "downloading", "received": 0, "total": total })
    }

    /// Cancel only the current installer. A usable runtime and its browsers remain intact.
    pub fn cancel_download(&self, state: &HostState, id: &str) -> MiniResult<Value> {
        find_pack(state,id)?;
        let mut downloads = self.downloads.lock().unwrap();
        let mut cancelled = false;
        if let Some((p,flag)) = downloads.get_mut(id) {
            if matches!(p.phase,"downloading"|"verifying"|"unpacking") {
                flag.store(true,Ordering::Relaxed);
                p.phase = "cancelled";
                p.error = None;
                cancelled = true;
                state.emit(Event::new("engine.progress",json!({"id":id,"phase":"cancelled","received":p.received,"total":p.total,"error":null})));
            }
        }
        Ok(json!({"id":id,"cancelled":cancelled}))
    }

    pub async fn repair(self: &Arc<Self>, state: &HostState, id: &str) -> MiniResult<Value> {
        let (_,spec) = find_pack(state,id)?;
        self.cancel_download(state,id)?;
        // Do not remove a runtime backing live processes. Their mappings and helper executables must stay usable.
        if !self.chromium.running_pids(id).is_empty() {
            return Err(MiniError::new(ErrorCode::Conflict,"Close the running engine before repairing its files."));
        }
        {
            let _writer = self.download_writer(id).await?;
            self.remove_download_progress(id);
            let staging = pack_root(&self.profile, id).join(".download");
            remove_tree(staging).await.map_err(|e| MiniError::internal(e.to_string()))?;
            let marker = version_dir(&self.profile,id,&spec.version).join(MARKER);
            if marker.exists() { std::fs::remove_file(marker).map_err(|e|MiniError::internal(e.to_string()))?; }
        }
        self.start_download(state,id)
    }

    async fn download_writer(&self, id: &str) -> MiniResult<std::fs::File> {
        let (profile, id) = (self.profile.clone(), id.to_owned());
        tokio::task::spawn_blocking(move || lock_download(&profile, &id))
            .await
            .map_err(|e| MiniError::internal(e.to_string()))?
            .map_err(|e| MiniError::internal(format!("Could not lock the engine download: {e}")))
    }

    fn remove_download_progress(&self, id: &str) -> Option<Progress> {
        let mut downloads = self.downloads.lock().unwrap();
        downloads.remove(id).map(|(progress, cancel)| {
            cancel.store(true, Ordering::Relaxed);
            progress
        })
    }

    /// `DELETE /api/v1/engines/{id}/download`: stop its browsers and free the artifact's disk.
    /// The pack stays installed, and so do its profiles (cookies, history of the engine).
    pub async fn delete_download(&self, state: &HostState, id: &str) -> MiniResult<Value> {
        if id == CEF_ENGINE_ID {
            self.remove_download_progress(id);
            let freed = self.cef.remove_installed();
            if current(state) == CEF_ENGINE_ID {
                set_engine(state, SYSTEM, CEF_ENGINE_ID);
            }
            // Settings reloads on this, so a window that did not delete it stops showing the pack as installed even when
            // it was not the active engine (no `engine.changed` then).
            state.emit(Event::new("engines.changed", json!({ "id": CEF_ENGINE_ID })));
            return Ok(json!({ "id": CEF_ENGINE_ID, "freedBytes": freed, "stopped": true }));
        }
        let (_app, _spec) = find_pack(state, id)?;
        if let Some(p) = self.remove_download_progress(id) {
            // EUX3: tell every window at once, so a second Settings window does not wait for a poll.
            if !matches!(p.phase, "ready" | "error" | "cancelled") {
                state.emit(Event::new("engine.progress", json!({ "id": id, "phase": "error", "received": p.received, "total": p.total, "error": "cancelled" })));
            }
        }
        let _writer = self.download_writer(id).await?;
        let stopped = self.chromium.stop_pack(id).await;
        self.remove_download_progress(id);
        let root = pack_root(&self.profile, id);
        // A browser build is thousands of files: walk and delete them off the async workers (`_writer` stays held).
        let freed = tokio::task::spawn_blocking(move || {
            let freed = free_download(&root);
            du_forget(&root);
            freed
        }).await.unwrap_or(0);
        if current(state) == id {
            set_engine(state, SYSTEM, id);
        }
        Ok(json!({ "id": id, "freedBytes": freed, "stopped": stopped }))
    }

    // ------------------------------------------------------------ cookies across engines

    /// Export a store's cookies from an engine (`"system"` or a pack).
    pub async fn export(&self, engine: &str, store: Store) -> MiniResult<Vec<Value>> {
        if engine == SYSTEM {
            return self.system_cookies("cookies.export", json!({ "store": store.as_str() })).await.map(|v| {
                v.get("cookies").and_then(Value::as_array).map(|a| a.iter().filter_map(cookies::normalize).collect()).unwrap_or_default()
            });
        }
        let state = self.state()?;
        let (_, _, launch) = usable(&state, engine)?;
        // Never start an engine just to find out a store it never used is empty.
        if store != Store::Private && !launch.root.join("profiles").join(store.as_str()).exists() {
            return Ok(Vec::new());
        }
        self.chromium.export_cookies(&launch, store).await
    }

    /// Import cookies into an engine's store. `(imported, skipped)`.
    pub async fn import(&self, engine: &str, store: Store, list: &[Value]) -> MiniResult<(usize, usize)> {
        if list.is_empty() {
            return Ok((0, 0));
        }
        if engine == SYSTEM {
            let v = self.system_cookies("cookies.import", json!({ "store": store.as_str(), "cookies": list })).await?;
            let imported = v.get("imported").and_then(Value::as_u64).unwrap_or(list.len() as u64) as usize;
            let skipped = v.get("skipped").and_then(Value::as_u64).unwrap_or(0) as usize;
            return Ok((imported, skipped));
        }
        let state = self.state()?;
        let (_, _, launch) = usable(&state, engine)?;
        self.chromium.import_cookies(&launch, store, list).await
    }

    /// The system engine's cookie ops live in `mini-desktop` (`host.webview` as `Actor::System`).
    async fn system_cookies(&self, op: &str, args: Value) -> MiniResult<Value> {
        let Some(sys) = self.system.clone().filter(|_| self.system_has(op)) else {
            return Err(MiniError::new(ErrorCode::UnsupportedRole, "The built-in engine cannot hand over its cookies yet.").with_detail(json!({ "reason": "unsupported", "op": op })));
        };
        let state = self.state()?;
        let call = CapCall {
            actor: Actor::System,
            app_id: None,
            context: state.current_context()?,
            op: op.into(),
            args,
            constraints: json!({}),
            env: crate::env::host_env(&state),
        };
        match sys.call(call).await? {
            CapOutput::Json(v) => Ok(v),
            CapOutput::Stream(_) => Err(MiniError::internal("unexpected stream")),
        }
    }

    // ------------------------------------------------------------ data.clear (CONTRACT § 3.1.1, PAR10)

    /// Clear what `plan` names in one engine's copy of `store`. The built-in engine does it when the desktop provider
    /// lists `data.clear`; the CEF engine cannot yet; a pack does it over CDP ([`Chromium::clear_data`]). An engine that
    /// cannot is refused as `unsupported`, never answered with a made-up success.
    pub async fn clear_data(&self, state: &HostState, engine: &str, store: Store, plan: &DataClear, call: &CapCall) -> MiniResult<bool> {
        let cannot = |name: &str| {
            MiniError::new(ErrorCode::UnsupportedRole, format!("{name} cannot clear browsing data yet."))
                .with_detail(json!({ "code": "unsupported", "reason": webview_data::reason::UNSUPPORTED, "engine": engine }))
        };
        if engine == SYSTEM {
            let Some(sys) = self.system.clone().filter(|_| self.system_has(webview_data::OP)) else {
                return Err(cannot("The built-in engine"));
            };
            let forward = CapCall { op: webview_data::OP.into(), args: plan.to_args(), ..call.clone() };
            return match sys.call(forward).await? {
                CapOutput::Json(v) => Ok(v.get("cleared").and_then(Value::as_bool).unwrap_or(true)),
                CapOutput::Stream(_) => Err(MiniError::internal("unexpected stream")),
            };
        }
        if engine == CEF_ENGINE_ID {
            return Err(cannot("The Chromium engine built into Mini"));
        }
        let (_, _, launch) = usable(state, engine)?;
        self.chromium.clear_data(&launch, store, plan).await
    }

    /// `cookies.sync {from, to, store}`: carry one store's cookies across (e.g. "Reopen in Chromium").
    pub async fn sync(&self, from: &str, to: &str, store: Store) -> MiniResult<Value> {
        if store == Store::Private {
            return Err(MiniError::invalid("Private pages never share cookies with another engine."));
        }
        if from == to {
            return Ok(json!({ "moved": 0, "skipped": 0 }));
        }
        let list = self.export(from, store).await?;
        let (moved, skipped) = self.import(to, store, &list).await?;
        Ok(json!({ "moved": moved, "skipped": skipped }))
    }

    /// `POST /api/v1/engines/{id}/check`: start the engine now (or find it running) and say whether it works. Settings' "Try
    /// again". Fails with the same error a page would get, so the reason shown is the real one.
    pub async fn check(&self, state: &HostState, id: &str) -> MiniResult<Value> {
        if id == CEF_ENGINE_ID {
            self.cef.ensure_ready().await?;
            return Ok(json!({ "id": CEF_ENGINE_ID, "ok": true, "product": "CEF 120Hz" }));
        }
        let (_, _, launch) = usable(state, id)?;
        let product = self.chromium.ensure_started(&launch, Store::Personal).await?;
        Ok(json!({ "id": id, "ok": true, "product": product }))
    }

    /// `POST /api/v1/engines/switch {to, migrate?}`.
    pub async fn switch(&self, state: &HostState, to: &str, migrate: bool) -> MiniResult<Value> {
        validate_setting(state, &json!(to))?;
        // The engine must be able to start before Mini points the Browser at it. A download that is on disk but whose program
        // does not run here (a damaged unpack, a program macOS refuses) is found now, in Settings, with a reason and a way back,
        // not later as a page that never opens.
        if to == CEF_ENGINE_ID {
            if let Err(e) = self.cef.ensure_ready().await {
                let mut d = e.detail.clone().unwrap_or_else(|| json!({}));
                if let Value::Object(m) = &mut d {
                    m.insert("engine".into(), json!(to));
                    m.insert("stayed".into(), json!(true));
                }
                return Err(MiniError::new(e.code, format!("Mini did not switch: {}", e.message)).with_detail(d));
            }
        } else if to != SYSTEM {
            let (_, _, launch) = usable(state, to)?;
            if let Err(e) = self.chromium.ensure_started(&launch, Store::Personal).await {
                let mut d = e.detail.clone().unwrap_or_else(|| json!({}));
                if let Value::Object(m) = &mut d {
                    m.insert("engine".into(), json!(to));
                    m.insert("stayed".into(), json!(true));
                }
                return Err(MiniError::new(e.code, format!("Mini did not switch: {}", e.message)).with_detail(d));
            }
        }
        let mut from = current(state);
        if from != SYSTEM && from != CEF_ENGINE_ID && find_pack(state, &from).is_err() {
            from = SYSTEM.into();
        }
        let (mut moved, mut skipped) = (0usize, 0usize);
        let mut warnings: Vec<String> = switch_warnings(&from, to);
        if migrate && from != to && from != CEF_ENGINE_ID && to != CEF_ENGINE_ID {
            for store in [Store::Personal, Store::Agent] {
                match self.export(&from, store).await {
                    Ok(list) => match self.import(to, store, &list).await {
                        Ok((m, s)) => {
                            moved += m;
                            skipped += s;
                        }
                        Err(e) => {
                            skipped += list.len();
                            warnings.push(format!("Cookies of the {} profile could not be added to the new engine: {}", store.as_str(), e.message));
                        }
                    },
                    Err(e) => warnings.push(format!("Cookies of the {} profile could not be read from the current engine: {}", store.as_str(), e.message)),
                }
            }
        }
        set_engine(state, to, &from);
        Ok(json!({
            "from": from, "to": to, "cookies": { "moved": moved, "skipped": skipped },
            "notMoved": NOT_MOVED, "warnings": warnings,
        }))
    }

    // ------------------------------------------------------------ lifecycle

    /// Follow app lifecycle events, stop idle engines, and stop everything when the host stops.
    pub fn watch(self: &Arc<Self>, state: S, mut stop: watch::Receiver<bool>) {
        let me = self.clone();
        let mut rx = state.events.subscribe();
        {
            // Apply the saved choice once at start (the window may have been closed with developer mode on).
            let (m, st) = (me.clone(), state.clone());
            tokio::spawn(async move { m.sync_developer_mode(&st).await });
        }
        tokio::spawn(async move {
            let every = (me.chromium.idle() / 4).clamp(Duration::from_millis(250), Duration::from_secs(30));
            let mut tick = tokio::time::interval(every);
            loop {
                tokio::select! {
                    ev = rx.recv() => match ev {
                        Ok(ev) => me.on_event(&state, &ev).await,
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(_) => break,
                    },
                    _ = tick.tick() => {
                        me.chromium.reap_idle().await;
                        // The organisation may have locked developer mode since the last look.
                        let (m, st) = (me.clone(), state.clone());
                        tokio::spawn(async move { m.sync_developer_mode(&st).await });
                    }
                    _ = stop.changed() => break,
                }
                if *stop.borrow() {
                    break;
                }
            }
            let _ = tokio::time::timeout(Duration::from_secs(4), me.chromium.stop_all()).await;
            me.chromium.kill_all_now();
            me.cef.shutdown();
        });
    }

    pub fn kill_all_now(&self) {
        self.chromium.kill_all_now();
        self.cef.shutdown();
    }

    /// Bring the window (shell and app views) and the Chromium pack in line with developer mode (D21). Cheap when nothing
    /// changed; revokes or opens the loopback inspector gateways without restarting pages.
    pub async fn sync_developer_mode(self: &Arc<Self>, state: &S) {
        let mut applied = self.dev_sync.lock().await;
        let want = devmode::effective(state);
        self.chromium.reconcile_developer_mode(want).await;
        if !want {
            self.cef.close_all_devtools();
        }
        if *applied != Some(want) && self.system_has("devtools.mode") {
            if let (Some(system), Ok(ctx)) = (self.system.clone(), state.current_context()) {
                let call = CapCall {
                    actor: Actor::System,
                    app_id: None,
                    context: ctx,
                    op: "devtools.mode".into(),
                    args: json!({ "enabled": want }),
                    constraints: json!({}),
                    env: crate::env::host_env(state),
                };
                if system.call(call).await.is_ok() { *applied = Some(want); }
            }
        }
        if !self.system_has("devtools.mode") { *applied = Some(want); }
    }

    /// A shell view closed: close every CEF and Chromium page it owned, whichever app opened them, so a hidden page does
    /// not keep running (audio, a renderer, memory) after the person closed its window or tab. WebKit pages close with
    /// their view already. A Chromium page another view adopted in the meantime is kept: the close carries this
    /// instance and is refused for a page that is no longer its own. Returns how many pages closed.
    pub(crate) async fn close_view_pages(&self, view_instance: &str) -> usize {
        let mut closed = 0;
        for id in self.cef.ids_for_instance(view_instance) {
            if self.cef.close(&id).is_ok() {
                closed += 1;
            }
        }
        for (id, app) in self.chromium.ids_for_instance(view_instance) {
            if self.chromium.close_with_view(&id, &app, view_instance).await.is_ok() {
                closed += 1;
            }
        }
        closed
    }

    async fn on_event(self: &Arc<Self>, state: &S, ev: &Event) {
        match ev.kind.as_str() {
            // Only the operating system's signal (the desktop emits it untagged, with just a level) sweeps hidden pages.
            // The CEF governor's own broadcast is information for apps: it has already applied its gentler rules, and
            // answering it here would sleep the page of a minimised window, which then reloads when it comes back.
            "memoryPressure" if ev.app_id.is_none() && ev.payload.get("source").and_then(Value::as_str) != Some(cef::GOVERNOR_SOURCE) => {
                if let Some(level) = ev.payload.get("level").and_then(Value::as_str) {
                    let evicted = self.cef.on_memory_pressure(level);
                    if evicted > 0 {
                        tracing::info!(level, evicted, "hibernated CEF tabs on memoryPressure");
                    }
                }
            }
            "webview.event" if matches!(ev.payload.get("event").and_then(Value::as_str), Some("title" | "navigated")) && devmode::effective(state) => {
                if let (Some(system), Some(id), Some(app)) = (self.system.clone(), ev.payload["id"].as_str(), ev.app_id.as_deref()) {
                    if let (Ok(title), Ok(context)) = (self.chromium.inspector_title(id, app), state.current_context()) {
                        let call = CapCall { actor: Actor::System, app_id: Some(app.to_owned()), context, op: "devtools.window".into(),
                            args: json!({ "pageId": id, "title": title, "updateOnly": true }), constraints: json!({}), env: crate::env::host_env(state) };
                        tokio::spawn(async move { let _ = system.call(call).await; });
                    }
                }
            }
            "webview.event" if ev.payload.get("event").and_then(Value::as_str) == Some("closed") => {
                if let (Some(system),Some(id),Ok(context)) = (self.system.clone(),ev.payload.get("id").and_then(Value::as_str),state.current_context()) {
                    let op = if self.system_has("devtools.close") { "devtools.close" } else { "devtools.window" };
                    let _ = system.call(CapCall {actor:Actor::System,app_id:ev.app_id.clone(),context,op:op.into(),args:json!({"pageId":id,"closePageId":id}),constraints:json!({}),env:crate::env::host_env(state)}).await;
                }
            }
            // Only the desktop emits this, untagged: an app-tagged copy is not the shell speaking, so it closes nothing.
            "view.closed" if ev.app_id.is_none() => {
                if let Some(instance) = ev.payload.get("viewInstance").and_then(Value::as_str).filter(|v| !v.is_empty()) {
                    let (m, instance) = (self.clone(), instance.to_owned());
                    tokio::spawn(async move { m.close_view_pages(&instance).await });
                }
            }
            "settings.changed" => {
                let hit = ev.payload.get("keys").and_then(Value::as_array).is_some_and(|k| k.iter().any(|k| k.as_str() == Some(devmode::SETTING)));
                if hit {
                    let (m, st) = (self.clone(), state.clone());
                    tokio::spawn(async move { m.sync_developer_mode(&st).await });
                }
            }
            "apps.changed" => {
                let change = ev.payload.get("change").and_then(Value::as_str).unwrap_or_default();
                let Some(app) = ev.payload.get("appId").and_then(Value::as_str) else { return };
                if matches!(change, "uninstalled" | "disabled" | "stopped") {
                    let n = self.chromium.close_owner(app).await + self.cef.close_owner(app);
                    if n > 0 {
                        tracing::info!(app, change, n, "closed engine pages of an app");
                    }
                }
                if matches!(change, "uninstalled" | "disabled") {
                    let gone = state.store.apps_by_id(app).map(|v| v.iter().all(|a| !a.enabled)).unwrap_or(false);
                    if gone {
                        self.chromium.stop_pack(app).await;
                        if current(state) == app {
                            set_engine(state, SYSTEM, app);
                        }
                    }
                }
            }
            // Uninstall with purge (and no install left): delete the pack's engines folder.
            "activity.appended" => {
                let a = ev.payload.get("activity");
                let kind = a.and_then(|a| a.get("kind")).and_then(Value::as_str);
                let purge = a.and_then(|a| a.get("detail")).and_then(|d| d.get("purge")).and_then(Value::as_bool);
                let app = a.and_then(|a| a.get("appId")).and_then(Value::as_str);
                if let (Some("app.uninstalled"), Some(true), Some(app)) = (kind, purge, app) {
                    if state.store.apps_by_id(app).map(|v| v.is_empty()).unwrap_or(false) {
                        let dir = pack_root(&self.profile, app);
                        if dir.file_name().and_then(|name| name.to_str()) != Some(app) {
                            return;
                        }
                        let had_download = self.remove_download_progress(app).is_some();
                        self.chromium.stop_pack(app).await;
                        if !had_download && !dir.exists() {
                            return;
                        }
                        match self.download_writer(app).await {
                            Ok(_writer) => {
                                if state.store.apps_by_id(app).is_ok_and(|apps| apps.is_empty()) {
                                    self.remove_download_progress(app);
                                    if let Err(e) = remove_tree(dir).await {
                                        tracing::warn!(app, error = %e, "could not delete engine data");
                                    }
                                }
                            }
                            Err(e) => tracing::warn!(app, error = %e.message, "could not lock engine data for deletion"),
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

fn set_engine(state: &HostState, to: &str, from: &str) {
    let _ = if to == SYSTEM { state.store.setting_delete(SETTING) } else { state.store.setting_set(SETTING, &json!(to)) };
    state.emit(Event::new("settings.changed", json!({ "keys": [SETTING] })));
    if from != to {
        state.emit(Event::new("engine.changed", json!({ "from": from, "to": to })));
    }
}

// ---------------------------------------------------------------- download + unpack

fn lock_download(profile: &Path, pack: &str) -> std::io::Result<std::fs::File> {
    // The lock survives staging cleanup and host handoff. Never unlink it while a writer may hold it.
    let dir = engines_root(profile).join(".download-locks");
    std::fs::create_dir_all(&dir)?;
    restrict(&dir);
    let lock = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(dir.join(pack))?;
    lock.lock()?;
    Ok(lock)
}

fn download_key(version: &str, art: &Artifact, url: &str) -> String {
    use sha2::Digest;
    let identity = json!([version, platform(), art.sha256, art.size, art.url, art.entry, url]);
    hex::encode(sha2::Sha256::digest(identity.to_string()))
}

fn partial_len(work: &Path) -> u64 {
    std::fs::metadata(work.join("artifact.zip.part")).map(|m| m.len()).unwrap_or(0)
}

fn remove_download_dir(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_dir_all(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

/// `remove_download_dir` on the blocking pool, awaited. A browser profile or an unpacked engine is thousands of files:
/// deleting it on an async worker stalls every task queued behind it.
async fn remove_tree(path: PathBuf) -> std::io::Result<()> {
    tokio::task::spawn_blocking(move || remove_download_dir(&path)).await.map_err(std::io::Error::other)?
}

/// Move `path` to `to` with one rename so it can be deleted after the caller lets go of its locks. A missing `path` is
/// not an error, as with `remove_download_dir`.
fn set_aside(path: &Path, to: &Path) -> std::io::Result<()> {
    match std::fs::rename(path, to) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && !path.exists() => Ok(()),
        result => result,
    }
}

/// Where a finished download's staging goes until it is deleted outside the `downloads` lock.
fn staging_trash(staging: &Path) -> PathBuf {
    staging.with_file_name(".download.old")
}

fn discard_staging(staging: &Path, pack: &str) {
    if let Err(e) = remove_download_dir(staging) {
        tracing::warn!(pack, error = %e, "could not clear engine download staging");
    }
}

/// Take staging out of view now (one rename) and leave the deletion to `discard_staging(&staging_trash(..))` once the
/// lock is released. Falls back to deleting in place if it cannot be moved.
fn retire_staging(staging: &Path, pack: &str) {
    if let Err(e) = set_aside(staging, &staging_trash(staging)) {
        tracing::debug!(pack, error = %e, "could not move engine download staging aside");
        discard_staging(staging, pack);
    }
}

fn prepare_download(staging: &Path, work: &Path) -> Result<(), String> {
    let prepare = || -> std::io::Result<()> {
        // A host that ended between moving a finished staging aside and deleting it left it here; best effort.
        let _ = remove_download_dir(&staging_trash(staging));
        std::fs::create_dir_all(work)?;
        restrict(staging);
        restrict(work);
        for entry in std::fs::read_dir(staging)? {
            let entry = entry?;
            if entry.path() != work {
                if entry.file_type()?.is_dir() {
                    std::fs::remove_dir_all(entry.path())?;
                } else {
                    std::fs::remove_file(entry.path())?;
                }
            }
        }
        // A terminated process may have left an unpacked tree here.
        remove_download_dir(&work.join("unpack"))
    };
    prepare().map_err(|e| format!("could not prepare the engine download: {e}"))
}

/// Fetch, verify, and unpack under the caller's exclusive staging writer.
fn download(work: &Path, art: &Artifact, url: &str, cancel: &AtomicBool, report: &dyn Fn(&'static str, u64)) -> Result<PathBuf, String> {
    use sha2::Digest;
    check_cancel(cancel)?;
    let part = work.join("artifact.zip.part");
    let mut have = partial_len(work);
    if have > art.size {
        std::fs::remove_file(&part).map_err(|e| e.to_string())?;
        have = 0;
    }
    if have < art.size {
        let mut out = std::fs::OpenOptions::new().create(true).write(true).truncate(false).open(&part).map_err(|e| format!("could not write the download: {e}"))?;
        out.seek(std::io::SeekFrom::Start(have)).map_err(|e| e.to_string())?;
        let mut last = Instant::now();
        let mut pump = |r: &mut dyn Read, out: &mut std::fs::File, mut got: u64| -> Result<u64, String> {
            let mut buf = vec![0u8; 256 * 1024];
            loop {
                check_cancel(cancel)?;
                let n = r.read(&mut buf).map_err(|e| {
                    tracing::warn!(error = %e, "the engine download stopped");
                    "The download stopped part way. Try again: it goes on from where it was.".to_string()
                })?;
                check_cancel(cancel)?;
                if n == 0 {
                    return Ok(got);
                }
                got += n as u64;
                if got > art.size {
                    out.set_len(0).map_err(|e| e.to_string())?;
                    return Err("The download is larger than the engine pack says.".into());
                }
                out.write_all(&buf[..n]).map_err(|e| format!("could not write the download: {e}"))?;
                if last.elapsed() >= Duration::from_millis(250) {
                    last = Instant::now();
                    report("downloading", got);
                }
            }
        };
        report("downloading", have);
        if let Some(path) = url.strip_prefix("file://") {
            let mut f = std::fs::File::open(path).map_err(|e| format!("could not open {path}: {e}"))?;
            f.seek(std::io::SeekFrom::Start(have)).map_err(|e| e.to_string())?;
            have = pump(&mut f, &mut out, have)?;
            if have != art.size {
                out.set_len(0).map_err(|e| e.to_string())?;
            }
        } else if url.starts_with("https://") || (cfg!(test) && url.starts_with("http://127.0.0.1:")) {
            let agent: ureq::Agent = ureq::Agent::config_builder()
                .http_status_as_error(false)
                .timeout_connect(Some(Duration::from_secs(30)))
                .timeout_per_read(Some(Duration::from_secs(30)))
                .build()
                .into();
            let mut req = agent.get(url).header("Accept-Encoding", "identity");
            if have > 0 {
                req = req.header("Range", &format!("bytes={have}-"));
            }
            let mut resp = req.call().map_err(|e| {
                tracing::warn!(error = %e, "the engine download server could not be reached");
                "Mini could not reach the download server. Check your connection, then try again.".to_string()
            })?;
            match resp.status().as_u16() {
                206 => {
                    let range = format!("bytes {have}-{}/{}", art.size - 1, art.size);
                    if have == 0 || resp.headers().get("Content-Range").and_then(|v| v.to_str().ok()) != Some(range.as_str()) {
                        out.set_len(0).map_err(|e| e.to_string())?;
                        return Err("The download server returned the wrong byte range.".into());
                    }
                }
                200 => {
                    // The server ignored the range: start over.
                    out.set_len(0).map_err(|e| e.to_string())?;
                    out.rewind().map_err(|e| e.to_string())?;
                    have = 0;
                }
                s => return Err(format!("The download server answered {s}.")),
            }
            let mut r = resp.body_mut().as_reader();
            have = pump(&mut r, &mut out, have)?;
        } else {
            return Err("Engine artifacts are downloaded over https (or from a local file:// override).".into());
        }
        out.sync_all().map_err(|e| e.to_string())?;
    }
    if have != art.size {
        return Err(format!("The download has {have} bytes; the engine pack says {}.", art.size));
    }
    report("verifying", have);
    let mut h = sha2::Sha256::new();
    {
        let mut f = std::fs::File::open(&part).map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; 1 << 20];
        loop {
            check_cancel(cancel)?;
            let n = f.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
        }
    }
    let got = hex::encode(h.finalize());
    if got != art.sha256 {
        return Err(format!("The download does not match the engine pack (sha256 {got}, expected {}). It was deleted.", art.sha256));
    }
    report("unpacking", have);
    let tmp = work.join("unpack");
    std::fs::create_dir(&tmp).map_err(|e| e.to_string())?;
    unzip_cancelled(&part, &tmp, cancel)?;
    if !is_exec(&tmp.join(&art.entry)) {
        return Err(format!("The engine pack's entry {} is not in the download.", art.entry));
    }
    clear_quarantine(&tmp);
    check_cancel(cancel)?;
    let marker = json!({ "sha256": art.sha256, "size": art.size, "entry": art.entry, "at": now_ms() });
    std::fs::write(tmp.join(MARKER), serde_json::to_vec_pretty(&marker).unwrap_or_default()).map_err(|e|e.to_string())?;
    Ok(tmp)
}

/// Downloads made by Mini carry no quarantine attribute (only LSQuarantine-aware apps set it), but a copied-in artifact might:
/// remove it from the unpacked tree so Gatekeeper does not block the engine's helpers. Only that one attribute, only this tree;
/// Gatekeeper itself is never touched.
fn clear_quarantine(dir: &Path) {
    launchcheck::remove_quarantine(dir);
}

/// Lexically resolve `base/rel` and check it stays inside `root`.
fn stays_inside(root: &Path, base: &Path, rel: &Path) -> bool {
    let mut out = PathBuf::new();
    for c in base.join(rel).components() {
        match c {
            Component::ParentDir => {
                if !out.pop() {
                    return false;
                }
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out.starts_with(root)
}

/// Unpack an engine artifact. Paths are confined to `dest`; links are kept as links (a macOS app's frameworks are made of
/// them: `Versions/Current`, `Foo -> Versions/Current/Foo`) and may only point inside `dest`; unix modes are kept, so the
/// program stays executable (`mode & 0o755`). A file the archive gives no mode (an archive made on Windows) is made
/// executable when its first bytes say it is a program (Mach-O, ELF or `#!`), because a Mac app whose helpers lost their
/// execute bit does not start.
pub fn unzip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    unzip_cancelled(zip_path,dest,&AtomicBool::new(false))
}

fn check_cancel(cancel: &AtomicBool) -> Result<(),String> {
    if cancel.load(Ordering::Relaxed) { Err("The download was cancelled.".into()) } else { Ok(()) }
}

fn unzip_cancelled(zip_path: &Path, dest: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let f = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut z = zip::ZipArchive::new(std::io::BufReader::new(f)).map_err(|e| format!("The download is not a zip archive: {e}"))?;
    let mut total: u64 = 0;
    let real_dest = dest.canonicalize().map_err(|e| e.to_string())?;
    let mut links: Vec<PathBuf> = Vec::new();
    for i in 0..z.len() {
        check_cancel(cancel)?;
        let mut e = z.by_index(i).map_err(|e| format!("bad zip entry: {e}"))?;
        let rel = e.enclosed_name().ok_or_else(|| "The archive has an unsafe path.".to_string())?;
        let out = dest.join(&rel);
        if e.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(p) = out.parent() {
            std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        if e.is_symlink() {
            let mut target = String::new();
            e.read_to_string(&mut target).map_err(|e| e.to_string())?;
            let t = Path::new(&target);
            // Where the link lives is resolved through the links made so far, so a path that climbs "up" from a linked folder
            // is measured from where that folder really is.
            let here = out.parent().and_then(|p| p.canonicalize().ok()).unwrap_or_else(|| real_dest.clone());
            if target.is_empty() || t.is_absolute() || !stays_inside(&real_dest, &here, t) {
                return Err(format!("The archive has a link that points outside it: {}", rel.display()));
            }
            // An entry listed twice (or over a file) replaces it rather than failing the whole unpack.
            if std::fs::symlink_metadata(&out).is_ok() {
                let _ = std::fs::remove_file(&out);
            }
            make_link(t, &out).map_err(|e| format!("could not unpack the link {}: {e}", rel.display()))?;
            links.push(out);
            continue;
        }
        total += e.size();
        if total > MAX_UNPACKED {
            return Err("The archive unpacks to more than 4 GB.".into());
        }
        // Never write through a link an earlier entry made (it could point at another file inside the tree, never outside, but
        // a file entry must not change what a link points at).
        if std::fs::symlink_metadata(&out).is_ok_and(|m| m.file_type().is_symlink()) {
            let _ = std::fs::remove_file(&out);
        }
        let mut w = std::fs::File::create(&out).map_err(|e| format!("could not unpack {}: {e}", rel.display()))?;
        let mut head = [0u8; 4];
        let mut got = 0usize;
        // Copy in one pass, keeping the first bytes for the mode decision.
        {
            let mut buf = vec![0u8; 256 * 1024];
            loop {
                check_cancel(cancel)?;
                let n = e.read(&mut buf).map_err(|e| format!("could not unpack {}: {e}", rel.display()))?;
                if n == 0 {
                    break;
                }
                if got < 4 {
                    let take = (4 - got).min(n);
                    head[got..got + take].copy_from_slice(&buf[..take]);
                    got += take;
                }
                w.write_all(&buf[..n]).map_err(|e| format!("could not unpack {}: {e}", rel.display()))?;
            }
        }
        drop(w);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = match e.unix_mode() {
                Some(mode) => mode & 0o755,
                None if is_program(&head[..got]) => 0o755,
                None => 0o644,
            };
            let _ = std::fs::set_permissions(&out, std::fs::Permissions::from_mode(mode));
        }
        #[cfg(not(unix))]
        let _ = (head, got);
    }
    // Once everything is in place, no link may lead out of the tree (a link that points nowhere yet is fine).
    for l in &links {
        if let Ok(real) = l.canonicalize() {
            if !real.starts_with(&real_dest) {
                return Err(format!("The archive has a link that points outside it: {}", l.strip_prefix(dest).unwrap_or(l).display()));
            }
        }
    }
    Ok(())
}

#[cfg(unix)]
fn make_link(target: &Path, at: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, at)
}

#[cfg(not(unix))]
fn make_link(_target: &Path, _at: &Path) -> std::io::Result<()> {
    Err(std::io::Error::other("this system cannot unpack links"))
}

/// The first bytes of a program: a Mac program (thin or universal), a Linux one, or a script.
#[cfg_attr(not(unix), allow(dead_code))]
fn is_program(head: &[u8]) -> bool {
    head.starts_with(&[0xCF, 0xFA, 0xED, 0xFE]) || head.starts_with(&[0xCA, 0xFE, 0xBA, 0xBE]) || head.starts_with(b"\x7fELF") || head.starts_with(b"#!")
}

// ---------------------------------------------------------------- host.webview router

/// The `host.webview` capability: pages of the system engine go to the desktop's provider,
/// pages of engine packs to the Chromium provider.
pub struct WebviewRouter(pub Arc<Engines>);

fn arg_str<'a>(a: &'a Value, k: &str) -> MiniResult<&'a str> {
    a.get(k).and_then(Value::as_str).ok_or_else(|| MiniError::invalid(format!("{k} is required.")))
}

/// The `script` of an `eval`: what every engine accepts, so a script that one engine refuses is refused by all.
fn eval_script(a: &Value) -> MiniResult<&str> {
    let script = arg_str(a, "script")?;
    if script.trim().is_empty() || script.len() > 256 * 1024 {
        return Err(MiniError::invalid("script must be 1 byte to 256 KB."));
    }
    Ok(script)
}

/// The caller's view (`viewInstance`, which the API takes from the request's instance header) for a view-scoped op.
fn view_of(a: &Value) -> Option<&str> {
    a.get("viewInstance").and_then(Value::as_str)
}

/// Who a page-acting op (`input`, `edit`) acts for. An app acts for its view, which the API takes from the app token
/// (`viewInstance`); an app call without one is refused rather than run unchecked. Everyone else (the person, Mini
/// itself, agents) is the explicit trusted path and acts on whichever view shows the page.
fn acting_of<'a>(actor: &Actor, a: &'a Value) -> MiniResult<chromium::Acting<'a>> {
    match actor {
        Actor::App { .. } => view_of(a)
            .map(chromium::Acting::View)
            .ok_or_else(|| MiniError::forbidden("This call acts for a view: use the token issued for that view.")),
        _ => Ok(chromium::Acting::Trusted),
    }
}

/// An adoption's fencing token (`fence`): a non-negative safe integer, or absent (unfenced, older callers).
fn opt_fence(a: &Value) -> MiniResult<Option<u64>> {
    match a.get("fence") {
        None | Some(Value::Null) => Ok(None),
        Some(v) => match v.as_u64() {
            Some(n) if n < (1u64 << 53) => Ok(Some(n)),
            _ => Err(MiniError::invalid("fence must be a non-negative integer.")),
        },
    }
}

/// A caller's correlation id (`requestId`): a string the engine echoes, or absent. Its length and characters are
/// checked by the op.
fn opt_request(a: &Value) -> MiniResult<Option<&str>> {
    match a.get("requestId") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(MiniError::invalid("requestId must be a string.")),
    }
}

fn opt_bool(a: &Value, k: &str) -> MiniResult<Option<bool>> {
    match a.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(*b)),
        Some(_) => Err(MiniError::invalid(format!("{k} must be true or false."))),
    }
}

/// Same policy as the desktop: http(s) pages with a host, or `about:blank`.
pub fn validate_nav_url(url: &str) -> MiniResult<String> {
    let url = url.trim();
    if url.is_empty() || url.len() > 8192 {
        return Err(MiniError::invalid("url must be 1 to 8192 characters."));
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(MiniError::invalid("url must not contain spaces or control characters."));
    }
    if url.eq_ignore_ascii_case("about:blank") {
        return Ok("about:blank".into());
    }
    let lower = url.to_ascii_lowercase();
    if (lower.starts_with("http://") || lower.starts_with("https://")) && host_of(url).is_some() {
        return Ok(url.to_string());
    }
    Err(MiniError::invalid("Only http, https and about:blank pages can be opened."))
}

fn host_of(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
    let host = if let Some(s) = authority.strip_prefix('[') { s.split(']').next()? } else { authority.split(':').next()? };
    (!host.is_empty()).then(|| host.to_ascii_lowercase())
}

fn site_matches(site: &str, page_url: &str) -> bool {
    let site = site.trim();
    let item = if site.contains("://") { host_of(site) } else { host_of(&format!("https://{site}")) };
    let Some(item) = item else { return false };
    let item = item.trim_end_matches('.');
    let item = item.strip_prefix("www.").unwrap_or(item);
    if item.is_empty() || !(item.contains('.') || item == "localhost") {
        return false;
    }
    let lower = page_url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return false;
    }
    let Some(page) = host_of(page_url) else { return false };
    let page = page.trim_end_matches('.');
    page == item || page.ends_with(&format!(".{item}"))
}

/// The Browser app. Debug builds also accept the app named by `MINI_TEST_BROWSER_APP`, because tests cannot install an
/// app in Mini's reserved namespace from a file.
fn is_browser(app: &str) -> bool {
    app == "dev.mini.browser" || (cfg!(debug_assertions) && std::env::var("MINI_TEST_BROWSER_APP").is_ok_and(|v| v == app))
}

fn store_of(args: &Value) -> MiniResult<Store> {
    let private = opt_bool(args, "private")?.unwrap_or(false);
    let agent = opt_bool(args, "agent")?.unwrap_or(false);
    let project = match args.get("project") {
        None | Some(Value::Null) => None,
        Some(Value::String(k)) => Some(ProjectKey::parse(k)?),
        Some(_) => return Err(MiniError::invalid("project must be a project profile key.")),
    };
    match (private, agent, project) {
        (true, true, _) => Err(MiniError::invalid("A page cannot be both private and an agent page.")),
        (true, _, Some(_)) | (_, true, Some(_)) => Err(MiniError::invalid("A project page is neither private nor an agent page.")),
        (true, false, None) => Ok(Store::Private),
        (false, true, None) => Ok(Store::Agent),
        (false, false, Some(k)) => Ok(Store::Project(k)),
        _ => Ok(Store::Personal),
    }
}

/// The person chooses files, never an agent (CONTRACT § 3.1.1). The Browser also refuses; this holds on every engine.
pub(crate) fn refuse_agent_pick(actor: &Actor, op: &str, args: &Value) -> MiniResult<()> {
    if op == "answerFileChooser" && actor.is_agentic() && args.get("pick").and_then(Value::as_bool) == Some(true) {
        return Err(MiniError::forbidden("Only the person can choose files for a page; an agent cannot.").with_detail(json!({ "reason": "agent", "code": "forbidden" })));
    }
    Ok(())
}

impl WebviewRouter {
    async fn forward(&self, call: CapCall) -> MiniResult<CapOutput> {
        match &self.0.system {
            Some(s) => s.call(call).await,
            None => Err(MiniError::new(ErrorCode::UnsupportedRole, "The host.webview capability is not available in this host.")),
        }
    }

    /// Start the default engine's personal browser ahead of the first page (see [`chromium::Chromium::prewarm`]). `false`
    /// when the default is the system webview, which has nothing to start.
    pub async fn prewarm_default(&self) -> MiniResult<bool> {
        let state = self.0.state()?;
        if current(&state) == CEF_ENGINE_ID && self.0.cef.enabled() {
            self.0.cef.ensure_ready().await?;
            return Ok(true);
        }
        let Some(launch) = self.pick(&state, &Value::Null)? else { return Ok(false) };
        self.0.chromium.prewarm(&launch).await?;
        Ok(true)
    }

    /// The desktop app came to the foreground or went to the background (see [`chromium::Chromium::set_foreground`]).
    pub fn set_foreground(&self, foreground: bool) {
        self.0.chromium.set_foreground(foreground);
    }

    /// The desktop says a whole window went off screen (Stage Manager, minimised, fully covered) or came back. Its CEF
    /// pages are throttled, never put to sleep for that alone, and come back as they were (see
    /// [`cef::CefRuntime::set_window_occluded`]).
    pub fn set_window_occluded(&self, window: &str, occluded: bool) {
        self.0.cef.set_window_occluded(window, occluded);
    }

    /// The engine a `create` uses: `engine` if given, else the setting. A setting that names a pack
    /// that cannot open pages right now falls back to the built-in engine.
    fn pick(&self, state: &HostState, args: &Value) -> MiniResult<Option<Launch>> {
        match args.get("engine").filter(|v| !v.is_null()) {
            Some(Value::String(e)) if e == SYSTEM => Ok(None),
            Some(Value::String(e)) => usable(state, e).map(|(_, _, l)| Some(l)),
            Some(_) => Err(MiniError::invalid("engine must be \"system\" or an engine pack id.")),
            None => {
                let e = current(state);
                if e == SYSTEM || e == CEF_ENGINE_ID {
                    return Ok(None);
                }
                match usable(state, &e) {
                    Ok((_, _, l)) => Ok(Some(l)),
                    Err(err) => {
                        tracing::warn!(engine = %e, error = %err.message, "the chosen engine cannot open pages; using the built-in one");
                        Ok(None)
                    }
                }
            }
        }
    }

    async fn handle(&self, mut call: CapCall) -> MiniResult<CapOutput> {
        let eng = self.0.clone();
        let op = call.op.clone();
        let args = if call.args.is_null() { json!({}) } else { call.args.clone() };
        if !args.is_object() {
            return Err(MiniError::invalid("Arguments must be a JSON object."));
        }
        // Host-internal cookie ops.
        if op.starts_with("cookies.") {
            if !matches!(call.actor, Actor::System) {
                return Err(MiniError::forbidden("Cookies are moved by Mini itself; apps cannot call this."));
            }
            let state = eng.state()?;
            let store = Store::parse(args.get("store").and_then(Value::as_str).unwrap_or("personal"))?;
            let engine = args.get("engine").and_then(Value::as_str).map(String::from).unwrap_or_else(|| current(&state));
            let out = match op.as_str() {
                "cookies.export" => json!({ "cookies": eng.export(&engine, store).await? }),
                "cookies.import" => {
                    let list = args.get("cookies").and_then(Value::as_array).ok_or_else(|| MiniError::invalid("cookies must be a list."))?;
                    let (imported, skipped) = eng.import(&engine, store, list).await?;
                    json!({ "imported": imported, "skipped": skipped })
                }
                "cookies.sync" => eng.sync(arg_str(&args, "from")?, arg_str(&args, "to")?, store).await?,
                other => return Err(MiniError::not_found(format!("host.webview has no operation {other}."))),
            };
            return Ok(CapOutput::Json(out));
        }
        // Ops between the host and the desktop window; apps cannot call them.
        if op.starts_with("devtools.") {
            return Err(MiniError::forbidden("Mini opens its own inspector windows; apps cannot call this."));
        }
        if op.starts_with("files.") {
            return Err(MiniError::forbidden("Mini shows file dialogs itself; apps cannot call this."));
        }
        refuse_agent_pick(&call.actor, &op, &args)?;
        // Whether a page's download goes ahead is the app's call for the person (the Browser applies the organization's
        // rule), never an agent's (CONTRACT § 3.1.1). Checked before any engine sees the answer.
        if op == mini_contract::webview_download::OP {
            if call.actor.is_agentic() {
                return Err(MiniError::forbidden("Only the app that opened the page answers its downloads; an agent cannot.").with_detail(json!({ "reason": "agent", "code": "forbidden" })));
            }
            mini_contract::webview_download::DownloadAnswer::parse(&args)?;
        }
        // The host's own work on a file an engine finished: no engine, and no page, takes part.
        if op == mini_contract::webview_download::KEEP_OP {
            return Ok(CapOutput::Json(kept_downloads::keep(&eng.state()?, call).await?));
        }
        if op == "create" {
            mini_contract::webview_download::hold_requested(&args)?;
            stay_out::StayOut::parse(&args)?;
        }
        // Speculative DNS + TCP/TLS/QUIC preconnect on link/tab hover or URL typing (best-effort, zero error on fallback).
        if op == "preconnect" {
            let queued = args.get("url").and_then(Value::as_str).is_some_and(|u| eng.cef.preconnect(u));
            return Ok(CapOutput::Json(json!({ "ok": true, "queued": queued })));
        }
        // Inspect Element (D21): never for agents, and only while developer mode is on, on every engine.
        if op == "inspect" {
            let state = eng.state()?;
            devmode::gate(&state, &call.actor, &call.context)?;
            let id = arg_str(&args, "id")?.to_string();
            if eng.cef.has_page(&id) {
                let mode = args.get("mode").and_then(Value::as_str).unwrap_or("open");
                let point = match (args.get("x").and_then(Value::as_f64), args.get("y").and_then(Value::as_f64)) {
                    (Some(x), Some(y)) if x.is_finite() && y.is_finite() => Some((x.round() as i32, y.round() as i32)),
                    _ => None,
                };
                eng.cef.inspect(&id, mode, point).await?;
                return Ok(CapOutput::Json(json!({ "ok": true, "nativeCef": true })));
            }
            if !Chromium::is_ours(&id) {
                // The window engine opens its own inspector. `developerMode` is set here and nowhere else: whatever an app
                // sent in its place is replaced, and the desktop refuses an inspect that does not carry `true`.
                let mut c = call;
                if let Value::Object(m) = &mut c.args {
                    m.insert("developerMode".into(), json!(true));
                } else {
                    c.args = json!({ "developerMode": true });
                }
                return self.forward(c).await;
            }
            let app = call.app_id.clone().ok_or_else(|| MiniError::forbidden("Only apps can use webviews."))?;
            eng.sync_developer_mode(&state).await;
            devmode::gate(&state, &call.actor, &call.context)?;
            let url = eng.chromium.inspect(&id, &app)?;
            let title = eng.chromium.inspect_mode(&id, &app, &args).await?;
            let Some(system) = eng.system.clone() else {
                return Err(MiniError::new(ErrorCode::UnsupportedRole, "This Mini has no window to show the inspector in."));
            };
            if !eng.system_has("devtools.window") {
                return Err(MiniError::new(ErrorCode::UnsupportedRole, "This Mini has no window to show the inspector in."));
            }
            let origin_window = eng.chromium.origin_window(&id, &app);
            let open = CapCall { actor: Actor::System, app_id: Some(app), op: "devtools.window".into(), args: json!({ "url": url, "title": title, "pageId": id, "originWindow": origin_window }), ..call.clone() };
            system.call(open).await?;
            return Ok(CapOutput::Json(json!({})));
        }
        // Who acts: apps for themselves; `fillCredentials` (System via vault/fill) for the app named.
        let app = match (&call.actor, op.as_str()) {
            // Both are called by Mini itself (via `vault/fill`) on behalf of the app that owns the page.
            (Actor::System, "fillCredentials" | "answerAuth") => arg_str(&args, "appId")?.to_string(),
            (_, "fillCredentials") => return Err(MiniError::forbidden("Logins are filled in by Mini itself; apps cannot call this directly.")),
            (Actor::System, _) => return Err(MiniError::forbidden("Only apps can use webviews.")),
            _ => call.app_id.clone().ok_or_else(|| MiniError::forbidden("Only apps can use webviews."))?,
        };
        let cr = eng.chromium.clone();
        match op.as_str() {
            "syncCookies" => {
                if app != "dev.mini.browser" || call.actor.is_agentic() {
                    return Err(MiniError::forbidden("Only Browser can sync cookies between engines."));
                }
                let store = Store::parse(args.get("store").and_then(Value::as_str).unwrap_or("personal"))?;
                let result = eng.sync(arg_str(&args,"fromEngine")?, arg_str(&args,"toEngine")?, store).await?;
                Ok(CapOutput::Json(json!({"synced":result["moved"]})))
            }
            "create" => {
                let state = eng.state()?;
                let req_engine = args.get("engine").and_then(Value::as_str).filter(|s| !s.is_empty());
                let wants_cef = match req_engine {
                    Some(CEF_ENGINE_ID) => true,
                    Some(_) => false,
                    None => current(&state) == CEF_ENGINE_ID,
                };
                // Only a call that is going to CEF reads its store here; any other call keeps the checks it had.
                let route = create_route(wants_cef, eng.cef.enabled(), &args)?;
                let cef_available = route != CreateRoute::Other;
                if route == CreateRoute::Cef {
                    // Only the person's own store opens there. A page that has to stay out of somewhere is not opened in an engine that can't keep it out.
                    if stay_out::StayOut::parse(&args)?.is_some() {
                        return Err(MiniError::new(ErrorCode::UnsupportedRole, "This engine cannot keep a page away from an address.").with_detail(json!({ "code": "unsupported" })));
                    }
                    let url = match args.get("url").and_then(Value::as_str) {
                        Some(u) if !u.is_empty() => validate_nav_url(u)?,
                        _ => "about:blank".into(),
                    };
                    let b = args.get("bounds").ok_or_else(|| MiniError::invalid("bounds is required."))?;
                    let size = chromium::size_of(b)?;
                    let vi = arg_str(&args, "viewInstance")?;
                    if vi.is_empty() || vi.len() > 128 || vi.chars().any(|c| c.is_control()) {
                        return Err(MiniError::invalid("viewInstance must be 1 to 128 printable characters."));
                    }
                    let visible = opt_bool(&args, "visible")?.unwrap_or(true);
                    let scale = args.get("scale").and_then(Value::as_f64).filter(|s| s.is_finite()).unwrap_or(2.0).clamp(0.5, 3.0);
                    let x = b.get("x").and_then(Value::as_f64).unwrap_or(0.0);
                    let y = b.get("y").and_then(Value::as_f64).unwrap_or(0.0);
                    let w = b.get("w").and_then(Value::as_f64).unwrap_or(size.0 as f64);
                    let h = b.get("h").and_then(Value::as_f64).unwrap_or(size.1 as f64);
                    // The page lives in its view's window: a pop-out's page must mount there and follow that window's
                    // occlusion, not the main window's (which would throttle it whenever the main window is minimised).
                    let window = args.get("window").and_then(Value::as_str).unwrap_or_else(|| window_of_view(vi));
                    let id = eng.cef.create(CEF_ENGINE_ID, &app, vi, window, &url, (x, y, w, h), scale, visible).await?;
                    if opt_bool(&args, "agent")?.unwrap_or(false) {
                        eng.cef.set_agent(&id, true)?;
                    }
                    return Ok(CapOutput::Json(json!({ "id": id, "engine": CEF_ENGINE_ID, "kind": "native", "offscreen": false, "nativeCef": true })));
                }
                // CEF was wanted and is available but cannot serve this store: the built-in engine opens the page, whatever
                // engine the call named.
                let launch = if cef_available { None } else { self.pick(&state, &args)? };
                let Some(launch) = launch else {
                    // A window that Chromium kept is no page of the built-in engine: the tab gets a page of its own.
                    if let Some(kept) = args.get("popup").and_then(Value::as_str).filter(|p| Chromium::is_ours(p)) {
                        cr.popup_forgotten(kept);
                        if let Some(args) = call.args.as_object_mut() { args.remove("popup"); }
                    }
                    let opened = self.forward(call).await?;
                    return Ok(if cef_available { named_built_in(opened) } else { opened });
                };
                let url = match args.get("url").and_then(Value::as_str) {
                    Some(u) if !u.is_empty() => validate_nav_url(u)?,
                    _ => "about:blank".into(),
                };
                let size = chromium::size_of(args.get("bounds").ok_or_else(|| MiniError::invalid("bounds is required."))?)?;
                let store = store_of(&args)?;
                let vi = arg_str(&args, "viewInstance")?;
                if vi.is_empty() || vi.len() > 128 || vi.chars().any(|c| c.is_control()) {
                    return Err(MiniError::invalid("viewInstance must be 1 to 128 printable characters."));
                }
                let visible = opt_bool(&args, "visible")?.unwrap_or(true);
                let scale = args.get("scale").and_then(Value::as_f64).filter(|s| s.is_finite()).unwrap_or(1.0).clamp(0.5, 3.0);
                let quality = args.get("quality").and_then(Value::as_u64).unwrap_or(90).clamp(10, 100) as u8;
                if let Some(p) = args.get("thirdPartyCookies").filter(|v| !v.is_null()) {
                    cr.set_store_policy(store, autoplan::parse_policy(p.as_str().unwrap_or(""))?).await;
                }
                let hold = mini_contract::webview_download::hold_requested(&args)?;
                let stay_out = stay_out::StayOut::parse(&args)?;
                if let Some(kept) = args.get("popup").and_then(Value::as_str).filter(|p| stay_out.is_none() && Chromium::is_ours(p)) {
                    if let Some(taken) = cr.take_popup(kept, &app, &launch.pack, store, vi, size, scale, visible, quality, hold).await? {
                        return Ok(CapOutput::Json(taken));
                    }
                }
                let popups = opt_bool(&args, "popups")?.unwrap_or(false);
                let (id, navigation_error) = cr.create_staying_out(&launch, &app, &call.context, store, vi, &url, size, scale, visible, quality, hold, stay_out, popups).await?;
                let mut response = json!({ "id": id, "engine": launch.pack, "offscreen": true });
                if let Some(error) = navigation_error {
                    response["loading"] = json!(false);
                    response["navigationError"] = json!(error);
                }
                Ok(CapOutput::Json(response))
            }
            "list" => {
                let mut rows: Vec<Value> = Vec::new();
                if eng.system.is_some() {
                    if let Ok(CapOutput::Json(v)) = self.forward(call.clone()).await {
                        rows.extend(v.get("webviews").and_then(Value::as_array).cloned().unwrap_or_default());
                    }
                }
                rows.extend(eng.cef.list(&app));
                rows.extend(cr.list(&app));
                Ok(CapOutput::Json(json!({ "webviews": rows })))
            }
            "closeAll" => {
                let vi = args.get("viewInstance").and_then(Value::as_str);
                let mut n = 0u64;
                for id in eng.cef.ids_for(&app, vi) {
                    if eng.cef.close(&id).is_ok() {
                        n += 1;
                    }
                }
                for id in cr.ids_for(&app, vi) {
                    match cr.close(&id, &app, vi).await {
                        Ok(()) => n += 1,
                        Err(e) if matches!(e.code, ErrorCode::Forbidden | ErrorCode::NotFound) => {}
                        Err(e) => return Err(e),
                    }
                }
                if eng.system.is_some() {
                    if let CapOutput::Json(v) = self.forward(call).await? {
                        n += v.get("closed").and_then(Value::as_u64).unwrap_or(0);
                    }
                }
                Ok(CapOutput::Json(json!({ "closed": n })))
            }
            "clearStore" | "clearStore.check" => {
                // One project profile, every engine that has a copy of it; personal and agent are never cleared here.
                if !is_browser(&app) || call.actor.is_agentic() {
                    return Err(MiniError::forbidden("Only the person, in Browser, can clear a project profile."));
                }
                let store = Store::parse(arg_str(&args, "store")?)?;
                if !matches!(store, Store::Project(_)) {
                    return Err(MiniError::invalid("Only a project profile can be cleared on its own. Use Delete Browsing Data for the rest."));
                }
                if eng.system.is_some() {
                    self.forward(CapCall { op: "clearStore.check".into(), ..call.clone() }).await?;
                }
                if op == "clearStore.check" {
                    return Ok(CapOutput::Json(json!({"supported": true})));
                }
                let state = eng.state()?;
                let packs = packs(&state)?;
                let mut cleared = Vec::new();
                let mut system = Value::Null;
                if eng.system_has("clearStore") {
                    if let CapOutput::Json(v) = self.forward(call).await? {
                        system = v;
                        cleared.push(SYSTEM.to_string());
                    }
                }
                for (pack, _) in packs {
                    match cr.clear_store(&pack_root(&state.profile, &pack.id), &pack.id, store).await {
                        Ok(true) => cleared.push(pack.id),
                        Ok(false) => {}
                        Err(mut error) => {
                            if !cleared.is_empty() {
                                error.message = format!("{} Already cleared: {}.", error.message, cleared.join(", "));
                            }
                            return Err(error.with_detail(json!({"cleared": cleared, "failedProvider": pack.id})));
                        }
                    }
                }
                Ok(CapOutput::Json(json!({ "store": store.as_str(), "cleared": cleared, "system": system })))
            }
            "data.clear" => {
                // Clearing what a person keeps on this device: only the person, in Browser, ever chooses it.
                if !is_browser(&app) || call.actor.is_agentic() {
                    return Err(MiniError::forbidden("Only the person, in Browser, can clear browsing data."));
                }
                let plan = DataClear::parse(&args)?;
                let store = Store::parse(&plan.store)?;
                let state = eng.state()?;
                let engine = match args.get("engine") {
                    None | Some(Value::Null) => current(&state),
                    Some(Value::String(e)) if !e.is_empty() => e.clone(),
                    Some(_) => return Err(MiniError::invalid("engine must be \"system\", \"cef\" or an engine pack id.")),
                };
                let cleared = eng.clear_data(&state, &engine, store, &plan, &call).await?;
                let out = DataClearResult { cleared, engine, store: plan.store.clone(), kinds: plan.kinds.clone() };
                Ok(CapOutput::Json(serde_json::to_value(out).map_err(|e| MiniError::internal(e.to_string()))?))
            }
            "setStorePolicy" => {
                let store = Store::parse(arg_str(&args, "store")?)?;
                let block = autoplan::parse_policy(arg_str(&args, "thirdPartyCookies")?)?;
                cr.set_store_policy(store, block).await;
                if eng.system_has("setStorePolicy") {
                    self.forward(call).await?;
                }
                Ok(CapOutput::Json(json!({})))
            }
            "conditions" => {
                let sample = cef::sample_system_resources_cached();
                let (power, cut_off) = tokio::task::spawn_blocking(|| (crate::power::now(), cut_off())).await.unwrap_or_default();
                Ok(CapOutput::Json(conditions(sample, power, crate::background::paused(eng.state()?.as_ref()), cut_off)))
            }
            "setAppearance" => {
                // Mini's theme for every page in the downloadable engines, open now and opened later. The built-in
                // engine follows the window appearance by itself, so it hears this only if it asks for it.
                // The setting reaches every app's pages, so only Browser (which mirrors Mini's theme) may change it.
                if !is_browser(&app) || call.actor.is_agentic() {
                    return Err(MiniError::forbidden("Only Browser sets the page theme; it follows Mini's theme."));
                }
                let scheme = parse_color_scheme(arg_str(&args, "scheme")?)?;
                cr.set_color_scheme(scheme);
                eng.cef.set_color_scheme(scheme);
                if eng.system_has("setAppearance") {
                    self.forward(call).await?;
                }
                Ok(CapOutput::Json(json!({})))
            }
            _ => {
                let id = arg_str(&args, "id")?.to_string();
                if eng.cef.has_page(&id) {
                    // Same rule as the Chromium path: a page answers only to the app that opened it. Without this an
                    // app could read another app's page by guessing its id and asking for `document.documentElement`.
                    if !eng.cef.owns(&id, &app) {
                        return Err(MiniError::forbidden("That page belongs to another app."));
                    }
                    return Ok(CapOutput::Json(cef_page_op(&eng, &id, &app, op.as_str(), &args).await?));
                }
                // Only the CEF governor hibernates hidden pages, so other engines have nothing to keep alive.
                if op == "setKeepAlive" {
                    return Ok(CapOutput::Json(json!({ "ok": true, "applied": false })));
                }
                if !Chromium::is_ours(&id) {
                    if op == "adopt" {
                        if !eng.system_has("adopt") { return Ok(CapOutput::Json(json!({"id":id,"adopted":false}))); }
                        let mut forward = call.clone();
                        forward.args["appId"] = json!(app);
                        return match self.forward(forward).await {
                            Err(e) if matches!(e.code, ErrorCode::UnsupportedRole | ErrorCode::NotFound) => Ok(CapOutput::Json(json!({"id":id,"adopted":false}))),
                            result => result,
                        };
                    }
                    // An engine that does not wait for an answer says so the way every engine refuses what it cannot do.
                    if op == mini_contract::webview_download::OP && !eng.system_has(&op) {
                        return Err(autoplan::err::unsupported("This page's engine does not hold downloads for an answer. Stop the download with cancelDownload instead."));
                    }
                    if matches!(op.as_str(),"edit"|"setMuted"|"setBlocked"|"hitTest"|"cancelDownload") && !eng.system_has(&op) {
                        return Err(MiniError::new(ErrorCode::UnsupportedRole,format!("The native view handles {op} directly or does not support it.")));
                    }
                    if matches!(op.as_str(), "frameAck" | "input") && !eng.system_has(&op) {
                        return Err(MiniError::invalid("This page is drawn by the built-in engine and takes input directly."));
                    }
                    return self.forward(call).await;
                }
                let out = match op.as_str() {
                    "adopt" => cr.adopt(&id, &app, arg_str(&args,"instance")?, opt_fence(&args)?).await?,
                    "setBlocked" => cr.set_blocked(&id, &app, view_of(&args), crate::engines::sites::parse_block_hosts(args.get("hosts").unwrap_or(&Value::Null)).map_err(MiniError::invalid)?).await?,
                    "setMuted" => cr.set_muted(&id,&app,view_of(&args),opt_bool(&args,"muted")?.ok_or_else(|| MiniError::invalid("muted is required."))?,opt_request(&args)?).await?,
                    "edit" => cr.edit(&id,&app,acting_of(&call.actor,&args)?,&args).await?,
                    "hitTest" => cr.hit_test(&id,&app,chromium::coordinate(&args,"x")?,chromium::coordinate(&args,"y")?,opt_bool(&args,"menu")?.unwrap_or(false)).await?,
                    "cancelDownload" => cr.cancel_download(&id,&app,arg_str(&args,"downloadId")?).await?,
                    "answerDownload" => {
                        let a = mini_contract::webview_download::DownloadAnswer::parse(&args)?;
                        cr.answer_download(&id, &app, &a.download_id, a.allow).await?
                    }
                    "navigate" => {
                        if cr.navigate(&id, &app, view_of(&args), &validate_nav_url(arg_str(&args, "url")?)?).await? {
                            json!({})
                        } else {
                            json!({ "navigated": false, "loading": false })
                        }
                    }
                    "setBounds" => {
                        let size = chromium::size_of(args.get("bounds").ok_or_else(|| MiniError::invalid("bounds is required."))?)?;
                        let scale = args.get("scale").and_then(Value::as_f64).filter(|s| s.is_finite()).map(|s| s.clamp(0.5, 3.0));
                        cr.set_bounds(&id, &app, view_of(&args), size, scale).await?;
                        json!({})
                    }
                    "show" | "hide" => {
                        cr.set_visible(&id, &app, view_of(&args), op == "show").await?;
                        json!({})
                    }
                    "back" | "forward" => {
                        cr.history(&id, &app, view_of(&args), if op == "back" { -1 } else { 1 }).await?
                    }
                    "reload" => {
                        cr.reload(&id, &app, view_of(&args)).await?;
                        json!({})
                    }
                    "stop" => {
                        cr.view_command(&id, &app, view_of(&args), "Page.stopLoading", json!({})).await?;
                        json!({})
                    }
                    "close" => {
                        cr.close(&id, &app, view_of(&args)).await?;
                        json!({})
                    }
                    "eval" => {
                        let script = eval_script(&args)?;
                        let result = cr.eval(&id, &app, script).await;
                        // The script may have changed the page's title (also one that then threw): the inspector and the app show it.
                        cr.script_may_have_retitled(&id);
                        json!({ "result": result? })
                    }
                    "find" => {
                        let text = arg_str(&args, "text")?;
                        if text.is_empty() || text.len() > 1024 {
                            return Err(MiniError::invalid("text must be between 1 and 1024 bytes."));
                        }
                        let back = opt_bool(&args, "backwards")?.unwrap_or(false);
                        let js = format!("window.find({}, false, {back}, true, false, false, false)", serde_json::to_string(text).unwrap_or_default());
                        json!({ "found": cr.eval(&id, &app, &js).await?.as_bool().unwrap_or(false) })
                    }
                    "fillCredentials" => {
                        let site = arg_str(&args, "site")?;
                        let url = cr.page_url(&id, &app).await?;
                        if !(url.starts_with("http://") || url.starts_with("https://")) {
                            return Err(MiniError::invalid("Open the site's login page before filling a login."));
                        }
                        if !site_matches(site, &url) {
                            return Err(MiniError::forbidden("This login is saved for another site, not for the page that is open."));
                        }
                        let js = chromium::fill_script(arg_str(&args, "username")?, arg_str(&args, "password")?);
                        json!({ "filled": cr.eval(&id, &app, &js).await?.as_bool().unwrap_or(false) })
                    }
                    "zoom" => {
                        let f = args.get("factor").and_then(Value::as_f64).filter(|f| f.is_finite()).ok_or_else(|| MiniError::invalid("factor must be a number."))?;
                        cr.simple(&id, &app, "Emulation.setPageScaleFactor", json!({ "pageScaleFactor": f.clamp(0.25, 5.0) })).await?;
                        json!({})
                    }
                    "capture" => cr.capture_area(&id, &app, &args).await?,
                    "print" => cr.print_pdf(&id, &app).await?,
                    "snapshot" => cr.snapshot(&id, &app, &args).await?,
                    "frames" => cr.frames_op(&id, &app).await?,
                    "console" => cr.console_op(&id, &app, &args).await?,
                    "network" => cr.network_op(&id, &app, &args).await?,
                    "origins" => cr.origins_op(&id, &app).await?,
                    "anchor" => cr.anchor_op(&id, &app, &args).await?,
                    "marks" => cr.marks_op(&id, &app, &args).await?,
                    "stored" => cr.stored_op(&id, &app).await?,
                    "docCache" => cr.doc_cache_op(&id, &app)?,
                    "overlay" => cr.overlay(&id, &app, &args).await?,
                    "watch" => cr.watch_op(&id, &app, &args).await?,
                    "answerDialog" | "answerPermission" | "answerAuth" | "answerFileChooser" => cr.answer(&id, &app, &op, &args).await?,
                    "holdPrompt" => cr.hold(&id, &app, &args)?,
                    // handled above (developer mode gate); never reached
                    "inspect" => return Err(MiniError::internal("inspect is routed before this point")),
                    "frameAck" => {
                        let seq = args.get("seq").and_then(Value::as_u64).ok_or_else(|| MiniError::invalid("seq is required."))?;
                        cr.frame_ack(&id, &app, seq, args.get("generation").and_then(Value::as_u64))?;
                        json!({})
                    }
                    "input" => {
                        // § 3.1.1: `events` is off-screen frame forwarding (§ 3.6), `action` is automation.
                        let has = |k: &str| args.get(k).is_some_and(|v| !v.is_null());
                        match (has("events"), has("action")) {
                            (true, true) => return Err(autoplan::err::bad_args("input takes events or an action, not both.")),
                            (false, false) => return Err(autoplan::err::bad_args("input needs events (a list) or an action.")),
                            (false, true) => cr.input_action(&id, &app, acting_of(&call.actor, &args)?, &args).await?,
                            (true, false) => {
                                let events = args.get("events").and_then(Value::as_array).ok_or_else(|| autoplan::err::bad_args("events must be a list."))?;
                                // Optional `scroll: "start" | "end"`: a scroll gesture's bounds, so the stream is cheaper in between.
                                let scroll = chromium::ScrollPhase::of_args(&args)?;
                                json!({ "sent": cr.input(&id, &app, acting_of(&call.actor, &args)?, events, scroll).await? })
                            }
                        }
                    }
                    other => return Err(MiniError::not_found(format!("host.webview has no operation {other}."))),
                };
                Ok(CapOutput::Json(out))
            }
        }
    }
}

impl Capability for WebviewRouter {
    fn id(&self) -> &'static str {
        "host.webview"
    }
    fn ops(&self) -> &'static [&'static str] {
        self.0.ops
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        if let Some(s) = self.0.system.as_ref().filter(|s| s.ops().contains(&op)) {
            return s.op_side_effect(op);
        }
        match op {
            "navigate" | "eval" | "fillCredentials" => SideEffect::External,
            // Acting on a page, and answering what a page asks for, is acting on the outside world.
            "edit" | "input" | "answerDialog" | "answerPermission" | "answerAuth" | "answerFileChooser" | "answerDownload" => SideEffect::External,
            "syncCookies" | "adopt" | "setMuted" | "setBlocked" | "cancelDownload" | "keepDownload" | "cookies.import" | "cookies.sync" | "setStorePolicy" | "setAppearance" | "clearStore" | "data.clear" | "print" => SideEffect::Local,
            _ => SideEffect::None,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let me = WebviewRouter(self.0.clone());
        Box::pin(async move { me.handle(call).await })
    }
}

// ---------------------------------------------------------------- HTTP

pub fn router(state: S, engines: Arc<Engines>) -> Router {
    Router::new()
        .route("/api/v1/engines", get(list_engines))
        .route("/api/v1/engines/switch", post(switch_engine))
        .route("/api/v1/engines/{id}/download", post(start_download).delete(delete_download))
        .route("/api/v1/engines/{id}/check", post(check_engine))
        .route("/api/v1/engines/{id}/cancel", post(cancel_engine))
        .route("/api/v1/engines/{id}/warm", post(warm_engine))
        .route("/api/v1/engines/{id}/repair", post(repair_engine))
        .layer(Extension(engines))
        .with_state(state)
}

type R = Result<Json<Value>, ApiError>;

async fn list_engines(State(s): State<S>, Extension(e): Extension<Arc<Engines>>, c: Caller) -> R {
    let val = tokio::task::spawn_blocking(move || -> Result<Value, ApiError> {
        if !c.is_user() {
            // Apps that may use webviews see the list (to offer a choice), and so does an engine pack.
            let app = c.app_id.as_deref().ok_or_else(|| forbidden("Only the Mini shell, the CLI or apps with host.webview can list engines."))?;
            let installed = crate::apps::find_app_arc(&s, app)?.ok_or_else(|| forbidden("This app is not installed."))?;
            let ok = installed.manifest.engine_block().is_some() || crate::dispatch::grant_constraints(&s, &installed, "host.webview").is_ok();
            if !ok {
                return Err(forbidden("Only apps that use host.webview can list engines."));
            }
        }
        Ok(json!({
            "engines": e.list(&s)?, "current": current(&s), "platform": platform(),
            // EUX7: the list already has an `installed: false` row for each engine pack the bundled catalogue offers, so a
            // shell need not merge the catalogue in itself.
            "catalogPacks": true,
            // Developer mode (D21): on for real (chosen and not locked), and whether the organisation lets it be turned on.
            "developerMode": devmode::effective(&s), "developerModeAllowed": devmode::allowed(&s),
        }))
    })
    .await
    .map_err(|err| ApiError(MiniError::new(ErrorCode::Internal, err.to_string())))??;
    Ok(Json(val))
}

async fn start_download(State(s): State<S>, Extension(e): Extension<Arc<Engines>>, c: Caller, AxPath(id): AxPath<String>) -> R {
    c.need_shell()?;
    Ok(Json(e.start_download(&s, &id)?))
}

async fn delete_download(State(s): State<S>, Extension(e): Extension<Arc<Engines>>, c: Caller, AxPath(id): AxPath<String>) -> R {
    c.need_shell()?;
    Ok(Json(e.delete_download(&s, &id).await?))
}

async fn check_engine(State(s): State<S>, Extension(e): Extension<Arc<Engines>>, c: Caller, AxPath(id): AxPath<String>) -> R {
    c.need_shell()?;
    Ok(Json(e.check(&s, &id).await?))
}

async fn cancel_engine(State(s): State<S>, Extension(e): Extension<Arc<Engines>>, c: Caller, AxPath(id): AxPath<String>) -> R {
    c.need_shell()?;
    Ok(Json(e.cancel_download(&s,&id)?))
}

async fn repair_engine(State(s): State<S>, Extension(e): Extension<Arc<Engines>>, c: Caller, AxPath(id): AxPath<String>) -> R {
    c.need_shell()?;
    Ok(Json(e.repair(&s,&id).await?))
}

async fn warm_engine(State(s): State<S>, Extension(e): Extension<Arc<Engines>>, c: Caller, AxPath(id): AxPath<String>) -> R {
    c.need_shell()?;
    usable(&s,&id)?;
    let pack = id.clone();
    tokio::spawn(async move { if let Err(error)=e.check(&s,&pack).await { tracing::warn!(pack,error=%error.message,"engine warm failed"); } });
    Ok(Json(json!({"id":id,"warming":true})))
}

async fn switch_engine(State(s): State<S>, Extension(e): Extension<Arc<Engines>>, c: Caller, JsonBody(b): JsonBody<Value>) -> R {
    c.need_shell()?;
    let to = b
        .get("to")
        .or_else(|| b.get("engine"))
        .and_then(Value::as_str)
        .ok_or_else(|| err(ErrorCode::InvalidInput, "to is required."))?;
    let migrate = b
        .get("migrate")
        .or_else(|| b.get("copyCookies"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    Ok(Json(e.switch(&s, to, migrate).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tree the size of a browser profile or an unpacked engine: `n` small files in folders of 100.
    fn large_tree(root: &Path, n: usize) {
        for i in 0..n {
            let folder = root.join(format!("d{}", i / 100));
            if i % 100 == 0 {
                std::fs::create_dir_all(&folder).unwrap();
            }
            std::fs::write(folder.join(format!("f{i}")), b"x").unwrap();
        }
    }

    /// How late a 1 ms timer on a single-threaded runtime fires, at worst, while `work` runs on that runtime.
    fn worst_timer_lateness(work: impl std::future::Future<Output = ()>) -> Duration {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async {
            let done = Arc::new(AtomicBool::new(false));
            let ticking = done.clone();
            let ticker = tokio::spawn(async move {
                let mut worst = Duration::ZERO;
                while !ticking.load(Ordering::Relaxed) {
                    let t = Instant::now();
                    tokio::time::sleep(Duration::from_millis(1)).await;
                    worst = worst.max(t.elapsed().saturating_sub(Duration::from_millis(1)));
                }
                worst
            });
            tokio::task::yield_now().await;
            work.await;
            done.store(true, Ordering::Relaxed);
            ticker.await.unwrap()
        })
    }

    /// H9: a private profile or a purged pack was deleted on the async worker, which stalled every task behind it for
    /// the whole deletion. `remove_tree` deletes on the blocking pool; the worker keeps its timers.
    #[test]
    fn conditions_leave_out_what_the_system_does_not_say() {
        let calm = cef::ResourceSample { total_mem_bytes: 8 << 30, available_mem_bytes: 3 << 30, mem_used_pct: 62.0, cpu_used_pct: 12.34 };
        assert_eq!(
            conditions(calm, Some(crate::power::Power::Saving), true, false),
            json!({ "paused": true, "totalMemoryBytes": 8u64 << 30, "availableMemoryBytes": 3u64 << 30, "cpuUsedPct": 12.3, "power": "saving" })
        );
        let unknown = cef::ResourceSample { total_mem_bytes: 0, available_mem_bytes: 0, mem_used_pct: 50.0, cpu_used_pct: 0.0 };
        assert_eq!(conditions(unknown, None, false, false), json!({ "paused": false }), "no memory reading is not no memory");
        assert_eq!(conditions(unknown, None, false, true), json!({ "paused": false, "online": false }));
    }

    #[test]
    fn deleting_a_large_tree_leaves_the_async_worker_free() {
        let d = tempfile::tempdir().unwrap();
        let (inline, off) = (d.path().join("inline"), d.path().join("off"));
        large_tree(&inline, 5000);
        large_tree(&off, 5000);
        let stalled = worst_timer_lateness(async { remove_download_dir(&inline).unwrap() });
        let free = worst_timer_lateness(async { remove_tree(off.clone()).await.unwrap() });
        eprintln!("worst 1 ms timer lateness deleting 5000 files: on the worker {stalled:?}, remove_tree {free:?}");
        assert!(!inline.exists() && !off.exists());
        assert!(free < Duration::from_millis(50), "remove_tree stalled the worker {free:?} (inline: {stalled:?})");
        // Gone is still gone, and a folder that is not there is not an error, as before.
        assert!(tokio::runtime::Builder::new_current_thread().build().unwrap().block_on(remove_tree(off)).is_ok());
    }

    /// H9: publishing a download over a runtime left without its marker (a repair) deleted that runtime while holding
    /// `downloads`, the lock async handlers take (status, cancel, uninstall). Now only renames happen under it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn publishing_over_a_large_runtime_holds_the_progress_lock_only_for_renames() {
        use sha2::Digest;
        let dir = tempfile::tempdir().unwrap();
        let engines = Engines::new(dir.path(), None);
        let (id, version) = ("test.engine", "1.0");
        let bytes = {
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
            let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored).unix_permissions(0o755);
            zip.start_file("engine", opts).unwrap();
            zip.write_all(b"#!/bin/sh\nexit 0\n").unwrap();
            zip.finish().unwrap().into_inner()
        };
        let art = Artifact {
            url: "https://example.invalid/engine.zip".into(),
            sha256: hex::encode(sha2::Sha256::digest(&bytes)),
            size: bytes.len() as u64,
            entry: "engine".into(),
            team_id: None,
            publisher: None,
        };
        let source = dir.path().join("engine.zip");
        std::fs::write(&source, &bytes).unwrap();
        let dest = version_dir(dir.path(), id, version);
        large_tree(&dest, 5000);

        let done = Arc::new(AtomicBool::new(false));
        let probe = {
            let (engines, done) = (engines.clone(), done.clone());
            std::thread::spawn(move || {
                let mut worst = Duration::ZERO;
                while !done.load(Ordering::Relaxed) {
                    let t = Instant::now();
                    drop(engines.downloads.lock().unwrap());
                    worst = worst.max(t.elapsed());
                    std::thread::sleep(Duration::from_millis(1));
                }
                worst
            })
        };
        engines.start_artifact_download(id, version.into(), art, format!("file://{}", source.display()));
        let ready = tokio::time::timeout(Duration::from_secs(30), async {
            loop {
                let progress = engines.downloads.lock().unwrap()[id].0.clone();
                if matches!(progress.phase, "error" | "ready") {
                    return progress;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .expect("the download finished");
        // What was moved aside is deleted after the lock is released, still under the pack's download writer.
        drop(engines.download_writer(id).await.unwrap());
        done.store(true, Ordering::Relaxed);
        let worst = probe.join().unwrap();
        eprintln!("worst wait for the downloads lock while publishing over 5000 files: {worst:?}");
        assert_eq!(ready.phase, "ready", "{ready:?}");
        assert!(dest.join(MARKER).is_file() && dest.join("engine").is_file());
        assert!(!dest.join("d0").exists(), "the replaced runtime is gone");
        let left: Vec<_> = std::fs::read_dir(pack_root(dir.path(), id)).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(left, [version], "nothing but the published runtime is left");
        assert!(worst < Duration::from_millis(50), "the downloads lock was held {worst:?}");
    }

    #[test]
    fn a_download_that_fails_says_so_in_plain_words_and_keeps_what_arrived() {
        use std::io::{BufRead, BufReader};
        let d = tempfile::tempdir().unwrap();
        let art = Artifact { url: String::new(), sha256: String::new(), size: 1000, entry: "chrome".into(), team_id: None, publisher: None };
        let run = |port: u16| download(d.path(), &art, &format!("http://127.0.0.1:{port}/engine.zip"), &AtomicBool::new(false), &|_, _| {}).unwrap_err();
        let nobody = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert_eq!(run(nobody), "Mini could not reach the download server. Check your connection, then try again.");
        // A server that goes away half way.
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let half = std::thread::spawn(move || {
            let (mut client, _) = server.accept().unwrap();
            let mut asked = BufReader::new(client.try_clone().unwrap());
            let mut line = String::new();
            while asked.read_line(&mut line).unwrap() > 2 {
                line.clear();
            }
            client.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n").unwrap();
            client.write_all(&[7; 400]).unwrap();
        });
        assert_eq!(run(port), "The download stopped part way. Try again: it goes on from where it was.");
        half.join().unwrap();
        assert_eq!(partial_len(d.path()), 400);
    }

    #[test]
    fn free_download_deletes_the_build_keeps_profiles_and_counts_the_bytes() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("chrome/lib")).unwrap();
        std::fs::write(d.path().join("chrome/lib/a.so"), vec![0u8; 3000]).unwrap();
        std::fs::write(d.path().join("manifest.json"), vec![0u8; 500]).unwrap();
        std::fs::create_dir_all(d.path().join("profiles/personal")).unwrap();
        std::fs::write(d.path().join("profiles/personal/Cookies"), vec![0u8; 700]).unwrap();
        assert_eq!(free_download(d.path()), 3500);
        let left: Vec<_> = std::fs::read_dir(d.path()).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(left, ["profiles"]);
        assert!(d.path().join("profiles/personal/Cookies").exists());
        assert_eq!(free_download(&d.path().join("missing")), 0);
    }

    #[test]
    fn project_stores_parse_round_trip_and_stay_apart_from_the_fixed_stores() {
        let a = Store::parse("project-acme").unwrap();
        let b = Store::parse("project-beta-2").unwrap();
        assert_eq!(a.as_str(), "project-acme");
        assert_ne!(a, b);
        assert_ne!(a, Store::Personal);
        assert!(a.persistent() && !Store::Private.persistent());
        match a {
            Store::Project(k) => assert_eq!(k.key(), "acme"),
            _ => panic!("not a project store"),
        }
        for bad in ["project-", "project-Acme", "project--x", "project-x-", "project-a/b", "project-..", &format!("project-{}", "a".repeat(33))] {
            assert!(Store::parse(bad).is_err(), "{bad} must be refused");
        }
        assert_eq!(Store::parse(&format!("project-{}", "a".repeat(32))).unwrap().as_str().len(), 8 + 32);
    }

    #[test]
    fn create_arguments_pick_one_store() {
        assert_eq!(store_of(&json!({})).unwrap(), Store::Personal);
        assert_eq!(store_of(&json!({ "project": "acme" })).unwrap(), Store::parse("project-acme").unwrap());
        assert!(store_of(&json!({ "project": "acme", "private": true })).is_err());
        assert!(store_of(&json!({ "project": "acme", "agent": true })).is_err());
        assert!(store_of(&json!({ "project": 7 })).is_err());
        assert!(store_of(&json!({ "project": "../personal" })).is_err());
        assert_eq!(store_of(&json!({ "project": null, "agent": true })).unwrap(), Store::Agent);
    }

    fn block() -> Value {
        json!({
            "protocol": "mini.webview/1", "family": "chromium", "version": "157.0.8103.38",
            "artifacts": { "linux64": { "url": "https://x.test/a.zip", "sha256": "ab".repeat(32), "size": 10, "entry": "chrome-linux64/chrome" } },
            "features": { "devtools": "cdp", "widevine": false },
            "channel": "developer", "signer": "google-cft", "source": "chrome-for-testing"
        })
    }

    #[test]
    fn every_engine_says_its_scripts_return_values() {
        assert_eq!(page_features(), json!({ "evalReturnsValues": true }));
    }

    #[test]
    fn only_a_downloadable_chromium_says_it_can_save_a_page_as_pdf() {
        assert_eq!(pack_page_features(Some("chromium")), json!({ "evalReturnsValues": true, "print": true }));
        // A pack of another family, or one whose engine block is not valid, says nothing about printing.
        assert_eq!(pack_page_features(Some("webkit")), json!({ "evalReturnsValues": true }));
        assert_eq!(pack_page_features(None), json!({ "evalReturnsValues": true }));
        // The built-in engine's row says it prints only where the desktop serves the op and opens a dialog (macOS today).
        assert!(system_page_features(false).get("print").is_none());
        assert_eq!(system_page_features(true).get("print").is_some(), cfg!(any(target_os = "macos", target_os = "linux")));
        assert_eq!(cef_features()["page"]["print"], json!(false));
        assert!(ENGINE_OPS.contains(&"print"), "Browser can only call ops the engines advertise");
    }

    /// The ops a CEF page used to answer with a made-up success.
    const ONCE_FAKED_ON_CEF: &[&str] = &["adopt", "setBlocked", "overlay", "anchor", "marks", "watch", "origins", "stored", "docCache"];

    #[tokio::test]
    async fn a_cef_page_refuses_the_ops_it_used_to_fake() {
        let dir = tempfile::tempdir().unwrap();
        let eng = Engines::new(dir.path(), None);
        for op in ONCE_FAKED_ON_CEF {
            let e = cef_page_op(&eng, "cef_1", "dev.mini.browser", op, &json!({ "id": "cef_1" })).await.expect_err(op);
            assert_eq!(e.code, ErrorCode::UnsupportedRole, "{op}");
            assert_eq!(e.message, format!("This page's engine does not support {op} yet."));
            // The Browser reads the contract's own name for it, as for every other engine that cannot do an op.
            assert_eq!(e.detail.as_ref().and_then(|d| d["code"].as_str()), Some("unsupported"), "{op}");
        }
    }

    #[tokio::test]
    async fn a_cef_page_answers_dialogs_and_still_refuses_the_other_kinds_of_request() {
        let dir = tempfile::tempdir().unwrap();
        let eng = Engines::new(dir.path(), None);
        // Only dialogs are raised by this engine so far, so only their answer and `holdPrompt` are served.
        for op in ["answerPermission", "answerAuth", "answerFileChooser"] {
            let e = cef_page_op(&eng, "cef_1", "dev.mini.browser", op, &json!({ "requestId": "rq_1_abcd" })).await.expect_err(op);
            assert_eq!(e.detail.as_ref().and_then(|d| d["code"].as_str()), Some("unsupported"), "{op}");
        }
        // No page `cef_1` is open, so these fail, but as "not open" and not as "unsupported".
        for op in ["answerDialog", "holdPrompt"] {
            let e = cef_page_op(&eng, "cef_1", "dev.mini.browser", op, &json!({ "requestId": "rq_1_abcd", "accept": true })).await.expect_err(op);
            assert_eq!(e.code, ErrorCode::NotFound, "{op}");
            assert_ne!(e.detail.as_ref().and_then(|d| d["code"].as_str()), Some("unsupported"), "{op}");
        }
    }

    #[tokio::test]
    async fn the_ops_cef_still_serves_are_not_refused_as_unsupported() {
        let dir = tempfile::tempdir().unwrap();
        let eng = Engines::new(dir.path(), None);
        // No page `cef_1` is open, so these fail, but for that reason and not because CEF cannot do them.
        for (op, args) in [("setMuted", json!({ "muted": true })), ("find", json!({ "text": "a" })), ("navigate", json!({ "url": "https://example.com/" }))] {
            if let Err(e) = cef_page_op(&eng, "cef_1", "dev.mini.browser", op, &args).await {
                assert_ne!(e.detail.as_ref().and_then(|d| d["code"].as_str()), Some("unsupported"), "{op}");
            }
        }
    }

    #[test]
    fn the_cef_row_claims_only_what_a_person_can_use() {
        let f = cef_features();
        assert_eq!(f["drm"], json!([]));
        // One shared context: the row must not offer CEF for a private, agent or project page.
        assert_eq!(f["profiles"], json!(false));
        assert_eq!(f["profiles"], json!(cef_serves(Store::Agent)));
        assert_eq!(f["page"]["evalReturnsValues"], json!(true));
        for flag in ["find", "contextMenu", "download", "fullscreen", "print", "popupWidgets", "capture"] {
            assert_eq!(f["page"][flag], json!(false), "{flag}");
        }
        assert_eq!(
            f["automation"],
            json!({
                "snapshot": false, "trustedInput": true, "frames": false, "console": false, "network": false,
                "dialogs": true, "permissions": false, "auth": false, "fileChooser": false, "inspect": true,
                "isolatedWorld": false,
            })
        );
    }

    #[test]
    fn only_the_personal_store_opens_in_cef() {
        assert!(cef_serves(store_of(&json!({})).unwrap()));
        for (what, args) in [("private", json!({ "private": true })), ("agent", json!({ "agent": true })), ("project", json!({ "project": "acme" }))] {
            assert!(!cef_serves(store_of(&args).unwrap()), "{what}");
        }
    }

    #[test]
    fn create_routes_each_store_to_the_right_engine() {
        let personal = json!({});
        let others = [("private", json!({ "private": true })), ("agent", json!({ "agent": true })), ("project", json!({ "project": "acme" }))];
        // CEF wanted and running: only the personal store opens there; every other store goes to the built-in engine.
        assert_eq!(create_route(true, true, &personal).unwrap(), CreateRoute::Cef);
        for (what, args) in &others {
            assert_eq!(create_route(true, true, args).unwrap(), CreateRoute::BuiltIn, "{what}");
        }
        // CEF not wanted, or wanted but not running: the call goes where it named, whatever the store.
        for (wants, enabled) in [(false, true), (false, false), (true, false)] {
            assert_eq!(create_route(wants, enabled, &personal).unwrap(), CreateRoute::Other);
            for (what, args) in &others {
                assert_eq!(create_route(wants, enabled, args).unwrap(), CreateRoute::Other, "{what}");
            }
        }
    }

    #[test]
    fn create_reads_the_store_only_for_a_call_that_goes_to_cef() {
        let conflicting = json!({ "private": true, "agent": true });
        assert!(create_route(true, true, &conflicting).is_err());
        assert_eq!(create_route(false, true, &conflicting).unwrap(), CreateRoute::Other);
        assert_eq!(create_route(true, false, &conflicting).unwrap(), CreateRoute::Other);
    }

    #[test]
    fn a_page_opened_in_place_of_cef_names_the_built_in_engine() {
        let CapOutput::Json(named) = named_built_in(CapOutput::Json(json!({ "id": "wv_7", "loading": true }))) else { panic!("a JSON answer stays JSON") };
        assert_eq!(named, json!({ "id": "wv_7", "loading": true, "engine": SYSTEM }));
        let CapOutput::Json(named) = named_built_in(CapOutput::Json(json!({ "id": "wv_8", "engine": CEF_ENGINE_ID }))) else { panic!("a JSON answer stays JSON") };
        assert_eq!(named["engine"], json!(SYSTEM));
    }

    #[test]
    fn switching_to_or_from_cef_says_sign_ins_stay_behind() {
        let said = vec!["Sign-ins are not carried over yet.".to_string()];
        assert_eq!(switch_warnings(SYSTEM, CEF_ENGINE_ID), said);
        assert_eq!(switch_warnings(CEF_ENGINE_ID, SYSTEM), said);
        assert_eq!(switch_warnings(CEF_ENGINE_ID, "dev.mini.engine.chromium"), said);
        assert_eq!(switch_warnings("dev.mini.engine.chromium", CEF_ENGINE_ID), said);
        // Nothing is left behind when no engine changes, or when neither engine is CEF.
        assert!(switch_warnings(CEF_ENGINE_ID, CEF_ENGINE_ID).is_empty());
        assert!(switch_warnings(SYSTEM, "dev.mini.engine.chromium").is_empty());
    }

    #[test]
    fn parses_engine_blocks() {
        let s = EngineSpec::parse(&block()).unwrap();
        assert_eq!(s.family, "chromium");
        assert_eq!((s.channel.as_str(), s.signer.as_deref(), s.source.as_deref()), ("developer", Some("google-cft"), Some("chrome-for-testing")));
        assert_eq!(s.artifacts["linux64"].size, 10);
        assert_eq!(s.features_json()["devtools"], "cdp");
        assert_eq!(s.features_json()["drm"], json!([]));
        for (k, v) in [
            ("family", json!("gecko")),
            ("version", json!("../x")),
            ("protocol", json!("other/1")),
            ("channel", json!("nightly")),
            ("signer", json!("a b")),
            ("artifacts", json!({ "linux64": { "url": "http://x/a.zip", "sha256": "ab".repeat(32), "size": 1, "entry": "a" } })),
            ("artifacts", json!({ "linux64": { "url": "https://x/a.zip", "sha256": "zz", "size": 1, "entry": "a" } })),
            ("artifacts", json!({ "linux64": { "url": "https://x/a.zip", "sha256": "ab".repeat(32), "size": 1, "entry": "../a" } })),
            ("artifacts", json!({ "linux64": { "url": "https://x/a.zip", "sha256": "ab".repeat(32), "size": 1, "entry": "/bin/sh" } })),
        ] {
            let mut b = block();
            b[k] = v;
            assert!(EngineSpec::parse(&b).is_err(), "{k}");
        }
    }

    #[test]
    fn the_chromium_pack_pins_every_platform() {
        let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../apps/browser-chromium/manifest.json")).unwrap();
        let m: mini_contract::Manifest = serde_json::from_str(&raw).unwrap();
        m.validate().unwrap();
        assert_eq!(m.id, "dev.mini.engine.chromium");
        let s = EngineSpec::parse(m.engine_block().unwrap()).unwrap();
        assert_eq!((s.channel.as_str(), s.signer.as_deref()), ("developer", Some("google-cft")));
        // Its age is `tools/chromium-pack.mjs check`'s to judge, which says how to update it; this test holds on any day.
        assert!(s.min_upstream.is_some(), "the pack says which upstream stable it includes");
        let source = m.engine_block().unwrap()["minUpstreamSource"].as_str().unwrap().to_owned();
        assert!(source.contains(&s.version), "and where that date comes from, for this very version: {source}");
        for p in ["mac-arm64", "mac-x64", "linux64", "win64"] {
            let a = &s.artifacts[p];
            assert!(a.url.contains(&s.version) && a.url.ends_with(&format!("chrome-{p}.zip")), "{p}");
            assert!(a.size > 150_000_000, "{p}");
        }
    }

    #[test]
    fn pins_and_dates_in_the_engine_block_are_checked() {
        let mut b = block();
        b["minUpstream"] = json!("2026-10-28");
        let spec = EngineSpec::parse(&b).unwrap();
        assert_eq!(spec.min_upstream.as_deref(), Some("2026-10-28"));
        b["minUpstream"] = json!("2026-02-31");
        assert!(EngineSpec::parse(&b).is_err());
        let plat = "linux64";
        let mut b = block();
        b["artifacts"][plat]["teamId"] = json!("EQHXZ8M8AV");
        b["artifacts"][plat]["publisher"] = json!("CN=Mini, O=Mini");
        let spec = EngineSpec::parse(&b).unwrap();
        let a = &spec.artifacts[plat];
        assert_eq!((a.team_id.as_deref(), a.publisher.as_deref()), (Some("EQHXZ8M8AV"), Some("CN=Mini, O=Mini")));
        b["artifacts"][plat]["teamId"] = json!("lowercase");
        assert!(EngineSpec::parse(&b).is_err(), "a team id is ten capitals or digits");
        b["artifacts"][plat]["teamId"] = json!("EQHXZ8M8AV");
        b["artifacts"][plat]["publisher"] = json!("CN=\"quoted\"");
        assert!(EngineSpec::parse(&b).is_err());
        // DRM is never read from the manifest.
        let mut b = block();
        b["features"] = json!({ "drm": ["com.widevine.alpha"], "widevine": true });
        assert_eq!(EngineSpec::parse(&b).unwrap().features_json()["drm"], json!([]));
    }

    #[test]
    fn an_agent_can_never_pick_files() {
        let agent = Actor::Agent { run_id: "r1".into(), app_id: "dev.mini.agent".into() };
        let app = Actor::App { app_id: "dev.mini.browser".into() };
        let pick = json!({ "id": "cr_1", "requestId": "rq_1", "pick": true });
        let cancel = json!({ "id": "cr_1", "requestId": "rq_1", "cancel": true });
        assert!(refuse_agent_pick(&agent, "answerFileChooser", &pick).is_err());
        assert!(refuse_agent_pick(&agent, "answerFileChooser", &cancel).is_ok(), "an agent may cancel");
        assert!(refuse_agent_pick(&app, "answerFileChooser", &pick).is_ok());
        assert!(refuse_agent_pick(&agent, "answerDialog", &pick).is_ok());
    }

    #[test]
    fn env_keys_and_platform() {
        assert_eq!(env_key("dev.mini.engine.chromium"), "DEV_MINI_ENGINE_CHROMIUM");
        assert!(["mac-arm64", "mac-x64", "linux64", "linux-arm64", "win64"].contains(&platform()));
    }

    #[test]
    fn urls_and_sites() {
        assert!(validate_nav_url("https://a.test/x").is_ok());
        assert!(validate_nav_url("file:///etc/passwd").is_err());
        assert!(validate_nav_url("javascript:alert(1)").is_err());
        assert!(validate_nav_url("chrome://settings").is_err());
        assert!(site_matches("example.com", "https://login.example.com/x"));
        assert!(!site_matches("example.com", "https://example.com.evil.test/"));
        assert!(!site_matches("com", "https://example.com/"));
    }

    #[test]
    fn symlinks_must_stay_inside() {
        let root = Path::new("/r");
        assert!(stays_inside(root, Path::new("/r/a/b"), Path::new("../c")));
        assert!(!stays_inside(root, Path::new("/r/a"), Path::new("../../etc")));
    }

    // ---- macOS archive layout (Chrome for Testing's chrome-mac-arm64.zip)

    const APP: &str = "chrome-mac-arm64/Google Chrome for Testing.app";
    const MACHO: &[u8] = &[0xCF, 0xFA, 0xED, 0xFE, 0x0C, 0x00, 0x00, 0x01, 1, 2, 3, 4, 5, 6, 7, 8];

    /// A small zip with the same shape as the real one: programs with spaces in their names, a framework made of links, data files.
    fn mac_zip(dir: &Path, extra: impl FnOnce(&mut zip::ZipWriter<std::fs::File>)) -> PathBuf {
        use zip::write::SimpleFileOptions;
        let path = dir.join("chrome-mac-arm64.zip");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        let exe = SimpleFileOptions::default().unix_permissions(0o755);
        let data = SimpleFileOptions::default().unix_permissions(0o644);
        let fw = format!("{APP}/Contents/Frameworks/Google Chrome for Testing Framework.framework");
        z.add_directory("chrome-mac-arm64/", exe).unwrap();
        z.start_file(format!("{APP}/Contents/MacOS/Google Chrome for Testing"), exe).unwrap();
        z.write_all(MACHO).unwrap();
        z.start_file(format!("{APP}/Contents/Info.plist"), data).unwrap();
        z.write_all(b"<plist/>").unwrap();
        z.start_file(format!("{fw}/Versions/157.0.8103.38/Google Chrome for Testing Framework"), exe).unwrap();
        z.write_all(MACHO).unwrap();
        z.start_file(format!("{fw}/Versions/157.0.8103.38/Helpers/Google Chrome for Testing Helper.app/Contents/MacOS/Google Chrome for Testing Helper"), exe).unwrap();
        z.write_all(MACHO).unwrap();
        z.start_file(format!("{fw}/Versions/157.0.8103.38/Resources/icudtl.dat"), data).unwrap();
        z.write_all(b"icu").unwrap();
        // The links a framework needs (stored as links, with the link bit in the mode).
        z.add_symlink(format!("{fw}/Versions/Current"), "157.0.8103.38", exe).unwrap();
        z.add_symlink(format!("{fw}/Google Chrome for Testing Framework"), "Versions/Current/Google Chrome for Testing Framework", exe).unwrap();
        z.add_symlink(format!("{fw}/Resources"), "Versions/Current/Resources", exe).unwrap();
        extra(&mut z);
        z.finish().unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn a_mac_archive_unpacks_with_its_links_and_its_execute_bits() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        // Unpack into a folder whose own name has a space, like "Application Support".
        let dest = d.path().join("Application Support").join("unpack");
        std::fs::create_dir_all(&dest).unwrap();
        let zip = mac_zip(d.path(), |_| {});
        unzip(&zip, &dest).unwrap();

        let entry = "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
        assert!(is_exec(&dest.join(entry)), "the manifest's entry is an executable file");
        let fw = dest.join(format!("{APP}/Contents/Frameworks/Google Chrome for Testing Framework.framework"));
        // Programs keep their execute bits, data stays data.
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&dest.join(entry)), 0o755);
        assert_eq!(mode(&fw.join("Versions/157.0.8103.38/Google Chrome for Testing Framework")), 0o755);
        assert_eq!(mode(&fw.join("Versions/157.0.8103.38/Helpers/Google Chrome for Testing Helper.app/Contents/MacOS/Google Chrome for Testing Helper")), 0o755);
        assert_eq!(mode(&dest.join(format!("{APP}/Contents/Info.plist"))), 0o644);
        assert_eq!(mode(&fw.join("Versions/157.0.8103.38/Resources/icudtl.dat")), 0o644);
        // Links stay links with their relative targets (not copies, not dropped), and resolve to the real files.
        for (name, target) in [
            ("Versions/Current", "157.0.8103.38"),
            ("Google Chrome for Testing Framework", "Versions/Current/Google Chrome for Testing Framework"),
            ("Resources", "Versions/Current/Resources"),
        ] {
            let l = fw.join(name);
            assert!(std::fs::symlink_metadata(&l).unwrap().file_type().is_symlink(), "{name} is a link");
            assert_eq!(std::fs::read_link(&l).unwrap(), Path::new(target), "{name}");
        }
        assert_eq!(std::fs::read(fw.join("Google Chrome for Testing Framework")).unwrap(), MACHO, "the framework binary is reachable through its links");
        assert_eq!(std::fs::read(fw.join("Resources/icudtl.dat")).unwrap(), b"icu");
        assert!(is_exec(&fw.join("Google Chrome for Testing Framework")), "and is still executable through them");
    }

    #[cfg(unix)]
    #[test]
    fn links_that_leave_the_archive_are_refused_and_nothing_is_written_through_a_link() {
        let d = tempfile::tempdir().unwrap();
        let opts = zip::write::SimpleFileOptions::default().unix_permissions(0o755);
        for (label, target) in [("up", "../../outside"), ("absolute", "/etc/passwd"), ("deep up", "a/../../../x"), ("empty", "")] {
            let dest = d.path().join(label.replace(' ', "_"));
            std::fs::create_dir_all(&dest).unwrap();
            let zip = mac_zip(d.path(), |z| z.add_symlink("chrome-mac-arm64/evil", target, opts).unwrap());
            let err = unzip(&zip, &dest).unwrap_err();
            assert!(err.contains("link that points outside"), "{label}: {err}");
        }
        // A folder link that stays inside is fine, and files written under it land inside the tree.
        let dest = d.path().join("ok");
        std::fs::create_dir_all(&dest).unwrap();
        let zip = mac_zip(d.path(), |z| {
            z.add_directory("chrome-mac-arm64/real/", opts).unwrap();
            z.add_symlink("chrome-mac-arm64/alias", "real", opts).unwrap();
            z.start_file("chrome-mac-arm64/alias/inside.txt", zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(b"inside").unwrap();
        });
        unzip(&zip, &dest).unwrap();
        assert_eq!(std::fs::read(dest.join("chrome-mac-arm64/real/inside.txt")).unwrap(), b"inside");
        // Folder links that lead to themselves cannot be used to climb: "up" is measured from where a linked folder really is.
        let dest = d.path().join("loop");
        std::fs::create_dir_all(&dest).unwrap();
        let zip = mac_zip(d.path(), |z| {
            z.add_symlink("self", ".", opts).unwrap();
            z.add_symlink("self/self/self/x", "../../..", opts).unwrap();
        });
        let err = unzip(&zip, &dest).unwrap_err();
        assert!(err.contains("link that points outside"), "{err}");
        // A path that climbs out is refused before anything is written.
        let bad = d.path().join("bad.zip");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&bad).unwrap());
        z.start_file("../escape.txt", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(b"x").unwrap();
        z.finish().unwrap();
        let dest2 = d.path().join("d2");
        std::fs::create_dir_all(&dest2).unwrap();
        assert!(unzip(&bad, &dest2).is_err());
        assert!(!d.path().join("escape.txt").exists());
    }

    #[test]
    fn set_appearance_is_a_local_engine_op_with_three_schemes() {
        assert!(ENGINE_OPS.contains(&"setAppearance"), "Browser can only call ops the engines advertise");
        assert!(ENGINE_OPS.contains(&"conditions"));
        assert_eq!(parse_color_scheme("light").unwrap(), Some("light"));
        assert_eq!(parse_color_scheme("dark").unwrap(), Some("dark"));
        assert_eq!(parse_color_scheme("system").unwrap(), None);
        assert!(parse_color_scheme("Dark").is_err() && parse_color_scheme("").is_err());
    }

    #[test]
    fn a_file_without_a_mode_is_a_program_only_when_its_first_bytes_say_so() {
        assert!(is_program(MACHO) && is_program(&[0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, 2]) && is_program(b"\x7fELF") && is_program(b"#!/bin/sh"));
        assert!(!is_program(b"<plist/>") && !is_program(b"") && !is_program(b"icu"));
    }

    #[test]
    fn the_mac_download_is_found_by_its_manifest_entry_and_url() {
        // The shipped pack, read as the host reads it: the entry and url for this machine's platform, exactly as the
        // Chrome for Testing archive lays them out.
        let m: Value = serde_json::from_str(include_str!("../../../../apps/browser-chromium/manifest.json")).unwrap();
        let spec = EngineSpec::parse(&m["engine"]).unwrap();
        for (platform, dir) in [("mac-arm64", "chrome-mac-arm64"), ("mac-x64", "chrome-mac-x64")] {
            let a = &spec.artifacts[platform];
            assert_eq!(a.entry, format!("{dir}/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"));
            assert_eq!(a.url, format!("https://storage.googleapis.com/chrome-for-testing-public/{}/{platform}/{dir}.zip", spec.version));
            assert!(safe_rel(&a.entry), "the entry is a confined relative path even with spaces in it");
        }
    }
    #[test]
    fn cancelled_hashing_and_unpacking_never_publish_runtime() {
        use sha2::Digest;
        let dir=tempfile::tempdir().unwrap();
        let archive=dir.path().join("source.zip");
        let mut writer=zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
        writer.start_file("engine",zip::write::SimpleFileOptions::default().unix_permissions(0o755)).unwrap();
        writer.write_all(b"#!/bin/sh\nexit 0").unwrap();
        writer.finish().unwrap();
        let bytes=std::fs::read(&archive).unwrap();
        let art=Artifact {url:String::new(),sha256:hex::encode(sha2::Sha256::digest(&bytes)),size:bytes.len() as u64,entry:"engine".into(),team_id:None,publisher:None};
        for phase in ["verifying","unpacking"] {
            let cancel=AtomicBool::new(false);
            let work=dir.path().join(phase);
            std::fs::create_dir(&work).unwrap();
            let result=download(&work,&art,&format!("file://{}",archive.display()),&cancel,&|p,_|{if p==phase {cancel.store(true,Ordering::Relaxed);}});
            assert!(result.unwrap_err().contains("cancelled"));
        }
    }

    #[test]
    fn retry_generation_refuses_old_worker_progress() {
        let dir=tempfile::tempdir().unwrap();
        let engines=Engines::new(dir.path(),None);
        let old=Arc::new(AtomicBool::new(false));
        let fresh=Arc::new(AtomicBool::new(false));
        let progress=Progress {phase:"downloading",received:0,total:10,error:None};
        engines.downloads.lock().unwrap().insert("pack".into(), (progress.clone(), fresh.clone()));
        engines.set_progress("pack",&old,Progress{phase:"ready",received:10,..progress.clone()});
        assert_eq!(engines.downloads.lock().unwrap()["pack"].0.phase,"downloading");
        engines.set_progress("pack",&fresh,Progress{phase:"verifying",received:10,..progress});
        assert_eq!(engines.downloads.lock().unwrap()["pack"].0.phase,"verifying");
    }

    #[tokio::test]
    async fn a_closed_shell_view_closes_its_cef_pages_and_an_app_tagged_copy_closes_none() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).build().unwrap();
        let eng = host.engines.clone();
        let open = |app: &str, vi: &str| {
            eng.cef.register_tab_in_pool("cef", app, vi, "main", "https://example.com/", (0.0, 0.0, 800.0, 600.0), 1.0, true).0
        };
        open("dev.mini.browser", "vi-1");
        open("dev.mini.reader", "vi-1");
        let kept = open("dev.mini.browser", "vi-2");

        // An app cannot speak for the shell: a copy tagged with an app closes nothing.
        let forged = Event::new("view.closed", json!({ "viewInstance": "vi-1" })).for_app("dev.mini.browser");
        eng.on_event(&host.state, &forged).await;
        tokio::task::yield_now().await;
        assert_eq!(eng.cef.ids_for_instance("vi-1").len(), 2);

        eng.on_event(&host.state, &Event::new("view.closed", json!({ "viewInstance": "vi-1" }))).await;
        let deadline = Instant::now() + Duration::from_secs(5);
        while !eng.cef.ids_for_instance("vi-1").is_empty() {
            assert!(Instant::now() < deadline, "the closed view's pages were not closed");
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert_eq!(eng.cef.ids_for_instance("vi-2"), vec![kept], "another view's page stays open");
        assert_eq!(eng.close_view_pages("").await, 0, "an empty instance closes nothing");
    }

    #[test]
    fn a_page_is_filed_under_the_window_its_view_is_in() {
        assert_eq!(window_of_view("v_abc123"), "main");
        assert_eq!(window_of_view("main"), "main");
        assert_eq!(window_of_view("pop_win_2"), "win_2");
        assert_eq!(window_of_view("pop_win_2.v_abc123"), "win_2");
    }

    /// A minimised window's page is hidden, so the system's critical sweep would sleep it and it would reload when the
    /// window comes back. The governor's own broadcast (and an app's copy) must not start that sweep.
    #[tokio::test]
    async fn only_the_systems_memory_signal_sleeps_hidden_cef_pages() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).build().unwrap();
        let eng = host.engines.clone();
        eng.cef.register_tab_in_pool("cef", "dev.mini.browser", "vi-1", "main", "https://example.com/", (0.0, 0.0, 800.0, 600.0), 1.0, false);
        assert_eq!(eng.cef.stats().live_tabs, 1);

        let governor = Event::new("memoryPressure", json!({ "level": "critical", "source": cef::GOVERNOR_SOURCE }));
        eng.on_event(&host.state, &governor).await;
        assert_eq!(eng.cef.stats().live_tabs, 1, "the governor's broadcast sleeps nothing by itself");

        let forged = Event::new("memoryPressure", json!({ "level": "critical" })).for_app("dev.mini.browser");
        eng.on_event(&host.state, &forged).await;
        assert_eq!(eng.cef.stats().live_tabs, 1, "an app cannot speak for the system");

        eng.on_event(&host.state, &Event::new("memoryPressure", json!({ "level": "critical" }))).await;
        assert_eq!(eng.cef.stats().live_tabs, 0, "the system's critical signal still frees every hidden page");
    }

    // ------------------------------------------------------------ data.clear (PAR10)

    /// A desktop provider that lists `data.clear` (as the built-in engines will) and keeps what it was asked.
    struct ClearingDesktop(Mutex<Vec<CapCall>>);
    impl Capability for ClearingDesktop {
        fn id(&self) -> &'static str {
            "host.webview"
        }
        fn ops(&self) -> &'static [&'static str] {
            &["create", "data.clear"]
        }
        fn op_side_effect(&self, _: &str) -> SideEffect {
            SideEffect::Local
        }
        fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
            self.0.lock().unwrap().push(call);
            Box::pin(async { Ok(CapOutput::Json(json!({ "cleared": true }))) })
        }
    }

    async fn clear_call(host: &crate::Host, actor: Actor, app: &str, args: Value) -> MiniResult<Value> {
        let call = CapCall { actor, app_id: Some(app.into()), context: Default::default(), op: "data.clear".into(), args, constraints: json!({}), env: host.env() };
        match WebviewRouter(host.engines.clone()).call(call).await? {
            CapOutput::Json(v) => Ok(v),
            CapOutput::Stream(_) => panic!("expected JSON"),
        }
    }
    const BROWSER_APP: &str = "dev.mini.browser";
    fn browser_actor() -> Actor {
        Actor::App { app_id: BROWSER_APP.into() }
    }

    #[tokio::test]
    async fn data_clear_is_the_persons_in_browser_and_checks_its_arguments() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).build().unwrap();
        assert!(host.engines.ops.contains(&"data.clear"), "advertised, so the Browser may call it");
        assert_eq!(WebviewRouter(host.engines.clone()).op_side_effect("data.clear"), SideEffect::Local);
        let args = json!({ "store": "personal", "kinds": ["cookies"] });
        let e = clear_call(&host, Actor::App { app_id: "dev.other".into() }, "dev.other", args.clone()).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        let agent = Actor::Agent { run_id: "run_1".into(), app_id: BROWSER_APP.into() };
        assert_eq!(clear_call(&host, agent, BROWSER_APP, args.clone()).await.unwrap_err().code, ErrorCode::Forbidden);
        let mcp = Actor::External { agent_id: "x".into(), name: "x".into() };
        assert_eq!(clear_call(&host, mcp, BROWSER_APP, args.clone()).await.unwrap_err().code, ErrorCode::Forbidden);
        for bad in [
            json!({ "store": "personal", "kinds": [] }),
            json!({ "store": "default", "kinds": ["cookies"] }),
            json!({ "store": "personal", "kinds": ["cookies"], "origins": ["file:///x"] }),
            json!({ "store": "personal", "kinds": ["cookies"], "engine": 3 }),
        ] {
            assert_eq!(clear_call(&host, browser_actor(), BROWSER_APP, bad.clone()).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
        }
    }

    #[tokio::test]
    async fn an_engine_that_cannot_clear_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).build().unwrap();
        // No desktop provider here, so the built-in engine (the default) has no `data.clear`; CEF has none yet either.
        for engine in [None, Some("system"), Some("cef")] {
            let mut args = json!({ "store": "personal", "kinds": ["cookies"] });
            if let Some(e) = engine {
                args["engine"] = json!(e);
            }
            let e = clear_call(&host, browser_actor(), BROWSER_APP, args).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::UnsupportedRole, "{engine:?}");
            let detail = e.detail.unwrap();
            assert_eq!((detail["code"].as_str(), detail["reason"].as_str()), (Some("unsupported"), Some("unsupported")), "{engine:?}");
        }
        // A pack that is not installed is not a place to clear.
        let e = clear_call(&host, browser_actor(), BROWSER_APP, json!({ "store": "personal", "kinds": ["cookies"], "engine": "dev.nope" })).await.unwrap_err();
        assert_ne!(e.code, ErrorCode::UnsupportedRole);
    }

    #[tokio::test]
    async fn the_built_in_engine_gets_the_checked_arguments_when_its_desktop_can_clear() {
        let dir = tempfile::tempdir().unwrap();
        let desktop = Arc::new(ClearingDesktop(Mutex::new(Vec::new())));
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).capability(desktop.clone()).build().unwrap();
        let args = json!({ "store": "project-acme", "kinds": ["storage", "cookies", "storage"], "origins": ["HTTPS://A.test:443/"], "since": 1_700_000_000_000u64 });
        let out = clear_call(&host, browser_actor(), BROWSER_APP, args).await.unwrap();
        assert_eq!(out, json!({ "cleared": true, "engine": "system", "store": "project-acme", "kinds": ["storage", "cookies"] }));
        let seen = desktop.0.lock().unwrap();
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0].op, "data.clear");
        assert_eq!(seen[0].args, json!({ "store": "project-acme", "kinds": ["storage", "cookies"], "origins": ["https://a.test"], "since": 1_700_000_000_000u64 }));
    }

    /// H2 (engine-pack-updates): an update to an engine pack brings a new engine version that is not on disk yet. The pack
    /// does not start (`not_downloaded`), new tabs fall back to the built-in engine, and the person's `browser.engine`
    /// setting is left exactly as it was, so the pack is the default again the moment the download finishes.
    #[test]
    fn a_pack_whose_new_version_is_not_downloaded_does_not_start_and_the_default_engine_falls_back_without_rewriting_the_setting() {
        const PACK: &str = "dev.mini.engine.chromium";
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        let user = mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None };
        let bytes = crate::apps::local_package_bytes(PACK).expect("the bundled catalogue has the Chromium engine pack");
        match crate::apps::begin_install(&state, bytes, user.clone(), "local", false, true).unwrap() {
            crate::apps::InstallOutcome::Installed(_) => {}
            crate::apps::InstallOutcome::Review(r) => {
                let caps: Vec<String> = r["capabilities"].as_array().into_iter().flatten().filter_map(|c| c["id"].as_str().map(String::from)).collect();
                crate::apps::confirm_install(&state, r["id"].as_str().unwrap_or_default(), &caps).unwrap();
            }
        }
        // The bundled pack's build date is only so many days from refusal; this test is about the download, not the date.
        let mut app = state.store.app_get(PACK, &user).unwrap().unwrap();
        Arc::make_mut(&mut app.manifest).engine.as_mut().and_then(Value::as_object_mut).expect("an engine block").remove("minUpstream");
        state.store.app_upsert(&app).unwrap();

        // The current version is on disk, so the pack starts and is the default.
        let (_, spec, _) = match usable(&state, PACK) {
            Err(e) if e.detail.as_ref().is_some_and(|d| d["reason"] == "not_downloaded") => {
                let spec = find_pack(&state, PACK).unwrap().1;
                let entry = spec.artifact().expect("a build for this computer").entry.clone();
                let root = version_dir(&state.profile, PACK, &spec.version);
                std::fs::create_dir_all(root.join(&entry).parent().unwrap()).unwrap();
                std::fs::write(root.join(&entry), b"#!/bin/sh\n").unwrap();
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    std::fs::set_permissions(root.join(&entry), std::fs::Permissions::from_mode(0o755)).unwrap();
                }
                std::fs::write(root.join(MARKER), b"{}").unwrap();
                usable(&state, PACK).expect("downloaded now")
            }
            other => other.expect("not downloaded yet at first"),
        };
        state.store.setting_set(SETTING, &json!(PACK)).unwrap();
        let router = WebviewRouter(Engines::new(&state.profile, None));
        assert_eq!(router.pick(&state, &json!({})).unwrap().map(|l| l.version), Some(spec.version.clone()), "the downloaded pack is the default");

        // An update lands with a new engine version that has not been downloaded.
        let mut app = state.store.app_get(PACK, &user).unwrap().unwrap();
        Arc::make_mut(&mut app.manifest).engine.as_mut().and_then(Value::as_object_mut).unwrap().insert("version".into(), json!("999.0.0.1"));
        state.store.app_upsert(&app).unwrap();

        let err = usable(&state, PACK).expect_err("the new version is not on disk");
        assert_eq!(err.detail.as_ref().map(|d| d["reason"].clone()), Some(json!("not_downloaded")), "{err:?}");
        assert!(router.pick(&state, &json!({})).unwrap().is_none(), "new tabs use the built-in engine");
        assert_eq!(current(&state), PACK, "the setting was not rewritten");
        assert_eq!(state.store.setting_get(SETTING).unwrap(), Some(json!(PACK)));
        assert!(router.pick(&state, &json!({ "engine": PACK })).is_err(), "asking for the pack by name still says it is not ready");
    }

}
