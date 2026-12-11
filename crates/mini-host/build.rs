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
//
// The shell and third-party-licenses.json are embedded gzipped (written here to OUT_DIR, see `write_shell_table`); the
// host serves the stored gzip as it is and decodes a file only when it is asked for it uncompressed.
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
use std::path::Path;

fn main() {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let out_dir = std::env::var("OUT_DIR").unwrap();
    let out_dir = Path::new(&out_dir);
    let mut packages = String::new();
    for (key, relative) in [("MINI_SHELL_DIST", "../../ui/shell/dist"), ("MINI_LOCAL_PACKAGES", "../../packages")] {
        println!("cargo:rerun-if-env-changed={key}");
        let path = std::env::var(key).unwrap_or_else(|_| format!("{manifest_dir}/{relative}"));
        println!("cargo:rerun-if-changed={path}");
        if key == "MINI_SHELL_DIST" {
            println!("cargo:rustc-env={key}={path}");
            let files = shell_files(Path::new(&path));
            println!("cargo:rustc-env=MINI_SHELL_BUILD_ID={}", shell_build_id(&files));
            write_shell_table(&files, out_dir);
        }
        if key == "MINI_LOCAL_PACKAGES" {
            println!("cargo:rerun-if-changed={path}/catalog.json");
            println!("cargo:rustc-env={key}={}", stage_packages(Path::new(&path), out_dir).display());
            packages = path;
        }
    }
    let out = out_dir.join("catalog.json");
    std::fs::write(&out, embedded_catalog(Path::new(&packages))).expect("write the embedded catalog");
    println!("cargo:rustc-env=MINI_LOCAL_CATALOG={}", out.display());

    let licences = format!("{manifest_dir}/../../third-party-licenses.json");
    println!("cargo:rerun-if-changed={licences}");
    let json = std::fs::read(&licences).expect("read third-party-licenses.json");
    std::fs::write(out_dir.join("third-party-licenses.json.gz"), gzip(&json)).expect("write the embedded licences");
}

/// A copy of just the `*.minipkg` files, which is what `apps::LOCAL_PACKAGES` embeds. packages/catalog.json is not
/// embedded as it is: it is read into the smaller catalog written above (MINI_LOCAL_CATALOG), and nothing reads the
/// original from the binary, so embedding the folder as it is would add ~450 KB (docs/research/browser-perf-2026-12-05/impl-binary-size.md).
fn stage_packages(packages: &Path, out_dir: &Path) -> std::path::PathBuf {
    let staged = out_dir.join("packages");
    let _ = std::fs::remove_dir_all(&staged);
    std::fs::create_dir_all(&staged).expect("create OUT_DIR/packages");
    for entry in std::fs::read_dir(packages).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.extension().is_some_and(|e| e == "minipkg") {
            std::fs::copy(&path, staged.join(entry.file_name())).expect("stage a package for embedding");
        }
    }
    staged
}

/// Every file under `dist` with its bytes, in sorted relative-path order (forward slashes).
fn shell_files(dist: &Path) -> Vec<(String, Vec<u8>)> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(root, &path, out);
            } else {
                let rel = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read(&path).expect("read a shell file")));
            }
        }
    }
    let mut files = Vec::new();
    walk(dist, dist, &mut files);
    files.sort_by(|a, b| a.0.cmp(&b.0));
    files
}

/// SHA-256 of the shell: every file in sorted relative-path order, each as `path bytes, 0x00, file bytes, 0x00`.
/// `assets::tests::digest_of` applies the same rule to the files as the host serves them.
fn shell_build_id(files: &[(String, Vec<u8>)]) -> String {
    let mut hash = Sha256::new();
    for (rel, bytes) in files {
        hash.update(rel.as_bytes());
        hash.update([0u8]);
        hash.update(bytes);
        hash.update([0u8]);
    }
    hex::encode(hash.finalize())
}

/// Writes each shell file to `OUT_DIR/shell/{n}` (gzip, or the file itself when gzip would not be smaller) and
/// `OUT_DIR/shell_files.rs`, the `assets::SHELL` table: path, ETag (as the host has always computed it, from the file's
/// own bytes), original length, whether the stored bytes are gzip, and the stored bytes. Sorted by path.
fn write_shell_table(files: &[(String, Vec<u8>)], out_dir: &Path) {
    let dir = out_dir.join("shell");
    std::fs::create_dir_all(&dir).expect("create OUT_DIR/shell");
    let mut table = format!("static SHELL: [ShellFile; {}] = [\n", files.len());
    for (n, (rel, raw)) in files.iter().enumerate() {
        let gz = gzip(raw);
        let gzipped = gz.len() < raw.len();
        let stored = dir.join(n.to_string());
        std::fs::write(&stored, if gzipped { &gz } else { raw }).expect("write a shell file");
        let etag = format!("\"{}\"", &hex::encode(Sha256::digest(raw))[..16]);
        let stored = stored.to_str().expect("OUT_DIR is UTF-8");
        // A struct literal, not a constructor in assets.rs: with no shell build the table is empty, and a constructor
        // that only this table calls would then be dead code there.
        let len = raw.len();
        writeln!(
            table,
            "    ShellFile {{ path: {rel:?}, etag: {etag:?}, len: {len}, gzip: {gzipped}, stored: include_bytes!({stored:?}), plain: OnceLock::new() }},"
        )
        .unwrap();
    }
    table.push_str("];\n");
    std::fs::write(out_dir.join("shell_files.rs"), table).expect("write the shell table");
}

/// packages/catalog.json as the host embeds it, without whitespace (the host only parses it; empty when there is none),
/// and in this crate's tests with checksums from the packages on disk.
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
            if from_disk {
                entry["sha256"] = sha.into();
                entry["size"] = bytes.len().into();
            }
        }
    }
    if !stale.is_empty() && !from_disk {
        println!(
            "cargo:warning=packages/catalog.json does not describe the packages built in packages/ ({}); this build refuses \
             to install them from the bundled catalogue. Run `pnpm build:apps` (or `node tools/pack-apps.mjs`) to pack them \
             together.",
            stale.join(", ")
        );
    }
    serde_json::to_vec(&entries).expect("serialise the catalog")
}

/// `data` as an RFC 1952 gzip member at the best compression, through flate2 (the same crate the host decodes with;
/// `assets::tests` checks every embedded file decodes to its original bytes). Deterministic: the header is fixed (mtime
/// 0, no file name, OS 255 "unknown"), so the same input gives the same bytes.
fn gzip(data: &[u8]) -> Vec<u8> {
    use std::io::Write as _;
    let mut gz = flate2::GzBuilder::new().mtime(0).operating_system(255).write(Vec::new(), flate2::Compression::best());
    gz.write_all(data).expect("gzip in memory");
    gz.finish().expect("gzip in memory")
}
