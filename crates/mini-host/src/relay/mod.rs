//! Host-owned relay service. UI removal cannot stop or remove this engine.
mod config;
pub(crate) mod credentials;
mod devices;
pub mod dns;
pub mod link;
mod login;
pub(crate) mod gateway;
mod power;
pub mod provisioning;
mod registry;
mod rpc;
mod sandbox;
pub mod sessions;
pub mod tunnel;
pub mod warp;

use crate::{
    auth::Caller,
    error::{err, ApiError, ApiResult},
    state::S,
};
use axum::{
    extract::{Path, State},
    routing::{delete, get, post},
    Json, Router,
};
use config::{direct_origin, Config};
use mini_contract::ErrorCode;
use serde_json::{json, Value};
use std::{
    net::SocketAddr,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::task::JoinHandle;
use tunnel::{TunnelConfig, TunnelManager, TunnelMode, TunnelPhase, TunnelProtocol};
use zeroize::Zeroizing;

pub struct Relay {
    operation: tokio::sync::Mutex<()>,
    router: Mutex<Option<Router>>,
    runtime: Mutex<Option<Runtime>>,
    token: Mutex<Zeroizing<String>>,
    error: Mutex<Option<String>>,
    starting: AtomicBool,
    /// Starting with Mini did not work yet and is tried again by itself ([`start_until_up`]).
    retrying: AtomicBool,
    /// Wakes the status loop ([`spawn`]): the relay started or stopped, or its tunnel's phase or address moved.
    changed: Arc<tokio::sync::Notify>,
    sessions: Mutex<sessions::Sessions>,
    /// Wrong sign-in answers, counted for the whole host.
    login_throttle: login::Throttle,
    cancel: tokio::sync::watch::Sender<()>,
    credentials: Arc<credentials::Credentials>,
    awake: Mutex<Option<power::KeepAwake>>,
    awake_error: Mutex<Option<String>>,
    session_epoch: AtomicU64,
    registry: Arc<registry::Registry>,
    /// The relay mode read when the tunnel was last online: the offline record reuses it, so the idle tick reads no config.
    registry_mode: Mutex<String>,
    /// Tests only: pretend a tunnel is running at this origin so the real gateway guard can be driven over HTTP.
    #[cfg(test)]
    pub(crate) url_override: Mutex<Option<String>>,
    /// Tests only: the port a test serves the gateway on, standing in for the running gateway's.
    #[cfg(test)]
    gateway_port_override: Mutex<Option<u16>>,
    /// Tests only: how many times the status loop ran its sync pass.
    #[cfg(test)]
    status_passes: AtomicU64,
}

impl Relay {
    pub(crate) fn new(
        profile: &std::path::Path,
        store: &mini_store::Store,
        backend: Arc<dyn mini_seal::OsKeyStore>,
    ) -> anyhow::Result<Self> {
        let credentials = Arc::new(credentials::Credentials::new(profile, backend)?);
        let (token, error) = match credentials.load(store) {
            Ok(token) => (token, None),
            Err(error) => (Zeroizing::new(String::new()), Some(error.to_string())),
        };
        Ok(Self {
            operation: Default::default(),
            router: Default::default(),
            runtime: Default::default(),
            token: Mutex::new(token),
            error: Mutex::new(error),
            starting: AtomicBool::new(false),
            retrying: AtomicBool::new(false),
            changed: Default::default(),
            sessions: Default::default(),
            login_throttle: Default::default(),
            cancel: tokio::sync::watch::channel(()).0,
            registry: Arc::new(registry::Registry::new(credentials.clone(), store)),
            registry_mode: Mutex::new("quick".into()),
            credentials,
            awake: Default::default(),
            awake_error: Default::default(),
            session_epoch: AtomicU64::new(0),
            #[cfg(test)]
            url_override: Default::default(),
            #[cfg(test)]
            gateway_port_override: Default::default(),
            #[cfg(test)]
            status_passes: Default::default(),
        })
    }

    /// Mint or reuse a session-owned `/_relay/assets/{grant}/...` grant for a live Relay session token hash.
    pub(crate) fn asset_grant_reusable_for_owner(&self, owner: &str, package: &str) -> Option<String> {
        self.sessions.lock().ok()?.asset_grant_reusable_for_owner(owner, package)
    }
}

struct Starting<'a>(&'a AtomicBool, &'a tokio::sync::Notify);
impl Drop for Starting<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Relaxed);
        self.1.notify_one();
    }
}

/// How the gateway is reached: through a tunnel Mini starts, or (direct mode) at the deployer's own https origin.
enum Transport {
    Tunnel(TunnelManager),
    Direct(String),
}

impl Transport {
    fn tunnel(&self) -> Option<&TunnelManager> {
        match self {
            Self::Tunnel(tunnel) => Some(tunnel),
            Self::Direct(_) => None,
        }
    }

    /// A direct gateway is up for as long as it runs: there is no connector to wait for.
    fn is_up(&self) -> bool {
        self.tunnel().is_none_or(|t| t.status().0.is_up())
    }

    fn public_url(&self) -> Option<String> {
        match self {
            Self::Tunnel(tunnel) => tunnel.public_url_fast(),
            Self::Direct(origin) => Some(origin.clone()),
        }
    }
}

struct Runtime {
    transport: Transport,
    gateway: JoinHandle<()>,
    _provisioning: Option<provisioning::ProvisioningProxy>,
    port: u16,
}

impl Drop for Runtime {
    fn drop(&mut self) {
        self.gateway.abort();
    }
}

impl Relay {
    pub(crate) fn session_epoch(&self) -> u64 {
        self.session_epoch.load(Ordering::SeqCst)
    }

    pub(crate) fn set_router(&self, router: Router) {
        *self.router.lock().unwrap() = Some(router);
    }
    pub(crate) fn release_router(&self) {
        self.router.lock().unwrap().take();
    }

    fn config(&self, state: &S) -> anyhow::Result<Config> {
        let v = state
            .store
            .setting_get("relay.config")
            .map_err(|e| anyhow::anyhow!(e.message))?;
        Ok(v.map(serde_json::from_value)
            .transpose()?
            .unwrap_or_default())
    }

    pub async fn public_url(&self) -> Option<String> {
        #[cfg(test)]
        if let Some(url) = self.url_override.lock().unwrap().clone() {
            return Some(url);
        }
        self.runtime.lock().unwrap().as_ref().and_then(|r| r.transport.public_url())
    }

    /// The loopback port the gateway listens on while the relay runs: the link dials it for WebSocket streams, so
    /// they pass the same guard as a socket opened through the tunnel.
    pub(crate) fn gateway_port(&self) -> Option<u16> {
        #[cfg(test)]
        if let Some(port) = *self.gateway_port_override.lock().unwrap() {
            return Some(port);
        }
        self.runtime.lock().unwrap().as_ref().map(|r| r.port)
    }

    fn snapshot(&self, state: &S) -> anyhow::Result<Value> {
        let config = self.config(state)?;
        let sign_in = gateway::sign_in_state(state);
        let runtime = self.runtime.lock().unwrap();
        let tunnel = runtime
            .as_ref()
            .and_then(|r| r.transport.tunnel())
            .map(|t| t.snapshot());
        let direct = runtime
            .as_ref()
            .and_then(|r| match &r.transport {
                Transport::Direct(origin) => Some(origin.clone()),
                Transport::Tunnel(_) => None,
            });
        let error = self
            .error
            .lock()
            .unwrap()
            .clone()
            .or_else(|| tunnel.as_ref().and_then(|s| s.error.clone()));
        // What goes on by itself is never only an error: the page has to offer "Turn off".
        let coming = tunnel.as_ref().is_some_and(|s| matches!(s.phase, TunnelPhase::Starting | TunnelPhase::Reconnecting));
        let phase = if coming || self.starting.load(Ordering::Relaxed) || self.retrying.load(Ordering::Relaxed) {
            "starting"
        } else if error.is_some() {
            "error"
        } else if direct.is_some() {
            "running"
        } else {
            match tunnel.as_ref().map(|s| s.phase) {
                Some(TunnelPhase::Running) => "running",
                Some(TunnelPhase::Failed) => "error",
                _ => "stopped",
            }
        };
        Ok(json!({"config":config,"status": {
            "state":phase,"url":tunnel.as_ref().and_then(|s| s.public_url.clone()).or(direct),"error":error,
            "logs":tunnel.as_ref().map(|s| s.logs.clone()).unwrap_or_default(),
            // What the sign-in page shows (gateway.rs `sign_in_state`), so `mini setup` can say what stands in the way.
            "signIn":sign_in,
            "tokenConfigured":!self.token.lock().unwrap().is_empty(),
            "originPort":runtime.as_ref().map(|r| r.port).unwrap_or(config.origin_port),
            "sessions":self.sessions.lock().unwrap().count(),
            "keepAwakeActive":self.awake.lock().unwrap().is_some(),
            "keepAwakeError":self.awake_error.lock().unwrap().clone(),
            "supportsSse":config.mode == "named"
        },"capabilities":{
            "cloudflaredAvailable": true,
            "keepAwakeSupported":power::SUPPORTED,
            // Named tunnels run inside a process network sandbox that exists only on macOS.
            "namedSupported":cfg!(target_os = "macos"),
            "dnsProtocols":["auto","udp","tcp","doh","http3"],"tunnelProtocols":["auto","quic","http2"],
            "reason":"Cloudflared is bootstrapped privately when needed. Scoped DNS covers relay edge addresses and quick provisioning; ancillary connector diagnostics may use system DNS. This is not WARP or a system VPN. Quick tunnels do not support SSE."
        }}))
    }

    async fn start(&self, state: &S) -> anyhow::Result<()> {
        let cancelled = self.cancel.subscribe();
        let _operation = self.operation.lock().await;
        self.start_locked(state, cancelled).await
    }

    async fn start_locked(
        &self,
        state: &S,
        mut cancelled: tokio::sync::watch::Receiver<()>,
    ) -> anyhow::Result<()> {
        if self.runtime.lock().unwrap().as_ref().is_some_and(|r| r.transport.is_up()) {
            return Ok(());
        }
        // A named connector or a direct address can restart at the same public origin without replacing devices.
        // Quick connectors receive a different hostname and must pair again.
        self.stop_runtime_locked(state, self.config(state)?.mode == "quick")
            .await;
        self.starting.store(true, Ordering::Relaxed);
        self.changed.notify_one();
        let _starting = Starting(&self.starting, &self.changed);
        let result = tokio::select! {
            biased;
            _ = cancelled.changed() => Err(anyhow::anyhow!("Relay startup cancelled.")),
            result = self.prepare(state) => result,
        };
        match result {
            Ok(runtime) => {
                *self.runtime.lock().unwrap() = Some(runtime);
                Ok(())
            }
            Err(e) => {
                let error = tunnel::scrub(&format!("{e:#}"), &self.token.lock().unwrap());
                tracing::warn!(error = %error, "relay startup failed");
                *self.error.lock().unwrap() = Some(error.clone());
                Err(anyhow::anyhow!(error))
            }
        }
    }

    async fn prepare(&self, state: &S) -> anyhow::Result<Runtime> {
        let config = self.config(state)?;
        config.validate()?;
        if config.mode == "direct" {
            return self.prepare_direct(state, &config).await;
        }
        let mode = if config.mode == "quick" {
            TunnelMode::Quick
        } else {
            let token = self.token.lock().unwrap().to_string();
            anyhow::ensure!(
                !token.is_empty(),
                "Enter your named tunnel token in Mini Relay settings."
            );
            TunnelMode::Named {
                token,
                public_url: format!("https://{}", config.public_hostname.to_ascii_lowercase()),
            }
        };
        ensure_separate_port(state, &config)?;
        let binary = tunnel::ensure_cloudflared(&state.profile, None).await?;
        let mut edge_addrs = Vec::new();
        let mut provisioning = None;
        if config.dns_enabled || config.mode == "named" {
            let engine = dns_engine(&config)?;
            for name in ["region1.v2.argotunnel.com", "region2.v2.argotunnel.com"] {
                if config.dns_enabled {
                    let result = engine.resolve(name).await?;
                    edge_addrs.extend(
                        result
                            .addresses
                            .into_iter()
                            .map(|ip| SocketAddr::new(ip, 7844)),
                    );
                } else {
                    edge_addrs.extend(tokio::net::lookup_host((name, 7844)).await?);
                }
            }
            anyhow::ensure!(
                !edge_addrs.is_empty(),
                "Cloudflare DNS returned no tunnel edge addresses."
            );
            if config.mode == "quick" {
                let ips = engine.resolve("api.trycloudflare.com").await?.addresses;
                provisioning = Some(provisioning::ProvisioningProxy::start(ips).await?);
            }
        }
        let (listener, port, app) = self.bind_gateway(state, &config).await?;
        let protocol = match config.tunnel_protocol.as_str() {
            "quic" => TunnelProtocol::Quic,
            "http2" => TunnelProtocol::Http2,
            _ => TunnelProtocol::Auto,
        };
        let tunnel = TunnelManager::start(TunnelConfig {
            binary,
            profile_dir: state.profile.clone(),
            origin_port: port,
            protocol,
            mode,
            edge_addrs,
            quick_service: provisioning.as_ref().map(|p| p.addr()),
        })
        .await?;
        tunnel.notify_status(self.changed.clone());
        Ok(Runtime {
            transport: Transport::Tunnel(tunnel),
            gateway: serve_gateway(listener, app),
            _provisioning: provisioning,
            port,
        })
    }

    /// Direct mode: no connector, DNS or sandbox. Only the loopback gateway starts; the deployer's own reverse proxy
    /// forwards to it and the guard compares Host and Origin with the configured address.
    async fn prepare_direct(&self, state: &S, config: &Config) -> anyhow::Result<Runtime> {
        let origin = direct_origin(&config.public_url)?;
        ensure_separate_port(state, config)?;
        let (listener, port, app) = self.bind_gateway(state, config).await?;
        Ok(Runtime {
            transport: Transport::Direct(origin),
            gateway: serve_gateway(listener, app),
            _provisioning: None,
            port,
        })
    }

    async fn bind_gateway(
        &self,
        state: &S,
        config: &Config,
    ) -> anyhow::Result<(tokio::net::TcpListener, u16, Router)> {
        let listener =
            tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, config.origin_port))
                .await
                .map_err(|e| {
                    anyhow::anyhow!("Cannot bind relay gateway port {}: {e}", config.origin_port)
                })?;
        let port = listener.local_addr()?.port();
        let host = self
            .router
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| anyhow::anyhow!("Mini host is not ready."))?;
        // Everything behind gateway::guard, plus the JSON RPC socket that dispatches into the same guarded router.
        Ok((listener, port, rpc::router(state.clone(), host)))
    }

    pub async fn stop(&self, state: &S) {
        self.cancel.send_replace(());
        let _operation = self.operation.lock().await;
        self.stop_locked(state).await;
    }

    async fn stop_locked(&self, state: &S) {
        self.stop_runtime_locked(state, true).await;
    }

    async fn stop_runtime_locked(&self, state: &S, revoke: bool) {
        self.awake.lock().unwrap().take();
        let runtime = self.runtime.lock().unwrap().take();
        if let Some(mut runtime) = runtime {
            runtime.gateway.abort();
            if let Transport::Tunnel(tunnel) = &mut runtime.transport {
                let _ = tunnel.stop().await;
            }
        }
        if revoke {
            self.sessions.lock().unwrap().clear(state);
        }
        self.starting.store(false, Ordering::Relaxed);
        *self.error.lock().unwrap() = None;
        self.changed.notify_one();
    }

    /// Publish the tunnel's address to the persistent-link registry when it changes (no-op while the link is off).
    fn sync_registry(&self, state: &S) {
        if !self.registry.enabled() {
            return;
        }
        // A direct address is the deployer's own, never published to the persistent-link registry.
        let status = self.runtime.lock().unwrap().as_ref().and_then(|r| r.transport.tunnel()).map(|t| t.status());
        let settling = self.starting.load(Ordering::Relaxed)
            || status.as_ref().is_some_and(|(phase, _)| matches!(phase, TunnelPhase::Starting | TunnelPhase::Reconnecting));
        let online = status.and_then(|(phase, url)| (phase == TunnelPhase::Running).then_some(url).flatten());
        // The config is a database read: only an online tunnel's record needs the current mode. Settling publishes
        // nothing, and an offline record (relay off, the common idle tick) says how the computer was last reachable.
        let mut mode = self.registry_mode.lock().unwrap();
        if online.is_some() {
            *mode = self.config(state).map(|c| c.mode).unwrap_or_else(|_| "quick".into());
        }
        self.registry.sync(state.store.clone(), online, settling, &mode);
    }

    fn sync_awake(&self, state: &S) {
        let runtime = self.runtime.lock().unwrap();
        let active = self.starting.load(Ordering::Relaxed) || runtime.as_ref().is_some_and(|r| r.transport.is_up());
        // The config is a database read: only an active relay, never the idle 250 ms tick, needs it.
        let enabled = active && self.config(state).is_ok_and(|c| c.prevent_sleep);
        let mut awake = self.awake.lock().unwrap();
        if !enabled {
            awake.take();
            *self.awake_error.lock().unwrap() = None;
        } else if awake.as_mut().is_none_or(|a| !a.is_active()) {
            awake.take();
            match power::KeepAwake::acquire() {
                Ok(assertion) => {
                    *awake = Some(assertion);
                    *self.awake_error.lock().unwrap() = None;
                }
                Err(_) => {
                    *self.awake_error.lock().unwrap() = Some(power::REFUSED.into());
                }
            }
        }
    }
}

const RELAY_ACTIVE_RECHECK: Duration = Duration::from_secs(5);

pub(crate) fn spawn(state: S, mut stop: tokio::sync::watch::Receiver<bool>) {
    let auto_state = state.clone();
    let mut auto_stop = stop.clone();
    let cancelled = state.relay.cancel.subscribe();
    tokio::spawn(async move {
        if auto_state
            .relay
            .config(&auto_state)
            .is_ok_and(|c| c.auto_start)
        {
            tokio::select! {
                biased;
                _ = auto_stop.changed() => {},
                _ = start_until_up(&auto_state, cancelled) => {},
            }
        }
    });
    tokio::spawn(async move {
        // Event-driven: start, stop and every tunnel phase or address change wake this loop. An idle relay sleeps
        // until one of them; an active one also looks every RELAY_ACTIVE_RECHECK for what has no event (the
        // registry heartbeat and retry, the keep-awake helper dying). Was a 1 s idle / 250 ms active timer.
        let mut was_active = false;
        loop {
            let active = state.relay.starting.load(Ordering::Relaxed) || state.relay.runtime.lock().unwrap().is_some();
            // Once more after going idle, so the registry hears the relay went offline.
            if active || was_active {
                #[cfg(test)]
                state.relay.status_passes.fetch_add(1, Ordering::Relaxed);
                state.relay.sync_awake(&state);
                state.relay.sync_registry(&state);
            }
            was_active = active;
            // A change while the pass ran left a permit, so the next wait returns at once.
            tokio::select! {
                biased;
                _ = stop.changed() => break,
                _ = state.relay.changed.notified() => {},
                _ = tokio::time::sleep(RELAY_ACTIVE_RECHECK), if active => {},
            }
        }
        state.relay.awake.lock().unwrap().take();
        state.relay.registry.shutdown(&state.store).await;
    });
}

fn ensure_separate_port(state: &S, config: &Config) -> anyhow::Result<()> {
    anyhow::ensure!(
        config.origin_port != state.port(),
        "Relay gateway must use a separate port from Mini."
    );
    Ok(())
}

fn serve_gateway(listener: tokio::net::TcpListener, app: Router) -> JoinHandle<()> {
    tokio::spawn(async move {
        if let Err(e) = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        {
            tracing::warn!(error = %e, "relay gateway stopped");
        }
    })
}

fn dns_engine(config: &Config) -> anyhow::Result<dns::DnsEngine> {
    let mut dns = dns::DnsConfig {
        protocol: serde_json::from_value(json!(config.dns_protocol))?,
        ..Default::default()
    };
    if config.dns_ipv6 {
        dns.nameservers = vec![
            "[2606:4700:4700::1111]:53".parse()?,
            "[2606:4700:4700::1001]:53".parse()?,
        ];
    }
    Ok(dns::DnsEngine::new(dns)?)
}

fn failure(e: impl std::fmt::Display) -> ApiError {
    err(ErrorCode::InvalidInput, e.to_string())
}

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/relay", get(read).put(update))
        .route("/api/v1/relay/start", post(start))
        .route("/api/v1/relay/stop", post(stop))
        .route("/api/v1/relay/test", post(test))
        .route("/api/v1/relay/warp/test", post(test_warp))
        .route("/api/v1/relay/pair", post(pair))
        .route("/api/v1/relay/sessions", get(list_sessions))
        .route("/api/v1/relay/sessions/{id}", delete(revoke_session))
        .route("/api/v1/relay/devices", get(list_devices))
        .route("/api/v1/relay/devices/{id}", delete(forget_device))
        .route("/api/v1/relay/link", get(registry::read_link).put(registry::update_link))
        .with_state(state)
}

async fn read(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(s.relay.snapshot(&s).map_err(failure)?))
}

async fn update(
    State(s): State<S>,
    c: Caller,
    Json(mut body): Json<Value>,
) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let cancelled = s.relay.cancel.subscribe();
    let _operation = s.relay.operation.lock().await;
    let token = body.as_object_mut().and_then(|o| o.remove("tunnelToken"));
    let config: Config = serde_json::from_value(body).map_err(failure)?;
    config.validate().map_err(failure)?;
    let auto_start = config.auto_start;
    let token = token
        .map(|v| {
            v.as_str()
                .map(String::from)
                .ok_or_else(|| failure("Tunnel token must be a string."))
        })
        .transpose()?;
    if let Some(t) = &token {
        if t.len() > 16384 || t.contains(['\0', '\r', '\n']) {
            return Err(failure("Invalid tunnel token."));
        }
    }
    let old = s.relay.config(&s).map_err(failure)?;
    let changed = old.connection_changed(&config) || token.is_some();
    let restart = (old.transport_changed(&config) || token.is_some())
        && s.relay.runtime.lock().unwrap().as_ref().is_some_and(|r| r.transport.is_up());
    if let Some(t) = token {
        let credentials = s.relay.credentials.clone();
        let store = s.store.clone();
        let t = Zeroizing::new(t);
        let t = tokio::task::spawn_blocking(move || {
            credentials.save(&store, &t)?;
            Ok::<_, anyhow::Error>(t)
        })
        .await
        .map_err(failure)?
        .map_err(failure)?;
        *s.relay.token.lock().unwrap() = t;
    }
    s.store.setting_set(
        "relay.config",
        &serde_json::to_value(config).map_err(failure)?,
    )?;
    if changed {
        s.relay.sessions.lock().unwrap().clear(&s);
        // A different connection is a different computer address; nothing remembered about the old one carries over.
        devices::clear(&s);
    }
    if restart {
        s.relay.stop_locked(&s).await;
        s.relay.start_locked(&s, cancelled).await.map_err(failure)?;
    }
    if !auto_start && s.relay.retrying.load(Ordering::Relaxed) {
        s.relay.cancel.send_replace(());
    }
    s.relay.sync_awake(&s);
    Ok(Json(s.relay.snapshot(&s).map_err(failure)?))
}

/// Starting with Mini can come before the network is there (the computer just woke or started), so it is tried again until it works or
/// the person starts or stops the relay themselves, or no longer wants it to start with Mini.
async fn start_until_up(state: &S, mut cancelled: tokio::sync::watch::Receiver<()>) {
    struct Retrying<'a>(&'a Relay);
    impl Drop for Retrying<'_> {
        fn drop(&mut self) {
            self.0.retrying.store(false, Ordering::Relaxed);
            self.0.changed.notify_one();
        }
    }
    let _done = Retrying(&state.relay);
    let mut wait = if cfg!(test) { Duration::from_millis(200) } else { Duration::from_secs(10) };
    loop {
        {
            let _operation = state.relay.operation.lock().await;
            let wanted = state.relay.config(state).is_ok_and(|c| c.auto_start);
            if !wanted || cancelled.has_changed().unwrap_or(true) || state.relay.start_locked(state, cancelled.clone()).await.is_ok() {
                return;
            }
        }
        state.relay.retrying.store(true, Ordering::Relaxed);
        tokio::select! {
            _ = cancelled.changed() => return,
            _ = tokio::time::sleep(wait) => {}
        }
        wait = (wait * 2).min(Duration::from_secs(300));
    }
}

async fn start(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    s.relay.start(&s).await.map_err(failure)?;
    Ok(Json(s.relay.snapshot(&s).map_err(failure)?))
}

async fn stop(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    s.relay.stop(&s).await;
    Ok(Json(s.relay.snapshot(&s).map_err(failure)?))
}

#[derive(Default, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PairRequest {
    #[serde(default)]
    scope: sessions::Scope,
    /// Let the device that redeems this code reconnect without a new one for 30 days (see devices.rs).
    #[serde(default)]
    remember: bool,
}

async fn pair(
    State(s): State<S>,
    c: Caller,
    body: Option<Json<PairRequest>>,
) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let _operation = s.relay.operation.lock().await;
    let url = s
        .relay
        .public_url()
        .await
        .ok_or_else(|| failure("Start the relay before pairing."))?;
    let request = body.map(|b| b.0).unwrap_or_default();
    if request.remember && !devices::has_room(&s).map_err(failure)? {
        return Err(failure("Too many remembered devices. Forget one before remembering another."));
    }
    Ok(Json(
        s.relay
            .sessions
            .lock()
            .unwrap()
            .pair_with(&url, request.scope, request.remember),
    ))
}

async fn list_sessions(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(
        json!({"sessions":s.relay.sessions.lock().unwrap().list(&s)}),
    ))
}

async fn revoke_session(
    State(s): State<S>,
    c: Caller,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let revoked = s
        .relay
        .sessions
        .lock()
        .unwrap()
        .revoke(&s, &id)
        .map_err(failure)?;
    if !revoked {
        return Err(err(ErrorCode::NotFound, "Relay session not found."));
    }
    Ok(Json(json!({"revoked":true})))
}

async fn list_devices(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(json!({"devices": devices::list(&s).map_err(failure)?})))
}

async fn forget_device(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    // Also signs out the sessions it opened, so a link it is holding open closes now rather than at its next redeem.
    let forgotten = s.relay.sessions.lock().unwrap().forget_device(&s, &id).map_err(failure)?;
    if !forgotten {
        return Err(err(ErrorCode::NotFound, "Remembered device not found."));
    }
    Ok(Json(json!({"forgotten": true})))
}

async fn test(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let config = s.relay.config(&s).map_err(failure)?;
    let started = std::time::Instant::now();
    let engine = dns_engine(&config).map_err(failure)?;
    let value = match engine.resolve("region1.v2.argotunnel.com").await {
        Ok(result) => {
            json!({"ok": !result.addresses.is_empty(), "protocol": result.protocols.first().copied().unwrap_or_default(),
            "addresses":result.addresses,"elapsedMs":result.elapsed_ms,"systemDnsUntouched":true,"attempts":result.attempts})
        }
        Err(e) => {
            json!({"ok":false,"protocol":config.dns_protocol,"addresses":[],"elapsedMs":started.elapsed().as_millis() as u64,
            "systemDnsUntouched":true,"error":e.to_string(),"attempts":e.attempts})
        }
    };
    Ok(Json(value))
}

async fn test_warp(c: Caller) -> ApiResult<Json<warp::WarpTestResult>> {
    c.need_sc()?;
    Ok(Json(
        warp::test(&warp::WarpTestConfig::default())
            .await
            .map_err(failure)?,
    ))
}

#[cfg(test)]
pub(crate) mod device_tests;
#[cfg(test)]
mod lifecycle_tests;
#[cfg(test)]
mod live_tests;
#[cfg(test)]
mod session_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod timer_tests {
    use super::*;

    /// Before: 1 wakeup/s idle forever and 4/s active (each active one a config read or two).
    #[tokio::test(start_paused = true)]
    async fn the_status_loop_sleeps_while_idle_and_wakes_on_start_and_stop() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        let (stop, rx) = tokio::sync::watch::channel(false);
        spawn(state.clone(), rx);
        let passes = || state.relay.status_passes.load(Ordering::Relaxed);
        let minute = Duration::from_secs(60);
        tokio::time::sleep(minute).await;
        assert_eq!(passes(), 0, "an idle relay is never woken");

        state.relay.starting.store(true, Ordering::Relaxed);
        state.relay.changed.notify_one();
        tokio::time::sleep(Duration::from_millis(1)).await;
        assert_eq!(passes(), 1, "starting wakes it at once");
        tokio::time::sleep(minute).await;
        let active = passes() - 1;
        println!("status loop: idle 0/s, active {}/s (was 1/s and 4/s)", active as f64 / 60.0);
        assert_eq!(active, 12, "an active relay re-checks every 5 s");

        state.relay.starting.store(false, Ordering::Relaxed);
        state.relay.changed.notify_one();
        tokio::time::sleep(Duration::from_millis(1)).await;
        let stopped = passes();
        assert_eq!(stopped, 14, "one pass on stopping, so the registry hears the relay went offline");
        tokio::time::sleep(minute).await;
        assert_eq!(passes(), stopped, "idle again");
        stop.send_replace(true);
    }

    #[test]
    fn the_idle_status_tick_holds_nothing_and_skips_the_config_read() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        state.store.setting_set("relay.config", &json!({ "preventSleep": true })).unwrap();
        let n = 2_000;
        let started = std::time::Instant::now();
        for _ in 0..n {
            assert!(state.relay.config(&state).unwrap().prevent_sleep);
        }
        let config_read = started.elapsed();
        let started = std::time::Instant::now();
        for _ in 0..n {
            state.relay.sync_awake(&state);
            state.relay.sync_registry(&state);
        }
        let tick = started.elapsed();
        assert!(state.relay.awake.lock().unwrap().is_none() && state.relay.awake_error.lock().unwrap().is_none());
        println!("idle relay tick {:?} (the config read it used to make costs {:?})", tick / n, config_read / n);
        // Generous: the old tick did at least one config read, the idle one does none.
        assert!(tick < config_read, "idle tick {tick:?} vs {n} config reads {config_read:?}");
    }
}
