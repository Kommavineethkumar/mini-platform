use mini_host::{HostBuilder, RunningHost};
use serde_json::Value;

async fn host(role: &str) -> (RunningHost, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let running = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).role(role).build().unwrap().serve().await.unwrap();
    (running, dir)
}

async fn read_status(host: &RunningHost) -> Value {
    let url = format!("{}/api/v1/status", host.url());
    let token = host.shell_token.clone();
    tokio::task::spawn_blocking(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder().build().into();
        let response = agent.get(&url).header("Authorization", &format!("Bearer {token}")).call().unwrap();
        serde_json::from_str(&response.into_body().read_to_string().unwrap()).unwrap()
    }).await.unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn status_describes_runtime_capability_availability() {
    let (server, _server_dir) = host("server").await;
    let status = read_status(&server).await;
    assert_eq!(status["capabilityAvailability"]["host.webview"], serde_json::json!({"available":false,"reason":"headless"}));
    assert_eq!(status["capabilityAvailability"]["engine.chromium"]["available"], true);
    server.shutdown.shutdown();

    let (desktop, _desktop_dir) = host("desktop").await;
    let status = read_status(&desktop).await;
    assert_eq!(status["capabilityAvailability"]["host.webview"]["available"], true);
    // No provider in this host (it is registered by the macOS desktop shell), so an app can tell before it calls.
    assert_eq!(status["capabilityAvailability"]["host.desktop"], serde_json::json!({"available":false,"reason":"not_registered"}));
    desktop.shutdown.shutdown();

    let (mobile, _mobile_dir) = host("mobile").await;
    let status = read_status(&mobile).await;
    for capability in ["host.pty", "host.process", "engine.chromium"] {
        assert_eq!(status["capabilityAvailability"][capability], serde_json::json!({"available":false,"reason":"desktop_only"}), "{capability}");
    }
    mobile.shutdown.shutdown();
}
