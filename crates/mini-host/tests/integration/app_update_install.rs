//! `POST /api/v1/app-update/install` on a real host (port 0): only the shell may ask Mini to replace itself, and with no newer
//! version known there is nothing to install. (What is refused once a download is held, and the swap itself, are in
//! `app_update_install.rs` and `app_update_swap.rs`, where the release key and the install folder can be given.)

use mini_host::HostBuilder;
use serde_json::Value;
use std::time::Duration;

async fn call(method: &'static str, url: String, token: String) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        let mut resp = match method {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(b"{}".as_slice()).unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn only_the_shell_can_ask_mini_to_replace_itself() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let url = format!("{}/api/v1/app-update/install", host.url());

    let (status, _) = call("POST", url.clone(), host.cli_token.clone()).await;
    assert_eq!(status, 403, "the command line is not the shell");
    let (status, _) = call("POST", url.clone(), "not-a-token".into()).await;
    assert_eq!(status, 401);

    let (status, body) = call("POST", url, host.shell_token.clone()).await;
    assert_eq!(status, 404, "{body}");
    assert!(body.to_string().contains("no newer Mini to install"), "{body}");
}

#[tokio::test]
async fn the_status_says_this_copy_cannot_replace_itself_and_the_shell_asking_ends_a_probation() {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    let host = HostBuilder::new(&profile).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    // As if this build had just been swapped in and started once.
    let current = mini_host::app_update::current_version();
    mini_host::app_update_swap::begin_probation(&profile, "0.0.1", current).unwrap();
    let kind = mini_host::app_update_swap::Kind::Manual(mini_host::app_update_swap::Manual::NotARelease);
    assert_eq!(mini_host::app_update_swap::on_start(&profile, current, &kind), mini_host::app_update_swap::Start::OnProbation);

    let url = format!("{}/api/v1/app-update", host.url());
    let (status, _) = call("GET", url.clone(), host.cli_token.clone()).await;
    assert_eq!(status, 403);
    assert!(mini_host::app_update_swap::probation(&profile).is_some(), "anything but the shell confirms nothing");

    let (status, body) = call("GET", url, host.shell_token.clone()).await;
    assert_eq!(status, 200, "{body}");
    // A test binary is not an installed release: nothing here can be swapped, and the status says so.
    assert_eq!(body["install"]["supported"], false, "{body}");
    assert_eq!(body["install"]["installed"], Value::Null);
    assert!(mini_host::app_update_swap::probation(&profile).is_none(), "the shell reaching the host confirms the start");
}
