//! HttpGateway and the agent connect flow against a fake host on a real loopback port.

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{ActionGateway, Actor, InvokeRequest, InvokeResponse};
use mini_mcp::{connect_external_with, run_mcp_command_over, HttpGateway, McpServer, Pace, RequestWaiter, WaitOutcome};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[derive(Default)]
struct Host {
    valid_tokens: Mutex<Vec<String>>,
    polls: Mutex<u32>,
    /// Looks at a connection request before the person says yes to it (3 when 0).
    yes_after: Mutex<u32>,
    /// The connection's token was fetched; it is handed out once.
    handed_out: Mutex<bool>,
    connects: Mutex<Vec<Value>>,
    deny: Mutex<bool>,
    /// Mini runs, and the person has not unlocked it yet.
    locked: Mutex<bool>,
    /// An app that brings `tables.read.v1` was added.
    tables: Mutex<bool>,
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

/// As mini-host answers while no key is held (`locked_error` in mini-store).
fn locked() -> (StatusCode, Json<Value>) {
    let error = json!({"code": "conflict", "message": "Your data is locked. Unlock Mini to read or save it.", "detail": {"reason": "sealed_locked"}});
    (StatusCode::CONFLICT, Json(json!({ "error": error })))
}

async fn actions(State(h): State<Arc<Host>>, headers: HeaderMap) -> (StatusCode, Json<Value>) {
    if *h.locked.lock().unwrap() {
        return locked();
    }
    if !authed(&h, &headers) {
        return unauth();
    }
    // Same shape a flattened ActionInfo produces (duplicate "id").
    let mut list = vec![json!({ "id": "notes.create.v1", "appId": "dev.mini.notes", "appName": "Notes", "title": "Create a note",
        "input": {"type": "object", "properties": {"text": {"type": "string"}}}, "sideEffect": "local", "handler": "worker" })];
    if *h.tables.lock().unwrap() {
        list.push(json!({ "id": "tables.read.v1", "appId": "dev.mini.tables", "appName": "Tables", "title": "Read a table",
            "input": {"type": "object"}, "sideEffect": "none", "handler": "worker" }));
    }
    (StatusCode::OK, Json(Value::Array(list)))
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

async fn connect(State(h): State<Arc<Host>>, Json(body): Json<Value>) -> (StatusCode, Json<Value>) {
    if *h.locked.lock().unwrap() {
        return locked();
    }
    h.connects.lock().unwrap().push(body);
    *h.polls.lock().unwrap() = 0;
    *h.handed_out.lock().unwrap() = false;
    (StatusCode::ACCEPTED, Json(json!({"requestId": "req_c1"})))
}

async fn connect_poll(State(h): State<Arc<Host>>, Path(id): Path<String>) -> (StatusCode, Json<Value>) {
    assert_eq!(id, "req_c1");
    if *h.deny.lock().unwrap() {
        // Same as mini-host: a denied connection is a 403 request_denied error.
        return (StatusCode::FORBIDDEN, Json(json!({"error": {"code": "request_denied", "message": "The connection was denied."}})));
    }
    let mut p = h.polls.lock().unwrap();
    *p += 1;
    if *p < (*h.yes_after.lock().unwrap()).max(3) {
        return (StatusCode::ACCEPTED, Json(json!({"status": "pending", "expiresAt": 1})));
    }
    if std::mem::replace(&mut *h.handed_out.lock().unwrap(), true) {
        return (StatusCode::CONFLICT, Json(json!({"error": {"code": "conflict", "message": "The token for this connection was already handed out."}})));
    }
    let token = format!("tok_{}", h.connects.lock().unwrap().len());
    h.valid_tokens.lock().unwrap().push(token.clone());
    (StatusCode::OK, Json(json!({"status": "allowed", "token": token, "agentId": "ag_1"})))
}

async fn start_host() -> (Arc<Host>, u16) {
    let host = Arc::new(Host::default());
    let (port, stop) = serve(&host).await;
    std::mem::forget(stop); // up until the test ends
    (host, port)
}

/// The host on a free port. Sending or dropping what comes back stops it, and closes its connections.
async fn serve(host: &Arc<Host>) -> (u16, tokio::sync::oneshot::Sender<()>) {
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
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move { axum::serve(listener, app).with_graceful_shutdown(async { drop(stopped.await) }).await.unwrap() });
    (port, stop)
}

/// `mini mcp` as a client has it: lines in, lines out.
struct Client {
    to: tokio::io::DuplexStream,
    from: tokio::io::Lines<BufReader<tokio::io::DuplexStream>>,
    next: u64,
    /// Methods of the notifications that came so far.
    told: Vec<String>,
}

impl Client {
    fn start(profile: &std::path::Path, name: &'static str) -> Self {
        let (to, input) = tokio::io::duplex(1024 * 1024);
        let (output, from) = tokio::io::duplex(1024 * 1024);
        let profile = profile.to_path_buf();
        let pace = Pace { connect: Duration::from_millis(10), list: Duration::from_millis(20) };
        tokio::spawn(async move {
            if let Err(e) = run_mcp_command_over(&profile, name, false, input, output, pace).await {
                eprintln!("mini mcp ended: {e}");
            }
        });
        Self { to, from: BufReader::new(from).lines(), next: 0, told: vec![] }
    }

    async fn line(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(5), self.from.next_line()).await.expect("mini mcp answers").unwrap();
        serde_json::from_str(&line.expect("mini mcp is still running")).unwrap()
    }

    async fn ask(&mut self, method: &str, params: Value) -> Value {
        self.next += 1;
        let line = json!({"jsonrpc": "2.0", "id": self.next, "method": method, "params": params});
        self.to.write_all(format!("{line}\n").as_bytes()).await.unwrap();
        loop {
            let v = self.line().await;
            if v["id"] == self.next {
                return v;
            }
            self.told.push(v["method"].as_str().unwrap_or_default().to_string());
        }
    }

    async fn initialize(&mut self) {
        self.ask("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}})).await;
        self.to.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.unwrap();
    }

    async fn call(&mut self, name: &str) -> Value {
        self.ask("tools/call", json!({"name": name, "arguments": {}})).await["result"].clone()
    }

    async fn tools(&mut self) -> Vec<String> {
        let v = self.ask("tools/list", json!({})).await;
        v["result"]["tools"].as_array().into_iter().flatten().map(|t| t["name"].as_str().unwrap().to_string()).collect()
    }

    /// Reads until the client hears that the tool list changed.
    async fn until_list_changed(&mut self) {
        while !self.told.iter().any(|m| m == "notifications/tools/list_changed") {
            let v = self.line().await;
            self.told.push(v["method"].as_str().unwrap_or_default().to_string());
        }
        self.told.retain(|m| m != "notifications/tools/list_changed");
    }
}

fn write_runtime(profile: &std::path::Path, port: u16) {
    std::fs::write(profile.join("runtime.json"), json!({"port": port, "pid": 1}).to_string()).unwrap();
}

fn saved(profile: &std::path::Path, slug: &str, token: &str) {
    std::fs::create_dir_all(profile.join("agents")).unwrap();
    std::fs::write(profile.join(format!("agents/{slug}.token")), token).unwrap();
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

/// Mini closes while it runs a call or waits for a yes. "Cannot reach Mini" would tell the agent that nothing was done.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_call_that_mini_closed_on_may_have_run_and_one_that_never_got_there_did_not() {
    use tokio::io::AsyncReadExt;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let gw = HttpGateway::new(format!("http://127.0.0.1:{port}"), "tok");
    let call = || {
        let actor = Actor::External { agent_id: "claude-code".into(), name: "Claude Code".into() };
        gw.invoke(actor, serde_json::from_value(json!({"action": "notes.create.v1", "input": {}, "waitMs": 1000})).unwrap())
    };
    let mini = tokio::spawn(async move {
        let (mut had, _) = listener.accept().await.unwrap();
        let _ = had.read(&mut [0; 64]).await;
    });
    let e = call().await.unwrap_err().to_string();
    assert!(e.contains("may have run") && e.contains("same arguments") && !e.contains("Cannot reach"), "{e}");
    mini.await.unwrap();
    let e = call().await.unwrap_err().to_string();
    assert!(e.contains("Cannot reach Mini") && !e.contains("may have run"), "{e}");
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

/// Mini quits and starts again while Claude Code is open, and gets another port. The tools must keep working: Claude
/// Code starts `mini mcp` once and never looks again.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn mini_mcp_follows_mini_to_another_port() {
    let host = Arc::new(Host::default());
    host.valid_tokens.lock().unwrap().push("tok".into());
    let (port, stop) = serve(&host).await;
    let profile = tempfile::tempdir().unwrap();
    write_runtime(profile.path(), port);
    saved(profile.path(), "claude-code", "tok");
    let mut client = Client::start(profile.path(), "Claude Code");
    client.initialize().await;
    assert_eq!(client.call("notes__create__v1").await["structuredContent"]["id"], "n_1");

    // Mini is closed: the call says so in words a person can act on.
    drop(stop);
    std::fs::remove_file(profile.path().join("runtime.json")).unwrap();
    let away = client.call("notes__create__v1").await;
    assert_eq!(away["isError"], true, "{away}");
    let text = away["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("Mini is not running"), "{text}");

    // It is back, on another port, and its file is caught half written: neither ends the connection.
    let (port, _stop) = serve(&host).await;
    std::fs::write(profile.path().join("runtime.json"), "{\"port\": ").unwrap();
    assert_eq!(client.call("notes__create__v1").await["isError"], true);
    write_runtime(profile.path(), port);
    assert_eq!(client.call("notes__create__v1").await["structuredContent"]["id"], "n_1");
}

/// The client is told of every change since the list it was given, not only of those after Mini's first look at it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_app_added_right_after_the_first_list_is_announced() {
    let host = Arc::new(Host::default());
    host.valid_tokens.lock().unwrap().push("tok".into());
    let (port, _stop) = serve(&host).await;
    let profile = tempfile::tempdir().unwrap();
    write_runtime(profile.path(), port);
    saved(profile.path(), "codex", "tok");
    let mut client = Client::start(profile.path(), "Codex");
    // The first look comes only once the client is ready, so this list is older than it for certain.
    client.ask("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}})).await;
    assert!(!client.tools().await.contains(&"tables__read__v1".to_string()));
    *host.tables.lock().unwrap() = true;
    client.initialize().await;
    client.until_list_changed().await;
    assert!(client.tools().await.contains(&"tables__read__v1".to_string()));
}

/// A client that asked for the tools while Mini was closed got the core ones. When Mini is back it is told to ask again.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_list_asked_for_while_mini_was_closed_is_announced_once_mini_is_back() {
    let host = Arc::new(Host::default());
    host.valid_tokens.lock().unwrap().push("tok".into());
    let (port, stop) = serve(&host).await;
    let profile = tempfile::tempdir().unwrap();
    write_runtime(profile.path(), port);
    saved(profile.path(), "codex", "tok");
    let mut client = Client::start(profile.path(), "Codex");
    client.initialize().await;
    assert!(client.tools().await.contains(&"notes__create__v1".to_string()));
    drop(stop);
    std::fs::remove_file(profile.path().join("runtime.json")).unwrap();
    let away = client.tools().await;
    assert!(away.contains(&"mini_list_actions".to_string()) && !away.contains(&"notes__create__v1".to_string()), "{away:?}");

    let (port, _stop) = serve(&host).await;
    write_runtime(profile.path(), port);
    client.until_list_changed().await;
    assert!(client.tools().await.contains(&"notes__create__v1".to_string()));
}

/// Claude Code was closed before the person got to the card, and opened again. The card that waits is the one it asked
/// with: a second card for the same agent would leave the person to guess which one counts.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_second_start_waits_on_the_card_that_is_already_there() {
    let (host, port) = start_host().await;
    let profile = tempfile::tempdir().unwrap();
    write_runtime(profile.path(), port);
    *host.yes_after.lock().unwrap() = u32::MAX;
    let mut first = Client::start(profile.path(), "Claude Code");
    first.initialize().await;
    assert!(first.call("mini_list_apps").await["content"][0]["text"].as_str().unwrap().contains("Approve"));
    drop(first);

    let mut second = Client::start(profile.path(), "Claude Code");
    second.initialize().await;
    // Two sessions at once wait on the same card too, and one yes is for both.
    let mut third = Client::start(profile.path(), "Claude Code");
    third.initialize().await;
    assert_eq!(host.connects.lock().unwrap().len(), 1, "one card");
    *host.yes_after.lock().unwrap() = 0;
    second.until_list_changed().await;
    third.until_list_changed().await;
    assert_eq!(second.call("notes__create__v1").await["structuredContent"]["id"], "n_1");
    assert_eq!(third.call("notes__create__v1").await["structuredContent"]["id"], "n_1");
    assert_eq!(host.connects.lock().unwrap().len(), 1, "one card");
}

/// The card waits ten minutes in Requests, so a yes in the seventh minute has to reach the agent.
#[tokio::test(start_paused = true)]
async fn a_yes_after_seven_minutes_still_connects() {
    let (host, port) = start_host().await;
    let profile = tempfile::tempdir().unwrap();
    write_runtime(profile.path(), port);
    *host.yes_after.lock().unwrap() = 7 * 60;
    let (_url, token) = mini_mcp::connect_external(profile.path(), "Codex", "codex").await.expect("the late yes counts");
    assert_eq!(token, "tok_1");
}

/// Claude Code is open before Mini. It starts `mini mcp` once, so that one waits for Mini instead of ending.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn mini_mcp_started_before_mini_connects_when_mini_opens() {
    let profile = tempfile::tempdir().unwrap();
    let mut client = Client::start(profile.path(), "Claude Code");
    client.initialize().await;
    assert!(client.tools().await.contains(&"mini_list_apps".to_string()));
    let early = client.call("mini_list_apps").await;
    assert_eq!(early["isError"], true);
    assert!(early["content"][0]["text"].as_str().unwrap().contains("Mini is not running"), "{early}");

    let (host, port) = start_host().await;
    host.valid_tokens.lock().unwrap().push("tok".into());
    saved(profile.path(), "claude-code", "tok");
    write_runtime(profile.path(), port);
    client.until_list_changed().await;
    assert_eq!(client.call("notes__create__v1").await["structuredContent"]["id"], "n_1");
    assert!(host.connects.lock().unwrap().is_empty(), "it was approved before");
    // The commands and the team's items come with the tools: the client asked for them too when there were none.
    let caps = client.ask("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}})).await["result"]["capabilities"].clone();
    for list in ["prompts", "resources"] {
        assert_eq!(caps[list]["listChanged"], true, "{caps}");
        let told = format!("notifications/{list}/list_changed");
        while !client.told.contains(&told) {
            let v = client.line().await;
            client.told.push(v["method"].as_str().unwrap_or_default().to_string());
        }
    }
}

/// Mini was opened again, on another port, while its card for this agent waited.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_yes_after_mini_started_again_connects() {
    let host = Arc::new(Host::default());
    *host.yes_after.lock().unwrap() = u32::MAX;
    let (port, stop) = serve(&host).await;
    let profile = tempfile::tempdir().unwrap();
    write_runtime(profile.path(), port);
    let mut client = Client::start(profile.path(), "Codex");
    client.initialize().await;
    client.call("mini_list_apps").await;
    drop(stop);
    let (port, _stop) = serve(&host).await;
    write_runtime(profile.path(), port);
    *host.yes_after.lock().unwrap() = 0;
    client.until_list_changed().await;
    assert_eq!(client.call("notes__create__v1").await["structuredContent"]["id"], "n_1");
}

/// Mini runs but waits to be unlocked. That is no refusal: once it is open the agent connects, and it asks only then.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn mini_mcp_waits_for_mini_to_be_unlocked() {
    let (host, port) = start_host().await;
    let profile = tempfile::tempdir().unwrap();
    write_runtime(profile.path(), port);
    *host.locked.lock().unwrap() = true;
    let mut client = Client::start(profile.path(), "Codex");
    client.initialize().await;
    let early = client.call("mini_list_apps").await;
    assert!(early["content"][0]["text"].as_str().unwrap().contains("Unlock Mini"), "{early}");
    *host.locked.lock().unwrap() = false;
    client.until_list_changed().await;
    assert_eq!(client.call("notes__create__v1").await["structuredContent"]["id"], "n_1");
}

/// Mini locks itself (or is locked by hand) while the agent is connected, and is opened again.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tools_asked_for_while_mini_was_locked_are_announced_once_it_is_open() {
    let (host, port) = start_host().await;
    host.valid_tokens.lock().unwrap().push("tok".into());
    let profile = tempfile::tempdir().unwrap();
    write_runtime(profile.path(), port);
    saved(profile.path(), "codex", "tok");
    let mut client = Client::start(profile.path(), "Codex");
    client.initialize().await;
    *host.locked.lock().unwrap() = true;
    assert!(client.tools().await.contains(&"mini_list_actions".to_string()));
    *host.locked.lock().unwrap() = false;
    client.until_list_changed().await;
    assert!(client.tools().await.contains(&"notes__create__v1".to_string()));
}
