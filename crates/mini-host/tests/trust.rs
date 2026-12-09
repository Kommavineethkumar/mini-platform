//! Trust on a real host (port 0), TRUST-HOST.md: lasting yeses that end and are bound to a place, task yeses bound to
//! where they reach, the ledger (`GET /api/v1/trust`), and strike and restore.

use mini_contract::{now_ms, Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const DAY: i64 = 86_400_000;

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

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call(),
            "DELETE" => a.delete(&url).header("Authorization", &token).call(),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes),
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

fn action(id: &str, title: &str, side: &str, props: Value) -> Value {
    json!({ "id": id, "title": title, "sideEffect": side, "handler": "worker", "input": { "type": "object", "properties": props } })
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    agent: String,
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host =
            HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Ok200)).build().unwrap().serve().await.unwrap();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        let mut t = T { shell: host.shell_token.clone(), host, dir, agent: String::new() };
        let s = json!({ "type": "string" });
        let list = json!({ "type": ["string", "array"] });
        t.install(json!({
            "schema": "mini.app/v1", "id": "dev.test.work", "name": "Work", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
            "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "actions": [
                action("work.edit.v1", "Edit", "local", json!({ "path": s, "text": s })),
                action("work.save.v1", "Save", "external", json!({ "path": s })),
                action("work.open.v1", "Open", "external", json!({ "url": s })),
                action("work.send.v1", "Send", "external", json!({ "to": list, "text": s })),
                action("work.mail.v1", "Mail", "external", json!({ "text": s })),
                action("work.purge.v1", "Purge", "destructive", json!({ "path": s })),
                action("work.pay.v1", "Pay", "external", json!({ "amount": s })),
                action("work.run.v1", "Run", "local", json!({ "command": s })),
            ],
            "capabilities": []
        }), &[])
        .await;
        t.agent = t
            .install(
                json!({
                    "schema": "mini.app/v1", "id": "dev.test.agent", "name": "Agent", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
                    "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
                    "capabilities": [{"id": "actions.invoke", "as": "agent", "reason": "Run tasks"}]
                }),
                &["actions.invoke"],
            )
            .await;
        t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "ask"}))).await;
        t
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), &self.shell, body).await
    }
    async fn install(&self, manifest: Value, grants: &[&str]) -> String {
        let id = manifest["id"].as_str().unwrap().to_string();
        let path = pkg(&self.dir.path().join("pkgs"), &id, &manifest);
        let (st, r) = self.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] != "installed" {
            let (st, r) = self.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": grants }))).await;
            assert_eq!(st, 200, "{r}");
        }
        let (_, tok) = self.sh("POST", &format!("/api/v1/apps/{id}/token"), Some(json!({ "instance": "i1" }))).await;
        tok["token"].as_str().unwrap().to_string()
    }
    /// The agent calls `action` in `task`; returns the response.
    async fn invoke(&self, action: &str, input: Value, task: &str) -> Value {
        let (st, r) = call(
            "POST",
            format!("{}/api/v1/cap/actions.invoke/invoke", self.host.url()),
            &self.agent,
            Some(json!({ "action": action, "input": input, "task": task })),
        )
        .await;
        assert_eq!(st, 200, "{r}");
        r
    }
    /// The agent calls `action` and is asked: returns the request id.
    async fn asked(&self, action: &str, input: Value, task: &str) -> String {
        let r = self.invoke(action, input.clone(), task).await;
        assert_eq!(r["status"], "pending", "{action} {input} in {task} should ask: {r}");
        r["request"].as_str().unwrap().to_string()
    }
    async fn runs(&self, action: &str, input: Value, task: &str) -> Value {
        let r = self.invoke(action, input.clone(), task).await;
        assert_eq!(r["status"], "ok", "{action} {input} in {task} should run: {r}");
        r
    }
    async fn decide(&self, id: &str, body: Value) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/requests/{id}/decide"), Some(body)).await
    }
    async fn refused(&self, id: &str, body: Value, reason: &str) {
        let (st, r) = self.decide(id, body.clone()).await;
        assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (400, Some(reason)), "{body}: {r}");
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

fn about(at: i64, want: i64) -> bool {
    (at - want).abs() < 60_000
}

// ---------------------------------------------------------------- Always: ends, a place, the ledger's kinds

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_always_yes_ends_is_bound_to_its_place_and_is_refused_where_the_ledger_is_needed() {
    let t = T::start().await;

    // a medium-risk edit: 30 days by default
    let id = t.asked("work.save.v1", json!({"path": "/w/proj/a.txt"}), "run_1").await;
    let (st, r) = t.decide(&id, json!({"decision": "allow_always"})).await;
    assert_eq!(st, 200, "{r}");
    let rule = t.lines().await.into_iter().find(|l| l["createdFrom"]["requestId"] == id.as_str()).expect("a line for the yes");
    assert_eq!(
        (rule["source"].as_str(), rule["kind"].as_str(), rule["risk"].as_str(), rule["where"].as_str()),
        (Some("you"), Some("edit"), Some("medium"), Some("*")),
        "{rule}"
    );
    assert!(about(rule["expiresAt"].as_i64().unwrap(), now_ms() + 30 * DAY), "{rule}");
    assert_eq!(rule["status"], "active");
    assert!(rule.get("legacy").is_none(), "{rule}");

    // later calls run on the rule: approvedBy names it, and its uses are counted
    let line_id = rule["id"].as_str().unwrap().to_string();
    t.runs("work.save.v1", json!({"path": "/elsewhere/b.txt"}), "run_2").await;
    t.runs("work.save.v1", json!({"path": "/elsewhere/c.txt"}), "run_2").await;
    let (_, acts) = t.sh("GET", "/api/v1/activity?limit=100", None).await;
    let invoked: Vec<&Value> = acts.as_array().unwrap().iter().filter(|a| a["kind"] == "action.invoke" && a["action"] == "work.save.v1").collect();
    assert!(!invoked.is_empty() && invoked.iter().take(2).all(|a| a["detail"]["approvedBy"] == line_id.as_str()), "{invoked:?}");
    assert!(acts.as_array().unwrap().iter().any(|a| a["kind"] == "trust.created"), "the yes leaves a trail");
    let used = t.line(&line_id).await.unwrap();
    assert_eq!(used["uses"], 2, "{used}");
    assert!(used["lastUsedAt"].as_i64().unwrap() <= now_ms());

    // a low-risk request: 90 days; a longer ask is cut to the most it may have, a shorter one kept
    let id = t.asked("work.edit.v1", json!({"path": "/w/a.txt"}), "run_1").await;
    t.decide(&id, json!({"decision": "allow_always", "limits": {"expiresInMs": 400 * DAY}})).await;
    let low = t.lines().await.into_iter().find(|l| l["createdFrom"]["requestId"] == id.as_str()).unwrap();
    assert_eq!(low["risk"], "low");
    assert!(about(low["expiresAt"].as_i64().unwrap(), now_ms() + 90 * DAY), "clamped: {low}");
    t.sh("POST", &format!("/api/v1/trust/{}/revoke", low["id"].as_str().unwrap()), None).await;
    let id = t.asked("work.edit.v1", json!({"path": "/w/a.txt"}), "run_1").await;
    t.decide(&id, json!({"decision": "allow_always", "limits": {"expiresInMs": DAY}})).await;
    let short = t.lines().await.into_iter().find(|l| l["createdFrom"]["requestId"] == id.as_str()).unwrap();
    assert!(about(short["expiresAt"].as_i64().unwrap(), now_ms() + DAY), "{short}");
    assert_eq!(short["status"], "expiring", "ends within 3 days");

    // whereValue: the place itself or a parent of it, never anything else
    t.sh("POST", &format!("/api/v1/trust/{line_id}/revoke"), None).await;
    let id = t.asked("work.save.v1", json!({"path": "/w/proj/sub/b.txt"}), "run_3").await;
    for bad in ["/w/other", "/w/pro", "/w/proj/sub/b.txt/more", "/w/*", "example.com"] {
        t.refused(&id, json!({"decision": "allow_always", "limits": {"whereValue": bad}}), "where_not_a_parent").await;
    }
    let (st, r) = t.decide(&id, json!({"decision": "allow_always", "limits": {"whereValue": "/w/proj"}})).await;
    assert_eq!(st, 200, "{r}");
    let bound = t.lines().await.into_iter().find(|l| l["createdFrom"]["requestId"] == id.as_str()).unwrap();
    assert_eq!(bound["where"], "/w/proj", "{bound}");
    t.runs("work.save.v1", json!({"path": "/w/proj/x/y.txt"}), "run_3").await;
    for outside in ["/w/project/y.txt", "/w/other/y.txt", "/w/proj/../other/y.txt"] {
        t.asked("work.save.v1", json!({"path": outside}), "run_3").await;
    }
    let id = t.asked("work.open.v1", json!({"url": "https://docs.example.com/x"}), "run_3").await;
    for bad in ["com", "evil.com", "ample.com", "*.example.com"] {
        t.refused(&id, json!({"decision": "allow_always", "limits": {"whereValue": bad}}), "where_not_a_parent").await;
    }
    let (st, r) = t.decide(&id, json!({"decision": "allow_always", "limits": {"whereValue": "Example.com"}})).await;
    assert_eq!(st, 200, "{r}");
    t.runs("work.open.v1", json!({"url": "https://api.example.com/y"}), "run_4").await;
    t.asked("work.open.v1", json!({"url": "https://example.org/"}), "run_4").await;

    // high risk and send / delete / pay are never an Always yes here: those are made in Settings
    let cases = [
        ("work.send.v1", json!({"to": "ada@example.com"})),
        ("work.purge.v1", json!({"path": "/w/a"})),
        ("work.pay.v1", json!({"amount": "5"})),
        ("work.run.v1", json!({"command": "rm -rf /"})),
    ];
    for (action, input) in cases {
        let id = t.asked(action, input, "run_5").await;
        t.refused(&id, json!({"decision": "allow_always"}), "lasting_needs_ledger").await;
        let (st, r) = t.decide(&id, json!({"decision": "allow_once"})).await;
        assert_eq!(st, 200, "allow_once is still offered: {r}");
    }
    assert!(t.lines().await.iter().all(|l| !["work.send.v1", "work.purge.v1", "work.pay.v1", "work.run.v1"].contains(&l["action"].as_str().unwrap_or(""))));
    // a read-only command is low risk and may be kept
    let id = t.asked("work.run.v1", json!({"command": "ls -la"}), "run_5").await;
    let (st, r) = t.decide(&id, json!({"decision": "allow_always"})).await;
    assert_eq!(st, 200, "{r}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- task yeses bound to a place

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_task_yes_binds_to_its_site_path_or_recipient_and_ends_when_struck_or_with_the_task() {
    let t = T::start().await;

    // a site
    let id = t.asked("work.open.v1", json!({"url": "https://a.example/x"}), "run_1").await;
    let (_, req) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
    assert_eq!(req["detail"]["bind"], json!({"kind": "site", "value": "a.example"}), "{req}");
    let (st, r) = t.decide(&id, json!({"decision": "allow_task_where"})).await;
    assert_eq!(st, 200, "{r}");
    t.runs("work.open.v1", json!({"url": "https://A.example/other?q=1"}), "run_1").await;
    t.asked("work.open.v1", json!({"url": "https://b.example/"}), "run_1").await;
    t.asked("work.open.v1", json!({"url": "https://www.a.example/"}), "run_1").await;
    t.asked("work.open.v1", json!({"url": "https://a.example/x"}), "run_other").await;

    // a recipient: sending needs a place, so a bare task yes is refused
    let id = t.asked("work.send.v1", json!({"to": "Ada@Example.com", "text": "hi"}), "run_2").await;
    t.refused(&id, json!({"decision": "allow_task"}), "task_yes_needs_place").await;
    let (st, r) = t.decide(&id, json!({"decision": "allow_task_where"})).await;
    assert_eq!(st, 200, "{r}");
    t.runs("work.send.v1", json!({"to": ["ada@example.com"], "text": "again"}), "run_2").await;
    for to in [json!("bob@example.com"), json!(["ada@example.com", "bob@example.com"]), json!("ada@example.com, bob@example.com")] {
        t.asked("work.send.v1", json!({"to": to, "text": "x"}), "run_2").await;
    }

    // a path: the folder and what is inside it
    let id = t.asked("work.save.v1", json!({"path": "/w/p"}), "run_3").await;
    t.decide(&id, json!({"decision": "allow_task_where"})).await;
    t.runs("work.save.v1", json!({"path": "/w/p/sub/c.txt"}), "run_3").await;
    for outside in ["/w/q", "/w/pp", "/w/p/../q"] {
        t.asked("work.save.v1", json!({"path": outside}), "run_3").await;
    }

    // nothing to bind to: refused; high risk, pay: never a task yes
    let id = t.asked("work.mail.v1", json!({"text": "x"}), "run_4").await;
    t.refused(&id, json!({"decision": "allow_task_where"}), "no_place_to_bind").await;
    t.refused(&id, json!({"decision": "allow_task"}), "task_yes_needs_place").await;
    let id = t.asked("work.purge.v1", json!({"path": "/w/p"}), "run_4").await;
    t.refused(&id, json!({"decision": "allow_task_where"}), "task_yes_not_offered").await;
    t.refused(&id, json!({"decision": "allow_task"}), "task_yes_not_offered").await;
    let id = t.asked("work.pay.v1", json!({"amount": "5"}), "run_4").await;
    t.refused(&id, json!({"decision": "allow_task"}), "task_yes_not_offered").await;
    // an unbound task yes on a medium edit is still offered
    let id = t.asked("work.save.v1", json!({"path": "/w/z"}), "run_4").await;
    let (st, r) = t.decide(&id, json!({"decision": "allow_task"})).await;
    assert_eq!(st, 200, "{r}");
    t.runs("work.save.v1", json!({"path": "/anywhere"}), "run_4").await;

    // allow_task_site still works as before
    let id = t.asked("work.open.v1", json!({"url": "https://shop.example/a"}), "run_5").await;
    let (st, r) = t.decide(&id, json!({"decision": "allow_task_site"})).await;
    assert_eq!(st, 200, "{r}");
    t.runs("work.open.v1", json!({"url": "https://shop.example/b"}), "run_5").await;

    // the ledger lists task yeses: ends with the task, at most 8 hours
    let lines = t.lines().await;
    let site_line = lines.iter().find(|l| l["action"] == "work.open.v1" && l["where"] == "a.example").expect("the site's task yes");
    assert_eq!(
        (site_line["source"].as_str(), site_line["endsWith"].as_str(), site_line["scope"]["kind"].as_str()),
        (Some("task"), Some("task"), Some("task")),
        "{site_line}"
    );
    assert!(site_line["expiresAt"].as_i64().unwrap() <= now_ms() + 8 * 3_600_000, "{site_line}");
    assert_eq!(site_line["uses"], 1, "{site_line}");
    assert!(lines.iter().any(|l| l["action"] == "work.send.v1" && l["where"] == "ada@example.com"), "{lines:?}");

    // struck: the next call asks; restored: it covers again
    let line_id = site_line["id"].as_str().unwrap().to_string();
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line_id}/revoke"), None).await;
    assert_eq!((st, r["line"]["status"].as_str()), (200, Some("revoked")), "{r}");
    t.asked("work.open.v1", json!({"url": "https://a.example/y"}), "run_1").await;
    assert_eq!(t.line(&line_id).await.unwrap()["status"], "revoked");
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line_id}/restore"), None).await;
    assert_eq!((st, r["line"]["status"].as_str()), (200, Some("expiring")), "a task yes ends within hours: {r}");
    t.runs("work.open.v1", json!({"url": "https://a.example/y"}), "run_1").await;

    // the task ends: the yes goes with it, and cannot be restored
    let (st, _) = call("POST", format!("{}/api/v1/cap/actions.invoke/endTask", t.host.url()), &t.agent, Some(json!({"task": "run_1"}))).await;
    assert_eq!(st, 200);
    t.asked("work.open.v1", json!({"url": "https://a.example/y"}), "run_1").await;
    assert!(t.line(&line_id).await.is_none(), "an ended task's yes is not listed");
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line_id}/revoke"), None).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("task_ended")), "{r}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- ends, struck lines, the API

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_rule_stops_at_its_end_a_struck_one_asks_and_the_ledger_is_the_shells_alone() {
    let t = T::start().await;

    // a Settings rule with an end: it applies, then it does not, and says so
    let (st, r) = t
        .sh(
            "POST",
            "/api/v1/rules",
            Some(json!({"actorKind": "agent", "actionPattern": "work.edit.v1", "where": "*", "decision": "allow", "expiresAt": now_ms() + 1_500})),
        )
        .await;
    assert_eq!(st, 200, "{r}");
    let rule_id = format!("rule:{}", r["id"].as_str().unwrap());
    let line = t.line(&rule_id).await.unwrap();
    assert_eq!((line["createdFrom"]["via"].as_str(), line["status"].as_str()), (Some("settings"), Some("expiring")), "{line}");
    t.runs("work.edit.v1", json!({"path": "/w/a"}), "run_1").await;
    tokio::time::sleep(Duration::from_millis(1_700)).await;
    t.asked("work.edit.v1", json!({"path": "/w/a"}), "run_1").await;
    assert!(t.line(&rule_id).await.is_none());
    let (_, acts) = t.sh("GET", "/api/v1/activity?limit=100", None).await;
    assert!(acts.as_array().unwrap().iter().any(|a| a["kind"] == "trust.expired" && a["detail"]["line"] == rule_id.as_str()), "{acts}");
    let (st, r) = t
        .sh("POST", "/api/v1/rules", Some(json!({"actorKind": "agent", "actionPattern": "work.edit.v1", "decision": "allow", "expiresAt": now_ms() - 1})))
        .await;
    assert_eq!(st, 400, "an end in the past: {r}");

    // a yes that is struck: the next call asks; restored: it covers again
    let id = t.asked("work.edit.v1", json!({"path": "/w/b"}), "run_2").await;
    t.decide(&id, json!({"decision": "allow_always"})).await;
    let line_id = t.lines().await.into_iter().find(|l| l["createdFrom"]["requestId"] == id.as_str()).unwrap()["id"].as_str().unwrap().to_string();
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line_id}/revoke"), None).await;
    assert_eq!(st, 200, "{r}");
    t.asked("work.edit.v1", json!({"path": "/w/b"}), "run_2").await;
    let (_, rules) = t.sh("GET", "/api/v1/rules", None).await;
    assert!(!rules.to_string().contains(line_id.trim_start_matches("rule:")), "the rule is gone while struck");
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line_id}/restore"), None).await;
    assert_eq!((st, r["line"]["id"].as_str()), (200, Some(line_id.as_str())), "{r}");
    t.runs("work.edit.v1", json!({"path": "/w/b"}), "run_2").await;
    let (st, _) = t.sh("POST", "/api/v1/trust/rule:nope/revoke", None).await;
    assert_eq!(st, 404);
    let (st, _) = t.sh("POST", "/api/v1/trust/bogus/revoke", None).await;
    assert_eq!(st, 404);

    // blocks are left out unless asked for
    t.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "agent", "actionPattern": "work.purge.v1", "decision": "deny"}))).await;
    assert!(t.lines().await.iter().all(|l| l["decision"] == "allow"));
    let (_, r) = t.sh("GET", "/api/v1/trust?include=blocks", None).await;
    assert!(r["lines"].as_array().unwrap().iter().any(|l| l["decision"] == "deny" && l["action"] == "work.purge.v1"), "{r}");

    // only the shell reads or changes the ledger
    for (m, p) in
        [("GET", "/api/v1/trust".to_string()), ("POST", format!("/api/v1/trust/{line_id}/revoke")), ("POST", format!("/api/v1/trust/{line_id}/restore"))]
    {
        let (st, _) = call(m, format!("{}{p}", t.host.url()), &t.agent, None).await;
        assert!(st == 401 || st == 403, "{m} {p} by an app: {st}");
    }
    assert_eq!(t.line(&line_id).await.unwrap()["status"], "active");
    t.host.stop().await.unwrap();
}
