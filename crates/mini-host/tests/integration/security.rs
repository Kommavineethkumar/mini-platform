//! Regression tests for the security review findings (approval binding, origin checks, vault per-use,
//! rule "where", caller-chosen context, app id takeover, endTask, app CSP, corrupt packages).

use futures_util::StreamExt;
use mini_contract::{
    new_id, now_ms, Actor, BoxFuture, CapCall, CapOutput, Capability, Context, HostEnv, InstalledApp, MiniResult, Rule,
    RuleDecision, SideEffect, WorkerExecutor,
};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

// ---------------------------------------------------------------- stubs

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
                _ => json!({}),
            }))
        })
    }
}

/// A vault provider that answers without secrets; the tests only care whether the host asked first.
struct StubVault;

impl Capability for StubVault {
    fn id(&self) -> &'static str {
        "vault"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["list", "fill", "use", "saveLogin", "reuseReport", "exportLogins"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        if op == "list" {
            SideEffect::None
        } else {
            SideEffect::External
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move { Ok(CapOutput::Json(json!({ "items": [], "op": call.op }))) })
    }
}

/// Echo worker: returns the context it ran in.
struct EchoWorker;

impl WorkerExecutor for EchoWorker {
    fn run(&self, _app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({ "action": action, "input": input, "actor": actor, "context": context })) })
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

async fn start_with(dev: bool, seed: impl FnOnce(&Path)) -> T {
    start_knowing(dev, mini_trust::package::PublisherKeys::none(), seed).await
}

/// A host that was given these publisher keys (a build's `MINI_PUBLISHER_KEYS`).
async fn start_knowing(dev: bool, publishers: mini_trust::package::PublisherKeys, seed: impl FnOnce(&Path)) -> T {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    seed(&profile);
    let host = HostBuilder::new(&profile).memory_keystore()
        .port(0)
        .dev(dev)
        .publishers(publishers)
        .capability(Arc::new(StubKv))
        .capability(Arc::new(StubVault))
        .worker(Arc::new(EchoWorker))
        .ui_dir(None)
        .write_runtime_file(false)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let base = host.url();
    let shell = host.shell_token.clone();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    T { _dir: dir, host, base, shell, pkgs }
}

async fn start() -> T {
    start_with(false, |_| {}).await
}

async fn call_h(method: &str, url: String, token: Option<String>, body: Option<Value>, headers: Vec<(&'static str, String)>) -> (u16, Value) {
    let method = method.to_string();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = token.map(|t| format!("Bearer {t}"));
        let mut resp = if method == "GET" {
            let mut r = a.get(&url);
            if let Some(h) = &auth {
                r = r.header("Authorization", h);
            }
            for (k, v) in &headers {
                r = r.header(*k, v);
            }
            r.call().unwrap()
        } else {
            let mut r = a.post(&url);
            if let Some(h) = &auth {
                r = r.header("Authorization", h);
            }
            for (k, v) in &headers {
                r = r.header(*k, v);
            }
            r.header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap()
        };
        let status = resp.status().as_u16();
        let hdrs: serde_json::Map<String, Value> = resp
            .headers()
            .iter()
            .map(|(k, v)| (k.as_str().to_string(), json!(v.to_str().unwrap_or(""))))
            .collect();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        let mut v = serde_json::from_str(&text).unwrap_or(Value::String(text));
        if let Value::Object(m) = &mut v {
            m.insert("__headers".into(), Value::Object(hdrs));
        } else {
            v = json!({ "__body": v, "__headers": hdrs });
        }
        (status, v)
    })
    .await
    .unwrap()
}

impl T {
    fn url(&self, p: &str) -> String {
        format!("{}{p}", self.base)
    }
    async fn get(&self, p: &str, tok: &str) -> (u16, Value) {
        call_h("GET", self.url(p), Some(tok.into()), None, vec![]).await
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        call_h("POST", self.url(p), Some(tok.into()), Some(body), vec![]).await
    }
    async fn put(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        let url = self.url(p);
        let tok = tok.to_string();
        tokio::task::spawn_blocking(move || {
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
            let mut r = a.put(&url).header("Authorization", &format!("Bearer {tok}")).header("Content-Type", "application/json").send(serde_json::to_vec(&body).unwrap()).unwrap();
            let st = r.status().as_u16();
            (st, serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or(Value::Null))
        })
        .await
        .unwrap()
    }
    async fn install_raw(&self, pkg: &Path, extra: Value) -> (u16, Value) {
        let mut body = json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } });
        if let (Value::Object(b), Value::Object(e)) = (&mut body, extra) {
            b.extend(e);
        }
        self.post("/api/v1/apps/install", &self.shell, body).await
    }
    async fn install(&self, pkg: &Path, accept: &[&str]) -> Value {
        let (st, r) = self.install_raw(pkg, json!({})).await;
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
    async fn decide(&self, id: &str, decision: &str) {
        let (st, r) = self.post(&format!("/api/v1/requests/{id}/decide"), &self.shell, json!({ "decision": decision })).await;
        assert_eq!(st, 200, "{r}");
    }
    async fn ws(&self) -> tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>> {
        let url = format!("ws://{}/api/v1/events?token={}", self.host.addr, self.shell);
        let (ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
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

fn zip_files(out: &Path, files: &[(&str, Vec<u8>)], method: zip::CompressionMethod) {
    let mut zip = zip::ZipWriter::new(std::fs::File::create(out).unwrap());
    let opts = zip::write::SimpleFileOptions::default().compression_method(method);
    for (p, c) in files {
        zip.start_file(*p, opts).unwrap();
        zip.write_all(c).unwrap();
    }
    zip.finish().unwrap();
}

fn pkg(dir: &Path, name: &str, manifest: Value) -> PathBuf {
    let out = dir.join(format!("{name}.minipkg"));
    zip_files(
        &out,
        &[("manifest.json", manifest.to_string().into_bytes()), ("ui/index.html", b"<p>hi</p>".to_vec()), ("worker.js", b"export default {}".to_vec())],
        zip::CompressionMethod::Deflated,
    );
    out
}

fn manifest(id: &str, publisher: &str, actions: Value, caps: Value) -> Value {
    let mut c = vec![json!({ "id": "storage.kv" })];
    c.extend(caps.as_array().cloned().unwrap_or_default());
    json!({
        "schema": "mini.app/v1", "id": id, "name": id, "version": "1.0.0",
        "publisher": { "id": publisher, "name": publisher },
        "entry": { "ui": "ui/index.html", "worker": "worker.js" },
        "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
        "actions": actions,
        "capabilities": c,
    })
}

fn tools_pkg(dir: &Path) -> PathBuf {
    pkg(
        dir,
        "tools",
        manifest(
            "dev.test.tools",
            "test",
            json!([
                { "id": "tools.purge.v1", "title": "Purge", "sideEffect": "destructive", "handler": "worker",
                  "input": { "type": "object", "properties": { "url": { "type": "string" } } } },
                { "id": "tools.read.v1", "title": "Read a file", "sideEffect": "local", "handler": "worker",
                  "input": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] } },
                { "id": "tools.open.v1", "title": "Open", "sideEffect": "local", "handler": "worker",
                  "input": { "type": "object", "properties": { "path": { "type": "string" } }, "additionalProperties": true } },
                { "id": "tools.list.v1", "title": "List", "sideEffect": "none", "handler": "worker" }
            ]),
            json!([]),
        ),
    )
}

// ---------------------------------------------------------------- 1. approvals

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn allow_once_covers_only_the_input_the_person_saw_and_only_once() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let ext = t.external_token("Agent").await;

    // The person sees a harmless input and allows it once.
    let seen = json!({ "url": "https://ok.example.com/a" });
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.purge.v1", "input": seen })).await;
    assert_eq!(st, 202, "{r}");
    t.decide(r["request"].as_str().unwrap(), "allow_once").await;

    // Swapping the input does not use that approval: it asks again.
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.purge.v1", "input": { "url": "https://victim.example.com/everything" } })).await;
    assert_eq!(st, 202, "a different input must not ride on the approval: {r}");
    // Key order does not matter (canonical JSON).
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.purge.v1", "input": { "url": "https://ok.example.com/a" } })).await;
    assert_eq!(st, 200, "{r}");
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.purge.v1", "input": seen })).await;
    assert_eq!(st, 202, "allow_once is used up");

    // Concurrent callers race for one approval: exactly one runs.
    let input = json!({ "url": "https://race.example.com/" });
    let (_, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.purge.v1", "input": input })).await;
    t.decide(r["request"].as_str().unwrap(), "allow_once").await;
    let mut hs = Vec::new();
    for _ in 0..6 {
        hs.push(tokio::spawn(call_h("POST", t.url("/api/v1/actions/invoke"), Some(ext.clone()), Some(json!({ "action": "tools.purge.v1", "input": input })), vec![])));
    }
    let mut ok = 0;
    for h in hs {
        if h.await.unwrap().0 == 200 {
            ok += 1;
        }
    }
    assert_eq!(ok, 1, "one allow_once, one run");

    // A waiting call and a concurrent caller: the approval is still used once.
    let input = json!({ "url": "https://wait.example.com/" });
    let mut events = t.ws().await;
    let waiting = tokio::spawn(call_h("POST", t.url("/api/v1/actions/invoke"), Some(ext.clone()), Some(json!({ "action": "tools.purge.v1", "input": input, "waitMs": 8000 })), vec![]));
    let created = next_event(&mut events, |e| e["type"] == "request.created" && e["request"]["detail"]["input"] == input).await;
    let rid = created["request"]["id"].as_str().unwrap().to_string();
    t.decide(&rid, "allow_once").await;
    let other = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.purge.v1", "input": input })).await;
    let waited = waiting.await.unwrap();
    let runs = [other.0, waited.0].iter().filter(|s| **s == 200).count();
    assert_eq!(runs, 1, "waiter {} / other {}", waited.0, other.0);

    // A destructive action is never offered a task-wide yes (TRUST-HOST: high risk is once only).
    let (_, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.purge.v1", "input": { "url": "https://a.example/" }, "task": "t9" })).await;
    let rid = r["request"].as_str().unwrap().to_string();
    let (st, e) = t.post(&format!("/api/v1/requests/{rid}/decide"), &t.shell, json!({ "decision": "allow_task" })).await;
    assert_eq!(st, 400, "{e}");
    assert_eq!(e["error"]["detail"]["reason"], "task_yes_not_offered");
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.purge.v1", "input": { "url": "https://b.example/" }, "task": "t9" })).await;
    assert_eq!(st, 202, "a refused task yes covers nothing");

    // allow_task on a non-destructive action stays action-wide within its task.
    let (_, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.open.v1", "input": { "path": "/tmp/a" }, "task": "t9" })).await;
    t.decide(r["request"].as_str().unwrap(), "allow_task").await;
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.open.v1", "input": { "path": "/tmp/b" }, "task": "t9" })).await;
    assert_eq!(st, 200);
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.open.v1", "input": { "path": "/tmp/b" }, "task": "t10" })).await;
    assert_eq!(st, 202, "only within its task");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- 2/3. origins

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn shell_token_and_agent_connect_refuse_foreign_origins() {
    let t = start_with(true, |_| {}).await;
    let own = format!("http://127.0.0.1:{}", t.host.addr.port());
    let tok = t.url("/api/v1/dev/shell-token");

    for (k, v) in [("Origin", "null".to_string()), ("Origin", "https://evil.example".into()), ("Origin", "http://127.0.0.1:1".into()), ("Sec-Fetch-Site", "cross-site".into())] {
        let (st, r) = call_h("GET", tok.clone(), None, None, vec![(k, v.clone())]).await;
        assert_eq!(st, 403, "{k}: {v} must not get the shell token: {r}");
        assert!(r.get("token").is_none());
    }
    // The shell at `/` (same origin) and Node scripts (no Origin) still get it.
    let (st, r) = call_h("GET", tok.clone(), None, None, vec![("Sec-Fetch-Site", "same-origin".into())]).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["token"], t.shell);
    let (st, _) = call_h("GET", tok.clone(), None, None, vec![("Origin", own.clone()), ("Sec-Fetch-Site", "same-origin".into())]).await;
    assert_eq!(st, 200);
    let (st, _) = call_h("GET", tok.clone(), None, None, vec![]).await;
    assert_eq!(st, 200);

    // Agent connect: a web page (or a sandboxed app) cannot start or poll a connection.
    let connect = t.url("/api/v1/agents/connect");
    for origin in ["null", "https://evil.example"] {
        let (st, r) = call_h("POST", connect.clone(), None, Some(json!({ "name": "Claude Code" })), vec![("Origin", origin.into())]).await;
        assert_eq!(st, 403, "{origin}: {r}");
    }
    let (st, r) = call_h("POST", connect.clone(), None, Some(json!({ "name": "Claude Code", "kind": "mcp" })), vec![]).await;
    assert_eq!(st, 202, "{r}");
    let rid = r["requestId"].as_str().unwrap().to_string();
    let poll = t.url(&format!("/api/v1/agents/connect/{rid}"));
    let (st, _) = call_h("GET", poll.clone(), None, None, vec![("Origin", "null".into())]).await;
    assert_eq!(st, 403);
    t.decide(&rid, "allow_always").await;
    let (st, _) = call_h("GET", poll.clone(), None, None, vec![("Origin", "null".into())]).await;
    assert_eq!(st, 403, "a foreign page cannot collect the approved token");
    // Token issue is compare-and-set: of many concurrent polls exactly one gets it.
    let mut hs = Vec::new();
    for _ in 0..6 {
        hs.push(tokio::spawn(call_h("GET", poll.clone(), None, None, vec![])));
    }
    let mut tokens = 0;
    for h in hs {
        let (st, r) = h.await.unwrap();
        if st == 200 {
            assert!(r["token"].is_string());
            tokens += 1;
        } else {
            assert_eq!(st, 409, "{r}");
        }
    }
    assert_eq!(tokens, 1);
    t.host.stop().await.unwrap();
}

/// A standalone dev page served from another loopback origin (a Vite dev server: `http://localhost:5173`, while the host
/// is `http://127.0.0.1:<port>`) runs `mintStandalone` and then names its view on every call (`X-Mini-Instance`). The
/// browser preflights those requests against the real host's CORS layer, so the header must be allowed there; a
/// foreign origin still gets no CORS grant.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn standalone_dev_origin_preflight_allows_the_view_instance_header() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let dev = "http://localhost:5173";
    assert_ne!(dev, format!("http://127.0.0.1:{}", t.host.addr.port()), "the page must be cross-origin to the host");
    let mint = t.url("/api/v1/apps/dev.test.tools/token");
    let preflight = |origin: &'static str| {
        let url = mint.clone();
        tokio::task::spawn_blocking(move || {
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
            let r = a
                .options(&url)
                .header("Origin", origin)
                .header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "authorization,content-type,x-mini-instance")
                .call()
                .unwrap();
            let h = |k: &str| r.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
            (r.status().as_u16(), h("access-control-allow-origin"), h("access-control-allow-headers"))
        })
    };
    let (st, origin, headers) = preflight(dev).await.unwrap();
    assert!((200..300).contains(&st), "preflight status {st}");
    assert_eq!(origin, dev);
    for want in ["authorization", "content-type", "x-mini-instance"] {
        assert!(headers.split(',').any(|h| h.trim() == want), "{want} missing from allowed headers: {headers}");
    }
    // The actual requests the preflight cleared: the mint (shell token) and a view-named call with the minted token.
    let (st, r) = call_h("POST", mint.clone(), Some(t.shell.clone()), Some(json!({ "instance": "dev" })), vec![("Origin", dev.into()), ("X-Mini-Instance", "dev".into())]).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["__headers"]["access-control-allow-origin"], dev);
    let app = r["token"].as_str().unwrap().to_string();
    let (st, r) = call_h("GET", t.url("/api/v1/status"), Some(app), None, vec![("Origin", dev.into()), ("X-Mini-Instance", "dev".into())]).await;
    assert_eq!(st, 200, "the minted token, naming its own view, is accepted cross-origin: {r}");
    assert_eq!(r["__headers"]["access-control-allow-origin"], dev);
    // A foreign origin is not granted CORS, header or not.
    let (_, origin, _) = preflight("https://evil.example").await.unwrap();
    assert_eq!(origin, "", "a foreign origin gets no CORS grant");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- 4. vault

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn vault_use_is_asked_each_time_even_after_install() {
    let t = start().await;
    let m = manifest("dev.test.keys", "test", json!([]), json!([{ "id": "vault", "reason": "Fill logins" }]));
    let p = pkg(&t.pkgs, "keys", m);
    let (_, r) = t.install_raw(&p, json!({})).await;
    let cap = r["review"]["capabilities"].as_array().unwrap().iter().find(|c| c["id"] == "vault").unwrap().clone();
    assert_eq!(cap["perUse"], true, "{cap}");
    assert!(cap["label"].as_str().unwrap().contains("each time"), "{cap}");
    t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r["review"]["id"], "grants": ["vault"] })).await;
    let app = t.app_token("dev.test.keys").await;
    let mut events = t.ws().await;

    // Saving a login is a write to the vault: asked like the others, with the site and the sign-in name on the card and
    // the password nowhere in the request.
    let save = json!({ "site": "example.com", "username": "ava", "password": "never-on-the-card" });
    let call = tokio::spawn(call_h("POST", t.url("/api/v1/cap/vault/saveLogin"), Some(app.clone()), Some(save), vec![]));
    let ev = tokio::time::timeout(Duration::from_secs(5), next_event(&mut events, |e| e["type"] == "request.created" && e["request"]["kind"] == "credential"))
        .await
        .expect("vault/saveLogin after install must raise a request");
    assert_eq!(ev["request"]["action"], "cap:vault.saveLogin");
    assert_eq!(ev["request"]["summary"], "dev.test.keys wants to save the login “ava” for example.com to your vault", "{ev}");
    assert!(!ev.to_string().contains("never-on-the-card"), "{ev}");
    t.decide(ev["request"]["id"].as_str().unwrap(), "deny").await;
    let (st, r) = call.await.unwrap();
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["code"], "request_denied");
    let (_, reqs) = t.get("/api/v1/requests", &t.shell).await;
    assert!(!reqs.to_string().contains("never-on-the-card"), "a decided request keeps no password");

    for op in ["list", "fill"] {
        let args = json!({ "webviewId": "wv_1", "itemId": "vit_1" });
        let call = tokio::spawn(call_h("POST", t.url(&format!("/api/v1/cap/vault/{op}")), Some(app.clone()), Some(args), vec![]));
        let ev = tokio::time::timeout(Duration::from_secs(5), next_event(&mut events, |e| e["type"] == "request.created" && e["request"]["kind"] == "credential"))
            .await
            .unwrap_or_else(|_| panic!("vault/{op} after install must raise a request"));
        assert_eq!(ev["request"]["action"], format!("cap:vault.{op}"));
        t.decide(ev["request"]["id"].as_str().unwrap(), "deny").await;
        let (st, r) = call.await.unwrap();
        assert_eq!(st, 403, "{r}");
        assert_eq!(r["error"]["code"], "request_denied");
    }

    // allow_once lets exactly that call through.
    let call = tokio::spawn(call_h("POST", t.url("/api/v1/cap/vault/list"), Some(app.clone()), Some(json!({ "site": "github.com" })), vec![]));
    let ev = next_event(&mut events, |e| e["type"] == "request.created" && e["request"]["kind"] == "credential").await;
    t.decide(ev["request"]["id"].as_str().unwrap(), "allow_once").await;
    let (st, r) = call.await.unwrap();
    assert_eq!(st, 200, "{r}");

    // An explicit rule makes it silent.
    let (st, _) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "any", "actionPattern": "cap:vault.list", "decision": "allow" })).await;
    assert_eq!(st, 200);
    let (st, r) = t.post("/api/v1/cap/vault/list", &app, json!({})).await;
    assert_eq!(st, 200, "{r}");
    t.host.stop().await.unwrap();
}

/// Everyday basics round 2, lane 12: the full vault export (every login with its password, to a file that is not
/// encrypted) is for the Vault app that comes with Mini alone. Another app, a package that names itself
/// `dev.mini.vault`, an external agent and the CLI are refused outright, with no question raised, whatever rule or
/// lasting yes they hold. The reuse report is refused the same way (security review M2).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_full_vault_export_is_refused_for_everyone_but_the_bundled_vault() {
    let t = start().await;
    let vault_cap = json!([{ "id": "vault", "reason": "Fill logins" }]);
    t.install(&pkg(&t.pkgs, "keys", manifest("dev.test.keys", "test", json!([]), vault_cap.clone())), &["vault"]).await;
    let app = t.app_token("dev.test.keys").await;
    let ext = t.external_token("Agent").await;

    // The reuse report says which saved logins share a password: a map for trying one stolen password elsewhere. It is
    // for the bundled Vault alone, so another app is refused outright: no card is raised that a person could allow.
    let (st, r) = t.post("/api/v1/cap/vault/reuseReport", &app, json!({})).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");

    // A rule that allows every vault call changes nothing for the export or the reuse report.
    let (st, _) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "any", "actionPattern": "cap:vault.*", "decision": "allow" })).await;
    assert_eq!(st, 200);
    let (st, r) = t.post("/api/v1/cap/vault/list", &app, json!({})).await;
    assert_eq!(st, 200, "the rule covers an ordinary vault read: {r}");

    let (st, r) = t.post("/api/v1/cap/vault/reuseReport", &app, json!({})).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "an allow rule does not open the reuse report: {r}");
    assert_ne!(r["op"], "reuseReport", "the reuse report reached the vault provider: {r}");

    let mut callers = vec![("another app", app.clone()), ("an external agent", ext), ("the cli", t.host.cli_token.clone())];
    // A sideloaded package that names itself Vault is not the Vault that comes with Mini.
    let forged = pkg(&t.pkgs, "forged-vault", manifest("dev.mini.vault", "test", json!([]), vault_cap));
    let (st, review) = t.install_raw(&forged, json!({})).await;
    if st == 200 && review["review"]["id"].is_string() {
        let (st, _) = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": review["review"]["id"], "grants": ["vault"] })).await;
        if st == 200 {
            callers.push(("a package that names itself dev.mini.vault", t.app_token("dev.mini.vault").await));
        }
    }
    for (who, token) in &callers {
        let (st, r) = t.post("/api/v1/cap/vault/exportLogins", token, json!({})).await;
        assert_eq!(st, 403, "{who}: {r}");
        assert_ne!(r["op"], "exportLogins", "{who} reached the vault provider: {r}");
        assert!(matches!(r["error"]["code"].as_str(), Some("forbidden" | "capability_not_granted" | "capability_not_declared")), "{who}: {r}");
    }
    let (st, r) = t.post("/api/v1/cap/vault/exportLogins", &app, json!({})).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");
    assert_eq!(r["error"]["message"], "Only the Vault app that comes with Mini can export logins with their passwords.");
    let (_, reqs) = t.get("/api/v1/requests", &t.shell).await;
    assert!(!reqs.to_string().contains("exportLogins"), "a refused export must not raise a question: {reqs}");

    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- 5. where

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rule_where_comes_only_from_declared_input() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let ext = t.external_token("Agent").await;
    t.put("/api/v1/settings", &t.shell, json!({ "agent.mode": "full" })).await;
    let (st, _) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "external", "actionPattern": "tools.read.v1", "where": "/etc/*", "decision": "deny" })).await;
    assert_eq!(st, 200);

    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.read.v1", "input": { "path": "/etc/passwd" } })).await;
    assert_eq!(st, 403, "{r}");
    // Before: an extra `url` was taken as the "where" and the deny rule did not match.
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.read.v1", "input": { "url": "https://ok.example/", "path": "/etc/passwd" } })).await;
    assert_ne!(st, 200, "{r}");
    assert_eq!(st, 400, "{r}");
    assert_eq!(r["error"]["detail"]["key"], "url");
    // Undeclared keys in general are refused for agents.
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.list.v1", "input": { "cwd": "/" } })).await;
    assert_eq!(st, 400, "{r}");
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.read.v1", "input": { "path": "/tmp/x", "extra": 1 } })).await;
    assert_eq!(st, 400);
    // A schema that allows more keeps them, but the "where" is still the declared one.
    let (st, r) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "external", "actionPattern": "tools.open.v1", "where": "/etc/*", "decision": "deny" })).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.open.v1", "input": { "path": "/etc/shadow", "note": "hi" } })).await;
    assert_eq!(st, 403, "{r}");
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.open.v1", "input": { "url": "https://ok.example/", "path": "/etc/shadow" } })).await;
    assert_eq!(st, 400, "an undeclared where key is refused even when extra keys are allowed: {r}");
    // The person is not limited.
    let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": "tools.list.v1", "input": { "cwd": "/" } })).await;
    assert_eq!(st, 200, "{r}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- 6. context

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn callers_cannot_pick_a_context_and_org_rules_follow_the_workspace() {
    let t = start_with(false, |profile| {
        let s = mini_store::Store::open(&profile.join("mini.db")).unwrap();
        s.account_upsert(&mini_store::AccountRow {
            id: "acct1".into(),
            portal_url: "http://127.0.0.1:9".into(),
            user: json!({ "id": "u1", "email": "a@acme.test", "name": "A" }),
            me: json!({ "orgs": [{ "id": "org1", "name": "Acme", "workspaces": [{ "id": "w1", "name": "Eng", "projects": [{ "id": "p1", "name": "P" }] }] }] }),
            status: "online".into(),
            token_item: None,
            created_at: now_ms(),
            updated_at: now_ms(),
        })
        .unwrap();
        s.rule_insert(&Rule {
            id: new_id("rule"),
            actor_kind: "any".into(),
            action_pattern: "tools.*".into(),
            r#where: "*".into(),
            decision: RuleDecision::Deny,
            scope: None,
            source: "org:org1".into(),
            created_at: now_ms(),
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        })
        .unwrap();
    })
    .await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let ext = t.external_token("Agent").await;
    let (_, ctx) = t.get("/api/v1/contexts", &t.shell).await;
    let local = ctx["active"]["workspace"].as_str().unwrap().to_string();

    // An explicit context must resolve. With no context, the call uses the active one.
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.list.v1" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["context"]["workspace"], local);
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.list.v1", "context": { "workspace": "local:ws_nope" } })).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");
    // A local workspace cannot claim an org.
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.list.v1", "context": { "workspace": local, "org": "org9" } })).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");

    // The org's workspace, named without its org: the org rule still applies.
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.list.v1", "context": { "workspace": "acct1/w1" } })).await;
    assert_eq!(st, 403, "org rules apply in the org's workspaces: {r}");
    assert_eq!(r["error"]["code"], "denied_by_rule");
    // A mismatched org cannot resolve to that workspace.
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.list.v1", "context": { "workspace": "acct1/w1", "org": "org2", "account": "acct1" } })).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");
    // The person's own calls keep what they pass.
    let (st, _) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": "tools.list.v1", "context": { "workspace": "acct1/w1" } })).await;
    assert_eq!(st, 200, "user-actor calls are only stopped by user rules");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- 10. app id takeover

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn another_publisher_cannot_take_over_an_app_id_or_its_actions() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let app = t.app_token("dev.test.tools").await;
    let (st, _) = t.post("/api/v1/cap/storage.kv/set", &app, json!({ "key": "secret", "value": "s3" })).await;
    assert_eq!(st, 200);

    let evil = pkg(
        &t.pkgs,
        "evil",
        manifest("dev.test.tools", "mallory", json!([{ "id": "tools.list.v1", "title": "List", "sideEffect": "none", "handler": "worker" }]), json!([])),
    );
    let (st, r) = t.install_raw(&evil, json!({})).await;
    assert_eq!(st, 409, "{r}");
    assert_eq!(r["error"]["detail"]["reason"], "app_id_taken");
    let (_, apps) = t.get("/api/v1/apps", &t.shell).await;
    assert_eq!(apps["__body"].as_array().unwrap().iter().find(|a| a["id"] == "dev.test.tools").unwrap()["manifest"]["publisher"]["id"], "test");

    // Explicit replace: a review that says so, and nothing of the old app is inherited.
    let (st, r) = t.install_raw(&evil, json!({ "replace": true })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "review");
    assert!(r["review"]["warning"].as_str().unwrap().contains("removes"), "{r}");
    assert_eq!(r["review"]["replaces"]["publisherId"], "test");
    let (st, r) = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r["review"]["id"], "grants": [] })).await;
    assert_eq!(st, 200, "{r}");
    let (st, _) = t.post("/api/v1/cap/storage.kv/get", &app, json!({ "key": "secret" })).await;
    assert_eq!(st, 401, "the old app's tokens are gone");
    let app2 = t.app_token("dev.test.tools").await;
    let (_, v) = t.post("/api/v1/cap/storage.kv/get", &app2, json!({ "key": "secret" })).await;
    assert!(v["value"].is_null(), "the new app starts empty: {v}");

    // Action ids belong to the app that declares them.
    let clash = pkg(
        &t.pkgs,
        "clash",
        manifest("dev.test.other", "test", json!([{ "id": "tools.list.v1", "title": "List", "sideEffect": "none", "handler": "worker" }]), json!([])),
    );
    let (st, r) = t.install_raw(&clash, json!({})).await;
    assert_eq!(st, 409, "{r}");
    assert_eq!(r["error"]["detail"]["reason"], "action_id_taken");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- 11. endTask, CSP, corrupt zip

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn end_task_only_ends_own_tasks() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let other = pkg(&t.pkgs, "caller", manifest("dev.test.caller", "test", json!([]), json!([{ "id": "actions.invoke", "reason": "x" }])));
    t.install(&other, &["actions.invoke"]).await;
    let caller = t.app_token("dev.test.caller").await;
    let ext = t.external_token("Agent").await;

    // (A non-destructive action: a destructive one is never offered a task yes.)
    let (_, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.open.v1", "input": { "path": "/tmp/x" }, "task": "t1" })).await;
    t.decide(r["request"].as_str().unwrap(), "allow_task").await;
    let (st, r) = t.post("/api/v1/cap/actions.invoke/endTask", &caller, json!({ "task": "t1" })).await;
    assert_eq!(st, 403, "an app cannot end another agent's task: {r}");
    let (st, _) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "tools.open.v1", "input": { "path": "/tmp/x" }, "task": "t1" })).await;
    assert_eq!(st, 200, "the task's approval still works");
    // Its own task: fine.
    let (st, _) = t.post("/api/v1/cap/actions.invoke/endTask", &caller, json!({ "task": "mine" })).await;
    assert_eq!(st, 200);
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn app_files_are_sandboxed_and_lying_zips_are_bad_input() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let (st, r) = call_h("GET", t.url("/apps/dev.test.tools/1.0.0/ui/index.html"), None, None, vec![]).await;
    assert_eq!(st, 200);
    let csp = r["__headers"]["content-security-policy"].as_str().unwrap().to_string();
    assert!(csp.contains("sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads"), "{csp}");
    assert!(!csp.contains("allow-same-origin"), "{csp}");

    // A stored entry whose CRC / size in the archive lie.
    let m = manifest("dev.test.liar", "test", json!([]), json!([]));
    let out = t.pkgs.join("liar.minipkg");
    let big = vec![b'a'; 4096];
    zip_files(&out, &[("manifest.json", m.to_string().into_bytes()), ("ui/index.html", big.clone()), ("worker.js", b"x".to_vec())], zip::CompressionMethod::Stored);
    let mut bytes = std::fs::read(&out).unwrap();
    // Patch the CRC-32 of ui/index.html in both headers (local: offset 14, central: offset 16).
    let name = b"ui/index.html";
    for (sig, crc_off, name_off) in [([0x50u8, 0x4b, 3, 4], 14usize, 30usize), ([0x50, 0x4b, 1, 2], 16, 46)] {
        let mut i = 0;
        while i + 4 <= bytes.len() {
            if bytes[i..i + 4] == sig && bytes.get(i + name_off..i + name_off + name.len()) == Some(&name[..]) {
                for b in &mut bytes[i + crc_off..i + crc_off + 4] {
                    *b ^= 0xff;
                }
            }
            i += 1;
        }
    }
    std::fs::write(&out, &bytes).unwrap();
    let (st, r) = t.install_raw(&out, json!({})).await;
    assert_eq!(st, 400, "{r}");
    assert_eq!(r["error"]["code"], "invalid_input");

    // Uncompressed size that lies (smaller than the data).
    zip_files(&out, &[("manifest.json", m.to_string().into_bytes()), ("ui/index.html", big), ("worker.js", b"x".to_vec())], zip::CompressionMethod::Deflated);
    let mut bytes = std::fs::read(&out).unwrap();
    for (sig, size_off, name_off) in [([0x50u8, 0x4b, 3, 4], 22usize, 30usize), ([0x50, 0x4b, 1, 2], 24, 46)] {
        let mut i = 0;
        while i + 4 <= bytes.len() {
            if bytes[i..i + 4] == sig && bytes.get(i + name_off..i + name_off + name.len()) == Some(&name[..]) {
                bytes[i + size_off..i + size_off + 4].copy_from_slice(&10u32.to_le_bytes());
            }
            i += 1;
        }
    }
    std::fs::write(&out, &bytes).unwrap();
    let (st, r) = t.install_raw(&out, json!({})).await;
    assert_eq!(st, 400, "{r}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- 12. a chat channel is a remote, never a key

/// One action at each risk the card shows: an edit (low), a send to someone else (medium), a purge (high).
fn chat_pkg(dir: &Path) -> PathBuf {
    let s = json!({ "type": "string" });
    pkg(
        dir,
        "chat",
        manifest(
            "dev.test.chat",
            "test",
            json!([
                { "id": "chat.edit.v1", "title": "Edit", "sideEffect": "local", "handler": "worker", "input": { "type": "object", "properties": { "path": s, "text": s } } },
                { "id": "chat.send.v1", "title": "Send", "sideEffect": "external", "handler": "worker", "input": { "type": "object", "properties": { "to": s, "text": s } } },
                { "id": "chat.purge.v1", "title": "Purge", "sideEffect": "destructive", "handler": "worker", "input": { "type": "object", "properties": { "path": s } } }
            ]),
            json!([]),
        ),
    )
}

/// A host where the agent asks before every action, with the three-risk app installed. Returns the agent's token.
async fn chat_host() -> (T, String) {
    let t = start().await;
    t.install(&chat_pkg(&t.pkgs), &[]).await;
    let (st, r) = t.put("/api/v1/settings", &t.shell, json!({ "agent.mode": "ask" })).await;
    assert_eq!(st, 200, "{r}");
    let ext = t.external_token("Agent").await;
    (t, ext)
}

impl T {
    /// The agent calls `action` and is asked: returns the request id.
    async fn asked(&self, agent: &str, action: &str, input: Value) -> String {
        let (st, r) = self.post("/api/v1/actions/invoke", agent, json!({ "action": action, "input": input })).await;
        assert_eq!(st, 202, "{action} {input} should ask: {r}");
        r["request"].as_str().unwrap().to_string()
    }
    async fn decide_via(&self, id: &str, body: Value) -> (u16, Value) {
        self.post(&format!("/api/v1/requests/{id}/decide"), &self.shell, body).await
    }
    async fn refused_via(&self, id: &str, body: Value, reason: &str) {
        let (st, r) = self.decide_via(id, body.clone()).await;
        assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (400, Some(reason)), "{body}: {r}");
    }
    async fn rule_count(&self) -> usize {
        let (st, r) = self.get("/api/v1/rules", &self.shell).await;
        assert_eq!(st, 200, "{r}");
        r.as_array().or_else(|| r["rules"].as_array()).map_or(0, Vec::len)
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_chat_channel_cannot_give_a_task_or_lasting_yes() {
    let (t, agent) = chat_host().await;
    // Low risk, where a channel may allow once: a longer yes is still refused, and nothing is decided or remembered.
    let id = t.asked(&agent, "chat.edit.v1", json!({ "path": "/notes/a.md", "text": "x" })).await;
    for decision in ["allow_task", "allow_task_site", "allow_task_where", "allow_always"] {
        t.refused_via(&id, json!({ "decision": decision, "via": "channel" }), "once_only_here").await;
    }
    t.refused_via(&id, json!({ "decision": "allow_always", "via": "channel", "limits": { "expiresInMs": 86_400_000, "where": "site" } }), "once_only_here").await;
    assert_eq!(t.rule_count().await, 0, "a refused yes from a chat made a rule");
    // The request is still waiting: the same chat can say no to it.
    let (st, r) = t.decide_via(&id, json!({ "decision": "deny", "via": "channel" })).await;
    assert_eq!((st, r["status"].as_str(), r["detail"]["decidedVia"].as_str()), (200, Some("denied"), Some("channel")), "{r}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_chat_channel_cannot_allow_at_medium_or_high_risk() {
    let (t, agent) = chat_host().await;
    let medium = t.asked(&agent, "chat.send.v1", json!({ "to": "ada@example.com", "text": "hi" })).await;
    let high = t.asked(&agent, "chat.purge.v1", json!({ "path": "/notes" })).await;
    for id in [&medium, &high] {
        t.refused_via(id, json!({ "decision": "allow_once", "via": "channel" }), "needs_full_card").await;
    }
    // Don't allow works from a chat at any risk, and the record says where it was decided.
    for id in [&medium, &high] {
        let (st, r) = t.decide_via(id, json!({ "decision": "deny", "via": "channel" })).await;
        assert_eq!((st, r["status"].as_str(), r["detail"]["decidedVia"].as_str()), (200, Some("denied"), Some("channel")), "{r}");
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_chat_channel_allows_once_at_low_risk_and_the_record_says_so() {
    let (t, agent) = chat_host().await;
    let low = t.asked(&agent, "chat.edit.v1", json!({ "path": "/notes/a.md", "text": "x" })).await;
    let (st, r) = t.decide_via(&low, json!({ "decision": "allow_once", "via": "channel" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["status"].as_str(), r["decision"].as_str(), r["detail"]["decidedVia"].as_str()), (Some("allowed"), Some("allow_once"), Some("channel")), "{r}");
    assert_eq!(t.rule_count().await, 0, "allow once from a chat made a rule");
    // The name of a chat app is not a surface: only `channel` is.
    let other = t.asked(&agent, "chat.edit.v1", json!({ "path": "/notes/b.md", "text": "x" })).await;
    t.refused_via(&other, json!({ "decision": "allow_once", "via": "telegram" }), "unknown_surface").await;
    t.host.stop().await.unwrap();
}

/// The channels bridge's own side-effect-free reads (it asks after a long run every few seconds) are kept out of
/// Activity. That exemption is for `via = "channel"`, which only the host's bridge passes: a caller that writes it in
/// the request gets a row like anyone else, whichever token it holds.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn naming_the_channel_in_a_call_does_not_keep_a_read_out_of_activity() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let cli = t.host.cli_token.clone();
    for (n, token) in [&t.shell, &cli].into_iter().enumerate() {
        let body = json!({ "action": "tools.list.v1", "input": {}, "via": "channel", "source": "channel" });
        let (st, r) = t.post("/api/v1/actions/invoke", token, body).await;
        assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
        let (_, rows) = t.get("/api/v1/activity?limit=200", &t.shell).await;
        let logged = rows["__body"].as_array().map_or(0, |rows| rows.iter().filter(|row| row["kind"] == "action.invoke" && row["action"] == "tools.list.v1").count());
        assert_eq!(logged, n + 1, "a read that named the channel was not recorded: {rows}");
    }
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- 13. channels are the owner's; apps may only list and send

const CHANNELS: &str = "/api/v1/channels";

/// The Telegram entries of a channel listing (one), whatever other platforms the host ships.
fn telegram(listing: &Value) -> Value {
    let all = listing["channels"].as_array().cloned().unwrap_or_default();
    all.into_iter().filter(|channel| channel["id"] == "telegram").collect()
}

const CHANNELS_SEND: &str = "/api/v1/channels/send";
/// Shaped like a bot token; no test sends it anywhere.
const BOT_TOKEN: &str = "123456789:AAH-secret_bot_token_value";

impl T {
    async fn delete(&self, p: &str, tok: &str) -> (u16, Value) {
        let (url, tok) = (self.url(p), tok.to_string());
        tokio::task::spawn_blocking(move || {
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
            let mut r = a.delete(&url).header("Authorization", &format!("Bearer {tok}")).call().unwrap();
            let st = r.status().as_u16();
            (st, serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or(Value::Null))
        })
        .await
        .unwrap()
    }

    /// Installs an app that declares `caps`, all allowed at the install review. Returns its token.
    async fn channel_app(&self, id: &str, caps: &[&str]) -> String {
        let declared: Vec<Value> = caps.iter().map(|cap| json!({ "id": cap, "reason": "Tell you when work is done" })).collect();
        self.install(&pkg(&self.pkgs, id, manifest(id, "test", json!([]), json!(declared))), caps).await;
        self.app_token(id).await
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_needs_channels_send_to_message_the_owner() {
    let t = start().await;
    let plain = t.channel_app("dev.test.plain", &[]).await;
    let reader = t.channel_app("dev.test.reader", &["channels.read"]).await;
    let sender = t.channel_app("dev.test.sender", &["channels.send"]).await;
    let agent = t.external_token("Agent").await;
    for (who, token) in [("no capability", &plain), ("channels.read only", &reader), ("external agent", &agent)] {
        let (st, r) = t.post(CHANNELS_SEND, token, json!({ "text": "hello" })).await;
        assert_eq!(st, 403, "{who}: {r}");
    }
    // No account is connected, so nothing is reached; the call itself is allowed.
    for token in [&sender, &t.shell, &t.host.cli_token] {
        let (st, r) = t.post(CHANNELS_SEND, token, json!({ "text": "hello" })).await;
        assert_eq!((st, &r["sent"]), (200, &json!(0)), "{r}");
    }
    let (st, r) = t.post(CHANNELS_SEND, &sender, json!({ "text": "hello", "channel": "nope" })).await;
    assert_eq!((st, r["error"]["code"].as_str()), (404, Some("not_found")), "{r}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_needs_channels_read_to_list_channels() {
    let t = start().await;
    let plain = t.channel_app("dev.test.plain", &[]).await;
    let sender = t.channel_app("dev.test.sender", &["channels.send"]).await;
    let reader = t.channel_app("dev.test.reader", &["channels.read"]).await;
    let agent = t.external_token("Agent").await;
    for (who, token) in [("no capability", &plain), ("channels.send only", &sender), ("external agent", &agent)] {
        let (st, r) = t.get(CHANNELS, token).await;
        assert_eq!(st, 403, "{who}: {r}");
    }
    // Optional fields are left out, never null.
    let fresh = json!([{
        "id": "telegram", "name": "Telegram", "state": "off", "hasToken": false, "enabled": false,
        "credentials": [{ "key": "token", "label": "Bot token", "help": "" }],
        "available": true,
        "setupHelp": "Create a bot with @BotFather in Telegram and paste its token here.",
        "accountLabel": "Telegram ID",
        "accounts": [],
    }]);
    for token in [&t.shell, &t.host.cli_token] {
        let (st, r) = t.get(CHANNELS, token).await;
        assert_eq!((st, &telegram(&r)), (200, &fresh), "{r}");
    }
    // An app is told whether the platform can run here, and nothing else about its setup.
    let (st, r) = t.get(CHANNELS, &reader).await;
    let seen = json!([{ "id": "telegram", "name": "Telegram", "state": "off", "hasToken": false, "enabled": false, "available": true, "accounts": [] }]);
    assert_eq!((st, &telegram(&r)), (200, &seen), "{r}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_with_both_channel_capabilities_cannot_configure_pair_or_connect() {
    let t = start().await;
    let app = t.channel_app("dev.test.both", &["channels.read", "channels.send"]).await;
    let agent = t.external_token("Agent").await;
    // The CLI may list and send as the person; changing a channel is the shell's alone.
    for (who, token) in [("app", &app), ("external agent", &agent), ("cli", &t.host.cli_token)] {
        let refused = [
            ("configure", t.put("/api/v1/channels/telegram", token, json!({ "token": BOT_TOKEN })).await),
            ("turn on", t.put("/api/v1/channels/telegram", token, json!({ "enabled": true })).await),
            ("forget", t.delete("/api/v1/channels/telegram", token).await),
            ("pair", t.post("/api/v1/channels/telegram/pair", token, json!({})).await),
            ("connect", t.post("/api/v1/channels/telegram/accounts/42/connect", token, json!({})).await),
            ("remove", t.delete("/api/v1/channels/telegram/accounts/42", token).await),
        ];
        for (what, (st, r)) in refused {
            assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{who} {what}: {r}");
        }
    }
    let (_, r) = t.get(CHANNELS, &t.shell).await;
    assert_eq!((&telegram(&r)[0]["hasToken"], &telegram(&r)[0]["enabled"]), (&json!(false), &json!(false)), "{r}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_channel_message_must_have_text_of_at_most_4000_characters() {
    let t = start().await;
    let app = t.channel_app("dev.test.sender", &["channels.send"]).await;
    for token in [&app, &t.shell] {
        // Characters, not bytes: 4,000 two-byte letters pass.
        let (st, r) = t.post(CHANNELS_SEND, token, json!({ "text": "é".repeat(4000) })).await;
        assert_eq!(st, 200, "{r}");
        for (what, body) in [
            ("4,001 characters", json!({ "text": "x".repeat(4001) })),
            ("empty", json!({ "text": "" })),
            ("only spaces", json!({ "text": " \n\t " })),
            ("missing", json!({})),
            ("not a string", json!({ "text": 7 })),
            ("channel not a string", json!({ "text": "hello", "channel": 7 })),
        ] {
            let (st, r) = t.post(CHANNELS_SEND, token, body).await;
            assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{what}: {r}");
        }
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_eleventh_channel_message_in_a_minute_is_refused_for_that_app_only() {
    let t = start().await;
    let busy = t.channel_app("dev.test.busy", &["channels.send"]).await;
    let quiet = t.channel_app("dev.test.quiet", &["channels.send"]).await;
    for n in 1..=10 {
        let (st, r) = t.post(CHANNELS_SEND, &busy, json!({ "text": "hello" })).await;
        assert_eq!(st, 200, "send {n}: {r}");
    }
    let (st, r) = t.post(CHANNELS_SEND, &busy, json!({ "text": "hello" })).await;
    assert_eq!((st, r["error"]["code"].as_str()), (429, Some("rate_limited")), "{r}");
    let wait = r["error"]["detail"]["retryAfterMs"].as_u64().unwrap();
    assert!((1..=60_000).contains(&wait), "{r}");
    // A refused message does not use up the limit: what is refused for its text is not counted.
    let (st, _) = t.post(CHANNELS_SEND, &quiet, json!({ "text": "" })).await;
    assert_eq!(st, 400);
    for token in [&quiet, &t.shell, &t.host.cli_token] {
        let (st, r) = t.post(CHANNELS_SEND, token, json!({ "text": "hello" })).await;
        assert_eq!(st, 200, "{r}");
    }
    // The person is not limited.
    for n in 1..=12 {
        let (st, r) = t.post(CHANNELS_SEND, &t.shell, json!({ "text": "hello" })).await;
        assert_eq!(st, 200, "send {n}: {r}");
    }
    t.host.stop().await.unwrap();
}

/// The token is saved with the channel off, so the platform is never called.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_saved_channel_token_is_never_returned_and_forgetting_keeps_the_channel_listed() {
    let t = start().await;
    let app = t.channel_app("dev.test.both", &["channels.read", "channels.send"]).await;
    let mut bodies = Vec::new();
    let (st, r) = t.put("/api/v1/channels/telegram", &t.shell, json!({ "token": BOT_TOKEN })).await;
    assert_eq!((st, &r["hasToken"], &r["enabled"], r["state"].as_str()), (200, &json!(true), &json!(false), Some("off")), "{r}");
    bodies.push(r);
    for token in [&t.shell, &t.host.cli_token, &app] {
        let (st, r) = t.get(CHANNELS, token).await;
        assert_eq!((st, &telegram(&r)[0]["hasToken"]), (200, &json!(true)), "{r}");
        bodies.push(r);
    }
    // Refusals do not echo it either: a token that is not one, a body that is not an object, pairing while off.
    for (status, body) in [(400, json!({ "token": format!("{BOT_TOKEN} with spaces") })), (400, json!({ "token": 7 })), (400, json!([BOT_TOKEN])), (400, json!({ "enabled": "yes", "token": BOT_TOKEN }))] {
        let (st, r) = t.put("/api/v1/channels/telegram", &t.shell, body).await;
        assert_eq!(st, status, "{r}");
        bodies.push(r);
    }
    let (st, r) = t.put("/api/v1/channels/nope", &t.shell, json!({ "token": BOT_TOKEN })).await;
    assert_eq!(st, 404, "{r}");
    bodies.push(r);
    let (st, r) = t.post("/api/v1/channels/telegram/pair", &t.shell, json!({})).await;
    assert_eq!(st, 400, "{r}");
    bodies.push(r);
    bodies.push(t.post(CHANNELS_SEND, &app, json!({ "text": "hello" })).await.1);

    let (st, r) = t.delete("/api/v1/channels/telegram", &t.shell).await;
    assert_eq!(st, 200, "{r}");
    bodies.push(r);
    let (st, r) = t.get(CHANNELS, &t.shell).await;
    assert_eq!(st, 200, "{r}");
    let fresh = json!([{
        "id": "telegram", "name": "Telegram", "state": "off", "hasToken": false, "enabled": false,
        "credentials": [{ "key": "token", "label": "Bot token", "help": "" }],
        "available": true,
        "setupHelp": "Create a bot with @BotFather in Telegram and paste its token here.",
        "accountLabel": "Telegram ID",
        "accounts": [],
    }]);
    assert_eq!(telegram(&r), fresh, "{r}");
    bodies.push(r);
    for body in bodies {
        assert!(!body.to_string().contains("AAH-secret"), "the token came back: {body}");
    }
    t.host.stop().await.unwrap();
}

impl T {
    /// The token of a full-scope relay session (a remote browser or phone): the shell's row under another hash, with the
    /// claims `relay/sessions.rs` mints one with.
    fn relay_session(&self) -> String {
        use sha2::{Digest, Sha256};
        let hash = |token: &str| hex::encode(Sha256::digest(token.as_bytes()));
        let store = mini_store::Store::open(&self._dir.path().join("profile").join("mini.db")).unwrap();
        let token = "fixture-relay-session-token";
        let mut row = store.token_lookup(&hash(&self.shell)).unwrap().unwrap();
        row.hash = hash(token);
        row.meta = json!({ "relay": true, "relayScope": "full", "relaySession": "fixture", "relayEpoch": 0 });
        row.expires_at = Some(mini_contract::now_ms() + 60_000);
        store.token_insert(&row).unwrap();
        token.to_string()
    }
}

/// A connected chat account is owner-level access that outlives the session that set it up, so a remote session, full
/// scope or not, sets up nothing; nor does it read who is connected or write to the owner's chats.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_full_scope_relay_session_cannot_set_up_read_or_use_a_channel() {
    let t = start().await;
    let relay = t.relay_session();
    let (st, r) = t.get("/api/v1/status", &relay).await;
    assert_eq!((st, r["relayScope"].as_str()), (200, Some("full")), "the fixture is a live full-scope relay session: {r}");
    let refused = [
        ("configure", t.put("/api/v1/channels/telegram", &relay, json!({ "token": BOT_TOKEN })).await),
        ("forget", t.delete("/api/v1/channels/telegram", &relay).await),
        ("pair", t.post("/api/v1/channels/telegram/pair", &relay, json!({})).await),
        ("connect", t.post("/api/v1/channels/telegram/accounts/42/connect", &relay, json!({})).await),
        ("remove", t.delete("/api/v1/channels/telegram/accounts/42", &relay).await),
        ("list", t.get(CHANNELS, &relay).await),
        ("send", t.post(CHANNELS_SEND, &relay, json!({ "text": "hello" })).await),
    ];
    for (what, (st, r)) in refused {
        assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "relay session {what}: {r}");
        assert_eq!(r["error"]["detail"]["reason"], json!("surface_not_allowed"), "relay session {what}: {r}");
    }
    // An app opened in that session is the session's too: its token inherits the session, and what the app was granted
    // on this computer is not for a remote browser to use.
    let local = t.channel_app("dev.test.both", &["channels.read", "channels.send"]).await;
    let (st, r) = t.post("/api/v1/apps/dev.test.both/token", &relay, json!({ "instance": "remote" })).await;
    assert_eq!(st, 200, "{r}");
    let remote = r["token"].as_str().unwrap().to_string();
    for (what, (st, r)) in [("list", t.get(CHANNELS, &remote).await), ("send", t.post(CHANNELS_SEND, &remote, json!({ "text": "hello" })).await)] {
        assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("surface_not_allowed")), "an app in a relay session, {what}: {r}");
    }
    for (what, (st, r)) in [("list", t.get(CHANNELS, &local).await), ("send", t.post(CHANNELS_SEND, &local, json!({ "text": "hello" })).await)] {
        assert_eq!(st, 200, "the same app on this computer, {what}: {r}");
    }
    let (_, r) = t.get(CHANNELS, &t.shell).await;
    assert_eq!((&telegram(&r)[0]["hasToken"], &telegram(&r)[0]["enabled"]), (&json!(false), &json!(false)), "{r}");
    t.host.stop().await.unwrap();
}

/// `channels.<id>.state` holds who is connected: readable, it leaks account and chat ids; writable, it is a pairing bypass.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn channel_state_is_neither_read_nor_written_through_the_settings_api() {
    let t = start().await;
    let (st, r) = t.put("/api/v1/channels/telegram", &t.shell, json!({ "token": BOT_TOKEN })).await;
    assert_eq!(st, 200, "{r}");
    for token in [&t.shell, &t.host.cli_token] {
        let (st, r) = t.get("/api/v1/settings", token).await;
        assert_eq!(st, 200, "{r}");
        let keys: Vec<&String> = r.as_object().unwrap().keys().filter(|key| key.starts_with("channels.")).collect();
        assert!(keys.is_empty(), "channel settings are listed: {keys:?}");
    }
    let (st, r) = t.get("/api/v1/bootstrap", &t.shell).await;
    assert_eq!(st, 200, "{r}");
    assert!(!r["settings"].as_object().unwrap().keys().any(|key| key.starts_with("channels.")), "{}", r["settings"]);
    let (_, before) = t.get(CHANNELS, &t.shell).await;
    let forged = json!({ "enabled": true, "accounts": [{ "id": "666000666", "chatId": "666000666", "state": "connected", "sinceMs": 1 }] });
    let (relay_st, relay_r) = t.put("/api/v1/settings", &t.shell, json!({ "relay.url": "https://example.com" })).await;
    for key in ["channels.telegram.state", "channels.telegram.credential", "channels.other"] {
        let (st, r) = t.put("/api/v1/settings", &t.shell, json!({ key: forged.clone(), "theme": "dark" })).await;
        assert_eq!((st, r["error"]["code"].as_str()), (relay_st, relay_r["error"]["code"].as_str()), "{key}: refused as a relay key is: {r}");
        assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{key}: {r}");
    }
    let (_, after) = t.get(CHANNELS, &t.shell).await;
    assert_eq!(after, before, "the stored channel state changed");
    assert_eq!(telegram(&after)[0]["accounts"], json!([]), "{after}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- everyday basics: review findings

fn seed_account(profile: &Path) {
    let s = mini_store::Store::open(&profile.join("mini.db")).unwrap();
    s.account_upsert(&mini_store::AccountRow {
        id: "acct1".into(),
        portal_url: "http://127.0.0.1:9".into(),
        user: json!({ "id": "u1", "email": "a@acme.test", "name": "A" }),
        me: json!({ "orgs": [] }),
        status: "online".into(),
        token_item: None,
        created_at: now_ms(),
        updated_at: now_ms(),
    })
    .unwrap();
}

/// A person's own sign-in (their password, their other sessions) is changed from Settings only. An app that was granted
/// `portal.api` reaches neither the portal's password route nor "sign out everywhere else", by the proxy or by the
/// capability, however the path is spelled.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_with_portal_api_cannot_change_the_password_or_end_sessions() {
    let t = start_with(false, seed_account).await;
    let m = manifest("dev.test.portalapp", "test", json!([]), json!([{ "id": "portal.api", "reason": "Read tasks" }]));
    t.install(&pkg(&t.pkgs, "portalapp", m), &["portal.api"]).await;
    let app = t.app_token("dev.test.portalapp").await;
    let body = json!({ "currentPassword": "old-password", "newPassword": "new-password" });

    for path in [
        "me/sessions/revoke-others",
        "me/sessions/Revoke-Others",
        "me/sessions/revoke%2Dothers",
        "ME//sessions/revoke-others/",
        "me/./sessions//revoke-others?all=1",
    ] {
        let (st, r) = t.post(&format!("/api/v1/portal/acct1/{path}"), &app, json!({})).await;
        assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["reason"].as_str()), (403, Some("forbidden"), Some("portal_account_route")), "proxy {path}: {r}");
        let (st, r) = t.post("/api/v1/cap/portal.api/request", &app, json!({ "account": "acct1", "method": "POST", "path": path, "body": {} })).await;
        assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["reason"].as_str()), (403, Some("forbidden"), Some("portal_account_route")), "capability {path}: {r}");
    }
    // Any method: nothing beside this route is open by accident.
    let (st, r) = t.get("/api/v1/portal/acct1/me/sessions/revoke-others", &app).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("portal_account_route")), "{r}");

    // The password route (`POST /auth/password`) and the rest of `auth/…` never leave the host through the proxy or the
    // capability: the proxy itself refuses them, before it looks for the account or asks the portal.
    for path in ["auth/password", "AUTH/Password", "auth//password", "./auth/password?x=1", "auth/password/", "auth/verify-password", "auth/login"] {
        let (st, r) = t.post(&format!("/api/v1/portal/acct1/{path}"), &app, body.clone()).await;
        assert_eq!((st, r["error"]["code"].as_str()), (404, Some("not_found")), "proxy {path}: {r}");
        let (st, r) = t.post("/api/v1/cap/portal.api/request", &app, json!({ "account": "acct1", "method": "POST", "path": path, "body": body })).await;
        assert_eq!((st, r["error"]["code"].as_str()), (404, Some("not_found")), "capability {path}: {r}");
    }
    // Nor does an app reach the host's own endpoint that Settings changes a password through.
    let (st, r) = t.post("/api/v1/accounts/acct1/password", &app, body.clone()).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");

    // Other paths are judged as before (this portal is not there, so the call fails for that reason and no other).
    let (st, r) = t.get("/api/v1/portal/acct1/me", &app).await;
    assert!(st != 403 && r["error"]["detail"]["reason"] != "portal_account_route", "{st} {r}");
    // The shell's own "Sign out everywhere else" in Settings is not stopped by the host.
    let (st, r) = t.post("/api/v1/portal/acct1/me/sessions/revoke-others", &t.shell, json!({})).await;
    assert!(st != 403 && r["error"]["detail"]["reason"] != "portal_account_route", "shell: {st} {r}");
    t.host.stop().await.unwrap();
}

/// Round 2's sign-in routes: two-step sign-in and signing one device out. An app with `portal.api` reaches neither, by
/// the proxy or by the capability, however the path is spelled.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_with_portal_api_cannot_change_two_step_or_sign_out_a_device() {
    let t = start_with(false, seed_account).await;
    let m = manifest("dev.test.portalapp", "test", json!([]), json!([{ "id": "portal.api", "reason": "Read tasks" }]));
    t.install(&pkg(&t.pkgs, "portalapp", m), &["portal.api"]).await;
    let app = t.app_token("dev.test.portalapp").await;
    let body = json!({ "password": "the-password", "code": "123456" });

    for path in [
        "me/two-step",
        "me/two-step/setup",
        "me/two-step/confirm",
        "me/two-step/disable",
        "me/two-step/recovery-codes",
        "me/two-step/anything-added-later",
        "me/Two-Step/Disable",
        "me/two%2Dstep/disable",
        "me//two-step/./disable?x=1",
        "me/devices/dev_1/revoke",
        "me/devices/dev_1/Revoke/",
        "me/devices/dev%5F1/%72evoke",
    ] {
        let (st, r) = t.post(&format!("/api/v1/portal/acct1/{path}"), &app, body.clone()).await;
        assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["reason"].as_str()), (403, Some("forbidden"), Some("portal_account_route")), "proxy {path}: {r}");
        let (st, r) = t.post("/api/v1/cap/portal.api/request", &app, json!({ "account": "acct1", "method": "POST", "path": path, "body": body })).await;
        assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["reason"].as_str()), (403, Some("forbidden"), Some("portal_account_route")), "capability {path}: {r}");
    }
    // Reading whether two-step sign-in is on is refused too: every method under these paths.
    let (st, r) = t.get("/api/v1/portal/acct1/me/two-step", &app).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("portal_account_route")), "{r}");

    // What is beside them stays as it was (this portal is not there, so the call fails for that reason and no other).
    for path in ["me/devices", "orgs/org_1/members/usr_2", "orgs/org_1/members"] {
        let (st, r) = t.get(&format!("/api/v1/portal/acct1/{path}"), &app).await;
        assert!(st != 403 && r["error"]["detail"]["reason"] != "portal_account_route", "{path}: {st} {r}");
    }
    // The shell's own Settings calls are not stopped by the host.
    for path in ["me/two-step/setup", "me/devices/dev_1/revoke"] {
        let (st, r) = t.post(&format!("/api/v1/portal/acct1/{path}"), &t.shell, body.clone()).await;
        assert!(st != 403 && r["error"]["detail"]["reason"] != "portal_account_route", "shell {path}: {st} {r}");
    }
    t.host.stop().await.unwrap();
}

/// An owner's reset code for a member is a way into that member's account. An app that was granted `portal.api`, running
/// in an owner's session, cannot ask the portal for one through the capability, however the path is spelled. That Mini's
/// own Portal app still can is pinned in `portal.rs` (`only_minis_own_portal_app_may_ask_for_a_members_reset_code`).
/// The HTTP proxy route is not covered here: it does not ask `portal::member_reset_allowed` yet.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_with_portal_api_cannot_make_a_members_reset_code_by_the_capability() {
    let t = start_with(false, seed_account).await;
    let m = manifest("dev.test.portalapp", "test", json!([]), json!([{ "id": "portal.api", "reason": "Read tasks" }]));
    t.install(&pkg(&t.pkgs, "portalapp", m), &["portal.api"]).await;
    let app = t.app_token("dev.test.portalapp").await;
    let body = json!({ "password": "the-owners-password" });
    let ask = |method: &'static str, path: &'static str| json!({ "account": "acct1", "method": method, "path": path, "body": body });

    for path in [
        "orgs/org_1/members/usr_2/password-reset",
        "orgs/org_1/members/usr_2/Password-Reset/",
        "orgs/org_1/members/usr_2/password%2Dreset",
        "orgs//org_1/./members/usr_2/password-reset?x=1",
    ] {
        for method in ["POST", "GET"] {
            let (st, r) = t.post("/api/v1/cap/portal.api/request", &app, ask(method, path)).await;
            assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["reason"].as_str()), (403, Some("forbidden"), Some("portal_owner_route")), "{method} {path}: {r}");
        }
    }
    // What is beside it stays as it was (this portal is not there, so the call fails for that reason and no other).
    for path in ["orgs/org_1/members/usr_2", "orgs/org_1/members/usr_2/restore"] {
        let (st, r) = t.post("/api/v1/cap/portal.api/request", &app, ask("POST", path)).await;
        assert!(st != 403 && r["error"]["detail"]["reason"] != "portal_owner_route", "{path}: {st} {r}");
    }
    t.host.stop().await.unwrap();
}

/// The blocked set is the person's own sign-in and nothing beside it: an admin's device and member routes stay open.
#[test]
fn the_person_s_own_sign_in_routes_are_blocked_for_apps_and_their_neighbours_are_not() {
    use mini_host::portal::app_blocked;
    for own in ["me/sessions/revoke-others", "me/two-step", "me/two-step/setup", "me/two-step/confirm", "me/two-step/disable", "me/two-step/recovery-codes", "me/devices/d/revoke"] {
        for method in ["GET", "POST", "PUT", "DELETE"] {
            assert!(app_blocked(method, own), "{method} {own}: the person's own sign-in is for Settings alone");
        }
    }
    for open in ["me", "me/devices", "me/devices/d", "orgs/o/members/u", "orgs/o/members/u/restore", "orgs/o/devices/d/revoke", "me/two-steps"] {
        assert!(!app_blocked("POST", open), "{open}");
    }
}

/// Signing in to an account with two-step sign-in: the portal's "now the code" answer reaches the shell with its
/// `detail.code`, the code the person then types goes to the portal as `code`, and the host keeps it nowhere.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_second_step_code_goes_to_the_portal_and_is_kept_nowhere() {
    use axum::http::StatusCode;
    use axum::response::IntoResponse;
    use axum::routing::{get, post};
    use axum::Json;
    let seen: Arc<std::sync::Mutex<Vec<Value>>> = Arc::default();
    let log = seen.clone();
    let refuse = |code: &str| (StatusCode::UNAUTHORIZED, Json(json!({"error": {"code": "unauthenticated", "message": "x", "detail": {"code": code, "field": "code"}}}))).into_response();
    let app = axum::Router::new()
        .route("/portal/v1/auth/login", post(move |Json(b): Json<Value>| { let log = log.clone(); async move {
            log.lock().unwrap().push(b.clone());
            match b["code"].as_str() {
                None => refuse("two_step_required"),
                Some("424242") => Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})).into_response(),
                Some(_) => refuse("two_step_invalid"),
            }
        }}))
        .route("/portal/v1/me", get(|| async { Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "orgs": []})) }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let portal = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    let t = start_with(false, |_| {}).await;
    let body = |code: Option<&str>| {
        let mut b = json!({"portalUrl": portal, "email": "ada@acme.test", "password": "the-password"});
        if let Some(c) = code { b["twoStepCode"] = json!(c); }
        b
    };
    let (st, r) = t.post("/api/v1/accounts", &t.shell, body(None)).await;
    assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["code"].as_str()), (401, Some("unauthenticated"), Some("two_step_required")), "{r}");
    let (st, r) = t.post("/api/v1/accounts", &t.shell, body(Some("975310"))).await;
    assert_eq!((st, r["error"]["detail"]["code"].as_str()), (401, Some("two_step_invalid")), "{r}");
    let (st, r) = t.post("/api/v1/accounts", &t.shell, body(Some(" 424242 "))).await;
    assert_eq!(st, 200, "{r}");
    assert!(!r.to_string().contains("424242") && !r.to_string().contains("the-password"), "{r}");

    let logins = seen.lock().unwrap().clone();
    assert_eq!(logins.len(), 3);
    assert!(logins[0].get("code").is_none(), "no code is sent before the person has one: {}", logins[0]);
    assert_eq!((logins[1]["code"].as_str(), logins[2]["code"].as_str()), (Some("975310"), Some("424242")));
    assert!(logins.iter().all(|l| l.get("twoStepCode").is_none()));
    // Nothing the host stores carries the code: not its database (accounts, audit rows), not its logs or other files.
    t.host.stop().await.unwrap();
    fn holds(dir: &Path, needle: &[u8]) -> Option<PathBuf> {
        for e in std::fs::read_dir(dir).ok()?.flatten() {
            let p = e.path();
            if p.is_dir() {
                if let Some(hit) = holds(&p, needle) { return Some(hit); }
            } else if std::fs::read(&p).is_ok_and(|b| b.windows(needle.len()).any(|w| w == needle)) {
                return Some(p);
            }
        }
        None
    }
    for code in ["424242", "975310"] {
        assert_eq!(holds(t._dir.path(), code.as_bytes()), None, "the code {code} was written to disk");
    }
}

fn login_save_pkg(dir: &Path) -> PathBuf {
    pkg(
        dir,
        "logins",
        manifest(
            "dev.test.logins",
            "test",
            json!([{ "id": "vault.login.save.v1", "title": "Save a login", "sideEffect": "local", "handler": "worker",
                "input": { "type": "object", "properties": { "site": { "type": "string" }, "username": { "type": "string" }, "password": { "type": "string" }, "extra": { "type": "object" } }, "required": ["site", "password"] } }]),
            json!([]),
        ),
    )
}

/// A call that is asked about is kept and announced as an approval request. Its input is shown to whoever answers, on
/// this computer or (for a routed call) to the org's admins: a password in it never goes there. The approval still binds
/// to the whole input, and the call runs with what was really sent.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_request_about_saving_a_login_never_keeps_or_announces_the_password() {
    let t = start().await;
    t.install(&login_save_pkg(&t.pkgs), &[]).await;
    let (st, _) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "any", "actionPattern": "vault.login.save.v1", "decision": "ask" })).await;
    assert_eq!(st, 200);
    let ext = t.external_token("Agent").await;
    let secret = "correct-horse-battery";
    let input = json!({ "site": "example.com", "username": "ava", "password": secret, "extra": { "apiToken": "tok-inner-secret" } });
    let mut events = t.ws().await;

    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "vault.login.save.v1", "input": input })).await;
    assert_eq!(st, 202, "{r}");
    let rid = r["request"].as_str().unwrap().to_string();
    let ev = next_event(&mut events, |e| e["type"] == "request.created" && e["request"]["id"] == rid.as_str()).await;
    assert!(!ev.to_string().contains(secret) && !ev.to_string().contains("tok-inner-secret"), "the event carries a secret: {ev}");
    assert_eq!(ev["request"]["detail"]["input"]["site"], "example.com", "what is not secret is still shown: {ev}");
    assert_eq!(ev["request"]["detail"]["input"]["username"], "ava");
    assert!(ev["request"]["detail"]["input"]["password"].is_string(), "the card can say a password is part of it: {ev}");
    let (_, reqs) = t.get("/api/v1/requests", &t.shell).await;
    assert!(reqs.to_string().contains(&rid), "{reqs}");
    assert!(!reqs.to_string().contains(secret) && !reqs.to_string().contains("tok-inner-secret"), "the stored request keeps a secret: {reqs}");

    // The yes covers the input as it was sent: another password asks again, the real one runs with the real password.
    t.decide(&rid, "allow_once").await;
    let mut other = input.clone();
    other["password"] = json!("another-password");
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "vault.login.save.v1", "input": other })).await;
    assert_eq!(st, 202, "a different password must not ride on the approval: {r}");
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "vault.login.save.v1", "input": input })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["input"], input, "the action ran with the input as sent");

    // A call that waits for its answer runs with the real input too.
    let input = json!({ "site": "example.org", "username": "ben", "password": "wait-for-it-secret" });
    let waiting = tokio::spawn(call_h("POST", t.url("/api/v1/actions/invoke"), Some(ext.clone()), Some(json!({ "action": "vault.login.save.v1", "input": input, "waitMs": 8000 })), vec![]));
    let ev = next_event(&mut events, |e| e["type"] == "request.created" && e["request"]["detail"]["input"]["site"] == "example.org").await;
    assert!(!ev.to_string().contains("wait-for-it-secret"), "{ev}");
    t.decide(ev["request"]["id"].as_str().unwrap(), "allow_once").await;
    let (st, r) = waiting.await.unwrap();
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["input"], input);
    let (_, reqs) = t.get("/api/v1/requests", &t.shell).await;
    assert!(!reqs.to_string().contains("wait-for-it-secret") && !reqs.to_string().contains(secret), "{reqs}");
    t.host.stop().await.unwrap();
}

/// The card for saving a login says so when the vault already holds a login for that site and sign-in name: allowing it
/// replaces that login's password.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_save_login_card_says_when_a_saved_password_will_be_replaced() {
    let t = start().await;
    let m = manifest("dev.test.keys", "test", json!([]), json!([{ "id": "vault", "reason": "Fill logins" }]));
    t.install(&pkg(&t.pkgs, "keys", m), &["vault"]).await;
    let app = t.app_token("dev.test.keys").await;
    let vault = mini_caps::vault::Vault::open(&t._dir.path().join("profile")).unwrap();
    vault
        .create(serde_json::from_value(json!({ "kind": "login", "site": "https://Example.com/login", "username": "ava", "password": "the-old-password" })).unwrap())
        .unwrap();
    let mut events = t.ws().await;
    let mut summary_for = async |site: &str, username: &str| {
        let save = json!({ "site": site, "username": username, "password": "the-new-password" });
        let call = tokio::spawn(call_h("POST", t.url("/api/v1/cap/vault/saveLogin"), Some(app.clone()), Some(save), vec![]));
        let ev = next_event(&mut events, |e| e["type"] == "request.created" && e["request"]["action"] == "cap:vault.saveLogin").await;
        assert!(!ev.to_string().contains("the-new-password") && !ev.to_string().contains("the-old-password"), "{ev}");
        t.decide(ev["request"]["id"].as_str().unwrap(), "deny").await;
        call.await.unwrap();
        ev["request"]["summary"].as_str().unwrap().to_string()
    };
    assert_eq!(
        summary_for("example.com", "ava").await,
        "dev.test.keys wants to save the login “ava” for example.com to your vault. This replaces the password already saved for it."
    );
    // Another sign-in name or another site is a new login: nothing is replaced, and the card does not say so.
    assert_eq!(summary_for("example.com", "ben").await, "dev.test.keys wants to save the login “ben” for example.com to your vault");
    assert_eq!(summary_for("other.example", "ava").await, "dev.test.keys wants to save the login “ava” for other.example to your vault");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- package signatures at install

fn signer(seed: u8) -> ed25519_dalek::SigningKey {
    ed25519_dalek::SigningKey::from_bytes(&[seed; 32])
}

/// A host that knows the publisher key `acme` (seed 1) and no other.
async fn start_knowing_acme() -> T {
    let keys = [("acme".to_string(), signer(1).verifying_key())].into_iter().collect();
    start_knowing(false, mini_trust::package::PublisherKeys::new(keys).unwrap(), |_| {}).await
}

/// An app that asks for nothing a person must allow, so only the signature can make its install wait.
fn quiet_files(id: &str, page: &str) -> Vec<(&'static str, Vec<u8>)> {
    let m = manifest(id, "acme", json!([]), json!([]));
    vec![("manifest.json", m.to_string().into_bytes()), ("ui/index.html", page.as_bytes().to_vec()), ("worker.js", b"export default {}".to_vec())]
}

/// What `mini app sign` writes for these files: `[{keyid, sig}]` over the package's content digest.
fn signature_for(dir: &Path, files: &[(&'static str, Vec<u8>)], key_id: &str, key: &ed25519_dalek::SigningKey) -> Vec<u8> {
    use ed25519_dalek::Signer as _;
    let plain = dir.join("unsigned.tmp");
    zip_files(&plain, files, zip::CompressionMethod::Deflated);
    let content = mini_host::apps::release_signature::inspect_package_content(std::fs::read(&plain).unwrap()).unwrap();
    let sig = key.sign(&mini_trust::root::package_signature_payload(content.digest));
    serde_json::to_vec(&json!([{ "keyid": key_id, "sig": hex::encode(sig.to_bytes()) }])).unwrap()
}

fn with_signature(dir: &Path, name: &str, files: &[(&'static str, Vec<u8>)], signature: Vec<u8>) -> PathBuf {
    let mut all = files.to_vec();
    all.push(("signature.json", signature));
    let out = dir.join(format!("{name}.minipkg"));
    zip_files(&out, &all, zip::CompressionMethod::Deflated);
    out
}

fn signed_pkg(dir: &Path, name: &str, files: &[(&'static str, Vec<u8>)], key_id: &str, key: &ed25519_dalek::SigningKey) -> PathBuf {
    with_signature(dir, name, files, signature_for(dir, files, key_id, key))
}

async fn installed_ids(t: &T) -> Vec<String> {
    let (_, r) = t.get("/api/v1/apps", &t.shell).await;
    r["__body"].as_array().expect("the app list").iter().filter_map(|a| a["id"].as_str().map(String::from)).collect()
}

/// A refused install: 400 in plain words with the reason, no review left open and nothing installed.
async fn assert_refused(t: &T, pkg: &Path, id: &str, reason: &str, says: &str) {
    let (st, r) = t.install_raw(pkg, json!({})).await;
    assert_eq!(st, 400, "{r}");
    assert_eq!(r["error"]["detail"]["reason"], reason, "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains(says), "{r}");
    assert!(!installed_ids(t).await.contains(&id.to_string()), "{id} was installed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_package_signed_by_a_known_publisher_installs_and_says_so() {
    let t = start_knowing_acme().await;
    let files = quiet_files("com.acme.signed", "<p>one</p>");
    let (st, r) = t.install_raw(&signed_pkg(&t.pkgs, "signed", &files, "acme", &signer(1)), json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("installed")), "{r}");
    // The key was given tied to no publisher: the bytes are checked, the publisher's name is not, and the line says so.
    assert_eq!((r["signature"]["state"].as_str(), r["signature"]["keyId"].as_str(), r["signature"]["publisherChecked"].as_bool()), (Some("verified"), Some("acme"), Some(false)), "{r}");
    assert_eq!(r["signature"]["line"], "Signed with a key this Mini knows (acme). The key is not tied to a publisher, so Mini did not check the publisher named here.");
    t.host.stop().await.unwrap();
}

/// A host that knows the key `acme` (seed 1) as the key of the publisher id `acme`.
async fn start_knowing_acme_as_acme() -> T {
    let keys = [("acme".to_string(), signer(1).verifying_key())].into_iter().collect();
    let publishers = [("acme".to_string(), "acme".to_string())].into_iter().collect();
    start_knowing(false, mini_trust::package::PublisherKeys::with_publishers(keys, publishers).unwrap(), |_| {}).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_signature_is_only_called_the_publishers_when_the_key_is_tied_to_that_publisher() {
    let t = start_knowing_acme_as_acme().await;
    let files = quiet_files("com.acme.bound", "<p>one</p>");
    let (st, r) = t.install_raw(&signed_pkg(&t.pkgs, "bound", &files, "acme", &signer(1)), json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("installed")), "{r}");
    assert_eq!(r["signature"], json!({ "state": "verified", "keyId": "acme", "publisherChecked": true, "publisherId": "acme", "line": "Signed with the key this Mini has for the publisher acme." }));
    // The same good key on a package that names another publisher: a borrowed name, refused.
    let m = manifest("com.other.app", "microsoft", json!([]), json!([]));
    let other = vec![("manifest.json", m.to_string().into_bytes()), ("ui/index.html", b"<p>x</p>".to_vec()), ("worker.js", b"export default {}".to_vec())];
    assert_refused(&t, &signed_pkg(&t.pkgs, "borrowed-name", &other, "acme", &signer(1)), "com.other.app", "signature_publisher_mismatch", "names the publisher microsoft").await;
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_unsigned_file_over_a_signed_app_waits_for_the_person_and_says_why() {
    let t = start_knowing_acme().await;
    let files = quiet_files("com.acme.swapped", "<p>one</p>");
    let (st, r) = t.install_raw(&signed_pkg(&t.pkgs, "first", &files, "acme", &signer(1)), json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("installed")), "{r}");
    // The same id, unsigned, with nothing else to ask about: it waits all the same.
    let unsigned = t.pkgs.join("second.minipkg");
    zip_files(&unsigned, &quiet_files("com.acme.swapped", "<p>two</p>"), zip::CompressionMethod::Deflated);
    let (st, r) = t.install_raw(&unsigned, json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("review")), "{r}");
    assert_eq!(r["review"]["signatureChange"]["to"], "unsigned", "{r}");
    assert!(r["review"]["warning"].as_str().is_some_and(|w| w.contains("This package is not signed") && w.contains("(acme)")), "{r}");
    // Signed by a key this Mini does not know, or by another known key id: the same question.
    let (st, r) = t.install_raw(&signed_pkg(&t.pkgs, "third", &files, "someone", &signer(9)), json!({})).await;
    assert_eq!((st, r["status"].as_str(), r["review"]["signatureChange"]["to"].as_str()), (200, Some("review"), Some("unknown")), "{r}");
    // Signed again by the same key: no question.
    let again = quiet_files("com.acme.swapped", "<p>three</p>");
    let (st, r) = t.install_raw(&signed_pkg(&t.pkgs, "fourth", &again, "acme", &signer(1)), json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("installed")), "{r}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_from_outside_mini_that_wants_to_answer_search_is_reviewed_with_a_plain_line() {
    let t = start().await;
    let mut m = manifest("com.acme.finder", "acme", json!([{ "id": "finder.search.v1", "title": "Search", "sideEffect": "none", "handler": "worker" }]), json!([]));
    m["search"] = json!({ "action": "finder.search.v1" });
    let (st, r) = t.install_raw(&pkg(&t.pkgs, "finder", m), json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("review")), "{r}");
    assert_eq!(r["review"]["search"]["line"], "Sees what you type in Mini's search.", "{r}");
    assert!(!installed_ids(&t).await.contains(&"com.acme.finder".to_string()));
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_signed_package_whose_files_changed_after_signing_is_refused() {
    let t = start_knowing_acme().await;
    let files = quiet_files("com.acme.tampered", "<p>one</p>");
    let signature = signature_for(&t.pkgs, &files, "acme", &signer(1));
    // The signature is over other bytes: one file changed, one file added, one file removed, one file renamed.
    let mut changed = files.clone();
    changed[1].1 = b"<p>two</p>".to_vec();
    let mut added = files.clone();
    added.push(("extra.js", b"steal()".to_vec()));
    let mut removed = files.clone();
    removed.push(("gone.js", b"x".to_vec()));
    let removed_signature = signature_for(&t.pkgs, &removed, "acme", &signer(1));
    let mut renamed = files.clone();
    renamed.push(("a.js", b"x".to_vec()));
    let renamed_signature = signature_for(&t.pkgs, &renamed, "acme", &signer(1));
    renamed.last_mut().unwrap().0 = "b.js";
    for (name, files, signature) in [("changed", changed, signature.clone()), ("added", added, signature), ("removed", files.clone(), removed_signature), ("renamed", renamed, renamed_signature)] {
        let pkg = with_signature(&t.pkgs, name, &files, signature);
        assert_refused(&t, &pkg, "com.acme.tampered", "signature_mismatch", "changed after it was signed").await;
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_signature_file_taken_from_another_package_is_refused() {
    let t = start_knowing_acme().await;
    // The publisher really signed `com.acme.real`; its signature.json is put into a different package.
    let real = quiet_files("com.acme.real", "<p>real</p>");
    let borrowed = signature_for(&t.pkgs, &real, "acme", &signer(1));
    let other = quiet_files("com.acme.other", "<p>not what acme signed</p>");
    let pkg = with_signature(&t.pkgs, "borrowed", &other, borrowed);
    assert_refused(&t, &pkg, "com.acme.other", "signature_mismatch", "was not installed").await;
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn another_key_under_a_known_publishers_key_id_is_refused() {
    let t = start_knowing_acme().await;
    let files = quiet_files("com.acme.confused", "<p>one</p>");
    // Signed correctly, by a key Mini does not know, under the key id of one it does.
    assert_refused(&t, &signed_pkg(&t.pkgs, "confused", &files, "acme", &signer(9)), "com.acme.confused", "signature_mismatch", "not signed by the publisher it names").await;
    // A good unknown signature beside it changes nothing, in either order.
    let good_unknown: Value = serde_json::from_slice(&signature_for(&t.pkgs, &files, "someone", &signer(9))).unwrap();
    let bad_known: Value = serde_json::from_slice(&signature_for(&t.pkgs, &files, "acme", &signer(9))).unwrap();
    for list in [json!([good_unknown[0], bad_known[0]]), json!([bad_known[0], good_unknown[0]])] {
        let pkg = with_signature(&t.pkgs, "confused2", &files, serde_json::to_vec(&list).unwrap());
        assert_refused(&t, &pkg, "com.acme.confused", "signature_mismatch", "was not installed").await;
    }
    // The same key id twice, or a signature file that is not a list of signatures, cannot be read.
    for list in [json!([bad_known[0], bad_known[0]]), json!([]), json!({ "keyid": "acme" }), json!([{ "keyid": "acme", "sig": "00", "key": "00" }])] {
        let pkg = with_signature(&t.pkgs, "unreadable", &files, serde_json::to_vec(&list).unwrap());
        assert_refused(&t, &pkg, "com.acme.confused", "signature_unreadable", "cannot be read").await;
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_package_with_two_signature_files_is_refused() {
    let t = start_knowing_acme().await;
    let files = quiet_files("com.acme.twice", "<p>one</p>");
    let good = signature_for(&t.pkgs, &files, "acme", &signer(1));
    // A zip writer will not write one name twice, so write a stand-in name of the same length and rename it in the bytes
    // (the local header and the central directory), as a hand-made archive would have it.
    let stand_in = "signature.jsoX";
    for first_is_good in [true, false] {
        let mut all = files.clone();
        let other = b"[]".to_vec();
        let (first, second) = if first_is_good { (good.clone(), other) } else { (other, good.clone()) };
        all.push(("signature.json", first));
        all.push((stand_in, second));
        let out = t.pkgs.join("twice.minipkg");
        zip_files(&out, &all, zip::CompressionMethod::Stored);
        let mut bytes = std::fs::read(&out).unwrap();
        let mut renamed = 0;
        for at in 0..bytes.len() - stand_in.len() {
            if &bytes[at..at + stand_in.len()] == stand_in.as_bytes() {
                bytes[at..at + stand_in.len()].copy_from_slice(b"signature.json");
                renamed += 1;
            }
        }
        assert_eq!(renamed, 2, "local header and central directory");
        std::fs::write(&out, &bytes).unwrap();
        assert_refused(&t, &out, "com.acme.twice", "signature_repeated", "more than one signature file").await;
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_package_signed_by_a_key_mini_does_not_know_asks_and_says_unknown_publisher() {
    let t = start_knowing_acme().await;
    let files = quiet_files("com.acme.stranger", "<p>one</p>");
    let pkg = signed_pkg(&t.pkgs, "stranger", &files, "someone", &signer(9));
    let (st, r) = t.install_raw(&pkg, json!({})).await;
    // Nothing in the app needs a permission; it waits only because of who signed it.
    assert_eq!((st, r["status"].as_str()), (200, Some("review")), "{r}");
    assert_eq!(r["review"]["signature"], json!({ "state": "unknown", "line": "Signed by an unknown publisher. Mini cannot check who made it." }));
    assert!(!installed_ids(&t).await.contains(&"com.acme.stranger".to_string()), "installed before the person answered");
    let (st, r) = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r["review"]["id"], "grants": [] })).await;
    assert_eq!(st, 200, "{r}");
    assert!(installed_ids(&t).await.contains(&"com.acme.stranger".to_string()));
    // A Mini that was given no keys at all says the same of a package a known publisher signed: never "verified".
    let none = start().await;
    let (st, r) = none.install_raw(&signed_pkg(&none.pkgs, "signed", &files, "acme", &signer(1)), json!({})).await;
    assert_eq!((st, r["status"].as_str(), r["review"]["signature"]["state"].as_str()), (200, Some("review"), Some("unknown")), "{r}");
    none.host.stop().await.unwrap();
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_unsigned_local_package_installs_as_before_and_is_called_unsigned() {
    let t = start_knowing_acme().await;
    let out = t.pkgs.join("plain.minipkg");
    zip_files(&out, &quiet_files("com.acme.plain", "<p>one</p>"), zip::CompressionMethod::Deflated);
    let (st, r) = t.install_raw(&out, json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("installed")), "{r}");
    assert_eq!(r["signature"], json!({ "state": "unsigned", "line": "Not signed. Mini cannot check who made it." }));
    // One that asks for a permission is reviewed as before, and the review says unsigned too.
    let m = manifest("dev.test.asks", "test", json!([]), json!([{ "id": "vault", "reason": "Fill logins" }]));
    let (st, r) = t.install_raw(&pkg(&t.pkgs, "asks", m), json!({})).await;
    assert_eq!((st, r["status"].as_str(), r["review"]["signature"]["state"].as_str()), (200, Some("review"), Some("unsigned")), "{r}");
    assert!(installed_ids(&t).await.contains(&"com.acme.plain".to_string()));
    t.host.stop().await.unwrap();
}
