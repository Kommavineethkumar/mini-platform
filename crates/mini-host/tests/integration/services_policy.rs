//! Org policy `services.allowThirdParty` (AK11, design § 9.1) on a real host connected to a fake portal: with `false`, a third-party
//! service shows as Blocked in Settings > Running and cannot be turned on; a first-party service (one that came with Mini) is unaffected.

use axum::extract::Path as AxPath;
use axum::routing::get;
use axum::{Json, Router};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const FIRST: &str = "dev.mini.keeper";
const THIRD: &str = "dev.test.keeper";

fn manifest(id: &str, publisher: &str) -> Value {
    // Action ids are global to the host: one per app.
    let run = format!("{}.run.v1", id.replace('.', ""));
    json!({
        "schema": "mini.app/v1", "id": id, "name": format!("Keeper {id}"), "version": "1.0.0", "publisher": {"id": publisher, "name": "Somebody"},
        "icon": "icon.svg", "entry": {"worker": "worker.js"},
        "actions": [{"id": run, "title": "Run", "sideEffect": "local", "handler": "worker"}],
        "background": { "triggers": [{ "id": "hourly", "on": "interval", "everySec": 3600, "action": run }] }
    })
}

fn package(dir: &Path, m: &Value) -> PathBuf {
    let out = dir.join(format!("{}.minipkg", m["id"].as_str().unwrap()));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", m.to_string()), ("worker.js", "export default {}".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn pol(json: Value) -> Value {
    json!({"version": 1, "publishedAt": 1, "publishedBy": {"id": "u0", "name": "Admin", "email": null}, "json": json})
}

async fn fake_portal(policy: Arc<Mutex<Value>>) -> (String, tokio::sync::oneshot::Sender<()>) {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_e", "name": "Engineering", "role": "member", "projects": []}]}]
    });
    let app = Router::new()
        .route("/portal/v1/auth/login", axum::routing::post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(move || { let me = me.clone(); async move { Json(me) } }))
        .route("/portal/v1/orgs/{org}/policy", get(move |AxPath(_o): AxPath<String>| { let p = policy.clone(); async move { Json(json!({"orgId": "org_1", "policies": p.lock().unwrap().clone()})) } }))
        .route("/portal/v1/orgs/{org}/skills", get(|AxPath(_o): AxPath<String>| async { Json(json!({"skills": []})) }))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|AxPath(_o): AxPath<String>| async { Json(json!({"items": []})) }))
        .route("/portal/v1/catalog", get(|| async { Json(json!([])) }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move { axum::serve(listener, app).with_graceful_shutdown(async { let _ = rx.await; }).await.unwrap() });
    (format!("http://{addr}"), tx)
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let b = || serde_json::to_vec(&body.clone().unwrap_or(json!({}))).unwrap();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(b()).unwrap(),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(b()).unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    _stop: tokio::sync::oneshot::Sender<()>,
}

impl T {
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), &self.shell, body).await
    }
    async fn row(&self, id: &str) -> Value {
        let (st, r) = self.sh("GET", "/api/v1/running", None).await;
        assert_eq!(st, 200, "{r}");
        r["items"].as_array().unwrap().iter().find(|i| i["appId"] == id).cloned().unwrap_or_else(|| panic!("no row for {id}: {r}"))
    }
}

/// A host in the org workspace whose policy is `policies`, with a first-party service already installed (as an older Mini or the
/// bundled catalogue would have left it: source `local`) and a third-party service installed from a file.
async fn start(policies: Value) -> T {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    {
        let s = mini_store::Store::open(&profile.join("mini.db")).unwrap();
        let m: mini_contract::Manifest = serde_json::from_value(manifest(FIRST, "mini")).unwrap();
        s.app_upsert(&mini_contract::InstalledApp {
            id: m.id.clone(),
            version: m.version.clone(),
            manifest: m.into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "local".into(),
            sha256: "0".repeat(64),
            installed_at: mini_contract::now_ms(),
            dir: profile.join("packages-not-there"),
        })
        .unwrap();
    }
    let host = HostBuilder::new(&profile).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let policy = Arc::new(Mutex::new(policies));
    let (url, stop) = fake_portal(policy).await;
    let shell = host.shell_token.clone();
    let t = T { dir, host, shell, _stop: stop };
    let (st, acct) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": url, "email": "ada@acme.test", "password": "right"}))).await;
    assert_eq!(st, 200, "{acct}");
    let id = acct["id"].as_str().unwrap().to_string();
    let (st, r) = t.sh("PUT", "/api/v1/contexts/active", Some(json!({"account": id, "org": "org_1", "workspace": format!("{id}/ws_e")}))).await;
    assert_eq!(st, 200, "{r}");
    let pkgs = t.dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let file = package(&pkgs, &manifest(THIRD, "test"));
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": file }, "scope": { "kind": "user" } }))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("review")), "a third-party service is always shown first: {r}");
    let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": [] }))).await;
    assert_eq!(st, 200, "{r}");
    t
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_org_that_blocks_third_party_services_shows_them_blocked_and_refuses_to_enable_them() {
    let t = start(json!({"services": pol(json!({"allowThirdParty": false}))})).await;

    let third = t.row(THIRD).await;
    assert_eq!((third["state"].as_str(), third["blocked"].clone(), third["firstParty"].clone()), (Some("blocked"), json!(true), json!(false)), "{third}");
    assert_eq!(third["stateText"], "Blocked by your organisation");
    let (st, r) = t.sh("POST", &format!("/api/v1/running/{THIRD}/enable"), Some(json!({}))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str(), r["error"]["detail"]["policy"].as_str()), (403, Some("services_blocked"), Some("services.allowThirdParty")), "{r}");
    let third = t.row(THIRD).await;
    assert_eq!((third["state"].as_str(), third["enabled"].clone()), (Some("blocked"), json!(false)), "still off and blocked: {third}");
    // The page also says why, so it can show the notice.
    let (_, page) = t.sh("GET", "/api/v1/running", None).await;
    assert_eq!(page["policy"]["allowThirdParty"], false, "{page}");

    // The service that came with Mini is not touched by the policy: not blocked, on by default, and the person can still switch it.
    let first = t.row(FIRST).await;
    assert_eq!((first["blocked"].clone(), first["firstParty"].clone(), first["enabled"].clone()), (json!(false), json!(true), json!(true)), "{first}");
    assert_ne!(first["state"], "blocked", "{first}");
    let (st, r) = t.sh("POST", &format!("/api/v1/running/{FIRST}/disable"), Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.sh("POST", &format!("/api/v1/running/{FIRST}/enable"), Some(json!({}))).await;
    assert_eq!(st, 200, "a first-party service can be turned on: {r}");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn without_the_key_or_with_true_third_party_services_can_be_turned_on() {
    for policies in [json!({}), json!({"services": pol(json!({"allowThirdParty": true}))})] {
        let t = start(policies.clone()).await;
        let third = t.row(THIRD).await;
        assert_eq!((third["blocked"].clone(), third["state"].as_str()), (json!(false), Some("off")), "{policies}: {third}");
        let (st, r) = t.sh("POST", &format!("/api/v1/running/{THIRD}/enable"), Some(json!({}))).await;
        assert_eq!(st, 200, "{policies}: {r}");
        let _ = t.host.stop().await;
    }
}
