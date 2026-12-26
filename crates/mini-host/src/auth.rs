//! Token authentication and actor resolution.

use crate::error::{forbidden, token_refused, unauthenticated, ApiError};
#[cfg(test)]
use crate::state::hash_token;
use crate::state::S;
use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use mini_contract::{Actor, MiniError};
use mini_store::TokenKind;
use serde_json::json;
use std::net::SocketAddr;

#[derive(Debug, Clone)]
pub struct Caller {
    pub actor: Actor,
    pub kind: TokenKind,
    /// App identity of app and agent-run tokens.
    pub app_id: Option<String>,
    pub token_hash: String,
    /// App tokens minted for one surface (`POST /apps/{id}/token {surface}`): the surface id. Such a token is narrowed (surfaces.rs).
    pub surface: Option<String>,
    /// Restrictions inherited from a remote session, including by derived app credentials.
    pub read_only: bool,
    pub relay_session: Option<String>,
    /// App tokens minted for one view (`POST /apps/{id}/token {instance}`): that view instance. It is the only identity
    /// `host.webview` accepts for view-scoped ops (api.rs `webview_caller_view`); request headers and bodies cannot
    /// replace it.
    pub instance: Option<String>,
    pub(crate) view_authority: Option<crate::caps::ViewAuthority>,
}

/// A view instance id as tokens carry it and requests name it: 1 to 128 printable characters.
pub(crate) fn valid_instance(v: &str) -> bool {
    !v.is_empty() && v.len() <= 128 && !v.chars().any(char::is_control)
}

impl Caller {
    pub fn is_shell(&self) -> bool {
        self.kind == TokenKind::Shell
    }
    pub fn is_user(&self) -> bool {
        matches!(self.kind, TokenKind::Shell | TokenKind::Cli) && self.actor == Actor::User
    }
    /// S only.
    pub fn need_shell(&self) -> Result<(), ApiError> {
        if self.is_shell() {
            Ok(())
        } else {
            Err(forbidden("Only the Mini shell can do this."))
        }
    }
    /// S or C (as the person).
    pub fn need_sc(&self) -> Result<(), ApiError> {
        if self.is_user() {
            Ok(())
        } else {
            Err(forbidden("Only the Mini shell or CLI can do this."))
        }
    }
    /// S, C or X.
    pub fn need_scx(&self) -> Result<(), ApiError> {
        if matches!(self.kind, TokenKind::Shell | TokenKind::Cli | TokenKind::External) {
            Ok(())
        } else {
            Err(forbidden("Apps cannot do this."))
        }
    }
    /// Deciding a request is the person's act: the shell, or the command line run by the person (`mini approve`,
    /// `mini deny`). Returns the surface the decision is recorded and limited as (`dispatch::DECIDE_SURFACES`): the shell
    /// names its own in the body (`via`), and the command line is always `cli`, whatever the body says. A command-line
    /// call that names an agent (`x-mini-as-agent`) is refused: an agent never decides a request, its own included.
    pub fn need_decider<'a>(&self, via: Option<&'a str>) -> Result<Option<&'a str>, ApiError> {
        use crate::dispatch::CLI_SURFACE;
        match (self.kind, &self.actor) {
            // `cli` is decided from the token, never claimed: a shell that sent it would misstate where the person decided.
            (TokenKind::Shell, _) if via == Some(CLI_SURFACE) => {
                Err(ApiError(MiniError::invalid("`via` cannot be cli here.").with_detail(json!({ "reason": "unknown_surface" }))))
            }
            (TokenKind::Shell, _) => Ok(via),
            (TokenKind::Cli, Actor::User) => Ok(Some(CLI_SURFACE)),
            (TokenKind::Cli, _) => Err(ApiError(
                MiniError::forbidden("An agent cannot approve or deny a request. The person decides: in Mini, or with `mini approve` or `mini deny` run without --as-agent.")
                    .with_detail(json!({ "reason": "agent_cannot_decide" })),
            )),
            _ => Err(forbidden("Only the person can decide a request.")),
        }
    }
}

/// The agent an `x-mini-as-agent` header names: visible ASCII, trimmed, the first 60 characters. `None` when it names
/// nobody (empty, not ASCII, or a control character inside).
fn agent_header_name(value: &axum::http::HeaderValue) -> Option<String> {
    let name = value.to_str().ok()?.trim();
    (!name.is_empty() && !name.chars().any(char::is_control)).then(|| name.chars().take(60).collect())
}

fn token_from_parts(parts: &Parts) -> Option<std::borrow::Cow<'_, str>> {
    if let Some(h) = parts.headers.get(axum::http::header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(t) = h.strip_prefix("Bearer ").or_else(|| h.strip_prefix("bearer ")) {
            return Some(std::borrow::Cow::Borrowed(t.trim()));
        }
    }
    // WebSockets cannot set headers from browsers: accept `?token=` on upgrade requests only.
    let is_ws = parts
        .headers
        .get(axum::http::header::UPGRADE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false);
    if is_ws {
        if let Some(q) = parts.uri.query() {
            for pair in q.split('&') {
                if let Some(v) = pair.strip_prefix("token=") {
                    return Some(std::borrow::Cow::Owned(percent_decode(v)));
                }
            }
        }
    }
    None
}

pub(crate) fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|x| u8::from_str_radix(x, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The agent id of every `mini ... --as-agent NAME` call: the command line is one registered identity, and the name
/// the caller gave says which program it speaks for.
pub const CLI_AGENT_ID: &str = "cli";
const TOKEN_CACHE_TTL: std::time::Duration = std::time::Duration::from_millis(1500);
const AGENT_TOUCH_DEBOUNCE: std::time::Duration = std::time::Duration::from_secs(30);

fn maybe_touch_agent(state: &S, agent_id: &str) {
    let now = std::time::Instant::now();
    let should = {
        let mut map = state.caches.agent_touch.lock().unwrap_or_else(|p| p.into_inner());
        match map.get(agent_id) {
            Some(last) if now.duration_since(*last) < AGENT_TOUCH_DEBOUNCE => false,
            _ => {
                if map.len() > 256 {
                    map.clear();
                }
                map.insert(agent_id.to_string(), now);
                true
            }
        }
    };
    if should {
        let _ = state.store.agent_touch(agent_id);
    }
}

/// Resolve a bearer token to its `Arc<Caller>` using the 64-shard `[u8; 32]` token cache (zero hex encoding and
/// zero `Caller` cloning on hot hits).
pub fn resolve_arc(state: &S, token: &str) -> Result<std::sync::Arc<Caller>, ApiError> {
    let digest = crate::state::hash_token_bytes(token);
    let stamp = (state.store.token_revision(), state.relay.session_epoch());
    if let Some(caller) = state.caches.tokens.get(&digest, stamp.0, stamp.1, TOKEN_CACHE_TTL) {
        if let Actor::External { agent_id, .. } = &caller.actor {
            maybe_touch_agent(state, agent_id);
        }
        return Ok(caller);
    }
    let hash = hex::encode(digest);
    let row = live_token(state, &hash)?;
    let (caller, expires_at) = caller_from_row(state, &hash, row)?;
    let caller = std::sync::Arc::new(caller);
    state.caches.tokens.insert(digest, stamp.0, stamp.1, caller.clone(), expires_at, TOKEN_CACHE_TTL);
    Ok(caller)
}

pub fn resolve(state: &S, token: &str) -> Result<Caller, ApiError> {
    resolve_arc(state, token).map(|c| (*c).clone())
}

fn restricted(row: &mini_store::TokenRow) -> bool {
    row.meta.get("relayScope").is_some_and(|scope| scope.as_str() != Some("full"))
}

/// Derived credentials inherit every ancestor's expiry, revocation and most restrictive scope.
pub(crate) fn live_token(state: &S, hash: &str) -> Result<mini_store::TokenRow, ApiError> {
    let mut row = state.store.token_lookup(hash).map_err(ApiError)?.ok_or_else(unauthenticated)?;
    check_relay_epoch(state, &row)?;
    let mut parent = row.meta.get("parentToken").cloned();
    // A bounded walk also rejects corrupt cycles instead of hanging authentication.
    for _ in 0..16 {
        let Some(value) = parent else { return Ok(row) };
        let hash = value.as_str().ok_or_else(unauthenticated)?;
        let ancestor = state.store.token_lookup(hash).map_err(ApiError)?.ok_or_else(unauthenticated)?;
        check_relay_epoch(state, &ancestor)?;
        if restricted(&ancestor) {
            row.meta["relayScope"] = serde_json::json!("read-only");
        }
        if let Some(id) = ancestor.meta.get("relaySession") {
            row.meta["relaySession"] = id.clone();
        }
        if let Some(expiry) = ancestor.expires_at {
            row.expires_at = Some(row.expires_at.map_or(expiry, |own| own.min(expiry)));
        }
        parent = ancestor.meta.get("parentToken").cloned();
    }
    Err(unauthenticated())
}

/// Fast liveness check for a known token hash (e.g. a Relay session checking every asset request):
/// checks the revision- and epoch-stamped 64-shard in-RAM token cache before falling back to SQLite `live_token`.
/// On a cache miss, populates the in-RAM token cache so parallel asset loads do not serialize on SQLite.
/// Any token deletion bumps `token_revision` and any Relay reset bumps `session_epoch`, so revocation is immediate.
pub(crate) fn is_token_live_fast(state: &S, hash: &str) -> bool {
    let stamp = (state.store.token_revision(), state.relay.session_epoch());
    let mut digest = [0u8; 32];
    let has_digest = hash.len() == 64 && hex::decode_to_slice(hash, &mut digest).is_ok();
    if has_digest && state.caches.tokens.is_live(&digest, stamp.0, stamp.1, TOKEN_CACHE_TTL) {
        return true;
    }
    let Ok(row) = live_token(state, hash) else {
        return false;
    };
    if has_digest {
        if let Ok((caller, expires_at)) = caller_from_row(state, hash, row) {
            state.caches.tokens.insert(digest, stamp.0, stamp.1, std::sync::Arc::new(caller), expires_at, TOKEN_CACHE_TTL);
        }
    }
    true
}

fn caller_from_row(state: &S, hash: &str, row: mini_store::TokenRow) -> Result<(Caller, Option<i64>), ApiError> {
    let expires_at = row.expires_at;
    let actor = match row.kind {
        TokenKind::Shell | TokenKind::Cli => Actor::User,
        TokenKind::App => Actor::App { app_id: row.app_id.clone().ok_or_else(unauthenticated)? },
        TokenKind::AgentRun => Actor::Agent {
            run_id: row.meta.get("runId").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
            app_id: row.app_id.clone().ok_or_else(unauthenticated)?,
        },
        TokenKind::External => {
            let agent_id = row.agent_id.clone().ok_or_else(unauthenticated)?;
            let agent = state.store.agent_get(&agent_id).map_err(ApiError)?.ok_or_else(unauthenticated)?;
            if agent.status != "active" {
                return Err(unauthenticated());
            }
            maybe_touch_agent(state, &agent_id);
            Actor::External { agent_id, name: agent.name }
        }
    };
    let surface = row.meta.get("surface").and_then(|v| v.as_str()).map(String::from);
    let read_only = restricted(&row);
    let relay_session = row.meta.get("relaySession").and_then(|v| v.as_str()).map(String::from);
    let instance = (row.kind == TokenKind::App)
        .then(|| row.meta.get("instance").and_then(|v| v.as_str()).filter(|v| valid_instance(v)).map(String::from))
        .flatten();
    let view_authority = instance.as_ref().and_then(|_| serde_json::from_value(row.meta["viewAuthority"].clone()).ok());
    Ok((
        Caller { actor, kind: row.kind, app_id: row.app_id, token_hash: hash.to_owned(), surface, read_only, relay_session, instance, view_authority },
        expires_at,
    ))
}

fn check_relay_epoch(state: &S, row: &mini_store::TokenRow) -> Result<(), ApiError> {
    if row.meta["relay"].as_bool() == Some(true)
        && row.meta["relayEpoch"].as_u64().unwrap_or(0) != state.relay.session_epoch() {
        return Err(unauthenticated());
    }
    Ok(())
}

/// Default deny: GET proxies and WebSocket upgrades may mutate state too.
pub(crate) fn read_only_route_allowed(method: &axum::http::Method, path: &str) -> bool {
    use axum::http::Method;
    let Some(path) = path.strip_prefix("/api/v1/") else { return false };
    let mut it = path.split('/');
    let p0 = it.next();
    let p1 = it.next();
    let p2 = it.next();
    let p3 = it.next();
    if *method == Method::POST {
        // This credential is parent-linked by app_token and cannot escape its scope.
        return p0 == Some("apps") && p1.is_some_and(|id| !id.is_empty()) && p2 == Some("token") && p3.is_none();
    }
    if !matches!(*method, Method::GET | Method::HEAD) {
        return false;
    }
    matches!(path,
        "status" | "bootstrap" | "contexts" | "apps" | "layout" | "sessions" | "sidebar" | "widgets"
        | "settings" | "settings/core" | "policy" | "actions" | "grants" | "rules" | "trust"
        | "requests" | "activity" | "activity/stats" | "events" | "surfaces" | "remote/state"
    ) || (p3.is_none()
        && p1.is_some_and(|id| !id.is_empty())
        && matches!(
            (p0, p2),
            (Some("apps"), None)
                | (Some("apps"), Some("settings" | "icon" | "org-config" | "update-policy"))
                | (Some("requests"), None)
                | (Some("requests"), Some("wait"))
        ))
}

/// [`live_token`] for a long-lived socket, which re-checks on every frame. A live answer is reused until it could have
/// changed: a token deletion (the store's revision), a relay session epoch change or the chain's earliest expiry.
pub(crate) struct LiveCheck<'a> {
    state: &'a S,
    hash: &'a str,
    /// `(token revision, relay epoch, effective expiry)` when the token was last found live.
    live: Option<(u64, u64, Option<i64>)>,
}

impl<'a> LiveCheck<'a> {
    pub(crate) fn new(state: &'a S, hash: &'a str) -> Self {
        Self { state, hash, live: None }
    }

    pub(crate) fn is_live(&mut self) -> bool {
        // Read the stamp before the lookup: a deletion racing the lookup moves the revision past what is cached.
        let stamp = (self.state.store.token_revision(), self.state.relay.session_epoch());
        if let Some((revision, epoch, expires_at)) = self.live {
            if (revision, epoch) == stamp && expires_at.is_none_or(|e| mini_contract::now_ms() < e) {
                return true;
            }
        }
        self.live = live_token(self.state, self.hash).ok().map(|row| (stamp.0, stamp.1, row.expires_at));
        self.live.is_some()
    }
}

/// How often the host-wide watcher asks SQLite whether another connection committed (another `mini` process
/// deleting a token behind the host's back). One watcher per store serves every socket, so this no longer scales
/// with the number of open sockets; a revocation made elsewhere reaches every socket within one period plus
/// [`BUSY_RETRIES`] x [`BUSY_RETRY`], well inside the 1.2 s promise.
const EXTERNAL_POLL: std::time::Duration = std::time::Duration::from_millis(500);
/// While this process's writer is busy the version cannot be read without queueing behind it: try again shortly,
/// then fail closed (every socket re-checks its token through the reader pool).
const BUSY_RETRY: std::time::Duration = std::time::Duration::from_millis(25);
const BUSY_RETRIES: u32 = 4;

/// The host-wide watcher of one store's external commits. Its value is a generation that moves whenever an
/// external commit may have deleted a token; sockets hold receivers and re-check when it moves.
struct ExternalWatch {
    generation: tokio::sync::watch::Sender<u64>,
    #[cfg(test)]
    polls: std::sync::atomic::AtomicU64,
}

/// Live watchers, keyed by store. Weak both ways: a watcher never keeps a store open, and an entry whose task has
/// ended (no subscribers left, its store closed, or its runtime shut down) is replaced by the next subscriber.
type WatchEntry = (std::sync::Weak<mini_store::Store>, std::sync::Weak<ExternalWatch>);
static EXTERNAL_WATCHES: std::sync::Mutex<Vec<WatchEntry>> = std::sync::Mutex::new(Vec::new());

/// Subscribe to `store`'s external commits, starting its watcher if none is running. A new watcher reads its
/// baseline version before this returns, so a commit after subscription is never folded into the baseline.
fn external_changes(store: &std::sync::Arc<mini_store::Store>) -> tokio::sync::watch::Receiver<u64> {
    let mut watches = EXTERNAL_WATCHES.lock().unwrap_or_else(|p| p.into_inner());
    watches.retain(|(s, w)| s.strong_count() > 0 && w.strong_count() > 0);
    let existing = watches
        .iter()
        .find(|(s, _)| std::ptr::eq(s.as_ptr(), std::sync::Arc::as_ptr(store)))
        .and_then(|(_, w)| w.upgrade());
    if let Some(watch) = existing {
        return watch.generation.subscribe();
    }
    let (generation, rx) = tokio::sync::watch::channel(0);
    let watch = std::sync::Arc::new(ExternalWatch {
        generation,
        #[cfg(test)]
        polls: Default::default(),
    });
    watches.push((std::sync::Arc::downgrade(store), std::sync::Arc::downgrade(&watch)));
    tokio::spawn(watch_external(std::sync::Arc::downgrade(store), watch, store.try_external_data_version()));
    rx
}

/// Whether a poll means "something may have changed outside": a different version than last time, a first
/// readable version after an unreadable baseline, or no readable version at all (fail closed).
fn external_moved(last: &mut Option<i64>, polled: Option<i64>) -> bool {
    match polled {
        Some(v) if *last == Some(v) => false,
        Some(v) => {
            *last = Some(v);
            true
        }
        None => true,
    }
}

async fn watch_external(store: std::sync::Weak<mini_store::Store>, watch: std::sync::Arc<ExternalWatch>, mut last: Option<i64>) {
    let mut tick = tokio::time::interval_at(tokio::time::Instant::now() + EXTERNAL_POLL, EXTERNAL_POLL);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        if watch.generation.receiver_count() == 0 {
            return;
        }
        let Some(store) = store.upgrade() else { return };
        let mut polled = store.try_external_data_version();
        for _ in 0..BUSY_RETRIES {
            if polled.is_some() {
                break;
            }
            tokio::time::sleep(BUSY_RETRY).await;
            polled = store.try_external_data_version();
        }
        drop(store);
        #[cfg(test)]
        watch.polls.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if external_moved(&mut last, polled) {
            watch.generation.send_modify(|g| *g = g.wrapping_add(1));
        }
    }
}

#[cfg(test)]
static SOCKET_WAKEUPS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Wait until `hash` is revoked or expired. Wakes immediately on token/session/app/agent lifecycle events
/// via `state.token_changed` (without subscribing to or cloning every event on the global bus), and on the
/// store's host-wide external-commit watcher for deletions the store's revision cannot see. An idle socket
/// is never woken by a timer of its own.
pub(crate) async fn wait_until_invalid(state: &S, hash: &str) {
    // Subscribe before the first check: a deletion after it either moves the generation or is read by the check.
    let mut external = external_changes(&state.store);
    let mut check = LiveCheck::new(state, hash);
    loop {
        #[cfg(test)]
        SOCKET_WAKEUPS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        // Register interest before checking validity so a revocation cannot fall between check and wait.
        let notified = state.token_changed.notified();
        external.borrow_and_update();
        if !check.is_live() {
            return;
        }
        let expiry_sleep = check.live.and_then(|(_, _, exp)| exp).map(|exp| {
            let wait_ms = (exp - mini_contract::now_ms()).max(0) as u64 + 5;
            tokio::time::sleep(std::time::Duration::from_millis(wait_ms))
        });
        tokio::select! {
            _ = notified => {},
            _ = async {
                if let Some(s) = expiry_sleep {
                    s.await;
                } else {
                    std::future::pending::<()>().await;
                }
            } => {
                check.live = None;
            }
            changed = external.changed() => {
                // The cached answer cannot see an external deletion: ask the database again.
                check.live = None;
                if changed.is_err() {
                    // The watcher ended (its runtime shut down): join or start a live one, then re-check.
                    external = external_changes(&state.store);
                }
            }
        }
    }
}

impl FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let mut caller = if let Some(cached) = parts.extensions.get::<Caller>() {
            cached.clone()
        } else {
            // Refused here, the request has done nothing yet: the mark lets a view that slept past its token's end ask again.
            let token = token_from_parts(parts).ok_or_else(|| token_refused(unauthenticated()))?;
            resolve(state, &token).map_err(token_refused)?
        };
        if caller.read_only {
            let path = parts.extensions.get::<axum::extract::OriginalUri>().map(|uri| uri.0.path()).unwrap_or(parts.uri.path());
            if !read_only_route_allowed(&parts.method, path) {
                return Err(forbidden("This remote session is read-only."));
            }
        }
        crate::surfaces::guard_route(&caller, parts)?;
        // `mini call --as-agent`: the CLI token may act as an external agent named in the header. A header that names
        // nobody is refused, not ignored: ignoring it would run a call that asked to be an agent's as the person, unasked.
        if caller.kind == TokenKind::Cli {
            if let Some(value) = parts.headers.get("x-mini-as-agent") {
                let name = agent_header_name(value)
                    .ok_or_else(|| ApiError(MiniError::invalid("x-mini-as-agent must name the agent: 1 to 60 visible ASCII characters.").with_detail(json!({ "reason": "agent_name" }))))?;
                caller.actor = Actor::External { agent_id: CLI_AGENT_ID.into(), name };
            }
        }
        Ok(caller)
    }
}

/// Rejects requests that are not from loopback or whose `Host` is not a loopback name (DNS rebinding).
pub fn require_loopback(parts_addr: Option<SocketAddr>, host_header: Option<&str>) -> Result<(), ApiError> {
    if let Some(a) = parts_addr {
        if !a.ip().is_loopback() {
            return Err(forbidden("Only local clients can do this."));
        }
    }
    if let Some(h) = host_header {
        let name = h.rsplit_once(':').map(|(n, _)| n).unwrap_or(h);
        if !matches!(name, "127.0.0.1" | "localhost" | "[::1]") {
            return Err(forbidden("Only local clients can do this."));
        }
    }
    Ok(())
}

/// Extractor for loopback-only, unauthenticated endpoints.
pub struct Loopback;

impl FromRequestParts<S> for Loopback {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let addr = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0);
        let host = parts.headers.get(axum::http::header::HOST).and_then(|v| v.to_str().ok());
        require_loopback(addr, host)?;
        Ok(Loopback)
    }
}

/// Rejects browser requests from any page but the host's own: an `Origin` header must be the host's
/// origin (`http://127.0.0.1:<port>`, `http://localhost:<port>`, `http://[::1]:<port>`), and a
/// `Sec-Fetch-Site` header must say `same-origin` (or `none`, the person typing the URL). Native
/// clients (CLI, MCP clients, Node scripts) send neither and pass.
pub fn require_same_origin(headers: &axum::http::HeaderMap, port: u16) -> Result<(), ApiError> {
    if let Some(site) = headers.get("sec-fetch-site") {
        let site = site.to_str().unwrap_or("");
        if !matches!(site, "same-origin" | "none") {
            return Err(forbidden("Only Mini itself can do this."));
        }
    }
    if let Some(origin) = headers.get(axum::http::header::ORIGIN) {
        let o = origin.to_str().unwrap_or("");
        let own = [format!("http://127.0.0.1:{port}"), format!("http://localhost:{port}"), format!("http://[::1]:{port}")];
        if !own.iter().any(|x| x == o) {
            return Err(forbidden("Only Mini itself can do this."));
        }
    }
    Ok(())
}

/// The fixed answer to a token-less file request refused by [`from_own_page`].
pub const NOT_OWN_PAGE: &str = "This file is served to this server's own pages only.";

/// The fixed answer to a token-less file request under a name that is not this server's
/// ([`names_this_server`]).
pub const NOT_OWN_NAME: &str = "This file is served under this server's own names only.";

/// Whether a request for a file served WITHOUT a token comes from a page of this same server, as
/// the browser tells it. Any website can frame `<iframe sandbox="allow-scripts">` and fetch from it
/// (`Origin: null`), or include a file with `<script src>` (no `Origin`); only the `Referer` and
/// `Sec-Fetch-Site` the browser sets tell those apart from this server's own pages.
///
/// - A `Referer`, when present, must name exactly the request's `Host` (host and port as sent,
///   never the scheme: behind the Relay tunnel the scheme differs). A present, foreign Referer
///   always refuses; a matching one passes whatever `Sec-Fetch-Site` says (this server's own
///   sandboxed frames are reported `cross-site`).
/// - Without a Referer: `Origin: null` refuses (a sandboxed frame must name its page), as does a
///   `Sec-Fetch-Site` other than `same-origin` or `none`; no `Origin`, no `Referer` and no such
///   header is a navigation typed by the person, the desktop window's first load or a local process.
/// - Any of these headers sent twice, or not text, refuses.
///
/// It decides only what the browser says about the page. A page at another name rebound to
/// 127.0.0.1 names itself in both `Host` and `Referer` and passes it: the name the request came
/// under is [`names_this_server`]'s, which every caller checks as well (the client endpoint has
/// its own exact-`Host` rule).
pub fn from_own_page(headers: &axum::http::HeaderMap) -> bool {
    use axum::http::header;
    let (Ok(host), Ok(referer), Ok(origin), Ok(site)) = (
        single(headers, header::HOST.as_str()),
        single(headers, header::REFERER.as_str()),
        single(headers, header::ORIGIN.as_str()),
        single(headers, "sec-fetch-site"),
    ) else {
        return false;
    };
    let names_host = |url: &str| host.is_some_and(|host| authority(url).is_some_and(|a| a.eq_ignore_ascii_case(host)));
    match referer {
        Some(referer) => names_host(referer) && origin.is_none_or(|origin| origin == "null" || names_host(origin)),
        None => {
            site.is_none_or(|site| matches!(site, "same-origin" | "none")) && origin.is_none_or(|origin| origin != "null" && names_host(origin))
        }
    }
}

/// [`from_own_page`], but the browser must positively say so: a matching `Referer`, or a
/// `Sec-Fetch-Site` of `same-origin` / `none`. A request with neither (a browser without fetch
/// metadata, or a non-browser client) is refused. For what hands out a bearer capability, such as
/// the Relay gateway's asset grant.
pub fn says_own_page(headers: &axum::http::HeaderMap) -> bool {
    use axum::http::header;
    from_own_page(headers) && (headers.contains_key(header::REFERER) || headers.contains_key("sec-fetch-site"))
}

/// Whether `host` (a request's `Host` header) is one of this server's own names: a loopback literal
/// with the port it listens on. The host listens on 127.0.0.1 only, so these are all the names a
/// browser reaches it under directly; a request the Relay gateway delivered carries the tunnel's
/// name instead, which the gateway has already checked (it marks such a request, see
/// `relay::gateway::Relayed`). Any other name is a page rebound to 127.0.0.1 (DNS rebinding).
pub fn names_this_server(host: Option<&str>, port: u16) -> bool {
    let Some(host) = host else { return false };
    let Some((name, p)) = host.rsplit_once(':') else { return false };
    p.parse::<u16>() == Ok(port)
        && (name == "127.0.0.1" || name == "[::1]" || name.eq_ignore_ascii_case("localhost"))
}

/// The one value of header `name`: `Ok(None)` when absent, `Err` when sent more than once or not text.
fn single<'a>(headers: &'a axum::http::HeaderMap, name: &str) -> Result<Option<&'a str>, ()> {
    let mut values = headers.get_all(name).iter();
    let first = values.next();
    if values.next().is_some() {
        return Err(());
    }
    first.map(|value| value.to_str().map_err(|_| ())).transpose()
}

/// The `host[:port]` of an absolute URL, as written: `None` for anything else, or one with user info.
fn authority(url: &str) -> Option<&str> {
    let (_, rest) = url.split_once("://")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = rest.get(..end)?;
    (!authority.is_empty() && !authority.contains('@')).then_some(authority)
}

/// The `Referrer-Policy` an app's page is served with: its sandboxed frames then name the page's
/// origin in `Referer` on their own requests, which [`from_own_page`] needs, and only the origin
/// to other sites (a loopback origin: nothing secret). The Relay gateway replaces it with
/// `no-referrer`, as the tunnel's name is not to be handed out: there the asset grant in the URL
/// lets an app's frames load its files instead.
pub const APP_REFERRER_POLICY: &str = "strict-origin-when-cross-origin";

/// Gives an HTML response for an app's page [`APP_REFERRER_POLICY`], replacing any policy it
/// carries (a cached `no-referrer` would leave the page's frames unable to load their files).
pub fn send_own_referer(headers: &mut axum::http::HeaderMap) {
    let html = headers
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.trim_start().to_ascii_lowercase().starts_with("text/html"));
    if html {
        headers.insert(
            axum::http::header::REFERRER_POLICY,
            axum::http::HeaderValue::from_static(APP_REFERRER_POLICY),
        );
    }
}

/// Extractor for loopback-only, unauthenticated endpoints that hand out secrets: loopback, and
/// same-origin or no browser origin at all (see [`require_same_origin`]).
pub struct SameOrigin;

impl FromRequestParts<S> for SameOrigin {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        Loopback::from_request_parts(parts, state).await?;
        require_same_origin(&parts.headers, state.port())?;
        Ok(SameOrigin)
    }
}

#[cfg(test)]
mod tests {
    use super::{agent_header_name, Actor, Caller, TokenKind, CLI_AGENT_ID};

    fn caller(kind: TokenKind, actor: Actor) -> Caller {
        Caller {
            actor,
            kind,
            app_id: None,
            token_hash: String::new(),
            surface: None,
            read_only: false,
            relay_session: None,
            instance: None,
            view_authority: None,
        }
    }

    #[test]
    fn only_the_person_decides_a_request() {
        let reason = |c: &Caller, via| {
            c.need_decider(via).map_err(|e| e.0.detail.as_ref().and_then(|d| d["reason"].as_str()).map(str::to_string))
        };
        let agent = Actor::External { agent_id: CLI_AGENT_ID.into(), name: "Demo".into() };

        // The shell names its surface, or none (the main window); it cannot claim the command line's.
        let shell = caller(TokenKind::Shell, Actor::User);
        assert_eq!(reason(&shell, None), Ok(None));
        assert_eq!(reason(&shell, Some("menubar")), Ok(Some("menubar")));
        assert_eq!(reason(&shell, Some("cli")), Err(Some("unknown_surface".into())));

        // The command line is `cli` whatever the body says, and only while it names no agent.
        let person = caller(TokenKind::Cli, Actor::User);
        assert_eq!(reason(&person, None), Ok(Some("cli")));
        assert_eq!(reason(&person, Some("menubar")), Ok(Some("cli")));
        let as_agent = caller(TokenKind::Cli, agent.clone());
        for via in [None, Some("cli"), Some("menubar")] {
            assert_eq!(reason(&as_agent, via), Err(Some("agent_cannot_decide".into())), "{via:?}");
        }
        let refusal = as_agent.need_decider(None).unwrap_err().0;
        assert_eq!(refusal.code, mini_contract::ErrorCode::Forbidden);
        assert!(refusal.message.contains("An agent cannot approve or deny a request"), "{}", refusal.message);

        // Nobody else: an MCP agent, an app, an agent run.
        for (kind, actor) in [
            (TokenKind::External, agent),
            (TokenKind::App, Actor::App { app_id: "dev.test.work".into() }),
            (TokenKind::AgentRun, Actor::Agent { run_id: "r1".into(), app_id: "dev.test.work".into() }),
        ] {
            assert_eq!(reason(&caller(kind, actor), None), Err(None), "{kind:?}");
        }
    }

    #[test]
    fn the_agent_header_names_someone_or_nobody() {
        let name = |v: &str| agent_header_name(&axum::http::HeaderValue::from_bytes(v.as_bytes()).unwrap());
        assert_eq!(name("Demo"), Some("Demo".into()));
        assert_eq!(name("  Claude Code  "), Some("Claude Code".into()));
        assert_eq!(name(&"a".repeat(80)), Some("a".repeat(60)));
        for nobody in ["", "   ", "\t", "Dem\u{e9}", "a\tb"] {
            assert_eq!(name(nobody), None, "{nobody:?}");
        }
    }

    #[test]
    fn same_origin_rules() {
        use axum::http::HeaderMap;
        let h = |pairs: &[(&'static str, &'static str)]| {
            let mut m = HeaderMap::new();
            for (k, v) in pairs {
                m.insert(*k, v.parse().unwrap());
            }
            m
        };
        assert!(super::require_same_origin(&h(&[]), 7410).is_ok());
        assert!(super::require_same_origin(&h(&[("origin", "http://127.0.0.1:7410"), ("sec-fetch-site", "same-origin")]), 7410).is_ok());
        assert!(super::require_same_origin(&h(&[("sec-fetch-site", "same-origin")]), 7410).is_ok());
        assert!(super::require_same_origin(&h(&[("origin", "null")]), 7410).is_err());
        assert!(super::require_same_origin(&h(&[("origin", "http://127.0.0.1:5173")]), 7410).is_err());
        assert!(super::require_same_origin(&h(&[("origin", "https://evil.example")]), 7410).is_err());
        assert!(super::require_same_origin(&h(&[("sec-fetch-site", "cross-site")]), 7410).is_err());
        assert!(super::require_same_origin(&h(&[("sec-fetch-site", "same-site")]), 7410).is_err());
    }

    /// `headers` with `Host: 127.0.0.1:7430` and `pairs` appended (a name may repeat).
    fn own_page(pairs: &[(&'static str, &'static str)]) -> bool {
        let mut m = axum::http::HeaderMap::new();
        m.insert("host", "127.0.0.1:7430".parse().unwrap());
        for (k, v) in pairs {
            m.append(*k, v.parse().unwrap());
        }
        super::from_own_page(&m)
    }

    const OWN: &str = "http://127.0.0.1:7430/apps/notes/1.0.0/index.html";

    #[test]
    fn a_page_of_this_server_reads_its_token_less_files() {
        // A sandboxed frame of our own page: `cross-site` by fetch metadata, saved by its Referer.
        assert!(own_page(&[("origin", "null"), ("referer", OWN), ("sec-fetch-site", "cross-site")]));
        assert!(own_page(&[("origin", "null"), ("referer", OWN), ("sec-fetch-site", "same-site")]));
        assert!(own_page(&[("origin", "null"), ("referer", OWN)]));
        // The shell's own scripts, and an own-origin fetch.
        assert!(own_page(&[("referer", "http://127.0.0.1:7430/"), ("sec-fetch-site", "same-origin")]));
        assert!(own_page(&[("origin", "http://127.0.0.1:7430"), ("referer", OWN), ("sec-fetch-site", "same-origin")]));
        assert!(own_page(&[("origin", "http://127.0.0.1:7430"), ("sec-fetch-site", "same-origin")]));
        // Only host and port are compared: the Relay tunnel's page is `https`.
        assert!(own_page(&[("referer", "https://127.0.0.1:7430/x?y#z"), ("sec-fetch-site", "same-origin")]));
        // A typed navigation, the desktop window's first load, a local process.
        assert!(own_page(&[]));
        assert!(own_page(&[("sec-fetch-site", "none")]));
        assert!(own_page(&[("sec-fetch-site", "same-origin")]));
    }

    #[test]
    fn a_page_elsewhere_reads_no_token_less_file() {
        // A sandboxed frame of any website: no Referer, or another site's.
        assert!(!own_page(&[("origin", "null")]));
        assert!(!own_page(&[("origin", "null"), ("sec-fetch-site", "cross-site")]));
        assert!(!own_page(&[("origin", "null"), ("referer", "https://evil.example/")]));
        // A `<script src>` include from a foreign page.
        assert!(!own_page(&[("sec-fetch-site", "cross-site"), ("referer", "https://evil.example/")]));
        assert!(!own_page(&[("sec-fetch-site", "cross-site")]));
        assert!(!own_page(&[("sec-fetch-site", "same-site")]));
        assert!(!own_page(&[("sec-fetch-site", "something-new")]));
        // A foreign Referer refuses even with friendly fetch metadata.
        assert!(!own_page(&[("referer", "https://evil.example/"), ("sec-fetch-site", "same-origin")]));
        assert!(!own_page(&[("referer", "https://evil.example/")]));
        // What was sent is compared: another port, another name for the same address.
        assert!(!own_page(&[("referer", "http://127.0.0.1:7431/"), ("origin", "null")]));
        assert!(!own_page(&[("referer", "http://localhost:7430/"), ("origin", "null")]));
        assert!(!own_page(&[("referer", "http://127.0.0.1/"), ("origin", "null")]));
        assert!(!own_page(&[("referer", "http://127.0.0.1:7430.evil.example/"), ("origin", "null")]));
        assert!(!own_page(&[("referer", "http://evil@127.0.0.1:7430/"), ("origin", "null")]));
        assert!(!own_page(&[("referer", "127.0.0.1:7430"), ("origin", "null")]));
        // A foreign Origin with our Referer, and an Origin that is not ours without one.
        assert!(!own_page(&[("referer", OWN), ("origin", "https://evil.example")]));
        assert!(!own_page(&[("origin", "https://evil.example")]));
        // A header sent twice.
        assert!(!own_page(&[("referer", OWN), ("referer", OWN), ("origin", "null")]));
        assert!(!own_page(&[("sec-fetch-site", "none"), ("sec-fetch-site", "none")]));
    }

    #[test]
    fn decode() {
        assert_eq!(super::percent_decode("ab%5Fc"), "ab_c");
        assert_eq!(super::percent_decode("abc%"), "abc%");
    }
}

#[cfg(test)]
mod live_check_tests {
    use super::*;
    use serde_json::json;

    fn host() -> (tempfile::TempDir, S) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        (dir, state)
    }

    fn mint(state: &S, kind: TokenKind, meta: serde_json::Value, ttl: Option<i64>) -> String {
        hash_token(&state.mint_token(kind, Some("dev.test"), None, meta, ttl).unwrap().0)
    }

    #[tokio::test]
    async fn a_cached_check_still_ends_on_revocation_ancestors_bulk_deletes_epoch_and_expiry() {
        let (_dir, state) = host();
        let parent = mint(&state, TokenKind::Shell, json!({}), None);
        let child = mint(&state, TokenKind::App, json!({ "parentToken": parent }), None);
        let mut check = LiveCheck::new(&state, &child);
        assert!(check.is_live() && check.is_live());
        state.store.token_delete(&parent).unwrap();
        assert!(!check.is_live(), "revoking an ancestor ends the derived credential on the next frame");

        let app = mint(&state, TokenKind::App, json!({}), None);
        let mut check = LiveCheck::new(&state, &app);
        assert!(check.is_live());
        state.store.tokens_delete_for_app("dev.test").unwrap();
        assert!(!check.is_live(), "bulk deletion");

        let remote = mint(&state, TokenKind::Shell, json!({ "relay": true, "relayEpoch": state.relay.session_epoch() }), None);
        let mut check = LiveCheck::new(&state, &remote);
        assert!(check.is_live());
        state.relay.stop(&state).await;
        assert!(!check.is_live(), "stopping the relay moves the session epoch");

        let short = mint(&state, TokenKind::Shell, json!({}), Some(40));
        let mut check = LiveCheck::new(&state, &short);
        assert!(check.is_live());
        std::thread::sleep(std::time::Duration::from_millis(60));
        assert!(!check.is_live(), "expiry needs no deletion or event");
    }

    /// A view that slept past its token's end may send again only what was refused for that token, so exactly that is marked.
    #[tokio::test]
    async fn a_request_refused_for_its_own_token_says_so_and_nothing_else_does() {
        let (_dir, state) = host();
        let refusal = |auth: Option<String>| {
            let state = state.clone();
            async move {
                let mut request = axum::http::Request::post("/api/v1/cap/storage.kv/set");
                if let Some(token) = auth {
                    request = request.header("authorization", format!("Bearer {token}"));
                }
                Caller::from_request_parts(&mut request.body(()).unwrap().into_parts().0, &state).await.map(|_| ()).map_err(|e| e.0)
            }
        };
        let (live, _) = state.mint_token(TokenKind::App, Some("dev.test"), None, json!({}), Some(60_000)).unwrap();
        assert!(refusal(Some(live.clone())).await.is_ok());
        let (old, _) = state.mint_token(TokenKind::App, Some("dev.test"), None, json!({}), Some(-1)).unwrap();
        let (gone, _) = state.mint_token(TokenKind::App, Some("dev.test"), None, json!({}), None).unwrap();
        state.store.token_delete(&hash_token(&gone)).unwrap();
        let mut told = Vec::new();
        for token in [Some(old), Some(gone), Some("mapp_made_up".to_string()), None] {
            let e = refusal(token).await.unwrap_err();
            assert_eq!(e.code, mini_contract::ErrorCode::Unauthenticated);
            assert_eq!(e.detail.as_ref().and_then(|d| d["reason"].as_str()), Some(crate::error::TOKEN_REFUSED));
            told.push(e.to_body().to_string());
        }
        told.dedup();
        assert_eq!(told.len(), 1, "too old, revoked, made up and missing read the same: {told:?}");
        // A refusal for another reason, and an `unauthenticated` met once the work began, are not marked.
        let e = token_refused(forbidden("This remote session is read-only."));
        assert!(e.0.detail.is_none());
        let e = live_token(&state, "not a token").unwrap_err();
        assert!(e.0.detail.is_none());
    }

    #[tokio::test]
    async fn the_cache_skips_the_database_and_the_timer_still_catches_deletions_it_cannot_see() {
        let (dir, state) = host();
        let hash = mint(&state, TokenKind::Shell, json!({}), None);
        let mut check = LiveCheck::new(&state, &hash);
        assert!(check.is_live());
        // A second connection deletes behind the host's back, so the host's revision cannot move.
        assert!(mini_store::Store::open(&dir.path().join("mini.db")).unwrap().token_delete(&hash).unwrap());
        assert!(check.is_live(), "a cached answer does not query the database");
        check.live = None;
        assert!(!check.is_live());
        tokio::time::timeout(std::time::Duration::from_millis(1200), wait_until_invalid(&state, &hash))
            .await
            .expect("the external-commit watcher re-reads the database within 1.2 s");
    }

    /// The store's watcher, if one is running: `(subscribers, polls)`.
    fn watcher(state: &S) -> Option<(usize, u64)> {
        let watches = EXTERNAL_WATCHES.lock().unwrap();
        let (_, w) = watches.iter().find(|(s, _)| std::ptr::eq(s.as_ptr(), std::sync::Arc::as_ptr(&state.store)))?;
        let w = w.upgrade()?;
        Some((w.generation.receiver_count(), w.polls.load(std::sync::atomic::Ordering::Relaxed)))
    }

    #[test]
    fn a_poll_moves_the_generation_on_change_on_a_late_baseline_and_when_the_writer_stays_busy() {
        let mut last = Some(7);
        assert!(!external_moved(&mut last, Some(7)), "no external commit");
        assert!(external_moved(&mut last, Some(8)) && last == Some(8), "an external commit");
        assert!(external_moved(&mut last, None) && last == Some(8), "unreadable: fail closed, keep the baseline");
        let mut unread = None;
        assert!(external_moved(&mut unread, Some(3)) && unread == Some(3), "no baseline: assume a change once");
    }

    #[tokio::test(start_paused = true)]
    async fn idle_sockets_share_one_watcher_that_stops_with_the_last_of_them() {
        let (_dir, state) = host();
        let sockets: Vec<_> = (0..20)
            .map(|_| {
                let (state, hash) = (state.clone(), mint(&state, TokenKind::Shell, json!({}), None));
                tokio::spawn(async move { wait_until_invalid(&state, &hash).await })
            })
            .collect();
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        let (subscribers, before) = watcher(&state).expect("the first socket started the watcher");
        assert_eq!(subscribers, 20, "one watcher for every socket on this store");
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        let (_, after) = watcher(&state).unwrap();
        // Was one writer-connection PRAGMA per socket every 1.2 s: 20 sockets, 16.7/s. Now 2/s whatever the count.
        assert_eq!(after - before, 120, "one poll per period for all 20 sockets");
        assert!(sockets.iter().all(|t| !t.is_finished()), "no live token was cut off");
        for socket in &sockets {
            socket.abort();
        }
        tokio::time::sleep(EXTERNAL_POLL * 2).await;
        assert!(watcher(&state).is_none(), "the watcher stops when no socket is left");
    }

    /// Before/after numbers, alone so no other test's sockets count:
    /// `cargo test -p mini-host --lib live_check_tests::idle_cost -- --ignored --nocapture`
    #[tokio::test(start_paused = true)]
    #[ignore]
    async fn idle_cost() {
        let (_dir, state) = host();
        let sockets: Vec<_> = (0..20)
            .map(|_| {
                let (state, hash) = (state.clone(), mint(&state, TokenKind::Shell, json!({}), None));
                tokio::spawn(async move { wait_until_invalid(&state, &hash).await })
            })
            .collect();
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        let (w0, p0) = (SOCKET_WAKEUPS.load(std::sync::atomic::Ordering::Relaxed), watcher(&state).unwrap().1);
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        let (w1, p1) = (SOCKET_WAKEUPS.load(std::sync::atomic::Ordering::Relaxed), watcher(&state).unwrap().1);
        println!("20 idle sockets over 60 s: socket wakeups {}/s, writer PRAGMA data_version {}/s (was 16.7/s and 16.7/s)", (w1 - w0) as f64 / 60.0, (p1 - p0) as f64 / 60.0);
        sockets.iter().for_each(|t| t.abort());
    }

    #[tokio::test]
    async fn an_external_revocation_ends_every_waiting_socket_within_1_2_s() {
        let (dir, state) = host();
        let hashes: Vec<String> = (0..20).map(|_| mint(&state, TokenKind::Shell, json!({}), None)).collect();
        let sockets: Vec<_> = hashes
            .iter()
            .map(|hash| {
                let (state, hash) = (state.clone(), hash.clone());
                tokio::spawn(async move { wait_until_invalid(&state, &hash).await })
            })
            .collect();
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        // Another process (a second connection) revokes them all; the host's own revision cannot move.
        let other = mini_store::Store::open(&dir.path().join("mini.db")).unwrap();
        let revision = state.store.token_revision();
        let revoked = std::time::Instant::now();
        for hash in &hashes {
            assert!(other.token_delete(hash).unwrap());
        }
        assert_eq!(state.store.token_revision(), revision);
        for socket in sockets {
            tokio::time::timeout(std::time::Duration::from_millis(1200).saturating_sub(revoked.elapsed()), socket)
                .await
                .expect("cut off within 1.2 s")
                .unwrap();
        }
        println!("20 sockets cut off {:?} after an external revocation", revoked.elapsed());
    }

    #[test]
    fn a_watcher_left_behind_by_an_ended_runtime_is_replaced() {
        let (dir, state) = host();
        let hash = mint(&state, TokenKind::Shell, json!({}), None);
        let first = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        first.block_on(async {
            let state = state.clone();
            let hash = hash.clone();
            tokio::spawn(async move { wait_until_invalid(&state, &hash).await });
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        });
        assert!(watcher(&state).is_some());
        drop(first);
        assert!(watcher(&state).is_none(), "its watcher ended with the runtime");
        let second = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        second.block_on(async {
            let waiting = tokio::spawn({
                let (state, hash) = (state.clone(), hash.clone());
                async move { wait_until_invalid(&state, &hash).await }
            });
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            assert!(mini_store::Store::open(&dir.path().join("mini.db")).unwrap().token_delete(&hash).unwrap());
            tokio::time::timeout(std::time::Duration::from_millis(1200), waiting).await.expect("a fresh watcher").unwrap();
        });
    }

    /// `cargo test -p mini-host --lib live_check_tests::cost -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn cost() {
        let (_dir, state) = host();
        let mut hash = mint(&state, TokenKind::Shell, json!({}), None);
        for _ in 0..2 {
            hash = mint(&state, TokenKind::App, json!({ "parentToken": hash }), None);
        }
        let n = 20_000;
        let started = std::time::Instant::now();
        for _ in 0..n {
            assert!(live_token(&state, &hash).is_ok());
        }
        let uncached = started.elapsed();
        let mut check = LiveCheck::new(&state, &hash);
        let started = std::time::Instant::now();
        for _ in 0..n {
            assert!(check.is_live());
        }
        let cached = started.elapsed();
        println!("per frame, 3-token chain: live_token {:?}, LiveCheck {:?}", uncached / n, cached / n);
    }
}
