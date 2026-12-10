//! `host.desktop` through a real host on port 0, with a stub provider standing in for the other programs.
//!
//! The tests prove what the host decides before the provider is reached: the grant, the Labs switch, a deny rule, and
//! that the person is asked before every press, for an app as much as for an agent, with nothing lasting on offer.

use mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, Context, HostEnv, InstalledApp, MiniResult, SideEffect, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const APP: &str = "dev.test.desk";
/// What `snap_short` has left: a second over the least time a person is given to answer a card, plus the second kept for the answer to travel.
const SHORT_MS: i64 = 16_000;

/// Answers every op and remembers the ones that would have touched another program.
struct StubDesktop(Arc<Mutex<Vec<String>>>);
impl Capability for StubDesktop {
    fn id(&self) -> &'static str {
        "host.desktop"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["status", "requestAccess", "windows", "snapshot", "describe", "press", "setValue"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "status" => SideEffect::None,
            "requestAccess" => SideEffect::Local,
            _ => SideEffect::External,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let seen = self.0.clone();
        Box::pin(async move {
            Ok(CapOutput::Json(match call.op.as_str() {
                "status" => json!({ "platform": "macos", "accessibility": "granted", "locked": false }),
                // `snap_old` is a snapshot with a second and a half left, too little to ask anyone about; `snap_short` has
                // sixteen seconds, the least that is still asked about; the others say nothing about their age.
                "describe" if call.args["snapshot"] == "snap_old" || call.args["snapshot"] == "snap_short" => {
                    let left = if call.args["snapshot"] == "snap_old" { 1500 } else { SHORT_MS };
                    json!({ "app": { "name": "Notes", "bundleId": "com.apple.Notes" }, "window": "Receipts", "role": "Button", "label": "Save", "actions": ["press"], "expiresInMs": left })
                }
                "describe" => json!({ "app": { "name": "Notes", "bundleId": "com.apple.Notes" }, "window": "Receipts", "role": "Button", "label": "Save", "actions": ["press"] }),
                op => {
                    seen.lock().unwrap().push(op.to_string());
                    json!({ "ok": true })
                }
            }))
        })
    }
}

/// `tdesk.do.v1` makes the `host.desktop` call it is told to, as whoever invoked it (an agent, in these tests).
struct Worker;
impl WorkerExecutor for Worker {
    fn run(&self, app: InstalledApp, _action: String, input: Value, actor: Actor, context: Context, _t: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move {
            env.cap(actor, app.id.clone(), context, "host.desktop".into(), input["op"].as_str().unwrap_or_default().into(), input["args"].clone()).await?;
            Ok(json!({ "ok": true }))
        })
    }
}

async fn http(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    let body = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call(),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body),
        }
        .unwrap_or_else(|e| panic!("http {method} {url}: {e}"));
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

fn manifest() -> Value {
    json!({
        "schema": "mini.app/v1", "id": APP, "name": "Desk test", "version": "1.0.0",
        "publisher": { "id": "test", "name": "Test" }, "icon": "icon.svg",
        "entry": { "ui": "ui/index.html", "worker": "worker.js" },
        "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
        "actions": [{ "id": "tdesk.do.v1", "title": "Do", "sideEffect": "none", "handler": "worker", "input": { "type": "object", "properties": {}, "additionalProperties": true } }],
        "capabilities": [
            { "id": "host.desktop", "apps": ["com.apple.Notes"], "reason": "File the receipt into your notes" },
            { "id": "actions.invoke", "as": "agent", "reason": "Run tasks" }
        ]
    })
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    /// The app's own token.
    app: String,
    /// What reached the provider, in order.
    sent: Arc<Mutex<Vec<String>>>,
}

impl T {
    /// A host with the app installed and `grants` accepted, and the Labs switch set to `lab`.
    async fn start(grants: &[&str], lab: bool) -> Arc<T> {
        let dir = tempfile::tempdir().unwrap();
        let sent = Arc::new(Mutex::new(Vec::new()));
        let host = HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .capability(Arc::new(StubDesktop(sent.clone())))
            .ui_dir(None)
            .worker(Arc::new(Worker))
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let mut t = T { shell: host.shell_token.clone(), host, dir, app: String::new(), sent };
        let path = pkg(t.dir.path(), &manifest());
        let (_, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path } }))).await;
        let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": grants }))).await;
        assert_eq!(st, 200, "{r}");
        let (st, r) = t.sh("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({ "instance": "i1" }))).await;
        assert_eq!(st, 200, "{r}");
        t.app = r["token"].as_str().unwrap().to_string();
        if lab {
            let (st, r) = t.sh("PUT", "/api/v1/settings", Some(json!({ "labs.desktop": true }))).await;
            assert_eq!(st, 200, "{r}");
        }
        t.sh("PUT", "/api/v1/settings", Some(json!({ "agent.mode": "full" }))).await;
        Arc::new(t)
    }
    async fn ready() -> Arc<T> {
        T::start(&["host.desktop", "actions.invoke"], true).await
    }
    async fn go(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> (u16, Value) {
        http(m, format!("{}{p}", self.host.url()), tok, body).await
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        self.go(m, p, &self.shell, body).await
    }
    /// A call the app makes for itself.
    async fn as_app(&self, op: &str, args: Value) -> (u16, Value) {
        self.go("POST", &format!("/api/v1/cap/host.desktop/{op}"), &self.app, Some(args)).await
    }
    /// The same call started in the background, because it waits for the person.
    fn app_calls(self: &Arc<Self>, op: &'static str, args: Value) -> tokio::task::JoinHandle<(u16, Value)> {
        let t = self.clone();
        tokio::spawn(async move { t.as_app(op, args).await })
    }
    /// A call an agent run makes through the app's worker.
    fn agent_calls(self: &Arc<Self>, op: &'static str, args: Value) -> tokio::task::JoinHandle<(u16, Value)> {
        let t = self.clone();
        tokio::spawn(async move {
            let body = json!({ "action": "tdesk.do.v1", "input": { "op": op, "args": args }, "task": "run_1" });
            t.go("POST", "/api/v1/cap/actions.invoke/invoke", &t.app, Some(body)).await
        })
    }
    async fn pending(&self) -> Vec<Value> {
        let (st, r) = self.sh("GET", "/api/v1/requests?status=pending", None).await;
        assert_eq!(st, 200, "{r}");
        r.as_array().cloned().unwrap_or_default()
    }
    /// The one request waiting for the person, once it shows up.
    async fn asked(&self) -> Value {
        for _ in 0..200 {
            let mut list = self.pending().await;
            if list.len() == 1 {
                return list.remove(0);
            }
            assert!(list.is_empty(), "asked more than once: {list:?}");
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("nothing was asked");
    }
    async fn decide(&self, request: &Value, decision: &str) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/requests/{}/decide", request["id"].as_str().unwrap()), Some(json!({ "decision": decision }))).await
    }
    fn sent(&self) -> Vec<String> {
        self.sent.lock().unwrap().clone()
    }
}

fn pkg(dir: &Path, manifest: &Value) -> std::path::PathBuf {
    let out = dir.join("desk.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("worker.js", "export default {};".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn press() -> Value {
    json!({ "snapshot": "snap_1", "element": 3 })
}

fn reason(r: &Value) -> &str {
    r["error"]["detail"]["reason"].as_str().unwrap_or_default()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_ungranted_app_gets_capability_not_granted() {
    let t = T::start(&["actions.invoke"], true).await;
    let (st, r) = t.as_app("windows", json!({})).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_granted")), "{r}");
    assert!(t.sent().is_empty() && t.pending().await.is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn lab_off_answers_forbidden_with_reason_lab_off() {
    let t = T::start(&["host.desktop", "actions.invoke"], false).await;
    for op in ["windows", "snapshot", "press", "setValue", "requestAccess"] {
        let (st, r) = t.as_app(op, press()).await;
        assert_eq!((st, reason(&r)), (403, "lab_off"), "{op}: {r}");
    }
    // A settings page can still say what is missing.
    let (st, r) = t.as_app("status", json!({})).await;
    assert_eq!((st, r["accessibility"].as_str()), (200, Some("granted")), "{r}");
    assert!(t.sent().is_empty() && t.pending().await.is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_cannot_turn_on_the_lab() {
    let t = T::start(&["host.desktop", "actions.invoke"], false).await;
    let (st, r) = t.go("PUT", "/api/v1/settings", &t.app, Some(json!({ "labs.desktop": true }))).await;
    assert_ne!(st, 200, "{r}");
    let (st, r) = t.as_app("windows", json!({})).await;
    assert_eq!((st, reason(&r)), (403, "lab_off"), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_actor_is_asked_before_press_and_a_denial_reaches_the_caller() {
    let t = T::ready().await;
    let call = t.app_calls("press", press());
    let asked = t.asked().await;
    assert!(t.sent().is_empty(), "pressed before the person answered");
    let (st, r) = t.decide(&asked, "deny").await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = call.await.unwrap();
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("request_denied")), "{r}");
    assert!(t.sent().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_approved_press_reaches_the_provider_exactly_once() {
    let t = T::ready().await;
    let call = t.app_calls("press", press());
    let asked = t.asked().await;
    let (st, r) = t.decide(&asked, "allow_once").await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = call.await.unwrap();
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.sent(), vec!["press"]);
    // The yes is spent: the same press again is a new question.
    let again = t.app_calls("press", press());
    let asked_again = t.asked().await;
    assert_ne!(asked_again["id"], asked["id"]);
    assert_eq!(t.sent(), vec!["press"]);
    t.decide(&asked_again, "deny").await;
    again.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_press_is_not_asked_about_for_longer_than_its_snapshot_lasts() {
    let t = T::ready().await;
    let started = std::time::Instant::now();
    let call = t.app_calls("press", json!({ "snapshot": "snap_short", "element": 3 }));
    let asked = t.asked().await;
    // The card goes away when the snapshot does, not two minutes (the wait) or ten (a request's life) later.
    let life = asked["expiresAt"].as_i64().unwrap() - asked["createdAt"].as_i64().unwrap();
    assert!((1..=SHORT_MS).contains(&life), "{asked}");
    let (st, r) = call.await.unwrap();
    assert_eq!((st, r["error"]["code"].as_str()), (408, Some("request_expired")), "{r}");
    assert!(started.elapsed() < Duration::from_secs(60), "the caller was told when the snapshot ran out");
    // A yes now has nothing to act on: it is refused, and nothing is left behind for a later press to spend.
    let (st, r) = t.decide(&asked, "allow_once").await;
    assert_ne!(st, 200, "{r}");
    assert!(t.pending().await.is_empty());
    assert!(t.sent().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_press_on_a_snapshot_about_to_run_out_is_refused_and_nobody_is_asked() {
    let t = T::ready().await;
    for (op, args) in [("press", json!({ "snapshot": "snap_old", "element": 3 })), ("setValue", json!({ "snapshot": "snap_old", "element": 3, "value": "x" }))] {
        // No card could be read and answered in a second and a half: the caller is told to look again, at once.
        let (st, r) = t.as_app(op, args).await;
        assert_eq!((st, r["error"]["code"].as_str()), (409, Some("conflict")), "{op}: {r}");
        assert_eq!(r["error"]["detail"]["reason"], "snapshot_expiring", "{op}: {r}");
        assert_eq!(r["error"]["detail"]["expiresInMs"], 1500, "{op}: {r}");
    }
    assert!(t.pending().await.is_empty());
    assert!(t.sent().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_request_names_the_app_and_the_control() {
    let t = T::ready().await;
    let call = t.app_calls("setValue", json!({ "snapshot": "snap_1", "element": 3, "value": "Lunch 12.50" }));
    let asked = t.asked().await;
    let summary = asked["summary"].as_str().unwrap();
    for part in ["Desk test", "Save", "Notes"] {
        assert!(summary.contains(part), "{part} missing from: {summary}");
    }
    assert_eq!(asked["capability"], "host.desktop", "{asked}");
    // What will be typed is on the card whole, and only a yes for this once or a no can be given.
    assert!(asked["detail"]["card"].to_string().contains("Lunch 12.50"), "{asked}");
    let offers: Vec<&str> = asked["detail"]["card"]["offers"].as_array().unwrap().iter().filter_map(|o| o["id"].as_str()).collect();
    assert_eq!(offers, vec!["deny", "once"], "{asked}");
    t.decide(&asked, "deny").await;
    call.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn press_refuses_a_lasting_decision() {
    let t = T::ready().await;
    let call = t.app_calls("press", press());
    let asked = t.asked().await;
    for lasting in ["allow_always", "allow_task"] {
        let (st, r) = t.decide(&asked, lasting).await;
        assert_ne!(st, 200, "{lasting}: {r}");
    }
    assert_eq!(t.pending().await.len(), 1, "the question is still open");
    assert!(t.sent().is_empty());
    t.decide(&asked, "deny").await;
    call.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_is_asked_once_not_twice() {
    let t = T::ready().await;
    let call = t.agent_calls("press", press());
    let asked = t.asked().await;
    assert_eq!(asked["actor"]["kind"], "agent", "{asked}");
    let (st, r) = t.decide(&asked, "allow_once").await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = call.await.unwrap();
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    assert_eq!(t.sent(), vec!["press"]);
    assert!(t.pending().await.is_empty(), "the one yes was enough");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_yes_for_the_task_on_snapshot_does_not_cover_press() {
    let t = T::ready().await;
    let read = json!({ "bundleId": "com.apple.Notes" });
    let call = t.agent_calls("snapshot", read.clone());
    let asked = t.asked().await;
    let (st, r) = t.decide(&asked, "allow_task").await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(call.await.unwrap().0, 200);
    // Reading again in the same task is covered.
    let (st, r) = t.agent_calls("snapshot", read).await.unwrap();
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.sent(), vec!["snapshot", "snapshot"]);
    // Pressing is not.
    let call = t.agent_calls("press", press());
    let asked = t.asked().await;
    assert!(asked["action"].as_str().unwrap().ends_with("host.desktop.press"), "{asked}");
    assert_eq!(t.sent(), vec!["snapshot", "snapshot"]);
    t.decide(&asked, "deny").await;
    call.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_allow_rule_does_not_cover_press() {
    let t = T::ready().await;
    let (st, r) = t.sh("POST", "/api/v1/rules", Some(json!({ "actorKind": "any", "actionPattern": "cap:host.desktop.*", "decision": "allow" }))).await;
    assert_eq!(st, 200, "{r}");
    // The rule does cover reading.
    let (st, r) = t.as_app("snapshot", json!({ "bundleId": "com.apple.Notes" })).await;
    assert_eq!(st, 200, "{r}");
    let call = t.app_calls("press", press());
    let asked = t.asked().await;
    assert_eq!(t.sent(), vec!["snapshot"]);
    t.decide(&asked, "deny").await;
    call.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_deny_rule_blocks_without_asking() {
    let t = T::ready().await;
    let (st, r) = t.sh("POST", "/api/v1/rules", Some(json!({ "actorKind": "any", "actionPattern": "cap:host.desktop.press", "decision": "deny" }))).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.as_app("press", press()).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("denied_by_rule")), "{r}");
    assert!(t.sent().is_empty() && t.pending().await.is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_in_read_only_mode_is_refused_without_asking() {
    let t = T::ready().await;
    let (st, r) = t.sh("PUT", "/api/v1/settings", Some(json!({ "agent.mode": "read" }))).await;
    assert_eq!(st, 200, "{r}");
    for (op, args) in [("press", press()), ("snapshot", json!({ "bundleId": "com.apple.Notes" })), ("windows", json!({}))] {
        let (_, r) = t.agent_calls(op, args).await.unwrap();
        assert!(r.to_string().contains("denied_by_rule"), "{op}: {r}");
    }
    assert!(t.sent().is_empty() && t.pending().await.is_empty(), "read-only agents neither reach another program nor ask to");
    // The app itself, on the person's own click, is still asked.
    let call = t.app_calls("press", press());
    let asked = t.asked().await;
    t.decide(&asked, "deny").await;
    call.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn text_the_card_could_not_show_whole_is_refused_before_asking() {
    let t = T::ready().await;
    let mut args = press();
    args["value"] = json!("é".repeat(2_001));
    let (st, r) = t.as_app("setValue", args.clone()).await;
    assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{r}");
    args["value"] = json!(7);
    let (st, r) = t.as_app("setValue", args.clone()).await;
    assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{r}");
    assert!(t.sent().is_empty() && t.pending().await.is_empty());
    // Text at the limit is asked about, and the card holds all of it.
    let whole = "é".repeat(2_000);
    args["value"] = json!(whole);
    let call = t.app_calls("setValue", args);
    let asked = t.asked().await;
    assert_eq!(asked["detail"]["card"]["preview"]["text"].as_str(), Some(whole.as_str()), "{asked}");
    t.decide(&asked, "deny").await;
    call.await.unwrap();
}
