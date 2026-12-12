//! A small Chrome DevTools Protocol client: one WebSocket to the browser endpoint, flat sessions
//! (`sessionId` on each message), request/response by id, events on a channel.

use futures_util::{SinkExt, StreamExt};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::Message;

/// How long one CDP command may take.
pub const CALL_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone)]
pub struct CdpEvent {
    pub received_at: std::time::Instant,
    pub method: String,
    pub params: Value,
    pub session_id: Option<String>,
}

type Pending = Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>;

pub struct Cdp {
    out: mpsc::UnboundedSender<String>,
    next: AtomicU64,
    pending: Arc<Pending>,
    closed: Arc<AtomicBool>,
}

impl Cdp {
    /// Connect to `ws://127.0.0.1:<port>/devtools/browser/<id>` (loopback only).
    pub async fn connect(ws_url: &str) -> MiniResult<(Arc<Cdp>, mpsc::UnboundedReceiver<CdpEvent>)> {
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
        let pending: Arc<Pending> = Arc::new(Mutex::new(HashMap::new()));
        let closed = Arc::new(AtomicBool::new(false));
        tokio::spawn(async move {
            while let Some(m) = out_rx.recv().await {
                if tx.send(Message::Text(m.into())).await.is_err() {
                    break;
                }
            }
            let _ = tx.close().await;
        });
        {
            let pending = pending.clone();
            let closed = closed.clone();
            tokio::spawn(async move {
                while let Some(m) = rx.next().await {
                    let parsed = match m {
                        Ok(Message::Text(t)) => serde_json::from_str::<Value>(&t),
                        Ok(Message::Binary(b)) => serde_json::from_slice::<Value>(&b),
                        Ok(Message::Close(_)) | Err(_) => break,
                        Ok(_) => continue,
                    };
                    let Ok(Value::Object(mut obj)) = parsed else { continue };
                    if let Some(id) = obj.get("id").and_then(Value::as_u64) {
                        if let Some(tx) = pending.lock().unwrap().remove(&id) {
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
                        };
                        if ev_tx.send(ev).is_err() {
                            break;
                        }
                    }
                }
                closed.store(true, Ordering::Relaxed);
                // Fail whatever is still waiting.
                for (_, tx) in pending.lock().unwrap().drain() {
                    let _ = tx.send(Err("the engine closed the connection".into()));
                }
            });
        }
        Ok((Arc::new(Cdp { out: out_tx, next: AtomicU64::new(1), pending, closed }), ev_rx))
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Relaxed) || self.out.is_closed()
    }

    fn frame(&self, id: u64, method: &str, params: Value, session: Option<&str>) -> String {
        let mut m = json!({ "id": id, "method": method, "params": params });
        if let Some(s) = session {
            m["sessionId"] = json!(s);
        }
        m.to_string()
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
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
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

    /// Fire and forget (input, frame acks): the answer is dropped.
    pub fn post(&self, method: &str, params: Value, session: Option<&str>) {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let _ = self.out.send(self.frame(id, method, params, session));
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
