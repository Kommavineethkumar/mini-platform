//! Integration tests: start the host on port 0 with a temp profile and drive it over real HTTP/WS.

use futures_util::StreamExt;
use mini_contract::{
    Actor, BoxFuture, CapCall, CapOutput, Capability, Context, HostEnv, InstalledApp, MiniError, MiniResult, SideEffect,
    WorkerExecutor,
};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

// ---------------------------------------------------------------- stubs

/// Minimal storage.kv provider (the real one lives in mini-caps).
struct StubKv;

impl Capability for StubKv {
    fn id(&self) -> &'static str {
        "storage.kv"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["get", "set", "delete", "list"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        if op == "get" || op == "list" {
            SideEffect::None
        } else {
            SideEffect::Local
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let ns = format!("app:{}:user", call.app_id.clone().unwrap_or_default());
            let key = call.args["key"].as_str().unwrap_or_default().to_string();
            let env = call.env.clone();
            Ok(CapOutput::Json(match call.op.as_str() {
                "get" => json!({ "value": env.kv_get(&ns, &key)? }),
                "set" => {
                    env.kv_set(&ns, &key, &call.args["value"])?;
                    json!({})
                }
                "delete" => {
                    env.kv_delete(&ns, &key)?;
                    json!({})
                }
                _ => json!({ "keys": env.kv_list(&ns, call.args["prefix"].as_str().unwrap_or(""))? }),
            }))
        })
    }
}

/// Worker stub: `*.create.v1` appends to kv through `env.cap` (the checked path); others echo.
struct StubWorker;

impl WorkerExecutor for StubWorker {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move {
            if action.ends_with(".create.v1") {
                let got = env.cap(actor.clone(), app.id.clone(), context.clone(), "storage.kv".into(), "get".into(), json!({ "key": "notes" })).await?;
                let mut list = match got {
                    CapOutput::Json(v) => v["value"].as_array().cloned().unwrap_or_default(),
                    _ => vec![],
                };
                list.push(input["text"].clone());
                env.cap(actor.clone(), app.id.clone(), context, "storage.kv".into(), "set".into(), json!({ "key": "notes", "value": list })).await?;
                return Ok(json!({ "count": list.len() }));
            }
            if action.ends_with(".fail.v1") {
                return Err(MiniError::new(mini_contract::ErrorCode::WorkerError, "boom"));
            }
            Ok(json!({ "action": action, "input": input, "actor": actor }))
        })
    }
}

// ---------------------------------------------------------------- harness

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    base: String,
    shell: String,
    pkgs: PathBuf,
}

async fn start(worker: bool) -> T {
    start_with_kv(worker, Arc::new(StubKv)).await
}

async fn start_with_kv(worker: bool, kv: Arc<dyn Capability>) -> T {
    let dir = tempfile::tempdir().unwrap();
    let mut b = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).capability(kv).ui_dir(None);
    if worker {
        b = b.worker(Arc::new(StubWorker));
    }
    let host = b.build().unwrap().serve().await.unwrap();
    let base = host.url();
    let shell = host.shell_token.clone();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    T { _dir: dir, host, base, shell, pkgs }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into()
}

async fn call(method: &str, url: String, token: Option<String>, body: Option<Value>) -> (u16, Value) {
    let method = method.to_string();
    tokio::task::spawn_blocking(move || {
        let auth = token.map(|t| format!("Bearer {t}"));
        let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a = agent();
            let res = match method.as_str() {
                "GET" | "DELETE" => {
                    let mut r = if method == "GET" { a.get(&url) } else { a.delete(&url) };
                    if let Some(h) = &auth {
                        r = r.header("Authorization", h);
                    }
                    r.call()
                }
                _ => {
                    let mut r = match method.as_str() {
                        "POST" => a.post(&url),
                        "PUT" => a.put(&url),
                        _ => a.patch(&url),
                    };
                    if let Some(h) = &auth {
                        r = r.header("Authorization", h);
                    }
                    r.header("Content-Type", "application/json").send(body_bytes.clone())
                }
            };
            match res {
                Ok(r) => break r,
                Err(_e) if attempts < 5 => {
                    std::thread::sleep(Duration::from_millis(150));
                    continue;
                }
                Err(e) => panic!("call {method} {url} failed after {attempts} attempts: {e}"),
            }
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

impl T {
    fn url(&self, p: &str) -> String {
        format!("{}{p}", self.base)
    }
    async fn get(&self, p: &str, tok: &str) -> (u16, Value) {
        call("GET", self.url(p), Some(tok.into()), None).await
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        call("POST", self.url(p), Some(tok.into()), Some(body)).await
    }
    async fn put(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        call("PUT", self.url(p), Some(tok.into()), Some(body)).await
    }
    async fn delete(&self, p: &str, tok: &str) -> (u16, Value) {
        call("DELETE", self.url(p), Some(tok.into()), None).await
    }

    /// Install a package file, confirming the review with `accept`.
    async fn install(&self, pkg: &Path, scope: Value, accept: &[&str]) -> Value {
        let (st, r) = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": pkg }, "scope": scope })).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r["review"]["id"], "grants": accept })).await;
            assert_eq!(st, 200, "{r}");
            r["app"].clone()
        } else {
            r["app"].clone()
        }
    }

    async fn app_token(&self, id: &str) -> String {
        let (st, r) = self.post(&format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }

    async fn external_token(&self, name: &str) -> String {
        let (st, r) = self.post("/api/v1/agents", &self.shell, json!({ "name": name, "kind": "mcp" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }

    async fn ws(&self, token: &str) -> tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>> {
        let url = format!("ws://{}/api/v1/events?token={token}", self.host.addr);
        let (mut ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        let hello = next_event(&mut ws, |_| true).await;
        assert_eq!(hello["type"], "hello");
        ws
    }
}

async fn next_event<S>(ws: &mut S, pred: impl Fn(&Value) -> bool) -> Value
where
    S: futures_util::Stream<Item = Result<tokio_tungstenite::tungstenite::Message, tokio_tungstenite::tungstenite::Error>> + Unpin,
{
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("timed out waiting for event").unwrap().unwrap();
        if let tokio_tungstenite::tungstenite::Message::Text(t) = msg {
            let v: Value = serde_json::from_str(t.as_str()).unwrap();
            if pred(&v) {
                return v;
            }
        }
    }
}

/// Zip a folder (written from `files`) into `<dir>/<name>.minipkg`.
fn build_pkg(dir: &Path, name: &str, files: &[(&str, String)]) -> PathBuf {
    let src = dir.join(format!("{name}-src"));
    for (p, c) in files {
        let f = src.join(p);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(&f, c).unwrap();
    }
    let out = dir.join(format!("{name}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (p, _) in files {
        zip.start_file(*p, opts).unwrap();
        zip.write_all(&std::fs::read(src.join(p)).unwrap()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn notes_pkg(dir: &Path) -> PathBuf {
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.notes", "name": "Notes", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "description": "Test notes", "icon": "icon.svg",
        "category": "productivity",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Notes", "slots": ["pane", "full-page"], "default": "pane"}],
        "actions": [
            {"id": "notes.create.v1", "title": "Create a note", "input": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}, "sideEffect": "local", "handler": "worker"},
            {"id": "notes.list.v1", "title": "List notes", "sideEffect": "none", "handler": "worker"},
            {"id": "notes.purge.v1", "title": "Delete all notes", "input": {"type": "object", "properties": {"url": {"type": "string"}}}, "sideEffect": "destructive", "handler": "worker"},
            {"id": "notes.share.v1", "title": "Share a note", "input": {"type": "object", "properties": {"url": {"type": "string"}}}, "sideEffect": "external", "handler": "worker"},
            {"id": "notes.focus.v1", "title": "Focus a note", "sideEffect": "none", "handler": "ui"}
        ],
        "capabilities": [
            {"id": "storage.kv", "reason": "Keep notes"},
            {"id": "host.fs", "roots": ["${workspace}"], "mode": "rw", "reason": "Export"},
            {"id": "net.fetch", "hosts": ["api.example.com"], "reason": "Sync"}
        ],
        "settings": [{"key": "sort", "type": "enum", "title": "Sort by", "options": ["recent", "title"], "default": "recent"}]
    });
    build_pkg(
        dir,
        "notes",
        &[
            ("manifest.json", manifest.to_string()),
            ("ui/index.html", "<!doctype html><title>Notes</title>".into()),
            ("worker.js", "export default {}".into()),
            ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
        ],
    )
}

fn simple_pkg(dir: &Path, id: &str, extra_caps: Value) -> PathBuf {
    let mut caps = vec![json!({"id": "storage.kv"})];
    caps.extend(extra_caps.as_array().cloned().unwrap_or_default());
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": id, "version": "0.1.0",
        "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": caps,
        "settings": [{"key": "secretish", "type": "string", "title": "S", "default": "x"}]
    });
    build_pkg(dir, id, &[("manifest.json", manifest.to_string()), ("ui/index.html", "<p>hi</p>".into())])
}

// ---------------------------------------------------------------- tests

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn install_review_contexts_settings_kv_uninstall() {
    let t = start(false).await;

    // auth
    let (st, _) = call("GET", t.url("/api/v1/status"), None, None).await;
    assert_eq!(st, 401);
    let (st, body) = t.get("/api/v1/status", &t.shell).await;
    assert_eq!(st, 200);
    assert_eq!(body["version"], env!("CARGO_PKG_VERSION"));
    let (st, body) = t.get("/api/v1/status", "nope").await;
    assert_eq!(st, 401);
    assert_eq!(body["error"]["code"], "unauthenticated");

    // runtime.json, 0600
    let rt = mini_host::read_runtime(&t._dir.path().join("profile")).unwrap();
    assert_eq!(rt.port, t.host.addr.port());
    assert_eq!(rt.shell_token, t.shell);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(t._dir.path().join("profile/runtime.json")).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    // CLI token works as the person
    let (st, _) = t.get("/api/v1/contexts", &rt.cli_token).await;
    assert_eq!(st, 200);

    // fresh profile has a Personal workspace
    let (_, ctx) = t.get("/api/v1/contexts", &t.shell).await;
    let ws1 = ctx["local"][0]["id"].as_str().unwrap().to_string();
    assert!(ws1.starts_with("local:ws_"));
    assert_eq!(ctx["active"]["workspace"], ws1);

    // bad packages
    let bad = build_pkg(&t.pkgs, "bad", &[("manifest.json", "{}".into())]);
    let (st, r) = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": bad } })).await;
    assert_eq!(st, 400, "{r}");
    assert_eq!(r["error"]["code"], "invalid_input");
    let evil = build_pkg(&t.pkgs, "evil", &[("../evil.txt", "x".into()), ("manifest.json", "{}".into())]);
    let (st, _) = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": evil } })).await;
    assert_eq!(st, 400);

    // review → confirm (host.fs accepted, net.fetch rejected)
    let pkg = notes_pkg(&t.pkgs);
    let (st, r) = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
    assert_eq!(st, 200);
    assert_eq!(r["status"], "review");
    let caps = r["review"]["capabilities"].as_array().unwrap();
    assert_eq!(caps.len(), 3);
    assert_eq!(caps.iter().find(|c| c["id"] == "storage.kv").unwrap()["autoGranted"], true);
    assert_eq!(caps.iter().find(|c| c["id"] == "host.fs").unwrap()["autoGranted"], false);
    // apps can't confirm installs; nothing installed yet
    let (_, apps) = t.get("/api/v1/apps", &t.shell).await;
    assert!(apps.as_array().unwrap().is_empty());
    let (st, r) = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r["review"]["id"], "grants": ["host.fs"] })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["app"]["id"], "dev.test.notes");
    let (_, grants) = t.get("/api/v1/grants?app=dev.test.notes", &t.shell).await;
    let g = grants.as_array().unwrap();
    assert_eq!(g.iter().find(|g| g["capability"] == "host.fs").unwrap()["decision"], "allow");
    assert_eq!(g.iter().find(|g| g["capability"] == "net.fetch").unwrap()["decision"], "deny");

    // apps per context: another local workspace with a workspace-scoped app
    let (st, ws2) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Side project" })).await;
    assert_eq!(st, 200);
    let ws2 = ws2["id"].as_str().unwrap().to_string();
    let other = simple_pkg(&t.pkgs, "dev.test.other", json!([]));
    let app = t.install(&other, json!({ "kind": "workspace", "id": ws2 }), &[]).await;
    assert_eq!(app["scope"]["kind"], "workspace");
    let (_, in1) = t.get(&format!("/api/v1/apps?workspace={ws1}"), &t.shell).await;
    let (_, in2) = t.get(&format!("/api/v1/apps?workspace={ws2}"), &t.shell).await;
    assert_eq!(in1.as_array().unwrap().len(), 1);
    assert_eq!(in2.as_array().unwrap().len(), 2);
    // switch
    let (st, _) = t.put("/api/v1/contexts/active", &t.shell, json!({ "workspace": ws2 })).await;
    assert_eq!(st, 200);
    let (_, cur) = t.get("/api/v1/apps?context=current", &t.shell).await;
    assert_eq!(cur.as_array().unwrap().len(), 2);
    let (st, _) = t.put("/api/v1/contexts/active", &t.shell, json!({ "workspace": "local:ws_nope" })).await;
    assert_eq!(st, 404);
    let (st, r) = t.patch_ws(&ws2, json!({ "name": "Renamed" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["name"], "Renamed");

    // assets with CSP; traversal blocked
    let url = t.url("/apps/dev.test.notes/1.0.0/ui/index.html");
    let (csp, body) = tokio::task::spawn_blocking(move || {
        let mut r = agent().get(&url).call().unwrap();
        let csp = r.headers().get("content-security-policy").unwrap().to_str().unwrap().to_string();
        (csp, r.body_mut().read_to_string().unwrap())
    })
    .await
    .unwrap();
    assert!(body.contains("<title>Notes</title>"));
    assert!(csp.contains("connect-src http://127.0.0.1:"));
    assert!(csp.contains("https://api.example.com"));
    let (st, _) = call("GET", t.url("/apps/dev.test.notes/1.0.0/ui/..%2F..%2Fmanifest.json"), None, None).await;
    assert_eq!(st, 404);
    let (st, _) = call("GET", t.url("/apps/dev.test.notes/1.0.0/.sha256"), None, None).await;
    assert_eq!(st, 404);
    // shell
    let (st, body) = call("GET", t.url("/"), None, None).await;
    assert_eq!(st, 200);
    assert!(body.as_str().unwrap().contains("Mini"));

    // app tokens and settings isolation
    let notes = t.app_token("dev.test.notes").await;
    let other_tok = t.app_token("dev.test.other").await;
    let (st, s) = t.get("/api/v1/apps/dev.test.notes/settings", &notes).await;
    assert_eq!(st, 200);
    assert_eq!(s["sort"], "recent");
    let (st, r) = t.get("/api/v1/apps/dev.test.notes/settings", &other_tok).await;
    assert_eq!(st, 403, "{r}");
    let (st, _) = t.put("/api/v1/apps/dev.test.notes/settings", &other_tok, json!({ "sort": "title" })).await;
    assert_eq!(st, 403);
    let (st, _) = t.put("/api/v1/apps/dev.test.notes/settings", &notes, json!({ "sort": "nope" })).await;
    assert_eq!(st, 400);
    let (st, s) = t.put("/api/v1/apps/dev.test.notes/settings", &notes, json!({ "sort": "title" })).await;
    assert_eq!(st, 200);
    assert_eq!(s["sort"], "title");
    // app tokens can't manage
    let (st, _) = t.get("/api/v1/contexts", &notes).await;
    assert_eq!(st, 403);
    let (st, _) = t.post("/api/v1/apps/dev.test.notes/token", &notes, json!({})).await;
    assert_eq!(st, 403);

    // kv through the capability route (stub provider)
    let (st, r) = t.post("/api/v1/cap/storage.kv/set", &notes, json!({ "key": "k", "value": [1, 2] })).await;
    assert_eq!(st, 200, "{r}");
    let (_, r) = t.post("/api/v1/cap/storage.kv/get", &notes, json!({ "key": "k" })).await;
    assert_eq!(r["value"], json!([1, 2]));
    let (_, r) = t.post("/api/v1/cap/storage.kv/get", &other_tok, json!({ "key": "k" })).await;
    assert_eq!(r["value"], Value::Null, "kv is namespaced per app");
    let (st, r) = t.post("/api/v1/cap/host.pty/spawn", &notes, json!({})).await;
    assert_eq!(st, 403);
    assert_eq!(r["error"]["code"], "capability_not_declared");
    let (st, r) = t.post("/api/v1/cap/net.fetch/request", &notes, json!({ "url": "https://api.example.com" })).await;
    assert_eq!(st, 403);
    assert_eq!(r["error"]["code"], "capability_not_granted");
    let (st, r) = t.post("/api/v1/cap/host.fs/read", &notes, json!({ "path": "x" })).await;
    assert_eq!(st, 422, "granted but no provider registered: {r}");
    assert_eq!(r["error"]["code"], "unsupported_role");
    let (st, _) = t.post("/api/v1/cap/storage.kv/get", &t.shell, json!({ "key": "k" })).await;
    assert_eq!(st, 403);
    // shell.views auto-granted for own views
    let mut ws = t.ws(&t.shell).await;
    let (st, r) = t.post("/api/v1/cap/shell.views/open", &notes, json!({ "viewId": "main", "slot": "full-page" })).await;
    assert_eq!(st, 200, "{r}");
    let ev = next_event(&mut ws, |e| e["type"] == "view.open").await;
    assert_eq!(ev["slot"], "full-page");
    let (st, _) = t.post("/api/v1/cap/shell.views/open", &notes, json!({ "viewId": "main", "slot": "dock" })).await;
    assert_eq!(st, 400);

    // worker action without a worker runtime
    let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": "notes.list.v1", "input": {} })).await;
    assert_eq!(st, 422, "{r}");
    assert_eq!(r["error"]["code"], "unsupported_role");

    // disable revokes app tokens; enable
    let (st, _) = t.post("/api/v1/apps/dev.test.other/disable", &t.shell, json!({})).await;
    assert_eq!(st, 200);
    let (st, _) = t.get("/api/v1/apps/dev.test.other/settings", &other_tok).await;
    assert_eq!(st, 401);
    let (st, _) = t.post("/api/v1/apps/dev.test.other/enable", &t.shell, json!({})).await;
    assert_eq!(st, 200);

    // uninstall keeps data unless purge; token revoked
    let (st, r) = t.delete("/api/v1/apps/dev.test.notes?scope=user", &t.shell).await;
    assert_eq!(st, 200, "{r}");
    let (st, _) = t.get("/api/v1/apps/dev.test.notes/settings", &notes).await;
    assert_eq!(st, 401);
    let (_, cur) = t.get("/api/v1/apps", &t.shell).await;
    assert_eq!(cur.as_array().unwrap().len(), 1);
    assert!(!t._dir.path().join("profile/packages/dev.test.notes/1.0.0").exists());
    let (st, _) = t.delete("/api/v1/apps/dev.test.notes?scope=user", &t.shell).await;
    assert_eq!(st, 404);

    // activity has install rows
    let (_, act) = t.get("/api/v1/activity?q=Installed", &t.shell).await;
    assert!(act.as_array().unwrap().len() >= 2);
    let (st, stats) = t.get("/api/v1/activity/stats?weeks=1", &t.shell).await;
    assert_eq!(st, 200);
    assert_eq!(stats["days"].as_array().unwrap().len(), 7);
    assert!(stats["totals"]["all"].as_i64().unwrap() > 0);

    t.host.stop().await.unwrap();
}

impl T {
    async fn patch_ws(&self, id: &str, body: Value) -> (u16, Value) {
        call("PATCH", self.url(&format!("/api/v1/local/workspaces/{id}")), Some(self.shell.clone()), Some(body)).await
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn agents_rules_modes_requests() {
    let t = start(true).await;
    t.install(&notes_pkg(&t.pkgs), json!({ "kind": "user" }), &["host.fs", "net.fetch"]).await;
    let ext = t.external_token("Claude Code").await;
    let mut events = t.ws(&t.shell).await;

    // person: allowed, worker path uses the checked kv capability
    let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": "notes.create.v1", "input": { "text": "hi" } })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["count"], 1);
    let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": "notes.create.v1", "input": {} })).await;
    assert_eq!(st, 400, "{r}");
    let (st, _) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": "nope.x.v1" })).await;
    assert_eq!(st, 404);

    // external agents can list actions and apps
    let (st, acts) = t.get("/api/v1/actions", &ext).await;
    assert_eq!(st, 200);
    assert!(acts.as_array().unwrap().iter().any(|a| a["id"] == "notes.create.v1" && a["appId"] == "dev.test.notes"));
    let (st, _) = t.get("/api/v1/apps", &ext).await;
    assert_eq!(st, 200);
    let (st, _) = t.get("/api/v1/requests", &ext).await;
    assert_eq!(st, 403);

    // Ask mode (default): none → allowed; local → request
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.list.v1", "task": "t1" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["actor"]["kind"], "external");
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "a" }, "task": "t1" })).await;
    assert_eq!(st, 202, "{r}");
    assert_eq!(r["status"], "pending");
    let req = r["request"].as_str().unwrap().to_string();
    let ev = next_event(&mut events, |e| e["type"] == "request.created").await;
    assert_eq!(ev["request"]["id"], req);
    assert_eq!(ev["request"]["actor"]["kind"], "external");
    let (_, inbox) = t.get("/api/v1/requests?status=pending", &t.shell).await;
    assert_eq!(inbox.as_array().unwrap().len(), 1);
    // requester can read its own request
    let (st, one) = t.get(&format!("/api/v1/requests/{req}"), &ext).await;
    assert_eq!(st, 200);
    assert_eq!(one["status"], "pending");
    // only the shell decides
    let (st, _) = t.post(&format!("/api/v1/requests/{req}/decide"), &ext, json!({ "decision": "allow_task" })).await;
    assert_eq!(st, 403);
    let (st, r) = t.post(&format!("/api/v1/requests/{req}/decide"), &t.shell, json!({ "decision": "allow_task" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "allowed");
    let ev = next_event(&mut events, |e| e["type"] == "request.decided").await;
    assert_eq!(ev["request"]["decision"], "allow_task");
    let (st, _) = t.post(&format!("/api/v1/requests/{req}/decide"), &t.shell, json!({ "decision": "deny" })).await;
    assert_eq!(st, 409);
    let (_, w) = t.get(&format!("/api/v1/requests/{req}/wait?timeoutMs=100"), &ext).await;
    assert_eq!(w["status"], "allowed");

    // same task: passes twice with no new request
    for _ in 0..2 {
        let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "b" }, "task": "t1" })).await;
        assert_eq!(st, 200, "{r}");
    }
    let (_, all) = t.get("/api/v1/requests?status=all", &t.shell).await;
    assert_eq!(all.as_array().unwrap().len(), 1);
    // another task asks again
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "c" }, "task": "t2" })).await;
    assert_eq!(st, 202);
    let req2 = r["request"].as_str().unwrap().to_string();

    // deny path
    let (st, _) = t.post(&format!("/api/v1/requests/{req2}/decide"), &t.shell, json!({ "decision": "deny" })).await;
    assert_eq!(st, 200);
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "c" }, "task": "t2" })).await;
    assert_eq!(st, 202, "a denied request does not grant anything: {r}");
    let req3 = r["request"].as_str().unwrap().to_string();

    // waitMs: invocation resumes when decided (allow_once)
    let base = t.url("/api/v1/actions/invoke");
    let ext2 = ext.clone();
    let waiting = tokio::spawn(call("POST", base, Some(ext2), Some(json!({ "action": "notes.share.v1", "input": {"url": "https://x.example.org/a"}, "waitMs": 8000 }))));
    let created = next_event(&mut events, |e| e["type"] == "request.created" && e["request"]["action"] == "notes.share.v1").await;
    assert_eq!(created["request"]["risk"], "medium");
    let rid = created["request"]["id"].as_str().unwrap().to_string();
    let (st, _) = t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_once" })).await;
    assert_eq!(st, 200);
    let (st, r) = waiting.await.unwrap();
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "ok");
    // allow_once was consumed by the waiting call
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.share.v1", "input": {} })).await;
    assert_eq!(st, 202);

    // waitMs with deny
    let base = t.url("/api/v1/actions/invoke");
    let ext2 = ext.clone();
    let waiting = tokio::spawn(call("POST", base, Some(ext2), Some(json!({ "action": "notes.purge.v1", "waitMs": 8000 }))));
    let created = next_event(&mut events, |e| e["type"] == "request.created" && e["request"]["action"] == "notes.purge.v1").await;
    assert_eq!(created["request"]["risk"], "high");
    let rid = created["request"]["id"].as_str().unwrap().to_string();
    t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "deny" })).await;
    let (st, r) = waiting.await.unwrap();
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["code"], "request_denied");

    // Full mode: local runs, external still asks
    let (st, _) = t.put("/api/v1/settings", &t.shell, json!({ "agent.mode": "full" })).await;
    assert_eq!(st, 200);
    let (st, _) = t.put("/api/v1/settings", &t.shell, json!({ "agent.mode": "yolo" })).await;
    assert_eq!(st, 400);
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "d" } })).await;
    assert_eq!(st, 200);
    // per-call mode can only be stricter (A4)
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "d" }, "mode": "ask" })).await;
    assert_eq!(st, 202);
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "d" }, "mode": "read" })).await;
    assert_eq!(st, 403);
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.share.v1", "input": {} })).await;
    assert_eq!(st, 202);

    // Read mode: local denied
    t.put("/api/v1/settings", &t.shell, json!({ "agent.mode": "read" })).await;
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "e" } })).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["status"], "denied");
    assert_eq!(r["error"]["code"], "denied_by_rule");

    // Rules beat mode: allow notes.create for external; deny purge for everyone agentic
    let (st, rule) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "external", "actionPattern": "notes.create.*", "decision": "allow" })).await;
    assert_eq!(st, 200, "{rule}");
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "f" } })).await;
    assert_eq!(st, 200);
    t.put("/api/v1/settings", &t.shell, json!({ "agent.mode": "full" })).await;
    let (st, _) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "any", "actionPattern": "notes.share.v1", "where": "evil.example.com", "decision": "deny" })).await;
    assert_eq!(st, 200);
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.share.v1", "input": { "url": "https://evil.example.com/x" } })).await;
    assert_eq!(st, 403, "{r}");
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.share.v1", "input": { "url": "https://good.example.com/x" } })).await;
    assert_eq!(st, 202);
    // user deny rule blocks the person too
    let (st, _) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "user", "actionPattern": "notes.purge.v1", "decision": "deny" })).await;
    assert_eq!(st, 200);
    let (st, _) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": "notes.purge.v1" })).await;
    assert_eq!(st, 403);
    // allow_always creates a rule
    let (_, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.share.v1", "input": {} })).await;
    let rid = r["request"].as_str().unwrap().to_string();
    t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_always" })).await;
    let (_, rules) = t.get("/api/v1/rules", &t.shell).await;
    assert!(rules.as_array().unwrap().iter().any(|r| r["actionPattern"] == "notes.share.v1" && r["decision"] == "allow" && r["actorKind"] == "external"));
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.share.v1", "input": {} })).await;
    assert_eq!(st, 200);
    // limits {where: "site"} narrows the allow_always rule to the request's site (S3)
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.purge.v1", "input": { "url": "https://ok.example.net/a" } })).await;
    assert_eq!(st, 202, "{r}");
    let rid = r["request"].as_str().unwrap().to_string();
    t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_always", "limits": { "where": "site", "expiresInMs": 3600000 } })).await;
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.purge.v1", "input": { "url": "https://ok.example.net/b" } })).await;
    assert_eq!(st, 200);
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.purge.v1", "input": { "url": "https://other.example.net/b" } })).await;
    assert_eq!(st, 202);
    // rule editing
    let rule_id = rule["id"].as_str().unwrap();
    let (st, r) = call("PATCH", t.url(&format!("/api/v1/rules/{rule_id}")), Some(t.shell.clone()), Some(json!({ "decision": "deny" }))).await;
    assert_eq!(st, 200, "{r}");
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "g" } })).await;
    assert_eq!(st, 403);
    let (st, _) = t.delete(&format!("/api/v1/rules/{rule_id}"), &t.shell).await;
    assert_eq!(st, 200);

    // Agent app: actions.invoke as agent + task → Actor::Agent
    let agent_pkg = simple_pkg(&t.pkgs, "dev.test.agent", json!([{ "id": "actions.invoke", "as": "agent", "reason": "Run tasks" }]));
    let (_, r) = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": agent_pkg } })).await;
    assert_eq!(r["review"]["capabilities"].as_array().unwrap().iter().find(|c| c["id"] == "actions.invoke").unwrap()["label"], "Can act as your agent");
    t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r["review"]["id"], "grants": ["actions.invoke"] })).await;
    let agent_tok = t.app_token("dev.test.agent").await;
    let (st, acts) = t.get("/api/v1/actions", &agent_tok).await;
    assert_eq!(st, 200);
    assert!(!acts.as_array().unwrap().is_empty());
    t.put("/api/v1/settings", &t.shell, json!({ "agent.mode": "ask" })).await;
    let (st, r) = t.post("/api/v1/actions/invoke", &agent_tok, json!({ "action": "notes.create.v1", "input": { "text": "h" }, "task": "run_9" })).await;
    assert_eq!(st, 202, "agent actor is subject to Ask mode: {r}");
    let rid = r["request"].as_str().unwrap().to_string();
    let (st, one) = t.get(&format!("/api/v1/requests/{rid}"), &agent_tok).await;
    assert_eq!(st, 200);
    assert_eq!(one["actor"]["kind"], "agent");
    assert_eq!(one["actor"]["runId"], "run_9");
    let (_, w) = t.get(&format!("/api/v1/requests/{rid}/wait?timeoutMs=50"), &agent_tok).await;
    assert_eq!(w["status"], "pending");
    let (st, w) = t.post("/api/v1/cap/actions.invoke/wait", &agent_tok, json!({ "request": rid, "timeoutMs": 50 })).await;
    assert_eq!(st, 200, "{w}");
    assert_eq!(w["status"], "pending");
    t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_task" })).await;
    // through the capability route with the same task
    let (st, r) = t.post("/api/v1/cap/actions.invoke/invoke", &agent_tok, json!({ "action": "notes.create.v1", "input": { "text": "i" }, "task": "run_9" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "ok");
    // without a task: plain app actor (not agentic, no ask)
    let (st, r) = t.post("/api/v1/actions/invoke", &agent_tok, json!({ "action": "notes.create.v1", "input": { "text": "j" } })).await;
    assert_eq!(st, 200, "{r}");
    // an app without actions.invoke cannot call other apps' actions
    let plain = simple_pkg(&t.pkgs, "dev.test.plain", json!([]));
    t.install(&plain, json!({ "kind": "user" }), &[]).await;
    let plain_tok = t.app_token("dev.test.plain").await;
    let (st, r) = t.post("/api/v1/actions/invoke", &plain_tok, json!({ "action": "notes.list.v1", "task": "x" })).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["code"], "capability_not_declared");

    // activity rows for agents and decisions
    let (_, act) = t.get("/api/v1/activity?actor=external&limit=200", &t.shell).await;
    let act = act.as_array().unwrap();
    assert!(act.iter().any(|a| a["kind"] == "action.invoke" && a["result"] == "ok"));
    assert!(act.iter().any(|a| a["kind"] == "action.denied"));
    assert!(act.iter().any(|a| a["kind"] == "request.created"));
    let (_, act) = t.get("/api/v1/activity?actor=agent", &t.shell).await;
    assert!(act.as_array().unwrap().iter().any(|a| a["task"] == "run_9"));
    let (_, act) = t.get("/api/v1/activity?q=decided", &t.shell).await;
    let _ = act;
    let (_, act) = t.get("/api/v1/activity?actor=user", &t.shell).await;
    assert!(act.as_array().unwrap().iter().any(|a| a["kind"] == "request.decided"));
    // apps need activity.read
    let (st, _) = t.get("/api/v1/activity", &plain_tok).await;
    assert_eq!(st, 403);

    // external agents read their own activity (R4)
    let (st, mine) = t.get("/api/v1/activity", &ext).await;
    assert_eq!(st, 200);
    assert!(!mine.as_array().unwrap().is_empty());
    assert!(mine.as_array().unwrap().iter().all(|a| a["actor"]["name"] == "Claude Code"));

    // revoke external agent
    let (_, agents) = t.get("/api/v1/agents", &t.shell).await;
    let ag = agents[0]["id"].as_str().unwrap().to_string();
    t.delete(&format!("/api/v1/agents/{ag}"), &t.shell).await;
    let (st, _) = t.get("/api/v1/actions", &ext).await;
    assert_eq!(st, 401);
    let _ = req3;
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ui_actions_connect_flow_and_misc() {
    let t = start(true).await;
    t.install(&notes_pkg(&t.pkgs), json!({ "kind": "user" }), &[]).await;
    let notes = t.app_token("dev.test.notes").await;
    let other = simple_pkg(&t.pkgs, "dev.test.other", json!([]));
    t.install(&other, json!({ "kind": "user" }), &[]).await;
    let other_tok = t.app_token("dev.test.other").await;

    // handler "ui": the app view receives action.ui_invoke on its events socket and answers
    let mut app_ws = t.ws(&notes).await;
    let mut other_ws = t.ws(&other_tok).await;
    let base = t.url("/api/v1/actions/invoke");
    let shell = t.shell.clone();
    let pending = tokio::spawn(call("POST", base, Some(shell), Some(json!({ "action": "notes.focus.v1", "input": { "id": "n1" } }))));
    let ev = next_event(&mut app_ws, |e| e["type"] == "action.ui_invoke").await;
    assert_eq!(ev["input"]["id"], "n1");
    let inv = ev["invocation"].as_str().unwrap().to_string();
    // another app cannot answer
    let (st, _) = t.post("/api/v1/actions/ui-result", &other_tok, json!({ "invocation": inv, "output": {} })).await;
    assert_eq!(st, 403);
    let (st, r) = t.post("/api/v1/actions/ui-result", &notes, json!({ "invocation": inv, "output": { "focused": true } })).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = pending.await.unwrap();
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["focused"], true);
    // the other app never saw it (its socket only sees its own and context events)
    t.put("/api/v1/contexts/active", &t.shell, json!({ "workspace": t.get("/api/v1/contexts", &t.shell).await.1["active"]["workspace"] })).await;
    let first = next_event(&mut other_ws, |_| true).await;
    assert_eq!(first["type"], "context.changed");
    let _ = app_ws.close(None).await;

    // ui error path
    let base = t.url("/api/v1/actions/invoke");
    let shell = t.shell.clone();
    let mut app_ws = t.ws(&notes).await;
    let pending = tokio::spawn(call("POST", base, Some(shell), Some(json!({ "action": "notes.focus.v1", "input": {} }))));
    let ev = next_event(&mut app_ws, |e| e["type"] == "action.ui_invoke").await;
    t.post("/api/v1/actions/ui-result", &notes, json!({ "invocation": ev["invocation"], "error": { "message": "no such note" } })).await;
    let (st, r) = pending.await.unwrap();
    assert_eq!(st, 500, "{r}");
    assert_eq!(r["error"]["message"], "no such note");

    // external agent connect flow (no auth, loopback)
    let (st, r) = call("POST", t.url("/api/v1/agents/connect"), None, Some(json!({ "name": "Cursor", "kind": "mcp" }))).await;
    assert_eq!(st, 202, "{r}");
    let rid = r["requestId"].as_str().unwrap().to_string();
    let (st, r) = call("GET", t.url(&format!("/api/v1/agents/connect/{rid}")), None, None).await;
    assert_eq!(st, 202);
    assert_eq!(r["status"], "pending");
    let (_, inbox) = t.get("/api/v1/requests?status=pending", &t.shell).await;
    assert!(inbox.as_array().unwrap().iter().any(|r| r["kind"] == "agent_connect"));
    t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_once" })).await;
    let (st, r) = call("GET", t.url(&format!("/api/v1/agents/connect/{rid}")), None, None).await;
    assert_eq!(st, 200, "{r}");
    let tok = r["token"].as_str().unwrap().to_string();
    let (st, _) = call("GET", t.url(&format!("/api/v1/agents/connect/{rid}")), None, None).await;
    assert_eq!(st, 409, "token is handed out once");
    let (st, r) = t.post("/api/v1/actions/invoke", &tok, json!({ "action": "notes.list.v1" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["actor"]["name"], "Cursor");
    // external token sees its own request events only
    let mut ext_ws = t.ws(&tok).await;
    let (st, _) = t.post("/api/v1/actions/invoke", &tok, json!({ "action": "notes.purge.v1" })).await;
    assert_eq!(st, 202);
    let ev = next_event(&mut ext_ws, |e| e["type"] == "request.created").await;
    assert_eq!(ev["request"]["actor"]["name"], "Cursor");
    // denied connection
    let (_, r) = call("POST", t.url("/api/v1/agents/connect"), None, Some(json!({ "name": "Other" }))).await;
    let rid = r["requestId"].as_str().unwrap().to_string();
    t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "deny" })).await;
    let (st, _) = call("GET", t.url(&format!("/api/v1/agents/connect/{rid}")), None, None).await;
    assert_eq!(st, 403);
    // DNS-rebinding guard
    let url = t.url("/api/v1/agents/connect");
    let st = tokio::task::spawn_blocking(move || {
        agent().post(&url).header("Host", "evil.example.com").header("Content-Type", "application/json").send(r#"{"name":"x"}"#).unwrap().status().as_u16()
    })
    .await
    .unwrap();
    assert_eq!(st, 403);

    // views/open, layout, settings, worker errors
    let mut ws = t.ws(&t.shell).await;
    let (st, r) = t.post("/api/v1/views/open", &tok, json!({ "appId": "dev.test.notes", "viewId": "main" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(next_event(&mut ws, |e| e["type"] == "view.open").await["slot"], "pane");
    let (st, r) = t.post("/api/v1/views/open", &tok, json!({ "appId": "dev.test.notes", "viewId": "main", "slot": "window", "instance": "pane_2", "newInstance": true })).await;
    assert_eq!(st, 200, "{r}");
    let routed = next_event(&mut ws, |e| e["type"] == "view.open").await;
    assert_eq!(routed["slot"], "window");
    assert_eq!(routed["instance"], "pane_2");
    assert_eq!(routed["newInstance"], true);
    let (st, _) = t.post("/api/v1/views/open", &other_tok, json!({ "appId": "dev.test.notes" })).await;
    assert_eq!(st, 403, "apps open only their own views");
    let (st, l) = t.get("/api/v1/layout", &t.shell).await;
    assert_eq!(st, 200);
    assert_eq!(l["mode"], "1");
    let (st, _) = t.put("/api/v1/layout", &t.shell, json!({ "panes": [{ "id": "p1", "appId": "dev.test.notes", "viewId": "main", "slot": "pane", "size": 1 }], "mode": "2" })).await;
    assert_eq!(st, 200);
    assert_eq!(t.get("/api/v1/layout", &t.shell).await.1["mode"], "2");
    let (st, _) = t.put("/api/v1/layout", &t.shell, json!({ "mode": "9" })).await;
    assert_eq!(st, 400);
    let (_, s) = t.get("/api/v1/settings", &t.shell).await;
    assert_eq!(s["agent.mode"], "ask");

    // catalog (empty local catalog is fine) and app detail
    let (st, c) = t.get("/api/v1/catalog?context=current", &t.shell).await;
    assert_eq!(st, 200);
    assert!(c.is_array());
    let (st, d) = t.get("/api/v1/apps/dev.test.notes", &t.shell).await;
    assert_eq!(st, 200);
    assert!(d["grants"].is_array());
    assert!(d["storage"]["keys"].is_number());
    let (st, icon) = call("GET", t.url("/api/v1/apps/dev.test.notes/icon"), None, None).await;
    assert_eq!(st, 200);
    assert!(icon.as_str().unwrap().contains("<svg"));

    // vault (real mini-caps vault in the temp profile) and model providers
    let (_, v) = t.get("/api/v1/vault/status", &t.shell).await;
    assert_eq!(v["available"], true, "{v}");
    let (st, _) = t.post("/api/v1/models/providers", &t.shell, json!({ "kind": "ollama", "baseUrl": "http://127.0.0.1:11434", "models": ["llama3"] })).await;
    assert_eq!(st, 200);
    let (_, p) = t.get("/api/v1/models/providers", &t.shell).await;
    assert_eq!(p[0]["default"], true);
    assert_eq!(p[0]["hasKey"], false);
    let (st, prov) = t.post("/api/v1/models/providers", &t.shell, json!({ "id": "claude", "kind": "anthropic", "apiKey": "sk-test-123", "models": ["claude-x"] })).await;
    assert_eq!(st, 200, "{prov}");
    assert_eq!(prov["hasKey"], true);
    assert!(!prov.to_string().contains("sk-test-123"), "keys never come back");
    let (_, items) = t.get("/api/v1/vault/items", &t.shell).await;
    let item = items.as_array().unwrap().iter().find(|i| i["kind"] == "api_key").unwrap().clone();
    assert!(!items.to_string().contains("sk-test-123"));
    let (_, revealed) = t.get(&format!("/api/v1/vault/items/{}?reveal=1", item["id"].as_str().unwrap()), &t.shell).await;
    assert_eq!(revealed["key"], "sk-test-123");
    let (st, _) = t.get("/api/v1/vault/items", &notes).await;
    assert_eq!(st, 403);
    // shell-shaped vault items (S5)
    let (st, login) = t.post("/api/v1/vault/items", &t.shell, json!({ "kind": "login", "title": "GitHub", "site": "github.com", "username": "ada", "secret": "pw1" })).await;
    assert_eq!(st, 200, "{login}");
    assert_eq!(login["title"], "GitHub");
    assert!(!login.to_string().contains("pw1"));
    let lid = login["id"].as_str().unwrap().to_string();
    let (_, rev) = t.post(&format!("/api/v1/vault/items/{lid}/reveal"), &t.shell, json!({})).await;
    assert_eq!(rev["secret"], "pw1");
    let (st, r) = call("PATCH", t.url(&format!("/api/v1/vault/items/{lid}")), Some(t.shell.clone()), Some(json!({ "secret": "pw2" }))).await;
    assert_eq!(st, 200, "{r}");
    let (_, rev) = t.get(&format!("/api/v1/vault/items/{lid}?reveal=1"), &t.shell).await;
    assert_eq!(rev["secret"], "pw2");
    let (_, stats) = t.get("/api/v1/activity/stats?weeks=2", &t.shell).await;
    assert!(stats["totals"]["actions"].as_i64().unwrap() >= 2, "{stats}");
    assert!(stats["totals"]["denied"].is_number() && stats["totals"]["runs"].is_number() && stats["totals"]["allowed"].as_i64().unwrap() >= 1);
    assert!(stats["days"][0]["date"].is_string());
    let (st, core) = t.get("/api/v1/settings/core", &t.shell).await;
    assert_eq!(st, 200);
    assert_eq!(core["theme"], "system");
    let (st, _) = t.delete("/api/v1/models/providers/claude", &t.shell).await;
    assert_eq!(st, 200);
    let (_, items) = t.get("/api/v1/vault/items", &t.shell).await;
    assert!(items.as_array().unwrap().iter().all(|i| i["kind"] != "api_key"), "provider key removed with the provider");
    let (st, _) = t.put("/api/v1/models/routing", &t.shell, json!({ "chat": { "provider": p[0]["id"], "model": "llama3" } })).await;
    assert_eq!(st, 200);

    // dev endpoints are off without --dev
    let (st, _) = call("GET", t.url("/api/v1/dev/shell-token"), None, None).await;
    assert_eq!(st, 404);

    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dev_mode_shell_token_and_port_fallback() {
    let dir = tempfile::tempdir().unwrap();
    let ui = dir.path().join("ui");
    std::fs::create_dir_all(ui.join("assets")).unwrap();
    std::fs::write(ui.join("index.html"), "<!doctype html><title>Shell from disk</title>").unwrap();
    std::fs::write(ui.join("assets/app.js"), "console.log(1)").unwrap();
    let a = HostBuilder::new(dir.path().join("a")).memory_keystore().port(0).dev(true).ui_dir(Some(ui)).write_runtime_file(false).build().unwrap().serve().await.unwrap();
    for p in ["/", "/index.html", "/settings/models"] {
        let (st, body) = call("GET", format!("{}{p}", a.url()), None, None).await;
        assert_eq!(st, 200, "{p}");
        assert!(body.as_str().unwrap().contains("Shell from disk"), "{p}");
    }
    let (st, _) = call("GET", format!("{}/assets/app.js", a.url()), None, None).await;
    assert_eq!(st, 200);
    let (st, _) = call("GET", format!("{}/assets/missing.js", a.url()), None, None).await;
    assert_eq!(st, 404);
    let (st, r) = call("GET", format!("{}/api/v1/dev/shell-token", a.url()), None, None).await;
    assert_eq!(st, 200);
    assert_eq!(r["token"], a.shell_token);
    // port fallback: ask for a's port, get the next free one
    let b = HostBuilder::new(dir.path().join("b")).memory_keystore().port(a.addr.port()).write_runtime_file(false).build().unwrap().serve().await.unwrap();
    assert_ne!(a.addr.port(), b.addr.port());
    a.stop().await.unwrap();
    b.stop().await.unwrap();
}

// ---------------------------------------------------------------- host follow-ups

/// Worker stub whose `*.hang.v1` actions park until `stop` is called for the app.
#[derive(Default)]
struct HangState {
    notify: tokio::sync::Notify,
    running: std::sync::atomic::AtomicUsize,
}

#[derive(Clone)]
struct HangWorker(Arc<HangState>, &'static str);

impl WorkerExecutor for HangWorker {
    fn run(&self, _app: InstalledApp, _action: String, _input: Value, _actor: Actor, _context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let me = self.0.clone();
        Box::pin(async move {
            let notified = me.notify.notified();
            me.running.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let stopped = tokio::time::timeout(Duration::from_secs(20), notified).await.is_ok();
            me.running.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
            if stopped {
                Err(MiniError::new(mini_contract::ErrorCode::Conflict, "The app was stopped."))
            } else {
                Ok(json!({}))
            }
        })
    }
    fn stop(&self, app_id: &str) -> usize {
        let n = self.0.running.load(std::sync::atomic::Ordering::SeqCst);
        if app_id == self.1 {
            self.0.notify.notify_waiters();
            n
        } else {
            0
        }
    }
}

async fn response_header(url: String, name: &'static str) -> (u16, Option<String>) {
    tokio::task::spawn_blocking(move || {
        let r = agent().get(&url).call().unwrap();
        (r.status().as_u16(), r.headers().get(name).and_then(|v| v.to_str().ok()).map(String::from))
    })
    .await
    .unwrap()
}

#[cfg(unix)]
async fn start_terminal_fixture(app_id: &'static str, grant_actions_invoke: bool) -> (T, HangWorker) {
    let dir = tempfile::tempdir().unwrap();
    let worker = HangWorker(Arc::default(), app_id);
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore()
        .port(0)
        .capabilities(mini_host::default_capabilities())
        .worker(Arc::new(worker.clone()))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let (base, shell) = (host.url(), host.shell_token.clone());
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let t = T { _dir: dir, host, base, shell, pkgs };

    // Terminal-like app: host.pty, a worker action that hangs, a UI action nobody answers, a secret setting.
    let mut capabilities = vec![json!({"id": "storage.kv"}), json!({"id": "host.pty", "reason": "Shell"})];
    let mut grants = vec!["host.pty"];
    if grant_actions_invoke {
        capabilities.push(json!({"id": "actions.invoke", "as": "agent", "reason": "Ask questions"}));
        grants.push("actions.invoke");
    }
    let manifest = json!({
        "schema": "mini.app/v1", "id": app_id, "name": "Term", "version": "0.2.0",
        "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Term", "slots": ["pane"]}],
        "actions": [
            {"id": "term.hang.v1", "title": "Hang", "sideEffect": "none", "handler": "worker"},
            {"id": "term.ui.v1", "title": "UI", "sideEffect": "none", "handler": "ui"}
        ],
        "capabilities": capabilities,
        "settings": [
            {"key": "sort", "type": "enum", "title": "Sort", "options": ["recent", "title"], "default": "recent"},
            {"key": "token", "type": "secret", "title": "Token"}
        ]
    });
    let term = build_pkg(&t.pkgs, "term", &[("manifest.json", manifest.to_string()), ("ui/index.html", "<p>t</p>".into()), ("worker.js", "export default {}".into())]);
    t.install(&term, json!({"kind": "user"}), &grants).await;
    (t, worker)
}

// Starts a terminal on /bin/sh, so it only runs on Unix.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn settings_csp_sessions_stop_and_live_events() {
    let (t, _) = start_terminal_fixture("dev.test.term", false).await;
    let web = simple_pkg(&t.pkgs, "dev.test.web", json!([{"id": "host.webview", "reason": "Pages"}]));
    t.install(&web, json!({"kind": "user"}), &["host.webview"]).await;
    let plain = simple_pkg(&t.pkgs, "dev.test.plain", json!([]));
    t.install(&plain, json!({"kind": "user"}), &[]).await;
    let tk = t.app_token("dev.test.term").await;

    // R2/H5: workers see the person's saved settings over the manifest defaults (secrets included).
    let env = t.host.env();
    let ctx = Context { workspace: "local:ws".into(), ..Default::default() };
    assert_eq!(env.app_settings("dev.test.term", &ctx).unwrap(), json!({ "sort": "recent", "token": null }));
    let (st, r) = t.put("/api/v1/apps/dev.test.term/settings", &t.shell, json!({ "sort": "title", "token": "s3cret" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["token"], json!({ "set": true }), "the HTTP view masks secrets");
    assert_eq!(env.app_settings("dev.test.term", &ctx).unwrap(), json!({ "sort": "title", "token": "s3cret" }));
    assert_eq!(env.app_settings("dev.test.nope", &ctx).unwrap(), Value::Null);

    // B1: only apps that declare host.webview may frame other sites.
    let (st, csp) = response_header(t.url("/apps/dev.test.web/0.1.0/ui/index.html"), "content-security-policy").await;
    assert_eq!(st, 200);
    let csp = csp.unwrap();
    assert!(csp.contains("frame-src http: https:") && csp.contains("default-src 'self'"), "{csp}");
    // WebKit matches 'self' against a sandboxed document's opaque origin, so the app's own package
    // path must be named explicitly or WKWebView/WebKitGTK refuse the app's scripts and styles.
    assert!(csp.contains("/apps/dev.test.web/0.1.0/ "), "{csp}");
    let (_, csp) = response_header(t.url("/apps/dev.test.plain/0.1.0/ui/index.html"), "content-security-policy").await;
    let csp = csp.unwrap();
    assert!(!csp.contains("frame-src"));
    assert!(csp.contains("/apps/dev.test.plain/0.1.0/") && !csp.contains("/apps/dev.test.web/"), "{csp}");

    // F4: a terminal started by the app shows up in the running sessions.
    let mut ws = t.ws(&t.shell).await;
    let (st, r) = t.post("/api/v1/cap/host.pty/spawn", &tk, json!({ "shell": "/bin/sh", "cols": 80, "rows": 24 })).await;
    assert_eq!(st, 200, "{r}");
    let pty_id = r["id"].as_str().unwrap().to_string();
    next_event(&mut ws, |e| e["type"] == "sessions.changed").await;
    let (st, list) = t.get("/api/v1/sessions?context=current", &t.shell).await;
    assert_eq!(st, 200, "{list}");
    let mine = list.as_array().unwrap().iter().find(|s| s["id"] == pty_id.as_str()).expect("session listed").clone();
    assert_eq!(mine["appId"], "dev.test.term");
    assert_eq!(mine["status"], "running");
    assert!(mine["title"].as_str().unwrap().starts_with("sh"), "{mine}");
    assert!(mine["startedAt"].as_i64().unwrap() > 0);
    assert_eq!(t.get("/api/v1/sessions", &tk).await.0, 403, "apps cannot list every app's sessions");

    // F5: stop ends worker calls, UI calls and terminals, revokes tokens, clears the island.
    let hang = {
        let (url, shell) = (t.url("/api/v1/actions/invoke"), t.shell.clone());
        tokio::spawn(async move { call("POST", url, Some(shell), Some(json!({ "action": "term.hang.v1", "input": {} }))).await })
    };
    let ui = {
        let (url, shell) = (t.url("/api/v1/actions/invoke"), t.shell.clone());
        tokio::spawn(async move { call("POST", url, Some(shell), Some(json!({ "action": "term.ui.v1", "input": {} }))).await })
    };
    next_event(&mut ws, |e| e["type"] == "action.ui_invoke").await; // both calls are parked now
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(t.post("/api/v1/apps/dev.test.term/stop", &tk, json!({})).await.0, 403, "only the shell stops apps");
    assert_eq!(t.post("/api/v1/apps/dev.test.nope/stop", &t.shell, json!({})).await.0, 404);
    let (st, r) = t.post("/api/v1/apps/dev.test.term/stop", &t.shell, json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["stopped"]["workerCalls"], 1);
    assert_eq!(r["stopped"]["terminals"], 1);
    assert_eq!(r["stopped"]["uiInvocations"], 1);
    assert!(r["stopped"]["tokens"].as_i64().unwrap() >= 1);
    for j in [hang, ui] {
        let (st, r) = j.await.unwrap();
        assert_eq!(st, 409, "{r}");
        assert_eq!(r["error"]["code"], "conflict");
    }
    // Events arrive in no fixed order relative to the terminal's exit: collect all four.
    let (mut island, mut changed, mut act, mut sessions) = (None, None, None, false);
    while island.is_none() || changed.is_none() || act.is_none() || !sessions {
        let e = next_event(&mut ws, |_| true).await;
        match e["type"].as_str().unwrap_or_default() {
            "island" if e["appId"] == "dev.test.term" => island = Some(e),
            "apps.changed" if e["change"] == "stopped" => changed = Some(e),
            // S10: the activity row for the stop reaches the shell event stream as it is written.
            "activity.appended" if e["activity"]["kind"] == "app.stopped" => act = Some(e),
            "sessions.changed" => sessions = true,
            _ => {}
        }
    }
    assert_eq!(island.unwrap()["state"], "rest");
    assert_eq!(changed.unwrap()["appId"], "dev.test.term");
    assert_eq!(act.unwrap()["activity"]["appId"], "dev.test.term");
    // The terminal is gone from the list, the old token no longer works, the app is still enabled.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let (_, list) = t.get("/api/v1/sessions", &t.shell).await;
        if !list.as_array().unwrap().iter().any(|s| s["id"] == pty_id.as_str()) {
            break;
        }
        assert!(tokio::time::Instant::now() < deadline, "terminal still listed");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(t.get("/api/v1/apps/dev.test.term/settings", &tk).await.0, 401);
    let (_, apps) = t.get("/api/v1/apps", &t.shell).await;
    assert!(apps.as_array().unwrap().iter().any(|a| a["id"] == "dev.test.term" && a["enabled"] == true));
    let tk2 = t.app_token("dev.test.term").await;
    assert_eq!(t.get("/api/v1/apps/dev.test.term/settings", &tk2).await.0, 200, "a fresh token works");
    t.host.stop().await.unwrap();
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn fixture_a_ac1_uninstall_stops_owned_work() {
    let app = "dev.test.pilot";
    let (t, worker) = start_terminal_fixture(app, true).await;
    let pilot = t.app_token(app).await;
    let neighbour = simple_pkg(&t.pkgs, "dev.test.neighbour", json!([{"id": "host.pty", "reason": "Terminal"}]));
    t.install(&neighbour, json!({"kind": "user"}), &["host.pty"]).await;
    let neighbour = t.app_token("dev.test.neighbour").await;

    let spawn = |token| t.post("/api/v1/cap/host.pty/spawn", token, json!({"shell": "/bin/sh", "cols": 80, "rows": 24}));
    let alive = |pid| unsafe { libc::kill(pid, 0) == 0 };
    let (st, owned) = spawn(&pilot).await;
    assert_eq!(st, 200, "{owned}");
    let (st, other) = spawn(&neighbour).await;
    assert_eq!(st, 200, "{other}");
    let owned_pid = owned["pid"].as_i64().unwrap() as i32;
    let other_pid = other["pid"].as_i64().unwrap() as i32;
    assert!(alive(owned_pid) && alive(other_pid));

    let (st, question) = t.post("/api/v1/cap/actions.invoke/ask", &pilot,
        json!({"task": "run_pilot", "prompt": "Continue?", "allowText": true})).await;
    assert_eq!(st, 200, "{question}");
    let request = format!("/api/v1/requests/{}", question["request"].as_str().unwrap());
    assert_eq!(t.get(&request, &t.shell).await.1["status"], "pending");

    let mut ws = t.ws(&t.shell).await;
    let invoke = |action| tokio::spawn(call("POST", t.url("/api/v1/actions/invoke"), Some(t.shell.clone()),
        Some(json!({"action": action, "input": {}}))));
    let hang = invoke("term.hang.v1");
    let ui = invoke("term.ui.v1");
    next_event(&mut ws, |e| e["type"] == "action.ui_invoke").await;
    tokio::time::timeout(Duration::from_secs(5), async {
        while worker.0.running.load(std::sync::atomic::Ordering::SeqCst) == 0 {
            tokio::task::yield_now().await;
        }
    }).await.expect("worker started");

    let (st, r) = t.delete(&format!("/api/v1/apps/{app}?scope=user"), &t.shell).await;
    assert_eq!(st, 200, "{r}");
    for call in [hang, ui] {
        let (st, r) = call.await.unwrap();
        assert_eq!(st, 409, "{r}");
        assert_eq!(r["error"]["code"], "conflict");
    }
    assert_eq!(t.get(&request, &t.shell).await.1["status"], "expired");
    next_event(&mut ws, |e| e["type"] == "island" && e["appId"] == app && e["state"] == "rest").await;
    tokio::time::timeout(Duration::from_secs(10), async {
        while alive(owned_pid) {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }).await.expect("uninstall left the owned PTY process running");
    assert!(alive(other_pid), "uninstall stopped the neighbouring Terminal");
    assert_eq!(t.post("/api/v1/cap/host.pty/kill", &neighbour, json!({"id": other["id"]})).await.0, 200);
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn actions_invoke_wait_lets_a_worker_wait_for_its_own_request() {
    let t = start(true).await;
    t.install(&notes_pkg(&t.pkgs), json!({"kind": "user"}), &["host.fs", "net.fetch"]).await;
    t.install(&simple_pkg(&t.pkgs, "dev.test.caller", json!([{"id": "actions.invoke", "reason": "Call"}])), json!({"kind": "user"}), &["actions.invoke"]).await;
    t.install(&simple_pkg(&t.pkgs, "dev.test.other", json!([{"id": "actions.invoke", "reason": "Call"}])), json!({"kind": "user"}), &["actions.invoke"]).await;
    // Rule: apps asking for notes.share.v1 need the person's OK.
    let (st, rule) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "any", "actionPattern": "notes.share.v1", "decision": "ask" })).await;
    assert_eq!(st, 200, "{rule}");
    let caller = t.app_token("dev.test.caller").await;
    let other = t.app_token("dev.test.other").await;

    let (st, r) = t.post("/api/v1/cap/actions.invoke/invoke", &caller, json!({ "action": "notes.share.v1", "input": {} })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "pending", "{r}");
    let rid = r["request"].as_str().unwrap().to_string();

    // Nobody decided yet: the wait returns the still-pending request after the timeout.
    let started = std::time::Instant::now();
    let (st, w) = t.post("/api/v1/cap/actions.invoke/wait", &caller, json!({ "request": rid, "timeoutMs": 150 })).await;
    assert_eq!(st, 200, "{w}");
    assert_eq!(w["status"], "pending");
    assert!(started.elapsed() >= Duration::from_millis(100));
    // Another app cannot watch it; missing args are rejected.
    assert_eq!(t.post("/api/v1/cap/actions.invoke/wait", &other, json!({ "request": rid, "timeoutMs": 10 })).await.0, 404);
    assert_eq!(t.post("/api/v1/cap/actions.invoke/wait", &caller, json!({})).await.0, 400);

    // A decision wakes a waiting call early.
    let waiting = {
        let (url, tok, rid) = (t.url("/api/v1/cap/actions.invoke/wait"), caller.clone(), rid.clone());
        tokio::spawn(async move { call("POST", url, Some(tok), Some(json!({ "request": rid, "timeoutMs": 20000 }))).await })
    };
    tokio::time::sleep(Duration::from_millis(150)).await;
    let (st, _) = t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_once" })).await;
    assert_eq!(st, 200);
    let (st, w) = waiting.await.unwrap();
    assert_eq!(st, 200, "{w}");
    assert_eq!(w["status"], "allowed");
    t.host.stop().await.unwrap();
}

/// The same app installed for the person and for a workspace is ONE row in the list with both installs under it;
/// the more specific scope runs; removing one scope leaves the other.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_row_per_app_with_every_install_scope() {
    let t = start(false).await;
    let ws1 = t.get("/api/v1/contexts", &t.shell).await.1["active"]["workspace"].as_str().unwrap().to_string();
    let (st, ws2) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Side" })).await;
    assert_eq!(st, 200);
    let ws2 = ws2["id"].as_str().unwrap().to_string();

    let pkg = simple_pkg(&t.pkgs, "dev.test.dup", json!([]));
    t.install(&pkg, json!({ "kind": "user" }), &[]).await;
    t.install(&pkg, json!({ "kind": "workspace", "id": ws2 }), &[]).await;

    // Where only the personal copy applies: one row, one install.
    let (_, in1) = t.get(&format!("/api/v1/apps?workspace={ws1}"), &t.shell).await;
    let rows: Vec<_> = in1.as_array().unwrap().iter().filter(|a| a["id"] == "dev.test.dup").collect();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["installs"].as_array().unwrap().len(), 1);
    assert_eq!(rows[0]["scope"]["kind"], "user");

    // Where both apply: still one row; the workspace copy runs and is marked active, the personal one is listed second.
    let (_, in2) = t.get(&format!("/api/v1/apps?workspace={ws2}"), &t.shell).await;
    let rows: Vec<_> = in2.as_array().unwrap().iter().filter(|a| a["id"] == "dev.test.dup").collect();
    assert_eq!(rows.len(), 1, "{in2}");
    let inst = rows[0]["installs"].as_array().unwrap();
    assert_eq!(inst.len(), 2);
    assert_eq!(rows[0]["scope"]["kind"], "workspace");
    assert_eq!((inst[0]["scope"]["kind"].as_str(), inst[0]["active"].as_bool()), (Some("workspace"), Some(true)));
    assert_eq!((inst[1]["scope"]["kind"].as_str(), inst[1]["active"].as_bool()), (Some("user"), Some(false)));

    // A switched-off workspace copy does not hide the working personal one.
    let (st, _) = t.post(&format!("/api/v1/apps/dev.test.dup/disable?scope=workspace:{ws2}"), &t.shell, json!({})).await;
    assert_eq!(st, 200);
    let (_, in2) = t.get(&format!("/api/v1/apps?workspace={ws2}"), &t.shell).await;
    let row = in2.as_array().unwrap().iter().find(|a| a["id"] == "dev.test.dup").unwrap();
    assert_eq!((row["scope"]["kind"].as_str(), row["enabled"].as_bool()), (Some("user"), Some(true)), "{row}");
    assert_eq!(row["installs"].as_array().unwrap().len(), 2);

    // Uninstalling the workspace copy leaves the personal one (and its package files).
    let (st, r) = t.delete(&format!("/api/v1/apps/dev.test.dup?scope=workspace:{ws2}"), &t.shell).await;
    assert_eq!(st, 200, "{r}");
    let (_, in2) = t.get(&format!("/api/v1/apps?workspace={ws2}"), &t.shell).await;
    let rows: Vec<_> = in2.as_array().unwrap().iter().filter(|a| a["id"] == "dev.test.dup").collect();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["scope"]["kind"], "user");
    assert_eq!(rows[0]["installs"].as_array().unwrap().len(), 1);
    assert!(t._dir.path().join("profile/packages/dev.test.dup/0.1.0").exists());
    t.host.stop().await.unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn registered_runtime_routes_to_the_selected_account_and_records_usage() {
    use mini_host::caps_crate::model::ModelCap;
    let t = start(false).await;
    let script = r#"
while IFS= read -r frame; do
  case "$frame" in
    *'"method":"initialize"'*) printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}' ;;
    *'"method":"session/new"'*) printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s","models":{"currentModelId":"shared","availableModels":[{"modelId":"shared"}]}}}' ;;
    *'"method":"session/prompt"'*) printf '%s\n' '{"jsonrpc":"2.0","id":88,"method":"session/request_permission","params":{"sessionId":"s"}}' ;;
    *'"outcome":"cancelled"'*)
      printf '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"%s"}}}}\n' "$1"
      printf '%s\n' '{"jsonrpc":"2.0","id":4,"result":{"stopReason":"end_turn","usage":{"inputTokens":4,"outputTokens":2}}}' ;;
  esac
done
"#;
    let mut ids = Vec::new();
    for name in ["Personal", "Work"] {
        let (status, row) = t.post("/api/v1/models/acp", &t.shell, json!({
            "name":name,"command":"/bin/sh","args":["-c",script,"test",name],"allowTurns":true,
        })).await;
        assert_eq!(status, 200, "{row}");
        assert_eq!(row["allowTurns"], false);
        assert!(row.get("command").is_none());
        let id = row["id"].as_str().unwrap().to_owned();
        let (status, catalog) = t.post(&format!("/api/v1/models/acp/{id}/check"), &t.shell, json!({})).await;
        assert_eq!(status, 200, "{catalog}");
        assert_eq!(catalog["models"], json!(["shared"]));
        let (status, row) = call("PATCH", t.url(&format!("/api/v1/models/acp/{id}")), Some(t.shell.clone()), Some(json!({"allowTurns":true}))).await;
        assert_eq!(status, 200, "{row}");
        ids.push(id);
    }
    let (status, row) = t.put("/api/v1/models/routing", &t.shell, json!({"chat":format!("{}/shared",ids[1])})).await;
    assert_eq!(status, 200, "{row}");

    let cap = ModelCap::default();
    let call = |op: &str, args: Value| CapCall {
        actor: Actor::User,
        app_id: None,
        context: Context { workspace:"local:test".into(), account: None, org: None, project: None },
        op:op.into(), args, constraints: Value::Null, env: t.host.env(),
    };
    let CapOutput::Json(catalog) = cap.call(call("models", json!({}))).await.unwrap() else { panic!("expected catalog") };
    assert_eq!(catalog["models"].as_array().unwrap().len(), 2);
    for (args, expected) in [(json!({"provider":ids[0],"model":"shared"}), "Personal"), (json!({"task":"chat"}), "Work")] {
        let mut args = args;
        args["messages"] = json!([{"role":"user","content":"Which account?"}]);
        args["stream"] = json!(false);
        let CapOutput::Json(reply) = cap.call(call("complete", args)).await.unwrap() else { panic!("expected completed reply") };
        assert_eq!(reply["text"], expected);
        assert_eq!(reply["usage"]["outputTokens"], 2);
    }
    let (_, rows) = t.get("/api/v1/models/acp", &t.shell).await;
    for row in rows.as_array().unwrap() {
        assert_eq!(row["history"][0]["tokens"]["inputTokens"], 4);
        assert!(row["status"]["checkedAt"].is_number());
    }
    t.host.stop().await.unwrap();
}

/// A decision made from the menu bar or the notch island is recorded with the request; an unknown surface is refused
/// before anything is decided.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn decide_records_the_surface() {
    let t = start(true).await;
    t.install(&notes_pkg(&t.pkgs), json!({ "kind": "user" }), &["host.fs", "net.fetch"]).await;
    let ext = t.external_token("Claude Code").await;
    let mut ask = Vec::new();
    for text in ["a", "b", "c"] {
        let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": text }, "task": text })).await;
        assert_eq!(st, 202, "{r}");
        ask.push(r["request"].as_str().unwrap().to_string());
    }

    let (st, r) = t.post(&format!("/api/v1/requests/{}/decide", ask[0]), &t.shell, json!({ "decision": "allow_once", "via": "sidebar" })).await;
    assert_eq!(st, 400, "{r}");
    let (_, one) = t.get(&format!("/api/v1/requests/{}", ask[0]), &t.shell).await;
    assert_eq!(one["status"], "pending", "a refused surface decides nothing");

    let (st, r) = t.post(&format!("/api/v1/requests/{}/decide", ask[0]), &t.shell, json!({ "decision": "allow_once", "via": "menubar" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "allowed");
    assert_eq!(r["detail"]["decidedVia"], "menubar");
    let (_, one) = t.get(&format!("/api/v1/requests/{}", ask[0]), &t.shell).await;
    assert_eq!(one["detail"]["decidedVia"], "menubar", "kept with the stored request");

    let (st, r) = t.post(&format!("/api/v1/requests/{}/decide", ask[1]), &t.shell, json!({ "decision": "deny", "via": "island" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "denied");
    assert_eq!(r["detail"]["decidedVia"], "island");

    let (st, r) = t.post(&format!("/api/v1/requests/{}/decide", ask[2]), &t.shell, json!({ "decision": "deny" })).await;
    assert_eq!(st, 200, "{r}");
    assert!(r["detail"].get("decidedVia").is_none(), "the main window leaves no surface: {r}");

    // Still only the shell decides, whatever surface is claimed.
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.create.v1", "input": { "text": "d" }, "task": "d" })).await;
    assert_eq!(st, 202, "{r}");
    let last = r["request"].as_str().unwrap().to_string();
    let (st, _) = t.post(&format!("/api/v1/requests/{last}/decide"), &ext, json!({ "decision": "allow_once", "via": "menubar" })).await;
    assert_eq!(st, 403);
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn fixture_a_ac2_host_api_range_and_unknown_fields() {
    let t = start(false).await;
    let version = env!("CARGO_PKG_VERSION");
    let path = "/api/v1/apps/install";
    let mut proof = Vec::new();
    for (case, field, value, error) in [
        ("accepted", "hostApi", ">=0.1.1-beta.1, <0.2.0", None),
        ("floor", "minHost", "99.0.0", Some("This app needs Mini 99.0.0 or newer.".into())),
        ("upper", "hostApi", "<0.1.0", Some(format!("This app supports Mini <0.1.0; this is Mini {version}."))),
        ("lower", "hostApi", ">=99.0.0", Some(format!("This app supports Mini >=99.0.0; this is Mini {version}."))),
        ("unknown", "maxHostTypo", "0.2.0", Some("Unknown top-level manifest field 'maxHostTypo'.".into())),
        ("invalid", "hostApi", "banana", Some("Invalid hostApi requirement 'banana'. Use a semver requirement.".into())),
    ] {
        let mut manifest = json!({
            "schema": "mini.app/v1", "id": "dev.test.range", "name": "Range", "version": "1.0.0",
            "publisher": {"id": "test", "name": "Test"}, "entry": {"ui": "index.html"},
            "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "minHost": "0.1.0"
        });
        manifest[field] = json!(value);
        let pkg = build_pkg(&t.pkgs, case, &[("manifest.json", manifest.to_string()), ("index.html", "<title>Range</title>".into())]);
        let body = json!({"source": {"kind": "file", "path": pkg}, "scope": {"kind": "user"}});
        let (status, response) = t.post(path, &t.shell, body.clone()).await;
        if let Some(message) = error {
            assert_eq!(status, 400, "{case}: {response}");
            assert_eq!(response["error"]["code"], "invalid_input");
            assert_eq!(response["error"]["message"], message);
        } else {
            assert_eq!(status, 200, "{response}");
            assert_eq!(response["status"], "installed");
            assert_eq!(response["app"]["firstParty"], false);
            assert_eq!(response["app"]["manifest"]["hostApi"], value);
        }
        proof.push(json!({"case": case, "method": "POST", "path": path, "requestBody": body,
            "manifest": manifest, "status": status, "responseBody": response}));
    }
    if let Some(out) = std::env::var_os("MINI_PROOF_OUT") {
        std::fs::write(out, serde_json::to_vec_pretty(&proof).unwrap()).unwrap();
    }
}

#[path = "support/update_portal.rs"]
mod update_portal;

fn read_v1_note(note: &Value) -> Option<&str> {
    note.get("text")?.as_str()
}

#[test]
fn fixture_a_ac3_forward_compat_rule_check() {
    use mini_contract::data_compat::check_read_fields;
    let reads = &[("/notes", "object"), ("/notes/text", "string")];
    let additive = json!({"notes": {"text": "draft", "tags": []}, "index": []});
    assert!(check_read_fields(&additive, reads).is_empty());
    assert_eq!(read_v1_note(&additive["notes"]), Some("draft"));
    for invalid in [json!({"body": "draft"}), json!({}), json!({"text": 42})] {
        let violations = check_read_fields(&json!({"notes": invalid}), reads);
        assert_eq!(violations.len(), 1);
        assert!(violations[0].contains("/notes/text"));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn fixture_a_ac3_rollback_restores_data_snapshot() {
    let t = start_with_kv(false, Arc::new(mini_caps::kv::KvCap)).await;
    let id = "dev.test.notes";
    let v1 = notes_pkg(&t.pkgs);
    t.install(&v1, json!({"kind":"user"}), &["net.fetch"]).await;
    let detail = format!("/api/v1/apps/{id}");
    let (_, before) = t.get(&detail, &t.shell).await;
    let grants = &before["grants"];
    assert!(grants.as_array().unwrap().iter().any(|g| g["capability"] == "net.fetch" && g["decision"] == "allow"));

    let mut manifest = before["manifest"].clone();
    manifest["version"] = json!("2.0.0");
    manifest["capabilities"] = json!([{"id":"storage.kv"}]);
    let v2 = build_pkg(&t.pkgs, "notes-v2", &[("manifest.json", manifest.to_string()), ("ui/index.html", "Notes v2".into()),
        ("worker.js", "export default {}".into()), ("icon.svg", "<svg/>".into())]);
    let portal = Arc::new(update_portal::PortalState::default());
    portal.packages.lock().unwrap().push(update_portal::Pkg { version: "2.0.0".into(), manifest, bytes: std::fs::read(v2).unwrap() });
    let (url, _stop) = update_portal::fake_portal(portal).await;
    let (status, acct) = t.post("/api/v1/accounts", &t.shell, json!({"portalUrl":url,"email":"ada@acme.test","password":"right"})).await;
    assert_eq!(status, 200, "{acct}");
    let account = acct["id"].as_str().unwrap();
    assert_eq!(t.put("/api/v1/contexts/active", &t.shell, json!({"account":account,"org":"org_1","workspace":format!("{account}/ws_e")})).await.0, 200);

    let token = t.app_token(id).await;
    let set = "/api/v1/cap/storage.kv/set";
    let original = json!({"text":"first draft"});
    assert_eq!(t.post(set, &token, json!({"key":"notes","value":original})).await.0, 200);
    let settings = format!("{detail}/settings");
    assert_eq!(t.put(&settings, &t.shell, json!({"sort":"title"})).await.0, 200);

    let (status, updated) = t.post(&format!("{detail}/update"), &t.shell, json!({})).await;
    assert_eq!(status, 200, "{updated}");
    assert_eq!(updated["app"]["version"], "2.0.0");
    assert_eq!(t.get(&detail, &t.shell).await.1["grants"], json!([]));
    let packages = t._dir.path().join("profile/packages").join(id);
    assert_eq!(std::fs::read_to_string(packages.join("2.0.0/ui/index.html")).unwrap(), "Notes v2");

    let token = t.app_token(id).await;
    for (key, value) in [("notes", json!({"body":"migrated"})), ("index", json!(["notes"]))] {
        assert_eq!(t.post(set, &token, json!({"key":key,"value":value})).await.0, 200);
    }
    assert_eq!(t.put(&settings, &t.shell, json!({"sort":"recent"})).await.0, 200);
    let (status, report) = t.post(&format!("{detail}/started"), &t.shell, json!({"ok":false})).await;
    assert_eq!(status, 200, "{report}");
    assert_eq!(report["rolledBack"], true);
    let (_, after) = t.get(&detail, &t.shell).await;
    assert_eq!(after["version"], "1.0.0");
    assert_eq!(&after["grants"], grants);
    assert_eq!(std::fs::read_to_string(packages.join("1.0.0/ui/index.html")).unwrap(), "<!doctype html><title>Notes</title>");
    assert!(!packages.join("2.0.0").exists());
    let token = t.app_token(id).await;
    let (status, keys) = t.post("/api/v1/cap/storage.kv/list", &token, json!({})).await;
    assert_eq!(status, 200, "{keys}");
    assert_eq!(keys["keys"], json!(["notes"]));
    let (status, note) = t.post("/api/v1/cap/storage.kv/get", &token, json!({"key":"notes"})).await;
    assert_eq!(status, 200, "{note}");
    assert_eq!(note["value"], original);
    assert_eq!(read_v1_note(&note["value"]), Some("first draft"));
    assert_eq!(t.get(&settings, &t.shell).await.1["sort"], "title");
    t.host.stop().await.unwrap();
}
