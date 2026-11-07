//! OS key stores: where the key-encryption key (KEK) of the `os` slot lives.
//!
//! One trait, `OsKeyStore`, and one implementation per platform, compiled only for that target:
//!
//! | Backend | Module | Target | Level | Notes |
//! | --- | --- | --- | --- | --- |
//! | macOS login Keychain (Security.framework) | `macos` | macOS | Strong or Standard | ACL depends on the signing identity (D12) |
//! | Windows DPAPI, current user | `dpapi` | Windows | Standard | blob in a file in the profile |
//! | Secret Service over D-Bus | `secret_service` | Linux, feature `secret-service` | Standard | GNOME Keyring, KWallet |
//! | In-memory | `memory` | all | configurable | tests and host test suites |
//! | Key file | `keyfile` | all | **Weak** | opt-in only, for headless `mini serve`; never picked automatically |
//!
//! `default_os_store` picks the right one for the build target. When the platform has no usable keystore
//! (no Secret Service on a minimal Linux) it returns a store whose `availability()` is `Unavailable` and the
//! caller must ask for a passphrase. **There is no silent fallback to plaintext or to a key file.**
//!
//! Account names are chosen by the keyring (`kek-<keyring id>-g<generation>`), so two profiles on one
//! machine never share an entry and a rotation never overwrites the entry still in use.

use std::path::Path;
use zeroize::Zeroizing;

mod dpapi;
mod keyfile;
mod memory;
mod signing;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(all(target_os = "linux", feature = "secret-service"))]
mod secret_service;

pub use dpapi::{BlobProtector, DpapiStore};
pub use keyfile::KeyFileStore;
pub use memory::MemoryKeyStore;
pub use signing::{parse_codesign_output, SigningKind};

#[cfg(target_os = "macos")]
pub use macos::{current_signing, KeychainAccess, MacKeychainStore};
#[cfg(all(target_os = "linux", feature = "secret-service"))]
pub use secret_service::SecretServiceStore;

/// Service name under which entries are stored (Keychain "service", Secret Service attribute).
pub const SERVICE: &str = "dev.mini.Mini.seal";

/// How well the key is guarded. Shown in Settings (docs/design/data-protection.md § 10).
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, serde::Deserialize,
)]
#[serde(rename_all = "snake_case")]
pub enum ProtectionLevel {
    /// A key file next to the data: stops other user accounts and nothing else (`KeyFileStore`).
    Weak,
    /// Only a passphrase guards the key (Argon2id). As strong as the passphrase; asks at every start.
    Passphrase,
    /// OS keystore, but any process of the same user can ask for the key without a prompt.
    Standard,
    /// OS keystore bound to Mini's signing identity: other apps get a prompt or a refusal (macOS).
    Strong,
}

impl ProtectionLevel {
    pub fn label(self) -> &'static str {
        match self {
            Self::Strong => "Strong",
            Self::Standard => "Standard",
            Self::Passphrase => "Passphrase",
            Self::Weak => "Weak",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Availability {
    Available,
    /// Why not, as a short phrase for a person ("no Secret Service is running").
    Unavailable(String),
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum OsStoreError {
    #[error("not found")]
    NotFound,
    #[error("already exists")]
    AlreadyExists,
    /// The person declined a prompt, the keychain is locked and may not be unlocked, or policy refused.
    #[error("access denied")]
    Denied,
    #[error("unavailable: {0}")]
    Unavailable(String),
    #[error("{0}")]
    Other(String),
}

impl From<OsStoreError> for crate::error::SealError {
    fn from(e: OsStoreError) -> Self {
        use crate::error::SealError as S;
        match e {
            OsStoreError::NotFound => S::OsKeyMissing,
            OsStoreError::AlreadyExists => S::OsKeyExists,
            OsStoreError::Denied => S::OsAccessDenied,
            OsStoreError::Unavailable(r) => S::OsUnavailable(r),
            OsStoreError::Other(m) => S::OsStore(m),
        }
    }
}

/// A place to keep one small secret per account. Implementations are blocking and may show a system
/// prompt (macOS keychain, Secret Service unlock): call from `spawn_blocking`, never from the async runtime.
pub trait OsKeyStore: Send + Sync {
    /// Short stable name recorded in the keyring (`macos-keychain`, `windows-dpapi`, `secret-service`, …).
    /// A keyring made with one backend is never opened with another (a profile copied between machines
    /// falls back to the recovery key).
    fn backend(&self) -> &'static str;

    /// The level this store provides as configured.
    fn level(&self) -> ProtectionLevel;

    /// Whether the store can be used right now. May talk to the system (D-Bus), so it can be slow.
    fn availability(&self) -> Availability;

    /// Store a new secret. **Must fail with `AlreadyExists` rather than overwrite.**
    fn create(&self, account: &str, secret: &[u8]) -> Result<(), OsStoreError>;

    /// Read a secret.
    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, OsStoreError>;

    /// Remove a secret. Succeeds if there is none.
    fn delete(&self, account: &str) -> Result<(), OsStoreError>;
}

/// The store for this build target. `profile_keys_dir` is used by backends that keep a blob on disk
/// (Windows DPAPI); the others ignore it.
///
/// * macOS: login Keychain; Strong when signed with the stable identity, Standard when ad-hoc signed.
/// * Windows: DPAPI.
/// * Linux with the `secret-service` feature: Secret Service. Otherwise, and on other Unix, a store that
///   reports `Unavailable`.
pub fn default_os_store(profile_keys_dir: &Path) -> Box<dyn OsKeyStore> {
    #[cfg(target_os = "macos")]
    {
        let _ = profile_keys_dir;
        return Box::new(MacKeychainStore::auto());
    }
    #[cfg(windows)]
    {
        return Box::new(DpapiStore::windows(profile_keys_dir));
    }
    #[cfg(all(target_os = "linux", feature = "secret-service"))]
    {
        let _ = profile_keys_dir;
        return Box::new(SecretServiceStore::new());
    }
    #[allow(unreachable_code)]
    {
        let _ = profile_keys_dir;
        Box::new(NoKeystore::new(
            "this build has no OS keystore for this platform",
        ))
    }
}

/// A store that is never available. What `default_os_store` returns where the platform has nothing.
#[derive(Debug, Clone)]
pub struct NoKeystore {
    reason: String,
}

impl NoKeystore {
    pub fn new(reason: impl Into<String>) -> Self {
        Self {
            reason: reason.into(),
        }
    }
}

impl OsKeyStore for NoKeystore {
    fn backend(&self) -> &'static str {
        "none"
    }
    fn level(&self) -> ProtectionLevel {
        ProtectionLevel::Weak
    }
    fn availability(&self) -> Availability {
        Availability::Unavailable(self.reason.clone())
    }
    fn create(&self, _: &str, _: &[u8]) -> Result<(), OsStoreError> {
        Err(OsStoreError::Unavailable(self.reason.clone()))
    }
    fn read(&self, _: &str) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
        Err(OsStoreError::Unavailable(self.reason.clone()))
    }
    fn delete(&self, _: &str) -> Result<(), OsStoreError> {
        Ok(())
    }
}

/// Behaviour every backend must have, run against each implementation by its own tests.
#[cfg(test)]
pub(crate) fn conformance(store: &dyn OsKeyStore, account: &str) {
    assert_eq!(store.availability(), Availability::Available);
    assert_eq!(store.read(account).unwrap_err(), OsStoreError::NotFound);
    store.delete(account).unwrap(); // deleting nothing is fine
    store.create(account, &[7u8; 32]).unwrap();
    assert_eq!(&**store.read(account).unwrap(), &[7u8; 32]);
    assert_eq!(
        store.create(account, &[8u8; 32]).unwrap_err(),
        OsStoreError::AlreadyExists,
        "never overwrite"
    );
    assert_eq!(
        &**store.read(account).unwrap(),
        &[7u8; 32],
        "the first secret survives a refused create"
    );
    store.delete(account).unwrap();
    assert_eq!(store.read(account).unwrap_err(), OsStoreError::NotFound);
}
