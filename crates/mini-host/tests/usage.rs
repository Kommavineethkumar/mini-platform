//! Local usage counters for widget suggestions (AK10, D29, D32): counts only, kept on the device, off switch that clears them.
//! Real host on port 0 with a temp profile.

use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::time::Duration;

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    T { _dir: dir, host, shell }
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
                "DELETE" => a.delete(&url).header("Authorization", &token).call(),
                "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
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

impl T {
    async fn go(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), &self.shell, body).await
    }
    async fn focus(&self) -> Value {
        let (st, r) = self.go("GET", "/api/v1/usage", None).await;
        assert_eq!(st, 200, "{r}");
        r["focus"].clone()
    }
    async fn record(&self, app: &str, action: Option<&str>) -> Value {
        let (st, r) = self.go("POST", "/api/v1/usage/record", Some(json!({ "app": app, "action": action }))).await;
        assert_eq!(st, 200, "{r}");
        r
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn counts_opens_and_actions_and_nothing_else() {
    let t = start().await;
    for _ in 0..3 {
        assert_eq!(t.record("dev.mini.notes", None).await["recorded"], true);
    }
    t.record("dev.mini.notes", Some("notes.search.v1")).await;
    t.record("dev.mini.notes", Some("notes.search.v1")).await;
    t.record("dev.mini.terminal", None).await;

    let (st, r) = t.go("GET", "/api/v1/usage", None).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["enabled"].clone(), r["proactive"].clone()), (json!(true), json!(true)), "on by default, and no org says otherwise");
    assert_eq!(r["apps"][0], json!({ "app": "dev.mini.notes", "opens": 3, "actions": [{ "action": "notes.search.v1", "count": 2 }] }));
    assert_eq!(r["apps"][1], json!({ "app": "dev.mini.terminal", "opens": 1, "actions": [] }));

    // The whole answer holds only ids and numbers: no title, text or url can be in it. Walk it and check every leaf.
    fn leaves(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::Object(o) => o.iter().for_each(|(k, v)| { out.push(k.clone()); leaves(v, out) }),
            Value::Array(a) => a.iter().for_each(|v| leaves(v, out)),
            Value::String(s) => out.push(s.clone()),
            _ => {}
        }
    }
    let mut words = Vec::new();
    leaves(&r["apps"], &mut words);
    let allowed = ["app", "opens", "actions", "action", "count", "dev.mini.notes", "dev.mini.terminal", "notes.search.v1"];
    assert!(words.iter().all(|w| allowed.contains(&w.as_str())), "unexpected content in the counters: {words:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ids_only_and_only_the_shell_may_record() {
    let t = start().await;
    for bad in [json!({ "app": "" }), json!({ "app": "Notes: my salary notes" }), json!({ "app": "dev.mini.notes", "action": "open https://x.test/?q=secret" }), json!({})] {
        let (st, r) = t.go("POST", "/api/v1/usage/record", Some(bad.clone())).await;
        assert_eq!(st, 400, "{bad}: {r}");
    }
    let (st, _) = call("POST", format!("{}/api/v1/usage/record", t.host.url()), "not-a-token", Some(json!({ "app": "dev.mini.notes" }))).await;
    assert_eq!(st, 401);
    let (_, r) = t.go("GET", "/api/v1/usage", None).await;
    assert_eq!(r["apps"], json!([]), "refused records leave nothing behind");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn switching_it_off_stops_counting_and_clears_what_was_counted() {
    let t = start().await;
    let (_, s) = t.go("GET", "/api/v1/settings", None).await;
    assert_eq!(s["dashboard.suggestions.usage"], true, "on by default");
    t.record("dev.mini.notes", None).await;
    t.record("dev.mini.notes", Some("notes.search.v1")).await;
    assert_eq!(t.go("GET", "/api/v1/usage", None).await.1["apps"].as_array().unwrap().len(), 1);

    let (st, s) = t.go("PUT", "/api/v1/settings", Some(json!({ "dashboard.suggestions.usage": false }))).await;
    assert_eq!(st, 200, "{s}");
    assert_eq!(s["dashboard.suggestions.usage"], false);
    let (_, r) = t.go("GET", "/api/v1/usage", None).await;
    assert_eq!((r["enabled"].clone(), r["apps"].clone()), (json!(false), json!([])), "the counters are gone");
    assert_eq!(t.record("dev.mini.notes", None).await["recorded"], false, "nothing is counted while it is off");
    assert_eq!(t.go("GET", "/api/v1/usage", None).await.1["apps"], json!([]));

    // Back on: a fresh start, nothing from before.
    t.go("PUT", "/api/v1/settings", Some(json!({ "dashboard.suggestions.usage": true }))).await;
    assert_eq!(t.go("GET", "/api/v1/usage", None).await.1["apps"], json!([]));
    assert_eq!(t.record("dev.mini.notes", None).await["recorded"], true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn clear_deletes_without_switching_off() {
    let t = start().await;
    t.record("dev.mini.notes", None).await;
    let (st, r) = t.go("DELETE", "/api/v1/usage", None).await;
    assert_eq!((st, r["cleared"].clone()), (200, json!(true)));
    let (_, r) = t.go("GET", "/api/v1/usage", None).await;
    assert_eq!((r["enabled"].clone(), r["apps"].clone()), (json!(true), json!([])));
}

/// Suggestions stop while Mini's Do Not Disturb is on: `GET /api/v1/usage` says `focus` from `proactive::dnd_active`, the same
/// answer top-bar alerts and native notifications use (`dnd.enabled`, or `dnd.until` still ahead).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn do_not_disturb_closes_the_suggestion_gate_with_the_one_dnd_reader() {
    let t = start().await;
    assert_eq!(t.focus().await, json!(false), "off by default");
    let (st, r) = t.go("PUT", "/api/v1/settings", Some(json!({ "dnd.enabled": true }))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.focus().await, json!(true));
    t.go("PUT", "/api/v1/settings", Some(json!({ "dnd.enabled": false }))).await;
    assert_eq!(t.focus().await, json!(false));
    // A timed Do Not Disturb counts while it is ahead and stops by itself.
    t.go("PUT", "/api/v1/settings", Some(json!({ "dnd.until": mini_contract::now_ms() + 3_600_000 }))).await;
    assert_eq!(t.focus().await, json!(true));
    t.go("PUT", "/api/v1/settings", Some(json!({ "dnd.until": mini_contract::now_ms() - 1000 }))).await;
    assert_eq!(t.focus().await, json!(false), "a Do Not Disturb that has run out is not Do Not Disturb");
}
