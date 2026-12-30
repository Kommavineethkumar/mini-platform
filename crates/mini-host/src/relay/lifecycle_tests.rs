use super::*;
use mini_seal::osstore::{MemoryKeyStore, ProtectionLevel};

#[tokio::test]
async fn relay_cannot_authorize_independent_persistent_agent_credentials() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path())
        .memory_keystore()
        .port(0)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let remote = {
        let mut sessions = host.state.relay.sessions.lock().unwrap();
        let pair = sessions.pair("https://test.example.com", sessions::Scope::Full);
        sessions
            .exchange(&host.state, pair["token"].as_str().unwrap(), None, None)
            .unwrap()
    };
    let client = reqwest::Client::new();
    let response = client
        .post(format!("{}/api/v1/agents", host.url()))
        .bearer_auth(&remote.token)
        .json(&json!({"name":"remote-agent"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 403);
    let request: Value = client
        .post(format!("{}/api/v1/agents/connect", host.url()))
        .json(&json!({"name":"pending-agent"}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let path = format!(
        "{}/api/v1/requests/{}/decide",
        host.url(),
        request["requestId"].as_str().unwrap()
    );
    let response = client
        .post(&path)
        .bearer_auth(&remote.token)
        .json(&json!({"decision":"allow_once"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 403);
    let response = client
        .post(&path)
        .bearer_auth(&host.shell_token)
        .json(&json!({"decision":"allow_once"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    host.stop().await.unwrap();
}

#[test]
fn named_token_survives_restart_is_profile_scoped_and_can_be_cleared() {
    let dir = tempfile::tempdir().unwrap();
    let backend = MemoryKeyStore::new();
    let make = || {
        crate::HostBuilder::new(dir.path())
            .os_keystore(backend.clone())
            .build()
            .unwrap()
    };
    let first = make();
    first
        .state
        .relay
        .credentials
        .save(&first.state.store, "named-secret")
        .unwrap();
    assert!(!first
        .state
        .store
        .settings_all()
        .unwrap()
        .values()
        .any(|v| v.to_string().contains("named-secret")));
    drop(first);
    let second = make();
    assert_eq!(
        second.state.relay.token.lock().unwrap().as_str(),
        "named-secret"
    );
    second
        .state
        .relay
        .credentials
        .save(&second.state.store, "replacement")
        .unwrap();
    drop(second);
    let third = make();
    assert_eq!(
        third.state.relay.token.lock().unwrap().as_str(),
        "replacement"
    );
    let other_dir = tempfile::tempdir().unwrap();
    let other = crate::HostBuilder::new(other_dir.path())
        .os_keystore(backend.clone())
        .build()
        .unwrap();
    assert!(other.state.relay.token.lock().unwrap().is_empty());
    other
        .state
        .store
        .setting_set(
            "relay.credential",
            &third
                .state
                .store
                .setting_get("relay.credential")
                .unwrap()
                .unwrap(),
        )
        .unwrap();
    assert!(other
        .state
        .relay
        .credentials
        .load(&other.state.store)
        .is_err());
    other
        .state
        .relay
        .credentials
        .save(&other.state.store, "other-profile")
        .unwrap();
    assert_eq!(
        third
            .state
            .relay
            .credentials
            .load(&third.state.store)
            .unwrap()
            .as_str(),
        "replacement"
    );
    third
        .state
        .relay
        .credentials
        .save(&third.state.store, "")
        .unwrap();
    drop(third);
    assert!(make().state.relay.token.lock().unwrap().is_empty());
}

#[test]
fn failed_or_weak_credential_store_never_replaces_a_saved_secret() {
    let dir = tempfile::tempdir().unwrap();
    let backend = MemoryKeyStore::new();
    let host = crate::HostBuilder::new(dir.path())
        .os_keystore(backend.clone())
        .build()
        .unwrap();
    let relay = &host.state.relay;
    relay.credentials.save(&host.state.store, "first").unwrap();
    backend.set_unavailable(Some("offline"));
    assert!(relay
        .credentials
        .save(&host.state.store, "replacement")
        .is_err());
    backend.set_unavailable(None);
    assert_eq!(
        relay.credentials.load(&host.state.store).unwrap().as_str(),
        "first"
    );
    let weak = credentials::Credentials::new(
        dir.path(),
        Arc::new(MemoryKeyStore::with_level(ProtectionLevel::Weak)),
    )
    .unwrap();
    assert!(weak.save(&host.state.store, "unsafe").is_err());
}

#[tokio::test]
async fn preferences_preserve_sessions_and_generic_settings_cannot_bypass_management() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path())
        .memory_keystore()
        .port(0)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let session = {
        let mut sessions = host.state.relay.sessions.lock().unwrap();
        let pair = sessions.pair("https://test.example.com", sessions::Scope::Full);
        sessions
            .exchange(&host.state, pair["token"].as_str().unwrap(), None, None)
            .unwrap()
    };
    let client = reqwest::Client::new();
    let url = format!("{}/api/v1/relay", host.url());
    let response = client
        .put(&url)
        .bearer_auth(&host.shell_token)
        .json(&json!({"autoStart":true}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    assert!(crate::auth::resolve(&host.state, &session.token).is_ok());
    let response = client
        .put(format!("{}/api/v1/settings/core", host.url()))
        .bearer_auth(&host.shell_token)
        .json(&json!({"relay.config":{"autoStart":false}}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 403);
    let response = client
        .put(&url)
        .bearer_auth(&host.shell_token)
        .json(&json!({"tunnelProtocol":"quic"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    assert!(crate::auth::resolve(&host.state, &session.token).is_err());
    host.stop().await.unwrap();
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn keep_awake_tracks_starting_disabled_and_stopped() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path())
        .memory_keystore()
        .build()
        .unwrap();
    let s = &host.state;
    s.store
        .setting_set("relay.config", &json!({"preventSleep":true}))
        .unwrap();
    s.relay.sync_awake(s);
    assert!(s.relay.awake.lock().unwrap().is_none());
    s.relay.starting.store(true, Ordering::Relaxed);
    s.relay.sync_awake(s);
    assert!(s.relay.awake.lock().unwrap().is_some());
    s.store
        .setting_set("relay.config", &json!({"preventSleep":false}))
        .unwrap();
    s.relay.sync_awake(s);
    assert!(s.relay.awake.lock().unwrap().is_none());
    s.store
        .setting_set("relay.config", &json!({"preventSleep":true}))
        .unwrap();
    s.relay.sync_awake(s);
    s.relay.stop(s).await;
    assert!(s.relay.awake.lock().unwrap().is_none());
}

#[cfg(unix)]
#[tokio::test]
async fn a_start_with_mini_that_does_not_work_yet_is_tried_again_until_it_does() {
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join("bin/cloudflared-2026.11.0");
    std::fs::create_dir_all(&bin).unwrap();
    let binary = bin.join("cloudflared");
    crate::test_exec::write_executable(&binary, "#!/bin/sh\nif [ \"$1\" = --version ]; then exit 0; fi\necho '{\"message\":\"https://test.trycloudflare.com\"}' >&2\necho '{\"message\":\"Registered tunnel connection\",\"connIndex\":0}' >&2\nexec /bin/sleep 60\n");
    let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).build().unwrap();
    // The port is taken at first: starting fails, as it does while there is no network.
    let taken = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let config = json!({"autoStart":true,"originPort":taken.local_addr().unwrap().port()});
    host.state.store.setting_set("relay.config", &config).unwrap();
    let host = host.serve().await.unwrap();
    let status = || host.state.relay.snapshot(&host.state).unwrap()["status"].clone();
    let reach = |want: &'static str| async move {
        for _ in 0..500 {
            if status()["state"] == want { return; }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        panic!("expected {want}, still {}", status());
    };
    for _ in 0..250 {
        if !status()["error"].is_null() { break; }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(!status()["error"].is_null(), "the first try failed");
    reach("starting").await;
    drop(taken);
    reach("running").await;
    host.state.relay.stop(&host.state).await;
    host.stop().await.unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn auto_start_runs_after_host_listens_and_stop_keeps_it_stopped() {
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join("bin/cloudflared-2026.11.0");
    std::fs::create_dir_all(&bin).unwrap();
    let binary = bin.join("cloudflared");
    crate::test_exec::write_executable(&binary, "#!/bin/sh\nif [ \"$1\" = --version ]; then exit 0; fi\necho '{\"message\":\"https://test.trycloudflare.com\"}' >&2\necho '{\"message\":\"Registered tunnel connection\",\"connIndex\":0}' >&2\nexec /bin/sleep 60\n");
    let host = crate::HostBuilder::new(dir.path())
        .memory_keystore()
        .port(0)
        .build()
        .unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    host.state
        .store
        .setting_set("relay.config", &json!({"autoStart":true,"originPort":port}))
        .unwrap();
    let host = host.serve().await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while host.state.relay.snapshot(&host.state).unwrap()["status"]["state"] != "running" {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    host.state.relay.stop(&host.state).await;
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert_eq!(
        host.state.relay.snapshot(&host.state).unwrap()["status"]["state"],
        "stopped"
    );
    host.stop().await.unwrap();
}
