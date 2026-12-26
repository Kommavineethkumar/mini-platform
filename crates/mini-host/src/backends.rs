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
    /// To Recently deleted, where the person can bring it back (`mini_caps::vault::Vault::trash`).
    fn trash(&self, id: &str) -> MiniResult<()> {
        self.delete(id)
    }
    fn reveal(&self, id: &str) -> MiniResult<Value>;
    fn secret(&self, id: &str, field: &str) -> MiniResult<String>;
    /// Every item with its secrets, for an encrypted backup. Needs the vault unlocked.
    fn export_all(&self) -> MiniResult<Vec<Value>> {
        Err(vault_unavailable())
    }
    /// Add items from a backup (JSON as `export_all` gave them), keeping their ids, together with what `write` writes in the
    /// database: both or neither (`mini_caps::vault::Vault::import_items`). `write` keeps the mark it is given with its own
    /// rows; an empty one means that nothing is added. Returns how many were.
    fn import_items(&self, _items: Vec<Value>, _write: &mut dyn FnMut(&str) -> MiniResult<()>) -> MiniResult<usize> {
        Err(vault_unavailable())
    }
    /// Start with an empty vault in place of one that is missing or damaged. A damaged file is kept beside it.
    fn start_empty(&self) -> MiniResult<Value> {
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

/// Flow control for one attached client (`mini_caps::pty_stream`): the client acknowledges the output it has processed
/// and the session pauses its shell while too much is outstanding. Nothing is paused for a client that never calls `enable`.
pub trait PtyFlow: Send + Sync {
    /// The client asked for flow control.
    fn enable(&self);
    /// The client has processed `bytes` more bytes of output.
    fn ack(&self, bytes: u64);
}

/// Where a replay starts in the session's output and whether it continues what the client already has.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PtyResume {
    /// Stream position of the replay's first byte: how many bytes the session produced before it.
    pub start: u64,
    /// `true`: the replay continues exactly from the position the client named. `false`: a snapshot.
    pub delta: bool,
}

/// What [`PtyApi::attach_from`] returns: the attachment, the flow-control handle and where the replay starts.
pub type PtyAttachmentFrom = (PtyAttachment, Option<Box<dyn PtyFlow>>, Option<PtyResume>);

/// Attach to a running PTY session (spawned through the `host.pty` capability).
pub trait PtyApi: Send + Sync {
    fn attach(&self, id: &str) -> Option<PtyAttachment>;

    /// Like [`PtyApi::attach`], plus the client's flow-control handle when the backend supports one (the default has none,
    /// and clients are then never asked to acknowledge).
    fn attach_flow(&self, id: &str) -> Option<(PtyAttachment, Option<Box<dyn PtyFlow>>)> {
        self.attach(id).map(|a| (a, None))
    }

    /// [`PtyApi::attach_flow`] for a client that may name the position it reached. Backends without positions
    /// return `None` for the third value, and the client is then never told it can resume.
    fn attach_from(&self, id: &str, _after: Option<u64>) -> Option<PtyAttachmentFrom> {
        self.attach_flow(id).map(|(a, f)| (a, f, None))
    }

    /// `Some(code)` once the session has ended (`Some(None)`: no code known); `None` while it runs or is unknown.
    fn exit_status(&self, _id: &str) -> Option<Option<i32>> {
        None
    }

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
