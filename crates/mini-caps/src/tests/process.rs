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

/// A project with a formatter of its own, a computer with another copy of it, and a folder that is neither.
#[cfg(unix)]
mod whose_program {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::path::{Path, PathBuf};

    fn script(path: &Path, says: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!("#!/bin/sh\necho {says} \"$@\"\ncat\n")).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    struct Place {
        _tmp: tempfile::TempDir,
        root: PathBuf,
        ws: PathBuf,
        env: Arc<FakeEnv>,
    }
    fn place() -> Place {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let ws = root.join("ws");
        std::fs::create_dir_all(ws.join("packages/app/src")).unwrap();
        script(&root.join("bin/tidy"), "computer");
        let env = FakeEnv::new(root.join("p"), Some(ws.clone()));
        *env.path.lock().unwrap() = Some(std::env::join_paths([root.join("bin"), "/usr/bin".into(), "/bin".into()]).unwrap());
        Place { _tmp: tmp, root, ws, env }
    }
    fn grant() -> Value {
        json!({"commands": ["tidy", "../tidy", "pwd"], "roots": ["${workspace}"], "projectPrograms": true})
    }
    async fn call(p: &Place, op: &str, args: Value, cons: Value) -> MiniResult<Value> {
        call_cap(&p.env, &ProcessCap::default(), Some("dev.p"), "w", op, args, cons).await
    }
    async fn find(p: &Place, cwd: &str, cons: Value) -> Value {
        call(p, "find", json!({"commands": ["tidy"], "cwd": cwd}), cons).await.unwrap()["found"][0].clone()
    }
    fn reason(e: &MiniError) -> String {
        e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or_default().to_string()
    }

    #[tokio::test]
    async fn the_nearest_copy_a_project_has_is_found_and_run_with_the_text_it_is_given() {
        let p = place();
        script(&p.ws.join("node_modules/tidy/cli.js"), "top");
        std::fs::create_dir_all(p.ws.join("node_modules/.bin")).unwrap();
        symlink("../tidy/cli.js", p.ws.join("node_modules/.bin/tidy")).unwrap();
        let app = "${workspace}/packages/app";
        let f = find(&p, app, grant()).await;
        assert_eq!(f, json!({"command": "tidy", "project": "../../node_modules/.bin/tidy", "projectOutside": false, "computer": p.root.join("bin/tidy")}));
        let r = call(&p, "run", json!({"command": "tidy", "args": ["--stdin", "a b"], "cwd": app, "from": "project", "stdin": "text"}), grant()).await.unwrap();
        assert_eq!(r["stdout"], "top --stdin a b\ntext");
        // One nearer by comes first, also one of a Python project.
        script(&p.ws.join("packages/app/.venv/bin/tidy"), "near");
        assert_eq!(find(&p, "${workspace}/packages/app/src", grant()).await["project"], "../.venv/bin/tidy");
        let r = call(&p, "run", json!({"command": "tidy", "cwd": app, "from": "project"}), grant()).await.unwrap();
        assert_eq!(r["stdout"], "near\n");
        // And the computer's is still there to be asked for by name.
        let r = call(&p, "run", json!({"command": "tidy", "cwd": app, "from": "computer"}), grant()).await.unwrap();
        assert_eq!(r["stdout"], "computer\n");
    }

    #[tokio::test]
    async fn a_projects_program_needs_a_grant_that_says_so() {
        let p = place();
        script(&p.ws.join("node_modules/.bin/tidy"), "project");
        for cons in [json!({"commands": ["tidy"], "roots": ["${workspace}"]}), json!({"commands": ["tidy"], "roots": ["${workspace}"], "projectPrograms": "yes"})] {
            let e = call(&p, "run", json!({"command": "tidy", "from": "project"}), cons.clone()).await.unwrap_err();
            assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Forbidden, "project_programs_not_allowed"));
            let e = call(&p, "start", json!({"command": "tidy", "from": "project"}), cons.clone()).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden);
            assert_eq!(find(&p, "${workspace}", cons).await["project"], Value::Null, "what may not run is not offered");
        }
        // Without folders to stay in there is no project.
        let e = call(&p, "run", json!({"command": "tidy", "from": "project"}), json!({"commands": ["tidy"], "projectPrograms": true})).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        // Nothing changed for a call that does not say whose: the plain name, never the project's.
        let e = call(&p, "run", json!({"command": "tidy", "from": "anyone"}), grant()).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput);
        // A program held to one folder is looked for by its own rules, so saying whose there is refused, not passed over.
        let e = call(&p, "confined", json!({"command": "tidy", "cwd": "${workspace}", "from": "project"}), grant()).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput);
    }

    #[tokio::test]
    async fn a_link_that_leads_out_of_the_folder_is_refused() {
        let p = place();
        script(&p.root.join("elsewhere/tidy"), "elsewhere");
        std::fs::create_dir_all(p.ws.join("node_modules/.bin")).unwrap();
        symlink(p.root.join("elsewhere/tidy"), p.ws.join("node_modules/.bin/tidy")).unwrap();
        assert_eq!(find(&p, "${workspace}", grant()).await["projectOutside"], true);
        let e = call(&p, "run", json!({"command": "tidy", "from": "project"}), grant()).await.unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Forbidden, "program_outside"));
        // The whole folder a link, as a shared node_modules would be.
        std::fs::remove_dir_all(p.ws.join("node_modules")).unwrap();
        script(&p.root.join("shared/.bin/tidy"), "shared");
        symlink(p.root.join("shared"), p.ws.join("node_modules")).unwrap();
        let e = call(&p, "run", json!({"command": "tidy", "from": "project"}), grant()).await.unwrap_err();
        assert_eq!(reason(&e), "program_outside");
        // A copy above the granted folder is not looked at.
        std::fs::remove_file(p.ws.join("node_modules")).unwrap();
        script(&p.root.join("node_modules/.bin/tidy"), "above");
        let f = find(&p, "${workspace}/packages/app", grant()).await;
        assert_eq!((&f["project"], &f["projectOutside"]), (&Value::Null, &json!(false)));
        let e = call(&p, "run", json!({"command": "tidy", "from": "project"}), grant()).await.unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::NotFound, "command_missing"));
    }

    #[tokio::test]
    async fn only_listed_names_are_looked_for_and_none_of_them_is_a_way_to_another_folder() {
        let p = place();
        script(&p.ws.join("node_modules/tidy"), "beside");
        script(&p.ws.join("node_modules/.bin/other"), "other");
        for (op, args) in [("find", json!({"commands": ["tidy", "other"]})), ("run", json!({"command": "other", "from": "project"}))] {
            assert_eq!(call(&p, op, args, grant()).await.unwrap_err().code, ErrorCode::Forbidden, "{op}");
        }
        // Even one that a careless manifest lists with a path in it.
        for from in ["project", "computer"] {
            assert_eq!(call(&p, "run", json!({"command": "../tidy", "from": from}), grant()).await.unwrap_err().code, ErrorCode::NotFound);
        }
        for bad in [json!([]), json!("tidy"), json!([1]), Value::Null] {
            assert_eq!(call(&p, "find", json!({"commands": bad}), grant()).await.unwrap_err().code, ErrorCode::InvalidInput);
        }
        assert_eq!(call(&p, "find", json!({"commands": ["tidy"], "cwd": ".."}), grant()).await.unwrap_err().code, ErrorCode::Forbidden);
    }

    #[tokio::test]
    async fn this_computers_program_is_never_one_that_lies_where_it_is_started() {
        let p = place();
        std::fs::remove_file(p.root.join("bin/tidy")).unwrap();
        script(&p.ws.join("tidy"), "planted");
        *p.env.path.lock().unwrap() = Some(".:/usr/bin:node_modules/.bin:/bin".into());
        assert_eq!(find(&p, "${workspace}", grant()).await["computer"], Value::Null);
        let e = call(&p, "run", json!({"command": "tidy", "from": "computer"}), grant()).await.unwrap_err();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::NotFound, "command_missing"));
        // A file nobody may run is not a program.
        std::fs::create_dir_all(p.ws.join("node_modules/.bin")).unwrap();
        std::fs::write(p.ws.join("node_modules/.bin/tidy"), "text").unwrap();
        assert_eq!(find(&p, "${workspace}", grant()).await["project"], Value::Null);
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
