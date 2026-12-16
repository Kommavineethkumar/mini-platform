//! Routines on the host scheduler (Wave 7, H12): auto-pause after repeated failures, `run` (run now) with the same
//! overlap guard as the minute tick, and the capability reached from the app's own worker while it acts for a person,
//! the agent or an external agent. Real host on port 0; the worker is a stub.

use mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, Context, HostEnv, InstalledApp, MiniError, MiniResult, SideEffect, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{Notify, Semaphore};

struct StubKv;

impl Capability for StubKv {
    fn id(&self) -> &'static str {
        "storage.kv"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["get", "set", "delete", "list"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::Local
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let ns = format!("app:{}:{}", call.app_id.clone().unwrap_or_default(), call.context.workspace);
            let key = call.args["key"].as_str().unwrap_or_default().to_string();
            Ok(CapOutput::Json(match call.op.as_str() {
                "get" => json!({ "value": call.env.kv_get(&ns, &key)? }),
                "set" => {
                    call.env.kv_set(&ns, &key, &call.args["value"])?;
                    json!({})
                }
                _ => json!({}),
            }))
        })
    }
}

/// What the stub actions do, switched from the test.
#[derive(Clone)]
struct Knobs {
    /// `job` fails while this is set.
    fail: Arc<AtomicBool>,
    /// `slow` waits for a permit, after telling the test it started.
    gate: Arc<Semaphore>,
    started: Arc<Notify>,
}

struct StubWorker(Knobs);

impl WorkerExecutor for StubWorker {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let k = self.0.clone();
        Box::pin(async move {
            let name = action.rsplit('.').nth(1).unwrap_or_default().to_string();
            match name.as_str() {
                "job" if k.fail.load(Ordering::SeqCst) => Err(MiniError::internal("the job broke")),
                "job" => Ok(json!({ "ok": true })),
                "calendar" => {
                    let mut calls = env.kv_get("test:calendar", "calls")?
                        .and_then(|v| v.as_array().cloned())
                        .unwrap_or_default();
                    calls.push(input.clone());
                    env.kv_set("test:calendar", "calls", &json!(calls))?;
                    if input["calendarRefresh"] == true {
                        return Err(MiniError::internal("calendar registration failed"));
                    }
                    Ok(json!({ "ok": true }))
                }
                "slow" => {
                    k.started.notify_one();
                    let _p = k.gate.acquire().await.unwrap();
                    Ok(json!({ "slow": true }))
                }
                // Schedule on behalf of whoever invoked this action (or of a stand-in actor the test names).
                "arm" => {
                    let who = match input["as"].as_str() {
                        Some("agent") => Actor::Agent { run_id: "run_1".into(), app_id: "dev.mini.agent".into() },
                        Some("external") => Actor::External { agent_id: "ext_1".into(), name: "Claude".into() },
                        Some("other-app") => Actor::App { app_id: "dev.test.beta".into() },
                        _ => actor,
                    };
                    let out = env.cap(who, app.id, context, "schedule".into(), input["op"].as_str().unwrap_or("set").into(), input["args"].clone()).await?;
                    Ok(match out {
                        CapOutput::Json(v) => v,
                        _ => json!({}),
                    })
                }
                _ => Ok(json!({})),
            }
        })
    }
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    dir: PathBuf,
    k: Knobs,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let k = Knobs { fail: Arc::new(AtomicBool::new(false)), gate: Arc::new(Semaphore::new(0)), started: Arc::new(Notify::new()) };
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore()
        .port(0)
        .capability(Arc::new(StubKv))
        .worker(Arc::new(StubWorker(k.clone())))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let shell = host.shell_token.clone();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    T { _dir: dir, host, shell, dir: pkgs, k }
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                _ => a
                    .post(&url)
                    .header("Authorization", &token)
                    .header("Content-Type", "application/json")
                    .send(body_bytes.clone()),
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

impl T {
    async fn get(&self, p: &str, tok: &str) -> (u16, Value) {
        call("GET", format!("{}{p}", self.host.url()), tok, None).await
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host.url()), tok, Some(body)).await
    }
    async fn install(&self, id: &str) {
        let pkg = pkg(&self.dir, id);
        let (st, r) = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r["review"]["id"], "grants": ["storage.kv", "schedule"] })).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    async fn app_token(&self, id: &str) -> String {
        let (st, r) = self.post(&format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
    async fn sched(&self, tok: &str, op: &str, body: Value) -> (u16, Value) {
        self.post(&format!("/api/v1/cap/schedule/{op}"), tok, body).await
    }
    async fn entry(&self, tok: &str, id: &str) -> Value {
        let (st, l) = self.sched(tok, "list", json!({})).await;
        assert_eq!(st, 200, "{l}");
        l["schedules"].as_array().unwrap().iter().find(|s| s["id"] == id).cloned().unwrap_or(Value::Null)
    }
    async fn activity(&self, kind: &str) -> Vec<Value> {
        let (st, r) = self.get("/api/v1/activity?limit=200", &self.shell).await;
        assert_eq!(st, 200, "{r}");
        let rows = r.as_array().cloned().or_else(|| r["items"].as_array().cloned()).unwrap_or_default();
        rows.into_iter().filter(|a| a["kind"] == kind).collect()
    }
}

fn pkg(dir: &Path, id: &str) -> PathBuf {
    let p = id.replace('.', "");
    let act = |n: &str, side: &str| json!({ "id": format!("{p}.{n}.v1"), "title": n, "input": {"type": "object"}, "sideEffect": side, "handler": "worker" });
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": format!("App {id}"), "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [
            act("job", "local"), act("slow", "local"), act("arm", "local"),
            { "id": format!("{p}.calendar.v1"), "title": "Calendar", "sideEffect": "local", "handler": "worker",
              "input": { "type": "object", "properties": { "scheduledFor": { "type": "number" }, "calendarRefresh": { "type": "boolean" } } } }
        ],
        "capabilities": [{"id": "storage.kv", "reason": "Count runs"}, {"id": "schedule", "reason": "Run on time"}]
    });
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (path, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("worker.js", "export default {}".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
    ] {
        zip.start_file(path, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

const A: &str = "dev.test.alpha";
const JOB: &str = "devtestalpha.job.v1";
const SLOW: &str = "devtestalpha.slow.v1";
const ARM: &str = "devtestalpha.arm.v1";

fn n(v: &Value, k: &str) -> u64 {
    v[k].as_u64().unwrap_or(0)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn calendar_refresh_and_occurrence_keep_their_kinds_across_reregistration() {
    const MINUTE: i64 = 60_000;
    const HOUR: i64 = 60 * MINUTE;
    const DAY: i64 = 24 * HOUR;
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;
    let last = (mini_contract::now_ms() / MINUTE + 10) * MINUTE;
    let refresh = last + 2 * HOUR;
    let set = |slots: Vec<i64>| json!({
        "id": "calendar", "action": "devtestalpha.calendar.v1", "input": {}, "missed": "once",
        "cron": "0 9 1 7 *", "calendarSlots": slots, "calendarFallbackCron": "0 0 * * *", "pauseAfterFailures": 1,
    });
    let (st, entry) = t.sched(&tok, "set", set(vec![last])).await;
    assert_eq!(st, 200, "{entry}");
    assert_eq!(entry["schedule"]["nextAt"], last);

    t.host.background().pause(60).await;
    assert_eq!(t.host.run_schedules(last).await, 0);
    assert_eq!(t.host.run_schedules(refresh).await, 0);
    assert_eq!(t.entry(&tok, "calendar").await["queued"], json!([last]));
    let env = t.host.env();
    let key = format!("e\u{1f}{A}\u{1f}{}\u{1f}calendar", entry["schedule"]["workspace"].as_str().unwrap());
    let stored = env.kv_get("core:schedule", &key).unwrap().unwrap();
    assert_eq!(stored["spec"], json!({ "kind": "cron", "expr": "0 0 * * *" }));
    assert_eq!(stored["nextAt"], (last / DAY + 1) * DAY);
    assert_eq!(stored["calendar"]["nextAt"], refresh + HOUR);
    assert_eq!(stored["queued"], json!([last]));

    // Drop the held occurrence from the new horizon and give its maintenance wake a real slot.
    let (st, entry) = t.sched(&tok, "set", set(vec![refresh, refresh + HOUR])).await;
    assert_eq!(st, 200, "{entry}");
    assert_eq!(entry["schedule"]["queued"], json!([last]));
    assert!(entry["schedule"].get("calendarQueue").is_none());

    t.host.background().resume();
    t.host.run_schedules(mini_contract::now_ms()).await;
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let stored = env.kv_get("core:schedule", &key).unwrap().unwrap();
            if stored.get("queued").is_none() && stored["calendarQueue"].get("refreshAt").is_none() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.expect("the held occurrence and refresh drained");

    let calls = env.kv_get("test:calendar", "calls").unwrap().unwrap();
    assert_eq!(calls, json!([
        { "scheduledFor": last },
        { "scheduledFor": refresh, "calendarRefresh": true },
    ]));
    let after = t.entry(&tok, "calendar").await;
    assert_eq!((after["enabled"].clone(), n(&after, "runs"), after["lastStatus"].clone()), (json!(true), 1, json!("ok")));
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn repeated_failures_switch_a_routine_off_and_setting_it_again_starts_over() {
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;
    t.k.fail.store(true, Ordering::SeqCst);

    let (st, r) = t.sched(&tok, "set", json!({ "id": "r", "every": 1, "action": JOB, "label": "Heartbeat", "pauseAfterFailures": 3 })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["schedule"]["pauseAfterFailures"], 3);
    let mut now = r["schedule"]["nextAt"].as_i64().unwrap();

    for i in 1..=2u64 {
        assert_eq!(t.host.run_schedules(now).await, 1);
        let e = t.entry(&tok, "r").await;
        assert_eq!((e["enabled"].clone(), n(&e, "consecutiveFailures"), e["lastStatus"].clone()), (json!(true), i, json!("error")), "{e}");
        assert!(e["nextAt"].is_i64(), "still scheduled");
        now += 60_000;
    }
    // A success in between starts the count over.
    t.k.fail.store(false, Ordering::SeqCst);
    assert_eq!(t.host.run_schedules(now).await, 1);
    let e = t.entry(&tok, "r").await;
    assert_eq!((n(&e, "consecutiveFailures"), e["lastStatus"].clone()), (0, json!("ok")), "{e}");
    now += 60_000;
    t.k.fail.store(true, Ordering::SeqCst);
    for _ in 0..2 {
        assert_eq!(t.host.run_schedules(now).await, 1);
        now += 60_000;
    }
    assert_eq!(t.entry(&tok, "r").await["enabled"], true, "two in a row after a success is not three");

    // The third in a row switches it off, with the reason, an event and an activity row.
    assert_eq!(t.host.run_schedules(now).await, 1);
    let e = t.entry(&tok, "r").await;
    assert_eq!(e["enabled"], false, "{e}");
    assert_eq!(e["nextAt"], Value::Null);
    assert_eq!(n(&e, "consecutiveFailures"), 3);
    let why = e["pausedReason"].as_str().unwrap();
    assert!(why.starts_with("Paused after 3 failed runs in a row"), "{why}");
    let paused = t.activity("schedule.paused").await;
    assert_eq!(paused.len(), 1, "{paused:?}");
    assert_eq!(paused[0]["detail"]["schedule"], "r");
    assert_eq!(paused[0]["detail"]["failures"], 3);
    // It never runs again by itself.
    assert_eq!(t.host.run_schedules(now + 10 * 60_000).await, 0);

    // The app switching it on again (the person pressed Resume) clears the reason and the count and keeps the setting.
    let (st, r) = t.sched(&tok, "set", json!({ "id": "r", "every": 1, "action": JOB, "label": "Heartbeat" })).await;
    assert_eq!(st, 200, "{r}");
    let s = &r["schedule"];
    assert_eq!((s["enabled"].clone(), s["pausedReason"].clone(), n(s, "consecutiveFailures"), s["pauseAfterFailures"].clone()), (json!(true), Value::Null, 0, json!(3)), "{s}");
    assert!(s["nextAt"].is_i64());
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn denied_runs_count_too_and_without_the_setting_nothing_is_paused() {
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;
    t.k.fail.store(true, Ordering::SeqCst);

    // No pauseAfterFailures: failing runs are only recorded (the old behaviour).
    let (_, r) = t.sched(&tok, "set", json!({ "id": "plain", "every": 1, "action": JOB })).await;
    let mut now = r["schedule"]["nextAt"].as_i64().unwrap();
    for _ in 0..6 {
        assert_eq!(t.host.run_schedules(now).await, 1);
        now += 60_000;
    }
    let e = t.entry(&tok, "plain").await;
    assert_eq!((e["enabled"].clone(), e["pausedReason"].clone()), (json!(true), Value::Null), "{e}");

    // A rule that denies the action blocks each run; blocked runs count as failures.
    let (st, rule) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "any", "actionPattern": JOB, "decision": "deny" })).await;
    assert_eq!(st, 200, "{rule}");
    t.k.fail.store(false, Ordering::SeqCst);
    let (_, r) = t.sched(&tok, "set", json!({ "id": "blocked", "every": 1, "action": JOB, "pauseAfterFailures": 2 })).await;
    let mut at = r["schedule"]["nextAt"].as_i64().unwrap();
    for _ in 0..2 {
        assert!(t.host.run_schedules(at).await >= 1);
        at += 60_000;
    }
    let e = t.entry(&tok, "blocked").await;
    assert_eq!((e["enabled"].clone(), e["lastStatus"].clone()), (json!(false), json!("denied")), "{e}");
    assert!(e["pausedReason"].as_str().unwrap().starts_with("Paused after 2 failed runs"));

    // Bad values are refused.
    for bad in [json!(-1), json!(101), json!("x"), json!(1.5)] {
        let (st, r) = t.sched(&tok, "set", json!({ "id": "x", "every": 5, "action": SLOW, "pauseAfterFailures": bad })).await;
        assert_eq!((st, r["error"]["code"].clone()), (400, json!("invalid_input")), "{r}");
    }
    // 0 and null turn it off.
    let (_, r) = t.sched(&tok, "set", json!({ "id": "off", "every": 5, "action": SLOW, "pauseAfterFailures": 4 })).await;
    assert_eq!(r["schedule"]["pauseAfterFailures"], 4);
    let (_, r) = t.sched(&tok, "set", json!({ "id": "off", "every": 5, "action": SLOW, "pauseAfterFailures": 0 })).await;
    assert_eq!(r["schedule"]["pauseAfterFailures"], Value::Null);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn run_now_fires_once_through_the_dispatcher_without_moving_the_schedule() {
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;
    let (_, r) = t.sched(&tok, "set", json!({ "id": "r", "every": "1d", "action": JOB, "label": "Daily digest" })).await;
    let next = r["schedule"]["nextAt"].as_i64().unwrap();

    let (st, r) = t.sched(&tok, "run", json!({ "id": "r", "wait": true })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["started"].clone(), r["finished"].clone()), (json!(true), json!(true)));
    assert_eq!((r["schedule"]["runs"].clone(), r["schedule"]["lastStatus"].clone()), (json!(1), json!("ok")), "{r}");
    assert_eq!(r["schedule"]["nextAt"].as_i64().unwrap(), next, "run now does not move the next run");
    let rows = t.activity("schedule.run").await;
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!((rows[0]["result"].clone(), rows[0]["detail"]["manual"].clone(), rows[0]["actor"]["kind"].clone()), (json!("ok"), json!(true), json!("app")));
    assert!(rows[0]["summary"].as_str().unwrap().starts_with("Run now of Daily digest"));

    // Without wait it returns at once and the run finishes on its own.
    let (_, r) = t.sched(&tok, "run", json!({ "id": "r" })).await;
    assert_eq!(r["started"], true);
    for _ in 0..50 {
        if n(&t.entry(&tok, "r").await, "runs") == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(n(&t.entry(&tok, "r").await, "runs"), 2);

    // Unknown ids and ids that are not valid.
    let (st, r) = t.sched(&tok, "run", json!({ "id": "nope" })).await;
    assert_eq!((st, r["error"]["code"].clone()), (404, json!("not_found")), "{r}");
    let (st, _) = t.sched(&tok, "run", json!({})).await;
    assert_eq!(st, 400);

    // A paused routine can still be run by hand; a failure then does not switch anything else off.
    let (_, _) = t.sched(&tok, "set", json!({ "id": "r", "every": "1d", "action": JOB, "enabled": false, "pauseAfterFailures": 1 })).await;
    t.k.fail.store(true, Ordering::SeqCst);
    let (_, r) = t.sched(&tok, "run", json!({ "id": "r", "wait": true })).await;
    assert_eq!((r["schedule"]["lastStatus"].clone(), r["schedule"]["enabled"].clone(), r["schedule"]["pausedReason"].clone()), (json!("error"), json!(false), Value::Null), "{r}");
    // The minute tick never fires it.
    assert_eq!(t.host.run_schedules(next + 86_400_000 * 3).await, 0);

    // A failed run now on an enabled routine counts like a scheduled one.
    let (_, _) = t.sched(&tok, "set", json!({ "id": "r", "every": "1d", "action": JOB, "pauseAfterFailures": 1 })).await;
    let (_, r) = t.sched(&tok, "run", json!({ "id": "r", "wait": true })).await;
    assert_eq!((r["schedule"]["enabled"].clone(), r["schedule"]["consecutiveFailures"].clone()), (json!(false), json!(1)), "{r}");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_run_that_is_still_going_is_skipped_by_run_now_and_by_the_tick() {
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;
    let (_, r) = t.sched(&tok, "set", json!({ "id": "slow", "every": 1, "action": SLOW, "label": "Slow one", "pauseAfterFailures": 1 })).await;
    let next = r["schedule"]["nextAt"].as_i64().unwrap();

    let (_, r) = t.sched(&tok, "run", json!({ "id": "slow" })).await;
    assert_eq!(r["started"], true, "{r}");
    t.k.started.notified().await;

    // Run now again, and the minute tick: both skip, neither counts as a failure.
    let (st, r) = t.sched(&tok, "run", json!({ "id": "slow" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["started"].clone(), r["skipped"].clone(), r["reason"].clone()), (json!(false), json!(true), json!("already_running")), "{r}");
    assert_eq!(t.host.run_schedules(next).await, 0);
    let skipped: Vec<Value> = t.activity("schedule.run").await.into_iter().filter(|a| a["detail"]["skipped"] == true).collect();
    assert_eq!(skipped.len(), 2, "{skipped:?}");
    let e = t.entry(&tok, "slow").await;
    assert_eq!((e["enabled"].clone(), n(&e, "consecutiveFailures")), (json!(true), 0), "{e}");

    // Let it finish; then it can run again.
    t.k.gate.add_permits(1);
    for _ in 0..100 {
        if n(&t.entry(&tok, "slow").await, "runs") == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(n(&t.entry(&tok, "slow").await, "runs"), 1);
    t.k.gate.add_permits(1);
    let (_, r) = t.sched(&tok, "run", json!({ "id": "slow", "wait": true })).await;
    assert_eq!((r["started"].clone(), r["finished"].clone()), (json!(true), json!(true)), "{r}");
    assert_eq!(n(&r["schedule"], "runs"), 2);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_apps_worker_can_schedule_for_a_person_the_agent_or_an_external_agent() {
    let t = start().await;
    t.install(A).await;
    t.install("dev.test.beta").await;
    let tok = t.app_token(A).await;
    let beta = t.app_token("dev.test.beta").await;

    // The person (shell) invokes the app's action; its worker sets the schedule through the capability.
    let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": ARM, "input": { "op": "set", "args": { "id": "by-user", "every": 5, "action": JOB, "label": "By user", "pauseAfterFailures": 5 } } })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["schedule"]["id"], "by-user");
    // The agent and an external agent (stand-in actors in the worker) do the same, and can run and remove too.
    for (who, id) in [("agent", "by-agent"), ("external", "by-ext")] {
        let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": ARM, "input": { "as": who, "op": "set", "args": { "id": id, "every": 5, "action": JOB } } })).await;
        assert_eq!(st, 200, "{who}: {r}");
    }
    let (_, l) = t.sched(&tok, "list", json!({})).await;
    assert_eq!(l["schedules"].as_array().unwrap().len(), 3);
    // They belong to the app and fire as the app.
    for s in l["schedules"].as_array().unwrap() {
        assert_eq!(s["appId"], A);
    }
    let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": ARM, "input": { "as": "agent", "op": "run", "args": { "id": "by-agent", "wait": true } } })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["schedule"]["lastStatus"], "ok");
    let runs = t.activity("schedule.run").await;
    assert_eq!(runs[0]["actor"]["kind"], "app");
    // The activity log says who set them.
    let mut kinds: Vec<String> = t.activity("schedule.set").await.iter().map(|a| a["actor"]["kind"].as_str().unwrap().to_string()).collect();
    kinds.sort();
    assert_eq!(kinds, ["agent", "external", "user"]);
    let (st, _) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": ARM, "input": { "as": "external", "op": "remove", "args": { "id": "by-ext" } } })).await;
    assert_eq!(st, 200);

    // Another app the person uses may have this app's worker schedule too (runs-RN4): the entry is this app's own and
    // fires as this app. The other app's own identity still reaches none of this app's schedules: it lists none and
    // cannot remove one.
    let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": ARM, "input": { "as": "other-app", "op": "set", "args": { "id": "x", "every": 5, "action": JOB } } })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["output"]["schedule"]["appId"], A, "{r}");
    let (_, l) = t.sched(&beta, "list", json!({})).await;
    assert_eq!(l["schedules"], json!([]));
    let (st, r) = t.sched(&beta, "remove", json!({ "id": "x" })).await;
    assert_eq!((st, r["removed"].clone()), (200, json!(false)), "{r}");
    let (_, l) = t.sched(&tok, "list", json!({})).await;
    let mut ids: Vec<&str> = l["schedules"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap()).collect();
    ids.sort();
    assert_eq!(ids, ["by-agent", "by-user", "x"]);
    // An unknown action is still refused whoever asks.
    let (st, r) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": ARM, "input": { "as": "agent", "op": "set", "args": { "id": "y", "every": 5, "action": "devtestbeta.job.v1" } } })).await;
    assert_ne!(st, 200, "{r}");
    let _ = t.host.stop().await;
}
