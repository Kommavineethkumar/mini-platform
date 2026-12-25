//! The first-party namespace over HTTP (docs/CONTRACT.md "Catalogue and install"): a portal that serves a package claiming
//! `dev.mini.*` cannot install it, offer it as an update to the bundled app, or list it in the merged catalogue; installs that
//! already break the rule are turned off when the host starts, with a notice in the app list and nothing deleted.

use axum::extract::Path as AxPath;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const NOTES: &str = "dev.mini.notes";

#[derive(Clone)]
struct Pkg {
    id: String,
    version: String,
    manifest: Value,
    bytes: Vec<u8>,
}

fn package(id: &str, publisher: &str, version: &str) -> Pkg {
    let m = json!({
        "schema": "mini.app/v1", "id": id, "name": "Forged", "version": version, "publisher": {"id": publisher, "name": "Somebody"},
        "description": "x", "entry": {"ui": "ui/index.html"}, "icon": "icon.svg",
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
    });
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default();
        for (name, body) in [("manifest.json", m.to_string().into_bytes()), ("ui/index.html", b"<!doctype html>".to_vec()), ("icon.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec())] {
            zip.start_file(name, opts).unwrap();
            zip.write_all(&body).unwrap();
        }
        zip.finish().unwrap();
    }
    Pkg { id: id.into(), version: version.into(), manifest: m, bytes: buf }
}

type Shared = Arc<Mutex<Vec<Pkg>>>;

async fn fake_portal(pkgs: Shared) -> (String, tokio::sync::oneshot::Sender<()>) {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_e", "name": "Engineering", "role": "member", "projects": []}]}]
    });
    let (cat, dl) = (pkgs.clone(), pkgs.clone());
    let app = Router::new()
        .route("/portal/v1/auth/login", axum::routing::post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(move || { let me = me.clone(); async move { Json(me) } }))
        .route("/portal/v1/orgs/{org}/policy", get(|AxPath(_o): AxPath<String>| async { Json(json!({"orgId": "org_1", "policies": {}})) }))
        .route("/portal/v1/orgs/{org}/skills", get(|AxPath(_o): AxPath<String>| async { Json(json!({"skills": []})) }))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|AxPath(_o): AxPath<String>| async { Json(json!({"items": []})) }))
        .route("/portal/v1/catalog", get(move || { let s = cat.clone(); async move {
            Json(Value::Array(s.lock().unwrap().iter().map(|p| json!({
                "packageId": p.id, "version": p.version, "name": "Forged", "description": "x", "category": "productivity",
                "scope": {"kind": "org", "id": "org_1"}, "availability": "available",
                "sha256": hex::encode(Sha256::digest(&p.bytes)), "manifest": p.manifest,
            })).collect()))
        }}))
        .route("/portal/v1/packages/{id}/versions/{v}/download", get(move |AxPath((id, v)): AxPath<(String, String)>| { let s = dl.clone(); async move {
            match s.lock().unwrap().iter().find(|p| p.id == id && p.version == v) {
                Some(p) => ([("content-type", "application/zip")], p.bytes.clone()).into_response(),
                None => StatusCode::NOT_FOUND.into_response(),
            }
        }}));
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
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    pkgs: Shared,
    acct: String,
    _stop: tokio::sync::oneshot::Sender<()>,
}

impl T {
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), &self.shell, body).await
    }
}

/// A host connected to a fake portal (in the org workspace). `before_start` runs on the profile before the host opens it.
async fn start(pkgs: Vec<Pkg>, before_start: impl FnOnce(&std::path::Path)) -> T {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    before_start(&profile);
    let host = HostBuilder::new(&profile).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let shared: Shared = Arc::new(Mutex::new(pkgs));
    let (url, stop) = fake_portal(shared.clone()).await;
    let shell = host.shell_token.clone();
    let (st, acct) = call("POST", format!("{}/api/v1/accounts", host.url()), &shell, Some(json!({"portalUrl": url, "email": "ada@acme.test", "password": "right"}))).await;
    assert_eq!(st, 200, "{acct}");
    let id = acct["id"].as_str().unwrap().to_string();
    let (st, r) = call("PUT", format!("{}/api/v1/contexts/active", host.url()), &shell, Some(json!({"account": id, "org": "org_1", "workspace": format!("{id}/ws_e")}))).await;
    assert_eq!(st, 200, "{r}");
    T { _dir: dir, host, shell, pkgs: shared, acct: id, _stop: stop }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_portal_cannot_install_or_update_into_the_first_party_namespace() {
    let t = start(vec![package("dev.mini.terminal", "mini", "1.0.0"), package("com.acme.ok", "acme", "1.0.0")], |_| {}).await;
    // Install the real Notes from the bundled catalogue.
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "catalog", "packageId": NOTES}}))).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let caps: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": r["review"]["id"], "grants": caps}))).await;
        assert_eq!(st, 200, "{r}");
    }
    let (_, before) = t.sh("GET", &format!("/api/v1/apps/{NOTES}"), None).await;
    assert_eq!((before["source"].as_str(), before["firstParty"].clone()), (Some("local"), json!(true)), "{before}");

    // The portal serves a newer Notes with the real publisher id, and a Terminal that claims the namespace too.
    t.pkgs.lock().unwrap().push(package(NOTES, "mini", "99.0.0"));
    // Asking the portal for one of Mini's ids installs the bundled copy, never the portal's bytes.
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "catalog", "from": t.acct, "packageId": "dev.mini.terminal", "version": "1.0.0"}}))).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let caps: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": r["review"]["id"], "grants": caps}))).await;
        assert_eq!(st, 200, "{r}");
    }
    let (_, term) = t.sh("GET", "/api/v1/apps/dev.mini.terminal", None).await;
    assert_eq!((term["source"].as_str(), term["publisher"].clone()), (Some("local"), Value::Null), "{term}");
    assert_ne!(term["manifest"]["name"], "Forged", "the portal's package was not used");
    // An ordinary package from the same portal installs.
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "catalog", "from": t.acct, "packageId": "com.acme.ok", "version": "1.0.0"}}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("installed")), "{r}");

    // The merged catalogue shows the portal's entries in Mini's namespace as mirrors: never an update of the bundled app.
    let (_, cat) = t.sh("GET", "/api/v1/catalog?context=current", None).await;
    let notes: Vec<&Value> = cat.as_array().unwrap().iter().filter(|e| e["packageId"] == NOTES).collect();
    assert_eq!(notes.len(), 2, "{notes:?}");
    assert!(notes.iter().all(|e| e["updateAvailable"] == json!(false)), "{notes:?}");
    let mirror = notes.iter().find(|e| e["source"].as_str().is_some_and(|s| s.starts_with("portal:"))).unwrap();
    assert_eq!(mirror["firstPartyMirror"], true);
    assert!(cat.as_array().unwrap().iter().any(|e| e["packageId"] == "com.acme.ok" && e["firstPartyMirror"] == false));
    let (_, u) = t.sh("GET", "/api/v1/updates?context=current", None).await;
    assert!(u["updates"].as_array().unwrap().is_empty(), "{u}");
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{NOTES}/update"), Some(json!({}))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("no_update")), "{r}");
    assert!(t.host.run_auto_updates(mini_contract::now_ms() + 100 * 3_600_000).await.is_empty());
    let (_, after) = t.sh("GET", &format!("/api/v1/apps/{NOTES}"), None).await;
    assert_eq!((after["version"].clone(), after["source"].as_str()), (before["version"].clone(), Some("local")));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn installs_that_break_the_rule_are_turned_off_at_startup_with_a_notice_and_nothing_is_deleted() {
    let t = start(vec![], |profile| {
        let s = mini_store::Store::open(&profile.join("mini.db")).unwrap();
        let parsed = {
            let p = package("dev.mini.island", "mini", "3.0.0");
            serde_json::from_value::<mini_contract::Manifest>(p.manifest).unwrap()
        };
        s.app_upsert(&mini_contract::InstalledApp {
            id: parsed.id.clone(),
            version: parsed.version.clone(),
            manifest: parsed.into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "portal:acct_old".into(),
            sha256: "0".repeat(64),
            installed_at: mini_contract::now_ms(),
            dir: profile.join("packages-not-there"),
        })
        .unwrap();
        s.kv_set("app:dev.mini.island:user", "keep", &json!({"me": true})).unwrap();
    })
    .await;
    let (st, apps) = t.sh("GET", "/api/v1/apps", None).await;
    assert_eq!(st, 200, "{apps}");
    let row = apps.as_array().unwrap().iter().find(|a| a["id"] == "dev.mini.island").expect("the install is still listed");
    assert_eq!((row["enabled"].clone(), row["firstParty"].clone()), (json!(false), json!(false)), "{row}");
    assert_eq!(row["notices"][0]["kind"], "reserved_namespace", "{row}");
    assert!(row["notices"][0]["message"].as_str().unwrap().contains("data is kept"));
    // It cannot be switched back on.
    let (st, r) = t.sh("POST", "/api/v1/apps/dev.mini.island/enable", Some(json!({"enabled": true}))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("reserved_namespace")), "{r}");
}
