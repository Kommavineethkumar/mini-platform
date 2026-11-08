//! Narrow seams to services implemented in `mini-caps` (vault, PTY sessions).
//!
//! The host talks to them through these JSON-shaped traits so it does not depend on the exact
//! Rust types of `mini-caps`. Adapters for `mini_caps::vault::Vault` and `mini_caps::pty::PtyManager`
//! live in `caps_adapters.rs` (enabled by the `caps` feature).

use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::Value;
use tokio::sync::{broadcast, mpsc};

/// Vault operations used by the host (HOST_API.md § vault, portal tokens, model API keys).
/// Items are JSON: metadata never contains secrets; `reveal` does.
pub trait VaultApi: Send + Sync {
    fn status(&self) -> MiniResult<Value>;
    fn unlock(&self, passphrase: Option<&str>) -> MiniResult<Value>;
    fn lock(&self) -> MiniResult<()>;
    fn list(&self, filter: Option<&str>) -> MiniResult<Vec<Value>>;
    /// `item` is the `NewVaultItem` JSON; returns the item metadata (with `id`).
    fn create(&self, item: Value) -> MiniResult<Value>;
    fn update(&self, id: &str, patch: Value) -> MiniResult<Value>;
    fn delete(&self, id: &str) -> MiniResult<()>;
    fn reveal(&self, id: &str) -> MiniResult<Value>;
    fn secret(&self, id: &str, field: &str) -> MiniResult<String>;
    /// Every item with its secrets, for an encrypted backup. Needs the vault unlocked.
    fn export_all(&self) -> MiniResult<Vec<Value>> {
        Err(vault_unavailable())
    }
    /// Add an item from a backup (JSON as `export_all` gave it) keeping its id; `false` when the id exists.
    fn import_item(&self, _item: Value) -> MiniResult<bool> {
        Err(vault_unavailable())
    }
}

/// Mirror of `mini_caps::pty::PtyInput`.
#[derive(Debug, Clone)]
pub enum PtyInput {
    Data(Vec<u8>),
    Resize { cols: u16, rows: u16 },
}

pub type PtyAttachment = (mpsc::UnboundedSender<PtyInput>, broadcast::Receiver<Vec<u8>>, Vec<u8>);

/// Attach to a running PTY session (spawned through the `host.pty` capability).
pub trait PtyApi: Send + Sync {
    fn attach(&self, id: &str) -> Option<PtyAttachment>;

    /// Every terminal session as `(owner app id, info)` where info is `{id, cwd, shell, pid, cols, rows, startedAt, status, exitCode?}`.
    fn sessions(&self) -> Vec<(Option<String>, Value)> {
        Vec::new()
    }

    /// Hang up every running terminal owned by `app_id`; returns how many were running.
    fn kill_owned(&self, _app_id: &str) -> usize {
        0
    }
}

pub(crate) fn vault_unavailable() -> MiniError {
    MiniError::new(ErrorCode::UnsupportedRole, "The vault is not available in this build of the host.")
}

/// `NewVaultItem` JSON for a portal token (`mini_caps::vault::VaultData::PortalToken`); read back field `token`.
pub(crate) fn portal_token_item(name: &str, portal_url: &str, token: &str) -> Value {
    serde_json::json!({ "name": name, "kind": "portal_token", "portalUrl": portal_url, "token": token })
}

/// `NewVaultItem` JSON for a model provider key (`VaultData::ApiKey`); read back field `key`.
pub(crate) fn api_key_item(name: &str, provider: &str, key: &str) -> Value {
    serde_json::json!({ "name": name, "kind": "api_key", "provider": provider, "key": key })
}
