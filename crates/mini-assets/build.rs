// Embed the built shell (`ui/shell/dist`), local app packages (`packages/.local/*.minipkg` + `catalog.json`),
// and `third-party-licenses.json` in this small leaf crate so JS/UI/app rebuilds never recompile
// `mini-host` (130k+ LOC) or `mini-desktop`.
//
// Staleness: emits `cargo:rerun-if-changed` for every directory AND every file recursively under
// `MINI_SHELL_DIST` and `MINI_LOCAL_PACKAGES`, so in-place file edits inside subdirectories always
// trigger a rebuild (directory-only directives miss nested in-place updates).
//
// Speed & disk:
// - `.minipkg` files are synced into `OUT_DIR/packages` via hardlinks (falling back to copy across
//   filesystems), using 0 extra bytes on disk and <1ms for unchanged packages.
// - Shell files are gzipped using a content-addressed cache under `OUT_DIR/shell-gz-cache` so
//   unchanged assets are never re-compressed. Release builds keep `Compression::best()` (preserving
//   the <=25 MiB binary budget); non-release builds use `Compression::fast()`.
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let out_dir = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let is_release = std::env::var("PROFILE").as_deref() == Ok("release");
    let mut stat_cache = StatHashCache::load(&out_dir.join("stat-cache.tsv"));

    let mut packages = String::new();
    for (key, relative) in [("MINI_SHELL_DIST", "../../ui/shell/dist"), ("MINI_LOCAL_PACKAGES", "../../packages/.local")] {
        println!("cargo:rerun-if-env-changed={key}");
        let path = std::env::var(key).unwrap_or_else(|_| format!("{manifest_dir}/{relative}"));
        let root = Path::new(&path);
        println!("cargo:rerun-if-changed={path}");
        if key == "MINI_SHELL_DIST" {
            println!("cargo:rustc-env={key}={path}");
            let files = shell_files(root, &mut stat_cache);
            println!("cargo:rustc-env=MINI_SHELL_BUILD_ID={}", shell_build_id(&files));
            write_shell_table(&files, &out_dir, is_release);
        }
        if key == "MINI_LOCAL_PACKAGES" {
            let catalog = root.join("catalog.json");
            println!("cargo:rerun-if-changed={}", catalog.display());
            println!("cargo:rustc-env={key}={}", stage_packages(root, &out_dir).display());
            packages = path;
        }
    }

    let out = out_dir.join("catalog.json");
    write_if_changed(&out, &embedded_catalog(Path::new(&packages), &mut stat_cache));
    println!("cargo:rustc-env=MINI_LOCAL_CATALOG={}", out.display());

    let licences = format!("{manifest_dir}/../../third-party-licenses.json");
    println!("cargo:rerun-if-changed={licences}");
    let json = std::fs::read(&licences).expect("read third-party-licenses.json");
    let lic_gz = gzip_cached(&json, &out_dir, is_release);
    write_if_changed(&out_dir.join("third-party-licenses.json.gz"), &lic_gz);
    stat_cache.save(&out_dir.join("stat-cache.tsv"));
}

/// Stat-accelerated SHA-256 cache (`path -> (mtime_ns, len, sha256_hex)`) kept in `OUT_DIR`.
/// Avoids re-reading & re-hashing unchanged `.minipkg` and shell files across incremental builds.
struct StatHashCache {
    prev: HashMap<String, (u128, u64, String)>,
    next: HashMap<String, (u128, u64, String)>,
    dirty: bool,
}

impl StatHashCache {
    fn load(path: &Path) -> Self {
        let mut prev = HashMap::new();
        if let Ok(text) = std::fs::read_to_string(path) {
            for line in text.lines() {
                let mut parts = line.splitn(4, '\t');
                if let (Some(mt), Some(len), Some(sha), Some(p)) =
                    (parts.next(), parts.next(), parts.next(), parts.next())
                {
                    if let (Ok(mt), Ok(len)) = (mt.parse::<u128>(), len.parse::<u64>()) {
                        prev.insert(p.to_string(), (mt, len, sha.to_string()));
                    }
                }
            }
        }
        Self { prev, next: HashMap::new(), dirty: false }
    }

    fn hash_file(&mut self, path: &Path) -> std::io::Result<String> {
        let meta = std::fs::metadata(path)?;
        let len = meta.len();
        let mt = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_nanos());
        let key = path.to_string_lossy().to_string();
        if let Some((pmt, plen, psha)) = self.prev.get(&key) {
            if *pmt == mt && *plen == len {
                let sha = psha.clone();
                self.next.insert(key, (mt, len, sha.clone()));
                return Ok(sha);
            }
        }
        self.dirty = true;
        let raw = std::fs::read(path)?;
        let sha = hex::encode(Sha256::digest(&raw));
        self.next.insert(key, (mt, len, sha.clone()));
        Ok(sha)
    }

    fn save(&self, path: &Path) {
        if !self.dirty && self.next.len() == self.prev.len() {
            return;
        }
        let mut out = String::with_capacity(self.next.len() * 128);
        for (p, (mt, len, sha)) in &self.next {
            let _ = writeln!(out, "{mt}\t{len}\t{sha}\t{p}");
        }
        write_if_changed(path, out.as_bytes());
    }
}

/// Syncs just the `*.minipkg` files into `OUT_DIR/packages`, which is what `LOCAL_PACKAGES` embeds.
/// Uses hardlinks when possible (0 extra disk space, instant) and removes stale staged packages.
fn stage_packages(packages: &Path, out_dir: &Path) -> PathBuf {
    let staged = out_dir.join("packages");
    std::fs::create_dir_all(&staged).expect("create OUT_DIR/packages");

    let mut active = HashSet::new();
    let mut entries: Vec<_> = std::fs::read_dir(packages).into_iter().flatten().flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let path = entry.path();
        if !path.extension().is_some_and(|e| e == "minipkg") {
            continue;
        }
        println!("cargo:rerun-if-changed={}", path.display());
        let name = entry.file_name();
        let dest = staged.join(&name);
        active.insert(name);
        if same_file_meta(&path, &dest) {
            continue;
        }
        let _ = std::fs::remove_file(&dest);
        if std::fs::hard_link(&path, &dest).is_err() {
            std::fs::copy(&path, &dest).expect("stage a package for embedding");
        }
    }

    for entry in std::fs::read_dir(&staged).into_iter().flatten().flatten() {
        if !active.contains(&entry.file_name()) {
            let p = entry.path();
            if p.is_dir() {
                let _ = std::fs::remove_dir_all(&p);
            } else {
                let _ = std::fs::remove_file(&p);
            }
        }
    }
    staged
}

fn same_file_meta(src: &Path, dst: &Path) -> bool {
    let (Ok(a), Ok(b)) = (std::fs::metadata(src), std::fs::metadata(dst)) else {
        return false;
    };
    if a.len() != b.len() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if a.dev() == b.dev() && a.ino() == b.ino() {
            return true;
        }
    }
    // Atomic replacements and restored archives can retain both length and mtime.
    false
}

/// Every file under `dist` with its path, length, and precomputed SHA-256 hex, in sorted
/// relative-path order. Also emits `cargo:rerun-if-changed` for every subdirectory and file.
fn shell_files(dist: &Path, cache: &mut StatHashCache) -> Vec<(String, PathBuf, usize, String)> {
    fn walk(
        root: &Path,
        dir: &Path,
        cache: &mut StatHashCache,
        out: &mut Vec<(String, PathBuf, usize, String)>,
    ) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            println!("cargo:rerun-if-changed={}", path.display());
            if path.is_dir() {
                walk(root, &path, cache, out);
            } else {
                let rel = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                let len = std::fs::metadata(&path).expect("stat a shell file").len() as usize;
                let raw_hash = cache.hash_file(&path).expect("hash a shell file");
                out.push((rel, path, len, raw_hash));
            }
        }
    }
    let mut files = Vec::new();
    walk(dist, dist, cache, &mut files);
    files.sort_by(|a, b| a.0.cmp(&b.0));
    files
}

/// SHA-256 of the shell: every file in sorted relative-path order, each as `path bytes, 0x00, file bytes, 0x00`.
fn shell_build_id(files: &[(String, PathBuf, usize, String)]) -> String {
    let mut hash = Sha256::new();
    for (rel, path, _, _) in files {
        let bytes = std::fs::read(path).expect("read a shell file for build id");
        hash.update(rel.as_bytes());
        hash.update([0u8]);
        hash.update(&bytes);
        hash.update([0u8]);
    }
    hex::encode(hash.finalize())
}

/// Writes each shell file to `OUT_DIR/shell/{n}` (gzip, or the file itself when gzip would not be smaller) and
/// `OUT_DIR/shell_files.rs`, the `SHELL` table. Sorted by path.
fn write_shell_table(files: &[(String, PathBuf, usize, String)], out_dir: &Path, is_release: bool) {
    let dir = out_dir.join("shell");
    std::fs::create_dir_all(&dir).expect("create OUT_DIR/shell");
    let mut active_cache_keys = HashSet::new();
    let mut table = format!("pub static SHELL: [ShellFile; {}] = [\n", files.len());
    for (n, (rel, path, len, raw_hash)) in files.iter().enumerate() {
        let tag = if is_release { "best" } else { "fast" };
        let key = format!("{raw_hash}-{tag}.gz");
        active_cache_keys.insert(key.clone());
        let cached_path = out_dir.join("shell-gz-cache").join(&key);
        let (gzipped, payload) = if let Ok(gz) = std::fs::read(&cached_path) {
            if gz.len() < *len {
                (true, gz)
            } else {
                (false, std::fs::read(path).expect("read a shell file"))
            }
        } else {
            let raw = std::fs::read(path).expect("read a shell file");
            let gz = gzip_cached_with_hash(&raw, raw_hash, out_dir, is_release, Some(&mut active_cache_keys));
            if gz.len() < raw.len() {
                (true, gz)
            } else {
                (false, raw)
            }
        };
        let stored = dir.join(n.to_string());
        write_if_changed(&stored, &payload);
        let etag = format!("\"{}\"", &raw_hash[..16]);
        writeln!(
            table,
            "    ShellFile {{ path: {rel:?}, etag: {etag:?}, len: {len}, gzip: {gzipped}, stored: include_bytes!(concat!(env!(\"OUT_DIR\"), \"/shell/{n}\")), plain: OnceLock::new() }},"
        )
        .unwrap();
    }
    table.push_str("];\n");
    write_if_changed(&out_dir.join("shell_files.rs"), table.as_bytes());

    // Remove leftover numbered files if the shell shrank.
    for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        if let Some(idx) = entry.file_name().to_str().and_then(|s| s.parse::<usize>().ok()) {
            if idx >= files.len() {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    // Keep the gzip cache bounded to only currently embedded assets.
    let cache_dir = out_dir.join("shell-gz-cache");
    if let Ok(entries) = std::fs::read_dir(&cache_dir) {
        let mut stale_keys: HashMap<String, PathBuf> = HashMap::new();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !active_cache_keys.contains(&name) {
                stale_keys.insert(name, entry.path());
            }
        }
        // Only prune once the cache has accumulated extra entries so license cache stays warm too.
        if stale_keys.len() > 16 {
            for (_, p) in stale_keys {
                let _ = std::fs::remove_file(p);
            }
        }
    }
}

/// The local catalog as the host embeds it, without whitespace (empty when there is none).
/// Check the bytes being packaged even when an archive preserved the original timestamps.
fn embedded_catalog(packages: &Path, cache: &mut StatHashCache) -> Vec<u8> {
    let Ok(committed) = std::fs::read(packages.join("catalog.json")) else { return Vec::new() };
    let Ok(entries) = serde_json::from_slice::<Vec<serde_json::Value>>(&committed) else { return committed };
    let mut stale = Vec::new();
    for entry in &entries {
        let Some(id) = entry["packageId"].as_str() else { continue };
        let pkg_path = packages.join(format!("{id}.minipkg"));
        let Ok(sha) = cache.hash_file(&pkg_path) else { continue };
        if entry["sha256"].as_str() != Some(sha.as_str()) {
            stale.push(id.to_string());
        }
    }
    if !stale.is_empty() {
        println!(
            "cargo:warning=the local catalog does not describe the packages in {} ({}); this build refuses \
             to install them from the bundled catalogue. Run `pnpm build:apps` (or `node tools/pack-apps.mjs`) to pack them \
             together.",
            packages.display(),
            stale.join(", ")
        );
    }
    serde_json::to_vec(&entries).expect("serialise the catalog")
}

fn write_if_changed(path: &Path, data: &[u8]) {
    if let Ok(existing) = std::fs::read(path) {
        if existing == data {
            return;
        }
    }
    std::fs::write(path, data).expect("write generated build asset");
}

fn gzip_cached(data: &[u8], out_dir: &Path, is_release: bool) -> Vec<u8> {
    let hash = hex::encode(Sha256::digest(data));
    gzip_cached_with_hash(data, &hash, out_dir, is_release, None)
}

fn gzip_cached_with_hash(
    data: &[u8],
    raw_hash: &str,
    out_dir: &Path,
    is_release: bool,
    active: Option<&mut HashSet<String>>,
) -> Vec<u8> {
    let tag = if is_release { "best" } else { "fast" };
    let key = format!("{raw_hash}-{tag}.gz");
    if let Some(set) = active {
        set.insert(key.clone());
    }
    let cache_dir = out_dir.join("shell-gz-cache");
    let cache_path = cache_dir.join(&key);
    if let Ok(cached) = std::fs::read(&cache_path) {
        return cached;
    }
    let gz = gzip(data, is_release);
    let _ = std::fs::create_dir_all(&cache_dir);
    let _ = std::fs::write(&cache_path, &gz);
    gz
}

/// `data` as an RFC 1952 gzip member through flate2. Deterministic header (mtime 0, no filename, OS 255).
fn gzip(data: &[u8], is_release: bool) -> Vec<u8> {
    use std::io::Write as _;
    let level = if is_release { flate2::Compression::best() } else { flate2::Compression::fast() };
    let mut gz = flate2::GzBuilder::new().mtime(0).operating_system(255).write(Vec::new(), level);
    gz.write_all(data).expect("gzip in memory");
    gz.finish().expect("gzip in memory")
}
