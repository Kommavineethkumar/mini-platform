//! Uninstalling an app ends everything the app started: its terminals, its running worker calls and the UI
//! calls waiting on its views. Another app's work is left alone. (Release hardening, phase 3, task 4.)
//! Upgrade, rollback, disable and disconnecting the account an app came from end the same work, and two
//! uninstalls of one app run one after the other. (Release hardening wave 2, task 2.)

use axum::extract::Path as AxPath;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniError, MiniResult, WorkerExecutor};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const GONE: &str = "dev.test.gone";
// The terminal registry is shared by every test in this file, so each test owns its own app ids.
const HUP_APP: &str = "dev.test.hup";
const SCOPED_APP: &str = "dev.test.scoped";
const SLOW_APP: &str = "dev.test.slow";
const KEPT: &str = "dev.test.kept";

/// Worker stub: every action parks until `stop` is called for the app it belongs to.
#[derive(Default)]
struct HangState {
    notify: tokio::sync::Notify,
    running: AtomicUsize,
}

#[derive(Clone, Default)]
struct HangWorker(Arc<HangState>);

impl WorkerExecutor for HangWorker {
    fn run(&self, _app: InstalledApp, _action: String, _input: Value, _actor: Actor, _context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let me = self.0.clone();
        Box::pin(async move {
            me.running.fetch_add(1, Ordering::SeqCst);
            let stopped = tokio::time::timeout(Duration::from_secs(20), me.notify.notified()).await.is_ok();
            me.running.fetch_sub(1, Ordering::SeqCst);
            if stopped {
                Err(MiniError::new(mini_contract::ErrorCode::Conflict, "The app was stopped."))
            } else {
                Ok(json!({}))
            }
        })
    }
    fn stop(&self, app_id: &str) -> usize {
        let n = self.0.running.load(Ordering::SeqCst);
        if app_id == GONE {
            self.0.notify.notify_waiters();
            n
        } else {
            0
        }
    }
}

fn build_pkg(dir: &Path, name: &str, files: &[(&str, String)]) -> PathBuf {
    let out = dir.join(format!("{name}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (p, c) in files {
        zip.start_file(*p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn app_pkg(dir: &Path, id: &str) -> PathBuf {
    app_pkg_v(dir, id, "0.1.0")
}

fn app_pkg_v(dir: &Path, id: &str, version: &str) -> PathBuf {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": id, "version": version,
        "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [
            {"id": format!("{id}.hang.v1"), "title": "Hang", "sideEffect": "none", "handler": "worker"},
            {"id": format!("{id}.ui.v1"), "title": "UI", "sideEffect": "none", "handler": "ui"}
        ],
        "capabilities": [{"id": "storage.kv"}, {"id": "host.pty", "reason": "Shell"}]
    });
    build_pkg(dir, &format!("{id}-{version}"), &[("manifest.json", manifest.to_string()), ("ui/index.html", "<p>t</p>".into()), ("worker.js", "export default {}".into())])
}

async fn call(method: &'static str, url: String, token: String, body: Value) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        let mut resp = match method {
            "GET" => a.get(&url).header("Authorization", &auth).call(),
            "DELETE" => a.delete(&url).header("Authorization", &auth).call(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(serde_json::to_vec(&body).unwrap()),
        }
        .unwrap();
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn uninstall_stops_terminal_sessions_and_worker_calls() {
    let dir = tempfile::tempdir().unwrap();
    let worker = HangWorker::default();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .capabilities(mini_host::default_capabilities())
        .worker(Arc::new(worker.clone()))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let (base, shell) = (host.url(), host.shell_token.clone());
    let url = |p: &str| format!("{base}{p}");
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();

    for id in [GONE, KEPT] {
        let pkg = app_pkg(&pkgs, id);
        let (st, r) = call("POST", url("/api/v1/apps/install"), shell.clone(), json!({ "source": { "kind": "file", "path": pkg }, "scope": {"kind": "user"} })).await;
        assert_eq!(st, 200, "{r}");
        let (st, r) = call("POST", url("/api/v1/apps/install/confirm"), shell.clone(), json!({ "reviewId": r["review"]["id"], "grants": ["host.pty"] })).await;
        assert_eq!(st, 200, "{r}");
    }

    // Two terminals for the app that will go, one for the app that stays.
    let spawn = |id: &'static str| {
        let (base, shell) = (base.clone(), shell.clone());
        async move {
            let (_, r) = call("POST", format!("{base}/api/v1/apps/{id}/token"), shell, json!({ "instance": "i1" })).await;
            let tk = r["token"].as_str().unwrap().to_string();
            let (st, r) = call("POST", format!("{base}/api/v1/cap/host.pty/spawn"), tk, json!({ "shell": "/bin/sh", "cols": 80, "rows": 24 })).await;
            assert_eq!(st, 200, "{r}");
            r["id"].as_str().unwrap().to_string()
        }
    };
    let gone_ptys = [spawn(GONE).await, spawn(GONE).await];
    let kept_pty = spawn(KEPT).await;

    // A long worker call and a UI call nobody answers, both for the app that will go.
    let hang = tokio::spawn(call("POST", url("/api/v1/actions/invoke"), shell.clone(), json!({ "action": format!("{GONE}.hang.v1"), "input": {} })));
    let ui = tokio::spawn(call("POST", url("/api/v1/actions/invoke"), shell.clone(), json!({ "action": format!("{GONE}.ui.v1"), "input": {} })));
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while worker.0.running.load(Ordering::SeqCst) < 1 {
        assert!(tokio::time::Instant::now() < deadline, "the worker call never started");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    tokio::time::sleep(Duration::from_millis(300)).await; // the UI call is parked too

    let sessions = || async {
        let (st, list) = call("GET", url("/api/v1/sessions"), shell.clone(), json!({})).await;
        assert_eq!(st, 200, "{list}");
        list.as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap().to_string()).collect::<Vec<_>>()
    };
    let before = sessions().await;
    assert!(gone_ptys.iter().all(|p| before.contains(p)) && before.contains(&kept_pty), "{before:?}");

    let (st, r) = call("DELETE", url(&format!("/api/v1/apps/{GONE}")), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");

    // The worker call and the UI call end, with the app stopped as the reason.
    for j in [hang, ui] {
        let (st, r) = tokio::time::timeout(Duration::from_secs(10), j).await.expect("a call of the removed app is still waiting").unwrap();
        assert_eq!(st, 409, "{r}");
    }
    assert_eq!(worker.0.running.load(Ordering::SeqCst), 0, "a worker call of the removed app is still running");

    // Its terminals are gone; the other app's terminal is alive.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let now = sessions().await;
        if gone_ptys.iter().all(|p| !now.contains(p)) {
            assert!(now.contains(&kept_pty), "the other app's terminal must stay: {now:?}");
            break;
        }
        assert!(tokio::time::Instant::now() < deadline, "a terminal of the removed app is still listed: {now:?}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let (_, apps) = call("GET", url("/api/v1/apps"), shell.clone(), json!({})).await;
    let ids: Vec<&str> = apps.as_array().unwrap().iter().filter_map(|a| a["id"].as_str()).collect();
    assert!(!ids.contains(&GONE) && ids.contains(&KEPT), "{ids:?}");
    host.stop().await.unwrap();
}

async fn start_host(dir: &Path) -> (mini_host::RunningHost, String, String) {
    let host = HostBuilder::new(dir.join("profile"))
        .memory_keystore()
        .port(0)
        .capabilities(mini_host::default_capabilities())
        .worker(Arc::new(HangWorker::default()))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let (base, shell) = (host.url(), host.shell_token.clone());
    (host, base, shell)
}

async fn install(base: &str, shell: &str, dir: &Path, id: &str, scope: Value) {
    let pkg = app_pkg(dir, id);
    let (st, r) = call("POST", format!("{base}/api/v1/apps/install"), shell.into(), json!({ "source": { "kind": "file", "path": pkg }, "scope": scope })).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let (st, r) = call("POST", format!("{base}/api/v1/apps/install/confirm"), shell.into(), json!({ "reviewId": r["review"]["id"], "grants": ["host.pty"] })).await;
        assert_eq!(st, 200, "{r}");
    }
}

/// `context` names the view the app is opened in. An app installed for one workspace is only found there, so its
/// token request has to say so; without one the host uses the current view.
async fn spawn_in(base: &str, shell: &str, id: &str, args: Option<Vec<&str>>, context: Option<&Value>) -> String {
    let mut ask = json!({ "instance": "i1" });
    if let Some(c) = context {
        ask["context"] = c.clone();
    }
    let (_, r) = call("POST", format!("{base}/api/v1/apps/{id}/token"), shell.into(), ask).await;
    let tk = r["token"].as_str().unwrap_or_else(|| panic!("no token for {id}: {r}")).to_string();
    let mut body = json!({ "shell": "/bin/sh", "cols": 80, "rows": 24 });
    if let Some(a) = args {
        body["args"] = json!(a);
    }
    let (st, r) = call("POST", format!("{base}/api/v1/cap/host.pty/spawn"), tk, body).await;
    assert_eq!(st, 200, "{r}");
    r["id"].as_str().unwrap().to_string()
}

async fn running_ids(base: &str, shell: &str) -> Vec<String> {
    let (_, r) = call("GET", format!("{base}/api/v1/sessions"), shell.into(), json!({})).await;
    r.as_array().unwrap().iter().filter(|s| s["status"] == "running").filter_map(|s| s["id"].as_str().map(String::from)).collect()
}

fn alive(pid: &str) -> bool {
    std::process::Command::new("kill").args(["-0", pid]).stderr(std::process::Stdio::null()).status().unwrap().success()
}

/// Waits until `path` holds a non-empty line (a shell writing it may not have run yet) and returns it.
async fn read_when_written(path: &Path, what: &str) -> String {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        if let Ok(p) = std::fs::read_to_string(path) {
            if !p.trim().is_empty() {
                return p.trim().to_string();
            }
        }
        assert!(tokio::time::Instant::now() < deadline, "{what} never appeared");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// Starts a terminal for `id` whose shell runs `prelude`, writes its pid to `pidfile` and waits. Returns the
/// session id and the pid, so a test can ask the OS (not only the sessions listing) whether it is running.
async fn spawn_with_pid(base: &str, shell: &str, id: &str, pidfile: &Path, prelude: &str) -> (String, String) {
    spawn_with_pid_in(base, shell, id, pidfile, prelude, None).await
}

async fn spawn_with_pid_in(base: &str, shell: &str, id: &str, pidfile: &Path, prelude: &str, context: Option<&Value>) -> (String, String) {
    let script = format!("{prelude}echo $$ > {}; while :; do sleep 1; done", pidfile.display());
    let sid = spawn_in(base, shell, id, Some(vec!["-c", &script]), context).await;
    let pid = read_when_written(pidfile, "the shell's pid").await;
    assert!(alive(&pid), "the shell of {id} is not running");
    (sid, pid)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn uninstall_waits_for_a_shell_that_ignores_hangup() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    install(&base, &shell, &pkgs, HUP_APP, json!({"kind": "user"})).await;
    let (_sid, pid) = spawn_with_pid(&base, &shell, HUP_APP, &dir.path().join("pid"), "trap '' HUP; ").await;
    let (st, r) = call("DELETE", format!("{base}/api/v1/apps/{HUP_APP}"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    // No sleep: the call only returns once the process has really exited (it needed SIGKILL).
    assert!(!alive(&pid), "a shell that ignores hang-up was still running when uninstall returned");
    host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn uninstall_of_one_scope_keeps_terminals_until_the_last_install_goes() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let (st, ws) = call("POST", format!("{base}/api/v1/local/workspaces"), shell.clone(), json!({ "name": "Side" })).await;
    assert_eq!(st, 200, "{ws}");
    let ws = ws["id"].as_str().unwrap().to_string();
    install(&base, &shell, &pkgs, SCOPED_APP, json!({"kind": "user"})).await;
    install(&base, &shell, &pkgs, SCOPED_APP, json!({"kind": "workspace", "id": ws})).await;
    let (sid, pid) = spawn_with_pid(&base, &shell, SCOPED_APP, &dir.path().join("pid"), "").await;
    let (st, reviewed) = call("GET", format!("{base}/api/v1/apps/{SCOPED_APP}"), shell.clone(), json!({})).await;
    assert_eq!(st, 200);
    assert_eq!(reviewed["scope"]["kind"], "user");
    let (st, _) = call("POST", format!("{base}/api/v1/apps/{SCOPED_APP}/uninstall-reviewed"), shell.clone(), json!({
        "scope": format!("workspace:{ws}"), "review": reviewed["uninstallReview"]["keep"], "purge": false,
    })).await;
    assert_eq!(st, 409, "an exact review cannot be used on the other scope");
    // Removing one scope's install: the other install still owns the terminal, so it keeps running.
    let (st, r) = call("DELETE", format!("{base}/api/v1/apps/{SCOPED_APP}?scope=workspace:{ws}"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert!(running_ids(&base, &shell).await.contains(&sid), "the terminal ended while another install remained");
    assert!(alive(&pid), "the shell ended while another install remained");
    // Removing the last install ends it.
    let (st, r) = call("DELETE", format!("{base}/api/v1/apps/{SCOPED_APP}"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert!(!running_ids(&base, &shell).await.contains(&sid), "the terminal outlived the last install");
    assert!(!alive(&pid), "the shell outlived the last install");
    host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn uninstall_does_not_touch_an_app_whose_id_starts_the_same() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let (short, long) = ("dev.test.app", "dev.test.app2");
    install(&base, &shell, &pkgs, short, json!({"kind": "user"})).await;
    install(&base, &shell, &pkgs, long, json!({"kind": "user"})).await;
    let (a, a_pid) = spawn_with_pid(&base, &shell, short, &dir.path().join("pid-a"), "").await;
    let (b, b_pid) = spawn_with_pid(&base, &shell, long, &dir.path().join("pid-b"), "").await;
    let (st, r) = call("DELETE", format!("{base}/api/v1/apps/{short}"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    let running = running_ids(&base, &shell).await;
    assert!(!running.contains(&a) && running.contains(&b), "{running:?}");
    assert!(!alive(&a_pid), "the removed app's shell is still running");
    assert!(alive(&b_pid), "the shell of {long} ended when {short} was removed");
    host.stop().await.unwrap();
}

/// One runtime thread on purpose: if uninstall waited for a terminal on it, no other request could be served
/// until it returned. The shell notes the hang-up and keeps running until it is killed about 1.5 s later; a
/// request made in that window must be answered while the shell is still alive.
#[tokio::test(flavor = "current_thread")]
async fn uninstall_waiting_for_a_terminal_does_not_hold_up_other_requests() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    install(&base, &shell, &pkgs, SLOW_APP, json!({"kind": "user"})).await;
    let hupfile = dir.path().join("hup");
    let trap = format!("trap 'echo hup > {}' HUP; ", hupfile.display());
    let (_sid, pid) = spawn_with_pid(&base, &shell, SLOW_APP, &dir.path().join("pid"), &trap).await;
    let removal = tokio::spawn(call("DELETE", format!("{base}/api/v1/apps/{SLOW_APP}"), shell.clone(), json!({})));
    read_when_written(&hupfile, "the hang-up").await;
    let (st, r) = call("GET", format!("{base}/api/v1/sessions"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert!(alive(&pid), "another request was only answered after uninstall had finished waiting for the shell");
    let (st, r) = removal.await.unwrap();
    assert_eq!(st, 200, "{r}");
    assert!(!alive(&pid), "the shell was still running when uninstall returned");
    host.stop().await.unwrap();
}

// ---------------------------------------------------------------- upgrade, rollback, disable, disconnect

/// Worker stub for the lifecycle tests: every call parks until `stop` is called for its own app, so the test can
/// tell one app's calls from another's.
#[derive(Default)]
struct PerAppState {
    running: Mutex<HashMap<String, usize>>,
    notify: Mutex<HashMap<String, Arc<tokio::sync::Notify>>>,
}

#[derive(Clone, Default)]
struct PerAppWorker(Arc<PerAppState>);

impl PerAppWorker {
    fn notify_for(&self, id: &str) -> Arc<tokio::sync::Notify> {
        self.0.notify.lock().unwrap().entry(id.to_string()).or_default().clone()
    }
    fn running(&self, id: &str) -> usize {
        self.0.running.lock().unwrap().get(id).copied().unwrap_or(0)
    }
    fn add(&self, id: &str, by: isize) {
        let mut m = self.0.running.lock().unwrap();
        let n = m.entry(id.to_string()).or_default();
        *n = (*n as isize + by) as usize;
    }
}

impl WorkerExecutor for PerAppWorker {
    fn run(&self, app: InstalledApp, _action: String, _input: Value, _actor: Actor, _context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let me = self.clone();
        Box::pin(async move {
            let notify = me.notify_for(&app.id);
            // Created before the call counts as running, so a stop that sees the count also wakes this call.
            let notified = notify.notified();
            me.add(&app.id, 1);
            let stopped = tokio::time::timeout(Duration::from_secs(20), notified).await.is_ok();
            me.add(&app.id, -1);
            if stopped {
                Err(MiniError::new(mini_contract::ErrorCode::Conflict, "The app was stopped."))
            } else {
                Ok(json!({}))
            }
        })
    }
    fn stop(&self, app_id: &str) -> usize {
        let n = self.running(app_id);
        self.notify_for(app_id).notify_waiters();
        n
    }
}

#[derive(Clone)]
struct Pkg {
    version: String,
    manifest: Value,
    bytes: Vec<u8>,
}

/// A fake portal that lists the newest published version of one package and serves every version's file.
#[derive(Default)]
struct PortalState {
    id: String,
    packages: Mutex<Vec<Pkg>>,
}

async fn fake_portal(state: Arc<PortalState>) -> (String, tokio::sync::oneshot::Sender<()>) {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_e", "name": "Engineering", "role": "member", "projects": []}]}]
    });
    let (s_cat, s_dl) = (state.clone(), state.clone());
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/auth/logout", post(|| async { Json(json!({})) }))
        .route("/portal/v1/me", get(move || { let me = me.clone(); async move { Json(me) } }))
        .route("/portal/v1/orgs/{org}/policy", get(|AxPath(_o): AxPath<String>| async { Json(json!({"orgId": "org_1", "policies": {}})) }))
        .route("/portal/v1/orgs/{org}/skills", get(|AxPath(_o): AxPath<String>| async { Json(json!({"skills": []})) }))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|AxPath(_o): AxPath<String>| async { Json(json!({"items": []})) }))
        .route("/portal/v1/catalog", get(move || { let s = s_cat.clone(); async move {
            let pkgs = s.packages.lock().unwrap();
            Json(Value::Array(pkgs.last().into_iter().map(|p| json!({
                "packageId": s.id, "version": p.version, "name": s.id, "description": "A test app.", "category": "productivity",
                "scope": {"kind": "org", "id": "org_1"}, "availability": "available", "manifest": p.manifest,
            })).collect()))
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

/// The host's terminal backend, except that the hang-up of an app in the set is ignored: its terminals keep
/// running, as a shell that outlives SIGKILL would (one stuck in the kernel), so the refusal paths can be driven.
#[derive(Clone, Default)]
struct StuckPty(Arc<Mutex<std::collections::HashSet<String>>>);

impl StuckPty {
    fn stick(&self, app: &str, stuck: bool) {
        let mut set = self.0.lock().unwrap();
        if stuck {
            set.insert(app.to_string());
        } else {
            set.remove(app);
        }
    }
}

impl mini_host::PtyApi for StuckPty {
    fn attach(&self, _id: &str) -> Option<mini_host::PtyAttachment> {
        None
    }
    fn exit_status(&self, id: &str) -> Option<Option<i32>> {
        mini_host::caps_crate::pty::PtyManager::global().exit_status(id)
    }
    fn sessions(&self) -> Vec<(Option<String>, Value)> {
        mini_host::caps_crate::pty::PtyManager::global().list_with_owner()
    }
    fn kill_owned(&self, app_id: &str) -> usize {
        let pty = mini_host::caps_crate::pty::PtyManager::global();
        if self.0.lock().unwrap().contains(app_id) {
            // Nothing is signalled; report the running ones, as a real hang-up does.
            return pty.list_with_owner().iter().filter(|(o, i)| o.as_deref() == Some(app_id) && i["status"] == "running").count();
        }
        pty.kill_owned_by(app_id)
    }
}

/// A host with the per-app worker, connected to a fake portal that offers app `a`. App `b` is installed from a
/// file. Each test owns its own ids because the terminal registry is shared by every test in this file.
struct Lifecycle {
    dir: tempfile::TempDir,
    host: mini_host::RunningHost,
    base: String,
    shell: String,
    worker: PerAppWorker,
    pty: StuckPty,
    portal: Arc<PortalState>,
    acct: String,
    a: &'static str,
    b: &'static str,
    _stop: tokio::sync::oneshot::Sender<()>,
}

/// Work one app started: a terminal (session id and shell pid) and a worker call that is still running.
struct Work {
    pid: String,
    call: tokio::task::JoinHandle<(u16, Value)>,
}

impl Lifecycle {
    async fn start(a: &'static str, b: &'static str) -> Lifecycle {
        let dir = tempfile::tempdir().unwrap();
        let worker = PerAppWorker::default();
        let pty = StuckPty::default();
        let host = HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .capabilities(mini_host::default_capabilities())
            .worker(Arc::new(worker.clone()))
            .pty(Arc::new(pty.clone()))
            .ui_dir(None)
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let (base, shell) = (host.url(), host.shell_token.clone());
        let portal = Arc::new(PortalState { id: a.to_string(), ..Default::default() });
        let (url, stop) = fake_portal(portal.clone()).await;
        let (st, acct) = call("POST", format!("{base}/api/v1/accounts"), shell.clone(), json!({"portalUrl": url, "email": "ada@acme.test", "password": "right"})).await;
        assert_eq!(st, 200, "{acct}");
        let acct = acct["id"].as_str().unwrap().to_string();
        let t = Lifecycle { dir, host, base, shell, worker, pty, portal, acct, a, b, _stop: stop };
        let pkgs = t.dir.path().join("pkgs");
        std::fs::create_dir_all(&pkgs).unwrap();
        install(&t.base, &t.shell, &pkgs, b, json!({"kind": "user"})).await;
        t
    }

    fn publish(&self, version: &str) {
        let path = app_pkg_v(self.dir.path(), self.a, version);
        let bytes = std::fs::read(path).unwrap();
        let manifest = json!({ "schema": "mini.app/v1", "id": self.a, "name": self.a, "version": version });
        self.portal.packages.lock().unwrap().push(Pkg { version: version.into(), manifest, bytes });
    }

    /// Installs `a` from the portal (source `portal:<account>`) and allows its terminal.
    async fn install_from_portal(&self, version: &str) {
        let (st, r) = call("POST", format!("{}/api/v1/apps/install", self.base), self.shell.clone(), json!({"source": {"kind": "catalog", "from": self.acct, "packageId": self.a, "version": version}})).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = call("POST", format!("{}/api/v1/apps/install/confirm", self.base), self.shell.clone(), json!({"reviewId": r["review"]["id"], "grants": ["host.pty"]})).await;
            assert_eq!(st, 200, "{r}");
        }
    }

    async fn start_work(&self, id: &str) -> Work {
        let pidfile = self.dir.path().join(format!("{id}.pid"));
        let _ = std::fs::remove_file(&pidfile);
        let (_sid, pid) = spawn_with_pid(&self.base, &self.shell, id, &pidfile, "").await;
        let call = tokio::spawn(call("POST", format!("{}/api/v1/actions/invoke", self.base), self.shell.clone(), json!({ "action": format!("{id}.hang.v1"), "input": {} })));
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        while self.worker.running(id) < 1 {
            assert!(tokio::time::Instant::now() < deadline, "the worker call of {id} never started");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        Work { pid, call }
    }

    /// `a`'s terminal and worker call ended (the call with the app stopped as the reason); `b`'s terminal is alive.
    async fn assert_only_a_stopped(&self, a: Work, b: &Work, what: &str) {
        let (st, r) = tokio::time::timeout(Duration::from_secs(10), a.call).await.unwrap_or_else(|_| panic!("{what}: the worker call of {} is still waiting", self.a)).unwrap();
        assert_eq!(st, 409, "{what}: {r}");
        assert_eq!(self.worker.running(self.a), 0, "{what}: a worker call of {} is still running", self.a);
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        while alive(&a.pid) {
            assert!(tokio::time::Instant::now() < deadline, "{what}: the terminal of {} is still running", self.a);
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(alive(&b.pid), "{what}: the terminal of {} must stay", self.b);
        assert_eq!(self.worker.running(self.b), 1, "{what}: the worker call of {} must stay", self.b);
    }

    async fn finish(self, b: Work) {
        self.worker.stop(self.b);
        let _ = b.call.await;
        self.host.stop().await.unwrap();
    }
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn upgrade_stops_the_old_versions_work() {
    let t = Lifecycle::start("dev.test.up", "dev.test.upkeep").await;
    t.publish("1.0.0");
    t.install_from_portal("1.0.0").await;
    let (a, b) = (t.start_work(t.a).await, t.start_work(t.b).await);
    t.publish("1.0.1");
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/update", t.base, t.a), t.shell.clone(), json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    t.assert_only_a_stopped(a, &b, "upgrade").await;
    t.finish(b).await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rollback_stops_the_failed_versions_work() {
    let t = Lifecycle::start("dev.test.rb", "dev.test.rbkeep").await;
    t.publish("1.0.0");
    t.install_from_portal("1.0.0").await;
    t.publish("1.0.1");
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/update", t.base, t.a), t.shell.clone(), json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    let (a, b) = (t.start_work(t.a).await, t.start_work(t.b).await);
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/started", t.base, t.a), t.shell.clone(), t.failed_to_start().await).await;
    assert_eq!((st, r["rolledBack"].clone(), r["version"].clone()), (200, json!(true), json!("1.0.0")), "{r}");
    t.assert_only_a_stopped(a, &b, "rollback").await;
    t.finish(b).await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn disable_stops_the_apps_work() {
    let t = Lifecycle::start("dev.test.off", "dev.test.offkeep").await;
    install(&t.base, &t.shell, &t.dir.path().join("pkgs"), t.a, json!({"kind": "user"})).await;
    let (a, b) = (t.start_work(t.a).await, t.start_work(t.b).await);
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/disable", t.base, t.a), t.shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    t.assert_only_a_stopped(a, &b, "disable").await;
    t.finish(b).await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn disconnecting_the_account_stops_its_apps_work() {
    let t = Lifecycle::start("dev.test.org", "dev.test.orgkeep").await;
    t.publish("1.0.0");
    t.install_from_portal("1.0.0").await;
    let (a, b) = (t.start_work(t.a).await, t.start_work(t.b).await);
    let (st, r) = call("DELETE", format!("{}/api/v1/accounts/{}", t.base, t.acct), t.shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    t.assert_only_a_stopped(a, &b, "disconnect").await;
    let (_, apps) = call("GET", format!("{}/api/v1/apps", t.base), t.shell.clone(), json!({})).await;
    let ids: Vec<&str> = apps.as_array().unwrap().iter().filter_map(|a| a["id"].as_str()).collect();
    assert!(!ids.contains(&t.a) && ids.contains(&t.b), "{ids:?}");
    t.finish(b).await;
}

/// Starts a terminal for `id` whose shell notes the hang-up and keeps running until it is killed about 1.5 s
/// later, runs `op` and checks that another request is answered while the shell is still alive (`op` waits for
/// the shell off the async runtime), and that the shell is gone when `op` returns.
async fn assert_wait_is_off_the_runtime(t: &Lifecycle, id: &str, context: Option<&Value>, method: &'static str, path: String, what: &str) {
    let hupfile = t.dir.path().join(format!("{id}.hup"));
    let trap = format!("trap 'echo hup > {}' HUP; ", hupfile.display());
    let (_sid, pid) = spawn_with_pid_in(&t.base, &t.shell, id, &t.dir.path().join(format!("{id}.pid")), &trap, context).await;
    let op = tokio::spawn(call(method, format!("{}{path}", t.base), t.shell.clone(), json!({})));
    read_when_written(&hupfile, &format!("{what}: the hang-up")).await;
    let (st, r) = call("GET", format!("{}/api/v1/sessions", t.base), t.shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert!(alive(&pid), "{what}: another request was only answered after the wait for the shell");
    let (st, r) = op.await.unwrap();
    assert_eq!(st, 200, "{what}: {r}");
    assert!(!alive(&pid), "{what}: the shell was still running when the request returned");
}

/// One runtime thread on purpose (like the uninstall test above): disabling an app, disconnecting the account it
/// came from and deleting the workspace it is installed in can each wait for a shell, and none of those waits may
/// hold up other requests.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn disable_disconnect_and_workspace_delete_wait_off_the_runtime() {
    let t = Lifecycle::start("dev.test.wait", "dev.test.waitoff").await;
    let pkgs = t.dir.path().join("pkgs");
    let b = t.b;
    assert_wait_is_off_the_runtime(&t, b, None, "POST", format!("/api/v1/apps/{b}/disable"), "disable").await;

    let (st, ws) = call("POST", format!("{}/api/v1/local/workspaces", t.base), t.shell.clone(), json!({"name": "Scratch"})).await;
    assert_eq!(st, 200, "{ws}");
    let ws = ws["id"].as_str().unwrap().to_string();
    install(&t.base, &t.shell, &pkgs, "dev.test.waitws", json!({"kind": "workspace", "id": ws})).await;
    assert_wait_is_off_the_runtime(&t, "dev.test.waitws", Some(&json!({ "workspace": ws })), "DELETE", format!("/api/v1/local/workspaces/{ws}"), "workspace delete").await;

    t.publish("1.0.0");
    t.install_from_portal("1.0.0").await;
    let a = t.a;
    assert_wait_is_off_the_runtime(&t, a, None, "DELETE", format!("/api/v1/accounts/{}", t.acct), "disconnect").await;
    t.host.stop().await.unwrap();
}

/// A request that was already let in when a removal began starts nothing: while the removal waits for a shell that ignores the
/// hang-up, the app's token still works, and a terminal or a call it opened then used to keep the app or outlive it.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn nothing_new_starts_for_an_app_that_is_being_removed() {
    const LEAVING: &str = "dev.test.leaving";
    let dir = tempfile::tempdir().unwrap();
    let worker = HangWorker::default();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .capabilities(mini_host::default_capabilities())
        .worker(Arc::new(worker.clone()))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let (base, shell) = (host.url(), host.shell_token.clone());
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    install(&base, &shell, &pkgs, LEAVING, json!({"kind": "user"})).await;
    let (_, r) = call("POST", format!("{base}/api/v1/apps/{LEAVING}/token"), shell.clone(), json!({ "instance": "i1" })).await;
    let tk = r["token"].as_str().unwrap().to_string();
    let hupfile = dir.path().join("hup");
    let trap = format!("trap 'echo hup > {}' HUP; ", hupfile.display());
    let (_sid, pid) = spawn_with_pid(&base, &shell, LEAVING, &dir.path().join("pid"), &trap).await;

    let removal = tokio::spawn(call("DELETE", format!("{base}/api/v1/apps/{LEAVING}"), shell.clone(), json!({})));
    read_when_written(&hupfile, "the hang-up").await;
    let terminal = call("POST", format!("{base}/api/v1/cap/host.pty/spawn"), tk.clone(), json!({ "shell": "/bin/sh", "cols": 80, "rows": 24 }));
    let work = call("POST", format!("{base}/api/v1/actions/invoke"), shell.clone(), json!({ "action": format!("{LEAVING}.hang.v1"), "input": {} }));
    let view = call("POST", format!("{base}/api/v1/actions/invoke"), shell.clone(), json!({ "action": format!("{LEAVING}.ui.v1"), "input": {} }));
    let asked = tokio::time::timeout(Duration::from_secs(10), async { tokio::join!(terminal, work, view) }).await.expect("something new started");
    for (st, r) in [asked.0, asked.1, asked.2] {
        assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("removing")), "{r}");
        assert!(r["error"]["message"].as_str().unwrap().contains("is being removed"), "{r}");
    }
    let (st, r) = removal.await.unwrap();
    assert_eq!(st, 200, "a terminal that started meanwhile kept the app: {r}");
    assert!(!alive(&pid), "the shell was still running when the removal returned");
    assert_eq!(running_ids(&base, &shell).await, Vec::<String>::new());
    assert_eq!(worker.0.running.load(Ordering::SeqCst), 0);

    // It can be installed again, and works.
    install(&base, &shell, &pkgs, LEAVING, json!({"kind": "user"})).await;
    spawn_in(&base, &shell, LEAVING, None, None).await;
    host.stop().await.unwrap();
}

/// Two uninstalls of one app at the same time run one after the other: one removes it, the other finds it gone.
/// The shell ignores the hang-up, so the first uninstall is still waiting when the second arrives.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_concurrent_uninstalls_remove_the_app_once() {
    const TWICE: &str = "dev.test.twice";
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    install(&base, &shell, &pkgs, TWICE, json!({"kind": "user"})).await;
    let hupfile = dir.path().join("hup");
    let trap = format!("trap 'echo hup > {}' HUP; ", hupfile.display());
    let (_sid, pid) = spawn_with_pid(&base, &shell, TWICE, &dir.path().join("pid"), &trap).await;
    let url = format!("{base}/api/v1/apps/{TWICE}");
    let first = tokio::spawn(call("DELETE", url.clone(), shell.clone(), json!({})));
    read_when_written(&hupfile, "the hang-up").await;
    let second = tokio::spawn(call("DELETE", url, shell.clone(), json!({})));
    let (a, b) = (first.await.unwrap(), second.await.unwrap());
    assert_eq!((a.0, b.0), (200, 404), "the first removes the app, the second finds it gone: {} / {}", a.1, b.1);
    assert!(!alive(&pid), "the shell was still running when the uninstalls returned");
    let (st, log) = call("GET", format!("{base}/api/v1/activity?app={TWICE}&limit=200"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{log}");
    let removed = log.as_array().unwrap().iter().filter(|row| row.as_object().unwrap().values().any(|v| v == "app.uninstalled")).count();
    assert_eq!(removed, 1, "the app was removed {removed} times: {log}");
    host.stop().await.unwrap();
}

// ---------------------------------------------------------------- refusals: a terminal that will not close

impl Lifecycle {
    async fn app(&self) -> Value {
        let (st, r) = call("GET", format!("{}/api/v1/apps/{}", self.base, self.a), self.shell.clone(), json!({})).await;
        assert_eq!(st, 200, "{r}");
        r
    }

    /// The versions of `a` that are unpacked, in order. A version's folder is named by its package hash, so the
    /// version is read from the manifest inside it.
    fn unpacked_versions(&self) -> Vec<String> {
        let packages = self.dir.path().join("profile").join("packages").join(self.a);
        let mut versions: Vec<String> = std::fs::read_dir(packages)
            .unwrap()
            .filter_map(|entry| std::fs::read(entry.unwrap().path().join("manifest.json")).ok())
            .map(|bytes| serde_json::from_slice::<Value>(&bytes).unwrap()["version"].as_str().unwrap().to_string())
            .collect();
        versions.sort();
        versions
    }

    /// The shell's report that the installed version of `a` did not start. It counts only when it names the exact
    /// installation the shell opened.
    async fn failed_to_start(&self) -> Value {
        let installed = self.app().await;
        json!({ "scope": installed["scope"], "sha256": installed["sha256"], "installedAt": installed["installedAt"],
            "ok": false, "error": "The screen stayed blank" })
    }

    /// The operation was refused because `a`'s terminal did not close, and the message says what did happen:
    /// `a`'s worker call was stopped (it ends with the app stopped as the reason) and its terminal still runs.
    async fn assert_refused(&self, st: u16, r: &Value, a: &mut Work, what: &str) {
        assert_eq!(st, 409, "{what}: {r}");
        let msg = r["error"]["message"].as_str().unwrap_or_default();
        assert!(msg.contains("did not close, so the change was not made") && msg.contains("worker calls were stopped"), "{what}: {msg}");
        let (st, res) = tokio::time::timeout(Duration::from_secs(10), &mut a.call).await.unwrap_or_else(|_| panic!("{what}: the worker call is still waiting")).unwrap();
        assert_eq!(st, 409, "{what}: the worker call was not stopped: {res}");
        assert!(alive(&a.pid), "{what}: the stuck terminal is gone");
    }

    /// The terminal can close again; the second try goes through and ends it.
    async fn assert_closed_after_retry(&self, a: &Work, what: &str) {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        while alive(&a.pid) {
            assert!(tokio::time::Instant::now() < deadline, "{what}: the terminal of {} is still running after the second try", self.a);
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}

fn grant_ids(app: &Value) -> Vec<String> {
    let mut ids: Vec<String> = app["grants"].as_array().unwrap().iter().filter_map(|g| g["id"].as_str().map(String::from)).collect();
    ids.sort();
    ids
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refused_upgrade_keeps_the_old_version_grants_and_files() {
    let t = Lifecycle::start("dev.test.upstuck", "dev.test.upstuckkeep").await;
    t.publish("1.0.0");
    t.install_from_portal("1.0.0").await;
    let before = t.app().await;
    assert!(!grant_ids(&before).is_empty(), "{before}");
    let (mut a, b) = (t.start_work(t.a).await, t.start_work(t.b).await);
    t.pty.stick(t.a, true);
    t.publish("1.0.1");
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/update", t.base, t.a), t.shell.clone(), json!({})).await;
    t.assert_refused(st, &r, &mut a, "upgrade").await;
    let after = t.app().await;
    assert_eq!(after["version"], "1.0.0", "{after}");
    assert_eq!(grant_ids(&after), grant_ids(&before), "the old grants were not put back: {after}");
    assert_eq!(t.unpacked_versions(), ["1.0.0"], "the old version's files must stay and the new version's must not");
    assert!(alive(&b.pid) && t.worker.running(t.b) == 1, "the other app's work must stay");
    t.pty.stick(t.a, false);
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/update", t.base, t.a), t.shell.clone(), json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    t.assert_closed_after_retry(&a, "upgrade").await;
    t.finish(b).await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refused_disable_leaves_the_app_on() {
    let t = Lifecycle::start("dev.test.offstuck", "dev.test.offstuckkeep").await;
    install(&t.base, &t.shell, &t.dir.path().join("pkgs"), t.a, json!({"kind": "user"})).await;
    let (mut a, b) = (t.start_work(t.a).await, t.start_work(t.b).await);
    t.pty.stick(t.a, true);
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/disable", t.base, t.a), t.shell.clone(), json!({})).await;
    t.assert_refused(st, &r, &mut a, "disable").await;
    let app = t.app().await;
    assert_eq!(app["enabled"], true, "{app}");
    assert!(alive(&b.pid) && t.worker.running(t.b) == 1, "the other app's work must stay");
    t.pty.stick(t.a, false);
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/disable", t.base, t.a), t.shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.app().await["enabled"], false);
    t.assert_closed_after_retry(&a, "disable").await;
    t.finish(b).await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refused_rollback_keeps_the_probation() {
    let t = Lifecycle::start("dev.test.rbstuck", "dev.test.rbstuckkeep").await;
    t.publish("1.0.0");
    t.install_from_portal("1.0.0").await;
    t.publish("1.0.1");
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/update", t.base, t.a), t.shell.clone(), json!({})).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("updated")), "{r}");
    let (mut a, b) = (t.start_work(t.a).await, t.start_work(t.b).await);
    t.pty.stick(t.a, true);
    let failed = t.failed_to_start().await;
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/started", t.base, t.a), t.shell.clone(), failed.clone()).await;
    t.assert_refused(st, &r, &mut a, "rollback").await;
    assert_eq!(t.app().await["version"], "1.0.1");
    let (st, u) = call("GET", format!("{}/api/v1/updates", t.base), t.shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{u}");
    let on_probation = u["probation"].as_array().unwrap().iter().any(|p| p["appId"] == t.a && p["version"] == "1.0.1");
    assert!(on_probation, "the probation record is gone: {u}");
    assert_eq!(t.unpacked_versions(), ["1.0.0", "1.0.1"], "both versions' files must stay");
    assert!(alive(&b.pid) && t.worker.running(t.b) == 1, "the other app's work must stay");
    t.pty.stick(t.a, false);
    let (st, r) = call("POST", format!("{}/api/v1/apps/{}/started", t.base, t.a), t.shell.clone(), failed).await;
    assert_eq!((st, r["rolledBack"].clone(), r["version"].clone()), (200, json!(true), json!("1.0.0")), "{r}");
    t.assert_closed_after_retry(&a, "rollback").await;
    t.finish(b).await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refused_disconnect_keeps_the_account_and_its_token() {
    let t = Lifecycle::start("dev.test.orgstuck", "dev.test.orgstuckkeep").await;
    t.publish("1.0.0");
    t.install_from_portal("1.0.0").await;
    let (mut a, b) = (t.start_work(t.a).await, t.start_work(t.b).await);
    t.pty.stick(t.a, true);
    let (st, r) = call("DELETE", format!("{}/api/v1/accounts/{}", t.base, t.acct), t.shell.clone(), json!({})).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("apps_not_removed")), "{r}");
    assert_eq!(r["error"]["detail"]["apps"], json!([t.a]), "{r}");
    let (st, call_r) = tokio::time::timeout(Duration::from_secs(10), &mut a.call).await.expect("the worker call is still waiting").unwrap();
    assert_eq!(st, 409, "the worker call was not stopped: {call_r}");
    assert!(alive(&a.pid), "the stuck terminal is gone");
    let (_, accounts) = call("GET", format!("{}/api/v1/accounts", t.base), t.shell.clone(), json!({})).await;
    assert!(accounts.as_array().unwrap().iter().any(|x| x["id"] == t.acct.as_str()), "the account was removed: {accounts}");
    // The token is still in the vault: a refresh signs in to the portal with it.
    let (st, me) = call("POST", format!("{}/api/v1/accounts/{}/refresh", t.base, t.acct), t.shell.clone(), json!({})).await;
    assert_eq!(st, 200, "the account's token is gone after the refusal: {me}");
    assert!(alive(&b.pid) && t.worker.running(t.b) == 1, "the other app's work must stay");
    t.pty.stick(t.a, false);
    let (st, r) = call("DELETE", format!("{}/api/v1/accounts/{}", t.base, t.acct), t.shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    t.assert_closed_after_retry(&a, "disconnect").await;
    let (_, accounts) = call("GET", format!("{}/api/v1/accounts", t.base), t.shell.clone(), json!({})).await;
    assert!(!accounts.as_array().unwrap().iter().any(|x| x["id"] == t.acct.as_str()), "{accounts}");
    t.finish(b).await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_reviewed_removal_will_not_touch_an_identical_reinstall() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let id = "dev.test.reviewed-removal";
    let app = format!("{base}/api/v1/apps/{id}");
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let pkg = app_pkg(&pkgs, id);
    let install_same_package = || async {
        let (status, first) = call("POST", format!("{base}/api/v1/apps/install"), shell.clone(), json!({
            "source": {"kind": "file", "path": pkg}, "scope": {"kind": "user"},
        })).await;
        assert_eq!(status, 200, "{first}");
        if first["status"] == "review" {
            let (status, confirmed) = call("POST", format!("{base}/api/v1/apps/install/confirm"), shell.clone(), json!({
                "reviewId": first["review"]["id"], "grants": ["host.pty"],
            })).await;
            assert_eq!(status, 200, "{confirmed}");
        }
    };
    install_same_package().await;
    let (status, first) = call("GET", app.clone(), shell.clone(), json!({})).await;
    assert_eq!(status, 200);
    let original = first["uninstallReview"]["purge"].as_str().expect("the review names this exact install");
    let (status, removed) = call("DELETE", format!("{app}?scope=user"), shell.clone(), json!({})).await;
    assert_eq!(status, 200, "{removed}");
    install_same_package().await;
    let (_, second) = call("GET", app.clone(), shell.clone(), json!({})).await;
    assert_eq!(first["sha256"], second["sha256"]);
    let replacement = second["uninstallReview"]["purge"].as_str().unwrap();
    assert_ne!(original, replacement);
    let pty = spawn_in(&base, &shell, id, None, None).await;

    let (_, token) = call("POST", format!("{app}/token"), shell.clone(), json!({"instance":"notes"})).await;
    let app_token = token["token"].as_str().unwrap().to_string();
    let (status, stored) = call("POST", format!("{base}/api/v1/cap/storage.kv/set"), app_token.clone(), json!({
        "key":"synthetic-note", "value":"keep this replacement's data",
    })).await;
    assert_eq!(status, 200, "{stored}");

    let decline = |token: &str, purge| call("POST", format!("{app}/uninstall-reviewed"), shell.clone(), json!({
        "scope": "user", "review": token, "purge": purge,
    }));
    assert_eq!(decline(original, true).await.0, 409);
    assert_eq!(decline(replacement, false).await.0, 409, "the review also binds the data choice");
    assert!(running_ids(&base, &shell).await.contains(&pty));
    let (status, stored) = call("POST", format!("{base}/api/v1/cap/storage.kv/get"), app_token, json!({"key":"synthetic-note"})).await;
    assert_eq!(status, 200);
    assert_eq!(stored["value"], "keep this replacement's data");
    let (status, current) = call("GET", app.clone(), shell.clone(), json!({})).await;
    assert_eq!(status, 200);
    assert_eq!(current["uninstallReview"]["purge"], replacement);
    assert_eq!(decline(replacement, true).await.0, 200);
    assert!(!running_ids(&base, &shell).await.contains(&pty));
    host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "requires offline Shell UI dependencies and Corepack"]
async fn rendered_library_removal_preserves_a_replacement() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let id = mini_contract::new_id("dev.test.shell-removal").replace('_', "-");
    let pkg = app_pkg(dir.path(), &id);
    let (status, first) = call("POST", format!("{base}/api/v1/apps/install"), shell.clone(), json!({
        "source": {"kind": "file", "path": pkg}, "scope": {"kind": "user"},
    })).await;
    assert_eq!(status, 200);
    if first["status"] == "review" {
        let (status, _) = call("POST", format!("{base}/api/v1/apps/install/confirm"), shell.clone(), json!({
            "reviewId": first["review"]["id"], "grants": [],
        })).await;
        assert_eq!(status, 200);
    }
    let passed = tokio::task::spawn_blocking(move || {
        std::process::Command::new("corepack")
            .args(["pnpm", "--filter", "@mini/shell", "exec", "vitest", "run",
                "src/pages/tests/library.uninstall.ui.test.ts", "-t", "real Host"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P380_BASE", base)
            .env("MINI_P380_TOKEN", shell)
            .env("MINI_P380_APP", id)
            .env("MINI_P380_PACKAGE", pkg)
            .status()
            .map(|status| status.success())
    }).await.unwrap().unwrap();
    host.stop().await.unwrap();
    assert!(passed);
}

const PROC_APP: &str = "dev.test.procs";
const SCHED_PURGE: &str = "dev.test.sched-purge";
const SCHED_KEEP: &str = "dev.test.sched-keep";

/// An app that may run `sleep` in the background and keep schedules.
fn bg_pkg(dir: &Path, id: &str) -> PathBuf {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": id, "version": "0.1.0",
        "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [{"id": format!("{id}.hang.v1"), "title": "Hang", "sideEffect": "none", "handler": "worker"}],
        "capabilities": [
            {"id": "storage.kv"},
            {"id": "host.process", "commands": ["sleep"], "reason": "Wait"},
            {"id": "schedule", "reason": "Run on time"}
        ]
    });
    build_pkg(dir, id, &[("manifest.json", manifest.to_string()), ("ui/index.html", "<p>t</p>".into()), ("worker.js", "export default {}".into())])
}

async fn install_bg(base: &str, shell: &str, dir: &Path, id: &str) -> String {
    let (st, r) = call("POST", format!("{base}/api/v1/apps/install"), shell.into(), json!({ "source": { "kind": "file", "path": bg_pkg(dir, id) }, "scope": {"kind": "user"} })).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let (st, r) = call("POST", format!("{base}/api/v1/apps/install/confirm"), shell.into(), json!({ "reviewId": r["review"]["id"], "grants": ["storage.kv", "host.process", "schedule"] })).await;
        assert_eq!(st, 200, "{r}");
    }
    let (_, r) = call("POST", format!("{base}/api/v1/apps/{id}/token"), shell.into(), json!({ "instance": "i1" })).await;
    r["token"].as_str().unwrap_or_else(|| panic!("no token for {id}: {r}")).to_string()
}

async fn start_sleep(base: &str, tk: &str) {
    let (st, r) = call("POST", format!("{base}/api/v1/cap/host.process/start"), tk.into(), json!({ "command": "sleep", "args": ["60"] })).await;
    assert_eq!(st, 200, "{r}");
}

/// Stop and uninstall end the app's `host.process` background tasks, not only its terminals (finding caps-runtime-2).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stop_and_uninstall_end_background_process_tasks() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let tk = install_bg(&base, &shell, dir.path(), PROC_APP).await;

    start_sleep(&base, &tk).await;
    assert_eq!(mini_host::caps_crate::running_owned_processes(PROC_APP), 1);
    let (st, r) = call("POST", format!("{base}/api/v1/apps/{PROC_APP}/stop"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["stopped"]["processes"], 1, "{r}");
    assert_eq!(r["stillRunning"], 0, "{r}");
    assert_eq!(mini_host::caps_crate::running_owned_processes(PROC_APP), 0, "stop returned with the task still running");

    let tk = install_bg(&base, &shell, dir.path(), PROC_APP).await;
    start_sleep(&base, &tk).await;
    let (st, r) = call("DELETE", format!("{base}/api/v1/apps/{PROC_APP}"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(mini_host::caps_crate::running_owned_processes(PROC_APP), 0, "uninstall returned with the task still running");
    host.stop().await.unwrap();
}

async fn schedule_ids(base: &str, tk: &str) -> Vec<String> {
    let (st, r) = call("POST", format!("{base}/api/v1/cap/schedule/list"), tk.into(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    r["schedules"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap().to_string()).collect()
}

/// Removing an app with its data removes its schedules, so a reinstall does not revive them; keeping the data keeps
/// them (finding state-store-data-2).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn uninstall_with_purge_forgets_schedules_and_keeping_data_keeps_them() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    for (id, purge) in [(SCHED_PURGE, true), (SCHED_KEEP, false)] {
        let tk = install_bg(&base, &shell, dir.path(), id).await;
        let (st, r) = call("POST", format!("{base}/api/v1/cap/schedule/set"), tk.clone(), json!({ "id": "r1", "every": 60, "action": format!("{id}.hang.v1") })).await;
        assert_eq!(st, 200, "{r}");
        assert_eq!(schedule_ids(&base, &tk).await, ["r1"]);
        let (st, r) = call("DELETE", format!("{base}/api/v1/apps/{id}?purge={purge}"), shell.clone(), json!({})).await;
        assert_eq!(st, 200, "{r}");
        let tk = install_bg(&base, &shell, dir.path(), id).await;
        let left = schedule_ids(&base, &tk).await;
        if purge {
            assert!(left.is_empty(), "a schedule of a removed app came back with its data deleted: {left:?}");
        } else {
            assert_eq!(left, ["r1"], "keeping the data keeps the schedules");
        }
    }
    host.stop().await.unwrap();
}

// ---------------------------------------------------------------- the app's own pending asks

const ASKER: &str = "dev.test.asker";

/// An app that declares the per-use `vault`, so each use raises a credential card.
fn asker_pkg(dir: &Path) -> PathBuf {
    let manifest = json!({
        "schema": "mini.app/v1", "id": ASKER, "name": ASKER, "version": "0.1.0",
        "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "storage.kv"}, {"id": "vault", "reason": "Fill logins"}]
    });
    build_pkg(dir, "asker", &[("manifest.json", manifest.to_string()), ("ui/index.html", "<p>t</p>".into()), ("worker.js", "export default {}".into())])
}

/// Starts a vault call for the app (it waits on a card) and returns the call and the card's id.
async fn raise_card(base: &str, shell: &str) -> (tokio::task::JoinHandle<(u16, Value)>, String) {
    let (_, r) = call("POST", format!("{base}/api/v1/apps/{ASKER}/token"), shell.into(), json!({ "instance": "i1" })).await;
    let tk = r["token"].as_str().unwrap_or_else(|| panic!("no token: {r}")).to_string();
    let waiting = tokio::spawn(call("POST", format!("{base}/api/v1/cap/vault/list"), tk, json!({ "site": "github.com" })));
    for _ in 0..100 {
        let (_, list) = call("GET", format!("{base}/api/v1/requests?status=pending"), shell.into(), json!({})).await;
        let card = list.as_array().into_iter().flatten().find(|r| r["appId"] == ASKER && r["kind"] == "credential");
        if let Some(card) = card {
            return (waiting, card["id"].as_str().unwrap().to_string());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the vault call raised no card");
}

async fn assert_card_expired(base: &str, shell: &str, waiting: tokio::task::JoinHandle<(u16, Value)>, card: &str, how: &str) {
    let (st, r) = tokio::time::timeout(Duration::from_secs(10), waiting).await.unwrap_or_else(|_| panic!("{how}: the call still waits")).unwrap();
    assert_ne!(st, 200, "{how}: {r}");
    let (_, row) = call("GET", format!("{base}/api/v1/requests/{card}"), shell.into(), json!({})).await;
    assert_eq!(row["status"], "expired", "{how}: {row}");
    // A late Always on the closed card changes nothing and leaves no grant for the app.
    let (st, _) = call("POST", format!("{base}/api/v1/requests/{card}/decide"), shell.into(), json!({ "decision": "allow_always" })).await;
    assert_ne!(st, 200, "{how}: a closed card takes no answer");
    let (_, grants) = call("GET", format!("{base}/api/v1/grants"), shell.into(), json!({})).await;
    let leftover = grants.as_array().into_iter().flatten().any(|g| g["appId"] == ASKER && g["grantedBy"] == "request");
    assert!(!leftover, "{how}: {grants}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stop_disable_and_uninstall_expire_the_apps_pending_cards() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let pkg = asker_pkg(&pkgs);
    let (st, r) = call("POST", format!("{base}/api/v1/apps/install"), shell.clone(), json!({ "source": { "kind": "file", "path": pkg }, "scope": {"kind": "user"} })).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let (st, r) = call("POST", format!("{base}/api/v1/apps/install/confirm"), shell.clone(), json!({ "reviewId": r["review"]["id"], "grants": ["vault"] })).await;
        assert_eq!(st, 200, "{r}");
    }

    let (waiting, card) = raise_card(&base, &shell).await;
    let (st, r) = call("POST", format!("{base}/api/v1/apps/{ASKER}/stop"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_card_expired(&base, &shell, waiting, &card, "stop").await;

    let (waiting, card) = raise_card(&base, &shell).await;
    let (st, r) = call("POST", format!("{base}/api/v1/apps/{ASKER}/disable"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_card_expired(&base, &shell, waiting, &card, "disable").await;
    let (st, r) = call("POST", format!("{base}/api/v1/apps/{ASKER}/enable"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");

    let (waiting, card) = raise_card(&base, &shell).await;
    let (st, r) = call("DELETE", format!("{base}/api/v1/apps/{ASKER}"), shell.clone(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_card_expired(&base, &shell, waiting, &card, "uninstall").await;
    host.stop().await.unwrap();
}

async fn take_back(base: &str, shell: &str, id: &str, capability: &str) -> Value {
    let (_, app) = call("GET", format!("{base}/api/v1/apps/{id}"), shell.into(), json!({})).await;
    let grant = app["grants"].as_array().unwrap().iter().find(|g| g["capability"] == capability).unwrap_or_else(|| panic!("no grant: {app}"))["id"].as_str().unwrap().to_string();
    let (st, r) = call("DELETE", format!("{base}/api/v1/grants/{grant}"), shell.into(), json!({})).await;
    assert_eq!(st, 200, "{r}");
    r
}

async fn gone_soon(what: &str, gone: impl Fn() -> bool) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while !gone() {
        assert!(tokio::time::Instant::now() < deadline, "{what} went on after its access was taken back");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

const TAKEN_PTY: &str = "dev.test.taken-pty";
const TAKEN_PROC: &str = "dev.test.taken-proc";

/// Taking the terminal access back closes the terminals it opened, a shell that ignores the hang-up included, and no other app's.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn taking_the_terminal_access_back_closes_the_terminals() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let other = "dev.test.taken-other";
    install(&base, &shell, &pkgs, TAKEN_PTY, json!({"kind": "user"})).await;
    install(&base, &shell, &pkgs, other, json!({"kind": "user"})).await;
    let (_, a) = spawn_with_pid(&base, &shell, TAKEN_PTY, &dir.path().join("pid-a"), "").await;
    let (_, b) = spawn_with_pid(&base, &shell, TAKEN_PTY, &dir.path().join("pid-b"), "trap '' HUP; ").await;
    let (_, kept) = spawn_with_pid(&base, &shell, other, &dir.path().join("pid-c"), "").await;
    assert_eq!(take_back(&base, &shell, TAKEN_PTY, "host.pty").await["ended"], 2);
    gone_soon("a terminal", || !alive(&a) && !alive(&b)).await;
    assert!(alive(&kept), "another app's terminal was closed");
    host.stop().await.unwrap();
}

/// Taking the access to run programs back ends the ones in the background and the one a call is waiting for.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn taking_the_program_access_back_stops_the_programs() {
    let dir = tempfile::tempdir().unwrap();
    let (host, base, shell) = start_host(dir.path()).await;
    let tk = install_bg(&base, &shell, dir.path(), TAKEN_PROC).await;
    start_sleep(&base, &tk).await;
    let waiting = tokio::spawn(call("POST", format!("{base}/api/v1/cap/host.process/run"), tk.clone(), json!({ "command": "sleep", "args": ["25"], "timeoutMs": 28_000 })));
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(!waiting.is_finished());
    // Another access of the same app is none of theirs.
    take_back(&base, &shell, TAKEN_PROC, "schedule").await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(mini_host::caps_crate::running_owned_processes(TAKEN_PROC), 1);
    assert!(!waiting.is_finished());
    assert_eq!(take_back(&base, &shell, TAKEN_PROC, "host.process").await["ended"], 1);
    gone_soon("a background program", || mini_host::caps_crate::running_owned_processes(TAKEN_PROC) == 0).await;
    let (st, r) = tokio::time::timeout(Duration::from_secs(5), waiting).await.expect("the waited-for program ran on").unwrap();
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_granted")), "{r}");
    host.stop().await.unwrap();
}
