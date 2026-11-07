//! Windows DPAPI (`CryptProtectData`), current user scope.
//!
//! The KEK is encrypted with the user's DPAPI master key and the resulting blob is written to
//! `<profile>/keys/<account>.dpapi`. Properties (docs/design/data-protection.md § 10):
//!
//! * Any process running as the same user can decrypt the blob. The optional entropy (`mini.seal.kek.v1:<account>`)
//!   separates our blobs from other DPAPI users' but is not a secret. Level: Standard.
//! * `CRYPTPROTECT_UI_FORBIDDEN`: DPAPI never shows a prompt.
//! * If an administrator resets a local account's password, or the account is recreated, the master key is
//!   lost and the blob cannot be decrypted: `read` reports `Denied`, the Locked screen offers the recovery key.
//! * The blob is copied with the profile (roaming `%APPDATA%`), but only decrypts on a machine that has the
//!   user's master key (a domain account in a roaming profile does).
//!
//! The file handling is plain Rust and shared by all platforms through the `BlobProtector` seam, so its
//! tests run on Linux with a fake protector. The real protector is `cfg(windows)`.

use super::{Availability, OsKeyStore, OsStoreError, ProtectionLevel};
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

/// Encrypts a secret to a blob only this user (or machine, or test) can decrypt.
pub trait BlobProtector: Send + Sync {
    /// `entropy` is mixed in (not secret).
    fn protect(&self, plaintext: &[u8], entropy: &[u8]) -> Result<Vec<u8>, OsStoreError>;
    /// Fails with `Denied` when the blob cannot be decrypted by this user.
    fn unprotect(&self, blob: &[u8], entropy: &[u8]) -> Result<Zeroizing<Vec<u8>>, OsStoreError>;
}

pub struct DpapiStore {
    dir: PathBuf,
    protector: Box<dyn BlobProtector>,
}

impl DpapiStore {
    /// DPAPI for the current Windows user, blobs in `dir`.
    #[cfg(windows)]
    pub fn windows(dir: impl Into<PathBuf>) -> Self {
        Self::with_protector(dir, Box::new(windows_impl::WindowsDpapi))
    }

    /// The file logic with any protector (tests, and non-Windows development).
    pub fn with_protector(dir: impl Into<PathBuf>, protector: Box<dyn BlobProtector>) -> Self {
        Self {
            dir: dir.into(),
            protector,
        }
    }

    fn path(&self, account: &str) -> Result<PathBuf, OsStoreError> {
        if account.is_empty()
            || !account
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(OsStoreError::Other("bad account name".into()));
        }
        Ok(self.dir.join(format!("{account}.dpapi")))
    }

    fn entropy(account: &str) -> Vec<u8> {
        format!("mini.seal.kek.v1:{account}").into_bytes()
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }
}

impl OsKeyStore for DpapiStore {
    fn backend(&self) -> &'static str {
        "windows-dpapi"
    }

    fn level(&self) -> ProtectionLevel {
        ProtectionLevel::Standard
    }

    fn availability(&self) -> Availability {
        Availability::Available
    }

    fn create(&self, account: &str, secret: &[u8]) -> Result<(), OsStoreError> {
        let path = self.path(account)?;
        if path.exists() {
            return Err(OsStoreError::AlreadyExists);
        }
        let blob = self.protector.protect(secret, &Self::entropy(account))?;
        crate::util::write_private(&path, &blob, false).map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => OsStoreError::AlreadyExists,
            k => OsStoreError::Other(format!("could not write the key blob ({k})")),
        })
    }

    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
        let blob = match std::fs::read(self.path(account)?) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(OsStoreError::NotFound)
            }
            Err(e) => {
                return Err(OsStoreError::Other(format!(
                    "could not read the key blob ({})",
                    e.kind()
                )))
            }
        };
        self.protector.unprotect(&blob, &Self::entropy(account))
    }

    fn delete(&self, account: &str) -> Result<(), OsStoreError> {
        match std::fs::remove_file(self.path(account)?) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(OsStoreError::Other(format!(
                "could not remove the key blob ({})",
                e.kind()
            ))),
        }
    }
}

#[cfg(windows)]
#[allow(unsafe_code)] // the only unsafe code besides the macOS Keychain calls; each block has a SAFETY comment
mod windows_impl {
    use super::{BlobProtector, OsStoreError};
    use windows::core::w;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    use zeroize::{Zeroize, Zeroizing};

    pub struct WindowsDpapi;

    fn blob(b: &[u8]) -> CRYPT_INTEGER_BLOB {
        // DPAPI takes `*mut u8` but only reads the input blobs. Lengths are far below u32::MAX
        // (a 32-byte key or its blob).
        CRYPT_INTEGER_BLOB {
            cbData: b.len() as u32,
            pbData: b.as_ptr() as *mut u8,
        }
    }

    /// Copy DPAPI's output and release it. `wipe` zeroes the system buffer first (for plaintext).
    ///
    /// # Safety
    /// `out` must be an output blob filled in by a successful DPAPI call (allocated with `LocalAlloc`),
    /// and must not be used afterwards.
    unsafe fn take(out: CRYPT_INTEGER_BLOB, wipe: bool) -> Vec<u8> {
        if out.pbData.is_null() {
            return Vec::new();
        }
        // SAFETY: per the contract above, pbData points to cbData readable and writable bytes.
        let slice = unsafe { std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize) };
        let v = slice.to_vec();
        if wipe {
            slice.zeroize();
        }
        // SAFETY: the buffer came from LocalAlloc inside DPAPI and is freed exactly once.
        unsafe { LocalFree(Some(HLOCAL(out.pbData as *mut core::ffi::c_void))) };
        v
    }

    impl BlobProtector for WindowsDpapi {
        fn protect(&self, plaintext: &[u8], entropy: &[u8]) -> Result<Vec<u8>, OsStoreError> {
            let input = blob(plaintext);
            let ent = blob(entropy);
            let mut out = CRYPT_INTEGER_BLOB::default();
            // SAFETY: `input` and `ent` point into live slices for the duration of the call; `out` is a valid
            // out-pointer. The description is a static wide string. No prompt struct, no reserved pointer.
            unsafe {
                CryptProtectData(
                    &input,
                    w!("Mini data key"),
                    Some(&ent),
                    None,
                    None,
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut out,
                )
            }
            .map_err(|e| {
                OsStoreError::Other(format!(
                    "DPAPI could not protect the key (0x{:08x})",
                    e.code().0 as u32
                ))
            })?;
            // SAFETY: success, so `out` is filled in by DPAPI.
            Ok(unsafe { take(out, false) })
        }

        fn unprotect(
            &self,
            blob_bytes: &[u8],
            entropy: &[u8],
        ) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
            let input = blob(blob_bytes);
            let ent = blob(entropy);
            let mut out = CRYPT_INTEGER_BLOB::default();
            // SAFETY: as in `protect`; the description out-parameter is not requested.
            unsafe {
                CryptUnprotectData(
                    &input,
                    None,
                    Some(&ent),
                    None,
                    None,
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut out,
                )
            }
            .map_err(|_| OsStoreError::Denied)?;
            // SAFETY: success, so `out` is filled in by DPAPI; plaintext is wiped from the system buffer.
            Ok(Zeroizing::new(unsafe { take(out, true) }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Not encryption: XOR with a pad derived from the entropy, plus a check that the entropy matches,
    /// which is the property of DPAPI the file logic relies on.
    struct FakeProtector;

    impl BlobProtector for FakeProtector {
        fn protect(&self, p: &[u8], e: &[u8]) -> Result<Vec<u8>, OsStoreError> {
            let mut v = e.to_vec();
            v.push(0);
            v.extend(p.iter().map(|b| b ^ 0x5A));
            Ok(v)
        }
        fn unprotect(&self, b: &[u8], e: &[u8]) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
            let n = e.len();
            if b.len() <= n || &b[..n] != e {
                return Err(OsStoreError::Denied);
            }
            Ok(Zeroizing::new(
                b[n + 1..].iter().map(|x| x ^ 0x5A).collect(),
            ))
        }
    }

    fn store(dir: &Path) -> DpapiStore {
        DpapiStore::with_protector(dir.join("keys"), Box::new(FakeProtector))
    }

    #[test]
    fn conforms() {
        let d = tempfile::tempdir().unwrap();
        super::super::conformance(&store(d.path()), "kek-0123-g1");
    }

    #[test]
    fn blob_on_disk_is_not_the_secret_and_is_bound_to_the_account() {
        let d = tempfile::tempdir().unwrap();
        let s = store(d.path());
        s.create("kek-a-g1", &[9u8; 32]).unwrap();
        let raw = std::fs::read(s.dir().join("kek-a-g1.dpapi")).unwrap();
        assert!(!raw.windows(32).any(|w| w == [9u8; 32]));
        // a blob moved to another account name (different entropy) is refused
        std::fs::copy(
            s.dir().join("kek-a-g1.dpapi"),
            s.dir().join("kek-b-g1.dpapi"),
        )
        .unwrap();
        assert_eq!(s.read("kek-b-g1").unwrap_err(), OsStoreError::Denied);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(s.dir().join("kek-a-g1.dpapi"))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
    }

    #[test]
    fn refuses_path_tricks() {
        let d = tempfile::tempdir().unwrap();
        assert!(matches!(
            store(d.path()).create("../evil", b"x"),
            Err(OsStoreError::Other(_))
        ));
    }
}
