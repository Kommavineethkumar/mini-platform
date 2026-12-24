//! Chromium automation, pure part 1 (CONTRACT § 3.1.1): error names and argument parsing. No browser
//! is needed to test anything in here.

use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Map, Value};

/// The page script shared with the desktop engines. Run in an isolated world of each frame.
pub const PAGE_AGENT_JS: &str = include_str!("../../../../assets/automation/page-agent.js");
pub const WORLD_NAME: &str = "mini-automation";
pub const DEFAULT_NODES: u32 = 2000;
pub const MAX_NODES: u32 = 10_000;
pub const DEFAULT_LIMIT: usize = 100;
pub const MAX_LIMIT: usize = 500;
pub const MAX_TEXT: usize = 100_000;
pub const MAX_COORD: f64 = 1_000_000.0;

/// The `features.automation` block of the Chromium pack in `GET /api/v1/engines`.
pub fn features() -> Value {
    json!({
        "snapshot": true, "trustedInput": true, "frames": true, "console": true, "network": "full",
        "dialogs": true, "permissions": true, "auth": true,
        // The chooser is intercepted and reported; `pick` needs a host-side file dialog (see `FilePicker`).
        "fileChooser": true,
        // The engine can inspect; it needs developer mode, which relaunches the browser with Chrome's own frontend allowed
        // from its exact loopback origin (never `*`). See devmode.rs and CONTRACT § 3.1.1.
        "inspect": true,
        "isolatedWorld": true,
    })
}

// ------------------------------------------------------------------------------------------ errors
// `mini-contract` has no `stale_ref`, `unsupported` or `bad_args`; they travel on the nearest wire code with the
// contract's own name in `detail.code` (the same mapping the desktop engines use).
pub mod err {
    use super::*;
    pub fn stale_ref(m: impl Into<String>) -> MiniError {
        MiniError::new(ErrorCode::Conflict, m).with_detail(json!({ "code": "stale_ref", "reason": "stale_ref" }))
    }
    pub fn unsupported(m: impl Into<String>) -> MiniError {
        MiniError::new(ErrorCode::UnsupportedRole, m).with_detail(json!({ "code": "unsupported", "reason": "unsupported" }))
    }
    pub fn bad_args(m: impl Into<String>) -> MiniError {
        MiniError::new(ErrorCode::InvalidInput, m).with_detail(json!({ "code": "bad_args" }))
    }
    pub fn not_found(m: impl Into<String>) -> MiniError {
        MiniError::new(ErrorCode::NotFound, m).with_detail(json!({ "code": "not_found" }))
    }
    pub fn timeout(m: impl Into<String>) -> MiniError {
        MiniError::new(ErrorCode::Timeout, m).with_detail(json!({ "code": "timeout" }))
    }
    /// The page is blocked by a dialog that must be answered first.
    pub fn dialog_open() -> MiniError {
        MiniError::new(ErrorCode::Conflict, "A dialog is open on this page. Answer it (answerDialog) first.").with_detail(json!({ "code": "conflict", "reason": "dialog_open" }))
    }
    /// The contract's name for an error.
    pub fn contract_code(e: &MiniError) -> String {
        if let Some(c) = e.detail.as_ref().and_then(|d| d.get("code")).and_then(|c| c.as_str()) {
            return c.to_string();
        }
        serde_json::to_value(e.code).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default()
    }
    /// Map a failure reported by the page agent (`{ok:false, code, message}`).
    pub fn from_agent(code: &str, message: &str) -> MiniError {
        match code {
            "stale_ref" => stale_ref(message),
            "not_found" => not_found(message),
            "bad_args" => bad_args(message),
            "unsupported" => unsupported(message),
            _ => MiniError::new(ErrorCode::UpstreamError, message.to_string()),
        }
    }
}

fn bad(m: impl Into<String>) -> MiniError {
    err::bad_args(m)
}

// -------------------------------------------------------------------------------------------- helpers

pub fn opt_str<'a>(v: &'a Value, k: &str) -> MiniResult<Option<&'a str>> {
    match v.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => Err(bad(format!("{k} must be a string."))),
    }
}

pub fn opt_bool(v: &Value, k: &str) -> MiniResult<Option<bool>> {
    match v.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(*b)),
        Some(_) => Err(bad(format!("{k} must be true or false."))),
    }
}

pub fn opt_u64(v: &Value, k: &str) -> MiniResult<Option<u64>> {
    match v.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(n) => n.as_u64().map(Some).ok_or_else(|| bad(format!("{k} must be a non-negative whole number."))),
    }
}

pub fn finite(v: &Value, what: &str) -> MiniResult<f64> {
    let n = v.as_f64().ok_or_else(|| bad(format!("{what} must be a number.")))?;
    if !n.is_finite() || n.abs() > MAX_COORD {
        return Err(bad(format!("{what} is out of range.")));
    }
    Ok(n)
}

pub fn request_id(args: &Value) -> MiniResult<String> {
    let id = opt_str(args, "requestId")?.ok_or_else(|| bad("requestId is required."))?;
    if id.is_empty() || id.len() > 128 || id.chars().any(|c| c.is_control()) {
        return Err(bad("requestId is not valid."));
    }
    Ok(id.to_string())
}

/// A ref: an opaque short string from a snapshot.
pub fn parse_ref(v: &Value, what: &str) -> MiniResult<String> {
    match v {
        Value::String(s) if !s.is_empty() && s.len() <= 64 && !s.chars().any(|c| c.is_control()) => Ok(s.clone()),
        Value::String(_) => Err(bad(format!("{what} is not a valid ref."))),
        _ => Err(bad(format!("{what} must be a string."))),
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

pub fn parse_point(v: &Value, what: &str) -> MiniResult<Point> {
    let o = v.as_object().ok_or_else(|| bad(format!("{what} must be {{x, y}}.")))?;
    let n = |k: &str| finite(o.get(k).ok_or_else(|| bad(format!("{what}.{k} is required.")))?, &format!("{what}.{k}"));
    Ok(Point { x: n("x")?, y: n("y")? })
}

#[derive(Debug, Clone, PartialEq)]
pub enum Target {
    Ref(String),
    Point(Point),
}

impl Target {
    /// `ref` or `point` of an args object; none when neither is there.
    pub fn parse(v: &Value, what: &str) -> MiniResult<Option<Target>> {
        match (v.get("ref").filter(|r| !r.is_null()), v.get("point").filter(|p| !p.is_null())) {
            (Some(_), Some(_)) => Err(bad(format!("{what}: give a ref or a point, not both."))),
            (Some(r), None) => Ok(Some(Target::Ref(parse_ref(r, "ref")?))),
            (None, Some(p)) => Ok(Some(Target::Point(parse_point(p, "point")?))),
            (None, None) => Ok(None),
        }
    }
}

// ------------------------------------------------------------------------------------------ snapshot

#[derive(Debug, Clone, PartialEq)]
pub struct SnapshotArgs {
    pub frame_id: Option<String>,
    pub max_nodes: u32,
    pub include_hidden: bool,
    pub bounds: bool,
}

impl SnapshotArgs {
    pub fn parse(a: &Value) -> MiniResult<Self> {
        let max_nodes = match opt_u64(a, "maxNodes")? {
            None => DEFAULT_NODES,
            Some(0) => return Err(bad("maxNodes must be at least 1.")),
            Some(n) => (n as u32).min(MAX_NODES),
        };
        let frame_id = match opt_str(a, "frameId")? {
            Some(f) if f.is_empty() || f.len() > 128 || f.chars().any(|c| c.is_control()) => return Err(bad("frameId is not valid.")),
            f => f.map(String::from),
        };
        Ok(SnapshotArgs { frame_id, max_nodes, include_hidden: opt_bool(a, "includeHidden")?.unwrap_or(false), bounds: opt_bool(a, "bounds")?.unwrap_or(false) })
    }
}

// -------------------------------------------------------------------------------------- console/network

pub const LEVELS: &[&str] = &["error", "warning", "info", "log", "debug"];

#[derive(Debug, Clone, PartialEq)]
pub struct LogArgs {
    pub since: Option<u64>,
    pub levels: Vec<String>,
    pub limit: usize,
}

impl LogArgs {
    pub fn parse(a: &Value, with_levels: bool) -> MiniResult<Self> {
        let limit = match a.get("limit") {
            None | Some(Value::Null) => DEFAULT_LIMIT,
            Some(n) => match n.as_u64() {
                Some(0) | None => return Err(bad("limit must be a whole number of at least 1.")),
                Some(n) => (n as usize).min(MAX_LIMIT),
            },
        };
        let mut levels = Vec::new();
        if with_levels {
            match a.get("levels") {
                None | Some(Value::Null) => {}
                Some(Value::Array(list)) => {
                    for l in list {
                        let l = l.as_str().filter(|l| LEVELS.contains(l)).ok_or_else(|| bad("levels are error, warning, info, log or debug."))?;
                        levels.push(l.to_string());
                    }
                }
                Some(_) => return Err(bad("levels must be a list.")),
            }
        }
        Ok(LogArgs { since: opt_u64(a, "since")?, levels, limit })
    }
}

// ----------------------------------------------------------------------------------------------- capture

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
    Png,
    Jpeg,
}

impl ImageFormat {
    pub fn mime(self) -> &'static str {
        match self {
            ImageFormat::Png => "image/png",
            ImageFormat::Jpeg => "image/jpeg",
        }
    }
    pub fn cdp(self) -> &'static str {
        match self {
            ImageFormat::Png => "png",
            ImageFormat::Jpeg => "jpeg",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum CaptureArea {
    Viewport,
    FullPage,
    /// `{x,y,w,h}` in viewport CSS pixels.
    Rect { x: f64, y: f64, w: f64, h: f64 },
    Ref(String),
}

pub const DEFAULT_QUALITY: u8 = 80;

pub fn parse_capture(a: &Value) -> MiniResult<(CaptureArea, ImageFormat, u8)> {
    let area = match a.get("area") {
        None | Some(Value::Null) => CaptureArea::Viewport,
        Some(Value::String(s)) => match s.as_str() {
            "viewport" => CaptureArea::Viewport,
            "fullPage" => CaptureArea::FullPage,
            _ => return Err(bad("area is \"viewport\", \"fullPage\", {x, y, w, h} or {ref}.")),
        },
        Some(Value::Object(o)) => {
            if let Some(r) = o.get("ref") {
                CaptureArea::Ref(parse_ref(r, "area.ref")?)
            } else {
                let num = |k: &str| finite(o.get(k).ok_or_else(|| bad(format!("area.{k} is required.")))?, &format!("area.{k}"));
                let (x, y, w, h) = (num("x")?, num("y")?, num("w")?, num("h")?);
                if w <= 0.0 || h <= 0.0 {
                    return Err(bad("area needs a positive width and height."));
                }
                CaptureArea::Rect { x, y, w, h }
            }
        }
        Some(_) => return Err(bad("area is \"viewport\", \"fullPage\", {x, y, w, h} or {ref}.")),
    };
    let format = match opt_str(a, "format")? {
        None | Some("png") => ImageFormat::Png,
        Some("jpeg") => ImageFormat::Jpeg,
        Some(_) => return Err(bad("format is png or jpeg.")),
    };
    let quality = match a.get("quality") {
        None | Some(Value::Null) => DEFAULT_QUALITY,
        Some(q) => q.as_f64().filter(|q| q.is_finite()).ok_or_else(|| bad("quality must be a number from 1 to 100."))?.round().clamp(1.0, 100.0) as u8,
    };
    Ok((area, format, quality))
}

/// `{mime, data, width, height, scale}`, plus `png` (the § 3.6 shape) for PNG.
pub fn capture_result(mime: &str, data: String, width: u32, height: u32, scale: f64) -> Value {
    let mut v = json!({ "mime": mime, "data": data, "width": width, "height": height, "scale": scale });
    if mime == "image/png" {
        v["png"] = v["data"].clone();
    }
    v
}

/// Pixel size of a PNG or JPEG from its first bytes.
pub fn image_size(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() >= 24 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes[12..16] == *b"IHDR" {
        let w = u32::from_be_bytes(bytes[16..20].try_into().ok()?);
        let h = u32::from_be_bytes(bytes[20..24].try_into().ok()?);
        return (w > 0 && h > 0).then_some((w, h));
    }
    if bytes.len() >= 4 && bytes.starts_with(&[0xFF, 0xD8]) {
        let mut i = 2;
        while i + 4 <= bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            let m = bytes[i + 1];
            if m == 0xFF || m == 0x00 || (0xD0..=0xD8).contains(&m) || m == 0x01 {
                i += if m == 0xFF { 1 } else { 2 };
                continue;
            }
            let len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
            if (0xC0..=0xCF).contains(&m) && !matches!(m, 0xC4 | 0xC8 | 0xCC) {
                if i + 9 > bytes.len() {
                    return None;
                }
                let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                return (w > 0 && h > 0).then_some((w, h));
            }
            i += 2 + len.max(2);
        }
    }
    None
}

/// `Basic`, `Digest`, `NTLM`, `Negotiate` → the event's `scheme`.
pub fn auth_scheme(s: &str) -> &'static str {
    match s.trim().to_ascii_lowercase().as_str() {
        "basic" => "basic",
        "digest" => "digest",
        "ntlm" => "ntlm",
        "negotiate" | "kerberos" => "negotiate",
        _ => "other",
    }
}

// ------------------------------------------------------------------------------------- answers, overlay

/// A password that never prints.
#[derive(Clone, PartialEq)]
pub struct Secret(pub String);

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(***)")
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Answer {
    Dialog { accept: bool, text: Option<String> },
    Permission { allow: bool, remember: bool },
    Auth { creds: Option<(String, Secret)> },
    FileChooser { pick: bool },
}

impl Answer {
    pub fn parse(op: &str, a: &Value) -> MiniResult<Answer> {
        match op {
            "answerDialog" => {
                let accept = opt_bool(a, "accept")?.ok_or_else(|| bad("accept is required."))?;
                let text = match opt_str(a, "text")? {
                    Some(t) if t.chars().count() > 10_000 => return Err(bad("text is too long.")),
                    t => t.map(String::from),
                };
                Ok(Answer::Dialog { accept, text })
            }
            "answerPermission" => {
                Ok(Answer::Permission { allow: opt_bool(a, "allow")?.ok_or_else(|| bad("allow is required."))?, remember: opt_bool(a, "remember")?.unwrap_or(false) })
            }
            "answerAuth" => {
                if opt_bool(a, "cancel")?.unwrap_or(false) {
                    return Ok(Answer::Auth { creds: None });
                }
                match (opt_str(a, "username")?, opt_str(a, "password")?) {
                    (Some(u), Some(p)) if !u.is_empty() => {
                        if u.len() > 1024 || p.len() > 4096 {
                            return Err(bad("The login is too long."));
                        }
                        Ok(Answer::Auth { creds: Some((u.to_string(), Secret(p.to_string()))) })
                    }
                    _ => Err(bad("Give a username and password, or cancel: true.")),
                }
            }
            "answerFileChooser" => {
                let pick = opt_bool(a, "pick")?.unwrap_or(false);
                if pick == opt_bool(a, "cancel")?.unwrap_or(false) {
                    return Err(bad("Give exactly one of pick: true or cancel: true."));
                }
                Ok(Answer::FileChooser { pick })
            }
            _ => Err(err::not_found(format!("host.webview has no operation {op}."))),
        }
    }
}

/// `watch {id, ms}`: the lease in milliseconds, capped at `WATCH_MAX` (0 stops watching).
pub fn parse_watch(a: &Value) -> MiniResult<u64> {
    let ms = a.get("ms").and_then(Value::as_u64).ok_or_else(|| err::bad_args("ms must be a whole number of milliseconds (0 stops watching)."))?;
    Ok(ms.min(crate::engines::autostate::WATCH_MAX.as_millis() as u64))
}

/// The binding payload of a `watch` notice: one fixed letter, so a notice carries nothing from the page.
pub const WATCH_NOTICE: &str = "d";
/// The binding payload of a press on the agent's cursor (Visible hands): one fixed letter, like [`WATCH_NOTICE`].
pub const GRAB_NOTICE: &str = "g";

/// The DOM event the overlay's press target dispatches for a press on the agent's cursor: the `watch` event's name
/// with `:grab` (as secret as it; only the page agent's world, which holds the binding, forwards it).
pub fn grab_event(watch_event: &str) -> String {
    format!("{watch_event}:grab")
}

/// The binding payload of a press on one of the person's marks (Gathered highlights): one fixed letter. Which mark it
/// was stays in the page agent's world until `marks {take: true}` asks.
pub const MARK_NOTICE: &str = "m";

/// The DOM event the marks layer dispatches for a press on a mark: the `watch` event's name with `:mark`.
pub fn mark_event(watch_event: &str) -> String {
    format!("{watch_event}:mark")
}

/// Run in the page agent's isolated world (idempotent): forward the agent's `watch` event `event` to the binding
/// `bind` as a [`WATCH_NOTICE`]. The binding exists only in that world, and the listener reads it at call time, so a
/// world made before the binding was added still forwards once it is. Both names are JSON-quoted into the script.
pub fn watch_forwarder_js(bind: &str, event: &str) -> String {
    let (b, e, n, gn, ge) = (json!(bind), json!(event), json!(WATCH_NOTICE), json!(GRAB_NOTICE), json!(grab_event(event)));
    let (mn, me) = (json!(MARK_NOTICE), json!(mark_event(event)));
    format!(
        "(function(){{var g=globalThis,e={e},b={b},k=e+\"_f\";if(g[k])return;try{{Object.defineProperty(g,k,{{value:true}});}}catch(x){{return;}}\
function s(p){{var f=g[b];if(typeof f===\"function\")try{{f(p);}}catch(x){{}}}}\
g.addEventListener(e,function(){{s({n});}});g.addEventListener({ge},function(){{s({gn});}});g.addEventListener({me},function(){{s({mn});}});}})()"
    )
}

/// Overlay arguments normalised for `__miniAutomation.overlay`.
pub fn parse_overlay(a: &Value) -> MiniResult<Value> {
    let mut o = Map::new();
    if let Some(c) = a.get("cursor") {
        if c.is_null() {
            o.insert("cursor".into(), Value::Null);
        } else {
            let p = parse_point(c, "cursor")?;
            o.insert("cursor".into(), json!({ "x": p.x, "y": p.y }));
        }
    }
    if let Some(h) = a.get("highlight") {
        o.insert("highlight".into(), if h.is_null() { Value::Null } else { json!(parse_ref(h, "highlight")?) });
    }
    if let Some(l) = a.get("label") {
        let l = l.as_str().ok_or_else(|| bad("label must be a string."))?;
        o.insert("label".into(), json!(l.chars().take(120).collect::<String>()));
    }
    if let Some(f) = a.get("frame") {
        match f {
            Value::Null => {
                o.insert("frame".into(), Value::Null);
            }
            Value::String(s) if s == "agent" || s == "person" => {
                o.insert("frame".into(), json!(s));
            }
            _ => return Err(bad("frame is \"agent\", \"person\" or null.")),
        }
    }
    if opt_bool(a, "clear")?.unwrap_or(false) {
        o.insert("clear".into(), json!(true));
    }
    parse_overlay_hands(a, &mut o)?;
    if o.is_empty() {
        return Err(bad("overlay needs a cursor, highlight, label, frame, trail, grab, hint, xray, xrayHold or clear: true."));
    }
    Ok(Value::Object(o))
}

/// Most trail marks an overlay draws (Visible hands: the cursor's last three targets).
pub const OVERLAY_TRAIL_MAX: usize = 3;
/// Longest overlay `hint` in characters.
pub const OVERLAY_HINT_MAX: usize = 80;

/// The Visible hands parts of `overlay` (CONTRACT § 3.1.1): `trail` (up to [`OVERLAY_TRAIL_MAX`] earlier targets,
/// `null` clears), `grab` (whether the cursor takes a press) and `hint` (a short line by the cursor, `null` clears).
fn parse_overlay_hands(a: &Value, o: &mut Map<String, Value>) -> MiniResult<()> {
    if let Some(t) = a.get("trail") {
        match t {
            Value::Null => {
                o.insert("trail".into(), json!([]));
            }
            Value::Array(items) => {
                let mut marks = Vec::new();
                for (i, it) in items.iter().take(OVERLAY_TRAIL_MAX).enumerate() {
                    let what = format!("trail[{i}]");
                    let p = parse_point(it, &what)?;
                    let mut m = json!({ "x": p.x, "y": p.y });
                    match it.get("box") {
                        None | Some(Value::Null) => {}
                        Some(b) => {
                            let bo = b.as_object().ok_or_else(|| bad(format!("{what}.box must be {{x, y, w, h}}.")))?;
                            let n = |k: &str| finite(bo.get(k).ok_or_else(|| bad(format!("{what}.box.{k} is required.")))?, &format!("{what}.box.{k}"));
                            let (x, y, w, h) = (n("x")?, n("y")?, n("w")?, n("h")?);
                            if w > 0.0 && h > 0.0 {
                                m["box"] = json!({ "x": x, "y": y, "w": w, "h": h });
                            }
                        }
                    }
                    marks.push(m);
                }
                o.insert("trail".into(), Value::Array(marks));
            }
            _ => return Err(bad("trail must be a list of {x, y, box?} or null.")),
        }
    }
    if let Some(g) = opt_bool(a, "grab")? {
        o.insert("grab".into(), json!(g));
    }
    if let Some(h) = a.get("hint") {
        match h {
            Value::Null => {
                o.insert("hint".into(), Value::Null);
            }
            Value::String(s) => {
                let s: String = s.chars().filter(|c| !c.is_control()).take(OVERLAY_HINT_MAX).collect();
                o.insert("hint".into(), json!(s));
            }
            _ => return Err(bad("hint must be a string or null.")),
        }
    }
    // X-ray (Labs): outline what the top document loads from other origins, until `xray: false` or `clear`.
    if let Some(x) = opt_bool(a, "xray")? {
        o.insert("xray".into(), json!(x));
    }
    // X-ray, hold to see: arm (or disarm) holding Option (Alt) on the page to show the outlines while held.
    if let Some(x) = opt_bool(a, "xrayHold")? {
        o.insert("xrayHold".into(), json!(x));
    }
    Ok(())
}

/// Longest asking origin `anchor` takes.
pub const ANCHOR_ORIGIN_MAX: usize = 2048;
/// Longest outline key `anchor` takes.
pub const ANCHOR_KEY_MAX: usize = 80;
/// Longest time since a press for `anchor` to name the pressed control, in ms.
pub const ANCHOR_PRESSED_MAX: u64 = 5000;

/// `anchor` (CONTRACT § 3.1.1, Ask from where it asked): exactly one of `arm: bool`, `clear: true` (with an optional
/// `key`) or `origin` (with optional `pressedWithin`, `draw`, `key`), normalised to what `__miniAutomation.anchor` takes.
/// Shared by the Chromium packs and the built-in engines (crates/mini-desktop).
pub fn parse_anchor(a: &Value) -> MiniResult<Value> {
    let key = opt_str(a, "key")?.map(|k| k.chars().filter(|c| !c.is_control()).take(ANCHOR_KEY_MAX).collect::<String>());
    let arm = opt_bool(a, "arm")?;
    let clear = opt_bool(a, "clear")?;
    let origin = opt_str(a, "origin")?;
    match (arm, clear, origin) {
        (Some(on), None, None) => Ok(json!({ "arm": on })),
        (None, Some(true), None) => Ok(match key {
            Some(k) => json!({ "clear": true, "key": k }),
            None => json!({ "clear": true }),
        }),
        (None, None, Some(o)) => {
            if o.len() > ANCHOR_ORIGIN_MAX {
                return Err(bad("origin is too long."));
            }
            let within = opt_u64(a, "pressedWithin")?.unwrap_or(0).min(ANCHOR_PRESSED_MAX);
            let mut m = Map::new();
            m.insert("origin".into(), json!(o));
            m.insert("pressedWithin".into(), json!(within));
            m.insert("draw".into(), json!(opt_bool(a, "draw")?.unwrap_or(false)));
            if let Some(k) = key {
                m.insert("key".into(), json!(k));
            }
            Ok(Value::Object(m))
        }
        _ => Err(bad("anchor needs exactly one of arm, clear: true or origin.")),
    }
}

/// Most marks `marks` takes in one set.
pub const MARKS_MAX: usize = 60;
/// Longest passage of one mark, in characters (a longer one is cut).
pub const MARK_TEXT_MAX: usize = 4000;
/// The colours a mark can have.
pub const MARK_COLORS: &[&str] = &["yellow", "blue", "pink", "green"];

/// `marks` (CONTRACT § 3.1.1, Gathered highlights on the live page): exactly one of `set: [{key?, text, color?}]`,
/// `focus: key` or `clear: true`, normalised to what `__miniAutomation.marks` takes. Keys lose control characters and are
/// cut to 80 characters, passages to 4000; an unknown colour is refused. Shared by the Chromium packs and the built-in
/// engines (crates/mini-desktop).
pub fn parse_marks(a: &Value) -> MiniResult<Value> {
    let clean = |k: &str| k.chars().filter(|c| !c.is_control()).take(ANCHOR_KEY_MAX).collect::<String>();
    let clear = opt_bool(a, "clear")?;
    let focus = opt_str(a, "focus")?;
    let take = opt_bool(a, "take")?;
    let presses = opt_bool(a, "presses")?;
    if a.get("pressEvent").is_some() {
        return Err(bad("The press event is the host's, never the caller's."));
    }
    let set = a.get("set");
    if presses.is_some() && set.is_none() {
        return Err(bad("presses goes with set."));
    }
    match (set, focus, clear, take) {
        (None, None, Some(true), None) => Ok(json!({ "clear": true })),
        (None, None, None, Some(true)) => Ok(json!({ "take": true })),
        (None, Some(k), None, None) => Ok(json!({ "focus": clean(k) })),
        (Some(list), None, None, None) => {
            let list = list.as_array().ok_or_else(|| bad("set is a list of marks."))?;
            if list.len() > MARKS_MAX {
                return Err(bad("At most 60 marks at once."));
            }
            let mut out = Vec::with_capacity(list.len());
            for m in list {
                let text = m.get("text").and_then(Value::as_str).ok_or_else(|| bad("Each mark needs text."))?;
                let key = match m.get("key") {
                    None | Some(Value::Null) => String::new(),
                    Some(Value::String(k)) => clean(k),
                    Some(_) => return Err(bad("A mark's key is a string.")),
                };
                let color = match m.get("color") {
                    None | Some(Value::Null) => "yellow",
                    Some(Value::String(c)) if MARK_COLORS.contains(&c.as_str()) => c.as_str(),
                    Some(_) => return Err(bad("A mark's color is yellow, blue, pink or green.")),
                };
                out.push(json!({ "key": key, "text": text.chars().take(MARK_TEXT_MAX).collect::<String>(), "color": color }));
            }
            Ok(if presses == Some(true) { json!({ "set": out, "presses": true }) } else { json!({ "set": out }) })
        }
        _ => Err(bad("marks needs exactly one of set, focus, take: true or clear: true.")),
    }
}

/// `thirdPartyCookies`: true = block.
pub fn parse_policy(s: &str) -> MiniResult<bool> {
    match s {
        "block" => Ok(true),
        "allow" => Ok(false),
        _ => Err(bad("thirdPartyCookies is \"allow\" or \"block\".")),
    }
}

#[cfg(test)]
mod marks_tests {
    use super::*;

    #[test]
    fn marks_args_are_one_of_set_focus_take_or_clear() {
        assert_eq!(parse_marks(&json!({"id": "w", "clear": true})).unwrap(), json!({"clear": true}));
        assert_eq!(parse_marks(&json!({"focus": "h\u{7}1"})).unwrap(), json!({"focus": "h1"}));
        assert_eq!(
            parse_marks(&json!({"set": [{"key": "a", "text": "Ring buffers", "color": "pink"}, {"text": "x".repeat(MARK_TEXT_MAX + 9)}]})).unwrap(),
            json!({"set": [{"key": "a", "text": "Ring buffers", "color": "pink"}, {"key": "", "text": "x".repeat(MARK_TEXT_MAX), "color": "yellow"}]})
        );
        assert_eq!(parse_marks(&json!({"set": []})).unwrap(), json!({"set": []}));
        assert_eq!(parse_marks(&json!({"set": [], "presses": true})).unwrap(), json!({"set": [], "presses": true}));
        assert_eq!(parse_marks(&json!({"set": [], "presses": false})).unwrap(), json!({"set": []}));
        assert_eq!(parse_marks(&json!({"take": true})).unwrap(), json!({"take": true}));
        let many: Vec<Value> = (0..=MARKS_MAX).map(|_| json!({"text": "t"})).collect();
        for bad in [
            json!({}),
            json!({"clear": false}),
            json!({"clear": true, "focus": "a"}),
            json!({"set": "a"}),
            json!({"set": [{"key": "a"}]}),
            json!({"set": [{"text": "a", "color": "red"}]}),
            json!({"set": [{"text": "a", "key": 3}]}),
            json!({"set": many}),
            json!({"take": false}),
            json!({"take": true, "clear": true}),
            json!({"presses": true}),
            json!({"focus": "a", "presses": true}),
            json!({"set": [], "pressEvent": "x"}),
        ] {
            assert!(parse_marks(&bad).is_err(), "{bad}");
        }
    }
}

#[cfg(test)]
mod anchor_tests {
    use super::*;

    #[test]
    fn anchor_args_are_one_of_arm_clear_or_origin() {
        assert_eq!(parse_anchor(&json!({"id": "w", "arm": true})).unwrap(), json!({"arm": true}));
        assert_eq!(parse_anchor(&json!({"id": "w", "clear": true, "key": "r1"})).unwrap(), json!({"clear": true, "key": "r1"}));
        assert_eq!(parse_anchor(&json!({"clear": true})).unwrap(), json!({"clear": true}));
        assert_eq!(
            parse_anchor(&json!({"origin": "https://a.test", "pressedWithin": 99999, "draw": true, "key": "r\u{7}x"})).unwrap(),
            json!({"origin": "https://a.test", "pressedWithin": ANCHOR_PRESSED_MAX, "draw": true, "key": "rx"})
        );
        assert_eq!(parse_anchor(&json!({"origin": "https://a.test"})).unwrap(), json!({"origin": "https://a.test", "pressedWithin": 0, "draw": false}));
        for bad in [json!({}), json!({"clear": false}), json!({"arm": true, "origin": "https://a.test"}), json!({"arm": 1}), json!({"origin": 5}), json!({"origin": "x", "pressedWithin": -1})] {
            assert!(parse_anchor(&bad).is_err(), "{bad}");
        }
        assert!(parse_anchor(&json!({"origin": "h".repeat(ANCHOR_ORIGIN_MAX + 1)})).is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_args_have_limits() {
        let a = SnapshotArgs::parse(&json!({ "maxNodes": 99999, "bounds": true })).unwrap();
        assert_eq!((a.max_nodes, a.bounds, a.include_hidden), (MAX_NODES, true, false));
        assert_eq!(SnapshotArgs::parse(&json!({})).unwrap().max_nodes, DEFAULT_NODES);
        assert_eq!(err::contract_code(&SnapshotArgs::parse(&json!({ "maxNodes": 0 })).unwrap_err()), "bad_args");
        assert!(SnapshotArgs::parse(&json!({ "frameId": 3 })).is_err());
    }

    #[test]
    fn log_args_parse() {
        let a = LogArgs::parse(&json!({ "since": 4, "levels": ["error"], "limit": 9000 }), true).unwrap();
        assert_eq!((a.since, a.levels.clone(), a.limit), (Some(4), vec!["error".to_string()], MAX_LIMIT));
        assert!(LogArgs::parse(&json!({ "levels": ["loud"] }), true).is_err());
        assert!(LogArgs::parse(&json!({ "limit": 0 }), false).is_err());
        assert!(LogArgs::parse(&json!({ "levels": ["loud"] }), false).unwrap().levels.is_empty());
    }

    #[test]
    fn capture_args_parse() {
        assert_eq!(parse_capture(&json!({})).unwrap(), (CaptureArea::Viewport, ImageFormat::Png, DEFAULT_QUALITY));
        let (a, f, q) = parse_capture(&json!({ "area": { "x": 1, "y": 2, "w": 30, "h": 40 }, "format": "jpeg", "quality": 500 })).unwrap();
        assert_eq!((a, f, q), (CaptureArea::Rect { x: 1.0, y: 2.0, w: 30.0, h: 40.0 }, ImageFormat::Jpeg, 100));
        assert_eq!(parse_capture(&json!({ "area": "fullPage" })).unwrap().0, CaptureArea::FullPage);
        assert_eq!(parse_capture(&json!({ "area": { "ref": "abc12-3" } })).unwrap().0, CaptureArea::Ref("abc12-3".into()));
        assert!(parse_capture(&json!({ "area": { "x": 1, "y": 1, "w": 0, "h": 5 } })).is_err());
        assert!(parse_capture(&json!({ "format": "gif" })).is_err());
    }

    #[test]
    fn image_sizes_come_from_headers() {
        let mut png = vec![0x89, b'P', b'N', b'G', 13, 10, 26, 10, 0, 0, 0, 13, b'I', b'H', b'D', b'R'];
        png.extend_from_slice(&320u32.to_be_bytes());
        png.extend_from_slice(&200u32.to_be_bytes());
        assert_eq!(image_size(&png), Some((320, 200)));
        let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0, 0xFF, 0xC0, 0, 11, 8, 0, 50, 0, 70, 1, 0, 0];
        assert_eq!(image_size(&jpeg), Some((70, 50)));
        assert_eq!(image_size(b"nope"), None);
    }

    #[test]
    fn answers_validate_and_never_print_passwords() {
        let a = Answer::parse("answerAuth", &json!({ "username": "ada", "password": "lovelace" })).unwrap();
        assert!(!format!("{a:?}").contains("lovelace"));
        assert_eq!(Answer::parse("answerAuth", &json!({ "cancel": true })).unwrap(), Answer::Auth { creds: None });
        assert!(Answer::parse("answerAuth", &json!({ "username": "ada" })).is_err());
        assert_eq!(Answer::parse("answerDialog", &json!({ "accept": true, "text": "x" })).unwrap(), Answer::Dialog { accept: true, text: Some("x".into()) });
        assert!(Answer::parse("answerDialog", &json!({})).is_err());
        assert_eq!(Answer::parse("answerPermission", &json!({ "allow": true })).unwrap(), Answer::Permission { allow: true, remember: false });
        assert!(Answer::parse("answerFileChooser", &json!({ "pick": true, "cancel": true })).is_err());
        assert!(Answer::parse("answerFileChooser", &json!({})).is_err());
        assert_eq!(Answer::parse("answerFileChooser", &json!({ "cancel": true })).unwrap(), Answer::FileChooser { pick: false });
    }

    #[test]
    fn overlay_and_policy() {
        assert!(parse_overlay(&json!({})).is_err());
        assert_eq!(parse_overlay(&json!({ "frame": "agent", "cursor": { "x": 1, "y": 2 } })).unwrap()["cursor"]["y"], 2.0);
        assert!(parse_overlay(&json!({ "frame": "red" })).is_err());
        assert!(parse_policy("block").unwrap());
        assert!(parse_policy("maybe").is_err());
    }

    #[test]
    fn targets() {
        assert_eq!(Target::parse(&json!({ "ref": "abcde-1" }), "t").unwrap(), Some(Target::Ref("abcde-1".into())));
        assert_eq!(Target::parse(&json!({ "point": { "x": 1, "y": 2 } }), "t").unwrap(), Some(Target::Point(Point { x: 1.0, y: 2.0 })));
        assert!(Target::parse(&json!({ "ref": "a", "point": { "x": 1, "y": 2 } }), "t").is_err());
        assert_eq!(Target::parse(&json!({}), "t").unwrap(), None);
    }

    #[test]
    fn watch_args_are_capped() {
        assert_eq!(parse_watch(&json!({ "ms": 0 })).unwrap(), 0);
        assert_eq!(parse_watch(&json!({ "ms": 5000 })).unwrap(), 5000);
        assert_eq!(parse_watch(&json!({ "ms": 10_000_000 })).unwrap(), 120_000);
        assert!(parse_watch(&json!({ "ms": -1 })).is_err());
        assert!(parse_watch(&json!({ "ms": 1.5 })).is_err());
        assert!(parse_watch(&json!({})).is_err());
    }

    #[test]
    fn the_watch_forwarder_quotes_its_names_and_sends_only_the_fixed_notice() {
        let js = watch_forwarder_js("__mw_x", "evt\"});alert(1);//");
        assert!(js.contains("b=\"__mw_x\""));
        assert!(js.contains(r#"e="evt\"});alert(1);//""#), "the event name is JSON-quoted: {js}");
        assert!(js.contains("s(\"d\")") && WATCH_NOTICE == "d");
        assert!(js.contains("s(\"g\")") && GRAB_NOTICE == "g", "a press on the cursor is its own fixed notice: {js}");
        assert!(js.contains(r#"addEventListener("evt\"});alert(1);//:grab""#), "the grab event is the watch event with :grab, quoted: {js}");
        assert!(js.contains("defineProperty"), "installed once per world");
    }

    #[test]
    fn overlay_takes_the_visible_hands_parts() {
        let o = parse_overlay(&json!({ "trail": [{ "x": 1, "y": 2, "box": { "x": 0, "y": 0, "w": 10, "h": 5 } }, { "x": 3, "y": 4 }, { "x": 5, "y": 6 }, { "x": 7, "y": 8 }], "grab": true, "hint": "Paused.\u{7} Resume" })).unwrap();
        assert_eq!(o["trail"].as_array().unwrap().len(), OVERLAY_TRAIL_MAX, "the trail keeps three marks");
        assert_eq!(o["trail"][0]["box"], json!({ "x": 0.0, "y": 0.0, "w": 10.0, "h": 5.0 }));
        assert!(o["trail"][1].get("box").is_none());
        assert_eq!(o["grab"], json!(true));
        assert_eq!(o["hint"], json!("Paused. Resume"), "control characters are dropped");
        assert!(o.get("grabEvent").is_none(), "the press event is the host's, never the caller's");
        assert_eq!(parse_overlay(&json!({ "trail": null, "hint": null })).unwrap(), json!({ "trail": [], "hint": null }));
        assert!(parse_overlay(&json!({ "grab": false })).is_ok(), "grab alone is a valid overlay call");
        assert!(parse_overlay(&json!({ "grabEvent": "x" })).is_err(), "a caller's grabEvent is not an overlay part");
        assert!(parse_overlay(&json!({ "trail": [{ "x": 1 }] })).is_err());
        assert!(parse_overlay(&json!({ "trail": "here" })).is_err());
        assert!(parse_overlay(&json!({ "grab": "yes" })).is_err());
        // X-ray: a plain switch, nothing else rides with it.
        assert_eq!(parse_overlay(&json!({ "xray": true })).unwrap(), json!({ "xray": true }));
        assert_eq!(parse_overlay(&json!({ "xray": false })).unwrap(), json!({ "xray": false }));
        assert!(parse_overlay(&json!({ "xray": "on" })).is_err());
        assert_eq!(parse_overlay(&json!({ "xrayHold": true })).unwrap(), json!({ "xrayHold": true }));
        assert!(parse_overlay(&json!({ "hint": 3 })).is_err());
        let long = "a".repeat(200);
        assert_eq!(parse_overlay(&json!({ "hint": long })).unwrap()["hint"].as_str().unwrap().len(), OVERLAY_HINT_MAX);
        assert_eq!(grab_event("__me_x"), "__me_x:grab");
    }
}
