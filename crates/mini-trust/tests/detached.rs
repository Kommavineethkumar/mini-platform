use ed25519_dalek::{Signer, SigningKey, VerifyingKey};
use mini_trust::{RoleKeys, VerifyError};
use serde_json::{json, Value};

const BROWSER_INDEX: &[u8] = br#"{"schema":"mini.catalog/1","apps":{"dev.mini.browser":{"versions":[{"version":"1.6.1"}]}}}"#;

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn signature(id: &str, key: &SigningKey, bytes: &[u8]) -> Value {
    json!({ "keyid": id, "sig": hex::encode(key.sign(bytes).to_bytes()) })
}

fn list(items: &[Value]) -> Vec<u8> {
    serde_json::to_vec(items).unwrap()
}

fn role(threshold: usize) -> RoleKeys {
    RoleKeys::new(
        threshold,
        [
            ("catalog-a".into(), key(1).verifying_key()),
            ("catalog-b".into(), key(2).verifying_key()),
        ]
        .into_iter()
        .collect(),
    )
    .unwrap()
}

#[test]
fn authenticates_exact_served_bytes_with_two_configured_keys() {
    let signed = [
        signature("catalog-a", &key(1), BROWSER_INDEX),
        signature("catalog-b", &key(2), BROWSER_INDEX),
        signature("timestamp", &key(3), BROWSER_INDEX),
    ];
    let data = list(&signed);
    assert_eq!(
        role(2).verify(BROWSER_INDEX, &data).unwrap().as_bytes(),
        BROWSER_INDEX
    );
    let mut reformatted = BROWSER_INDEX.to_vec();
    reformatted.push(b'\n');
    assert_eq!(
        role(2).verify(&reformatted, &data).unwrap_err(),
        VerifyError::ThresholdNotMet
    );
}

#[test]
fn an_unconfigured_role_or_key_does_not_supply_a_second_signature() {
    let data = list(&[
        signature("catalog-a", &key(1), BROWSER_INDEX),
        signature("timestamp", &key(3), BROWSER_INDEX),
    ]);
    assert!(role(1).verify(BROWSER_INDEX, &data).is_ok());
    assert_eq!(
        role(2).verify(BROWSER_INDEX, &data).unwrap_err(),
        VerifyError::ThresholdNotMet
    );
    let unrelated = list(&[signature("catalog-a", &key(3), BROWSER_INDEX)]);
    assert_eq!(
        role(1).verify(BROWSER_INDEX, &unrelated).unwrap_err(),
        VerifyError::ThresholdNotMet
    );
}

#[test]
fn repeated_key_ids_do_not_supply_a_quorum() {
    let sig = signature("catalog-a", &key(1), BROWSER_INDEX);
    let data = list(&[sig.clone(), sig]);
    assert_eq!(
        role(2).verify(BROWSER_INDEX, &data).unwrap_err(),
        VerifyError::MalformedSignatures
    );
}

#[test]
fn only_feasible_policies_with_distinct_strong_public_keys_are_accepted() {
    let one = key(1).verifying_key();
    let two = key(2).verifying_key();
    assert!(RoleKeys::new(0, [("a".into(), one)].into_iter().collect()).is_err());
    assert!(RoleKeys::new(
        3,
        [("a".into(), one), ("b".into(), two)].into_iter().collect()
    )
    .is_err());
    assert!(RoleKeys::new(
        2,
        [("a".into(), one), ("renamed-a".into(), one)]
            .into_iter()
            .collect()
    )
    .is_err());
    let mut identity = [0; 32];
    identity[0] = 1;
    let weak = VerifyingKey::from_bytes(&identity).unwrap();
    assert!(RoleKeys::new(1, [("weak".into(), weak)].into_iter().collect()).is_err());
}

#[test]
fn malformed_unsigned_or_overlong_metadata_is_not_accepted_as_signatures() {
    for bad in [
        b"{}".as_slice(),
        br#"[{"keyid":"catalog-a","sig":"no-signature"}]"#,
        br#"[{"keyid":"catalog-a","keyid":"catalog-b","sig":"00"}]"#,
        br#"[{"keyid":"catalog-a","sig":"00","role":"root"}]"#,
        &[b' '; 65_537],
    ] {
        assert_eq!(
            role(1).verify(BROWSER_INDEX, bad).unwrap_err(),
            VerifyError::MalformedSignatures
        );
    }
    assert_eq!(
        role(1).verify(BROWSER_INDEX, b"[]").unwrap_err(),
        VerifyError::ThresholdNotMet
    );
}
