//! `shell.sidebar` (CONTRACT § 3.4): set/upsert/remove/list with an app token, validation, per-workspace
//! storage, the shell's `GET /api/v1/sidebar`, the `sidebar.changed` event and clean-up. Real host on port 0.

use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    dir: PathBuf,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    T { _dir: dir, host, shell, dir: pkgs }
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
    async fn get(&self, p: &str, tok: &str) -> (u16, Value) {
        call("GET", format!("{}{p}", self.host.url()), tok, None).await
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host.url()), tok, Some(body)).await
    }
    async fn install(&self, id: &str, declare: bool) {
        let pkg = pkg(&self.dir, id, declare);
        let (st, r) = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r["review"]["id"], "grants": ["storage.kv", "shell.sidebar"] })).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    async fn app_token(&self, id: &str) -> String {
        let (st, r) = self.post(&format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
    async fn sb(&self, tok: &str, op: &str, body: Value) -> (u16, Value) {
        self.post(&format!("/api/v1/cap/shell.sidebar/{op}"), tok, body).await
    }
    async fn shell_entries(&self) -> Vec<Value> {
        let (st, r) = self.get("/api/v1/sidebar?context=current", &self.shell).await;
        assert_eq!(st, 200, "{r}");
        r["entries"].as_array().cloned().unwrap()
    }
}

fn pkg(dir: &Path, id: &str, declare: bool) -> PathBuf {
    let caps = if declare { json!([{"id": "storage.kv", "reason": "x"}, {"id": "shell.sidebar", "reason": "Show chats in the sidebar"}]) } else { json!([{"id": "storage.kv", "reason": "x"}]) };
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": format!("App {id}"), "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [],
        "capabilities": caps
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

const A: &str = "dev.test.alpha";
const B: &str = "dev.test.beta";

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn set_upsert_remove_list_and_shell_view() {
    let t = start().await;
    t.install(A, true).await;
    t.install(B, true).await;
    let ta = t.app_token(A).await;
    let tb = t.app_token(B).await;

    let (st, r) = t
        .sb(&ta, "set", json!({ "entries": [
            { "id": "c1", "kind": "chat", "title": "  Plan the launch  ", "lastActiveAt": 1_730_000_000_000i64, "state": { "agent": true, "unread": true, "asks": true, "sharing": true, "badge": 2 }, "junk": "dropped" },
            { "id": "r1", "kind": "run", "title": "Summarise PRs", "parentId": "c1", "icon": "icons/run.svg", "actions": [{ "id": "stop", "label": "Stop", "destructive": true }] },
            { "id": "t1", "kind": "tab", "title": "Example", "url": "https://example.com/a", "group": { "id": "g1", "title": "Research", "color": "purple" }, "pinned": true, "order": 2 }
        ]}))
        .await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["count"], 3);

    let (_, l) = t.sb(&ta, "list", json!({})).await;
    let list = l["entries"].as_array().unwrap();
    assert_eq!(list.len(), 3);
    assert_eq!(list[0]["title"], "Plan the launch", "trimmed");
    assert!(list[0].get("junk").is_none(), "unknown fields are dropped");
    assert_eq!(list[0]["state"]["badge"], 2);
    assert_eq!(list[0]["state"]["asks"], true, "an agent that asks the person keeps the flag (orca-attention-session)");
    assert_eq!(list[0]["state"]["sharing"], true, "a row that shares the screen keeps the flag (presenting-indicator)");
    assert_eq!(list[1]["parentId"], "c1");
    assert_eq!(list[2]["group"]["color"], "purple");

    // Upsert merges by id (replace c1, add c2); remove drops ids.
    let (st, r) = t.sb(&ta, "upsert", json!({ "entries": [{ "id": "c1", "kind": "chat", "title": "Plan the launch v2" }, { "id": "c2", "kind": "chat", "title": "Second" }] })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["count"], 4);
    let (_, l) = t.sb(&ta, "list", json!({})).await;
    assert_eq!(l["entries"][0]["title"], "Plan the launch v2");
    assert!(l["entries"][0].get("state").is_none(), "upsert replaces the whole entry");
    let (st, r) = t.sb(&ta, "remove", json!({ "ids": ["r1", "nope"] })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["count"], 3);

    // Another app sees only its own entries.
    let (_, l) = t.sb(&tb, "list", json!({})).await;
    assert_eq!(l["entries"].as_array().unwrap().len(), 0);
    t.sb(&tb, "set", json!({ "entries": [{ "id": "s1", "kind": "session", "title": "zsh · mini", "icon": "icon.svg" }] })).await;

    // The shell sees every app's entries for the active context, tagged with appId; package icons get a URL.
    let all = t.shell_entries().await;
    assert_eq!(all.len(), 4);
    let s1 = all.iter().find(|e| e["id"] == "s1").unwrap();
    assert_eq!(s1["appId"], B);
    let (_, app) = t.get(&format!("/api/v1/apps/{B}"), &t.shell).await;
    assert_eq!(s1["iconUrl"], format!("/apps/{B}/1.0.0~{}/icon.svg", app["sha256"].as_str().unwrap()));
    assert!(all.iter().filter(|e| e["appId"] == A).count() == 3);

    // Apps cannot read the shell endpoint.
    let (st, _) = t.get("/api/v1/sidebar", &ta).await;
    assert_eq!(st, 403);
    // The shell token cannot publish entries.
    let (st, _) = t.sb(&t.shell, "set", json!({ "entries": [] })).await;
    assert_eq!(st, 403);
    // `set` with nothing clears.
    let (st, r) = t.sb(&tb, "set", json!({ "entries": [] })).await;
    assert_eq!((st, r["count"].as_i64()), (200, Some(0)));
    assert_eq!(t.shell_entries().await.len(), 3);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn validation() {
    let t = start().await;
    t.install(A, true).await;
    let tok = t.app_token(A).await;
    let bad = [
        json!({ "id": "x", "kind": "window", "title": "t" }),
        json!({ "id": "x", "kind": "tab" }),
        json!({ "id": "", "kind": "tab", "title": "t" }),
        json!({ "id": "x".repeat(201), "kind": "tab", "title": "t" }),
        json!({ "id": "x", "kind": "tab", "title": "t", "url": "javascript:alert(1)" }),
        json!({ "id": "x", "kind": "tab", "title": "t", "icon": "../../etc/passwd" }),
        json!({ "id": "x", "kind": "tab", "title": "t", "icon": "https://evil.example/x.png" }),
        json!({ "id": "x", "kind": "tab", "title": "t", "icon": format!("data:image/png;base64,{}", "A".repeat(9000)) }),
        json!({ "id": "x", "kind": "tab", "title": "t", "thumbnail": "data:image/svg+xml,<svg/>" }),
        json!({ "id": "x", "kind": "tab", "title": "t", "thumbnail": format!("data:image/png;base64,{}", "A".repeat(70_000)) }),
        json!({ "id": "x", "kind": "tab", "title": "t", "openedAt": -5 }),
        json!({ "id": "x", "kind": "tab", "title": "t", "group": { "id": "g" } }),
        json!({ "id": "x", "kind": "tab", "title": "t", "group": { "id": "g", "title": "G", "color": "url(x)" } }),
        json!({ "id": "x", "kind": "tab", "title": "t", "state": { "badge": "too long badge" } }),
        json!({ "id": "x", "kind": "tab", "title": "t", "actions": [{ "id": "a" }] }),
    ];
    for e in bad {
        let (st, r) = t.sb(&tok, "set", json!({ "entries": [e.clone()] })).await;
        assert_eq!(st, 400, "{e} → {r}");
        assert_eq!(r["error"]["code"], "invalid_input", "{r}");
    }
    let (st, _) = t.sb(&tok, "set", json!({ "nope": [] })).await;
    assert_eq!(st, 400);

    // Allowed shapes: an SVG data icon, a PNG thumbnail, a long title (clipped).
    let ok = json!({ "id": "x", "kind": "tab", "title": "t".repeat(400), "icon": "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'/>", "thumbnail": "data:image/png;base64,iVBORw0KGgo=", "group": { "id": "g", "title": "G", "color": "#ff9500" } });
    let (st, r) = t.sb(&tok, "set", json!({ "entries": [ok] })).await;
    assert_eq!(st, 200, "{r}");
    let (_, l) = t.sb(&tok, "list", json!({})).await;
    assert_eq!(l["entries"][0]["title"].as_str().unwrap().chars().count(), 300);

    // At most 500 entries, by set and by upsert.
    let many: Vec<Value> = (0..501).map(|i| json!({ "id": format!("e{i}"), "kind": "item", "title": "n" })).collect();
    let (st, _) = t.sb(&tok, "set", json!({ "entries": many })).await;
    assert_eq!(st, 400);
    let five: Vec<Value> = (0..500).map(|i| json!({ "id": format!("e{i}"), "kind": "item", "title": "n" })).collect();
    let (st, r) = t.sb(&tok, "set", json!({ "entries": five })).await;
    assert_eq!(st, 200, "{r}");
    let (st, _) = t.sb(&tok, "upsert", json!({ "entries": [{ "id": "more", "kind": "item", "title": "n" }] })).await;
    assert_eq!(st, 400);
    let (st, _) = t.sb(&tok, "upsert", json!({ "entries": [{ "id": "e1", "kind": "item", "title": "renamed" }] })).await;
    assert_eq!(st, 200, "replacing an existing id stays within the limit");

    // Unknown op.
    let (st, r) = t.sb(&tok, "draw", json!({})).await;
    assert_eq!(st, 404, "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn undeclared_per_workspace_and_purge() {
    let t = start().await;
    t.install(A, true).await;
    t.install(B, false).await;
    let ta = t.app_token(A).await;
    let tb = t.app_token(B).await;

    let (st, r) = t.sb(&tb, "set", json!({ "entries": [{ "id": "x", "kind": "item", "title": "n" }] })).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["code"], "capability_not_declared");

    t.sb(&ta, "set", json!({ "entries": [{ "id": "w1", "kind": "item", "title": "first workspace" }] })).await;
    assert_eq!(t.shell_entries().await.len(), 1);

    // Another workspace starts empty; switching back shows the first one's entries again.
    let (_, ctx) = t.get("/api/v1/contexts", &t.shell).await;
    let first = ctx["active"].clone();
    let (st, w) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Second" })).await;
    assert_eq!(st, 200, "{w}");
    let (st, _) = call("PUT", format!("{}/api/v1/contexts/active", t.host.url()), &t.shell, Some(json!({ "workspace": w["id"] }))).await;
    assert_eq!(st, 200);
    assert_eq!(t.shell_entries().await.len(), 0);
    let (_, l) = t.sb(&ta, "list", json!({})).await;
    assert_eq!(l["entries"][0]["id"], "w1");
    let ta = t.app_token(A).await;
    let (_, l) = t.sb(&ta, "list", json!({})).await;
    assert_eq!(l["entries"].as_array().unwrap().len(), 0);
    t.sb(&ta, "set", json!({ "entries": [{ "id": "w2", "kind": "item", "title": "second workspace" }] })).await;
    let (st, r) = t.get(&format!("/api/v1/sidebar?workspace={}", first["workspace"].as_str().unwrap()), &t.shell).await;
    assert_eq!(st, 200);
    assert_eq!(r["entries"][0]["id"], "w1");
    call("PUT", format!("{}/api/v1/contexts/active", t.host.url()), &t.shell, Some(first)).await;
    let e = t.shell_entries().await;
    assert_eq!(e.len(), 1);
    assert_eq!(e[0]["id"], "w1");

    // Disabled apps drop out of the shell view; purging data removes the entries.
    t.post(&format!("/api/v1/apps/{A}/disable"), &t.shell, json!({})).await;
    assert_eq!(t.shell_entries().await.len(), 0);
    t.post(&format!("/api/v1/apps/{A}/enable"), &t.shell, json!({})).await;
    assert_eq!(t.shell_entries().await.len(), 1);
    let (st, r) = t.get("/api/v1/sidebar", &t.shell).await;
    assert_eq!(st, 200);
    assert_eq!(r["apps"][0]["appId"], A);
    let (st, r) = call("DELETE", format!("{}/api/v1/apps/{A}?purge=1", t.host.url()), &t.shell, None).await;
    assert_eq!(st, 200, "{r}");
    t.install(A, true).await;
    assert_eq!(t.shell_entries().await.len(), 0, "purged");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn emits_sidebar_changed_to_the_shell() {
    let t = start().await;
    t.install(A, true).await;
    let ta = t.app_token(A).await;
    let url = format!("{}/api/v1/events?token={}", t.host.url().replace("http://", "ws://"), t.shell);
    let (mut ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
    use futures_util::StreamExt;
    // hello first
    let _ = tokio::time::timeout(Duration::from_secs(5), ws.next()).await.unwrap();
    t.sb(&ta, "set", json!({ "entries": [{ "id": "x", "kind": "item", "title": "n" }] })).await;
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        assert!(std::time::Instant::now() < deadline, "no sidebar.changed");
        let msg = tokio::time::timeout(Duration::from_secs(5), ws.next()).await.unwrap().unwrap().unwrap();
        let Ok(text) = msg.into_text() else { continue };
        let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        if v["type"] == "sidebar.changed" {
            assert_eq!(v["appId"], A);
            assert!(v["workspace"].as_str().unwrap().starts_with("local:"));
            break;
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn spark_is_validated_and_normalised() {
    let t = start().await;
    t.install(A, true).await;
    let tok = t.app_token(A).await;
    let item = |spark: Value| json!({ "id": "cpu", "kind": "item", "title": "CPU 12%", "spark": spark });

    // Rounded to two decimals, tint and label kept, unknown keys dropped.
    let (st, r) = t.sb(&tok, "set", json!({ "entries": [item(json!({ "values": [0, 1.234, 5.5, 3], "max": 10, "tint": "warn", "label": "last minute", "junk": 1 }))] })).await;
    assert_eq!(st, 200, "{r}");
    let (_, l) = t.sb(&tok, "list", json!({})).await;
    assert_eq!(l["entries"][0]["spark"], json!({ "values": [0.0, 1.23, 5.5, 3.0], "max": 10.0, "tint": "warn", "label": "last minute" }));
    let shell = t.shell_entries().await;
    assert_eq!(shell[0]["spark"]["tint"], "warn", "the shell receives it");

    // An entry without a spark stays without one.
    let (st, _) = t.sb(&tok, "upsert", json!({ "entries": [{ "id": "disk", "kind": "item", "title": "Disk" }] })).await;
    assert_eq!(st, 200);
    let (_, l) = t.sb(&tok, "list", json!({})).await;
    assert!(l["entries"][1].get("spark").is_none());

    let sixty: Vec<f64> = (0..60).map(f64::from).collect();
    let (st, r) = t.sb(&tok, "set", json!({ "entries": [item(json!({ "values": sixty }))] })).await;
    assert_eq!(st, 200, "60 points is the limit: {r}");

    let bad = [
        json!("nope"),
        json!({}),
        json!({ "values": [1] }),
        json!({ "values": (0..61).collect::<Vec<i32>>() }),
        json!({ "values": [1, -1] }),
        json!({ "values": [1, "2"] }),
        json!({ "values": [1, 1e300] }),
        json!({ "values": [1, 2], "max": 0 }),
        json!({ "values": [1, 2], "max": -3 }),
        json!({ "values": [1, 2], "tint": "rainbow" }),
        json!({ "values": [1, 2], "label": 5 }),
    ];
    for s in bad {
        let (st, r) = t.sb(&tok, "set", json!({ "entries": [item(s.clone())] })).await;
        assert_eq!(st, 400, "{s} → {r}");
        assert_eq!(r["error"]["code"], "invalid_input", "{r}");
    }
}

/// AK9 gap (phase 3): `private` is kept on a row as the app sent it, must be a boolean, and the shell sees it; an app's
/// `shell.sidebar` privacy declaration is checked at install.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn private_marks_are_kept_validated_and_the_declaration_is_checked() {
    let t = start().await;
    t.install(A, true).await;
    let ta = t.app_token(A).await;
    let (st, r) = t
        .sb(&ta, "set", json!({ "entries": [
            { "id": "n1", "kind": "item", "title": "Salary review", "private": true },
            { "id": "n2", "kind": "item", "title": "Shopping list", "private": false },
            { "id": "n3", "kind": "item", "title": "Unmarked" }
        ]}))
        .await;
    assert_eq!(st, 200, "{r}");
    let shown = t.shell_entries().await;
    assert_eq!(shown[0]["private"], true);
    assert_eq!(shown[1]["private"], false);
    assert!(shown[2].get("private").is_none(), "an unmarked row stays unmarked: the app's declaration decides");

    let (st, r) = t.sb(&ta, "set", json!({ "entries": [{ "id": "n4", "kind": "item", "title": "x", "private": "yes" }] })).await;
    assert_eq!(st, 400, "{r}");
    assert!(r["error"]["message"].as_str().unwrap_or("").contains("private must be true or false"), "{r}");

    // A package that declares an unknown privacy for its rows is refused at install, with the sentence.
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.badpriv", "name": "Bad", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "actions": [],
        "capabilities": [{"id": "shell.sidebar", "reason": "rows", "privacy": "secret"}]
    });
    let out = t.dir.join("badpriv.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    let (st, r) = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": out }, "scope": { "kind": "user" } })).await;
    assert_eq!(st, 400, "{r}");
    assert!(r["error"]["message"].as_str().unwrap_or("").contains("privacy must be public or private"), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn browser_metadata_survives_set_partial_upsert_list_and_shell() {
    let t = start().await;
    t.install(A, true).await;
    let tok = t.app_token(A).await;
    let item = json!({"id":"tab", "kind":"tab", "title":"Page", "badge":" Chromium ", "ownerInstance":" pane_2 "});
    assert_eq!(t.sb(&tok, "set", json!({"entries":[item]})).await.0, 200);
    for patch in [json!({"id":"tab", "title":"Renamed"}), json!({"id":"tab", "kind":"tab", "title":"Full replacement"})] {
        assert_eq!(t.sb(&tok, "upsert", json!({"entries":[patch]})).await.0, 200);
        let (_, list) = t.sb(&tok, "list", json!({})).await;
        assert_eq!(list["entries"][0]["badge"], "Chromium");
        assert_eq!(list["entries"][0]["ownerInstance"], "pane_2");
        let shell = t.shell_entries().await;
        assert_eq!(shell[0]["badge"], "Chromium");
        assert_eq!(shell[0]["ownerInstance"], "pane_2");
    }
    assert_eq!(t.sb(&tok, "upsert", json!({"entries":[{"id":"tab","badge":" WebKit ","ownerInstance":" pane_3 "}]})).await.0, 200);
    let shell = t.shell_entries().await;
    assert_eq!(shell[0]["badge"], "WebKit");
    assert_eq!(shell[0]["ownerInstance"], "pane_3");
    for empty in [Value::Null, json!(""), json!("   ")] {
        assert_eq!(t.sb(&tok, "upsert", json!({"entries":[{"id":"tab","badge":empty,"ownerInstance":empty}]})).await.0, 200);
        let (_, list) = t.sb(&tok, "list", json!({})).await;
        assert!(list["entries"][0].get("badge").is_none());
        assert!(list["entries"][0].get("ownerInstance").is_none());
        let shell = t.shell_entries().await;
        assert!(shell[0].get("badge").is_none());
        assert!(shell[0].get("ownerInstance").is_none());
        t.sb(&tok, "upsert", json!({"entries":[{"id":"tab","badge":"Chromium","ownerInstance":"pane_2"}]})).await;
    }
    for (key, max) in [("badge", 32), ("ownerInstance", 128)] {
        for op in ["set", "upsert"] {
            for value in [json!(42), json!(false), json!([]), json!({}), json!("x".repeat(max+1)), json!("bad\nvalue"), json!("\ttrimmed control")] {
                let mut bad = item.clone(); bad[key] = value;
                let (status, error) = t.sb(&tok, op, json!({"entries":[bad]})).await;
                assert_eq!(status, 400, "{key} {op}: {error}");
            }
        }
        let mut boundary = item.clone(); boundary[key] = json!("é".repeat(max));
        assert_eq!(t.sb(&tok, "set", json!({"entries":[boundary]})).await.0, 200);
    }
    t.host.shutdown.shutdown();
}

/// `time` (when a row takes place) is kept for the shell, by a patch that does not name it too, and changed or taken off by one that does.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_rows_time_survives_a_patch_and_reaches_the_shell() {
    let t = start().await;
    t.install(A, true).await;
    let tok = t.app_token(A).await;
    let time = json!({"start": 1_000, "end": 2_000});
    assert_eq!(t.sb(&tok, "set", json!({"entries":[{"id":"s", "kind":"item", "title":"Standup", "subtitle":"Meeting", "time": time}]})).await.0, 200);
    assert_eq!(t.sb(&tok, "upsert", json!({"entries":[{"id":"s", "title":"Weekly"}]})).await.0, 200);
    let shell = t.shell_entries().await;
    assert_eq!((&shell[0]["title"], &shell[0]["time"]), (&json!("Weekly"), &time));
    let (st, r) = t.sb(&tok, "upsert", json!({"entries":[{"id":"s", "time": {"start": 2_000, "end": 1_000}}]})).await;
    assert_eq!(st, 400, "{r}");
    assert_eq!(r["error"]["code"], "invalid_input");
    assert_eq!(t.shell_entries().await[0]["time"], time, "a refused patch changes nothing");
    assert_eq!(t.sb(&tok, "upsert", json!({"entries":[{"id":"s", "time": null}]})).await.0, 200);
    assert!(t.shell_entries().await[0].get("time").is_none());
    t.host.shutdown.shutdown();
}

/// `about` (what a row came to) goes the same way as `time`: kept for the shell, through a patch that does not name it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn what_a_row_came_to_survives_a_patch_and_reaches_the_shell() {
    let t = start().await;
    t.install(A, true).await;
    let tok = t.app_token(A).await;
    let about = json!({"line": "1 decided", "points": ["Go with the blue theme"]});
    assert_eq!(t.sb(&tok, "set", json!({"entries":[{"id":"s", "kind":"item", "title":"Launch", "about": about}]})).await.0, 200);
    assert_eq!(t.sb(&tok, "upsert", json!({"entries":[{"id":"s", "title":"Launch day"}]})).await.0, 200);
    assert_eq!(t.shell_entries().await[0]["about"], about);
    let (st, r) = t.sb(&tok, "upsert", json!({"entries":[{"id":"s", "about": "1 decided"}]})).await;
    assert_eq!((st, &r["error"]["code"]), (400, &json!("invalid_input")), "{r}");
    assert_eq!(t.shell_entries().await[0]["about"], about, "a refused patch changes nothing");
    assert_eq!(t.sb(&tok, "upsert", json!({"entries":[{"id":"s", "about": null}]})).await.0, 200);
    assert!(t.shell_entries().await[0].get("about").is_none());
    t.host.shutdown.shutdown();
}
