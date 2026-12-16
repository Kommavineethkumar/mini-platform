//! A Portal with no route to the public catalog runs a private catalog from a signed bundle (Prompt 48).
//! Everything is local: the bundle is a temp folder, the signing key is a throwaway from fixed bytes, and the Portal is
//! a real one on 127.0.0.1:0. Each failure case is checked end to end: the operator sees the refusal and the catalog
//! is exactly what it was before.
use crate::common;
use common::*;
use ed25519_dalek::{Signer, SigningKey};
use mini_contract::{ErrorCode, MiniResult, ScopeKind};
use mini_portal::catalog_bundle::import::{import_bundle, last_result, origin_of, RESULT_KEY};
use mini_portal::catalog_bundle::{BundleManifest, BundlePackage, ImportResult, Outcome};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::time::Duration;

const NOW: i64 = 1_800_000_000_000;
const DAY: i64 = 86_400_000;

fn pkg(id: &str, version: &str) -> Vec<u8> {
    let manifest = serde_json::to_vec(&json!({
        "schema": "mini.app/v1", "id": id, "name": "Private tool", "version": version,
        "publisher": {"id": "acme", "name": "Acme"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "capabilities": [],
    }))
    .unwrap();
    mini_portal::scan::build_package(&[("manifest.json", &manifest), ("ui/index.html", b"<html></html>")]).unwrap()
}

struct Bundle {
    dir: tempfile::TempDir,
}

fn write_bundle(key: &SigningKey, version: u64, expires: i64, min_host: &str, pkgs: &[(&str, &str)], omit_package: bool, tamper_sig: bool) -> Bundle {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("packages")).unwrap();
    let mut list = vec![];
    for (id, v) in pkgs {
        let bytes = pkg(id, v);
        let sha = hex::encode(Sha256::digest(&bytes));
        if !omit_package {
            std::fs::write(dir.path().join("packages").join(format!("{sha}.minipkg")), &bytes).unwrap();
        }
        list.push(BundlePackage { app_id: id.to_string(), version: v.to_string(), min_host: min_host.into(), sha256: sha, size: bytes.len() as u64 });
    }
    let m = BundleManifest { bundle_version: version, expires, source: "acme export".into(), min_host: min_host.into(), packages: list };
    let raw = serde_json::to_vec(&m).unwrap();
    let mut sig = key.sign(&raw).to_bytes().to_vec();
    if tamper_sig {
        sig[0] ^= 1;
    }
    std::fs::write(dir.path().join("bundle.json"), raw).unwrap();
    std::fs::write(dir.path().join("bundle.json.sig"), sig).unwrap();
    Bundle { dir }
}

fn catalog_ids(p: &TestPortal, token: &str) -> Vec<String> {
    let v: Value = p.ok(p.get("/catalog", token));
    let mut out = vec![];
    fn walk(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::Object(m) => {
                if let Some(Value::String(id)) = m.get("id") {
                    if id.starts_with("com.acme.") {
                        out.push(id.clone());
                    }
                }
                m.values().for_each(|c| walk(c, out));
            }
            Value::Array(a) => a.iter().for_each(|c| walk(c, out)),
            _ => {}
        }
    }
    walk(&v, &mut out);
    out.sort();
    out.dedup();
    out
}

async fn run(p: &TestPortal, dir: &Path, key: &SigningKey, host: &str, now: i64) -> MiniResult<ImportResult> {
    let s = p.portal.as_ref().unwrap().state().clone();
    let op = s.store.read(|tx| Ok(tx.user_by_email("admin@acme.test")?.unwrap().0)).await.unwrap();
    import_bundle(&s, &op, dir, &key.verifying_key(), &semver::Version::parse(host).unwrap(), now).await
}

#[test]
fn a_signed_bundle_fills_a_private_catalog_and_every_failure_leaves_it_alone() {
    let p = start();
    let (op, _) = p.register("admin@acme.test", "Admin", None);
    let (member, _) = p.register("sam@acme.test", "Sam", None);
    let key = SigningKey::from_bytes(&[7; 32]);
    let other = SigningKey::from_bytes(&[8; 32]);
    assert!(catalog_ids(&p, &member).is_empty(), "a fresh private portal has nothing from the bundle");

    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let go = |b: &Bundle, k: &SigningKey, host: &str, now: i64| rt.block_on(run(&p, b.dir.path(), k, host, now)).unwrap();
    let state = p.portal.as_ref().unwrap().state().clone();

    // The five refusals, each against an empty catalog, then the catalog must still be empty.
    let broken = write_bundle(&key, 5, NOW + 30 * DAY, "0.2.0", &[("com.acme.notes", "1.0.0")], false, true);
    assert_eq!(go(&broken, &key, "0.4.0", NOW).outcome, Outcome::BrokenSignature);
    let foreign = write_bundle(&other, 5, NOW + 30 * DAY, "0.2.0", &[("com.acme.notes", "1.0.0")], false, false);
    assert_eq!(go(&foreign, &key, "0.4.0", NOW).outcome, Outcome::BrokenSignature);
    let fine = write_bundle(&key, 5, NOW + 30 * DAY, "0.2.0", &[("com.acme.notes", "1.0.0")], false, false);
    let r = go(&fine, &key, "0.1.0", NOW);
    assert_eq!(r.outcome, Outcome::UnsupportedHost, "{}", r.reason);
    let missing = write_bundle(&key, 5, NOW + 30 * DAY, "0.2.0", &[("com.acme.notes", "1.0.0")], true, false);
    assert_eq!(go(&missing, &key, "0.4.0", NOW).outcome, Outcome::MissingPackage);
    assert_eq!(go(&fine, &key, "0.4.0", NOW + 31 * DAY).outcome, Outcome::Expired, "an expired bundle is never made to pass");
    assert!(catalog_ids(&p, &member).is_empty(), "no refusal may change the catalog");
    let shown = rt.block_on(state.store.read(|tx| last_result(tx))).unwrap().unwrap();
    assert_eq!(shown.outcome, Outcome::Expired, "the operator sees the last attempt and why");
    assert!(shown.reason.contains("expired"), "{}", shown.reason);

    // The good one.
    let r = go(&fine, &key, "0.4.0", NOW);
    assert_eq!(r.outcome, Outcome::Valid, "{}", r.reason);
    assert_eq!(catalog_ids(&p, &member), vec!["com.acme.notes".to_string()]);
    let versions = p.ok(p.get("/packages/com.acme.notes/versions", &member));
    assert!(versions.to_string().contains("1.0.0"));
    let origin = rt.block_on(state.store.read(|tx| origin_of(tx, "com.acme.notes", "1.0.0"))).unwrap().unwrap();
    assert_eq!(origin.source, "acme export");
    assert_eq!(origin.signer, hex::encode(Sha256::digest(key.verifying_key().as_bytes())));

    // What the Catalog screen reads: everyone sees the origin, only the operator sees the last import.
    let seen = p.ok(p.get("/catalog/bundle", &member));
    assert_eq!(seen["origins"]["com.acme.notes@1.0.0"]["source"], "acme export");
    assert!(seen["lastImport"].is_null(), "a member does not see the operator's import result");
    let ops = p.ok(p.get("/catalog/bundle", &op));
    assert_eq!(ops["lastImport"]["outcome"], "valid");

    // Superseded: the same bundle again, and an older one, are refused; the catalog is unchanged.
    assert_eq!(go(&fine, &key, "0.4.0", NOW).outcome, Outcome::Superseded);
    let older = write_bundle(&key, 4, NOW + 30 * DAY, "0.2.0", &[("com.acme.other", "1.0.0")], false, false);
    assert_eq!(go(&older, &key, "0.4.0", NOW).outcome, Outcome::Superseded);
    assert_eq!(catalog_ids(&p, &member), vec!["com.acme.notes".to_string()]);

    // A newer bundle adds a second app.
    let newer = write_bundle(&key, 6, NOW + 30 * DAY, "0.2.0", &[("com.acme.notes", "1.0.0"), ("com.acme.board", "2.0.0")], false, false);
    assert_eq!(go(&newer, &key, "0.4.0", NOW).outcome, Outcome::Valid);
    assert_eq!(catalog_ids(&p, &member), vec!["com.acme.board".to_string(), "com.acme.notes".to_string()]);
}

#[test]
fn importing_an_existing_private_artifact_adds_one_public_listing() {
    let p = start();
    let (op, _) = p.register("admin@acme.test", "Admin", None);
    let (member, _) = p.register("sam@acme.test", "Sam", None);
    let key = SigningKey::from_bytes(&[7; 32]);
    let id = "com.acme.notes";
    let version = "1.0.0";
    let bytes = pkg(id, version);
    let download = format!("/packages/{id}/versions/{version}/download");
    let upload = p.ok(p.upload(&op, &bytes, &[("scopeKind", "user")]));
    assert_eq!(p.get(&download, &member).0, 404);

    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let go = |bundle: &Bundle| rt.block_on(run(&p, bundle.dir.path(), &key, "0.4.0", NOW)).unwrap();
    let first = write_bundle(&key, 1, NOW + DAY, "0.2.0", &[(id, version)], false, false);
    assert_eq!(go(&first).outcome, Outcome::Valid);
    assert_eq!(p.get(&download, &member).0, 200);
    assert_eq!(go(&first).outcome, Outcome::Superseded);
    let newer = write_bundle(&key, 2, NOW + DAY, "0.2.0", &[(id, version)], false, false);
    assert_eq!(go(&newer).outcome, Outcome::Valid);

    let s = p.portal.as_ref().unwrap().state();
    let listings = rt.block_on(s.store.read(move |tx| tx.listings_for_package(id))).unwrap();
    assert_eq!(listings.len(), 2);
    assert!(listings.iter().any(|l| l.scope_kind == ScopeKind::User && upload["listing"]["id"] == l.id));
    assert_eq!(listings.iter().filter(|l| l.scope_kind == ScopeKind::Public).count(), 1);
}

#[test]
fn a_late_rollout_conflict_keeps_the_entire_verified_bundle_out_of_the_catalog() {
    let p = start();
    let w = world(&p);
    let (outsider, _) = p.register("sam@acme.test", "Sam", None);
    let key = SigningKey::from_bytes(&[7; 32]);
    let fresh = "com.acme.fresh";
    let held = "com.acme.held";
    let version = "1.0.0";
    p.ok(p.upload(&w.op, &pkg(held, version), &[("scopeKind", "org"), ("scopeId", &w.org)]));
    p.ok(p.post(&format!("/orgs/{}/rollouts", w.org), &w.op, json!({
        "subject": {"kind": "app", "id": held}, "toVersion": version, "pilotWorkspaces": [w.eng]
    })));

    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let go = |bundle: &Bundle| rt.block_on(run(&p, bundle.dir.path(), &key, "0.4.0", NOW));
    let prior = write_bundle(&key, 1, NOW + DAY, "0.2.0", &[("com.acme.prior", version)], false, false);
    assert_eq!(go(&prior).unwrap().outcome, Outcome::Valid);
    let before = p.ok(p.get("/catalog/bundle", &w.op));
    let bundle = write_bundle(&key, 2, NOW + DAY, "0.2.0", &[(fresh, version), (held, version)], false, false);
    let err = go(&bundle).unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);
    assert!(err.message.contains("staged rollout"), "{err}");
    assert_eq!(catalog_ids(&p, &outsider), vec!["com.acme.prior"]);
    assert_eq!(p.get(&format!("/packages/{held}/versions/{version}/download"), &outsider).0, 404);
    assert_eq!(p.ok(p.get("/catalog/bundle", &w.op)), before);

    let s = p.portal.as_ref().unwrap().state();
    rt.block_on(s.store.read(move |tx| {
        assert!(tx.package_by_id(fresh)?.is_none());
        assert!(origin_of(tx, fresh, version)?.is_none());
        assert!(origin_of(tx, held, version)?.is_none());
        Ok(())
    })).unwrap();
}

#[test]
fn blob_and_status_write_errors_leave_a_verified_bundle_retryable() {
    let data = tempfile::tempdir().unwrap();
    let p = start_at(data.path(), false, vec![]);
    let (op, _) = p.register("admin@acme.test", "Admin", None);
    let key = SigningKey::from_bytes(&[7; 32]);
    let id = "com.acme.notes";
    let version = "1.0.0";
    let bundle = write_bundle(&key, 1, NOW + DAY, "0.2.0", &[("com.acme.board", version), (id, version)], false, false);
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let go = || rt.block_on(run(&p, bundle.dir.path(), &key, "0.4.0", NOW));
    let before = p.ok(p.get("/catalog/bundle", &op));
    let assert_unpublished = || {
        assert!(catalog_ids(&p, &op).is_empty());
        assert_eq!(p.ok(p.get("/catalog/bundle", &op)), before);
    };

    let s = p.portal.as_ref().unwrap().state();
    let blob = s.blobs.join(hex::encode(Sha256::digest(pkg(id, version))));
    std::fs::write(&blob, b"corrupt blob").unwrap();
    let err = go().unwrap_err();
    assert_eq!(err.code, ErrorCode::Internal);
    assert!(err.message.contains("cannot store package"), "{err}");
    assert_unpublished();
    std::fs::remove_file(&blob).unwrap();

    let db = rusqlite::Connection::open(data.path().join("portal.db")).unwrap();
    db.execute_batch(&format!(
        "CREATE TRIGGER fail_bundle_result BEFORE INSERT ON portal_settings
         WHEN NEW.key = '{RESULT_KEY}' BEGIN SELECT RAISE(ABORT, 'bundle status unavailable'); END;"
    )).unwrap();
    let err = go().unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict, "{err}");
    assert_eq!(std::fs::read(&blob).unwrap(), pkg(id, version));
    assert_unpublished();
    assert!(rt.block_on(s.store.read(move |tx| origin_of(tx, id, version))).unwrap().is_none());

    db.execute_batch("DROP TRIGGER fail_bundle_result").unwrap();
    assert_eq!(go().unwrap().outcome, Outcome::Valid);
    assert_eq!(catalog_ids(&p, &op), vec!["com.acme.board", id]);
}

#[test]
fn concurrent_imports_recheck_the_bundle_version_after_staging() {
    let data = tempfile::tempdir().unwrap();
    let p = start_at(data.path(), false, vec![]);
    let (op, _) = p.register("admin@acme.test", "Admin", None);
    let key = SigningKey::from_bytes(&[7; 32]);
    let ids = ["com.acme.notes", "com.acme.board"];
    let version = "1.0.0";
    let [a, b] = ids.map(|id| write_bundle(&key, 1, NOW + DAY, "0.2.0", &[(id, version)], false, false));
    let s = p.portal.as_ref().unwrap().state();
    let blobs = ids.map(|id| s.blobs.join(hex::encode(Sha256::digest(pkg(id, version)))));

    // Block commits until both imports have verified against the same empty bundle state.
    let db = rusqlite::Connection::open(data.path().join("portal.db")).unwrap();
    db.execute_batch("BEGIN IMMEDIATE").unwrap();
    let unlock = async {
        tokio::time::timeout(Duration::from_secs(5), async {
            while !blobs.iter().all(|path| path.exists()) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }).await.expect("both bundles staged their blobs");
        db.execute_batch("COMMIT").unwrap();
    };
    let (a, b, ()) = p.rt.block_on(async {
        tokio::join!(run(&p, a.dir.path(), &key, "0.4.0", NOW), run(&p, b.dir.path(), &key, "0.4.0", NOW), unlock)
    });
    let outcomes = [a.unwrap().outcome, b.unwrap().outcome];
    let winner = match outcomes {
        [Outcome::Valid, Outcome::Superseded] => ids[0],
        [Outcome::Superseded, Outcome::Valid] => ids[1],
        _ => panic!("expected one accepted bundle and one superseded bundle, got {outcomes:?}"),
    };
    assert_eq!(catalog_ids(&p, &op), vec![winner]);
    let status = p.ok(p.get("/catalog/bundle", &op));
    assert_eq!(status["highestBundleVersion"], 1);
    assert_eq!(status["origins"].as_object().unwrap().len(), 1);
    assert_eq!(status["lastImport"]["outcome"], "superseded");
}

#[test]
fn the_operator_command_imports_into_a_stopped_portal_and_the_catalog_is_there_on_restart() {
    let data = tempfile::tempdir().unwrap();
    let key = SigningKey::from_bytes(&[7; 32]);
    {
        let p = start_at(data.path(), false, vec![]);
        p.register("admin@acme.test", "Admin", None);
    }
    let bundle = write_bundle(&key, 1, i64::MAX / 2, "0.0.1", &[("com.acme.notes", "1.0.0")], false, false);
    let hexkey = hex::encode(key.verifying_key().as_bytes());
    let r = mini_portal::catalog_bundle::import::import_bundle_dir(data.path(), bundle.dir.path(), &hexkey, "admin@acme.test");
    // The clock here is the real one, so only a bundle that has not expired is importable; this one has not.
    let r = r.unwrap();
    assert_eq!(r.outcome, Outcome::Valid, "{}", r.reason);

    let wrong = hex::encode(SigningKey::from_bytes(&[9; 32]).verifying_key().as_bytes());
    let newer = write_bundle(&key, 2, i64::MAX / 2, "0.0.1", &[("com.acme.board", "1.0.0")], false, false);
    let r = mini_portal::catalog_bundle::import::import_bundle_dir(data.path(), newer.dir.path(), &wrong, "admin@acme.test").unwrap();
    assert_eq!(r.outcome, Outcome::BrokenSignature);

    let p = start_at(data.path(), false, vec![]);
    let (tok, _) = p.register("sam@acme.test", "Sam", None);
    assert_eq!(catalog_ids(&p, &tok), vec!["com.acme.notes".to_string()]);
}
