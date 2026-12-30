//! Host Remote Control Plane & Mobile/Relay Pairing (`dev.mini.remote`, `/api/v1/remote/*`, `/remote/*`).
//!
//! Aggregates open shell views, active app focus, live top-bar activities & status items, pending
//! approval/question requests, running terminal sessions, agent runs, routines, and app actions into
//! one real-time control plane for `dev.mini.remote` (dock Touch Bar, detached window, and paired
//! mobile clients over direct links or a Portal Relay).

mod pty;
#[path = "relay/remote_access.rs"]
mod remote_access;
mod snapshot;

pub use snapshot::{build_snapshot, build_snapshot_for};
use snapshot::{build_snapshot_in, latest_relay_entry};

use crate::api::JsonBody;
use crate::auth::Caller;
use crate::error::{err, forbidden, ApiError, ApiResult};
use crate::state::{sha256_hex, HostState, S};
use crate::{apps, bgwork, caps, dispatch, portal, proactive, schedule, widgetrt};
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use base64::Engine;
use futures_util::StreamExt;
use mini_contract::{
    now_ms, Actor, Context, Decision, ErrorCode, Event, InvokeRequest, InvokeResponse, MiniError,
};
#[cfg(test)]
use mini_contract::{RequestKind, RequestStatus};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::convert::Infallible;
use std::io::{Cursor, Read};
use std::path::Path as FsPath;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{broadcast, watch, Notify};

pub const REMOTE_APP_ID: &str = "dev.mini.remote";
pub const REMOTE_BOOTSTRAP_META: &str = "mini-remote-bootstrap";
const DEFAULT_PAIR_TTL_MINUTES: i64 = 30;
const MAX_FAILED_DIRECT_PAIRS: u32 = 8;

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b) {
        diff |= x ^ y;
    }
    std::hint::black_box(diff) == 0
}

fn random_hex(prefix: &str, n_bytes: usize) -> String {
    let mut b = vec![0u8; n_bytes];
    rand::rng().fill_bytes(&mut b);
    format!("{prefix}_{}", hex::encode(b))
}

fn generate_pair_code() -> String {
    const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut bytes = [0u8; 8];
    rand::rng().fill_bytes(&mut bytes);
    let mut out = String::with_capacity(9);
    for (i, b) in bytes.iter().enumerate() {
        if i == 4 {
            out.push('-');
        }
        out.push(ALPHABET[(*b & 31) as usize] as char);
    }
    out
}

fn normalise_pair_code(code: &str) -> String {
    code.trim().to_string()
}

// ------------------------------------------------------------------ Shared Hub State

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellMirror {
    pub active_app_id: Option<String>,
    pub focused_item_id: Option<String>,
    #[serde(default)]
    pub open_views: Vec<Value>,
    #[serde(default)]
    pub activities: Vec<Value>,
    #[serde(default)]
    pub status_items: Vec<Value>,
    #[serde(default)]
    pub presenting: bool,
    /// The team's items on show, for the person's own agent (`portal.api` `openItems`). Never part of what a phone is sent.
    #[serde(default, skip_serializing)]
    pub shared: Vec<Value>,
    pub follow_host_apps: Option<bool>,
    pub updated_at: Option<i64>,
}

/// How long a shell's mirror stands without a fresh PUT. A live shell re-sends every `SHELL_STATE_HEARTBEAT_MS`
/// (ui/shell/src/state/remoteSync.ts, 30 s), so three missed beats mean the shell is gone (a closed `mini serve` tab,
/// a crashed webview) and phones should stop seeing its open views and activities.
pub(crate) const SHELL_MIRROR_STALE_MS: i64 = 90_000;

impl ShellMirror {
    /// A mirror no shell has PUT (only set by a phone command) has no age and stays as it is.
    pub(crate) fn is_fresh(&self, now: i64) -> bool {
        self.updated_at
            .is_none_or(|at| now.saturating_sub(at) < SHELL_MIRROR_STALE_MS)
    }
}

#[derive(Debug, Clone, Default)]
pub struct RelayShellEntry {
    pub mirror: ShellMirror,
    pub follow_host_apps: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDeviceInfo {
    pub id: String,
    pub name: String,
    pub paired_at: i64,
    pub last_seen_at: i64,
    pub via: String,
}

#[derive(Debug, Clone)]
struct DirectDevice {
    info: PairedDeviceInfo,
    token_hash: String,
    expires_at: i64,
}

#[derive(Debug, Clone)]
struct AssetEntry {
    content_type: Arc<str>,
    bytes: axum::body::Bytes,
    etag: Arc<str>,
}

impl AssetEntry {
    fn new(content_type: impl Into<Arc<str>>, bytes: Vec<u8>) -> Self {
        let etag = format!("\"{}\"", &crate::state::sha256_hex(&bytes)[..16]);
        Self {
            content_type: content_type.into(),
            bytes: axum::body::Bytes::from(bytes),
            etag: Arc::from(etag),
        }
    }
}

struct ActivePairing {
    mode: String, // "direct" | "relay"
    session_id: String,
    pair_code: String,
    pair_code_hash: String,
    pair_expires_at: i64,
    failed_direct_pairs: u32,
    scope: String,
    selected_apps: Vec<String>,
    device_ttl_ms: i64,
    /// The network port phones on a direct link use; none while phones come through the relay only.
    direct_port: Option<u16>,
    public_host_url: Option<String>,
    relay_url: Option<String>,
    relay_session_id: Option<String>,
    relay_host_secret: Option<String>,
    relay_connected: bool,
    relay_error: Option<String>,
    relay_devices: Vec<PairedDeviceInfo>,
    /// Phones the person disconnected. The relay may not have heard yet (`true`: it has), and until then it still names them and
    /// passes on what they ask for.
    relay_revoked: HashMap<String, bool>,
    direct_devices: Vec<DirectDevice>,
    assets: HashMap<String, AssetEntry>,
    stop_tx: watch::Sender<bool>,
}

impl ActivePairing {
    /// The phones the relay names, without those the person disconnected.
    fn set_relay_devices(&mut self, mut devices: Vec<PairedDeviceInfo>) {
        devices.retain(|d| !self.relay_revoked.contains_key(&d.id));
        self.relay_devices = devices;
    }
}

/// Test-only counters on this thread (a current-thread test runtime runs every Remote task here): snapshot builds and
/// timer wakeups of the phone and relay tasks.
#[cfg(test)]
pub(crate) mod probe {
    use std::cell::Cell;
    thread_local! {
        static C: [Cell<u64>; 2] = const { [Cell::new(0), Cell::new(0)] };
    }
    fn bump(i: usize) {
        C.with(|c| c[i].set(c[i].get() + 1));
    }
    pub fn build() {
        bump(0)
    }
    pub fn wake() {
        bump(1)
    }
    /// `(snapshot builds, timer wakeups)` since the last call.
    pub fn take() -> (u64, u64) {
        C.with(|c| (c[0].replace(0), c[1].replace(0)))
    }
}

pub struct Hub {
    shell: Mutex<Option<ShellMirror>>,
    relay_shells: Mutex<HashMap<String, RelayShellEntry>>,
    pairing: Mutex<Option<ActivePairing>>,
    terminals: pty::Attachments,
    pairing_generation: AtomicU64,
    change_notify: Arc<Notify>,
    sse_tx: broadcast::Sender<String>,
    /// Held while a snapshot for the phones is built and sent, so that one built earlier is never sent after a newer one.
    phone_order: Mutex<()>,
    state_readers: AtomicUsize,
}

/// Counts an event stream while it is interested in Remote updates.
#[must_use = "the stream counts only while this is held"]
pub(crate) struct StateReader<'a>(&'a AtomicUsize);

impl Drop for StateReader<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

impl Default for Hub {
    fn default() -> Self {
        let (sse_tx, _) = broadcast::channel(64);
        Self {
            shell: Mutex::new(None),
            relay_shells: Mutex::new(HashMap::new()),
            pairing: Mutex::new(None),
            terminals: pty::Attachments::default(),
            pairing_generation: AtomicU64::new(0),
            change_notify: Arc::new(Notify::new()),
            sse_tx,
            phone_order: Mutex::new(()),
            state_readers: AtomicUsize::new(0),
        }
    }
}

impl Hub {
    /// The team's items Mini's own window shows, or None when no window has said anything lately.
    pub(crate) fn shared_on_show(&self, now: i64) -> Option<Vec<Value>> {
        let shell = self.shell.lock().unwrap_or_else(|e| e.into_inner());
        shell.as_ref().filter(|m| m.updated_at.is_some() && m.is_fresh(now)).map(|m| m.shared.clone())
    }

    #[cfg(test)]
    pub(crate) fn show_for_test(&self, shared: Vec<Value>, at: i64) {
        *self.shell.lock().unwrap() = Some(ShellMirror { shared, updated_at: Some(at), ..Default::default() });
    }

    /// Take this after subscribing to the bus so new updates can reach the stream immediately.
    pub(crate) fn state_reader(&self) -> StateReader<'_> {
        self.state_readers.fetch_add(1, Ordering::AcqRel);
        StateReader(&self.state_readers)
    }

    pub(crate) fn state_readers(&self) -> usize {
        self.state_readers.load(Ordering::Acquire)
    }

    pub fn notify_changed(&self) {
        // The single relay snapshot sender may already be uploading. Keep one pending update.
        self.change_notify.notify_one();
    }

    pub fn remove_relay_session(&self, id: &str) {
        if self
            .relay_shells
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(id)
            .is_some()
        {
            self.notify_changed();
        }
    }

    pub fn clear_relay_sessions(&self) {
        let mut guard = self.relay_shells.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.is_empty() {
            guard.clear();
            drop(guard);
            self.notify_changed();
        }
    }
}

// ------------------------------------------------------------------ Authorization

pub fn require_remote_caller(state: &S, caller: &Caller) -> Result<(), ApiError> {
    if caller.is_user() {
        return Ok(());
    }
    if let (Actor::App { app_id }, Some(own)) = (&caller.actor, &caller.app_id) {
        if app_id == REMOTE_APP_ID && own == REMOTE_APP_ID {
            let app = apps::find_app(state, REMOTE_APP_ID)?
                .ok_or_else(|| forbidden("Remote is not installed."))?;
            if !app.enabled {
                return Err(forbidden("Remote is turned off."));
            }
            let trusted =
                apps::is_first_party(&app) || (state.dev && app.source == apps::DEV_SOURCE);
            if !trusted {
                return Err(forbidden(
                    "Only Mini's bundled Remote app may use the remote control plane.",
                ));
            }
            dispatch::grant_constraints(state, &app, "actions.invoke")?;
            dispatch::grant_constraints(state, &app, "activity.read")?;
            return Ok(());
        }
    }
    Err(forbidden(
        "Only the Mini shell, CLI or the Remote app may use the remote control plane.",
    ))
}

// ------------------------------------------------------------------ Command Execution

fn resolve_command_target_relay(
    state: &S,
    cmd: &Value,
    caller_relay_session: Option<&str>,
) -> Result<Option<String>, ApiError> {
    match cmd.get("target").and_then(Value::as_str) {
        None | Some("host") => Ok(None),
        Some("relay") => {
            let sid = cmd
                .get("relaySession")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .or_else(|| caller_relay_session.map(String::from))
                .or_else(|| latest_relay_entry(state).map(|(id, _)| id))
                .ok_or_else(|| err(ErrorCode::NotFound, "No active Relay session."))?;
            Ok(Some(sid))
        }
        Some(_) => Err(err(
            ErrorCode::InvalidInput,
            "target must be 'host' or 'relay'.",
        )),
    }
}

/// The `remote.command` event for `focus_app` and `open_view`. What the command did not name is left out, never sent
/// as null: the shell reads each field strictly and drops the whole command on a null, so a phone's command with no
/// slot (a remote hand move, a Say it capture, Focus on Desktop) would never arrive.
fn view_command_payload(
    op: &str,
    app_id: &str,
    view_id: Option<&str>,
    slot: Option<&str>,
    params: Option<Value>,
) -> Value {
    let mut out = json!({ "op": op, "appId": app_id });
    if let Some(v) = view_id {
        out["viewId"] = json!(v);
    }
    if let Some(v) = slot {
        out["slot"] = json!(v);
    }
    if let Some(v) = params.filter(|v| !v.is_null()) {
        out["params"] = v;
    }
    out
}

pub async fn execute_remote_command(
    state: &S,
    cmd: Value,
    via_paired: bool,
) -> Result<Value, ApiError> {
    execute_remote_command_for(state, cmd, via_paired, None, false).await
}

fn require_action_context(state: &S, active: &Context, cmd: &Value) -> Result<(), ApiError> {
    let context = cmd.get("context").filter(|v| !v.is_null()).ok_or_else(|| {
        err(ErrorCode::Conflict, "Reopen or update Remote before running an action so it can name the workspace and project.")
    })?;
    let target: Context = serde_json::from_value(context.clone()).map_err(|_| {
        err(
            ErrorCode::InvalidInput,
            "The Remote action context is invalid.",
        )
    })?;
    if &target != active || dispatch::known_context(state, &target)?.is_none() {
        return Err(err(
            ErrorCode::Conflict,
            "The desktop workspace or project changed. Refresh Remote and try again.",
        ));
    }
    Ok(())
}

pub async fn execute_remote_command_for(
    state: &S,
    cmd: Value,
    via_paired: bool,
    caller_relay_session: Option<&str>,
    from_cli: bool,
) -> Result<Value, ApiError> {
    let op = cmd
        .get("op")
        .and_then(Value::as_str)
        .ok_or_else(|| err(ErrorCode::InvalidInput, "Command op is required."))?;
    if cmd
        .get("deadline")
        .and_then(Value::as_i64)
        .is_some_and(|d| d <= now_ms())
    {
        return Err(err(ErrorCode::RequestExpired, "Command deadline elapsed."));
    }
    let ctx = state.current_context()?;
    if op == "invoke_action" {
        require_action_context(state, &ctx, &cmd)?;
    }
    if via_paired {
        let policy = state
            .remote
            .pairing
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|p| (p.scope.clone(), p.selected_apps.clone()));
        let (scope, apps) = policy.ok_or_else(|| forbidden("This pairing session has ended."))?;
        if !remote_access::allows(&scope, &apps, &build_snapshot_in(state, None, &ctx)?, &cmd) {
            return Err(forbidden(
                "This command is outside your paired access scope.",
            ));
        }
    }

    match op {
        "invoke_action" => {
            let action = cmd
                .get("action")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(ErrorCode::InvalidInput, "action is required."))?
                .to_string();
            let input = cmd.get("input").cloned().unwrap_or_else(|| json!({}));
            let mode = cmd.get("mode").and_then(Value::as_str).map(String::from);
            let req = InvokeRequest {
                action,
                input,
                context: Some(ctx),
                task: None,
                wait_ms: 15_000,
                stain: None,
                private: None,
                claim: None,
                idempotency_key: None,
                attended: false,
            };
            let via = if via_paired { Some("remote") } else { None };
            let agent_prompt = is_agent_prompt_action(&req.action);
            let follow = cmd.get("follow").and_then(Value::as_bool);
            if agent_prompt {
                // Tell an already open Agent view at once, before the headless turn has even started: it begins to
                // follow the chat (and, when it follows Remote, switches to it) instead of waiting for focus or a poll.
                notify_agent_remote_prompt(
                    state,
                    "start",
                    &req.action,
                    req.input.get("conversationId"),
                    None,
                    follow,
                );
            }
            let action_name = req.action.clone();
            let resp = dispatch::invoke_via(state, Actor::User, req, mode, via).await;
            if agent_prompt {
                let (conv, run) = match &resp {
                    Ok(InvokeResponse::Ok { output, .. }) => (
                        output.get("conversationId").cloned(),
                        output.get("runId").cloned(),
                    ),
                    _ => (
                        cmd.get("input")
                            .and_then(|i| i.get("conversationId"))
                            .cloned(),
                        None,
                    ),
                };
                notify_agent_remote_prompt(
                    state,
                    "done",
                    &action_name,
                    conv.as_ref(),
                    run.as_ref(),
                    follow,
                );
                broadcast_remote_update(state, "agent");
            }
            let resp = resp?;
            Ok(match resp {
                InvokeResponse::Ok { output, .. } => {
                    json!({ "ok": true, "status": "ok", "output": output })
                }
                InvokeResponse::Pending { request, .. } => {
                    json!({ "ok": true, "status": "pending", "request": request })
                }
                InvokeResponse::Denied { error, .. } => {
                    json!({
                        "ok": false,
                        "status": "denied",
                        "error": { "code": error.code, "message": error.message }
                    })
                }
            })
        }
        "decide_request" => {
            let request_id = cmd
                .get("requestId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(ErrorCode::InvalidInput, "requestId is required."))?;
            let decision_val = cmd
                .get("decision")
                .cloned()
                .ok_or_else(|| err(ErrorCode::InvalidInput, "decision is required."))?;
            let decision: Decision = serde_json::from_value(decision_val)
                .map_err(|_| err(ErrorCode::InvalidInput, "Invalid request decision."))?;
            let note = cmd.get("note").and_then(Value::as_str).map(String::from);
            let answer = cmd.get("answer").cloned();
            // A phone asking to see a terminal is not the one to let itself in: that answer is given on the computer.
            if via_paired && pty::is_attach_request(state, request_id) {
                return Err(forbidden("Allow this on your computer."));
            }
            // A paired phone decides as the phone (or its lock screen): Allow once or Don't allow only (spec 5.11, S7).
            // The command line decides as the command line, as on `/api/v1/requests/{id}/decide`: this route is no way round it.
            let via = if via_paired {
                Some(if cmd.get("via").and_then(Value::as_str) == Some("lock") { "lock" } else { "phone" })
            } else {
                from_cli.then_some(dispatch::CLI_SURFACE)
            };
            crate::api::confirm_login_yes(state, request_id, decision, via, caller_relay_session).await?;
            let decided =
                dispatch::decide_from(state, request_id, decision, None, note, answer, "user", via)?;
            state.remote.notify_changed();
            Ok(json!({ "ok": true, "status": "decided", "output": decided }))
        }
        "focus_app" => {
            let app_id = cmd
                .get("appId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(ErrorCode::InvalidInput, "appId is required."))?;
            let view_id = cmd.get("viewId").and_then(Value::as_str);
            let slot = cmd.get("slot").and_then(Value::as_str);
            let params = cmd.get("params").cloned();
            let open_if_closed = cmd
                .get("openIfClosed")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let target_relay = resolve_command_target_relay(state, &cmd, caller_relay_session)?;

            let already_open = if let Some(ref sid) = target_relay {
                state
                    .remote
                    .relay_shells
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get(sid)
                    .is_some_and(|r| {
                        r.mirror
                            .open_views
                            .iter()
                            .any(|v| v.get("appId").and_then(Value::as_str) == Some(app_id))
                    })
            } else {
                state
                    .remote
                    .shell
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .as_ref()
                    .is_some_and(|m| {
                        m.open_views
                            .iter()
                            .any(|v| v.get("appId").and_then(Value::as_str) == Some(app_id))
                    })
            };
            if open_if_closed && !already_open && app_id != "core" {
                let _ = caps::open_view_in(
                    state,
                    &ctx,
                    app_id,
                    &json!({
                        "appId": app_id,
                        "viewId": view_id,
                        "slot": slot,
                        "params": params,
                    }),
                    &Actor::User,
                    target_relay.as_deref(),
                );
            }
            if let Some(ref sid) = target_relay {
                let mut guard = state
                    .remote
                    .relay_shells
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if let Some(r) = guard.get_mut(sid) {
                    if app_id != "core" && app_id != REMOTE_APP_ID {
                        r.mirror.active_app_id = Some(app_id.to_string());
                    }
                }
            } else {
                let mut guard = state.remote.shell.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(m) = guard.as_mut() {
                    if app_id != "core" && app_id != REMOTE_APP_ID {
                        m.active_app_id = Some(app_id.to_string());
                    }
                }
            }
            let mut ev_payload = view_command_payload("focus_app", app_id, view_id, slot, params);
            ev_payload["openIfClosed"] = json!(open_if_closed);
            if let Some(ref sid) = target_relay {
                ev_payload["targetRelaySession"] = json!(sid);
            }
            // Who sent it, said by the host and never taken from the command: the shell lets only a paired phone drive the
            // second cursor (Labs, Phone as a remote hand), not the Remote pane on this Mac.
            if via_paired {
                ev_payload["via"] = json!("paired");
            }
            state.emit(Event::new("remote.command", ev_payload));
            broadcast_remote_update(state, "shell");
            Ok(json!({ "ok": true, "status": "ok" }))
        }
        "open_view" => {
            let app_id = cmd
                .get("appId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(ErrorCode::InvalidInput, "appId is required."))?;
            let view_id = cmd.get("viewId").and_then(Value::as_str);
            let slot = cmd.get("slot").and_then(Value::as_str);
            let params = cmd.get("params").cloned();
            let target_relay = resolve_command_target_relay(state, &cmd, caller_relay_session)?;
            let out = caps::open_view_in(
                state,
                &ctx,
                app_id,
                &json!({
                    "appId": app_id,
                    "viewId": view_id,
                    "slot": slot,
                    "params": params,
                }),
                &Actor::User,
                target_relay.as_deref(),
            )?;
            let mut ev_payload = view_command_payload("open_view", app_id, view_id, slot, params);
            if let Some(ref sid) = target_relay {
                ev_payload["targetRelaySession"] = json!(sid);
            }
            state.emit(Event::new("remote.command", ev_payload));
            Ok(json!({ "ok": true, "status": "ok", "output": out }))
        }
        "set_relay_follow" => {
            let enabled = cmd
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| err(ErrorCode::InvalidInput, "enabled must be a boolean."))?;
            let sid = cmd
                .get("relaySession")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .or_else(|| caller_relay_session.map(String::from))
                .or_else(|| latest_relay_entry(state).map(|(id, _)| id))
                .ok_or_else(|| err(ErrorCode::NotFound, "No active Relay session."))?;
            {
                let mut guard = state
                    .remote
                    .relay_shells
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                let entry = guard.entry(sid.clone()).or_default();
                entry.follow_host_apps = enabled;
                if entry.mirror.updated_at.is_none() {
                    entry.mirror.updated_at = Some(now_ms());
                }
            }
            let host_active = state
                .remote
                .shell
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .as_ref()
                .and_then(|m| m.active_app_id.clone());
            let mut follow = json!({
                "op": "set_relay_follow",
                "relaySession": sid,
                "enabled": enabled,
            });
            // Left out when no app is active: the shell drops a command that carries a null.
            if let Some(active) = host_active {
                follow["activeAppId"] = json!(active);
            }
            state.emit(Event::new(
                "remote.command",
                follow,
            ));
            broadcast_remote_update(state, "shell");
            Ok(
                json!({ "ok": true, "status": "ok", "followHostApps": enabled, "relaySession": sid }),
            )
        }
        "activity_action" => {
            let key = cmd
                .get("key")
                .and_then(Value::as_str)
                .ok_or_else(|| err(ErrorCode::InvalidInput, "key is required."))?;
            let action = cmd
                .get("action")
                .and_then(Value::as_str)
                .ok_or_else(|| err(ErrorCode::InvalidInput, "action is required."))?;
            state.emit(Event::new(
                "remote.command",
                json!({ "op": "activity_action", "key": key, "action": action }),
            ));
            Ok(json!({ "ok": true, "status": "ok" }))
        }
        "activity_open" => {
            let key = cmd
                .get("key")
                .and_then(Value::as_str)
                .ok_or_else(|| err(ErrorCode::InvalidInput, "key is required."))?;
            state.emit(Event::new(
                "remote.command",
                json!({ "op": "activity_open", "key": key }),
            ));
            Ok(json!({ "ok": true, "status": "ok" }))
        }
        "activity_dismiss" => {
            let key = cmd
                .get("key")
                .and_then(Value::as_str)
                .ok_or_else(|| err(ErrorCode::InvalidInput, "key is required."))?;
            {
                let mut guard = state.remote.shell.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(m) = guard.as_mut() {
                    m.activities
                        .retain(|a| a.get("key").and_then(Value::as_str) != Some(key));
                }
            }
            state.emit(Event::new(
                "remote.command",
                json!({ "op": "activity_dismiss", "key": key }),
            ));
            state.remote.notify_changed();
            Ok(json!({ "ok": true, "status": "ok" }))
        }
        "status_act" => {
            let app_id = cmd
                .get("appId")
                .and_then(Value::as_str)
                .ok_or_else(|| err(ErrorCode::InvalidInput, "appId is required."))?;
            let menu_id = cmd.get("menuId").and_then(Value::as_str);
            state.emit(Event::new(
                "remote.command",
                json!({ "op": "status_act", "appId": app_id, "menuId": menu_id }),
            ));
            Ok(json!({ "ok": true, "status": "ok" }))
        }
        "set_dnd" => {
            let enabled = cmd
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| err(ErrorCode::InvalidInput, "enabled must be a boolean."))?;
            let duration_ms = cmd
                .get("durationMs")
                .and_then(Value::as_i64)
                .filter(|d| *d > 0);
            state
                .store
                .setting_set(proactive::SETTING_DND, &json!(enabled))?;
            if enabled {
                if let Some(ms) = duration_ms {
                    state
                        .store
                        .setting_set(proactive::SETTING_DND_UNTIL, &json!(now_ms() + ms))?;
                } else {
                    state.store.setting_delete(proactive::SETTING_DND_UNTIL)?;
                }
            } else {
                state.store.setting_delete(proactive::SETTING_DND_UNTIL)?;
            }
            state.emit(Event::new(
                "settings.changed",
                json!({ "keys": [proactive::SETTING_DND, proactive::SETTING_DND_UNTIL] }),
            ));
            state.remote.notify_changed();
            Ok(json!({ "ok": true, "status": "ok" }))
        }
        "set_presenting" => {
            let presenting = cmd
                .get("presenting")
                .and_then(Value::as_bool)
                .ok_or_else(|| err(ErrorCode::InvalidInput, "presenting must be a boolean."))?;
            {
                let mut guard = state.remote.shell.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(m) = guard.as_mut() {
                    m.presenting = presenting;
                } else {
                    *guard = Some(ShellMirror {
                        presenting,
                        ..Default::default()
                    });
                }
            }
            state.emit(Event::new(
                "remote.command",
                json!({ "op": "set_presenting", "presenting": presenting }),
            ));
            state.remote.notify_changed();
            Ok(json!({ "ok": true, "status": "ok" }))
        }
        "set_agent_mode" => {
            let mode = cmd
                .get("mode")
                .and_then(Value::as_str)
                .filter(|m| matches!(*m, "read" | "ask" | "full"))
                .ok_or_else(|| err(ErrorCode::InvalidInput, "mode must be read, ask or full."))?;
            state.store.setting_set("agent.mode", &json!(mode))?;
            state.emit(Event::new(
                "settings.changed",
                json!({ "keys": ["agent.mode"] }),
            ));
            state.remote.notify_changed();
            Ok(json!({ "ok": true, "status": "ok" }))
        }
        "update_app_settings" => {
            let app_id = cmd
                .get("appId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(ErrorCode::InvalidInput, "appId is required."))?;
            let patch = cmd
                .get("patch")
                .and_then(Value::as_object)
                .ok_or_else(|| err(ErrorCode::InvalidInput, "patch must be an object."))?;
            let app = apps::find_app(state, app_id)?
                .ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))?;
            let secret_keys: std::collections::HashSet<&str> = app
                .manifest
                .settings
                .iter()
                .filter(|s| s.kind == "secret")
                .map(|s| s.key.as_str())
                .collect();
            let mut clean = Map::new();
            for (k, v) in patch {
                if !secret_keys.contains(k.as_str()) {
                    clean.insert(k.clone(), v.clone());
                }
            }
            let saved = apps::put_app_settings(state, &app, &Value::Object(clean))?;
            state.remote.notify_changed();
            Ok(json!({ "ok": true, "status": "ok", "output": saved }))
        }
        "read_widget" => {
            let app_id = cmd
                .get("appId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(ErrorCode::InvalidInput, "appId is required."))?;
            let widget_id = cmd
                .get("widgetId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(ErrorCode::InvalidInput, "widgetId is required."))?;
            let input = cmd.get("input").cloned().unwrap_or_else(|| json!({}));
            let force = cmd.get("force").and_then(Value::as_bool).unwrap_or(false);
            let w = widgetrt::read(state, &ctx, app_id, widget_id, &input, force).await?;
            Ok(json!({ "ok": true, "status": "ok", "widget": w }))
        }
        "run_routine" => {
            let app_id = cmd
                .get("appId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(ErrorCode::InvalidInput, "appId is required."))?;
            let kind = cmd
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("schedule");
            let id = cmd
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(ErrorCode::InvalidInput, "id is required."))?;
            let out = if kind == "service" {
                bgwork::run_now(state, app_id, Some(id), false).await?
            } else {
                schedule::handle(state, app_id, &ctx, "run", &json!({ "id": id }))?
            };
            state.remote.notify_changed();
            Ok(json!({ "ok": true, "status": "ok", "output": out }))
        }
        other => Err(err(
            ErrorCode::InvalidInput,
            format!("Unknown remote command op: {other}"),
        )),
    }
}

// ------------------------------------------------------------------ UI Asset Extraction & Bootstrap

fn load_dir_assets(dir: &FsPath, prefix: &str, out: &mut HashMap<String, AssetEntry>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let rel = if prefix.is_empty() {
            name.to_string()
        } else {
            format!("{prefix}/{name}")
        };
        if ft.is_dir() {
            load_dir_assets(&path, &rel, out);
        } else if ft.is_file() {
            if let Ok(bytes) = std::fs::read(&path) {
                let ct = mime_guess::from_path(&path)
                    .first_or_octet_stream()
                    .essence_str()
                    .to_string();
                out.insert(rel, AssetEntry::new(ct, bytes));
            }
        }
    }
}

fn load_remote_ui_assets(state: &HostState) -> HashMap<String, AssetEntry> {
    let mut out = HashMap::new();
    if let Ok(Some(app)) = apps::find_app(state, REMOTE_APP_ID) {
        let ui_dir = app.dir.join("ui");
        if ui_dir.is_dir() {
            load_dir_assets(&ui_dir, "", &mut out);
        }
        let icon_path = app.dir.join("icon.svg");
        if icon_path.is_file() {
            if let Ok(bytes) = std::fs::read(&icon_path) {
                out.entry("icon.svg".into())
                    .or_insert_with(|| AssetEntry::new("image/svg+xml", bytes));
            }
        }
    }
    if !out.contains_key("index.html") {
        if let Ok(pkg_bytes) = apps::local_package_bytes(REMOTE_APP_ID) {
            if let Ok(mut zip) = zip::ZipArchive::new(Cursor::new(pkg_bytes)) {
                for i in 0..zip.len() {
                    if let Ok(mut f) = zip.by_index(i) {
                        if f.is_dir() {
                            continue;
                        }
                        let Ok(name) = f.name().map(|n| n.to_string()) else {
                            continue;
                        };
                        let rel = if let Some(stripped) = name.strip_prefix("ui/") {
                            stripped.to_string()
                        } else if name == "icon.svg" {
                            "icon.svg".to_string()
                        } else {
                            continue;
                        };
                        if rel.is_empty() || rel.contains("..") {
                            continue;
                        }
                        let mut bytes = Vec::new();
                        if f.read_to_end(&mut bytes).is_ok() {
                            let ct = mime_guess::from_path(&rel)
                                .first_or_octet_stream()
                                .essence_str()
                                .to_string();
                            out.insert(rel, AssetEntry::new(ct, bytes));
                        }
                    }
                }
            }
        }
    }
    if !out.contains_key("index.html") {
        out.insert(
            "index.html".into(),
            AssetEntry::new(
                "text/html",
                b"<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Mini Remote</title></head><body style=\"font:16px system-ui;background:#131722;color:#edf0f7;padding:12vh 8vw;max-width:640px;margin:auto\"><p>MINI / REMOTE CONTROL</p><h1>Your computer is ready. Remote needs an update.</h1><p>Install or update Remote in Mini on your computer, then generate a fresh pairing link. Keep Mini open while connecting.</p><button onclick=\"location.reload()\" style=\"font:inherit;padding:12px 24px;border-radius:12px\">Try again</button></body></html>".to_vec(),
            ),
        );
    }
    out
}

pub fn inject_bootstrap_html(
    raw_html: &str,
    session_id: &str,
    api_base: &str,
    via: &str,
) -> String {
    let meta_json = json!({
        "sessionId": session_id,
        "apiBase": api_base,
        "via": via,
    })
    .to_string()
    .replace('&', "&amp;")
    .replace('\'', "&#39;")
    .replace('<', "&lt;")
    .replace('>', "&gt;");
    let base_href = format!("/remote/{session_id}/");
    let injected = format!(
        r#"<base href="{base_href}"><meta name="{REMOTE_BOOTSTRAP_META}" content='{meta_json}'>"#
    );
    if let Some(idx) = raw_html.to_ascii_lowercase().find("<head>") {
        let split_at = idx + "<head>".len();
        format!(
            "{}{}{}",
            &raw_html[..split_at],
            injected,
            &raw_html[split_at..]
        )
    } else {
        format!("{injected}{raw_html}")
    }
}

// ------------------------------------------------------------------ Pairing Status & Lifecycle

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StartPairingBody {
    pub mode: Option<String>,
    pub relay_url: Option<String>,
    pub start_local_relay: Option<bool>,
    pub public_host_url: Option<String>,
    pub ttl_minutes: Option<i64>,
    pub scope: Option<String>,
    #[serde(default)]
    pub selected_apps: Vec<String>,
    pub device_ttl_minutes: Option<i64>,
}

/// The mobile bootstrap uses origin-relative assets and API routes.
fn phone_base_url(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let (scheme, authority) = raw.split_once("://")?;
    if !matches!(scheme.to_ascii_lowercase().as_str(), "http" | "https")
        || authority.starts_with('/')
        || raw.contains('\\')
        || raw.chars().any(char::is_whitespace)
    {
        return None;
    }
    let url = reqwest::Url::parse(raw).ok()?;
    let host = url.host_str()?.trim_end_matches('.');
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
        || url.port() == Some(0)
        || host == "localhost"
        || host.ends_with(".localhost")
    {
        return None;
    }
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<std::net::IpAddr>() {
        let ip = ip.to_canonical();
        if ip.is_loopback() || ip.is_unspecified() {
            return None;
        }
    }
    Some(url.as_str().trim_end_matches('/').to_owned())
}

fn pairing_portal(state: &S, req: &StartPairingBody) -> ApiResult<String> {
    let guidance = "Choose Direct Link for the same network, or enter a portal address both devices can reach.";
    if let Some(url) = req.relay_url.as_deref().filter(|u| !u.trim().is_empty()) {
        return phone_base_url(url).ok_or_else(|| err(ErrorCode::InvalidInput, guidance));
    }
    if req.start_local_relay == Some(true) {
        return Err(err(ErrorCode::InvalidInput, guidance));
    }
    state
        .store
        .account_list()?
        .into_iter()
        .filter(|account| matches!(account.status.as_str(), "online" | "connected"))
        .find_map(|account| phone_base_url(&account.portal_url))
        .ok_or_else(|| err(ErrorCode::InvalidInput, guidance))
}

async fn build_pairing_status(state: &S) -> Value {
    let local_portal_st =
        serde_json::to_value(state.local_portal.status().await).unwrap_or_default();
    let local_running = local_portal_st
        .get("running")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let portals: Vec<Value> = state
        .store
        .account_list()
        .unwrap_or_default()
        .into_iter()
        .map(|a| json!({ "id": a.id, "url": a.portal_url, "status": a.status }))
        .collect();

    let mut addresses = remote_access::lan_ipv4();
    if addresses.len() > 1 {
        // Select the interface for link-local multicast; the default Internet route may be a VPN. No datagram is sent.
        let preferred = std::net::UdpSocket::bind(("0.0.0.0", 0)).and_then(|socket| {
            socket.connect(("224.0.0.1", 9))?;
            socket.local_addr()
        });
        if let Ok(addr) = preferred {
            addresses.sort_by_key(|ip| std::net::IpAddr::V4(*ip) != addr.ip());
        }
    }
    let guard = state
        .remote
        .pairing
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let Some(p) = guard.as_ref() else {
        return json!({
            "active": false,
            "mode": "off",
            "sessionId": null,
            "pairCode": null,
            "pairExpiresAt": null,
            "pairingUrl": null,
            "directPairingUrl": null,
            "directAddresses": addresses,
            "relayUrl": null,
            "relayConnected": false,
            "relayError": null,
            "localPortalRunning": local_running,
            "availablePortals": portals,
            "devices": [],
        });
    };

    let direct_url = p
        .direct_port
        .and_then(|port| {
            p.public_host_url
                .clone()
                .or_else(|| addresses.first().map(|ip| format!("http://{ip}:{port}")))
        })
        .map(|base| format!("{base}/remote/{}#pair={}", p.session_id, p.pair_code));
    let pairing_url = if p.mode == "relay" {
        p.relay_url
            .as_ref()
            .zip(p.relay_session_id.as_ref())
            .map(|(url, sid)| format!("{url}/remote/{sid}#pair={}", p.pair_code))
    } else {
        direct_url.clone()
    };

    // A phone whose time is over stays in the list until the next one asks for something: it is not paired any more.
    let now = now_ms();
    let mut devices: Vec<PairedDeviceInfo> = p
        .direct_devices
        .iter()
        .filter(|d| d.expires_at > now)
        .map(|d| d.info.clone())
        .collect();
    devices.extend(p.relay_devices.iter().cloned());
    devices.sort_by_key(|d| d.paired_at);

    json!({
        "active": true,
        "mode": p.mode,
        "sessionId": p.relay_session_id.as_ref().unwrap_or(&p.session_id),
        "scope": p.scope,
        "selectedApps": p.selected_apps,
        "deviceTtlMinutes": p.device_ttl_ms / 60_000,
        "directAddresses": addresses,
        "pairCode": p.pair_code,
        "pairExpiresAt": p.pair_expires_at,
        "pairingUrl": pairing_url,
        "directPairingUrl": direct_url,
        "relayUrl": p.relay_url,
        "relayConnected": p.relay_connected,
        "relayError": p.relay_error,
        "localPortalRunning": local_running,
        "availablePortals": portals,
        "devices": devices,
    })
}

fn portal_bearer_for_url(state: &S, relay_url: &str) -> Option<String> {
    let accounts = state.store.account_list().ok()?;
    let acct = accounts
        .into_iter()
        .find(|a| phone_base_url(&a.portal_url).as_deref() == Some(relay_url))?;
    portal::token(state, &acct).ok()
}

/// What the Remote screen shows once the relay refuses this host for good (session expired, closed or its secret revoked).
pub(crate) const RELAY_SESSION_ENDED: &str = "This phone link ended. Pair again.";
/// First wait after a failed relay poll; it doubles per consecutive failure up to `RELAY_RETRY_MAX_MS`.
const RELAY_RETRY_BASE_MS: u64 = 500;
const RELAY_RETRY_MAX_MS: u64 = 30_000;

/// The relay's answers that mean this session will never work again: retrying only hammers the portal.
fn relay_status_is_terminal(status: u16) -> bool {
    matches!(status, 401 | 403 | 404)
}

/// Wait before relay poll retry number `failures` (1-based): capped exponential with equal jitter, so many hosts that
/// lost the same portal do not come back in step, and each wait is at least half its base.
pub(crate) fn relay_retry_delay(failures: u32) -> Duration {
    let base = (RELAY_RETRY_BASE_MS << failures.saturating_sub(1).min(16)).min(RELAY_RETRY_MAX_MS);
    let half = base / 2;
    Duration::from_millis(half + rand::random::<u64>() % (half + 1))
}

/// Mark the pairing's relay session as over; both the poller and the pusher land here, so they agree on one message.
/// A pairing that has moved to another session is left alone.
fn mark_relay_session_ended(state: &S, relay_session_id: &str) {
    let mut guard = state
        .remote
        .pairing
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Some(p) = guard
        .as_mut()
        .filter(|p| p.relay_session_id.as_deref() == Some(relay_session_id))
    {
        p.relay_connected = false;
        p.relay_error = Some(RELAY_SESSION_ENDED.into());
    }
}

/// What the relay is sent for the session `relay_session_id`: only what its phones may see. Every phone of a pairing has
/// the pairing's own access, so that is the whole of it. The relay narrows each phone's copy too.
fn relay_snapshot(state: &S, relay_session_id: &str) -> Result<Value, ApiError> {
    let (scope, apps) = state
        .remote
        .pairing
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .filter(|p| p.relay_session_id.as_deref() == Some(relay_session_id))
        .map(|p| (p.scope.clone(), p.selected_apps.clone()))
        .ok_or_else(|| forbidden("This pairing has ended."))?;
    Ok(remote_access::snapshot(build_snapshot(state)?, &scope, &apps))
}

fn spawn_relay_pump(
    state: S,
    relay_url: String,
    relay_session_id: String,
    relay_host_secret: String,
    mut stop_rx: watch::Receiver<bool>,
) {
    // 1. State Pusher task
    let s_push = state.clone();
    let url_push = relay_url.clone();
    let sid_push = relay_session_id.clone();
    let sec_push = relay_host_secret.clone();
    let mut stop_push = stop_rx.clone();
    let push_agent = relay_agent(&relay_url, Duration::from_secs(8));
    let short_agent = push_agent.clone();
    let poll_agent = relay_agent(&relay_url, Duration::from_secs(18));
    tokio::spawn(async move {
        let notify = s_push.remote.change_notify.clone();
        // What the relay last accepted: a change notice whose snapshot matches it is not sent again. The relay still hears
        // from this host every `RELAY_HEARTBEAT`, which keeps the phones' copy fresh (they call it stale after 30 s).
        let mut pushed: Option<u64> = None;
        loop {
            let notified = notify.notified();
            let heartbeat = tokio::select! {
                _ = stop_push.changed() => break,
                r = tokio::time::timeout(RELAY_HEARTBEAT, notified) => r.is_err(),
            };
            if *stop_push.borrow() {
                break;
            }
            #[cfg(test)]
            probe::wake();
            // Coalesce rapid bursts of events into one snapshot push (~60ms).
            tokio::time::sleep(Duration::from_millis(60)).await;
            let Ok(snapshot) = relay_snapshot(&s_push, &sid_push) else {
                continue;
            };
            let digest = snapshot_digest(&snapshot);
            if !heartbeat && pushed == Some(digest) {
                continue;
            }
            let target = format!(
                "{}/portal/v1/relay/sessions/{}/state",
                url_push.trim_end_matches('/'),
                sid_push
            );
            let secret = sec_push.clone();
            let agent = push_agent.clone();
            let res = tokio::task::spawn_blocking(move || {
                agent
                    .put(&target)
                    .header("x-relay-host-secret", &secret)
                    .send_json(json!({ "snapshot": snapshot }))
                    .ok()
                    .map(|mut r| {
                        let code = r.status().as_u16();
                        let body = r.body_mut().read_json::<Value>().ok();
                        (code, body)
                    })
            })
            .await
            .ok()
            .flatten();

            if matches!(res, Some((status, _)) if relay_status_is_terminal(status)) {
                mark_relay_session_ended(&s_push, &sid_push);
                break;
            }
            let mut guard = s_push
                .remote
                .pairing
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let Some(p) = guard.as_mut() else { break };
            if p.relay_session_id.as_deref() != Some(sid_push.as_str()) {
                break;
            }
            // The poller already heard the session end: stop, and keep its message rather than a transport error.
            if p.relay_error.as_deref() == Some(RELAY_SESSION_ENDED) {
                break;
            }
            pushed = matches!(res, Some((200..=299, _))).then_some(digest);
            match res {
                Some((200..=299, Some(body))) => {
                    p.relay_connected = true;
                    p.relay_error = None;
                    if let Some(devs) = body.get("devices").and_then(|d| {
                        serde_json::from_value::<Vec<PairedDeviceInfo>>(d.clone()).ok()
                    }) {
                        p.set_relay_devices(devs);
                    }
                }
                Some((status, body)) => {
                    p.relay_connected = false;
                    p.relay_error = Some(
                        body.and_then(|b| b["error"]["message"].as_str().map(String::from))
                            .unwrap_or_else(|| format!("Relay answered {status}.")),
                    );
                }
                None => {
                    p.relay_connected = false;
                    p.relay_error = Some("Could not reach the relay server.".into());
                }
            }
        }
    });

    // 2. Command Poller task
    tokio::spawn(async move {
        // Consecutive failed polls; a 2xx resets it. Connection refused and DNS failures return at once, so without
        // this the host would ask an unreachable portal about twice a second for as long as it runs.
        let mut failures: u32 = 0;
        loop {
            if *stop_rx.borrow() {
                break;
            }
            if failures > 0 {
                tokio::select! {
                    _ = stop_rx.changed() => break,
                    _ = tokio::time::sleep(relay_retry_delay(failures)) => {}
                }
            }
            let poll_url = format!(
                "{}/portal/v1/relay/sessions/{}/host/poll?waitMs=12000",
                relay_url.trim_end_matches('/'),
                relay_session_id
            );
            let secret = relay_host_secret.clone();
            let agent = poll_agent.clone();
            let poll_task = tokio::task::spawn_blocking(move || {
                agent
                    .get(&poll_url)
                    .header("x-relay-host-secret", &secret)
                    .call()
                    .ok()
                    .map(|mut r| {
                        let status = r.status().as_u16();
                        let body = r.body_mut().read_json::<Value>().ok();
                        (status, body)
                    })
            });

            let polled = tokio::select! {
                _ = stop_rx.changed() => break,
                r = poll_task => r.ok().flatten(),
            };

            if matches!(polled, Some((status, _)) if relay_status_is_terminal(status)) {
                mark_relay_session_ended(&state, &relay_session_id);
                break;
            }
            let Some((status, Some(body))) = polled else {
                failures = failures.saturating_add(1);
                continue;
            };
            if !(200..=299).contains(&status) {
                failures = failures.saturating_add(1);
                continue;
            }
            failures = 0;
            // The relay did not hear that the person disconnected a phone: tell it now that it answers.
            let untold: Vec<String> = {
                let guard = state.remote.pairing.lock().unwrap_or_else(|e| e.into_inner());
                let mine = guard.as_ref().filter(|p| p.relay_session_id.as_deref() == Some(relay_session_id.as_str()));
                mine.map(|p| p.relay_revoked.iter().filter(|(_, told)| !**told).map(|(id, _)| id.clone()).collect()).unwrap_or_default()
            };
            for device in untold {
                tell_relay_revoked(&state, &short_agent, &relay_url, &relay_session_id, &relay_host_secret, device).await;
            }

            {
                let mut guard = state
                    .remote
                    .pairing
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if let Some(p) = guard.as_mut() {
                    if p.relay_session_id.as_deref() == Some(relay_session_id.as_str()) {
                        p.relay_connected = true;
                        p.relay_error = None;
                        if let Some(devs) = body.get("devices").and_then(|d| {
                            serde_json::from_value::<Vec<PairedDeviceInfo>>(d.clone()).ok()
                        }) {
                            p.set_relay_devices(devs);
                        }
                    }
                }
            }

            for item in body["commands"].as_array().into_iter().flatten() {
                // Stopped meanwhile: what was fetched before is not carried out after.
                if *stop_rx.borrow() {
                    break;
                }
                let Some(cmd_id) = item["commandId"].as_str().map(String::from) else {
                    continue;
                };
                let answer = answer_relay_command(state.clone(), item.clone());
                let send = send_relay_result(short_agent.clone(), relay_url.clone(), relay_session_id.clone(), relay_host_secret.clone(), cmd_id);
                let notify = state.clone();
                let work = async move {
                    send(answer.await).await;
                    notify.remote.notify_changed();
                };
                // An action can take minutes (an agent's turn), and can wait for the person's yes from this very phone. What the phone
                // asks for next must reach Mini meanwhile. Everything else is quick, and stays in the order it was asked in.
                if item["command"]["op"] == "invoke_action" {
                    tokio::spawn(work);
                } else {
                    work.await;
                }
            }
        }
    });
}

async fn answer_relay_command(state: S, item: Value) -> Value {
    let from = item["deviceId"].as_str().unwrap_or_default();
    let revoked = state.remote.pairing.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|p| p.relay_revoked.contains_key(from));
    let answer = match item["command"].clone() {
        _ if revoked => Err(forbidden("This phone was disconnected.")),
        Value::Object(mut cmd) => {
            cmd.insert("deadline".into(), item["deadline"].clone());
            execute_remote_command(&state, Value::Object(cmd), true).await
        }
        _ => Err(err(ErrorCode::InvalidInput, "Command op is required.")),
    };
    answer.unwrap_or_else(|e| json!({ "ok": false, "status": "error", "error": { "code": e.0.code, "message": e.0.message } }))
}

fn send_relay_result(agent: ureq::Agent, relay_url: String, session: String, secret: String, command_id: String) -> impl FnOnce(Value) -> futures_util::future::BoxFuture<'static, ()> {
    move |response| {
        Box::pin(async move {
            let url = format!("{}/portal/v1/relay/sessions/{session}/host/results", relay_url.trim_end_matches('/'));
            let _ = tokio::task::spawn_blocking(move || {
                let _ = agent.post(&url).header("x-relay-host-secret", &secret).send_json(json!({ "commandId": command_id, "response": response }));
            })
            .await;
        })
    }
}

/// Tell the relay that the person disconnected `device`. Until it answers that it knows (or never knew it), the poller tells it again.
async fn tell_relay_revoked(state: &S, agent: &ureq::Agent, relay_url: &str, session: &str, secret: &str, device: String) {
    let url = format!("{}/portal/v1/relay/sessions/{session}/devices/{device}", relay_url.trim_end_matches('/'));
    let (agent, secret) = (agent.clone(), secret.to_string());
    let answered = tokio::task::spawn_blocking(move || {
        let mut resp = agent.delete(&url).header("x-relay-host-secret", &secret).call().ok()?;
        let status = resp.status().as_u16();
        (matches!(status, 200..=299 | 404)).then(|| resp.body_mut().read_json::<Value>().unwrap_or(Value::Null))
    })
    .await
    .ok()
    .flatten();
    let Some(body) = answered else { return };
    let mut guard = state.remote.pairing.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(p) = guard.as_mut().filter(|p| p.relay_session_id.as_deref() == Some(session)) {
        p.relay_revoked.insert(device, true);
        if let Ok(devs) = serde_json::from_value::<Vec<PairedDeviceInfo>>(body["devices"].clone()) {
            p.set_relay_devices(devs);
        }
    }
}

/// A client for the relay at `url`: it trusts what the rest of Mini trusts of a Portal (`MINI_PORTAL_CA_FILE`), and goes through the
/// network's proxy unless the relay is given by its address.
fn relay_agent(url: &str, limit: Duration) -> ureq::Agent {
    // A relay given by its address is on this computer or in the same building: a company's proxy leads out of there.
    let here = reqwest::Url::parse(url).is_ok_and(|u| u.host_str().is_some_and(|h| h == "localhost" || h.trim_matches(['[', ']']).parse::<std::net::IpAddr>().is_ok()));
    let mut config = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(limit));
    if here {
        config = config.proxy(None);
    }
    let config = config.build();
    crate::portal::agent_with(config.clone()).unwrap_or_else(|e| {
        tracing::warn!(error = %e.message, "the relay is asked without the Portal's own certificates");
        config.into()
    })
}

// ------------------------------------------------------------------ HTTP Handlers

async fn http_put_shell_state(
    State(s): State<S>,
    c: Caller,
    JsonBody(mut payload): JsonBody<ShellMirror>,
) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let now = now_ms();
    payload.updated_at = Some(now);
    if let Some(sid) = c.relay_session {
        let mut guard = s
            .remote
            .relay_shells
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if guard.len() >= 32 && !guard.contains_key(&sid) {
            if let Some(oldest) = guard
                .iter()
                .min_by_key(|(_, v)| v.mirror.updated_at.unwrap_or(0))
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest);
            }
        }
        match guard.get_mut(&sid) {
            Some(entry) => {
                if let Some(f) = payload.follow_host_apps {
                    entry.follow_host_apps = f;
                }
                entry.mirror = payload;
            }
            None => {
                let follow = payload.follow_host_apps.unwrap_or(false);
                guard.insert(
                    sid,
                    RelayShellEntry {
                        mirror: payload,
                        follow_host_apps: follow,
                    },
                );
            }
        }
    } else {
        let new_active = payload.active_app_id.clone();
        let prev_active = {
            let mut guard = s.remote.shell.lock().unwrap_or_else(|e| e.into_inner());
            let prev = guard.as_ref().and_then(|m| m.active_app_id.clone());
            *guard = Some(payload);
            prev
        };
        if let Some(app_id) = new_active
            .filter(|a| !a.is_empty() && a != "core" && a != REMOTE_APP_ID)
            .filter(|a| prev_active.as_deref() != Some(a.as_str()))
        {
            let followers: Vec<String> = s
                .remote
                .relay_shells
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .iter()
                .filter(|(_, r)| r.follow_host_apps)
                .map(|(k, _)| k.clone())
                .collect();
            for sid in followers {
                s.emit(Event::new(
                    "remote.command",
                    json!({
                        "op": "focus_app",
                        "appId": app_id,
                        "openIfClosed": true,
                        "targetRelaySession": sid,
                    }),
                ));
            }
        }
    }
    broadcast_remote_update(&s, "shell");
    Ok(Json(json!({ "ok": true })))
}

/// A shell going away (`pagehide`) drops its mirror so phones fall back to the host's own view of open apps instead of
/// showing the gone shell's views and activities as live.
async fn http_delete_shell_state(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    match c.relay_session {
        Some(sid) => s.remote.remove_relay_session(&sid),
        None => {
            s.remote
                .shell
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take();
        }
    }
    broadcast_remote_update(&s, "shell");
    Ok(Json(json!({ "ok": true })))
}

async fn http_get_state(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    require_remote_caller(&s, &c)?;
    Ok(Json(build_snapshot_for(&s, c.relay_session.as_deref())?))
}

async fn http_post_act(
    State(s): State<S>,
    c: Caller,
    JsonBody(cmd): JsonBody<Value>,
) -> ApiResult<Json<Value>> {
    require_remote_caller(&s, &c)?;
    let from_cli = c.kind == mini_store::TokenKind::Cli;
    let out = execute_remote_command_for(&s, cmd, false, c.relay_session.as_deref(), from_cli).await?;
    Ok(Json(out))
}

async fn http_get_pairing(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    require_remote_caller(&s, &c)?;
    Ok(Json(build_pairing_status(&s).await))
}

async fn stop_existing_pairing(state: &S) {
    let old = {
        let mut active = state
            .remote
            .pairing
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        state
            .remote
            .pairing_generation
            .fetch_add(1, Ordering::SeqCst);
        active.take()
    };
    if let Some(old) = old {
        end_phone_streams(state, &old);
        close_pairing(old).await;
    }
}

// Commit a prepared session only while its start is still current. Network I/O stays outside the lock.
async fn activate_pairing(state: &S, generation: u64, next: ActivePairing) -> ApiResult<()> {
    let (retired, cancelled) = {
        let mut active = state
            .remote
            .pairing
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if state.remote.pairing_generation.load(Ordering::SeqCst) == generation {
            (active.replace(next), false)
        } else {
            (Some(next), true)
        }
    };
    if let Some(retired) = retired {
        if !cancelled {
            end_phone_streams(state, &retired);
        }
        close_pairing(retired).await;
    }
    if cancelled {
        return Err(err(
            ErrorCode::Conflict,
            "This pairing request was cancelled.",
        ));
    }
    Ok(())
}

/// The pairing `p` ended: its phones' event streams say "stopped" now rather than at their next keepalive.
fn end_phone_streams(state: &S, p: &ActivePairing) {
    if !p.direct_devices.is_empty() {
        let _ = state
            .remote
            .sse_tx
            .send(format!("__close__:{}", p.session_id));
    }
}

async fn close_pairing(p: ActivePairing) {
    let _ = p.stop_tx.send(true);
    if let (Some(rurl), Some(rsid), Some(rsec)) =
        (p.relay_url, p.relay_session_id, p.relay_host_secret)
    {
        let _ = tokio::task::spawn_blocking(move || {
            let agent = relay_agent(&rurl, Duration::from_secs(4));
            let _ = agent
                .delete(&format!(
                    "{}/portal/v1/relay/sessions/{}",
                    rurl.trim_end_matches('/'),
                    rsid
                ))
                .header("x-relay-host-secret", &rsec)
                .call();
        })
        .await;
    }
}

/// What a phone on a direct link may ask for: its own session's routes (each checks the session and its token) and
/// the kit's shared stylesheet and fonts, which Remote's page links by absolute path (`/shared/v1/kit.css`) like every
/// app page. Those are the same public, static files for everyone; without them the phone's page has no styles.
fn direct_router(state: S) -> Router {
    Router::new()
        .route("/shared/v1/fonts/{name}", get(crate::assets::shared_font))
        .route(crate::assets::SHARED_KIT_CSS, get(crate::assets::shared_kit_stylesheet))
        .route(
            "/api/v1/remote/client/{session}/pair",
            post(http_direct_pair),
        )
        .route(
            "/api/v1/remote/client/{session}/state",
            get(http_direct_state),
        )
        .route(
            "/api/v1/remote/client/{session}/command",
            post(http_direct_command),
        )
        .route(
            "/api/v1/remote/client/{session}/events",
            get(http_direct_events),
        )
        .route("/api/v1/remote/client/{session}/terminal/attach", post(pty::http_attach))
        .route("/api/v1/remote/client/{session}/terminal/{attach}", delete(pty::http_cancel))
        .route("/api/v1/remote/client/{session}/terminal/{attach}/stream", get(pty::http_stream))
        .route("/api/v1/remote/client/{session}/terminal/{attach}/input", post(pty::http_input))
        .route("/remote/{session}", get(http_direct_ui_index))
        .route("/remote/{session}/", get(http_direct_ui_index))
        .route("/remote/{session}/{*path}", get(http_direct_ui_path))
        .layer(axum::middleware::from_fn(crate::assets::gzip_middleware))
        .with_state(state)
}

// Only token-protected phone routes are exposed on the LAN; shell and management APIs remain loopback-only.
async fn start_direct_listener(state: S, mut stop: watch::Receiver<bool>) -> Result<u16, ApiError> {
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", 0))
        .await
        .map_err(|e| {
            err(
                ErrorCode::Internal,
                format!("Could not open the direct pairing listener: {e}"),
            )
        })?;
    let port = listener
        .local_addr()
        .map_err(|e| err(ErrorCode::Internal, e.to_string()))?
        .port();
    let app = direct_router(state);
    tokio::spawn(async move {
        let result = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = stop.changed().await;
            })
            .await;
        if let Err(error) = result {
            tracing::warn!(%error,"Direct remote listener stopped");
        }
    });
    Ok(port)
}
async fn http_start_pairing(
    State(s): State<S>,
    c: Caller,
    JsonBody(req): JsonBody<StartPairingBody>,
) -> ApiResult<Json<Value>> {
    require_remote_caller(&s, &c)?;
    let scope = req.scope.clone().unwrap_or_else(|| "full".into());
    if !matches!(
        scope.as_str(),
        "full" | "read_only" | "approvals_only" | "selected_apps"
    ) {
        return Err(err(ErrorCode::InvalidInput, "Choose a valid access scope."));
    }
    if scope == "selected_apps" && req.selected_apps.is_empty() {
        return Err(err(ErrorCode::InvalidInput, "Select at least one app."));
    }
    let device_ttl_ms = req.device_ttl_minutes.unwrap_or(240).clamp(5, 1440) * 60_000;

    let mode = match req.mode.as_deref().unwrap_or("relay") {
        "direct" => "direct",
        "relay" => "relay",
        _ => {
            return Err(err(
                ErrorCode::InvalidInput,
                "mode must be relay or direct.",
            ))
        }
    };
    let public_host_url = req
        .public_host_url
        .as_deref()
        .filter(|u| !u.trim().is_empty())
        .map(|url| {
            phone_base_url(url).ok_or_else(|| {
                err(
                    ErrorCode::InvalidInput,
                    "Enter a direct address the phone can reach.",
                )
            })
        })
        .transpose()?;
    let relay_url = if mode == "relay" {
        Some(pairing_portal(&s, &req)?)
    } else {
        if public_host_url.is_none() && remote_access::lan_ipv4().is_empty() {
            return Err(err(ErrorCode::InvalidInput, "Connect this computer to the same network as the phone, or use a reachable portal."));
        }
        None
    };
    let generation = s
        .remote
        .pairing_generation
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1);
    let ttl_mins = req
        .ttl_minutes
        .unwrap_or(DEFAULT_PAIR_TTL_MINUTES)
        .clamp(2, 1440);
    let now = now_ms();
    let pair_expires_at = now + ttl_mins * 60_000;
    let pair_code = generate_pair_code();
    let pair_code_hash = sha256_hex(normalise_pair_code(&pair_code).as_bytes());
    let assets = load_remote_ui_assets(&s);
    let snapshot = remote_access::snapshot(build_snapshot(&s)?, &scope, &req.selected_apps);
    let (stop_tx, stop_rx) = watch::channel(false);
    // The relay needs no port open here: only a direct link, or a direct address given beside the relay, does.
    let direct_port = if relay_url.is_none() || public_host_url.is_some() {
        Some(start_direct_listener(s.clone(), stop_rx.clone()).await?)
    } else {
        None
    };

    let Some(resolved_relay_url) = relay_url else {
        let session_id = random_hex("rs", 16);
        activate_pairing(
            &s,
            generation,
            ActivePairing {
                mode: "direct".into(),
                session_id,
                pair_code,
                pair_code_hash,
                pair_expires_at,
                failed_direct_pairs: 0,
                scope,
                selected_apps: req.selected_apps,
                device_ttl_ms,
                direct_port,
                public_host_url,
                relay_url: None,
                relay_session_id: None,
                relay_host_secret: None,
                relay_connected: false,
                relay_error: None,
                relay_devices: Vec::new(),
            relay_revoked: HashMap::new(),
                direct_devices: Vec::new(),
                assets,
                stop_tx,
            },
        )
        .await?;
        broadcast_remote_update(&s, "pairing");
        return Ok(Json(build_pairing_status(&s).await));
    };

    let mut relay_assets = Map::new();
    for (k, v) in &assets {
        relay_assets.insert(
            k.clone(),
            json!({
                "contentType": v.content_type.as_ref(),
                "base64": base64::engine::general_purpose::STANDARD.encode(&v.bytes),
            }),
        );
    }

    let create_url = format!("{resolved_relay_url}/portal/v1/relay/sessions");
    let bearer = portal_bearer_for_url(&s, &resolved_relay_url);
    let payload = json!({
        "scope": scope,
        "selectedApps": req.selected_apps,
        "ttlMs": device_ttl_ms,
        "assets": relay_assets,
        "snapshot": snapshot,
        "pairCodeHash": pair_code_hash,
        "pairExpiresAt": pair_expires_at,
    });

    let created = tokio::task::spawn_blocking(move || {
        let agent = relay_agent(&create_url, Duration::from_secs(10));
        let mut req_b = agent.post(&create_url);
        if let Some(tok) = bearer {
            req_b = req_b.header("authorization", &format!("Bearer {tok}"));
        }
        let mut resp = req_b.send_json(payload).map_err(|e| {
            MiniError::new(
                ErrorCode::UpstreamError,
                format!("Could not reach relay server: {e}"),
            )
        })?;
        let status = resp.status().as_u16();
        let body: Value = resp.body_mut().read_json().unwrap_or_else(|_| json!({}));
        if !(200..=299).contains(&status) {
            let msg = body["error"]["message"]
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| format!("Relay server answered {status}."));
            return Err(MiniError::new(ErrorCode::UpstreamError, msg));
        }
        Ok(body)
    })
    .await
    .map_err(|e| err(ErrorCode::Internal, e.to_string()))?
    .map_err(ApiError)?;

    let relay_sid = created["sessionId"]
        .as_str()
        .ok_or_else(|| {
            err(
                ErrorCode::UpstreamError,
                "Relay server returned no sessionId.",
            )
        })?
        .to_string();
    let relay_secret = created["hostSecret"]
        .as_str()
        .ok_or_else(|| {
            err(
                ErrorCode::UpstreamError,
                "Relay server returned no hostSecret.",
            )
        })?
        .to_string();

    activate_pairing(
        &s,
        generation,
        ActivePairing {
            mode: "relay".into(),
            session_id: relay_sid.clone(),
            pair_code,
            pair_code_hash,
            pair_expires_at,
            failed_direct_pairs: 0,
            scope,
            selected_apps: req.selected_apps,
            device_ttl_ms,
            direct_port,
            public_host_url,
            relay_url: Some(resolved_relay_url.clone()),
            relay_session_id: Some(relay_sid.clone()),
            relay_host_secret: Some(relay_secret.clone()),
            relay_connected: true,
            relay_error: None,
            relay_devices: Vec::new(),
            relay_revoked: HashMap::new(),
            direct_devices: Vec::new(),
            assets,
            stop_tx,
        },
    )
    .await?;

    spawn_relay_pump(
        s.clone(),
        resolved_relay_url,
        relay_sid,
        relay_secret,
        stop_rx,
    );
    broadcast_remote_update(&s, "pairing");
    Ok(Json(build_pairing_status(&s).await))
}

async fn http_rotate_pairing(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    require_remote_caller(&s, &c)?;
    let new_code = generate_pair_code();
    let new_hash = sha256_hex(normalise_pair_code(&new_code).as_bytes());
    let new_exp = now_ms() + DEFAULT_PAIR_TTL_MINUTES * 60_000;

    let relay_info = {
        let guard = s.remote.pairing.lock().unwrap_or_else(|e| e.into_inner());
        let p = guard
            .as_ref()
            .ok_or_else(|| err(ErrorCode::Conflict, "No remote pairing session is active."))?;
        p.relay_url
            .clone()
            .zip(p.relay_session_id.clone())
            .zip(p.relay_host_secret.clone())
    };

    // The relay first: a code that it did not take would pair nothing, and the one before would go on working.
    let session = relay_info.as_ref().map(|((_, sid), _)| sid.clone());
    let mut relay_error = None;
    if let Some(((rurl, rsid), rsec)) = relay_info {
        let hash = new_hash.clone();
        let took = tokio::task::spawn_blocking(move || {
            let agent = relay_agent(&rurl, Duration::from_secs(6));
            let answer = agent
                .put(&format!(
                    "{}/portal/v1/relay/sessions/{}/pair-code",
                    rurl.trim_end_matches('/'),
                    rsid
                ))
                .header("x-relay-host-secret", &rsec)
                .send_json(json!({
                    "pairCodeHash": hash,
                    "pairExpiresAt": new_exp,
                }));
            answer.map_or(0, |r| r.status().as_u16())
        })
        .await
        .unwrap_or(0);
        if !(200..=299).contains(&took) {
            // A phone nearby pairs with this computer itself, and a relay that forgot the pairing takes no code any more: there the old
            // one has to be replaceable all the same.
            let direct = s.remote.pairing.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|p| p.direct_port.is_some());
            if !direct && !relay_status_is_terminal(took) {
                return Err(err(ErrorCode::UpstreamError, "The team server did not take the new code, so the code stays as it was. Try again in a moment."));
            }
            relay_error = Some("The team server did not take the new code. It works only near this computer.".to_string());
        }
    }
    {
        let mut guard = s.remote.pairing.lock().unwrap_or_else(|e| e.into_inner());
        let p = guard
            .as_mut()
            .filter(|p| p.relay_session_id == session)
            .ok_or_else(|| err(ErrorCode::Conflict, "No remote pairing session is active."))?;
        p.pair_code = new_code;
        p.pair_code_hash = new_hash;
        p.pair_expires_at = new_exp;
        p.failed_direct_pairs = 0;
        if relay_error.is_some() {
            p.relay_error = relay_error;
        }
    }

    broadcast_remote_update(&s, "pairing");
    Ok(Json(build_pairing_status(&s).await))
}

async fn http_revoke_device(
    State(s): State<S>,
    c: Caller,
    Path(device_id): Path<String>,
) -> ApiResult<Json<Value>> {
    require_remote_caller(&s, &c)?;
    let relay_info = {
        let mut guard = s.remote.pairing.lock().unwrap_or_else(|e| e.into_inner());
        let p = guard
            .as_mut()
            .ok_or_else(|| err(ErrorCode::NotFound, "No remote pairing session is active."))?;
        p.direct_devices.retain(|d| d.info.id != device_id);
        if p.relay_devices.iter().any(|d| d.id == device_id) {
            p.relay_revoked.insert(device_id.clone(), false);
        }
        p.relay_devices.retain(|d| d.id != device_id);
        p.relay_url
            .clone()
            .zip(p.relay_session_id.clone())
            .zip(p.relay_host_secret.clone())
    };
    let _ = s.remote.sse_tx.send(format!("__revoke__:{device_id}"));
    s.emit(hand_ended_event());

    if let Some(((rurl, rsid), rsec)) = relay_info {
        tell_relay_revoked(&s, &relay_agent(&rurl, Duration::from_secs(6)), &rurl, &rsid, &rsec, device_id).await;
    }

    broadcast_remote_update(&s, "pairing");
    Ok(Json(build_pairing_status(&s).await))
}

async fn http_stop_pairing(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    require_remote_caller(&s, &c)?;
    let _ = s.remote.sse_tx.send("__close__".into());
    stop_existing_pairing(&s).await;
    s.emit(hand_ended_event());
    broadcast_remote_update(&s, "pairing");
    Ok(Json(build_pairing_status(&s).await))
}

// ------------------------------------------------------------------ Direct Mobile Client Endpoints

fn verify_direct_client(
    state: &S,
    session_id: &str,
    headers: &HeaderMap,
    query: Option<&HashMap<String, String>>,
) -> Result<(String, String), ApiError> {
    let raw = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| {
            v.strip_prefix("Bearer ")
                .or_else(|| v.strip_prefix("bearer "))
        })
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .or_else(|| {
            query
                .and_then(|q| q.get("token"))
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .ok_or_else(|| err(ErrorCode::Unauthenticated, "Pair this device to continue."))?;

    let token_hash = sha256_hex(raw.as_bytes());
    let now = now_ms();
    let mut guard = state
        .remote
        .pairing
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let p = guard
        .as_mut()
        .filter(|p| p.session_id == session_id)
        .ok_or_else(|| err(ErrorCode::NotFound, "This remote session is not active."))?;
    p.direct_devices.retain(|d| d.expires_at > now);
    for dev in &mut p.direct_devices {
        if ct_eq(dev.token_hash.as_bytes(), token_hash.as_bytes()) {
            dev.info.last_seen_at = now;
            return Ok((dev.info.id.clone(), token_hash));
        }
    }
    Err(err(
        ErrorCode::Unauthenticated,
        "This paired device was disconnected or expired.",
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DirectPairBody {
    code: String,
    device_name: Option<String>,
}

async fn http_direct_pair(
    State(s): State<S>,
    Path(session_id): Path<String>,
    JsonBody(body): JsonBody<DirectPairBody>,
) -> ApiResult<Json<Value>> {
    let code = normalise_pair_code(&body.code);
    if code.is_empty() || code.len() > 128 {
        return Err(err(ErrorCode::InvalidInput, "Enter a valid pairing code."));
    }
    let given_hash = sha256_hex(code.as_bytes());
    let now = now_ms();
    let device_name = body
        .device_name
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .unwrap_or("Mobile Remote")
        .chars()
        .take(64)
        .collect::<String>();

    let (client_token, device_id, expires_at) = {
        let mut guard = s.remote.pairing.lock().unwrap_or_else(|e| e.into_inner());
        let p = guard
            .as_mut()
            .filter(|p| p.session_id == session_id)
            .ok_or_else(|| err(ErrorCode::NotFound, "This remote session is not active."))?;
        if p.failed_direct_pairs >= MAX_FAILED_DIRECT_PAIRS {
            return Err(err(
                ErrorCode::Conflict,
                "Too many failed pairing attempts. Rotate the pairing code on your desktop.",
            ));
        }
        if now >= p.pair_expires_at {
            return Err(err(
                ErrorCode::RequestExpired,
                "This pairing code has expired. Rotate the code on your desktop.",
            ));
        }
        if !ct_eq(given_hash.as_bytes(), p.pair_code_hash.as_bytes()) {
            p.failed_direct_pairs += 1;
            return Err(forbidden("That pairing code is not right."));
        }
        p.direct_devices.retain(|d| d.expires_at > now);
        if p.direct_devices.len() >= 16 {
            return Err(err(
                ErrorCode::Conflict,
                "Device limit reached. Disconnect a device first.",
            ));
        }
        let client_token = random_hex("rct", 24);
        let device_id = random_hex("rd", 12);
        let expires_at = now + p.device_ttl_ms;
        p.direct_devices.push(DirectDevice {
            expires_at,
            info: PairedDeviceInfo {
                id: device_id.clone(),
                name: device_name,
                paired_at: now,
                last_seen_at: now,
                via: "direct".into(),
            },
            token_hash: sha256_hex(client_token.as_bytes()),
        });
        (client_token, device_id, expires_at)
    };

    let snapshot = direct_snapshot(&s)?;
    broadcast_remote_update(&s, "device_paired");
    Ok(Json(json!({
        "clientToken": client_token,
        "deviceId": device_id,
        "sessionId": session_id,
        "expiresAt": expires_at,
        "snapshot": snapshot,
    })))
}

/// The longest the relay goes without a snapshot from this host while paired (phones show "reconnecting" after 30 s).
const RELAY_HEARTBEAT: Duration = Duration::from_secs(20);

/// How long a phone's event stream may stay quiet before a keepalive comment goes out.
const DIRECT_KEEPALIVE: Duration = Duration::from_secs(25);

fn direct_snapshot(state: &S) -> Result<Value, ApiError> {
    let snapshot = build_snapshot(state)?;
    let guard = state
        .remote
        .pairing
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let Some(p) = guard.as_ref() else {
        return Err(forbidden("This pairing has ended."));
    };
    Ok(remote_access::snapshot(
        snapshot,
        &p.scope,
        &p.selected_apps,
    ))
}
async fn http_direct_state(
    State(s): State<S>,
    Path(session_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let (device_id, _) = verify_direct_client(&s, &session_id, &headers, None)?;
    let snapshot = direct_snapshot(&s)?;
    Ok(Json(json!({
        "snapshot": snapshot,
        "deviceId": device_id,
        "sessionId": session_id,
        "connected": true,
    })))
}

async fn http_direct_command(
    State(s): State<S>,
    Path(session_id): Path<String>,
    headers: HeaderMap,
    JsonBody(cmd): JsonBody<Value>,
) -> ApiResult<Json<Value>> {
    let _ = verify_direct_client(&s, &session_id, &headers, None)?;
    let out = execute_remote_command(&s, cmd, true).await?;
    Ok(Json(out))
}

/// Whether a phone still holds access: `Ok(expires_at)` while it does, otherwise why it lost it, in the phone's terms:
/// sharing ended on the computer (`"stopped"`), this phone was removed (`"revoked"`), or its own access timed out
/// (`"expired"`).
fn device_standing(state: &S, session_id: &str, token_hash: &str) -> Result<i64, &'static str> {
    let guard = state.remote.pairing.lock().unwrap_or_else(|e| e.into_inner());
    let p = guard.as_ref().filter(|p| p.session_id == session_id).ok_or("stopped")?;
    let d = p
        .direct_devices
        .iter()
        .find(|d| ct_eq(d.token_hash.as_bytes(), token_hash.as_bytes()))
        .ok_or("revoked")?;
    if d.expires_at <= now_ms() {
        return Err("expired");
    }
    Ok(d.expires_at)
}

async fn http_direct_events(
    State(s): State<S>,
    Path(session_id): Path<String>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Response> {
    let (device_id, token_hash) = verify_direct_client(&s, &session_id, &headers, Some(&query))?;
    // Listening starts before the first snapshot is built, and no other is built meanwhile: nothing is missed or comes twice.
    let (mut rx, initial) = {
        let _in_order = s
            .remote
            .phone_order
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        (s.remote.sse_tx.subscribe(), direct_snapshot(&s)?)
    };
    // What this phone was last sent: a snapshot that matches it is skipped.
    let mut sent_digest = snapshot_digest(&initial);
    let initial = serde_json::to_string(&initial).unwrap_or_else(|_| "{}".into());
    let s2 = s.clone();
    let sid2 = session_id.clone();

    let (tx, out_rx) = tokio::sync::mpsc::channel::<axum::body::Bytes>(32);
    tokio::spawn(async move {
        if tx
            .send(axum::body::Bytes::from(format!(
                "event: snapshot\ndata: {initial}\n\n"
            )))
            .await
            .is_err()
        {
            return;
        }
        // A comment line goes out only after `DIRECT_KEEPALIVE` without any other frame, for intermediaries that close
        // quiet connections. The phone's own expiry is met at its time, and stop and revoke arrive on `rx`.
        let mut last_sent = tokio::time::Instant::now();
        loop {
            // Why the phone lost access, in the phone's terms: sharing ended on the computer ("stopped"), this phone
            // was removed ("revoked"), or its own access timed out ("expired"). `None` means it is still paired, until
            // `expires_at`.
            let (ended, expires_at): (Option<&'static [u8]>, i64) = match device_standing(&s2, &sid2, &token_hash) {
                Ok(expires_at) => (None, expires_at),
                Err("stopped") => (Some(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"stopped\"}\n\n"), 0),
                Err("expired") => (Some(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"expired\"}\n\n"), 0),
                Err(_) => (Some(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"revoked\"}\n\n"), 0),
            };
            if let Some(event) = ended {
                let _ = tx.send(axum::body::Bytes::from_static(event)).await;
                break;
            }
            let keepalive_at = last_sent + DIRECT_KEEPALIVE;
            let expiry_at = tokio::time::Instant::now()
                .checked_add(Duration::from_millis((expires_at - now_ms()).max(0) as u64))
                .unwrap_or(keepalive_at);
            tokio::select! {
                _ = tx.closed() => break,
                _ = tokio::time::sleep_until(keepalive_at.min(expiry_at)) => {
                    #[cfg(test)]
                    probe::wake();
                    // Expiry is checked at the top of the loop; only a quiet stream needs the comment.
                    if tokio::time::Instant::now() >= keepalive_at {
                        if tx.send(axum::body::Bytes::from_static(b": keepalive\n\n")).await.is_err() {
                            break;
                        }
                        last_sent = tokio::time::Instant::now();
                    }
                }
                msg = rx.recv() => {
                    let text = match msg {
                        Ok(m) if m == "__close__" || m.strip_prefix("__close__:") == Some(sid2.as_str()) => {
                            let _ = tx.send(axum::body::Bytes::from_static(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"stopped\"}\n\n")).await;
                            break;
                        }
                        Ok(m) if m.starts_with("__revoke__:") || m.starts_with("__close__:") => {
                            if m.strip_prefix("__revoke__:").is_some_and(|r| r == device_id) {
                                let _ = tx.send(axum::body::Bytes::from_static(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"revoked\"}\n\n")).await;
                                break;
                            }
                            continue;
                        }
                        // The scoped snapshot built once for every phone (see `broadcast_remote_update`).
                        Ok(m) if m.starts_with(SNAPSHOT_PREFIX) => {
                            let valid = s2.remote.pairing.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|p| {
                                p.session_id == sid2 && p.direct_devices.iter().any(|d| d.expires_at > now_ms() && ct_eq(d.token_hash.as_bytes(), token_hash.as_bytes()))
                            });
                            if !valid {
                                let _ = tx.send(axum::body::Bytes::from_static(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"revoked\"}\n\n")).await;
                                break;
                            }
                            let rest = &m[SNAPSHOT_PREFIX.len()..];
                            match rest.get(..16).and_then(|d| u64::from_str_radix(d, 16).ok()).zip(rest.get(17..)) {
                                Some((digest, text)) => (digest, text.to_string()),
                                None => continue,
                            }
                        }
                        // Missed messages, possibly snapshots: send a fresh one.
                        Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => match direct_snapshot(&s2) {
                            Ok(snap) => (snapshot_digest(&snap), snap.to_string()),
                            Err(_) => continue,
                        },
                        Err(broadcast::error::RecvError::Closed) => break,
                    };
                    let (digest, text) = text;
                    if digest == sent_digest {
                        continue;
                    }
                    sent_digest = digest;
                    if tx.send(axum::body::Bytes::from(format!("event: snapshot\ndata: {text}\n\n"))).await.is_err() {
                        break;
                    }
                    last_sent = tokio::time::Instant::now();
                }
            }
        }
    });

    let stream = futures_util::stream::unfold(out_rx, |mut r| async move {
        r.recv().await.map(|b| (Ok::<_, Infallible>(b), r))
    })
    .boxed();

    Ok(Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream")
        .header(header::CACHE_CONTROL, "no-cache")
        .header("x-accel-buffering", "no")
        .body(Body::from_stream(stream))
        .unwrap())
}

fn serve_direct_asset(state: &S, headers: &HeaderMap, session_id: &str, rel_path: &str) -> Response {
    let path = if rel_path.is_empty() || rel_path == "/" {
        "index.html"
    } else {
        rel_path.trim_start_matches('/')
    };
    let asset = {
        let guard = state
            .remote
            .pairing
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let Some(p) = guard.as_ref().filter(|p| p.session_id == session_id) else {
            return err(ErrorCode::NotFound, "This remote session is not active.").into_response();
        };
        p.assets.get(path).cloned()
    };
    let Some(asset) = asset else {
        return err(ErrorCode::NotFound, "No such remote asset.").into_response();
    };
    if path == "index.html" {
        let html = String::from_utf8_lossy(&asset.bytes);
        let api_base = format!("/api/v1/remote/client/{session_id}");
        let body = inject_bootstrap_html(&html, session_id, &api_base, "direct");
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-store")
            .header("x-content-type-options", "nosniff")
            .header(
                "content-security-policy",
                "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'",
            )
            .body(Body::from(body))
            .unwrap();
    }
    let cache = if path.starts_with("assets/") {
        "private, max-age=31536000, immutable"
    } else {
        "private, max-age=300"
    };
    if headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == asset.etag.as_ref() || t.trim() == "*"))
    {
        return Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(header::ETAG, asset.etag.as_ref())
            .header(header::CACHE_CONTROL, cache)
            .header(header::VARY, "accept-encoding")
            .body(Body::empty())
            .unwrap();
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, asset.content_type.as_ref())
        .header(header::ETAG, asset.etag.as_ref())
        .header(header::CACHE_CONTROL, cache)
        .header(header::VARY, "accept-encoding")
        .header("x-content-type-options", "nosniff")
        .body(Body::from(asset.bytes))
        .unwrap()
}

async fn http_direct_ui_index(State(s): State<S>, headers: HeaderMap, Path(session_id): Path<String>) -> Response {
    serve_direct_asset(&s, &headers, &session_id, "index.html")
}

async fn http_direct_ui_path(
    State(s): State<S>,
    headers: HeaderMap,
    Path((session_id, path)): Path<(String, String)>,
) -> Response {
    serve_direct_asset(&s, &headers, &session_id, &path)
}

// ------------------------------------------------------------------ Event Watcher & Router

pub const AGENT_APP_ID: &str = "dev.mini.agent";
/// The `app.event` name Remote uses to tell open Agent views about a prompt it sent (see `apps/agent` controller).
pub const AGENT_REMOTE_PROMPT_EVENT: &str = "agent.remote.prompt";

/// Agent actions that start or continue a chat from Remote: an open Agent view should follow them live.
fn is_agent_prompt_action(action: &str) -> bool {
    matches!(action, "agent.ask.v1" | "agent.chat.new.v1")
}

/// Emit `app.event {name: "agent.remote.prompt", data}` to the Agent app's views only (the same event an app may send
/// itself), so an open Agent view syncs immediately instead of on its next focus or poll.
fn notify_agent_remote_prompt(
    state: &S,
    phase: &str,
    action: &str,
    conversation: Option<&Value>,
    run: Option<&Value>,
    follow: Option<bool>,
) {
    let mut data = Map::new();
    data.insert("phase".into(), json!(phase));
    data.insert("action".into(), json!(action));
    data.insert("source".into(), json!("remote"));
    data.insert("at".into(), json!(now_ms()));
    if let Some(f) = follow {
        data.insert("follow".into(), json!(f));
    }
    if let Some(c) = conversation.filter(|c| c.as_str().is_some_and(|s| !s.is_empty())) {
        data.insert("conversationId".into(), c.clone());
    }
    if let Some(r) = run.filter(|r| r.as_str().is_some_and(|s| !s.is_empty())) {
        data.insert("runId".into(), r.clone());
    }
    state.emit(
        Event::new(
            "app.event",
            json!({ "name": AGENT_REMOTE_PROMPT_EVENT, "data": Value::Object(data) }),
        )
        .for_app(AGENT_APP_ID),
    );
}

/// The paired phone is gone (a device revoked, or sharing stopped): the desktop shell takes its second cursor away at once
/// (Labs, Phone as a remote hand). It carries no params and opens nothing; the shell ignores it with the lab off.
pub(crate) fn hand_ended_event() -> Event {
    Event::new(
        "remote.command",
        json!({
            "op": "focus_app",
            "appId": "core",
            "viewId": "remotehand",
            "openIfClosed": false,
            "via": "host",
        }),
    )
}

/// `remote.state`: the hint the Remote app refetches on, scoped to it (the shell and Remote's own tokens see it).
pub(crate) fn remote_state_event(reason: &str) -> Event {
    Event::new("remote.state", json!({ "reason": reason, "at": now_ms() })).for_app(REMOTE_APP_ID)
}

pub(crate) fn broadcast_remote_update(state: &S, reason: &str) {
    if state.remote.state_readers() != 0 {
        state.emit(remote_state_event(reason));
    }
    state.remote.notify_changed();
    if state.remote.sse_tx.receiver_count() > 0 {
        // Built once, scoped to the pairing, for every phone. Each phone skips it if it says what that phone already has.
        let _in_order = state
            .remote
            .phone_order
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Ok(snap) = direct_snapshot(state) {
            let _ = state.remote.sse_tx.send(format!(
                "{SNAPSHOT_PREFIX}{:016x}:{snap}",
                snapshot_digest(&snap)
            ));
        }
    }
}

/// Prefix of an `sse_tx` message that carries a phone-scoped snapshot, as `__snapshot__:<16 hex digest>:<json>` (other
/// messages are `__close__`, `__close__:<session>` and `__revoke__:<device>`).
const SNAPSHOT_PREFIX: &str = "__snapshot__:";

/// A digest of a snapshot without its build time, to tell an unchanged snapshot from a new one.
fn snapshot_digest(snapshot: &Value) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    match snapshot {
        Value::Object(map) => {
            for (k, v) in map.iter().filter(|(k, _)| k.as_str() != "at") {
                k.hash(&mut h);
                v.to_string().hash(&mut h);
            }
        }
        other => other.to_string().hash(&mut h),
    }
    h.finish()
}

/// When each shell mirror (the host shell's and every relay shell's) stops counting as live, in epoch ms.
fn mirror_age_outs(state: &S) -> Vec<i64> {
    let host = state
        .remote
        .shell
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .and_then(|m| m.updated_at);
    let relays: Vec<i64> = state
        .remote
        .relay_shells
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .values()
        .filter_map(|r| r.mirror.updated_at)
        .collect();
    host.into_iter()
        .chain(relays)
        .map(|at| at.saturating_add(SHELL_MIRROR_STALE_MS))
        .collect()
}

pub fn spawn(state: S, mut stop_rx: watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut rx = state.events.subscribe();
        // A shell that dies without a word (a crashed webview, a killed tab) sends nothing more, so phones are told its
        // views are gone when its mirror ages out rather than at the next unrelated change.
        let mut aged_until = now_ms();
        loop {
            let now = now_ms();
            let age_outs = mirror_age_outs(&state);
            if age_outs.iter().any(|&t| t > aged_until && t <= now) {
                broadcast_remote_update(&state, "shell");
            }
            aged_until = now;
            let next_age_out = age_outs.into_iter().filter(|&t| t > now).min();
            let ev = tokio::select! {
                _ = stop_rx.changed() => break,
                _ = async {
                    match next_age_out {
                        Some(t) => tokio::time::sleep(Duration::from_millis((t - now) as u64)).await,
                        None => std::future::pending::<()>().await,
                    }
                } => continue,
                r = rx.recv() => r,
            };
            let should_emit = match ev {
                Ok(ev) => matches!(
                    ev.kind.as_str(),
                    "request.created"
                        | "request.decided"
                        | "sessions.changed"
                        | "apps.changed"
                        | "context.changed"
                        | "settings.changed"
                        // An app's own settings ride in the snapshot (the phone reads Remote's Labs switches from
                        // there), so a change reaches a paired phone now, not at its next resync.
                        | "app.settings"
                        | "running.changed"
                        | "schedule.fired"
                        | "schedule.paused"
                        | "island"
                        | "island.activity"
                        | "activity.appended"
                        | "widget.changed"
                ),
                Err(broadcast::error::RecvError::Lagged(_)) => true,
                Err(broadcast::error::RecvError::Closed) => break,
            };
            if !should_emit {
                continue;
            }
            // Coalesce rapid bursts within 60ms.
            tokio::time::sleep(Duration::from_millis(60)).await;
            while rx.try_recv().is_ok() {}
            broadcast_remote_update(&state, "host_event");
        }
        stop_existing_pairing(&state).await;
    });
}

pub fn router(state: S) -> Router {
    Router::new()
        .route(
            "/api/v1/remote/shell-state",
            put(http_put_shell_state).delete(http_delete_shell_state),
        )
        .route("/api/v1/remote/state", get(http_get_state))
        .route("/api/v1/remote/act", post(http_post_act))
        .route("/api/v1/remote/pairing", get(http_get_pairing))
        .route("/api/v1/remote/pairing/start", post(http_start_pairing))
        .route("/api/v1/remote/pairing/rotate", post(http_rotate_pairing))
        .route(
            "/api/v1/remote/pairing/devices/{device_id}",
            delete(http_revoke_device),
        )
        .route("/api/v1/remote/pairing/stop", post(http_stop_pairing))
        .route(
            "/api/v1/remote/client/{session}/pair",
            post(http_direct_pair),
        )
        .route(
            "/api/v1/remote/client/{session}/state",
            get(http_direct_state),
        )
        .route(
            "/api/v1/remote/client/{session}/events",
            get(http_direct_events),
        )
        .route(
            "/api/v1/remote/client/{session}/command",
            post(http_direct_command),
        )
        .route("/remote/{session}", get(http_direct_ui_index))
        .route("/remote/{session}/", get(http_direct_ui_index))
        .route("/remote/{session}/{*path}", get(http_direct_ui_path))
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_addresses_use_a_nonlocal_origin() {
        assert_eq!(
            phone_base_url("HTTPS://Team.Example:443/").as_deref(),
            Some("https://team.example")
        );
        for local in [
            "http://127.1",
            "http://0.0.0.0",
            "http://[::]",
            "http://[::1]",
            "http://[::ffff:127.0.0.2]",
            "http://server.localhost.",
            "https://user@team.example",
            "https://team.example/?test",
            "https:///team.example",
            "https://team.example/Mini/",
        ] {
            assert!(phone_base_url(local).is_none(), "{local}");
        }
    }

    fn link_fixture_app(dir: &std::path::Path, state: &S, id: &str, name: &str, caps: Vec<Value>) {
        let app = dir.join(id);
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(
            app.join("manifest.json"),
            json!({
                "schema": "mini.app/v1",
                "id": id,
                "name": name,
                "version": "1.0.0",
                "publisher": { "id": "mini", "name": "Mini" },
                "entry": { "ui": "index.html" },
                "views": [{ "id": "main", "title": name, "slots": ["pane", "dock"], "default": "pane" }],
                "capabilities": caps,
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(app.join("index.html"), "fixture").unwrap();
        crate::apps::dev_link(state, &app).unwrap();
    }

    /// The phone's page links the kit's stylesheet by absolute path, so the direct listener has to answer it (and
    /// its fonts), and still nothing of the shell or the management API.
    #[tokio::test]
    async fn the_direct_listener_serves_the_shared_kit_and_nothing_of_the_shell() {
        use tower::ServiceExt;
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host"))
            .memory_keystore()
            .write_runtime_file(false)
            .dev(true)
            .port(0)
            .capabilities(crate::default_capabilities())
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let state = host.state.clone();
        let get = |path: String| {
            let app = direct_router(state.clone());
            async move {
                app.oneshot(axum::http::Request::get(path).body(Body::empty()).unwrap())
                    .await
                    .unwrap()
            }
        };
        let css = get("/shared/v1/kit.css".into()).await;
        assert_eq!(css.status(), StatusCode::OK);
        assert!(css.headers()[header::CONTENT_TYPE].to_str().unwrap().starts_with("text/css"));
        let bytes = axum::body::to_bytes(css.into_body(), usize::MAX).await.unwrap();
        let text = String::from_utf8_lossy(&bytes);
        let font = text
            .split("url(\"/shared/v1/fonts/")
            .nth(1)
            .and_then(|rest| rest.split('"').next())
            .expect("the kit names a shared font");
        assert_eq!(get(format!("/shared/v1/fonts/{font}")).await.status(), StatusCode::OK);
        for closed in ["/", "/index.html", "/api/v1/apps", "/api/v1/settings/core", "/shared/v1/other.css"] {
            assert_eq!(get(closed.into()).await.status(), StatusCode::NOT_FOUND, "{closed}");
        }
        host.stop().await.unwrap();
    }

    #[tokio::test]
    async fn direct_devices_expire_and_restricted_pairing_rejects_writes() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host"))
            .memory_keystore()
            .write_runtime_file(false)
            .dev(true)
            .port(0)
            .capabilities(crate::default_capabilities())
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let caller = crate::auth::resolve(&host.state, &host.shell_token)
            .unwrap_or_else(|e| panic!("{}", e.0.message));
        let status = http_start_pairing(
            State(host.state.clone()),
            caller,
            JsonBody(StartPairingBody {
                mode: Some("direct".into()),
                scope: Some("read_only".into()),
                public_host_url: Some("http://phone-test.example".into()),
                device_ttl_minutes: Some(5),
                ..Default::default()
            }),
        )
        .await
        .unwrap_or_else(|e| panic!("{}", e.0.message))
        .0;
        let sid = status["sessionId"].as_str().unwrap().to_string();
        let pair = http_direct_pair(
            State(host.state.clone()),
            Path(sid.clone()),
            JsonBody(DirectPairBody {
                code: status["pairCode"].as_str().unwrap().into(),
                device_name: Some("Phone".into()),
            }),
        )
        .await
        .unwrap_or_else(|e| panic!("{}", e.0.message))
        .0;
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {}", pair["clientToken"].as_str().unwrap())
                .parse()
                .unwrap(),
        );
        assert!(verify_direct_client(&host.state, &sid, &headers, None).is_ok());
        assert_eq!(
            build_pairing_status(&host.state).await["devices"][0]["name"],
            "Phone"
        );
        let direct_port = host
            .state
            .remote
            .pairing
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .direct_port
            .unwrap();
        let client = reqwest::Client::new();
        assert_eq!(
            client
                .get(format!("http://127.0.0.1:{direct_port}/api/v1/apps"))
                .send()
                .await
                .unwrap()
                .status()
                .as_u16(),
            404
        );
        assert_eq!(
            client
                .get(format!(
                    "http://127.0.0.1:{direct_port}/api/v1/remote/client/{sid}/state"
                ))
                .headers(headers.clone())
                .send()
                .await
                .unwrap()
                .status()
                .as_u16(),
            200
        );
        let error =
            execute_remote_command(&host.state, json!({"op":"set_dnd","enabled":true}), true)
                .await
                .err()
                .unwrap();
        assert_eq!(error.0.code, ErrorCode::Forbidden);
        {
            let mut guard = host.state.remote.pairing.lock().unwrap();
            let active = guard.as_mut().unwrap();
            active.direct_devices[0].expires_at = now_ms();
            active.pair_expires_at = now_ms();
        }
        // Said as soon as it is so, without anything having asked for the phone first.
        assert_eq!(build_pairing_status(&host.state).await["devices"], json!([]));
        assert!(verify_direct_client(&host.state, &sid, &headers, None).is_err());
        let expired = http_direct_pair(
            State(host.state.clone()),
            Path(sid),
            JsonBody(DirectPairBody {
                code: status["pairCode"].as_str().unwrap().into(),
                device_name: None,
            }),
        )
        .await
        .err()
        .unwrap();
        assert_eq!(expired.0.code, ErrorCode::RequestExpired);
        host.stop().await.unwrap();
    }

    /// Labs, Phone as a remote hand: the shell moves the second cursor only on the host's own word that a paired phone
    /// sent the command, so that word must never be taken from the sender, and ending the pairing must say so at once.
    #[tokio::test]
    async fn only_the_host_says_a_command_came_from_a_paired_phone_and_when_pairing_ends() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host"))
            .memory_keystore()
            .write_runtime_file(false)
            .dev(true)
            .port(0)
            .capabilities(crate::default_capabilities())
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let caller = || {
            crate::auth::resolve(&host.state, &host.shell_token)
                .unwrap_or_else(|e| panic!("{}", e.0.message))
        };
        let _ = http_start_pairing(
            State(host.state.clone()),
            caller(),
            JsonBody(StartPairingBody {
                mode: Some("direct".into()),
                scope: Some("full".into()),
                public_host_url: Some("http://phone-test.example".into()),
                device_ttl_minutes: Some(5),
                ..Default::default()
            }),
        )
        .await
        .unwrap_or_else(|e| panic!("{}", e.0.message));
        let mut events_rx = host.state.events.subscribe();
        let hand = |via: Option<&str>| {
            let mut cmd = json!({
                "op": "focus_app", "appId": "core", "viewId": "remotehand", "openIfClosed": false,
                "params": { "hand": 1, "kind": "move", "pad": "p1", "seq": 1, "x": 0.5, "y": 0.5 },
            });
            if let Some(v) = via {
                cmd["via"] = json!(v);
            }
            cmd
        };
        let vias = |rx: &mut tokio::sync::broadcast::Receiver<std::sync::Arc<Event>>| {
            let mut out = Vec::new();
            while let Ok(ev) = rx.try_recv() {
                if ev.kind == "remote.command"
                    && ev.payload.get("viewId") == Some(&json!("remotehand"))
                {
                    out.push(ev.payload.get("via").cloned());
                }
            }
            out
        };

        // The Remote pane on this Mac (not a paired phone), even claiming to be one: no word from the host.
        execute_remote_command(&host.state, hand(Some("paired")), false)
            .await
            .unwrap_or_else(|e| panic!("{}", e.0.message));
        execute_remote_command(&host.state, hand(Some("host")), false)
            .await
            .unwrap_or_else(|e| panic!("{}", e.0.message));
        assert_eq!(vias(&mut events_rx), vec![None, None]);

        // A paired phone: the host says so, whatever the phone wrote there.
        execute_remote_command(&host.state, hand(None), true)
            .await
            .unwrap_or_else(|e| panic!("{}", e.0.message));
        execute_remote_command(&host.state, hand(Some("host")), true)
            .await
            .unwrap_or_else(|e| panic!("{}", e.0.message));
        assert_eq!(
            vias(&mut events_rx),
            vec![Some(json!("paired")), Some(json!("paired"))]
        );

        // What the command did not name is absent from the event, not null (the shell drops a command with a null).
        execute_remote_command(&host.state, hand(None), true)
            .await
            .unwrap_or_else(|e| panic!("{}", e.0.message));
        let mut seen = 0;
        while let Ok(ev) = events_rx.try_recv() {
            if ev.kind == "remote.command" {
                seen += 1;
                let fields = &ev.payload;
                assert!(fields.values().all(|v| !v.is_null()), "{fields:?}");
                assert!(!fields.contains_key("slot"));
            }
        }
        assert_eq!(seen, 1);

        // Sharing stopped: the shell is told at once, with nothing to open and no move to read.
        let _ = http_stop_pairing(State(host.state.clone()), caller())
            .await
            .unwrap_or_else(|e| panic!("{}", e.0.message));
        let mut ended = Vec::new();
        while let Ok(ev) = events_rx.try_recv() {
            if ev.kind == "remote.command" && ev.payload.get("viewId") == Some(&json!("remotehand"))
            {
                ended.push(ev.payload.clone());
            }
        }
        assert_eq!(ended.len(), 1);
        assert_eq!(ended[0].get("via"), Some(&json!("host")));
        assert_eq!(ended[0].get("openIfClosed"), Some(&json!(false)));
        assert!(ended[0].get("params").is_none());
        host.stop().await.unwrap();
    }

    #[tokio::test]
    async fn remote_agent_prompt_tells_open_agent_views_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host"))
            .memory_keystore()
            .write_runtime_file(false)
            .dev(true)
            .port(0)
            .capabilities(crate::default_capabilities())
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let mut events_rx = host.state.events.subscribe();
        let context = host.state.current_context().unwrap();
        // The agent app is not installed here: the turn fails, but the open Agent views still hear start and done.
        let _ = execute_remote_command(
            &host.state,
            json!({
                "op": "invoke_action",
                "action": "agent.ask.v1",
                "context": context,
                "input": { "prompt": "hi", "conversationId": "conv_1" },
                "follow": false
            }),
            false,
        )
        .await;
        let mut phases = Vec::new();
        while let Ok(ev) = events_rx.try_recv() {
            if ev.kind == "app.event" && ev.payload["name"] == json!(AGENT_REMOTE_PROMPT_EVENT) {
                assert_eq!(
                    ev.app_id.as_deref(),
                    Some(AGENT_APP_ID),
                    "only the Agent app's views hear it"
                );
                assert_eq!(ev.payload["data"]["conversationId"], json!("conv_1"));
                assert_eq!(ev.payload["data"]["follow"], json!(false));
                assert_eq!(ev.payload["data"]["source"], json!("remote"));
                phases.push(ev.payload["data"]["phase"].as_str().unwrap().to_string());
            }
        }
        assert_eq!(phases, vec!["start", "done"]);
        // Other actions say nothing to the Agent app.
        let _ = execute_remote_command(&host.state, json!({ "op": "invoke_action", "action": "notes.create.v1", "context": context, "input": {} }), false).await;
        while let Ok(ev) = events_rx.try_recv() {
            assert!(
                !(ev.kind == "app.event" && ev.payload["name"] == json!(AGENT_REMOTE_PROMPT_EVENT))
            );
        }
    }

    #[tokio::test]
    async fn host_and_relay_shell_views_stay_isolated_unless_follow_enabled() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host"))
            .memory_keystore()
            .write_runtime_file(false)
            .dev(true)
            .port(0)
            .capabilities(crate::default_capabilities())
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();

        link_fixture_app(dir.path(), &host.state, "dev.mini.notes", "Notes", vec![]);
        link_fixture_app(
            dir.path(),
            &host.state,
            "dev.mini.terminal",
            "Terminal",
            vec![],
        );
        link_fixture_app(
            dir.path(),
            &host.state,
            "dev.mini.remote",
            "Remote",
            vec![
                json!({ "id": "actions.invoke", "reason": "test" }),
                json!({ "id": "activity.read", "reason": "test" }),
                json!({ "id": "shell.views", "reason": "test" }),
            ],
        );

        let host_tok = &host.shell_token;
        let (relay_tok, _) = host
            .state
            .mint_token(
                mini_store::TokenKind::Shell,
                None,
                None,
                json!({ "relay": true, "relaySession": "mrs_full", "scope": "full" }),
                Some(60_000),
            )
            .unwrap();
        let (ro_relay_tok, _) = host
            .state
            .mint_token(
                mini_store::TokenKind::Shell,
                None,
                None,
                json!({ "relay": true, "relaySession": "mrs_ro", "scope": "read_only" }),
                Some(60_000),
            )
            .unwrap();

        let client = reqwest::Client::new();

        // 1. Status exposes relaySession only for Relay tokens.
        let st_host: Value = client
            .get(format!("{}/api/v1/status", host.url()))
            .bearer_auth(host_tok)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(st_host["relaySession"].is_null());

        let st_relay: Value = client
            .get(format!("{}/api/v1/status", host.url()))
            .bearer_auth(&relay_tok)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(st_relay["relaySession"], "mrs_full");

        // 2. Host and Relay shell-state mirrors stay isolated by default.
        let mut events_rx = host.state.events.subscribe();

        assert_eq!(
            client
                .put(format!("{}/api/v1/remote/shell-state", host.url()))
                .bearer_auth(host_tok)
                .json(&json!({
                    "activeAppId": "dev.mini.notes",
                    "focusedItemId": "p_host",
                    "openViews": [{ "id": "p_host", "appId": "dev.mini.notes", "viewId": "main", "slot": "pane", "focused": true }]
                }))
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
        assert_eq!(
            client
                .put(format!("{}/api/v1/remote/shell-state", host.url()))
                .bearer_auth(&relay_tok)
                .json(&json!({
                    "activeAppId": "dev.mini.terminal",
                    "focusedItemId": "p_relay",
                    "openViews": [{ "id": "p_relay", "appId": "dev.mini.terminal", "viewId": "main", "slot": "pane", "focused": true }]
                }))
                .send()
                .await
                .unwrap()
                .status(),
            200
        );

        let snap_host: Value = client
            .get(format!("{}/api/v1/remote/state", host.url()))
            .bearer_auth(host_tok)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(snap_host["viewer"]["scope"], "host");
        assert!(snap_host["viewer"]["relaySession"].is_null());
        assert_eq!(snap_host["shell"]["activeAppId"], "dev.mini.notes");
        assert_eq!(snap_host["relayShell"]["relaySession"], "mrs_full");
        assert_eq!(snap_host["relayShell"]["activeAppId"], "dev.mini.terminal");
        assert_eq!(snap_host["relayShell"]["followHostApps"], false);

        // Read-only Relay viewers can read /api/v1/remote/state with viewer.scope == "relay".
        let ro_resp = client
            .get(format!("{}/api/v1/remote/state", host.url()))
            .bearer_auth(&ro_relay_tok)
            .send()
            .await
            .unwrap();
        assert_eq!(ro_resp.status(), 200);
        let snap_ro: Value = ro_resp.json().await.unwrap();
        assert_eq!(snap_ro["viewer"]["scope"], "relay");
        assert_eq!(snap_ro["viewer"]["relaySession"], "mrs_ro");

        // Drain initial events.
        while events_rx.try_recv().is_ok() {}

        // 3. Changing Host activeAppId while followHostApps == false emits NO remote.command.
        assert_eq!(
            client
                .put(format!("{}/api/v1/remote/shell-state", host.url()))
                .bearer_auth(host_tok)
                .json(&json!({
                    "activeAppId": "dev.mini.terminal",
                    "focusedItemId": "p_host_2",
                    "openViews": [{ "id": "p_host_2", "appId": "dev.mini.terminal", "viewId": "main", "slot": "pane", "focused": true }]
                }))
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
        while let Ok(ev) = events_rx.try_recv() {
            assert_ne!(
                ev.kind, "remote.command",
                "unexpected remote.command while follow is off"
            );
        }

        // 4. Enabling set_relay_follow causes Host app switches to emit targeted remote.command for mrs_full.
        let follow_res: Value = client
            .post(format!("{}/api/v1/remote/act", host.url()))
            .bearer_auth(&relay_tok)
            .json(&json!({ "op": "set_relay_follow", "enabled": true, "relaySession": "mrs_full" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(follow_res["ok"], true);
        assert_eq!(follow_res["followHostApps"], true);

        let mut saw_follow_toggle = false;
        while let Ok(ev) = events_rx.try_recv() {
            if ev.kind == "remote.command"
                && ev.payload.get("op") == Some(&json!("set_relay_follow"))
            {
                assert_eq!(ev.payload.get("enabled"), Some(&json!(true)));
                assert_eq!(ev.payload.get("relaySession"), Some(&json!("mrs_full")));
                assert_eq!(
                    ev.payload.get("activeAppId"),
                    Some(&json!("dev.mini.terminal"))
                );
                saw_follow_toggle = true;
            }
        }
        assert!(
            saw_follow_toggle,
            "expected set_relay_follow remote.command"
        );

        assert_eq!(
            client
                .put(format!("{}/api/v1/remote/shell-state", host.url()))
                .bearer_auth(host_tok)
                .json(&json!({
                    "activeAppId": "dev.mini.notes",
                    "focusedItemId": "p_host",
                    "openViews": [{ "id": "p_host", "appId": "dev.mini.notes", "viewId": "main", "slot": "pane", "focused": true }]
                }))
                .send()
                .await
                .unwrap()
                .status(),
            200
        );

        let mut saw_follow_focus = false;
        while let Ok(ev) = events_rx.try_recv() {
            if ev.kind == "remote.command" && ev.payload.get("op") == Some(&json!("focus_app")) {
                assert_eq!(ev.payload.get("appId"), Some(&json!("dev.mini.notes")));
                assert_eq!(ev.payload.get("openIfClosed"), Some(&json!(true)));
                assert_eq!(
                    ev.payload.get("targetRelaySession"),
                    Some(&json!("mrs_full"))
                );
                saw_follow_focus = true;
            }
        }
        assert!(
            saw_follow_focus,
            "expected targeted focus_app remote.command when followHostApps is true"
        );

        // 5. Explicit target routing in /api/v1/remote/act (target: "relay" vs "host").
        client
            .post(format!("{}/api/v1/remote/act", host.url()))
            .bearer_auth(host_tok)
            .json(&json!({ "op": "focus_app", "appId": "dev.mini.terminal", "target": "relay" }))
            .send()
            .await
            .unwrap();
        let mut saw_relay_target = false;
        while let Ok(ev) = events_rx.try_recv() {
            if ev.kind == "remote.command" && ev.payload.get("op") == Some(&json!("focus_app")) {
                assert_eq!(
                    ev.payload.get("targetRelaySession"),
                    Some(&json!("mrs_full"))
                );
                saw_relay_target = true;
            }
        }
        assert!(saw_relay_target);

        client
            .post(format!("{}/api/v1/remote/act", host.url()))
            .bearer_auth(&relay_tok)
            .json(&json!({ "op": "focus_app", "appId": "dev.mini.notes", "target": "host" }))
            .send()
            .await
            .unwrap();
        let mut saw_host_target = false;
        while let Ok(ev) = events_rx.try_recv() {
            if ev.kind == "remote.command" && ev.payload.get("op") == Some(&json!("focus_app")) {
                assert!(ev.payload.get("targetRelaySession").is_none());
                saw_host_target = true;
            }
        }
        assert!(saw_host_target);

        // 6. Derived app tokens propagate relaySession onto view.open events only for Relay callers.
        let host_app_tok: Value = client
            .post(format!("{}/api/v1/apps/dev.mini.remote/token", host.url()))
            .bearer_auth(host_tok)
            .json(&json!({}))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let relay_app_tok: Value = client
            .post(format!("{}/api/v1/apps/dev.mini.remote/token", host.url()))
            .bearer_auth(&relay_tok)
            .json(&json!({}))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();

        while events_rx.try_recv().is_ok() {}
        assert_eq!(
            client
                .post(format!("{}/api/v1/views/open", host.url()))
                .bearer_auth(host_app_tok["token"].as_str().unwrap())
                .json(&json!({ "appId": "dev.mini.notes", "viewId": "main" }))
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
        let mut saw_host_open = false;
        while let Ok(ev) = events_rx.try_recv() {
            if ev.kind == "view.open" {
                assert!(ev.payload.get("relaySession").is_none());
                saw_host_open = true;
            }
        }
        assert!(saw_host_open);

        assert_eq!(
            client
                .post(format!("{}/api/v1/views/open", host.url()))
                .bearer_auth(relay_app_tok["token"].as_str().unwrap())
                .json(&json!({ "appId": "dev.mini.terminal", "viewId": "main" }))
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
        let mut saw_relay_open = false;
        while let Ok(ev) = events_rx.try_recv() {
            if ev.kind == "view.open" {
                assert_eq!(ev.payload["relaySession"], "mrs_full");
                saw_relay_open = true;
            }
        }
        assert!(saw_relay_open);

        // 7. Removing the relay session clears relayShell from the snapshot.
        host.state.remote.remove_relay_session("mrs_full");
        let snap_after: Value = client
            .get(format!("{}/api/v1/remote/state", host.url()))
            .bearer_auth(host_tok)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(snap_after["relayShell"].is_null());

        host.stop().await.unwrap();
    }

    /// A built (not served) host running the Remote event task, with a direct pairing and one paired phone. Returns the
    /// host, the pairing session id and the phone's auth headers.
    async fn paired_host(
        dir: &std::path::Path,
    ) -> (crate::Host, watch::Sender<bool>, String, HeaderMap) {
        paired_host_with(dir, None, None, &[]).await
    }

    /// [`paired_host`] with a terminal backend and a pairing scope (default `full`) naming `apps` for `selected_apps`.
    pub(super) async fn paired_host_with(
        dir: &std::path::Path,
        pty: Option<Arc<dyn crate::PtyApi>>,
        scope: Option<&str>,
        apps: &[&str],
    ) -> (crate::Host, watch::Sender<bool>, String, HeaderMap) {
        let mut builder = crate::HostBuilder::new(dir.join("host"))
            .memory_keystore()
            .port(0)
            .ui_dir(None);
        if let Some(pty) = pty {
            builder = builder.pty(pty);
        }
        paired(builder, scope, apps).await
    }

    async fn paired(builder: crate::HostBuilder, scope: Option<&str>, apps: &[&str]) -> (crate::Host, watch::Sender<bool>, String, HeaderMap) {
        let host = builder.build().unwrap();
        let (stop_tx, stop_rx) = watch::channel(false);
        spawn(host.state.clone(), stop_rx);
        let caller = crate::auth::resolve(&host.state, host.shell_token())
            .unwrap_or_else(|e| panic!("{}", e.0.message));
        let status = http_start_pairing(
            State(host.state.clone()),
            caller,
            JsonBody(StartPairingBody {
                mode: Some("direct".into()),
                public_host_url: Some("http://phone-test.example".into()),
                device_ttl_minutes: Some(60),
                scope: scope.map(Into::into),
                selected_apps: apps.iter().map(|a| a.to_string()).collect(),
                ..Default::default()
            }),
        )
        .await
        .unwrap_or_else(|e| panic!("{}", e.0.message))
        .0;
        let sid = status["sessionId"].as_str().unwrap().to_string();
        let pair = http_direct_pair(
            State(host.state.clone()),
            Path(sid.clone()),
            JsonBody(DirectPairBody {
                code: status["pairCode"].as_str().unwrap().into(),
                device_name: Some("Phone".into()),
            }),
        )
        .await
        .unwrap_or_else(|e| panic!("{}", e.0.message))
        .0;
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {}", pair["clientToken"].as_str().unwrap())
                .parse()
                .unwrap(),
        );
        (host, stop_tx, sid, headers)
    }

    /// Open the phone's event stream and collect its frames as they arrive.
    async fn open_phone_stream(
        state: &S,
        sid: &str,
        headers: &HeaderMap,
    ) -> Arc<Mutex<Vec<String>>> {
        use futures_util::StreamExt;
        let resp = http_direct_events(
            State(state.clone()),
            Path(sid.to_string()),
            headers.clone(),
            Query(HashMap::new()),
        )
        .await
        .unwrap_or_else(|e| panic!("{}", e.0.message));
        let frames = Arc::new(Mutex::new(Vec::new()));
        let sink = frames.clone();
        tokio::spawn(async move {
            let mut body = resp.into_body().into_data_stream();
            while let Some(Ok(chunk)) = body.next().await {
                sink.lock()
                    .unwrap()
                    .push(String::from_utf8_lossy(&chunk).into_owned());
            }
        });
        frames
    }

    fn snapshot_frames(frames: &Arc<Mutex<Vec<String>>>) -> usize {
        frames
            .lock()
            .unwrap()
            .iter()
            .filter(|f| f.starts_with("event: snapshot"))
            .count()
    }

    #[tokio::test(flavor = "current_thread", start_paused = true)]
    #[ignore = "measurement: prints Remote snapshot builds, writes and timer wakeups"]
    async fn measure_remote_cost() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, sid, headers) = paired_host(dir.path()).await;
        let frames = open_phone_stream(&host.state, &sid, &headers).await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        probe::take();
        tokio::time::sleep(Duration::from_secs(60)).await;
        let (b, k) = probe::take();
        println!("MEASURE remote idle 1 phone, per min: snapshot builds={b} timer wakeups={k}");
        let before = snapshot_frames(&frames);
        for i in 0..10 {
            host.state
                .emit(Event::new("activity.appended", json!({ "i": i })));
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        let (b, _) = probe::take();
        println!(
            "MEASURE remote 10 activity.appended, 1 phone: snapshot builds={b} frames sent={}",
            snapshot_frames(&frames) - before
        );
    }

    fn frames_with(frames: &Arc<Mutex<Vec<String>>>, needle: &str) -> usize {
        frames
            .lock()
            .unwrap()
            .iter()
            .filter(|f| f.contains(needle))
            .count()
    }

    async fn until(what: &str, mut ok: impl FnMut() -> bool) {
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while !ok() {
            assert!(
                std::time::Instant::now() < deadline,
                "timed out waiting until {what}"
            );
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    fn set_agent_mode(state: &S, mode: &str) {
        state.store.setting_set("agent.mode", &json!(mode)).unwrap();
        state.emit(Event::new("settings.changed", json!({})));
    }

    #[test]
    fn a_stained_request_carries_its_stain_hint_to_the_phone_only_with_the_lab_on() {
        use mini_contract::{Actor, Risk};
        let raw = "refunds@claims.example";
        let site = "harbourferries.example";
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let add = |detail: Value| {
            let actor = Actor::Agent { app_id: "dev.mini.agent".into(), run_id: "run_1".into() };
            let r = crate::dispatch::new_request(RequestKind::Action, &actor, Some("dev.mini.agent"), Some("mail.send.v1"), None, "Send the claim form".into(), detail, Risk::Medium, None);
            state.store.request_insert(&r).unwrap();
            r.id
        };
        let stain = json!({ "from": [site], "foundBy": "host", "values": [{ "kind": "address", "value": raw, "at": "to", "from": [site] }] });
        let stained = add(json!({ "input": { "to": raw }, "stain": stain }));
        let declared = add(json!({ "input": { "to": raw }, "stain": { "from": [site] } }));
        let plain = add(json!({ "input": { "to": "me@home.example" } }));
        let lab = |on: bool| {
            state.store.kv_set("core:app-settings", crate::stain_origins::AGENT_APP, &json!({ crate::stain_origins::LAB_KEY: on })).unwrap();
            crate::stain_origins::settings_changed(state, crate::stain_origins::AGENT_APP);
        };
        let hints = || {
            let snap = build_snapshot(state).unwrap();
            assert!(!snap["requests"].to_string().contains(raw), "no value reaches the phone");
            let rows = snap["requests"].as_array().unwrap().clone();
            let of = |id: &str| rows.iter().find(|r| r["id"] == json!(id)).unwrap().get("stainHint").cloned();
            (of(&stained), of(&declared), of(&plain))
        };
        lab(true);
        assert_eq!(hints(), (Some(json!(format!("Carries a value from {site}"))), None, None));
        lab(false);
        assert_eq!(hints(), (None, None, None));
    }

    #[tokio::test]
    async fn snapshots_leave_expired_requests_to_the_sweeper_which_announces_them() {
        use mini_contract::{Actor, Risk};
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host"))
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        let state = &host.state;
        let request = |ttl_ms: i64| {
            let mut r = crate::dispatch::new_request(
                RequestKind::Action,
                &Actor::User,
                None,
                None,
                None,
                "Test".into(),
                json!({}),
                Risk::Low,
                None,
            );
            r.expires_at = now_ms() + ttl_ms;
            state.store.request_insert(&r).unwrap();
            r.id
        };
        let expired = request(-1_000);
        let live = request(60_000);
        let mut events = state.events.subscribe();

        let snap = build_snapshot(state).unwrap();
        let ids: Vec<&str> = snap["requests"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|r| r["id"].as_str())
            .collect();
        assert_eq!(
            ids,
            vec![live.as_str()],
            "an expired request is not offered to a phone"
        );
        assert_eq!(
            state.store.request_get(&expired).unwrap().unwrap().status,
            RequestStatus::Pending,
            "building a snapshot writes nothing"
        );

        // The sweeper still expires it, and says so.
        assert_eq!(
            crate::housekeeping::expire_due(state, now_ms()),
            vec![expired.clone()]
        );
        let decided = loop {
            let ev = events.try_recv().expect("request.decided was emitted");
            if ev.kind == "request.decided" {
                break ev;
            }
        };
        assert_eq!(decided.payload["request"]["id"], json!(expired));
        assert_eq!(
            state.store.request_get(&live).unwrap().unwrap().status,
            RequestStatus::Pending
        );
    }

    /// A paired phone's own stream does not depend on `remote.state` readers: with no event socket open the bus stays
    /// quiet, and the phone still gets the change.
    #[tokio::test]
    async fn phones_get_changes_while_no_event_stream_reads_remote_state() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, sid, headers) = paired_host(dir.path()).await;
        let state = &host.state;
        assert_eq!(state.remote.state_readers(), 0, "no event socket is open");
        let mut bus = state.events.subscribe();
        let frames = open_phone_stream(state, &sid, &headers).await;
        until("the first snapshot arrives", || snapshot_frames(&frames) == 1).await;
        set_agent_mode(state, "auto");
        until("the change reaches the phone", || {
            frames_with(&frames, "\"agentMode\":\"auto\"") == 1
        })
        .await;
        while let Ok(ev) = bus.try_recv() {
            assert_ne!(ev.kind, "remote.state", "no event stream could read it");
        }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_snapshot_built_earlier_never_reaches_a_phone_after_a_newer_one() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, _sid, _headers) = paired_host(dir.path()).await;
        let state = &host.state;
        let mut phone = state.remote.sse_tx.subscribe();
        let step = AtomicU64::new(0);
        // The shell, the host's own events and pairing all send from tasks of their own.
        for _ in 0..12 {
            std::thread::scope(|s| {
                for _ in 0..4 {
                    s.spawn(|| {
                        {
                            let mut shell = state.remote.shell.lock().unwrap();
                            let n = step.fetch_add(1, Ordering::SeqCst);
                            *shell = Some(ShellMirror {
                                status_items: vec![json!({ "appId": "step", "n": n })],
                                updated_at: Some(now_ms()),
                                ..Default::default()
                            });
                        }
                        broadcast_remote_update(state, "shell");
                    });
                }
            });
            let mut last = None;
            while let Ok(m) = phone.try_recv() {
                let snap: Value =
                    serde_json::from_str(&m[SNAPSHOT_PREFIX.len() + 17..]).unwrap();
                let n = snap["shell"]["statusItems"][0]["n"].as_u64().unwrap();
                assert!(last <= Some(n), "{n} came after {last:?}");
                last = Some(n);
            }
            assert_eq!(last, Some(step.load(Ordering::SeqCst) - 1), "the newest comes last");
        }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn phones_get_each_change_once_and_the_current_state_after_reconnecting() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, sid, headers) = paired_host(dir.path()).await;
        let state = &host.state;
        let frames = open_phone_stream(state, &sid, &headers).await;
        until("the first snapshot arrives", || {
            snapshot_frames(&frames) == 1
        })
        .await;

        // Events that change nothing a phone sees: at most one build each, and nothing sent.
        probe::take();
        for i in 0..5 {
            state.emit(Event::new("activity.appended", json!({ "i": i })));
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(
            probe::take().0 <= 5,
            "one shared build per coalesced burst, not one per phone as well"
        );
        assert_eq!(
            snapshot_frames(&frames),
            1,
            "an unchanged snapshot is not sent again"
        );

        set_agent_mode(state, "auto");
        until("the change arrives", || {
            frames_with(&frames, "\"agentMode\":\"auto\"") == 1
        })
        .await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(snapshot_frames(&frames), 2, "the change arrives once");

        // Reconnect after missing a change: the new stream starts from the current state, and the next change still arrives
        // even though it matches what was last broadcast.
        let frames2 = open_phone_stream(state, &sid, &headers).await;
        until("the second stream's first snapshot", || {
            snapshot_frames(&frames2) == 1
        })
        .await;
        drop(frames);
        set_agent_mode(state, "plan");
        until("plan arrives", || {
            frames_with(&frames2, "\"agentMode\":\"plan\"") == 1
        })
        .await;
        let frames3 = open_phone_stream(state, &sid, &headers).await;
        until("the third stream starts at plan", || {
            frames_with(&frames3, "\"agentMode\":\"plan\"") == 1
        })
        .await;
        set_agent_mode(state, "auto");
        until("auto reaches both streams", || {
            // The second stream began at auto, saw plan, and now auto again.
            frames_with(&frames2, "\"agentMode\":\"auto\"") == 2
                && frames_with(&frames3, "\"agentMode\":\"auto\"") == 1
        })
        .await;
    }

    #[tokio::test(flavor = "current_thread", start_paused = true)]
    async fn a_quiet_phone_stream_gets_a_keepalive_only_after_25_quiet_seconds() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, sid, headers) = paired_host(dir.path()).await;
        let frames = open_phone_stream(&host.state, &sid, &headers).await;
        tokio::time::sleep(Duration::from_secs(24)).await;
        assert_eq!(
            frames_with(&frames, ": keepalive"),
            0,
            "not yet: before, one went out every 15 s"
        );
        tokio::time::sleep(Duration::from_secs(2)).await;
        assert_eq!(frames_with(&frames, ": keepalive"), 1);

        // A snapshot counts as traffic: the next keepalive is 25 s after it.
        tokio::time::sleep(Duration::from_secs(10)).await;
        set_agent_mode(&host.state, "auto");
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(snapshot_frames(&frames), 2);
        tokio::time::sleep(Duration::from_secs(20)).await;
        assert_eq!(
            frames_with(&frames, ": keepalive"),
            1,
            "the snapshot reset the quiet timer"
        );
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(frames_with(&frames, ": keepalive"), 2);
        probe::take();
        tokio::time::sleep(Duration::from_secs(60)).await;
        assert!(
            probe::take().1 <= 3,
            "about 2.4 timer wakeups a minute for a quiet phone"
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_phone_stream_ends_at_its_expiry_and_when_sharing_restarts() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, sid, headers) = paired_host(dir.path()).await;
        let state = &host.state;
        // Its access runs out in half a second: the stream says so then, not at the next keepalive.
        if let Some(p) = state.remote.pairing.lock().unwrap().as_mut() {
            p.direct_devices[0].expires_at = now_ms() + 500;
        }
        let frames = open_phone_stream(state, &sid, &headers).await;
        until("the stream reports the expiry", || {
            frames_with(&frames, "\"reason\":\"expired\"") == 1
        })
        .await;

        // A fresh pairing replaces this one: a phone of the old one hears "stopped" at once.
        let dir2 = tempfile::tempdir().unwrap();
        let (host2, _stop2, sid2, headers2) = paired_host(dir2.path()).await;
        let frames2 = open_phone_stream(&host2.state, &sid2, &headers2).await;
        until("the first snapshot arrives", || {
            snapshot_frames(&frames2) == 1
        })
        .await;
        let caller = crate::auth::resolve(&host2.state, host2.shell_token())
            .unwrap_or_else(|e| panic!("{}", e.0.message));
        let _ = http_start_pairing(
            State(host2.state.clone()),
            caller,
            JsonBody(StartPairingBody {
                mode: Some("direct".into()),
                public_host_url: Some("http://phone-test.example".into()),
                ..Default::default()
            }),
        )
        .await
        .unwrap_or_else(|e| panic!("{}", e.0.message));
        until("the old pairing's phone hears it stopped", || {
            frames_with(&frames2, "\"reason\":\"stopped\"") == 1
        })
        .await;
    }

    #[tokio::test(flavor = "current_thread")]
    async fn the_relay_gets_each_change_once_and_no_unchanged_resends() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, _sid, _headers) = paired_host(dir.path()).await;
        let state = &host.state;
        let pushes: Arc<Mutex<Vec<Value>>> = Arc::default();
        let sink = pushes.clone();
        let relay = Router::new()
            .route(
                "/portal/v1/relay/sessions/rs_1/state",
                put(move |Json(body): Json<Value>| async move {
                    sink.lock().unwrap().push(body["snapshot"].clone());
                    Json(json!({ "ok": true, "devices": [] }))
                }),
            )
            .route(
                "/portal/v1/relay/sessions/rs_1/host/poll",
                get(|| async {
                    tokio::time::sleep(Duration::from_millis(300)).await;
                    Json(json!({ "commands": [], "devices": [] }))
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, relay).await.unwrap() });
        if let Some(p) = state.remote.pairing.lock().unwrap().as_mut() {
            p.relay_session_id = Some("rs_1".into());
        }
        let (stop_tx, stop_rx) = watch::channel(false);
        spawn_relay_pump(state.clone(), url, "rs_1".into(), "secret".into(), stop_rx);
        state.remote.notify_changed();
        until("the first push", || pushes.lock().unwrap().len() == 1).await;

        for i in 0..5 {
            state.emit(Event::new("activity.appended", json!({ "i": i })));
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(
            pushes.lock().unwrap().len(),
            1,
            "unchanged snapshots are not pushed again"
        );

        set_agent_mode(state, "auto");
        until("the change is pushed", || pushes.lock().unwrap().len() == 2).await;
        assert_eq!(
            pushes.lock().unwrap()[1]["shell"]["agentMode"],
            json!("auto")
        );
        let _ = stop_tx.send(true);
    }

    /// Serves a fake relay for session `rs_1` and points the pairing at it. Returns the relay URL.
    async fn fake_relay(state: &S, relay: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, relay).await.unwrap() });
        if let Some(p) = state.remote.pairing.lock().unwrap().as_mut() {
            p.relay_session_id = Some("rs_1".into());
        }
        url
    }

    /// Mini's window with a view of Notes and one of Terminal open, and Terminal in front.
    fn show_notes_and_terminal(state: &S) {
        let view = |app: &str, title: &str| json!({ "id": app, "appId": app, "viewId": "main", "slot": "pane", "title": title });
        *state.remote.shell.lock().unwrap() = Some(ShellMirror {
            active_app_id: Some("dev.mini.terminal".into()),
            open_views: vec![view("dev.mini.notes", "Picnic list"), view("dev.mini.terminal", "Garden server")],
            updated_at: Some(now_ms()),
            ..Default::default()
        });
    }

    #[tokio::test(flavor = "current_thread")]
    async fn the_relay_is_sent_only_what_the_paired_phones_may_see() {
        for (scope, notes, terminal) in [
            ("full", true, true),
            ("read_only", true, true),
            ("selected_apps", true, false),
            ("approvals_only", false, false),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let (host, _stop, _sid, _headers) = paired_host_with(dir.path(), None, Some(scope), &["dev.mini.notes"]).await;
            let state = &host.state;
            show_notes_and_terminal(state);
            let pushes: Arc<Mutex<Vec<Value>>> = Arc::default();
            let sink = pushes.clone();
            let relay = Router::new()
                .route(
                    "/portal/v1/relay/sessions/rs_1/state",
                    put(move |Json(body): Json<Value>| async move {
                        sink.lock().unwrap().push(body["snapshot"].clone());
                        Json(json!({ "ok": true, "devices": [] }))
                    }),
                )
                .route(
                    "/portal/v1/relay/sessions/rs_1/host/poll",
                    get(|| async {
                        tokio::time::sleep(Duration::from_secs(30)).await;
                        Json(json!({ "commands": [], "devices": [] }))
                    }),
                );
            let url = fake_relay(state, relay).await;
            let (stop_tx, stop_rx) = watch::channel(false);
            spawn_relay_pump(state.clone(), url, "rs_1".into(), "secret".into(), stop_rx);
            state.remote.notify_changed();
            until("the first push", || !pushes.lock().unwrap().is_empty()).await;
            let sent = pushes.lock().unwrap()[0].clone();
            assert_eq!(sent.to_string().contains("Picnic list"), notes, "{scope}: {}", sent["shell"]);
            assert_eq!(sent.to_string().contains("Garden server"), terminal, "{scope}: {}", sent["shell"]);
            assert_eq!(sent["version"], 1, "{scope}");
            let _ = stop_tx.send(true);
        }
    }

    /// Starting a relay pairing opens no port on the network, and its first upload is as narrow as the ones after. The
    /// relay address has to be one a phone could reach, so this needs a network interface, as the direct link does.
    #[tokio::test(flavor = "current_thread")]
    async fn a_relay_pairing_listens_only_beside_a_direct_address_and_starts_with_what_its_phones_may_see() {
        let Some(ip) = remote_access::lan_ipv4().first().copied() else { return };
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, _sid, _headers) = paired_host(dir.path()).await;
        let state = &host.state;
        show_notes_and_terminal(state);
        let created: Arc<Mutex<Vec<Value>>> = Arc::default();
        let sink = created.clone();
        let relay = Router::new()
            .route(
                "/portal/v1/relay/sessions",
                post(move |Json(body): Json<Value>| async move {
                    sink.lock().unwrap().push(body);
                    Json(json!({ "sessionId": "rs_1", "hostSecret": "secret" }))
                })
                .layer(axum::extract::DefaultBodyLimit::disable()),
            )
            .route("/portal/v1/relay/sessions/rs_1", delete(|| async { Json(json!({ "ok": true })) }))
            .route("/portal/v1/relay/sessions/rs_1/state", put(|| async { Json(json!({ "ok": true, "devices": [] })) }))
            .route(
                "/portal/v1/relay/sessions/rs_1/host/poll",
                get(|| async {
                    tokio::time::sleep(Duration::from_secs(30)).await;
                    Json(json!({ "commands": [], "devices": [] }))
                }),
            );
        let listener = tokio::net::TcpListener::bind((ip, 0)).await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, relay).await.unwrap() });
        let start = |public_host_url: Option<String>| {
            http_start_pairing(
                State(state.clone()),
                crate::auth::resolve(state, host.shell_token()).unwrap_or_else(|e| panic!("{}", e.0.message)),
                JsonBody(StartPairingBody {
                    mode: Some("relay".into()),
                    relay_url: Some(url.clone()),
                    public_host_url,
                    scope: Some("selected_apps".into()),
                    selected_apps: vec!["dev.mini.notes".into()],
                    ..Default::default()
                }),
            )
        };
        let port = || state.remote.pairing.lock().unwrap().as_ref().unwrap().direct_port;

        let status = start(None).await.unwrap_or_else(|e| panic!("{}", e.0.message)).0;
        assert_eq!(status["mode"], "relay");
        assert!(status["pairingUrl"].as_str().unwrap().starts_with(&format!("{url}/remote/rs_1#pair=")));
        assert!(status["directPairingUrl"].is_null(), "{status}");
        assert_eq!(port(), None);
        let first = created.lock().unwrap()[0]["snapshot"].to_string();
        assert!(first.contains("Picnic list") && !first.contains("Garden server"));

        let status = start(Some("http://phone-test.example".into())).await.unwrap_or_else(|e| panic!("{}", e.0.message)).0;
        assert!(status["directPairingUrl"].as_str().unwrap().starts_with("http://phone-test.example/remote/rs_1#pair="));
        assert!(port().is_some());
        stop_existing_pairing(state).await;
    }

    fn relay_error(state: &S) -> Option<String> {
        state
            .remote
            .pairing
            .lock()
            .unwrap()
            .as_ref()
            .and_then(|p| p.relay_error.clone())
    }

    fn counter() -> Arc<std::sync::atomic::AtomicUsize> {
        Arc::default()
    }

    fn hits(c: &Arc<std::sync::atomic::AtomicUsize>) -> usize {
        c.load(std::sync::atomic::Ordering::SeqCst)
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_relay_that_refuses_the_poll_stops_the_poller_in_one_try() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, _sid, _headers) = paired_host(dir.path()).await;
        let state = &host.state;
        let polls = counter();
        let p = polls.clone();
        let relay = Router::new()
            .route(
                "/portal/v1/relay/sessions/rs_1/state",
                put(|| async { Json(json!({ "ok": true, "devices": [] })) }),
            )
            .route(
                "/portal/v1/relay/sessions/rs_1/host/poll",
                get(move || async move {
                    p.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    axum::http::StatusCode::FORBIDDEN
                }),
            );
        let url = fake_relay(state, relay).await;
        let (stop_tx, stop_rx) = watch::channel(false);
        spawn_relay_pump(state.clone(), url, "rs_1".into(), "secret".into(), stop_rx);

        until("the relay is asked once", || hits(&polls) == 1).await;
        until("the session is marked over", || {
            relay_error(state).as_deref() == Some(RELAY_SESSION_ENDED)
        })
        .await;
        tokio::time::sleep(Duration::from_millis(1_500)).await;
        assert_eq!(hits(&polls), 1, "a 403 is final; the poller must not ask again");
        assert!(!state.remote.pairing.lock().unwrap().as_ref().unwrap().relay_connected);
        let _ = stop_tx.send(true);
    }

    /// The phone's Allow has to arrive while the action that waits for it is still going on.
    #[tokio::test(flavor = "current_thread")]
    async fn a_long_action_does_not_hold_up_what_the_phone_asks_for_next() {
        struct Slow;
        impl mini_contract::WorkerExecutor for Slow {
            fn run(&self, _: mini_contract::InstalledApp, _: String, _: Value, _: Actor, _: Context, _: Option<String>, _: Arc<dyn mini_contract::HostEnv>) -> futures_util::future::BoxFuture<'static, mini_contract::MiniResult<Value>> {
                Box::pin(async {
                    tokio::time::sleep(Duration::from_secs(60)).await;
                    Ok(json!({}))
                })
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, _sid, _headers) = paired(crate::HostBuilder::new(dir.path().join("host")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Slow)), Some("full"), &[]).await;
        let state = &host.state;
        let scope = mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None };
        crate::apps::begin_install(state, crate::apps::local_package_bytes("dev.mini.notes").unwrap(), scope, "local", false, true).unwrap();
        let context = serde_json::to_value(state.current_context().unwrap()).unwrap();
        let (polls, results) = (counter(), Arc::new(Mutex::new(Vec::<Value>::new())));
        let (n, sink) = (polls.clone(), results.clone());
        let relay = Router::new()
            .route("/portal/v1/relay/sessions/rs_1/state", put(|| async { Json(json!({ "ok": true, "devices": [] })) }))
            .route(
                "/portal/v1/relay/sessions/rs_1/host/poll",
                get(move || async move {
                    let item = |id: &str, command: Value| Json(json!({ "devices": [], "commands": [{ "commandId": id, "deviceId": "ph_1", "command": command }] }));
                    match n.fetch_add(1, std::sync::atomic::Ordering::SeqCst) {
                        0 => item("slow", json!({ "op": "invoke_action", "action": "notes.create.v1", "input": { "text": "x" }, "context": context })),
                        1 => item("odd", json!("not a command")),
                        2 => item("next", json!({ "op": "get_state" })),
                        _ => {
                            tokio::time::sleep(Duration::from_secs(30)).await;
                            Json(json!({ "commands": [], "devices": [] }))
                        }
                    }
                }),
            )
            .route("/portal/v1/relay/sessions/rs_1/host/results", post(move |Json(body): Json<Value>| async move {
                sink.lock().unwrap().push(body);
                Json(json!({ "ok": true }))
            }));
        let url = fake_relay(state, relay).await;
        let (stop_tx, stop_rx) = watch::channel(false);
        spawn_relay_pump(state.clone(), url, "rs_1".into(), "secret".into(), stop_rx);
        until("both later commands are answered", || results.lock().unwrap().len() == 2).await;
        let ids: Vec<_> = results.lock().unwrap().iter().map(|r| r["commandId"].clone()).collect();
        assert_eq!(ids, ["odd", "next"], "{:?}", results.lock().unwrap());
        let _ = stop_tx.send(true);
    }

    /// Disconnect, pressed while the relay cannot be reached.
    #[tokio::test(flavor = "current_thread")]
    async fn a_phone_the_person_disconnected_does_nothing_more_and_the_relay_is_told_until_it_hears() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, _sid, _headers) = paired_host(dir.path()).await;
        let state = &host.state;
        let (polls, deletes, results) = (counter(), counter(), Arc::new(Mutex::new(Vec::<Value>::new())));
        let (n, d, sink) = (polls.clone(), deletes.clone(), results.clone());
        let phone = json!({ "id": "ph_1", "name": "Phone", "pairedAt": 1, "lastSeenAt": 1, "via": "relay" });
        let named = phone.clone();
        let relay = Router::new()
            .route("/portal/v1/relay/sessions/rs_1/state", put(|| async { Json(json!({ "ok": true, "devices": [] })) }))
            .route("/portal/v1/relay/sessions/rs_1/devices/ph_1", delete(move || async move {
                match d.fetch_add(1, std::sync::atomic::Ordering::SeqCst) {
                    0 => (axum::http::StatusCode::SERVICE_UNAVAILABLE, Json(json!({}))),
                    _ => (axum::http::StatusCode::OK, Json(json!({ "devices": [] }))),
                }
            }))
            .route("/portal/v1/relay/sessions/rs_1/host/poll", get(move || async move {
                if n.fetch_add(1, std::sync::atomic::Ordering::SeqCst) > 0 {
                    tokio::time::sleep(Duration::from_secs(30)).await;
                }
                Json(json!({ "devices": [named], "commands": [{ "commandId": "c", "deviceId": "ph_1", "command": { "op": "get_state" } }] }))
            }))
            .route("/portal/v1/relay/sessions/rs_1/host/results", post(move |Json(body): Json<Value>| async move {
                sink.lock().unwrap().push(body);
                Json(json!({ "ok": true }))
            }));
        let url = fake_relay(state, relay).await;
        {
            let mut guard = state.remote.pairing.lock().unwrap();
            let p = guard.as_mut().unwrap();
            (p.relay_url, p.relay_host_secret) = (Some(url.clone()), Some("secret".into()));
            p.relay_devices = vec![serde_json::from_value(phone).unwrap()];
        }
        let caller = crate::auth::resolve(state, host.shell_token()).unwrap_or_else(|e| panic!("{}", e.0.message));
        let _ = http_revoke_device(State(state.clone()), caller, Path("ph_1".into())).await.unwrap_or_else(|e| panic!("{}", e.0.message));
        assert_eq!(hits(&deletes), 1);
        let (stop_tx, stop_rx) = watch::channel(false);
        spawn_relay_pump(state.clone(), url, "rs_1".into(), "secret".into(), stop_rx);
        until("the command is answered", || !results.lock().unwrap().is_empty()).await;
        assert_eq!(results.lock().unwrap()[0]["response"]["error"]["message"], "This phone was disconnected.");
        assert_eq!(hits(&deletes), 2, "the relay is told again");
        assert!(state.remote.pairing.lock().unwrap().as_ref().unwrap().relay_devices.is_empty(), "and the phone does not come back to the list");
        let _ = stop_tx.send(true);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_relay_that_forgot_the_session_stops_the_pusher_and_keeps_the_message() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, _sid, _headers) = paired_host(dir.path()).await;
        let state = &host.state;
        let puts = counter();
        let p = puts.clone();
        let relay = Router::new()
            .route(
                "/portal/v1/relay/sessions/rs_1/state",
                put(move || async move {
                    p.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    axum::http::StatusCode::NOT_FOUND
                }),
            )
            .route(
                "/portal/v1/relay/sessions/rs_1/host/poll",
                get(|| async {
                    tokio::time::sleep(Duration::from_secs(30)).await;
                    Json(json!({ "commands": [], "devices": [] }))
                }),
            );
        let url = fake_relay(state, relay).await;
        let (stop_tx, stop_rx) = watch::channel(false);
        spawn_relay_pump(state.clone(), url, "rs_1".into(), "secret".into(), stop_rx);
        state.remote.notify_changed();

        until("the pusher hears the 404", || {
            relay_error(state).as_deref() == Some(RELAY_SESSION_ENDED)
        })
        .await;
        assert_eq!(hits(&puts), 1);
        set_agent_mode(state, "auto");
        state.remote.notify_changed();
        tokio::time::sleep(Duration::from_millis(800)).await;
        assert_eq!(hits(&puts), 1, "a stopped pusher sends nothing more");
        assert_eq!(relay_error(state).as_deref(), Some(RELAY_SESSION_ENDED));
        let _ = stop_tx.send(true);
    }

    #[test]
    fn relay_retry_waits_double_with_jitter_up_to_the_cap() {
        for failures in 1..=12u32 {
            let base =
                (RELAY_RETRY_BASE_MS << (failures - 1).min(16)).min(RELAY_RETRY_MAX_MS);
            for _ in 0..50 {
                let ms = relay_retry_delay(failures).as_millis() as u64;
                assert!(
                    (base / 2..=base).contains(&ms),
                    "retry {failures}: {ms} ms is outside {}..={base}",
                    base / 2
                );
            }
        }
        assert!(relay_retry_delay(u32::MAX) <= Duration::from_millis(RELAY_RETRY_MAX_MS));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn consecutive_failed_polls_space_out() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _stop, _sid, _headers) = paired_host(dir.path()).await;
        let state = &host.state;
        let polls = counter();
        let p = polls.clone();
        let relay = Router::new()
            .route(
                "/portal/v1/relay/sessions/rs_1/state",
                put(|| async { Json(json!({ "ok": true, "devices": [] })) }),
            )
            .route(
                "/portal/v1/relay/sessions/rs_1/host/poll",
                get(move || async move {
                    p.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    axum::http::StatusCode::BAD_GATEWAY
                }),
            );
        let url = fake_relay(state, relay).await;
        let (stop_tx, stop_rx) = watch::channel(false);
        spawn_relay_pump(state.clone(), url, "rs_1".into(), "secret".into(), stop_rx);

        // Shortest waits are 250, 500 and 1000 ms, so by 2.5 s there are at most four polls (a fixed
        // 500 ms retry would make six). A transient error is not final: the poller keeps trying.
        tokio::time::sleep(Duration::from_millis(2_500)).await;
        let n = hits(&polls);
        assert!((2..=4).contains(&n), "{n} polls in 2.5 s");
        assert_ne!(relay_error(state).as_deref(), Some(RELAY_SESSION_ENDED));

        // A stop is still immediate while the poller waits out its backoff.
        let _ = stop_tx.send(true);
        tokio::time::sleep(Duration::from_millis(2_500)).await;
        assert_eq!(hits(&polls), n, "no poll after stop");
    }

    #[tokio::test]
    async fn a_closed_or_silent_shell_stops_showing_its_views() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host"))
            .memory_keystore()
            .write_runtime_file(false)
            .dev(true)
            .port(0)
            .capabilities(crate::default_capabilities())
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        link_fixture_app(dir.path(), &host.state, "dev.mini.notes", "Notes", vec![]);
        let host_tok = &host.shell_token;
        let (relay_tok, _) = host
            .state
            .mint_token(
                mini_store::TokenKind::Shell,
                None,
                None,
                json!({ "relay": true, "relaySession": "mrs_full", "scope": "full" }),
                Some(60_000),
            )
            .unwrap();
        let client = reqwest::Client::new();
        let shell_state = format!("{}/api/v1/remote/shell-state", host.url());
        let mirror = json!({
            "activeAppId": "dev.mini.notes",
            "focusedItemId": "p1",
            "openViews": [{ "id": "p1", "appId": "dev.mini.notes", "viewId": "main", "slot": "pane", "focused": true }],
            "shared": [{ "app": "dev.mini.notes", "view": "main", "key": "n1", "title": "Only for my agent", "account": "a", "org": "o", "workspace": "a/w" }]
        });
        let snapshot = || async {
            client
                .get(format!("{}/api/v1/remote/state", host.url()))
                .bearer_auth(host_tok)
                .send()
                .await
                .unwrap()
                .json::<Value>()
                .await
                .unwrap()
        };
        let send = |req: reqwest::RequestBuilder, tok: &str| {
            let req = req.bearer_auth(tok);
            async move { req.send().await.unwrap().status().as_u16() }
        };

        // PUT then DELETE: the host shell's copy is gone and the snapshot falls back to the stored layout.
        assert_eq!(send(client.put(&shell_state).json(&mirror), host_tok).await, 200);
        assert_eq!(snapshot().await["shell"]["activeAppId"], "dev.mini.notes");
        assert_eq!(host.state.remote.shared_on_show(now_ms()).unwrap()[0]["key"], "n1");
        assert!(!snapshot().await.to_string().contains("Only for my agent"), "what a phone is sent does not hold it");
        assert_eq!(send(client.delete(&shell_state), host_tok).await, 200);
        assert!(host.state.remote.shared_on_show(now_ms()).is_none());
        let snap = snapshot().await;
        assert_ne!(snap["shell"]["activeAppId"], "dev.mini.notes");
        assert_eq!(snap["shell"]["openViews"], json!([]));

        // A relay shell's DELETE removes only its own entry.
        assert_eq!(send(client.put(&shell_state).json(&mirror), &relay_tok).await, 200);
        assert_eq!(snapshot().await["relayShell"]["relaySession"], "mrs_full");
        assert_eq!(send(client.delete(&shell_state), &relay_tok).await, 200);
        assert!(snapshot().await["relayShell"].is_null());

        // PUT, then no heartbeat past the window: the mirror ages out without a DELETE.
        assert_eq!(send(client.put(&shell_state).json(&mirror), host_tok).await, 200);
        assert_eq!(snapshot().await["shell"]["activeAppId"], "dev.mini.notes");
        if let Some(m) = host.state.remote.shell.lock().unwrap().as_mut() {
            m.updated_at = Some(now_ms() - SHELL_MIRROR_STALE_MS - 1);
        }
        let snap = snapshot().await;
        assert_ne!(snap["shell"]["activeAppId"], "dev.mini.notes");
        assert_eq!(snap["shell"]["openViews"], json!([]));
    }

    #[tokio::test]
    async fn phones_hear_when_a_silent_shell_mirror_ages_out() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = host.state.clone();
        // Last heard from just under the window ago, and nothing else happens on the host after it.
        *state.remote.shell.lock().unwrap() = Some(ShellMirror {
            active_app_id: Some("dev.mini.notes".into()),
            updated_at: Some(now_ms() - SHELL_MIRROR_STALE_MS + 300),
            ..ShellMirror::default()
        });
        let notified = state.remote.change_notify.clone();
        let (stop_tx, stop_rx) = watch::channel(false);
        spawn(state.clone(), stop_rx);
        let heard = tokio::time::timeout(Duration::from_secs(3), notified.notified()).await;
        let _ = stop_tx.send(true);
        assert!(heard.is_ok(), "an aged-out shell mirror pushes a fresh snapshot without waiting for another change");
    }
}
