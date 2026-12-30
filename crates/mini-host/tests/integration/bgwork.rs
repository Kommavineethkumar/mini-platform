//! Services and background work (AK11): consent, `startup` once per launch, overlap skipped, the Running page's last and next
//! run, the event allowlist at install, own-app events, budgets that pause with a reason, and the global pause.
//! Real host on port 0; a stub worker records every run and can report big costs.

use mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, Context, HostEnv, InstalledApp, MiniResult, RunStats, SideEffect, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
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

type Log = Arc<Mutex<Vec<(String, String, Value)>>>;

/// Records `(app, action, input)` of every run. `*.slow.v1` takes 2.5 s; `*.hot.v1` reports a run that used 5 s of processor time.
struct W {
    log: Log,
}

impl WorkerExecutor for W {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let f = self.run_measured(app, action, input, actor, context, task, env);
        Box::pin(async move { f.await.map(|(v, _)| v) })
    }
    fn run_measured(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<(Value, RunStats)>> {
        let log = self.log.clone();
        Box::pin(async move {
            log.lock().unwrap().push((app.id.clone(), action.clone(), input.clone()));
            // `*.ask.v1` calls the action its input names and answers with what came back.
            if action.contains(".ask.") {
                let req = serde_json::from_value(json!({ "action": input["call"], "input": {}, "context": context })).unwrap();
                let res = env.invoke(actor, req).await?;
                log.lock().unwrap().push((app.id, "answer".into(), serde_json::to_value(res).unwrap()));
                return Ok((json!({ "ok": true }), RunStats { cpu_micros: 2_000, heap_bytes: 4096 }));
            }
            // Through the checked capability path, so the claim that narrows a background run is really in force.
            env.cap(actor, app.id, context, "storage.kv".into(), "set".into(), json!({ "key": "last", "value": action })).await?;
            if action.contains(".slow.") {
                tokio::time::sleep(Duration::from_millis(2500)).await;
            }
            let stats = if action.contains(".hot.") { RunStats { cpu_micros: 5_000_000, heap_bytes: 1024 } } else { RunStats { cpu_micros: 2_000, heap_bytes: 4096 } };
            Ok((json!({ "ok": true }), stats))
        })
    }
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    dir: PathBuf,
    log: Log,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let log: Log = Default::default();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .capability(Arc::new(StubKv))
        .worker(Arc::new(W { log: log.clone() }))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let shell = host.shell_token.clone();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    T { _dir: dir, host, shell, dir: pkgs, log }
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            _ => a
                .post(&url)
                .header("Authorization", &token)
                .header("Content-Type", "application/json")
                .send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap())
                .unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

fn prefix(id: &str) -> String {
    id.replace('.', "")
}

fn pkg_by(dir: &Path, id: &str, publisher: &str, triggers: Value) -> PathBuf {
    let p = prefix(id);
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": format!("Service {id}"), "version": "1.0.0",
        "publisher": {"id": publisher, "name": "Test"}, "icon": "icon.svg",
        "entry": {"worker": "worker.js"},
        "actions": [
            {"id": format!("{p}.run.v1"), "title": "Run", "sideEffect": "local", "handler": "worker"},
            {"id": format!("{p}.slow.v1"), "title": "Slow", "sideEffect": "local", "handler": "worker"},
            {"id": format!("{p}.hot.v1"), "title": "Hot", "sideEffect": "local", "handler": "worker"}
        ],
        "capabilities": [{"id": "storage.kv", "reason": "Remember the last run"}],
        "background": { "triggers": triggers }
    });
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (path, c) in [("manifest.json", manifest.to_string()), ("worker.js", "export default {}".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(path, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

impl T {
    async fn get(&self, p: &str) -> (u16, Value) {
        call("GET", format!("{}{p}", self.host.url()), &self.shell, None).await
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host.url()), tok, Some(body)).await
    }
    /// Install (the review is always shown for a package that works in the background); returns the review.
    async fn install(&self, id: &str, triggers: Value) -> (u16, Value) {
        self.install_by(id, "test", triggers).await
    }
    async fn install_by(&self, id: &str, publisher: &str, triggers: Value) -> (u16, Value) {
        let file = pkg_by(&self.dir, id, publisher, triggers);
        let (st, r) = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": file }, "scope": { "kind": "user" } })).await;
        if st != 200 {
            return (st, r);
        }
        assert_eq!(r["status"], "review", "{r}");
        let review = r["review"].clone();
        let (st, c) = self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": review["id"], "grants": ["storage.kv"] })).await;
        assert_eq!(st, 200, "{c}");
        (200, review)
    }
    async fn row(&self, id: &str) -> Value {
        let (st, r) = self.get("/api/v1/running").await;
        assert_eq!(st, 200, "{r}");
        r["items"].as_array().unwrap().iter().find(|i| i["appId"] == id).cloned().unwrap_or_else(|| panic!("no row for {id}: {r}"))
    }
    async fn act(&self, id: &str, what: &str, body: Value) -> (u16, Value) {
        self.post(&format!("/api/v1/running/{id}/{what}"), &self.shell, body).await
    }
    async fn activity(&self, kind: &str) -> Vec<Value> {
        let (st, r) = self.get("/api/v1/activity?limit=200").await;
        assert_eq!(st, 200, "{r}");
        let rows = r.as_array().cloned().or_else(|| r["items"].as_array().cloned()).unwrap_or_default();
        rows.into_iter().filter(|a| a["kind"] == kind).collect()
    }
    fn runs_of(&self, app: &str) -> Vec<(String, Value)> {
        self.log.lock().unwrap().iter().filter(|(a, _, _)| a == app).map(|(_, act, i)| (act.clone(), i.clone())).collect()
    }
    async fn wait_runs(&self, app: &str, n: usize) {
        for _ in 0..100 {
            if self.runs_of(app).len() >= n {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("{app}: expected {n} runs, got {:?}", self.runs_of(app));
    }
    async fn wait_idle(&self, id: &str) {
        for _ in 0..100 {
            if self.row(id).await["state"] != "running" {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("{id} never finished");
    }
}

const A: &str = "dev.test.alpha";
const B: &str = "dev.test.beta";

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_third_party_service_is_inert_until_enabled_and_startup_fires_once() {
    let t = start().await;
    let run = format!("{}.run.v1", prefix(A));
    let (_, review) = t.install(A, json!([{ "id": "boot", "on": "startup", "action": run }, { "id": "hourly", "on": "interval", "everySec": 3600, "action": run }])).await;
    let lines: Vec<String> = review["background"]["lines"].as_array().unwrap().iter().map(|l| l.as_str().unwrap().to_string()).collect();
    assert!(lines.iter().any(|l| l.contains("Does nothing until you turn it on")), "{lines:?}");
    assert!(lines.iter().any(|l| l.contains("each time Mini starts")), "{lines:?}");
    assert_eq!(review["background"]["needsEnable"], true);

    // Installed, not enabled: it is listed as off, and nothing runs, however long we wait or however late the clock is.
    let row = t.row(A).await;
    assert_eq!((row["state"].as_str(), row["enabled"].clone(), row["firstParty"].clone()), (Some("off"), json!(false), json!(false)), "{row}");
    assert_eq!(t.host.run_background(mini_contract::now_ms() + 10 * 3_600_000).await, 0);
    tokio::time::sleep(Duration::from_millis(1200)).await;
    assert!(t.runs_of(A).is_empty(), "inert until enabled");
    assert!(t.activity("background.run").await.is_empty());

    // Enable: `startup` fires once, right away, as the app; the page shows the last run and the next one.
    let (st, r) = t.act(A, "enable", json!({})).await;
    assert_eq!(st, 200, "{r}");
    t.wait_runs(A, 1).await;
    t.wait_idle(A).await;
    let runs = t.runs_of(A);
    assert_eq!(runs.len(), 1, "{runs:?}");
    assert_eq!(runs[0].0, run);
    let row = t.row(A).await;
    assert_eq!(row["state"], "enabled", "{row}");
    assert_eq!(row["lastStatus"], "ok");
    assert_eq!(row["lastTrigger"], "boot");
    let last = row["lastAt"].as_i64().unwrap();
    assert!((mini_contract::now_ms() - last).abs() < 30_000);
    let next = row["nextAt"].as_i64().unwrap();
    assert!(next > mini_contract::now_ms() + 3_000_000 && next <= mini_contract::now_ms() + 3_600_000 + 5_000, "next run is about an hour away: {next}");
    let hourly = row["triggers"].as_array().unwrap().iter().find(|x| x["id"] == "hourly").unwrap().clone();
    assert_eq!(hourly["describe"], "Every 1 hour");
    assert_eq!(row["usage"]["limits"]["timeMs"], 30_000);
    assert_eq!(row["usage"]["cpuLastMs"], 2.0);
    assert_eq!(t.activity("background.run").await.len(), 1);

    // Another tick, a disable and an enable: startup does not fire again in this launch.
    assert_eq!(t.host.run_background(mini_contract::now_ms() + 1000).await, 0);
    let (st, r) = t.act(A, "disable", json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["state"], "off");
    assert_eq!(t.host.run_background(mini_contract::now_ms() + 10 * 3_600_000).await, 0, "off means off");
    t.act(A, "enable", json!({})).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(t.runs_of(A).len(), 1, "startup fires once per launch");

    // The hourly trigger runs when it is due, and the next run moves on.
    assert_eq!(t.host.run_background(next + 1000).await, 1);
    assert_eq!(t.runs_of(A).len(), 2);
    let row = t.row(A).await;
    assert_eq!(row["lastTrigger"], "hourly");
    assert!(row["nextAt"].as_i64().unwrap() >= next + 3_600_000, "moved on: {row}");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn overlapping_runs_of_a_trigger_are_skipped() {
    let t = start().await;
    let slow = format!("{}.slow.v1", prefix(A));
    t.install(A, json!([{ "id": "iv", "on": "interval", "everySec": 60, "action": slow }])).await;
    t.act(A, "enable", json!({})).await;
    let now = mini_contract::now_ms();
    let (first, second) = tokio::join!(t.host.run_background(now + 61_000), async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        t.host.run_background(now + 122_000).await
    });
    assert_eq!((first, second), (1, 0), "the second turn finds the first run still going");
    assert_eq!(t.runs_of(A).len(), 1);
    let skipped = t.activity("background.skipped").await;
    assert_eq!(skipped.len(), 1, "{skipped:?}");
    assert_eq!(skipped[0]["detail"]["reason"], "overlap");
    assert_eq!(t.row(A).await["skipped"], 1);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_event_outside_the_allowlist_fails_the_install() {
    let t = start().await;
    let run = format!("{}.run.v1", prefix(A));
    for on in ["event:request.created", "event:apps.changed", "event:vault.unlocked"] {
        let (st, r) = t.install(A, json!([{ "id": "x", "on": on, "action": run }])).await;
        assert_eq!(st, 400, "{on}: {r}");
        let msg = r["error"]["message"].as_str().unwrap();
        assert!(msg.contains("background.triggers[0]") && msg.contains("not an event third-party code may listen to"), "{msg}");
    }
    let (_, apps) = t.get("/api/v1/apps").await;
    assert!(!apps.to_string().contains(A), "nothing was installed");
    let (st, review) = t.install(A, json!([{ "id": "x", "on": "event:session.unlocked", "action": run }])).await;
    assert_eq!(st, 200);
    assert!(review["background"]["lines"].to_string().contains("unlock"), "{review}");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn app_events_wake_their_own_app_only() {
    let t = start().await;
    for id in [A, B] {
        let run = format!("{}.run.v1", prefix(id));
        t.install(id, json!([{ "id": "ping", "on": "event:app.event", "action": run }])).await;
        t.act(id, "enable", json!({})).await;
    }
    // A pane view's token, minted with the body the shell's AppFrame sends (`{id, instance}`, no surface).
    let (_, r) = t.post(&format!("/api/v1/apps/{A}/token"), &t.shell, json!({ "id": "main", "instance": "i1" })).await;
    let tok = r["token"].as_str().unwrap().to_string();
    let (st, r) = t.post("/api/v1/app-events", &tok, json!({ "name": "ping", "data": { "n": 3 } })).await;
    assert_eq!(st, 200, "{r}");
    t.wait_runs(A, 1).await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    let runs = t.runs_of(A);
    assert_eq!(runs.len(), 1, "{runs:?}");
    assert_eq!(runs[0].1["event"]["type"], "app.event");
    assert_eq!(runs[0].1["event"]["payload"]["name"], "ping");
    assert_eq!(runs[0].1["event"]["payload"]["data"]["n"], 3);
    assert!(t.runs_of(B).is_empty(), "the other app never sees it");
    // The shell is not an app; a bad name is refused.
    let (st, _) = t.post("/api/v1/app-events", &t.shell, json!({ "name": "ping" })).await;
    assert_eq!(st, 403);
    let (st, _) = t.post("/api/v1/app-events", &tok, json!({ "name": "no spaces" })).await;
    assert_eq!(st, 400);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn going_over_budget_slows_down_then_pauses_with_a_reason_until_resumed() {
    let t = start().await;
    let hot = format!("{}.hot.v1", prefix(A));
    t.install(A, json!([{ "id": "iv", "on": "interval", "everySec": 60, "action": hot }])).await;
    t.act(A, "enable", json!({})).await;
    let now = mini_contract::now_ms();

    // First overrun: slowed down, and the next scheduled turn is skipped.
    assert_eq!(t.host.run_background(now + 61_000).await, 1);
    let row = t.row(A).await;
    assert_eq!(row["usage"]["throttled"], true, "{row}");
    assert_eq!(row["usage"]["overruns"], 1);
    assert!(row["usage"]["overrunReason"].as_str().unwrap().contains("processor time"), "{row}");
    assert_eq!(row["state"], "enabled");
    assert_eq!(t.host.run_background(now + 125_000).await, 0, "slowed down");

    // Run now (the person trying again) does not wait for the slow-down; the third overrun in a row pauses.
    for n in 2..=3 {
        let (st, r) = t.act(A, "run", json!({ "wait": true })).await;
        assert_eq!(st, 200, "{r}");
        assert_eq!(r["started"], true, "{r}");
        assert_eq!(r["row"]["usage"]["overruns"], n, "{r}");
    }
    let row = t.row(A).await;
    assert_eq!(row["state"], "paused", "{row}");
    assert_eq!(row["pausedBy"], "budget");
    assert_eq!(row["pausedReason"], "Paused: used too much");
    assert!(row["pausedDetail"].as_str().unwrap().contains("processor time"), "{row}");
    assert_eq!(t.activity("background.paused").await.len(), 1);
    let runs = t.runs_of(A).len();
    assert_eq!(runs, 3);
    assert_eq!(t.host.run_background(now + 10 * 3_600_000).await, 0, "paused work does not run");

    // Resume clears the count and the slow-down.
    let (st, r) = t.act(A, "resume", json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["state"].as_str(), r["usage"]["overruns"].clone(), r["usage"]["throttled"].clone()), (Some("enabled"), json!(0), json!(false)), "{r}");
    let _ = t.host.stop().await;
}

/// Run now is how the person tries paused work again. Whatever makes the host look at its background work meanwhile must not end it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_run_the_person_starts_on_paused_work_goes_on_to_its_end() {
    let t = start().await;
    let slow = format!("{}.slow.v1", prefix(A));
    t.install(A, json!([{ "id": "iv", "on": "interval", "everySec": 60, "action": slow }])).await;
    t.act(A, "enable", json!({})).await;
    t.act(A, "pause", json!({})).await;
    let ((_, r), _) = tokio::join!(t.act(A, "run", json!({ "wait": true })), async {
        tokio::time::sleep(Duration::from_millis(500)).await;
        t.host.run_background(mini_contract::now_ms()).await
    });
    assert_eq!((r["finished"].as_bool(), t.row(A).await["lastStatus"].as_str()), (Some(true), Some("ok")), "{r}");
    // Pause, pressed while it runs, does end it.
    let ((_, _), _) = tokio::join!(t.act(A, "run", json!({ "wait": true })), async {
        tokio::time::sleep(Duration::from_millis(500)).await;
        t.act(A, "pause", json!({})).await
    });
    assert_eq!(t.activity("background.run").await.len(), 1, "the second run was ended");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_person_can_pause_and_global_pause_stops_every_turn() {
    let t = start().await;
    let run = format!("{}.run.v1", prefix(A));
    t.install(A, json!([{ "id": "iv", "on": "interval", "everySec": 60, "action": run }])).await;
    t.act(A, "enable", json!({})).await;
    let now = mini_contract::now_ms();

    let (st, r) = t.act(A, "pause", json!({})).await;
    assert_eq!((st, r["state"].as_str(), r["pausedBy"].as_str()), (200, Some("paused"), Some("person")), "{r}");
    assert_eq!(t.host.run_background(now + 61_000).await, 0);
    t.act(A, "resume", json!({})).await;
    let now = mini_contract::now_ms(); // the clock starts again at resume
    assert_eq!(t.host.run_background(now + 61_000).await, 1);

    // "Pause background work": nothing runs and nothing queues; the page says why.
    t.host.background().pause(30).await;
    let row = t.row(A).await;
    assert_eq!((row["state"].as_str(), row["stateText"].as_str()), (Some("paused"), Some("All background work is paused")), "{row}");
    assert_eq!(t.host.run_background(now + 200_000).await, 0);
    let (_, list) = t.get("/api/v1/running").await;
    assert!(list["pausedUntil"].as_i64().unwrap() > now);
    t.host.background().resume();
    // The host's own loop also notices the resume; let it settle, then work from the real clock so the two cannot disagree.
    tokio::time::sleep(Duration::from_millis(400)).await;
    let now = mini_contract::now_ms();
    assert_eq!(t.host.run_background(now).await, 0, "no catch-up for the turns that were missed: the clock starts again");
    assert_eq!(t.host.run_background(now + 62_000).await, 1);
    assert_eq!(t.runs_of(A).len(), 2);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_package_that_calls_itself_mini_is_still_third_party_and_needs_enabling() {
    let t = start().await;
    let run = format!("{}.run.v1", prefix(A));
    // Who is first party comes from where the package was installed from, never from what it says about itself.
    let (st, review) = t.install_by(A, "mini", json!([{ "id": "boot", "on": "startup", "action": run }])).await;
    assert_eq!(st, 200, "{review}");
    assert_eq!(review["background"]["firstParty"], false, "{review}");
    assert_eq!(review["background"]["needsEnable"], true);
    assert!(review["background"]["lines"].to_string().contains("Does nothing until you turn it on"), "{review}");
    let row = t.row(A).await;
    assert_eq!((row["firstParty"].clone(), row["state"].as_str(), row["enabled"].clone()), (json!(false), Some("off"), json!(false)), "{row}");
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert!(t.runs_of(A).is_empty(), "inert until enabled, whatever the publisher says");
    // The reserved namespace is refused outright, so it never gets as far as running.
    let (st, r) = t.install_by(B, "dev.mini.core", json!([{ "id": "boot", "on": "startup", "action": format!("{}.run.v1", prefix(B)) }])).await;
    assert_ne!(st, 200, "{r}");
    assert!(t.runs_of(B).is_empty());
    let _ = t.host.stop().await;
}

/// A background run is held to its own list, and Notes needs its own storage to answer: reading works, changing does not.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_background_run_reads_another_app_with_that_apps_own_permissions_and_changes_nothing_there() {
    let t = start().await;
    let install = |file: PathBuf, grants: Value| {
        let t = &t;
        async move {
            let (st, r) = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": file }, "scope": { "kind": "user" } })).await;
            assert_eq!(st, 200, "{r}");
            if r["status"] != "review" {
                return String::new();
            }
            let lines = r["review"]["background"]["lines"].to_string();
            let (st, c) = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
            assert_eq!(st, 200, "{c}");
            lines
        }
    };
    let base = |id: &str, actions: Value, caps: Value| {
        json!({ "schema": "mini.app/v1", "id": id, "name": id, "version": "1.0.0", "publisher": { "id": "test", "name": "Test" }, "icon": "icon.svg",
                "entry": { "worker": "worker.js" }, "actions": actions, "capabilities": caps })
    };
    let pack = |id: &str, manifest: Value| {
        let out = t.dir.join(format!("{id}.minipkg"));
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
        for (path, c) in [("manifest.json", manifest.to_string()), ("worker.js", "export default {}".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
            zip.start_file(path, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(c.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        out
    };
    let notes = base(
        "dev.test.notes",
        json!([{ "id": "tnotes.list.v1", "title": "List", "sideEffect": "none", "handler": "worker" }, { "id": "tnotes.change.v1", "title": "Change", "sideEffect": "local", "handler": "worker" }]),
        json!([{ "id": "storage.kv", "reason": "Keep the notes" }]),
    );
    install(pack("dev.test.notes", notes), json!(["storage.kv"])).await;

    let mut asker = base(
        "dev.test.asker",
        json!([{ "id": "tasker.ask.v1", "title": "Ask", "sideEffect": "local", "handler": "worker" }]),
        json!([{ "id": "actions.invoke", "reason": "Read notes", "actions": ["tnotes.list.v1", "tnotes.change.v1"] }]),
    );
    let trigger = |id: &str, call: &str| json!({ "id": id, "on": "interval", "everySec": 3600, "action": "tasker.ask.v1", "input": { "call": call } });
    asker["background"] = json!({ "triggers": [trigger("read", "tnotes.list.v1"), trigger("change", "tnotes.change.v1")], "capabilities": ["actions.invoke"] });
    let lines = install(pack("dev.test.asker", asker), json!(["actions.invoke"])).await;
    assert!(lines.contains("May read from other apps while it works in the background"), "{lines}");
    assert_eq!(t.act("dev.test.asker", "enable", json!({})).await.0, 200);

    let answer = |t: &T| t.runs_of("dev.test.asker").into_iter().rev().find(|(a, _)| a == "answer").map(|(_, v)| v);
    let (st, r) = t.act("dev.test.asker", "run", json!({ "trigger": "read", "wait": true })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(answer(&t).expect("an answer")["status"], "ok", "Notes read its own storage for a background run");

    let before = t.runs_of("dev.test.asker").len();
    let (_, r) = t.act("dev.test.asker", "run", json!({ "trigger": "change", "wait": true })).await;
    let row = t.row("dev.test.asker").await;
    let after = t.runs_of("dev.test.asker");
    assert_eq!(after.len(), before + 1, "no answer came back: {r} {after:?}");
    assert_eq!(row["lastStatus"], "error", "{row}");
    assert!(row["lastError"].as_str().unwrap_or_default().contains("storage.kv"), "a change keeps the background run's own list: {row}");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_daily_time_can_be_moved_by_the_person_or_the_app_itself_and_a_new_version_wins() {
    let t = start().await;
    let run = format!("{}.run.v1", prefix(A));
    let triggers = |at: &str| json!([{ "id": "day", "on": "schedule", "action": run, "schedule": { "daily": at, "days": [1, 2, 3, 4, 5] } }, { "id": "often", "on": "interval", "everySec": 3600, "action": run }]);
    t.install(A, triggers("08:30")).await;
    t.act(A, "enable", json!({})).await;
    let day = |row: Value| row["triggers"].as_array().unwrap().iter().find(|x| x["id"] == "day").cloned().unwrap();
    let before = day(t.row(A).await);

    let tok = t.post(&format!("/api/v1/apps/{A}/token"), &t.shell, json!({})).await.1["token"].as_str().unwrap().to_string();
    let path = format!("/api/v1/running/{A}/time");
    let (st, r) = t.post(&path, &tok, json!({ "trigger": "day", "at": "9:05" })).await;
    assert_eq!((st, &r["at"], &r["was"]), (200, &json!("09:05"), &json!("08:30")), "{r}");
    let after = day(t.row(A).await);
    assert!(after["describe"].as_str().unwrap().contains("09:05"), "{after}");
    let moved = after["nextAt"].as_i64().unwrap() - before["nextAt"].as_i64().unwrap();
    assert!(moved.rem_euclid(86_400_000) == 35 * 60_000, "35 minutes later on one of its days: {before} {after}");

    // Only a time of day, only its own work.
    assert_eq!(t.post(&path, &tok, json!({ "trigger": "often", "at": "09:05" })).await.0, 400);
    assert_eq!(t.post(&path, &tok, json!({ "trigger": "day", "at": "25:00" })).await.0, 400);
    assert_eq!(t.post(&path, &tok, json!({ "trigger": "nope", "at": "09:05" })).await.0, 404);
    t.install("dev.test.beta", json!([{ "id": "day", "on": "schedule", "action": format!("{}.run.v1", prefix("dev.test.beta")), "schedule": { "daily": "08:30" } }])).await;
    assert_eq!(t.post("/api/v1/running/dev.test.beta/time", &tok, json!({ "trigger": "day", "at": "09:05" })).await.0, 403);

    // The person puts it back; then moves it, and a version that names another time takes over.
    assert_eq!(t.post(&path, &t.shell, json!({ "trigger": "day", "at": null })).await.0, 200);
    assert_eq!(day(t.row(A).await)["describe"], before["describe"]);
    t.post(&path, &t.shell, json!({ "trigger": "day", "at": "10:00" })).await;
    t.install(A, triggers("07:15")).await;
    let row = t.row(A).await;
    assert!(day(row.clone())["describe"].as_str().unwrap().contains("07:15"));
    assert_eq!((row["enabled"].clone(), row["state"].as_str()), (json!(true), Some("enabled")), "a new version stays on: {row}");
    let _ = t.host.stop().await;
}
