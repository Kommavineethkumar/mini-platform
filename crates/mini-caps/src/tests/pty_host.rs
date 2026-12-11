#![allow(clippy::await_holding_lock)] // PTY_LOCK serializes the pty tests on purpose
//! The detached terminal host: shells outlive the manager that started them, and a new manager takes them back.
use super::pty::PTY_LOCK;
use crate::pty::*;
use crate::pty_host::{Req, SOCK_NAME};
use crate::pty_remote::{set_keep_shells, Remote};
use mini_contract::*;
use crate::testutil::*;
use std::os::unix::fs::PermissionsExt;
use std::sync::Arc;
use std::time::{Duration, Instant};

fn opts(script: &str) -> SpawnOptions {
    SpawnOptions {
        cwd: std::env::temp_dir(),
        shell: Some("/bin/sh".into()),
        args: Some(vec!["-c".into(), script.into()]),
        cols: 80,
        rows: 24,
        env: vec![],
        owner: Some("dev.term".into()),
    }
}

async fn read_until(mgr: &PtyManager, id: &str, needle: &str) -> String {
    let (_tx, mut rx, snap) = mgr.attach(id).expect("session");
    let mut all = String::from_utf8_lossy(&snap).into_owned();
    let end = Instant::now() + Duration::from_secs(10);
    while !all.contains(needle) {
        let left = end.saturating_duration_since(Instant::now());
        match tokio::time::timeout(left, rx.recv()).await {
            Ok(Ok(chunk)) => all.push_str(&String::from_utf8_lossy(&chunk)),
            _ => break,
        }
    }
    all
}

fn alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

fn wait_exited(mgr: &PtyManager, id: &str) {
    let end = Instant::now() + Duration::from_secs(10);
    while mgr.info(id).map(|i| i["status"] != "exited").unwrap_or(false) {
        assert!(Instant::now() < end, "session did not exit");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[tokio::test]
async fn a_shell_outlives_its_manager_and_a_new_one_takes_it_back() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let profile = env.profile.clone();
    set_keep_shells(&profile, true).unwrap();
    let host = Remote::for_profile(&profile).expect("the mini-pty-host binary is built next to the tests");

    let first = Arc::new(PtyManager::new());
    let info = first.spawn(opts("echo ready; read x; echo got-$x; sleep 60"), env.clone()).unwrap();
    let id = info["id"].as_str().unwrap().to_string();
    let pid = info["pid"].as_u64().unwrap() as u32;
    assert!(read_until(&first, &id, "ready").await.contains("ready"));

    // The folder and the socket are private to this user.
    let dir_mode = std::fs::metadata(host.dir()).unwrap().permissions().mode() & 0o777;
    let sock_mode = std::fs::metadata(host.dir().join(SOCK_NAME)).unwrap().permissions().mode() & 0o777;
    assert_eq!(dir_mode, 0o700);
    assert_eq!(sock_mode, 0o600);

    // Quitting Mini: the manager lets go, and the shell keeps running.
    assert!(first.shutdown_profile(&profile).await);
    assert!(alive(pid), "the shell must survive the quit");
    drop(first);

    let second = Arc::new(PtyManager::new());
    assert_eq!(second.restore_detached(env.clone()), 1);
    let back = second.info(&id).expect("the session is back under its id");
    assert_eq!(back["status"], "running");
    assert_eq!(back["pid"].as_u64().unwrap() as u32, pid);
    assert!(read_until(&second, &id, "ready").await.contains("ready"), "the host's replay comes back");
    second.write(&id, b"hello\n".to_vec()).unwrap();
    assert!(read_until(&second, &id, "got-hello").await.contains("got-hello"), "input reaches the same shell");

    // An uninstall still sweeps the owner's terminals, and the host reports the end.
    assert_eq!(second.kill_owned_by("dev.term"), 1);
    wait_exited(&second, &id);
    assert!(!alive(pid));
    let _ = Remote::existing(&profile).call(&Req::Shutdown);
}

#[tokio::test]
async fn without_keep_shells_a_quit_still_ends_the_shell() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let info = mgr.spawn(opts("sleep 60"), env.clone()).unwrap();
    let pid = info["pid"].as_u64().unwrap() as u32;
    assert!(mgr.shutdown_profile(&env.profile).await);
    let end = Instant::now() + Duration::from_secs(5);
    while alive(pid) {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn a_loose_host_folder_is_tightened_and_a_link_is_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("pty-host");
    std::fs::create_dir(&dir).unwrap();
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
    crate::pty_host::prepare_dir(&dir).unwrap();
    assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
    let link = tmp.path().join("elsewhere");
    std::os::unix::fs::symlink(&dir, &link).unwrap();
    assert!(crate::pty_host::prepare_dir(&link).is_err(), "a link is never trusted");
}

#[test]
fn the_keep_setting_has_three_states_and_survives_a_reload() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = tempfile::tempdir().unwrap();
    let p = tmp.path();
    assert_eq!(keep_mode(p), KeepMode::Off);
    set_keep_mode(p, KeepMode::Ask).unwrap();
    assert_eq!(keep_mode(p), KeepMode::Ask);
    assert!(crate::pty_remote::keep_shells(p), "ask puts shells in the host, so they can be kept");
    set_keep_mode(p, KeepMode::On).unwrap();
    assert_eq!(keep_mode(p), KeepMode::On);
    // The flag file an earlier build wrote (`1`) and an empty one both mean "on".
    std::fs::write(p.join("keep-shells"), "").unwrap();
    assert_eq!(keep_mode(p), KeepMode::On);
    set_keep_mode(p, KeepMode::Off).unwrap();
    assert_eq!(keep_mode(p), KeepMode::Off);
    assert_eq!(KeepMode::parse("ask"), Some(KeepMode::Ask));
    assert_eq!(KeepMode::parse("yes"), None);
}

#[tokio::test]
async fn the_keep_ops_read_and_change_the_setting_for_a_person_or_an_app_only() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let c = || serde_json::json!({});
    let status = call_cap(&env, &PtyCap, Some("dev.term"), "local:ws_1", "keep", c(), c()).await.unwrap();
    assert_eq!(status["mode"], "off");
    assert_eq!(status["available"], true, "the host binary is built next to the tests");

    let set = |app: Option<&'static str>, mode: &'static str| {
        let env = env.clone();
        async move { call_cap(&env, &PtyCap, app, "local:ws_1", "setKeep", serde_json::json!({ "mode": mode }), serde_json::json!({})).await }
    };
    assert_eq!(set(Some("dev.term"), "ask").await.unwrap()["mode"], "ask");
    assert_eq!(keep_mode(&env.profile), KeepMode::Ask);
    assert_eq!(set(None, "on").await.unwrap()["mode"], "on");
    assert_eq!(set(None, "sideways").await.unwrap_err().code, ErrorCode::InvalidInput);

    // An agent does not get to leave processes running.
    let env_dyn: Arc<dyn HostEnv> = env.clone();
    let as_agent = |actor| CapCall {
        actor,
        app_id: Some("dev.term".into()),
        context: ctx("local:ws_1"),
        op: "setKeep".into(),
        args: serde_json::json!({ "mode": "off" }),
        constraints: serde_json::json!({}),
        env: env_dyn.clone(),
    };
    for actor in [Actor::Agent { run_id: "r".into(), app_id: "dev.term".into() }, Actor::External { agent_id: "x".into(), name: "x".into() }] {
        let e = PtyCap.call(as_agent(actor)).await.err().expect("refused");
        assert_eq!(e.code, ErrorCode::Forbidden);
    }
    assert_eq!(keep_mode(&env.profile), KeepMode::On, "a refused call changes nothing");
    assert_eq!(set(None, "off").await.unwrap()["mode"], "off");
}

/// Shells taken back from the host count against the same cap as new ones.
#[tokio::test]
async fn shells_taken_back_from_the_host_count_toward_the_running_cap() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let profile = env.profile.clone();
    set_keep_shells(&profile, true).unwrap();
    let first = Arc::new(PtyManager::new());
    for _ in 0..MAX_RUNNING {
        first.spawn(opts("sleep 60"), env.clone()).unwrap();
    }
    assert_eq!(first.running_for(&profile), (MAX_RUNNING, MAX_RUNNING), "every one lives in the host");
    assert!(first.shutdown_profile(&profile).await);
    drop(first);

    let second = Arc::new(PtyManager::new());
    assert_eq!(second.restore_detached(env.clone()), MAX_RUNNING);
    assert_eq!(second.running_for(&profile), (MAX_RUNNING, MAX_RUNNING));
    let e = second.spawn(opts("sleep 60"), env.clone()).unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict, "restored shells fill the cap");
    let _ = Remote::existing(&profile).call(&Req::Shutdown);
}

/// The person answered "end them" at the quit prompt: the detached shells end too.
#[tokio::test]
async fn ending_shells_at_the_quit_prompt_kills_the_detached_ones() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let profile = env.profile.clone();
    set_keep_mode(&profile, KeepMode::Ask).unwrap();
    let mgr = Arc::new(PtyManager::new());
    let pid = mgr.spawn(opts("sleep 60"), env.clone()).unwrap()["pid"].as_u64().unwrap() as u32;
    end_shells_on_quit();
    let shut = mgr.shutdown_profile(&profile).await;
    // Reset for the other tests: this process-wide flag is what the desktop sets once, as it quits.
    crate::pty::reset_end_shells_on_quit_for_tests();
    assert!(shut);
    let end = Instant::now() + Duration::from_secs(5);
    while alive(pid) {
        assert!(Instant::now() < end, "the shell must end");
        std::thread::sleep(Duration::from_millis(20));
    }
    let _ = Remote::existing(&profile).call(&Req::Shutdown);
}
