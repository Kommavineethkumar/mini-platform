//! Relay JSON RPC: small host API calls share one WebSocket, reducing per-request HTTP and tunnel overhead.
//! Every call is dispatched through the same guarded host router as HTTP (Host, Origin, bearer,
//! read-only, surface and instance checks run per call). Anything that is not a small JSON call is refused with
//! `use_http` before it runs; once a call has run, a timeout or oversized reply reports an unknown outcome and is
//! never replayed.
use super::gateway;
use crate::state::S;
use axum::{
    body::{to_bytes, Body, Bytes},
    extract::{
        ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade},
        ConnectInfo, Request, State,
    },
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::get,
    Extension, Router,
};
use mini_store::TokenKind;
#[cfg(test)]
use serde_json::Value;
use std::{collections::HashSet, net::SocketAddr, sync::Arc, time::Duration};
use tokio::{
    sync::{mpsc, OwnedSemaphorePermit, Semaphore},
    task::JoinSet,
    time::Instant,
};
use tower::ServiceExt;

pub(super) const PATH: &str = "/_relay/rpc";
const MAX_IN_FLIGHT: usize = if cfg!(test) { 16 } else { 64 };
const MAX_BODY: usize = 1 << 20;
/// A request frame is its JSON body plus a small envelope.
const MAX_FRAME: usize = MAX_BODY + 16 * 1024;
const CALL_TIMEOUT: Duration = if cfg!(test) { Duration::from_millis(400) } else { Duration::from_secs(30) };
const PING_EVERY: Duration = Duration::from_secs(15);
const IDLE_LIMIT: Duration = Duration::from_secs(45);
const SEND_LIMIT: Duration = Duration::from_secs(10);

/// The socket endpoints' state: the host state and the guarded host router their calls and streams go into.
#[derive(Clone)]
pub(super) struct Rpc {
    pub(super) state: S,
    pub(super) inner: Router,
}

/// The relay listener's app. `/_relay/rpc` and `/_relay/link` sit behind the same guard as everything else, and their
/// calls go into the guarded host router, never into this one, so a call can never reach a socket endpoint itself.
pub(super) fn router(state: S, host: Router) -> Router {
    let guard = axum::middleware::from_fn_with_state(state.clone(), gateway::guard);
    let inner = Router::new().fallback_service(host).layer(guard.clone());
    Router::new()
        .route(PATH, get(upgrade))
        .route(super::link::PATH, get(super::link::server::upgrade))
        .route_layer(guard)
        .with_state(Rpc { state, inner: inner.clone() })
        .fallback_service(inner)
}

/// What every call on one socket carries: the socket's own credential and request metadata, fixed at upgrade.
struct Ctx {
    inner: Router,
    bearer: HeaderValue,
    host: HeaderValue,
    origin: Option<HeaderValue>,
    user_agent: Option<HeaderValue>,
    connect: Option<ConnectInfo<SocketAddr>>,
}

fn token_ok(t: &str) -> bool {
    !t.is_empty() && t.len() <= 512 && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A socket upgrade's credential. Browsers cannot set headers on a WebSocket: it is the bearer header or `?token=`
/// alone, never both.
pub(super) fn socket_token<'a>(uri: &'a Uri, headers: &'a HeaderMap) -> Option<&'a str> {
    let bearer = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer "));
    let query = uri.query().map(|q| q.strip_prefix("token=").filter(|t| token_ok(t)));
    match (bearer, query) {
        (Some(t), None) if token_ok(t) => Some(t),
        (None, Some(Some(t))) => Some(t),
        _ => None,
    }
}

/// Who opened a socket, and the request metadata its calls and streams carry, fixed at upgrade.
pub(super) struct SocketCaller {
    pub(super) caller: crate::auth::Caller,
    /// The socket's own credential as an `Authorization` value.
    pub(super) bearer: HeaderValue,
    pub(super) host: HeaderValue,
    pub(super) origin: Option<HeaderValue>,
    pub(super) user_agent: Option<HeaderValue>,
}

/// The checks every socket upgrade makes before it is accepted.
pub(super) fn socket_caller(state: &S, uri: &Uri, headers: &HeaderMap) -> Result<SocketCaller, StatusCode> {
    let token = socket_token(uri, headers).ok_or(StatusCode::UNAUTHORIZED)?;
    let caller = crate::auth::resolve(state, token).map_err(|_| StatusCode::UNAUTHORIZED)?;
    let origin = headers.get(header::ORIGIN).cloned();
    // An opaque origin is a sandboxed app: only its own app token may open a socket there (as the guard does for HTTP).
    if origin.as_ref().is_some_and(|o| o == "null") && !matches!(caller.kind, TokenKind::App | TokenKind::AgentRun) {
        return Err(StatusCode::FORBIDDEN);
    }
    let (Some(host), Ok(bearer)) = (headers.get(header::HOST).cloned(), HeaderValue::from_str(&format!("Bearer {token}"))) else {
        return Err(StatusCode::BAD_REQUEST);
    };
    Ok(SocketCaller { caller, bearer, host, origin, user_agent: headers.get(header::USER_AGENT).cloned() })
}

async fn upgrade(
    State(rpc): State<Rpc>,
    ws: WebSocketUpgrade,
    uri: Uri,
    headers: HeaderMap,
    connect: Option<Extension<ConnectInfo<SocketAddr>>>,
) -> Response {
    let socket = match socket_caller(&rpc.state, &uri, &headers) {
        Ok(socket) => socket,
        Err(status) => return status.into_response(),
    };
    let ctx = Arc::new(Ctx {
        inner: rpc.inner,
        bearer: socket.bearer,
        host: socket.host,
        origin: socket.origin,
        user_agent: socket.user_agent,
        connect: connect.map(|c| c.0),
    });
    let (state, hash) = (rpc.state, socket.caller.token_hash);
    ws.max_message_size(MAX_FRAME).max_frame_size(MAX_FRAME).on_upgrade(move |socket| serve(socket, state, hash, ctx))
}

async fn serve(mut socket: WebSocket, state: S, hash: String, ctx: Arc<Ctx>) {
    let hello = format!(
        r#"{{"type":"hello","protocol":1,"maxInFlight":{MAX_IN_FLIGHT},"maxBody":{MAX_BODY}}}"#
    );
    if send_raw(&mut socket, hello).await.is_err() {
        return;
    }
    let revoked = crate::auth::wait_until_invalid(&state, &hash);
    tokio::pin!(revoked);
    // Each running call holds a permit until its reply is queued, so neither the tasks nor the channel can grow past 16.
    let permits = Arc::new(Semaphore::new(MAX_IN_FLIGHT));
    let (tx, mut rx) = mpsc::channel::<RpcReply>(MAX_IN_FLIGHT);
    let mut calls = JoinSet::new();
    let mut ids = HashSet::new();
    let mut ping = tokio::time::interval_at(Instant::now() + PING_EVERY, PING_EVERY);
    let mut seen = Instant::now();
    loop {
        tokio::select! {
            biased;
            _ = &mut revoked => { close(&mut socket, 4401, "Relay session ended.").await; break; }
            Some(reply) = rx.recv() => {
                if let Some(id) = reply.id.as_deref() { ids.remove(id); }
                let mut batch = vec![reply.wire];
                while batch.len() < 16 {
                    match rx.try_recv() {
                        Ok(next) => {
                            if let Some(id) = next.id.as_deref() { ids.remove(id); }
                            batch.push(next.wire);
                        }
                        Err(_) => break,
                    }
                }
                if send_raw_batch(&mut socket, batch).await.is_err() { break; }
            }
            Some(_) = calls.join_next(), if !calls.is_empty() => {}
            _ = ping.tick() => {
                if seen.elapsed() > IDLE_LIMIT { close(&mut socket, 4408, "Heartbeat timed out.").await; break; }
                if send_message(&mut socket, Message::Ping(Bytes::new())).await.is_err() { break; }
            }
            frame = socket.recv() => {
                let Some(Ok(frame)) = frame else { break };
                seen = Instant::now();
                match frame {
                    Message::Text(text) => match accept(&text, &mut ids, &permits) {
                        Ok((call, permit)) => {
                            let (ctx, tx) = (ctx.clone(), tx.clone());
                            calls.spawn(async move {
                                let permit = Arc::new(permit);
                                let reply = dispatch(&ctx, call, permit.clone()).await;
                                let _ = tx.send(reply).await;
                                drop(permit);
                            });
                        }
                        Err(reply) => if send_raw(&mut socket, reply.wire).await.is_err() { break },
                    },
                    Message::Binary(_) => { close(&mut socket, 1003, "Text frames only.").await; break; }
                    Message::Close(_) => break,
                    _ => {}
                }
            }
        }
    }
    calls.abort_all();
}

pub(super) async fn send_message(socket: &mut WebSocket, message: Message) -> Result<(), ()> {
    tokio::time::timeout(SEND_LIMIT, socket.send(message)).await.map_err(|_| ())?.map_err(|_| ())
}

async fn send_raw(socket: &mut WebSocket, wire: String) -> Result<(), ()> {
    send_message(socket, Message::Text(wire.into())).await
}

async fn send_raw_batch(socket: &mut WebSocket, frames: Vec<String>) -> Result<(), ()> {
    if frames.len() == 1 {
        return send_raw(socket, frames.into_iter().next().unwrap()).await;
    }
    use futures_util::SinkExt as _;
    let fut = async {
        for frame in frames {
            socket.feed(Message::Text(frame.into())).await?;
        }
        socket.flush().await
    };
    tokio::time::timeout(SEND_LIMIT, fut).await.map_err(|_| ())?.map_err(|_| ())
}

pub(super) async fn close(socket: &mut WebSocket, code: u16, reason: &'static str) {
    let _ = send_message(socket, Message::Close(Some(CloseFrame { code, reason: reason.into() }))).await;
}

struct RpcReply {
    id: Option<String>,
    wire: String,
}

#[inline]
fn push_json_str(out: &mut String, s: &str) {
    if !s.bytes().any(|b| b == b'"' || b == b'\\' || b < 0x20) {
        out.push('"');
        out.push_str(s);
        out.push('"');
    } else if let Ok(escaped) = serde_json::to_string(s) {
        out.push_str(&escaped);
    } else {
        out.push_str("\"\"");
    }
}

struct Call {
    id: String,
    method: Method,
    uri: Uri,
    body: Option<Vec<u8>>,
    instance: Option<HeaderValue>,
}

enum Refuse {
    Invalid,
    UseHttp,
}

fn refusal(id: &str, refuse: Refuse) -> RpcReply {
    let mut wire = String::with_capacity(id.len() + 128);
    wire.push_str(r#"{"id":"#);
    push_json_str(&mut wire, id);
    match refuse {
        Refuse::UseHttp => wire.push_str(r#","status":0,"code":"use_http"}"#),
        Refuse::Invalid => wire.push_str(
            r#","status":400,"code":"invalid_request","body":{"error":{"message":"Invalid relay RPC request."}}}"#,
        ),
    }
    RpcReply { id: Some(id.to_owned()), wire }
}

fn invalid_frame() -> RpcReply {
    RpcReply {
        id: None,
        wire: r#"{"id":null,"status":400,"code":"invalid_frame"}"#.to_owned(),
    }
}

/// Captures a JSON string without failing on non-string JSON types, so malformed sibling fields
/// still allow `id` to be read for accurate `invalid_request` attribution.
struct AnyStr<'a>(Option<std::borrow::Cow<'a, str>>);

impl<'de: 'a, 'a> serde::Deserialize<'de> for AnyStr<'a> {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = AnyStr<'de>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("any JSON value")
            }
            fn visit_borrowed_str<E>(self, v: &'de str) -> Result<Self::Value, E> {
                Ok(AnyStr(Some(std::borrow::Cow::Borrowed(v))))
            }
            fn visit_str<E>(self, v: &str) -> Result<Self::Value, E> {
                Ok(AnyStr(Some(std::borrow::Cow::Owned(v.to_owned()))))
            }
            fn visit_string<E>(self, v: String) -> Result<Self::Value, E> {
                Ok(AnyStr(Some(std::borrow::Cow::Owned(v))))
            }
            fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> { Ok(AnyStr(None)) }
            fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> { Ok(AnyStr(None)) }
            fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> { Ok(AnyStr(None)) }
            fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> { Ok(AnyStr(None)) }
            fn visit_unit<E>(self) -> Result<Self::Value, E> { Ok(AnyStr(None)) }
            fn visit_none<E>(self) -> Result<Self::Value, E> { Ok(AnyStr(None)) }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {}
                Ok(AnyStr(None))
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                while map.next_entry::<serde::de::IgnoredAny, serde::de::IgnoredAny>()?.is_some() {}
                Ok(AnyStr(None))
            }
        }
        deserializer.deserialize_any(V)
    }
}

struct RawFrame<'a> {
    id: Option<std::borrow::Cow<'a, str>>,
    method: Option<std::borrow::Cow<'a, str>>,
    path: Option<std::borrow::Cow<'a, str>>,
    body: Option<&'a serde_json::value::RawValue>,
    has_instance: bool,
    instance: Option<std::borrow::Cow<'a, str>>,
    unknown_field: bool,
}

impl<'de: 'a, 'a> serde::Deserialize<'de> for RawFrame<'a> {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = RawFrame<'de>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("an RPC frame object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut frame = RawFrame {
                    id: None,
                    method: None,
                    path: None,
                    body: None,
                    has_instance: false,
                    instance: None,
                    unknown_field: false,
                };
                while let Some(key) = map.next_key::<std::borrow::Cow<'de, str>>()? {
                    match key.as_ref() {
                        "id" => frame.id = map.next_value::<AnyStr<'de>>()?.0,
                        "method" => frame.method = map.next_value::<AnyStr<'de>>()?.0,
                        "path" => frame.path = map.next_value::<AnyStr<'de>>()?.0,
                        "body" => {
                            let raw: Option<&'de serde_json::value::RawValue> = map.next_value()?;
                            frame.body = raw.filter(|r| r.get() != "null");
                        }
                        "instance" => {
                            frame.has_instance = true;
                            frame.instance = map.next_value::<AnyStr<'de>>()?.0;
                        }
                        _ => {
                            frame.unknown_field = true;
                            let _ = map.next_value::<serde::de::IgnoredAny>()?;
                        }
                    }
                }
                Ok(frame)
            }
        }
        deserializer.deserialize_map(V)
    }
}

/// Parse and police one frame without building a `serde_json::Value` DOM. Every refusal here happens before anything runs.
fn accept(text: &str, ids: &mut HashSet<String>, permits: &Arc<Semaphore>) -> Result<(Call, OwnedSemaphorePermit), RpcReply> {
    let Ok(frame) = serde_json::from_str::<RawFrame<'_>>(text) else {
        return Err(invalid_frame());
    };
    let Some(id) = frame
        .id
        .as_deref()
        .filter(|i| !i.is_empty() && i.len() <= 64 && !i.chars().any(char::is_control))
    else {
        return Err(invalid_frame());
    };
    let call = parse(&frame).map_err(|r| refusal(id, r))?;
    if ids.contains(id) {
        return Err(refusal(id, Refuse::Invalid));
    }
    // Full: nothing ran, so plain HTTP is a safe place for this one.
    let permit = permits.clone().try_acquire_owned().map_err(|_| refusal(id, Refuse::UseHttp))?;
    let id_owned = id.to_owned();
    ids.insert(id_owned.clone());
    Ok((Call { id: id_owned, ..call }, permit))
}

fn parse(frame: &RawFrame<'_>) -> Result<Call, Refuse> {
    if frame.unknown_field {
        return Err(Refuse::Invalid);
    }
    let method = match frame.method.as_deref().ok_or(Refuse::Invalid)? {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "PUT" => Method::PUT,
        "PATCH" => Method::PATCH,
        "DELETE" => Method::DELETE,
        m if m.bytes().all(|b| b.is_ascii_uppercase()) && !m.is_empty() => return Err(Refuse::UseHttp),
        _ => return Err(Refuse::Invalid),
    };
    if method == Method::GET && frame.body.is_some() {
        return Err(Refuse::Invalid);
    }
    let path = frame.path.as_deref().ok_or(Refuse::Invalid)?;
    let uri = route(&method, path)?;
    let body = match frame.body {
        None => None,
        Some(raw) => {
            let bytes = raw.get().as_bytes();
            if bytes.len() > MAX_BODY {
                return Err(Refuse::UseHttp);
            }
            Some(bytes.to_vec())
        }
    };
    let instance = if frame.has_instance {
        Some(
            frame
                .instance
                .as_deref()
                .filter(|v| crate::auth::valid_instance(v))
                .and_then(|v| HeaderValue::from_str(v).ok())
                .ok_or(Refuse::Invalid)?,
        )
    } else {
        None
    };
    Ok(Call { id: String::new(), method, uri, body, instance })
}

fn segment_ok(s: &str) -> bool {
    !s.is_empty() && s != "." && s != ".." && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b))
}

fn query_ok(q: &str) -> bool {
    q.split('&').all(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let escapes_ok = value.split('%').skip(1).all(|e| e.len() >= 2 && e.as_bytes()[..2].iter().all(u8::is_ascii_hexdigit));
        segment_ok(key)
            && !key.to_ascii_lowercase().contains("token")
            && escapes_ok
            && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~%+,:*".contains(&b))
    })
}

fn is_http_only(method: &Method, segments: &[&str], query: Option<&str>) -> bool {
    let http_only = match segments {
        ["data-protection", "status"] if *method == Method::GET => false,
        ["remote", "shell-state"] if *method == Method::PUT => false,
        ["relay" | "dev" | "ws" | "service" | "portal" | "local" | "remote" | "collab" | "mcp" | "fs" | "data"
        | "diagnostics" | "packages" | "data-protection" | "agents" | "accounts", ..]
        | ["events" | "app-events"]
        | ["apps", "install", ..]
        | ["apps", _, "icon"]
        | ["catalog", _, "listing", ..]
        | [.., "wait"] => true,
        // `/apps/{id}/{version}/{*path}` serves app files; the one deeper JSON route is a surface.
        ["apps", _, second, _, ..] => *second != "surfaces",
        // Model and process operations can legitimately outlast a short control-plane call.
        ["cap", "model" | "process", _] => true,
        _ => false,
    };
    http_only || *method == Method::GET && segments == ["requests"] && query.is_some_and(|q| q.contains("wait"))
}

/// Canonical `/api/v1/...` JSON calls only. Malformed paths are invalid; well-formed paths that stream, upgrade,
/// proxy, serve files, wait long, bootstrap credentials or manage the computer locally go over plain HTTP.
fn route(method: &Method, raw: &str) -> Result<Uri, Refuse> {
    if raw.len() > 2048 {
        return Err(Refuse::Invalid);
    }
    let (path, query) = raw.split_once('?').map_or((raw, None), |(p, q)| (p, Some(q)));
    let rest = path.strip_prefix("/api/v1/").ok_or(Refuse::Invalid)?;
    if query.is_some_and(|q| !query_ok(q)) {
        return Err(Refuse::Invalid);
    }
    let mut stack = [""; 8];
    let mut count = 0usize;
    let mut overflow: Option<Vec<&str>> = None;
    for seg in rest.split('/') {
        if !segment_ok(seg) {
            return Err(Refuse::Invalid);
        }
        if let Some(vec) = overflow.as_mut() {
            vec.push(seg);
        } else if count < stack.len() {
            stack[count] = seg;
            count += 1;
        } else {
            let mut vec = Vec::with_capacity(12);
            vec.extend_from_slice(&stack);
            vec.push(seg);
            overflow = Some(vec);
        }
    }
    let segments = overflow.as_deref().unwrap_or(&stack[..count]);
    if is_http_only(method, segments, query) {
        return Err(Refuse::UseHttp);
    }
    raw.parse().map_err(|_| Refuse::Invalid)
}

fn unknown(id: &str, status: u16, message: &str) -> RpcReply {
    use std::fmt::Write;
    let mut wire = String::with_capacity(id.len() + message.len() + 96);
    wire.push_str(r#"{"id":"#);
    push_json_str(&mut wire, id);
    let _ = write!(wire, r#","status":{status},"code":"outcome_unknown","body":{{"error":{{"message":"#);
    push_json_str(&mut wire, message);
    wire.push_str("}}}");
    RpcReply { id: Some(id.to_owned()), wire }
}

async fn dispatch(ctx: &Ctx, call: Call, permit: Arc<OwnedSemaphorePermit>) -> RpcReply {
    let mut request = Request::builder()
        .method(call.method)
        .uri(call.uri)
        .header(header::HOST, ctx.host.clone())
        .header(header::AUTHORIZATION, ctx.bearer.clone());
    for (name, value) in [(header::ORIGIN, &ctx.origin), (header::USER_AGENT, &ctx.user_agent)] {
        if let Some(v) = value {
            request = request.header(name, v.clone());
        }
    }
    if let Some(instance) = call.instance {
        request = request.header("x-mini-instance", instance);
    }
    if call.body.is_some() {
        request = request.header(header::CONTENT_TYPE, "application/json");
    }
    let Ok(mut request) = request.body(Body::from(call.body.unwrap_or_default())) else {
        return refusal(&call.id, Refuse::Invalid);
    };
    if let Some(connect) = ctx.connect {
        request.extensions_mut().insert(connect);
    }
    let id = call.id;
    let (inner, reply_id) = (ctx.inner.clone(), id.clone());
    // A transport timeout or disconnect must not cancel a dispatched mutation. Its permit remains held until
    // execution finishes, including after this socket stops waiting, so detached work stays bounded per socket.
    let execution = tokio::spawn(async move {
        let _permit = permit;
        let Ok(response) = inner.oneshot(request).await;
        collect(&reply_id, response).await
    });
    match tokio::time::timeout(CALL_TIMEOUT, execution).await {
        Ok(Ok(reply)) => reply,
        Ok(Err(_)) => unknown(&id, 500, "The call ended without a response; its outcome is unknown."),
        Err(_) => unknown(&id, 504, "The response deadline elapsed; the host operation may still complete."),
    }
}

async fn collect(id: &str, response: Response) -> RpcReply {
    use std::fmt::Write;
    let status = response.status().as_u16();
    let ct_raw = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let json_body = ct_raw.len() >= 16 && ct_raw[..16].eq_ignore_ascii_case("application/json")
        || ct_raw.to_ascii_lowercase().contains("+json");
    let text_body = !json_body && ct_raw.len() >= 10 && ct_raw[..10].eq_ignore_ascii_case("text/plain");
    if !(json_body || text_body || ct_raw.is_empty()) {
        return if status >= 400 {
            let mut wire = String::with_capacity(id.len() + 64);
            wire.push_str(r#"{"id":"#);
            push_json_str(&mut wire, id);
            let _ = write!(wire, r#","status":{status},"body":{{"error":{{"message":"HTTP {status}"}}}}}}"#);
            RpcReply { id: Some(id.to_owned()), wire }
        } else {
            unknown(id, 502, "The call ran but its reply is not JSON; use HTTP for this call.")
        };
    }
    let Ok(bytes) = to_bytes(response.into_body(), MAX_BODY).await else {
        return unknown(id, 502, "The call ran but its reply is larger than the relay RPC limit.");
    };
    if bytes.is_empty() {
        let mut wire = String::with_capacity(id.len() + 40);
        wire.push_str(r#"{"id":"#);
        push_json_str(&mut wire, id);
        let _ = write!(wire, r#","status":{status},"body":null}}"#);
        return RpcReply { id: Some(id.to_owned()), wire };
    }
    if json_body {
        // Zero-DOM validation + raw UTF-8 splice in a single UTF-8 pass: avoids allocating any serde_json::Value nodes.
        let Ok(raw_json) = std::str::from_utf8(&bytes) else {
            return unknown(id, 502, "The call ran but its reply is not valid JSON.");
        };
        if serde_json::from_str::<serde::de::IgnoredAny>(raw_json).is_err() {
            return unknown(id, 502, "The call ran but its reply is not valid JSON.");
        }
        let raw_json = raw_json.trim();
        let mut wire = String::with_capacity(id.len() + raw_json.len() + 36);
        wire.push_str(r#"{"id":"#);
        push_json_str(&mut wire, id);
        let _ = write!(wire, r#","status":{status},"body":"#);
        wire.push_str(raw_json);
        wire.push('}');
        return RpcReply { id: Some(id.to_owned()), wire };
    }
    if status >= 400 {
        let msg = String::from_utf8_lossy(&bytes);
        let mut wire = String::with_capacity(id.len() + msg.len() + 64);
        wire.push_str(r#"{"id":"#);
        push_json_str(&mut wire, id);
        let _ = write!(wire, r#","status":{status},"body":{{"error":{{"message":"#);
        push_json_str(&mut wire, &msg);
        wire.push_str("}}}");
        return RpcReply { id: Some(id.to_owned()), wire };
    }
    unknown(id, 502, "The call ran but its reply is not JSON; use HTTP for this call.")
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::sessions::{Scope, Session};
    use super::*;
    use axum::routing::{get, post, put};
    use futures_util::{SinkExt, StreamExt};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use serde_json::json;
    use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message as M};

    pub(in crate::relay) type Socket =
        tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
    pub(in crate::relay) const ORIGIN: &str = "https://relay.test";
    /// A test route that answers with the SHA-256 (hex) of the body it received, for uploads up to `UPLOAD_MAX`.
    pub(in crate::relay) const UPLOAD_PATH: &str = "/api/v1/test-upload";
    pub(in crate::relay) const UPLOAD_MAX: usize = 8 * 1024 * 1024;
    /// A test route that streams one event and then stays open.
    pub(in crate::relay) const EVENTS_PATH: &str = "/api/v1/test-events";
    pub(in crate::relay) const FIRST_EVENT: &str = "event: ready\ndata: {}\n\n";

    pub(in crate::relay) struct Fixture {
        _dir: tempfile::TempDir,
        pub(in crate::relay) host: crate::RunningHost,
        pub(in crate::relay) addr: SocketAddr,
        pub(in crate::relay) hits: Arc<AtomicUsize>,
        pub(in crate::relay) finished: Arc<AtomicUsize>,
    }

    pub(in crate::relay) async fn fixture() -> Fixture {
        fixture_with(|builder| builder).await
    }

    /// The fixture, with `configure` applied to the host before it is built.
    pub(in crate::relay) async fn fixture_with(configure: impl FnOnce(crate::HostBuilder) -> crate::HostBuilder) -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let host = configure(crate::HostBuilder::new(dir.path()).memory_keystore().port(0)).build().unwrap().serve().await.unwrap();
        *host.state.relay.url_override.lock().unwrap() = Some(ORIGIN.into());
        let hits = Arc::new(AtomicUsize::new(0));
        let finished = Arc::new(AtomicUsize::new(0));
        let count = |delay: u64| {
            let (hits, finished) = (hits.clone(), finished.clone());
            move |_: crate::auth::Caller| async move {
                hits.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(delay)).await;
                finished.fetch_add(1, Ordering::SeqCst);
                axum::Json(json!({"ok":true}))
            }
        };
        let extra = Router::new()
            .route("/api/v1/test-count", post(count(0)))
            .route("/api/v1/test-slow", put(count(2_000)))
            .route("/api/v1/dev/test-count", post(count(0)))
            .route("/api/v1/test-big", get(|| async { axum::Json(json!({"x":"a".repeat(MAX_BODY + 1)})) }))
            .route("/api/v1/test-stream", get(|| async {
                ([(header::CONTENT_TYPE, "text/event-stream")], Body::from_stream(futures_util::stream::pending::<Result<Bytes, std::io::Error>>()))
            }))
            .route(EVENTS_PATH, get(|| async {
                let first = futures_util::stream::iter([Ok::<_, std::io::Error>(Bytes::from_static(FIRST_EVENT.as_bytes()))]);
                ([(header::CONTENT_TYPE, "text/event-stream")], Body::from_stream(first.chain(futures_util::stream::pending())))
            }))
            .route(
                UPLOAD_PATH,
                post(|body: Bytes| async move {
                    use sha2::Digest;
                    hex::encode(sha2::Sha256::digest(&body))
                })
                .layer(axum::extract::DefaultBodyLimit::max(UPLOAD_MAX)),
            )
            .with_state(host.state.clone());
        let full = host.state.relay.router.lock().unwrap().clone().unwrap().merge(extra);
        let app = router(host.state.clone(), full);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        *host.state.relay.gateway_port_override.lock().unwrap() = Some(addr.port());
        tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap() });
        Fixture { _dir: dir, host, addr, hits, finished }
    }

    pub(in crate::relay) fn paired(f: &Fixture, scope: Scope) -> Session {
        let mut sessions = f.host.state.relay.sessions.lock().unwrap();
        let invite = sessions.pair(ORIGIN, scope);
        sessions.exchange(&f.host.state, invite["token"].as_str().unwrap(), None, None).unwrap()
    }

    async fn try_connect(f: &Fixture, token: &str, origin: &str) -> Result<Socket, tokio_tungstenite::tungstenite::Error> {
        let mut request = format!("ws://{}{PATH}?token={token}", f.addr).into_client_request().unwrap();
        request.headers_mut().insert("host", HeaderValue::from_static("relay.test"));
        request.headers_mut().insert("origin", HeaderValue::from_str(origin).unwrap());
        let (mut socket, _) = tokio_tungstenite::connect_async(request).await?;
        let hello: Value = serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
        assert_eq!(hello, json!({"type":"hello","protocol":1,"maxInFlight":16,"maxBody":1048576}));
        Ok(socket)
    }

    pub(in crate::relay) async fn connect(f: &Fixture, token: &str) -> Socket {
        try_connect(f, token, ORIGIN).await.unwrap()
    }

    pub(in crate::relay) async fn call(socket: &mut Socket, frame: Value) -> Value {
        socket.send(M::Text(frame.to_string().into())).await.unwrap();
        let reply = tokio::time::timeout(Duration::from_secs(3), socket.next()).await.unwrap().unwrap().unwrap();
        serde_json::from_str(reply.to_text().unwrap()).unwrap()
    }

    /// The same call over plain HTTP through the same listener, for parity.
    async fn http(f: &Fixture, token: &str, origin: &str, method: &str, path: &str, body: Option<Value>, instance: Option<&str>) -> u16 {
        let mut r = reqwest::Client::new()
            .request(method.parse().unwrap(), format!("http://{}{path}", f.addr))
            .header("host", "relay.test")
            .header("origin", origin)
            .bearer_auth(token);
        if let Some(b) = body {
            r = r.json(&b);
        }
        if let Some(i) = instance {
            r = r.header("x-mini-instance", i);
        }
        r.send().await.unwrap().status().as_u16()
    }

    #[tokio::test]
    async fn reads_mutate_exactly_once_and_police_frames_before_dispatch() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let mut s = connect(&f, &session.token).await;
        let status = call(&mut s, json!({"id":"1","method":"GET","path":"/api/v1/status"})).await;
        assert_eq!((status["id"].as_str(), status["status"].as_u64()), (Some("1"), Some(200)));
        assert!(status["body"].is_object());
        let put = call(&mut s, json!({"id":"2","method":"PUT","path":"/api/v1/layout","body":{"panes":[],"mode":"2"}})).await;
        assert_eq!(put["status"], 200);
        let layout = call(&mut s, json!({"id":"3","method":"GET","path":"/api/v1/layout"})).await;
        assert_eq!(layout["body"]["mode"], "2");
        let counted = call(&mut s, json!({"id":"4","method":"POST","path":"/api/v1/test-count","body":{}})).await;
        assert_eq!((counted["status"].as_u64(), f.hits.load(Ordering::SeqCst)), (Some(200), 1));

        // A slow mutation that outlives the call timeout ran once, reports an unknown outcome, and is not replayed.
        let slow = call(&mut s, json!({"id":"5","method":"PUT","path":"/api/v1/test-slow","body":{}})).await;
        assert_eq!((slow["status"].as_u64(), slow["code"].as_str()), (Some(504), Some("outcome_unknown")));
        tokio::time::timeout(Duration::from_secs(3), async {
            while f.finished.load(Ordering::SeqCst) < 2 {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }).await.expect("a response timeout must not cancel the dispatched mutation");
        assert_eq!(f.hits.load(Ordering::SeqCst), 2);
        for (id, path) in [("6", "/api/v1/test-big"), ("7", "/api/v1/test-stream")] {
            let r = call(&mut s, json!({"id":id,"method":"GET","path":path})).await;
            assert_eq!(r["code"], "outcome_unknown", "{path}: after dispatch it is never use_http");
            assert_ne!(r["status"], 0);
        }

        for bad in ["not json", "{}", r#"{"id":""}"#, r#"[1]"#] {
            s.send(M::Text(bad.into())).await.unwrap();
            let r: Value = serde_json::from_str(s.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
            assert_eq!(r["code"], "invalid_frame", "{bad}");
        }
        for path in [
            "/api/v1/../v1/status", "/api/v1/a%2Fb", "/api/v1//status", "http://evil.test/api/v1/status",
            "//evil.test/api/v1/status", "/api/v1/status?token=x", "/api/v1/status?Access_Token=x", "/api/v1/status?a=%zz",
            "/api/v1/status#x", "/api/v1/./status", "/api/v2/status", "/_relay/rpc", "/api/v1/st\\atus",
        ] {
            let r = call(&mut s, json!({"id":"x","method":"POST","path":path,"body":{}})).await;
            assert_eq!((r["status"].as_u64(), r["code"].as_str()), (Some(400), Some("invalid_request")), "{path}");
        }
        for frame in [
            json!({"id":"y","method":"GET","path":"/api/v1/status","body":{}}),
            json!({"id":"y","method":"get","path":"/api/v1/status"}),
            json!({"id":"y","method":"GET","path":"/api/v1/status","extra":1}),
            json!({"id":"y","method":"GET","path":"/api/v1/status","instance":"bad\u{0}"}),
        ] {
            assert_eq!(call(&mut s, frame).await["code"], "invalid_request");
        }
        // Well-formed, but not a small JSON call: refused before anything runs, so HTTP is safe.
        for (method, path, body) in [
            ("POST", "/api/v1/dev/test-count", Some(json!({}))), ("GET", "/api/v1/dev/shell-token", None),
            ("GET", "/api/v1/events", None), ("GET", "/api/v1/requests/req_1/wait", None), ("GET", "/api/v1/relay", None),
            ("GET", "/api/v1/service/app/x/y", None), ("GET", "/api/v1/ws/pty/1", None), ("GET", "/api/v1/apps/a.b/1.0.0/index.html", None),
            ("POST", "/api/v1/cap/model/chat", Some(json!({}))), ("HEAD", "/api/v1/status", None),
            ("POST", "/api/v1/cap/model/chat", Some(json!({"stream":false}))),
            ("POST", "/api/v1/cap/process/exec", Some(json!({"timeoutMs":120000}))),
            ("POST", "/api/v1/test-count", Some(json!({"x":"a".repeat(MAX_BODY)}))),
        ] {
            let r = call(&mut s, json!({"id":"z","method":method,"path":path,"body":body})).await;
            assert_eq!(r, json!({"id":"z","status":0,"code":"use_http"}), "{method} {path}");
        }
        assert_eq!(f.hits.load(Ordering::SeqCst), 2, "refused calls never dispatched");
        s.send(M::Binary(vec![1].into())).await.unwrap();
        let closed = s.next().await.unwrap().unwrap();
        assert!(matches!(closed, M::Close(Some(ref c)) if u16::from(c.code) == 1003));
        f.host.stop().await.unwrap();
    }

    #[tokio::test]
    async fn sixteen_in_flight_then_use_http_without_queueing() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let mut s = connect(&f, &session.token).await;
        for i in 0..17 {
            s.send(M::Text(json!({"id":i.to_string(),"method":"PUT","path":"/api/v1/test-slow","body":{}}).to_string().into())).await.unwrap();
        }
        let first: Value = serde_json::from_str(s.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
        assert_eq!(first, json!({"id":"16","status":0,"code":"use_http"}));
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(f.hits.load(Ordering::SeqCst), 16);
        f.host.stop().await.unwrap();
    }

    #[tokio::test]
    async fn shell_json_routes_use_rpc_without_exposing_sibling_routes() {
        let f = fixture().await;
        let full = paired(&f, Scope::Full);
        let mut socket = connect(&f, &full.token).await;
        for path in ["/api/v1/sidebar?context=current", "/api/v1/data-protection/status"] {
            let reply = call(&mut socket, json!({"id":"read","method":"GET","path":path})).await;
            assert_eq!(reply["status"], 200, "{path}: {reply}");
            assert!(reply["body"].is_object());
        }
        let state = json!({"activeAppId":"dev.test.rpc", "presenting":true});
        let reply = call(&mut socket, json!({"id":"write","method":"PUT","path":"/api/v1/remote/shell-state","body":state})).await;
        assert_eq!(reply["status"], 200, "{reply}");
        assert_eq!(reply["body"]["ok"], true);
        let snapshot: Value = reqwest::Client::new().get(format!("{}/api/v1/remote/state", f.host.url()))
            .bearer_auth(&full.token).send().await.unwrap().error_for_status().unwrap().json().await.unwrap();
        assert_eq!(snapshot["relayShell"]["activeAppId"], "dev.test.rpc");
        assert_eq!(snapshot["shell"]["presenting"], true);
        let other = paired(&f, Scope::Full);
        let other_snapshot: Value = reqwest::Client::new().get(format!("{}/api/v1/remote/state", f.host.url()))
            .bearer_auth(&other.token).send().await.unwrap().error_for_status().unwrap().json().await.unwrap();
        assert_ne!(other_snapshot["relayShell"]["activeAppId"], "dev.test.rpc");

        for (method, path) in [
            ("POST", "/api/v1/data-protection/status"), ("POST", "/api/v1/data-protection/unlock"),
            ("GET", "/api/v1/remote/shell-state"), ("PUT", "/api/v1/remote/command"),
            ("GET", "/api/v1/remote/events"),
        ] {
            assert_eq!(call(&mut socket, json!({"id":"sibling","method":method,"path":path})).await["code"], "use_http", "{method} {path}");
        }

        let readonly = paired(&f, Scope::ReadOnly);
        let mut ro = connect(&f, &readonly.token).await;
        for (method, path, body) in [
            ("GET", "/api/v1/sidebar?context=current", None),
            ("GET", "/api/v1/data-protection/status", None),
            ("PUT", "/api/v1/remote/shell-state", Some(state)),
        ] {
            let reply = call(&mut ro, json!({"id":"scope","method":method,"path":path,"body":body})).await;
            assert_eq!(reply["status"].as_u64().unwrap() as u16,
                http(&f, &readonly.token, ORIGIN, method, path, body, None).await, "{method} {path}");
        }
        f.host.stop().await.unwrap();
    }

    #[tokio::test]
    async fn a_revocation_by_another_process_closes_the_rpc_socket_within_1_2_s() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let mut socket = connect(&f, &session.token).await;
        let other = mini_store::Store::open(f.host.state.store.path().unwrap()).unwrap();
        let revoked = std::time::Instant::now();
        assert!(other.token_delete(&crate::state::hash_token(&session.token)).unwrap());
        let closed = tokio::time::timeout(Duration::from_millis(1200), async {
            loop {
                match socket.next().await {
                    Some(Ok(M::Close(frame))) => return frame.map(|c| u16::from(c.code)),
                    Some(Ok(_)) => continue,
                    _ => return None,
                }
            }
        }).await.expect("the rpc socket outlived an external revocation by more than 1.2 s");
        assert_eq!(closed, Some(4401));
        println!("rpc socket closed {:?} after an external revocation", revoked.elapsed());
        f.host.stop().await.unwrap();
    }

    #[tokio::test]
    async fn read_only_and_app_scope_match_http_and_revoke_closes_only_that_socket() {
        let f = fixture().await;
        let readonly = paired(&f, Scope::ReadOnly);
        let full = paired(&f, Scope::Full);
        let mut ro = connect(&f, &readonly.token).await;
        assert_eq!(call(&mut ro, json!({"id":"1","method":"GET","path":"/api/v1/status"})).await["status"], 200);
        let denied = call(&mut ro, json!({"id":"2","method":"PUT","path":"/api/v1/layout","body":{"panes":[],"mode":"3"}})).await;
        assert_eq!(denied["status"], 403);
        assert!(denied["body"]["error"]["message"].as_str().unwrap().contains("read-only"));
        let counted = call(&mut ro, json!({"id":"3","method":"POST","path":"/api/v1/test-count","body":{}})).await;
        assert_eq!((counted["status"].as_u64(), f.hits.load(Ordering::SeqCst)), (Some(403), 0));

        // An app token, from a sandboxed (opaque-origin) frame, bound to one view: the host's own checks decide.
        let app = f.host.state.mint_token(TokenKind::App, Some("dev.test.rpc"), None,
            json!({"parentToken":crate::state::hash_token(&full.token),"instance":"view-1"}), Some(60_000)).unwrap().0;
        assert!(try_connect(&f, &full.token, "null").await.is_err(), "a user token cannot open a socket from an opaque origin");
        assert!(try_connect(&f, &full.token, "https://evil.test").await.is_err());
        let mut a = try_connect(&f, &app, "null").await.unwrap();
        for (method, path, body, instance) in [
            ("GET", "/api/v1/status", None, None),
            ("GET", "/api/v1/settings/core", None, None),
            ("PUT", "/api/v1/layout", Some(json!({"panes":[],"mode":"4"})), None),
            ("POST", "/api/v1/cap/host.webview/navigate", Some(json!({"url":"https://a.test"})), Some("view-2")),
            ("POST", "/api/v1/cap/host.webview/navigate", Some(json!({"url":"https://a.test"})), Some("view-1")),
        ] {
            let mut frame = json!({"id":"a","method":method,"path":path});
            if let Some(b) = &body { frame["body"] = b.clone(); }
            if let Some(i) = instance { frame["instance"] = json!(i); }
            let rpc = call(&mut a, frame).await;
            assert_eq!(rpc["status"].as_u64().unwrap() as u16, http(&f, &app, "null", method, path, body, instance).await, "{method} {path} {instance:?}");
        }

        let mut survivor = connect(&f, &full.token).await;
        assert!(f.host.state.relay.sessions.lock().unwrap().revoke(&f.host.state, &readonly.metadata.id).unwrap());
        let closed = tokio::time::timeout(Duration::from_millis(1500), async {
            loop {
                match ro.next().await {
                    Some(Ok(M::Close(frame))) => return frame.map(|c| u16::from(c.code)),
                    Some(Ok(_)) => continue,
                    _ => return None,
                }
            }
        }).await.expect("revocation closes the socket promptly");
        assert_eq!(closed, Some(4401));
        assert_eq!(call(&mut survivor, json!({"id":"s","method":"GET","path":"/api/v1/status"})).await["status"], 200);
        f.host.stop().await.unwrap();
    }

    #[tokio::test]
    async fn wave6_zero_dom_rpc_and_gateway_cache_guard() {
        let f = fixture().await;
        let full = paired(&f, Scope::Full);
        let mut s = connect(&f, &full.token).await;

        // 1) Measure 50 consecutive Zero-DOM Relay RPC calls over WS.
        let t0 = std::time::Instant::now();
        for i in 0..50 {
            let reply = call(&mut s, json!({"id": format!("b{i}"), "method": "GET", "path": "/api/v1/status"})).await;
            assert_eq!(reply["status"], 200);
        }
        let rpc_us = (t0.elapsed().as_secs_f64() * 1_000_000.0) / 50.0;

        // 2) Verify signed-in Relay gateway preserves full caching on shared fonts, kit.css, and licenses.
        let client = reqwest::Client::builder().no_gzip().no_brotli().no_deflate().build().unwrap();
        let base = format!("http://{}", f.addr);
        let cookie = format!("__Host-mini-relay={}", full.token);

        let font = client
            .get(format!("{base}/shared/v1/fonts/GoogleSans-Variable-Latin.woff2"))
            .header("host", "relay.test")
            .header("cookie", &cookie)
            .send()
            .await
            .unwrap();
        assert_eq!(font.status().as_u16(), 200);
        let font_cc = font.headers().get("cache-control").and_then(|v| v.to_str().ok()).unwrap_or("");
        assert!(font_cc.contains("max-age=31536000") && font_cc.contains("immutable"), "signed-in relay font Cache-Control regressed: {font_cc:?}");

        let lic = client
            .get(format!("{base}/licenses/third-party-licenses.json"))
            .header("host", "relay.test")
            .header("cookie", &cookie)
            .header("accept-encoding", "gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(lic.status().as_u16(), 200);
        let lic_ce = lic.headers().get("content-encoding").and_then(|v| v.to_str().ok()).unwrap_or("none").to_string();
        let lic_etag = lic.headers().get("etag").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        let lic_bytes = lic.bytes().await.unwrap().len();
        assert_eq!(lic_ce, "gzip");
        assert!(!lic_etag.is_empty());
        let lic_304 = client
            .get(format!("{base}/licenses/third-party-licenses.json"))
            .header("host", "relay.test")
            .header("cookie", &cookie)
            .header("accept-encoding", "gzip")
            .header("if-none-match", &lic_etag)
            .send()
            .await
            .unwrap();
        assert_eq!(lic_304.status().as_u16(), 304);

        println!(
            "[WAVE6 GUARD relay/rpc+gateway] 50x_zero_dom_rpc_avg={rpc_us:.0}us | signed_in_font_cc={font_cc:?} | relay_licenses={lic_bytes}B (ce={lic_ce}) + 304"
        );
        f.host.stop().await.unwrap();
    }

    #[test]
    #[ignore = "Relay RPC codec benchmark: CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test -p mini-host --release --lib bench_relay_rpc_codec -- --ignored --nocapture"]
    fn bench_relay_rpc_codec() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let req_text = format!(
            r#"{{"id":"req_1","method":"POST","path":"/api/v1/kv/notes/item_42","body":{{"title":"Project Plan","tags":["fast","relay"],"content":"{}"}}}}"#,
            "collaborative note paragraph ".repeat(120)
        );
        let resp_bytes = Bytes::from(format!(
            r#"{{"items":[{}],"nextCursor":null}}"#,
            (0..64)
                .map(|i| format!(
                    r#"{{"id":"it_{i}","title":"Task {i}","done":false,"body":"details for remote workspace item {i}"}}"#
                ))
                .collect::<Vec<_>>()
                .join(",")
        ));

        let iters = 10_000usize;
        let permits = Arc::new(Semaphore::new(MAX_IN_FLIGHT));
        let mut ids = HashSet::new();
        let mut acc_ns = Vec::with_capacity(iters);
        let t_acc = Instant::now();
        for _ in 0..iters {
            let t0 = Instant::now();
            let (call, permit) = accept(&req_text, &mut ids, &permits).ok().unwrap();
            ids.remove(&call.id);
            drop(permit);
            std::hint::black_box(call);
            acc_ns.push(t0.elapsed().as_nanos());
        }
        let acc_el = t_acc.elapsed();

        let mut col_ns = Vec::with_capacity(iters);
        let t_col = Instant::now();
        rt.block_on(async {
            for _ in 0..iters {
                let t0 = Instant::now();
                let resp = Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(resp_bytes.clone()))
                    .unwrap();
                let reply = collect("req_1", resp).await;
                std::hint::black_box(reply.wire);
                col_ns.push(t0.elapsed().as_nanos());
            }
        });
        let col_el = t_col.elapsed();
        acc_ns.sort_unstable();
        col_ns.sort_unstable();
        let pct = |v: &[u128], q: f64| v[((v.len() - 1) as f64 * q).round() as usize] as f64 / 1000.0;
        println!(
            "BENCH R4_relay_rpc_codec ({iters} reqs={}B, resps={}B):\n  \
             accept:  {:.0} req/s | p50={:.2}us p99={:.2}us\n  \
             collect: {:.0} res/s | p50={:.2}us p99={:.2}us",
            req_text.len(),
            resp_bytes.len(),
            iters as f64 / acc_el.as_secs_f64(),
            pct(&acc_ns, 0.50),
            pct(&acc_ns, 0.99),
            iters as f64 / col_el.as_secs_f64(),
            pct(&col_ns, 0.50),
            pct(&col_ns, 0.99),
        );
    }
}
