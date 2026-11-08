//! PAR5: the Agent writes its own memory through an action of its own app. In Ask mode the person approves
//! the action once; the worker's nested write to the app's own `storage.kv` must not ask a second time.
//! Other capabilities stay gated for the agent actor.

use mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, Context, HostEnv, InstalledApp, MiniResult, SideEffect, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

struct StubKv;
impl Capability for StubKv {
    fn id(&self) -> &'static str {
        "storage.kv"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["get", "set"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        if op == "get" { SideEffect::None } else { SideEffect::Local }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let ns = format!("app:{}:user", call.app_id.clone().unwrap_or_default());
            let key = call.args["key"].as_str().unwrap_or_default().to_string();
            let env = call.env.clone();
            Ok(CapOutput::Json(match call.op.as_str() {
                "get" => json!({ "value": env.kv_get(&ns, &key)? }),
                _ => {
                    env.kv_set(&ns, &key, &call.args["value"])?;
                    json!({})
                }
            }))
        })
    }
}

/// `*.remember.v1` writes `memory` into the app's own kv through the checked path, as the invoker.
struct Remember;
impl WorkerExecutor for Remember {
    fn run(&self, app: InstalledApp, _action: String, input: Value, actor: Actor, context: Context, _t: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move {
            env.cap(actor, app.id.clone(), context, "storage.kv".into(), "set".into(), json!({ "key": "memory.md", "value": input["text"] })).await?;
            Ok(json!({ "ok": true }))
        })
    }
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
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
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

impl T {
    async fn go(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), tok, body).await
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn own_memory_write_is_approved_once_not_twice() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).capability(Arc::new(StubKv)).ui_dir(None).worker(Arc::new(Remember)).build().unwrap().serve().await.unwrap();
    let t = T { shell: host.shell_token.clone(), host, _dir: dir };
    let pkgs = t._dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let id = "dev.test.agent";
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Agent", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [{"id": "tagent.memory.remember.v1", "title": "Remember", "sideEffect": "local", "handler": "worker",
                     "input": {"type": "object", "properties": {"text": {"type": "string"}}}}],
        "capabilities": [{"id": "storage.kv", "reason": "x"}, {"id": "actions.invoke", "as": "agent", "reason": "Run tasks"}]
    });
    let (_, r) = t.go("POST", "/api/v1/apps/install", &t.shell, Some(json!({ "source": { "kind": "file", "path": pkg(&pkgs, id, &manifest) } }))).await;
    let (st, r) = t.go("POST", "/api/v1/apps/install/confirm", &t.shell, Some(json!({ "reviewId": r["review"]["id"], "grants": ["storage.kv", "actions.invoke"] }))).await;
    assert_eq!(st, 200, "{r}");
    let (_, tok) = t.go("POST", &format!("/api/v1/apps/{id}/token"), &t.shell, Some(json!({ "instance": "i1" }))).await;
    let tok = tok["token"].as_str().unwrap().to_string();
    t.go("PUT", "/api/v1/settings", &t.shell, Some(json!({ "agent.mode": "ask" }))).await;

    // Ask mode: the action itself asks, once.
    let input = json!({ "text": "Prefers short answers" });
    let (st, r) = t.go("POST", "/api/v1/cap/actions.invoke/invoke", &tok, Some(json!({ "action": "tagent.memory.remember.v1", "input": input, "task": "run_1" }))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("pending")), "{r}");
    t.go("POST", &format!("/api/v1/requests/{}/decide", r["request"].as_str().unwrap()), &t.shell, Some(json!({ "decision": "allow_once" }))).await;
    let (st, r) = t.go("POST", "/api/v1/cap/actions.invoke/invoke", &tok, Some(json!({ "action": "tagent.memory.remember.v1", "input": input, "task": "run_1" }))).await;
    assert_eq!(st, 200, "the nested kv write did not ask again: {r}");
    assert_eq!(r["status"], "ok", "{r}");
    let (_, pending) = t.go("GET", "/api/v1/requests?status=pending", &t.shell, None).await;
    assert!(pending.as_array().map(|a| a.is_empty()).unwrap_or(true), "nothing left to approve: {pending}");
    t.host.stop().await.unwrap();
}
