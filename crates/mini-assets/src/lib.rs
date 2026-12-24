//! Compile-time embedded assets for Mini (shell bundle, bundled `.minipkg` directory,
//! local catalog JSON, and gzipped third-party licence notices).
//!
//! Kept in a tiny leaf crate so edits to `ui/`, `sdk/`, or `apps/` only recompile this crate
//! and relink `mini`, without recompiling `mini-host` or `mini-desktop`.

use std::sync::OnceLock;

// The cutting half runs in build.rs; only `join` is needed here, outside tests.
#[cfg_attr(not(test), allow(dead_code))]
mod pieces;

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

/// One bundled `.minipkg`, as the pieces it is made of (`pieces.rs`): files that several packages share are embedded once.
pub struct LocalPackage {
    /// The package id: the file's name without `.minipkg`.
    pub id: &'static str,
    pieces: &'static [(u32, u32)],
}

impl LocalPackage {
    /// The package's bytes, exactly as it was packed.
    pub fn bytes(&self) -> Vec<u8> {
        pieces::join(PIECES, self.pieces)
    }
}

static PIECES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/packages.bin"));

include!(concat!(env!("OUT_DIR"), "/packages.rs"));

/// The bundled package with this id.
pub fn local_package(id: &str) -> Option<&'static LocalPackage> {
    LOCAL_PACKAGES.binary_search_by(|p| p.id.cmp(id)).ok().map(|i| &LOCAL_PACKAGES[i])
}

/// The local catalog, compact and gzipped (empty when there is none).
pub const LOCAL_CATALOG_GZ: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/catalog.json.gz"));

/// Embedded gzipped `third-party-licenses.json` bytes.
pub const THIRD_PARTY_LICENSES_GZ: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/third-party-licenses.json.gz"));

#[cfg(test)]
mod tests {
    use super::pieces::{join, Pieces};
    use super::{local_package, LOCAL_CATALOG_GZ, LOCAL_PACKAGES, PIECES};
    use sha2::{Digest, Sha256};

    #[test]
    fn every_package_comes_back_byte_for_byte() {
        if LOCAL_CATALOG_GZ.is_empty() {
            assert!(LOCAL_PACKAGES.is_empty());
            return;
        }
        let entries: Vec<serde_json::Value> = serde_json::from_reader(flate2::read::GzDecoder::new(LOCAL_CATALOG_GZ)).unwrap();
        assert_eq!(entries.len(), LOCAL_PACKAGES.len());
        for entry in &entries {
            let package = local_package(entry["packageId"].as_str().unwrap()).expect("catalog package is embedded").bytes();
            assert_eq!(entry["sha256"].as_str().unwrap(), hex::encode(Sha256::digest(&package)));
            assert_eq!(entry["size"].as_u64().unwrap(), package.len() as u64);
        }
        assert!(local_package("dev.mini.nothing").is_none());
    }

    #[test]
    fn what_packages_share_is_embedded_once() {
        let whole: usize = LOCAL_PACKAGES.iter().map(|p| p.bytes().len()).sum();
        if LOCAL_PACKAGES.len() > 1 {
            assert!(PIECES.len() < whole, "{} bytes of pieces for {whole} bytes of packages", PIECES.len());
        }
    }

    /// A stored (uncompressed) zip with these files, as small as the format allows.
    fn zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let (mut out, mut central) = (Vec::new(), Vec::new());
        for (name, data) in files {
            let (at, len, n) = (out.len() as u32, data.len() as u32, name.len() as u16);
            let sizes = [[0; 4], len.to_le_bytes(), len.to_le_bytes()].concat();
            out.extend([&b"PK\x03\x04"[..], &[0; 10], &sizes, &n.to_le_bytes(), &[0; 2], name.as_bytes(), data].concat());
            central.extend([&b"PK\x01\x02"[..], &[0; 12], &sizes, &n.to_le_bytes(), &[0; 12], &at.to_le_bytes(), name.as_bytes()].concat());
        }
        let (at, count) = (out.len() as u32, files.len() as u16);
        let end = [&b"PK\x05\x06"[..], &[0; 4], &count.to_le_bytes(), &count.to_le_bytes(), &(central.len() as u32).to_le_bytes(), &at.to_le_bytes(), &[0; 2]].concat();
        [out, central, end].concat()
    }

    #[test]
    fn a_shared_file_is_stored_once_whatever_its_name_and_place() {
        let shared = [7u8; 5000];
        let a = zip(&[("ui/chunk.js", &shared), ("manifest.json", b"a")]);
        let b = zip(&[("manifest.json", b"another manifest"), ("ui/other.js", &shared)]);
        let mut pieces = Pieces::default();
        let (pa, pb) = (pieces.add(&a), pieces.add(&b));
        assert!(pieces.data.len() < 6000, "{}", pieces.data.len());
        assert_eq!((join(&pieces.data, &pa), join(&pieces.data, &pb)), (a, b));
    }

    #[test]
    fn what_is_not_a_plain_zip_is_kept_whole() {
        let mut damaged = zip(&[("a", &[1; 300]), ("b", &[2; 300])]);
        let end = damaged.len();
        damaged[end - 6..end - 2].copy_from_slice(&u32::MAX.to_le_bytes());
        for odd in [&b"not a zip"[..], b"", &damaged, &[b"PK\x05\x06".as_slice(), &[0xff; 18]].concat()] {
            let mut pieces = Pieces::default();
            let cut = pieces.add(odd);
            assert!(cut.len() <= 1);
            assert_eq!(join(&pieces.data, &cut), odd);
        }
    }
}
