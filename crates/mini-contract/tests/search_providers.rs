//! The bundled apps that declare a search provider (CONTRACT § 3.17) must pass the checks the host runs at install, and every
//! other bundled app must stay valid without one: the field is optional.

use mini_contract::Manifest;
use std::path::Path;

fn manifest(app: &str) -> Manifest {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps").join(app).join("manifest.json");
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))).unwrap_or_else(|e| panic!("{app}: {e}"))
}

#[test]
fn reader_and_moldable_declare_valid_providers() {
    for (app, action, param) in [("reader", "reader.library.search.v1", "path"), ("moldable", "moldable.search.v1", "page")] {
        let m = manifest(app);
        m.validate().unwrap_or_else(|e| panic!("{app}: {}", e.message));
        let s = m.search.as_ref().unwrap_or_else(|| panic!("{app} declares no search provider"));
        assert_eq!(s.action, action);
        assert_eq!(s.open.as_ref().map(|o| o.param.as_str()), Some(param));
    }
}

#[test]
fn apps_without_a_provider_stay_valid() {
    for app in ["notes", "files", "canvas", "editor"] {
        let m = manifest(app);
        assert!(m.search.is_none(), "{app}");
        m.validate().unwrap_or_else(|e| panic!("{app}: {}", e.message));
    }
}
