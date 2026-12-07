//! Signed content proof of a real Browser build, using throwaway keys and no app execution.
use std::io::{Cursor, Read, Write};

use ed25519_dalek::{Signer, SigningKey};
use mini_host::apps::release_signature::inspect_package_content;
use mini_trust::{
    catalog::SignedFile,
    root::{package_signature_payload, RootError, TrustedRoot},
};
use serde_json::json;
use sha2::{Digest, Sha256};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const NOW: &str = "2026-12-04T00:00:00Z";
const EXPIRES: &str = "2026-12-05T00:00:00Z";

fn at(value: &str) -> OffsetDateTime {
    OffsetDateTime::parse(value, &Rfc3339).unwrap()
}

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn signatures(bytes: &[u8], seeds: &[u8]) -> Vec<u8> {
    let rows: Vec<_> = seeds.iter().map(|&n| {
        json!({"keyid":format!("fixture-{n}"),"sig":hex::encode(key(n).sign(bytes).to_bytes())})
    }).collect();
    serde_json::to_vec(&rows).unwrap()
}

fn fixture_root() -> TrustedRoot {
    fixture_root_expires(EXPIRES)
}

fn fixture_root_expires(expires: &str) -> TrustedRoot {
    let keys: serde_json::Map<_, _> = (1..=5).map(|n| {
        (format!("fixture-{n}"),json!({"keytype":"ed25519","keyval":hex::encode(key(n).verifying_key().to_bytes())}))
    }).collect();
    let bytes = serde_json::to_vec(&json!({
        "schema":"mini.root/1","version":1,"expires":expires,"keys":keys,
        "roles": {
            "root":{"threshold":2,"keyids":["fixture-1","fixture-2","fixture-3"]},
            "catalog":{"threshold":1,"keyids":["fixture-4"]},
            "timestamp":{"threshold":1,"keyids":["fixture-5"]}
        }
    }))
    .unwrap();
    let signatures = signatures(&bytes, &[1, 2]);
    TrustedRoot::bootstrap(
        SignedFile {
            bytes: &bytes,
            signatures: &signatures,
        },
        Sha256::digest(&bytes).into(),
        at(NOW),
    )
    .unwrap()
}

fn repack(original: &[u8], signature: &[u8], changed: bool) -> Vec<u8> {
    let mut source = ZipArchive::new(Cursor::new(original)).unwrap();
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for i in (0..source.len()).rev() {
        let mut entry = source.by_index(i).unwrap();
        let name = entry.name().unwrap().into_owned();
        if entry.is_dir() || name == "signature.json" {
            continue;
        }
        out.start_file(&name, opts).unwrap();
        let mut contents = Vec::new();
        entry.read_to_end(&mut contents).unwrap();
        if changed && name == "worker.js" {
            contents.push(b'\n');
        }
        out.write_all(&contents).unwrap();
    }
    out.start_file("signature.json", opts).unwrap();
    out.write_all(signature).unwrap();
    out.finish().unwrap().into_inner()
}

#[test]
#[ignore = "set MINI_TEST_BROWSER_PACKAGE to the built unsigned Browser .minipkg"]
fn embedded_signature_covers_real_browser_content_without_signing_archive_layout() {
    let path =
        std::env::var_os("MINI_TEST_BROWSER_PACKAGE").expect("set MINI_TEST_BROWSER_PACKAGE");
    let original = std::fs::read(path).unwrap();
    let root = fixture_root();
    let unsigned = inspect_package_content(original.clone()).unwrap();
    assert!(unsigned.detached.is_none());
    assert_eq!(
        root.verify_package_content(unsigned.digest, None, at(NOW), None),
        Err(RootError::PackageSignature)
    );
    let encoded = signatures(&package_signature_payload(unsigned.digest), &[4]);
    let signed = repack(&original, &encoded, false);
    assert_ne!(Sha256::digest(&original), Sha256::digest(&signed));
    let intact = inspect_package_content(signed).unwrap();
    assert_eq!(intact.digest, unsigned.digest);
    assert_eq!(
        root.verify_package_content(intact.digest, intact.detached.as_deref(), at(NOW), None),
        Ok(())
    );
    assert_eq!(
        root.verify_package_content(intact.digest, intact.detached.as_deref(), at(EXPIRES), None),
        Err(RootError::RootExpired)
    );
    let different = inspect_package_content(repack(&original, &encoded, true)).unwrap();
    assert_ne!(different.digest, unsigned.digest);
    assert_eq!(
        root.verify_package_content(
            different.digest,
            different.detached.as_deref(),
            at(NOW),
            None
        ),
        Err(RootError::PackageSignature)
    );
    let wrong_role = signatures(&package_signature_payload(unsigned.digest), &[5]);
    let wrong = inspect_package_content(repack(&original, &wrong_role, false)).unwrap();
    assert_eq!(
        root.verify_package_content(wrong.digest, wrong.detached.as_deref(), at(NOW), None),
        Err(RootError::PackageSignature)
    );
}

fn review_catalog(
    package: &[u8],
    version: u64,
    status: &str,
) -> (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>) {
    review_catalog_by(package, version, status, 4, 5)
}

fn review_catalog_by(
    package: &[u8],
    version: u64,
    status: &str,
    catalog_signer: u8,
    timestamp_signer: u8,
) -> (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>) {
    let manifest = mini_host::apps::parse_package(package.to_vec())
        .unwrap()
        .manifest;
    let digest = hex::encode(Sha256::digest(package));
    let catalog = serde_json::to_vec(&json!({
        "schema":"mini.catalog/1","version":version,"expires":EXPIRES,"generated":NOW,
        "apps":{(&manifest.id):{"publisher":manifest.publisher.id,"kind":manifest.effective_kind().as_str(),
            "minSafe":manifest.version,"versions":[{
                "version":manifest.version,"channel":"stable","status":status,"rollout":1,
                "sha256":digest,"size":package.len(),"url":format!("apps/{}/{}/{digest}.minipkg",manifest.id,manifest.version),
                "minHost":manifest.min_host,"maxHost":manifest.max_host,"hostApi":">=1.4.0 <2.0.0","permissions":manifest.capabilities
            }]}}
    })).unwrap();
    let ts = serde_json::to_vec(&json!({
        "schema":"mini.timestamp/1","version":version,"expires":EXPIRES,
        "index":{"version":version,"size":catalog.len(),"sha256":hex::encode(Sha256::digest(&catalog)),"url":format!("index.{version}.json")}
    })).unwrap();
    let ts_sig = signatures(&ts, &[timestamp_signer]);
    let cat_sig = signatures(&catalog, &[catalog_signer]);
    (ts, ts_sig, catalog, cat_sig)
}

#[test]
#[ignore = "set MINI_TEST_BROWSER_PACKAGE to the built unsigned Browser .minipkg"]
fn complete_host_review_requires_both_signatures_and_current_eligibility() {
    use mini_host::apps::release_review::{review_release, ReviewError, ReviewFiles};
    use mini_trust::artifact::{ArtifactError, ReleaseRequest};
    use semver::Version;

    let path =
        std::env::var_os("MINI_TEST_BROWSER_PACKAGE").expect("set MINI_TEST_BROWSER_PACKAGE");
    let original = std::fs::read(path).unwrap();
    let version = mini_host::apps::parse_package(original.clone())
        .unwrap()
        .manifest
        .version;
    let root = fixture_root();
    let digest = inspect_package_content(original.clone()).unwrap().digest;
    let package = repack(
        &original,
        &signatures(&package_signature_payload(digest), &[4]),
        false,
    );
    let request = ReleaseRequest {
        app_id: "dev.mini.browser",
        version: Version::parse(&version).unwrap(),
        installed: None,
        host: Version::parse(env!("CARGO_PKG_VERSION")).unwrap(),
        host_api: Version::new(1, 5, 0),
        channel: "stable",
        bucket: 0,
    };
    let good = review_catalog(&package, 1, "ok");
    let accepted = review_release(
        &root,
        make_review_files(&package, &good),
        &request,
        at(NOW),
        0,
        None,
    )
    .unwrap();
    assert_eq!(accepted.manifest().id, request.app_id);
    assert_eq!(accepted.sha256(), hex::encode(Sha256::digest(&package)));

    // New signed catalog withdraws eligibility, but the held archive is byte-identical and remains correctly signed.
    let blocked = review_catalog(&package, 2, "blocked");
    assert!(matches!(
        review_release(
            &root,
            make_review_files(&package, &blocked),
            &request,
            at(NOW),
            0,
            Some(accepted.checkpoint())
        ),
        Err(ReviewError::Artifact(ArtifactError::Ineligible))
    ));
    assert_eq!(accepted.manifest().version, version);

    // A valid signed index entry cannot be used as a substitute for the archive's own signature.
    let wrong = repack(
        &original,
        &signatures(&package_signature_payload(digest), &[5]),
        false,
    );
    let good_outer = review_catalog(&wrong, 2, "ok");
    assert!(matches!(
        review_release(
            &root,
            make_review_files(&wrong, &good_outer),
            &request,
            at(NOW),
            0,
            Some(accepted.checkpoint())
        ),
        Err(ReviewError::Trust(RootError::PackageSignature))
    ));

    fn make_review_files<'a>(
        bytes: &'a [u8],
        docs: &'a (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>),
    ) -> ReviewFiles<'a> {
        ReviewFiles {
            package: bytes,
            timestamp: SignedFile {
                bytes: &docs.0,
                signatures: &docs.1,
            },
            catalog: SignedFile {
                bytes: &docs.2,
                signatures: &docs.3,
            },
        }
    }
}

#[test]
#[ignore = "set MINI_TEST_BROWSER_PACKAGE to the built unsigned Browser .minipkg"]
fn verified_withdrawal_survives_reopening_the_private_host_store() {
    use mini_host::apps::release_review::{CatalogJournal, ReviewError, ReviewFiles};
    use mini_store::Store;
    use mini_trust::{
        artifact::{ArtifactError, ReleaseRequest},
        catalog::CatalogError,
    };
    use semver::Version;

    let path =
        std::env::var_os("MINI_TEST_BROWSER_PACKAGE").expect("set MINI_TEST_BROWSER_PACKAGE");
    let original = std::fs::read(path).unwrap();
    let manifest = mini_host::apps::parse_package(original.clone())
        .unwrap()
        .manifest;
    let digest = inspect_package_content(original.clone()).unwrap().digest;
    let package = repack(
        &original,
        &signatures(&package_signature_payload(digest), &[4]),
        false,
    );
    let good = review_catalog(&package, 1, "ok");
    let withdrawn = review_catalog(&package, 2, "blocked");
    let request = ReleaseRequest {
        app_id: &manifest.id,
        version: Version::parse(&manifest.version).unwrap(),
        installed: None,
        host: Version::parse(env!("CARGO_PKG_VERSION")).unwrap(),
        host_api: Version::new(1, 5, 0),
        channel: "stable",
        bucket: 0,
    };
    let root = fixture_root();
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("mini.db");
    {
        let store = Store::open(&db).unwrap();
        let journal = CatalogJournal::new(&store, "first-party-fixture").unwrap();
        assert!(journal
            .review(&root, files(&package, &good), &request, at(NOW), 0)
            .is_ok());
        assert!(matches!(
            journal.review(&root, files(&package, &withdrawn), &request, at(NOW), 0),
            Err(ReviewError::Artifact(ArtifactError::Ineligible))
        ));
    }
    // The new session starts with the same separately pinned root, not a carried in-memory receipt.
    let fresh_root = fixture_root();
    let store = Store::open(&db).unwrap();
    let journal = CatalogJournal::new(&store, "first-party-fixture").unwrap();
    assert!(matches!(
        journal.review(&fresh_root, files(&package, &good), &request, at(NOW), 0),
        Err(ReviewError::Trust(RootError::Catalog(
            CatalogError::Superseded
        )))
    ));
    assert!(matches!(
        journal.review(
            &fresh_root,
            files(&package, &withdrawn),
            &request,
            at(NOW),
            0
        ),
        Err(ReviewError::Artifact(ArtifactError::Ineligible))
    ));
    let other_root = fixture_root_expires("2026-12-06T00:00:00Z");
    assert!(matches!(
        journal.review(&other_root, files(&package, &good), &request, at(NOW), 0),
        Err(ReviewError::JournalRootChanged)
    ));
    let separate = CatalogJournal::new(&store, "other-fixture").unwrap();
    assert!(separate
        .review(&fresh_root, files(&package, &good), &request, at(NOW), 0)
        .is_ok());

    store
        .kv_set(
            "core:first-party-catalog",
            "other-fixture",
            &json!({"schema":99}),
        )
        .unwrap();
    assert!(matches!(
        separate.review(&fresh_root, files(&package, &good), &request, at(NOW), 0),
        Err(ReviewError::InvalidJournal)
    ));

    fn files<'a>(
        bytes: &'a [u8],
        docs: &'a (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>),
    ) -> ReviewFiles<'a> {
        ReviewFiles {
            package: bytes,
            timestamp: SignedFile {
                bytes: &docs.0,
                signatures: &docs.1,
            },
            catalog: SignedFile {
                bytes: &docs.2,
                signatures: &docs.3,
            },
        }
    }
}

#[test]
#[ignore = "set MINI_TEST_BROWSER_PACKAGE to the built unsigned Browser .minipkg"]
fn root_rotation_keeps_the_verified_catalog_floor_across_store_reopen() {
    use mini_host::apps::release_review::{CatalogJournal, ReviewError, ReviewFiles};
    use mini_store::Store;
    use mini_trust::{
        artifact::{ArtifactError, ReleaseRequest},
        catalog::CatalogError,
    };
    use semver::Version;

    let original = std::fs::read(std::env::var_os("MINI_TEST_BROWSER_PACKAGE").unwrap()).unwrap();
    let manifest = mini_host::apps::parse_package(original.clone())
        .unwrap()
        .manifest;
    let digest = inspect_package_content(original.clone()).unwrap().digest;
    // Only the root and timestamp keys rotate here. The already signed Browser archive is unchanged.
    let package = repack(
        &original,
        &signatures(&package_signature_payload(digest), &[4]),
        false,
    );
    let request = ReleaseRequest {
        app_id: &manifest.id,
        version: Version::parse(&manifest.version).unwrap(),
        installed: None,
        host: Version::parse(env!("CARGO_PKG_VERSION")).unwrap(),
        host_api: Version::new(1, 5, 0),
        channel: "stable",
        bucket: 0,
    };
    let keys: serde_json::Map<_, _> = [4, 6, 7, 8, 10].into_iter().map(|n| {
        (format!("fixture-{n}"),json!({"keytype":"ed25519","keyval":hex::encode(key(n).verifying_key().to_bytes())}))
    }).collect();
    let bytes = serde_json::to_vec(&json!({
        "schema":"mini.root/1","version":2,"expires":EXPIRES,"keys":keys,
        "roles": {
            "root":{"threshold":2,"keyids":["fixture-6","fixture-7","fixture-8"]},
            "catalog":{"threshold":1,"keyids":["fixture-4"]},
            "timestamp":{"threshold":1,"keyids":["fixture-10"]}
        }
    }))
    .unwrap();
    let old_quorum_only = signatures(&bytes, &[1, 2]);
    let both_quorums = signatures(&bytes, &[1, 2, 6, 7]);
    let previous_root = fixture_root();
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("mini.db");
    let initial = review_catalog(&package, 1, "ok");
    let withdrawn = review_catalog(&package, 2, "blocked");
    {
        let store = Store::open(&db).unwrap();
        let journal = CatalogJournal::new(&store, "publisher-fixture").unwrap();
        assert!(journal
            .review(
                &previous_root,
                files(&package, &initial),
                &request,
                at(NOW),
                0
            )
            .is_ok());
        assert!(matches!(
            journal.rotate_root(
                &previous_root,
                &[SignedFile {
                    bytes: &bytes,
                    signatures: &old_quorum_only
                }],
                at(NOW)
            ),
            Err(ReviewError::Trust(RootError::NewRootSignature))
        ));
        assert!(matches!(
            journal.review(
                &previous_root,
                files(&package, &withdrawn),
                &request,
                at(NOW),
                0
            ),
            Err(ReviewError::Artifact(ArtifactError::Ineligible))
        ));
        let rotated = journal
            .rotate_root(
                &previous_root,
                &[SignedFile {
                    bytes: &bytes,
                    signatures: &both_quorums,
                }],
                at(NOW),
            )
            .unwrap();
        assert_eq!(rotated.version(), 2);
    }
    let reboot_root = fixture_root()
        .rotate(
            &[SignedFile {
                bytes: &bytes,
                signatures: &both_quorums,
            }],
            at(NOW),
            None,
        )
        .unwrap();
    let store = Store::open(&db).unwrap();
    let journal = CatalogJournal::new(&store, "publisher-fixture").unwrap();
    assert!(matches!(
        journal.review(
            &previous_root,
            files(&package, &initial),
            &request,
            at(NOW),
            0
        ),
        Err(ReviewError::JournalRootChanged)
    ));
    let old_offer_under_new_root = review_catalog_by(&package, 1, "ok", 4, 10);
    assert!(matches!(
        journal.review(
            &reboot_root,
            files(&package, &old_offer_under_new_root),
            &request,
            at(NOW),
            0
        ),
        Err(ReviewError::Trust(RootError::Catalog(
            CatalogError::Superseded
        )))
    ));
    let new_offer = review_catalog_by(&package, 3, "ok", 4, 10);
    let approved = journal
        .review(
            &reboot_root,
            files(&package, &new_offer),
            &request,
            at(NOW),
            0,
        )
        .unwrap();
    assert_eq!(approved.checkpoint().versions(), (3, 3));
    assert_eq!(approved.sha256(), hex::encode(Sha256::digest(&package)));

    fn files<'a>(
        package: &'a [u8],
        docs: &'a (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>),
    ) -> ReviewFiles<'a> {
        ReviewFiles {
            package,
            timestamp: SignedFile {
                bytes: &docs.0,
                signatures: &docs.1,
            },
            catalog: SignedFile {
                bytes: &docs.2,
                signatures: &docs.3,
            },
        }
    }
}

#[test]
#[ignore = "set MINI_TEST_BROWSER_PACKAGE to the built unsigned Browser .minipkg"]
fn signed_catalog_cannot_replace_previously_verified_bytes_at_the_same_app_version() {
    use mini_host::apps::release_review::{CatalogJournal, ReviewError, ReviewFiles};
    use mini_store::Store;
    use mini_trust::artifact::ReleaseRequest;
    use semver::Version;

    let original = std::fs::read(std::env::var_os("MINI_TEST_BROWSER_PACKAGE").unwrap()).unwrap();
    let manifest = mini_host::apps::parse_package(original.clone())
        .unwrap()
        .manifest;
    let digest = inspect_package_content(original.clone()).unwrap().digest;
    let package = repack(
        &original,
        &signatures(&package_signature_payload(digest), &[4]),
        false,
    );
    let changed_shape = repack(&original, b"[]", true);
    let changed_digest = inspect_package_content(changed_shape.clone())
        .unwrap()
        .digest;
    let different = repack(
        &changed_shape,
        &signatures(&package_signature_payload(changed_digest), &[4]),
        false,
    );
    assert_ne!(Sha256::digest(&different), Sha256::digest(&package));
    let initial = review_catalog(&package, 1, "ok");
    let conflicting = review_catalog(&different, 2, "ok");
    let same_bytes_new_metadata = review_catalog(&package, 2, "ok");
    let request = ReleaseRequest {
        app_id: &manifest.id,
        version: Version::parse(&manifest.version).unwrap(),
        installed: None,
        host: Version::parse(env!("CARGO_PKG_VERSION")).unwrap(),
        host_api: Version::new(1, 5, 0),
        channel: "stable",
        bucket: 0,
    };
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("mini.db");
    {
        let store = Store::open(&db).unwrap();
        let journal = CatalogJournal::new(&store, "immutable-version-fixture").unwrap();
        assert!(journal
            .review(
                &fixture_root(),
                files(&package, &initial),
                &request,
                at(NOW),
                0
            )
            .is_ok());
    }
    let store = Store::open(&db).unwrap();
    let journal = CatalogJournal::new(&store, "immutable-version-fixture").unwrap();
    assert!(matches!(
        journal.review(
            &fixture_root(),
            files(&different, &conflicting),
            &request,
            at(NOW),
            0
        ),
        Err(ReviewError::PackageVersionChanged)
    ));
    let approved = journal
        .review(
            &fixture_root(),
            files(&package, &same_bytes_new_metadata),
            &request,
            at(NOW),
            0,
        )
        .unwrap();
    assert_eq!(approved.checkpoint().versions(), (2, 2));
    assert_eq!(approved.sha256(), hex::encode(Sha256::digest(&package)));

    fn files<'a>(
        package: &'a [u8],
        docs: &'a (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>),
    ) -> ReviewFiles<'a> {
        ReviewFiles {
            package,
            timestamp: SignedFile {
                bytes: &docs.0,
                signatures: &docs.1,
            },
            catalog: SignedFile {
                bytes: &docs.2,
                signatures: &docs.3,
            },
        }
    }
}
