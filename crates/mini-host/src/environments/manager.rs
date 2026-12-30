//! The environments manager: the lifetime of each remote environment's link and endpoint, and the
//! client-local `/api/v1/environments` API the shell lists, adds and removes environments with.
//!
//! Nothing runs until [`Manager::open`] is first called for an environment: listing reads only the records, so a
//! profile with environments recorded binds no port, dials nothing and reads no credential at start-up.
//!
//! The same [`Router`] answers on the local host (behind the shell token) and on every endpoint (behind that
//! endpoint's window token, which the endpoint checks first and the router checks again).
//!
//! An open environment also holds its events socket ([`Watch`]): the notifications its server decided to show reach
//! [`Manager::notices`] while the environment is open, and none are followed for one that was never opened.

use super::notices::{Gate, RemoteNotice, Watch};
use super::{
    parse_pair_link, AddError, BindError, Cache, Endpoint, Environment, LinkClient, LinkState,
    Store,
};
use crate::auth::Caller;
use crate::error::{forbidden, unauthenticated};
use crate::state::{hash_token, S};
use axum::{
    body::Bytes,
    extract::{FromRequestParts, Path as RoutePath, Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get},
    Extension, Json, Router,
};
use mini_seal::osstore::OsKeyStore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fmt, io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard, OnceLock, PoisonError, Weak,
    },
};
use tokio::sync::broadcast;

/// How many notices may wait for a slow listener before the oldest are dropped.
const NOTICES_DEPTH: usize = 64;

/// The longest name, in characters, after trimming.
const NAME_MAX: usize = 80;

/// An environment as the shell lists it. `url` is the endpoint's origin, never its window token.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentView {
    #[serde(flatten)]
    pub env: Environment,
    pub link: LinkState,
    pub url: Option<String>,
}

/// An environment's running endpoint: where its window loads, and the credential the window presents.
pub struct Opened {
    pub url: String,
    pub window_token: String,
    pub env: Environment,
}

/// The URL and token are a credential together, so neither is shown.
impl fmt::Debug for Opened {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Opened")
            .field("env", &self.env)
            .finish_non_exhaustive()
    }
}

pub struct Manager {
    me: Weak<Manager>,
    profile: PathBuf,
    store: Arc<Store>,
    /// One per environment opened (or being opened or removed) since start-up.
    slots: Mutex<HashMap<String, Arc<Slot>>>,
    /// The host whose shell token the routes accept, attached once the host is built.
    host: OnceLock<S>,
    /// Set when the host stops: nothing opens after.
    stopping: AtomicBool,
    /// Built once, so every endpoint and the host share the one router.
    api: OnceLock<Router>,
    /// Every open environment's notices, after this computer's gate.
    notices: broadcast::Sender<RemoteNotice>,
    /// This computer's say over a notice. Until one is set, no notice is shown.
    gate: Mutex<Option<Gate>>,
}

/// An environment's link and endpoint. `running` is an async lock held across the whole of an open or a remove, so
/// two opens start one link and one endpoint, and an open queued behind a remove finds the record gone. `seen` is
/// what `list` and the routes' window check read without waiting; it is only ever held briefly, never across an
/// `.await`.
struct Slot {
    running: tokio::sync::Mutex<Option<Running>>,
    seen: Mutex<Seen>,
}

struct Running {
    link: LinkClient,
    endpoint: Endpoint,
    /// The environment's events socket; dropped (closed) with the rest.
    _watch: Watch,
}

#[derive(Clone, Default)]
struct Seen {
    link: Option<LinkClient>,
    url: Option<String>,
    /// The port the last open could not bind.
    port_in_use: Option<u16>,
    /// The endpoint's port and the hash of its window token.
    window: Option<(u16, String)>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Slot {
    fn seen(&self) -> MutexGuard<'_, Seen> {
        lock(&self.seen)
    }
}

impl Manager {
    /// Reads the records; starts nothing.
    pub fn new(profile: &Path, keys: Arc<dyn OsKeyStore>) -> Arc<Manager> {
        let store = Arc::new(Store::load(profile, keys));
        Arc::new_cyclic(|me| Manager {
            me: me.clone(),
            profile: profile.to_path_buf(),
            store,
            slots: Mutex::default(),
            host: OnceLock::new(),
            stopping: AtomicBool::new(false),
            api: OnceLock::new(),
            notices: broadcast::channel(NOTICES_DEPTH).0,
            gate: Mutex::default(),
        })
    }

    /// The notifications open environments' servers decided to show, as this computer's gate let them through.
    pub fn notices(&self) -> broadcast::Receiver<RemoteNotice> {
        self.notices.subscribe()
    }

    /// Sets this computer's say over every notice (also for environments already open).
    pub fn set_gate(&self, gate: Gate) {
        *self.gate.lock().unwrap_or_else(PoisonError::into_inner) = Some(gate);
    }

    /// The gate an environment's [`Watch`] asks: whatever is set when a notice arrives.
    fn current_gate(&self) -> Gate {
        let me = self.me.clone();
        Arc::new(move |urgent| {
            let gate = me.upgrade()?.gate.lock().unwrap_or_else(PoisonError::into_inner).clone()?;
            gate(urgent)
        })
    }

    /// Lets the routes accept this host's shell token.
    pub(crate) fn attach(&self, host: S) {
        let _ = self.host.set(host);
    }

    fn slots(&self) -> MutexGuard<'_, HashMap<String, Arc<Slot>>> {
        lock(&self.slots)
    }

    fn record(&self, id: &str) -> Option<Environment> {
        self.store.list().into_iter().find(|env| env.id == id)
    }

    fn slot(&self, id: &str) -> Arc<Slot> {
        let new = || {
            Arc::new(Slot {
                running: tokio::sync::Mutex::new(None),
                seen: Mutex::default(),
            })
        };
        self.slots()
            .entry(id.to_owned())
            .or_insert_with(new)
            .clone()
    }

    /// Drops `slot` from the map, unless another has replaced it.
    fn forget(&self, id: &str, slot: &Arc<Slot>) {
        let mut slots = self.slots();
        if slots.get(id).is_some_and(|held| Arc::ptr_eq(held, slot)) {
            slots.remove(id);
        }
    }

    pub fn list(&self) -> Vec<EnvironmentView> {
        let records = self.store.list();
        let slots = self.slots();
        records
            .into_iter()
            .map(|env| {
                let seen = slots
                    .get(&env.id)
                    .map(|slot| slot.seen().clone())
                    .unwrap_or_default();
                let link = match (&seen.link, seen.port_in_use) {
                    (Some(link), _) => link.state().borrow().clone(),
                    (None, Some(port)) => LinkState::PortInUse { port },
                    (None, None) => LinkState::Offline,
                };
                EnvironmentView {
                    env,
                    link,
                    url: seen.url,
                }
            })
            .collect()
    }

    /// Pairs with the other Mini and records it. Opens nothing.
    pub async fn add(&self, link: &str, name: &str) -> Result<EnvironmentView, AddError> {
        let env = self.store.add(link, name).await?;
        Ok(EnvironmentView {
            env,
            link: LinkState::Offline,
            url: None,
        })
    }

    /// Starts the environment's link and endpoint on first use; later calls return the same URL and token.
    pub async fn open(&self, id: &str) -> Result<Opened, BindError> {
        let stopping = || BindError::Io(io::Error::other("Mini is stopping"));
        if self.stopping.load(Ordering::SeqCst) {
            return Err(stopping());
        }
        if self.record(id).is_none() {
            return Err(BindError::Unknown(id.to_owned()));
        }
        let slot = self.slot(id);
        let mut running = slot.running.lock().await;
        if self.stopping.load(Ordering::SeqCst) {
            return Err(stopping());
        }
        // Checked again under the lock: a remove that held it has taken the record away.
        let Some(env) = self.record(id) else {
            drop(running);
            self.forget(id, &slot);
            return Err(BindError::Unknown(id.to_owned()));
        };
        if let Some(Running { endpoint, link, _watch }) = running.as_mut() {
            // A link whose task ended without a final state (its credential could not be read)
            // is started again, once per call; the endpoint and its windows keep the same link.
            if link.revive() {
                // What followed its notices ended with the link.
                *_watch = Watch::start(link.clone(), &env, self.current_gate(), self.notices.clone());
            }
            return Ok(Opened {
                url: endpoint.url(),
                window_token: endpoint.window_token().to_owned(),
                env,
            });
        }
        let link = LinkClient::start(env.clone(), self.store.clone());
        match self.bind(&env, &link).await {
            Ok(endpoint) => {
                let opened = Opened {
                    url: endpoint.url(),
                    window_token: endpoint.window_token().to_owned(),
                    env,
                };
                *slot.seen() = Seen {
                    link: Some(link.clone()),
                    url: Some(opened.url.clone()),
                    port_in_use: None,
                    window: Some((opened.env.port, hash_token(&opened.window_token))),
                };
                let watch = Watch::start(link.clone(), &opened.env, self.current_gate(), self.notices.clone());
                *running = Some(Running { link, endpoint, _watch: watch });
                Ok(opened)
            }
            Err(error) => {
                link.stop();
                let port_in_use = match error {
                    BindError::PortInUse(port) => Some(port),
                    _ => None,
                };
                *slot.seen() = Seen {
                    port_in_use,
                    ..Seen::default()
                };
                Err(error)
            }
        }
    }

    async fn bind(&self, env: &Environment, link: &LinkClient) -> Result<Endpoint, BindError> {
        // `Cache::new` prunes the cache on disk before it returns.
        let (profile, id, cached) = (self.profile.clone(), env.id.clone(), link.clone());
        let cache = tokio::task::spawn_blocking(move || Cache::new(&profile, &id, cached))
            .await
            .map_err(|e| BindError::Io(io::Error::other(e)))?;
        Endpoint::bind(env, link.clone(), Arc::new(cache), self.api()).await
    }

    /// Stops the link, shuts the endpoint (its port is free when this returns), then deletes the record, the
    /// credential and the environment's cache. False when there was no such environment.
    pub async fn remove(&self, id: &str) -> anyhow::Result<bool> {
        if self.record(id).is_none() {
            return Ok(false);
        }
        let slot = self.slot(id);
        let mut running = slot.running.lock().await;
        if let Some(Running { link, endpoint, .. }) = running.take() {
            link.stop();
            endpoint.shutdown().await;
        }
        *slot.seen() = Seen::default();
        let (store, owned) = (self.store.clone(), id.to_owned());
        let removed = match tokio::task::spawn_blocking(move || store.remove(&owned)).await {
            Ok(removed) => removed,
            Err(e) => Err(e.into()),
        };
        let result = match removed {
            Err(error) if self.record(id).is_none() => {
                // The record is gone, so the environment is: what failed was tidying after it.
                tracing::warn!(env = id, error = %error, "removed an environment but could not delete all it left behind");
                self.delete_cache(id).await;
                Ok(true)
            }
            other => other,
        };
        drop(running);
        self.forget(id, &slot);
        result
    }

    /// Deletes `<profile>/remote/<id>/`, logging (without the path's contents) when that fails.
    async fn delete_cache(&self, id: &str) {
        let dir = self.profile.join("remote").join(id);
        let deleted = tokio::task::spawn_blocking(move || match std::fs::remove_dir_all(dir) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e.kind()),
            _ => Ok(()),
        })
        .await;
        if let Ok(Err(kind)) = deleted {
            tracing::warn!(env = id, error = %kind, "could not delete a removed environment's cache");
        }
    }

    /// Stops every link and endpoint, and every later open. Called as the host stops.
    pub(crate) async fn shutdown(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        let slots: Vec<Arc<Slot>> = self.slots().drain().map(|(_, slot)| slot).collect();
        futures_util::future::join_all(slots.iter().map(|slot| async move {
            let mut running = slot.running.lock().await;
            if let Some(Running { link, endpoint, .. }) = running.take() {
                link.stop();
                endpoint.shutdown().await;
            }
            *slot.seen() = Seen::default();
        }))
        .await;
    }

    /// `/api/v1/environments`: the same router for the host and for every endpoint.
    pub fn routes(self: &Arc<Self>) -> Router {
        self.api()
    }

    fn api(&self) -> Router {
        self.api
            .get_or_init(|| {
                Router::new()
                    .route("/api/v1/environments", get(list_route).post(add_route))
                    .route("/api/v1/environments/{id}", delete(remove_route))
                    .route_layer(middleware::from_fn_with_state(self.me.clone(), authorize))
            })
            .clone()
    }

    /// Whether the request is a window's: addressed to a running endpoint's port and carrying that endpoint's token.
    fn is_window(&self, headers: &HeaderMap, token: &str) -> bool {
        let Some(port) = loopback_port(headers) else {
            return false;
        };
        let hash = hash_token(token);
        self.slots().values().any(|slot| {
            slot.seen()
                .window
                .as_ref()
                .is_some_and(|(p, h)| *p == port && *h == hash)
        })
    }
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    value
        .strip_prefix("Bearer ")
        .or_else(|| value.strip_prefix("bearer "))
        .map(str::trim)
}

/// The port of a `Host: 127.0.0.1:{port}` or `Host: localhost:{port}` header.
fn loopback_port(headers: &HeaderMap) -> Option<u16> {
    let host = headers.get(header::HOST)?.to_str().ok()?;
    let (name, port) = host.rsplit_once(':')?;
    matches!(name, "127.0.0.1" | "localhost").then_some(())?;
    port.parse().ok()
}

/// A window's token on its own endpoint, or the shell's token on this computer, and nothing else: no other local
/// credential, and no Relay session (the gateway and link server refuse these paths before this, too).
async fn authorize(State(me): State<Weak<Manager>>, request: Request, next: Next) -> Response {
    let Some(manager) = me.upgrade() else {
        return unauthenticated().into_response();
    };
    let (mut parts, body) = request.into_parts();
    let window =
        bearer(&parts.headers).is_some_and(|token| manager.is_window(&parts.headers, token));
    if !window {
        let Some(host) = manager.host.get() else {
            return unauthenticated().into_response();
        };
        let caller = match Caller::from_request_parts(&mut parts, host).await {
            Ok(caller) => caller,
            Err(refused) => return refused.into_response(),
        };
        if let Err(refused) = caller.need_shell() {
            return refused.into_response();
        }
        if caller.relay_session.is_some() {
            return forbidden("Environments are managed on this computer only.").into_response();
        }
    }
    let mut request = Request::from_parts(parts, body);
    request.extensions_mut().insert(manager);
    next.run(request).await
}

/// What the running host is called next to the remote environments ("This Mac", ...).
pub fn local_name() -> &'static str {
    if cfg!(target_os = "macos") {
        "This Mac"
    } else if cfg!(target_os = "windows") {
        "This PC"
    } else {
        "This computer"
    }
}

fn refuse(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(json!({"error": {"code": code, "message": message}})),
    )
        .into_response()
}

fn remote(view: &EnvironmentView) -> Value {
    let mut value = serde_json::to_value(view).unwrap_or_default();
    value["kind"] = json!("remote");
    value
}

async fn list_route(Extension(manager): Extension<Arc<Manager>>) -> Json<Value> {
    let local = json!({"id": "local", "name": local_name(), "kind": "local", "link": {"state": "connected"}});
    let environments: Vec<Value> = std::iter::once(local)
        .chain(manager.list().iter().map(remote))
        .collect();
    Json(json!({ "environments": environments }))
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct AddBody {
    link: String,
    name: String,
}

/// The status, code and message an add error is answered with. `origin` is the link's scheme, host and port: never
/// its fragment (which holds the one-time code) or path, and never the error's own text.
fn add_refusal(error: &AddError, origin: &str) -> (StatusCode, &'static str, String) {
    let bad = |code, message: &str| (StatusCode::BAD_REQUEST, code, message.to_owned());
    match error {
        AddError::NotAPairLink | AddError::NotHttps => bad(
            "not_a_pair_link",
            "Paste the pairing link from the other Mini's Relay settings.",
        ),
        AddError::PersistentLinkUnsupported => bad(
            "persistent_link_unsupported",
            "Use a pairing link. Persistent links can't be added as environments yet.",
        ),
        AddError::NotRemembered => bad(
            "not_remembered",
            "Create the pairing link with “Remember this device” turned on.",
        ),
        AddError::PairRefused(_) => bad(
            "pair_refused",
            "That pairing link has expired or was already used.",
        ),
        AddError::NoFreePort => bad("no_free_port", "No free port between 7430 and 7499."),
        AddError::Unreachable(_) => (
            StatusCode::BAD_REQUEST,
            "unreachable",
            format!("Couldn't reach {origin}."),
        ),
        AddError::Keystore(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "not_saved",
            "Couldn't save the environment on this computer.".to_owned(),
        ),
    }
}

/// Bounded by axum's default body limit (2 MiB), as every JSON body on this API is.
async fn add_route(Extension(manager): Extension<Arc<Manager>>, body: Bytes) -> Response {
    let Ok(AddBody { link, name }) = serde_json::from_slice(&body) else {
        return refuse(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "Send the pairing link and a name.",
        );
    };
    let origin = match parse_pair_link(&link) {
        Ok((origin, _)) => origin,
        Err(error) => {
            let (status, code, message) = add_refusal(&error, "");
            return refuse(status, code, &message);
        }
    };
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.chars().count() > NAME_MAX {
        return refuse(
            StatusCode::BAD_REQUEST,
            "bad_name",
            "Give the environment a name of up to 80 characters.",
        );
    }
    // Spawned so a request that goes away mid-pairing does not leave a code redeemed and nothing saved.
    let added = tokio::spawn(async move { manager.add(&link, &name).await }).await;
    match added {
        Ok(Ok(view)) => (StatusCode::CREATED, Json(remote(&view))).into_response(),
        Ok(Err(error)) => {
            if let AddError::Keystore(_) = error {
                tracing::warn!("could not save an environment's credential");
            }
            let (status, code, message) = add_refusal(&error, &origin);
            refuse(status, code, &message)
        }
        Err(_) => refuse(
            StatusCode::INTERNAL_SERVER_ERROR,
            "not_saved",
            "Couldn't save the environment on this computer.",
        ),
    }
}

async fn remove_route(
    Extension(manager): Extension<Arc<Manager>>,
    RoutePath(id): RoutePath<String>,
) -> Response {
    if id == "local" {
        return refuse(
            StatusCode::BAD_REQUEST,
            "cannot_remove_local",
            "This computer can't be removed.",
        );
    }
    // Spawned so a window removing its own environment (whose endpoint stops under this request) still finishes.
    let removed = tokio::spawn(async move {
        let removed = manager.remove(&id).await;
        if let Err(error) = &removed {
            tracing::warn!(env = %id, error = %error, "could not remove an environment");
        }
        removed
    })
    .await;
    match removed {
        Ok(Ok(true)) => StatusCode::NO_CONTENT.into_response(),
        Ok(Ok(false)) => refuse(
            StatusCode::NOT_FOUND,
            "not_found",
            "There is no such environment.",
        ),
        _ => refuse(
            StatusCode::INTERNAL_SERVER_ERROR,
            "not_removed",
            "Couldn't remove the environment.",
        ),
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::environments::client::tests::reach;
    use crate::environments::{keystore_account, Environment, LinkClient, LinkState, Store};
    use crate::relay::{
        device_tests::{gateway_app, pair},
        link::ReqHead,
        sessions::Scope,
    };
    use mini_seal::osstore::{
        Availability, MemoryKeyStore, OsKeyStore, OsStoreError, ProtectionLevel,
    };
    use serde_json::{json, Value};
    use std::{
        net::SocketAddr,
        path::Path,
        sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        },
        time::Duration,
    };
    use tokio::{net::TcpListener, time::timeout};
    use tower::ServiceExt;
    use zeroize::Zeroizing;

    /// A failure bound for waits that end on an event; never what a test measures.
    const LIMIT: Duration = Duration::from_secs(10);
    pub(crate) const NAME: &str = "Studio";
    const HEX: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    /// This computer's keystore, shared by the test, its store and its host, counting reads of environment credentials.
    #[derive(Clone)]
    pub(crate) struct Keys {
        inner: MemoryKeyStore,
        reads: Arc<AtomicUsize>,
    }

    impl Keys {
        fn new() -> Keys {
            Keys {
                inner: MemoryKeyStore::new(),
                reads: Arc::default(),
            }
        }

        pub(crate) fn reads(&self) -> usize {
            self.reads.load(Ordering::SeqCst)
        }
    }

    impl OsKeyStore for Keys {
        fn backend(&self) -> &'static str {
            self.inner.backend()
        }
        fn level(&self) -> ProtectionLevel {
            self.inner.level()
        }
        fn availability(&self) -> Availability {
            self.inner.availability()
        }
        fn create(&self, account: &str, secret: &[u8]) -> Result<(), OsStoreError> {
            self.inner.create(account, secret)
        }
        fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
            if account.starts_with(&keystore_account("")) {
                self.reads.fetch_add(1, Ordering::SeqCst);
            }
            self.inner.read(account)
        }
        fn delete(&self, account: &str) -> Result<(), OsStoreError> {
            self.inner.delete(account)
        }
    }

    /// Another Mini, serving its relay gateway on a local port as its tunnel would.
    pub(crate) struct Server {
        _dir: tempfile::TempDir,
        host: crate::RunningHost,
        port: u16,
    }

    pub(crate) async fn server(role: &str) -> Server {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path())
            .memory_keystore()
            .port(0)
            .role(role)
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        *host.state.relay.url_override.lock().unwrap() = Some(format!("https://127.0.0.1:{port}"));
        let app = gateway_app(&host, port);
        tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap()
        });
        Server {
            _dir: dir,
            host,
            port,
        }
    }

    impl Server {
        pub(crate) fn host(&self) -> &crate::RunningHost {
            &self.host
        }

        /// A fresh pairing link to this server.
        fn link(&self, remember: bool) -> String {
            format!(
                "http://127.0.0.1:{}/#pair={}",
                self.port,
                pair(&self.host, Scope::Full, remember)
            )
        }

        fn url(&self, path: &str) -> String {
            format!("http://127.0.0.1:{}{path}", self.port)
        }
    }

    /// This computer: a profile and its keystore.
    pub(crate) struct Client {
        profile: tempfile::TempDir,
        pub(crate) keys: Keys,
    }

    pub(crate) fn client() -> Client {
        Client {
            profile: tempfile::tempdir().unwrap(),
            keys: Keys::new(),
        }
    }

    impl Client {
        fn path(&self) -> &Path {
            self.profile.path()
        }

        /// Pairs with `server` as `add` does, then moves the record to a free port: the store hands out 7430..,
        /// and tests run side by side.
        pub(crate) async fn paired(&self, server: &Server) -> Environment {
            let store = Store::load(self.path(), Arc::new(self.keys.clone()));
            let env = store.add(&server.link(true), NAME).await.unwrap();
            let port = free_port().await;
            let file = self.path().join("environments.json");
            let mut records: Value =
                serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
            for record in records.as_array_mut().unwrap() {
                if record["id"] == env.id.as_str() {
                    record["port"] = json!(port);
                }
            }
            std::fs::write(&file, serde_json::to_vec(&records).unwrap()).unwrap();
            Environment { port, ..env }
        }

        pub(crate) fn manager(&self) -> Arc<Manager> {
            Manager::new(self.path(), Arc::new(self.keys.clone()))
        }

        async fn host(&self, role: &str) -> crate::RunningHost {
            crate::HostBuilder::new(self.path())
                .os_keystore(self.keys.clone())
                .port(0)
                .role(role)
                .build()
                .unwrap()
                .serve()
                .await
                .unwrap()
        }

        fn write_records(&self, records: Vec<Value>) {
            std::fs::write(
                self.path().join("environments.json"),
                serde_json::to_vec(&records).unwrap(),
            )
            .unwrap();
        }
    }

    /// A record of an environment at an address nothing answers on.
    fn record(id: &str, port: u16) -> Value {
        json!({"id": id, "name": NAME, "address": "https://127.0.0.1:9", "scope": "full", "port": port, "lastConnectedAt": null})
    }

    async fn free_port() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        listener.local_addr().unwrap().port()
    }

    async fn port_is_free(port: u16) -> bool {
        TcpListener::bind(("127.0.0.1", port)).await.is_ok()
    }

    /// Makes a request; returns its status and its body as JSON (or as a string when it is not JSON).
    async fn call(
        method: &str,
        url: &str,
        token: Option<&str>,
        body: Option<Value>,
    ) -> (u16, Value) {
        let mut request = reqwest::Client::new()
            .request(reqwest::Method::from_bytes(method.as_bytes()).unwrap(), url);
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = timeout(LIMIT, request.send())
            .await
            .expect("an answer")
            .unwrap();
        let status = response.status().as_u16();
        let text = response.text().await.unwrap();
        (
            status,
            serde_json::from_str(&text).unwrap_or(Value::String(text)),
        )
    }

    fn local_entry() -> Value {
        json!({"id": "local", "name": local_name(), "kind": "local", "link": {"state": "connected"}})
    }

    /// The link the manager runs for `id`, once opened.
    fn link_of(manager: &Manager, id: &str) -> LinkClient {
        let slot = manager.slots().get(id).cloned().expect("a slot");
        let link = slot.seen().link.clone();
        link.expect("a link")
    }

    #[tokio::test]
    async fn a_fresh_profile_lists_only_local_and_binds_no_port() {
        let c = client();
        let host = c.host("desktop").await;
        assert!(host.environments().is_some());
        let (status, body) = call(
            "GET",
            &format!("{}/api/v1/environments", host.url()),
            Some(&host.shell_token),
            None,
        )
        .await;
        assert_eq!(
            (status, body),
            (200, json!({"environments": [local_entry()]}))
        );
        assert!(!c.path().join("environments.json").exists() && !c.path().join("remote").exists());
        host.stop().await.unwrap();

        // An environment recorded by an earlier run and not opened since: offline, no URL, nothing dialled (its
        // credential is never read) and its port left free.
        let c = client();
        let port = free_port().await;
        c.write_records(vec![record("env_000000000001", port)]);
        let host = c.host("desktop").await;
        let (status, body) = call(
            "GET",
            &format!("{}/api/v1/environments", host.url()),
            Some(&host.shell_token),
            None,
        )
        .await;
        assert_eq!(status, 200);
        let mut remote = record("env_000000000001", port);
        remote["kind"] = json!("remote");
        remote["link"] = json!({"state": "offline"});
        remote["url"] = Value::Null;
        assert_eq!(body, json!({"environments": [local_entry(), remote]}));
        assert_eq!(c.keys.reads(), 0, "the credential was read");
        assert!(port_is_free(port).await, "the environment's port was bound");
        assert!(!c.path().join("remote").exists());
    }

    #[tokio::test]
    async fn add_then_list_shows_the_remote_after_local() {
        let s = server("server").await;
        let c = client();
        let host = c.host("desktop").await;
        let url = format!("{}/api/v1/environments", host.url());
        let (status, added) = call(
            "POST",
            &url,
            Some(&host.shell_token),
            Some(json!({"link": s.link(true), "name": "  Studio  "})),
        )
        .await;
        assert_eq!(status, 201, "{added}");
        assert!(added["id"].as_str().unwrap().starts_with("env_"));
        assert_eq!(
            (
                &added["name"],
                &added["kind"],
                &added["link"],
                &added["url"],
                &added["address"]
            ),
            (
                &json!(NAME),
                &json!("remote"),
                &json!({"state": "offline"}),
                &Value::Null,
                &json!(format!("http://127.0.0.1:{}", s.port))
            )
        );
        let (status, listed) = call("GET", &url, Some(&host.shell_token), None).await;
        assert_eq!(status, 200);
        assert_eq!(listed, json!({"environments": [local_entry(), added]}));
        assert_eq!(c.keys.reads(), 0, "adding opened the link");
    }

    #[tokio::test]
    async fn open_twice_returns_the_same_url_and_window_token() {
        let s = server("server").await;
        let c = client();
        let env = c.paired(&s).await;
        let m = c.manager();
        let first = m.open(&env.id).await.unwrap();
        let second = m.open(&env.id).await.unwrap();
        assert_eq!(
            (&first.url, &first.window_token),
            (&second.url, &second.window_token)
        );
        assert_eq!(first.url, format!("http://127.0.0.1:{}", env.port));
        assert_eq!(first.env.id, env.id);
        let shown = format!("{first:?}");
        assert!(
            !shown.contains(&first.window_token) && !shown.contains(&first.url),
            "{shown}"
        );
        reach(&link_of(&m, &env.id), LinkState::Connected).await;
        let views = m.list();
        assert_eq!(views.len(), 1);
        assert_eq!(
            (&views[0].url, &views[0].link),
            (&Some(first.url.clone()), &LinkState::Connected)
        );
        let listed = serde_json::to_string(&views).unwrap();
        assert!(!listed.contains(&first.window_token));
    }

    #[tokio::test]
    async fn concurrent_opens_bind_once() {
        let s = server("server").await;
        let c = client();
        let env = c.paired(&s).await;
        let m = c.manager();
        let (a, b) = tokio::join!(m.open(&env.id), m.open(&env.id));
        let (a, b) = (a.unwrap(), b.unwrap());
        assert_eq!((&a.url, &a.window_token), (&b.url, &b.window_token));
        reach(&link_of(&m, &env.id), LinkState::Connected).await;
    }

    #[tokio::test]
    async fn open_reports_port_in_use() {
        let s = server("server").await;
        let c = client();
        let env = c.paired(&s).await;
        let m = c.manager();
        let taken = TcpListener::bind(("127.0.0.1", env.port)).await.unwrap();
        assert!(
            matches!(m.open(&env.id).await, Err(BindError::PortInUse(port)) if port == env.port)
        );
        let views = m.list();
        assert_eq!(
            (&views[0].link, &views[0].url),
            (&LinkState::PortInUse { port: env.port }, &None)
        );
        // Nothing half-started: no link was left dialling.
        assert!(m
            .slots()
            .get(&env.id)
            .is_none_or(|slot| slot.seen().link.is_none()));

        drop(taken);
        let opened = m.open(&env.id).await.unwrap();
        assert_eq!(opened.url, format!("http://127.0.0.1:{}", env.port));
        reach(&link_of(&m, &env.id), LinkState::Connected).await;
        assert_eq!(m.list()[0].url, Some(opened.url));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn remove_stops_the_link_and_frees_the_port() {
        let s = server("server").await;
        let c = client();
        let env = c.paired(&s).await;
        let m = c.manager();
        let opened = m.open(&env.id).await.unwrap();
        let link = link_of(&m, &env.id);
        reach(&link, LinkState::Connected).await;
        let cached = c.path().join("remote").join(&env.id).join("shell");
        std::fs::create_dir_all(&cached).unwrap();

        assert!(m.remove(&env.id).await.unwrap());
        assert_eq!((*link.state().borrow()).clone(), LinkState::Offline);
        assert!(link.session_token().is_none());
        assert!(port_is_free(env.port).await, "the endpoint still listens");
        let refused = reqwest::Client::new()
            .get(format!("{}/api/v1/status", opened.url))
            .bearer_auth(&opened.window_token)
            .send()
            .await;
        assert!(refused.is_err_and(|e| e.is_connect()));
        assert!(m.list().is_empty());
        assert!(
            c.keys.inner.read(&keystore_account(&env.id)).is_err(),
            "the credential is still there"
        );
        assert!(!c.path().join("remote").join(&env.id).exists());
        assert!(matches!(m.open(&env.id).await, Err(BindError::Unknown(id)) if id == env.id));
        assert!(!m.remove(&env.id).await.unwrap());
    }

    #[tokio::test]
    async fn an_open_queued_behind_remove_does_not_bring_it_back() {
        let s = server("server").await;
        let c = client();
        let env = c.paired(&s).await;
        let m = c.manager();
        m.open(&env.id).await.unwrap();
        // `remove` is polled first, so it holds the environment while `open` waits for it.
        let (removed, opened) = tokio::join!(m.remove(&env.id), m.open(&env.id));
        assert!(removed.unwrap());
        assert!(matches!(opened, Err(BindError::Unknown(_))));
        assert!(port_is_free(env.port).await);
        assert!(m.list().is_empty() && m.slots().is_empty());
    }

    #[tokio::test]
    async fn local_cannot_be_removed() {
        let c = client();
        let host = c.host("desktop").await;
        let (status, body) = call(
            "DELETE",
            &format!("{}/api/v1/environments/local", host.url()),
            Some(&host.shell_token),
            None,
        )
        .await;
        assert_eq!(
            (status, &body["error"]["code"]),
            (400, &json!("cannot_remove_local"))
        );
        let (_, listed) = call(
            "GET",
            &format!("{}/api/v1/environments", host.url()),
            Some(&host.shell_token),
            None,
        )
        .await;
        assert_eq!(listed, json!({"environments": [local_entry()]}));
        let (status, _) = call(
            "DELETE",
            &format!("{}/api/v1/environments/env_nope", host.url()),
            Some(&host.shell_token),
            None,
        )
        .await;
        assert_eq!(status, 404);
    }

    #[tokio::test]
    async fn each_add_error_maps_to_its_code_and_message() {
        let s = server("server").await;
        let c = client();
        let host = c.host("desktop").await;
        let url = format!("{}/api/v1/environments", host.url());
        let closed = free_port().await;
        let unreachable = format!("http://127.0.0.1:{closed}/some/path#pair=mpair_{HEX}");
        let unissued = format!("{}#pair=mpair_{HEX}", s.url("/"));
        let spent = s.link(true);
        assert_eq!(
            call(
                "POST",
                &url,
                Some(&host.shell_token),
                Some(json!({"link": spent, "name": NAME}))
            )
            .await
            .0,
            201
        );
        let cases = [
            (
                json!({"link": "hello", "name": NAME}),
                "not_a_pair_link",
                "Paste the pairing link from the other Mini's Relay settings.".to_owned(),
            ),
            (
                json!({"link": "https://a.example/#/k/abc", "name": NAME}),
                "persistent_link_unsupported",
                "Use a pairing link. Persistent links can't be added as environments yet."
                    .to_owned(),
            ),
            (
                json!({"link": s.link(false), "name": NAME}),
                "not_remembered",
                "Create the pairing link with “Remember this device” turned on.".to_owned(),
            ),
            (
                json!({"link": spent, "name": NAME}),
                "pair_refused",
                "That pairing link has expired or was already used.".to_owned(),
            ),
            (
                json!({"link": unreachable, "name": NAME}),
                "unreachable",
                format!("Couldn't reach http://127.0.0.1:{closed}."),
            ),
            // The name is refused before the link is used, so a well-formed code that was never issued will do (the
            // server keeps one code at a time: issuing another here would retire the unremembered one above).
            (
                json!({"link": unissued, "name": "   "}),
                "bad_name",
                "Give the environment a name of up to 80 characters.".to_owned(),
            ),
            (
                json!({"link": unissued, "name": "x".repeat(81)}),
                "bad_name",
                "Give the environment a name of up to 80 characters.".to_owned(),
            ),
        ];
        for (body, code, message) in cases {
            let link = body["link"].as_str().unwrap().to_owned();
            let (status, answer) = call("POST", &url, Some(&host.shell_token), Some(body)).await;
            assert_eq!(
                (status, answer.clone()),
                (400, json!({"error": {"code": code, "message": message}})),
                "{code}"
            );
            let fragment = link.split_once('#').map(|(_, f)| f).unwrap_or_default();
            assert!(
                fragment.is_empty() || !answer.to_string().contains(fragment),
                "{code} echoed the link"
            );
        }
        // Eighty characters (not bytes) is a name.
        let (status, added) = call(
            "POST",
            &url,
            Some(&host.shell_token),
            Some(json!({"link": s.link(true), "name": "é".repeat(80)})),
        )
        .await;
        assert_eq!(
            (status, added["name"].as_str().map(|n| n.chars().count())),
            (201, Some(80))
        );
        let (status, _) = call(
            "POST",
            &url,
            Some(&host.shell_token),
            Some(json!("not an object")),
        )
        .await;
        assert_eq!(status, 400);

        // Every port taken.
        let full = client();
        full.write_records(
            super::super::PORTS
                .map(|port| record(&format!("env_{port:012x}"), port))
                .collect(),
        );
        let full_host = full.host("desktop").await;
        let (status, answer) = call(
            "POST",
            &format!("{}/api/v1/environments", full_host.url()),
            Some(&full_host.shell_token),
            Some(json!({"link": s.link(true), "name": NAME})),
        )
        .await;
        assert_eq!(
            (status, answer),
            (
                400,
                json!({"error": {"code": "no_free_port", "message": "No free port between 7430 and 7499."}})
            )
        );
    }

    #[tokio::test]
    async fn the_endpoint_answers_the_environments_api_itself() {
        let s = server("server").await;
        let c = client();
        let env = c.paired(&s).await;
        let m = c.manager();
        let opened = m.open(&env.id).await.unwrap();
        // Over the link the server refuses this path outright (its relay gateway does), so a listing of this
        // computer's environments can only have come from this computer.
        let (status, body) = call(
            "GET",
            &format!("{}/api/v1/environments", opened.url),
            Some(&opened.window_token),
            None,
        )
        .await;
        assert_eq!(status, 200, "{body}");
        assert_eq!(body["environments"][0], local_entry());
        assert_eq!(
            (
                &body["environments"][1]["id"],
                &body["environments"][1]["url"]
            ),
            (&json!(env.id), &json!(opened.url))
        );
        assert!(!body.to_string().contains(&opened.window_token));
    }

    #[tokio::test]
    async fn the_local_routes_need_the_shell_token() {
        let c = client();
        let host = c.host("desktop").await;
        let url = format!("{}/api/v1/environments", host.url());
        for (method, url) in [
            ("GET", url.clone()),
            ("POST", url.clone()),
            ("DELETE", format!("{url}/env_000000000001")),
        ] {
            assert_eq!(
                call(method, &url, None, None).await.0,
                401,
                "{method} without a token"
            );
            assert_eq!(
                call(method, &url, Some("msh_nope"), None).await.0,
                401,
                "{method} with a wrong token"
            );
        }
        // Another local credential is not the shell's.
        assert_eq!(call("GET", &url, Some(&host.cli_token), None).await.0, 403);
        assert_eq!(
            call("GET", &url, Some(&host.shell_token), None).await.0,
            200
        );
    }

    #[tokio::test]
    async fn the_endpoint_routes_need_the_window_token() {
        let s = server("server").await;
        let c = client();
        let env = c.paired(&s).await;
        let m = c.manager();
        let opened = m.open(&env.id).await.unwrap();
        let url = format!("{}/api/v1/environments", opened.url);
        assert_eq!(call("GET", &url, None, None).await.0, 401);
        assert_eq!(call("GET", &url, Some("mwin_nope"), None).await.0, 401);
        assert_eq!(
            call("GET", &url, Some(&opened.window_token), None).await.0,
            200
        );

        // The router does not lean on the endpoint's check: by itself it refuses a request without a token, and a
        // window's token for a port that is not the window's.
        let request = |token: Option<&str>, host: String| {
            let mut request = axum::http::Request::get("/api/v1/environments").header("host", host);
            if let Some(token) = token {
                request = request.header("authorization", format!("Bearer {token}"));
            }
            request.body(axum::body::Body::empty()).unwrap()
        };
        let own = format!("127.0.0.1:{}", env.port);
        let status = |r: axum::response::Response| r.status().as_u16();
        assert_eq!(
            status(
                m.routes()
                    .oneshot(request(None, own.clone()))
                    .await
                    .unwrap()
            ),
            401
        );
        assert_eq!(
            status(
                m.routes()
                    .oneshot(request(Some(&opened.window_token), "127.0.0.1:1".into()))
                    .await
                    .unwrap()
            ),
            401
        );
        assert_eq!(
            status(
                m.routes()
                    .oneshot(request(Some(&opened.window_token), own))
                    .await
                    .unwrap()
            ),
            200
        );
    }

    #[tokio::test]
    async fn the_relay_gateway_forbids_the_environments_api() {
        // A desktop server: the routes exist there, and its gateway still refuses them.
        let s = server("desktop").await;
        let code = pair(&s.host, Scope::Full, false);
        let (status, session) = call(
            "POST",
            &s.url("/_relay/session"),
            None,
            Some(json!({"token": code})),
        )
        .await;
        assert_eq!(status, 200, "{session}");
        let token = session["token"].as_str().expect("a session token");
        assert_eq!(
            call("GET", &s.url("/api/v1/status"), Some(token), None)
                .await
                .0,
            200,
            "the session works"
        );
        for (method, path) in [
            ("GET", "/api/v1/environments"),
            ("POST", "/api/v1/environments"),
            ("GET", "/api/v1/environments/"),
            ("DELETE", "/api/v1/environments/local"),
            ("GET", "/api/v1/environments/env_000000000001/x"),
        ] {
            assert_eq!(
                call(method, &s.url(path), Some(token), None).await.0,
                403,
                "{method} {path}"
            );
            assert_eq!(
                call(method, &s.url(path), None, None).await.0,
                403,
                "{method} {path} without a token"
            );
        }
        // Only that prefix: a longer name is another path, which the API does not have.
        assert_eq!(
            call("GET", &s.url("/api/v1/environmentsX"), Some(token), None)
                .await
                .0,
            404
        );
    }

    #[tokio::test]
    async fn a_link_stream_cannot_reach_the_environments_api() {
        let s = server("desktop").await;
        let c = client();
        let store = Arc::new(Store::load(c.path(), Arc::new(c.keys.clone())));
        let env = store.add(&s.link(true), NAME).await.unwrap();
        let link = LinkClient::start(env, store);
        reach(&link, LinkState::Connected).await;
        let status = |path: &'static str| {
            let link = link.clone();
            async move {
                let token = link.session_token().expect("a session");
                let head = ReqHead {
                    method: "GET".into(),
                    path: path.into(),
                    headers: vec![("authorization".into(), format!("Bearer {token}"))],
                    ws: false,
                };
                let mut stream = timeout(LIMIT, link.open(head))
                    .await
                    .expect("a stream in time")
                    .unwrap();
                stream.end();
                timeout(LIMIT, stream.response())
                    .await
                    .expect("a response in time")
                    .unwrap()
                    .status
            }
        };
        assert_eq!(status("/api/v1/status").await, 200, "the link works");
        assert_eq!(status("/api/v1/environments").await, 403);
        assert_eq!(status("/api/v1/environments/local").await, 403);
        link.stop();
    }

    #[tokio::test]
    async fn a_non_desktop_host_has_no_environments_routes() {
        let c = client();
        let host = c.host("server").await;
        assert!(host.environments().is_none());
        let url = format!("{}/api/v1/environments", host.url());
        assert_eq!(
            call("GET", &url, Some(&host.shell_token), None).await.0,
            404
        );
        assert_eq!(
            call(
                "POST",
                &url,
                Some(&host.shell_token),
                Some(json!({"link": "x", "name": NAME}))
            )
            .await
            .0,
            404
        );
        assert_eq!(
            call(
                "DELETE",
                &format!("{url}/local"),
                Some(&host.shell_token),
                None
            )
            .await
            .0,
            404
        );
    }

    #[tokio::test]
    async fn stopping_the_host_stops_every_endpoint() {
        let s = server("server").await;
        let c = client();
        let env = c.paired(&s).await;
        let host = c.host("desktop").await;
        let m = host.environments().unwrap();
        m.open(&env.id).await.unwrap();
        let link = link_of(&m, &env.id);
        reach(&link, LinkState::Connected).await;
        host.stop().await.unwrap();
        assert!(port_is_free(env.port).await, "the endpoint still listens");
        assert_eq!((*link.state().borrow()).clone(), LinkState::Offline);
        assert!(matches!(m.open(&env.id).await, Err(BindError::Io(_))));
    }
}
