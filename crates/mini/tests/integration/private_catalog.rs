//! Prompt 48, the client half: a clean Mini host discovers, installs and upgrades an optional app through a private Portal
//! that has only ever seen a signed bundle. Real `mini-portal`, real `mini-host`, nothing mocked except the key (throwaway,
//! from fixed bytes) and the bundle (built here from fixed packages).
//!
//! Observed traffic, two ways. (1) Every connection the host makes to the portal goes through a counting TCP relay on
//! loopback. (2) The host runs inside this test process, so a sampler thread runs `lsof -a -i -P -n -p <this pid>` in a loop
//! for the whole flow and records every socket peer. The test asserts that no peer is off this machine. Sampling is not a
//! packet capture: a connection that opens and closes between two samples (about 50 ms apart) can be missed, and the
//! sampler is skipped, loudly, where `lsof` is missing. The other integration tests share this binary, and some of them talk
//! to this machine's network address, so the test runs itself again in a process of its own and samples only that.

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
    let mut capabilities = vec![json!({"id": "storage.kv", "reason": "Store the local notes"})];
    if matches!(version, "1.2.0" | "1.3.0") {
        capabilities.push(json!({"id": "shell.views", "reason": "Open a note for review"}));
    }
    let manifest = serde_json::to_vec(&json!({
        "schema": "mini.app/v1", "id": APP, "name": "Private notes", "version": version,
        "publisher": {"id": "acme", "name": "Acme"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": capabilities,
    }))
    .unwrap();
    let ui = format!("<p>notes {version}</p>");
    mini_portal::scan::build_package(&[("manifest.json", &manifest), ("ui/index.html", ui.as_bytes())]).unwrap()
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

async fn load_ui(host: &str, version: &str) -> String {
    let sha = hex::encode(Sha256::digest(package(version)));
    let url = format!("{host}/apps/{APP}/{version}~{sha}/ui/index.html");
    tokio::task::spawn_blocking(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder().proxy(None).timeout_global(Some(Duration::from_secs(5))).build().into();
        agent.get(&url).call().unwrap().body_mut().read_to_string().unwrap()
    }).await.unwrap()
}

/// Samples this process's sockets until stopped; returns every distinct (local, peer) address pair seen, or `None` where `lsof` is absent.
struct SocketSampler {
    stop: Arc<std::sync::atomic::AtomicBool>,
    handle: std::thread::JoinHandle<Option<std::collections::BTreeSet<(String, String)>>>,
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
                        if let Some((local, peer)) = name.split_once("->") {
                            peers.insert((local.to_string(), peer.to_string()));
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
    fn finish(self) -> Option<std::collections::BTreeSet<(String, String)>> {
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

/// Set for the copy of this test binary that runs only this test, so every socket the sampler sees is the flow's own.
const ALONE: &str = "MINI_TEST_PRIVATE_CATALOG_ALONE";

#[test]
fn a_clean_client_discovers_installs_and_upgrades_through_the_private_portal_alone() {
    if std::env::var_os(ALONE).is_some() {
        return tokio::runtime::Builder::new_multi_thread().worker_threads(4).enable_all().build().unwrap().block_on(discovers_installs_and_upgrades());
    }
    let name = concat!(module_path!(), "::a_clean_client_discovers_installs_and_upgrades_through_the_private_portal_alone");
    let name = name.split_once("::").unwrap().1; // the test harness leaves the crate's name out
    let out = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", name, "--nocapture"]).env(ALONE, "1").output().unwrap();
    let said = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success() && said.contains("1 passed"), "{said}");
    eprintln!("{said}");
}

async fn discovers_installs_and_upgrades() {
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
    let host = HostBuilder::new(dir.path().join("host")).memory_keystore().capabilities(mini_host::default_capabilities()).port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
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

    let installed = || async { call("GET", format!("{}/api/v1/apps/{APP}", host.url()), Some(shell.clone()), None).await.1 };
    let update = || async {
        call("POST", format!("{}/api/v1/apps/{APP}/update", host.url()), Some(shell.clone()), Some(json!({"version": "1.1.0"}))).await
    };
    assert_eq!(load_ui(&host.url(), "1.0.0").await, "<p>notes 1.0.0</p>");

    // A stale signed export cannot advertise its newer app version at the previous bundle version.
    let stale = bundle(&key, 1, "1.1.0");
    let refused = import(&portal, stale.path(), &key).await;
    assert_eq!(refused.outcome, Outcome::Superseded);
    let (st, status) = call("GET", format!("{portal_url}/catalog/bundle"), Some(tok.clone()), None).await;
    assert_eq!(st, 200, "{status}");
    assert_eq!(status["highestBundleVersion"], 1, "{status}");
    assert_eq!(status["lastImport"], serde_json::to_value(refused).unwrap(), "{status}");
    assert_eq!(status["origins"][format!("{APP}@1.0.0")]["source"], "acme export");
    assert!(status["origins"][format!("{APP}@1.1.0")].is_null(), "{status}");
    let (st, result) = update().await;
    assert_eq!(st, 409, "{result}");
    assert_eq!(result["error"]["detail"]["reason"], "no_update", "{result}");
    assert_eq!(installed().await, app);
    assert_eq!(load_ui(&host.url(), "1.0.0").await, "<p>notes 1.0.0</p>");

    // Upgrade: a newer signed bundle, the host sees the update and applies it.
    let b2 = bundle(&key, 2, "1.1.0");
    assert_eq!(import(&portal, b2.path(), &key).await.outcome, Outcome::Valid);
    let (_, ups) = call("GET", format!("{}/api/v1/updates?context=current", host.url()), Some(shell.clone()), None).await;
    assert!(ups["updates"].as_array().unwrap().iter().any(|u| u["appId"] == APP), "{ups}");
    // Simulate a temporarily unavailable download in this disposable Portal. It still offers the
    // exact signed release; the host must keep its working version until that package is available.
    let digest = hex::encode(Sha256::digest(package("1.1.0")));
    let blob = portal.state().blobs.join(digest);
    let withheld_blob = dir.path().join("temporarily-unavailable.minipkg");
    std::fs::rename(&blob, &withheld_blob).unwrap();
    let (st, failure) = update().await;
    assert_eq!(st, 500, "{failure}");
    assert_eq!(failure["error"]["detail"]["portalStatus"], 500, "{failure}");
    assert_eq!(installed().await, app);
    assert_eq!(load_ui(&host.url(), "1.0.0").await, "<p>notes 1.0.0</p>");

    // The operator restores the same verified bytes. Retrying the same update now succeeds.
    std::fs::rename(&withheld_blob, &blob).unwrap();
    let (st, changed_offer) = call("POST", format!("{}/api/v1/apps/{APP}/update", host.url()), Some(shell.clone()), Some(json!({
        "version": "1.1.0", "expectedSource": format!("portal:{acct_id}"), "expectedSha256": "f".repeat(64)
    }))).await;
    assert_eq!(st, 409, "{changed_offer}");
    assert_eq!(changed_offer["error"]["detail"]["reason"], "update_offer_changed");
    assert_eq!(installed().await, app);
    assert_eq!(load_ui(&host.url(), "1.0.0").await, "<p>notes 1.0.0</p>");
    let (st, wrong_origin) = call("POST", format!("{}/api/v1/apps/{APP}/update", host.url()), Some(shell.clone()), Some(json!({
        "version": "1.1.0", "expectedSource": "portal:earlier-offer", "expectedSha256": hex::encode(Sha256::digest(package("1.1.0")))
    }))).await;
    assert_eq!(st, 409, "{wrong_origin}");
    assert_eq!(wrong_origin["error"]["detail"]["reason"], "update_offer_changed");
    assert_eq!(installed().await, app);
    let (st, up) = call("POST", format!("{}/api/v1/apps/{APP}/update", host.url()), Some(shell.clone()), Some(json!({
        "version": "1.1.0", "expectedSource": format!("portal:{acct_id}"), "expectedSha256": hex::encode(Sha256::digest(package("1.1.0")))
    }))).await;
    assert_eq!(st, 200, "{up}");
    if up["status"] == "review" {
        let caps: Vec<Value> = up["review"]["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        call("POST", format!("{}/api/v1/apps/install/confirm", host.url()), Some(shell.clone()), Some(json!({"reviewId": up["review"]["id"], "grants": caps}))).await;
    }
    let (_, app) = call("GET", format!("{}/api/v1/apps/{APP}", host.url()), Some(shell.clone()), None).await;
    assert_eq!(app["version"], "1.1.0", "{app}");

    assert_eq!(app["source"], format!("portal:{acct_id}"), "{app}");
    assert_eq!(load_ui(&host.url(), "1.1.0").await, "<p>notes 1.1.0</p>");

    let (st, token) = call("POST", format!("{}/api/v1/apps/{APP}/token", host.url()), Some(shell.clone()), Some(json!({}))).await;
    assert_eq!(st, 200, "{token}");
    let token = token["token"].as_str().unwrap().to_owned();
    let kv = |op: &str, body: Value| call("POST", format!("{}/api/v1/cap/storage.kv/{op}", host.url()), Some(token.clone()), Some(body));
    let (st, draft) = kv("set", json!({"key":"draft","value":"Keep this private draft"})).await;
    assert_eq!(st, 200, "{draft}");
    let grants = || call("GET", format!("{}/api/v1/grants?app={APP}", host.url()), Some(shell.clone()), None);
    let before_grants = grants().await;
    assert_eq!(before_grants.0, 200);
    let before_review = installed().await;
    let review = |version: &str| call("POST", format!("{}/api/v1/apps/{APP}/update", host.url()), Some(shell.clone()), Some(json!({
        "version": version, "expectedSource": format!("portal:{acct_id}"), "expectedSha256": hex::encode(Sha256::digest(package(version)))
    })));
    let confirm = |id: Value| call("POST", format!("{}/api/v1/apps/install/confirm", host.url()), Some(shell.clone()),
        Some(json!({"reviewId":id,"grants":["storage.kv","shell.views"]})));
    let offered = bundle(&key, 3, "1.2.0");
    assert_eq!(import(&portal, offered.path(), &key).await.outcome, Outcome::Valid);
    let (st, pending) = review("1.2.0").await;
    assert_eq!(st, 200, "{pending}");
    assert_eq!(pending["status"], "review", "{pending}");
    let listing = portal.state().store.read(|tx| Ok(tx.listings(None, None)?.into_iter()
        .find(|row| row.package_id == APP && row.version == "1.2.0").unwrap().id)).await.unwrap();
    let (st, withdrawn) = call("POST", format!("{portal_url}/listings/{listing}/withdraw"), Some(tok.clone()), Some(json!({}))).await;
    assert_eq!(st, 200, "{withdrawn}");
    let (st, refused) = confirm(pending["review"]["id"].clone()).await;
    assert_eq!(st, 409, "{refused}");
    assert_eq!(refused["error"]["detail"]["reason"], "update_review_offer_changed");
    assert_eq!(installed().await, before_review);
    assert_eq!(grants().await, before_grants);
    assert_eq!(kv("get", json!({"key":"draft"})).await.1["value"], "Keep this private draft");
    assert_eq!(confirm(pending["review"]["id"].clone()).await.0, 404, "stale confirmation cannot be repeated");

    let replacement = bundle(&key, 4, "1.3.0");
    assert_eq!(import(&portal, replacement.path(), &key).await.outcome, Outcome::Valid);
    let (st, fresh) = review("1.3.0").await;
    assert_eq!(st, 200, "{fresh}");
    assert_eq!(fresh["status"], "review", "{fresh}");
    assert_eq!(installed().await, before_review);
    let (st, upgraded) = confirm(fresh["review"]["id"].clone()).await;
    assert_eq!(st, 200, "{upgraded}");
    assert_eq!(installed().await["version"], "1.3.0");
    let (st, resumed) = call("POST", format!("{}/api/v1/apps/{APP}/token", host.url()), Some(shell.clone()), Some(json!({}))).await;
    assert_eq!(st, 200, "{resumed}");
    let (st, newer_draft) = call("POST", format!("{}/api/v1/cap/storage.kv/get", host.url()),
        Some(resumed["token"].as_str().unwrap().to_owned()), Some(json!({"key":"draft"}))).await;
    assert_eq!(st, 200, "{newer_draft}");
    assert_eq!(newer_draft["value"], "Keep this private draft");

    // Observed traffic: the host reached the portal, through the one relay address, and nothing else is reachable from here.
    let n = connections.load(Ordering::SeqCst);
    assert!(n > 0, "the client really went through the relay");
    eprintln!("observed: {n} connection(s) from the host through the relay to the private portal at {portal_addr}");

    // Observed traffic, part two: every socket peer of this process during the whole flow.
    match sampler.finish() {
        None => eprintln!("observed sockets: SKIPPED, lsof is not available here"),
        Some(peers) => {
            // Other tests of this binary share the process, and some reach this machine by its network address. Such a socket has the
            // same address at both ends, so it never leaves the machine either.
            let host_of = |addr: &str| addr.rsplit_once(':').map_or_else(|| addr.to_string(), |(host, _)| host.to_string());
            let off_machine: Vec<&String> = peers.iter()
                .filter(|(local, peer)| !matches!(host_of(peer).as_str(), "127.0.0.1" | "[::1]") && host_of(local) != host_of(peer))
                .map(|(_, peer)| peer)
                .collect();
            eprintln!("observed sockets: {} distinct pair(s): {:?}", peers.len(), peers);
            assert!(!peers.is_empty(), "the sampler saw no socket at all, so it is not observing anything");
            assert!(off_machine.is_empty(), "the host tried an address off this machine: {off_machine:?}");
        }
    }
}

#[cfg(unix)]
mod cold_reopen {
    use super::*;
    use std::path::Path;
    use std::process::{Child, Command, Stdio};
    use std::time::Instant;

    struct Host(Child);
    impl Drop for Host {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    impl Host {
        async fn open(profile: &Path) -> (Self, mini_host::RuntimeInfo) {
            let mut host = Self(Command::new(env!("CARGO_BIN_EXE_mini"))
                .args(["serve", "--port", "0", "--profile"]).arg(profile)
                .env_clear().env("PATH", "/usr/bin:/bin").env("HOME", profile)
                .env("MINI_HOME", profile).env("MINI_KEYSTORE", "keyfile").env("MINI_SHELL_ENV", "0")
                .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
                .spawn().unwrap());
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                if let Ok(runtime) = mini_host::read_runtime(profile) {
                    if runtime.pid == host.0.id() && runtime.port > 0 {
                        return (host, runtime);
                    }
                }
                assert!(host.0.try_wait().unwrap().is_none(), "Mini exited before readiness");
                assert!(Instant::now() < deadline, "Mini did not become ready");
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }

        async fn stop(mut self) {
            assert!(Command::new("/bin/kill").args(["-TERM", &self.0.id().to_string()]).status().unwrap().success());
            let deadline = Instant::now() + Duration::from_secs(7);
            loop {
                if let Some(status) = self.0.try_wait().unwrap() {
                    assert!(status.success(), "Mini did not quit normally: {status}");
                    break;
                }
                assert!(Instant::now() < deadline, "Mini did not stop");
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }
    }

    async fn request(runtime: &mini_host::RuntimeInfo, method: &'static str, path: &str, body: Option<Value>) -> (u16, Value) {
        call(method, format!("http://127.0.0.1:{}/api/v1{path}", runtime.port), Some(runtime.shell_token.clone()), body).await
    }

    async fn draft(runtime: &mini_host::RuntimeInfo, operation: &str, body: Value) -> Value {
        let (status, token) = request(runtime, "POST", &format!("/apps/{APP}/token"), Some(json!({}))).await;
        assert_eq!(status, 200, "the installed app can get a local token");
        let (status, result) = call("POST", format!("http://127.0.0.1:{}/api/v1/cap/storage.kv/{operation}", runtime.port), Some(token["token"].as_str().unwrap().into()), Some(body)).await;
        assert_eq!(status, 200, "{result}");
        result
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn an_installed_private_app_reopens_with_its_draft_while_portal_is_stopped() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("host");
        let config = |listen| PortalConfig {
            data_dir: dir.path().join("portal"), listen, public_url: None, seed_demo: false,
            closed: Some(false), seed_packages: vec![], federation: None,
            federation_insecure_local: None, shared_bots: None,
        };
        let portal = serve_portal(config("127.0.0.1:0".parse().unwrap())).await.unwrap();
        let addr = portal.addr();
        let origin = format!("http://{addr}");
        let portal_api = portal.api_url();
        let code = portal.state().store.write(|tx| mini_portal::setup_code::issue(tx)).await.unwrap();
        let (status, operator) = call("POST", format!("{portal_api}/auth/register"), None, Some(json!({"email": "ops@acme.test", "name": "Ops", "password": "correct horse", "setupCode": code}))).await;
        assert_eq!(status, 200);
        let token = operator["token"].as_str().unwrap().to_string();
        let (status, org) = call("POST", format!("{portal_api}/orgs"), Some(token.clone()), Some(json!({"name": "Acme", "slug": "acme"}))).await;
        assert_eq!(status, 200, "{org}");
        let org = org["org"]["id"].as_str().unwrap();
        let (status, ws) = call("POST", format!("{portal_api}/orgs/{org}/workspaces"), Some(token), Some(json!({"name": "Eng"}))).await;
        assert_eq!(status, 200, "{ws}");
        let ws = ws["workspace"]["id"].as_str().unwrap();

        let key = SigningKey::from_bytes(&[7; 32]);
        let b1 = bundle(&key, 1, "1.0.0");
        assert_eq!(import(&portal, b1.path(), &key).await.outcome, Outcome::Valid);
        let (host, online) = Host::open(&profile).await;
        let (status, account) = request(&online, "POST", "/accounts", Some(json!({"portalUrl": origin, "email": "ops@acme.test", "password": "correct horse"}))).await;
        assert_eq!(status, 200, "connect the disposable profile");
        let id = account["id"].as_str().unwrap();
        let workspace = format!("{id}/{ws}");
        assert_eq!(request(&online, "PUT", "/contexts/active", Some(json!({"account": id, "org": org, "workspace": workspace}))).await.0, 200);
        let (status, result) = request(&online, "POST", "/apps/install", Some(json!({"source": {"kind": "catalog", "from": id, "packageId": APP, "version": "1.0.0"}}))).await;
        assert_eq!(status, 200, "{result}");
        if result["status"] == "review" {
            let (status, confirmed) = request(&online, "POST", "/apps/install/confirm", Some(json!({"reviewId": result["review"]["id"], "grants": ["storage.kv"]}))).await;
            assert_eq!(status, 200, "{confirmed}");
            assert_eq!(confirmed["status"], "installed");
        } else { assert_eq!(result["status"], "installed"); }
        let app_path = format!("/apps/{APP}");
        let marker = "Retain this local draft while the catalog is offline";
        draft(&online, "set", json!({"key": "draft", "value": marker})).await;
        let (status, installed) = request(&online, "GET", &app_path, None).await;
        assert_eq!(status, 200, "{installed}");
        assert_eq!(installed["version"], "1.0.0");
        assert_eq!(installed["source"], format!("portal:{id}"));

        let b2 = bundle(&key, 2, "1.1.0");
        assert_eq!(import(&portal, b2.path(), &key).await.outcome, Outcome::Valid);
        let (_, list) = request(&online, "GET", "/updates?context=current", None).await;
        assert!(list["updates"].as_array().unwrap().iter().any(|it| it["appId"] == APP), "{list}");
        host.stop().await;
        tokio::time::timeout(Duration::from_secs(5), portal.shutdown()).await.unwrap();
        assert!(tokio::net::TcpStream::connect(addr).await.is_err(), "Portal listener is down");

        let (host, reopened) = Host::open(&profile).await;
        assert_ne!(online.pid, reopened.pid);
        // The uninstall review is local to one Host session (apps.rs, uninstall_review), so a new
        // process issues a new one. Everything else about the installed app is unchanged.
        let (status, after_reopen) = request(&reopened, "GET", &app_path, None).await;
        assert_eq!(status, 200, "{after_reopen}");
        assert!(installed["uninstallReview"]["keep"].is_string(), "{installed}");
        assert!(after_reopen["uninstallReview"]["keep"].is_string(), "{after_reopen}");
        assert_ne!(after_reopen["uninstallReview"], installed["uninstallReview"], "a review from the stopped Host must not carry over");
        let without_review = |app: &Value| { let mut app = app.clone(); app.as_object_mut().unwrap().remove("uninstallReview"); app };
        assert_eq!(without_review(&after_reopen), without_review(&installed));
        assert_eq!(load_ui(&format!("http://127.0.0.1:{}", reopened.port), "1.0.0").await, "<p>notes 1.0.0</p>");
        let kv = draft(&reopened, "getGuarded", json!({"key": "draft", "expectedWorkspace": workspace})).await;
        assert_eq!(kv["value"], marker, "{kv}");
        let catalog_path = "/catalog?context=current&includeStatus=1";
        let (status, offline_catalog) = request(&reopened, "GET", catalog_path, None).await;
        assert_eq!(status, 200);
        assert_eq!(offline_catalog["uncheckedUpdates"], json!([{"id": APP, "name": "Private notes"}]));
        let (_, legacy) = request(&reopened, "GET", "/catalog?context=current", None).await;
        assert!(legacy.is_array(), "the existing catalog response remains an array");
        let update_path = format!("/apps/{APP}/update");
        let (status, unavailable) = request(&reopened, "POST", &update_path, Some(json!({"version": "1.1.0"}))).await;
        assert_eq!(status, 502, "{unavailable}");
        assert_eq!(unavailable["error"]["detail"]["reason"], "portal_catalog_unavailable");
        assert_eq!(request(&reopened, "GET", &app_path, None).await, (200, after_reopen.clone()), "a refused update leaves the app, and its review, as they were");

        let portal = serve_portal(config(addr)).await.unwrap();
        let (status, online_catalog) = request(&reopened, "GET", catalog_path, None).await;
        assert_eq!(status, 200);
        assert_eq!(online_catalog["uncheckedUpdates"], json!([]));
        assert!(online_catalog["entries"].as_array().unwrap().iter().any(|it| it["packageId"] == APP && it["updateAvailable"] == true));
        if let Some(path) = std::env::var_os("MINI_P48_LIBRARY_FIXTURE") {
            let select = |catalog: Value| json!({
                "entries": catalog["entries"].as_array().unwrap().iter().filter(|it| it["packageId"] == APP).collect::<Vec<_>>(),
                "uncheckedUpdates": catalog["uncheckedUpdates"],
            });
            std::fs::write(path, serde_json::to_vec(&json!({"offline": select(offline_catalog), "online": select(online_catalog)})).unwrap()).unwrap();
        }

        let (status, result) = request(&reopened, "POST", &update_path, Some(json!({"version": "1.1.0"}))).await;
        assert_eq!(status, 200, "{result}");
        assert_eq!(result["app"]["version"], "1.1.0", "{result}");
        assert_eq!(result["app"]["source"], installed["source"], "{result}");
        assert_eq!(load_ui(&format!("http://127.0.0.1:{}", reopened.port), "1.1.0").await, "<p>notes 1.1.0</p>");
        let kv = draft(&reopened, "getGuarded", json!({"key": "draft", "expectedWorkspace": workspace})).await;
        assert_eq!(kv["value"], marker, "{kv}");
        host.stop().await;
        tokio::time::timeout(Duration::from_secs(5), portal.shutdown()).await.unwrap();
    }
}
