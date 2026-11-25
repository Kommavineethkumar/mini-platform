use super::*;
use crate::HostBuilder;
use futures_util::StreamExt;

fn host() -> (tempfile::TempDir, S) {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path())
        .memory_keystore()
        .port(0)
        .build()
        .unwrap();
    (dir, host.state)
}

#[tokio::test]
async fn pairing_is_one_use_expiring_and_revoked_by_stop() {
    let (_dir, state) = host();
    let mut sessions = sessions::Sessions::default();
    let invite = sessions.pair("https://mini.example.com", sessions::Scope::Full);
    let token = invite["token"].as_str().unwrap();
    assert!(!invite["url"].as_str().unwrap().contains("?"));
    let session = sessions.exchange(&state, token, None, None).unwrap();
    assert!(sessions.exchange(&state, token, None, None).is_err());
    assert!(sessions.get(&state, &session.token).is_some());
    sessions.clear(&state);
    assert!(crate::auth::resolve(&state, &session.token).is_err());
    assert!(sessions.get(&state, &session.token).is_none());
    let old = sessions.pair("https://mini.example.com", sessions::Scope::Full);
    sessions.pair("https://mini.example.com", sessions::Scope::Full);
    assert!(sessions
        .exchange(&state, old["token"].as_str().unwrap(), None, None)
        .is_err());
}

#[tokio::test]
async fn management_requires_user_and_never_returns_or_persists_token() {
    let dir = tempfile::tempdir().unwrap();
    let running = HostBuilder::new(dir.path())
        .memory_keystore()
        .port(0)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let client = reqwest::Client::new();
    let url = format!("{}/api/v1/relay", running.url());
    assert_eq!(client.get(&url).send().await.unwrap().status(), 401);
    let response = client.put(&url).bearer_auth(&running.shell_token).json(&json!({
        "mode":"named","publicHostname":"mini.example.com","dnsEnabled":true,"dnsProtocol":"http3",
        "tunnelProtocol":"auto","tunnelToken":"secret-test-token"
    })).send().await.unwrap();
    assert_eq!(response.status(), 200);
    let text = response.text().await.unwrap();
    assert!(!text.contains("secret-test-token"));
    let data: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(data["status"]["tokenConfigured"], true);
    assert_eq!(data["config"]["dnsProtocol"], "http3");
    let store = &running.state.store;
    assert!(!store
        .setting_get("relay.config")
        .unwrap()
        .unwrap()
        .to_string()
        .contains("secret-test-token"));
    let bad = client
        .put(&url)
        .bearer_auth(&running.shell_token)
        .json(&json!({"dnsProtocol":"invented"}))
        .send()
        .await
        .unwrap();
    assert_eq!(bad.status(), 400);
    running.stop().await.unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn gateway_pairs_serves_ui_and_api_and_blocks_local_bootstrap() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, state) = host();
    state.set_port(7410);
    let app_dir = dir.path().join("app");
    std::fs::create_dir(&app_dir).unwrap();
    std::fs::write(app_dir.join("manifest.json"),json!({"schema":"mini.app/v1","id":"dev.test.relay","name":"Relay fixture","version":"1.0.0","publisher":{"id":"test","name":"Test"},"entry":{"ui":"index.html"},"views":[{"id":"main","title":"Test","slots":["pane"],"default":"pane"}]}).to_string()).unwrap();
    std::fs::write(
        app_dir.join("index.html"),
        "<script type=\"module\" src=\"./main.js\"></script>",
    )
    .unwrap();
    std::fs::write(app_dir.join("main.js"), "import './chunk.js';").unwrap();
    std::fs::write(app_dir.join("chunk.js"), "export const ready=true;").unwrap();
    crate::apps::dev_link(&state, &app_dir).unwrap();
    let binary = dir.path().join("fake-cloudflared");
    std::fs::write(&binary,"#!/bin/sh\necho '{\"message\":\"https://test.trycloudflare.com\"}' >&2\necho '{\"message\":\"Registered tunnel connection\",\"connIndex\":0}' >&2\nexec sleep 60\n").unwrap();
    std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o700)).unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let tunnel = TunnelManager::start(TunnelConfig {
        binary,
        profile_dir: dir.path().into(),
        origin_port: port,
        protocol: TunnelProtocol::Auto,
        mode: TunnelMode::Quick,
        edge_addrs: vec![],
        quick_service: None,
    })
    .await
    .unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(2), async {
        while tunnel.snapshot().public_url.is_none() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    let stream = Router::new()
        .route(
            "/api/v1/test-stream",
            get(|_caller: Caller| async {
                axum::response::Sse::new(
                    futures_util::stream::once(async {
                        Ok::<_, std::convert::Infallible>(
                            axum::response::sse::Event::default().data("ready"),
                        )
                    })
                    .chain(futures_util::stream::pending()),
                )
            }),
        )
        .with_state(state.clone());
    let app = Router::new()
        .fallback_service(
            crate::api::router(state.clone(), true)
                .merge(router(state.clone()))
                .merge(stream),
        )
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            gateway::guard,
        ));
    let gateway = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    *state.relay.runtime.lock().unwrap() = Some(Runtime {
        tunnel,
        gateway,
        _provisioning: None,
        port,
    });
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();
    let base = format!("http://127.0.0.1:{port}");
    let get = |path: &str| {
        client
            .get(format!("{base}{path}"))
            .header("Host", "test.trycloudflare.com")
    };
    assert_eq!(get("/").send().await.unwrap().status(), 200);
    assert_eq!(
        get("/api/v1/dev/shell-token")
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    assert_eq!(get("/api/v1/status").send().await.unwrap().status(), 401);
    assert_eq!(client.get(&base).send().await.unwrap().status(), 403);
    let pair = state
        .relay
        .sessions
        .lock()
        .unwrap()
        .pair("https://test.trycloudflare.com", sessions::Scope::Full);
    let paired = client
        .post(format!("{base}/_relay/session"))
        .header("Host", "test.trycloudflare.com")
        .json(&json!({"token":pair["token"]}))
        .send()
        .await
        .unwrap();
    assert_eq!(paired.status(), 200);
    let body: Value = paired.json().await.unwrap();
    let token = body["token"].as_str().unwrap();
    let app_credentials = client
        .post(format!("{base}/api/v1/apps/dev.test.relay/token"))
        .header("Host", "test.trycloudflare.com")
        .bearer_auth(token)
        .json(&json!({}))
        .send()
        .await
        .unwrap();
    assert_eq!(app_credentials.status(), 200);
    let app_credentials: Value = app_credentials.json().await.unwrap();
    let app_token = app_credentials["token"].as_str().unwrap();
    assert!(crate::auth::resolve(&state, app_token).is_ok());
    assert!(app_credentials["expiresAt"].as_i64().unwrap() <= body["expiresAt"].as_i64().unwrap());
    let cookie = format!("__Host-mini-relay={token}");
    let bootstrap: Value = get("/api/v1/dev/shell-token")
        .header("Cookie", &cookie)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(bootstrap["token"], token);
    assert_ne!(token, state.shell_token);
    assert_eq!(
        get("/")
            .header("Cookie", &cookie)
            .send()
            .await
            .unwrap()
            .status(),
        200
    );
    assert_eq!(
        get("/api/v1/status")
            .bearer_auth(token)
            .send()
            .await
            .unwrap()
            .status(),
        200
    );
    assert_eq!(
        get("/api/v1/status")
            .header("Cookie", &cookie)
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    assert_eq!(
        get("/api/v1/status")
            .bearer_auth(token)
            .header("Origin", "https://evil.example")
            .send()
            .await
            .unwrap()
            .status(),
        403
    );
    assert_eq!(
        get("/api/v1/relay")
            .bearer_auth(token)
            .send()
            .await
            .unwrap()
            .status(),
        403
    );
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    let mut request = format!("ws://127.0.0.1:{port}/api/v1/events?token={token}")
        .into_client_request()
        .unwrap();
    request
        .headers_mut()
        .insert("Host", "test.trycloudflare.com".parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    assert!(ws
        .next()
        .await
        .unwrap()
        .unwrap()
        .to_text()
        .unwrap()
        .contains("hello"));
    ws.close(None).await.unwrap();
    let mut stream = get("/api/v1/test-stream")
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
        .bytes_stream();
    let chunk = tokio::time::timeout(std::time::Duration::from_secs(2), stream.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(std::str::from_utf8(&chunk).unwrap().contains("data: ready"));
    drop(stream);
    let asset = get("/apps/dev.test.relay/1.0.0/index.html")
        .header("Cookie", &cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(asset.status(), 307);
    let asset_url = asset.headers()["location"].to_str().unwrap();
    // The shell frames the app with `referrerpolicy="no-referrer"`: the frame's navigation names
    // no page, and the browser reports it same-origin.
    let html = get(asset_url)
        .header("Sec-Fetch-Site", "same-origin")
        .send()
        .await
        .unwrap();
    assert_eq!(html.status(), 200);
    assert_eq!(html.headers()["referrer-policy"], crate::auth::APP_REFERRER_POLICY);
    let csp = html.headers()["content-security-policy"].to_str().unwrap();
    assert!(csp.contains("sandbox allow-scripts"));
    assert!(csp.contains("https://test.trycloudflare.com/_relay/assets/"));
    // Opaque module requests intentionally carry neither cookies nor API tokens.
    // The frame's own requests name the tunnel's origin in `Referer`, as the page's policy says.
    for name in ["main.js", "chunk.js"] {
        assert_eq!(
            get(&asset_url.replace("index.html", name))
                .header("Origin", "null")
                .header("Referer", "https://test.trycloudflare.com/")
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
    }
    // Another website's sandboxed frame or script include gets none of the app's files.
    for headers in [
        &[("Origin", "null")][..],
        &[("Origin", "null"), ("Referer", "https://evil.example/")],
        &[("Sec-Fetch-Site", "cross-site"), ("Referer", "https://evil.example/")],
    ] {
        let mut request = get(&asset_url.replace("index.html", "main.js"));
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        assert_eq!(request.send().await.unwrap().status(), 403, "{headers:?}");
    }
    assert_eq!(
        get(&asset_url.replace("dev.test.relay", "dev.test.other"))
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    assert_eq!(
        get("/apps/dev.test.relay/1.0.0/main.js")
            .header("Origin", "null")
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    let invite = state.relay.sessions.lock().unwrap().pair("https://test.trycloudflare.com", sessions::Scope::ReadOnly);
    let readonly: Value = client.post(format!("{base}/_relay/session"))
        .header("Host", "test.trycloudflare.com")
        .header("User-Agent", "private-identifier Chrome/100 Windows")
        .json(&json!({"token":invite["token"],"scope":"full","deviceName":"<Laptop>"}))
        .send().await.unwrap().json().await.unwrap();
    assert_eq!(readonly["session"]["scope"], "read-only", "exchange cannot escalate grant scope");
    assert_eq!(readonly["session"]["label"], "Laptop");
    let readonly_token = readonly["token"].as_str().unwrap();
    let readonly_app: Value = client.post(format!("{base}/api/v1/apps/dev.test.relay/token"))
        .header("Host", "test.trycloudflare.com").bearer_auth(readonly_token).json(&json!({}))
        .send().await.unwrap().json().await.unwrap();
    let readonly_app_token = readonly_app["token"].as_str().unwrap();
    for credential in [readonly_token, readonly_app_token] {
        assert_eq!(get("/api/v1/status").bearer_auth(credential).send().await.unwrap().status(), 200);
        for path in ["/api/v1/actions/invoke", "/api/v1/cap/host.pty/spawn"] {
            assert_eq!(client.post(format!("{base}{path}"))
                .header("Host", "test.trycloudflare.com").bearer_auth(credential).json(&json!({}))
                .send().await.unwrap().status(), 403);
        }
        let mut request = format!("ws://127.0.0.1:{port}/api/v1/ws/pty/test?token={credential}").into_client_request().unwrap();
        request.headers_mut().insert("Host", "test.trycloudflare.com".parse().unwrap());
        let error = tokio_tungstenite::connect_async(request).await.unwrap_err();
        assert!(matches!(error, tokio_tungstenite::tungstenite::Error::Http(ref response) if response.status() == 403));
    }
    let mut request = format!("ws://127.0.0.1:{port}/api/v1/events?token={app_token}").into_client_request().unwrap();
    request.headers_mut().insert("Host", "test.trycloudflare.com".parse().unwrap());
    let (mut derived_events, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    derived_events.next().await.unwrap().unwrap();
    assert!(state.relay.sessions.lock().unwrap().revoke(&state, body["session"]["id"].as_str().unwrap()).unwrap());
    tokio::time::timeout(std::time::Duration::from_millis(500), async {
        while let Some(frame) = derived_events.next().await {
            if frame.unwrap().is_close() { break; }
        }
    }).await.expect("revoked gateway events stayed open");
    for credential in [token, app_token] {
        assert_eq!(get("/api/v1/status").bearer_auth(credential).send().await.unwrap().status(), 401);
    }
    assert_eq!(get("/api/v1/dev/shell-token").header("Cookie", &cookie).send().await.unwrap().status(), 401);
    assert_eq!(get(asset_url).send().await.unwrap().status(), 401);
    assert_eq!(get("/api/v1/status").bearer_auth(readonly_app_token).send().await.unwrap().status(), 200);
    state.relay.stop(&state).await;
    assert!(crate::auth::resolve(&state, readonly_token).is_err());
    assert!(crate::auth::resolve(&state, token).is_err());
    assert!(crate::auth::resolve(&state, app_token).is_err());
}
