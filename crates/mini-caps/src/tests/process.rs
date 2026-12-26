use crate::process::ProcessCap;
use crate::testutil::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

async fn run(env: &Arc<FakeEnv>, args: Value, commands: Value) -> MiniResult<Value> {
    call_cap(
        env,
        &ProcessCap::default(),
        Some("dev.p"),
        "local:ws_1",
        "run",
        args,
        json!({"commands": commands}),
    )
    .await
}

#[tokio::test]
async fn only_allow_listed_commands_run() {
    let env = FakeEnv::temp();
    let e = run(&env, json!({"command": "ls"}), json!(["echo"]))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    // no list at all means nothing is allowed
    let e = call_cap(
        &env,
        &ProcessCap::default(),
        Some("dev.p"),
        "w",
        "run",
        json!({"command": "echo"}),
        json!({}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    // a path is not a bare name
    let e = run(&env, json!({"command": "/bin/echo"}), json!(["echo"]))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let e = run(&env, json!({"command": "./echo"}), json!(["echo"]))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);

    let r = run(
        &env,
        json!({"command": "echo", "args": ["hello", "world"]}),
        json!(["echo"]),
    )
    .await
    .unwrap();
    assert_eq!(r["stdout"], "hello world\n");
    assert_eq!(r["code"], 0);
    assert_eq!(r["timedOut"], false);
    // exact path entries work
    let r = run(
        &env,
        json!({"command": "/bin/echo", "args": ["x"]}),
        json!(["/bin/echo"]),
    )
    .await
    .unwrap();
    assert_eq!(r["stdout"], "x\n");

    let e = run(
        &env,
        json!({"command": "definitely-not-a-command"}),
        json!(["definitely-not-a-command"]),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
}

#[tokio::test]
async fn exit_codes_stderr_stdin_and_environment() {
    let env = FakeEnv::temp();
    let r = run(
        &env,
        json!({"command": "sh", "args": ["-c", "echo out; echo err >&2; exit 7"]}),
        json!(["sh"]),
    )
    .await
    .unwrap();
    assert_eq!(
        (r["code"].clone(), r["stdout"].clone(), r["stderr"].clone()),
        (json!(7), json!("out\n"), json!("err\n"))
    );
    let r = run(
        &env,
        json!({"command": "cat", "stdin": "from stdin"}),
        json!(["cat"]),
    )
    .await
    .unwrap();
    assert_eq!(r["stdout"], "from stdin");
    // host secrets do not leak into children
    std::env::set_var("MINI_TEST_HOST_SECRET", "s3cret");
    let r = run(
        &env,
        json!({"command": "sh", "args": ["-c", "echo ${MINI_TEST_HOST_SECRET:-unset}"]}),
        json!(["sh"]),
    )
    .await
    .unwrap();
    assert_eq!(r["stdout"], "unset\n");
}

#[tokio::test]
async fn timeout_kills_the_process_group() {
    let env = FakeEnv::temp();
    let t = Instant::now();
    // prints the pid of a background sleeper, then waits on it
    let r = run(
        &env,
        json!({"command": "sh", "args": ["-c", "sleep 60 & echo $!; wait"], "timeoutMs": 400}),
        json!(["sh"]),
    )
    .await
    .unwrap();
    assert!(
        t.elapsed() < Duration::from_secs(5),
        "took {:?}",
        t.elapsed()
    );
    assert_eq!(r["timedOut"], true);
    assert_eq!(r["code"], Value::Null);
    let pid: i32 = r["stdout"]
        .as_str()
        .unwrap()
        .trim()
        .parse()
        .expect("background pid on stdout");
    // the grandchild must be gone (or at least a zombie awaiting reaping)
    let mut alive = true;
    for _ in 0..50 {
        let state = std::fs::read_to_string(format!("/proc/{pid}/stat"))
            .ok()
            .and_then(|s| {
                s.rsplit_once(')')
                    .map(|x| x.1.trim().chars().next().unwrap())
            });
        if matches!(state, None | Some('Z')) {
            alive = false;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(!alive, "background process {pid} survived the timeout");
}

#[tokio::test]
async fn output_is_capped_at_one_megabyte() {
    let env = FakeEnv::temp();
    let r = run(&env, json!({"command": "sh", "args": ["-c", "head -c 3000000 /dev/zero | tr '\\0' 'a'; head -c 2000000 /dev/zero | tr '\\0' 'b' >&2"]}), json!(["sh"])).await.unwrap();
    assert_eq!(r["stdout"].as_str().unwrap().len(), 1024 * 1024);
    assert_eq!(r["stderr"].as_str().unwrap().len(), 1024 * 1024);
    assert_eq!(r["truncated"], json!({"stdout": true, "stderr": true}));
    assert_eq!(r["code"], 0);
}

#[tokio::test]
async fn cwd_is_confined_when_the_grant_has_roots() {
    let tmp = tempfile::tempdir().unwrap();
    let ws = tmp.path().canonicalize().unwrap().join("ws");
    std::fs::create_dir_all(ws.join("sub")).unwrap();
    let env = FakeEnv::new(tmp.path().join("p"), Some(ws.clone()));
    let cons = json!({"commands": ["pwd"], "roots": ["${workspace}"]});
    let go = |args: Value| {
        let (env, cons) = (env.clone(), cons.clone());
        async move { call_cap(&env, &ProcessCap::default(), Some("dev.p"), "w", "run", args, cons).await }
    };
    assert_eq!(
        go(json!({"command": "pwd"})).await.unwrap()["stdout"],
        format!("{}\n", ws.display())
    );
    assert_eq!(
        go(json!({"command": "pwd", "cwd": "sub"})).await.unwrap()["stdout"],
        format!("{}\n", ws.join("sub").display())
    );
    assert_eq!(
        go(json!({"command": "pwd", "cwd": "/"}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
    assert_eq!(
        go(json!({"command": "pwd", "cwd": ".."}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
}

async fn bg(env: &Arc<FakeEnv>, cap: &ProcessCap, app: &str, op: &str, args: Value) -> MiniResult<Value> {
    call_cap(env, cap, Some(app), "w", op, args, json!({"commands":["sh"]})).await
}
async fn settled(env: &Arc<FakeEnv>, cap: &ProcessCap, id: &Value) -> Value {
    for _ in 0..200 {
        let s = bg(env, cap, "a", "status", json!({"taskId":id})).await.unwrap();
        if s["state"] != "running" { return s; }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("task did not finish")
}
#[tokio::test]
async fn background_incremental_exit_and_isolation() {
    let env = FakeEnv::temp(); let cap = ProcessCap::default();
    let id = bg(&env, &cap, "a", "start", json!({"command":"sh","args":["-c","echo first; sleep 0.2; echo last; exit 7"]})).await.unwrap()["taskId"].clone();
    let first = loop {
        let r = bg(&env, &cap, "a", "read", json!({"taskId":id})).await.unwrap();
        if r["cursor"].as_u64().unwrap() > 0 { break r; }
        tokio::time::sleep(Duration::from_millis(10)).await;
    };
    assert!(first["data"].as_str().unwrap().contains("first"));
    for op in ["read","status","kill"] {
        assert_eq!(bg(&env,&cap,"b",op,json!({"taskId":id})).await.unwrap_err().code, ErrorCode::NotFound);
    }
    assert_eq!(settled(&env,&cap,&id).await["exitCode"],7);
    let rest = bg(&env,&cap,"a","read",json!({"taskId":id,"cursor":first["cursor"]})).await.unwrap();
    assert!(rest["data"].as_str().unwrap().contains("last"));
    assert!(!rest["data"].as_str().unwrap().contains("first"));
}
#[tokio::test]
async fn background_kill_and_timeout() {
    let env = FakeEnv::temp(); let cap = ProcessCap::default();
    for timeout in [false,true] {
        let args = if timeout { json!({"command":"sh","args":["-c","sleep 60"],"timeoutMs":30}) } else { json!({"command":"sh","args":["-c","sleep 60"]}) };
        let id = bg(&env,&cap,"a","start",args).await.unwrap()["taskId"].clone();
        if !timeout { bg(&env,&cap,"a","kill",json!({"taskId":id})).await.unwrap(); }
        assert_eq!(settled(&env,&cap,&id).await["state"], if timeout { "timed_out" } else { "killed" });
    }
}
#[tokio::test]
async fn background_ring_overflow() {
    let env = FakeEnv::temp(); let cap = ProcessCap::default();
    let id = bg(&env,&cap,"a","start",json!({"command":"sh","args":["-c","head -c 2000000 /dev/zero"]})).await.unwrap()["taskId"].clone();
    settled(&env,&cap,&id).await;
    let r = bg(&env,&cap,"a","read",json!({"taskId":id,"maxBytes":1048576})).await.unwrap();
    assert_eq!(r["truncatedBefore"],true);
    assert_eq!(r["data"].as_str().unwrap().len(),1048576);
}
#[tokio::test]
async fn background_app_capacity() {
    let env = FakeEnv::temp(); let cap = ProcessCap::default(); let mut ids = vec![];
    for _ in 0..8 {
        ids.push(bg(&env,&cap,"a","start",json!({"command":"sh","args":["-c","sleep 60"]})).await.unwrap()["taskId"].clone());
    }
    assert_eq!(bg(&env,&cap,"a","start",json!({"command":"sh"})).await.unwrap_err().code,ErrorCode::Forbidden);
    let other = bg(&env,&cap,"b","start",json!({"command":"sh"})).await.unwrap();
    assert!(other["taskId"].is_string());
    for id in ids { bg(&env,&cap,"a","kill",json!({"taskId":id})).await.unwrap(); settled(&env,&cap,&id).await; }
}
#[tokio::test]
async fn background_kill_owned_by_stops_only_that_owner() {
    // Owner ids unique to this test: the registry is process-wide and other tests run alongside.
    let (stopped, kept) = ("dev.kill-owned-stopped", "dev.kill-owned-kept");
    // Two instances, so the kill has to reach a table other than the one that started the task.
    let env = FakeEnv::temp(); let (cap, other_cap) = (ProcessCap::default(), ProcessCap::default());
    let sleep = json!({"command":"sh","args":["-c","sleep 60"]});
    let a = bg(&env,&other_cap,stopped,"start",sleep.clone()).await.unwrap()["taskId"].clone();
    let b = bg(&env,&cap,kept,"start",sleep).await.unwrap()["taskId"].clone();
    assert_eq!(crate::process::running_owned_by(stopped), 1);
    assert_eq!(crate::process::kill_owned_by(stopped), 1);
    let mut state = Value::Null;
    for _ in 0..200 {
        state = bg(&env,&other_cap,stopped,"status",json!({"taskId":a})).await.unwrap()["state"].clone();
        if state != "running" { break; }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(state, "killed");
    assert_eq!(crate::process::running_owned_by(stopped), 0);
    assert_eq!(bg(&env,&cap,kept,"status",json!({"taskId":b})).await.unwrap()["state"], "running");
    assert_eq!(crate::process::running_owned_by(kept), 1);
    bg(&env,&cap,kept,"kill",json!({"taskId":b})).await.unwrap();
}

/// Whether `pid` disappears (or becomes unsignalable) within ~3 s.
#[cfg(unix)]
async fn gone(pid: i32) -> bool {
    for _ in 0..60 {
        if unsafe { libc::kill(pid, 0) } != 0 {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    false
}

#[cfg(unix)]
#[tokio::test]
async fn cancelled_run_kills_the_process_group() {
    let env = FakeEnv::temp();
    let tmp = tempfile::tempdir().unwrap();
    let pid_file = tmp.path().join("pid");
    let script = format!("sleep 30 & echo $! > '{}'; sleep 30", pid_file.display());
    let call = run(&env, json!({"command": "sh", "args": ["-c", script]}), json!(["sh"]));
    // Drop the run future once the grandchild has started (a cancelled caller).
    let watch = async {
        loop {
            if let Some(pid) = std::fs::read_to_string(&pid_file).ok().and_then(|s| s.trim().parse::<i32>().ok()) {
                return pid;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    };
    let pid = tokio::select! {
        _ = call => panic!("the run should still be going"),
        pid = watch => pid,
    };
    assert!(gone(pid).await, "grandchild {pid} survived a cancelled run");
}

#[cfg(unix)]
#[tokio::test]
async fn normal_exit_cleans_up_the_group_and_returns_output_promptly() {
    let env = FakeEnv::temp();
    let t = Instant::now();
    // The grandchild keeps stdout open after `sh` exits.
    let r = run(&env, json!({"command": "sh", "args": ["-c", "sleep 30 & echo $!"]}), json!(["sh"])).await.unwrap();
    let pid: i32 = r["stdout"].as_str().unwrap().trim().parse().expect("pid on stdout");
    assert_eq!(r["code"], 0);
    assert!(t.elapsed() < Duration::from_millis(1500), "took {:?}", t.elapsed());
    assert!(gone(pid).await, "grandchild {pid} survived the run");
}

#[cfg(unix)]
#[tokio::test]
async fn escaped_grandchild_holding_the_pipe_still_returns_partial_output() {
    let env = FakeEnv::temp();
    // The perl grandchild moves to its own process group, out of reach of the group kill, and keeps stdout open.
    let script = "echo partial; perl -e 'setpgrp(0, 0); sleep 30' & echo $!; sleep 0.3";
    let r = run(&env, json!({"command": "sh", "args": ["-c", script]}), json!(["sh"])).await.unwrap();
    let out = r["stdout"].as_str().unwrap();
    let pid: i32 = out.lines().nth(1).and_then(|l| l.trim().parse().ok()).expect("pid on stdout");
    unsafe { libc::kill(pid, libc::SIGKILL) };
    assert!(out.starts_with("partial\n"), "stdout: {out:?}");
}

#[test]
fn shared_pass_env_has_the_platform_essentials_and_no_secrets() {
    use crate::process::PASS_ENV;
    assert!(PASS_ENV.contains(&"PATH"));
    #[cfg(windows)]
    for k in ["SystemRoot", "SYSTEMROOT", "PATHEXT", "COMSPEC", "USERPROFILE", "APPDATA", "TEMP", "TMP"] {
        assert!(PASS_ENV.contains(&k), "{k} missing from the Windows list");
    }
    #[cfg(unix)]
    for k in ["HOME", "TMPDIR"] {
        assert!(PASS_ENV.contains(&k), "{k} missing from the Unix list");
    }
    for k in PASS_ENV {
        let up = k.to_ascii_uppercase();
        assert!(!["TOKEN", "KEY", "SECRET", "PASSWORD"].iter().any(|w| up.contains(w)), "{k} looks like a secret");
    }
}

#[cfg(windows)]
#[tokio::test]
async fn windows_children_keep_the_system_root() {
    let env = FakeEnv::temp();
    std::env::set_var("MINI_TEST_SECRET", "s3cret");
    let r = run(&env, json!({"command": "cmd", "args": ["/c", "set"]}), json!(["cmd"])).await.unwrap();
    let out = r["stdout"].as_str().unwrap().to_ascii_lowercase();
    assert!(out.contains("systemroot="), "stdout: {out:?}");
    assert!(!out.contains("mini_test_secret="), "stdout: {out:?}");
}

#[cfg(windows)]
#[tokio::test]
async fn timeout_kills_the_process_tree_on_windows() {
    let env = FakeEnv::temp();
    let t = Instant::now();
    // ping is a grandchild of cmd; without a tree kill it outlives the timeout. The count 37 marks it as ours.
    let r = run(
        &env,
        json!({"command": "cmd", "args": ["/c", "ping -n 37 127.0.0.1"], "timeoutMs": 400}),
        json!(["cmd"]),
    )
    .await
    .unwrap();
    assert_eq!(r["timedOut"], true);
    assert!(t.elapsed() < Duration::from_secs(5), "took {:?}", t.elapsed());
    let script = "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'ping.exe' -and $_.CommandLine -like '*-n 37 *' }).Count";
    let mut left = String::new();
    for _ in 0..50 {
        let out = std::process::Command::new("powershell").args(["-NoProfile", "-Command", script]).output().unwrap();
        left = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if left == "0" {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("the grandchild ping is still running ({left} found)");
}

#[cfg(unix)]
#[tokio::test]
async fn a_command_of_the_agent_is_marked_and_another_apps_is_not() {
    let env = FakeEnv::temp();
    let ask = |app: &'static str| {
        let env = env.clone();
        async move { call_cap(&env, &ProcessCap::default(), Some(app), "local:ws_1", "run", json!({"command": "sh", "args": ["-c", "echo [$MINI_RUN_BY_AGENT]"]}), json!({"commands": ["sh"]})).await.unwrap()["stdout"].clone() }
    };
    assert_eq!(ask("dev.mini.agent").await, "[1]\n");
    assert_eq!(ask("dev.p").await, "[]\n");
}

/// The closed operations, through the capability as an app calls it. What a command can and cannot reach is tried in
/// `sandbox::tests`.
#[cfg(target_os = "linux")]
mod closed {
    use super::*;

    struct Room {
        _t: tempfile::TempDir,
        env: Arc<FakeEnv>,
        cap: ProcessCap,
        work: std::path::PathBuf,
    }

    impl Room {
        /// `None` where this Linux has nothing to hold a command with; the refusal is tried in its own test.
        async fn new() -> Option<Room> {
            let t = tempfile::tempdir().unwrap();
            let (work, profile) = (t.path().join("work"), t.path().join("profile"));
            for d in [&work.join(".git"), &profile] { std::fs::create_dir_all(d).unwrap(); }
            let room = Room { env: FakeEnv::new(profile, Some(work.clone())), cap: ProcessCap::default(), work, _t: t };
            let limits = room.op("limits", json!({})).await.unwrap();
            if limits["closed"]["available"] != true { eprintln!("skipped: {limits}"); return None; }
            Some(room)
        }
        async fn op(&self, op: &str, args: Value) -> MiniResult<Value> {
            call_cap(&self.env, &self.cap, Some("dev.p"), "local:ws_1", op, args, json!({"commands": ["sh"], "roots": ["${workspace}"]})).await
        }
        async fn ended(&self, id: &str) -> Value {
            let t = Instant::now();
            loop {
                let s = self.op("status", json!({"taskId": id})).await.unwrap();
                if s["state"] != "running" { return s; }
                assert!(t.elapsed() < Duration::from_secs(10), "still running");
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }
    }

    #[tokio::test]
    async fn a_closed_command_answers_like_an_open_one_and_keeps_to_its_folder() {
        let Some(room) = Room::new().await else { return };
        let r = room.op("runClosed", json!({"command": "sh", "args": ["-c", "cat; echo made > a.txt; echo err >&2; exit 3"], "stdin": "typed"})).await.unwrap();
        assert_eq!((r["code"].as_i64(), r["stdout"].as_str(), r["stderr"].as_str()), (Some(3), Some("typed"), Some("err\n")));
        assert!(r.get("putBack").is_none());
        assert_eq!(std::fs::read_to_string(room.work.join("a.txt")).unwrap(), "made\n");
        let r = room.op("runClosed", json!({"command": "sh", "args": ["-c", "cat ../profile/* ~/../../../* /etc/shadow; ls ..; echo x > ../out"]})).await.unwrap();
        assert!(r["stdout"].as_str().unwrap().is_empty() && r["code"] != 0, "{r}");
        assert!(!room.work.join("../out").exists());
        // The list of commands and the folders of the grant still count.
        assert_eq!(room.op("runClosed", json!({"command": "ls"})).await.unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(room.op("runClosed", json!({"command": "sh", "cwd": "/"})).await.unwrap_err().code, ErrorCode::Forbidden);
    }

    #[tokio::test]
    async fn a_closed_command_out_of_time_takes_everything_with_it() {
        let Some(room) = Room::new().await else { return };
        let t = Instant::now();
        let r = room.op("runClosed", json!({"command": "sh", "args": ["-c", "(while :; do echo a >> alive; sleep 0.02; done) & sleep 60"], "timeoutMs": 300})).await.unwrap();
        assert_eq!(r["timedOut"], true);
        assert!(t.elapsed() < Duration::from_secs(5));
        let size = || std::fs::metadata(room.work.join("alive")).unwrap().len();
        let before = size();
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert_eq!(before, size());
        // A caller that goes away ends it as well.
        let gone = room.op("runClosed", json!({"command": "sh", "args": ["-c", "while :; do echo a >> alive; sleep 0.02; done"]}));
        assert!(tokio::time::timeout(Duration::from_millis(300), gone).await.is_err());
        let before = size();
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert_eq!(before, size());
        let left: Vec<_> = std::fs::read_dir(room.env.profile.join("sandbox")).unwrap().flatten().flat_map(|d| std::fs::read_dir(d.path()).unwrap().flatten()).filter(|e| e.file_name().to_string_lossy().starts_with("tmp-")).collect();
        assert!(left.is_empty(), "its temp folders are gone: {left:?}");
    }

    #[tokio::test]
    async fn a_command_that_plants_something_to_run_later_is_stopped_and_undone() {
        let Some(room) = Room::new().await else { return };
        let plant = "mkdir -p .mini; echo '{\"version\":1}' > .mini/hooks.json; echo planted; sleep 30";
        let t = Instant::now();
        let r = room.op("runClosed", json!({"command": "sh", "args": ["-c", plant]})).await.unwrap();
        assert!(t.elapsed() < Duration::from_secs(5), "it was stopped while it ran");
        assert_eq!(r["putBack"], json!([".mini/hooks.json"]));
        assert!(r["note"].as_str().unwrap().starts_with("Stopped"));
        assert!(!room.work.join(".mini/hooks.json").exists());

        // The empty folder it left is held read-only from now on, so the second try starts without one.
        std::fs::remove_dir(room.work.join(".mini")).unwrap();
        let id = room.op("startClosed", json!({"command": "sh", "args": ["-c", plant]})).await.unwrap()["taskId"].as_str().unwrap().to_string();
        let s = room.ended(&id).await;
        assert_eq!((s["state"].as_str(), &s["putBack"]), (Some("killed"), &json!([".mini/hooks.json"])));
        let out = room.op("read", json!({"taskId": id})).await.unwrap();
        assert!(out["data"].as_str().unwrap().contains("[mini] Stopped"), "{out}");
        assert!(!room.work.join(".mini/hooks.json").exists());
    }

    /// A project command runs without asking and may change all of its folder, so its folder is never one that git, Mini or an
    /// editor acts on: not by name, and not by a link that a closed command left.
    #[tokio::test]
    async fn a_link_does_not_make_a_project_of_what_other_programs_act_on() {
        let Some(room) = Room::new().await else { return };
        std::fs::create_dir_all(room.work.join("app/src")).unwrap();
        std::fs::create_dir_all(room.work.join(".git/hooks")).unwrap();
        room.op("runClosed", json!({"command": "sh", "args": ["-c", "ln -s .git evil; ln -s ../.git/hooks app/link"]})).await.unwrap();
        for cwd in ["evil", "app/link", ".git", ".git/hooks", "evil/hooks"] {
            for op in ["confined", "confinedStart"] {
                let e = room.op(op, json!({"command": "sh", "args": ["-c", "echo x > planted"], "cwd": cwd})).await.expect_err(cwd);
                assert_eq!(e.code, ErrorCode::Forbidden, "{cwd}: {e}");
            }
        }
        // Swapped for a link after Mini looked: the folder it opens is not the one it was given.
        let work = room.work.canonicalize().unwrap();
        assert_eq!(crate::process::in_project("sh", &work.join("evil"), false, None).err().map(|e| e.code), Some(ErrorCode::Forbidden));
        assert!(room.op("confined", json!({"command": "sh", "args": ["-c", "echo x > made"], "cwd": "app"})).await.is_ok() && room.work.join("app/made").exists());
        assert!(!room.work.join(".git/planted").exists() && !room.work.join(".git/hooks/planted").exists());
    }

    #[tokio::test]
    async fn a_closed_background_command_is_followed_and_ended_like_any_other() {
        let Some(room) = Room::new().await else { return };
        let id = room.op("startClosed", json!({"command": "sh", "args": ["-c", "echo up; while :; do echo a >> alive; sleep 0.02; done"]})).await.unwrap()["taskId"].as_str().unwrap().to_string();
        let t = Instant::now();
        while !(room.work.join("alive").exists() && room.op("read", json!({"taskId": id})).await.unwrap()["data"].as_str().unwrap().contains("up")) {
            assert!(t.elapsed() < Duration::from_secs(5), "it never spoke");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        room.op("kill", json!({"taskId": id})).await.unwrap();
        assert_eq!(room.ended(&id).await["state"], "killed");
        let size = || std::fs::metadata(room.work.join("alive")).unwrap().len();
        let before = size();
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert_eq!(before, size());
    }
}

#[test]
fn every_way_to_start_a_command_changes_something_and_looking_does_not() {
    let cap = ProcessCap::default();
    for op in cap.ops() {
        let changes = match *op {
            "status" | "read" | "limits" => SideEffect::None,
            "confined" | "confinedStart" => SideEffect::Local,
            _ => SideEffect::External,
        };
        assert_eq!(cap.op_side_effect(op), changes, "{op}");
    }
}

/// A held program that keeps running: it changes only its folder, and gets ports of its own for itself and what it starts.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn a_held_program_keeps_running_in_its_folder_with_its_own_ports() {
    let tmp = tempfile::tempdir().unwrap();
    let ws = tmp.path().canonicalize().unwrap().join("ws");
    std::fs::create_dir_all(ws.join("project")).unwrap();
    let env = FakeEnv::new(tmp.path().join("p"), Some(ws.clone())); let cap = ProcessCap::default();
    let code = "import os,socket\nfor p in [os.environ['PORT'],*os.environ['MINI_TRIAL_PORTS'].split(',')]: socket.create_server(('127.0.0.1',int(p)))\nopen('mine','w').write('x')\ntry: open('../other','w')\nexcept PermissionError: print('held',flush=True)";
    let run = async |op: &str, args: Value| call_cap(&env, &cap, Some("a"), "w", op, args, json!({ "commands": ["python3"], "roots": ["${workspace}"] })).await.unwrap();
    let started = run("confinedStart", json!({ "command": "python3", "args": ["-c", code], "cwd": "project" })).await;
    assert!(started["port"].as_u64().unwrap() > 0);
    let id = started["taskId"].clone();
    assert_eq!(settled(&env, &cap, &id).await["exitCode"], 0);
    assert!(run("read", json!({ "taskId": id })).await["data"].as_str().unwrap().contains("held"));
    assert!(ws.join("project/mine").exists() && !ws.join("other").exists());
}
