//! Field sealing for the store (docs/design/data-protection.md DP3). Owns the lock state and the sealers; the
//! `Store` calls `seal`/`open` around the columns that hold personal content and nothing else.
//!
//! States: `Off` (plaintext; only for tests and tools that never attach a keyring), `Locked` (a keyring exists
//! or must be created, but no key is held: sealed values cannot be read or written, plain data still works)
//! and `Ready`. A value without the `mini-seal:` prefix is legacy plaintext and stays readable until the
//! migration seals it; writes to a sealed column are never plaintext while the state is not `Off`.

use mini_contract::{ErrorCode, MiniError, MiniResult};
use mini_seal::aad::Aad;
use mini_seal::envelope::TEXT_PREFIX;
use mini_seal::keyring::Unlocked;
use mini_seal::sealer::{Sealer, XChaChaSealer};
use mini_seal::{classify_text, Classification, SealError};
use serde_json::json;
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

#[derive(Default)]
struct ReadySealers {
    kv: Option<Arc<XChaChaSealer>>,
    activity: Option<Arc<XChaChaSealer>>,
    requests: Option<Arc<XChaChaSealer>>,
    history: Option<Arc<XChaChaSealer>>,
}

impl ReadySealers {
    fn get(&self, store: &str) -> Option<&Arc<XChaChaSealer>> {
        match store {
            "kv" => self.kv.as_ref(),
            "activity" => self.activity.as_ref(),
            "requests" => self.requests.as_ref(),
            "history" => self.history.as_ref(),
            _ => None,
        }
    }

    fn set(&mut self, store: &str, sealer: Arc<XChaChaSealer>) {
        match store {
            "kv" => self.kv = Some(sealer),
            "activity" => self.activity = Some(sealer),
            "requests" => self.requests = Some(sealer),
            "history" => self.history = Some(sealer),
            _ => {}
        }
    }

    fn is_empty(&self) -> bool {
        self.kv.is_none() && self.activity.is_none() && self.requests.is_none() && self.history.is_none()
    }
}

enum State {
    Off,
    Locked(String),
    Ready(ReadySealers),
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
        let mut sealers = ReadySealers::default();
        for s in STORES {
            if let Ok(sl) = u.sealer(s) {
                sealers.set(s, Arc::new(sl));
            }
        }
        if sealers.is_empty() {
            return Err(MiniError::internal("the key file has none of the expected stores"));
        }
        self.set(State::Ready(sealers));
        Ok(())
    }
    pub fn is_ready(&self) -> bool {
        matches!(*self.state.read().unwrap_or_else(|p| p.into_inner()), State::Ready(_))
    }
    pub fn is_off(&self) -> bool {
        matches!(*self.state.read().unwrap_or_else(|p| p.into_inner()), State::Off)
    }
    /// `off`, `locked` or `ready`.
    pub fn name(&self) -> &'static str {
        match *self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Off => "off",
            State::Locked(_) => "locked",
            State::Ready(_) => "ready",
        }
    }
    pub fn lock_reason(&self) -> Option<String> {
        match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Locked(r) => Some(r.clone()),
            _ => None,
        }
    }
    /// The active key id of a store while ready.
    pub fn active_kid(&self, store: &str) -> Option<u32> {
        match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Ready(m) => m.get(store).map(|s| s.active_kid().0),
            _ => None,
        }
    }
    pub(crate) fn sealer(&self, store: &str) -> MiniResult<Option<Arc<XChaChaSealer>>> {
        match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Off => Ok(None),
            State::Locked(r) => Err(locked_error(r)),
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
        // Fast O(1) prefix check avoids base64-decoding plain values or decoding sealed values twice.
        if !stored.starts_with(TEXT_PREFIX) {
            return Ok(stored.to_string());
        }
        let sealer = match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Ready(m) => m.get(store).cloned().ok_or_else(|| MiniError::internal("no key for this store"))?,
            State::Locked(r) => {
                if matches!(classify_text(stored), Classification::Damaged) {
                    return Err(MiniError::internal("a stored value is damaged"));
                }
                return Err(locked_error(r));
            }
            State::Off => {
                if matches!(classify_text(stored), Classification::Damaged) {
                    return Err(MiniError::internal("a stored value is damaged"));
                }
                return Err(locked_error("off"));
            }
        };
        match sealer.open_text(stored, aad) {
            Ok(mut z) => Ok(std::mem::take(&mut *z)),
            Err(SealError::BadEnvelope(_)) => Err(MiniError::internal("a stored value is damaged")),
            Err(e) => Err(MiniError::new(ErrorCode::Internal, "A stored value could not be unsealed.").with_detail(json!({ "reason": e.code() }))),
        }
    }
    /// Whether a stored value is sealed at all.
    pub fn is_sealed_value(stored: &str) -> bool {
        !matches!(classify_text(stored), Classification::Plain)
    }
}
