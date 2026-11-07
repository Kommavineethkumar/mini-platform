//! In-memory store: the fake the host's own tests use, with switches to simulate the failures the Locked
//! screen has to handle.

use super::{Availability, OsKeyStore, OsStoreError, ProtectionLevel};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use zeroize::Zeroizing;

#[derive(Default)]
struct Inner {
    items: HashMap<String, Zeroizing<Vec<u8>>>,
    unavailable: Option<String>,
    denied: bool,
}

/// Cheap to clone; clones share state (so a test can hand one to the keyring and keep one to poke).
#[derive(Clone)]
pub struct MemoryKeyStore {
    inner: Arc<Mutex<Inner>>,
    level: ProtectionLevel,
}

impl Default for MemoryKeyStore {
    fn default() -> Self {
        Self::new()
    }
}

impl MemoryKeyStore {
    pub fn new() -> Self {
        Self {
            inner: Default::default(),
            level: ProtectionLevel::Standard,
        }
    }

    pub fn with_level(level: ProtectionLevel) -> Self {
        Self {
            inner: Default::default(),
            level,
        }
    }

    /// Simulate a missing Secret Service / locked-out keychain (`Some(reason)`) or restore it (`None`).
    pub fn set_unavailable(&self, reason: Option<&str>) {
        self.inner.lock().unwrap().unavailable = reason.map(str::to_string);
    }

    /// Simulate the person clicking Deny.
    pub fn set_denied(&self, denied: bool) {
        self.inner.lock().unwrap().denied = denied;
    }

    /// Simulate a keychain reset or a new OS install: every entry disappears.
    pub fn wipe(&self) {
        self.inner.lock().unwrap().items.clear();
    }

    /// Number of entries (for tests that check rotation cleans up).
    pub fn len(&self) -> usize {
        self.inner.lock().unwrap().items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Overwrite an entry directly (to simulate another app replacing it).
    pub fn poke(&self, account: &str, secret: &[u8]) {
        self.inner
            .lock()
            .unwrap()
            .items
            .insert(account.to_string(), Zeroizing::new(secret.to_vec()));
    }

    fn check(&self, g: &Inner) -> Result<(), OsStoreError> {
        if let Some(r) = &g.unavailable {
            return Err(OsStoreError::Unavailable(r.clone()));
        }
        Ok(())
    }
}

impl OsKeyStore for MemoryKeyStore {
    fn backend(&self) -> &'static str {
        "memory"
    }

    fn level(&self) -> ProtectionLevel {
        self.level
    }

    fn availability(&self) -> Availability {
        match &self.inner.lock().unwrap().unavailable {
            Some(r) => Availability::Unavailable(r.clone()),
            None => Availability::Available,
        }
    }

    fn create(&self, account: &str, secret: &[u8]) -> Result<(), OsStoreError> {
        let mut g = self.inner.lock().unwrap();
        self.check(&g)?;
        if g.items.contains_key(account) {
            return Err(OsStoreError::AlreadyExists);
        }
        g.items
            .insert(account.to_string(), Zeroizing::new(secret.to_vec()));
        Ok(())
    }

    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
        let g = self.inner.lock().unwrap();
        self.check(&g)?;
        if g.denied {
            return Err(OsStoreError::Denied);
        }
        g.items
            .get(account)
            .map(|v| Zeroizing::new(v.to_vec()))
            .ok_or(OsStoreError::NotFound)
    }

    fn delete(&self, account: &str) -> Result<(), OsStoreError> {
        let mut g = self.inner.lock().unwrap();
        self.check(&g)?;
        g.items.remove(account);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conforms() {
        super::super::conformance(&MemoryKeyStore::new(), "kek-test");
    }

    #[test]
    fn failure_switches() {
        let s = MemoryKeyStore::new();
        s.create("a", b"x").unwrap();
        s.set_denied(true);
        assert_eq!(s.read("a").unwrap_err(), OsStoreError::Denied);
        s.set_denied(false);
        s.set_unavailable(Some("no service"));
        assert!(matches!(s.availability(), Availability::Unavailable(_)));
        assert!(matches!(
            s.create("b", b"x"),
            Err(OsStoreError::Unavailable(_))
        ));
        s.set_unavailable(None);
        s.wipe();
        assert_eq!(s.read("a").unwrap_err(), OsStoreError::NotFound);
    }
}
