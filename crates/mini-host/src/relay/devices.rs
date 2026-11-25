//! Remembered devices: an opt-in credential that lets a paired device open a fresh session after Relay (or Mini) restarts
//! without a new pairing code. Sessions stay short-lived and in memory; this is the only thing that outlives them.
//!
//! - Opt-in per pairing grant: the person at this computer decides when creating the pairing link (off by default).
//! - Only a SHA-256 of the secret is stored. The secret itself exists once, on the device, and is shown once.
//! - Expires 30 days after its last use, keeps the grant's scope (read-only stays read-only), at most 8 at a time.
//! - Revoking the paired device, forgetting it here, or changing the connection settings removes it.
use crate::state::{hash_token, random_token, S};
use mini_contract::now_ms;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::sessions::Scope;

const SETTING: &str = "relay.devices";
pub(super) const TTL: i64 = 30 * 24 * 60 * 60 * 1000;
const MAX: usize = 8;
pub(super) const FULL: &str = "Too many remembered devices. Forget one in Mini → Relay before remembering another.";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    /// SHA-256 of the secret. Never serialised to the management API (see `public`).
    pub hash: String,
    pub label: String,
    pub scope: Scope,
    pub created_at: i64,
    pub last_used_at: i64,
    pub expires_at: i64,
}

pub struct Issued {
    pub id: String,
    pub secret: String,
    pub expires_at: i64,
}

fn load(state: &S) -> anyhow::Result<Vec<Device>> {
    let now = now_ms();
    let mut devices: Vec<Device> = state
        .store
        .setting_get(SETTING)
        .map_err(|e| anyhow::anyhow!(e.message))?
        .map(serde_json::from_value)
        .transpose()?
        .unwrap_or_default();
    devices.retain(|d| d.expires_at > now);
    Ok(devices)
}

fn save(state: &S, devices: &[Device]) -> anyhow::Result<()> {
    state
        .store
        .setting_set(SETTING, &serde_json::to_value(devices)?)
        .map_err(|e| anyhow::anyhow!(e.message))
}

fn changed(state: &S) {
    state.emit(mini_contract::Event::new("relay.sessions.changed", json!({})));
}

/// Cheap pre-check so a pairing link is not created for a device that could not be remembered.
pub fn has_room(state: &S) -> anyhow::Result<bool> {
    Ok(load(state)?.len() < MAX)
}

/// Remember a device. The secret is returned once and never stored.
pub fn issue(state: &S, label: &str, scope: Scope) -> anyhow::Result<Issued> {
    let mut devices = load(state)?;
    anyhow::ensure!(devices.len() < MAX, FULL);
    let now = now_ms();
    let secret = random_token("mdev");
    let device = Device {
        id: random_token("mdi"),
        hash: hash_token(&secret),
        label: label.to_owned(),
        scope,
        created_at: now,
        last_used_at: now,
        expires_at: now + TTL,
    };
    let issued = Issued { id: device.id.clone(), secret, expires_at: device.expires_at };
    devices.push(device);
    save(state, &devices)?;
    changed(state);
    Ok(issued)
}

/// Check a secret and slide its expiry. None for unknown, expired, or revoked.
pub fn redeem(state: &S, secret: &str) -> anyhow::Result<Option<Device>> {
    if !secret.starts_with("mdev_") || secret.len() > 128 {
        return Ok(None);
    }
    let hash = hash_token(secret);
    let mut devices = load(state)?;
    let now = now_ms();
    let Some(device) = devices.iter_mut().find(|d| d.hash == hash) else {
        return Ok(None);
    };
    device.last_used_at = now;
    device.expires_at = now + TTL;
    let found = device.clone();
    save(state, &devices)?;
    Ok(Some(found))
}

/// Public view: never the hash.
pub fn list(state: &S) -> anyhow::Result<Vec<Value>> {
    let mut devices = load(state)?;
    devices.sort_by(|a, b| b.last_used_at.cmp(&a.last_used_at).then_with(|| a.id.cmp(&b.id)));
    Ok(devices
        .into_iter()
        .map(|d| json!({"id": d.id, "label": d.label, "scope": d.scope, "createdAt": d.created_at, "lastUsedAt": d.last_used_at, "expiresAt": d.expires_at}))
        .collect())
}

pub fn revoke(state: &S, id: &str) -> anyhow::Result<bool> {
    let mut devices = load(state)?;
    let before = devices.len();
    devices.retain(|d| d.id != id);
    if devices.len() == before {
        return Ok(false);
    }
    save(state, &devices)?;
    changed(state);
    Ok(true)
}

pub fn clear(state: &S) {
    if save(state, &[]).is_err() {
        tracing::warn!("could not clear remembered relay devices");
    }
    changed(state);
}
