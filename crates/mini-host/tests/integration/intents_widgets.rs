//! Intents (CONTRACT § 3.8) and widgets (§ 3.7) on a real host (port 0): the handler list, delivery through
//! the dispatcher as the sending app (receiver's rules apply, no `actions.invoke` needed), view handlers,
//! URL schemes, manifest checks at install and `GET /api/v1/widgets`.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// Echoes what it was asked to run, and who asked.
struct EchoWorker;
impl WorkerExecutor for EchoWorker {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({ "app": app.id, "action": action, "input": input, "actor": actor })) })
    }
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    pkgs: PathBuf,
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(EchoWorker)).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        let pkgs = dir.path().join("pkgs");
        std::fs::create_dir_all(&pkgs).unwrap();
        T { _dir: dir, host, shell, pkgs }
    }
    async fn get(&self, p: &str, tok: &str) -> (u16, Value) {
        call("GET", format!("{}{p}", self.host.url()), tok, None).await
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host.url()), tok, Some(body)).await
    }
    async fn try_install(&self, manifest: Value) -> (u16, Value) {
        let id = manifest["id"].as_str().unwrap().to_string();
        let pkg = pkg(&self.pkgs, &id, &manifest);
        let (st, r) = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
        if st == 200 && r["status"] == "review" {
            let grants: Vec<Value> = manifest["capabilities"].as_array().cloned().unwrap_or_default().iter().map(|c| c["id"].clone()).collect();
            return self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
        }
        (st, r)
    }
    async fn install(&self, manifest: Value) {
        let (st, r) = self.try_install(manifest).await;
        assert_eq!(st, 200, "{r}");
    }
    async fn app_token(&self, id: &str) -> String {
        let (st, r) = self.post(&format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
}

fn pkg(dir: &Path, id: &str, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("worker.js", "export default {};".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
    ] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn app(id: &str, name: &str, extra: Value) -> Value {
    let mut m = json!({
        "schema": "mini.app/v1", "id": id, "name": name, "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane", "full-page"]}],
        "actions": [], "capabilities": [{"id": "storage.kv", "reason": "x"}]
    });
    for (k, v) in extra.as_object().unwrap() {
        m[k] = v.clone();
    }
    m
}

const SENDER: &str = "dev.test.sender";
const NOTES: &str = "dev.test.notes";
const VIEWER: &str = "dev.test.viewer";

async fn setup() -> T {
    let t = T::start().await;
    t.install(app(SENDER, "Sender", json!({}))).await;
    t.install(app(NOTES, "Notes", json!({
        "actions": [
            {"id": "tnotes.create.v1", "title": "Create", "sideEffect": "local", "handler": "worker",
             "input": {"type": "object", "properties": {"text": {"type": "string"}, "title": {"type": "string"}}, "required": ["text"]}},
            {"id": "tnotes.widget.pinned.v1", "title": "Pinned", "sideEffect": "none", "handler": "worker"}
        ],
        "intents": [
            {"intent": "share.url", "title": "Save to Notes", "action": "tnotes.create.v1", "map": {"text": "{$.title}\n{$.url}", "title": "$.title"}},
            {"intent": "create.note", "title": "New note", "action": "tnotes.create.v1", "result": {"view": "main", "params": {"noteId": "$.input.text"}}}
        ],
        "widgets": [{"id": "pinned", "title": "Pinned notes", "action": "tnotes.widget.pinned.v1", "sizes": ["s", "m"], "defaultSize": "m", "refreshSec": 120}]
    }))).await;
    t.install(app(VIEWER, "Viewer", json!({
        "intents": [
            {"intent": "share.url", "title": "Read later", "view": "main"},
            {"intent": "open.url", "title": "Open file", "view": "main", "schemes": ["file"]}
        ]
    }))).await;
    t
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn handlers_are_listed_for_the_shell_only() {
    let t = setup().await;
    let (st, r) = t.get("/api/v1/intents?intent=share.url&context=current", &t.shell).await;
    assert_eq!(st, 200, "{r}");
    let hs = r["handlers"].as_array().unwrap();
    assert_eq!(hs.len(), 2, "{r}");
    assert_eq!(hs[0]["appName"], "Notes", "sorted by app name");
    assert_eq!(hs[0]["id"], format!("{NOTES}/tnotes.create.v1"));
    assert_eq!(hs[0]["kind"], "action");
    assert_eq!(hs[0]["sideEffect"], "local");
    assert_eq!(hs[1]["id"], format!("{VIEWER}/view:main"));
    assert_eq!(hs[1]["kind"], "view");
    // `from` leaves the sender's own handlers out.
    let (_, r) = t.get(&format!("/api/v1/intents?intent=share.url&from={NOTES}"), &t.shell).await;
    assert_eq!(r["handlers"].as_array().unwrap().len(), 1);
    let (_, r) = t.get("/api/v1/intents", &t.shell).await;
    assert_eq!(r["handlers"].as_array().unwrap().len(), 4);
    let open = r["handlers"].as_array().unwrap().iter().find(|h| h["intent"] == "open.url").cloned().unwrap();
    assert_eq!(open["schemes"], json!(["file"]));
    // An app never sees who else is installed.
    let tok = t.app_token(SENDER).await;
    let (st, _) = t.get("/api/v1/intents?intent=share.url", &tok).await;
    assert_eq!(st, 403);
    let (st, _) = t.post("/api/v1/intents/deliver", &tok, json!({"from": SENDER, "intent": "share.url", "data": {"url": "https://a.example"}, "handler": format!("{NOTES}/tnotes.create.v1")})).await;
    assert_eq!(st, 403, "only the shell delivers");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn delivery_runs_as_the_sender_and_rules_apply() {
    let t = setup().await;
    let handler = format!("{NOTES}/tnotes.create.v1");
    let (st, r) = t
        .post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "share.url", "data": {"url": "https://a.example/p", "title": "A page"}, "handler": handler}))
        .await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["status"], "ok");
    let out = &r["output"];
    assert_eq!(out["action"], "tnotes.create.v1");
    assert_eq!(out["input"], json!({"text": "A page\nhttps://a.example/p", "title": "A page"}), "map applied, nothing else passed");
    assert_eq!(out["actor"], json!({"kind": "app", "appId": SENDER}), "runs as the sending app, which has no actions.invoke grant");

    // Without a map the data is the input.
    let (_, r) = t.post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "create.note", "data": {"text": "hi"}, "handler": handler})).await;
    assert_eq!(r["output"]["input"], json!({"text": "hi"}));

    // The handler said which view shows what it made: the shell is told how to open it, with the ids from the action's output.
    assert_eq!(r["open"], json!({"appId": NOTES, "view": "main", "params": {"noteId": "hi"}}), "{r}");
    // A way back that is not one is refused, and says which field.
    let (st, r) = t.post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "create.note", "data": {"text": "hi", "back": {"view": "", "params": {}}}, "handler": handler})).await;
    assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("back.view"), "{r}");
    // Bad data for a standard intent is refused before anything runs.
    let (st, r) = t.post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "share.url", "data": {"title": "no url"}, "handler": handler})).await;
    assert_eq!(st, 400, "{r}");
    // A handler for another intent is not a handler for this one.
    let (st, _) = t.post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "open.url", "data": {"url": "https://a.example"}, "handler": handler})).await;
    assert_eq!(st, 404);

    // The receiver's rules apply to the sender.
    let (st, _) = t.post("/api/v1/rules", &t.shell, json!({"actorKind": "any", "actionPattern": "tnotes.create.*", "decision": "deny"})).await;
    assert_eq!(st, 200);
    let (st, r) = t.post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "create.note", "data": {"text": "blocked"}, "handler": handler})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["ok"], false);
    assert_eq!(r["status"], "denied");
    assert_eq!(r["error"]["code"], "denied_by_rule");

    // Delivery is in the activity log.
    let (_, a) = t.get("/api/v1/activity?q=intent", &t.shell).await;
    assert!(a.to_string().contains("intent.delivered"), "{a}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn view_handlers_open_with_params_and_schemes_filter() {
    let t = setup().await;
    let (st, r) = t
        .post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "share.url", "data": {"url": "https://a.example"}, "handler": format!("{VIEWER}/view:main")}))
        .await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "opened");
    assert_eq!(r["view"]["viewId"], "main");
    assert_eq!(r["view"]["params"], json!({"intent": "share.url", "data": {"url": "https://a.example"}, "from": SENDER}));
    assert_eq!(r["view"]["by"], json!({"kind": "app", "appId": SENDER}));
    let file = format!("{VIEWER}/view:main");
    let (st, _) = t.post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "open.url", "data": {"url": "https://a.example"}, "handler": file})).await;
    assert_eq!(st, 400, "a file-only handler does not take web pages");
    let (st, r) = t.post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "open.url", "data": {"url": "file:///tmp/a.txt"}, "handler": file})).await;
    assert_eq!(st, 200, "{r}");
    // A disabled sender cannot send.
    let (st, _) = t.post(&format!("/api/v1/apps/{SENDER}/disable"), &t.shell, json!({})).await;
    assert_eq!(st, 200);
    let (st, _) = t.post("/api/v1/intents/deliver", &t.shell, json!({"from": SENDER, "intent": "open.url", "data": {"url": "file:///tmp/a.txt"}, "handler": file})).await;
    assert_eq!(st, 403);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn manifests_with_bad_widgets_or_intents_are_refused() {
    let t = T::start().await;
    let (st, r) = t
        .try_install(app("dev.test.badw", "Bad", json!({
            "actions": [{"id": "bad.do.v1", "title": "Do", "sideEffect": "local", "handler": "worker"}],
            "widgets": [{"id": "w", "title": "W", "action": "bad.do.v1"}]
        })))
        .await;
    assert_eq!(st, 400, "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("side effect none"), "{r}");
    let (st, r) = t.try_install(app("dev.test.badi", "Bad", json!({ "intents": [{"intent": "share.url", "title": "X", "view": "nope"}] }))).await;
    assert_eq!(st, 400, "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn widgets_are_listed_for_the_shell_and_dashboard_apps() {
    let t = setup().await;
    let (st, r) = t.get("/api/v1/widgets?context=current", &t.shell).await;
    assert_eq!(st, 200, "{r}");
    let ws = r["widgets"].as_array().unwrap();
    assert_eq!(ws.len(), 1, "{r}");
    let w = &ws[0];
    assert_eq!(w["key"], format!("{NOTES}/pinned"));
    assert_eq!(w["appName"], "Notes");
    assert_eq!(w["action"], "tnotes.widget.pinned.v1");
    assert_eq!(w["sizes"], json!(["s", "m"]));
    assert_eq!(w["defaultSize"], "m");
    assert_eq!(w["refreshSec"], 120);
    assert_eq!(w["input"], json!({"type": "object"}));
    // An app needs actions.invoke (the Dashboard runs other apps' widget actions).
    let tok = t.app_token(SENDER).await;
    let (st, _) = t.get("/api/v1/widgets", &tok).await;
    assert_eq!(st, 403);
    t.install(app("dev.test.dash", "Dash", json!({ "capabilities": [{"id": "actions.invoke", "reason": "Run widgets"}] }))).await;
    let tok = t.app_token("dev.test.dash").await;
    let (st, r) = t.get("/api/v1/widgets", &tok).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["widgets"].as_array().unwrap().len(), 1);
    // A disabled app's widgets are gone.
    t.post(&format!("/api/v1/apps/{NOTES}/disable"), &t.shell, json!({})).await;
    let (_, r) = t.get("/api/v1/widgets", &t.shell).await;
    assert!(r["widgets"].as_array().unwrap().is_empty());
}
