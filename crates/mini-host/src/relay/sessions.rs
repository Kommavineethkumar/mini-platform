//! One-use pairing grants and bounded, expiring remote sessions. No credential is persisted.
use super::devices;
use crate::grants::{Grants, Package};
use crate::state::{hash_token, random_token, S};
use mini_contract::{now_ms, Event};
use mini_store::TokenKind;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;

const PAIR_TTL: i64 = 5 * 60 * 1000;
const SESSION_TTL: i64 = 12 * 60 * 60 * 1000;
pub(crate) const MAX_SESSIONS: usize = 32;
// Every session's full share of asset grants fits the shared table, so none evicts another's.
const _: () = assert!(MAX_SESSIONS * crate::grants::MAX_GRANTS_PER_OWNER <= crate::grants::MAX_GRANTS);
const FULL: &str = "Too many remote sessions. Revoke a device before pairing another.";
const UNAVAILABLE: &str = "Your computer could not reach its storage. Try again in a moment.";

/// Why a code or a remembered device was not exchanged for a session. Only `Denied` means the credential itself is
/// no good; the other two pass, and a client must not forget its credential over them.
#[derive(Debug)]
pub enum ExchangeError {
    /// Wrong, spent, expired or forgotten credential, or a limit only the person at this computer can lift.
    Denied(String),
    /// Every session slot is taken (`MAX_SESSIONS`).
    Full,
    /// Storage failed. The cause is logged here, never sent to the peer.
    Unavailable,
}

impl std::fmt::Display for ExchangeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ExchangeError::Denied(why) => f.write_str(why),
            ExchangeError::Full => f.write_str(FULL),
            ExchangeError::Unavailable => f.write_str(UNAVAILABLE),
        }
    }
}

impl std::error::Error for ExchangeError {}

fn unavailable(error: impl std::fmt::Display) -> ExchangeError {
    tracing::warn!("a relay session exchange could not use storage: {error}");
    ExchangeError::Unavailable
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Scope {
    #[default]
    Full,
    ReadOnly,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionMetadata {
    pub id: String,
    pub label: String,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub expires_at: i64,
    pub scope: Scope,
    /// This session was opened by a remembered device, which revoking the session also forgets.
    #[serde(default)]
    pub remembered: bool,
}

// Deliberately not Serialize: management responses must never expose credentials.
#[derive(Clone)]
pub struct Session {
    pub token: String,
    pub metadata: SessionMetadata,
    /// Id of the remembered device this session came from (never serialised).
    pub device: Option<String>,
}

#[derive(Default)]
pub struct Sessions {
    pairs: HashMap<String, (i64, Scope, bool)>,
    sessions: HashMap<String, Session>,
    /// App file grants (`/_relay/assets/{grant}/...`), each owned by a session's token hash.
    assets: Grants<String>,
}

impl Sessions {
    #[cfg(test)]
    pub fn pair(&mut self, url: &str, scope: Scope) -> Value {
        self.pair_with(url, scope, false)
    }

    /// `remember`: the device that redeems this code may be remembered (see devices.rs). Decided here, never by the device.
    pub fn pair_with(&mut self, url: &str, scope: Scope, remember: bool) -> Value {
        // One outstanding code: generating a replacement invalidates the previous invitation.
        self.pairs.clear();
        let token = random_token("mpair");
        let expires_at = now_ms() + PAIR_TTL;
        self.pairs.insert(hash_token(&token), (expires_at, scope, remember));
        json!({"token": token, "url": format!("{url}/#pair={token}"), "expiresAt": expires_at, "scope": scope, "remember": remember})
    }

    #[cfg(test)]
    pub fn exchange(&mut self, state: &S, pair: &str, device_name: Option<&str>, user_agent: Option<&str>) -> anyhow::Result<Session> {
        Ok(self.exchange_remembering(state, pair, device_name, user_agent)?.0)
    }

    /// Like `exchange`, plus a remembered-device secret when the grant allowed it.
    pub fn exchange_remembering(
        &mut self,
        state: &S,
        pair: &str,
        device_name: Option<&str>,
        user_agent: Option<&str>,
    ) -> Result<(Session, Option<devices::Issued>), ExchangeError> {
        self.prune(state);
        if self.sessions.len() >= MAX_SESSIONS {
            return Err(ExchangeError::Full);
        }
        let (expires, scope, remember) = self.pairs.remove(&hash_token(pair)).unwrap_or((0, Scope::default(), false));
        if expires <= now_ms() {
            return Err(ExchangeError::Denied("Pairing code expired or already used.".into()));
        }
        self.admit(state, scope, device_label(device_name, user_agent), remember)
    }

    /// A session for someone who signed in with the account password (see login.rs): a full session, with the same caps
    /// and the same remembered-device rules as pairing.
    pub fn open_signed_in(
        &mut self,
        state: &S,
        device_name: Option<&str>,
        user_agent: Option<&str>,
        remember: bool,
    ) -> Result<(Session, Option<devices::Issued>), ExchangeError> {
        self.prune(state);
        if self.sessions.len() >= MAX_SESSIONS {
            return Err(ExchangeError::Full);
        }
        self.admit(state, Scope::Full, device_label(device_name, user_agent), remember)
    }

    /// Open the session once the caller's credential (a code or a password) is accepted and a slot is free.
    fn admit(&mut self, state: &S, scope: Scope, label: String, remember: bool) -> Result<(Session, Option<devices::Issued>), ExchangeError> {
        // The credential is spent either way. If remembering fails (limit, storage) the whole exchange fails, so a device never
        // ends up signed in without the credential the person at this computer chose to give it, or the reverse.
        let issued = if remember {
            if !devices::has_room(state).map_err(unavailable)? {
                return Err(ExchangeError::Denied(devices::FULL.into()));
            }
            Some(devices::issue(state, &label, scope).map_err(unavailable)?)
        } else {
            None
        };
        let session = self.mint(state, scope, label, issued.as_ref().map(|d| d.id.clone())).map_err(unavailable)?;
        Ok((session, issued))
    }

    /// A remembered device opens a new session without a pairing code. With every slot taken, the device's own oldest
    /// session makes room (a device that reconnects at each launch must not lock itself out); other sessions never do.
    pub fn exchange_device(&mut self, state: &S, secret: &str) -> Result<Session, ExchangeError> {
        self.prune(state);
        let device = devices::redeem(state, secret)
            .map_err(unavailable)?
            .ok_or_else(|| ExchangeError::Denied("This device is no longer remembered. Pair again with a new code.".into()))?;
        if self.sessions.len() >= MAX_SESSIONS {
            let oldest = self
                .sessions
                .iter()
                .filter(|(_, s)| s.device.as_deref() == Some(device.id.as_str()))
                .min_by(|(_, a), (_, b)| a.metadata.created_at.cmp(&b.metadata.created_at).then_with(|| a.metadata.id.cmp(&b.metadata.id)))
                .map(|(_, s)| s.metadata.id.clone());
            let Some(oldest) = oldest else { return Err(ExchangeError::Full) };
            self.end(state, &oldest).map_err(unavailable)?;
        }
        self.mint(state, device.scope, device.label, Some(device.id)).map_err(unavailable)
    }

    fn mint(&mut self, state: &S, scope: Scope, label: String, device: Option<String>) -> anyhow::Result<Session> {
        let id = random_token("mrs");
        let created_at = now_ms();
        let (token, expires_at) = state
            .mint_token(
                TokenKind::Shell,
                None,
                None,
                json!({"relay": true, "relayScope": scope, "relaySession": id, "relayEpoch":state.relay.session_epoch()}),
                Some(SESSION_TTL),
            )
            .map_err(|e| anyhow::anyhow!(e.message))?;
        let session = Session {
            token,
            metadata: SessionMetadata {
                id,
                label,
                created_at,
                last_seen_at: created_at,
                expires_at: expires_at.expect("session tokens always have a TTL"),
                scope,
                remembered: device.is_some(),
            },
            device,
        };
        self.sessions.insert(hash_token(&session.token), session.clone());
        Ok(session)
    }

    fn prune(&mut self, state: &S) {
        // A transient storage error must not orphan a live credential from management.
        self.sessions.retain(|hash, s| s.metadata.expires_at > now_ms() && !matches!(state.store.token_lookup(hash), Ok(None)));
        self.assets.retain(|owner| self.sessions.contains_key(owner));
    }

    pub fn get(&mut self, state: &S, token: &str) -> Option<Session> {
        let hash = hash_token(token);
        let session = self.sessions.get_mut(&hash)?;
        if session.metadata.expires_at <= now_ms() || !crate::auth::is_token_live_fast(state, &hash) {
            return None;
        }
        session.metadata.last_seen_at = now_ms();
        Some(session.clone())
    }

    /// Look up a session by cookie without holding the sessions mutex during token liveness verification.
    pub fn lookup_unverified(&mut self, token: &str) -> Option<(String, Session)> {
        let hash = hash_token(token);
        let now = now_ms();
        let session = self.sessions.get_mut(&hash)?;
        if session.metadata.expires_at <= now {
            return None;
        }
        if now.saturating_sub(session.metadata.last_seen_at) >= 1_000 {
            session.metadata.last_seen_at = now;
        }
        Some((hash, session.clone()))
    }

    pub fn touch(&mut self, id: &str) {
        let now = now_ms();
        if let Some(session) = self.sessions.values_mut().find(|s| s.metadata.id == id) {
            if now.saturating_sub(session.metadata.last_seen_at) >= 1_000 {
                session.metadata.last_seen_at = now;
            }
        }
    }

    pub fn list(&mut self, state: &S) -> Vec<SessionMetadata> {
        self.prune(state);
        let mut sessions: Vec<_> = self.sessions.values().map(|s| s.metadata.clone()).collect();
        sessions.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| a.id.cmp(&b.id)));
        sessions
    }

    pub fn revoke(&mut self, state: &S, id: &str) -> anyhow::Result<bool> {
        // Signing a device out must also end its ability to sign itself back in.
        if let Some(device) = self.sessions.values().find(|s| s.metadata.id == id).and_then(|s| s.device.clone()) {
            devices::revoke(state, &device)?;
        }
        self.end(state, id)
    }

    /// Ends one session exactly as `revoke` does, but leaves the device it came from remembered. Used when a device
    /// replaces its own oldest session; everything else signs out through `revoke`.
    pub(super) fn end(&mut self, state: &S, id: &str) -> anyhow::Result<bool> {
        let Some(hash) = self.sessions.iter().find(|(_, s)| s.metadata.id == id).map(|(hash, _)| hash.clone()) else {
            return Ok(false);
        };
        state.store.token_delete(&hash).map_err(|e| anyhow::anyhow!(e.message))?;
        state.token_changed.notify_waiters();
        self.sessions.remove(&hash);
        self.assets.retain(|owner| owner != &hash);
        state.remote.remove_relay_session(id);
        // No token/hash in the event. Existing socket listeners recheck their own credential.
        state.emit(Event::new("relay.sessions.changed", json!({})));
        Ok(true)
    }

    /// Forgetting a remembered device also signs out every session it opened, exactly as revoking each one would.
    /// False (and nobody signed out) when the device is not remembered.
    pub fn forget_device(&mut self, state: &S, device: &str) -> anyhow::Result<bool> {
        // The device goes first, so it cannot redeem a new session while its old ones are ended. The caller holds the
        // sessions lock throughout, which keeps a concurrent redeem out as well.
        if !devices::revoke(state, device)? {
            return Ok(false);
        }
        let ids: Vec<String> =
            self.sessions.values().filter(|s| s.device.as_deref() == Some(device)).map(|s| s.metadata.id.clone()).collect();
        // Try every session even if one fails, so a storage error cannot leave the others signed in.
        let mut failed = None;
        for id in ids {
            if let Err(e) = self.revoke(state, &id) {
                failed.get_or_insert(e);
            }
        }
        failed.map_or(Ok(true), Err)
    }

    pub fn count(&self) -> usize {
        self.sessions.values().filter(|s| s.metadata.expires_at > now_ms()).count()
    }

    pub fn asset_grant(&mut self, session: &Session, package: &str) -> Option<String> {
        let owner = hash_token(&session.token);
        if !self.sessions.contains_key(&owner) {
            return None;
        }
        let package = Package::of_prefix(package)?;
        Some(self.assets.mint_for(owner, package, now_ms()))
    }

    /// Like [`Sessions::asset_grant`], but reuses a live grant for the same `(session, version~sha256)`
    /// package so browser HTTP and V8 bytecode caches hit across app reopens over Relay.
    pub fn asset_grant_reusable(&mut self, session: &Session, package: &str) -> Option<String> {
        self.asset_grant_reusable_for_owner(&hash_token(&session.token), package)
    }

    /// Like [`Sessions::asset_grant_reusable`], keyed directly by a live session's token hash.
    pub fn asset_grant_reusable_for_owner(&mut self, owner: &str, package: &str) -> Option<String> {
        let session = self.sessions.get(owner)?;
        if session.metadata.expires_at <= now_ms() {
            return None;
        }
        let hashed = package.contains('~');
        let package = Package::of_prefix(package)?;
        if hashed {
            Some(self.assets.mint_for_or_reuse(owner.to_owned(), package, now_ms()))
        } else {
            Some(self.assets.mint_for(owner.to_owned(), package, now_ms()))
        }
    }

    #[cfg(test)]
    pub(crate) fn asset_count(&self) -> usize {
        self.assets.len()
    }

    /// Whether `grant` is live, covers `path` (segment-exact, see [`Package::contains`]) and its
    /// session is still signed in. Each successful use renews the grant.
    pub fn asset_allowed(&mut self, state: &S, grant: &str, path: &str) -> bool {
        let Some(owner) = self.asset_open_owner(grant, path) else { return false };
        crate::auth::is_token_live_fast(state, &owner)
    }

    /// Open an asset grant and return its owner token hash so token liveness can be checked outside the sessions mutex.
    pub fn asset_open_owner(&mut self, grant: &str, path: &str) -> Option<String> {
        let now = now_ms();
        let owner = self.assets.open(grant, path, now)?.clone();
        let session = self.sessions.get_mut(&owner)?;
        if session.metadata.expires_at <= now {
            return None;
        }
        if now.saturating_sub(session.metadata.last_seen_at) >= 1_000 {
            session.metadata.last_seen_at = now;
        }
        Some(owner)
    }

    pub fn clear(&mut self, state: &S) {
        // Invalidate before best-effort storage cleanup: a failed DELETE cannot revive a bearer.
        state.relay.session_epoch.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        for hash in self.sessions.keys() {
            if state.store.token_delete(hash).is_err() {
                tracing::warn!("could not delete an invalidated relay session row");
            }
        }
        state.token_changed.notify_waiters();
        self.sessions.clear();
        self.pairs.clear();
        self.assets.clear();
        state.remote.clear_relay_sessions();
        state.emit(Event::new("relay.sessions.changed", json!({})));
    }
}

fn device_label(device_name: Option<&str>, user_agent: Option<&str>) -> String {
    if let Some(name) = device_name {
        // An allowlist removes markup, control/bidi characters and unbounded user input.
        let clean: String = name.chars().filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '(' | ')')).take(64).collect();
        let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
        if !clean.is_empty() {
            return clean;
        }
    }
    // Never retain the raw UA (it can contain private identifiers or attacker-controlled text).
    let ua = user_agent.unwrap_or_default();
    let browser = if ua.contains("Edg/") {
        "Edge"
    } else if ua.contains("Firefox/") {
        "Firefox"
    } else if ua.contains("Chrome/") || ua.contains("CriOS/") {
        "Chrome"
    } else if ua.contains("Safari/") {
        "Safari"
    } else {
        "Browser"
    };
    let device = if ua.contains("iPhone") {
        "iPhone"
    } else if ua.contains("iPad") {
        "iPad"
    } else if ua.contains("Android") {
        "Android"
    } else if ua.contains("Windows") {
        "Windows"
    } else if ua.contains("Macintosh") {
        "Mac"
    } else if ua.contains("Linux") {
        "Linux"
    } else {
        "device"
    };
    format!("{browser} on {device}")
}

#[cfg(test)]
#[path = "session_metadata_tests.rs"]
mod tests;
