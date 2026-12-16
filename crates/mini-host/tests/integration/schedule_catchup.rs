//! Missed-schedule catch-up: a window that passed while Mini was closed or the Mac slept runs once (if the entry catches up and
//! the window is at most 18 hours old) or is skipped, and the entry moves on past `now`. Real host on port 0; time is moved by
//! handing `run_schedules` a later `now`.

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
            Ok(json!({ "count": runs.len() }))
        })
    }
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    dir: PathBuf,
    /// Shared with a second host on the same profile, so its data opens again.
    keys: mini_seal::osstore::MemoryKeyStore,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let keys = mini_seal::osstore::MemoryKeyStore::new();
    let host = HostBuilder::new(dir.path().join("profile")).os_keystore(keys.clone())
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
    T { _dir: dir, host, shell, dir: pkgs, keys }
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
const HOUR: i64 = 3_600_000;
const MINUTE: i64 = 60_000;

impl T {
    /// Sets a schedule; returns (nextAt, the schedule JSON).
    async fn set(&self, tok: &str, body: Value) -> (i64, Value) {
        let (st, r) = self.sched(tok, "set", body).await;
        assert_eq!(st, 200, "{r}");
        (r["schedule"]["nextAt"].as_i64().unwrap(), r["schedule"].clone())
    }
    async fn entry(&self, tok: &str, id: &str) -> Value {
        let (_, l) = self.sched(tok, "list", json!({})).await;
        l["schedules"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap_or_else(|| panic!("no {id} in {l}")).clone()
    }
    async fn runs_of(&self, id: &str) -> usize {
        self.activity("schedule.run").await.iter().filter(|a| a["detail"]["schedule"] == id).count()
    }
    async fn missed_of(&self, id: &str) -> usize {
        self.activity("schedule.missed").await.iter().filter(|a| a["detail"]["schedule"] == id).count()
    }
}

async fn ready() -> (T, String) {
    let t = start().await;
    t.install(A).await;
    let tok = t.app_token(A).await;
    (t, tok)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_on_time_tick_fires_even_a_little_late() {
    let (t, tok) = ready().await;
    let (next, _) = t.set(&tok, json!({ "id": "r1", "every": 1, "action": TICK })).await;
    // Exactly on time, and the usual jitter of a busy machine (well under two minutes), both fire without any catch-up.
    assert_eq!(t.host.run_schedules(next + 1_500).await, 1);
    assert_eq!(t.runs_of("r1").await, 1);
    let e = t.entry(&tok, "r1").await;
    assert_eq!(e["nextAt"].as_i64().unwrap(), next + MINUTE);
    assert_eq!(t.host.run_schedules(next + MINUTE + 90_000).await, 1, "90 s late is jitter, not a missed window");
    assert_eq!(t.missed_of("r1").await, 0);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_missed_daily_window_runs_once_and_moves_past_now() {
    let (t, tok) = ready().await;
    let (next, s) = t.set(&tok, json!({ "id": "brief", "daily": "08:30", "tzOffsetMinutes": 0, "action": TICK })).await;
    assert!(s.get("catchUp").is_none(), "no explicit setting is stored: the default applies");
    // Mini was closed through the morning: it opens five hours after the window.
    let now = next + 5 * HOUR;
    assert_eq!(t.host.run_schedules(now).await, 1, "catches up once");
    assert_eq!(t.runs_of("brief").await, 1);
    let after = t.entry(&tok, "brief").await["nextAt"].as_i64().unwrap();
    assert!(after > now, "next run is in the future: {after} vs {now}");
    assert_eq!(after, next + 24 * HOUR, "tomorrow's window");
    // Another tick in the same minute (the start-up tick and the first minute tick) does not run it again.
    assert_eq!(t.host.run_schedules(now + 2_000).await, 0);
    assert_eq!(t.runs_of("brief").await, 1);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_missed_short_interval_is_skipped_and_moves_on() {
    let (t, tok) = ready().await;
    let (next, _) = t.set(&tok, json!({ "id": "poll", "every": 5, "action": TICK })).await;
    // Under an hour: back on schedule within minutes, so nothing is replayed after a three-hour sleep.
    let now = next + 3 * HOUR;
    assert_eq!(t.host.run_schedules(now).await, 0);
    assert_eq!(t.runs_of("poll").await, 0);
    assert_eq!(t.missed_of("poll").await, 1, "the skip is written to the activity log");
    let after = t.entry(&tok, "poll").await["nextAt"].as_i64().unwrap();
    assert!(after > now && after <= now + 5 * MINUTE, "{after} vs {now}");
    // ...and it runs normally again at its new time.
    assert_eq!(t.host.run_schedules(after).await, 1);
    // An hourly routine does catch up by default.
    let (next, _) = t.set(&tok, json!({ "id": "hourly", "every": 60, "action": TICK })).await;
    assert_eq!(t.host.run_schedules(next + 3 * HOUR).await, 1);
    assert_eq!(t.runs_of("hourly").await, 1);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_daily_window_older_than_18_hours_is_skipped() {
    let (t, tok) = ready().await;
    let (next, _) = t.set(&tok, json!({ "id": "brief", "daily": "08:30", "tzOffsetMinutes": 0, "action": TICK })).await;
    let now = next + 19 * HOUR;
    assert_eq!(t.host.run_schedules(now).await, 0, "yesterday's brief is no use any more");
    assert_eq!((t.runs_of("brief").await, t.missed_of("brief").await), (0, 1));
    let after = t.entry(&tok, "brief").await["nextAt"].as_i64().unwrap();
    assert!(after > now, "{after} vs {now}");
    // exactly at the limit still counts
    let (next, _) = t.set(&tok, json!({ "id": "edge", "daily": "08:30", "tzOffsetMinutes": 0, "action": TICK })).await;
    assert_eq!(t.host.run_schedules(next + 18 * HOUR).await, 1);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn catch_up_true_and_false_override_the_default_and_survive_an_update() {
    let (t, tok) = ready().await;
    // An every-5-minutes routine that asks to catch up does so, once.
    let (next, s) = t.set(&tok, json!({ "id": "on", "every": 5, "catchUp": true, "action": TICK })).await;
    assert_eq!(s["catchUp"], true);
    assert_eq!(t.host.run_schedules(next + 2 * HOUR).await, 1);
    assert_eq!((t.runs_of("on").await, t.missed_of("on").await), (1, 0));
    let (st, r) = t.sched(&tok, "remove", json!({ "id": "on" })).await;
    assert_eq!(st, 200, "{r}");
    // A daily routine that opts out is skipped.
    let (next, s) = t.set(&tok, json!({ "id": "off", "daily": "08:30", "tzOffsetMinutes": 0, "catchUp": false, "action": TICK })).await;
    assert_eq!(s["catchUp"], false);
    assert_eq!(t.host.run_schedules(next + 2 * HOUR).await, 0);
    assert_eq!((t.runs_of("off").await, t.missed_of("off").await), (0, 1));
    // Setting again without `catchUp` keeps the choice; sending the other value changes it.
    let (_, s) = t.set(&tok, json!({ "id": "off", "daily": "09:00", "tzOffsetMinutes": 0, "action": TICK })).await;
    assert_eq!(s["catchUp"], false, "kept");
    let (_, s) = t.set(&tok, json!({ "id": "off", "daily": "09:00", "tzOffsetMinutes": 0, "catchUp": true, "action": TICK })).await;
    assert_eq!(s["catchUp"], true);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn opening_mini_catches_up_a_missed_window_at_once() {
    let (t, tok) = ready().await;
    let (_, s) = t.set(&tok, json!({ "id": "brief", "daily": "08:30", "tzOffsetMinutes": 0, "action": TICK })).await;
    // Mini was closed: the stored time is five hours in the past when it opens again.
    let now = mini_contract::now_ms();
    let mut stored = s.clone();
    stored["nextAt"] = json!(now - 5 * HOUR);
    let key = format!("e\u{1f}{A}\u{1f}{}\u{1f}brief", s["workspace"].as_str().unwrap());
    t.host.env().kv_set("core:schedule", &key, &stored).unwrap();
    t.host.env().kv_set("core:schedule", "~next", &json!({ "at": now - 5 * HOUR })).unwrap();
    let profile = t._dir.path().join("profile");
    t.host.stop().await.unwrap();

    // Opens again on the same profile: the very first tick runs it, without waiting for the next minute boundary.
    let host = HostBuilder::new(profile).os_keystore(t.keys.clone()).port(0).capability(Arc::new(StubKv)).worker(Arc::new(StubWorker)).ui_dir(None).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    let url = host.url();
    let started = std::time::Instant::now();
    let mut ran = 0;
    while started.elapsed() < Duration::from_secs(10) && ran == 0 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        let (_, r) = call("GET", format!("{url}/api/v1/activity?limit=200"), &shell, None).await;
        let rows = r.as_array().cloned().or_else(|| r["items"].as_array().cloned()).unwrap_or_default();
        ran = rows.iter().filter(|a| a["kind"] == "schedule.run" && a["detail"]["schedule"] == "brief").count();
    }
    let (_, r) = call("GET", format!("{url}/api/v1/activity?limit=200"), &shell, None).await;
    assert_eq!(ran, 1, "the missed window ran once at start-up: {r}\n{:?}", host.env().kv_get("core:schedule", &key));
    assert!(started.elapsed() < Duration::from_secs(10));
    let _ = host.stop().await;
}
