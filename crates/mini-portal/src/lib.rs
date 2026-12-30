//! Mini Portal server (`mini portal`): users, orgs, workspaces, projects, roles, invites, packages,
//! listings, approvals, templates, policies, devices and audit. See docs/PORTAL_API.md.
//!
//! ```no_run
//! # async fn run() -> anyhow::Result<()> {
//! let portal = mini_portal::serve(mini_portal::PortalConfig {
//!     data_dir: "/tmp/portal".into(),
//!     listen: "127.0.0.1:7420".parse()?,
//!     public_url: None,
//!     seed_demo: true,
//!     closed: None,
//!     seed_packages: vec![],
//!     federation: None,
//!     federation_insecure_local: None,
//!     shared_bots: None,
//! }).await?;
//! println!("portal on {}", portal.url());
//! portal.wait().await;
//! # Ok(()) }
//! ```

#[cfg(test)]
extern crate self as mini_portal;
#[cfg(test)]
mod collaboration_tests;
#[cfg(test)]
mod perf_bench;
#[cfg(test)]
mod stream_load;

pub mod app_servers;
pub mod appconfig;
pub mod boardcfg;
pub mod boardtpl;
pub mod catalog_bundle;
pub mod compute_pool;
pub mod crypto;
pub mod events;
pub mod health;
pub mod federation;
pub mod gateway_proxy;
mod guest_view;
mod give_back; // memory the portal has freed goes back to the system (Linux)
pub mod http;
pub mod joint_run;
pub mod knowledge;
pub mod mentions;
pub mod message_due;
pub mod model;
mod packed;
mod people_beats; // who is here, told at once to whoever comes in
pub mod perm;
pub mod policy_preview;
pub mod ratelimit;
pub mod redact;
pub mod recovery;
pub mod release_decision;
pub mod release_decision_http;
pub mod relay;
mod data_folder;
mod invite_page;
pub mod review_page;
pub mod scale;
pub mod scan;
pub mod seed;
pub mod service;
pub mod settings;
pub mod setup_code;
mod setup_page;
pub mod store;
pub mod sweep;
pub mod tasks;
mod team_widgets; // custom widgets in the Dashboard's team layout

pub use http::{router, PortalState};
pub use mini_contract;
pub use seed::{DemoAccount, DemoCredentials};

use anyhow::Context;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use store::{sqlite::SqliteBackend, Store};
use tokio::sync::watch;

#[derive(Debug, Clone)]
pub struct PortalConfig {
    pub data_dir: PathBuf,
    pub listen: SocketAddr,
    pub public_url: Option<String>,
    pub seed_demo: bool,
    /// `Some(true)` closes registration (`--closed`), `Some(false)` opens it; `None` follows `MINI_PORTAL_CLOSED`.
    /// A value here wins over the environment.
    pub closed: Option<bool>,
    /// `.minipkg` bytes published to the public catalog when seeding.
    pub seed_packages: Vec<Vec<u8>>,
    /// Mail and direct messages between orgs and portals (`--federation`); `None` follows `MINI_PORTAL_FEDERATION`. Off by
    /// default, also between two orgs of this portal.
    pub federation: Option<bool>,
    /// Plain HTTP and local addresses for peers (`--federation-insecure-local`), for tests on one machine; `None` follows
    /// `MINI_PORTAL_FEDERATION_INSECURE_LOCAL`.
    pub federation_insecure_local: Option<bool>,
    /// The portal's default for whether colleagues see and assign each other's bots, for every org that has not chosen
    /// (`service::bots::shared`); `None` follows `MINI_PORTAL_SHARED_BOTS` (`1` or `true`: shared). Off by default.
    pub shared_bots: Option<bool>,
}

/// A running portal. Dropping it stops the server; prefer [`RunningPortal::shutdown`] for a graceful stop.
pub struct RunningPortal {
    addr: SocketAddr,
    url: String,
    demo: Option<DemoCredentials>,
    state: PortalState,
    stop: watch::Sender<bool>,
    server: tokio::task::JoinHandle<()>,
}

impl RunningPortal {
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }
    /// Base URL including `/portal/v1`, e.g. `http://127.0.0.1:7420/portal/v1`.
    pub fn api_url(&self) -> String {
        format!("{}/portal/v1", self.url)
    }
    /// Server root URL (the `public_url` when configured).
    pub fn url(&self) -> &str {
        &self.url
    }
    /// Demo credentials when started with `seed_demo`.
    pub fn demo(&self) -> Option<&DemoCredentials> {
        self.demo.as_ref()
    }
    pub fn state(&self) -> &PortalState {
        &self.state
    }
    /// Graceful shutdown: stop accepting, end event streams, finish in-flight requests.
    pub async fn shutdown(self) {
        self.state.events().shutdown();
        let _ = self.stop.send(true);
        let _ = self.server.await;
        self.state.app_servers().stop_all().await;
    }
    /// Runs until the server stops (Ctrl-C handling is up to the caller).
    pub async fn wait(self) {
        let _ = self.server.await;
    }
}

/// The desktop invite parser derives an origin, not an API subpath. Keep the configured public
/// address for its other uses, but only advertise links that the desktop can consume.
fn invite_public_origin(url: &str) -> Option<&str> {
    let origin = url.trim_end_matches('/');
    // The HTTP URI parser can discard a fragment. Check the original spelling too.
    if origin.contains(['@', '?', '#']) {
        return None;
    }
    let uri = origin.parse::<ureq::http::Uri>().ok()?;
    if !matches!(uri.scheme_str(), Some("https" | "http")) || uri.path() != "/" {
        return None;
    }
    let authority = uri.authority()?;
    let host = authority.host();
    let remainder = authority.as_str().strip_prefix(host)?;
    // A malformed port must not be mistaken for an omitted port.
    if host.is_empty() || (!remainder.is_empty() && (authority.port_u16().is_none() || authority.port_u16() == Some(0))) {
        return None;
    }
    Some(origin)
}

#[cfg(test)]
#[test]
fn invite_links_need_an_http_origin() {
    for valid in ["https://portal.example.test", "https://portal.example.test:8443/", "http://127.0.0.1:7420", "http://[::1]:7420/"] {
        assert_eq!(invite_public_origin(valid), Some(valid.trim_end_matches('/')), "{valid}");
    }
    for invalid in [
        "https://portal.example.test/team/", "https://portal.example.test/?", "https://portal.example.test/#",
        "https://user@portal.example.test", "portal.example.test", "ftp://portal.example.test", "https://",
        "https://portal.example.test:no", "https://portal.example.test:65536", "https://portal.example.test:0",
    ] {
        assert_eq!(invite_public_origin(invalid), None, "{invalid}");
    }
}

/// Opens the store and blob dir under `data_dir`.
pub fn open_state(data_dir: &std::path::Path, public_url: Option<String>, closed: Option<bool>) -> anyhow::Result<PortalState> {
    data_folder::prepare(data_dir).with_context(|| format!("cannot create {}", data_dir.display()))?;
    let blobs = data_dir.join("blobs");
    std::fs::create_dir_all(&blobs).with_context(|| format!("cannot create {}", blobs.display()))?;
    let readers = std::env::var("MINI_PORTAL_DB_READERS")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or_else(|| {
            #[cfg(debug_assertions)]
            if crate::http::fast_test_mode() {
                return 2;
            }
            std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(8)
                .clamp(8, 32)
        });
    let backend = SqliteBackend::open(&data_dir.join("portal.db"), readers).map_err(|e| anyhow::anyhow!(e.message))?;
    let closed = closed.unwrap_or_else(closed_by_environment);
    let public_url = public_url.map(|u| u.trim_end_matches('/').to_string()).filter(|u| !u.is_empty());
    Ok(PortalState::new(Store::with_readers(Arc::new(backend), readers), blobs, public_url, !closed))
}

/// Whether the environment says who may sign up (`MINI_PORTAL_CLOSED`), as `--closed` does.
fn closed_by_environment() -> bool {
    matches!(std::env::var("MINI_PORTAL_CLOSED").as_deref(), Ok("1") | Ok("true"))
}

pub async fn serve(cfg: PortalConfig) -> anyhow::Result<RunningPortal> {
    let data_dir = cfg.data_dir.clone();
    let public_url = cfg.public_url.clone();
    let closed = cfg.closed;
    let state = tokio::task::spawn_blocking(move || open_state(&data_dir, public_url, closed)).await??;
    settings::load(&state, closed.is_some() || closed_by_environment()).await.map_err(|e| anyhow::anyhow!("portal settings: {}", e.message))?;

    let demo = if cfg.seed_demo {
        let creds = seed::seed(&state, &cfg.seed_packages).await.map_err(|e| anyhow::anyhow!("seed failed: {}", e.message))?;
        println!("{creds}");
        Some(creds)
    } else {
        None
    };

    // From the flag or the environment alike: insecure-local federation is for one machine, so only on loopback.
    let fed = federation::Config::from_env(cfg.federation, cfg.federation_insecure_local);
    if fed.enabled && fed.insecure_local && !cfg.listen.ip().is_loopback() {
        anyhow::bail!(
            "--federation-insecure-local accepts peers over plain HTTP and on private addresses; it is for tests on one \
             machine and needs a loopback --listen address (127.0.0.1 or ::1), not {}",
            cfg.listen
        );
    }
    let listener = {
        let bind_listen = |backlog: u32| -> std::io::Result<tokio::net::TcpListener> {
            let sock = if cfg.listen.is_ipv4() {
                tokio::net::TcpSocket::new_v4()?
            } else {
                tokio::net::TcpSocket::new_v6()?
            };
            let _ = sock.set_reuseaddr(true);
            let _ = sock.set_nodelay(true);
            sock.bind(cfg.listen)?;
            sock.listen(backlog)
        };
        // Large listen backlog absorbs 100k-client reconnect bursts without SYN drops.
        bind_listen(65_535)
            .or_else(|_| bind_listen(4096))
            .with_context(|| format!("cannot listen on {}", cfg.listen))?
    };
    let addr = listener.local_addr()?;
    if state.public_url().as_deref().is_some_and(|url| invite_public_origin(url).is_none()) {
        tracing::warn!("Invite links are disabled: set --public-url to the Portal's dedicated HTTPS origin, with no path, query or fragment. Invite codes remain available.");
    }
    let url = state.public_url().unwrap_or_else(|| format!("http://{addr}"));
    if fed.enabled {
        start_federation(&state, &cfg.data_dir, &fed, &url, state.public_url().is_some())?;
    }
    state.federation().set_config(fed);
    let shared_bots = cfg.shared_bots.unwrap_or_else(|| matches!(std::env::var("MINI_PORTAL_SHARED_BOTS").as_deref(), Ok("1") | Ok("true")));
    state.set_shared_bots_default(shared_bots).await.map_err(|e| anyhow::anyhow!("bot sharing: {}", e.message))?;
    // Prompt 39: linked external reviews read from a local provider simulator only, never a live service.
    if let Ok(url) = std::env::var("MINI_PORTAL_REVIEW_SIMULATOR") {
        match service::external_review::HttpSimulator::new(&url) {
            Some(sim) => state.set_review_provider(Some(Arc::new(sim))),
            None => anyhow::bail!("MINI_PORTAL_REVIEW_SIMULATOR must be a loopback http(s) URL (localhost, 127.0.0.1 or ::1), not {url}"),
        }
    }
    // Apps' own servers for a whole team run on this machine only when whoever runs it says so.
    if matches!(std::env::var("MINI_PORTAL_APP_SERVERS").as_deref(), Ok("1") | Ok("true")) {
        state.app_servers().turn_on(&cfg.data_dir, app_servers::Limits::default())?;
    }
    // No operator yet: the first account needs a one-time code, shown here and nowhere else.
    if let Some(code) = setup_code::issue_if_needed(&state.store).await.map_err(|e| anyhow::anyhow!("setup code: {}", e.message))? {
        // Listening on every address (a container) is no address to open; this machine's own is.
        let link = if state.public_url().is_none() && addr.ip().is_unspecified() { format!("http://127.0.0.1:{}", addr.port()) } else { url.clone() };
        println!("{}", setup_code::banner(&code, Some(&link)));
        tracing::info!("no operator yet: a setup code was printed to the console");
    }
    let (stop, mut stop_rx) = watch::channel(false);

    // Knowledge repositories: re-read every connected one each few minutes. A portal with none starts no timer; the
    // first `PUT .../knowledge/repo` starts it, through the stop signal handed over here.
    let jobs = state.inner.knowledge.clone();
    jobs.set_stop(stop.subscribe());
    let connected = state.store.read(|tx| tx.kn_connected_orgs()).await.map_err(|e| anyhow::anyhow!("knowledge repositories: {}", e.message))?;
    if !connected.is_empty() {
        jobs.ensure_timer(state.store.clone(), stop.subscribe(), Duration::from_secs(knowledge::FETCH_INTERVAL_SECS));
    }

    // offboarding, expired snapshots, lapsed compute leases, held reports and blocked decisions: see `sweep`
    tokio::spawn(sweep::run(state.store.clone(), state.inner.relay.clone(), stop.subscribe()));
    // messages people asked to send later, and reminders of the ones they saved
    tokio::spawn(message_due::run(state.clone(), stop.subscribe()));

    tokio::spawn(federation::outbox::run(state.clone(), stop.subscribe()));

    let app = router(state.clone());
    let hub = state.events().clone();
    let server = tokio::spawn(async move {
        let shutdown = async move {
            while !*stop_rx.borrow() {
                if stop_rx.changed().await.is_err() {
                    break;
                }
            }
            // open event streams never end on their own: close them so the graceful stop can finish
            hub.shutdown();
        };
        let app = app.into_make_service_with_connect_info::<SocketAddr>();
        if let Err(e) = axum::serve(listener, app).with_graceful_shutdown(shutdown).await {
            tracing::error!(error = %e, "portal server stopped");
        }
    });
    tracing::info!(%addr, "portal listening");
    Ok(RunningPortal { addr, url, demo, state, stop, server })
}

/// This portal's identity for other portals: its key (made on first start) and its host, from the public URL (or, with
/// insecure-local and no public URL, the address it listens on). Without an HTTPS public URL it still exchanges mail
/// between its own orgs.
fn start_federation(state: &PortalState, data_dir: &std::path::Path, fed: &federation::Config, url: &str, public: bool) -> anyhow::Result<()> {
    if fed.insecure_local {
        tracing::warn!("federation: --federation-insecure-local accepts plain HTTP and local addresses; use it for tests only");
        eprintln!("{}", INSECURE_LOCAL_BANNER);
    }
    if !public && !fed.insecure_local {
        tracing::warn!("federation: no --public-url, so only this portal's own orgs exchange mail");
        return Ok(());
    }
    match federation::Identity::from_url(url, fed.insecure_local) {
        Ok(id) => {
            let keys = federation::keys::load_or_create(data_dir, mini_contract::now_ms())?;
            tracing::info!(host = %id.host, key = %keys.current_id, "federation on");
            state.federation().set_keys(keys);
            state.federation().set_identity(Some(id));
        }
        Err(e) => tracing::warn!(error = %e, "federation: only this portal's own orgs exchange mail"),
    }
    Ok(())
}

/// Printed at start with `--federation-insecure-local`, where whoever runs the portal sees it, not only in the log.
const INSECURE_LOCAL_BANNER: &str = "
  WARNING: --federation-insecure-local is on.
  This portal exchanges mail with peers over plain HTTP and on private or loopback addresses, which lets anything on
  this machine pose as another portal. It is for tests on one machine only: never run a real portal with it.
";

/// `mini portal federation-key --rotate`: a new signing key in `data_dir`; the old one stays published. Restart the portal.
pub fn rotate_federation_key(data_dir: &std::path::Path) -> anyhow::Result<String> {
    federation::keys::rotate(data_dir, mini_contract::now_ms())
}

/// `mini portal federation-key --revoke <id>`: key `id` is no longer published (a new one signs when it was the signing
/// key, whose id is returned). Restart the portal; peers stop accepting the key within the hour.
pub fn revoke_federation_key(data_dir: &std::path::Path, id: &str) -> anyhow::Result<Option<String>> {
    federation::keys::revoke(data_dir, id, mini_contract::now_ms())
}

/// Issue a local-password recovery credential after console operator verification.
pub fn issue_recovery_code(data_dir: &std::path::Path, email: &str) -> anyhow::Result<String> {
    if !data_dir.join("portal.db").exists() { anyhow::bail!("no portal data found"); }
    let state = open_state(data_dir, None, None)?;
    let email = email.to_owned();
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    rt.block_on(state.store.write(move |tx| recovery::issue(tx, &email))).map_err(|e| anyhow::anyhow!(e.message))
}

/// `mini portal setup-code --rotate`: opens the data directory locally, replaces the pending code and
/// returns the new one. Refuses when the portal already has an operator. Needs file access to the
/// database, which is what makes it "on the server only".
pub fn rotate_setup_code(data_dir: &std::path::Path) -> anyhow::Result<String> {
    if !data_dir.join("portal.db").exists() {
        anyhow::bail!("no portal data found in {}; start the portal once first, or pass --data", data_dir.display());
    }
    let state = open_state(data_dir, None, None)?;
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    rt.block_on(state.store.write(|tx| setup_code::issue(tx))).map_err(|e| anyhow::anyhow!(e.message))
}
