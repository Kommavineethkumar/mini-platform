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
mod rule_index;
mod token_cache;
#[cfg(test)]
mod perf_bench_tests;
pub mod app_update; // Mini's own update check: a notice and a link
pub mod app_update_install; // "Install and restart": the held download checked again, swapped in, on probation
pub mod app_update_stage; // a newer Mini fetched, checked against the release key and held ready
pub mod app_update_swap; // the swap on disk: install kinds, safe unpacking, the kept old copy, roll back
pub mod apps;
pub mod app_limits; // which apps agents may use, only read, or not use: the person's choice, before every rule
mod app_look; // a made app's new name and icon, before its new version is taken
mod app_storage;
mod app_words; // an app by name in the sentences a person reads, never by its id
mod assets;
pub mod bundled;
pub use assets::{LICENSE_TEXT, NOTICE_TEXT, THIRD_PARTY_JSON}; // for `mini --licenses`
pub use bundled::{register_bundled_assets, BundledAssets, ShellFileRef};
pub mod auth;
mod autobackup; // backups Mini makes by itself, into a folder the person chose
pub mod background;
pub mod biometric; // Touch ID or the system's password prompt as an extra confirmation; the desktop installs the gate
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
mod damage; // part of the database is damaged on the disk: the copy that was kept, and the notice
mod dataapi;
pub mod engines;
pub mod env;
pub mod environments;
pub mod error;
mod give_back; // memory Mini has freed goes back to the system (Linux)
mod grants; // per-app file grants: an app's files reach only its own frame
pub mod hygiene;
mod packet_presence;
mod icon_pack; // the icons the sidebar shows, for apps that show another app
mod icon_tile; // a bare outline icon on a coloured tile, so an app is recognisable wherever it is shown
mod housekeeping; // request expiry, portal refresh, token purge: event-driven, no polling
pub mod intents;
pub mod linux_desktop; // which Linux desktop this is, its words and folders, and starting other programs from it
pub mod links; // `mini://` links clicked outside Mini, held for the shell
pub mod listing;
pub mod logfile;
mod logs_api;
mod made_access; // what one app made in Builder may read or change in another
pub mod mcp_client;
mod mcp_oauth;
mod mcp_setup;
mod mcp_sign_in;
mod mcp_tools;
mod mcp_wire;
pub mod metrics;
pub mod net_ask; // `net.fetch`: own-network addresses and saved keys, asked about one by one
pub mod own_apps; // Labs "Fledge": a Mini app opened as an app of its own, with its own launcher (docs/design/fledge.md)
pub mod os; // the operating system as a value, so product code branches at run time instead of with `#[cfg]`
mod acp_registration;
mod agent_failure; // why a local agent failed, read from what it says
mod agent_project; // what an external agent is told when it works in a project folder
mod agent_autoreg; // detected agents and env keys become providers by themselves
pub mod agent_detect; // coding-agent CLIs installed here and whether they look signed in
mod acp_registry;
mod provider_login;
mod provider_quota;
mod acp_session; // ACP agents kept between the turns of a conversation
mod acp_turn;
mod harness; // Trust: the lasting yeses a harness keeps for itself, alive while its process runs
mod claude_runtime;
mod codex_runtime;
mod pi_runtime;
pub mod model_discovery;
pub mod local_portal;
pub mod orgdata;
pub mod personscope;
pub mod policy;
mod power;
pub mod portal;
mod people_here;
pub mod portal_reads; // a short, opt-in memory of `portal.api` GET answers (CHANGE_REQUESTS portal-kept-PK1)
pub mod portal_gateway; // the org model gateway summary cached per org, lent to `ModelCap` through `org_policy`
pub mod live_entries; // CONTRACT § 3.11: the live entries that are up, for a shell that starts or comes back
pub mod proactive; // AK18: proactive top-bar activities, the trigger engine
pub mod launcher; // the core setting `launcher` and the capability `shell.launcher`: aliases, pins, own commands
pub mod everyday; // the capability `shell.settings`: the everyday settings an agent may change for the person
pub mod quicklinks; // the core setting `palette.quicklinks`: the palette's own links, checked on write
pub mod protect;
pub mod receipts;
pub mod release;
pub mod channels;
pub mod relay;
pub mod remote;
pub mod removed_apps;
pub mod restore; // Bringing a backup back: preview, restore, undo (docs/design/data-protection.md § 9)
pub mod retention;
pub mod schedule;
pub mod service;
pub mod service_data;
pub mod team_server;
pub mod shell_env; // PATH and API keys from the login shell, imported once at startup
pub mod card; // Trust: the approval card the host builds for a request (TRUST-SPEC.md 5.2)
pub mod sidebar;
pub mod skills;
pub mod state;
mod starter; // the folder Mini makes for a workspace that has none, with two short notes in it
pub mod terminals_quit; // the quit prompt's host half: keep the running terminals or end them
pub mod surfaces; // AK7: the person's surface picker, status data, surface tokens
pub mod guest; // Trust: guests, external agents over MCP (TRUST-HOST.md Part 5)
pub mod trust; // Trust ledger: read model, revoke and restore (TRUST-HOST.md)
pub mod stain_origins; // Trust: Labs "Stain", the host's own index of addresses agent runs read on web pages
pub mod item_names; // Trust: the names behind the ids an agent acts on, for the words of its cards
pub mod stain_stats; // Trust: Labs "Stain" health check, counts and vouch speeds kept on this device
pub mod leash; // Trust: earned leash, proposals on top of the ledger (TRUST-SPEC.md 6.12)
pub mod trust_model; // Trust: kind, risk and how long a yes lasts
pub mod sysread; // AK7b: `system.read`
pub mod together; // one yes for a list of changes in several apps (CONTRACT § 4.3)
pub mod ask_every; // `asks: "every-time"`: an action the person allows run by run (CONTRACT § 4.2)
pub mod desktop_gate; // Labs "Hands on the desk": `host.desktop`, what is decided before the provider is called
pub mod updates;
pub mod wag; // Labs "Agent IDs": Workload Authorization Grants for MCP servers
pub mod usage; // AK10: local usage counters for widget suggestions
#[cfg(feature = "caps")]
mod vaultkeys;
pub mod vibe; // the vibe check of an app that is shared (docs/design/builder-styles.md)
pub mod access; // access for a while or once, an app asking with its reason, and what it really used (CONTRACT § 3.22)
pub mod webapi; // the capability `web.api`: websites as APIs for any app, with the person's sign-in and their yes (CONTRACT § 3.20)
pub mod shareddata; // the capability `shared.data`: one app reads a set of data another offers, one yes for each (CONTRACT § 3.21)
pub mod collab_cap; // the capability `collab.room`: an app reads and subscribes to its own live Portal collab rooms
pub mod webdata; // the capability `web.data`: rows from websites for any app, one yes for each source (CONTRACT § 3.19)
pub mod widgetrt;
pub mod widgets;
mod ws;
#[cfg(all(test, unix))]
pub(crate) mod test_exec; // tests: write a fake program that is then run, without "Text file busy"

pub use backends::{PtyApi, PtyAttachment, PtyAttachmentFrom, PtyFlow, PtyInput, PtyResume, VaultApi};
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
    /// Nobody chose the port: come back on the one this profile first had, `<profile>/port` (default true).
    pub keep_port: bool,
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
    /// Tests only: the chat platforms the channels engine runs over, in place of the ones Mini ships.
    #[cfg(test)]
    pub(crate) channel_adapters: Option<Vec<Arc<dyn channels::adapter::ChannelAdapter>>>,
    /// Keep the portal behind personal workspaces running with the host (default false; the `mini` binary turns it on).
    pub personal_portal: bool,
}

impl HostBuilder {
    pub fn new(profile_dir: impl Into<PathBuf>) -> Self {
        let ui_dir = std::env::var("MINI_DEV_UI").ok().filter(|v| !v.is_empty()).map(|v| {
            if v == "1" {
                let cwd_dist = PathBuf::from("ui/shell/dist");
                if cwd_dist.is_dir() {
                    cwd_dist
                } else {
                    #[cfg(debug_assertions)]
                    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/shell/dist");
                    #[cfg(not(debug_assertions))]
                    let path = "ui/shell/dist";
                    PathBuf::from(path)
                }
            } else {
                PathBuf::from(v)
            }
        });
        Self {
            profile_dir: profile_dir.into(),
            port: DEFAULT_PORT,
            keep_port: true,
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
            #[cfg(test)]
            channel_adapters: None,
            personal_portal: false,
        }
    }
    pub fn detect_agents(mut self, yes: bool) -> Self {
        self.detect_agents = yes;
        self
    }
    pub fn personal_portal(mut self, yes: bool) -> Self {
        self.personal_portal = yes;
        self
    }
    /// A port the caller chose. Without this call the profile keeps the port it first had.
    pub fn port(mut self, port: u16) -> Self {
        self.port = port;
        self.keep_port = false;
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
        let store = Arc::new(Store::open_protected(&self.profile_dir.join("mini.db")).map_err(NotStarted)?);
        let keystore = self.os_keystore.take().unwrap_or_else(|| protect::keystore_from_env(&self.profile_dir.join("keys")));
        let keystore: Arc<dyn mini_seal::OsKeyStore> = Arc::from(keystore);
        // The desktop's remote environments: records only until one is opened (no port, no dial, no keystore read).
        let environments = (self.role == "desktop").then(|| environments::Manager::new(&self.profile_dir, keystore.clone()));
        let protection = Arc::new(protect::DataProtection::start(&store, &self.profile_dir, Box::new(relay::credentials::SharedStore(keystore.clone()))));
        protection.try_passphrase_file(&store);
        #[cfg(test)]
        let channels = match self.channel_adapters.take() {
            Some(adapters) => channels::Channels::with_adapters(&self.profile_dir, &store, keystore.clone(), adapters)?,
            None => channels::Channels::new(&self.profile_dir, &store, keystore.clone())?,
        };
        #[cfg(not(test))]
        let channels = channels::Channels::new(&self.profile_dir, &store, keystore.clone())?;
        let channels = Arc::new(channels);
        let relay = Arc::new(relay::Relay::new(&self.profile_dir, &store, keystore)?);
        #[cfg(feature = "caps")]
        {
            // The vault follows the keyring: locked when it is, opened (and a version 1 vault migrated) when it opens.
            vaultkeys::register(&protection, &store, &self.profile_dir);
            if self.vault.is_none() {
                caps_adapters::finish_restore(&store, &self.profile_dir);
                self.vault = caps_adapters::open_vault(&self.profile_dir);
            }
            if self.pty.is_none() {
                self.pty = Some(caps_adapters::pty());
            }
        }
        // Shell, CLI and app tokens are valid for one host run.
        for k in [TokenKind::Shell, TokenKind::Cli, TokenKind::App, TokenKind::AgentRun] {
            store.tokens_delete_kind(k).map_err(NotStarted)?;
        }
        store.tokens_delete_expired().map_err(NotStarted)?;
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
        mini_caps::runtimes::init(&self.profile_dir);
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
                .map_err(NotStarted)?;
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
            personal_portal: self.personal_portal.then(|| local_portal::LocalPortal::personal(&self.profile_dir)),
            relay,
            channels,
            model_discovery_targets: self.model_discovery_targets,
            detect_agents: self.detect_agents,
            port: AtomicU16::new(0),
            app_file_grants: Mutex::new(crate::grants::Grants::for_windows()),
            dev: self.dev,
            role: self.role.clone(),
            desktop_capabilities: Default::default(),
            started: Instant::now(),
            events,
            frames,
            binary_frame_sockets: Default::default(),
            wire: Default::default(),
            frame_source: Default::default(),
            kept_downloads: Default::default(),
            services: services.clone(),
            decided,
            caps,
            worker: self.worker.take(),
            vault: self.vault.take(),
            pty: self.pty.take(),
            ui_pending: Mutex::new(HashMap::new()),
            listeners: Default::default(),
            reviews: Mutex::new(HashMap::new()),
            ended_tasks: Mutex::new(Default::default()),
            moving: Default::default(),
            removing: Default::default(),
            together: Default::default(),
            app_sessions: Mutex::new(Default::default()),
            net_asks: Default::default(),
            webapi: Default::default(),
            webdata: Default::default(),
            access: Default::default(),
            shareddata: Default::default(),
            made_refused: Default::default(),
            collab_subs: Default::default(),
            task_owners: Mutex::new(Default::default()),
            guest_sessions: Mutex::new(Default::default()),
            stain_origins: Mutex::new(Default::default()),
            item_names: Mutex::new(Default::default()),
            acp_sessions: Default::default(),
            shell_token,
            cli_token,
            ui_dir: self.ui_dir.clone(),
            org_cache: Mutex::new(Default::default()),
            portal_reads: Mutex::new(Default::default()),
            people_here: Mutex::new(Default::default()),
            cross_reads: Mutex::new(Default::default()),
            idle_rounds: Mutex::new(Default::default()),
            mcp: mcp_client::McpHub::new(&self.profile_dir),
            background: background::Shared::default(),
            links: links::Inbox::default(),
            widgets: widgetrt::Hub::default(),
            bgwork: bgwork::Hub::default(),
            watching: schedule::Watching::default(),
            taken: tokio::sync::watch::Sender::new(0),
            proactive: proactive::Hub::default(),
            live_entries: live_entries::Hub::default(),
            remote: remote::Hub::default(),
            event_sync_started: std::sync::atomic::AtomicBool::new(false),
            watching_orgs: Mutex::new(Default::default()),
            token_changed: tokio::sync::Notify::new(),
            caches: Default::default(),
        });
        state.current_context().map_err(NotStarted)?;
        // A harness line appeared, was struck or ended with its agent: the ledger changed (TRUST-HOST.md Part 3).
        let me = Arc::downgrade(&state);
        state.acp_sessions.harness().on_change(move |line| {
            if let Some(state) = me.upgrade() {
                state.emit(mini_contract::Event::new("trust.changed", serde_json::json!({ "line": line })));
            }
        });
        // A harness line ended with its agent's process: an activity row `trust.ended` (TRUST-SPEC.md 6.7).
        let me = Arc::downgrade(&state);
        state.acp_sessions.harness().on_ended(move |line| {
            if let Some(state) = me.upgrade() {
                crate::trust::harness_ended(&state, line);
            }
        });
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
        apps::sweep_half_unpacked(&state.packages_dir());
        match state.store.apps_unreadable() {
            Ok(ids) if ids.is_empty() => {}
            Ok(ids) => tracing::error!(apps = ?ids, "the records of these apps cannot be read, so Mini runs without them; their data is kept"),
            Err(e) => tracing::error!(error = %e.message, "could not check the records of the apps"),
        }
        let refreshed = apps::refresh_bundled_installs(&state);
        if !refreshed.is_empty() {
            tracing::info!(apps = ?refreshed, "refreshed bundled first-party app packages");
        }
        // Required readiness: before anything can reach an app (the router, the relay, runtime.json, the gateway), no install
        // that breaks the namespace rule is on.
        quarantine_at_start(&state);
        // A bundled app that is new since this profile finished setup is asked about once, in Requests; nothing is installed
        // or granted here (apps/additions.rs).
        apps::additions::offer_bundled_additions(&state);
        if let Some(environments) = &environments {
            environments.attach(state.clone());
        }
        Ok(Host { state, profile_lock, port: self.port, keep_port: self.keep_port, extra: self.extra_routes, routes_with: self.routes_with.take(), write_runtime: self.write_runtime_file, services, engines, environments })
    }
}

/// The profile's data could not be opened: what the store said, with its `reason`, for the desktop to put in plain words.
#[derive(Debug)]
pub struct NotStarted(pub mini_contract::MiniError);

impl std::fmt::Display for NotStarted {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0.message)
    }
}

impl std::error::Error for NotStarted {}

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
    keep_port: bool,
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
        let listener = if self.keep_port { bind_home(&self.state.profile, self.port).await? } else { bind(self.port).await? };
        let addr = listener.local_addr()?;
        let state = self.state;
        state.set_port(addr.port());
        // Every fallible step comes before the registration below: a serve that fails leaves nothing registered.
        let runtime_file = state.profile.join("runtime.json");
        if self.write_runtime {
            write_runtime(&runtime_file, addr.port(), &state.shell_token, &state.cli_token)?;
        }
        // Before the background agent checks start, so the probes they spawn belong to this host.
        let probes = acp_registration::proc_guard::HostKey::of(&state.acp_sessions);
        acp_registration::proc_guard::serving(probes);
        if state.detect_agents {
            agent_autoreg::start(state.clone());
        }
        // Shells a detached terminal host kept running through the last quit come back with their output.
        #[cfg(unix)]
        {
            let back = mini_caps::pty::PtyManager::global().restore_detached(env::host_env(&state));
            if back > 0 {
                tracing::info!(count = back, "terminals taken back from the terminal host");
            }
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
        // Fledge (own_apps.rs): the satellites' beats live as long as the host; launchers made by an older Mini are made
        // again off the start path.
        let own_apps = own_apps::OwnApps::detect();
        own_apps::spawn_refresh(state.clone(), own_apps.clone());
        let (stop_tx, mut stop_rx) = watch::channel(false);
        let auto_backup = autobackup::AutoBackup::new(state.clone());
        let app = app
            .merge(background::router(state.clone(), background.clone()))
            .merge(links::router(state.clone(), background.clone()))
            .merge(own_apps::router(state.clone(), background.clone(), own_apps.clone()))
            .merge(delivery::router(state.clone(), delivery.clone()))
            // The events socket (`ws::events`) counts a client's stream as a remote reader of notifications.
            .layer(axum::Extension(delivery.clone()))
            .merge(service::router(state.clone(), self.services.clone()))
            .merge(surfaces::router(state.clone()))
            .merge(engines::router(state.clone(), self.engines.clone()))
            .layer(axum::Extension(self.engines.clone()))
            // A capability's event stream (`api::cap_call`) ends when the host stops instead of holding the drain.
            .layer(axum::Extension(api::StopSignal(stop_rx.clone())))
            .merge(dataapi::router(state.clone()))
            .merge(removed_apps::router(state.clone()))
            .merge(logs_api::router(state.clone()))
            .merge(backup::router(state.clone()))
            .merge(autobackup::router(auto_backup.clone()))
            .merge(restore::router(state.clone()))
            .merge(widgetrt::router(state.clone()))
            .merge(proactive::router(state.clone()))
            .merge(live_entries::router(state.clone()))
            .merge(bgwork::router(state.clone()))
            .merge(usage::router(state.clone()))
            .merge(shareddata::router(state.clone()))
            .merge(made_access::router(state.clone()))
            .merge(relay::router(state.clone()))
            .merge(channels::router(state.clone()))
            .merge(remote::router(state.clone()))
            .layer(axum::middleware::from_fn(metrics::track_http))
            .layer(axum::middleware::from_fn(assets::gzip_middleware))
            .layer(axum::middleware::from_fn(move |request: axum::extract::Request, next: axum::middleware::Next| {
                // Runtime probes a request starts belong to this host and end with its shutdown, not another's.
                acp_registration::proc_guard::on_behalf(probes, next.run(request))
            }))
            .layer(cors);

        state.relay.set_router(app.clone());

        relay::spawn(state.clone(), stop_rx.clone());
        // Channels (channels/): one poll loop per chat platform, idle until its channel is turned on.
        channels::spawn(state.clone(), stop_rx.clone());
        // Housekeeping (housekeeping.rs): requests expire on time; portals refresh and expired tokens go every ~10 minutes.
        housekeeping::spawn(state.clone(), stop_rx.clone());
        // An access that was for a while (access.rs): what it opened ends when it does.
        access::spawn(state.clone(), stop_rx.clone());
        // The personal portal (local_portal.rs): started with the host when `personal_portal` is on, stopped with it.
        local_portal::spawn(state.clone(), stop_rx.clone());
        // Data protection: the daily retention job. The first sweep is `spawn_migration`'s (below); the hourly check starts an
        // hour later.
        {
            let s = state.clone();
            let mut stop = stop_rx.clone();
            tokio::spawn(async move {
                let mut tick = retention_ticker();
                loop {
                    tokio::select! {
                        _ = tick.tick() => {}
                        _ = stop.changed() => break,
                    }
                    if s.protection.is_unlocked() && retention::due(&s, mini_contract::now_ms()) {
                        let s2 = s.clone();
                        // The other classes still ran; the failed ones are tried at the next daily sweep. Say why in the log.
                        let sweep = move || {
                            let swept = retention::sweep(&s2, mini_contract::now_ms());
                            damage::look(&s2);
                            swept
                        };
                        if let Ok(Err(e)) = tokio::task::spawn_blocking(sweep).await {
                            tracing::warn!(error = %e.message, "retention sweep failed");
                        }
                    }
                }
            });
        }
        // Automatic backups (autobackup.rs): off until the person turns them on; looks once an hour at most.
        auto_backup.spawn(stop_rx.clone());
        // Routines: one task, woken at most once a minute (schedule.rs).
        let scheduler = schedule::Scheduler::new(state.clone());
        scheduler.spawn(stop_rx.clone());
        // Auto-safe app updates (updates.rs): a pass 1 minute after start, then every 30 minutes.
        updates::spawn(state.clone(), stop_rx.clone());
        // Mini's own new-version check (app_update.rs): a notice, off by a setting, quiet offline.
        app_update::spawn(state.clone(), stop_rx.clone());
        // Widgets (AK19): the watched ones refresh, within their budgets.
        widgetrt::spawn(state.clone(), stop_rx.clone());
        // Proactive top-bar activities (AK18): triggers on the event stream start ordinary island activities.
        proactive::spawn(state.clone(), stop_rx.clone());
        // The live entries (CONTRACT § 3.11): what an earlier Mini kept comes back, and what changes is written.
        live_entries::spawn(state.clone(), stop_rx.clone());
        // Services and background tasks (AK11): triggers, within their budgets, while Mini is alive.
        bgwork::spawn(state.clone(), stop_rx.clone());
        // Personal boards' bot work (botwork.rs): Team board's driver, woken when a local workspace's board changes.
        botwork::spawn_personal(state.clone(), stop_rx.clone());
        // Remote control plane (`dev.mini.remote`): coalesced live updates for docked, pop-out and paired remotes.
        remote::spawn(state.clone(), stop_rx.clone());
        // Native notifications (P3d): follows host events, decides, hands the result to the desktop's sink.
        delivery.spawn(stop_rx.clone());
        // After the notifications listen: both may have something to say (damage.rs).
        damage::at_start(&state);
        spawn_migration(state.clone());
        // Helpers die with their app (stop/disable/uninstall) and with the host.
        self.services.watch(state.clone(), stop_rx.clone());
        self.engines.watch(state.clone(), stop_rx.clone());
        let services = self.services.clone();
        let engines = self.engines.clone();
        let mcp_hub = state.mcp.clone();
        let relay_state = state.clone();
        let stopping_environments = self.environments.clone();
        let sidebar_state = state.clone();
        let mut stop_seen = stop_rx.clone();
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
            let mut server = std::pin::pin!(std::future::IntoFuture::into_future(server));
            // The server runs until the stop (or ends by itself on an error).
            let ended = tokio::select! {
                r = &mut server => Some(r),
                () = stop_requested(&mut stop_seen) => None,
            };
            // From the stop, the drain (environments, relay, then open connections) gets `STOP_DRAIN`, so one hung request
            // cannot hold the exit. Helpers and terminals end at the same time, not after the drain.
            let drain = async {
                match ended {
                    Some(r) => r,
                    None => tokio::time::timeout(STOP_DRAIN, server).await.unwrap_or_else(|_| {
                        tracing::warn!(after = ?STOP_DRAIN, "open requests did not finish; stopping without them");
                        Ok(())
                    }),
                }
            };
            let helpers = async {
                let rows = sidebar_state.clone();
                let kills = tokio::task::spawn_blocking(move || {
                    sidebar::flush_all_dirty(&rows); // first: the drain below may run out of time
                    services.kill_all_now();
                    engines.kill_all_now();
                    mcp_hub.kill_all_now();
                    // Only this host's runtime process groups: SIGTERM, `proc_guard::GRACE`, then SIGKILL.
                    acp_registration::proc_guard::end_host(probes);
                });
                if !mini_caps::pty::PtyManager::global().shutdown_profile(&profile).await {
                    tracing::warn!("timed out waiting for terminal sessions to shut down");
                }
                let _ = kills.await;
            };
            let (r, ()) = tokio::join!(drain, helpers);
            let _ = tokio::task::spawn_blocking(move || sidebar::flush_all_dirty(&sidebar_state)).await; // what the last requests changed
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
            engines: self.engines,
            own_apps,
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
    engines: Arc<engines::Engines>,
    own_apps: Arc<own_apps::OwnApps>,
}

pub(crate) const REOPEN_SETTING: &str = "general.reopenWindowsAndTabs";

fn reopen_windows_and_tabs(state: &state::HostState) -> mini_contract::MiniResult<bool> {
    Ok(state.store.setting_get(REOPEN_SETTING)?.and_then(|v| v.as_bool()).unwrap_or(true))
}

impl RunningHost {
    /// Attach after the window exists. The provider can hold host handles, so never retain it strongly.
    pub fn attach_desktop_capabilities<T: mini_contract::desktop_capabilities::Provider + 'static>(
        &self,
        provider: &Arc<T>,
    ) -> anyhow::Result<()> {
        anyhow::ensure!(self.state.role == "desktop", "Only a desktop host can attach a window.");
        let weak = Arc::downgrade(provider);
        self.state.desktop_capabilities.set(weak)
            .map_err(|_| anyhow::anyhow!("The desktop is already attached."))
    }

    /// The page engines (the desktop tells them when the app comes to the foreground and asks for a warm start).
    pub fn engines(&self) -> engines::WebviewRouter {
        engines::WebviewRouter(self.engines.clone())
    }
    /// Register the desktop's zero-copy GPU presenter for native 120Hz CEF Chromium surfaces.
    pub fn set_cef_presenter(&self, p: Arc<dyn engines::cef::CefSurfacePresenter>) {
        self.engines.set_cef_presenter(p);
    }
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
    /// Fledge's standalone apps (satellites) and their beats: the desktop asks how many are open
    /// ([`own_apps::OwnApps::live_count`]) to keep its engine running for them.
    pub fn own_apps(&self) -> Arc<own_apps::OwnApps> {
        self.own_apps.clone()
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
    /// For tests: Labs "Stain" on or off, as the shell's switch stores it (`labsStain` in the first-party Agent's settings),
    /// without installing the bundled Agent.
    #[doc(hidden)]
    pub fn set_stain_lab(&self, on: bool) -> mini_contract::MiniResult<()> {
        let ns = "core:app-settings";
        let mut stored = self.state.store.kv_get(ns, stain_origins::AGENT_APP)?.unwrap_or_else(|| serde_json::json!({}));
        stored[stain_origins::LAB_KEY] = serde_json::json!(on);
        self.state.store.kv_set(ns, stain_origins::AGENT_APP, &stored)?;
        stain_origins::settings_changed(&self.state, stain_origins::AGENT_APP);
        Ok(())
    }
    /// For tests: what an app's own server may take, smaller than the real limits.
    #[doc(hidden)]
    pub fn set_service_room(&self, room: service::Room) {
        self.state.services.set_room(room);
    }
    /// For tests: everything Labs Stain's origin index keeps, as `(run key, token, site)` (stain_origins.rs).
    #[doc(hidden)]
    pub fn stain_origins_dump(&self) -> Vec<(String, String, String)> {
        stain_origins::dump(&self.state).into_iter().map(|(k, o)| (k, o.token, o.source)).collect()
    }
    /// For tests: the run keys Labs Stain's origin index keeps in the database (kv `core:stain-origins`).
    #[doc(hidden)]
    pub fn stain_origins_stored(&self) -> Vec<String> {
        stain_origins::stored_keys(&self.state)
    }
    /// For tests: the housekeeping pass of Labs Stain's origin index (forgets in the database what is past a day).
    #[doc(hidden)]
    pub fn stain_origins_sweep(&self) {
        stain_origins::sweep(&self.state)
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
    /// For tests: how long a file must keep its size before it counts as arrived, for schedules set from now on.
    #[doc(hidden)]
    pub fn set_arrival_settle(&self, ms: i64) {
        self.state.watching.set_settle(ms)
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

/// The port this profile's window is at home on. The window keeps things on its own address (the apps left open, the text
/// size, how the sidebar was left), so an address with another port starts as if Mini were new. The first port a profile
/// got is remembered and tried first; when something else has it once, the next start is home again.
async fn bind_home(profile: &std::path::Path, port: u16) -> anyhow::Result<tokio::net::TcpListener> {
    let file = profile.join("port");
    let home = std::fs::read_to_string(&file).ok().and_then(|s| s.trim().parse::<u16>().ok()).filter(|p| *p >= 1024);
    if let Some(home) = home {
        match tokio::net::TcpListener::bind(("127.0.0.1", home)).await {
            Ok(l) => return Ok(l),
            Err(e) => tracing::warn!(port = home, error = %e, "Mini's usual port is taken; starting on another one this time"),
        }
    }
    let l = bind(port).await?;
    if home.is_none() {
        if let Err(e) = std::fs::write(&file, l.local_addr()?.port().to_string()) {
            tracing::warn!(error = %e, "could not remember Mini's port");
        }
    }
    Ok(l)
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
    let Ok(store) = mini_store::Store::look(&db) else {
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

/// How long open requests (and the environment and relay shutdown before them) get after the stop. Below the binary's own
/// 5 s forced exit after the first signal (`STOP_TIMEOUT` in `crates/mini/src/main.rs`), so a stop ends cleanly first.
const STOP_DRAIN: Duration = Duration::from_millis(2500);

/// Namespace rule (apps::check_namespace): an install of a `dev.mini.*` id that did not come from Mini is turned off, never
/// deleted. Runs in `build()`, before the router, the relay, the gateway or `runtime.json` exist.
fn quarantine_at_start(state: &HostState) {
    match apps::quarantine_namespace_violations(state) {
        Ok(off) if !off.is_empty() => tracing::warn!(apps = ?off, "turned off installs that use Mini's reserved names"),
        Err(e) => tracing::warn!(error = %e.message, "namespace check at startup failed"),
        _ => {}
    }
}

/// The hourly retention check. The first tick is an hour from now (`spawn_migration` runs the first sweep, at start and at
/// unlock), and a late tick is not made up with a burst.
fn retention_ticker() -> tokio::time::Interval {
    let every = Duration::from_secs(3600);
    let mut tick = tokio::time::interval_at(tokio::time::Instant::now() + every, every);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    tick
}

/// Resolves once the stop flag is set (or every sender is gone).
async fn stop_requested(stop: &mut watch::Receiver<bool>) {
    while !*stop.borrow_and_update() {
        if stop.changed().await.is_err() {
            return;
        }
    }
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
        let mut look = false;
        match s.protection.migrate(&s.store, mini_seal::migrate::DEFAULT_BATCH, None, &progress) {
            Ok((done, report)) => {
                if done {
                    s.emit(mini_contract::Event::new("dataProtection.progress", serde_json::json!({ "done": true, "report": report })));
                }
            }
            Err(e) => {
                tracing::warn!(error = %e.message, "sealing existing data stopped; it resumes at the next start");
                look = true;
            }
        }
        if retention::due(&s, mini_contract::now_ms()) {
            look = true;
            if let Err(e) = retention::sweep(&s, mini_contract::now_ms()) {
                tracing::warn!(error = %e.message, "retention sweep failed; the next daily sweep tries again");
            }
        }
        if look {
            damage::look(&s);
        }
    });
}

#[cfg(test)]
mod boot_tests {
    use super::*;
    use crate::apps::{begin_install, local_package_bytes, InstallOutcome};
    use mini_contract::{Scope, ScopeKind};
    use tokio::io::AsyncWriteExt;

    /// A profile whose keys survive between two builds (the memory keystore is new every build).
    fn builder(dir: &std::path::Path) -> HostBuilder {
        HostBuilder::new(dir.join("profile")).os_keystore(mini_seal::osstore::KeyFileStore::new(dir.join("kf"))).port(0).ui_dir(None)
    }

    /// Boot order: a `dev.mini.*` install recorded from somewhere other than Mini is already off when `build()` returns,
    /// before the router, the relay, the gateway or runtime.json exist. It is kept, not removed.
    #[test]
    fn a_reserved_name_install_from_elsewhere_is_off_before_anything_is_served() {
        let dir = tempfile::tempdir().unwrap();
        let user = Scope { kind: ScopeKind::User, id: None };
        {
            let host = builder(dir.path()).build().unwrap();
            let bytes = local_package_bytes("dev.mini.notes").unwrap();
            let InstallOutcome::Installed(app) = begin_install(&host.state, bytes, user.clone(), "local", false, true).unwrap() else {
                panic!("install")
            };
            let mut forged = *app;
            forged.source = "portal:acct_1".into();
            host.state.store.app_upsert(&forged).unwrap();
            assert!(host.state.store.app_get("dev.mini.notes", &user).unwrap().unwrap().enabled);
        }
        let host = builder(dir.path()).build().unwrap();
        let app = host.state.store.app_get("dev.mini.notes", &user).unwrap().expect("kept");
        assert!(!app.enabled, "turned off during build(), before serve()");
        assert_eq!(app.source, "portal:acct_1");
    }

    /// A request whose body never arrives cannot hold the stop: it ends within `STOP_DRAIN` (plus a margin) and
    /// runtime.json is removed. Before, the stop waited for the request for ever.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_hung_request_does_not_hold_the_stop() {
        let dir = tempfile::tempdir().unwrap();
        let host = builder(dir.path()).write_runtime_file(true).build().unwrap();
        let runtime = host.state.profile.join("runtime.json");
        let running = host.serve().await.unwrap();
        assert!(runtime.exists());
        let mut conn = tokio::net::TcpStream::connect(running.addr).await.unwrap();
        let head = format!(
            "POST /api/v1/actions/invoke HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{{\"a\":",
            running.shell_token
        );
        conn.write_all(head.as_bytes()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
        let started = Instant::now();
        tokio::time::timeout(Duration::from_secs(10), running.stop()).await.expect("the stop finished").unwrap();
        let took = started.elapsed();
        assert!(took < STOP_DRAIN + Duration::from_millis(1500), "stop took {took:?}");
        assert!(!runtime.exists(), "runtime.json is removed");
        drop(conn);
    }

    /// Two hosts in one process: stopping one leaves the other's runtime probe running, and stopping that one ends it.
    /// Before, the first host's shutdown could end every host's probes (the `SERVING` count only hid it).
    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn stopping_one_host_leaves_another_hosts_probe_running() {
        use crate::acp_registration::proc_guard::tests::{alive, fake_runtime, gone_within, read_pid};
        let (dir_a, dir_b, bin) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let a = builder(dir_a.path()).write_runtime_file(false).build().unwrap().serve().await.unwrap();
        let host_b = builder(dir_b.path()).write_runtime_file(false).build().unwrap();
        let row = serde_json::to_value(fake_runtime(bin.path(), "/bin/sleep 20")).unwrap();
        host_b.state.store.kv_set(api::ACP_NS, "acp_fake", &row).unwrap();
        let b = host_b.serve().await.unwrap();
        // The fake runtime never speaks ACP, so B's check stays in flight with its grandchild running.
        let mut conn = tokio::net::TcpStream::connect(b.addr).await.unwrap();
        let head = format!(
            "POST /api/v1/models/acp/acp_fake/check HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{{}}",
            b.shell_token
        );
        conn.write_all(head.as_bytes()).await.unwrap();
        let pid = read_pid(&bin.path().join("acp.pid")).await;
        let before = alive(pid);
        a.stop().await.unwrap();
        let after = alive(pid);
        eprintln!("host B's probe alive: before host A stops {}, after {}", u8::from(before), u8::from(after));
        b.stop().await.unwrap();
        let gone = gone_within(pid, Duration::from_secs(3)).await;
        unsafe { libc::kill(pid, libc::SIGKILL) };
        drop(conn);
        assert!(before, "the probe was running");
        assert!(after, "host A's shutdown ended host B's probe");
        assert!(gone, "host B's probe outlived its shutdown");
    }

    /// The hourly retention check first fires an hour after start (the first sweep is `spawn_migration`'s), and a late
    /// tick is not made up with a burst.
    #[tokio::test(start_paused = true)]
    async fn the_retention_check_starts_an_hour_in_and_never_bursts() {
        let hour = Duration::from_secs(3600);
        let mut tick = retention_ticker();
        let t0 = tokio::time::Instant::now();
        tick.tick().await;
        assert_eq!(t0.elapsed(), hour, "no tick at start");
        tokio::time::advance(3 * hour).await;
        tick.tick().await; // the late one, once
        let t1 = tokio::time::Instant::now();
        tick.tick().await;
        assert_eq!(t1.elapsed(), hour, "the next is a full hour later, not a catch-up");
    }

    #[tokio::test]
    async fn the_stop_wait_sees_a_stop_sent_before_it_started() {
        let (tx, mut rx) = watch::channel(false);
        tx.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(1), stop_requested(&mut rx)).await.expect("resolves at once");
    }

    /// W2c(b): `serve()` registered the host as serving before `write_runtime(..)?`, so a serve that failed there left
    /// a host registered forever. It then owned every runtime group started outside a host's scope, and those groups
    /// outlived every other host's stop.
    #[cfg(unix)]
    #[test]
    fn a_serve_that_fails_leaves_no_host_registered() {
        use crate::acp_registration::proc_guard::{end_host, lead_group, track, HostKey};
        const ALONE: &str = "MINI_TEST_FAILED_SERVE_ALONE";
        if std::env::var_os(ALONE).is_none() {
            // The registry is process-wide and other tests serve hosts at the same time: run in a process of its own.
            let out = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "boot_tests::a_serve_that_fails_leaves_no_host_registered", "--test-threads=1", "--nocapture"])
                .env(ALONE, "1")
                .output()
                .unwrap();
            let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
            assert!(out.status.success() && text.contains("1 passed"), "{text}");
            return;
        }
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        runtime.block_on(async {
            let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
            let other = builder(b.path()).write_runtime_file(false).build().unwrap();
            let other = HostKey::of(&other.state.acp_sessions);
            let host = builder(a.path()).write_runtime_file(true).build().unwrap();
            // runtime.json cannot be written: a folder that is not empty holds its name.
            std::fs::create_dir_all(a.path().join("profile").join("runtime.json").join("x")).unwrap();
            assert!(host.serve().await.is_err());

            // A group started outside any host's scope. With no host serving it has no owner, so any host's stop ends it;
            // had the failed host stayed registered, it would be the sole owner and this stop would leave the group running.
            let mut command = tokio::process::Command::new("sleep");
            command.arg("30").kill_on_drop(true);
            lead_group(&mut command);
            let mut child = command.spawn().unwrap();
            let _group = track(child.id());
            let ended = end_host(other);
            eprintln!("groups ended by another host's stop after a failed serve: {ended}");
            assert_eq!(ended, 1, "the failed host is still registered and owns the group");
            tokio::time::timeout(Duration::from_secs(5), child.wait()).await.expect("the group ended").unwrap();
        });
    }
}
