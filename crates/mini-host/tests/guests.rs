//! Guests on a real host (port 0), TRUST-HOST.md Part 5 (TRUST-SPEC.md 7, plan row 11): an external agent connects through a
//! card of kind `connect`, its calls come over MCP in a session, "Always" on its card is a pane scope (`external`, `notes.*`,
//! for that agent only), striking the scope leaves the session and the next call asks, and Disconnect still revokes the token.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

struct Ok200;
impl WorkerExecutor for Ok200 {
    fn run(
        &self,
        _a: InstalledApp,
        action: String,
        input: Value,
        _actor: Actor,
        _c: Context,
        _t: Option<String>,
        _e: Arc<dyn HostEnv>,
    ) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({ "ran": action, "input": input })) })
    }
}

async fn call(method: &str, url: String, token: Option<&str>, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), token.map(|t| format!("Bearer {t}")));
    let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = match (method.as_str(), token) {
            ("GET", Some(t)) => a.get(&url).header("Authorization", &t).call(),
            ("GET", None) => a.get(&url).call(),
            ("DELETE", Some(t)) => a.delete(&url).header("Authorization", &t).call(),
            ("DELETE", None) => a.delete(&url).call(),
            (_, Some(t)) => a.post(&url).header("Authorization", &t).header("Content-Type", "application/json").send(body_bytes),
            (_, None) => a.post(&url).header("Content-Type", "application/json").send(body_bytes),
        }
        .unwrap_or_else(|e| panic!("call {method} {url}: {e}"));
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

fn action(id: &str, title: &str, side: &str) -> Value {
    json!({ "id": id, "title": title, "sideEffect": side, "handler": "worker", "input": { "type": "object", "properties": { "text": { "type": "string" } } } })
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

/// One connected guest: its agent id and token.
struct Guest {
    id: String,
    token: String,
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host =
            HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Ok200)).build().unwrap().serve().await.unwrap();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        let t = T { shell: host.shell_token.clone(), host, _dir: dir };
        let manifest = json!({
            "schema": "mini.app/v1", "id": "dev.test.notes", "name": "Notes", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
            "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "actions": [
                action("notes.create.v1", "Create a note", "local"),
                action("notes.update.v1", "Update a note", "local"),
                action("notes.list.v1", "List notes", "none"),
                action("notes.sync.v1", "Sync notes", "external"),
                action("notes.delete.v1", "Delete a note", "destructive"),
                action("notes.replace.v1", "Replace every note", "destructive"),
            ],
            "capabilities": []
        });
        let path = pkg(&t._dir.path().join("pkgs"), "dev.test.notes", &manifest);
        let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] != "installed" {
            let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": [] }))).await;
            assert_eq!(st, 200, "{r}");
        }
        t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "ask"}))).await;
        t
    }
    fn url(&self, p: &str) -> String {
        format!("{}{p}", self.host.url())
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        if m == "PUT" {
            let (url, token, body_bytes) = (self.url(p), format!("Bearer {}", self.shell), serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap());
            return tokio::task::spawn_blocking(move || {
                let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
                let mut resp = a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes).unwrap();
                let status = resp.status().as_u16();
                let text = resp.body_mut().read_to_string().unwrap_or_default();
                (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
            })
            .await
            .unwrap();
        }
        call(m, self.url(p), Some(&self.shell), body).await
    }
    /// The connect request an agent makes (no token): returns the request id.
    async fn knock(&self, name: &str) -> String {
        let (st, r) = call("POST", self.url("/api/v1/agents/connect"), None, Some(json!({ "name": name, "kind": "claude-code" }))).await;
        assert_eq!(st, 202, "{r}");
        r["requestId"].as_str().unwrap().to_string()
    }
    /// Connect `name`: the knock, the person's Connect, and the poll that hands out the token.
    async fn connect(&self, name: &str) -> Guest {
        let rid = self.knock(name).await;
        let (st, r) = self.decide(&rid, json!({ "decision": "allow_once" })).await;
        assert_eq!(st, 200, "{r}");
        let (st, r) = call("GET", self.url(&format!("/api/v1/agents/connect/{rid}")), None, None).await;
        assert_eq!(st, 200, "{r}");
        Guest { id: r["agentId"].as_str().unwrap().to_string(), token: r["token"].as_str().unwrap().to_string() }
    }
    /// A guest's call over MCP (its token, `via: mcp`) in `session`, with what it says the call is for.
    async fn guest_call(&self, g: &Guest, action: &str, session: &str, claim: Option<&str>) -> (u16, Value) {
        let mut body = json!({ "action": action, "input": { "text": "hello" }, "task": session });
        if let Some(c) = claim {
            body["claim"] = json!(c);
        }
        call("POST", self.url("/api/v1/actions/invoke"), Some(&g.token), Some(body)).await
    }
    async fn asks(&self, g: &Guest, action: &str, session: &str) -> String {
        let (st, r) = self.guest_call(g, action, session, None).await;
        assert_eq!((st, r["status"].as_str()), (202, Some("pending")), "{action} in {session} should ask: {r}");
        r["request"].as_str().unwrap().to_string()
    }
    async fn runs(&self, g: &Guest, action: &str, session: &str) {
        let (st, r) = self.guest_call(g, action, session, None).await;
        assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{action} in {session} should run: {r}");
    }
    async fn request(&self, id: &str) -> Value {
        let (st, r) = self.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
        assert_eq!(st, 200, "{r}");
        r
    }
    async fn decide(&self, id: &str, body: Value) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/requests/{id}/decide"), Some(body)).await
    }
    async fn lines(&self) -> Vec<Value> {
        let (st, r) = self.sh("GET", "/api/v1/trust", None).await;
        assert_eq!(st, 200, "{r}");
        r["lines"].as_array().unwrap().clone()
    }
    async fn line(&self, id: &str) -> Option<Value> {
        self.lines().await.into_iter().find(|l| l["id"] == id)
    }
}

fn offers(card: &Value) -> Vec<(&str, &str)> {
    card["offers"].as_array().unwrap().iter().map(|o| (o["id"].as_str().unwrap(), o["label"].as_str().unwrap())).collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn connect_shows_a_connect_card_with_connect_and_dont_connect_only() {
    let t = T::start().await;
    let rid = t.knock("Claude Code").await;
    let r = t.request(&rid).await;
    let card = &r["detail"]["card"];
    assert_eq!(card["kind"], "connect", "{card}");
    assert_eq!(card["title"], "Connect Claude Code as a guest");
    assert_eq!(card["what"]["text"], "Connect Claude Code as a guest");
    assert_eq!(card["where"]["text"], "Mini · lists apps only until you allow each pane");
    assert_eq!(card["undo"]["text"], "Revoke any time");
    assert_eq!(offers(card), vec![("deny", "Don't connect"), ("once", "Connect")]);
    // a task yes is no way to connect: nothing lasts beyond the connection itself
    let (st, e) = t.decide(&rid, json!({ "decision": "allow_task" })).await;
    assert_eq!((st, e["error"]["detail"]["reason"].as_str()), (400, Some("connect_once")), "{e}");

    // Connect: a `guest` line with the token's status
    t.decide(&rid, json!({ "decision": "allow_once" })).await;
    let (_, polled) = call("GET", t.url(&format!("/api/v1/agents/connect/{rid}")), None, None).await;
    let agent = polled["agentId"].as_str().unwrap();
    let line = t.line(&format!("agent:{agent}")).await.expect("a line for the connection");
    assert_eq!(
        (line["source"].as_str(), line["kind"].as_str(), line["status"].as_str(), line["who"]["id"].as_str(), line["via"].as_str()),
        (Some("guest"), Some("connect"), Some("active"), Some(agent), Some("mcp")),
        "{line}"
    );
    assert_eq!(line["endsWith"], "disconnect", "{line}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_guests_call_has_the_guest_card_and_always_is_a_pane_scope_for_that_agent() {
    let t = T::start().await;
    let g = t.connect("Claude Code").await;
    let other = t.connect("Codex").await;

    // a call over MCP in a session asks, with the guest's card
    let (st, r) = t.guest_call(&g, "notes.create.v1", "mcp_s1", Some("Filing the meeting notes you asked for")).await;
    assert_eq!((st, r["status"].as_str()), (202, Some("pending")), "{r}");
    let req = t.request(r["request"].as_str().unwrap()).await;
    assert_eq!((req["via"].as_str(), req["task"].as_str()), (Some("mcp"), Some("mcp_s1")), "{req}");
    let card = &req["detail"]["card"];
    assert_eq!((card["kind"].as_str(), card["who"]["kind"].as_str(), card["who"]["name"].as_str(), card["via"].as_str()), (Some("guest"), Some("external"), Some("Claude Code"), Some("mcp")), "{card}");
    assert_eq!(card["what"]["text"], "Let Claude Code edit in Notes", "{card}");
    assert_eq!(card["because"]["text"], "Claude Code says: \"Filing the meeting notes you asked for\"", "{card}");
    assert_eq!(card["because"]["by"], "agent");
    assert_eq!((card["guest"]["agentId"].as_str(), card["guest"]["pattern"].as_str(), card["guest"]["pane"].as_str()), (Some(g.id.as_str()), Some("notes.*"), Some("Notes")), "{card}");
    assert_eq!(card["guest"]["session"], "mcp_s1");
    assert!(card["guest"]["sessionStartedAt"].as_i64().is_some(), "{card}");
    let ids: Vec<&str> = offers(card).into_iter().map(|(id, _)| id).collect();
    assert_eq!(ids, ["deny", "once", "task", "always"], "{card}");

    // Always: a rule for this agent only, `external`, `notes.*`, in the workspace the call came from
    let (st, d) = t.decide(req["id"].as_str().unwrap(), json!({ "decision": "allow_always" })).await;
    assert_eq!(st, 200, "{d}");
    let (_, rules) = t.sh("GET", "/api/v1/rules", None).await;
    let rule = rules.as_array().unwrap().iter().find(|r| r["createdFrom"]["requestId"] == req["id"]).expect("a rule").clone();
    assert_eq!((rule["actorKind"].as_str(), rule["actionPattern"].as_str(), rule["kind"].as_str()), (Some("external"), Some("notes.*"), Some("guest")), "{rule}");
    assert!(matches!(rule["scope"]["kind"].as_str(), Some("workspace" | "project")), "{rule}");
    assert_eq!(rule["constraints"]["agent"], g.id.as_str(), "{rule}");
    assert!(rule["expiresAt"].as_i64().is_some(), "every lasting yes ends: {rule}");

    // its line names the agent (so Disconnect can reach it), comes over MCP and keeps the session it was given in
    let line_id = format!("rule:{}", rule["id"].as_str().unwrap());
    let line = t.line(&line_id).await.unwrap();
    assert_eq!((line["source"].as_str(), line["who"]["id"].as_str(), line["who"]["name"].as_str(), line["via"].as_str()), (Some("guest"), Some(g.id.as_str()), Some("Claude Code"), Some("mcp")), "{line}");
    assert_eq!(line["session"]["id"], "mcp_s1", "{line}");
    assert!(line["session"]["startedAt"].as_i64().is_some(), "{line}");

    // the pane now runs for this agent, in this session or another
    t.runs(&g, "notes.update.v1", "mcp_s1").await;
    t.runs(&g, "notes.create.v1", "mcp_s2").await;
    // but not a delete, a destructive edit or anything riskier than the yes was given at
    t.asks(&g, "notes.delete.v1", "mcp_s1").await;
    t.asks(&g, "notes.replace.v1", "mcp_s1").await;
    t.asks(&g, "notes.sync.v1", "mcp_s1").await;
    // and never for another agent
    t.asks(&other, "notes.create.v1", "mcp_o1").await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guests_never_get_a_lasting_yes_at_high_risk_from_a_card() {
    let t = T::start().await;
    let g = t.connect("Claude Code").await;
    let id = t.asks(&g, "notes.replace.v1", "mcp_s1").await;
    let card = t.request(&id).await["detail"]["card"].clone();
    assert_eq!((card["kind"].as_str(), card["risk"].as_str()), (Some("guest"), Some("high")), "{card}");
    assert_eq!(offers(&card).into_iter().map(|(id, _)| id).collect::<Vec<_>>(), ["deny", "once"], "{card}");
    let (st, e) = t.decide(&id, json!({ "decision": "allow_always" })).await;
    assert_eq!((st, e["error"]["detail"]["reason"].as_str()), (400, Some("lasting_needs_ledger")), "{e}");
    let (st, e) = t.decide(&id, json!({ "decision": "allow_task" })).await;
    assert_eq!((st, e["error"]["detail"]["reason"].as_str()), (400, Some("task_yes_not_offered")), "{e}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_task_yes_lasts_for_the_mcp_session_and_shows_its_timer() {
    let t = T::start().await;
    let g = t.connect("Claude Code").await;
    let id = t.asks(&g, "notes.create.v1", "mcp_s1").await;
    let (st, d) = t.decide(&id, json!({ "decision": "allow_task" })).await;
    assert_eq!(st, 200, "{d}");
    let line = t.line(&format!("req:{id}")).await.expect("a task line");
    assert_eq!((line["source"].as_str(), line["via"].as_str(), line["scope"]["label"].as_str()), (Some("task"), Some("mcp"), Some("This MCP session")), "{line}");
    assert_eq!(line["session"]["id"], "mcp_s1");
    assert!(line["session"]["startedAt"].as_i64().unwrap() <= line["givenAt"].as_i64().unwrap(), "{line}");
    assert_eq!(line["session"]["endsAt"], line["expiresAt"], "the yes ends with the session's cap: {line}");
    t.runs(&g, "notes.create.v1", "mcp_s1").await;
    t.asks(&g, "notes.create.v1", "mcp_s2").await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn striking_a_pane_scope_leaves_the_session_and_the_next_call_asks() {
    let t = T::start().await;
    let g = t.connect("Claude Code").await;
    let id = t.asks(&g, "notes.create.v1", "mcp_s1").await;
    t.decide(&id, json!({ "decision": "allow_always" })).await;
    t.runs(&g, "notes.create.v1", "mcp_s1").await;
    let line = t.lines().await.into_iter().find(|l| l["action"] == "notes.*").expect("the pane scope");
    let line_id = line["id"].as_str().unwrap().to_string();

    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line_id}/revoke"), None).await;
    assert_eq!(st, 200, "{r}");
    // the session goes on (the token still works): the next call asks instead of running
    t.asks(&g, "notes.create.v1", "mcp_s1").await;
    let (_, rules) = t.sh("GET", "/api/v1/rules", None).await;
    assert!(rules.as_array().unwrap().iter().all(|r| r["actionPattern"] != "notes.*"), "the rule is gone: {rules}");
    assert_eq!(t.line(&format!("agent:{}", g.id)).await.unwrap()["status"], "active", "the connection stays");
    // restore puts the same rule back for the same agent
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line_id}/restore"), None).await;
    assert_eq!(st, 200, "{r}");
    t.runs(&g, "notes.create.v1", "mcp_s1").await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn disconnect_still_revokes_the_token_and_strikes_the_agents_pane_scopes() {
    let t = T::start().await;
    let g = t.connect("Claude Code").await;
    let other = t.connect("Codex").await;
    for who in [&g, &other] {
        let id = t.asks(who, "notes.create.v1", "mcp_s1").await;
        t.decide(&id, json!({ "decision": "allow_always" })).await;
    }
    let mine = t.lines().await.into_iter().find(|l| l["action"] == "notes.*" && l["who"]["id"] == g.id.as_str()).unwrap();

    // Disconnect is the existing revoke: the token stops working at once
    let (st, r) = t.sh("DELETE", &format!("/api/v1/agents/{}", g.id), None).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.guest_call(&g, "notes.list.v1", "mcp_s1", None).await;
    assert_eq!(st, 401, "a revoked token is refused: {r}");
    // its connection and its pane scope are struck; the other agent's scope stays
    let lines = t.lines().await;
    let conn = lines.iter().find(|l| l["id"] == format!("agent:{}", g.id).as_str()).expect("the struck connection");
    assert_eq!(conn["status"], "revoked", "{conn}");
    assert_eq!(lines.iter().find(|l| l["id"] == mine["id"]).unwrap()["status"], "revoked");
    assert!(lines.iter().any(|l| l["action"] == "notes.*" && l["who"]["id"] == other.id.as_str() && l["status"] == "active"), "{lines:?}");
    t.runs(&other, "notes.create.v1", "mcp_o1").await;
    // a disconnected agent asks again to connect: its line cannot be restored
    let (st, e) = t.sh("POST", &format!("/api/v1/trust/agent:{}/restore", g.id), None).await;
    assert_eq!((st, e["error"]["detail"]["reason"].as_str()), (409, Some("agent_cannot_restore")), "{e}");

    // striking the other agent's connection line is the same Disconnect
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/agent:{}/revoke", other.id), None).await;
    assert_eq!(st, 200, "{r}");
    let (st, _) = t.guest_call(&other, "notes.list.v1", "mcp_o1", None).await;
    assert_eq!(st, 401);
    let (_, agents) = t.sh("GET", "/api/v1/agents", None).await;
    assert!(agents.as_array().unwrap().iter().all(|a| a["status"] == "revoked"), "{agents}");
}
