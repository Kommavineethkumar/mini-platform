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
