//! One-use pairing grants and bounded, expiring remote sessions. No credential is persisted.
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
}

// Deliberately not Serialize: management responses must never expose credentials.
#[derive(Clone)]
pub struct Session {
    pub token: String,
    pub metadata: SessionMetadata,
}

#[derive(Default)]
pub struct Sessions {
    pairs: HashMap<String, (i64, Scope)>,
    sessions: HashMap<String, Session>,
    assets: HashMap<String, (String, String)>,
}

impl Sessions {
    pub fn pair(&mut self, url: &str, scope: Scope) -> Value {
        // One outstanding code: generating a replacement invalidates the previous invitation.
        self.pairs.clear();
        let token = random_token("mpair");
        let expires_at = now_ms() + PAIR_TTL;
        self.pairs.insert(hash_token(&token), (expires_at, scope));
        json!({"token": token, "url": format!("{url}/#pair={token}"), "expiresAt": expires_at, "scope": scope})
    }

    pub fn exchange(&mut self, state: &S, pair: &str, device_name: Option<&str>, user_agent: Option<&str>) -> anyhow::Result<Session> {
        self.prune(state);
        anyhow::ensure!(self.sessions.len() < 32, "Too many remote sessions. Revoke a device before pairing another.");
        let (expires, scope) = self.pairs.remove(&hash_token(pair)).unwrap_or_default();
        anyhow::ensure!(expires > now_ms(), "Pairing code expired or already used.");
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
                label: device_label(device_name, user_agent),
                created_at,
                last_seen_at: created_at,
                expires_at: expires_at.expect("session tokens always have a TTL"),
                scope,
            },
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
        state.store.token_delete(&hash).map_err(|e| anyhow::anyhow!(e.message))?;
        self.sessions.remove(&hash);
        self.assets.retain(|_, (owner, _)| owner != &hash);
        state.remote.remove_relay_session(id);
        // No token/hash in the event. Existing socket listeners recheck their own credential.
        state.emit(Event::new("relay.sessions.changed", json!({})));
        Ok(true)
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
