//! Offline checks for a timestamp and its exact index. The caller supplies roles from a separately trusted root.
//! This validates the metadata envelope, not the app entries or a package. It does not fetch, persist or install.

use std::collections::BTreeMap;

use serde::{de::IgnoredAny, Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::RoleKeys;

const MAX_TIMESTAMP_BYTES: usize = 4096;
const MAX_INDEX_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum CatalogError {
    #[error("timestamp and catalog roles must not share signing keys")]
    OverlappingRoles,
    #[error("timestamp signature did not verify")]
    TimestampSignature,
    #[error("index signature did not verify")]
    IndexSignature,
    #[error("timestamp metadata is invalid")]
    InvalidTimestamp,
    #[error("index metadata is invalid")]
    InvalidIndex,
    #[error("timestamp metadata has expired")]
    TimestampExpired,
    #[error("index metadata has expired")]
    IndexExpired,
    #[error("index does not match the authenticated timestamp")]
    IndexBinding,
    #[error("metadata version is older than the verified floor")]
    Superseded,
    #[error("metadata bytes changed without a version change")]
    VersionChanged,
    #[error("the private catalog checkpoint is invalid")]
    InvalidCheckpoint,
}

pub struct SignedFile<'a> {
    pub bytes: &'a [u8],
    pub signatures: &'a [u8],
}

pub struct CatalogVerifier<'keys> {
    timestamp: &'keys RoleKeys,
    catalog: &'keys RoleKeys,
}

/// Both version floors move together, only after the full pair verifies.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CatalogCheckpoint {
    timestamp: MetadataRevision,
    index: MetadataRevision,
    last_verified_at: OffsetDateTime,
}

impl CatalogCheckpoint {
    pub fn versions(&self) -> (u64, u64) {
        (self.timestamp.version, self.index.version)
    }

    /// Advance the expiry clock after a successful trust rotation, without changing either metadata floor.
    pub fn with_clock_floor(mut self, verified_at: OffsetDateTime) -> Self {
        self.last_verified_at = self.last_verified_at.max(verified_at);
        self
    }

    /// Store only in the host's private, source-scoped state; these floors are not signed metadata.
    pub fn to_private_record(&self) -> Value {
        serde_json::json!({
            "schema": 1,
            "timestamp": self.timestamp,
            "index": self.index,
            "verifiedSeconds": self.last_verified_at.unix_timestamp(),
            "verifiedSubsec": self.last_verified_at.nanosecond()
        })
    }

    /// Restore previously committed local floors. Never use this for a network response.
    pub fn from_private_record(value: Value) -> Result<Self, CatalogError> {
        let wire: CheckpointRecord =
            serde_json::from_value(value).map_err(|_| CatalogError::InvalidCheckpoint)?;
        if wire.schema != 1 || wire.timestamp.version == 0 || wire.index.version == 0 {
            return Err(CatalogError::InvalidCheckpoint);
        }
        let last_verified_at = OffsetDateTime::from_unix_timestamp(wire.verified_seconds)
            .and_then(|date| date.replace_nanosecond(wire.verified_subsec))
            .map_err(|_| CatalogError::InvalidCheckpoint)?;
        Ok(Self {
            timestamp: wire.timestamp,
            index: wire.index,
            last_verified_at,
        })
    }

    pub(super) fn last_verified_at(&self) -> OffsetDateTime {
        self.last_verified_at
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CheckpointRecord {
    schema: u8,
    timestamp: MetadataRevision,
    index: MetadataRevision,
    verified_seconds: i64,
    verified_subsec: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct MetadataRevision {
    version: u64,
    digest: [u8; 32],
}

pub struct VerifiedCatalog<'a> {
    index: &'a [u8],
    checkpoint: CatalogCheckpoint,
    expires_at: OffsetDateTime,
}

impl<'a> VerifiedCatalog<'a> {
    /// Only the metadata envelope is validated; app entries and package bytes still require verification.
    pub fn index_bytes(&self) -> &'a [u8] {
        self.index
    }

    pub fn checkpoint(&self) -> &CatalogCheckpoint {
        &self.checkpoint
    }

    pub fn expires_at(&self) -> OffsetDateTime {
        self.expires_at
    }

    pub(super) fn limit_expiry(&mut self, root_expiry: OffsetDateTime) {
        self.expires_at = self.expires_at.min(root_expiry);
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Timestamp<'a> {
    schema: &'a str,
    version: u64,
    expires: &'a str,
    #[serde(borrow)]
    index: IndexReference<'a>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IndexReference<'a> {
    version: u64,
    sha256: &'a str,
    size: usize,
    url: &'a str,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Index<'a> {
    schema: &'a str,
    version: u64,
    generated: &'a str,
    expires: &'a str,
    #[serde(rename = "apps")]
    _apps: BTreeMap<String, IgnoredAny>,
    #[serde(default, rename = "packs")]
    _packs: BTreeMap<String, IgnoredAny>,
}

impl<'keys> CatalogVerifier<'keys> {
    pub fn new(timestamp: &'keys RoleKeys, catalog: &'keys RoleKeys) -> Result<Self, CatalogError> {
        if timestamp
            .keys
            .values()
            .any(|key| catalog.keys.values().any(|other| key == other))
        {
            return Err(CatalogError::OverlappingRoles);
        }
        Ok(Self { timestamp, catalog })
    }

    /// Verify an offline bytes pair. Carry `previous` from the last verified pair for this same source,
    /// and use the bundled index version as the seed floor when the source has never been checked.
    pub fn verify<'a>(
        &self,
        timestamp: SignedFile<'_>,
        index: SignedFile<'a>,
        now: OffsetDateTime,
        seed_index_version: u64,
        previous: Option<&CatalogCheckpoint>,
    ) -> Result<VerifiedCatalog<'a>, CatalogError> {
        let checked_at = previous.map_or(now, |old| now.max(old.last_verified_at));
        if timestamp.bytes.len() > MAX_TIMESTAMP_BYTES {
            return Err(CatalogError::InvalidTimestamp);
        }
        let timestamp_bytes = self
            .timestamp
            .verify(timestamp.bytes, timestamp.signatures)
            .map_err(|_| CatalogError::TimestampSignature)?;
        let timestamp: Timestamp<'_> = serde_json::from_slice(timestamp_bytes.as_bytes())
            .map_err(|_| CatalogError::InvalidTimestamp)?;
        let timestamp_expiry =
            date(timestamp.expires).map_err(|_| CatalogError::InvalidTimestamp)?;
        if timestamp.schema != "mini.timestamp/1"
            || timestamp.version == 0
            || timestamp.index.version == 0
            || !(1..=MAX_INDEX_BYTES).contains(&timestamp.index.size)
            || timestamp.index.url != format!("index.{}.json", timestamp.index.version)
            || !lowercase_digest(timestamp.index.sha256)
        {
            return Err(CatalogError::InvalidTimestamp);
        }
        if checked_at >= timestamp_expiry {
            return Err(CatalogError::TimestampExpired);
        }
        if timestamp.index.version < seed_index_version {
            return Err(CatalogError::Superseded);
        }
        let trusted_timestamp = MetadataRevision {
            version: timestamp.version,
            digest: digest(timestamp_bytes.as_bytes()),
        };
        check_floor(&trusted_timestamp, previous.map(|old| &old.timestamp))?;
        if index.bytes.len() != timestamp.index.size {
            return Err(CatalogError::IndexBinding);
        }
        let index_digest = digest(index.bytes);
        if hex::encode(index_digest) != timestamp.index.sha256 {
            return Err(CatalogError::IndexBinding);
        }
        let index_bytes = self
            .catalog
            .verify(index.bytes, index.signatures)
            .map_err(|_| CatalogError::IndexSignature)?;
        let index: Index<'_> = serde_json::from_slice(index_bytes.as_bytes())
            .map_err(|_| CatalogError::InvalidIndex)?;
        let index_expiry = date(index.expires).map_err(|_| CatalogError::InvalidIndex)?;
        if index.schema != "mini.catalog/1"
            || date(index.generated).map_err(|_| CatalogError::InvalidIndex)? >= index_expiry
        {
            return Err(CatalogError::InvalidIndex);
        }
        if index.version != timestamp.index.version {
            return Err(CatalogError::IndexBinding);
        }
        if checked_at >= index_expiry {
            return Err(CatalogError::IndexExpired);
        }
        let trusted_index = MetadataRevision {
            version: index.version,
            digest: index_digest,
        };
        check_floor(&trusted_index, previous.map(|old| &old.index))?;
        Ok(VerifiedCatalog {
            index: index_bytes.as_bytes(),
            checkpoint: CatalogCheckpoint {
                timestamp: trusted_timestamp,
                index: trusted_index,
                last_verified_at: checked_at,
            },
            expires_at: timestamp_expiry.min(index_expiry),
        })
    }
}

fn lowercase_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
fn date(value: &str) -> Result<OffsetDateTime, time::error::Parse> {
    OffsetDateTime::parse(value, &Rfc3339)
}
fn digest(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}
fn check_floor(
    current: &MetadataRevision,
    prior: Option<&MetadataRevision>,
) -> Result<(), CatalogError> {
    if let Some(prior) = prior {
        if current.version < prior.version {
            return Err(CatalogError::Superseded);
        }
        if current.version == prior.version && current.digest != prior.digest {
            return Err(CatalogError::VersionChanged);
        }
    }
    Ok(())
}
