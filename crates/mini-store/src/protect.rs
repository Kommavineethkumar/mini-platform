//! Field sealing for the store (docs/design/data-protection.md DP3). Owns the lock state and the sealers; the
//! `Store` calls `seal`/`open` around the columns that hold personal content and nothing else.
//!
//! States: `Off` (plaintext; only for tests and tools that never attach a keyring), `Locked` (a keyring exists
//! or must be created, but no key is held: sealed values cannot be read or written, plain data still works)
//! and `Ready`. A value without the `mini-seal:` prefix is legacy plaintext and stays readable until the
//! migration seals it; writes to a sealed column are never plaintext while the state is not `Off`.

use mini_contract::{ErrorCode, MiniError, MiniResult};
use mini_seal::aad::Aad;
use mini_seal::keyring::Unlocked;
use mini_seal::sealer::{Sealer, XChaChaSealer};
use mini_seal::{classify_text, Classification};
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};

/// Key domains (one data key each).
pub const STORES: [&str; 4] = ["kv", "activity", "requests", "history"];

/// kv namespaces that stay plain: needed before unlock and not personal content.
pub const PLAIN_NAMESPACES: &[&str] =
    &["core:badges", "core:app-settings", "core:rule-expiry", "core:models", "core:org-cache", "core:mcp", "core:seal", "core:sealMigration", "core:retention"];

/// Whether values in this kv namespace are sealed.
pub fn kv_sealed(namespace: &str) -> bool {
    !PLAIN_NAMESPACES.contains(&namespace)
}

#[derive(Clone)]
enum State {
    Off,
    Locked(String),
    Ready(HashMap<String, Arc<XChaChaSealer>>),
}

pub struct Protection {
    state: RwLock<State>,
}

/// `sealed_locked`: the error apps and the shell see while no key is held.
pub fn locked_error(reason: &str) -> MiniError {
    MiniError::new(ErrorCode::Conflict, "Your data is locked. Unlock Mini to read or save it.")
        .with_detail(json!({ "reason": "sealed_locked", "lock": reason }))
}

fn seal_err(e: mini_seal::SealError) -> MiniError {
    MiniError::new(ErrorCode::Internal, format!("could not seal a value: {e}")).with_detail(json!({ "reason": e.code() }))
}

impl Protection {
    pub fn off() -> Self {
        Self { state: RwLock::new(State::Off) }
    }
    pub fn locked(reason: &str) -> Self {
        Self { state: RwLock::new(State::Locked(reason.to_string())) }
    }
    fn get(&self) -> State {
        self.state.read().unwrap_or_else(|p| p.into_inner()).clone()
    }
    fn set(&self, s: State) {
        *self.state.write().unwrap_or_else(|p| p.into_inner()) = s;
    }
    pub fn set_locked(&self, reason: &str) {
        self.set(State::Locked(reason.to_string()));
    }
    pub fn lock(&self) {
        self.set_locked("locked");
    }
    /// Take the data keys of an unlocked keyring (also after a data-key rotation).
    pub fn install(&self, u: &Unlocked) -> MiniResult<()> {
        let mut map = HashMap::new();
        for s in STORES {
            if let Ok(sl) = u.sealer(s) {
                map.insert(s.to_string(), Arc::new(sl));
            }
        }
        if map.is_empty() {
            return Err(MiniError::internal("the key file has none of the expected stores"));
        }
        self.set(State::Ready(map));
        Ok(())
    }
    pub fn is_ready(&self) -> bool {
        matches!(self.get(), State::Ready(_))
    }
    pub fn is_off(&self) -> bool {
        matches!(self.get(), State::Off)
    }
    /// `off`, `locked` or `ready`.
    pub fn name(&self) -> &'static str {
        match self.get() {
            State::Off => "off",
            State::Locked(_) => "locked",
            State::Ready(_) => "ready",
        }
    }
    pub fn lock_reason(&self) -> Option<String> {
        match self.get() {
            State::Locked(r) => Some(r),
            _ => None,
        }
    }
    /// The active key id of a store while ready.
    pub fn active_kid(&self, store: &str) -> Option<u32> {
        match self.get() {
            State::Ready(m) => m.get(store).map(|s| s.active_kid().0),
            _ => None,
        }
    }
    pub(crate) fn sealer(&self, store: &str) -> MiniResult<Option<Arc<XChaChaSealer>>> {
        match self.get() {
            State::Off => Ok(None),
            State::Locked(r) => Err(locked_error(&r)),
            State::Ready(m) => m.get(store).cloned().map(Some).ok_or_else(|| MiniError::internal("no key for this store")),
        }
    }
    /// Seal for writing. `Off` returns the plaintext.
    pub fn seal(&self, store: &str, aad: &Aad, plain: &str) -> MiniResult<String> {
        match self.sealer(store)? {
            None => Ok(plain.to_string()),
            Some(s) => s.seal_text(plain, aad).map_err(seal_err),
        }
    }
    /// Open for reading. Legacy plaintext passes through; a sealed value needs the key.
    pub fn open(&self, store: &str, aad: &Aad, stored: &str) -> MiniResult<String> {
        match classify_text(stored) {
            Classification::Plain => Ok(stored.to_string()),
            Classification::Damaged => Err(MiniError::internal("a stored value is damaged")),
            Classification::Sealed { .. } => {
                let s = match self.get() {
                    State::Ready(m) => m.get(store).cloned().ok_or_else(|| MiniError::internal("no key for this store"))?,
                    State::Locked(r) => return Err(locked_error(&r)),
                    State::Off => return Err(locked_error("off")),
                };
                s.open_text(stored, aad).map(|z| z.to_string()).map_err(|e| {
                    MiniError::new(ErrorCode::Internal, "A stored value could not be unsealed.").with_detail(json!({ "reason": e.code() }))
                })
            }
        }
    }
    /// Whether a stored value is sealed at all.
    pub fn is_sealed_value(stored: &str) -> bool {
        !matches!(classify_text(stored), Classification::Plain)
    }
}
