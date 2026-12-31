//! WebSockets: events (CONTRACT § 7) and PTY I/O.

use crate::auth::Caller;
use crate::backends::{PtyInput, PtyResume};
use crate::error::{err, ApiResult};
use crate::state::{Frame, FRAME_EVENT, S};
use crate::{apps, dispatch};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Extension, Path, RawQuery, State};
use axum::response::Response;
use mini_contract::{Actor, ErrorCode, Event};
use mini_store::TokenKind;
use std::sync::Arc;
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::broadcast::Receiver;
use std::collections::HashMap;

/// Which events a caller may see.
pub fn visible(caller: &Caller, ev: &Event) -> bool {
    if ev.kind == crate::caps::OPEN_HERE_EVENT {
        return caller.is_shell();
    }
    // Channels are set up and read on this computer only (`channels::routes`): a relay session is the person, and
    // is still refused there, so it is not told when one changes either. Nor is a surface, or any app.
    if ev.kind == crate::channels::CHANGED_EVENT {
        return caller.is_user() && caller.relay_session.is_none() && caller.surface.is_none();
    }
    if caller.is_user() {
        return true;
    }
    let request_actor = || ev.payload.get("request").and_then(|r| r.get("actor"));
    match &caller.actor {
        Actor::App { app_id } | Actor::Agent { app_id, .. } => {
            if ev.app_id.as_deref() == Some(app_id.as_str()) {
                return true;
            }
            match ev.kind.as_str() {
                // `memoryPressure` carries only `{ level }`; apps (the Browser) use it to shed memory.
                "context.changed" | "engine.changed" | "engine.progress" | "memoryPressure" => true,
                "models.changed" => app_id == "dev.mini.agent",
                "request.created" | "request.decided" => request_actor().is_some_and(|a| {
                    let kind = a.get("kind").and_then(|v| v.as_str());
                    let matches_kind = match kind {
                        Some("app") => true,
                        Some("agent") => a.get("runId").and_then(|v| v.as_str()).is_some(),
                        _ => false,
                    };
                    matches_kind && a.get("appId").and_then(|v| v.as_str()) == Some(app_id.as_str())
                }),
                _ => false,
            }
        }
        Actor::External { agent_id, name } => match ev.kind.as_str() {
            "context.changed" | "apps.changed" => true,
            "request.created" | "request.decided" => request_actor().is_some_and(|a| {
                a.get("kind").and_then(|v| v.as_str()) == Some("external")
                    && a.get("agentId").and_then(|v| v.as_str()) == Some(agent_id.as_str())
                    && a.get("name").and_then(|v| v.as_str()) == Some(name.as_str())
            }),
            _ => false,
        },
        _ => false,
    }
}

/// The open event sockets that hear `action.ui_invoke`: a window's shell (or the person's session from elsewhere) hears it for
/// every app, a view of an app for its own. With none, nobody can answer such an action (`dispatch::execute`).
#[derive(Clone)]
pub struct Listeners(Arc<tokio::sync::watch::Sender<HashMap<Option<String>, usize>>>);

impl Default for Listeners {
    fn default() -> Self {
        Self(Arc::new(tokio::sync::watch::Sender::new(HashMap::new())))
    }
}

/// One socket of [`Listeners`], counted while this lives.
struct Listening(Listeners, Option<String>);

impl Listeners {
    fn add(&self, caller: &Caller) -> Option<Listening> {
        let of = match &caller.actor {
            _ if caller.is_user() => None,
            Actor::App { app_id } => Some(app_id.clone()),
            _ => return None,
        };
        self.0.send_modify(|m| *m.entry(of.clone()).or_default() += 1);
        Some(Listening(self.clone(), of))
    }

    /// Whether somebody hears an action of `app_id`, waiting up to `patience` for a window that is just opening or reconnecting.
    pub(crate) async fn hears(&self, app_id: &str, patience: std::time::Duration) -> bool {
        let app = Some(app_id.to_string());
        let mut rx = self.0.subscribe();
        let heard = async { rx.wait_for(|m| m.contains_key(&None) || m.contains_key(&app)).await.is_ok() };
        tokio::time::timeout(patience, heard).await.unwrap_or(false)
    }
}

impl Drop for Listening {
    fn drop(&mut self) {
        self.0 .0.send_modify(|m| {
            if let Some(n) = m.get_mut(&self.1) {
                *n -= 1;
                if *n == 0 {
                    m.remove(&self.1);
                }
            }
        });
    }
}

/// Does this caller's event stream keep the host's notification decision running ([`crate::delivery::RemoteReader`])?
/// A Relay session that receives `notification.shown`, full or read-only: a client that raises this host's
/// notifications itself. Whoever receives the event keeps the decision running, so what is decided reaches it; a
/// read-only reader changes no setting by doing so. The local shell has the host's own notifier for that.
pub(crate) fn reads_notices(caller: &Caller) -> bool {
    caller.relay_session.is_some() && visible(caller, &Event::new(crate::delivery::SHOWN_EVENT, serde_json::Value::Null))
}

pub async fn events(
    State(s): State<S>,
    caller: Caller,
    delivery: Option<Extension<crate::delivery::Delivery>>,
    RawQuery(query): RawQuery,
    ws: WebSocketUpgrade,
) -> Response {
    let delivery = delivery.map(|Extension(d)| d).filter(|_| reads_notices(&caller));
    let binary_frames = asks_binary_frames(query.as_deref());
    ws.on_upgrade(move |socket| events_loop(s, caller, delivery, binary_frames, socket))
}

/// A socket opened with `?frames=binary` takes each `webview.frame` as one binary message in the form of
/// [`frame_wire`](crate::engines::chromium::frame_wire) when the frame can be carried that way, and as the text event
/// otherwise, so it must read both. Every other message stays text. Sockets without it get text frames, as before.
/// Chosen at connect time, not by `events.sub`, because it is what the client can decode, not what it wants to see.
fn asks_binary_frames(query: Option<&str>) -> bool {
    query.is_some_and(|q| q.split('&').any(|pair| pair == "frames=binary"))
}

/// The message that carries `frame` to a socket: binary when the socket asked for that and the frame has the form.
fn frame_message(frame: &Frame, binary: bool) -> Message {
    match (&frame.binary, binary) {
        (Some(bytes), true) => Message::Binary(bytes.clone()),
        _ => Message::Text(frame.text().unwrap_or_default()),
    }
}

/// Can this caller's event stream read `remote.state`, so it counts as a [`crate::remote::StateReader`]? The test
/// `visible` makes for each update: user streams (the shell, Relay sessions, the CLI) and Remote's own app and agent
/// tokens; no other app, agent or external caller.
fn reads_remote_state(caller: &Caller) -> bool {
    caller.is_user()
        || matches!(&caller.actor, Actor::App { app_id } | Actor::Agent { app_id, .. }
            if app_id == crate::remote::REMOTE_APP_ID)
}

/// A user stream's `{"type":"remote.events","active":bool}`: whether it still has a Remote view that reads
/// `remote.state`. Legacy clients receive updates without sending a message.
fn remote_events_ctl(text: &str) -> Option<bool> {
    if text.len() > 256 || !text.contains("\"remote.events\"") {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    if v.get("type")?.as_str()? != "remote.events" {
        return None;
    }
    v.get("active")?.as_bool()
}

/// Maps known platform event types to a single bit in a `u64` mask for O(1) sub-nanosecond topic filtering.
#[inline]
fn event_kind_bit(kind: &str) -> Option<u64> {
    let idx: u32 = match kind {
        "hello" => 0,
        "events.lagged" => 1,
        "storage.changed" => 2,
        "context.changed" => 3,
        "apps.changed" => 4,
        "agents.changed" => 5,
        "engine.changed" => 6,
        "engine.progress" => 7,
        "memoryPressure" => 8,
        "models.changed" => 9,
        "request.created" => 10,
        "request.decided" => 11,
        "webview.event" => 12,
        "webview.frame" => 13,
        "activity.logged" => 14,
        "trust.changed" => 15,
        "remote.state" => 16,
        "relay.status" => 17,
        "relay.sessions" => 18,
        "relay.sessions.changed" => 19,
        "notification.shown" => 20,
        PRESENCE_EVENT => 21,
        "view.open.here" => 22,
        "channels.changed" => 23,
        "sidebar.changed" => 24,
        "layout.changed" => 25,
        "widgets.changed" => 26,
        "settings.changed" => 27,
        "grants.changed" => 28,
        "rules.changed" => 29,
        "sessions.changed" => 30,
        "skills.changed" => 31,
        "surfaces.changed" => 32,
        "updates.changed" => 33,
        "proactive.changed" => 34,
        "bgwork.changed" => 35,
        "vault.changed" => 36,
        "portal.changed" => 37,
        "policy.changed" => 38,
        "workspaces.changed" => 39,
        "accounts.changed" => 40,
        "history.changed" => 41,
        "pty.exit" => 42,
        "activity.appended" => 43,
        _ => return None,
    };
    Some(1u64 << idx)
}

/// Compact topic set: 1 `u64` bitmask for all known platform event types + sorted boxed slice for custom kinds.
/// 24 bytes per connection when only known event types are used (vs ~600+ bytes for `HashSet<String>`).
#[derive(Debug, Default, PartialEq, Eq)]
struct TopicSet {
    bits: u64,
    extra: Option<Box<[Box<str>]>>,
}

impl TopicSet {
    fn from_iter<'a>(iter: impl IntoIterator<Item = &'a str>) -> Self {
        let mut bits = 0u64;
        let mut extra: Vec<Box<str>> = Vec::new();
        for kind in iter {
            if let Some(bit) = event_kind_bit(kind) {
                bits |= bit;
            } else {
                extra.push(kind.into());
            }
        }
        let extra = if extra.is_empty() {
            None
        } else {
            extra.sort_unstable();
            extra.dedup();
            Some(extra.into_boxed_slice())
        };
        Self { bits, extra }
    }

    #[inline]
    fn is_empty(&self) -> bool {
        self.bits == 0 && self.extra.is_none()
    }

    #[inline]
    fn contains(&self, kind: &str) -> bool {
        if let Some(bit) = event_kind_bit(kind) {
            return (self.bits & bit) != 0;
        }
        match &self.extra {
            Some(list) => list.binary_search_by(|s| s.as_ref().cmp(kind)).is_ok(),
            None => false,
        }
    }
}

/// The event types a socket asked for.
#[derive(Debug, Default, PartialEq, Eq)]
enum Topics {
    /// Every type: the default, and what `"*"` asks for.
    #[default]
    All,
    /// Only these types.
    Only(TopicSet),
    /// Every type but these (`"*"` with `except`).
    Except(TopicSet),
}

/// A socket's `{"type":"events.sub","types":[...]}`: from then on it is sent only events of those types (plus `hello`
/// and `events.lagged`), `"*"` meaning all. With `"*"`, an optional `"except":[...]` leaves those types out: a client
/// that reads nearly everything (the shell) can drop the few high-rate types nobody in it reads. With a list, `except`
/// is subtracted from it. Any caller may send it, to narrow what it already may see; a socket that never does keeps
/// receiving every visible event, as legacy clients expect. `None` for any other message, or a malformed one (which
/// leaves the socket's topics as they were).
fn events_sub(text: &str) -> Option<Topics> {
    const MAX_TEXT: usize = 8 * 1024;
    const MAX_TYPES: usize = 256;
    const MAX_TYPE: usize = 128;
    fn names(v: Option<&serde_json::Value>) -> Option<Vec<&str>> {
        let Some(v) = v else { return Some(Vec::new()) };
        let list = v.as_array().filter(|l| l.len() <= MAX_TYPES)?;
        list.iter().map(|t| t.as_str().filter(|t| t.len() <= MAX_TYPE)).collect()
    }
    if text.len() > MAX_TEXT || !text.contains("\"events.sub\"") {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    if v.get("type")?.as_str()? != "events.sub" {
        return None;
    }
    let types = names(Some(v.get("types")?))?;
    let except = TopicSet::from_iter(names(v.get("except"))?);
    if types.contains(&"*") {
        return Some(if except.is_empty() { Topics::All } else { Topics::Except(except) });
    }
    Some(Topics::Only(TopicSet::from_iter(types.into_iter().filter(|t| !except.contains(t)))))
}

#[inline]
fn wants(topics: &Topics, kind: &str) -> bool {
    match topics {
        Topics::All => true,
        Topics::Only(t) => t.contains(kind),
        Topics::Except(t) => !t.contains(kind),
    }
}

/// Upper bound for writing a single WebSocket message before treating a remote peer as stalled.
const WS_SEND_LIMIT: std::time::Duration = std::time::Duration::from_secs(10);
/// Keepalive ping cadence so remote proxies and Cloudflare tunnels do not drop idle event or PTY sockets.
const WS_PING_EVERY: std::time::Duration = std::time::Duration::from_secs(20);

async fn ws_send(socket: &mut WebSocket, msg: Message) -> bool {
    matches!(tokio::time::timeout(WS_SEND_LIMIT, socket.send(msg)).await, Ok(Ok(())))
}

async fn ws_send_batch(socket: &mut WebSocket, msgs: &mut Vec<Message>) -> bool {
    use futures_util::SinkExt as _;
    let fut = async {
        for msg in msgs.drain(..) {
            socket.feed(msg).await?;
        }
        socket.flush().await
    };
    let ok = matches!(tokio::time::timeout(WS_SEND_LIMIT, fut).await, Ok(Ok(())));
    msgs.clear();
    ok
}

#[derive(serde::Deserialize)]
struct FrameAckMsg<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    id: &'a str,
    seq: u64,
    #[serde(default)]
    generation: Option<u64>,
}

#[inline]
fn take_quoted<'a>(cur: &mut &'a str) -> Option<&'a str> {
    let b = cur.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c == b'"' {
            let s = &(*cur)[..i];
            *cur = &(*cur)[i + 1..];
            return Some(s);
        }
        if c == b'\\' {
            return None;
        }
        i += 1;
    }
    None
}

#[inline]
fn take_u64(cur: &mut &str) -> Option<u64> {
    let b = cur.as_bytes();
    let mut i = 0;
    let mut v: u64 = 0;
    while i < b.len() && b[i].is_ascii_digit() {
        v = v.checked_mul(10)?.checked_add(u64::from(b[i] - b'0'))?;
        i += 1;
    }
    if i == 0 {
        return None;
    }
    *cur = &(*cur)[i..];
    Some(v)
}

#[inline]
fn take_f64(cur: &mut &str) -> Option<f64> {
    let b = cur.as_bytes();
    let mut i = 0;
    // Fast integer path (99% of coordinates and sizes are whole numbers — avoids core::str::parse::<f64>!).
    let neg = if !b.is_empty() && b[0] == b'-' {
        i = 1;
        true
    } else {
        false
    };
    let mut int_val: i64 = 0;
    let start_digits = i;
    while i < b.len() && b[i].is_ascii_digit() {
        int_val = int_val.wrapping_mul(10).wrapping_add(i64::from(b[i] - b'0'));
        i += 1;
    }
    if i > start_digits && (i - start_digits) <= 15 && (i >= b.len() || !matches!(b[i], b'.' | b'e' | b'E')) {
        *cur = &(*cur)[i..];
        return Some(if neg { -(int_val as f64) } else { int_val as f64 });
    }
    while i < b.len() && matches!(b[i], b'0'..=b'9' | b'.' | b'-' | b'+' | b'e' | b'E') {
        i += 1;
    }
    if i == 0 {
        return None;
    }
    let v = (*cur)[..i].parse::<f64>().ok()?;
    *cur = &(*cur)[i..];
    Some(v)
}

fn frame_ack_ctl(t: &str) -> Option<(&str, u64, Option<u64>)> {
    // Single-pass zero-allocation parser for SDK format: {"type":"frame.ack","id":"...","seq":N,"generation":G}
    if let Some(mut cur) = t.strip_prefix(r#"{"type":"frame.ack","id":""#) {
        if let Some(id) = take_quoted(&mut cur) {
            if let Some(rest) = cur.strip_prefix(r#","seq":"#) {
                cur = rest;
                if let Some(seq) = take_u64(&mut cur) {
                    if cur == "}" {
                        return Some((id, seq, None));
                    }
                    if let Some(rest) = cur.strip_prefix(r#","generation":"#) {
                        cur = rest;
                        if let Some(g) = take_u64(&mut cur) {
                            if cur == "}" {
                                return Some((id, seq, Some(g)));
                            }
                        }
                    }
                }
            }
        }
    }
    if !t.contains("\"frame.ack\"") {
        return None;
    }
    let msg: FrameAckMsg<'_> = serde_json::from_str(t).ok()?;
    (msg.kind == "frame.ack").then_some((msg.id, msg.seq, msg.generation))
}

/// Single-pass zero-allocation parser for single-wheel `frame.input` WS messages emitted by `EventsSocket.sendFrameInput`.
/// Returns `(id, view_instance, x, y, deltaX, deltaY, modifiers)`.
#[allow(clippy::type_complexity)] // one-off tuple of parsed fields, documented above
fn frame_wheel_fast_ctl(t: &str) -> Option<(&str, Option<&str>, f64, f64, f64, f64, u64)> {
    let mut cur = t.strip_prefix(r#"{"type":"frame.input","id":""#)?;
    let id = take_quoted(&mut cur)?;
    cur = cur.strip_prefix(r#","events":[{"type":"wheel","x":"#)?;
    let x = take_f64(&mut cur)?;
    cur = cur.strip_prefix(r#","y":"#)?;
    let y = take_f64(&mut cur)?;
    cur = cur.strip_prefix(r#","deltaX":"#)?;
    let dx = take_f64(&mut cur)?;
    cur = cur.strip_prefix(r#","deltaY":"#)?;
    let dy = take_f64(&mut cur)?;
    cur = cur.strip_prefix(r#","modifiers":"#)?;
    let mods = take_u64(&mut cur)?;
    cur = cur.strip_prefix("}]")?;
    // Optional trailing ,"scroll":"..." and ,"viewInstance":"..."
    if let Some(rest) = cur.strip_prefix(r#","scroll":""#) {
        cur = rest;
        let _ = take_quoted(&mut cur)?;
    }
    let vi = if let Some(rest) = cur.strip_prefix(r#","viewInstance":""#) {
        cur = rest;
        Some(take_quoted(&mut cur)?)
    } else {
        None
    };
    (cur == "}").then_some((id, vi, x, y, dx, dy, mods))
}

/// Single-pass zero-allocation parser for single-mouse `frame.input` WS messages emitted by `EventsSocket.sendFrameInput`.
/// Returns `(id, view_instance, action, x, y, button, buttons, clickCount, modifiers)`.
#[allow(clippy::type_complexity)]
fn frame_mouse_fast_ctl(t: &str) -> Option<(&str, Option<&str>, &str, f64, f64, &str, u64, u64, u64)> {
    let mut cur = t.strip_prefix(r#"{"type":"frame.input","id":""#)?;
    let id = take_quoted(&mut cur)?;
    cur = cur.strip_prefix(r#","events":[{"type":"mouse","action":""#)?;
    let action = take_quoted(&mut cur)?;
    cur = cur.strip_prefix(r#","x":"#)?;
    let x = take_f64(&mut cur)?;
    cur = cur.strip_prefix(r#","y":"#)?;
    let y = take_f64(&mut cur)?;
    cur = cur.strip_prefix(r#","button":""#)?;
    let btn = take_quoted(&mut cur)?;
    cur = cur.strip_prefix(r#","buttons":"#)?;
    let buttons = take_u64(&mut cur)?;
    cur = cur.strip_prefix(r#","clickCount":"#)?;
    let click_count = take_u64(&mut cur)?;
    cur = cur.strip_prefix(r#","modifiers":"#)?;
    let mods = take_u64(&mut cur)?;
    cur = cur.strip_prefix("}]")?;
    let vi = if let Some(rest) = cur.strip_prefix(r#","viewInstance":""#) {
        cur = rest;
        Some(take_quoted(&mut cur)?)
    } else {
        None
    };
    (cur == "}").then_some((id, vi, action, x, y, btn, buttons, click_count, mods))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct FrameInputMsg {
    #[serde(rename = "type")]
    kind: String,
    id: String,
    events: Vec<serde_json::Value>,
    #[serde(default)]
    scroll: Option<String>,
    #[serde(default)]
    view_instance: Option<String>,
}

fn frame_input_ctl(t: &str) -> Option<FrameInputMsg> {
    if !t.contains("\"frame.input\"") {
        return None;
    }
    let msg: FrameInputMsg = serde_json::from_str(t).ok()?;
    (msg.kind == "frame.input").then_some(msg)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct FrameBoundsMsg<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    id: &'a str,
    w: f64,
    h: f64,
    #[serde(default)]
    scale: Option<f64>,
    #[serde(default)]
    view_instance: Option<&'a str>,
}

#[allow(clippy::type_complexity)] // one-off tuple of parsed fields
fn frame_bounds_ctl(t: &str) -> Option<(&str, (u32, u32), Option<f64>, Option<&str>)> {
    // Single-pass zero-allocation parser for SDK format: {"type":"frame.bounds","id":"...","w":W,"h":H,"scale":S,"viewInstance":"..."}
    if let Some(mut cur) = t.strip_prefix(r#"{"type":"frame.bounds","id":""#) {
        if let Some(id) = take_quoted(&mut cur) {
            if let Some(rest) = cur.strip_prefix(r#","w":"#) {
                cur = rest;
                if let Some(w) = take_f64(&mut cur) {
                    if let Some(rest) = cur.strip_prefix(r#","h":"#) {
                        cur = rest;
                        if let Some(h) = take_f64(&mut cur) {
                            let scale = if let Some(rest) = cur.strip_prefix(r#","scale":"#) {
                                cur = rest;
                                take_f64(&mut cur).filter(|s| s.is_finite() && *s > 0.0 && *s <= 8.0)
                            } else {
                                None
                            };
                            let vi = if let Some(rest) = cur.strip_prefix(r#","viewInstance":""#) {
                                cur = rest;
                                take_quoted(&mut cur)
                            } else {
                                None
                            };
                            if cur == "}" && w.is_finite() && h.is_finite() {
                                let size = (w.round().clamp(1.0, 8192.0) as u32, h.round().clamp(1.0, 8192.0) as u32);
                                return Some((id, size, scale, vi));
                            }
                        }
                    }
                }
            }
        }
    }
    if !t.contains("\"frame.bounds\"") {
        return None;
    }
    let msg: FrameBoundsMsg<'_> = serde_json::from_str(t).ok()?;
    if msg.kind != "frame.bounds" || !msg.w.is_finite() || !msg.h.is_finite() {
        return None;
    }
    let size = (msg.w.round().clamp(1.0, 8192.0) as u32, msg.h.round().clamp(1.0, 8192.0) as u32);
    let scale = msg.scale.filter(|s| s.is_finite() && *s > 0.0 && *s <= 8.0);
    Some((msg.id, size, scale, msg.view_instance))
}

#[derive(serde::Deserialize)]
struct FramePagesMsg {
    #[serde(rename = "type")]
    kind: String,
    ids: Vec<String>,
}

/// Optional per-view page filter (`{"type":"frames.pages","ids":["cr_..."]}`). When set, this socket only receives
/// frames for the listed page ids, eliminating redundant cross-view frame traffic in split panes.
fn frames_pages_ctl(t: &str) -> Option<Vec<String>> {
    if !t.contains("\"frames.pages\"") {
        return None;
    }
    let msg: FramePagesMsg = serde_json::from_str(t).ok()?;
    (msg.kind == "frames.pages").then_some(msg.ids)
}

#[inline]
fn wants_page(filter: Option<&[String]>, frame: &crate::state::Frame) -> bool {
    match filter {
        None => true,
        Some(ids) => frame.page_id().is_some_and(|id| ids.iter().any(|p| p == id)),
    }
}

const PRESENCE_EVENT: &str = "portal.collab.presence";

fn people_heard(s: &S, caller: &Caller) -> Vec<Message> {
    let heard = s.people_here.lock().map(|h| h.heard(mini_contract::now_ms())).unwrap_or_default();
    heard.into_iter().map(|p| Event::new(PRESENCE_EVENT, p)).filter(|e| visible(caller, e))
        .filter_map(|e| serde_json::to_string(&e).ok()).map(|t| Message::Text(t.into())).collect()
}

async fn events_loop(s: S, caller: Caller, delivery: Option<crate::delivery::Delivery>, binary: bool, mut socket: WebSocket) {
    let _open = crate::metrics::ws_guard(crate::metrics::WsKind::Events);
    // Held while this stream is open, dropped with it however it ends.
    let _reader = delivery.map(|d| d.remote_reader());
    tokio::select! {
        biased;
        _ = crate::auth::wait_until_invalid(&s, &caller.token_hash) => {},
        _ = async {
            let frame_app = match &caller.actor { Actor::App { app_id } | Actor::Agent { app_id, .. } => Some(app_id.as_str()), _ => None };
            // App/agent sockets subscribe to their own per-app channel + cross-app shared channel,
            // eliminating O(N_conns) wakeups on other apps' events. User/external sockets subscribe globally.
            let (mut rx, mut shared_rx) = match frame_app {
                Some(app_id) if !caller.is_user() => {
                    let (app_rx, s_rx) = s.wire.subscribe_app(app_id);
                    (app_rx, Some(s_rx))
                }
                _ => (s.wire.subscribe(), None),
            };
            // What this socket asked for (`events_sub`): every type until it says otherwise.
            let mut topics = Topics::All;
            // Counted (after subscribing) while it hears the actions a view answers.
            let mut _listening = s.listeners.add(&caller);
            // Counted (after subscribing) while this stream may read `remote.state`; see `remote_events_ctl`.
            let mut remote_reader = reads_remote_state(&caller).then(|| s.remote.state_reader());
            let mut explicit_remote_interest = None;
            let mut told_people = false;
            // Frames go only to their owning app's tokens: the shell and external agents never subscribe.
            let mut frames = frame_app.map(|_| s.frames.subscribe());
            // Optional per-view page filter (`frames.pages`): None = legacy app-wide delivery.
            let mut frame_pages: Option<Vec<String>> = None;
            // Counted while this socket takes binary frames and wants frames at all, so frames are encoded only for a reader.
            let binary = binary && frames.is_some();
            let mut binary_guard = binary.then(|| s.binary_frames());
            let mut live = crate::auth::LiveCheck::new(&s, &caller.token_hash);
            let hello = Event::new("hello", serde_json::json!({ "actor": caller.actor }));
            if !ws_send(&mut socket, Message::Text(serde_json::to_string(&hello).unwrap_or_default().into())).await {
                return;
            }
            let mut ping = tokio::time::interval(WS_PING_EVERY);
            ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            ping.tick().await;
            let mut batch: Vec<Message> = Vec::new();
            'events: loop {
                if !live.is_live() { break; }
                tokio::select! {
                    biased;
                    msg = socket.recv() => match msg {
                        Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                        Some(Ok(Message::Ping(p))) => { if !ws_send(&mut socket, Message::Pong(p)).await { break; } }
                        Some(Ok(Message::Text(t))) => {
                            if let (Some(app), Some((id, seq, generation))) = (frame_app, frame_ack_ctl(&t)) {
                                if let Some(cr) = s.frame_source.get().and_then(std::sync::Weak::upgrade) {
                                    let _ = cr.frame_ack(id, app, seq, generation);
                                }
                                continue;
                            }
                            if let (Some(app), Some((id, vi, x, y, dx, dy, mods))) = (frame_app, frame_wheel_fast_ctl(&t)) {
                                if let Some(cr) = s.frame_source.get().and_then(std::sync::Weak::upgrade) {
                                    let _ = cr.input_wheel_fast(id, app, vi, x, y, dx, dy, mods);
                                }
                                continue;
                            }
                            if let (Some(app), Some((id, vi, action, x, y, btn, buttons, cc, mods))) = (frame_app, frame_mouse_fast_ctl(&t)) {
                                if let Some(cr) = s.frame_source.get().and_then(std::sync::Weak::upgrade) {
                                    let _ = cr.input_mouse_fast(id, app, vi, action, x, y, btn, buttons, cc, mods);
                                }
                                continue;
                            }
                            if let (Some(app), Some(msg)) = (frame_app, frame_input_ctl(&t)) {
                                if let Some(cr) = s.frame_source.get().and_then(std::sync::Weak::upgrade) {
                                    let scroll = match msg.scroll.as_deref() {
                                        Some("start") => Some(crate::engines::chromium::ScrollPhase::Start),
                                        Some("end") => Some(crate::engines::chromium::ScrollPhase::End),
                                        _ => None,
                                    };
                                    let _ = cr.input_fast(&msg.id, app, msg.view_instance.as_deref(), &msg.events, scroll);
                                }
                                continue;
                            }
                            if let (Some(app), Some((id, size, scale, vi))) = (frame_app, frame_bounds_ctl(&t)) {
                                if let Some(cr) = s.frame_source.get().and_then(std::sync::Weak::upgrade) {
                                    let _ = cr.set_bounds_fast(id, app, vi, size, scale);
                                }
                                continue;
                            }
                            if let (Some(app), Some(ids)) = (frame_app, frames_pages_ctl(&t)) {
                                let added: Vec<String> = ids
                                    .iter()
                                    .filter(|id| frame_pages.as_ref().is_some_and(|prev| !prev.iter().any(|p| p == *id)))
                                    .cloned()
                                    .collect();
                                frame_pages = Some(ids);
                                if !added.is_empty() && wants(&topics, FRAME_EVENT) {
                                    if let Some(rx) = frames.as_mut() {
                                        for frame in s.frames_after_lag(app, rx) {
                                            if wants_page(Some(&added), &frame) && !ws_send(&mut socket, frame_message(&frame, binary)).await {
                                                break 'events;
                                            }
                                        }
                                    }
                                }
                                continue;
                            }
                            if let Some(asked) = events_sub(&t) {
                                let had_frames = wants(&topics, FRAME_EVENT);
                                topics = asked;
                                _listening = if wants(&topics, "action.ui_invoke") { s.listeners.add(&caller) } else { None };
                                let wants_frames = wants(&topics, FRAME_EVENT);
                                // Drop frame channel subscription completely while this socket does not want frames,
                                // eliminating 60fps wakeups and Lagged errors on Canvas, Teamboard, Agent, Portal, etc.
                                if !wants_frames {
                                    frames = None;
                                } else if frames.is_none() {
                                    frames = frame_app.map(|_| s.frames.subscribe());
                                }
                                // No binary encoding for a socket that stopped wanting frames; again once it wants them.
                                if binary && wants_frames != binary_guard.is_some() {
                                    binary_guard = wants_frames.then(|| s.binary_frames());
                                }
                                // Frames skipped while it did not want them may include a page's newest, which its viewer
                                // must draw: as after a lag, the newest of each of the app's pages goes now.
                                if !had_frames && wants_frames {
                                    if let (Some(app), Some(rx)) = (frame_app, frames.as_mut()) {
                                        for frame in s.frames_after_lag(app, rx) {
                                            if wants_page(frame_pages.as_deref(), &frame) && !ws_send(&mut socket, frame_message(&frame, binary)).await {
                                                break 'events;
                                            }
                                        }
                                    }
                                }
                                // Once: who a team's people are, heard before this window was there to hear it (people_here.rs).
                                if !told_people && caller.is_user() && wants(&topics, PRESENCE_EVENT) {
                                    told_people = true;
                                    let mut msgs = people_heard(&s, &caller);
                                    if !msgs.is_empty() && !ws_send_batch(&mut socket, &mut msgs).await {
                                        break 'events;
                                    }
                                }
                                continue;
                            }
                            if !caller.is_user() {
                                continue;
                            }
                            let Some(active) = remote_events_ctl(&t) else { continue };
                            if explicit_remote_interest == Some(active) {
                                continue;
                            }
                            explicit_remote_interest = Some(active);
                            if !active {
                                remote_reader = None;
                                continue;
                            }
                            remote_reader.get_or_insert_with(|| s.remote.state_reader());
                            // Refresh once after a pause or reconnect, including changes sent only to other readers.
                            let hint = crate::remote::remote_state_event("resumed");
                            if !ws_send(&mut socket, Message::Text(serde_json::to_string(&hint).unwrap_or_default().into())).await {
                                break;
                            }
                        }
                        Some(Ok(_)) => {}
                    },
                    frame = next_frame(&mut frames) => match frame {
                        Ok(frame) => {
                            if frame_app != Some(frame.app_id.as_str()) || !wants(&topics, FRAME_EVENT) || !wants_page(frame_pages.as_deref(), &frame) {
                                continue;
                            }
                            // Coalesce queued frames per page_id with zero heap allocation on the common single-tab path.
                            let mut first = frame;
                            let mut extra: Option<Vec<std::sync::Arc<crate::state::Frame>>> = None;
                            if let Some(rx_f) = frames.as_mut() {
                                while let Ok(newer) = rx_f.try_recv() {
                                    if frame_app != Some(newer.app_id.as_str()) || !wants_page(frame_pages.as_deref(), &newer) {
                                        continue;
                                    }
                                    if let Some(pid) = newer.page_id() {
                                        if first.page_id() == Some(pid) {
                                            first = newer;
                                            continue;
                                        }
                                        if let Some(list) = extra.as_mut() {
                                            if let Some(slot) = list.iter_mut().find(|f| f.page_id() == Some(pid)) {
                                                *slot = newer;
                                                continue;
                                            }
                                        }
                                    }
                                    extra.get_or_insert_with(Vec::new).push(newer);
                                }
                            }
                            // A token revoked or expired while this socket waited gets no picture.
                            if !live.is_live() {
                                break;
                            }
                            if let Some(list) = extra {
                                batch.clear();
                                batch.push(frame_message(&first, binary));
                                for f in list {
                                    batch.push(frame_message(&f, binary));
                                }
                                if !ws_send_batch(&mut socket, &mut batch).await {
                                    break;
                                }
                            } else if !ws_send(&mut socket, frame_message(&first, binary)).await {
                                break;
                            }
                        }
                        Err(RecvError::Lagged(n)) => {
                            if !live.is_live() {
                                break;
                            }
                            // Frames it never asked for were never sent: nothing was missed.
                            if !wants(&topics, FRAME_EVENT) {
                                continue;
                            }
                            let lag = Event::new("events.lagged", serde_json::json!({ "missed": n }));
                            if !ws_send(&mut socket, Message::Text(serde_json::to_string(&lag).unwrap_or_default().into())).await {
                                break;
                            }
                            // A frame missed may be a page's newest, which a viewer must draw and ack for the page to go on: the
                            // newest of each of the app's pages goes again in their place. Nothing is acked for the app.
                            let (Some(app), Some(rx)) = (frame_app, frames.as_mut()) else { continue };
                            for frame in s.frames_after_lag(app, rx) {
                                if wants_page(frame_pages.as_deref(), &frame) && !ws_send(&mut socket, frame_message(&frame, binary)).await {
                                    break 'events;
                                }
                            }
                        }
                        Err(RecvError::Closed) => break,
                    },
                    ev = next_wire(&mut rx, &mut shared_rx) => match ev {
                        Ok(wire) => {
                            batch.clear();
                            let mut lagged_n: Option<u64> = None;
                            let mut closed = false;
                            let mut cur = Ok(wire);
                            loop {
                                match cur {
                                    Ok(wire) => {
                                        let ev = &wire.event;
                                        if wants(&topics, &ev.kind) && (ev.kind != "remote.state" || remote_reader.is_some()) && visible(&caller, ev) {
                                            if let Some(text) = wire.text(caller.is_user()) {
                                                batch.push(Message::Text(text));
                                            }
                                        }
                                    }
                                    Err(RecvError::Lagged(n)) => { lagged_n = Some(n); break; }
                                    Err(RecvError::Closed) => { closed = true; break; }
                                }
                                if batch.len() >= 32 { break; }
                                match try_recv_wire(&mut rx, &mut shared_rx) {
                                    Ok(next) => cur = Ok(next),
                                    Err(tokio::sync::broadcast::error::TryRecvError::Empty) => break,
                                    Err(tokio::sync::broadcast::error::TryRecvError::Lagged(n)) => { lagged_n = Some(n); break; }
                                    Err(tokio::sync::broadcast::error::TryRecvError::Closed) => { closed = true; break; }
                                }
                            }
                            if let Some(n) = lagged_n {
                                let lag = Event::new("events.lagged", serde_json::json!({ "missed": n }));
                                batch.push(Message::Text(serde_json::to_string(&lag).unwrap_or_default().into()));
                            }
                            if !batch.is_empty() {
                                let ok = if batch.len() == 1 {
                                    ws_send(&mut socket, batch.pop().unwrap()).await
                                } else {
                                    ws_send_batch(&mut socket, &mut batch).await
                                };
                                if !ok { break; }
                            }
                            if closed { break; }
                        }
                        Err(RecvError::Lagged(n)) => {
                            let lag = Event::new("events.lagged", serde_json::json!({ "missed": n }));
                            if !ws_send(&mut socket, Message::Text(serde_json::to_string(&lag).unwrap_or_default().into())).await {
                                break;
                            }
                        }
                        Err(RecvError::Closed) => break,
                    },
                    _ = ping.tick() => {
                        if !ws_send(&mut socket, Message::Ping(axum::body::Bytes::new())).await {
                            break;
                        }
                    }
                }
            }
        } => {},
    }
    let _ = tokio::time::timeout(std::time::Duration::from_secs(1), socket.send(Message::Close(None))).await;
}

async fn next_wire(
    rx: &mut Receiver<Arc<crate::state::WireEvent>>,
    shared: &mut Option<Receiver<Arc<crate::state::WireEvent>>>,
) -> Result<Arc<crate::state::WireEvent>, RecvError> {
    match shared {
        Some(s_rx) => {
            tokio::select! {
                v = rx.recv() => v,
                v = s_rx.recv() => v,
            }
        }
        None => rx.recv().await,
    }
}

#[inline]
fn try_recv_wire(
    rx: &mut Receiver<Arc<crate::state::WireEvent>>,
    shared: &mut Option<Receiver<Arc<crate::state::WireEvent>>>,
) -> Result<Arc<crate::state::WireEvent>, tokio::sync::broadcast::error::TryRecvError> {
    match rx.try_recv() {
        Err(tokio::sync::broadcast::error::TryRecvError::Empty) => match shared {
            Some(s_rx) => s_rx.try_recv(),
            None => Err(tokio::sync::broadcast::error::TryRecvError::Empty),
        },
        other => other,
    }
}

/// The next frame for a socket that takes frames; never, for one that does not.
async fn next_frame(rx: &mut Option<Receiver<Arc<Frame>>>) -> Result<Arc<Frame>, RecvError> {
    match rx {
        Some(rx) => rx.recv().await,
        None => std::future::pending().await,
    }
}

/// A text frame a PTY client sent: control (JSON with a `type`) or, for anything else, typed text.
#[derive(Debug, PartialEq)]
pub(crate) enum PtyCtl {
    Resize { cols: u16, rows: u16 },
    /// The client wants flow control.
    Flow,
    /// The client processed this many more output bytes (implies `Flow`).
    Ack(u64),
    /// Not a control frame: text typed by a client that sends keystrokes as text.
    Text,
}

pub(crate) fn pty_ctl(t: &str) -> PtyCtl {
    // Keystrokes are binary frames; a text frame is control, so skip the JSON parse for ordinary text.
    if !t.starts_with('{') {
        return PtyCtl::Text;
    }
    let Ok(v) = serde_json::from_str::<serde_json::Value>(t) else { return PtyCtl::Text };
    match v["type"].as_str() {
        Some("resize") => match (v["cols"].as_u64(), v["rows"].as_u64()) {
            (Some(c), Some(r)) => PtyCtl::Resize { cols: c.clamp(1, 1000) as u16, rows: r.clamp(1, 1000) as u16 },
            _ => PtyCtl::Text,
        },
        Some("flow") => PtyCtl::Flow,
        Some("ack") => PtyCtl::Ack(v["bytes"].as_u64().unwrap_or(0)),
        _ => PtyCtl::Text,
    }
}

/// The `after` position a reconnecting client named, if it is a plain decimal number. Every other key is ignored
/// (the token travels in the same query), and a value that is not a `u64` in digits means "no position".
pub(crate) fn pty_after(query: Option<&str>) -> Option<u64> {
    let value = query?.split('&').find_map(|pair| pair.strip_prefix("after="))?;
    if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

/// What the host tells a client about the protocol, as the first text frame. Older clients skip unknown control frames; a
/// client that understands `flow` answers `{"type":"flow"}` and then acknowledges what it has processed. `resume` says
/// where the replay that follows starts in the session's output, and whether it continues from the position the client
/// named (`delta`) or is a snapshot that replaces what the client shows.
pub(crate) fn pty_hello(flow: bool, resume: Option<PtyResume>) -> String {
    let mut hello = String::from(r#"{"type":"hello","protocol":2"#);
    if flow {
        hello.push_str(&format!(r#","flow":{{"high":{},"step":{}}}"#, mini_caps::pty_stream::FLOW_HIGH, 32 * 1024));
    }
    if let Some(r) = resume {
        hello.push_str(&format!(r#","resume":{{"start":{},"delta":{}}}"#, r.start, r.delta));
    }
    hello.push('}');
    hello
}

/// Sent to a client that fell too far behind to be caught up: it must drop what it shows, and the next binary frame
/// is a snapshot whose first byte is at stream position `start`.
pub(crate) fn pty_reset_frame(start: u64) -> String {
    format!(r#"{{"type":"reset","start":{start}}}"#)
}

pub(crate) fn pty_exit_frame(code: Option<i32>) -> String {
    match code {
        Some(c) => format!(r#"{{"type":"exit","code":{c}}}"#),
        None => r#"{"type":"exit"}"#.to_string(),
    }
}

pub async fn pty(State(s): State<S>, caller: Caller, Path(id): Path<String>, RawQuery(query): RawQuery, ws: WebSocketUpgrade) -> ApiResult<Response> {
    let app_id = if caller.is_shell() {
        None
    } else {
        if caller.kind == TokenKind::External {
            return Err(err(ErrorCode::Forbidden, "External agents cannot attach to terminals."));
        }
        let app_id = caller.app_id.clone().ok_or_else(|| err(ErrorCode::Forbidden, "Needs an app token."))?;
        let app = apps::find_app(&s, &app_id)?.ok_or_else(|| err(ErrorCode::Forbidden, "App not installed."))?;
        dispatch::grant_constraints(&s, &app, "host.pty")?;
        Some(app_id)
    };
    let pty = s
        .pty
        .clone()
        .ok_or_else(|| err(ErrorCode::UnsupportedRole, "Terminals are not available in this host."))?;
    if let Some(app_id) = app_id.as_deref() {
        // Attaching reads and types into the terminal, so it is held to the owner rule of every `host.pty` call.
        let owner = pty
            .sessions()
            .into_iter()
            .find_map(|(owner, info)| (info["id"] == id.as_str()).then_some(owner))
            .ok_or_else(|| err(ErrorCode::NotFound, "No such terminal session."))?;
        mini_caps::pty::owner_allows(owner.as_deref(), Some(app_id))?;
    }
    let ((input, mut output, replay), mut flow, resume) =
        pty.attach_from(&id, pty_after(query.as_deref())).ok_or_else(|| err(ErrorCode::NotFound, "No such terminal session."))?;
    Ok(ws.on_upgrade(move |mut socket| async move {
        let _open = crate::metrics::ws_guard(crate::metrics::WsKind::Pty);
        tokio::select! {
            biased;
            _ = crate::auth::wait_until_invalid(&s, &caller.token_hash) => {},
            _ = async {
                if (flow.is_some() || resume.is_some()) && !ws_send(&mut socket, Message::Text(pty_hello(flow.is_some(), resume).into())).await {
                    return;
                }
                // Stream position after the last byte sent (`None`: the backend has no positions).
                let mut sent = resume.map(|r| r.start + replay.len() as u64);
                // The client asked for flow control, so a handle that replaces `flow` must gate too.
                let mut flow_on = false;
                if !replay.is_empty() && !ws_send(&mut socket, Message::Binary(replay.into())).await {
                    return;
                }
                let mut live = crate::auth::LiveCheck::new(&s, &caller.token_hash);
                let mut ping = tokio::time::interval(WS_PING_EVERY);
                ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
                ping.tick().await;
                loop {
                    if !live.is_live() { break; }
                    tokio::select! {
                        _ = ping.tick() => {
                            if !ws_send(&mut socket, Message::Ping(axum::body::Bytes::new())).await { break; }
                        }
                        out = output.recv() => match out {
                            Ok(mut bytes) if !bytes.is_empty() => {
                                // Coalesce already-ready PTY bursts (up to 32 KiB) into one WS binary frame to cut syscalls & tunnel framing.
                                let mut pending_end = false;
                                let mut lagged = false;
                                while bytes.len() < 32 * 1024 {
                                    match output.try_recv() {
                                        Ok(more) if !more.is_empty() => bytes.extend_from_slice(&more),
                                        Ok(_) | Err(tokio::sync::broadcast::error::TryRecvError::Closed) => {
                                            pending_end = true;
                                            break;
                                        }
                                        Err(tokio::sync::broadcast::error::TryRecvError::Lagged(_)) => {
                                            lagged = true;
                                            break;
                                        }
                                        Err(tokio::sync::broadcast::error::TryRecvError::Empty) => break,
                                    }
                                }
                                let n = bytes.len() as u64;
                                if !ws_send(&mut socket, Message::Binary(bytes.into())).await { break; }
                                if let Some(p) = sent.as_mut() { *p += n; }
                                if pending_end {
                                    let code = pty.exit_status(&id).flatten();
                                    let _ = ws_send(&mut socket, Message::Text(pty_exit_frame(code).into())).await;
                                    break;
                                }
                                if lagged {
                                    if let Some(p) = sent {
                                        match pty.attach_from(&id, Some(p)) {
                                            None => {
                                                let code = pty.exit_status(&id).flatten();
                                                let _ = ws_send(&mut socket, Message::Text(pty_exit_frame(code).into())).await;
                                                break;
                                            }
                                            Some(((_, caught_up, replay), handle, Some(r))) => {
                                                output = caught_up;
                                                flow = handle;
                                                if flow_on { if let Some(f) = &flow { f.enable(); } }
                                                if !r.delta && !ws_send(&mut socket, Message::Text(pty_reset_frame(r.start).into())).await { break; }
                                                sent = Some(r.start + replay.len() as u64);
                                                if !replay.is_empty() && !ws_send(&mut socket, Message::Binary(replay.into())).await { break; }
                                            }
                                            Some((_, _, None)) => {}
                                        }
                                    }
                                }
                            }
                            // Live receivers get an end marker. An attach after the final snapshot sees a closed receiver.
                            Ok(_) | Err(RecvError::Closed) => {
                                let code = pty.exit_status(&id).flatten();
                                let _ = ws_send(&mut socket, Message::Text(pty_exit_frame(code).into())).await;
                                break;
                            }
                            // This client fell behind and the channel dropped chunks it had not read. With positions,
                            // attach again from where it got to: the new receiver is subscribed under the lock that
                            // produces the replay, so replay + receiver cover everything after `p` exactly once.
                            Err(RecvError::Lagged(_)) => {
                                let Some(p) = sent else { continue };
                                match pty.attach_from(&id, Some(p)) {
                                    None => {
                                        let code = pty.exit_status(&id).flatten();
                                        let _ = ws_send(&mut socket, Message::Text(pty_exit_frame(code).into())).await;
                                        break;
                                    }
                                    Some(((_, caught_up, replay), handle, Some(r))) => {
                                        output = caught_up;
                                        // Dropping the old handle unregisters it.
                                        flow = handle;
                                        if flow_on { if let Some(f) = &flow { f.enable(); } }
                                        // Too far behind for the scrollback: the client starts over from a snapshot.
                                        if !r.delta && !ws_send(&mut socket, Message::Text(pty_reset_frame(r.start).into())).await { break; }
                                        sent = Some(r.start + replay.len() as u64);
                                        if !replay.is_empty() && !ws_send(&mut socket, Message::Binary(replay.into())).await { break; }
                                    }
                                    Some((_, _, None)) => continue,
                                }
                            }
                        },
                        msg = socket.recv() => match msg {
                            // The writer can close before the output stream has drained.
                            Some(Ok(Message::Binary(b))) => { let _ = input.send(PtyInput::Data(b.to_vec())); }
                            Some(Ok(Message::Text(t))) => {
                                let ev = match pty_ctl(t.as_str()) {
                                    PtyCtl::Resize { cols, rows } => PtyInput::Resize { cols, rows },
                                    PtyCtl::Flow => { flow_on = true; if let Some(f) = &flow { f.enable(); } continue; }
                                    PtyCtl::Ack(n) => { flow_on = true; if let Some(f) = &flow { f.enable(); f.ack(n); } continue; }
                                    PtyCtl::Text => PtyInput::Data(t.as_bytes().to_vec()),
                                };
                                let _ = input.send(ev);
                            }
                            Some(Ok(Message::Ping(p))) => { if !ws_send(&mut socket, Message::Pong(p)).await { break; } }
                            Some(Ok(_)) => {}
                            Some(Err(_)) | None => break,
                        },
                    }
                }
            } => {},
        }
        let _ = tokio::time::timeout(std::time::Duration::from_secs(1), socket.send(Message::Close(None))).await;
    }))
}

#[cfg(all(test, unix, feature = "caps"))]
mod pty_attach_tests;

#[cfg(test)]
mod pty_tests {
    use super::*;

    #[test]
    fn engine_lifecycle_is_visible_to_apps_and_agents_but_not_unrelated_private_events() {
        for actor in [Actor::App {app_id:"browser".into()},Actor::Agent {app_id:"browser".into(),run_id:"run".into()}] {
            let caller=Caller {actor,kind:TokenKind::App,app_id:Some("browser".into()),token_hash:String::new(),surface:None,read_only:false,relay_session:None,instance:None,view_authority:None};
            for kind in ["engine.changed","engine.progress","memoryPressure"] {assert!(visible(&caller,&Event::new(kind,serde_json::json!({}))));}
            assert!(!visible(&caller,&Event::new("webview.frame",serde_json::json!({})).for_app("other")));
        }
    }

    /// `notification.shown` is in the same class as `toast` and `request.created`: user callers (the shell, a full or a
    /// read-only relay session) see it; an app-scoped or external caller never does, not even for its own app's notice.
    #[test]
    fn a_shown_notification_reaches_user_callers_only() {
        let shown = || Event::new(crate::delivery::SHOWN_EVENT, serde_json::json!({"id": "n1", "title": "Mini", "body": "hi"}));
        let caller = |actor: Actor, kind: TokenKind, app_id: Option<&str>, read_only: bool, relay: Option<&str>| Caller {
            actor, kind, app_id: app_id.map(Into::into), token_hash: String::new(), surface: None, read_only,
            relay_session: relay.map(Into::into), instance: None, view_authority: None,
        };
        let shell = caller(Actor::User, TokenKind::Shell, None, false, None);
        let full_relay = caller(Actor::User, TokenKind::Shell, None, false, Some("s1"));
        let read_only_relay = caller(Actor::User, TokenKind::Shell, None, true, Some("s2"));
        for c in [&shell, &full_relay, &read_only_relay] {
            assert!(visible(c, &shown()), "{:?}", c.relay_session);
            assert_eq!(visible(c, &shown()), visible(c, &Event::new("toast", serde_json::json!({}))), "same class as toast");
        }
        let app = caller(Actor::App { app_id: "dev.mini.agent".into() }, TokenKind::App, Some("dev.mini.agent"), false, None);
        let agent = caller(Actor::Agent { app_id: "dev.mini.agent".into(), run_id: "r".into() }, TokenKind::AgentRun, Some("dev.mini.agent"), false, None);
        let external = caller(Actor::External { agent_id: "ext".into(), name: "Ext".into() }, TokenKind::External, None, false, None);
        for c in [&app, &agent, &external] {
            assert!(!visible(c, &shown()), "{:?}", c.actor);
        }
    }

    /// `channels.changed` goes where the channels routes answer: the person on this computer (the shell, the CLI). A
    /// Relay session is a user caller and still does not get it, full or read-only; nor does an app or a surface.
    #[test]
    fn a_channel_change_reaches_the_person_on_this_computer_only() {
        let changed = || Event::new(crate::channels::CHANGED_EVENT, serde_json::json!({"id": "telegram"}));
        let caller = |actor: Actor, kind: TokenKind, app_id: Option<&str>, read_only: bool, relay: Option<&str>, surface: Option<&str>| Caller {
            actor, kind, app_id: app_id.map(Into::into), token_hash: String::new(), surface: surface.map(Into::into), read_only,
            relay_session: relay.map(Into::into), instance: None, view_authority: None,
        };
        for kind in [TokenKind::Shell, TokenKind::Cli] {
            assert!(visible(&caller(Actor::User, kind, None, false, None, None), &changed()), "{kind:?}");
        }
        for (read_only, session) in [(false, "s1"), (true, "s2")] {
            let relay = caller(Actor::User, TokenKind::Shell, None, read_only, Some(session), None);
            assert!(!visible(&relay, &changed()), "a relay session ({session}) is told when a channel changes");
            assert!(visible(&relay, &Event::new("toast", serde_json::json!({}))), "and only that is kept from it");
        }
        let app = caller(Actor::App { app_id: "dev.mini.agent".into() }, TokenKind::App, Some("dev.mini.agent"), false, None, None);
        let surface = caller(Actor::App { app_id: "dev.mini.agent".into() }, TokenKind::App, Some("dev.mini.agent"), false, None, Some("panel"));
        let remote_app = caller(Actor::App { app_id: "dev.mini.agent".into() }, TokenKind::App, Some("dev.mini.agent"), false, Some("s1"), None);
        let external = caller(Actor::External { agent_id: "ext".into(), name: "Ext".into() }, TokenKind::External, None, false, None, None);
        for c in [&app, &surface, &remote_app, &external] {
            assert!(!visible(c, &changed()), "{:?}", c.actor);
            assert!(!visible(c, &changed().for_app("dev.mini.agent")), "{:?}", c.actor);
        }
    }

    /// A remote reader (an event stream that keeps a host's notification decision running) is a Relay session that
    /// receives `notification.shown`, full or read-only: not the local shell, never an app, agent or external caller,
    /// whatever relay claim it carries.
    #[test]
    fn a_read_only_sessions_stream_counts_as_a_reader() {
        let caller = |actor: Actor, kind: TokenKind, read_only: bool, relay: Option<&str>| Caller {
            actor, kind, app_id: None, token_hash: String::new(), surface: None, read_only, relay_session: relay.map(Into::into), instance: None, view_authority: None,
        };
        assert!(reads_notices(&caller(Actor::User, TokenKind::Shell, false, Some("s1"))), "a full relay session");
        assert!(reads_notices(&caller(Actor::User, TokenKind::Shell, true, Some("s2"))), "a read-only relay session");
        assert!(!reads_notices(&caller(Actor::User, TokenKind::Shell, false, None)), "the local shell");
        let app = Actor::App { app_id: "dev.mini.agent".into() };
        let agent = Actor::Agent { app_id: "dev.mini.agent".into(), run_id: "r".into() };
        let external = Actor::External { agent_id: "ext".into(), name: "Ext".into() };
        for (actor, kind) in [(app, TokenKind::App), (agent, TokenKind::AgentRun), (external, TokenKind::External)] {
            assert!(!reads_notices(&caller(actor.clone(), kind, false, Some("s3"))), "{actor:?}");
        }
    }

    /// A stream counts as a `remote.state` reader only when it may see the update: users, and Remote's own tokens.
    #[test]
    fn only_streams_that_may_see_remote_state_count_as_its_readers() {
        let caller = |actor: Actor, kind: TokenKind, app_id: Option<&str>, read_only: bool, relay: Option<&str>| Caller {
            actor, kind, app_id: app_id.map(Into::into), token_hash: String::new(), surface: None, read_only, relay_session: relay.map(Into::into), instance: None, view_authority: None,
        };
        let remote = crate::remote::REMOTE_APP_ID;
        assert!(reads_remote_state(&caller(Actor::User, TokenKind::Shell, None, false, None)), "the local shell");
        assert!(reads_remote_state(&caller(Actor::User, TokenKind::Shell, None, true, Some("s1"))), "a read-only relay session");
        assert!(reads_remote_state(&caller(Actor::User, TokenKind::Cli, None, false, None)), "the CLI, which never says");
        assert!(reads_remote_state(&caller(Actor::App { app_id: remote.into() }, TokenKind::App, Some(remote), false, None)));
        assert!(reads_remote_state(&caller(Actor::Agent { app_id: remote.into(), run_id: "r".into() }, TokenKind::AgentRun, Some(remote), false, None)));
        let notes = Actor::App { app_id: "dev.mini.notes".into() };
        let agent = Actor::Agent { app_id: "dev.mini.agent".into(), run_id: "r".into() };
        let external = Actor::External { agent_id: "ext".into(), name: "Ext".into() };
        for (actor, kind) in [(notes, TokenKind::App), (agent, TokenKind::AgentRun), (external, TokenKind::External)] {
            assert!(!reads_remote_state(&caller(actor.clone(), kind, None, false, None)), "{actor:?}");
        }
    }

    #[test]
    fn the_remote_events_message_is_recognised_and_nothing_else_is() {
        assert_eq!(remote_events_ctl(r#"{"type":"remote.events","active":false}"#), Some(false));
        assert_eq!(remote_events_ctl(r#"{"active":true,"type":"remote.events"}"#), Some(true));
        assert_eq!(remote_events_ctl(r#"{"type":"remote.events"}"#), None);
        assert_eq!(remote_events_ctl(r#"{"type":"remote.events","active":"false"}"#), None);
        assert_eq!(remote_events_ctl(r#"{"type":"something-else","active":false}"#), None);
        assert_eq!(remote_events_ctl("remote.events"), None);
        assert_eq!(remote_events_ctl(&format!(r#"{{"type":"remote.events","active":false,"pad":"{}"}}"#, "x".repeat(300))), None);
    }

    #[test]
    fn control_frames_are_recognised_and_typed_text_is_not() {
        assert_eq!(pty_ctl(r#"{"type":"resize","cols":120,"rows":30}"#), PtyCtl::Resize { cols: 120, rows: 30 });
        assert_eq!(pty_ctl(r#"{"type":"resize","cols":0,"rows":99999}"#), PtyCtl::Resize { cols: 1, rows: 1000 }, "clamped");
        assert_eq!(pty_ctl(r#"{"type":"resize","cols":"x"}"#), PtyCtl::Text);
        assert_eq!(pty_ctl(r#"{"type":"flow"}"#), PtyCtl::Flow);
        assert_eq!(pty_ctl(r#"{"type":"ack","bytes":32768}"#), PtyCtl::Ack(32768));
        assert_eq!(pty_ctl(r#"{"type":"ack"}"#), PtyCtl::Ack(0));
        assert_eq!(pty_ctl("ls -la\n"), PtyCtl::Text);
        assert_eq!(pty_ctl("{not json"), PtyCtl::Text);
        assert_eq!(pty_ctl(r#"{"type":"something-new"}"#), PtyCtl::Text);
    }

    #[test]
    fn after_is_read_from_the_query_and_bad_values_are_ignored() {
        assert_eq!(pty_after(Some("token=x&after=42")), Some(42));
        assert_eq!(pty_after(Some("after=0&token=x")), Some(0));
        assert_eq!(pty_after(Some("after=18446744073709551615")), Some(u64::MAX));
        for bad in ["after=", "after=-1", "after=+1", "after=1e3", "after=99999999999999999999999", "after=%34%32", "after", "token=x", "xafter=42", "token=after=42", ""] {
            assert_eq!(pty_after(Some(bad)), None, "{bad:?}");
        }
        assert_eq!(pty_after(None), None);
    }

    #[test]
    fn reset_frame_names_the_snapshot_start() {
        assert_eq!(pty_reset_frame(0), r#"{"type":"reset","start":0}"#);
        let r: serde_json::Value = serde_json::from_str(&pty_reset_frame(262144)).unwrap();
        assert_eq!((r["type"].as_str(), r["start"].as_u64()), (Some("reset"), Some(262144)));
        // Not a frame a client could send back as control or keystrokes by accident.
        assert_eq!(pty_ctl(&pty_reset_frame(7)), PtyCtl::Text);
    }

    #[test]
    fn hello_and_exit_frames_are_valid_json_that_older_clients_understand() {
        let h: serde_json::Value = serde_json::from_str(&pty_hello(true, None)).unwrap();
        assert_eq!(h["type"], "hello");
        assert_eq!(h["flow"]["high"], mini_caps::pty_stream::FLOW_HIGH);
        assert!(h.get("resume").is_none());
        // Without resume the frame is what hosts sent before positions existed, byte for byte.
        assert_eq!(pty_hello(true, None), r#"{"type":"hello","protocol":2,"flow":{"high":2097152,"step":32768}}"#);
        assert_eq!(
            pty_hello(true, Some(PtyResume { start: 18233, delta: true })),
            r#"{"type":"hello","protocol":2,"flow":{"high":2097152,"step":32768},"resume":{"start":18233,"delta":true}}"#
        );
        let h: serde_json::Value = serde_json::from_str(&pty_hello(false, Some(PtyResume { start: u64::MAX, delta: false }))).unwrap();
        assert_eq!((h["type"].as_str(), h["protocol"].as_u64()), (Some("hello"), Some(2)));
        assert!(h.get("flow").is_none(), "a backend without flow control offers none");
        assert_eq!((h["resume"]["start"].as_u64(), h["resume"]["delta"].as_bool()), (Some(u64::MAX), Some(false)));
        let e: serde_json::Value = serde_json::from_str(&pty_exit_frame(Some(3))).unwrap();
        assert_eq!((e["type"].as_str(), e["code"].as_i64()), (Some("exit"), Some(3)));
        let e: serde_json::Value = serde_json::from_str(&pty_exit_frame(None)).unwrap();
        assert_eq!(e["type"], "exit");
        assert!(e.get("code").is_none());
    }
}

#[cfg(test)]
mod frame_tests {
    use super::*;
    use futures_util::StreamExt;
    use std::time::Duration;
    use tokio_tungstenite::tungstenite::Message as Wire;

    type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

    async fn open(addr: std::net::SocketAddr, token: &str) -> Socket {
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/api/v1/events?token={token}")).await.unwrap();
        let hello = ws.next().await.unwrap().unwrap();
        assert!(hello.to_text().unwrap().contains("\"hello\""));
        ws
    }

    /// What reaches the socket within `wait`, as text, up to its close (`true` when it closed).
    async fn drain(ws: &mut Socket, wait: Duration) -> (Vec<String>, bool) {
        let mut got = Vec::new();
        let closed = tokio::time::timeout(wait, async {
            while let Some(Ok(m)) = ws.next().await {
                match m {
                    Wire::Text(t) => got.push(t.to_string()),
                    Wire::Close(_) => return true,
                    _ => {}
                }
            }
            true
        })
        .await
        .unwrap_or(false);
        (got, closed)
    }

    fn frame(seq: u64, data: &str) -> Event {
        Event::new(crate::state::FRAME_EVENT, serde_json::json!({"id": "wv_1", "seq": seq, "mime": "image/jpeg", "data": data})).for_app("browser")
    }

    fn frames_in(texts: &[String]) -> usize {
        texts.iter().filter(|t| t.contains("\"webview.frame\"")).count()
    }

    /// Another process (a second connection: the CLI) revoking the token: the store's revision cannot see it, only
    /// the host-wide external-commit watcher can.
    #[tokio::test]
    async fn a_revocation_by_another_process_closes_the_events_socket_within_1_2_s() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let token = host.state.mint_token(TokenKind::App, Some("browser"), None, serde_json::json!({}), None).unwrap().0;
        let mut ws = open(host.addr, &token).await;
        let other = mini_store::Store::open(&dir.path().join("mini.db")).unwrap();
        let revoked = std::time::Instant::now();
        assert!(other.token_delete(&crate::state::hash_token(&token)).unwrap());
        let (_, closed) = drain(&mut ws, Duration::from_millis(1200)).await;
        assert!(closed, "the events socket outlived an external revocation by more than 1.2 s");
        println!("events socket closed {:?} after an external revocation", revoked.elapsed());
        host.stop().await.unwrap();
    }

    /// Who is here: a window that opens after a teammate was heard is told of them once, and an app never.
    #[tokio::test]
    async fn a_window_that_opens_is_told_once_who_is_here() {
        use futures_util::SinkExt;
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = host.state.clone();
        s.people_here.lock().unwrap().hear(
            &serde_json::json!({"account": "acc", "orgId": "org", "mine": false, "scope": {"kind": "workspace", "workspaceId": "ws"},
                "target": {"id": "core/people"}, "data": {"session": "s1", "peer": {"id": "ben", "name": "Ben"}}}),
            mini_contract::now_ms(),
        );
        let app = s.mint_token(TokenKind::App, Some("browser"), None, serde_json::json!({}), None).unwrap().0;
        let sub = |topics: &str| Wire::Text(format!(r#"{{"type":"events.sub","types":["{topics}"]}}"#).into());
        let heard = |got: &[String]| got.iter().filter(|t| t.contains("portal.collab.presence") && t.contains("\"Ben\"") && t.contains("\"ago\"")).count();
        for (token, topics, want) in [(&host.shell_token, "*", 1), (&host.shell_token, "contexts.changed", 0), (&app, "*", 0)] {
            let mut ws = open(host.addr, token).await;
            ws.send(sub(topics)).await.unwrap();
            ws.send(sub(topics)).await.unwrap();
            assert_eq!(heard(&drain(&mut ws, Duration::from_millis(300)).await.0), want, "{topics}");
        }
        host.stop().await.unwrap();
    }

    #[tokio::test]
    async fn frames_reach_only_the_owning_app_and_never_a_revoked_or_expired_token() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = host.state.clone();
        let mint = |app: &str, ttl: Option<i64>| s.mint_token(TokenKind::App, Some(app), None, serde_json::json!({}), ttl).unwrap().0;
        let (browser, other, expiring, revoked) = (mint("browser", None), mint("other", None), mint("browser", Some(2_000)), mint("browser", None));
        let minted = tokio::time::Instant::now();
        let mut global = s.events.subscribe();
        let mut owner = open(host.addr, &browser).await;
        let mut other_ws = open(host.addr, &other).await;
        let mut shell_ws = open(host.addr, &host.shell_token).await;
        let mut expiring_ws = open(host.addr, &expiring).await;
        let mut revoked_ws = open(host.addr, &revoked).await;

        let picture = "x".repeat(96 * 1024);
        let sent = frame(1, &picture);
        let wire = serde_json::to_string(&sent).unwrap();
        // Less this test's own subscriber; each socket has two (its loop and its revocation watch), the host's tasks the rest.
        let (bus_subscribers, frame_subscribers) = (s.events.receiver_count() - 1, s.frames.receiver_count());
        s.emit(sent);
        for ws in [&mut owner, &mut expiring_ws, &mut revoked_ws] {
            let (got, _) = drain(ws, Duration::from_millis(300)).await;
            assert_eq!(got, vec![wire.clone()], "each of the owner's live tokens gets the event as before, byte for byte");
        }
        for ws in [&mut other_ws, &mut shell_ws] {
            assert_eq!(frames_in(&drain(ws, Duration::from_millis(150)).await.0), 0, "only the owning app sees frames");
        }
        while let Ok(ev) = global.try_recv() {
            assert_ne!(ev.kind, crate::state::FRAME_EVENT, "frames stay off the global bus");
        }
        // Before, each subscriber of the global bus deep-copied the picture and the shell was sent it too.
        println!(
            "one {}-byte frame: was {bus_subscribers} deep copies on the global bus, 4 serialisations and sends (3 owner + shell); now 1 serialisation, {frame_subscribers} Arc clones (app sockets), 3 owner sends",
            wire.len()
        );

        // Revocation: the socket closes without the picture, whichever of its checks sees it first.
        s.store.token_delete(&crate::state::hash_token(&revoked)).unwrap();
        s.emit(frame(2, "after-revoke"));
        let (got, closed) = drain(&mut revoked_ws, Duration::from_millis(1500)).await;
        assert!(closed && frames_in(&got) == 0, "revoked: {got:?}");
        let (got, closed) = drain(&mut expiring_ws, Duration::from_millis(200)).await;
        assert!(!closed && frames_in(&got) == 1, "the app's other tokens are untouched: {got:?}");

        // Expiry: past its end the token gets no more pictures.
        tokio::time::sleep_until(minted + Duration::from_millis(2_100)).await;
        s.emit(frame(3, "after-expiry"));
        let (got, closed) = drain(&mut expiring_ws, Duration::from_millis(1500)).await;
        assert!(closed && frames_in(&got) == 0, "expired: {got:?}");

        // The live owner keeps getting frames.
        assert_eq!(frames_in(&drain(&mut owner, Duration::from_millis(300)).await.0), 2);
        host.stop().await.unwrap();
    }

    #[test]
    fn nobody_listening_costs_no_serialisation() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        let mut global = state.events.subscribe();
        state.emit(frame(1, "unseen"));
        assert!(global.try_recv().is_err(), "not on the global bus");
        let mut frames = state.frames.subscribe();
        state.emit(frame(2, "seen"));
        assert!(frames.try_recv().unwrap().text().unwrap().as_str().contains("\"seen\""));
    }

    /// The host's delivery counts a Relay session's open event stream (full or read-only) as a remote reader while it
    /// is open; the local shell's stream is not counted.
    #[tokio::test]
    async fn a_relay_sessions_event_stream_is_a_remote_reader_while_open() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let d = host.delivery();
        // The claims a Relay session's token carries (relay/sessions.rs `mint`).
        let epoch = host.state.relay.session_epoch();
        let mint = |id: &str, scope: &str| {
            let meta = serde_json::json!({ "relay": true, "relayScope": scope, "relaySession": id, "relayEpoch": epoch });
            host.state.mint_token(TokenKind::Shell, None, None, meta, Some(60_000)).unwrap().0
        };
        let (full, read_only) = (mint("mrs_full", "full"), mint("mrs_ro", "read-only"));
        let _shell = open(host.addr, &host.shell_token).await;
        assert_eq!(d.remote_readers(), 0, "the local shell is not a remote reader");
        let ro_ws = open(host.addr, &read_only).await;
        assert_eq!(d.remote_readers(), 1, "a read-only session's stream counts once open");
        let full_ws = open(host.addr, &full).await;
        assert_eq!(d.remote_readers(), 2, "a full session's stream counts once open");
        // Dropped connections, not polite closes: the count must not leak.
        for (ws, left) in [(full_ws, 1), (ro_ws, 0)] {
            drop(ws);
            tokio::time::timeout(Duration::from_secs(10), async {
                while d.remote_readers() != left {
                    tokio::task::yield_now().await;
                }
            })
            .await
            .expect("lowered when the stream ends");
        }
        host.stop().await.unwrap();
    }

    async fn state_readers_become(s: &S, n: usize) {
        tokio::time::timeout(Duration::from_secs(5), async {
            while s.remote.state_readers() != n {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("state readers stayed {} instead of {n}", s.remote.state_readers()));
    }

    async fn say(ws: &mut Socket, active: bool) {
        use futures_util::SinkExt;
        let text = serde_json::json!({ "type": "remote.events", "active": active }).to_string();
        ws.send(Wire::Text(text.into())).await.unwrap();
    }

    fn remote_states(texts: &[String]) -> usize {
        texts.iter().filter(|t| t.contains("\"remote.state\"")).count()
    }

    async fn events_before(
        ws: &mut Socket,
        end: impl Fn(&Wire) -> bool,
    ) -> Vec<serde_json::Value> {
        tokio::time::timeout(Duration::from_secs(5), async {
            let mut events = Vec::new();
            loop {
                let message = ws.next().await.expect("socket closed before test marker").unwrap();
                if end(&message) {
                    return events;
                }
                if let Wire::Text(text) = message {
                    events.push(serde_json::from_str(&text).unwrap());
                }
            }
        })
        .await
        .expect("event socket did not reach the test marker")
    }

    async fn events_before_pong(ws: &mut Socket, marker: &str) -> Vec<serde_json::Value> {
        use futures_util::SinkExt;
        ws.send(Wire::Ping(marker.as_bytes().to_vec().into())).await.unwrap();
        events_before(ws, |message| matches!(message, Wire::Pong(data) if data.as_ref() == marker.as_bytes())).await
    }

    /// A legacy shell receives updates. An opted-out stream stays quiet and gets one refresh when it opts back in.
    #[tokio::test]
    async fn a_shell_stream_reads_remote_state_until_it_turns_remote_off() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = &host.state;
        let mut bus = s.events.subscribe();
        let mut on_bus = |reason: &str| {
            std::iter::from_fn(|| bus.try_recv().ok())
                .filter(|event| event.kind == "remote.state" && event.payload.get("reason").and_then(|v| v.as_str()) == Some(reason))
                .count()
        };
        let count = |events: &[serde_json::Value], reason: &str| {
            events.iter().filter(|event| event["type"] == "remote.state" && event["reason"] == reason).count()
        };
        let bus_marker = |message: &Wire| matches!(message, Wire::Text(text) if text.contains("\"test.remote.barrier\""));

        state_readers_become(s, 0).await;
        crate::remote::broadcast_remote_update(s, "test.no_readers");
        assert_eq!(on_bus("test.no_readers"), 0, "no stream could read it");

        let mut shell = open(host.addr, &host.shell_token).await;
        state_readers_become(s, 1).await;
        crate::remote::broadcast_remote_update(s, "test.legacy");
        // The marker follows the update on the same bus. Seeing it proves the stream has passed that update.
        s.emit(Event::new("test.remote.barrier", serde_json::Value::Null));
        assert_eq!(count(&events_before(&mut shell, bus_marker).await, "test.legacy"), 1, "a legacy shell sees the update");
        assert_eq!(on_bus("test.legacy"), 1);

        say(&mut shell, false).await;
        state_readers_become(s, 0).await;
        crate::remote::broadcast_remote_update(s, "test.paused");
        crate::remote::broadcast_remote_update(s, "test.paused");
        assert_eq!(on_bus("test.paused"), 0, "skipped, not sent");
        say(&mut shell, false).await;
        say(&mut shell, true).await;
        let got = events_before_pong(&mut shell, "first resume").await;
        state_readers_become(s, 1).await;
        assert_eq!(count(&got, "resumed"), 1, "one hint for both skipped updates: {got:?}");
        assert!(got.iter().any(|ev| ev["type"] == "remote.state" && ev["reason"] == "resumed" && ev["appId"] == crate::remote::REMOTE_APP_ID), "{got:?}");
        assert_eq!(on_bus("resumed"), 0, "the hint went to this stream only");

        say(&mut shell, true).await;
        assert_eq!(count(&events_before_pong(&mut shell, "duplicate opt-in").await, "resumed"), 0, "duplicate opt-in does not refresh");

        let mut other = open(host.addr, &host.shell_token).await;
        state_readers_become(s, 2).await;
        say(&mut shell, false).await;
        state_readers_become(s, 1).await;
        crate::remote::broadcast_remote_update(s, "test.other_reader");
        s.emit(Event::new("test.remote.barrier", serde_json::Value::Null));
        assert_eq!(count(&events_before(&mut other, bus_marker).await, "test.other_reader"), 1);
        assert_eq!(count(&events_before(&mut shell, bus_marker).await, "test.other_reader"), 0, "the stream is still opted out");
        say(&mut shell, true).await;
        assert_eq!(count(&events_before_pong(&mut shell, "second resume").await, "resumed"), 1);
        state_readers_become(s, 2).await;
        drop(other);

        drop(shell);
        state_readers_become(s, 0).await;
        host.stop().await.unwrap();
    }

    /// Remote's own token counts and cannot say otherwise; another app's token neither counts nor sees the update.
    #[tokio::test]
    async fn only_the_remote_apps_token_counts_among_app_streams() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = &host.state;
        let wait = Duration::from_millis(300);
        let mint = |app: &str| s.mint_token(TokenKind::App, Some(app), None, serde_json::json!({}), None).unwrap().0;

        let mut notes = open(host.addr, &mint("dev.mini.notes")).await;
        say(&mut notes, true).await;
        tokio::time::sleep(wait).await;
        assert_eq!(s.remote.state_readers(), 0, "another app's stream does not count, whatever it says");

        let mut remote = open(host.addr, &mint(crate::remote::REMOTE_APP_ID)).await;
        state_readers_become(s, 1).await;
        say(&mut remote, false).await;
        tokio::time::sleep(wait).await;
        assert_eq!(s.remote.state_readers(), 1, "only a user stream can turn itself off");

        crate::remote::broadcast_remote_update(s, "pairing");
        assert_eq!(remote_states(&drain(&mut remote, wait).await.0), 1);
        assert_eq!(remote_states(&drain(&mut notes, wait).await.0), 0);

        drop(remote);
        state_readers_become(s, 0).await;
        host.stop().await.unwrap();
    }

    #[test]
    fn the_events_sub_message_is_recognised_and_bounded() {
        let set = |v: &[&str]| TopicSet::from_iter(v.iter().copied());
        assert_eq!(events_sub(r#"{"type":"events.sub","types":["a","b"]}"#), Some(Topics::Only(set(&["a", "b"]))));
        assert_eq!(events_sub(r#"{"type":"events.sub","types":[]}"#), Some(Topics::Only(set(&[]))), "an empty list asks for nothing");
        assert_eq!(events_sub(r#"{"type":"events.sub","types":["a","*"]}"#), Some(Topics::All), "* asks for everything");
        assert_eq!(
            events_sub(r#"{"type":"events.sub","types":["*"],"except":["webview.event"]}"#),
            Some(Topics::Except(set(&["webview.event"]))),
            "* with except is everything but those"
        );
        assert_eq!(events_sub(r#"{"type":"events.sub","types":["*"],"except":[]}"#), Some(Topics::All));
        assert_eq!(events_sub(r#"{"type":"events.sub","types":["a","b"],"except":["b"]}"#), Some(Topics::Only(set(&["a"]))));
        for bad in [
            r#"{"type":"remote.events","active":true}"#.to_string(),
            r#"{"type":"events.sub"}"#.to_string(),
            r#"{"type":"events.sub","types":[3]}"#.to_string(),
            r#"{"type":"events.sub","types":["*"],"except":"webview.event"}"#.to_string(),
            r#"{"type":"events.sub","types":["*"],"except":[3]}"#.to_string(),
            format!(r#"{{"type":"events.sub","types":["{}"]}}"#, "x".repeat(200)),
            format!(r#"{{"type":"events.sub","types":[{}]}}"#, vec![r#""a""#; 300].join(",")),
            format!(r#"{{"type":"events.sub","types":["*"],"except":[{}]}}"#, vec![r#""a""#; 300].join(",")),
            "not json".to_string(),
        ] {
            assert_eq!(events_sub(&bad), None, "{bad}");
        }
        assert!(wants(&Topics::All, "anything"));
        assert!(!wants(&Topics::Only(TopicSet::default()), "anything"));
        assert!(wants(&Topics::Except(set(&["b"])), "a"));
        assert!(!wants(&Topics::Except(set(&["b"])), "b"));
        // Verify bitmask fast path for known event kinds.
        let known = Topics::Only(set(&["storage.changed", "context.changed"]));
        assert!(wants(&known, "storage.changed"));
        assert!(wants(&known, "context.changed"));
        assert!(!wants(&known, "webview.event"));
    }

    #[test]
    fn binary_frames_are_asked_for_in_the_query() {
        assert!(asks_binary_frames(Some("token=abc&frames=binary")));
        assert!(asks_binary_frames(Some("frames=binary")));
        assert!(!asks_binary_frames(Some("token=abc")));
        assert!(!asks_binary_frames(Some("token=frames=binary2")));
        assert!(!asks_binary_frames(None));
    }

    async fn sub(ws: &mut Socket, types: &[&str]) {
        use futures_util::SinkExt;
        ws.send(Wire::Text(serde_json::json!({ "type": "events.sub", "types": types }).to_string().into())).await.unwrap();
        // Messages are handled in order: the pong means the subscription is in force.
        events_before_pong(ws, "sub").await;
    }

    fn kinds(texts: &[String]) -> Vec<String> {
        let mut k: Vec<String> =
            texts.iter().map(|t| serde_json::from_str::<serde_json::Value>(t).unwrap()["type"].as_str().unwrap().to_owned()).collect();
        k.sort();
        k
    }

    fn title(page: &str, t: &str) -> Event {
        Event::new("webview.event", serde_json::json!({ "id": page, "event": "title", "title": t })).for_app("browser")
    }

    /// `events.sub` narrows a socket to the types it names, frames included; a socket that never sends it keeps getting
    /// every event it may see, as before.
    #[tokio::test]
    async fn an_events_sub_narrows_its_socket_and_legacy_sockets_keep_everything() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = host.state.clone();
        let app = s.mint_token(TokenKind::App, Some("browser"), None, serde_json::json!({}), None).unwrap().0;
        let (mut narrowed, mut legacy, mut shell) = (open(host.addr, &app).await, open(host.addr, &app).await, open(host.addr, &host.shell_token).await);
        sub(&mut narrowed, &["webview.event"]).await;
        sub(&mut shell, &["engine.progress"]).await;

        let emit_all = || {
            s.emit(Event::new("engine.progress", serde_json::json!({ "id": "pack", "phase": "ready", "received": 1, "total": 1 })));
            s.emit(title("p1", "T"));
            s.emit(frame(1, "pic"));
        };
        emit_all();
        assert_eq!(kinds(&drain(&mut narrowed, Duration::from_millis(300)).await.0), ["webview.event"]);
        assert_eq!(kinds(&drain(&mut legacy, Duration::from_millis(300)).await.0), ["engine.progress", "webview.event", "webview.frame"]);
        assert_eq!(kinds(&drain(&mut shell, Duration::from_millis(300)).await.0), ["engine.progress"], "user streams may narrow too");

        // Widening again: `*` is everything, and a socket that starts wanting frames gets each page's newest at once.
        sub(&mut narrowed, &["*"]).await;
        emit_all();
        let got = kinds(&drain(&mut narrowed, Duration::from_millis(300)).await.0);
        assert_eq!(got, ["engine.progress", "webview.event", "webview.frame"]);
        host.stop().await.unwrap();
    }

    /// A burst of titles for one page reaches a socket as its first and its newest, in order with the page's next event.
    #[tokio::test]
    async fn a_title_burst_reaches_sockets_coalesced_and_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = host.state.clone();
        let app = s.mint_token(TokenKind::App, Some("browser"), None, serde_json::json!({}), None).unwrap().0;
        let mut ws = open(host.addr, &app).await;
        let mut global = s.events.subscribe();
        for n in 0..50 {
            s.emit(title("p1", &format!("t{n}")));
        }
        s.emit(Event::new("webview.event", serde_json::json!({ "id": "p1", "event": "loaded", "title": "t49" })).for_app("browser"));
        let got: Vec<serde_json::Value> =
            drain(&mut ws, Duration::from_millis(300)).await.0.iter().map(|t| serde_json::from_str(t).unwrap()).collect();
        let seen: Vec<String> = got.iter().map(|e| format!("{}:{}", e["event"].as_str().unwrap(), e["title"].as_str().unwrap())).collect();
        assert_eq!(seen.first().map(String::as_str), Some("title:t0"), "{seen:?}");
        assert_eq!(&seen[seen.len() - 2..], ["title:t49", "loaded:t49"], "the newest title, then the event after it: {seen:?}");
        assert!(seen.len() < 10, "the burst was coalesced: {seen:?}");
        let on_bus = std::iter::from_fn(|| global.try_recv().ok()).filter(|e| e.kind == "webview.event" && e.payload["id"] == "p1").count();
        assert_eq!(on_bus, 51, "host tasks still see every event");
        host.stop().await.unwrap();
    }

    /// `* except` narrows a user stream by the types it leaves out; widening it back loses nothing after the change.
    #[tokio::test]
    async fn an_events_sub_with_except_leaves_out_only_those_types() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = host.state.clone();
        let mut shell = open(host.addr, &host.shell_token).await;
        use futures_util::SinkExt;
        let except = serde_json::json!({ "type": "events.sub", "types": ["*"], "except": ["webview.event"] });
        shell.send(Wire::Text(except.to_string().into())).await.unwrap();
        events_before_pong(&mut shell, "except").await;
        let emit_both = || {
            s.emit(Event::new("engine.progress", serde_json::json!({ "id": "pack", "phase": "ready", "received": 1, "total": 1 })));
            s.emit(title("p1", "T"));
        };
        // "*" also lets the host's own background events through (activity, remote state);
        // only the two kinds this test emits matter.
        let emitted = |got: Vec<String>| -> Vec<String> {
            kinds(&got).into_iter().filter(|k| k == "engine.progress" || k == "webview.event").collect()
        };
        emit_both();
        assert_eq!(emitted(drain(&mut shell, Duration::from_millis(300)).await.0), ["engine.progress"]);
        sub(&mut shell, &["*"]).await;
        emit_both();
        assert_eq!(emitted(drain(&mut shell, Duration::from_millis(300)).await.0), ["engine.progress", "webview.event"]);
        host.stop().await.unwrap();
    }

    async fn open_binary(addr: std::net::SocketAddr, token: &str) -> Socket {
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/api/v1/events?token={token}&frames=binary")).await.unwrap();
        let hello = ws.next().await.unwrap().unwrap();
        assert!(hello.to_text().unwrap().contains("\"hello\""), "hello stays text");
        ws
    }

    /// Every message within `wait`: binary ones as bytes, text ones as text.
    async fn drain_messages(ws: &mut Socket, wait: Duration) -> Vec<Wire> {
        let mut got = Vec::new();
        let _ = tokio::time::timeout(wait, async {
            while let Some(Ok(m)) = ws.next().await {
                if matches!(m, Wire::Text(_) | Wire::Binary(_)) {
                    got.push(m);
                }
            }
        })
        .await;
        got
    }

    /// A socket opened with `?frames=binary` gets each frame the binary form can carry as one binary message, encoded once
    /// and shared, and the text event for one it cannot; a socket without it keeps text frames. Encoding stops when no
    /// binary socket wants frames.
    #[tokio::test]
    async fn binary_sockets_get_binary_frames_and_others_keep_text() {
        use base64::Engine as _;
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = host.state.clone();
        let app = s.mint_token(TokenKind::App, Some("browser"), None, serde_json::json!({}), None).unwrap().0;
        let (mut bin, mut text) = (open_binary(host.addr, &app).await, open(host.addr, &app).await);
        let counted = || s.binary_frame_sockets.load(std::sync::atomic::Ordering::Relaxed);
        assert_eq!(counted(), 1, "the binary socket is counted before its hello");

        let jpeg = [0xff_u8, 0xd8, 0xff, 0xe0, 1, 2, 3];
        let data = base64::engine::general_purpose::STANDARD.encode(jpeg);
        s.emit(frame(1, &data));
        s.emit(frame(2, "pic")); // not base64: the binary form cannot carry it

        let got = drain_messages(&mut bin, Duration::from_millis(300)).await;
        assert_eq!(got.len(), 2, "{got:?}");
        let Wire::Binary(b) = &got[0] else { panic!("first frame binary: {:?}", got[0]) };
        assert_eq!(&b[..4], b"MWF1");
        assert_eq!(u32::from_le_bytes(b[8..12].try_into().unwrap()), 1, "seq");
        assert!(b.ends_with(&jpeg), "the image bytes as they are");
        let Wire::Text(t) = &got[1] else { panic!("second frame text: {:?}", got[1]) };
        assert!(t.contains("\"webview.frame\"") && t.contains("\"seq\":2"), "{t}");

        let (texts, _) = drain(&mut text, Duration::from_millis(300)).await;
        assert_eq!(frames_in(&texts), 2, "a text socket keeps text frames");

        // Not wanting frames releases the count; wanting them again takes it back.
        sub(&mut bin, &["webview.event"]).await;
        assert_eq!(counted(), 0);
        sub(&mut bin, &["webview.frame"]).await;
        assert_eq!(counted(), 1);
        drop(bin);
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while counted() != 0 && std::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(counted(), 0, "a closed socket is no longer counted");
        s.emit(frame(3, &data));
        let (texts, _) = drain(&mut text, Duration::from_millis(300)).await;
        assert_eq!(frames_in(&texts), 1);
        host.stop().await.unwrap();
    }

    /// With no binary socket, frames are not encoded at all.
    #[tokio::test]
    async fn frames_are_not_encoded_without_a_binary_socket() {
        use base64::Engine as _;
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = host.state.clone();
        let mut rx = s.frames.subscribe();
        let data = base64::engine::general_purpose::STANDARD.encode([0xff_u8, 0xd8, 0xff]);
        s.emit(frame(1, &data));
        assert!(rx.try_recv().unwrap().binary.is_none());
        let _guard = s.binary_frames();
        s.emit(frame(2, &data));
        assert!(rx.try_recv().unwrap().binary.is_some());
        host.stop().await.unwrap();
    }

    #[test]
    fn bench_zero_alloc_ws_frame_control_parsers() {
        use std::hint::black_box;
        use std::time::Instant;

        let ack = r#"{"type":"frame.ack","id":"cr_wv123456","seq":420,"generation":3}"#;
        let bounds = r#"{"type":"frame.bounds","id":"cr_wv123456","w":1440,"h":900,"scale":2,"viewInstance":"pane-1"}"#;
        let wheel = r#"{"type":"frame.input","id":"cr_wv123456","events":[{"type":"wheel","x":320,"y":240,"deltaX":0,"deltaY":60,"modifiers":0}],"viewInstance":"pane-1"}"#;
        let mouse = r#"{"type":"frame.input","id":"cr_wv123456","events":[{"type":"mouse","action":"move","x":410,"y":180,"button":"none","buttons":0,"clickCount":0,"modifiers":0}],"viewInstance":"pane-1"}"#;

        assert_eq!(frame_ack_ctl(ack), Some(("cr_wv123456", 420, Some(3))));
        assert_eq!(frame_bounds_ctl(bounds), Some(("cr_wv123456", (1440, 900), Some(2.0), Some("pane-1"))));
        assert_eq!(frame_wheel_fast_ctl(wheel), Some(("cr_wv123456", Some("pane-1"), 320.0, 240.0, 0.0, 60.0, 0)));
        assert_eq!(frame_mouse_fast_ctl(mouse), Some(("cr_wv123456", Some("pane-1"), "move", 410.0, 180.0, "none", 0, 0, 0)));

        const N: u64 = 50_000;
        let t0 = Instant::now();
        for _ in 0..N {
            let m: FrameAckMsg<'_> = serde_json::from_str(black_box(ack)).unwrap();
            black_box((m.id, m.seq, m.generation));
        }
        let old_ack_ns = t0.elapsed().as_nanos() as f64 / N as f64;
        let t0 = Instant::now();
        for _ in 0..N {
            black_box(frame_ack_ctl(black_box(ack)).unwrap());
        }
        let new_ack_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        let t0 = Instant::now();
        for _ in 0..N {
            let m: FrameInputMsg = serde_json::from_str(black_box(wheel)).unwrap();
            black_box((m.id, m.events.len()));
        }
        let old_wheel_ns = t0.elapsed().as_nanos() as f64 / N as f64;
        let t0 = Instant::now();
        for _ in 0..N {
            black_box(frame_wheel_fast_ctl(black_box(wheel)).unwrap());
        }
        let new_wheel_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        let t0 = Instant::now();
        for _ in 0..N {
            black_box(frame_mouse_fast_ctl(black_box(mouse)).unwrap());
        }
        let new_mouse_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        eprintln!(
            "WS_CTL_BENCH | frame.ack: {old_ack_ns:.1} ns -> {new_ack_ns:.1} ns ({:.1}x) | frame.wheel: {old_wheel_ns:.1} ns -> {new_wheel_ns:.1} ns ({:.1}x) | frame.mouse: {new_mouse_ns:.1} ns",
            old_ack_ns / new_ack_ns.max(0.1),
            old_wheel_ns / new_wheel_ns.max(0.1),
        );
        assert!(new_ack_ns < old_ack_ns);
        assert!(new_wheel_ns < old_wheel_ns);
        assert!(new_mouse_ns < old_wheel_ns);
    }
}
