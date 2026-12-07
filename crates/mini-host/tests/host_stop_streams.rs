//! An open capability event stream (`POST /api/v1/cap/{capability}/{op}` answering `text/event-stream`) ends as soon
//! as the host stops. Before, the stream ignored the stop, so the quit waited for the drain cap (`STOP_DRAIN`, 2.5 s).

use mini_contract::{BoxFuture, CapCall, CapOutput, Capability, MiniResult, SideEffect};
use mini_host::HostBuilder;
use serde_json::{Value, json};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// `storage.kv/get` answers with a stream that sends one event and then never ends by itself.
struct EndlessStream;
impl Capability for EndlessStream {
    fn id(&self) -> &'static str {
        "storage.kv"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["get"]
    }
    fn op_side_effect(&self, _: &str) -> SideEffect {
        SideEffect::None
    }
    fn call(&self, _: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            use futures_util::StreamExt;
            let first = futures_util::stream::iter([json!({ "type": "open" })]);
            Ok(CapOutput::Stream(
                first.chain(futures_util::stream::pending()).boxed(),
            ))
        })
    }
}

async fn call(method: &str, url: String, token: &str, body: Value) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(30)))
            .build()
            .into();
        let request = if method == "PUT" {
            a.put(&url)
        } else {
            a.post(&url)
        };
        let mut resp = request
            .header("Authorization", &token)
            .header("Content-Type", "application/json")
            .send(serde_json::to_vec(&body).unwrap())
            .unwrap();
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (
            status,
            serde_json::from_str(&text).unwrap_or(Value::String(text)),
        )
    })
    .await
    .unwrap()
}

fn pkg(dir: &Path, id: &str, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("worker.js", "export default {};".into()),
        (
            "icon.svg",
            "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into(),
        ),
    ] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_open_capability_stream_ends_promptly_when_the_host_stops() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .ui_dir(None)
        .write_runtime_file(false)
        .capability(Arc::new(EndlessStream))
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let (url, shell) = (host.url(), host.shell_token.clone());
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let id = "dev.test.streamer";
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Streamer", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "storage.kv", "reason": "x"}]
    });
    let (st, r) = call(
        "POST",
        format!("{url}/api/v1/apps/install"),
        &shell,
        json!({ "source": { "kind": "file", "path": pkg(&pkgs, id, &manifest) } }),
    )
    .await;
    assert_eq!(st, 200, "{r}");
    if r["status"] != "installed" {
        let (st, r) = call(
            "POST",
            format!("{url}/api/v1/apps/install/confirm"),
            &shell,
            json!({ "reviewId": r["review"]["id"], "grants": ["storage.kv"] }),
        )
        .await;
        assert_eq!(st, 200, "{r}");
    }
    let (_, tok) = call(
        "POST",
        format!("{url}/api/v1/apps/{id}/token"),
        &shell,
        json!({ "instance": "i1" }),
    )
    .await;
    let tok = tok["token"].as_str().expect("an app token").to_string();

    // Open the stream and read up to its first event.
    let mut conn = tokio::net::TcpStream::connect(host.addr).await.unwrap();
    let head = format!(
        "POST /api/v1/cap/storage.kv/get HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {tok}\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{{}}"
    );
    conn.write_all(head.as_bytes()).await.unwrap();
    let mut seen = Vec::new();
    let mut buf = [0u8; 4096];
    while !String::from_utf8_lossy(&seen).contains("\"open\"") {
        let n = tokio::time::timeout(Duration::from_secs(10), conn.read(&mut buf))
            .await
            .expect("the first event")
            .unwrap();
        assert!(
            n > 0,
            "the stream closed before its first event: {}",
            String::from_utf8_lossy(&seen)
        );
        seen.extend_from_slice(&buf[..n]);
    }
    assert!(
        String::from_utf8_lossy(&seen).contains("text/event-stream"),
        "{}",
        String::from_utf8_lossy(&seen)
    );

    // Stop: the stream ends (the connection reaches EOF) well inside the drain cap, and so does the stop.
    let started = Instant::now();
    let reader = tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        while let Ok(n) = conn.read(&mut buf).await {
            if n == 0 {
                break;
            }
        }
        started.elapsed()
    });
    tokio::time::timeout(Duration::from_secs(10), host.stop())
        .await
        .expect("the stop finished")
        .unwrap();
    let stopped = started.elapsed();
    let ended = tokio::time::timeout(Duration::from_secs(10), reader)
        .await
        .expect("the stream ended")
        .unwrap();
    eprintln!("stop -> stream end {ended:?}, stop -> host stopped {stopped:?}");
    assert!(
        ended < Duration::from_millis(1000),
        "the stream outlived the stop by {ended:?}"
    );
    assert!(
        stopped < Duration::from_millis(2000),
        "the stop took {stopped:?}"
    );
}
