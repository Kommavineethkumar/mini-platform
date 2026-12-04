//! Verifying a signed catalog bundle for a Portal with no route to the public catalog
//! (docs/design/app-distribution.md § 3.7 "Air-gapped bundle", threats in § 3.4).
//!
//! A bundle is a signed manifest plus the package bytes it names. [`verify_bundle`] is the single path a bundle must
//! pass before any of it may be imported, and it never errors: every refusal is an [`ImportResult`].
//!
//! Trust rules, taken from the design doc rather than invented here:
//!
//! * The detached Ed25519 signature covers the exact manifest bytes (no canonical JSON); nothing in the manifest is
//!   believed before it verifies.
//! * Versions never go backwards: a bundle at or below the highest `bundleVersion` already imported is refused
//!   (§ 3.4 "Rollback").
//! * `expires` is checked against the clock; an expired bundle means "cannot verify freshness" and is refused (§ 3.4
//!   "Freeze"). The clock is floored at the last verified time, so setting it back cannot revive a bundle (§ 3.4
//!   "Clock set back").
//! * Every package's bytes must match the hash and size the signed manifest names (§ 3.4 "Mix-and-match").
//! * A package whose `minHost` is above this host is refused.
//!
//! Phase 1 stops here: nothing reads a folder, writes the catalog, or touches the network.

pub mod import;
mod result;
#[cfg(test)]
mod tests;

pub use result::{ImportResult, Outcome, PackageOrigin, PackageRef};

use ed25519_dalek::{Signature, VerifyingKey};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

/// The signed document. Field names are camelCase on the wire, like the rest of the catalog formats.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleManifest {
    /// Strictly increasing per exporting source; the superseded check compares it.
    pub bundle_version: u64,
    /// Unix ms. The bundle is refused at or after this instant.
    pub expires: i64,
    /// Where the exporter says this came from. Display only.
    #[serde(default)]
    pub source: String,
    /// Lowest Mini host that may import the bundle at all.
    pub min_host: String,
    pub packages: Vec<BundlePackage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundlePackage {
    pub app_id: String,
    pub version: String,
    /// Lowest Mini host this package runs on.
    pub min_host: String,
    /// SHA-256 of the package bytes, lowercase hex.
    pub sha256: String,
    pub size: u64,
}

/// What the portal already knows when a bundle arrives.
#[derive(Debug, Clone, Default)]
pub struct ImportState {
    /// Highest `bundleVersion` ever imported from this source, if any.
    pub highest_imported: Option<u64>,
    /// Latest time a bundle was verified, unix ms. Floors the clock for expiry.
    pub last_verified_at: Option<i64>,
    /// `(appId, version)` to the sha256 already imported for it. A version is immutable (§ 3.4 "Same version, different bytes").
    pub known: BTreeMap<(String, String), String>,
}

impl ImportState {
    fn checked_at(&self, now: i64) -> i64 {
        self.last_verified_at.map_or(now, |t| t.max(now))
    }

    fn refusal(&self, manifest: &BundleManifest, checked_at: i64) -> Option<(Outcome, String)> {
        if checked_at >= manifest.expires {
            let reason = format!("expired at {} (checked at {checked_at}); export and sign a fresh bundle", manifest.expires);
            return Some((Outcome::Expired, reason));
        }

        if let Some(highest) = self.highest_imported {
            if manifest.bundle_version <= highest {
                let reason = format!("bundle version {} is not newer than version {highest}, which is already imported", manifest.bundle_version);
                return Some((Outcome::Superseded, reason));
            }
        }

        for p in &manifest.packages {
            if let Some(have) = self.known.get(&(p.app_id.clone(), p.version.clone())) {
                if have != &p.sha256 {
                    let reason = format!("{}@{} was imported with different bytes; a version is immutable, so publish a new version", p.app_id, p.version);
                    return Some((Outcome::VersionConflict, reason));
                }
            }
        }
        None
    }
}

/// The bundle as it arrived: the manifest bytes exactly as signed, the detached signature, and package bytes keyed by
/// the sha256 the manifest names.
pub struct BundleInput<'a> {
    pub manifest: &'a [u8],
    pub signature: &'a [u8],
    pub packages: &'a BTreeMap<String, Vec<u8>>,
}

/// This portal's side of the decision.
pub struct Trust<'a> {
    pub key: &'a VerifyingKey,
    pub host_version: &'a Version,
    /// Unix ms from the portal's clock.
    pub now: i64,
    pub state: ImportState,
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// Decide whether a bundle may be imported. Checks run in a fixed order and the first failure wins; the order puts
/// authenticity first so no refusal reason leaks from an unsigned manifest.
pub fn verify_bundle(input: &BundleInput, trust: &Trust) -> ImportResult {
    let checked_at = trust.state.checked_at(trust.now);
    let mut origin = PackageOrigin {
        source: String::new(),
        signer: sha256_hex(trust.key.as_bytes()),
        bundle_sha256: sha256_hex(input.manifest),
    };
    let refuse = |outcome: Outcome, reason: String, origin: &PackageOrigin, m: Option<&BundleManifest>| ImportResult {
        outcome,
        reason,
        origin: origin.clone(),
        bundle_version: m.map(|m| m.bundle_version),
        packages: m.map(package_refs).unwrap_or_default(),
        checked_at,
    };

    let signature = match Signature::from_slice(input.signature) {
        Ok(s) => s,
        Err(_) => return refuse(Outcome::BrokenSignature, "the signature is not a valid Ed25519 signature".into(), &origin, None),
    };
    if trust.key.verify_strict(input.manifest, &signature).is_err() {
        return refuse(Outcome::BrokenSignature, "the manifest is not signed by this portal's trusted key".into(), &origin, None);
    }

    let manifest: BundleManifest = match serde_json::from_slice(input.manifest) {
        Ok(m) => m,
        Err(e) => return refuse(Outcome::Malformed, format!("the signed manifest cannot be read: {e}"), &origin, None),
    };
    origin.source = manifest.source.clone();
    let m = Some(&manifest);

    match host_support(&manifest, trust.host_version) {
        Ok(()) => {}
        Err(reason) => return refuse(Outcome::UnsupportedHost, reason, &origin, m),
    }

    if let Some((outcome, reason)) = trust.state.refusal(&manifest, checked_at) {
        return refuse(outcome, reason, &origin, m);
    }

    for p in &manifest.packages {
        let Some(bytes) = input.packages.get(&p.sha256) else {
            return refuse(Outcome::MissingPackage, format!("{}@{} is listed but its package is not in the bundle", p.app_id, p.version), &origin, m);
        };
        if bytes.len() as u64 != p.size || sha256_hex(bytes) != p.sha256 {
            let reason = format!("{}@{} does not match the hash and size the signed manifest names", p.app_id, p.version);
            return refuse(Outcome::PackageDigestMismatch, reason, &origin, m);
        }
    }

    refuse(Outcome::Valid, format!("{} package(s) verified", manifest.packages.len()), &origin, m)
}

fn package_refs(m: &BundleManifest) -> Vec<PackageRef> {
    m.packages.iter().map(|p| PackageRef { app_id: p.app_id.clone(), version: p.version.clone() }).collect()
}

/// `Ok` when this host may import the bundle and every package in it. An unreadable version is a refusal, not a pass.
fn host_support(m: &BundleManifest, host: &Version) -> Result<(), String> {
    let needs = |what: String, min: &str| match Version::parse(min) {
        Ok(v) if &v <= host => Ok(()),
        Ok(v) => Err(format!("{what} needs Mini {v}; this portal is {host}")),
        Err(_) => Err(format!("{what} names minHost {min:?}, which is not a version")),
    };
    needs("the bundle".into(), &m.min_host)?;
    for p in &m.packages {
        needs(format!("{}@{}", p.app_id, p.version), &p.min_host)?;
    }
    Ok(())
}
