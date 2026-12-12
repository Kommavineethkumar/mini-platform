//! api.rs hot paths (W2b-A): `PUT /contexts/active` runs its SQLite work off the tokio workers, `GET /models/acp`
//! reads every registration in one query, and the package-file reads of install/publish stay capped and confined.
//! `bench_hot_paths` (ignored) measures both endpoints under 8 concurrent clients:
//! `RUST_TEST_THREADS=1 cargo test -p mini-host --release --test api_hot_paths -- --ignored --nocapture`.

use futures_util::StreamExt;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    base: String,
    shell: String,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let base = host.url();
    let shell = host.shell_token.clone();
    T { _dir: dir, host, base, shell }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into()
}

/// One request on a caller-owned agent (keep-alive), from a blocking thread.
fn call_with(a: &ureq::Agent, method: &str, url: &str, token: &str, body: Option<&Value>) -> (u16, Value) {
    let auth = format!("Bearer {token}");
    let res = match (method, body) {
        ("GET", _) => a.get(url).header("Authorization", &auth).call(),
        ("POST", b) => a.post(url).header("Authorization", &auth).header("Content-Type", "application/json").send(serde_json::to_vec(b.unwrap_or(&json!({}))).unwrap()),
        (_, b) => a.put(url).header("Authorization", &auth).header("Content-Type", "application/json").send(serde_json::to_vec(b.unwrap_or(&json!({}))).unwrap()),
    };
    let mut resp = res.unwrap_or_else(|e| panic!("{method} {url}: {e}"));
    let status = resp.status().as_u16();
    let text = resp.body_mut().read_to_string().unwrap_or_default();
    (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
}

impl T {
    async fn call(&self, method: &'static str, p: &str, body: Option<Value>) -> (u16, Value) {
        let (url, tok) = (format!("{}{p}", self.base), self.shell.clone());
        tokio::task::spawn_blocking(move || call_with(&agent(), method, &url, &tok, body.as_ref())).await.unwrap()
    }

    async fn register_acp(&self, name: &str) -> Value {
        let (st, row) = self.call("POST", "/api/v1/models/acp", Some(json!({ "name": name, "command": "/bin/sh", "args": ["-c", "true"] }))).await;
        assert_eq!(st, 200, "{row}");
        row
    }
}

async fn next_event<W>(ws: &mut W, pred: impl Fn(&Value) -> bool) -> Value
where
    W: futures_util::Stream<Item = Result<tokio_tungstenite::tungstenite::Message, tokio_tungstenite::tungstenite::Error>> + Unpin,
{
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("timed out waiting for event").unwrap().unwrap();
        if let tokio_tungstenite::tungstenite::Message::Text(t) = msg {
            let v: Value = serde_json::from_str(t.as_str()).unwrap();
            if pred(&v) {
                return v;
            }
        }
    }
}

/// A sparse file one byte over the 50 MB package cap (no real disk use).
fn oversized_file(dir: &std::path::Path) -> std::path::PathBuf {
    let p = dir.join("huge.minipkg");
    std::fs::File::create(&p).unwrap().set_len(50 * 1024 * 1024 + 1).unwrap();
    p
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn set_active_still_validates_persists_and_announces() {
    let t = start().await;
    let (st, ws2) = t.call("POST", "/api/v1/local/workspaces", Some(json!({ "name": "Side project" }))).await;
    assert_eq!(st, 200, "{ws2}");
    let ws2_id = ws2["id"].as_str().unwrap().to_string();

    let url = format!("ws://{}/api/v1/events?token={}", t.host.addr, t.shell);
    let (mut events, _) = tokio_tungstenite::connect_async(url).await.unwrap();
    assert_eq!(next_event(&mut events, |_| true).await["type"], "hello");

    let (st, r) = t.call("PUT", "/api/v1/contexts/active", Some(json!({ "workspace": ws2_id }))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["active"]["workspace"], ws2_id);
    let ev = next_event(&mut events, |e| e["type"] == "context.changed").await;
    assert_eq!(ev["context"]["workspace"], ws2_id, "{ev}");
    // persisted: the next read (and a fresh bootstrap) sees it
    let (_, ctxs) = t.call("GET", "/api/v1/contexts", None).await;
    assert_eq!(ctxs["active"]["workspace"], ws2_id);
    let (_, boot) = t.call("GET", "/api/v1/bootstrap", None).await;
    assert_eq!(boot["contexts"]["active"]["workspace"], ws2_id);

    // validation is unchanged: unknown workspace, a local workspace with an org, an unknown account
    let (st, r) = t.call("PUT", "/api/v1/contexts/active", Some(json!({ "workspace": "local:nope" }))).await;
    assert_eq!((st, r["error"]["code"].as_str()), (404, Some("not_found")), "{r}");
    let (st, r) = t.call("PUT", "/api/v1/contexts/active", Some(json!({ "workspace": ws2_id, "org": "org_1" }))).await;
    assert_eq!(st, 400, "{r}");
    let (st, r) = t.call("PUT", "/api/v1/contexts/active", Some(json!({ "workspace": "acct_x/ws_1", "account": "acct_x" }))).await;
    assert_eq!(st, 404, "{r}");
    let (_, ctxs) = t.call("GET", "/api/v1/contexts", None).await;
    assert_eq!(ctxs["active"]["workspace"], ws2_id, "a rejected switch changes nothing");
    let _ = events.close(None).await;
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn acp_list_keeps_key_order_and_rows_for_none_one_and_many() {
    let t = start().await;
    let (st, rows) = t.call("GET", "/api/v1/models/acp", None).await;
    assert_eq!((st, rows), (200, json!([])));

    let mut registered = std::collections::BTreeMap::new();
    for n in 0..7 {
        let row = t.register_acp(&format!("Agent {n}")).await;
        registered.insert(row["id"].as_str().unwrap().to_string(), row);
        let (st, rows) = t.call("GET", "/api/v1/models/acp", None).await;
        assert_eq!(st, 200, "{rows}");
        // key order (a BTreeMap iterates like SQLite's ORDER BY key) and the very rows registration answered
        let expected: Vec<Value> = registered.values().cloned().collect();
        assert_eq!(rows, Value::Array(expected), "after {} registrations", n + 1);
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn package_file_paths_stay_capped_and_confined() {
    let t = start().await;
    let dir = tempfile::tempdir().unwrap();
    let huge = oversized_file(dir.path());
    let missing = dir.path().join("missing.minipkg");
    let escaping = format!("{}/../{}/missing.minipkg", dir.path().display(), dir.path().file_name().unwrap().to_string_lossy());

    // install
    for (path, want, msg) in [
        (json!("relative/../pkg.minipkg"), 400, "absolute"),
        (json!(huge), 400, "larger than 50 MB"),
        (json!(missing), 404, "not found"),
        (json!(escaping), 404, "not found"),
    ] {
        let (st, r) = t.call("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path } }))).await;
        assert_eq!(st, want, "install {path}: {r}");
        assert!(r["error"]["message"].as_str().unwrap().contains(msg), "install {path}: {r}");
    }
    // publish: the cap is now checked before the file is read (same answer parse_package gave after reading it)
    for (path, want, msg) in [
        (json!("relative/pkg.minipkg"), 400, "absolute"),
        (json!(huge), 400, "larger than 50 MB"),
        (json!(missing), 404, "not found"),
    ] {
        let (st, r) = t.call("POST", "/api/v1/packages/publish", Some(json!({ "path": path, "account": "acct_x" }))).await;
        assert_eq!(st, want, "publish {path}: {r}");
        assert!(r["error"]["message"].as_str().unwrap().contains(msg), "publish {path}: {r}");
    }
    // inspect: the same path rules
    for (path, want, msg) in [
        (json!("relative/pkg.minipkg"), 400, "absolute"),
        (json!(huge), 400, "larger than 50 MB"),
        (json!(missing), 404, "not found"),
    ] {
        let (st, r) = t.call("POST", "/api/v1/packages/inspect", Some(json!({ "path": path }))).await;
        assert_eq!(st, want, "inspect {path}: {r}");
        assert!(r["error"]["message"].as_str().unwrap().contains(msg), "inspect {path}: {r}");
    }
    t.host.stop().await.unwrap();
}

/// Requests/s and p50/p99 for `path` under `clients` concurrent keep-alive clients, `per_client` requests each.
fn load(base: &str, token: &str, method: &'static str, path: &str, body: Option<Value>, clients: usize, per_client: usize) -> (f64, Duration, Duration) {
    let url = format!("{base}{path}");
    let started = Instant::now();
    let handles: Vec<_> = (0..clients)
        .map(|_| {
            let (url, token, body) = (url.clone(), token.to_string(), body.clone());
            std::thread::spawn(move || {
                let a = agent();
                (0..per_client)
                    .map(|_| {
                        let t0 = Instant::now();
                        let (st, r) = call_with(&a, method, &url, &token, body.as_ref());
                        assert_eq!(st, 200, "{r}");
                        t0.elapsed()
                    })
                    .collect::<Vec<_>>()
            })
        })
        .collect();
    let mut lat: Vec<Duration> = handles.into_iter().flat_map(|h| h.join().unwrap()).collect();
    let wall = started.elapsed();
    lat.sort();
    let pct = |p: f64| lat[((lat.len() as f64 * p) as usize).min(lat.len() - 1)];
    (lat.len() as f64 / wall.as_secs_f64(), pct(0.50), pct(0.99))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "benchmark: run with --ignored --nocapture"]
async fn bench_hot_paths() {
    let t = start().await;
    for n in 0..20 {
        t.register_acp(&format!("Agent {n}")).await;
    }
    let (_, ctxs) = t.call("GET", "/api/v1/contexts", None).await;
    let active = json!({ "workspace": ctxs["active"]["workspace"] });
    let (base, shell) = (t.base.clone(), t.shell.clone());
    let report = tokio::task::spawn_blocking(move || {
        // warm-up
        load(&base, &shell, "GET", "/api/v1/models/acp", None, 8, 50);
        load(&base, &shell, "PUT", "/api/v1/contexts/active", Some(active.clone()), 8, 50);
        let acp = load(&base, &shell, "GET", "/api/v1/models/acp", None, 8, 500);
        let set = load(&base, &shell, "PUT", "/api/v1/contexts/active", Some(active.clone()), 8, 500);
        // both at once: what one endpoint costs the other when they share the workers
        let (b2, s2, a2) = (base.clone(), shell.clone(), active.clone());
        let mixed_set = std::thread::spawn(move || load(&b2, &s2, "PUT", "/api/v1/contexts/active", Some(a2), 4, 500));
        let mixed_acp = load(&base, &shell, "GET", "/api/v1/models/acp", None, 4, 500);
        let mixed_set = mixed_set.join().unwrap();
        [("GET /models/acp (20 rows)", acp), ("PUT /contexts/active", set), ("mixed: GET /models/acp", mixed_acp), ("mixed: PUT /contexts/active", mixed_set)]
    })
    .await
    .unwrap();
    for (name, (rps, p50, p99)) in report {
        println!("BENCH {name:<30} {rps:>8.0} req/s  p50 {:>7.3} ms  p99 {:>7.3} ms", p50.as_secs_f64() * 1e3, p99.as_secs_f64() * 1e3);
    }
    t.host.stop().await.unwrap();
}
