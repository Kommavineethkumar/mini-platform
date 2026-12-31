//! A small Chrome DevTools Protocol client: one WebSocket to the browser endpoint, flat sessions
//! (`sessionId` on each message), request/response by id, events on a channel.

use futures_util::{SinkExt, StreamExt};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::Message;

/// How long one CDP command may take.
pub const CALL_TIMEOUT: Duration = Duration::from_secs(20);

/// Zero-parse, zero-copy representation of a `Page.screencastFrame` CDP event.
/// Takes ownership of the WebSocket `Utf8Bytes` buffer directly so the 200-400 KB base64 payload
/// is sliced in-place with zero JSON AST allocation and zero payload copying.
#[derive(Debug, Clone)]
pub struct RawScreencastFrame {
    pub raw: tokio_tungstenite::tungstenite::Utf8Bytes,
    pub data_range: std::ops::Range<usize>,
    pub frame_session_id: i64,
    pub device_width: Option<f64>,
    pub device_height: Option<f64>,
    pub offset_top: Option<f64>,
    pub page_scale_factor: Option<f64>,
}

impl RawScreencastFrame {
    #[inline]
    pub fn data(&self) -> &str {
        &self.raw.as_str()[self.data_range.clone()]
    }
}

#[derive(Debug, Clone)]
pub struct CdpEvent {
    pub received_at: std::time::Instant,
    pub method: String,
    pub params: Value,
    pub session_id: Option<String>,
    pub raw_frame: Option<RawScreencastFrame>,
}

/// Who waits for an answer, by command: the session it was sent to, and where the answer goes.
type Pending = Mutex<HashMap<u64, (Option<String>, oneshot::Sender<Result<Value, String>>)>>;

/// The engine never answers a command whose page went away meanwhile (a button that closes its own window).
const PAGE_GONE: &str = "the page closed";

pub struct Cdp {
    out: mpsc::UnboundedSender<String>,
    next: Arc<AtomicU64>,
    pending: Arc<Pending>,
    closed: Arc<AtomicBool>,
}

impl Cdp {
    /// Connect to `ws://127.0.0.1:<port>/devtools/browser/<id>` (loopback only).
    pub async fn connect(ws_url: &str) -> MiniResult<(Arc<Cdp>, mpsc::UnboundedReceiver<CdpEvent>)> {
        Self::connect_with_blocked(ws_url, Arc::new(AtomicBool::new(false))).await
    }

    /// Connect with a shared `has_blocked` flag so `Fetch.requestPaused` can be continued in sub-microsecond
    /// time directly on the CDP reader task whenever no hosts are blocked.
    pub async fn connect_with_blocked(ws_url: &str, has_blocked: Arc<AtomicBool>) -> MiniResult<(Arc<Cdp>, mpsc::UnboundedReceiver<CdpEvent>)> {
        let rest = ws_url.strip_prefix("ws://127.0.0.1:").ok_or_else(|| MiniError::internal("the engine's DevTools address is not on loopback"))?;
        let port: u16 = rest.split('/').next().and_then(|p| p.parse().ok()).ok_or_else(|| MiniError::internal("bad DevTools address"))?;
        let tcp = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.map_err(|e| MiniError::internal(format!("could not reach the engine: {e}")))?;
        let _ = tcp.set_nodelay(true);
        let cfg = tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default().max_message_size(Some(256 << 20)).max_frame_size(Some(256 << 20));
        let (ws, _) = tokio_tungstenite::client_async_with_config(ws_url, tcp, Some(cfg))
            .await
            .map_err(|e| MiniError::internal(format!("could not open the engine's DevTools socket: {e}")))?;
        let (mut tx, mut rx) = ws.split();
        let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
        let (ev_tx, ev_rx) = mpsc::unbounded_channel::<CdpEvent>();
        let next = Arc::new(AtomicU64::new(1));
        let pending: Arc<Pending> = Arc::new(Mutex::new(HashMap::new()));
        let closed = Arc::new(AtomicBool::new(false));
        tokio::spawn(async move {
            while let Some(m) = out_rx.recv().await {
                if tx.feed(Message::Text(m.into())).await.is_err() {
                    break;
                }
                while let Ok(next) = out_rx.try_recv() {
                    if tx.feed(Message::Text(next.into())).await.is_err() {
                        let _ = tx.close().await;
                        return;
                    }
                }
                if tx.flush().await.is_err() {
                    break;
                }
            }
            let _ = tx.close().await;
        });
        {
            let pending = pending.clone();
            let closed = closed.clone();
            let out_fast = out_tx.clone();
            let next_fast = next.clone();
            let blocked_fast = has_blocked.clone();
            tokio::spawn(async move {
                while let Some(m) = rx.next().await {
                    let parsed = match m {
                        Ok(Message::Text(t)) => {
                            // Fast-path 1: fire-and-forget `post()` replies use odd IDs; skip JSON parse & mutex.
                            if is_post_reply(&t) {
                                continue;
                            }
                            // Fast-path 2: skip high-frequency unused CDP events with zero allocations.
                            if is_ignored_cdp_event(&t) {
                                continue;
                            }
                            // Fast-path 3: when no hosts are blocked, immediately continue `Fetch.requestPaused`
                            // directly from the reader task without parsing the full request or waiting behind screencast frames.
                            if !blocked_fast.load(Ordering::Relaxed) {
                                if let Some((rid, sess)) = extract_fetch_paused_fast(&t) {
                                    let id = (next_fast.fetch_add(1, Ordering::Relaxed) << 1) | 1;
                                    let _ = out_fast.send(format_continue_request(id, rid, sess));
                                    continue;
                                }
                            }
                            // Fast-path 4: zero-parse, zero-copy extraction for 60fps `Page.screencastFrame` events.
                            // Moves the owned Utf8Bytes buffer (O(1) Bytes refcount) and scans only the ~180B trailer.
                            if is_screencast_frame(&t) {
                                if let Some((raw_frame, session_id)) = extract_screencast_frame_fast(t.clone()) {
                                    let ev = CdpEvent {
                                        received_at: std::time::Instant::now(),
                                        method: String::from("Page.screencastFrame"),
                                        params: Value::Null,
                                        session_id,
                                        raw_frame: Some(raw_frame),
                                    };
                                    if ev_tx.send(ev).is_err() {
                                        break;
                                    }
                                    continue;
                                }
                            }
                            serde_json::from_str::<Value>(&t)
                        }
                        Ok(Message::Binary(b)) => serde_json::from_slice::<Value>(&b),
                        Ok(Message::Close(_)) | Err(_) => break,
                        Ok(_) => continue,
                    };
                    let Ok(Value::Object(mut obj)) = parsed else { continue };
                    if let Some(id) = obj.get("id").and_then(Value::as_u64) {
                        if let Some((_, tx)) = pending.lock().unwrap().remove(&id) {
                            let r = match obj.remove("error") {
                                Some(e) => Err(e.get("message").and_then(Value::as_str).unwrap_or("CDP error").to_string()),
                                None => Ok(obj.remove("result").unwrap_or(Value::Null)),
                            };
                            let _ = tx.send(r);
                        }
                        continue;
                    }
                    if let Some(Value::String(method)) = obj.remove("method") {
                        let ev = CdpEvent {
                            received_at: std::time::Instant::now(),
                            method,
                            params: obj.remove("params").unwrap_or(Value::Null),
                            session_id: match obj.remove("sessionId") {
                                Some(Value::String(s)) => Some(s),
                                _ => None,
                            },
                            raw_frame: None,
                        };
                        let gone = match ev.method.as_str() {
                            "Target.detachedFromTarget" => ev.params["sessionId"].as_str(),
                            "Inspector.targetCrashed" => ev.session_id.as_deref(),
                            _ => None,
                        };
                        if let Some(gone) = gone {
                            for (_, (_, tx)) in pending.lock().unwrap().extract_if(|_, (session, _)| session.as_deref() == Some(gone)) {
                                let _ = tx.send(Err(PAGE_GONE.into()));
                            }
                        }
                        if ev_tx.send(ev).is_err() {
                            break;
                        }
                    }
                }
                closed.store(true, Ordering::Relaxed);
                // Fail whatever is still waiting.
                for (_, (_, tx)) in pending.lock().unwrap().drain() {
                    let _ = tx.send(Err("the engine closed the connection".into()));
                }
            });
        }
        Ok((Arc::new(Cdp { out: out_tx, next, pending, closed }), ev_rx))
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Relaxed) || self.out.is_closed()
    }

    /// Format a CDP command directly without allocating an intermediate `serde_json::Value` map.
    fn frame(&self, id: u64, method: &str, params: Value, session: Option<&str>) -> String {
        use std::fmt::Write as _;
        let p = params.to_string();
        let cap = 36 + method.len() + p.len() + session.map_or(0, |s| s.len() + 16);
        let mut out = String::with_capacity(cap);
        let _ = write!(out, r#"{{"id":{id},"method":"{method}","params":{p}"#);
        if let Some(s) = session {
            let _ = write!(out, r#","sessionId":"{s}""#);
        }
        out.push('}');
        out
    }

    /// Send a command and wait for its result.
    pub async fn send(&self, method: &str, params: Value, session: Option<&str>) -> MiniResult<Value> {
        self.send_timeout(method, params, session, CALL_TIMEOUT).await
    }

    pub async fn send_timeout(&self, method: &str, params: Value, session: Option<&str>, limit: Duration) -> MiniResult<Value> {
        self.issue(method, params, session)?.wait_timeout(limit).await
    }

    /// Queue a command now, without waiting for its answer. Commands go out on the socket in the order they were
    /// issued, so a command issued while a lock is held is ordered before anything issued after that lock is released,
    /// even when its answer comes much later (a navigation a dialog holds open). Await the answer with [`Issued::wait`].
    pub fn issue(&self, method: &str, params: Value, session: Option<&str>) -> MiniResult<Issued<'_>> {
        if self.is_closed() {
            return Err(MiniError::new(ErrorCode::UpstreamError, "The engine is not running."));
        }
        // Even IDs identify commands with a waiter in `pending`.
        let id = self.next.fetch_add(1, Ordering::Relaxed) << 1;
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, (session.map(String::from), tx));
        if self.out.send(self.frame(id, method, params, session)).is_err() {
            self.pending.lock().unwrap().remove(&id);
            return Err(MiniError::new(ErrorCode::UpstreamError, "The engine is not running."));
        }
        Ok(Issued { pending: self.pending.clone(), id, method: method.to_owned(), rx, armed: true, _client: std::marker::PhantomData })
    }

    /// Commands whose answer someone is still waiting for (tests: no sender outlives its waiter).
    #[cfg(test)]
    pub(crate) fn pending_len(&self) -> usize {
        self.pending.lock().unwrap().len()
    }

    /// Fire and forget (input, frame acks): the answer is dropped without parsing JSON (odd ID).
    pub fn post(&self, method: &str, params: Value, session: Option<&str>) {
        let id = (self.next.fetch_add(1, Ordering::Relaxed) << 1) | 1;
        let _ = self.out.send(self.frame(id, method, params, session));
    }

    /// Fire and forget with pre-formatted JSON params: avoids building a `serde_json::Value` AST.
    pub fn post_raw(&self, method: &str, raw_params: &str, session: Option<&str>) {
        use std::fmt::Write as _;
        let id = (self.next.fetch_add(1, Ordering::Relaxed) << 1) | 1;
        let cap = 36 + method.len() + raw_params.len() + session.map_or(0, |s| s.len() + 16);
        let mut out = String::with_capacity(cap);
        let _ = write!(out, r#"{{"id":{id},"method":"{method}","params":{raw_params}"#);
        if let Some(s) = session {
            let _ = write!(out, r#","sessionId":"{s}""#);
        }
        out.push('}');
        let _ = self.out.send(out);
    }

    /// Sub-100ns fire-and-forget `Page.screencastFrameAck` with zero intermediate allocations.
    pub fn post_screencast_ack(&self, frame_sid: i64, session: Option<&str>) {
        let id = (self.next.fetch_add(1, Ordering::Relaxed) << 1) | 1;
        let _ = self.out.send(format_screencast_ack(id, frame_sid, session));
    }
}

/// A command already queued for the engine ([`Cdp::issue`]); its answer has not been awaited yet. Dropping it without
/// waiting leaves the command running and drops its answer, and forgets its pending entry (no sender is left behind
/// for an answer nobody reads). [`Issued::detach`] keeps waiting past the borrow of the client (a watcher task).
pub struct Issued<'a> {
    pending: Arc<Pending>,
    id: u64,
    method: String,
    rx: oneshot::Receiver<Result<Value, String>>,
    /// Whether dropping this handle forgets the pending entry (false once [`Issued::detach`] handed it on).
    armed: bool,
    _client: std::marker::PhantomData<&'a Cdp>,
}

impl Drop for Issued<'_> {
    fn drop(&mut self) {
        if self.armed {
            self.pending.lock().unwrap().remove(&self.id);
        }
    }
}

impl Issued<'_> {
    /// Wait (up to [`CALL_TIMEOUT`]) for the command's answer.
    pub async fn wait(self) -> MiniResult<Value> {
        self.wait_timeout(CALL_TIMEOUT).await
    }

    pub async fn wait_timeout(mut self, limit: Duration) -> MiniResult<Value> {
        self.answer_until(tokio::time::Instant::now() + limit).await
        // Dropping `self` forgets the pending entry (a timeout leaves no sender behind).
    }

    /// Wait for the answer until `deadline`, keeping the command: a caller that stops waiting (a dialog cut the wait
    /// short) still holds it, to drop or [`Issued::detach`]. Cancel-safe; not to be polled again once it returned.
    pub async fn answer_until(&mut self, deadline: tokio::time::Instant) -> MiniResult<Value> {
        match tokio::time::timeout_at(deadline, &mut self.rx).await {
            Ok(Ok(Ok(v))) => Ok(v),
            Ok(Ok(Err(e))) if e == PAGE_GONE => Err(MiniError::not_found("That page has closed.")),
            Ok(Ok(Err(e))) => Err(MiniError::new(ErrorCode::UpstreamError, format!("The engine refused {}: {e}", self.method))),
            Ok(Err(_)) => Err(MiniError::new(ErrorCode::UpstreamError, "The engine closed the connection.")),
            Err(_) => Err(MiniError::new(ErrorCode::Timeout, "The page took too long to answer.")),
        }
    }

    /// The same command, no longer tied to the client's borrow: to be awaited by a task that outlives the caller.
    pub fn detach(mut self) -> Issued<'static> {
        let (_, closed) = oneshot::channel();
        let detached = Issued {
            pending: self.pending.clone(),
            id: self.id,
            method: std::mem::take(&mut self.method),
            rx: std::mem::replace(&mut self.rx, closed),
            armed: true,
            _client: std::marker::PhantomData,
        };
        // The pending entry now belongs to `detached`; dropping the husk must not forget it.
        self.armed = false;
        detached
    }
}

/// Returns `true` for CDP replies to fire-and-forget `Cdp::post` commands (odd `id`),
/// skipping JSON parsing and `pending` mutex lookup in ~10 ns.
pub(crate) fn is_post_reply(raw: &str) -> bool {
    let Some(rest) = raw.strip_prefix(r#"{"id":"#) else { return false };
    let bytes = rest.as_bytes();
    let mut i = 0;
    let mut id: u64 = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        id = id.wrapping_mul(10).wrapping_add(u64::from(bytes[i] - b'0'));
        i += 1;
    }
    i > 0 && (id & 1) == 1
}

/// Zero-allocation extraction of `(requestId, sessionId)` from a `Fetch.requestPaused` CDP event.
///
/// Only matches compact Chrome-formatted events (`{"method":"Fetch.requestPaused",...}` or
/// `{"sessionId":"...","method":"Fetch.requestPaused",...}`) whose `requestId` and `sessionId`
/// contain no JSON escape characters; anything unusual falls back to full `serde_json` parsing.
pub(crate) fn extract_fetch_paused_fast(raw: &str) -> Option<(&str, Option<&str>)> {
    let (after_method, leading_sess) =
        if let Some(rest) = raw.strip_prefix(r#"{"method":"Fetch.requestPaused","#) {
            (rest, None)
        } else {
            let rest = raw.strip_prefix(r#"{"sessionId":""#)?;
            let end = rest.find('"')?;
            let sess = &rest[..end];
            if sess.contains('\\') {
                return None;
            }
            let after = rest[end + 1..].strip_prefix(r#","method":"Fetch.requestPaused","#)?;
            (after, Some(sess))
        };
    let rid_start = after_method.find(r#""requestId":""#)? + 13;
    let rid_rest = &after_method[rid_start..];
    let rid_end = rid_rest.find('"')?;
    let rid = &rid_rest[..rid_end];
    if rid.is_empty() || rid.contains('\\') {
        return None;
    }
    let session = match leading_sess {
        Some(s) => Some(s),
        None => match raw.rfind(r#","sessionId":""#) {
            Some(pos) => {
                let s_rest = &raw[pos + 14..];
                let s_end = s_rest.find('"')?;
                let s = &s_rest[..s_end];
                if s.contains('\\') {
                    return None;
                }
                Some(s)
            }
            None => None,
        },
    };
    Some((rid, session))
}

/// Format a `Fetch.continueRequest` CDP command directly without any `serde_json::Value` allocation.
pub(crate) fn format_continue_request(id: u64, request_id: &str, session: Option<&str>) -> String {
    use std::fmt::Write as _;
    let cap = 64 + request_id.len() + session.map_or(0, |s| s.len() + 16);
    let mut out = String::with_capacity(cap);
    let _ = write!(out, r#"{{"id":{id},"method":"Fetch.continueRequest","params":{{"requestId":"{request_id}"}}"#);
    if let Some(s) = session {
        let _ = write!(out, r#","sessionId":"{s}""#);
    }
    out.push('}');
    out
}

/// Zero-allocation fast-path pre-filter for high-frequency CDP events that Mini never handles.
///
/// Chromium emits thousands of `Network.dataReceived`, `Network.*ExtraInfo`, `Network.resourceChangedPriority`
/// and `Page.lifecycleEvent` frames per page load. Skipping them before `serde_json::from_str` avoids
/// allocating and dropping thousands of JSON trees on the CDP reader task.
///
/// Command replies always carry `"id":` and are never skipped.
pub(crate) fn is_ignored_cdp_event(raw: &str) -> bool {
    // Only consider compact JSON objects starting with `{"method":"` (how Chrome serializes CDP events)
    // or `{"sessionId":"...","method":"`. Command replies start with `{"id":`.
    let rest = if let Some(r) = raw.strip_prefix(r#"{"method":""#) {
        r
    } else if raw.starts_with(r#"{"sessionId":""#) {
        let Some(after) = raw.find(r#","method":""#) else { return false };
        &raw[after + 11..]
    } else {
        return false;
    };
    let Some(end) = rest.find('"') else { return false };
    let method = &rest[..end];
    matches!(
        method,
        "Network.dataReceived"
            | "Network.requestWillBeSentExtraInfo"
            | "Network.responseReceivedExtraInfo"
            | "Network.resourceChangedPriority"
            | "Network.requestServedFromCache"
            | "Network.policyUpdated"
            | "Network.reportingApiReportAdded"
            | "Network.reportingApiEndpointsChangedForOrigin"
            | "Page.domContentEventFired"
            | "Page.lifecycleEvent"
            | "Page.frameAttached"
            | "Page.frameDetached"
    )
}

/// Format a `Page.screencastFrameAck` CDP command directly without any `serde_json::Value` allocation.
#[inline]
pub(crate) fn format_screencast_ack(id: u64, frame_sid: i64, session: Option<&str>) -> String {
    use std::fmt::Write as _;
    let cap = 72 + session.map_or(0, |s| s.len() + 16);
    let mut out = String::with_capacity(cap);
    let _ = write!(out, r#"{{"id":{id},"method":"Page.screencastFrameAck","params":{{"sessionId":{frame_sid}}}"#);
    if let Some(s) = session {
        let _ = write!(out, r#","sessionId":"{s}""#);
    }
    out.push('}');
    out
}

/// Fast O(1) prefix check for Chrome's `Page.screencastFrame` event.
#[inline]
pub(crate) fn is_screencast_frame(raw: &str) -> bool {
    if raw.starts_with(r#"{"method":"Page.screencastFrame","#) {
        return true;
    }
    if let Some(rest) = raw.strip_prefix(r#"{"sessionId":""#) {
        if let Some(end) = rest.find('"') {
            return rest[end + 1..].starts_with(r#","method":"Page.screencastFrame","#);
        }
    }
    false
}

#[inline]
fn extract_json_f64(haystack: &str, key_pat: &str) -> Option<f64> {
    let pos = haystack.find(key_pat)?;
    let rest = &haystack[pos + key_pat.len()..];
    let bytes = rest.as_bytes();
    let mut end = 0;
    while end < bytes.len() && matches!(bytes[end], b'0'..=b'9' | b'.' | b'-' | b'+' | b'e' | b'E') {
        end += 1;
    }
    if end == 0 {
        return None;
    }
    rest[..end].parse::<f64>().ok()
}

#[inline]
fn extract_json_i64(haystack: &str, key_pat: &str) -> Option<i64> {
    let pos = haystack.find(key_pat)?;
    let rest = &haystack[pos + key_pat.len()..];
    let bytes = rest.as_bytes();
    let mut end = 0;
    while end < bytes.len() && matches!(bytes[end], b'0'..=b'9' | b'-') {
        end += 1;
    }
    if end == 0 {
        return None;
    }
    rest[..end].parse::<i64>().ok()
}

/// Zero-parse, zero-copy O(1) extractor for `Page.screencastFrame`.
/// Finds the end of `"data":"..."` by scanning backwards from the ~180-byte metadata trailer
/// instead of scanning 256 KB+ of base64 forward, achieving sub-microsecond extraction independent of frame size.
pub(crate) fn extract_screencast_frame_fast(raw_bytes: tokio_tungstenite::tungstenite::Utf8Bytes) -> Option<(RawScreencastFrame, Option<String>)> {
    let raw = raw_bytes.as_str();
    let (leading_sess, search_from) = if raw.starts_with(r#"{"method":"Page.screencastFrame","#) {
        (None, 33)
    } else {
        let rest = raw.strip_prefix(r#"{"sessionId":""#)?;
        let end = rest.find('"')?;
        let sess = &rest[..end];
        if sess.contains('\\') {
            return None;
        }
        let after_off = 14 + end + 1;
        if !raw[after_off..].starts_with(r#","method":"Page.screencastFrame","#) {
            return None;
        }
        (Some(sess.to_owned()), after_off + 33)
    };

    let data_key = r#""data":""#;
    let data_rel = raw[search_from..].find(data_key)?;
    let data_start = search_from + data_rel + data_key.len();
    // O(1) reverse scan: Chrome always places `","metadata":{` right after `"data":"..."`,
    // so scanning backwards inspects only the ~180-byte trailer instead of 256+ KB of base64!
    let data_end = if let Some(pos) = raw.rfind(r#"","metadata":{"#) {
        if pos >= data_start { pos } else { data_start + raw[data_start..].find('"')? }
    } else {
        data_start + raw[data_start..].find('"')?
    };
    let after_data = &raw[data_end + 1..];
    let before_data = &raw[search_from..data_start - data_key.len()];

    // Scan only the small regions outside the 200-400 KB base64 payload!
    let frame_session_id = extract_json_i64(after_data, r#""sessionId":"#)
        .or_else(|| extract_json_i64(before_data, r#""sessionId":"#))?;
    let device_width = extract_json_f64(after_data, r#""deviceWidth":"#)
        .or_else(|| extract_json_f64(before_data, r#""deviceWidth":"#));
    let device_height = extract_json_f64(after_data, r#""deviceHeight":"#)
        .or_else(|| extract_json_f64(before_data, r#""deviceHeight":"#));
    let offset_top = extract_json_f64(after_data, r#""offsetTop":"#)
        .or_else(|| extract_json_f64(before_data, r#""offsetTop":"#));
    let page_scale_factor = extract_json_f64(after_data, r#""pageScaleFactor":"#)
        .or_else(|| extract_json_f64(before_data, r#""pageScaleFactor":"#));

    let session_id = match leading_sess {
        Some(s) => Some(s),
        None => after_data.rfind(r#","sessionId":""#).and_then(|pos| {
            let s_rest = &after_data[pos + 14..];
            let s_end = s_rest.find('"')?;
            let s = &s_rest[..s_end];
            (!s.contains('\\')).then(|| s.to_owned())
        }),
    };

    Some((
        RawScreencastFrame {
            raw: raw_bytes,
            data_range: data_start..data_end,
            frame_session_id,
            device_width,
            device_height,
            offset_top,
            page_scale_factor,
        },
        session_id,
    ))
}

#[cfg(test)]
mod tests {
    use super::{
        extract_fetch_paused_fast, extract_screencast_frame_fast, format_continue_request,
        format_screencast_ack, is_ignored_cdp_event, is_post_reply, is_screencast_frame,
    };

    /// A button that closes its own window: the engine answers nothing for it, and the click would wait out its whole limit.
    #[tokio::test]
    async fn a_command_ends_when_its_page_goes_away() {
        use futures_util::{SinkExt, StreamExt};
        use tokio_tungstenite::tungstenite::Message;
        let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://127.0.0.1:{}/devtools/browser/test", server.local_addr().unwrap().port());
        tokio::spawn(async move {
            let mut ws = tokio_tungstenite::accept_async(server.accept().await.unwrap().0).await.unwrap();
            for _ in 0..3 {
                ws.next().await.unwrap().unwrap();
            }
            ws.send(Message::Text(r#"{"method":"Target.detachedFromTarget","params":{"sessionId":"closes"}}"#.into())).await.unwrap();
            ws.send(Message::Text(r#"{"method":"Inspector.targetCrashed","params":{},"sessionId":"crashes"}"#.into())).await.unwrap();
            while ws.next().await.is_some() {}
        });
        let (cdp, _events) = super::Cdp::connect(&url).await.unwrap();
        let ask = |session| cdp.issue("Runtime.evaluate", serde_json::json!({}), Some(session)).unwrap();
        let (closes, crashes, stays) = (ask("closes"), ask("crashes"), ask("stays"));
        for asked in [closes, crashes] {
            let e = asked.wait_timeout(std::time::Duration::from_secs(5)).await.unwrap_err();
            assert_eq!(e.message, "That page has closed.");
        }
        assert_eq!(cdp.pending_len(), 1, "the page that stays still owes its answer");
        drop(stays);
    }

    #[test]
    fn skips_high_frequency_ignored_cdp_events() {
        assert!(is_ignored_cdp_event(r#"{"method":"Network.dataReceived","params":{"requestId":"1","dataLength":65536},"sessionId":"s1"}"#));
        assert!(is_ignored_cdp_event(r#"{"sessionId":"s1","method":"Network.requestWillBeSentExtraInfo","params":{}}"#));
        assert!(is_ignored_cdp_event(r#"{"method":"Network.responseReceivedExtraInfo","params":{}}"#));
        assert!(is_ignored_cdp_event(r#"{"method":"Network.resourceChangedPriority","params":{}}"#));
        assert!(is_ignored_cdp_event(r#"{"method":"Page.lifecycleEvent","params":{}}"#));
        assert!(!is_ignored_cdp_event(r#"{"method":"Page.frameRequestedNavigation","params":{}}"#), "says which page a link opens a new tab from");
    }

    #[test]
    fn never_skips_replies_or_handled_events() {
        assert!(!is_ignored_cdp_event(r#"{"id":42,"result":{}}"#));
        assert!(!is_ignored_cdp_event(r#"{"id":42,"result":{"method":"Network.dataReceived"}}"#));
        assert!(!is_ignored_cdp_event(r#"{"method":"Network.requestWillBeSent","params":{}}"#));
        assert!(!is_ignored_cdp_event(r#"{"method":"Network.responseReceived","params":{}}"#));
        assert!(!is_ignored_cdp_event(r#"{"method":"Network.loadingFinished","params":{}}"#));
        assert!(!is_ignored_cdp_event(r#"{"method":"Network.loadingFailed","params":{}}"#));
        assert!(!is_ignored_cdp_event(r#"{"method":"Fetch.requestPaused","params":{}}"#));
        assert!(!is_ignored_cdp_event(r#"{"method":"Fetch.authRequired","params":{}}"#));
        assert!(!is_ignored_cdp_event(r#"{"method":"Page.screencastFrame","params":{}}"#));
    }

    #[test]
    fn post_reply_fast_path_matches_odd_ids_only() {
        assert!(is_post_reply(r#"{"id":1,"result":{}}"#));
        assert!(is_post_reply(r#"{"id":99,"result":{},"sessionId":"s1"}"#));
        assert!(!is_post_reply(r#"{"id":2,"result":{}}"#));
        assert!(!is_post_reply(r#"{"id":42,"result":{}}"#));
        assert!(!is_post_reply(r#"{"method":"Page.loadEventFired","params":{}}"#));
    }

    #[test]
    fn fetch_paused_fast_path_extracts_request_and_session() {
        let ev1 = r#"{"method":"Fetch.requestPaused","params":{"requestId":"interception-job-1.0","request":{"url":"https://example.com/"}},"sessionId":"ABC123"}"#;
        assert_eq!(extract_fetch_paused_fast(ev1), Some(("interception-job-1.0", Some("ABC123"))));

        let ev2 = r#"{"sessionId":"S9","method":"Fetch.requestPaused","params":{"requestId":"r42","request":{"url":"https://a.test/"}}}"#;
        assert_eq!(extract_fetch_paused_fast(ev2), Some(("r42", Some("S9"))));

        let ev3 = r#"{"method":"Fetch.authRequired","params":{"requestId":"r42"}}"#;
        assert_eq!(extract_fetch_paused_fast(ev3), None);

        let cmd = format_continue_request(7, "interception-job-1.0", Some("ABC123"));
        assert_eq!(cmd, r#"{"id":7,"method":"Fetch.continueRequest","params":{"requestId":"interception-job-1.0"},"sessionId":"ABC123"}"#);
    }

    #[test]
    fn bench_submicrosecond_cdp_fast_paths() {
        use std::hint::black_box;
        use std::time::Instant;

        const N: u64 = 50_000;
        let reply = r#"{"id":99,"result":{},"sessionId":"E4F8A912B3C4D5E6F7A8B9C0D1E2F3A4"}"#;
        let data_ev = r#"{"method":"Network.dataReceived","params":{"requestId":"1000.42","timestamp":12345.678,"dataLength":65536,"encodedDataLength":18432},"sessionId":"E4F8A912B3C4D5E6F7A8B9C0D1E2F3A4"}"#;
        let paused_ev = r#"{"method":"Fetch.requestPaused","params":{"requestId":"interception-job-42.0","request":{"url":"https://cdn.example.com/assets/app.bundle.js","method":"GET","headers":{"Accept":"*/*","User-Agent":"Mozilla/5.0","Referer":"https://example.com/"}},"frameId":"F1234567890ABCDEF","resourceType":"Script","networkId":"1000.42"},"sessionId":"E4F8A912B3C4D5E6F7A8B9C0D1E2F3A4"}"#;

        // 1. Post reply: old serde_json vs new is_post_reply
        let t0 = Instant::now();
        for _ in 0..N {
            let v: serde_json::Value = serde_json::from_str(black_box(reply)).unwrap();
            black_box(v.get("id").and_then(serde_json::Value::as_u64));
        }
        let old_reply_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        let t0 = Instant::now();
        for _ in 0..N {
            black_box(is_post_reply(black_box(reply)));
        }
        let new_reply_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        // 2. Ignored Network.dataReceived: old serde_json vs new is_ignored_cdp_event
        let t0 = Instant::now();
        for _ in 0..N {
            let v: serde_json::Value = serde_json::from_str(black_box(data_ev)).unwrap();
            black_box(v.get("method").and_then(serde_json::Value::as_str));
        }
        let old_ign_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        let t0 = Instant::now();
        for _ in 0..N {
            black_box(is_ignored_cdp_event(black_box(data_ev)));
        }
        let new_ign_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        // 3. Fetch.requestPaused -> Fetch.continueRequest: old serde_json + json! vs new fast path
        let t0 = Instant::now();
        for i in 0..N {
            let v: serde_json::Value = serde_json::from_str(black_box(paused_ev)).unwrap();
            let rid = v["params"]["requestId"].as_str().unwrap();
            let sess = v["sessionId"].as_str().unwrap();
            let out = serde_json::json!({ "id": i, "method": "Fetch.continueRequest", "params": { "requestId": rid }, "sessionId": sess }).to_string();
            black_box(out);
        }
        let old_pause_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        let t0 = Instant::now();
        for i in 0..N {
            let (rid, sess) = extract_fetch_paused_fast(black_box(paused_ev)).unwrap();
            let out = format_continue_request(i, rid, sess);
            black_box(out);
        }
        let new_pause_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        eprintln!(
            "CDP_BENCH | post_reply: {old_reply_ns:.1} ns -> {new_reply_ns:.1} ns ({:.1}x) | ignored_event: {old_ign_ns:.1} ns -> {new_ign_ns:.1} ns ({:.1}x) | fetch_continue: {old_pause_ns:.1} ns -> {new_pause_ns:.1} ns ({:.1}x)",
            old_reply_ns / new_reply_ns.max(0.1),
            old_ign_ns / new_ign_ns.max(0.1),
            old_pause_ns / new_pause_ns.max(0.1),
        );
        assert!(new_reply_ns < old_reply_ns);
        assert!(new_ign_ns < old_ign_ns);
        assert!(new_pause_ns < old_pause_ns);
    }

    #[test]
    fn screencast_frame_fast_path_extracts_both_key_orders_and_formats_ack() {
        let ev1 = r#"{"method":"Page.screencastFrame","params":{"data":"AAAA/9j/4AAQ","metadata":{"offsetTop":0,"pageScaleFactor":1,"deviceWidth":1280,"deviceHeight":800,"scrollOffsetX":0,"scrollOffsetY":420,"timestamp":1234.5},"sessionId":17},"sessionId":"SESS_A"}"#;
        assert!(is_screencast_frame(ev1));
        let (f1, s1) = extract_screencast_frame_fast(tokio_tungstenite::tungstenite::Utf8Bytes::from(ev1)).unwrap();
        assert_eq!(s1.as_deref(), Some("SESS_A"));
        assert_eq!(f1.data(), "AAAA/9j/4AAQ");
        assert_eq!(f1.frame_session_id, 17);
        assert_eq!(f1.device_width, Some(1280.0));
        assert_eq!(f1.device_height, Some(800.0));
        assert_eq!(f1.offset_top, Some(0.0));
        assert_eq!(f1.page_scale_factor, Some(1.0));

        let ev2 = r#"{"sessionId":"SESS_B","method":"Page.screencastFrame","params":{"data":"BBBB","metadata":{"deviceWidth":800,"deviceHeight":600},"sessionId":42}}"#;
        assert!(is_screencast_frame(ev2));
        let (f2, s2) = extract_screencast_frame_fast(tokio_tungstenite::tungstenite::Utf8Bytes::from(ev2)).unwrap();
        assert_eq!(s2.as_deref(), Some("SESS_B"));
        assert_eq!(f2.data(), "BBBB");
        assert_eq!(f2.frame_session_id, 42);
        assert_eq!(f2.device_width, Some(800.0));
        assert_eq!(f2.device_height, Some(600.0));

        assert_eq!(
            format_screencast_ack(9, 42, Some("SESS_B")),
            r#"{"id":9,"method":"Page.screencastFrameAck","params":{"sessionId":42},"sessionId":"SESS_B"}"#
        );
    }

    #[test]
    fn bench_screencast_frame_fast_path() {
        use std::hint::black_box;
        use std::time::Instant;

        // Realistic 256 KB base64 JPEG screencast frame from Chrome
        let b64 = "A".repeat(256 * 1024);
        let msg = format!(
            r#"{{"method":"Page.screencastFrame","params":{{"data":"{b64}","metadata":{{"offsetTop":0,"pageScaleFactor":1,"deviceWidth":1280,"deviceHeight":800,"scrollOffsetX":0,"scrollOffsetY":1200,"timestamp":99123.45}},"sessionId":99}},"sessionId":"E4F8A912B3C4D5E6F7A8B9C0D1E2F3A4"}}"#
        );
        let msg_utf8 = tokio_tungstenite::tungstenite::Utf8Bytes::from(msg.clone());

        const N_FRAME: u64 = 400;
        let t0 = Instant::now();
        for _ in 0..N_FRAME {
            let v: serde_json::Value = serde_json::from_str(black_box(&msg)).unwrap();
            black_box(v["params"]["data"].as_str().unwrap().len());
            black_box(v["params"]["sessionId"].as_i64().unwrap());
        }
        let old_frame_us = t0.elapsed().as_nanos() as f64 / (N_FRAME as f64 * 1000.0);

        let t0 = Instant::now();
        for _ in 0..N_FRAME {
            let (raw, sess) = extract_screencast_frame_fast(black_box(msg_utf8.clone())).unwrap();
            black_box((raw.data().len(), raw.frame_session_id, sess));
        }
        let new_frame_us = t0.elapsed().as_nanos() as f64 / (N_FRAME as f64 * 1000.0);

        const N_ACK: u64 = 50_000;
        let t0 = Instant::now();
        for i in 0..N_ACK {
            let out = serde_json::json!({"id": i, "method": "Page.screencastFrameAck", "params": {"sessionId": 99}, "sessionId": "E4F8A912B3C4D5E6F7A8B9C0D1E2F3A4"}).to_string();
            black_box(out);
        }
        let old_ack_ns = t0.elapsed().as_nanos() as f64 / N_ACK as f64;

        let t0 = Instant::now();
        for i in 0..N_ACK {
            let out = format_screencast_ack(i, 99, Some("E4F8A912B3C4D5E6F7A8B9C0D1E2F3A4"));
            black_box(out);
        }
        let new_ack_ns = t0.elapsed().as_nanos() as f64 / N_ACK as f64;

        eprintln!(
            "SCREENCAST_CDP_BENCH | 256KB_frame_extract: {old_frame_us:.1} us -> {new_frame_us:.1} us ({:.1}x) | screencast_ack: {old_ack_ns:.1} ns -> {new_ack_ns:.1} ns ({:.1}x)",
            old_frame_us / new_frame_us.max(0.01),
            old_ack_ns / new_ack_ns.max(0.1),
        );
        assert!(new_frame_us < old_frame_us);
        assert!(new_ack_ns < old_ack_ns);
    }
}

