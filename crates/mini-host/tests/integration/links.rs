//! A `mini://` link clicked outside Mini (crates/mini-host/src/links.rs): the desktop, or a second launch with the CLI
//! token, hands it to the host; the host holds one link, asks the desktop for a window, tells the shell with an event
//! that carries no address, and gives the link to the shell only, once. Real host on port 0 with a temp profile.

use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::time::Duration;

const LINK: &str = "mini://open?app=dev.mini.canvas&view=main&go=me:1,me:2";

async fn post(url: String, token: String, body: Value) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut r = a.post(&url).header("Authorization", &format!("Bearer {token}")).header("Content-Type", "application/json").send(body.to_string()).unwrap();
        let status = r.status().as_u16();
        (status, serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or(Value::Null))
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_clicked_link_waits_in_the_host_for_the_shell_alone() {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    let host = HostBuilder::new(&profile).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let (open, take) = (format!("{}/api/v1/links/open", host.url()), format!("{}/api/v1/links/take", host.url()));
    let shell = host.shell_token.clone();
    let cli = mini_host::read_runtime(&profile).unwrap().cli_token;
    let bg = host.background();
    let mut window_asked = bg.open_requests();
    let mut events = bg.events();

    // Nothing arrived: the shell is told so.
    assert_eq!(post(take.clone(), shell.clone(), json!({})).await, (200, json!({ "url": null })));

    // A second launch (CLI token) hands over two links before any shell asks: the newer one is kept.
    let (st, _) = post(open.clone(), cli.clone(), json!({ "url": "mini://open?app=dev.mini.canvas&view=old" })).await;
    assert_eq!(st, 200);
    let (st, _) = post(open.clone(), cli.clone(), json!({ "url": LINK })).await;
    assert_eq!(st, 200);
    // The desktop was asked for a window, and the shell was told a link waits, without the address.
    tokio::time::timeout(Duration::from_secs(5), window_asked.recv()).await.expect("a window was asked for").unwrap();
    let arrived = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let ev = events.recv().await.unwrap();
            if ev.kind == mini_host::links::ARRIVED_EVENT {
                break ev;
            }
        }
    })
    .await
    .expect("link.arrived");
    assert!(arrived.payload.is_empty(), "the event names no address");
    assert!(arrived.app_id.is_none());

    // Only the shell may read it: not the CLI, not an unknown token.
    let (st, _) = post(take.clone(), cli.clone(), json!({})).await;
    assert_eq!(st, 403);
    let (st, _) = post(take.clone(), "not-a-token".into(), json!({})).await;
    assert_eq!(st, 401);
    assert_eq!(post(take.clone(), shell.clone(), json!({})).await, (200, json!({ "url": LINK })));
    assert_eq!(post(take.clone(), shell.clone(), json!({})).await, (200, json!({ "url": null })), "given once");

    // What is not a short mini: address is refused and nothing is held; an unknown token cannot hand anything over.
    for bad in [json!({ "url": "https://example.com/" }), json!({ "url": format!("mini://open?app={}", "a".repeat(3000)) }), json!({}), json!({ "url": 7 })] {
        let (st, body) = post(open.clone(), cli.clone(), bad.clone()).await;
        assert_eq!(st, 400, "{bad} -> {body}");
    }
    let (st, _) = post(open.clone(), "not-a-token".into(), json!({ "url": LINK })).await;
    assert_eq!(st, 401);
    assert_eq!(post(take.clone(), shell.clone(), json!({})).await, (200, json!({ "url": null })));

    // The desktop's own way in (macOS hands the address to the running process): the same inbox.
    assert!(bg.open_link(LINK));
    assert!(!bg.open_link("file:///etc/passwd"));
    assert_eq!(post(take, shell, json!({})).await, (200, json!({ "url": LINK })));
}

/// The rule for a link from outside (CONTRACT § 5, "Links from outside Mini"): a view opens from one only when its
/// manifest says `outsideLinks: true`. Anything else is dropped at the door: no link is kept, no window is asked for.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_link_from_outside_is_carried_only_to_a_view_that_opted_in() {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    {
        let s = mini_store::Store::open(&profile.join("mini.db")).unwrap();
        let manifest: mini_contract::Manifest = serde_json::from_value(json!({
            "schema": "mini.app/v1", "id": "dev.mini.canvas", "name": "Canvas", "version": "1.0.0",
            "publisher": { "id": "mini", "name": "Mini" }, "entry": { "ui": "ui/index.html" },
            "views": [
                { "id": "main", "title": "Canvas", "slots": ["pane"], "outsideLinks": true },
                { "id": "history", "title": "History", "slots": ["pane"] }
            ]
        }))
        .unwrap();
        s.app_upsert(&mini_contract::InstalledApp {
            id: manifest.id.clone(),
            version: manifest.version.clone(),
            manifest: manifest.into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "local".into(),
            sha256: "0".repeat(64),
            installed_at: mini_contract::now_ms(),
            dir: profile.join("packages-not-there"),
        })
        .unwrap();
    }
    let host = HostBuilder::new(&profile).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let (open, take) = (format!("{}/api/v1/links/open", host.url()), format!("{}/api/v1/links/take", host.url()));
    let shell = host.shell_token.clone();
    let cli = mini_host::read_runtime(&profile).unwrap().cli_token;
    let bg = host.background();
    let mut window_asked = bg.open_requests();

    // A view that did not opt in, by either way in; and text only a decoding reader would take for the opted-in view.
    for refused in [
        "mini://open?app=dev.mini.canvas&view=history",
        "mini://open?app=dev.mini.canvas&view=main&view=history",
        "mini://open?app=dev.mini.canvas&%76iew=history",
        "mini://settings/about?app=dev.mini.canvas",
    ] {
        let (st, body) = post(open.clone(), cli.clone(), json!({ "url": refused })).await;
        assert_eq!(st, 400, "{refused} -> {body}");
        assert!(!bg.open_link(refused), "{refused}");
    }
    assert_eq!(post(take.clone(), shell.clone(), json!({})).await, (200, json!({ "url": null })), "nothing was kept");
    assert!(window_asked.try_recv().is_err(), "no window was asked for");

    // The view that opted in.
    let (st, _) = post(open, cli, json!({ "url": LINK })).await;
    assert_eq!(st, 200);
    tokio::time::timeout(Duration::from_secs(5), window_asked.recv()).await.expect("a window was asked for").unwrap();
    assert_eq!(post(take, shell, json!({})).await, (200, json!({ "url": LINK })));
}
