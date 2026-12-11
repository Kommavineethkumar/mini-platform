//! A paired phone's live view of a desktop terminal, over the direct route only.
//!
//! The phone asks to see one terminal (`POST …/terminal/attach`). That raises a request on the computer, and only the
//! computer can answer it: a phone's own `decide_request` is refused, and an answer that came through a phone surface
//! does not open the view. Once it is allowed, the phone has one minute to open the stream
//! (`GET …/terminal/{attach}/stream`, server-sent events carrying the PTY's raw bytes), once; the view ends after
//! [`STREAM_MAX`], when the phone is removed or its access runs out, when sharing stops, or when the shell exits.
//! The view is read-only unless the person was shown, and allowed, typing from the phone (`POST …/terminal/{attach}/input`).
//!
//! The relay route has no terminal stream: it would carry the shell's bytes in the clear through the portal, and the
//! end-to-end channel it needs is not built (docs/design/mobile-and-cross-platform.md, M4).

use super::{device_standing, err, forbidden, now_ms, verify_direct_client, ApiError, ApiResult, JsonBody, S, REMOTE_APP_ID};
use crate::{dispatch, PtyInput};
use axum::{
    body::{Body, Bytes},
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::Response,
    Json,
};
use base64::Engine;
use futures_util::StreamExt;
use mini_contract::{Actor, ErrorCode, MiniError, Risk};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::{broadcast, mpsc};

/// The app a "selected apps" pairing has to include for its phone to see a terminal.
const TERMINAL_APP_ID: &str = "dev.mini.terminal";
/// The capability name on the request the computer shows.
pub(super) const ATTACH_CAPABILITY: &str = "remote.terminal";
/// How long after the computer allowed a view the phone may open it.
const OPEN_WINDOW_MS: i64 = 60_000;
/// How long a view that was never allowed or opened is kept before it is dropped.
const ASK_TTL_MS: i64 = 5 * 60_000;
/// The longest one view lasts. The phone asks again, and the person answers again.
const STREAM_MAX: Duration = Duration::from_secs(15 * 60);
/// How many views one phone may have asked for or hold open.
const MAX_PER_DEVICE: usize = 4;
/// The most a single input request may carry.
const INPUT_MAX: usize = 4096;
/// How much output goes into one frame.
const CHUNK: usize = 12 * 1024;
const KEEPALIVE: Duration = Duration::from_secs(15);

enum Phase {
    /// Asked for; the computer has not let the phone open it yet.
    Asked,
    /// Open. Holds the way into the shell when the phone may type.
    Live(Option<mpsc::UnboundedSender<PtyInput>>),
}

struct Attach {
    device_id: String,
    terminal_id: String,
    write: bool,
    created_at: i64,
    phase: Phase,
    input_bytes: u64,
}

/// The views phones have asked for, by request id.
#[derive(Default)]
pub(crate) struct Attachments(Mutex<HashMap<String, Attach>>);

impl Attachments {
    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<String, Attach>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn owned(&self, id: &str, device_id: &str) -> Result<(String, bool), ApiError> {
        let map = self.map();
        match map.get(id).filter(|a| a.device_id == device_id) {
            Some(a) => Ok((a.terminal_id.clone(), a.write)),
            None => Err(err(ErrorCode::NotFound, "No such terminal view.")),
        }
    }

    fn remove(&self, id: &str) -> Option<Attach> {
        self.map().remove(id)
    }
}

/// Whether a pairing of this scope may ask to see a terminal: a full pairing, or one that includes the Terminal app.
pub(crate) fn scope_allows_terminal(scope: &str, apps: &[String]) -> bool {
    match scope {
        "full" => true,
        "selected_apps" => apps.iter().any(|a| a == TERMINAL_APP_ID),
        _ => false,
    }
}

/// Whether `request_id` is a phone's ask to see a terminal.
pub(super) fn is_attach_request(state: &S, request_id: &str) -> bool {
    dispatch::get_request(state, request_id).is_ok_and(|r| r.capability.as_deref() == Some(ATTACH_CAPABILITY))
}

fn log(state: &S, summary: String, result: &str, detail: Value) {
    let actor = Actor::App { app_id: REMOTE_APP_ID.into() };
    state.log(&actor, Some(REMOTE_APP_ID), "remote.terminal", Some("attach"), summary, result, detail, None, None);
}

fn pty_api(state: &S) -> Result<std::sync::Arc<dyn crate::PtyApi>, ApiError> {
    state.pty.clone().ok_or_else(|| err(ErrorCode::UnsupportedRole, "Terminals are not available on this computer."))
}

/// `(device name, scope allows a terminal)` for a phone, or an error when it holds no access.
fn device_and_scope(state: &S, session_id: &str, device_id: &str) -> Result<(String, bool), ApiError> {
    let guard = state.remote.pairing.lock().unwrap_or_else(|e| e.into_inner());
    let p = guard.as_ref().filter(|p| p.session_id == session_id).ok_or_else(|| err(ErrorCode::NotFound, "This remote session is not active."))?;
    let name = p.direct_devices.iter().find(|d| d.info.id == device_id).map(|d| d.info.name.clone()).unwrap_or_default();
    Ok((name, scope_allows_terminal(&p.scope, &p.selected_apps)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct AttachBody {
    terminal_id: String,
    #[serde(default)]
    write: bool,
}

/// `POST …/terminal/attach`: ask to see one terminal. Answers `{attachId, write}`; the id is the request the computer shows.
pub(super) async fn http_attach(
    State(s): State<S>,
    Path(session_id): Path<String>,
    headers: HeaderMap,
    JsonBody(body): JsonBody<AttachBody>,
) -> ApiResult<Json<Value>> {
    let (device_id, _) = verify_direct_client(&s, &session_id, &headers, None)?;
    let (device_name, allowed) = device_and_scope(&s, &session_id, &device_id)?;
    if !allowed {
        return Err(forbidden("This pairing does not include terminals. Pair again with full access or with the Terminal app."));
    }
    let pty = pty_api(&s)?;
    let terminal_id = body.terminal_id.trim().to_string();
    if terminal_id.is_empty() || terminal_id.len() > 128 {
        return Err(err(ErrorCode::InvalidInput, "Choose a terminal."));
    }
    let info = pty
        .sessions()
        .into_iter()
        .map(|(_, info)| info)
        .find(|i| i["id"] == terminal_id.as_str() && i["status"] == "running")
        .ok_or_else(|| err(ErrorCode::NotFound, "That terminal is not running."))?;

    let now = now_ms();
    let stale: Vec<String> = {
        let mut map = s.remote.terminals.map();
        let ids: Vec<String> = map.iter().filter(|(_, a)| matches!(a.phase, Phase::Asked) && now - a.created_at > ASK_TTL_MS).map(|(id, _)| id.clone()).collect();
        for id in &ids {
            map.remove(id);
        }
        ids
    };
    for id in &stale {
        dispatch::withdraw_request(&s, id);
    }
    {
        let map = s.remote.terminals.map();
        let mine = map.iter().filter(|(_, a)| a.device_id == device_id);
        // The same ask again is the same view, so a phone that retries does not pile up requests on the computer.
        if let Some((id, _)) = mine.clone().find(|(_, a)| matches!(a.phase, Phase::Asked) && a.terminal_id == terminal_id && a.write == body.write) {
            return Ok(Json(json!({ "attachId": id, "write": body.write })));
        }
        if mine.count() >= MAX_PER_DEVICE {
            return Err(err(ErrorCode::Conflict, "Close a terminal view on this phone first."));
        }
    }

    let place = info["cwd"].as_str().unwrap_or_default().chars().take(120).collect::<String>();
    let name = if device_name.is_empty() { "A paired phone".to_string() } else { device_name };
    let verb = if body.write { "see and type in" } else { "see" };
    let request = dispatch::new_request(
        mini_contract::RequestKind::Capability,
        &Actor::App { app_id: REMOTE_APP_ID.into() },
        Some(REMOTE_APP_ID),
        None,
        Some(ATTACH_CAPABILITY),
        format!("{name} wants to {verb} the terminal in {place}"),
        json!({ "device": name, "terminal": terminal_id, "write": body.write, "cwd": place }),
        Risk::High,
        None,
    );
    let request = dispatch::create_request(&s, request)?;
    s.remote.terminals.map().insert(
        request.id.clone(),
        Attach { device_id, terminal_id, write: body.write, created_at: now, phase: Phase::Asked, input_bytes: 0 },
    );
    Ok(Json(json!({ "attachId": request.id, "write": body.write })))
}

/// `DELETE …/terminal/{attach}`: the phone stops waiting. An ask nobody has answered is withdrawn, so the computer does
/// not keep showing an Allow prompt for a view the phone has closed. An open or already answered view is left alone.
pub(super) async fn http_cancel(State(s): State<S>, Path((session_id, attach_id)): Path<(String, String)>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let (device_id, _) = verify_direct_client(&s, &session_id, &headers, None)?;
    s.remote.terminals.owned(&attach_id, &device_id)?;
    // Only a request nobody has answered goes; once the computer has answered, the view is the phone's to open or drop.
    let pending = dispatch::get_request(&s, &attach_id).is_ok_and(|r| r.status == mini_contract::RequestStatus::Pending);
    if pending {
        let mut map = s.remote.terminals.map();
        if map.get(&attach_id).is_some_and(|a| matches!(a.phase, Phase::Asked)) {
            map.remove(&attach_id);
            drop(map);
            dispatch::withdraw_request(&s, &attach_id);
        }
    }
    Ok(Json(json!({ "ok": true })))
}

fn sse(event: &str, data: &str) -> Bytes {
    Bytes::from(format!("event: {event}\ndata: {data}\n\n"))
}

fn pending() -> ApiError {
    ApiError(MiniError::new(ErrorCode::Conflict, "Waiting for you to allow this on your computer.").with_detail(json!({ "reason": "pending" })))
}

/// `GET …/terminal/{attach}/stream`: open an allowed view, once. A view cannot be resumed: when the connection drops the
/// host frees it (so it no longer counts against the phone) and the phone asks again on the computer.
pub(super) async fn http_stream(
    State(s): State<S>,
    Path((session_id, attach_id)): Path<(String, String)>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Response> {
    let (device_id, token_hash) = verify_direct_client(&s, &session_id, &headers, Some(&query))?;
    let (terminal_id, write) = s.remote.terminals.owned(&attach_id, &device_id)?;
    let request = dispatch::get_request(&s, &attach_id)?;
    use mini_contract::RequestStatus::{Allowed, Denied, Expired, Pending};
    match request.status {
        Pending => return Err(pending()),
        Denied => {
            s.remote.terminals.remove(&attach_id);
            return Err(forbidden("It was not allowed on the computer."));
        }
        Expired => {
            s.remote.terminals.remove(&attach_id);
            return Err(err(ErrorCode::RequestExpired, "The computer did not answer in time. Ask again."));
        }
        Allowed => {}
    }
    // The answer has to have come from the computer itself.
    if !decided_on_computer(&request.detail) {
        s.remote.terminals.remove(&attach_id);
        return Err(forbidden("This has to be allowed on your computer."));
    }
    if !within_open_window(request.decided_at, now_ms()) {
        s.remote.terminals.remove(&attach_id);
        return Err(err(ErrorCode::RequestExpired, "That view was not opened in time. Ask again."));
    }
    let pty = pty_api(&s)?;
    let Some(((input, rx, replay), flow, resume)) = pty.attach_from(&terminal_id, None) else {
        s.remote.terminals.remove(&attach_id);
        return Err(err(ErrorCode::NotFound, "That terminal is not running."));
    };
    {
        let mut map = s.remote.terminals.map();
        let a = map.get_mut(&attach_id).ok_or_else(|| err(ErrorCode::NotFound, "No such terminal view."))?;
        if matches!(a.phase, Phase::Live(_)) {
            return Err(err(ErrorCode::Conflict, "This terminal view is already open."));
        }
        a.phase = Phase::Live(write.then_some(input));
    }
    let name = device_and_scope(&s, &session_id, &device_id).map(|(n, _)| n).unwrap_or_default();
    log(&s, format!("{name} opened a terminal view"), "ok", json!({ "device": device_id, "terminal": terminal_id, "write": write, "request": attach_id }));

    let (tx, out_rx) = mpsc::channel::<Bytes>(32);
    let run = Pump { state: s.clone(), session_id, token_hash, attach_id, terminal_id, write, start: resume.map_or(0, |r| r.start) };
    tokio::spawn(async move {
        let _flow = flow;
        run.run(pty, tx, rx, replay).await;
    });
    let stream = futures_util::stream::unfold(out_rx, |mut r| async move { r.recv().await.map(|b| (Ok::<_, std::convert::Infallible>(b), r)) }).boxed();
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream")
        .header(header::CACHE_CONTROL, "no-cache")
        .header("x-accel-buffering", "no")
        .body(Body::from_stream(stream))
        .map_err(|e| err(ErrorCode::Internal, e.to_string()))
}

struct Pump {
    state: S,
    session_id: String,
    token_hash: String,
    attach_id: String,
    terminal_id: String,
    write: bool,
    start: u64,
}

impl Pump {
    async fn run(self, pty: std::sync::Arc<dyn crate::PtyApi>, tx: mpsc::Sender<Bytes>, mut rx: broadcast::Receiver<Vec<u8>>, replay: Vec<u8>) {
        let hello = json!({ "write": self.write, "start": self.start, "maxSeconds": STREAM_MAX.as_secs() });
        let reason = self.pump(&pty, &tx, &mut rx, replay, hello).await;
        let opened = self.state.remote.terminals.remove(&self.attach_id);
        let bytes = opened.as_ref().map_or(0, |a| a.input_bytes);
        let _ = tx.send(sse("end", &json!({ "reason": reason }).to_string())).await;
        log(
            &self.state,
            format!("A terminal view ended ({reason})"),
            "ok",
            json!({ "terminal": self.terminal_id, "request": self.attach_id, "reason": reason, "inputBytes": bytes }),
        );
    }

    /// Sends the replay, then live output, until something ends the view. Returns why.
    async fn pump(&self, pty: &std::sync::Arc<dyn crate::PtyApi>, tx: &mpsc::Sender<Bytes>, rx: &mut broadcast::Receiver<Vec<u8>>, replay: Vec<u8>, hello: Value) -> &'static str {
        if tx.send(sse("hello", &hello.to_string())).await.is_err() || !send_output(tx, &replay).await {
            return "closed";
        }
        let deadline = tokio::time::Instant::now() + STREAM_MAX;
        let mut tick = tokio::time::interval(Duration::from_secs(1));
        let mut last_sent = tokio::time::Instant::now();
        loop {
            tokio::select! {
                _ = tx.closed() => return "closed",
                _ = tick.tick() => {
                    if let Err(why) = device_standing(&self.state, &self.session_id, &self.token_hash) {
                        return why;
                    }
                    let now = tokio::time::Instant::now();
                    if now >= deadline {
                        return "limit";
                    }
                    if now.duration_since(last_sent) >= KEEPALIVE {
                        if tx.send(Bytes::from_static(b": keepalive\n\n")).await.is_err() {
                            return "closed";
                        }
                        last_sent = now;
                    }
                }
                got = rx.recv() => match got {
                    Ok(bytes) => {
                        if !send_output(tx, &bytes).await {
                            return "closed";
                        }
                        last_sent = tokio::time::Instant::now();
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        // Fell behind: start over from a fresh snapshot rather than show a screen with a hole in it.
                        let Some(((_, fresh_rx, snapshot), _flow, resume)) = pty.attach_from(&self.terminal_id, None) else { return "exited" };
                        *rx = fresh_rx;
                        let reset = json!({ "start": resume.map_or(0, |r| r.start) });
                        if tx.send(sse("reset", &reset.to_string())).await.is_err() || !send_output(tx, &snapshot).await {
                            return "closed";
                        }
                    }
                    Err(broadcast::error::RecvError::Closed) => {
                        let code = pty.exit_status(&self.terminal_id).flatten();
                        let _ = tx.send(sse("exit", &json!({ "code": code }).to_string())).await;
                        return "exited";
                    }
                },
            }
        }
    }
}

async fn send_output(tx: &mpsc::Sender<Bytes>, bytes: &[u8]) -> bool {
    for chunk in bytes.chunks(CHUNK) {
        let data = base64::engine::general_purpose::STANDARD.encode(chunk);
        if tx.send(sse("out", &data)).await.is_err() {
            return false;
        }
    }
    true
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct InputBody {
    data: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
}

/// `POST …/terminal/{attach}/input`: type into, or resize, a view that was allowed to type.
pub(super) async fn http_input(
    State(s): State<S>,
    Path((session_id, attach_id)): Path<(String, String)>,
    headers: HeaderMap,
    JsonBody(body): JsonBody<InputBody>,
) -> ApiResult<Json<Value>> {
    let (device_id, _) = verify_direct_client(&s, &session_id, &headers, None)?;
    let mut sends = Vec::new();
    if let Some(data) = &body.data {
        if data.len() > INPUT_MAX {
            return Err(err(ErrorCode::InvalidInput, "That is too much to type at once."));
        }
        sends.push(PtyInput::Data(data.as_bytes().to_vec()));
    }
    match (body.cols, body.rows) {
        (Some(cols), Some(rows)) => sends.push(PtyInput::Resize { cols: cols.clamp(1, 500), rows: rows.clamp(1, 500) }),
        (None, None) => {}
        _ => return Err(err(ErrorCode::InvalidInput, "Send both columns and rows to resize.")),
    }
    if sends.is_empty() {
        return Err(err(ErrorCode::InvalidInput, "Nothing to send."));
    }
    let mut map = s.remote.terminals.map();
    let a = map.get_mut(&attach_id).filter(|a| a.device_id == device_id).ok_or_else(|| err(ErrorCode::NotFound, "No such terminal view."))?;
    if !a.write {
        return Err(forbidden("This terminal view is view only."));
    }
    let Phase::Live(Some(input)) = &a.phase else {
        return Err(err(ErrorCode::Conflict, "Open the terminal view first."));
    };
    let input = input.clone();
    for item in sends {
        if let PtyInput::Data(d) = &item {
            a.input_bytes += d.len() as u64;
        }
        if input.send(item).is_err() {
            return Err(err(ErrorCode::NotFound, "That terminal has ended."));
        }
    }
    Ok(Json(json!({ "ok": true })))
}

/// Whether the answer to a request came from a surface on the computer itself: Mini's own window (no surface named), the
/// menu bar, the island or the dashboard. A phone, its lock screen, a chat channel or the command line is not.
fn decided_on_computer(detail: &Value) -> bool {
    matches!(detail["decidedVia"].as_str(), None | Some("menubar" | "island" | "dashboard"))
}

/// Whether the phone is still inside the minute it was given to open a view the computer allowed.
fn within_open_window(decided_at: Option<i64>, now: i64) -> bool {
    decided_at.is_some_and(|at| now - at <= OPEN_WINDOW_MS)
}

#[cfg(test)]
#[path = "pty_tests.rs"]
mod tests;
