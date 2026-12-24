//! Automation, prompts and inspection ops of `host.webview` (CONTRACT § 3.1.1): argument parsing and
//! validation, error mapping, the input plan (which native events a click, a typed string or a key chord
//! becomes), and the glue to the shared page script (`assets/automation/page-agent.js`).
//!
//! Nothing here touches a window, so all of it is unit tested without a display. The engine specific parts
//! live in `auto_gtk.rs` (WebKitGTK), `auto_mac.rs` (WKWebView) and `auto_win.rs` (WebView2); the call
//! orchestration (script or native input, fallbacks, `navigated`) is `drive.rs`.

use crate::ops::{Bounds, Secret, Store};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use mini_host::engines::{autokeys, autoplan};
pub use mini_host::engines::autokeys::{Action, Key};
pub use mini_host::engines::autoplan::{
    auth_scheme, capture_result, err, parse_point, parse_ref, ImageFormat, Point, Target, DEFAULT_LIMIT, DEFAULT_QUALITY, LEVELS, MAX_COORD, MAX_LIMIT, MAX_NODES, MAX_TEXT,
    OVERLAY_HINT_MAX, OVERLAY_TRAIL_MAX, PAGE_AGENT_JS, WORLD_NAME,
};
use mini_host::engines::autoplan::{opt_bool, opt_str, request_id};
pub use mini_host::engines::autostate::normalize_origin;
use serde_json::{json, Map, Value};

/// Page-world hooks for the console and the network log, on engines without a native feed.
pub const PAGE_HOOKS_JS: &str = include_str!("../../../assets/automation/page-hooks.js");

pub const DEFAULT_MAX_NODES: u32 = autoplan::DEFAULT_NODES;
pub const MAX_VALUES: usize = 200;
pub const MAX_ID: usize = 128;

fn bad(msg: impl Into<String>) -> MiniError {
    err::bad_args(msg)
}

// ---------------------------------------------------------------------------------------------------- args

fn req_str<'a>(args: &'a Value, key: &str) -> MiniResult<&'a str> {
    match args.get(key) {
        Some(Value::String(s)) => Ok(s),
        Some(_) => Err(bad(format!("{key} must be a string."))),
        None => Err(bad(format!("{key} is required."))),
    }
}

pub fn id_of(args: &Value) -> MiniResult<String> {
    let id = req_str(args, "id")?;
    if id.is_empty() || id.len() > MAX_ID || id.chars().any(|c| c.is_control()) {
        return Err(bad("id is not valid."));
    }
    Ok(id.to_string())
}

// ----------------------------------------------------------------------------------------------- snapshot

#[derive(Debug, Clone, PartialEq)]
pub struct SnapshotArgs {
    pub id: String,
    pub frame_id: Option<String>,
    pub max_nodes: u32,
    pub include_hidden: bool,
    pub bounds: bool,
}

impl SnapshotArgs {
    fn parse(args: &Value) -> MiniResult<Self> {
        let a = autoplan::SnapshotArgs::parse(args)?;
        Ok(SnapshotArgs { id: id_of(args)?, frame_id: a.frame_id, max_nodes: a.max_nodes, include_hidden: a.include_hidden, bounds: a.bounds })
    }

    /// The options object handed to `__miniAutomation.snapshot`.
    pub fn to_agent(&self) -> Value {
        let mut o = Map::new();
        o.insert("maxNodes".into(), json!(self.max_nodes));
        o.insert("includeHidden".into(), json!(self.include_hidden));
        o.insert("bounds".into(), json!(self.bounds));
        if let Some(f) = &self.frame_id {
            o.insert("frameId".into(), json!(f));
        }
        Value::Object(o)
    }
}

// ---------------------------------------------------------------------------------------------------- input

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Modifier {
    Shift,
    Control,
    Alt,
    Meta,
}

impl Modifier {
    pub fn parse(s: &str) -> Option<Modifier> {
        match s {
            "Shift" => Some(Modifier::Shift),
            "Control" => Some(Modifier::Control),
            "Alt" => Some(Modifier::Alt),
            "Meta" => Some(Modifier::Meta),
            _ => None,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Modifier::Shift => "Shift",
            Modifier::Control => "Control",
            Modifier::Alt => "Alt",
            Modifier::Meta => "Meta",
        }
    }
    fn bit(self) -> u8 {
        match self {
            Modifier::Shift => autokeys::SHIFT,
            Modifier::Control => autokeys::CTRL,
            Modifier::Alt => autokeys::ALT,
            Modifier::Meta => autokeys::META,
        }
    }
}

/// The modifier keys held during an event.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Hash)]
pub struct Mods {
    pub shift: bool,
    pub ctrl: bool,
    pub alt: bool,
    pub meta: bool,
}

impl Mods {
    pub fn from_list(list: &[Modifier]) -> Mods {
        let mut m = Mods::default();
        for x in list {
            match x {
                Modifier::Shift => m.shift = true,
                Modifier::Control => m.ctrl = true,
                Modifier::Alt => m.alt = true,
                Modifier::Meta => m.meta = true,
            }
        }
        m
    }
    pub fn any(self) -> bool {
        self.shift || self.ctrl || self.alt || self.meta
    }
    /// Ctrl, Alt or Meta held: a key press does not type text.
    pub fn command(self) -> bool {
        self.ctrl || self.alt || self.meta
    }
    fn bits(self) -> u8 {
        (if self.shift { autokeys::SHIFT } else { 0 })
            | (if self.ctrl { autokeys::CTRL } else { 0 })
            | (if self.alt { autokeys::ALT } else { 0 })
            | (if self.meta { autokeys::META } else { 0 })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct InputArgs {
    pub id: String,
    pub action: Action,
    pub target: Option<Target>,
    pub text: Option<String>,
    pub key: Option<String>,
    pub values: Vec<String>,
    pub delta: Option<Point>,
    pub to: Option<Target>,
    pub modifiers: Vec<Modifier>,
    /// `type`: clear the field first (default no); `fill`: replace the value (default yes), false appends.
    pub clear: Option<bool>,
    /// Who the input acts for (set by the capability, never parsed): `None` is the trusted path.
    pub owner: Option<crate::cap::PageOwner>,
}

impl InputArgs {
    fn parse(args: &Value) -> MiniResult<Self> {
        let a = autokeys::InputArgs::parse(args)?;
        let modifiers = [(autokeys::SHIFT, Modifier::Shift), (autokeys::CTRL, Modifier::Control), (autokeys::ALT, Modifier::Alt), (autokeys::META, Modifier::Meta)]
            .into_iter()
            .filter(|(b, _)| a.modifiers & b != 0)
            .map(|(_, m)| m)
            .collect();
        Ok(InputArgs {
            id: id_of(args)?,
            action: a.action,
            target: a.target,
            text: a.text,
            key: a.key,
            values: a.values,
            delta: a.delta,
            to: a.to,
            modifiers,
            clear: a.clear,
            owner: None,
        })
    }

    /// The `args` object of `__miniAutomation.scriptInput` (the untrusted fallback).
    pub fn to_script_args(&self) -> Value {
        autokeys::InputArgs {
            action: self.action,
            target: self.target.clone(),
            text: self.text.clone(),
            key: self.key.clone(),
            values: self.values.clone(),
            delta: self.delta,
            to: self.to.clone(),
            modifiers: Mods::from_list(&self.modifiers).bits(),
            clear: self.clear,
        }
        .script_args()
    }
}

// ------------------------------------------------------------------------------------------ console/network

#[derive(Debug, Clone, PartialEq)]
pub struct LogArgs {
    pub id: String,
    pub since: Option<u64>,
    pub levels: Vec<String>,
    pub limit: usize,
}

impl LogArgs {
    fn parse(args: &Value, with_levels: bool) -> MiniResult<Self> {
        let a = autoplan::LogArgs::parse(args, with_levels)?;
        Ok(LogArgs { id: id_of(args)?, since: a.since, levels: a.levels, limit: a.limit })
    }
}

// ----------------------------------------------------------------------------------------------- capture

/// What a `capture` call asked to see.
#[derive(Debug, Clone, PartialEq)]
pub enum CaptureArea {
    Viewport,
    /// A viewport thumbnail. Engines without this optimization ignore the hint.
    #[cfg(target_os = "macos")]
    Thumbnail,
    FullPage,
    /// `{x,y,w,h}` in viewport CSS pixels.
    Rect(Bounds),
    Ref(String),
}

pub fn parse_capture(args: &Value) -> MiniResult<(CaptureArea, ImageFormat, u8)> {
    let (area, format, quality) = autoplan::parse_capture(args)?;
    let area = match area {
        autoplan::CaptureArea::Viewport => CaptureArea::Viewport,
        autoplan::CaptureArea::FullPage => CaptureArea::FullPage,
        autoplan::CaptureArea::Rect { x, y, w, h } => CaptureArea::Rect(Bounds { x, y, w, h }),
        autoplan::CaptureArea::Ref(r) => CaptureArea::Ref(r),
    };
    #[cfg(target_os = "macos")]
    let area = if area == CaptureArea::Viewport && args.get("thumbnail").and_then(Value::as_bool) == Some(true) {
        CaptureArea::Thumbnail
    } else {
        area
    };
    Ok((area, format, quality))
}

// ------------------------------------------------------------------------------------------------ prompts

#[derive(Debug, Clone, PartialEq)]
pub enum AnswerArgs {
    Dialog { accept: bool, text: Option<String> },
    Permission { allow: bool, remember: bool },
    Auth { creds: Option<(String, Secret)> },
    FileChooser { pick: bool },
}

impl AnswerArgs {
    pub fn kind(&self) -> PromptKind {
        match self {
            AnswerArgs::Dialog { .. } => PromptKind::Dialog,
            AnswerArgs::Permission { .. } => PromptKind::Permission,
            AnswerArgs::Auth { .. } => PromptKind::Auth,
            AnswerArgs::FileChooser { .. } => PromptKind::FileChooser,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PromptKind {
    Dialog,
    Permission,
    Auth,
    FileChooser,
}

impl PromptKind {
    /// Unanswered after this long, the prompt gets its safe answer (CONTRACT § 3.1.1).
    pub fn timeout(self) -> std::time::Duration {
        std::time::Duration::from_secs(match self {
            PromptKind::Dialog | PromptKind::Permission => 60,
            PromptKind::Auth | PromptKind::FileChooser => 120,
        })
    }
    /// What an unanswered (or abandoned) prompt does: dismiss, deny, cancel, cancel.
    pub fn default_answer(self) -> AnswerArgs {
        match self {
            PromptKind::Dialog => AnswerArgs::Dialog { accept: false, text: None },
            PromptKind::Permission => AnswerArgs::Permission { allow: false, remember: false },
            PromptKind::Auth => AnswerArgs::Auth { creds: None },
            PromptKind::FileChooser => AnswerArgs::FileChooser { pick: false },
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            PromptKind::Dialog => "dialog",
            PromptKind::Permission => "permission",
            PromptKind::Auth => "authRequest",
            PromptKind::FileChooser => "fileChooser",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Answer {
    pub id: String,
    pub request_id: String,
    pub answer: AnswerArgs,
}

impl Answer {
    fn parse(op: &str, args: &Value) -> MiniResult<Answer> {
        let answer = match autoplan::Answer::parse(op, args)? {
            autoplan::Answer::Dialog { accept, text } => AnswerArgs::Dialog { accept, text },
            autoplan::Answer::Permission { allow, remember } => AnswerArgs::Permission { allow, remember },
            autoplan::Answer::Auth { creds } => AnswerArgs::Auth { creds: creds.map(|(u, autoplan::Secret(p))| (u, Secret(p))) },
            autoplan::Answer::FileChooser { pick } => AnswerArgs::FileChooser { pick },
        };
        Ok(Answer { id: id_of(args)?, request_id: request_id(args)?, answer })
    }
}

// ----------------------------------------------------------------------------------- overlay, store policy

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CookiePolicy {
    Allow,
    Block,
}

impl CookiePolicy {
    pub fn parse(s: &str) -> MiniResult<CookiePolicy> {
        Ok(if autoplan::parse_policy(s)? { CookiePolicy::Block } else { CookiePolicy::Allow })
    }
    pub fn as_str(self) -> &'static str {
        match self {
            CookiePolicy::Allow => "allow",
            CookiePolicy::Block => "block",
        }
    }
}

/// The policy of a `create` call, if it carries one.
pub fn parse_create_policy(args: &Value) -> MiniResult<Option<CookiePolicy>> {
    opt_str(args, "thirdPartyCookies")?.map(CookiePolicy::parse).transpose()
}

/// Overlay arguments, validated and normalised to what `__miniAutomation.overlay` takes.
fn parse_overlay(args: &Value) -> MiniResult<(String, Value)> {
    Ok((id_of(args)?, autoplan::parse_overlay(args)?))
}

// ---------------------------------------------------------------------------------------------------- ops

/// A validated automation call (everything of § 3.1.1 except `capture` with its area, which has its own
/// variant in `ops.rs`, and the `thirdPartyCookies` of `create`).
#[derive(Debug, Clone, PartialEq)]
pub enum AutoOp {
    Snapshot(SnapshotArgs),
    Frames { id: String },
    Input(InputArgs),
    Console(LogArgs),
    Network(LogArgs),
    Answer(Answer),
    /// `holdPrompt {id, requestId}`: keep a pending prompt alive past its backstop (up to 30 minutes).
    Hold { id: String, request_id: String },
    /// `developer_mode` is set by Mini's host router (never by the caller's own arguments surviving): without it the
    /// desktop refuses (CONTRACT § 3.1.1, D21).
    Inspect { id: String, developer_mode: bool, mode: Option<String>, point: Option<(f64, f64)> },
    Overlay { id: String, args: Value },
    /// `watch {id, ms}`: while a wait is pending, the page announces DOM changes (`domChanged` events, at most every
    /// 40 ms) for `ms` (at most 120000); `ms: 0` disarms. The observer exists in the page only while armed.
    Watch { id: String, ms: u64 },
    /// X-ray: the other origins the page's current document sent requests to, as counts.
    Origins { id: String },
    /// Ask from where it asked: `anchor {id, arm | clear | origin, ...}`, run by the page agent (args normalised).
    Anchor { id: String, args: Value },
    /// Gathered highlights on the live page: `marks {id, set | focus | clear}`, run by the page agent (args normalised).
    Marks { id: String, args: Value },
    /// X-ray, "Stored about you": `stored {id}`, cookie counts from the engine and storage sizes from the page agent.
    Stored { id: String },
    /// Look again: `docCache {id}`, what the top document's own response said about keeping a copy.
    DocCache { id: String },
    SetStorePolicy { store: Store, policy: CookiePolicy },
}

/// Names of the ops this module parses.
pub const AUTO_OPS: &[&str] = &[
    "snapshot", "input", "frames", "console", "network", "answerDialog", "answerPermission", "answerAuth", "answerFileChooser", "holdPrompt", "inspect", "overlay",
    "watch", "setStorePolicy", "origins", "anchor", "marks", "stored", "docCache",
];

impl AutoOp {
    /// `None` when `op` is not one of ours.
    pub fn parse(op: &str, args: &Value) -> Option<MiniResult<AutoOp>> {
        Some(match op {
            "snapshot" => SnapshotArgs::parse(args).map(AutoOp::Snapshot),
            "frames" => id_of(args).map(|id| AutoOp::Frames { id }),
            "origins" => id_of(args).map(|id| AutoOp::Origins { id }),
            "stored" => id_of(args).map(|id| AutoOp::Stored { id }),
            "docCache" => id_of(args).map(|id| AutoOp::DocCache { id }),
            "anchor" => (|| Ok(AutoOp::Anchor { id: id_of(args)?, args: autoplan::parse_anchor(args)? }))(),
            "marks" => (|| Ok(AutoOp::Marks { id: id_of(args)?, args: autoplan::parse_marks(args)? }))(),
            "input" => InputArgs::parse(args).map(AutoOp::Input),
            "console" => LogArgs::parse(args, true).map(AutoOp::Console),
            "network" => LogArgs::parse(args, false).map(AutoOp::Network),
            "answerDialog" | "answerPermission" | "answerAuth" | "answerFileChooser" => Answer::parse(op, args).map(AutoOp::Answer),
            "holdPrompt" => (|| Ok(AutoOp::Hold { id: id_of(args)?, request_id: request_id(args)? }))(),
            "inspect" => (|| {
                let mode = opt_str(args, "mode")?;
                if mode.is_some_and(|m| !matches!(m, "open" | "pick" | "point")) {
                    return Err(bad("mode must be open, pick or point."));
                }
                let point = if mode == Some("point") {
                    let coord = |key| args.get(key).and_then(Value::as_f64).filter(|n| n.is_finite()).ok_or_else(|| bad(format!("{key} must be a finite coordinate.")));
                    Some((coord("x")?, coord("y")?))
                } else { None };
                Ok(AutoOp::Inspect { id: id_of(args)?, developer_mode: opt_bool(args, "developerMode")?.unwrap_or(false), mode: mode.map(String::from), point })
            })(),
            "overlay" => parse_overlay(args).map(|(id, args)| AutoOp::Overlay { id, args }),
            "watch" => (|| Ok(AutoOp::Watch { id: id_of(args)?, ms: autoplan::parse_watch(args)? }))(),
            "setStorePolicy" => (|| {
                let store = match req_str(args, "store")? {
                    "personal" => Store::Personal,
                    "agent" => Store::Agent,
                    s if s.starts_with(mini_host::engines::PROJECT_PREFIX) => Store::parse_name(s).map_err(|_| bad("store is personal, agent or project-<key>."))?,
                    _ => return Err(bad("store is personal, agent or project-<key>.")),
                };
                let policy = CookiePolicy::parse(req_str(args, "thirdPartyCookies")?)?;
                Ok(AutoOp::SetStorePolicy { store, policy })
            })(),
            _ => return None,
        })
    }

    pub fn target_id(&self) -> Option<&str> {
        match self {
            AutoOp::Snapshot(a) => Some(&a.id),
            AutoOp::Frames { id } | AutoOp::Inspect { id, .. } | AutoOp::Overlay { id, .. } | AutoOp::Watch { id, .. } | AutoOp::Origins { id } | AutoOp::Stored { id } | AutoOp::DocCache { id } | AutoOp::Anchor { id, .. } | AutoOp::Marks { id, .. } => Some(id),
            AutoOp::Input(a) => Some(&a.id),
            AutoOp::Console(a) | AutoOp::Network(a) => Some(&a.id),
            AutoOp::Answer(a) => Some(&a.id),
            AutoOp::Hold { id, .. } => Some(id),
            AutoOp::SetStorePolicy { .. } => None,
        }
    }
}

/// The person chooses files, never an agent (CONTRACT § 3.1.1): `answerFileChooser {pick: true}` from an agentic actor is
/// refused here as well as in the host's router, so no path to the engine's dialog skips it.
pub fn file_pick_gate(actor: &mini_contract::Actor, op: &AutoOp) -> MiniResult<()> {
    if let AutoOp::Answer(Answer { answer: AnswerArgs::FileChooser { pick: true }, .. }) = op {
        if actor.is_agentic() {
            return Err(MiniError::forbidden("Only the person can choose files for a page; an agent cannot.").with_detail(serde_json::json!({ "reason": "agent", "code": "forbidden" })));
        }
    }
    Ok(())
}

// ------------------------------------------------------------------------------------------- inspect gate

/// Who may open an inspector, and when (D21): never an agent, and only with developer mode on. The host's router sets
/// `developerMode` from the setting and the organisation's policy and replaces whatever the caller sent.
pub fn inspect_gate(actor: &mini_contract::Actor, developer_mode: bool) -> MiniResult<()> {
    if actor.is_agentic() {
        return Err(MiniError::forbidden("Only the person can open a page inspector; agents cannot.").with_detail(serde_json::json!({ "reason": "agent", "code": "forbidden" })));
    }
    if !developer_mode {
        return Err(MiniError::forbidden("Inspect Element needs developer mode. Turn it on in Settings › Advanced › Developer, then try again.")
            .with_detail(serde_json::json!({ "reason": "developer_mode_off", "code": "forbidden" })));
    }
    Ok(())
}

/// The only address the inspector window may show: the Chromium engine's own DevTools page on its loopback port,
/// naming one page of that same browser (`/devtools/inspector.html?ws=127.0.0.1:<port>/devtools/page/<hex id>`).
pub fn validate_inspector_url(url: &str) -> MiniResult<u16> {
    let bad = || MiniError::invalid("That is not an inspector address.");
    let rest = url.strip_prefix("http://127.0.0.1:").ok_or_else(bad)?;
    let (port, rest) = rest.split_once('/').ok_or_else(bad)?;
    let port_n: u16 = port.parse().ok().filter(|p| *p != 0 && port.chars().all(|c| c.is_ascii_digit())).ok_or_else(bad)?;
    let q = rest.strip_prefix("devtools/inspector.html?ws=127.0.0.1:").ok_or_else(bad)?;
    let target = q.strip_prefix(port).and_then(|r| r.strip_prefix("/devtools/page/")).ok_or_else(bad)?;
    if target.is_empty() || target.len() > 64 || !target.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(bad());
    }
    Ok(port_n)
}

// ------------------------------------------------------------------------------------------- page agent glue

/// What [`agent_call`] evaluates to in a document that has no agent (one the document-start script did not reach,
/// such as a page that was already loaded when the script was added): run [`agent_script`] instead.
pub const AGENT_MISSING: &str = "__mini_agent_missing__";

/// A script (an expression) that runs `__miniAutomation.<func>(...args)` in the isolated world and evaluates to the
/// JSON text of its result, or to [`AGENT_MISSING`]. The agent is installed at document start in every document
/// (`auto_mac`/`auto_gtk`/`auto_win`), so the 65 KB bundle is not sent with each call.
pub fn agent_call(func: &str, args: &[Value]) -> String {
    format!("(function(){{var A=globalThis.__miniAutomation;if(!A||typeof A.{func}!=='function')return '{AGENT_MISSING}';{}}})()", agent_invoke(func, args))
}

/// [`agent_call`] with the agent bundle in front: it installs the agent when the document has none (the bundle does
/// nothing when it is already there). The fallback after an [`AGENT_MISSING`] answer.
pub fn agent_script(func: &str, args: &[Value]) -> String {
    format!("(function(){{{PAGE_AGENT_JS}\n;var A=globalThis.__miniAutomation;{}}})()", agent_invoke(func, args))
}

/// The common tail: mark the page attached for its log hooks (the event crosses from the isolated world to the
/// page world's listener; see `page-hooks.js`), then call the agent and hand back JSON text.
fn agent_invoke(func: &str, args: &[Value]) -> String {
    debug_assert!(func.chars().all(|c| c.is_ascii_alphanumeric()), "function names are fixed identifiers");
    let list: Vec<String> = args.iter().map(|a| serde_json::to_string(a).unwrap_or_else(|_| "null".into()).replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029")).collect();
    format!(
        "try{{window.dispatchEvent(new Event('{}'));}}catch(e){{}}try{{return JSON.stringify(A.{func}({}));}}catch(e){{return JSON.stringify({{ok:false,code:'internal',message:String((e&&e.message)||e)}});}}",
        hooks_attach_event(),
        list.join(",")
    )
}

/// Whether an [`agent_call`] answer says the document has no agent (engines may hand the string back JSON-encoded).
pub fn agent_missing(raw: &str) -> bool {
    let raw = raw.trim();
    raw == AGENT_MISSING || raw.strip_prefix('"').and_then(|r| r.strip_suffix('"')) == Some(AGENT_MISSING)
}

/// The DOM event that marks a page "attached" for its log hooks: a per-launch secret (the page world never sees the
/// automation scripts, so it cannot learn it; knowing it would only let a page post its own logs sooner).
pub fn hooks_attach_event() -> &'static str {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| format!("mini-hooks-{}", crate::ipc::new_nonce()))
}

/// The agent's answer (JSON text, possibly itself a JSON string as the engines hand it back) as a result
/// object without the `ok` flag, or the contract error for `{ok:false, code, message}`.
pub fn unwrap_agent(raw: &str) -> MiniResult<Value> {
    let raw = raw.trim();
    if raw.is_empty() || raw == "null" {
        return Err(MiniError::new(ErrorCode::Conflict, "The page could not run the script. It may still be loading, or it blocked scripts."));
    }
    let mut v: Value = serde_json::from_str(raw).map_err(|_| MiniError::internal("The page answered with something unreadable."))?;
    // Some engines return the string with JSON encoding applied twice.
    if let Value::String(s) = &v {
        v = serde_json::from_str(s).map_err(|_| MiniError::internal("The page answered with something unreadable."))?;
    }
    shape_agent(v)
}

/// Same as [`unwrap_agent`] for an already parsed value.
pub fn shape_agent(v: Value) -> MiniResult<Value> {
    let Value::Object(mut o) = v else { return Err(MiniError::internal("The page answered with something unreadable.")) };
    if o.get("ok").and_then(|b| b.as_bool()) == Some(true) {
        o.remove("ok");
        return Ok(Value::Object(o));
    }
    let code = o.get("code").and_then(|c| c.as_str()).unwrap_or("internal");
    let message = o.get("message").and_then(|m| m.as_str()).unwrap_or("The page script failed.").chars().take(300).collect::<String>();
    Err(match code {
        "stale_ref" => err::stale_ref(message),
        "not_found" => err::not_found(message),
        "bad_args" => err::bad_args(message),
        "unsupported" => err::unsupported(message),
        _ => MiniError::internal(message),
    })
}

fn decode_b64_head(b64: &str, max_chars: usize) -> Option<Vec<u8>> {
    use base64::Engine as _;
    let head: String = b64.chars().take(max_chars).collect();
    let head = &head[..head.len() - head.len() % 4];
    base64::engine::general_purpose::STANDARD.decode(head).ok()
}

/// Width and height of a base64 PNG (from its header), if it is one.
pub fn png_dimensions_b64(b64: &str) -> Option<(u32, u32)> {
    // 32 base64 characters carry 24 bytes: signature, IHDR length and type, width and height.
    let bytes = decode_b64_head(b64, 48)?;
    bytes.starts_with(b"\x89PNG\r\n\x1a\n").then(|| autoplan::image_size(&bytes)).flatten()
}

/// Width and height of a base64 PNG or JPEG (read from its header), if it is one.
pub fn image_dimensions_b64(mime: &str, b64: &str) -> Option<(u32, u32)> {
    if mime == "image/png" {
        return png_dimensions_b64(b64);
    }
    // A JPEG's size sits in its first start-of-frame segment, after any metadata: read the first 64 KB.
    let bytes = decode_b64_head(b64, 87_380)?;
    bytes.starts_with(&[0xFF, 0xD8]).then(|| autoplan::image_size(&bytes)).flatten()
}

/// The DOM event the agent's `watch` observer dispatches and the page hooks forward as a `{k:"d"}` notice: the attach
/// event's name with `:dom` (as secret as it; see `page-hooks.js`).
pub fn hooks_dom_event() -> String {
    format!("{}:dom", hooks_attach_event())
}

/// The DOM event the overlay's press target dispatches when the person presses the agent's cursor (Visible hands), and
/// the page hooks forward as a `{k:"g"}` notice: the attach event's name with `:grab` (as secret as it).
pub fn hooks_grab_event() -> String {
    format!("{}:grab", hooks_attach_event())
}

/// The DOM event the marks layer dispatches when the person presses one of their marks (Gathered highlights), and the
/// page hooks forward as a `{k:"m"}` notice: the attach event's name with `:mark` (as secret as it).
pub fn hooks_mark_event() -> String {
    format!("{}:mark", hooks_attach_event())
}

/// The page-world hook script for one page: the nonce is the secret its messages carry; the attach event is the one
/// every automation call dispatches ([`hooks_attach_event`]).
pub fn hooks_script(nonce: &str, console: bool, network: bool) -> String {
    PAGE_HOOKS_JS
        .replace("__MINI_NONCE__", nonce)
        .replace("__MINI_ATTACH__", hooks_attach_event())
        .replace("__MINI_CONSOLE__", if console { "true" } else { "false" })
        .replace("__MINI_NETWORK__", if network { "true" } else { "false" })
}

/// Tiny subframe-only press forwarder (~350 bytes) so iframes never parse/compile the full 14.5 KB `page-hooks.js`.
/// Returns immediately in the top frame (which already runs `hooks_script`).
pub fn subframe_press_script(nonce: &str) -> String {
    const SUBFRAME_PRESS_JS: &str = "(()=>{if(window===window.top)return;var i=window.ipc||window.webkit?.messageHandlers?.ipc;if(!i||typeof i.postMessage!=='function')return;var p=i.postMessage.bind(i),s=JSON.stringify,n=Date.now.bind(Date);window.addEventListener(window.PointerEvent?'pointerdown':'mousedown',function(e){if(e.isTrusted)p(s({n:'__MINI_NONCE__',b:[{k:'p',ts:n()}]}));},{capture:true,passive:true});})();";
    SUBFRAME_PRESS_JS.replace("__MINI_NONCE__", nonce)
}

// ------------------------------------------------------------------------------------------ input planning

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Button {
    Left,
    Middle,
    Right,
}

/// One native input event, in viewport CSS pixels. Each engine turns these into its own events.
#[derive(Debug, Clone, PartialEq)]
pub enum RawEvent {
    MouseMove { x: f64, y: f64, mods: Mods },
    MouseDown { x: f64, y: f64, button: Button, count: u32, mods: Mods },
    MouseUp { x: f64, y: f64, button: Button, count: u32, mods: Mods },
    /// Scroll by `dx`, `dy` CSS pixels (positive = right / down) with the pointer at (x, y).
    Wheel { x: f64, y: f64, dx: f64, dy: f64, mods: Mods },
    KeyDown { key: Key, mods: Mods },
    KeyUp { key: Key, mods: Mods },
}

fn modifier_key(m: Modifier) -> Key {
    autokeys::modifier_key(m.bit())
}

/// The key a single character types.
pub fn key_for_char(c: char, mods: Mods) -> Key {
    autokeys::key_for_char(c, mods.bits())
}

/// The key with a DOM name ("Enter", "ArrowLeft", "F5" …), `None` for a name that is not one.
pub fn key_named(name: &str, mods: Mods) -> Option<Key> {
    autokeys::named(name, mods.bits())
}

/// `"Control+a"` → ([Control], key a). Names are case-insensitive aliases (`ctrl`, `cmd`, `esc`, `return`…).
pub fn parse_chord(s: &str) -> MiniResult<(Vec<Modifier>, Key)> {
    if s == "+" {
        return Ok((vec![], key_for_char('+', Mods::default())));
    }
    let mut parts: Vec<&str> = s.split('+').collect();
    let mut last = parts.pop().unwrap_or_default();
    // "Control++" = Control and the plus key
    if last.is_empty() && !parts.is_empty() {
        last = "+";
        parts.pop();
    }
    let mut mods: Vec<Modifier> = Vec::new();
    for p in parts {
        let m = autokeys::canonical(p).and_then(Modifier::parse).ok_or_else(|| bad(format!("Unknown modifier \"{}\" in \"{}\". Use Control, Shift, Alt or Meta.", p.chars().take(20).collect::<String>(), s.chars().take(40).collect::<String>())))?;
        if !mods.contains(&m) {
            mods.push(m);
        }
    }
    let mset = Mods::from_list(&mods);
    if let Some(name) = autokeys::canonical(last) {
        if let Some(m) = Modifier::parse(name) {
            // a bare modifier ("Shift") is a key press of its own
            return Ok((mods, modifier_key(m)));
        }
        return key_named(name, mset).map(|k| (mods.clone(), k)).ok_or_else(|| bad(format!("Unknown key \"{}\".", last.chars().take(20).collect::<String>())));
    }
    let mut chars = last.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) => {
            // an upper-case letter implies Shift
            let mut m2 = mods.clone();
            if c.is_uppercase() && !m2.contains(&Modifier::Shift) {
                m2.push(Modifier::Shift);
            }
            let ms = Mods::from_list(&m2);
            Ok((m2, key_for_char(c, ms)))
        }
        _ => {
            // F1…F12 and the other names of NAMED, as written
            key_named(last, mset).map(|k| (mods, k)).ok_or_else(|| bad(format!("Unknown key \"{}\".", last.chars().take(20).collect::<String>())))
        }
    }
}

/// Key events for one chord: modifiers down, the key down and up, modifiers up.
pub fn chord_events(mods: &[Modifier], key: Key) -> Vec<RawEvent> {
    fn with(m: Mods, x: Modifier, on: bool) -> Mods {
        let mut m = m;
        match x {
            Modifier::Shift => m.shift = on,
            Modifier::Control => m.ctrl = on,
            Modifier::Alt => m.alt = on,
            Modifier::Meta => m.meta = on,
        }
        m
    }
    let held = Mods::from_list(mods);
    let mut out = Vec::new();
    let mut so_far = Mods::default();
    for m in mods {
        so_far = with(so_far, *m, true);
        out.push(RawEvent::KeyDown { key: modifier_key(*m), mods: so_far });
    }
    out.push(RawEvent::KeyDown { key: key.clone(), mods: held });
    out.push(RawEvent::KeyUp { key, mods: held });
    let mut remaining = held;
    for m in mods.iter().rev() {
        remaining = with(remaining, *m, false);
        out.push(RawEvent::KeyUp { key: modifier_key(*m), mods: remaining });
    }
    out
}

/// Key events for typed text: a key down and up per character (a newline is Enter).
pub fn type_events(text: &str, base: Mods) -> Vec<RawEvent> {
    let mut out = Vec::new();
    for c in text.chars() {
        let mut mods = base;
        // typed capitals and shifted symbols carry Shift
        if (c.is_uppercase() || autokeys::needs_shift(c)) && !mods.shift {
            mods.shift = true;
        }
        let key = key_for_char(c, mods);
        out.push(RawEvent::KeyDown { key: key.clone(), mods });
        out.push(RawEvent::KeyUp { key, mods });
    }
    out
}

/// A click at a point: move, press, release (twice for a double click).
pub fn click_events(p: Point, button: Button, double: bool, mods: Mods) -> Vec<RawEvent> {
    let mut out = vec![RawEvent::MouseMove { x: p.x, y: p.y, mods }];
    for n in 1..=(if double { 2 } else { 1 }) {
        out.push(RawEvent::MouseDown { x: p.x, y: p.y, button, count: n, mods });
        out.push(RawEvent::MouseUp { x: p.x, y: p.y, button, count: n, mods });
    }
    out
}

pub fn hover_events(p: Point, mods: Mods) -> Vec<RawEvent> {
    // a short approach so pages that track movement see more than one position
    vec![RawEvent::MouseMove { x: p.x - 1.0, y: p.y - 1.0, mods }, RawEvent::MouseMove { x: p.x, y: p.y, mods }]
}

pub fn drag_events(from: Point, to: Point, mods: Mods) -> Vec<RawEvent> {
    let mut out = vec![RawEvent::MouseMove { x: from.x, y: from.y, mods }, RawEvent::MouseDown { x: from.x, y: from.y, button: Button::Left, count: 1, mods }];
    const STEPS: u32 = 8;
    for i in 1..=STEPS {
        let t = i as f64 / STEPS as f64;
        out.push(RawEvent::MouseMove { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, mods });
    }
    out.push(RawEvent::MouseUp { x: to.x, y: to.y, button: Button::Left, count: 1, mods });
    out
}

pub fn scroll_events(at: Point, delta: Point, mods: Mods) -> Vec<RawEvent> {
    vec![RawEvent::MouseMove { x: at.x, y: at.y, mods }, RawEvent::Wheel { x: at.x, y: at.y, dx: delta.x, dy: delta.y, mods }]
}

/// Whether `action` can be sent as native events at all (the rest are value changes done in the page).
pub fn is_native_action(a: Action) -> bool {
    a.is_native()
}

// ---------------------------------------------------------------------------------------- permissions

/// The permission names of the `permission` event.
pub const PERMISSIONS: &[&str] = &["camera", "microphone", "geolocation", "notifications", "clipboard-read", "midi", "screen"];

// ----------------------------------------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn parse(op: &str, args: Value) -> MiniResult<AutoOp> {
        AutoOp::parse(op, &args).expect("a known op")
    }

    #[test]
    fn only_a_person_picks_files_and_hold_prompt_parses() {
        use mini_contract::Actor;
        let pick = parse("answerFileChooser", json!({"id": "wv_1", "requestId": "p_1", "pick": true})).unwrap();
        let cancel = parse("answerFileChooser", json!({"id": "wv_1", "requestId": "p_1", "cancel": true})).unwrap();
        let agent = Actor::Agent { run_id: "r".into(), app_id: "dev.mini.agent".into() };
        let e = file_pick_gate(&agent, &pick).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert_eq!(e.detail.unwrap()["reason"], "agent");
        assert!(file_pick_gate(&Actor::External { agent_id: "x".into(), name: "X".into() }, &pick).is_err());
        assert!(file_pick_gate(&agent, &cancel).is_ok(), "an agent may decline");
        assert!(file_pick_gate(&Actor::User, &pick).is_ok());
        assert!(file_pick_gate(&Actor::App { app_id: "dev.mini.browser".into() }, &pick).is_ok());
        assert_eq!(parse("holdPrompt", json!({"id": "wv_1", "requestId": "p_1"})).unwrap(), AutoOp::Hold { id: "wv_1".into(), request_id: "p_1".into() });
        assert!(AutoOp::parse("holdPrompt", &json!({"id": "wv_1"})).unwrap().is_err());
        assert!(AUTO_OPS.contains(&"holdPrompt"));
    }

    #[test]
    fn watch_takes_a_capped_lease_and_zero_disarms() {
        assert_eq!(parse("origins", json!({"id": "wv_1"})).unwrap(), AutoOp::Origins { id: "wv_1".into() });
        assert_eq!(parse("stored", json!({"id": "wv_1"})).unwrap(), AutoOp::Stored { id: "wv_1".into() });
        assert_eq!(parse("docCache", json!({"id": "wv_1"})).unwrap(), AutoOp::DocCache { id: "wv_1".into() });
        assert!(AutoOp::parse("origins", &json!({})).unwrap().is_err());
        assert_eq!(parse("anchor", json!({"id": "wv_1", "arm": true})).unwrap(), AutoOp::Anchor { id: "wv_1".into(), args: json!({"arm": true}) });
        assert_eq!(code(parse("anchor", json!({"id": "wv_1"}))), "bad_args");
        assert!(AutoOp::parse("anchor", &json!({"arm": true})).unwrap().is_err());
        assert_eq!(parse("marks", json!({"id": "wv_1", "clear": true})).unwrap(), AutoOp::Marks { id: "wv_1".into(), args: json!({"clear": true}) });
        assert_eq!(code(parse("marks", json!({"id": "wv_1"}))), "bad_args");
        assert_eq!(parse("watch", json!({"id": "wv_1", "ms": 5000})).unwrap(), AutoOp::Watch { id: "wv_1".into(), ms: 5000 });
        assert_eq!(parse("watch", json!({"id": "wv_1", "ms": 0})).unwrap(), AutoOp::Watch { id: "wv_1".into(), ms: 0 });
        assert_eq!(parse("watch", json!({"id": "wv_1", "ms": 10_000_000})).unwrap(), AutoOp::Watch { id: "wv_1".into(), ms: 120_000 });
        for bad in [json!({"id": "wv_1"}), json!({"id": "wv_1", "ms": -1}), json!({"id": "wv_1", "ms": "5"}), json!({"ms": 5})] {
            assert!(AutoOp::parse("watch", &bad).unwrap().is_err(), "{bad}");
        }
        assert_eq!(parse("watch", json!({"id": "wv_1", "ms": 1})).unwrap().target_id(), Some("wv_1"));
        assert!(AUTO_OPS.contains(&"watch"));
        assert_eq!(hooks_dom_event(), format!("{}:dom", hooks_attach_event()));
        assert!(PAGE_HOOKS_JS.contains("ATTACH + ':dom'"), "the hooks listen for the same name");
    }

    #[test]
    fn inspect_modes_are_optional_and_validated() {
        for mode in ["open", "pick"] {
            assert_eq!(parse("inspect", json!({"id": "wv_1", "mode": mode})).unwrap(), AutoOp::Inspect { id: "wv_1".into(), developer_mode: false, mode: Some(mode.into()), point: None });
        }
        for mode in [json!("unknown"), json!(42), json!(true)] {
            assert!(parse("inspect", json!({"id": "wv_1", "mode": mode})).is_err());
        }
    }

    #[test]
    fn inspect_point_requires_both_finite_numeric_coordinates() {
        assert_eq!(parse("inspect", json!({"id":"w", "mode":"point", "x":12.5, "y":-2})).unwrap(),
            AutoOp::Inspect { id:"w".into(), developer_mode:false, mode:Some("point".into()), point:Some((12.5,-2.0)) });
        for bad in [Value::Null, json!("12"), json!(true), json!([]), json!({})] {
            for key in ["x", "y"] {
                let mut args=json!({"id":"w", "mode":"point", "x":1, "y":2});
                args[key]=bad.clone();
                assert_eq!(parse("inspect",args).unwrap_err().code, ErrorCode::InvalidInput);
            }
        }
        for args in [json!({"id":"w","mode":"point"}), json!({"id":"w","mode":"point","x":1}), json!({"id":"w","mode":"point","y":2})] {
            assert!(parse("inspect",args).is_err());
        }
    }

    #[test]
    fn inspect_needs_developer_mode_and_a_person() {
        use mini_contract::Actor;
        // without the host's flag the op parses as "off"
        assert_eq!(parse("inspect", json!({"id": "wv_1"})).unwrap(), AutoOp::Inspect { id: "wv_1".into(), developer_mode: false, mode: None, point: None });
        assert_eq!(parse("inspect", json!({"id": "wv_1", "developerMode": true})).unwrap(), AutoOp::Inspect { id: "wv_1".into(), developer_mode: true, mode: None, point: None });
        assert!(AutoOp::parse("inspect", &json!({"id": "wv_1", "developerMode": "yes"})).unwrap().is_err());
        let app = Actor::App { app_id: "dev.mini.browser".into() };
        let e = inspect_gate(&app, false).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert_eq!(e.detail.unwrap()["reason"], "developer_mode_off");
        assert!(inspect_gate(&app, true).is_ok());
        assert!(inspect_gate(&Actor::User, true).is_ok());
        for a in [Actor::Agent { run_id: "r".into(), app_id: "dev.mini.agent".into() }, Actor::External { agent_id: "x".into(), name: "X".into() }] {
            let e = inspect_gate(&a, true).unwrap_err();
            assert_eq!(e.detail.unwrap()["reason"], "agent", "agents never inspect, even with developer mode on");
        }
    }

    #[test]
    fn only_the_engines_own_inspector_address_is_shown() {
        let ok = "http://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/AB12CD34EF567890";
        assert_eq!(validate_inspector_url(ok).unwrap(), 43211);
        for bad in [
            "https://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/AB12",
            "http://localhost:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/AB12",
            "http://127.0.0.1:0/devtools/inspector.html?ws=127.0.0.1:0/devtools/page/AB12",
            // a socket on another port or another host, or the browser-wide endpoint, is not a page inspector
            "http://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43212/devtools/page/AB12",
            "http://127.0.0.1:43211/devtools/inspector.html?ws=evil.example:43211/devtools/page/AB12",
            "http://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/browser/AB12",
            "http://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/AB12&x=1",
            "http://127.0.0.1:43211/other.html?ws=127.0.0.1:43211/devtools/page/AB12",
            "http://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/",
            "http://127.0.0.1:43211@evil.example/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/AB12",
            "http://127.0.0.1:+80/devtools/inspector.html?ws=127.0.0.1:+80/devtools/page/AB12",
            "javascript:alert(1)",
        ] {
            assert!(validate_inspector_url(bad).is_err(), "{bad}");
        }
    }
    fn code(r: MiniResult<AutoOp>) -> String {
        err::contract_code(&r.unwrap_err())
    }

    #[test]
    fn every_listed_op_is_ours_and_unknown_ones_are_not() {
        for op in AUTO_OPS {
            assert!(AutoOp::parse(op, &json!({})).is_some(), "{op}");
        }
        assert!(AutoOp::parse("navigate", &json!({})).is_none());
        assert!(AutoOp::parse("capture", &json!({})).is_none());
    }

    #[test]
    fn snapshot_defaults_and_limits() {
        let a = match parse("snapshot", json!({"id": "wv_1"})).unwrap() {
            AutoOp::Snapshot(a) => a,
            o => panic!("{o:?}"),
        };
        assert_eq!(a, SnapshotArgs { id: "wv_1".into(), frame_id: None, max_nodes: 2000, include_hidden: false, bounds: false });
        assert_eq!(a.to_agent(), json!({"maxNodes": 2000, "includeHidden": false, "bounds": false}));
        let b = match parse("snapshot", json!({"id": "w", "maxNodes": 999999, "frameId": "f2", "includeHidden": true, "bounds": true})).unwrap() {
            AutoOp::Snapshot(a) => a,
            o => panic!("{o:?}"),
        };
        assert_eq!(b.max_nodes, 10_000, "above the maximum is clamped");
        assert_eq!(b.to_agent()["frameId"], "f2");
        assert_eq!(code(parse("snapshot", json!({"id": "w", "maxNodes": 0}))), "bad_args");
        assert_eq!(code(parse("snapshot", json!({"id": "w", "maxNodes": 1.5}))), "bad_args");
        assert_eq!(code(parse("snapshot", json!({"id": "w", "maxNodes": "5"}))), "bad_args");
        assert_eq!(code(parse("snapshot", json!({"id": "w", "includeHidden": "yes"}))), "bad_args");
        assert_eq!(code(parse("snapshot", json!({"id": "w", "frameId": ""}))), "bad_args");
        assert_eq!(code(parse("snapshot", json!({}))), "bad_args");
        assert_eq!(parse("snapshot", json!({"id": "wv_7"})).unwrap().target_id(), Some("wv_7"));
    }

    #[test]
    fn input_requires_what_each_action_needs() {
        let ok = |v: Value| parse("input", v).unwrap_or_else(|e| panic!("{e:?}"));
        let r = json!("k3f9a-7");
        // pointer actions need a ref or a point, exactly one
        for a in ["click", "dblclick", "rightclick", "hover"] {
            ok(json!({"id": "w", "action": a, "ref": r}));
            ok(json!({"id": "w", "action": a, "point": {"x": 10, "y": 20.5}}));
            assert_eq!(code(parse("input", json!({"id": "w", "action": a}))), "bad_args", "{a} without target");
            assert_eq!(code(parse("input", json!({"id": "w", "action": a, "ref": r, "point": {"x": 1, "y": 1}}))), "bad_args", "{a} with both");
        }
        // ref-only actions
        for a in ["focus", "check", "uncheck"] {
            ok(json!({"id": "w", "action": a, "ref": r}));
            assert_eq!(code(parse("input", json!({"id": "w", "action": a, "point": {"x": 1, "y": 1}}))), "bad_args", "{a} point");
        }
        // type: text required, target optional
        ok(json!({"id": "w", "action": "type", "text": "hello"}));
        ok(json!({"id": "w", "action": "type", "ref": r, "text": "", "clear": true}));
        assert_eq!(code(parse("input", json!({"id": "w", "action": "type", "ref": r}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "type", "text": 5}))), "bad_args");
        // fill: ref + text (may be empty)
        ok(json!({"id": "w", "action": "fill", "ref": r, "text": ""}));
        assert_eq!(code(parse("input", json!({"id": "w", "action": "fill", "ref": r}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "fill", "text": "x"}))), "bad_args");
        // press: valid chord
        ok(json!({"id": "w", "action": "press", "key": "Enter"}));
        ok(json!({"id": "w", "action": "press", "key": "Control+a", "ref": r}));
        assert_eq!(code(parse("input", json!({"id": "w", "action": "press"}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "press", "key": "Hyper+x"}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "press", "key": "Nonsense"}))), "bad_args");
        // select
        ok(json!({"id": "w", "action": "select", "ref": r, "values": ["a", "b"]}));
        assert_eq!(code(parse("input", json!({"id": "w", "action": "select", "ref": r, "values": []}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "select", "ref": r, "values": [1]}))), "bad_args");
        // scroll / drag
        ok(json!({"id": "w", "action": "scroll", "delta": {"x": 0, "y": 300}}));
        ok(json!({"id": "w", "action": "scroll", "ref": r, "delta": {"x": 0, "y": -100}}));
        assert_eq!(code(parse("input", json!({"id": "w", "action": "scroll"}))), "bad_args");
        ok(json!({"id": "w", "action": "drag", "ref": r, "to": {"point": {"x": 5, "y": 6}}}));
        assert_eq!(code(parse("input", json!({"id": "w", "action": "drag", "ref": r}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "drag", "ref": r, "to": {}}))), "bad_args");
        // unknown action, junk arguments
        assert_eq!(code(parse("input", json!({"id": "w", "action": "teleport"}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w"}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "click", "point": {"x": "1", "y": 1}}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "click", "point": {"x": 1e300, "y": 1}}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "click", "ref": ""}))), "bad_args");
        assert_eq!(code(parse("input", json!({"id": "w", "action": "click", "ref": r, "modifiers": ["Hyper"]}))), "bad_args");
    }

    #[test]
    fn input_script_args_round_trip() {
        let a = match parse("input", json!({"id": "w", "action": "drag", "ref": "a-1", "to": {"ref": "a-2"}, "modifiers": ["Shift", "Shift", "Alt"], "clear": true})).unwrap() {
            AutoOp::Input(a) => a,
            o => panic!("{o:?}"),
        };
        assert_eq!(a.modifiers, vec![Modifier::Shift, Modifier::Alt], "duplicates are dropped");
        assert_eq!(a.to_script_args(), json!({"ref": "a-1", "to": {"ref": "a-2"}, "modifiers": ["Shift", "Alt"], "clear": true}));
    }

    #[test]
    fn console_and_network_arguments() {
        let c = match parse("console", json!({"id": "w"})).unwrap() {
            AutoOp::Console(c) => c,
            o => panic!("{o:?}"),
        };
        assert_eq!((c.since, c.limit, c.levels.len()), (None, 100, 0));
        let c = match parse("console", json!({"id": "w", "since": 7, "levels": ["error", "warning"], "limit": 5000})).unwrap() {
            AutoOp::Console(c) => c,
            o => panic!("{o:?}"),
        };
        assert_eq!((c.since, c.limit, c.levels.clone()), (Some(7), 500, vec!["error".to_string(), "warning".to_string()]));
        assert_eq!(code(parse("console", json!({"id": "w", "levels": ["fatal"]}))), "bad_args");
        assert_eq!(code(parse("console", json!({"id": "w", "since": -1}))), "bad_args");
        assert_eq!(code(parse("console", json!({"id": "w", "limit": 0}))), "bad_args");
        let n = match parse("network", json!({"id": "w", "since": 0, "limit": 3, "levels": ["bogus"]})).unwrap() {
            AutoOp::Network(n) => n,
            o => panic!("{o:?}"),
        };
        assert_eq!((n.since, n.limit, n.levels.len()), (Some(0), 3, 0), "network has no levels");
    }

    #[test]
    fn capture_areas_formats_and_quality() {
        #[cfg(target_os = "macos")]
        assert_eq!(parse_capture(&json!({"thumbnail": true})).unwrap().0, CaptureArea::Thumbnail);
        assert_eq!(parse_capture(&json!({"thumbnail": false})).unwrap().0, CaptureArea::Viewport);
        assert_eq!(parse_capture(&json!({"thumbnail": true, "area": "fullPage"})).unwrap().0, CaptureArea::FullPage);
        assert_eq!(parse_capture(&json!({"id": "w"})).unwrap(), (CaptureArea::Viewport, ImageFormat::Png, 80));
        assert_eq!(parse_capture(&json!({"area": "fullPage", "format": "jpeg", "quality": 55.4})).unwrap(), (CaptureArea::FullPage, ImageFormat::Jpeg, 55));
        assert_eq!(parse_capture(&json!({"area": {"x": 1, "y": 2, "w": 30, "h": 40}})).unwrap().0, CaptureArea::Rect(Bounds { x: 1.0, y: 2.0, w: 30.0, h: 40.0 }));
        assert_eq!(parse_capture(&json!({"area": {"ref": "a-9"}})).unwrap().0, CaptureArea::Ref("a-9".into()));
        assert_eq!(parse_capture(&json!({"quality": 500})).unwrap().2, 100);
        assert_eq!(parse_capture(&json!({"quality": 0})).unwrap().2, 1);
        for bad_args in [json!({"area": "page"}), json!({"area": {"x": 1, "y": 2, "w": 0, "h": 5}}), json!({"area": {"x": 1}}), json!({"area": 5}), json!({"format": "gif"}), json!({"quality": "high"})] {
            assert_eq!(err::contract_code(&parse_capture(&bad_args).unwrap_err()), "bad_args", "{bad_args}");
        }
        let r = capture_result("image/png", "AAAA".into(), 800, 600, 2.0);
        assert_eq!(r, json!({"mime": "image/png", "data": "AAAA", "png": "AAAA", "width": 800, "height": 600, "scale": 2.0}));
        assert!(capture_result("image/jpeg", "BB".into(), 1, 1, 1.0).get("png").is_none());
    }

    #[test]
    fn answers_are_validated_and_secrets_stay_hidden() {
        let a = match parse("answerDialog", json!({"id": "w", "requestId": "rq_1", "accept": true, "text": "yes"})).unwrap() {
            AutoOp::Answer(a) => a,
            o => panic!("{o:?}"),
        };
        assert_eq!(a.answer, AnswerArgs::Dialog { accept: true, text: Some("yes".into()) });
        assert_eq!(a.answer.kind(), PromptKind::Dialog);
        assert_eq!(code(parse("answerDialog", json!({"id": "w", "requestId": "rq_1"}))), "bad_args");
        assert_eq!(code(parse("answerDialog", json!({"id": "w", "accept": true}))), "bad_args");
        let p = match parse("answerPermission", json!({"id": "w", "requestId": "r", "allow": false, "remember": true})).unwrap() {
            AutoOp::Answer(a) => a,
            o => panic!("{o:?}"),
        };
        assert_eq!(p.answer, AnswerArgs::Permission { allow: false, remember: true });
        assert_eq!(code(parse("answerPermission", json!({"id": "w", "requestId": "r"}))), "bad_args");
        // auth: credentials or cancel, and the password never prints
        let au = parse("answerAuth", json!({"id": "w", "requestId": "r", "username": "ada", "password": "hunter2"})).unwrap();
        let shown = format!("{au:?}");
        assert!(!shown.contains("hunter2"), "{shown}");
        assert!(matches!(&au, AutoOp::Answer(Answer { answer: AnswerArgs::Auth { creds: Some((u, _)) }, .. }) if u == "ada"));
        assert!(matches!(parse("answerAuth", json!({"id": "w", "requestId": "r", "cancel": true})).unwrap(), AutoOp::Answer(Answer { answer: AnswerArgs::Auth { creds: None }, .. })));
        assert!(matches!(parse("answerAuth", json!({"id": "w", "requestId": "r", "cancel": true, "username": "x"})).unwrap(), AutoOp::Answer(Answer { answer: AnswerArgs::Auth { creds: None }, .. })));
        assert_eq!(code(parse("answerAuth", json!({"id": "w", "requestId": "r"}))), "bad_args");
        assert_eq!(code(parse("answerAuth", json!({"id": "w", "requestId": "r", "username": "ada"}))), "bad_args");
        assert_eq!(code(parse("answerAuth", json!({"id": "w", "requestId": "r", "username": "", "password": "x"}))), "bad_args");
        // file chooser: exactly one of pick / cancel
        assert!(matches!(parse("answerFileChooser", json!({"id": "w", "requestId": "r", "pick": true})).unwrap(), AutoOp::Answer(Answer { answer: AnswerArgs::FileChooser { pick: true }, .. })));
        assert!(matches!(parse("answerFileChooser", json!({"id": "w", "requestId": "r", "cancel": true})).unwrap(), AutoOp::Answer(Answer { answer: AnswerArgs::FileChooser { pick: false }, .. })));
        assert_eq!(code(parse("answerFileChooser", json!({"id": "w", "requestId": "r"}))), "bad_args");
        assert_eq!(code(parse("answerFileChooser", json!({"id": "w", "requestId": "r", "pick": true, "cancel": true}))), "bad_args");
    }

    #[test]
    fn unanswered_prompts_take_the_safe_answer() {
        assert_eq!(PromptKind::Dialog.default_answer(), AnswerArgs::Dialog { accept: false, text: None });
        assert_eq!(PromptKind::Permission.default_answer(), AnswerArgs::Permission { allow: false, remember: false });
        assert_eq!(PromptKind::Auth.default_answer(), AnswerArgs::Auth { creds: None });
        assert_eq!(PromptKind::FileChooser.default_answer(), AnswerArgs::FileChooser { pick: false });
        assert_eq!(PromptKind::Dialog.timeout().as_secs(), 60);
        assert_eq!(PromptKind::Permission.timeout().as_secs(), 60);
        assert_eq!(PromptKind::Auth.timeout().as_secs(), 120);
        assert_eq!(PromptKind::FileChooser.timeout().as_secs(), 120);
    }

    #[test]
    fn overlay_store_policy_and_create_policy() {
        let o = parse("overlay", json!({"id": "w", "cursor": {"x": 1, "y": 2}, "highlight": "a-1", "label": "Click", "frame": "agent"})).unwrap();
        assert_eq!(o, AutoOp::Overlay { id: "w".into(), args: json!({"cursor": {"x": 1.0, "y": 2.0}, "highlight": "a-1", "label": "Click", "frame": "agent"}) });
        assert_eq!(parse("overlay", json!({"id": "w", "clear": true})).unwrap(), AutoOp::Overlay { id: "w".into(), args: json!({"clear": true}) });
        assert_eq!(parse("overlay", json!({"id": "w", "frame": null})).unwrap(), AutoOp::Overlay { id: "w".into(), args: json!({"frame": null}) });
        assert_eq!(code(parse("overlay", json!({"id": "w"}))), "bad_args");
        assert_eq!(code(parse("overlay", json!({"id": "w", "clear": false}))), "bad_args");
        assert_eq!(code(parse("overlay", json!({"id": "w", "frame": "robot"}))), "bad_args");
        assert_eq!(code(parse("overlay", json!({"id": "w", "cursor": {"x": 1}}))), "bad_args");
        assert_eq!(code(parse("overlay", json!({"id": "w", "highlight": 5}))), "bad_args");
        assert_eq!(parse("overlay", json!({"id": "w", "xray": true})).unwrap(), AutoOp::Overlay { id: "w".into(), args: json!({"xray": true}) });
        assert_eq!(code(parse("overlay", json!({"id": "w", "xray": 1}))), "bad_args");
        assert_eq!(parse("overlay", json!({"id": "w", "xrayHold": false})).unwrap(), AutoOp::Overlay { id: "w".into(), args: json!({"xrayHold": false}) });
        // Visible hands: trail (three marks at most), grab and hint; the press event is the host's, never the caller's.
        let h = parse("overlay", json!({"id": "w", "trail": [{"x": 1, "y": 2, "box": {"x": 0, "y": 0, "w": 9, "h": 4}}, {"x": 3, "y": 4}, {"x": 5, "y": 6}, {"x": 7, "y": 8}], "grab": true, "hint": "Paused", "grabEvent": "x"})).unwrap();
        let AutoOp::Overlay { args, .. } = h else { panic!("an overlay") };
        assert_eq!(args["trail"].as_array().unwrap().len(), OVERLAY_TRAIL_MAX);
        assert_eq!(args["trail"][0]["box"], json!({"x": 0.0, "y": 0.0, "w": 9.0, "h": 4.0}));
        assert_eq!((args["grab"].clone(), args["hint"].clone()), (json!(true), json!("Paused")));
        assert!(args.get("grabEvent").is_none());
        assert_eq!(parse("overlay", json!({"id": "w", "trail": null, "hint": null})).unwrap(), AutoOp::Overlay { id: "w".into(), args: json!({"trail": [], "hint": null}) });
        assert_eq!(code(parse("overlay", json!({"id": "w", "trail": [{"y": 1}]}))), "bad_args");
        assert_eq!(code(parse("overlay", json!({"id": "w", "grab": 1}))), "bad_args");
        assert_eq!(code(parse("overlay", json!({"id": "w", "hint": []}))), "bad_args");
        assert_eq!(hooks_grab_event(), format!("{}:grab", hooks_attach_event()));
        assert_eq!(hooks_mark_event(), format!("{}:mark", hooks_attach_event()));
        assert!(PAGE_HOOKS_JS.contains("ATTACH + ':grab'"), "the hooks listen for the same name");
        assert_eq!(parse("setStorePolicy", json!({"store": "agent", "thirdPartyCookies": "allow"})).unwrap(), AutoOp::SetStorePolicy { store: Store::Agent, policy: CookiePolicy::Allow });
        assert_eq!(code(parse("setStorePolicy", json!({"store": "private", "thirdPartyCookies": "allow"}))), "bad_args");
        assert_eq!(code(parse("setStorePolicy", json!({"store": "personal", "thirdPartyCookies": "maybe"}))), "bad_args");
        assert_eq!(code(parse("setStorePolicy", json!({"store": "personal"}))), "bad_args");
        assert_eq!(parse_create_policy(&json!({})).unwrap(), None);
        assert_eq!(parse_create_policy(&json!({"thirdPartyCookies": "block"})).unwrap(), Some(CookiePolicy::Block));
        assert_eq!(err::contract_code(&parse_create_policy(&json!({"thirdPartyCookies": 1})).unwrap_err()), "bad_args");
        assert_eq!(parse("setStorePolicy", json!({"store": "agent", "thirdPartyCookies": "block"})).unwrap().target_id(), None);
    }

    #[test]
    fn agent_results_become_contract_errors() {
        let ok = unwrap_agent(r#"{"ok":true,"url":"https://x.test/","nodes":[]}"#).unwrap();
        assert_eq!(ok, json!({"url": "https://x.test/", "nodes": []}));
        // engines may hand the string back JSON-encoded a second time
        let twice = serde_json::to_string(r#"{"ok":true,"focused":true}"#).unwrap();
        assert_eq!(unwrap_agent(&twice).unwrap(), json!({"focused": true}));
        for (code_in, want, wire) in [
            ("stale_ref", "stale_ref", ErrorCode::Conflict),
            ("not_found", "not_found", ErrorCode::NotFound),
            ("bad_args", "bad_args", ErrorCode::InvalidInput),
            ("unsupported", "unsupported", ErrorCode::UnsupportedRole),
            ("internal", "internal", ErrorCode::Internal),
        ] {
            let e = unwrap_agent(&format!(r#"{{"ok":false,"code":"{code_in}","message":"m"}}"#)).unwrap_err();
            assert_eq!(e.code, wire, "{code_in}");
            assert_eq!(err::contract_code(&e), want);
            assert_eq!(e.message, "m");
        }
        assert_eq!(unwrap_agent("").unwrap_err().code, ErrorCode::Conflict, "a page that could not run scripts");
        assert_eq!(unwrap_agent("null").unwrap_err().code, ErrorCode::Conflict);
        assert_eq!(unwrap_agent("not json").unwrap_err().code, ErrorCode::Internal);
        assert_eq!(unwrap_agent("[1]").unwrap_err().code, ErrorCode::Internal);
    }

    #[test]
    fn agent_calls_send_the_bundle_only_as_the_fallback() {
        let s = agent_call("rect", &[json!("k-1")]);
        assert!(!s.contains(PAGE_AGENT_JS) && s.len() < 1024, "the 65 KB agent is installed at document start, not sent per call");
        assert!(s.contains("var A=globalThis.__miniAutomation;") && s.contains("A.rect(\"k-1\")"));
        assert!(s.contains(&format!("return '{AGENT_MISSING}'")), "a document without the agent says so");
        assert!(s.starts_with("(function(){") && s.ends_with("})()"));
        // the fallback carries the bundle and runs the same call
        let f = agent_script("rect", &[json!("k-1")]);
        assert!(f.contains(PAGE_AGENT_JS) && f.contains("A.rect(\"k-1\")") && !f.contains(AGENT_MISSING));
        assert!(f.starts_with("(function(){") && f.ends_with("})()"));
        // arguments are JSON, so quotes and line separators in text cannot break out
        for s in [agent_call("fill", &[json!("r"), json!("a\"b\u{2028}c\n"), json!(true)]), agent_script("fill", &[json!("r"), json!("a\"b\u{2028}c\n"), json!(true)])] {
            assert!(s.contains(r#"A.fill("r","a\"b\u2028c\n",true)"#), "{}", &s[s.len().saturating_sub(200)..]);
            assert!(!s.contains('\u{2028}'));
        }
        // the embedded file is the real one
        assert!(PAGE_AGENT_JS.contains("globalThis.__miniAutomation") && PAGE_AGENT_JS.contains("version: 1"));
    }

    #[test]
    fn a_missing_agent_is_recognised_however_the_engine_hands_it_back() {
        assert!(agent_missing(AGENT_MISSING) && agent_missing(&format!("\"{AGENT_MISSING}\"")) && agent_missing(&format!(" {AGENT_MISSING}\n")));
        assert!(!agent_missing("{\"ok\":true}") && !agent_missing("") && !agent_missing("null"));
    }

    #[test]
    fn agent_calls_attach_the_page_hooks_with_the_launch_secret() {
        let name = hooks_attach_event();
        assert!(name.starts_with("mini-hooks-") && name.len() == "mini-hooks-".len() + 64);
        assert_eq!(name, hooks_attach_event(), "one name per launch");
        let dispatch = format!("window.dispatchEvent(new Event('{name}'))");
        assert!(agent_call("frames", &[]).contains(&dispatch) && agent_script("frames", &[]).contains(&dispatch));
        assert!(hooks_script("n", true, true).contains(&format!("var ATTACH = '{name}';")));
    }

    #[test]
    fn hooks_script_gets_its_nonce_and_switches() {
        let h = hooks_script("abc123", true, false);
        assert!(h.contains("var NONCE = 'abc123';"));
        assert!(h.contains("var WANT_CONSOLE = true;") && h.contains("var WANT_NETWORK = false;"));
        assert!(!h.contains("__MINI_"), "every placeholder is replaced");
    }

    #[test]
    fn chords_parse_with_aliases() {
        let (m, k) = parse_chord("Enter").unwrap();
        assert!(m.is_empty());
        assert_eq!((k.key.as_str(), k.code.as_str(), k.vk, k.text.as_deref()), ("Enter", "Enter", 13, Some("\r")));
        let (m, k) = parse_chord("ctrl+a").unwrap();
        assert_eq!(m, vec![Modifier::Control]);
        assert_eq!((k.key.as_str(), k.code.as_str(), k.text), ("a", "KeyA", None), "Ctrl+A types nothing");
        let (m, k) = parse_chord("Shift+Tab").unwrap();
        assert_eq!((m, k.key.as_str()), (vec![Modifier::Shift], "Tab"));
        let (m, k) = parse_chord("Cmd+Option+Esc").unwrap();
        assert_eq!((m, k.key.as_str()), (vec![Modifier::Meta, Modifier::Alt], "Escape"));
        let (m, k) = parse_chord("A").unwrap();
        assert_eq!((m, k.key.as_str(), k.text.as_deref()), (vec![Modifier::Shift], "A", Some("A")), "a capital implies Shift");
        let (_, k) = parse_chord("space").unwrap();
        assert_eq!((k.key.as_str(), k.text.as_deref()), (" ", Some(" ")));
        let (_, k) = parse_chord("F5").unwrap();
        assert_eq!((k.key.as_str(), k.vk), ("F5", 116));
        let (m, k) = parse_chord("Control++").unwrap();
        assert_eq!((m, k.key.as_str()), (vec![Modifier::Control], "+"));
        let (m, k) = parse_chord("Shift").unwrap();
        assert!(m.is_empty() && k.is_modifier());
        for bad_chord in ["", "Hyper+a", "Control+Nope", "Control+ab", "++"] {
            assert!(parse_chord(bad_chord).is_err(), "{bad_chord:?}");
        }
    }

    #[test]
    fn a_chord_presses_modifiers_around_the_key() {
        let (m, k) = parse_chord("Control+Shift+a").unwrap();
        let ev = chord_events(&m, k);
        let names: Vec<String> = ev
            .iter()
            .map(|e| match e {
                RawEvent::KeyDown { key, .. } => format!("down:{}", key.key),
                RawEvent::KeyUp { key, .. } => format!("up:{}", key.key),
                other => panic!("{other:?}"),
            })
            .collect();
        assert_eq!(names, ["down:Control", "down:Shift", "down:a", "up:a", "up:Shift", "up:Control"]);
        // the key itself carries both modifiers; the modifiers' own events carry what is held at that moment
        match &ev[2] {
            RawEvent::KeyDown { mods, .. } => assert!(mods.ctrl && mods.shift && !mods.alt),
            o => panic!("{o:?}"),
        }
        match &ev[0] {
            RawEvent::KeyDown { mods, .. } => assert!(mods.ctrl && !mods.shift),
            o => panic!("{o:?}"),
        }
        match &ev[5] {
            RawEvent::KeyUp { mods, .. } => assert!(!mods.any()),
            o => panic!("{o:?}"),
        }
    }

    #[test]
    fn typed_text_is_a_key_per_character() {
        let ev = type_events("Hi 5!\n", Mods::default());
        assert_eq!(ev.len(), 12);
        let downs: Vec<(&str, Option<&str>, bool)> = ev
            .iter()
            .filter_map(|e| match e {
                RawEvent::KeyDown { key, mods } => Some((key.key.as_str(), key.text.as_deref(), mods.shift)),
                _ => None,
            })
            .collect();
        assert_eq!(downs, [("H", Some("H"), true), ("i", Some("i"), false), (" ", Some(" "), false), ("5", Some("5"), false), ("!", Some("!"), true), ("Enter", Some("\r"), false)]);
        // non-ASCII still types
        match &type_events("é", Mods::default())[0] {
            RawEvent::KeyDown { key, .. } => assert_eq!(key.text.as_deref(), Some("é")),
            o => panic!("{o:?}"),
        }
        assert!(type_events("", Mods::default()).is_empty());
    }

    #[test]
    fn pointer_plans() {
        let p = Point { x: 10.0, y: 20.0 };
        let m = Mods::default();
        let c = click_events(p, Button::Left, false, m);
        assert_eq!(c.len(), 3);
        assert!(matches!(c[0], RawEvent::MouseMove { .. }) && matches!(c[1], RawEvent::MouseDown { count: 1, .. }) && matches!(c[2], RawEvent::MouseUp { count: 1, .. }));
        let d = click_events(p, Button::Left, true, m);
        assert_eq!(d.len(), 5);
        assert!(matches!(d[3], RawEvent::MouseDown { count: 2, .. }));
        let r = click_events(p, Button::Right, false, m);
        assert!(matches!(r[1], RawEvent::MouseDown { button: Button::Right, .. }));
        let drag = drag_events(Point { x: 0.0, y: 0.0 }, Point { x: 80.0, y: 40.0 }, m);
        assert!(matches!(drag[1], RawEvent::MouseDown { .. }) && matches!(drag.last(), Some(RawEvent::MouseUp { x, y, .. }) if *x == 80.0 && *y == 40.0));
        assert!(drag.len() >= 10);
        let s = scroll_events(p, Point { x: 0.0, y: 300.0 }, m);
        assert!(matches!(s[1], RawEvent::Wheel { dy, .. } if dy == 300.0));
        assert_eq!(hover_events(p, m).len(), 2);
        assert!(!is_native_action(Action::Fill) && !is_native_action(Action::Select) && is_native_action(Action::Click) && is_native_action(Action::Type));
    }

    #[test]
    fn origins_and_auth_schemes_normalise() {
        assert_eq!(normalize_origin("https://Example.com:443/x?y"), Some("https://example.com".into()));
        assert_eq!(normalize_origin("http://127.0.0.1:8080"), Some("http://127.0.0.1:8080".into()));
        assert_eq!(normalize_origin("http://a.test:80"), Some("http://a.test".into()));
        assert_eq!(normalize_origin("https://u:p@a.test/"), Some("https://a.test".into()));
        assert_eq!(normalize_origin("file:///etc"), None);
        assert_eq!(normalize_origin("nonsense"), None);
        assert_eq!(auth_scheme("Basic"), "basic");
        assert_eq!(auth_scheme("DIGEST"), "digest");
        assert_eq!(auth_scheme("NTLM"), "ntlm");
        assert_eq!(auth_scheme("Negotiate"), "negotiate");
        assert_eq!(auth_scheme("Bearer"), "other");
    }

    #[test]
    fn image_sizes_are_read_from_headers() {
        use base64::Engine as _;
        let enc = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, b'I', b'H', b'D', b'R'];
        png.extend_from_slice(&640u32.to_be_bytes());
        png.extend_from_slice(&480u32.to_be_bytes());
        png.extend_from_slice(&[8, 6, 0, 0, 0]);
        assert_eq!(png_dimensions_b64(&enc(&png)), Some((640, 480)));
        assert_eq!(image_dimensions_b64("image/png", &enc(&png)), Some((640, 480)));
        // a JPEG with an APP0 segment, then the frame header: 8 bits, height 10, width 20
        let jpg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x4A, 0x46, 0xFF, 0xC0, 0x00, 0x11, 0x08, 0x00, 0x0A, 0x00, 0x14, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        assert_eq!(image_dimensions_b64("image/jpeg", &enc(&jpg)), Some((20, 10)));
        assert_eq!(image_dimensions_b64("image/jpeg", &enc(b"not a jpeg")), None);
        assert_eq!(png_dimensions_b64("AAAA"), None);
    }
}
