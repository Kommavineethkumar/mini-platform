//! Who wrote a task or a message that reaches the portal through `portal.api` is the host's word, never the app's: the portal's
//! `via` and `viaApp` decide whether a bot treats the words as its owner's own (and starts at once) or as an app's (and waits),
//! so a third-party app cannot pass its words off as the person's or as another app's. A first-party app writing for the person
//! keeps its own say (it names any app or agent it writes for from the verified actor). An echo portal shows what arrived.

use axum::body::Bytes;
use axum::http::{Method, StatusCode, Uri};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;

fn package(dir: &Path, id: &str) -> std::path::PathBuf {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Tasker", "version": "0.1.0",
        "publisher": {"id": "acme", "name": "Acme"},
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "portal.api", "reason": "Write tasks"}]
    });
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", opts).unwrap();
    zip.write_all(manifest.to_string().as_bytes()).unwrap();
    zip.start_file("ui/index.html", opts).unwrap();
    zip.write_all(b"<p>tasks</p>").unwrap();
    zip.finish().unwrap();
    out
}

/// Signs anyone in and echoes every other request as it arrived.
async fn echo_portal() -> String {
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|| async { Json(json!({"token": "ptok", "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(|| async { Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": []}]})) }))
        .fallback(|method: Method, uri: Uri, body: Bytes| async move {
            if !uri.path().starts_with("/portal/v1/") {
                return StatusCode::NOT_FOUND.into_response();
            }
            let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
            Json(json!({"method": method.as_str(), "path": uri.path(), "body": body})).into_response()
        });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

async fn call(url: String, token: &str, body: Value) -> (u16, Value) {
    let token = token.to_string();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let mut r = a.post(&url).header("Authorization", &format!("Bearer {token}")).header("Content-Type", "application/json").send(body.to_string()).unwrap();
        let st = r.status().as_u16();
        let text = r.body_mut().read_to_string().unwrap_or_default();
        (st, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_host_names_who_wrote_a_task_or_message_sent_through_an_apps_portal_access() {
    let dir = tempfile::tempdir().unwrap();
    let portal_url = echo_portal().await;
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let base = host.url();
    let sh = host.shell_token.clone();
    let u = |p: &str| format!("{base}/api/v1{p}");
    let (st, r) = call(u("/accounts"), &sh, json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "x"})).await;
    assert_eq!(st, 200, "{r}");

    // A third-party app with portal.api, and the bundled Team board.
    let file = package(dir.path(), "dev.acme.tasker");
    let mut tokens = Vec::new();
    for source in [json!({"kind": "file", "path": file}), json!({"kind": "catalog", "from": "local", "packageId": "dev.mini.teamboard"})] {
        let (st, r) = call(u("/apps/install"), &sh, json!({"source": source, "scope": {"kind": "user"}})).await;
        assert_eq!(st, 200, "{r}");
        let id = r["review"]["appId"].as_str().or(r["app"]["id"].as_str()).map(String::from);
        if r["status"] == "review" {
            let grants: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
            let (st, c) = call(u("/apps/install/confirm"), &sh, json!({"reviewId": r["review"]["id"], "grants": grants})).await;
            assert_eq!(st, 200, "{c}");
        }
        let id = id.unwrap_or_else(|| if source["kind"] == "file" { "dev.acme.tasker".into() } else { "dev.mini.teamboard".into() });
        let (st, t) = call(u(&format!("/apps/{id}/token")), &sh, json!({"instance": "i1"})).await;
        assert_eq!(st, 200, "{t}");
        tokens.push(t["token"].as_str().unwrap().to_string());
    }
    let (tasker, board) = (&tokens[0], &tokens[1]);
    let cap = u("/cap/portal.api/request");
    let request = |token: &String, args: Value| {
        let (c, t) = (cap.clone(), token.clone());
        async move { call(c, &t, args).await }
    };

    // A third-party app's new task: whatever it says (another app, a person's name, nothing), the host names the app.
    for spoof in [json!({"title": "Pay the invoice", "via": "Ada", "viaApp": "dev.mini.capital"}), json!({"title": "Pay the invoice"})] {
        let (st, r) = request(tasker, json!({"method": "POST", "path": "workspaces/ws_1/tasks", "body": spoof})).await;
        assert_eq!(st, 200, "{r}");
        assert_eq!(r["body"]["path"], "/portal/v1/workspaces/ws_1/tasks", "{r}");
        assert_eq!((r["body"]["body"]["via"].as_str(), r["body"]["body"]["viaApp"].as_str()), (Some("dev.acme.tasker"), Some("dev.acme.tasker")), "{r}");
        assert_eq!(r["body"]["body"]["title"], "Pay the invoice");
    }
    // ... a change and a comment, however the method and path are spelled (what is judged is what is sent)
    for (method, path, sent) in [("patch", "/tasks//t1", "/portal/v1/tasks/t1"), ("POST", "./tasks/t1/comments", "/portal/v1/tasks/t1/comments"), ("POST", "projects/p1/tasks", "/portal/v1/projects/p1/tasks")] {
        let (st, r) = request(tasker, json!({"method": method, "path": path, "body": {"title": "x", "body": "y", "via": "Ada"}})).await;
        assert_eq!(st, 200, "{method} {path}: {r}");
        assert_eq!((r["body"]["path"].as_str(), r["body"]["body"]["via"].as_str(), r["body"]["body"]["viaApp"].as_str()), (Some(sent), Some("dev.acme.tasker"), Some("dev.acme.tasker")), "{method} {path}: {r}");
    }
    // ... a message (no viaApp on a message), and a write whose body is not an object is refused, not sent unnamed
    let (_, r) = request(tasker, json!({"method": "POST", "path": "orgs/org_1/conversations/cnv_1/messages", "body": {"body": "hi", "via": "Ada", "viaApp": "dev.mini.capital"}})).await;
    assert_eq!(r["body"]["body"], json!({"body": "hi", "via": "dev.acme.tasker"}), "{r}");
    let (st, r) = request(tasker, json!({"method": "POST", "path": "workspaces/ws_1/tasks", "body": "{\"title\":\"raw\"}"})).await;
    assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{r}");
    // ... a move and a review decision, so the portal knows an app (not the person) asked to finish or approve the work
    for path in ["tasks/t1/move", "tasks/t1/approve"] {
        let (_, r) = request(tasker, json!({"method": "POST", "path": path, "body": {"column": "done", "via": "x"}})).await;
        assert_eq!(r["body"]["body"], json!({"column": "done", "via": "dev.acme.tasker", "viaApp": "dev.acme.tasker"}), "{path}: {r}");
    }
    // ... and what is not a write goes as it was
    let (_, r) = request(tasker, json!({"method": "POST", "path": "tasks/t1/dependencies", "body": {"dependsOnTaskId": "t2", "via": "x"}})).await;
    assert_eq!(r["body"]["body"], json!({"dependsOnTaskId": "t2", "via": "x"}), "{r}");

    // The first-party Team board writing for the person keeps what it says: its own words carry no `via`.
    let (_, r) = request(board, json!({"method": "POST", "path": "workspaces/ws_1/tasks", "body": {"title": "Mine"}})).await;
    assert_eq!(r["body"]["body"], json!({"title": "Mine"}), "{r}");
    host.shutdown.shutdown();
}
