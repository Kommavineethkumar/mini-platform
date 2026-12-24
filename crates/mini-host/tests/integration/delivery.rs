//! Native notification delivery end to end (P3d): a real host, the sink side played by the test. Settings come in through
//! `PUT /api/v1/settings`, events through the host's own `emit`, the desktop's window report through `Delivery::set_windows`.

use mini_contract::Event;
use mini_host::delivery::Outgoing;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::sync::broadcast::Receiver;

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    // role "desktop": the notification endpoints are for the desktop only
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).role("desktop").build().unwrap().serve().await.unwrap();
    T { _dir: dir, host }
}

async fn call(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let auth = format!("Bearer {token}");
        let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
            let res = match method {
                "GET" => a.get(&url).header("Authorization", &auth).call(),
                "PUT" => a.put(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body_bytes.clone()),
                _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body_bytes.clone()),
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
    async fn settings(&self, v: Value) {
        let (st, r) = call("PUT", format!("{}/api/v1/settings", self.host.url()), self.host.shell_token.clone(), Some(v)).await;
        assert_eq!(st, 200, "{r}");
    }
    async fn status(&self) -> Value {
        let (st, r) = call("GET", format!("{}/api/v1/notifications", self.host.url()), self.host.shell_token.clone(), None).await;
        assert_eq!(st, 200, "{r}");
        r
    }
    fn toast(&self, text: &str, deliver: bool) {
        let mut p = json!({"appId": "dev.mini.mail", "text": text, "action": null});
        if deliver {
            p["deliver"] = json!(true);
        }
        self.host.env().emit(Event::new("toast", p).for_app("dev.mini.mail"));
    }
}

async fn next_show(rx: &mut Receiver<Outgoing>, within_ms: u64) -> Option<mini_host::delivery::Notification> {
    let end = tokio::time::Instant::now() + Duration::from_millis(within_ms);
    loop {
        match tokio::time::timeout_at(end, rx.recv()).await {
            Ok(Ok(Outgoing::Show(n))) => return Some(n),
            Ok(Ok(_)) => continue,
            _ => return None,
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_deliverable_toast_reaches_the_sink_only_when_allowed_and_nobody_is_looking() {
    let t = start().await;
    let d = t.host.delivery();
    let mut rx = d.subscribe();

    // Off by default: nothing, even with no window.
    assert_eq!(t.status().await["enabled"], false);
    t.toast("Build finished", true);
    assert!(next_show(&mut rx, 2_500).await.is_none(), "notifications are off until the person turns them on");

    // On: the first use asks the OS for permission, then a toast marked `deliver` is shown at glance level.
    t.settings(json!({"notifications.enabled": true})).await;
    let end = tokio::time::Instant::now() + Duration::from_secs(3);
    let mut asked = false;
    while let Ok(Ok(m)) = tokio::time::timeout_at(end, rx.recv()).await {
        if m == Outgoing::Authorize {
            asked = true;
            break;
        }
    }
    assert!(asked, "turning notifications on asks the OS once");
    t.toast("not marked", false);
    assert!(next_show(&mut rx, 2_500).await.is_none(), "a toast without `deliver` stays in the window");
    t.toast("Build finished", true);
    let n = next_show(&mut rx, 4_000).await.expect("delivered");
    assert_eq!((n.title.as_str(), n.body.as_str()), ("dev.mini.mail", "1 new notification"), "glance: the app and a neutral line, never the text");
    assert!(!n.body.contains("Build"));

    // A click on it opens the app's view (the ordinary `view.open` event).
    let mut events = d.events();
    assert!(d.clicked(&n.id));
    let ev = loop {
        let e = tokio::time::timeout(Duration::from_secs(2), events.recv()).await.unwrap().unwrap();
        if e.kind == "view.open" {
            break e;
        }
    };
    assert_eq!(ev.payload["appId"], "dev.mini.mail");
    assert!(!d.clicked("n-unknown"));

    // Mini is focused: nothing (a different app so it does not coalesce with the banner above).
    d.set_windows(1, true);
    t.host.env().emit(Event::new("toast", json!({"appId": "dev.mini.chat", "text": "x", "deliver": true})).for_app("dev.mini.chat"));
    assert!(next_show(&mut rx, 2_500).await.is_none(), "never notify for what the person is looking at");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn details_follow_the_setting_and_the_status_reports_the_choices() {
    let t = start().await;
    let d = t.host.delivery();
    let mut rx = d.subscribe();
    t.settings(json!({"notifications.enabled": true, "notifications.details": true, "notifications.apps": {"dev.mini.mail": {"details": true}}})).await;
    let s = t.status().await;
    assert_eq!((s["enabled"].clone(), s["details"].clone(), s["detailsLocked"].clone(), s["dndMirror"].clone()), (json!(true), json!(true), json!(false), json!(true)));
    t.toast("Alice sent you the plan", true);
    let n = next_show(&mut rx, 4_000).await.expect("delivered");
    assert_eq!(n.body, "Alice sent you the plan");
    // Mini's own Do Not Disturb (lane P3b's keys) holds a normal notification back
    t.settings(json!({"dnd.enabled": true})).await;
    t.host.env().emit(Event::new("toast", json!({"appId": "dev.mini.mail", "text": "again", "deliver": true})).for_app("dev.mini.mail"));
    assert!(next_show(&mut rx, 2_500).await.is_none());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_test_notification_works_from_settings() {
    let t = start().await;
    let mut rx = t.host.delivery().subscribe();
    let (st, r) = call("POST", format!("{}/api/v1/notifications/test", t.host.url()), t.host.shell_token.clone(), Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");
    let n = next_show(&mut rx, 2_000).await.expect("test notification");
    assert_eq!(n.body, "This is a test notification");
}

/// `notify/dnd` tells an app whether its own notices show outside Mini's window, so one that promises to tell the person something
/// (a watched page) can say where. The answer is the app's own: another app's switch says nothing about it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_app_can_ask_whether_its_notices_show_outside_the_window() {
    let t = start().await;
    let id = "dev.test.watcher";
    let file = t._dir.path().join("watcher.minipkg");
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Watcher", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"},
        "description": "Asks where its notices go.", "icon": "icon.svg", "category": "productivity", "audience": "any",
        "entry": {"ui": "ui/index.html"}, "minHost": "0.1.0", "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "notify", "reason": "Tell you things"}],
    });
    {
        use std::io::Write;
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&file).unwrap());
        for (name, body) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"/>".into())] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    let post = |path: String, token: String, body: Value| call("POST", format!("{}{path}", t.host.url()), token, Some(body));
    let shell = t.host.shell_token.clone();
    let (st, r) = post("/api/v1/apps/install".into(), shell.clone(), json!({ "source": { "kind": "file", "path": file }, "scope": { "kind": "user" } })).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let grants: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
        let (st, r) = post("/api/v1/apps/install/confirm".into(), shell.clone(), json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
        assert_eq!(st, 200, "{r}");
    }
    let (_, r) = post(format!("/api/v1/apps/{id}/token"), shell.clone(), json!({ "instance": "i1" })).await;
    let app = r["token"].as_str().unwrap().to_string();
    let outside = || async {
        let (st, r) = post("/api/v1/cap/notify/dnd".into(), app.clone(), json!({})).await;
        assert_eq!(st, 200, "{r}");
        r["outside"].clone()
    };
    assert_eq!(outside().await, json!(false), "off on a desktop until the person turns notifications on");
    t.settings(json!({"notifications.enabled": true})).await;
    assert_eq!(outside().await, json!(false), "an app that is not Mini's own waits for its own switch");
    t.settings(json!({"notifications.apps": {"dev.mini.mail": {"enabled": true}}})).await;
    assert_eq!(outside().await, json!(false), "another app's switch is not its own");
    t.settings(json!({"notifications.apps": {id: {"enabled": true}}})).await;
    assert_eq!(outside().await, json!(true));
}
