//! Uninstalling an app ends everything the app started: its terminals, its running worker calls and the UI
//! calls waiting on its views. Another app's work is left alone. (Release hardening, phase 3, task 4.)

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniError, MiniResult, WorkerExecutor};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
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
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": id, "version": "0.1.0",
        "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [
            {"id": format!("{id}.hang.v1"), "title": "Hang", "sideEffect": "none", "handler": "worker"},
            {"id": format!("{id}.ui.v1"), "title": "UI", "sideEffect": "none", "handler": "ui"}
        ],
        "capabilities": [{"id": "storage.kv"}, {"id": "host.pty", "reason": "Shell"}]
    });
    build_pkg(dir, id, &[("manifest.json", manifest.to_string()), ("ui/index.html", "<p>t</p>".into()), ("worker.js", "export default {}".into())])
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

async fn spawn_in(base: &str, shell: &str, id: &str, args: Option<Vec<&str>>) -> String {
    let (_, r) = call("POST", format!("{base}/api/v1/apps/{id}/token"), shell.into(), json!({ "instance": "i1" })).await;
    let tk = r["token"].as_str().unwrap().to_string();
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
    let script = format!("{prelude}echo $$ > {}; while :; do sleep 1; done", pidfile.display());
    let sid = spawn_in(base, shell, id, Some(vec!["-c", &script])).await;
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
