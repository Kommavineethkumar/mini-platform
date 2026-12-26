//! The vibe check on this computer (docs/design/builder-styles.md) against a small fake portal: an app that waits for the owner's
//! bot is fetched, read by Builder's action against the style the portal named, and answered for once; a package that is not the
//! one that was shared is never called clear; and Share gets the same check for the package in hand. Builder and the Agent are the
//! bundled packages; their worker is a stub.

use axum::extract::{Path as AxPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, RunStats, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const PAGE: &str = r#"<html><head><style data-mini-style="focus #0e7490 regular sans @house"></style></head><body>Leads</body></html>"#;

fn package() -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": "com.ravi.leads", "name": "Leads", "version": "1.0.1",
        "publisher": {"id": "ravi", "name": "Ravi"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "capabilities": [],
    });
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, text) in [("manifest.json", manifest.to_string()), ("ui/index.html", PAGE.to_string())] {
        z.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(text.as_bytes()).unwrap();
    }
    z.finish().unwrap().into_inner()
}

#[derive(Default)]
struct Portal {
    /// What the portal says the package is; the download is always `package()`.
    sha256: String,
    bot: String,
    waits: bool,
    answers: Vec<Value>,
    asked: Vec<String>,
}
type Shared = Arc<Mutex<Portal>>;

async fn answer(State(p): State<Shared>, AxPath(id): AxPath<String>, Json(b): Json<Value>) -> Response {
    assert_eq!(id, "lst_1");
    let mut p = p.lock().unwrap();
    p.answers.push(b);
    if !std::mem::take(&mut p.waits) {
        return (StatusCode::CONFLICT, Json(json!({"error": {"code": "conflict", "message": "checked"}}))).into_response();
    }
    Json(json!({"shared": true})).into_response()
}

async fn fake_portal(p: Shared) -> String {
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(|| async {
            Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_1", "name": "Eng", "role": "admin", "projects": []}]}]}))
        }))
        .route("/portal/v1/orgs/{org}/events", get(|| async { Json(json!({"events": [], "nextSeq": 0, "resync": false})) }))
        .route("/portal/v1/orgs/{org}/vibe/work", get(|State(p): State<Shared>| async move {
            let p = p.lock().unwrap();
            let one = json!({"listingId": "lst_1", "packageId": "com.ravi.leads", "version": "1.0.1", "sha256": p.sha256, "bot": p.bot, "botName": "Style bot",
                "scopeKind": "workspace", "scopeId": "ws_1", "guide": {"id": "house", "name": "House", "look": {}, "rules": ["Say technician"]}});
            Json(json!({"apps": if p.waits { vec![one] } else { vec![] }}))
        }))
        .route("/portal/v1/packages/{id}/versions/{v}/download", get(|| async { package() }))
        .route("/portal/v1/listings/{id}/vibe", post(answer))
        .route("/portal/v1/vibe", get(|State(p): State<Shared>, uri: axum::http::Uri| async move {
            p.lock().unwrap().asked.push(uri.query().unwrap_or_default().to_string());
            Json(json!({"check": {"mode": "maker"}, "decides": false, "guide": {"id": "house", "name": "House", "rules": ["Say technician"]}}))
        }))
        .fallback(|| async { (StatusCode::NOT_FOUND, Json(json!({"error": {"code": "not_found", "message": "no such route"}}))) })
        .with_state(p);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

struct Worker(Arc<Mutex<Vec<Value>>>);
impl WorkerExecutor for Worker {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let f = self.run_measured(app, action, input, actor, context, task, env);
        Box::pin(async move { f.await.map(|(v, _)| v) })
    }
    fn run_measured(&self, _app: InstalledApp, action: String, input: Value, actor: Actor, _context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<(Value, RunStats)>> {
        let log = self.0.clone();
        Box::pin(async move {
            let out = match action.as_str() {
                "agent.bots.list.v1" => json!({"bots": [{"id": "b1", "title": "Style bot"}]}),
                "builder.vibe.check.v1" => {
                    assert!(matches!(&actor, Actor::App { app_id } if app_id == "dev.mini.builder"), "{actor:?}");
                    log.lock().unwrap().push(input.clone());
                    json!({"verdict": "clear", "style": {"id": input["style"]["id"], "name": "House"}, "items": [{"rule": "Say technician", "state": "ok", "by": "model"}]})
                }
                _ => json!({}),
            };
            Ok((out, RunStats { cpu_micros: 1_000, heap_bytes: 1024 }))
        })
    }
}

async fn http(url: String, token: String, body: Value) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut r = a.post(&url).header("Authorization", format!("Bearer {token}")).header("Content-Type", "application/json").send(body.to_string()).unwrap();
        let text = r.body_mut().read_to_string().unwrap_or_default();
        (r.status().as_u16(), serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

type Log = Arc<Mutex<Vec<Value>>>;

/// A host with the given bundled apps, joined to the portal.
async fn host(url: &str, apps: &[&str]) -> (RunningHost, tempfile::TempDir, Log, Value) {
    std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
    let dir = tempfile::tempdir().unwrap();
    let log: Log = Default::default();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).worker(Arc::new(Worker(log.clone()))).ui_dir(None).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    for id in apps {
        let (st, r) = http(format!("{}/api/v1/apps/install", host.url()), shell.clone(), json!({"source": {"kind": "catalog", "from": "local", "packageId": id}, "scope": {"kind": "user"}})).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let grants: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
            let (st, c) = http(format!("{}/api/v1/apps/install/confirm", host.url()), shell.clone(), json!({"reviewId": r["review"]["id"], "grants": grants})).await;
            assert_eq!(st, 200, "{c}");
        }
    }
    let (st, acct) = http(format!("{}/api/v1/accounts", host.url()), shell, json!({"portalUrl": url, "email": "ada@acme.test", "password": "x"})).await;
    assert_eq!(st, 200, "{acct}");
    (host, dir, log, acct["id"].clone())
}

fn waiting(sha256: &str, bot: &str) -> Shared {
    Arc::new(Mutex::new(Portal { sha256: sha256.into(), bot: bot.into(), waits: true, ..Default::default() }))
}

async fn until(what: &str, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(30);
    while !ok() {
        assert!(Instant::now() < end, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_owners_bot_reads_a_waiting_app_once_and_answers_for_the_package_that_was_shared() {
    let sha = mini_host::state::sha256_hex(&package());
    let portal = waiting(&sha, "bot:u1/b1");
    let url = fake_portal(portal.clone()).await;
    let (_h, _d, log, _) = host(&url, &["dev.mini.agent", "dev.mini.builder"]).await;
    until("the bot's answer", || !portal.lock().unwrap().answers.is_empty()).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let p = portal.lock().unwrap();
    assert_eq!(p.answers.len(), 1, "{:?}", p.answers);
    assert_eq!((&p.answers[0]["as"], &p.answers[0]["sha256"], &p.answers[0]["result"]["verdict"]), (&json!("bot"), &json!(sha), &json!("clear")));
    let read = log.lock().unwrap().clone();
    assert_eq!((read.len(), &read[0]["html"], &read[0]["style"]["rules"][0]), (1, &json!(PAGE), &json!("Say technician")));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn another_package_than_the_shared_one_is_never_clear() {
    let portal = waiting("00", "bot:u1/b1");
    let url = fake_portal(portal.clone()).await;
    let (_h, _d, log, _) = host(&url, &["dev.mini.agent", "dev.mini.builder"]).await;
    until("the bot's answer", || !portal.lock().unwrap().answers.is_empty()).await;
    assert_eq!(portal.lock().unwrap().answers[0]["result"]["verdict"], "unchecked", "an admin is asked at once");
    assert!(log.lock().unwrap().is_empty(), "it was not even read");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_bot_that_is_not_here_is_left_to_another_computer() {
    let sha = mini_host::state::sha256_hex(&package());
    for (bot, apps) in [("bot:u1/other", vec!["dev.mini.agent", "dev.mini.builder"]), ("bot:u1/b1", vec!["dev.mini.agent"])] {
        let portal = waiting(&sha, bot);
        let url = fake_portal(portal.clone()).await;
        let (_h, _d, log, _) = host(&url, &apps).await;
        tokio::time::sleep(Duration::from_millis(1200)).await;
        assert!(portal.lock().unwrap().answers.is_empty(), "{bot}: {:?}", portal.lock().unwrap().answers);
        assert!(log.lock().unwrap().is_empty());
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn share_has_the_package_in_hand_read_against_the_style_it_was_made_in() {
    use base64::Engine;
    let portal: Shared = Default::default();
    let url = fake_portal(portal.clone()).await;
    let (h, _d, _log, account) = host(&url, &["dev.mini.builder"]).await;
    let ask = |body: Value| http(format!("{}/api/v1/vibe/check", h.url()), h.shell_token.clone(), body);
    assert!(account.is_string());
    let pkg = base64::engine::general_purpose::STANDARD.encode(package());
    let (st, r) = ask(json!({"account": account, "scope": {"kind": "workspace", "id": "ws_1"}, "pkg": pkg})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((&r["result"]["verdict"], &r["check"]["mode"], &r["sha256"]), (&json!("clear"), &json!("maker"), &json!(mini_host::state::sha256_hex(&package()))));
    assert_eq!(portal.lock().unwrap().asked, ["scopeKind=workspace&scopeId=ws_1&style=house"]);
    assert_eq!(ask(json!({"account": account, "scope": {"kind": "user", "id": "u1"}, "pkg": pkg})).await.0, 400);
    assert_eq!(ask(json!({"account": account, "scope": {"kind": "workspace", "id": "ws_1"}})).await.0, 400);
}
