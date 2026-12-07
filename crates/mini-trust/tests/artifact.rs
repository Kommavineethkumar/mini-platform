use ed25519_dalek::{Signer, SigningKey};
use mini_trust::artifact::{ArtifactError, ReleaseRequest};
use mini_trust::catalog::{CatalogVerifier, SignedFile, VerifiedCatalog};
use mini_trust::RoleKeys;
use semver::Version;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

const NOW: &str = "2026-12-04T00:00:00Z";
const EXPIRY: &str = "2026-12-05T00:00:00Z";
const APP: &str = "dev.mini.browser";
const BYTES: &[u8] = b"synthetic Browser archive bytes";

fn at(value: &str) -> OffsetDateTime {
    OffsetDateTime::parse(value, &Rfc3339).unwrap()
}
fn signed(id: &str, seed: u8, bytes: &[u8]) -> (RoleKeys, Vec<u8>) {
    let key = SigningKey::from_bytes(&[seed; 32]);
    let roles = RoleKeys::new(1, [(id.into(), key.verifying_key())].into_iter().collect()).unwrap();
    let sig =
        serde_json::to_vec(&json!([{"keyid":id,"sig":hex::encode(key.sign(bytes).to_bytes())}]))
            .unwrap();
    (roles, sig)
}
fn fixture() -> Value {
    let hash = hex::encode(Sha256::digest(BYTES));
    json!({
        "schema":"mini.catalog/1", "version":14, "generated":NOW, "expires":EXPIRY,
        "apps":{APP:{"publisher":"mini","kind":"app","minSafe":"1.6.0", "versions":[{
            "version":"1.6.1","channel":"stable","status":"ok","rollout":0.5,
            "sha256":hash,"size":BYTES.len(),"url":format!("apps/{APP}/1.6.1/{hash}.minipkg"),
            "minHost":"0.1.0", "maxHost":"0.2.0", "hostApi":">=1.4.0 <2.0.0",
            "permissions":[{"id":"storage.kv","reason":"Keep tabs"}]
        }]}}
    })
}
fn with_catalog<T>(index: &[u8], f: impl FnOnce(VerifiedCatalog<'_>) -> T) -> T {
    let timestamp = serde_json::to_vec(&json!({
        "schema":"mini.timestamp/1","version":2,"expires":EXPIRY,
        "index":{"version":14,"size":index.len(),"sha256":hex::encode(Sha256::digest(index)),"url":"index.14.json"}
    })).unwrap();
    let (ts_role, ts_sig) = signed("timestamp", 3, &timestamp);
    let (index_role, index_sig) = signed("catalog", 4, index);
    let checked = CatalogVerifier::new(&ts_role, &index_role)
        .unwrap()
        .verify(
            SignedFile {
                bytes: &timestamp,
                signatures: &ts_sig,
            },
            SignedFile {
                bytes: index,
                signatures: &index_sig,
            },
            at(NOW),
            0,
            None,
        )
        .unwrap();
    f(checked)
}
fn request() -> ReleaseRequest<'static> {
    ReleaseRequest {
        app_id: APP,
        version: Version::new(1, 6, 1),
        installed: Some(Version::new(1, 6, 0)),
        host: Version::new(0, 1, 1),
        host_api: Version::new(1, 5, 0),
        channel: "stable",
        bucket: 0,
    }
}

#[test]
fn exact_offer_binds_path_size_digest_and_expiry() {
    let index = serde_json::to_vec(&fixture()).unwrap();
    with_catalog(&index, |catalog| {
        let offer = catalog.release_offer(&request(), at(NOW)).unwrap();
        assert!(offer
            .relative_path()
            .starts_with("apps/dev.mini.browser/1.6.1/"));
        assert_eq!(offer.check_bytes(BYTES, at(NOW)).unwrap().as_bytes(), BYTES);
        let mut changed = BYTES.to_vec();
        changed[0] ^= 1;
        assert_eq!(
            offer.check_bytes(&changed, at(NOW)).err(),
            Some(ArtifactError::BytesMismatch)
        );
        assert_eq!(
            offer
                .check_bytes(&changed[..changed.len() - 1], at(NOW))
                .err(),
            Some(ArtifactError::BytesMismatch)
        );
        assert_eq!(
            offer.check_bytes(BYTES, at(EXPIRY)).err(),
            Some(ArtifactError::Expired)
        );
        assert_eq!(
            catalog.release_offer(&request(), at(EXPIRY)).err(),
            Some(ArtifactError::Expired)
        );
    });
}

#[test]
fn requested_identity_and_eligibility_are_checked_not_guessed() {
    let index = serde_json::to_vec(&fixture()).unwrap();
    with_catalog(&index, |catalog| {
        let mut request = request();
        request.app_id = "dev.mini.terminal";
        assert_eq!(
            catalog.release_offer(&request, at(NOW)).err(),
            Some(ArtifactError::NotListed)
        );
        request.app_id = APP;
        request.host = Version::new(0, 3, 0);
        assert_eq!(
            catalog.release_offer(&request, at(NOW)).err(),
            Some(ArtifactError::Ineligible)
        );
        request.host = Version::new(0, 1, 1);
        request.host_api = Version::new(2, 0, 0);
        assert_eq!(
            catalog.release_offer(&request, at(NOW)).err(),
            Some(ArtifactError::Ineligible)
        );
        request.host_api = Version::new(1, 5, 0);
        request.channel = "beta";
        assert_eq!(
            catalog.release_offer(&request, at(NOW)).err(),
            Some(ArtifactError::Ineligible)
        );
        request.channel = "stable";
        request.bucket = 1 << 31;
        assert_eq!(
            catalog.release_offer(&request, at(NOW)).err(),
            Some(ArtifactError::Ineligible)
        );
        request.bucket = 0;
        request.installed = Some(Version::new(1, 6, 1));
        assert_eq!(
            catalog.release_offer(&request, at(NOW)).err(),
            Some(ArtifactError::Ineligible)
        );
    });
}

#[test]
fn refuses_blocked_unsafe_ambiguous_and_noncanonical_offers() {
    for (field, value, reason) in [
        ("status", json!("blocked"), ArtifactError::Ineligible),
        ("rollout", json!(0), ArtifactError::Ineligible),
        (
            "url",
            json!("apps/dev.mini.browser/1.6.1/other.minipkg"),
            ArtifactError::InvalidEntry,
        ),
        ("hostApi", json!("not a range"), ArtifactError::InvalidEntry),
    ] {
        let mut index = fixture();
        index["apps"][APP]["versions"][0][field] = value;
        with_catalog(&serde_json::to_vec(&index).unwrap(), |catalog| {
            assert_eq!(
                catalog.release_offer(&request(), at(NOW)).err(),
                Some(reason)
            );
        });
    }
    let mut index = fixture();
    index["apps"][APP]["minSafe"] = json!("1.7.0");
    with_catalog(&serde_json::to_vec(&index).unwrap(), |catalog| {
        assert_eq!(
            catalog.release_offer(&request(), at(NOW)).err(),
            Some(ArtifactError::Ineligible)
        );
    });
    index["apps"][APP]["minSafe"] = json!("1.6.0");
    let duplicate = index["apps"][APP]["versions"][0].clone();
    index["apps"][APP]["versions"]
        .as_array_mut()
        .unwrap()
        .push(duplicate);
    with_catalog(&serde_json::to_vec(&index).unwrap(), |catalog| {
        assert_eq!(
            catalog.release_offer(&request(), at(NOW)).err(),
            Some(ArtifactError::InvalidEntry)
        );
    });
}

#[test]
fn an_index_with_two_same_app_keys_never_yields_an_offer() {
    let original = fixture();
    let row = serde_json::to_string(&original["apps"][APP]).unwrap();
    let text = serde_json::to_string(&original).unwrap().replacen(
        "\"apps\":{",
        &format!("\"apps\":{{\"{APP}\":{row},"),
        1,
    );
    with_catalog(text.as_bytes(), |catalog| {
        assert_eq!(
            catalog.release_offer(&request(), at(NOW)).err(),
            Some(ArtifactError::InvalidEntry)
        );
    });
}
