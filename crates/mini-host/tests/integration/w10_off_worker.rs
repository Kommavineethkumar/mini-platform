//! W10: the app-token, layout, skills and history handlers run their SQLite and disk work off the tokio workers, and
//! their responses and errors stay as they were. The golden tests below passed against the code before the move and
//! must keep passing after it.
//!
//! `bench_w10_request_thread` (ignored) serves the host on a single-threaded runtime and measures, per endpoint, the
//! mean call time and how long the runtime thread was stalled (a 1 ms ticker's worst and summed lateness):
//! `cargo test -p mini-host --test w10_off_worker -- --ignored --nocapture`.

use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    base: String,
    shell: String,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let base = host.url();
    let shell = host.shell_token.clone();
    T { dir, host, base, shell }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into()
}

fn call_with(a: &ureq::Agent, method: &str, url: &str, token: &str, body: Option<&Value>) -> (u16, Value) {
    let auth = format!("Bearer {token}");
    let body = || serde_json::to_vec(body.unwrap_or(&json!({}))).unwrap();
    let res = match method {
        "GET" => a.get(url).header("Authorization", &auth).call(),
        "POST" => a.post(url).header("Authorization", &auth).header("Content-Type", "application/json").send(body()),
        _ => a.put(url).header("Authorization", &auth).header("Content-Type", "application/json").send(body()),
    };
    let mut resp = res.unwrap_or_else(|e| panic!("{method} {url}: {e}"));
    let status = resp.status().as_u16();
    let text = resp.body_mut().read_to_string().unwrap_or_default();
    (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
}

impl T {
    async fn call_as(&self, tok: &str, method: &'static str, p: &str, body: Option<Value>) -> (u16, Value) {
        let (url, tok) = (format!("{}{p}", self.base), tok.to_string());
        tokio::task::spawn_blocking(move || call_with(&agent(), method, &url, &tok, body.as_ref())).await.unwrap()
    }
    async fn call(&self, method: &'static str, p: &str, body: Option<Value>) -> (u16, Value) {
        self.call_as(&self.shell.clone(), method, p, body).await
    }
    async fn install(&self, manifest: &Value) {
        let file = pkg(self.dir.path(), manifest);
        let (st, r) = self.call("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": file }, "scope": { "kind": "user" } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let grants: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
            let (st, r) = self.call("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": grants }))).await;
            assert_eq!(st, 200, "{r}");
        }
    }
}

fn manifest(id: &str, capabilities: Value) -> Value {
    json!({
        "schema": "mini.app/v1", "id": id, "name": "Plain", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"},
        "description": "A test app.", "icon": "icon.svg", "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "minHost": "0.1.0",
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "capabilities": capabilities,
    })
}

fn pkg(dir: &Path, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{}.minipkg", manifest["id"].as_str().unwrap()));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    let icon = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"/>";
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("worker.js", "export default {};".into()), ("icon.svg", icon.into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn msg(v: &Value) -> (&str, &str) {
    (v["error"]["code"].as_str().unwrap_or(""), v["error"]["message"].as_str().unwrap_or(""))
}

const APP: &str = "dev.test.plain";

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn app_token_answers_and_refuses_as_before() {
    let t = start().await;
    t.install(&manifest(APP, json!([]))).await;
    // Without an instance: a token, its expiry, no view context, and the frame's grant path for a local shell.
    let (st, r) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");
    let keys: Vec<&String> = r.as_object().unwrap().keys().collect();
    assert_eq!(keys, ["context", "entryUrl", "expiresAt", "token"], "{r}");
    assert!(r["token"].as_str().is_some_and(|t| !t.is_empty()));
    assert!(r["context"].is_null());
    assert!(r["expiresAt"].as_i64().unwrap() > 0);
    // With an instance: bound to the current context.
    let (st, r) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({ "instance": "i1" }))).await;
    assert_eq!(st, 200, "{r}");
    assert!(r["context"]["workspace"].as_str().is_some(), "{r}");
    let install = { let (_, a) = t.call("GET", "/api/v1/apps", None).await; a.as_array().unwrap().iter().find(|a| a["id"] == APP).cloned().unwrap() };
    let mut stale = json!({ "scope": install["scope"], "sha256": install["sha256"], "installedAt": 1 });
    let (st, r) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({ "instance": "i1", "install": stale }))).await;
    assert_eq!((st, msg(&r)), (409, ("conflict", "This view's installation changed. Reopen the view to continue.")), "{r}");
    stale["installedAt"] = install["installedAt"].clone();
    let (st, r) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({ "instance": "i1", "install": stale }))).await;
    assert_eq!(st, 200, "{r}");
    // Refusals keep their status, code and words.
    let (st, r) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({ "instance": 7 }))).await;
    assert_eq!((st, msg(&r)), (400, ("invalid_input", "instance must be 1 to 128 printable characters.")));
    let (st, r) = t.call("POST", "/api/v1/apps/dev.test.none/token", Some(json!({}))).await;
    assert_eq!((st, msg(&r)), (404, ("not_found", "That app is not installed.")));
    let (st, r) = t.call("POST", "/api/v1/apps/dev.test.none/token", Some(json!({ "instance": "i1" }))).await;
    assert_eq!((st, msg(&r)), (404, ("not_found", "That app is not installed in this context.")));
    let (st, r) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({ "instance": "i1", "context": { "workspace": "ws_gone" } }))).await;
    assert_eq!((st, msg(&r)), (403, ("forbidden", "This view's workspace or project is no longer available.")));
    let (st, r) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({ "instance": "i1", "context": "nope" }))).await;
    assert_eq!((st, msg(&r)), (400, ("invalid_input", "Invalid view context.")));
    // Only the shell mints app tokens.
    let (_, app_tok) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({}))).await;
    let (st, _) = t.call_as(app_tok["token"].as_str().unwrap(), "POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({}))).await;
    assert_eq!(st, 403);
    let (st, r) = t.call("POST", &format!("/api/v1/apps/{APP}/disable"), Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({}))).await;
    assert_eq!((st, msg(&r)), (403, ("forbidden", "Plain is turned off.")));
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn layout_reads_writes_and_refusals_are_unchanged() {
    let t = start().await;
    let (st, r) = t.call("GET", "/api/v1/layout", None).await;
    assert_eq!((st, &r), (200, &json!({ "panes": [], "mode": "1" })));
    let doc = json!({ "panes": [{ "id": "p1" }], "mode": "2" });
    let (st, r) = t.call("PUT", "/api/v1/layout", Some(doc.clone())).await;
    assert_eq!((st, &r), (200, &doc));
    assert_eq!(t.call("GET", "/api/v1/layout", None).await, (200, doc.clone()));
    let (st, r) = t.call("PUT", "/api/v1/layout", Some(json!({ "panes": [], "mode": "4" }))).await;
    assert_eq!((st, msg(&r)), (400, ("invalid_input", "mode must be 1, 2 or 3.")));
    let (st, r) = t.call("PUT", "/api/v1/layout", Some(json!([1]))).await;
    assert_eq!((st, msg(&r)), (400, ("invalid_input", "Layout must be an object with a panes array.")));
    let big = json!({ "panes": [{ "x": "y".repeat(300 * 1024) }] });
    let (st, r) = t.call("PUT", "/api/v1/layout", Some(big)).await;
    assert_eq!((st, msg(&r)), (400, ("invalid_input", "Layout is too large.")));

    // The versioned layout: revision of the stored document, compare-and-swap, a destination that must exist.
    let ws = t.host.current_workspace().unwrap();
    let (st, r) = t.call("GET", &format!("/api/v1/layout/versioned?workspace={ws}"), None).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["layout"], doc);
    let rev = r["revision"].as_str().unwrap().to_string();
    assert_eq!(rev.len(), 64);
    let next = json!({ "panes": [], "mode": "3" });
    let (st, r) = t.call("PUT", &format!("/api/v1/layout/versioned?workspace={ws}"), Some(json!({ "revision": rev, "layout": next }))).await;
    assert_eq!(st, 200, "{r}");
    let rev2 = r["revision"].as_str().unwrap().to_string();
    assert_ne!(rev, rev2);
    assert_eq!(t.call("GET", &format!("/api/v1/layout/versioned?workspace={ws}"), None).await.1, json!({ "revision": rev2, "layout": next }));
    let (st, r) = t.call("PUT", &format!("/api/v1/layout/versioned?workspace={ws}"), Some(json!({ "revision": rev, "layout": doc }))).await;
    assert_eq!((st, msg(&r)), (409, ("conflict", "The destination layout changed. Try the move again.")));
    let (st, r) = t.call("PUT", &format!("/api/v1/layout/versioned?workspace={ws}"), Some(json!({ "revision": rev2, "layout": { "panes": 1 } }))).await;
    assert_eq!((st, msg(&r)), (400, ("invalid_input", "Layout must be an object with a panes array.")));
    let (st, r) = t.call("GET", "/api/v1/layout/versioned?workspace=ws_gone", None).await;
    assert_eq!((st, msg(&r)), (404, ("not_found", "The destination workspace no longer exists.")));
    let (st, r) = t.call("GET", "/api/v1/layout/versioned", None).await;
    assert_eq!((st, msg(&r)), (400, ("invalid_input", "A destination workspace is required.")));
    let (st, r) = t.call("GET", "/api/v1/layout/versioned?workspace=ws_unknown", None).await;
    assert_eq!(st, 404, "{r}");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn skills_list_read_and_access_are_unchanged() {
    let t = start().await;
    let p = t.dir.path().join("profile/skills/triage");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(p.join("SKILL.md"), "---\nname: triage\ndescription: Sort the inbox\n---\nSteps.").unwrap();
    let (st, r) = t.call("GET", "/api/v1/skills?context=current", None).await;
    assert_eq!(st, 200, "{r}");
    let list = r["skills"].as_array().unwrap();
    let one = list.iter().find(|s| s["name"] == "triage").unwrap_or_else(|| panic!("{r}"));
    assert_eq!(one["description"], "Sort the inbox");
    assert!(one.get("body").is_none() && one.get("text").is_none(), "{one}");
    let (st, r) = t.call("GET", "/api/v1/skills/read?id=profile:triage", None).await;
    assert_eq!(st, 200, "{r}");
    assert!(r.to_string().contains("Steps."), "{r}");
    let (st, bare) = t.call("GET", "/api/v1/skills/read?id=triage", None).await;
    assert_eq!((st, &bare), (200, &r));
    let (st, r) = t.call("GET", "/api/v1/skills/read?id=profile:missing", None).await;
    assert_eq!(st, 404, "{r}");
    // An app without `actions.invoke` is refused before any skill is read.
    t.install(&manifest(APP, json!([]))).await;
    let (_, tok) = t.call("POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({}))).await;
    let tok = tok["token"].as_str().unwrap().to_string();
    let (st, r) = t.call_as(&tok, "GET", "/api/v1/skills", None).await;
    assert_eq!((st, msg(&r).0), (403, "capability_not_declared"), "{r}");
    let (st, r) = t.call_as(&tok, "GET", "/api/v1/skills/read?id=triage", None).await;
    assert_eq!((st, msg(&r).0), (403, "capability_not_declared"), "{r}");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn history_list_answers_as_before() {
    let t = start().await;
    for (url, title) in [("https://a.example/", "Alpha"), ("https://b.example/", "Bravo")] {
        let (st, r) = t.call("POST", "/api/v1/history", Some(json!({ "url": url, "title": title }))).await;
        assert_eq!(st, 200, "{r}");
    }
    let (st, r) = t.call("GET", "/api/v1/history", None).await;
    assert_eq!(st, 200, "{r}");
    let entries = r["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2, "{r}");
    assert_eq!(entries[0]["url"], "https://b.example/", "newest first: {r}");
    let (_, r) = t.call("GET", "/api/v1/history?limit=1&q=Alpha", None).await;
    assert_eq!(r["entries"].as_array().unwrap().len(), 1, "{r}");
    assert_eq!(r["entries"][0]["title"], "Alpha");
    let (st, r) = t.call("GET", "/api/v1/history?profile=bad", None).await;
    assert_eq!(st, 400, "{r}");
    let _ = t.host.stop().await;
}

/// Per-call request-thread cost. The host runs on this test's single runtime thread; a 1 ms ticker on the same thread
/// is late by however long a handler held it.
#[tokio::test(flavor = "current_thread")]
#[ignore = "benchmark: run with --ignored --nocapture"]
async fn bench_w10_request_thread() {
    let t = start().await;
    t.install(&manifest(APP, json!([]))).await;
    let p = t.dir.path().join("profile/skills/triage");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(p.join("SKILL.md"), "---\nname: triage\ndescription: Sort\n---\nSteps.").unwrap();
    for i in 0..200 {
        t.call("POST", "/api/v1/history", Some(json!({ "url": format!("https://e{i}.example/"), "title": "T" }))).await;
    }
    let ws = t.host.current_workspace().unwrap();
    let cases: [(&str, &'static str, String, Option<Value>); 7] = [
        ("app_token", "POST", format!("/api/v1/apps/{APP}/token"), Some(json!({ "instance": "i1" }))),
        ("put_layout", "PUT", "/api/v1/layout".into(), Some(json!({ "panes": [{ "id": "p" }], "mode": "1" }))),
        ("get_versioned_layout", "GET", format!("/api/v1/layout/versioned?workspace={ws}"), None),
        ("put_versioned_layout(conflict)", "PUT", format!("/api/v1/layout/versioned?workspace={ws}"), Some(json!({ "revision": "x", "layout": { "panes": [] } }))),
        ("list_skills", "GET", "/api/v1/skills".into(), None),
        ("read_skill", "GET", "/api/v1/skills/read?id=triage".into(), None),
        ("history_list(200)", "GET", "/api/v1/history?limit=200".into(), None),
    ];
    const N: u32 = 200;
    println!("| endpoint | mean call | worst stall | stall per call |");
    for (name, method, path, body) in cases {
        let worst = Arc::new(AtomicU64::new(0));
        let total = Arc::new(AtomicU64::new(0));
        let (w, tot) = (worst.clone(), total.clone());
        let ticker = tokio::spawn(async move {
            loop {
                let t0 = Instant::now();
                tokio::time::sleep(Duration::from_millis(1)).await;
                let late = t0.elapsed().saturating_sub(Duration::from_millis(2)).as_micros() as u64;
                w.fetch_max(late, Ordering::Relaxed);
                tot.fetch_add(late, Ordering::Relaxed);
            }
        });
        let (url, tok, a) = (format!("{}{path}", t.base), t.shell.clone(), agent());
        let started = Instant::now();
        tokio::task::spawn_blocking(move || {
            for _ in 0..N {
                call_with(&a, method, &url, &tok, body.as_ref());
            }
        })
        .await
        .unwrap();
        let mean = started.elapsed() / N;
        ticker.abort();
        let (worst, total) = (worst.load(Ordering::Relaxed), total.load(Ordering::Relaxed));
        println!("| {name} | {:.0} µs | {worst} µs | {:.1} µs |", mean.as_micros(), total as f64 / N as f64);
    }
    let _ = t.host.stop().await;
}
