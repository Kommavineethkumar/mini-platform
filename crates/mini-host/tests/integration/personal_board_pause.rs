//! "Pause background work" holds the personal board's headless driver (botwork.rs, `teamboard.personal.work.v1`) as it holds
//! routines and background triggers: a board that changes while the pause is on does not wake Team board's driver, nor does the
//! sweep, and the end of the pause (Resume, or its time running out) wakes it once (its bot work is not stranded until the
//! board next changes).
//! A host of its own (the router's state is process-wide), the bundled Agent and Team board, the real `storage.kv`; the worker
//! is a stub that records each run.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, RunStats, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const BOARD: &str = "dev.mini.teamboard";
const DRIVE: &str = "teamboard.personal.work.v1";

/// `(action, workspace)` of every worker run.
type Log = Arc<Mutex<Vec<(String, String)>>>;

struct Stub {
    log: Log,
    /// How many of the driver's next calls run a task (`ran: 1`) before the board has nothing left.
    tasks: Arc<Mutex<usize>>,
}

impl WorkerExecutor for Stub {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let f = self.run_measured(app, action, input, actor, context, task, env);
        Box::pin(async move { f.await.map(|(v, _)| v) })
    }
    fn run_measured(&self, _app: InstalledApp, action: String, _input: Value, actor: Actor, context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<(Value, RunStats)>> {
        let (log, tasks) = (self.log.clone(), self.tasks.clone());
        Box::pin(async move {
            let out = if action == DRIVE {
                // headless, as Team board itself
                assert!(matches!(&actor, Actor::App { app_id } if app_id == BOARD), "{actor:?}");
                let mut left = tasks.lock().unwrap();
                if *left > 0 {
                    *left -= 1;
                    json!({ "ran": 1, "open": *left })
                } else {
                    json!({ "ran": 0, "open": 0 })
                }
            } else {
                json!({})
            };
            log.lock().unwrap().push((action, context.workspace.clone()));
            Ok((out, RunStats { cpu_micros: 1_000, heap_bytes: 1024 }))
        })
    }
}

async fn http(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        let body = body.unwrap_or(json!({})).to_string();
        let mut r = match method {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body).unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body).unwrap(),
        };
        let st = r.status().as_u16();
        let text = r.body_mut().read_to_string().unwrap_or_default();
        (st, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

/// Install a bundled package from the local catalog with every grant it asks for.
async fn install(host: &RunningHost, id: &str) {
    let shell = host.shell_token.clone();
    let (st, r) = http("POST", format!("{}/api/v1/apps/install", host.url()), shell.clone(), Some(json!({"source": {"kind": "catalog", "from": "local", "packageId": id}, "scope": {"kind": "user"}}))).await;
    assert_eq!(st, 200, "{id}: {r}");
    if r["status"] == "review" {
        let grants: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
        let (st, c) = http("POST", format!("{}/api/v1/apps/install/confirm", host.url()), shell, Some(json!({"reviewId": r["review"]["id"], "grants": grants}))).await;
        assert_eq!(st, 200, "{id}: {c}");
    }
}

fn drives(log: &Log, ws: &str) -> usize {
    log.lock().unwrap().iter().filter(|(a, w)| a == DRIVE && w == ws).count()
}

async fn until_drives(log: &Log, ws: &str, n: usize, what: &str) {
    let end = Instant::now() + Duration::from_secs(20);
    while drives(log, ws) < n {
        assert!(Instant::now() < end, "timed out waiting for {what}: {:?}", log.lock().unwrap());
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn pause_background_work_holds_the_personal_board_driver_until_the_pause_ends() {
    let dir = tempfile::tempdir().unwrap();
    let log: Log = Default::default();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .capability(Arc::new(mini_caps::kv::KvCap))
        .worker(Arc::new(Stub { log: log.clone(), tasks: Default::default() }))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let shell = host.shell_token.clone();
    install(&host, "dev.mini.agent").await;
    install(&host, BOARD).await;

    let (st, ctx) = http("GET", format!("{}/api/v1/contexts", host.url()), shell.clone(), None).await;
    assert_eq!(st, 200, "{ctx}");
    let ws = ctx["local"][0]["id"].as_str().expect("a local workspace").to_string();
    assert!(ws.starts_with("local:"), "{ctx}");
    let (st, r) = http("PUT", format!("{}/api/v1/contexts/active", host.url()), shell.clone(), Some(json!({"workspace": ws}))).await;
    assert_eq!(st, 200, "{r}");
    let (st, tok) = http("POST", format!("{}/api/v1/apps/{BOARD}/token", host.url()), shell.clone(), None).await;
    assert_eq!(st, 200, "{tok}");
    let board = tok["token"].as_str().unwrap().to_string();
    // Team board writes its personal board, as its view or its actions do
    let write = |n: u32| {
        let (url, board, key) = (format!("{}/api/v1/cap/storage.kv/set", host.url()), board.clone(), format!("personal:board:{ws}"));
        async move {
            let (st, r) = http("POST", url, board, Some(json!({"key": key, "value": {"tasks": [], "comments": [], "n": n}}))).await;
            assert_eq!(st, 200, "{r}");
        }
    };

    // the control: with background work running, a change to the board wakes the driver
    write(1).await;
    until_drives(&log, &ws, 1, "the driver to be woken by a change to the board").await;

    // paused: neither a change to the board nor the sweep wakes it, and nothing piles up
    host.background().pause(30).await;
    write(2).await;
    write(3).await;
    host.sweep_personal_boards();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(drives(&log, &ws), 1, "the driver ran while background work was paused: {:?}", log.lock().unwrap());

    // Resume wakes the board that was passed over, once, with no change to it and no sweep
    host.background().resume();
    until_drives(&log, &ws, 2, "Resume to wake the driver of the board the pause passed over").await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(drives(&log, &ws), 2, "the changes made during the pause were queued up: {:?}", log.lock().unwrap());

    // a pause that runs out (nobody presses Resume) wakes it as well, once its time is up
    host.background().pause_ms(1500).await;
    write(4).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(drives(&log, &ws), 2, "the driver ran while background work was paused: {:?}", log.lock().unwrap());
    until_drives(&log, &ws, 3, "the end of the pause to wake the driver").await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(drives(&log, &ws), 3, "{:?}", log.lock().unwrap());

    // a pause set again, longer, while work is held: nothing at the first end, the held board at the new one
    host.background().pause_ms(1000).await;
    write(5).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    host.background().pause_ms(2500).await;
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(drives(&log, &ws), 3, "the driver ran at the end of a pause that was set again: {:?}", log.lock().unwrap());
    until_drives(&log, &ws, 4, "the end of the longer pause to wake the driver").await;

    // the board said it has nothing open, so later sweeps leave it alone until it changes again
    host.sweep_personal_boards();
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(drives(&log, &ws), 4, "a board with nothing open was swept again: {:?}", log.lock().unwrap());
    let _ = host.stop().await;
}

/// Team board runs one personal task a call (inside its action's time limit): one wake calls it again while a task ran, and a
/// pause between two calls holds the rest until the pause ends.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_wake_drives_the_personal_board_one_task_a_call_until_none_runs() {
    let dir = tempfile::tempdir().unwrap();
    let log: Log = Default::default();
    let tasks: Arc<Mutex<usize>> = Default::default();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .capability(Arc::new(mini_caps::kv::KvCap))
        .worker(Arc::new(Stub { log: log.clone(), tasks: tasks.clone() }))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let shell = host.shell_token.clone();
    install(&host, "dev.mini.agent").await;
    install(&host, BOARD).await;
    let (_, ctx) = http("GET", format!("{}/api/v1/contexts", host.url()), shell.clone(), None).await;
    let ws = ctx["local"][0]["id"].as_str().expect("a local workspace").to_string();
    http("PUT", format!("{}/api/v1/contexts/active", host.url()), shell.clone(), Some(json!({"workspace": ws}))).await;
    let (_, tok) = http("POST", format!("{}/api/v1/apps/{BOARD}/token", host.url()), shell.clone(), None).await;
    let board = tok["token"].as_str().unwrap().to_string();
    let write = |n: u32| {
        let (url, board, key) = (format!("{}/api/v1/cap/storage.kv/set", host.url()), board.clone(), format!("personal:board:{ws}"));
        async move {
            let (st, r) = http("POST", url, board, Some(json!({"key": key, "value": {"tasks": [], "comments": [], "n": n}}))).await;
            assert_eq!(st, 200, "{r}");
        }
    };
    // three tasks to run: one change to the board, four calls (three that ran one each, and the one that found none)
    *tasks.lock().unwrap() = 3;
    write(1).await;
    until_drives(&log, &ws, 4, "one wake to call the driver until no task ran").await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(drives(&log, &ws), 4, "{:?}", log.lock().unwrap());
    let _ = host.stop().await;
}
