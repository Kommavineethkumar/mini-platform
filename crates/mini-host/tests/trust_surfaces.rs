//! Trust on the surfaces outside the main window (TRUST-SPEC.md 5.11, safety rules 6 and 7), on a real host (port 0).
//!
//! The island, the menu bar, a paired phone, its lock screen and the Dashboard may decide a request with Allow once or Don't
//! allow only: the host refuses a task or lasting yes from them (`once_only_here`). The Dashboard shows a title and a risk, so
//! it may not allow at medium or high risk (`needs_full_card`). A request an org routes to its admins is decided in the Portal:
//! the admin's yes covers that one request and makes no rule on the person's Mac (T7), and the Portal gets the Mac's card.
//! "Allow for this task" from the Portal (plan row 12) is the task yes the Mac's own card offers, bound as the card binds it,
//! and Allow once where the card offers none; it never makes a rule either.

use axum::extract::Path as AxPath;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

struct Ok200;
impl WorkerExecutor for Ok200 {
    fn run(&self, _a: InstalledApp, action: String, input: Value, _actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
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
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Ok200)).build().unwrap().serve().await.unwrap();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        let t = T { shell: host.shell_token.clone(), host, dir };
        let s = json!({ "type": "string" });
        t.install(
            json!({
                "schema": "mini.app/v1", "id": "dev.test.work", "name": "Work", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
                "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
                "actions": [
                    action("work.edit.v1", "Edit", "local", json!({ "path": s, "text": s })),
                    action("work.send.v1", "Send", "external", json!({ "to": s, "text": s })),
                    action("work.purge.v1", "Purge", "destructive", json!({ "path": s })),
                ],
                "capabilities": []
            }),
            &[],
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
    async fn agent(&self) -> String {
        self.install(
            json!({
                "schema": "mini.app/v1", "id": "dev.test.agent", "name": "Agent", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
                "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
                "capabilities": [{"id": "actions.invoke", "as": "agent", "reason": "Run tasks"}]
            }),
            &["actions.invoke"],
        )
        .await
    }
    /// The agent calls `action` in `task` and is asked: returns the request id.
    async fn asked(&self, agent: &str, action: &str, input: Value, task: &str) -> String {
        let (st, r) = call("POST", format!("{}/api/v1/cap/actions.invoke/invoke", self.host.url()), agent, Some(json!({ "action": action, "input": input, "task": task }))).await;
        assert_eq!(st, 200, "{r}");
        assert_eq!(r["status"], "pending", "{action} {input} should ask: {r}");
        r["request"].as_str().unwrap().to_string()
    }
    async fn decide(&self, id: &str, body: Value) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/requests/{id}/decide"), Some(body)).await
    }
    async fn refused(&self, id: &str, body: Value, reason: &str) {
        let (st, r) = self.decide(id, body.clone()).await;
        assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (400, Some(reason)), "{body}: {r}");
    }
    async fn rules(&self) -> Vec<Value> {
        let (st, r) = self.sh("GET", "/api/v1/rules", None).await;
        assert_eq!(st, 200, "{r}");
        r.as_array().cloned().or_else(|| r["rules"].as_array().cloned()).unwrap_or_default()
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_surface_outside_the_main_window_allows_once_or_not_at_all() {
    let t = T::start().await;
    let agent = t.agent().await;
    for (i, via) in ["island", "menubar", "phone", "lock", "dashboard"].into_iter().enumerate() {
        let id = t.asked(&agent, "work.edit.v1", json!({ "path": "/notes/a.md", "text": format!("edit {i}") }), "run_1").await;
        for decision in ["allow_task", "allow_task_where", "allow_always"] {
            t.refused(&id, json!({ "decision": decision, "via": via }), "once_only_here").await;
        }
        t.refused(&id, json!({ "decision": "allow_always", "via": via, "limits": { "expiresInMs": 86_400_000, "where": "site" } }), "once_only_here").await;
        let (st, r) = t.decide(&id, json!({ "decision": "allow_once", "via": via })).await;
        assert_eq!(st, 200, "{via}: {r}");
        assert_eq!((r["status"].as_str(), r["decision"].as_str(), r["detail"]["decidedVia"].as_str()), (Some("allowed"), Some("allow_once"), Some(via)), "{r}");
    }
    // Don't allow works from every surface, at any risk.
    for via in ["island", "phone", "lock", "dashboard"] {
        let id = t.asked(&agent, "work.purge.v1", json!({ "path": format!("/notes/{via}") }), "run_1").await;
        let (st, r) = t.decide(&id, json!({ "decision": "deny", "via": via })).await;
        assert_eq!((st, r["status"].as_str()), (200, Some("denied")), "{via}: {r}");
    }
    // A surface the host does not know is refused, the Portal among them (an admin decides through the org, not `via`).
    let id = t.asked(&agent, "work.edit.v1", json!({ "path": "/notes/b.md", "text": "x" }), "run_1").await;
    t.refused(&id, json!({ "decision": "allow_once", "via": "portal" }), "unknown_surface").await;
    // The main window still makes a lasting yes.
    let (st, r) = t.decide(&id, json!({ "decision": "allow_always" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.rules().await.len(), 1, "only the main window's Always made a rule");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_dashboard_cannot_allow_at_medium_or_high_risk() {
    let t = T::start().await;
    let agent = t.agent().await;
    let medium = t.asked(&agent, "work.send.v1", json!({ "to": "ada@example.com", "text": "hi" }), "run_1").await;
    let high = t.asked(&agent, "work.purge.v1", json!({ "path": "/notes" }), "run_1").await;
    for id in [&medium, &high] {
        t.refused(id, json!({ "decision": "allow_once", "via": "dashboard" }), "needs_full_card").await;
        // the island shows the line form and may still allow once (spec 5.11)
    }
    let (st, r) = t.decide(&medium, json!({ "decision": "deny", "via": "dashboard" })).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("denied")), "{r}");
    let (st, r) = t.decide(&high, json!({ "decision": "allow_once", "via": "island" })).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("allowed")), "{r}");
    let low = t.asked(&agent, "work.edit.v1", json!({ "path": "/notes/a.md", "text": "x" }), "run_1").await;
    let (st, r) = t.decide(&low, json!({ "decision": "allow_once", "via": "dashboard" })).await;
    assert_eq!((st, r["detail"]["decidedVia"].as_str()), (200, Some("dashboard")), "{r}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_paired_phone_decides_as_the_phone_with_once_or_no() {
    let t = T::start().await;
    let agent = t.agent().await;
    let (st, pairing) = t.sh("POST", "/api/v1/remote/pairing/start", Some(json!({ "mode": "direct", "publicHostUrl": "http://phone-test.example", "deviceTtlMinutes": 60 }))).await;
    assert_eq!(st, 200, "{pairing}");
    let sid = pairing["sessionId"].as_str().unwrap().to_string();
    let (st, paired) = call("POST", format!("{}/api/v1/remote/client/{sid}/pair", t.host.url()), "", Some(json!({ "code": pairing["pairCode"], "deviceName": "Phone" }))).await;
    assert_eq!(st, 200, "{paired}");
    let phone = paired["clientToken"].as_str().unwrap_or_else(|| panic!("{pairing} {paired}")).to_string();
    let command = |cmd: Value| call("POST", format!("{}/api/v1/remote/client/{sid}/command", t.host.url()), &phone, Some(cmd));

    let id = t.asked(&agent, "work.edit.v1", json!({ "path": "/notes/a.md", "text": "from the phone" }), "run_1").await;
    // The phone's snapshot carries the host's four cells for the stacked card.
    let (st, snap) = call("GET", format!("{}/api/v1/remote/client/{sid}/state", t.host.url()), &phone, None).await;
    assert_eq!(st, 200, "{snap}");
    let row = snap["snapshot"]["requests"].as_array().unwrap_or_else(|| panic!("{snap}")).iter().find(|r| r["id"] == id).cloned().unwrap_or_else(|| panic!("{snap}"));
    for c in ["what", "where", "cost", "undo"] {
        assert!(row["card"][c]["text"].is_string(), "{c}: {row}");
    }
    assert!(row["card"].get("preview").is_none(), "no preview on a phone: {row}");

    for decision in ["allow_task", "allow_always"] {
        let (st, r) = command(json!({ "op": "decide_request", "requestId": id, "decision": decision })).await;
        assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (400, Some("once_only_here")), "{decision}: {r}");
    }
    let (st, r) = command(json!({ "op": "decide_request", "requestId": id, "decision": "allow_once" })).await;
    assert_eq!(st, 200, "{r}");
    let (_, req) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
    assert_eq!((req["decision"].as_str(), req["detail"]["decidedVia"].as_str()), (Some("allow_once"), Some("phone")), "{req}");
    assert!(t.rules().await.is_empty());
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- the Portal (T7)

#[derive(Default)]
struct Portal {
    created: Mutex<Vec<Value>>,
    /// The answer for every request without one of its own in `answers`.
    status: Mutex<String>,
    /// Per Portal request id (`areq_<n>`, numbered from 1 in the order they were sent): its status and `allowedFor`.
    answers: Mutex<std::collections::HashMap<String, (String, Option<String>)>>,
}

impl Portal {
    fn answer(&self, id: &str, status: &str, allowed_for: Option<&str>) {
        self.answers.lock().unwrap().insert(id.to_string(), (status.to_string(), allowed_for.map(String::from)));
    }
}

async fn fake_portal(state: Arc<Portal>) -> String {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_e", "name": "Engineering", "role": "member", "projects": []}]}]
    });
    let policy = json!({ "orgId": "org_1", "policies": { "agent": { "version": 1, "publishedAt": 1, "publishedBy": {"id": "u0", "name": "Admin", "email": null},
        "json": { "highRisk": [
            { "action": "work.send*", "appliesTo": "Everyone", "decision": "admin", "routeTo": "admins", "slaMinutes": 30 },
            { "action": "work.edit*", "appliesTo": "Everyone", "decision": "admin", "routeTo": "admins", "slaMinutes": 30 },
            { "action": "work.purge*", "appliesTo": "Everyone", "decision": "admin", "routeTo": "admins", "slaMinutes": 30 }
        ] } } } });
    let (s1, s2) = (state.clone(), state.clone());
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(move || { let me = me.clone(); async move { Json(me) } }))
        .route("/portal/v1/orgs/{org}/policy", get(move || { let p = policy.clone(); async move { Json(p) } }))
        .route("/portal/v1/orgs/{org}/skills", get(|| async { Json(json!({"skills": []})) }))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|| async { Json(json!({"items": []})) }))
        .route("/portal/v1/catalog", get(|| async { Json(json!([])) }))
        .route("/portal/v1/orgs/{org}/agent-requests", post(move |Json(b): Json<Value>| { let s = s1.clone(); async move {
            let mut created = s.created.lock().unwrap();
            created.push(b);
            Json(json!({ "request": { "id": format!("areq_{}", created.len()), "status": "pending" } }))
        }}))
        .route("/portal/v1/agent-requests/{id}", get(move |AxPath(id): AxPath<String>| { let s = s2.clone(); async move {
            let (status, allowed_for) = match s.answers.lock().unwrap().get(&id).cloned() {
                Some(a) => a,
                None => (s.status.lock().unwrap().clone(), None),
            };
            let status = if status.is_empty() { "pending".to_string() } else { status };
            Json(json!({ "request": { "id": id, "status": status, "allowedFor": allowed_for, "note": "Fine this once" } }))
        }}));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_portal_admins_yes_covers_one_request_and_makes_no_rule() {
    let t = T::start().await;
    let portal = Arc::new(Portal::default());
    let url = fake_portal(portal.clone()).await;
    let (st, acct) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": url, "email": "ada@acme.test", "password": "right"}))).await;
    assert_eq!(st, 200, "{acct}");
    let acct_id = acct["id"].as_str().unwrap().to_string();
    let (st, r) = t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": acct_id, "org": "org_1", "workspace": format!("{acct_id}/ws_e")}))).await;
    assert_eq!(st, 200, "{r}");
    let agent = t.agent().await;

    let id = t.asked(&agent, "work.send.v1", json!({ "to": "ops@example.com", "text": "report" }), "run_1").await;
    let (_, req) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
    assert_eq!(req["routedTo"], "org:org_1", "{req}");
    // The person cannot decide it on the Mac; the admins do, in the Portal.
    let (st, r) = t.decide(&id, json!({ "decision": "allow_once" })).await;
    assert_eq!(st, 403, "{r}");

    // The Portal gets the Mac's card (its preview redacted) and the Mac's name, for "Asked by Ada on studio-mac".
    for _ in 0..100 {
        if !portal.created.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let sent = portal.created.lock().unwrap().first().cloned().expect("routed to the org's admins");
    assert_eq!(sent["detail"]["card"]["v"], 1, "{sent}");
    assert_eq!(sent["detail"]["card"]["kind"], "send", "{sent}");
    assert!(sent["detail"]["device"].as_str().is_some_and(|d| !d.is_empty()), "{sent}");

    // The admin allows it: that one request, as the org, and no rule on this Mac.
    *portal.status.lock().unwrap() = "allowed".into();
    let mut decided = Value::Null;
    for _ in 0..200 {
        let (_, r) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
        if r["status"] != "pending" {
            decided = r;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!((decided["status"].as_str(), decided["decision"].as_str(), decided["decidedBy"].as_str()), (Some("allowed"), Some("allow_once"), Some("org:org_1")), "{decided}");
    assert!(t.rules().await.is_empty(), "an admin's decision makes no rule");
    let (_, trust) = t.sh("GET", "/api/v1/trust", None).await;
    assert!(trust["lines"].as_array().into_iter().flatten().all(|l| l["source"] != "local" || !l["id"].as_str().unwrap_or_default().starts_with("rule:")), "{trust}");
    // and the same call asks again
    t.asked(&agent, "work.send.v1", json!({ "to": "ops@example.com", "text": "report again" }), "run_1").await;
    t.host.stop().await.unwrap();
}

/// A host signed in to the fake Portal, in the org's context, with the agent installed: the agent's token.
async fn in_org(t: &T, portal: &Arc<Portal>) -> String {
    let url = fake_portal(portal.clone()).await;
    let (st, acct) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": url, "email": "ada@acme.test", "password": "right"}))).await;
    assert_eq!(st, 200, "{acct}");
    let acct_id = acct["id"].as_str().unwrap().to_string();
    let (st, r) = t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": acct_id, "org": "org_1", "workspace": format!("{acct_id}/ws_e")}))).await;
    assert_eq!(st, 200, "{r}");
    t.agent().await
}

/// The `n`th request the host sent to the Portal (1-based), once it arrives.
async fn sent(portal: &Portal, n: usize) -> Value {
    for _ in 0..100 {
        if let Some(v) = portal.created.lock().unwrap().get(n - 1).cloned() {
            return v;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("request {n} was not routed to the org's admins");
}

/// The host request once it is no longer pending.
async fn settled(t: &T, id: &str) -> Value {
    for _ in 0..200 {
        let (_, r) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
        if r["status"] != "pending" {
            return r;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the admin's answer never decided {id}");
}

/// The agent calls `action` in `task`: the host's answer (`pending` when it asks).
async fn invoke(t: &T, agent: &str, action: &str, input: Value, task: &str) -> Value {
    let (st, r) = call("POST", format!("{}/api/v1/cap/actions.invoke/invoke", t.host.url()), agent, Some(json!({ "action": action, "input": input, "task": task }))).await;
    assert_eq!(st, 200, "{r}");
    r
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_portal_admins_yes_for_the_task_is_the_cards_task_yes_and_makes_no_rule() {
    let t = T::start().await;
    let portal = Arc::new(Portal::default());
    let agent = in_org(&t, &portal).await;

    // A low-risk edit: the Mac's card offers "Allow for this task", and the Portal gets that card.
    let id = t.asked(&agent, "work.edit.v1", json!({ "path": "/srv/docs/plan.md", "text": "one" }), "run_7").await;
    let card = sent(&portal, 1).await["detail"]["card"].clone();
    let task = card["offers"].as_array().into_iter().flatten().find(|o| o["id"] == "task").cloned().unwrap_or_default();
    assert_eq!(task["decision"].as_str(), Some("allow_task"), "{card}");

    portal.answer("areq_1", "allowed", Some("task"));
    let decided = settled(&t, &id).await;
    assert_eq!((decided["status"].as_str(), decided["decision"].as_str(), decided["decidedBy"].as_str()), (Some("allowed"), Some("allow_task"), Some("org:org_1")), "{decided}");
    assert!(t.rules().await.is_empty(), "an admin's yes for the task makes no rule");

    // The rest of that task runs without asking; another task asks the admins again.
    assert_ne!(invoke(&t, &agent, "work.edit.v1", json!({ "path": "/srv/docs/plan.md", "text": "two" }), "run_7").await["status"], "pending");
    assert_ne!(invoke(&t, &agent, "work.edit.v1", json!({ "path": "/srv/docs/todo.md", "text": "three" }), "run_7").await["status"], "pending");
    assert_eq!(invoke(&t, &agent, "work.edit.v1", json!({ "path": "/srv/docs/plan.md", "text": "x" }), "run_8").await["status"], "pending");

    // The ledger shows it as this task's yes, given in the Portal, ending within the 8-hour cap.
    let (_, trust) = t.sh("GET", "/api/v1/trust", None).await;
    let line = trust["lines"].as_array().into_iter().flatten().find(|l| l["id"] == format!("req:{id}")).cloned().expect("the task yes is a line");
    assert_eq!((line["source"].as_str(), line["givenVia"].as_str()), (Some("task"), Some("portal")), "{line}");
    assert!(line["expiresAt"].as_i64().unwrap() <= line["givenAt"].as_i64().unwrap() + 8 * 3_600_000, "{line}");
    assert!(trust["lines"].as_array().into_iter().flatten().all(|l| !l["id"].as_str().unwrap_or_default().starts_with("rule:")), "{trust}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_portal_admins_yes_for_the_task_keeps_the_place_the_card_binds() {
    let t = T::start().await;
    let portal = Arc::new(Portal::default());
    let agent = in_org(&t, &portal).await;

    // A send to one recipient: the card offers the task yes for that recipient only (T·).
    let id = t.asked(&agent, "work.send.v1", json!({ "to": "ops@acme.test", "text": "one" }), "run_3").await;
    let card = sent(&portal, 1).await["detail"]["card"].clone();
    let task = card["offers"].as_array().into_iter().flatten().find(|o| o["id"] == "task").cloned().unwrap_or_default();
    assert_eq!((task["decision"].as_str(), task["bound"].as_str()), (Some("allow_task_where"), Some("ops@acme.test")), "{card}");

    portal.answer("areq_1", "allowed", Some("task"));
    let decided = settled(&t, &id).await;
    assert_eq!((decided["decision"].as_str(), decided["decidedBy"].as_str()), (Some("allow_task_where"), Some("org:org_1")), "{decided}");
    assert!(t.rules().await.is_empty());

    // That recipient in that task only.
    assert_ne!(invoke(&t, &agent, "work.send.v1", json!({ "to": "ops@acme.test", "text": "two" }), "run_3").await["status"], "pending");
    assert_eq!(invoke(&t, &agent, "work.send.v1", json!({ "to": "boss@acme.test", "text": "two" }), "run_3").await["status"], "pending");
    assert_eq!(invoke(&t, &agent, "work.send.v1", json!({ "to": "ops@acme.test", "text": "two" }), "run_4").await["status"], "pending");
    let (_, trust) = t.sh("GET", "/api/v1/trust", None).await;
    let line = trust["lines"].as_array().into_iter().flatten().find(|l| l["id"] == format!("req:{id}")).cloned().expect("the task yes is a line");
    assert_eq!(line["where"].as_str(), Some("ops@acme.test"), "{line}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_portal_answer_for_the_task_is_allow_once_where_the_card_offers_no_task_yes() {
    let t = T::start().await;
    let portal = Arc::new(Portal::default());
    let agent = in_org(&t, &portal).await;

    // A purge is a high-risk delete: its card offers Allow once and Don't allow only.
    let id = t.asked(&agent, "work.purge.v1", json!({ "path": "/srv/docs/old.md" }), "run_9").await;
    let card = sent(&portal, 1).await["detail"]["card"].clone();
    assert!(card["offers"].as_array().into_iter().flatten().all(|o| o["id"] != "task"), "{card}");

    // Even if a Portal says "task", the Mac gives only what its card offers: this one request.
    portal.answer("areq_1", "allowed", Some("task"));
    let decided = settled(&t, &id).await;
    assert_eq!((decided["decision"].as_str(), decided["decidedBy"].as_str()), (Some("allow_once"), Some("org:org_1")), "{decided}");
    assert!(t.rules().await.is_empty());
    // The agent's retry uses the once-yes; the next call asks again.
    assert_ne!(invoke(&t, &agent, "work.purge.v1", json!({ "path": "/srv/docs/old.md" }), "run_9").await["status"], "pending");
    assert_eq!(invoke(&t, &agent, "work.purge.v1", json!({ "path": "/srv/docs/old.md" }), "run_9").await["status"], "pending");
    let (_, trust) = t.sh("GET", "/api/v1/trust", None).await;
    assert!(trust["lines"].as_array().into_iter().flatten().all(|l| l["id"] != format!("req:{id}")), "a once-yes is no line: {trust}");
    t.host.stop().await.unwrap();
}
