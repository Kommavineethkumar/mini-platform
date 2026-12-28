//! App updates and the Library's listing (AK5, AK6, AK23; docs/design/app-kinds.md § 5): the host against a fake portal whose
//! catalogue changes between steps. Nothing installs by itself while the policy is `click`; one click installs an update that adds
//! no permission; an update that adds one opens a review and installs nothing until it is accepted; `auto-safe` waits twelve
//! hours and never adds a permission; the organisation's `apps.autoUpdate` and pins override the person; a version that cannot
//! start is not installed (or is rolled back); a package with too many or too large screenshots is refused.

use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use axum::extract::Path as AxPath;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use std::io::Write;
use std::sync::Arc;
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
    /// Versions the portal operator blocked, with `blockedAt`: left out of the catalogue's newest and named in `blockedVersions`.
    blocked: Mutex<Vec<(String, i64)>>,
    /// What the newest version's own listing says, as a portal passes it on. Null: a portal that doesn't, or a version without words.
    words: Mutex<Value>,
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
    package_of(manifest(version, caps), worker, extra)
}

/// A package of `version` whose stored data has shape `data_version` (Task 13). The fake worker reads `worker` to decide what its
/// `migrateData` does.
/// It also asks for `net.fetch`, which the install grants: the migration must not be able to use it all the same.
fn data_package(version: &str, data_version: u32, worker: &str) -> Pkg {
    let mut m = manifest(version, fetch_caps());
    m["dataVersion"] = json!(data_version);
    package_of(m, worker, &[])
}

fn package_of(m: Value, worker: &str, extra: &[(&str, Vec<u8>)]) -> Pkg {
    let version = m["version"].as_str().unwrap().to_string();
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
    Pkg { version, manifest: m, bytes: buf }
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
            let blocked = s.blocked.lock().unwrap().clone();
            let newest = pkgs.iter().filter(|p| !blocked.iter().any(|(v, _)| *v == p.version)).max_by(|a, b| semver_cmp(&a.version, &b.version));
            let rollout = s.rollout.lock().unwrap().clone();
            Json(Value::Array(newest.into_iter().map(|p| {
                let mut entry = json!({
                    "packageId": ID, "version": p.version, "name": "Board", "description": "A board.", "category": "productivity",
                    "scope": {"kind": "org", "id": "org_1"}, "availability": "available",
                    "sha256": hex::encode(Sha256::digest(&p.bytes)), "manifest": p.manifest,
                });
                if !rollout.is_null() { entry["rollout"] = rollout.clone(); }
                let words = s.words.lock().unwrap().clone();
                if !words.is_null() { entry["listing"] = words; }
                if !blocked.is_empty() {
                    entry["blockedVersions"] = json!(blocked.iter().map(|(v, at)| json!({"version": v, "blockedAt": at})).collect::<Vec<_>>());
                }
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
        T::start_with(false).await
    }
    /// `migrating`: with the real `storage.kv` capability and the fake worker that runs `migrateData` (Task 13).
    async fn start_with(migrating: bool) -> T {
        T::start_migrating(migrating, None).await
    }
    /// As [`T::start_with`], with `limit` as the time limit of one workspace's migration.
    async fn start_migrating(migrating: bool, limit: Option<Duration>) -> T {
        let dir = tempfile::tempdir().unwrap();
        let mut b = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None);
        if migrating {
            b = b.capability(Arc::new(mini_caps::kv::KvCap)).worker(Arc::new(Migrator));
        }
        if let Some(limit) = limit {
            b = b.migration_timeout(limit);
        }
        let host = b.build().unwrap().serve().await.unwrap();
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
    fn package_dir(&self, version: &str) -> std::path::PathBuf {
        let packages = self.portal.packages.lock().unwrap();
        let pkg = packages.iter().find(|p| p.version == version).unwrap();
        self.dir.path().join("profile/packages").join(ID).join(hex::encode(Sha256::digest(&pkg.bytes)))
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

/// What a maker wrote about a version reaches the person before they take it, also from a portal, and only as text of the usual length.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_update_from_a_portal_says_what_its_maker_wrote() {
    let t = T::start().await;
    t.install("1.0.0").await;
    t.publish(package("1.0.1", fetch_caps(), "export default {};", &[]));
    let offered = || async { t.updates().await["updates"][0]["whatsNew"].clone() };
    assert_eq!(offered().await, Value::Null, "a portal that passes no words on");
    *t.portal.words.lock().unwrap() = json!({ "whatsNew": "The phone is called mobile now.", "screenshots": [{ "file": "a.png" }] });
    assert_eq!(offered().await, "The phone is called mobile now.");
    *t.portal.words.lock().unwrap() = json!({ "whatsNew": "x".repeat(9000) });
    assert_eq!(offered().await.as_str().map(str::len), Some(600));
    *t.portal.words.lock().unwrap() = json!({ "whatsNew": { "html": "<b>" } });
    assert_eq!(offered().await, Value::Null);
}

/// The words an app says about its own actions decide what an agent asks about, so a version that softens them waits for the person,
/// by a click, on its own and as a file.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_update_whose_actions_would_be_asked_about_less_waits_for_the_person() {
    let with = |version: &str, side: &str| {
        let mut m = manifest(version, fetch_caps());
        m["actions"] = json!([{ "id": "board.wipe.v1", "title": "Delete every card", "sideEffect": side, "handler": "worker" }]);
        package_of(m, "export default {};", &[])
    };
    let t = T::start().await;
    t.publish(with("1.0.1", "destructive"));
    t.install("1.0.1").await;
    // The same words are no news.
    t.publish(with("1.0.2", "destructive"));
    let (_, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!(r["status"], "updated", "{r}");

    t.publish(with("1.0.3", "none"));
    let offer = t.updates().await["updates"][0].clone();
    assert_eq!((offer["permissionsAdded"][0]["id"].as_str(), offer["permissionsAdded"][0]["reason"].as_str()), (Some("agent.asks"), Some("Delete every card")), "{offer}");
    assert!(t.host.run_auto_updates(now() + 100 * HOUR).await.is_empty());
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("review")), "{r}");
    assert_eq!(r["review"]["asksLess"], json!(["Delete every card"]));
    assert_eq!(t.version().await, "1.0.2", "the review installs nothing");
    let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": r["review"]["id"], "grants": ["net.fetch"]}))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.version().await, "1.0.3");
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
async fn rollback_restores_grant_removed_by_candidate() {
    let t = T::start().await;
    t.install("1.0.0").await;
    assert_eq!(T::grant(&t.app().await, "net.fetch").as_deref(), Some("allow"));
    t.publish(package("1.0.1", json!([{"id": "storage.kv"}]), "export default {};", &[]));
    assert_eq!(t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await.0, 200);
    assert_eq!(T::grant(&t.app().await, "net.fetch"), None);
    assert_eq!(t.failed_to_start().await.0, 200);
    assert_eq!(T::grant(&t.app().await, "net.fetch").as_deref(), Some("allow"));
}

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
    let old_dir = pkgs.join(app["sha256"].as_str().unwrap());
    assert_eq!(std::fs::read_dir(&pkgs).unwrap().count(), 1, "the files of the refused version are removed");

    // A version that starts, then fails when the shell opens it: the shell reports, the old version comes back.
    t.publish(package("1.0.2", fetch_caps(), "export default {};", &[]));
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    assert_eq!(t.version().await, "1.0.2");
    assert!(old_dir.is_dir(), "the old version is kept while the new one is on probation");
    let (_, u) = t.sh("GET", "/api/v1/updates?context=current", None).await;
    assert_eq!(u["probation"][0]["version"], "1.0.2");
    let installed = t.app().await;
    let report = json!({"scope": installed["scope"], "sha256": installed["sha256"], "installedAt": installed["installedAt"],
        "ok": false, "error": "The screen stayed blank"});
    let mut stale = report.clone();
    stale["installedAt"] = json!(0);
    let (_, ignored) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(stale)).await;
    assert_eq!(ignored["probation"], false);
    assert_eq!(t.version().await, "1.0.2");
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(report)).await;
    assert_eq!((st, r["rolledBack"].clone(), r["version"].clone()), (200, json!(true), json!("1.0.0")), "{r}");
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.0");
    assert_eq!(T::grant(&app, "net.fetch").as_deref(), Some("allow"), "the grants come back with it");
    assert_eq!((&app["updateHistory"][0]["result"], &app["updateHistory"][0]["by"]), (&json!("rolled-back"), &json!("mini")));
    assert!(app["updateError"]["message"].as_str().unwrap().contains("1.0.0 is back"), "{app}");
    assert!(!pkgs.join(installed["sha256"].as_str().unwrap()).exists());

    // An iframe handshake keeps the rollback window open.
    t.publish(package("1.0.3", fetch_caps(), "export default {};", &[]));
    t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    assert_eq!(t.version().await, "1.0.3");
    let installed = t.app().await;
    let (st, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(json!({
        "scope": installed["scope"], "sha256": installed["sha256"], "installedAt": installed["installedAt"], "ok": true
    }))).await;
    assert_eq!((st, r["kept"].as_str()), (200, Some("1.0.3")), "{r}");
    assert_eq!(r["probation"], true);
    assert!(old_dir.is_dir() && pkgs.join(installed["sha256"].as_str().unwrap()).is_dir());
    // A legacy report without an installation identity changes nothing.
    let (_, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(json!({"ok": false}))).await;
    assert_eq!(r["probation"], false);
    assert_eq!(t.version().await, "1.0.3");

    // Only the shell may report.
    let (_, tok) = t.sh("POST", &format!("/api/v1/apps/{ID}/token"), Some(json!({}))).await;
    let (st, _) = call("POST", format!("{}/api/v1/apps/{ID}/started", t.host.url()), tok["token"].as_str().unwrap(), Some(json!({"ok": false}))).await;
    assert_eq!(st, 403, "an app cannot roll itself or another app back");
}

// ---------------------------------------------------------------- the person rolls a new version back

impl T {
    /// The body of `POST /apps/{id}/rollback`: the exact installation the person is looking at.
    async fn rollback_body(&self) -> Value {
        let a = self.app().await;
        json!({ "scope": a["scope"], "sha256": a["sha256"], "installedAt": a["installedAt"] })
    }
    async fn roll_back(&self, body: Value) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/apps/{ID}/rollback"), Some(body)).await
    }
    /// A token of another kind, stored the way the host stores them (hashed).
    fn token_of(&self, kind: mini_store::TokenKind, meta: Value) -> String {
        let hash = |t: &str| hex::encode(Sha256::digest(t.as_bytes()));
        let store = mini_store::Store::open(&self.dir.path().join("profile").join("mini.db")).unwrap();
        let token = format!("fixture-{}-{}", kind.as_str(), meta["relayScope"].as_str().unwrap_or("run"));
        let mut row = store.token_lookup(&hash(&self.shell)).unwrap().unwrap();
        row.hash = hash(&token);
        row.app_id = (kind != mini_store::TokenKind::Shell).then(|| ID.to_string());
        row.kind = kind;
        row.meta = meta;
        row.expires_at = Some(now() + 60_000);
        store.token_insert(&row).unwrap();
        token
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_person_rolls_a_new_version_back_and_it_is_recorded_as_their_choice() {
    let t = T::start().await;
    t.install("1.0.0").await;
    t.sh("PUT", &format!("/api/v1/apps/{ID}/update-policy"), Some(json!({"value": "auto-safe"}))).await;
    t.publish(package("1.0.1", json!([{"id": "storage.kv"}]), "export default {};", &[]));
    assert_eq!(t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await.0, 200);
    assert_eq!((t.version().await.as_str(), T::grant(&t.app().await, "net.fetch")), ("1.0.1", None));

    let (st, r) = t.roll_back(t.rollback_body().await).await;
    assert_eq!((st, &r), (200, &json!({ "rolledBack": true, "from": "1.0.1", "version": "1.0.0" })));
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.0");
    assert_eq!(T::grant(&app, "net.fetch").as_deref(), Some("allow"), "the access it had comes back with it");
    assert!(!t.package_dir("1.0.1").exists(), "the files of the version rolled back are removed");
    assert_eq!(t.updates().await["probation"], json!([]));

    // The history and the activity log say who did it, and nothing calls it a failure.
    let line = &app["updateHistory"][0];
    assert_eq!((&line["result"], &line["by"], &line["from"], &line["to"]), (&json!("rolled-back"), &json!("person"), &json!("1.0.1"), &json!("1.0.0")), "{line}");
    assert!(line.get("error").is_none(), "{line}");
    assert_eq!(app["updateError"], Value::Null, "{app}");
    let (_, log) = t.sh("GET", "/api/v1/activity?limit=200", None).await;
    let rows: Vec<&Value> = log.as_array().unwrap().iter().filter(|e| e["kind"].as_str().is_some_and(|k| k.starts_with("app.update."))).collect();
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!((&rows[0]["kind"], &rows[0]["actor"]["kind"], &rows[0]["result"]), (&json!("app.update.rolledback"), &json!("user"), &json!("ok")), "{}", rows[0]);
    assert_eq!(rows[0]["summary"], "You rolled back Board 1.0.1, so 1.0.0 is back.");

    // The version they went back from is still on offer, with no error, but never comes back by itself. A later one does.
    let offer = t.updates().await["updates"][0].clone();
    assert_eq!((&offer["version"], &offer["error"], &offer["declined"]), (&json!("1.0.1"), &Value::Null, &json!(true)), "{offer}");
    let t0 = now();
    assert!(t.host.run_auto_updates(t0).await.is_empty());
    assert!(t.host.run_auto_updates(t0 + 100 * HOUR).await.is_empty(), "auto-safe does not undo the person's rollback");
    t.publish(package("1.0.2", fetch_caps(), "export default {};", &[]));
    t.host.run_auto_updates(t0 + 101 * HOUR).await;
    assert_eq!(t.host.run_auto_updates(t0 + 114 * HOUR).await, vec![ID.to_string()]);
}

/// What the newer version scheduled stays on hold after a rollback, and works again with the next version that has it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_schedule_of_the_version_rolled_back_waits_for_the_next_one_that_has_it() {
    let with_reminder = |version: &str| {
        let mut m = manifest(version, json!([{"id": "storage.kv"}, {"id": "schedule", "reason": "Remind you"}]));
        m["actions"] = json!([{ "id": "devtestboard.remind.v1", "title": "Remind", "input": {"type": "object"}, "sideEffect": "local", "handler": "worker" }]);
        package_of(m, "export default {};", &[])
    };
    let t = T::start_with(true).await;
    t.install("1.0.0").await;
    let (t, with_reminder) = (&t, &with_reminder);
    let update = |version: &'static str| async move {
        t.publish(with_reminder(version));
        let (_, r) = t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
        if r["status"] == "review" {
            t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": ["schedule"] }))).await;
        }
        assert_eq!(t.version().await, version, "{r}");
    };
    update("1.0.1").await;
    let (_, tok) = t.sh("POST", &format!("/api/v1/apps/{ID}/token"), Some(json!({}))).await;
    let set = json!({ "id": "remind", "action": "devtestboard.remind.v1", "label": "Morning reminder", "every": 60 });
    let (st, r) = call("POST", format!("{}/api/v1/cap/schedule/set", t.host.url()), tok["token"].as_str().unwrap(), Some(set)).await;
    assert_eq!(st, 200, "{r}");
    let due = r["schedule"]["nextAt"].as_i64().unwrap();
    let runs = || async {
        let (_, log) = t.sh("GET", "/api/v1/activity?limit=200", None).await;
        log.as_array().unwrap().iter().filter(|e| e["kind"] == "schedule.run").map(|e| e["result"].clone()).collect::<Vec<_>>()
    };

    let (st, r) = t.roll_back(t.rollback_body().await).await;
    assert_eq!((st, t.version().await.as_str()), (200, "1.0.0"), "{r}");
    t.host.run_schedules(due).await;
    t.host.run_schedules(due + HOUR).await;
    assert_eq!(runs().await, Vec::<Value>::new(), "no run, and no failure for each time it came due");
    assert_eq!(t.host.background().glance().routines, 0);

    update("1.0.2").await;
    assert_eq!(t.host.background().glance().routines, 1);
    t.host.run_schedules(due + 2 * HOUR).await;
    assert_eq!(runs().await.len(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_the_person_can_ask_for_a_rollback() {
    use mini_store::TokenKind;
    let t = T::start().await;
    t.install("1.0.0").await;
    t.publish(package("1.0.1", fetch_caps(), "export default {};", &[]));
    t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    let body = t.rollback_body().await;

    let (_, app) = t.sh("POST", &format!("/api/v1/apps/{ID}/token"), Some(json!({}))).await;
    let (_, ext) = t.sh("POST", "/api/v1/agents", Some(json!({ "name": "Agent", "kind": "mcp" }))).await;
    let run = t.token_of(TokenKind::AgentRun, json!({ "runId": "run_1" }));
    let look_only = t.token_of(TokenKind::Shell, json!({ "relay": true, "relayScope": "read-only", "relaySession": "fixture", "relayEpoch": 0 }));
    for (who, token) in [
        ("the app itself", app["token"].as_str().unwrap()),
        ("an agent run", run.as_str()),
        ("an external agent", ext["token"].as_str().unwrap()),
        ("the command line", t.host.cli_token.as_str()),
        ("a view-only remote session", look_only.as_str()),
    ] {
        let (st, r) = call("POST", format!("{}/api/v1/apps/{ID}/rollback", t.host.url()), token, Some(body.clone())).await;
        assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{who}: {r}");
        assert_eq!(t.version().await, "1.0.1", "{who} changed nothing");
    }
    let (st, _) = call("POST", format!("{}/api/v1/apps/{ID}/rollback", t.host.url()), "nobody", Some(body.clone())).await;
    assert_eq!(st, 401);
    assert_eq!(t.app().await["updateHistory"][0]["result"], "updated", "no refusal leaves a line in the history");

    let (st, r) = t.roll_back(body).await;
    assert_eq!((st, r["version"].as_str()), (200, Some("1.0.0")), "the same request from the person works: {r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_rollback_with_nothing_to_go_back_to_changes_nothing_and_says_why() {
    let t = T::start().await;
    let refused = |(st, r): (u16, Value), want: (u16, &str)| assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (want.0, Some(want.1)), "{r}");

    // Not installed, in any scope or in the one named.
    let gone = json!({ "scope": { "kind": "user" }, "sha256": "0".repeat(64), "installedAt": 1 });
    refused(t.roll_back(gone.clone()).await, (404, "not_installed"));
    t.install("1.0.0").await;
    // Installed, never updated.
    let first = t.rollback_body().await;
    refused(t.roll_back(first.clone()).await, (409, "no_probation"));
    // The page was read before the update went in.
    t.publish(package("1.0.1", fetch_caps(), "export default {};", &[]));
    t.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await;
    refused(t.roll_back(first).await, (409, "changed"));
    // A request that does not name the installation.
    let (st, r) = t.roll_back(json!({})).await;
    assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{r}");
    assert_eq!(t.version().await, "1.0.1");

    // The day is over: the version before is gone from disk, and the request says so.
    let body = t.rollback_body().await;
    t.host.run_auto_updates(now() + 25 * HOUR).await;
    let (st, r) = t.roll_back(body).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("no_probation")), "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("24 hours"), "{r}");
    let app = t.app().await;
    assert_eq!((&app["version"], &app["updateHistory"][0]["result"]), (&json!("1.0.1"), &json!("updated")));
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
    assert!(t.package_dir("1.0.0").exists());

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
    assert_eq!((&app["updateHistory"][0]["result"], &app["updateHistory"][0]["by"]), (&json!("rolled-back"), &json!("portal")));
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
    assert!(t.package_dir("1.0.0").exists());
    *t.portal.rollout.lock().unwrap() = json!({"id":"r1", "stage":"rolledBack", "fromVersion":"1.0.0", "toVersion":"1.0.2", "rollBack":true});
    t.updates().await;
    let app = t.app().await;
    assert_eq!(app["version"], "1.0.0");
    assert_eq!(T::grant(&app, "net.fetch").as_deref(), Some("allow"));
    assert_eq!(app["updateHistory"][0]["from"], "1.0.2");
    assert_eq!(app["updateHistory"][0]["to"], "1.0.0");
}

/// The Library card's Blocked pill: the catalogue marks the installed copy as `blocked` once the portal operator blocks its
/// version, offers no "update" to the older allowed one, and clears the mark after the unblock.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_catalogue_marks_an_installed_copy_whose_version_the_portal_operator_blocked() {
    let t = T::start().await;
    t.publish(package("1.0.1", fetch_caps(), "export default {};", &[]));
    t.install("1.0.1").await;
    let entry = || async {
        let (st, cat) = t.sh("GET", "/api/v1/catalog?context=current", None).await;
        assert_eq!(st, 200, "{cat}");
        cat.as_array().unwrap().iter().find(|e| e["packageId"] == ID && e["source"] == format!("portal:{}", t.acct)).cloned().unwrap()
    };
    let before = entry().await;
    assert_eq!(before["blocked"], Value::Null, "{before}");
    assert_eq!(before["installedVersion"], "1.0.1");

    t.portal.blocked.lock().unwrap().push(("1.0.1".into(), 1_700_000_000_000));
    let after = entry().await;
    assert_eq!(after["version"], "1.0.0", "the catalogue offers the newest allowed version");
    assert_eq!(after["blocked"], json!({"version": "1.0.1", "blockedAt": 1_700_000_000_000_i64}));
    assert_eq!(after["installedVersion"], "1.0.1");
    assert_eq!(after["updateAvailable"], false, "an older allowed version is not an update");
    assert!(after["blocked"].get("blockedBy").is_none() && after["blocked"].get("note").is_none());

    t.portal.blocked.lock().unwrap().clear();
    assert_eq!(entry().await["blocked"], Value::Null, "cleared after the unblock");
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
    assert!(!t.package_dir("1.0.0").exists());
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

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_library_asks_which_needed_programs_are_on_this_computer() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let url = |names: &str| format!("{}/api/v1/catalog/programs?names={names}", host.url());
    let (st, r) = call("GET", url("sh,mini-no-such-program-4f1c"), &host.shell_token, None).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["programs"], json!({ "sh": true, "mini-no-such-program-4f1c": false }));
    let (st, r) = call("GET", url(""), &host.shell_token, None).await;
    assert_eq!((st, &r["programs"]), (200, &json!({})));
    for bad in ["../sh", "Sh", "a,b,c,d,e,f,g,h,i"] {
        let (st, _) = call("GET", url(bad), &host.shell_token, None).await;
        assert_eq!(st, 400, "{bad}");
    }
    let (st, _) = call("GET", url("sh"), "not-a-token", None).await;
    assert!(st == 401 || st == 403, "{st}");
}

// ---------------------------------------------------------------- Task 13: the data migration of an update (P4 item 4.5)

/// A worker whose `migrateData` does what its `worker.js` says, through the host's `storage.kv` like a real worker:
/// `migrate:wrap` turns every stored value `v` into `{"v2": v}`, `migrate:fail` writes one value and then fails.
struct Migrator;

/// What the fake migrations saw, keyed by the worker script (each test uses its own): the input of every call and the outcome of
/// every reach outside the app's own data.
static SEEN: std::sync::Mutex<Vec<(String, Value)>> = std::sync::Mutex::new(Vec::new());

fn seen(script: &str) -> Vec<Value> {
    SEEN.lock().unwrap().iter().filter(|(s, _)| s == script).map(|(_, v)| v.clone()).collect()
}

fn note(script: &str, v: Value) {
    SEEN.lock().unwrap().push((script.to_string(), v));
}

/// The outcome of a call as `"ok"` or its error message.
fn outcome<T>(r: Result<T, mini_contract::MiniError>) -> String {
    r.map(|_| "ok".to_string()).unwrap_or_else(|e| e.message)
}

/// The fake worker's `migrateData` wraps every value of the workspace as `{ "v2": old }`, through the `storage.kv` capability it
/// is given. Markers in `worker.js` change what it does: `migrate:fail` fails after the first write; `migrate:reach` first tries
/// `net.fetch`, another app's data and the vault; `migrate:slow` waits 0.8 s first; `migrate:late` leaves a task that writes after
/// 0.4 s and itself never ends.
impl mini_contract::WorkerExecutor for Migrator {
    fn run(
        &self,
        app: mini_contract::InstalledApp,
        action: String,
        input: Value,
        actor: mini_contract::Actor,
        ctx: mini_contract::Context,
        _task: Option<String>,
        env: Arc<dyn mini_contract::HostEnv>,
    ) -> mini_contract::BoxFuture<'static, mini_contract::MiniResult<Value>> {
        Box::pin(async move {
            if action != "migrateData" {
                return Ok(Value::Null);
            }
            let script = std::fs::read_to_string(app.dir.join("worker.js")).unwrap_or_default();
            note(&script, json!({ "input": input, "workspace": ctx.workspace }));
            let kv = |op: &str, args: Value| {
                let call = env.cap(actor.clone(), app.id.clone(), ctx.clone(), "storage.kv".into(), op.into(), args);
                async move {
                    match call.await? {
                        mini_contract::CapOutput::Json(v) => Ok::<Value, mini_contract::MiniError>(v),
                        mini_contract::CapOutput::Stream(_) => Ok(Value::Null),
                    }
                }
            };
            if script.contains("migrate:reach") {
                let fetch = env.cap(actor.clone(), app.id.clone(), ctx.clone(), "net.fetch".into(), "request".into(), json!({ "url": "https://acme.test/" })).await;
                let other = env.kv_set(&format!("app:other.app:{}", ctx.workspace), "k", &json!(1));
                let vault = env.vault_secret("item", "password");
                note(&script, json!({ "fetch": outcome(fetch), "other": outcome(other), "vault": outcome(vault) }));
            }
            if script.contains("migrate:slow") {
                tokio::time::sleep(Duration::from_millis(800)).await;
            }
            if script.contains("migrate:late") {
                let (env, ns, script) = (env.clone(), format!("app:{}:{}", app.id, ctx.workspace), script.clone());
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(400)).await;
                    note(&script, json!({ "late": outcome(env.kv_set(&ns, "late", &json!("written after the limit"))) }));
                });
                std::future::pending::<()>().await;
            }
            let keys = kv("list", json!({})).await?["keys"].clone();
            for k in keys.as_array().cloned().unwrap_or_default() {
                let old = kv("get", json!({ "key": k })).await?["value"].clone();
                kv("set", json!({ "key": k, "value": { "v2": old } })).await?;
                if script.contains("migrate:fail") {
                    return Err(mini_contract::MiniError::internal("the notes could not be converted"));
                }
            }
            Ok(json!({ "ok": true }))
        })
    }
}

impl T {
    /// The namespace and data of the board's `storage.kv` in the current workspace.
    fn ns(&self) -> String {
        format!("app:{ID}:{}", self.host.current_workspace().unwrap())
    }
    fn seed(&self) {
        let env = self.host.env();
        env.kv_set(&self.ns(), "note:1", &json!("milk")).unwrap();
        env.kv_set(&self.ns(), "note:2", &json!({ "text": "eggs", "done": true })).unwrap();
    }
    fn data(&self) -> Vec<(String, Value)> {
        self.data_in(&self.ns())
    }
    fn data_in(&self, ns: &str) -> Vec<(String, Value)> {
        let env = self.host.env();
        let mut keys = env.kv_list(ns, "").unwrap();
        keys.sort();
        keys.into_iter().map(|k| (k.clone(), env.kv_get(ns, &k).unwrap().unwrap())).collect()
    }
    /// The namespace of a workspace this Mini is no longer in (its account was removed); its data is still stored.
    fn gone_ns(&self) -> String {
        format!("app:{ID}:acct_gone/ws_old")
    }
    async fn update(&self) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/apps/{ID}/update"), Some(json!({}))).await
    }
    async fn failed_to_start(&self) -> (u16, Value) {
        // A startup report counts only when it names the exact installation the shell opened.
        let installed = self.app().await;
        let report = json!({ "scope": installed["scope"], "sha256": installed["sha256"], "installedAt": installed["installedAt"],
            "ok": false, "error": "The screen stayed blank" });
        self.sh("POST", &format!("/api/v1/apps/{ID}/started"), Some(report)).await
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_update_to_a_new_data_version_migrates_before_it_opens_and_a_rollback_puts_the_data_back() {
    let t = T::start_with(true).await;
    t.publish(data_package("2.0.0", 1, "export default {};"));
    t.install("2.0.0").await;
    t.seed();
    t.host.env().kv_set(&t.gone_ns(), "note:9", &json!("old list")).unwrap();
    let before = t.data();

    t.publish(data_package("2.1.0", 2, "// migrate:wrap"));
    let (st, r) = t.update().await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    assert_eq!(t.version().await, "2.1.0");
    assert_eq!(t.data(), vec![("note:1".into(), json!({ "v2": "milk" })), ("note:2".into(), json!({ "v2": { "text": "eggs", "done": true } }))], "the data has the new shape before the new version opens");
    assert_eq!(t.data_in(&t.gone_ns()), vec![("note:9".into(), json!({ "v2": "old list" }))], "a workspace this Mini is no longer in is migrated too");
    assert_eq!(t.app().await["updateHistory"][0]["migrated"], json!({ "from": 1, "to": 2, "workspaces": 2 }), "the history says the data moved");

    // The new version fails while on probation: the old version comes back, and so does its data, exactly.
    let (st, r) = t.failed_to_start().await;
    assert_eq!((st, r["rolledBack"].as_bool()), (200, Some(true)), "{r}");
    assert_eq!(t.version().await, "2.0.0");
    assert_eq!(t.data(), before, "the rollback restores the data the old version wrote");
    assert_eq!(t.data_in(&t.gone_ns()), vec![("note:9".into(), json!("old list"))], "in every workspace");
}

/// C1: the migration call reaches the app's own `storage.kv` and nothing else, though the app was granted `net.fetch`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_migration_can_use_only_the_apps_own_storage() {
    let t = T::start_with(true).await;
    t.publish(data_package("2.0.0", 1, "export default {};"));
    t.install("2.0.0").await;
    assert_eq!(T::grant(&t.app().await, "net.fetch").as_deref(), Some("allow"), "the app may fetch outside a migration");
    t.seed();
    let script = "// migrate:reach c1";
    t.publish(data_package("2.1.0", 2, script));
    let (st, r) = t.update().await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    let reach = seen(script).into_iter().find(|v| v.get("fetch").is_some()).expect("the migration tried to reach out");
    for what in ["fetch", "other", "vault"] {
        assert!(reach[what].as_str().unwrap().contains("a data migration can use only the app's own storage.kv"), "{what}: {reach}");
    }
    assert_eq!(t.data()[0], ("note:1".into(), json!({ "v2": "milk" })), "its own storage.kv works");
    assert!(t.data_in(&format!("app:other.app:{}", t.host.current_workspace().unwrap())).is_empty(), "nothing was written to another app's data");
}

/// C2: a migration that runs past its limit is refused, and what it writes after the limit never lands.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_migration_past_its_limit_is_refused_and_cannot_write_after_it() {
    let t = T::start_migrating(true, Some(Duration::from_millis(150))).await;
    t.publish(data_package("2.0.0", 1, "export default {};"));
    t.install("2.0.0").await;
    t.seed();
    let before = t.data();
    let script = "// migrate:late c2";
    t.publish(data_package("2.1.0", 2, script));
    let (st, r) = t.update().await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("migration_failed")), "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("took longer than"), "{r}");
    assert_eq!(t.version().await, "2.0.0");
    tokio::time::sleep(Duration::from_millis(900)).await; // the late write was due at 0.4 s
    let late = seen(script).into_iter().find_map(|v| v.get("late").cloned()).expect("the late write was tried");
    assert!(late.as_str().unwrap().contains("data migration has ended"), "{late}");
    assert_eq!(t.data(), before, "the old version's data is exactly as it was, after the late write too");
    t.host.env().kv_set(&t.ns(), "note:3", &json!("bread")).unwrap();
}

/// I1: while the data is being moved, other writes to it are refused in plain words; reads go on; afterwards writes work again.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn writes_to_the_data_wait_out_the_migration() {
    let t = Arc::new(T::start_with(true).await);
    t.publish(data_package("2.0.0", 1, "export default {};"));
    t.install("2.0.0").await;
    t.seed();
    t.publish(data_package("2.1.0", 2, "// migrate:slow i1"));
    let tt = t.clone();
    let update = tokio::spawn(async move { tt.update().await });
    tokio::time::sleep(Duration::from_millis(300)).await;
    let env = t.host.env();
    let err = env.kv_set(&t.ns(), "note:3", &json!("bread")).unwrap_err();
    assert_eq!(err.message, "Board is updating; try again in a moment.");
    assert!(env.kv_delete(&t.ns(), "note:1").is_err() && env.kv_compare_exchange(&t.ns(), "note:1", None, Some(&json!(1))).is_err());
    assert_eq!(env.kv_get(&t.ns(), "note:1").unwrap(), Some(json!("milk")), "reads go on");
    let (st, r) = update.await.unwrap();
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    env.kv_set(&t.ns(), "note:3", &json!("bread")).unwrap();
    assert_eq!(t.data().len(), 3, "the refused write never landed, the later one did");
}

/// I6: a jump over several data versions is one call per workspace with the installed and the new number.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_jump_of_several_data_versions_is_one_call_from_the_old_to_the_new() {
    let t = T::start_with(true).await;
    t.publish(data_package("2.0.0", 1, "export default {};"));
    t.install("2.0.0").await;
    t.seed();
    let script = "// i6 jump";
    t.publish(data_package("3.0.0", 3, script));
    let (st, r) = t.update().await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    let calls: Vec<Value> = seen(script).into_iter().map(|v| v["input"].clone()).collect();
    assert_eq!(calls, vec![json!({ "from": 1, "to": 3 })]);
}

/// I4: data larger than an update can keep a copy of is refused before anything changes.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn data_too_large_to_copy_is_refused_before_anything_changes() {
    let t = T::start_with(true).await;
    t.publish(data_package("2.0.0", 1, "export default {};"));
    t.install("2.0.0").await;
    let env = t.host.env();
    let big = json!("x".repeat(1_000_000));
    for i in 0..17 {
        env.kv_set(&t.ns(), &format!("blob:{i}"), &big).unwrap();
    }
    let digest = |rows: Vec<(String, Value)>| rows.into_iter().map(|(k, v)| format!("{k}={}", v.to_string().len())).collect::<Vec<_>>();
    let before = digest(t.data());
    t.publish(data_package("2.1.0", 2, "// i4"));
    let (st, r) = t.update().await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("data_too_large")), "{r}");
    // The size is what the data takes in the store (sealed, so larger than the 17 MB written), the same as its copy would.
    let msg = r["error"]["message"].as_str().unwrap();
    let detail = &r["error"]["detail"];
    let bytes = detail["bytes"].as_i64().expect("detail.bytes");
    let limit = 16 << 20;
    assert!(bytes > 17_000_000, "{r}");
    assert_eq!((&detail["limit"], &detail["overByBytes"], &detail["kept"]), (&json!(limit), &json!(bytes - limit), &json!("2.0.0")), "{r}");
    assert_eq!(msg, format!("Board 2.1.0 needs a rollback copy of {bytes} bytes across all workspaces. This exceeds the 16 MiB limit by {} bytes. Version 2.0.0 stays installed. Your data is unchanged. Ask the developer for an update that supports data version 1 without converting it.", bytes - limit));
    assert_eq!(t.version().await, "2.0.0");
    assert_eq!(digest(t.data()), before);
    assert!(seen("// i4").is_empty(), "no migration ran");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_failed_migration_leaves_the_old_version_and_its_data_exactly_as_they_were() {
    let t = T::start_with(true).await;
    t.publish(data_package("2.0.0", 1, "export default {};"));
    t.install("2.0.0").await;
    t.seed();
    let before = t.data();
    let pkgs = t.dir.path().join("profile/packages").join(ID);

    t.publish(data_package("2.1.0", 2, "// migrate:fail"));
    let (st, r) = t.update().await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("migration_failed")), "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("the notes could not be converted"), "{r}");
    let app = t.app().await;
    assert_eq!(app["version"], "2.0.0", "the old version stays");
    assert_eq!(app["updateHistory"][0]["result"], "failed");
    assert_eq!(t.data(), before, "the half-written migration is undone");
    assert!(!pkgs.join("2.1.0").exists(), "the files of the refused version are removed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_rollback_after_the_new_version_changed_its_data_is_refused_and_the_new_version_stays() {
    let t = T::start_with(true).await;
    t.publish(data_package("2.0.0", 1, "export default {};"));
    t.install("2.0.0").await;
    t.seed();
    t.publish(data_package("2.1.0", 2, "// migrate:wrap"));
    assert_eq!(t.update().await.0, 200);
    t.host.env().kv_set(&t.ns(), "note:3", &json!({ "v2": "bread" })).unwrap();
    let written = t.data();

    let (st, r) = t.failed_to_start().await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("data_changed")), "{r}");
    assert_eq!(t.version().await, "2.1.0");
    assert_eq!(t.data(), written, "nothing the new version wrote is lost");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_version_that_reads_an_older_data_version_is_refused() {
    let t = T::start_with(true).await;
    t.publish(data_package("2.0.0", 2, "export default {};"));
    t.install("2.0.0").await;
    t.seed();
    let before = t.data();
    t.publish(data_package("2.1.0", 1, "export default {};"));
    let (st, r) = t.update().await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("data_too_new")), "{r}");
    assert_eq!(t.version().await, "2.0.0");
    assert_eq!(t.data(), before);
}
