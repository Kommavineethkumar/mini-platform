//! Offline signature checks for Mini release metadata. No I/O or embedded trust roots.
//!
//! This authenticates exact bytes only. The caller must establish the role's public keys independently and
//! separately check schema, role, freshness, version floors, package identity and compatibility before use.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use ed25519_dalek::{Signature, VerifyingKey};
use serde::Deserialize;

pub mod artifact;

pub mod catalog;
pub mod package;
pub mod root;

const MAX_KEYS: usize = 64;
const MAX_SIGNATURE_LIST_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum VerifyError {
    #[error("role needs a feasible threshold and distinct canonical Ed25519 keys")]
    InvalidPolicy,
    #[error("detached signature list is malformed")]
    MalformedSignatures,
    #[error("not enough signatures verified under the configured role keys")]
    ThresholdNotMet,
}

/// Keys for one role, supplied by a separately trusted policy, never learned from the document being verified.
#[derive(Clone)]
pub struct RoleKeys {
    threshold: usize,
    keys: BTreeMap<String, VerifyingKey>,
}

/// A borrow of the exact authenticated bytes. This does not indicate freshness or authorize installation.
pub struct AuthenticatedBytes<'a>(&'a [u8]);

impl<'a> AuthenticatedBytes<'a> {
    pub fn as_bytes(&self) -> &'a [u8] {
        self.0
    }
}

impl fmt::Debug for AuthenticatedBytes<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthenticatedBytes")
            .field("len", &self.0.len())
            .finish()
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DetachedSignature<'a> {
    keyid: &'a str,
    sig: &'a str,
}

fn valid_keyid(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// Key ids are plain and each key is a distinct, canonical, strong Ed25519 key. At most [`MAX_KEYS`].
pub(crate) fn check_keys(keys: &BTreeMap<String, VerifyingKey>) -> Result<(), VerifyError> {
    if keys.len() > MAX_KEYS {
        return Err(VerifyError::InvalidPolicy);
    }
    let mut distinct = BTreeSet::new();
    for (id, key) in keys {
        let point = key.to_edwards();
        if !valid_keyid(id)
            || key.is_weak()
            || !point.is_torsion_free()
            || point.compress().to_bytes() != key.to_bytes()
            || !distinct.insert(key.to_bytes())
        {
            return Err(VerifyError::InvalidPolicy);
        }
    }
    Ok(())
}

/// A detached JSON list of `{keyid, sig}` records, in the order written. Signatures are 64 bytes in lowercase hex.
/// A repeated key id, an unknown field or anything else out of form is malformed.
pub(crate) fn parse_detached(detached: &[u8]) -> Result<Vec<(&str, Signature)>, VerifyError> {
    if detached.len() > MAX_SIGNATURE_LIST_BYTES {
        return Err(VerifyError::MalformedSignatures);
    }
    let items: Vec<DetachedSignature<'_>> =
        serde_json::from_slice(detached).map_err(|_| VerifyError::MalformedSignatures)?;
    if items.len() > MAX_KEYS {
        return Err(VerifyError::MalformedSignatures);
    }
    let mut seen = BTreeSet::new();
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        if !valid_keyid(item.keyid)
            || !seen.insert(item.keyid)
            || item.sig.len() != 128
            || !item
                .sig
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        {
            return Err(VerifyError::MalformedSignatures);
        }
        let mut bytes = [0; 64];
        hex::decode_to_slice(item.sig, &mut bytes)
            .map_err(|_| VerifyError::MalformedSignatures)?;
        out.push((item.keyid, Signature::from_bytes(&bytes)));
    }
    Ok(out)
}

impl RoleKeys {
    pub fn new(
        threshold: usize,
        keys: BTreeMap<String, VerifyingKey>,
    ) -> Result<Self, VerifyError> {
        if threshold == 0 || threshold > keys.len() {
            return Err(VerifyError::InvalidPolicy);
        }
        check_keys(&keys)?;
        Ok(Self { threshold, keys })
    }

    /// Verify a detached JSON list of `{keyid, sig}` records. Signatures are 64 bytes in lowercase hex.
    /// Unconfigured keys do not count. Repeated key ids are malformed, even after a quorum is reached.
    pub fn verify<'a>(
        &self,
        document: &'a [u8],
        detached: &[u8],
    ) -> Result<AuthenticatedBytes<'a>, VerifyError> {
        let mut verified = 0;
        for (keyid, sig) in parse_detached(detached)? {
            if let Some(key) = self.keys.get(keyid) {
                if key.verify_strict(document, &sig).is_ok() {
                    verified += 1;
                }
            }
        }
        if verified < self.threshold {
            return Err(VerifyError::ThresholdNotMet);
        }
        Ok(AuthenticatedBytes(document))
    }
}
