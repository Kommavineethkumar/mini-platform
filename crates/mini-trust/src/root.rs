//! Offline root policy for app-release metadata. Wire schema here covers roles and expiry, not transport.
//! A pinned digest must come from trusted configuration, never from the file, Portal or remote catalogue.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use ed25519_dalek::VerifyingKey;
use serde::{
    de::{self, MapAccess, Visitor},
    Deserialize, Deserializer,
};
use sha2::{Digest, Sha256};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::catalog::{
    CatalogCheckpoint, CatalogError, CatalogVerifier, SignedFile, VerifiedCatalog,
};
use crate::RoleKeys;

const MAX_ROOT_BYTES: usize = 64 * 1024;
const MAX_ROTATIONS: usize = 16;

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum RootError {
    #[error("root bytes do not match the pre-established pin")]
    PinnedRootMismatch,
    #[error("root document, keys or roles are invalid")]
    InvalidRoot,
    #[error("root does not have a quorum from the prior root")]
    OldRootSignature,
    #[error("root does not have a quorum from its own keys")]
    NewRootSignature,
    #[error("root version is not the immediate successor of the trusted root")]
    NonConsecutiveRoot,
    #[error("root expired; obtain a new bootstrap from a trusted Mini build")]
    RootExpired,
    #[error("too many root rotations for one refresh")]
    RootChainTooLong,
    #[error("package contents are not signed by the trusted catalog key")]
    PackageSignature,
    #[error(transparent)]
    Catalog(#[from] CatalogError),
}

#[derive(Clone)]
pub struct TrustedRoot {
    version: u64,
    fingerprint: [u8; 32],
    expires_at: OffsetDateTime,
    checked_at: OffsetDateTime,
    root: RoleKeys,
    catalog: RoleKeys,
    timestamp: RoleKeys,
}

impl TrustedRoot {
    /// Bootstrap from bytes pinned out of band, then verify the file's own root quorum.
    pub fn bootstrap(
        file: SignedFile<'_>,
        pin: [u8; 32],
        now: OffsetDateTime,
    ) -> Result<Self, RootError> {
        check_size(file.bytes)?;
        if <[u8; 32]>::from(Sha256::digest(file.bytes)) != pin {
            return Err(RootError::PinnedRootMismatch);
        }
        let root = parse(file.bytes, now)?;
        root.root
            .verify(file.bytes, file.signatures)
            .map_err(|_| RootError::NewRootSignature)?;
        root.fresh_at(now)?;
        Ok(root)
    }

    pub fn version(&self) -> u64 {
        self.version
    }

    /// Clock used by the successful bootstrap or rotation that produced this root.
    pub fn verified_at(&self) -> OffsetDateTime {
        self.checked_at
    }

    /// SHA-256 of the exact verified root bytes, for binding private state.
    pub fn fingerprint(&self) -> [u8; 32] {
        self.fingerprint
    }

    /// Verify a sequence without changing current trust unless the entire sequence passes. Each new root
    /// needs both the previous quorum and its own quorum. An expired root does not extend trust.
    pub fn rotate(
        &self,
        chain: &[SignedFile<'_>],
        now: OffsetDateTime,
        previous: Option<&CatalogCheckpoint>,
    ) -> Result<Self, RootError> {
        if chain.len() > MAX_ROTATIONS {
            return Err(RootError::RootChainTooLong);
        }
        let checked_at = self.clock_floor(now, previous);
        self.fresh_at(checked_at)?;
        let mut current = self.clone();
        current.checked_at = checked_at;
        for file in chain {
            check_size(file.bytes)?;
            current
                .root
                .verify(file.bytes, file.signatures)
                .map_err(|_| RootError::OldRootSignature)?;
            let next = parse(file.bytes, checked_at)?;
            if current.version.checked_add(1) != Some(next.version) {
                return Err(RootError::NonConsecutiveRoot);
            }
            next.root
                .verify(file.bytes, file.signatures)
                .map_err(|_| RootError::NewRootSignature)?;
            next.fresh_at(checked_at)?;
            current = next;
        }
        Ok(current)
    }

    /// Validate metadata using only the roles in this root. The result cannot outlive this root.
    pub fn verify_catalog<'a>(
        &self,
        timestamp: SignedFile<'_>,
        index: SignedFile<'a>,
        now: OffsetDateTime,
        seed_index_version: u64,
        previous: Option<&CatalogCheckpoint>,
    ) -> Result<VerifiedCatalog<'a>, RootError> {
        let checked_at = self.clock_floor(now, previous);
        self.fresh_at(checked_at)?;
        let mut catalog = CatalogVerifier::new(&self.timestamp, &self.catalog)?.verify(
            timestamp,
            index,
            checked_at,
            seed_index_version,
            previous,
        )?;
        catalog.limit_expiry(self.expires_at);
        Ok(catalog)
    }

    /// Confirm the embedded signature under this root's catalog role. The caller must also check
    /// the exact archive against the catalog and compare its parsed manifest before activation.
    pub fn verify_package_content(
        &self,
        digest: [u8; 32],
        detached: Option<&[u8]>,
        now: OffsetDateTime,
        previous: Option<&CatalogCheckpoint>,
    ) -> Result<(), RootError> {
        self.fresh_at(self.clock_floor(now, previous))?;
        let detached = detached.ok_or(RootError::PackageSignature)?;
        self.catalog
            .verify(&package_signature_payload(digest), detached)
            .map(|_| ())
            .map_err(|_| RootError::PackageSignature)
    }

    fn fresh_at(&self, checked_at: OffsetDateTime) -> Result<(), RootError> {
        if checked_at >= self.expires_at {
            Err(RootError::RootExpired)
        } else {
            Ok(())
        }
    }

    fn clock_floor(
        &self,
        now: OffsetDateTime,
        previous: Option<&CatalogCheckpoint>,
    ) -> OffsetDateTime {
        let now = now.max(self.checked_at);
        previous.map_or(now, |checkpoint| now.max(checkpoint.last_verified_at()))
    }
}

/// Domain-separated bytes signed by the catalog key inside a package's `signature.json`.
pub fn package_signature_payload(digest: [u8; 32]) -> Vec<u8> {
    let mut payload = b"mini.package-content/v1\0".to_vec();
    payload.extend_from_slice(&digest);
    payload
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RootDocument {
    schema: String,
    version: u64,
    expires: String,
    #[serde(deserialize_with = "unique_keys")]
    keys: BTreeMap<String, WireKey>,
    roles: WireRoles,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireKey {
    keytype: String,
    keyval: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireRoles {
    root: WireRole,
    catalog: WireRole,
    timestamp: WireRole,
    binary: Option<WireRole>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireRole {
    threshold: usize,
    keyids: Vec<String>,
}

fn unique_keys<'de, D: Deserializer<'de>>(value: D) -> Result<BTreeMap<String, WireKey>, D::Error> {
    struct Unique;
    impl<'de> Visitor<'de> for Unique {
        type Value = BTreeMap<String, WireKey>;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a map of distinct root key ids")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut keys = BTreeMap::new();
            while let Some((id, key)) = map.next_entry()? {
                if keys.insert(id, key).is_some() {
                    return Err(de::Error::custom("duplicate key id"));
                }
            }
            Ok(keys)
        }
    }
    value.deserialize_map(Unique)
}

fn check_size(bytes: &[u8]) -> Result<(), RootError> {
    if bytes.len() > MAX_ROOT_BYTES {
        Err(RootError::InvalidRoot)
    } else {
        Ok(())
    }
}

fn parse(bytes: &[u8], checked_at: OffsetDateTime) -> Result<TrustedRoot, RootError> {
    let wire: RootDocument = serde_json::from_slice(bytes).map_err(|_| RootError::InvalidRoot)?;
    if wire.schema != "mini.root/1"
        || wire.version == 0
        || wire.keys.len() > crate::MAX_KEYS
        || wire.roles.root.threshold != 2
        || wire.roles.root.keyids.len() != 3
    {
        return Err(RootError::InvalidRoot);
    }
    let expires_at =
        OffsetDateTime::parse(&wire.expires, &Rfc3339).map_err(|_| RootError::InvalidRoot)?;
    let mut keys = BTreeMap::new();
    let mut unique_bytes = BTreeSet::new();
    for (id, raw) in wire.keys {
        if raw.keytype != "ed25519"
            || raw.keyval.len() != 64
            || !raw
                .keyval
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        {
            return Err(RootError::InvalidRoot);
        }
        let mut bytes = [0; 32];
        hex::decode_to_slice(raw.keyval, &mut bytes).map_err(|_| RootError::InvalidRoot)?;
        if !unique_bytes.insert(bytes) {
            return Err(RootError::InvalidRoot);
        }
        keys.insert(
            id,
            VerifyingKey::from_bytes(&bytes).map_err(|_| RootError::InvalidRoot)?,
        );
    }
    // Each key is consumed once, preventing reuse between roles or aliases within a role.
    let mut role = |role: WireRole| -> Result<RoleKeys, RootError> {
        let selected = role
            .keyids
            .into_iter()
            .map(|id| {
                let key = keys.remove(&id).ok_or(RootError::InvalidRoot)?;
                Ok((id, key))
            })
            .collect::<Result<BTreeMap<_, _>, RootError>>()?;
        RoleKeys::new(role.threshold, selected).map_err(|_| RootError::InvalidRoot)
    };
    let root = role(wire.roles.root)?;
    // This schema uses the same single catalog key for the signed index and the package.
    if wire.roles.catalog.threshold != 1 || wire.roles.catalog.keyids.len() != 1 {
        return Err(RootError::InvalidRoot);
    }
    let catalog = role(wire.roles.catalog)?;
    let timestamp = role(wire.roles.timestamp)?;
    if let Some(binary) = wire.roles.binary {
        role(binary)?;
    }
    if !keys.is_empty() {
        return Err(RootError::InvalidRoot);
    }
    Ok(TrustedRoot {
        version: wire.version,
        fingerprint: Sha256::digest(bytes).into(),
        expires_at,
        checked_at,
        root,
        catalog,
        timestamp,
    })
}
