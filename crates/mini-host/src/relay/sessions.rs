//! One-use pairing grants and bounded, expiring remote sessions. No credential is persisted.
use super::devices;
use crate::state::{hash_token, random_token, S};
use mini_contract::{now_ms, Event};
use mini_store::TokenKind;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;

const PAIR_TTL: i64 = 5 * 60 * 1000;
const SESSION_TTL: i64 = 12 * 60 * 60 * 1000;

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
    assets: HashMap<String, (String, String)>,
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
    ) -> anyhow::Result<(Session, Option<devices::Issued>)> {
        self.prune(state);
        anyhow::ensure!(self.sessions.len() < 32, "Too many remote sessions. Revoke a device before pairing another.");
        let (expires, scope, remember) = self.pairs.remove(&hash_token(pair)).unwrap_or((0, Scope::default(), false));
        anyhow::ensure!(expires > now_ms(), "Pairing code expired or already used.");
        let label = device_label(device_name, user_agent);
        // The code is spent either way. If remembering fails (limit, storage) the whole exchange fails, so a device never
        // ends up signed in without the credential the person at this computer chose to give it, or the reverse.
        let issued = if remember { Some(devices::issue(state, &label, scope)?) } else { None };
        let session = self.mint(state, scope, label, issued.as_ref().map(|d| d.id.clone()))?;
        Ok((session, issued))
    }

    /// A remembered device opens a new session without a pairing code.
    pub fn exchange_device(&mut self, state: &S, secret: &str) -> anyhow::Result<Session> {
        self.prune(state);
        anyhow::ensure!(self.sessions.len() < 32, "Too many remote sessions. Revoke a device before pairing another.");
        let device = devices::redeem(state, secret)?.ok_or_else(|| anyhow::anyhow!("This device is no longer remembered. Pair again with a new code."))?;
        self.mint(state, device.scope, device.label, Some(device.id))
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
        self.assets.retain(|_, (owner, _)| self.sessions.contains_key(owner));
    }

    pub fn get(&mut self, state: &S, token: &str) -> Option<Session> {
        let hash = hash_token(token);
        let session = self.sessions.get_mut(&hash)?;
        if session.metadata.expires_at <= now_ms() || crate::auth::live_token(state, &hash).is_err() {
            return None;
        }
        session.metadata.last_seen_at = now_ms();
        Some(session.clone())
    }

    pub fn touch(&mut self, id: &str) {
        if let Some(session) = self.sessions.values_mut().find(|s| s.metadata.id == id) {
            session.metadata.last_seen_at = now_ms();
        }
    }

    pub fn list(&mut self, state: &S) -> Vec<SessionMetadata> {
        self.prune(state);
        let mut sessions: Vec<_> = self.sessions.values().map(|s| s.metadata.clone()).collect();
        sessions.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| a.id.cmp(&b.id)));
        sessions
    }

    pub fn revoke(&mut self, state: &S, id: &str) -> anyhow::Result<bool> {
        let Some(hash) = self.sessions.iter().find(|(_, s)| s.metadata.id == id).map(|(hash, _)| hash.clone()) else {
            return Ok(false);
        };
        // Signing a device out must also end its ability to sign itself back in.
        if let Some(device) = self.sessions.get(&hash).and_then(|s| s.device.clone()) {
            devices::revoke(state, &device)?;
        }
        state.store.token_delete(&hash).map_err(|e| anyhow::anyhow!(e.message))?;
        self.sessions.remove(&hash);
        self.assets.retain(|_, (owner, _)| owner != &hash);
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
        if let Some((grant, _)) = self.assets.iter().find(|(_, (s, p))| s == &owner && p == package) {
            return Some(grant.clone());
        }
        if self.assets.len() >= 1024 {
            return None;
        }
        let grant = random_token("masset");
        self.assets.insert(grant.clone(), (owner, package.into()));
        Some(grant)
    }

    pub fn asset_allowed(&mut self, state: &S, grant: &str, path: &str) -> bool {
        let Some((owner, package)) = self.assets.get(grant) else { return false };
        if !path.starts_with(package) {
            return false;
        }
        let Some(session) = self.sessions.get_mut(owner) else { return false };
        if session.metadata.expires_at <= now_ms() || crate::auth::live_token(state, owner).is_err() {
            return false;
        }
        session.metadata.last_seen_at = now_ms();
        true
    }

    pub fn clear(&mut self, state: &S) {
        // Invalidate before best-effort storage cleanup: a failed DELETE cannot revive a bearer.
        state.relay.session_epoch.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        for hash in self.sessions.keys() {
            if state.store.token_delete(hash).is_err() {
                tracing::warn!("could not delete an invalidated relay session row");
            }
        }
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
