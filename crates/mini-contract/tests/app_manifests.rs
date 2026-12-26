//! Every built-in app's manifest (`apps/*/manifest.json`) must pass the same parser and `validate()` the host runs at install.
//! Two apps edited at the same time can each be right and still merge into a manifest Mini refuses: then the app is missing
//! from Mini, and nothing else says so.

use mini_contract::Manifest;
use std::path::Path;

#[test]
fn every_built_in_app_can_be_installed() {
    let apps = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps");
    let (mut seen, mut bad) = (0, Vec::new());
    for dir in std::fs::read_dir(&apps).expect("apps/ is there") {
        let file = dir.unwrap().path().join("manifest.json");
        let Ok(text) = std::fs::read_to_string(&file) else { continue };
        seen += 1;
        let result = serde_json::from_str::<Manifest>(&text).map_err(|e| e.to_string()).and_then(|m| m.validate().map_err(|e| e.message));
        if let Err(why) = result {
            bad.push(format!("{}: {why}", file.strip_prefix(&apps).unwrap().display()));
        }
    }
    assert!(seen > 30, "only {seen} manifests found");
    assert!(bad.is_empty(), "Mini would refuse to install:\n{}", bad.join("\n"));
}
