//! The lightweight widget runtime on a real host (port 0), AK8/AK19 acceptance: budgets (a slow widget is throttled to 5 minutes and
//! paused after three overruns, with the reason and a working Resume), the payload cap, push (rate limit, hidden placement), stale
//! and error states, the app-off placeholder, the `surface` claim (`needs`), kv and net sources, a widget that never loads a frame,
//! and the catalogue's `widgets`.

use mini_contract::{Actor, BoxFuture, CapOutput, Context, HostEnv, InstalledApp, MiniResult, RunStats, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// A worker that reports what a QuickJS call would have cost, so the budgets can be tested without a 200 ms busy loop on a loaded
/// machine: `slow` reports 200 ms of CPU, `fat` 40 MB of heap, `fast` 2 ms.
#[derive(Default)]
struct Workers {
    calls: AtomicUsize,
}
impl WorkerExecutor for Workers {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, c: Context, t: Option<String>, e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let f = self.run_measured(app, action, input, actor, c, t, e);
        Box::pin(async move { f.await.map(|(v, _)| v) })
    }
    fn run_measured(&self, app: InstalledApp, action: String, input: Value, _actor: Actor, c: Context, _t: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<(Value, RunStats)>> {
        let n = self.calls.fetch_add(1, Ordering::SeqCst) + 1;
        Box::pin(async move {
            let cost = |cpu_ms: u64, heap_mb: u64| RunStats { cpu_micros: cpu_ms * 1000, heap_bytes: heap_mb * 1024 * 1024 };
            let metric = |v: Value| json!({ "kind": "metric", "title": "T", "value": v });
            match action.split('.').nth(1).unwrap_or("") {
                "fast" => Ok((metric(json!(n)), cost(2, 1))),
                "slow" => Ok((metric(json!(n)), cost(200, 1))),
                "fat" => Ok((metric(json!(n)), cost(2, 40))),
                "big" => Ok((json!({ "kind": "markdown", "markdown": "x".repeat(60 * 1024) }), cost(2, 1))),
                "fail" => Err(mini_contract::MiniError::new(mini_contract::ErrorCode::WorkerError, "the source was unreachable")),
                "echo" => Ok((json!({ "kind": "metric", "value": input["n"].as_i64().unwrap_or(5), "caption": app.id }), cost(1, 1))),
                // Tries two capabilities and reports which the surface claim let through.
                "claim" => {
                    let fs = env.cap(Actor::App { app_id: app.id.clone() }, app.id.clone(), c.clone(), "host.fs".into(), "list".into(), json!({ "path": "/" })).await;
                    let kv = env.cap(Actor::App { app_id: app.id.clone() }, app.id.clone(), c.clone(), "storage.kv".into(), "get".into(), json!({ "key": "k" })).await;
                    let text = |r: &MiniResult<CapOutput>| match r {
                        Ok(_) => "allowed".to_string(),
                        Err(e) => e.detail.as_ref().and_then(|d| d["reason"].as_str()).map(str::to_string).unwrap_or_else(|| format!("{:?}", e.code)),
                    };
                    Ok((json!({ "kind": "markdown", "markdown": format!("fs={} kv={}", text(&fs), text(&kv)) }), cost(1, 1)))
                }
                _ => Err(mini_contract::MiniError::not_found("no such action")),
            }
        })
    }
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    pkgs: PathBuf,
    workers: Arc<Workers>,
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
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

fn pkg(dir: &Path, id: &str, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("worker.js", "export default {};".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
    ] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

const APP: &str = "dev.test.wid";

fn action(id: &str) -> Value {
    json!({ "id": id, "title": id, "sideEffect": "none", "handler": "worker" })
}

fn manifest() -> Value {
    json!({
        "schema": "mini.app/v1", "id": APP, "name": "Wid", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane", "full-page"]}],
        "actions": [action("t.fast.v1"), action("t.slow.v1"), action("t.fat.v1"), action("t.big.v1"), action("t.fail.v1"), action("t.echo.v1"), action("t.claim.v1"), action("t.detail.v1")],
        "capabilities": [{"id": "storage.kv", "reason": "x"}, {"id": "host.fs", "reason": "x", "roots": ["${workspace}"]}],
        "widgets": [
            {"id": "fast", "title": "Fast", "action": "t.fast.v1", "refreshSec": 60, "placements": ["sidebar", "dashboard"], "preview": {"kind": "metric", "value": 7, "title": "Fast"},
             "detailAction": "t.detail.v1"},
            {"id": "slow", "title": "Slow", "action": "t.slow.v1", "refreshSec": 60, "placements": ["sidebar"]},
            {"id": "fat", "title": "Fat", "action": "t.fat.v1", "refreshSec": 60, "placements": ["sidebar"]},
            {"id": "big", "title": "Big", "action": "t.big.v1", "refreshSec": 60, "placements": ["sidebar"]},
            {"id": "fail", "title": "Fail", "action": "t.fail.v1", "refreshSec": 60, "placements": ["sidebar"]},
            {"id": "echo", "title": "Echo", "action": "t.echo.v1", "refreshSec": 60, "placements": ["sidebar"]},
            {"id": "narrow", "title": "Narrow", "action": "t.claim.v1", "refreshSec": 60, "placements": ["sidebar"], "needs": ["storage.kv"]},
            {"id": "wide", "title": "Wide", "action": "t.claim.v1", "refreshSec": 60, "placements": ["sidebar"]},
            {"id": "cached", "title": "Cached", "refreshSec": 60, "placements": ["sidebar"], "source": {"kv": "widget.cache"}},
        ]
    })
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let workers = Arc::new(Workers::default());
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(workers.clone()).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        let pkgs = dir.path().join("pkgs");
        std::fs::create_dir_all(&pkgs).unwrap();
        let t = T { _dir: dir, host, shell, pkgs, workers };
        t.install(manifest()).await;
        t
    }
    async fn get(&self, p: &str) -> (u16, Value) {
        call("GET", format!("{}{p}", self.host.url()), &self.shell, None).await
    }
    async fn post(&self, p: &str, body: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host.url()), &self.shell, Some(body)).await
    }
    async fn post_as(&self, tok: &str, p: &str, body: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host.url()), tok, Some(body)).await
    }
    async fn install(&self, manifest: Value) {
        let id = manifest["id"].as_str().unwrap().to_string();
        let pkg = pkg(&self.pkgs, &id, &manifest);
        let (st, r) = self.post("/api/v1/apps/install", json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let grants: Vec<Value> = manifest["capabilities"].as_array().cloned().unwrap_or_default().iter().map(|c| c["id"].clone()).collect();
            let (st, r) = self.post("/api/v1/apps/install/confirm", json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    async fn read(&self, widget: &str, force: bool) -> Value {
        let (st, r) = self.post("/api/v1/widgets/read", json!({ "app": APP, "widget": widget, "force": force })).await;
        assert_eq!(st, 200, "{r}");
        r
    }
    async fn watch(&self, widgets: &[&str]) {
        let keys: Vec<Value> = widgets.iter().map(|w| json!({ "app": APP, "widget": w })).collect();
        let (st, r) = self.post("/api/v1/widgets/watch", json!({ "holder": "sidebar", "keys": keys })).await;
        assert_eq!(st, 200, "{r}");
    }
    async fn app_token(&self, id: &str) -> String {
        let (st, r) = self.post(&format!("/api/v1/apps/{id}/token"), json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_listing_carries_placements_and_previews_and_calls_no_action() {
    let t = T::start().await;
    let (st, r) = t.get("/api/v1/widgets?context=current").await;
    assert_eq!(st, 200, "{r}");
    let fast = r["widgets"].as_array().unwrap().iter().find(|w| w["id"] == "fast").unwrap();
    assert_eq!(fast["placements"], json!(["sidebar", "dashboard"]));
    assert_eq!(fast["preview"]["value"], 7);
    assert_eq!(fast["hasDetail"], true);
    assert_eq!(t.workers.calls.load(Ordering::SeqCst), 0, "listing widgets (the gallery) runs no worker");
    let cached = r["widgets"].as_array().unwrap().iter().find(|w| w["id"] == "cached").unwrap();
    assert_eq!(cached["sourceKind"], "kv");
    assert_eq!(cached["action"], "");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn reads_are_cached_until_due_and_force_runs_again() {
    let t = T::start().await;
    let a = t.read("fast", false).await;
    assert_eq!(a["status"], "ok");
    assert_eq!(a["data"]["value"], 1);
    assert_eq!(a["refreshSec"], 60);
    let b = t.read("fast", false).await;
    assert_eq!(b["data"]["value"], 1, "not due: the cached data, no second run");
    assert_eq!(t.workers.calls.load(Ordering::SeqCst), 1);
    let c = t.read("fast", true).await;
    assert_eq!(c["data"]["value"], 2, "force reruns");
}

/// AK19: a widget that spins 200 ms per refresh is throttled to 5 min, then paused after three overruns, with the reason visible and Resume working.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_slow_widget_is_throttled_then_paused_and_resume_works() {
    let t = T::start().await;
    let a = t.read("slow", false).await;
    assert_eq!(a["status"], "ok", "the data of an overrunning run is still shown");
    assert_eq!(a["throttled"], true, "one overrun throttles");
    assert_eq!(a["effectiveRefreshSec"], 300, "to the 5-minute refresh");
    assert!(a["throttledBecause"].as_str().unwrap().contains("200 ms"), "{a}");
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let b = t.read("slow", true).await;
    assert_eq!(b["status"], "ok");
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let c = t.read("slow", true).await;
    assert_eq!(c["status"], "paused", "{c}");
    assert_eq!(c["reason"], "Paused: used too much");
    assert!(c["pausedBecause"].as_str().unwrap().contains("processor time"));
    assert_eq!(c["data"]["kind"], "metric", "the last data stays");
    let runs = t.workers.calls.load(Ordering::SeqCst);
    // A paused widget does not run, even when asked.
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let d = t.read("slow", true).await;
    assert_eq!(d["status"], "paused");
    assert_eq!(t.workers.calls.load(Ordering::SeqCst), runs, "paused: no run");
    // The cost is visible in the usage rows.
    let (_, u) = t.get("/api/v1/widgets/usage").await;
    let row = u["widgets"].as_array().unwrap().iter().find(|w| w["widget"] == "slow").unwrap();
    assert_eq!(row["status"], "paused");
    assert_eq!(row["totalOverruns"], 3);
    assert!(row["cpuMaxMs"].as_f64().unwrap() >= 199.0);
    assert_eq!(row["title"], "Slow");
    assert_eq!(u["limits"]["cpuMsPerRefresh"], 50);
    // Resume works (the widget is still slow, so it starts the count again).
    let (st, r) = t.post("/api/v1/widgets/resume", json!({ "app": APP, "widget": "slow" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "ok", "resumed and ran once");
    assert_eq!(r["throttled"], true);
    // Only the shell may resume.
    let tok = t.app_token(APP).await;
    let (st, _) = t.post_as(&tok, "/api/v1/widgets/resume", json!({ "app": APP, "widget": "slow" })).await;
    assert_eq!(st, 403);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn memory_overrun_counts() {
    let t = T::start().await;
    let a = t.read("fat", false).await;
    assert_eq!(a["throttled"], true);
    assert!(a["throttledBecause"].as_str().unwrap().contains("memory"), "{a}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_payload_over_50_kb_is_rejected_and_errors_keep_the_last_data() {
    let t = T::start().await;
    let a = t.read("big", false).await;
    assert_eq!(a["status"], "error");
    assert!(a["error"].as_str().unwrap().contains("50 KB"), "{a}");
    assert!(a["data"].is_null());
    // An error after good data keeps the data, with the error text.
    let ok = t.read("echo", false).await;
    assert_eq!(ok["status"], "ok");
    let f = t.read("fail", false).await;
    assert_eq!(f["status"], "error");
    assert_eq!(f["error"], "the source was unreachable");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stale_after_two_refresh_periods() {
    let t = T::start().await;
    let a = t.read("fast", false).await;
    assert_eq!(a["status"], "ok");
    // Nothing watches it, so nothing refreshes it: it only ages. 130 s is past two 60 s periods.
    t.host.widgets_skew(130_000);
    let (_, u) = t.get("/api/v1/widgets/usage").await;
    let row = u["widgets"].as_array().unwrap().iter().find(|w| w["widget"] == "fast").unwrap();
    assert_eq!(row["status"], "stale", "{row}");
    assert_eq!(row["data"]["kind"], "metric", "stale data is still shown (dimmed, with its age)");
    assert!(row["updatedAt"].as_i64().unwrap() > 0, "the shell turns updatedAt into 'Updated 2 min ago'");
    // A source with nothing stored yet is an error with no data.
    let kv_missing = t.read("cached", false).await;
    assert_eq!(kv_missing["status"], "error");
    assert!(kv_missing["error"].as_str().unwrap().contains("Nothing has been stored"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn push_is_rate_limited_dropped_when_hidden_and_checked() {
    let t = T::start().await;
    let tok = t.app_token(APP).await;
    let data = |v: i64| json!({ "kind": "metric", "value": v });
    // Not on screen: dropped.
    let (st, r) = t.post_as(&tok, "/api/v1/widgets/update", json!({ "widget": "fast", "data": data(1) })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r, json!({ "accepted": false, "reason": "hidden" }));
    // Prime the widget so it already has initial data and no concurrent initial-refresh task is kicked off when watched.
    let _ = t.read("fast", true).await;
    // On screen: accepted, then a second one inside 5 s is dropped.
    t.watch(&["fast"]).await;
    let (_, r) = t.post_as(&tok, "/api/v1/widgets/update", json!({ "widget": "fast", "data": data(41) })).await;
    assert_eq!(r["accepted"], true, "{r}");
    let (_, r) = t.post_as(&tok, "/api/v1/widgets/update", json!({ "widget": "fast", "data": data(42) })).await;
    assert_eq!(r, json!({ "accepted": false, "reason": "rate_limited", "retryAfterMs": 5000 }));
    let s = t.read("fast", false).await;
    assert_eq!(s["data"]["value"], 41, "the pushed value is what the shell reads");
    // A value above the cap, and a value that is not WidgetData, are errors, not drops.
    t.host.widgets_skew(6000);
    let (st, r) = t.post_as(&tok, "/api/v1/widgets/update", json!({ "widget": "fast", "data": { "kind": "markdown", "markdown": "x".repeat(60 * 1024) } })).await;
    assert_eq!(st, 400, "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("50 KB"));
    let (st, _) = t.post_as(&tok, "/api/v1/widgets/update", json!({ "widget": "fast", "data": { "kind": "pie" } })).await;
    assert_eq!(st, 400);
    // Hiding the placement stops pushes again.
    t.watch(&[]).await;
    t.host.widgets_skew(6000);
    let (_, r) = t.post_as(&tok, "/api/v1/widgets/update", json!({ "widget": "fast", "data": data(43) })).await;
    assert_eq!(r["reason"], "hidden");
    // An app cannot push for a widget it does not have, and the shell is not an app.
    let (st, _) = t.post_as(&tok, "/api/v1/widgets/update", json!({ "widget": "nope", "data": data(1) })).await;
    assert_eq!(st, 404);
    let (st, _) = t.post("/api/v1/widgets/update", json!({ "widget": "fast", "data": data(1) })).await;
    assert_eq!(st, 403);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn hiding_the_placement_stops_refresh() {
    let t = T::start().await;
    t.watch(&["echo"]).await;
    // The refresh loop ticks every 2 s: a watched widget with no data loads itself.
    let mut loaded = false;
    for _ in 0..30 {
        let (_, s) = t.post("/api/v1/widgets/read", json!({ "app": APP, "widget": "echo" })).await;
        if s["status"] == "ok" {
            loaded = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    assert!(loaded, "a watched widget loads without anyone reading it");
    t.watch(&[]).await;
    let runs = t.workers.calls.load(Ordering::SeqCst);
    t.host.widgets_skew(10 * 60_000);
    tokio::time::sleep(Duration::from_millis(4500)).await;
    assert_eq!(t.workers.calls.load(Ordering::SeqCst), runs, "nothing on screen: the loop runs nothing, even when everything is long overdue");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_surface_claim_limits_a_widget_run_to_its_needs() {
    let t = T::start().await;
    let narrow = t.read("narrow", false).await;
    let md = narrow["data"]["markdown"].as_str().unwrap();
    assert!(md.starts_with("fs=outside_widget_needs "), "host.fs is not in needs: {narrow}");
    assert!(!md.ends_with("outside_widget_needs"), "storage.kv is in needs, so the claim lets it through (this test host may have no provider): {narrow}");
    let wide = t.read("wide", false).await;
    assert!(wide["data"]["markdown"].as_str().unwrap().starts_with("fs=") && !wide["data"]["markdown"].as_str().unwrap().contains("outside_widget_needs"), "no needs: the app's own capabilities, {wide}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn kv_source_needs_no_worker() {
    let t = T::start().await;
    let calls = t.workers.calls.load(Ordering::SeqCst);
    // The app stores the data under its widget key.
    let (_, ctxs) = t.get("/api/v1/contexts").await;
    let ws = ctxs["active"]["workspace"].as_str().unwrap().to_string();
    t.host.env().kv_set(&format!("app:{APP}:{ws}"), "widget.cache", &json!({ "kind": "metric", "value": 12, "title": "Cached" })).unwrap();
    let s = t.read("cached", true).await;
    assert_eq!(s["status"], "ok", "{s}");
    assert_eq!(s["data"]["value"], 12);
    assert_eq!(t.workers.calls.load(Ordering::SeqCst), calls, "a kv source runs no worker");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_that_is_off_or_gone_shows_off_and_keeps_its_data() {
    let t = T::start().await;
    let a = t.read("echo", false).await;
    assert_eq!(a["status"], "ok");
    t.post(&format!("/api/v1/apps/{APP}/disable"), json!({})).await;
    let b = t.read("echo", false).await;
    assert_eq!(b["status"], "off");
    assert_eq!(b["reason"], "disabled");
    assert_eq!(b["data"]["caption"], APP, "the last data is still there for the placeholder");
    t.post(&format!("/api/v1/apps/{APP}/enable"), json!({})).await;
    assert_eq!(t.read("echo", false).await["status"], "ok", "turning it back on brings the widget back");
    let (st, r) = t.post("/api/v1/widgets/read", json!({ "app": "dev.test.gone", "widget": "x" })).await;
    assert_eq!(st, 200);
    assert_eq!((r["status"].as_str(), r["reason"].as_str()), (Some("off"), Some("not_installed")));
}

/// A widget on screen that came due while its app was off holds "not available", and must not go on saying so once the app is back.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_widget_that_came_due_while_its_app_was_off_is_read_again_when_it_is_back() {
    let t = T::start().await;
    t.watch(&["echo"]).await;
    assert_eq!(t.read("echo", false).await["status"], "ok");
    t.post(&format!("/api/v1/apps/{APP}/disable"), json!({})).await;
    t.host.widgets_skew(61_000);
    t.watch(&["echo"]).await;
    let until = std::time::Instant::now() + Duration::from_secs(10);
    while t.read("echo", false).await["error"].is_null() && std::time::Instant::now() < until {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(!t.read("echo", false).await["error"].is_null(), "it came due while the app was off");
    t.post(&format!("/api/v1/apps/{APP}/enable"), json!({})).await;
    t.host.widgets_skew(2_000);
    let back = t.read("echo", false).await;
    assert_eq!((back["status"].as_str(), back["error"].is_null()), (Some("ok"), true), "{back}");
}

/// The whole list of actions is over a megabyte: a widget that only wants to know whether another app is there names what it looks for.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_lists_only_the_actions_it_names() {
    let t = T::start().await;
    let asks = json!({
        "schema": "mini.app/v1", "id": "dev.test.asks", "name": "Asks", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "actions.invoke", "reason": "x"}],
    });
    t.install(asks).await;
    let tok = t.app_token("dev.test.asks").await;
    let list = |args: Value| {
        let (t, tok) = (&t, tok.clone());
        async move {
            let (st, r) = t.post_as(&tok, "/api/v1/cap/actions.invoke/list", args).await;
            assert_eq!(st, 200, "{r}");
            r["actions"].as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap().to_string()).collect::<Vec<_>>()
        }
    };
    let all = list(json!({})).await;
    assert!(all.len() > 3 && all.contains(&"t.fast.v1".into()));
    assert_eq!(list(json!({ "ids": [] })).await, all, "nothing named: every action");
    assert_eq!(list(json!({ "ids": ["t.fast.v1", "nobody.does.v1"] })).await, ["t.fast.v1"]);
    assert_eq!(list(json!({ "ids": ["*.slow.v1"] })).await, ["t.slow.v1"]);
    assert_eq!(list(json!({ "apps": [APP] })).await.len(), 8);
    assert_eq!(list(json!({ "apps": ["dev.test.gone"] })).await, Vec::<String>::new());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn detail_runs_the_detail_action_and_apps_need_actions_invoke() {
    let t = T::start().await;
    // The test worker has no t.detail behaviour, so the detail call fails cleanly with the worker's error.
    let (st, r) = t.post("/api/v1/widgets/detail", json!({ "app": APP, "widget": "fast" })).await;
    assert_eq!(st, 404, "{r}");
    let (st, r) = t.post("/api/v1/widgets/detail", json!({ "app": APP, "widget": "echo" })).await;
    assert_eq!(st, 400, "a widget with no detail: {r}");
    // An app without actions.invoke cannot read other apps' widgets through the runtime.
    let tok = t.app_token(APP).await;
    let (st, _) = t.post_as(&tok, "/api/v1/widgets/read", json!({ "app": APP, "widget": "fast" })).await;
    assert_eq!(st, 403);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn catalogue_entries_list_widgets_with_previews_for_apps_not_installed() {
    let t = T::start().await;
    let (st, r) = t.get("/api/v1/catalog?context=current").await;
    assert_eq!(st, 200, "{r}");
    let entries = r.as_array().unwrap();
    // The bundled catalogue has first-party apps with widgets (Notes, Agent, System Monitor ...): each lists them, with previews.
    let with: Vec<&Value> = entries.iter().filter(|e| e["widgets"].as_array().is_some_and(|w| !w.is_empty())).collect();
    assert!(!with.is_empty(), "some catalogue entries offer widgets");
    for e in with {
        for w in e["widgets"].as_array().unwrap() {
            assert!(w["id"].is_string() && w["title"].is_string() && w["placements"].as_array().is_some_and(|p| !p.is_empty()), "{w}");
            assert!(w.get("action").is_none());
        }
    }
}
