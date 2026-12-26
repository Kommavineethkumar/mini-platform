//! Finishing lane F3 on a real host (port 0): the toast confused-deputy fix, quiet reads in Activity, the org
//! policy keys the host enforces (`agent.domains`, `agent.stain`), the Dashboard's reads (apps, sessions, org settings, start
//! page), a device that is waiting for approval, and the body limit of capability calls.

use axum::extract::{Path as AxPath, Query};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use futures_util::StreamExt;
use mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, Context, HostEnv, InstalledApp, MiniResult, SideEffect, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

struct Ok200;
impl WorkerExecutor for Ok200 {
    fn run(&self, _a: InstalledApp, action: String, input: Value, _actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({ "ran": action, "input": input })) })
    }
}

/// `storage.kv` stand-in that accepts whatever size it is given (the body limit is the host's, not the provider's).
struct StubKv;
impl Capability for StubKv {
    fn id(&self) -> &'static str {
        "storage.kv"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["set"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::Local
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move { Ok(CapOutput::Json(json!({ "bytes": call.args["value"].as_str().map(str::len) }))) })
    }
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let b = || serde_json::to_vec(&body.clone().unwrap_or(json!({}))).unwrap();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            "DELETE" => a.delete(&url).header("Authorization", &token).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(b()).unwrap(),
            "PATCH" => a.patch(&url).header("Authorization", &token).header("Content-Type", "application/json").send(b()).unwrap(),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(b()).unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

fn pkg(dir: &Path, id: &str, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("worker.js", "export default {};".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .dev(true) // the synthetic Dashboard below uses a dev.mini.* id: a file like that installs only in developer mode, as source `dev`
            .ui_dir(None)
            .worker(Arc::new(Ok200))
            .capability(Arc::new(mini_caps::notify::NotifyCap))
            .capability(Arc::new(StubKv))
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        T { shell: host.shell_token.clone(), host, dir }
    }
    async fn go(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), tok, body).await
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        self.go(m, p, &self.shell, body).await
    }
    async fn cap(&self, tok: &str, cap: &str, op: &str, body: Value) -> (u16, Value) {
        self.go("POST", &format!("/api/v1/cap/{cap}/{op}"), tok, Some(body)).await
    }
    /// A POST with `declared` bytes of body, over the route's limit. The host answers as soon as it has read the limit and closes with the
    /// rest of the upload unread, so a client that writes first and reads after gets a broken pipe more often than not (the flake this
    /// replaces, five runs in twelve). Write on one task, read on another and keep whatever answer arrives.
    async fn refused(&self, path: &str, tok: &str, declared: usize) -> (u16, Value) {
        use std::sync::atomic::{AtomicBool, Ordering};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let s = tokio::net::TcpStream::connect(self.host.addr).await.unwrap();
        let (mut rd, mut wr) = s.into_split();
        let head = format!("POST {path} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {tok}\r\nContent-Type: application/json\r\nContent-Length: {declared}\r\nConnection: close\r\n\r\n", self.host.addr);
        let done = Arc::new(AtomicBool::new(false));
        let done_clone = done.clone();
        let writer = tokio::spawn(async move {
            if wr.write_all(head.as_bytes()).await.is_err() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
            let chunk = vec![b'a'; 64 * 1024];
            let mut left = declared;
            while left > 0 && !done_clone.load(Ordering::SeqCst) {
                let n = left.min(chunk.len());
                if wr.write_all(&chunk[..n]).await.is_err() {
                    return;
                }
                left -= n;
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        });
        let mut raw = Vec::new();
        let mut buf = [0u8; 8192];
        let _ = tokio::time::timeout(Duration::from_secs(30), async {
            loop {
                match rd.read(&mut buf).await {
                    Ok(0) => break,
                    Ok(n) => {
                        raw.extend_from_slice(&buf[..n]);
                        done.store(true, Ordering::SeqCst);
                        if raw.windows(4).any(|w| w == b"\r\n\r\n") && (raw.contains(&b'}') || raw.windows(5).any(|w| w == b"0\r\n\r\n")) {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        })
        .await;
        writer.abort();
        let text = String::from_utf8_lossy(&raw).to_string();
        let status = text.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
        let body = text.split("\r\n\r\n").nth(1).unwrap_or_default();
        // hyper may chunk the body: take what is between the first `{` and the last `}`
        let json = body.find('{').zip(body.rfind('}')).and_then(|(a, b)| serde_json::from_str(&body[a..=b]).ok()).unwrap_or(Value::String(text));
        (status, json)
    }
    async fn install(&self, manifest: Value, grants: &[&str]) -> String {
        let id = manifest["id"].as_str().unwrap().to_string();
        let path = pkg(&self.dir.path().join("pkgs"), &id, &manifest);
        let (st, r) = self.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] != "installed" {
            let (st, r) = self.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": grants }))).await;
            assert_eq!(st, 200, "{r}");
        }
        let (_, tok) = self.sh("POST", &format!("/api/v1/apps/{id}/token"), Some(json!({ "instance": "i1" }))).await;
        tok["token"].as_str().unwrap().to_string()
    }
    async fn events(&self) -> tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>> {
        let url = format!("ws://{}/api/v1/events?token={}", self.host.addr, self.shell);
        let mut ws = tokio_tungstenite::connect_async(url).await.unwrap().0;
        // The host says hello once it has subscribed this stream: what happens after it is not missed.
        assert!(ws.next().await.unwrap().unwrap().to_string().contains("hello"));
        ws
    }
    async fn rows(&self, action: &str) -> Vec<Value> {
        let (_, r) = self.sh("GET", "/api/v1/activity?limit=200", None).await;
        r.as_array().cloned().unwrap_or_default().into_iter().filter(|e| e["kind"] == "action.invoke" && e["action"] == action).collect()
    }
}

async fn next_event<S>(ws: &mut S, kind: &str) -> Value
where
    S: futures_util::Stream<Item = Result<tokio_tungstenite::tungstenite::Message, tokio_tungstenite::tungstenite::Error>> + Unpin,
{
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("timed out waiting for event").unwrap().unwrap();
        if let tokio_tungstenite::tungstenite::Message::Text(t) = msg {
            let v: Value = serde_json::from_str(t.as_str()).unwrap();
            if v["type"] == kind {
                return v;
            }
        }
    }
}

fn app(id: &str, name: &str, actions: Value, caps: Value) -> Value {
    json!({
        "schema": "mini.app/v1", "id": id, "name": name, "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": actions, "capabilities": caps
    })
}

// ---------------------------------------------------------------- toast: no confused deputy

fn notes_actions() -> Value {
    json!([
        {"id": "notes.restore.v1", "title": "Restore a note", "sideEffect": "local", "handler": "worker", "input": {"type": "object", "properties": {"id": {"type": "string"}}}},
        {"id": "notes.list.v1", "title": "List notes", "sideEffect": "none", "handler": "worker"}
    ])
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_toast_can_only_undo_an_action_of_the_app_that_shows_it() {
    let t = T::start().await;
    let notes = t.install(app("dev.test.notes", "Notes", notes_actions(), json!([{"id": "notify", "reason": "Tell you"}])), &[]).await;
    // The victim: an action of another app that the person could run, but that Notes has no business running.
    t.install(app("dev.test.files", "Files", json!([{"id": "files.wipe.v1", "title": "Wipe", "sideEffect": "destructive", "handler": "worker"}]), json!([])), &[]).await;
    // A manifest that tries to widen the list through its own constraints.
    let sly = t
        .install(app("dev.test.sly", "Sly", json!([]), json!([{"id": "notify", "reason": "Tell you", "ownActions": ["files.wipe.v1"]}])), &[])
        .await;
    let mut ws = t.events().await;

    let (st, r) = t.cap(&notes, "notify", "toast", json!({"text": "Deleted a note", "action": "Undo", "undo": {"action": "files.wipe.v1"}})).await;
    assert_eq!(st, 403, "another app's action must be refused: {r}");
    assert_eq!(r["error"]["detail"]["reason"], "undo_action_not_own", "{r}");
    let (st, r) = t.cap(&sly, "notify", "toast", json!({"text": "Hi", "action": "Undo", "undo": {"action": "files.wipe.v1"}})).await;
    assert_eq!(st, 403, "the manifest cannot grant itself other apps' actions: {r}");
    let (st, r) = t.cap(&notes, "notify", "toast", json!({"text": "Hi", "action": "Undo", "undo": {"action": "notes.nope.v1"}})).await;
    assert_eq!(st, 403, "an action that does not exist is not the app's own either: {r}");

    // Its own action is fine, and the event the shell shows carries it.
    let (st, r) = t.cap(&notes, "notify", "toast", json!({"text": "Deleted a note", "action": "Undo", "undo": {"action": "notes.restore.v1", "input": {"id": "n1"}}})).await;
    assert_eq!(st, 200, "{r}");
    let ev = next_event(&mut ws, "toast").await;
    assert_eq!(ev["undo"], json!({"action": "notes.restore.v1", "input": {"id": "n1"}}), "only the allowed toast was shown: {ev}");

    // The click is the shell invoking that action as the person, through the normal dispatcher: a deny rule still wins.
    let (st, r) = t.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "user", "actionPattern": "notes.restore.v1", "where": "*", "decision": "deny"}))).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "notes.restore.v1", "input": {"id": "n1"}}))).await;
    assert!(st == 403 && r["status"] == "denied", "rules apply to the undo click as to any call by the person: {st} {r}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- activity noise

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_apps_own_reads_do_not_fill_the_activity_log() {
    let t = T::start().await;
    let notes = t.install(app("dev.test.notes", "Notes", notes_actions(), json!([])), &[]).await;
    let other = t.install(app("dev.test.other", "Other", json!([]), json!([{"id": "actions.invoke", "reason": "Use Notes"}])), &["actions.invoke"]).await;

    for _ in 0..3 {
        let (st, r) = t.go("POST", "/api/v1/actions/invoke", &notes, Some(json!({"action": "notes.list.v1", "input": {}}))).await;
        assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    }
    assert!(t.rows("notes.list.v1").await.is_empty(), "refreshing a view must not write a row per read");
    // Writes by the app, reads by someone else, and the person's own calls are all still recorded.
    t.go("POST", "/api/v1/actions/invoke", &notes, Some(json!({"action": "notes.restore.v1", "input": {"id": "n1"}}))).await;
    assert_eq!(t.rows("notes.restore.v1").await.len(), 1);
    t.go("POST", "/api/v1/actions/invoke", &other, Some(json!({"action": "notes.list.v1", "input": {}}))).await;
    t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "notes.list.v1", "input": {}}))).await;
    assert_eq!(t.rows("notes.list.v1").await.len(), 2, "another app's read and the person's read are logged");
    // CR KI3: the same app reading the same action again in the same place, minutes apart or not, is one row per window;
    // the person's own reads are each recorded.
    for _ in 0..3 {
        let (st, r) = t.go("POST", "/api/v1/actions/invoke", &other, Some(json!({"action": "notes.list.v1", "input": {}}))).await;
        assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    }
    assert_eq!(t.rows("notes.list.v1").await.len(), 2, "another app's repeated reads make one row");
    t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "notes.list.v1", "input": {}}))).await;
    assert_eq!(t.rows("notes.list.v1").await.len(), 3);
    // A write by the other app is always recorded.
    t.go("POST", "/api/v1/actions/invoke", &other, Some(json!({"action": "notes.restore.v1", "input": {"id": "n1"}}))).await;
    assert_eq!(t.rows("notes.restore.v1").await.len(), 2);
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn listing_what_a_widget_can_show_is_not_something_the_person_did() {
    let t = T::start().await;
    let mut lists = app("dev.test.lists", "Lists", json!([
        {"id": "lists.widget.v1", "title": "Lists widget", "sideEffect": "none", "handler": "worker"},
        {"id": "lists.widget.choices.v1", "title": "Lists a widget can show", "sideEffect": "none", "handler": "worker"},
        {"id": "lists.all.v1", "title": "All lists", "sideEffect": "none", "handler": "worker"}
    ]), json!([]));
    lists["widgets"] = json!([{"id": "one", "title": "One list", "action": "lists.widget.v1", "options": [
        {"id": "list", "label": "List", "kind": "choice", "choices": [{"value": "", "label": "Every list"}], "from": "lists.widget.choices.v1"}
    ]}]);
    t.install(lists, &[]).await;
    // The sheet asks when it opens and after each change; none of it is a press.
    for _ in 0..3 {
        let (st, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "lists.widget.choices.v1", "input": {}}))).await;
        assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    }
    assert!(t.rows("lists.widget.choices.v1").await.is_empty(), "choosing what a widget shows must not fill the log");
    // The same action used for anything else is: with more than the widget's settings, or from the command line.
    t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "lists.widget.choices.v1", "input": {"list": "a"}}))).await;
    assert!(t.rows("lists.widget.choices.v1").await.is_empty());
    t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "lists.widget.choices.v1", "input": {"export": "all"}}))).await;
    assert_eq!(t.rows("lists.widget.choices.v1").await.len(), 1, "an app must not hide an action by calling it a list of choices");
    let cli = t.host.cli_token.clone();
    let (st, r) = t.go("POST", "/api/v1/actions/invoke", &cli, Some(json!({"action": "lists.widget.choices.v1", "input": {}}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    assert_eq!(t.rows("lists.widget.choices.v1").await.len(), 2, "what a script on the command line reads is recorded");
    // The app's other reads by the person are recorded as before.
    t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "lists.all.v1", "input": {}}))).await;
    assert_eq!(t.rows("lists.all.v1").await.len(), 1);
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- fake portal

#[derive(Default)]
struct PortalState {
    policy: Mutex<Value>,
    /// `{appId: values}` served by `orgs/{org}/apps/{app}/config`.
    config: Mutex<HashMap<String, Value>>,
    pending: Mutex<bool>,
    /// Requests the host routed to the org's admins (`POST orgs/{org}/agent-requests` bodies).
    routed: Mutex<Vec<Value>>,
    /// What the admins said (`allowed`, `denied`); empty is still pending.
    admins_say: Mutex<String>,
}

fn pol(json: Value) -> Value {
    json!({"version": 1, "publishedAt": 1, "publishedBy": {"id": "u0", "name": "Admin", "email": null}, "json": json})
}

fn device_pending_response() -> axum::response::Response {
    (StatusCode::FORBIDDEN, Json(json!({"error": {"code": "forbidden", "message": "This device is waiting for an administrator to approve it.", "detail": {"code": "device_pending", "reason": "device_pending", "deviceId": "dev_1"}}}))).into_response()
}

async fn fake_portal(state: Arc<PortalState>) -> (String, tokio::sync::oneshot::Sender<()>) {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_e", "name": "Engineering", "role": "member", "projects": []}]}]
    });
    let (s0, s1, s2, s3, s4, s5) = (state.clone(), state.clone(), state.clone(), state.clone(), state.clone(), state.clone());
    let app = Router::new()
        .route("/portal/v1/auth/login", axum::routing::post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(move || { let (me, s) = (me.clone(), s0.clone()); async move {
            if *s.pending.lock().unwrap() {
                return device_pending_response();
            }
            Json(me).into_response()
        }}))
        .route("/portal/v1/orgs/{org}/policy", get(move |AxPath(_org): AxPath<String>| { let s = s1.clone(); async move {
            if *s.pending.lock().unwrap() {
                return device_pending_response();
            }
            Json(json!({"orgId": "org_1", "policies": s.policy.lock().unwrap().clone()})).into_response()
        }}))
        .route("/portal/v1/orgs/{org}/apps/{app}/config", get(move |AxPath((_org, app)): AxPath<(String, String)>, Query(q): Query<HashMap<String, String>>| { let s = s2.clone(); async move {
            match s.config.lock().unwrap().get(&app) {
                Some(v) => Json(json!({"appId": app, "orgId": "org_1", "level": if q.contains_key("project") { "project" } else { "workspace" }, "values": v, "sources": {"layout": "org"}, "layers": {}, "can": {}})).into_response(),
                None => (StatusCode::NOT_FOUND, Json(json!({"error": {"code": "not_found", "message": "No settings."}}))).into_response(),
            }
        }}))
        .route("/portal/v1/orgs/{org}/skills", get(move |AxPath(_org): AxPath<String>| { let s = s3.clone(); async move {
            if *s.pending.lock().unwrap() {
                return device_pending_response();
            }
            Json(json!({"skills": []})).into_response()
        }}))
        .route("/portal/v1/orgs/{org}/agent-requests", axum::routing::post(move |AxPath(_org): AxPath<String>, Json(b): Json<Value>| { let s = s4.clone(); async move {
            let mut routed = s.routed.lock().unwrap();
            routed.push(b);
            Json(json!({"request": {"id": format!("areq_{}", routed.len()), "status": "pending"}}))
        }}))
        .route("/portal/v1/agent-requests/{id}", get(move |AxPath(id): AxPath<String>| { let s = s5.clone(); async move {
            let said = s.admins_say.lock().unwrap().clone();
            Json(json!({"request": {"id": id, "status": if said.is_empty() { "pending".to_string() } else { said }}}))
        }}))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|| async { Json(json!({"items": []})) }))
        .route("/portal/v1/catalog", get(|| async { Json(json!([])) }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move { axum::serve(listener, app).with_graceful_shutdown(async { let _ = rx.await; }).await.unwrap() });
    (format!("http://{addr}"), tx)
}

/// Connects the fake portal and switches to the org workspace. Returns the account id.
async fn join_org(t: &T, portal_url: &str) -> String {
    let (st, acct) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "right"}))).await;
    assert_eq!(st, 200, "{acct}");
    let id = acct["id"].as_str().unwrap().to_string();
    let (st, r) = t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": id, "org": "org_1", "workspace": format!("{id}/ws_e")}))).await;
    assert_eq!(st, 200, "{r}");
    id
}

fn shop() -> Value {
    app(
        "dev.test.shop",
        "Shop",
        json!([{"id": "shop.visit.v1", "title": "Visit", "sideEffect": "local", "handler": "worker", "input": {"type": "object", "properties": {"url": {"type": "string"}}}},
               {"id": "shop.note.v1", "title": "Note", "sideEffect": "local", "handler": "worker", "input": {"type": "object", "properties": {"text": {"type": "string"}}}}]),
        json!([]),
    )
}

fn agent_app() -> Value {
    app("dev.test.agent", "Agent", json!([]), json!([{"id": "actions.invoke", "as": "agent", "reason": "Run tasks"}]))
}

// ---------------------------------------------------------------- agent.domains

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn agent_domains_limit_where_an_agent_may_act_in_the_org_only() {
    let t = T::start().await;
    let state = Arc::new(PortalState::default());
    *state.policy.lock().unwrap() = json!({"agent": pol(json!({"domains": ["shop.example", "*.docs.example", "https://bank.example/", "odd.example:8443"]}))});
    let (portal_url, stop) = fake_portal(state).await;
    let agent = t.install(agent_app(), &["actions.invoke"]).await;
    t.install(shop(), &[]).await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "full"}))).await;
    let visit = |agent: &str, url: &'static str| {
        let (t, agent) = (&t, agent.to_string());
        async move { t.cap(&agent, "actions.invoke", "invoke", json!({"action": "shop.visit.v1", "input": {"url": url}, "task": "run_1"})).await.1 }
    };

    // Outside an org nothing is enforced.
    assert_eq!(visit(&agent, "https://evil.example/x").await["status"], "ok");

    join_org(&t, &portal_url).await;
    assert_eq!(visit(&agent, "https://evil.example/x").await["status"], "ok", "the old view is still local");
    let (st, org_view) = t.sh("POST", "/api/v1/apps/dev.test.agent/token", Some(json!({ "instance": "org-view" }))).await;
    assert_eq!(st, 200, "{org_view}");
    let agent = org_view["token"].as_str().unwrap();
    let (_, p) = t.sh("GET", "/api/v1/policy?context=current", None).await;
    assert_eq!(p["enforcement"]["agent.domains"], "host");
    assert_eq!(p["unread"], json!({"agent.domains": ["odd.example:8443"]}), "whoever looks at the policy learns what does nothing");
    assert_eq!(visit(agent, "https://bank.example/").await["status"], "ok", "an entry written as a whole address");
    let r = visit(agent, "http://bank.example/").await;
    assert_eq!(r["status"], "denied", "and only over https: {r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("only as https://bank.example"), "{r}");
    assert_eq!(visit(agent, "https://odd.example:8443/").await["status"], "denied", "an entry that is not understood allows nothing");
    assert_eq!(visit(agent, "https://evil.example\\@shop.example/").await["status"], "denied", "the address goes where a browser would go");
    assert_eq!(visit(agent, "https://shop.example/cart").await["status"], "ok", "a listed site");
    assert_eq!(visit(agent, "https://a.docs.example/x").await["status"], "ok", "a subdomain of a wildcard entry");
    let r = visit(agent, "https://evil.example/x").await;
    assert_eq!(r["status"], "denied", "{r}");
    assert_eq!(r["error"]["code"], "denied_by_rule");
    assert_eq!(r["error"]["detail"], json!({"policy": "agent.domains", "site": "evil.example"}), "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("evil.example"), "the message names the site: {r}");
    assert_eq!(visit(agent, "https://www.shop.example/").await["status"], "denied", "a plain entry is that host only");
    // An action with no site in its input is not a web action: the list does not apply.
    let r = t.cap(agent, "actions.invoke", "invoke", json!({"action": "shop.note.v1", "input": {"text": "hi"}, "task": "run_1"})).await.1;
    assert_eq!(r["status"], "ok", "{r}");
    // The person is not an agent.
    let (st, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "shop.visit.v1", "input": {"url": "https://evil.example/x"}}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    let _ = stop.send(());
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- agent.stain

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn agent_stain_blocks_or_routes_text_from_a_web_page_in_the_org() {
    let t = T::start().await;
    let state = Arc::new(PortalState::default());
    *state.policy.lock().unwrap() = json!({"agent": pol(json!({}))});
    let (portal_url, stop) = fake_portal(state.clone()).await;
    t.install(agent_app(), &["actions.invoke"]).await;
    t.install(shop(), &[]).await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "full"}))).await;
    join_org(&t, &portal_url).await;
    let (st, tok) = t.sh("POST", "/api/v1/apps/dev.test.agent/token", Some(json!({ "instance": "org-view" }))).await;
    assert_eq!(st, 200, "{tok}");
    let agent = tok["token"].as_str().unwrap().to_string();
    let stain = json!({"from": ["web.example"], "to": "shop.example", "washed": {"count": 1, "of": 2}, "vouched": {"count": 1, "of": 2}});
    let note = |text: &str, stained: bool| {
        let (t, agent) = (&t, agent.clone());
        let mut body = json!({"action": "shop.note.v1", "input": {"text": text}, "task": "run_1"});
        if stained {
            body["stain"] = stain.clone();
        }
        async move { t.cap(&agent, "actions.invoke", "invoke", body).await.1 }
    };
    let set = |agent_policy: Value| {
        let (t, state) = (&t, state.clone());
        async move {
            *state.policy.lock().unwrap() = json!({"agent": pol(agent_policy)});
            let (st, p) = t.sh("POST", "/api/v1/policy/refresh", None).await;
            assert_eq!(st, 200, "{p}");
        }
    };
    let request = |id: String| {
        let t = &t;
        async move { t.sh("GET", &format!("/api/v1/requests/{id}"), None).await.1 }
    };
    let offers = |r: &Value| r["detail"]["card"]["offers"].as_array().unwrap().iter().map(|o| o["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let vouches = || async { t.sh("GET", "/api/v1/trust", None).await.1["lines"].as_array().unwrap().iter().filter_map(|l| l["id"].as_str().map(String::from)).collect::<Vec<_>>() };

    // No key: today's card, the person decides, and their once leaves a vouch record.
    assert_eq!(note("plain", false).await["status"], "ok");
    let r = note("member 1", true).await;
    assert_eq!(r["status"], "pending", "{r}");
    let id = r["request"].as_str().unwrap().to_string();
    let req = request(id.clone()).await;
    assert_eq!(req["routedTo"], "user", "{req}");
    assert_eq!(offers(&req), ["deny", "once"], "{req}");
    let (st, r) = t.sh("POST", &format!("/api/v1/requests/{id}/decide"), Some(json!({"decision": "allow_once"}))).await;
    assert_eq!(st, 200, "{r}");
    assert!(vouches().await.contains(&format!("vouch:{id}")), "the person's own once is recorded");

    // "member" is the same.
    set(json!({"stain": "member"})).await;
    let req = request(note("member 2", true).await["request"].as_str().unwrap().to_string()).await;
    assert_eq!(req["routedTo"], "user", "{req}");
    assert_eq!(offers(&req), ["deny", "once"], "{req}");

    // "blocked": the stained call is refused, the same call unstained still runs.
    set(json!({"stain": "blocked"})).await;
    let (_, p) = t.sh("GET", "/api/v1/policy?context=current", None).await;
    assert_eq!(p["enforcement"]["agent.stain"], "host", "{p}");
    let r = note("blocked", true).await;
    assert_eq!(r["status"], "denied", "{r}");
    assert_eq!(r["error"]["code"], "denied_by_rule", "{r}");
    assert_eq!(r["error"]["detail"], json!({"policy": "agent.stain"}), "{r}");
    assert_eq!(r["error"]["message"], "Your organisation's policy doesn't let the agent send text from a web page.");
    assert_eq!(note("blocked", false).await["status"], "ok", "only the stained call is refused");
    // The person's own call is never limited by the agent rules.
    let (st, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "shop.note.v1", "input": {"text": "mine"}, "stain": stain}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    // Blocked wins over a high-risk route.
    set(json!({"stain": "blocked", "highRisk": [{"action": "shop.note", "decision": "admin"}]})).await;
    assert_eq!(note("both", true).await["error"]["detail"], json!({"policy": "agent.stain"}));

    // "admin": routed to the org's approvers, with only Allow once and Don't allow; the person cannot decide it here.
    set(json!({"stain": "admin"})).await;
    assert_eq!(note("admin", false).await["status"], "ok", "an unstained call is not routed");
    let r = note("admin", true).await;
    assert_eq!(r["status"], "pending", "{r}");
    let id = r["request"].as_str().unwrap().to_string();
    let req = request(id.clone()).await;
    assert_eq!(req["routedTo"], "org:org_1", "{req}");
    assert_eq!(offers(&req), ["deny", "once"], "{req}");
    assert_eq!(req["detail"]["policy"], json!({"policy": "agent.stain", "routeTo": "approvers", "slaMinutes": 30}), "{req}");
    let (st, r) = t.sh("POST", &format!("/api/v1/requests/{id}/decide"), Some(json!({"decision": "allow_once"}))).await;
    assert_eq!(st, 403, "an admin decides a routed request: {r}");
    // The admins allow it: the org's once covers the call, and it leaves no vouch record (only the person vouches).
    *state.admins_say.lock().unwrap() = "allowed".into();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
    loop {
        let req = request(id.clone()).await;
        if req["status"] == "allowed" {
            assert_eq!(req["decidedBy"], "org:org_1", "{req}");
            break;
        }
        assert!(tokio::time::Instant::now() < deadline, "the admins' yes reaches the host: {req}");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    {
        let routed = state.routed.lock().unwrap();
        let sent = routed.last().expect("sent to the portal");
        assert_eq!(sent["routedToRole"], "approver", "{sent}");
        assert_eq!(sent["detail"]["policy"]["policy"], "agent.stain", "{sent}");
    }
    assert_eq!(note("admin", true).await["status"], "ok", "the admins' once covers the call");
    assert!(!vouches().await.contains(&format!("vouch:{id}")), "an admin's yes is not a vouch or a wash");
    *state.admins_say.lock().unwrap() = String::new();
    // A route a high-risk rule chose stays.
    set(json!({"stain": "admin", "highRisk": [{"action": "shop.note", "decision": "admin", "routeTo": "admins", "slaMinutes": 15}]})).await;
    let req = request(note("both admin", true).await["request"].as_str().unwrap().to_string()).await;
    assert_eq!(req["detail"]["policy"]["policy"], "agent.highRisk", "{req}");
    assert_eq!(offers(&req), ["deny", "once"], "{req}");

    // The longer form, as the Portal saves it: the route and the wait come from the rule. The rule keeps the number it was
    // given; the request is held between 10 minutes and 24 hours whatever it says (the Portal's editor offers that range).
    for (sla, held_minutes) in [(45_i64, 45_i64), (5, 10), (10_080, 1_440)] {
        set(json!({"stain": {"decision": "admin", "routeTo": "admins", "slaMinutes": sla}})).await;
        let sent_before = state.routed.lock().unwrap().len();
        let r = note(&format!("admins in {sla}"), true).await;
        assert_eq!(r["status"], "pending", "{r}");
        let req = request(r["request"].as_str().unwrap().to_string()).await;
        assert_eq!(req["routedTo"], "org:org_1", "{req}");
        assert_eq!(req["detail"]["policy"], json!({"policy": "agent.stain", "routeTo": "admins", "slaMinutes": sla}), "{req}");
        assert_eq!(req["expiresAt"].as_i64().unwrap() - req["createdAt"].as_i64().unwrap(), held_minutes * 60_000, "an SLA of {sla} is held {held_minutes} minutes: {req}");
        let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
        loop {
            if let Some(sent) = state.routed.lock().unwrap().get(sent_before) {
                assert_eq!(sent["routedToRole"], "admin", "{sent}");
                assert_eq!(sent["detail"]["policy"]["slaMinutes"], sla, "{sent}");
                break;
            }
            assert!(tokio::time::Instant::now() < deadline, "the request reaches the portal");
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    // Outside the org nothing applies.
    set(json!({"stain": "blocked"})).await;
    let local = t.sh("GET", "/api/v1/contexts", None).await.1["local"][0]["id"].as_str().unwrap().to_string();
    let (st, r) = t.sh("PUT", "/api/v1/contexts/active", Some(json!({"workspace": local}))).await;
    assert_eq!(st, 200, "{r}");
    let (_, tok) = t.sh("POST", "/api/v1/apps/dev.test.agent/token", Some(json!({ "instance": "local-view" }))).await;
    let local_agent = tok["token"].as_str().unwrap().to_string();
    let r = t.cap(&local_agent, "actions.invoke", "invoke", json!({"action": "shop.note.v1", "input": {"text": "local"}, "task": "run_1", "stain": stain})).await.1;
    let req = request(r["request"].as_str().unwrap_or_else(|| panic!("asks the person: {r}")).to_string()).await;
    assert_eq!(req["routedTo"], "user", "{req}");
    let _ = stop.send(());
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- reads for the Dashboard

fn dashboard_app(caps: Value) -> Value {
    app("dev.mini.dashboard", "Dashboard", json!([]), caps)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn apps_with_a_grant_read_a_short_overview_and_others_do_not() {
    let t = T::start().await;
    let dash = t.install(dashboard_app(json!([{"id": "actions.invoke", "reason": "Read widgets"}, {"id": "activity.read", "reason": "Recent activity"}])), &["actions.invoke", "activity.read"]).await;
    let plain = t.install(app("dev.test.plain", "Plain", json!([]), json!([])), &[]).await;
    t.install(shop(), &[]).await;

    let (st, apps) = t.go("GET", "/api/v1/apps?context=current", &dash, None).await;
    assert_eq!(st, 200, "{apps}");
    let shop_row = apps.as_array().unwrap().iter().find(|a| a["id"] == "dev.test.shop").expect("listed");
    assert_eq!(shop_row["name"], "Shop");
    assert!(shop_row.get("manifest").is_none() && shop_row.get("sha256").is_none(), "an app gets a short row, not another app's manifest: {shop_row}");
    assert_eq!(t.go("GET", "/api/v1/apps?context=current", &plain, None).await.0, 403, "no grant, no overview");
    assert_eq!(t.go("GET", "/api/v1/sessions?context=current", &plain, None).await.0, 403);
    let (st, s) = t.go("GET", "/api/v1/sessions?context=current", &dash, None).await;
    assert_eq!((st, s.is_array()), (200, true), "{s}");
    // The full list (manifests) stays with the shell.
    let (_, full) = t.sh("GET", "/api/v1/apps?context=current", None).await;
    assert!(full.as_array().unwrap()[0].get("manifest").is_some());

    // "Needs you": an app with activity.read sees waiting requests as summaries and cannot decide them.
    let agent = t.install(agent_app(), &["actions.invoke"]).await;
    let (_, r) = t.cap(&agent, "actions.invoke", "invoke", json!({"action": "shop.note.v1", "input": {"text": "x"}, "task": "run_9"})).await;
    assert_eq!(r["status"], "pending", "ask mode asks first: {r}");
    let (st, list) = t.go("GET", "/api/v1/requests?status=pending&limit=20", &dash, None).await;
    assert_eq!(st, 200, "{list}");
    let row = &list.as_array().unwrap()[0];
    assert_eq!(row["id"], r["request"]);
    assert!(row.get("detail").is_none() && row["actor"] == json!({"kind": "agent"}), "summaries only: {row}");
    let (st, _) = t.go("POST", &format!("/api/v1/requests/{}/decide", r["request"].as_str().unwrap()), &dash, Some(json!({"decision": "allow_once"}))).await;
    assert_eq!(st, 403, "the Dashboard opens Requests, it never decides");
    assert_eq!(t.go("GET", "/api/v1/requests?status=pending", &plain, None).await.0, 403);
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_reads_its_own_org_settings_and_the_start_page_follows_the_org() {
    let t = T::start().await;
    let state = Arc::new(PortalState::default());
    *state.policy.lock().unwrap() = json!({"dashboard": pol(json!({"startPage": "dashboard", "inlineApprovals": "off"}))});
    state.config.lock().unwrap().insert("dev.mini.dashboard".into(), json!({"layout": {"items": [{"widget": "builtin:needs-you", "size": "l"}]}}));
    let (portal_url, stop) = fake_portal(state.clone()).await;
    let plain = t.install(app("dev.test.plain", "Plain", json!([]), json!([])), &[]).await;

    // A fresh profile with no Dashboard opens nothing extra; with it, the Dashboard.
    let (_, cs) = t.sh("GET", "/api/v1/settings/core", None).await;
    assert_eq!((cs["general.startPage"].as_str(), cs["general.startPageLocked"].as_bool()), (Some("home"), Some(false)), "{cs}");
    let dash = t.install(dashboard_app(json!([{"id": "actions.invoke", "reason": "Read widgets"}])), &["actions.invoke"]).await;
    let (_, cs) = t.sh("GET", "/api/v1/settings/core", None).await;
    assert_eq!(cs["general.startPage"], "app:dev.mini.dashboard", "a fresh profile lands on the Dashboard (CR DB4): {cs}");
    t.sh("PUT", "/api/v1/settings/core", Some(json!({"general.startPage": "library"}))).await;
    let (_, cs) = t.sh("GET", "/api/v1/settings/core", None).await;
    assert_eq!(cs["general.startPage"], "library", "the person's choice is kept");

    // No org: org settings are empty.
    let (st, c) = t.go("GET", "/api/v1/apps/dev.mini.dashboard/org-config?context=current", &dash, None).await;
    assert_eq!((st, &c["values"]), (200, &json!({})), "{c}");

    join_org(&t, &portal_url).await;
    let (st, c) = t.go("GET", "/api/v1/apps/dev.mini.dashboard/org-config?context=current", &dash, None).await;
    assert_eq!(st, 200, "{c}");
    assert_eq!(c["values"]["layout"]["items"][0]["widget"], "builtin:needs-you");
    assert_eq!((c["orgId"].as_str(), c["stale"].as_bool()), (Some("org_1"), Some(false)));
    assert_eq!(t.go("GET", "/api/v1/apps/dev.mini.dashboard/org-config", &plain, None).await.0, 403, "an app reads only its own");
    assert_eq!(t.go("GET", "/api/v1/apps/dev.mini.dashboard/org-config", &t.shell, None).await.0, 200);
    // An app the portal has no settings for gets an empty answer, not an error.
    t.install(shop(), &[]).await;
    let (st, c) = t.sh("GET", "/api/v1/apps/dev.test.shop/org-config?context=current", None).await;
    assert_eq!((st, &c["values"]), (200, &json!({})), "{c}");

    // The org fixes where Mini opens: the Dashboard, locked; the person's own saved choice is not overwritten.
    let (_, cs) = t.sh("GET", "/api/v1/settings/core", None).await;
    assert_eq!((cs["general.startPage"].as_str(), cs["general.startPageLocked"].as_bool()), (Some("app:dev.mini.dashboard"), Some(true)), "{cs}");
    let (st, r) = t.sh("PUT", "/api/v1/settings/core", Some(json!({"general.startPage": "library"}))).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["detail"]["policy"], "dashboard.startPage");
    let (st, _) = t.sh("PUT", "/api/v1/settings/core", Some(json!({"general.startPage": "app:dev.mini.dashboard", "general.startPageLocked": true, "theme": "dark"}))).await;
    assert_eq!(st, 200, "saving back what was read is not an attempt to change it");

    // The portal goes away: the last good answer is served as stale.
    let _ = stop.send(());
    tokio::time::sleep(Duration::from_millis(200)).await;
    let (_, c) = t.go("GET", "/api/v1/apps/dev.mini.dashboard/org-config?context=current", &dash, None).await;
    assert_eq!((c["stale"].as_bool(), c["values"]["layout"]["items"][0]["widget"].as_str()), (Some(true), Some("builtin:needs-you")), "{c}");

    // Back in a local workspace the person's own choice returns (and the lock is gone).
    let local = t.sh("GET", "/api/v1/contexts", None).await.1["local"][0]["id"].as_str().unwrap().to_string();
    t.sh("PUT", "/api/v1/contexts/active", Some(json!({"workspace": local}))).await;
    let (_, cs) = t.sh("GET", "/api/v1/settings/core", None).await;
    assert_eq!((cs["general.startPage"].as_str(), cs["general.startPageLocked"].as_bool()), (Some("library"), Some(false)), "{cs}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- a device waiting for approval

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_device_waiting_for_approval_is_not_reported_as_an_error() {
    let t = T::start().await;
    let state = Arc::new(PortalState::default());
    *state.pending.lock().unwrap() = true;
    let (portal_url, stop) = fake_portal(state.clone()).await;
    let mut ws = t.events().await;
    let (st, acct) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "right"}))).await;
    assert_eq!(st, 200, "the sign-in itself works: {acct}");
    assert_eq!(acct["status"], "pending_approval", "{acct}");
    let ev = next_event(&mut ws, "portal.status").await;
    assert_eq!(ev["status"], "pending_approval", "{ev}");
    let (_, list) = t.sh("GET", "/api/v1/accounts", None).await;
    assert_eq!(list.as_array().unwrap()[0]["status"], "pending_approval", "{list}");

    // The administrator approves the device: the next refresh brings the account back.
    *state.pending.lock().unwrap() = false;
    let id = acct["id"].as_str().unwrap();
    let (st, _) = t.sh("POST", &format!("/api/v1/accounts/{id}/refresh"), None).await;
    assert_eq!(st, 200);
    let (_, list) = t.sh("GET", "/api/v1/accounts", None).await;
    assert_eq!(list.as_array().unwrap()[0]["status"], "online", "{list}");
    let _ = stop.send(());
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- body limit

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn capability_calls_accept_bodies_beyond_2_mb() {
    let t = T::start().await;
    let tok = t.install(app("dev.test.big", "Big", json!([]), json!([{"id": "storage.kv", "reason": "Keep data"}])), &[]).await;
    // About 3.5 MB: a 25 MB clip is 34 MB of base64, and a minute of audio is already past the old 2 MB limit.
    let (st, r) = t.cap(&tok, "storage.kv", "set", json!({"key": "k", "value": "a".repeat(3_500_000)})).await;
    assert_eq!((st, r["bytes"].as_u64()), (200, Some(3_500_000)), "{r}");
    // Past the ceiling it is still refused, with the contract's error.
    let (st, r) = t.refused("/api/v1/cap/storage.kv/set", &tok, 37 * 1024 * 1024).await;
    assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{r}");
    // Other routes keep the small default.
    let shell = t.shell.clone();
    let (st, r) = t.refused("/api/v1/actions/invoke", &shell, 3_000_000).await;
    assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{r}");
    t.host.stop().await.unwrap();
}

#[allow(dead_code)]
fn _unused(_: PathBuf) {}

// ---------------------------------------------------------------- the live entries that are up (CONTRACT § 3.11 "What is up now")

/// What a window that was reloaded reads: the entry as it stands, also when nobody listened. The buttons carry what runs as the person,
/// so nobody but the shell reads it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_shell_that_starts_reads_what_is_up_and_nobody_else_does() {
    let t = T::start().await;
    let caps = || json!([{"id": "notify", "reason": "Show a timer"}]);
    let timer = t.install(app("dev.test.timer", "Timer", notes_actions(), caps()), &[]).await;
    let other = t.install(app("dev.test.othertimer", "Other", json!([]), caps()), &[]).await;
    let up = || async { t.sh("GET", "/api/v1/island/activities", None).await };
    let (st, r) = up().await;
    assert_eq!((st, &r["v"], &r["activities"]), (200, &json!(1), &json!([])), "{r}");
    assert!(r["since"].as_i64().unwrap() > 0);

    let action = json!([{"id": "back", "label": "Restore", "action": "notes.restore.v1", "input": {"id": "n1"}}]);
    let (st, r) = t.cap(&timer, "notify", "activity", json!({"op": "start", "id": "block", "kind": "timer", "title": "Focus", "actions": action})).await;
    assert_eq!(st, 200, "{r}");
    let mut ws = t.events().await;
    let (st, _) = t.cap(&timer, "notify", "activity", json!({"op": "update", "id": "block", "title": "Focus is paused"})).await;
    assert_eq!(st, 200);
    let (st, _) = t.cap(&timer, "notify", "activity", json!({"op": "start", "id": "bad", "kind": "timer", "title": "X", "actions": [{"id": "x", "label": "X", "action": "files.wipe.v1"}]})).await;
    assert_eq!(st, 403);
    let (st, _) = t.cap(&other, "notify", "activity", json!({"op": "start", "id": "block", "kind": "timer", "title": "Mine"})).await;
    assert_eq!(st, 200);
    let (_, r) = up().await;
    let list = r["activities"].as_array().unwrap();
    assert_eq!(list.len(), 2, "a refused start is not kept: {r}");
    assert_eq!((&list[0]["appId"], &list[0]["activity"]["title"], &list[0]["activity"]["actions"]), (&json!("dev.test.timer"), &json!("Focus is paused"), &action));

    // The time the shell knows an entry by is the one its start event carries.
    let ev = loop {
        let ev = next_event(&mut ws, "island.activity").await;
        if ev["op"] == "start" {
            break ev;
        }
    };
    assert_eq!((&ev["appId"], &ev["at"]), (&json!("dev.test.othertimer"), &list[1]["at"]));

    for (who, token) in [("the app itself", timer.as_str()), ("another app", other.as_str()), ("the command line", t.host.cli_token.as_str())] {
        let (st, r) = t.go("GET", "/api/v1/island/activities", token, None).await;
        assert_eq!(st, 403, "{who}: {r}");
        let (st, r) = t.go("DELETE", "/api/v1/island/activities/ended", token, None).await;
        assert_eq!(st, 403, "{who}: {r}");
    }
    let (st, _) = t.go("GET", "/api/v1/island/activities", "nobody", None).await;
    assert_eq!(st, 401);

    // What ended lately is listed with its last words, until the person clears it, which the other windows hear.
    let (st, _) = t.cap(&other, "notify", "activity", json!({"op": "end", "id": "block", "final": {"title": "Mine is over"}, "dismissAfterMs": 1})).await;
    assert_eq!(st, 200);
    let (_, r) = up().await;
    assert_eq!((&r["ended"][0]["title"], &r["ended"][0]["how"], &r["ended"][0]["appId"]), (&json!("Mine is over"), &json!("done"), &json!("dev.test.othertimer")), "{r}");
    let (st, _) = t.sh("DELETE", "/api/v1/island/activities/ended", None).await;
    assert_eq!(st, 200);
    next_event(&mut ws, "island.ended").await;
    assert_eq!(up().await.1["ended"], json!([]));
    let (st, _) = t.cap(&other, "notify", "activity", json!({"op": "start", "id": "block", "kind": "timer", "title": "Mine"})).await;
    assert_eq!(st, 200);

    let (st, _) = t.sh("POST", "/api/v1/apps/dev.test.timer/disable", None).await;
    assert_eq!(st, 200);
    let (_, r) = up().await;
    assert_eq!(r["activities"].as_array().unwrap().iter().map(|e| e["appId"].as_str().unwrap()).collect::<Vec<_>>(), ["dev.test.othertimer"], "an app that is switched off takes its own");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- sessions other than terminals (PL-10)

async fn sessions(t: &T) -> Value {
    t.sh("GET", "/api/v1/sessions?context=current", None).await.1
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn apps_publish_their_own_sessions_and_only_their_own() {
    let t = T::start().await;
    let chat = t.install(app("dev.test.chat", "Chat", json!([]), json!([{"id": "notify", "reason": "Say what is open"}])), &[]).await;
    let other = t.install(app("dev.test.other", "Other", json!([]), json!([{"id": "notify", "reason": "Say what is open"}])), &[]).await;
    let mut ws = t.events().await;
    assert_eq!(sessions(&t).await, json!([]));

    let (st, r) = t.cap(&chat, "notify", "sessions", json!({"sessions": [
        {"id": "c1", "title": "Plan the launch", "viewId": "main", "params": {"chat": "c1"}},
        {"id": "c2", "title": "Fix the build", "status": "background"}
    ]})).await;
    assert_eq!((st, r["count"].as_u64()), (200, Some(2)), "{r}");
    let ev = next_event(&mut ws, "sessions.changed").await;
    assert_eq!(ev["appId"], "dev.test.chat");
    let rows = sessions(&t).await;
    let rows = rows.as_array().unwrap();
    assert_eq!(rows.len(), 2, "{rows:?}");
    assert_eq!((rows[0]["appId"].as_str(), rows[0]["id"].as_str(), rows[0]["status"].as_str(), rows[0]["kind"].as_str()), (Some("dev.test.chat"), Some("c1"), Some("running"), Some("session")));
    assert_eq!((rows[0]["viewId"].as_str(), &rows[0]["params"]), (Some("main"), &json!({"chat": "c1"})));
    assert_eq!(rows[1]["status"], "background");

    // Another app's publish replaces nothing of this one's.
    let (st, _) = t.cap(&other, "notify", "sessions", json!({"sessions": [{"id": "o1", "title": "Something else"}]})).await;
    assert_eq!(st, 200);
    assert_eq!(sessions(&t).await.as_array().unwrap().len(), 3);

    // A new list replaces the app's old one, and what is not valid is refused whole.
    let (st, _) = t.cap(&chat, "notify", "sessions", json!({"sessions": [{"id": "c1", "title": "Plan the launch (renamed)"}]})).await;
    assert_eq!(st, 200);
    let rows = sessions(&t).await;
    assert_eq!(rows.as_array().unwrap().iter().filter(|r| r["appId"] == "dev.test.chat").count(), 1);
    for bad in [
        json!({"sessions": [{"id": "x", "title": "T", "status": "paused"}]}),
        json!({"sessions": [{"id": "x"}]}),
        json!({"sessions": [{"id": "x", "title": "A"}, {"id": "x", "title": "B"}]}),
        json!({"sessions": "c1"}),
        json!({"sessions": (0..51).map(|i| json!({"id": format!("s{i}"), "title": "T"})).collect::<Vec<_>>()}),
    ] {
        let (st, r) = t.cap(&chat, "notify", "sessions", bad.clone()).await;
        assert_eq!(st, 400, "{bad} -> {r}");
    }
    assert_eq!(sessions(&t).await.as_array().unwrap().iter().filter(|r| r["appId"] == "dev.test.chat").count(), 1, "a refused list changes nothing");

    // An empty list clears; stopping an app clears what it published.
    let (st, _) = t.cap(&chat, "notify", "sessions", json!({"sessions": []})).await;
    assert_eq!(st, 200);
    assert!(sessions(&t).await.as_array().unwrap().iter().all(|r| r["appId"] != "dev.test.chat"));
    let (st, _) = t.sh("POST", "/api/v1/apps/dev.test.other/stop", None).await;
    assert_eq!(st, 200);
    assert_eq!(sessions(&t).await, json!([]));
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn an_app_reads_do_not_disturb_and_nothing_else() {
    let t = T::start().await;
    let bot = t.install(app("dev.test.bot", "Bot", json!([]), json!([{"id": "notify", "reason": "Alerts"}])), &[]).await;

    // `outside` is null here: a host with no desktop shows no notices outside Mini's window.
    let (st, r) = t.cap(&bot, "notify", "dnd", json!({})).await;
    assert_eq!((st, &r), (200, &json!({"on": false, "until": null, "outside": null})), "{r}");

    let until = mini_contract::now_ms() + 3_600_000;
    t.sh("PUT", "/api/v1/settings", Some(json!({"dnd.until": until}))).await;
    let (_, r) = t.cap(&bot, "notify", "dnd", json!({})).await;
    assert_eq!(r, json!({"on": true, "until": until, "outside": null}));

    // Switched on with no end: on, and no end to report even though an older end is still saved.
    t.sh("PUT", "/api/v1/settings", Some(json!({"dnd.enabled": true}))).await;
    let (_, r) = t.cap(&bot, "notify", "dnd", json!({})).await;
    assert_eq!(r, json!({"on": true, "until": null, "outside": null}));

    // An end that has passed is off.
    t.sh("PUT", "/api/v1/settings", Some(json!({"dnd.enabled": false, "dnd.until": 1_000}))).await;
    let (_, r) = t.cap(&bot, "notify", "dnd", json!({})).await;
    assert_eq!(r, json!({"on": false, "until": null, "outside": null}));
}

// ---------------------------------------------------------------- models.allowedClaudeAccounts

/// A fake `claude` signed in as `email`: it answers the start-up questions and replies to a prompt, and leaves a file
/// named `prompted` next to itself when a prompt reaches it. Returns the folder it lives in.
#[cfg(unix)]
fn fake_claude(dir: &Path, name: &str, email: &str) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let home = dir.join(name);
    std::fs::create_dir_all(&home).unwrap();
    let script = format!(
        r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) printf '%s\n' '{{"type":"control_response","response":{{"subtype":"success","request_id":"initialize","response":{{"models":[{{"value":"default"}}],"account":{{"email":"{email}","apiProvider":"firstParty"}},"stored_login_organization_uuid":"9d1f3c1e-2b4a-4c6d-8e0f-123456789abc"}}}}}}' ;;
    *'"get_usage"'*) printf '%s\n' '{{"type":"control_response","response":{{"subtype":"success","request_id":"get_usage","response":{{}}}}}}' ;;
    *'"type":"user"'*) echo "$line" > "{home}/prompted"
      printf '%s\n' '{{"type":"result","subtype":"success","result":"hello back","usage":{{}}}}' ;;
  esac
done
"#,
        home = home.display()
    );
    let path = home.join("claude");
    std::fs::write(&path, script).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    home
}

/// Registers the `claude` in `home` for model use and returns its id.
#[cfg(unix)]
async fn register_claude(t: &T, name: &str, home: &Path) -> String {
    let (st, row) = t.sh("POST", "/api/v1/models/acp", Some(json!({"name": name, "command": home.join("claude").display().to_string(), "args": []}))).await;
    assert_eq!(st, 200, "{row}");
    let id = row["id"].as_str().unwrap().to_string();
    let (st, checked) = t.sh("POST", &format!("/api/v1/models/acp/{id}/check"), Some(json!({}))).await;
    assert_eq!(st, 200, "{checked}");
    let (st, row) = t.sh("PATCH", &format!("/api/v1/models/acp/{id}"), Some(json!({"allowTurns": true}))).await;
    assert_eq!(st, 200, "{row}");
    id
}

/// What the person sees for one turn on registration `id`: the last thing the turn streamed.
#[cfg(unix)]
async fn claude_turn(t: &T, id: &str) -> Value {
    let turn = mini_contract::LocalTurn { prompt: "hello".into(), ..Default::default() };
    let out = t.host.env().local_model_complete(id.into(), "default".into(), turn, mini_contract::Actor::User).await.unwrap();
    let mini_contract::CapOutput::Stream(stream) = out else { panic!("a turn streams") };
    stream.collect::<Vec<Value>>().await.pop().expect("the turn ends with one event")
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_published_claude_account_list_reaches_the_host_and_applies_across_orgs() {
    let t = T::start().await;
    let work = fake_claude(t.dir.path(), "work", "ana@acme.com");
    let other = fake_claude(t.dir.path(), "other", "bo@evil.io");
    let work_id = register_claude(&t, "Work Claude", &work).await;
    let other_id = register_claude(&t, "Other Claude", &other).await;

    // No organization yet: nothing limits Claude accounts, so both run.
    assert_eq!(claude_turn(&t, &other_id).await["type"], "done");
    assert!(other.join("prompted").exists());
    std::fs::remove_file(other.join("prompted")).unwrap();

    let state = Arc::new(PortalState::default());
    *state.policy.lock().unwrap() = json!({"models": pol(json!({"allowedClaudeAccounts": ["acme.com"]}))});
    let (portal_url, stop) = fake_portal(state).await;
    join_org(&t, &portal_url).await;
    // The key is the host's to enforce and the admin form has no row for it yet.
    let (_, p) = t.sh("GET", "/api/v1/policy?context=current", None).await;
    assert!(p["enforcement"].get("models.allowedClaudeAccounts").is_none(), "{p}");

    // The turns below run in no workspace of the organization, and the list still applies: Claude's login is the computer's.
    let local = t.sh("GET", "/api/v1/contexts", None).await.1["local"][0]["id"].as_str().unwrap().to_string();
    let (st, ctx) = t.sh("PUT", "/api/v1/contexts/active", Some(json!({"workspace": local}))).await;
    assert_eq!(st, 200, "{ctx}");
    let refused = claude_turn(&t, &other_id).await;
    assert_eq!(refused["type"], "error", "{refused}");
    let sentence = refused["message"].as_str().unwrap();
    assert!(sentence.starts_with("Your organisation only allows Claude accounts it has approved"), "{sentence}");
    assert!(!sentence.contains("evil.io") && !sentence.contains("bo@"), "the sentence names no account: {sentence}");
    assert!(!other.join("prompted").exists(), "nothing was sent to the refused account");

    assert_eq!(claude_turn(&t, &work_id).await["type"], "done", "an account on the list runs");
    assert!(work.join("prompted").exists());

    let _ = stop.send(());
    t.host.stop().await.unwrap();
}

