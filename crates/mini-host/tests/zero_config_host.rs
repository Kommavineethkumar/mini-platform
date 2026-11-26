use axum::{routing::get, Json, Router};
use mini_host::{
    model_discovery::{discover, targets},
    HostBuilder,
};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

async fn server(router: Router) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    (
        url,
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() }),
    )
}

async fn call(method: &str, url: String, token: String, body: Value) -> (u16, Value) {
    let method = method.to_owned();
    tokio::task::spawn_blocking(move || {
        let auth = format!("Bearer {token}");
        let mut attempts = 0;
        let mut response = loop {
            attempts += 1;
            let agent: ureq::Agent = ureq::Agent::config_builder()
                .http_status_as_error(false)
                .build()
                .into();
            let res = if method == "GET" {
                agent
                    .get(&url)
                    .header("Authorization", &auth)
                    .call()
            } else {
                agent
                    .post(&url)
                    .header("Authorization", &auth)
                    .send_json(body.clone())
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
        (
            response.status().as_u16(),
            response.body_mut().read_json().unwrap(),
        )
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn probes_concurrently_and_times_out() {
    let (ollama, a) = server(Router::new().route(
        "/api/tags",
        get(|| async { Json(json!({"models": [{"name": "llama"}]})) }),
    ))
    .await;
    let (openai, b) = server(Router::new().route(
        "/v1/models",
        get(|| async { Json(json!({"data": [{"id": "qwen"}]})) }),
    ))
    .await;
    let (slow, c) = server(Router::new().route(
        "/v1/models",
        get(|| async {
            tokio::time::sleep(Duration::from_secs(2)).await;
            Json(json!({"data": []}))
        }),
    ))
    .await;
    let mut list = targets();
    list[0].base_url = ollama;
    list[1].base_url = format!("{openai}/v1");
    list[2].base_url = format!("{slow}/v1");
    let start = Instant::now();
    let found = discover(list).await;
    assert!(start.elapsed() < Duration::from_millis(400));
    assert_eq!(found[0].models, ["llama"]);
    assert_eq!(found[1].models, ["qwen"]);
    assert!(!found[2].reachable);
    a.abort();
    b.abort();
    c.abort();
}

#[tokio::test]
async fn api_auth_env_key_refusal_and_portal_validation() {
    let secret = "mini-test-key-never-return-this";
    std::env::set_var("OPENAI_API_KEY", secret);
    let dir = tempfile::tempdir().unwrap();
    let (mock_url, mock_server) = server(Router::new().route(
        "/api/tags",
        get(|| async { Json(json!({"models": [{"name": "local-model"}]})) }),
    ))
    .await;
    let mut builder = HostBuilder::new(dir.path().join("profile"));
    builder.model_discovery_targets[0].base_url = mock_url;
    let host = builder
        .memory_keystore()
        .port(0)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let url = host.url();
    let shell = host.shell_token.clone();
    let cli = host.cli_token.clone();
    let get = |path: &str| format!("{url}/api/v1{path}");
    let (code, status) = call("GET", get("/status"), cli.clone(), json!({})).await;
    assert_eq!(code, 200);
    assert!(status["vaultUnlocked"].is_boolean());
    let (code, _) = call(
        "GET",
        get("/models/providers/discover"),
        cli.clone(),
        json!({}),
    )
    .await;
    assert_eq!(code, 403);
    let (_, hints) = call(
        "GET",
        get("/models/providers/discover"),
        shell.clone(),
        json!({}),
    )
    .await;
    assert!(!hints.to_string().contains(secret));
    assert!(hints.get("envKeys").is_none());
    let (code, vault_before) = call("GET", get("/vault/items"), shell.clone(), json!({})).await;
    assert_eq!(code, 200, "{vault_before}");
    let (code, refused) = call(
        "POST",
        get("/models/providers/auto-connect"),
        shell.clone(),
        json!({"envVar":"OPENAI_API_KEY"}),
    )
    .await;
    assert_eq!(code, 400, "{refused}");
    assert!(!refused.to_string().contains(secret));
    let (_, providers) = call("GET", get("/models/providers"), shell.clone(), json!({})).await;
    assert_eq!(providers, json!([]), "a refused env key must register nothing");
    let (code, vault_after) = call("GET", get("/vault/items"), shell.clone(), json!({})).await;
    assert_eq!(code, 200, "{vault_after}");
    assert_eq!(vault_after, vault_before, "a refused env key must write nothing to the vault");
    let (code, local) = call(
        "POST",
        get("/models/providers/auto-connect"),
        shell.clone(),
        json!({"kind": "ollama"}),
    )
    .await;
    assert_eq!(code, 200, "{local}");
    assert_eq!(local["models"], json!(["local-model"]));
    assert_eq!(local["kind"], "ollama");
    assert_eq!(local["hasKey"], false);
    mock_server.abort();
    // A refused env key left the vault untouched, so give it one item of the person's own to make lock state observable.
    let (code, _) = call(
        "POST",
        get("/vault/items"),
        shell.clone(),
        json!({"kind": "login", "name": "Example", "site": "example.com", "username": "me", "password": "pw"}),
    )
    .await;
    assert_eq!(code, 200);
    let (_, before_lock) = call("GET", get("/status"), cli.clone(), json!({})).await;
    assert_eq!(before_lock["vaultUnlocked"], true);
    let (code, _) = call("POST", get("/vault/lock"), shell.clone(), json!({})).await;
    assert_eq!(code, 200);
    let (_, after_lock) = call("GET", get("/status"), cli.clone(), json!({})).await;
    assert_eq!(after_lock["vaultUnlocked"], false);
    let (_, state) = call("GET", get("/portal/local"), shell.clone(), json!({})).await;
    assert_eq!(state["running"], false);
    let (code, _) = call(
        "POST",
        get("/portal/local/start"),
        shell.clone(),
        json!({"listen":"0.0.0.0:7420"}),
    )
    .await;
    assert_eq!(code, 400);
    let (code, _) = call(
        "POST",
        get("/portal/local/start"),
        shell.clone(),
        json!({"dataDir":"/tmp/escape"}),
    )
    .await;
    assert_eq!(code, 400);
    let (_, state) = call("POST", get("/portal/local/stop"), shell, json!({})).await;
    assert_eq!(state["running"], false);
    host.shutdown.shutdown();
    std::env::remove_var("OPENAI_API_KEY");
}

#[cfg(unix)]
#[tokio::test]
async fn managed_portal_starts_and_stops() {
    use std::os::unix::fs::PermissionsExt;
    let home = std::env::var("HOME").unwrap();
    let dir = tempfile::tempdir_in(home).unwrap();
    let binary = dir.path().join("mini");
    std::fs::write(&binary, r##"#!/bin/sh
while [ "$1" != "--listen" ]; do shift; done
shift
exec python3 -c 'import http.server,sys,json
class H(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  self.send_response(200); self.end_headers(); self.wfile.write(b"{\"ok\":true,\"service\":\"mini-portal\"}")
http.server.HTTPServer(("127.0.0.1",int(sys.argv[1].split(":")[-1])),H).serve_forever()' "$1"
"##).unwrap();
    std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o700)).unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    drop(listener);
    let controller = mini_host::local_portal::LocalPortal::new(dir.path()).with_executable(binary);
    let options = || mini_host::local_portal::StartOptions {
        listen: Some(addr.to_string()),
        ..Default::default()
    };
    let started = serde_json::to_value(controller.start(options()).await.unwrap()).unwrap();
    assert_eq!(started["running"], true);
    assert!(started["pid"].is_u64());
    let again = serde_json::to_value(controller.start(options()).await.unwrap()).unwrap();
    assert_eq!(again["pid"], started["pid"]);
    let stopped = serde_json::to_value(controller.stop().await).unwrap();
    assert_eq!(stopped["running"], false);
}
