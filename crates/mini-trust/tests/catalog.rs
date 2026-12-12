use ed25519_dalek::{Signer, SigningKey};
use mini_trust::catalog::{CatalogCheckpoint, CatalogError, CatalogVerifier, SignedFile};
use mini_trust::RoleKeys;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

const START: &str = "2026-12-04T00:00:00Z";
const SOON: &str = "2026-12-05T00:00:00Z";
const LATER: &str = "2026-12-06T00:00:00Z";

fn at(value: &str) -> OffsetDateTime {
    OffsetDateTime::parse(value, &Rfc3339).unwrap()
}
fn key(n: u8) -> SigningKey {
    SigningKey::from_bytes(&[n; 32])
}
fn role(id: &str, key: &SigningKey) -> RoleKeys {
    RoleKeys::new(1, [(id.into(), key.verifying_key())].into_iter().collect()).unwrap()
}
fn signatures(id: &str, key: &SigningKey, bytes: &[u8]) -> Vec<u8> {
    serde_json::to_vec(&json!([{ "keyid": id, "sig": hex::encode(key.sign(bytes).to_bytes()) }]))
        .unwrap()
}
struct Fixture {
    ts: Vec<u8>,
    ts_sig: Vec<u8>,
    index: Vec<u8>,
    index_sig: Vec<u8>,
}
impl Fixture {
    fn new(ts_version: u64, index_version: u64, ts_expiry: &str, index_expiry: &str) -> Self {
        let index = serde_json::to_vec(&json!({
            "schema":"mini.catalog/1", "version": index_version,
            "generated": START, "expires": index_expiry,
            "apps": {"dev.mini.browser":{"versions":[{"version":"1.6.1"}]}}, "packs":{}
        }))
        .unwrap();
        let ts = serde_json::to_vec(&json!({
            "schema":"mini.timestamp/1", "version": ts_version, "expires": ts_expiry,
            "index":{ "version": index_version, "sha256": hex::encode(Sha256::digest(&index)),
              "size": index.len(), "url": format!("index.{index_version}.json") }
        }))
        .unwrap();
        let ts_sig = signatures("timestamp", &key(1), &ts);
        let index_sig = signatures("catalog", &key(2), &index);
        Self {
            ts,
            ts_sig,
            index,
            index_sig,
        }
    }

    fn alter_ts(&mut self, edit: impl FnOnce(&mut Value)) {
        let mut body = serde_json::from_slice(&self.ts).unwrap();
        edit(&mut body);
        self.ts = serde_json::to_vec(&body).unwrap();
        self.ts_sig = signatures("timestamp", &key(1), &self.ts);
    }

    fn check(
        &self,
        now: &str,
        floor: u64,
        previous: Option<&CatalogCheckpoint>,
    ) -> Result<CatalogCheckpoint, CatalogError> {
        let ts_role = role("timestamp", &key(1));
        let index_role = role("catalog", &key(2));
        let result = CatalogVerifier::new(&ts_role, &index_role)
            .unwrap()
            .verify(
                SignedFile {
                    bytes: &self.ts,
                    signatures: &self.ts_sig,
                },
                SignedFile {
                    bytes: &self.index,
                    signatures: &self.index_sig,
                },
                at(now),
                floor,
                previous,
            )?;
        assert_eq!(result.index_bytes(), self.index);
        Ok(result.checkpoint().clone())
    }
}

#[test]
fn healthy_refresh_and_exact_recheck_preserve_both_version_floors() {
    let f = Fixture::new(8, 14, SOON, LATER);
    let checkpoint = f.check(START, 14, None).unwrap();
    assert_eq!(checkpoint.versions(), (8, 14));
    assert!(f.check(START, 14, Some(&checkpoint)).is_ok());
    let refreshed = Fixture::new(9, 14, LATER, LATER)
        .check(START, 14, Some(&checkpoint))
        .unwrap();
    assert_eq!(refreshed.versions(), (9, 14));
}

#[test]
fn both_role_keys_are_required_and_cannot_be_the_same_key() {
    let a = role("timestamp", &key(1));
    let other_label_same_key = role("catalog", &key(1));
    assert!(matches!(
        CatalogVerifier::new(&a, &other_label_same_key),
        Err(CatalogError::OverlappingRoles)
    ));
    let mut f = Fixture::new(8, 14, SOON, LATER);
    f.index_sig = signatures("catalog", &key(1), &f.index);
    assert_eq!(f.check(START, 0, None), Err(CatalogError::IndexSignature));
    f.ts_sig = signatures("timestamp", &key(2), &f.ts);
    assert_eq!(
        f.check(START, 0, None),
        Err(CatalogError::TimestampSignature)
    );
}

#[test]
fn timestamp_and_index_each_expire_at_their_boundary_and_clock_never_goes_back() {
    assert_eq!(
        Fixture::new(8, 14, SOON, LATER).check(SOON, 0, None),
        Err(CatalogError::TimestampExpired)
    );
    assert_eq!(
        Fixture::new(8, 14, LATER, SOON).check(SOON, 0, None),
        Err(CatalogError::IndexExpired)
    );
    let newer = Fixture::new(8, 14, LATER, LATER)
        .check(SOON, 0, None)
        .unwrap();
    assert_eq!(
        Fixture::new(9, 15, SOON, LATER).check(START, 0, Some(&newer)),
        Err(CatalogError::TimestampExpired)
    );
}

#[test]
fn rejects_old_versions_and_changed_bytes_using_a_previous_version_number() {
    let old = Fixture::new(8, 14, SOON, LATER)
        .check(START, 14, None)
        .unwrap();
    assert_eq!(
        Fixture::new(8, 14, SOON, LATER).check(START, 15, None),
        Err(CatalogError::Superseded)
    );
    assert_eq!(
        Fixture::new(7, 15, SOON, LATER).check(START, 0, Some(&old)),
        Err(CatalogError::Superseded)
    );
    assert_eq!(
        Fixture::new(9, 13, SOON, LATER).check(START, 0, Some(&old)),
        Err(CatalogError::Superseded)
    );
    assert_eq!(
        Fixture::new(8, 14, LATER, LATER).check(START, 0, Some(&old)),
        Err(CatalogError::VersionChanged)
    );
    assert_eq!(
        Fixture::new(9, 14, LATER, SOON).check(START, 0, Some(&old)),
        Err(CatalogError::VersionChanged)
    );
}

#[test]
fn binds_exact_index_bytes_size_hash_version_and_canonical_path() {
    let mut f = Fixture::new(8, 14, SOON, LATER);
    f.alter_ts(|x| x["index"]["sha256"] = json!("0".repeat(64)));
    assert_eq!(f.check(START, 0, None), Err(CatalogError::IndexBinding));
    let mut f = Fixture::new(8, 14, SOON, LATER);
    f.alter_ts(|x| x["index"]["size"] = json!(1));
    assert_eq!(f.check(START, 0, None), Err(CatalogError::IndexBinding));
    let mut f = Fixture::new(8, 14, SOON, LATER);
    f.alter_ts(|x| {
        x["index"]["version"] = json!(15);
        x["index"]["url"] = json!("index.15.json");
    });
    assert_eq!(f.check(START, 0, None), Err(CatalogError::IndexBinding));
    let mut f = Fixture::new(8, 14, SOON, LATER);
    f.alter_ts(|x| x["index"]["url"] = json!("../index.14.json"));
    assert_eq!(f.check(START, 0, None), Err(CatalogError::InvalidTimestamp));
}
