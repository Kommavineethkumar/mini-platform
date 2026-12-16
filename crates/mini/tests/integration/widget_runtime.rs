//! AK19 on the real QuickJS worker: a widget that really spins 200 ms is measured, throttled to 5 minutes, and paused after three
//! overruns with the reason visible and Resume working; a quick widget is not touched; a worker pushes data with `ctx.widgets.update`.

use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::sync::Arc;
use std::time::Duration;

const APP: &str = "dev.test.realwidgets";

const WORKER: &str = r#"
export default {
  async "rw.fast.v1"() { return { kind: "metric", title: "Fast", value: 1 }; },
  async "rw.slow.v1"() { const t = Date.now(); while (Date.now() - t < 200) {} return { kind: "metric", title: "Slow", value: 2 }; },
  async "rw.push.v1"(input, ctx) { return await ctx.widgets.update("live", { kind: "metric", title: "Live", value: input.v }); },
  async "rw.live.v1"() { return { kind: "metric", title: "Live", value: 0 }; },
  async "rw.claim.v1"(input, ctx) {
    try { await ctx.cap("host.fs", "list", { path: "/" }); return { kind: "markdown", markdown: "fs allowed" }; }
    catch (e) { return { kind: "markdown", markdown: "fs: " + e.code + " " + (e.detail && e.detail.reason) }; }
  },
};
"#;

fn manifest() -> Value {
    let a = |id: &str| json!({ "id": id, "title": id, "sideEffect": "none", "handler": "worker" });
    json!({
        "schema": "mini.app/v1", "id": APP, "name": "Real widgets", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [a("rw.fast.v1"), a("rw.slow.v1"), a("rw.live.v1"), a("rw.claim.v1"),
                    {"id": "rw.push.v1", "title": "push", "sideEffect": "local", "handler": "worker", "input": {"type": "object", "properties": {"v": {"type": "integer"}}}}],
        "capabilities": [{"id": "storage.kv", "reason": "x"}, {"id": "host.fs", "reason": "x", "roots": ["${workspace}"]}],
        "widgets": [
            {"id": "fast", "title": "Fast", "action": "rw.fast.v1", "refreshSec": 60, "placements": ["sidebar"]},
            {"id": "slow", "title": "Slow", "action": "rw.slow.v1", "refreshSec": 60, "placements": ["sidebar"]},
            {"id": "live", "title": "Live", "action": "rw.live.v1", "refreshSec": 60, "placements": ["sidebar"]},
            {"id": "narrow", "title": "Narrow", "action": "rw.claim.v1", "refreshSec": 60, "placements": ["sidebar"], "needs": ["storage.kv"]},
        ]
    })
}

async fn call(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        let mut resp = match method {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
        };
        let st = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (st, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn real_worker_budgets_push_and_claim() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .ui_dir(None)
        .worker(Arc::new(mini_runtime::QuickJsExecutor::default()))
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let (url, shell) = (host.url(), host.shell_token.clone());
    let post = |p: &str, b: Value| call("POST", format!("{url}{p}"), shell.clone(), Some(b));

    // Install the package.
    let pkg = dir.path().join("w.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&pkg).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest().to_string()), ("ui/index.html", "<!doctype html>".into()), ("worker.js", WORKER.into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    let (st, r) = post("/api/v1/apps/install", json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let (st, r) = post("/api/v1/apps/install/confirm", json!({ "reviewId": r["review"]["id"], "grants": ["storage.kv", "host.fs"] })).await;
        assert_eq!(st, 200, "{r}");
    }
    let read = |w: &'static str, force: bool| {
        let (url, shell) = (url.clone(), shell.clone());
        async move {
            let (st, r) = call("POST", format!("{url}/api/v1/widgets/read"), shell, Some(json!({ "app": APP, "widget": w, "force": force }))).await;
            assert_eq!(st, 200, "{r}");
            r
        }
    };

    // A quick widget is measured and left alone.
    let fast = read("fast", false).await;
    assert_eq!(fast["status"], "ok", "{fast}");
    assert_eq!(fast["throttled"], false);
    let (_, u) = call("GET", format!("{url}/api/v1/widgets/usage"), shell.clone(), None).await;
    let frow = u["widgets"].as_array().unwrap().iter().find(|w| w["widget"] == "fast").unwrap();
    assert!(frow["cpuLastMs"].as_f64().unwrap() < 50.0, "{frow}");

    // A real 200 ms spin: measured above the 50 ms budget, throttled, then paused on the third overrun.
    let s1 = read("slow", false).await;
    assert_eq!(s1["status"], "ok", "{s1}");
    assert_eq!(s1["throttled"], true, "{s1}");
    assert_eq!(s1["effectiveRefreshSec"], 300);
    tokio::time::sleep(Duration::from_millis(1100)).await;
    read("slow", true).await;
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let s3 = read("slow", true).await;
    assert_eq!(s3["status"], "paused", "{s3}");
    assert_eq!(s3["reason"], "Paused: used too much");
    let (_, u) = call("GET", format!("{url}/api/v1/widgets/usage"), shell.clone(), None).await;
    let srow = u["widgets"].as_array().unwrap().iter().find(|w| w["widget"] == "slow").unwrap();
    assert!(srow["cpuMaxMs"].as_f64().unwrap() >= 190.0 && srow["cpuMaxMs"].as_f64().unwrap() < 1500.0, "measured CPU of a 200 ms spin: {srow}");
    assert_eq!(srow["totalOverruns"], 3);
    let (st, r) = post("/api/v1/widgets/resume", json!({ "app": APP, "widget": "slow" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "ok", "Resume runs it again: {r}");

    // The surface claim: the narrow widget asked only for storage.kv, so host.fs is refused inside its run.
    let n = read("narrow", false).await;
    assert_eq!(n["data"]["markdown"], "fs: forbidden outside_widget_needs", "{n}");

    // A worker pushes with ctx.widgets.update once the placement is on screen.
    let (st, _) = post("/api/v1/widgets/watch", json!({ "holder": "sidebar", "keys": [{ "app": APP, "widget": "live" }] })).await;
    assert_eq!(st, 200);
    let (st, r) = post("/api/v1/actions/invoke", json!({ "action": "rw.push.v1", "input": { "v": 77 } })).await;
    assert_eq!(st, 200, "{r}");
    let live = read("live", false).await;
    assert_eq!(live["data"]["value"], 77, "pushed by the worker: {live}");
    let (_, r) = post("/api/v1/actions/invoke", json!({ "action": "rw.push.v1", "input": { "v": 78 } })).await;
    assert_eq!(r["output"]["accepted"], false, "a second push inside 5 s is dropped: {r}");
    assert_eq!(r["output"]["reason"], "rate_limited");
}
