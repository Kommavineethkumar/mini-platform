//! First-party release review with optional private metadata journaling. This does not load trust,
//! discover an offer, or grant an app the ability to install. The caller supplies an independently trusted
//! root and the exact candidate and metadata it intends to review.

use std::collections::BTreeMap;

use mini_contract::{Manifest, MiniError};
use mini_store::Store;
use mini_trust::{
    artifact::{ArtifactError, ReleaseRequest},
    catalog::{CatalogCheckpoint, SignedFile, VerifiedCatalog},
    root::{RootError, TrustedRoot},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use time::OffsetDateTime;

use super::{parse_package, release_signature::inspect_parsed_package_content};

pub struct ReviewFiles<'a> {
    pub timestamp: SignedFile<'a>,
    pub catalog: SignedFile<'a>,
    pub package: &'a [u8],
}

#[derive(Debug, thiserror::Error)]
pub enum ReviewError {
    #[error(transparent)]
    Trust(#[from] RootError),
    #[error(transparent)]
    Artifact(#[from] ArtifactError),
    #[error(transparent)]
    Storage(#[from] MiniError),
    #[error("the configured release source or its private checkpoint is invalid")]
    InvalidJournal,
    #[error("the source root changed; do not reset its catalog history")]
    JournalRootChanged,
    #[error("the verified catalog changed while reviewing; recheck the latest metadata")]
    JournalChanged,
    #[error("an already verified app version has different bytes in the new catalog")]
    PackageVersionChanged,
    #[error("the verified release history is full; no catalog was committed")]
    JournalFull,
}

/// A point-in-time review, not an authorization to activate a package.
pub struct ReviewedRelease {
    manifest: Manifest,
    sha256: String,
    checkpoint: CatalogCheckpoint,
    expires_at: OffsetDateTime,
}

impl ReviewedRelease {
    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    pub fn sha256(&self) -> &str {
        &self.sha256
    }

    pub fn checkpoint(&self) -> &CatalogCheckpoint {
        &self.checkpoint
    }

    pub fn expires_at(&self) -> OffsetDateTime {
        self.expires_at
    }
}

/// Check both signatures, exact bytes, eligibility and the signed permission review together.
/// Rechecking a staged artifact requires the current authenticated metadata, not a prior result.
pub fn review_release(
    root: &TrustedRoot,
    files: ReviewFiles<'_>,
    request: &ReleaseRequest<'_>,
    now: OffsetDateTime,
    seed_index_version: u64,
    previous: Option<&CatalogCheckpoint>,
) -> Result<ReviewedRelease, ReviewError> {
    let catalog = root.verify_catalog(
        files.timestamp,
        files.catalog,
        now,
        seed_index_version,
        previous,
    )?;
    review_verified_package(root, &catalog, files.package, request, now)
}

const CATALOG_JOURNAL: &str = "core:first-party-catalog";
// Bound the private per-source record; never evict identities just to admit a new digest.
const MAX_REMEMBERED_RELEASES: usize = 4096;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct JournalRecord {
    schema: u8,
    root: [u8; 32],
    checkpoint: Value,
    #[serde(default)]
    known_packages: BTreeMap<String, String>,
}

struct LoadedJournal {
    raw: Option<Value>,
    checkpoint: Option<CatalogCheckpoint>,
    known_packages: BTreeMap<String, String>,
}

/// Journal for one configured source. An unexpected root never resets the source's previous floors.
/// The caller reconstructs its trusted root and verified chain independently on reopen.
pub struct CatalogJournal<'a> {
    store: &'a Store,
    source: &'a str,
}

impl<'a> CatalogJournal<'a> {
    pub fn new(store: &'a Store, source: &'a str) -> Result<Self, ReviewError> {
        if !(1..=128).contains(&source.len())
            || !source
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.'))
        {
            return Err(ReviewError::InvalidJournal);
        }
        Ok(Self { store, source })
    }

    /// Commit authenticated metadata before testing the package. Even if the package is blocked
    /// or malformed, the newly verified floor must survive a subsequent profile reopen.
    pub fn review(
        &self,
        root: &TrustedRoot,
        files: ReviewFiles<'_>,
        request: &ReleaseRequest<'_>,
        now: OffsetDateTime,
        seed_index_version: u64,
    ) -> Result<ReviewedRelease, ReviewError> {
        let loaded = self.load(root)?;
        let catalog = root.verify_catalog(
            files.timestamp,
            files.catalog,
            now,
            seed_index_version,
            loaded.checkpoint.as_ref(),
        )?;
        let mut known = loaded.known_packages;
        for (release, digest) in catalog.package_digests()? {
            match known.entry(release) {
                std::collections::btree_map::Entry::Occupied(prior) if prior.get() != &digest => {
                    return Err(ReviewError::PackageVersionChanged);
                }
                std::collections::btree_map::Entry::Vacant(slot) => {
                    slot.insert(digest);
                }
                _ => {}
            }
        }
        self.commit(loaded.raw.as_ref(), root, catalog.checkpoint(), known)?;
        review_verified_package(root, &catalog, files.package, request, now)
    }

    /// Rotate only from the exact recorded root, preserving the existing signed metadata floors.
    /// Neither root files nor keys are read from the journal. The caller must provide the signed chain again on reopen.
    pub fn rotate_root(
        &self,
        current: &TrustedRoot,
        chain: &[SignedFile<'_>],
        now: OffsetDateTime,
    ) -> Result<TrustedRoot, ReviewError> {
        if chain.is_empty() {
            return Err(ReviewError::InvalidJournal);
        }
        let loaded = self.load(current)?;
        let previous = loaded.checkpoint.ok_or(ReviewError::InvalidJournal)?;
        let new_root = current.rotate(chain, now, Some(&previous))?;
        let checkpoint = previous.with_clock_floor(new_root.verified_at());
        self.commit(
            loaded.raw.as_ref(),
            &new_root,
            &checkpoint,
            loaded.known_packages,
        )?;
        Ok(new_root)
    }

    fn load(&self, root: &TrustedRoot) -> Result<LoadedJournal, ReviewError> {
        let raw = self.store.kv_get(CATALOG_JOURNAL, self.source)?;
        let Some(value) = raw.as_ref() else {
            return Ok(LoadedJournal {
                raw,
                checkpoint: None,
                known_packages: BTreeMap::new(),
            });
        };
        let record: JournalRecord =
            serde_json::from_value(value.clone()).map_err(|_| ReviewError::InvalidJournal)?;
        if record.schema != 1 || record.known_packages.len() > MAX_REMEMBERED_RELEASES {
            return Err(ReviewError::InvalidJournal);
        }
        if record.root != root.fingerprint() {
            return Err(ReviewError::JournalRootChanged);
        }
        let checkpoint = CatalogCheckpoint::from_private_record(record.checkpoint)
            .map_err(|_| ReviewError::InvalidJournal)?;
        Ok(LoadedJournal {
            raw,
            checkpoint: Some(checkpoint),
            known_packages: record.known_packages,
        })
    }

    fn commit(
        &self,
        before: Option<&Value>,
        root: &TrustedRoot,
        checkpoint: &CatalogCheckpoint,
        known_packages: BTreeMap<String, String>,
    ) -> Result<(), ReviewError> {
        if known_packages.len() > MAX_REMEMBERED_RELEASES {
            return Err(ReviewError::JournalFull);
        }
        let next = serde_json::to_value(JournalRecord {
            schema: 1,
            root: root.fingerprint(),
            checkpoint: checkpoint.to_private_record(),
            known_packages,
        })
        .map_err(|_| ReviewError::InvalidJournal)?;
        if !self
            .store
            .kv_compare_exchange(CATALOG_JOURNAL, self.source, before, Some(&next))?
        {
            return Err(ReviewError::JournalChanged);
        }
        Ok(())
    }
}

fn review_verified_package(
    root: &TrustedRoot,
    catalog: &VerifiedCatalog<'_>,
    bytes: &[u8],
    request: &ReleaseRequest<'_>,
    now: OffsetDateTime,
) -> Result<ReviewedRelease, ReviewError> {
    let offer = catalog.release_offer(request, now)?;
    let checked = offer.check_bytes(bytes, now)?;

    // Parse the exact digest-checked bytes with the host's normal parser once. Inspect that parsed
    // archive for its independent content signature, not a second supplied manifest or archive.
    let mut content_and_hash = None;
    let manifest = checked.verify_manifest(now, |bytes| {
        let package = parse_package(bytes.to_vec())?;
        let content = inspect_parsed_package_content(&package)?;
        content_and_hash = Some((content, package.sha256));
        Ok(package.manifest)
    })?;
    let (content, sha256) = content_and_hash.ok_or(ArtifactError::InvalidArchive)?;
    root.verify_package_content(
        content.digest,
        content.detached.as_deref(),
        now,
        Some(catalog.checkpoint()),
    )?;
    Ok(ReviewedRelease {
        manifest,
        sha256,
        checkpoint: catalog.checkpoint().clone(),
        expires_at: catalog.expires_at(),
    })
}
