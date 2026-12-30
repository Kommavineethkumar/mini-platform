//! Pure parts of `host.webview`: argument parsing and validation, bounds conversion, URL policy.
//! Nothing here touches a window, so it is unit tested without a display.

use crate::automation::{AutoOp, CaptureArea, CookiePolicy, ImageFormat};
use mini_contract::{MiniError, MiniResult};
use mini_host::engines::stay_out::StayOut;
use serde_json::Value;
use std::fmt;

/// Operations of the `host.webview` capability (docs/CONTRACT.md § 3.1, plus `closeAll`).
pub const OPS: &[&str] = &[
    "create",
    "adopt",
    "setMuted",
    "setBlocked",
    "navigate",
    "setBounds",
    "show",
    "hide",
    "back",
    "forward",
    "reload",
    "stop",
    "close",
    "closeAll",
    "eval",
    "find",
    "fillCredentials",
    "zoom",
    "list",
    "capture",
    // CR IDE3
    "print",
    "cookies.export",
    "cookies.import",
    // CONTRACT § 3.1.1 (the list is `automation::AUTO_OPS`)
    "snapshot",
    "input",
    "frames",
    "console",
    "network",
    "answerDialog",
    "answerPermission",
    "answerAuth",
    "answerFileChooser",
    "holdPrompt",
    "inspect",
    "overlay",
    "watch",
    "origins",
    "anchor",
    "marks",
    "stored",
    "docCache",
    "setStorePolicy",
    // CONTRACT § 3.1.1: only where the engine can stop one download (`native/downloads_gtk.rs`)
    #[cfg(target_os = "linux")]
    "cancelDownload",
    // Prompt 33: delete every bit of site data of one project profile (the Browser, for the person)
    "clearStore",
    "clearStore.check",
    // Host-internal (`Actor::System` only): the inspector window and developer mode (D21)
    "devtools.window",
    "devtools.close",
    "devtools.mode",
    // Host-internal (`Actor::System` only): the operating system's open dialog for a page the host draws itself
    // (the Chromium engine pack), over the window of the view that shows it. Replies with the real paths.
    "files.pick",
];

pub const MAX_URL_LEN: usize = 8192;
pub const MAX_SCRIPT_LEN: usize = 256 * 1024;
pub const MAX_FIND_LEN: usize = 1024;
pub const MAX_COORD: f64 = 100_000.0;
pub const MIN_ZOOM: f64 = 0.25;
pub const MAX_ZOOM: f64 = 5.0;

/// A string that never prints itself (credentials).
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(pub String);

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(<redacted>)")
    }
}

/// Which website data store a webview uses (CONTRACT § 3.1: personal and agent are separate and
/// persistent, private is not persistent). `Project` is one more persistent store per Portal project
/// (`docs/design/browser-project-identities.md`); the key is validated by `mini_host::engines::ProjectKey`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Store {
    Personal,
    Agent,
    Private,
    Project(mini_host::engines::ProjectKey),
}

impl Store {
    /// `personal`, `agent`, `private` or `project-<key>`: the store's name on the wire and in files.
    pub fn as_str(&self) -> &str {
        match self {
            Store::Personal => "personal",
            Store::Agent => "agent",
            Store::Private => "private",
            Store::Project(k) => k.name(),
        }
    }
    /// The inverse of [`Store::as_str`].
    pub fn parse_name(s: &str) -> MiniResult<Store> {
        Ok(match mini_host::engines::Store::parse(s)? {
            mini_host::engines::Store::Personal => Store::Personal,
            mini_host::engines::Store::Agent => Store::Agent,
            mini_host::engines::Store::Private => Store::Private,
            mini_host::engines::Store::Project(k) => Store::Project(k),
        })
    }
}

/// A rectangle in window CSS pixels (the shell fills the window, so CSS px = logical px).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Bounds {
    /// Parse `{x, y, w, h}`; also accepts `width`/`height`. Values must be finite numbers.
    pub fn parse(v: &Value) -> MiniResult<Bounds> {
        let obj = v.as_object().ok_or_else(|| MiniError::invalid("bounds must be an object {x, y, w, h}."))?;
        let num = |keys: &[&str]| -> MiniResult<f64> {
            for k in keys {
                if let Some(val) = obj.get(*k) {
                    let n = val.as_f64().ok_or_else(|| MiniError::invalid(format!("bounds.{k} must be a number.")))?;
                    if !n.is_finite() {
                        return Err(MiniError::invalid(format!("bounds.{k} must be a finite number.")));
                    }
                    return Ok(n);
                }
            }
            Err(MiniError::invalid(format!("bounds.{} is required.", keys[0])))
        };
        let b = Bounds { x: num(&["x"])?, y: num(&["y"])?, w: num(&["w", "width"])?, h: num(&["h", "height"])? };
        Ok(b.clamped())
    }

    /// Keep values in a sane range: sizes are never negative, nothing is absurdly large.
    pub fn clamped(self) -> Bounds {
        Bounds {
            x: self.x.clamp(-MAX_COORD, MAX_COORD),
            y: self.y.clamp(-MAX_COORD, MAX_COORD),
            w: self.w.clamp(0.0, MAX_COORD),
            h: self.h.clamp(0.0, MAX_COORD),
        }
    }

    /// Logical rectangle for wry (position and size in logical pixels).
    pub fn to_rect(self) -> wry::Rect {
        wry::Rect {
            position: wry::dpi::LogicalPosition::new(self.x, self.y).into(),
            size: wry::dpi::LogicalSize::new(self.w, self.h).into(),
        }
    }

    /// Integer pixel rectangle `(x, y, w, h)` for toolkits that want integers (GTK). Sizes are at least 1.
    pub fn to_px(self) -> (i32, i32, i32, i32) {
        (self.x.round() as i32, self.y.round() as i32, (self.w.round() as i32).max(1), (self.h.round() as i32).max(1))
    }
}

/// A validated `host.webview` call.
#[derive(Debug, Clone, PartialEq)]
pub enum Op {
    Create { url: String, bounds: Bounds, store: Store, view_instance: String, visible: bool, third_party: Option<CookiePolicy>, start_ground: Option<String>, start_hold: Vec<String>, stay_out: Option<StayOut>, page_menu: bool, popups: bool, popup: Option<String> },
    /// `fence`: the caller's fencing token for this adoption (see `Registry::adopt`).
    Adopt { id: String, fence: Option<u64> },
    SetMuted { id: String, muted: bool },
    /// Third-party hosts the page may not load from (BRW-20), already checked by `sites::parse_block_hosts`.
    SetBlocked { id: String, hosts: Vec<String> },
    Navigate { id: String, url: String },
    /// `radius`: bottom-corner radius of the page in shell CSS px (0 = square; macOS only, ignored elsewhere).
    SetBounds { id: String, bounds: Bounds, radius: f64 },
    /// `front`: above the window's other pages too (a live piece over the page it lies on).
    Show { id: String, front: bool },
    Hide { id: String },
    Back { id: String },
    Forward { id: String },
    Reload { id: String },
    Stop { id: String },
    CancelDownload { id: String, download: String },
    Close { id: String },
    CloseAll { view_instance: Option<String> },
    Eval { id: String, script: String },
    Find { id: String, text: String, backwards: bool },
    /// `site` is the login item's site; the page must be on it (see [`login_site_matches`]).
    FillCredentials { id: String, username: Secret, password: Secret, app_id: String, site: String },
    Zoom { id: String, factor: f64 },
    List,
    /// An image of the page (CR B3a; `area`, `format` and `quality` per CONTRACT § 3.1.1).
    Capture { id: String, area: CaptureArea, format: ImageFormat, quality: u8 },
    /// Print the page (CR IDE3). `pdf: None` opens the system print dialog; `Some` answers the page as a PDF.
    Print { id: String, pdf: Option<PdfOptions> },
    /// Snapshot, input, frames, console, network, answers, inspect, overlay, store policy (CONTRACT § 3.1.1).
    Auto(AutoOp),
    /// Host-internal (`Actor::System` only): every cookie of a store (CONTRACT § 3.6).
    CookiesExport { store: Store },
    /// Delete all site data of one project profile (cookies, storage, cache, remembered permissions).
    ClearStore { store: Store, check_only: bool },
    /// Host-internal (`Actor::System` only): add cookies to a store.
    CookiesImport { store: Store, cookies: Vec<crate::cookies::Cookie> },
    /// Host-internal (`Actor::System` only): show the Chromium engine's inspector page in a Mini window.
    DevtoolsWindow { url: String, title: String, page_id: Option<String>, origin_window: Option<String> },
    DevtoolsClose { page_id: String },
    DevtoolsTitle { page_id: String, title: String },
    /// Host-internal (`Actor::System` only): developer mode changed; the shell and page views follow.
    DevtoolsMode { enabled: bool },
    /// Host-internal (`Actor::System` only): show the operating system's open dialog over the window `view_instance`
    /// belongs to. `accept` is the input's `accept` list (MIME types and extensions).
    PickFiles { multiple: bool, accept: Vec<String>, view_instance: String },
}

/// `create`'s `startGround` (CONTRACT § 3.1): one opaque colour as `#rrggbb`, which goes into a style sheet as it is.
fn parse_start_ground(args: &Value) -> MiniResult<Option<String>> {
    match opt_str(args, "startGround")? {
        None => Ok(None),
        Some(c) if c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit()) => Ok(Some(c.to_ascii_lowercase())),
        Some(_) => Err(MiniError::invalid("startGround must be a colour like #18181b.")),
    }
}

/// `create`'s `startHold` (CONTRACT § 3.1): host names, with a port where it isn't the usual one, that go into a page script as JSON.
fn parse_start_hold(args: &Value) -> MiniResult<Vec<String>> {
    let bad = || MiniError::invalid("startHold must be a list of at most 200 host names.");
    let list = match args.get("startHold") {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(v) => v.as_array().filter(|l| l.len() <= 200).ok_or_else(bad)?,
    };
    list.iter()
        .map(|v| v.as_str().filter(|s| !s.is_empty() && s.len() <= 260 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b".-:".contains(&b))).map(str::to_string).ok_or_else(bad))
        .collect()
}

impl Op {
    /// Parse `op` + `args` as sent by `POST /api/v1/cap/host.webview/{op}`.
    pub fn parse(op: &str, args: &Value) -> MiniResult<Op> {
        let args = if args.is_null() { &Value::Object(Default::default()) } else { args };
        if !args.is_object() {
            return Err(MiniError::invalid("Arguments must be a JSON object."));
        }
        match op {
            "create" => {
                let url = match opt_str(args, "url")? {
                    Some(u) if !u.is_empty() => validate_nav_url(u)?,
                    _ => "about:blank".to_string(),
                };
                let bounds = Bounds::parse(args.get("bounds").ok_or_else(|| MiniError::invalid("bounds is required."))?)?;
                let private = opt_bool(args, "private")?.unwrap_or(false);
                let agent = opt_bool(args, "agent")?.unwrap_or(false);
                if private && agent {
                    return Err(MiniError::invalid("A page cannot be both private and an agent page."));
                }
                let project = opt_str(args, "project")?.map(mini_host::engines::ProjectKey::parse).transpose()?;
                if project.is_some() && (private || agent) {
                    return Err(MiniError::invalid("A project page is neither private nor an agent page."));
                }
                let store = if let Some(k) = project {
                    Store::Project(k)
                } else if private {
                    Store::Private
                } else if agent {
                    Store::Agent
                } else {
                    Store::Personal
                };
                let view_instance = req_str(args, "viewInstance")?.to_string();
                validate_label("viewInstance", &view_instance)?;
                let visible = opt_bool(args, "visible")?.unwrap_or(true);
                let third_party = crate::automation::parse_create_policy(args)?;
                let start_ground = parse_start_ground(args)?;
                if start_ground.is_some() && (private || agent) {
                    return Err(MiniError::invalid("Only the person's own page can open on a ground."));
                }
                let start_hold = parse_start_hold(args)?;
                if !start_hold.is_empty() && (private || agent) {
                    return Err(MiniError::invalid("startHold is for the person's own pages."));
                }
                let stay_out = StayOut::parse(args)?;
                let page_menu = opt_bool(args, "pageMenu")?.unwrap_or(false);
                let popups = opt_bool(args, "popups")?.unwrap_or(false);
                let popup = opt_str(args, "popup")?.map(|id| validate_label("popup", id).map(|()| id.to_string())).transpose()?;
                Ok(Op::Create { url, bounds, store, view_instance, visible, third_party, start_ground, start_hold, stay_out, page_menu, popups, popup })
            }
            "clearStore" | "clearStore.check" => match Store::parse_name(req_str(args, "store")?)? {
                store @ Store::Project(_) => Ok(Op::ClearStore { store, check_only: op == "clearStore.check" }),
                _ => Err(MiniError::invalid("Only a project profile can be cleared on its own.")),
            },
            "adopt" => Ok(Op::Adopt { id: id_of(args)?, fence: fence_of(args)? }),
            "navigate" => Ok(Op::Navigate { id: id_of(args)?, url: validate_nav_url(req_str(args, "url")?)? }),
            "setBounds" => Ok(Op::SetBounds {
                id: id_of(args)?,
                bounds: Bounds::parse(args.get("bounds").ok_or_else(|| MiniError::invalid("bounds is required."))?)?,
                radius: page_radius(args)?,
            }),
            "show" => Ok(Op::Show { id: id_of(args)?, front: args.get("front").and_then(Value::as_bool).unwrap_or(false) }),
            "hide" => Ok(Op::Hide { id: id_of(args)? }),
            "back" => Ok(Op::Back { id: id_of(args)? }),
            "forward" => Ok(Op::Forward { id: id_of(args)? }),
            "reload" => Ok(Op::Reload { id: id_of(args)? }),
            "stop" => Ok(Op::Stop { id: id_of(args)? }),
            "cancelDownload" => {
                let download = args.get("downloadId").and_then(Value::as_str).filter(|d| mini_contract::webview_download::valid_download_id(d));
                Ok(Op::CancelDownload { id: id_of(args)?, download: download.ok_or_else(|| MiniError::invalid("downloadId is required."))?.to_string() })
            }
            "close" => Ok(Op::Close { id: id_of(args)? }),
            "closeAll" => {
                let view_instance = opt_str(args, "viewInstance")?.map(String::from);
                if let Some(v) = &view_instance {
                    validate_label("viewInstance", v)?;
                }
                Ok(Op::CloseAll { view_instance })
            }
            "eval" => {
                let script = req_str(args, "script")?;
                if script.trim().is_empty() {
                    return Err(MiniError::invalid("script must not be empty."));
                }
                if script.len() > MAX_SCRIPT_LEN {
                    return Err(MiniError::invalid("script is too long."));
                }
                Ok(Op::Eval { id: id_of(args)?, script: script.to_string() })
            }
            "find" => {
                let text = req_str(args, "text")?;
                if text.is_empty() || text.len() > MAX_FIND_LEN {
                    return Err(MiniError::invalid("text must be between 1 and 1024 bytes."));
                }
                Ok(Op::Find { id: id_of(args)?, text: text.to_string(), backwards: opt_bool(args, "backwards")?.unwrap_or(false) })
            }
            "fillCredentials" => {
                let username = req_str(args, "username")?;
                let password = req_str(args, "password")?;
                if username.len() > 1024 || password.len() > 4096 {
                    return Err(MiniError::invalid("The login is too long to fill."));
                }
                Ok(Op::FillCredentials {
                    id: id_of(args)?,
                    username: Secret(username.to_string()),
                    password: Secret(password.to_string()),
                    app_id: req_str(args, "appId")?.to_string(),
                    site: req_str(args, "site")?.to_string(),
                })
            }
            "zoom" => {
                let f = args.get("factor").and_then(|v| v.as_f64()).ok_or_else(|| MiniError::invalid("factor must be a number."))?;
                if !f.is_finite() {
                    return Err(MiniError::invalid("factor must be a finite number."));
                }
                Ok(Op::Zoom { id: id_of(args)?, factor: f.clamp(MIN_ZOOM, MAX_ZOOM) })
            }
            "list" => Ok(Op::List),
            "capture" => {
                let (area, format, quality) = crate::automation::parse_capture(args)?;
                Ok(Op::Capture { id: id_of(args)?, area, format, quality })
            }
            "print" => Ok(Op::Print { id: id_of(args)?, pdf: parse_pdf_options(args)? }),
            "setBlocked" => Ok(Op::SetBlocked {
                id: id_of(args)?,
                hosts: mini_host::engines::sites::parse_block_hosts(args.get("hosts").unwrap_or(&Value::Null)).map_err(MiniError::invalid)?,
            }),
            "setMuted" => Ok(Op::SetMuted { id: id_of(args)?, muted: opt_bool(args, "muted")?.ok_or_else(|| MiniError::invalid("muted is required."))? }),
            "devtools.close" => Ok(Op::DevtoolsClose { page_id: req_str(args, "pageId")?.to_string() }),
            "devtools.window" => {
                if let Some(id) = opt_str(args, "closePageId")? {
                    return Ok(Op::DevtoolsClose { page_id: id.to_string() });
                }
                let title = opt_str(args, "title")?.unwrap_or("Inspect page").chars().filter(|c| !c.is_control()).take(80).collect();
                if opt_bool(args, "updateOnly")?.unwrap_or(false) {
                    return Ok(Op::DevtoolsTitle { page_id: req_str(args, "pageId")?.to_string(), title });
                }
                let url = req_str(args, "url")?.to_string();
                crate::automation::validate_inspector_url(&url)?;
                Ok(Op::DevtoolsWindow { url, title, page_id: opt_str(args, "pageId")?.map(String::from), origin_window: opt_str(args, "originWindow")?.map(String::from) })
            }
            "files.pick" => {
                let accept = match args.get("accept") {
                    None | Some(Value::Null) => Vec::new(),
                    Some(Value::Array(a)) if a.len() <= 50 => a
                        .iter()
                        .map(|v| v.as_str().filter(|s| s.len() <= 100 && !s.chars().any(|c| c.is_control())).map(String::from).ok_or_else(|| MiniError::invalid("accept holds short strings.")))
                        .collect::<MiniResult<Vec<_>>>()?,
                    Some(_) => return Err(MiniError::invalid("accept must be a short list of strings.")),
                };
                let view_instance = req_str(args, "viewInstance")?.to_string();
                validate_label("viewInstance", &view_instance)?;
                Ok(Op::PickFiles { multiple: opt_bool(args, "multiple")?.unwrap_or(false), accept, view_instance })
            }
            "devtools.mode" => Ok(Op::DevtoolsMode { enabled: opt_bool(args, "enabled")?.ok_or_else(|| MiniError::invalid("enabled is required."))? }),
            "cookies.export" => Ok(Op::CookiesExport { store: crate::cookies::parse_store(args)? }),
            "cookies.import" => Ok(Op::CookiesImport { store: crate::cookies::parse_store(args)?, cookies: crate::cookies::parse_cookies(args)? }),
            other => match AutoOp::parse(other, args) {
                Some(parsed) => parsed.map(Op::Auto),
                None => Err(MiniError::not_found(format!("host.webview has no operation {other}."))),
            },
        }
    }

    /// The webview this op targets, if it targets one. Not `cancelDownload`: its page may be closed, and it answers to the app that opened it.
    pub fn target_id(&self) -> Option<&str> {
        match self {
            Op::Adopt { id, .. }
            | Op::Navigate { id, .. }
            | Op::SetMuted { id, .. }
            | Op::SetBlocked { id, .. }
            | Op::SetBounds { id, .. }
            | Op::Show { id, .. }
            | Op::Hide { id }
            | Op::Back { id }
            | Op::Forward { id }
            | Op::Reload { id }
            | Op::Stop { id }
            | Op::Close { id }
            | Op::Eval { id, .. }
            | Op::Find { id, .. }
            | Op::FillCredentials { id, .. }
            | Op::Zoom { id, .. }
            | Op::Capture { id, .. }
            | Op::Print { id, .. } => Some(id),
            Op::Auto(a) => a.target_id(),
            Op::Create { .. } | Op::CancelDownload { .. } | Op::CloseAll { .. } | Op::List | Op::CookiesExport { .. } | Op::ClearStore { .. } | Op::CookiesImport { .. } | Op::DevtoolsWindow { .. } | Op::DevtoolsTitle { .. } | Op::DevtoolsClose { .. } | Op::DevtoolsMode { .. } | Op::PickFiles { .. } => None,
        }
    }
}

/// An adoption's fencing token: a non-negative safe integer, or absent (unfenced, older callers).
fn fence_of(args: &Value) -> MiniResult<Option<u64>> {
    match args.get("fence") {
        None | Some(Value::Null) => Ok(None),
        Some(v) => match v.as_u64() {
            Some(n) if n < (1u64 << 53) => Ok(Some(n)),
            _ => Err(MiniError::invalid("fence must be a non-negative integer.")),
        },
    }
}

fn id_of(args: &Value) -> MiniResult<String> {
    let id = req_str(args, "id")?;
    if id.len() > 128 || id.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid("id is not valid."));
    }
    Ok(id.to_string())
}

/// Optional `radius` of `setBounds`: bottom-corner radius in shell CSS px. Absent or `null` is 0 (square); it must be a
/// finite number, negatives become 0 and anything above the glass cap ([`crate::glass::MAX_RADIUS`]) is capped.
fn page_radius(args: &Value) -> MiniResult<f64> {
    match args.get("radius") {
        None | Some(Value::Null) => Ok(0.0),
        Some(v) => {
            let n = v.as_f64().ok_or_else(|| MiniError::invalid("radius must be a number."))?;
            if !n.is_finite() {
                return Err(MiniError::invalid("radius must be a finite number."));
            }
            Ok(n.clamp(0.0, crate::glass::MAX_RADIUS))
        }
    }
}

fn req_str<'a>(args: &'a Value, key: &str) -> MiniResult<&'a str> {
    match args.get(key) {
        Some(Value::String(s)) => Ok(s),
        Some(_) => Err(MiniError::invalid(format!("{key} must be a string."))),
        None => Err(MiniError::invalid(format!("{key} is required."))),
    }
}

fn opt_str<'a>(args: &'a Value, key: &str) -> MiniResult<Option<&'a str>> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => Err(MiniError::invalid(format!("{key} must be a string."))),
    }
}

/// PDF options for `print` with `toPdf`. Lengths are inches, as WebKit and Chromium take them.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PdfOptions {
    /// `None`: the engine's default paper. `Some((w, h))`: portrait width and height.
    pub page_size: Option<(f64, f64)>,
    /// `[top, right, bottom, left]`; `None`: the engine's default margins.
    pub margins: Option<[f64; 4]>,
    pub landscape: bool,
}

const PAPER: [(&str, f64, f64); 5] =
    [("letter", 8.5, 11.0), ("legal", 8.5, 14.0), ("tabloid", 11.0, 17.0), ("a4", 8.27, 11.69), ("a3", 11.69, 16.54)];
const PAGE_MIN_IN: f64 = 1.0;
const PAGE_MAX_IN: f64 = 100.0;
const MARGIN_MAX_IN: f64 = 10.0;

fn inches(v: &Value, what: &str, lo: f64, hi: f64) -> MiniResult<f64> {
    match v.as_f64() {
        Some(n) if n.is_finite() && (lo..=hi).contains(&n) => Ok(n),
        _ => Err(MiniError::invalid(format!("{what} must be a number of inches from {lo} to {hi}."))),
    }
}

/// `toPdf`: absent, `null` or `false` opens the print dialog; `true` or an object answers a PDF.
fn parse_pdf_options(args: &Value) -> MiniResult<Option<PdfOptions>> {
    let o = match args.get("toPdf") {
        None | Some(Value::Null) | Some(Value::Bool(false)) => return Ok(None),
        Some(Value::Bool(true)) => return Ok(Some(PdfOptions { page_size: None, margins: None, landscape: false })),
        Some(o @ Value::Object(_)) => o,
        Some(_) => return Err(MiniError::invalid("toPdf must be true or an object.")),
    };
    let page_size = match o.get("pageSize") {
        None | Some(Value::Null) => None,
        Some(Value::String(name)) => {
            let lower = name.to_ascii_lowercase();
            let (_, w, h) = PAPER.iter().find(|(n, ..)| *n == lower).ok_or_else(|| {
                let names: Vec<_> = PAPER.iter().map(|(n, ..)| *n).collect();
                MiniError::invalid(format!("pageSize must be one of {} or {{width, height}}.", names.join(", ")))
            })?;
            Some((*w, *h))
        }
        Some(Value::Object(m)) => {
            let side = |k: &str| inches(m.get(k).unwrap_or(&Value::Null), &format!("pageSize.{k}"), PAGE_MIN_IN, PAGE_MAX_IN);
            Some((side("width")?, side("height")?))
        }
        Some(_) => return Err(MiniError::invalid("pageSize must be a paper name or {width, height}.")),
    };
    let margins = match o.get("margins") {
        None | Some(Value::Null) => None,
        Some(v @ Value::Number(_)) => Some([inches(v, "margins", 0.0, MARGIN_MAX_IN)?; 4]),
        Some(Value::Object(m)) => {
            let side = |k: &str| m.get(k).map_or(Ok(0.0), |v| inches(v, &format!("margins.{k}"), 0.0, MARGIN_MAX_IN));
            Some([side("top")?, side("right")?, side("bottom")?, side("left")?])
        }
        Some(_) => return Err(MiniError::invalid("margins must be a number or {top, right, bottom, left}.")),
    };
    let landscape = opt_bool(o, "landscape")?.unwrap_or(false);
    if let (Some((w, h)), Some([t, r, b, l])) = (page_size, margins) {
        let (w, h) = if landscape { (h, w) } else { (w, h) };
        if w - l - r < PAGE_MIN_IN || h - t - b < PAGE_MIN_IN {
            return Err(MiniError::invalid("The margins leave less than an inch of the page to print on."));
        }
    }
    Ok(Some(PdfOptions { page_size, margins, landscape }))
}

fn opt_bool(args: &Value, key: &str) -> MiniResult<Option<bool>> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(*b)),
        Some(_) => Err(MiniError::invalid(format!("{key} must be true or false."))),
    }
}

fn validate_label(name: &str, v: &str) -> MiniResult<()> {
    if v.is_empty() || v.len() > 128 || v.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid(format!("{name} must be 1 to 128 printable characters.")));
    }
    Ok(())
}

/// Scheme (lowercase) of an absolute URL, if it has one.
pub fn scheme_of(url: &str) -> Option<String> {
    let (scheme, _) = url.split_once(':')?;
    if scheme.is_empty()
        || !scheme.chars().next()?.is_ascii_alphabetic()
        || !scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    {
        return None;
    }
    Some(scheme.to_ascii_lowercase())
}

/// Host part of an http(s) URL (lowercase, no port, no userinfo).
pub fn host_of(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
    let host = if let Some(stripped) = authority.strip_prefix('[') {
        stripped.split(']').next()?
    } else {
        authority.split(':').next()?
    };
    if host.is_empty() {
        None
    } else {
        Some(host.to_ascii_lowercase())
    }
}

/// URLs an app (or agent) may ask a webview to open: `http`, `https` and `about:blank`.
/// `file:`, `javascript:`, `data:` and custom schemes are refused.
pub fn validate_nav_url(url: &str) -> MiniResult<String> {
    let url = url.trim();
    if url.is_empty() {
        return Err(MiniError::invalid("url must not be empty."));
    }
    if url.len() > MAX_URL_LEN {
        return Err(MiniError::invalid("url is too long."));
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(MiniError::invalid("url must not contain spaces or control characters."));
    }
    match scheme_of(url).as_deref() {
        Some("http") | Some("https") => {
            if host_of(url).is_none() {
                return Err(MiniError::invalid("url needs a host name."));
            }
            Ok(url.to_string())
        }
        Some("about") if url.eq_ignore_ascii_case("about:blank") => Ok("about:blank".to_string()),
        _ => Err(MiniError::invalid("Only http, https and about:blank pages can be opened.")),
    }
}

/// Navigation policy for child (browser) webviews: pages may follow links to web pages and to the
/// inert schemes browsers use internally; `file:`, `javascript:` and custom schemes are blocked.
pub fn allow_child_navigation(url: &str) -> bool {
    matches!(scheme_of(url).as_deref(), Some("http") | Some("https") | Some("about") | Some("blob") | Some("data"))
}

/// Navigation policy for the main (shell) webview: the host origin, plus the inert schemes that
/// sandboxed app iframes use (`about:`, `blob:`, `data:`).
pub fn allow_shell_navigation(host_url: &str, url: &str) -> bool {
    same_origin(host_url, url) || matches!(scheme_of(url).as_deref(), Some("about") | Some("blob") | Some("data"))
}

/// True when `url` is inside `origin` (`http://127.0.0.1:7410`).
pub fn same_origin(origin: &str, url: &str) -> bool {
    let origin = origin.trim_end_matches('/');
    match url.strip_prefix(origin) {
        Some("") => true,
        Some(rest) => rest.starts_with(['/', '?', '#']),
        None => false,
    }
}

/// The host a login item's `site` names (`github.com`, `https://github.com/login`, `www.x.test`),
/// lowercased, without a leading `www.`. `None` when it names no usable host.
pub fn site_host(site: &str) -> Option<String> {
    let site = site.trim();
    if site.is_empty() || site.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let host = if site.contains("://") { host_of(site)? } else { host_of(&format!("https://{site}"))? };
    let host = host.trim_end_matches('.');
    let host = host.strip_prefix("www.").unwrap_or(host).to_string();
    // A bare label (`com`) would match every site under it.
    if host.is_empty() || !(host.contains('.') || host.contains(':') || host == "localhost") {
        return None;
    }
    Some(host)
}

/// Whether a login saved for `site` may be filled into the page at `page_url`: the page's host is
/// the item's host or a subdomain of it (`login.github.com` for `github.com`), over http(s).
pub fn login_site_matches(site: &str, page_url: &str) -> bool {
    let Some(item) = site_host(site) else { return false };
    if !matches!(scheme_of(page_url).as_deref(), Some("http") | Some("https")) {
        return false;
    }
    let Some(page) = host_of(page_url) else { return false };
    let page = page.trim_end_matches('.');
    page == item || page.ends_with(&format!(".{item}"))
}

/// URLs the shell may ask the system browser to open.
pub fn validate_external_url(url: &str) -> MiniResult<String> {
    let url = url.trim();
    if url.is_empty() || url.len() > MAX_URL_LEN || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(MiniError::invalid("That link cannot be opened."));
    }
    match scheme_of(url).as_deref() {
        Some("http") | Some("https") if host_of(url).is_some() => Ok(url.to_string()),
        _ => Err(MiniError::invalid("Only http and https links can be opened in the system browser.")),
    }
}

/// A `mailto:`, `tel:` or `sms:` link a person pressed, for the app the system keeps for it. Each of them only opens
/// something the person still has to send or confirm there. A mail link may name who it goes to and what it starts with
/// (`cc`, `bcc`, `subject`, `body`): never a file to attach, which some mail apps read from a link. A number is digits
/// with the marks numbers are written with, so never `*` or `#`, which make a phone do things.
pub fn validate_contact_url(url: &str) -> MiniResult<String> {
    let refused = || MiniError::invalid("That link cannot be opened.");
    if url.len() > MAX_URL_LEN || url.chars().any(|c| c.is_control() || c.is_whitespace() || matches!(c, '"' | '<' | '>' | '`' | '\\' | '#')) {
        return Err(refused());
    }
    let (_, rest) = url.split_once(':').ok_or_else(refused)?;
    let ok = match scheme_of(url).as_deref() {
        Some("mailto") => {
            let (to, query) = rest.split_once('?').unwrap_or((rest, ""));
            let fields = query.split('&').filter(|f| !f.is_empty());
            let known = |f: &str| matches!(f.split('=').next().unwrap_or("").to_ascii_lowercase().as_str(), "to" | "cc" | "bcc" | "subject" | "body");
            to.contains('@') && !to.starts_with(['/', '-']) && fields.into_iter().all(known)
        }
        Some("tel") | Some("sms") => {
            let number = rest.strip_prefix('+').unwrap_or(rest);
            let digits = number.chars().filter(char::is_ascii_digit).count();
            (3..=20).contains(&digits) && number.chars().all(|c| c.is_ascii_digit() || matches!(c, '-' | '.' | '(' | ')'))
        }
        _ => false,
    };
    if ok { Ok(url.to_string()) } else { Err(refused()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::ErrorCode;
    use serde_json::json;

    fn code(r: MiniResult<Op>) -> ErrorCode {
        r.unwrap_err().code
    }

    #[test]
    fn devtools_window_keeps_page_identity_and_origin() {
        let url = "http://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/AB12";
        assert_eq!(Op::parse("devtools.window", &serde_json::json!({"url": url, "pageId": "tab_1", "originWindow": "win_2", "title": "Inspect tab"})).unwrap(),
            Op::DevtoolsWindow { url: url.into(), title: "Inspect tab".into(), page_id: Some("tab_1".into()), origin_window: Some("win_2".into()) });
        assert_eq!(Op::parse("adopt", &serde_json::json!({"id": "wv_1"})).unwrap(), Op::Adopt { id: "wv_1".into(), fence: None });
        assert_eq!(Op::parse("adopt", &serde_json::json!({"id": "wv_1", "fence": 7})).unwrap(), Op::Adopt { id: "wv_1".into(), fence: Some(7) });
        for bad in [serde_json::json!(-1), serde_json::json!(1.5), serde_json::json!("7"), serde_json::json!(1u64 << 53)] {
            assert!(Op::parse("adopt", &serde_json::json!({"id": "wv_1", "fence": bad})).is_err(), "{bad} is not a fence");
        }
    }

    #[test]
    fn files_pick_parses_and_holds_prompt_is_a_known_op() {
        let op = Op::parse("files.pick", &json!({"viewInstance": "vi_1", "multiple": true, "accept": ["image/*", ".pdf"]})).unwrap();
        assert_eq!(op, Op::PickFiles { multiple: true, accept: vec!["image/*".into(), ".pdf".into()], view_instance: "vi_1".into() });
        assert_eq!(op.target_id(), None);
        assert_eq!(code(Op::parse("files.pick", &json!({"accept": []}))), ErrorCode::InvalidInput);
        assert_eq!(code(Op::parse("files.pick", &json!({"viewInstance": "vi_1", "accept": [1]}))), ErrorCode::InvalidInput);
        assert!(OPS.contains(&"files.pick") && OPS.contains(&"holdPrompt"));
        assert!(matches!(Op::parse("holdPrompt", &json!({"id": "wv_1", "requestId": "p"})).unwrap(), Op::Auto(AutoOp::Hold { .. })));
    }

    #[test]
    fn create_takes_a_project_store() {
        let b = json!({"x": 0, "y": 0, "w": 10, "h": 10});
        match Op::parse("create", &json!({"bounds": b, "viewInstance": "v", "project": "acme"})).unwrap() {
            Op::Create { store, .. } => assert_eq!(store.as_str(), "project-acme"),
            other => panic!("{other:?}"),
        }
        for bad in [json!({"project": "acme", "private": true}), json!({"project": "acme", "agent": true}), json!({"project": "../x"}), json!({"project": ""})] {
            let mut a = bad.clone();
            a["bounds"] = b.clone();
            a["viewInstance"] = json!("v");
            assert_eq!(code(Op::parse("create", &a)), ErrorCode::InvalidInput, "{bad}");
        }
        assert_eq!(Store::parse_name("project-acme").unwrap(), Store::parse_name("project-acme").unwrap());
        assert_ne!(Store::parse_name("project-acme").unwrap(), Store::parse_name("project-beta").unwrap());
        assert!(matches!(Op::parse("clearStore", &json!({"store": "project-acme"})).unwrap(), Op::ClearStore { .. }));
        for s in ["personal", "agent", "private", "project-"] {
            assert_eq!(code(Op::parse("clearStore", &json!({"store": s}))), ErrorCode::InvalidInput, "{s}");
        }
        assert!(OPS.contains(&"clearStore"));
    }

    #[test]
    fn create_parses_with_defaults() {
        let op = Op::parse(
            "create",
            &json!({"url": "https://example.com/a?b=1", "bounds": {"x": 10, "y": 20.5, "w": 300, "h": 200}, "viewInstance": "vi_1"}),
        )
        .unwrap();
        assert_eq!(
            op,
            Op::Create {
                url: "https://example.com/a?b=1".into(),
                bounds: Bounds { x: 10.0, y: 20.5, w: 300.0, h: 200.0 },
                store: Store::Personal,
                view_instance: "vi_1".into(),
                visible: true,
                third_party: None,
                start_ground: None,
                start_hold: vec![],
                stay_out: None,
                page_menu: false,
                popups: false,
                popup: None
            }
        );
    }

    #[test]
    fn create_without_url_opens_blank_and_picks_the_store() {
        let b = json!({"x": 0, "y": 0, "w": 1, "h": 1});
        match Op::parse("create", &json!({"bounds": b, "viewInstance": "v", "agent": true})).unwrap() {
            Op::Create { url, store, .. } => {
                assert_eq!(url, "about:blank");
                assert_eq!(store, Store::Agent);
            }
            other => panic!("{other:?}"),
        }
        match Op::parse("create", &json!({"bounds": b, "viewInstance": "v", "private": true})).unwrap() {
            Op::Create { store, .. } => assert_eq!(store, Store::Private),
            other => panic!("{other:?}"),
        }
        assert_eq!(code(Op::parse("create", &json!({"bounds": b, "viewInstance": "v", "private": true, "agent": true}))), ErrorCode::InvalidInput);
    }

    #[test]
    fn create_requires_bounds_and_instance() {
        assert_eq!(code(Op::parse("create", &json!({"viewInstance": "v"}))), ErrorCode::InvalidInput);
        assert_eq!(code(Op::parse("create", &json!({"bounds": {"x":0,"y":0,"w":1,"h":1}}))), ErrorCode::InvalidInput);
        assert_eq!(code(Op::parse("create", &json!({"bounds": {"x":0,"y":0,"w":1}, "viewInstance": "v"}))), ErrorCode::InvalidInput);
        assert_eq!(code(Op::parse("create", &json!({"bounds": {"x":"0","y":0,"w":1,"h":1}, "viewInstance": "v"}))), ErrorCode::InvalidInput);
        assert_eq!(code(Op::parse("create", &json!({"bounds": {"x":0,"y":0,"w":1,"h":1}, "viewInstance": ""}))), ErrorCode::InvalidInput);
        assert_eq!(code(Op::parse("create", &json!([]))), ErrorCode::InvalidInput);
    }

    #[test]
    fn bounds_are_clamped_and_converted() {
        let b = Bounds::parse(&json!({"x": -5, "y": 1e12, "width": -10, "height": 50.4})).unwrap();
        assert_eq!(b, Bounds { x: -5.0, y: MAX_COORD, w: 0.0, h: 50.4 });
        assert_eq!(b.to_px(), (-5, 100_000, 1, 50));
        let rect = Bounds { x: 12.0, y: 34.0, w: 560.0, h: 78.0 }.to_rect();
        assert_eq!(rect.position.to_logical::<f64>(2.0), wry::dpi::LogicalPosition::new(12.0, 34.0));
        assert_eq!(rect.size.to_logical::<f64>(2.0), wry::dpi::LogicalSize::new(560.0, 78.0));
    }

    #[test]
    fn set_bounds_radius_is_optional_validated_and_capped() {
        let b = json!({"x":0,"y":0,"w":1,"h":1});
        let radius = |extra: Value| match Op::parse("setBounds", &extra).unwrap() {
            Op::SetBounds { radius, .. } => radius,
            other => panic!("{other:?}"),
        };
        assert_eq!(radius(json!({"id": "p", "bounds": b})), 0.0);
        assert_eq!(radius(json!({"id": "p", "bounds": b, "radius": null})), 0.0);
        assert_eq!(radius(json!({"id": "p", "bounds": b, "radius": 12})), 12.0);
        assert_eq!(radius(json!({"id": "p", "bounds": b, "radius": 7.5})), 7.5);
        assert_eq!(radius(json!({"id": "p", "bounds": b, "radius": -4})), 0.0);
        assert_eq!(radius(json!({"id": "p", "bounds": b, "radius": 1e12})), crate::glass::MAX_RADIUS);
        for bad in [json!("12"), json!(true), json!([1]), json!({})] {
            assert_eq!(code(Op::parse("setBounds", &json!({"id": "p", "bounds": b, "radius": bad}))), ErrorCode::InvalidInput);
        }
    }

    #[test]
    fn urls_are_restricted_to_web_pages() {
        for ok in ["https://example.com", "http://localhost:3000/x?y#z", "HTTPS://Example.com", "about:blank", "ABOUT:BLANK"] {
            assert!(validate_nav_url(ok).is_ok(), "{ok}");
        }
        for bad in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,hi",
            "ftp://example.com",
            "about:config",
            "https://",
            "example.com",
            "",
            "https://exa mple.com",
            "https://example.com/\n",
        ] {
            let r = validate_nav_url(bad);
            // a trailing newline is trimmed, so only the others must fail
            if bad == "https://example.com/\n" {
                assert!(r.is_ok());
            } else {
                assert!(r.is_err(), "{bad}");
            }
        }
        assert_eq!(code(Op::parse("navigate", &json!({"id": "wv_1", "url": "file:///x"}))), ErrorCode::InvalidInput);
    }

    #[test]
    fn host_and_scheme_helpers() {
        assert_eq!(host_of("https://user:pw@Example.COM:8443/p"), Some("example.com".into()));
        assert_eq!(host_of("http://[::1]:80/"), Some("::1".into()));
        assert_eq!(host_of("about:blank"), None);
        assert_eq!(scheme_of("HTTP://x"), Some("http".into()));
        assert_eq!(scheme_of("not a url"), None);
        assert_eq!(scheme_of("1http://x"), None);
    }

    #[test]
    fn navigation_policies() {
        assert!(allow_child_navigation("https://a.example/x"));
        assert!(allow_child_navigation("about:blank"));
        assert!(!allow_child_navigation("file:///etc/passwd"));
        assert!(!allow_child_navigation("javascript:alert(1)"));
        assert!(!allow_child_navigation("mini://x"));

        let host = "http://127.0.0.1:7410";
        assert!(allow_shell_navigation(host, "http://127.0.0.1:7410/"));
        assert!(allow_shell_navigation(host, "http://127.0.0.1:7410/apps/a/1/ui/index.html?view=main"));
        assert!(allow_shell_navigation(host, "about:blank"));
        assert!(allow_shell_navigation(host, "blob:null/abc"));
        // another port or a look-alike host is a different origin
        assert!(!allow_shell_navigation(host, "http://127.0.0.1:74100/"));
        assert!(!allow_shell_navigation(host, "http://127.0.0.1:7410.evil.example/"));
        assert!(!allow_shell_navigation(host, "https://example.com/"));
    }

    #[test]
    fn external_urls_are_http_only() {
        assert!(validate_external_url("https://example.com/a").is_ok());
        assert!(validate_external_url("http://example.com").is_ok());
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "mailto:a@b.c", "smb://x/y", "https://", "-a https://x", "https://a b", ""] {
            assert!(validate_external_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn contact_links_name_a_person_and_nothing_else() {
        for good in ["mailto:asha@example.com", "MAILTO:asha@example.com", "mailto:a@example.com,b@example.com?subject=Hi%20there&body=x&cc=c@example.com", "tel:+919876555501", "tel:020-7946-0958", "sms:+15555550132"] {
            assert_eq!(validate_contact_url(good).unwrap(), good);
        }
        for bad in [
            "mailto:", "mailto:asha", "mailto:?to=a@example.com", "mailto://a@example.com", "mailto:-a@example.com", "mailto:a@example.com?attach=/etc/passwd", "mailto:a@example.com?subject=x&Attachment=y",
            "mailto:a b@example.com", " mailto:a@example.com", "mailto:a@example.com\n", "tel:", "tel:12", "tel:*21*5551234", "tel:%2A21%23", "tel:#31#5551234", "tel:+1555;ext=2", "tel:123456789012345678901",
            "sms:+15555550132?body=x", "sms:12345&body=x", "facetime:a@example.com", "https://example.com", "file:///etc/passwd", "javascript:alert(1)", "",
        ] {
            assert!(validate_contact_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn eval_find_zoom_fill_validation() {
        assert_eq!(code(Op::parse("eval", &json!({"id": "w", "script": "   "}))), ErrorCode::InvalidInput);
        assert_eq!(code(Op::parse("eval", &json!({"id": "w"}))), ErrorCode::InvalidInput);
        let too_long = "x".repeat(MAX_SCRIPT_LEN + 1);
        assert_eq!(code(Op::parse("eval", &json!({"id": "w", "script": too_long}))), ErrorCode::InvalidInput);
        assert!(matches!(Op::parse("eval", &json!({"id": "w", "script": "document.title"})).unwrap(), Op::Eval { .. }));

        assert_eq!(code(Op::parse("find", &json!({"id": "w", "text": ""}))), ErrorCode::InvalidInput);
        match Op::parse("find", &json!({"id": "w", "text": "needle", "backwards": true})).unwrap() {
            Op::Find { backwards, .. } => assert!(backwards),
            other => panic!("{other:?}"),
        }

        match Op::parse("zoom", &json!({"id": "w", "factor": 100})).unwrap() {
            Op::Zoom { factor, .. } => assert_eq!(factor, MAX_ZOOM),
            other => panic!("{other:?}"),
        }
        match Op::parse("zoom", &json!({"id": "w", "factor": 0.01})).unwrap() {
            Op::Zoom { factor, .. } => assert_eq!(factor, MIN_ZOOM),
            other => panic!("{other:?}"),
        }
        assert_eq!(code(Op::parse("zoom", &json!({"id": "w", "factor": "2"}))), ErrorCode::InvalidInput);

        let fill = Op::parse("fillCredentials", &json!({"id": "w", "username": "me", "password": "hunter2", "appId": "dev.mini.browser", "site": "example.com"})).unwrap();
        let shown = format!("{fill:?}");
        assert!(!shown.contains("hunter2"), "{shown}");
        assert!(!shown.contains("\"me\""), "{shown}");
        assert_eq!(code(Op::parse("fillCredentials", &json!({"id": "w", "username": "me", "appId": "a"}))), ErrorCode::InvalidInput);
        // the login's site is required
        assert_eq!(code(Op::parse("fillCredentials", &json!({"id": "w", "username": "me", "password": "p", "appId": "a"}))), ErrorCode::InvalidInput);
    }

    #[test]
    fn logins_fill_only_on_their_site() {
        for (site, page) in [
            ("github.com", "https://github.com/login"),
            ("https://github.com/login", "https://github.com/session"),
            ("github.com", "https://gist.github.com/"),
            ("www.github.com", "https://github.com/"),
            ("GitHub.com", "https://GITHUB.com./x"),
            ("localhost:8080", "http://localhost:8080/login"),
        ] {
            assert!(login_site_matches(site, page), "{site} on {page}");
        }
        for (site, page) in [
            ("github.com", "https://evil.example/login"),
            ("github.com", "https://github.com.evil.example/"),
            ("github.com", "https://notgithub.com/"),
            ("gist.github.com", "https://github.com/"),
            ("github.com", "https://user@evil.example/?github.com"),
            ("github.com", "file:///github.com"),
            ("com", "https://github.com/"),
            ("", "https://github.com/"),
        ] {
            assert!(!login_site_matches(site, page), "{site} on {page}");
        }
    }

    #[test]
    fn unknown_op_and_target_ids() {
        assert_eq!(code(Op::parse("nope", &json!({}))), ErrorCode::NotFound);
        assert_eq!(Op::parse("close", &json!({"id": "wv_1"})).unwrap().target_id(), Some("wv_1"));
        assert_eq!(Op::parse("list", &json!(null)).unwrap().target_id(), None);
        assert_eq!(code(Op::parse("close", &json!({}))), ErrorCode::InvalidInput);
        assert_eq!(code(Op::parse("close", &json!({"id": 5}))), ErrorCode::InvalidInput);
        assert!(matches!(Op::parse("closeAll", &json!({"viewInstance": "v1"})).unwrap(), Op::CloseAll { view_instance: Some(_) }));
        assert!(matches!(Op::parse("closeAll", &json!({})).unwrap(), Op::CloseAll { view_instance: None }));
        assert_eq!(
            Op::parse("capture", &json!({"id": "wv_2"})).unwrap(),
            Op::Capture { id: "wv_2".into(), area: CaptureArea::Viewport, format: ImageFormat::Png, quality: 80 }
        );
        assert_eq!(Op::parse("capture", &json!({"id": "wv_2"})).unwrap().target_id(), Some("wv_2"));
        assert_eq!(code(Op::parse("capture", &json!({}))), ErrorCode::InvalidInput);
    }

    #[test]
    fn create_says_who_draws_the_right_click_menu() {
        let with = |v: Value| Op::parse("create", &json!({"bounds": {"x": 0, "y": 0, "w": 1, "h": 1}, "viewInstance": "v", "pageMenu": v}));
        assert!(matches!(with(json!(true)).unwrap(), Op::Create { page_menu: true, .. }));
        assert!(matches!(with(json!(null)).unwrap(), Op::Create { page_menu: false, .. }));
        assert_eq!(with(json!("yes")).unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn create_takes_the_page_of_a_window_that_another_page_opened() {
        let with = |v: Value| Op::parse("create", &json!({"bounds": {"x": 0, "y": 0, "w": 1, "h": 1}, "viewInstance": "v", "popups": true, "popup": v}));
        assert!(matches!(with(json!("wv_9")).unwrap(), Op::Create { popups: true, popup: Some(id), .. } if id == "wv_9"));
        assert!(matches!(with(json!(null)).unwrap(), Op::Create { popup: None, .. }));
        for bad in [json!(9), json!("")] {
            assert_eq!(with(bad.clone()).unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
        }
    }

    #[test]
    fn create_takes_a_start_ground_that_is_one_plain_colour() {
        let with = |extra: Value| {
            let mut a = json!({"url": "https://a.test", "bounds": {"x": 0, "y": 0, "w": 10, "h": 10}, "viewInstance": "v"});
            for (k, v) in extra.as_object().unwrap() {
                a[k] = v.clone();
            }
            Op::parse("create", &a)
        };
        assert!(matches!(with(json!({})).unwrap(), Op::Create { start_ground: None, .. }));
        assert!(matches!(with(json!({"startGround": "#18181B"})).unwrap(), Op::Create { start_ground: Some(c), .. } if c == "#18181b"));
        for bad in [json!("red"), json!("#fff"), json!("#18181b;}*{x:y"), json!("#18181g"), json!(4), json!("")] {
            assert_eq!(with(json!({"startGround": bad})).unwrap_err().code, ErrorCode::InvalidInput);
        }
        // What an agent sees is the site, and a private tab carries nothing of the person's.
        for whose in ["agent", "private"] {
            assert!(with(json!({"startGround": "#18181b", whose: true})).is_err());
        }
    }

    #[test]
    fn create_takes_a_stay_out_and_refuses_one_it_does_not_understand() {
        let with = |v: serde_json::Value| Op::parse("create", &json!({"bounds": {"x": 0, "y": 0, "w": 10, "h": 10}, "viewInstance": "v", "private": true, "stayOut": v}));
        assert!(matches!(with(json!(null)).unwrap(), Op::Create { stay_out: None, .. }));
        assert!(matches!(with(json!({"ownNetwork": true})).unwrap(), Op::Create { stay_out: Some(s), .. } if s.refuses("http://192.168.1.1/").is_some() && s.refuses("https://a.example/").is_none()));
        assert!(with(json!({"ownNetwork": 1})).is_err());
    }

    #[test]
    fn create_takes_a_start_hold_of_plain_host_names() {
        let with = |hold: Value, whose: &str| {
            let mut a = json!({"bounds": {"x": 0, "y": 0, "w": 10, "h": 10}, "viewInstance": "v", "startHold": hold});
            if !whose.is_empty() {
                a[whose] = json!(true);
            }
            Op::parse("create", &a)
        };
        assert!(matches!(with(json!(null), "").unwrap(), Op::Create { start_hold, .. } if start_hold.is_empty()));
        assert!(matches!(with(json!(["news.example", "localhost:8080"]), "").unwrap(), Op::Create { start_hold, .. } if start_hold == ["news.example", "localhost:8080"]));
        for bad in [json!("news.example"), json!(["News.example"]), json!([""]), json!(["a\"];x"]), json!([4]), json!(vec!["a.b"; 201])] {
            assert_eq!(with(bad, "").unwrap_err().code, ErrorCode::InvalidInput);
        }
        for whose in ["agent", "private"] {
            assert!(with(json!(["news.example"]), whose).is_err());
        }
    }

    #[test]
    fn create_takes_a_third_party_cookie_policy() {
        let base = json!({"bounds": {"x": 0, "y": 0, "w": 10, "h": 10}, "viewInstance": "v1"});
        let with = |extra: Value| {
            let mut v = base.clone();
            v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            Op::parse("create", &v)
        };
        assert!(matches!(with(json!({})).unwrap(), Op::Create { third_party: None, .. }));
        assert!(matches!(with(json!({"thirdPartyCookies": "block"})).unwrap(), Op::Create { third_party: Some(CookiePolicy::Block), .. }));
        assert!(matches!(with(json!({"thirdPartyCookies": "allow"})).unwrap(), Op::Create { third_party: Some(CookiePolicy::Allow), .. }));
        assert_eq!(code(with(json!({"thirdPartyCookies": "sometimes"}))), ErrorCode::InvalidInput);
    }

    #[test]
    fn print_opens_the_dialog_or_makes_a_pdf() {
        let pdf = |a: Value| match Op::parse("print", &a).unwrap() { Op::Print { pdf, .. } => pdf, other => panic!("{other:?}") };
        assert_eq!(pdf(json!({"id": "wv_2"})), None);
        assert_eq!(pdf(json!({"id": "wv_2", "toPdf": false})), None);
        let plain = pdf(json!({"id": "wv_2", "toPdf": true})).unwrap();
        assert_eq!(plain, PdfOptions { page_size: None, margins: None, landscape: false });
        let a4 = pdf(json!({"id": "wv_2", "toPdf": {"pageSize": "A4", "margins": 0.5, "landscape": true}})).unwrap();
        assert_eq!(a4, PdfOptions { page_size: Some((8.27, 11.69)), margins: Some([0.5; 4]), landscape: true });
        let custom = pdf(json!({"id": "wv_2", "toPdf": {"pageSize": {"width": 4, "height": 6}, "margins": {"top": 1}}})).unwrap();
        assert_eq!(custom.page_size, Some((4.0, 6.0)));
        assert_eq!(custom.margins, Some([1.0, 0.0, 0.0, 0.0]));
        for bad in [
            json!({"id": "wv_2", "toPdf": "yes"}),
            json!({"id": "wv_2", "toPdf": {"pageSize": "B5"}}),
            json!({"id": "wv_2", "toPdf": {"pageSize": {"width": 0.2, "height": 6}}}),
            json!({"id": "wv_2", "toPdf": {"margins": -1}}),
            json!({"id": "wv_2", "toPdf": {"pageSize": {"width": 4, "height": 6}, "margins": 2}}),
            json!({"id": "wv_2", "toPdf": {"landscape": "yes"}}),
            json!({"toPdf": true}),
        ] {
            assert!(Op::parse("print", &bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_download_is_cancelled_by_its_own_id_whether_or_not_its_page_is_open() {
        let op = Op::parse("cancelDownload", &json!({"id": "wv_2", "downloadId": "dl_1"})).unwrap();
        assert_eq!(op, Op::CancelDownload { id: "wv_2".into(), download: "dl_1".into() });
        assert_eq!(op.target_id(), None, "a closed page would be refused");
        for wrong in [json!({"id": "wv_2"}), json!({"id": "wv_2", "downloadId": ""}), json!({"id": "wv_2", "downloadId": "a b"}), json!({"downloadId": "dl_1"})] {
            assert_eq!(code(Op::parse("cancelDownload", &wrong)), ErrorCode::InvalidInput, "{wrong}");
        }
        assert_eq!(OPS.contains(&"cancelDownload"), cfg!(target_os = "linux"), "an engine that can't stop one says so");
    }

    #[test]
    fn capture_takes_an_area_and_a_format() {
        let rect = Op::parse("capture", &json!({"id": "wv_2", "area": {"x": 1, "y": 2, "w": 30, "h": 40}, "format": "jpeg", "quality": 55})).unwrap();
        assert_eq!(rect, Op::Capture { id: "wv_2".into(), area: CaptureArea::Rect(Bounds { x: 1.0, y: 2.0, w: 30.0, h: 40.0 }), format: ImageFormat::Jpeg, quality: 55 });
        assert!(matches!(Op::parse("capture", &json!({"id": "wv_2", "area": "fullPage"})).unwrap(), Op::Capture { area: CaptureArea::FullPage, .. }));
        assert!(matches!(Op::parse("capture", &json!({"id": "wv_2", "area": {"ref": "abcde-3"}})).unwrap(), Op::Capture { area: CaptureArea::Ref(_), .. }));
        assert_eq!(code(Op::parse("capture", &json!({"id": "wv_2", "area": "everything"}))), ErrorCode::InvalidInput);
        assert_eq!(code(Op::parse("capture", &json!({"id": "wv_2", "format": "gif"}))), ErrorCode::InvalidInput);
    }

    #[test]
    fn every_listed_op_parses_its_name() {
        // OPS and Op::parse must stay in step: no listed op may be reported as unknown.
        for op in OPS {
            let r = Op::parse(op, &json!({}));
            if let Err(e) = r {
                assert_ne!(e.code, ErrorCode::NotFound, "{op} is listed but not parsed");
            }
        }
    }
}
