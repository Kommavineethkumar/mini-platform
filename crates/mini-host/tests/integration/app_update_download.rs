//! `POST /api/v1/app-update/download` on a real host (port 0): only the shell may start a download, and a copy of Mini built without a
//! release page says so instead of reaching for the network. (The 404 for no newer version and the 409 for a download already
//! running are in `app_update_stage.rs`, where the release page and key a build bakes in can be given.)

use mini_host::HostBuilder;
use serde_json::Value;
use std::time::Duration;

async fn post(url: String, token: String) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = a.post(&url).header("Authorization", &format!("Bearer {token}")).header("Content-Type", "application/json").send(b"{}".as_slice()).unwrap();
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn only_the_shell_can_start_a_download() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let url = format!("{}/api/v1/app-update/download", host.url());

    // Not the command line: its token is held by every local script, and a download is the first half of an install.
    let (status, body) = post(url.clone(), host.cli_token.clone()).await;
    assert_eq!(status, 403, "{body}");
    let (status, _) = post(url.clone(), "not-a-token".into()).await;
    assert_eq!(status, 401);

    let (status, body) = post(url, host.shell_token.clone()).await;
    assert_eq!(status, 404, "{body}");
    assert!(body.to_string().contains("no release page"), "{body}");
}
