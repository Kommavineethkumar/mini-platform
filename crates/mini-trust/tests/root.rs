use ed25519_dalek::{Signer, SigningKey};
use mini_trust::catalog::{CatalogError, SignedFile};
use mini_trust::root::{RootError, TrustedRoot};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

const NOW: &str = "2026-12-04T00:00:00Z";
const NEXT: &str = "2026-12-05T00:00:00Z";
const LATER: &str = "2026-12-08T00:00:00Z";

fn at(value: &str) -> OffsetDateTime {
    OffsetDateTime::parse(value, &Rfc3339).unwrap()
}
fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}
fn id(seed: u8) -> String {
    format!("release-key-{seed}")
}
fn sign(bytes: &[u8], seeds: &[u8]) -> Vec<u8> {
    let signatures: Vec<_> = seeds
        .iter()
        .map(|&n| json!({"keyid":id(n),"sig":hex::encode(key(n).sign(bytes).to_bytes())}))
        .collect();
    serde_json::to_vec(&signatures).unwrap()
}

struct File {
    bytes: Vec<u8>,
    sig: Vec<u8>,
}

impl File {
    fn json(body: Value, signers: &[u8]) -> Self {
        let bytes = serde_json::to_vec(&body).unwrap();
        let sig = sign(&bytes, signers);
        Self { bytes, sig }
    }

    fn signed(&self) -> SignedFile<'_> {
        SignedFile {
            bytes: &self.bytes,
            signatures: &self.sig,
        }
    }

    fn digest(&self) -> [u8; 32] {
        Sha256::digest(&self.bytes).into()
    }
}

fn document(version: u64, expires: &str, roots: [u8; 3], catalog: u8, timestamp: u8) -> Value {
    let keys: serde_json::Map<_, _> = roots.into_iter().chain([catalog, timestamp]).map(|n| {
        (id(n), json!({"keytype":"ed25519","keyval":hex::encode(key(n).verifying_key().to_bytes())}))
    }).collect();
    json!({
        "schema":"mini.root/1", "version":version, "expires":expires, "keys":keys,
        "roles":{
            "root":{"threshold":2,"keyids":roots.map(id)},
            "catalog":{"threshold":1,"keyids":[id(catalog)]},
            "timestamp":{"threshold":1,"keyids":[id(timestamp)]}
        }
    })
}

fn initial() -> File {
    File::json(document(1, LATER, [1, 2, 3], 4, 5), &[1, 2])
}
fn root2(signers: &[u8]) -> File {
    File::json(document(2, LATER, [6, 7, 8], 9, 10), signers)
}

#[test]
fn pinned_bootstrap_requires_exact_bytes_and_a_self_quorum() {
    let f = initial();
    assert_eq!(
        TrustedRoot::bootstrap(f.signed(), [0; 32], at(NOW)).err(),
        Some(RootError::PinnedRootMismatch)
    );
    assert_eq!(
        TrustedRoot::bootstrap(f.signed(), f.digest(), at(NOW))
            .unwrap()
            .version(),
        1
    );
    let under_signed = File::json(document(1, LATER, [1, 2, 3], 4, 5), &[1]);
    assert_eq!(
        TrustedRoot::bootstrap(under_signed.signed(), under_signed.digest(), at(NOW)).err(),
        Some(RootError::NewRootSignature)
    );
}

#[test]
fn rotation_requires_both_quorums_and_every_intermediate_version() {
    let f = initial();
    let first = TrustedRoot::bootstrap(f.signed(), f.digest(), at(NOW)).unwrap();
    assert_eq!(
        first
            .rotate(&[root2(&[1, 2]).signed()], at(NOW), None)
            .err(),
        Some(RootError::NewRootSignature)
    );
    assert_eq!(
        first
            .rotate(&[root2(&[6, 7]).signed()], at(NOW), None)
            .err(),
        Some(RootError::OldRootSignature)
    );
    let second = root2(&[1, 2, 6, 7]);
    let third = File::json(document(3, LATER, [11, 12, 13], 14, 15), &[6, 7, 11, 12]);
    let skip = File::json(document(3, LATER, [11, 12, 13], 14, 15), &[1, 2, 11, 12]);
    assert_eq!(
        first.rotate(&[skip.signed()], at(NOW), None).err(),
        Some(RootError::NonConsecutiveRoot)
    );
    let next = first
        .rotate(&[second.signed(), third.signed()], at(NOW), None)
        .unwrap();
    assert_eq!(next.version(), 3);
    assert_eq!(first.version(), 1);
    let overlong: Vec<_> = (0..17).map(|_| second.signed()).collect();
    assert_eq!(
        first.rotate(&overlong, at(NOW), None).err(),
        Some(RootError::RootChainTooLong)
    );
}

#[test]
fn old_catalog_role_cannot_authorize_an_index_after_rotation() {
    let f = initial();
    let first = TrustedRoot::bootstrap(f.signed(), f.digest(), at(NOW)).unwrap();
    let second = first
        .rotate(&[root2(&[1, 2, 6, 7]).signed()], at(NOW), None)
        .unwrap();
    let index_body =
        json!({"schema":"mini.catalog/1","version":7,"expires":LATER,"generated":NOW,"apps":{}});
    let new_index = File::json(index_body.clone(), &[9]);
    let old_index = File::json(index_body, &[4]);
    let ts = File::json(
        json!({"schema":"mini.timestamp/1","version":1,"expires":LATER,
        "index":{"version":7,"size":new_index.bytes.len(),"sha256":hex::encode(new_index.digest()),"url":"index.7.json"}}),
        &[10],
    );
    assert!(matches!(
        second.verify_catalog(ts.signed(), old_index.signed(), at(NOW), 0, None),
        Err(RootError::Catalog(CatalogError::IndexSignature))
    ));
    assert_eq!(
        second
            .verify_catalog(ts.signed(), new_index.signed(), at(NOW), 0, None)
            .unwrap()
            .checkpoint()
            .versions(),
        (1, 7)
    );
}

#[test]
fn expired_roots_stop_metadata_and_rotation_without_reviving_on_clock_setback() {
    let f = File::json(document(1, NEXT, [1, 2, 3], 4, 5), &[1, 2]);
    let first = TrustedRoot::bootstrap(f.signed(), f.digest(), at(NOW)).unwrap();
    assert_eq!(
        TrustedRoot::bootstrap(f.signed(), f.digest(), at(NEXT)).err(),
        Some(RootError::RootExpired)
    );
    assert_eq!(
        first
            .rotate(&[root2(&[1, 2, 6, 7]).signed()], at(NEXT), None)
            .err(),
        Some(RootError::RootExpired)
    );
    assert!(matches!(
        first.verify_catalog(f.signed(), f.signed(), at(NEXT), 0, None),
        Err(RootError::RootExpired)
    ));
    let rotated = first
        .rotate(&[root2(&[1, 2, 6, 7]).signed()], at(NOW), None)
        .unwrap();
    let past = File::json(document(3, NOW, [11, 12, 13], 14, 15), &[6, 7, 11, 12]);
    assert_eq!(
        rotated
            .rotate(&[past.signed()], at("2026-12-03T23:00:00Z"), None)
            .err(),
        Some(RootError::RootExpired)
    );
}

#[test]
fn invalid_key_layout_and_duplicate_keys_are_refused() {
    let shared = File::json(document(1, LATER, [1, 2, 3], 1, 5), &[1, 2]);
    assert_eq!(
        TrustedRoot::bootstrap(shared.signed(), shared.digest(), at(NOW)).err(),
        Some(RootError::InvalidRoot)
    );
    let mut doc = document(1, LATER, [1, 2, 3], 4, 5);
    doc["roles"]["root"]["threshold"] = json!(1);
    let weak = File::json(doc, &[1, 2]);
    assert_eq!(
        TrustedRoot::bootstrap(weak.signed(), weak.digest(), at(NOW)).err(),
        Some(RootError::InvalidRoot)
    );
    let mut f = initial();
    let s = String::from_utf8(f.bytes).unwrap();
    let key_record = format!(
        "\"{}\":{{\"keytype\":\"ed25519\",\"keyval\":\"{}\"}},",
        id(1),
        hex::encode(key(1).verifying_key().to_bytes())
    );
    f.bytes = s
        .replacen("\"keys\":{", &format!("\"keys\":{{{key_record}"), 1)
        .into_bytes();
    f.sig = sign(&f.bytes, &[1, 2]);
    assert_eq!(
        TrustedRoot::bootstrap(f.signed(), f.digest(), at(NOW)).err(),
        Some(RootError::InvalidRoot)
    );
}

#[test]
fn verified_catalog_cannot_outlive_the_root() {
    let root = File::json(document(1, NEXT, [1, 2, 3], 4, 5), &[1, 2]);
    let root = TrustedRoot::bootstrap(root.signed(), root.digest(), at(NOW)).unwrap();
    let index = File::json(
        json!({
            "schema":"mini.catalog/1", "version":7, "expires":LATER, "generated":NOW, "apps":{}
        }),
        &[4],
    );
    let ts = File::json(
        json!({
            "schema":"mini.timestamp/1", "version":1, "expires":LATER,
            "index":{"version":7,"size":index.bytes.len(),"sha256":hex::encode(index.digest()),"url":"index.7.json"}
        }),
        &[5],
    );
    let verified = root
        .verify_catalog(ts.signed(), index.signed(), at(NOW), 0, None)
        .unwrap();
    assert_eq!(verified.expires_at(), at(NEXT));
}
