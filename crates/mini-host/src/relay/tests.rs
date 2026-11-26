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
        transport: Transport::Tunnel(tunnel),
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
    // The shell's frame navigation is same-origin; only that gets an asset grant.
    let asset = get("/apps/dev.test.relay/1.0.0/index.html")
        .header("Cookie", &cookie)
        .header("Sec-Fetch-Site", "same-origin")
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
    // Through the tunnel the page names nothing to anyone: the grant in its URL is what lets its
    // frames load its files.
    assert_eq!(html.headers()["referrer-policy"], "no-referrer");
    let csp = html.headers()["content-security-policy"].to_str().unwrap();
    assert!(csp.contains("sandbox allow-scripts"));
    assert!(csp.contains("https://test.trycloudflare.com/_relay/assets/"));
    // Opaque module requests intentionally carry neither cookies nor API tokens: the session's
    // asset grant in their URL is their authority, whatever page they name (none, here).
    for name in ["main.js", "chunk.js"] {
        assert_eq!(
            get(&asset_url.replace("index.html", name))
                .header("Origin", "null")
                .header("Sec-Fetch-Site", "cross-site")
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
    }
    assert_eq!(
        get(&asset_url.replace("dev.test.relay", "dev.test.other"))
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    // The public path is refused through the tunnel whatever the request carries (Task 19 fix 1).
    assert_eq!(
        get("/apps/dev.test.relay/1.0.0/main.js")
            .header("Origin", "null")
            .send()
            .await
            .unwrap()
            .status(),
        403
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

async fn direct_host(public_url: &str) -> (tempfile::TempDir, crate::RunningHost, u16) {
    let dir = tempfile::tempdir().unwrap();
    let running = HostBuilder::new(dir.path())
        .memory_keystore()
        .port(0)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    running
        .state
        .store
        .setting_set(
            "relay.config",
            &json!({"mode":"direct","publicUrl":public_url,"originPort":port}),
        )
        .unwrap();
    (dir, running, port)
}

#[tokio::test]
async fn direct_start_spawns_no_tunnel_and_reports_the_url() {
    let (_dir, running, port) = direct_host("https://Mini.Example:8443/").await;
    let state = &running.state;
    // No cloudflared exists in this profile: starting at all proves no tunnel, DNS or sandbox was needed.
    state.relay.start(state).await.unwrap();
    assert!(matches!(
        state.relay.runtime.lock().unwrap().as_ref().unwrap().transport,
        Transport::Direct(_)
    ));
    assert_eq!(state.relay.public_url().await.as_deref(), Some("https://mini.example:8443"));
    assert_eq!(state.relay.gateway_port(), Some(port));
    let client = reqwest::Client::new();
    let url = format!("{}/api/v1/relay", running.url());
    let data: Value = client.get(&url).bearer_auth(&running.shell_token).send().await.unwrap().json().await.unwrap();
    assert_eq!(data["status"]["state"], "running");
    assert_eq!(data["status"]["url"], "https://mini.example:8443");
    assert_eq!(data["status"]["originPort"], port);
    assert_eq!(data["config"]["mode"], "direct");
    assert_eq!(data["config"]["publicUrl"], "https://Mini.Example:8443/");
    state.relay.stop(state).await;
    assert!(state.relay.public_url().await.is_none());
    assert!(state.relay.runtime.lock().unwrap().is_none());
    // The gateway listener is gone with it.
    assert!(tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_err());
    running.stop().await.unwrap();
}

#[tokio::test]
async fn direct_config_round_trips_through_the_management_api() {
    let (_dir, running, _port) = direct_host("https://mini.example").await;
    let client = reqwest::Client::new();
    let url = format!("{}/api/v1/relay", running.url());
    let put = client.put(&url).bearer_auth(&running.shell_token).json(&json!({
        "mode":"direct","publicUrl":"https://mini.example:8443","signInAccount":"me@example.com","originPort":18555
    })).send().await.unwrap();
    assert_eq!(put.status(), 200);
    let data: Value = client.get(&url).bearer_auth(&running.shell_token).send().await.unwrap().json().await.unwrap();
    assert_eq!(data["config"]["mode"], "direct");
    assert_eq!(data["config"]["publicUrl"], "https://mini.example:8443");
    assert_eq!(data["config"]["signInAccount"], "me@example.com");
    let bad = client.put(&url).bearer_auth(&running.shell_token)
        .json(&json!({"mode":"direct","publicUrl":"http://mini.example"})).send().await.unwrap();
    assert_eq!(bad.status(), 400);
    running.stop().await.unwrap();
}

async fn direct_status(client: &reqwest::Client, port: u16, host: &str, origin: Option<&str>) -> u16 {
    let mut request = client.get(format!("http://127.0.0.1:{port}/")).header("Host", host);
    if let Some(origin) = origin {
        request = request.header("Origin", origin);
    }
    request.send().await.unwrap().status().as_u16()
}

#[tokio::test]
async fn direct_gateway_refuses_wrong_host_and_wrong_port() {
    let (_dir, running, port) = direct_host("https://mini.example:8443").await;
    running.state.relay.start(&running.state).await.unwrap();
    let client = reqwest::Client::new();
    assert_eq!(direct_status(&client, port, "mini.example:8443", None).await, 200);
    for host in ["mini.example", "mini.example:9443", "mini.example:443", "other.example:8443", "other.example"] {
        assert_eq!(direct_status(&client, port, host, None).await, 403, "{host}");
    }
    assert_eq!(client.get(format!("http://127.0.0.1:{port}/")).send().await.unwrap().status(), 403);
    running.stop().await.unwrap();

    // The default port is never part of the Host a browser sends.
    let (_dir, running, port) = direct_host("https://mini.example:443").await;
    running.state.relay.start(&running.state).await.unwrap();
    assert_eq!(direct_status(&client, port, "mini.example", None).await, 200);
    assert_eq!(direct_status(&client, port, "mini.example:8443", None).await, 403);
    running.stop().await.unwrap();
}

#[tokio::test]
async fn direct_gateway_refuses_foreign_origin() {
    let (_dir, running, port) = direct_host("https://mini.example:8443").await;
    running.state.relay.start(&running.state).await.unwrap();
    let client = reqwest::Client::new();
    let host = "mini.example:8443";
    assert_eq!(direct_status(&client, port, host, Some("https://mini.example:8443")).await, 200);
    for origin in ["https://evil.example", "https://mini.example", "http://mini.example:8443", "https://mini.example:8443.evil.example"] {
        assert_eq!(direct_status(&client, port, host, Some(origin)).await, 403, "{origin}");
    }
    running.stop().await.unwrap();
}

#[tokio::test]
async fn stopped_direct_relay_answers_503() {
    let (_dir, running, port) = direct_host("https://mini.example").await;
    let state = &running.state;
    state.relay.start(state).await.unwrap();
    let client = reqwest::Client::new();
    assert_eq!(direct_status(&client, port, "mini.example", None).await, 200);
    // Stopped Relay: with the gateway's guard in front of a router and no public URL, nothing is served.
    let app = Router::new()
        .fallback(|| async { "hi" })
        .layer(axum::middleware::from_fn_with_state(state.clone(), gateway::guard));
    state.relay.stop(state).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let guarded = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    assert_eq!(direct_status(&client, guarded, "mini.example", None).await, 503);
    running.stop().await.unwrap();
}
