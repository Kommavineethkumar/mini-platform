//! `POST /api/v1/app-update/install` on a real host (port 0): only the shell (the person pressing Install and restart in
//! Mini's own window) may ask Mini to replace itself. The command line may read the status and ask for a check, never
//! download or install: its token is held by every local script and by an agent's shell tool. With no newer version
//! known there is nothing to install. (What is refused once a download is held, and the swap itself, are in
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

async fn register_agent(host: &mini_host::RunningHost) -> String {
    let url = format!("{}/api/v1/agents", host.url());
    let shell = host.shell_token.clone();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let mut resp = a.post(&url).header("Authorization", &format!("Bearer {shell}")).header("Content-Type", "application/json").send(br#"{"name":"helper","kind":"mcp"}"#.as_slice()).unwrap();
        let body: Value = serde_json::from_str(&resp.body_mut().read_to_string().unwrap()).unwrap();
        body["token"].as_str().expect("an agent token").to_string()
    })
    .await
    .unwrap()
}

/// The command line speaking for an agent (`--as-agent`).
async fn call_as_agent(method: &'static str, url: String, token: String) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        assert_eq!(method, "POST");
        let mut resp = a.post(&url).header("Authorization", &auth).header("x-mini-as-agent", "helper").header("Content-Type", "application/json").send(b"{}".as_slice()).unwrap();
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn only_the_person_can_ask_mini_to_replace_itself() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let url = format!("{}/api/v1/app-update/install", host.url());

    let (status, _) = call("POST", url.clone(), "not-a-token".into()).await;
    assert_eq!(status, 401);
    // An agent, whether it has its own token or speaks through the command line, is not the person.
    let agent = register_agent(&host).await;
    for path in ["/api/v1/app-update/install", "/api/v1/app-update/download", "/api/v1/app-update/check"] {
        let (status, body) = call("POST", format!("{}{path}", host.url()), agent.clone()).await;
        assert_eq!(status, 403, "{path}: {body}");
        let (status, body) = call_as_agent("POST", format!("{}{path}", host.url()), host.cli_token.clone()).await;
        assert_eq!(status, 403, "{path} as an agent on the command line: {body}");
    }
    let (status, _) = call("GET", format!("{}/api/v1/app-update", host.url()), agent).await;
    assert_eq!(status, 403);

    // The command line, even run by the person, never downloads or installs: whoever holds its token (a script, an
    // agent's shell tool) would otherwise replace Mini and restart it with nobody asked.
    for path in ["/api/v1/app-update/install", "/api/v1/app-update/download"] {
        let (status, body) = call("POST", format!("{}{path}", host.url()), host.cli_token.clone()).await;
        assert_eq!(status, 403, "{path} from the command line: {body}");
    }
    // It may still ask what there is (`mini update --check`).
    let (status, body) = call("POST", format!("{}/api/v1/app-update/check", host.url()), host.cli_token.clone()).await;
    assert_eq!(status, 200, "{body}");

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
    // `mini update --check` reads the same status, and says nothing about whether the window works.
    let (status, body) = call("GET", url.clone(), host.cli_token.clone()).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["install"]["supported"], false, "{body}");
    assert!(mini_host::app_update_swap::probation(&profile).is_some(), "anything but the shell confirms nothing");

    let (status, body) = call("GET", url, host.shell_token.clone()).await;
    assert_eq!(status, 200, "{body}");
    // A test binary is not an installed release: nothing here can be swapped, and the status says so.
    assert_eq!(body["install"]["supported"], false, "{body}");
    assert_eq!(body["install"]["installed"], Value::Null);
    assert!(mini_host::app_update_swap::probation(&profile).is_none(), "the shell reaching the host confirms the start");
}
