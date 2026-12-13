//! Compile-time embedded assets for Mini (shell bundle, bundled `.minipkg` directory,
//! local catalog JSON, and gzipped third-party licence notices).
//!
//! Kept in a tiny leaf crate so edits to `ui/`, `sdk/`, or `apps/` only recompile this crate
//! and relink `mini`, without recompiling `mini-host` or `mini-desktop`.

use include_dir::{include_dir, Dir};
use std::sync::OnceLock;

/// One file of the embedded shell (`MINI_SHELL_DIST`), stored gzipped unless gzip would not be smaller.
pub struct ShellFile {
    /// Relative to the shell's root, forward slashes.
    pub path: &'static str,
    /// The validator of the file's own bytes (`"` + 16 hex digits of their SHA-256 + `"`), whatever is sent.
    pub etag: &'static str,
    /// The file's own length.
    pub len: usize,
    pub gzip: bool,
    pub stored: &'static [u8],
    /// Lazily decoded plain bytes cache.
    pub plain: OnceLock<Option<Box<[u8]>>>,
}

include!(concat!(env!("OUT_DIR"), "/shell_files.rs"));

/// SHA-256 (64 lowercase hex chars) of the embedded shell, computed by build.rs.
pub const SHELL_BUILD_ID: &str = env!("MINI_SHELL_BUILD_ID");

/// Embedded local `.minipkg` directory.
pub static LOCAL_PACKAGES: Dir<'static> = include_dir!("$MINI_LOCAL_PACKAGES");

/// Embedded compact local catalog bytes.
pub const LOCAL_CATALOG: &[u8] = include_bytes!(env!("MINI_LOCAL_CATALOG"));

/// Embedded gzipped `third-party-licenses.json` bytes.
pub const THIRD_PARTY_LICENSES_GZ: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/third-party-licenses.json.gz"));

#[cfg(test)]
mod tests {
    use super::{LOCAL_CATALOG, LOCAL_PACKAGES};
    use sha2::{Digest, Sha256};

    #[test]
    fn embedded_catalog_matches_embedded_packages() {
        if LOCAL_CATALOG.is_empty() {
            assert_eq!(LOCAL_PACKAGES.files().count(), 0);
            return;
        }
        let entries: Vec<serde_json::Value> = serde_json::from_slice(LOCAL_CATALOG).unwrap();
        for entry in &entries {
            let id = entry["packageId"].as_str().unwrap();
            let package = LOCAL_PACKAGES.get_file(format!("{id}.minipkg")).expect("catalog package is embedded");
            assert_eq!(entry["sha256"].as_str().unwrap(), hex::encode(Sha256::digest(package.contents())));
            assert_eq!(entry["size"].as_u64().unwrap(), package.contents().len() as u64);
        }
    }
}
