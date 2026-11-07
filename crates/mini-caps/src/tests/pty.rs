#![allow(clippy::await_holding_lock)] // PTY_LOCK serializes the pty tests on purpose
use crate::pty::*;
use crate::testutil::*;
use mini_contract::*;
use serde_json::json;
use std::sync::Arc;
use std::time::{Duration, Instant};

static PTY_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn opts(args: &[&str]) -> SpawnOptions {
    SpawnOptions {
        cwd: std::env::temp_dir(),
        shell: Some("/bin/sh".into()),
        args: Some(args.iter().map(|s| s.to_string()).collect()),
        cols: 80,
        rows: 24,
        env: vec![],
        owner: Some("dev.term".into()),
    }
}

/// Read until `needle` shows up in scrollback + live output.
async fn read_until(mgr: &PtyManager, id: &str, needle: &str, timeout: Duration) -> String {
    let (_tx, mut rx, snap) = mgr.attach(id).expect("session");
    let mut all = String::from_utf8_lossy(&snap).into_owned();
    let end = Instant::now() + timeout;
    while !all.contains(needle) {
        let left = end.saturating_duration_since(Instant::now());
        match tokio::time::timeout(left, rx.recv()).await {
            Ok(Ok(chunk)) => all.push_str(&String::from_utf8_lossy(&chunk)),
            _ => break,
        }
    }
    all
}

fn wait_exited(mgr: &PtyManager, id: &str) -> serde_json::Value {
    let end = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(i) = mgr.info(id) {
            if i["status"] == "exited" {
                return i;
            }
        }
        assert!(Instant::now() < end, "session did not exit");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[tokio::test]
async fn spawn_echo_reads_output_and_emits_exit() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let info = mgr.spawn(opts(&["-c", "echo hi"]), env.clone()).unwrap();
    let id = info["id"].as_str().unwrap().to_string();
    assert_eq!(info["shell"], "/bin/sh");
    assert_eq!(info["cols"], 80);
    assert!(info["pid"].as_u64().unwrap() > 0);
    assert!(info["startedAt"].as_i64().unwrap() > 0);

    let out = read_until(&mgr, &id, "hi", Duration::from_secs(10)).await;
    assert!(out.contains("hi"), "output was {out:?}");

    let ev = env
        .wait_event("pty.exit", Duration::from_secs(10))
        .expect("pty.exit event");
    assert_eq!(ev.payload["id"], id.as_str());
    assert_eq!(ev.payload["exitCode"], 0);
    assert_eq!(ev.app_id.as_deref(), Some("dev.term"));
    let done = wait_exited(&mgr, &id);
    assert_eq!(done["exitCode"], 0);
    // late attach still gets the history
    let (_tx, _rx, snap) = mgr.attach(&id).unwrap();
    assert!(String::from_utf8_lossy(&snap).contains("hi"));
    assert!(mgr.attach("pty_nope").is_none());
}

#[tokio::test]
async fn interactive_input_resize_and_term() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = mgr.spawn(opts(&[]), env.clone()).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (tx, _rx, _) = mgr.attach(&id).unwrap();

    tx.send(PtyInput::Data(b"echo TERM=$TERM\n".to_vec()))
        .unwrap();
    let out = read_until(&mgr, &id, "TERM=xterm-256color", Duration::from_secs(10)).await;
    assert!(out.contains("TERM=xterm-256color"), "{out:?}");

    mgr.resize(&id, 100, 30).unwrap();
    assert_eq!(mgr.info(&id).unwrap()["cols"], 100);
    // Resize requests travel the same queue as input, so ordering is preserved.
    tx.send(PtyInput::Data(b"stty size\n".to_vec())).unwrap();
    let out = read_until(&mgr, &id, "30 100", Duration::from_secs(10)).await;
    assert!(out.contains("30 100"), "{out:?}");
    assert!(mgr.resize(&id, 0, 10).is_err());

    tx.send(PtyInput::Resize { cols: 50, rows: 20 }).unwrap();
    tx.send(PtyInput::Data(b"stty size\nexit 3\n".to_vec()))
        .unwrap();
    let out = read_until(&mgr, &id, "20 50", Duration::from_secs(10)).await;
    assert!(out.contains("20 50"), "{out:?}");
    assert_eq!(wait_exited(&mgr, &id)["exitCode"], 3);
    assert!(mgr.write(&id, b"x".to_vec()).is_err());
}

#[tokio::test]
async fn kill_ends_the_whole_process_group() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = mgr
        .spawn(opts(&["-c", "sleep 60 & sleep 60"]), env.clone())
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    std::thread::sleep(Duration::from_millis(100));
    let t = Instant::now();
    mgr.kill(&id).unwrap();
    let ev = env
        .wait_event("pty.exit", Duration::from_secs(5))
        .expect("exit event after kill");
    assert_eq!(ev.payload["id"], id.as_str());
    assert!(t.elapsed() < Duration::from_secs(4));
    let info = wait_exited(&mgr, &id);
    assert_ne!(info["exitCode"], json!(0));
    mgr.kill(&id).unwrap(); // idempotent on a finished session
    assert!(mgr.kill("pty_nope").is_err());
}

#[tokio::test]
async fn owner_listing_and_kill_owned_by() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let spawn_for = |owner: &str| {
        let mut o = opts(&["-c", "sleep 60"]);
        o.owner = Some(owner.to_string());
        mgr.spawn(o, env.clone()).unwrap()["id"].as_str().unwrap().to_string()
    };
    let a1 = spawn_for("dev.a");
    let a2 = spawn_for("dev.a");
    let b = spawn_for("dev.b");
    let listed = mgr.list_with_owner();
    assert_eq!(listed.len(), 3);
    assert_eq!(listed.iter().filter(|(o, _)| o.as_deref() == Some("dev.a")).count(), 2);
    assert_eq!(mgr.kill_owned_by("dev.nobody"), 0);
    assert_eq!(mgr.kill_owned_by("dev.a"), 2);
    wait_exited(&mgr, &a1);
    wait_exited(&mgr, &a2);
    assert_eq!(mgr.info(&b).unwrap()["status"], "running", "other apps keep their terminals");
    assert_eq!(mgr.kill_owned_by("dev.a"), 0, "already finished");
    mgr.kill(&b).unwrap();
    wait_exited(&mgr, &b);
}

#[tokio::test]
async fn scrollback_is_capped_and_finished_sessions_are_pruned() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = mgr
        .spawn(
            opts(&["-c", "head -c 700000 /dev/zero | tr '\\0' 'a'; echo END"]),
            env.clone(),
        )
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let out = read_until(&mgr, &id, "END", Duration::from_secs(20)).await;
    assert!(out.contains("END"));
    wait_exited(&mgr, &id);
    let (_tx, _rx, snap) = mgr.attach(&id).unwrap();
    assert!(
        snap.len() <= SCROLLBACK_BYTES,
        "scrollback {} bytes",
        snap.len()
    );
    assert!(snap.len() > SCROLLBACK_BYTES - 4096);

    let mgr = PtyManager::new();
    let env = FakeEnv::temp();
    for _ in 0..12 {
        mgr.spawn(opts(&["-c", "true"]), env.clone()).unwrap();
    }
    let t = Instant::now();
    while env.events_of("pty.exit").len() < 12 {
        assert!(t.elapsed() < Duration::from_secs(20));
        std::thread::sleep(Duration::from_millis(10));
    }
    let finished = mgr
        .list()
        .into_iter()
        .filter(|s| s["status"] == "exited")
        .count();
    assert_eq!(finished, MAX_FINISHED);
}

#[tokio::test]
async fn capability_confines_cwd_and_isolates_apps() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = tempfile::tempdir().unwrap();
    let ws = tmp.path().canonicalize().unwrap().join("ws");
    std::fs::create_dir_all(ws.join("sub")).unwrap();
    let env = FakeEnv::new(tmp.path().join("profile"), Some(ws.clone()));
    let cap = PtyCap;
    let cons = json!({"roots": ["${workspace}"]});
    let call =
        |app: &'static str, op: &'static str, args: serde_json::Value, c: serde_json::Value| {
            let env: Arc<FakeEnv> = env.clone();
            async move { call_cap(&env, &PtyCap, Some(app), "local:ws_1", op, args, c).await }
        };
    let _ = cap;

    let e = call("dev.term", "spawn", json!({"cwd": "/"}), cons.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let e = call("dev.term", "spawn", json!({"cwd": "../.."}), cons.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);

    let a = call("dev.term", "spawn", json!({"cwd": "sub", "shell": "/bin/sh", "args": ["-c", "pwd; sleep 30"], "cols": 90, "rows": 20}), cons.clone()).await.unwrap();
    let id = a["id"].as_str().unwrap().to_string();
    assert_eq!(a["cwd"], ws.join("sub").to_string_lossy().as_ref());
    assert_eq!(
        (a["cols"].clone(), a["rows"].clone()),
        (json!(90), json!(20))
    );
    let out = read_until(PtyManager::global(), &id, "sub", Duration::from_secs(10)).await;
    assert!(out.contains(&*ws.join("sub").to_string_lossy()), "{out:?}");

    // default cwd is the workspace folder
    let b = call(
        "dev.term",
        "spawn",
        json!({"shell": "/bin/sh", "args": ["-c", "sleep 30"]}),
        cons.clone(),
    )
    .await
    .unwrap();
    assert_eq!(b["cwd"], ws.to_string_lossy().as_ref());

    // another app cannot see or drive these sessions
    let e = call(
        "dev.other",
        "write",
        json!({"id": id, "data": "x"}),
        cons.clone(),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let e = call("dev.other", "kill", json!({"id": id}), cons.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let l = call("dev.other", "list", json!({}), cons.clone())
        .await
        .unwrap();
    assert!(l["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .all(|s| s["id"] != id.as_str()));
    let l = call("dev.term", "list", json!({}), cons.clone())
        .await
        .unwrap();
    assert!(l["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|s| s["id"] == id.as_str()));

    call(
        "dev.term",
        "write",
        json!({"id": id, "data": "aGk=", "encoding": "base64"}),
        cons.clone(),
    )
    .await
    .unwrap();
    call(
        "dev.term",
        "resize",
        json!({"id": id, "cols": 120, "rows": 40}),
        cons.clone(),
    )
    .await
    .unwrap();
    assert_eq!(PtyManager::global().info(&id).unwrap()["cols"], 120);
    for s in [&id, b["id"].as_str().unwrap()] {
        call("dev.term", "kill", json!({"id": s}), cons.clone())
            .await
            .unwrap();
    }
    assert!(env.wait_event("pty.exit", Duration::from_secs(5)).is_some());

    // without roots the cwd is unconfined but must exist
    let c = call(
        "dev.term",
        "spawn",
        json!({"cwd": "/tmp", "shell": "/bin/sh", "args": ["-c", "true"]}),
        json!({}),
    )
    .await
    .unwrap();
    assert_eq!(c["cwd"], "/tmp");
    let e = call(
        "dev.term",
        "spawn",
        json!({"cwd": "/definitely/not/here"}),
        json!({}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    let e = call(
        "dev.term",
        "spawn",
        json!({"env": {"LD_PRELOAD": "/x"}}),
        json!({}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
}

#[test]
fn no_busy_loop_while_idle() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    // An idle session must cost (almost) no CPU: all three helper threads block in the kernel.
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = mgr.spawn(opts(&[]), env).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    std::thread::sleep(Duration::from_millis(300)); // let the shell settle
                                                    // Ticks (1/100 s) spent by this process's pty helper threads, from /proc (Linux only).
    let cpu = || -> Option<u64> {
        let mut total = 0;
        for t in std::fs::read_dir("/proc/self/task").ok()? {
            let stat = std::fs::read_to_string(t.ok()?.path().join("stat")).ok()?;
            let (head, rest) = stat.rsplit_once(')')?;
            if !head.contains("(pty-") {
                continue;
            }
            let f: Vec<&str> = rest.split_whitespace().collect();
            total += f[11].parse::<u64>().ok()? + f[12].parse::<u64>().ok()?;
        }
        Some(total)
    };
    if let Some(a) = cpu() {
        std::thread::sleep(Duration::from_millis(1000));
        let b = cpu().unwrap();
        assert!(
            b - a <= 2,
            "idle pty threads burned {} ticks of cpu in 1s",
            b - a
        );
    }
    mgr.kill(&id).unwrap();
}
