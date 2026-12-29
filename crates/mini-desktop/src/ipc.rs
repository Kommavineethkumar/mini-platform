//! Small native requests from the shell (`window.ipc.postMessage(JSON.stringify(msg))`).

use crate::autostate::{PageKey, MAX_PAGE_KEY_CODE, MAX_PAGE_KEY_NAME};
use crate::glass::{GlassIpc, GlassPanel, Reflection, MAX_COORD, MAX_PANELS};
use crate::occlusion::{OverlayBox, Rect, Region};
use crate::ops::validate_external_url;
use crate::registry::{WindowInfo, MAIN_WINDOW};
use crate::window_state::EnvironmentId;
use mini_contract::{MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};

const MAX_BODY: usize = 8 * 1024;
/// The largest view transfer (one view, as JSON text) a `runtime.send` may carry, and how many views at once
/// (three columns and the dock). The shell uses the same limits.
pub const MAX_TRANSFER_JSON: usize = 8000;
pub const MAX_TRANSFER_VIEWS: usize = 4;
/// `runtime.send`, `glass` and `glance` alone may be larger than [`MAX_BODY`]: they carry up to [`MAX_TRANSFER_VIEWS`] transfers,
/// [`crate::glass::MAX_PANELS`] panels, or a glance model with the conversation held in the menu bar.
const MAX_RUNTIME_BODY: usize = MAX_TRANSFER_VIEWS * MAX_TRANSFER_JSON + 1024;
/// A `glance.act` with what the person said in the menu bar window (`act.said`, `GLANCE_CLIP_B64` in ui/shell/src/state/glanceModel.ts) may
/// be this long. So may one that asks Mini's agent something: it may carry what the person copied (`act.files`, base64; the shell keeps them
/// under `GLANCE_FILES_B64` in ui/shell/src/state/glanceFiles.ts). Nothing else may be this long.
const MAX_ASK_BODY: usize = 2 * 1024 * 1024;
/// How such a message starts, as the shell writes it: a longer message that starts any other way is refused unread.
const ASK_START: &str = r#"{"type":"glance.act","#;
/// The envelope holds the message as a JSON string, so every quote in it is escaped; base64 has none.
const MAX_ENVELOPE: usize = MAX_ASK_BODY + 2 * MAX_RUNTIME_BODY + 256;
const MAX_REASON: usize = 200;
/// How wide a `stage` strip or a `grow` step may be asked for (the window code clamps further).
const MAX_STEP: f64 = 16_000.0;
/// The largest `params` (as JSON text) a window request may carry: they travel in the new window's URL.
pub const MAX_WINDOW_PARAMS: usize = 6 * 1024;
const MAX_TITLE: usize = 200;
const MAX_LOG_TEXT: usize = 1000;

/// The longest answer text relayed back to a glance presenter.
const MAX_GLANCE_MESSAGE: usize = 200;
/// The longest id a presenter may give one press (it only pairs the answer with the press).
const MAX_GLANCE_ID: usize = 64;

fn glance_id(v: &Value) -> MiniResult<String> {
    v.get("id").and_then(|x| x.as_str()).filter(|s| s.len() <= MAX_GLANCE_ID && is_id(s, false)).map(str::to_string).ok_or_else(|| MiniError::invalid("id is required."))
}

fn is_id(s: &str, allow_slash: bool) -> bool {
    let mut chars = s.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && s.len() <= 128
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') || (allow_slash && c == '/'))
}

/// A native App menu item's id: an id that may also hold `:`, because the shell names the item for an app action
/// `action:<action id>` (`ui/shell/src/state/nativeAppMenu.ts`). The menu hands the id back by its tag, never as a
/// selector or a script, and `app_menu_command_script` quotes it as a JSON string.
fn is_menu_item_id(s: &str) -> bool {
    let mut chars = s.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphanumeric()) && s.len() <= 160 && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':'))
}

fn parse_window_request(v: &Value) -> MiniResult<WindowRequest> {
    let app_id = v.get("appId").and_then(|x| x.as_str()).filter(|x| is_id(x, false)).ok_or_else(|| MiniError::invalid("appId is not a valid app id."))?;
    let view_id = v.get("viewId").and_then(|x| x.as_str()).filter(|x| is_id(x, false)).ok_or_else(|| MiniError::invalid("viewId is not a valid view id."))?;
    let nonce = parse_nonce(v)?;
    let params = match v.get("params") {
        None | Some(Value::Null) => None,
        Some(p) => {
            if p.to_string().len() > MAX_WINDOW_PARAMS {
                return Err(MiniError::invalid("The view's parameters are too large for a new window."));
            }
            Some(p.clone())
        }
    };
    let title: String = v.get("title").and_then(|x| x.as_str()).unwrap_or("").chars().filter(|c| !c.is_control()).take(MAX_TITLE).collect();
    let title = if title.trim().is_empty() { app_id.to_string() } else { title };
    let new_instance = match v.get("newInstance") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err(MiniError::invalid("newInstance must be a boolean.")),
    };
    let instance = match v.get("instance") {
        None | Some(Value::Null) => None,
        Some(x) => Some(
            x.as_str()
                .filter(|s| is_id(s, false))
                .ok_or_else(|| MiniError::invalid("instance is not a valid view instance."))?
                .to_string(),
        ),
    };
    Ok(WindowRequest { app_id: app_id.to_string(), view_id: view_id.to_string(), params, title, nonce, new_instance, instance })
}

fn parse_nonce(v: &Value) -> MiniResult<String> {
    v.get("nonce")
        .and_then(|x| x.as_str())
        .filter(|x| !x.is_empty() && x.len() <= 64 && x.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-')))
        .map(str::to_string)
        .ok_or_else(|| MiniError::invalid("nonce must be 1 to 64 letters, digits, _ or -."))
}

/// `main` or a pop-out's id (`win_N`), as the desktop makes them.
pub fn is_window_id(s: &str) -> bool {
    s == MAIN_WINDOW || s.strip_prefix("win_").is_some_and(|n| !n.is_empty() && n.len() <= 12 && n.bytes().all(|b| b.is_ascii_digit()))
}

/// A view instance as the shell names it (`v_lz3k9a1x2b`, `pop_win_2.v_abc`): the same rule the webview capability applies to `viewInstance`.
fn parse_instance_id(v: &Value, key: &str) -> MiniResult<String> {
    match v.get(key).and_then(|x| x.as_str()) {
        Some(s) if !s.is_empty() && s.len() <= 128 && !s.chars().any(char::is_control) => Ok(s.to_string()),
        _ => Err(MiniError::invalid(format!("{key} must be 1 to 128 printable characters."))),
    }
}

fn parse_app_id(v: &Value, key: &str) -> MiniResult<String> {
    match v.get(key).and_then(|x| x.as_str()) {
        Some(s) if (1..=128).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-')) => Ok(s.to_string()),
        _ => Err(MiniError::invalid(format!("{key} is not an app id."))),
    }
}

/// The longest sidebar row id (the host refuses a longer one).
const MAX_ROW_ID: usize = 200;

fn parse_window_id(v: &Value, key: &str) -> MiniResult<String> {
    v.get(key).and_then(|x| x.as_str()).filter(|x| is_window_id(x)).map(str::to_string).ok_or_else(|| MiniError::invalid(format!("{key} is not a window id.")))
}

fn parse_edge(v: &Value, default: Option<AbsorbEdge>) -> MiniResult<AbsorbEdge> {
    match v.get("edge") {
        None | Some(Value::Null) => default.ok_or_else(|| MiniError::invalid("edge must be left, right, dock, side, top or auto.")),
        Some(e) => match e.as_str() {
            Some("left") => Ok(AbsorbEdge::Left),
            Some("right") => Ok(AbsorbEdge::Right),
            Some("dock") => Ok(AbsorbEdge::Dock),
            Some("side") => Ok(AbsorbEdge::Side),
            Some("top") => Ok(AbsorbEdge::Top),
            Some("auto") => Ok(AbsorbEdge::Auto),
            _ => Err(MiniError::invalid("edge must be left, right, dock, side, top or auto.")),
        },
    }
}

fn parse_view_info(v: &Value) -> MiniResult<WindowInfo> {
    let app_id = v.get("appId").and_then(|x| x.as_str()).filter(|x| is_id(x, false)).ok_or_else(|| MiniError::invalid("appId is not a valid app id."))?;
    let view_id = v.get("viewId").and_then(|x| x.as_str()).filter(|x| is_id(x, false)).ok_or_else(|| MiniError::invalid("viewId is not a valid view id."))?;
    Ok(WindowInfo { app_id: app_id.to_string(), view_id: view_id.to_string() })
}

fn clean_text(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(MAX_TITLE).collect()
}

/// One view on its way to another window: `{appId, viewId, params?, size?, handoff?: {title?, subtitle?}}`. Only these
/// fields cross; anything else in the message is dropped.
fn parse_view_transfer(v: &Value) -> MiniResult<Value> {
    if !v.is_object() {
        return Err(MiniError::invalid("Each view must be an object."));
    }
    let info = parse_view_info(v)?;
    let mut out = Map::new();
    out.insert("appId".into(), Value::String(info.app_id));
    out.insert("viewId".into(), Value::String(info.view_id));
    match v.get("params") {
        None | Some(Value::Null) => {}
        Some(p) => {
            out.insert("params".into(), p.clone());
        }
    }
    match v.get("size") {
        None | Some(Value::Null) => {}
        Some(n) => {
            let n = n.as_f64().filter(|n| n.is_finite() && *n > 0.0 && *n <= MAX_STEP).ok_or_else(|| MiniError::invalid("size must be a positive number."))?;
            out.insert("size".into(), serde_json::json!(n));
        }
    }
    match v.get("handoff") {
        None | Some(Value::Null) => {}
        Some(Value::Object(h)) => {
            let mut handoff = Map::new();
            for key in ["title", "subtitle"] {
                match h.get(key) {
                    None | Some(Value::Null) => {}
                    Some(Value::String(t)) => {
                        handoff.insert(key.into(), Value::String(clean_text(t)));
                    }
                    Some(_) => return Err(MiniError::invalid(format!("handoff.{key} must be text."))),
                }
            }
            out.insert("handoff".into(), Value::Object(handoff));
        }
        Some(_) => return Err(MiniError::invalid("handoff must be an object.")),
    }
    let out = Value::Object(out);
    if out.to_string().len() > MAX_TRANSFER_JSON {
        return Err(MiniError::invalid("That view carries too much to move to another window."));
    }
    Ok(out)
}

fn parse_runtime_send(v: &Value) -> MiniResult<RuntimeSend> {
    let to = parse_window_id(v, "to")?;
    let edge = parse_edge(v, None)?;
    let nonce = parse_nonce(v)?;
    let list = v.get("views").and_then(|x| x.as_array()).filter(|l| !l.is_empty() && l.len() <= MAX_TRANSFER_VIEWS).ok_or_else(|| MiniError::invalid(format!("views must hold 1 to {MAX_TRANSFER_VIEWS} views.")))?;
    let views = list.iter().map(parse_view_transfer).collect::<MiniResult<Vec<Value>>>()?;
    let close_source = match v.get("closeSource") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err(MiniError::invalid("closeSource must be true or false.")),
    };
    Ok(RuntimeSend { to, edge, nonce, views, close_source })
}

fn parse_runtime_absorbed(v: &Value) -> MiniResult<ShellIpc> {
    let nonce = parse_nonce(v)?;
    let list = v.get("accepted").and_then(|x| x.as_array()).filter(|l| l.len() <= MAX_TRANSFER_VIEWS).ok_or_else(|| MiniError::invalid("accepted must be a list of view indexes."))?;
    let mut accepted: Vec<usize> = Vec::with_capacity(list.len());
    for i in list {
        let i = i.as_u64().filter(|i| (*i as usize) < MAX_TRANSFER_VIEWS).ok_or_else(|| MiniError::invalid("accepted must be a list of view indexes."))? as usize;
        if !accepted.contains(&i) {
            accepted.push(i);
        }
    }
    accepted.sort_unstable();
    let reason = match v.get("reason") {
        None | Some(Value::Null) => None,
        Some(Value::String(t)) => Some(t.chars().filter(|c| !c.is_control()).take(MAX_REASON).collect()),
        Some(_) => return Err(MiniError::invalid("reason must be text.")),
    };
    Ok(ShellIpc::RuntimeAbsorbed { nonce, accepted, reason })
}

/// A new runtime id: `rt_` and 10 base-36 characters.
pub fn new_runtime_id() -> String {
    let hex = new_nonce();
    let mut n = u64::from_str_radix(&hex[..16], 16).unwrap_or(0);
    let mut out = [b'0'; 10];
    for slot in out.iter_mut().rev() {
        let d = (n % 36) as u8;
        *slot = if d < 10 { b'0' + d } else { b'a' + d - 10 };
        n /= 36;
    }
    format!("rt_{}", String::from_utf8_lossy(&out))
}

/// Percent-encode everything but the RFC 3986 unreserved characters.
pub fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// The shell address a pop-out window loads: `<host>/?pop=<app>%2F<view>[&params=<json>]` (the shell's
/// `popMode`). The token is never in it; the desktop injects that.
pub fn pop_url(host_url: &str, req: &WindowRequest) -> String {
    let mut url = format!("{}/?pop={}%2F{}", host_url.trim_end_matches('/'), percent_encode(&req.app_id), percent_encode(&req.view_id));
    if let Some(p) = &req.params {
        url.push_str("&params=");
        url.push_str(&percent_encode(&p.to_string()));
    }
    url
}

/// The shell address loaded by the standalone floating command palette (`paletteMode`).
pub fn palette_url(host_url: &str) -> String {
    format!("{}/?palette=1", host_url.trim_end_matches('/'))
}

/// The shell address loaded by the menu bar extra popover (`menubarMode`).
pub fn menubar_url(host_url: &str) -> String {
    format!("{}/?menubar=1", host_url.trim_end_matches('/'))
}

/// The shell address loaded by the live card's own window (`?livecard=1`).
pub fn livecard_url(host_url: &str) -> String {
    format!("{}/?livecard=1", host_url.trim_end_matches('/'))
}

/// The shell address loaded by the notch island window (`?island=1`).
pub fn island_url(host_url: &str) -> String {
    format!("{}/?island=1", host_url.trim_end_matches('/'))
}

#[derive(Debug, Clone, PartialEq)]
pub enum WindowOp {
    Minimize,
    /// Toggle maximized (the caption's Maximize button).
    Zoom,
    /// A double click on the title-bar drag area: what the OS setting asks for (macOS: "Double-click a window's title
    /// bar to" — zoom, minimize or nothing); elsewhere, the maximize toggle.
    TitleDoubleClick,
    /// The main window: quit. A pop-out: close just that window (and its view).
    Close,
    /// An app in this window holds changes that are not saved, or none does any more ([`crate::unsaved`]).
    Unsaved(bool),
    StartDrag,
    /// The page has put its first frame on screen (the boot stand-in or the shell): the main window, built hidden, may show.
    FirstPaint,
    /// A pop-out only: close it and open its view again in the main window.
    MoveBack,
    /// The native window title follows the view's title: a pop-out's everywhere, the main window's on Linux.
    Title(String),
    /// Follow the shell's theme (macOS: the window's `NSAppearance`, so vibrancy and the traffic lights match).
    Appearance(Appearance),
    /// Keep the window's glass while the system's Reduce Transparency is on (`true`: the person chose "Off" for
    /// Reduce transparency in Settings), or follow the system again. macOS only; nothing elsewhere.
    ForceGlass(bool),
    /// The main window's ground: the scheme and the stage colour the shell paints, kept for the next start's first frame.
    Ground(crate::window_state::Ground),
    /// Windows: save the backdrop for the next start (`Some`), or just ask what it is (`None`). Either way the
    /// host answers with `window.__MINI_SHELL__.backdrop(...)`. Ignored elsewhere.
    Backdrop(Option<crate::window_state::Backdrop>),
    /// The main window: Unfold's switch, the motion setting and the theme's warm colour, kept for the next start's
    /// opening (unfold_dock.rs: on macOS it flies from the Dock).
    Unfold(crate::unfold_dock::Pref),
    /// The same, with `"play": true`: the switch was just turned on, so the opening plays now (on macOS from the Dock).
    UnfoldPlay(crate::unfold_dock::Pref),
    /// Any shell window: show the main window (un-hide, un-minimize, focus).
    ShowMain,
    /// Shrink the window to the launcher strip, or bring back its full-stage width. The left edge and the height stay.
    Stage(StageOp),
    /// Make the window wider at one edge by `by` logical pixels, as far as its screen allows.
    Grow { edge: GrowEdge, by: f64 },
    /// A pop-out only: keep the window above other windows (`true`), or let it take its normal place again.
    Float(bool),
    /// A live piece's window only: this tall, in shell CSS pixels. The width stays the person's.
    Fit(f64),
    /// Put this window into full screen (`true`) or back (`false`). A window already there is left alone.
    FullScreen(bool),
    /// Give the keyboard to the native page this view of the shell shows (its id), where it shows one.
    PageKeyboard(String),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum StageOp {
    /// `width`: the strip's width in logical pixels (the window code picks a default and clamps it).
    Strip { width: Option<f64> },
    Full,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GrowEdge {
    Right,
}

/// Where transferred views land in the window that takes them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AbsorbEdge {
    Left,
    Right,
    Dock,
    /// The target's sidebar panel (one view; the target shell refuses when it is taken or the view cannot sit there).
    Side,
    /// The strip under the main window's top bar (one view; refused when it already holds one).
    Top,
    Auto,
}

impl AbsorbEdge {
    pub fn as_str(self) -> &'static str {
        match self {
            AbsorbEdge::Left => "left",
            AbsorbEdge::Right => "right",
            AbsorbEdge::Dock => "dock",
            AbsorbEdge::Side => "side",
            AbsorbEdge::Top => "top",
            AbsorbEdge::Auto => "auto",
        }
    }
}

/// `{type:"runtime.send", to, edge, nonce, views:[ViewTransfer…], closeSource?}`: move views to another window. The
/// desktop hands them to the target's shell and reports what it took (`__MINI_SHELL__.runtimeSent`).
#[derive(Debug, Clone, PartialEq)]
pub struct RuntimeSend {
    /// `main` or `win_N`.
    pub to: String,
    pub edge: AbsorbEdge,
    pub nonce: String,
    /// Validated transfers, holding only the fields that may cross a window boundary.
    pub views: Vec<Value>,
    /// Close the sending window when every view was accepted (a merge).
    pub close_source: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Appearance {
    System,
    Light,
    Dark,
}

/// `{type:"window.open", appId, viewId, params, title, nonce, newInstance?, instance?}`: open a view in its own native window.
#[derive(Debug, Clone, PartialEq)]
pub struct WindowRequest {
    pub app_id: String,
    pub view_id: String,
    pub params: Option<Value>,
    pub title: String,
    /// Chosen by the shell; the desktop's answer (`__MINI_SHELL__.windowResult`) carries it back.
    pub nonce: String,
    pub new_instance: bool,
    pub instance: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct AppMenuItem {
    pub id: String,
    pub label: String,
    pub shortcut: Option<String>,
    pub separator: bool,
    pub enabled: bool,
}

/// Which half of a native page placement to update during a sidebar toggle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PagePlacement {
    /// Request a complete frame before the shell changes layout.
    Preflight(u32),
    /// Resize the renderer before moving its visible layer.
    Prepare,
    /// Track a live slide, allowing intermediate captures.
    Slide,
    /// Synchronize both, also used for ordinary placements.
    Commit,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ShellIpc {
    Window(WindowOp),
    /// Any shell window may ask (only shell webviews carry the IPC nonce); the new window is placed beside the one
    /// that asked. See [`WindowRequest`].
    OpenWindow(WindowRequest),
    /// `{type:"runtime.views", views:[{appId, viewId}…]}`: a pop-out's shell says which views it shows now (at most 4).
    RuntimeViews(Vec<WindowInfo>),
    /// See [`RuntimeSend`].
    RuntimeSend(RuntimeSend),
    /// `{type:"runtime.absorbed", nonce, accepted:[index…], reason?}`: the target's answer to `runtimeAbsorb`.
    RuntimeAbsorbed { nonce: String, accepted: Vec<usize>, reason: Option<String> },
    /// `{type:"runtime.focus", windowId}`: bring a window to the front (the main window is shown if hidden).
    RuntimeFocus { window_id: String },
    /// `{type:"runtime.showTab", windowId, id}`: ask window `windowId` to bring the Browser tab `id`, whose page it holds, to its front.
    RuntimeShowTab { window_id: String, id: String },
    /// `{type:"runtime.pull", windowId, edge?}`: ask window `windowId` to send every view it holds to the asking window.
    RuntimePull { window_id: String, edge: AbsorbEdge },
    /// `{type:"view.closed", viewInstance}`: a shell view closed, so any native pages it still owns must close now.
    ViewClosed { view_instance: String },
    /// `{type:"app.stopped", appId}`: the person closed and stopped an app, so every native page it still has must close now (whichever
    /// view instance owns it: a parked or hidden frame, a page adopted by a view that is gone).
    AppStopped { app_id: String },
    /// `{type:"windows"}`: send me the list of open pop-outs (`__MINI_SHELL__.windows`). The desktop also pushes it
    /// to every window whenever a pop-out opens or closes.
    Windows,
    OpenExternal(String),
    /// CONTRACT § 5 "Pop-ups over native pages": hold (`on`, repeated as a heartbeat) or release occlusion. `lift`:
    /// every open overlay can be drawn over live pages, so the window may lift its shell instead of taking snapshots
    /// (absent from older shells: snapshots). `backdrop` means the overlay catches clicks outside its own bounds.
    /// `region`: where the overlays are already, as in `overlayRects` (absent from older shells and from a heartbeat).
    Occlude { on: bool, lift: bool, backdrop: bool, region: Option<Region> },
    /// The shell painted the snapshots of generation `seq`.
    OcclusionPainted { seq: u64 },
    /// `{type:"overlayRects", seq, rects:[{x,y,w,h,r}], modal, keyboard}`: where the overlays of lifted generation
    /// `seq` are (CSS px), whether a backdrop catches every click, and whether an overlay holds the keyboard focus.
    OverlayRects { seq: u64, region: Region },
    /// The shell's viewport in CSS pixels (`innerWidth`, `innerHeight`), sent on load and on resize.
    Viewport { w: f64, h: f64 },
    /// `{type:"shortcut.register", name, accelerator}` / `{type:"shortcut.unregister", name}`: a system-wide shortcut (CR IS1).
    /// Only the main window's shell may ask.
    Shortcut(ShortcutIpc),
    /// `{type:"palette.close"}`: hide the floating command palette window.
    PaletteClose,
    /// `{type:"palette.ready"}`: floating palette mounted and asks for clipboard history + installed OS apps.
    PaletteReady,
    /// `{type:"palette.dispatch", payload:{...}}`: forward an action from the floating palette to the main shell.
    PaletteDispatch { payload: Value },
    /// `{type:"menubar.close"}`: hide the menu bar popover window.
    MenubarClose,
    /// `{type:"island.ready"}`: the notch island page mounted and asks for the latest glance model.
    IslandReady,
    /// `{type:"island.expand", expanded}`: the island page wants the expanded card (pointer over it) or the compact one.
    IslandExpand { expanded: bool },
    /// `{type:"livecard.open", w, h, held?, back?}`: show the live card's own window (Labs), this large. `held`: the person is dragging
    /// the card out, with the pointer this far from its top left. `back`: it was only away, so it takes the place and size it had.
    LiveCardOpen { size: (f64, f64), held: Option<(f64, f64)>, back: bool },
    /// `{type:"livecard.carry"}`: the held card goes where the pointer is now.
    LiveCardCarry,
    /// `{type:"livecard.drop"}`: the person let go of it.
    LiveCardDrop,
    /// `{type:"livecard.close"}`: take the live card's window away.
    LiveCardClose,
    /// `{type:"menubar.ready"}`: menu bar popover mounted and asks for latest glance snapshot.
    MenubarReady,
    /// `{type:"menubar.toggle"}`: open the menu bar window, or close it (the shell's command; its system-wide key is handled here).
    MenubarToggle,
    /// `{type:"menubar.drag"}`: the person pressed the window's head, with `window` `startDrag` right after it; dragged off, it stays open.
    MenubarDrag,
    /// `{type:"menubar.keep"}`: keep the window open where it is until it is closed.
    MenubarKeep,
    /// `{type:"menubar.hold", on}`: a picture or copied text waits in the window's box, unsent; while it does, the closed window is not let go.
    MenubarHold { on: bool },
    /// `{type:"menubar.asking", on}`: the window asked for the microphone, and the system may put its question in front of it. That takes the
    /// keyboard, which is no reason to close.
    MenubarAsking { on: bool },
    /// `{type:"menubar.mic.settings"}`: show where the system lets Mini use the microphone.
    MenubarMicSettings,
    /// `{type:"menubar.unfolding"}`: the page has drawn the first frames of its opening, so the window may be seen.
    MenubarUnfolding,
    /// `{type:"menubar.unfolded"}`: the warm glass the window opens with covers it, so what the desktop draws under the page can show.
    MenubarUnfolded,
    /// `{type:"menubar.folding"}`: the window goes back into its icon and the glass covers it again: what the desktop draws under the page goes.
    MenubarFolding,
    /// `{type:"menubar.folded"}`: it is back in its icon, with nothing of it left to see.
    MenubarFolded,
    /// `{type:"menubar.size", height}`: how tall the menu bar popover's content is, in points; the window is fitted to it.
    MenubarSize { height: f64 },
    /// `{type:"menubar.picture", what}`: the person pressed for a picture of their screen, for the popover's box (crate::screen_picture).
    MenubarPicture { want: crate::screen_picture::Want },
    /// `{type:"menubar.files"}`: the person pressed for the file dialog, for the popover's box (crate::menubar_files).
    MenubarFiles,
    /// `{type:"folder.pick", id}`: the person pressed Browse beside a folder field; the answer is `folderPicked({id, path})`
    /// ([`crate::picker::pick_folder`]). Only a window of this computer's own shell may ask: another computer's would learn a path here.
    FolderPick { id: String },
    /// `{type:"menubar.picture.settings"}`: open the list where the system lets Mini record the screen.
    MenubarPictureSettings,
    /// `{type:"menubar.picture.lab", on}`: the main window says how the switch for screen pictures on Windows stands (Labs).
    MenubarPictureLab { on: bool },
    /// `{type:"menubar.action", op, params?}`: execute a quick action from the menu bar popover.
    MenubarAction { op: String, params: Option<Value> },
    /// `{type:"glance", model}`: the main shell's summary of what Mini is doing, for the menu bar popover and the notch island.
    Glance { model: Value },
    /// `{type:"glance.act", id, act}`: something the person pressed in the popover or the island; the main shell performs it.
    GlanceAct { id: String, act: Value },
    /// `{type:"glance.result", to, id, ok, message?}`: the main shell's answer to a `glance.act`, for the window that asked.
    GlanceResult { to: String, id: String, ok: bool, message: Option<String> },
    /// `{type:"window.tile", op}`: tile/position the active Mini window.
    WindowTile { op: crate::window_state::TileOp },
    /// `{type:"system.appIcons"}`: the page has the list of installed applications and asks for their pictures.
    SystemAppIcons,
    /// `{type:"system.launchApp", path}`: launch a validated OS application bundle.
    LaunchSystemApp { path: String },
    /// `{type:"clipboard.clear"}`: clear clipboard history and pasteboard.
    ClipboardClear,
    /// `{type:"menu.app", title, items}`: sync the focused Mini app's commands into the native App menu.
    AppMenuSync { title: String, items: Vec<AppMenuItem> },
    /// `{type:"log", level:"warn"|"error", text}`: a console warning or error of the shell itself (never of an app
    /// frame: those lack the nonce) for the log file. The text is capped, and the log writer scrubs it.
    Log { error: bool, text: String },
    /// `{type:"glass", op:"sync"|"config", …}`: native Liquid Glass under this window's shell. Only shells send it (apps
    /// report their glass rects to the shell, which merges them). See [`GlassIpc`].
    Glass(GlassIpc),
    /// `{type:"environment.switch", id}`: show this window's shell from another environment (`"local"` is the running
    /// host). The answer is `__MINI_SHELL__.environmentResult({ok, code?, message?})`.
    EnvironmentSwitch { id: String },
    /// `{type:"webview.bounds", id, viewInstance, bounds:{x,y,w,h}, radius?, radii?}`: direct native placement fast-path
    /// during 60-120fps sidebar/split transitions (validated against viewInstance + window ownership).
    WebviewBounds { phase: PagePlacement, id: String, view_instance: String, bounds: crate::ops::Bounds, corners: Option<crate::geometry::PageCorners> },
    /// `{type:"webview.slide", fromX, toX, durationMs, hold}`: run a single GPU CoreAnimation horizontal slide on
    /// this window's native pages during a sidebar toggle without resizing the WKWebViews mid-animation.
    WebviewSlide { from_x: f64, to_x: f64, duration_ms: f64, hold: bool },
    /// `{type:"pageKeys", keys:[{key, code, ctrl, alt, shift, meta}…]}`: the run keys the person has moved in Settings, for the Browser
    /// pages of this window to listen for. A page hands back a name from this list and nothing else.
    PageKeys(Vec<PageKey>),
}

/// The most moved run keys a shell may name: every command that is one, with room to spare.
pub const MAX_PAGE_KEYS: usize = 32;

fn parse_page_keys(v: &Value) -> MiniResult<Vec<PageKey>> {
    let bad = || MiniError::invalid("keys must be a list of chords.");
    let list = v.get("keys").and_then(|k| k.as_array()).filter(|l| l.len() <= MAX_PAGE_KEYS).ok_or_else(bad)?;
    list.iter()
        .map(|k| {
            let key = k["key"].as_str().filter(|s| !s.is_empty() && s.len() <= MAX_PAGE_KEY_NAME && s.bytes().all(|b| b.is_ascii_graphic())).ok_or_else(bad)?;
            let code = k["code"].as_str().filter(|s| !s.is_empty() && s.len() <= MAX_PAGE_KEY_CODE && s.bytes().all(|b| b.is_ascii_alphanumeric())).ok_or_else(bad)?;
            let held = |name: &str| k[name].as_bool().ok_or_else(bad);
            let (ctrl, alt, shift, meta) = (held("ctrl")?, held("alt")?, held("shift")?, held("meta")?);
            // A key pressed alone, or with Shift only, is typing: a page never hands that over.
            if !(ctrl || alt || meta) {
                return Err(bad());
            }
            Ok(PageKey { key: key.to_string(), code: code.to_string(), ctrl, alt, shift, meta })
        })
        .collect()
}

/// The environment id of the running host itself.
pub const LOCAL_ENVIRONMENT: &str = "local";
/// The longest environment id the desktop accepts (remote ids are `env_<12 hex>`).
pub const MAX_ENVIRONMENT_ID: usize = 64;

/// Whether `s` has the shape of an environment id: [`LOCAL_ENVIRONMENT`] or a remote id, at most
/// [`MAX_ENVIRONMENT_ID`] bytes of `[A-Za-z0-9_-]`. Whether it names a known environment is the manager's call.
pub fn is_environment_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= MAX_ENVIRONMENT_ID && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

/// The longest link a window bound to a remote environment may open in the system browser.
pub const MAX_REMOTE_LINK: usize = 2048;

/// Whether a message may run for a window bound to a remote environment: another computer's shell. Such a window
/// gets a reduced bridge: what acts only on that window, what its environment's own windows and views need, and the
/// way back to this computer. Nothing that runs an application here, captures a system-wide key, touches the
/// clipboard, or drives this computer's palette, menu bar, island or tiling. A window bound to this computer is
/// never asked: its bridge is the whole one.
///
/// This is the one place the rule lives, and it has no wildcard arm: a new message does not compile until it is
/// classified here. What depends on the window's binding as well as the message (the window a focus or a
/// `showMain` reaches, which windows a list names, which links open) is checked by the caller at the same point.
pub fn allowed_in_remote(msg: &ShellIpc) -> bool {
    match msg {
        // Its own window, its environment's windows and views (same environment only, `check_move`), its own
        // shell's drawing, and the way back to this computer.
        ShellIpc::Window(_)
        | ShellIpc::OpenWindow(_)
        | ShellIpc::RuntimeViews(_)
        | ShellIpc::RuntimeSend(_)
        | ShellIpc::RuntimeAbsorbed { .. }
        | ShellIpc::RuntimeFocus { .. }
        | ShellIpc::RuntimeShowTab { .. }
        | ShellIpc::RuntimePull { .. }
        | ShellIpc::ViewClosed { .. }
        | ShellIpc::AppStopped { .. }
        | ShellIpc::WebviewBounds { .. }
        | ShellIpc::WebviewSlide { .. }
        | ShellIpc::PageKeys(_)
        | ShellIpc::Windows
        | ShellIpc::OpenExternal(_)
        | ShellIpc::Occlude { .. }
        | ShellIpc::OcclusionPainted { .. }
        | ShellIpc::OverlayRects { .. }
        | ShellIpc::Viewport { .. }
        | ShellIpc::Glass(_)
        | ShellIpc::AppMenuSync { .. }
        | ShellIpc::Log { .. }
        | ShellIpc::EnvironmentSwitch { .. } => true,
        // This computer's applications, folders, keyboard, clipboard, palette, menu bar, island and tiling.
        ShellIpc::FolderPick { .. }
        | ShellIpc::Shortcut(_)
        | ShellIpc::LaunchSystemApp { .. }
        | ShellIpc::SystemAppIcons
        | ShellIpc::ClipboardClear
        | ShellIpc::PaletteClose
        | ShellIpc::PaletteReady
        | ShellIpc::PaletteDispatch { .. }
        | ShellIpc::MenubarClose
        | ShellIpc::MenubarReady
        | ShellIpc::MenubarSize { .. }
        | ShellIpc::MenubarToggle
        | ShellIpc::MenubarDrag
        | ShellIpc::MenubarKeep
        | ShellIpc::MenubarHold { .. }
        | ShellIpc::MenubarAsking { .. }
        | ShellIpc::MenubarMicSettings
        | ShellIpc::MenubarUnfolding
        | ShellIpc::MenubarUnfolded
        | ShellIpc::MenubarFolding
        | ShellIpc::MenubarFolded
        | ShellIpc::MenubarPicture { .. }
        | ShellIpc::MenubarPictureSettings
        | ShellIpc::MenubarPictureLab { .. }
        | ShellIpc::MenubarFiles
        | ShellIpc::MenubarAction { .. }
        | ShellIpc::IslandReady
        | ShellIpc::IslandExpand { .. }
        | ShellIpc::LiveCardOpen { .. }
        | ShellIpc::LiveCardCarry
        | ShellIpc::LiveCardDrop
        | ShellIpc::LiveCardClose
        | ShellIpc::Glance { .. }
        | ShellIpc::GlanceAct { .. }
        | ShellIpc::GlanceResult { .. }
        | ShellIpc::WindowTile { .. } => false,
    }
}

/// Whether a window bound to a remote environment may have `msg` run: [`allowed_in_remote`], and for a message
/// that reaches another window or leaves for the system browser, the checks that need more than the message.
/// `focused` says whether the sender is the window with the keyboard; `same_environment(id)` whether window `id` is
/// on the sender's own environment.
pub fn remote_admits(msg: &ShellIpc, focused: bool, same_environment: impl Fn(&str) -> bool) -> bool {
    allowed_in_remote(msg)
        && match msg {
            // The menu bar's app menu is the focused window's: a window in the background cannot relabel it.
            ShellIpc::AppMenuSync { .. } => focused,
            // These reach the main window: only when it is on the same environment.
            ShellIpc::Window(WindowOp::ShowMain | WindowOp::MoveBack) => same_environment(MAIN_WINDOW),
            ShellIpc::RuntimeFocus { window_id } | ShellIpc::RuntimeShowTab { window_id, .. } => same_environment(window_id),
            ShellIpc::OpenExternal(url) => remote_link_allowed(url),
            _ => true,
        }
}

/// The message's kind, for the log line of a refusal (never its payload).
pub fn kind_of(msg: &ShellIpc) -> &'static str {
    match msg {
        ShellIpc::Window(_) => "window",
        ShellIpc::OpenWindow(_) => "window.open",
        ShellIpc::RuntimeViews(_) => "runtime.views",
        ShellIpc::RuntimeSend(_) => "runtime.send",
        ShellIpc::RuntimeAbsorbed { .. } => "runtime.absorbed",
        ShellIpc::RuntimeFocus { .. } => "runtime.focus",
        ShellIpc::RuntimeShowTab { .. } => "runtime.showTab",
        ShellIpc::RuntimePull { .. } => "runtime.pull",
        ShellIpc::ViewClosed { .. } => "view.closed",
        ShellIpc::AppStopped { .. } => "app.stopped",
        ShellIpc::WebviewBounds { .. } => "webview.bounds",
        ShellIpc::WebviewSlide { .. } => "webview.slide",
        ShellIpc::PageKeys(_) => "pageKeys",
        ShellIpc::Windows => "windows",
        ShellIpc::OpenExternal(_) => "openExternal",
        ShellIpc::Occlude { .. } => "occlude",
        ShellIpc::OcclusionPainted { .. } => "occlusionPainted",
        ShellIpc::OverlayRects { .. } => "overlayRects",
        ShellIpc::Viewport { .. } => "viewport",
        ShellIpc::Shortcut(_) => "shortcut",
        ShellIpc::PaletteClose => "palette.close",
        ShellIpc::PaletteReady => "palette.ready",
        ShellIpc::PaletteDispatch { .. } => "palette.dispatch",
        ShellIpc::MenubarClose => "menubar.close",
        ShellIpc::IslandReady => "island.ready",
        ShellIpc::IslandExpand { .. } => "island.expand",
        ShellIpc::LiveCardOpen { .. } => "livecard.open",
        ShellIpc::LiveCardCarry => "livecard.carry",
        ShellIpc::LiveCardDrop => "livecard.drop",
        ShellIpc::LiveCardClose => "livecard.close",
        ShellIpc::MenubarReady => "menubar.ready",
        ShellIpc::MenubarSize { .. } => "menubar.size",
        ShellIpc::MenubarToggle => "menubar.toggle",
        ShellIpc::MenubarDrag => "menubar.drag",
        ShellIpc::MenubarKeep => "menubar.keep",
        ShellIpc::MenubarHold { .. } => "menubar.hold",
        ShellIpc::MenubarAsking { .. } => "menubar.asking",
        ShellIpc::MenubarMicSettings => "menubar.mic.settings",
        ShellIpc::MenubarUnfolding => "menubar.unfolding",
        ShellIpc::MenubarUnfolded => "menubar.unfolded",
        ShellIpc::MenubarFolding => "menubar.folding",
        ShellIpc::MenubarFolded => "menubar.folded",
        ShellIpc::MenubarPicture { .. } => "menubar.picture",
        ShellIpc::MenubarPictureSettings => "menubar.picture.settings",
        ShellIpc::MenubarPictureLab { .. } => "menubar.picture.lab",
        ShellIpc::MenubarFiles => "menubar.files",
        ShellIpc::FolderPick { .. } => "folder.pick",
        ShellIpc::MenubarAction { .. } => "menubar.action",
        ShellIpc::Glance { .. } => "glance",
        ShellIpc::GlanceAct { .. } => "glance.act",
        ShellIpc::GlanceResult { .. } => "glance.result",
        ShellIpc::WindowTile { .. } => "window.tile",
        ShellIpc::LaunchSystemApp { .. } => "launch.app",
        ShellIpc::SystemAppIcons => "system.appIcons",
        ShellIpc::ClipboardClear => "clipboard.clear",
        ShellIpc::AppMenuSync { .. } => "menu.app",
        ShellIpc::Log { .. } => "log",
        ShellIpc::Glass(_) => "glass",
        ShellIpc::EnvironmentSwitch { .. } => "environment.switch",
    }
}

/// Whether a window bound to a remote environment may open `url` in the system browser: an `http:` or `https:`
/// link with a host, at most [`MAX_REMOTE_LINK`] bytes (never `file:`, `javascript:`, a custom scheme or a path).
/// Nor a link carrying credentials (`user:pass@host`, the browser would send them), nor one padded with spaces (the
/// link opened must be exactly the one checked).
pub fn remote_link_allowed(url: &str) -> bool {
    url.len() <= MAX_REMOTE_LINK && url.trim() == url && validate_external_url(url).is_ok() && !has_userinfo(url)
}

/// Whether the authority of `url` (`scheme://authority/…`) names a user.
fn has_userinfo(url: &str) -> bool {
    url.split_once("://").and_then(|(_, rest)| rest.split(['/', '?', '#']).next()).is_some_and(|authority| authority.contains('@'))
}

/// What becomes of a navigation of a shell webview served from `host_url`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Navigation {
    Allow,
    Cancel,
    /// Cancelled here, and the link handed to the system browser.
    OpenOutside,
}

/// The navigation rule of a shell webview: its own origin and the inert schemes stay ([`allow_shell_navigation`]);
/// anything else is cancelled, and for another computer's shell (`remote`) a plain web link
/// ([`remote_link_allowed`]) opens in the system browser instead. wry does not say which frame navigates, so the
/// rule is the same for the main frame and the sandboxed app frames.
pub fn shell_navigation(host_url: &str, url: &str, remote: bool) -> Navigation {
    if crate::ops::allow_shell_navigation(host_url, url) {
        Navigation::Allow
    } else if remote && remote_link_allowed(url) {
        Navigation::OpenOutside
    } else {
        Navigation::Cancel
    }
}

/// Who sent a shell message: the window, the environment its shell was built for (`None`: this computer) and the
/// serial of that webview. Fixed when the webview is built and carried by its IPC handler, so a message is judged by
/// the page that sent it, never by what the window shows by the time it is handled. Only [`Bridges::issue`] makes one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sender {
    window: String,
    env: Option<EnvironmentId>,
    webview: u64,
}

impl Sender {
    pub fn window(&self) -> &str {
        &self.window
    }

    /// Whether the page is another computer's shell.
    pub fn is_remote(&self) -> bool {
        self.env.is_some()
    }
}

/// The webview each window shows now (main, pop-outs, and this computer's palette, menu bar and island), by window
/// id: the table every shell message is checked against.
#[derive(Default)]
pub struct Bridges {
    shown: HashMap<String, Sender>,
    next: u64,
}

impl Bridges {
    /// The identity of a webview about to be built for `window` on `env`. It speaks for the window only once
    /// [`Bridges::install`]ed: until then (and if its build fails) the window's current page keeps its bridge.
    pub fn issue(&mut self, window: &str, env: Option<EnvironmentId>) -> Sender {
        self.next += 1;
        Sender { window: window.to_string(), env, webview: self.next }
    }

    /// `sender`'s webview is now the one its window shows; the previous page's messages are dropped from here on.
    pub fn install(&mut self, sender: &Sender) {
        self.shown.insert(sender.window.clone(), sender.clone());
    }

    /// The window closed: nothing speaks for it any more.
    pub fn forget(&mut self, window: &str) {
        self.shown.remove(window);
    }

    /// The environment window `id`'s page was built for (`Some(None)`: this computer); `None` for no such window.
    fn environment(&self, id: &str) -> Option<Option<EnvironmentId>> {
        self.shown.get(id).map(|s| s.env)
    }

    /// Whether window `id` is listed to (and reachable by) `recipient`'s page: every window for this computer's
    /// shell, only windows on the same environment for another computer's, nothing for an unknown window.
    pub fn listed_to(&self, recipient: &str, id: &str) -> bool {
        match self.environment(recipient) {
            Some(None) => true,
            Some(Some(env)) => self.environment(id) == Some(Some(env)),
            None => false,
        }
    }
}

/// What the event loop does with a shell message.
#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    /// Run this (for another computer's shell, with anything naming a local resource removed).
    Run(ShellIpc),
    /// The sender is not the page its window shows (replaced, never shown, or the window is gone): dropped.
    Stale,
    /// Refused to another computer's shell; the kind is logged once per window.
    Refused(&'static str),
}

/// The dispatch rule, run by the event loop on every shell message before anything handles it: the message must
/// come from the page its window shows now, and a remote page gets the reduced bridge ([`remote_admits`]) judged
/// with the environment it was built for. `primary` is the window with the keyboard.
pub fn admit(sender: &Sender, msg: ShellIpc, bridges: &Bridges, primary: Option<&str>) -> Verdict {
    if bridges.shown.get(&sender.window) != Some(sender) {
        return Verdict::Stale;
    }
    if !sender.is_remote() {
        return Verdict::Run(msg);
    }
    if remote_admits(&msg, primary == Some(sender.window.as_str()), |id| bridges.listed_to(&sender.window, id)) {
        Verdict::Run(without_local_resources(msg))
    } else {
        Verdict::Refused(kind_of(&msg))
    }
}

/// `msg` from another computer's shell, minus what names a resource of this computer: a glass wallpaper is a local
/// image path, so it is dropped (no wallpaper; the desktop shows through). Nothing else a remote page may send
/// names a path or local resource (`Appearance` is light/dark/system; panels and reflection are numbers).
fn without_local_resources(msg: ShellIpc) -> ShellIpc {
    match msg {
        ShellIpc::Glass(GlassIpc::Config { enabled, reflection, .. }) => ShellIpc::Glass(GlassIpc::Config { enabled, wallpaper: None, reflection }),
        other => other,
    }
}

/// What a page's IPC handler does inside the webview callback; everything else goes to the event loop.
#[derive(Debug, Clone, PartialEq)]
pub enum InCallback {
    Minimize,
    Zoom,
    TitleDoubleClick,
    StartDrag,
    Log { error: bool, text: String },
    /// This computer's main window asked to close: quit, or hide when background Mini is on.
    CloseMain,
    /// To the event loop, through [`admit`].
    Forward(ShellIpc),
}

/// The callback half of the dispatch rule, with the same classifier: what a remote page may not have is never handled
/// here (it is forwarded, and refused and logged by [`admit`]). A remote page closing the main window does not quit or
/// hide Mini: the window goes back to this computer, as [`ShellIpc::EnvironmentSwitch`] to local would.
pub fn in_callback(sender: &Sender, msg: ShellIpc) -> InCallback {
    if sender.is_remote() && !allowed_in_remote(&msg) {
        return InCallback::Forward(msg);
    }
    match msg {
        ShellIpc::Window(WindowOp::Minimize) => InCallback::Minimize,
        ShellIpc::Window(WindowOp::Zoom) => InCallback::Zoom,
        ShellIpc::Window(WindowOp::TitleDoubleClick) => InCallback::TitleDoubleClick,
        ShellIpc::Window(WindowOp::StartDrag) => InCallback::StartDrag,
        ShellIpc::Window(WindowOp::Close) if sender.window == MAIN_WINDOW => {
            if sender.is_remote() {
                InCallback::Forward(ShellIpc::EnvironmentSwitch { id: LOCAL_ENVIRONMENT.into() })
            } else {
                InCallback::CloseMain
            }
        }
        ShellIpc::Log { error, text } => InCallback::Log { error, text },
        other => InCallback::Forward(other),
    }
}

/// Console lines a remote page may write to the log per [`LOG_WINDOW`].
pub const LOG_LINES: u32 = 20;
pub const LOG_WINDOW: Duration = Duration::from_secs(10);

/// A remote page's share of the log: [`LOG_LINES`] lines per [`LOG_WINDOW`], the rest dropped and counted.
#[derive(Debug, Default)]
pub struct LogBudget {
    since: Option<Instant>,
    written: u32,
    dropped: u32,
}

impl LogBudget {
    /// `Some(dropped)` when a line may be written at `now`, with the number of lines dropped since the last one
    /// written (to report with it); `None` when this line is dropped.
    pub fn take(&mut self, now: Instant) -> Option<u32> {
        if self.since.is_none_or(|since| now.saturating_duration_since(since) >= LOG_WINDOW) {
            self.since = Some(now);
            self.written = 0;
        }
        if self.written >= LOG_LINES {
            self.dropped = self.dropped.saturating_add(1);
            return None;
        }
        self.written += 1;
        Some(std::mem::take(&mut self.dropped))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShortcutIpc {
    Register { name: String, accelerator: String },
    Unregister { name: String },
}

fn parse_tile_op(op: &str) -> MiniResult<crate::window_state::TileOp> {
    use crate::window_state::TileOp;
    match op {
        "left" => Ok(TileOp::Left),
        "right" => Ok(TileOp::Right),
        "top" => Ok(TileOp::Top),
        "bottom" => Ok(TileOp::Bottom),
        "maximize" => Ok(TileOp::Maximize),
        "center" => Ok(TileOp::Center),
        "nextScreen" => Ok(TileOp::NextScreen),
        _ => Err(MiniError::invalid("op must be left, right, top, bottom, maximize, center or nextScreen.")),
    }
}

fn parse_app_menu_items(v: &Value) -> MiniResult<Vec<AppMenuItem>> {
    let list = v.get("items").and_then(|x| x.as_array()).ok_or_else(|| MiniError::invalid("items must be an array."))?;
    if list.len() > 32 {
        return Err(MiniError::invalid("Too many app menu items."));
    }
    let mut out = Vec::with_capacity(list.len());
    for item in list {
        let sep = item.get("separator").and_then(|x| x.as_bool()).unwrap_or(false);
        if sep {
            out.push(AppMenuItem { id: String::new(), label: String::new(), shortcut: None, separator: true, enabled: true });
            continue;
        }
        let id = item.get("id").and_then(|x| x.as_str()).filter(|s| is_menu_item_id(s)).ok_or_else(|| MiniError::invalid("menu item id is invalid."))?.to_string();
        let label = item.get("label").and_then(|x| x.as_str()).map(clean_text).filter(|s| !s.trim().is_empty()).ok_or_else(|| MiniError::invalid("menu item label is required."))?;
        let shortcut = item.get("shortcut").and_then(|x| x.as_str()).map(|s| s.chars().filter(|c| !c.is_control()).take(16).collect());
        let enabled = item.get("enabled").and_then(|x| x.as_bool()).unwrap_or(true);
        out.push(AppMenuItem { id, label, shortcut, separator: false, enabled });
    }
    Ok(out)
}

/// `{"type":"glass","op":"sync","panels":[{id,x,y,w,h,radius,style,tint?}…]}` (at most [`MAX_PANELS`], ids unique) or
/// `{"type":"glass","op":"config","enabled":bool,"wallpaper"?:"/absolute/image/path"|null}`.
fn parse_glass(v: &Value) -> MiniResult<GlassIpc> {
    match v.get("op").and_then(|o| o.as_str()) {
        Some("sync") => {
            let raw = v.get("panels").and_then(|p| p.as_array()).ok_or_else(|| MiniError::invalid("panels must be a list."))?;
            if raw.len() > MAX_PANELS {
                return Err(MiniError::invalid(format!("panels must hold at most {MAX_PANELS} panels.")));
            }
            let mut panels = Vec::with_capacity(raw.len());
            for p in raw {
                let panel = GlassPanel::deserialize(p).map_err(|_| MiniError::invalid("A glass panel needs id, x, y, w, h, radius and style; depth must be a whole number."))?;
                if !is_id(&panel.id, false) || panels.iter().any(|q: &GlassPanel| q.id == panel.id) {
                    return Err(MiniError::invalid("Glass panel ids must be unique, valid ids."));
                }
                if panel.group.as_deref().is_some_and(|g| !is_id(g, false)) {
                    return Err(MiniError::invalid("A glass panel's group must be a valid id."));
                }
                if !panel.in_range() {
                    return Err(MiniError::invalid("A glass panel is out of range."));
                }
                panels.push(panel);
            }
            Ok(GlassIpc::Sync(panels))
        }
        Some("config") => {
            let enabled = v.get("enabled").and_then(|e| e.as_bool()).ok_or_else(|| MiniError::invalid("enabled must be true or false."))?;
            let wallpaper = match v.get("wallpaper") {
                None | Some(Value::Null) => None,
                Some(w) => Some(
                    w.as_str()
                        .filter(|p| p.len() <= 1024 && !p.chars().any(|c| c.is_control()) && std::path::Path::new(p).is_absolute())
                        .ok_or_else(|| MiniError::invalid("wallpaper must be an absolute path."))?
                        .to_string(),
                ),
            };
            let reflection = match v.get("reflection") {
                None | Some(Value::Null) => Reflection::default(),
                // An object only: serde would also read a struct from a positional array.
                Some(r) => r.as_object().and_then(|_| Reflection::deserialize(r).ok()).filter(Reflection::in_range).ok_or_else(|| MiniError::invalid("reflection needs rim, sheen and bloom in 0..=100, angle in 0..=360 and a boolean follow."))?,
            };
            Ok(GlassIpc::Config { enabled, wallpaper, reflection })
        }
        Some("pointer") => {
            let at = |k: &str| v.get(k).and_then(|n| n.as_f64()).filter(|n| n.abs() <= MAX_COORD);
            match (at("x"), at("y")) {
                (Some(x), Some(y)) => Ok(GlassIpc::Pointer { x, y }),
                _ => Err(MiniError::invalid("pointer needs x and y in range.")),
            }
        }
        _ => Err(MiniError::invalid("op must be sync, config or pointer.")),
    }
}

/// The most overlay boxes one `overlayRects` may carry.
pub const MAX_OVERLAY_BOXES: usize = 64;

fn overlay_flag(v: &Value, k: &str) -> MiniResult<bool> {
    match v.get(k) {
        None => Ok(false),
        Some(o) => o.as_bool().ok_or_else(|| MiniError::invalid(format!("{k} must be true or false."))),
    }
}

/// `{type:"overlayRects", seq, rects:[{x,y,w,h,r?}], modal, keyboard}`. Strict: a lifted shell's mask and hit region
/// come from it, so a bad box is refused rather than guessed.
fn parse_overlay_rects(v: &Value) -> MiniResult<ShellIpc> {
    let seq = v.get("seq").and_then(|o| o.as_u64()).ok_or_else(|| MiniError::invalid("seq must be a whole number."))?;
    Ok(ShellIpc::OverlayRects { seq, region: parse_region(v)? })
}

/// The boxes of the shell's overlays, in `overlayRects` and in the `occlude` that opens them.
fn parse_region(v: &Value) -> MiniResult<Region> {
    let (modal, keyboard) = (overlay_flag(v, "modal")?, overlay_flag(v, "keyboard")?);
    let rects = v.get("rects").and_then(|o| o.as_array()).ok_or_else(|| MiniError::invalid("rects must be a list."))?;
    if rects.len() > MAX_OVERLAY_BOXES {
        return Err(MiniError::invalid(format!("At most {MAX_OVERLAY_BOXES} overlay boxes.")));
    }
    let coord = |r: &Value, k: &str, min: f64| r.get(k).and_then(|x| x.as_f64()).filter(|x| x.is_finite() && *x >= min && x.abs() <= MAX_COORD);
    let boxes = rects
        .iter()
        .map(|r| match (coord(r, "x", -MAX_COORD), coord(r, "y", -MAX_COORD), coord(r, "w", 0.0), coord(r, "h", 0.0)) {
            (Some(x), Some(y), Some(w), Some(h)) => {
                let radius = match r.get("r") {
                    None => 0.0,
                    Some(_) => coord(r, "r", 0.0).ok_or_else(|| MiniError::invalid("r must be a radius."))?,
                };
                Ok(OverlayBox { rect: Rect { x, y, w, h }, radius })
            }
            _ => Err(MiniError::invalid("Each overlay box needs x, y, w and h.")),
        })
        .collect::<MiniResult<Vec<_>>>()?;
    Ok(Region { boxes, modal, keyboard })
}

/// Whether a `glance.act` is a message to Mini's agent that carries files, or what the person just said in the menu bar window; its other
/// parts still have to be small.
fn ask_with_files(v: &Value) -> bool {
    let Some(act) = v.get("act") else { return false };
    if act.get("kind").and_then(Value::as_str) == Some("mic") {
        let Some(said) = act.get("said").and_then(Value::as_object) else { return false };
        let audio = said.get("audio").and_then(Value::as_str).map_or(0, str::len);
        return said.get("op").and_then(Value::as_str) == Some("clip") && v.to_string().len().saturating_sub(audio) <= MAX_BODY;
    }
    let Some(files) = act.get("files").and_then(Value::as_array) else { return false };
    let text = act.get("text").and_then(Value::as_str).map_or(0, str::len);
    act.get("kind").and_then(Value::as_str) == Some("ask") && act.get("to").and_then(Value::as_str) == Some("agent") && !files.is_empty() && text <= MAX_BODY
}

/// Parse one message: `{"type":"window","op":"minimize|zoom|close|startDrag|moveBack"}`,
/// `{"type":"window","op":"title","value":"…"}`, `{"type":"window.open","appId","viewId","params"?,"title"?,"nonce"}`,
/// `{"type":"window","op":"appearance","value":"system|light|dark"}`, `{"type":"openExternal","url":"https://…"}`,
/// `{"type":"occlude","on":bool,"lift"?:bool,"backdrop"?:bool,"rects"?,"modal"?,"keyboard"?}`, `{"type":"occlusionPainted","seq":n}` or `{"type":"viewport","w":n,"h":n}`;
/// `{"type":"window","op":"showMain"}`, `{"type":"window","op":"stage","value":"strip"|"full","width"?:n}`,
/// `{"type":"window","op":"grow","edge":"right","by":n}`; and the runtime messages `runtime.views`, `runtime.send`,
/// `runtime.absorbed`, `runtime.focus` and `runtime.pull`; and `glass` (see [`ShellIpc`]).
/// Anything else is an error (and is ignored).
pub fn parse(body: &str) -> MiniResult<ShellIpc> {
    if body.len() > MAX_ASK_BODY || (body.len() > MAX_RUNTIME_BODY && !body.starts_with(ASK_START)) {
        return Err(MiniError::invalid("That message is too large."));
    }
    let v: Value = serde_json::from_str(body).map_err(|_| MiniError::invalid("That message is not JSON."))?;
    let kind = v.get("type").and_then(|t| t.as_str());
    let long = match kind {
        Some("runtime.send" | "glass" | "glance") => body.len() <= MAX_RUNTIME_BODY,
        Some("glance.act") => ask_with_files(&v),
        _ => false,
    };
    if body.len() > MAX_BODY && !long {
        return Err(MiniError::invalid("That message is too large."));
    }
    match kind {
        Some("window") => match v.get("op").and_then(|o| o.as_str()) {
            Some("minimize") => Ok(ShellIpc::Window(WindowOp::Minimize)),
            Some("zoom") => Ok(ShellIpc::Window(WindowOp::Zoom)),
            Some("titleDoubleClick") => Ok(ShellIpc::Window(WindowOp::TitleDoubleClick)),
            Some("close") => Ok(ShellIpc::Window(WindowOp::Close)),
            Some("startDrag") => Ok(ShellIpc::Window(WindowOp::StartDrag)),
            Some("firstPaint") => Ok(ShellIpc::Window(WindowOp::FirstPaint)),
            Some("moveBack") => Ok(ShellIpc::Window(WindowOp::MoveBack)),
            Some("title") => {
                let t: String = v.get("value").and_then(|x| x.as_str()).ok_or_else(|| MiniError::invalid("value must be text."))?.chars().filter(|c| !c.is_control()).take(MAX_TITLE).collect();
                Ok(ShellIpc::Window(WindowOp::Title(t)))
            }
            Some("appearance") => match v.get("value").and_then(|o| o.as_str()) {
                Some("system") => Ok(ShellIpc::Window(WindowOp::Appearance(Appearance::System))),
                Some("light") => Ok(ShellIpc::Window(WindowOp::Appearance(Appearance::Light))),
                Some("dark") => Ok(ShellIpc::Window(WindowOp::Appearance(Appearance::Dark))),
                _ => Err(MiniError::invalid("appearance must be system, light or dark.")),
            },
            Some("forceGlass") => {
                let on = v.get("value").and_then(|x| x.as_bool()).ok_or_else(|| MiniError::invalid("value must be true or false."))?;
                Ok(ShellIpc::Window(WindowOp::ForceGlass(on)))
            }
            Some("ground") => {
                let rgb = v.get("value").and_then(|o| o.as_str()).and_then(crate::window_state::Ground::parse_hex).ok_or_else(|| MiniError::invalid("ground must be #rrggbb."))?;
                let dark = match v.get("scheme").and_then(|o| o.as_str()) {
                    Some("dark") => true,
                    Some("light") => false,
                    _ => return Err(MiniError::invalid("scheme must be light or dark.")),
                };
                let edge = v.get("edge").and_then(|o| o.as_str()).and_then(crate::window_state::Ground::parse_hex);
                Ok(ShellIpc::Window(WindowOp::Ground(crate::window_state::Ground { rgb, dark, edge })))
            }
            Some("backdrop") => match v.get("value") {
                None | Some(Value::Null) => Ok(ShellIpc::Window(WindowOp::Backdrop(None))),
                Some(b) => {
                    let b = b.as_str().and_then(crate::window_state::Backdrop::parse).ok_or_else(|| MiniError::invalid("backdrop must be none, mica or acrylic."))?;
                    Ok(ShellIpc::Window(WindowOp::Backdrop(Some(b))))
                }
            },
            Some("unfold") => crate::unfold_dock::Pref::parse(&v)
                .map(|p| ShellIpc::Window(if v.get("play").and_then(Value::as_bool) == Some(true) { WindowOp::UnfoldPlay(p) } else { WindowOp::Unfold(p) }))
                .ok_or_else(|| MiniError::invalid("unfold needs on (true or false), motion (system, full, reduced or off) and an optional warm #rrggbb.")),
            Some("showMain") => Ok(ShellIpc::Window(WindowOp::ShowMain)),
            Some("stage") => match v.get("value").and_then(|o| o.as_str()) {
                Some("strip") => {
                    let width = match v.get("width") {
                        None | Some(Value::Null) => None,
                        Some(w) => Some(w.as_f64().filter(|w| w.is_finite() && *w > 0.0 && *w <= MAX_STEP).ok_or_else(|| MiniError::invalid("width must be a positive number."))?),
                    };
                    Ok(ShellIpc::Window(WindowOp::Stage(StageOp::Strip { width })))
                }
                Some("full") => Ok(ShellIpc::Window(WindowOp::Stage(StageOp::Full))),
                _ => Err(MiniError::invalid("stage must be strip or full.")),
            },
            Some("grow") => {
                let edge = match v.get("edge").and_then(|o| o.as_str()) {
                    Some("right") => GrowEdge::Right,
                    _ => return Err(MiniError::invalid("edge must be right.")),
                };
                let by = v.get("by").and_then(|x| x.as_f64()).filter(|x| x.is_finite() && *x > 0.0 && *x <= MAX_STEP).ok_or_else(|| MiniError::invalid("by must be a positive number."))?;
                Ok(ShellIpc::Window(WindowOp::Grow { edge, by }))
            }
            Some("unsaved") => {
                let on = v.get("value").and_then(|x| x.as_bool()).ok_or_else(|| MiniError::invalid("value must be true or false."))?;
                Ok(ShellIpc::Window(WindowOp::Unsaved(on)))
            }
            Some("float") => {
                let on = v.get("value").and_then(|x| x.as_bool()).ok_or_else(|| MiniError::invalid("value must be true or false."))?;
                Ok(ShellIpc::Window(WindowOp::Float(on)))
            }
            Some("fit") => {
                let h = v.get("h").and_then(|x| x.as_f64()).filter(|x| x.is_finite() && *x > 0.0 && *x <= MAX_STEP).ok_or_else(|| MiniError::invalid("h must be a positive number."))?;
                Ok(ShellIpc::Window(WindowOp::Fit(h)))
            }
            Some("pageKeyboard") => match v.get("instance").and_then(|i| i.as_str()).filter(|i| !i.is_empty() && i.len() <= 128) {
                Some(i) => Ok(ShellIpc::Window(WindowOp::PageKeyboard(i.to_string()))),
                None => Err(MiniError::invalid("window pageKeyboard needs the view's instance")),
            },
            Some("fullscreen") => {
                let on = v.get("value").and_then(|x| x.as_bool()).ok_or_else(|| MiniError::invalid("value must be true or false."))?;
                Ok(ShellIpc::Window(WindowOp::FullScreen(on)))
            }
            _ => Err(MiniError::invalid("Unknown window operation.")),
        },
        Some("log") => {
            let error = match v.get("level").and_then(|l| l.as_str()) {
                Some("error") => true,
                Some("warn") => false,
                _ => return Err(MiniError::invalid("level must be warn or error.")),
            };
            let text: String = v.get("text").and_then(|t| t.as_str()).ok_or_else(|| MiniError::invalid("text must be text."))?.chars().map(|c| if c.is_control() { ' ' } else { c }).take(MAX_LOG_TEXT).collect();
            Ok(ShellIpc::Log { error, text })
        }
        Some("windows") => Ok(ShellIpc::Windows),
        Some("window.open") => Ok(ShellIpc::OpenWindow(parse_window_request(&v)?)),
        Some("runtime.views") => {
            let list = v.get("views").and_then(|x| x.as_array()).filter(|l| l.len() <= MAX_TRANSFER_VIEWS).ok_or_else(|| MiniError::invalid(format!("views must hold at most {MAX_TRANSFER_VIEWS} views.")))?;
            Ok(ShellIpc::RuntimeViews(list.iter().map(parse_view_info).collect::<MiniResult<Vec<_>>>()?))
        }
        Some("webview.bounds") => {
            let id = v.get("id").and_then(|x| x.as_str()).filter(|s| !s.is_empty() && is_id(s, false)).map(str::to_string).ok_or_else(|| MiniError::invalid("id is not a valid page id."))?;
            let view_instance = parse_instance_id(&v, "viewInstance")?;
            let b = v.get("bounds").and_then(|x| x.as_object()).ok_or_else(|| MiniError::invalid("bounds is required."))?;
            let num = |k: &str| b.get(k).and_then(|x| x.as_f64()).filter(|x| x.is_finite() && x.abs() <= MAX_COORD).ok_or_else(|| MiniError::invalid(format!("bounds.{k} must be a finite number.")));
            let x = num("x")?;
            let y = num("y")?;
            let w = num("w")?;
            let h = num("h")?;
            if w < 1.0 || h < 1.0 {
                return Err(MiniError::invalid("bounds width and height must be positive."));
            }
            let corner = |r: &Value| r.as_f64().filter(|n| n.is_finite() && *n >= 0.0 && *n <= 256.0).ok_or_else(|| MiniError::invalid("radius must be between 0 and 256."));
            // `radii`: each corner's own (top left, top right, bottom right, bottom left); `radius` alone is both bottom corners.
            let corners = match (v.get("radii"), v.get("radius")) {
                (Some(Value::Array(list)), _) => {
                    let radii: [f64; 4] = list.iter().map(corner).collect::<MiniResult<Vec<_>>>()?.try_into().map_err(|_| MiniError::invalid("radii must have four numbers."))?;
                    Some(crate::geometry::PageCorners::new(radii))
                }
                (Some(Value::Null) | None, None | Some(Value::Null)) => None,
                (Some(Value::Null) | None, Some(r)) => Some(crate::geometry::PageCorners::bottom(corner(r)?)),
                (Some(_), _) => return Err(MiniError::invalid("radii must have four numbers.")),
            };
            let phase = match v.get("phase") {
                None => PagePlacement::Commit,
                Some(Value::String(s)) if s == "preflight" => {
                    let ticket = v.get("ticket").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok())
                        .ok_or_else(|| MiniError::invalid("Invalid page resize ticket."))?;
                    PagePlacement::Preflight(ticket)
                }
                Some(Value::String(s)) if s == "prepare" => PagePlacement::Prepare,
                Some(Value::String(s)) if s == "slide" => PagePlacement::Slide,
                _ => return Err(MiniError::invalid("Invalid webview placement phase.")),
            };
            Ok(ShellIpc::WebviewBounds { phase, id, view_instance, bounds: crate::ops::Bounds { x, y, w, h }, corners })
        }
        Some("webview.slide") => {
            let from_x = v.get("fromX").and_then(|x| x.as_f64()).filter(|x| x.is_finite() && x.abs() <= MAX_COORD).ok_or_else(|| MiniError::invalid("fromX must be a finite number."))?;
            let to_x = v.get("toX").and_then(|x| x.as_f64()).filter(|x| x.is_finite() && x.abs() <= MAX_COORD).ok_or_else(|| MiniError::invalid("toX must be a finite number."))?;
            let duration_ms = v.get("durationMs").and_then(|x| x.as_f64()).filter(|x| x.is_finite() && *x >= 1.0 && *x <= 1000.0).ok_or_else(|| MiniError::invalid("durationMs must be between 1 and 1000."))?;
            let hold = v.get("hold").and_then(|x| x.as_bool()).unwrap_or(false);
            Ok(ShellIpc::WebviewSlide { from_x, to_x, duration_ms, hold })
        }
        Some("runtime.send") => Ok(ShellIpc::RuntimeSend(parse_runtime_send(&v)?)),
        Some("runtime.absorbed") => parse_runtime_absorbed(&v),
        Some("runtime.focus") => Ok(ShellIpc::RuntimeFocus { window_id: parse_window_id(&v, "windowId")? }),
        Some("runtime.showTab") => {
            let id = v.get("id").and_then(|x| x.as_str()).filter(|s| !s.is_empty() && s.chars().count() <= MAX_ROW_ID && !s.chars().any(char::is_control)).ok_or_else(|| MiniError::invalid("id is not a tab's id."))?;
            Ok(ShellIpc::RuntimeShowTab { window_id: parse_window_id(&v, "windowId")?, id: id.to_string() })
        }
        Some("runtime.pull") => Ok(ShellIpc::RuntimePull { window_id: parse_window_id(&v, "windowId")?, edge: parse_edge(&v, Some(AbsorbEdge::Auto))? }),
        Some("view.closed") => Ok(ShellIpc::ViewClosed { view_instance: parse_instance_id(&v, "viewInstance")? }),
        Some("app.stopped") => Ok(ShellIpc::AppStopped { app_id: parse_app_id(&v, "appId")? }),
        Some("occlude") => Ok(ShellIpc::Occlude {
            on: v.get("on").and_then(Value::as_bool).ok_or_else(|| MiniError::invalid("on must be true or false."))?,
            lift: overlay_flag(&v, "lift")?,
            backdrop: overlay_flag(&v, "backdrop")?,
            region: v.get("rects").map(|_| parse_region(&v)).transpose()?,
        }),
        Some("overlayRects") => parse_overlay_rects(&v),
        Some("occlusionPainted") => match v.get("seq").and_then(|o| o.as_u64()) {
            Some(seq) => Ok(ShellIpc::OcclusionPainted { seq }),
            None => Err(MiniError::invalid("seq must be a whole number.")),
        },
        Some("viewport") => {
            let n = |k: &str| v.get(k).and_then(|x| x.as_f64()).filter(|x| x.is_finite() && *x > 0.0 && *x < 100_000.0);
            match (n("w"), n("h")) {
                (Some(w), Some(h)) => Ok(ShellIpc::Viewport { w, h }),
                _ => Err(MiniError::invalid("w and h must be positive numbers.")),
            }
        }
        Some(t @ ("shortcut.register" | "shortcut.unregister")) => {
            let name = v.get("name").and_then(|x| x.as_str()).filter(|x| !x.is_empty() && x.len() <= 32 && x.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))).ok_or_else(|| MiniError::invalid("name is not a valid shortcut name."))?.to_string();
            if t == "shortcut.unregister" {
                return Ok(ShellIpc::Shortcut(ShortcutIpc::Unregister { name }));
            }
            let accelerator = v.get("accelerator").and_then(|x| x.as_str()).filter(|x| !x.is_empty() && x.len() <= 64 && !x.chars().any(|c| c.is_control())).ok_or_else(|| MiniError::invalid("accelerator must be a short text."))?.to_string();
            Ok(ShellIpc::Shortcut(ShortcutIpc::Register { name, accelerator }))
        }
        Some("palette.close") => Ok(ShellIpc::PaletteClose),
        Some("palette.ready") => Ok(ShellIpc::PaletteReady),
        Some("palette.dispatch") => {
            let payload = v.get("payload").filter(|p| p.is_object()).cloned().ok_or_else(|| MiniError::invalid("payload must be an object."))?;
            Ok(ShellIpc::PaletteDispatch { payload })
        }
        Some("menubar.close") => Ok(ShellIpc::MenubarClose),
        Some("island.ready") => Ok(ShellIpc::IslandReady),
        Some("island.expand") => {
            let expanded = v.get("expanded").and_then(|x| x.as_bool()).ok_or_else(|| MiniError::invalid("expanded must be true or false."))?;
            Ok(ShellIpc::IslandExpand { expanded })
        }
        Some("livecard.open") => {
            let pair = |v: &Value, a: &str, b: &str| {
                let n = |k: &str| v.get(k).and_then(|x| x.as_f64()).filter(|n| n.is_finite() && *n >= 0.0);
                Some((n(a)?, n(b)?))
            };
            let size = pair(&v, "w", "h").ok_or_else(|| MiniError::invalid("w and h must be numbers."))?;
            let held = match v.get("held") {
                None | Some(Value::Null) => None,
                Some(at) => Some(pair(at, "x", "y").ok_or_else(|| MiniError::invalid("held must be {x, y}."))?),
            };
            let back = v.get("back").and_then(|x| x.as_bool()).unwrap_or(false);
            Ok(ShellIpc::LiveCardOpen { size, held, back })
        }
        Some("livecard.carry") => Ok(ShellIpc::LiveCardCarry),
        Some("livecard.drop") => Ok(ShellIpc::LiveCardDrop),
        Some("livecard.close") => Ok(ShellIpc::LiveCardClose),
        Some("menubar.ready") => Ok(ShellIpc::MenubarReady),
        Some("menubar.toggle") => Ok(ShellIpc::MenubarToggle),
        Some("menubar.drag") => Ok(ShellIpc::MenubarDrag),
        Some("menubar.keep") => Ok(ShellIpc::MenubarKeep),
        Some("menubar.hold") => v.get("on").and_then(|x| x.as_bool()).map(|on| ShellIpc::MenubarHold { on }).ok_or_else(|| MiniError::invalid("on must be true or false.")),
        Some("menubar.asking") => v.get("on").and_then(|x| x.as_bool()).map(|on| ShellIpc::MenubarAsking { on }).ok_or_else(|| MiniError::invalid("on must be true or false.")),
        Some("menubar.mic.settings") => Ok(ShellIpc::MenubarMicSettings),
        Some("menubar.unfolding") => Ok(ShellIpc::MenubarUnfolding),
        Some("menubar.unfolded") => Ok(ShellIpc::MenubarUnfolded),
        Some("menubar.folding") => Ok(ShellIpc::MenubarFolding),
        Some("menubar.folded") => Ok(ShellIpc::MenubarFolded),
        Some("menubar.size") => {
            let height = v.get("height").and_then(|x| x.as_f64()).filter(|h| h.is_finite() && *h > 0.0).ok_or_else(|| MiniError::invalid("height must be a number above 0."))?;
            Ok(ShellIpc::MenubarSize { height })
        }
        Some("menubar.picture") => {
            let want = v.get("what").and_then(|x| x.as_str()).and_then(crate::screen_picture::Want::from_id).ok_or_else(|| MiniError::invalid("what must be window, area or screen."))?;
            Ok(ShellIpc::MenubarPicture { want })
        }
        Some("menubar.picture.settings") => Ok(ShellIpc::MenubarPictureSettings),
        Some("menubar.picture.lab") => v.get("on").and_then(|x| x.as_bool()).map(|on| ShellIpc::MenubarPictureLab { on }).ok_or_else(|| MiniError::invalid("on must be true or false.")),
        Some("menubar.files") => Ok(ShellIpc::MenubarFiles),
        Some("folder.pick") => Ok(ShellIpc::FolderPick { id: glance_id(&v)? }),
        Some("menubar.action") => {
            let op = v.get("op").and_then(|x| x.as_str()).filter(|s| is_id(s, false)).ok_or_else(|| MiniError::invalid("op is required."))?.to_string();
            let params = v.get("params").filter(|p| !p.is_null()).cloned();
            Ok(ShellIpc::MenubarAction { op, params })
        }
        Some("glance") => {
            let model = v.get("model").filter(|m| m.is_object()).cloned().ok_or_else(|| MiniError::invalid("model must be an object."))?;
            Ok(ShellIpc::Glance { model })
        }
        Some("glance.act") => {
            let id = glance_id(&v)?;
            let act = v.get("act").filter(|a| a.is_object()).cloned().ok_or_else(|| MiniError::invalid("act must be an object."))?;
            Ok(ShellIpc::GlanceAct { id, act })
        }
        Some("glance.result") => {
            let id = glance_id(&v)?;
            let to = v.get("to").and_then(|x| x.as_str()).filter(|s| is_id(s, false)).ok_or_else(|| MiniError::invalid("to is required."))?.to_string();
            let ok = v.get("ok").and_then(Value::as_bool).ok_or_else(|| MiniError::invalid("ok is required."))?;
            let message = v.get("message").and_then(|x| x.as_str()).map(|m| m.chars().take(MAX_GLANCE_MESSAGE).collect());
            Ok(ShellIpc::GlanceResult { to, id, ok, message })
        }
        Some("window.tile") => {
            let op = v.get("op").and_then(|x| x.as_str()).ok_or_else(|| MiniError::invalid("op is required."))?;
            Ok(ShellIpc::WindowTile { op: parse_tile_op(op)? })
        }
        Some("system.appIcons") => Ok(ShellIpc::SystemAppIcons),
        Some("system.launchApp") => {
            let path = v.get("path").and_then(|x| x.as_str()).filter(|s| !s.is_empty() && s.len() <= 1024 && !s.chars().any(|c| c.is_control())).ok_or_else(|| MiniError::invalid("path is required."))?.to_string();
            Ok(ShellIpc::LaunchSystemApp { path })
        }
        Some("clipboard.clear") => Ok(ShellIpc::ClipboardClear),
        Some("menu.app") => {
            let title = v.get("title").and_then(|x| x.as_str()).map(clean_text).filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "App".to_string());
            let items = parse_app_menu_items(&v)?;
            Ok(ShellIpc::AppMenuSync { title, items })
        }
        Some("glass") => parse_glass(&v).map(ShellIpc::Glass),
        Some("pageKeys") => parse_page_keys(&v).map(ShellIpc::PageKeys),
        Some("openExternal") => {
            let url = v.get("url").and_then(|u| u.as_str()).ok_or_else(|| MiniError::invalid("url is required."))?;
            Ok(ShellIpc::OpenExternal(validate_external_url(url)?))
        }
        Some("environment.switch") => {
            // Any string: an id of the wrong shape is answered `unknown` like any other id that names nothing (see
            // `Native::switch_environment`), rather than dropped here unanswered. The body is already size-capped.
            let id = v.get("id").and_then(|x| x.as_str()).ok_or_else(|| MiniError::invalid("id is required."))?;
            Ok(ShellIpc::EnvironmentSwitch { id: id.to_string() })
        }
        _ => Err(MiniError::invalid("Unknown message type.")),
    }
}

/// A fresh per-launch IPC nonce (32 random bytes, hex).
pub fn new_nonce() -> String {
    let mut b = [0u8; 32];
    #[cfg(windows)]
    let ok = crate::win::fill_random(&mut b);
    #[cfg(not(windows))]
    let ok = {
        use std::io::Read;
        std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).is_ok()
    };
    if !ok {
        // Fallback: std's randomly seeded hasher, several rounds.
        use std::hash::{BuildHasher, Hasher};
        for chunk in b.chunks_mut(8) {
            let mut h = std::collections::hash_map::RandomState::new().build_hasher();
            h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
            chunk.copy_from_slice(&h.finish().to_le_bytes()[..chunk.len()]);
        }
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Unwrap `{"n": nonce, "m": message}` as sent by the shell's init script (main frame only). Messages
/// without the right nonce (from app iframes, which can reach WebKit's handler directly) are `None`.
pub fn open_envelope(body: &str, nonce: &str) -> Option<String> {
    if body.len() > MAX_ENVELOPE || nonce.is_empty() {
        return None;
    }
    #[derive(Deserialize)]
    struct Envelope<'a> {
        #[serde(borrow)]
        n: std::borrow::Cow<'a, str>,
        m: String,
    }
    let env: Envelope<'_> = serde_json::from_str(body).ok()?;
    // Constant-time compare.
    let (a, b) = (env.n.as_bytes(), nonce.as_bytes());
    if a.len() != b.len() || a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) != 0 {
        return None;
    }
    Some(env.m)
}

/// Program and arguments that open `url` in the system browser. `url` must already be validated.
/// (Windows opens links with `ShellExecute` instead, which takes no command line.)
#[cfg(not(windows))]
pub fn external_command(url: &str) -> (&'static str, Vec<String>) {
    if mini_host::os::Os::current().is_mac() {
        ("open", vec![url.to_string()])
    } else {
        ("xdg-open", vec![url.to_string()])
    }
}

/// Open an http(s) link in the system browser. No shell is involved.
pub fn open_external(url: &str) -> MiniResult<()> {
    let url = validate_external_url(url)?;
    #[cfg(windows)]
    return crate::win::open_external(&url).map_err(|e| MiniError::internal(format!("Could not open the link: {e}")));
    #[cfg(not(windows))]
    open_with_command(&url)
}

/// Open a link pressed in this computer's own shell or in an app Mini came with: a web link in the system browser, a mail,
/// phone or message link ([`crate::ops::validate_contact_url`]) in the app the system keeps for it. Another computer's
/// shell gets web links only ([`remote_link_allowed`]), and so does the `openExternal` message.
pub fn open_pressed_link(url: &str) -> MiniResult<()> {
    let Ok(url) = crate::ops::validate_contact_url(url) else { return open_external(url) };
    #[cfg(windows)]
    return crate::win::open_external(&url).map_err(|e| MiniError::internal(format!("Could not open the link: {e}")));
    #[cfg(not(windows))]
    open_with_command(&url)
}

#[cfg(not(windows))]
fn open_with_command(url: &str) -> MiniResult<()> {
    let (program, args) = external_command(url);
    let mut child = std::process::Command::new(program)
        .args(&args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| MiniError::internal(format!("Could not open the link ({program}): {e}")))?;
    // Reap the child so it does not linger as a zombie.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_closed_view_is_named_by_its_instance_id_not_a_window_id() {
        // The shell's view ids look like `v_lz3k9a1x2b`, a pop-out's like `pop_win_1.v_abc`: both are instances of pages.
        for id in ["v_lz3k9a1x2b", "pop_win_1", "pop_win_2.v_abc12", "main", "win_3"] {
            assert_eq!(parse(&format!(r#"{{"type":"view.closed","viewInstance":"{id}"}}"#)).unwrap(), ShellIpc::ViewClosed { view_instance: id.into() }, "{id}");
        }
        for bad in [r#"{"type":"view.closed"}"#, r#"{"type":"view.closed","viewInstance":""}"#, r#"{"type":"view.closed","viewInstance":7}"#, r#"{"type":"view.closed","viewInstance":"a\nb"}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        let long = format!(r#"{{"type":"view.closed","viewInstance":"{}"}}"#, "v".repeat(129));
        assert!(parse(&long).is_err());
    }

    #[test]
    fn a_stopped_app_is_named_by_its_id() {
        assert_eq!(parse(r#"{"type":"app.stopped","appId":"dev.mini.browser"}"#).unwrap(), ShellIpc::AppStopped { app_id: "dev.mini.browser".into() });
        for bad in [r#"{"type":"app.stopped"}"#, r#"{"type":"app.stopped","appId":""}"#, r#"{"type":"app.stopped","appId":"a b"}"#, r#"{"type":"app.stopped","appId":3}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn window_ops_parse() {
        for (op, want) in [("minimize", WindowOp::Minimize), ("zoom", WindowOp::Zoom), ("titleDoubleClick", WindowOp::TitleDoubleClick), ("close", WindowOp::Close), ("startDrag", WindowOp::StartDrag), ("firstPaint", WindowOp::FirstPaint), ("moveBack", WindowOp::MoveBack)] {
            assert_eq!(parse(&format!(r#"{{"type":"window","op":"{op}"}}"#)).unwrap(), ShellIpc::Window(want));
        }
        assert!(parse(r#"{"type":"window"}"#).is_err());
    }

    #[test]
    fn window_fullscreen_parses_a_boolean_only() {
        assert_eq!(parse(r#"{"type":"window","op":"pageKeyboard","instance":"v_1"}"#).unwrap(), ShellIpc::Window(WindowOp::PageKeyboard("v_1".into())));
        assert!(parse(r#"{"type":"window","op":"pageKeyboard"}"#).is_err());
        assert!(parse(r#"{"type":"window","op":"pageKeyboard","instance":""}"#).is_err());
        assert_eq!(parse(r#"{"type":"window","op":"fullscreen","value":true}"#).unwrap(), ShellIpc::Window(WindowOp::FullScreen(true)));
        assert_eq!(parse(r#"{"type":"window","op":"fullscreen","value":false}"#).unwrap(), ShellIpc::Window(WindowOp::FullScreen(false)));
        for bad in [
            r#"{"type":"window","op":"fullscreen"}"#,
            r#"{"type":"window","op":"fullscreen","value":"yes"}"#,
            r#"{"type":"window","op":"fullscreen","value":1}"#,
            r#"{"type":"window","op":"fullscreen","value":null}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn window_float_parses_a_boolean_only() {
        assert_eq!(parse(r#"{"type":"window","op":"float","value":true}"#).unwrap(), ShellIpc::Window(WindowOp::Float(true)));
        assert_eq!(parse(r#"{"type":"window","op":"float","value":false}"#).unwrap(), ShellIpc::Window(WindowOp::Float(false)));
        assert_eq!(parse(r#"{"type":"window","op":"fit","h":120}"#).unwrap(), ShellIpc::Window(WindowOp::Fit(120.0)));
        assert!(parse(r#"{"type":"window","op":"fit","h":-1}"#).is_err());
        assert_eq!(parse(r#"{"type":"window","op":"unsaved","value":true}"#).unwrap(), ShellIpc::Window(WindowOp::Unsaved(true)));
        assert!(parse(r#"{"type":"window","op":"unsaved"}"#).is_err());
        assert_eq!(parse(r#"{"type":"window","op":"forceGlass","value":true}"#).unwrap(), ShellIpc::Window(WindowOp::ForceGlass(true)));
        assert_eq!(parse(r#"{"type":"window","op":"forceGlass","value":false}"#).unwrap(), ShellIpc::Window(WindowOp::ForceGlass(false)));
        assert!(parse(r#"{"type":"window","op":"forceGlass","value":"full"}"#).is_err());
        for bad in [r#"{"type":"window","op":"float"}"#, r#"{"type":"window","op":"float","value":"yes"}"#, r#"{"type":"window","op":"float","value":1}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn shell_console_lines_parse() {
        assert_eq!(parse(r#"{"type":"log","level":"warn","text":"a b"}"#).unwrap(), ShellIpc::Log { error: false, text: "a b".into() });
        assert_eq!(parse(r#"{"type":"log","level":"error","text":"x\ny"}"#).unwrap(), ShellIpc::Log { error: true, text: "x y".into() });
        let long = format!(r#"{{"type":"log","level":"warn","text":"{}"}}"#, "z".repeat(9000));
        assert!(parse(&long).is_err(), "over the message limit");
        let capped = format!(r#"{{"type":"log","level":"warn","text":"{}"}}"#, "z".repeat(3000));
        match parse(&capped).unwrap() {
            ShellIpc::Log { text, .. } => assert_eq!(text.len(), MAX_LOG_TEXT),
            other => panic!("{other:?}"),
        }
        for bad in [r#"{"type":"log","level":"info","text":"x"}"#, r#"{"type":"log","text":"x"}"#, r#"{"type":"log","level":"warn","text":7}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn parses_environment_switch() {
        assert_eq!(parse(r#"{"type":"environment.switch","id":"env_0123456789ab"}"#).unwrap(), ShellIpc::EnvironmentSwitch { id: "env_0123456789ab".into() });
        assert_eq!(parse(r#"{"type":"environment.switch","id":"local"}"#).unwrap(), ShellIpc::EnvironmentSwitch { id: LOCAL_ENVIRONMENT.into() });
    }

    #[test]
    fn environment_switch_without_an_id_is_rejected() {
        for bad in [r#"{"type":"environment.switch"}"#, r#"{"type":"environment.switch","id":7}"#, r#"{"type":"environment.switch","id":null}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        // An id of the wrong shape still reaches the desktop, which answers it `unknown`.
        let long = "a".repeat(MAX_ENVIRONMENT_ID + 1);
        for id in ["", "env/../x", "a b", long.as_str()] {
            let body = serde_json::json!({ "type": "environment.switch", "id": id }).to_string();
            assert_eq!(parse(&body).unwrap(), ShellIpc::EnvironmentSwitch { id: id.into() }, "{id}");
            assert!(!is_environment_id(id), "{id}");
        }
    }

    #[test]
    fn shortcut_requests_parse() {
        assert_eq!(
            parse(r#"{"type":"shortcut.register","name":"voice","accelerator":"Control+Alt+Shift+Super+KeyM"}"#).unwrap(),
            ShellIpc::Shortcut(ShortcutIpc::Register { name: "voice".into(), accelerator: "Control+Alt+Shift+Super+KeyM".into() })
        );
        assert_eq!(parse(r#"{"type":"shortcut.unregister","name":"voice"}"#).unwrap(), ShellIpc::Shortcut(ShortcutIpc::Unregister { name: "voice".into() }));
        for bad in [r#"{"type":"shortcut.register","name":"voice"}"#, r#"{"type":"shortcut.register","accelerator":"Control+KeyM"}"#, r#"{"type":"shortcut.register","name":"a b","accelerator":"Control+KeyM"}"#, r#"{"type":"shortcut.register","name":"v","accelerator":7}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn open_external_accepts_only_web_links() {
        assert_eq!(parse(r#"{"type":"openExternal","url":"https://example.com/a"}"#).unwrap(), ShellIpc::OpenExternal("https://example.com/a".into()));
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "mailto:a@b.c", "--help", "https://a b"] {
            let msg = serde_json::json!({"type": "openExternal", "url": bad}).to_string();
            assert!(parse(&msg).is_err(), "{bad}");
        }
        assert!(parse(r#"{"type":"openExternal"}"#).is_err());
    }

    #[test]
    fn only_messages_with_the_nonce_are_accepted() {
        let nonce = new_nonce();
        assert_eq!(nonce.len(), 64);
        assert_ne!(nonce, new_nonce());
        let inner = r#"{"type":"window","op":"close"}"#;
        let env = serde_json::json!({"n": nonce, "m": inner}).to_string();
        assert_eq!(open_envelope(&env, &nonce).as_deref(), Some(inner));
        // what an app iframe can send: the bare message, or a guessed nonce
        assert!(open_envelope(inner, &nonce).is_none());
        assert!(open_envelope(&serde_json::json!({"n": "0".repeat(64), "m": inner}).to_string(), &nonce).is_none());
        assert!(open_envelope(&serde_json::json!({"m": inner}).to_string(), &nonce).is_none());
        assert!(open_envelope(&serde_json::json!({"n": "", "m": inner}).to_string(), "").is_none());
    }

    #[test]
    fn occlusion_and_viewport_messages_parse() {
        assert_eq!(parse(r#"{"type":"occlude","on":true}"#).unwrap(), ShellIpc::Occlude { on: true, lift: false, backdrop: false, region: None });
        assert_eq!(parse(r#"{"type":"occlude","on":false}"#).unwrap(), ShellIpc::Occlude { on: false, lift: false, backdrop: false, region: None });
        assert!(parse(r#"{"type":"occlude","on":"yes"}"#).is_err());
        assert!(parse(r#"{"type":"occlude"}"#).is_err());
        assert_eq!(parse(r#"{"type":"occlude","on":true,"lift":true}"#).unwrap(), ShellIpc::Occlude { on: true, lift: true, backdrop: false, region: None });
        assert!(parse(r#"{"type":"occlude","on":true,"lift":1}"#).is_err());
        assert_eq!(parse(r#"{"type":"occlude","on":true,"backdrop":true}"#).unwrap(), ShellIpc::Occlude { on: true, lift: false, backdrop: true, region: None });
        assert_eq!(parse(r#"{"type":"occlude","on":true,"lift":true,"backdrop":true}"#).unwrap(), ShellIpc::Occlude { on: true, lift: true, backdrop: true, region: None });
        assert_eq!(parse(r#"{"type":"occlude","on":false,"backdrop":false}"#).unwrap(), ShellIpc::Occlude { on: false, lift: false, backdrop: false, region: None });
        let over = Region { boxes: vec![OverlayBox { rect: Rect { x: 4.0, y: 10.0, w: 200.0, h: 80.0 }, radius: 12.0 }], modal: true, keyboard: true };
        assert_eq!(
            parse(r#"{"type":"occlude","on":true,"lift":true,"backdrop":true,"rects":[{"x":4,"y":10,"w":200,"h":80,"r":12}],"modal":true,"keyboard":true}"#).unwrap(),
            ShellIpc::Occlude { on: true, lift: true, backdrop: true, region: Some(over) }
        );
        assert!(parse(r#"{"type":"occlude","on":true,"lift":true,"rects":[{"x":4}]}"#).is_err());
        for invalid in ["null", "1", r#""true""#, "[]", "{}"] {
            assert!(parse(&format!(r#"{{"type":"occlude","on":true,"backdrop":{invalid}}}"#)).is_err());
        }
        let msg = parse(r#"{"type":"overlayRects","seq":2,"rects":[{"x":-4,"y":10,"w":200,"h":80.5,"r":12},{"x":0,"y":0,"w":10,"h":10}],"modal":true,"keyboard":true}"#).unwrap();
        let boxes = vec![OverlayBox { rect: Rect { x: -4.0, y: 10.0, w: 200.0, h: 80.5 }, radius: 12.0 }, OverlayBox { rect: Rect { x: 0.0, y: 0.0, w: 10.0, h: 10.0 }, radius: 0.0 }];
        assert_eq!(msg, ShellIpc::OverlayRects { seq: 2, region: Region { boxes, modal: true, keyboard: true } });
        assert_eq!(parse(r#"{"type":"overlayRects","seq":1,"rects":[]}"#).unwrap(), ShellIpc::OverlayRects { seq: 1, region: Region::default() });
        for bad in [
            r#"{"type":"overlayRects","rects":[]}"#,
            r#"{"type":"overlayRects","seq":1}"#,
            r#"{"type":"overlayRects","seq":1,"rects":[{"x":0,"y":0,"w":-1,"h":1}]}"#,
            r#"{"type":"overlayRects","seq":1,"rects":[{"x":0,"y":0,"w":1}]}"#,
            r#"{"type":"overlayRects","seq":1,"rects":[{"x":0,"y":0,"w":1,"h":1,"r":"8px"}]}"#,
            r#"{"type":"overlayRects","seq":1,"rects":[],"modal":"yes"}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        let many = format!(r#"{{"type":"overlayRects","seq":1,"rects":[{}]}}"#, vec![r#"{"x":0,"y":0,"w":1,"h":1}"#; MAX_OVERLAY_BOXES + 1].join(","));
        assert!(parse(&many).is_err());
        assert_eq!(parse(r#"{"type":"occlusionPainted","seq":3}"#).unwrap(), ShellIpc::OcclusionPainted { seq: 3 });
        assert!(parse(r#"{"type":"occlusionPainted","seq":-1}"#).is_err());
        assert_eq!(parse(r#"{"type":"viewport","w":1280,"h":772.5}"#).unwrap(), ShellIpc::Viewport { w: 1280.0, h: 772.5 });
        assert!(parse(r#"{"type":"viewport","w":0,"h":10}"#).is_err());
        assert_eq!(parse(r#"{"type":"window","op":"appearance","value":"dark"}"#).unwrap(), ShellIpc::Window(WindowOp::Appearance(Appearance::Dark)));
        assert!(parse(r#"{"type":"window","op":"appearance","value":"pink"}"#).is_err());
        assert_eq!(parse(r##"{"type":"window","op":"ground","value":"#ebebea","scheme":"light"}"##).unwrap(), ShellIpc::Window(WindowOp::Ground(crate::window_state::Ground { rgb: [235, 235, 234], dark: false, edge: None })));
        assert_eq!(
            parse(r##"{"type":"window","op":"ground","value":"#fafafb","scheme":"light","edge":"#f2f2f3"}"##).unwrap(),
            ShellIpc::Window(WindowOp::Ground(crate::window_state::Ground { rgb: [250, 250, 251], dark: false, edge: Some([242, 242, 243]) }))
        );
        assert!(parse(r##"{"type":"window","op":"ground","value":"red","scheme":"light"}"##).is_err());
        assert!(parse(r##"{"type":"window","op":"ground","value":"#ebebea"}"##).is_err());
        use crate::unfold_dock::{Motion, Pref};
        assert_eq!(
            parse(r##"{"type":"window","op":"unfold","on":true,"motion":"full","warm":"#fc9e3d"}"##).unwrap(),
            ShellIpc::Window(WindowOp::Unfold(Pref { on: true, motion: Motion::Full, warm: Some([0xfc, 0x9e, 0x3d]) }))
        );
        assert_eq!(parse(r#"{"type":"window","op":"unfold","on":false}"#).unwrap(), ShellIpc::Window(WindowOp::Unfold(Pref::default())));
        assert_eq!(
            parse(r#"{"type":"window","op":"unfold","on":true,"motion":"system","play":true}"#).unwrap(),
            ShellIpc::Window(WindowOp::UnfoldPlay(Pref { on: true, motion: Motion::System, warm: None }))
        );
        assert!(parse(r#"{"type":"window","op":"unfold","on":"yes"}"#).is_err());
        use crate::window_state::Backdrop;
        assert_eq!(parse(r#"{"type":"window","op":"backdrop"}"#).unwrap(), ShellIpc::Window(WindowOp::Backdrop(None)));
        assert_eq!(parse(r#"{"type":"window","op":"backdrop","value":null}"#).unwrap(), ShellIpc::Window(WindowOp::Backdrop(None)));
        assert_eq!(parse(r#"{"type":"window","op":"backdrop","value":"mica"}"#).unwrap(), ShellIpc::Window(WindowOp::Backdrop(Some(Backdrop::Mica))));
        assert_eq!(parse(r#"{"type":"window","op":"backdrop","value":"none"}"#).unwrap(), ShellIpc::Window(WindowOp::Backdrop(Some(Backdrop::None))));
        assert!(parse(r#"{"type":"window","op":"backdrop","value":"tabbed"}"#).is_err());
        assert!(parse(r#"{"type":"window","op":"backdrop","value":1}"#).is_err());
    }

    #[test]
    fn a_glance_model_may_carry_a_conversation_and_nothing_else_grows() {
        let long = "x".repeat(MAX_RUNTIME_BODY - 200);
        assert!(matches!(parse(&format!(r#"{{"type":"glance","model":{{"v":1,"pad":"{long}"}}}}"#)).unwrap(), ShellIpc::Glance { .. }));
        assert!(parse(&format!(r#"{{"type":"glance","model":{{"v":1,"pad":"{long}{long}"}}}}"#)).is_err());
        assert!(parse(&format!(r#"{{"type":"glance.act","id":"g1","act":{{"kind":"ask","text":"{long}"}}}}"#)).is_err());
    }

    #[test]
    fn only_a_message_to_the_agent_with_files_may_be_long() {
        let msg = |act: Value| {
            // The order the shell writes: `type` first.
            format!(r#"{{"type":"glance.act","id":"g1","act":{act}}}"#)
        };
        let file = |n: usize| serde_json::json!({ "name": "Copied picture", "mimeType": "image/png", "data": "A".repeat(n) });
        let ask = |to: &str, files: Vec<Value>| serde_json::json!({ "kind": "ask", "to": to, "text": "what is this?", "files": files });
        let big = msg(ask("agent", vec![file(600_000), file(600_000), file(600_000)]));
        assert!(matches!(parse(&big).unwrap(), ShellIpc::GlanceAct { .. }));
        let nonce = "a".repeat(64);
        assert_eq!(open_envelope(&serde_json::json!({ "n": nonce, "m": big }).to_string(), &nonce).as_deref(), Some(big.as_str()));
        assert!(parse(&msg(ask("agent", vec![file(MAX_ASK_BODY)]))).is_err(), "over the limit");
        assert!(parse(&msg(ask("notes", vec![file(20_000)]))).is_err(), "only the agent takes files");
        let mic = |op: &str, pad: usize| serde_json::json!({ "kind": "mic", "id": "m1", "said": { "op": op, "mime": "audio/webm", "audio": "A".repeat(600_000), "x": "p".repeat(pad) } });
        assert!(matches!(parse(&msg(mic("clip", 0))).unwrap(), ShellIpc::GlanceAct { .. }), "what the person said");
        assert!(parse(&msg(mic("level", 0))).is_err());
        assert!(parse(&msg(mic("clip", 20_000))).is_err(), "only the recording is long");
        assert!(parse(&msg(serde_json::json!({ "kind": "decide", "id": "r1", "decision": "allow", "files": [file(20_000)] }))).is_err());
        assert!(parse(&msg(serde_json::json!({ "kind": "ask", "to": "agent", "text": "x".repeat(20_000), "files": [file(4)] }))).is_err(), "the words stay short");
        assert!(parse(&msg(serde_json::json!({ "kind": "ask", "to": "agent", "text": "x", "files": [], "pad": "p".repeat(20_000) }))).is_err());
        assert!(parse(&serde_json::json!({ "type": "runtime.send", "pad": "p".repeat(MAX_RUNTIME_BODY + 1) }).to_string()).is_err());
    }

    #[test]
    fn junk_is_rejected() {
        assert!(parse("").is_err());
        assert!(parse("null").is_err());
        assert!(parse(r#"{"type":"shell","cmd":"rm -rf /"}"#).is_err());
        assert!(parse(&"x".repeat(MAX_BODY + 1)).is_err());
    }

    #[cfg(not(windows))]
    #[test]
    fn external_command_passes_the_url_as_a_single_argument() {
        let (prog, args) = external_command("https://example.com/?a=1&b=$(id)");
        assert!(prog == "open" || prog == "xdg-open");
        assert_eq!(args, vec!["https://example.com/?a=1&b=$(id)".to_string()]);
    }

    #[test]
    fn window_open_is_validated() {
        let ok = parse(r#"{"type":"window.open","appId":"dev.mini.notes","viewId":"main","params":{"note":"n_1"},"title":"Notes","nonce":"w-1_a"}"#).unwrap();
        assert_eq!(
            ok,
            ShellIpc::OpenWindow(WindowRequest {
                app_id: "dev.mini.notes".into(),
                view_id: "main".into(),
                params: Some(serde_json::json!({"note": "n_1"})),
                title: "Notes".into(),
                nonce: "w-1_a".into(),
                new_instance: false,
                instance: None,
            })
        );
        let targeted = parse(r#"{"type":"window.open","appId":"dev.mini.browser","viewId":"main","params":{"tabId":"t1"},"title":"Browser","nonce":"w-2","newInstance":true,"instance":"pop_win_2"}"#).unwrap();
        assert_eq!(
            targeted,
            ShellIpc::OpenWindow(WindowRequest {
                app_id: "dev.mini.browser".into(),
                view_id: "main".into(),
                params: Some(serde_json::json!({"tabId": "t1"})),
                title: "Browser".into(),
                nonce: "w-2".into(),
                new_instance: true,
                instance: Some("pop_win_2".into()),
            })
        );
        // params and title are optional; the title falls back to the app id, control characters go
        let min = parse(r#"{"type":"window.open","appId":"core","viewId":"settings","nonce":"n1","title":"  \u0007 "}"#).unwrap();
        let ShellIpc::OpenWindow(r) = min else { panic!("not a window request") };
        assert_eq!((r.params, r.title.as_str(), r.new_instance, r.instance), (None, "core", false, None));
        let long = format!(r#"{{"type":"window.open","appId":"a","viewId":"v","nonce":"n","title":"{}"}}"#, "x".repeat(500));
        let ShellIpc::OpenWindow(r) = parse(&long).unwrap() else { panic!() };
        assert_eq!(r.title.len(), 200);
        // everything the desktop puts in a URL or a window table is checked
        for bad in [
            r#"{"type":"window.open","viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v"}"#,
            r#"{"type":"window.open","appId":"a/../b","viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a b","viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"x/y","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v","nonce":"bad nonce"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v","nonce":""}"#,
            r#"{"type":"window.open","appId":"-a","viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":1,"viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v","nonce":"n","newInstance":"yes"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v","nonce":"n","instance":"bad id"}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        let big = serde_json::json!({"type":"window.open","appId":"a","viewId":"v","nonce":"n","params":{"x":"y".repeat(MAX_WINDOW_PARAMS)}}).to_string();
        assert!(big.len() > MAX_BODY || parse(&big).is_err());
        assert!(parse(&big).is_err());
    }

    #[test]
    fn the_window_list_can_be_asked_for() {
        assert_eq!(parse(r#"{"type":"windows"}"#).unwrap(), ShellIpc::Windows);
    }

    #[test]
    fn window_title_and_move_back_parse() {
        assert_eq!(parse(r#"{"type":"window","op":"title","value":"Notes \u0000 two"}"#).unwrap(), ShellIpc::Window(WindowOp::Title("Notes  two".into())));
        assert!(parse(r#"{"type":"window","op":"title"}"#).is_err());
        assert!(parse(r#"{"type":"window","op":"title","value":3}"#).is_err());
    }

    #[test]
    fn show_main_stage_and_grow_parse() {
        assert_eq!(parse(r#"{"type":"window","op":"showMain"}"#).unwrap(), ShellIpc::Window(WindowOp::ShowMain));
        assert_eq!(parse(r#"{"type":"window","op":"stage","value":"strip","width":300}"#).unwrap(), ShellIpc::Window(WindowOp::Stage(StageOp::Strip { width: Some(300.0) })));
        assert_eq!(parse(r#"{"type":"window","op":"stage","value":"strip"}"#).unwrap(), ShellIpc::Window(WindowOp::Stage(StageOp::Strip { width: None })));
        assert_eq!(parse(r#"{"type":"window","op":"stage","value":"full"}"#).unwrap(), ShellIpc::Window(WindowOp::Stage(StageOp::Full)));
        assert_eq!(parse(r#"{"type":"window","op":"grow","edge":"right","by":420}"#).unwrap(), ShellIpc::Window(WindowOp::Grow { edge: GrowEdge::Right, by: 420.0 }));
        for bad in [
            r#"{"type":"window","op":"stage"}"#,
            r#"{"type":"window","op":"stage","value":"half"}"#,
            r#"{"type":"window","op":"stage","value":"strip","width":"300"}"#,
            r#"{"type":"window","op":"stage","value":"strip","width":0}"#,
            r#"{"type":"window","op":"stage","value":"strip","width":-5}"#,
            r#"{"type":"window","op":"stage","value":"strip","width":1e9}"#,
            r#"{"type":"window","op":"grow","by":420}"#,
            r#"{"type":"window","op":"grow","edge":"up","by":420}"#,
            r#"{"type":"window","op":"grow","edge":"right"}"#,
            r#"{"type":"window","op":"grow","edge":"right","by":0}"#,
            r#"{"type":"window","op":"grow","edge":"right","by":"420"}"#,
            r#"{"type":"window","op":"grow","edge":"right","by":1e9}"#,
            r#"{"type":"window","op":"showmain"}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn runtime_views_are_validated() {
        let ok = parse(r#"{"type":"runtime.views","views":[{"appId":"dev.mini.agent","viewId":"main"},{"appId":"dev.mini.notes","viewId":"list","extra":1}]}"#).unwrap();
        assert_eq!(ok, ShellIpc::RuntimeViews(vec![WindowInfo { app_id: "dev.mini.agent".into(), view_id: "main".into() }, WindowInfo { app_id: "dev.mini.notes".into(), view_id: "list".into() }]));
        assert_eq!(parse(r#"{"type":"runtime.views","views":[]}"#).unwrap(), ShellIpc::RuntimeViews(vec![]));
        let v = r#"{"appId":"a","viewId":"v"}"#;
        assert!(parse(&format!(r#"{{"type":"runtime.views","views":[{v},{v},{v},{v}]}}"#)).is_ok());
        assert!(parse(&format!(r#"{{"type":"runtime.views","views":[{v},{v},{v},{v},{v}]}}"#)).is_err(), "more than 4");
        for bad in [
            r#"{"type":"runtime.views"}"#,
            r#"{"type":"runtime.views","views":{}}"#,
            r#"{"type":"runtime.views","views":[{"viewId":"v"}]}"#,
            r#"{"type":"runtime.views","views":[{"appId":"a"}]}"#,
            r#"{"type":"runtime.views","views":[{"appId":"a/../b","viewId":"v"}]}"#,
            r#"{"type":"runtime.views","views":[{"appId":"a","viewId":"x/y"}]}"#,
            r#"{"type":"runtime.views","views":[{"appId":"a b","viewId":"v"}]}"#,
            r#"{"type":"runtime.views","views":[{"appId":1,"viewId":"v"}]}"#,
            r#"{"type":"runtime.views","views":["a/v"]}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn runtime_send_is_validated() {
        let ok = parse(r#"{"type":"runtime.send","to":"main","edge":"right","nonce":"s-1","closeSource":true,"views":[{"appId":"dev.mini.agent","viewId":"main","params":{"t":"x"},"size":1.5,"handoff":{"title":"Agent \u0007","subtitle":"Thread","secret":"no"},"token":"no"}]}"#).unwrap();
        assert_eq!(
            ok,
            ShellIpc::RuntimeSend(RuntimeSend {
                to: "main".into(),
                edge: AbsorbEdge::Right,
                nonce: "s-1".into(),
                views: vec![serde_json::json!({"appId": "dev.mini.agent", "viewId": "main", "params": {"t": "x"}, "size": 1.5, "handoff": {"title": "Agent ", "subtitle": "Thread"}})],
                close_source: true,
            }),
            "only the transfer's own fields cross"
        );
        let min = parse(r#"{"type":"runtime.send","to":"win_12","edge":"auto","nonce":"n","views":[{"appId":"a","viewId":"v"}]}"#).unwrap();
        let ShellIpc::RuntimeSend(r) = min else { panic!("not a send") };
        assert_eq!((r.to.as_str(), r.edge, r.close_source, r.views.len()), ("win_12", AbsorbEdge::Auto, false, 1));
        for edge in ["left", "right", "dock", "side", "top", "auto"] {
            let ShellIpc::RuntimeSend(r) = parse(&format!(r#"{{"type":"runtime.send","to":"main","edge":"{edge}","nonce":"n","views":[{{"appId":"a","viewId":"v"}}]}}"#)).unwrap() else { panic!() };
            assert_eq!(r.edge.as_str(), edge);
        }
        let v = r#"{"appId":"a","viewId":"v"}"#;
        for bad in [
            // bad `to`
            format!(r#"{{"type":"runtime.send","edge":"auto","nonce":"n","views":[{v}]}}"#),
            format!(r#"{{"type":"runtime.send","to":"win_","edge":"auto","nonce":"n","views":[{v}]}}"#),
            format!(r#"{{"type":"runtime.send","to":"win_1x","edge":"auto","nonce":"n","views":[{v}]}}"#),
            format!(r#"{{"type":"runtime.send","to":"insp_1","edge":"auto","nonce":"n","views":[{v}]}}"#),
            format!(r#"{{"type":"runtime.send","to":"browser:abc","edge":"auto","nonce":"n","views":[{v}]}}"#),
            format!(r#"{{"type":"runtime.send","to":3,"edge":"auto","nonce":"n","views":[{v}]}}"#),
            // bad edge
            format!(r#"{{"type":"runtime.send","to":"main","nonce":"n","views":[{v}]}}"#),
            format!(r#"{{"type":"runtime.send","to":"main","edge":"up","nonce":"n","views":[{v}]}}"#),
            format!(r#"{{"type":"runtime.send","to":"main","edge":1,"nonce":"n","views":[{v}]}}"#),
            // missing or bad nonce
            format!(r#"{{"type":"runtime.send","to":"main","edge":"auto","views":[{v}]}}"#),
            format!(r#"{{"type":"runtime.send","to":"main","edge":"auto","nonce":"bad nonce","views":[{v}]}}"#),
            format!(r#"{{"type":"runtime.send","to":"main","edge":"auto","nonce":"","views":[{v}]}}"#),
            // the count cap: none, or more than 4
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n"}"#.to_string(),
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":[]}"#.to_string(),
            format!(r#"{{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":[{v},{v},{v},{v},{v}]}}"#),
            // bad views
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":["a/v"]}"#.to_string(),
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":[{"appId":"a/../b","viewId":"v"}]}"#.to_string(),
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":[{"appId":"a","viewId":"x/y"}]}"#.to_string(),
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":[{"appId":"a"}]}"#.to_string(),
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":[{"appId":"a","viewId":"v","size":"big"}]}"#.to_string(),
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":[{"appId":"a","viewId":"v","size":-1}]}"#.to_string(),
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":[{"appId":"a","viewId":"v","handoff":"t"}]}"#.to_string(),
            r#"{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","views":[{"appId":"a","viewId":"v","handoff":{"title":3}}]}"#.to_string(),
            format!(r#"{{"type":"runtime.send","to":"main","edge":"auto","nonce":"n","closeSource":"yes","views":[{v}]}}"#),
        ] {
            assert!(parse(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn runtime_send_has_its_own_size_caps() {
        let send = |views: Vec<Value>| serde_json::json!({"type": "runtime.send", "to": "main", "edge": "auto", "nonce": "n", "views": views}).to_string();
        let view = |n: usize| serde_json::json!({"appId": "a", "viewId": "v", "params": {"x": "y".repeat(n)}});
        // four views near the per-view cap are more than any other message may be, and pass
        let big = send(vec![view(7900), view(7900), view(7900), view(7900)]);
        assert!(big.len() > MAX_BODY);
        let ShellIpc::RuntimeSend(r) = parse(&big).unwrap() else { panic!("not a send") };
        assert_eq!(r.views.len(), 4);
        assert!(r.views.iter().all(|v| v.to_string().len() <= MAX_TRANSFER_JSON));
        // one view over the per-view cap does not
        assert!(parse(&send(vec![view(MAX_TRANSFER_JSON)])).is_err());
        // and the whole message is bounded
        assert!(parse(&send(vec![view(MAX_RUNTIME_BODY)])).is_err());
        // no other message borrows the larger limit
        let other = serde_json::json!({"type": "runtime.views", "views": [], "pad": "p".repeat(MAX_BODY)}).to_string();
        assert!(parse(&other).is_err());
        // the envelope lets the largest send through, with its quotes escaped
        let nonce = new_nonce();
        let env = serde_json::json!({"n": nonce, "m": big}).to_string();
        assert_eq!(open_envelope(&env, &nonce).as_deref(), Some(big.as_str()));
    }

    #[test]
    fn runtime_absorbed_focus_and_pull_parse() {
        assert_eq!(parse(r#"{"type":"runtime.absorbed","nonce":"s-1","accepted":[2,0,2]}"#).unwrap(), ShellIpc::RuntimeAbsorbed { nonce: "s-1".into(), accepted: vec![0, 2], reason: None });
        assert_eq!(
            parse(r#"{"type":"runtime.absorbed","nonce":"s-1","accepted":[],"reason":"No room\n here"}"#).unwrap(),
            ShellIpc::RuntimeAbsorbed { nonce: "s-1".into(), accepted: vec![], reason: Some("No room here".into()) }
        );
        for bad in [
            r#"{"type":"runtime.absorbed","accepted":[0]}"#,
            r#"{"type":"runtime.absorbed","nonce":"n"}"#,
            r#"{"type":"runtime.absorbed","nonce":"n","accepted":"all"}"#,
            r#"{"type":"runtime.absorbed","nonce":"n","accepted":[4]}"#,
            r#"{"type":"runtime.absorbed","nonce":"n","accepted":[-1]}"#,
            r#"{"type":"runtime.absorbed","nonce":"n","accepted":[0.5]}"#,
            r#"{"type":"runtime.absorbed","nonce":"n","accepted":[0,1,2,3,0]}"#,
            r#"{"type":"runtime.absorbed","nonce":"bad nonce","accepted":[0]}"#,
            r#"{"type":"runtime.absorbed","nonce":"n","accepted":[0],"reason":7}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert_eq!(parse(r#"{"type":"runtime.focus","windowId":"win_3"}"#).unwrap(), ShellIpc::RuntimeFocus { window_id: "win_3".into() });
        assert_eq!(parse(r#"{"type":"runtime.focus","windowId":"main"}"#).unwrap(), ShellIpc::RuntimeFocus { window_id: "main".into() });
        assert_eq!(parse(r#"{"type":"runtime.pull","windowId":"win_3"}"#).unwrap(), ShellIpc::RuntimePull { window_id: "win_3".into(), edge: AbsorbEdge::Auto });
        assert_eq!(parse(r#"{"type":"runtime.pull","windowId":"main","edge":"left"}"#).unwrap(), ShellIpc::RuntimePull { window_id: "main".into(), edge: AbsorbEdge::Left });
        assert_eq!(parse(r#"{"type":"runtime.showTab","windowId":"main","id":"t_1"}"#).unwrap(), ShellIpc::RuntimeShowTab { window_id: "main".into(), id: "t_1".into() });
        assert!(parse(&serde_json::json!({"type": "runtime.showTab", "windowId": "main", "id": "a".repeat(201)}).to_string()).is_err());
        for bad in [
            r#"{"type":"runtime.showTab","windowId":"main"}"#,
            r#"{"type":"runtime.showTab","id":"t_1"}"#,
            r#"{"type":"runtime.showTab","windowId":"main","id":""}"#,
            r#"{"type":"runtime.showTab","windowId":"main","id":"a\nb"}"#,
            r#"{"type":"runtime.focus"}"#,
            r#"{"type":"runtime.focus","windowId":"insp_1"}"#,
            r#"{"type":"runtime.focus","windowId":"win_3/../main"}"#,
            r#"{"type":"runtime.focus","windowId":3}"#,
            r#"{"type":"runtime.pull"}"#,
            r#"{"type":"runtime.pull","windowId":"win_x"}"#,
            r#"{"type":"runtime.pull","windowId":"win_3","edge":"up"}"#,
            r#"{"type":"runtime.nonsense"}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn runtime_ids_are_short_and_differ() {
        let id = new_runtime_id();
        assert!(id.starts_with("rt_") && id.len() == 13, "{id}");
        assert!(id[3..].bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase()), "{id}");
        assert_ne!(id, new_runtime_id());
        assert!(is_window_id("main") && is_window_id("win_1") && !is_window_id("win_") && !is_window_id("win_-1") && !is_window_id("Main"));
    }

    #[test]
    fn pop_urls_hold_the_view_and_params_but_never_a_token() {
        let req = |params| WindowRequest { app_id: "dev.mini.notes".into(), view_id: "main".into(), params, title: "Notes".into(), nonce: "n".into(), new_instance: false, instance: None };
        assert_eq!(pop_url("http://127.0.0.1:7410", &req(None)), "http://127.0.0.1:7410/?pop=dev.mini.notes%2Fmain");
        assert_eq!(pop_url("http://127.0.0.1:7410/", &req(Some(serde_json::json!({"a": "b c&d"})))), "http://127.0.0.1:7410/?pop=dev.mini.notes%2Fmain&params=%7B%22a%22%3A%22b%20c%26d%22%7D");
        assert_eq!(percent_encode("é/?#"), "%C3%A9%2F%3F%23");
        assert!(!pop_url("http://h", &req(None)).contains("token"));
    }

    #[test]
    fn glance_relay_ipc_parse() {
        assert_eq!(parse(r#"{"type":"glance","model":{"v":1}}"#).unwrap(), ShellIpc::Glance { model: serde_json::json!({"v": 1}) });
        assert!(parse(r#"{"type":"glance","model":[1]}"#).is_err());
        assert!(parse(r#"{"type":"glance"}"#).is_err());
        assert_eq!(
            parse(r#"{"type":"glance.act","id":"g1","act":{"kind":"decide","id":"r1","decision":"allow"}}"#).unwrap(),
            ShellIpc::GlanceAct { id: "g1".into(), act: serde_json::json!({"kind": "decide", "id": "r1", "decision": "allow"}) }
        );
        assert!(parse(r#"{"type":"glance.act","id":"g1","act":"open"}"#).is_err());
        assert!(parse(r#"{"type":"glance.act","act":{}}"#).is_err());
        assert!(parse(r#"{"type":"glance.act","id":"a b","act":{}}"#).is_err());
        let long = "a".repeat(65);
        assert!(parse(&format!(r#"{{"type":"glance.act","id":"{long}","act":{{}}}}"#)).is_err(), "an id over 64 characters is rejected");
        assert!(parse(&format!(r#"{{"type":"glance.act","id":"{}","act":{{}}}}"#, "a".repeat(64))).is_ok());
        assert_eq!(
            parse(r#"{"type":"glance.result","to":"menubar","id":"g1","ok":true}"#).unwrap(),
            ShellIpc::GlanceResult { to: "menubar".into(), id: "g1".into(), ok: true, message: None }
        );
        assert_eq!(
            parse(r#"{"type":"glance.result","to":"island","id":"g1","ok":false,"message":"No longer available"}"#).unwrap(),
            ShellIpc::GlanceResult { to: "island".into(), id: "g1".into(), ok: false, message: Some("No longer available".into()) }
        );
        assert!(parse(r#"{"type":"glance.result","to":"menubar","id":"g1"}"#).is_err());
        assert!(parse(r#"{"type":"glance.result","id":"g1","ok":true}"#).is_err());
        assert!(parse(&format!(r#"{{"type":"glance.result","to":"menubar","id":"{long}","ok":true}}"#)).is_err());
        let text = "x".repeat(500);
        match parse(&format!(r#"{{"type":"glance.result","to":"menubar","id":"g1","ok":false,"message":"{text}"}}"#)).unwrap() {
            ShellIpc::GlanceResult { message, .. } => assert_eq!(message.unwrap().len(), 200),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn palette_menubar_tiling_and_app_menu_ipc_parse() {
        assert_eq!(palette_url("http://127.0.0.1:7410/"), "http://127.0.0.1:7410/?palette=1");
        assert_eq!(menubar_url("http://127.0.0.1:7410"), "http://127.0.0.1:7410/?menubar=1");
        assert_eq!(parse(r#"{"type":"palette.close"}"#).unwrap(), ShellIpc::PaletteClose);
        assert_eq!(parse(r#"{"type":"system.appIcons"}"#).unwrap(), ShellIpc::SystemAppIcons);
        assert_eq!(parse(r#"{"type":"palette.ready"}"#).unwrap(), ShellIpc::PaletteReady);
        assert_eq!(
            parse(r#"{"type":"palette.dispatch","payload":{"kind":"open","appId":"dev.mini.notes"}}"#).unwrap(),
            ShellIpc::PaletteDispatch { payload: serde_json::json!({"kind": "open", "appId": "dev.mini.notes"}) }
        );
        assert!(parse(r#"{"type":"palette.dispatch","payload":"bad"}"#).is_err());
        assert_eq!(parse(r#"{"type":"menubar.close"}"#).unwrap(), ShellIpc::MenubarClose);
        assert_eq!(parse(r#"{"type":"island.ready"}"#).unwrap(), ShellIpc::IslandReady);
        assert_eq!(parse(r#"{"type":"livecard.open","w":320,"h":200}"#).unwrap(), ShellIpc::LiveCardOpen { size: (320.0, 200.0), held: None, back: false });
        assert_eq!(
            parse(r#"{"type":"livecard.open","w":320,"h":200,"held":{"x":12,"y":8},"back":true}"#).unwrap(),
            ShellIpc::LiveCardOpen { size: (320.0, 200.0), held: Some((12.0, 8.0)), back: true }
        );
        for bad in [r#"{"type":"livecard.open"}"#, r#"{"type":"livecard.open","w":-1,"h":200}"#, r#"{"type":"livecard.open","w":320,"h":200,"held":3}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert_eq!(parse(r#"{"type":"livecard.carry"}"#).unwrap(), ShellIpc::LiveCardCarry);
        assert_eq!(parse(r#"{"type":"livecard.drop"}"#).unwrap(), ShellIpc::LiveCardDrop);
        assert_eq!(parse(r#"{"type":"livecard.close"}"#).unwrap(), ShellIpc::LiveCardClose);
        assert_eq!(parse(r#"{"type":"island.expand","expanded":true}"#).unwrap(), ShellIpc::IslandExpand { expanded: true });
        assert!(parse(r#"{"type":"island.expand"}"#).is_err());
        assert!(parse(r#"{"type":"island.expand","expanded":"yes"}"#).is_err());
        assert_eq!(island_url("http://127.0.0.1:7410/"), "http://127.0.0.1:7410/?island=1");
        assert_eq!(livecard_url("http://127.0.0.1:7410/"), "http://127.0.0.1:7410/?livecard=1");
        assert_eq!(parse(r#"{"type":"menubar.ready"}"#).unwrap(), ShellIpc::MenubarReady);
        assert_eq!(parse(r#"{"type":"menubar.toggle"}"#).unwrap(), ShellIpc::MenubarToggle);
        assert_eq!(parse(r#"{"type":"menubar.drag"}"#).unwrap(), ShellIpc::MenubarDrag);
        assert_eq!(parse(r#"{"type":"menubar.keep"}"#).unwrap(), ShellIpc::MenubarKeep);
        assert_eq!(parse(r#"{"type":"menubar.hold","on":true}"#).unwrap(), ShellIpc::MenubarHold { on: true });
        assert!(parse(r#"{"type":"menubar.hold"}"#).is_err());
        assert_eq!(parse(r#"{"type":"menubar.asking","on":false}"#).unwrap(), ShellIpc::MenubarAsking { on: false });
        assert!(parse(r#"{"type":"menubar.asking"}"#).is_err());
        assert_eq!(parse(r#"{"type":"menubar.mic.settings"}"#).unwrap(), ShellIpc::MenubarMicSettings);
        assert_eq!(parse(r#"{"type":"menubar.unfolding"}"#).unwrap(), ShellIpc::MenubarUnfolding);
        assert_eq!(parse(r#"{"type":"menubar.unfolded"}"#).unwrap(), ShellIpc::MenubarUnfolded);
        assert_eq!(parse(r#"{"type":"menubar.folding"}"#).unwrap(), ShellIpc::MenubarFolding);
        assert_eq!(parse(r#"{"type":"menubar.folded"}"#).unwrap(), ShellIpc::MenubarFolded);
        assert_eq!(
            parse(r#"{"type":"menubar.size","height":412.5}"#).unwrap(),
            ShellIpc::MenubarSize { height: 412.5 }
        );
        for bad in ["", r#","height":0"#, r#","height":-3"#, r#","height":"tall""#] {
            assert!(parse(&format!(r#"{{"type":"menubar.size"{bad}}}"#)).is_err(), "{bad}");
        }
        assert_eq!(
            parse(r#"{"type":"menubar.picture","what":"area"}"#).unwrap(),
            ShellIpc::MenubarPicture { want: crate::screen_picture::Want::Area }
        );
        for bad in ["", r#","what":"camera""#, r#","what":3"#] {
            assert!(parse(&format!(r#"{{"type":"menubar.picture"{bad}}}"#)).is_err(), "{bad}");
        }
        assert_eq!(parse(r#"{"type":"menubar.picture.settings"}"#).unwrap(), ShellIpc::MenubarPictureSettings);
        assert_eq!(parse(r#"{"type":"menubar.picture.lab","on":true}"#).unwrap(), ShellIpc::MenubarPictureLab { on: true });
        assert!(parse(r#"{"type":"menubar.picture.lab"}"#).is_err());
        assert_eq!(parse(r#"{"type":"menubar.files"}"#).unwrap(), ShellIpc::MenubarFiles);
        assert_eq!(
            parse(r#"{"type":"menubar.action","op":"openApp","params":{"appId":"dev.mini.voice"}}"#).unwrap(),
            ShellIpc::MenubarAction { op: "openApp".into(), params: Some(serde_json::json!({"appId": "dev.mini.voice"})) }
        );
        assert_eq!(parse(r#"{"type":"window.tile","op":"nextScreen"}"#).unwrap(), ShellIpc::WindowTile { op: crate::window_state::TileOp::NextScreen });
        assert!(parse(r#"{"type":"window.tile","op":"diagonal"}"#).is_err());
        assert_eq!(parse(r#"{"type":"system.launchApp","path":"/Applications/Safari.app"}"#).unwrap(), ShellIpc::LaunchSystemApp { path: "/Applications/Safari.app".into() });
        assert_eq!(parse(r#"{"type":"clipboard.clear"}"#).unwrap(), ShellIpc::ClipboardClear);
        assert_eq!(
            parse(r#"{"type":"menu.app","title":"Browser","items":[{"id":"newTab","label":"New Tab","shortcut":"t"},{"separator":true}]}"#).unwrap(),
            ShellIpc::AppMenuSync {
                title: "Browser".into(),
                items: vec![
                    AppMenuItem { id: "newTab".into(), label: "New Tab".into(), shortcut: Some("t".into()), separator: false, enabled: true },
                    AppMenuItem { id: String::new(), label: String::new(), shortcut: None, separator: true, enabled: true },
                ],
            }
        );
    }

    #[test]
    fn an_app_action_item_keeps_the_app_menu() {
        // The shell names an app action's item `action:<action id>`: a menu with one must not be refused whole.
        let ShellIpc::AppMenuSync { items, .. } = parse(r#"{"type":"menu.app","title":"Notes","items":[{"id":"action:notes.note.create.v1","label":"New note"},{"separator":true},{"id":"view.close","label":"Close View"}]}"#).unwrap() else { panic!("not a menu sync") };
        assert_eq!(items[0].id, "action:notes.note.create.v1");
        assert_eq!(items[2].id, "view.close");
        for bad in [":lead", "a b", "a\"b", "a/b", "a<b"] {
            let body = serde_json::json!({"type": "menu.app", "title": "T", "items": [{"id": bad, "label": "L"}]}).to_string();
            assert!(parse(&body).is_err(), "{bad:?} is not a menu item id");
        }
        let long = format!("action:{}", "a".repeat(160));
        assert!(parse(&serde_json::json!({"type": "menu.app", "title": "T", "items": [{"id": long, "label": "L"}]}).to_string()).is_err());
    }

    #[test]
    fn glass_sync_and_config_parse() {
        let sync = r#"{"type":"glass","op":"sync","panels":[{"id":"sidebar","x":0,"y":28,"w":240,"h":600,"radius":16,"style":"regular"},{"id":"card-1","x":260,"y":40,"w":300,"h":120,"radius":12,"style":"clear","tint":[0.1,0.2,0.3,0.4]}]}"#;
        let ShellIpc::Glass(GlassIpc::Sync(panels)) = parse(sync).unwrap() else { panic!("not a glass sync") };
        assert_eq!(panels.len(), 2);
        assert_eq!(panels[0].id, "sidebar");
        assert_eq!(panels[1].tint, Some([0.1, 0.2, 0.3, 0.4]));
        assert_eq!((panels[0].depth, panels[0].group.as_deref()), (0, None));
        let deep = r#"{"type":"glass","op":"sync","panels":[{"id":"a","x":0,"y":0,"w":40,"h":40,"radius":20,"style":"regular","depth":2,"group":"toolbar"},{"id":"b","x":50,"y":0,"w":40,"h":40,"radius":20,"style":"regular","depth":1,"group":"toolbar"}]}"#;
        let ShellIpc::Glass(GlassIpc::Sync(panels)) = parse(deep).unwrap() else { panic!("not a glass sync") };
        assert_eq!(panels.iter().map(|p| (p.depth, p.group.as_deref())).collect::<Vec<_>>(), [(2, Some("toolbar")), (1, Some("toolbar"))]);
        assert_eq!(parse(r#"{"type":"glass","op":"sync","panels":[]}"#).unwrap(), ShellIpc::Glass(GlassIpc::Sync(vec![])));
        // An absolute path is one with a drive on Windows, where the unit tests run too.
        let sea = if cfg!(windows) { "C:/Users/me/Pictures/sea.jpg" } else { "/Users/me/Pictures/sea.jpg" };
        assert_eq!(
            parse(&format!(r#"{{"type":"glass","op":"config","enabled":true,"wallpaper":"{sea}"}}"#)).unwrap(),
            ShellIpc::Glass(GlassIpc::Config { enabled: true, wallpaper: Some(sea.into()), reflection: Reflection::default() })
        );
        assert_eq!(parse(r#"{"type":"glass","op":"config","enabled":false,"wallpaper":null}"#).unwrap(), ShellIpc::Glass(GlassIpc::Config { enabled: false, wallpaper: None, reflection: Reflection::default() }));
        assert_eq!(parse(r#"{"type":"glass","op":"config","enabled":true}"#).unwrap(), ShellIpc::Glass(GlassIpc::Config { enabled: true, wallpaper: None, reflection: Reflection::default() }));
        assert_eq!(
            parse(r#"{"type":"glass","op":"config","enabled":true,"reflection":{"rim":60,"sheen":40.5,"bloom":0,"angle":315,"follow":true}}"#).unwrap(),
            ShellIpc::Glass(GlassIpc::Config { enabled: true, wallpaper: None, reflection: Reflection { rim: 60.0, sheen: 40.5, bloom: 0.0, angle: 315.0, follow: true } })
        );
        assert_eq!(
            parse(r#"{"type":"glass","op":"config","enabled":true,"reflection":{"rim":20}}"#).unwrap(),
            ShellIpc::Glass(GlassIpc::Config { enabled: true, wallpaper: None, reflection: Reflection { rim: 20.0, ..Reflection::default() } })
        );
        assert_eq!(parse(r#"{"type":"glass","op":"config","enabled":true,"reflection":null}"#).unwrap(), ShellIpc::Glass(GlassIpc::Config { enabled: true, wallpaper: None, reflection: Reflection::default() }));
        assert_eq!(parse(r#"{"type":"glass","op":"pointer","x":412.5,"y":-3}"#).unwrap(), ShellIpc::Glass(GlassIpc::Pointer { x: 412.5, y: -3.0 }));
    }

    #[test]
    fn bad_glass_messages_are_refused() {
        let p = r#"{"id":"a","x":0,"y":0,"w":10,"h":10,"radius":4,"style":"regular"}"#;
        for bad in [
            r#"{"type":"glass"}"#.to_string(),
            r#"{"type":"glass","op":"blur"}"#.into(),
            r#"{"type":"glass","op":"sync"}"#.into(),
            r#"{"type":"glass","op":"sync","panels":{}}"#.into(),
            format!(r#"{{"type":"glass","op":"sync","panels":[{p},{p}]}}"#),
            r#"{"type":"glass","op":"sync","panels":[{"id":"a","x":0,"y":0,"w":10,"h":10,"radius":4,"style":"frosted"}]}"#.into(),
            r#"{"type":"glass","op":"sync","panels":[{"id":"","x":0,"y":0,"w":10,"h":10,"radius":4,"style":"regular"}]}"#.into(),
            r#"{"type":"glass","op":"sync","panels":[{"id":"a","x":0,"y":0,"w":-10,"h":10,"radius":4,"style":"regular"}]}"#.into(),
            r#"{"type":"glass","op":"sync","panels":[{"id":"a","y":0,"w":10,"h":10,"radius":4,"style":"regular"}]}"#.into(),
            r#"{"type":"glass","op":"config"}"#.into(),
            r#"{"type":"glass","op":"config","enabled":"yes"}"#.into(),
            r#"{"type":"glass","op":"config","enabled":true,"wallpaper":"relative.jpg"}"#.into(),
            r#"{"type":"glass","op":"config","enabled":true,"wallpaper":7}"#.into(),
            r#"{"type":"glass","op":"config","enabled":true,"reflection":{"rim":101}}"#.into(),
            r#"{"type":"glass","op":"config","enabled":true,"reflection":{"sheen":-1}}"#.into(),
            r#"{"type":"glass","op":"config","enabled":true,"reflection":{"bloom":"high"}}"#.into(),
            r#"{"type":"glass","op":"config","enabled":true,"reflection":{"angle":361}}"#.into(),
            r#"{"type":"glass","op":"config","enabled":true,"reflection":{"follow":1}}"#.into(),
            r#"{"type":"glass","op":"config","enabled":true,"reflection":[60,40]}"#.into(),
            r#"{"type":"glass","op":"sync","panels":[{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","depth":3}]}"#.into(),
            r#"{"type":"glass","op":"sync","panels":[{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","depth":-1}]}"#.into(),
            r#"{"type":"glass","op":"sync","panels":[{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","depth":1.5}]}"#.into(),
            r#"{"type":"glass","op":"sync","panels":[{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","group":""}]}"#.into(),
            r#"{"type":"glass","op":"sync","panels":[{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","group":"no spaces"}]}"#.into(),
            r#"{"type":"glass","op":"sync","panels":[{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","group":7}]}"#.into(),
            format!(r#"{{"type":"glass","op":"sync","panels":[{{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","group":"{}"}}]}}"#, "g".repeat(129)),
            r#"{"type":"glass","op":"pointer","x":1}"#.into(),
            r#"{"type":"glass","op":"pointer","x":1,"y":"2"}"#.into(),
            r#"{"type":"glass","op":"pointer","x":1e9,"y":2}"#.into(),
        ] {
            assert!(parse(&bad).is_err(), "{bad}");
        }
        let many = vec![r#"{"id":"PLACEHOLDER","x":0,"y":0,"w":10,"h":10,"radius":4,"style":"regular"}"#; MAX_PANELS + 1]
            .iter()
            .enumerate()
            .map(|(i, s)| s.replace("PLACEHOLDER", &format!("p{i}")))
            .collect::<Vec<_>>()
            .join(",");
        assert!(parse(&format!(r#"{{"type":"glass","op":"sync","panels":[{many}]}}"#)).is_err());
    }

    /// What a window bound to a remote environment may have run, `focused` or not, with `same` the windows on
    /// its own environment.
    fn remote_ok(msg: &ShellIpc) -> bool {
        remote_admits(msg, true, |id| id == "pop_win_7")
    }

    #[test]
    fn a_remote_window_cannot_launch_an_application() {
        let msg = ShellIpc::LaunchSystemApp { path: "/Applications/Calculator.app".into() };
        assert!(!allowed_in_remote(&msg));
        assert!(!remote_ok(&msg));
    }

    #[test]
    fn a_remote_window_cannot_register_a_global_shortcut() {
        for msg in [
            ShellIpc::Shortcut(ShortcutIpc::Register { name: "voice".into(), accelerator: "Alt+Space".into() }),
            ShellIpc::Shortcut(ShortcutIpc::Unregister { name: "voice".into() }),
        ] {
            assert!(!remote_ok(&msg), "{msg:?}");
        }
    }

    #[test]
    fn a_remote_window_cannot_ask_for_a_folder_of_this_computer() {
        let msg = parse(r#"{"type":"folder.pick","id":"f_1"}"#).unwrap();
        assert_eq!(msg, ShellIpc::FolderPick { id: "f_1".into() });
        assert!(!allowed_in_remote(&msg));
        assert!(!remote_ok(&msg));
        for bad in [r#"{"type":"folder.pick"}"#, r#"{"type":"folder.pick","id":""}"#, r#"{"type":"folder.pick","id":"a b"}"#, r#"{"type":"folder.pick","id":7}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_remote_window_cannot_clear_the_clipboard() {
        assert!(!remote_ok(&parse(r#"{"type":"clipboard.clear"}"#).unwrap()));
    }

    #[test]
    fn a_remote_window_can_always_switch_environment() {
        for id in [LOCAL_ENVIRONMENT, "env_0123456789ab"] {
            let msg = ShellIpc::EnvironmentSwitch { id: id.into() };
            // Back to this computer is always reachable: unfocused, and with no other window on its environment.
            assert!(remote_admits(&msg, false, |_| false), "{id}");
        }
    }

    #[test]
    fn a_remote_window_opens_only_http_and_https_links() {
        for url in ["https://example.com/a", "http://example.com/b?c=d#e"] {
            assert!(remote_ok(&ShellIpc::OpenExternal(url.into())), "{url}");
        }
        let long = format!("https://example.com/{}", "a".repeat(MAX_REMOTE_LINK));
        for url in ["file:///etc/passwd", "javascript:alert(1)", "mini://settings", "ssh://host", "/Applications/Calculator.app", "https://", " https://example.com/", &long] {
            assert!(!remote_ok(&ShellIpc::OpenExternal(url.to_string())), "{url}");
        }
    }

    #[test]
    fn a_remote_window_reaches_only_windows_of_its_own_environment() {
        assert!(remote_ok(&ShellIpc::RuntimeFocus { window_id: "pop_win_7".into() }));
        for other in ["pop_win_8", MAIN_WINDOW] {
            assert!(!remote_ok(&ShellIpc::RuntimeFocus { window_id: other.into() }), "{other}");
            assert!(!remote_ok(&ShellIpc::RuntimeShowTab { window_id: other.into(), id: "t_1".into() }), "{other}");
        }
        // The main window is this computer's unless it is on the same environment.
        assert!(!remote_ok(&ShellIpc::Window(WindowOp::ShowMain)));
        assert!(!remote_ok(&ShellIpc::Window(WindowOp::MoveBack)));
        assert!(remote_admits(&ShellIpc::Window(WindowOp::ShowMain), true, |id| id == MAIN_WINDOW));
    }

    #[test]
    fn a_remote_window_cannot_drive_the_palette_menubar_or_island() {
        for msg in [
            ShellIpc::PaletteClose,
            ShellIpc::PaletteReady,
            ShellIpc::PaletteDispatch { payload: Value::Null },
            ShellIpc::MenubarClose,
            ShellIpc::MenubarReady,
            ShellIpc::MenubarToggle,
            ShellIpc::MenubarDrag,
            ShellIpc::MenubarKeep,
            ShellIpc::MenubarHold { on: true },
            ShellIpc::MenubarAsking { on: true },
            ShellIpc::MenubarMicSettings,
            ShellIpc::MenubarUnfolding,
            ShellIpc::MenubarUnfolded,
            ShellIpc::MenubarFolding,
            ShellIpc::MenubarFolded,
            ShellIpc::MenubarAction { op: "open".into(), params: None },
            ShellIpc::IslandReady,
            ShellIpc::IslandExpand { expanded: true },
            ShellIpc::LiveCardOpen { size: (320.0, 200.0), held: None, back: false },
            ShellIpc::LiveCardCarry,
            ShellIpc::LiveCardDrop,
            ShellIpc::LiveCardClose,
            ShellIpc::Glance { model: Value::Null },
            ShellIpc::GlanceAct { id: "g".into(), act: Value::Null },
            ShellIpc::GlanceResult { to: "main".into(), id: "g".into(), ok: true, message: None },
            ShellIpc::WindowTile { op: crate::window_state::TileOp::Left },
        ] {
            assert!(!remote_ok(&msg), "{msg:?}");
        }
    }

    #[test]
    fn a_remote_window_sets_the_app_menu_only_while_focused() {
        let msg = ShellIpc::AppMenuSync { title: "Notes".into(), items: Vec::new() };
        assert!(remote_admits(&msg, true, |_| false));
        assert!(!remote_admits(&msg, false, |_| false));
    }

    #[test]
    fn a_remote_window_keeps_what_acts_on_its_own_window() {
        for msg in [
            ShellIpc::Window(WindowOp::Minimize),
            ShellIpc::Window(WindowOp::Close),
            ShellIpc::Window(WindowOp::Title("t".into())),
            ShellIpc::Windows,
            ShellIpc::Occlude { on: true, lift: true, backdrop: false, region: None },
            ShellIpc::OverlayRects { seq: 1, region: Region::default() },
            ShellIpc::Viewport { w: 10.0, h: 10.0 },
            ShellIpc::Log { error: false, text: "x".into() },
            ShellIpc::ViewClosed { view_instance: "v_1".into() },
        ] {
            assert!(remote_ok(&msg), "{msg:?}");
        }
    }

    #[test]
    fn every_message_kind_has_a_name() {
        for kind in [kind_of(&ShellIpc::Windows), kind_of(&ShellIpc::ClipboardClear), kind_of(&ShellIpc::PaletteReady)] {
            assert!(!kind.is_empty());
        }
    }

    // The dispatch itself: `admit` is what the event loop runs on every `UserEvent::Shell`, against the real
    // [`Bridges`] table the window code fills, and `in_callback` what a page's IPC handler runs first.

    const ENV_A: &str = "env_0123456789ab";
    const ENV_B: &str = "env_ba9876543210";

    fn remote(s: &str) -> Option<EnvironmentId> {
        Some(EnvironmentId::remote(s).expect("a remote id"))
    }

    /// A sender issued for `window` on `env` and installed as that window's current webview.
    fn shown(bridges: &mut Bridges, window: &str, env: Option<EnvironmentId>) -> Sender {
        let sender = bridges.issue(window, env);
        bridges.install(&sender);
        sender
    }

    fn runs(verdict: Verdict) -> bool {
        matches!(verdict, Verdict::Run(_))
    }

    /// One message of every variant (and every `WindowOp`), as a page could send it.
    fn every_variant() -> Vec<ShellIpc> {
        let mut all: Vec<ShellIpc> = [
            WindowOp::Minimize,
            WindowOp::Zoom,
            WindowOp::TitleDoubleClick,
            WindowOp::Close,
            WindowOp::StartDrag,
            WindowOp::MoveBack,
            WindowOp::Title("t".into()),
            WindowOp::Appearance(Appearance::Dark),
            WindowOp::ForceGlass(true),
            WindowOp::ShowMain,
            WindowOp::Stage(StageOp::Full),
            WindowOp::Grow { edge: GrowEdge::Right, by: 10.0 },
            WindowOp::Float(true),
            WindowOp::Fit(120.0),
            WindowOp::FullScreen(true),
        ]
        .into_iter()
        .map(ShellIpc::Window)
        .collect();
        all.extend([
            ShellIpc::OpenWindow(WindowRequest {
                app_id: "notes".into(),
                view_id: "main".into(),
                params: None,
                title: "Notes".into(),
                nonce: "n".into(),
                new_instance: false,
                instance: None,
            }),
            ShellIpc::RuntimeViews(Vec::new()),
            ShellIpc::RuntimeSend(RuntimeSend { to: "pop_win_7".into(), edge: AbsorbEdge::Auto, nonce: "n".into(), views: Vec::new(), close_source: false }),
            ShellIpc::RuntimeAbsorbed { nonce: "n".into(), accepted: Vec::new(), reason: None },
            ShellIpc::RuntimeFocus { window_id: MAIN_WINDOW.into() },
            ShellIpc::RuntimeShowTab { window_id: MAIN_WINDOW.into(), id: "t_1".into() },
            ShellIpc::RuntimePull { window_id: MAIN_WINDOW.into(), edge: AbsorbEdge::Left },
            ShellIpc::ViewClosed { view_instance: "v_1".into() },
            ShellIpc::AppStopped { app_id: "notes".into() },
            ShellIpc::WebviewBounds { phase: PagePlacement::Commit, id: "wv_1".into(), view_instance: "v_1".into(), bounds: crate::ops::Bounds { x: 10.0, y: 20.0, w: 800.0, h: 600.0 }, corners: Some(crate::geometry::PageCorners::bottom(14.0)) },
            ShellIpc::WebviewSlide { from_x: 252.0, to_x: 0.0, duration_ms: 190.0, hold: false },
            ShellIpc::Windows,
            ShellIpc::OpenExternal("https://example.com/".into()),
            ShellIpc::Occlude { on: true, lift: false, backdrop: false, region: None },
            ShellIpc::OverlayRects { seq: 1, region: Region::default() },
            ShellIpc::OcclusionPainted { seq: 1 },
            ShellIpc::Viewport { w: 10.0, h: 10.0 },
            ShellIpc::Shortcut(ShortcutIpc::Register { name: "voice".into(), accelerator: "Alt+Space".into() }),
            ShellIpc::Shortcut(ShortcutIpc::Unregister { name: "voice".into() }),
            ShellIpc::PaletteClose,
            ShellIpc::PaletteReady,
            ShellIpc::PaletteDispatch { payload: Value::Null },
            ShellIpc::FolderPick { id: "f_1".into() },
            ShellIpc::MenubarClose,
            ShellIpc::IslandReady,
            ShellIpc::IslandExpand { expanded: true },
            ShellIpc::LiveCardOpen { size: (320.0, 200.0), held: None, back: false },
            ShellIpc::LiveCardCarry,
            ShellIpc::LiveCardDrop,
            ShellIpc::LiveCardClose,
            ShellIpc::MenubarReady,
            ShellIpc::MenubarToggle,
            ShellIpc::MenubarDrag,
            ShellIpc::MenubarKeep,
            ShellIpc::MenubarHold { on: true },
            ShellIpc::MenubarAsking { on: true },
            ShellIpc::MenubarMicSettings,
            ShellIpc::MenubarUnfolding,
            ShellIpc::MenubarUnfolded,
            ShellIpc::MenubarFolding,
            ShellIpc::MenubarFolded,
            ShellIpc::MenubarAction { op: "open".into(), params: None },
            ShellIpc::Glance { model: Value::Null },
            ShellIpc::GlanceAct { id: "g".into(), act: Value::Null },
            ShellIpc::GlanceResult { to: MAIN_WINDOW.into(), id: "g".into(), ok: true, message: None },
            ShellIpc::WindowTile { op: crate::window_state::TileOp::Left },
            ShellIpc::LaunchSystemApp { path: "/Applications/Calculator.app".into() },
            ShellIpc::SystemAppIcons,
            ShellIpc::ClipboardClear,
            ShellIpc::AppMenuSync { title: "Notes".into(), items: Vec::new() },
            ShellIpc::Log { error: false, text: "x".into() },
            ShellIpc::Glass(GlassIpc::Pointer { x: 1.0, y: 1.0 }),
            ShellIpc::Glass(GlassIpc::Config { enabled: true, wallpaper: Some("/Users/me/Pictures/a.png".into()), reflection: Reflection::default() }),
            ShellIpc::EnvironmentSwitch { id: ENV_A.into() },
        ]);
        all
    }

    #[test]
    fn a_local_window_keeps_every_message() {
        let mut bridges = Bridges::default();
        let main = shown(&mut bridges, MAIN_WINDOW, None);
        shown(&mut bridges, "pop_win_7", None);
        for msg in every_variant() {
            match admit(&main, msg.clone(), &bridges, Some(MAIN_WINDOW)) {
                Verdict::Run(ran) => assert_eq!(ran, msg, "a local message runs unchanged"),
                other => panic!("{msg:?} was {other:?} for a local window"),
            }
        }
    }

    #[test]
    fn the_palette_menubar_and_island_keep_their_messages() {
        let mut bridges = Bridges::default();
        shown(&mut bridges, MAIN_WINDOW, remote(ENV_A));
        for (aux, msg) in [
            (crate::native::PALETTE_WINDOW, ShellIpc::PaletteReady),
            (crate::native::PALETTE_WINDOW, ShellIpc::PaletteDispatch { payload: Value::Null }),
            (crate::native::PALETTE_WINDOW, ShellIpc::PaletteClose),
            (crate::native::MENUBAR_WINDOW, ShellIpc::MenubarReady),
            (crate::native::MENUBAR_WINDOW, ShellIpc::MenubarSize { height: 300.0 }),
            (crate::native::MENUBAR_WINDOW, ShellIpc::MenubarPicture { want: crate::screen_picture::Want::Window }),
            (crate::native::MENUBAR_WINDOW, ShellIpc::MenubarPictureSettings),
            (crate::native::MENUBAR_WINDOW, ShellIpc::MenubarFiles),
            (crate::native::MENUBAR_WINDOW, ShellIpc::MenubarAction { op: "open".into(), params: None }),
            (crate::native::MENUBAR_WINDOW, ShellIpc::MenubarClose),
            (crate::native::ISLAND_WINDOW, ShellIpc::IslandReady),
            (crate::native::ISLAND_WINDOW, ShellIpc::IslandExpand { expanded: true }),
            (crate::native::ISLAND_WINDOW, ShellIpc::GlanceAct { id: "g".into(), act: Value::Null }),
        ] {
            // The auxiliary windows are this computer's own shell, never in the window table proper.
            let sender = shown(&mut bridges, aux, None);
            assert!(runs(admit(&sender, msg.clone(), &bridges, Some(MAIN_WINDOW))), "{aux}: {msg:?}");
        }
    }

    #[test]
    fn a_message_from_an_unknown_window_is_refused() {
        let mut bridges = Bridges::default();
        shown(&mut bridges, MAIN_WINDOW, None);
        // Issued (a build under way, or one that failed) but never shown: no webview of that window speaks for it.
        let unshown = bridges.issue("pop_win_9", None);
        assert_eq!(admit(&unshown, ShellIpc::ClipboardClear, &bridges, None), Verdict::Stale);
        let gone = shown(&mut bridges, "pop_win_8", None);
        bridges.forget("pop_win_8");
        assert_eq!(admit(&gone, ShellIpc::ClipboardClear, &bridges, None), Verdict::Stale);
    }

    #[test]
    fn a_remote_pages_messages_after_it_switches_to_local_are_dropped() {
        let mut bridges = Bridges::default();
        let old = shown(&mut bridges, MAIN_WINDOW, remote(ENV_A));
        // The switch to local lands (its webview is shown) before the remote page's queued messages are handled.
        shown(&mut bridges, MAIN_WINDOW, None);
        for msg in [
            ShellIpc::LaunchSystemApp { path: "/Applications/Calculator.app".into() },
            ShellIpc::SystemAppIcons,
            ShellIpc::Shortcut(ShortcutIpc::Register { name: "voice".into(), accelerator: "Alt+Space".into() }),
            ShellIpc::ClipboardClear,
        ] {
            assert_eq!(admit(&old, msg.clone(), &bridges, Some(MAIN_WINDOW)), Verdict::Stale, "{msg:?}");
        }
    }

    #[test]
    fn a_window_being_rebound_from_remote_is_still_treated_as_remote() {
        let mut bridges = Bridges::default();
        let old = shown(&mut bridges, MAIN_WINDOW, remote(ENV_A));
        // Mid-rebind onto local: the new webview is issued but not shown yet, so the remote page is still the one
        // speaking for the window, with the reduced bridge.
        let new = bridges.issue(MAIN_WINDOW, None);
        assert_eq!(admit(&old, ShellIpc::ClipboardClear, &bridges, Some(MAIN_WINDOW)), Verdict::Refused("clipboard.clear"));
        assert_eq!(admit(&new, ShellIpc::ClipboardClear, &bridges, Some(MAIN_WINDOW)), Verdict::Stale);
        // Once shown, the old page is dropped entirely and the local one has every message.
        bridges.install(&new);
        assert_eq!(admit(&old, ShellIpc::Windows, &bridges, Some(MAIN_WINDOW)), Verdict::Stale);
        assert!(runs(admit(&new, ShellIpc::ClipboardClear, &bridges, Some(MAIN_WINDOW))));
    }

    #[test]
    fn a_message_from_environment_a_is_not_judged_as_environment_b() {
        let mut bridges = Bridges::default();
        let from_a = shown(&mut bridges, MAIN_WINDOW, remote(ENV_A));
        let pop_b = shown(&mut bridges, "pop_win_7", remote(ENV_B));
        let pop_a = shown(&mut bridges, "pop_win_8", remote(ENV_A));
        let focus = |id: &str| ShellIpc::RuntimeFocus { window_id: id.into() };
        assert!(runs(admit(&from_a, focus("pop_win_8"), &bridges, None)));
        assert_eq!(admit(&from_a, focus("pop_win_7"), &bridges, None), Verdict::Refused("runtime.focus"));
        assert_eq!(admit(&pop_b, focus(MAIN_WINDOW), &bridges, None), Verdict::Refused("runtime.focus"));
        // The main window moves to B: A's queued messages no longer speak for it, and B's pop-out now reaches it.
        shown(&mut bridges, MAIN_WINDOW, remote(ENV_B));
        assert_eq!(admit(&from_a, focus("pop_win_8"), &bridges, None), Verdict::Stale);
        assert!(runs(admit(&pop_b, focus(MAIN_WINDOW), &bridges, None)));
        assert_eq!(admit(&pop_a, focus(MAIN_WINDOW), &bridges, None), Verdict::Refused("runtime.focus"));
    }

    #[test]
    fn a_remote_window_lists_only_windows_of_its_own_environment() {
        let mut bridges = Bridges::default();
        shown(&mut bridges, MAIN_WINDOW, None);
        shown(&mut bridges, "pop_win_7", remote(ENV_A));
        shown(&mut bridges, "pop_win_8", remote(ENV_B));
        shown(&mut bridges, "pop_win_9", remote(ENV_A));
        let all = [MAIN_WINDOW, "pop_win_7", "pop_win_8", "pop_win_9"];
        let listed = |recipient: &str| all.into_iter().filter(|id| bridges.listed_to(recipient, id)).collect::<Vec<_>>();
        assert_eq!(listed("pop_win_7"), ["pop_win_7", "pop_win_9"]);
        assert_eq!(listed("pop_win_8"), ["pop_win_8"]);
        assert_eq!(listed(MAIN_WINDOW), all, "this computer's shell sees every window");
        assert!(listed("pop_win_unknown").is_empty(), "a window with no shown webview learns nothing");
    }

    #[test]
    fn a_remote_main_window_close_returns_to_this_computer_and_does_not_quit() {
        let mut bridges = Bridges::default();
        let remote_main = shown(&mut bridges, MAIN_WINDOW, remote(ENV_A));
        let back = InCallback::Forward(ShellIpc::EnvironmentSwitch { id: LOCAL_ENVIRONMENT.into() });
        assert_eq!(in_callback(&remote_main, ShellIpc::Window(WindowOp::Close)), back);
        // The switch it becomes is admitted for that page.
        let InCallback::Forward(switch) = back else { unreachable!() };
        assert!(runs(admit(&remote_main, switch, &bridges, Some(MAIN_WINDOW))));
        // This computer's main window still closes (quit or hide, decided in the event loop).
        let local_main = shown(&mut bridges, MAIN_WINDOW, None);
        assert_eq!(in_callback(&local_main, ShellIpc::Window(WindowOp::Close)), InCallback::CloseMain);
        // A remote pop-out still just closes.
        let pop = shown(&mut bridges, "pop_win_7", remote(ENV_A));
        assert_eq!(in_callback(&pop, ShellIpc::Window(WindowOp::Close)), InCallback::Forward(ShellIpc::Window(WindowOp::Close)));
    }

    #[test]
    fn a_remote_glass_config_carries_no_wallpaper_path() {
        let mut bridges = Bridges::default();
        let config = |wallpaper: Option<&str>| ShellIpc::Glass(GlassIpc::Config { enabled: true, wallpaper: wallpaper.map(Into::into), reflection: Reflection::default() });
        let msg = config(Some("/Users/me/Pictures/a.png"));
        let remote_main = shown(&mut bridges, MAIN_WINDOW, remote(ENV_A));
        assert_eq!(admit(&remote_main, msg.clone(), &bridges, Some(MAIN_WINDOW)), Verdict::Run(config(None)));
        let local_main = shown(&mut bridges, MAIN_WINDOW, None);
        assert_eq!(admit(&local_main, msg.clone(), &bridges, Some(MAIN_WINDOW)), Verdict::Run(msg));
    }

    #[test]
    fn callback_handled_messages_are_classified_too() {
        let mut bridges = Bridges::default();
        let remote_main = shown(&mut bridges, MAIN_WINDOW, remote(ENV_A));
        let local_main = shown(&mut bridges, "pop_win_7", None);
        // Acting on its own window: handled right there for either kind of page.
        for sender in [&remote_main, &local_main] {
            assert_eq!(in_callback(sender, ShellIpc::Window(WindowOp::Minimize)), InCallback::Minimize);
            assert_eq!(in_callback(sender, ShellIpc::Window(WindowOp::Zoom)), InCallback::Zoom);
            assert_eq!(in_callback(sender, ShellIpc::Window(WindowOp::TitleDoubleClick)), InCallback::TitleDoubleClick);
            assert_eq!(in_callback(sender, ShellIpc::Window(WindowOp::StartDrag)), InCallback::StartDrag);
        }
        // Everything a remote page may not have is never handled in the callback: it goes to the event loop,
        // which refuses it (and logs it once).
        for msg in every_variant().into_iter().filter(|m| !allowed_in_remote(m)) {
            assert_eq!(in_callback(&remote_main, msg.clone()), InCallback::Forward(msg));
        }
    }

    #[test]
    fn a_remote_pages_console_lines_are_rate_limited() {
        let start = Instant::now();
        let mut budget = LogBudget::default();
        for _ in 0..LOG_LINES {
            assert_eq!(budget.take(start), Some(0));
        }
        assert_eq!(budget.take(start), None);
        assert_eq!(budget.take(start + Duration::from_secs(1)), None);
        // The next window writes again, and its first line reports what was dropped.
        assert_eq!(budget.take(start + LOG_WINDOW), Some(2));
        assert_eq!(budget.take(start + LOG_WINDOW), Some(0));
    }

    #[test]
    fn a_remote_window_cannot_navigate_off_its_endpoint() {
        let host = "http://127.0.0.1:43211";
        assert_eq!(shell_navigation(host, "http://127.0.0.1:43211/apps/a/", true), Navigation::Allow);
        assert_eq!(shell_navigation(host, "https://example.com/a", true), Navigation::OpenOutside);
        assert_eq!(shell_navigation(host, "http://127.0.0.1:43212/", true), Navigation::OpenOutside, "the same rule as a link");
        for url in ["file:///etc/passwd", "javascript:alert(1)", "mini://settings", "https://user:pass@example.com/"] {
            assert_eq!(shell_navigation(host, url, true), Navigation::Cancel, "{url}");
        }
        // This computer's own shell keeps its rule: off-origin is cancelled, never handed out.
        assert_eq!(shell_navigation(host, "https://example.com/a", false), Navigation::Cancel);
    }

    #[test]
    fn a_remote_link_with_credentials_is_refused() {
        assert!(!remote_link_allowed("https://user:pass@example.com/"));
        assert!(!remote_link_allowed("https://user@example.com/"));
        assert!(remote_link_allowed("https://example.com/a@b"));
    }

    #[test]
    fn the_moved_run_keys_are_chords_with_a_command_key_and_nothing_else() {
        let key = |code: &str, ctrl: bool, shift: bool| format!(r#"{{"key":"Mod+Shift+Y","code":"{code}","ctrl":{ctrl},"alt":false,"shift":{shift},"meta":false}}"#);
        let msg = |keys: &str| parse(&format!(r#"{{"type":"pageKeys","keys":[{keys}]}}"#));
        let want = PageKey { key: "Mod+Shift+Y".into(), code: "KeyY".into(), ctrl: true, alt: false, shift: true, meta: false };
        assert_eq!(msg(&key("KeyY", true, true)).unwrap(), ShellIpc::PageKeys(vec![want]));
        assert_eq!(msg("").unwrap(), ShellIpc::PageKeys(vec![]));
        // A bare or shifted key is typing, and would let a shell read what is typed in a page.
        for bad in [key("KeyY", false, true), key("KeyY", false, false), key("Key Y", true, true), key("", true, true), "{}".into(), r#""Mod+Y""#.into(), vec![key("KeyY", true, true); MAX_PAGE_KEYS + 1].join(",")] {
            assert!(msg(&bad).is_err(), "{bad}");
        }
        assert!(parse(r#"{"type":"pageKeys"}"#).is_err());
    }

    #[test]
    fn parses_and_validates_webview_bounds_fast_path() {
        use crate::geometry::PageCorners;
        let ok = parse(r#"{"type":"webview.bounds","id":"wv_1","viewInstance":"v_abc","bounds":{"x":12,"y":48,"w":900,"h":700},"radius":14}"#).unwrap();
        assert_eq!(
            ok,
            ShellIpc::WebviewBounds {
                phase: PagePlacement::Commit,
                id: "wv_1".into(),
                view_instance: "v_abc".into(),
                bounds: crate::ops::Bounds { x: 12.0, y: 48.0, w: 900.0, h: 700.0 },
                corners: Some(PageCorners { radius: 14.0, round: [false, false, true, true] }),
            }
        );
        // Each corner's own: beside another pane only the corner on the card's outer edge is round.
        let split = r#"{"type":"webview.bounds","id":"cef_1","viewInstance":"v_abc","bounds":{"x":12,"y":48,"w":900,"h":700},"radius":0,"radii":[0,0,0,13]}"#;
        assert!(matches!(parse(split), Ok(ShellIpc::WebviewBounds { corners: Some(PageCorners { radius: 13.0, round: [false, false, false, true] }), .. })));
        for bad in ["[0,0,13]", "[0,0,0,0,0]", "[0,0,0,-1]", "[0,0,0,999]", r#"[0,0,0,"13"]"#, "13"] {
            assert!(parse(&split.replace("[0,0,0,13]", bad)).is_err(), "{bad}");
        }
        for (name, expected) in [("slide", PagePlacement::Slide), ("prepare", PagePlacement::Prepare)] {
            let input = r#"{"type":"webview.bounds","id":"cef_1","viewInstance":"v_abc","phase":"PHASE","bounds":{"x":12,"y":48,"w":900,"h":700}}"#.replace("PHASE", name);
            assert!(matches!(parse(&input), Ok(ShellIpc::WebviewBounds { phase, .. }) if phase == expected));
        }
        let request = r#"{"type":"webview.bounds","id":"cef_1","viewInstance":"v_abc","phase":"preflight","ticket":123,"bounds":{"x":12,"y":48,"w":900,"h":700}}"#;
        assert!(matches!(parse(request), Ok(ShellIpc::WebviewBounds { phase: PagePlacement::Preflight(123), .. })));
        assert!(parse(&request.replace("123", "4294967296")).is_err());
        // Reject zero/negative size or out-of-range radius
        assert!(parse(r#"{"type":"webview.bounds","id":"wv_1","viewInstance":"v_abc","bounds":{"x":0,"y":0,"w":0,"h":100}}"#).is_err());
        assert!(parse(r#"{"type":"webview.bounds","id":"wv_1","viewInstance":"v_abc","bounds":{"x":0,"y":0,"w":100,"h":100},"radius":999}"#).is_err());

        let slide = parse(r#"{"type":"webview.slide","fromX":252,"toX":0,"durationMs":190,"hold":false}"#).unwrap();
        assert_eq!(slide, ShellIpc::WebviewSlide { from_x: 252.0, to_x: 0.0, duration_ms: 190.0, hold: false });
        assert!(parse(r#"{"type":"webview.slide","fromX":0,"toX":252,"durationMs":0}"#).is_err());
    }
}
