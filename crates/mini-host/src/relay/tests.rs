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
    crate::test_exec::write_executable(&binary,"#!/bin/sh\necho '{\"message\":\"https://test.trycloudflare.com\"}' >&2\necho '{\"message\":\"Registered tunnel connection\",\"connIndex\":0}' >&2\nexec sleep 60\n");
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
    let port = set_direct_config(&running, public_url);
    (dir, running, port)
}

/// Points the Relay at `public_url` on a port that was free a moment ago, and returns that port.
fn set_direct_config(running: &crate::RunningHost, public_url: &str) -> u16 {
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
    port
}

/// A direct-mode host with the Relay started. The free port `direct_host` picks can be taken by a parallel
/// test before the gateway binds it, so a bind failure picks a new port and starts again.
async fn started_direct_host(public_url: &str) -> (tempfile::TempDir, crate::RunningHost, u16) {
    let (dir, running, mut port) = direct_host(public_url).await;
    for attempt in 1.. {
        match running.state.relay.start(&running.state).await {
            Ok(()) => break,
            Err(e) if attempt < 5 && format!("{e:#}").contains("Cannot bind relay gateway port") => {
                port = set_direct_config(&running, public_url);
            }
            Err(e) => panic!("relay start: {e}"),
        }
    }
    (dir, running, port)
}

#[tokio::test]
async fn direct_start_spawns_no_tunnel_and_reports_the_url() {
    let (_dir, running, port) = started_direct_host("https://Mini.Example:8443/").await;
    let state = &running.state;
    // No cloudflared exists in this profile: starting at all proves no tunnel, DNS or sandbox was needed.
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
    // `mini setup` reads these: nobody can sign in yet, and a locked Mini signs nobody in at all.
    assert_eq!(data["status"]["signIn"], "first");
    state.protection.lock_now(&state.store).unwrap();
    let locked: Value = client.get(&url).bearer_auth(&running.shell_token).send().await.unwrap().json().await.unwrap();
    assert_eq!(locked["status"]["signIn"], "locked", "{locked}");
    assert_eq!(data["config"]["mode"], "direct");
    assert_eq!(data["config"]["publicUrl"], "https://Mini.Example:8443/");
    state.relay.stop(state).await;
    assert!(state.relay.public_url().await.is_none());
    assert!(state.relay.runtime.lock().unwrap().is_none());
    // No runtime means no gateway listener. Not probed by connecting to the port: a parallel test may bind the freed port at once.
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
    let (_dir, running, port) = started_direct_host("https://mini.example:8443").await;
    let client = reqwest::Client::new();
    assert_eq!(direct_status(&client, port, "mini.example:8443", None).await, 200);
    for host in ["mini.example", "mini.example:9443", "mini.example:443", "other.example:8443", "other.example"] {
        assert_eq!(direct_status(&client, port, host, None).await, 403, "{host}");
    }
    assert_eq!(client.get(format!("http://127.0.0.1:{port}/")).send().await.unwrap().status(), 403);
    running.stop().await.unwrap();

    // The default port is never part of the Host a browser sends.
    let (_dir, running, port) = started_direct_host("https://mini.example:443").await;
    assert_eq!(direct_status(&client, port, "mini.example", None).await, 200);
    assert_eq!(direct_status(&client, port, "mini.example:8443", None).await, 403);
    running.stop().await.unwrap();
}

#[tokio::test]
async fn direct_gateway_refuses_foreign_origin() {
    let (_dir, running, port) = started_direct_host("https://mini.example:8443").await;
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
    let (_dir, running, port) = started_direct_host("https://mini.example").await;
    let state = &running.state;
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

// Browser sign-in over the real gateway guard.

const SIGNIN_HOST: &str = "mini.example:8443";
const SIGNIN_ORIGIN: &str = "https://mini.example:8443";

struct SignIn {
    _dir: tempfile::TempDir,
    running: crate::RunningHost,
    port: u16,
    portal: login::tests::Portal,
    client: reqwest::Client,
}

/// A running direct-mode Relay whose one connected account is `owner@example.test`; the accounts server accepts "right".
async fn signin_host() -> SignIn {
    // The gateway reads the connected account per request, so connecting after the start is the same.
    let (dir, running, port) = started_direct_host(SIGNIN_ORIGIN).await;
    let portal = login::tests::portal().await;
    login::tests::connect(&running.state, "acct_a", &portal.url, Some("owner@example.test"));
    SignIn { _dir: dir, running, port, portal, client: reqwest::Client::new() }
}

impl SignIn {
    fn post(&self, path: &str) -> reqwest::RequestBuilder {
        self.client
            .post(format!("http://127.0.0.1:{}{path}", self.port))
            .header("Host", SIGNIN_HOST)
            .header("Origin", SIGNIN_ORIGIN)
    }

    async fn login(&self, password: &str) -> reqwest::Response {
        self.post("/_relay/login").json(&json!({"email":"owner@example.test","password":password})).send().await.unwrap()
    }

    fn get(&self, path: &str) -> reqwest::RequestBuilder {
        self.client.get(format!("http://127.0.0.1:{}{path}", self.port)).header("Host", SIGNIN_HOST)
    }

    /// The cookie pair a login response sets, as a browser would send it back.
    fn cookie(response: &reqwest::Response) -> String {
        let set = response.headers()[reqwest::header::SET_COOKIE].to_str().unwrap();
        set.split(';').next().unwrap().to_string()
    }
}

#[tokio::test]
async fn login_sets_the_session_cookie_and_the_shell_token_works() {
    let t = signin_host().await;
    let response = t.login("right").await;
    assert_eq!(response.status(), 200);
    let set = response.headers()[reqwest::header::SET_COOKIE].to_str().unwrap().to_string();
    assert_eq!(response.headers()[reqwest::header::CACHE_CONTROL], "no-store");
    let body: Value = response.json().await.unwrap();
    let token = body["token"].as_str().unwrap();
    assert_eq!(
        set,
        format!("__Host-mini-relay={token}; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=43200")
    );
    assert_eq!((body["api"].as_str(), body["events"].as_str()), (Some("/api/v1"), Some("/api/v1/events")));
    assert_eq!(body["session"]["scope"], "full");
    assert!(body.get("device").is_none(), "nothing is remembered unless asked");
    let shell = t.get("/api/v1/dev/shell-token").header("Cookie", format!("__Host-mini-relay={token}")).send().await.unwrap();
    assert_eq!(shell.status(), 200);
    assert_eq!(shell.json::<Value>().await.unwrap()["token"], token);
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn remembering_on_sign_in_hands_back_a_device_secret() {
    let t = signin_host().await;
    let response = t
        .post("/_relay/login")
        .json(&json!({"email":" Owner@Example.test ","password":"right","remember":true,"deviceName":"Laptop"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    let body: Value = response.json().await.unwrap();
    let secret = body["device"]["secret"].as_str().expect("a remembered device");
    let again = t.post("/_relay/session").json(&json!({"device":secret})).send().await.unwrap();
    assert_eq!(again.status(), 200, "the secret reconnects without a password");
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn wrong_password_is_401_with_the_fixed_message() {
    let t = signin_host().await;
    let response = t.login("hunter2-wrong").await;
    assert_eq!(response.status(), 401);
    assert!(response.headers().get(reqwest::header::SET_COOKIE).is_none());
    let text = response.text().await.unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&text).unwrap(),
        json!({"error":{"code":"denied","message":"Email or password is incorrect."}})
    );
    assert!(!text.contains("hunter2-wrong") && !text.contains("owner@example.test"));
    // A wrong email looks the same, and a body without both fields is a plain 400.
    let other = t.post("/_relay/login").json(&json!({"email":"x@y.test","password":"right"})).send().await.unwrap();
    assert_eq!((other.status().as_u16(), other.text().await.unwrap()), (401, text));
    for body in [json!({"email":"owner@example.test"}), json!({"password":"right"}), json!({"email":1,"password":"right"}), json!([])] {
        let r = t.post("/_relay/login").json(&body).send().await.unwrap();
        assert_eq!(r.status(), 400, "{body}");
        assert_eq!(r.json::<Value>().await.unwrap()["error"]["code"], "invalid");
    }
    let r = t.post("/_relay/login").body("not json").send().await.unwrap();
    assert_eq!(r.status(), 400);
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn throttled_login_is_429_with_retry_after() {
    let t = signin_host().await;
    for _ in 0..5 {
        assert_eq!(t.login("wrong").await.status(), 401);
    }
    let calls = t.portal.calls.load(std::sync::atomic::Ordering::SeqCst);
    // Even the right password waits.
    let response = t.login("right").await;
    assert_eq!(response.status(), 429);
    let header: u64 = response.headers()[reqwest::header::RETRY_AFTER].to_str().unwrap().parse().unwrap();
    assert!((1..=30).contains(&header), "{header}");
    let body: Value = response.json().await.unwrap();
    assert_eq!(body["error"]["code"], "throttled");
    assert_eq!(body["error"]["message"], "Too many attempts. Try again later.");
    assert_eq!(body["error"]["retryAfter"], header);
    assert_eq!(t.portal.calls.load(std::sync::atomic::Ordering::SeqCst), calls, "a throttled attempt never reaches the accounts server");
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn throttle_does_not_block_a_pairing_link() {
    let t = signin_host().await;
    let live = SignIn::cookie(&t.login("right").await);
    for _ in 0..5 {
        t.login("wrong").await;
    }
    assert_eq!(t.login("right").await.status(), 429);
    let invite = t.running.state.relay.sessions.lock().unwrap().pair(SIGNIN_ORIGIN, sessions::Scope::Full);
    let paired = t.post("/_relay/session").json(&json!({"token":invite["token"]})).send().await.unwrap();
    assert_eq!(paired.status(), 200);
    let shell = t.get("/api/v1/dev/shell-token").header("Cookie", live).send().await.unwrap();
    assert_eq!(shell.status(), 200, "a live session carries on");
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn login_is_refused_with_a_foreign_origin() {
    let t = signin_host().await;
    for origin in ["https://evil.example", "http://mini.example:8443", "null"] {
        let r = t.client.post(format!("http://127.0.0.1:{}/_relay/login", t.port)).header("Host", SIGNIN_HOST).header("Origin", origin).json(&json!({"email":"owner@example.test","password":"right"})).send().await.unwrap();
        assert_eq!(r.status(), 403, "{origin}");
    }
    let wrong_host = t.client.post(format!("http://127.0.0.1:{}/_relay/login", t.port)).header("Host", "evil.example").json(&json!({"email":"owner@example.test","password":"right"})).send().await.unwrap();
    assert_eq!(wrong_host.status(), 403);
    assert_eq!(t.portal.calls.load(std::sync::atomic::Ordering::SeqCst), 0);
    t.running.stop().await.unwrap();
}

/// `mini setup`: the page asks who signs in only while nobody can, and only on a Mini at its own address.
#[tokio::test]
async fn the_page_offers_to_choose_who_signs_in_until_somebody_can() {
    let (_dir, running, port) = started_direct_host(SIGNIN_ORIGIN).await;
    let client = reqwest::Client::new();
    let page = || async {
        client.get(format!("http://127.0.0.1:{port}/")).header("Host", SIGNIN_HOST).send().await.unwrap().text().await.unwrap()
    };
    let html = page().await;
    assert!(html.contains("SIGNIN='first'") && html.contains("id=\"account\" hidden") && !html.contains("__SIGNIN__"));
    let portal = login::tests::portal().await;
    login::tests::connect(&running.state, "acct_a", &portal.url, Some("owner@example.test"));
    assert!(page().await.contains("SIGNIN='ready'"));
    // Two accounts and none chosen: that is for the computer itself to settle.
    login::tests::connect(&running.state, "acct_b", &portal.url, Some("other@example.test"));
    assert!(page().await.contains("SIGNIN='unset'"));
    running.stop().await.unwrap();
}

#[tokio::test]
async fn login_get_is_405() {
    let t = signin_host().await;
    assert_eq!(t.get("/_relay/login").send().await.unwrap().status(), 405);
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn oversized_login_body_is_413() {
    let t = signin_host().await;
    let password = "p".repeat(5000);
    assert_eq!(t.login(&password).await.status(), 413);
    assert_eq!(t.portal.calls.load(std::sync::atomic::Ordering::SeqCst), 0);
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn login_session_cannot_reach_relay_admin_or_environments() {
    let t = signin_host().await;
    let response = t.login("right").await;
    let cookie = SignIn::cookie(&response);
    let token = response.json::<Value>().await.unwrap()["token"].as_str().unwrap().to_string();
    for path in ["/api/v1/relay", "/api/v1/relay/status", "/api/v1/environments", "/api/v1/environments/anything"] {
        let bearer = t.get(path).bearer_auth(&token).header("Cookie", &cookie).send().await.unwrap();
        assert_eq!(bearer.status(), 403, "{path}");
        let cookie_only = t.get(path).header("Cookie", &cookie).send().await.unwrap();
        assert_eq!(cookie_only.status(), 403, "{path}");
    }
    t.running.stop().await.unwrap();
}

async fn entry_page(t: &SignIn) -> String {
    let page = t.get("/").send().await.unwrap();
    assert_eq!(page.status(), 200);
    page.text().await.unwrap()
}

#[tokio::test]
async fn page_shows_form_state_for_ready_unset_and_locked() {
    let t = signin_host().await;
    // The page holds a password field: no other site may frame it.
    let response = t.get("/").send().await.unwrap();
    assert_eq!(response.headers()[reqwest::header::CONTENT_SECURITY_POLICY], "frame-ancestors 'none'");
    assert_eq!(response.headers()[reqwest::header::X_FRAME_OPTIONS], "DENY");
    let page = entry_page(&t).await;
    assert!(page.contains("SIGNIN='ready'") && !page.contains("__SIGNIN__"));
    assert!(page.contains("autocomplete=\"username\"") && page.contains("autocomplete=\"current-password\""));
    assert!(!page.contains(" onclick=") && !page.contains(" onsubmit="), "no inline handler attributes");
    t.running.state.protection.lock_now(&t.running.state.store).unwrap();
    assert!(entry_page(&t).await.contains("SIGNIN='locked'"));
    let locked = t.login("right").await;
    assert_eq!(locked.status(), 503);
    assert_eq!(
        locked.json::<Value>().await.unwrap(),
        json!({"error":{"code":"locked","message":"Mini is locked."}})
    );
    t.running.stop().await.unwrap();

    // No account connected at all, on a Mini at its own address: the page may offer to choose who signs in.
    let (_dir, running, port) = started_direct_host(SIGNIN_ORIGIN).await;
    let t = SignIn { _dir, running, port, portal: login::tests::portal().await, client: reqwest::Client::new() };
    assert!(entry_page(&t).await.contains("SIGNIN='first'"));
    let unset = t.login("right").await;
    assert_eq!(unset.status(), 503);
    assert_eq!(
        unset.json::<Value>().await.unwrap(),
        json!({"error":{"code":"signin_unset","message":"Sign-in is not set up on this Mini."}})
    );
    t.running.stop().await.unwrap();
}

/// The token of a full Relay session for `owner@example.test`, as the shell sends it to the API.
async fn relay_session(t: &SignIn) -> String {
    let response = t.login("right").await;
    assert_eq!(response.status(), 200);
    response.json::<Value>().await.unwrap()["token"].as_str().unwrap().to_string()
}

fn account_ids(t: &SignIn) -> Vec<String> {
    t.running.state.store.account_list().unwrap().into_iter().map(|a| a.id).collect()
}

#[tokio::test]
async fn a_relay_session_cannot_disconnect_an_account() {
    let t = signin_host().await;
    let token = relay_session(&t).await;
    let response = t.client
        .delete(format!("http://127.0.0.1:{}/api/v1/accounts/acct_a", t.port))
        .header("Host", SIGNIN_HOST)
        .header("Origin", SIGNIN_ORIGIN)
        .bearer_auth(&token)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 403);
    assert_eq!(account_ids(&t), ["acct_a"]);
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn a_relay_session_cannot_connect_a_second_account() {
    let t = signin_host().await;
    let token = relay_session(&t).await;
    let body = json!({"portalUrl": t.portal.url, "email": "ada@acme.test", "password": "x"});
    let response = t.post("/api/v1/accounts").bearer_auth(&token).json(&body).send().await.unwrap();
    assert_eq!(response.status(), 403);
    assert_eq!(account_ids(&t), ["acct_a"]);
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn a_relay_session_can_connect_the_first_account() {
    let t = signin_host().await;
    let token = relay_session(&t).await;
    // Setup from a paired browser: the session stays, and no account is connected yet.
    assert!(t.running.state.store.account_delete("acct_a").unwrap());
    let body = json!({"portalUrl": t.portal.url, "email": "ada@acme.test", "password": "x"});
    let response = t.post("/api/v1/accounts").bearer_auth(&token).json(&body).send().await.unwrap();
    // The fixture accounts server has no route for this, so the handler answers 502: the gateway let it through.
    assert_eq!(response.status(), 502, "{}", response.text().await.unwrap());
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn a_relay_session_can_still_list_and_refresh_accounts() {
    let t = signin_host().await;
    let token = relay_session(&t).await;
    let list = t.get("/api/v1/accounts").bearer_auth(&token).send().await.unwrap();
    assert_eq!(list.status(), 200);
    let refresh = t.post("/api/v1/accounts/acct_a/refresh").bearer_auth(&token).send().await.unwrap();
    assert_eq!(refresh.status(), 502, "{}", refresh.text().await.unwrap());
    assert_eq!(account_ids(&t), ["acct_a"]);
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn an_unreachable_accounts_server_is_503_unavailable() {
    let t = signin_host().await;
    *t.portal.reply.lock().unwrap() = (axum::http::StatusCode::BAD_GATEWAY, json!({}));
    let response = t.login("right").await;
    assert_eq!(response.status(), 503);
    assert_eq!(
        response.json::<Value>().await.unwrap(),
        json!({"error":{"code":"unavailable","message":"Mini could not reach its accounts server. Try again."}})
    );
    t.running.stop().await.unwrap();
}

#[tokio::test]
async fn login_works_in_tunnel_mode_too() {
    // The default config is the quick tunnel; the guard is driven as the tunnel's public name is.
    let (_dir, state) = host();
    let portal = login::tests::portal().await;
    login::tests::connect(&state, "acct_a", &portal.url, Some("owner@example.test"));
    *state.relay.url_override.lock().unwrap() = Some("https://abc.trycloudflare.com".into());
    let app = Router::new()
        .fallback_service(crate::api::router(state.clone(), true).merge(router(state.clone())))
        .layer(axum::middleware::from_fn_with_state(state.clone(), gateway::guard));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let client = reqwest::Client::new();
    let response = client
        .post(format!("http://127.0.0.1:{port}/_relay/login"))
        .header("Host", "abc.trycloudflare.com")
        .header("Origin", "https://abc.trycloudflare.com")
        .json(&json!({"email":"owner@example.test","password":"right"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    let cookie = SignIn::cookie(&response);
    let shell = client
        .get(format!("http://127.0.0.1:{port}/api/v1/dev/shell-token"))
        .header("Host", "abc.trycloudflare.com")
        .header("Cookie", cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(shell.status(), 200);
}
