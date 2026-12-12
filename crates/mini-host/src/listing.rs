//! Package listing material (`listing/`): the rules for screenshots and `listing.json`, in one place.
//!
//! Spec: docs/design/app-kinds.md § 5.2, change request AK5, decision D30 (screenshots live in the package, so they
//! are covered by the package sha256, work offline and are reviewed with the version).
//!
//! The same rules run when a package is installed (`apps::parse_package`), in `tools/pack-apps.mjs` (`tools/listing.mjs`)
//! and are meant for `mini app pack` (`check` takes plain file facts, so any packer can call it). Both implementations
//! pass `sdk/js/contract/listing.cases.json`, so they cannot drift.

use serde::Serialize;
use serde_json::Value;

pub const MAX_SCREENSHOTS: usize = 6;
pub const MAX_SCREENSHOT_BYTES: u64 = 2 * 1024 * 1024;
pub const MAX_LISTING_JSON_BYTES: u64 = 32 * 1024;
/// Everything under `listing/` together.
pub const MAX_LISTING_BYTES: u64 = 12 * 1024 * 1024;
/// A screenshot may be at most this many pixels on a side.
pub const MAX_SIDE: u32 = 4096;
pub const SUMMARY_MAX: usize = 140;
pub const KEYWORDS_MAX: usize = 8;
pub const KEYWORD_LEN: usize = 32;
pub const ALT_MAX: usize = 200;
pub const SURFACE_MAX: usize = 40;
pub const WHATS_NEW_MAX: usize = 600;
pub const URL_MAX: usize = 200;
/// How many host programs a listing may name in `needs`, and the longest name.
pub const NEEDS_MAX: usize = 8;
pub const NEED_LEN: usize = 64;
/// How many leading bytes of a screenshot `check` needs (PNG signature + IHDR, RIFF header).
pub const HEAD_BYTES: usize = 32;

/// What a packer knows about one file under `listing/`.
#[derive(Debug, Clone)]
pub struct File {
    /// Package path, such as `listing/screenshots/home.png`.
    pub path: String,
    pub size: u64,
    /// The first `HEAD_BYTES` bytes (fewer for a smaller file).
    pub head: Vec<u8>,
    /// The whole file, for `listing/listing.json` only (the packer may leave it out when it is larger than the cap).
    pub body: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Screenshot {
    /// Relative to `listing/`, such as `screenshots/home.png`.
    pub file: String,
    pub alt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub surface: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub summary: String,
    pub keywords: Vec<String>,
    pub homepage: Option<String>,
    pub support: Option<String>,
    pub license: Option<String>,
    pub screenshots: Vec<Screenshot>,
    pub whats_new: Option<String>,
    /// Programs on the person's computer the app runs (`python3`, `npx`), so the Library can say so before the install.
    pub needs: Vec<String>,
}

fn mb(n: u64) -> String {
    format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
}

/// A program name as `needs` lists it: lower case, starting with a letter or digit, no path and no spaces.
pub fn program_name_ok(name: &str) -> bool {
    let first_ok = name.chars().next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
    first_ok && name.len() <= NEED_LEN && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | '_' | '+'))
}

/// The `needs` of a listing a catalogue sent, for the Library: the valid names, in order and without repeats, at most
/// [`NEEDS_MAX`]. One bad name (or a `needs` that is not a list) is left out and never costs the entry its place.
pub fn clean_needs(raw: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for n in raw.as_array().into_iter().flatten().filter_map(Value::as_str) {
        if program_name_ok(n) && !out.iter().any(|o| o == n) && out.len() < NEEDS_MAX {
            out.push(n.to_string());
        }
    }
    out
}

fn name_ok(name: &str) -> bool {
    let mut cs = name.chars();
    let first_ok = cs.next().map(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).unwrap_or(false);
    first_ok && name.len() <= 64 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | '_'))
}

/// Pixel size from a PNG header, if it is one.
fn png_size(head: &[u8]) -> Option<(u32, u32)> {
    const SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    if head.len() < 24 || head[..8] != SIG || &head[12..16] != b"IHDR" {
        return None;
    }
    let w = u32::from_be_bytes([head[16], head[17], head[18], head[19]]);
    let h = u32::from_be_bytes([head[20], head[21], head[22], head[23]]);
    Some((w, h))
}

fn is_webp(head: &[u8]) -> bool {
    head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"WEBP"
}

fn text_field(v: &Value, key: &str, max: usize, what: &str) -> Result<Option<String>, String> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            if s.chars().count() > max {
                return Err(format!("listing.json: {what} is {} characters; the most is {max}.", s.chars().count()));
            }
            if s.chars().any(|c| c.is_control() && c != '\n') {
                return Err(format!("listing.json: {what} has a control character."));
            }
            Ok(Some(s.clone()))
        }
        Some(_) => Err(format!("listing.json: {what} must be text.")),
    }
}

/// Check the files a package holds under `listing/`. `Ok(None)`: the package has no listing material.
/// The error is one plain sentence for the person publishing.
pub fn check(files: &[File]) -> Result<Option<Listing>, String> {
    let files: Vec<&File> = files.iter().filter(|f| f.path.starts_with("listing/")).collect();
    if files.is_empty() {
        return Ok(None);
    }
    let mut shots: Vec<&File> = Vec::new();
    let mut json: Option<&File> = None;
    let mut total: u64 = 0;
    for f in &files {
        total = total.saturating_add(f.size);
        let rest = &f.path["listing/".len()..];
        if rest == "listing.json" {
            json = Some(f);
        } else if let Some(name) = rest.strip_prefix("screenshots/").filter(|n| !n.contains('/')) {
            let ext_ok = name.ends_with(".png") || name.ends_with(".webp");
            if !ext_ok {
                return Err(format!("{} is not a PNG or WebP image. Screenshots must be .png or .webp.", f.path));
            }
            if !name_ok(name) {
                return Err(format!("{} has an unusual name. Use lowercase letters, digits, dots, dashes and underscores.", f.path));
            }
            shots.push(f);
        } else {
            return Err(format!("{} does not belong in listing/. It may hold listing.json and a screenshots/ folder only.", f.path));
        }
    }
    if total > MAX_LISTING_BYTES {
        return Err(format!("listing/ is {}; the most is {}.", mb(total), mb(MAX_LISTING_BYTES)));
    }
    if shots.len() > MAX_SCREENSHOTS {
        return Err(format!("listing/ has {} screenshots; the most is {MAX_SCREENSHOTS}.", shots.len()));
    }
    for f in &shots {
        if f.size > MAX_SCREENSHOT_BYTES {
            return Err(format!("{} is {}. Each screenshot can be {} at most.", f.path, mb(f.size), mb(MAX_SCREENSHOT_BYTES).replace(".0", "")));
        }
        if f.path.ends_with(".png") {
            match png_size(&f.head) {
                None => return Err(format!("{} is not a PNG image.", f.path)),
                Some((w, h)) if w == 0 || h == 0 => return Err(format!("{} has no pixels.", f.path)),
                Some((w, h)) if w > MAX_SIDE || h > MAX_SIDE => {
                    return Err(format!("{} is {w} by {h} pixels; the most is {MAX_SIDE} on a side.", f.path));
                }
                Some(_) => {}
            }
        } else if !is_webp(&f.head) {
            return Err(format!("{} is not a WebP image.", f.path));
        }
    }

    let mut out = Listing::default();
    match json {
        None => {
            if !shots.is_empty() {
                return Err("Screenshots need alt text. Add listing/listing.json with an alt for each one.".into());
            }
            return Ok(Some(out));
        }
        Some(j) => {
            if j.size > MAX_LISTING_JSON_BYTES {
                return Err(format!("listing/listing.json is {} bytes; the most is {MAX_LISTING_JSON_BYTES}.", j.size));
            }
            let body = j.body.as_deref().ok_or("listing/listing.json could not be read.")?;
            let v: Value = serde_json::from_slice(body).map_err(|e| format!("listing/listing.json is not valid JSON: {e}."))?;
            if !v.is_object() {
                return Err("listing/listing.json must be a JSON object.".into());
            }
            out.summary = text_field(&v, "summary", SUMMARY_MAX, "summary")?.unwrap_or_default();
            out.homepage = text_field(&v, "homepage", URL_MAX, "homepage")?;
            out.support = text_field(&v, "support", URL_MAX, "support")?;
            out.license = text_field(&v, "license", 64, "license")?;
            out.whats_new = text_field(&v, "whatsNew", WHATS_NEW_MAX, "whatsNew")?;
            match v.get("needs") {
                None | Some(Value::Null) => {}
                Some(Value::Array(a)) => {
                    if a.len() > NEEDS_MAX {
                        return Err(format!("listing.json: {} needs; the most is {NEEDS_MAX}.", a.len()));
                    }
                    for n in a {
                        let n = n.as_str().ok_or("listing.json: each need must be text.")?;
                        if !program_name_ok(n) {
                            return Err(format!("listing.json: a need must be a program name in lower case (such as python3), not {n:?}."));
                        }
                        if out.needs.iter().any(|o| o == n) {
                            return Err(format!("listing.json: {n} is listed twice in needs."));
                        }
                        out.needs.push(n.to_string());
                    }
                }
                Some(_) => return Err("listing.json: needs must be a list.".into()),
            }
            match v.get("keywords") {
                None | Some(Value::Null) => {}
                Some(Value::Array(a)) => {
                    if a.len() > KEYWORDS_MAX {
                        return Err(format!("listing.json: {} keywords; the most is {KEYWORDS_MAX}.", a.len()));
                    }
                    for k in a {
                        let k = k.as_str().ok_or("listing.json: each keyword must be text.")?;
                        if k.is_empty() || k.chars().count() > KEYWORD_LEN {
                            return Err(format!("listing.json: a keyword must be 1 to {KEYWORD_LEN} characters."));
                        }
                        out.keywords.push(k.to_string());
                    }
                }
                Some(_) => return Err("listing.json: keywords must be a list.".into()),
            }
            let listed: Vec<Value> = match v.get("screenshots") {
                None | Some(Value::Null) => Vec::new(),
                Some(Value::Array(a)) => a.clone(),
                Some(_) => return Err("listing.json: screenshots must be a list.".into()),
            };
            if listed.len() > MAX_SCREENSHOTS {
                return Err(format!("listing.json lists {} screenshots; the most is {MAX_SCREENSHOTS}.", listed.len()));
            }
            for s in &listed {
                let file = s.get("file").and_then(Value::as_str).ok_or("listing.json: each screenshot needs a file.")?;
                let alt = s.get("alt").and_then(Value::as_str).map(str::trim).unwrap_or("");
                if alt.is_empty() {
                    return Err(format!("listing.json: the screenshot {file} needs alt text."));
                }
                if alt.chars().count() > ALT_MAX {
                    return Err(format!("listing.json: the alt text of {file} is longer than {ALT_MAX} characters."));
                }
                let surface = text_field(s, "surface", SURFACE_MAX, "surface")?;
                if !shots.iter().any(|f| f.path == format!("listing/{file}")) {
                    return Err(format!("listing.json lists {file}, but listing/{file} is not in the package."));
                }
                if out.screenshots.iter().any(|x| x.file == file) {
                    return Err(format!("listing.json lists {file} twice."));
                }
                out.screenshots.push(Screenshot { file: file.to_string(), alt: alt.to_string(), surface });
            }
            for f in &shots {
                let rel = &f.path["listing/".len()..];
                if !out.screenshots.iter().any(|s| s.file == rel) {
                    return Err(format!("{} has no alt text in listing.json. List it there.", f.path));
                }
            }
        }
    }
    Ok(Some(out))
}

/// Top section of a `CHANGELOG.md`: the text under the first `## ` heading, up to the next one.
pub fn changelog_top(text: &str) -> Option<String> {
    let mut lines = text.lines().skip_while(|l| !l.starts_with("## "));
    lines.next()?;
    let body: Vec<&str> = lines.take_while(|l| !l.starts_with("## ")).collect();
    let s = body.join("\n").trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s.chars().take(WHATS_NEW_MAX).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn bytes_of(spec: &Value) -> (u64, Vec<u8>, Option<Vec<u8>>) {
        let kind = spec["kind"].as_str().unwrap_or("bytes");
        let size = spec["size"].as_u64().unwrap_or(0);
        match kind {
            "png" => {
                let (w, h) = (spec["w"].as_u64().unwrap_or(16) as u32, spec["h"].as_u64().unwrap_or(16) as u32);
                let mut b = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, b'I', b'H', b'D', b'R'];
                b.extend_from_slice(&w.to_be_bytes());
                b.extend_from_slice(&h.to_be_bytes());
                b.resize(b.len().max(33), 0);
                (size.max(b.len() as u64), b[..HEAD_BYTES.min(b.len())].to_vec(), None)
            }
            "webp" => {
                let mut b = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
                b.resize(b.len().max(32), 0);
                (size.max(b.len() as u64), b[..HEAD_BYTES.min(b.len())].to_vec(), None)
            }
            "json" => {
                let t = spec["json"].to_string().into_bytes();
                (t.len() as u64, t.iter().take(HEAD_BYTES).copied().collect(), Some(t))
            }
            "text" => {
                let t = spec["text"].as_str().unwrap_or("hello").as_bytes().to_vec();
                (size.max(t.len() as u64), t.iter().take(HEAD_BYTES).copied().collect(), None)
            }
            _ => (size, vec![0; (size as usize).min(HEAD_BYTES)], None),
        }
    }

    /// The shared fixture: the JavaScript packer runs the same file (tools/listing.test.mjs).
    #[test]
    fn shared_cases() {
        let cases: Value = serde_json::from_str(include_str!("../../../sdk/js/contract/listing.cases.json")).unwrap();
        let list = cases["cases"].as_array().unwrap();
        assert!(list.len() >= 15);
        for c in list {
            let files: Vec<File> = c["files"]
                .as_array()
                .unwrap()
                .iter()
                .map(|f| {
                    let (size, head, body) = bytes_of(f);
                    File { path: f["path"].as_str().unwrap().into(), size, head, body }
                })
                .collect();
            let got = check(&files);
            match c["error"].as_str() {
                None => assert!(got.is_ok(), "{}: {:?}", c["name"], got.err()),
                Some(sub) => {
                    let e = got.err().unwrap_or_else(|| panic!("{}: expected an error containing {sub:?}", c["name"]));
                    assert!(e.contains(sub), "{}: {e:?} should contain {sub:?}", c["name"]);
                }
            }
        }
    }

    #[test]
    fn needs_are_checked_strictly_in_a_package_and_cleaned_in_a_catalogue() {
        let listing = |needs: Value| {
            let body = json!({ "summary": "S", "needs": needs }).to_string().into_bytes();
            check(&[File { path: "listing/listing.json".into(), size: body.len() as u64, head: vec![], body: Some(body) }])
        };
        assert_eq!(listing(json!(["python3", "npx"])).unwrap().unwrap().needs, ["python3", "npx"]);
        for bad in [json!("python3"), json!([7]), json!(["/usr/bin/python3"]), json!(["Python3"]), json!(["a", "a"]), json!((0..9).map(|i| format!("p{i}")).collect::<Vec<_>>())] {
            assert!(listing(bad.clone()).is_err(), "{bad} should be refused");
        }
        assert_eq!(clean_needs(&json!(["python3", 7, "../sh", "npx", "python3", "Bad Name"])), ["python3", "npx"]);
        assert!(clean_needs(&json!("python3")).is_empty());
        assert!(clean_needs(&Value::Null).is_empty());
        assert_eq!(clean_needs(&json!((0..12).map(|i| format!("p{i}")).collect::<Vec<_>>())).len(), NEEDS_MAX);
    }

    #[test]
    fn parses_the_listing_and_the_changelog() {
        let j = json!({"summary": "Quick notes", "keywords": ["notes"], "screenshots": [{"file": "screenshots/a.png", "alt": "The list", "surface": "view"}], "whatsNew": "Faster."});
        let (size, head, _) = bytes_of(&json!({"kind": "png", "size": 100}));
        let body = j.to_string().into_bytes();
        let l = check(&[
            File { path: "listing/listing.json".into(), size: body.len() as u64, head: vec![], body: Some(body) },
            File { path: "listing/screenshots/a.png".into(), size, head, body: None },
        ])
        .unwrap()
        .unwrap();
        assert_eq!(l.summary, "Quick notes");
        assert_eq!(l.screenshots[0].alt, "The list");
        assert_eq!(l.whats_new.as_deref(), Some("Faster."));
        assert_eq!(changelog_top("# Log\n\n## 1.1.0\n- Faster\n\n## 1.0.0\n- First\n").as_deref(), Some("- Faster"));
        assert_eq!(changelog_top("nothing"), None);
    }
}
