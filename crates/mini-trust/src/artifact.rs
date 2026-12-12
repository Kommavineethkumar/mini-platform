//! Bind an explicit first-party release request to the exact catalog entry and package bytes.
//! The host supplies its existing archive parser for the manifest comparison. This does not verify a
//! package-level signature, grant permissions, or authorize installation.

use std::{collections::BTreeMap, fmt};

use mini_contract::{AppKind, CapabilityRequest, Manifest, MiniResult};
use semver::{Version, VersionReq};
use serde::{
    de::{self, MapAccess, Visitor},
    Deserialize, Deserializer,
};
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use time::OffsetDateTime;

use crate::catalog::VerifiedCatalog;

const MAX_PACKAGE_BYTES: usize = 50 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ArtifactError {
    #[error("the verified release metadata has expired")]
    Expired,
    #[error("this exact app version is not in the verified catalog")]
    NotListed,
    #[error("the catalog entry is malformed or ambiguous")]
    InvalidEntry,
    #[error("the release is not eligible for this host, channel or rollout")]
    Ineligible,
    #[error("package bytes do not match the signed digest and size")]
    BytesMismatch,
    #[error("the host could not read the exact archive manifest")]
    InvalidArchive,
    #[error("archive manifest does not match the signed release identity, range or permissions")]
    ManifestMismatch,
}

/// Inputs supplied by the host's own policy, not by the catalog. No implicit version or channel fallback.
pub struct ReleaseRequest<'a> {
    pub app_id: &'a str,
    pub version: Version,
    pub installed: Option<Version>,
    pub host: Version,
    pub host_api: Version,
    pub channel: &'a str,
    pub bucket: u32,
}

pub struct ReleaseOffer {
    app_id: String,
    version: Version,
    publisher: String,
    kind: AppKind,
    min_host: Version,
    max_host: Option<Version>,
    permissions: Vec<CapabilityRequest>,
    path: String,
    hash: [u8; 32],
    size: usize,
    checked_at: OffsetDateTime,
    expires_at: OffsetDateTime,
}

pub struct CheckedArchive<'offer, 'bytes> {
    offer: &'offer ReleaseOffer,
    bytes: &'bytes [u8],
}

impl<'offer, 'bytes> CheckedArchive<'offer, 'bytes> {
    pub fn as_bytes(&self) -> &'bytes [u8] {
        self.bytes
    }

    pub fn offer(&self) -> &'offer ReleaseOffer {
        self.offer
    }

    /// Reuse the trusted host package parser on these exact authenticated bytes, never a separately
    /// supplied manifest. Matching the signed review does not confer any capability grant.
    pub fn verify_manifest(
        &self,
        now: OffsetDateTime,
        parse: impl FnOnce(&[u8]) -> MiniResult<Manifest>,
    ) -> Result<Manifest, ArtifactError> {
        self.offer.require_fresh(now)?;
        let manifest = parse(self.bytes).map_err(|_| ArtifactError::InvalidArchive)?;
        manifest
            .validate()
            .map_err(|_| ArtifactError::InvalidArchive)?;
        let (min_host, max_host) = manifest
            .host_range()
            .map_err(|_| ArtifactError::InvalidArchive)?;
        if manifest.id != self.offer.app_id
            || manifest.version != self.offer.version.to_string()
            || manifest.publisher.id != self.offer.publisher
            || manifest.effective_kind() != self.offer.kind
            || min_host.as_ref() != Some(&self.offer.min_host)
            || max_host != self.offer.max_host
            || manifest.capabilities != self.offer.permissions
        {
            return Err(ArtifactError::ManifestMismatch);
        }
        Ok(manifest)
    }
}

impl ReleaseOffer {
    pub fn app_id(&self) -> &str {
        &self.app_id
    }

    pub fn version(&self) -> &Version {
        &self.version
    }

    /// A canonical relative path, not a URL or permission to download.
    pub fn relative_path(&self) -> &str {
        &self.path
    }

    pub fn check_bytes<'offer, 'bytes>(
        &'offer self,
        bytes: &'bytes [u8],
        now: OffsetDateTime,
    ) -> Result<CheckedArchive<'offer, 'bytes>, ArtifactError> {
        self.require_fresh(now)?;
        if bytes.len() != self.size || <[u8; 32]>::from(Sha256::digest(bytes)) != self.hash {
            return Err(ArtifactError::BytesMismatch);
        }
        Ok(CheckedArchive { offer: self, bytes })
    }

    fn require_fresh(&self, now: OffsetDateTime) -> Result<(), ArtifactError> {
        if now.max(self.checked_at) >= self.expires_at {
            Err(ArtifactError::Expired)
        } else {
            Ok(())
        }
    }
}

impl VerifiedCatalog<'_> {
    /// Return every signed first-party version's digest, including withdrawn versions. A durable
    /// host can retain these across catalog refreshes so later metadata cannot mutate a version.
    pub fn package_digests(&self) -> Result<BTreeMap<String, String>, ArtifactError> {
        let index: PackageIndex<'_> =
            serde_json::from_slice(self.index_bytes()).map_err(|_| ArtifactError::InvalidEntry)?;
        let mut digests = BTreeMap::new();
        for (id, raw) in index.apps {
            if !first_party_id(&id) {
                return Err(ArtifactError::InvalidEntry);
            }
            let app: App =
                serde_json::from_str(raw.get()).map_err(|_| ArtifactError::InvalidEntry)?;
            for row in app.versions {
                let version = version(&row.version)?;
                if !version.build.is_empty()
                    || !valid_digest(&row.sha256)
                    || digests
                        .insert(format!("{id}@{version}"), row.sha256)
                        .is_some()
                {
                    return Err(ArtifactError::InvalidEntry);
                }
            }
        }
        Ok(digests)
    }

    pub fn release_offer(
        &self,
        request: &ReleaseRequest<'_>,
        now: OffsetDateTime,
    ) -> Result<ReleaseOffer, ArtifactError> {
        let checked_at = now.max(self.checkpoint().last_verified_at());
        let expires_at = self.expires_at();
        if checked_at >= expires_at {
            return Err(ArtifactError::Expired);
        }
        if !first_party_id(request.app_id) || !request.version.build.is_empty() {
            return Err(ArtifactError::Ineligible);
        }

        let index: PackageIndex<'_> =
            serde_json::from_slice(self.index_bytes()).map_err(|_| ArtifactError::InvalidEntry)?;
        let app = index
            .apps
            .get(request.app_id)
            .ok_or(ArtifactError::NotListed)?;
        let app: App = serde_json::from_str(app.get()).map_err(|_| ArtifactError::InvalidEntry)?;
        let floor = version(&app.min_safe)?;
        let kind = AppKind::parse(&app.kind).ok_or(ArtifactError::InvalidEntry)?;
        if app.publisher.is_empty() {
            return Err(ArtifactError::InvalidEntry);
        }
        let mut matched = None;
        for row in app.versions {
            if version(&row.version)? == request.version && matched.replace(row).is_some() {
                return Err(ArtifactError::InvalidEntry);
            }
        }
        let row = matched.ok_or(ArtifactError::NotListed)?;
        let minimum = version(&row.min_host)?;
        let maximum = row.max_host.as_deref().map(version).transpose()?;
        let api = VersionReq::parse(&row.host_api)
            .or_else(|_| {
                VersionReq::parse(
                    &row.host_api
                        .split_ascii_whitespace()
                        .collect::<Vec<_>>()
                        .join(", "),
                )
            })
            .map_err(|_| ArtifactError::InvalidEntry)?;
        if maximum
            .as_ref()
            .is_some_and(|max| minimum.cmp_precedence(max).is_gt())
            || !(0.0..=1.0).contains(&row.rollout)
            || !(1..=MAX_PACKAGE_BYTES).contains(&row.size)
            || !valid_digest(&row.sha256)
        {
            return Err(ArtifactError::InvalidEntry);
        }
        let path = format!(
            "apps/{}/{}/{}.minipkg",
            request.app_id, request.version, row.sha256
        );
        if row.url != path {
            return Err(ArtifactError::InvalidEntry);
        }
        let local_bucket = f64::from(request.bucket) / 4_294_967_296.0;
        if row.status != "ok"
            || row.channel != request.channel
            || !matches!(row.channel.as_str(), "stable" | "beta")
            || local_bucket >= row.rollout
            || request.version.cmp_precedence(&floor).is_lt()
            || request
                .installed
                .as_ref()
                .is_some_and(|have| !request.version.cmp_precedence(have).is_gt())
            || request.host.cmp_precedence(&minimum).is_lt()
            || maximum
                .as_ref()
                .is_some_and(|max| request.host.cmp_precedence(max).is_gt())
            || !api.matches(&request.host_api)
        {
            return Err(ArtifactError::Ineligible);
        }
        let mut hash = [0; 32];
        hex::decode_to_slice(row.sha256, &mut hash).map_err(|_| ArtifactError::InvalidEntry)?;
        Ok(ReleaseOffer {
            app_id: request.app_id.into(),
            version: request.version.clone(),
            publisher: app.publisher,
            kind,
            min_host: minimum,
            max_host: maximum,
            permissions: row.permissions,
            path,
            hash,
            size: row.size,
            checked_at,
            expires_at,
        })
    }
}

#[derive(Deserialize)]
struct PackageIndex<'a> {
    #[serde(borrow, deserialize_with = "distinct_apps")]
    apps: BTreeMap<String, &'a RawValue>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct App {
    publisher: String,
    kind: String,
    min_safe: String,
    versions: Vec<AppVersion>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppVersion {
    version: String,
    status: String,
    channel: String,
    rollout: f64,
    min_host: String,
    max_host: Option<String>,
    host_api: String,
    size: usize,
    sha256: String,
    url: String,
    permissions: Vec<CapabilityRequest>,
}

fn valid_digest(hash: &str) -> bool {
    hash.len() == 64
        && hash
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn version(value: &str) -> Result<Version, ArtifactError> {
    Version::parse(value).map_err(|_| ArtifactError::InvalidEntry)
}

fn first_party_id(id: &str) -> bool {
    id.len() <= 128
        && id.strip_prefix("dev.mini.").is_some_and(|rest| {
            rest.split('.').all(|part| {
                !part.is_empty()
                    && part.bytes().all(|c| {
                        c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_'
                    })
            })
        })
}

fn distinct_apps<'de, D: Deserializer<'de>>(
    de: D,
) -> Result<BTreeMap<String, &'de RawValue>, D::Error> {
    struct Distinct;
    impl<'de> Visitor<'de> for Distinct {
        type Value = BTreeMap<String, &'de RawValue>;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a map of unique app ids")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut apps = BTreeMap::new();
            while let Some((id, value)) = map.next_entry()? {
                if apps.insert(id, value).is_some() {
                    return Err(de::Error::custom("duplicate app id"));
                }
            }
            Ok(apps)
        }
    }
    de.deserialize_map(Distinct)
}
