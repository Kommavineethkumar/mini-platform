//! The host scheduler (`schedule` capability): set/list/remove over HTTP with an app token, firing
//! through the dispatcher as the app, activity rows, rules, and clean-up. Real host on port 0.

use mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, Context, HostEnv, InstalledApp, MiniResult, SideEffect, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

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

/// `*.tick.v1` counts its runs in kv (through the checked capability path) and records who called.
struct StubWorker;

impl WorkerExecutor for StubWorker {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move {
            let got = env.cap(actor.clone(), app.id.clone(), context.clone(), "storage.kv".into(), "get".into(), json!({ "key": "runs" })).await?;
            let mut runs = match got {
                CapOutput::Json(v) => v["value"].as_array().cloned().unwrap_or_default(),
                _ => vec![],
            };
            runs.push(json!({ "action": action, "input": input, "actor": actor }));
            env.cap(actor, app.id, context, "storage.kv".into(), "set".into(), json!({ "key": "runs", "value": runs })).await?;
            let idle = runs.last().is_some_and(|r| r["input"]["idle"] == true);
            Ok(if idle { json!({ "count": runs.len(), "nothingToDo": true }) } else { json!({ "count": runs.len() }) })
        })
    }
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    dir: PathBuf,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore()
        .port(0)
        .capability(Arc::new(StubKv))
        .worker(Arc::new(StubWorker))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let shell = host.shell_token.clone();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    T { _dir: dir, host, shell, dir: pkgs }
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
                "DELETE" => a.delete(&url).header("Authorization", &token).call(),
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
    async fn activity(&self, kind: &str) -> Vec<Value> {
        let (st, r) = self.get("/api/v1/activity?limit=200", &self.shell).await;
        assert_eq!(st, 200, "{r}");
        let rows = r.as_array().cloned().or_else(|| r["items"].as_array().cloned()).unwrap_or_default();
        rows.into_iter().filter(|a| a["kind"] == kind).collect()
    }
}

fn pkg(dir: &Path, id: &str) -> PathBuf {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": format!("App {id}"), "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [
            {"id": format!("{}.tick.v1", id.replace('.', "")), "title": "Tick", "input": {"type": "object", "properties": {"n": {"type": "integer"}}}, "sideEffect": "local", "handler": "worker"},
            {"id": format!("{}.show.v1", id.replace('.', "")), "title": "Show", "sideEffect": "none", "handler": "ui"}
        ],
        "capabilities": [{"id": "storage.kv", "reason": "Count runs"}, {"id": "schedule", "reason": "Run on time"}]
    });
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("worker.js", "export default {}".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
    ] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

const A: &str = "dev.test.alpha";
const TICK: &str = "devtestalpha.tick.v1";

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn set_list_fire_and_record_activity() {
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;

    // Nothing scheduled: a tick is the cheap idle path.
    assert_eq!(t.host.run_schedules(mini_contract::now_ms() + 3_600_000).await, 0);

    // Both ends of the call: a minute may begin between the answer and a look at the clock.
    let before = mini_contract::now_ms();
    let (st, r) = t.sched(&tok, "set", json!({ "id": "r1", "every": 1, "action": TICK, "input": { "n": 7 }, "label": "Morning brief" })).await;
    assert_eq!(st, 200, "{r}");
    let s = &r["schedule"];
    assert_eq!(s["describe"], "Every minute");
    assert_eq!(s["appId"], A);
    let next = s["nextAt"].as_i64().unwrap();
    assert_eq!(next % 60_000, 0, "runs on minute boundaries");
    assert!(next > before && next <= mini_contract::now_ms() + 60_000);

    // `r2` must not be due at `next`. With a fixed zone (it was +05:30), in the minute before 08:30 there on a weekday both
    // were due at `next` and `run_schedules(next)` ran two (seen once, open-items: schedule.rs:207 `left: 2`). The zone is
    // picked so that it is about 20:30 there now: 08:30 is about 12 hours away whatever the real clock says.
    let utc_minute = (mini_contract::now_ms() / 60_000).rem_euclid(1440);
    let tz = (20 * 60 + 30 - utc_minute + 720).rem_euclid(1440) - 720;
    let (st, r) = t.sched(&tok, "set", json!({ "id": "r2", "daily": "08:30", "weekdays": true, "tzOffsetMinutes": tz, "action": TICK })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["schedule"]["describe"], "Weekdays at 08:30");
    let (_, l) = t.sched(&tok, "list", json!({})).await;
    let ids: Vec<&str> = l["schedules"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["r1", "r2"], "sorted by next run");

    // Not yet due → nothing; due → it runs once, as the app, in the stored context.
    assert_eq!(t.host.run_schedules(next - 5_000).await, 0);
    assert_eq!(t.host.run_schedules(next).await, 1);
    let runs = t.activity("schedule.run").await;
    assert_eq!(runs.len(), 1, "{runs:?}");
    assert_eq!(runs[0]["result"], "ok");
    assert_eq!(runs[0]["action"], TICK);
    assert_eq!(runs[0]["actor"]["kind"], "app");
    assert_eq!(runs[0]["detail"]["schedule"], "r1");
    assert!(runs[0]["summary"].as_str().unwrap().contains("Morning brief"));

    let (_, l) = t.sched(&tok, "list", json!({})).await;
    let r1 = l["schedules"].as_array().unwrap().iter().find(|s| s["id"] == "r1").unwrap().clone();
    assert_eq!(r1["runs"], 1);
    assert_eq!(r1["lastStatus"], "ok");
    assert_eq!(r1["nextAt"].as_i64().unwrap(), next + 60_000, "moves to the next minute");

    // The same tick again does not fire twice.
    assert_eq!(t.host.run_schedules(next).await, 0);

    // The worker really ran through the dispatcher as Actor::App with the stored input.
    let (st, out) = t.post("/api/v1/actions/invoke", &t.shell, json!({ "action": TICK, "input": {} })).await;
    assert_eq!(st, 200, "{out}");
    assert_eq!(out["output"]["count"], 2, "one scheduled run + this one");

    // remove
    let (st, r) = t.sched(&tok, "remove", json!({ "id": "r1" })).await;
    assert_eq!((st, r["removed"].clone()), (200, json!(true)));
    let (_, r) = t.sched(&tok, "remove", json!({ "id": "r1" })).await;
    assert_eq!(r["removed"], false);
    assert_eq!(t.host.run_schedules(next + 60_000).await, 0);
    assert_eq!(t.activity("schedule.set").await.len(), 2);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_own_worker_actions_and_only_the_app() {
    let t = start().await;
    t.install(A).await;
    t.install("dev.test.beta").await;
    let tok = t.app_token(A).await;
    let beta = t.app_token("dev.test.beta").await;

    // Another app's action, a UI action, bad specs.
    for (body, why) in [
        (json!({ "id": "x", "every": 5, "action": "devtestbeta.tick.v1" }), "other app"),
        (json!({ "id": "x", "every": 5, "action": "devtestalpha.show.v1" }), "ui action"),
        (json!({ "id": "x", "action": TICK }), "no spec"),
        (json!({ "id": "x", "every": 5, "cron": "* * * * *", "action": TICK }), "two specs"),
        (json!({ "id": "x", "cron": "61 * * * *", "action": TICK }), "bad cron"),
        (json!({ "id": "bad id!", "every": 5, "action": TICK }), "bad id"),
        (json!({ "id": "x", "every": 5, "action": TICK, "input": [1] }), "input not an object"),
        (json!({ "id": "x", "every": 5, "action": TICK, "tzOffsetMinutes": 5000 }), "tz"),
    ] {
        let (st, r) = t.sched(&tok, "set", body).await;
        assert_eq!(st, 400, "{why}: {r}");
        assert_eq!(r["error"]["code"], "invalid_input", "{why}");
    }
    let (st, r) = t.sched(&tok, "nope", json!({})).await;
    assert_eq!(st, 404, "{r}");

    // The shell (no app token) cannot call capabilities; apps see only their own schedules.
    let (st, _) = t.sched(&t.shell, "list", json!({})).await;
    assert_eq!(st, 403);
    let (st, _) = t.sched(&tok, "set", json!({ "id": "mine", "cron": "*/5 * * * 1-5", "action": TICK })).await;
    assert_eq!(st, 200);
    let (_, l) = t.sched(&beta, "list", json!({})).await;
    assert_eq!(l["schedules"], json!([]));
    let (_, r) = t.sched(&beta, "remove", json!({ "id": "mine" })).await;
    assert_eq!(r["removed"], false, "cannot remove another app's schedule");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rules_apply_and_uninstall_drops_schedules() {
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;
    let (st, r) = t.sched(&tok, "set", json!({ "id": "r", "every": "2h", "action": TICK })).await;
    assert_eq!(st, 200, "{r}");
    let next = r["schedule"]["nextAt"].as_i64().unwrap();

    // A deny rule for any actor blocks the scheduled run; the run is recorded as denied.
    let (st, rule) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "any", "actionPattern": TICK, "decision": "deny" })).await;
    assert_eq!(st, 200, "{rule}");
    assert_eq!(t.host.run_schedules(next).await, 1);
    let runs = t.activity("schedule.run").await;
    assert_eq!(runs[0]["result"], "denied", "{runs:?}");
    let (_, l) = t.sched(&tok, "list", json!({})).await;
    assert_eq!(l["schedules"][0]["lastStatus"], "denied");
    assert_eq!(l["schedules"][0]["nextAt"].as_i64().unwrap(), next + 2 * 3_600_000);

    // Disabled entries keep their place but never fire.
    let (_, r) = t.sched(&tok, "set", json!({ "id": "r", "every": "2h", "action": TICK, "enabled": false })).await;
    assert_eq!(r["schedule"]["nextAt"], Value::Null);
    assert_eq!(r["schedule"]["runs"], 1, "history kept across edits");
    assert_eq!(t.host.run_schedules(next + 10 * 3_600_000).await, 0);

    // Uninstalled app: its schedule is dropped at the next due time instead of running.
    let (_, _) = t.sched(&tok, "set", json!({ "id": "r", "every": 1, "action": TICK })).await;
    let (st, _) = call("DELETE", format!("{}/api/v1/apps/{A}", t.host.url()), &t.shell, None).await;
    assert_eq!(st, 200);
    assert_eq!(t.host.run_schedules(mini_contract::now_ms() + 120_000).await, 1);
    let removed = t.activity("schedule.removed").await;
    assert_eq!(removed.len(), 1, "{removed:?}");
    assert_eq!(t.host.run_schedules(mini_contract::now_ms() + 240_000).await, 0);
    let _ = t.host.stop().await;
}

/// Revoking `schedule` stops what the app set before, not only new asks; allowing it again starts it again, with nothing
/// set up a second time.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_schedule_taken_back_does_not_run_and_runs_again_once_allowed() {
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;
    let (st, r) = t.sched(&tok, "set", json!({ "id": "r", "every": 1, "action": TICK, "label": "Evening reminder", "pauseAfterFailures": 1 })).await;
    assert_eq!(st, 200, "{r}");
    let next = r["schedule"]["nextAt"].as_i64().unwrap();
    assert_eq!(t.host.run_schedules(next).await, 1);
    let (_, grants) = t.get(&format!("/api/v1/grants?app={A}"), &t.shell).await;
    let id = grants.as_array().unwrap().iter().find(|g| g["capability"] == "schedule").unwrap()["id"].as_str().unwrap().to_string();
    let (st, r) = call("DELETE", format!("{}/api/v1/grants/{id}", t.host.url()), &t.shell, None).await;
    assert_eq!(st, 200, "{r}");

    for n in 1..=3 {
        t.host.run_schedules(next + n * 60_000).await;
    }
    let runs = t.activity("schedule.run").await;
    assert_eq!(runs.iter().filter(|r| r["result"] == "ok").count(), 1, "only the run before the revoke: {runs:?}");
    assert_eq!(runs.len(), 1, "a run the person stopped is not news: {runs:?}");
    let (st, e) = t.sched(&tok, "list", json!({})).await;
    assert_eq!((st, e["error"]["code"].as_str()), (403, Some("capability_not_granted")), "{e}");

    let (st, r) = t.post(&format!("/api/v1/apps/{A}/grants"), &t.shell, json!({ "capability": "schedule" })).await;
    assert_eq!(st, 200, "{r}");
    let (_, l) = t.sched(&tok, "list", json!({})).await;
    assert_eq!(l["schedules"][0]["enabled"], true, "not paused for runs the person stopped: {l}");
    t.host.run_schedules(next + 5 * 60_000).await;
    let runs = t.activity("schedule.run").await;
    assert_eq!(runs.iter().filter(|r| r["result"] == "ok").count(), 2, "it runs again: {runs:?}");
    let _ = t.host.stop().await;
}

/// A round every minute that finds nothing to do would write some 3,000 activity rows a day for as long as it is set.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rounds_that_found_nothing_to_do_are_logged_once() {
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;
    let set = |input: Value| json!({ "id": "r", "every": 1, "action": TICK, "input": input });
    let (st, r) = t.sched(&tok, "set", set(json!({ "idle": true }))).await;
    assert_eq!(st, 200, "{r}");
    let next = r["schedule"]["nextAt"].as_i64().unwrap();
    let invokes = |rows: Vec<Value>| rows.into_iter().filter(|r| r["action"] == TICK).count();
    for n in 0..4 {
        assert_eq!(t.host.run_schedules(next + n * 60_000).await, 1);
    }
    assert_eq!(t.activity("schedule.run").await.len(), 1, "one row for the hour");
    assert_eq!(invokes(t.activity("action.invoke").await), 1, "one row for the hour");
    let (_, l) = t.sched(&tok, "list", json!({})).await;
    assert_eq!((&l["schedules"][0]["runs"], &l["schedules"][0]["lastStatus"]), (&json!(4), &json!("ok")), "every round still counts: {l}");

    // A round that did something is written, right after the quiet ones.
    let (st, r) = t.sched(&tok, "set", set(json!({}))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.host.run_schedules(r["schedule"]["nextAt"].as_i64().unwrap()).await, 1);
    assert_eq!(t.activity("schedule.run").await.len(), 2);
    assert_eq!(invokes(t.activity("action.invoke").await), 2);
}
