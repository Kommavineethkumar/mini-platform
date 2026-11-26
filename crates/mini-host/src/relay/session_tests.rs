use super::*;
use futures_util::StreamExt;
use std::{sync::Arc, time::Duration};

struct Terminal {
    output: tokio::sync::broadcast::Sender<Vec<u8>>,
    input: tokio::sync::mpsc::UnboundedSender<crate::PtyInput>,
    attaches: std::sync::atomic::AtomicUsize,
}
impl crate::PtyApi for Terminal {
    fn attach(&self, _: &str) -> Option<crate::PtyAttachment> {
        self.attaches.fetch_add(1, Ordering::Relaxed);
        Some((self.input.clone(), self.output.subscribe(), vec![]))
    }
}

#[tokio::test]
async fn events_and_terminal_close_when_paired_user_token_expires() {
    let dir = tempfile::tempdir().unwrap();
    let (input, _input_rx) = tokio::sync::mpsc::unbounded_channel();
    let terminal = Terminal {
        output: tokio::sync::broadcast::channel(4).0,
        input,
        attaches: Default::default(),
    };
    let host = crate::HostBuilder::new(dir.path())
        .memory_keystore()
        .port(0)
        .pty(Arc::new(terminal))
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    for endpoint in ["/api/v1/events", "/api/v1/ws/pty/test"] {
        let (token, _) = host
            .state
            .mint_token(
                mini_store::TokenKind::Shell,
                None,
                None,
                json!({"relay":true}),
                Some(200),
            )
            .unwrap();
        let url = format!("ws://{}{}?token={token}", host.addr, endpoint);
        let (mut socket, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        tokio::time::timeout(Duration::from_secs(3), async {
            while let Some(frame) = socket.next().await {
                if frame.unwrap().is_close() {
                    return;
                }
            }
        })
        .await
        .expect("expired remote user socket stayed open");
    }
    host.stop().await.unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn abort_and_stop_cancel_pending_startup_without_stale_starting() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join("bin/cloudflared-2026.11.0");
    std::fs::create_dir_all(&bin).unwrap();
    let binary = bin.join("cloudflared");
    std::fs::write(&binary, "#!/bin/sh\nexec /bin/sleep 60\n").unwrap();
    std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o700)).unwrap();
    let state = crate::HostBuilder::new(dir.path())
        .memory_keystore()
        .build()
        .unwrap()
        .state;
    for abort in [true, false] {
        let s = state.clone();
        let task = tokio::spawn(async move { s.relay.start(&s).await });
        tokio::time::timeout(Duration::from_secs(2), async {
            while !state.relay.starting.load(Ordering::Relaxed) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        if abort {
            task.abort();
            let _ = task.await;
        } else {
            tokio::time::timeout(Duration::from_secs(1), state.relay.stop(&state))
                .await
                .unwrap();
            assert!(task.await.unwrap().is_err());
        }
        assert!(!state.relay.starting.load(Ordering::Relaxed));
        assert_eq!(
            state.relay.snapshot(&state).unwrap()["status"]["state"],
            "stopped"
        );
    }
    // Stop must also cancel a start already queued behind another operation.
    let operation = state.relay.operation.lock().await;
    let start = state.relay.start(&state);
    tokio::pin!(start);
    tokio::select! {
        biased;
        _ = &mut start => panic!("start bypassed operation lock"),
        _ = tokio::task::yield_now() => {},
    }
    let stop = state.relay.stop(&state);
    tokio::pin!(stop);
    tokio::select! {
        biased;
        _ = &mut stop => panic!("stop bypassed operation lock"),
        _ = tokio::task::yield_now() => {},
    }
    drop(operation);
    let (started, ()) =
        tokio::time::timeout(Duration::from_secs(1), async { tokio::join!(start, stop) })
            .await
            .unwrap();
    assert!(started.is_err());
    assert!(!state.relay.starting.load(Ordering::Relaxed));
}

fn paired(state: &S, scope: sessions::Scope) -> sessions::Session {
    let mut sessions = state.relay.sessions.lock().unwrap();
    let invite = sessions.pair("https://mini.example.com", scope);
    sessions.exchange(state, invite["token"].as_str().unwrap(), None, None).unwrap()
}

fn install_session_app(dir: &std::path::Path, state: &S) {
    let app = dir.join("session-app");
    std::fs::create_dir(&app).unwrap();
    std::fs::write(app.join("manifest.json"), json!({
        "schema":"mini.app/v1", "id":"dev.test.session", "name":"Session fixture", "version":"1.0.0",
        "publisher":{"id":"test","name":"Test"}, "entry":{"ui":"index.html"},
        "views":[{"id":"main","title":"Test","slots":["pane"],"default":"pane"}]
    }).to_string()).unwrap();
    std::fs::write(app.join("index.html"), "session fixture").unwrap();
    crate::apps::dev_link(state, &app).unwrap();
}

#[tokio::test]
async fn read_only_scope_blocks_writes_and_pty_for_shell_and_derived_tokens_on_localhost() {
    let dir = tempfile::tempdir().unwrap();
    let (input, _rx) = tokio::sync::mpsc::unbounded_channel();
    let terminal = Arc::new(Terminal { output: tokio::sync::broadcast::channel(4).0, input, attaches: Default::default() });
    let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).pty(terminal.clone()).build().unwrap().serve().await.unwrap();
    install_session_app(dir.path(), &host.state);
    let readonly = paired(&host.state, sessions::Scope::ReadOnly);
    let full = paired(&host.state, sessions::Scope::Full);
    let client = reqwest::Client::new();
    let minted = client.post(format!("{}/api/v1/apps/dev.test.session/token", host.url()))
        .bearer_auth(&readonly.token).json(&json!({"scope":"full", "relayScope":"full"})).send().await.unwrap();
    assert_eq!(minted.status(), 200);
    let minted: Value = minted.json().await.unwrap();
    let app_token = minted["token"].as_str().unwrap();
    for token in [&readonly.token, app_token] {
        assert!(crate::auth::resolve(&host.state, token).unwrap().read_only);
        assert_eq!(client.get(format!("{}/api/v1/status", host.url())).bearer_auth(token).send().await.unwrap().status(), 200);
        for (method, path) in [
            (reqwest::Method::POST, "/api/v1/actions/invoke"),
            (reqwest::Method::POST, "/api/v1/cap/host.pty/spawn"),
            (reqwest::Method::POST, "/api/v1/cap/storage.kv/set"),
            (reqwest::Method::PUT, "/api/v1/settings/core"),
            (reqwest::Method::PUT, "/api/v1/layout"),
            (reqwest::Method::POST, "/api/v1/views/open"),
            (reqwest::Method::POST, "/api/v1/surfaces/dev.test.session/main/status"),
            (reqwest::Method::GET, "/api/v1/portal/account/anything"),
            (reqwest::Method::GET, "/api/v1/service/dev.test.session/test/anything"),
        ] {
            let response = client.request(method.clone(), format!("{}{path}", host.url())).bearer_auth(token).json(&json!({})).send().await.unwrap();
            assert_eq!(response.status(), 403, "{method} {path}");
        }
        let (mut events, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={token}", host.addr)).await.unwrap();
        assert!(events.next().await.unwrap().unwrap().to_text().unwrap().contains("hello"));
        events.close(None).await.unwrap();
        let error = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/ws/pty/test?token={token}", host.addr)).await.unwrap_err();
        assert!(matches!(error, tokio_tungstenite::tungstenite::Error::Http(ref response) if response.status() == 403));
    }
    assert_eq!(terminal.attaches.load(Ordering::Relaxed), 0, "readonly must be denied before terminal attach");
    assert_eq!(client.put(format!("{}/api/v1/layout", host.url())).bearer_auth(&full.token).json(&json!({"panes":[],"mode":"2"})).send().await.unwrap().status(), 200);
    assert_eq!(client.get(format!("{}/api/v1/layout", host.url())).bearer_auth(&readonly.token).send().await.unwrap().json::<Value>().await.unwrap()["mode"], "2");
    host.stop().await.unwrap();
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn assert_closed(socket: &mut Socket) {
    tokio::time::timeout(Duration::from_millis(500), async {
        while let Some(frame) = socket.next().await {
            if frame.unwrap().is_close() { return; }
        }
    }).await.expect("revocation waited for the one-second validity timer");
}

#[tokio::test]
async fn individual_revoke_immediately_closes_events_and_pty_and_preserves_other_device() {
    use futures_util::SinkExt;
    use tokio_tungstenite::tungstenite::Message;
    let dir = tempfile::tempdir().unwrap();
    let (input, mut input_rx) = tokio::sync::mpsc::unbounded_channel();
    let terminal = Arc::new(Terminal { output: tokio::sync::broadcast::channel(4).0, input, attaches: Default::default() });
    let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).pty(terminal.clone()).build().unwrap().serve().await.unwrap();
    let revoked = paired(&host.state, sessions::Scope::Full);
    let survivor = paired(&host.state, sessions::Scope::Full);
    let derived = |token: &str| host.state.mint_token(mini_store::TokenKind::App, Some("dev.test.session"), None,
        json!({"parentToken":crate::state::hash_token(token)}), Some(60_000)).unwrap().0;
    let child = derived(&revoked.token);
    let grandchild = derived(&child);
    let survivor_child = derived(&survivor.token);
    let mut sockets = Vec::new();
    for token in [&revoked.token, &child, &grandchild] {
        let (mut socket, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={token}", host.addr)).await.unwrap();
        assert!(socket.next().await.unwrap().unwrap().to_text().unwrap().contains("hello"));
        sockets.push(socket);
    }
    let (mut pty, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/ws/pty/test?token={}", host.addr, revoked.token)).await.unwrap();
    pty.send(Message::Binary(b"before".to_vec().into())).await.unwrap();
    assert!(matches!(input_rx.recv().await.unwrap(), crate::PtyInput::Data(bytes) if bytes == b"before"));
    sockets.push(pty);
    let (mut survivor_events, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={survivor_child}", host.addr)).await.unwrap();
    survivor_events.next().await.unwrap().unwrap();
    let (mut survivor_pty, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/ws/pty/test?token={}", host.addr, survivor.token)).await.unwrap();
    // Let every initial interval tick elapse; closing within 500ms must then be event driven.
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert!(host.state.relay.sessions.lock().unwrap().revoke(&host.state, &revoked.metadata.id).unwrap());
    for socket in &mut sockets { assert_closed(socket).await; }
    for token in [&revoked.token, &child, &grandchild] {
        assert!(crate::auth::resolve(&host.state, token).is_err());
    }
    assert!(crate::auth::resolve(&host.state, &survivor_child).is_ok());
    assert!(input_rx.try_recv().is_err());
    survivor_pty.send(Message::Binary(b"survives".to_vec().into())).await.unwrap();
    assert!(matches!(tokio::time::timeout(Duration::from_secs(1), input_rx.recv()).await.unwrap().unwrap(), crate::PtyInput::Data(bytes) if bytes == b"survives"));
    host.state.emit(mini_contract::Event::new("context.changed", json!({"stillConnected":true})));
    let frame = tokio::time::timeout(Duration::from_secs(1), survivor_events.next()).await.unwrap().unwrap().unwrap();
    assert!(frame.to_text().unwrap().contains("stillConnected"));
    assert_eq!(host.state.relay.sessions.lock().unwrap().list(&host.state).len(), 1);
    survivor_events.close(None).await.unwrap();
    survivor_pty.close(None).await.unwrap();
    host.stop().await.unwrap();
}


#[tokio::test]
async fn named_restart_keeps_sessions_through_failure_but_stop_and_quick_restart_revoke() {
    let dir = tempfile::tempdir().unwrap();
    let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(17411).build().unwrap().state;
    state.set_port(17411);
    // Deliberately conflict the gateway and host ports: fail before bootstrap/DNS/network activity.
    state.store.setting_set("relay.config", &json!({"mode":"named","publicHostname":"mini.example.com","originPort":17411})).unwrap();
    *state.relay.token.lock().unwrap() = "fixture-token".to_string().into();
    let session = paired(&state, sessions::Scope::ReadOnly);
    let (app_token, _) = state.mint_token(mini_store::TokenKind::App, Some("dev.test.session"), None,
        json!({"parentToken":crate::state::hash_token(&session.token)}), Some(60_000)).unwrap();
    let grant = state.relay.sessions.lock().unwrap().asset_grant(&session, "/apps/dev.test.session/1/").unwrap();
    for _ in 0..2 {
        let error = state.relay.start(&state).await.unwrap_err().to_string();
        assert!(error.contains("separate port"), "{error}");
        assert!(crate::auth::resolve(&state, &app_token).unwrap().read_only);
        let mut sessions = state.relay.sessions.lock().unwrap();
        let listed = sessions.list(&state);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, session.metadata.id);
        assert_eq!(listed[0].expires_at, session.metadata.expires_at);
        assert!(sessions.asset_allowed(&state, &grant, "/apps/dev.test.session/1/index.html"));
    }
    state.relay.stop(&state).await;
    assert!(crate::auth::resolve(&state, &app_token).is_err());
    assert!(state.relay.sessions.lock().unwrap().list(&state).is_empty());
    let quick = paired(&state, sessions::Scope::Full);
    state.store.setting_set("relay.config", &json!({"mode":"quick","originPort":17411})).unwrap();
    assert!(state.relay.start(&state).await.is_err());
    assert!(crate::auth::resolve(&state, &quick.token).is_err());
}

#[test]
fn open_signed_in_is_full_scope_and_respects_max_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let state = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
    let mut sessions = state.relay.sessions.lock().unwrap();
    let (first, issued) = sessions.open_signed_in(&state, Some("Laptop"), None, false).unwrap();
    assert_eq!(first.metadata.scope, sessions::Scope::Full);
    assert!(issued.is_none() && !first.metadata.remembered && first.device.is_none());
    for _ in 1..sessions::MAX_SESSIONS {
        sessions.open_signed_in(&state, None, None, false).unwrap();
    }
    assert!(matches!(sessions.open_signed_in(&state, None, None, false), Err(sessions::ExchangeError::Full)));
    assert_eq!(sessions.count(), sessions::MAX_SESSIONS);
}

#[test]
fn open_signed_in_remember_issues_a_device() {
    let dir = tempfile::tempdir().unwrap();
    let state = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
    let (session, issued) = state.relay.sessions.lock().unwrap().open_signed_in(&state, Some("Phone"), None, true).unwrap();
    let issued = issued.expect("a remembered device");
    assert!(session.metadata.remembered && session.device.as_deref() == Some(issued.id.as_str()));
    assert_eq!(devices::list(&state).unwrap().len(), 1);
    // The same device cap as pairing: a ninth remembered device is refused and leaves no half-signed-in session.
    for _ in 1..8 {
        state.relay.sessions.lock().unwrap().open_signed_in(&state, None, None, true).unwrap();
    }
    let before = state.relay.sessions.lock().unwrap().count();
    let error = state.relay.sessions.lock().unwrap().open_signed_in(&state, None, None, true).err().expect("must fail");
    assert!(error.to_string().contains("Too many remembered devices"), "{error}");
    assert_eq!(state.relay.sessions.lock().unwrap().count(), before);
}
