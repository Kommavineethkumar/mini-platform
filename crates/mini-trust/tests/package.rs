//! A package's own signature (`signature.json`) against the publisher keys a Mini was given.
use std::collections::BTreeMap;

use ed25519_dalek::{Signer, SigningKey, VerifyingKey};
use mini_trust::package::{PackageSignature, PackageSignatureError, PublisherKeys};
use mini_trust::root::package_signature_payload;
use serde_json::{json, Value};

const DIGEST: [u8; 32] = [0xab; 32];

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn entry(id: &str, key: &SigningKey, digest: [u8; 32]) -> Value {
    json!({ "keyid": id, "sig": hex::encode(key.sign(&package_signature_payload(digest)).to_bytes()) })
}

fn list(items: &[Value]) -> Vec<u8> {
    serde_json::to_vec(items).unwrap()
}

fn known() -> PublisherKeys {
    let keys: BTreeMap<String, VerifyingKey> = [("acme".to_string(), key(1).verifying_key()), ("mini".to_string(), key(2).verifying_key())].into_iter().collect();
    PublisherKeys::new(keys).unwrap()
}

#[test]
fn a_package_with_no_signature_is_unsigned() {
    assert_eq!(known().check(DIGEST, None), Ok(PackageSignature::Unsigned));
    assert_eq!(PublisherKeys::none().check(DIGEST, None), Ok(PackageSignature::Unsigned));
}

#[test]
fn a_known_key_over_the_same_content_names_the_publisher() {
    let sig = list(&[entry("acme", &key(1), DIGEST)]);
    assert_eq!(known().check(DIGEST, Some(&sig)), Ok(PackageSignature::Publisher { key_id: "acme".into() }));
}

#[test]
fn a_known_key_over_other_content_is_refused() {
    let sig = list(&[entry("acme", &key(1), [0xcd; 32])]);
    assert_eq!(known().check(DIGEST, Some(&sig)), Err(PackageSignatureError::Mismatch));
}

#[test]
fn a_key_mini_was_not_given_is_an_unknown_publisher_never_a_known_one() {
    let sig = list(&[entry("someone", &key(9), DIGEST)]);
    assert_eq!(known().check(DIGEST, Some(&sig)), Ok(PackageSignature::UnknownPublisher));
    // With no keys at all, every signature is unknown: nothing in the package can vouch for itself.
    assert_eq!(PublisherKeys::none().check(DIGEST, Some(&list(&[entry("acme", &key(1), DIGEST)]))), Ok(PackageSignature::UnknownPublisher));
}

#[test]
fn another_key_under_a_known_key_id_is_refused_not_called_unknown() {
    // Key-id confusion: the attacker signs with their own key and writes a publisher's key id beside it.
    let sig = list(&[entry("acme", &key(9), DIGEST)]);
    assert_eq!(known().check(DIGEST, Some(&sig)), Err(PackageSignatureError::Mismatch));
    // A known key under another known id is the same: an id names one key.
    let sig = list(&[entry("mini", &key(1), DIGEST)]);
    assert_eq!(known().check(DIGEST, Some(&sig)), Err(PackageSignatureError::Mismatch));
    // A good signature does not cover for a bad one beside it.
    let sig = list(&[entry("acme", &key(1), DIGEST), entry("mini", &key(9), DIGEST)]);
    assert_eq!(known().check(DIGEST, Some(&sig)), Err(PackageSignatureError::Mismatch));
}

#[test]
fn a_known_signature_beside_an_unknown_one_names_the_known_publisher() {
    let sig = list(&[entry("someone", &key(9), DIGEST), entry("mini", &key(2), DIGEST)]);
    assert_eq!(known().check(DIGEST, Some(&sig)), Ok(PackageSignature::Publisher { key_id: "mini".into() }));
}

#[test]
fn a_signature_file_that_is_not_a_signature_list_is_refused() {
    let good = entry("acme", &key(1), DIGEST);
    let upper = json!({ "keyid": "acme", "sig": good["sig"].as_str().unwrap().to_uppercase() });
    let extra = json!({ "keyid": "acme", "sig": good["sig"], "publicKey": "00" });
    for bad in [
        b"".to_vec(),
        b"[]".to_vec(),
        b"{}".to_vec(),
        b"not json".to_vec(),
        list(&[good.clone(), good.clone()]),
        list(&[upper]),
        list(&[extra]),
        list(&[json!({ "keyid": "a b", "sig": good["sig"] })]),
        list(&[json!({ "keyid": "acme", "sig": "00" })]),
        vec![b' '; 70 * 1024],
    ] {
        assert_eq!(known().check(DIGEST, Some(&bad)), Err(PackageSignatureError::Malformed), "{}", String::from_utf8_lossy(&bad[..bad.len().min(80)]));
    }
}

#[test]
fn publisher_keys_must_be_distinct_strong_keys_with_plain_ids() {
    let k = key(1).verifying_key();
    let same: BTreeMap<String, VerifyingKey> = [("a".to_string(), k), ("b".to_string(), k)].into_iter().collect();
    assert!(PublisherKeys::new(same).is_err());
    assert!(PublisherKeys::new([("a b".to_string(), k)].into_iter().collect()).is_err());
    let weak = VerifyingKey::from_bytes(&[0; 32]);
    if let Ok(weak) = weak {
        assert!(PublisherKeys::new([("weak".to_string(), weak)].into_iter().collect()).is_err());
    }
    assert!(known().knows("acme") && !known().knows("someone") && PublisherKeys::none().is_empty());
}
