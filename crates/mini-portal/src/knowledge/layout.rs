//! Where things sit in a knowledge repository, and how its manifest and entries are read. Pure functions: nothing here
//! does I/O or runs a program, and nothing panics on malformed input.

use super::{MAX_ACCESS_BYTES, MAX_ENTRY_BYTES};
use serde::Deserialize;

/// The longest path, in bytes, the portal accepts from a repository.
const MAX_PATH_BYTES: usize = 512;
/// The closing `---` of front matter must be among the first this many lines.
const FRONT_MATTER_MAX_LINES: usize = 40;
const MAX_TITLE_CHARS: usize = 200;
const MAX_URL_CHARS: usize = 2048;
const KINDS: [&str; 5] = ["note", "link", "runbook", "decision", "handover"];
const MANIFEST_PATH: &str = "mini-knowledge.json";
const ACCESS_NAME: &str = "ACCESS";
const CAPTURED_DIR: &str = "_captured";

/// One path segment is safe when it is not empty, not `.` or `..`, and not git's own (`.git`, `.gitmodules`, ...).
fn safe_segment(s: &str) -> bool {
    !s.is_empty() && s != "." && s != ".." && !s.to_ascii_lowercase().starts_with(".git")
}

/// True for a relative, `/`-separated path that cannot climb out of the repository or name git's own files. Every
/// other function here treats a path this rejects as unusable.
///
/// U+FFFD is refused too: git's tree listing is read lossily, so that character stands for a name that was not
/// UTF-8, and the path as written here does not exist in the repository.
pub fn safe_path(p: &str) -> bool {
    if p.is_empty() || p.len() > MAX_PATH_BYTES || p.starts_with('/') {
        return false;
    }
    if p.chars().any(|c| c.is_control() || c == '\\' || c == char::REPLACEMENT_CHARACTER) {
        return false;
    }
    p.split('/').all(safe_segment)
}

/// Where in the repository layout a folder sits (folder names, not ids).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    Org,
    Workspace { ws: String },
    Project { ws: String, project: String },
}

/// The place a folder belongs to; `None` outside `org/` and `workspaces/<w>/`, and for a folder that is not a safe path.
pub fn place_of(dir: &str) -> Option<Place> {
    if !safe_path(dir) {
        return None;
    }
    let parts: Vec<&str> = dir.split('/').collect();
    match parts.as_slice() {
        ["org", ..] => Some(Place::Org),
        ["workspaces", ws] => Some(Place::Workspace { ws: (*ws).to_string() }),
        ["workspaces", _, "projects"] => None,
        ["workspaces", ws, "projects", project, ..] => {
            Some(Place::Project { ws: (*ws).to_string(), project: (*project).to_string() })
        }
        ["workspaces", ws, ..] => Some(Place::Workspace { ws: (*ws).to_string() }),
        _ => None,
    }
}

/// What the indexer does with a file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FileKind {
    Entry,
    Access,
    Manifest,
    Skipped(&'static str),
}

/// Sorts a repository file by path and size. A path that is not safe is always `Skipped("bad_path")`.
pub fn classify(path: &str, size: u64) -> FileKind {
    if !safe_path(path) {
        return FileKind::Skipped("bad_path");
    }
    if path == MANIFEST_PATH {
        return FileKind::Manifest;
    }
    let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
    if name == ACCESS_NAME && access_dir(dir) {
        return if size > MAX_ACCESS_BYTES as u64 { FileKind::Skipped("too_large") } else { FileKind::Access };
    }
    if place_of(dir).is_none() {
        return FileKind::Skipped("outside_layout");
    }
    let is_markdown = name.len() > 3 && name.to_ascii_lowercase().ends_with(".md");
    if !is_markdown {
        return FileKind::Skipped("not_markdown");
    }
    if size > MAX_ENTRY_BYTES as u64 {
        return FileKind::Skipped("too_large");
    }
    FileKind::Entry
}

/// True for a folder whose `ACCESS` file sets rules: the root, any folder with a place, and the two layout folders
/// that hold places without being one (`workspaces` and `workspaces/<w>/projects`).
fn access_dir(dir: &str) -> bool {
    if dir.is_empty() || dir == "workspaces" || place_of(dir).is_some() {
        return true;
    }
    matches!(dir.split('/').collect::<Vec<_>>().as_slice(), ["workspaces", ws, "projects"] if safe_segment(ws))
}

/// True when any segment of the path is `_captured`.
pub fn is_captured(path: &str) -> bool {
    path.split('/').any(|s| s == CAPTURED_DIR)
}

/// `mini-knowledge.json`: how the repository's folders map to the organisation's workspaces and projects.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Manifest {
    pub version: u32,
    pub name: String,
    pub workspaces: Vec<ManifestFolder>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ManifestFolder {
    pub folder: String,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub projects: Vec<ManifestFolder>,
}

fn check_folders(folders: &[ManifestFolder]) -> Result<(), String> {
    for f in folders {
        if !safe_path(&f.folder) || f.folder.contains('/') {
            return Err(format!("folder {:?} is not a plain folder name", f.folder));
        }
        check_folders(&f.projects)?;
    }
    Ok(())
}

/// Reads the manifest. Only version 1 is understood, and every folder must be a single safe path segment.
pub fn parse_manifest(bytes: &[u8]) -> Result<Manifest, String> {
    let manifest: Manifest = serde_json::from_slice(bytes).map_err(|e| format!("not a valid manifest: {e}"))?;
    if manifest.version != 1 {
        return Err(format!("unsupported manifest version {}", manifest.version));
    }
    check_folders(&manifest.workspaces)?;
    Ok(manifest)
}

/// An entry as read from its file. Everything the front matter says is checked; what is not understood falls back to
/// the safe default.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EntryDoc {
    pub title: String,
    pub kind: String,
    pub share: Option<String>,
    pub pin: Option<String>,
    pub url: Option<String>,
    pub body: String,
}

/// A front-matter value: surrounding quotes removed (and a comment after the closing quote ignored), otherwise cut at
/// a ` #` comment.
fn clean_value(raw: &str) -> &str {
    let v = raw.trim();
    if let Some(q) = v.chars().next().filter(|c| *c == '"' || *c == '\'') {
        if let Some(end) = v[1..].find(q) {
            return &v[1..1 + end];
        }
    }
    if v.starts_with('#') {
        return "";
    }
    v.split(" #").next().unwrap_or("").trim()
}

/// Splits `text` into the front-matter lines and the body. No front matter (no opening `---`, or no closing one in
/// the first lines) means the whole text is the body.
fn split_front_matter(text: &str) -> (Vec<&str>, &str) {
    let mut lines = text.split_inclusive('\n');
    if lines.next().map(|l| l.trim_end()) != Some("---") {
        return (Vec::new(), text);
    }
    let mut offset = text.find('\n').map_or(text.len(), |i| i + 1);
    let mut front = Vec::new();
    for line in lines.take(FRONT_MATTER_MAX_LINES - 1) {
        offset += line.len();
        if line.trim_end() == "---" {
            return (front, &text[offset..]);
        }
        front.push(line.trim_end());
    }
    (Vec::new(), text)
}

fn title_from_file_name(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    let title = stem.replace(['-', '_'], " ");
    if title.trim().is_empty() { "untitled".to_string() } else { title }
}

/// Reads an entry. Checked first, `Err("bad_path")` for a `path` that [`safe_path`] refuses (the path is never used to
/// build a title); then `Err("not_text")` for bytes that are not UTF-8 or contain a NUL.
pub fn parse_entry(path: &str, bytes: &[u8]) -> Result<EntryDoc, &'static str> {
    if !safe_path(path) {
        return Err("bad_path");
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "not_text")?;
    if text.contains('\0') {
        return Err("not_text");
    }
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (front, body) = split_front_matter(text);

    let (mut title, mut kind, mut share, mut pin, mut url) = (None, "note", None, None, None);
    for line in front {
        let Some((key, raw)) = line.split_once(':') else { continue };
        let value = clean_value(raw);
        match key.trim() {
            "title" if !value.is_empty() => title = Some(value),
            "kind" => kind = KINDS.iter().copied().find(|k| *k == value).unwrap_or("note"),
            "share" => share = Some(if value == "client" { "client" } else { "portal" }),
            "pin" => pin = (value == "onboarding").then_some("onboarding"),
            "url" => {
                let ok = (value.starts_with("http://") || value.starts_with("https://"))
                    && value.chars().count() <= MAX_URL_CHARS
                    && !value.chars().any(|c| c.is_whitespace() || c.is_control());
                url = ok.then_some(value);
            }
            _ => {}
        }
    }

    let heading = || {
        body.lines()
            .find_map(|l| l.strip_prefix("# ").map(str::trim).filter(|t| !t.is_empty()))
    };
    let title: String = title.or_else(heading).map_or_else(|| title_from_file_name(path), str::to_string);
    Ok(EntryDoc {
        title: title.chars().take(MAX_TITLE_CHARS).collect(),
        kind: kind.to_string(),
        share: share.map(str::to_string),
        pin: pin.map(str::to_string),
        url: url.map(str::to_string),
        body: body.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_path_accepts_plain_relative_paths_only() {
        assert!(safe_path("org/links/vpn.md"));
        for bad in ["", "/etc/x.md", "org/../x.md", "org//x.md", ".git/config", "org/.gitmodules", "org/a\nb.md", "org\\x.md", "org/./x.md", "org/x/"] {
            assert!(!safe_path(bad), "{bad:?} must be unsafe");
        }
        assert!(!safe_path(&"a".repeat(513)));
        assert!(safe_path(&"a".repeat(512)));
        assert!(!safe_path("org/a\0b.md"));
    }

    #[test]
    fn place_of_maps_folders() {
        assert_eq!(place_of("org"), Some(Place::Org));
        assert_eq!(place_of("org/links"), Some(Place::Org));
        let ws = Some(Place::Workspace { ws: "engineering".into() });
        assert_eq!(place_of("workspaces/engineering"), ws);
        assert_eq!(place_of("workspaces/engineering/guides"), ws);
        assert_eq!(
            place_of("workspaces/engineering/projects/billing-api/x"),
            Some(Place::Project { ws: "engineering".into(), project: "billing-api".into() })
        );
        for none in ["", "workspaces", "workspaces/engineering/projects", "docs", "org/../x"] {
            assert_eq!(place_of(none), None, "{none:?}");
        }
    }

    #[test]
    fn classify_sorts_files() {
        assert_eq!(classify("org/a.md", 10), FileKind::Entry);
        assert_eq!(classify("org/A.MD", 10), FileKind::Entry);
        assert_eq!(classify("org/ACCESS", 10), FileKind::Access);
        assert_eq!(classify("ACCESS", 10), FileKind::Access);
        assert_eq!(classify("mini-knowledge.json", 10), FileKind::Manifest);
        assert_eq!(classify("org/a.md", 262_145), FileKind::Skipped("too_large"));
        assert_eq!(classify("org/a.md", 262_144), FileKind::Entry);
        assert_eq!(classify("org/logo.png", 10), FileKind::Skipped("not_markdown"));
        assert_eq!(classify("README.md", 10), FileKind::Skipped("outside_layout"));
        assert_eq!(classify("org/../a.md", 10), FileKind::Skipped("bad_path"));
        assert_eq!(classify("org/ACCESS", 16_385), FileKind::Skipped("too_large"));
        assert_eq!(classify("docs/ACCESS", 10), FileKind::Skipped("outside_layout"));
        // `workspaces/` and `workspaces/<w>/projects/` are no place of their own, but an `ACCESS` file there counts.
        assert_eq!(classify("workspaces/ACCESS", 10), FileKind::Access);
        assert_eq!(classify("workspaces/eng/projects/ACCESS", 10), FileKind::Access);
        assert_eq!(classify("workspaces/ACCESS", 16_385), FileKind::Skipped("too_large"));
        assert_eq!(classify("workspaces/eng/projects/ACCESS", 16_385), FileKind::Skipped("too_large"));
        assert_eq!(classify("workspaces/x.md", 10), FileKind::Skipped("outside_layout"));
        assert_eq!(classify("workspaces/eng/projects/x.md", 10), FileKind::Skipped("outside_layout"));
    }

    #[test]
    fn a_name_that_was_not_utf8_is_a_bad_path() {
        // `git ls-tree` output is read lossily: a byte that is not UTF-8 arrives as U+FFFD, and that path does not exist.
        assert!(!safe_path("org/b\u{FFFD}d.md"));
        assert_eq!(classify("org/b\u{FFFD}d.md", 10), FileKind::Skipped("bad_path"));
        assert_eq!(classify("org/b\u{FFFD}d/x.md", 10), FileKind::Skipped("bad_path"));
        assert_eq!(classify("org/b\u{FFFD}d/ACCESS", 10), FileKind::Skipped("bad_path"));
    }

    #[test]
    fn is_captured_matches_a_whole_segment() {
        assert!(is_captured("workspaces/e/_captured/2026-11-23.md"));
        assert!(!is_captured("org/captured.md"));
        assert!(!is_captured("org/x_captured/a.md"));
    }

    #[test]
    fn parse_manifest_reads_version_one() {
        let json = r#"{"version":1,"name":"Acme","workspaces":[{"folder":"engineering","id":"w1","name":"Engineering",
            "projects":[{"folder":"billing-api","id":"p1","name":"Billing API"}]}]}"#;
        let m = parse_manifest(json.as_bytes()).unwrap();
        assert_eq!((m.version, m.name.as_str()), (1, "Acme"));
        assert_eq!(m.workspaces[0].folder, "engineering");
        assert_eq!(m.workspaces[0].projects[0].id, "p1");
        assert_eq!(m.workspaces[0].projects[0].name, "Billing API");
        assert!(parse_manifest(br#"{"version":2,"name":"A","workspaces":[]}"#).is_err());
        assert!(parse_manifest(b"not json").is_err());
        assert!(parse_manifest(&[0xff, 0xfe]).is_err());
        assert!(parse_manifest(br#"{"version":1,"name":"A","workspaces":[{"folder":"../x","id":"w","name":"W"}]}"#).is_err());
    }

    const SPEC_ENTRY: &str = "---\ntitle: Connecting to the VPN\nkind: link            # note (default) | link | runbook | decision | handover\nurl: https://vpn.acme.test\nshare: client         # client | portal (default)\npin: onboarding       # shown to new members\n---\nBody line.\n";

    #[test]
    fn parse_entry_reads_the_spec_front_matter() {
        let e = parse_entry("org/links/vpn.md", SPEC_ENTRY.as_bytes()).unwrap();
        assert_eq!(e.title, "Connecting to the VPN");
        assert_eq!(e.kind, "link");
        assert_eq!(e.url.as_deref(), Some("https://vpn.acme.test"));
        assert_eq!(e.share.as_deref(), Some("client"));
        assert_eq!(e.pin.as_deref(), Some("onboarding"));
        assert_eq!(e.body, "Body line.\n");
    }

    #[test]
    fn parse_entry_without_front_matter_uses_defaults_and_heading() {
        let e = parse_entry("org/a.md", b"intro\n# The Heading\ntext\n").unwrap();
        assert_eq!((e.kind.as_str(), e.title.as_str()), ("note", "The Heading"));
        assert_eq!((e.share, e.pin, e.url), (None, None, None));
        assert_eq!(e.body, "intro\n# The Heading\ntext\n");
    }

    #[test]
    fn parse_entry_title_falls_back_to_file_name() {
        assert_eq!(parse_entry("org/how-we_release.md", b"just text").unwrap().title, "how we release");
        assert_eq!(parse_entry("org/empty.md", b"").unwrap().title, "empty");
    }

    #[test]
    fn parse_entry_fails_closed() {
        let e = parse_entry("org/a.md", b"---\nkind: wiki\nshare: public\npin: home\nurl: javascript:alert(1)\n---\nx").unwrap();
        assert_eq!(e.kind, "note");
        assert_eq!(e.share.as_deref(), Some("portal"));
        assert_eq!(e.pin, None);
        assert_eq!(e.url, None);
        let long = format!("---\nurl: https://a.test/{}\n---\n", "x".repeat(2048));
        assert_eq!(parse_entry("org/a.md", long.as_bytes()).unwrap().url, None);
    }

    #[test]
    fn parse_entry_url_limit_counts_characters() {
        let prefix = "https://a.test/";
        let url_of = |tail: String| format!("---\nurl: {prefix}{tail}\n---\n");
        let fill = 2048 - prefix.chars().count();
        // Exactly 2,048 characters, but more than 2,048 bytes: kept.
        let exact = format!("{prefix}{}", "é".repeat(fill));
        assert_eq!(exact.chars().count(), 2048);
        assert!(exact.len() > 2048);
        let e = parse_entry("org/a.md", url_of("é".repeat(fill)).as_bytes()).unwrap();
        assert_eq!(e.url.as_deref(), Some(exact.as_str()));
        // 2,049 characters: dropped.
        assert_eq!(parse_entry("org/a.md", url_of("é".repeat(fill + 1)).as_bytes()).unwrap().url, None);
        assert_eq!(parse_entry("org/a.md", url_of("x".repeat(fill + 1)).as_bytes()).unwrap().url, None);
    }

    #[test]
    fn parse_entry_refuses_unsafe_paths_before_anything_else() {
        assert_eq!(parse_entry("org/a\nb.md", b""), Err("bad_path"));
        assert_eq!(parse_entry("../../x.md", b"# T"), Err("bad_path"));
        assert_eq!(parse_entry("", b"# T"), Err("bad_path"));
        // The path is checked before the bytes.
        assert_eq!(parse_entry("../x.md", &[0xff]), Err("bad_path"));
        assert_eq!(parse_entry("org/a.md", &[0xff]), Err("not_text"));
    }

    #[test]
    fn parse_entry_unclosed_front_matter_is_all_body() {
        let text = "---\ntitle: T\nkind: link\nno closing line\n";
        let e = parse_entry("org/a.md", text.as_bytes()).unwrap();
        assert_eq!(e.body, text);
        assert_eq!(e.kind, "note");
        let mut far = String::from("---\n");
        far.push_str(&"k: v\n".repeat(45));
        far.push_str("---\nbody\n");
        assert_eq!(parse_entry("org/a.md", far.as_bytes()).unwrap().body, far);
        assert_eq!(parse_entry("org/a.md", b"---").unwrap().body, "---");
    }

    #[test]
    fn parse_entry_rejects_non_text() {
        assert_eq!(parse_entry("org/a.md", &[0xff, 0xfe, 0x41]), Err("not_text"));
        assert_eq!(parse_entry("org/a.md", b"ab\0cd"), Err("not_text"));
    }

    #[test]
    fn parse_entry_handles_quotes_crlf_and_long_titles() {
        let e = parse_entry("org/a.md", b"---\r\ntitle: \"Quoted # not a comment\"\r\n---\r\nhi\r\n").unwrap();
        assert_eq!(e.title, "Quoted # not a comment");
        assert_eq!(e.body, "hi\r\n");
        let long = format!("# {}", "é".repeat(300));
        assert_eq!(parse_entry("org/a.md", long.as_bytes()).unwrap().title.chars().count(), 200);
    }
}
