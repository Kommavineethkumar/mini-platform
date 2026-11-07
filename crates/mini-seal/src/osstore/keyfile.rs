//! Key file store: the **weak** fallback for headless runs (`mini serve` with no keyring and no person to
//! type a passphrase). The secret sits in a 0600 file next to the data, so it protects against other
//! user accounts and nothing else: not a copy of the profile folder, not a backup, not malware.
//!
//! It is never chosen by `default_os_store`. The host must opt in explicitly, show the level `Weak` in
//! Settings, and prefer a passphrase slot whenever a person is present.

use super::{Availability, OsKeyStore, OsStoreError, ProtectionLevel};
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

#[derive(Debug, Clone)]
pub struct KeyFileStore {
    dir: PathBuf,
}

impl KeyFileStore {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    fn path(&self, account: &str) -> Result<PathBuf, OsStoreError> {
        // Account names come from the keyring, but never let one escape the directory.
        if account.is_empty()
            || !account
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(OsStoreError::Other("bad account name".into()));
        }
        Ok(self.dir.join(format!("{account}.key")))
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }
}

impl OsKeyStore for KeyFileStore {
    fn backend(&self) -> &'static str {
        "key-file"
    }

    fn level(&self) -> ProtectionLevel {
        ProtectionLevel::Weak
    }

    fn availability(&self) -> Availability {
        Availability::Available
    }

    fn create(&self, account: &str, secret: &[u8]) -> Result<(), OsStoreError> {
        let path = self.path(account)?;
        crate::util::write_private(&path, secret, false).map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => OsStoreError::AlreadyExists,
            k => OsStoreError::Other(format!("could not write the key file ({k})")),
        })
    }

    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
        match std::fs::read(self.path(account)?) {
            Ok(b) => Ok(Zeroizing::new(b)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(OsStoreError::NotFound),
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => Err(OsStoreError::Denied),
            Err(e) => Err(OsStoreError::Other(format!(
                "could not read the key file ({})",
                e.kind()
            ))),
        }
    }

    fn delete(&self, account: &str) -> Result<(), OsStoreError> {
        match std::fs::remove_file(self.path(account)?) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(OsStoreError::Other(format!(
                "could not remove the key file ({})",
                e.kind()
            ))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conforms_and_is_private() {
        let d = tempfile::tempdir().unwrap();
        let s = KeyFileStore::new(d.path().join("keys"));
        super::super::conformance(&s, "kek-abc-g1");
        s.create("kek-abc-g1", &[1; 32]).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let m = std::fs::metadata(s.dir().join("kek-abc-g1.key"))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(m & 0o777, 0o600);
        }
        assert_eq!(s.level(), ProtectionLevel::Weak);
    }

    #[test]
    fn refuses_path_tricks() {
        let d = tempfile::tempdir().unwrap();
        let s = KeyFileStore::new(d.path());
        for bad in ["../x", "a/b", "", "a.b", "a b"] {
            assert!(
                matches!(s.create(bad, b"x"), Err(OsStoreError::Other(_))),
                "{bad}"
            );
        }
    }
}
