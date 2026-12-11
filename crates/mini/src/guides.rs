//! `mini skills`: the host's skills, and the guides built into this program.
//!
//! A built-in guide is Markdown under `crates/mini/guides/`, compiled in, so `mini skills get <name>` works with no
//! host running and always describes the binary that printed it. `mini skills stub` writes a short pointer file into
//! another agent's skills folder: the pointer says "run `mini skills get <name>`" and carries no version, so it does
//! not go stale when Mini is upgraded.
//!
//! Reading a guide runs nothing, so these commands take no `--as-agent`. The host's own list and its read route are
//! the person's and answer 403 to an external agent.

use crate::{error_text, print_json, Client};
use anyhow::{anyhow, bail, Context, Result};
use include_dir::{include_dir, Dir};
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};

static GUIDES: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/guides");

/// The line that marks a `SKILL.md` as one this program wrote, and so may rewrite.
pub(crate) const STUB_MARKER: &str = "<!-- mini-skill-stub -->";

/// An existing `SKILL.md` larger than this is somebody else's: it is not read, and not replaced without `--force`.
const MAX_STUB_BYTES: u64 = 64 * 1024;

/// What `--as-agent` gets on `mini skills`.
const NO_AGENT_HERE: &str = "--as-agent does not apply to `mini skills`: reading a guide runs nothing in Mini";

pub(crate) struct Guide {
    /// The file stem, the frontmatter `name` and the name on the command line. Starts with `mini-`, so it cannot be
    /// mistaken for a scoped host id (`profile:<name>`, `app:<appId>:<name>`).
    pub name: &'static str,
    /// The first `# ` heading of the body, else the name.
    pub title: String,
    pub description: String,
    /// The Markdown after the frontmatter.
    pub body: &'static str,
}

/// Every built-in guide, sorted by name. A file whose frontmatter does not name it is not a guide (the tests keep
/// every shipped file valid).
pub(crate) fn all() -> Vec<Guide> {
    let mut guides: Vec<Guide> = GUIDES
        .files()
        .filter(|f| f.path().extension().is_some_and(|e| e == "md"))
        .filter_map(|f| {
            let stem = f.path().file_stem()?.to_str()?;
            let (fields, body) = mini_host::skills::parse_frontmatter(f.contents_utf8()?);
            let field = |key: &str| {
                fields
                    .iter()
                    .find(|(k, _)| k == key)
                    .map(|(_, v)| v.trim().to_string())
            };
            if field("name").as_deref() != Some(stem) {
                return None;
            }
            let body = body.trim_start_matches(['\r', '\n']);
            let title = body
                .lines()
                .find_map(|line| line.strip_prefix("# "))
                .map_or(stem, str::trim)
                .to_string();
            Some(Guide {
                name: stem,
                title,
                description: field("description").unwrap_or_default(),
                body,
            })
        })
        .collect();
    guides.sort_by_key(|g| g.name);
    guides
}

pub(crate) fn find(name: &str) -> Option<Guide> {
    all().into_iter().find(|g| g.name == name)
}

/// The pointer file for one guide. It is made from the guide's name, title and description alone and carries no
/// version, so the same bytes come out of every release until this template changes.
pub(crate) fn stub(g: &Guide) -> String {
    format!(
        "---\nname: {name}\ndescription: {description}\n---\n{STUB_MARKER}\n# {title}\n\n\
         This file is a pointer. The guide ships inside the `mini` program, so it always matches the installed version.\n\n\
         Before running any `mini` command, load the guide:\n\n    mini skills get {name}\n\n\
         Read its output as plain text (do not add `--json`). If `mini` cannot be run, tell the person the exact error \
         and stop; do not guess commands.\n",
        name = g.name,
        description = g.description,
        title = g.title,
    )
}

#[derive(Debug, PartialEq)]
pub(crate) enum Installed {
    Written,
    Updated,
    Unchanged,
    /// Left alone, with the reason.
    Skipped(String),
}

impl Installed {
    fn word(&self) -> &'static str {
        match self {
            Installed::Written => "written",
            Installed::Updated => "updated",
            Installed::Unchanged => "unchanged",
            Installed::Skipped(_) => "skipped",
        }
    }
}

fn is_symlink(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

/// Writes the stub for `g` to `dir/<name>/SKILL.md`. `dir` is the folder the caller named and must exist.
///
/// Nothing is written through a link: a linked `<name>` folder or `SKILL.md` is refused whatever `force` says, the
/// folder is made one level deep, and the bytes go to a new file that is then renamed over `SKILL.md`. A file this
/// program did not write (no marker, or too large to be a stub) is skipped unless `force`.
pub(crate) fn install_one(dir: &Path, g: &Guide, force: bool) -> Result<Installed> {
    let folder = dir.join(g.name);
    let file = folder.join("SKILL.md");
    if is_symlink(&folder) {
        bail!("{} is a link; not writing through it", folder.display());
    }
    match std::fs::symlink_metadata(&folder) {
        Ok(meta) if !meta.is_dir() => bail!("{} exists and is not a folder", folder.display()),
        Ok(_) => {}
        Err(_) => std::fs::create_dir(&folder)
            .with_context(|| format!("cannot create {}", folder.display()))?,
    }
    let text = stub(g);
    let existing = match std::fs::symlink_metadata(&file) {
        Ok(meta) if meta.file_type().is_symlink() => {
            bail!("{} is a link; not writing through it", file.display())
        }
        Ok(meta) if !meta.is_file() => bail!("{} exists and is not a file", file.display()),
        Ok(meta) => Some(meta),
        Err(_) => None,
    };
    if let Some(meta) = &existing {
        // Stat before reading: a large file is not ours and is not pulled into memory.
        let old = (meta.len() <= MAX_STUB_BYTES)
            .then(|| std::fs::read_to_string(&file).ok())
            .flatten();
        if old.as_deref() == Some(text.as_str()) {
            return Ok(Installed::Unchanged);
        }
        let ours = old.is_some_and(|old| old.lines().any(|line| line.trim() == STUB_MARKER));
        if !ours && !force {
            return Ok(Installed::Skipped(
                "a SKILL.md that Mini did not write is already there; pass --force to replace it"
                    .into(),
            ));
        }
    }
    let temp = folder.join(format!(".SKILL.md.{}.tmp", std::process::id()));
    let written = (|| -> std::io::Result<()> {
        let mut out = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        out.write_all(text.as_bytes())?;
        out.sync_all()?;
        drop(out);
        // A rename replaces the name; it never writes through whatever the name pointed at.
        std::fs::rename(&temp, &file)
    })();
    if let Err(e) = written {
        let _ = std::fs::remove_file(&temp);
        return Err(anyhow!("cannot write {}: {e}", file.display()));
    }
    Ok(if existing.is_some() {
        Installed::Updated
    } else {
        Installed::Written
    })
}

/// Percent-encodes a query value: RFC 3986 unreserved characters pass through, every other byte becomes `%XX`.
pub(crate) fn encode_query(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn host_get(profile: Option<PathBuf>, path: &str) -> Result<Value> {
    let client = Client::from_profile(profile)?;
    let (status, result) = client.send("GET", path, None)?;
    if !(200..300).contains(&status) {
        bail!("{}", error_text(&result));
    }
    Ok(result)
}

/// `mini skills [list] [--builtin]`, `mini skills get <name|id>`, `mini skills stub <name> | --dir DIR [--force]`.
pub fn run(mut p: lexopt::Parser) -> Result<()> {
    let (mut profile, mut dir) = (None, None::<PathBuf>);
    let (mut json_output, mut builtin, mut force) = (false, false, false);
    let mut args: Vec<String> = Vec::new();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            Long("json") => json_output = true,
            Long("builtin") => builtin = true,
            Long("force") => force = true,
            Long("dir") => dir = Some(PathBuf::from(p.value()?)),
            Long("as-agent") => bail!("{NO_AGENT_HERE}"),
            Value(v) => args.push(v.string()?),
            other => return Err(other.unexpected().into()),
        }
    }
    let (sub, rest) = match args.split_first() {
        Some((sub, rest)) => (sub.as_str(), rest),
        None => ("list", &[][..]),
    };
    if sub != "list" && builtin {
        bail!("--builtin applies to `skills list` only");
    }
    if sub != "stub" && (dir.is_some() || force) {
        bail!("--dir and --force apply to `skills stub` only");
    }
    match sub {
        "list" => {
            if !rest.is_empty() {
                bail!("skills list takes no arguments");
            }
            if !builtin {
                // The host's list, as `mini skills` has always printed it.
                print_json(&host_get(profile, "/api/v1/skills?context=current")?);
                return Ok(());
            }
            let guides = all();
            if json_output {
                let items: Vec<Value> = guides
                    .iter()
                    .map(|g| {
                        json!({
                            "name": g.name, "description": g.description,
                            "bytes": g.body.len(), "source": "builtin"
                        })
                    })
                    .collect();
                print_json(&Value::Array(items));
            } else {
                for g in &guides {
                    println!("{}  {}", g.name, g.description);
                }
            }
            Ok(())
        }
        "get" => {
            let [name] = rest else {
                bail!("skills get requires one guide name or skill id (see `mini skills list --builtin`)");
            };
            // A built-in name wins over a host skill with the same bare name; `profile:<name>` still reaches that one.
            if let Some(g) = find(name) {
                if json_output {
                    print_json(&json!({
                        "name": g.name, "description": g.description, "source": "builtin",
                        "version": env!("CARGO_PKG_VERSION"), "body": g.body
                    }));
                } else {
                    print!("{}", g.body);
                    if !g.body.ends_with('\n') {
                        println!();
                    }
                }
                return Ok(());
            }
            let path = format!(
                "/api/v1/skills/read?context=current&id={}",
                encode_query(name)
            );
            let skill = host_get(profile, &path)?;
            if json_output {
                print_json(&skill);
            } else {
                let body = skill["body"]
                    .as_str()
                    .ok_or_else(|| anyhow!("the host answered without a skill body"))?;
                // A skill body is host text: keep its lines, drop anything that could drive the terminal.
                let body = crate::agentcmd::clean_text(body);
                print!("{body}");
                if !body.ends_with('\n') {
                    println!();
                }
            }
            Ok(())
        }
        "stub" => stub_command(rest, dir, force, json_output),
        other => bail!("unknown skills command: {other} (expected list, get or stub)"),
    }
}

fn stub_command(names: &[String], dir: Option<PathBuf>, force: bool, json_output: bool) -> Result<()> {
    let Some(dir) = dir else {
        if force {
            bail!("--force applies to `skills stub --dir` only");
        }
        let [name] = names else {
            bail!("skills stub requires a guide name, or --dir DIR to write every guide's pointer file");
        };
        let guide = find(name).ok_or_else(|| {
            anyhow!("no built-in guide named {name:?} (see `mini skills list --builtin`)")
        })?;
        print!("{}", stub(&guide));
        return Ok(());
    };
    if !names.is_empty() {
        bail!("skills stub takes a guide name or --dir DIR, not both");
    }
    // The folder is the caller's choice and must already be there: nothing is guessed and no home folder is assumed.
    // It may itself be a link (a dotfiles checkout); what is refused is a link inside it.
    if !std::fs::metadata(&dir).is_ok_and(|m| m.is_dir()) {
        bail!(
            "{} is not an existing folder; create it first (for example ~/.claude/skills or ~/.agents/skills)",
            dir.display()
        );
    }
    let mut report: Vec<Value> = Vec::new();
    let mut failed = false;
    for g in all() {
        let path = dir.join(g.name).join("SKILL.md");
        let (outcome, message) = match install_one(&dir, &g, force) {
            Ok(Installed::Skipped(why)) => ("skipped", Some(why)),
            Ok(done) => (done.word(), None),
            Err(e) => {
                failed = true;
                ("refused", Some(e.to_string()))
            }
        };
        if json_output {
            let mut item = json!({ "name": g.name, "path": path, "outcome": outcome });
            if let Some(message) = &message {
                item["message"] = json!(message);
            }
            report.push(item);
        } else {
            println!("{outcome} {}", path.display());
        }
        if let Some(message) = message {
            eprintln!("mini: {}: {message}", g.name);
        }
    }
    if json_output {
        print_json(&Value::Array(report));
    }
    if failed {
        bail!("some pointer files were not written");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn guide() -> Guide {
        find("mini-cli").expect("the mini-cli guide is built in")
    }

    #[test]
    fn every_guide_has_frontmatter() {
        let guides = all();
        let files = GUIDES.files().count();
        assert_eq!(guides.len(), files, "every file under guides/ is a valid guide");
        assert!(!guides.is_empty());
        for g in &guides {
            assert!(g.name.starts_with("mini-"), "{}", g.name);
            assert!(g.name.len() <= 64, "{}", g.name);
            assert!(!g.description.is_empty(), "{}", g.name);
            assert!(g.description.chars().count() <= 300, "{}", g.name);
            assert!(!g.description.contains('\n'), "{}", g.name);
            assert!(!g.body.starts_with("---"), "{}: the body has no frontmatter", g.name);
            assert_ne!(g.title, g.name, "{}: the guide starts with a heading", g.name);
        }
    }

    #[test]
    fn stub_is_a_valid_skill() {
        let g = guide();
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir(tmp.path().join(g.name)).unwrap();
        std::fs::write(tmp.path().join(g.name).join("SKILL.md"), stub(&g)).unwrap();
        let skills = mini_host::skills::scan_root(tmp.path(), tmp.path(), "test");
        assert_eq!(skills.len(), 1);
        assert_eq!((skills[0].name.as_str(), skills[0].description.as_str()), (g.name, g.description.as_str()));
    }

    #[test]
    fn stub_points_at_get() {
        let g = guide();
        let text = stub(&g);
        assert!(text.contains(&format!("    mini skills get {}\n", g.name)));
        assert!(text.lines().any(|line| line == STUB_MARKER));
        assert!(!text.contains(env!("CARGO_PKG_VERSION")), "the stub carries no version");
        assert!(text.len() as u64 <= MAX_STUB_BYTES);
    }

    #[test]
    fn install_writes_then_unchanged_then_updated() {
        let g = guide();
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join(g.name).join("SKILL.md");
        assert_eq!(install_one(tmp.path(), &g, false).unwrap(), Installed::Written);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), stub(&g));
        assert_eq!(install_one(tmp.path(), &g, false).unwrap(), Installed::Unchanged);
        // An older stub: still marked as ours, so it is brought up to date without --force.
        std::fs::write(&file, format!("{STUB_MARKER}\nold words\n")).unwrap();
        assert_eq!(install_one(tmp.path(), &g, false).unwrap(), Installed::Updated);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), stub(&g));
        let left: Vec<_> = std::fs::read_dir(tmp.path().join(g.name)).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left, ["SKILL.md"], "no temporary file is left behind");
    }

    #[test]
    fn install_skips_foreign_file_unless_forced() {
        let g = guide();
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join(g.name).join("SKILL.md");
        std::fs::create_dir(tmp.path().join(g.name)).unwrap();
        std::fs::write(&file, "# my own skill\n").unwrap();
        assert!(matches!(install_one(tmp.path(), &g, false).unwrap(), Installed::Skipped(_)));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "# my own skill\n");
        // Too large to be a stub: foreign even though the marker is in it, and not read.
        let big = format!("{STUB_MARKER}\n{}", "x".repeat(MAX_STUB_BYTES as usize));
        std::fs::write(&file, &big).unwrap();
        assert!(matches!(install_one(tmp.path(), &g, false).unwrap(), Installed::Skipped(_)));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), big);
        assert_eq!(install_one(tmp.path(), &g, true).unwrap(), Installed::Updated);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), stub(&g));
    }

    #[test]
    fn install_refuses_a_name_that_is_not_a_folder() {
        let g = guide();
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join(g.name), "a file").unwrap();
        for force in [false, true] {
            assert!(install_one(tmp.path(), &g, force).is_err());
        }
        assert_eq!(std::fs::read_to_string(tmp.path().join(g.name)).unwrap(), "a file");
    }

    #[cfg(unix)]
    #[test]
    fn install_refuses_symlink() {
        let g = guide();
        let tmp = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        // The guide's folder is a link to somewhere else.
        std::os::unix::fs::symlink(elsewhere.path(), tmp.path().join(g.name)).unwrap();
        for force in [false, true] {
            assert!(install_one(tmp.path(), &g, force).is_err());
        }
        assert_eq!(std::fs::read_dir(elsewhere.path()).unwrap().count(), 0, "nothing was written through the link");
    }

    #[cfg(unix)]
    #[test]
    fn install_replaces_by_rename() {
        let g = guide();
        let tmp = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        let target = elsewhere.path().join("precious.md");
        std::fs::write(&target, format!("{STUB_MARKER}\nprecious\n")).unwrap();
        std::fs::create_dir(tmp.path().join(g.name)).unwrap();
        let file = tmp.path().join(g.name).join("SKILL.md");
        std::os::unix::fs::symlink(&target, &file).unwrap();
        for force in [false, true] {
            assert!(install_one(tmp.path(), &g, force).is_err(), "force={force}");
            assert_eq!(std::fs::read_to_string(&target).unwrap(), format!("{STUB_MARKER}\nprecious\n"));
            assert!(is_symlink(&file), "the link itself is left as it was");
        }
    }

    #[test]
    fn encode_query_escapes() {
        assert_eq!(encode_query("profile:my skill"), "profile%3Amy%20skill");
        assert_eq!(encode_query("a-b.c_d~e"), "a-b.c_d~e");
        assert_eq!(encode_query("x&id=y#é"), "x%26id%3Dy%23%C3%A9");
    }

    /// The drift guard between a guide and the binary: the command each example runs is one `mini --help` lists.
    #[test]
    fn guide_commands_exist_in_usage() {
        let words: Vec<&str> = crate::USAGE
            .split(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
            .collect();
        for g in all() {
            for line in example_lines(&g) {
                let command = line.split_whitespace().nth(1).unwrap();
                assert!(words.contains(&command), "{}: `{line}` is not in the usage text", g.name);
            }
        }
    }

    /// Every fenced line of a guide that starts with `mini `: the command examples.
    fn example_lines(g: &Guide) -> Vec<&'static str> {
        let mut fenced = false;
        let mut lines = Vec::new();
        for line in g.body.lines() {
            if line.trim_start().starts_with("```") {
                fenced = !fenced;
            } else if fenced && line.starts_with("mini ") {
                lines.push(line);
            }
        }
        lines
    }

    #[test]
    fn every_action_example_names_the_agent_and_no_example_decides() {
        // The commands that take no agent name: they run nothing in Mini.
        let no_name = ["doctor", "skills", "--help", "--version"];
        for g in all() {
            let lines = example_lines(&g);
            assert!(lines.len() >= 10, "{}: {} examples", g.name, lines.len());
            for line in lines {
                let command = line.split_whitespace().nth(1).unwrap();
                assert!(!matches!(command, "approve" | "deny"), "an agent is never shown deciding: {line}");
                assert!(!matches!(command, "activity" | "repl"), "the person's own command in an agent guide: {line}");
                if command == "requests" {
                    assert!(line.starts_with("mini requests wait "), "the request list is the person's: {line}");
                }
                assert_eq!(line.contains(" --as-agent NAME"), !no_name.contains(&command), "{line}");
            }
        }
    }

    #[test]
    fn the_guide_states_the_identity_rule_and_who_decides() {
        let body = guide().body;
        let top: String = body.lines().take(40).collect::<Vec<_>>().join("\n");
        assert!(top.contains("--as-agent NAME"), "the identity rule is near the top");
        for needle in [
            "Mini cannot check it",
            "advice to you plus rules in the host",
            "It is not a sandbox",
            "You never run `mini approve` or `mini deny`",
            "mini requests wait REQUEST_ID --as-agent NAME",
            "run the same command again with the same input",
            "It does not run anything in",
        ] {
            assert!(body.contains(needle), "missing: {needle}");
        }
    }
}
