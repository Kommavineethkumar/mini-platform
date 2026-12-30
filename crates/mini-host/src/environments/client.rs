//! The client end of the link to one environment.
//!
//! A [`LinkClient`] exchanges the environment's device credential for a relay session
//! (`POST /_relay/session`), dials the server's `/_relay/link` with that session's token, exchanges
//! hellos and keeps the multiplexed link up: it redials with backoff when the link drops, exchanges
//! the credential again when the session ends or is about to, and reports what it is doing as a
//! [`LinkState`]. Streams open on whatever link is live; a stream open when its link drops ends
//! with [`LinkError::Closed`] and is never resumed on the next one.
//!
//! Two states are final and end the task: [`LinkState::Revoked`] (the server refused the
//! credential) and [`LinkState::Mismatch`] (the two Minis cannot talk; the message says which to
//! update). In both, [`LinkClient::open`] fails at once.
use super::{store::net_error, Environment, Store};
use crate::relay::link::{
    hello_message, local_hello, mux, read_hello, Hello, Incoming, LinkError, LinkStream, MuxHandle,
    ReqHead, Role, LINK_PROTOCOL, MESSAGE_MAX, PATH,
};
use futures_util::{SinkExt, StreamExt};
use mini_contract::now_ms;
use serde::Serialize;
use std::{
    cmp::Ordering,
    sync::{
        atomic::{AtomicBool, Ordering as AtomicOrdering},
        Arc, Mutex, MutexGuard, PoisonError,
    },
    time::Duration,
};
use tokio::{
    sync::{watch, Notify},
    time::{sleep, sleep_until, timeout, timeout_at, Instant},
};
use tokio_tungstenite::tungstenite::{
    self, client::IntoClientRequest, protocol::WebSocketConfig, Message,
};
use zeroize::Zeroizing;

/// How long the WebSocket handshake may take, and then the server's hello.
const HANDSHAKE_LIMIT: Duration = Duration::from_secs(5);
/// How long `open` waits for a link before it gives up.
const OPEN_WAIT: Duration = Duration::from_secs(10);
/// How long one `POST /_relay/session` may take.
const EXCHANGE_LIMIT: Duration = Duration::from_secs(10);
/// Redial backoff: the first wait, doubled after every failure up to the cap.
const BACKOFF_MIN: Duration = Duration::from_millis(100);
const BACKOFF_MAX: Duration = Duration::from_secs(2);
/// A link counts as up once it has stayed up this long: only then is the backoff reset and the
/// environment's last connection recorded, so a server that says hello and closes is not
/// redialled in a tight loop nor makes the client rewrite `environments.json` every time.
const STABLE_AFTER: Duration = Duration::from_secs(10);
/// A session is renewed this long before it expires.
const RENEW_BEFORE_MS: i64 = 10 * 60 * 1000;
/// The soonest a renewal is scheduled, so a short-lived session cannot make renewals spin.
const RENEW_SOONEST: Duration = Duration::from_secs(60);
/// When a renewal fails without ending the link, the next try comes this much later.
const RENEW_RETRY: Duration = Duration::from_secs(30);
/// Close codes the server's link endpoint uses (`relay::link::server`).
const CLOSE_SESSION_ENDED: u16 = 4401;
const CLOSE_MISMATCH: u16 = 4406;
/// Largest link message accepted, as the server bounds it: a packed message is at most
/// `MESSAGE_MAX` bytes of frames before deflate, which grows incompressible input by far less.
const LINK_MESSAGE_MAX: usize = 2 * MESSAGE_MAX;

type Socket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// What the link to an environment is doing.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum LinkState {
    /// Not connected yet since the client started.
    Connecting,
    Connected,
    /// Was connected or tried to; redialling.
    Offline,
    /// The two Minis cannot talk; `message` says which one to update. Final.
    Mismatch {
        message: String,
    },
    /// The server no longer accepts this device. Final: it must be paired again.
    Revoked,
    /// The environment's local port is taken by another program.
    PortInUse {
        port: u16,
    },
}

impl LinkState {
    fn is_final(&self) -> bool {
        matches!(self, Self::Revoked | Self::Mismatch { .. })
    }
}

/// The link to one environment. Cheap to clone; the link stops when the last clone is dropped or
/// [`stop`](Self::stop) is called.
#[derive(Clone)]
pub struct LinkClient {
    shared: Arc<Shared>,
    task: Arc<Task>,
}

impl LinkClient {
    /// Starts connecting to `env` in the background. Must be called inside a Tokio runtime.
    ///
    /// Only an `https://` address is dialled; anything else ends in [`LinkState::Mismatch`]
    /// before the device credential is read. Tests also dial their local `http://127.0.0.1`.
    pub fn start(env: Environment, store: Arc<Store>) -> LinkClient {
        LinkClient::launch(env, store, cfg!(test), STABLE_AFTER)
    }

    /// [`start`](Self::start), with `allow_loopback` admitting `http://127.0.0.1` and
    /// `stable_after` standing in for [`STABLE_AFTER`].
    fn launch(
        env: Environment,
        store: Arc<Store>,
        allow_loopback: bool,
        stable_after: Duration,
    ) -> LinkClient {
        let shared = Arc::new(Shared {
            env,
            store,
            stable_after,
            allow_loopback,
            state: watch::channel(LinkState::Connecting).0,
            handle: Mutex::new(None),
            server: Mutex::new(None),
            token: Mutex::new(None),
            sessions: watch::channel(0).0,
            stopped: AtomicBool::new(false),
            stops: Notify::new(),
        });
        let task = tokio::spawn(run(shared.clone()));
        LinkClient {
            shared,
            task: Arc::new(Task(Mutex::new(task.abort_handle()))),
        }
    }

    /// Starts the link task again if it ended without a final state (a failed credential read
    /// ends it in `Offline`), or in a mismatch (the person may have updated the other Mini since, as
    /// the message told them to), reading the credential afresh. Returns whether it started one: at
    /// most one per call, and never once the link is revoked or stopped.
    pub fn revive(&self) -> bool {
        let mut task = lock(&self.task.0);
        // `stop` raises `stopped` before it takes this lock to abort the task.
        if !task.is_finished()
            || self.shared.stopped.load(AtomicOrdering::Acquire)
            || *self.shared.state.borrow() == LinkState::Revoked
        {
            return false;
        }
        self.shared.state.send_if_modified(|state| {
            let mismatched = matches!(state, LinkState::Mismatch { .. });
            if mismatched {
                *state = LinkState::Connecting;
            }
            mismatched
        });
        tracing::debug!(environment = %self.shared.env.id, "restarting the link task");
        *task = tokio::spawn(run(self.shared.clone())).abort_handle();
        true
    }

    /// Whether the link task has ended, for tests that wait for it.
    #[cfg(test)]
    fn task_ended(&self) -> bool {
        lock(&self.task.0).is_finished()
    }

    pub fn state(&self) -> watch::Receiver<LinkState> {
        self.shared.state.subscribe()
    }

    /// The last hello the server sent, kept while the link is down.
    pub fn server(&self) -> Option<Hello> {
        lock(&self.shared.server).clone()
    }

    /// The current relay session's token, for the requests streams carry. It changes when the
    /// session is exchanged again, and is `None` once the session is known to have ended, in a
    /// final state and after [`stop`](Self::stop).
    pub fn session_token(&self) -> Option<String> {
        lock(&self.shared.token).clone()
    }

    /// Counts the sessions the client has gone live with, so a test can wait for a renewal.
    #[cfg(test)]
    fn sessions(&self) -> watch::Receiver<u64> {
        self.shared.sessions.subscribe()
    }

    /// Opens a stream for `head` on the live link. While the link is down this waits up to 10 s
    /// for it ([`LinkError::Timeout`] after that); once revoked, mismatched or stopped it fails at
    /// once with [`LinkError::Closed`]. `head` is sent as it is: it carries its own credential.
    pub async fn open(&self, head: ReqHead) -> Result<LinkStream, LinkError> {
        self.open_by(head, Instant::now() + OPEN_WAIT).await
    }

    /// [`open`](Self::open), waiting for the link until `deadline` rather than for 10 s.
    pub(crate) async fn open_by(
        &self,
        head: ReqHead,
        deadline: Instant,
    ) -> Result<LinkStream, LinkError> {
        let handle = self
            .live_by(deadline, |shared| lock(&shared.handle).clone())
            .await?;
        handle.open(head).await
    }

    /// The session token once the link is live, waiting for it until `deadline`
    /// ([`LinkError::Timeout`] after that); [`LinkError::Closed`] at once when revoked,
    /// mismatched or stopped.
    pub(crate) async fn session_by(&self, deadline: Instant) -> Result<String, LinkError> {
        self.live_by(deadline, |shared| lock(&shared.token).clone())
            .await
    }

    /// The one wait for a live link: `pick` reads what the caller needs from a connected link,
    /// retried on every state change until `deadline`. A stop ends the wait at once, whatever
    /// the state was.
    async fn live_by<T>(
        &self,
        deadline: Instant,
        pick: impl Fn(&Shared) -> Option<T>,
    ) -> Result<T, LinkError> {
        let mut state = self.state();
        let live = async {
            loop {
                // Registered before `stopped` is read, so a stop between the two still wakes it.
                let stops = self.shared.stops.notified();
                tokio::pin!(stops);
                stops.as_mut().enable();
                if self.shared.stopped.load(AtomicOrdering::Acquire) {
                    return Err(LinkError::Closed);
                }
                let current = state.borrow_and_update().clone();
                if current.is_final() {
                    return Err(LinkError::Closed);
                }
                if current == LinkState::Connected {
                    if let Some(value) = pick(&self.shared) {
                        return Ok(value);
                    }
                }
                tokio::select! {
                    changed = state.changed() => if changed.is_err() {
                        return Err(LinkError::Closed);
                    },
                    () = &mut stops => {}
                }
            }
        };
        timeout_at(deadline, live)
            .await
            .map_err(|_| LinkError::Timeout)?
    }

    /// Stops the link for good: the task ends and the live link closes, ending its streams.
    pub fn stop(&self) {
        self.shared.stopped.store(true, AtomicOrdering::Release);
        lock(&self.task.0).abort();
        // `publish` checks `stopped` and stores its link under this lock, so a link published
        // concurrently is either refused there or taken here.
        let handle = lock(&self.shared.handle).take();
        if let Some(handle) = handle {
            handle.close();
        }
        *lock(&self.shared.token) = None;
        // `set` checks `stopped` inside the channel's lock, so no state lands after this one.
        self.shared.state.send_if_modified(|state| {
            let changed = !state.is_final() && *state != LinkState::Offline;
            if changed {
                *state = LinkState::Offline;
            }
            changed
        });
        self.shared.stops.notify_waiters();
    }
}

/// Aborts the link task once every [`LinkClient`] clone is gone.
/// The handle is replaced when [`LinkClient::revive`] starts the task again.
struct Task(Mutex<tokio::task::AbortHandle>);

impl Drop for Task {
    fn drop(&mut self) {
        lock(&self.0).abort();
    }
}

struct Shared {
    env: Environment,
    store: Arc<Store>,
    /// How long a link must stay up to count as up ([`STABLE_AFTER`] outside tests).
    stable_after: Duration,
    /// Admits `http://127.0.0.1` addresses (tests only).
    allow_loopback: bool,
    state: watch::Sender<LinkState>,
    /// The live link's handle, set only while the state is `Connected`.
    handle: Mutex<Option<MuxHandle>>,
    server: Mutex<Option<Hello>>,
    token: Mutex<Option<String>>,
    /// How many sessions have gone live; never the token itself.
    sessions: watch::Sender<u64>,
    stopped: AtomicBool,
    /// Wakes every wait for a live link when the link is stopped, even if its state is
    /// unchanged by the stop (it was already offline).
    stops: Notify,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A relay session the server issued for the device credential.
struct Session {
    token: String,
    /// When the server will stop accepting `token`, in ms since the epoch.
    expires_at: i64,
}

impl Session {
    /// When to exchange the credential for the next session.
    fn renew_at(&self) -> Instant {
        let ms = (self.expires_at - now_ms() - RENEW_BEFORE_MS).max(0) as u64;
        Instant::now() + Duration::from_millis(ms).max(RENEW_SOONEST)
    }
}

enum ExchangeError {
    /// The server refused the credential: the device is no longer remembered there.
    Refused,
    /// The credential could not be read from the keystore.
    NoCredential(String),
    /// The server could not be reached or answered oddly.
    Unreachable(String),
}

enum DialError {
    /// The two Minis cannot talk; the message is for the person.
    Mismatch(String),
    /// The server no longer accepts the session.
    SessionEnded,
    /// Anything else; worth redialling.
    Failed(String),
}

/// One live link.
struct Live {
    handle: MuxHandle,
    /// Kept so the link is not closed for want of an `Incoming`; a client is never sent streams.
    _incoming: Incoming,
    server: Hello,
    /// The code and reason of the close frame the server ended the link with, if it sent one.
    close: Arc<Mutex<Option<(u16, String)>>>,
}

impl Live {
    /// Waits for the link to end; returns the server's close frame, if it sent one.
    async fn ended(&self) -> Option<(u16, String)> {
        self.handle.closed().await;
        lock(&self.close).take()
    }
}

struct Backoff(Duration);

impl Backoff {
    async fn wait(&mut self) {
        sleep(self.0).await;
        self.0 = (self.0 * 2).min(BACKOFF_MAX);
    }

    fn reset(&mut self) {
        self.0 = BACKOFF_MIN;
    }
}

/// The link task: keeps a link up until the state is final or the client is stopped.
async fn run(shared: Arc<Shared>) {
    // Checked before the keystore is read: the secret never goes to an address that is not secure.
    if !secure_address(&shared.env.address, shared.allow_loopback) {
        let message = format!(
            "{}'s address is not secure. Remove it and add it again.",
            shared.env.name
        );
        return shared.finish(LinkState::Mismatch { message });
    }
    // No redirects: a 307/308 would re-send the device secret to another host.
    let http = match reqwest::Client::builder()
        .timeout(EXCHANGE_LIMIT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Ok(http) => http,
        Err(error) => {
            tracing::error!(environment = %shared.env.id, %error, "cannot build the HTTP client");
            let message = format!(
                "This Mini cannot make secure connections. Restart it to connect to {}.",
                shared.env.name
            );
            return shared.finish(LinkState::Mismatch { message });
        }
    };
    let mut backoff = Backoff(BACKOFF_MIN);
    // Read from the keystore once: every read may show a system prompt.
    let mut secret = None;
    let mut session: Option<Session> = None;
    loop {
        let current = match session.take() {
            Some(current) => current,
            None => match shared.exchange(&http, &mut secret).await {
                Ok(fresh) => fresh,
                Err(ExchangeError::Refused) => return shared.finish(LinkState::Revoked),
                Err(ExchangeError::NoCredential(why)) => {
                    // Retrying would prompt again and again; the next `Manager::open` revives the
                    // task (`LinkClient::revive`), which reads the credential afresh.
                    tracing::warn!(environment = %shared.env.id, error = %why, "no device credential; the link stays offline");
                    return shared.set(LinkState::Offline);
                }
                Err(ExchangeError::Unreachable(why)) => {
                    tracing::debug!(environment = %shared.env.id, error = %why, "session exchange failed");
                    shared.set(LinkState::Offline);
                    backoff.wait().await;
                    continue;
                }
            },
        };
        let mut live = match shared.dial(&current.token).await {
            Ok(live) => live,
            Err(DialError::Mismatch(message)) => {
                return shared.finish(LinkState::Mismatch { message })
            }
            Err(DialError::SessionEnded) => {
                // `session` stays empty: the next round exchanges the credential again.
                shared.forget_session();
                shared.set(LinkState::Offline);
                backoff.wait().await;
                continue;
            }
            Err(DialError::Failed(why)) => {
                tracing::debug!(environment = %shared.env.id, error = %why, "link dial failed");
                session = Some(current);
                shared.set(LinkState::Offline);
                backoff.wait().await;
                continue;
            }
        };
        let mut current = current;
        shared.publish(&live, &current.token).await;

        let mut renew_at = current.renew_at();
        // Once the link has stayed up: reset the backoff and record the connection, once.
        let stable = sleep(shared.stable_after);
        tokio::pin!(stable);
        let mut stayed_up = false;
        let ended = loop {
            tokio::select! {
                ended = live.ended() => break ended,
                () = &mut stable, if !stayed_up => {
                    stayed_up = true;
                    backoff.reset();
                    shared.record_connection().await;
                }
                _ = sleep_until(renew_at) => match shared.exchange(&http, &mut secret).await {
                    // The old link is let go, not closed: streams on it finish, then it closes.
                    Ok(fresh) => match shared.dial(&fresh.token).await {
                        Ok(next) => {
                            live = next;
                            current = fresh;
                            renew_at = current.renew_at();
                            shared.publish(&live, &current.token).await;
                        }
                        Err(DialError::Mismatch(message)) => return shared.finish(LinkState::Mismatch { message }),
                        Err(DialError::SessionEnded | DialError::Failed(_)) => renew_at = Instant::now() + RENEW_RETRY,
                    },
                    Err(ExchangeError::Refused) => return shared.finish(LinkState::Revoked),
                    Err(ExchangeError::NoCredential(_) | ExchangeError::Unreachable(_)) => {
                        renew_at = Instant::now() + RENEW_RETRY;
                    }
                },
            }
        };
        let server = live.server.clone();
        drop(live);
        lock(&shared.handle).take();
        match ended {
            Some((CLOSE_SESSION_ENDED, _)) => {
                // Exchange the credential again; a refusal makes the state `Revoked`.
                shared.forget_session();
                shared.set(LinkState::Offline);
                backoff.wait().await;
            }
            Some((CLOSE_MISMATCH, reason)) => {
                let message = closed_mismatch(&shared.env.name, &reason, Some(&server));
                return shared.finish(LinkState::Mismatch { message });
            }
            _ => {
                session = Some(current);
                shared.set(LinkState::Offline);
                backoff.wait().await;
            }
        }
    }
}

impl Shared {
    /// Sets the state, unless the client was stopped. Receivers wake only on a change.
    fn set(&self, next: LinkState) {
        self.state.send_if_modified(|state| {
            // Checked under the channel's lock, which `stop` takes after raising `stopped`.
            let changed = !self.stopped.load(AtomicOrdering::Acquire) && *state != next;
            if changed {
                *state = next;
            }
            changed
        });
    }

    /// The session is known to have ended: its token is no use to anyone.
    fn forget_session(&self) {
        *lock(&self.token) = None;
    }

    /// Ends the task in a final state, closing the live link if there is one.
    fn finish(&self, state: LinkState) {
        self.forget_session();
        let handle = lock(&self.handle).take();
        if let Some(handle) = handle {
            handle.close();
        }
        self.set(state);
    }

    /// Records in the store that the link to this environment stayed up.
    async fn record_connection(&self) {
        let (store, id) = (self.store.clone(), self.env.id.clone());
        let _ = tokio::task::spawn_blocking(move || store.touch(&id, now_ms())).await;
    }

    /// Makes `live` the link streams open on, and reports `Connected`.
    async fn publish(&self, live: &Live, token: &str) {
        {
            // `stop` raises `stopped` and then takes the handle under this lock: either it is
            // seen here, or the handle stored here is the one `stop` closes.
            let mut handle = lock(&self.handle);
            if self.stopped.load(AtomicOrdering::Acquire) {
                return;
            }
            *lock(&self.server) = Some(live.server.clone());
            *lock(&self.token) = Some(token.to_owned());
            *handle = Some(live.handle.clone());
        }
        self.sessions.send_modify(|count| *count += 1);
        self.set(LinkState::Connected);
    }

    /// Exchanges the device credential for a new relay session.
    async fn exchange(
        &self,
        http: &reqwest::Client,
        secret: &mut Option<Zeroizing<String>>,
    ) -> Result<Session, ExchangeError> {
        let secret = match secret {
            Some(secret) => secret,
            None => {
                let (store, id) = (self.store.clone(), self.env.id.clone());
                let read = tokio::task::spawn_blocking(move || store.secret(&id))
                    .await
                    .map_err(|e| ExchangeError::NoCredential(e.to_string()))?
                    .map_err(|e| ExchangeError::NoCredential(e.to_string()))?;
                secret.insert(read)
            }
        };
        let response = http
            .post(format!("{}/_relay/session", self.env.address))
            .json(&serde_json::json!({ "device": secret.as_str() }))
            .send()
            .await
            .map_err(|e| ExchangeError::Unreachable(net_error(e)))?;
        let status = response.status();
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(ExchangeError::Refused);
        }
        if !status.is_success() {
            return Err(ExchangeError::Unreachable(format!(
                "the session exchange answered {status}"
            )));
        }
        let body: serde_json::Value = response
            .json()
            .await
            .map_err(|e| ExchangeError::Unreachable(net_error(e)))?;
        match (body["token"].as_str(), body["expiresAt"].as_i64()) {
            (Some(token), Some(expires_at)) => Ok(Session {
                token: token.to_owned(),
                expires_at,
            }),
            _ => Err(ExchangeError::Unreachable(
                "the session exchange answered without a session".into(),
            )),
        }
    }

    /// Opens `/_relay/link` with `token`, exchanges hellos and starts the multiplexer.
    async fn dial(&self, token: &str) -> Result<Live, DialError> {
        // No `Origin`: the link is not a browser, and the guard holds an `Origin` to the public origin exactly.
        let request = link_url(&self.env.address, token)?
            .as_str()
            .into_client_request()
            .map_err(|e| DialError::Failed(e.to_string()))?;
        let config = WebSocketConfig::default()
            .max_message_size(Some(LINK_MESSAGE_MAX))
            .max_frame_size(Some(LINK_MESSAGE_MAX));
        let connect = tokio_tungstenite::connect_async_with_config(request, Some(config), true);
        let mut socket = match timeout(HANDSHAKE_LIMIT, connect).await {
            Err(_) => return Err(DialError::Failed("the handshake timed out".into())),
            Ok(Ok((socket, _))) => socket,
            Ok(Err(tungstenite::Error::Http(response))) => {
                return Err(match response.status().as_u16() {
                    404 => DialError::Mismatch(older_server(&self.env.name)),
                    401 => DialError::SessionEnded,
                    status => DialError::Failed(format!("the upgrade answered {status}")),
                });
            }
            Ok(Err(error)) => return Err(DialError::Failed(error.to_string())),
        };
        let first = timeout(HANDSHAKE_LIMIT, self.first_message(&mut socket))
            .await
            .map_err(|_| DialError::Failed("the server sent no hello".into()))??;
        let server = read_hello(&first)
            .ok_or_else(|| DialError::Failed("the server's first message is not a hello".into()))?;
        if let Some(message) = mismatch(&self.env.name, &server) {
            let _ = socket.close(None).await;
            return Err(DialError::Mismatch(message));
        }
        socket
            .send(Message::Binary(hello_message(local_hello()).into()))
            .await
            .map_err(|e| DialError::Failed(e.to_string()))?;

        let close = Arc::new(Mutex::new(None));
        let seen = close.clone();
        let io = socket
            .filter_map(move |message| {
                let seen = seen.clone();
                async move {
                    match message {
                        Ok(Message::Binary(bytes)) => Some(Ok(bytes.to_vec())),
                        Ok(Message::Close(Some(frame))) => {
                            *lock(&seen) = Some((u16::from(frame.code), frame.reason.to_string()));
                            None
                        }
                        Ok(_) => None,
                        Err(error) => Some(Err(error.to_string())),
                    }
                }
            })
            .with(|message: Vec<u8>| async move {
                Ok::<_, tungstenite::Error>(Message::Binary(message.into()))
            })
            .sink_map_err(|error| error.to_string());
        let (handle, incoming) = mux::spawn(Box::pin(io), Role::Client);
        Ok(Live {
            handle,
            _incoming: incoming,
            server,
            close,
        })
    }

    /// The server's first message, skipping control messages.
    async fn first_message(&self, socket: &mut Socket) -> Result<Vec<u8>, DialError> {
        while let Some(message) = socket.next().await {
            match message.map_err(|e| DialError::Failed(e.to_string()))? {
                Message::Binary(bytes) => return Ok(bytes.to_vec()),
                Message::Ping(_) | Message::Pong(_) => {}
                Message::Close(Some(frame)) => {
                    return Err(match u16::from(frame.code) {
                        CLOSE_SESSION_ENDED => DialError::SessionEnded,
                        CLOSE_MISMATCH => DialError::Mismatch(closed_mismatch(
                            &self.env.name,
                            &frame.reason,
                            None,
                        )),
                        code => {
                            DialError::Failed(format!("the server closed the link with {code}"))
                        }
                    });
                }
                other => {
                    return Err(DialError::Failed(format!(
                        "unexpected first message: {other:?}"
                    )))
                }
            }
        }
        Err(DialError::Failed(
            "the server ended the link before its hello".into(),
        ))
    }
}

/// Whether this Mini dials `address`: only `https://`, so the device secret and every request
/// stay encrypted. `allow_loopback` also admits `http://127.0.0.1`, which tests serve on, as
/// [`parse_pair_link`](super::parse_pair_link) does.
fn secure_address(address: &str, allow_loopback: bool) -> bool {
    let Ok(url) = reqwest::Url::parse(address) else {
        return false;
    };
    match url.scheme() {
        "https" => true,
        "http" => allow_loopback && url.host_str() == Some("127.0.0.1"),
        _ => false,
    }
}

/// `wss://{host}/_relay/link?token=…` for an environment's `https://` address (`ws://` for the
/// plain-http local addresses tests use).
fn link_url(address: &str, token: &str) -> Result<reqwest::Url, DialError> {
    let mut url = reqwest::Url::parse(address).map_err(|e| DialError::Failed(e.to_string()))?;
    let scheme = match url.scheme() {
        "https" => "wss",
        "http" => "ws",
        other => return Err(DialError::Failed(format!("cannot dial a {other} address"))),
    };
    url.set_scheme(scheme)
        .map_err(|()| DialError::Failed(format!("cannot dial {address}")))?;
    url.set_path(PATH);
    url.query_pairs_mut().clear().append_pair("token", token);
    Ok(url)
}

fn older_server(name: &str) -> String {
    format!("{name} runs an older Mini. Update it to connect.")
}

fn newer_server(name: &str) -> String {
    format!("This Mini is older than {name}. Update this Mini to connect.")
}

fn api_differs(name: &str) -> String {
    format!("{name} and this Mini use different host API versions. Update both to connect.")
}

/// Why this Mini cannot talk to a server that sent `server`, if it cannot. A different shell build
/// is fine: the client fetches the server's shell.
fn mismatch(name: &str, server: &Hello) -> Option<String> {
    match server.protocol.cmp(&LINK_PROTOCOL) {
        Ordering::Less => Some(older_server(name)),
        Ordering::Greater => Some(newer_server(name)),
        Ordering::Equal if server.api != mini_contract::HOST_API_VERSION => Some(api_differs(name)),
        Ordering::Equal => None,
    }
}

/// The message for a link the server closed with `4406` and `reason` (`protocol` or `api`).
fn closed_mismatch(name: &str, reason: &str, server: Option<&Hello>) -> String {
    if reason == "api" {
        return api_differs(name);
    }
    match server {
        Some(server) if server.protocol > LINK_PROTOCOL => newer_server(name),
        _ => older_server(name),
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::relay::{
        device_tests::{gateway_app, host, pair, revoke_session},
        link::ResHead,
        sessions::Scope,
    };
    use axum::{
        extract::ws::{CloseFrame, Message as AxumMessage, WebSocket, WebSocketUpgrade},
        http::StatusCode,
        routing::get,
        Router,
    };
    use futures_util::FutureExt;
    use mini_seal::osstore::{
        Availability, MemoryKeyStore, OsKeyStore, OsStoreError, ProtectionLevel,
    };
    use std::{net::SocketAddr, sync::atomic::AtomicUsize};
    use tokio::{net::TcpListener, task::JoinSet};
    use zeroize::Zeroizing;

    const NAME: &str = "Studio";

    /// A served host behind the real relay gateway, reached through a proxy that can drop every
    /// connection and refuse new ones ("the server restarts"), plus a store that has paired with it.
    pub(crate) struct Server {
        _dir: tempfile::TempDir,
        _profile: tempfile::TempDir,
        host: crate::RunningHost,
        target: SocketAddr,
        port: u16,
        proxy: Option<tokio::task::JoinHandle<()>>,
        store: Arc<Store>,
        env: Environment,
    }

    impl Server {
        /// Drops every proxied connection and stops accepting.
        pub(crate) async fn stop(&mut self) {
            let proxy = self.proxy.take().expect("the proxy is running");
            proxy.abort();
            let _ = proxy.await;
        }

        /// Accepts connections again, on the same port.
        pub(crate) async fn start(&mut self) {
            let listener = TcpListener::bind(("127.0.0.1", self.port)).await.unwrap();
            self.proxy = Some(tokio::spawn(proxy(listener, self.target)));
        }

        pub(crate) fn client(&self) -> LinkClient {
            LinkClient::start(self.env.clone(), self.store.clone())
        }

        /// [`client`](Self::client), counting a link as up after `stable_after`.
        fn client_stable_after(&self, stable_after: Duration) -> LinkClient {
            LinkClient::launch(self.env.clone(), self.store.clone(), true, stable_after)
        }

        /// The served host behind the gateway.
        pub(crate) fn host(&self) -> &crate::RunningHost {
            &self.host
        }

        /// The record this computer holds for the server.
        pub(crate) fn env(&self) -> &Environment {
            &self.env
        }
    }

    async fn proxy(listener: TcpListener, target: SocketAddr) {
        // Owned by this task: aborting it drops every connection.
        let mut connections = JoinSet::new();
        while let Ok((mut inbound, _)) = listener.accept().await {
            connections.spawn(async move {
                if let Ok(mut outbound) = tokio::net::TcpStream::connect(target).await {
                    let _ = tokio::io::copy_bidirectional(&mut inbound, &mut outbound).await;
                }
            });
        }
    }

    pub(crate) async fn server() -> Server {
        server_with(|gateway| gateway).await
    }

    /// The server, with `wrap` applied to its gateway app (to stand in for other Minis).
    pub(crate) async fn server_with(wrap: impl FnOnce(Router) -> Router) -> Server {
        let (dir, host) = host().await;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let target = listener.local_addr().unwrap();
        let app = wrap(gateway_app(&host, target.port()));
        tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap()
        });
        let public = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = public.local_addr().unwrap().port();
        *host.state.relay.url_override.lock().unwrap() = Some(format!("https://127.0.0.1:{port}"));
        let proxy = Some(tokio::spawn(proxy(public, target)));

        let profile = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::load(profile.path(), Arc::new(MemoryKeyStore::new())));
        let code = pair(&host, Scope::Full, true);
        let env = store
            .add(&format!("http://127.0.0.1:{port}/#pair={code}"), NAME)
            .await
            .unwrap();
        Server {
            _dir: dir,
            _profile: profile,
            host,
            target,
            port,
            proxy,
            store,
            env,
        }
    }

    /// Waits (at most 10 s) for `client` to be in `want`.
    pub(crate) async fn reach(client: &LinkClient, want: LinkState) {
        let mut state = client.state();
        let reached = timeout(
            Duration::from_secs(10),
            state.wait_for(|state| *state == want),
        )
        .await
        .is_ok();
        assert!(reached, "expected {want:?}, still {:?}", *state.borrow());
    }

    fn head(method: &str, path: &str, token: &str, ws: bool) -> ReqHead {
        let headers = vec![("authorization".to_string(), format!("Bearer {token}"))];
        ReqHead {
            method: method.into(),
            path: path.into(),
            headers,
            ws,
        }
    }

    /// Makes a bodiless request through the link; returns its status and body.
    async fn request(client: &LinkClient, path: &str) -> (u16, Vec<u8>) {
        let token = client.session_token().expect("a session");
        let mut stream = client
            .open(head("GET", path, &token, false))
            .await
            .expect("a stream");
        stream.end();
        let status = stream.response().await.unwrap().status;
        let mut body = Vec::new();
        while let Some(chunk) = stream.recv().await {
            body.extend_from_slice(&chunk.unwrap());
        }
        (status, body)
    }

    /// Serves `/_relay/link` as another Mini would, sending `hello` and then running `then`.
    fn fake_link<F, Fut>(hello: Hello, then: F) -> impl FnOnce(Router) -> Router
    where
        F: FnOnce(WebSocket) -> Fut + Clone + Send + Sync + 'static,
        Fut: std::future::Future<Output = ()> + Send + 'static,
    {
        move |gateway| {
            let handler = move |ws: WebSocketUpgrade| async move {
                ws.on_upgrade(move |mut socket| async move {
                    if socket
                        .send(AxumMessage::Binary(hello_message(hello).into()))
                        .await
                        .is_ok()
                    {
                        then(socket).await;
                    }
                })
            };
            Router::new()
                .route(PATH, get(handler))
                .fallback_service(gateway)
        }
    }

    #[tokio::test]
    async fn connects_and_fetches_status_through_the_link() {
        let s = server().await;
        let client = s.client();
        reach(&client, LinkState::Connected).await;
        assert_eq!(client.server(), Some(local_hello()));
        let (status, body) = request(&client, "/api/v1/status").await;
        assert_eq!(status, 200);
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["shellBuild"], crate::assets::shell_build_id());
    }

    #[tokio::test]
    async fn state_goes_connecting_connected_offline_connected_across_a_server_restart() {
        let mut s = server().await;
        let client = s.client();
        assert_eq!(*client.state().borrow(), LinkState::Connecting);
        reach(&client, LinkState::Connected).await;
        s.stop().await;
        reach(&client, LinkState::Offline).await;
        s.start().await;
        reach(&client, LinkState::Connected).await;
        assert_eq!(request(&client, "/api/v1/status").await.0, 200);
    }

    #[tokio::test]
    async fn a_request_made_while_offline_waits_and_succeeds_when_the_link_returns() {
        let mut s = server().await;
        let client = s.client();
        reach(&client, LinkState::Connected).await;
        s.stop().await;
        reach(&client, LinkState::Offline).await;
        // The link is down and stays down until `start`: polled once, the request must be waiting.
        let mut pending = Box::pin(request(&client, "/api/v1/status"));
        assert!(
            futures_util::poll!(&mut pending).is_pending(),
            "the request waits for the link"
        );
        s.start().await;
        assert_eq!(
            timeout(Duration::from_secs(10), pending).await.unwrap().0,
            200
        );
    }

    #[tokio::test]
    async fn a_request_made_while_offline_fails_with_timeout_after_10_seconds() {
        let mut s = server().await;
        let client = s.client();
        reach(&client, LinkState::Connected).await;
        let token = client.session_token().unwrap();
        s.stop().await;
        reach(&client, LinkState::Offline).await;
        tokio::time::pause();
        let started = Instant::now();
        let result = client
            .open(head("GET", "/api/v1/status", &token, false))
            .await;
        assert!(matches!(result, Err(LinkError::Timeout)));
        assert!(
            started.elapsed() >= OPEN_WAIT,
            "gave up after {:?}",
            started.elapsed()
        );
    }

    #[tokio::test]
    async fn a_stream_open_when_the_link_drops_ends_with_closed_and_is_not_resumed() {
        let mut s = server().await;
        let client = s.client();
        reach(&client, LinkState::Connected).await;
        let token = client.session_token().unwrap();
        let mut events = client
            .open(head(
                "GET",
                &format!("/api/v1/events?token={token}"),
                &token,
                true,
            ))
            .await
            .unwrap();
        assert_eq!(events.response().await.unwrap().status, 101);

        s.stop().await;
        let ended = timeout(Duration::from_secs(10), async {
            loop {
                match events.recv().await {
                    Some(Ok(_)) => continue,
                    other => return other,
                }
            }
        })
        .await
        .expect("the stream ends with the link");
        assert_eq!(ended, Some(Err(LinkError::Closed)));

        s.start().await;
        reach(&client, LinkState::Connected).await;
        assert_eq!(
            events.recv().await,
            Some(Err(LinkError::Closed)),
            "the stream stays ended"
        );
        assert_eq!(
            request(&client, "/api/v1/status").await.0,
            200,
            "a new stream uses the new link"
        );
    }

    #[tokio::test]
    async fn a_revoked_device_becomes_revoked_and_open_fails_at_once() {
        let s = server().await;
        let client = s.client();
        reach(&client, LinkState::Connected).await;
        let token = client.session_token().unwrap();
        revoke_session(&s.host, &token);
        reach(&client, LinkState::Revoked).await;
        // Failing at once means on the first poll, without waiting for anything.
        let result = client
            .open(head("GET", "/api/v1/status", &token, false))
            .now_or_never();
        assert!(
            matches!(result, Some(Err(LinkError::Closed))),
            "open did not fail at once"
        );
    }

    #[tokio::test]
    async fn a_revoked_client_has_no_session_token() {
        let s = server().await;
        let client = s.client();
        reach(&client, LinkState::Connected).await;
        revoke_session(&s.host, &client.session_token().unwrap());
        reach(&client, LinkState::Revoked).await;
        assert_eq!(client.session_token(), None);
    }

    #[tokio::test]
    async fn a_stopped_client_has_no_session_token() {
        let s = server().await;
        let client = s.client();
        reach(&client, LinkState::Connected).await;
        client.stop();
        assert_eq!(client.session_token(), None);
        assert_eq!(*client.state().borrow(), LinkState::Offline);
    }

    #[tokio::test]
    async fn an_expired_session_is_exchanged_again_without_help() {
        let s = server().await;
        let client = s.client();
        reach(&client, LinkState::Connected).await;
        let first = client.session_token().unwrap();
        let mut sessions = client.sessions();
        let went_live = *sessions.borrow_and_update();
        // The computer slept past the session: the server no longer knows its token.
        s.host
            .state
            .store
            .token_delete(&crate::state::hash_token(&first))
            .unwrap();
        tokio::time::pause();
        tokio::time::advance(Duration::from_secs(13 * 60 * 60)).await;
        tokio::time::resume();
        // A renewal swaps the link without leaving `Connected`, so wait on the session count.
        let renewed = timeout(
            Duration::from_secs(10),
            sessions.wait_for(|count| *count > went_live),
        )
        .await;
        assert!(
            renewed.is_ok(),
            "a new session, still {:?}",
            *client.state().borrow()
        );
        reach(&client, LinkState::Connected).await;
        assert_ne!(client.session_token(), Some(first));
        assert_eq!(request(&client, "/api/v1/status").await.0, 200);
    }

    #[tokio::test]
    async fn a_server_without_the_endpoint_is_a_mismatch_naming_the_server() {
        let s = server_with(|gateway| {
            Router::new()
                .route(PATH, get(|| async { StatusCode::NOT_FOUND }))
                .fallback_service(gateway)
        })
        .await;
        let client = s.client();
        let message = "Studio runs an older Mini. Update it to connect.".to_string();
        reach(&client, LinkState::Mismatch { message }).await;
        let result = client
            .open(head("GET", "/api/v1/status", "any", false))
            .await;
        assert!(matches!(result, Err(LinkError::Closed)));
    }

    #[tokio::test]
    async fn a_server_speaking_protocol_2_is_a_mismatch_naming_this_mini() {
        let hello = Hello {
            protocol: 2,
            ..local_hello()
        };
        let s = server_with(fake_link(hello, |mut socket: WebSocket| async move {
            let _ = socket.recv().await;
        }))
        .await;
        let client = s.client();
        let message = "This Mini is older than Studio. Update this Mini to connect.".to_string();
        reach(&client, LinkState::Mismatch { message }).await;
    }

    /// "Update this Mini to connect", the message says, and the person did: opening it again is enough.
    #[tokio::test]
    async fn a_mismatched_link_is_tried_again_when_the_person_opens_it() {
        let updated = Arc::new(AtomicBool::new(false));
        let now = updated.clone();
        let s = server_with(move |gateway| {
            let real = gateway.clone();
            let handler = move |request: axum::extract::Request| async move {
                if now.load(AtomicOrdering::SeqCst) {
                    tower::ServiceExt::oneshot(real, request).await.unwrap()
                } else {
                    axum::response::IntoResponse::into_response(StatusCode::NOT_FOUND)
                }
            };
            Router::new().route(PATH, get(handler)).fallback_service(gateway)
        })
        .await;
        let client = s.client();
        let mut state = client.state();
        let ended = state.wait_for(|state| matches!(state, LinkState::Mismatch { .. }));
        assert!(timeout(Duration::from_secs(10), ended).await.is_ok());
        while !client.task_ended() {
            sleep(Duration::from_millis(10)).await;
        }
        updated.store(true, AtomicOrdering::SeqCst);
        assert!(client.revive());
        reach(&client, LinkState::Connected).await;
    }

    #[tokio::test]
    async fn a_4406_close_after_the_hellos_is_a_mismatch_and_ends_the_redials() {
        let dials = Arc::new(AtomicUsize::new(0));
        let counted = dials.clone();
        let s = server_with(move |gateway| {
            fake_link(local_hello(), |mut socket: WebSocket| async move {
                let _ = socket.recv().await;
                let frame = CloseFrame {
                    code: CLOSE_MISMATCH,
                    reason: "api".into(),
                };
                let _ = socket.send(AxumMessage::Close(Some(frame))).await;
            })(gateway)
            .layer(axum::middleware::from_fn(
                move |request: axum::extract::Request, next: axum::middleware::Next| {
                    if request.uri().path() == PATH {
                        counted.fetch_add(1, AtomicOrdering::SeqCst);
                    }
                    next.run(request)
                },
            ))
        })
        .await;
        let client = s.client();
        let message =
            "Studio and this Mini use different host API versions. Update both to connect."
                .to_string();
        reach(&client, LinkState::Mismatch { message }).await;
        // Final: the task ended after its one dial, so the count cannot grow.
        assert_eq!(dials.load(AtomicOrdering::SeqCst), 1);
    }

    /// A listener that counts the requests it receives and answers 200 to each.
    async fn counting_listener() -> (String, Arc<AtomicUsize>) {
        let hits = Arc::new(AtomicUsize::new(0));
        let counted = hits.clone();
        let app = Router::new().fallback(move || {
            let counted = counted.clone();
            async move {
                counted.fetch_add(1, AtomicOrdering::SeqCst);
                "{}"
            }
        });
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (base, hits)
    }

    /// Answers every request with a 307 to `to`.
    fn redirect_to(to: String) -> Router {
        Router::new().fallback(move || {
            let to = to.clone();
            async move { (StatusCode::TEMPORARY_REDIRECT, [("location", to)]) }
        })
    }

    #[tokio::test]
    async fn the_session_exchange_does_not_follow_a_redirect_with_the_device_secret() {
        let (elsewhere, hits) = counting_listener().await;
        // Pairing goes through; from then on the session endpoint redirects elsewhere.
        let redirecting = Arc::new(AtomicBool::new(false));
        let on = redirecting.clone();
        let target = format!("{elsewhere}/_relay/session");
        let s = server_with(move |gateway| {
            let redirect = Router::new().fallback(move || {
                let target = target.clone();
                async move { (StatusCode::TEMPORARY_REDIRECT, [("location", target)]) }
            });
            Router::new().fallback_service(tower::service_fn(move |request: axum::extract::Request| {
                let app = if on.load(AtomicOrdering::SeqCst) { redirect.clone() } else { gateway.clone() };
                tower::ServiceExt::oneshot(app, request)
            }))
        })
        .await;
        redirecting.store(true, AtomicOrdering::SeqCst);
        let client = s.client();
        reach(&client, LinkState::Offline).await;
        sleep(Duration::from_millis(400)).await;
        assert_eq!(hits.load(AtomicOrdering::SeqCst), 0, "the secret went to another host");
        assert_eq!(client.session_token(), None);
    }

    #[tokio::test]
    async fn pairing_does_not_follow_a_redirect_with_the_pairing_code() {
        let (elsewhere, hits) = counting_listener().await;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let app = redirect_to(format!("{elsewhere}/_relay/session"));
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let profile = tempfile::tempdir().unwrap();
        let store = Store::load(profile.path(), Arc::new(MemoryKeyStore::new()));
        assert!(store
            .add(&format!("{address}/#pair=mpair_code"), NAME)
            .await
            .is_err());
        assert_eq!(hits.load(AtomicOrdering::SeqCst), 0, "the code went to another host");
    }

    #[tokio::test]
    async fn a_request_error_names_no_address() {
        let http = reqwest::Client::new();
        let error = http
            .post("http://127.0.0.1:1/_relay/session")
            .send()
            .await
            .expect_err("nothing listens on port 1");
        assert!(error.to_string().contains("127.0.0.1"), "the precondition: reqwest names the URL");
        let text = net_error(error);
        assert!(!text.contains("127.0.0.1") && !text.contains("_relay"), "{text}");
    }

    /// A keystore whose reads fail while `failing` is set.
    #[derive(Default)]
    struct FlakyKeyStore {
        inner: MemoryKeyStore,
        failing: AtomicBool,
    }

    impl OsKeyStore for FlakyKeyStore {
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
            if self.failing.load(AtomicOrdering::SeqCst) {
                return Err(OsStoreError::Unavailable("locked".into()));
            }
            self.inner.read(account)
        }
        fn delete(&self, account: &str) -> Result<(), OsStoreError> {
            self.inner.delete(account)
        }
    }

    #[tokio::test]
    async fn a_failed_credential_read_ends_the_task_offline_and_a_revive_recovers() {
        let s = server().await;
        let keys = Arc::new(FlakyKeyStore::default());
        let secret = s.store.secret(&s.env.id).unwrap();
        keys.inner
            .poke(&super::super::keystore_account(&s.env.id), secret.as_bytes());
        let store = Arc::new(Store::load(s._profile.path(), keys.clone()));
        keys.failing.store(true, AtomicOrdering::SeqCst);

        let client = LinkClient::start(s.env.clone(), store);
        reach(&client, LinkState::Offline).await;
        timeout(Duration::from_secs(5), async {
            while !client.task_ended() {
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("the task ends: retrying would prompt again and again");
        // Still failing: a revive starts one task, which ends again without a busy loop.
        assert!(client.revive());
        assert!(!client.revive(), "at most one task at a time");
        timeout(Duration::from_secs(5), async {
            while !client.task_ended() {
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();

        keys.failing.store(false, AtomicOrdering::SeqCst);
        assert!(client.revive());
        reach(&client, LinkState::Connected).await;
        assert!(!client.revive(), "a running task is left alone");

        // Stopped or final: never revived.
        client.stop();
        timeout(Duration::from_secs(5), async {
            while !client.task_ended() {
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert!(!client.revive());
    }

    /// A keystore that counts its reads.
    #[derive(Default)]
    struct CountingKeyStore {
        inner: MemoryKeyStore,
        reads: AtomicUsize,
    }

    impl OsKeyStore for CountingKeyStore {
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
            self.reads.fetch_add(1, AtomicOrdering::SeqCst);
            self.inner.read(account)
        }
        fn delete(&self, account: &str) -> Result<(), OsStoreError> {
            self.inner.delete(account)
        }
    }

    #[tokio::test]
    async fn a_plain_http_address_is_refused_before_the_secret_is_read() {
        // A listener that would see any request the client made.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let env = Environment {
            id: "env_0123456789ab".into(),
            name: NAME.into(),
            address: format!("http://{}", listener.local_addr().unwrap()),
            scope: Scope::Full,
            port: 7430,
            last_connected_at: None,
        };
        let keys = Arc::new(CountingKeyStore::default());
        keys.inner
            .poke(&super::super::keystore_account(&env.id), b"mdev_secret");
        let profile = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::load(profile.path(), keys.clone()));

        // The production check: loopback is not admitted.
        let client = LinkClient::launch(env, store, false, STABLE_AFTER);
        let message = "Studio's address is not secure. Remove it and add it again.".to_string();
        reach(&client, LinkState::Mismatch { message }).await;
        assert_eq!(
            keys.reads.load(AtomicOrdering::SeqCst),
            0,
            "the secret was read"
        );
        assert!(
            listener.accept().now_or_never().is_none(),
            "the client reached the server"
        );
        assert_eq!(client.session_token(), None);
    }

    #[test]
    fn an_address_with_another_scheme_is_refused() {
        for address in [
            "ws://127.0.0.1:1",
            "wss://example.com",
            "ftp://example.com",
            "",
            "garbage",
            "http://example.com",
        ] {
            assert!(!secure_address(address, true), "{address:?} was accepted");
        }
        assert!(
            !secure_address("http://127.0.0.1:1", false),
            "loopback http without allow_loopback"
        );
        assert!(secure_address("http://127.0.0.1:1", true));
        assert!(secure_address("https://example.com", false));
    }

    #[tokio::test]
    async fn a_different_shell_build_still_connects() {
        let hello = Hello {
            shell_build: "f".repeat(64),
            ..local_hello()
        };
        let s = server_with(fake_link(hello, |mut socket: WebSocket| async move {
            // The client's hello, then a link that answers every stream with 200.
            let _ = socket.recv().await;
            let io = socket
                .filter_map(|message| async move {
                    match message {
                        Ok(AxumMessage::Binary(bytes)) => Some(Ok(bytes.to_vec())),
                        Ok(_) => None,
                        Err(error) => Some(Err(error.to_string())),
                    }
                })
                .with(|message: Vec<u8>| async move {
                    Ok::<_, axum::Error>(AxumMessage::Binary(message.into()))
                })
                .sink_map_err(|error| error.to_string());
            let (_handle, mut incoming) = mux::spawn(Box::pin(io), Role::Server);
            while let Some((_, mut stream)) = incoming.accept().await {
                let _ = stream
                    .respond(ResHead {
                        status: 200,
                        headers: Vec::new(),
                    })
                    .await;
                stream.end();
            }
        }))
        .await;
        let client = s.client();
        reach(&client, LinkState::Connected).await;
        assert_eq!(client.server().unwrap().shell_build, "f".repeat(64));
        assert_eq!(request(&client, "/anything").await.0, 200);
    }

    #[tokio::test]
    async fn a_link_that_stays_up_updates_last_connected_at() {
        let s = server().await;
        assert_eq!(s.store.list()[0].last_connected_at, None);
        let before = now_ms();
        let client = s.client_stable_after(Duration::from_millis(200));
        reach(&client, LinkState::Connected).await;
        // Connected, but not up long enough to count yet.
        assert_eq!(s.store.list()[0].last_connected_at, None);
        let at = timeout(Duration::from_secs(5), async {
            loop {
                if let Some(at) = s.store.list()[0].last_connected_at {
                    return at;
                }
                sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("recorded once the link stayed up");
        assert!(at >= before && at <= now_ms());
    }

    #[tokio::test]
    async fn a_server_that_says_hello_and_closes_is_redialled_with_backoff_and_not_recorded() {
        let dials = Arc::new(AtomicUsize::new(0));
        let counted = dials.clone();
        let s = server_with(fake_link(local_hello(), move |socket: WebSocket| async move {
            counted.fetch_add(1, AtomicOrdering::SeqCst);
            drop(socket);
        }))
        .await;
        let _client = s.client();
        sleep(Duration::from_millis(1600)).await;
        // Backoff 100, 200, 400, 800 ms: about five dials. Resetting after every hello would
        // redial every 100 ms, about fifteen.
        let n = dials.load(AtomicOrdering::SeqCst);
        assert!((2..=6).contains(&n), "{n} dials in 1.6 s");
        assert_eq!(s.store.list()[0].last_connected_at, None);
    }

    #[test]
    fn link_state_serialises_tagged_and_kebab_case() {
        let json = |state: LinkState| serde_json::to_value(state).unwrap();
        assert_eq!(
            json(LinkState::Connected),
            serde_json::json!({"state": "connected"})
        );
        assert_eq!(
            json(LinkState::PortInUse { port: 7430 }),
            serde_json::json!({"state": "port-in-use", "port": 7430})
        );
        assert_eq!(
            json(LinkState::Mismatch {
                message: "m".into()
            }),
            serde_json::json!({"state": "mismatch", "message": "m"})
        );
    }
}
