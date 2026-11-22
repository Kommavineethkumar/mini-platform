//! What an operator sees after a signed catalog bundle was checked (docs/design/app-distribution.md § 3.7).
//!
//! One [`ImportResult`] per bundle, whether or not it was accepted. It carries the outcome, a sentence that says why,
//! and where the packages came from, so the Portal can later answer "why is this app unavailable?".

use serde::{Deserialize, Serialize};

/// The decision for one bundle. Only [`Outcome::Valid`] lets anything into the catalog.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Valid,
    /// The manifest is not signed by the trusted key, or the signature is not well formed.
    BrokenSignature,
    /// The signed manifest could not be read as a bundle manifest.
    Malformed,
    /// The bundle, or a package in it, needs a newer Mini host than this portal's.
    UnsupportedHost,
    /// The manifest lists a package whose bytes were not in the bundle.
    MissingPackage,
    /// A package's bytes do not match the hash the signed manifest names.
    PackageDigestMismatch,
    /// An (app, version) already imported arrives with different bytes.
    VersionConflict,
    /// `expires` has passed. Never accepted by skipping the check; the bundle must be re-exported and re-signed.
    Expired,
    /// A bundle with the same or a higher `bundleVersion` was already imported.
    Superseded,
}

impl Outcome {
    pub fn accepted(self) -> bool {
        self == Outcome::Valid
    }
}

/// Where a package came from: the bundle and the key that vouched for it. Shown next to the app in the catalog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageOrigin {
    /// Free text the exporting machine put in the manifest, e.g. "mini-apps export 2026-11-20". Not trusted for decisions.
    pub source: String,
    /// SHA-256 of the signer's public key, hex. Empty only when the manifest could not be read.
    pub signer: String,
    /// SHA-256 of the exact manifest bytes, hex. Names the bundle.
    pub bundle_sha256: String,
}

/// One `appId@version` the bundle carries.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageRef {
    pub app_id: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub outcome: Outcome,
    /// A sentence for the operator. Names the package or the dates involved.
    pub reason: String,
    pub origin: PackageOrigin,
    /// The manifest's `bundleVersion`, when it could be read.
    pub bundle_version: Option<u64>,
    /// Packages the bundle lists, when it could be read. Present for refusals too, so the operator sees what was refused.
    pub packages: Vec<PackageRef>,
    /// The clock the decision used, unix ms. Never earlier than the last verified time.
    pub checked_at: i64,
}

impl ImportResult {
    pub fn accepted(&self) -> bool {
        self.outcome.accepted()
    }
}
