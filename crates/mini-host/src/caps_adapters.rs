//! Adapters from the host's JSON-shaped seams to `mini_caps` (feature `caps`, on by default).

use crate::backends::{PtyApi, PtyAttachment, PtyAttachmentFrom, PtyFlow, PtyInput, PtyResume, VaultApi};
use mini_caps::vault::{NewVaultItem, Vault, VaultItemPatch};
use mini_contract::{MiniError, MiniResult};
use serde_json::Value;
use std::path::Path;
use std::sync::Arc;

fn bad_item(e: serde_json::Error) -> MiniError {
    MiniError::invalid(format!("Vault item is not valid: {e}"))
}

fn to_json<T: serde::Serialize>(v: &T) -> MiniResult<Value> {
    serde_json::to_value(v).map_err(|e| MiniError::internal(e.to_string()))
}

pub struct CapsVault(Vault);

impl VaultApi for CapsVault {
    fn status(&self) -> MiniResult<Value> {
        let mut v = to_json(&self.0.status())?;
        v["available"] = Value::Bool(true);
        v["hasPassphrase"] = Value::Bool(self.0.has_passphrase());
        Ok(v)
    }
    fn unlock(&self, passphrase: Option<&str>) -> MiniResult<Value> {
        self.0.unlock(passphrase)?;
        self.status()
    }
    fn lock(&self) -> MiniResult<()> {
        self.0.lock();
        Ok(())
    }
    fn list(&self, filter: Option<&str>) -> MiniResult<Vec<Value>> {
        self.0.list(filter).iter().map(to_json).collect()
    }
    fn create(&self, item: Value) -> MiniResult<Value> {
        let item: NewVaultItem = serde_json::from_value(item).map_err(bad_item)?;
        // A fresh passphrase-less vault is created on first use.
        let st = self.0.status();
        if !st.initialized {
            self.0.unlock(None)?;
        }
        to_json(&self.0.create(item)?)
    }
    fn update(&self, id: &str, patch: Value) -> MiniResult<Value> {
        let patch: VaultItemPatch = serde_json::from_value(patch).map_err(bad_item)?;
        to_json(&self.0.update(id, patch)?)
    }
    fn delete(&self, id: &str) -> MiniResult<()> {
        self.0.delete(id)
    }
    fn reveal(&self, id: &str) -> MiniResult<Value> {
        to_json(&self.0.reveal(id)?)
    }
    fn secret(&self, id: &str, field: &str) -> MiniResult<String> {
        self.0.secret(id, field)
    }
    fn export_all(&self) -> MiniResult<Vec<Value>> {
        self.0.export_all()?.iter().map(to_json).collect()
    }
    fn import_items(&self, items: Vec<Value>, write: &mut dyn FnMut(&str) -> MiniResult<()>) -> MiniResult<usize> {
        // An item that cannot be read is left out, like one that cannot be added.
        self.0.import_items(items.into_iter().filter_map(|i| serde_json::from_value(i).ok()).collect(), write)
    }
}

/// A vault file that is there and cannot be opened. Every use says so. Taking it for "no vault" would leave the passwords
/// out of each backup without a word, until no backup has them.
struct ClosedVault(MiniError);

impl ClosedVault {
    fn no<T>(&self) -> MiniResult<T> {
        Err(self.0.clone())
    }
}

impl VaultApi for ClosedVault {
    fn status(&self) -> MiniResult<Value> {
        Ok(serde_json::json!({ "available": false, "problem": self.0.message }))
    }
    fn unlock(&self, _: Option<&str>) -> MiniResult<Value> {
        self.no()
    }
    fn lock(&self) -> MiniResult<()> {
        self.no()
    }
    fn list(&self, _: Option<&str>) -> MiniResult<Vec<Value>> {
        self.no()
    }
    fn create(&self, _: Value) -> MiniResult<Value> {
        self.no()
    }
    fn update(&self, _: &str, _: Value) -> MiniResult<Value> {
        self.no()
    }
    fn delete(&self, _: &str) -> MiniResult<()> {
        self.no()
    }
    fn reveal(&self, _: &str) -> MiniResult<Value> {
        self.no()
    }
    fn secret(&self, _: &str, _: &str) -> MiniResult<String> {
        self.no()
    }
    fn export_all(&self) -> MiniResult<Vec<Value>> {
        self.no()
    }
    fn import_items(&self, _: Vec<Value>, _: &mut dyn FnMut(&str) -> MiniResult<()>) -> MiniResult<usize> {
        self.no()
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
    match Vault::open(profile_dir) {
        Ok(v) => Some(Arc::new(CapsVault(v))),
        Err(e) => {
            tracing::warn!(error = %e.message, "vault unavailable");
            Some(Arc::new(ClosedVault(MiniError::internal(format!(
                "Mini could not open your saved passwords and keys: {}. The file is as it was, in the folder vault of Mini's own folder.",
                e.message
            )))))
        }
    }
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
