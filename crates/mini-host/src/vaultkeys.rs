//! The vault on the keyring (DP2): the host's `VaultKeySource`. The vault asks for its sealer on every operation, so
//! when the keyring locks (lost key, user lock, auto-lock) the vault is locked at the same moment, and it opens
//! again when the keyring does. The vault never holds a key of its own in this mode.

use crate::protect::DataProtection;
use mini_caps::vault::{set_key_source, VaultKeyError, VaultKeySource};
use mini_seal::Sealer;
use std::path::Path;
use std::sync::{Arc, Weak};

struct HostVaultKeys {
    /// Weak: a dropped host must not keep keys alive through the global registry.
    dp: Weak<DataProtection>,
}

impl VaultKeySource for HostVaultKeys {
    fn sealer(&self) -> Result<Arc<dyn Sealer>, VaultKeyError> {
        self.dp.upgrade().and_then(|dp| dp.vault_sealer()).ok_or(VaultKeyError::Locked)
    }
}

/// Make this profile's vault follow `dp`. Call before the vault is first opened.
pub fn register(dp: &Arc<DataProtection>, profile: &Path) {
    set_key_source(profile, Arc::new(HostVaultKeys { dp: Arc::downgrade(dp) }));
}
