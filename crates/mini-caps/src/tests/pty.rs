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

/// Closing (the app-facing `kill`) a session whose process is still running hangs it up, but the session stays listed
/// and counted until the process has exited: the running cap holds, an uninstall sweep (which counts listed sessions
/// with no exit status) still sees it, and afterwards its exit status can be read. Closing it once it has ended
/// removes it at once.
#[tokio::test]
async fn a_closed_session_stays_counted_until_its_process_exits() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    // Ignores the hang-up (and its children inherit that), so it outlives the close until the SIGKILL escalation.
    let stubborn = || opts(&["-c", "trap '' HUP; while :; do sleep 1; done"]);
    let ids: Vec<String> = (0..MAX_RUNNING)
        .map(|_| mgr.spawn(stubborn(), env.clone()).unwrap()["id"].as_str().unwrap().to_string())
        .collect();
    let closed = &ids[0];
    mgr.close(closed).unwrap();

    let info = mgr.info(closed).expect("a closed session is listed until its process exits");
    assert_eq!(info["status"], "running");
    assert_eq!(mgr.exit_status(closed), None);
    assert!(mgr.list_with_owner().iter().any(|(_, s)| s["id"] == closed.as_str()));
    let e = mgr.spawn(stubborn(), env.clone()).unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict, "the cap still counts the closed, still running session");

    let ended = wait_exited(&mgr, closed);
    assert!(ended.get("exitCode").is_some(), "the exit status is still there after a close: {ended}");
    assert!(mgr.exit_status(closed).is_some());
    mgr.spawn(stubborn(), env.clone()).expect("an exited session frees its slot under the cap");
    mgr.close(closed).unwrap();
    assert!(mgr.info(closed).is_none(), "closing an ended session removes it");

    // Ended sessions beyond MAX_FINISHED are pruned, so wait for none to be running rather than for each one's record.
    mgr.kill_all();
    let end = Instant::now() + Duration::from_secs(10);
    while mgr.list().iter().any(|s| s["status"] == "running") {
        assert!(Instant::now() < end, "sessions still running after kill_all");
        std::thread::sleep(Duration::from_millis(20));
    }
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
    // the app's kill hangs a running session up; once it has ended it is still listed with its exit status, and a
    // second kill (the Terminal closes an ended session) takes it off the list
    for s in [&id, b["id"].as_str().unwrap()] {
        let st = wait_exited(PtyManager::global(), s);
        assert!(st.get("exitCode").is_some());
        call("dev.term", "kill", json!({"id": s}), cons.clone())
            .await
            .unwrap();
    }
    let l = call("dev.term", "list", json!({}), cons.clone())
        .await
        .unwrap();
    assert!(l["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .all(|s| s["id"] != id.as_str() && s["id"] != b["id"]));
    assert!(PtyManager::global().info(&id).is_none());
    let ended = call(
        "dev.term",
        "spawn",
        json!({"shell": "/bin/sh", "args": ["-c", "exit 3"]}),
        cons.clone(),
    )
    .await
    .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    wait_exited(PtyManager::global(), &ended);
    call("dev.term", "kill", json!({"id": ended}), cons.clone())
        .await
        .unwrap();
    assert!(
        PtyManager::global().info(&ended).is_none(),
        "closing an ended session removes it"
    );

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

// ---------------------------------------------------------------- output path: coalescing, flow control, end of stream

/// Receive everything until `needle` is in the stream or the timeout runs out. Returns (messages, total bytes, text tail).
async fn drain_until(
    rx: &mut tokio::sync::broadcast::Receiver<Vec<u8>>,
    needle: &str,
    timeout: Duration,
) -> (Vec<usize>, String) {
    let end = Instant::now() + timeout;
    let mut sizes = Vec::new();
    let mut tail = String::new();
    while !tail.contains(needle) {
        let left = end.saturating_duration_since(Instant::now());
        match tokio::time::timeout(left, rx.recv()).await {
            Ok(Ok(chunk)) => {
                sizes.push(chunk.len());
                tail.push_str(&String::from_utf8_lossy(&chunk));
                if tail.len() > 64 {
                    let cut = tail.len() - 64;
                    tail = tail[tail.char_indices().map(|(i, _)| i).find(|&i| i >= cut).unwrap_or(0)..].to_string();
                }
            }
            Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(_))) => continue,
            _ => break,
        }
    }
    (sizes, tail)
}

#[tokio::test]
async fn a_flood_arrives_as_few_large_messages_in_order() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    // 3 MB of numbered lines: ordering and completeness can be checked from the text.
    let id = mgr
        .spawn(opts(&["-c", "i=0; while [ $i -lt 60000 ]; do printf 'line %07d xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\\n' $i; i=$((i+1)); done; echo FLOOD-END"]), env.clone())
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (_tx, mut rx, snap) = mgr.attach(&id).unwrap();
    let mut all = snap;
    let mut sizes = Vec::new();
    let end = Instant::now() + Duration::from_secs(60);
    loop {
        assert!(Instant::now() < end, "flood did not finish");
        match tokio::time::timeout(Duration::from_secs(10), rx.recv()).await {
            Ok(Ok(c)) if c.is_empty() => break, // end of stream
            Ok(Ok(c)) => {
                sizes.push(c.len());
                all.extend_from_slice(&c);
            }
            Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(n))) => panic!("lagged by {n}"),
            _ => panic!("stream stalled"),
        }
    }
    let text = String::from_utf8_lossy(&all);
    assert!(text.contains("FLOOD-END"));
    let first = text.find("line 0000000").unwrap_or(0);
    let _ = first;
    // The scrollback is capped, but what we received live is complete and in order: line numbers only ever go up by one.
    let mut last: Option<u32> = None;
    let mut n = 0u32;
    for l in text.lines().filter(|l| l.starts_with("line ")) {
        let v: u32 = l[5..12].parse().unwrap();
        if let Some(p) = last {
            assert_eq!(v, p + 1, "output was reordered or lost near line {v}");
        }
        last = Some(v);
        n += 1;
    }
    assert!(n >= 59000, "only {n} lines seen");
    let total: usize = sizes.iter().sum();
    assert!(total > 2_000_000);
    assert!(sizes.iter().all(|&s| s <= crate::pty_stream::FLUSH_MAX), "a message exceeded the cap: {:?}", sizes.iter().max());
    // Without coalescing a PTY delivers about 4 KiB per read (> 500 messages for 2 MB).
    assert!(sizes.len() < 250, "{} messages for {} bytes", sizes.len(), total);
    let avg = total / sizes.len();
    assert!(avg > 8 * 1024, "average message only {avg} bytes");
}

#[tokio::test]
async fn the_first_bytes_after_quiet_are_not_delayed_by_the_coalescing_window() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = mgr.spawn(opts(&[]), env.clone()).unwrap()["id"].as_str().unwrap().to_string();
    let (tx, mut rx, _) = mgr.attach(&id).unwrap();
    let _ = drain_until(&mut rx, "$", Duration::from_millis(700)).await; // let the prompt settle
    tokio::time::sleep(Duration::from_millis(100)).await;
    let t = Instant::now();
    tx.send(PtyInput::Data(b"printf 'PONG%s' 1\n".to_vec())).unwrap();
    let (_, tail) = drain_until(&mut rx, "PONG1", Duration::from_secs(5)).await;
    assert!(tail.contains("PONG1"));
    assert!(t.elapsed() < Duration::from_millis(400), "echo took {:?}", t.elapsed());
    tx.send(PtyInput::Data(b"exit\n".to_vec())).unwrap();
    wait_exited(&mgr, &id);
}

const BIG: &str = "head -c 12000000 /dev/zero | tr '\\0' 'a'; echo; echo FLOW-DONE";

/// Count the 'a' bytes that arrive on `rx` until nothing arrives for `quiet`.
async fn count_a_until_quiet(rx: &mut tokio::sync::broadcast::Receiver<Vec<u8>>, quiet: Duration) -> usize {
    let mut n = 0;
    while let Ok(Ok(c)) = tokio::time::timeout(quiet, rx.recv()).await {
        n += c.iter().filter(|&&b| b == b'a').count();
    }
    n
}

#[tokio::test]
async fn a_flow_controlled_client_that_stops_acking_pauses_the_shell_and_resumes_without_loss() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = mgr.spawn(opts(&["-c", BIG]), env.clone()).unwrap()["id"].as_str().unwrap().to_string();
    let ((_tx, mut rx, snap), flow) = mgr.attach_flow(&id).unwrap();
    flow.enable();
    let mut got = snap.iter().filter(|&&b| b == b'a').count();
    let mut acked = snap.len() as u64;
    flow.ack(acked); // the replay was processed

    // Never acknowledge: the producer must stop at the high watermark, not run to the end.
    let first = count_a_until_quiet(&mut rx, Duration::from_millis(700)).await;
    got += first;
    let high = crate::pty_stream::FLOW_HIGH;
    assert!(first >= high / 2, "it should have sent up to the high watermark first (got {first})");
    assert!(first <= high + 2 * crate::pty_stream::FLUSH_MAX, "sent {first} bytes past the watermark of {high}");
    assert_eq!(mgr.info(&id).unwrap()["status"], "running", "the shell is blocked, not finished");
    // Still paused a moment later: nothing more arrives.
    let again = count_a_until_quiet(&mut rx, Duration::from_millis(400)).await;
    assert_eq!(again, 0, "output kept flowing without acknowledgements");
    got += again;

    // Acknowledge as data arrives: everything comes through, in the end the shell finishes.
    acked += first as u64;
    flow.ack(first as u64);
    let end = Instant::now() + Duration::from_secs(60);
    let mut done = false;
    let mut tail = String::new();
    while !done {
        assert!(Instant::now() < end, "never finished; got {got}");
        match tokio::time::timeout(Duration::from_secs(10), rx.recv()).await {
            Ok(Ok(c)) if c.is_empty() => break,
            Ok(Ok(c)) => {
                got += c.iter().filter(|&&b| b == b'a').count();
                acked += c.len() as u64;
                flow.ack(c.len() as u64);
                tail.push_str(&String::from_utf8_lossy(&c));
                if tail.contains("FLOW-DONE") {
                    done = true;
                }
                if tail.len() > 64 {
                    tail = tail[tail.len() - 32..].to_string();
                }
            }
            Ok(Err(_)) => panic!("lagged: acknowledged clients must not lose output"),
            Err(_) => panic!("stalled after {got} bytes"),
        }
    }
    assert_eq!(got, 12_000_000, "bytes lost or duplicated");
    assert!(acked > 12_000_000);
    wait_exited(&mgr, &id);
}

#[tokio::test]
async fn a_client_that_never_asked_for_flow_control_is_never_paused() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = mgr.spawn(opts(&["-c", BIG]), env.clone()).unwrap()["id"].as_str().unwrap().to_string();
    // attach_flow without enable() is what a client that predates flow control looks like to the session.
    let ((_tx, mut rx, _), _flow) = mgr.attach_flow(&id).unwrap();
    let t = Instant::now();
    let mut got = 0usize;
    loop {
        assert!(t.elapsed() < Duration::from_secs(60), "paused without having asked for it (got {got})");
        match tokio::time::timeout(Duration::from_secs(10), rx.recv()).await {
            Ok(Ok(c)) if c.is_empty() => break,
            Ok(Ok(c)) => got += c.iter().filter(|&&b| b == b'a').count(),
            Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(_))) => continue,
            _ => panic!("stalled at {got}"),
        }
    }
    assert!(got > 8_000_000, "got {got}");
    wait_exited(&mgr, &id);
}

#[tokio::test]
async fn dropping_the_flow_handle_releases_a_paused_shell() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = mgr.spawn(opts(&["-c", BIG]), env.clone()).unwrap()["id"].as_str().unwrap().to_string();
    let ((_tx, mut rx, _), flow) = mgr.attach_flow(&id).unwrap();
    flow.enable();
    let first = count_a_until_quiet(&mut rx, Duration::from_millis(600)).await;
    assert!(first > 0 && mgr.info(&id).unwrap()["status"] == "running");
    drop(flow); // the view closed; the shell must go on running to the end without anyone watching
    wait_exited(&mgr, &id);
    let (_tx, _rx, snap) = mgr.attach(&id).unwrap();
    assert!(String::from_utf8_lossy(&snap).contains("FLOW-DONE"));
}

#[tokio::test]
async fn the_end_of_the_stream_is_marked_and_the_exit_status_is_available() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = mgr.spawn(opts(&["-c", "echo bye; exit 4"]), env.clone()).unwrap()["id"].as_str().unwrap().to_string();
    let ((_tx, mut rx, snap), _flow) = mgr.attach_flow(&id).unwrap();
    let mut text = String::from_utf8_lossy(&snap).into_owned();
    let mut ended = false;
    let end = Instant::now() + Duration::from_secs(10);
    while Instant::now() < end {
        match tokio::time::timeout(Duration::from_secs(3), rx.recv()).await {
            Ok(Ok(c)) if c.is_empty() => { ended = true; break; }
            Ok(Ok(c)) => text.push_str(&String::from_utf8_lossy(&c)),
            _ => break,
        }
    }
    assert!(ended, "no end-of-stream marker; saw {text:?}");
    assert!(text.contains("bye"));
    assert_eq!(mgr.exit_status(&id), Some(Some(4)));
    assert_eq!(mgr.exit_status("pty_nope"), None);
    // a session that is still running has no exit status
    let live = mgr.spawn(opts(&["-c", "sleep 30"]), env.clone()).unwrap()["id"].as_str().unwrap().to_string();
    assert_eq!(mgr.exit_status(&live), None);
    mgr.kill(&live).unwrap();
    wait_exited(&mgr, &live);
}

fn spawn_sh(mgr: &PtyManager, env: &Arc<FakeEnv>, script: &str) -> String {
    mgr.spawn(opts(&["-c", script]), env.clone()).unwrap()["id"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn a_client_that_names_its_position_gets_only_what_followed() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    // Echo is off so the newline that releases `read` adds nothing to the output.
    let id = spawn_sh(&mgr, &env, "stty -echo; printf one; read x; printf two; sleep 30");
    let out = read_until(&mgr, &id, "one", Duration::from_secs(10)).await;
    assert!(out.contains("one"), "{out:?}");

    let (_tx, _rx, first, _flow) = mgr.attach_from(&id, None).unwrap();
    assert!(!first.delta, "a client that names no position gets a snapshot");
    assert_eq!((first.start, first.bytes.as_slice()), (0, b"one".as_slice()));
    let reached = first.start + first.bytes.len() as u64;

    mgr.write(&id, b"\n".to_vec()).unwrap();
    let out = read_until(&mgr, &id, "two", Duration::from_secs(10)).await;
    assert!(out.contains("two"), "{out:?}");

    let (_tx, _rx, rest, _flow) = mgr.attach_from(&id, Some(reached)).unwrap();
    assert!(rest.delta);
    assert_eq!(rest.start, reached);
    assert_eq!(rest.bytes, b"two");
    // Fully caught up: nothing to replay, and still a delta.
    let (_tx, _rx, none, _flow) = mgr.attach_from(&id, Some(reached + 3)).unwrap();
    assert_eq!((none.delta, none.start, none.bytes.len()), (true, reached + 3, 0));
    assert!(mgr.attach_from("pty_nope", Some(0)).is_none());
    mgr.kill(&id).unwrap();
    wait_exited(&mgr, &id);
}

#[tokio::test]
async fn a_position_older_than_the_scrollback_falls_back_to_a_snapshot() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = spawn_sh(&mgr, &env, "head -c 700000 /dev/zero | tr '\\0' 'a'; echo END");
    let out = read_until(&mgr, &id, "END", Duration::from_secs(20)).await;
    assert!(out.contains("END"));
    wait_exited(&mgr, &id);

    let (_tx, _rx, replay, _flow) = mgr.attach_from(&id, Some(0)).unwrap();
    assert!(!replay.delta, "position 0 was trimmed away long ago");
    assert_eq!(replay.bytes.len(), SCROLLBACK_BYTES);
    let total = replay.start + replay.bytes.len() as u64;
    assert!(total > 700_000, "the stream is {total} bytes long");
    // The oldest position still held is a delta of the whole scrollback; one byte earlier is not.
    let (_tx, _rx, held, _flow) = mgr.attach_from(&id, Some(replay.start)).unwrap();
    assert!(held.delta);
    assert_eq!(held.bytes, replay.bytes);
    let (_tx, _rx, trimmed, _flow) = mgr.attach_from(&id, Some(replay.start - 1)).unwrap();
    assert!(!trimmed.delta);
    // A position ahead of the stream is a confused client: snapshot.
    let (_tx, _rx, ahead, _flow) = mgr.attach_from(&id, Some(total + 1)).unwrap();
    assert_eq!((ahead.delta, ahead.start), (false, replay.start));
}

/// Append what arrives on `rx` to `all` until the end-of-stream marker, or until `all` holds `stop_at` bytes.
async fn collect(rx: &mut tokio::sync::broadcast::Receiver<Vec<u8>>, all: &mut Vec<u8>, stop_at: usize) -> bool {
    while all.len() < stop_at {
        match tokio::time::timeout(Duration::from_secs(20), rx.recv()).await {
            Ok(Ok(c)) if c.is_empty() => return true,
            Ok(Ok(c)) => all.extend_from_slice(&c),
            Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(n))) => panic!("lagged by {n}"),
            _ => panic!("stream stalled after {} bytes", all.len()),
        }
    }
    false
}

#[tokio::test]
async fn a_resumed_client_continues_without_gap_or_repeat() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    // About 180 KiB of numbered lines in bursts with pauses: less than the scrollback holds, so every position
    // stays resumable, and slow enough that the client below drops off and returns while output is still coming.
    let id = spawn_sh(
        &mgr,
        &env,
        "i=0; while [ $i -lt 4000 ]; do printf 'line %07d xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\\n' $i; i=$((i+1)); \
         [ $((i % 200)) -eq 0 ] && sleep 0.02; done; echo RESUME-END",
    );

    let (_tx, mut rx, first, _flow) = mgr.attach_from(&id, None).unwrap();
    let mut seen = first.bytes;
    assert_eq!(first.start, 0, "attached before anything was trimmed");
    assert!(!collect(&mut rx, &mut seen, 40_000).await, "the flood ended before the client dropped off");
    drop(rx);
    let reached = seen.len() as u64;
    // Away for a while: output keeps coming.
    tokio::time::sleep(Duration::from_millis(60)).await;

    let (_tx, mut rx, rest, _flow) = mgr.attach_from(&id, Some(reached)).unwrap();
    assert!(rest.delta, "the scrollback still holds everything after {reached}");
    assert_eq!(rest.start, reached);
    assert!(!rest.bytes.is_empty(), "nothing was produced while the client was away");
    seen.extend_from_slice(&rest.bytes);
    assert!(collect(&mut rx, &mut seen, usize::MAX).await);
    wait_exited(&mgr, &id);

    // A second, full capture of the finished stream, compared position by position.
    let (_tx, _rx, full, _flow) = mgr.attach_from(&id, None).unwrap();
    assert_eq!(full.start, 0);
    assert!(String::from_utf8_lossy(&full.bytes).contains("RESUME-END"));
    assert_eq!(seen.len(), full.bytes.len(), "bytes were lost or repeated across the reattach");
    assert!(seen == full.bytes, "the resumed stream differs from the session's output");
}

#[tokio::test]
async fn the_replay_counts_against_flow_control() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let id = spawn_sh(&mgr, &env, "printf 'ten bytes!'; sleep 30");
    let out = read_until(&mgr, &id, "ten bytes!", Duration::from_secs(10)).await;
    assert!(out.contains("ten bytes!"), "{out:?}");

    let (_tx, _rx, snapshot, flow) = mgr.attach_from(&id, None).unwrap();
    assert_eq!(snapshot.bytes.len(), 10);
    assert_eq!(mgr.flow_max_unacked(&id), Some(0), "a client that has not asked for flow control gates nothing");
    flow.enable();
    assert_eq!(mgr.flow_max_unacked(&id), Some(10), "the snapshot counts as sent");
    flow.ack(10);
    assert_eq!(mgr.flow_max_unacked(&id), Some(0));
    drop(flow);

    // A delta counts for what it carries, not for the whole scrollback.
    let (_tx, _rx, delta, flow) = mgr.attach_from(&id, Some(6)).unwrap();
    assert_eq!(delta.bytes, b"tes!");
    flow.enable();
    assert_eq!(mgr.flow_max_unacked(&id), Some(4));
    mgr.kill(&id).unwrap();
    wait_exited(&mgr, &id);
}

/// A script that asks whether program status is read (`OSC 7501 ; ?`) and says what the terminal typed back within
/// half a second: `ANSWERED-PSP` for the host's answer, `SILENT-PSP` for nothing.
#[cfg(unix)]
const PROBE_SCRIPT: &str = "stty raw -echo min 0 time 0; printf '\\033]7501;?\\007'; sleep 0.5; \
    r=$(dd bs=256 count=1 2>/dev/null); \
    case \"$r\" in *'7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth'*) echo ANSWERED-PSP;; \
    '') echo SILENT-PSP;; *) echo OTHER-PSP;; esac; sleep 30";

#[cfg(unix)]
#[tokio::test]
async fn the_status_probe_is_answered_only_when_the_spawn_asked() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = tempfile::tempdir().unwrap();
    let ws = tmp.path().canonicalize().unwrap().join("ws");
    std::fs::create_dir_all(&ws).unwrap();
    let env = FakeEnv::new(tmp.path().join("profile"), Some(ws));
    let mgr = PtyManager::global();
    let spawn = |extra: serde_json::Value| {
        let env: Arc<FakeEnv> = env.clone();
        let mut args = json!({"shell": "/bin/sh", "args": ["-c", PROBE_SCRIPT]});
        args.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        async move {
            let s = call_cap(&env, &PtyCap, Some("dev.term"), "local:ws_1", "spawn", args, json!({"roots": ["${workspace}"]})).await.unwrap();
            s["id"].as_str().unwrap().to_string()
        }
    };
    let asked = spawn(json!({"programStatus": true})).await;
    let out = read_until(mgr, &asked, "-PSP", Duration::from_secs(10)).await;
    assert!(out.contains("ANSWERED-PSP"), "{out:?}");

    // Off by default, and anything but `true` is off: a program's probe gets no keystrokes back.
    for extra in [json!({}), json!({"programStatus": false}), json!({"programStatus": "yes"})] {
        let quiet = spawn(extra.clone()).await;
        let out = read_until(mgr, &quiet, "-PSP", Duration::from_secs(10)).await;
        assert!(out.contains("SILENT-PSP"), "{extra}: {out:?}");
        let _ = mgr.kill(&quiet);
    }
    let _ = mgr.kill(&asked);
}
