//! Opt-in, real Cloudflare test. Uses a disposable profile and always stops its connector.
use super::*;
use futures_util::StreamExt;
use std::time::Duration;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "creates a temporary public Cloudflare quick tunnel; needs internet"]
async fn public_quick_tunnel_ui_api_and_websocket() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path())
        .memory_keystore()
        .port(0)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let result = exercise(&host).await;
    host.stop().await.unwrap();
    result.unwrap();
}

async fn exercise(host: &crate::RunningHost) -> anyhow::Result<()> {
    let port = {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        listener.local_addr()?.port()
    };
    let protocol =
        std::env::var("MINI_RELAY_TEST_TUNNEL_PROTOCOL").unwrap_or_else(|_| "auto".into());
    let dns_enabled = std::env::var("MINI_RELAY_TEST_SYSTEM_DNS").as_deref() != Ok("1");
    let started = std::time::Instant::now();
    host.state.store.setting_set("relay.config", &json!({"dnsEnabled":dns_enabled,"dnsProtocol":"http3","tunnelProtocol":protocol,"originPort":port}))
        .map_err(|e| anyhow::anyhow!(e.message))?;
    host.state.relay.start(&host.state).await?;
    let url = tokio::time::timeout(Duration::from_secs(100), async {
        loop {
            let snapshot = host.state.relay.snapshot(&host.state)?;
            if snapshot["status"]["state"] == "running" {
                break Ok::<_, anyhow::Error>(
                    snapshot["status"]["url"].as_str().unwrap().to_string(),
                );
            }
            anyhow::ensure!(
                snapshot["status"]["state"] != "error",
                "Connector failed: {}",
                snapshot["status"]
            );
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    })
    .await??;
    eprintln!("Public tunnel connected in {:?}; transport={protocol}, scoped HTTP/3 DNS={dns_enabled}", started.elapsed());
    eprintln!("Connector logs: {}", host.state.relay.snapshot(&host.state)?["status"]["logs"]);
    let hostname = url.strip_prefix("https://").unwrap();
    let engine = dns_engine(&Config {
        dns_protocol: "http3".into(),
        ..Default::default()
    })?;
    let mut addresses = Vec::new();
    for attempt in 0..60 {
        if let Ok(resolved) = engine.resolve(hostname).await {
            addresses = resolved
                .addresses
                .into_iter()
                .map(|ip| SocketAddr::new(ip, 443))
                .collect();
        }
        if !addresses.is_empty() {
            break;
        }
        if attempt == 0 {
            eprintln!(
                "Waiting for public hostname DNS propagation: {:?}",
                engine.query(hostname, "A").await
            );
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    anyhow::ensure!(
        !addresses.is_empty(),
        "New public tunnel hostname has no DNS addresses"
    );
    let client = reqwest::Client::builder()
        .no_proxy()
        .http1_only()
        .resolve_to_addrs(hostname, &addresses)
        .timeout(Duration::from_secs(20))
        .build()?;
    // New quick hostnames can take a moment to propagate at the edge.
    let mut reachable = false;
    for _ in 0..10 {
        match client.get(&url).send().await {
            Ok(r) if r.status() == 200 => {
                reachable = true;
                break;
            }
            Ok(r) => {
                let status = r.status();
                let body = r.text().await.unwrap_or_default();
                eprintln!(
                    "Public probe {status}: {}",
                    body.chars().take(300).collect::<String>()
                );
            }
            Err(e) => eprintln!("Public probe failed: {e:?}"),
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    anyhow::ensure!(
        reachable,
        "Public pairing page did not become reachable; {}",
        host.state.relay.snapshot(&host.state)?["status"]
    );
    anyhow::ensure!(
        client
            .get(format!("{url}/api/v1/status"))
            .send()
            .await?
            .status()
            == 401,
        "API leaked without authentication"
    );
    let pair = host.state.relay.sessions.lock().unwrap().pair(&url, sessions::Scope::Full);
    let response = client
        .post(format!("{url}/_relay/session"))
        .json(&json!({"token":pair["token"]}))
        .send()
        .await?
        .error_for_status()?;
    let paired: Value = response.json().await?;
    let token = paired["token"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("No paired token"))?;
    let cookie = format!("__Host-mini-relay={token}");
    let html = client
        .get(&url)
        .header("Cookie", &cookie)
        .send()
        .await?
        .error_for_status()?
        .text()
        .await?;
    anyhow::ensure!(html.contains("<script"), "Shell HTML missing");
    let script = html
        .split("src=\"")
        .skip(1)
        .filter_map(|s| s.split('"').next())
        .find(|s| s.ends_with(".js"))
        .ok_or_else(|| anyhow::anyhow!("Shell JavaScript asset missing"))?;
    let script = client
        .get(format!("{url}{script}"))
        .header("Cookie", &cookie)
        .send()
        .await?
        .error_for_status()?
        .bytes()
        .await?;
    anyhow::ensure!(script.len() > 1000, "Shell JavaScript is empty");
    let bootstrap: Value = client
        .get(format!("{url}/api/v1/dev/shell-token"))
        .header("Cookie", &cookie)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    anyhow::ensure!(
        bootstrap["token"] == token,
        "Remote shell bootstrap mismatch"
    );
    let status: Value = client
        .get(format!("{url}/api/v1/status"))
        .bearer_auth(token)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    anyhow::ensure!(
        status["port"] == host.addr.port(),
        "Remote API reached wrong host"
    );
    let response = client
        .get(format!("{url}/api/v1/events"))
        .version(reqwest::Version::HTTP_11)
        .bearer_auth(token)
        .header("Connection", "Upgrade")
        .header("Upgrade", "websocket")
        .header("Sec-WebSocket-Version", "13")
        .header("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
        .send()
        .await?;
    if response.status() != 101 {
        anyhow::bail!(
            "WebSocket upgrade failed: {} {}",
            response.status(),
            response.text().await?
        );
    }
    let upgraded = response.upgrade().await?;
    let mut socket = tokio_tungstenite::WebSocketStream::from_raw_socket(
        upgraded,
        tokio_tungstenite::tungstenite::protocol::Role::Client,
        None,
    )
    .await;
    let frame = tokio::time::timeout(Duration::from_secs(10), socket.next())
        .await?
        .ok_or_else(|| anyhow::anyhow!("WebSocket closed before hello"))??;
    anyhow::ensure!(frame.to_text()?.contains("hello"), "Missing events hello");
    let readonly_pair: Value = client.post(format!("{}/api/v1/relay/pair", host.url()))
        .bearer_auth(&host.shell_token).json(&json!({"scope":"read-only"}))
        .send().await?.error_for_status()?.json().await?;
    let readonly: Value = client.post(format!("{url}/_relay/session"))
        .json(&json!({"token":readonly_pair["token"],"deviceName":"Public readonly test","scope":"full"}))
        .send().await?.error_for_status()?.json().await?;
    anyhow::ensure!(readonly["session"]["scope"] == "read-only", "Pairing exchange escalated scope");
    let readonly_token = readonly["token"].as_str().ok_or_else(|| anyhow::anyhow!("No readonly token"))?;
    for path in ["/api/v1/actions/invoke", "/api/v1/cap/host.pty/spawn"] {
        let denied = client.post(format!("{url}{path}")).bearer_auth(readonly_token).json(&json!({})).send().await?;
        anyhow::ensure!(denied.status() == 403, "Readonly write allowed: {path}");
    }
    let listed: Value = client.get(format!("{}/api/v1/relay/sessions", host.url()))
        .bearer_auth(&host.shell_token).send().await?.error_for_status()?.json().await?;
    anyhow::ensure!(listed["sessions"].as_array().is_some_and(|rows| rows.len() == 2), "Missing device metadata");
    anyhow::ensure!(!listed.to_string().contains(token) && !listed.to_string().contains(readonly_token), "Session listing leaked credentials");
    let id = paired["session"]["id"].as_str().ok_or_else(|| anyhow::anyhow!("Missing session ID"))?;
    client.delete(format!("{}/api/v1/relay/sessions/{id}", host.url()))
        .bearer_auth(&host.shell_token).send().await?.error_for_status()?;
    tokio::time::timeout(Duration::from_secs(10), async {
        while let Some(frame) = socket.next().await {
            if frame?.is_close() { break; }
        }
        Ok::<_, anyhow::Error>(())
    }).await??;
    anyhow::ensure!(client.get(format!("{url}/api/v1/status")).bearer_auth(token).send().await?.status() == 401, "Revoked device still authorized");
    anyhow::ensure!(client.get(format!("{url}/api/v1/status")).bearer_auth(readonly_token).send().await?.status() == 200, "Revoking one device disconnected another");
    eprintln!("PASS: public pairing, shell assets, authenticated API/events, readonly action/terminal denial, metadata redaction, individual revoke closes events and preserves second device");
    Ok(())
}
