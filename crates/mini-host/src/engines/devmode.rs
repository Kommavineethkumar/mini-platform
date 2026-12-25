//! Developer mode (DECISIONS D21, CONTRACT § 3.1.1 "Inspect and developer mode").
//!
//! The core setting `developer.mode` (default off) turns on Inspect Element on every engine. The org policy key
//! `devices.allowDeveloperMode` (default true) can lock it off: the setting is then refused, and every inspect
//! path answers `forbidden`, whatever the setting says.
//!
//! * [`effective_in`] is the one question every inspect path asks.
//! * Only the Mini shell can write the setting (`PUT /api/v1/settings` needs the shell token), so no app, agent or
//!   external agent can turn it on. Agents also cannot call `inspect` ([`refuse_agentic`]).
//! * The Chromium pack runs with the inspector connection only while it is on (`chromium.rs`).

use crate::policy;
use crate::state::HostState;
use mini_contract::{Actor, Context, MiniError, MiniResult};
use serde_json::{json, Value};

/// The core setting.
pub const SETTING: &str = "developer.mode";
/// The org policy key (area `devices`).
pub const POLICY_KEY: &str = "devices.allowDeveloperMode";
/// `detail.reason` of the refusals below.
pub const REASON_OFF: &str = "developer_mode_off";
pub const REASON_LOCKED: &str = "developer_mode_locked";

/// The raw setting (what the person chose), without the organisation's say.
pub fn setting_on(state: &HostState) -> bool {
    state.setting_cached(SETTING).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(false)
}

/// May developer mode be on in `ctx`? (`devices.allowDeveloperMode`.)
pub fn allowed_in(state: &HostState, ctx: &Context) -> bool {
    policy::developer_mode_allowed(&policy::effective(state, ctx))
}

/// Is developer mode really on in `ctx`: chosen, and not locked by the organisation.
pub fn effective_in(state: &HostState, ctx: &Context) -> bool {
    setting_on(state) && allowed_in(state, ctx)
}

/// The same for the active context.
pub fn allowed(state: &HostState) -> bool {
    state.current_context().map(|c| allowed_in(state, &c)).unwrap_or(true)
}

pub fn effective(state: &HostState) -> bool {
    state.current_context().map(|c| effective_in(state, &c)).unwrap_or(false)
}

/// What `inspect` answers while developer mode is not on in `ctx`.
pub fn off_error(state: &HostState, ctx: &Context) -> MiniError {
    refusal(allowed_in(state, ctx))
}

fn refusal(allowed: bool) -> MiniError {
    if allowed {
        MiniError::forbidden("Inspect Element needs developer mode. Turn it on in Settings › Advanced › Developer, then try again.")
            .with_detail(json!({ "reason": REASON_OFF, "code": "forbidden" }))
    } else {
        MiniError::forbidden("Your organisation has turned developer mode off, so pages cannot be inspected.")
            .with_detail(json!({ "reason": REASON_LOCKED, "code": "forbidden" }))
    }
}

/// Agents (the built-in agent's runs and external agents) never open inspectors, whatever the mode.
pub fn refuse_agentic(actor: &Actor) -> MiniResult<()> {
    if actor.is_agentic() {
        return Err(
            MiniError::forbidden("Only the person can open a page inspector; agents cannot.").with_detail(json!({ "reason": "agent", "code": "forbidden" }))
        );
    }
    Ok(())
}

/// Gate for `inspect`: not an agent, and developer mode is on in the call's context.
pub fn gate(state: &HostState, actor: &Actor, ctx: &Context) -> MiniResult<()> {
    refuse_agentic(actor)?;
    if effective_in(state, ctx) {
        Ok(())
    } else {
        Err(off_error(state, ctx))
    }
}

/// Validate a write of the setting (core settings PUT). `null` clears it; anything but a boolean is refused; turning
/// it on is refused while the organisation has it locked off.
pub fn validate_setting(state: &HostState, v: &Value) -> MiniResult<()> {
    match v {
        Value::Null | Value::Bool(false) => Ok(()),
        Value::Bool(true) if allowed(state) => Ok(()),
        Value::Bool(true) => Err(refusal(false)),
        _ => Err(MiniError::invalid("developer.mode must be true or false.")),
    }
}

// ---------------------------------------------------------------- the inspector address

/// The inspector page Chrome serves on its own debugging port: `http://127.0.0.1:<port>/devtools/inspector.html?ws=127.0.0.1:<port>/devtools/page/<targetId>`.
/// `target` is a Chrome target id (hex and nothing else), so the URL can only ever name one page of that browser.
pub fn inspector_url(port: u16, target: &str) -> MiniResult<String> {
    if port == 0 || target.is_empty() || target.len() > 64 || !target.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(MiniError::internal("Chrome gave a page id Mini does not recognise."));
    }
    Ok(format!("http://127.0.0.1:{port}/devtools/inspector.html?ws=127.0.0.1:{port}/devtools/page/{target}"))
}

/// The one origin Chrome is told to accept DevTools sockets from: its own debugging port on the loopback address.
pub fn allowed_origin(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_inspector_url_names_one_page_on_one_loopback_port() {
        let u = inspector_url(43211, "ABCDEF0123456789ABCDEF0123456789").unwrap();
        assert_eq!(u, "http://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/ABCDEF0123456789ABCDEF0123456789");
        assert!(u.starts_with(&allowed_origin(43211)), "the page is served from the origin Chrome allows");
        for bad in ["", "../browser", "a/b", "id?x=1", "zz", &"a".repeat(65)] {
            assert!(inspector_url(43211, bad).is_err(), "{bad}");
        }
        assert!(inspector_url(0, "ab").is_err());
    }

    #[test]
    fn the_allowed_origin_is_exact() {
        for p in [1u16, 9222, 65535] {
            let o = allowed_origin(p);
            assert_eq!(o, format!("http://127.0.0.1:{p}"));
            assert!(!o.contains('*'));
            assert!(!o.ends_with('/'), "an Origin header never has a trailing slash");
        }
    }

    #[test]
    fn agents_never_open_inspectors() {
        assert!(refuse_agentic(&Actor::User).is_ok());
        assert!(refuse_agentic(&Actor::App { app_id: "dev.mini.browser".into() }).is_ok());
        assert!(refuse_agentic(&Actor::System).is_ok());
        assert!(refuse_agentic(&Actor::Agent { run_id: "r".into(), app_id: "dev.mini.agent".into() }).is_err());
        let e = refuse_agentic(&Actor::External { agent_id: "x".into(), name: "Some agent".into() }).unwrap_err();
        assert_eq!(e.detail.unwrap()["reason"], "agent");
    }

    #[test]
    fn refusals_say_which_reason() {
        let off = refusal(true);
        assert_eq!(off.detail.as_ref().unwrap()["reason"], REASON_OFF);
        assert!(off.message.contains("developer mode"));
        let locked = refusal(false);
        assert_eq!(locked.detail.as_ref().unwrap()["reason"], REASON_LOCKED);
        assert!(locked.message.contains("organisation"));
    }
}

/// A revocable loopback gateway. Chrome keeps its private, origin-rejecting CDP listener throughout
/// its lifetime. Dropping the broker closes its listener AND every accepted HTTP/WebSocket stream.
pub(super) struct Broker {
    pub port: u16,
    selections: Selections,
    stop: tokio::sync::watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

type Selections = std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, tokio::sync::watch::Sender<Option<i64>>>>>;

impl Drop for Broker {
    fn drop(&mut self) {
        let _ = self.stop.send(true);
        self.task.abort();
    }
}

impl Broker {
    pub fn select(&self, target: &str, node: i64) {
        let mut selections = self.selections.lock().unwrap();
        selections.entry(target.into()).or_insert_with(|| tokio::sync::watch::channel(None).0).send_replace(Some(node));
    }
    pub fn close_target(&self, target: &str) {
        self.selections.lock().unwrap().remove(target);
    }

    pub async fn start(upstream: u16) -> MiniResult<Self> {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| MiniError::internal(e.to_string()))?;
        let port = listener.local_addr().map_err(|e| MiniError::internal(e.to_string()))?.port();
        let (stop, rx) = tokio::sync::watch::channel(false);
        let selections = Selections::default();
        let channels = selections.clone();
        let task = tokio::spawn(async move {
            while let Ok((socket, peer)) = listener.accept().await {
                if !peer.ip().is_loopback() {
                    continue;
                }
                let mut rx = rx.clone();
                let selections = channels.clone();
                tokio::spawn(async move {
                    if *rx.borrow() {
                        return;
                    }
                    tokio::select! {
                        biased;
                        _ = rx.changed() => {},
                        _ = proxy(socket, port, upstream, selections) => {},
                    }
                });
            }
        });
        Ok(Self { port, stop, task, selections })
    }
}

async fn proxy(mut socket: tokio::net::TcpStream, port: u16, upstream: u16, selections: Selections) -> std::io::Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut head = Vec::new();
    // No request bodies or pipelining: one checked request per connection (or one upgraded socket).
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while head.len() < 16 * 1024 && !head.ends_with(b"\r\n\r\n") {
            head.push(socket.read_u8().await?);
        }
        std::io::Result::Ok(())
    })
    .await??;
    let request = String::from_utf8_lossy(&head);
    let Some(forward) = proxy_request(&request, port, upstream) else {
        socket.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await?;
        return Ok(());
    };
    let mut target = tokio::net::TcpStream::connect(("127.0.0.1", upstream)).await?;
    if forward.contains("Connection: Upgrade\r\n") {
        proxy_websocket(socket, target, &request, upstream, selections).await?;
    } else {
        target.write_all(forward.as_bytes()).await?;
        tokio::io::copy(&mut target, &mut socket).await?;
    }
    Ok(())
}

async fn proxy_websocket(
    mut socket: tokio::net::TcpStream,
    upstream: tokio::net::TcpStream,
    request: &str,
    port: u16,
    selections: Selections,
) -> std::io::Result<()> {
    use futures_util::{SinkExt, StreamExt};
    use tokio::io::AsyncWriteExt;
    use tokio_tungstenite::tungstenite::{handshake::server::create_response, http::Request, protocol::Role, Message};
    let invalid = |e| std::io::Error::other(format!("inspector socket: {e}"));
    let mut lines = request.split("\r\n");
    let path = lines.next().and_then(|l| l.split(' ').nth(1)).ok_or_else(|| std::io::Error::other("missing path"))?;
    let mut req = Request::builder().uri(path);
    for line in lines.filter(|l| !l.is_empty()) {
        if let Some((k, v)) = line.split_once(':') {
            req = req.header(k, v.trim());
        }
    }
    let response = create_response(&req.body(()).map_err(std::io::Error::other)?).map_err(std::io::Error::other)?;
    let (mut remote, _) = tokio_tungstenite::client_async(format!("ws://127.0.0.1:{port}{path}"), upstream).await.map_err(invalid)?;
    let mut head = String::from("HTTP/1.1 101 Switching Protocols\r\n");
    for (k, v) in response.headers() {
        head.push_str(&format!("{}: {}\r\n", k, v.to_str().unwrap_or("")));
    }
    head.push_str("\r\n");
    socket.write_all(head.as_bytes()).await?;
    let mut client = tokio_tungstenite::WebSocketStream::from_raw_socket(socket, Role::Server, None).await;
    let target = path.split('?').next().unwrap_or(path).trim_start_matches("/devtools/page/");
    let mut selection = { selections.lock().unwrap().entry(target.into()).or_insert_with(|| tokio::sync::watch::channel(None).0).subscribe() };
    let mut enabled = false;
    let mut enable_id = None;
    loop {
        tokio::select! {
            msg=client.next()=>{
                let Some(Ok(msg))=msg else {break};
                if let Ok(text)=msg.to_text() {
                    if let Ok(v)=serde_json::from_str::<Value>(text) {
                        if v["method"]=="Overlay.enable" {enable_id=v.get("id").cloned();}
                    }
                }
                remote.send(msg).await.map_err(invalid)?;
            }
            msg=remote.next()=>{
                let Some(Ok(msg))=msg else {break};
                let ready=msg.to_text().ok().and_then(|t|serde_json::from_str::<Value>(t).ok()).is_some_and(|v|enable_id.is_some() && v.get("id")==enable_id.as_ref() && v.get("error").is_none());
                client.send(msg).await.map_err(invalid)?;
                if ready {
                    enabled=true; enable_id=None;
                    let node=*selection.borrow_and_update();
                    if let Some(node)=node {client.send(Message::Text(json!({"method":"Overlay.inspectNodeRequested","params":{"backendNodeId":node}}).to_string().into())).await.map_err(invalid)?;}
                }
            }
            changed=selection.changed()=>{
                if changed.is_err(){break;}
                let node=*selection.borrow_and_update();
                if enabled {
                    if let Some(node)=node {client.send(Message::Text(json!({"method":"Overlay.inspectNodeRequested","params":{"backendNodeId":node}}).to_string().into())).await.map_err(invalid)?;}
                }
            }
        }
    }
    Ok(())
}

fn proxy_request(request: &str, port: u16, upstream: u16) -> Option<String> {
    if !request.ends_with("\r\n\r\n") {
        return None;
    }
    let mut lines = request.split("\r\n");
    let first = lines.next()?;
    let parts: Vec<_> = first.split(' ').collect();
    if parts.len() != 3 || parts[0] != "GET" || parts[2] != "HTTP/1.1" {
        return None;
    }
    let path = parts[1].split('?').next()?;
    if !path.starts_with("/devtools/") || path.contains("..") || path.contains('%') || path.contains('\\') {
        return None;
    }
    let headers: Vec<_> = lines.filter(|l| !l.is_empty()).map(|l| l.split_once(':')).collect::<Option<_>>()?;
    let all = |key: &str| headers.iter().filter(move |(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v.trim()).collect::<Vec<_>>();
    if all("Host") != [format!("127.0.0.1:{port}")] {
        return None;
    }
    let origins = all("Origin");
    if origins.len() > 1 || origins.first().is_some_and(|o| *o != allowed_origin(port)) {
        return None;
    }
    if all("Sec-Fetch-Site").contains(&"cross-site") || !all("Content-Length").is_empty() || !all("Transfer-Encoding").is_empty() {
        return None;
    }
    let websocket = all("Upgrade").iter().any(|v| v.eq_ignore_ascii_case("websocket"));
    if websocket {
        let target = path.strip_prefix("/devtools/page/")?;
        inspector_url(port, target).ok()?;
        // Chrome's raw listener has no allowed web origin. Only this checked gateway removes Origin.
        if origins != [allowed_origin(port)] {
            return None;
        }
    } else if path.starts_with("/devtools/page/") || path.starts_with("/devtools/browser/") {
        return None;
    }
    let mut out = format!("{first}\r\nHost: 127.0.0.1:{upstream}\r\n");
    for (key, value) in headers {
        if !["host", "origin", "connection"].iter().any(|h| key.eq_ignore_ascii_case(h)) {
            out.push_str(&format!("{key}:{value}\r\n"));
        }
    }
    out.push_str(if websocket { "Connection: Upgrade\r\n\r\n" } else { "Connection: close\r\n\r\n" });
    Some(out)
}

#[cfg(test)]
mod broker_tests {
    use super::*;
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;

    #[test]
    fn broker_rejects_foreign_origins_hosts_browser_targets_and_request_bodies() {
        let request = |host: &str, origin: &str, path: &str, extra: &str| {
            format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nUpgrade: websocket\r\n{extra}\r\n")
        };
        let good = request("127.0.0.1:42", "http://127.0.0.1:42", "/devtools/page/ABCD", "");
        let forwarded = proxy_request(&good, 42, 43).unwrap();
        assert!(forwarded.contains("Host: 127.0.0.1:43"));
        assert!(!forwarded.contains("Origin:"));
        for origin in ["null", "http://evil.example", "http://localhost:42", "http://127.0.0.1:43"] {
            assert!(proxy_request(&request("127.0.0.1:42", origin, "/devtools/page/ABCD", ""), 42, 43).is_none());
        }
        for path in ["/devtools/browser/ABCD", "/json/list", "/devtools/../json", "/devtools/%2e%2e/json"] {
            assert!(proxy_request(&request("127.0.0.1:42", "http://127.0.0.1:42", path, ""), 42, 43).is_none());
        }
        assert!(proxy_request(&request("evil.example", "http://127.0.0.1:42", "/devtools/page/ABCD", ""), 42, 43).is_none());
        assert!(proxy_request(&request("127.0.0.1:42", "http://127.0.0.1:42", "/devtools/page/ABCD", "Content-Length: 8\r\n"), 42, 43).is_none());
    }

    #[tokio::test]
    async fn disabling_broker_closes_existing_websockets_and_listener() {
        let upstream = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let broker = Broker::start(upstream.local_addr().unwrap().port()).await.unwrap();
        let port = broker.port;
        let task = tokio::spawn(async move {
            let (socket, _) = upstream.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(socket).await.unwrap();
            ws.send(tokio_tungstenite::tungstenite::Message::Text("ready".into())).await.unwrap();
            while ws.next().await.is_some_and(|m| m.is_ok()) {}
        });
        let mut request = format!("ws://127.0.0.1:{port}/devtools/page/ABCD").into_client_request().unwrap();
        request.headers_mut().insert("Origin", allowed_origin(port).parse().unwrap());
        let (mut ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
        assert_eq!(ws.next().await.unwrap().unwrap().to_text().unwrap(), "ready");
        drop(broker);
        let closed = tokio::time::timeout(std::time::Duration::from_secs(2), ws.next()).await.unwrap();
        assert!(closed.is_none() || closed.unwrap().is_err());
        tokio::time::timeout(std::time::Duration::from_secs(2), task).await.unwrap().unwrap();
        assert!(tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_err());
    }
    #[tokio::test]
    async fn selection_waits_for_inspector_overlay_and_is_delivered_to_its_target() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let broker = Broker::start(listener.local_addr().unwrap().port()).await.unwrap();
        broker.select("ABCD", 42);
        let task = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(socket).await.unwrap();
            let request: Value = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
            assert_eq!(request["method"], "Overlay.enable");
            ws.send(tokio_tungstenite::tungstenite::Message::Text(json!({"id":request["id"],"result":{}}).to_string().into())).await.unwrap();
            while ws.next().await.is_some_and(|m| m.is_ok()) {}
        });
        let mut request = format!("ws://127.0.0.1:{}/devtools/page/ABCD", broker.port).into_client_request().unwrap();
        request.headers_mut().insert("Origin", allowed_origin(broker.port).parse().unwrap());
        let (mut ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
        ws.send(tokio_tungstenite::tungstenite::Message::Text(json!({"id":1,"method":"Overlay.enable"}).to_string().into())).await.unwrap();
        let reply: Value = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
        assert_eq!(reply["id"], 1);
        let event = tokio::time::timeout(std::time::Duration::from_secs(2), ws.next()).await.unwrap().unwrap().unwrap();
        let event: Value = serde_json::from_str(event.to_text().unwrap()).unwrap();
        assert_eq!(event["method"], "Overlay.inspectNodeRequested");
        assert_eq!(event["params"]["backendNodeId"], 42);
        broker.close_target("ABCD");
        tokio::time::timeout(std::time::Duration::from_secs(2), task).await.unwrap().unwrap();
    }
}
