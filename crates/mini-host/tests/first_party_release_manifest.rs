//! Offline release rehearsal against the real browser archive. No host or app process starts.
use ed25519_dalek::{Signer, SigningKey};
use mini_host::apps::parse_package;
use mini_trust::{
    artifact::{ArtifactError, ReleaseOffer, ReleaseRequest},
    catalog::{CatalogVerifier, SignedFile},
    RoleKeys,
};
use semver::Version;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

const NOW: &str = "2026-12-04T00:00:00Z";
const EXPIRY: &str = "2026-12-05T00:00:00Z";

fn at(value: &str) -> OffsetDateTime {
    OffsetDateTime::parse(value, &Rfc3339).unwrap()
}

fn signed(id: &str, seed: u8, bytes: &[u8]) -> (RoleKeys, Vec<u8>) {
    let key = SigningKey::from_bytes(&[seed; 32]);
    let roles = RoleKeys::new(1, [(id.into(), key.verifying_key())].into_iter().collect()).unwrap();
    let sig = serde_json::to_vec(&json!([
        {"keyid":id,"sig":hex::encode(key.sign(bytes).to_bytes())}
    ]))
    .unwrap();
    (roles, sig)
}

fn offer(index: &Value, app: &str, version: &Version) -> ReleaseOffer {
    let index = serde_json::to_vec(index).unwrap();
    let ts = serde_json::to_vec(&json!({
        "schema":"mini.timestamp/1","version":1,"expires":EXPIRY,
        "index":{"version":1,"size":index.len(),"sha256":hex::encode(Sha256::digest(&index)),"url":"index.1.json"}
    })).unwrap();
    let (ts_role, ts_sig) = signed("timestamp", 7, &ts);
    let (idx_role, idx_sig) = signed("catalog", 8, &index);
    CatalogVerifier::new(&ts_role, &idx_role)
        .unwrap()
        .verify(
            SignedFile {
                bytes: &ts,
                signatures: &ts_sig,
            },
            SignedFile {
                bytes: &index,
                signatures: &idx_sig,
            },
            at(NOW),
            0,
            None,
        )
        .unwrap()
        .release_offer(
            &ReleaseRequest {
                app_id: app,
                version: version.clone(),
                installed: None,
                host: Version::parse(env!("CARGO_PKG_VERSION")).unwrap(),
                host_api: Version::new(1, 5, 0),
                channel: "stable",
                bucket: 0,
            },
            at(NOW),
        )
        .unwrap()
}

#[test]
#[ignore = "set MINI_TEST_BROWSER_PACKAGE to the built Browser .minipkg"]
fn browser_archive_must_match_the_exact_signed_manifest_review() {
    let path =
        std::env::var_os("MINI_TEST_BROWSER_PACKAGE").expect("set MINI_TEST_BROWSER_PACKAGE");
    let bytes = std::fs::read(path).expect("read only the built Browser archive");
    let parsed = parse_package(bytes.clone()).unwrap();
    let m = parsed.manifest;
    assert_eq!(m.id, "dev.mini.browser");
    assert_eq!(m.publisher.id, "mini");
    assert!(!m.capabilities.is_empty());
    let version = Version::parse(&m.version).unwrap();
    let digest = hex::encode(Sha256::digest(&bytes));
    let index = json!({
        "schema":"mini.catalog/1","version":1,"generated":NOW,"expires":EXPIRY,
        "apps":{(&m.id):{"publisher":m.publisher.id,"kind":m.effective_kind().as_str(),
            "minSafe":m.version,"versions":[{
                "version":m.version,"status":"ok","channel":"stable","rollout":1,
                "size":bytes.len(),"sha256":digest,"url":format!("apps/{}/{}/{digest}.minipkg",m.id,m.version),
                "minHost":m.min_host,"maxHost":m.max_host,"hostApi":">=1.4.0 <2.0.0","permissions":m.capabilities
            }]}}
    });
    let parse = |verified: &[u8]| parse_package(verified.to_vec()).map(|p| p.manifest);
    let good = offer(&index, &m.id, &version);
    let checked = good.check_bytes(&bytes, at(NOW)).unwrap();
    let reviewed = checked.verify_manifest(at(NOW), parse).unwrap();
    assert_eq!(reviewed.id, m.id);
    assert_eq!(reviewed.capabilities, m.capabilities);
    for field in ["publisher", "kind", "reason", "constraint", "maxHost"] {
        let mut wrong = index.clone();
        let app = &mut wrong["apps"][&m.id];
        match field {
            "publisher" => app["publisher"] = json!("other"),
            "kind" => app["kind"] = json!("plugin"),
            "reason" => {
                app["versions"][0]["permissions"][0]["reason"] = json!("Different review text")
            }
            "constraint" => app["versions"][0]["permissions"][0]["asAgent"] = json!(true),
            "maxHost" => app["versions"][0]["maxHost"] = json!("99.0.0"),
            _ => unreachable!(),
        }
        let wrong = offer(&wrong, &m.id, &version);
        let result = wrong
            .check_bytes(&bytes, at(NOW))
            .unwrap()
            .verify_manifest(at(NOW), parse);
        assert_eq!(
            result.err(),
            Some(ArtifactError::ManifestMismatch),
            "signed {field} does not match exact archive"
        );
    }
    assert_eq!(
        checked
            .verify_manifest(at(EXPIRY), |_| panic!(
                "expired offer must not parse the archive"
            ))
            .err(),
        Some(ArtifactError::Expired)
    );
}
