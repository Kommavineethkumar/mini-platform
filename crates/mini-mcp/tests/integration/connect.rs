//! HttpGateway and the agent connect flow against a fake host on a real loopback port.

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{ActionGateway, Actor, InvokeRequest, InvokeResponse};
use mini_mcp::{connect_external_with, HttpGateway, McpServer, RequestWaiter, WaitOutcome};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Default)]
struct Host {
    valid_tokens: Mutex<Vec<String>>,
    polls: Mutex<u32>,
    connects: Mutex<Vec<Value>>,
    deny: Mutex<bool>,
    invoked: Mutex<Vec<InvokeRequest>>,
    /// Callers of `notes.hold.v1` that went away before Mini answered.
    gone: Arc<AtomicUsize>,
}

/// Counts when it is dropped: axum drops a handler whose client closed the connection.
struct Gone(Arc<AtomicUsize>);

impl Drop for Gone {
    fn drop(&mut self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

fn authed(h: &Host, headers: &HeaderMap) -> bool {
    let t = headers.get("authorization").and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    h.valid_tokens.lock().unwrap().iter().any(|v| v == t)
}

fn unauth() -> (StatusCode, Json<Value>) {
    (StatusCode::UNAUTHORIZED, Json(json!({"error": {"code": "unauthenticated", "message": "bad token"}})))
}

async fn actions(State(h): State<Arc<Host>>, headers: HeaderMap) -> (StatusCode, Json<Value>) {
    if !authed(&h, &headers) {
        return unauth();
    }
    // Same shape a flattened ActionInfo produces (duplicate "id").
    (StatusCode::OK, Json(json!([{ "id": "notes.create.v1", "appId": "dev.mini.notes", "appName": "Notes", "title": "Create a note",
        "input": {"type": "object", "properties": {"text": {"type": "string"}}}, "sideEffect": "local", "handler": "worker" }])))
}

async fn invoke(State(h): State<Arc<Host>>, headers: HeaderMap, Json(req): Json<InvokeRequest>) -> (StatusCode, Json<Value>) {
    if !authed(&h, &headers) {
        return unauth();
    }
    h.invoked.lock().unwrap().push(req.clone());
    if req.action == "notes.hold.v1" {
        // An approval card nobody has answered: the host holds the call, and withdraws the card when the caller goes.
        let _gone = Gone(h.gone.clone());
        std::future::pending::<()>().await;
    }
    if req.action == "recipes.run.v1" {
        // The longest an action may take (`timeoutMs` in a manifest), after a yes that came at the last moment.
        tokio::time::sleep(Duration::from_millis(req.wait_ms) + Duration::from_secs(599)).await;
        return (StatusCode::OK, Json(json!({"status": "ok", "output": {"done": true}, "invocation": "inv_2"})));
    }
    match req.action.as_str() {
        "notes.create.v1" => (StatusCode::OK, Json(json!({"status": "ok", "output": {"id": "n_1", "waitMs": req.wait_ms}, "invocation": "inv_1"}))),
        "notes.purge.v1" => (StatusCode::ACCEPTED, Json(json!({"status": "pending", "request": "req_1", "expiresAt": 99}))),
        _ => (StatusCode::FORBIDDEN, Json(json!({"status": "denied", "error": {"code": "denied_by_rule", "message": "no"}}))),
    }
}

async fn apps(State(h): State<Arc<Host>>, headers: HeaderMap) -> (StatusCode, Json<Value>) {
    if !authed(&h, &headers) {
        return unauth();
    }
    (StatusCode::OK, Json(json!([{"id": "dev.mini.notes", "name": "Notes", "version": "1.0.0"}])))
}

async fn activity(State(h): State<Arc<Host>>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> (StatusCode, Json<Value>) {
    if !authed(&h, &headers) {
        return unauth();
    }
    let n: usize = q.get("limit").and_then(|l| l.parse().ok()).unwrap_or(1);
    let ev = json!({"id": "act_1", "at": 1, "actor": {"kind": "user"}, "kind": "action.invoke", "summary": "x", "result": "ok"});
    (StatusCode::OK, Json(Value::Array(vec![ev; n.min(3)])))
}

async fn wait(State(h): State<Arc<Host>>, headers: HeaderMap, Path(id): Path<String>) -> (StatusCode, Json<Value>) {
    if !authed(&h, &headers) {
        return unauth();
    }
    (StatusCode::OK, Json(json!({"id": id, "kind": "action", "status": "allowed", "expiresAt": 99})))
}

async fn connect(State(h): State<Arc<Host>>, Json(body): Json<Value>) -> Json<Value> {
    h.connects.lock().unwrap().push(body);
    *h.polls.lock().unwrap() = 0;
    Json(json!({"requestId": "req_c1"}))
}

async fn connect_poll(State(h): State<Arc<Host>>, Path(id): Path<String>) -> (StatusCode, Json<Value>) {
    assert_eq!(id, "req_c1");
    if *h.deny.lock().unwrap() {
        // Same as mini-host: a denied connection is a 403 request_denied error.
        return (StatusCode::FORBIDDEN, Json(json!({"error": {"code": "request_denied", "message": "The connection was denied."}})));
    }
    let mut p = h.polls.lock().unwrap();
    *p += 1;
    if *p < 3 {
        return (StatusCode::ACCEPTED, Json(json!({"status": "pending", "expiresAt": 1})));
    }
    let token = format!("tok_{}", h.connects.lock().unwrap().len());
    h.valid_tokens.lock().unwrap().push(token.clone());
    (StatusCode::OK, Json(json!({"status": "allowed", "token": token, "agentId": "ag_1"})))
}

async fn start_host() -> (Arc<Host>, u16) {
    let host = Arc::new(Host::default());
    let app = Router::new()
        .route("/api/v1/actions", get(actions))
        .route("/api/v1/actions/invoke", post(invoke))
        .route("/api/v1/apps", get(apps))
        .route("/api/v1/activity", get(activity))
        .route("/api/v1/requests/{id}/wait", get(wait))
        .route("/api/v1/agents/connect", post(connect))
        .route("/api/v1/agents/connect/{id}", get(connect_poll))
        .with_state(host.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (host, port)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn connect_saves_and_reuses_token_then_gateway_works() {
    let (host, port) = start_host().await;
    let profile = tempfile::tempdir().unwrap();
    std::fs::write(profile.path().join("runtime.json"), json!({"port": port, "pid": 1}).to_string()).unwrap();
    let fast = Duration::from_millis(20);

    let (url, token) = connect_external_with(profile.path(), "Claude Code", "claude-code", fast, Duration::from_secs(10)).await.unwrap();
    assert_eq!(url, format!("http://127.0.0.1:{port}"));
    assert_eq!(token, "tok_1");
    assert_eq!(host.connects.lock().unwrap()[0], json!({"name": "Claude Code", "kind": "claude-code"}));
    let path = profile.path().join("agents/claude-code.token");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "tok_1");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }

    // Second run reuses the saved token (no new approval request).
    let (_, again) = connect_external_with(profile.path(), "Claude Code", "claude-code", fast, Duration::from_secs(10)).await.unwrap();
    assert_eq!(again, "tok_1");
    assert_eq!(host.connects.lock().unwrap().len(), 1);

    // Revoked token → asks again and saves the new one.
    host.valid_tokens.lock().unwrap().clear();
    let (_, renewed) = connect_external_with(profile.path(), "Claude Code", "claude-code", fast, Duration::from_secs(10)).await.unwrap();
    assert_eq!(renewed, "tok_2");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "tok_2");

    // The HTTP gateway over the fake host, end to end through the MCP server.
    let gw = Arc::new(HttpGateway::new(url.clone(), renewed));
    let actor = Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() };
    let actions = gw.list_actions(actor.clone()).await.unwrap();
    assert_eq!(actions[0].def.id, "notes.create.v1");
    assert_eq!(actions[0].app_name, "Notes");
    let r = gw.invoke(actor.clone(), InvokeRequest { action: "notes.purge.v1".into(), input: json!({}), context: None, task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false }).await.unwrap();
    assert!(matches!(r, InvokeResponse::Pending { ref request, expires_at: 99, .. } if request == "req_1"));
    let r = gw.invoke(actor.clone(), InvokeRequest { action: "x.y.v1".into(), input: json!({}), context: None, task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false }).await.unwrap();
    assert!(matches!(r, InvokeResponse::Denied { ref error, .. } if error.message == "no"));
    assert_eq!(gw.activity(actor.clone(), 2).await.unwrap().len(), 2);
    assert_eq!(gw.list_apps(actor.clone()).await.unwrap()[0]["id"], "dev.mini.notes");
    assert!(matches!(gw.wait_request(actor.clone(), "req_1".into(), 10).await.unwrap(), WaitOutcome::Allowed));
    assert!(gw.wait_request(actor.clone(), "../etc".into(), 10).await.is_err());

    let server = McpServer::new(gw.clone()).with_waiter(gw.clone());
    let call = |name: &str, args: Value| json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}}).to_string();
    let out: Value = serde_json::from_str(&server.handle_text(&actor, None, &call("notes__create__v1", json!({"text": "a"}))).await.unwrap()).unwrap();
    assert_eq!(out["result"]["structuredContent"]["id"], "n_1");
    assert_eq!(out["result"]["structuredContent"]["waitMs"], 120_000);

    // A guest's call over MCP (TRUST-HOST.md Part 5): the session is the task, and what the agent says the call is for
    // (`_meta.reason`, one line, cut to MAX_CLAIM_CHARS) goes along as the claim the card quotes.
    let said = format!("Filing   the notes\nyou asked for {}", "x".repeat(400));
    let msg = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": {"name": "notes__create__v1", "arguments": {"text": "b"}, "_meta": {"reason": said}}}).to_string();
    server.handle_text(&actor, Some("mcp_s1"), &msg).await.unwrap();
    let sent = host.invoked.lock().unwrap().last().cloned().unwrap();
    assert_eq!((sent.action.as_str(), sent.task.as_deref()), ("notes.create.v1", Some("mcp_s1")));
    let claim = sent.claim.expect("the claim goes to the host");
    assert!(claim.starts_with("Filing the notes you asked for x"), "{claim}");
    assert_eq!(claim.chars().count(), mini_mcp::MAX_CLAIM_CHARS);
    // without one, nothing is claimed
    server.handle_text(&actor, Some("mcp_s1"), &call("notes__create__v1", json!({"text": "c"}))).await.unwrap();
    assert_eq!(host.invoked.lock().unwrap().last().unwrap().claim, None);

    // A bad token surfaces as a tool error that explains reconnecting.
    let bad = Arc::new(HttpGateway::new(url, "nope"));
    let server = McpServer::new(bad);
    let out: Value = serde_json::from_str(&server.handle_text(&actor, None, &call("mini_list_apps", json!({}))).await.unwrap()).unwrap();
    assert_eq!(out["result"]["isError"], true);
    assert!(out["result"]["content"][0]["text"].as_str().unwrap().contains("revoked"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn connect_denied_and_host_not_running() {
    let (host, port) = start_host().await;
    let profile = tempfile::tempdir().unwrap();
    let fast = Duration::from_millis(10);
    let e = connect_external_with(profile.path(), "Codex", "codex", fast, Duration::from_secs(5)).await.unwrap_err();
    assert!(e.to_string().contains("not running"), "{e}");

    std::fs::write(profile.path().join("runtime.json"), json!({"port": port}).to_string()).unwrap();
    *host.deny.lock().unwrap() = true;
    let e = connect_external_with(profile.path(), "Codex", "codex", fast, Duration::from_secs(5)).await.unwrap_err();
    assert!(e.to_string().contains("not allowed"), "{e}");
    assert!(!profile.path().join("agents/codex.token").exists());

    // Nothing listening → clear error.
    let dead = tempfile::tempdir().unwrap();
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let dead_port = l.local_addr().unwrap().port();
    drop(l);
    std::fs::write(dead.path().join("runtime.json"), json!({"port": dead_port}).to_string()).unwrap();
    let e = connect_external_with(dead.path(), "Codex", "codex", fast, Duration::from_secs(5)).await.unwrap_err();
    assert!(e.to_string().contains("Cannot reach Mini"), "{e}");
}

/// Esc in Claude Code: the call it gave up on must leave Mini too, or its card stays in Requests and a late yes runs it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cancelled_call_closes_its_connection_to_mini() {
    let (host, port) = start_host().await;
    host.valid_tokens.lock().unwrap().push("tok".into());
    let gw = HttpGateway::new(format!("http://127.0.0.1:{port}"), "tok");
    let actor = Actor::External { agent_id: "claude-code".into(), name: "Claude Code".into() };
    let request: InvokeRequest = serde_json::from_value(json!({"action": "notes.hold.v1", "input": {}, "waitMs": 120_000})).unwrap();

    let call = tokio::spawn(gw.invoke(actor, request));
    tokio::time::timeout(Duration::from_secs(5), async {
        while host.invoked.lock().unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("the call reached Mini");
    assert_eq!(host.gone.load(Ordering::SeqCst), 0);

    call.abort();
    let left = tokio::time::timeout(Duration::from_secs(3), async {
        while host.gone.load(Ordering::SeqCst) == 0 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    });
    assert!(left.await.is_ok(), "Mini still holds the call the client gave up on");
}

/// An action may run for ten minutes. A client that gives up before that tells the agent "cannot reach Mini", and the
/// agent runs it a second time.
#[tokio::test(start_paused = true)]
async fn a_call_waits_as_long_as_an_action_may_take() {
    let (host, port) = start_host().await;
    host.valid_tokens.lock().unwrap().push("tok".into());
    let gw = HttpGateway::new(format!("http://127.0.0.1:{port}"), "tok");
    let actor = Actor::External { agent_id: "claude-code".into(), name: "Claude Code".into() };
    let request: InvokeRequest = serde_json::from_value(json!({"action": "recipes.run.v1", "input": {}, "waitMs": 120_000})).unwrap();
    match gw.invoke(actor, request).await {
        Ok(InvokeResponse::Ok { output, .. }) => assert_eq!(output, json!({"done": true})),
        other => panic!("{other:?}"),
    }
}
