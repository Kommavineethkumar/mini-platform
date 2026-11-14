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
                    let text = match m {
                        Ok(Message::Text(t)) => t.to_string(),
                        Ok(Message::Binary(b)) => String::from_utf8_lossy(&b).into_owned(),
                        Ok(Message::Close(_)) | Err(_) => break,
                        Ok(_) => continue,
                    };
                    let Ok(v) = serde_json::from_str::<Value>(&text) else { continue };
                    if let Some(id) = v.get("id").and_then(Value::as_u64) {
                        if let Some(tx) = pending.lock().unwrap().remove(&id) {
                            let r = match v.get("error") {
                                Some(e) => Err(e.get("message").and_then(Value::as_str).unwrap_or("CDP error").to_string()),
                                None => Ok(v.get("result").cloned().unwrap_or(Value::Null)),
                            };
                            let _ = tx.send(r);
                        }
                        continue;
                    }
                    if let Some(method) = v.get("method").and_then(Value::as_str) {
                        let ev = CdpEvent {
                            received_at: std::time::Instant::now(),
                            method: method.to_string(),
                            params: v.get("params").cloned().unwrap_or(Value::Null),
                            session_id: v.get("sessionId").and_then(Value::as_str).map(String::from),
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
        match tokio::time::timeout(limit, rx).await {
            Ok(Ok(Ok(v))) => Ok(v),
            Ok(Ok(Err(e))) => Err(MiniError::new(ErrorCode::UpstreamError, format!("The engine refused {method}: {e}"))),
            Ok(Err(_)) => Err(MiniError::new(ErrorCode::UpstreamError, "The engine closed the connection.")),
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                Err(MiniError::new(ErrorCode::Timeout, "The page took too long to answer."))
            }
        }
    }

    /// Fire and forget (input, frame acks): the answer is dropped.
    pub fn post(&self, method: &str, params: Value, session: Option<&str>) {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let _ = self.out.send(self.frame(id, method, params, session));
    }
}
