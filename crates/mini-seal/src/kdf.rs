//! Passphrase key derivation: Argon2id (RFC 9106).
//!
//! The passphrase slot is the fallback when no OS keychain exists (Linux without a Secret Service,
//! headless `mini serve`) and an optional extra everywhere. Parameters are stored in the slot, so they can
//! be raised later without breaking old keyrings, and they are bound into the slot's associated data.
//!
//! Defaults: see `Argon2Params::recommended` for the numbers and how they were chosen.

use crate::error::{Result, SealError};
use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

/// Shortest passphrase accepted for a new slot (characters, after normalisation). Strength meters are the
/// UI's job; this only stops the accidental one-letter passphrase.
pub const MIN_PASSPHRASE_CHARS: usize = 8;

/// Floor and ceiling for parameters read from a file (a tampered file must not make Mini allocate 100 GB).
const LOAD_MAX_M_KIB: u32 = 1 << 20; // 1 GiB
const LOAD_MAX_T: u32 = 16;
const LOAD_MAX_P: u32 = 16;
/// Lowest memory cost `Argon2Params::new` accepts for a *new* slot: the OWASP minimum, 19 MiB (t = 2).
const NEW_MIN_M_KIB: u32 = 19 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Argon2Params {
    /// Memory in KiB.
    pub m_kib: u32,
    /// Passes.
    pub t: u32,
    /// Lanes. Kept at 1: more lanes only help when they run on more cores, and Mini must not take them
    /// from the UI at unlock.
    pub p: u32,
}

impl Argon2Params {
    /// Checked constructor for new slots. Refuses anything below the OWASP minimum (19 MiB, 2 passes).
    pub fn new(m_kib: u32, t: u32, p: u32) -> Result<Self> {
        if m_kib < NEW_MIN_M_KIB || t < 2 {
            return Err(SealError::BadKdf);
        }
        Self::checked(m_kib, t, p)
    }

    fn checked(m_kib: u32, t: u32, p: u32) -> Result<Self> {
        if p == 0
            || p > LOAD_MAX_P
            || t == 0
            || t > LOAD_MAX_T
            || m_kib > LOAD_MAX_M_KIB
            || m_kib < 8 * p
        {
            return Err(SealError::BadKdf);
        }
        Ok(Self { m_kib, t, p })
    }

    /// Validate parameters read from `keyring.json`.
    pub(crate) fn from_file(m_kib: u32, t: u32, p: u32) -> Result<Self> {
        Self::checked(m_kib, t, p)
    }

    /// 64 MiB, 3 passes, 1 lane: RFC 9106's memory-constrained recommendation with one lane. Measured with
    /// `examples/kdf_bench.rs` (release build, 2 shared cores, 2026-11-07): about 0.21 s, against 0.03 s for the
    /// vault's OWASP-minimum setting (19 MiB, t = 2) and 0.42 s for 128 MiB. Expect 0.2 to 0.5 s on a laptop.
    /// One lane keeps the cost independent of the core count and leaves the UI its cores at unlock. A passphrase
    /// slot protects a whole profile, so it gets more than the vault's minimum. Peak memory is 64 MiB for those
    /// 0.2 s and is wiped afterwards (`argon2` is built with its `zeroize` feature).
    pub const fn recommended() -> Self {
        Self {
            m_kib: 64 * 1024,
            t: 3,
            p: 1,
        }
    }

    /// Cheap parameters so tests do not spend seconds in Argon2. **Not secure; never use outside tests.**
    #[doc(hidden)]
    pub const fn insecure_for_tests() -> Self {
        Self {
            m_kib: 64,
            t: 1,
            p: 1,
        }
    }
}

/// Normalise like most password UIs should: NFKC, so the same words typed on a Mac and on Windows derive
/// the same key. Whitespace is kept as typed (leading and trailing spaces count).
pub(crate) fn normalize_passphrase(p: &str) -> Zeroizing<String> {
    Zeroizing::new(p.nfkc().collect::<String>())
}

pub(crate) fn check_new_passphrase(p: &str) -> Result<()> {
    if normalize_passphrase(p).chars().count() < MIN_PASSPHRASE_CHARS {
        return Err(SealError::PassphraseTooShort {
            min: MIN_PASSPHRASE_CHARS,
        });
    }
    Ok(())
}

/// Derive a 256-bit key. Blocking and memory hungry: call from `spawn_blocking`.
pub(crate) fn derive(
    passphrase: &str,
    salt: &[u8],
    params: &Argon2Params,
) -> Result<Zeroizing<[u8; 32]>> {
    let p = argon2::Params::new(params.m_kib, params.t, params.p, Some(32))
        .map_err(|_| SealError::BadKdf)?;
    let a = argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, p);
    let mut out = Zeroizing::new([0u8; 32]);
    let pass = normalize_passphrase(passphrase);
    a.hash_password_into(pass.as_bytes(), salt, &mut out[..])
        .map_err(|_| SealError::BadKdf)?;
    Ok(out)
}

/// For `examples/kdf_bench.rs` only.
#[doc(hidden)]
pub fn derive_for_bench(
    passphrase: &str,
    salt: &[u8],
    params: &Argon2Params,
) -> Result<Zeroizing<[u8; 32]>> {
    derive(passphrase, salt, params)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derivation_is_deterministic_and_salted() {
        let p = Argon2Params::insecure_for_tests();
        let a = derive("correct horse", &[1; 16], &p).unwrap();
        assert_eq!(*a, *derive("correct horse", &[1; 16], &p).unwrap());
        assert_ne!(*a, *derive("correct horse", &[2; 16], &p).unwrap());
        assert_ne!(*a, *derive("correct horsf", &[1; 16], &p).unwrap());
        assert_ne!(
            *a,
            *derive("correct horse", &[1; 16], &Argon2Params { t: 2, ..p }).unwrap()
        );
    }

    #[test]
    fn unicode_forms_derive_the_same_key() {
        let p = Argon2Params::insecure_for_tests();
        let nfc = "caf\u{e9} au lait"; // é as one code point
        let nfd = "cafe\u{301} au lait"; // e + combining acute
        assert_ne!(nfc, nfd);
        assert_eq!(
            *derive(nfc, &[3; 16], &p).unwrap(),
            *derive(nfd, &[3; 16], &p).unwrap()
        );
    }

    #[test]
    fn parameter_bounds() {
        assert!(Argon2Params::new(64 * 1024, 3, 1).is_ok());
        assert!(
            Argon2Params::new(1024, 3, 1).is_err(),
            "below the OWASP floor"
        );
        assert!(Argon2Params::new(64 * 1024, 1, 1).is_err());
        assert!(
            Argon2Params::from_file(u32::MAX, 3, 1).is_err(),
            "tampered file asks for too much memory"
        );
        assert!(Argon2Params::from_file(64, 0, 1).is_err());
        assert!(Argon2Params::from_file(64, 1, 0).is_err());
        assert!(Argon2Params::from_file(64, 1, 1).is_ok());
        assert_eq!(
            Argon2Params::recommended(),
            Argon2Params::new(65536, 3, 1).unwrap()
        );
    }

    #[test]
    fn passphrase_policy() {
        assert!(check_new_passphrase("short").is_err());
        assert!(check_new_passphrase("long enough").is_ok());
        assert!(check_new_passphrase(
            "\u{1F512}\u{1F512}\u{1F512}\u{1F512}\u{1F512}\u{1F512}\u{1F512}\u{1F512}"
        )
        .is_ok());
        assert!(check_new_passphrase("").is_err());
    }
}
