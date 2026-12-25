//! `host.metrics` (CONTRACT § 3.13) through a real host on port 0: the grant and the `manage` constraint are enforced, a snapshot
//! describes only Mini (every process traces back to the host), the rate limit answers 409 with a retry time, and the cache
//! actions refuse anything but the `caches` category.

use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    pkgs: PathBuf,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    T { _dir: dir, host, pkgs }
}

async fn post(url: String, token: String, body: Value) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let mut resp = a.post(&url).header("Authorization", &format!("Bearer {token}")).header("Content-Type", "application/json").send(serde_json::to_vec(&body).unwrap()).unwrap();
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[derive(Clone, Copy)]
enum Ask {
    /// Does not declare host.metrics at all.
    Nothing,
    /// Declares it read-only and the person approves.
    ReadOnly,
    /// Declares it with `manage: true` and the person approves.
    Manage,
    /// Declares it but the person does not approve.
    Declined,
}

fn pkg(dir: &Path, id: &str, ask: Ask) -> PathBuf {
    let caps = match ask {
        Ask::Nothing => json!([{"id": "storage.kv", "reason": "x"}]),
        Ask::ReadOnly | Ask::Declined => json!([{"id": "host.metrics", "reason": "See Mini's resource use"}]),
        Ask::Manage => json!([{"id": "host.metrics", "manage": true, "reason": "See Mini's resource use and clear its caches"}]),
    };
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": format!("App {id}"), "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [], "capabilities": caps
    });
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

impl T {
    async fn post(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        post(format!("{}{p}", self.host.url()), tok.to_string(), body).await
    }
    /// Install, return the app token and the install review text for host.metrics.
    async fn app(&self, id: &str, ask: Ask) -> (String, String) {
        let shell = self.host.shell_token.clone();
        let path = pkg(&self.pkgs, id, ask);
        let (st, r) = self.post("/api/v1/apps/install", &shell, json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } })).await;
        assert_eq!(st, 200, "{r}");
        let mut label = String::new();
        if r["status"] == "review" {
            label = r["review"]["capabilities"].as_array().into_iter().flatten().find(|c| c["id"] == "host.metrics").map(|c| c.to_string()).unwrap_or_default();
            let grants: Vec<&str> = match ask {
                Ask::Declined | Ask::Nothing => vec!["storage.kv"],
                _ => vec!["host.metrics"],
            };
            let (st, r) = self.post("/api/v1/apps/install/confirm", &shell, json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
            assert_eq!(st, 200, "{r}");
        }
        let (st, r) = self.post(&format!("/api/v1/apps/{id}/token"), &shell, json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        (r["token"].as_str().unwrap().to_string(), label)
    }
    async fn m(&self, tok: &str, op: &str, body: Value) -> (u16, Value) {
        self.post(&format!("/api/v1/cap/host.metrics/{op}"), tok, body).await
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn grant_manage_and_scope() {
    let t = start().await;

    // Not declared / not approved are refused with the contract's two codes.
    let (none, _) = t.app("dev.test.none", Ask::Nothing).await;
    let (st, r) = t.m(&none, "snapshot", json!({})).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_declared")), "{r}");
    let (declined, _) = t.app("dev.test.declined", Ask::Declined).await;
    let (st, r) = t.m(&declined, "snapshot", json!({})).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_granted")), "{r}");
    // The shell token is not an app.
    let (st, _) = t.m(&t.host.shell_token.clone(), "snapshot", json!({})).await;
    assert_eq!(st, 403);

    // Read-only: snapshot works, history works, but opening and clearing need `manage`.
    let (ro, label) = t.app("dev.test.readonly", Ask::ReadOnly).await;
    assert!(label.contains("never other programs"), "the review says Mini only: {label}");
    let (st, snap) = t.m(&ro, "snapshot", json!({ "wait": true })).await;
    assert_eq!(st, 200, "{snap}");
    assert_eq!(snap["host"]["pid"], std::process::id());
    assert!(snap["totals"]["rssBytes"].as_u64().unwrap() > 0);
    assert!(snap["disk"]["scannedAt"].as_i64().is_some(), "wait:true holds the answer until the disk is counted");
    assert_eq!(snap["disk"]["categories"].as_array().unwrap().len(), 7);
    for op in ["reveal", "clearCache"] {
        let (st, r) = t.m(&ro, op, json!({ "category": "caches" })).await;
        assert_eq!(st, 403, "{op}: {r}");
    }
    let (st, h) = t.m(&ro, "history", json!({})).await;
    assert_eq!(st, 200, "{h}");
    assert!(h["samples"].as_array().is_some());
    let (st, _) = t.m(&ro, "format", json!({})).await;
    assert_eq!(st, 404);

    // Every process in the answer is the host or traces back to it: nothing of the person's other programs.
    let me = std::process::id();
    let mut pids: Vec<u64> = Vec::new();
    for g in snap["groups"].as_array().unwrap() {
        for p in g["procs"].as_array().unwrap() {
            if let Some(pid) = p["pid"].as_u64() {
                pids.push(pid);
            }
        }
    }
    assert!(pids.contains(&(me as u64)), "the host itself is listed");
    #[cfg(target_os = "linux")]
    for pid in pids {
        let mut cur = pid;
        let mut ok = cur == me as u64;
        for _ in 0..64 {
            if ok || cur <= 1 {
                break;
            }
            // Another test's program can end between the answer and this look: then there is nothing left to trace.
            let Ok(stat) = std::fs::read_to_string(format!("/proc/{cur}/stat")) else {
                ok = true;
                break;
            };
            // ppid is the 4th field, after the parenthesised name.
            cur = stat.rsplit(')').next().and_then(|s| s.split_whitespace().nth(1)).and_then(|s| s.parse().ok()).unwrap_or(0);
            ok = cur == me as u64;
        }
        assert!(ok, "pid {pid} does not descend from the host");
    }

    // With `manage`: only the caches category, and the folder is the host's own choice.
    let (mg, label) = t.app("dev.test.manage", Ask::Manage).await;
    assert!(label.contains("clear"), "the review says it can clear caches: {label}");
    for bad in [json!({}), json!({ "category": "data" }), json!({ "category": "engines" }), json!({ "category": "../../etc" }), json!({ "path": "/tmp", "category": "data" })] {
        let (st, r) = t.m(&mg, "clearCache", bad.clone()).await;
        assert_eq!(st, 400, "{bad} → {r}");
        let (st, r) = t.m(&mg, "reveal", bad.clone()).await;
        assert_eq!(st, 400, "{bad} → {r}");
    }
    let (st, r) = t.m(&mg, "clearCache", json!({ "category": "caches" })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["folders"], 0, "a fresh profile has nothing to clear");
    assert_eq!(r["freedBytes"], 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rate_limited_with_a_retry_time() {
    let t = start().await;
    let (ro, _) = t.app("dev.test.fast", Ask::ReadOnly).await;
    let (other, _) = t.app("dev.test.calm", Ask::ReadOnly).await;
    let mut limited = None;
    for i in 0..60 {
        let (st, r) = t.m(&ro, "snapshot", json!({})).await;
        if st != 200 {
            limited = Some((i, st, r));
            break;
        }
    }
    let (i, st, r) = limited.expect("60 quick calls must hit the limit");
    assert!(i <= 41, "limited after {i} calls");
    assert_eq!(st, 409, "{r}");
    assert_eq!(r["error"]["code"], "conflict");
    assert_eq!(r["error"]["detail"]["reason"], "rate_limited");
    assert!(r["error"]["detail"]["retryAfterMs"].as_u64().unwrap() > 0);
    // One app's burst does not slow another.
    let (st, r) = t.m(&other, "snapshot", json!({})).await;
    assert_eq!(st, 200, "{r}");
}
