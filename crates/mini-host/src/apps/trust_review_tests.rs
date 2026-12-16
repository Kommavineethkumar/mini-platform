//! What an install or an update must not do quietly (security review, batch 2):
//!
//! * L1: a verified signature is tied to the publisher the package names, or the review does not claim the name was
//!   checked; a key on a package that names another publisher is refused.
//! * L2: an install records what was verified; replacing a signed app with an unsigned package, or one signed with
//!   another key, waits for the person and says so, on the install path and on the update path alike.
//! * M4: an app from outside Mini that declares a search provider is shown to the person first: it sees what they type.

use super::*;
use crate::updates::{begin_update, UpdateOutcome};
use crate::HostBuilder;
use ed25519_dalek::{Signer, SigningKey};
use mini_trust::package::PublisherKeys;
use std::io::Write;

fn signer(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

/// A host that was given three keys: `acme-key` and `acme-key-2` tied to the publisher `com.acme`, and `loose-key`
/// tied to nobody (the old `keyid=hex` form).
fn host() -> (tempfile::TempDir, crate::Host) {
    let keys = [("acme-key".to_string(), signer(1).verifying_key()), ("acme-key-2".to_string(), signer(2).verifying_key()), ("loose-key".to_string(), signer(3).verifying_key())].into_iter().collect();
    let tied = [("acme-key".to_string(), "com.acme".to_string()), ("acme-key-2".to_string(), "com.acme".to_string())].into_iter().collect();
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).publishers(PublisherKeys::with_publishers(keys, tied).unwrap()).build().unwrap();
    (dir, host)
}

fn user() -> Scope {
    Scope { kind: ScopeKind::User, id: None }
}

fn manifest(id: &str, publisher: &str, version: &str) -> Value {
    json!({
        "schema": "mini.app/v1", "id": id, "name": "Ledger", "version": version, "publisher": { "id": publisher, "name": "Acme Corp" },
        "description": "x", "entry": { "ui": "ui/index.html", "worker": "worker.js" }, "icon": "icon.svg",
        "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
        "actions": [{ "id": "ledger.find.v1", "title": "Find", "sideEffect": "none", "handler": "worker", "input": { "type": "object", "properties": { "query": { "type": "string" } } } }],
    })
}

fn zip_of(files: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default();
        for (name, body) in files {
            zip.start_file(*name, opts).unwrap();
            zip.write_all(body).unwrap();
        }
        zip.finish().unwrap();
    }
    buf
}

fn files(m: &Value) -> Vec<(&'static str, Vec<u8>)> {
    vec![("manifest.json", m.to_string().into_bytes()), ("ui/index.html", b"<!doctype html>".to_vec()), ("worker.js", b"export default {}".to_vec()), ("icon.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec())]
}

fn unsigned(m: &Value) -> Vec<u8> {
    zip_of(&files(m))
}

/// The package with the `signature.json` that `mini app sign --key-id <key_id>` writes.
fn signed(m: &Value, key_id: &str, key: &SigningKey) -> Vec<u8> {
    let mut all = files(m);
    let content = release_signature::inspect_package_content(zip_of(&all)).unwrap();
    let sig = key.sign(&mini_trust::root::package_signature_payload(content.digest));
    all.push(("signature.json", serde_json::to_vec(&json!([{ "keyid": key_id, "sig": hex::encode(sig.to_bytes()) }])).unwrap()));
    zip_of(&all)
}

fn install(state: &HostState, bytes: Vec<u8>) -> MiniResult<(InstallOutcome, Value)> {
    begin_install_described(state, bytes, user(), "file", false, false, InstallOptions::default())
}

fn installed(state: &HostState, bytes: Vec<u8>) -> (InstalledApp, Value) {
    match install(state, bytes).unwrap() {
        (InstallOutcome::Installed(app), signature) => (*app, signature),
        (InstallOutcome::Review(r), _) => panic!("waited for a review: {r}"),
    }
}

fn review(state: &HostState, bytes: Vec<u8>) -> Value {
    match install(state, bytes).unwrap() {
        (InstallOutcome::Review(r), _) => r,
        (InstallOutcome::Installed(app), _) => panic!("{} {} installed without a review", app.id, app.version),
    }
}

fn reason(e: &MiniError) -> Option<String> {
    e.detail.as_ref().and_then(|d| d["reason"].as_str()).map(String::from)
}

fn version_of(state: &HostState, id: &str) -> Option<String> {
    state.store.app_get(id, &user()).unwrap().map(|a| a.version)
}

// ---------------------------------------------------------------- L1: the signature and the publisher shown

#[test]
fn a_key_tied_to_the_publisher_the_package_names_is_said_to_be_that_publishers() {
    let (_d, h) = host();
    let (app, signature) = installed(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.0.0"), "acme-key", &signer(1)));
    assert_eq!(app.version, "1.0.0");
    assert_eq!(signature["state"], "verified");
    assert_eq!(signature["keyId"], "acme-key");
    assert_eq!(signature["publisherChecked"], true);
    assert_eq!(signature["publisherId"], "com.acme");
    assert_eq!(signature["line"], "Signed with the key this Mini has for the publisher com.acme.");
}

#[test]
fn a_known_key_on_a_package_that_names_another_publisher_is_refused() {
    let (_d, h) = host();
    // Acme's real key, on a package that says it is from someone else: the signature verifies, the name is not Acme's.
    for publisher in ["dev.other", "com.acme.evil", "com.acm"] {
        let e = install(&h.state, signed(&manifest("org.other.ledger", publisher, "1.0.0"), "acme-key", &signer(1))).err().expect("refused");
        assert_eq!(reason(&e).as_deref(), Some("signature_publisher_mismatch"), "{publisher}: {e:?}");
        assert!(e.message.contains("was not installed"), "{}", e.message);
    }
    assert_eq!(version_of(&h.state, "org.other.ledger"), None);
}

#[test]
fn a_key_tied_to_no_publisher_never_makes_the_publisher_name_checked() {
    let (_d, h) = host();
    let (_, signature) = installed(&h.state, signed(&manifest("org.whoever.ledger", "org.whoever", "1.0.0"), "loose-key", &signer(3)));
    assert_eq!(signature["state"], "verified");
    assert_eq!(signature["keyId"], "loose-key");
    assert_eq!(signature["publisherChecked"], false, "{signature}");
    assert!(signature.get("publisherId").is_none(), "{signature}");
    // The sentence says what was checked (the bytes, against a key) and what was not (who the publisher is).
    assert_eq!(signature["line"], "Signed with a key this Mini knows (loose-key). The key is not tied to a publisher, so Mini did not check the publisher named here.");
}

#[test]
fn the_built_in_list_takes_a_publisher_after_the_key_and_still_reads_the_old_form() {
    let a = hex::encode(signer(1).verifying_key().to_bytes());
    let b = hex::encode(signer(2).verifying_key().to_bytes());
    let keys = release_signature::parse_publishers(&format!("acme-key={a}@com.acme, loose-key={b}")).unwrap();
    assert!(keys.knows("acme-key") && keys.knows("loose-key"));
    assert_eq!(keys.publisher_of("acme-key"), Some("com.acme"));
    assert_eq!(keys.publisher_of("loose-key"), None);
    // One bad entry still voids the list.
    for bad in [format!("acme-key={a}@"), format!("acme-key={a}@com acme"), format!("acme-key={a}@com.acme@again"), format!("acme-key={a}@com.acme,acme-key={b}")] {
        assert!(release_signature::parse_publishers(&bad).is_none(), "{bad}");
    }
}

// ---------------------------------------------------------------- L2: a signed app is not replaced quietly

#[test]
fn replacing_a_signed_app_with_an_unsigned_file_waits_and_says_so() {
    let (_d, h) = host();
    installed(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.0.0"), "acme-key", &signer(1)));
    // Same id and publisher id, written by anyone: before, this installed over the signed app with no question.
    let r = review(&h.state, unsigned(&manifest("com.acme.ledger", "com.acme", "1.0.1")));
    assert_eq!(version_of(&h.state, "com.acme.ledger").as_deref(), Some("1.0.0"), "nothing changes until the person answers");
    assert_eq!(r["signatureChange"]["from"], "verified");
    assert_eq!(r["signatureChange"]["to"], "unsigned");
    assert_eq!(r["signatureChange"]["keyId"], "acme-key");
    let warning = r["warning"].as_str().unwrap();
    assert!(warning.contains("was signed") && warning.contains("This package is not signed"), "{warning}");
    // The person may still go on.
    confirm_install(&h.state, r["id"].as_str().unwrap(), &[]).unwrap();
    assert_eq!(version_of(&h.state, "com.acme.ledger").as_deref(), Some("1.0.1"));
    // What is installed now is unsigned: a further unsigned file changes nothing about that and is not asked about.
    installed(&h.state, unsigned(&manifest("com.acme.ledger", "com.acme", "1.0.2")));
}

#[test]
fn replacing_a_signed_app_with_one_signed_by_another_key_waits_and_says_so() {
    let (_d, h) = host();
    installed(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.0.0"), "acme-key", &signer(1)));
    // The same key again: nothing to ask.
    installed(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.0.1"), "acme-key", &signer(1)));
    // Another key, even one this Mini has for the same publisher: said, and waited for.
    let r = review(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.0.2"), "acme-key-2", &signer(2)));
    assert_eq!(r["signatureChange"], json!({ "from": "verified", "keyId": "acme-key", "to": "verified", "newKeyId": "acme-key-2" }));
    assert!(r["warning"].as_str().unwrap().contains("a different key (acme-key-2)"), "{r}");
    // A key this Mini does not know: nothing about it could be checked.
    let r = review(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.0.3"), "stranger", &signer(9)));
    assert_eq!(r["signatureChange"]["to"], "unknown");
    assert!(r["warning"].as_str().unwrap().contains("a key this Mini does not know"), "{r}");
    assert_eq!(version_of(&h.state, "com.acme.ledger").as_deref(), Some("1.0.1"));
}

#[test]
fn saying_yes_ahead_of_time_does_not_skip_the_question_about_a_dropped_signature() {
    let (_d, h) = host();
    installed(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.0.0"), "acme-key", &signer(1)));
    // `auto_accept` is `mini app install --yes` and managed installs: it accepts permissions, not a change of signer.
    let out = begin_install_described(&h.state, unsigned(&manifest("com.acme.ledger", "com.acme", "1.0.1")), user(), "file", false, true, InstallOptions::default()).unwrap();
    assert!(matches!(out.0, InstallOutcome::Review(_)), "installed over a signed app unasked");
    assert_eq!(version_of(&h.state, "com.acme.ledger").as_deref(), Some("1.0.0"));
}

#[test]
fn the_update_path_makes_the_same_judgement() {
    let (_d, h) = host();
    installed(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.0.0"), "acme-key", &signer(1)));
    // An unsigned update of a signed app: a click gets the review, a background update does not go through.
    let update = unsigned(&manifest("com.acme.ledger", "com.acme", "1.1.0"));
    let e = begin_update(&h.state, update.clone(), user(), "file", true).err().expect("an automatic update must wait");
    assert_eq!(reason(&e).as_deref(), Some("needs_review"), "{e:?}");
    match begin_update(&h.state, update, user(), "file", false).unwrap() {
        UpdateOutcome::Review(r) => {
            assert_eq!(r["signatureChange"]["to"], "unsigned");
            assert!(r["warning"].as_str().unwrap().contains("This package is not signed"), "{r}");
        }
        UpdateOutcome::Updated(app) => panic!("updated to {} over a signed app unasked", app.version),
    }
    assert_eq!(version_of(&h.state, "com.acme.ledger").as_deref(), Some("1.0.0"));
    // A signed update whose files were changed after signing is refused here too (the update path did not look before).
    let m = manifest("com.acme.ledger", "com.acme", "1.2.0");
    let mut all = files(&m);
    let content = release_signature::inspect_package_content(zip_of(&all)).unwrap();
    let sig = signer(1).sign(&mini_trust::root::package_signature_payload(content.digest));
    all[1].1 = b"<p>not what was signed</p>".to_vec();
    all.push(("signature.json", serde_json::to_vec(&json!([{ "keyid": "acme-key", "sig": hex::encode(sig.to_bytes()) }])).unwrap()));
    let e = begin_update(&h.state, zip_of(&all), user(), "file", false).err().expect("refused");
    assert_eq!(reason(&e).as_deref(), Some("signature_mismatch"), "{e:?}");
    // The same key: the update goes through as it always did, and stays recorded as signed.
    match begin_update(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.3.0"), "acme-key", &signer(1)), user(), "file", false).unwrap() {
        UpdateOutcome::Updated(app) => assert_eq!(app.version, "1.3.0"),
        UpdateOutcome::Review(r) => panic!("an update signed with the same key waited: {r}"),
    }
    let kept = release_signature::recorded(&h.state, &h.state.store.app_get("com.acme.ledger", &user()).unwrap().unwrap()).expect("the install records its signature");
    assert_eq!((kept.state.as_str(), kept.key_id.as_deref()), ("verified", Some("acme-key")));
}

#[test]
fn uninstalling_forgets_what_was_recorded() {
    let (_d, h) = host();
    let (app, _) = installed(&h.state, signed(&manifest("com.acme.ledger", "com.acme", "1.0.0"), "acme-key", &signer(1)));
    assert!(release_signature::recorded(&h.state, &app).is_some());
    uninstall(&h.state, "com.acme.ledger", &user(), true).unwrap();
    assert!(release_signature::recorded(&h.state, &app).is_none());
    // A fresh install of an unsigned package with that id is then an ordinary install.
    installed(&h.state, unsigned(&manifest("com.acme.ledger", "com.acme", "2.0.0")));
}

// ---------------------------------------------------------------- M4: an app that sees what is typed in search

fn with_search(mut m: Value) -> Value {
    m["search"] = json!({ "action": "ledger.find.v1", "label": "Ledger lines" });
    m
}

#[test]
fn an_app_from_outside_mini_that_declares_search_is_reviewed_first() {
    let (_d, h) = host();
    // It asks for no permission, so without the search provider it installs at once.
    let r = review(&h.state, unsigned(&with_search(manifest("org.other.ledger", "org.other", "1.0.0"))));
    assert_eq!(r["search"]["line"], "Sees what you type in Mini's search.");
    assert_eq!(version_of(&h.state, "org.other.ledger"), None);
    confirm_install(&h.state, r["id"].as_str().unwrap(), &[]).unwrap();
    // Installing the same thing again, or a version that still has it: the person already saw the line.
    installed(&h.state, unsigned(&with_search(manifest("org.other.ledger", "org.other", "1.0.1"))));
}

#[test]
fn an_update_that_adds_a_search_provider_is_reviewed_and_never_goes_through_by_itself() {
    let (_d, h) = host();
    installed(&h.state, unsigned(&manifest("org.other.ledger", "org.other", "1.0.0")));
    let update = unsigned(&with_search(manifest("org.other.ledger", "org.other", "1.1.0")));
    let e = begin_update(&h.state, update.clone(), user(), "file", true).err().expect("an automatic update must wait");
    assert_eq!(reason(&e).as_deref(), Some("needs_review"), "{e:?}");
    match begin_update(&h.state, update.clone(), user(), "file", false).unwrap() {
        UpdateOutcome::Review(r) => assert_eq!(r["search"]["line"], "Sees what you type in Mini's search."),
        UpdateOutcome::Updated(app) => panic!("{} now sees the search without anyone being told", app.version),
    }
    assert_eq!(version_of(&h.state, "org.other.ledger").as_deref(), Some("1.0.0"));
    // The install path asks the same of a newer file.
    let r = review(&h.state, update);
    assert_eq!(r["search"]["line"], "Sees what you type in Mini's search.");
}

#[test]
fn what_came_with_mini_is_not_asked_about_its_search() {
    let next = parse_package(unsigned(&with_search(manifest("org.other.ledger", "org.other", "1.0.0")))).unwrap().manifest;
    let plain = parse_package(unsigned(&manifest("org.other.ledger", "org.other", "1.0.0"))).unwrap().manifest;
    assert!(search_new(None, &next) && search_new(Some(&plain), &next));
    assert!(!search_new(Some(&next), &next) && !search_new(None, &plain) && !search_new(Some(&next), &plain));
    assert!(search_review(&next, "file").is_some() && search_review(&next, "portal:acct_1").is_some());
    assert!(search_review(&next, "local").is_none(), "the bundled catalogue is Mini's own");
    assert!(search_review(&plain, "file").is_none());
}
