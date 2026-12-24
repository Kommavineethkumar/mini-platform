//! A schedule outlives the version of the app that made it: after a rollback, or while the app may not use schedules, the
//! entry stays and waits. It never runs, never logs a failure, says why wherever it is listed, and works again by itself
//! once the app has the action (and the permission) again. (Roll back itself: `updates.rs`.) Real host on port 0; the worker is a stub.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

const A: &str = "dev.test.alpha";
const TICK: &str = "devtestalpha.tick.v1";
const REMIND: &str = "devtestalpha.remind.v1";
const MINUTE: i64 = 60_000;

/// Counts the runs of any action.
struct Counting(Arc<AtomicUsize>);

impl WorkerExecutor for Counting {
    fn run(&self, _app: InstalledApp, _action: String, _input: Value, _actor: Actor, _context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Ok(json!({ "ok": true })) })
    }
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    runs: Arc<AtomicUsize>,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let runs = Arc::new(AtomicUsize::new(0));
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).worker(Arc::new(Counting(runs.clone()))).ui_dir(None).build().unwrap().serve().await.unwrap();
    T { dir, host, runs }
}

impl T {
    async fn call(&self, method: &'static str, path: &str, token: &str, body: Value) -> (u16, Value) {
        let (url, token) = (format!("{}/api/v1{path}", self.host.url()), format!("Bearer {token}"));
        tokio::task::spawn_blocking(move || {
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
            let mut r = match method {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                "DELETE" => a.delete(&url).header("Authorization", &token).call(),
                _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body.to_string()),
            }
            .unwrap();
            let text = r.body_mut().read_to_string().unwrap_or_default();
            (r.status().as_u16(), serde_json::from_str(&text).unwrap_or(Value::String(text)))
        })
        .await
        .unwrap()
    }
    async fn sh(&self, method: &'static str, path: &str, body: Value) -> Value {
        let (st, r) = self.call(method, path, &self.host.shell_token, body).await;
        assert_eq!(st, 200, "{method} {path}: {r}");
        r
    }
    /// Install (or update to) `version`, whose worker has the actions `actions`; `schedule` as asked for or not.
    async fn install(&self, version: &str, actions: &[&str], schedule: bool) {
        let act = |id: &&str| json!({ "id": id, "title": "Do it", "input": { "type": "object" }, "sideEffect": "local", "handler": "worker" });
        let caps = if schedule { json!([{ "id": "schedule", "reason": "Run on time" }]) } else { json!([]) };
        let manifest = json!({
            "schema": "mini.app/v1", "id": A, "name": "Habits", "version": version, "publisher": { "id": "test", "name": "Test" }, "icon": "icon.svg",
            "entry": { "ui": "ui/index.html", "worker": "worker.js" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
            "actions": actions.iter().map(act).collect::<Vec<_>>(), "capabilities": caps
        });
        let path = self.dir.path().join(format!("{version}.minipkg"));
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        for (name, body) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html>".into()), ("worker.js", "export default {}".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        let r = self.sh("POST", "/apps/install", json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } })).await;
        if r["status"] == "review" {
            self.sh("POST", "/apps/install/confirm", json!({ "reviewId": r["review"]["id"], "grants": ["schedule"] })).await;
        }
        assert_eq!(self.app().await["version"], version);
    }
    async fn app(&self) -> Value {
        self.sh("GET", "/apps", json!({})).await.as_array().unwrap().iter().find(|a| a["id"] == A).cloned().unwrap()
    }
    /// One op of the app's own `schedule` capability, over HTTP with the app's token.
    async fn sched(&self, op: &str, args: Value) -> (u16, Value) {
        let tok = self.sh("POST", &format!("/apps/{A}/token"), json!({ "instance": "i1" })).await;
        self.call("POST", &format!("/cap/schedule/{op}"), tok["token"].as_str().unwrap(), args).await
    }
    async fn set(&self, extra: Value) -> i64 {
        let mut args = json!({ "id": "remind", "action": REMIND, "label": "Morning reminder", "every": 60 });
        for (k, v) in extra.as_object().unwrap() {
            args[k] = v.clone();
        }
        let (st, r) = self.sched("set", args).await;
        assert_eq!(st, 200, "{r}");
        r["schedule"]["nextAt"].as_i64().unwrap()
    }
    async fn entry(&self) -> Value {
        let (st, l) = self.sched("list", json!({})).await;
        assert_eq!(st, 200, "{l}");
        l["schedules"].as_array().unwrap().iter().find(|s| s["id"] == "remind").cloned().unwrap()
    }
    /// What the activity log says about schedules running or failing.
    async fn said(&self) -> Vec<String> {
        let rows = self.sh("GET", "/activity?limit=200", json!({})).await;
        let rows = rows.as_array().cloned().or_else(|| rows["items"].as_array().cloned()).unwrap();
        rows.iter().filter(|r| r["kind"].as_str().is_some_and(|k| k.starts_with("schedule.") && k != "schedule.set")).map(|r| r["summary"].as_str().unwrap().to_string()).collect()
    }
    fn ran(&self) -> usize {
        self.runs.swap(0, Ordering::SeqCst)
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn back_on_an_earlier_version_a_schedule_of_the_newer_one_waits_and_an_update_brings_it_back() {
    let t = start().await;
    t.install("0.1.0", &[TICK], true).await;
    t.install("0.2.0", &[TICK, REMIND], true).await;
    let mut due = t.set(json!({ "pauseAfterFailures": 2 })).await;
    t.host.run_schedules(due).await;
    assert_eq!(t.ran(), 1);
    assert_eq!(t.host.background().glance().routines, 1);
    let said = t.said().await;

    t.install("0.1.0", &[TICK], true).await;
    for _ in 0..3 {
        due += 60 * MINUTE;
        t.host.run_schedules(due).await;
    }
    assert_eq!(t.ran(), 0, "the version here has no such action");
    assert_eq!(t.said().await, said, "waiting is not a failure, and is not repeated every day");

    // It is kept, on, and says why it does nothing.
    let e = t.entry().await;
    assert_eq!((e["enabled"].clone(), e["nextAt"].clone(), e["lastStatus"].clone()), (json!(true), Value::Null, json!("ok")), "{e}");
    assert_eq!(e["onHold"], json!({ "reason": "not_in_this_version", "text": "This version of Habits does not have it. It starts again when Habits is updated." }));
    assert_eq!(t.host.background().glance().routines, 0, "it is not counted as work going on");
    let (st, r) = t.sched("run", json!({ "id": "remind" })).await;
    assert_eq!((st, r["error"]["code"].clone()), (409, json!("conflict")), "{r}");
    assert!(r["error"]["message"].as_str().unwrap().starts_with("This version of Habits does not have it."), "{r}");

    t.install("0.3.0", &[TICK, REMIND], true).await;
    let e = t.entry().await;
    assert_eq!(e.get("onHold"), None, "{e}");
    let next = e["nextAt"].as_i64().expect("it has a next time again");
    assert_eq!(t.ran(), 0);
    t.host.run_schedules(next).await;
    assert_eq!(t.ran(), 1, "the update made it work again, with nothing set again");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_schedule_the_person_no_longer_allows_waits_until_it_is_allowed_again() {
    let t = start().await;
    t.install("0.2.0", &[TICK, REMIND], true).await;
    let due = t.set(json!({})).await;
    let grants = t.sh("GET", &format!("/grants?app={A}"), json!({})).await;
    let grant = grants.as_array().unwrap().iter().find(|g| g["capability"] == "schedule").unwrap()["id"].as_str().unwrap().to_string();
    t.sh("DELETE", &format!("/grants/{grant}"), json!({})).await;

    t.host.run_schedules(due).await;
    assert_eq!((t.ran(), t.said().await), (0, Vec::<String>::new()));
    assert_eq!(t.host.background().glance().routines, 0);

    // A new version that is allowed schedules: the entry is still there and runs.
    t.install("0.3.0", &[TICK, REMIND], true).await;
    let e = t.entry().await;
    assert_eq!(e.get("onHold"), None, "{e}");
    t.host.run_schedules(e["nextAt"].as_i64().unwrap()).await;
    assert_eq!(t.ran(), 1);
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_version_that_no_longer_asks_for_schedules_runs_none_even_when_it_kept_the_action() {
    let t = start().await;
    t.install("0.2.0", &[TICK, REMIND], true).await;
    let due = t.set(json!({})).await;
    t.install("0.3.0", &[TICK, REMIND], false).await;
    t.host.run_schedules(due).await;
    assert_eq!((t.ran(), t.said().await), (0, Vec::<String>::new()));
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_that_is_turned_off_runs_no_schedule_and_does_not_fail_at_it() {
    let t = start().await;
    t.install("0.2.0", &[TICK, REMIND], true).await;
    let due = t.set(json!({})).await;
    t.sh("POST", &format!("/apps/{A}/disable"), json!({})).await;
    t.host.run_schedules(due).await;
    assert_eq!((t.ran(), t.said().await), (0, Vec::<String>::new()));
    t.sh("POST", &format!("/apps/{A}/enable"), json!({})).await;
    t.host.run_schedules(t.entry().await["nextAt"].as_i64().unwrap()).await;
    assert_eq!(t.ran(), 1);
    t.host.stop().await.unwrap();
}

/// A durable schedule keeps a queue of what came due: back on an earlier version it drops quietly what it could not run.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_durable_schedule_waits_quietly_too() {
    let t = start().await;
    t.install("0.1.0", &[TICK], true).await;
    t.install("0.2.0", &[TICK, REMIND], true).await;
    let mut due = t.set(json!({ "missed": "once" })).await;
    t.install("0.1.0", &[TICK], true).await;
    for _ in 0..3 {
        t.host.run_schedules(due).await;
        due += 60 * MINUTE;
    }
    assert_eq!((t.ran(), t.said().await), (0, Vec::<String>::new()));
    let e = t.entry().await;
    assert_eq!((e["onHold"]["reason"].clone(), e.get("queued")), (json!("not_in_this_version"), None), "{e}");
    t.host.stop().await.unwrap();
}
