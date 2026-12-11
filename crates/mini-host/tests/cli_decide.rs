//! Deciding a request from the command line (`mini approve`, `mini deny`), on a real host (port 0).
//!
//! The CLI token speaks for the person, or for an external agent when the call names one (`x-mini-as-agent`). Deciding is the
//! person's act, so the host refuses a decision that carries an agent identity, on every route that decides, whoever raised
//! the request. The person on the command line may allow once an action another program asked for, or say no. A longer yes,
//! and a yes to anything else, stays in Mini's window.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

struct Ok200;
impl WorkerExecutor for Ok200 {
    fn run(&self, _a: InstalledApp, action: String, input: Value, _actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({ "ran": action, "input": input })) })
    }
}

const AGENT: &str = "Demo";

/// One call. `agent` names the external agent the call is made as (the `x-mini-as-agent` header).
async fn call(method: &str, url: String, token: &str, agent: Option<&str>, body: Option<Value>) -> (u16, Value) {
    let (method, token, agent) = (method.to_string(), format!("Bearer {token}"), agent.map(String::from));
    let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = if method == "GET" {
            let mut b = a.get(&url).header("Authorization", &token);
            if let Some(name) = &agent {
                b = b.header("x-mini-as-agent", name);
            }
            b.call()
        } else {
            let b = if method == "PUT" { a.put(&url) } else { a.post(&url) };
            let mut b = b.header("Authorization", &token).header("Content-Type", "application/json");
            if let Some(name) = &agent {
                b = b.header("x-mini-as-agent", name);
            }
            b.send(body_bytes)
        }
        .unwrap_or_else(|e| panic!("call {method} {url}: {e}"));
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

fn pkg(dir: &Path, id: &str, manifest: &Value) -> std::path::PathBuf {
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

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    cli: String,
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Ok200)).build().unwrap().serve().await.unwrap();
        let t = T { shell: host.shell_token.clone(), cli: host.cli_token.clone(), host, _dir: dir };
        let s = json!({ "type": "string" });
        let action = |id: &str, side: &str| json!({ "id": id, "title": id, "sideEffect": side, "handler": "worker", "input": { "type": "object", "properties": { "path": s, "text": s } } });
        let manifest = json!({
            "schema": "mini.app/v1", "id": "dev.test.work", "name": "Work", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
            "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "actions": [action("work.edit.v1", "local"), action("work.purge.v1", "destructive")],
            "capabilities": []
        });
        let path = pkg(t._dir.path(), "dev.test.work", &manifest);
        let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] != "installed" {
            let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": [] }))).await;
            assert_eq!(st, 200, "{r}");
        }
        let (st, r) = call("PUT", t.url("/api/v1/settings"), &t.shell, None, Some(json!({ "agent.mode": "ask" }))).await;
        assert_eq!(st, 200, "{r}");
        t
    }
    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.host.url())
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        call(m, self.url(p), &self.shell, None, body).await
    }
    /// The command line run by the person: the CLI token, no agent named.
    async fn person(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        call(m, self.url(p), &self.cli, None, body).await
    }
    /// The command line run as the external agent `AGENT`: the same token, with the header.
    async fn agent(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        call(m, self.url(p), &self.cli, Some(AGENT), body).await
    }
    async fn invoke_as_agent(&self, action: &str, input: Value) -> Value {
        let (st, r) = self.agent("POST", "/api/v1/actions/invoke", Some(json!({ "action": action, "input": input, "waitMs": 0 }))).await;
        assert!(st == 200 || st == 202, "{st} {r}");
        r
    }
    /// The agent calls `action` and is asked: returns the request id.
    async fn asked(&self, action: &str, input: Value) -> String {
        let r = self.invoke_as_agent(action, input.clone()).await;
        assert_eq!(r["status"], "pending", "{action} {input} should ask: {r}");
        r["request"].as_str().unwrap().to_string()
    }
    async fn status(&self, id: &str) -> String {
        let (st, r) = self.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
        assert_eq!(st, 200, "{r}");
        r["status"].as_str().unwrap().to_string()
    }
}

fn reason(r: &Value) -> Option<&str> {
    r["error"]["detail"]["reason"].as_str()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_person_on_the_command_line_allows_once_or_denies_an_agents_action() {
    let t = T::start().await;
    let input = json!({ "path": "/notes/a.md", "text": "one" });
    let id = t.asked("work.edit.v1", input.clone()).await;

    // The request is the agent's: it carries the name the call gave, in the record and in the activity.
    let (st, r) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["actor"]["kind"].as_str(), r["actor"]["name"].as_str()), (Some("external"), Some(AGENT)), "{r}");

    let (st, r) = t.person("POST", &format!("/api/v1/requests/{id}/decide"), Some(json!({ "decision": "allow_once" }))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["status"].as_str(), r["decision"].as_str(), r["detail"]["decidedVia"].as_str()), (Some("allowed"), Some("allow_once"), Some("cli")), "{r}");

    // The yes covers that one call: the agent runs the same command again and it runs, as the agent.
    let r = t.invoke_as_agent("work.edit.v1", input.clone()).await;
    assert_eq!((r["status"].as_str(), r["output"]["ran"].as_str()), (Some("ok"), Some("work.edit.v1")), "{r}");
    let (st, activity) = t.sh("GET", "/api/v1/activity?limit=50", None).await;
    assert_eq!(st, 200, "{activity}");
    let ran = activity.as_array().or_else(|| activity["items"].as_array()).expect("activity list").iter().find(|e| e["actor"]["kind"] == "external" && e.to_string().contains("work.edit.v1"));
    assert_eq!(ran.map(|e| e["actor"]["name"].as_str()), Some(Some(AGENT)), "the run is the agent's in the activity: {activity}");
    // Once: a third call asks again.
    let r = t.invoke_as_agent("work.edit.v1", input).await;
    assert_eq!(r["status"], "pending", "{r}");

    // Don't allow works at any risk, and the surface is the command line whatever the body claims.
    let id = t.asked("work.purge.v1", json!({ "path": "/notes/b.md" })).await;
    let (st, r) = t.person("POST", &format!("/api/v1/requests/{id}/decide"), Some(json!({ "decision": "deny", "via": "menubar", "note": "not today" }))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["status"].as_str(), r["detail"]["decidedVia"].as_str()), (Some("denied"), Some("cli")), "{r}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_identity_cannot_approve_or_deny_any_request() {
    let t = T::start().await;
    let own = t.asked("work.edit.v1", json!({ "path": "/notes/a.md", "text": "mine" })).await;
    // A request another agent raised: the same token under another name.
    let (st, r) = call("POST", t.url("/api/v1/actions/invoke"), &t.cli, Some("Other"), Some(json!({ "action": "work.edit.v1", "input": { "path": "/notes/o.md" }, "waitMs": 0 }))).await;
    assert_eq!((st, r["status"].as_str()), (202, Some("pending")), "{r}");
    let others = r["request"].as_str().unwrap().to_string();

    for id in [own.as_str(), others.as_str(), "req_does_not_exist"] {
        for decision in ["allow_once", "allow_task", "allow_always", "deny"] {
            for body in [json!({ "decision": decision }), json!({ "decision": decision, "via": "menubar" }), json!({ "decision": decision, "via": "cli" })] {
                let (st, r) = t.agent("POST", &format!("/api/v1/requests/{id}/decide"), Some(body.clone())).await;
                assert_eq!((st, r["error"]["code"].as_str(), reason(&r)), (403, Some("forbidden"), Some("agent_cannot_decide")), "{id} {body}: {r}");
                assert!(r["error"]["message"].as_str().unwrap().contains("An agent cannot approve or deny a request"), "{r}");
            }
        }
    }
    // The remote control plane decides too, and refuses the agent the same.
    for decision in ["allow_once", "deny"] {
        let (st, r) = t.agent("POST", "/api/v1/remote/act", Some(json!({ "op": "decide_request", "requestId": own, "decision": decision }))).await;
        assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{decision}: {r}");
    }
    // A header that names nobody is not a way to become the person: the call is refused, not run as the person.
    for blank in ["", "   "] {
        let (st, r) = call("POST", t.url(&format!("/api/v1/requests/{own}/decide")), &t.cli, Some(blank), Some(json!({ "decision": "allow_once" }))).await;
        assert_eq!((st, reason(&r)), (400, Some("agent_name")), "{blank:?}: {r}");
    }
    assert_eq!((t.status(&own).await.as_str(), t.status(&others).await.as_str()), ("pending", "pending"), "nothing was decided");

    // The agent still reads its own request and waits on it; it does not see the other agent's.
    let (st, r) = t.agent("GET", &format!("/api/v1/requests/{own}/wait?timeoutMs=0"), None).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("pending")), "{r}");
    let (st, r) = t.agent("GET", &format!("/api/v1/requests/{others}"), None).await;
    assert_eq!(st, 404, "{r}");

    // The person then decides both, from the command line.
    let (st, r) = t.person("POST", &format!("/api/v1/requests/{own}/decide"), Some(json!({ "decision": "allow_once" }))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("allowed")), "{r}");
    let (st, r) = t.person("POST", &format!("/api/v1/requests/{others}/decide"), Some(json!({ "decision": "deny" }))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("denied")), "{r}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_command_line_makes_no_longer_yes_and_no_other_surface_is_the_command_line() {
    let t = T::start().await;
    let id = t.asked("work.edit.v1", json!({ "path": "/notes/a.md", "text": "x" })).await;
    for decision in ["allow_task", "allow_task_where", "allow_always"] {
        let (st, r) = t.person("POST", &format!("/api/v1/requests/{id}/decide"), Some(json!({ "decision": decision }))).await;
        assert_eq!((st, reason(&r)), (400, Some("once_only_here")), "{decision}: {r}");
        // The remote control plane is no way round it for the CLI token.
        let (st, r) = t.person("POST", "/api/v1/remote/act", Some(json!({ "op": "decide_request", "requestId": id, "decision": decision }))).await;
        assert_eq!((st, reason(&r)), (400, Some("once_only_here")), "remote {decision}: {r}");
    }
    // The shell cannot say a decision came from the command line: that surface is read from the token.
    let (st, r) = t.sh("POST", &format!("/api/v1/requests/{id}/decide"), Some(json!({ "decision": "allow_once", "via": "cli" }))).await;
    assert_eq!((st, reason(&r)), (400, Some("unknown_surface")), "{r}");
    assert_eq!(t.status(&id).await, "pending");
    let (st, r) = t.sh("GET", "/api/v1/rules", None).await;
    assert_eq!(st, 200, "{r}");
    assert!(r.as_array().or_else(|| r["rules"].as_array()).is_none_or(|rules| rules.is_empty()), "no rule was made: {r}");

    // Through the remote control plane the CLI token decides as the command line too.
    let (st, r) = t.person("POST", "/api/v1/remote/act", Some(json!({ "op": "decide_request", "requestId": id, "decision": "allow_once" }))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["output"]["status"].as_str(), r["output"]["detail"]["decidedVia"].as_str()), (Some("allowed"), Some("cli")), "{r}");
    // The main window still makes the lasting yes.
    let id = t.asked("work.edit.v1", json!({ "path": "/notes/c.md", "text": "y" })).await;
    let (st, r) = t.sh("POST", &format!("/api/v1/requests/{id}/decide"), Some(json!({ "decision": "allow_always" }))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("allowed")), "{r}");
    t.host.stop().await.unwrap();
}
