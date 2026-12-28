//! The page of an app that is listed but not added, for Mini's own window to show before the person decides
//! (`POST /api/v1/packages/source`), against a small fake portal. Who may ask is tested in security.rs.

use axum::extract::Path;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::time::Duration;

fn package(id: &str, source: Option<String>) -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Lunch", "version": "1.0.0",
        "publisher": {"id": "asha", "name": "Asha"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "capabilities": [],
    });
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let files = [("manifest.json", Some(manifest.to_string())), ("ui/index.html", Some("<p>runtime</p>".into())), ("builder-source.json", source)];
    for (name, text) in files.into_iter().filter_map(|(n, t)| Some((n, t?))) {
        z.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(text.as_bytes()).unwrap();
    }
    z.finish().unwrap().into_inner()
}

fn source(html: &str) -> String {
    json!({"format": "mini.builder.source", "version": 1, "appId": "local.lunch", "header": {"name": "Lunch"}, "html": html}).to_string()
}

async fn download(Path((id, v)): Path<(String, String)>) -> Response {
    let source = match (id.as_str(), v.as_str()) {
        ("com.asha.lunch", "1.0.0") => Some(source("<h1>Lunch</h1>")),
        ("com.asha.plain", _) => None,
        ("com.asha.big", _) => Some(source(&"x".repeat(300 * 1024))),
        ("com.asha.odd", _) => Some(json!({"format": "other", "version": 1, "html": "<p>x</p>"}).to_string()),
        // What the portal says of a listing that is not for this person.
        _ => return (StatusCode::NOT_FOUND, Json(json!({"error": {"code": "not_found", "message": "No such package."}}))).into_response(),
    };
    package(&id, source).into_response()
}

async fn fake_portal() -> String {
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(|| async { Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "orgs": []})) }))
        .route("/portal/v1/packages/{id}/versions/{v}/download", get(download))
        .fallback(|| async { (StatusCode::NOT_FOUND, Json(json!({"error": {"code": "not_found", "message": "no such route"}}))) });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

async fn http(method: &'static str, url: String, token: String, body: Value) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        let mut r = match method {
            "GET" => a.get(&url).header("Authorization", auth).call().unwrap(),
            _ => a.post(&url).header("Authorization", auth).header("Content-Type", "application/json").send(body.to_string()).unwrap(),
        };
        let text = r.body_mut().read_to_string().unwrap_or_default();
        (r.status().as_u16(), serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_listed_app_is_shown_without_adding_it() {
    let dir = tempfile::tempdir().unwrap();
    let h = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let (st, acct) = http("POST", format!("{}/api/v1/accounts", h.url()), h.shell_token.clone(), json!({"portalUrl": fake_portal().await, "email": "ada@acme.test", "password": "x"})).await;
    assert_eq!(st, 200, "{acct}");
    let ask = |app: &str, version: &str| http("POST", format!("{}/api/v1/packages/source", h.url()), h.shell_token.clone(), json!({"account": acct["id"], "packageId": app, "version": version}));

    let (st, r) = ask("com.asha.lunch", "1.0.0").await;
    assert_eq!((st, &r["source"]["html"]), (200, &json!("<h1>Lunch</h1>")), "{r}");
    let (_, apps) = http("GET", format!("{}/api/v1/apps", h.url()), h.shell_token.clone(), Value::Null).await;
    assert!(!apps.to_string().contains("com.asha.lunch"), "looking adds nothing");

    // A version that is not there or not for this person, an app without a page to try, one too large, another format, and no app named.
    for (app, version, want) in [("com.asha.lunch", "2.0.0", 404), ("com.asha.secret", "1.0.0", 404), ("com.asha.plain", "1.0.0", 404), ("com.asha.big", "1.0.0", 400), ("com.asha.odd", "1.0.0", 400), ("", "1.0.0", 400)] {
        let (st, e) = ask(app, version).await;
        assert_eq!(st, want, "{app} {version}: {e}");
        assert!(e.get("source").is_none(), "{e}");
    }
}
