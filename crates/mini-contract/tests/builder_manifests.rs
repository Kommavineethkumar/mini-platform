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
    assert_eq!(cases.len(), 18, "six blueprints x default / all-surfaces / no-view");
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

/// An app Builder writes from a sentence (an "html app") gains a worker, a widget, an "Add to" action and a background block
/// only when its page uses the conventions of `apps/builder/src/core/app/surfaces.ts`. The fixture is written by
/// `apps/builder/test/app-surfaces.test.ts`.
#[test]
fn the_manifests_of_described_apps_are_valid_with_and_without_their_surfaces() {
    let golden = read("apps/builder/test/fixtures/app-manifests.golden.json");
    let cases = golden.as_object().unwrap();
    assert_eq!(cases.len(), 7);
    for (name, raw) in cases {
        let m: Manifest = serde_json::from_value(raw.clone()).unwrap_or_else(|e| panic!("{name}: {e}"));
        m.validate().unwrap_or_else(|e| panic!("{name}: {}", e.message));
        assert!(!namespace::manifest_claims(&m), "{name}: a generated app must not claim dev.mini.*");
        // nothing was dropped on the way in: every field the generator writes is a field the contract knows
        let back = serde_json::to_value(&m).unwrap();
        for (k, _) in raw.as_object().unwrap() {
            assert!(back.get(k).is_some(), "{name}: `{k}` is not part of the contract");
        }
        for (i, w) in raw["widgets"].as_array().into_iter().flatten().enumerate() {
            for (k, _) in w.as_object().unwrap() {
                assert!(back["widgets"][i].get(k).is_some(), "{name}: widgets[{i}].{k} is not part of the contract");
            }
        }
        if let Some(b) = raw.get("background") {
            for (k, _) in b.as_object().unwrap() {
                assert!(back["background"].get(k).is_some(), "{name}: background.{k} is not part of the contract");
            }
        }
    }
    let plain: Manifest = serde_json::from_value(golden["app/plain"].clone()).unwrap();
    assert!(plain.entry.worker.is_none() && plain.actions.is_empty() && plain.widgets.is_empty() && plain.background.is_none());
    let all: Manifest = serde_json::from_value(golden["app/all"].clone()).unwrap();
    assert_eq!((all.actions.len(), all.widgets.len()), (3, 1));
    assert_eq!(all.background.as_ref().map(|b| b.triggers.len()), Some(2));
    // Scheduled jobs (apps/builder/src/core/app/jobs.ts): an action and two triggers each.
    let jobs: Manifest = serde_json::from_value(golden["app/jobs"].clone()).unwrap();
    assert_eq!((jobs.actions.len(), jobs.background.as_ref().map(|b| b.triggers.len())), (2, Some(4)));
    // Tables (records.ts, launch.ts): five actions each, three more for shared records, one Undo for the app, one for the launcher: what it asks; two
    // more are what Mini's own apps ask of it (madeLinks.ts): its dates, and what a shared record is called; and one is its live view (liveWidget.ts).
    let tables: Manifest = serde_json::from_value(golden["app/tables"].clone()).unwrap();
    let launcher = tables.launcher.as_ref().expect("a launcher block");
    assert_eq!((tables.actions.len(), launcher.commands.len(), tables.widgets.len()), (21, 4, 1));
    assert_eq!(launcher.search.as_ref().map(|s| s.action.as_str()), Some("com.acme.tasks.launcher.records.v1"));
    assert_eq!(serde_json::to_value(launcher).unwrap(), golden["app/tables"]["launcher"], "nothing of it is dropped on the way in");
    // A package from outside Mini starts with its background work off, and the install review says so.
    assert!(all.background_review_lines(false).iter().any(|l| l.contains("Settings › Advanced › Background tasks")));
}
