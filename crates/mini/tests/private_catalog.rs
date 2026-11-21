//! Prompt 48, the client half: a clean Mini host discovers, installs and upgrades an optional app through a private Portal
//! that has only ever seen a signed bundle. Real `mini-portal`, real `mini-host`, nothing mocked except the key (throwaway,
//! from fixed bytes) and the bundle (built here from fixed packages).
//!
//! Observed traffic, two ways. (1) Every connection the host makes to the portal goes through a counting TCP relay on
//! loopback. (2) The host runs inside this test process, so a sampler thread runs `lsof -a -i -P -n -p <this pid>` in a loop
//! for the whole flow and records every socket peer. The test asserts that no peer is off loopback. Sampling is not a
//! packet capture: a connection that opens and closes between two samples (about 50 ms apart) can be missed, and the
//! sampler is skipped, loudly, where `lsof` is missing.

use ed25519_dalek::{Signer, SigningKey};
use mini_host::HostBuilder;
use mini_portal::catalog_bundle::import::{import_bundle, last_result};
use mini_portal::catalog_bundle::{BundleManifest, BundlePackage, Outcome};
use mini_portal::{serve as serve_portal, PortalConfig};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

const APP: &str = "com.acme.notes";

async fn call(method: &'static str, url: String, bearer: Option<String>, body: Option<Value>) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None).timeout_global(Some(Duration::from_secs(20))).build().into();
        let auth = bearer.map(|t| format!("Bearer {t}"));
        let mut resp = match (method, body) {
            ("GET", _) => {
                let mut b = a.get(&url);
                if let Some(x) = &auth {
                    b = b.header("Authorization", x);
                }
                b.call().unwrap()
            }
            (m, body) => {
                let mut b = if m == "PUT" { a.put(&url) } else { a.post(&url) };
                if let Some(x) = &auth {
                    b = b.header("Authorization", x);
                }
                b.send_json(body.unwrap_or(json!({}))).unwrap()
            }
        };
        let st = resp.status().as_u16();
        let v: Value = resp.body_mut().read_json().unwrap_or(Value::Null);
        (st, v)
    })
    .await
    .unwrap()
}

fn package(version: &str) -> Vec<u8> {
    let manifest = serde_json::to_vec(&json!({
        "schema": "mini.app/v1", "id": APP, "name": "Private notes", "version": version,
        "publisher": {"id": "acme", "name": "Acme"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "capabilities": [],
    }))
    .unwrap();
    mini_portal::scan::build_package(&[("manifest.json", &manifest), ("ui/index.html", b"<p>notes</p>")]).unwrap()
}

fn bundle(key: &SigningKey, bundle_version: u64, app_version: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("packages")).unwrap();
    let bytes = package(app_version);
    let sha = hex::encode(Sha256::digest(&bytes));
    std::fs::write(dir.path().join("packages").join(format!("{sha}.minipkg")), &bytes).unwrap();
    let m = BundleManifest {
        bundle_version,
        expires: mini_contract::now_ms() + 30 * 86_400_000,
        source: "acme export".into(),
        min_host: "0.0.1".into(),
        packages: vec![BundlePackage { app_id: APP.into(), version: app_version.into(), min_host: "0.0.1".into(), sha256: sha, size: bytes.len() as u64 }],
    };
    let raw = serde_json::to_vec(&m).unwrap();
    std::fs::write(dir.path().join("bundle.json.sig"), key.sign(&raw).to_bytes()).unwrap();
    std::fs::write(dir.path().join("bundle.json"), raw).unwrap();
    dir
}

/// Samples this process's sockets until stopped; returns every distinct peer address seen, or `None` where `lsof` is absent.
struct SocketSampler {
    stop: Arc<std::sync::atomic::AtomicBool>,
    handle: std::thread::JoinHandle<Option<std::collections::BTreeSet<String>>>,
}

impl SocketSampler {
    fn start() -> SocketSampler {
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = stop.clone();
        let handle = std::thread::spawn(move || {
            let pid = std::process::id().to_string();
            let mut peers = std::collections::BTreeSet::new();
            loop {
                let done = flag.load(Ordering::SeqCst);
                let out = std::process::Command::new("lsof").args(["-a", "-i", "-P", "-n", "-F", "n", "-p", &pid]).output().ok()?;
                // lsof exits 1 when the process has no matching sockets, which is fine; a missing binary returned above.
                for line in String::from_utf8_lossy(&out.stdout).lines() {
                    if let Some(name) = line.strip_prefix('n') {
                        // `local->peer` for a connected socket; a bare `*:port` or `ip:port` is a listener or an unconnected UDP socket.
                        if let Some((_, peer)) = name.split_once("->") {
                            peers.insert(peer.to_string());
                        }
                    }
                }
                if done {
                    return Some(peers);
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        });
        SocketSampler { stop, handle }
    }

    /// One last sample, then the peers seen.
    fn finish(self) -> Option<std::collections::BTreeSet<String>> {
        self.stop.store(true, Ordering::SeqCst);
        self.handle.join().unwrap()
    }
}

/// A loopback relay that counts connections and remembers the one address every connection went to.
async fn counting_relay(target: std::net::SocketAddr) -> (String, Arc<AtomicUsize>) {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    let count = Arc::new(AtomicUsize::new(0));
    let c = count.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut inbound, _)) = l.accept().await else { return };
            c.fetch_add(1, Ordering::SeqCst);
            tokio::spawn(async move {
                if let Ok(mut out) = tokio::net::TcpStream::connect(target).await {
                    let _ = tokio::io::copy_bidirectional(&mut inbound, &mut out).await;
                }
            });
        }
    });
    (url, count)
}

async fn import(portal: &mini_portal::RunningPortal, dir: &std::path::Path, key: &SigningKey) -> mini_portal::catalog_bundle::ImportResult {
    let s = portal.state().clone();
    let op = s.store.read(|tx| Ok(tx.user_by_email("ops@acme.test")?.unwrap().0)).await.unwrap();
    import_bundle(&s, &op, dir, &key.verifying_key(), &semver::Version::parse("0.4.0").unwrap(), mini_contract::now_ms()).await.unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_clean_client_discovers_installs_and_upgrades_through_the_private_portal_alone() {
    let dir = tempfile::tempdir().unwrap();
    let key = SigningKey::from_bytes(&[7; 32]);
    let portal = serve_portal(PortalConfig {
        data_dir: dir.path().join("portal"),
        listen: "127.0.0.1:0".parse().unwrap(),
        public_url: None,
        seed_demo: false,
        closed: Some(false),
        seed_packages: vec![],
        federation: None,
        federation_insecure_local: None,
        shared_bots: None,
    })
    .await
    .unwrap();
    let portal_url = portal.api_url();
    let code = portal.state().store.write(|tx| mini_portal::setup_code::issue(tx)).await.unwrap();
    let (st, reg) = call("POST", format!("{portal_url}/auth/register"), None, Some(json!({"email": "ops@acme.test", "name": "Ops", "password": "correct horse", "setupCode": code}))).await;
    assert_eq!(st, 200, "{reg}");
    let tok = reg["token"].as_str().unwrap().to_string();
    let (_, org) = call("POST", format!("{portal_url}/orgs"), Some(tok.clone()), Some(json!({"name": "Acme", "slug": "acme"}))).await;
    let org_id = org["org"]["id"].as_str().unwrap().to_string();
    let (_, ws) = call("POST", format!("{portal_url}/orgs/{org_id}/workspaces"), Some(tok.clone()), Some(json!({"name": "Eng"}))).await;
    let ws_id = ws["workspace"]["id"].as_str().unwrap().to_string();

    let portal_addr: std::net::SocketAddr = portal_url.trim_start_matches("http://").trim_end_matches('/').split('/').next().unwrap().parse().unwrap();
    let sampler = SocketSampler::start();
    let (relay_url, connections) = counting_relay(portal_addr).await;

    // A clean host (empty profile) connects to the portal through the relay.
    let host = HostBuilder::new(dir.path().join("host")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    let (st, acct) = call("POST", format!("{}/api/v1/accounts", host.url()), Some(shell.clone()), Some(json!({"portalUrl": relay_url, "email": "ops@acme.test", "password": "correct horse"}))).await;
    assert_eq!(st, 200, "{acct}");
    let acct_id = acct["id"].as_str().unwrap().to_string();
    let (st, r) = call("PUT", format!("{}/api/v1/contexts/active", host.url()), Some(shell.clone()), Some(json!({"account": acct_id, "org": org_id, "workspace": format!("{acct_id}/{ws_id}")}))).await;
    assert_eq!(st, 200, "{r}");
    let catalog = || async { call("GET", format!("{}/api/v1/catalog?context=current", host.url()), Some(shell.clone()), None).await.1 };
    let listed = |v: &Value| v.as_array().unwrap().iter().any(|e| e["packageId"] == APP);

    // Before any bundle: the app is simply not offered, and the operator has no import to point at.
    assert!(!listed(&catalog().await));
    assert!(portal.state().store.read(|tx| last_result(tx)).await.unwrap().is_none());

    // A broken bundle changes nothing for the client.
    let other = SigningKey::from_bytes(&[9; 32]);
    let bad = bundle(&other, 1, "1.0.0");
    assert_eq!(import(&portal, bad.path(), &key).await.outcome, Outcome::BrokenSignature);
    assert!(!listed(&catalog().await));

    // The signed bundle: discover, install.
    let b1 = bundle(&key, 1, "1.0.0");
    let r = import(&portal, b1.path(), &key).await;
    assert_eq!(r.outcome, Outcome::Valid, "{}", r.reason);
    assert!(listed(&catalog().await), "the client discovers the app through the portal");
    let (st, inst) = call("POST", format!("{}/api/v1/apps/install", host.url()), Some(shell.clone()), Some(json!({"source": {"kind": "catalog", "from": acct_id, "packageId": APP, "version": "1.0.0"}}))).await;
    assert_eq!(st, 200, "{inst}");
    let inst = if inst["status"] == "review" {
        let caps: Vec<Value> = inst["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        call("POST", format!("{}/api/v1/apps/install/confirm", host.url()), Some(shell.clone()), Some(json!({"reviewId": inst["review"]["id"], "grants": caps}))).await.1
    } else {
        inst
    };
    assert_eq!(inst["status"], "installed", "{inst}");
    let (_, app) = call("GET", format!("{}/api/v1/apps/{APP}", host.url()), Some(shell.clone()), None).await;
    assert_eq!(app["version"], "1.0.0", "{app}");
    assert!(app["source"].as_str().unwrap().starts_with("portal:"), "the client records that the app came from the portal: {app}");

    // Upgrade: a newer signed bundle, the host sees the update and applies it.
    let b2 = bundle(&key, 2, "1.1.0");
    assert_eq!(import(&portal, b2.path(), &key).await.outcome, Outcome::Valid);
    let (_, ups) = call("GET", format!("{}/api/v1/updates?context=current", host.url()), Some(shell.clone()), None).await;
    assert!(ups["updates"].as_array().unwrap().iter().any(|u| u["appId"] == APP), "{ups}");
    let (st, up) = call("POST", format!("{}/api/v1/apps/{APP}/update", host.url()), Some(shell.clone()), Some(json!({}))).await;
    assert_eq!(st, 200, "{up}");
    if up["status"] == "review" {
        let caps: Vec<Value> = up["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        call("POST", format!("{}/api/v1/apps/install/confirm", host.url()), Some(shell.clone()), Some(json!({"reviewId": up["review"]["id"], "grants": caps}))).await;
    }
    let (_, app) = call("GET", format!("{}/api/v1/apps/{APP}", host.url()), Some(shell.clone()), None).await;
    assert_eq!(app["version"], "1.1.0", "{app}");

    // Observed traffic: the host reached the portal, through the one relay address, and nothing else is reachable from here.
    let n = connections.load(Ordering::SeqCst);
    assert!(n > 0, "the client really went through the relay");
    eprintln!("observed: {n} connection(s) from the host through the relay to the private portal at {portal_addr}");

    // Observed traffic, part two: every socket peer of this process during the whole flow.
    match sampler.finish() {
        None => eprintln!("observed sockets: SKIPPED, lsof is not available here"),
        Some(peers) => {
            let off_loopback: Vec<&String> = peers.iter().filter(|p| !(p.starts_with("127.0.0.1:") || p.starts_with("[::1]:"))).collect();
            eprintln!("observed sockets: {} distinct peer(s), all loopback: {:?}", peers.len(), peers);
            assert!(!peers.is_empty(), "the sampler saw no socket at all, so it is not observing anything");
            assert!(off_loopback.is_empty(), "the host tried an address off this machine: {off_loopback:?}");
        }
    }
}
