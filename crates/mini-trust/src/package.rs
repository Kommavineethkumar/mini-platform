//! A package's own signature (`signature.json`) against the publisher keys a Mini was given.
//!
//! The keys come from the caller's trusted configuration, as [`crate::RoleKeys`] do: never from the package, a catalog
//! entry or a Portal. A key id names exactly one key. The signed bytes are [`crate::root::package_signature_payload`]
//! of the package's content digest, the same bytes [`crate::root::TrustedRoot::verify_package_content`] checks.
//!
//! A signature by a key this Mini was not given cannot be checked at all, so it says nothing about who made the
//! package or whether it was changed: the caller must present it as unknown, never as verified.
//!
//! A signature that does verify says one thing: a key this Mini was given signed these bytes. It says nothing about the
//! publisher the package's manifest names, which is whatever the package wrote. A key can therefore be given together
//! with the publisher id it belongs to ([`PublisherKeys::with_publishers`]); [`PublisherKeys::binding`] then tells the
//! caller whether the manifest's publisher is the key's, another one (a borrowed name: refuse it), or not checkable
//! (the key is tied to no publisher: the caller must not present the publisher name as checked).

use std::collections::BTreeMap;

use ed25519_dalek::VerifyingKey;

use crate::root::package_signature_payload;
use crate::{check_keys, parse_detached, VerifyError};

/// The publisher keys a Mini was given, by key id. May be empty: then every signature is from an unknown publisher.
#[derive(Clone, Default)]
pub struct PublisherKeys {
    keys: BTreeMap<String, VerifyingKey>,
    /// The publisher id (a manifest's `publisher.id`) each key belongs to, for the keys that were given with one.
    publishers: BTreeMap<String, String>,
}

/// What a verified key says about the publisher id a manifest names.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PublisherBinding {
    /// The key belongs to exactly this publisher.
    Bound,
    /// The key was given without a publisher: the name in the manifest was not checked against anything.
    Unbound,
    /// The key belongs to this other publisher: the manifest names someone the key is not.
    Other(String),
}

/// A publisher id as a manifest writes it: 1 to 128 of letters, digits, `.`, `-` and `_`.
fn valid_publisher_id(id: &str) -> bool {
    (1..=128).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_'))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PackageSignature {
    /// The package has no `signature.json`.
    Unsigned,
    /// Every signature under a known key id verified, and there was at least one. `key_id` is the first in the list.
    Publisher { key_id: String },
    /// Signed, but by no key this Mini was given. Nothing was verified.
    UnknownPublisher,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum PackageSignatureError {
    #[error("the package signature file is not a signature list")]
    Malformed,
    #[error("a signature under a known key id does not match the package contents")]
    Mismatch,
}

impl PublisherKeys {
    pub fn new(keys: BTreeMap<String, VerifyingKey>) -> Result<Self, VerifyError> {
        Self::with_publishers(keys, BTreeMap::new())
    }

    /// Keys, and for some or all of them the publisher id each belongs to (by key id). A publisher for a key id that
    /// is not among the keys, or a publisher id that is not a plain id, voids the configuration.
    pub fn with_publishers(keys: BTreeMap<String, VerifyingKey>, publishers: BTreeMap<String, String>) -> Result<Self, VerifyError> {
        check_keys(&keys)?;
        if publishers.iter().any(|(key_id, publisher)| !keys.contains_key(key_id) || !valid_publisher_id(publisher)) {
            return Err(VerifyError::InvalidPolicy);
        }
        Ok(Self { keys, publishers })
    }

    pub fn none() -> Self {
        Self::default()
    }

    pub fn is_empty(&self) -> bool {
        self.keys.is_empty()
    }

    pub fn knows(&self, key_id: &str) -> bool {
        self.keys.contains_key(key_id)
    }

    /// The publisher id this key was given with, if any.
    pub fn publisher_of(&self, key_id: &str) -> Option<&str> {
        self.publishers.get(key_id).map(String::as_str)
    }

    /// What the key `key_id` (one whose signature verified) says about a manifest that names `publisher_id`.
    pub fn binding(&self, key_id: &str, publisher_id: &str) -> PublisherBinding {
        match self.publisher_of(key_id) {
            Some(own) if own == publisher_id => PublisherBinding::Bound,
            Some(own) => PublisherBinding::Other(own.to_owned()),
            None => PublisherBinding::Unbound,
        }
    }

    /// Judge `detached` (the bytes of `signature.json`, if the package has one) for a package with this content digest.
    /// A signature under a known key id that does not verify is an error even beside one that does: a publisher's key id
    /// on bytes the publisher did not sign means the package was changed or the id was borrowed.
    pub fn check(&self, digest: [u8; 32], detached: Option<&[u8]>) -> Result<PackageSignature, PackageSignatureError> {
        let Some(detached) = detached else {
            return Ok(PackageSignature::Unsigned);
        };
        let items = parse_detached(detached).map_err(|_| PackageSignatureError::Malformed)?;
        if items.is_empty() {
            return Err(PackageSignatureError::Malformed);
        }
        let payload = package_signature_payload(digest);
        let mut publisher = None;
        for (key_id, sig) in items {
            if let Some(key) = self.keys.get(key_id) {
                if key.verify_strict(&payload, &sig).is_err() {
                    return Err(PackageSignatureError::Mismatch);
                }
                publisher.get_or_insert_with(|| key_id.to_owned());
            }
        }
        Ok(match publisher {
            Some(key_id) => PackageSignature::Publisher { key_id },
            None => PackageSignature::UnknownPublisher,
        })
    }
}
