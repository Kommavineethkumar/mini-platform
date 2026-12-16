//! Publishing is not installing: a package whose `minHost`/`maxHost` excludes this Mini is still published (through the host's
//! real `POST /api/v1/packages/publish`, which calls `portal::publish`) to a small fake portal. A range that is not versions
//! is still refused, because that is the manifest's syntax.

use axum::extract::State;
use axum::routing::post;
use axum::{Json, Router};
use base64::Engine;
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Duration;

type Seen = Arc<Mutex<Vec<usize>>>;

fn package(range: Value) -> Vec<u8> {
    let mut m = json!({
        "schema": "mini.app/v1", "id": "dev.acme.ranged", "name": "Ranged", "version": "1.0.0", "publisher": {"id": "acme", "name": "Acme"},
        "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
    });
    m.as_object_mut().unwrap().extend(range.as_object().unwrap().clone());
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default();
        for (name, body) in [("manifest.json", m.to_string().into_bytes()), ("ui/index.html", b"<!doctype html>".to_vec())] {
            zip.start_file(name, opts).unwrap();
            zip.write_all(&body).unwrap();
        }
        zip.finish().unwrap();
    }
    buf
}

async fn post_json(url: String, token: String, body: Value) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut r = a.post(&url).header("Authorization", &format!("Bearer {token}")).header("Content-Type", "application/json").send(body.to_string()).unwrap();
        let st = r.status().as_u16();
        let text = r.body_mut().read_to_string().unwrap_or_default();
        (st, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

async fn fake_portal(seen: Seen) -> String {
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/packages", post(|State(s): State<Seen>, body: axum::body::Bytes| async move {
            s.lock().unwrap().push(body.len());
            Json(json!({"ok": true}))
        }))
        .with_state(seen);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_package_aimed_at_another_mini_is_published_and_a_malformed_range_is_not() {
    let seen: Seen = Default::default();
    let url = fake_portal(seen.clone()).await;
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    let (st, acct) = post_json(format!("{}/api/v1/accounts", host.url()), shell.clone(), json!({"portalUrl": url, "email": "ada@acme.test", "password": "x"})).await;
    assert_eq!(st, 200, "{acct}");
    let account = acct["id"].as_str().unwrap().to_string();
    let publish = |pkg: Vec<u8>| {
        let (u, t, a) = (format!("{}/api/v1/packages/publish", host.url()), shell.clone(), account.clone());
        async move { post_json(u, t, json!({"account": a, "scope": {"kind": "user"}, "pkg": base64::engine::general_purpose::STANDARD.encode(pkg)})).await }
    };
    for range in [json!({"maxHost": "0.0.1"}), json!({"minHost": "99.0.0"})] {
        let (st, r) = publish(package(range.clone())).await;
        assert_eq!(st, 200, "{range} must publish: {r}");
    }
    assert_eq!(seen.lock().unwrap().len(), 2, "both reached the portal");
    let (st, r) = publish(package(json!({"minHost": "banana"}))).await;
    assert_eq!(st, 400, "{r}");
    assert!(r.to_string().contains("minHost"), "{r}");
    assert_eq!(seen.lock().unwrap().len(), 2, "the malformed one never reached the portal");
}
