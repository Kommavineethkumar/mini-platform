//! Adapters from the host's JSON-shaped seams to `mini_caps` (feature `caps`, on by default).

use crate::backends::{PtyApi, PtyAttachment, PtyAttachmentFrom, PtyFlow, PtyInput, PtyResume, VaultApi};
use mini_caps::vault::{self, NewVaultItem, Vault, VaultItemPatch};
use mini_contract::{MiniError, MiniResult};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

fn bad_item(e: serde_json::Error) -> MiniError {
    MiniError::invalid(format!("Vault item is not valid: {e}"))
}

fn to_json<T: serde::Serialize>(v: &T) -> MiniResult<Value> {
    serde_json::to_value(v).map_err(|e| MiniError::internal(e.to_string()))
}

pub struct CapsVault {
    profile: PathBuf,
    vault: OnceLock<Vault>,
}

impl CapsVault {
    /// The vault, or why it cannot be opened. It is tried again on every use, so a file that is put back works at once.
    fn open(&self) -> MiniResult<&Vault> {
        if let Some(v) = self.vault.get() {
            return Ok(v);
        }
        let v = Vault::open(&self.profile).map_err(closed)?;
        Ok(self.vault.get_or_init(|| v))
    }
}

/// A vault that is there and cannot be opened, or is gone. Every use says so. Taking it for "no vault" would leave the
/// passwords out of each backup without a word, until no backup has them.
fn closed(e: MiniError) -> MiniError {
    let message = match vault::reason(&e) {
        Some(vault::MISSING) => "The file with your saved passwords and keys is missing. Settings › Privacy and security › Vault says what you can do.".into(),
        _ => format!("Mini could not open your saved passwords and keys: {}. The file is as it was, in the folder vault of Mini's own folder.", e.message),
    };
    MiniError { message, ..e }
}

impl VaultApi for CapsVault {
    fn status(&self) -> MiniResult<Value> {
        let vault = match self.open() {
            Ok(v) => v,
            Err(e) => return Ok(serde_json::json!({ "available": false, "problem": e.message, "reason": vault::reason(&e) })),
        };
        let mut v = to_json(&vault.status())?;
        v["available"] = Value::Bool(true);
        v["hasPassphrase"] = Value::Bool(vault.has_passphrase());
        Ok(v)
    }
    fn unlock(&self, passphrase: Option<&str>) -> MiniResult<Value> {
        self.open()?.unlock(passphrase)?;
        self.status()
    }
    fn lock(&self) -> MiniResult<()> {
        self.open()?.lock();
        Ok(())
    }
    fn list(&self, filter: Option<&str>) -> MiniResult<Vec<Value>> {
        self.open()?.list(filter).iter().map(to_json).collect()
    }
    fn create(&self, item: Value) -> MiniResult<Value> {
        let item: NewVaultItem = serde_json::from_value(item).map_err(bad_item)?;
        let vault = self.open()?;
        // A fresh passphrase-less vault is created on first use.
        let st = vault.status();
        if !st.initialized {
            vault.unlock(None)?;
        }
        to_json(&vault.create(item)?)
    }
    fn update(&self, id: &str, patch: Value) -> MiniResult<Value> {
        let patch: VaultItemPatch = serde_json::from_value(patch).map_err(bad_item)?;
        to_json(&self.open()?.update(id, patch)?)
    }
    fn delete(&self, id: &str) -> MiniResult<()> {
        self.open()?.delete(id)
    }
    fn trash(&self, id: &str) -> MiniResult<()> {
        self.open()?.trash(&[id.to_string()])
    }
    fn reveal(&self, id: &str) -> MiniResult<Value> {
        to_json(&self.open()?.reveal(id)?)
    }
    fn secret(&self, id: &str, field: &str) -> MiniResult<String> {
        self.open()?.secret(id, field)
    }
    fn export_all(&self) -> MiniResult<Vec<Value>> {
        self.open()?.export_all()?.iter().map(to_json).collect()
    }
    fn import_items(&self, items: Vec<Value>, write: &mut dyn FnMut(&str) -> MiniResult<()>) -> MiniResult<usize> {
        // A backup is what brings a missing vault back. It is only taken as the vault once its items are in.
        let vault = match self.open() {
            Err(e) if vault::reason(&e) == Some(vault::MISSING) => Vault::open_empty(&self.profile)?,
            other => other?.clone(),
        };
        // An item that cannot be read is left out, like one that cannot be added.
        let added = vault.import_items(items.into_iter().filter_map(|i| serde_json::from_value(i).ok()).collect(), write)?;
        if vault.status().initialized {
            self.vault.get_or_init(|| vault);
        }
        Ok(added)
    }
    fn start_empty(&self) -> MiniResult<Value> {
        if self.vault.get().is_none() {
            let vault = Vault::start_empty(&self.profile).map_err(closed)?;
            self.vault.get_or_init(|| vault);
        }
        self.status()
    }
}

/// A restore writes the database and the vault together. When Mini stopped between the two, bring the vault up to the
/// database, before anything opens it.
pub fn finish_restore(store: &mini_store::Store, profile_dir: &Path) {
    // Without an answer nothing is decided: the file stays for the next start.
    let Ok(mark) = store.setting_get(mini_store::VAULT_MARK) else { return };
    match mini_caps::vault::finish_import(profile_dir, mark.as_ref().and_then(Value::as_str)) {
        Ok(true) => tracing::info!("finished a restore that was cut off: its passwords and keys are in the vault now"),
        Ok(false) => {}
        Err(e) => {
            tracing::warn!(error = %e.message, "a restore that was cut off could not be finished; it is tried again at the next start");
            return;
        }
    }
    if mark.is_some() {
        let _ = store.setting_delete(mini_store::VAULT_MARK);
    }
}

pub fn open_vault(profile_dir: &Path) -> Option<Arc<dyn VaultApi>> {
    let vault = CapsVault { profile: profile_dir.to_path_buf(), vault: OnceLock::new() };
    if let Err(e) = vault.open() {
        tracing::warn!(error = %e.message, "vault unavailable");
    }
    Some(Arc::new(vault))
}

pub struct CapsPty;

/// Forward a client's input to the session, translating the host's input type to the capability's.
fn forward_input(input: tokio::sync::mpsc::UnboundedSender<mini_caps::pty::PtyInput>) -> tokio::sync::mpsc::UnboundedSender<PtyInput> {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<PtyInput>();
    tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            let m = match msg {
                PtyInput::Data(d) => mini_caps::pty::PtyInput::Data(d),
                PtyInput::Resize { cols, rows } => mini_caps::pty::PtyInput::Resize { cols, rows },
            };
            if input.send(m).is_err() {
                break;
            }
        }
    });
    tx
}

struct CapsFlow(mini_caps::pty_stream::FlowClient);

impl PtyFlow for CapsFlow {
    fn enable(&self) {
        self.0.enable();
    }
    fn ack(&self, bytes: u64) {
        self.0.ack(bytes);
    }
}

impl PtyApi for CapsPty {
    fn attach(&self, id: &str) -> Option<PtyAttachment> {
        let (input, output, scrollback) = mini_caps::pty::PtyManager::global().attach(id)?;
        Some((forward_input(input), output, scrollback))
    }

    fn attach_flow(&self, id: &str) -> Option<(PtyAttachment, Option<Box<dyn PtyFlow>>)> {
        let ((input, output, scrollback), flow) = mini_caps::pty::PtyManager::global().attach_flow(id)?;
        Some(((forward_input(input), output, scrollback), Some(Box::new(CapsFlow(flow)))))
    }

    fn attach_from(&self, id: &str, after: Option<u64>) -> Option<PtyAttachmentFrom> {
        let (input, output, replay, flow) = mini_caps::pty::PtyManager::global().attach_from(id, after)?;
        let resume = PtyResume { start: replay.start, delta: replay.delta };
        Some(((forward_input(input), output, replay.bytes), Some(Box::new(CapsFlow(flow))), Some(resume)))
    }

    fn exit_status(&self, id: &str) -> Option<Option<i32>> {
        mini_caps::pty::PtyManager::global().exit_status(id)
    }

    fn sessions(&self) -> Vec<(Option<String>, Value)> {
        mini_caps::pty::PtyManager::global().list_with_owner()
    }

    fn kill_owned(&self, app_id: &str) -> usize {
        mini_caps::pty::PtyManager::global().kill_owned_by(app_id)
    }
}

pub fn pty() -> Arc<dyn PtyApi> {
    Arc::new(CapsPty)
}

/// Every provider from `mini-caps` (storage.kv, host.fs, host.pty, host.process, net.fetch, vault, model, notify).
pub fn default_capabilities() -> Vec<Arc<dyn mini_contract::Capability>> {
    mini_caps::default_capabilities()
}

#[cfg(test)]
#[path = "caps_adapters/vault_tests.rs"]
mod vault_tests;
