//! Runtime registration of compile-time embedded assets (`ui/shell/dist`, `packages/*.minipkg`,
//! `packages/catalog.json`, `third-party-licenses.json.gz`).
//!
//! `mini` links `mini-assets` directly and registers it at startup so rebuilding JS/UI/apps only
//! recompiles the tiny `mini-assets` leaf crate and relinks `mini`, never recompiling `mini-host`.
//! `mini-host`'s own tests and examples enable the `embedded-assets` dev-feature so they get the
//! bundled assets automatically without explicit registration.

use include_dir::Dir;
use std::sync::OnceLock;

/// Reference to one file of the embedded shell table, stored gzipped unless gzip would not be smaller.
#[derive(Clone, Copy)]
pub struct ShellFileRef {
    /// Relative to the shell's root, forward slashes.
    pub path: &'static str,
    /// The validator of the file's own bytes (`"` + 16 hex digits of their SHA-256 + `"`), whatever is sent.
    pub etag: &'static str,
    /// The file's own length.
    pub len: usize,
    pub gzip: bool,
    pub stored: &'static [u8],
    /// Lazily decoded plain bytes cache.
    pub plain: &'static OnceLock<Option<Box<[u8]>>>,
}

/// Static asset bundle supplied by `mini-assets` (registered by `mini` or auto-wired in tests).
pub struct BundledAssets {
    pub shell_len: fn() -> usize,
    pub shell_get: fn(usize) -> Option<ShellFileRef>,
    pub shell_build_id: &'static str,
    pub local_packages: &'static Dir<'static>,
    pub local_catalog: &'static [u8],
    pub third_party_licenses_gz: &'static [u8],
}

static REGISTERED: OnceLock<BundledAssets> = OnceLock::new();
#[cfg(not(feature = "embedded-assets"))]
static EMPTY_DIR: Dir<'static> = Dir::new("", &[]);

/// Register the compile-time embedded assets before starting the host or reading notices/catalog.
/// Safe to call multiple times (only the first registration takes effect).
pub fn register_bundled_assets(assets: BundledAssets) {
    let _ = REGISTERED.set(assets);
}

#[cfg(feature = "embedded-assets")]
fn default_assets() -> BundledAssets {
    BundledAssets {
        shell_len: || mini_assets::SHELL.len(),
        shell_get: |idx| {
            mini_assets::SHELL.get(idx).map(|f| ShellFileRef {
                path: f.path,
                etag: f.etag,
                len: f.len,
                gzip: f.gzip,
                stored: f.stored,
                plain: &f.plain,
            })
        },
        shell_build_id: mini_assets::SHELL_BUILD_ID,
        local_packages: &mini_assets::LOCAL_PACKAGES,
        local_catalog: mini_assets::LOCAL_CATALOG,
        third_party_licenses_gz: mini_assets::THIRD_PARTY_LICENSES_GZ,
    }
}

#[cfg(not(feature = "embedded-assets"))]
fn default_assets() -> BundledAssets {
    BundledAssets {
        shell_len: || 0,
        shell_get: |_| None,
        shell_build_id: "",
        local_packages: &EMPTY_DIR,
        local_catalog: &[],
        third_party_licenses_gz: &[],
    }
}

pub(crate) fn bundled() -> &'static BundledAssets {
    REGISTERED.get_or_init(default_assets)
}
