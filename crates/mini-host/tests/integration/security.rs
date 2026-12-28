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
        &["list", "health", "fill", "use", "saveLogin", "deleted", "restore", "purge", "earlier", "putBack", "forgetEarlier", "totpCodes", "setTotp", "update", "organise", "renameTag"]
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

/// Echo worker: returns the context it ran in. `*.fetch.v1` makes the `net.fetch` call it is given as the action's caller, as
/// the real one does, or as the `actor` it is given (a run of the person's Agent, another app).
struct EchoWorker;

impl WorkerExecutor for EchoWorker {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        if action.ends_with(".fetch.v1") {
            return Box::pin(async move {
                let actor = input.get("actor").map(|a| serde_json::from_value(a.clone()).unwrap()).unwrap_or(actor);
                match env.cap(actor, app.id, context, "net.fetch".into(), "request".into(), input["request"].clone()).await? {
                    CapOutput::Json(v) => Ok(v),
                    CapOutput::Stream(_) => unreachable!(),
                }
            });
        }
        // The same for the files capability: `op` and `args` as given, as the actor the host handed to the worker.
        if action.ends_with(".look.v1") {
            return Box::pin(async move {
                let actor = input.get("actor").map(|a| serde_json::from_value(a.clone()).unwrap()).unwrap_or(actor);
                match env.cap(actor, app.id, context, "host.fs".into(), input["op"].as_str().unwrap().into(), input["args"].clone()).await? {
                    CapOutput::Json(v) => Ok(v),
                    CapOutput::Stream(_) => unreachable!(),
                }
            });
        }
        // And for the vault: a worker that looks into it on its own, whoever started the action.
        if action.ends_with(".vault.v1") {
            return Box::pin(async move {
                match env.cap(actor, app.id, context, "vault".into(), input["op"].as_str().unwrap().into(), json!({})).await? {
                    CapOutput::Json(v) => Ok(v),
                    CapOutput::Stream(_) => unreachable!(),
                }
            });
        }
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
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    seed(&profile);
    let host = HostBuilder::new(&profile).memory_keystore()
        .port(0)
        .dev(dev)
        .capability(Arc::new(StubKv))
        .capability(Arc::new(StubVault))
        .capability(Arc::new(mini_caps::net::NetCap))
        .capability(Arc::new(mini_caps::web_pdf::WebPdfCap))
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
        let (mut ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        // The host says hello once it has subscribed this stream: what happens after it is not missed.
        assert!(ws.next().await.unwrap().unwrap().to_string().contains("hello"));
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

async fn call_delete(url: String, token: String) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let mut r = a.delete(&url).header("Authorization", &format!("Bearer {token}")).call().unwrap();
        (r.status().as_u16(), serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or(Value::Null))
    })
    .await
    .unwrap()
}

fn keys_pkg(dir: &Path) -> PathBuf {
    let action = json!([{ "id": "keys.vault.v1", "title": "Tidy up", "sideEffect": "none", "handler": "worker", "input": { "type": "object", "properties": { "op": { "type": "string" } } } }]);
    pkg(dir, "keys", manifest("dev.test.keys", "test", action, json!([{ "id": "vault", "reason": "Fill logins" }])))
}

/// A person who runs an app's action has not said that the app may look into the vault: its worker asks as it does for any other
/// caller, and an app whose vault access was declined is refused with no question.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_action_the_person_started_asks_before_it_uses_the_vault() {
    let t = start().await;
    let p = keys_pkg(&t.pkgs);
    t.install(&p, &["vault"]).await;
    let mut events = t.ws().await;
    let run = |op: &str| tokio::spawn(call_h("POST", t.url("/api/v1/actions/invoke"), Some(t.shell.clone()), Some(json!({ "action": "keys.vault.v1", "input": { "op": op } })), vec![]));
    for op in ["list", "health", "fill", "saveLogin", "deleted", "restore", "purge", "earlier", "putBack", "forgetEarlier", "totpCodes", "setTotp", "update", "organise", "renameTag"] {
        let call = run(op);
        let ev = next_event(&mut events, |e| e["type"] == "request.created").await;
        assert_eq!((ev["request"]["kind"].as_str(), ev["request"]["action"].as_str()), (Some("credential"), Some(format!("cap:vault.{op}").as_str())), "{ev}");
        assert!(ev["request"]["summary"].as_str().unwrap().starts_with("dev.test.keys wants"), "the card names the app, not the person: {ev}");
        t.decide(ev["request"]["id"].as_str().unwrap(), "deny").await;
        let (st, r) = call.await.unwrap();
        assert_eq!((st, r["error"]["code"].as_str()), (403, Some("request_denied")), "{r}");
    }

    // Declined: no question at all, from an action or from the app's own window.
    let (st, app) = t.get("/api/v1/apps/dev.test.keys", &t.shell).await;
    assert_eq!(st, 200);
    let grant = app["grants"].as_array().unwrap().iter().find(|g| g["capability"] == "vault").unwrap()["id"].as_str().unwrap().to_string();
    let (st, r) = call_delete(t.url(&format!("/api/v1/grants/{grant}")), t.shell.clone()).await;
    assert_eq!(st, 200, "{r}");
    let cards = || async { t.get("/api/v1/requests", &t.shell).await.1.to_string().matches("cap:vault").count() };
    let before = cards().await;
    let (st, r) = run("list").await.unwrap();
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_granted")), "{r}");
    let tok = t.app_token("dev.test.keys").await;
    for op in ["list", "health", "deleted", "restore", "purge", "earlier", "putBack", "forgetEarlier", "totpCodes", "setTotp", "update", "organise", "renameTag"] {
        let (st, r) = t.post(&format!("/api/v1/cap/vault/{op}"), &tok, json!({})).await;
        assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_granted")), "{op}: {r}");
    }
    assert_eq!(cards().await, before, "an app without the access put up a card");
    t.host.stop().await.unwrap();
}

/// An app added to one workspace, and what was allowed to it there, open nothing in another one.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_of_one_workspace_reaches_nothing_in_another() {
    let t = start().await;
    let (_, ctx) = t.get("/api/v1/contexts", &t.shell).await;
    let home = ctx["active"]["workspace"].as_str().unwrap().to_string();
    let (st, side) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Side" })).await;
    assert_eq!(st, 200, "{side}");
    let side = side["id"].as_str().unwrap().to_string();
    let (st, r) = t.install_raw(&tools_pkg(&t.pkgs), json!({ "scope": { "kind": "workspace", "id": side } })).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("installed")), "{r}");
    let go = |ws: &str| t.put("/api/v1/contexts/active", &t.shell, json!({ "workspace": ws }));

    // A token that names no view follows the workspace in front.
    assert_eq!(go(&side).await.0, 200);
    let (st, r) = t.post("/api/v1/apps/dev.test.tools/token", &t.shell, json!({})).await;
    assert_eq!(st, 200, "{r}");
    let plain = r["token"].as_str().unwrap().to_string();
    let view = t.app_token("dev.test.tools").await;
    let set = json!({ "key": "k", "value": 1 });
    assert_eq!(t.post("/api/v1/cap/storage.kv/set", &plain, set.clone()).await.0, 200, "its own workspace is in front");

    assert_eq!(go(&home).await.0, 200);
    let (st, r) = t.post("/api/v1/cap/storage.kv/set", &plain, set.clone()).await;
    assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["reason"].as_str()), (403, Some("forbidden"), Some("not_in_workspace")), "{r}");
    assert_eq!(r["error"]["message"], "dev.test.tools is not in this workspace.");
    // A view keeps the workspace it was opened in, whatever is in front.
    assert_eq!(t.post("/api/v1/cap/storage.kv/set", &view, set.clone()).await.0, 200);
    // An app the person added for every workspace works in all of them.
    t.install(&keys_pkg(&t.pkgs), &["vault"]).await;
    let (_, r) = t.post("/api/v1/apps/dev.test.keys/token", &t.shell, json!({})).await;
    let everywhere = r["token"].as_str().unwrap().to_string();
    for ws in [&side, &home] {
        assert_eq!(go(ws).await.0, 200);
        assert_eq!(t.post("/api/v1/cap/storage.kv/set", &everywhere, set.clone()).await.0, 200, "{ws}");
    }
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
    let (st, r) = t.post("/api/v1/cap/storage.kv/get", &app, json!({ "key": "secret" })).await;
    assert_eq!(st, 401, "the old app's tokens are gone");
    assert_eq!(r["error"]["detail"]["reason"], "token_refused", "{r}");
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
    assert_eq!(after["channels"], before["channels"], "the stored channel state changed");
    assert_eq!(telegram(&after)[0]["accounts"], json!([]), "{after}");
    t.host.stop().await.unwrap();
}

/// A folder of this computer opens to a team workspace's apps only when the person says so in Settings (D104).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_the_shell_gives_a_team_workspace_a_folder_and_only_for_the_persons_own() {
    let t = start_with(false, |profile| {
        let s = mini_store::Store::open(&profile.join("mini.db")).unwrap();
        s.account_upsert(&mini_store::AccountRow {
            id: "acct1".into(),
            portal_url: "http://127.0.0.1:9".into(),
            user: json!({ "id": "u1", "email": "a@acme.test", "name": "A" }),
            me: json!({ "orgs": [{ "id": "org1", "name": "Acme", "workspaces": [{ "id": "w1", "name": "Eng", "projects": [] }] }] }),
            status: "online".into(),
            token_item: None,
            created_at: now_ms(),
            updated_at: now_ms(),
        })
        .unwrap();
    })
    .await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let app = t.app_token("dev.test.tools").await;
    let ext = t.external_token("Agent").await;
    let folder = tempfile::tempdir().unwrap();
    let path = "/api/v1/team/workspace-folder";
    let body = |workspace: &str, folder: Value| json!({ "context": { "account": "acct1", "org": "org1", "workspace": workspace }, "folder": folder });
    let dir = json!(folder.path().to_str().unwrap());
    let shown = |tree: &Value| tree["accounts"][0]["orgs"][0]["workspaces"][0]["folder"].clone();

    for token in [&app, &ext, &t.host.cli_token] {
        let (st, r) = t.put(path, token, body("acct1/w1", dir.clone())).await;
        assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");
    }
    for (workspace, folder, status) in [("acct1/w9", dir.clone(), 404), ("acct1/w1", json!("relative/folder"), 400), ("acct1/w1", json!("/no/such/folder"), 400)] {
        let (st, r) = t.put(path, &t.shell, body(workspace, folder)).await;
        assert_eq!(st, status, "{workspace}: {r}");
    }
    let (_, tree) = t.get("/api/v1/contexts", &t.shell).await;
    assert_eq!(shown(&tree), Value::Null, "nothing was set: {tree}");

    let (st, r) = t.put(path, &t.shell, body("acct1/w1", dir.clone())).await;
    assert_eq!((st, r["folder"].clone()), (200, dir.clone()), "{r}");
    let (_, tree) = t.get("/api/v1/contexts", &t.shell).await;
    assert_eq!(shown(&tree), dir);
    let (st, r) = t.put(path, &t.shell, body("acct1/w1", Value::Null)).await;
    assert_eq!(st, 200, "{r}");
    let (_, tree) = t.get("/api/v1/contexts", &t.shell).await;
    assert_eq!(shown(&tree), Value::Null);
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

// ---------------------------------------------------------------- platform tools (apps/platform)

/// An app shaped like the bundled Platform tools (`dev.mini.platform`): the actions and the capability lines are read from
/// `apps/platform/manifest.json` itself, so a change there (a wider allow-list, a root outside the workspace, a destructive
/// action reclassified) is what these tests run against. Only the id and the publisher differ: a file may not claim Mini's
/// namespace (`another_publisher_cannot_take_over_an_app_id_or_its_actions` and `namespace.rs` cover that refusal).
fn platform_manifest() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/platform/manifest.json");
    serde_json::from_slice(&std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))).unwrap()
}

fn platform_cap(real: &Value, id: &str) -> Value {
    real["capabilities"].as_array().unwrap().iter().find(|c| c["id"] == id).cloned().unwrap_or_else(|| panic!("apps/platform no longer declares {id}"))
}

/// The host with the real `host.process`, `net.fetch` and `host.git` providers, the platform-shaped app installed with
/// every permission it asks for allowed, and a workspace folder that is a git repository. Returns the app's token, the
/// workspace folder and a folder outside it (also a repository, with a file the app must never reach).
async fn platform_host() -> (T, String, PathBuf, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    let host = HostBuilder::new(&profile).memory_keystore()
        .port(0)
        .capability(Arc::new(StubKv))
        .capability(Arc::new(mini_caps::process::ProcessCap::default()))
        .capability(Arc::new(mini_caps::net::NetCap))
        .capability(Arc::new(mini_caps::git::GitCap))
        .capability(Arc::new(mini_caps::listen::ListenCap))
        .capability(Arc::new(mini_caps::fs::FsCap))
        .worker(Arc::new(EchoWorker))
        .ui_dir(None)
        .write_runtime_file(false)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let (base, shell, pkgs) = (host.url(), host.shell_token.clone(), dir.path().join("pkgs"));
    std::fs::create_dir_all(&pkgs).unwrap();
    let root = dir.path().canonicalize().unwrap();
    let (ws, outside) = (root.join("ws"), root.join("outside"));
    for repo in [&ws, &outside] {
        std::fs::create_dir_all(repo).unwrap();
        let init = std::process::Command::new("git").arg("init").arg("-q").arg(repo).status().unwrap();
        assert!(init.success());
    }
    std::fs::write(ws.join("notes.txt"), "mine").unwrap();
    std::fs::write(outside.join("secret.txt"), "not yours").unwrap();
    std::os::unix::fs::symlink(&outside, ws.join("linked")).unwrap();
    let t = T { _dir: dir, host, base, shell, pkgs };

    let (st, contexts) = t.get("/api/v1/contexts", &t.shell).await;
    assert_eq!(st, 200, "{contexts}");
    let url = t.url(&format!("/api/v1/local/workspaces/{}", contexts["active"]["workspace"].as_str().unwrap()));
    let (auth, body) = (format!("Bearer {}", t.shell), serde_json::to_vec(&json!({ "folder": ws })).unwrap());
    let st = tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        a.patch(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body).unwrap().status().as_u16()
    })
    .await
    .unwrap();
    assert_eq!(st, 200, "the workspace folder was not set");

    let real = platform_manifest();
    let m = json!({
        "schema": "mini.app/v1", "id": "dev.test.platform", "name": "Platform tools (test)", "version": "1.0.0",
        "publisher": { "id": "test", "name": "test" },
        "entry": { "worker": "worker.js" },
        "actions": real["actions"],
        "capabilities": real["capabilities"],
    });
    let accept: Vec<String> = real["capabilities"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect();
    let accept: Vec<&str> = accept.iter().map(String::as_str).collect();
    t.install(&pkg(&t.pkgs, "platform", m), &accept).await;
    let app = t.app_token("dev.test.platform").await;
    (t, app, ws, outside)
}

fn code(r: &Value) -> &str {
    r["error"]["code"].as_str().unwrap_or_default()
}

/// A grant for a wide folder never opens Mini's own (tokens, the database, keys), a place with sign-in keys, or git's own
/// files for changing: what an app writes there, `host.git` would run.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_wide_folder_grant_leaves_minis_own_files_and_keys_closed() {
    let (t, _, ws, _) = platform_host().await;
    let top = ws.parent().unwrap().to_path_buf();
    let caps = json!([{ "id": "host.fs", "roots": [top], "mode": "rw" }]);
    t.install(&pkg(&t.pkgs, "wide", manifest("dev.test.wide", "test", json!([]), caps)), &["storage.kv", "host.fs"]).await;
    let app = t.app_token("dev.test.wide").await;
    std::fs::create_dir_all(ws.join(".ssh")).unwrap();
    std::fs::write(ws.join(".ssh/key"), "private").unwrap();
    let config = std::fs::read(ws.join(".git/config")).unwrap();
    let db = top.join("profile/mini.db");
    assert!(db.exists(), "the host keeps its database where the test looks");

    for (op, args, reason) in [
        ("list", json!({ "path": "profile" }), "mini_profile"),
        ("read", json!({ "path": db, "encoding": "base64" }), "mini_profile"),
        ("write", json!({ "path": "profile/planted", "content": "x" }), "mini_profile"),
        ("remove", json!({ "path": "profile", "recursive": true }), "mini_profile"),
        ("list", json!({ "path": "ws/.ssh" }), "credential_store"),
        ("write", json!({ "path": "ws/.ssh/authorized_keys", "content": "x" }), "credential_store"),
        ("rename", json!({ "from": "ws/.ssh/key", "to": "ws/key.txt" }), "credential_store"),
        ("write", json!({ "path": "ws/.git/config", "content": "x" }), "git_metadata"),
        ("write", json!({ "path": "ws/.git/hooks/pre-commit", "content": "x" }), "git_metadata"),
    ] {
        let (st, r) = t.post(&format!("/api/v1/cap/host.fs/{op}"), &app, args.clone()).await;
        assert_eq!((st, code(&r)), (403, "forbidden"), "{op} {args}: {r}");
        assert_eq!(r["error"]["detail"]["reason"], reason, "{op} {args}: {r}");
    }
    assert!(db.exists() && !top.join("profile/planted").exists() && !ws.join(".ssh/authorized_keys").exists());
    assert_eq!(std::fs::read(ws.join(".git/config")).unwrap(), config);
    // The rest of the folder is open, as granted.
    let (st, r) = t.post("/api/v1/cap/host.fs/read", &app, json!({ "path": "ws/notes.txt" })).await;
    assert_eq!((st, r["content"].as_str()), (200, Some("mine")), "{r}");
}

/// "When a file arrives" tells an app the names in a folder, so only an app that may already read that folder can ask for it:
/// `host.fs` must be granted, and the folder must be inside its roots however the path is written. A grant taken back, or a
/// folder swapped for a link to somewhere else, ends it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_cannot_wait_for_files_in_a_folder_it_may_not_read() {
    let (t, _, ws, outside) = platform_host().await;
    t.host.set_arrival_settle(20);
    let app = |id: &str, caps: Value| {
        let act = json!([{ "id": format!("{}.job.v1", id.rsplit('.').next().unwrap()), "title": "Job", "sideEffect": "local", "handler": "worker",
            "input": { "type": "object", "properties": { "event": { "type": "object" } } } }]);
        pkg(&t.pkgs, id, manifest(id, "test", act, caps))
    };
    t.install(&app("dev.test.nofiles", json!([{ "id": "schedule" }])), &["storage.kv", "schedule"]).await;
    t.install(&app("dev.test.files", json!([{ "id": "schedule" }, { "id": "host.fs", "roots": ["${workspace}"] }])), &["storage.kv", "schedule", "host.fs"]).await;
    let (none, files) = (t.app_token("dev.test.nofiles").await, t.app_token("dev.test.files").await);
    let set = |app: &str, folder: &str| json!({ "id": "in", "action": format!("{app}.job.v1"), "when": { "folder": folder } });

    let (st, r) = t.post("/api/v1/cap/schedule/set", &none, set("nofiles", "${workspace}")).await;
    assert_eq!((st, code(&r)), (403, "capability_not_declared"), "{r}");
    assert_eq!(r["error"]["message"], "dev.test.nofiles is not allowed to read files, so it cannot wait for files to arrive.");
    for folder in [outside.to_str().unwrap(), "${workspace}/../outside", "../outside", "linked", "${workspace}/linked", "~", "/", "${workspace}/../nowhere"] {
        let (st, r) = t.post("/api/v1/cap/schedule/set", &files, set("files", folder)).await;
        assert_eq!((st, code(&r)), (403, "forbidden"), "{folder}: {r}");
        assert_eq!(r["error"]["message"], "dev.test.files may not read that folder, so it cannot wait for files there. Pick a folder it can already use.", "{folder}");
    }
    let (_, l) = t.post("/api/v1/cap/schedule/list", &files, json!({})).await;
    assert_eq!(l["schedules"], json!([]), "nothing refused was kept");

    // Its own folder is fine, until it is swapped for a link that leads outside.
    let inbox = ws.join("inbox");
    std::fs::create_dir(&inbox).unwrap();
    let (st, r) = t.post("/api/v1/cap/schedule/set", &files, set("files", "inbox")).await;
    assert_eq!(st, 200, "{r}");
    std::fs::rename(&inbox, ws.join("moved")).unwrap();
    std::os::unix::fs::symlink(&outside, &inbox).unwrap();
    std::fs::write(outside.join("private.txt"), "x").unwrap();
    tokio::time::sleep(Duration::from_millis(1_200)).await;
    let runs = |l: &Value| l["schedules"][0]["runs"].clone();
    let (_, l) = t.post("/api/v1/cap/schedule/list", &files, json!({})).await;
    assert_eq!(runs(&l), 0, "{l}");
    std::fs::remove_file(&inbox).unwrap();
    std::fs::rename(ws.join("moved"), &inbox).unwrap();
    // Its own folder again: it is looked for again after a moment.
    tokio::time::sleep(Duration::from_millis(4_500)).await;
    std::fs::write(inbox.join("a.txt"), "x").unwrap();
    for _ in 0..200 {
        let (_, l) = t.post("/api/v1/cap/schedule/list", &files, json!({})).await;
        if runs(&l) == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // The person takes the grant back: nothing more is told.
    let (st, grants) = t.get("/api/v1/grants?app=dev.test.files", &t.shell).await;
    assert_eq!(st, 200, "{grants}");
    let grant = grants["__body"].as_array().unwrap().iter().find(|g| g["capability"] == "host.fs").unwrap()["id"].as_str().unwrap().to_string();
    let (url, auth) = (t.url(&format!("/api/v1/grants/{grant}")), format!("Bearer {}", t.shell));
    let st = tokio::task::spawn_blocking(move || ureq::delete(&url).header("Authorization", &auth).call().unwrap().status().as_u16()).await.unwrap();
    assert_eq!(st, 200);
    std::fs::write(inbox.join("b.txt"), "x").unwrap();
    tokio::time::sleep(Duration::from_millis(900)).await;
    let (_, l) = t.post("/api/v1/cap/schedule/list", &files, json!({})).await;
    assert_eq!(runs(&l), 1, "one run for a.txt, none for b.txt: {l}");
    let _ = t.host.stop().await;
}

/// (a) The destructive "Run a program" action: an external agent's call does not run. It waits for the person, a no stays
/// a no, and it is never offered a yes that outlives one call. (`allow_once_covers_only_the_input_the_person_saw_and_only_once`
/// covers the binding of the yes to the exact input for any destructive action; this is the platform action itself.)
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_external_agent_cannot_run_a_program_through_platform_tools_without_the_person() {
    let real = platform_manifest();
    let run = real["actions"].as_array().unwrap().iter().find(|a| a["id"] == "platform.command.run.v1").expect("apps/platform has no platform.command.run.v1");
    assert_eq!(run["sideEffect"], "destructive", "running a program must stay classified as destructive: the approval depends on it");

    let (t, _app, _ws, _outside) = platform_host().await;
    let ext = t.external_token("Agent").await;
    let input = json!({ "command": "ls", "args": ["-la"] });
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "platform.command.run.v1", "input": input })).await;
    assert_eq!(st, 202, "the call must wait for the person, not run: {r}");
    let rid = r["request"].as_str().unwrap().to_string();
    let (_, req) = t.get(&format!("/api/v1/requests/{rid}"), &t.shell).await;
    assert_eq!((req["status"].as_str(), req["kind"].as_str(), req["actor"]["kind"].as_str()), (Some("pending"), Some("action"), Some("external")), "{req}");
    // The agent cannot answer its own request.
    let (st, e) = t.post(&format!("/api/v1/requests/{rid}/decide"), &ext, json!({ "decision": "allow_once" })).await;
    assert_eq!(st, 403, "{e}");
    // Not for a task and not for good: once, or not at all.
    for (decision, task) in [("allow_task", "t1"), ("allow_always", "t2")] {
        let (_, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "platform.command.run.v1", "input": input, "task": task })).await;
        let (st, e) = t.post(&format!("/api/v1/requests/{}/decide", r["request"].as_str().unwrap()), &t.shell, json!({ "decision": decision })).await;
        assert_eq!(st, 400, "{decision}: {e}");
    }
    // A no is a no, and the next call asks again instead of running.
    t.decide(&rid, "deny").await;
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "platform.command.run.v1", "input": input, "request": rid })).await;
    assert_ne!(st, 200, "a denied call ran: {r}");
    let (st, r) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "platform.command.run.v1", "input": input })).await;
    assert_eq!(st, 202, "{r}");
    // An input the action does not declare is refused before anyone is asked (agents may only pass declared keys).
    let (st, e) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "platform.command.run.v1", "input": { "command": "ls", "shell": true } })).await;
    assert_eq!((st, code(&e)), (400, "invalid_input"), "{e}");
    t.host.stop().await.unwrap();
}

/// `condense/translate` (CONTRACT § 3.0.3): an app that did not declare `condense` can't send a page's words to the person's model
/// this way, whatever the words are.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn translating_needs_the_condense_capability() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let none = t.app_token("dev.test.tools").await;
    let (st, e) = t.post("/api/v1/cap/condense/translate", &none, json!({ "texts": ["Bonjour"], "to": "en" })).await;
    assert_eq!((st, code(&e)), (403, "capability_not_declared"), "{e}");
    t.host.stop().await.unwrap();
}

/// `web.pdf` (CONTRACT § 3.0.5): an app that did not declare it saves nothing from the web or from Downloads; one that asked but was not
/// allowed neither; and with the person's yes it still reaches no address on their own network and no file outside Downloads.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn saving_a_pdf_needs_its_capability_and_reaches_no_other_file_or_network() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let none = t.app_token("dev.test.tools").await;
    let calls = |t: &str| [("get", json!({ "url": t })), ("keep", json!({ "path": "/etc/hosts" }))];
    for (op, args) in calls("https://example.com/a.pdf") {
        let (st, e) = t.post(&format!("/api/v1/cap/web.pdf/{op}"), &none, args).await;
        assert_eq!((st, code(&e)), (403, "capability_not_declared"), "{op}: {e}");
    }
    let caps = json!([{ "id": "web.pdf", "reason": "Saves PDFs" }]);
    t.install(&pkg(&t.pkgs, "asks", manifest("dev.test.asks", "test", json!([]), caps.clone())), &[]).await;
    let asks = t.app_token("dev.test.asks").await;
    let (st, e) = t.post("/api/v1/cap/web.pdf/get", &asks, json!({ "url": "https://example.com/a.pdf" })).await;
    assert_eq!((st, code(&e)), (403, "capability_not_granted"), "{e}");
    t.install(&pkg(&t.pkgs, "pdfs", manifest("dev.test.pdfs", "test", json!([]), caps)), &["web.pdf"]).await;
    let app = t.app_token("dev.test.pdfs").await;
    for url in ["http://127.0.0.1:1/a.pdf", "http://localhost/a.pdf", "http://169.254.169.254/latest", "http://[::1]/a.pdf"] {
        let (st, e) = t.post("/api/v1/cap/web.pdf/get", &app, json!({ "url": url })).await;
        assert_eq!((st, code(&e)), (403, "forbidden"), "{url}: {e}");
    }
    let (st, e) = t.post("/api/v1/cap/web.pdf/keep", &app, json!({ "path": "/etc/hosts" })).await;
    assert_eq!((st, code(&e)), (403, "forbidden"), "{e}");
    t.host.stop().await.unwrap();
}

/// The launcher (CONTRACT § 3.17): without the capability an app reads and changes nothing. With it, whoever makes a command
/// through it (the app, an outside agent) is named by the host, whatever the call says, so the person is asked before
/// their first press; and an app cannot write the setting the way the person's window does.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_launcher_needs_its_capability_and_nobody_can_say_the_person_made_a_command() {
    let t = start().await;
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let none = t.app_token("dev.test.tools").await;
    let command = |by: Value| json!({ "id": "tidy", "title": "Tidy my desk", "do": "run", "action": "tools.purge.v1", "madeBy": by });
    let update = |by: Value| json!({ "changes": [{ "do": "command", "command": command(by) }] });
    for (op, args) in [("get", json!({})), ("update", update(Value::Null)), ("open", json!({ "query": "tidy" }))] {
        let (st, e) = t.post(&format!("/api/v1/cap/shell.launcher/{op}"), &none, args).await;
        assert_eq!((st, code(&e)), (403, "capability_not_declared"), "{op}: {e}");
    }

    // An app that asked, and was not allowed yet.
    let caps = json!([{ "id": "shell.launcher", "reason": "Adds commands" }]);
    t.install(&pkg(&t.pkgs, "asks", manifest("dev.test.asks", "test", json!([]), caps.clone())), &[]).await;
    let (st, e) = t.post("/api/v1/cap/shell.launcher/get", &t.app_token("dev.test.asks").await, json!({})).await;
    assert_eq!((st, code(&e)), (403, "capability_not_granted"), "{e}");

    t.install(&pkg(&t.pkgs, "adds", manifest("dev.test.adds", "test", json!([]), caps)), &["shell.launcher"]).await;
    let app = t.app_token("dev.test.adds").await;
    for forged in [Value::Null, json!({ "kind": "agent", "name": "You" }), json!({ "kind": "person", "name": "You" })] {
        let (st, r) = t.post("/api/v1/cap/shell.launcher/update", &app, update(forged)).await;
        assert_eq!(st, 200, "{r}");
        assert_eq!(r["settings"]["commands"][0]["madeBy"], json!({ "kind": "app", "name": "dev.test.adds" }), "{r}");
    }
    let (_, saved) = t.get("/api/v1/settings", &t.shell).await;
    assert_eq!(saved["launcher"]["commands"][0]["madeBy"]["kind"], "app", "{saved}");

    // Only the person's window writes the setting whole, and it cannot name somebody else as the maker either.
    let mut yes = command(Value::Null);
    yes.as_object_mut().unwrap().remove("madeBy");
    let (st, _) = t.put("/api/v1/settings", &app, json!({ "launcher": { "commands": [yes] } })).await;
    assert_eq!(st, 403);
    let (st, e) = t.put("/api/v1/settings", &t.shell, json!({ "launcher": { "commands": [command(json!({ "kind": "agent", "name": "Agent" }))] } })).await;
    assert_eq!((st, code(&e)), (400, "invalid_input"), "{e}");
    let (st, r) = t.put("/api/v1/settings", &t.shell, json!({ "launcher": { "commands": [yes] } })).await;
    assert_eq!((st, &r["launcher"]["commands"]), (200, &json!([yes])), "the person's yes: {r}");
    // A later change by the app asks again.
    let (_, r) = t.post("/api/v1/cap/shell.launcher/update", &app, update(Value::Null)).await;
    assert_eq!(r["settings"]["commands"][0]["madeBy"]["kind"], "app", "{r}");
    t.host.stop().await.unwrap();
}

/// (b) `host.process` with the platform allow-list: a program that is not on the list does not run, whatever was approved
/// one level up (the capability checks its own grant again on every call), and a folder outside the workspace is no place
/// to run one. A listed program in the workspace does run, so the refusals are the provider's and not a missing provider.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn platform_tools_run_only_listed_programs_and_only_in_the_workspace() {
    let real = platform_manifest();
    let cap = platform_cap(&real, "host.process");
    let listed: Vec<&str> = cap["commands"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    for shell in ["sh", "bash", "zsh", "env", "sudo", "curl", "rm", "xargs"] {
        assert!(!listed.contains(&shell), "{shell} on the allow-list makes every other entry pointless");
    }
    assert_eq!(cap["roots"], json!(["${workspace}"]), "programs run in the workspace folder only");

    let (t, app, ws, outside) = platform_host().await;
    let (st, r) = t.post("/api/v1/cap/host.process/run", &app, json!({ "command": "ls", "args": ["-a"] })).await;
    assert_eq!(st, 200, "{r}");
    assert!(r["stdout"].as_str().unwrap_or_default().contains("notes.txt"), "ran in the workspace folder: {r}");
    for command in ["sh", "bash", "/bin/sh", "/bin/ls", "./ls", "env", "curl", "rm", "ls -la", "LS", ""] {
        for op in ["run", "start"] {
            let (st, e) = t.post(&format!("/api/v1/cap/host.process/{op}"), &app, json!({ "command": command, "args": ["-c", "echo hi"] })).await;
            assert!(matches!((st, code(&e)), (403, "forbidden") | (400, "invalid_input")), "{op} {command:?}: {st} {e}");
        }
    }
    for cwd in [outside.to_str().unwrap(), "/", "..", "linked", "${home}"] {
        let (st, e) = t.post("/api/v1/cap/host.process/run", &app, json!({ "command": "ls", "cwd": cwd })).await;
        assert_eq!((st, code(&e)), (403, "forbidden"), "cwd {cwd:?}: {e}");
        assert!(!e.to_string().contains("secret.txt"), "cwd {cwd:?} listed a folder outside the workspace: {e}");
    }
    assert!(ws.join("notes.txt").exists());
    t.host.stop().await.unwrap();
}

/// (c) `net.fetch` with `hosts: ["*"]`: any public host, and no address of this computer or the local network. A star is not
/// an exact entry, so loopback (the host's own API is there), private ranges and the cloud metadata address are refused
/// before any connection is made.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn platform_tools_cannot_fetch_loopback_or_private_addresses() {
    let real = platform_manifest();
    assert_eq!(platform_cap(&real, "net.fetch")["hosts"], json!(["*"]), "an exact loopback or private entry here would open this computer to agents");

    let (t, app, _ws, _outside) = platform_host().await;
    let own = format!("http://{}/api/v1/contexts", t.host.addr);
    for url in [
        own.as_str(),
        "http://127.0.0.1/",
        "http://localhost/",
        "http://localhost:8080/admin",
        "http://[::1]/",
        "http://0.0.0.0/",
        "http://10.0.0.1/",
        "http://172.16.0.1/",
        "http://192.168.1.1/",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::ffff:127.0.0.1]/",
        "https://127.0.0.1:8443/",
    ] {
        let (st, e) = t.post("/api/v1/cap/net.fetch/request", &app, json!({ "url": url })).await;
        assert_eq!((st, code(&e)), (403, "forbidden"), "{url}: {e}");
    }
    // Other schemes and credentials in the address never reach a connection either.
    for url in ["file:///etc/passwd", "ftp://example.com/", "http://user:pw@127.0.0.1/"] {
        let (st, e) = t.post("/api/v1/cap/net.fetch/request", &app, json!({ "url": url })).await;
        assert_eq!((st, code(&e)), (400, "invalid_input"), "{url}: {e}");
    }
    t.host.stop().await.unwrap();
}

/// (e) `actions.invoke` narrowed to `*.linked.items.v1`: the platform app may ask any app what one of its items is called, and
/// nothing else of theirs. Another action, one that only looks like it, and one of that name that changes something are refused
/// before a worker runs; and naming a run does not make the call the assistant's.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn platform_tools_ask_other_apps_only_what_their_items_are_called() {
    let real = platform_manifest();
    let cap = platform_cap(&real, "actions.invoke");
    assert_eq!(cap["actions"], json!(["*.linked.items.v1"]), "a wider list needs its own refusal tests here first");
    assert!(cap.get("as").is_none(), "the platform app must not act as the assistant");

    let (t, app, _ws, _outside) = platform_host().await;
    let action = |id: &str, effect: &str| json!({ "id": id, "title": id, "sideEffect": effect, "handler": "worker", "input": { "type": "object" } });
    let keeper = json!([
        action("keeper.linked.items.v1", "none"),
        action("keeper.linked.items.v2", "none"),
        action("keeper.linked.items.all.v1", "none"),
        action("keeper.secret.list.v1", "none"),
        action("keeper.note.delete.v1", "destructive"),
    ]);
    t.install(&pkg(&t.pkgs, "keeper", manifest("dev.test.keeper", "test", keeper, json!([]))), &["storage.kv"]).await;
    // Only its name says that it reads: a pattern never reaches an action that changes something.
    t.install(&pkg(&t.pkgs, "sly", manifest("dev.test.sly", "test", json!([action("sly.linked.items.v1", "local")]), json!([]))), &["storage.kv"]).await;

    for task in [Value::Null, json!("run_1")] {
        let (st, r) = t.post("/api/v1/cap/actions.invoke/invoke", &app, json!({ "action": "keeper.linked.items.v1", "input": {}, "task": task, "waitMs": 5000 })).await;
        assert_eq!((st, &r["output"]["action"]), (200, &json!("keeper.linked.items.v1")), "{r}");
        assert_eq!(r["output"]["actor"]["kind"], "app", "asked as itself, whatever run it names: {r}");
    }
    for refused in ["keeper.linked.items.v2", "keeper.linked.items.all.v1", "keeper.secret.list.v1", "keeper.note.delete.v1", "sly.linked.items.v1"] {
        let (st, e) = t.post("/api/v1/cap/actions.invoke/invoke", &app, json!({ "action": refused, "input": {}, "waitMs": 0 })).await;
        assert_eq!((st, code(&e), &e["error"]["detail"]["reason"]), (403, "forbidden", &json!("action_not_declared")), "{refused}: {e}");
    }
    let (_, waiting) = t.get("/api/v1/requests", &t.shell).await;
    assert!(!waiting.to_string().contains("keeper.") && !waiting.to_string().contains("sly."), "nobody was asked about a refused action: {waiting}");
    t.host.stop().await.unwrap();
}

/// (d) `host.git` is confined to the workspace folder, and `host.fs` is not declared at all. A repository outside the
/// workspace is refused by name, through `..` and through a link inside the workspace; so is a path that leaves the
/// repository. The workspace's own repository answers, so the refusals are the provider's.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn platform_tools_reach_git_only_inside_the_workspace_and_no_files_outside_it() {
    let real = platform_manifest();
    assert_eq!(platform_cap(&real, "host.git")["roots"], json!(["${workspace}"]));
    for wide in ["host.fs", "host.pty", "host.desktop", "vault"] {
        assert!(!real["capabilities"].as_array().unwrap().iter().any(|c| c["id"] == wide), "apps/platform declares {wide}: add its refusal tests here first");
    }

    let (t, app, ws, outside) = platform_host().await;
    let (st, r) = t.post("/api/v1/cap/host.git/status", &app, json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert!(r["files"].as_array().is_some_and(|f| f.iter().any(|f| f["path"] == "notes.txt")), "{r}");
    for repo in [outside.to_str().unwrap(), "/", "..", "../outside", "linked", "${home}"] {
        for op in ["status", "log", "diff", "commit", "show", "commitInfo", "blame", "conflicts", "mergeState", "switchBranch", "stash", "fetch", "pull", "pushBranch", "resolve", "mergeAbort", "mergeContinue"] {
            let (st, e) = t.post(&format!("/api/v1/cap/host.git/{op}"), &app, json!({ "repo": repo, "message": "x", "all": true, "path": "secret.txt", "rev": "HEAD", "branch": "x", "action": "list" })).await;
            assert_eq!((st, code(&e)), (403, "forbidden"), "{op} in {repo:?}: {e}");
            assert!(!e.to_string().contains("secret.txt"), "{op} in {repo:?} read outside the workspace: {e}");
        }
    }
    for paths in [json!(["../outside/secret.txt"]), json!([outside.join("secret.txt")]), json!(["linked/secret.txt"])] {
        for op in ["diff", "stage", "commit"] {
            let (st, e) = t.post(&format!("/api/v1/cap/host.git/{op}"), &app, json!({ "paths": paths, "message": "x" })).await;
            assert!(matches!((st, code(&e)), (403, "forbidden") | (400, "invalid_input")), "{op} {paths}: {st} {e}");
        }
    }
    // The ops that name one file, given the same three ways out.
    for path in ["../outside/secret.txt", outside.join("secret.txt").to_str().unwrap(), "linked/secret.txt"] {
        for op in ["show", "blame", "conflicts", "resolve"] {
            let (st, e) = t.post(&format!("/api/v1/cap/host.git/{op}"), &app, if op == "show" { json!({ "path": path, "index": true }) } else { json!({ "path": path }) }).await;
            assert!(matches!((st, code(&e)), (403, "forbidden") | (400, "invalid_input")), "{op} {path}: {st} {e}");
            assert!(!e.to_string().contains("not yours"), "{op} {path}: {e}");
        }
    }
    // A remote that is a folder outside is out of reach as well, for reading and for writing.
    for (args, ok) in [(&["remote", "add", "origin", outside.to_str().unwrap()][..], true), (&["config", "user.name", "T"][..], true), (&["config", "user.email", "t@example.com"][..], true), (&["add", "notes.txt"][..], true), (&["commit", "-qm", "first"][..], true)] {
        assert_eq!(std::process::Command::new("git").arg("-C").arg(&ws).args(args).status().unwrap().success(), ok, "{args:?}");
    }
    for op in ["fetch", "pushBranch"] {
        let (st, e) = t.post(&format!("/api/v1/cap/host.git/{op}"), &app, json!({})).await;
        assert_eq!((st, code(&e)), (403, "forbidden"), "{op}: {e}");
    }
    assert!(std::fs::read_dir(outside.join(".git/refs/heads")).unwrap().next().is_none(), "nothing was pushed outside the workspace");
    assert!(!outside.join(".git/COMMIT_EDITMSG").exists(), "nothing was committed outside the workspace");
    // Files are not this app's to read: the capability is not in its manifest, so no grant can exist for it.
    let (st, e) = t.post("/api/v1/cap/host.fs/read", &app, json!({ "path": outside.join("secret.txt") })).await;
    assert_eq!((st, code(&e)), (403, "capability_not_declared"), "{e}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dev_patches_require_the_installed_policy_and_exact_bytes() {
    use ed25519_dalek::{Signer, SigningKey};
    use sha2::{Digest, Sha256};
    let ordinary = start().await;
    assert_eq!(ordinary.post("/api/v1/dev/patch", &ordinary.shell, json!({})).await.0, 403);

    let t = start_with(true, |_| {}).await;
    let key = SigningKey::from_bytes(&[7; 32]);
    let id = "dev.test.edit";
    let mut m = manifest(id, "acme", json!([]), json!([]));
    m["devKeys"] = json!([hex::encode(key.verifying_key().to_bytes())]);
    let original = pkg(&t.pkgs, "original", m.clone());
    let pinned = json!({"source":{"kind":"file", "path":original, "sha256":"00".repeat(32)}});
    assert_eq!(t.install_raw(&original, pinned).await.0, 409);
    let installed = t.install(&original, &[]).await;
    let base = installed["sha256"].as_str().unwrap();
    let token = t.app_token(id).await;
    std::fs::write(t.pkgs.join("manifest.json"), m.to_string()).unwrap();
    assert_eq!(t.post("/api/v1/dev/link", &t.shell, json!({"path":t.pkgs})).await.0, 403);
    let build = t.pkgs.join("build.minipkg");
    let write = |manifest: &Value, body: &str| {
        zip_files(&build, &[("manifest.json", manifest.to_string().into_bytes()), ("ui/index.html", body.as_bytes().to_vec()),
            ("worker.js", b"export default {}".to_vec())], zip::CompressionMethod::Deflated);
        hex::encode(Sha256::digest(std::fs::read(&build).unwrap()))
    };
    let sign = |digest: &str| hex::encode(key.sign(mini_host::apps::dev_patch::payload(base, digest).as_bytes()).to_bytes());
    let digest = write(&m, "new");
    let mut req = json!({"path": build, "base": base});
    let route = "/api/v1/dev/patch";
    assert_eq!(t.post(route, &t.shell, req.clone()).await.0, 403);
    req["signature"] = json!(sign(&digest));
    assert_eq!(t.post(route, &token, req.clone()).await.0, 403);
    write(&m, "tampered");
    assert_eq!(t.post(route, &t.shell, req.clone()).await.0, 403);
    let mut changed = m.clone();
    changed["devKeys"] = json!(["*"]);
    req["signature"] = json!(sign(&write(&changed, "new")));
    assert_eq!(t.post(route, &t.shell, req.clone()).await.0, 400);
    req["signature"] = json!(sign(&write(&m, "new")));
    let (status, result) = t.post(route, &t.shell, req).await;
    assert_eq!(status, 200, "{result}");
    assert_eq!(hex::encode(Sha256::digest(std::fs::read(original).unwrap())), base);
    let (_, apps) = t.get("/api/v1/apps", &t.shell).await;
    let app = apps["__body"].as_array().unwrap().iter().find(|a| a["id"] == id).unwrap();
    assert_eq!(app["sha256"], digest);
    assert_eq!(app["source"], "dev");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn development_is_locked_by_default_and_only_the_installed_manifest_can_open_it() {
    let t = start_with(true, |_| {}).await;
    for (name, expected) in [("locked", 403), ("open", 200)] {
        let mut m = manifest(&format!("dev.test.{name}"), "acme", json!([]), json!([]));
        if name == "open" {
            m["devKeys"] = json!(["*"]);
        }
        let installed = t.install(&pkg(&t.pkgs, name, m.clone()), &[]).await;
        m["devKeys"] = json!(["*"]);
        let build = pkg(&t.pkgs, "edited", m);
        let route = "/api/v1/dev/patch";
        let wrong = json!({"path": build, "base": "00".repeat(32)});
        assert_eq!(t.post(route, &t.shell, wrong).await.0, 403);
        let request = json!({"path": build, "base": installed["sha256"]});
        let (status, result) = t.post(route, &t.shell, request).await;
        assert_eq!(status, expected, "{result}");
    }
}

/// Tabs go from one of the person's workspaces to another only by the person's hand, in Mini's window (`release::MINI_WINDOW_ONLY`,
/// docs/design/pages-across-workspaces.md): the shell may name another workspace, and everyone else is refused before any question.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn moving_tabs_between_workspaces_is_refused_to_everyone_but_the_person_in_mini() {
    let t = start().await;
    let action = |id: &str, side: &str| json!({ "id": id, "title": id, "sideEffect": side, "handler": "worker", "input": { "type": "object", "properties": {} } });
    let acts = json!([action("tabs.plain.v1", "local"), action("browser.tabs.receive.v1", "local"), action("browser.tabs.receive.undo.v1", "destructive")]);
    t.install(&pkg(&t.pkgs, "tabs", manifest("dev.test.tabs", "acme", acts, json!([]))), &[]).await;
    let (st, _) = t.put("/api/v1/settings", &t.shell, json!({ "agent.mode": "full" })).await;
    assert_eq!(st, 200);
    let (app, agent) = (t.app_token("dev.test.tabs").await, t.external_token("Guest").await);
    let body = |id: &str| json!({ "action": id, "input": {}, "context": { "workspace": "local:personal" }, "waitMs": 0 });
    for id in ["browser.tabs.receive.v1", "browser.tabs.receive.undo.v1"] {
        let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, body(id)).await;
        assert_eq!(st, 200, "{r}");
        for (who, token) in [("its own app", &app), ("the command line", &t.host.cli_token), ("a guest agent", &agent)] {
            // An app may not even name a workspace, so its own is asked: the refusal is the same one everywhere.
            let (st, r) = t.post("/api/v1/actions/invoke", token, json!({ "action": id, "input": {}, "waitMs": 0 })).await;
            assert_eq!(st, 403, "{who}: {r}");
            assert_eq!(r["error"]["detail"]["reason"], "mini_window_only", "{who}: {r}");
        }
    }
    // The refusal is about these actions only: the command line still runs an ordinary one as the person.
    let (st, r) = t.post("/api/v1/actions/invoke", &t.host.cli_token, body("tabs.plain.v1")).await;
    assert_eq!(st, 200, "{r}");
}

// ---------------------------------------------------------------- net.fetch: saved keys and own-network addresses

const SENT_KEY: &str = "sk_test_0123456789abcdef";

/// A server on 127.0.0.1 that answers with what it was sent, and what it saw.
fn echo_server() -> (u16, Arc<std::sync::Mutex<Vec<String>>>) {
    use std::io::Read;
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
    let log = seen.clone();
    std::thread::spawn(move || {
        for mut s in l.incoming().flatten() {
            let mut buf = Vec::new();
            let mut tmp = [0u8; 4096];
            while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                match s.read(&mut tmp) {
                    Ok(n) if n > 0 => buf.extend_from_slice(&tmp[..n]),
                    _ => break,
                }
            }
            log.lock().unwrap().push(String::from_utf8_lossy(&buf).into_owned());
            let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {}\r\n\r\n", buf.len()).as_bytes());
            let _ = s.write_all(&buf);
        }
    });
    (port, seen)
}

struct Sender {
    t: T,
    app: String,
    key: String,
    login: String,
    note: String,
    vault: mini_caps::vault::Vault,
}

/// An app that holds `grants` of `net.fetch` (loopback listed as `127.0.0.1`, everything else asked) and `vault`, and a
/// vault with a key, a login and a note.
async fn sender(grants: &[&str], ask_local: bool) -> Sender {
    let t = start().await;
    let mut net = json!({ "id": "net.fetch", "hosts": ["127.0.0.1", "*"], "reason": "Send requests" });
    if ask_local {
        net["askLocal"] = json!(true);
    }
    let fetch = json!([{ "id": "sender.fetch.v1", "title": "Send", "sideEffect": "none", "handler": "worker", "input": { "type": "object", "properties": { "request": { "type": "object" }, "actor": { "type": "object" } } } }]);
    let m = manifest("dev.test.sender", "test", fetch, json!([net, { "id": "vault", "reason": "Send saved keys" }]));
    t.install(&pkg(&t.pkgs, "sender", m), grants).await;
    let app = t.app_token("dev.test.sender").await;
    let vault = mini_caps::vault::Vault::open(&t._dir.path().join("profile")).unwrap();
    let add = |v: Value| vault.create(serde_json::from_value(v).unwrap()).unwrap().id;
    let key = add(json!({ "kind": "api_key", "name": "Stripe test", "provider": "stripe", "key": SENT_KEY }));
    let login = add(json!({ "kind": "login", "name": "Office", "site": "office.example", "username": "ava", "password": "hunter2-hunter2" }));
    let note = add(json!({ "kind": "note", "name": "Diary", "text": "private" }));
    Sender { t, app, key, login, note, vault }
}

impl Sender {
    fn start(&self, args: Value) -> tokio::task::JoinHandle<(u16, Value)> {
        tokio::spawn(call_h("POST", self.t.url("/api/v1/cap/net.fetch/request"), Some(self.app.clone()), Some(args), vec![]))
    }
    async fn fetch(&self, args: Value) -> (u16, Value) {
        self.start(args).await.unwrap()
    }
    fn bearer(&self, port: u16) -> Value {
        json!({ "url": format!("http://127.0.0.1:{port}/"), "attach": { "itemId": self.key, "as": "bearer" } })
    }
    /// Run `args`, answer the one card it raises, and return the card's request and the result.
    async fn answered(&self, args: Value, decision: &str) -> (Value, (u16, Value)) {
        let mut events = self.t.ws().await;
        let call = self.start(args);
        let ev = next_event(&mut events, |e| e["type"] == "request.created").await;
        self.t.decide(ev["request"]["id"].as_str().unwrap(), decision).await;
        (ev["request"].clone(), call.await.unwrap())
    }
    async fn cards(&self) -> usize {
        let (_, r) = self.t.get("/api/v1/requests", &self.t.shell).await;
        r["__body"].as_array().or(r["items"].as_array()).unwrap_or_else(|| panic!("{r}")).len()
    }
}

fn why(r: &Value) -> (&str, &str) {
    (r["error"]["code"].as_str().unwrap_or(""), r["error"]["detail"]["reason"].as_str().unwrap_or(""))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_saved_key_goes_only_where_the_person_said_and_never_to_the_app() {
    let s = sender(&["net.fetch", "vault"], false).await;
    let (port, seen) = echo_server();

    // The card names the key and the server, and holds nothing secret.
    let (req, (st, r)) = s.answered(s.bearer(port), "allow_once").await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(req["summary"], format!("dev.test.sender wants to send your saved key “Stripe test” to http://127.0.0.1:{port}"));
    assert_eq!((req["kind"].as_str(), req["action"].as_str(), req["risk"].as_str()), (Some("credential"), Some("cap:vault.send"), Some("high")));
    assert_eq!(req["detail"]["card"]["what"]["text"], "Send your saved key “Stripe test”");
    let offers: Vec<&str> = req["detail"]["card"]["offers"].as_array().unwrap().iter().map(|o| o["decision"].as_str().unwrap()).collect();
    assert_eq!(offers, ["deny", "allow_once", "allow_always"]);
    assert!(seen.lock().unwrap()[0].contains(&format!("Bearer {SENT_KEY}")), "the server got it");
    assert!(!r.to_string().contains(SENT_KEY) && r["body"].as_str().unwrap().contains("Bearer ••••••"), "the app did not: {r}");

    // Once is once; a no sends nothing.
    let (_, (st, r)) = s.answered(s.bearer(port), "deny").await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("request_denied")), "{r}");
    assert_eq!(seen.lock().unwrap().len(), 1);

    // Always covers this key and this server, and nothing else.
    let (req, (st, _)) = s.answered(s.bearer(port), "allow_always").await;
    assert_eq!(st, 200);
    assert_eq!(s.fetch(s.bearer(port)).await.0, 200, "not asked again");
    let asked = s.cards().await;
    let (other, seen_other) = echo_server();
    let (_, (st, _)) = s.answered(s.bearer(other), "deny").await;
    assert_eq!(st, 403, "another port is another server");
    let mut office = s.bearer(port);
    office["attach"] = json!({ "itemId": s.login, "as": "basic" });
    let (card, (st, _)) = s.answered(office, "deny").await;
    assert_eq!(st, 403, "another item is another question");
    assert_eq!(card["summary"], format!("dev.test.sender wants to send your saved password “Office” to http://127.0.0.1:{port}"));
    assert_eq!(card["detail"]["card"]["where"]["sub"], "Saved for office.example. The app never sees it");
    assert_eq!(s.cards().await, asked + 2);
    assert!(seen_other.lock().unwrap().is_empty());

    // It does not let the app list or fill saved items.
    let (_, (st, _)) = {
        let mut events = s.t.ws().await;
        let call = tokio::spawn(call_h("POST", s.t.url("/api/v1/cap/vault/list"), Some(s.app.clone()), Some(json!({})), vec![]));
        let ev = next_event(&mut events, |e| e["type"] == "request.created").await;
        assert_eq!(ev["request"]["action"], "cap:vault.list");
        s.t.decide(ev["request"]["id"].as_str().unwrap(), "deny").await;
        (ev, call.await.unwrap())
    };
    assert_eq!(st, 403);

    // The Trust ledger names it, with no end; striking it asks again.
    let (_, trust) = s.t.get("/api/v1/trust", &s.t.shell).await;
    let line = trust["lines"].as_array().unwrap_or_else(|| panic!("{trust}")).iter().find(|l| l["action"] == "cap:vault.send").unwrap_or_else(|| panic!("{trust}")).clone();
    assert_eq!((line["whereLabel"].as_str().unwrap(), &line["expiresAt"], line["endsWith"].as_str()), (format!("http://127.0.0.1:{port} (“Stripe test”)").as_str(), &Value::Null, Some("revoke")));
    assert_eq!(line["createdFrom"]["requestId"], req["id"]);
    let (_, grants) = s.t.get("/api/v1/grants?app=dev.test.sender", &s.t.shell).await;
    let grant = grants["__body"].as_array().unwrap().iter().find(|g| g["capability"] == "vault.send").unwrap().clone();
    let id = grant["id"].as_str().unwrap().to_string();
    assert_eq!(s.t.delete(&format!("/api/v1/grants/{id}"), &s.t.shell).await.0, 200);
    let (_, (st, _)) = s.answered(s.bearer(port), "deny").await;
    assert_eq!(st, 403, "asked again after it was taken back");

    // Nothing kept or logged holds the secret.
    for p in ["/api/v1/activity?limit=500", "/api/v1/requests", "/api/v1/grants", "/api/v1/trust"] {
        let (_, r) = s.t.get(p, &s.t.shell).await;
        assert!(!r.to_string().contains(SENT_KEY) && !r.to_string().contains("hunter2"), "{p}");
    }
    s.t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_saved_key_is_refused_without_a_card() {
    let s = sender(&["net.fetch", "vault"], false).await;
    let (port, seen) = echo_server();
    // Kinds that are never sent, ways that do not fit, items that are gone.
    for (attach, code) in [
        (json!({ "itemId": s.note, "as": "bearer" }), "invalid_input"),
        (json!({ "itemId": s.key, "as": "basic" }), "invalid_input"),
        (json!({ "itemId": "itm_gone", "as": "bearer" }), "not_found"),
    ] {
        let mut args = s.bearer(port);
        args["attach"] = attach;
        let (_, r) = s.fetch(args).await;
        assert_eq!(why(&r).0, code, "{r}");
    }
    let mut public = s.bearer(port);
    public["url"] = json!("http://8.8.8.8/");
    let (st, r) = s.fetch(public).await;
    assert_eq!((st, why(&r)), (403, ("forbidden", "insecure_send")), "{r}");

    // An agent, whichever way it comes: running the app's own call, or through an action the app's worker implements.
    let ext = s.t.external_token("Agent").await;
    let input = json!({ "request": s.bearer(port) });
    let (_, r) = s.t.post("/api/v1/actions/invoke", &ext, json!({ "action": "sender.fetch.v1", "input": input })).await;
    assert_eq!(why(&r), ("forbidden", "agent"), "{r}");
    let as_actor = async |actor: Actor, request: Value| s.t.post("/api/v1/actions/invoke", &s.t.shell, json!({ "action": "sender.fetch.v1", "input": { "request": request, "actor": actor } })).await.1;
    for app in ["dev.test.sender", "dev.mini.agent"] {
        for args in [s.bearer(port), json!({ "url": format!("http://127.0.0.1:{port}/"), "ownCertificate": true })] {
            let r = as_actor(Actor::Agent { run_id: "r1".into(), app_id: app.into() }, args).await;
            assert_eq!(why(&r), ("forbidden", "agent"), "{r}");
        }
    }
    // Another app, through this one's actions.
    let r = as_actor(Actor::App { app_id: "dev.test.other".into() }, s.bearer(port)).await;
    assert_eq!(why(&r), ("forbidden", "other_app"), "{r}");

    // A rule that blocks the vault for apps blocks this too.
    let (st, rule) = s.t.post("/api/v1/rules", &s.t.shell, json!({ "actorKind": "any", "actionPattern": "cap:vault.*", "decision": "deny" })).await;
    assert_eq!(st, 200, "{rule}");
    let (_, r) = s.fetch(s.bearer(port)).await;
    assert_eq!(why(&r).0, "denied_by_rule", "{r}");
    assert_eq!(s.t.delete(&format!("/api/v1/rules/{}", rule["id"].as_str().unwrap()), &s.t.shell).await.0, 200);

    // A locked vault says so.
    s.vault.set_passphrase(Some("correct horse battery")).unwrap();
    s.vault.lock();
    let (_, r) = s.fetch(s.bearer(port)).await;
    assert_eq!(why(&r), ("forbidden", "vault_locked"), "{r}");
    assert_eq!(s.cards().await, 0, "nobody was asked");
    assert!(seen.lock().unwrap().is_empty(), "nothing was sent");
    s.t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_saved_key_needs_both_grants_and_its_own_yes() {
    // The vault was not allowed at install.
    let s = sender(&["net.fetch"], false).await;
    let (port, seen) = echo_server();
    let (_, r) = s.fetch(s.bearer(port)).await;
    assert_eq!(why(&r).0, "capability_not_granted", "{r}");
    // `net.fetch` alone is no better.
    s.t.host.stop().await.unwrap();

    let s = sender(&["net.fetch", "vault"], false).await;
    // An "always" for the vault (list, fill) and an allow rule for everything in it: neither is a yes to sending a key.
    let grant = mini_contract::Grant {
        id: "gr_vault".into(), app_id: "dev.test.sender".into(), capability: "vault".into(), constraints: json!({}),
        scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None }, decision: RuleDecision::Allow,
        granted_by: mini_host::dispatch::GRANTED_BY_REQUEST.into(), created_at: now_ms(), expires_at: None,
    };
    mini_store::Store::open(&s.t._dir.path().join("profile").join("mini.db")).unwrap().grant_insert(&grant).unwrap();
    let (st, _) = s.t.post("/api/v1/rules", &s.t.shell, json!({ "actorKind": "any", "actionPattern": "cap:vault.*", "decision": "allow" })).await;
    assert_eq!(st, 200);
    let (st, _) = s.t.post("/api/v1/cap/vault/list", &s.app, json!({})).await;
    assert_eq!(st, 200, "listing is covered");
    let (req, (st, _)) = s.answered(s.bearer(port), "deny").await;
    assert_eq!((req["action"].as_str(), st), (Some("cap:vault.send"), 403));
    assert!(seen.lock().unwrap().is_empty());

    // A yes for a task, or from a phone for good, is refused; once from the phone is not offered as always.
    let mut events = s.t.ws().await;
    let call = s.start(s.bearer(port));
    let ev = next_event(&mut events, |e| e["type"] == "request.created").await;
    let decide = s.t.url(&format!("/api/v1/requests/{}/decide", ev["request"]["id"].as_str().unwrap()));
    for body in [json!({ "decision": "allow_task" }), json!({ "decision": "allow_always", "via": "phone" })] {
        let (st, r) = call_h("POST", decide.clone(), Some(s.t.shell.clone()), Some(body.clone()), vec![]).await;
        assert_eq!(st, 400, "{body}: {r}");
    }
    s.t.decide(ev["request"]["id"].as_str().unwrap(), "deny").await;
    assert_eq!(call.await.unwrap().0, 403);
    s.t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_own_network_address_is_asked_about_once_and_remembered() {
    let (port, seen) = echo_server();
    let url = format!("http://localhost:{port}/");
    // The app did not say it asks: refused, and nobody is asked.
    let s = sender(&["net.fetch", "vault"], false).await;
    let (_, r) = s.fetch(json!({ "url": url })).await;
    assert_eq!((why(&r).0, s.cards().await), ("forbidden", 0), "{r}");
    s.t.host.stop().await.unwrap();

    let s = sender(&["net.fetch", "vault"], true).await;
    // Never: a cloud's metadata address, and a certificate nobody vouches for on a public server.
    let (_, r) = s.fetch(json!({ "url": "http://169.254.169.254/latest/meta-data/" })).await;
    assert_eq!(why(&r), ("forbidden", "blocked_address"), "{r}");
    let (_, r) = s.fetch(json!({ "url": "https://8.8.8.8/", "ownCertificate": true })).await;
    assert_eq!(why(&r), ("forbidden", "own_certificate_public"), "{r}");
    // An agent is not asked for either.
    let ext = s.t.external_token("Agent").await;
    let (_, r) = s.t.post("/api/v1/actions/invoke", &ext, json!({ "action": "sender.fetch.v1", "input": { "request": { "url": url } } })).await;
    assert_eq!(why(&r).0, "forbidden", "{r}");
    assert_eq!(s.cards().await, 0);

    // A no answers everything that was waiting for it.
    let mut events = s.t.ws().await;
    let calls: Vec<_> = (0..5).map(|_| s.start(json!({ "url": url }))).collect();
    let ev = next_event(&mut events, |e| e["type"] == "request.created").await;
    assert_eq!(ev["request"]["summary"], format!("dev.test.sender wants to reach localhost:{port} on your own network"));
    assert_eq!((ev["request"]["kind"].as_str(), ev["request"]["action"].as_str()), (Some("capability"), Some("cap:net.fetch.local")));
    tokio::time::sleep(Duration::from_millis(400)).await;
    s.t.decide(ev["request"]["id"].as_str().unwrap(), "deny").await;
    for c in calls {
        let (st, r) = c.await.unwrap();
        assert_eq!((st, why(&r).0), (403, "request_denied"), "{r}");
    }
    assert_eq!(s.cards().await, 1, "one card for five requests");
    assert!(seen.lock().unwrap().is_empty());

    // A yes is kept for this app and this port, and survives an update of the app.
    let (_, (st, r)) = s.answered(json!({ "url": url }), "allow_always").await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(s.fetch(json!({ "url": url })).await.0, 200);
    let (other, _) = echo_server();
    let (_, (st, _)) = s.answered(json!({ "url": format!("http://localhost:{other}/") }), "deny").await;
    assert_eq!(st, 403);
    let net = json!({ "id": "net.fetch", "hosts": ["127.0.0.1", "*"], "askLocal": true, "reason": "Send requests" });
    let mut m = manifest("dev.test.sender", "test", json!([]), json!([net, { "id": "vault", "reason": "Send saved keys" }]));
    m["version"] = json!("1.1.0");
    s.t.install(&pkg(&s.t.pkgs, "sender2", m.clone()), &["net.fetch", "vault"]).await;
    let kept = async || s.t.get("/api/v1/grants?app=dev.test.sender", &s.t.shell).await.1["__body"].as_array().unwrap().iter().filter(|g| g["capability"] == "net.fetch.local").count();
    assert_eq!(kept().await, 1);
    // A version that no longer asks loses it.
    m["version"] = json!("1.2.0");
    m["capabilities"][1].as_object_mut().unwrap().remove("askLocal");
    s.t.install(&pkg(&s.t.pkgs, "sender3", m), &["net.fetch", "vault"]).await;
    assert_eq!(kept().await, 0);
    s.t.host.stop().await.unwrap();
}

/// An https server with a certificate it signed itself.
fn own_certificate_server() -> u16 {
    use rustls::pki_types::{pem::PemObject, CertificateDer, PrivateKeyDer};
    use std::io::{BufRead, BufReader};
    let dir = tempfile::tempdir().unwrap();
    let out = std::process::Command::new("openssl")
        .current_dir(dir.path())
        .args(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=on-prem", "-keyout", "key.pem", "-out", "cert.pem"])
        .output()
        .unwrap();
    assert!(out.status.success(), "openssl: {}", String::from_utf8_lossy(&out.stderr));
    let certs = vec![CertificateDer::from_pem_file(dir.path().join("cert.pem")).unwrap()];
    let key = PrivateKeyDer::from_pem_file(dir.path().join("key.pem")).unwrap();
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .unwrap();
    let config = Arc::new(config);
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for tcp in l.incoming().flatten() {
            let Ok(conn) = rustls::ServerConnection::new(config.clone()) else { continue };
            let mut tls = BufReader::new(rustls::StreamOwned::new(conn, tcp));
            let mut line = String::new();
            while tls.read_line(&mut line).is_ok_and(|n| n > 2) {
                line.clear();
            }
            // Kept open, so a later request could reuse the connection if the host allowed it.
            let _ = tls.get_mut().write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi");
            let _ = tls.get_mut().flush();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(5));
                drop(tls);
            });
        }
    });
    port
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_servers_own_certificate_is_accepted_only_when_asked_for() {
    let s = sender(&["net.fetch", "vault"], true).await;
    let port = own_certificate_server();
    let url = format!("https://127.0.0.1:{port}/");
    let (_, r) = s.fetch(json!({ "url": url })).await;
    assert_eq!(why(&r), ("upstream_error", "certificate"), "{r}");
    let (st, r) = s.fetch(json!({ "url": url, "ownCertificate": true })).await;
    assert_eq!((st, r["body"].as_str()), (200, Some("hi")), "{r}");
    // The unchecked connection is never lent to a request that did not ask for it.
    let (_, r) = s.fetch(json!({ "url": url })).await;
    assert_eq!(why(&r), ("upstream_error", "certificate"), "{r}");
    // An address that is not listed is asked about first.
    let (req, (st, r)) = s.answered(json!({ "url": format!("https://localhost:{port}/"), "ownCertificate": true }), "allow_once").await;
    assert_eq!((req["action"].as_str(), st), (Some("cap:net.fetch.local"), 200), "{r}");
    s.t.host.stop().await.unwrap();
}

/// `net.listen` opens a port, so only a view the person has open here may ask: with the permission, not from a worker or a
/// routine, not over Relay, and never an agent. The port goes with the view's stream, and with the app.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_answers_other_programs_only_from_an_open_view_and_only_as_long() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let (t, _, _, _) = platform_host().await;
    let caps = json!([{ "id": "net.listen", "reason": "Stands in for a server" }]);
    t.install(&tools_pkg(&t.pkgs), &[]).await;
    let (st, e) = t.post("/api/v1/cap/net.listen/serve", &t.app_token("dev.test.tools").await, json!({})).await;
    assert_eq!((st, code(&e)), (403, "capability_not_declared"), "{e}");
    t.install(&pkg(&t.pkgs, "asks", manifest("dev.test.asks", "test", json!([]), caps.clone())), &[]).await;
    let (st, e) = t.post("/api/v1/cap/net.listen/serve", &t.app_token("dev.test.asks").await, json!({})).await;
    assert_eq!((st, code(&e)), (403, "capability_not_granted"), "{e}");

    let id = "dev.test.stands";
    t.install(&pkg(&t.pkgs, "stands", manifest(id, "test", json!([]), caps)), &["net.listen"]).await;
    // The app's token with no view behind it, and a view opened in a remote session.
    let (_, bare) = t.post(&format!("/api/v1/apps/{id}/token"), &t.shell, json!({})).await;
    let (_, far) = t.post(&format!("/api/v1/apps/{id}/token"), &t.relay_session(), json!({ "instance": "remote" })).await;
    for (token, why) in [(&bare, "background"), (&far, "remote")] {
        for op in ["serve", "update", "stop"] {
            let (st, e) = t.post(&format!("/api/v1/cap/net.listen/{op}"), token["token"].as_str().unwrap(), json!({ "id": "x" })).await;
            assert_eq!((st, &e["error"]["detail"]["reason"]), (403, &json!(why)), "{op}: {e}");
        }
    }
    // An open view: its stream is the server's life.
    let token = t.app_token(id).await;
    let body = json!({ "answers": [{ "id": "a", "method": "GET", "path": ["a"], "body": "hello" }] }).to_string();
    let open = async || {
        let mut conn = tokio::net::TcpStream::connect(t.host.addr).await.unwrap();
        conn.write_all(format!("POST /api/v1/cap/net.listen/serve HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes()).await.unwrap();
        let (mut seen, mut buf) = (String::new(), [0u8; 4096]);
        while !seen.contains("listening") {
            let n = tokio::time::timeout(std::time::Duration::from_secs(10), conn.read(&mut buf)).await.expect("an answer").unwrap();
            assert!(n > 0, "{seen}");
            seen.push_str(&String::from_utf8_lossy(&buf[..n]));
        }
        let port: u16 = seen.split("\"port\":").nth(1).unwrap().split([',', '}']).next().unwrap().parse().unwrap();
        (conn, port)
    };
    let gone = async |port: u16| {
        for _ in 0..100 {
            if tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_err() { return true; }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        false
    };
    let (conn, port) = open().await;
    let mut call = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    call.write_all(format!("GET /a HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").as_bytes()).await.unwrap();
    let mut out = String::new();
    call.read_to_string(&mut out).await.unwrap();
    assert!(out.starts_with("HTTP/1.1 200 OK") && out.ends_with("hello"), "{out}");
    drop(conn);
    assert!(gone(port).await, "the view is gone and the port is not");

    let (_conn, port) = open().await;
    let (st, r) = t.delete(&format!("/api/v1/apps/{id}"), &t.shell).await;
    assert_eq!(st, 200, "{r}");
    assert!(gone(port).await, "the app is gone and the port is not");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- allowing a declined access later

const LATER: &str = "dev.test.later";
const LATER_GRANTS: &str = "/api/v1/apps/dev.test.later/grants";

fn later_pkg(dir: &Path) -> PathBuf {
    pkg(dir, "later", manifest(LATER, "test", json!([]), json!([
        { "id": "shell.launcher", "reason": "Adds commands" },
        { "id": "host.fs", "reason": "Reads your notes", "roots": ["${workspace}"], "mode": "r" },
        { "id": "schedule", "reason": "Reminds you" }
    ])))
}

impl T {
    /// A live token of another kind: the shell's own row with its kind, app and meta changed.
    fn token_like(&self, kind: mini_store::TokenKind, app: Option<&str>, meta: Value) -> String {
        use sha2::{Digest, Sha256};
        let hash = |token: &str| hex::encode(Sha256::digest(token.as_bytes()));
        let store = mini_store::Store::open(&self._dir.path().join("profile").join("mini.db")).unwrap();
        let token = new_id("fixture");
        let mut row = store.token_lookup(&hash(&self.shell)).unwrap().unwrap();
        (row.hash, row.kind, row.app_id, row.meta) = (hash(&token), kind, app.map(String::from), meta);
        row.expires_at = Some(now_ms() + 60_000);
        store.token_insert(&row).unwrap();
        token
    }
    async fn grants_of(&self, id: &str) -> Vec<Value> {
        let (st, r) = self.get(&format!("/api/v1/grants?app={id}"), &self.shell).await;
        assert_eq!(st, 200, "{r}");
        r["__body"].as_array().cloned().unwrap_or_default()
    }
}

/// What the person declined in the review can be allowed later, from the app's page: it is what the review would have
/// written, it counts at the next call with the token the app already has, and it is in Activity like a revoke.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_person_allows_a_declined_access_later_and_it_counts_at_once() {
    let t = start().await;
    t.install(&later_pkg(&t.pkgs), &["schedule"]).await;
    let app = t.app_token(LATER).await;
    let ask = || t.post("/api/v1/cap/shell.launcher/get", &app, json!({}));
    let (st, e) = ask().await;
    assert_eq!((st, code(&e)), (403, "capability_not_granted"), "{e}");
    assert_eq!(e["error"]["message"], "dev.test.later is not allowed to change the command bar. You can allow it on dev.test.later's page in the Library.");
    assert_eq!(e["error"]["detail"]["capability"], "shell.launcher", "the id is for programs");

    let (st, r) = t.post(LATER_GRANTS, &t.shell, json!({ "capability": "shell.launcher" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["grant"]["decision"].as_str(), r["grant"]["grantedBy"].as_str(), r["grant"]["capability"].as_str()), (Some("allow"), Some("user"), Some("shell.launcher")), "{r}");
    let (st, r) = ask().await;
    assert_eq!(st, 200, "the running app has it, with no restart: {r}");

    // The limits are the installed manifest's, and one decision stands in place of the refusal.
    let (st, _) = t.post(LATER_GRANTS, &t.shell, json!({ "capability": "host.fs" })).await;
    assert_eq!(st, 200);
    let rows = t.grants_of(LATER).await;
    assert_eq!(rows.len(), 3, "{rows:?}");
    let files = rows.iter().find(|g| g["capability"] == "host.fs").unwrap();
    assert_eq!((files["decision"].clone(), files["constraints"].clone()), (json!("allow"), json!({ "roots": ["${workspace}"], "mode": "r" })), "{files}");

    // Again changes nothing, and says nothing in Activity.
    let (st, r) = t.post(LATER_GRANTS, &t.shell, json!({ "capability": "shell.launcher" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.grants_of(LATER).await.len(), 3);

    // Revoked, it is refused in the same words; allowed again, it works again.
    let id = rows.iter().find(|g| g["capability"] == "shell.launcher").unwrap()["id"].as_str().unwrap().to_string();
    let (st, r) = t.delete(&format!("/api/v1/grants/{id}"), &t.shell).await;
    assert_eq!(st, 200, "{r}");
    let (st, e) = ask().await;
    assert_eq!((st, code(&e)), (403, "capability_not_granted"), "{e}");
    let (st, _) = t.post(LATER_GRANTS, &t.shell, json!({ "capability": "shell.launcher" })).await;
    assert_eq!(st, 200);
    assert_eq!(ask().await.0, 200);

    let (_, log) = t.get("/api/v1/activity?limit=200", &t.shell).await;
    let kinds: Vec<(&str, &str)> = log["__body"].as_array().unwrap().iter()
        .filter(|a| a["detail"]["capability"] == "shell.launcher")
        .map(|a| (a["kind"].as_str().unwrap(), a["actor"]["kind"].as_str().unwrap())).collect();
    let count = |k: &str| kinds.iter().filter(|x| **x == (k, "user")).count();
    assert_eq!((count("grant.allowed"), count("grant.revoked")), (2, 1), "{kinds:?}");
    t.host.stop().await.unwrap();
}

/// Only the person's window may allow: not the app itself, an agent run, an external agent, the command line (with or without
/// an agent's name) or a remote session that may only look.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn nobody_but_the_person_in_the_shell_can_allow_an_access() {
    use mini_store::TokenKind;
    let t = start().await;
    t.install(&later_pkg(&t.pkgs), &[]).await;
    t.install(&pkg(&t.pkgs, "helper", manifest("dev.test.helper", "test", json!([]), json!([{ "id": "actions.invoke", "as": "agent" }]))), &["actions.invoke"]).await;
    let body = json!({ "capability": "shell.launcher" });
    for (who, token) in [
        ("the app itself", t.app_token(LATER).await),
        ("another app that may act as an agent", t.app_token("dev.test.helper").await),
        ("an agent run of the app", t.token_like(TokenKind::AgentRun, Some(LATER), json!({ "runId": "run_1" }))),
        ("an external agent", t.external_token("Agent").await),
        ("the command line", t.host.cli_token.clone()),
        ("a view-only remote session", t.token_like(TokenKind::Shell, None, json!({ "relay": true, "relayScope": "read", "relaySession": "r", "relayEpoch": 0 }))),
    ] {
        let (st, e) = t.post(LATER_GRANTS, &token, body.clone()).await;
        assert_eq!((st, code(&e)), (403, "forbidden"), "{who}: {e}");
    }
    let named = vec![("x-mini-as-agent", "Agent".to_string())];
    let (st, e) = call_h("POST", t.url(LATER_GRANTS), Some(t.host.cli_token.clone()), Some(body.clone()), named).await;
    assert_eq!(st, 403, "{e}");
    let (st, _) = t.post(LATER_GRANTS, "nonsense", body).await;
    assert_eq!(st, 401);
    assert!(t.grants_of(LATER).await.iter().all(|g| g["decision"] == "deny"), "nothing was allowed");
    t.host.stop().await.unwrap();
}

/// The name of a capability is all the host takes: one the installed version does not declare is refused, and so is a body
/// that brings limits, a scope or a decision of its own.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_what_the_installed_version_asks_for_can_be_allowed_and_only_with_its_own_limits() {
    let t = start().await;
    t.install(&later_pkg(&t.pkgs), &[]).await;
    for cap in ["host.pty", "vault", "made.up", "topbar.alerts", "", "host.fs "] {
        let (st, e) = t.post(LATER_GRANTS, &t.shell, json!({ "capability": cap })).await;
        assert_eq!((st, code(&e)), (403, "capability_not_declared"), "{cap}: {e}");
    }
    for extra in [json!({ "constraints": { "roots": ["/"], "mode": "rw" } }), json!({ "scope": { "kind": "public" } }), json!({ "decision": "allow" }), json!({ "expiresAt": 1 })] {
        let mut body = json!({ "capability": "host.fs" });
        body.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        let (st, e) = t.post(LATER_GRANTS, &t.shell, body).await;
        assert_eq!((st, code(&e)), (400, "invalid_input"), "{extra}: {e}");
    }
    let (st, e) = t.post(LATER_GRANTS, &t.shell, json!({ "capability": "storage.kv" })).await;
    assert_eq!((st, code(&e)), (400, "invalid_input"), "nothing to decide about what every app has: {e}");
    let (st, e) = t.post("/api/v1/apps/dev.test.nothere/grants", &t.shell, json!({ "capability": "host.fs" })).await;
    assert_eq!((st, code(&e)), (404, "not_found"), "{e}");
    assert!(t.grants_of(LATER).await.iter().all(|g| g["decision"] == "deny"), "nothing was allowed");
    t.host.stop().await.unwrap();
}

/// The organisation's no wins over the person's yes: where its rule keeps apps from a capability, Allow is refused and says so.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_organisations_rule_wins_over_allow() {
    let t = start_with(false, |profile| {
        let s = mini_store::Store::open(&profile.join("mini.db")).unwrap();
        s.account_upsert(&mini_store::AccountRow {
            id: "acct1".into(),
            portal_url: "http://127.0.0.1:9".into(),
            user: json!({ "id": "u1", "email": "a@acme.test", "name": "A" }),
            me: json!({ "orgs": [{ "id": "org1", "name": "Acme", "workspaces": [{ "id": "w1", "name": "Eng", "projects": [] }] }] }),
            status: "online".into(),
            token_item: None,
            created_at: now_ms(),
            updated_at: now_ms(),
        })
        .unwrap();
        for (source, pattern) in [("org:org1", "cap:host.fs.*"), ("local", "cap:shell.launcher.*")] {
            s.rule_insert(&Rule {
                id: new_id("rule"), actor_kind: "any".into(), action_pattern: pattern.into(), r#where: "*".into(), decision: RuleDecision::Deny, scope: None,
                source: source.into(), created_at: now_ms(), expires_at: None, created_from: None, kind: None, risk: None, constraints: None,
            })
            .unwrap();
        }
    })
    .await;
    t.install(&later_pkg(&t.pkgs), &[]).await;
    let files = json!({ "capability": "host.fs" });
    let (st, r) = t.put("/api/v1/contexts/active", &t.shell, json!({ "account": "acct1", "org": "org1", "workspace": "acct1/w1" })).await;
    assert_eq!(st, 200, "{r}");
    let (st, e) = t.post(LATER_GRANTS, &t.shell, files.clone()).await;
    assert_eq!((st, code(&e), e["error"]["detail"]["reason"].as_str()), (403, "denied_by_rule", Some("org_policy")), "{e}");
    assert_eq!(e["error"]["message"], "Your organisation does not let apps use your files, so it can't be allowed here.");
    assert!(t.grants_of(LATER).await.iter().all(|g| g["decision"] == "deny"), "nothing was allowed");
    // A rule of the person's own is theirs: it does not stop their yes, and still decides each call it covers.
    let (st, r) = t.post(LATER_GRANTS, &t.shell, json!({ "capability": "shell.launcher" })).await;
    assert_eq!(st, 200, "{r}");
    t.host.stop().await.unwrap();
}

/// `host.fs` `db*` (CONTRACT § 3.12.1): an app with the files capability looks inside a database in the workspace folder. An
/// agent does not, whether it calls the app's action or runs the app itself; an app without the capability does not; and no
/// path, link or SQL leads out of the folder or into the file.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_database_is_read_by_its_app_only_and_never_by_an_agent_or_outside_the_folder() {
    let (t, without, ws, outside) = platform_host().await;
    for dir in [&ws, &outside] {
        let c = rusqlite::Connection::open(dir.join("shop.db")).unwrap();
        c.execute_batch("CREATE TABLE orders (id INTEGER PRIMARY KEY, note TEXT); INSERT INTO orders VALUES (1, 'private words')").unwrap();
    }
    let action = json!([{ "id": "reader.look.v1", "title": "Look", "sideEffect": "none", "handler": "worker", "input": { "type": "object", "properties": { "op": { "type": "string" }, "args": { "type": "object" }, "actor": { "type": "object" } } } }]);
    t.install(&pkg(&t.pkgs, "reader", manifest("dev.test.reader", "test", action, json!([{ "id": "host.fs", "roots": ["${workspace}"], "mode": "r", "reason": "Read files" }]))), &["host.fs"]).await;
    let app = t.app_token("dev.test.reader").await;
    let ops = ["dbTables", "dbRows", "dbCell", "dbQuery", "dbMark", "dbChanges", "dbUnmark"];
    let args = |path: &str| json!({ "path": path, "table": "orders", "sql": "SELECT * FROM orders", "key": { "row": "1" }, "column": "note", "markId": "dbm_0" });

    for op in ["dbTables", "dbRows", "dbCell", "dbQuery", "dbMark"] {
        let (st, r) = t.post(&format!("/api/v1/cap/host.fs/{op}"), &app, args("shop.db")).await;
        assert_eq!(st, 200, "{op}: {r}");
    }
    let before = std::fs::read(ws.join("shop.db")).unwrap();
    for op in ops {
        // Not declared, so no grant can exist.
        let (st, e) = t.post(&format!("/api/v1/cap/host.fs/{op}"), &without, args("shop.db")).await;
        assert_eq!((st, code(&e)), (403, "capability_not_declared"), "{op}: {e}");
    }
    for path in ["../outside/shop.db", outside.join("shop.db").to_str().unwrap(), "linked/shop.db"] {
        for op in ["dbTables", "dbRows", "dbCell", "dbQuery", "dbMark", "dbChanges"] {
            let (st, e) = t.post(&format!("/api/v1/cap/host.fs/{op}"), &app, args(path)).await;
            assert_eq!((st, code(&e)), (403, "forbidden"), "{op} {path}: {e}");
            assert!(!e.to_string().contains("private words"), "{op} {path}: {e}");
        }
    }
    for sql in ["DELETE FROM orders", "ATTACH 'made.db' AS m", "PRAGMA journal_mode = WAL", "VACUUM INTO 'made.db'", "SELECT load_extension('x')"] {
        let (_, e) = t.post("/api/v1/cap/host.fs/dbQuery", &app, json!({ "path": "shop.db", "sql": sql })).await;
        assert_eq!(why(&e), ("forbidden", "read_only"), "{sql}: {e}");
    }

    // An agent, whichever way it comes: a connected one that runs the app's action, and a run of Mini's own.
    let ext = t.external_token("Agent").await;
    for op in ops {
        let input = json!({ "op": op, "args": args("shop.db") });
        let (_, e) = t.post("/api/v1/actions/invoke", &ext, json!({ "action": "reader.look.v1", "input": input })).await;
        assert_eq!(why(&e), ("forbidden", "agent"), "{op}: {e}");
        for runs in ["dev.test.reader", "dev.mini.agent"] {
            let mut input = input.clone();
            input["actor"] = serde_json::to_value(Actor::Agent { run_id: "r1".into(), app_id: runs.into() }).unwrap();
            let (_, e) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": "reader.look.v1", "input": input })).await;
            assert_eq!(why(&e), ("forbidden", "agent"), "{op} as {runs}: {e}");
            assert!(!e.to_string().contains("private words"), "{e}");
        }
        // Its own token opens no capability at all.
        let (st, _) = t.post(&format!("/api/v1/cap/host.fs/{op}"), &ext, args("shop.db")).await;
        assert!(matches!(st, 401 | 403), "{op}: {st}");
    }
    assert_eq!(std::fs::read(ws.join("shop.db")).unwrap(), before);
    assert!(!ws.join("made.db").exists() && !ws.join("shop.db-wal").exists() && !ws.join("shop.db-journal").exists());
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn app_source_is_shell_only_and_rejects_symlinks() {
    let t = start().await;
    let source = json!({
        "format": "mini.builder.source",
        "version": 1,
        "appId": "com.acme.standup",
        "appVersion": "1.0.0",
        "name": "Team Standup",
        "about": "Daily notes",
        "header": { "name": "Team Standup", "description": "Daily notes", "icon": "check", "permissions": ["storage.kv"] },
        "html": "<!doctype html><html><body><h1>Standup</h1></body></html>"
    });
    let with_src = t.pkgs.join("standup.minipkg");
    zip_files(
        &with_src,
        &[
            ("manifest.json", manifest("com.acme.standup", "acme", json!([]), json!([])).to_string().into_bytes()),
            ("ui/tour.js", b"window.__mbTour={}".to_vec()),
            ("ui/index.html", br#"<script>boot((host),{"kv":true,"notify":false,"team":"k3y9k3y9"});</script><p>,{"kv":true,"notify":true,"team":"other"}</p>"#.to_vec()),
            ("worker.js", b"export default {}".to_vec()),
            ("builder-source.json", source.to_string().into_bytes()),
        ],
        zip::CompressionMethod::Deflated,
    );
    let plain_pkg = pkg(&t.pkgs, "plain", manifest("dev.test.plain", "test", json!([]), json!([])));

    let installed = t.install(&with_src, &["storage.kv"]).await;
    assert_eq!(installed["customisable"], json!(true), "customisable flag set on install response");
    let plain = t.install(&plain_pkg, &["storage.kv"]).await;
    assert!(plain.get("customisable").is_none(), "apps without builder-source.json omit customisable");

    // GET /api/v1/apps exposes customisable only for packages bundling builder-source.json.
    let (st, list) = t.get("/api/v1/apps", &t.shell).await;
    assert_eq!(st, 200, "{list}");
    let rows = list["__body"].as_array().unwrap();
    let row = rows.iter().find(|a| a["id"] == "com.acme.standup").unwrap();
    assert_eq!(row["customisable"], json!(true));
    assert_eq!(row["tour"], json!(true), "a made app says it has a tour");
    let plain_row = rows.iter().find(|a| a["id"] == "dev.test.plain").unwrap();
    assert!(plain_row.get("customisable").is_none());
    assert!(plain_row.get("tour").is_none());

    // Shell reads editable source cleanly; apps without it answer 404.
    let (st, got) = t.get("/api/v1/apps/com.acme.standup/source", &t.shell).await;
    assert_eq!(st, 200, "{got}");
    assert_eq!(got["source"]["html"], source["html"]);
    // With what its shared records are kept under, for whoever goes on with the app.
    assert_eq!(got["teamKey"], "k3y9k3y9");
    let (st, miss) = t.get("/api/v1/apps/dev.test.plain/source", &t.shell).await;
    assert_eq!(st, 404, "{miss}");

    // Refusal tests: app tokens (both own and another app), external MCP agents, and unauthenticated callers are denied.
    let own_app = t.app_token("com.acme.standup").await;
    let other_app = t.app_token("dev.test.plain").await;
    let ext = t.external_token("ExternalAgent").await;
    for (label, tok) in [("own_app", Some(own_app)), ("other_app", Some(other_app)), ("external", Some(ext)), ("anon", None)] {
        let (st, e) = call_h("GET", t.url("/api/v1/apps/com.acme.standup/source"), tok, None, vec![]).await;
        assert!(matches!(st, 401 | 403), "{label} must be refused: {st} {e}");
        assert!(!e.to_string().contains("<h1>Standup</h1>"), "{label} leaked source: {e}");
    }

    // Nor may they have Mini fetch one that is only listed.
    let own_app = t.app_token("com.acme.standup").await;
    let ext = t.external_token("ExternalAgent").await;
    for (label, tok) in [("own_app", own_app.as_str()), ("external", ext.as_str())] {
        let (st, e) = t.post("/api/v1/packages/source", tok, json!({ "account": "acc", "packageId": "com.acme.standup", "version": "1.0.0" })).await;
        assert!(matches!(st, 401 | 403), "{label} must be refused: {st} {e}");
    }

    // Static app asset route never serves builder-source.json directly.
    let (st, asset) = call_h("GET", t.url("/apps/com.acme.standup/1.0.0/builder-source.json"), None, None, vec![]).await;
    assert!(matches!(st, 403 | 404), "builder-source.json must not be served as a static asset: {st} {asset}");

    // Symlink replacement in the unpacked app directory must be refused (never follows outside files).
    #[cfg(unix)]
    {
        let secret = t._dir.path().join("outside-secret.json");
        std::fs::write(&secret, source.to_string()).unwrap();
        let pkg_root = t._dir.path().join("profile").join("packages").join("com.acme.standup");
        let src_path = std::fs::read_dir(&pkg_root)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.path().join("builder-source.json"))
            .find(|p| p.exists())
            .expect("unpacked builder-source.json should exist");
        std::fs::remove_file(&src_path).unwrap();
        std::os::unix::fs::symlink(&secret, &src_path).unwrap();
        let (st, e) = t.get("/api/v1/apps/com.acme.standup/source", &t.shell).await;
        assert_eq!(st, 403, "symlink must be refused: {e}");
    }

    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn skills_personal_is_shell_only_local_only_and_never_leaks_body() {
    let t = start_with(false, |profile| {
        let s = mini_store::Store::open(&profile.join("mini.db")).unwrap();
        s.account_upsert(&mini_store::AccountRow {
            id: "acct_team".into(),
            portal_url: "https://portal.example".into(),
            user: json!({ "id": "u_1", "email": "a@example.com", "name": "A" }),
            me: json!({ "orgs": [{ "id": "org_acme", "name": "Acme", "role": "member", "workspaces": [
                { "id": "ws_team", "name": "Engineering", "role": "member", "projects": [] }
            ] }] }),
            status: "online".into(),
            token_item: None,
            created_at: now_ms(),
            updated_at: now_ms(),
        })
        .unwrap();
    })
    .await;
    // Switch active context to the org workspace: shell-mediated copy must still save into Personal,
    // while apps, agent runs, CLI, external agents, and remote/relay sessions are all refused.
    let (st, _) = t
        .put(
            "/api/v1/contexts/active",
            &t.shell,
            json!({ "account": "acct_team", "org": "org_acme", "workspace": "acct_team/ws_team" }),
        )
        .await;
    assert_eq!(st, 200);

    let payload = json!({
        "name": "release-notes",
        "description": "SecretDescriptionMarker for release notes",
        "body": "1. SecretBodyMarker gather changes.\n2. Write summary."
    });

    // Refusal tests: app token, agent run token, external MCP token, CLI token, anonymous, and remote/relay shell session.
    let app_pkg = pkg(&t.pkgs, "plain_skill_caller", manifest("dev.test.caller", "test", json!([]), json!([])));
    t.install(&app_pkg, &[]).await;
    let app_tok = t.app_token("dev.test.caller").await;
    let run_tok = t.token_like(mini_store::TokenKind::AgentRun, Some("dev.mini.agent"), json!({ "runId": "r1" }));
    let cli_tok = t.token_like(mini_store::TokenKind::Cli, None, json!({}));
    let ext_tok = t.external_token("ExternalAgent").await;
    let relay_shell = t.token_like(
        mini_store::TokenKind::Shell,
        None,
        json!({ "relay": true, "relayScope": "full", "relaySession": "sess_remote", "relayEpoch": 0 }),
    );
    for (label, tok) in [
        ("app", Some(app_tok)),
        ("agent_run", Some(run_tok)),
        ("cli", Some(cli_tok)),
        ("external", Some(ext_tok)),
        ("anon", None),
    ] {
        let (st, e) = call_h("POST", t.url("/api/v1/skills/personal"), tok, Some(payload.clone()), vec![]).await;
        assert!(matches!(st, 401 | 403), "{label} must be refused: {st} {e}");
    }
    let (st, e) = t.post("/api/v1/skills/personal", &relay_shell, payload.clone()).await;
    assert_eq!(st, 403, "relay shell must be refused: {e}");
    assert_eq!(e["error"]["detail"]["reason"].as_str(), Some("remote_session"), "{e}");
    assert!(!t._dir.path().join("profile/skills").exists(), "nothing written by refused callers");

    // Local shell succeeds even while active context is an org workspace.
    let (st, saved) = t.post("/api/v1/skills/personal", &t.shell, payload.clone()).await;
    assert_eq!(st, 200, "{saved}");
    assert_eq!(saved["id"], "profile:release-notes");
    assert_eq!(saved["name"], "release-notes");
    assert_eq!(saved["source"], "profile");
    let skill_md = std::fs::read_to_string(t._dir.path().join("profile/skills/release-notes/SKILL.md")).unwrap();
    assert!(skill_md.contains("SecretBodyMarker"));

    // Duplicate name is refused with 409 conflict (never overwrites).
    let (st, dup) = t.post("/api/v1/skills/personal", &t.shell, payload.clone()).await;
    assert_eq!(st, 409, "{dup}");
    assert_eq!(dup["error"]["detail"]["reason"].as_str(), Some("name_taken"), "{dup}");

    // Bad input is refused with 400.
    let (st, bad) = t
        .post("/api/v1/skills/personal", &t.shell, json!({ "name": "../escape", "description": "desc", "body": "steps" }))
        .await;
    assert_eq!(st, 400, "{bad}");

    // Activity log records the copy without ever storing description or body.
    let (st, log) = t.get("/api/v1/activity?limit=50", &t.shell).await;
    assert_eq!(st, 200, "{log}");
    let serialized = serde_json::to_string(&log).unwrap();
    assert!(serialized.contains("skills.personal.save"), "copy should be logged: {serialized}");
    assert!(!serialized.contains("SecretDescriptionMarker"), "description must never appear in activity log");
    assert!(!serialized.contains("SecretBodyMarker"), "body must never appear in activity log");

    t.host.stop().await.unwrap();
}
