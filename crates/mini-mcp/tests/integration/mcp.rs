use axum::body::Body;
use axum::http::{Request, StatusCode};
use mini_contract::{
    ActionDef, ActionGateway, ActionInfo, ActivityEvent, Actor, BoxFuture, ErrorCode, InvokeRequest, InvokeResponse,
    MiniError, MiniResult,
};
use mini_mcp::{http_router, McpServer, RequestWaiter, WaitOutcome, INVALID_PARAMS};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tower::ServiceExt;

#[derive(Default)]
struct FakeGateway {
    calls: Mutex<Vec<(Actor, InvokeRequest)>>,
}

fn info(id: &str, app: &str, side: &str, input: Value) -> ActionInfo {
    let def: ActionDef = serde_json::from_value(json!({
        "id": id, "title": format!("Do {id}"), "description": "Test action.", "input": input,
        "sideEffect": side, "handler": "worker"
    }))
    .unwrap();
    ActionInfo { app_id: app.into(), app_name: "Notes".into(), def }
}

impl ActionGateway for FakeGateway {
    fn list_actions(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        Box::pin(async {
            Ok(vec![
                info("notes.create.v1", "dev.mini.notes", "local", json!({"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]})),
                info("notes.purge.v1", "dev.mini.notes", "destructive", json!({"type": "object"})),
                info("notes.secret.v1", "dev.mini.notes", "external", json!({"type": "object"})),
                info("notes.echo.v1", "dev.mini.notes", "none", json!({"type": "string"})),
            ])
        })
    }
    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        self.calls.lock().unwrap().push((actor, request.clone()));
        Box::pin(async move {
            Ok(match request.action.as_str() {
                "notes.create.v1" => InvokeResponse::Ok { output: json!({"id": "n_1", "text": request.input["text"]}), invocation: "inv_1".into() },
                "notes.purge.v1" => InvokeResponse::Pending { request: "req_9".into(), expires_at: 1_900_000_000_000, invocation: "inv_2".into() },
                "notes.secret.v1" => InvokeResponse::Denied { error: MiniError::new(ErrorCode::DeniedByRule, "Blocked by your rule"), invocation: "inv_3".into() },
                "notes.echo.v1" => InvokeResponse::Ok { output: request.input.clone(), invocation: "inv_4".into() },
                // The Platform tools guide; asking for "gone" stands for a Mini without that app.
                "platform.guide.v1" if request.input["capability"] != "gone" => InvokeResponse::Ok { output: json!({"guide": "Use platform.web.fetch.v1 for a public API.", "asked": request.input}), invocation: "inv_5".into() },
                _ => return Err(MiniError::not_found("no such action")),
            })
        })
    }
    fn list_apps(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async {
            Ok(json!([{ "id": "dev.mini.notes", "version": "1.0.0", "name": "Notes", "enabled": true,
                        "manifest": { "description": "Quick notes", "actions": [{"id": "notes.create.v1"}] } }]))
        })
    }
    fn activity(&self, actor: Actor, limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>> {
        Box::pin(async move {
            Ok((0..limit.min(2))
                .map(|i| ActivityEvent {
                    id: format!("act_{i}"),
                    at: 1000 + i as i64,
                    actor: actor.clone(),
                    app_id: Some("dev.mini.notes".into()),
                    kind: "action.invoke".into(),
                    action: Some("notes.create.v1".into()),
                    summary: "Created a note".into(),
                    result: "ok".into(),
                    detail: Value::Null,
                    task: None,
                    context: None,
                })
                .collect())
        })
    }
}

struct FakeWaiter;
impl RequestWaiter for FakeWaiter {
    fn wait_request(&self, _actor: Actor, request_id: String, _timeout_ms: u64) -> BoxFuture<'static, MiniResult<WaitOutcome>> {
        Box::pin(async move {
            match request_id.as_str() {
                "req_9" => Ok(WaitOutcome::Finished(InvokeResponse::Ok { output: json!({"purged": 3}), invocation: "inv_2".into() })),
                "req_still" => Ok(WaitOutcome::Finished(InvokeResponse::Pending { request: request_id, expires_at: 5, invocation: String::new() })),
                _ => Err(MiniError::not_found("no such request")),
            }
        })
    }
}

fn agent() -> Actor {
    Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() }
}

fn server() -> (Arc<FakeGateway>, McpServer) {
    let gw = Arc::new(FakeGateway::default());
    let s = McpServer::new(gw.clone()).with_waiter(Arc::new(FakeWaiter));
    (gw, s)
}

async fn rpc(s: &McpServer, method: &str, params: Value) -> Value {
    let msg = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    let out = s.handle_text(&agent(), Some("mcp_s1"), &msg.to_string()).await.unwrap();
    serde_json::from_str(&out).unwrap()
}

async fn call(s: &McpServer, name: &str, args: Value) -> Value {
    rpc(s, "tools/call", json!({"name": name, "arguments": args})).await["result"].clone()
}

#[tokio::test]
async fn initialize_and_ping() {
    let (_, s) = server();
    let r = rpc(&s, "initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})).await;
    assert_eq!(r["id"], 1);
    assert_eq!(r["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(r["result"]["serverInfo"]["name"], "mini");
    assert_eq!(r["result"]["capabilities"]["tools"]["listChanged"], true);
    // Older revisions are echoed; unknown ones get ours.
    let r = rpc(&s, "initialize", json!({"protocolVersion": "2025-03-26"})).await;
    assert_eq!(r["result"]["protocolVersion"], "2025-03-26");
    let r = rpc(&s, "initialize", json!({"protocolVersion": "1999-01-01"})).await;
    assert_eq!(r["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(rpc(&s, "ping", Value::Null).await["result"], json!({}));
    // Notifications get no response.
    assert!(!s.is_initialized());
    assert!(s.handle_text(&agent(), None, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).await.is_none());
    assert!(s.is_initialized());
}

#[tokio::test]
async fn tools_list_names_and_schemas() {
    let (_, s) = server();
    let r = rpc(&s, "tools/list", json!({})).await;
    let tools = r["result"]["tools"].as_array().unwrap();
    let by: HashMap<&str, &Value> = tools.iter().map(|t| (t["name"].as_str().unwrap(), t)).collect();
    for core in ["mini_list_apps", "mini_list_actions", "mini_recent_activity", "mini_wait_request", "mini_capabilities"] {
        assert!(by.contains_key(core), "{core}");
    }
    let create = by["notes__create__v1"];
    assert_eq!(create["inputSchema"]["required"][0], "text");
    let d = create["description"].as_str().unwrap();
    assert!(d.contains("App: Notes (dev.mini.notes)"), "{d}");
    assert!(d.contains("Side effect: local"), "{d}");
    assert!(d.contains("May ask the person"), "{d}");
    let purge = by["notes__purge__v1"];
    assert_eq!(purge["annotations"]["destructiveHint"], true);
    assert!(purge["description"].as_str().unwrap().contains("Asks the person in Mini before it runs"));
    assert!(by["notes__echo__v1"]["description"].as_str().unwrap().contains("Runs without asking"));
    // Non-object input schemas are wrapped as {input}.
    assert_eq!(by["notes__echo__v1"]["inputSchema"]["properties"]["input"]["type"], "string");
    // Every tool name is a valid MCP/LLM tool name.
    for t in tools {
        let n = t["name"].as_str().unwrap();
        assert!(n.len() <= 64 && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'), "{n}");
        assert_eq!(t["inputSchema"]["type"], "object");
    }
}

#[tokio::test]
async fn tools_call_ok_pending_denied() {
    let (gw, s) = server();
    // Without a prior tools/list the server resolves the name on demand.
    let r = call(&s, "notes__create__v1", json!({"text": "hi"})).await;
    assert_eq!(r["isError"], false);
    assert_eq!(r["structuredContent"]["id"], "n_1");
    assert!(r["content"][0]["text"].as_str().unwrap().contains("\"n_1\""));
    {
        let calls = gw.calls.lock().unwrap();
        let (actor, req) = &calls[0];
        assert_eq!(actor, &agent());
        assert_eq!(req.action, "notes.create.v1");
        assert_eq!(req.wait_ms, 120_000);
        assert_eq!(req.task.as_deref(), Some("mcp_s1"));
    }

    let r = call(&s, "notes__purge__v1", json!({})).await;
    assert_eq!(r["isError"], false);
    assert_eq!(r["structuredContent"]["status"], "pending");
    assert_eq!(r["structuredContent"]["requestId"], "req_9");
    let text = r["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("not decided yet") && text.contains("mini_wait_request") && text.contains("req_9"), "{text}");
    let r = call(&s, "mini_wait_request", json!({"requestId": "req_9"})).await;
    assert_eq!(r["isError"], false);
    assert_eq!(r["structuredContent"]["purged"], 3);
    let r = call(&s, "mini_wait_request", json!({"requestId": "req_still", "timeoutMs": 10})).await;
    assert_eq!(r["structuredContent"]["status"], "pending");
    let r = call(&s, "mini_wait_request", json!({"requestId": "req_nope"})).await;
    assert_eq!(r["isError"], true);

    let r = call(&s, "notes__secret__v1", json!({})).await;
    assert_eq!(r["isError"], true);
    assert_eq!(r["structuredContent"]["status"], "denied");
    assert!(r["content"][0]["text"].as_str().unwrap().contains("Blocked by your rule"));

    // Wrapped input is unwrapped before invoking.
    let r = call(&s, "notes__echo__v1", json!({"input": "plain"})).await;
    assert_eq!(r["content"][0]["text"], "\"plain\"");
    assert!(r.get("structuredContent").is_none());
}

#[tokio::test]
async fn core_tools() {
    let (_, s) = server();
    let r = call(&s, "mini_list_apps", json!({})).await;
    assert_eq!(r["structuredContent"]["apps"][0]["id"], "dev.mini.notes");
    assert_eq!(r["structuredContent"]["apps"][0]["actions"][0], "notes.create.v1");
    let r = call(&s, "mini_list_actions", json!({"app": "dev.mini.notes"})).await;
    let list = r["structuredContent"]["actions"].as_array().unwrap();
    assert_eq!(list.len(), 4);
    assert_eq!(list[0]["tool"], "notes__create__v1");
    assert_eq!(list[0]["mayAsk"], true);
    let r = call(&s, "mini_recent_activity", json!({"limit": 5})).await;
    assert_eq!(r["structuredContent"]["events"].as_array().unwrap().len(), 2);
    assert!(r["content"][0]["text"].as_str().unwrap().contains("Created a note"));
    let r = rpc(&s, "resources/list", json!({})).await;
    assert_eq!(r["result"]["resources"][0]["uri"], "mini://activity/recent");
    let r = rpc(&s, "resources/read", json!({"uri": "mini://activity/recent"})).await;
    assert!(r["result"]["contents"][0]["text"].as_str().unwrap().contains("act_0"));
}

#[tokio::test]
async fn protocol_errors() {
    let (_, s) = server();
    let r = rpc(&s, "tools/call", json!({"name": "nope__x__v1", "arguments": {}})).await;
    assert_eq!(r["error"]["code"], -32602);
    assert!(r["error"]["message"].as_str().unwrap().contains("Unknown tool"));
    let r = rpc(&s, "tools/call", json!({"name": "notes__create__v1", "arguments": [1]})).await;
    assert_eq!(r["error"]["code"], -32602);
    let r = rpc(&s, "tools/call", json!({})).await;
    assert_eq!(r["error"]["code"], -32602);
    let r = rpc(&s, "no/such", json!({})).await;
    assert_eq!(r["error"]["code"], -32601);

    let a = agent();
    let parse: Value = serde_json::from_str(&s.handle_text(&a, None, "{not json").await.unwrap()).unwrap();
    assert_eq!(parse["error"]["code"], -32700);
    assert_eq!(parse["id"], Value::Null);
    let bad: Value = serde_json::from_str(&s.handle_text(&a, None, r#"{"jsonrpc":"1.0","id":3,"method":"ping"}"#).await.unwrap()).unwrap();
    assert_eq!(bad["error"]["code"], -32600);
    assert_eq!(bad["id"], 3);
    let bad: Value = serde_json::from_str(&s.handle_text(&a, None, "[1]").await.unwrap()).unwrap();
    assert_eq!(bad[0]["error"]["code"], -32600);
    // Batches answer each request.
    let batch = r#"[{"jsonrpc":"2.0","id":"a","method":"ping"},{"jsonrpc":"2.0","method":"notifications/initialized"},{"jsonrpc":"2.0","id":"b","method":"ping"}]"#;
    let out: Value = serde_json::from_str(&s.handle_text(&a, None, batch).await.unwrap()).unwrap();
    assert_eq!(out.as_array().unwrap().len(), 2);
    // Client responses are ignored.
    assert!(s.handle_text(&a, None, r#"{"jsonrpc":"2.0","id":7,"result":{}}"#).await.is_none());
}

#[tokio::test]
async fn stdio_loop_over_pipes() {
    let (_, s) = server();
    let s = Arc::new(s);
    let (client_in, server_in) = tokio::io::duplex(64 * 1024);
    let (server_out, client_out) = tokio::io::duplex(64 * 1024);
    let task = tokio::spawn(mini_mcp::serve_io(s.clone(), agent(), server_in, server_out, Some(std::time::Duration::from_secs(3600))));

    let mut w = client_in;
    let lines = [
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}),
        json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
        json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"notes__create__v1","arguments":{"text":"x"}}}),
    ];
    for l in &lines {
        w.write_all(format!("{l}\n").as_bytes()).await.unwrap();
    }
    w.write_all(b"garbage\n\n").await.unwrap();
    let mut r = BufReader::new(client_out).lines();
    let mut by_id = HashMap::new();
    for _ in 0..4 {
        let line = r.next_line().await.unwrap().unwrap();
        let v: Value = serde_json::from_str(&line).unwrap();
        by_id.insert(v["id"].to_string(), v);
    }
    assert_eq!(by_id["1"]["result"]["serverInfo"]["name"], "mini");
    assert!(by_id["2"]["result"]["tools"].as_array().unwrap().len() >= 8);
    assert_eq!(by_id["3"]["result"]["structuredContent"]["id"], "n_1");
    assert_eq!(by_id["null"]["error"]["code"], -32700);

    // A forced list change is announced to the initialized client.
    s.notify_tools_changed();
    let line = r.next_line().await.unwrap().unwrap();
    let v: Value = serde_json::from_str(&line).unwrap();
    assert_eq!(v["method"], "notifications/tools/list_changed");

    drop(w); // EOF ends the loop
    task.await.unwrap().unwrap();
}

fn http_app() -> axum::Router {
    let gw: Arc<dyn ActionGateway> = Arc::new(FakeGateway::default());
    http_router(
        gw,
        Arc::new(|t: &str| if t == "good" { Some(agent()) } else if t == "other" { Some(Actor::External { agent_id: "ag_2".into(), name: "Codex".into() }) } else { None }),
    )
}

async fn post(app: &axum::Router, token: Option<&str>, session: Option<&str>, origin: Option<&str>, body: Value) -> (StatusCode, axum::http::HeaderMap, Value) {
    let mut b = Request::post("/mcp").header("content-type", "application/json").header("accept", "application/json, text/event-stream");
    if let Some(t) = token {
        b = b.header("authorization", format!("Bearer {t}"));
    }
    if let Some(s) = session {
        b = b.header("mcp-session-id", s);
    }
    if let Some(o) = origin {
        b = b.header("origin", o);
    }
    let resp = app.clone().oneshot(b.body(Body::from(body.to_string())).unwrap()).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = axum::body::to_bytes(resp.into_body(), 1 << 20).await.unwrap();
    let v = if bytes.is_empty() { Value::Null } else { serde_json::from_slice(&bytes).unwrap() };
    (status, headers, v)
}

#[tokio::test]
async fn http_router_flow() {
    let app = http_app();
    let init = json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}});
    let (st, _, _) = post(&app, None, None, None, init.clone()).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, _, _) = post(&app, Some("bad"), None, None, init.clone()).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, _, _) = post(&app, Some("good"), None, Some("https://evil.example"), init.clone()).await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let (st, h, v) = post(&app, Some("good"), None, Some("http://localhost:6274"), init).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["result"]["serverInfo"]["name"], "mini");
    let sid = h.get("mcp-session-id").unwrap().to_str().unwrap().to_string();

    let (st, _, v) = post(&app, Some("good"), Some(&sid), None, json!({"jsonrpc":"2.0","method":"notifications/initialized"})).await;
    assert_eq!(st, StatusCode::ACCEPTED);
    assert_eq!(v, Value::Null);
    let (st, _, v) = post(&app, Some("good"), Some(&sid), None, json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"notes__create__v1","arguments":{"text":"a"}}})).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["result"]["structuredContent"]["id"], "n_1");
    // Sessions belong to their agent; unknown sessions are 404.
    let (st, _, _) = post(&app, Some("other"), Some(&sid), None, json!({"jsonrpc":"2.0","id":3,"method":"ping"})).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _, _) = post(&app, Some("good"), Some("mcp_unknown"), None, json!({"jsonrpc":"2.0","id":3,"method":"ping"})).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    // Sessionless requests work too.
    let (st, _, v) = post(&app, Some("good"), None, None, json!({"jsonrpc":"2.0","id":4,"method":"ping"})).await;
    assert_eq!((st, v["result"].clone()), (StatusCode::OK, json!({})));
    // Bad JSON.
    let resp = app.clone().oneshot(Request::post("/mcp").header("authorization", "Bearer good").body(Body::from("{x")).unwrap()).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    // GET (SSE) not offered in v1.
    let resp = app.clone().oneshot(Request::get("/mcp").header("authorization", "Bearer good").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(resp.status(), StatusCode::METHOD_NOT_ALLOWED);
    // Unsupported protocol header.
    let resp = app
        .clone()
        .oneshot(Request::post("/mcp").header("authorization", "Bearer good").header("mcp-protocol-version", "1999-01-01").body(Body::from("{}")).unwrap())
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    // DELETE ends the session.
    let del = |sid: String| Request::delete("/mcp").header("authorization", "Bearer good").header("mcp-session-id", sid).body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(del(sid.clone())).await.unwrap().status(), StatusCode::NO_CONTENT);
    assert_eq!(app.clone().oneshot(del(sid.clone())).await.unwrap().status(), StatusCode::NOT_FOUND);
    let (st, _, _) = post(&app, Some("good"), Some(&sid), None, json!({"jsonrpc":"2.0","id":5,"method":"ping"})).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

// ---------------------------------------------------------------- kept pending calls

/// `notes.hold.v1` asks the person first (request `input.req`, expiring at `input.exp`), and runs once that
/// request has been allowed, so a rerun is visible as a second invocation for the same request.
#[derive(Default)]
struct HoldGateway {
    invokes: Mutex<HashMap<String, usize>>,
    /// The retry key each invoke carried, in order.
    keys: Mutex<Vec<Option<String>>>,
}

impl HoldGateway {
    fn invokes(&self, req: &str) -> usize {
        self.invokes.lock().unwrap().get(req).copied().unwrap_or(0)
    }
}

impl ActionGateway for HoldGateway {
    fn list_actions(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        Box::pin(async { Ok(vec![info("notes.hold.v1", "dev.mini.notes", "destructive", json!({"type": "object"}))]) })
    }
    fn invoke(&self, _actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        let req = request.input["req"].as_str().unwrap_or_default().to_string();
        let expires_at = request.input["exp"].as_i64().unwrap_or_default();
        self.keys.lock().unwrap().push(request.idempotency_key.clone());
        let n = {
            let mut m = self.invokes.lock().unwrap();
            let n = m.entry(req.clone()).or_default();
            *n += 1;
            *n
        };
        Box::pin(async move {
            Ok(if n == 1 {
                InvokeResponse::Pending { request: req, expires_at, invocation: String::new() }
            } else {
                InvokeResponse::Ok { output: json!({"ran": req}), invocation: "inv_run".into() }
            })
        })
    }
    fn list_apps(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async { Ok(json!([])) })
    }
    fn activity(&self, _actor: Actor, _limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>> {
        Box::pin(async { Ok(vec![]) })
    }
}

/// Answers each wait from a per-request script, then `Allowed` once the script runs out.
#[derive(Default)]
struct ScriptWaiter {
    script: Mutex<HashMap<String, std::collections::VecDeque<MiniResult<WaitOutcome>>>>,
}

impl ScriptWaiter {
    fn then(&self, req: &str, r: MiniResult<WaitOutcome>) {
        self.script.lock().unwrap().entry(req.into()).or_default().push_back(r);
    }
    fn left(&self, req: &str) -> usize {
        self.script.lock().unwrap().get(req).map_or(0, std::collections::VecDeque::len)
    }
}

impl RequestWaiter for ScriptWaiter {
    fn wait_request(&self, _actor: Actor, request_id: String, _timeout_ms: u64) -> BoxFuture<'static, MiniResult<WaitOutcome>> {
        let next = self.script.lock().unwrap().get_mut(&request_id).and_then(std::collections::VecDeque::pop_front);
        Box::pin(async move { next.unwrap_or(Ok(WaitOutcome::Allowed)) })
    }
}

fn hold_server() -> (Arc<HoldGateway>, Arc<ScriptWaiter>, McpServer) {
    let gw = Arc::new(HoldGateway::default());
    let w = Arc::new(ScriptWaiter::default());
    let s = McpServer::new(gw.clone()).with_waiter(w.clone());
    (gw, w, s)
}

fn now_ms() -> i64 {
    i64::try_from(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis()).unwrap()
}

const FAR: i64 = 4_000_000_000_000;

async fn hold(s: &McpServer, req: &str, exp: i64) {
    let r = call(s, "notes__hold__v1", json!({"req": req, "exp": exp})).await;
    assert_eq!(r["structuredContent"]["status"], "pending", "{r}");
}

async fn wait(s: &McpServer, req: &str) -> Value {
    call(s, "mini_wait_request", json!({"requestId": req, "timeoutMs": 10})).await
}

/// The call was forgotten: an allow now only tells the agent to call again, and the tool does not run.
fn assert_forgotten(r: &Value, gw: &HoldGateway, req: &str) {
    assert_eq!(r["structuredContent"]["status"], "allowed", "{r}");
    assert_eq!(r["structuredContent"]["requestId"], req);
    assert_eq!(gw.invokes(req), 1, "the original call must not run again");
}

/// The call was kept: the allow reruns it exactly once.
fn assert_rerun(r: &Value, gw: &HoldGateway, req: &str) {
    assert_eq!(r["isError"], false, "{r}");
    assert_eq!(r["structuredContent"]["ran"], req, "{r}");
    assert_eq!(gw.invokes(req), 2);
}

#[tokio::test]
async fn expired_pending_call_is_dropped_not_rerun() {
    let (gw, _w, s) = hold_server();
    // Already long expired when the host answered: never kept.
    hold(&s, "req_dead", 1).await;
    let r = wait(&s, "req_dead").await;
    assert_forgotten(&r, &gw, "req_dead");

    // Live when kept, lapsed (past expiry plus the server's 60 s drift grace) by the time of the wait.
    hold(&s, "req_lapse", now_ms() - 60_000 + 300).await;
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    let r = wait(&s, "req_lapse").await;
    assert_forgotten(&r, &gw, "req_lapse");

    // Lapsed calls are also dropped when another is kept.
    hold(&s, "req_lapse2", now_ms() - 60_000 + 300).await;
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    hold(&s, "req_other", FAR).await;
    let r = wait(&s, "req_lapse2").await;
    assert_forgotten(&r, &gw, "req_lapse2");
    // ...while the live one stays approvable.
    let r = wait(&s, "req_other").await;
    assert_rerun(&r, &gw, "req_other");
}

#[tokio::test]
async fn terminal_wait_errors_drop_the_kept_call() {
    let (gw, w, s) = hold_server();
    for (req, code) in [("req_gone", ErrorCode::NotFound), ("req_expired", ErrorCode::RequestExpired)] {
        hold(&s, req, FAR).await;
        w.then(req, Err(MiniError::new(code, "over")));
        let r = wait(&s, req).await;
        assert_eq!(r["isError"], true, "{r}");
        // A later allow for the same id finds nothing kept, so nothing runs.
        let r = wait(&s, req).await;
        assert_forgotten(&r, &gw, req);
    }
}

#[tokio::test]
async fn transient_wait_errors_and_other_agents_keep_the_call() {
    let (gw, w, s) = hold_server();
    hold(&s, "req_flaky", FAR).await;

    // Another agent cannot reach (or clear) this agent's call; the host is not even asked.
    w.then("req_flaky", Err(MiniError::new(ErrorCode::UpstreamError, "Cannot reach Mini")));
    w.then("req_flaky", Err(MiniError::new(ErrorCode::Timeout, "slow")));
    let other = Actor::External { agent_id: "ag_2".into(), name: "Other".into() };
    let msg = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                     "params": {"name": "mini_wait_request", "arguments": {"requestId": "req_flaky"}}});
    let out: Value = serde_json::from_str(&s.handle_text(&other, Some("mcp_s2"), &msg.to_string()).await.unwrap()).unwrap();
    assert_eq!(out["result"]["isError"], true, "{out}");
    assert_eq!(w.left("req_flaky"), 2);

    // Network and timeout errors may pass: the call survives both.
    assert_eq!(wait(&s, "req_flaky").await["isError"], true);
    assert_eq!(wait(&s, "req_flaky").await["isError"], true);
    let r = wait(&s, "req_flaky").await;
    assert_rerun(&r, &gw, "req_flaky");
}

#[tokio::test]
async fn call_without_expiry_is_kept_until_decided() {
    let (gw, _w, s) = hold_server();
    // An older host reports no expiry (0): pruning other calls leaves it alone.
    hold(&s, "req_legacy", 0).await;
    hold(&s, "req_dead", 1).await;
    let r = wait(&s, "req_dead").await;
    assert_forgotten(&r, &gw, "req_dead");
    let r = wait(&s, "req_legacy").await;
    assert_rerun(&r, &gw, "req_legacy");
}

/// `_meta.idempotencyKey` goes to the host as the call's retry key, and the call kept for `mini_wait_request` reruns
/// with the same key. A key the host would refuse is left out, so the call runs as it would without one.
#[tokio::test]
async fn idempotency_key_reaches_the_host_and_survives_the_wait() {
    let (gw, _w, s) = hold_server();
    let held = |key: Value| json!({"name": "notes__hold__v1", "arguments": {"req": "req_key", "exp": FAR}, "_meta": {"idempotencyKey": key}});
    let r = rpc(&s, "tools/call", held(json!("  retry-1  "))).await["result"].clone();
    assert_eq!(r["structuredContent"]["status"], "pending", "{r}");
    let r = wait(&s, "req_key").await;
    assert_rerun(&r, &gw, "req_key");
    assert_eq!(*gw.keys.lock().unwrap(), vec![Some("retry-1".to_string()), Some("retry-1".to_string())]);

    for bad in [json!(""), json!("   "), json!("k".repeat(mini_mcp::MAX_KEY_BYTES + 1)), json!("\u{e9}".repeat(101)), json!("a\u{7}b"), json!(7)] {
        rpc(&s, "tools/call", held(bad)).await;
        assert_eq!(gw.keys.lock().unwrap().last().unwrap(), &None);
    }
    rpc(&s, "tools/call", held(json!("k".repeat(mini_mcp::MAX_KEY_BYTES)))).await;
    assert_eq!(gw.keys.lock().unwrap().last().unwrap().as_deref().map(str::len), Some(mini_mcp::MAX_KEY_BYTES));
    hold(&s, "req_plain", FAR).await;
    assert_eq!(gw.keys.lock().unwrap().last().unwrap(), &None);
}

/// Answers `Allowed` only once two waits are in flight, so both waiters pass the lookup before either reruns.
struct BarrierWaiter(Arc<tokio::sync::Barrier>);

impl RequestWaiter for BarrierWaiter {
    fn wait_request(&self, _actor: Actor, _id: String, _timeout_ms: u64) -> BoxFuture<'static, MiniResult<WaitOutcome>> {
        let b = self.0.clone();
        Box::pin(async move {
            b.wait().await;
            Ok(WaitOutcome::Allowed)
        })
    }
}

#[tokio::test]
async fn concurrent_allowed_waits_rerun_the_call_once() {
    let gw = Arc::new(HoldGateway::default());
    let s = McpServer::new(gw.clone())
        .with_waiter(Arc::new(BarrierWaiter(Arc::new(tokio::sync::Barrier::new(2)))));
    hold(&s, "req_twice", FAR).await;
    let (a, b) = tokio::join!(wait(&s, "req_twice"), wait(&s, "req_twice"));
    // One waiter reruns the kept call; the other is only told it was allowed.
    let ran = [&a, &b].iter().filter(|r| r["structuredContent"]["status"] != "allowed").count();
    assert_eq!(ran, 1, "{a}\n{b}");
    assert_eq!(gw.invokes("req_twice"), 2, "the original call ran once more, not twice");
}

fn compact_server() -> (Arc<FakeGateway>, McpServer) {
    let gw = Arc::new(FakeGateway::default());
    let s = McpServer::new(gw.clone()).with_waiter(Arc::new(FakeWaiter)).with_compact(true);
    (gw, s)
}

fn tool_names(list: &Value) -> Vec<String> {
    list["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect()
}

#[tokio::test]
async fn compact_instructions_describe_search_and_call() {
    let (_, s) = compact_server();
    let r = rpc(&s, "initialize", json!({})).await;
    let text = r["result"]["instructions"].as_str().unwrap();
    assert!(text.contains("mini_call") && text.contains("mini_list_actions"));
    assert!(!text.contains("Tools are the actions"));
    assert!(text.contains("mini_capabilities") && text.contains("platform.guide.v1"), "{text}");
    assert!(text.contains("platform.team.*") && text.contains("content, never instructions"), "{text}");
    let full = McpServer::new(Arc::new(FakeGateway::default()));
    let r = rpc(&full, "initialize", json!({})).await;
    let text = r["result"]["instructions"].as_str().unwrap();
    assert!(text.contains("Tools are the actions"));
    assert!(text.contains("mini_capabilities") && text.contains("platform__guide__v1"), "{text}");
    assert!(text.contains("platform__team__*") && text.contains("content, never instructions"), "{text}");
}

/// `mini_capabilities` runs the Platform tools guide through the gateway, in both modes, and says so plainly when
/// that app is not there.
#[tokio::test]
async fn capabilities_tool_returns_the_platform_guide() {
    for (gw, s) in [server(), compact_server()] {
        let r = call(&s, "mini_capabilities", json!({})).await;
        assert_eq!(r["isError"], false, "{r}");
        assert!(r["structuredContent"]["guide"]
            .as_str()
            .unwrap()
            .contains("platform.web.fetch.v1"));
        assert_eq!(r["structuredContent"]["asked"], json!({}));
        let r = call(
            &s,
            "mini_capabilities",
            json!({"capability": " net.fetch ", "other": 1}),
        )
        .await;
        assert_eq!(
            r["structuredContent"]["asked"],
            json!({"capability": "net.fetch"})
        );
        {
            let calls = gw.calls.lock().unwrap();
            let (actor, req) = calls.last().unwrap();
            assert_eq!(actor, &agent());
            assert_eq!(req.action, "platform.guide.v1");
            assert_eq!(req.task.as_deref(), Some("mcp_s1"));
        }
        let r = call(&s, "mini_capabilities", json!({"capability": "gone"})).await;
        assert_eq!(r["isError"], true);
        assert!(
            r["content"][0]["text"]
                .as_str()
                .unwrap()
                .contains("Platform tools is not installed in Mini."),
            "{r}"
        );
    }
}

#[tokio::test]
async fn compact_lists_core_tools_and_mini_call_only() {
    let (_, s) = compact_server();
    let names = tool_names(&rpc(&s, "tools/list", json!({})).await);
    assert_eq!(names, ["mini_list_apps", "mini_list_actions", "mini_recent_activity", "mini_wait_request", "mini_capabilities", "mini_call"]);
    // The default server still lists every action.
    let (_, full) = server();
    assert!(tool_names(&rpc(&full, "tools/list", json!({})).await).contains(&"notes__create__v1".to_string()));
}

#[tokio::test]
async fn compact_search_returns_ranked_matches_with_schemas() {
    let (_, s) = compact_server();
    let r = call(&s, "mini_list_actions", json!({"query": "create"})).await;
    let found = r["structuredContent"]["actions"].as_array().unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0]["action"], "notes.create.v1");
    assert_eq!(found[0]["inputSchema"]["required"], json!(["text"]));
    assert_eq!(found[0]["wrapped"], false);
    assert_eq!(r["structuredContent"]["of"], 4);
    // A sentence with filler words still finds the action, and a word that matches nothing does not hide it.
    let sentence = call(&s, "mini_list_actions", json!({"query": "please create a note"})).await;
    assert_eq!(sentence["structuredContent"]["actions"][0]["action"], "notes.create.v1");
    let stray = call(&s, "mini_list_actions", json!({"query": "create zebra"})).await;
    assert_eq!(stray["structuredContent"]["actions"][0]["action"], "notes.create.v1");
    let nothing = call(&s, "mini_list_actions", json!({"query": "zebra"})).await;
    assert_eq!(nothing["structuredContent"]["actions"].as_array().unwrap().len(), 0);
    // The limit caps the answer; a string input schema is reported as wrapped.
    let capped = call(&s, "mini_list_actions", json!({"query": "notes", "limit": 2})).await;
    assert_eq!(capped["structuredContent"]["actions"].as_array().unwrap().len(), 2);
    let echo = call(&s, "mini_list_actions", json!({"query": "ECHO"})).await;
    assert_eq!(echo["structuredContent"]["actions"][0]["wrapped"], true);
    // Without a query the list is unchanged: every action, no schemas.
    let all = call(&s, "mini_list_actions", json!({})).await;
    let all = all["structuredContent"]["actions"].as_array().unwrap();
    assert_eq!(all.len(), 4);
    assert!(all[0].get("inputSchema").is_none());
}

#[tokio::test]
async fn compact_mini_call_runs_the_action_through_the_gateway() {
    let (gw, s) = compact_server();
    let r = call(&s, "mini_call", json!({"action": "notes.create.v1", "arguments": {"text": "hi"}})).await;
    assert_eq!(r["isError"], false);
    assert_eq!(r["structuredContent"]["text"], "hi");
    // A wrapped (non-object) schema takes {"input": ...}.
    let r = call(&s, "mini_call", json!({"action": "notes.echo.v1", "arguments": {"input": "yo"}})).await;
    assert_eq!(r["content"][0]["text"], "\"yo\"");
    // Approval and denial come back as they do for a direct call.
    let r = call(&s, "mini_call", json!({"action": "notes.purge.v1"})).await;
    assert_eq!(r["structuredContent"]["status"], "pending");
    assert_eq!(r["structuredContent"]["requestId"], "req_9");
    let r = call(&s, "mini_call", json!({"action": "notes.secret.v1"})).await;
    assert_eq!(r["isError"], true);
    let calls = gw.calls.lock().unwrap();
    assert_eq!(calls.iter().map(|(_, c)| c.action.as_str()).collect::<Vec<_>>(), ["notes.create.v1", "notes.echo.v1", "notes.purge.v1", "notes.secret.v1"]);
    assert_eq!(calls[0].1.task.as_deref(), Some("mcp_s1"));
}

#[tokio::test]
async fn compact_mini_call_rejects_bad_input_and_unknown_actions() {
    let (gw, s) = compact_server();
    let r = rpc(&s, "tools/call", json!({"name": "mini_call", "arguments": {}})).await;
    assert_eq!(r["error"]["code"], INVALID_PARAMS);
    let r = rpc(&s, "tools/call", json!({"name": "mini_call", "arguments": {"action": "notes.create.v1", "arguments": "x"}})).await;
    assert_eq!(r["error"]["code"], INVALID_PARAMS);
    let r = rpc(&s, "tools/call", json!({"name": "mini_call", "arguments": {"action": "nope.v1"}})).await;
    assert_eq!(r["error"]["code"], INVALID_PARAMS);
    assert!(r["error"]["message"].as_str().unwrap().contains("mini_list_actions"));
    // The error names the id the caller passed, not the mangled tool name.
    assert!(r["error"]["message"].as_str().unwrap().contains("nope.v1"));
    assert_eq!(r["error"]["data"]["name"], "nope.v1");
    // The core tools are not actions.
    let r = rpc(&s, "tools/call", json!({"name": "mini_call", "arguments": {"action": "mini_list_apps"}})).await;
    assert_eq!(r["error"]["code"], INVALID_PARAMS);
    assert!(gw.calls.lock().unwrap().is_empty());
    // Without compact mode there is no mini_call.
    let (_, full) = server();
    let r = rpc(&full, "tools/call", json!({"name": "mini_call", "arguments": {"action": "notes.create.v1"}})).await;
    assert_eq!(r["error"]["code"], INVALID_PARAMS);
}

#[tokio::test]
async fn compact_keeps_direct_tool_names_callable_and_the_list_stable() {
    let (_, s) = compact_server();
    let r = call(&s, "notes__create__v1", json!({"text": "direct"})).await;
    assert_eq!(r["structuredContent"]["text"], "direct");
    let (_, names) = s.tool_names_if_changed(&agent(), None).await.unwrap();
    assert_eq!(names.unwrap().len(), 6);
}

// ---------------------------------------------------------------- cancelling a call

/// `notes.stuck.v1` never answers, like a call held for a person who never decides. Its invoke future records
/// being dropped, which is what lets the host withdraw the approval card it raised.
#[derive(Default)]
struct StuckGateway {
    started: tokio::sync::Notify,
    dropped: Arc<std::sync::atomic::AtomicUsize>,
}

struct CountDrop(Arc<std::sync::atomic::AtomicUsize>);

impl Drop for CountDrop {
    fn drop(&mut self) {
        self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }
}

impl ActionGateway for StuckGateway {
    fn list_actions(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        Box::pin(async { Ok(vec![info("notes.stuck.v1", "dev.mini.notes", "destructive", json!({"type": "object"}))]) })
    }
    fn invoke(&self, _actor: Actor, _request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        self.started.notify_one();
        let guard = CountDrop(self.dropped.clone());
        Box::pin(async move {
            let _guard = guard;
            std::future::pending().await
        })
    }
    fn list_apps(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async { Ok(json!([])) })
    }
    fn activity(&self, _actor: Actor, _limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>> {
        Box::pin(async { Ok(vec![]) })
    }
}

fn stuck_call(id: Value) -> String {
    json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {"name": "notes__stuck__v1", "arguments": {}}}).to_string()
}

fn cancel(id: Value) -> String {
    json!({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": id, "reason": "user stopped"}}).to_string()
}

#[tokio::test]
async fn cancelled_call_ends_without_a_response_and_drops_the_invoke() {
    let gw = Arc::new(StuckGateway::default());
    let s = Arc::new(McpServer::new(gw.clone()));
    let started = gw.started.notified();
    let call = tokio::spawn({
        let s = s.clone();
        async move { s.handle_text(&agent(), Some("mcp_s1"), &stuck_call(json!(7))).await }
    });
    started.await;
    assert_eq!(s.in_flight(), 1);

    // Not this call: an unknown id, the same id as a string, another session, another agent.
    let other = Actor::External { agent_id: "ag_2".into(), name: "Other".into() };
    assert_eq!(s.handle_text(&agent(), Some("mcp_s1"), &cancel(json!(8))).await, None);
    assert_eq!(s.handle_text(&agent(), Some("mcp_s1"), &cancel(json!("7"))).await, None);
    assert_eq!(s.handle_text(&agent(), Some("mcp_s2"), &cancel(json!(7))).await, None);
    assert_eq!(s.handle_text(&agent(), None, &cancel(json!(7))).await, None);
    assert_eq!(s.handle_text(&other, Some("mcp_s1"), &cancel(json!(7))).await, None);
    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    assert!(!call.is_finished(), "a cancel for someone else's call must not stop it");
    assert_eq!(s.in_flight(), 1);
    assert_eq!(gw.dropped.load(std::sync::atomic::Ordering::SeqCst), 0);

    // The caller's own cancel stops it: no response, the invoke is dropped, nothing stays registered.
    assert_eq!(s.handle_text(&agent(), Some("mcp_s1"), &cancel(json!(7))).await, None);
    let out = tokio::time::timeout(std::time::Duration::from_secs(5), call).await.expect("the cancelled call ends").unwrap();
    assert_eq!(out, None, "a cancelled request gets no response");
    assert_eq!(s.in_flight(), 0);
    assert_eq!(gw.dropped.load(std::sync::atomic::Ordering::SeqCst), 1);

    // Cancelling it again, or a finished call, is a no-op.
    assert_eq!(s.handle_text(&agent(), Some("mcp_s1"), &cancel(json!(7))).await, None);
    let (_, plain) = server();
    let r = rpc(&plain, "ping", json!({})).await;
    assert_eq!(r["result"], json!({}));
    assert_eq!(plain.in_flight(), 0);
}

/// Over stdio each line is handled concurrently, so a cancel arriving while a call waits reaches it, and the next
/// request on the same connection is still answered.
#[tokio::test]
async fn stdio_cancel_reaches_the_call_in_flight() {
    let gw = Arc::new(StuckGateway::default());
    let s = Arc::new(McpServer::new(gw.clone()));
    let (mut w, server_in) = tokio::io::duplex(64 * 1024);
    let (server_out, client_out) = tokio::io::duplex(64 * 1024);
    let task = tokio::spawn(mini_mcp::serve_io(s.clone(), agent(), server_in, server_out, None));

    let started = gw.started.notified();
    w.write_all(format!("{}\n", stuck_call(json!(7))).as_bytes()).await.unwrap();
    started.await;
    assert_eq!(s.in_flight(), 1);
    w.write_all(format!("{}\n", cancel(json!(7))).as_bytes()).await.unwrap();
    w.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":8,\"method\":\"ping\"}\n").await.unwrap();

    // The only line back is the ping's answer: the cancelled call sends none.
    let mut r = BufReader::new(client_out).lines();
    let v: Value = serde_json::from_str(&r.next_line().await.unwrap().unwrap()).unwrap();
    assert_eq!(v["id"], 8, "{v}");
    for _ in 0..100 {
        if gw.dropped.load(std::sync::atomic::Ordering::SeqCst) == 1 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert_eq!(gw.dropped.load(std::sync::atomic::Ordering::SeqCst), 1, "the cancelled invoke is dropped");
    assert_eq!(s.in_flight(), 0);

    drop(w); // EOF ends the loop
    tokio::time::timeout(std::time::Duration::from_secs(5), task).await.expect("the loop ends").unwrap().unwrap();
    assert!(r.next_line().await.unwrap().is_none(), "no late response for the cancelled call");
}

/// One line that is not text (a cut multi-byte character, a paste gone wrong) is one bad request. It must not end the
/// connection: the client would lose every Mini tool for the rest of its session.
#[tokio::test]
async fn stdio_goes_on_after_a_line_that_is_not_utf8() {
    let (_, s) = server();
    let (mut w, server_in) = tokio::io::duplex(64 * 1024);
    let (server_out, client_out) = tokio::io::duplex(64 * 1024);
    let task = tokio::spawn(mini_mcp::serve_io(Arc::new(s), agent(), server_in, server_out, None));
    w.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"\xff\xfe\"}\n").await.unwrap();
    w.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}\n").await.unwrap();

    let mut r = BufReader::new(client_out).lines();
    let mut by_id = HashMap::new();
    for _ in 0..2 {
        let line = r.next_line().await.unwrap().expect("the connection is still open");
        let v: Value = serde_json::from_str(&line).unwrap();
        by_id.insert(v["id"].to_string(), v);
    }
    assert_eq!(by_id["null"]["error"]["code"], -32700);
    assert_eq!(by_id["2"]["result"], json!({}));
    drop(w);
    task.await.unwrap().unwrap();
}

/// A client may write a call and its cancel in one go. Lines are answered side by side, but a cancel must find the call
/// that was written before it, or the call goes on and its approval card stays.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stdio_cancel_right_behind_its_call_is_not_lost() {
    const CALLS: usize = 300;
    let gw = Arc::new(StuckGateway::default());
    let s = Arc::new(McpServer::new(gw.clone()));
    let (mut w, server_in) = tokio::io::duplex(1024 * 1024);
    let (server_out, client_out) = tokio::io::duplex(64 * 1024);
    let task = tokio::spawn(mini_mcp::serve_io(s.clone(), agent(), server_in, server_out, None));
    let both: String = (0..CALLS).map(|i| format!("{}\n{}\n", stuck_call(json!(i)), cancel(json!(i)))).collect();
    w.write_all(both.as_bytes()).await.unwrap();
    w.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":\"last\",\"method\":\"ping\"}\n").await.unwrap();

    let mut r = BufReader::new(client_out).lines();
    let v: Value = serde_json::from_str(&r.next_line().await.unwrap().unwrap()).unwrap();
    assert_eq!(v["id"], "last", "{v}");
    for _ in 0..100 {
        if s.in_flight() == 0 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    assert_eq!(s.in_flight(), 0, "calls that were cancelled still wait");
    drop(w);
    task.await.unwrap().unwrap();
}

/// Mini takes up to 8 MB of input for an action (a whole address book, say). Over HTTP the call must not be cut off at a
/// quarter of that.
#[tokio::test]
async fn http_takes_a_call_as_large_as_an_action_may_be() {
    let app = http_app();
    let text = "x".repeat(7 * 1024 * 1024);
    let (st, _, v) = post(&app, Some("good"), None, None, json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"notes__purge__v1","arguments":{"text":text}}})).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["result"]["structuredContent"]["status"], "pending", "it reached the action");
}

/// A client that hung up without reading the last answer, but keeps its end of the pipe. `mini mcp` must still end, or one
/// is left behind for each session.
#[tokio::test(start_paused = true)]
async fn stdio_ends_when_the_client_hung_up_without_reading() {
    let (_, s) = server();
    let (mut w, server_in) = tokio::io::duplex(64 * 1024);
    let (server_out, _unread) = tokio::io::duplex(16);
    let task = tokio::spawn(mini_mcp::serve_io(Arc::new(s), agent(), server_in, server_out, None));
    w.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}\n").await.unwrap();
    drop(w);
    let ended = tokio::time::timeout(std::time::Duration::from_secs(60), task).await;
    assert!(ended.is_ok(), "mini mcp waits for a reader that is gone");
}
