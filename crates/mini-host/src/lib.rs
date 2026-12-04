//! The Mini host. Owner: host-core agent. See docs/HOST_API.md and docs/CONTRACT.md.
//!
//! ```ignore
//! let running = HostBuilder::new(profile_dir).port(7410).capabilities(caps).build()?.serve().await?;
//! println!("listening on {}", running.addr);
//! running.wait().await?;
//! ```

pub use mini_contract;
pub use mini_store;
/// The sealing library, for tests and tools that bring their own keystore.
pub use mini_seal as seal;

mod api;
mod blob;
pub mod apps;
mod assets;
pub use assets::{LICENSE_TEXT, NOTICE_TEXT, THIRD_PARTY_JSON}; // for `mini --licenses`
pub mod auth;
pub mod background;
pub mod bgwork; // AK11: services and background tasks
pub mod botwork; // bot work: claim a bot's queued tasks and run them headless in the Agent
pub mod backends;
pub mod backup;
#[cfg(feature = "caps")]
mod caps_adapters;
pub mod caps;
pub mod events_allowlist; // AK11: the host events third-party code may listen to
pub mod delivery; // P3d: native notification delivery
pub mod dispatch;
mod dataapi;
pub mod engines;
pub mod env;
pub mod environments;
pub mod error;
mod grants; // per-app file grants: an app's files reach only its own frame
pub mod hygiene;
pub mod intents;
pub mod listing;
pub mod logfile;
mod logs_api;
pub mod mcp_client;
pub mod metrics;
mod acp_registration;
mod agent_autoreg; // detected agents and env keys become providers by themselves
pub mod agent_detect; // coding-agent CLIs installed here and whether they look signed in
mod acp_registry;
mod provider_login;
mod provider_quota;
mod acp_session; // ACP agents kept between the turns of a conversation
mod acp_turn;
mod claude_runtime;
mod codex_runtime;
mod pi_runtime;
pub mod model_discovery;
pub mod local_portal;
pub mod orgdata;
pub mod personscope;
pub mod policy;
pub mod portal;
pub mod portal_gateway; // the org model gateway summary cached per org, lent to `ModelCap` through `org_policy`
pub mod proactive; // AK18: proactive top-bar activities, the trigger engine
pub mod protect;
pub mod release;
pub mod relay;
pub mod remote;
pub mod retention;
pub mod schedule;
pub mod service;
pub mod shell_env; // PATH and API keys from the login shell, imported once at startup
pub mod sidebar;
pub mod skills;
pub mod state;
pub mod surfaces; // AK7: the person's surface picker, status data, surface tokens
pub mod sysread; // AK7b: `system.read`
pub mod updates;
pub mod usage; // AK10: local usage counters for widget suggestions
#[cfg(feature = "caps")]
mod vaultkeys;
pub mod widgetrt;
pub mod widgets;
mod ws;

pub use backends::{PtyApi, PtyAttachment, PtyFlow, PtyInput, VaultApi};
#[cfg(feature = "caps")]
pub use caps_adapters::default_capabilities;
/// The capabilities crate, for callers that need its types (e.g. `mini_host::caps_crate::pty::PtyManager`).
pub use mini_caps as caps_crate;

use axum::http::{header, HeaderValue, Method};
use mini_contract::{ActionGateway, Actor, Capability, HostEnv, WorkerExecutor};

/// Maps a bearer token to an external-agent actor (other token kinds → `None`). Same shape as `mini_mcp::http::AuthFn`.
pub type ExternalAuthFn = Arc<dyn Fn(&str) -> Option<Actor> + Send + Sync>;
/// Builds extra routes once the host exists (e.g. `|gw, auth| mini_mcp::http_router(gw, auth)` for `POST /mcp`).
pub type RoutesWith = Box<dyn FnOnce(Arc<dyn ActionGateway>, ExternalAuthFn) -> axum::Router + Send>;
use mini_store::{Store, TokenKind};
use serde_json::json;
use state::{HostState, S};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::AtomicU16;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, watch};
use tower_http::cors::{AllowOrigin, CorsLayer};

pub const DEFAULT_PORT: u16 = 7410;

pub struct HostBuilder {
    pub profile_dir: PathBuf,
    pub port: u16,
    pub dev: bool,
    pub role: String,
    pub capabilities: Vec<Arc<dyn Capability>>,
    pub worker: Option<Arc<dyn WorkerExecutor>>,
    /// The time limit of one workspace's data migration (Task 13); `None`: `apps::migrate::TIMEOUT`.
    pub migration_timeout: Option<std::time::Duration>,
    pub vault: Option<Arc<dyn VaultApi>>,
    pub pty: Option<Arc<dyn PtyApi>>,
    /// Extra routes merged into the router (e.g. `POST /mcp` from mini-mcp). Must not overlap.
    pub extra_routes: Option<axum::Router>,
    /// Like `extra_routes`, but built with the host's gateway and external-agent auth.
    pub routes_with: Option<RoutesWith>,
    /// Serve the shell from this folder instead of the embedded build (`MINI_DEV_UI`).
    pub ui_dir: Option<PathBuf>,
    /// Write `<profile>/runtime.json` (default true).
    pub write_runtime_file: bool,
    /// The keystore for the keyring; default is the OS one (or `MINI_KEYSTORE`).
    pub os_keystore: Option<Box<dyn mini_seal::OsKeyStore>>,
    pub model_discovery_targets: Vec<model_discovery::Runtime>,
    /// Register signed-in coding agents at startup and after unlock (default false; the `mini` binary turns it on).
    pub detect_agents: bool,
}

impl HostBuilder {
    pub fn new(profile_dir: impl Into<PathBuf>) -> Self {
        let ui_dir = std::env::var("MINI_DEV_UI").ok().filter(|v| !v.is_empty()).map(|v| {
            if v == "1" {
                #[cfg(debug_assertions)]
                let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/shell/dist");
                #[cfg(not(debug_assertions))]
                let path = "ui/shell/dist";
                PathBuf::from(path)
            } else {
                PathBuf::from(v)
            }
        });
        Self {
            profile_dir: profile_dir.into(),
            port: DEFAULT_PORT,
            dev: false,
            role: "server".into(),
            capabilities: Vec::new(),
            worker: None,
            migration_timeout: None,
            vault: None,
            pty: None,
            extra_routes: None,
            routes_with: None,
            ui_dir,
            write_runtime_file: true,
            os_keystore: None,
            model_discovery_targets: model_discovery::targets(),
            detect_agents: false,
        }
    }
    pub fn detect_agents(mut self, yes: bool) -> Self {
        self.detect_agents = yes;
        self
    }
    pub fn port(mut self, port: u16) -> Self {
        self.port = port;
        self
    }
    pub fn dev(mut self, dev: bool) -> Self {
        self.dev = dev;
        self
    }
    /// `desktop` or `server` (reported by `/status`).
    pub fn role(mut self, role: &str) -> Self {
        self.role = role.into();
        self
    }
    pub fn capabilities(mut self, caps: Vec<Arc<dyn Capability>>) -> Self {
        self.capabilities.extend(caps);
        self
    }
    pub fn capability(mut self, cap: Arc<dyn Capability>) -> Self {
        self.capabilities.push(cap);
        self
    }
    pub fn worker(mut self, worker: Arc<dyn WorkerExecutor>) -> Self {
        self.worker = Some(worker);
        self
    }
    /// Change how long one workspace's data migration may take (tests use a short limit).
    pub fn migration_timeout(mut self, limit: std::time::Duration) -> Self {
        self.migration_timeout = Some(limit);
        self
    }
    pub fn vault(mut self, vault: Arc<dyn VaultApi>) -> Self {
        self.vault = Some(vault);
        self
    }
    pub fn pty(mut self, pty: Arc<dyn PtyApi>) -> Self {
        self.pty = Some(pty);
        self
    }
    pub fn extra_routes(mut self, r: axum::Router) -> Self {
        self.extra_routes = Some(r);
        self
    }
    /// Late-bound routes, e.g. `.routes_with(|gw, auth| mini_mcp::http_router(gw, auth))`. Supplying
    /// any extra routes removes the built-in `/mcp` stub, so they may define `/mcp`.
    pub fn routes_with(mut self, f: impl FnOnce(Arc<dyn ActionGateway>, ExternalAuthFn) -> axum::Router + Send + 'static) -> Self {
        self.routes_with = Some(Box::new(f));
        self
    }
    pub fn ui_dir(mut self, dir: Option<PathBuf>) -> Self {
        self.ui_dir = dir;
        self
    }
    /// Use this keystore instead of the OS one (tests, embedders).
    pub fn os_keystore(mut self, k: impl mini_seal::OsKeyStore + 'static) -> Self {
        self.os_keystore = Some(Box::new(k));
        self
    }
    /// A keystore that lives in memory: nothing touches the real keychain, keys are lost at exit. For tests.
    pub fn memory_keystore(self) -> Self {
        self.os_keystore(mini_seal::osstore::MemoryKeyStore::new())
    }
    pub fn write_runtime_file(mut self, yes: bool) -> Self {
        self.write_runtime_file = yes;
        self
    }

    /// Claim and open the profile without binding a port yet.
    pub fn build(mut self) -> anyhow::Result<Host> {
        std::fs::create_dir_all(&self.profile_dir)?;
        restrict_dir(&self.profile_dir);
        let profile_lock = ProfileLock::acquire(&self.profile_dir)?;
        let store = Arc::new(Store::open_protected(&self.profile_dir.join("mini.db")).map_err(|e| anyhow::anyhow!(e.message))?);
        let keystore = self.os_keystore.take().unwrap_or_else(|| protect::keystore_from_env(&self.profile_dir.join("keys")));
        let keystore: Arc<dyn mini_seal::OsKeyStore> = Arc::from(keystore);
        // The desktop's remote environments: records only until one is opened (no port, no dial, no keystore read).
        let environments = (self.role == "desktop").then(|| environments::Manager::new(&self.profile_dir, keystore.clone()));
        let protection = Arc::new(protect::DataProtection::start(&store, &self.profile_dir, Box::new(relay::credentials::SharedStore(keystore.clone()))));
        protection.try_passphrase_file(&store);
        let relay = Arc::new(relay::Relay::new(&self.profile_dir, &store, keystore)?);
        #[cfg(feature = "caps")]
        {
            // The vault follows the keyring: locked when it is, opened (and a version 1 vault migrated) when it opens.
            vaultkeys::register(&protection, &self.profile_dir);
            if self.vault.is_none() {
                self.vault = caps_adapters::open_vault(&self.profile_dir);
            }
            if self.pty.is_none() {
                self.pty = Some(caps_adapters::pty());
            }
        }
        // Shell, CLI and app tokens are valid for one host run.
        for k in [TokenKind::Shell, TokenKind::Cli, TokenKind::App, TokenKind::AgentRun] {
            store.tokens_delete_kind(k).map_err(|e| anyhow::anyhow!(e.message))?;
        }
        store.tokens_delete_expired().map_err(|e| anyhow::anyhow!(e.message))?;
        let (events, _) = broadcast::channel(1024);
        // Each page has at most `FRAME_WINDOW` frames unacknowledged, so a few pages' worth is plenty; a small ring also
        // bounds the pictures a slow socket keeps alive.
        let (frames, _) = broadcast::channel(32);
        let (decided, _) = broadcast::channel(256);
        let mut caps: HashMap<String, Arc<dyn Capability>> = HashMap::new();
        for c in self.capabilities.drain(..) {
            caps.insert(c.id().to_string(), c);
        }
        // Person-wide storage for apps (`storage.person`, personscope.rs).
        let person_cap = Arc::new(personscope::PersonCap::default());
        caps.entry(personscope::CAPABILITY.to_string()).or_insert_with(|| person_cap.clone() as Arc<dyn Capability>);
        // The host's own scheduler provider (`schedule`), unless the caller brought one.
        let schedule_cap = Arc::new(schedule::ScheduleCap::default());
        caps.entry(schedule::CAPABILITY.to_string()).or_insert_with(|| schedule_cap.clone() as Arc<dyn Capability>);
        // Long-running helpers owned by apps (`host.service`, service.rs).
        let services = service::Services::new(&self.profile_dir);
        caps.entry(service::CAPABILITY.to_string()).or_insert_with(|| Arc::new(service::ServiceCap(services.clone())) as Arc<dyn Capability>);
        // Browser engines (§ 3.6): `host.webview` is served by the engine router, which keeps the
        // desktop's native provider (if any) as the built-in engine.
        let engines = engines::Engines::new(&self.profile_dir, caps.remove("host.webview"));
        caps.insert("host.webview".to_string(), Arc::new(engines::WebviewRouter(engines.clone())));
        // Mini's own resource use (`host.metrics`, metrics.rs).
        let metrics_cap = Arc::new(metrics::MetricsCap::new(&self.profile_dir, services.clone(), engines.clone()));
        caps.entry(metrics::CAPABILITY.to_string()).or_insert_with(|| metrics_cap.clone() as Arc<dyn Capability>);
        caps.entry(sysread::CAPABILITY.to_string()).or_insert_with(|| Arc::new(sysread::SystemReadCap::default()) as Arc<dyn Capability>);
        let sidebar_cap = Arc::new(sidebar::SidebarCap::default());
        caps.entry(sidebar::CAPABILITY.to_string()).or_insert_with(|| sidebar_cap.clone() as Arc<dyn Capability>);
        let session_token = |kind: TokenKind, prefix: &str| -> anyhow::Result<String> {
            let t = state::random_token(prefix);
            store
                .token_insert(&mini_store::TokenRow {
                    hash: state::hash_token(&t),
                    kind,
                    app_id: None,
                    agent_id: None,
                    meta: json!({}),
                    created_at: mini_contract::now_ms(),
                    expires_at: None,
                })
                .map_err(|e| anyhow::anyhow!(e.message))?;
            Ok(t)
        };
        let shell_token = session_token(TokenKind::Shell, "msh")?;
        let cli_token = session_token(TokenKind::Cli, "mcli")?;
        let state = Arc::new_cyclic(|me| HostState {
            me: me.clone(),
            store,
            protection,
            profile: self.profile_dir.clone(),
            local_portal: local_portal::LocalPortal::new(&self.profile_dir),
            relay,
            model_discovery_targets: self.model_discovery_targets,
            detect_agents: self.detect_agents,
            port: AtomicU16::new(0),
            dev: self.dev,
            role: self.role.clone(),
            started: Instant::now(),
            events,
            frames,
            frame_source: Default::default(),
            decided,
            caps,
            worker: self.worker.take(),
            vault: self.vault.take(),
            pty: self.pty.take(),
            ui_pending: Mutex::new(HashMap::new()),
            reviews: Mutex::new(HashMap::new()),
            ended_tasks: Mutex::new(Default::default()),
            moving: Default::default(),
            app_sessions: Mutex::new(Default::default()),
            task_owners: Mutex::new(Default::default()),
            acp_sessions: Default::default(),
            shell_token,
            cli_token,
            ui_dir: self.ui_dir.clone(),
            org_cache: Mutex::new(Default::default()),
            mcp: mcp_client::McpHub::new(&self.profile_dir),
            background: background::Shared::default(),
            widgets: widgetrt::Hub::default(),
            bgwork: bgwork::Hub::default(),
            proactive: proactive::Hub::default(),
            remote: remote::Hub::default(),
            event_sync_started: std::sync::atomic::AtomicBool::new(false),
            watching_orgs: Mutex::new(Default::default()),
            token_changed: tokio::sync::Notify::new(),
            caches: Default::default(),
        });
        state.current_context().map_err(|e| anyhow::anyhow!(e.message))?;
        schedule_cap.bind(&state);
        person_cap.bind(&state);
        services.bind(&state);
        engines.bind(&state);
        sidebar_cap.bind(&state);
        metrics_cap.bind(&state);
        if let Some(limit) = self.migration_timeout {
            state.moving.set_timeout(limit);
        }
        let filled = apps::migrate::backfill(&state);
        if !filled.is_empty() {
            tracing::info!(apps = ?filled, "recorded the data version of apps installed before it was recorded per app");
        }
        let recovered = apps::migrate::recover(&state);
        if !recovered.is_empty() {
            tracing::warn!(apps = ?recovered, "put back the data of updates that were moving it when Mini stopped");
        }
        let refreshed = apps::refresh_bundled_installs(&state);
        if !refreshed.is_empty() {
            tracing::info!(apps = ?refreshed, "refreshed bundled first-party app packages");
        }
        if let Some(environments) = &environments {
            environments.attach(state.clone());
        }
        Ok(Host { state, profile_lock, port: self.port, extra: self.extra_routes, routes_with: self.routes_with.take(), write_runtime: self.write_runtime_file, services, engines, environments })
    }
}

struct ProfileLock(std::fs::File);

impl ProfileLock {
    fn acquire(profile: &std::path::Path) -> anyhow::Result<Self> {
        // Keep the file in place. Unlinking it could let two Hosts lock different inodes.
        let file = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false)
            .open(profile.join(".host.lock"))?;
        match file.try_lock() {
            Ok(()) => Ok(Self(file)),
            Err(std::fs::TryLockError::WouldBlock) => anyhow::bail!("This Mini profile is already in use by another Host: {}", profile.display()),
            Err(std::fs::TryLockError::Error(err)) => Err(err.into()),
        }
    }
}

impl Drop for ProfileLock {
    fn drop(&mut self) {
        // A concurrently forked child can briefly retain the descriptor until exec.
        let _ = self.0.unlock();
    }
}

pub struct Host {
    state: S,
    /// Desktop role only.
    environments: Option<Arc<environments::Manager>>,
    profile_lock: ProfileLock,
    port: u16,
    extra: Option<axum::Router>,
    routes_with: Option<RoutesWith>,
    write_runtime: bool,
    services: Arc<service::Services>,
    engines: Arc<engines::Engines>,
}

impl Host {
    pub fn shell_token(&self) -> &str {
        &self.state.shell_token
    }
    pub fn env(&self) -> Arc<dyn HostEnv> {
        env::host_env(&self.state)
    }
    pub fn gateway(&self) -> Arc<dyn ActionGateway> {
        Arc::new(env::HostGateway { state: self.state.clone() })
    }

    pub async fn serve(self) -> anyhow::Result<RunningHost> {
        // Background, bounded, best-effort: a GUI launch sees the PATH and keys from the login shell.
        shell_env::start();
        let listener = bind(self.port).await?;
        let addr = listener.local_addr()?;
        let state = self.state;
        state.set_port(addr.port());
        if state.detect_agents {
            agent_autoreg::start(state.clone());
        }

        let cors = CorsLayer::new()
            .allow_origin(AllowOrigin::predicate(move |origin: &HeaderValue, parts: &axum::http::request::Parts| {
                let path = parts.uri.path();
                if path.starts_with("/remote/") || path.starts_with("/api/v1/remote/client/") {
                    return true;
                }
                // An app's files need no token: only this server's own pages may read them.
                if path.starts_with("/apps/") && !auth::from_own_page(&parts.headers) {
                    return false;
                }
                let o = origin.as_bytes();
                o == b"null" || o.starts_with(b"http://127.0.0.1:") || o.starts_with(b"http://localhost:")
            }))
            .allow_methods([Method::GET, Method::HEAD, Method::POST, Method::PUT, Method::PATCH, Method::DELETE, Method::OPTIONS])
            .allow_headers([
                header::AUTHORIZATION,
                header::CONTENT_TYPE,
                header::ACCEPT,
                header::RANGE,
                header::HeaderName::from_static("x-mini-as-agent"),
                header::HeaderName::from_static("x-mini-instance"),
                header::HeaderName::from_static("last-event-id"),
            ])
            .expose_headers([header::ACCEPT_RANGES, header::CONTENT_RANGE, header::CONTENT_LENGTH, header::ETAG, header::RETRY_AFTER])
            .max_age(Duration::from_secs(600));
        let mut app = api::router(state.clone(), self.extra.is_none() && self.routes_with.is_none());
        app = api::environments(app, self.environments.as_ref());
        if let Some(extra) = self.extra {
            app = app.merge(extra);
        }
        if let Some(f) = self.routes_with {
            let gateway: Arc<dyn ActionGateway> = Arc::new(env::HostGateway { state: state.clone() });
            let st = state.clone();
            let auth: ExternalAuthFn = Arc::new(move |token: &str| match auth::resolve(&st, token) {
                Ok(c) if matches!(c.actor, Actor::External { .. }) => Some(c.actor),
                _ => None,
            });
            app = app.merge(f(gateway, auth));
        }
        let background = background::Background::new(state.clone(), self.services.clone());
        let delivery = delivery::Delivery::new(state.clone(), background.clone());
        let app = app
            .merge(background::router(state.clone(), background.clone()))
            .merge(delivery::router(state.clone(), delivery.clone()))
            // The events socket (`ws::events`) counts a client's stream as a remote reader of notifications.
            .layer(axum::Extension(delivery.clone()))
            .merge(service::router(state.clone(), self.services.clone()))
            .merge(surfaces::router(state.clone()))
            .merge(engines::router(state.clone(), self.engines.clone()))
            .layer(axum::Extension(self.engines.clone()))
            .merge(dataapi::router(state.clone()))
            .merge(logs_api::router(state.clone()))
            .merge(backup::router(state.clone()))
            .merge(widgetrt::router(state.clone()))
            .merge(proactive::router(state.clone()))
            .merge(bgwork::router(state.clone()))
            .merge(usage::router(state.clone()))
            .merge(relay::router(state.clone()))
            .merge(remote::router(state.clone()))
            .layer(axum::middleware::from_fn(metrics::track_http))
            .layer(cors);

        state.relay.set_router(app.clone());

        let runtime_file = state.profile.join("runtime.json");
        if self.write_runtime {
            write_runtime(&runtime_file, addr.port(), &state.shell_token, &state.cli_token)?;
        }

        let (stop_tx, mut stop_rx) = watch::channel(false);
        relay::spawn(state.clone(), stop_rx.clone());
        // Housekeeping: expire requests, refresh portals.
        {
            let s = state.clone();
            let mut stop = stop_rx.clone();
            tokio::spawn(async move {
                portal::refresh_all(&s).await;
                let mut tick = tokio::time::interval(Duration::from_secs(5));
                let mut n: u64 = 0;
                // Spread periodic 10-minute portal refreshes across a 100s window per host to avoid fleet bursts.
                let refresh_every: u64 = 110 + (rand::random::<u64>() % 21);
                loop {
                    tokio::select! {
                        _ = tick.tick() => {}
                        _ = stop.changed() => break,
                    }
                    n += 1;
                    if let Ok(ids) = s.store.requests_expire(mini_contract::now_ms()) {
                        for id in ids {
                            if let Ok(r) = s.store.request_get(&id) {
                                s.emit(mini_contract::Event::new("request.decided", json!({ "request": r })));
                            }
                            let _ = s.decided.send(id);
                        }
                    }
                    if n.is_multiple_of(refresh_every) {
                        let _ = s.store.tokens_delete_expired();
                        portal::refresh_all(&s).await;
                    }
                }
            });
        }
        // Namespace rule (apps::check_namespace): an install of a `dev.mini.*` id that did not come from Mini is turned off, never deleted.
        match apps::quarantine_namespace_violations(&state) {
            Ok(off) if !off.is_empty() => tracing::warn!(apps = ?off, "turned off installs that use Mini's reserved names"),
            Err(e) => tracing::warn!(error = %e.message, "namespace check at startup failed"),
            _ => {}
        }
        // Data protection: seal legacy plaintext (once the recovery key is saved) and run the daily retention job.
        spawn_migration(state.clone());
        {
            let s = state.clone();
            let mut stop = stop_rx.clone();
            tokio::spawn(async move {
                let mut tick = tokio::time::interval(Duration::from_secs(3600));
                loop {
                    tokio::select! {
                        _ = tick.tick() => {}
                        _ = stop.changed() => break,
                    }
                    if s.protection.is_unlocked() && retention::due(&s, mini_contract::now_ms()) {
                        let s2 = s.clone();
                        let _ = tokio::task::spawn_blocking(move || retention::sweep(&s2, mini_contract::now_ms())).await;
                    }
                }
            });
        }
        // Routines: one task, woken at most once a minute (schedule.rs).
        let scheduler = schedule::Scheduler::new(state.clone());
        scheduler.spawn(stop_rx.clone());
        // Auto-safe app updates (updates.rs): a pass 1 minute after start, then every 30 minutes.
        updates::spawn(state.clone(), stop_rx.clone());
        // Widgets (AK19): the watched ones refresh, within their budgets.
        widgetrt::spawn(state.clone(), stop_rx.clone());
        // Proactive top-bar activities (AK18): triggers on the event stream start ordinary island activities.
        proactive::spawn(state.clone(), stop_rx.clone());
        // Services and background tasks (AK11): triggers, within their budgets, while Mini is alive.
        bgwork::spawn(state.clone(), stop_rx.clone());
        // Personal boards' bot work (botwork.rs): Team board's driver, woken when a local workspace's board changes.
        botwork::spawn_personal(state.clone(), stop_rx.clone());
        // Remote control plane (`dev.mini.remote`): coalesced live updates for docked, pop-out and paired remotes.
        remote::spawn(state.clone(), stop_rx.clone());
        // Native notifications (P3d): follows host events, decides, hands the result to the desktop's sink.
        delivery.spawn(stop_rx.clone());
        // Helpers die with their app (stop/disable/uninstall) and with the host.
        self.services.watch(state.clone(), stop_rx.clone());
        self.engines.watch(state.clone(), stop_rx.clone());
        let services = self.services.clone();
        let engines = self.engines.clone();
        let mcp_hub = state.mcp.clone();
        let relay_state = state.clone();
        let stopping_environments = self.environments.clone();
        let server = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(async move {
            while !*stop_rx.borrow() {
                if stop_rx.changed().await.is_err() {
                    break;
                }
            }
            // Every environment's link and endpoint stops with the host.
            if let Some(environments) = &stopping_environments {
                environments.shutdown().await;
            }
            relay_state.relay.stop(&relay_state).await;
            relay_state.relay.release_router();
        });
        let rf = runtime_file.clone();
        let write_runtime = self.write_runtime;
        let profile = state.profile.clone();
        let profile_lock = self.profile_lock;
        let join = tokio::spawn(async move {
            let _profile_lock = profile_lock;
            let r = server.await;
            services.kill_all_now();
            engines.kill_all_now();
            mcp_hub.kill_all_now();
            if !mini_caps::pty::PtyManager::global().shutdown_profile(&profile).await {
                tracing::warn!("timed out waiting for terminal sessions to shut down");
            }
            if write_runtime {
                let _ = std::fs::remove_file(&rf);
            }
            r.map_err(anyhow::Error::from)
        });
        tracing::info!(%addr, profile = %state.profile.display(), "Mini host listening");
        Ok(RunningHost {
            addr,
            shell_token: state.shell_token.clone(),
            cli_token: state.cli_token.clone(),
            shutdown: ShutdownHandle(stop_tx),
            join,
            state,
            scheduler,
            background,
            delivery,
            environments: self.environments,
        })
    }
}

#[derive(Clone)]
pub struct ShutdownHandle(watch::Sender<bool>);

impl ShutdownHandle {
    pub fn shutdown(&self) {
        let _ = self.0.send(true);
    }
}

pub struct RunningHost {
    pub addr: SocketAddr,
    pub shell_token: String,
    pub cli_token: String,
    pub shutdown: ShutdownHandle,
    join: tokio::task::JoinHandle<anyhow::Result<()>>,
    state: S,
    scheduler: schedule::Scheduler,
    background: background::Background,
    delivery: delivery::Delivery,
    environments: Option<Arc<environments::Manager>>,
}

const REOPEN_SETTING: &str = "general.reopenWindowsAndTabs";

fn reopen_windows_and_tabs(state: &state::HostState) -> mini_contract::MiniResult<bool> {
    Ok(state.store.setting_get(REOPEN_SETTING)?.and_then(|v| v.as_bool()).unwrap_or(true))
}

impl RunningHost {
    /// The remote environments this desktop is the client of; `None` unless the role is `"desktop"`.
    pub fn environments(&self) -> Option<Arc<environments::Manager>> {
        self.environments.clone()
    }
    /// Native notifications (P3d): the desktop subscribes, reports its windows and platform, and reports clicks.
    pub fn delivery(&self) -> delivery::Delivery {
        self.delivery.clone()
    }
    /// Background Mini (AK20): the settings in force, the icon menu's glance model, pause and resume, requests to show a window.
    pub fn background(&self) -> background::Background {
        self.background.clone()
    }
    pub fn url(&self) -> String {
        format!("http://{}", self.addr)
    }
    /// Whether desktop windows should reopen for this profile.
    pub fn reopen_windows_and_tabs(&self) -> bool {
        reopen_windows_and_tabs(&self.state).unwrap_or(false)
    }
    /// The active workspace's id (the desktop keys per-workspace window state by it). `None` when it cannot be read.
    pub fn current_workspace(&self) -> Option<String> {
        self.state.current_context().ok().map(|c| c.workspace)
    }
    /// For tests: move the widget runtime's clock forward, to see a widget go stale without waiting (AK19).
    #[doc(hidden)]
    pub fn widgets_skew(&self, ms: i64) {
        self.state.widgets.skew(ms)
    }
    pub fn env(&self) -> Arc<dyn HostEnv> {
        env::host_env(&self.state)
    }
    pub fn gateway(&self) -> Arc<dyn ActionGateway> {
        Arc::new(env::HostGateway { state: self.state.clone() })
    }
    /// Run the schedules due at `now_ms` right away (as the minute tick would) and wait for those runs.
    /// Returns how many ran. For tests and tools; the host ticks on its own.
    pub async fn run_schedules(&self, now_ms: i64) -> usize {
        let runs = self.scheduler.tick(now_ms);
        let n = runs.len();
        for r in runs {
            let _ = r.await;
        }
        n
    }
    /// Fire the background triggers due at `now_ms` right away (as the host's own loop does) and wait for those runs. Returns how many ran.
    /// For tests and tools.
    pub async fn run_background(&self, now_ms: i64) -> usize {
        let runs = bgwork::tick(&self.state, now_ms);
        let n = runs.len();
        for r in runs {
            let _ = r.await;
        }
        n
    }
    /// Run the personal boards' sweep now (the host does it every few minutes): Team board's driver is woken for each local
    /// workspace whose board had bot work open. Returns at once; the drivers run on their own. For tests and tools.
    #[doc(hidden)]
    pub fn sweep_personal_boards(&self) {
        botwork::wake_open_personal(&self.state)
    }
    /// Run the `auto-safe` update pass as if it were `now_ms` (the host does it every 30 minutes). Returns the app ids it updated.
    /// For tests and tools.
    pub async fn run_auto_updates(&self, now_ms: i64) -> Vec<String> {
        updates::auto_tick(&self.state, now_ms).await
    }
    /// Wait until the server stops (after `shutdown`).
    pub async fn wait(self) -> anyhow::Result<()> {
        self.join.await?
    }
    pub async fn stop(self) -> anyhow::Result<()> {
        self.shutdown.shutdown();
        self.wait().await
    }
}

async fn bind(port: u16) -> anyhow::Result<tokio::net::TcpListener> {
    if port == 0 {
        return Ok(tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?);
    }
    let mut last = None;
    for p in port..port.saturating_add(20) {
        match tokio::net::TcpListener::bind(("127.0.0.1", p)).await {
            Ok(l) => return Ok(l),
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => last = Some(e),
            Err(e) => return Err(e.into()),
        }
    }
    Err(anyhow::anyhow!("ports {port}–{} are all in use: {:?}", port.saturating_add(19), last))
}

fn restrict_dir(p: &std::path::Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o700));
    }
    let _ = p;
}

fn write_runtime(path: &std::path::Path, port: u16, shell: &str, cli: &str) -> anyhow::Result<()> {
    let body = serde_json::to_vec_pretty(&json!({ "port": port, "pid": std::process::id(), "shellToken": shell, "cliToken": cli }))?;
    let tmp = path.with_extension("json.tmp");
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(&body)?;
        f.sync_all()?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
    }
    std::fs::rename(&tmp, path)?;
    Ok(())
}

/// Contents of `<profile>/runtime.json`, for the CLI and `mini mcp`.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub port: u16,
    pub pid: u32,
    pub shell_token: String,
    pub cli_token: String,
}

pub fn read_runtime(profile_dir: &std::path::Path) -> anyhow::Result<RuntimeInfo> {
    let raw = std::fs::read(profile_dir.join("runtime.json"))
        .map_err(|_| anyhow::anyhow!("Mini is not running (no runtime.json in {}). Start it with `mini serve`.", profile_dir.display()))?;
    Ok(serde_json::from_slice(&raw)?)
}

/// Default profile dir: `$MINI_HOME`, else the platform data dir.
pub fn default_profile_dir() -> PathBuf {
    if let Some(h) = std::env::var_os("MINI_HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(h);
    }
    // Windows: %APPDATA%\Mini (roaming profile), falling back to %USERPROFILE%.
    if cfg!(windows) {
        if let Some(d) = std::env::var_os("APPDATA").filter(|v| !v.is_empty()) {
            return PathBuf::from(d).join("Mini");
        }
        if let Some(d) = std::env::var_os("USERPROFILE").filter(|v| !v.is_empty()) {
            return PathBuf::from(d).join("AppData").join("Roaming").join("Mini");
        }
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Mini")
    } else {
        std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".local/share")).join("mini")
    }
}

/// Read-only offline summary `(database_exists, apps, portal_accounts, model_providers)` for `mini doctor` when the host is stopped.
pub fn inspect_offline_profile(profile: &std::path::Path) -> (bool, serde_json::Value, serde_json::Value, serde_json::Value) {
    use serde_json::{json, Value};
    let db = profile.join("mini.db");
    if !db.is_file() {
        return (false, Value::Null, Value::Null, Value::Null);
    }
    let Ok(store) = mini_store::Store::open_protected(&db) else {
        return (true, Value::Null, Value::Null, Value::Null);
    };
    let apps = store.app_list().ok().and_then(|v| serde_json::to_value(v).ok()).unwrap_or(Value::Null);
    let accounts = store
        .account_list()
        .ok()
        .map(|a| Value::Array(a.into_iter().map(|a| json!({"portalUrl": a.portal_url, "status": a.status})).collect()))
        .unwrap_or(Value::Null);
    let providers = store.kv_get("core:models", "providers").ok().flatten().unwrap_or(Value::Null);
    (true, apps, accounts, providers)
}

/// Seal legacy plaintext or finish a rotation in the background; resumable, so calling it again is harmless.
/// Also runs the first retention sweep when the keys are available.
pub fn spawn_migration(s: S) {
    if !s.protection.is_unlocked() {
        return;
    }
    tokio::task::spawn_blocking(move || {
        let st = s.clone();
        let progress = move |v: &serde_json::Value| st.emit(mini_contract::Event::new("dataProtection.progress", v.clone()));
        match s.protection.migrate(&s.store, mini_seal::migrate::DEFAULT_BATCH, None, &progress) {
            Ok((done, report)) => {
                if done {
                    s.emit(mini_contract::Event::new("dataProtection.progress", serde_json::json!({ "done": true, "report": report })));
                }
            }
            Err(e) => tracing::warn!(error = %e.message, "sealing existing data stopped; it resumes at the next start"),
        }
        if retention::due(&s, mini_contract::now_ms()) {
            let _ = retention::sweep(&s, mini_contract::now_ms());
        }
    });
}
