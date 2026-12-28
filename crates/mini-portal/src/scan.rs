//! Upload scan (docs/PORTAL_API.md § Scan): zip structure, manifest schema, path safety, size limits,
//! sha256, and risk flags. `block` findings refuse the upload.

use mini_contract::Manifest;
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Cursor, Read};

pub const MAX_PACKAGE_BYTES: usize = 50 * 1024 * 1024;
/// Zip-bomb guard: total uncompressed bytes and entry count.
pub const MAX_UNPACKED_BYTES: u64 = 200 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 10_000;
const MAX_ICON_BYTES: u64 = 64 * 1024;
/// The words of a listing that the catalogue passes on: as much as a publisher may write (Mini checks the same on its side).
const MAX_LISTING_JSON_BYTES: u64 = 32 * 1024;
const MAX_SUMMARY_CHARS: usize = 140;
const MAX_WHATS_NEW_CHARS: usize = 600;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    Info,
    Warn,
    Block,
}

#[derive(Debug, Clone, Serialize)]
pub struct Finding {
    pub level: Level,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone)]
pub struct ScanResult {
    pub sha256: String,
    pub size: usize,
    pub manifest: Option<Manifest>,
    pub icon_svg: Option<String>,
    /// The manifest's `orgSettings` as declared (checked by the scan). `mini_contract::Manifest` does not model
    /// them, so the portal keeps them next to it and puts them back into the stored manifest.
    pub org_settings: Option<Value>,
    /// The words of the package's own `listing/listing.json`: `summary` and `whatsNew`, cleaned. The catalogue passes them on, so
    /// someone offered an update reads what is new before taking it.
    pub words: Option<Value>,
    pub findings: Vec<Finding>,
}

impl ScanResult {
    pub fn ok(&self) -> bool {
        self.manifest.is_some() && !self.findings.iter().any(|f| f.level == Level::Block)
    }
    pub fn to_json(&self) -> Value {
        let mut v = json!({ "ok": self.ok(), "findings": self.findings });
        if let Some(w) = &self.words {
            v["listing"] = w.clone();
        }
        v
    }
    fn add(&mut self, level: Level, code: &str, message: impl Into<String>) {
        self.findings.push(Finding { level, code: code.into(), message: message.into() });
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// True when `name` is a safe relative archive path.
pub fn safe_path(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('/')
        && !name.contains('\\')
        && !name.contains('\0')
        && !name.contains(':')
        && name.split('/').all(|seg| seg != ".." && seg != ".")
}

const NATIVE_EXT: &[&str] = &[".so", ".dylib", ".dll", ".exe", ".node", ".wasm", ".bin", ".a", ".o"];

fn is_native_magic(head: &[u8]) -> bool {
    head.starts_with(b"\x7fELF")
        || head.starts_with(b"MZ")
        || head.starts_with(&[0xcf, 0xfa, 0xed, 0xfe])
        || head.starts_with(&[0xce, 0xfa, 0xed, 0xfe])
        || head.starts_with(&[0xca, 0xfe, 0xba, 0xbe])
        || head.starts_with(b"\0asm")
}

/// One text of `listing.json`: no control characters but line breaks, trimmed, cut at `max` characters. `None` when nothing is left.
fn listing_text(raw: &Value, max: usize) -> Option<String> {
    let clean: String = raw.as_str()?.chars().filter(|c| *c == '\n' || !c.is_control()).collect();
    let cut: String = clean.trim().chars().take(max).collect();
    let cut = cut.trim_end();
    (!cut.is_empty()).then(|| cut.to_string())
}

/// What `listing/listing.json` says, for the catalogue. A file that can't be read says nothing: it never stops a package.
fn listing_words(bytes: &[u8]) -> Option<Value> {
    let raw: Value = serde_json::from_slice(bytes).ok()?;
    let mut out = serde_json::Map::new();
    for (key, max) in [("summary", MAX_SUMMARY_CHARS), ("whatsNew", MAX_WHATS_NEW_CHARS)] {
        if let Some(t) = listing_text(&raw[key], max) {
            out.insert(key.into(), json!(t));
        }
    }
    (!out.is_empty()).then_some(Value::Object(out))
}

pub fn scan(bytes: &[u8]) -> ScanResult {
    let mut r = ScanResult {
        sha256: sha256_hex(bytes),
        size: bytes.len(),
        manifest: None,
        icon_svg: None,
        org_settings: None,
        words: None,
        findings: Vec::new(),
    };
    if bytes.len() > MAX_PACKAGE_BYTES {
        r.add(Level::Block, "too_large", format!("Package is {} bytes; the limit is 50 MB.", bytes.len()));
        return r;
    }
    let mut zip = match zip::ZipArchive::new(Cursor::new(bytes)) {
        Ok(z) => z,
        Err(e) => {
            r.add(Level::Block, "not_a_zip", format!("The file is not a valid .minipkg archive ({e})."));
            return r;
        }
    };
    if zip.len() > MAX_ENTRIES {
        r.add(Level::Block, "too_many_files", format!("{} files; the limit is {MAX_ENTRIES}.", zip.len()));
        return r;
    }
    let mut names = Vec::new();
    let mut total: u64 = 0;
    let mut native = Vec::new();
    for i in 0..zip.len() {
        let mut f = match zip.by_index(i) {
            Ok(f) => f,
            Err(e) => {
                r.add(Level::Block, "bad_entry", format!("Entry {i} cannot be read ({e})."));
                return r;
            }
        };
        let name = String::from_utf8_lossy(f.name_raw()).to_string();
        if !safe_path(&name) || f.enclosed_name().is_none() {
            r.add(Level::Block, "unsafe_path", format!("Unsafe path in archive: {name}"));
            continue;
        }
        if f.is_symlink() {
            r.add(Level::Block, "symlink", format!("Symlinks are not allowed: {name}"));
            continue;
        }
        if f.encrypted() {
            r.add(Level::Block, "encrypted", format!("Encrypted entries are not allowed: {name}"));
            continue;
        }
        total = total.saturating_add(f.size());
        if total > MAX_UNPACKED_BYTES {
            r.add(Level::Block, "too_large_unpacked", "Unpacked contents exceed 200 MB.");
            return r;
        }
        if f.is_dir() {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        let mut head = [0u8; 4];
        let n = read_up_to(&mut f, &mut head);
        if NATIVE_EXT.iter().any(|e| lower.ends_with(e)) || is_native_magic(&head[..n]) {
            native.push(name.clone());
        }
        names.push(name);
    }
    if !native.is_empty() {
        r.add(Level::Warn, "native_code", format!("Contains native or binary code: {}", native.join(", ")));
    }
    if r.findings.iter().any(|f| f.level == Level::Block) {
        return r;
    }

    // manifest
    let manifest_bytes = match read_entry(&mut zip, "manifest.json", 1024 * 1024) {
        Some(b) => b,
        None => {
            r.add(Level::Block, "missing_manifest", "manifest.json is missing at the archive root.");
            return r;
        }
    };
    let manifest: Manifest = match serde_json::from_slice(&manifest_bytes) {
        Ok(m) => m,
        Err(e) => {
            r.add(Level::Block, "invalid_manifest", format!("manifest.json is not valid: {e}"));
            return r;
        }
    };
    if let Err(e) = manifest.validate() {
        r.add(Level::Block, "invalid_manifest", e.message);
        return r;
    }
    // `orgSettings`: what org admins configure for the app (docs/PORTAL_API.md § App configuration)
    if let Ok(raw) = serde_json::from_slice::<Value>(&manifest_bytes) {
        match crate::appconfig::parse_org_settings(&raw) {
            Ok(defs) if !defs.is_empty() => {
                r.add(Level::Info, "org_settings", format!("Declares {} organisation setting{}.", defs.len(), if defs.len() == 1 { "" } else { "s" }));
                r.org_settings = raw.get("orgSettings").cloned();
            }
            Ok(_) => {}
            Err(e) => {
                r.add(Level::Block, "invalid_org_settings", e);
                return r;
            }
        }
    }
    r.words = read_entry(&mut zip, "listing/listing.json", MAX_LISTING_JSON_BYTES).as_deref().and_then(listing_words);
    for (label, path) in [("entry.ui", &manifest.entry.ui), ("entry.worker", &manifest.entry.worker), ("entry.widgetWorker", &manifest.entry.widget_worker)] {
        if let Some(p) = path {
            let p = p.trim_start_matches("./");
            if !safe_path(p) || !names.iter().any(|n| n == p) {
                r.add(Level::Block, "missing_entry", format!("{label} points to {p}, which is not in the archive."));
            }
        }
    }
    match &manifest.icon {
        Some(icon) => {
            let icon = icon.trim_start_matches("./").to_string();
            match read_entry(&mut zip, &icon, MAX_ICON_BYTES) {
                Some(b) => match String::from_utf8(b) {
                    Ok(s) if s.contains("<svg") => r.icon_svg = Some(s),
                    _ => r.add(Level::Warn, "icon_not_svg", "The icon is not an SVG; it will not be shown."),
                },
                None => r.add(Level::Warn, "icon_missing", format!("Icon {icon} is missing or larger than 64 KB.")),
            }
        }
        None => r.add(Level::Info, "no_icon", "No icon declared."),
    }
    for layer in manifest.icon_layers.iter().flatten() {
        let layer = layer.trim_start_matches("./");
        match read_entry(&mut zip, layer, MAX_ICON_BYTES) {
            Some(b) if std::str::from_utf8(&b).is_ok_and(|s| s.contains("<svg")) => {}
            Some(_) => r.add(Level::Warn, "icon_layer_not_svg", format!("Icon layer {layer} is not an SVG; it will not be shown.")),
            None => r.add(Level::Warn, "icon_layer_missing", format!("Icon layer {layer} is missing or larger than 64 KB.")),
        }
    }

    // capability risk flags
    for c in &manifest.capabilities {
        match c.id.as_str() {
            "net.fetch" => {
                let hosts: Vec<String> = c
                    .constraints
                    .get("hosts")
                    .and_then(|h| h.as_array())
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                let wide = mini_contract::host_range::wide_words(&c.constraints);
                if hosts.is_empty() {
                    r.add(Level::Warn, "net_fetch_wide", "net.fetch may reach any host.");
                } else if !wide.is_empty() {
                    r.add(Level::Warn, "net_fetch_wide", format!("net.fetch may reach {}. Its hosts: {}", wide.join(" and "), hosts.join(", ")));
                } else {
                    r.add(Level::Info, "net_fetch", format!("net.fetch hosts: {}", hosts.join(", ")));
                }
            }
            "host.fs" => {
                let rw = c.constraints.get("mode").and_then(|m| m.as_str()) == Some("rw");
                if rw {
                    r.add(Level::Warn, "sensitive_capability", "host.fs with read-write access.");
                } else {
                    r.add(Level::Info, "capability", "host.fs (read-only).");
                }
            }
            "host.process" | "vault" | "portal.api" => {
                r.add(Level::Warn, "sensitive_capability", format!("Sensitive capability {}.", c.id));
            }
            other => r.add(Level::Info, "capability", format!("Uses {other}.")),
        }
    }
    r.add(Level::Info, "files", format!("{} files, {} bytes unpacked, sha256 {}", names.len(), total, r.sha256));
    r.manifest = Some(manifest);
    r
}

fn read_up_to(f: &mut impl Read, buf: &mut [u8]) -> usize {
    let mut n = 0;
    while n < buf.len() {
        match f.read(&mut buf[n..]) {
            Ok(0) | Err(_) => break,
            Ok(k) => n += k,
        }
    }
    n
}

fn read_entry(zip: &mut zip::ZipArchive<Cursor<&[u8]>>, name: &str, max: u64) -> Option<Vec<u8>> {
    let f = zip.by_name(name).ok()?;
    if f.size() > max {
        return None;
    }
    let mut out = Vec::with_capacity(f.size() as usize);
    f.take(max + 1).read_to_end(&mut out).ok()?;
    if out.len() as u64 > max {
        return None;
    }
    Some(out)
}

/// Builds a `.minipkg` in memory from `(path, bytes)` pairs. Used by the demo seed and tests.
pub fn build_package(files: &[(&str, &[u8])]) -> std::io::Result<Vec<u8>> {
    use std::io::Write;
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, data) in files {
        w.start_file(*name, opts).map_err(std::io::Error::other)?;
        w.write_all(data)?;
    }
    Ok(w.finish().map_err(std::io::Error::other)?.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(extra: Value) -> Vec<u8> {
        let mut m = json!({
            "schema": "mini.app/v1", "id": "dev.test.app", "name": "Test", "version": "1.0.0",
            "publisher": {"id": "t", "name": "T"}, "entry": {"ui": "ui/index.html"},
            "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        });
        if let (Some(o), Some(e)) = (m.as_object_mut(), extra.as_object()) {
            for (k, v) in e {
                o.insert(k.clone(), v.clone());
            }
        }
        serde_json::to_vec(&m).unwrap()
    }

    #[test]
    fn clean_package_passes() {
        let m = manifest(json!({}));
        let pkg = build_package(&[("manifest.json", &m), ("ui/index.html", b"<html></html>")]).unwrap();
        let r = scan(&pkg);
        assert!(r.ok(), "{:?}", r.findings);
        assert_eq!(r.sha256.len(), 64);
    }

    #[test]
    fn warns_about_a_missing_or_non_svg_icon_layer() {
        let m = manifest(json!({"iconLayers": ["icon/1.svg", "icon/2.svg", "icon/3.svg"]}));
        let pkg = build_package(&[
            ("manifest.json", &m), ("ui/index.html", b"x"),
            ("icon/1.svg", b"<svg/>"), ("icon/2.svg", b"not a picture"),
        ])
        .unwrap();
        let r = scan(&pkg);
        assert!(r.ok(), "{:?}", r.findings);
        let codes: Vec<_> = r.findings.iter().map(|f| f.code.as_str()).collect();
        assert!(codes.contains(&"icon_layer_not_svg") && codes.contains(&"icon_layer_missing"));
        assert_eq!(codes.iter().filter(|c| c.starts_with("icon_layer")).count(), 2);
    }

    #[test]
    fn blocks_traversal_and_missing_manifest() {
        let m = manifest(json!({}));
        let pkg =
            build_package(&[("manifest.json", &m), ("ui/index.html", b"x"), ("../evil.sh", b"rm -rf")]).unwrap();
        let r = scan(&pkg);
        assert!(!r.ok());
        assert!(r.findings.iter().any(|f| f.code == "unsafe_path"));
        let r = scan(&build_package(&[("ui/index.html", b"x")]).unwrap());
        assert!(r.findings.iter().any(|f| f.code == "missing_manifest"));
        assert!(scan(b"not a zip").findings.iter().any(|f| f.code == "not_a_zip"));
    }

    #[test]
    fn flags_sensitive_capabilities() {
        let m = manifest(json!({"capabilities": [
            {"id": "net.fetch", "hosts": ["*"]}, {"id": "host.fs", "mode": "rw"}, {"id": "vault"}
        ]}));
        let pkg = build_package(&[("manifest.json", &m), ("ui/index.html", b"x"), ("lib/x.so", b"\x7fELF")]).unwrap();
        let r = scan(&pkg);
        assert!(r.ok());
        let warns: Vec<_> = r.findings.iter().filter(|f| f.level == Level::Warn).map(|f| f.code.as_str()).collect();
        assert!(warns.contains(&"net_fetch_wide") && warns.contains(&"native_code"));
        assert_eq!(warns.iter().filter(|c| **c == "sensitive_capability").count(), 2);
    }

    #[test]
    fn flags_a_whole_ending_as_wide() {
        let codes = |hosts: Value| {
            let m = manifest(json!({"capabilities": [{"id": "net.fetch", "hosts": hosts}]}));
            let r = scan(&build_package(&[("manifest.json", &m), ("ui/index.html", b"x")]).unwrap());
            r.findings.into_iter().find(|f| f.code.starts_with("net_fetch")).map(|f| (f.code, f.message)).unwrap()
        };
        for wide in ["*", "*.com", "*.co.uk", "*.com:443"] {
            assert_eq!(codes(json!(["api.example.com", wide])).0, "net_fetch_wide", "{wide}");
        }
        assert!(codes(json!(["*.com"])).1.contains("any website ending in .com"));
        assert_eq!(codes(json!(["api.example.com", "*.example.com"])).0, "net_fetch");
    }

    #[test]
    fn invalid_manifest_blocks() {
        let m = manifest(json!({"version": "one"}));
        let r = scan(&build_package(&[("manifest.json", &m), ("ui/index.html", b"x")]).unwrap());
        assert!(r.findings.iter().any(|f| f.code == "invalid_manifest"));
        let m = manifest(json!({"entry": {"ui": "ui/missing.html"}}));
        let r = scan(&build_package(&[("manifest.json", &m)]).unwrap());
        assert!(r.findings.iter().any(|f| f.code == "missing_entry"));
    }

    #[test]
    fn the_words_of_the_listing_are_kept_and_never_stop_a_package() {
        let m = manifest(json!({}));
        let words = |listing: &[u8]| {
            let r = scan(&build_package(&[("manifest.json", &m), ("ui/index.html", b"x"), ("listing/listing.json", listing)]).unwrap());
            assert!(r.ok(), "{:?}", r.findings);
            r.to_json()["listing"].clone()
        };
        let full = json!({ "summary": "Visits", "whatsNew": "  The phone is called mobile now.\nVisits show the day.\u{7} ", "screenshots": ["a.png"] });
        assert_eq!(words(full.to_string().as_bytes()), json!({ "summary": "Visits", "whatsNew": "The phone is called mobile now.\nVisits show the day." }));
        assert_eq!(words(json!({ "whatsNew": "x".repeat(5000) }).to_string().as_bytes())["whatsNew"].as_str().unwrap().len(), MAX_WHATS_NEW_CHARS);
        assert_eq!(words(b"{ not json"), Value::Null);
        assert_eq!(words(json!({ "whatsNew": ["a"], "summary": "  " }).to_string().as_bytes()), Value::Null);
    }

    #[test]
    fn org_settings_are_validated_and_kept() {
        let good = manifest(json!({"orgSettings": [
            {"key": "region", "type": "enum", "title": "Region", "options": ["eu", "us"], "default": "eu"},
            {"key": "limit", "type": "integer", "title": "Limit", "min": 1, "max": 10, "levels": ["org", "workspace"]},
            {"key": "rules", "type": "json", "title": "Rules"}
        ]}));
        let r = scan(&build_package(&[("manifest.json", &good), ("ui/index.html", b"x")]).unwrap());
        assert!(r.ok(), "{:?}", r.findings);
        assert_eq!(r.org_settings.as_ref().and_then(|v| v.as_array()).map(|a| a.len()), Some(3));
        for bad in [
            json!([{"key": "a", "type": "nope", "title": "A"}]),
            json!([{"key": "a", "type": "string", "title": "A"}, {"key": "a", "type": "string", "title": "B"}]),
            json!([{"key": "1a", "type": "string", "title": "A"}]),
            json!([{"key": "a", "type": "enum", "title": "A"}]),
            json!([{"key": "a", "type": "enum", "title": "A", "options": ["x"], "default": "y"}]),
            json!([{"key": "a", "type": "string", "title": "A", "levels": ["galaxy"]}]),
            json!({"key": "a"}),
        ] {
            let m = manifest(json!({ "orgSettings": bad }));
            let r = scan(&build_package(&[("manifest.json", &m), ("ui/index.html", b"x")]).unwrap());
            assert!(!r.ok() && r.findings.iter().any(|f| f.code == "invalid_org_settings"), "{bad}");
        }
    }

    #[test]
    fn path_rules() {
        assert!(safe_path("ui/index.html"));
        for bad in ["/etc/passwd", "../x", "a/../b", "a\\b", "C:/x", "./x", ""] {
            assert!(!safe_path(bad), "{bad}");
        }
    }
}
