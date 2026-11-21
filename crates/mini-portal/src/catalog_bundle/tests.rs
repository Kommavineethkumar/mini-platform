//! The mock bundle is built here with a throwaway key derived from fixed bytes: no real signing key, no files, no network.

use super::*;
use ed25519_dalek::{Signer, SigningKey};

const NOW: i64 = 1_800_000_000_000;
const DAY: i64 = 86_400_000;

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

struct Fixture {
    manifest: Vec<u8>,
    signature: Vec<u8>,
    packages: BTreeMap<String, Vec<u8>>,
    key: VerifyingKey,
}

fn manifest_for(payloads: &[(&str, &str, &[u8])], bundle_version: u64, expires: i64, min_host: &str) -> (BundleManifest, BTreeMap<String, Vec<u8>>) {
    let mut packages = BTreeMap::new();
    let mut list = vec![];
    for (app_id, version, bytes) in payloads {
        let sha256 = sha256_hex(bytes);
        list.push(BundlePackage { app_id: app_id.to_string(), version: version.to_string(), min_host: "0.2.0".into(), sha256: sha256.clone(), size: bytes.len() as u64 });
        packages.insert(sha256, bytes.to_vec());
    }
    (BundleManifest { bundle_version, expires, source: "test export".into(), min_host: min_host.into(), packages: list }, packages)
}

fn sign(m: &BundleManifest, packages: BTreeMap<String, Vec<u8>>) -> Fixture {
    let sk = key(7);
    let manifest = serde_json::to_vec(m).unwrap();
    let signature = sk.sign(&manifest).to_bytes().to_vec();
    Fixture { manifest, signature, packages, key: sk.verifying_key() }
}

fn clean() -> Fixture {
    let (m, p) = manifest_for(&[("dev.mini.notes", "1.3.0", b"notes package bytes"), ("dev.mini.board", "2.0.0", b"board package bytes")], 5, NOW + 30 * DAY, "0.2.0");
    sign(&m, p)
}

fn check(f: &Fixture, host: &str, now: i64, state: ImportState) -> ImportResult {
    let host = Version::parse(host).unwrap();
    verify_bundle(
        &BundleInput { manifest: &f.manifest, signature: &f.signature, packages: &f.packages },
        &Trust { key: &f.key, host_version: &host, now, state },
    )
}

#[test]
fn a_clean_bundle_verifies_and_records_its_origin() {
    let f = clean();
    let r = check(&f, "0.4.0", NOW, ImportState::default());
    assert_eq!(r.outcome, Outcome::Valid, "{}", r.reason);
    assert!(r.accepted());
    assert_eq!(r.bundle_version, Some(5));
    assert_eq!(r.packages.len(), 2);
    assert_eq!(r.origin.source, "test export");
    assert_eq!(r.origin.signer, sha256_hex(f.key.as_bytes()));
    assert_eq!(r.origin.bundle_sha256, sha256_hex(&f.manifest));
}

#[test]
fn a_newer_bundle_than_the_last_import_verifies() {
    let r = check(&clean(), "0.4.0", NOW, ImportState { highest_imported: Some(4), last_verified_at: Some(NOW - DAY), ..Default::default() });
    assert_eq!(r.outcome, Outcome::Valid, "{}", r.reason);
}

#[test]
fn a_tampered_payload_fails() {
    let mut f = clean();
    let sha = f.packages.keys().next().unwrap().clone();
    f.packages.get_mut(&sha).unwrap()[0] ^= 0xff;
    let r = check(&f, "0.4.0", NOW, ImportState::default());
    assert_eq!(r.outcome, Outcome::PackageDigestMismatch);
    assert!(!r.accepted());
}

#[test]
fn a_tampered_manifest_is_a_broken_signature() {
    let mut f = clean();
    let text = String::from_utf8(f.manifest.clone()).unwrap().replace("\"bundleVersion\":5", "\"bundleVersion\":9");
    f.manifest = text.into_bytes();
    let r = check(&f, "0.4.0", NOW, ImportState::default());
    assert_eq!(r.outcome, Outcome::BrokenSignature);
    assert_eq!(r.bundle_version, None, "nothing from an unverified manifest is reported");
}

#[test]
fn a_bundle_signed_by_another_key_is_refused() {
    let mut f = clean();
    f.signature = key(8).sign(&f.manifest).to_bytes().to_vec();
    assert_eq!(check(&f, "0.4.0", NOW, ImportState::default()).outcome, Outcome::BrokenSignature);
    f.signature = vec![0; 10];
    assert_eq!(check(&f, "0.4.0", NOW, ImportState::default()).outcome, Outcome::BrokenSignature);
}

#[test]
fn an_unsupported_host_is_refused() {
    let r = check(&clean(), "0.1.9", NOW, ImportState::default());
    assert_eq!(r.outcome, Outcome::UnsupportedHost);
    assert!(r.reason.contains("0.2.0"), "{}", r.reason);

    let (mut m, p) = manifest_for(&[("dev.mini.board", "2.0.0", b"board")], 5, NOW + DAY, "0.2.0");
    m.packages[0].min_host = "1.0.0".into();
    let r = check(&sign(&m, p), "0.4.0", NOW, ImportState::default());
    assert_eq!(r.outcome, Outcome::UnsupportedHost);
    assert!(r.reason.contains("dev.mini.board@2.0.0"), "{}", r.reason);
}

#[test]
fn a_missing_package_is_refused() {
    let mut f = clean();
    let sha = f.packages.keys().next().unwrap().clone();
    f.packages.remove(&sha);
    let r = check(&f, "0.4.0", NOW, ImportState::default());
    assert_eq!(r.outcome, Outcome::MissingPackage);
    assert_eq!(r.packages.len(), 2, "the operator still sees what the bundle listed");
}

#[test]
fn an_expired_bundle_is_refused_and_a_set_back_clock_does_not_revive_it() {
    let f = clean();
    let after = NOW + 31 * DAY;
    assert_eq!(check(&f, "0.4.0", after, ImportState::default()).outcome, Outcome::Expired);
    assert_eq!(check(&f, "0.4.0", NOW + 30 * DAY, ImportState::default()).outcome, Outcome::Expired, "expires is exclusive");

    // The clock is set back to before expiry, but the portal verified something at `after`.
    let r = check(&f, "0.4.0", NOW, ImportState { highest_imported: None, last_verified_at: Some(after), ..Default::default() });
    assert_eq!(r.outcome, Outcome::Expired);
    assert_eq!(r.checked_at, after);
}

#[test]
fn a_superseded_bundle_is_refused_including_the_same_version_again() {
    let f = clean();
    for highest in [5, 6, 40] {
        let r = check(&f, "0.4.0", NOW, ImportState { highest_imported: Some(highest), last_verified_at: None, ..Default::default() });
        assert_eq!(r.outcome, Outcome::Superseded, "highest {highest}");
        assert!(!r.accepted());
    }
}

#[test]
fn the_result_serialises_for_the_portal_to_show() {
    let r = check(&clean(), "0.1.0", NOW, ImportState::default());
    let v = serde_json::to_value(&r).unwrap();
    assert_eq!(v["outcome"], "unsupported_host");
    assert!(v["origin"]["bundleSha256"].is_string());
    assert_eq!(v["packages"][0]["appId"], "dev.mini.notes");
    assert_eq!(serde_json::from_value::<ImportResult>(v).unwrap(), r);
}

#[test]
fn a_known_version_with_different_bytes_is_refused() {
    let f = clean();
    let mut state = ImportState::default();
    state.known.insert(("dev.mini.notes".into(), "1.3.0".into()), "0".repeat(64));
    let r = check(&f, "0.4.0", NOW, state);
    assert_eq!(r.outcome, Outcome::VersionConflict, "{}", r.reason);
}
