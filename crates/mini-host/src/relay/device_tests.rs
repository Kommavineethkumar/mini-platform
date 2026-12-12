use super::*;
use sessions::Scope;

pub(crate) async fn host() -> (tempfile::TempDir, crate::RunningHost) {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
    (dir, host)
}

pub(crate) fn pair(host: &crate::RunningHost, scope: Scope, remember: bool) -> String {
    let grant = host.state.relay.sessions.lock().unwrap().pair_with("https://relay.test", scope, remember);
    assert_eq!(grant["remember"], remember);
    grant["token"].as_str().unwrap().to_owned()
}

/// The relay gateway's app over `host` (the guard, `/_relay/rpc`, `/_relay/link`), as the tunnel reaches it.
/// `gateway_port` is where the caller serves it: socket streams on a link dial back into that port.
pub(crate) fn gateway_app(host: &crate::RunningHost, gateway_port: u16) -> axum::Router {
    *host.state.relay.gateway_port_override.lock().unwrap() = Some(gateway_port);
    let router = host.state.relay.router.lock().unwrap().clone().expect("the host is serving");
    rpc::router(host.state.clone(), router)
}

/// Revokes the relay session `token` belongs to, which also forgets the device it came from.
pub(crate) fn revoke_session(host: &crate::RunningHost, token: &str) {
    let mut sessions = host.state.relay.sessions.lock().unwrap();
    let id = sessions.get(&host.state, token).expect("a live session").metadata.id;
    assert!(sessions.revoke(&host.state, &id).unwrap());
}

#[tokio::test]
async fn a_code_without_remember_never_issues_a_device() {
    let (_dir, host) = host().await;
    let code = pair(&host, Scope::Full, false);
    let (session, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, Some("Phone"), None).unwrap();
    assert!(issued.is_none() && !session.metadata.remembered && session.device.is_none());
    assert!(devices::list(&host.state).unwrap().is_empty());
    // The plain pair() every older caller uses stays off by default.
    let grant = host.state.relay.sessions.lock().unwrap().pair("https://relay.test", Scope::Full);
    assert_eq!(grant["remember"], false);
}

#[tokio::test]
async fn remembered_device_reconnects_without_a_code_and_keeps_its_scope() {
    let (_dir, host) = host().await;
    let code = pair(&host, Scope::ReadOnly, true);
    let (first, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, Some("My iPhone"), None).unwrap();
    let issued = issued.expect("grant allowed remembering");
    assert!(issued.secret.starts_with("mdev_") && first.metadata.remembered);

    // Only a hash is stored: the secret must not be recoverable from the database.
    let raw = host.state.store.setting_get("relay.devices").unwrap().unwrap().to_string();
    assert!(!raw.contains(&issued.secret), "secret must not be stored");
    assert!(raw.contains(&crate::state::hash_token(&issued.secret)));
    assert!(!serde_json::to_string(&devices::list(&host.state).unwrap()).unwrap().contains("hash"), "management API never exposes the hash");

    // The relay "restarts": all sessions are gone, the device is not.
    host.state.relay.sessions.lock().unwrap().clear(&host.state);
    let again = host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, &issued.secret).unwrap();
    assert_eq!((again.metadata.scope, again.metadata.label.as_str(), again.metadata.remembered), (Scope::ReadOnly, "My iPhone", true));
    assert_ne!(again.token, first.token);

    // Wrong, empty, truncated and code-shaped secrets are refused; a pairing code is not a device secret.
    for bad in ["", "mdev_", "mdev_00", "mpair_x", &code, "nonsense"] {
        assert!(host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, bad).is_err(), "{bad}");
    }
}

#[tokio::test]
async fn revoking_the_session_or_the_device_ends_reconnection() {
    let (_dir, host) = host().await;
    let code = pair(&host, Scope::Full, true);
    let (session, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    let secret = issued.unwrap().secret;
    // Signing the device out in Paired devices also forgets it.
    assert!(host.state.relay.sessions.lock().unwrap().revoke(&host.state, &session.metadata.id).unwrap());
    assert!(host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, &secret).is_err());
    assert!(devices::list(&host.state).unwrap().is_empty());

    // Forgetting from the Remembered devices list.
    let code = pair(&host, Scope::Full, true);
    let (_, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    let issued = issued.unwrap();
    assert!(devices::revoke(&host.state, &issued.id).unwrap());
    assert!(!devices::revoke(&host.state, &issued.id).unwrap());
    assert!(host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, &issued.secret).is_err());
}

#[tokio::test]
async fn expiry_slides_with_use_and_lapsed_devices_are_dropped() {
    let (_dir, host) = host().await;
    let code = pair(&host, Scope::Full, true);
    let (_, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    let issued = issued.unwrap();
    // Age it: 29 days since last use is still fine, and using it renews the 30 days.
    let mut stored: Vec<devices::Device> = serde_json::from_value(host.state.store.setting_get("relay.devices").unwrap().unwrap()).unwrap();
    stored[0].expires_at = mini_contract::now_ms() + 24 * 60 * 60 * 1000;
    host.state.store.setting_set("relay.devices", &serde_json::to_value(&stored).unwrap()).unwrap();
    let device = devices::redeem(&host.state, &issued.secret).unwrap().unwrap();
    assert!(device.expires_at > mini_contract::now_ms() + 29 * 24 * 60 * 60 * 1000);
    // Past expiry it is gone.
    stored[0].expires_at = mini_contract::now_ms() - 1;
    host.state.store.setting_set("relay.devices", &serde_json::to_value(&stored).unwrap()).unwrap();
    assert!(devices::redeem(&host.state, &issued.secret).unwrap().is_none());
    assert!(devices::list(&host.state).unwrap().is_empty());
}

#[tokio::test]
async fn at_most_eight_devices_and_a_full_list_fails_the_whole_exchange() {
    let (_dir, host) = host().await;
    for _ in 0..8 {
        let code = pair(&host, Scope::Full, true);
        host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    }
    assert!(!devices::has_room(&host.state).unwrap());
    let code = pair(&host, Scope::Full, true);
    let sessions_before = host.state.relay.sessions.lock().unwrap().count();
    let error = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).err().expect("must fail");
    assert!(error.to_string().contains("Too many remembered devices"), "{error}");
    assert_eq!(host.state.relay.sessions.lock().unwrap().count(), sessions_before, "no half-signed-in device");
    devices::clear(&host.state);
    assert!(devices::has_room(&host.state).unwrap() && devices::list(&host.state).unwrap().is_empty());
}

#[test]
fn pair_page_colours_are_mini_tokens_and_assets_are_wired() {
    let page = include_str!("pair.html");
    for placeholder in ["__COMPUTER__", "__PAGE__"] {
        assert!(page.contains(placeholder), "{placeholder}");
    }
    assert!(!page.contains("__TOKENS__") && page.contains("/_relay/font/sans.woff2") && page.contains("/_relay/font/mono.woff2"));
    // Every colour variable on the page must be copied, value for value, from the kit's tokens.
    let squash = |s: &str| s.chars().filter(|c| !c.is_whitespace()).collect::<String>();
    let kit = squash(include_str!("../../../../ui/kit/src/tokens.css"));
    let region = page.split("/*tokens:start*/").nth(1).unwrap().split("/*tokens:end*/").next().unwrap();
    let mut checked = 0;
    for piece in region.split(';') {
        let Some(at) = piece.find("--") else { continue };
        let decl = squash(&piece[at..]);
        if decl.starts_with("--sys-accent:") {
            continue; // the kit derives it from the system accent; the page pins the default blues
        }
        assert!(kit.contains(&format!("{decl};")), "pair.html token drifted from ui/kit/src/tokens.css: {decl}");
        checked += 1;
    }
    assert!(checked >= 40, "expected both themes' tokens, found {checked}");
    assert!(&gateway::font_for("/_relay/font/sans.woff2").unwrap()[..4] == b"wOF2" && &gateway::font_for("/_relay/font/mono.woff2").unwrap()[..4] == b"wOF2");
    assert!(gateway::font_for("/_relay/font/../../etc/passwd").is_none());
}

/// The real gateway guard, over HTTP, as a phone would hit it through the tunnel (Host = the public hostname).
#[tokio::test]
async fn gateway_serves_the_pair_page_and_issues_then_redeems_a_device() {
    let (_dir, host) = host().await;
    *host.state.relay.url_override.lock().unwrap() = Some("https://relay.test".into());
    let app = axum::Router::new()
        .fallback(|| async { "app" })
        .layer(axum::middleware::from_fn_with_state(host.state.clone(), gateway::guard));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap() });
    let http = reqwest::Client::new();
    let get = |path: &str, host_header: &str| http.get(format!("{base}{path}")).header("host", host_header.to_owned());
    let session = |body: Value| http.post(format!("{base}/_relay/session")).header("host", "relay.test").json(&body);

    // Before pairing: the Mini-styled page and its typeface are public; everything else is closed; the Host must match.
    let page = get("/", "relay.test").send().await.unwrap();
    assert_eq!(page.status(), 200);
    let html = page.text().await.unwrap();
    assert!(html.contains("Connect to Mini") && html.contains("https://mini-relay.web.app") && !html.contains("__PAGE__") && !html.contains("__COMPUTER__") && !html.contains("__TOKENS__"));
    let font = get("/_relay/font/sans.woff2", "relay.test").send().await.unwrap();
    assert_eq!(font.status(), 200);
    assert_eq!(font.headers()["content-type"], "font/woff2");
    assert!(font.headers()["cache-control"].to_str().unwrap().contains("immutable"));
    assert_eq!(&font.bytes().await.unwrap()[..4], b"wOF2");
    assert_eq!(get("/_relay/font/sans.woff2", "evil.test").send().await.unwrap().status(), 403);
    for closed in ["/_relay/font/other.woff2", "/api/v1/status"] {
        assert_eq!(get(closed, "relay.test").send().await.unwrap().status(), 401, "{closed}");
    }
    // The relay management API is not reachable through the tunnel at all, signed in or not.
    assert_eq!(get("/api/v1/relay/devices", "relay.test").send().await.unwrap().status(), 403);

    // A code that does not allow remembering never yields a device key.
    let plain = pair(&host, Scope::Full, false);
    let body: Value = session(json!({"token": plain, "deviceName": "Phone"})).send().await.unwrap().json().await.unwrap();
    assert!(body.get("device").is_none() && body["session"]["remembered"] == false);

    // A code that does: the key is returned once, with the session, and only its hash is kept.
    let code = pair(&host, Scope::ReadOnly, true);
    let response = session(json!({"token": code, "deviceName": "My iPhone"})).send().await.unwrap();
    assert_eq!(response.status(), 200);
    assert!(response.headers()["set-cookie"].to_str().unwrap().starts_with("__Host-mini-relay="));
    let body: Value = response.json().await.unwrap();
    let secret = body["device"]["secret"].as_str().unwrap().to_owned();
    assert!(secret.starts_with("mdev_") && body["session"]["remembered"] == true && body["session"]["scope"] == "read-only");
    assert!(!host.state.store.setting_get("relay.devices").unwrap().unwrap().to_string().contains(&secret));

    // Relay restarts (every session is revoked). The device signs itself back in, with the same access and no new key.
    host.state.relay.sessions.lock().unwrap().clear(&host.state);
    let response = session(json!({"device": secret})).send().await.unwrap();
    assert_eq!(response.status(), 200);
    let cookie = response.headers()["set-cookie"].to_str().unwrap().split(';').next().unwrap().to_owned();
    let again: Value = response.json().await.unwrap();
    assert!(again.get("device").is_none());
    assert_eq!((again["session"]["scope"].as_str(), again["session"]["label"].as_str(), again["session"]["remembered"].as_bool()), (Some("read-only"), Some("My iPhone"), Some(true)));

    // That session may use the app, but never the management API (which would let it mint more access).
    assert_eq!(get("/anything", "relay.test").header("cookie", &cookie).send().await.unwrap().status(), 200);
    for management in ["/api/v1/relay/devices", "/api/v1/relay"] {
        assert_eq!(get(management, "relay.test").header("cookie", &cookie).send().await.unwrap().status(), 403, "{management}");
    }

    // Unknown keys and a code smuggled into the device field are refused with the plain-language message.
    for bad in [json!({"device": "mdev_nope"}), json!({"device": ""}), json!({"device": body["session"]["id"]})] {
        let response = session(bad).send().await.unwrap();
        assert_eq!(response.status(), 401);
    }
    let refused: Value = session(json!({"device": "mdev_nope"})).send().await.unwrap().json().await.unwrap();
    assert!(refused["error"]["message"].as_str().unwrap().contains("no longer remembered"));

    // Forgetting it here ends reconnection at once.
    let id = devices::list(&host.state).unwrap()[0]["id"].as_str().unwrap().to_owned();
    assert!(devices::revoke(&host.state, &id).unwrap());
    assert_eq!(session(json!({"device": secret})).send().await.unwrap().status(), 401);
}

/// Forgets a remembered device the way Relay > Remembered devices > Forget does.
async fn forget(host: &crate::RunningHost, id: &str) -> reqwest::Response {
    reqwest::Client::new()
        .delete(format!("{}/api/v1/relay/devices/{id}", host.url()))
        .bearer_auth(&host.shell_token)
        .send()
        .await
        .unwrap()
}

/// A session refused exactly as after a session revoke: gone from the list, its token and what it derived dead.
fn assert_signed_out(host: &crate::RunningHost, session: &sessions::Session) {
    assert!(host.state.relay.sessions.lock().unwrap().get(&host.state, &session.token).is_none());
    assert!(crate::auth::resolve(&host.state, &session.token).is_err());
    assert!(!host.state.relay.sessions.lock().unwrap().list(&host.state).iter().any(|s| s.id == session.metadata.id));
}

fn assert_signed_in(host: &crate::RunningHost, session: &sessions::Session) {
    assert!(host.state.relay.sessions.lock().unwrap().get(&host.state, &session.token).is_some());
    assert!(crate::auth::resolve(&host.state, &session.token).is_ok());
}

#[tokio::test]
async fn forgetting_a_device_revokes_the_sessions_redeemed_from_it() {
    let (_dir, host) = host().await;
    let code = pair(&host, Scope::Full, true);
    let (paired, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    let issued = issued.unwrap();
    let redeemed = host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, &issued.secret).unwrap();
    let child = host.state.mint_token(mini_store::TokenKind::App, Some("dev.test.session"), None,
        json!({"parentToken":crate::state::hash_token(&redeemed.token)}), Some(60_000)).unwrap().0;
    assert_signed_in(&host, &redeemed);

    let response = forget(&host, &issued.id).await;
    assert_eq!(response.status(), 200);
    assert_eq!(response.json::<Value>().await.unwrap(), json!({"forgotten": true}));
    for session in [&paired, &redeemed] {
        assert_signed_out(&host, session);
    }
    assert!(crate::auth::resolve(&host.state, &child).is_err());
    assert!(host.state.relay.sessions.lock().unwrap().list(&host.state).is_empty());
    // Forgetting it again answers as for any unknown device.
    assert_eq!(forget(&host, &issued.id).await.status(), 404);
    host.stop().await.unwrap();
}

#[tokio::test]
async fn forgetting_a_device_leaves_other_sessions_alone() {
    let (_dir, host) = host().await;
    let mut remembered = Vec::new();
    for _ in 0..2 {
        let code = pair(&host, Scope::Full, true);
        let (_, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
        let issued = issued.unwrap();
        let session = host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, &issued.secret).unwrap();
        remembered.push((issued, session));
    }
    let code = pair(&host, Scope::Full, false);
    let plain = host.state.relay.sessions.lock().unwrap().exchange(&host.state, &code, Some("Phone"), None).unwrap();
    assert!(plain.device.is_none());

    assert_eq!(forget(&host, &remembered[0].0.id).await.status(), 200);
    assert_signed_out(&host, &remembered[0].1);
    assert_signed_in(&host, &remembered[1].1);
    assert_signed_in(&host, &plain);
    // The other device still reconnects without a code.
    assert!(host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, &remembered[1].0.secret).is_ok());
    // An unknown device answers as before and signs nobody out.
    assert_eq!(forget(&host, "mdi_unknown").await.status(), 404);
    assert_signed_in(&host, &remembered[1].1);
    assert_signed_in(&host, &plain);
    host.stop().await.unwrap();
}

#[tokio::test]
async fn a_forgotten_device_cannot_redeem_again() {
    let (_dir, host) = host().await;
    let code = pair(&host, Scope::Full, true);
    let (_, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    let issued = issued.unwrap();
    assert_eq!(forget(&host, &issued.id).await.status(), 200);
    let refused = host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, &issued.secret).err().unwrap();
    assert!(refused.to_string().contains("no longer remembered"));
    assert!(devices::list(&host.state).unwrap().is_empty());
    host.stop().await.unwrap();
}

/// Serves the relay guard over `host` the way the tunnel reaches it; returns the base URL.
async fn serve_guard(host: &crate::RunningHost) -> String {
    *host.state.relay.url_override.lock().unwrap() = Some("https://relay.test".into());
    let app = axum::Router::new()
        .fallback(|| async { "app" })
        .layer(axum::middleware::from_fn_with_state(host.state.clone(), gateway::guard));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap() });
    base
}

async fn post_session(base: &str, body: Value) -> (u16, Value) {
    let response = reqwest::Client::new().post(format!("{base}/_relay/session")).header("host", "relay.test").json(&body).send().await.unwrap();
    let status = response.status().as_u16();
    (status, response.json().await.unwrap_or_default())
}

/// Opens plain (not remembered) sessions until `count` sessions are live.
fn fill_to(host: &crate::RunningHost, count: usize) -> Vec<sessions::Session> {
    let mut opened = Vec::new();
    while host.state.relay.sessions.lock().unwrap().count() < count {
        let code = pair(host, Scope::Full, false);
        opened.push(host.state.relay.sessions.lock().unwrap().exchange(&host.state, &code, Some("Filler"), None).unwrap());
    }
    opened
}

#[tokio::test]
async fn a_full_session_table_answers_429_not_401() {
    let (_dir, host) = host().await;
    let base = serve_guard(&host).await;
    fill_to(&host, 32);
    let code = pair(&host, Scope::Full, false);
    let (status, body) = post_session(&base, json!({"token": code})).await;
    assert_eq!(status, 429, "{body}");
    assert!(body["error"]["message"].as_str().unwrap().contains("Too many remote sessions"));
    host.stop().await.unwrap();
}

#[tokio::test]
async fn a_storage_error_answers_503() {
    let (_dir, host) = host().await;
    let base = serve_guard(&host).await;
    let code = pair(&host, Scope::Full, true);
    let (_, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    let issued = issued.unwrap();
    // The remembered-device list can no longer be read.
    host.state.store.setting_set("relay.devices", &json!("not a list")).unwrap();
    let (status, body) = post_session(&base, json!({"device": issued.secret})).await;
    assert_eq!(status, 503, "{body}");
    // Pairing a device that would be remembered needs the same list.
    let code = pair(&host, Scope::Full, true);
    let (status, body) = post_session(&base, json!({"token": code})).await;
    assert_eq!(status, 503, "{body}");
    host.stop().await.unwrap();
}

#[tokio::test]
async fn a_device_at_the_cap_replaces_its_own_oldest_session() {
    let (_dir, host) = host().await;
    let base = serve_guard(&host).await;
    let code = pair(&host, Scope::Full, true);
    let (oldest, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    let mine = issued.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let code = pair(&host, Scope::Full, true);
    let (other_paired, other) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    let other = other.unwrap();
    let other_redeemed = host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, &other.secret).unwrap();
    let mut newer = Vec::new();
    for _ in 0..3 {
        newer.push(host.state.relay.sessions.lock().unwrap().exchange_device(&host.state, &mine.secret).unwrap());
    }
    let plain = fill_to(&host, 32);

    let (status, body) = post_session(&base, json!({"device": mine.secret})).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(host.state.relay.sessions.lock().unwrap().count(), 32);
    assert_signed_out(&host, &oldest);
    for session in newer.iter().chain([&other_paired, &other_redeemed]).chain(plain.iter()) {
        assert_signed_in(&host, session);
    }
    // Replacing a session does not forget the device: it reconnects again, and the other device still can.
    assert_eq!(post_session(&base, json!({"device": mine.secret})).await.0, 200);
    assert_eq!(devices::list(&host.state).unwrap().len(), 2);
    // A device with no session of its own at the cap is refused as busy, never as revoked.
    for session in [&other_paired, &other_redeemed] {
        let id = session.metadata.id.clone();
        let mut sessions = host.state.relay.sessions.lock().unwrap();
        // End the other device's sessions without forgetting it.
        sessions.end(&host.state, &id).unwrap();
    }
    fill_to(&host, 32);
    let (status, body) = post_session(&base, json!({"device": other.secret})).await;
    assert_eq!(status, 429, "{body}");
    host.stop().await.unwrap();
}

#[tokio::test]
async fn a_forgotten_device_still_gets_401_even_at_the_cap() {
    let (_dir, host) = host().await;
    let base = serve_guard(&host).await;
    let code = pair(&host, Scope::Full, true);
    let (_, issued) = host.state.relay.sessions.lock().unwrap().exchange_remembering(&host.state, &code, None, None).unwrap();
    let issued = issued.unwrap();
    assert_eq!(forget(&host, &issued.id).await.status(), 200);
    let (status, _) = post_session(&base, json!({"device": issued.secret})).await;
    assert_eq!(status, 401);
    fill_to(&host, 32);
    let (status, body) = post_session(&base, json!({"device": issued.secret})).await;
    assert_eq!(status, 401, "{body}");
    assert!(body["error"]["message"].as_str().unwrap().contains("no longer remembered"));
    host.stop().await.unwrap();
}

/// A host with an app linked, behind the real gateway guard on a local port, and a browser signed
/// in to it through the tunnel (Host = the public hostname `relay.test`).
struct Tunnel {
    _dir: tempfile::TempDir,
    host: crate::RunningHost,
    http: reqwest::Client,
    base: String,
    /// The relay session's bearer token.
    token: String,
    /// The `Cookie` header the browser sends with the session.
    cookie: String,
}

impl Tunnel {
    async fn start() -> Self {
        let (dir, host) = host().await;
        // The app the tests frame, and another installed app whose files it must not read.
        for (folder, id) in [("app", "dev.test.relay"), ("other", "dev.test.other")] {
            let app_dir = dir.path().join(folder);
            std::fs::create_dir(&app_dir).unwrap();
            let manifest = json!({"schema":"mini.app/v1","id":id,"name":"Relay fixture","version":"1.0.0",
                "publisher":{"id":"test","name":"Test"},"entry":{"ui":"index.html"},
                "views":[{"id":"main","title":"Test","slots":["pane"],"default":"pane"}]});
            std::fs::write(app_dir.join("manifest.json"), manifest.to_string()).unwrap();
            std::fs::write(app_dir.join("index.html"), "<script type=\"module\" src=\"./main.js\"></script>").unwrap();
            std::fs::write(app_dir.join("main.js"), "export const ready=true;").unwrap();
            std::fs::write(app_dir.join("secret.js"), "export const secret=1;").unwrap();
            crate::apps::dev_link(&host.state, &app_dir).unwrap();
        }
        *host.state.relay.url_override.lock().unwrap() = Some("https://relay.test".into());
        let app = axum::Router::new()
            .fallback_service(crate::api::router(host.state.clone(), true))
            .layer(axum::middleware::from_fn_with_state(host.state.clone(), gateway::guard));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap() });
        let http = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap();
        let code = pair(&host, Scope::Full, false);
        let response = http.post(format!("{base}/_relay/session")).header("host", "relay.test")
            .json(&json!({"token": code, "deviceName": "Phone"})).send().await.unwrap();
        assert_eq!(response.status(), 200);
        let cookie = response.headers()["set-cookie"].to_str().unwrap().split(';').next().unwrap().to_owned();
        let body: Value = response.json().await.unwrap();
        let token = body["token"].as_str().unwrap().to_owned();
        Tunnel { _dir: dir, host, http, base, token, cookie }
    }

    /// `GET path` through the tunnel, without the session's cookie.
    fn get(&self, path: &str) -> reqwest::RequestBuilder {
        self.http.get(format!("{}{path}", self.base)).header("host", "relay.test")
    }

    /// The app's own URL for `file`, under the asset grant the gateway hands the signed-in browser
    /// when the shell frames the app's page.
    async fn granted(&self, file: &str) -> String {
        let page = self.get("/apps/dev.test.relay/1.0.0/index.html").header("cookie", &self.cookie)
            .header("sec-fetch-site", "same-origin").send().await.unwrap();
        assert_eq!(page.status(), 307);
        let location = page.headers()["location"].to_str().unwrap();
        assert!(location.starts_with("/_relay/assets/"), "{location}");
        location.replace("index.html", file)
    }
}

/// A request the gateway itself delivered arrives under the tunnel's public name, not a loopback
/// one: the host's own-name rule for token-less files lets it through, and only it.
#[tokio::test]
async fn a_request_through_the_relay_gateway_still_loads() {
    let t = Tunnel::start().await;
    for path in ["/", "/settings"] {
        let shell = t.get(path).header("cookie", &t.cookie).header("sec-fetch-site", "same-origin").send().await.unwrap();
        assert_eq!(shell.status(), 200, "{path}");
        assert!(shell.text().await.unwrap().contains("<html"), "{path}");
    }
    let page = t.get(&t.granted("index.html").await).header("sec-fetch-site", "same-origin").send().await.unwrap();
    assert_eq!(page.status(), 200);
    // The same name sent straight to the local host, past the gateway, is not one of its own.
    let direct = t.http.get(format!("{}/", t.host.url())).header("host", "relay.test").send().await.unwrap();
    assert_eq!(direct.status(), 403);
    assert_eq!(direct.text().await.unwrap(), crate::auth::NOT_OWN_NAME);
}

/// Every response through the tunnel tells the browser to send no `Referer`: a page there that
/// contacts another site must not hand it the tunnel's name.
#[tokio::test]
async fn a_response_through_the_gateway_never_asks_the_browser_to_send_a_referer() {
    let t = Tunnel::start().await;
    let mut responses = vec![
        t.get("/").header("cookie", &t.cookie).header("sec-fetch-site", "same-origin").send().await.unwrap(),
        t.get("/").send().await.unwrap(),
    ];
    for file in ["index.html", "main.js"] {
        responses.push(t.get(&t.granted(file).await).header("sec-fetch-site", "same-origin").send().await.unwrap());
    }
    for response in responses {
        assert_eq!(response.status(), 200, "{}", response.url());
        assert_eq!(response.headers()["referrer-policy"], "no-referrer", "{}", response.url());
    }
}

/// An app's page through the tunnel names nothing in `Referer`, so its sandboxed frame's requests
/// for its own files are authorised by the asset grant in their URL (the Relay session's), which
/// the gateway checks, not by the page they come from.
#[tokio::test]
async fn a_sandboxed_app_file_request_with_the_sessions_credential_loads_through_the_gateway_without_a_referer() {
    let t = Tunnel::start().await;
    let script = t.granted("main.js").await;
    let response = t.get(&script).header("origin", "null").header("sec-fetch-site", "cross-site").send().await.unwrap();
    assert_eq!(response.status(), 200);
    assert!(response.headers().contains_key("access-control-allow-origin"));
    assert_eq!(response.text().await.unwrap(), "export const ready=true;");
    // Without the grant there is nothing to go on: the public path is refused with the fixed answer.
    let bare = t.get("/apps/dev.test.relay/1.0.0/main.js").header("origin", "null").send().await.unwrap();
    assert_no_grant(bare, "no grant, no credential").await;
    // The grant is the session's: once that is revoked, so is the grant.
    revoke_session(&t.host, &t.token);
    let revoked = t.get(&script).header("origin", "null").header("sec-fetch-site", "cross-site").send().await.unwrap();
    assert_eq!(revoked.status(), 401);
}

/// An app frame through the tunnel is sandboxed, so its font request carries no cookie. The shared fonts are the same
/// public bytes on every Mini: they are served without a session, and nothing else under that path is.
#[tokio::test]
async fn a_sandboxed_frame_loads_the_shared_fonts_through_the_gateway_without_a_session() {
    let t = Tunnel::start().await;
    let font = t.get("/shared/v1/fonts/GoogleSans-Variable-Latin.woff2")
        .header("origin", "null").header("sec-fetch-site", "cross-site").send().await.unwrap();
    assert_eq!(font.status(), 200);
    assert_eq!(font.headers()["content-type"], "font/woff2");
    assert_eq!(font.headers()["access-control-allow-origin"], "*");
    assert_eq!(font.bytes().await.unwrap().as_ref(), crate::assets::FONT_SANS);
    let css = t.get("/shared/v1/kit.css")
        .header("origin", "null").header("sec-fetch-site", "cross-site").send().await.unwrap();
    assert_eq!(css.status(), 200);
    assert_eq!(css.headers()["content-type"], "text/css; charset=utf-8");
    assert_eq!(css.headers()["access-control-allow-origin"], "*");
    assert!(css.text().await.unwrap().contains("url(\"/shared/v1/fonts/"));
    for path in ["/shared/v1/fonts/other.woff2", "/shared/v1/fonts/", "/shared/v1/fonts/../../api/v1/status", "/shared/v1/other.css"] {
        let other = t.get(path).header("origin", "null").send().await.unwrap();
        assert_eq!(other.status(), 401, "{path}");
    }
}

/// Asserts `response` is the gateway's refusal to grant: 403 with the fixed body, no redirect.
async fn assert_no_grant(response: reqwest::Response, case: &str) {
    assert_eq!(response.status(), 403, "{case}");
    assert!(!response.headers().contains_key("location"), "{case}");
    assert_eq!(response.text().await.unwrap(), crate::auth::NOT_OWN_PAGE, "{case}");
}

const APP_PAGE: &str = "/apps/dev.test.relay/1.0.0/index.html";
const APP_SCRIPT: &str = "/apps/dev.test.relay/1.0.0/main.js";

/// Another site's page that includes an app's file with `<script src>` carries the session cookie
/// (`SameSite=None`), but the browser reports it `cross-site`: no grant, so the file does not load.
#[tokio::test]
async fn a_foreign_pages_script_include_through_the_tunnel_gets_no_grant() {
    let t = Tunnel::start().await;
    for path in [APP_PAGE, APP_SCRIPT] {
        for site in ["cross-site", "same-site"] {
            let plain = t.get(path).header("cookie", &t.cookie).header("sec-fetch-site", site).send().await.unwrap();
            assert_no_grant(plain, &format!("{path} {site}")).await;
            let foreign = t.get(path).header("cookie", &t.cookie).header("sec-fetch-site", site)
                .header("referer", "https://evil.example/").send().await.unwrap();
            assert_no_grant(foreign, &format!("{path} {site} foreign referer")).await;
        }
    }
}

/// A browser that sends neither fetch metadata nor this server's page as `Referer` gives nothing to
/// tell a foreign page from the shell: it gets no grant (fail closed).
#[tokio::test]
async fn a_request_without_fetch_metadata_or_own_referer_gets_no_grant() {
    let t = Tunnel::start().await;
    let bare = t.get(APP_PAGE).header("cookie", &t.cookie).send().await.unwrap();
    assert_no_grant(bare, "no metadata").await;
    let foreign = t.get(APP_PAGE).header("cookie", &t.cookie).header("referer", "https://evil.example/").send().await.unwrap();
    assert_no_grant(foreign, "foreign referer").await;
    let twice = t.get(APP_PAGE).header("cookie", &t.cookie).header("sec-fetch-site", "same-origin")
        .header("sec-fetch-site", "same-origin").send().await.unwrap();
    assert_no_grant(twice, "header sent twice").await;
}

/// The shell frames an app's page with a same-origin navigation (and the gateway's `no-referrer`
/// keeps it from naming itself); a typed navigation reports `none`. A `cross-site` request is a
/// sandboxed frame's (Task 19), so naming this tunnel in `Referer` no longer earns it a grant.
#[tokio::test]
async fn the_shells_own_app_frame_through_the_tunnel_still_gets_its_grant() {
    let t = Tunnel::start().await;
    let cases = [
        ("same-origin", None),
        ("none", None),
        ("same-origin", Some("https://relay.test/")),
    ];
    for (site, referer) in cases {
        let mut request = t.get(APP_PAGE).header("cookie", &t.cookie).header("sec-fetch-site", site);
        if let Some(referer) = referer {
            request = request.header("referer", referer);
        }
        let page = request.send().await.unwrap();
        assert_eq!(page.status(), 307, "{site}");
        assert!(page.headers()["location"].to_str().unwrap().starts_with("/_relay/assets/"), "{site}");
    }
    let frame = t.get(APP_PAGE).header("cookie", &t.cookie).header("sec-fetch-site", "cross-site")
        .header("referer", "https://relay.test/").send().await.unwrap();
    assert_no_grant(frame, "cross-site with this tunnel's referer").await;
}

/// Once granted, the app's frame (sandboxed: `Origin: null`, `cross-site`, no `Referer`) still
/// loads its page's files under the grant.
#[tokio::test]
async fn a_granted_app_frame_still_loads_its_own_files() {
    let t = Tunnel::start().await;
    for file in ["index.html", "main.js"] {
        let url = t.granted(file).await;
        let response = t.get(&url).header("origin", "null").header("sec-fetch-site", "cross-site").send().await.unwrap();
        assert_eq!(response.status(), 200, "{file}");
    }
}

const OTHER_APP_FILE: &str = "/apps/dev.test.other/1.0.0/secret.js";

/// A sandboxed app frame's own request: `cross-site`, with the session cookie and a `Referer` that
/// is only this server's origin (what `strict-origin-when-cross-origin` leaves of the grant URL).
fn from_app_frame(t: &Tunnel, path: &str) -> reqwest::RequestBuilder {
    t.get(path)
        .header("cookie", &t.cookie)
        .header("sec-fetch-site", "cross-site")
        .header("referer", "https://relay.test/")
}

fn grants_held(t: &Tunnel) -> usize {
    t.host.state.relay.sessions.lock().unwrap().asset_count()
}

/// An app's frame naming another installed app's public file gets no grant to it.
#[tokio::test]
async fn an_app_frame_cannot_get_another_apps_file() {
    let t = Tunnel::start().await;
    assert_no_grant(from_app_frame(&t, OTHER_APP_FILE).send().await.unwrap(), "another app's file").await;
}

/// Not even its own app's public name: the frame's files come only under the shell's grant.
#[tokio::test]
async fn an_app_frame_cannot_get_a_grant_by_naming_its_own_app() {
    let t = Tunnel::start().await;
    assert_no_grant(from_app_frame(&t, APP_SCRIPT).send().await.unwrap(), "own app, origin referer").await;
    let full = t.get(APP_SCRIPT)
        .header("cookie", &t.cookie)
        .header("sec-fetch-site", "cross-site")
        .header("referer", "https://relay.test/_relay/assets/x/apps/dev.test.relay/1.0.0/index.html")
        .send()
        .await
        .unwrap();
    assert_no_grant(full, "own app, full referer").await;
}

/// The shell framing the app gets a grant, a fresh one on every navigation, and the frame loads
/// its files under either.
#[tokio::test]
async fn the_shell_frame_navigation_gets_a_grant_and_the_frame_loads_its_own_files() {
    let t = Tunnel::start().await;
    let first = t.granted("main.js").await;
    let second = t.granted("main.js").await;
    assert_ne!(first, second);
    for url in [&first, &second] {
        let response = t.get(url).header("origin", "null").header("sec-fetch-site", "cross-site").send().await.unwrap();
        assert_eq!(response.status(), 200, "{url}");
    }
}

/// A grant covers exactly its app id and version: not another app, not a version that only starts
/// the same, and not a path that climbs out of the package.
#[tokio::test]
async fn a_grant_for_one_app_does_not_open_another() {
    let t = Tunnel::start().await;
    let own = t.granted("main.js").await;
    let grant = own.strip_suffix("/apps/dev.test.relay/1.0.0/main.js").unwrap();
    for path in [
        "/apps/dev.test.other/1.0.0/secret.js",
        "/apps/dev.test.relay/1.0.01/main.js",
        "/apps/dev.test.relay/1.0.0/..%2F..%2Fdev.test.other%2F1.0.0%2Fsecret.js",
        "/apps/dev.test.relay/1.0.0/%2e%2e%2F%2e%2e%2Fdev.test.other/1.0.0/secret.js",
    ] {
        let response = t.get(&format!("{grant}{path}")).header("origin", "null")
            .header("sec-fetch-site", "cross-site").send().await.unwrap();
        assert_eq!(response.status(), 401, "{path}");
    }
}

/// A browser that sends no fetch metadata keeps the `Referer` rule: this server's page gets a
/// grant, any other page does not.
#[tokio::test]
async fn a_browser_without_fetch_metadata_keeps_the_old_rule() {
    let t = Tunnel::start().await;
    let own = t.get(APP_PAGE).header("cookie", &t.cookie).header("referer", "https://relay.test/").send().await.unwrap();
    assert_eq!(own.status(), 307);
    assert!(own.headers()["location"].to_str().unwrap().starts_with("/_relay/assets/"));
    let foreign = t.get(APP_PAGE).header("cookie", &t.cookie).header("referer", "https://evil.example/").send().await.unwrap();
    assert_no_grant(foreign, "foreign referer").await;
}

/// A refused request leaves the grant table exactly as it was.
#[tokio::test]
async fn a_refused_request_mints_nothing() {
    let t = Tunnel::start().await;
    t.granted("main.js").await;
    let before = grants_held(&t);
    assert_no_grant(from_app_frame(&t, OTHER_APP_FILE).send().await.unwrap(), "refused").await;
    assert_no_grant(from_app_frame(&t, APP_SCRIPT).send().await.unwrap(), "refused").await;
    assert_eq!(grants_held(&t), before);
}

/// An app token for the framed app (`dev.test.relay`), as the shell hands its frame for API calls.
fn app_token(t: &Tunnel) -> String {
    t.host.state.mint_token(mini_store::TokenKind::App, Some("dev.test.relay"), None, json!({}), None).unwrap().0
}

/// App A's frame, with its own token and no cookie (`credentials: 'omit'`, `referrerPolicy:
/// 'origin'`), naming app B's public file: a token does not excuse the rule.
#[tokio::test]
async fn an_app_frame_with_its_own_token_cannot_load_another_apps_file() {
    let t = Tunnel::start().await;
    let token = app_token(&t);
    for path in [OTHER_APP_FILE, APP_SCRIPT] {
        let response = t.get(path)
            .header("authorization", format!("Bearer {token}"))
            .header("origin", "null")
            .header("sec-fetch-site", "cross-site")
            .header("referer", "https://relay.test/")
            .send().await.unwrap();
        assert_no_grant(response, path).await;
    }
    assert_eq!(grants_held(&t), 0);
}

/// An app token, even with the shell's own fetch metadata, gets no grant: only the signed-in
/// browser's session mints one.
#[tokio::test]
async fn an_app_token_does_not_mint_a_grant() {
    let t = Tunnel::start().await;
    let token = app_token(&t);
    for bearer in [token.as_str(), t.token.as_str()] {
        let response = t.get(APP_PAGE)
            .header("authorization", format!("Bearer {bearer}"))
            .header("sec-fetch-site", "same-origin")
            .header("referer", "https://relay.test/")
            .send().await.unwrap();
        assert_no_grant(response, "bearer, own page").await;
    }
    assert_eq!(grants_held(&t), 0);
}

/// A `?token=` (read for socket upgrades) excuses nothing either.
#[tokio::test]
async fn a_query_token_does_not_excuse_an_app_file_request() {
    let t = Tunnel::start().await;
    let token = app_token(&t);
    for bearer in [token.as_str(), t.token.as_str()] {
        for upgrade in [false, true] {
            let mut request = t.get(&format!("{OTHER_APP_FILE}?token={bearer}"))
                .header("origin", "null")
                .header("sec-fetch-site", "cross-site")
                .header("referer", "https://relay.test/");
            if upgrade {
                request = request.header("upgrade", "websocket").header("connection", "upgrade");
            }
            assert_no_grant(request.send().await.unwrap(), "query token").await;
        }
    }
    assert_eq!(grants_held(&t), 0);
}

/// `HEAD` gets the same rule as `GET`, and any other method on an app file is refused.
#[tokio::test]
async fn a_head_request_for_another_apps_file_is_refused_through_the_tunnel() {
    let t = Tunnel::start().await;
    for path in [OTHER_APP_FILE, APP_SCRIPT] {
        let head = t.http.head(format!("{}{path}", t.base)).header("host", "relay.test")
            .header("cookie", &t.cookie)
            .header("sec-fetch-site", "cross-site")
            .header("referer", "https://relay.test/")
            .send().await.unwrap();
        assert_eq!(head.status(), 403, "HEAD {path}");
        assert!(!head.headers().contains_key("location"), "HEAD {path}");
        for method in [reqwest::Method::POST, reqwest::Method::PUT, reqwest::Method::DELETE] {
            let response = t.http.request(method.clone(), format!("{}{path}", t.base)).header("host", "relay.test")
                .header("cookie", &t.cookie)
                .header("sec-fetch-site", "same-origin")
                .send().await.unwrap();
            assert_eq!(response.status(), 403, "{method} {path}");
        }
    }
    assert_eq!(grants_held(&t), 0);
}

/// `GET target` through the tunnel sent as raw bytes, so no client normalises it: the status and body.
async fn raw_get(t: &Tunnel, target: &str) -> (u16, String) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut stream = tokio::net::TcpStream::connect(t.base.trim_start_matches("http://")).await.unwrap();
    let request = format!("GET {target} HTTP/1.1\r\nhost: relay.test\r\norigin: null\r\nsec-fetch-site: cross-site\r\nconnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut reply = Vec::new();
    stream.read_to_end(&mut reply).await.unwrap();
    let reply = String::from_utf8_lossy(&reply).into_owned();
    let status = reply.split(' ').nth(1).and_then(|s| s.parse().ok()).expect("a status line");
    (status, reply)
}

/// A plain `..` under a grant, as the browser never sends it but a raw client can, opens nothing
/// outside the package.
#[tokio::test]
async fn a_raw_dot_dot_under_a_grant_does_not_climb_out_of_the_package() {
    let t = Tunnel::start().await;
    let own = t.granted("main.js").await;
    let (status, _) = raw_get(&t, &own).await;
    assert_eq!(status, 200, "the grant itself works over a raw request");
    let grant = own.strip_suffix("/apps/dev.test.relay/1.0.0/main.js").unwrap();
    for path in [
        "/apps/dev.test.relay/1.0.0/../../dev.test.other/1.0.0/secret.js",
        "/apps/dev.test.relay/1.0.0/../../../apps/dev.test.other/1.0.0/secret.js",
        "/apps/dev.test.relay/1.0.0/./../1.0.0/../../dev.test.other/1.0.0/secret.js",
    ] {
        let (status, reply) = raw_get(&t, &format!("{grant}{path}")).await;
        assert_ne!(status, 200, "{path}");
        assert!(!reply.contains("secret=1"), "{path}");
    }
    let (status, reply) = raw_get(&t, "/apps/dev.test.relay/1.0.0/../../dev.test.other/1.0.0/secret.js").await;
    assert_eq!(status, 403, "a public path with `..`");
    assert!(!reply.contains("secret=1"));
}

/// A path under `/apps/` that names no package (nothing after the version) is refused through the
/// tunnel too, even from the shell's own page, not passed to the host.
#[tokio::test]
async fn a_malformed_package_path_is_refused_through_the_tunnel() {
    let t = Tunnel::start().await;
    for path in ["/apps/dev.test.other/1.0.0", "/apps/dev.test.other", "/apps/", "/apps//1.0.0/main.js"] {
        let response = t.get(path).header("cookie", &t.cookie).header("sec-fetch-site", "same-origin").send().await.unwrap();
        assert_eq!(response.status(), 403, "{path}");
    }
}
