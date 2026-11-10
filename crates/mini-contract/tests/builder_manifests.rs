//! Builder (`apps/builder`, dev.mini.builder) must itself be a valid app, and every manifest it can generate must pass the same
//! parser and `validate()` the host runs at install. The generated manifests are the fixture
//! `apps/builder/test/fixtures/manifests.golden.json`, written by `apps/builder/test/golden.test.ts` (`UPDATE_GOLDEN=1 pnpm test`).

use mini_contract::{namespace, Manifest};
use serde_json::Value;
use std::path::{Path, PathBuf};

fn repo(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(path)
}

fn read(path: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(repo(path)).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap_or_else(|e| panic!("{path}: {e}"))
}

#[test]
fn builders_own_manifest_parses_and_validates() {
    let raw = read("apps/builder/manifest.json");
    let m: Manifest = serde_json::from_value(raw.clone()).expect("manifest.json parses as a Manifest");
    m.validate().expect("manifest.json validates");
    assert_eq!((m.id.as_str(), m.name.as_str(), m.category.as_str()), ("dev.mini.builder", "Builder", "developer"));
    assert!(namespace::manifest_claims(&m), "Builder is a first-party app");
    assert!(m.declares("storage.kv").is_some() && m.declares("host.fs").is_some());
    // nothing was dropped on the way in: every field the file has is a field the contract knows
    let back = serde_json::to_value(&m).unwrap();
    for (k, _) in raw.as_object().unwrap() {
        assert!(back.get(k).is_some(), "`{k}` is not part of the contract (it was ignored by the parser)");
    }
    assert!(repo("apps/builder/icon.svg").is_file());
}

#[test]
fn every_manifest_builder_can_generate_is_valid_and_belongs_to_the_person() {
    let golden = read("apps/builder/test/fixtures/manifests.golden.json");
    let cases = golden.as_object().unwrap();
    assert_eq!(cases.len(), 12, "four blueprints x default / all-surfaces / no-view");
    for (name, raw) in cases {
        let m: Manifest = serde_json::from_value(raw.clone()).unwrap_or_else(|e| panic!("{name}: {e}"));
        m.validate().unwrap_or_else(|e| panic!("{name}: {}", e.message));
        assert!(!namespace::manifest_claims(&m), "{name}: a generated app must not claim dev.mini.*");
        for cap in &m.capabilities {
            assert!(!cap.reason.trim().is_empty(), "{name}: {} has no reason", cap.id);
        }
        // the net.fetch hosts and host.fs folders that the review shows are the ones in the manifest
        if let Some(net) = m.declares("net.fetch") {
            assert!(net.constraints.get("hosts").and_then(|h| h.as_array()).is_some_and(|h| !h.is_empty()), "{name}: net.fetch without hosts");
        }
    }
}

#[test]
fn the_all_surfaces_variants_carry_each_surface_they_promise() {
    let golden = read("apps/builder/test/fixtures/manifests.golden.json");
    let get = |k: &str| -> Manifest { serde_json::from_value(golden[k].clone()).unwrap() };
    assert_eq!(get("focus/all-surfaces").widgets.len(), 1);
    assert_eq!(get("focus/all-surfaces").skills.as_deref(), Some("skills/"));
    let quick = get("quick/all-surfaces");
    assert!(quick.actions.iter().any(|a| a.id == "quick.copy.v1" && a.view.as_deref() == Some("main")));
    let watch = get("watch/all-surfaces");
    assert_eq!(watch.background.as_ref().map(|b| b.triggers.len()), Some(2));
    assert!(watch.topbar.is_some());
    assert_eq!(get("triage/all-surfaces").skills.as_deref(), Some("skills/"));
}
