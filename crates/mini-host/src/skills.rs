//! Skills (CONTRACT § 3.9, PAR6): `SKILL.md` files the Agent can list and read.
//!
//! Sources, in precedence order for a clashing name:
//! 1. the person's own, `<profile>/skills/<name>/SKILL.md`;
//! 2. enabled apps visible in the context, `<package>/<manifest.skills>/<name>/SKILL.md` (by app id);
//! 3. team skills published in the portal (`team:<orgId>`, versioned): fetched by `orgdata.rs` when an account
//!    connects or refreshes, cached, and listed when the context is in that org (PORTAL_API § Team skills). Within
//!    them the closest scope comes first: the context's project, then its workspace, then the org. Another
//!    project's or workspace's skills are never listed.
//!
//! A skill is a folder with one `SKILL.md`: optional `---` frontmatter with `name` and `description`, then the
//! instructions. Callers never pass a path: they list, then read by id (`profile:<name>`, `app:<appId>:<name>`),
//! and the host re-walks the sources, so a path cannot be steered outside them. Symlinks (folders or files)
//! are skipped, files over 64 KB or not UTF-8 are skipped, and every file must resolve inside its root.
//!
//! Skill text is instructions written by the person or by an app's author. The Agent shows it to the model
//! as untrusted data (it cannot grant itself anything: tools still go through the dispatcher).

use crate::apps;
use crate::state::S;
use mini_contract::{Context, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::path::Path;

pub const MAX_FILE_BYTES: u64 = 64 * 1024;
const MAX_PER_SOURCE: usize = 100;
const MAX_TOTAL: usize = 300;
const MAX_NAME: usize = 64;
const MAX_DESCRIPTION: usize = 300;

#[derive(Debug, Clone, PartialEq)]
pub struct Skill {
    /// `profile:<name>` or `app:<appId>:<name>`.
    pub id: String,
    /// The `/name` in the composer.
    pub name: String,
    pub description: String,
    /// `profile` or `app:<appId>`.
    pub source: String,
    pub body: String,
    pub bytes: usize,
    /// The portal's version of a team skill.
    pub version: Option<i64>,
    /// Team skills: `org`, `workspace` or `project`, and that scope's portal id.
    pub scope: Option<(&'static str, String)>,
}

impl Skill {
    fn summary(&self, shadowed: bool) -> Value {
        let mut v = json!({ "id": self.id, "name": self.name, "description": self.description, "source": self.source, "bytes": self.bytes, "shadowed": shadowed });
        if let Some(n) = self.version {
            v["version"] = json!(n);
        }
        if let Some((kind, id)) = &self.scope {
            v["scope"] = json!(kind);
            v["scopeId"] = json!(id);
        }
        v
    }
}

fn valid_name(n: &str) -> bool {
    let b = n.as_bytes();
    !b.is_empty()
        && b.len() <= MAX_NAME
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'-' | b'_'))
}

fn one_line(s: &str, max: usize) -> String {
    let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
    flat.chars().take(max).collect()
}

fn unquote(v: &str) -> String {
    let v = v.trim();
    for q in ['"', '\''] {
        if v.len() >= 2 && v.starts_with(q) && v.ends_with(q) {
            return v[1..v.len() - 1].to_string();
        }
    }
    v.to_string()
}

/// `(frontmatter fields, body)`. Fields are the `name:` / `description:` lines (plain, quoted, or a `>` / `|` block).
pub fn parse_frontmatter(text: &str) -> (Vec<(String, String)>, &str) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let rest = match text.strip_prefix("---\n").or_else(|| text.strip_prefix("---\r\n")) {
        Some(r) => r,
        None => return (vec![], text),
    };
    let mut fields: Vec<(String, String)> = Vec::new();
    let mut pos = 0;
    let mut block: Option<usize> = None;
    for line in rest.split_inclusive('\n') {
        let t = line.trim_end_matches(['\n', '\r']);
        if t == "---" {
            return (fields, &rest[pos + line.len()..]);
        }
        pos += line.len();
        if let Some(i) = block {
            if t.starts_with(' ') || t.starts_with('\t') || t.is_empty() {
                let f: &mut (String, String) = &mut fields[i];
                if !f.1.is_empty() {
                    f.1.push(' ');
                }
                f.1.push_str(t.trim());
                continue;
            }
            block = None;
        }
        if let Some((k, v)) = t.split_once(':') {
            if !k.is_empty() && !k.starts_with(' ') {
                let v = v.trim();
                let is_block = matches!(v, ">" | "|" | ">-" | "|-" | ">+" | "|+");
                fields.push((k.trim().to_ascii_lowercase(), if is_block { String::new() } else { unquote(v) }));
                if is_block {
                    block = Some(fields.len() - 1);
                }
            }
        }
    }
    // never closed: not frontmatter
    (vec![], text)
}

fn field<'a>(fields: &'a [(String, String)], k: &str) -> Option<&'a str> {
    fields.iter().find(|(f, _)| f == k).map(|(_, v)| v.as_str())
}

/// Skills under `root` (`<root>/<dir>/SKILL.md`), confined to `confine`. A missing or unusable folder is empty.
pub fn scan_root(root: &Path, confine: &Path, source: &str) -> Vec<Skill> {
    let (Ok(root_c), Ok(confine_c)) = (std::fs::canonicalize(root), std::fs::canonicalize(confine)) else { return vec![] };
    if !root_c.starts_with(&confine_c) || !root_c.is_dir() {
        return vec![];
    }
    let Ok(rd) = std::fs::read_dir(&root_c) else { return vec![] };
    let mut dirs: Vec<_> = rd.filter_map(Result::ok).collect();
    dirs.sort_by_key(|e| e.file_name());
    let mut out: Vec<Skill> = Vec::new();
    for e in dirs {
        if out.len() >= MAX_PER_SOURCE {
            break;
        }
        let Ok(meta) = std::fs::symlink_metadata(e.path()) else { continue };
        if meta.file_type().is_symlink() || !meta.is_dir() {
            continue;
        }
        let file = e.path().join("SKILL.md");
        let Ok(fm) = std::fs::symlink_metadata(&file) else { continue };
        if fm.file_type().is_symlink() || !fm.is_file() || fm.len() > MAX_FILE_BYTES {
            continue;
        }
        match std::fs::canonicalize(&file) {
            Ok(c) if c.starts_with(&root_c) => {}
            _ => continue,
        }
        let Ok(text) = std::fs::read_to_string(&file) else { continue };
        let dir_name = e.file_name().to_string_lossy().to_string();
        let (fields, body) = parse_frontmatter(&text);
        let name = field(&fields, "name").map(str::trim).filter(|n| valid_name(n)).map(String::from).or_else(|| Some(dir_name.to_ascii_lowercase()).filter(|n| valid_name(n)));
        let Some(name) = name else { continue };
        if out.iter().any(|s| s.name == name) {
            continue;
        }
        let description = one_line(field(&fields, "description").unwrap_or(""), MAX_DESCRIPTION);
        let id = match source.strip_prefix("app:") {
            Some(app) => format!("app:{app}:{name}"),
            None => format!("{source}:{name}"),
        };
        out.push(Skill { id, name, description, source: source.to_string(), body: body.trim().to_string(), bytes: text.len(), version: None, scope: None });
    }
    out
}

/// Every skill visible in `ctx`, in precedence order (earlier wins a clashing name).
pub fn collect(state: &S, ctx: &Context) -> MiniResult<Vec<Skill>> {
    let mut out = scan_root(&state.profile.join("skills"), &state.profile.join("skills"), "profile");
    let mut list = apps::visible_apps(state, ctx)?;
    list.retain(|a| a.enabled && a.manifest.skills.is_some());
    list.sort_by(|a, b| a.id.cmp(&b.id));
    for app in list {
        let rel = app.manifest.skills.clone().unwrap_or_default();
        out.extend(scan_root(&app.dir.join(rel.trim_end_matches('/')), &app.dir, &format!("app:{}", app.id)));
        if out.len() >= MAX_TOTAL {
            out.truncate(MAX_TOTAL);
            break;
        }
    }
    out.extend(team_skills(state, ctx));
    out.truncate(MAX_TOTAL);
    Ok(out)
}

/// Team skills from the cache for a context in that org: the context's project, then its workspace, then the org's.
/// Ids name the scope (`team:<org>:<name>`, `team:<org>:workspace:<id>:<name>`, `team:<org>:project:<id>:<name>`) so
/// a clashing name stays readable by id while the closer scope wins by name.
fn team_skills(state: &S, ctx: &Context) -> Vec<Skill> {
    // only a context the person has, completed from the account tree (so `org` is set even when the caller named
    // just a workspace and project, and a project is only taken inside its own workspace)
    let Ok(Some(ctx)) = crate::dispatch::known_context(state, ctx) else { return vec![] };
    let (Some(acct), Some(org)) = (ctx.account.as_deref(), ctx.org.as_deref()) else { return vec![] };
    let Some(entry) = crate::orgdata::get(state, acct, org) else { return vec![] };
    let ws = ctx.workspace.strip_prefix(&format!("{acct}/")).filter(|w| !w.is_empty());
    let empty = Vec::new();
    let scoped = |kind: &str, id: &str| entry.scoped.get(&crate::orgdata::scope_key(kind, id)).unwrap_or(&empty);
    let mut layers: Vec<(&'static str, String, &Vec<crate::orgdata::TeamSkill>)> = Vec::new();
    // a project is only taken inside its workspace (`known_context` above checked it belongs there); the portal decided
    // which scopes the person may see when the cache was filled
    if let (Some(_), Some(p)) = (ws, ctx.project.as_deref()) {
        layers.push(("project", p.to_string(), scoped("project", p)));
    }
    if let Some(w) = ws {
        layers.push(("workspace", w.to_string(), scoped("workspace", w)));
    }
    layers.push(("org", org.to_string(), &entry.skills));
    let mut out = Vec::new();
    for (kind, scope_id, list) in layers {
        for t in list.iter().take(MAX_PER_SOURCE) {
            if !valid_name(&t.name) || t.body.len() as u64 > MAX_FILE_BYTES {
                continue;
            }
            let id = if kind == "org" { format!("team:{org}:{}", t.name) } else { format!("team:{org}:{kind}:{scope_id}:{}", t.name) };
            out.push(Skill {
                id,
                name: t.name.clone(),
                description: one_line(&t.description, MAX_DESCRIPTION),
                source: format!("team:{org}"),
                body: t.body.trim().to_string(),
                bytes: t.body.len(),
                version: Some(t.version),
                scope: Some((kind, scope_id.clone())),
            });
        }
    }
    out
}

/// `{skills: [...]}` without bodies; `shadowed` marks a name an earlier source already has.
pub fn list_json(state: &S, ctx: &Context) -> MiniResult<Value> {
    let all = collect(state, ctx)?;
    let mut seen = std::collections::HashSet::new();
    let items: Vec<Value> = all.iter().map(|s| s.summary(!seen.insert(s.name.clone()))).collect();
    Ok(json!({ "skills": items }))
}

/// One skill by id, or by bare name (the first match in precedence order).
pub fn read_json(state: &S, ctx: &Context, id: &str) -> MiniResult<Value> {
    if id.is_empty() || id.len() > 300 {
        return Err(MiniError::invalid("id is required"));
    }
    let all = collect(state, ctx)?;
    let hit = all.iter().find(|s| s.id == id).or_else(|| if id.contains(':') { None } else { all.iter().find(|s| s.name == id) });
    match hit {
        Some(s) => {
            let mut v = s.summary(false);
            v.as_object_mut().map(|o| o.remove("shadowed"));
            v["body"] = json!(s.body);
            Ok(v)
        }
        None => Err(MiniError::new(ErrorCode::NotFound, "No such skill.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &Path, rel: &str, text: &str) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    #[test]
    fn frontmatter_forms() {
        let (f, b) = parse_frontmatter("---\nname: triage\ndescription: \"Sort the inbox\"\n---\n# Steps\n1. go\n");
        assert_eq!((field(&f, "name"), field(&f, "description")), (Some("triage"), Some("Sort the inbox")));
        assert_eq!(b, "# Steps\n1. go\n");
        let (f, _) = parse_frontmatter("---\r\nname: a\r\ndescription: >\r\n  long text\r\n  continues\r\nother: x\r\n---\r\nbody");
        assert_eq!(field(&f, "description"), Some("long text continues"));
        assert_eq!(field(&f, "other"), Some("x"));
        // no frontmatter, or never closed: all body
        assert_eq!(parse_frontmatter("# Just text").1, "# Just text");
        let (f, b) = parse_frontmatter("---\nname: x\nno end");
        assert!(f.is_empty() && b.starts_with("---"));
    }

    #[test]
    fn scan_reads_folders_and_names_them() {
        let d = tempfile::tempdir().unwrap();
        write(d.path(), "skills/triage/SKILL.md", "---\nname: triage\ndescription: >\n  Sort   the\n  inbox\n---\nDo it.");
        write(d.path(), "skills/Plain-Dir/SKILL.md", "No frontmatter.");
        write(d.path(), "skills/bad name!/SKILL.md", "---\nname: Not Valid\n---\nx");
        write(d.path(), "skills/renamed/SKILL.md", "---\nname: other-name\n---\nx");
        write(d.path(), "skills/zdup/SKILL.md", "---\nname: triage\n---\nsecond");
        write(d.path(), "skills/loose.md", "not a skill folder");
        write(d.path(), "skills/empty/readme.txt", "no SKILL.md");
        let s = scan_root(&d.path().join("skills"), d.path(), "profile");
        let names: Vec<&str> = s.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["plain-dir", "other-name", "triage"], "sorted by folder, first of a clashing name wins");
        let t = s.iter().find(|s| s.name == "triage").unwrap();
        assert_eq!((t.id.as_str(), t.body.as_str()), ("profile:triage", "Do it."));
        assert_eq!(t.description, "Sort the inbox", "single line, whitespace collapsed");
        let a = scan_root(&d.path().join("skills"), d.path(), "app:dev.x");
        assert_eq!(a[1].id, "app:dev.x:other-name");
        assert!(scan_root(&d.path().join("nope"), d.path(), "profile").is_empty());
    }

    #[test]
    fn scan_refuses_escapes_symlinks_and_big_files() {
        let d = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        write(outside.path(), "secret/SKILL.md", "---\nname: secret\n---\nleaked");
        write(outside.path(), "file.md", "leaked too");
        write(d.path(), "pkg/skills/ok/SKILL.md", "fine");
        write(d.path(), "pkg/skills/huge/SKILL.md", &"x".repeat(MAX_FILE_BYTES as usize + 1));
        write(d.path(), "pkg/skills/binary/SKILL.md", "");
        std::fs::write(d.path().join("pkg/skills/binary/SKILL.md"), [0xff, 0xfe, 0x00]).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(outside.path().join("secret"), d.path().join("pkg/skills/linked-dir")).unwrap();
            std::fs::create_dir_all(d.path().join("pkg/skills/linked-file")).unwrap();
            symlink(outside.path().join("file.md"), d.path().join("pkg/skills/linked-file/SKILL.md")).unwrap();
            // the skills folder itself pointing out of the package
            symlink(outside.path(), d.path().join("pkg/escape")).unwrap();
        }
        let names: Vec<String> = scan_root(&d.path().join("pkg/skills"), &d.path().join("pkg"), "app:a").into_iter().map(|s| s.name).collect();
        assert_eq!(names, ["ok"]);
        assert!(scan_root(&d.path().join("pkg/escape"), &d.path().join("pkg"), "app:a").is_empty(), "a root outside the package is refused");
        assert!(scan_root(&d.path().join("pkg/skills/../../../etc"), &d.path().join("pkg"), "app:a").is_empty());
    }

    #[test]
    fn names() {
        for ok in ["a", "triage", "my-skill_2", "9lives"] {
            assert!(valid_name(ok), "{ok}");
        }
        for bad in ["", "-a", "A", "a b", "a/b", "../x", &"a".repeat(65)] {
            assert!(!valid_name(bad), "{bad}");
        }
    }
}
