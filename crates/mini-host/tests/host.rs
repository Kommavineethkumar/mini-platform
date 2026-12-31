//! Integration tests: start the host on port 0 with a temp profile and drive it over real HTTP/WS.

use futures_util::{SinkExt, StreamExt};
use mini_contract::{
    Actor, BoxFuture, CapCall, CapOutput, Capability, Context, ErrorCode, HostEnv, InstalledApp, MiniError, MiniResult, SideEffect,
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
                "get" => json!({ "value": env.kv_get(&ns, &key)?, "workspace": call.context.workspace }),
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
    start_role(worker, kv, "server").await
}

async fn start_role(worker: bool, kv: Arc<dyn Capability>, role: &str) -> T {
    let dir = tempfile::tempdir().unwrap();
    let mut b = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).role(role).capability(kv).ui_dir(None);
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
            {"id": "notes.sync.v1", "title": "Sync notes", "input": {"type": "object", "properties": {"url": {"type": "string"}}}, "sideEffect": "external", "handler": "worker"},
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

/// Settings of type `json` and numbers with a range (CONTRACT § 2 "Settings"): what the manifest says reaches the form, and a value
/// it does not allow is refused in a sentence, whoever sends it, with nothing saved.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn json_settings_and_number_ranges_are_kept_and_checked_on_save() {
    let t = start(false).await;
    let manifest = |default: i64| json!({
        "schema": "mini.app/v1", "id": "dev.test.typed", "name": "Typed", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "settings": [
            {"key": "templates", "type": "json", "title": "Templates", "default": {"weekly": true}},
            {"key": "autosave", "type": "number", "title": "Autosave seconds", "default": default, "min": 2, "max": 60}
        ]
    });
    let pkg = |name: &str, default: i64| build_pkg(&t.pkgs, name, &[("manifest.json", manifest(default).to_string()), ("ui/index.html", "<p>hi</p>".into())]);
    let (st, r) = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": pkg("typed-bad", 90) } })).await;
    assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "a default outside its own range: {r}");
    t.install(&pkg("typed", 10), json!({ "kind": "user" }), &[]).await;

    let (_, app) = t.get("/api/v1/apps/dev.test.typed", &t.shell).await;
    let defs = &app["manifest"]["settings"];
    assert_eq!((&defs[0]["type"], defs[1]["min"].as_f64(), defs[1]["max"].as_f64()), (&json!("json"), Some(2.0), Some(60.0)), "{defs}");

    let path = "/api/v1/apps/dev.test.typed/settings";
    let own = t.app_token("dev.test.typed").await;
    let start = json!({ "templates": { "weekly": true }, "autosave": 10 });
    assert_eq!(t.get(path, &t.shell).await, (200, start.clone()));
    for (who, token) in [("the person", &t.shell), ("the app", &own)] {
        for (patch, why) in [
            (json!({ "autosave": 90 }), "Autosave seconds must be from 2 to 60."),
            (json!({ "templates": { "daily": true }, "autosave": 1 }), "Autosave seconds must be from 2 to 60."),
            (json!({ "templates": "x".repeat(70_000) }), "Templates is too large: 64 KB at most."),
        ] {
            let (st, r) = t.put(path, token, patch).await;
            assert_eq!((st, r["error"]["code"].as_str(), r["error"]["message"].as_str()), (400, Some("invalid_input"), Some(why)), "{who}");
        }
    }
    let raw = t.url(path);
    let auth = format!("Bearer {}", t.shell);
    let st = tokio::task::spawn_blocking(move || {
        agent().put(&raw).header("Authorization", &auth).header("Content-Type", "application/json").send(r#"{"templates": {"weekly": true,}}"#).unwrap().status().as_u16()
    }).await.unwrap();
    assert_eq!(st, 400, "text that is not JSON never gets as far as a setting");
    assert_eq!(t.get(path, &t.shell).await.1, start, "a refused save changes nothing, not even the settings beside it");

    let (st, s) = t.put(path, &t.shell, json!({ "templates": [{ "name": "Stand-up" }], "autosave": 60 })).await;
    assert_eq!((st, &s), (200, &json!({ "templates": [{ "name": "Stand-up" }], "autosave": 60 })));
    // null puts the app's own default back.
    let (st, s) = t.put(path, &t.shell, json!({ "templates": null })).await;
    assert_eq!((st, &s["templates"]), (200, &json!({ "weekly": true })));

    // The remote deck gets the range, and never a json setting it could only save back as text.
    let (st, snap) = t.get("/api/v1/remote/state", &t.shell).await;
    assert_eq!(st, 200, "{snap}");
    let row = snap["apps"].as_array().unwrap().iter().find(|a| a["id"] == "dev.test.typed").expect("the app is in the snapshot");
    let keys: Vec<&str> = row["settingsSchema"].as_array().unwrap().iter().filter_map(|s| s["key"].as_str()).collect();
    assert_eq!((keys, row["settingsSchema"][0]["max"].as_f64()), (vec!["autosave"], Some(60.0)));
    assert_eq!(row["settingsValues"], json!({ "autosave": 60 }));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn install_review_contexts_settings_kv_uninstall() {
    let t = start(false).await;

    // auth
    let (st, _) = call("GET", t.url("/api/v1/status"), None, None).await;
    assert_eq!(st, 401);
    let (st, body) = t.get("/api/v1/status", &t.shell).await;
    assert_eq!(st, 200);
    assert_eq!(body["version"], env!("CARGO_PKG_VERSION"));
    // `assets` is private to the crate; the value itself is pinned against the embedded shell by assets::tests.
    let build = body["shellBuild"].as_str().expect("status reports shellBuild");
    assert_eq!(build.len(), 64);
    assert!(build.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')));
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
    assert!(!t._dir.path().join("profile/packages/dev.test.notes").exists());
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
async fn versioned_layout_rejects_a_concurrent_overwrite_and_accepts_the_merged_retry() {
    let t = start(false).await;
    let (status, workspace) = t.post("/api/v1/local/workspaces", &t.shell, json!({"name": "Destination"})).await;
    assert_eq!(status, 200, "{workspace}");
    let workspace = workspace["id"].as_str().unwrap();
    let path = format!("/api/v1/layout/versioned?workspace={workspace}");
    let legacy = format!("/api/v1/layout?workspace={workspace}");
    let pane = |id: &str| json!({"id": id, "appId": "dev.test.notes", "viewId": "main", "slot": "pane", "params": {"note": id}});
    let original = json!({"mode": "1", "panes": [pane("existing")]});
    assert_eq!(t.put(&legacy, &t.shell, original.clone()).await.0, 200);
    let ((left_status, left), (right_status, right)) = tokio::join!(t.get(&path, &t.shell), t.get(&path, &t.shell));
    assert_eq!((left_status, right_status), (200, 200));
    assert_eq!(left, right);
    assert_eq!(left["layout"], original);

    let update = |snapshot: &Value, id: &str| {
        let mut next = snapshot["layout"].clone();
        let panes = next["panes"].as_array_mut().unwrap();
        panes.push(pane(id));
        next["mode"] = json!(panes.len().to_string());
        json!({"revision": snapshot["revision"], "layout": next})
    };
    let (left_write, right_write) = tokio::join!(t.put(&path, &t.shell, update(&left, "left")), t.put(&path, &t.shell, update(&right, "right")));
    let retry = match (left_write.0, right_write.0) {
        (200, 409) => "right",
        (409, 200) => "left",
        _ => panic!("expected one compare-and-set winner: {left_write:?}, {right_write:?}"),
    };
    let (status, current) = t.get(&path, &t.shell).await;
    assert_eq!(status, 200, "{current}");
    assert_ne!(current["revision"], left["revision"]);
    let invalid = json!({"revision": current["revision"], "layout": {"mode": "9", "panes": []}});
    assert_eq!(t.put(&path, &t.shell, invalid).await.0, 400);
    assert_eq!(t.get(&path, &t.shell).await, (200, current.clone()));
    assert_eq!(t.put(&path, &t.shell, update(&current, retry)).await.0, 200);
    let (status, saved) = t.get(&legacy, &t.shell).await;
    assert_eq!(status, 200, "{saved}");
    let mut ids: Vec<_> = saved["panes"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
    ids.sort_unstable();
    assert_eq!(ids, ["existing", "left", "right"]);
    assert_eq!(t.get("/api/v1/layout/versioned?workspace=local:removed", &t.shell).await.0, 404);
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn action_approval_stays_in_its_workspace_and_has_one_decision() {
    let t = start(true).await;
    t.install(&notes_pkg(&t.pkgs), json!({ "kind": "user" }), &[]).await;
    let agent = t.external_token("Test agent").await;
    let (_, contexts) = t.get("/api/v1/contexts", &t.shell).await;
    let original = contexts["active"]["workspace"].as_str().unwrap();
    let (st, other) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Work" })).await;
    assert_eq!(st, 200, "{other}");

    let invoke = "/api/v1/actions/invoke";
    let mut action = json!({ "action": "notes.create.v1", "input": { "text": "Draft" } });
    let (st, pending) = t.post(invoke, &agent, action.clone()).await;
    assert_eq!(st, 202, "{pending}");
    let request = pending["request"].as_str().unwrap();
    let (st, decision) = t.post(&format!("/api/v1/requests/{request}/decide"), &t.shell, json!({ "decision": "allow_once" })).await;
    assert_eq!(st, 200, "{decision}");
    assert_eq!(decision["detail"]["context"]["workspace"], original);

    let (st, active) = t.put("/api/v1/contexts/active", &t.shell, json!({ "workspace": other["id"] })).await;
    assert_eq!(st, 200, "{active}");
    let (st, pending) = t.post(invoke, &agent, action.clone()).await;
    assert_eq!(st, 202, "the second workspace needs its own approval: {pending}");

    action["context"] = decision["detail"]["context"].clone();
    let (st, run) = t.post(invoke, &agent, action).await;
    assert_eq!(st, 200, "the original workspace can still use its approval: {run}");

    let request = pending["request"].as_str().unwrap();
    let url = format!("/api/v1/requests/{request}/decide");
    let (allow, deny) = tokio::join!(
        t.post(&url, &t.shell, json!({ "decision": "allow_once" })),
        t.post(&url, &t.shell, json!({ "decision": "deny" })),
    );
    assert!(matches!((allow.0, deny.0), (200, 409) | (409, 200)), "{allow:?} {deny:?}");
    let (_, final_request) = t.get(&format!("/api/v1/requests/{request}"), &t.shell).await;
    let winner = if allow.0 == 200 { allow.1 } else { deny.1 };
    assert_eq!(final_request["decision"], winner["decision"]);
    t.host.stop().await.unwrap();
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
    // Share and delete never get a lasting yes from a decision (Trust: `lasting_needs_ledger`); the request stays open.
    let (_, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.share.v1", "input": {} })).await;
    let rid = r["request"].as_str().unwrap().to_string();
    let (st, e) = t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_always" })).await;
    assert_eq!((st, e["error"]["detail"]["reason"].as_str()), (400, Some("lasting_needs_ledger")), "{e}");
    let (_, rules) = t.get("/api/v1/rules", &t.shell).await;
    assert!(!rules.as_array().unwrap().iter().any(|r| r["actionPattern"] == "notes.share.v1" && r["decision"] == "allow"));
    // limits {where: "site"} narrows the allow_always rule to the request's site (S3), and the rule ends
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.sync.v1", "input": { "url": "https://ok.example.net/a" } })).await;
    assert_eq!(st, 202, "{r}");
    let rid = r["request"].as_str().unwrap().to_string();
    let (st, d) = t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_always", "limits": { "where": "site", "expiresInMs": 3600000 } })).await;
    assert_eq!(st, 200, "{d}");
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.sync.v1", "input": { "url": "https://ok.example.net/b" } })).await;
    assert_eq!(st, 200);
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.sync.v1", "input": { "url": "https://other.example.net/b" } })).await;
    assert_eq!(st, 202);
    // allow_always creates a rule, anywhere, that ends (30 days for a medium edit) and says where it came from
    let rid = r["request"].as_str().unwrap().to_string();
    let (st, d) = t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_always" })).await;
    assert_eq!(st, 200, "{d}");
    let (_, rules) = t.get("/api/v1/rules", &t.shell).await;
    let made = rules.as_array().unwrap().iter().find(|r| r["actionPattern"] == "notes.sync.v1" && r["where"] == "*").cloned().expect("a rule");
    assert_eq!((made["decision"].as_str(), made["actorKind"].as_str(), made["kind"].as_str()), (Some("allow"), Some("external"), Some("edit")), "{made}");
    assert_eq!(made["createdFrom"]["requestId"], rid.as_str());
    let month = 30 * 86_400_000i64;
    assert!((made["expiresAt"].as_i64().unwrap() - mini_contract::now_ms() - month).abs() < 60_000, "{made}");
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.sync.v1", "input": { "url": "https://any.example.org/b" } })).await;
    assert_eq!(st, 200);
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

/// An action that a view answers, with no window open (a `mini serve` nobody has opened): the caller hears it in seconds, not
/// after the whole time an open view has. One whose window is only just opening is still asked.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_view_action_with_no_window_open_says_so_soon_and_waits_for_one_that_is_opening() {
    let t = start(true).await;
    t.install(&notes_pkg(&t.pkgs), json!({ "kind": "user" }), &[]).await;
    let notes = t.app_token("dev.test.notes").await;
    let invoke = || call("POST", t.url("/api/v1/actions/invoke"), Some(t.shell.clone()), Some(json!({ "action": "notes.focus.v1", "input": { "id": "n1" } })));

    // A socket that does not hear such actions is not a window.
    let mut deaf = t.ws(&t.shell).await;
    deaf.send(tokio_tungstenite::tungstenite::Message::Text(r#"{"type":"events.sub","types":["contexts.changed"]}"#.into())).await.unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    let (st, r) = tokio::time::timeout(Duration::from_secs(10), invoke()).await.expect("it waited as if a window were open");
    assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["reason"].as_str()), (504, Some("timeout"), Some("no_window")), "{r}");
    let said = r["error"]["message"].as_str().unwrap();
    assert!(said.contains("Is its view open?") && said.contains("open Mini and try again"), "{said}");

    let pending = tokio::spawn(invoke());
    tokio::time::sleep(Duration::from_millis(500)).await;
    let mut ws = t.ws(&t.shell).await;
    let ev = next_event(&mut ws, |e| e["type"] == "action.ui_invoke").await;
    let (st, r) = t.post("/api/v1/actions/ui-result", &notes, json!({ "invocation": ev["invocation"], "output": { "focused": true } })).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = pending.await.unwrap();
    assert_eq!((st, r["output"]["focused"].as_bool()), (200, Some(true)), "{r}");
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
    // declared speech models: stored trimmed with blanks dropped, kept by a save that leaves them out,
    // cleared by null, and refused on a provider kind with no speech endpoints
    let local = json!({ "id": "ear", "kind": "openai_compatible", "baseUrl": "http://127.0.0.1:8080/v1" });
    let with = |extra: Value| { let mut b = local.clone(); b.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone()); b };
    let (st, ear) = t.post("/api/v1/models/providers", &t.shell, with(json!({ "speech": { "transcribe": " ggml-base.en ", "speak": "", "voice": null } }))).await;
    assert_eq!(st, 200, "{ear}");
    assert_eq!(ear["speech"], json!({ "transcribe": "ggml-base.en" }));
    assert_eq!(ear["default"], false, "a speech-only provider is never the chat default");
    let (_, ear) = t.post("/api/v1/models/providers", &t.shell, with(json!({ "name": "Ear" }))).await;
    assert_eq!(ear["speech"]["transcribe"], "ggml-base.en");
    let (_, ear) = t.post("/api/v1/models/providers", &t.shell, with(json!({ "speech": null }))).await;
    assert!(ear.get("speech").is_none(), "{ear}");
    for bad in [json!({ "speech": "whisper" }), json!({ "speech": { "listen": "x" } }), json!({ "speech": { "speak": 3 } }), json!({ "speech": { "speak": "x".repeat(101) } })] {
        let (st, _) = t.post("/api/v1/models/providers", &t.shell, with(bad)).await;
        assert_eq!(st, 400);
    }
    let (st, _) = t.post("/api/v1/models/providers", &t.shell, json!({ "id": "claude", "kind": "anthropic", "models": ["claude-x"], "speech": { "speak": "tts-1" } })).await;
    assert_eq!(st, 400);
    let (st, _) = t.delete("/api/v1/models/providers/ear", &t.shell).await;
    assert_eq!(st, 200);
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
async fn agents_left_pending_by_lapsed_connect_requests_do_not_block_a_new_connection() {
    let t = start(false).await;
    let store = mini_store::Store::open(&t._dir.path().join("profile").join("mini.db")).unwrap();
    let long_ago = mini_contract::now_ms() - 60 * 60 * 1000;
    for i in 0..20 {
        let stale = mini_store::ExternalAgent { id: format!("ag_stale{i}"), name: "Old".into(), kind: "mcp".into(), status: "pending".into(), created_at: long_ago, last_seen_at: None };
        store.agent_insert(&stale).unwrap();
    }

    let (st, r) = call("POST", t.url("/api/v1/agents/connect"), None, Some(json!({ "name": "Cursor", "kind": "mcp" }))).await;
    assert_eq!(st, 202, "{r}");
    let (_, agents) = t.get("/api/v1/agents", &t.shell).await;
    let pending: Vec<&Value> = agents.as_array().unwrap().iter().filter(|a| a["status"] == "pending").collect();
    assert_eq!(pending.len(), 1, "{agents}");
    assert_eq!(pending[0]["name"], "Cursor");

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
struct HangState {
    app_id: &'static str,
    notify: tokio::sync::Notify,
    running: std::sync::atomic::AtomicUsize,
}

impl Default for HangState {
    fn default() -> Self {
        Self { app_id: "dev.test.term", notify: tokio::sync::Notify::new(), running: std::sync::atomic::AtomicUsize::new(0) }
    }
}

#[derive(Clone, Default)]
struct HangWorker(Arc<HangState>);

impl HangWorker {
    fn for_app(app_id: &'static str) -> Self {
        Self(Arc::new(HangState { app_id, ..Default::default() }))
    }
}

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
        if app_id == self.0.app_id {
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
    let worker = HangWorker::for_app(app_id);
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
    // Beside its own files, an app's page may run the one script that Mini shares: the one that shows documents.
    let scripts = csp.split(';').next().unwrap();
    assert!(scripts.contains("/shared/v1/documents.js"), "{csp}");
    assert_eq!(scripts.matches("/shared/").count(), 2, "{csp}");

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

/// CHANGE_REQUESTS SA4: in normal mode (not `serve --dev`), an app's own `destructive` action run with the app's own token
/// (a person's click in its view) runs without a request. Another app reaches it only through an `actions.invoke` grant that
/// names it, and then needs no request either; agents and external agents are asked; a person's `any` rule still decides.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_apps_own_destructive_action_needs_no_approval_in_normal_mode() {
    let t = start(true).await;
    let (_, status) = t.get("/api/v1/status", &t.shell).await;
    assert_eq!(status["dev"], false, "this host runs in normal mode: {status}");
    t.install(&notes_pkg(&t.pkgs), json!({ "kind": "user" }), &[]).await;
    let (st, r) = t.post("/api/v1/apps/dev.test.notes/token", &t.shell, json!({ "view": "main", "instance": "i1" })).await;
    assert_eq!(st, 200, "{r}");
    let notes = r["token"].as_str().unwrap().to_string();
    let pending = |t: &T| {
        let shell = t.shell.clone();
        let url = t.url("/api/v1/requests?status=pending");
        async move { call("GET", url, Some(shell), None).await.1.as_array().cloned().unwrap_or_default() }
    };

    // The app's own destructive action, on the route `mini.invoke` uses: it runs as the app, and nobody is asked.
    let (st, r) = t.post("/api/v1/actions/invoke", &notes, json!({ "action": "notes.purge.v1", "input": {} })).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    assert_eq!(r["output"]["actor"]["kind"], "app", "{r}");
    assert!(pending(&t).await.is_empty(), "no request for the app's own action");

    // Another app: only with an actions.invoke grant that names the action (the install review is where the person decides).
    let named = simple_pkg(&t.pkgs, "dev.test.named", json!([{ "id": "actions.invoke", "actions": ["notes.purge.v1"], "reason": "Clean up" }]));
    t.install(&named, json!({ "kind": "user" }), &["actions.invoke"]).await;
    let named = t.app_token("dev.test.named").await;
    let (st, r) = t.post("/api/v1/actions/invoke", &named, json!({ "action": "notes.purge.v1", "input": {} })).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    let plain = simple_pkg(&t.pkgs, "dev.test.plain", json!([]));
    t.install(&plain, json!({ "kind": "user" }), &[]).await;
    let plain = t.app_token("dev.test.plain").await;
    let (st, r) = t.post("/api/v1/actions/invoke", &plain, json!({ "action": "notes.purge.v1", "input": {} })).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_declared")), "{r}");
    assert!(pending(&t).await.is_empty());

    // An agent is asked for the same action, in any mode.
    let ext = t.external_token("Claude Code").await;
    for mode in ["ask", "full"] {
        t.put("/api/v1/settings", &t.shell, json!({ "agent.mode": mode })).await;
        let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "notes.purge.v1", "input": {} })).await;
        assert_eq!((st, r["status"].as_str()), (202, Some("pending")), "{mode}: {r}");
    }

    // A person's own rule for every caller still applies to the app's own call.
    let (st, rule) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "any", "actionPattern": "notes.purge.v1", "decision": "ask" })).await;
    assert_eq!(st, 200, "{rule}");
    let (st, r) = t.post("/api/v1/actions/invoke", &notes, json!({ "action": "notes.purge.v1", "input": {} })).await;
    assert_eq!((st, r["status"].as_str()), (202, Some("pending")), "{r}");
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

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn view_tokens_keep_the_original_workspace_and_installation() {
    let t = start(false).await;
    let ws1 = t.get("/api/v1/contexts", &t.shell).await.1["active"]["workspace"].as_str().unwrap().to_string();
    let (st, ws2) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Side" })).await;
    assert_eq!(st, 200);
    let ws2 = ws2["id"].as_str().unwrap();
    let pkg = notes_pkg(&t.pkgs);
    let app = t.install(&pkg, json!({"kind":"user"}), &[]).await;
    let token = t.app_token("dev.test.notes").await;

    t.install(&pkg, json!({"kind":"workspace","id":ws2}), &[]).await;
    assert_eq!(t.put("/api/v1/contexts/active", &t.shell, json!({"workspace":ws2})).await.0, 200);
    let (st, old_view) = t.post("/api/v1/cap/storage.kv/get", &token, json!({"key":"check"})).await;
    assert_eq!(st, 200, "{old_view}");
    assert_eq!(old_view["workspace"], ws1);
    let fresh = t.app_token("dev.test.notes").await;
    assert_eq!(t.post("/api/v1/cap/storage.kv/get", &fresh, json!({"key":"check"})).await.1["workspace"], ws2);

    t.install(&pkg, json!({"kind":"workspace","id":ws1}), &[]).await;
    assert_eq!(t.post("/api/v1/cap/storage.kv/get", &token, json!({"key":"check"})).await.0, 403);
    let (st, _) = t.post("/api/v1/apps/dev.test.notes/token", &t.shell, json!({
        "instance":"i1", "context":{"workspace":ws1}, "install":{"scope":app["scope"],"sha256":app["sha256"],"installedAt":app["installedAt"]}
    })).await;
    assert_eq!(st, 409, "renewal must not bind a stale frame to the replacement installation");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn view_action_dispatch_uses_the_bound_caller_install() {
    let t = start(true).await;
    let (_, contexts) = t.get("/api/v1/contexts", &t.shell).await;
    let ws1 = contexts["active"]["workspace"].as_str().unwrap();
    let (status, other) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Other" })).await;
    assert_eq!(status, 200);
    let ws2 = other["id"].as_str().unwrap();
    t.install(&notes_pkg(&t.pkgs), json!({ "kind": "workspace", "id": ws1 }), &[]).await;

    let caller = "dev.test.actioncaller";
    let package = simple_pkg(&t.pkgs, caller, json!([{ "id": "actions.invoke" }]));
    t.install(&package, json!({ "kind": "user" }), &["actions.invoke"]).await;
    let token = t.app_token(caller).await;
    t.install(&package, json!({ "kind": "workspace", "id": ws2 }), &[]).await;
    assert_eq!(t.put("/api/v1/contexts/active", &t.shell, json!({ "workspace": ws2 })).await.0, 200);

    let body = json!({ "action": "notes.list.v1" });
    for route in ["/api/v1/actions/invoke", "/api/v1/cap/actions.invoke/invoke"] {
        let (status, result) = t.post(route, &token, body.clone()).await;
        assert_eq!(status, 200, "{route}: {result}");
    }
    let (_, grants) = t.get(&format!("/api/v1/grants?app={caller}"), &t.shell).await;
    let scoped = grants.as_array().unwrap().iter().find(|g| g["scope"]["id"] == ws2).unwrap();
    assert_eq!(t.delete(&format!("/api/v1/grants/{}", scoped["id"].as_str().unwrap()), &t.shell).await.0, 200);
    let local_token = t.app_token(caller).await;
    let explicit = json!({"action":"notes.list.v1", "context":{"workspace":ws1}});
    assert_eq!(t.post("/api/v1/actions/invoke", &local_token, explicit).await.0, 403);

    t.install(&package, json!({ "kind": "workspace", "id": ws1 }), &[]).await;
    assert_eq!(t.post("/api/v1/actions/invoke", &token, body).await.0, 403);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn same_version_installations_serve_their_own_assets() {
    let t = start(false).await;
    let (status, ws) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Other" })).await;
    assert_eq!(status, 200);
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.generation", "name": "Generation", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
    });
    let package = |marker: &str| build_pkg(&t.pkgs, marker, &[("manifest.json", manifest.to_string()), ("ui/index.html", marker.into())]);
    let a = t.install(&package("personal marker"), json!({ "kind": "user" }), &[]).await;
    let b = t.install(&package("workspace marker"), json!({ "kind": "workspace", "id": ws["id"] }), &[]).await;
    assert_ne!(a["sha256"], b["sha256"]);
    for (install, expected) in [(&a, "personal marker"), (&b, "workspace marker")] {
        let sha = install["sha256"].as_str().unwrap();
        let url = t.url(&format!("/apps/dev.test.generation/1.0.0~{sha}/ui/index.html"));
        assert_eq!(call("GET", url.clone(), None, None).await, (200, json!(expected)));
        let (_, csp) = response_header(url, "content-security-policy").await;
        assert!(csp.unwrap().contains(&format!("/apps/dev.test.generation/1.0.0~{sha}/")));
    }
    let alias = t.url("/apps/dev.test.generation/1.0.0/ui/index.html");
    assert_eq!(call("GET", alias.clone(), None, None).await, (200, json!("personal marker")));
    assert_eq!(response_header(alias, "cache-control").await, (200, Some("no-cache".into())));
}

/// A layered icon: the host serves each layer at `/apps/{id}/icon/{n}` like the flat icon (same headers, ETag, caching), 404
/// for a layer the app does not have, and the app row counts the layers beside `icon`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn icon_layers_are_served_one_by_one_and_counted() {
    let t = start(false).await;
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.layered", "name": "Layered", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "iconLayers": ["icon/1-back.svg", "icon/2-body.svg"],
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}]
    });
    let pkg = build_pkg(&t.pkgs, "layered", &[
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<p>hi</p>".into()),
        ("icon.svg", "<svg id=\"flat\"/>".into()),
        ("icon/1-back.svg", "<svg id=\"back\"/>".into()),
        ("icon/2-body.svg", "<svg id=\"body\"/>".into()),
    ]);
    t.install(&pkg, json!({ "kind": "user" }), &[]).await;
    let plain = t.install(&notes_pkg(&t.pkgs), json!({ "kind": "user" }), &[]).await;
    assert_eq!(plain["iconLayers"], 0, "an app without layers counts zero");
    // An app that Mini's icon pack has no file for looks the same with either set of icons (src/icon_pack.rs).
    for path in ["/api/v1/apps/dev.test.layered/icon", "/api/v1/apps/dev.test.layered/icon?pack=classic"] {
        let (st, icon) = call("GET", t.url(path), None, None).await;
        assert_eq!(st, 200, "{path}");
        assert!(icon.as_str().unwrap().contains("id=\"flat\""), "{path}");
    }

    let (st, apps) = t.get("/api/v1/apps", &t.shell).await;
    assert_eq!(st, 200);
    let row = apps.as_array().unwrap().iter().find(|a| a["id"] == "dev.test.layered").unwrap();
    assert_eq!(row["iconLayers"], 2, "{row}");
    assert_eq!(row["manifest"]["iconLayers"].as_array().unwrap().len(), 2);

    for (n, id) in [(0, "back"), (1, "body")] {
        let url = t.url(&format!("/api/v1/apps/dev.test.layered/icon/{n}"));
        let (st, body) = call("GET", url.clone(), None, None).await;
        assert_eq!(st, 200);
        assert!(body.as_str().unwrap().contains(&format!("id=\"{id}\"")), "{body}");
        let (_, ctype) = response_header(url.clone(), "content-type").await;
        assert_eq!(ctype.as_deref(), Some("image/svg+xml"));
        let (_, csp) = response_header(url.clone(), "content-security-policy").await;
        assert_eq!(csp.as_deref(), Some("default-src 'none'; style-src 'unsafe-inline'"));
        let (_, cache) = response_header(url.clone(), "cache-control").await;
        assert_eq!(cache.as_deref(), Some("no-cache"));
        let (_, cache) = response_header(format!("{url}?v=1"), "cache-control").await;
        assert_eq!(cache.as_deref(), Some("public, max-age=31536000, immutable"));
        let (_, etag) = response_header(url.clone(), "etag").await;
        let etag = etag.expect("a layer carries an ETag");
        let status = tokio::task::spawn_blocking(move || agent().get(&url).header("If-None-Match", &etag).call().unwrap().status().as_u16()).await.unwrap();
        assert_eq!(status, 304);
    }

    for path in [
        "/api/v1/apps/dev.test.layered/icon/2",
        "/api/v1/apps/dev.test.layered/icon/01",
        "/api/v1/apps/dev.test.layered/icon/x",
        "/api/v1/apps/dev.test.notes/icon/0",
        "/api/v1/apps/dev.test.missing/icon/0",
    ] {
        let (st, _) = response_header(t.url(path), "etag").await;
        assert_eq!(st, 404, "{path}");
    }
    let (st, flat) = call("GET", t.url("/api/v1/apps/dev.test.layered/icon"), None, None).await;
    assert_eq!(st, 200);
    assert!(flat.as_str().unwrap().contains("id=\"flat\""));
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
    let personal = t.install(&pkg, json!({ "kind": "user" }), &[]).await;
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
    assert!(t._dir.path().join("profile/packages/dev.test.dup").join(personal["sha256"].as_str().unwrap()).is_dir());
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn disabled_app_stays_listed_and_its_token_request_is_pinned() {
    let t = start(false).await;
    let pkg = simple_pkg(&t.pkgs, "dev.test.dormant", json!([]));
    t.install(&pkg, json!({ "kind": "user" }), &[]).await;
    let (st, _) = t.post("/api/v1/apps/dev.test.dormant/disable", &t.shell, json!({})).await;
    assert_eq!(st, 200);

    let (st, apps) = t.get("/api/v1/apps", &t.shell).await;
    assert_eq!(st, 200);
    let row = apps.as_array().unwrap().iter().find(|a| a["id"] == "dev.test.dormant").expect("disabled app is still listed");
    assert_eq!(row["enabled"], false);
    assert_eq!(row["manifest"]["entry"]["ui"], "ui/index.html");
    assert_eq!(row["manifest"]["views"][0]["id"], "main");

    // The hidden mount needs a frame token. Can the shell get one for a disabled app?
    let (st, r) = t.post("/api/v1/apps/dev.test.dormant/token", &t.shell, json!({ "instance": "i1" })).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");
    t.host.stop().await.unwrap();
}

/// A provider's stated context windows survive the save and reach the catalog (and so Ollama's `num_ctx`):
/// kept by a save that leaves them out, cleared by null, and refused when they are not a token count.
#[tokio::test]
async fn provider_context_windows_round_trip_to_the_catalog() {
    use mini_host::caps_crate::model::ModelCap;
    let t = start(false).await;
    let body = |extra: Value| {
        let mut b = json!({ "id": "big", "kind": "ollama", "baseUrl": "http://127.0.0.1:9", "models": ["qwen4:35b-a3b", "small"] });
        b.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        b
    };
    let (st, p) = t.post("/api/v1/models/providers", &t.shell, body(json!({ "contextWindow": 8192, "contextWindows": { "qwen4:35b-a3b": 32768, "gone": null } }))).await;
    assert_eq!(st, 200, "{p}");
    assert_eq!(p["contextWindow"], 8192);
    assert_eq!(p["contextWindows"], json!({ "qwen4:35b-a3b": 32768 }));

    let cap = ModelCap::default();
    let catalog = || async {
        let call = CapCall {
            actor: Actor::User,
            app_id: None,
            context: Context { workspace: "local:test".into(), account: None, org: None, project: None },
            op: "models".into(),
            args: json!({}),
            constraints: Value::Null,
            env: t.host.env(),
        };
        let CapOutput::Json(c) = cap.call(call).await.unwrap() else { panic!("expected catalog") };
        let window = |m: &str| c["models"].as_array().unwrap().iter().find(|r| r["provider"] == "big" && r["id"] == m).unwrap()["contextWindow"].clone();
        (window("qwen4:35b-a3b"), window("small"))
    };
    assert_eq!(catalog().await, (json!(32768), json!(8192)));

    let (_, p) = t.post("/api/v1/models/providers", &t.shell, body(json!({ "name": "Big" }))).await;
    assert_eq!(p["contextWindows"]["qwen4:35b-a3b"], 32768, "a save that leaves them out keeps them");
    assert_eq!(catalog().await, (json!(32768), json!(8192)));

    let (_, p) = t.post("/api/v1/models/providers", &t.shell, body(json!({ "contextWindow": null, "contextWindows": { "small": 4096 } }))).await;
    assert!(p.get("contextWindow").is_none(), "{p}");
    assert_eq!(p["contextWindows"], json!({ "small": 4096 }));
    let (_, p) = t.post("/api/v1/models/providers", &t.shell, body(json!({ "contextWindows": null }))).await;
    assert!(p.get("contextWindows").is_none(), "{p}");

    for bad in [
        json!({ "contextWindow": 0 }),
        json!({ "contextWindow": -1 }),
        json!({ "contextWindow": "32k" }),
        json!({ "contextWindow": 1.5 }),
        json!({ "contextWindow": 100_000_001u64 }),
        json!({ "contextWindows": [32768] }),
        json!({ "contextWindows": { "qwen4:35b-a3b": "32768" } }),
        json!({ "contextWindows": { "": 32768 } }),
    ] {
        let (st, e) = t.post("/api/v1/models/providers", &t.shell, body(bad.clone())).await;
        assert_eq!(st, 400, "{bad} -> {e}");
    }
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

/// An ACP agent is kept between the turns of a conversation: the next turn goes to the same process and
/// sends it only what the person added. A conversation that was changed since, a turn that names no
/// conversation and an account that was turned off each get a new agent and the whole conversation.
#[cfg(unix)]
#[tokio::test]
async fn registered_runtime_is_kept_for_the_next_turn_of_its_conversation() {
    use mini_host::caps_crate::model::ModelCap;
    let t = start(false).await;
    let dir = tempfile::tempdir().unwrap();
    let seen = dir.path().join("seen");
    // The agent numbers its replies, and writes down every prompt it is sent with its process id.
    let script = r#"
n=0
while IFS= read -r frame; do
  case "$frame" in
    *'"method":"initialize"'*) printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}' ;;
    *'"method":"session/new"'*) printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s","models":{"currentModelId":"shared","availableModels":[{"modelId":"shared"}]}}}' ;;
    *'"method":"session/prompt"'*)
      n=$((n+1))
      printf '%s %s\n' "$$" "$frame" >> "$1"
      id=$(printf '%s' "$frame" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
      printf '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Reply %s"}}}}\n' "$n"
      printf '{"jsonrpc":"2.0","id":%s,"result":{"stopReason":"end_turn"}}\n' "$id" ;;
  esac
done
"#;
    let (status, row) = t.post("/api/v1/models/acp", &t.shell, json!({
        "name":"Agent","command":"/bin/sh","args":["-c",script,"test",seen],"allowTurns":true,
    })).await;
    assert_eq!(status, 200, "{row}");
    let id = row["id"].as_str().unwrap().to_owned();
    let (status, catalog) = t.post(&format!("/api/v1/models/acp/{id}/check"), &t.shell, json!({})).await;
    assert_eq!(status, 200, "{catalog}");
    let allow = |on: bool| call("PATCH", t.url(&format!("/api/v1/models/acp/{id}")), Some(t.shell.clone()), Some(json!({"allowTurns":on})));
    assert_eq!(allow(true).await.0, 200);

    let cap = ModelCap::default();
    let ask = |conversation: Option<&str>, messages: Value| {
        let mut args = json!({"provider":id,"model":"shared","messages":messages,"stream":false});
        if let Some(name) = conversation {
            args["promptCacheKey"] = json!(name);
        }
        cap.call(CapCall {
            actor: Actor::User,
            app_id: None,
            context: Context { workspace:"local:test".into(), account: None, org: None, project: None },
            op:"complete".into(), args, constraints: Value::Null, env: t.host.env(),
        })
    };
    let text = |output: CapOutput| {
        let CapOutput::Json(reply) = output else { panic!("expected a completed reply") };
        reply["text"].as_str().unwrap().to_owned()
    };
    // Every prompt the agent was sent so far: the process it reached, its request id and its text.
    let prompts = || -> Vec<(String, Value, String)> {
        std::fs::read_to_string(&seen).unwrap().lines().map(|line| {
            let (process, frame) = line.split_once(' ').unwrap();
            let frame: Value = serde_json::from_str(frame).unwrap();
            (process.to_owned(), frame["id"].clone(), frame["params"]["prompt"][0]["text"].as_str().unwrap().to_owned())
        }).collect()
    };
    let user = |text: &str| json!({"role":"user","content":text});
    let agent = |text: &str| json!({"role":"assistant","content":text});

    assert_eq!(text(ask(Some("conv-1"), json!([user("First")])).await.unwrap()), "Reply 1");
    let second = json!([user("First"), agent("Reply 1"), user("Second")]);
    assert_eq!(text(ask(Some("conv-1"), second).await.unwrap()), "Reply 2", "the agent kept from the first turn answers the second");
    let sent = prompts();
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[0].0, sent[1].0);
    assert!(sent[0].2.contains("First"), "{}", sent[0].2);
    assert_eq!(sent[1].2, "Second", "a kept agent is sent only what is new");
    assert_eq!((&sent[0].1, &sent[1].1), (&json!(4), &json!(5)));

    // An earlier message was edited, so the kept agent remembers a conversation that is no longer this one.
    let edited = json!([user("First, edited"), agent("Reply 1"), user("Second"), agent("Reply 2"), user("Third")]);
    assert_eq!(text(ask(Some("conv-1"), edited.clone()).await.unwrap()), "Reply 1");
    let whole = &prompts()[2].2;
    assert!(whole.contains("First, edited") && whole.contains("Third"), "{whole}");

    // A turn that names no conversation has no agent to find and leaves none behind.
    assert_eq!(text(ask(None, json!([user("Alone")])).await.unwrap()), "Reply 1");

    // The agent kept since the edit would answer "Reply 2". Turning the account off ended it.
    assert_eq!(allow(false).await.0, 200);
    assert_eq!(allow(true).await.0, 200);
    let mut carried = edited;
    carried.as_array_mut().unwrap().extend([agent("Reply 1"), user("Fourth")]);
    assert_eq!(text(ask(Some("conv-1"), carried).await.unwrap()), "Reply 1");
    let whole = &prompts()[4].2;
    assert!(whole.contains("First, edited") && whole.contains("Fourth"), "{whole}");
    t.host.stop().await.unwrap();
}

/// Claude Code, Codex and Pi speak their own protocols, and each is kept between turns the way an ACP agent
/// is: the next turn reaches the same process and carries only the new message.
#[cfg(unix)]
#[tokio::test]
async fn registered_runtimes_with_their_own_protocols_are_kept_too() {
    use mini_host::caps_crate::model::ModelCap;
    use std::os::unix::fs::PermissionsExt;
    let t = start(false).await;
    let dir = tempfile::tempdir().unwrap();
    // Each stand-in numbers its replies, and writes down every prompt it is sent with its process id.
    let claude = r#"#!/bin/sh
n=0
while IFS= read -r frame; do
  case "$frame" in
    *'"subtype":"initialize"'*) printf '%s\n' '{"type":"control_response","response":{"subtype":"success","request_id":"initialize","response":{"models":[{"value":"shared"}]}}}' ;;
    *'"subtype":"get_usage"'*) printf '%s\n' '{"type":"control_response","response":{"subtype":"error","request_id":"get_usage","error":"none"}}' ;;
    *'"type":"user"'*)
      n=$((n+1))
      printf '%s %s\n' "$$" "$frame" >> "$0.seen"
      printf '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Reply %s"}}}\n' "$n"
      printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"","usage":{"input_tokens":3,"output_tokens":2}}' ;;
  esac
done
"#;
    // Codex counts tokens for the whole thread, so its total grows with every turn.
    let codex = r#"#!/bin/sh
n=0
while IFS= read -r frame; do
  id=$(printf '%s' "$frame" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$frame" in
    *'"method":"model/list"'*) printf '{"id":%s,"result":{"data":[{"id":"shared"}],"nextCursor":null}}\n' "$id" ;;
    *'"method":"thread/start"'*) printf '{"id":%s,"result":{"thread":{"id":"t"}}}\n' "$id" ;;
    *'"method":"turn/start"'*)
      n=$((n+1))
      printf '%s %s\n' "$$" "$frame" >> "$0.seen"
      printf '{"id":%s,"result":{}}\n' "$id"
      printf '{"method":"item/agentMessage/delta","params":{"delta":"Reply %s"}}\n' "$n"
      printf '{"method":"thread/tokenUsage/updated","params":{"tokenUsage":{"total":{"inputTokens":%s,"outputTokens":%s}}}}\n' "$((n*10))" "$((n*2))"
      printf '%s\n' '{"method":"turn/completed","params":{"turn":{"status":"completed"}}}' ;;
    *) if [ -n "$id" ]; then printf '{"id":%s,"result":{}}\n' "$id"; fi ;;
  esac
done
"#;
    let pi = r#"#!/bin/sh
n=0
while IFS= read -r frame; do
  case "$frame" in
    *'"type":"get_available_models"'*)
      # With the person's extensions loaded it would list models a turn, which runs without them, cannot reach.
      case " $* " in
        *' --no-extensions '*) printf '%s\n' '{"type":"response","command":"get_available_models","success":true,"data":{"models":[{"provider":"p","id":"shared"}]}}' ;;
        *) printf '%s\n' '{"type":"response","command":"get_available_models","success":false}' ;;
      esac ;;
    *'"type":"set_model"'*) printf '%s\n' '{"type":"response","command":"set_model","success":true,"data":{}}' ;;
    *'"type":"prompt"'*)
      n=$((n+1))
      printf '%s %s\n' "$$" "$frame" >> "$0.seen"
      printf '%s\n' '{"type":"response","command":"prompt","success":true}'
      printf '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Reply %s"}}\n' "$n"
      printf '%s\n' '{"type":"message_end","message":{"role":"assistant","stopReason":"stop","usage":{"input":3,"output":2}}}'
      printf '%s\n' '{"type":"agent_end"}' ;;
  esac
done
"#;
    let cap = ModelCap::default();
    let user = |text: &str| json!({"role":"user","content":text});
    let agent = |text: &str| json!({"role":"assistant","content":text});
    // Each runtime's name and arguments are what tell Mini which protocol it speaks.
    for (name, args, model, script, text_at) in [
        ("claude", json!([]), "shared", claude, "/message/content/0/text"),
        ("codex", json!(["app-server"]), "shared", codex, "/params/input/0/text"),
        ("pi", json!(["--mode", "rpc"]), "p/shared", pi, "/message"),
    ] {
        let home = dir.path().join(format!("{name}-home"));
        std::fs::create_dir(&home).unwrap();
        let command = home.join(name);
        std::fs::write(&command, script).unwrap();
        std::fs::set_permissions(&command, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (status, row) = t.post("/api/v1/models/acp", &t.shell, json!({
            "name":name,"command":command,"args":args,"allowTurns":true,
        })).await;
        assert_eq!(status, 200, "{name}: {row}");
        let id = row["id"].as_str().unwrap().to_owned();
        let (status, catalog) = t.post(&format!("/api/v1/models/acp/{id}/check"), &t.shell, json!({})).await;
        assert_eq!(status, 200, "{name}: {catalog}");
        assert_eq!(catalog["models"], json!([model]), "{name}");
        let (status, row) = call("PATCH", t.url(&format!("/api/v1/models/acp/{id}")), Some(t.shell.clone()), Some(json!({"allowTurns":true}))).await;
        assert_eq!(status, 200, "{name}: {row}");

        let ask = |messages: Value| {
            cap.call(CapCall {
                actor: Actor::User,
                app_id: None,
                context: Context { workspace:"local:test".into(), account: None, org: None, project: None },
                op:"complete".into(),
                args: json!({"provider":id,"model":model,"messages":messages,"stream":false,"promptCacheKey":"conv-1"}),
                constraints: Value::Null, env: t.host.env(),
            })
        };
        let reply = |output: CapOutput| {
            let CapOutput::Json(reply) = output else { panic!("expected a completed reply") };
            reply
        };
        let first = reply(ask(json!([user("First")])).await.unwrap_or_else(|error| panic!("{name}: {error:?}")));
        assert_eq!(first["text"], "Reply 1", "{name}");
        let second = reply(ask(json!([user("First"), agent("Reply 1"), user("Second")])).await.unwrap_or_else(|error| panic!("{name}: {error:?}")));
        assert_eq!(second["text"], "Reply 2", "{name}: the process kept from the first turn answers the second");

        let seen = std::fs::read_to_string(home.join(format!("{name}.seen"))).unwrap();
        let sent: Vec<(&str, String)> = seen.lines().map(|line| {
            let (process, frame) = line.split_once(' ').unwrap();
            let frame: Value = serde_json::from_str(frame).unwrap();
            (process, frame.pointer(text_at).and_then(Value::as_str).unwrap_or_else(|| panic!("{name}: {frame}")).to_owned())
        }).collect();
        assert_eq!(sent.len(), 2, "{name}: {sent:?}");
        assert_eq!(sent[0].0, sent[1].0, "{name}: one process for both turns");
        assert!(sent[0].1.contains("First"), "{name}: {}", sent[0].1);
        assert_eq!(sent[1].1, "Second", "{name}: a kept runtime is sent only what is new");
        if name == "codex" {
            // The thread's total was 20 and 4 by then. The turn is charged what it added.
            assert_eq!(second["usage"]["inputTokens"], 10, "{second}");
            assert_eq!(second["usage"]["outputTokens"], 2, "{second}");
        }
    }
    t.host.stop().await.unwrap();
}

/// With a project folder each runtime is started in that folder, told how a Mini app project works, and given only the
/// file access that goes with it. Without one it starts in an empty folder with nothing changed. Fakes: no real account.
#[cfg(unix)]
#[tokio::test]
async fn a_conversation_with_a_project_folder_runs_the_agent_there() {
    use mini_host::caps_crate::model::ModelCap;
    use std::os::unix::fs::PermissionsExt;
    let t = start(false).await;
    let dir = tempfile::tempdir().unwrap();
    let work = dir.path().join("My work [1]");
    let stock = work.join("stock");
    std::fs::create_dir_all(&stock).unwrap();
    std::fs::write(stock.join("README.md"), "# Stock").unwrap();
    std::fs::create_dir(work.join("other")).unwrap();
    std::os::unix::fs::symlink(dir.path(), work.join("outside")).unwrap();
    let (status, workspace) = t.post("/api/v1/local/workspaces", &t.shell, json!({"name":"Work","folder":work})).await;
    assert_eq!(status, 200, "{workspace}");
    let workspace = workspace["id"].as_str().unwrap().to_owned();
    // Each stand-in writes down where it was started, with what, and every frame that carries work.
    let claude = r#"#!/bin/sh
printf '%s\n' "$(pwd -P)" >> "$0.cwd"
printf '%s\n' "$*" >> "$0.args"
while IFS= read -r frame; do
  case "$frame" in
    *'"subtype":"initialize"'*) printf '%s\n' '{"type":"control_response","response":{"subtype":"success","request_id":"initialize","response":{"models":[{"value":"shared"}]}}}' ;;
    *'"subtype":"get_usage"'*) printf '%s\n' '{"type":"control_response","response":{"subtype":"error","request_id":"get_usage","error":"none"}}' ;;
    *'"type":"user"'*)
      printf '%s\n' "$frame" >> "$0.seen"
      printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"Built","usage":{"input_tokens":3,"output_tokens":2}}' ;;
  esac
done
"#;
    let codex = r#"#!/bin/sh
printf '%s\n' "$(pwd -P)" >> "$0.cwd"
while IFS= read -r frame; do
  id=$(printf '%s' "$frame" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$frame" in
    *'"method":"model/list"'*) printf '{"id":%s,"result":{"data":[{"id":"shared"}],"nextCursor":null}}\n' "$id" ;;
    *'"method":"thread/start"'*) printf '%s\n' "$frame" >> "$0.args"; printf '{"id":%s,"result":{"thread":{"id":"t"}}}\n' "$id" ;;
    *'"method":"turn/start"'*)
      printf '%s\n' "$frame" >> "$0.seen"
      printf '{"id":%s,"result":{}}\n' "$id"
      printf '%s\n' '{"method":"item/agentMessage/delta","params":{"delta":"Built"}}'
      printf '%s\n' '{"method":"turn/completed","params":{"turn":{"status":"completed"}}}' ;;
    *) if [ -n "$id" ]; then printf '{"id":%s,"result":{}}\n' "$id"; fi ;;
  esac
done
"#;
    let pi = r#"#!/bin/sh
printf '%s\n' "$(pwd -P)" >> "$0.cwd"
while IFS= read -r frame; do
  case "$frame" in
    *'"type":"get_available_models"'*) printf '%s\n' '{"type":"response","command":"get_available_models","success":true,"data":{"models":[{"provider":"p","id":"shared"}]}}' ;;
  esac
done
"#;
    let cap = ModelCap::default();
    let user = |text: &str| json!({"role":"user","content":text});
    let agent = |text: &str| json!({"role":"assistant","content":text});
    for (name, args, model, script, text_at) in [
        ("claude", json!([]), "shared", claude, "/message/content/0/text"),
        ("codex", json!(["app-server"]), "shared", codex, "/params/input/0/text"),
        ("pi", json!(["--mode", "rpc"]), "p/shared", pi, ""),
    ] {
        let home = dir.path().join(format!("{name}-home"));
        std::fs::create_dir(&home).unwrap();
        let command = home.join(name);
        std::fs::write(&command, script).unwrap();
        std::fs::set_permissions(&command, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (status, row) = t.post("/api/v1/models/acp", &t.shell, json!({"name":name,"command":command,"args":args,"allowTurns":true})).await;
        assert_eq!(status, 200, "{name}: {row}");
        let id = row["id"].as_str().unwrap().to_owned();
        let (status, catalog) = t.post(&format!("/api/v1/models/acp/{id}/check"), &t.shell, json!({})).await;
        assert_eq!(status, 200, "{name}: {catalog}");
        let (status, row) = call("PATCH", t.url(&format!("/api/v1/models/acp/{id}")), Some(t.shell.clone()), Some(json!({"allowTurns":true}))).await;
        assert_eq!(status, 200, "{name}: {row}");
        let lines = |file: &str| -> Vec<String> {
            std::fs::read_to_string(home.join(format!("{name}.{file}"))).unwrap_or_default().lines().map(String::from).collect()
        };
        for file in ["cwd", "args"] {
            let _ = std::fs::remove_file(home.join(format!("{name}.{file}"))); // the model check's own start
        }

        let ask = |app: &str, project: Value, messages: Value| {
            cap.call(CapCall {
                actor: Actor::Agent { run_id: "run-1".into(), app_id: app.into() },
                app_id: Some(app.into()),
                context: Context { workspace: workspace.clone(), account: None, org: None, project: None },
                op: "complete".into(),
                args: json!({"provider":id,"model":model,"messages":messages,"stream":false,"promptCacheKey":"conv-1","project":project}),
                constraints: Value::Null, env: t.host.env(),
            })
        };
        // Refused before anything starts: another app, a link out of the workspace, a path, a folder that is not there.
        for (app, project, code) in [
            ("dev.other.app", json!({"folder":"stock","edit":true}), ErrorCode::Forbidden),
            ("dev.mini.agent", json!({"folder":"outside","edit":true}), ErrorCode::NotFound),
            ("dev.mini.agent", json!({"folder":"../stock"}), ErrorCode::InvalidInput),
            ("dev.mini.agent", json!({"folder":"missing"}), ErrorCode::NotFound),
        ] {
            let error = ask(app, project.clone(), json!([user("Build")])).await.err().unwrap_or_else(|| panic!("{name}: {app} {project} was not refused"));
            assert_eq!(error.code, code, "{name}: {app} {project}");
        }
        assert_eq!(lines("cwd"), Vec::<String>::new(), "{name}");
        let text = |output: CapOutput| {
            let CapOutput::Json(reply) = output else { panic!("expected a completed reply") };
            reply["text"].clone()
        };
        if name == "pi" {
            let error = ask("dev.mini.agent", json!({"folder":"stock","edit":true}), json!([user("Build")])).await.err().unwrap();
            assert!(error.message.contains("Pi has no tools"), "{error:?}");
            assert_eq!(lines("cwd"), Vec::<String>::new(), "it is not started at all");
            continue;
        }

        // The first turn and the next one go to one process; a turn that may only look, then one with no folder, get their own.
        let project = json!({"folder":"stock","edit":true});
        assert_eq!(text(ask("dev.mini.agent", project.clone(), json!([user("Build")])).await.unwrap()), "Built", "{name}");
        let more = json!([user("Build"), agent("Built"), user("Go on")]);
        assert_eq!(text(ask("dev.mini.agent", project, more.clone()).await.unwrap()), "Built", "{name}");
        assert_eq!(lines("cwd").len(), 1, "{name}: the agent is kept for the next turn");
        ask("dev.mini.agent", json!({"folder":"stock"}), json!([user("Look")])).await.unwrap();
        ask("dev.mini.agent", Value::Null, json!([user("Hello")])).await.unwrap();
        let (cwd, args) = (lines("cwd"), lines("args"));
        let real = stock.canonicalize().unwrap().display().to_string();
        assert_eq!((cwd.len(), &cwd[0], &cwd[1]), (3, &real, &real), "{name}: {cwd:?}");
        assert!(!cwd[2].contains("My work"), "{name}: {cwd:?}");
        assert!(!std::path::Path::new(&cwd[2]).exists() || cwd[2].contains("mini-model-"), "{name}: {cwd:?}");
        assert!(stock.join("README.md").is_file(), "{name}: the folder outlives the agent");
        assert_eq!(std::fs::read_dir(&stock).unwrap().count(), 1, "{name}: Mini writes nothing into the folder");

        let seen: Vec<Value> = lines("seen").iter().map(|line| serde_json::from_str(line).unwrap()).collect();
        let said: Vec<&str> = seen.iter().map(|frame| frame.pointer(text_at).and_then(Value::as_str).unwrap()).collect();
        assert!(said[0].starts_with("You are building in a project folder") && said[0].contains("Build"), "{name}: {}", said[0]);
        assert_eq!(said[1], "Go on", "{name}: a kept agent has its instructions already");
        assert!(said[2].starts_with("You are building in a project folder"), "{name}");
        assert!(!said[3].contains("project folder"), "{name}: {}", said[3]);
        if name == "claude" {
            assert!(args[0].ends_with("--permission-prompt-tool stdio --allowedTools Edit(/**) --model shared"), "{}", args[0]);
            for line in &args[1..] {
                assert!(line.ends_with("--permission-prompt-tool stdio --model shared"), "{line}");
            }
        } else {
            // The thread stays read-only, so Codex does not note the folder as trusted; the turn is what may write.
            for line in &args {
                let thread: Value = serde_json::from_str(line).unwrap();
                assert_eq!((&thread["params"]["sandbox"], &thread["params"]["approvalPolicy"]), (&json!("read-only"), &json!("on-request")), "{thread}");
            }
            let write = json!({"type":"workspaceWrite","writableRoots":[],"networkAccess":false});
            let policies: Vec<&Value> = seen.iter().map(|frame| &frame["params"]["sandboxPolicy"]).collect();
            assert_eq!(policies, [&write, &write, &Value::Null, &Value::Null]);
        }
    }
    t.host.stop().await.unwrap();
}

/// The same, against the agent CLIs installed on this machine and the accounts they are signed in to.
/// `MINI_LIVE_RUNTIMES` lists what to run as `command[ arg…]=model`, separated by commas, for example
/// `claude=haiku,codex app-server=gpt-5.4-mini`. The second turn sends only its own question, so only an
/// agent that still has the first turn can answer it.
#[cfg(unix)]
#[tokio::test]
#[ignore = "spends the person's own agent accounts: set MINI_LIVE_RUNTIMES and pass --ignored"]
async fn live_registered_runtimes_remember_the_turn_before() {
    use mini_host::caps_crate::model::ModelCap;
    let listed = std::env::var("MINI_LIVE_RUNTIMES").expect("MINI_LIVE_RUNTIMES names the runtimes to run");
    let t = start(false).await;
    let cap = ModelCap::default();
    let user = |text: &str| json!({"role":"user","content":text});
    for (index, entry) in listed.split(',').enumerate() {
        let (started, model) = entry.trim().split_once('=').expect("command[ arg…]=model");
        let mut words = started.split_whitespace();
        let command = words.next().expect("a command");
        let args: Vec<&str> = words.collect();
        let (status, row) = t.post("/api/v1/models/acp", &t.shell, json!({
            "name":format!("Live {index}"),"command":command,"args":args,"allowTurns":true,
        })).await;
        assert_eq!(status, 200, "{started}: {row}");
        let id = row["id"].as_str().unwrap().to_owned();
        let (status, catalog) = t.post(&format!("/api/v1/models/acp/{id}/check"), &t.shell, json!({})).await;
        assert_eq!(status, 200, "{started}: {catalog}");
        println!("{started}: offers {}", catalog["models"]);
        let (status, row) = call("PATCH", t.url(&format!("/api/v1/models/acp/{id}")), Some(t.shell.clone()), Some(json!({"allowTurns":true}))).await;
        assert_eq!(status, 200, "{started}: {row}");

        let ask = |messages: Value| {
            let turn = cap.call(CapCall {
                actor: Actor::User,
                app_id: None,
                context: Context { workspace:"local:test".into(), account: None, org: None, project: None },
                op:"complete".into(),
                args: json!({"provider":id,"model":model,"messages":messages,"stream":false,"promptCacheKey":"live"}),
                constraints: Value::Null, env: t.host.env(),
            });
            async move {
                let began = std::time::Instant::now();
                let output = turn.await.unwrap_or_else(|error| panic!("{started}: {error:?}"));
                let CapOutput::Json(reply) = output else { panic!("expected a completed reply") };
                println!("{started} ({model}): {:?} in {:.1}s, usage {}", reply["text"], began.elapsed().as_secs_f32(), reply["usage"]);
                reply["text"].as_str().unwrap().to_owned()
            }
        };
        let first_ask = "Reply with the single word: marigold";
        let first = ask(json!([user(first_ask)])).await;
        assert!(first.to_lowercase().contains("marigold"), "{started}: {first}");
        let second = ask(json!([
            user(first_ask), json!({"role":"assistant","content":first}),
            user("What single word did you just reply with? Reply with only that word."),
        ])).await;
        assert!(second.to_lowercase().contains("marigold"), "{started}: {second}");
    }
    t.host.stop().await.unwrap();
}

/// An ACP agent's own tool calls and plan reach the caller as chunks to show, in the order the agent sent them:
/// cut to what a run displays, without another session's updates, and with the agent's stop reason unchanged.
#[cfg(unix)]
#[tokio::test]
async fn registered_runtime_reports_its_own_tool_calls_and_plan() {
    use mini_host::caps_crate::model::ModelCap;
    let t = start(false).await;
    let script = r#"
update() { printf '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"%s","update":%s}}\n' "$1" "$2"; }
while IFS= read -r frame; do
  case "$frame" in
    *'"method":"initialize"'*) printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}' ;;
    *'"method":"session/new"'*) printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s","models":{"currentModelId":"shared","availableModels":[{"modelId":"shared"}]}}}' ;;
    *'"method":"session/prompt"'*)
      update s '{"sessionUpdate":"plan","entries":[{"content":"Read the notes","priority":"high","status":"in_progress"},{"content":"","priority":"low","status":"pending"},{"content":"Answer","priority":"low","status":"pending"}]}'
      update s '{"sessionUpdate":"tool_call","toolCallId":"c1","title":"Read notes.txt","kind":"read","status":"pending"}'
      update other '{"sessionUpdate":"tool_call","toolCallId":"c9","title":"Another session","kind":"execute","status":"pending"}'
      update s '{"sessionUpdate":"tool_call_update","toolCallId":"c1","status":"completed","content":[{"type":"content","content":{"type":"text","text":"two lines"}},{"type":"diff","path":"notes.txt","oldText":"a","newText":"b"},{"type":"terminal","terminalId":"t1"}]}'
      update s '{"sessionUpdate":"tool_call_update","status":"failed"}'
      update s '{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Done."}}'
      printf '%s\n' '{"jsonrpc":"2.0","id":4,"result":{"stopReason":"max_turn_requests"}}' ;;
  esac
done
"#;
    let (status, row) = t.post("/api/v1/models/acp", &t.shell, json!({
        "name":"Agent","command":"/bin/sh","args":["-c",script,"test"],"allowTurns":true,
    })).await;
    assert_eq!(status, 200, "{row}");
    let id = row["id"].as_str().unwrap().to_owned();
    let (status, catalog) = t.post(&format!("/api/v1/models/acp/{id}/check"), &t.shell, json!({})).await;
    assert_eq!(status, 200, "{catalog}");
    let (status, row) = call("PATCH", t.url(&format!("/api/v1/models/acp/{id}")), Some(t.shell.clone()), Some(json!({"allowTurns":true}))).await;
    assert_eq!(status, 200, "{row}");

    let request = CapCall {
        actor: Actor::User,
        app_id: None,
        context: Context { workspace:"local:test".into(), account: None, org: None, project: None },
        op:"complete".into(),
        args: json!({"provider":id,"model":"shared","messages":[{"role":"user","content":"What do my notes say?"}]}),
        constraints: Value::Null, env: t.host.env(),
    };
    let CapOutput::Stream(stream) = ModelCap::default().call(request).await.unwrap() else { panic!("expected a stream") };
    let chunks: Vec<Value> = stream.collect().await;
    assert_eq!(chunks[..chunks.len() - 1], [
        json!({"type":"agent_plan","entries":[{"text":"Read the notes","status":"in_progress"},{"text":"Answer","status":"pending"}]}),
        json!({"type":"agent_tool","id":"c1","title":"Read notes.txt","kind":"read","status":"pending"}),
        json!({"type":"agent_tool","id":"c1","status":"completed","text":"two lines\nChanged notes.txt"}),
        json!({"type":"text","text":"Done."}),
    ], "{chunks:?}");
    let last = chunks.last().unwrap();
    assert_eq!((&last["type"], &last["stopReason"]), (&json!("done"), &json!("max_turn_requests")));
    t.host.stop().await.unwrap();
}

/// An ACP agent that asks before one of its own tool calls gets the person's answer, not a blanket
/// `cancelled`: the question shows up as a Mini request with a harness card, the agent is sent the option
/// that matches the decision, "Allow for this conversation" is the agent's always and leaves no Mini rule
/// behind, a high-risk call offers no lasting choice, and a turn that is dropped withdraws its question.
#[cfg(unix)]
#[tokio::test]
async fn registered_runtime_asks_the_person_before_its_own_tool_call() {
    use mini_host::caps_crate::model::ModelCap;
    let t = start(false).await;
    // The agent names the tool call first, asks about it by id only, then says which answer it was sent.
    let script = r#"
update() { printf '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s","update":%s}}\n' "$1"; }
say() { update "{\"sessionUpdate\":\"agent_message_chunk\",\"content\":{\"type\":\"text\",\"text\":\"$1\"}}"; printf '%s\n' '{"jsonrpc":"2.0","id":4,"result":{"stopReason":"end_turn"}}'; }
while IFS= read -r frame; do
  case "$frame" in
    *'"method":"initialize"'*) printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}' ;;
    *'"method":"session/new"'*) printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s","models":{"currentModelId":"shared","availableModels":[{"modelId":"shared"}]}}}' ;;
    *'"method":"session/prompt"'*)
      case "$frame" in
        *'Delete my notes'*) update '{"sessionUpdate":"tool_call","toolCallId":"c1","title":"Delete notes.txt","kind":"delete","status":"pending"}' ;;
        *) update '{"sessionUpdate":"tool_call","toolCallId":"c1","title":"Read notes.txt","kind":"read","status":"pending"}' ;;
      esac
      printf '%s\n' '{"jsonrpc":"2.0","id":9,"method":"session/request_permission","params":{"sessionId":"s","toolCall":{"toolCallId":"c1"},"options":[{"optionId":"always","name":"Always","kind":"allow_always"},{"optionId":"once","name":"Yes","kind":"allow_once"},{"optionId":"no","name":"No","kind":"reject_once"}]}}' ;;
    *'"optionId":"once"'*) say once ;;
    *'"optionId":"always"'*) say always ;;
    *'"optionId":"no"'*) say no ;;
    *'"outcome":"cancelled"'*) say cancelled ;;
  esac
done
"#;
    let (status, row) = t.post("/api/v1/models/acp", &t.shell, json!({
        "name":"Agent","command":"/bin/sh","args":["-c",script,"test"],"allowTurns":true,
    })).await;
    assert_eq!(status, 200, "{row}");
    let id = row["id"].as_str().unwrap().to_owned();
    let (status, catalog) = t.post(&format!("/api/v1/models/acp/{id}/check"), &t.shell, json!({})).await;
    assert_eq!(status, 200, "{catalog}");
    let (status, row) = call("PATCH", t.url(&format!("/api/v1/models/acp/{id}")), Some(t.shell.clone()), Some(json!({"allowTurns":true}))).await;
    assert_eq!(status, 200, "{row}");

    let (provider, host) = (&id, &t.host);
    let turn_saying = move |said: &'static str| async move {
        let request = CapCall {
            actor: Actor::Agent { run_id: "run1".into(), app_id: "dev.mini.agent".into() },
            app_id: Some("dev.mini.agent".into()),
            context: Context { workspace:"local:test".into(), account: None, org: None, project: None },
            op:"complete".into(),
            args: json!({"provider":provider,"model":"shared","messages":[{"role":"user","content":said}]}),
            constraints: Value::Null, env: host.env(),
        };
        let CapOutput::Stream(stream) = ModelCap::default().call(request).await.unwrap() else { panic!("expected a stream") };
        stream
    };
    let turn = || turn_saying("Tidy my notes");
    let asked = || async {
        for _ in 0..400 {
            let (_, inbox) = t.get("/api/v1/requests?status=pending", &t.shell).await;
            if let Some(request) = inbox.as_array().and_then(|all| all.first()) {
                return request.clone();
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("the agent's question never reached the person");
    };

    // A read: the agent's words fill What (marked as the agent's), and "Allow for this conversation" is its always.
    for (decision, sent) in [("allow_once", "once"), ("allow_task", "always"), ("allow_always", "always"), ("deny", "no")] {
        let stream = turn().await;
        let request = asked().await;
        assert_eq!(request["summary"], "Agent wants to use its own tool: Read notes.txt", "{request}");
        assert_eq!((&request["kind"], &request["risk"], &request["task"]), (&json!("action"), &json!("low"), &json!("run1")), "{request}");
        assert_eq!(request["detail"]["agentOffers"], json!(["Always", "Yes", "No"]));
        assert!(request.get("action").is_none() && request.get("capability").is_none(), "nothing of Mini's to allow: {request}");
        let card = &request["detail"]["card"];
        assert_eq!(card["who"], json!({"kind":"harness","name":"Agent","harness":"acp"}), "{card}");
        assert_eq!((&card["what"]["text"], &card["what"]["source"]), (&json!("Read notes.txt"), &json!("agent")), "{card}");
        assert_eq!(card["because"]["text"], "Agent says: \"Read notes.txt\"", "{card}");
        let labels: Vec<&str> = card["offers"].as_array().unwrap().iter().map(|o| o["label"].as_str().unwrap()).collect();
        assert_eq!(labels, ["Don't allow", "Allow once", "Allow for this conversation"], "no Always on a harness card: {card}");
        assert_eq!(card["note"], "This agent keeps this choice itself. Mini can end it by ending the agent.", "{card}");
        let (status, decided) = t.post(&format!("/api/v1/requests/{}/decide", request["id"].as_str().unwrap()), &t.shell, json!({ "decision": decision })).await;
        assert_eq!(status, 200, "{decided}");
        let chunks: Vec<Value> = stream.collect().await;
        assert!(chunks.contains(&json!({"type":"text","text":sent})), "{decision} should reach the agent as `{sent}`: {chunks:?}");
        assert_eq!(chunks.last().unwrap()["stopReason"], "end_turn", "{chunks:?}");
    }
    // A delete is high risk: only once or no, whatever the agent offers.
    let stream = turn_saying("Delete my notes").await;
    let request = asked().await;
    assert_eq!(request["summary"], "Agent wants to use its own tool: Delete notes.txt", "{request}");
    assert_eq!(request["risk"], "high", "{request}");
    let rid = request["id"].as_str().unwrap().to_owned();
    for decision in ["allow_task", "allow_always"] {
        let (status, refused) = t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": decision })).await;
        assert_eq!((status, &refused["error"]["detail"]["reason"]), (400, &json!("task_yes_not_offered")), "{refused}");
    }
    let (status, decided) = t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_once" })).await;
    assert_eq!(status, 200, "{decided}");
    let chunks: Vec<Value> = stream.collect().await;
    assert!(chunks.contains(&json!({"type":"text","text":"once"})), "{chunks:?}");
    let (status, rules) = t.get("/api/v1/rules", &t.shell).await;
    assert_eq!((status, rules.as_array().map(Vec::len)), (200, Some(0)), "always allow is the agent's to keep, not a Mini rule: {rules}");

    // A turn that goes away takes its question with it.
    let stream = turn().await;
    let request = asked().await;
    drop(stream);
    let mut status = json!("pending");
    for _ in 0..400 {
        if status != "pending" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
        status = t.get(&format!("/api/v1/requests/{}", request["id"].as_str().unwrap()), &t.shell).await.1["status"].clone();
    }
    assert_eq!(status, "expired", "a question nobody waits on leaves the inbox");
    t.host.stop().await.unwrap();
}

/// A stopped turn is not just a killed process: the agent is told with `session/cancel`, a question it
/// was still waiting on is answered `cancelled` first, and it gets a moment to act on both.
#[cfg(unix)]
#[tokio::test]
async fn registered_runtime_is_told_when_its_turn_is_stopped() {
    use mini_host::caps_crate::model::ModelCap;
    let t = start(false).await;
    let dir = tempfile::tempdir().unwrap();
    // The agent starts work (asking first when `$2` is `ask`) and writes down every frame it is sent after that.
    let script = r#"
SEEN="$1"
while IFS= read -r frame; do
  case "$frame" in
    *'"method":"initialize"'*) printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}' ;;
    *'"method":"session/new"'*) printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s","models":{"currentModelId":"shared","availableModels":[{"modelId":"shared"}]}}}' ;;
    *'"method":"session/prompt"'*)
      printf '%s\n' '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Working"}}}}'
      if [ "$2" = ask ]; then printf '%s\n' '{"jsonrpc":"2.0","id":9,"method":"session/request_permission","params":{"sessionId":"s","toolCall":{"toolCallId":"c1","title":"Delete notes.txt","kind":"delete"},"options":[{"optionId":"once","name":"Yes","kind":"allow_once"}]}}'; fi ;;
    *)
      printf '%s\n' "$frame" >> "$SEEN"
      case "$frame" in *'"method":"session/cancel"'*) printf '%s\n' '{"jsonrpc":"2.0","id":4,"result":{"stopReason":"cancelled"}}' ;; esac ;;
  esac
done
"#;
    for mode in ["work", "ask"] {
        let seen = dir.path().join(mode);
        let (status, row) = t.post("/api/v1/models/acp", &t.shell, json!({
            "name": format!("Agent {mode}"), "command":"/bin/sh", "args":["-c", script, "test", seen, mode], "allowTurns":true,
        })).await;
        assert_eq!(status, 200, "{row}");
        let id = row["id"].as_str().unwrap().to_owned();
        let (status, catalog) = t.post(&format!("/api/v1/models/acp/{id}/check"), &t.shell, json!({})).await;
        assert_eq!(status, 200, "{catalog}");
        let (status, row) = call("PATCH", t.url(&format!("/api/v1/models/acp/{id}")), Some(t.shell.clone()), Some(json!({"allowTurns":true}))).await;
        assert_eq!(status, 200, "{row}");

        let request = CapCall {
            actor: Actor::Agent { run_id: format!("run-{mode}"), app_id: "dev.mini.agent".into() },
            app_id: Some("dev.mini.agent".into()),
            context: Context { workspace:"local:test".into(), account: None, org: None, project: None },
            op:"complete".into(),
            args: json!({"provider":id,"model":"shared","messages":[{"role":"user","content":"Tidy my notes"}]}),
            constraints: Value::Null, env: t.host.env(),
        };
        let CapOutput::Stream(mut stream) = ModelCap::default().call(request).await.unwrap() else { panic!("expected a stream") };
        assert_eq!(stream.next().await, Some(json!({"type":"text","text":"Working"})), "{mode}");
        if mode == "ask" {
            let mut pending = 0;
            for _ in 0..400 {
                pending = t.get("/api/v1/requests?status=pending", &t.shell).await.1.as_array().map_or(0, Vec::len);
                if pending > 0 { break; }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            assert_eq!(pending, 1, "the agent's question never reached the person");
        }
        drop(stream);

        let mut frames: Vec<Value> = Vec::new();
        for _ in 0..200 {
            let text = std::fs::read_to_string(&seen).unwrap_or_default();
            frames = text.lines().filter_map(|line| serde_json::from_str(line).ok()).collect();
            if frames.iter().any(|frame| frame["method"] == "session/cancel") { break; }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        let cancel = frames.last().filter(|frame| frame["method"] == "session/cancel")
            .unwrap_or_else(|| panic!("{mode}: the agent was never told the turn was stopped: {frames:?}"));
        assert_eq!(cancel["params"]["sessionId"], "s", "{mode}");
        assert!(cancel.get("id").is_none(), "{mode}: a cancel is a notice, not a request");
        if mode == "ask" {
            assert_eq!(frames.len(), 2, "{frames:?}");
            assert_eq!(frames[0], json!({"jsonrpc":"2.0","id":9,"result":{"outcome":{"outcome":"cancelled"}}}));
        } else {
            assert_eq!(frames.len(), 1, "{frames:?}");
        }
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

/// Asks the local host for `path` with browser `headers`; answers status, `Access-Control-Allow-Origin`
/// and `Referrer-Policy`.
async fn ask_local(t: &T, path: &str, headers: &[(&str, &str)]) -> (u16, Option<String>, Option<String>) {
    let mut request = reqwest::Client::new().get(t.url(path));
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let response = request.send().await.unwrap();
    let header = |name: &str| response.headers().get(name).map(|v| v.to_str().unwrap().to_owned());
    (response.status().as_u16(), header("access-control-allow-origin"), header("referrer-policy"))
}

const LOCAL_APP_FILE: &str = "/apps/dev.test.notes/1.0.0/ui/index.html";

async fn with_notes() -> T {
    let t = start(false).await;
    let pkg = notes_pkg(&t.pkgs);
    t.install(&pkg, json!({ "kind": "user" }), &[]).await;
    t
}

#[tokio::test]
async fn a_local_app_file_is_not_readable_from_another_sites_sandboxed_frame() {
    let t = with_notes().await;
    for headers in [
        &[("origin", "null")][..],
        &[("origin", "null"), ("referer", "https://evil.example/")],
        &[("origin", "null"), ("referer", "http://127.0.0.1:1/")],
    ] {
        let (status, allow, _) = ask_local(&t, LOCAL_APP_FILE, headers).await;
        assert_eq!(status, 403, "{headers:?}");
        assert_eq!(allow, None, "{headers:?}");
    }
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn a_local_app_file_is_not_included_by_a_cross_site_script() {
    let t = with_notes().await;
    let headers = [("sec-fetch-site", "cross-site"), ("referer", "https://evil.example/")];
    assert_eq!(ask_local(&t, LOCAL_APP_FILE, &headers).await.0, 403);
    let (status, ..) = ask_local(&t, LOCAL_APP_FILE, &[("sec-fetch-site", "cross-site")]).await;
    assert_eq!(status, 403);
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn a_sandboxed_frame_of_the_local_shell_still_loads_its_app_file() {
    let t = with_notes().await;
    // The shell page frames the app with `referrerpolicy="no-referrer"`: a same-origin navigation.
    let (status, _, policy) = ask_local(&t, LOCAL_APP_FILE, &[("sec-fetch-site", "same-origin")]).await;
    assert_eq!(status, 200);
    assert_eq!(policy.as_deref(), Some(mini_host::auth::APP_REFERRER_POLICY));
    // The frame's own requests (an opaque frame: `cross-site`) load under the grant its page got
    // (Task 19: the public path no longer serves a `cross-site` request, whatever its Referer).
    let own = format!("{}/", t.base);
    let headers = [("origin", "null"), ("referer", own.as_str()), ("sec-fetch-site", "cross-site")];
    let grant = notes_grant_path(&t).await;
    let (status, allow, _) = ask_local(&t, &grant, &headers).await;
    assert_eq!(status, 200);
    assert_eq!(allow.as_deref(), Some("null"));
    assert_eq!(ask_local(&t, LOCAL_APP_FILE, &headers).await.0, 403);
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn the_local_shell_may_frame_itself_and_nothing_else() {
    // The theme gallery shows each pack in an iframe of the shell's own page, so `frame-ancestors` is 'self', never 'none' or a wildcard.
    // `frame-src` keeps an app's frame on Mini: without it the app can send its own frame to any website, address and all.
    // `blob:` lets an app's own file be saved (`<a download>`): no website's address begins with it.
    const SHELL: &str = "frame-ancestors 'self'; frame-src 'self' blob:";
    let t = with_notes().await;
    for path in ["/", "/index.html"] {
        let (status, _, csp) = ask_local_once(&t, path, &[]).await;
        if status == 200 {
            assert_eq!(csp.as_deref(), Some(SHELL), "{path}");
        }
    }
    let (status, _, csp) = ask_local_once(&t, "/", &[]).await;
    assert_eq!((status, csp.as_deref()), (200, Some(SHELL)));
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn the_local_shell_is_served_to_a_navigation_and_its_own_pages_only() {
    let t = with_notes().await;
    // A typed navigation or the desktop window's first load.
    assert_eq!(ask_local(&t, "/", &[]).await.0, 200);
    assert_eq!(ask_local(&t, "/", &[("sec-fetch-site", "none")]).await.0, 200);
    let own = format!("{}/", t.base);
    assert_eq!(ask_local(&t, "/", &[("referer", own.as_str())]).await.0, 200);
    for headers in [
        &[("sec-fetch-site", "cross-site")][..],
        &[("origin", "null")],
        &[("referer", "https://evil.example/")],
    ] {
        assert_eq!(ask_local(&t, "/", headers).await.0, 403, "{headers:?}");
    }
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn a_made_up_token_does_not_open_a_local_app_file_to_another_site() {
    let t = with_notes().await;
    for page in [&[("origin", "null")][..], &[("origin", "null"), ("referer", "https://evil.example/")]] {
        for path in [LOCAL_APP_FILE, "/"] {
            let headers = [page, &[("authorization", "Bearer x")]].concat();
            let (status, allow, _) = ask_local(&t, path, &headers).await;
            assert_eq!(status, 403, "{path} {headers:?}");
            if path == LOCAL_APP_FILE {
                assert_eq!(allow, None, "{headers:?}");
            }
        }
    }
    t.host.stop().await.unwrap();
}

/// Asks the local host for `path` with browser `headers`, following no redirect: status, `Location`,
/// `Content-Security-Policy`.
async fn ask_local_once(t: &T, path: &str, headers: &[(&str, &str)]) -> (u16, Option<String>, Option<String>) {
    let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap();
    let mut request = client.get(t.url(path));
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let response = request.send().await.unwrap();
    let header = |name: &str| response.headers().get(name).map(|v| v.to_str().unwrap().to_owned());
    (response.status().as_u16(), header("location"), header("content-security-policy"))
}

/// Sends `target` exactly as written (an HTTP client would normalise `..` and `%2e%2e`); the status.
async fn raw_status(t: &T, target: &str) -> u16 {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let addr = t.base.trim_start_matches("http://");
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let request = format!("GET {target} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut reply = String::new();
    stream.read_to_string(&mut reply).await.unwrap();
    reply.split(' ').nth(1).unwrap().parse().unwrap()
}

/// The grant path the shell's navigation to the notes app's page gets.
async fn notes_grant_path(t: &T) -> String {
    let (status, location, _) = ask_local_once(t, LOCAL_APP_FILE, &[("sec-fetch-site", "same-origin")]).await;
    assert_eq!(status, 307);
    location.unwrap()
}

/// The path the shell really navigates to names the package by `version~sha256` (`app_asset_selector`): its
/// redirect is `no-store`, the grant covers exactly that selector (not the bare version, not another digest), the
/// CSP names the grant path with it, and an ETag revalidation is answered `304` only under the live grant, never
/// to a request the same-server rules refuse.
#[tokio::test]
async fn a_version_and_sha256_selector_is_served_under_a_grant_for_exactly_that_selector() {
    async fn ask(t: &T, path: &str, headers: &[(&str, &str)]) -> reqwest::Response {
        let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap();
        let mut request = client.get(t.url(path));
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        request.send().await.unwrap()
    }
    fn header(response: &reqwest::Response, name: &str) -> Option<String> {
        response.headers().get(name).map(|v| v.to_str().unwrap().to_owned())
    }
    let t = start(false).await;
    let installed = t.install(&notes_pkg(&t.pkgs), json!({ "kind": "user" }), &[]).await;
    let sha = installed["sha256"].as_str().unwrap().to_owned();
    let public = format!("/apps/dev.test.notes/1.0.0~{sha}/ui/index.html");

    let redirect = ask(&t, &public, &[("sec-fetch-site", "same-origin")]).await;
    assert_eq!(redirect.status(), 307);
    assert_eq!(header(&redirect, "cache-control").as_deref(), Some("no-store"));
    let granted = header(&redirect, "location").unwrap();
    assert!(granted.starts_with("/_grant/") && granted.ends_with(&public), "{granted}");

    let served = ask(&t, &granted, &[]).await;
    assert_eq!(served.status(), 200);
    let csp = header(&served, "content-security-policy").unwrap();
    let own = granted.strip_suffix("ui/index.html").unwrap();
    assert!(csp.contains(&format!("{}{own}", t.base)), "{csp}");
    assert!(!csp.contains(&format!("{}/apps/", t.base)), "{csp}");
    let etag = header(&served, "etag").unwrap();
    assert_eq!(ask(&t, &granted, &[("if-none-match", &etag)]).await.status(), 304);

    let other_digest = "0".repeat(64);
    for selector in ["1.0.0".to_owned(), format!("1.0.0~{other_digest}")] {
        let elsewhere = granted.replace(&format!("1.0.0~{sha}"), &selector);
        let response = ask(&t, &elsewhere, &[("if-none-match", "*")]).await;
        assert_eq!(response.status(), 403, "{elsewhere}");
        assert!(header(&response, "etag").is_none(), "{elsewhere}");
    }
    let refusals: [&[(&str, &str)]; 3] = [
        &[("sec-fetch-site", "cross-site"), ("if-none-match", &etag)],
        &[("origin", "null"), ("if-none-match", &etag)],
        &[("referer", "https://evil.example/"), ("if-none-match", "*")],
    ];
    for headers in refusals {
        let response = ask(&t, &public, headers).await;
        assert_eq!(response.status(), 403, "{headers:?}");
        assert!(header(&response, "etag").is_none(), "{headers:?}");
    }
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn an_app_frame_cannot_get_another_apps_file() {
    let t = with_notes().await;
    // A second installed app, whose real file the shell itself can open.
    let other = simple_pkg(&t.pkgs, "dev.test.other", json!([]));
    t.install(&other, json!({ "kind": "user" }), &[]).await;
    const OTHER_APP_FILE: &str = "/apps/dev.test.other/0.1.0/ui/index.html";
    let (status, location, _) = ask_local_once(&t, OTHER_APP_FILE, &[("sec-fetch-site", "same-origin")]).await;
    assert_eq!(status, 307);
    let opened = ask_local_once(&t, &location.unwrap(), &[("origin", "null"), ("sec-fetch-site", "cross-site")]).await;
    assert_eq!(opened.0, 200, "the file exists and the shell's grant opens it");
    // A sandboxed app frame says `cross-site` or `same-site`, with a Referer that is the origin only.
    let own = format!("{}/", t.base);
    for site in ["cross-site", "same-site"] {
        let headers = [("origin", "null"), ("referer", own.as_str()), ("sec-fetch-site", site)];
        let (status, location, csp) = ask_local_once(&t, OTHER_APP_FILE, &headers).await;
        assert_eq!(status, 403, "{site}");
        assert_eq!((location, csp), (None, None), "{site}");
    }
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn an_app_frame_cannot_get_a_grant_by_naming_its_own_app() {
    let t = with_notes().await;
    let page = format!("{}{LOCAL_APP_FILE}", t.base);
    for referer in [format!("{}/", t.base), page] {
        let headers = [("origin", "null"), ("referer", referer.as_str()), ("sec-fetch-site", "cross-site")];
        let (status, location, _) = ask_local_once(&t, LOCAL_APP_FILE, &headers).await;
        assert_eq!(status, 403, "{referer}");
        assert_eq!(location, None, "{referer}");
    }
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn the_shell_frame_navigation_gets_a_grant_and_the_frame_loads_its_own_files() {
    let t = with_notes().await;
    for site in ["same-origin", "none"] {
        let (status, location, _) = ask_local_once(&t, LOCAL_APP_FILE, &[("sec-fetch-site", site)]).await;
        assert_eq!(status, 307, "{site}");
        assert!(location.unwrap().starts_with("/_grant/"), "{site}");
    }
    // Every navigation gets a fresh grant.
    assert_ne!(notes_grant_path(&t).await, notes_grant_path(&t).await);
    // The opaque frame then asks under the grant path with nothing to say who it is.
    let grant = notes_grant_path(&t).await;
    let headers = [("origin", "null"), ("sec-fetch-site", "cross-site")];
    let (status, _, csp) = ask_local_once(&t, &grant, &headers).await;
    assert_eq!(status, 200);
    let csp = csp.unwrap();
    let own = grant.strip_suffix("ui/index.html").unwrap();
    let port = local_port(&t);
    assert!(csp.contains(&format!("img-src 'self' data: blob: http://127.0.0.1:{port}{own}")), "{csp}");
    assert!(csp.contains(&format!("http://127.0.0.1:{port}{own}")), "{csp}");
    // Images: the own path and the icon endpoint, not the host.
    let (img, _) = csp.split_once("; connect-src").unwrap();
    assert!(img.contains(&format!("http://127.0.0.1:{port}/api/v1/apps/")), "{csp}");
    assert!(!img.contains(&format!("http://127.0.0.1:{port} ")), "{csp}");
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn a_grant_for_one_app_does_not_open_another() {
    let t = with_notes().await;
    let grant = notes_grant_path(&t).await;
    let own = grant.strip_suffix("ui/index.html").unwrap().to_owned();
    assert_eq!(raw_status(&t, &format!("{own}ui/index.html")).await, 200);
    let (base, _) = own.split_once("/apps/").unwrap();
    for target in [
        format!("{base}/apps/dev.test.notes/1.0.01/ui/index.html"),
        format!("{base}/apps/dev.test.notes/1.0/ui/index.html"),
        format!("{base}/apps/dev.test.other/1.0.0/main.js"),
        format!("{own}../../other/1.0.0/main.js"),
        format!("{own}%2e%2e/%2e%2e/other/1.0.0/main.js"),
        format!("{own}%2E%2E%2fother/1.0.0/main.js"),
        format!("{own}ui/..%2f..%2f..%2fother/1.0.0/main.js"),
        format!("{base}/apps/dev.test.notes/%2e%2e/dev.test.other/1.0.0/main.js"),
        format!("{base}x/apps/dev.test.notes/1.0.0/ui/index.html"),
        "/_grant/not-a-grant/apps/dev.test.notes/1.0.0/ui/index.html".to_owned(),
    ] {
        assert_eq!(raw_status(&t, &target).await, 403, "{target}");
    }
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn a_browser_without_fetch_metadata_keeps_the_old_rule() {
    let t = with_notes().await;
    let own = format!("{}/", t.base);
    // The old rule: no headers (typed, or the first load) and an own Referer pass.
    for headers in [&[][..], &[("referer", own.as_str())], &[("origin", "null"), ("referer", own.as_str())]] {
        let (status, location, _) = ask_local_once(&t, LOCAL_APP_FILE, headers).await;
        assert_eq!(status, 307, "{headers:?}");
        assert!(location.unwrap().starts_with("/_grant/"), "{headers:?}");
    }
    // And what it refused stays refused, whatever the browser sends.
    for headers in [
        &[("origin", "null")][..],
        &[("referer", "https://evil.example/")],
        &[("origin", "null"), ("referer", "https://evil.example/")],
    ] {
        let (status, location, _) = ask_local_once(&t, LOCAL_APP_FILE, headers).await;
        assert_eq!((status, location), (403, None), "{headers:?}");
    }
    t.host.stop().await.unwrap();
}

/// Asks the local host for `path` as if the browser had reached it under `host` (`Host` and, as a
/// page there would, `Referer`); answers status and body.
async fn ask_local_as(t: &T, path: &str, host: &str) -> (u16, String) {
    let response = reqwest::Client::new()
        .get(t.url(path))
        .header("host", host)
        .header("referer", format!("http://{host}/"))
        .header("sec-fetch-site", "same-origin")
        .send()
        .await
        .unwrap();
    (response.status().as_u16(), response.text().await.unwrap())
}

/// The local host's port.
fn local_port(t: &T) -> &str {
    t.base.rsplit_once(':').unwrap().1
}

/// `Host` values a page rebound to 127.0.0.1 (or reaching it some other way) sends: any name but
/// this server's own.
fn rebound_names(t: &T) -> Vec<String> {
    let port = local_port(t);
    vec![format!("evil.example:{port}"), "evil.example".into(), "127.0.0.1:1".into(), format!("relay.test:{port}")]
}

#[tokio::test]
async fn a_rebound_host_name_gets_no_local_app_file() {
    let t = with_notes().await;
    for host in rebound_names(&t) {
        let (status, body) = ask_local_as(&t, LOCAL_APP_FILE, &host).await;
        assert_eq!((status, body.as_str()), (403, mini_host::auth::NOT_OWN_NAME), "{host}");
    }
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn a_rebound_host_name_gets_no_shell_file() {
    let t = with_notes().await;
    for host in rebound_names(&t) {
        for path in ["/", "/assets/index.js", "/settings"] {
            let (status, body) = ask_local_as(&t, path, &host).await;
            assert_eq!((status, body.as_str()), (403, mini_host::auth::NOT_OWN_NAME), "{host} {path}");
        }
    }
    t.host.stop().await.unwrap();
}

#[tokio::test]
async fn the_loopback_host_still_loads_the_shell_and_its_app_files() {
    let t = with_notes().await;
    let port = local_port(&t);
    for host in [format!("127.0.0.1:{port}"), format!("localhost:{port}"), format!("[::1]:{port}")] {
        assert_eq!(ask_local_as(&t, "/", &host).await.0, 200, "{host}");
        assert_eq!(ask_local_as(&t, LOCAL_APP_FILE, &host).await.0, 200, "{host}");
    }
    t.host.stop().await.unwrap();
}

#[cfg(unix)]
fn pid_alive(pid: u32) -> bool {
    std::process::Command::new("kill")
        .args(["-0", &pid.to_string()])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(unix)]
async fn wait_pty_ended(t: &T, pty_id: &str, pid: u32) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let (_, list) = t.get("/api/v1/sessions", &t.shell).await;
        let listed = list.as_array().unwrap().iter().any(|s| s["id"] == pty_id);
        if !listed && !pid_alive(pid) {
            return;
        }
        assert!(tokio::time::Instant::now() < deadline, "PTY {pty_id} (pid {pid}) still alive/listed");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn uninstall_teardown_is_scope_aware() {
    const APP: &str = "dev.test.uninst";
    let dir = tempfile::tempdir().unwrap();
    let worker = HangWorker::for_app(APP);
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .capabilities(mini_host::default_capabilities())
        .worker(Arc::new(worker))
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

    let manifest = json!({
        "schema": "mini.app/v1", "id": APP, "name": "Uninst", "version": "0.1.0",
        "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Uninst", "slots": ["pane"]}],
        "actions": [
            {"id": "uninst.hang.v1", "title": "Hang", "sideEffect": "none", "handler": "worker"},
            {"id": "uninst.ui.v1", "title": "UI", "sideEffect": "none", "handler": "ui"}
        ],
        "capabilities": [{"id": "storage.kv"}, {"id": "host.pty", "reason": "Shell"}],
        "settings": [{"key": "mode", "type": "string", "title": "Mode", "default": "a"}]
    });
    let pkg = build_pkg(&t.pkgs, "uninst", &[("manifest.json", manifest.to_string()), ("ui/index.html", "<p>u</p>".into()), ("worker.js", "export default {}".into())]);

    // 1. Single-scope normal uninstall ends PTY child, worker call, UI invocation, and token.
    t.install(&pkg, json!({ "kind": "user" }), &["host.pty"]).await;
    let tk1 = t.app_token(APP).await;
    let mut ws = t.ws(&t.shell).await;
    let (st, p1) = t.post("/api/v1/cap/host.pty/spawn", &tk1, json!({ "shell": "/bin/sleep", "args": ["60"], "cols": 80, "rows": 24 })).await;
    assert_eq!(st, 200, "{p1}");
    let pty1_id = p1["id"].as_str().unwrap().to_string();
    let pty1_pid = p1["pid"].as_u64().unwrap() as u32;
    assert!(pid_alive(pty1_pid));

    let hang = {
        let (url, shell) = (t.url("/api/v1/actions/invoke"), t.shell.clone());
        tokio::spawn(async move { call("POST", url, Some(shell), Some(json!({ "action": "uninst.hang.v1", "input": {} }))).await })
    };
    let ui = {
        let (url, shell) = (t.url("/api/v1/actions/invoke"), t.shell.clone());
        tokio::spawn(async move { call("POST", url, Some(shell), Some(json!({ "action": "uninst.ui.v1", "input": {} }))).await })
    };
    next_event(&mut ws, |e| e["type"] == "action.ui_invoke").await;
    tokio::time::sleep(Duration::from_millis(150)).await;

    let (st, r) = t.delete(&format!("/api/v1/apps/{APP}"), &t.shell).await;
    assert_eq!(st, 200, "{r}");
    for j in [hang, ui] {
        let (st, r) = j.await.unwrap();
        assert_eq!(st, 409, "{r}");
        assert_eq!(r["error"]["code"], "conflict");
    }
    wait_pty_ended(&t, &pty1_id, pty1_pid).await;
    assert_eq!(t.get(&format!("/api/v1/apps/{APP}/settings"), &tk1).await.0, 401);

    // 2. Multi-scope: removing an unrelated or shadowed scope keeps the active effective install intact.
    let (_, ctx) = t.get("/api/v1/contexts", &t.shell).await;
    let ws1 = ctx["active"]["workspace"].as_str().unwrap().to_string();
    let (st, ws2_res) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Other" })).await;
    assert_eq!(st, 200, "{ws2_res}");
    let ws2 = ws2_res["id"].as_str().unwrap().to_string();

    t.install(&pkg, json!({ "kind": "user" }), &["host.pty"]).await;
    t.install(&pkg, json!({ "kind": "workspace", "id": ws1 }), &["host.pty"]).await;
    t.install(&pkg, json!({ "kind": "workspace", "id": ws2 }), &["host.pty"]).await;

    let tk_ws1 = t.app_token(APP).await;
    let (st, p2) = t.post("/api/v1/cap/host.pty/spawn", &tk_ws1, json!({ "shell": "/bin/sleep", "args": ["60"], "cols": 80, "rows": 24 })).await;
    assert_eq!(st, 200, "{p2}");
    let pty2_id = p2["id"].as_str().unwrap().to_string();
    let pty2_pid = p2["pid"].as_u64().unwrap() as u32;
    assert!(pid_alive(pty2_pid));

    // Uninstalling another workspace's copy leaves ws1's active PTY and token alive.
    let (st, r) = t.delete(&format!("/api/v1/apps/{APP}?scope=workspace:{ws2}"), &t.shell).await;
    assert_eq!(st, 200, "{r}");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(pid_alive(pty2_pid), "unrelated workspace uninstall must not kill active ws1 PTY");
    assert_eq!(t.get(&format!("/api/v1/apps/{APP}/settings"), &tk_ws1).await.0, 200);

    // Uninstalling the shadowed user copy leaves overriding ws1's active PTY and token alive.
    let (st, r) = t.delete(&format!("/api/v1/apps/{APP}?scope=user"), &t.shell).await;
    assert_eq!(st, 200, "{r}");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(pid_alive(pty2_pid), "shadowed user uninstall must not kill overriding ws1 PTY");
    assert_eq!(t.get(&format!("/api/v1/apps/{APP}/settings"), &tk_ws1).await.0, 200);

    // 3. Removing the active overriding scope tears down its runtime while keeping the fallback healthy.
    t.install(&pkg, json!({ "kind": "user" }), &["host.pty"]).await;
    let (st, r) = t.delete(&format!("/api/v1/apps/{APP}"), &t.shell).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["scope"]["kind"], "workspace");
    wait_pty_ended(&t, &pty2_id, pty2_pid).await;
    assert_eq!(t.get(&format!("/api/v1/apps/{APP}/settings"), &tk_ws1).await.0, 401);

    let (_, apps) = t.get("/api/v1/apps?context=current", &t.shell).await;
    let fallback = apps.as_array().unwrap().iter().find(|a| a["id"] == APP).expect("user fallback visible");
    assert_eq!(fallback["scope"]["kind"], "user");
    let tk_user = t.app_token(APP).await;
    assert_eq!(t.get(&format!("/api/v1/apps/{APP}/settings"), &tk_user).await.0, 200);
    let (st, p3) = t.post("/api/v1/cap/host.pty/spawn", &tk_user, json!({ "shell": "/bin/sleep", "args": ["60"], "cols": 80, "rows": 24 })).await;
    assert_eq!(st, 200, "{p3}");
    let pty3_id = p3["id"].as_str().unwrap().to_string();
    let pty3_pid = p3["pid"].as_u64().unwrap() as u32;
    assert!(pid_alive(pty3_pid));

    // Clean up fallback user install and verify last non-active workspace install cleans up on removal.
    let (st, _) = t.delete(&format!("/api/v1/apps/{APP}?scope=user"), &t.shell).await;
    assert_eq!(st, 200);
    wait_pty_ended(&t, &pty3_id, pty3_pid).await;

    let (st, _) = t.put("/api/v1/contexts/active", &t.shell, json!({ "workspace": ws2 })).await;
    assert_eq!(st, 200);
    t.install(&pkg, json!({ "kind": "workspace", "id": ws2 }), &["host.pty"]).await;
    let tk_ws2 = t.app_token(APP).await;
    let (st, p4) = t.post("/api/v1/cap/host.pty/spawn", &tk_ws2, json!({ "shell": "/bin/sleep", "args": ["60"], "cols": 80, "rows": 24 })).await;
    assert_eq!(st, 200, "{p4}");
    let pty4_id = p4["id"].as_str().unwrap().to_string();
    let pty4_pid = p4["pid"].as_u64().unwrap() as u32;
    assert!(pid_alive(pty4_pid));

    // Switch away to ws1 (no install visible), then remove the last remaining install in ws2.
    let (st, _) = t.put("/api/v1/contexts/active", &t.shell, json!({ "workspace": ws1 })).await;
    assert_eq!(st, 200);
    let (st, r) = t.delete(&format!("/api/v1/apps/{APP}?scope=workspace:{ws2}"), &t.shell).await;
    assert_eq!(st, 200, "{r}");
    wait_pty_ended(&t, &pty4_id, pty4_pid).await;
    assert_eq!(t.get(&format!("/api/v1/apps/{APP}/settings"), &tk_ws2).await.0, 401);

    t.host.stop().await.unwrap();
}

/// `POST /api/v1/apps/{id}/token` hands a local shell its frame's grant path (`entryUrl`), so the frame loads the
/// entry with no `307` hop: the path names exactly the installed `version~sha256`, serves the page, a later token for
/// the same immutable package names the same live grant (so a reopened frame hits the browser's HTTP and bytecode
/// caches, `ui/shell/src/frame/appFramePerfGuard.ui.test.ts`), and a grant for one package opens nothing of another
/// selector.
#[tokio::test]
async fn an_app_token_carries_a_grant_entry_url_that_opens_without_a_redirect() {
    let t = start(false).await;
    let installed = t.install(&notes_pkg(&t.pkgs), json!({ "kind": "user" }), &[]).await;
    let sha = installed["sha256"].as_str().unwrap().to_owned();
    let (st, r) = t.post("/api/v1/apps/dev.test.notes/token", &t.shell, json!({ "instance": "i1" })).await;
    assert_eq!(st, 200, "{r}");
    let entry = r["entryUrl"].as_str().expect("a local shell gets an entryUrl").to_owned();
    let public = format!("/apps/dev.test.notes/1.0.0~{sha}/ui/index.html");
    assert!(entry.starts_with("/_grant/") && entry.ends_with(&public), "{entry}");

    let (status, location, policy) = ask_local_once(&t, &entry, &[]).await;
    assert_eq!(status, 200, "{location:?}");
    assert_eq!(location, None);
    let own = entry.strip_suffix("ui/index.html").unwrap();
    assert!(policy.unwrap().contains(own));

    // A later token for the same `version~sha256` package reuses the live grant, and the grant covers only its package.
    let (st, again) = t.post("/api/v1/apps/dev.test.notes/token", &t.shell, json!({ "instance": "i2" })).await;
    assert_eq!(st, 200, "{again}");
    assert_ne!(again["token"], r["token"]);
    assert_eq!(again["entryUrl"], r["entryUrl"]);
    let elsewhere = entry.replace(&format!("1.0.0~{sha}"), "1.0.0");
    assert_eq!(ask_local_once(&t, &elsewhere, &[]).await.0, 403);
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
        ("floor", "minHost", "99.0.0", Some(format!("Range (dev.test.range) needs Mini 99.0.0 or newer (it declares Mini 99.0.0 or newer), and this is Mini {version}. Update Mini first, then install or update this app."))),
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
async fn fixture_a_ac3_rollback_preserves_compatible_data_writes() {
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
    let old_package = packages.join(before["sha256"].as_str().unwrap());
    let new_package = packages.join(updated["app"]["sha256"].as_str().unwrap());
    assert_eq!(std::fs::read_to_string(new_package.join("ui/index.html")).unwrap(), "Notes v2");

    let token = t.app_token(id).await;
    let updated_note = json!({"text":"first draft", "tags":["updated"]});
    for (key, value) in [("notes", updated_note.clone()), ("index", json!(["notes"]))] {
        assert_eq!(t.post(set, &token, json!({"key":key,"value":value})).await.0, 200);
    }
    assert_eq!(t.put(&settings, &t.shell, json!({"sort":"recent"})).await.0, 200);
    let (status, report) = t.post(&format!("{detail}/started"), &t.shell, json!({
        "scope": updated["app"]["scope"], "sha256": updated["app"]["sha256"],
        "installedAt": updated["app"]["installedAt"], "ok": false
    })).await;
    assert_eq!(status, 200, "{report}");
    assert_eq!(report["rolledBack"], true);
    let (_, after) = t.get(&detail, &t.shell).await;
    assert_eq!(after["version"], "1.0.0");
    assert_eq!(&after["grants"], grants);
    assert_eq!(std::fs::read_to_string(old_package.join("ui/index.html")).unwrap(), "<!doctype html><title>Notes</title>");
    assert!(!new_package.exists());
    let token = t.app_token(id).await;
    let (status, keys) = t.post("/api/v1/cap/storage.kv/list", &token, json!({})).await;
    assert_eq!(status, 200, "{keys}");
    assert_eq!(keys["keys"], json!(["index", "notes"]));
    let (status, note) = t.post("/api/v1/cap/storage.kv/get", &token, json!({"key":"notes"})).await;
    assert_eq!(status, 200, "{note}");
    assert_eq!(note["value"], updated_note);
    assert_eq!(read_v1_note(&note["value"]), Some("first draft"));
    let (status, index) = t.post("/api/v1/cap/storage.kv/get", &token, json!({"key":"index"})).await;
    assert_eq!(status, 200, "{index}");
    assert_eq!(index["value"], json!(["notes"]));
    assert_eq!(t.get(&settings, &t.shell).await.1["sort"], "recent");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn desktop_capabilities_follow_the_session_and_require_an_authenticated_caller() {
    use mini_contract::desktop_capabilities::{Browser, Display, Engine, Notifications, Provider, Snapshot};
    use std::sync::atomic::{AtomicBool, Ordering};
    struct Session(AtomicBool);
    impl Provider for Session {
        fn snapshot(&self) -> Snapshot {
            Snapshot {
                display: Display::Wayland,
                global_shortcuts: self.0.load(Ordering::Relaxed).then_some(false),
                notifications: Notifications::Unknown,
                tray: true,
                screen_capture: false,
                browser: Browser {
                    engine: Engine::WebKitGtk,
                    full_page_capture: true,
                    jpeg_capture: true,
                    site_blocking: true,
                    project_stores: true,
                    clear_project_store: false,
                },
            }
        }
    }

    let path = "/api/v1/desktop/capabilities";
    let session = Arc::new(Session(AtomicBool::new(false)));
    let server = start(false).await;
    assert!(server.host.attach_desktop_capabilities(&session).is_err());
    assert_eq!(server.get(path, &server.shell).await, (200, Value::Null));
    server.host.stop().await.unwrap();

    let t = start_role(false, Arc::new(StubKv), "desktop").await;
    assert_eq!(call("GET", t.url(path), None, None).await.0, 401);
    assert_eq!(t.get(path, &t.shell).await, (200, Value::Null));
    t.host.attach_desktop_capabilities(&session).unwrap();
    assert!(t.host.attach_desktop_capabilities(&session).is_err());
    t.install(&notes_pkg(&t.pkgs), json!({"kind":"user"}), &[]).await;
    let app = t.app_token("dev.test.notes").await;
    assert_eq!(t.get(path, &app).await, (200, json!(session.snapshot())));
    session.0.store(true, Ordering::Relaxed);
    assert_eq!(t.get(path, &app).await.1["globalShortcuts"], false);
    assert_eq!(t.post(path, &app, json!({})).await.0, 405);
    drop(session);
    assert_eq!(t.get(path, &app).await, (200, Value::Null));
    t.host.stop().await.unwrap();
}
