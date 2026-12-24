//! `storage.person` (personscope.rs): the person-wide store the Agent's memory uses (F5, MEM6) on a real host.
//! It follows the person across workspaces, belongs to one app, needs a declaration, dies with the app's data, and its
//! `contexts` op lists workspaces and projects without folder paths.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

struct NoWorker;
impl WorkerExecutor for NoWorker {
    fn run(&self, _a: InstalledApp, _x: String, _i: Value, _actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({})) })
    }
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
            "DELETE" => a.delete(&url).header("Authorization", &token).call().unwrap(),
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
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).capabilities(mini_host::default_capabilities()).ui_dir(None).worker(Arc::new(NoWorker)).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        T { dir, host, shell }
    }
    async fn go(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), tok, body).await
    }
    async fn install(&self, id: &str, caps: &[&str]) {
        let capabilities: Vec<Value> = caps.iter().map(|c| json!({ "id": c, "reason": "test" })).collect();
        let manifest = json!({
            "schema": "mini.app/v1", "id": id, "name": id, "version": "1.0.0",
            "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
            "entry": {"ui": "ui/index.html", "worker": "worker.js"},
            "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "actions": [], "capabilities": capabilities
        });
        let pkg = pkg(&self.dir.path().join("pkgs"), id, &manifest);
        let (st, r) = self.go("POST", "/api/v1/apps/install", &self.shell, Some(json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = self.go("POST", "/api/v1/apps/install/confirm", &self.shell, Some(json!({ "reviewId": r["review"]["id"], "grants": caps }))).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    async fn token(&self, id: &str) -> String {
        let (st, r) = self.go("POST", &format!("/api/v1/apps/{id}/token"), &self.shell, Some(json!({ "instance": "i1" }))).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
    async fn person(&self, tok: &str, op: &str, body: Value) -> (u16, Value) {
        self.go("POST", &format!("/api/v1/cap/storage.person/{op}"), tok, Some(body)).await
    }
    async fn kv(&self, tok: &str, op: &str, body: Value) -> (u16, Value) {
        self.go("POST", &format!("/api/v1/cap/storage.kv/{op}"), tok, Some(body)).await
    }
    async fn new_workspace(&self, name: &str) -> String {
        let (st, r) = self.go("POST", "/api/v1/local/workspaces", &self.shell, Some(json!({ "name": name }))).await;
        assert_eq!(st, 200, "{r}");
        r["id"].as_str().unwrap().to_string()
    }
    async fn switch(&self, ws: &str) {
        let (st, r) = self.go("PUT", "/api/v1/contexts/active", &self.shell, Some(json!({ "workspace": ws }))).await;
        assert_eq!(st, 200, "{r}");
    }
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

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_store_follows_the_person_across_workspaces_but_storage_kv_does_not() {
    let t = T::start().await;
    t.install("dev.test.mem", &["storage.kv", "storage.person"]).await;
    let tok = t.token("dev.test.mem").await;
    let w2 = t.new_workspace("Second").await;

    let (st, r) = t.person(&tok, "set", json!({ "key": "mem/a", "value": { "text": "prefers short answers" } })).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.kv(&tok, "set", json!({ "key": "mem/a", "value": "workspace one only" })).await;
    assert_eq!(st, 200, "{r}");

    t.switch(&w2).await;
    let (_, old_view) = t.kv(&tok, "get", json!({ "key": "mem/a" })).await;
    assert_eq!(old_view["value"], "workspace one only");
    let tok = t.token("dev.test.mem").await;
    let (st, r) = t.person(&tok, "get", json!({ "key": "mem/a" })).await;
    assert_eq!((st, &r["value"]["text"]), (200, &json!("prefers short answers")), "{r}");
    let (_, r) = t.kv(&tok, "get", json!({ "key": "mem/a" })).await;
    assert!(r["value"].is_null(), "storage.kv stays per workspace: {r}");

    // list and delete work from the other workspace too
    t.person(&tok, "set", json!({ "key": "mem/b", "value": 1 })).await;
    let (_, r) = t.person(&tok, "list", json!({ "prefix": "mem/" })).await;
    assert_eq!(r["keys"], json!(["mem/a", "mem/b"]));
    assert_eq!(t.person(&tok, "delete", json!({ "key": "mem/a" })).await.0, 200);
    let (_, r) = t.person(&tok, "list", json!({})).await;
    assert_eq!(r["keys"], json!(["mem/b"]));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn it_needs_a_declaration_and_belongs_to_one_app() {
    let t = T::start().await;
    t.install("dev.test.mem", &["storage.kv", "storage.person"]).await;
    t.install("dev.test.other", &["storage.kv", "storage.person"]).await;
    t.install("dev.test.plain", &["storage.kv"]).await;

    // an app that did not declare it is refused
    let plain = t.token("dev.test.plain").await;
    let (st, r) = t.person(&plain, "get", json!({ "key": "k" })).await;
    assert_eq!(st, 403, "{r}");

    // two apps with the capability do not see each other's data
    let (a, b) = (t.token("dev.test.mem").await, t.token("dev.test.other").await);
    t.person(&a, "set", json!({ "key": "k", "value": "mine" })).await;
    let (_, r) = t.person(&b, "get", json!({ "key": "k" })).await;
    assert!(r["value"].is_null(), "{r}");
    t.person(&b, "set", json!({ "key": "k", "value": "theirs" })).await;
    let (_, r) = t.person(&a, "get", json!({ "key": "k" })).await;
    assert_eq!(r["value"], "mine");
    let (st, r) = t.person(&a, "getMany", json!({ "keys": ["k", "gone"] })).await;
    assert_eq!((st, &r), (200, &json!({ "values": { "k": "mine" } })));
    let (_, r) = t.person(&b, "getMany", json!({ "keys": ["k"] })).await;
    assert_eq!(r["values"]["k"], "theirs");
    assert_eq!(t.person(&plain, "getMany", json!({ "keys": ["k"] })).await.0, 403);
    let (st, _) = t.person(&t.shell, "getMany", json!({ "keys": ["k"] })).await;
    assert!(st == 400 || st == 403, "{st}");

    // the shell token (the person's own UI) has no app to name, so it cannot read an app's store through the cap route
    let (st, _) = t.person(&t.shell, "get", json!({ "key": "k" })).await;
    assert!(st == 400 || st == 403, "{st}");
    // bad input
    assert_eq!(t.person(&a, "get", json!({})).await.0, 400);
    assert_eq!(t.person(&a, "set", json!({ "key": "x".repeat(600), "value": 1 })).await.0, 400);
    assert_eq!(t.person(&a, "set", json!({ "key": "big", "value": "x".repeat(1_100_000) })).await.0, 400);
    assert_eq!(t.person(&a, "nope", json!({})).await.0, 404);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn uninstalling_with_data_removes_the_person_store() {
    let t = T::start().await;
    t.install("dev.test.mem", &["storage.kv", "storage.person"]).await;
    let tok = t.token("dev.test.mem").await;
    t.person(&tok, "set", json!({ "key": "k", "value": "x" })).await;
    let (st, r) = t.go("GET", "/api/v1/apps/dev.test.mem", &t.shell, None).await;
    assert_eq!(st, 200, "{r}");
    assert!(r["storage"]["keys"].as_u64().unwrap_or(0) >= 1, "the per-app storage figure counts it: {r}");
    let (st, r) = t.go("DELETE", "/api/v1/apps/dev.test.mem?purge=1", &t.shell, None).await;
    assert_eq!(st, 200, "{r}");
    t.install("dev.test.mem", &["storage.kv", "storage.person"]).await;
    let tok = t.token("dev.test.mem").await;
    let (_, r) = t.person(&tok, "get", json!({ "key": "k" })).await;
    assert!(r["value"].is_null(), "purged with the app: {r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn contexts_lists_workspaces_by_id_and_name_without_folders() {
    let t = T::start().await;
    t.install("dev.test.mem", &["storage.person"]).await;
    let tok = t.token("dev.test.mem").await;
    let folder = t.dir.path().join("secret-folder");
    std::fs::create_dir_all(&folder).unwrap();
    let (st, r) = t.go("POST", "/api/v1/local/workspaces", &t.shell, Some(json!({ "name": "Work", "folder": folder }))).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.person(&tok, "contexts", json!({})).await;
    assert_eq!(st, 200, "{r}");
    let names: Vec<&str> = r["workspaces"].as_array().unwrap().iter().map(|w| w["name"].as_str().unwrap()).collect();
    assert!(names.contains(&"Work"), "{r}");
    assert!(r["workspaces"].as_array().unwrap().iter().all(|w| w["kind"] == "local" && w["projects"].as_array().unwrap().is_empty()));
    assert!(r["active"]["workspace"].as_str().is_some());
    assert!(!r.to_string().contains("secret-folder"), "no folder paths leave the host: {r}");
}
