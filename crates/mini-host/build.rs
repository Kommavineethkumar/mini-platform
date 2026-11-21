// Rebuild when the embedded local catalog or shell build changes (include_dir does not track them), and write the catalog
// the host embeds (`MINI_LOCAL_CATALOG`).
//
// packages/catalog.json is committed; the packages/*.minipkg it describes are built here (`pnpm build`, gitignored). Release
// packaging packs both in one run, but in a checkout git can move catalog.json without the packages (a pull or merge that
// brings a repack, a revert of a local one), and the host then refuses to install those apps from the bundled catalogue:
// "The package does not match its catalog checksum." Every build warns when that is so.
//
// The `bundled-catalog-from-disk` feature is for this crate's tests only (its dev-dependency on itself turns it on; no binary
// does): the embedded catalog then carries the checksums of the packages actually embedded, so the tests do not depend on
// when the packages were last built. The host's check is the same in both.
use sha2::{Digest, Sha256};
use std::path::Path;

fn main() {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let mut packages = String::new();
    for (key, relative) in [("MINI_SHELL_DIST", "../../ui/shell/dist"), ("MINI_LOCAL_PACKAGES", "../../packages")] {
        println!("cargo:rerun-if-env-changed={key}");
        let path = std::env::var(key).unwrap_or_else(|_| format!("{manifest_dir}/{relative}"));
        println!("cargo:rustc-env={key}={path}");
        println!("cargo:rerun-if-changed={path}");
        if key == "MINI_LOCAL_PACKAGES" {
            println!("cargo:rerun-if-changed={path}/catalog.json");
            packages = path;
        }
    }
    let out = Path::new(&std::env::var("OUT_DIR").unwrap()).join("catalog.json");
    std::fs::write(&out, embedded_catalog(Path::new(&packages))).expect("write the embedded catalog");
    println!("cargo:rustc-env=MINI_LOCAL_CATALOG={}", out.display());
}

/// packages/catalog.json as it is (empty when there is none), or with checksums from the packages on disk for tests.
fn embedded_catalog(packages: &Path) -> Vec<u8> {
    let Ok(committed) = std::fs::read(packages.join("catalog.json")) else { return Vec::new() };
    let Ok(mut entries) = serde_json::from_slice::<Vec<serde_json::Value>>(&committed) else { return committed };
    let from_disk = std::env::var_os("CARGO_FEATURE_BUNDLED_CATALOG_FROM_DISK").is_some();
    let mut stale = Vec::new();
    for entry in &mut entries {
        let Some(id) = entry["packageId"].as_str().map(String::from) else { continue };
        let Ok(bytes) = std::fs::read(packages.join(format!("{id}.minipkg"))) else { continue };
        let sha = hex::encode(Sha256::digest(&bytes));
        if entry["sha256"].as_str() != Some(sha.as_str()) {
            stale.push(id);
            entry["sha256"] = sha.into();
            entry["size"] = bytes.len().into();
        }
    }
    if stale.is_empty() {
        return committed;
    }
    if from_disk {
        return serde_json::to_vec_pretty(&entries).expect("serialise the catalog");
    }
    println!(
        "cargo:warning=packages/catalog.json does not describe the packages built in packages/ ({}); this build refuses to \
         install them from the bundled catalogue. Run `pnpm build:apps` (or `node tools/pack-apps.mjs`) to pack them together.",
        stale.join(", ")
    );
    committed
}
