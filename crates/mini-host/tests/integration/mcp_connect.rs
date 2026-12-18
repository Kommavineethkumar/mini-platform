//! The "connect" action of an MCP server that is set up but not started (inline-tool-connect), on a real host
//! (port 0) with the fake stdio server: only a caller that asks for it lists it, the person is asked once in plain
//! words with the exact command, allowing starts the server and the next listing has its real tools, and a refusal
//! starts nothing.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

struct NoWorker;
impl WorkerExecutor for NoWorker {
    fn run(
        &self,
        _a: InstalledApp,
        _x: String,
        _i: Value,
        _actor: Actor,
        _c: Context,
        _t: Option<String>,
        _e: Arc<dyn HostEnv>,
    ) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({})) })
    }
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    let body_bytes = serde_json::to_vec(&body.clone().unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder()
                .http_status_as_error(false)
                .timeout_global(Some(Duration::from_secs(60)))
                .build()
                .into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                "DELETE" => a.delete(&url).header("Authorization", &token).call(),
                "PUT" => a
                    .put(&url)
                    .header("Authorization", &token)
                    .header("Content-Type", "application/json")
                    .send(body_bytes.clone()),
                _ => a
                    .post(&url)
                    .header("Authorization", &token)
                    .header("Content-Type", "application/json")
                    .send(body_bytes.clone()),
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
        (
            status,
            serde_json::from_str(&text).unwrap_or(Value::String(text)),
        )
    })
    .await
    .unwrap()
}

fn pkg(dir: &Path, id: &str, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("worker.js", "export default {};".into()),
        (
            "icon.svg",
            "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into(),
        ),
    ] {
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
            .ui_dir(None)
            .worker(Arc::new(NoWorker))
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        T {
            shell: host.shell_token.clone(),
            host,
            dir,
        }
    }
    async fn go(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), tok, body).await
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        self.go(m, p, &self.shell, body).await
    }
    async fn cap(&self, tok: &str, op: &str, body: Value) -> (u16, Value) {
        self.go(
            "POST",
            &format!("/api/v1/cap/actions.invoke/{op}"),
            tok,
            Some(body),
        )
        .await
    }
    async fn agent(&self) -> String {
        let manifest = json!({
            "schema": "mini.app/v1", "id": "dev.test.agent", "name": "Agent", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
            "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "capabilities": [{"id": "actions.invoke", "as": "agent", "reason": "Run tasks"}]
        });
        let path = pkg(&self.dir.path().join("pkgs"), "dev.test.agent", &manifest);
        let (st, r) = self
            .sh(
                "POST",
                "/api/v1/apps/install",
                Some(json!({ "source": { "kind": "file", "path": path } })),
            )
            .await;
        assert_eq!(st, 200, "{r}");
        if r["status"] != "installed" {
            let (st, r) = self
                .sh(
                    "POST",
                    "/api/v1/apps/install/confirm",
                    Some(json!({ "reviewId": r["review"]["id"], "grants": ["actions.invoke"] })),
                )
                .await;
            assert_eq!(st, 200, "{r}");
        }
        let (_, tok) = self
            .sh(
                "POST",
                "/api/v1/apps/dev.test.agent/token",
                Some(json!({ "instance": "i1" })),
            )
            .await;
        tok["token"].as_str().unwrap().to_string()
    }
    /// The action ids a `list` call returns.
    async fn listed(&self, agent: &str, args: Value) -> Vec<String> {
        let (st, r) = self.cap(agent, "list", args).await;
        assert_eq!(st, 200, "{r}");
        let actions = r["actions"]
            .as_array()
            .or_else(|| r["output"]["actions"].as_array())
            .unwrap_or_else(|| panic!("no actions in {r}"));
        actions
            .iter()
            .map(|a| {
                a["def"]["id"]
                    .as_str()
                    .or_else(|| a["id"].as_str())
                    .unwrap_or_default()
                    .to_string()
            })
            .collect()
    }
}

fn fixture() -> String {
    let p =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tools/fixtures/mcp/fake_mcp_server.py");
    p.canonicalize().unwrap().to_string_lossy().to_string()
}

fn pending(r: &Value) -> bool {
    r["status"] == "pending"
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_server_that_is_set_up_but_not_started_can_be_connected_by_asking_once() {
    let t = T::start().await;
    let agent = t.agent().await;
    let pidfile = t.dir.path().join("server.pid");
    let (st, s) = t
        .sh(
            "PUT",
            "/api/v1/mcp/servers/fake",
            Some(json!({"command": "python3", "args": [fixture(), "--pidfile", pidfile]})),
        )
        .await;
    assert_eq!(st, 200, "{s}");
    assert_eq!(s["status"], "needs_consent", "{s}");
    let connect = "mcp.fake.mini_connect";

    // Only a caller that asks for it sees the connect action; the default listing never has it.
    let plain = t.listed(&agent, json!({})).await;
    assert!(!plain.iter().any(|a| a == connect), "{plain:?}");
    let with = t.listed(&agent, json!({"connect": true})).await;
    assert!(with.iter().any(|a| a == connect), "{with:?}");
    assert!(
        !with.iter().any(|a| a == "mcp.fake.echo"),
        "tools are not listed before the server starts"
    );
    let (_, all) = t.cap(&agent, "list", json!({"connect": true})).await;
    let entry = all["actions"]
        .as_array()
        .or_else(|| all["output"]["actions"].as_array())
        .unwrap_or_else(|| panic!("no actions in {all}"))
        .iter()
        .find(|a| a["def"]["id"] == connect || a["id"] == connect)
        .unwrap_or_else(|| panic!("no entry in {all}"))
        .clone();
    let def = entry.get("def").unwrap_or(&entry);
    assert_eq!(def["sideEffect"], "none", "{entry}");
    assert_eq!(def["title"], "Connect the fake tool");
    // The shell's own listing (the palette, rules) has no connect action either.
    let (st, listed) = t.sh("GET", "/api/v1/actions", None).await;
    assert_eq!(st, 200);
    assert!(!listed.to_string().contains("mini_connect"), "{listed}");

    // Asking raises one consent request in plain words and starts nothing.
    let (_, r) = t
        .cap(
            &agent,
            "invoke",
            json!({"action": connect, "input": {}, "task": "run_1"}),
        )
        .await;
    assert!(pending(&r), "{r}");
    assert!(!pidfile.exists(), "nothing starts before the person agrees");
    let id = r["request"].as_str().unwrap().to_string();
    let (_, req) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
    let summary = req["summary"].as_str().unwrap();
    assert!(
        summary.starts_with("Agent") && summary.ends_with(" wants to start the fake tool"),
        "{req}"
    );
    assert!(
        !req.to_string().contains("MCP server"),
        "no codename words: {req}"
    );
    let explanation = req["detail"]["explanation"].as_str().unwrap();
    assert!(
        explanation.starts_with("Mini will run python3 "),
        "{explanation}"
    );
    assert_eq!(req["detail"]["command"], "python3");
    let (_, again) = t
        .cap(
            &agent,
            "invoke",
            json!({"action": connect, "input": {}, "task": "run_1"}),
        )
        .await;
    assert_eq!(
        again["request"], req["id"],
        "asking again does not stack a second request"
    );

    // Allowing starts the server; the next call reports the tools and the next listing has them.
    let (st, d) = t
        .sh(
            "POST",
            &format!("/api/v1/requests/{id}/decide"),
            Some(json!({"decision": "allow_once"})),
        )
        .await;
    assert_eq!(st, 200, "{d}");
    let (st, ok) = t
        .cap(
            &agent,
            "invoke",
            json!({"action": connect, "input": {}, "task": "run_1"}),
        )
        .await;
    assert_eq!(st, 200, "{ok}");
    assert_eq!(ok["status"], "ok", "{ok}");
    let text = ok["output"]["text"].as_str().unwrap();
    assert!(
        text.starts_with("Connected the fake tool. ") && text.ends_with(" tools are ready."),
        "{text}"
    );
    assert_eq!(ok["output"]["isError"], false);
    assert!(
        ok["output"].get("untrusted").is_none(),
        "nothing in it comes from the server: {ok}"
    );
    assert!(
        !text.contains("echo"),
        "tool names are read from the listing, not echoed"
    );
    assert!(pidfile.exists(), "the server is running");
    let after = t.listed(&agent, json!({"connect": true})).await;
    assert!(after.iter().any(|a| a == "mcp.fake.echo"), "{after:?}");
    assert!(
        !after.iter().any(|a| a == connect),
        "a started server no longer offers connect: {after:?}"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn refusing_starts_nothing_and_a_turned_off_server_has_no_connect_action() {
    let t = T::start().await;
    let agent = t.agent().await;
    let pidfile = t.dir.path().join("server.pid");
    let (st, _) = t
        .sh(
            "PUT",
            "/api/v1/mcp/servers/fake",
            Some(json!({"command": "python3", "args": [fixture(), "--pidfile", pidfile]})),
        )
        .await;
    assert_eq!(st, 200);
    let (st, _) = t
        .sh(
            "PUT",
            "/api/v1/mcp/servers/off",
            Some(json!({"command": "python3", "args": [fixture()], "disabled": true})),
        )
        .await;
    assert_eq!(st, 200);
    let with = t.listed(&agent, json!({"connect": true})).await;
    assert!(
        with.iter().any(|a| a == "mcp.fake.mini_connect"),
        "{with:?}"
    );
    assert!(
        !with.iter().any(|a| a.starts_with("mcp.off.")),
        "a turned-off server is not offered: {with:?}"
    );

    let (_, r) = t
        .cap(
            &agent,
            "invoke",
            json!({"action": "mcp.fake.mini_connect", "input": {}, "task": "run_1"}),
        )
        .await;
    let id = r["request"].as_str().unwrap().to_string();
    let (st, _) = t
        .sh(
            "POST",
            &format!("/api/v1/requests/{id}/decide"),
            Some(json!({"decision": "deny"})),
        )
        .await;
    assert_eq!(st, 200);
    let (_, settled) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
    assert_eq!(settled["status"], "denied", "{settled}");
    assert!(!pidfile.exists(), "nothing was started");
    // A no is not a standing answer: asking again is a new question, and still nothing runs.
    let (_, again) = t
        .cap(
            &agent,
            "invoke",
            json!({"action": "mcp.fake.mini_connect", "input": {}, "task": "run_1"}),
        )
        .await;
    assert!(pending(&again), "{again}");
    assert_ne!(again["request"].as_str().unwrap(), id);
    assert!(!pidfile.exists(), "nothing was started");
    let still = t.listed(&agent, json!({"connect": true})).await;
    assert!(
        still.iter().any(|a| a == "mcp.fake.mini_connect"),
        "still offered: {still:?}"
    );
}
