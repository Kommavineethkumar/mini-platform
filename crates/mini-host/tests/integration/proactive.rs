//! Proactive top-bar activities (AK18) on a real host (port 0): the install review's consent line, an app event that starts an
//! `island.activity`, the priority ceiling, Do Not Disturb (only `urgent` passes), per-app mute, the minimum interval and coalescing,
//! the person's settings (and what the host refuses to store), and `GET /api/v1/proactive` with the counters of what was held back.

use futures_util::StreamExt;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    pkgs: PathBuf,
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

fn pkg(dir: &Path, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{}.minipkg", manifest["id"].as_str().unwrap()));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
    ] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

/// An app with two alerts: a normal one on `done` and an urgent one on `down`, plus a schedule-triggered one.
fn manifest(id: &str) -> Value {
    json!({
        "schema": "mini.app/v1", "id": id, "name": "Alerty", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane", "full-page"]}],
        "actions": [{"id": format!("{id}.open.v1"), "title": "Open", "sideEffect": "none", "handler": "ui"}],
        "topbar": { "activities": [
            { "id": "done", "kind": "generic", "title": "{name} finished", "subtitle": "Took {secs} s", "priority": "normal", "privacy": "private", "expiresSec": 60,
              "compact": {"text": "Done: {name}"}, "actions": [{"id": "go", "label": "Open", "action": format!("{id}.open.v1"), "input": {"name": "{name}"}}],
              "triggers": [{"id": "ok", "on": "app:job.done", "minIntervalSec": 30}] },
            { "id": "down", "kind": "generic", "title": "Service down", "priority": "urgent", "expiresSec": 60,
              "triggers": [{"id": "d", "on": "app:svc.down", "minIntervalSec": 30}] },
            { "id": "sched", "kind": "generic", "title": "Routine failed", "priority": "high", "expiresSec": 60,
              "triggers": [{"id": "f", "on": "schedule", "schedule": "*", "when": "status=error", "minIntervalSec": 30}] }
        ] }
    })
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        let pkgs = dir.path().join("pkgs");
        std::fs::create_dir_all(&pkgs).unwrap();
        T { _dir: dir, host, shell, pkgs }
    }
    async fn get(&self, p: &str) -> (u16, Value) {
        call("GET", format!("{}{p}", self.host.url()), &self.shell, None).await
    }
    async fn post(&self, p: &str, body: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host.url()), &self.shell, Some(body)).await
    }
    async fn put(&self, p: &str, body: Value) -> (u16, Value) {
        call("PUT", format!("{}{p}", self.host.url()), &self.shell, Some(body)).await
    }
    /// Install and return the review's capability ids; `allow_alerts` decides whether the consent line is accepted.
    async fn install(&self, id: &str, allow_alerts: bool) -> Vec<String> {
        let file = pkg(&self.pkgs, &manifest(id));
        let (st, r) = self.post("/api/v1/apps/install", json!({ "source": { "kind": "file", "path": file }, "scope": { "kind": "user" } })).await;
        assert_eq!(st, 200, "{r}");
        assert_eq!(r["status"], "review", "{r}");
        let lines: Vec<String> = r["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect();
        let grants: Vec<&str> = if allow_alerts { lines.iter().map(String::as_str).collect() } else { vec![] };
        let (st, r) = self.post("/api/v1/apps/install/confirm", json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
        assert_eq!(st, 200, "{r}");
        lines
    }
    async fn token(&self, id: &str) -> String {
        let (st, r) = self.post(&format!("/api/v1/apps/{id}/token"), json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
    async fn event_as(&self, tok: &str, name: &str, data: Value) -> u16 {
        call("POST", format!("{}/api/v1/app-events", self.host.url()), tok, Some(json!({ "name": name, "data": data }))).await.0
    }
    async fn events(&self) -> mpsc::UnboundedReceiver<Value> {
        let url = format!("ws://{}/api/v1/events?token={}", self.host.addr, self.shell);
        let (mut ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        // The host says hello once it has subscribed this stream: what happens after it is not missed.
        assert!(ws.next().await.unwrap().unwrap().to_string().contains("hello"));
        let (tx, mut rx) = ws.split();
        let (etx, erx) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            let _keep = tx;
            while let Some(Ok(m)) = rx.next().await {
                if let Some(v) = m.to_text().ok().and_then(|t| serde_json::from_str::<Value>(t).ok()) {
                    if etx.send(v).is_err() {
                        break;
                    }
                }
            }
        });
        erx
    }
    async fn overview(&self) -> Value {
        let (st, r) = self.get("/api/v1/proactive").await;
        assert_eq!(st, 200, "{r}");
        r
    }
    fn dropped(o: &Value, app: &str, reason: &str) -> u64 {
        o["apps"].as_array().unwrap().iter().find(|a| a["appId"] == app).map_or(0, |a| a["dropped"][reason].as_u64().unwrap_or(0))
    }
}

/// The next `island.activity` event, or `None` if nothing comes within `ms`.
async fn next_activity(rx: &mut mpsc::UnboundedReceiver<Value>, ms: u64) -> Option<Value> {
    let deadline = Instant::now() + Duration::from_millis(ms);
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match tokio::time::timeout(left, rx.recv()).await {
            Ok(Some(v)) if v["type"] == "island.activity" => return Some(v),
            Ok(Some(_)) => continue,
            _ => return None,
        }
    }
}

const A: &str = "dev.test.alerty";
const B: &str = "dev.test.denied";

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_review_asks_and_an_app_event_starts_a_card_made_from_the_manifest() {
    let t = T::start().await;
    let lines = t.install(A, true).await;
    assert!(lines.contains(&"topbar.alerts".to_string()), "the install review carries the consent line: {lines:?}");
    let tok = t.token(A).await;
    let mut ev = t.events().await;
    assert_eq!(t.event_as(&tok, "job.done", json!({ "name": "export", "secs": 12 })).await, 200);
    let e = next_activity(&mut ev, 5000).await.expect("an activity starts");
    assert_eq!(e["op"], "start");
    assert_eq!(e["appId"], A);
    let a = &e["activity"];
    assert_eq!(a["title"], "export finished");
    assert_eq!(a["subtitle"], "Took 12 s");
    assert_eq!(a["priority"], "normal");
    assert_eq!(a["compact"]["text"], "Done: export");
    assert_eq!(a["actions"][0], json!({ "id": "go", "label": "Open", "action": format!("{A}.open.v1"), "input": { "name": "export" } }));
    assert_eq!(a["proactive"], json!({ "activity": "done", "trigger": "ok", "privacy": "private" }));
    assert!(a["id"].as_str().unwrap().starts_with("p.done."), "{a}");
    let (now, exp) = (a["startedAt"].as_i64().unwrap(), a["expiresAt"].as_i64().unwrap());
    assert_eq!(exp - now, 60_000);
    assert_eq!(a["staleAt"].as_i64().unwrap() - now, 30_000);

    // A second event inside minIntervalSec is held back and counted; the overview says so.
    assert_eq!(t.event_as(&tok, "job.done", json!({ "name": "export", "secs": 13 })).await, 200);
    assert!(next_activity(&mut ev, 700).await.is_none(), "inside minIntervalSec nothing starts");
    let o = t.overview().await;
    assert_eq!(T::dropped(&o, A, "interval"), 1, "{o}");
    let row = o["apps"].as_array().unwrap().iter().find(|a| a["appId"] == A).unwrap();
    assert_eq!(row["consent"], true);
    assert_eq!(row["live"], 1);
    assert_eq!(row["activities"].as_array().unwrap().len(), 3);
    assert_eq!(row["activities"][0]["triggers"][0]["on"], "app:job.done");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn without_consent_nothing_starts_and_the_other_app_is_not_affected() {
    let t = T::start().await;
    t.install(B, false).await;
    t.install(A, true).await;
    let (tb, ta) = (t.token(B).await, t.token(A).await);
    let mut ev = t.events().await;
    assert_eq!(t.event_as(&tb, "job.done", json!({ "name": "x", "secs": 1 })).await, 200);
    assert!(next_activity(&mut ev, 700).await.is_none(), "the person did not allow alerts for this app");
    assert_eq!(T::dropped(&t.overview().await, B, "no_consent"), 1);
    assert_eq!(t.event_as(&ta, "job.done", json!({ "name": "y", "secs": 1 })).await, 200);
    let e = next_activity(&mut ev, 5000).await.expect("the app that was allowed still starts");
    assert_eq!(e["appId"], A);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn urgent_is_lowered_to_high_unless_the_person_allows_it_and_only_urgent_passes_do_not_disturb() {
    let t = T::start().await;
    t.install(A, true).await;
    let tok = t.token(A).await;
    let mut ev = t.events().await;

    // A third-party app asking for urgent gets high.
    t.event_as(&tok, "svc.down", json!({})).await;
    let e = next_activity(&mut ev, 5000).await.expect("starts");
    assert_eq!(e["activity"]["priority"], "high", "{e}");

    // Do Not Disturb is on: a high alert is held back and counted.
    let (st, r) = t.put("/api/v1/settings", json!({ "dnd.enabled": true })).await;
    assert_eq!(st, 200, "{r}");
    t.event_as(&tok, "job.done", json!({ "name": "n", "secs": 1 })).await;
    assert!(next_activity(&mut ev, 700).await.is_none());
    assert_eq!(T::dropped(&t.overview().await, A, "dnd"), 1);
    assert_eq!(t.overview().await["dnd"], true);

    // Allow urgent for the app: the same trigger (after its interval is not in the way, a fresh one) passes DND as urgent.
    let (st, r) = t.put("/api/v1/settings", json!({ "topbar.alerts": { A: { "urgent": true } } })).await;
    assert_eq!(st, 200, "{r}");
    // `svc.down` last started a moment ago: its minimum interval still applies, even to urgent.
    t.event_as(&tok, "svc.down", json!({})).await;
    assert!(next_activity(&mut ev, 700).await.is_none());
    assert_eq!(T::dropped(&t.overview().await, A, "interval"), 1);

    // Do Not Disturb off again.
    t.put("/api/v1/settings", json!({ "dnd.enabled": false })).await;
    assert_eq!(t.overview().await["dnd"], false);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn urgent_alerts_the_person_allowed_come_through_do_not_disturb() {
    let t = T::start().await;
    t.install(A, true).await;
    let tok = t.token(A).await;
    let mut ev = t.events().await;
    t.put("/api/v1/settings", json!({ "dnd.enabled": true, "topbar.alerts": { A: { "urgent": true } } })).await;
    t.event_as(&tok, "svc.down", json!({})).await;
    let e = next_activity(&mut ev, 5000).await.expect("urgent passes Do Not Disturb");
    assert_eq!(e["activity"]["priority"], "urgent", "{e}");
    // A timed Do Not Disturb that has run out is not Do Not Disturb.
    t.put("/api/v1/settings", json!({ "dnd.enabled": false, "dnd.until": mini_contract::now_ms() - 1000 })).await;
    assert_eq!(t.overview().await["dnd"], false);
    t.put("/api/v1/settings", json!({ "dnd.until": mini_contract::now_ms() + 3_600_000 })).await;
    assert_eq!(t.overview().await["dnd"], true);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_muted_app_and_a_switched_off_trigger_start_nothing() {
    let t = T::start().await;
    t.install(A, true).await;
    let tok = t.token(A).await;
    let mut ev = t.events().await;
    t.put("/api/v1/settings", json!({ "topbar.alerts": { A: { "muted": true } } })).await;
    t.event_as(&tok, "job.done", json!({ "name": "n", "secs": 1 })).await;
    assert!(next_activity(&mut ev, 700).await.is_none());
    assert_eq!(T::dropped(&t.overview().await, A, "muted"), 1);
    // Unmute, but switch the single trigger off.
    t.put("/api/v1/settings", json!({ "topbar.alerts": { A: { "off": ["done/ok"] } } })).await;
    t.event_as(&tok, "job.done", json!({ "name": "n", "secs": 1 })).await;
    assert!(next_activity(&mut ev, 700).await.is_none());
    let o = t.overview().await;
    assert_eq!(T::dropped(&o, A, "trigger_off"), 1);
    assert_eq!(o["apps"][0]["activities"][0]["triggers"][0]["off"], true);
    // Switch it on again: it starts.
    t.put("/api/v1/settings", json!({ "topbar.alerts": null })).await;
    t.event_as(&tok, "job.done", json!({ "name": "n", "secs": 1 })).await;
    assert!(next_activity(&mut ev, 5000).await.is_some());
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_host_refuses_settings_it_cannot_read_and_an_event_that_does_not_match_does_nothing() {
    let t = T::start().await;
    t.install(A, true).await;
    let tok = t.token(A).await;
    let mut ev = t.events().await;
    for bad in [json!({ "dnd.enabled": "yes" }), json!({ "dnd.until": "tomorrow" }), json!({ "topbar.alerts": [] }), json!({ "topbar.alerts": { A: { "muted": "yes" } } }), json!({ "topbar.alerts": { A: { "loud": true } } })] {
        let (st, r) = t.put("/api/v1/settings", bad.clone()).await;
        assert_eq!(st, 400, "{bad} -> {r}");
    }
    t.event_as(&tok, "something.else", json!({})).await;
    assert!(next_activity(&mut ev, 600).await.is_none(), "no trigger listens to it");
    // Only an app sends app events, and the overview is for the shell.
    assert_eq!(call("GET", format!("{}/api/v1/proactive", t.host.url()), &tok, None).await.0, 403);
    let _ = t.host.stop().await;
}
