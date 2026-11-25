//! Token authentication and actor resolution.

use crate::error::{forbidden, unauthenticated, ApiError};
use crate::state::{hash_token, S};
use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use mini_contract::Actor;
use mini_store::TokenKind;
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
}

fn token_from_parts(parts: &Parts) -> Option<String> {
    if let Some(h) = parts.headers.get(axum::http::header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(t) = h.strip_prefix("Bearer ").or_else(|| h.strip_prefix("bearer ")) {
            return Some(t.trim().to_string());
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
                    return Some(percent_decode(v));
                }
            }
        }
    }
    None
}

fn percent_decode(s: &str) -> String {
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

pub fn resolve(state: &S, token: &str) -> Result<Caller, ApiError> {
    let hash = hash_token(token);
    let stamp = (state.store.token_revision(), state.relay.session_epoch());
    if let Ok(cache) = state.caches.tokens.read() {
        if cache.0 == stamp.0 && cache.1 == stamp.1 {
            if let Some((caller, expires_at, cached_at)) = cache.2.get(&hash) {
                if cached_at.elapsed() < TOKEN_CACHE_TTL && expires_at.is_none_or(|e| mini_contract::now_ms() < e) {
                    if let Actor::External { agent_id, .. } = &caller.actor {
                        maybe_touch_agent(state, agent_id);
                    }
                    return Ok(caller.clone());
                }
            }
        }
    }
    let row = live_token(state, &hash)?;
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
    // Only app tokens are minted for a view; a claim that is not a valid instance (an older token minted before the
    // claim was validated) binds nothing, so view-scoped ops refuse it instead of running under a mangled identity.
    let instance = (row.kind == TokenKind::App)
        .then(|| row.meta.get("instance").and_then(|v| v.as_str()).filter(|v| valid_instance(v)).map(String::from))
        .flatten();
    let view_authority = instance.as_ref().and_then(|_| serde_json::from_value(row.meta["viewAuthority"].clone()).ok());
    let caller = Caller { actor, kind: row.kind, app_id: row.app_id, token_hash: hash.clone(), surface, read_only, relay_session, instance, view_authority };
    if let Ok(mut cache) = state.caches.tokens.write() {
        if cache.0 != stamp.0 || cache.1 != stamp.1 || cache.2.len() > 512 {
            cache.0 = stamp.0;
            cache.1 = stamp.1;
            cache.2.clear();
        }
        cache.2.insert(hash, (caller.clone(), expires_at, std::time::Instant::now()));
    }
    Ok(caller)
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
    let parts: Vec<_> = path.split('/').collect();
    if *method == Method::POST {
        // This credential is parent-linked by app_token and cannot escape its scope.
        return matches!(parts.as_slice(), ["apps", id, "token"] if !id.is_empty());
    }
    if !matches!(*method, Method::GET | Method::HEAD) {
        return false;
    }
    matches!(path,
        "status" | "contexts" | "apps" | "layout" | "sessions" | "sidebar" | "widgets"
        | "settings" | "settings/core" | "policy" | "actions" | "grants" | "rules"
        | "requests" | "activity" | "activity/stats" | "events" | "surfaces" | "remote/state"
    ) || matches!(parts.as_slice(),
        ["apps", id] | ["apps", id, "settings" | "icon" | "org-config" | "update-policy"]
        | ["requests", id] | ["requests", id, "wait"] if !id.is_empty()
    )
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

/// Wait until `hash` is revoked or expired. Wakes immediately on token/session/app/agent lifecycle events
/// via `state.token_changed` (without subscribing to or cloning every event on the global bus), and re-checks
/// the database periodically as a fallback for external connection deletions the store's revision cannot see.
pub(crate) async fn wait_until_invalid(state: &S, hash: &str) {
    let mut check = LiveCheck::new(state, hash);
    let mut tick = tokio::time::interval(std::time::Duration::from_millis(1200));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    tick.tick().await; // consume immediate first tick
    loop {
        // Register interest before checking validity so a revocation cannot fall between check and wait.
        let notified = state.token_changed.notified();
        if !check.is_live() {
            return;
        }
        tokio::select! {
            _ = notified => {},
            _ = tick.tick() => { check.live = None; }
        }
    }
}

impl FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let mut caller = if let Some(cached) = parts.extensions.get::<Caller>() {
            cached.clone()
        } else {
            let token = token_from_parts(parts).ok_or_else(unauthenticated)?;
            resolve(state, &token)?
        };
        if caller.read_only {
            let path = parts.extensions.get::<axum::extract::OriginalUri>().map(|uri| uri.0.path()).unwrap_or(parts.uri.path());
            if !read_only_route_allowed(&parts.method, path) {
                return Err(forbidden("This remote session is read-only."));
            }
        }
        crate::surfaces::guard_route(&caller, parts)?;
        // `mini call --as-agent`: the CLI token may act as an external agent named in the header.
        if caller.kind == TokenKind::Cli {
            if let Some(name) = parts.headers.get("x-mini-as-agent").and_then(|v| v.to_str().ok()) {
                let name = name.trim();
                if !name.is_empty() {
                    caller.actor = Actor::External { agent_id: "cli".into(), name: name.chars().take(60).collect() };
                }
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
        tokio::time::timeout(std::time::Duration::from_secs(3), wait_until_invalid(&state, &hash))
            .await
            .expect("the timer re-reads the database");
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
