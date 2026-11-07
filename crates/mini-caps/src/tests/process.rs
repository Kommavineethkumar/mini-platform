use crate::process::ProcessCap;
use crate::testutil::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

async fn run(env: &Arc<FakeEnv>, args: Value, commands: Value) -> MiniResult<Value> {
    call_cap(
        env,
        &ProcessCap,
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
        &ProcessCap,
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
        async move { call_cap(&env, &ProcessCap, Some("dev.p"), "w", "run", args, cons).await }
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
