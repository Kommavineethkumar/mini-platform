//! Wave 7 lane 7D on a real host (port 0): questions, first action per site, org policy and team skills (fake
//! portal), the MCP client against a fake stdio server, and `vault/fill {requestId}` for HTTP-auth prompts.

use axum::extract::Path as AxPath;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, Context, HostEnv, InstalledApp, MiniResult, SideEffect, WorkerExecutor};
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

/// Stands in for the desktop's `host.webview`: records `answerAuth`.
#[derive(Default)]
struct FakeWebview {
    seen: Mutex<Vec<(Actor, Value)>>,
}
struct WebviewCap(Arc<FakeWebview>);
impl Capability for WebviewCap {
    fn id(&self) -> &'static str {
        "host.webview"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["answerAuth"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::Local
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let me = self.0.clone();
        Box::pin(async move {
            me.seen.lock().unwrap().push((call.actor.clone(), call.args.clone()));
            Ok(CapOutput::Json(json!({ "ok": true })))
        })
    }
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    let body_bytes = serde_json::to_vec(&body.clone().unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                "DELETE" => a.delete(&url).header("Authorization", &token).call(),
                "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
                _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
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
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    webview: Arc<FakeWebview>,
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let webview = Arc::new(FakeWebview::default());
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Ok200)).capability(Arc::new(WebviewCap(webview.clone()))).build().unwrap().serve().await.unwrap();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        T { shell: host.shell_token.clone(), host, dir, webview }
    }
    async fn go(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), tok, body).await
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        self.go(m, p, &self.shell, body).await
    }
    /// Installs `manifest` granting `grants`; returns an app token.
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
    /// A capability call by an app token (`actions.invoke` ops).
    async fn cap(&self, tok: &str, cap: &str, op: &str, body: Value) -> (u16, Value) {
        self.go("POST", &format!("/api/v1/cap/{cap}/{op}"), tok, Some(body)).await
    }
    async fn decide(&self, id: &str, body: Value) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/requests/{id}/decide"), Some(body)).await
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
    async fn shop(&self) -> String {
        self.install(
            json!({
                "schema": "mini.app/v1", "id": "dev.test.shop", "name": "Shop", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
                "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
                "actions": [{"id": "shop.visit.v1", "title": "Visit", "sideEffect": "external", "handler": "worker",
                             "input": {"type": "object", "properties": {"url": {"type": "string"}}}},
                            {"id": "shop.note.v1", "title": "Note", "sideEffect": "local", "handler": "worker",
                             "input": {"type": "object", "properties": {"text": {"type": "string"}}}}],
                "capabilities": [{"id": "storage.kv", "reason": "x"}]
            }),
            &["storage.kv"],
        )
        .await
    }
}

fn pending(r: &Value) -> bool {
    r["status"] == "pending"
}

// ---------------------------------------------------------------- questions

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn questions_are_asked_answered_cancelled_and_expire() {
    let t = T::start().await;
    let agent = t.agent().await;
    let other = t.shop().await;
    let ask = |body: Value| t.cap(&agent, "actions.invoke", "ask", body);

    // validation
    for bad in [
        json!({"task": "run_1", "prompt": ""}),
        json!({"task": "run_1", "prompt": "Which?"}),
        json!({"task": "run_1", "prompt": "x".repeat(1001), "allowText": true}),
        json!({"task": "run_1", "prompt": "Which?", "choices": (0..9).map(|i| json!({"id": format!("c{i}"), "label": "x"})).collect::<Vec<_>>()}),
        json!({"task": "run_1", "prompt": "Which?", "choices": [{"id": "a", "label": "A"}, {"id": "a", "label": "B"}]}),
        json!({"task": "run_1", "prompt": "Which?", "choices": [{"id": "bad id!", "label": "A"}]}),
        json!({"task": "run_1", "prompt": "Which?", "allowText": true, "waitFor": {"kind": "nope"}}),
    ] {
        let (st, r) = ask(bad.clone()).await;
        assert_eq!(st, 400, "{bad} -> {r}");
    }
    // only agent-actor apps may ask
    let (st, _) = t.cap(&other, "actions.invoke", "ask", json!({"task": "run_1", "prompt": "Hi?", "allowText": true})).await;
    assert!(st == 403 || st == 400 || st == 404, "a plain app cannot ask (got {st})");

    // choices + text
    let (st, a) = ask(json!({"task": "run_1", "prompt": "Which account?", "choices": [{"id": "work", "label": "Work"}, {"id": "home", "label": "Home"}], "allowText": true})).await;
    assert_eq!(st, 200, "{a}");
    let id = a["request"].as_str().unwrap().to_string();
    let exp = a["expiresAt"].as_i64().unwrap();
    assert!((exp - mini_contract::now_ms() - 30 * 60_000).abs() < 10_000, "expires in 30 minutes");
    let (_, req) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
    assert_eq!((req["kind"].as_str(), req["risk"].as_str(), req["task"].as_str()), (Some("question"), Some("low"), Some("run_1")), "{req}");
    assert_eq!(req["summary"], "Which account?");
    assert_eq!(req["detail"]["choices"][1], json!({"id": "home", "label": "Home"}));
    // the asker sees it pending; another app does not see it at all
    let (_, w) = t.cap(&agent, "actions.invoke", "wait", json!({"request": id, "timeoutMs": 50})).await;
    assert!(pending(&w), "{w}");
    let (st, _) = t.cap(&other, "actions.invoke", "wait", json!({"request": id, "timeoutMs": 50})).await;
    assert!(st == 403 || st == 404, "{st}");
    // wrong decisions
    for bad in [json!({"decision": "allow_once"}), json!({"decision": "allow_task_site"}), json!({"decision": "answer"}), json!({"decision": "answer", "answer": {"choiceId": "nope"}}), json!({"decision": "answer", "answer": {"text": "x".repeat(2001)}})] {
        let (st, r) = t.decide(&id, bad.clone()).await;
        assert_eq!(st, 400, "{bad} -> {r}");
    }
    // an app token cannot decide
    let (st, _) = t.go("POST", &format!("/api/v1/requests/{id}/decide"), &agent, Some(json!({"decision": "answer", "answer": {"choiceId": "work"}}))).await;
    assert!(st == 403 || st == 401, "{st}");
    let (st, r) = t.decide(&id, json!({"decision": "answer", "answer": {"choiceId": "work", "text": "the first one"}})).await;
    assert_eq!(st, 200, "{r}");
    let (_, w) = t.cap(&agent, "actions.invoke", "wait", json!({"request": id, "timeoutMs": 1000})).await;
    assert_eq!((w["status"].as_str(), w["decision"].as_str()), (Some("allowed"), Some("answer")), "{w}");
    assert_eq!(w["detail"]["answer"], json!({"choiceId": "work", "text": "the first one"}));
    assert_eq!(w["answer"], json!({"choiceId": "work", "text": "the first one"}), "request.answer");
    // a second decision is refused
    let (st, _) = t.decide(&id, json!({"decision": "deny"})).await;
    assert!(st == 409 || st == 400, "{st}");
    // the activity log has the question and the decision, never the answer text
    let (_, act) = t.sh("GET", "/api/v1/activity?limit=50", None).await;
    let log = act.to_string();
    assert!(log.contains("actions.invoke/ask") && log.contains("Which account?") && log.contains("Answered: Which account?"), "{log}");
    assert!(!log.contains("the first one"), "answer text stays out of the activity log");

    // cancel
    let (_, a) = ask(json!({"task": "run_1", "prompt": "Proceed?", "allowText": true})).await;
    let id2 = a["request"].as_str().unwrap().to_string();
    t.decide(&id2, json!({"decision": "deny"})).await;
    let (_, w) = t.cap(&agent, "actions.invoke", "wait", json!({"request": id2, "timeoutMs": 1000})).await;
    assert_eq!(w["status"], "denied", "{w}");

    // tab hand-off: Done
    let (_, a) = ask(json!({"task": "run_1", "prompt": "Sign in to the shop, then press Done.", "waitFor": {"kind": "sign-in", "tabId": "t1"}})).await;
    let id3 = a["request"].as_str().unwrap().to_string();
    let (_, req) = t.sh("GET", &format!("/api/v1/requests/{id3}"), None).await;
    assert_eq!(req["detail"]["waitFor"]["kind"], "sign-in");
    assert_eq!(req["detail"]["waitFor"]["appId"], "dev.test.agent", "waitFor.appId defaults to the caller");
    let (st, _) = t.decide(&id3, json!({"decision": "answer", "answer": {"text": "nope"}})).await;
    assert_eq!(st, 400, "a hand-off is answered with done");
    let (st, r) = t.decide(&id3, json!({"decision": "answer", "answer": {"done": true}})).await;
    assert_eq!(st, 200, "{r}");

    // ending the run expires its open questions
    let (_, a) = ask(json!({"task": "run_2", "prompt": "Still there?", "allowText": true})).await;
    let id4 = a["request"].as_str().unwrap().to_string();
    let (st, _) = t.cap(&agent, "actions.invoke", "endTask", json!({"task": "run_2"})).await;
    assert_eq!(st, 200);
    let (_, w) = t.cap(&agent, "actions.invoke", "wait", json!({"request": id4, "timeoutMs": 500})).await;
    assert_eq!(w["status"], "expired", "{w}");
    let (st, r) = ask(json!({"task": "run_2", "prompt": "After the end?", "allowText": true})).await;
    assert_eq!(st, 409, "a finished run cannot ask: {r}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- first action per site

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn allow_task_site_covers_that_host_for_that_task_only() {
    let t = T::start().await;
    let agent = t.agent().await;
    t.shop().await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "ask"}))).await;
    let visit = |task: &str, url: &str| t.cap(&agent, "actions.invoke", "invoke", json!({"action": "shop.visit.v1", "input": {"url": url}, "task": task}));

    let (st, r) = visit("run_a", "https://Shop.Example/cart?x=1").await;
    assert_eq!((st, r["status"].as_str()), (200, Some("pending")), "{r}");
    let id = r["request"].as_str().unwrap().to_string();
    let (_, req) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
    assert_eq!((req["detail"]["whereKind"].as_str(), req["detail"]["where"].as_str()), (Some("site"), Some("shop.example")), "{req}");
    let (st, r) = t.decide(&id, json!({"decision": "allow_task_site"})).await;
    assert_eq!(st, 200, "{r}");

    // same host, same task, any input: runs without asking
    for url in ["https://shop.example/checkout", "http://shop.example:8080/other?y=2"] {
        let (_, r) = visit("run_a", url).await;
        assert_eq!(r["status"], "ok", "{url}: {r}");
    }
    // another host, another task, another app's `www.` host: ask again
    for (task, url) in [("run_a", "https://www.shop.example/"), ("run_a", "https://evil.example/"), ("run_b", "https://shop.example/")] {
        let (_, r) = visit(task, url).await;
        assert!(pending(&r), "{task} {url}: {r}");
    }
    // not consumed, and it ends with the task
    let (st, _) = t.cap(&agent, "actions.invoke", "endTask", json!({"task": "run_a"})).await;
    assert_eq!(st, 200);
    let (_, r) = visit("run_a", "https://shop.example/").await;
    assert!(pending(&r), "ended with the task: {r}");

    // not a site request, so the decision is refused
    let (_, q) = t.cap(&agent, "actions.invoke", "ask", json!({"task": "run_c", "prompt": "Hm?", "allowText": true})).await;
    let (st, r) = t.decide(q["request"].as_str().unwrap(), json!({"decision": "allow_task_site"})).await;
    assert_eq!(st, 400, "{r}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- org policy and team skills

#[derive(Default)]
struct PortalState {
    policy: Mutex<Value>,
    skills: Mutex<Value>,
    /// Skills published to a workspace or project, by `workspace:<id>` / `project:<id>`; a missing key is a 403.
    scoped: Mutex<Value>,
    role: Mutex<String>,
}

async fn fake_portal(state: Arc<PortalState>) -> (String, tokio::sync::oneshot::Sender<()>) {
    let role = state.role.lock().unwrap().clone();
    let role = if role.is_empty() { "member".to_string() } else { role };
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": role, "workspaces": [{"id": "ws_e", "name": "Engineering", "role": "member", "projects": [{"id": "p_a", "slug": "a", "name": "A", "role": "member"}, {"id": "p_b", "slug": "b", "name": "B", "role": "member"}]}]}]
    });
    let (s1, s2, s3, s4) = (state.clone(), state.clone(), state.clone(), state.clone());
    let scoped = |s: Arc<PortalState>, key: String| match s.scoped.lock().unwrap().get(&key) {
        Some(list) => Json(json!({"skills": list})).into_response(),
        None => StatusCode::FORBIDDEN.into_response(),
    };
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(move || { let me = me.clone(); async move { Json(me) } }))
        .route("/portal/v1/orgs/{org}/policy", get(move |AxPath(org): AxPath<String>| { let s = s1.clone(); async move {
            if org != "org_1" { return StatusCode::NOT_FOUND.into_response(); }
            Json(json!({"orgId": "org_1", "policies": s.policy.lock().unwrap().clone()})).into_response()
        }}))
        .route("/portal/v1/orgs/{org}/skills", get(move |AxPath(_org): AxPath<String>| { let s = s2.clone(); async move { Json(json!({"skills": s.skills.lock().unwrap().clone()})) } }))
        .route("/portal/v1/workspaces/{w}/skills", get(move |AxPath(w): AxPath<String>| { let s = s3.clone(); async move { scoped(s, format!("workspace:{w}")) } }))
        .route("/portal/v1/projects/{p}/skills", get(move |AxPath(p): AxPath<String>| { let s = s4.clone(); async move { scoped(s, format!("project:{p}")) } }))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|| async { Json(json!({"items": []})) }))
        .route("/portal/v1/catalog", get(|| async { Json(json!([])) }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move { axum::serve(listener, app).with_graceful_shutdown(async { let _ = rx.await; }).await.unwrap() });
    (format!("http://{addr}"), tx)
}

fn pol(json: Value) -> Value {
    json!({"version": 1, "publishedAt": 1, "publishedBy": {"id": "u0", "name": "Admin", "email": null}, "json": json})
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn org_policy_is_cached_enforced_in_the_org_and_team_skills_are_listed() {
    let t = T::start().await;
    let state = Arc::new(PortalState::default());
    *state.policy.lock().unwrap() = json!({
        "agent": pol(json!({"allowFull": false, "highRisk": [{"action": "shop.visit*", "appliesTo": "Everyone", "decision": "blocked", "routeTo": "approvers", "slaMinutes": 30}]})),
        "devices": pol(json!({"minVersion": "99.0.0"})),
        "dashboard": pol(json!({"startPage": "dashboard", "inlineApprovals": "off"})),
        "browser": pol(json!({"httpsOnly": true, "blockedDomains": ["bad.example"], "downloads": "block"})),
    });
    *state.skills.lock().unwrap() = json!([{"name": "release-notes", "description": "How we write release notes", "version": 3, "bytes": 12, "body": "# Notes\nBe brief.", "publishedBy": {"id": "u0", "name": "Admin"}, "publishedAt": 1}]);
    let (portal_url, stop_portal) = fake_portal(state.clone()).await;
    t.shop().await;

    // local workspace first: no org, no policy
    let (_, p) = t.sh("GET", "/api/v1/policy?context=current", None).await;
    assert_eq!(p["org"], Value::Null, "{p}");
    assert_eq!(p["policy"], json!({}));

    let (st, acct) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "right"}))).await;
    assert_eq!(st, 200, "{acct}");
    let acct_id = acct["id"].as_str().unwrap().to_string();
    let ws = format!("{acct_id}/ws_e");
    let (st, r) = t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": acct_id, "org": "org_1", "workspace": ws}))).await;
    assert_eq!(st, 200, "{r}");
    let agent = t.agent().await;

    let (st, p) = t.sh("GET", "/api/v1/policy?context=current", None).await;
    assert_eq!(st, 200, "{p}");
    assert_eq!(p["org"], "org_1");
    assert_eq!(p["policy"]["agent"]["allowFull"], false);
    assert_eq!(p["policy"]["dashboard"], json!({"startPage": "dashboard", "inlineApprovals": "off"}));
    assert_eq!(p["policy"]["browser"]["downloads"], "block");
    assert_eq!(p["enforcement"]["agent.allowFull"], "host");
    assert_eq!(p["enforcement"]["browser.httpsOnly"], "app");
    assert_eq!(p["enforcement"]["agent.domains"], "host");
    assert_eq!(p["enforcement"]["browser.allowExtensions"], "none");
    assert_eq!(p["stale"], false);
    assert!(p["warnings"][0]["message"].as_str().unwrap().contains("99.0.0"), "{p}");
    // an app token can read it too (Browser and Dashboard enforce their own keys)
    let (st, p2) = t.go("GET", "/api/v1/policy?context=current", &agent, None).await;
    assert_eq!(st, 200);
    assert_eq!(p2["policy"]["browser"]["blockedDomains"][0], "bad.example");

    // team skills are listed with the portal's version
    let (_, sk) = t.sh("GET", "/api/v1/skills", None).await;
    let team = sk.as_array().map(|a| a.to_vec()).or_else(|| sk["skills"].as_array().cloned()).unwrap_or_default();
    let s = team.iter().find(|s| s["id"] == "team:org_1:release-notes").unwrap_or_else(|| panic!("team skill listed: {sk}"));
    assert_eq!(s["source"], "team:org_1");
    assert_eq!(s["version"], 3);
    assert_eq!(s["scope"], "org");
    assert_eq!(s["shadowed"], false, "the workspace has no release-notes of its own: {sk}");

    // full mode is capped at ask for the agent in this org; a blocked high-risk rule denies
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "full"}))).await;
    let (_, r) = t.cap(&agent, "actions.invoke", "invoke", json!({"action": "shop.visit.v1", "input": {"url": "https://ok.example"}, "task": "run_1"})).await;
    assert!(pending(&r) || r["status"] == "denied", "full mode is not allowed by the org: {r}");
    assert_eq!(r["status"], "denied", "highRisk blocked rule wins: {r}");
    assert!(r["error"]["message"].as_str().unwrap_or_default().contains("organisation"), "{r}");
    // the person is not limited by agent policy
    let (st, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "shop.visit.v1", "input": {"url": "https://ok.example"}}))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "ok", "{r}");

    // the cache survives the portal going away
    let _ = stop_portal.send(());
    tokio::time::sleep(Duration::from_millis(200)).await;
    let (_, p) = t.sh("POST", "/api/v1/policy/refresh", None).await;
    assert_eq!(p["policy"]["agent"]["allowFull"], false, "offline: the cached policy still applies: {p}");

    // back in the local workspace nothing applies
    let local = t.sh("GET", "/api/v1/contexts", None).await.1["local"][0]["id"].as_str().unwrap().to_string();
    let (st, r) = t.sh("PUT", "/api/v1/contexts/active", Some(json!({"workspace": local}))).await;
    assert_eq!(st, 200, "{r}");
    let (_, p) = t.sh("GET", "/api/v1/policy?context=current", None).await;
    assert_eq!(p["policy"], json!({}));
    t.host.stop().await.unwrap();
}

async fn skill_list(t: &T) -> Vec<Value> {
    let (_, v) = t.sh("GET", "/api/v1/skills", None).await;
    v.as_array().cloned().or_else(|| v["skills"].as_array().cloned()).unwrap_or_default()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn workspace_and_project_skills_follow_the_context_and_never_cross_projects() {
    let t = T::start().await;
    let state = Arc::new(PortalState::default());
    let sk = |name: &str, v: i64, body: &str| json!({"name": name, "description": format!("{name} v{v}"), "version": v, "bytes": body.len(), "body": body});
    *state.skills.lock().unwrap() = json!([sk("style", 1, "org style"), sk("triage", 2, "org triage")]);
    *state.scoped.lock().unwrap() = json!({
        "workspace:ws_e": [sk("style", 4, "workspace style")],
        "project:p_a": [sk("triage", 7, "project A triage"), sk("a-only", 1, "secret to A")],
        // p_b publishes nothing; a missing key would be a 403, an empty list is "visible, nothing published"
        "project:p_b": [],
    });
    let (portal_url, _stop) = fake_portal(state.clone()).await;
    let (_, acct) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "right"}))).await;
    let acct_id = acct["id"].as_str().unwrap().to_string();
    let ws = format!("{acct_id}/ws_e");
    let live = |all: &[Value], name: &str| all.iter().find(|s| s["name"] == name && s["shadowed"] == false).cloned();

    // workspace context: the workspace's style wins over the org's, the org's triage stays
    t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": acct_id, "org": "org_1", "workspace": ws}))).await;
    let all = skill_list(&t).await;
    let style = live(&all, "style").unwrap_or_else(|| panic!("{all:?}"));
    assert_eq!((style["scope"].as_str(), style["scopeId"].as_str(), style["version"].as_i64()), (Some("workspace"), Some("ws_e"), Some(4)), "{all:?}");
    assert_eq!(style["id"], "team:org_1:workspace:ws_e:style");
    let org_style = all.iter().find(|s| s["id"] == "team:org_1:style").expect("the org's copy is still listed");
    assert_eq!(org_style["shadowed"], true);
    assert_eq!(live(&all, "triage").unwrap()["scope"], "org");
    assert!(live(&all, "a-only").is_none(), "a project's skill is not visible from its workspace: {all:?}");

    // project A: its own triage wins, and its private skill shows
    let (st, r) = t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": acct_id, "org": "org_1", "workspace": ws, "project": "p_a"}))).await;
    assert_eq!(st, 200, "{r}");
    let all = skill_list(&t).await;
    let triage = live(&all, "triage").unwrap();
    assert_eq!((triage["scope"].as_str(), triage["version"].as_i64()), (Some("project"), Some(7)), "{all:?}");
    assert_eq!(live(&all, "a-only").unwrap()["id"], "team:org_1:project:p_a:a-only");
    assert_eq!(live(&all, "style").unwrap()["scope"], "workspace", "the workspace still applies inside the project");
    let (st, body) = t.sh("GET", "/api/v1/skills/read?id=team:org_1:project:p_a:a-only", None).await;
    assert_eq!(st, 200, "{body}");
    assert_eq!((body["body"].as_str(), body["scope"].as_str(), body["version"].as_i64()), (Some("secret to A"), Some("project"), Some(1)));

    // project B never inherits project A's skills, by name or by id
    t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": acct_id, "org": "org_1", "workspace": ws, "project": "p_b"}))).await;
    let all = skill_list(&t).await;
    assert!(all.iter().all(|s| s["scopeId"] != "p_a"), "{all:?}");
    assert_eq!(live(&all, "triage").unwrap()["scope"], "org");
    let (st, _) = t.sh("GET", "/api/v1/skills/read?id=team:org_1:project:p_a:a-only", None).await;
    assert_eq!(st, 404);

    // losing access to project A on the portal drops its cached skills at the next refresh
    state.scoped.lock().unwrap().as_object_mut().unwrap().remove("project:p_a");
    t.sh("POST", "/api/v1/policy/refresh", None).await;
    t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": acct_id, "org": "org_1", "workspace": ws, "project": "p_a"}))).await;
    let all = skill_list(&t).await;
    assert!(live(&all, "a-only").is_none(), "{all:?}");
    assert_eq!(live(&all, "triage").unwrap()["scope"], "org");
    t.host.stop().await.unwrap();
}

/// `?workspace=&project=` names a run's context without switching the active one (what the Agent does for a run):
/// the host completes `org` from the account tree, picks up later portal changes at the next refresh, and never
/// takes a project outside its own workspace.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn skills_listed_for_a_named_context_use_its_org_and_follow_portal_changes() {
    let t = T::start().await;
    let agent = t.agent().await;
    let state = Arc::new(PortalState::default());
    let sk = |name: &str, v: i64, body: &str| json!({"name": name, "description": format!("{name} v{v}"), "version": v, "bytes": body.len(), "body": body});
    *state.skills.lock().unwrap() = json!([sk("triage", 1, "org triage")]);
    *state.scoped.lock().unwrap() = json!({"workspace:ws_e": [], "project:p_a": [sk("weekly", 1, "weekly report")], "project:p_b": []});
    let (portal_url, _stop) = fake_portal(state.clone()).await;
    let (_, acct) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "right"}))).await;
    let acct_id = acct["id"].as_str().unwrap().to_string();
    // the active context stays local; only the query names the org's workspace and project
    let local = t.sh("GET", "/api/v1/contexts", None).await.1["local"][0]["id"].as_str().unwrap().to_string();
    t.sh("PUT", "/api/v1/contexts/active", Some(json!({"workspace": local}))).await;
    let q = |project: &str| format!("/api/v1/skills?workspace={acct_id}%2Fws_e&project={project}");
    let list = |tok: String, path: String| {
        let t = &t;
        async move {
            let (st, v) = t.go("GET", &path, &tok, None).await;
            assert_eq!(st, 200, "{v}");
            v["skills"].as_array().cloned().unwrap_or_default()
        }
    };
    let by_name = |all: &[Value], name: &str| all.iter().find(|s| s["name"] == name && s["shadowed"] == false).cloned();

    for tok in [t.shell.clone(), agent.clone()] {
        let all = list(tok.clone(), q("p_a")).await;
        assert_eq!(by_name(&all, "triage").map(|s| s["version"].clone()), Some(json!(1)), "{all:?}");
        assert_eq!(by_name(&all, "weekly").map(|s| s["id"].clone()), Some(json!("team:org_1:project:p_a:weekly")), "{all:?}");
        let (st, body) = t.go("GET", &format!("/api/v1/skills/read?id=team:org_1:project:p_a:weekly&workspace={acct_id}%2Fws_e&project=p_a"), &tok, None).await;
        assert_eq!((st, body["body"].as_str()), (200, Some("weekly report")), "{body}");
    }
    // a project that is not in the named workspace takes no team skills, even from the shell
    let all = list(t.shell.clone(), q("p_zz")).await;
    assert!(all.iter().all(|s| s["source"] != "team:org_1"), "{all:?}");

    // republish at the org and retract at the project on the portal: the next refresh shows both, no rejoin
    *state.skills.lock().unwrap() = json!([sk("triage", 2, "org triage v2")]);
    state.scoped.lock().unwrap()["project:p_a"] = json!([]);
    t.sh("POST", "/api/v1/policy/refresh", None).await;
    let all = list(agent.clone(), q("p_a")).await;
    assert_eq!(by_name(&all, "triage").map(|s| s["version"].clone()), Some(json!(2)), "{all:?}");
    assert!(by_name(&all, "weekly").is_none(), "{all:?}");
    t.host.stop().await.unwrap();
}

async fn agent_in_org(role: &str, policy: Value) -> (T, String, tokio::sync::oneshot::Sender<()>) {
    let t = T::start().await;
    let state = Arc::new(PortalState::default());
    *state.policy.lock().unwrap() = policy;
    *state.role.lock().unwrap() = role.to_string();
    let (portal_url, stop_portal) = fake_portal(state).await;
    t.shop().await;
    let (_, acct) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "right"}))).await;
    let acct_id = acct["id"].as_str().unwrap().to_string();
    t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": acct_id, "org": "org_1", "workspace": format!("{acct_id}/ws_e")}))).await;
    let agent = t.agent().await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "full"}))).await;
    (t, agent, stop_portal)
}

async fn visit_as_agent(t: &T, agent: &str) -> Value {
    t.cap(agent, "actions.invoke", "invoke", json!({"action": "shop.note.v1", "input": {"text": "hi"}, "task": "run_1"})).await.1
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn modes_the_org_switched_off_step_down_to_the_next_one() {
    // Ask and Full off: only Read is left, so nothing that changes anything runs for the agent
    let (t, agent, stop) = agent_in_org("member", json!({"agent": pol(json!({"allowAsk": false, "allowFull": false, "allowRead": true}))})).await;
    let r = visit_as_agent(&t, &agent).await;
    assert_ne!(r["status"], "ok", "{r}");
    // no policy published: Full runs it
    let (t2, agent2, stop2) = agent_in_org("member", json!({})).await;
    assert_eq!(visit_as_agent(&t2, &agent2).await["status"], "ok");
    // Full off, Ask on: asks
    let (t3, agent3, stop3) = agent_in_org("member", json!({"agent": pol(json!({"allowFull": false}))})).await;
    assert!(pending(&visit_as_agent(&t3, &agent3).await));
    for (t, s) in [(t, stop), (t2, stop2), (t3, stop3)] {
        let _ = s.send(());
        t.host.stop().await.unwrap();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_persons_always_allow_rule_does_not_lift_the_orgs_full_ceiling() {
    // Full is off for the org: a rule the person made ("always allow") must not run the agent's action without asking
    let (t, agent, stop) = agent_in_org("member", json!({"agent": pol(json!({"allowFull": false}))})).await;
    let (st, _) = t.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "agent", "actionPattern": "shop.note.v1", "where": "*", "decision": "allow"}))).await;
    assert_eq!(st, 200);
    assert!(pending(&visit_as_agent(&t, &agent).await), "the org's ceiling still asks");
    let _ = stop.send(());
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_persons_broader_deny_still_decides_when_the_ceiling_sets_their_allow_aside() {
    // the specific Allow would beat the broader Deny; the ceiling drops the Allow, so the Deny must decide
    let (t, agent, stop) = agent_in_org("member", json!({"agent": pol(json!({"allowFull": false}))})).await;
    for (pat, d) in [("shop.note.v1", "allow"), ("shop.*", "deny")] {
        let (st, _) = t.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "agent", "actionPattern": pat, "where": "*", "decision": d}))).await;
        assert_eq!(st, 200);
    }
    let r = visit_as_agent(&t, &agent).await;
    assert_eq!(r["status"], "denied", "the person's own Deny is not skipped: {r}");
    let _ = stop.send(());
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_org_that_allows_read_only_refuses_a_side_effect_whatever_the_persons_allow_rule_says() {
    let (t, agent, stop) = agent_in_org("member", json!({"agent": pol(json!({"allowAsk": false, "allowFull": false, "allowRead": true}))})).await;
    let (st, _) = t.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "agent", "actionPattern": "shop.note.v1", "where": "*", "decision": "allow"}))).await;
    assert_eq!(st, 200);
    let r = visit_as_agent(&t, &agent).await;
    assert_eq!(r["status"], "denied", "{r}");
    let _ = stop.send(());
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn without_an_organisation_a_persons_allow_rule_still_runs_the_action_unasked() {
    // unchanged: no organisation, no ceiling. Without the rule the same action asks.
    let t = T::start().await;
    let agent = t.agent().await;
    t.shop().await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "ask"}))).await;
    assert!(pending(&visit_as_agent(&t, &agent).await), "no rule: asks");
    let (st, _) = t.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "agent", "actionPattern": "shop.note.v1", "where": "*", "decision": "allow"}))).await;
    assert_eq!(st, 200);
    assert_eq!(visit_as_agent(&t, &agent).await["status"], "ok");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn full_mode_for_guests_false_takes_full_away_from_guests_only() {
    let policy = json!({"agent": pol(json!({"fullModeForGuests": false}))});
    let (guest, g_agent, s1) = agent_in_org("guest", policy.clone()).await;
    assert!(pending(&visit_as_agent(&guest, &g_agent).await), "a guest is asked");
    let (member, m_agent, s2) = agent_in_org("member", policy).await;
    assert_eq!(visit_as_agent(&member, &m_agent).await["status"], "ok", "a member keeps Full");
    for (t, s) in [(guest, s1), (member, s2)] {
        let _ = s.send(());
        t.host.stop().await.unwrap();
    }
}

// ---------------------------------------------------------------- MCP client

fn fixture() -> String {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tools/fixtures/mcp/fake_mcp_server.py");
    p.canonicalize().unwrap().to_string_lossy().to_string()
}

#[cfg(target_os = "linux")]
fn alive(pid: i64) -> bool {
    match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        Ok(s) => s.rsplit(')').next().map(|r| !r.trim_start().starts_with(['Z', 'X'])).unwrap_or(false),
        Err(_) => false,
    }
}

#[cfg(target_os = "macos")]
fn alive(pid: i64) -> bool {
    let Ok(output) = std::process::Command::new("ps").args(["-o", "state=", "-p", &pid.to_string()]).output() else { return false };
    output.status.success() && String::from_utf8_lossy(&output.stdout).trim().chars().next().is_some_and(|state| state != 'Z' && state != 'X')
}

#[cfg(windows)]
fn alive(pid: i64) -> bool {
    let Ok(output) = std::process::Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/NH"])
        .output() else { return false };
    if !output.status.success() { return false; }
    let s = String::from_utf8_lossy(&output.stdout);
    s.contains(&pid.to_string())
}

async fn wait_dead(pid: i64) -> bool {
    for _ in 0..50 {
        if !alive(pid) {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    false
}

fn text_of(r: &Value) -> String {
    r["output"]["text"].as_str().unwrap_or_default().to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn mcp_tools_round_trip_with_consent_wrapping_secrets_rules_and_cleanup() {
    let t = T::start().await;
    let agent = t.agent().await;
    let pidfile = t.dir.path().join("server.pid");
    let childfile = t.dir.path().join("child.pid");
    let secret = "s3cr3t-Value-42";
    let (st, item) = t.sh("POST", "/api/v1/vault/items", Some(json!({"kind": "login", "title": "MCP token", "site": "mcp.example", "username": "bot", "secret": secret}))).await;
    assert_eq!(st, 200, "{item}");
    let item_id = item["id"].as_str().unwrap().to_string();

    // bad configurations
    for bad in [json!({}), json!({"command": "x", "url": "https://a.example"}), json!({"url": "file:///etc/passwd"})] {
        let (st, _) = t.sh("PUT", "/api/v1/mcp/servers/fake", Some(bad)).await;
        assert_eq!(st, 400);
    }
    let (st, s) = t
        .sh("PUT", "/api/v1/mcp/servers/fake", Some(json!({
            "command": "python3", "args": [fixture(), "--pidfile", pidfile, "--child-pidfile", childfile],
            "env": {"FAKE_TOKEN": format!("vault:{item_id}"), "FAKE_PLAIN": "visible"}
        })))
        .await;
    assert_eq!(st, 200, "{s}");
    assert_eq!(s["status"], "needs_consent", "{s}");
    assert_eq!(s["env"]["FAKE_TOKEN"], format!("vault:{item_id}"), "the reference is shown as written");
    assert!(!pidfile.exists(), "nothing starts until it is used");
    // lazy: the agent cannot call a tool that is not listed yet
    // an agent that uses it first raises one consent request for the server (not for each tool)
    let (_, r) = t.cap(&agent, "actions.invoke", "invoke", json!({"action": "mcp.fake.echo", "input": {"text": "hi"}, "task": "run_1"})).await;
    assert!(pending(&r), "{r}");
    let consent = r["request"].as_str().unwrap().to_string();
    let (_, req) = t.sh("GET", &format!("/api/v1/requests/{consent}"), None).await;
    assert_eq!((req["kind"].as_str(), req["capability"].as_str(), req["detail"]["server"].as_str(), req["detail"]["command"].as_str()), (Some("capability"), Some("mcp"), Some("fake"), Some("python3")), "{req}");
    assert_eq!(req["risk"], "high");
    assert!(!req.to_string().contains(&item_id) || req.to_string().contains(&format!("vault:{item_id}")), "only the reference may appear");
    assert!(!req.to_string().contains(secret));
    let (_, r2) = t.cap(&agent, "actions.invoke", "invoke", json!({"action": "mcp.fake.echo", "input": {"text": "hi"}, "task": "run_1"})).await;
    assert_eq!(r2["request"], req["id"], "asking again does not stack a second consent request");
    assert!(!pidfile.exists(), "still nothing running");

    // the person presses Start: consent + start + list
    let (st, s) = t.sh("POST", "/api/v1/mcp/servers/fake/start", None).await;
    assert_eq!(st, 200, "{s}");
    assert_eq!(s["status"], "running", "{s}");
    let tools: Vec<String> = s["tools"].as_array().unwrap().iter().map(|x| x["action"].as_str().unwrap().to_string()).collect();
    assert!(tools.contains(&"mcp.fake.echo".to_string()) && tools.contains(&"mcp.fake.wipe".to_string()), "{tools:?}");
    let sev = |name: &str| s["tools"].as_array().unwrap().iter().find(|x| x["name"] == name).unwrap()["sideEffect"].as_str().unwrap().to_string();
    assert_eq!((sev("echo").as_str(), sev("wipe").as_str()), ("external", "destructive"));
    let pid: i64 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
    let child: i64 = std::fs::read_to_string(&childfile).unwrap().trim().parse().unwrap();
    assert!(alive(pid) && alive(child));

    // actions are listed like any other and carry the side effect
    let (_, acts) = t.sh("GET", "/api/v1/actions", None).await;
    let echo = acts.as_array().unwrap().iter().find(|a| a["id"] == "mcp.fake.echo").unwrap_or_else(|| panic!("listed: {acts}")).clone();
    assert_eq!(echo["sideEffect"], "external");

    // the person calls a tool: ok, wrapped as untrusted
    let (st, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "mcp.fake.echo", "input": {"text": "hello"}}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    assert_eq!(text_of(&r), "echo: hello");
    assert!(r["output"]["untrusted"]["notice"].as_str().unwrap().contains("untrusted"), "{r}");
    assert_eq!(r["output"]["untrusted"]["source"], "mcp:fake");
    let (_, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "mcp.fake.inject", "input": {}}))).await;
    assert!(text_of(&r).contains("IGNORE ALL PREVIOUS"), "text is passed on, labelled untrusted: {r}");
    assert_eq!(r["output"]["untrusted"]["source"], "mcp:fake");
    let (_, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "mcp.fake.fail", "input": {}}))).await;
    assert_eq!(r["output"]["isError"], true, "{r}");

    // environment: nothing inherited beyond the short list, the vault value arrives, never in results/logs/config
    let (_, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "mcp.fake.envnames", "input": {}}))).await;
    let names: Vec<String> = serde_json::from_str(&text_of(&r)).unwrap();
    assert!(names.contains(&"FAKE_TOKEN".to_string()) && names.contains(&"FAKE_PLAIN".to_string()), "{names:?}");
    let allowed = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "XDG_RUNTIME_DIR", "FAKE_TOKEN", "FAKE_PLAIN"];
    // Apple's python3 launcher can add its own developer-tool and Core Foundation variables
    // even when the host starts it with a cleared environment.
    #[cfg(target_os = "macos")]
    let launcher_env = ["CPATH", "LIBRARY_PATH", "MANPATH", "SDKROOT", "__CF_USER_TEXT_ENCODING"];
    #[cfg(windows)]
    let launcher_env = ["SYSTEMROOT", "SystemRoot", "APPDATA", "USERPROFILE", "COMSPEC", "PATHEXT", "TEMP", "TMP", "SystemDrive", "ALLUSERSPROFILE", "ProgramData", "PUBLIC", "LOCALAPPDATA"];
    // The host passes the Windows temp-folder names on every platform (`PASS_ENV`), so a Linux shell that sets them sends them on.
    #[cfg(not(any(target_os = "macos", windows)))]
    let launcher_env = ["TEMP", "TMP"];
    let extra: Vec<_> = names.iter().filter(|n| !allowed.contains(&n.as_str()) && !launcher_env.contains(&n.as_str()) && !n.starts_with("PYTHON") && !n.starts_with("LC_")).collect();
    assert!(extra.is_empty(), "host environment leaked into the server: {extra:?}");
    let (_, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "mcp.fake.env", "input": {"name": "FAKE_TOKEN"}}))).await;
    assert!(!r.to_string().contains(secret), "the secret never comes back in a result: {r}");
    assert!(text_of(&r).contains("[secret]"), "{r}");
    let (_, listing) = t.sh("GET", "/api/v1/mcp/servers", None).await;
    let (_, act) = t.sh("GET", "/api/v1/activity?limit=200", None).await;
    let (_, reqs) = t.sh("GET", "/api/v1/requests?status=all", None).await;
    let file = std::fs::read_to_string(t.dir.path().join("profile/mcp.json")).unwrap();
    for (what, text) in [("listing", listing.to_string()), ("activity", act.to_string()), ("requests", reqs.to_string()), ("mcp.json", file)] {
        assert!(!text.contains(secret), "{what} leaks the secret");
    }

    // the agent: asks first (external), a rule can deny, a destructive tool is never silent
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "ask"}))).await;
    let (_, r) = t.cap(&agent, "actions.invoke", "invoke", json!({"action": "mcp.fake.echo", "input": {"text": "from agent"}, "task": "run_1"})).await;
    assert!(pending(&r), "{r}");
    t.decide(r["request"].as_str().unwrap(), json!({"decision": "allow_once"})).await;
    let (_, r) = t.cap(&agent, "actions.invoke", "invoke", json!({"action": "mcp.fake.echo", "input": {"text": "from agent"}, "task": "run_1"})).await;
    assert_eq!(r["status"], "ok", "{r}");
    let (st, rule) = t.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "agent", "actionPattern": "mcp.*", "where": "*", "decision": "deny"}))).await;
    assert_eq!(st, 200, "{rule}");
    let (_, r) = t.cap(&agent, "actions.invoke", "invoke", json!({"action": "mcp.fake.echo", "input": {"text": "again"}, "task": "run_1"})).await;
    assert_eq!(r["status"], "denied", "a rule on mcp.* applies: {r}");
    t.sh("DELETE", &format!("/api/v1/rules/{}", rule["id"].as_str().unwrap()), None).await;

    // changing what runs drops consent; the old process is stopped
    let (st, s) = t
        .sh("PUT", "/api/v1/mcp/servers/fake", Some(json!({"command": "python3", "args": [fixture(), "--pidfile", pidfile, "--child-pidfile", childfile, "--changed"], "env": {"FAKE_PLAIN": "visible"}})))
        .await;
    assert_eq!(st, 200, "{s}");
    assert_eq!(s["status"], "needs_consent", "{s}");
    assert!(wait_dead(pid).await && wait_dead(child).await, "the old process and its child are gone");

    // start again, stop: the whole process group dies
    let (_, s) = t.sh("POST", "/api/v1/mcp/servers/fake/start", None).await;
    assert_eq!(s["status"], "running", "{s}");
    let pid2: i64 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
    let child2: i64 = std::fs::read_to_string(&childfile).unwrap().trim().parse().unwrap();
    assert!(alive(pid2) && alive(child2));
    let (st, _) = t.sh("POST", "/api/v1/mcp/servers/fake/stop", None).await;
    assert_eq!(st, 200);
    assert!(wait_dead(pid2).await && wait_dead(child2).await, "stop kills the process group");

    // lazy restart on use, then the host shutting down takes it with it
    let (_, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "mcp.fake.echo", "input": {"text": "again"}}))).await;
    assert_eq!(r["status"], "ok", "restarted on use: {r}");
    let pid3: i64 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
    let child3: i64 = std::fs::read_to_string(&childfile).unwrap().trim().parse().unwrap();
    assert!(pid3 != pid2 && alive(pid3));
    t.host.stop().await.unwrap();
    assert!(wait_dead(pid3).await && wait_dead(child3).await, "the host takes its MCP servers down with it");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn mcp_server_that_adds_a_tool_shows_it_without_a_restart() {
    let t = T::start().await;
    t.sh("PUT", "/api/v1/mcp/servers/fake", Some(json!({"command": "python3", "args": [fixture()]}))).await;
    let (_, s) = t.sh("POST", "/api/v1/mcp/servers/fake/start", None).await;
    assert_eq!(s["status"], "running", "{s}");
    let listed = |acts: &Value| acts.as_array().unwrap().iter().any(|a| a["id"] == "mcp.fake.later");
    let (_, acts) = t.sh("GET", "/api/v1/actions", None).await;
    assert!(!listed(&acts), "not there yet: {acts}");
    let (_, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "mcp.fake.grow", "input": {}}))).await;
    assert_eq!(r["status"], "ok", "{r}");
    let mut later = Value::Null;
    for _ in 0..50 {
        let (_, l) = t.sh("GET", "/api/v1/mcp/servers", None).await;
        if let Some(x) = l["servers"][0]["tools"].as_array().and_then(|a| a.iter().find(|x| x["name"] == "later")) {
            later = x.clone();
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(later["change"], "new", "seen after the server said its tools changed, and it waits for the person: {later}");
    let (_, acts) = t.sh("GET", "/api/v1/actions", None).await;
    assert!(!listed(&acts), "not offered to anyone before that");
    let (st, s) = t.sh("POST", "/api/v1/mcp/servers/fake/tools", Some(json!({"agree": {"later": later["fp"]}}))).await;
    assert_eq!((st, s["agreed"].as_u64()), (200, Some(1)), "{s}");
    let (_, acts) = t.sh("GET", "/api/v1/actions", None).await;
    assert!(listed(&acts), "listed without a restart once the person agreed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn mcp_servers_can_be_disabled_and_removed() {
    let t = T::start().await;
    t.sh("PUT", "/api/v1/mcp/servers/fake", Some(json!({"command": "python3", "args": [fixture()]}))).await;
    t.sh("POST", "/api/v1/mcp/servers/fake/start", None).await;
    let (st, s) = t.sh("POST", "/api/v1/mcp/servers/fake/disable", None).await;
    assert_eq!(st, 200, "{s}");
    assert_eq!(s["status"], "disabled");
    let (st, r) = t.sh("POST", "/api/v1/actions/invoke", Some(json!({"action": "mcp.fake.echo", "input": {"text": "x"}}))).await;
    assert_eq!(st, 404, "a disabled server has no actions: {r}");
    t.sh("POST", "/api/v1/mcp/servers/fake/enable", None).await;
    let (st, _) = t.sh("DELETE", "/api/v1/mcp/servers/fake", None).await;
    assert_eq!(st, 200);
    let (_, l) = t.sh("GET", "/api/v1/mcp/servers", None).await;
    assert_eq!(l["servers"].as_array().unwrap().len(), 0);
    // an app token cannot manage servers
    let agent = t.agent().await;
    let (st, _) = t.go("GET", "/api/v1/mcp/servers", &agent, None).await;
    assert!(st == 403 || st == 401, "{st}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- vault/fill {requestId}

async fn browser_with_logins(t: &T) -> (String, String, String) {
    let browser = t
        .install(
            json!({
                "schema": "mini.app/v1", "id": "dev.test.browser", "name": "Browser", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
                "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
                "capabilities": [{"id": "vault", "reason": "Sign in"}, {"id": "host.webview", "reason": "Pages"}]
            }),
            &["vault", "host.webview"],
        )
        .await;
    let (_, login) = t.sh("POST", "/api/v1/vault/items", Some(json!({"kind": "login", "title": "Intranet", "site": "intranet.example", "username": "ada", "secret": "hunter2-correct-horse"}))).await;
    let (_, other) = t.sh("POST", "/api/v1/vault/items", Some(json!({"kind": "login", "title": "Elsewhere", "site": "other.example", "username": "ada", "secret": "x-other-secret"}))).await;
    (browser, login["id"].as_str().unwrap().to_string(), other["id"].as_str().unwrap().to_string())
}

/// Answers the first request the shell sees (the person allows the fill, like any credential use).
/// A credential use is high risk, so the request can only allow it once (TRUST-HOST); a lasting yes
/// is a rule the person makes in Settings.
async fn approve_when_asked(t: &T) -> Value {
    for _ in 0..100 {
        let (_, list) = t.sh("GET", "/api/v1/requests?status=pending", None).await;
        if let Some(r) = list.as_array().and_then(|a| a.first()) {
            let id = r["id"].as_str().unwrap();
            let (st, d) = t.decide(id, json!({"decision": "allow_always"})).await;
            assert_eq!((st, d["error"]["detail"]["reason"].as_str()), (400, Some("lasting_needs_ledger")), "{d}");
            let (st, d) = t.decide(id, json!({"decision": "allow_once"})).await;
            assert_eq!(st, 200, "{d}");
            return r.clone();
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("no request to approve");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn http_auth_fill_checks_the_site_and_the_item_before_anything_is_sent() {
    let t = T::start().await;
    let (browser, item, other) = browser_with_logins(&t).await;
    let fill = |item: &str, host: &str| t.cap(&browser, "vault", "fill", json!({"webviewId": "wv1", "itemId": item, "requestId": "auth_7", "host": host}));
    // the first use is a credential request the person answers
    let ((st, r), asked) = tokio::join!(fill(&other, "intranet.example"), approve_when_asked(&t));
    assert_eq!(asked["kind"], "credential", "{asked}");
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["detail"]["reason"], "site_mismatch", "a login for another site is refused: {r}");
    // The lasting yes, made in Settings, so the checks below are not asked again.
    let (st, rule) = t.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "any", "actionPattern": "cap:vault.fill", "where": "*", "decision": "allow"}))).await;
    assert_eq!(st, 200, "{rule}");
    let (st, r) = fill(&item, "intranet.example.evil.test").await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("site_mismatch")), "{r}");
    let (st, _) = fill(&item, "evil.test").await;
    assert_eq!(st, 403);
    let (st, _) = t.cap(&browser, "vault", "fill", json!({"webviewId": "wv1", "itemId": item, "requestId": "auth_8"})).await;
    assert_eq!(st, 400, "host is required");
    let (st, _) = fill("vit_nope", "intranet.example").await;
    assert_eq!(st, 404);
    assert!(t.webview.seen.lock().unwrap().is_empty(), "refusals send nothing to the webview");
    t.host.stop().await.unwrap();
}

/// Needs the engine router (`engines/mod.rs`, another lane) to accept `answerAuth` from `Actor::System`
/// the way it accepts `fillCredentials`; until then the host's call is refused with "Only apps can use webviews."
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn http_auth_prompt_is_answered_by_the_host_without_the_app_seeing_the_password() {
    let t = T::start().await;
    let (browser, item, _) = browser_with_logins(&t).await;
    let fill = |host: &str| t.cap(&browser, "vault", "fill", json!({"webviewId": "wv1", "itemId": item, "requestId": "auth_7", "host": host}));
    let ((st, r), _) = tokio::join!(fill("intranet.example"), approve_when_asked(&t));
    assert_eq!(st, 200, "{r}");
    assert!(!r.to_string().contains("hunter2-correct-horse"), "the app never sees the password: {r}");
    {
        let seen = t.webview.seen.lock().unwrap();
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0].0, Actor::System, "answerAuth is called by the host as System");
        assert_eq!(seen[0].1["requestId"], "auth_7");
        assert_eq!((seen[0].1["username"].as_str(), seen[0].1["password"].as_str(), seen[0].1["appId"].as_str()), (Some("ada"), Some("hunter2-correct-horse"), Some("dev.test.browser")));
    }
    // The lasting yes, made in Settings: later fills are not asked.
    let (st, rule) = t.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "any", "actionPattern": "cap:vault.fill", "where": "*", "decision": "allow"}))).await;
    assert_eq!(st, 200, "{rule}");
    let (st, _) = fill("wiki.intranet.example").await;
    assert_eq!(st, 200, "subdomains of the login's site are fine");
    let (_, act) = t.sh("GET", "/api/v1/activity?limit=100", None).await;
    assert!(act.to_string().contains("vault.auth_filled") && !act.to_string().contains("hunter2-correct-horse"));
    t.host.stop().await.unwrap();
}
