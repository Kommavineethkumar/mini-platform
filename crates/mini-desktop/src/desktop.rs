//! `host.desktop`: an app the person allowed reads one window of another program as text, presses a control in it
//! and sets the value of a text field, through the operating system's accessibility interface.
//!
//! This file is the whole capability except the operating system calls: who may call, which programs a grant
//! reaches, the text a window is turned into, and the short life of a snapshot. It has no FFI and builds on every
//! platform; [`DesktopBackend`] is the part that talks to the system (`desktop_mac.rs` on macOS, a recording
//! double in the tests below).
//!
//! The host decides the rest before a call arrives here (`crates/mini-host/src/desktop_gate.rs`): the Labs switch,
//! the organization's policy, and the person's approval of each use.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use mini_contract::desktop::{granted_apps, is_blocked, same_bundle};
use mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, Context, ErrorCode, MiniError, MiniResult, SideEffect};
use serde_json::{json, Value};

pub const CAPABILITY: &str = mini_contract::desktop::CAPABILITY;
pub const OPS: &[&str] = &["status", "requestAccess", "windows", "snapshot", "describe", "press", "setValue"];

/// The most elements one snapshot numbers.
pub const MAX_ELEMENTS: usize = 500;
/// Elements nested deeper than this are left out.
pub const MAX_DEPTH: u16 = 40;
/// The longest label, in characters.
pub const LABEL_MAX: usize = 200;
/// The longest value shown in the tree, in characters.
pub const VALUE_MAX: usize = 500;
/// The largest tree text, in bytes.
pub const TREE_MAX: usize = 64 * 1024;
/// The longest text `setValue` types, in characters: short enough that the approval card shows all of it.
pub const SET_VALUE_MAX: usize = mini_contract::desktop::SET_VALUE_MAX;
/// How many snapshots are kept, across every caller.
pub const SNAPSHOTS_MAX: usize = 16;
/// How long a snapshot can be acted on.
pub const SNAPSHOT_TTL: Duration = Duration::from_secs(120);
/// Calls one app may make in [`RATE_WINDOW`].
pub const RATE_CALLS: usize = 60;
pub const RATE_WINDOW: Duration = Duration::from_secs(10);
/// How many elements a backend may walk for one snapshot. More than [`MAX_ELEMENTS`], because elements that say
/// nothing are walked but not numbered.
const RAW_NODES_MAX: usize = MAX_ELEMENTS * 4;

/// The last line of a tree that was cut.
pub const MORE: &str = "… more elements not shown";
/// What stands in for the text of a password field.
const HIDDEN: &str = "•••";
pub(crate) const SECURE_SUBROLE: &str = "AXSecureTextField";
/// Roles whose value is text a person reads or types. Other values (a slider's number, a checkbox's state) are left out.
pub(crate) const TEXT_ROLES: &[&str] = &["AXTextField", "AXTextArea", "AXStaticText", "AXComboBox", "AXSearchField"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppInfo {
    pub name: String,
    pub bundle_id: String,
    pub pid: i32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowInfo {
    pub app: AppInfo,
    pub index: u32,
    pub title: String,
    pub minimized: bool,
}

/// One element as a backend read it. A window is a list of these, depth first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawNode {
    /// The backend's own name for the element, good until it is released.
    pub handle: u64,
    pub depth: u16,
    pub role: String,
    pub subrole: Option<String>,
    pub label: String,
    pub value: Option<String>,
    pub enabled: bool,
    pub focused: bool,
    pub can_press: bool,
    pub can_set_value: bool,
}

impl RawNode {
    fn secure(&self) -> bool {
        self.subrole.as_deref() == Some(SECURE_SUBROLE)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct RawWindow {
    pub info: WindowInfo,
    pub width: f64,
    pub height: f64,
    pub nodes: Vec<RawNode>,
    /// The backend stopped at a limit before it had walked the whole window.
    pub cut: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    pub max_nodes: usize,
    pub max_depth: u16,
}

/// What an element says about itself right now. Compared with what its snapshot recorded before anything is pressed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Seen {
    pub role: String,
    pub label: String,
    pub enabled: bool,
}

/// The operating system side. Every method may block; [`DesktopCap`] calls them off the async runtime.
pub trait DesktopBackend: Send + Sync + 'static {
    /// Has the person let Mini use accessibility? `prompt` shows the system's own request first.
    fn trusted(&self, prompt: bool) -> bool;
    fn locked(&self) -> bool;
    fn own_bundle_id(&self) -> Option<String>;
    /// The open windows of the named programs. No other program is asked anything.
    fn windows(&self, bundle_ids: &[String]) -> MiniResult<Vec<WindowInfo>>;
    fn capture(&self, bundle_id: &str, window: u32, limits: Limits) -> MiniResult<RawWindow>;
    /// Reads the element again. An element that is gone is an error.
    fn current(&self, handle: u64) -> MiniResult<Seen>;
    fn press(&self, handle: u64) -> MiniResult<()>;
    /// Sets the value and returns what the element reports afterwards.
    fn set_value(&self, handle: u64, value: &str) -> MiniResult<Option<String>>;
    fn release(&self, handles: &[u64]);
}

/// A window as text, and which node each numbered line stands for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rendered {
    pub tree: String,
    /// Element number to position in the node list.
    pub positions: Vec<usize>,
    pub focused: Option<u32>,
    pub truncated: bool,
}

/// Text from another program, made safe for one line: control characters become spaces and it is cut to `max` characters.
fn clean(text: &str, max: usize) -> String {
    let flat: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    flat.trim().chars().take(max).collect()
}

fn quoted(text: &str) -> String {
    text.replace('\\', "\\\\").replace('"', "\\\"")
}

fn role_name(role: &str) -> &str {
    role.strip_prefix("AX").unwrap_or(role)
}

/// The value a line shows: dots for a password field, the text of a text element, nothing for anything else.
fn shown_value(n: &RawNode) -> Option<String> {
    if n.secure() {
        return Some(HIDDEN.into());
    }
    if !TEXT_ROLES.contains(&n.role.as_str()) {
        return None;
    }
    n.value.as_deref().map(|v| clean(v, VALUE_MAX))
}

/// One element per line: tabs for depth, its number, role and label, then what it holds and what can be done with it.
/// Elements that say nothing and hold nothing take no number. `cut` is the backend saying it stopped early.
pub fn render_tree(nodes: &[RawNode], cut: bool) -> Rendered {
    let mut out = Rendered { tree: String::new(), positions: Vec::new(), focused: None, truncated: cut };
    for (at, n) in nodes.iter().enumerate() {
        if n.depth > MAX_DEPTH {
            out.truncated = true;
            continue;
        }
        let label = clean(&n.label, LABEL_MAX);
        let value = shown_value(n);
        let parent = nodes.get(at + 1).is_some_and(|next| next.depth > n.depth);
        if label.is_empty() && value.is_none() && !n.can_press && !n.can_set_value && !parent {
            continue;
        }
        if out.positions.len() >= MAX_ELEMENTS {
            out.truncated = true;
            break;
        }
        let index = out.positions.len();
        let mut line = format!("{}{index} {} \"{}\"", "\t".repeat(n.depth as usize), role_name(&n.role), quoted(&label));
        if let Some(v) = &value {
            line.push_str(&format!(" value=\"{}\"", quoted(v)));
        }
        if !n.enabled {
            line.push_str(" disabled");
        }
        if n.focused {
            line.push_str(" focused");
        }
        if n.can_press {
            line.push_str(" [press]");
        }
        if n.can_set_value && !n.secure() {
            line.push_str(" [setValue]");
        }
        // Room is kept for the closing line, so a cut tree still fits.
        if out.tree.len() + line.len() + MORE.len() + 2 > TREE_MAX {
            out.truncated = true;
            break;
        }
        if !out.tree.is_empty() {
            out.tree.push('\n');
        }
        out.tree.push_str(&line);
        if n.focused && out.focused.is_none() {
            out.focused = Some(index as u32);
        }
        out.positions.push(at);
    }
    if out.truncated {
        if !out.tree.is_empty() {
            out.tree.push('\n');
        }
        out.tree.push_str(MORE);
    }
    out
}

fn refused(code: ErrorCode, message: &str, reason: &str) -> MiniError {
    MiniError::new(code, message).with_detail(json!({ "reason": reason }))
}

fn stale() -> MiniError {
    refused(ErrorCode::Conflict, "That snapshot can no longer be used. Take a new one.", "snapshot_stale")
}

/// Who took a snapshot. Only the same app, in the same run and place, may act on it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Owner {
    app_id: String,
    run: Option<String>,
    workspace: String,
    project: Option<String>,
}

fn owner(actor: &Actor, ctx: &Context) -> MiniResult<Owner> {
    let (app_id, run) = match actor {
        Actor::App { app_id } => (app_id.clone(), None),
        Actor::Agent { run_id, app_id } => (app_id.clone(), Some(run_id.clone())),
        Actor::User | Actor::System | Actor::External { .. } => {
            return Err(MiniError::forbidden("Only an app you allowed can read and press in other programs."));
        }
    };
    Ok(Owner { app_id, run, workspace: ctx.workspace.clone(), project: ctx.project.clone() })
}

struct Element {
    handle: u64,
    seen: Seen,
    secure: bool,
    can_press: bool,
    can_set_value: bool,
}

impl Element {
    fn actions(&self) -> Vec<&'static str> {
        let mut out = Vec::new();
        if self.can_press {
            out.push("press");
        }
        if self.can_set_value && !self.secure {
            out.push("setValue");
        }
        out
    }
}

struct Snapshot {
    id: String,
    owner: Owner,
    app: AppInfo,
    window: String,
    elements: Vec<Element>,
    taken: Instant,
}

impl Snapshot {
    fn handles(&self) -> Vec<u64> {
        self.elements.iter().map(|e| e.handle).collect()
    }

    fn element(&self, args: &Value) -> MiniResult<&Element> {
        let index = args.get("element").and_then(Value::as_u64).ok_or_else(|| MiniError::invalid("element must be the number of a line in the snapshot."))?;
        self.elements
            .get(index as usize)
            .ok_or_else(|| refused(ErrorCode::NotFound, "The snapshot has no element with that number.", "element_not_found"))
    }
}

/// The snapshots that can still be acted on, oldest first. Whatever leaves it hands back the handles to release.
#[derive(Default)]
struct SnapshotCache {
    items: VecDeque<Snapshot>,
}

impl SnapshotCache {
    fn expire(&mut self, now: Instant) -> Vec<u64> {
        let mut gone = Vec::new();
        while self.items.front().is_some_and(|s| now.duration_since(s.taken) >= SNAPSHOT_TTL) {
            gone.extend(self.items.pop_front().map(|s| s.handles()).unwrap_or_default());
        }
        gone
    }

    fn insert(&mut self, snapshot: Snapshot) -> Vec<u64> {
        let mut gone = Vec::new();
        while self.items.len() >= SNAPSHOTS_MAX {
            gone.extend(self.items.pop_front().map(|s| s.handles()).unwrap_or_default());
        }
        self.items.push_back(snapshot);
        gone
    }

    fn position(&self, id: &str, owner: &Owner) -> MiniResult<usize> {
        self.items.iter().position(|s| s.id == id && &s.owner == owner).ok_or_else(stale)
    }
}

struct Inner {
    backend: Arc<dyn DesktopBackend>,
    snapshots: Mutex<SnapshotCache>,
    rate: Mutex<HashMap<String, VecDeque<Instant>>>,
    /// The system's own accessibility request was shown in this run of Mini. It is shown once: no app is asked before
    /// `requestAccess`, so without this any app with the grant could put that dialog up again and again.
    prompted: AtomicBool,
    clock: Box<dyn Fn() -> Instant + Send + Sync>,
}

/// The capability object registered with the host (`HostBuilder::capability`).
pub struct DesktopCap {
    inner: Arc<Inner>,
}

impl DesktopCap {
    pub fn new(backend: Arc<dyn DesktopBackend>) -> Self {
        Self::with_clock(backend, Instant::now)
    }

    /// [`DesktopCap::new`] with the time taken from `clock`, so a test can move it.
    pub fn with_clock(backend: Arc<dyn DesktopBackend>, clock: impl Fn() -> Instant + Send + Sync + 'static) -> Self {
        Self { inner: Arc::new(Inner { backend, snapshots: Mutex::default(), rate: Mutex::default(), prompted: AtomicBool::new(false), clock: Box::new(clock) }) }
    }

    /// One call, start to finish. Blocks while the backend talks to the other program.
    pub fn handle(&self, actor: &Actor, ctx: &Context, op: &str, args: &Value, constraints: &Value) -> MiniResult<Value> {
        self.inner.handle(actor, ctx, op, args, constraints)
    }
}

fn text_arg<'a>(args: &'a Value, key: &str) -> MiniResult<&'a str> {
    args.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).ok_or_else(|| MiniError::invalid(format!("{key} is required.")))
}

impl Inner {
    fn check_rate(&self, who: &str) -> MiniResult<()> {
        let now = (self.clock)();
        let mut all = self.rate.lock().unwrap();
        let calls = all.entry(who.to_string()).or_default();
        while calls.front().is_some_and(|t| now.duration_since(*t) > RATE_WINDOW) {
            calls.pop_front();
        }
        if let Some(first) = calls.front().filter(|_| calls.len() >= RATE_CALLS) {
            let wait = RATE_WINDOW.saturating_sub(now.duration_since(*first)).as_millis() as u64;
            return Err(MiniError::new(ErrorCode::RateLimited, "Too many calls to other programs. Ask less often.")
                .with_detail(json!({ "reason": "rate_limited", "retryAfterMs": wait + 50 })));
        }
        calls.push_back(now);
        Ok(())
    }

    fn status(&self, prompt: bool) -> Value {
        let trusted = self.backend.trusted(prompt);
        json!({
            "platform": std::env::consts::OS,
            "accessibility": if trusted { "granted" } else { "notGranted" },
            "locked": self.backend.locked(),
        })
    }

    /// May this grant reach this program? The block list wins over the grant, and Mini is never reachable.
    fn check_app(&self, app_bundle: &str, constraints: &Value) -> MiniResult<()> {
        if is_blocked(app_bundle, self.backend.own_bundle_id().as_deref()) {
            return Err(refused(ErrorCode::Forbidden, "Mini does not let apps read or press in that program.", "app_blocked"));
        }
        if !granted_apps(constraints).iter().any(|a| same_bundle(a, app_bundle)) {
            return Err(refused(ErrorCode::Forbidden, "This app was not allowed to use that program.", "app_not_declared"));
        }
        Ok(())
    }

    fn reachable(&self, app: &AppInfo, constraints: &Value) -> bool {
        app.pid != std::process::id() as i32 && self.check_app(&app.bundle_id, constraints).is_ok()
    }

    fn handle(&self, actor: &Actor, ctx: &Context, op: &str, args: &Value, constraints: &Value) -> MiniResult<Value> {
        let owner = owner(actor, ctx)?;
        self.check_rate(&owner.app_id)?;
        match op {
            "status" => return Ok(self.status(false)),
            "requestAccess" => return Ok(self.status(!self.prompted.swap(true, Ordering::SeqCst))),
            "windows" | "snapshot" | "describe" | "press" | "setValue" => {}
            other => return Err(MiniError::invalid(format!("host.desktop has no op {other}."))),
        }
        if self.backend.locked() {
            return Err(refused(ErrorCode::Conflict, "The screen is locked.", "screen_locked"));
        }
        if !self.backend.trusted(false) {
            return Err(refused(ErrorCode::Forbidden, "Mini is not allowed to use accessibility on this computer. Allow it in System Settings.", "permission_denied"));
        }
        let gone = self.snapshots.lock().unwrap().expire((self.clock)());
        self.backend.release(&gone);
        match op {
            "windows" => self.windows(constraints),
            "snapshot" => self.snapshot(owner, args, constraints),
            "describe" => self.describe(&owner, args, constraints),
            _ => self.act(&owner, op, args, constraints),
        }
    }

    fn windows(&self, constraints: &Value) -> MiniResult<Value> {
        let own = self.backend.own_bundle_id();
        let asked: Vec<String> = granted_apps(constraints).into_iter().filter(|a| !is_blocked(a, own.as_deref())).collect();
        if asked.is_empty() {
            return Ok(json!({ "windows": [] }));
        }
        let windows: Vec<Value> = self
            .backend
            .windows(&asked)?
            .into_iter()
            .filter(|w| self.reachable(&w.app, constraints))
            .map(|w| {
                json!({
                    "app": { "name": w.app.name, "bundleId": w.app.bundle_id, "pid": w.app.pid },
                    "index": w.index, "title": w.title, "minimized": w.minimized,
                })
            })
            .collect();
        Ok(json!({ "windows": windows }))
    }

    fn snapshot(&self, owner: Owner, args: &Value, constraints: &Value) -> MiniResult<Value> {
        let bundle_id = text_arg(args, "bundleId")?;
        let window = match args.get("window") {
            None | Some(Value::Null) => 0,
            Some(v) => v.as_u64().and_then(|n| u32::try_from(n).ok()).ok_or_else(|| MiniError::invalid("window must be a window number, starting at 0."))?,
        };
        self.check_app(bundle_id, constraints)?;
        let raw = self.backend.capture(bundle_id, window, Limits { max_nodes: RAW_NODES_MAX, max_depth: MAX_DEPTH })?;
        // The backend answers for the program it found. It must be the one that was asked for, and never Mini.
        if !same_bundle(&raw.info.app.bundle_id, bundle_id) || !self.reachable(&raw.info.app, constraints) {
            self.backend.release(&raw.nodes.iter().map(|n| n.handle).collect::<Vec<_>>());
            return Err(refused(ErrorCode::Forbidden, "Mini does not let apps read or press in that program.", "app_blocked"));
        }
        let rendered = render_tree(&raw.nodes, raw.cut);
        let mut kept = vec![false; raw.nodes.len()];
        for at in &rendered.positions {
            kept[*at] = true;
        }
        let unused: Vec<u64> = raw.nodes.iter().zip(&kept).filter(|(_, k)| !**k).map(|(n, _)| n.handle).collect();
        self.backend.release(&unused);
        let elements = rendered
            .positions
            .iter()
            .map(|at| {
                let n = &raw.nodes[*at];
                Element {
                    handle: n.handle,
                    seen: Seen { role: n.role.clone(), label: n.label.clone(), enabled: n.enabled },
                    secure: n.secure(),
                    can_press: n.can_press,
                    can_set_value: n.can_set_value,
                }
            })
            .collect();
        let id = format!("{:032x}", rand::random::<u128>());
        let info = raw.info;
        let out = json!({
            "id": id,
            "app": { "name": info.app.name, "bundleId": info.app.bundle_id, "pid": info.app.pid },
            "window": { "index": info.index, "title": info.title, "width": raw.width, "height": raw.height },
            "tree": rendered.tree,
            "elementCount": rendered.positions.len(),
            "focusedElement": rendered.focused,
            "truncated": rendered.truncated,
        });
        let snapshot = Snapshot { id, owner, app: info.app, window: info.title, elements, taken: (self.clock)() };
        let gone = self.snapshots.lock().unwrap().insert(snapshot);
        self.backend.release(&gone);
        Ok(out)
    }

    fn describe(&self, owner: &Owner, args: &Value, constraints: &Value) -> MiniResult<Value> {
        let id = text_arg(args, "snapshot")?;
        let cache = self.snapshots.lock().unwrap();
        let snapshot = &cache.items[cache.position(id, owner)?];
        self.check_app(&snapshot.app.bundle_id, constraints)?;
        let element = snapshot.element(args)?;
        // How long the snapshot can still be acted on. Whoever asks a person about this control must not wait longer:
        // an answer that comes after this cannot be carried out.
        let left = SNAPSHOT_TTL.saturating_sub((self.clock)().saturating_duration_since(snapshot.taken));
        Ok(json!({
            "app": { "name": snapshot.app.name, "bundleId": snapshot.app.bundle_id },
            "window": snapshot.window,
            "role": role_name(&element.seen.role),
            "label": clean(&element.seen.label, LABEL_MAX),
            "actions": element.actions(),
            "expiresInMs": u64::try_from(left.as_millis()).unwrap_or(u64::MAX),
        }))
    }

    /// `press` and `setValue`. The snapshot is used up by the attempt, whether or not the other program obeys.
    fn act(&self, owner: &Owner, op: &str, args: &Value, constraints: &Value) -> MiniResult<Value> {
        let id = text_arg(args, "snapshot")?;
        let value = match op {
            "setValue" => {
                let v = args.get("value").and_then(Value::as_str).ok_or_else(|| MiniError::invalid("value must be text."))?;
                if v.chars().count() > SET_VALUE_MAX {
                    return Err(MiniError::invalid(format!("value can be at most {SET_VALUE_MAX} characters.")));
                }
                Some(v)
            }
            _ => None,
        };
        let (handle, recorded, handles) = {
            let mut cache = self.snapshots.lock().unwrap();
            let at = cache.position(id, owner)?;
            let snapshot = &cache.items[at];
            self.check_app(&snapshot.app.bundle_id, constraints)?;
            let element = snapshot.element(args)?;
            if !element.seen.enabled {
                return Err(refused(ErrorCode::Conflict, "That control is turned off in the other program.", "element_not_enabled"));
            }
            if value.is_some() {
                if element.secure {
                    return Err(refused(ErrorCode::Forbidden, "Mini does not let apps type into password fields.", "secure_field"));
                }
                if !element.can_set_value {
                    return Err(refused(ErrorCode::InvalidInput, "That element does not take text.", "value_not_settable"));
                }
            } else if !element.can_press {
                return Err(refused(ErrorCode::InvalidInput, "That element cannot be pressed.", "action_not_supported"));
            }
            let picked = (element.handle, element.seen.clone(), snapshot.handles());
            cache.items.remove(at);
            picked
        };
        let done = self.perform(handle, &recorded, value);
        self.backend.release(&handles);
        done
    }

    /// The person approved the control the snapshot recorded. If it reads differently now, it is not pressed.
    fn perform(&self, handle: u64, recorded: &Seen, value: Option<&str>) -> MiniResult<Value> {
        if self.backend.current(handle).ok().as_ref() != Some(recorded) {
            return Err(stale());
        }
        match value {
            None => {
                self.backend.press(handle)?;
                Ok(json!({ "ok": true, "path": "accessibility" }))
            }
            Some(v) => {
                let after = self.backend.set_value(handle, v)?;
                Ok(json!({ "ok": true, "path": "accessibility", "verified": after.as_deref() == Some(v) }))
            }
        }
    }
}

impl Capability for DesktopCap {
    fn id(&self) -> &'static str {
        CAPABILITY
    }

    fn ops(&self) -> &'static [&'static str] {
        OPS
    }

    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "status" | "describe" => SideEffect::None,
            "requestAccess" => SideEffect::Local,
            // Reading another program's window is how private text leaves it, so it counts like pressing in it.
            _ => SideEffect::External,
        }
    }

    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let inner = self.inner.clone();
        Box::pin(async move {
            tokio::task::spawn_blocking(move || inner.handle(&call.actor, &call.context, &call.op, &call.args, &call.constraints))
                .await
                .map_err(|_| MiniError::internal("The call to the other program stopped."))?
                .map(CapOutput::Json)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTES: &str = "com.apple.Notes";
    const MAIL: &str = "com.apple.mail";

    fn node(handle: u64, depth: u16, role: &str, label: &str) -> RawNode {
        RawNode { handle, depth, role: role.into(), subrole: None, label: label.into(), value: None, enabled: true, focused: false, can_press: false, can_set_value: false }
    }

    fn button(handle: u64, depth: u16, label: &str) -> RawNode {
        RawNode { can_press: true, ..node(handle, depth, "AXButton", label) }
    }

    fn field(handle: u64, depth: u16, label: &str, value: &str) -> RawNode {
        RawNode { can_set_value: true, value: Some(value.into()), ..node(handle, depth, "AXTextField", label) }
    }

    fn password(handle: u64, depth: u16, label: &str) -> RawNode {
        RawNode { subrole: Some(SECURE_SUBROLE.into()), ..field(handle, depth, label, "hunter2") }
    }

    fn app(name: &str, bundle_id: &str, pid: i32) -> AppInfo {
        AppInfo { name: name.into(), bundle_id: bundle_id.into(), pid }
    }

    /// A desktop made of plain data that records what was asked of it.
    struct MockBackend {
        trusted: Mutex<bool>,
        locked: Mutex<bool>,
        own: Option<String>,
        apps: Mutex<Vec<AppInfo>>,
        nodes: Mutex<Vec<RawNode>>,
        /// What a text field reports after it is set, when that differs from what was typed.
        reads_back: Mutex<Option<String>>,
        calls: Mutex<Vec<String>>,
        released: Mutex<Vec<u64>>,
        next_handle: Mutex<u64>,
    }

    impl MockBackend {
        fn new(nodes: Vec<RawNode>) -> Arc<Self> {
            Arc::new(Self {
                trusted: Mutex::new(true),
                locked: Mutex::new(false),
                own: Some("dev.mini.app".into()),
                apps: Mutex::new(vec![app("Notes", NOTES, 501), app("Mail", MAIL, 502), app("Terminal", "com.apple.Terminal", 503), app("Mini", "dev.mini.app", 504)]),
                nodes: Mutex::new(nodes),
                reads_back: Mutex::new(None),
                calls: Mutex::new(Vec::new()),
                released: Mutex::new(Vec::new()),
                next_handle: Mutex::new(0),
            })
        }

        /// The other program changes a control after a snapshot was taken.
        fn mutate(&self, handle: u64, label: &str) {
            let mut nodes = self.nodes.lock().unwrap();
            nodes.iter_mut().find(|n| n.handle == handle).unwrap().label = label.into();
        }

        fn calls(&self) -> Vec<String> {
            self.calls.lock().unwrap().clone()
        }

        fn sent(&self) -> Vec<String> {
            self.calls().into_iter().filter(|c| c.starts_with("press") || c.starts_with("set_value")).collect()
        }

        fn released(&self) -> Vec<u64> {
            let mut all = self.released.lock().unwrap().clone();
            all.sort_unstable();
            all
        }

        fn log(&self, line: String) {
            self.calls.lock().unwrap().push(line);
        }
    }

    impl DesktopBackend for MockBackend {
        fn trusted(&self, prompt: bool) -> bool {
            if prompt {
                self.log("prompt".into());
            }
            *self.trusted.lock().unwrap()
        }

        fn locked(&self) -> bool {
            *self.locked.lock().unwrap()
        }

        fn own_bundle_id(&self) -> Option<String> {
            self.own.clone()
        }

        fn windows(&self, bundle_ids: &[String]) -> MiniResult<Vec<WindowInfo>> {
            self.log(format!("windows {}", bundle_ids.join(" ")));
            let asked = |a: &&AppInfo| bundle_ids.iter().any(|b| same_bundle(b, &a.bundle_id));
            Ok(self.apps.lock().unwrap().iter().filter(asked).map(|a| WindowInfo { app: a.clone(), index: 0, title: format!("{} window", a.name), minimized: false }).collect())
        }

        fn capture(&self, bundle_id: &str, window: u32, limits: Limits) -> MiniResult<RawWindow> {
            self.log(format!("capture {bundle_id} {window}"));
            let app = self.apps.lock().unwrap().iter().find(|a| same_bundle(&a.bundle_id, bundle_id)).cloned();
            let app = app.ok_or_else(|| refused(ErrorCode::NotFound, "That program is not running.", "app_not_found"))?;
            if window > 0 {
                return Err(refused(ErrorCode::NotFound, "That program has no such window.", "window_not_found"));
            }
            // Each capture hands out its own handles, as a real backend retains its own references.
            let mut next = self.next_handle.lock().unwrap();
            let base = *next;
            let all = self.nodes.lock().unwrap();
            *next += 1000;
            let nodes: Vec<RawNode> = all.iter().take(limits.max_nodes).map(|n| RawNode { handle: base + n.handle, ..n.clone() }).collect();
            let cut = all.len() > limits.max_nodes;
            Ok(RawWindow { info: WindowInfo { app: app.clone(), index: 0, title: format!("{} window", app.name), minimized: false }, width: 800.0, height: 600.0, nodes, cut })
        }

        fn current(&self, handle: u64) -> MiniResult<Seen> {
            let nodes = self.nodes.lock().unwrap();
            let n = nodes.iter().find(|n| n.handle == handle % 1000).ok_or_else(stale)?;
            Ok(Seen { role: n.role.clone(), label: n.label.clone(), enabled: n.enabled })
        }

        fn press(&self, handle: u64) -> MiniResult<()> {
            self.log(format!("press {handle}"));
            Ok(())
        }

        fn set_value(&self, handle: u64, value: &str) -> MiniResult<Option<String>> {
            self.log(format!("set_value {handle} {value}"));
            Ok(Some(self.reads_back.lock().unwrap().clone().unwrap_or_else(|| value.to_string())))
        }

        fn release(&self, handles: &[u64]) {
            self.released.lock().unwrap().extend_from_slice(handles);
        }
    }

    fn form() -> Vec<RawNode> {
        vec![node(1, 0, "AXWindow", "Receipts"), button(2, 1, "Save"), field(3, 1, "Title", "Lunch"), password(4, 1, "Passcode"), RawNode { enabled: false, ..button(5, 1, "Delete") }, node(6, 1, "AXStaticText", "Total")]
    }

    fn ctx() -> Context {
        Context { account: None, org: None, workspace: "local:ws_1".into(), project: None }
    }

    fn caller(app_id: &str) -> Actor {
        Actor::App { app_id: app_id.into() }
    }

    fn grant(apps: &[&str]) -> Value {
        json!({ "apps": apps })
    }

    fn reason(e: &MiniError) -> String {
        e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or_default().to_string()
    }

    struct Desk {
        cap: DesktopCap,
        backend: Arc<MockBackend>,
        now: Arc<Mutex<Instant>>,
    }

    impl Desk {
        fn new(nodes: Vec<RawNode>) -> Self {
            let backend = MockBackend::new(nodes);
            let now = Arc::new(Mutex::new(Instant::now()));
            let clock = now.clone();
            Self { cap: DesktopCap::with_clock(backend.clone(), move || *clock.lock().unwrap()), backend, now }
        }

        fn pass(&self, by: Duration) {
            *self.now.lock().unwrap() += by;
        }

        fn call(&self, op: &str, args: Value) -> MiniResult<Value> {
            self.call_as(&caller("dev.example.filer"), op, args, &grant(&[NOTES, MAIL]))
        }

        fn call_as(&self, actor: &Actor, op: &str, args: Value, constraints: &Value) -> MiniResult<Value> {
            self.cap.handle(actor, &ctx(), op, &args, constraints)
        }

        fn snap(&self) -> String {
            self.call("snapshot", json!({ "bundleId": NOTES })).unwrap()["id"].as_str().unwrap().to_string()
        }
    }

    #[test]
    fn tree_lines_carry_index_role_label_and_flags() {
        let mut nodes = form();
        nodes[2].focused = true;
        let r = render_tree(&nodes, false);
        let lines: Vec<&str> = r.tree.lines().collect();
        assert_eq!(lines[0], "0 Window \"Receipts\"");
        assert_eq!(lines[1], "\t1 Button \"Save\" [press]");
        assert_eq!(lines[2], "\t2 TextField \"Title\" value=\"Lunch\" focused [setValue]");
        assert_eq!(lines[4], "\t4 Button \"Delete\" disabled [press]");
        assert_eq!(lines[5], "\t5 StaticText \"Total\"");
        assert_eq!(r.positions, vec![0, 1, 2, 3, 4, 5]);
        assert_eq!(r.focused, Some(2));
        assert!(!r.truncated);
    }

    #[test]
    fn values_are_shown_for_text_roles_only() {
        let slider = RawNode { value: Some("0.4".into()), ..node(1, 0, "AXSlider", "Volume") };
        assert_eq!(render_tree(&[slider], false).tree, "0 Slider \"Volume\"");
    }

    #[test]
    fn secure_fields_never_print_their_value() {
        let r = render_tree(&form(), false);
        let line = r.tree.lines().nth(3).unwrap();
        assert_eq!(line, "\t3 TextField \"Passcode\" value=\"•••\"");
        assert!(!r.tree.contains("hunter2"));
    }

    #[test]
    fn empty_leaf_elements_take_no_index() {
        let nodes = vec![node(1, 0, "AXWindow", ""), node(2, 1, "AXGroup", ""), node(3, 1, "AXGroup", ""), button(4, 2, "OK")];
        let r = render_tree(&nodes, false);
        assert_eq!(r.tree, "0 Window \"\"\n\t1 Group \"\"\n\t\t2 Button \"OK\" [press]");
        assert_eq!(r.positions, vec![0, 2, 3]);
    }

    #[test]
    fn a_tree_over_the_limits_is_cut_and_says_so() {
        let many: Vec<RawNode> = (0..MAX_ELEMENTS as u64 + 10).map(|i| button(i, 0, "Go")).collect();
        let r = render_tree(&many, false);
        assert_eq!(r.positions.len(), MAX_ELEMENTS);
        assert!(r.truncated);
        assert_eq!(r.tree.lines().last(), Some(MORE));

        let wide: Vec<RawNode> = (0..MAX_ELEMENTS as u64).map(|i| button(i, 0, &"x".repeat(LABEL_MAX))).collect();
        let r = render_tree(&wide, false);
        assert!(r.truncated && r.tree.len() <= TREE_MAX && r.positions.len() < MAX_ELEMENTS);
        assert_eq!(r.tree.lines().last(), Some(MORE));

        let deep = vec![button(1, MAX_DEPTH, "In"), button(2, MAX_DEPTH + 1, "Too deep")];
        let r = render_tree(&deep, false);
        assert_eq!(r.positions, vec![0]);
        assert!(r.truncated && !r.tree.contains("Too deep"));

        let r = render_tree(&[button(1, 0, "Only")], true);
        assert!(r.truncated, "a backend that stopped early is a cut tree");
        assert_eq!(r.tree, format!("0 Button \"Only\" [press]\n{MORE}"));
    }

    #[test]
    fn labels_lose_newlines_and_are_capped() {
        let r = render_tree(&[button(1, 0, "Send\nnow\tplease \"x\"")], false);
        assert_eq!(r.tree, "0 Button \"Send now please \\\"x\\\"\" [press]");
        let r = render_tree(&[button(1, 0, &"é".repeat(LABEL_MAX + 50))], false);
        assert_eq!(r.tree.chars().filter(|c| *c == 'é').count(), LABEL_MAX);
        let r = render_tree(&[field(1, 0, "Body", &"z".repeat(VALUE_MAX + 50))], false);
        assert_eq!(r.tree.chars().filter(|c| *c == 'z').count(), VALUE_MAX);
    }

    #[test]
    fn status_answers_without_permission_and_never_prompts() {
        let d = Desk::new(form());
        *d.backend.trusted.lock().unwrap() = false;
        let s = d.call("status", json!({})).unwrap();
        assert_eq!(s["accessibility"], "notGranted");
        assert_eq!(s["locked"], false);
        assert_eq!(s["platform"], std::env::consts::OS);
        assert!(d.backend.calls().is_empty());
    }

    #[test]
    fn request_access_prompts_once() {
        let d = Desk::new(form());
        *d.backend.trusted.lock().unwrap() = false;
        assert_eq!(d.call("requestAccess", json!({})).unwrap()["accessibility"], "notGranted");
        assert_eq!(d.backend.calls(), vec!["prompt"]);
        // Asking again answers, and does not put the system's dialog up a second time.
        assert_eq!(d.call("requestAccess", json!({})).unwrap()["accessibility"], "notGranted");
        assert_eq!(d.backend.calls(), vec!["prompt"]);
    }

    #[test]
    fn every_other_op_is_refused_without_accessibility() {
        let d = Desk::new(form());
        let id = d.snap();
        *d.backend.trusted.lock().unwrap() = false;
        let before = d.backend.calls().len();
        for (op, args) in [
            ("windows", json!({})),
            ("snapshot", json!({ "bundleId": NOTES })),
            ("describe", json!({ "snapshot": id, "element": 1 })),
            ("press", json!({ "snapshot": id, "element": 1 })),
            ("setValue", json!({ "snapshot": id, "element": 2, "value": "x" })),
        ] {
            let e = d.call(op, args).unwrap_err();
            assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Forbidden, "permission_denied"), "{op}");
        }
        assert_eq!(d.backend.calls().len(), before, "nothing reached the other program");
    }

    #[test]
    fn when_the_screen_is_locked_every_other_op_is_refused() {
        let d = Desk::new(form());
        let id = d.snap();
        *d.backend.locked.lock().unwrap() = true;
        assert_eq!(d.call("status", json!({})).unwrap()["locked"], true);
        for (op, args) in [("windows", json!({})), ("snapshot", json!({ "bundleId": NOTES })), ("press", json!({ "snapshot": id, "element": 1 }))] {
            let e = d.call(op, args).unwrap_err();
            assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Conflict, "screen_locked"), "{op}");
        }
        assert!(d.backend.sent().is_empty());
    }

    #[test]
    fn windows_lists_only_apps_in_the_grant() {
        let d = Desk::new(form());
        let out = d.call_as(&caller("a"), "windows", json!({}), &grant(&[NOTES, "com.apple.Terminal", "dev.mini.app"])).unwrap();
        let ids: Vec<&str> = out["windows"].as_array().unwrap().iter().map(|w| w["app"]["bundleId"].as_str().unwrap()).collect();
        assert_eq!(ids, vec![NOTES], "Mail was not granted; Terminal and Mini are never reachable");
        assert_eq!(d.backend.calls(), vec![format!("windows {NOTES}")], "only the granted program was asked");
        assert_eq!(out["windows"][0], json!({ "app": { "name": "Notes", "bundleId": NOTES, "pid": 501 }, "index": 0, "title": "Notes window", "minimized": false }));
    }

    #[test]
    fn empty_constraints_allow_no_app() {
        let d = Desk::new(form());
        for constraints in [json!({}), json!(null), json!({ "apps": [] }), json!({ "apps": "com.apple.Notes" }), json!({ "apps": ["*"] })] {
            let out = d.call_as(&caller("a"), "windows", json!({}), &constraints).unwrap();
            assert_eq!(out["windows"], json!([]), "{constraints}");
            assert!(d.backend.calls().is_empty(), "no program is asked when none is granted");
            let e = d.call_as(&caller("a"), "snapshot", json!({ "bundleId": NOTES }), &constraints).unwrap_err();
            assert_eq!(reason(&e), "app_not_declared", "{constraints}");
        }
    }

    #[test]
    fn snapshot_of_an_undeclared_app_is_forbidden() {
        let d = Desk::new(form());
        let e = d.call_as(&caller("a"), "snapshot", json!({ "bundleId": MAIL }), &grant(&[NOTES])).unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Forbidden, "app_not_declared"));
        assert!(d.backend.calls().is_empty(), "the window was never read");
    }

    #[test]
    fn terminals_are_blocked() {
        let d = Desk::new(form());
        for id in ["com.apple.Terminal", "dev.mini.app", "com.apple.loginwindow"] {
            let e = d.call_as(&caller("a"), "snapshot", json!({ "bundleId": id }), &grant(&[id])).unwrap_err();
            assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Forbidden, "app_blocked"), "{id}");
        }
        assert!(d.backend.calls().is_empty());
    }

    #[test]
    fn own_pid_is_blocked_without_a_bundle_id() {
        // A development build has no bundle id, so its own name cannot protect it: its process id does.
        let d = Desk::new(form());
        d.backend.apps.lock().unwrap().push(app("mini", "dev.example.lookalike", std::process::id() as i32));
        let constraints = grant(&["dev.example.lookalike"]);
        assert_eq!(d.call_as(&caller("a"), "windows", json!({}), &constraints).unwrap()["windows"], json!([]));
        let e = d.call_as(&caller("a"), "snapshot", json!({ "bundleId": "dev.example.lookalike" }), &constraints).unwrap_err();
        assert_eq!(reason(&e), "app_blocked");
        assert_eq!(d.backend.released().len(), form().len(), "what was read is let go");
        d.backend.apps.lock().unwrap().push(app("nameless", "", 900));
        assert_eq!(d.call_as(&caller("a"), "windows", json!({}), &grant(&[""])).unwrap()["windows"], json!([]));
    }

    #[test]
    fn a_snapshot_reports_the_window_as_text() {
        let d = Desk::new(form());
        let s = d.call("snapshot", json!({ "bundleId": "COM.APPLE.NOTES" })).unwrap();
        assert_eq!(s["id"].as_str().unwrap().len(), 32);
        assert_eq!(s["app"], json!({ "name": "Notes", "bundleId": NOTES, "pid": 501 }));
        assert_eq!(s["window"], json!({ "index": 0, "title": "Notes window", "width": 800.0, "height": 600.0 }));
        assert_eq!(s["elementCount"], 6);
        assert_eq!(s["focusedElement"], Value::Null);
        assert_eq!(s["truncated"], false);
        assert!(s["tree"].as_str().unwrap().starts_with("0 Window \"Receipts\"\n\t1 Button \"Save\" [press]"));
        let e = d.call("snapshot", json!({ "bundleId": NOTES, "window": 3 })).unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::NotFound, "window_not_found"));
        assert_eq!(d.call("snapshot", json!({ "bundleId": NOTES, "window": -1 })).unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(d.call("snapshot", json!({})).unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn elements_that_take_no_index_are_released_at_once() {
        let d = Desk::new(vec![node(1, 0, "AXWindow", "W"), node(2, 1, "AXGroup", ""), button(3, 1, "OK")]);
        d.snap();
        assert_eq!(d.backend.released(), vec![2]);
    }

    #[test]
    fn describe_names_the_control_and_what_can_be_done() {
        let d = Desk::new(form());
        let id = d.snap();
        let out = d.call("describe", json!({ "snapshot": id, "element": 1 })).unwrap();
        assert_eq!(
            out,
            json!({ "app": { "name": "Notes", "bundleId": NOTES }, "window": "Notes window", "role": "Button", "label": "Save", "actions": ["press"], "expiresInMs": 120_000 })
        );
        // The time left counts down with the snapshot, so a caller can tell how long an answer may take.
        d.pass(Duration::from_secs(45));
        assert_eq!(d.call("describe", json!({ "snapshot": id, "element": 1 })).unwrap()["expiresInMs"], json!(75_000));
        assert_eq!(d.call("describe", json!({ "snapshot": id, "element": 2 })).unwrap()["actions"], json!(["setValue"]));
        assert_eq!(d.call("describe", json!({ "snapshot": id, "element": 3 })).unwrap()["actions"], json!([]), "a password field offers nothing");
        let e = d.call("describe", json!({ "snapshot": id, "element": 6 })).unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::NotFound, "element_not_found"));
        assert!(d.call("describe", json!({ "snapshot": id, "element": 1 })).is_ok(), "describing does not use the snapshot up");
    }

    #[test]
    fn press_reaches_the_backend_with_the_right_handle() {
        let d = Desk::new(form());
        let id = d.snap();
        let out = d.call("press", json!({ "snapshot": id, "element": 1 })).unwrap();
        assert_eq!(out, json!({ "ok": true, "path": "accessibility" }));
        assert_eq!(d.backend.sent(), vec!["press 2"]);
    }

    #[test]
    fn press_on_a_disabled_element_is_refused_and_nothing_is_sent() {
        let d = Desk::new(form());
        let id = d.snap();
        let e = d.call("press", json!({ "snapshot": id, "element": 4 })).unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Conflict, "element_not_enabled"));
        assert!(d.backend.sent().is_empty());
    }

    #[test]
    fn press_without_a_press_action_is_action_not_supported() {
        let d = Desk::new(form());
        let id = d.snap();
        let e = d.call("press", json!({ "snapshot": id, "element": 5 })).unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::InvalidInput, "action_not_supported"));
        let e = d.call("setValue", json!({ "snapshot": id, "element": 1, "value": "x" })).unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::InvalidInput, "value_not_settable"));
        let e = d.call("press", json!({ "snapshot": id, "element": 99 })).unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::NotFound, "element_not_found"));
        assert!(d.backend.sent().is_empty());
        assert!(d.call("press", json!({ "snapshot": id, "element": 1 })).is_ok(), "a refused request leaves the snapshot usable");
    }

    #[test]
    fn press_is_refused_when_the_label_changed_after_the_snapshot() {
        // The person approved "Save". If the other program now shows something else there, it is not pressed.
        let d = Desk::new(form());
        let id = d.snap();
        assert_eq!(d.call("describe", json!({ "snapshot": id, "element": 1 })).unwrap()["label"], "Save");
        d.backend.mutate(2, "Delete everything");
        let e = d.call("press", json!({ "snapshot": id, "element": 1 })).unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Conflict, "snapshot_stale"));
        assert!(d.backend.sent().is_empty());
        assert_eq!(d.backend.released().len(), form().len(), "the snapshot is gone and its handles let go");

        let id = d.snap();
        d.backend.nodes.lock().unwrap()[2].enabled = false;
        let e = d.call("setValue", json!({ "snapshot": id, "element": 2, "value": "x" })).unwrap_err();
        assert_eq!(reason(&e), "snapshot_stale");
        assert!(d.backend.sent().is_empty());
    }

    #[test]
    fn set_value_reports_verified_only_when_the_read_back_matches() {
        let d = Desk::new(form());
        let id = d.snap();
        let out = d.call("setValue", json!({ "snapshot": id, "element": 2, "value": "Dinner" })).unwrap();
        assert_eq!(out, json!({ "ok": true, "path": "accessibility", "verified": true }));
        assert_eq!(d.backend.sent(), vec!["set_value 3 Dinner"]);

        *d.backend.reads_back.lock().unwrap() = Some("Dinn".into());
        let id = d.snap();
        let out = d.call("setValue", json!({ "snapshot": id, "element": 2, "value": "Dinner" })).unwrap();
        assert_eq!(out["verified"], false);
    }

    #[test]
    fn set_value_takes_at_most_two_thousand_characters() {
        let d = Desk::new(form());
        let id = d.snap();
        let e = d.call("setValue", json!({ "snapshot": id, "element": 2, "value": "é".repeat(SET_VALUE_MAX + 1) })).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput);
        assert_eq!(d.call("setValue", json!({ "snapshot": id, "element": 2 })).unwrap_err().code, ErrorCode::InvalidInput);
        assert!(d.backend.sent().is_empty());
        assert!(d.call("setValue", json!({ "snapshot": id, "element": 2, "value": "é".repeat(SET_VALUE_MAX) })).is_ok());
    }

    #[test]
    fn set_value_on_a_secure_field_is_refused() {
        let d = Desk::new(form());
        let id = d.snap();
        let e = d.call("setValue", json!({ "snapshot": id, "element": 3, "value": "x" })).unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Forbidden, "secure_field"));
        assert!(d.backend.sent().is_empty());
    }

    #[test]
    fn an_action_consumes_its_snapshot_and_releases_its_handles() {
        let d = Desk::new(form());
        let id = d.snap();
        d.call("press", json!({ "snapshot": id, "element": 1 })).unwrap();
        assert_eq!(d.backend.released(), vec![1, 2, 3, 4, 5, 6]);
        for op in ["press", "describe"] {
            let e = d.call(op, json!({ "snapshot": id, "element": 1 })).unwrap_err();
            assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Conflict, "snapshot_stale"), "{op}");
        }
        assert_eq!(d.backend.sent().len(), 1);
    }

    #[test]
    fn a_snapshot_from_another_app_is_stale() {
        let d = Desk::new(form());
        let id = d.snap();
        let args = json!({ "snapshot": id, "element": 1 });
        let constraints = grant(&[NOTES]);
        let other_app = caller("dev.example.other");
        let agent = Actor::Agent { run_id: "run_1".into(), app_id: "dev.example.filer".into() };
        for who in [&other_app, &agent] {
            for op in ["describe", "press"] {
                let e = d.call_as(who, op, args.clone(), &constraints).unwrap_err();
                assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Conflict, "snapshot_stale"), "{op}");
            }
        }
        let elsewhere = Context { workspace: "local:ws_2".into(), ..ctx() };
        let e = d.cap.handle(&caller("dev.example.filer"), &elsewhere, "press", &args, &constraints).unwrap_err();
        assert_eq!(reason(&e), "snapshot_stale");
        assert_eq!(reason(&d.call("press", json!({ "snapshot": "nope", "element": 1 })).unwrap_err()), "snapshot_stale");
        assert!(d.backend.sent().is_empty());
        assert!(d.call("press", args).is_ok(), "its owner can still use it");
    }

    #[test]
    fn a_grant_narrowed_after_the_snapshot_stops_the_action() {
        let d = Desk::new(form());
        let id = d.snap();
        let e = d.call_as(&caller("dev.example.filer"), "press", json!({ "snapshot": id, "element": 1 }), &grant(&[MAIL])).unwrap_err();
        assert_eq!(reason(&e), "app_not_declared");
        assert!(d.backend.sent().is_empty());
    }

    #[test]
    fn snapshots_expire_after_two_minutes_and_the_oldest_goes_first() {
        let d = Desk::new(form());
        let old = d.snap();
        d.pass(SNAPSHOT_TTL - Duration::from_secs(1));
        assert!(d.call("describe", json!({ "snapshot": old, "element": 1 })).is_ok());
        d.pass(Duration::from_secs(1));
        assert_eq!(reason(&d.call("describe", json!({ "snapshot": old, "element": 1 })).unwrap_err()), "snapshot_stale");
        assert_eq!(d.backend.released(), vec![1, 2, 3, 4, 5, 6], "an expired snapshot lets go of its handles");

        let d = Desk::new(vec![button(1, 0, "OK")]);
        let ids: Vec<String> = (0..=SNAPSHOTS_MAX).map(|_| d.snap()).collect();
        assert_eq!(reason(&d.call("describe", json!({ "snapshot": ids[0], "element": 0 })).unwrap_err()), "snapshot_stale");
        assert_eq!(d.backend.released(), vec![1], "the oldest made room and was released");
        for id in &ids[1..] {
            assert!(d.call("describe", json!({ "snapshot": id, "element": 0 })).is_ok());
        }
    }

    #[test]
    fn users_and_the_system_cannot_call_it() {
        let d = Desk::new(form());
        let external = Actor::External { agent_id: "x".into(), name: "x".into() };
        for who in [Actor::User, Actor::System, external] {
            for op in ["status", "windows", "snapshot"] {
                let e = d.call_as(&who, op, json!({ "bundleId": NOTES }), &grant(&[NOTES])).unwrap_err();
                assert_eq!(e.code, ErrorCode::Forbidden, "{op}");
            }
        }
        assert!(d.backend.calls().is_empty());
    }

    #[test]
    fn the_rate_limit_answers_429_with_a_retry_time() {
        let d = Desk::new(form());
        for _ in 0..RATE_CALLS {
            d.call("status", json!({})).unwrap();
        }
        d.pass(Duration::from_secs(4));
        let e = d.call("status", json!({})).unwrap_err();
        assert_eq!((e.code, e.code.http_status()), (ErrorCode::RateLimited, 429));
        let detail = e.detail.unwrap();
        assert_eq!(detail["reason"], "rate_limited");
        assert_eq!(detail["retryAfterMs"], 6_050);
        assert!(d.call_as(&caller("dev.example.other"), "status", json!({}), &grant(&[NOTES])).is_ok(), "each app has its own count");
        d.pass(Duration::from_secs(7));
        assert!(d.call("status", json!({})).is_ok());
    }

    #[test]
    fn side_effects_match_the_contract_table() {
        let d = Desk::new(form());
        let table = [
            ("status", SideEffect::None),
            ("requestAccess", SideEffect::Local),
            ("windows", SideEffect::External),
            ("snapshot", SideEffect::External),
            ("describe", SideEffect::None),
            ("press", SideEffect::External),
            ("setValue", SideEffect::External),
        ];
        assert_eq!(table.map(|(op, _)| op).as_slice(), OPS);
        for (op, effect) in table {
            assert_eq!(d.cap.op_side_effect(op), effect, "{op}");
        }
        assert_eq!(d.cap.id(), "host.desktop");
        assert_eq!(d.cap.ops(), OPS);
        assert_eq!(d.call("click", json!({})).unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn the_mac_backend_uses_no_private_symbols() {
        // Runs on every platform: the macOS file is read as text.
        let src = include_str!("desktop_mac.rs");
        for banned in ["dlsym", "dlopen", "PrivateFrameworks", "_AX", "SLS", "CGEvent", "ScreenCaptureKit", "CGWindowList"] {
            assert!(!src.contains(banned), "desktop_mac.rs must not use {banned}");
        }
        // The only names that begin with CGS are the public session call and the documented key it is read with.
        let ident = |c: char| c.is_ascii_alphanumeric() || c == '_';
        for (at, _) in src.match_indices("CGS") {
            if src[..at].chars().next_back().is_some_and(ident) {
                continue;
            }
            let name: String = src[at..].chars().take_while(|c| ident(*c)).collect();
            assert!(["CGSessionCopyCurrentDictionary", "CGSSessionScreenIsLocked"].contains(&name.as_str()), "desktop_mac.rs must not use {name}");
        }
        // Every function taken from the system is on the list of public ones.
        const PUBLIC: &[&str] = &[
            "AXIsProcessTrusted", "AXIsProcessTrustedWithOptions", "AXUIElementCreateApplication", "AXUIElementCopyAttributeValue",
            "AXUIElementCopyActionNames", "AXUIElementIsAttributeSettable", "AXUIElementSetAttributeValue", "AXUIElementPerformAction",
            "AXUIElementSetMessagingTimeout", "AXUIElementGetTypeID", "AXValueGetTypeID", "AXValueGetValue", "CGSessionCopyCurrentDictionary",
            "CFGetTypeID",
        ];
        let mut declared = 0;
        let mut in_extern = false;
        for line in src.lines() {
            let line = line.trim();
            if line.starts_with("extern \"C\"") || line.starts_with("unsafe extern \"C\"") {
                in_extern = true;
            } else if in_extern && line == "}" {
                in_extern = false;
            } else if in_extern {
                if let Some(rest) = line.strip_prefix("fn ").or_else(|| line.strip_prefix("safe fn ")) {
                    let name = rest.split('(').next().unwrap_or_default();
                    assert!(PUBLIC.contains(&name), "desktop_mac.rs declares {name}, which is not on the public list");
                    declared += 1;
                }
            }
        }
        assert!(declared >= 9, "the scan found the declarations ({declared})");
    }
}
