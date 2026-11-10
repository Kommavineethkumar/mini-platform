use mini_host::apps::{is_bundled_package, local_package_bytes, parse_package, InstallOptions};

#[test]
fn express_option_is_explicit_and_bundled_package_is_identified_by_hash() {
    let default: InstallOptions = serde_json::from_str("{}").unwrap();
    let express: InstallOptions = serde_json::from_str(r#"{"trustFirstParty":true}"#).unwrap();
    assert!(!default.trust_first_party);
    assert!(express.trust_first_party);
    let package = parse_package(local_package_bytes("dev.mini.notes").unwrap()).unwrap();
    assert!(is_bundled_package(&package.sha256));
    assert!(!is_bundled_package(&"0".repeat(64)));
}
