//! App updates and the Library's listing (AK5, AK6, AK23; docs/design/app-kinds.md § 5): the host against a fake portal whose
//! catalogue changes between steps. Nothing installs by itself while the policy is `click`; one click installs an update that adds
//! no permission; an update that adds one opens a review and installs nothing until it is accepted; `auto-safe` waits twelve
//! hours and never adds a permission; the organisation's `apps.autoUpdate` and pins override the person; a version that cannot
//! start is not installed (or is rolled back); a package with too many or too large screenshots is refused.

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

const ID: &str = "dev.test.board";

#[derive(Clone)]
struct Pkg {
    version: String,
    manifest: Value,
    bytes: Vec<u8>,
}

#[derive(Default)]
struct PortalState {
    packages: Mutex<Vec<Pkg>>,
    policy: Mutex<Value>,
    rollout: Mutex<Value>,
    bad_rollback_hash: Mutex<bool>,
}

fn manifest(version: &str, caps: Value) -> Value {
    json!({
        "schema": "mini.app/v1", "id": ID, "name": "Board", "version": version,
        "publisher": {"id": "acme", "name": "Acme"},
        "description": "A board.",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "icon": "icon.svg",
        "views": [{"id": "main", "title": "Board", "slots": ["pane"]}],
        "capabilities": caps
    })
}

/// A package with a working worker, or (`worker` empty) one that cannot start. `extra` adds files (listing material).
fn package(version: &str, caps: Value, worker: &str, extra: &[(&str, Vec<u8>)]) -> Pkg {
    let m = manifest(version, caps);
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default();
        let mut files: Vec<(&str, Vec<u8>)> = vec![
            ("manifest.json", m.to_string().into_bytes()),
            ("ui/index.html", b"<!doctype html><title>Board</title>".to_vec()),
            ("worker.js", worker.as_bytes().to_vec()),
            ("icon.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec()),
        ];
        files.extend(extra.iter().map(|(n, b)| (*n, b.clone())));
        for (name, body) in files {
            zip.start_file(name, opts).unwrap();
            zip.write_all(&body).unwrap();
        }
        zip.finish().unwrap();
    }
    Pkg { version: version.into(), manifest: m, bytes: buf }
}

fn fetch_caps() -> Value {
    json!([{"id": "storage.kv"}, {"id": "net.fetch", "hosts": ["acme.test"], "reason": "Sync the board"}])
}

fn semver_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let p = |s: &str| s.split('.').map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    p(a).cmp(&p(b))
}

async fn fake_portal(state: Arc<PortalState>) -> (String, tokio::sync::oneshot::Sender<()>) {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_e", "name": "Engineering", "role": "member", "projects": []}]}]
    });
    let (s_pol, s_cat, s_dl, s_versions) = (state.clone(), state.clone(), state.clone(), state.clone());
    let app = Router::new()
        .route("/portal/v1/auth/login", axum::routing::post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(move || { let me = me.clone(); async move { Json(me) } }))
        .route("/portal/v1/orgs/{org}/policy", get(move |AxPath(_o): AxPath<String>| { let s = s_pol.clone(); async move { Json(json!({"orgId": "org_1", "policies": s.policy.lock().unwrap().clone()})) } }))
        .route("/portal/v1/orgs/{org}/skills", get(|AxPath(_o): AxPath<String>| async { Json(json!({"skills": []})) }))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|AxPath(_o): AxPath<String>| async { Json(json!({"items": []})) }))
        // Like a real portal, the catalogue lists the newest version of each package.
        .route("/portal/v1/catalog", get(move || { let s = s_cat.clone(); async move {
            let pkgs = s.packages.lock().unwrap();
            let newest = pkgs.iter().max_by(|a, b| semver_cmp(&a.version, &b.version));
            let rollout = s.rollout.lock().unwrap().clone();
            Json(Value::Array(newest.into_iter().map(|p| {
                let mut entry = json!({
                    "packageId": ID, "version": p.version, "name": "Board", "description": "A board.", "category": "productivity",
                    "scope": {"kind": "org", "id": "org_1"}, "availability": "available",
                    "sha256": hex::encode(Sha256::digest(&p.bytes)), "manifest": p.manifest,
                });
                if !rollout.is_null() { entry["rollout"] = rollout.clone(); }
                entry
            }).collect()))
        }}))
        .route("/portal/v1/packages/{id}/versions", get(move || { let s = s_versions.clone(); async move {
            let pkgs = s.packages.lock().unwrap();
            let bad = *s.bad_rollback_hash.lock().unwrap();
            Json(json!({"versions": pkgs.iter().map(|p| json!({"version": p.version, "sha256": if bad { "0".repeat(64) } else { hex::encode(Sha256::digest(&p.bytes)) }, "blockedAt": null})).collect::<Vec<_>>() }))
        }}))
        .route("/portal/v1/packages/{id}/versions/{v}/download", get(move |AxPath((_id, v)): AxPath<(String, String)>| { let s = s_dl.clone(); async move {
            let pkgs = s.packages.lock().unwrap();
            match pkgs.iter().find(|p| p.version == v) {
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
        let b = serde_json::to_vec(&body.clone().unwrap_or(json!({}))).unwrap();
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(b.clone()),
                _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(b.clone()),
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

/// A GET with no token: `(status, content-type, bytes)`.
async fn raw_get(url: String) -> (u16, String, Vec<u8>) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let mut r = a.get(&url).call().unwrap();
        let ct = r.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        (r.status().as_u16(), ct, r.body_mut().read_to_vec().unwrap_or_default())
    })
    .await
    .unwrap()
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    portal: Arc<PortalState>,
    acct: String,
    _stop: tokio::sync::oneshot::Sender<()>,
}

impl T {
    /// A host connected to a fake portal, in the org workspace, with `1.0.0` of the board in the portal's catalogue.
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let state = Arc::new(PortalState::default());
        *state.policy.lock().unwrap() = json!({});
        state.packages.lock().unwrap().push(package("1.0.0", fetch_caps(), "export default {};", &[]));
        let (url, stop) = fake_portal(state.clone()).await;
        let shell = host.shell_token.clone();
        let (st, acct) = call("POST", format!("{}/api/v1/accounts", host.url()), &shell, Some(json!({"portalUrl": url, "email": "ada@acme.test", "password": "right"}))).await;
        assert_eq!(st, 200, "{acct}");
        let id = acct["id"].as_str().unwrap().to_string();
        let (st, r) = call("PUT", format!("{}/api/v1/contexts/active", host.url()), &shell, Some(json!({"account": id, "org": "org_1", "workspace": format!("{id}/ws_e")}))).await;
        assert_eq!(st, 200, "{r}");
        T { dir, host, shell, portal: state, acct: id, _stop: stop }
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), &self.shell, body).await
    }
    fn publish(&self, p: Pkg) {
        self.portal.packages.lock().unwrap().push(p);
    }
    /// Install `version` from the portal and accept every permission.
    async fn install(&self, version: &str) {
        let (st, r) = self.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "catalog", "from": self.acct, "packageId": ID, "version": version}}))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let caps: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
            let (st, r) = self.sh("POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": r["review"]["id"], "grants": caps}))).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    async fn app(&self) -> Value {
        let (st, r) = self.sh("GET", &format!("/api/v1/apps/{ID}"), None).await;
        assert_eq!(st, 200, "{r}");
        r
    }
    async fn version(&self) -> String {
        self.app().await["version"].as_str().unwrap().to_string()
    }
    async fn updates(&self) -> Value {
        let (st, r) = self.sh("GET", "/api/v1/updates?context=current", None).await;
        assert_eq!(st, 200, "{r}");
        r
    }
    async fn set_org_policy(&self, apps: Value) {
        *self.portal.policy.lock().unwrap() = json!({"apps": {"version": 1, "publishedAt": 1, "publishedBy": {"id": "u0", "name": "Admin", "email": null}, "json": apps}});
        let (st, r) = self.sh("POST", "/api/v1/policy/refresh", None).await;
        assert_eq!(st, 200, "{r}");
    }
    fn grant(app: &Value, cap: &str) -> Option<String> {
        app["grants"].as_array().unwrap().iter().find(|g| g["capability"] == cap).and_then(|g| g["decision"].as_str().map(String::from))
    }
}

const HOUR: i64 = 3_600_000;
fn now() -> i64 {
    mini_contract::now_ms()
}

// ---------------------------------------------------------------- AK6 / AK23: click to update

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn nothing_installs_by_itself_and_one_click_updates_when_no_permission_is_added() {
    let t = T::start().await;
    t.install("1.0.0").await;
    assert!(t.updates().await["updates"].as_array().unwrap().is_empty(), "up to date: no update on offer");

    t.publish(package("1.0.1", fetch_caps(), "export default {};", &[]));
    let u = t.updates().await;
    let offer = &u["updates"][0];
    assert_eq!((offer["appId"].as_str(), offer["installedVersion"].as_str(), offer["version"].as_str()), (Some(ID), Some("1.0.0"), Some("1.0.1")), "{u}");
    assert_eq!(offer["permissionsAdded"], json!([]));
    assert_eq!(offer["policy"]["value"], "click", "click to update is the default (D28)");
    let (_, cat) = t.sh("GET", "/api/v1/catalog?context=current", None).await;
    let entry = cat.as_array().unwrap().iter().find(|e| e["packageId"] == ID).unwrap();
    assert_eq!((entry["updateAvailable"].clone(), entry["kind"].clone()), (json!(true), json!("app")), "{entry}");

    // The host's own passes never install it, however long it has been on offer.
    assert!(t.host.run_auto_updates(now() + 100 * HOUR).await.is_empty());
    assert_eq!(t.version().await, "1.0.0", "no update installs without a click while the policy is click");

    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.1");
    assert_eq!(T::grant(&app, "net.fetch").as_deref(), Some("allow"), "what the person allowed stays allowed");
    let h = &app["updateHistory"][0];
    assert_eq!((h["from"].as_str(), h["to"].as_str(), h["via"].as_str(), h["result"].as_str()), (Some("1.0.0"), Some("1.0.1"), Some("click"), Some("updated")), "{h}");
    assert!(t.updates().await["updates"].as_array().unwrap().is_empty());
    // Another click with nothing to install says so.
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("no_update")), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_update_that_adds_a_permission_opens_the_review_and_installs_nothing_until_it_is_accepted() {
    let t = T::start().await;
    t.install("1.0.0").await;
    let mut caps = fetch_caps();
    caps.as_array_mut().unwrap().push(json!({"id": "host.process", "commands": ["git"], "reason": "Show branches"}));
    t.publish(package("1.0.2", caps, "export default {};", &[]));

    let offer = t.updates().await["updates"][0].clone();
    assert_eq!(offer["permissionsAdded"][0]["id"], "host.process", "{offer}");
    assert_eq!(offer["permissionsAdded"][0]["change"], "new");
    assert_eq!(offer["permissionsAdded"].as_array().unwrap().len(), 1, "net.fetch is unchanged, so it is not listed");

    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("review")), "{r}");
    let review = &r["review"];
    assert_eq!(review["update"]["from"], "1.0.0");
    assert_eq!(review["update"]["added"][0]["id"], "host.process", "the added line is marked");
    assert_eq!(t.version().await, "1.0.0", "the review installs nothing");
    assert_eq!(T::grant(&t.app().await, "host.process"), None);

    // Waiting does not install it either.
    assert!(t.host.run_auto_updates(now() + 100 * HOUR).await.is_empty());
    assert_eq!(t.version().await, "1.0.0");

    // Accept only the permission it already had: the update installs, the new line stays off.
    let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": review["id"], "grants": ["net.fetch"]}))).await;
    assert_eq!(st, 200, "{r}");
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.2");
    assert_eq!((T::grant(&app, "net.fetch").as_deref(), T::grant(&app, "host.process").as_deref()), (Some("allow"), Some("deny")), "declined permission stays off");
    assert_eq!(app["updateHistory"][0]["via"], "review");
    assert_eq!(app["updateHistory"][0]["added"], json!(["host.process"]));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn auto_safe_waits_twelve_hours_and_never_installs_a_new_permission() {
    let t = T::start().await;
    t.install("1.0.0").await;
    let (st, r) = t.sh("PUT", &format!("/api/v1/apps/{ID}/update-policy"), Some(json!({"value": "auto-safe"}))).await;
    assert_eq!((st, r["value"].as_str(), r["source"].as_str()), (200, Some("auto-safe"), Some("person")), "{r}");
    assert_eq!(t.app().await["updatePolicy"]["value"], "auto-safe");

    t.publish(package("1.0.1", fetch_caps(), "export default {};", &[]));
    let t0 = now();
    assert!(t.host.run_auto_updates(t0).await.is_empty(), "the first pass only notices the update");
    assert!(t.host.run_auto_updates(t0 + 11 * HOUR).await.is_empty(), "eleven hours is too soon");
    assert_eq!(t.version().await, "1.0.0");
    assert_eq!(t.host.run_auto_updates(t0 + 12 * HOUR).await, vec![ID.to_string()], "twelve hours: installed");
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.1");
    assert_eq!(app["updateHistory"][0]["via"], "auto");

    // An update that adds a permission waits for a click, however long it has been on offer.
    let mut caps = fetch_caps();
    caps.as_array_mut().unwrap().push(json!({"id": "host.pty"}));
    t.publish(package("1.0.2", caps, "export default {};", &[]));
    let t1 = t0 + 13 * HOUR;
    assert!(t.host.run_auto_updates(t1).await.is_empty());
    assert!(t.host.run_auto_updates(t1 + 48 * HOUR).await.is_empty());
    assert_eq!(t.version().await, "1.0.1");
    assert_eq!(t.updates().await["updates"][0]["permissionsAdded"][0]["id"], "host.pty");

    // Back to click: nothing is automatic any more.
    t.sh("PUT", &format!("/api/v1/apps/{ID}/update-policy"), Some(json!({"value": "click"}))).await;
    t.publish(package("1.0.3", fetch_caps(), "export default {};", &[]));
    assert!(t.host.run_auto_updates(t1 + 200 * HOUR).await.is_empty());
    assert!(t.host.run_auto_updates(t1 + 400 * HOUR).await.is_empty());
    assert_eq!(t.version().await, "1.0.1");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_organisation_policy_and_pins_override_the_person() {
    let t = T::start().await;
    t.install("1.0.0").await;
    t.publish(package("1.0.1", fetch_caps(), "export default {};", &[]));
    t.publish(package("1.0.2", fetch_caps(), "export default {};", &[]));

    // Updates off for everyone: no click installs, and the person cannot change it.
    t.set_org_policy(json!({"autoUpdate": "off"})).await;
    let (_, p) = t.sh("GET", "/api/v1/policy?context=current", None).await;
    assert_eq!(p["enforcement"]["apps.autoUpdate"], "host");
    assert_eq!(t.app().await["updatePolicy"], json!({"value": "off", "source": "org", "locked": true}));
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("denied_by_rule")), "{r}");
    let (st, r) = t.sh("PUT", &format!("/api/v1/apps/{ID}/update-policy"), Some(json!({"value": "click"}))).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("denied_by_rule")), "{r}");
    assert_eq!(t.version().await, "1.0.0");

    // A pin: the app moves to 1.0.1 and no further, though the catalogue has 1.0.2.
    t.set_org_policy(json!({"autoUpdate": "person", "pins": [format!("{ID}@1.0.1"), "garbage"]})).await;
    assert_eq!(t.app().await["updatePolicy"]["source"], "default", "person leaves it to the person");
    let u = t.updates().await;
    assert_eq!((u["updates"][0]["version"].as_str(), u["updates"][0]["pinned"].as_str()), (Some("1.0.1"), Some("1.0.1")), "{u}");
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({"version": "1.0.2"}))).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("denied_by_rule")), "a version other than the pin is refused: {r}");
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    assert_eq!(t.version().await, "1.0.1");
    assert!(t.updates().await["updates"].as_array().unwrap().is_empty(), "pinned at 1.0.1: 1.0.2 is not offered");

    // Automatic for everyone, locked: the person's click-only choice is ignored and cannot be changed.
    t.set_org_policy(json!({"autoUpdate": "auto-safe"})).await;
    let (st, _) = t.sh("PUT", &format!("/api/v1/apps/{ID}/update-policy"), Some(json!({"value": "off"}))).await;
    assert_eq!(st, 403);
    let t0 = now();
    t.host.run_auto_updates(t0).await;
    assert_eq!(t.host.run_auto_updates(t0 + 12 * HOUR).await, vec![ID.to_string()]);
    assert_eq!(t.version().await, "1.0.2");
}

// ---------------------------------------------------------------- rollback

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_version_that_cannot_start_is_not_installed_and_one_that_fails_later_is_rolled_back() {
    let t = T::start().await;
    t.install("1.0.0").await;
    let pkgs = t.dir.path().join("profile/packages").join(ID);

    // The host's start check: a worker file with nothing in it.
    t.publish(package("1.0.1", fetch_caps(), "", &[]));
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("update_failed")), "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("could not start"), "{r}");
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.0", "the old version stays");
    assert_eq!(T::grant(&app, "net.fetch").as_deref(), Some("allow"));
    assert_eq!(app["updateHistory"][0]["result"], "failed");
    assert!(t.updates().await["updates"][0]["error"]["message"].as_str().unwrap().contains("could not start"), "the error shows with the update");
    assert!(!pkgs.join("1.0.1").exists(), "the files of the refused version are removed");

    // A version that starts, then fails when the shell opens it: the shell reports, the old version comes back.
    t.publish(package("1.0.2", fetch_caps(), "export default {};", &[]));
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    assert_eq!(t.version().await, "1.0.2");
    assert!(pkgs.join("1.0.0").exists(), "the old version is kept while the new one is on probation");
    let (_, u) = t.sh("GET", "/api/v1/updates?context=current", None).await;
    assert_eq!(u["probation"][0]["version"], "1.0.2");
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(json!({"ok": false, "error": "The screen stayed blank"}))).await;
    assert_eq!((st, r["rolledBack"].clone(), r["version"].clone()), (200, json!(true), json!("1.0.0")), "{r}");
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.0");
    assert_eq!(T::grant(&app, "net.fetch").as_deref(), Some("allow"), "the grants come back with it");
    assert_eq!(app["updateHistory"][0]["result"], "rolled-back");
    assert!(app["updateError"]["message"].as_str().unwrap().contains("1.0.0 is back"), "{app}");
    assert!(!pkgs.join("1.0.2").exists());

    // A version that starts well: the shell says so and the old files go.
    t.publish(package("1.0.3", fetch_caps(), "export default {};", &[]));
    t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!(t.version().await, "1.0.3");
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(json!({"ok": true}))).await;
    assert_eq!((st, r["kept"].as_str()), (200, Some("1.0.3")), "{r}");
    assert!(!pkgs.join("1.0.0").exists() && pkgs.join("1.0.3").exists());
    // Without a probation a failure report changes nothing.
    let (_, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(json!({"ok": false}))).await;
    assert_eq!(r["probation"], false);
    assert_eq!(t.version().await, "1.0.3");

    // Only the shell may report.
    let (_, tok) = t.sh("POST", &format!("/api/v1/apps/{ID}/token"), Some(json!({}))).await;
    let (st, _) = call("POST", format!("{}/api/v1/apps/{ID}/started", t.host.url()), tok["token"].as_str().unwrap(), Some(json!({"ok": false}))).await;
    assert_eq!(st, 403, "an app cannot roll itself or another app back");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn portal_rollback_restores_matching_probation_only() {
    let t = T::start().await;
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "catalog", "from": t.acct, "packageId": ID, "version": "1.0.0"}, "scope": {"kind":"workspace", "id":format!("{}/ws_e", t.acct)}}))).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let caps: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": r["review"]["id"], "grants": caps}))).await;
        assert_eq!(st, 200, "{r}");
    }
    t.publish(package("1.0.1", fetch_caps(), "export default {};", &[]));
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.version().await, "1.0.1");
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(json!({"ok": true}))).await;
    assert_eq!(st, 200, "{r}");
    assert!(t.dir.path().join("profile/packages").join(ID).join("1.0.0").exists());

    let other = Arc::new(PortalState::default());
    other.packages.lock().unwrap().push(package("1.0.0", fetch_caps(), "export default {};", &[]));
    *other.rollout.lock().unwrap() = json!({"id":"forged", "stage":"rolledBack", "fromVersion":"1.0.0", "toVersion":"1.0.1", "rollBack":true});
    let (url, _stop) = fake_portal(other).await;
    let (st, r) = t.sh("POST", "/api/v1/accounts", Some(json!({"portalUrl": url, "email": "other@acme.test", "password": "right"}))).await;
    assert_eq!(st, 200, "{r}");
    t.updates().await;
    assert_eq!(t.version().await, "1.0.1", "another account cannot roll back this install");

    *t.portal.rollout.lock().unwrap() = json!({"id":"r1", "stage":"stopped", "fromVersion":"1.0.0", "toVersion":"1.0.1", "rollBack":false});
    let (_, cat) = t.sh("GET", "/api/v1/catalog?context=current", None).await;
    assert_eq!(cat.as_array().unwrap().iter().find(|e| e["packageId"] == ID && e["source"] == format!("portal:{}", t.acct)).unwrap()["rollout"]["stage"], "stopped");
    assert_eq!(t.version().await, "1.0.1", "stop leaves installed copies alone");

    *t.portal.rollout.lock().unwrap() = json!({"id":"r1", "stage":"rolledBack", "fromVersion":"0.9.0", "toVersion":"1.0.1", "rollBack":true});
    let (st, cat) = t.sh("GET", "/api/v1/catalog?context=current", None).await;
    assert_eq!(st, 200, "{cat}");
    let entry = cat.as_array().unwrap().iter().find(|e| e["packageId"] == ID && e["source"] == format!("portal:{}", t.acct)).unwrap();
    assert_eq!(entry["rollout"]["rollbackError"]["detail"]["reason"], "rollback_version_unavailable");
    assert_eq!(t.version().await, "1.0.1", "never restore the wrong previous version");

    *t.portal.rollout.lock().unwrap() = json!({"id":"r1", "stage":"rolledBack", "fromVersion":"1.0.0", "toVersion":"1.0.1", "rollBack":true});
    t.updates().await;
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.0");
    assert_eq!(T::grant(&app, "net.fetch").as_deref(), Some("allow"));
    assert_eq!(app["updateHistory"][0]["result"], "rolled-back");
    assert!(app["updateError"]["message"].as_str().unwrap().contains("Portal rolled back"));
    t.updates().await;
    assert_eq!(t.version().await, "1.0.0");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn portal_rollback_restores_an_older_installed_version() {
    let t = T::start().await;
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "catalog", "from": t.acct, "packageId": ID, "version": "1.0.0"}, "scope": {"kind":"workspace", "id":format!("{}/ws_e", t.acct)}}))).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let caps: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": r["review"]["id"], "grants": caps}))).await;
        assert_eq!(st, 200, "{r}");
    }
    for version in ["1.0.1", "1.0.2"] {
        t.publish(package(version, fetch_caps(), "export default {};", &[]));
        let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
        assert_eq!(st, 200, "{r}");
        let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(json!({"ok": true}))).await;
        assert_eq!(st, 200, "{r}");
    }
    assert!(t.dir.path().join("profile/packages").join(ID).join("1.0.0").exists());
    *t.portal.rollout.lock().unwrap() = json!({"id":"r1", "stage":"rolledBack", "fromVersion":"1.0.0", "toVersion":"1.0.2", "rollBack":true});
    t.updates().await;
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.0");
    assert_eq!(T::grant(&app, "net.fetch").as_deref(), Some("allow"));
    assert_eq!(app["updateHistory"][0]["from"], "1.0.2");
    assert_eq!(app["updateHistory"][0]["to"], "1.0.0");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn portal_recovers_evicted_rollback_version_with_permissions_denied() {
    let t = T::start().await;
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "catalog", "from": t.acct, "packageId": ID, "version": "1.0.0"}, "scope": {"kind":"workspace", "id":format!("{}/ws_e", t.acct)}}))).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let caps: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": r["review"]["id"], "grants": caps}))).await;
        assert_eq!(st, 200, "{r}");
    }
    for version in ["1.0.1", "1.0.2", "1.0.3"] {
        t.publish(package(version, json!([{"id":"storage.kv"}]), "export default {};", &[]));
        let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
        assert_eq!(st, 200, "{r}");
        let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(json!({"ok": true}))).await;
        assert_eq!(st, 200, "{r}");
    }
    assert!(!t.dir.path().join("profile/packages").join(ID).join("1.0.0").exists());
    *t.portal.rollout.lock().unwrap() = json!({"id":"r1", "stage":"rolledBack", "fromVersion":"1.0.0", "toVersion":"1.0.3", "rollBack":true});
    *t.portal.bad_rollback_hash.lock().unwrap() = true;
    let (st, cat) = t.sh("GET", "/api/v1/catalog?context=current", None).await;
    assert_eq!(st, 200, "{cat}");
    let entry = cat.as_array().unwrap().iter().find(|e| e["packageId"] == ID && e["source"] == format!("portal:{}", t.acct)).unwrap();
    assert!(entry["rollout"]["rollbackError"]["message"].as_str().unwrap().contains("does not match"));
    assert_eq!(t.version().await, "1.0.3");
    *t.portal.bad_rollback_hash.lock().unwrap() = false;
    t.updates().await;
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.0");
    assert_eq!(T::grant(&app, "net.fetch").as_deref(), Some("deny"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rollout_does_not_touch_personal_installs() {
    let t = T::start().await;
    t.install("1.0.0").await;
    t.publish(package("1.0.1", fetch_caps(), "export default {};", &[]));
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");
    *t.portal.rollout.lock().unwrap() = json!({"id":"r1", "stage":"rolledBack", "fromVersion":"1.0.0", "toVersion":"1.0.1", "rollBack":true});
    t.updates().await;
    assert_eq!(t.version().await, "1.0.1");
}

// ---------------------------------------------------------------- AK5: listing

fn png(w: u32, h: u32, size: usize) -> Vec<u8> {
    let mut b = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, b'I', b'H', b'D', b'R'];
    b.extend_from_slice(&w.to_be_bytes());
    b.extend_from_slice(&h.to_be_bytes());
    b.resize(size.max(33), 0);
    b
}

fn listing_json(files: &[&str]) -> Vec<u8> {
    let shots: Vec<Value> = files.iter().map(|f| json!({"file": format!("screenshots/{f}"), "alt": format!("The {f} screen"), "surface": "view"})).collect();
    json!({"summary": "A board for the team.", "keywords": ["board"], "screenshots": shots, "whatsNew": "Faster cards."}).to_string().into_bytes()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn packages_with_too_many_or_too_large_screenshots_are_refused_and_a_good_listing_is_served() {
    let t = T::start().await;
    let write = |name: &str, p: &Pkg| {
        let path = t.dir.path().join(name);
        std::fs::write(&path, &p.bytes).unwrap();
        path
    };
    let names: Vec<String> = (0..7).map(|i| format!("s{i}.png")).collect();
    let refs: Vec<&str> = names.iter().map(String::as_str).collect();
    let mut files: Vec<(String, Vec<u8>)> = refs.iter().map(|n| (format!("listing/screenshots/{n}"), png(800, 500, 2000))).collect();
    files.push(("listing/listing.json".into(), listing_json(&refs)));
    let extra: Vec<(&str, Vec<u8>)> = files.iter().map(|(n, b)| (n.as_str(), b.clone())).collect();
    let seven = write("seven.minipkg", &package("2.0.0", json!([]), "export default {};", &extra));
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "file", "path": seven}}))).await;
    assert_eq!(st, 400, "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("7 screenshots; the most is 6"), "{r}");

    let big = write("big.minipkg", &package("2.0.0", json!([]), "export default {};", &[("listing/screenshots/a.png", png(800, 500, 3 * 1024 * 1024)), ("listing/listing.json", listing_json(&["a.png"]))]));
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "file", "path": big}}))).await;
    assert_eq!(st, 400, "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("2 MB at most"), "{r}");

    let noalt = write("noalt.minipkg", &package("2.0.0", json!([]), "export default {};", &[("listing/screenshots/a.png", png(800, 500, 2000))]));
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "file", "path": noalt}}))).await;
    assert_eq!(st, 400, "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("alt text"), "{r}");

    // A good listing installs; the app's page gets its screenshots, served with no token (an <img> sends none).
    let good = write("good.minipkg", &package("2.0.0", json!([]), "export default {};", &[("listing/screenshots/home.png", png(800, 500, 2000)), ("listing/listing.json", listing_json(&["home.png"]))]));
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "file", "path": good}}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("installed")), "{r}");
    let app = t.app().await;
    assert_eq!(app["listing"]["summary"], "A board for the team.");
    let shot = &app["listing"]["screenshots"][0];
    assert_eq!((shot["alt"].as_str(), shot["file"].as_str()), (Some("The home.png screen"), Some("screenshots/home.png")), "{shot}");
    let (st, ct, body) = raw_get(format!("{}{}", t.host.url(), shot["url"].as_str().unwrap())).await;
    assert_eq!((st, ct.as_str(), body.len()), (200, "image/png", 2000));
    // Only screenshots are served.
    for bad in ["listing.json", "screenshots/../manifest.json", "screenshots/x.html", "screenshots/.png"] {
        let (st, _, _) = raw_get(format!("{}/api/v1/catalog/{ID}/listing/{bad}", t.host.url())).await;
        assert_eq!(st, 404, "{bad}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_bundled_catalogue_lists_kind_and_screenshots_with_no_network() {
    // No portal at all: the Library works from the catalogue bundled with Mini.
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let (st, cat) = call("GET", format!("{}/api/v1/catalog?context=current", host.url()), &host.shell_token, None).await;
    assert_eq!(st, 200);
    let list = cat.as_array().unwrap();
    assert!(!list.is_empty());
    assert!(list.iter().all(|e| ["app", "plugin", "service", "pack", "extension"].contains(&e["kind"].as_str().unwrap())), "every entry has a kind");
    assert_eq!(list.iter().find(|e| e["packageId"] == "dev.mini.engine.chromium").map(|e| e["kind"].clone()), Some(json!("pack")));
    let with_shots: Vec<&Value> = list.iter().filter(|e| !e["screenshots"].as_array().unwrap().is_empty()).collect();
    assert!(with_shots.len() >= 2, "first-party apps ship screenshots in their package (D30)");
    for e in with_shots {
        let s = &e["screenshots"][0];
        assert!(s["alt"].as_str().unwrap().len() > 5, "alt text");
        let (st, ct, body) = raw_get(format!("{}{}", host.url(), s["url"].as_str().unwrap())).await;
        assert_eq!((st, ct.as_str()), (200, "image/png"), "{}", e["packageId"]);
        assert!(body.starts_with(&[0x89, b'P', b'N', b'G']));
    }
}
