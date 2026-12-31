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
use mini_contract::{Actor, Context, ErrorCode, InstalledApp, MiniError, MiniResult};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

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
    /// It came with Mini, in a first-party app. Anyone else's (another app's, a team's) is theirs, whatever it calls itself.
    pub bundled: bool,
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
        if self.bundled {
            v["bundled"] = json!(true);
        }
        v["hash"] = json!(self.hash());
        v
    }

    /// What the skill says, as a fingerprint: the Agent keeps the one the person read, so a skill whose words changed since
    /// is shown to them again before it is used.
    fn hash(&self) -> String {
        let said = format!("{}\n{}\n{}", self.name, self.description, self.body);
        crate::state::sha256_hex(said.as_bytes())[..32].to_string()
    }
}

pub(crate) fn valid_name(n: &str) -> bool {
    let b = n.as_bytes();
    !b.is_empty()
        && b.len() <= MAX_NAME
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'-' | b'_'))
}

pub(crate) fn one_line(s: &str, max: usize) -> String {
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

#[cfg(test)]
thread_local! {
    static SCANNED_ROOTS: std::cell::RefCell<Option<Vec<std::path::PathBuf>>> =
        const { std::cell::RefCell::new(None) };
}

/// Skills under `root` (`<root>/<dir>/SKILL.md`), confined to `confine`. A missing or unusable folder is empty.
pub fn scan_root(root: &Path, confine: &Path, source: &str) -> Vec<Skill> {
    #[cfg(test)]
    SCANNED_ROOTS.with(|roots| {
        if let Some(roots) = roots.borrow_mut().as_mut() {
            roots.push(root.to_path_buf());
        }
    });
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
        out.push(Skill { id, name, description, source: source.to_string(), body: body.trim().to_string(), bytes: text.len(), version: None, scope: None, bundled: false });
    }
    out
}

/// The person's own skills as files: `(folder name, path, text)`. The same folders and limits as [`scan_root`], but the text as it is
/// written, so that a copy of it is the same skill. A folder whose name is no skill name is left out: no other Mini would write it.
pub(crate) fn own_files(state: &crate::state::HostState) -> Vec<(String, PathBuf, String)> {
    let root = state.profile.join("skills");
    let folders = |p: &Path| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_dir());
    let Ok(rd) = std::fs::read_dir(&root).map_err(|_| ()).and_then(|rd| if folders(&root) { Ok(rd) } else { Err(()) }) else { return vec![] };
    let mut out: Vec<_> = rd
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_str().filter(|n| valid_name(n))?.to_string();
            let file = e.path().join("SKILL.md");
            let meta = std::fs::symlink_metadata(&file).ok().filter(|m| m.is_file() && m.len() <= MAX_FILE_BYTES);
            if !folders(&e.path()) || meta.is_none() {
                return None;
            }
            let text = std::fs::read_to_string(&file).ok()?;
            Some((name, file, text))
        })
        .collect();
    out.sort();
    out.truncate(MAX_PER_SOURCE);
    out
}

/// Write one of the person's own skills as it is, as a restore brings it. A folder of that name that holds something is left alone.
pub(crate) fn add_own(state: &crate::state::HostState, name: &str, text: &str) -> MiniResult<()> {
    let io = |e: std::io::Error| MiniError::internal(format!("Could not write the skill: {e}"));
    if !valid_name(name) {
        return Err(MiniError::invalid("That is not a skill name."));
    }
    let _lock = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let root = skills_root(state, true)?.ok_or_else(|| MiniError::internal("Could not create the skills folder."))?;
    let dir = root.join(name);
    match std::fs::create_dir(&dir) {
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && is_empty_dir(&dir) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Err(name_taken()),
        made => made.map_err(io)?,
    }
    let write = || -> std::io::Result<()> {
        let mut tmp = tempfile::NamedTempFile::new_in(&root)?;
        std::io::Write::write_all(&mut tmp, text.as_bytes())?;
        tmp.as_file().sync_all()?;
        tmp.persist(dir.join("SKILL.md")).map(|_| ()).map_err(|e| e.error)
    };
    write().map_err(|e| {
        let _ = std::fs::remove_dir(&dir);
        io(e)
    })
}

/// Every skill visible in `ctx`, in precedence order (earlier wins a clashing name).
pub fn collect(state: &S, ctx: &Context) -> MiniResult<Vec<Skill>> {
    Ok(visible_skills(state, ctx, None)?.collect())
}

/// Read at most one source at a time. A lookup can stop as soon as it finds a skill in the visible order.
fn visible_skills<'a>(state: &'a S, ctx: &'a Context, fresh_team: Option<Vec<Skill>>) -> MiniResult<impl Iterator<Item = Skill> + 'a> {
    let root = state.profile.join("skills");
    let profile = std::iter::once(scan_root(&root, &root, "profile"));
    let mut installs = apps::visible_apps(state, ctx)?;
    installs.retain(|a| a.enabled && a.manifest.skills.is_some());
    installs.sort_by(|a, b| a.id.cmp(&b.id));
    let app_skills = installs.into_iter().map(|app| {
        let rel = app.manifest.skills.as_deref().unwrap_or_default();
        let mut found = scan_root(&app.dir.join(rel.trim_end_matches('/')), &app.dir, &format!("app:{}", app.id));
        if apps::is_first_party(&app) {
            found.iter_mut().for_each(|s| s.bundled = true);
        }
        found
    });
    let team = std::iter::once_with(move || fresh_team.unwrap_or_else(|| team_skills(state, ctx)));
    Ok(profile.chain(app_skills).chain(team).flatten().take(MAX_TOTAL))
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
    team_from_entry(&ctx, acct, org, &entry)
}

fn team_from_entry(ctx: &Context, acct: &str, org: &str, entry: &crate::orgdata::OrgEntry) -> Vec<Skill> {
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
                bundled: false,
            });
        }
    }
    out
}

/// `{skills: [...]}` without bodies; `shadowed` marks a name an earlier source already has.
pub fn list_json(state: &S, ctx: &Context) -> MiniResult<Value> {
    list_with_team(state, ctx, None)
}

fn cannot_verify() -> MiniError {
    MiniError::new(ErrorCode::UpstreamError, "Could not verify current team skills.")
}

/// Use only authenticated responses for this snapshot. Do not alter the offline browsing cache.
pub(crate) async fn list_fresh_team_json(state: &S, ctx: &Context) -> MiniResult<Value> {
    use crate::{orgdata, portal};
    let ctx = crate::dispatch::known_context(state, ctx)?.ok_or_else(cannot_verify)?;
    let (Some(acct), Some(org)) = (ctx.account.as_deref(), ctx.org.as_deref()) else { return Err(cannot_verify()) };
    let workspace = ctx.workspace.strip_prefix(&format!("{acct}/")).filter(|w| !w.is_empty()).ok_or_else(cannot_verify)?;
    let account = portal::account(state, acct)?;
    let fetch = |path: String| {
        let account = &account;
        async move {
            let response = portal::call(state, account, "GET", &path, None).await?;
            if response.status != 200 { return Err(cannot_verify()); }
            let data = response.json();
            let rows = data["skills"].as_array().ok_or_else(cannot_verify)?;
            if rows.iter().any(|r| !r["version"].as_i64().is_some_and(|v| v > 0) || !r["name"].is_string() || !r["body"].is_string()) {
                return Err(cannot_verify());
            }
            Ok(orgdata::parse_skills(&data))
        }
    };
    let mut entry = orgdata::OrgEntry {
        skills: fetch(format!("orgs/{}/skills", portal::enc(org))).await?,
        ..Default::default()
    };
    entry.scoped.insert(orgdata::scope_key("workspace", workspace),
        fetch(format!("workspaces/{}/skills", portal::enc(workspace))).await?);
    if let Some(project) = ctx.project.as_deref() {
        entry.scoped.insert(orgdata::scope_key("project", project),
            fetch(format!("projects/{}/skills", portal::enc(project))).await?);
    }
    let fresh = team_from_entry(&ctx, acct, org, &entry);
    let state = state.clone();
    tokio::task::spawn_blocking(move || list_with_team(&state, &ctx, Some(fresh)))
        .await.map_err(|e| MiniError::internal(e.to_string()))?
}

fn list_with_team(state: &S, ctx: &Context, team: Option<Vec<Skill>>) -> MiniResult<Value> {
    let mut seen = std::collections::HashSet::new();
    let items: Vec<Value> = visible_skills(state, ctx, team)?
        .map(|skill| skill.summary(!seen.insert(skill.name.clone())))
        .collect();
    Ok(json!({ "skills": items }))
}

/// One skill by id, or by bare name (the first match in precedence order).
pub fn read_json(state: &S, ctx: &Context, id: &str) -> MiniResult<Value> {
    if id.is_empty() || id.len() > 300 {
        return Err(MiniError::invalid("id is required"));
    }
    // An id has a source prefix. A bare name uses the same precedence as the list.
    let scoped = id.contains(':');
    let hit = visible_skills(state, ctx, None)?.find(|skill| {
        if scoped { skill.id == id } else { skill.name == id }
    });
    match hit {
        Some(s) => {
            let mut v = s.summary(false);
            v.as_object_mut().map(|o| o.remove("shadowed"));
            v["body"] = Value::String(s.body);
            Ok(v)
        }
        None => Err(MiniError::new(ErrorCode::NotFound, "No such skill.")),
    }
}

/// One save at a time: the name and count checks and the write happen under this lock.
static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Who may use `skills.write` (CONTRACT § 3.9): the first-party Agent app's own window (the same test as the
/// `skillsForResume` op, so a run, an external agent or any other app is refused whatever it declares), on this
/// computer (`remote` is a call that came in over a remote session), in a context with no organisation.
pub(crate) fn check_caller_context(app: &InstalledApp, actor: &Actor, ctx: &Context, remote: bool) -> MiniResult<()> {
    if app.id != "dev.mini.agent" || !apps::is_first_party(app)
        || !matches!(actor, Actor::App { app_id } if app_id == &app.id)
    {
        return Err(MiniError::forbidden("Only Mini Agent can save a skill."));
    }
    if remote {
        return Err(MiniError::forbidden("A skill can only be saved on the computer itself.").with_detail(json!({ "reason": "remote_session" })));
    }
    if ctx.org.is_some() {
        return Err(MiniError::forbidden("A skill can only be saved from your personal workspace.").with_detail(json!({ "reason": "org_context" })));
    }
    Ok(())
}

/// A real folder with nothing in it: what a save that was cut short leaves behind. It holds no skill, so its name is free.
fn is_empty_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir()) && std::fs::read_dir(path).is_ok_and(|mut d| d.next().is_none())
}

fn name_taken() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "You already have a skill with that name. Choose another name.").with_detail(json!({ "reason": "name_taken" }))
}

/// A description the reader gives back unchanged: one line, and plain text that needs no quoting in the file header.
fn plain_description(description: &str) -> MiniResult<String> {
    if description.chars().any(char::is_control) {
        return Err(MiniError::invalid("The description must be one line."));
    }
    let d = one_line(description, usize::MAX);
    if d.is_empty() {
        return Err(MiniError::invalid("The description is empty."));
    }
    if d.chars().count() > MAX_DESCRIPTION {
        return Err(MiniError::invalid(format!("The description must be at most {MAX_DESCRIPTION} characters.")));
    }
    let quoted = |c: char| matches!(c, '"' | '\'');
    let bad_start = |c: char| matches!(c, '[' | '{' | '&' | '*' | '!' | '|' | '>' | '@' | '%' | '-' | '?' | ',' | '`' | '#');
    if d.starts_with(quoted) || d.ends_with(quoted) || d.starts_with(bad_start) || d.contains(": ") || d.contains(" #") {
        return Err(MiniError::invalid(
            "The description must be plain text: no quotes at the ends, no \": \" or \" #\", and not starting with a symbol.",
        ));
    }
    Ok(d)
}

/// The first-party Agent's bundled skills: what a personal copy shadows and what a reset goes back to.
const BUILTIN_SOURCE: &str = "app:dev.mini.agent";

/// A skill ready to be written: the checked description and body and the exact text of its `SKILL.md`.
struct Prepared {
    description: String,
    body: String,
    text: String,
}

fn prepare(name: &str, description: &str, body: &str) -> MiniResult<Prepared> {
    if !valid_name(name) {
        return Err(MiniError::invalid(format!(
            "A skill name uses lowercase letters, digits, - and _, starts with a letter or digit, and has at most {MAX_NAME} characters."
        )));
    }
    let description = plain_description(description)?;
    let body = body.trim().to_string();
    if body.is_empty() {
        return Err(MiniError::invalid("The skill has no instructions."));
    }
    let text = format!("---\nname: {name}\ndescription: {description}\n---\n\n{body}\n");
    if text.len() as u64 > MAX_FILE_BYTES {
        return Err(MiniError::invalid(format!("A skill can be at most {} KB.", MAX_FILE_BYTES / 1024)));
    }
    Ok(Prepared { description, body, text })
}

/// The skills folder in the profile. A link or a file there is refused; a missing folder is made when `create`, else `None`.
fn skills_root(state: &crate::state::HostState, create: bool) -> MiniResult<Option<PathBuf>> {
    let root = state.profile.join("skills");
    match std::fs::symlink_metadata(&root) {
        Ok(m) if m.file_type().is_symlink() || !m.is_dir() => Err(MiniError::invalid("Your skills folder is a link or not a folder, so Mini will not write to it.")
            .with_detail(json!({ "reason": "skills_folder" }))),
        Ok(_) => Ok(Some(root)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && !create => Ok(None),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            std::fs::create_dir_all(&root).map_err(|e| MiniError::internal(format!("Could not create the skills folder: {e}")))?;
            Ok(Some(root))
        }
        Err(e) => Err(MiniError::internal(format!("Could not read the skills folder: {e}"))),
    }
}

/// Create `<profile>/skills/<name>/SKILL.md` (never overwriting) and return the saved skill as the list shows it.
/// The caller has already been checked ([`check_caller_context`]); `ctx` is the context whose app and team skills a
/// name must not clash with.
pub(crate) fn save(state: &S, ctx: &Context, name: &str, description: &str, body: &str) -> MiniResult<Value> {
    let prepared = prepare(name, description, body)?;
    let _lock = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let root = skills_root(state, true)?.ok_or_else(|| MiniError::internal("Could not create the skills folder."))?;
    create_locked(state, ctx, &root, name, &prepared, false)
}

/// Save a personal skill from an explicit shell-mediated flow (e.g. copying a team skill to Personal while
/// viewing an organisation context). Always checks collisions against personal/user-scoped skills only (never
/// an org context) and runs the same validation, locking, symlink, limit, and read-back verification as [`save`].
pub(crate) fn save_personal(state: &S, name: &str, description: &str, body: &str) -> MiniResult<Value> {
    let personal_ctx = Context { workspace: "local:ws_home".into(), ..Default::default() };
    save(state, &personal_ctx, name, description, body)
}

/// The create step of a save, under [`WRITE_LOCK`]. With `copying_builtin` the bundled skill of that name does not make
/// the name taken: the new personal skill is a copy that shadows it.
fn create_locked(state: &S, ctx: &Context, root: &Path, name: &str, p: &Prepared, copying_builtin: bool) -> MiniResult<Value> {
    // what the reader would list, and every folder name taken without regard to case
    let folder_taken = std::fs::read_dir(root)
        .map_err(|e| MiniError::internal(format!("Could not read the skills folder: {e}")))?
        .filter_map(Result::ok)
        .any(|e| e.file_name().to_string_lossy().to_ascii_lowercase() == name && !is_empty_dir(&e.path()));
    if folder_taken || collect(state, ctx)?.iter().any(|s| s.name == name && !(copying_builtin && s.source == BUILTIN_SOURCE)) {
        return Err(name_taken());
    }
    if scan_root(root, root, "profile").len() >= MAX_PER_SOURCE {
        return Err(MiniError::new(ErrorCode::Conflict, format!("You already have {MAX_PER_SOURCE} skills. Remove one to save another."))
            .with_detail(json!({ "reason": "limit_reached" })));
    }

    let dir = root.join(name);
    match std::fs::create_dir(&dir) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && is_empty_dir(&dir) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Err(name_taken()),
        Err(e) => return Err(MiniError::internal(format!("Could not create the skill folder: {e}"))),
    }
    let written = write_and_verify(state, ctx, root, &dir.join("SKILL.md"), name, p);
    if written.is_err() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    written
}

/// Write `file` through a temp file beside the skill folder (so a write cut short leaves the old file or an empty
/// folder) and read it back through the same reader the list uses.
fn write_and_verify(state: &S, ctx: &Context, root: &Path, file: &Path, name: &str, p: &Prepared) -> MiniResult<Value> {
    use std::io::Write;
    let io = |e: std::io::Error| MiniError::internal(format!("Could not write the skill: {e}"));
    let mut tmp = tempfile::NamedTempFile::new_in(root).map_err(io)?;
    tmp.write_all(p.text.as_bytes()).map_err(io)?;
    tmp.as_file().sync_all().map_err(io)?;
    tmp.persist(file).map_err(|e| io(e.error))?;
    let id = format!("profile:{name}");
    let back = read_json(state, ctx, &id).map_err(|_| MiniError::internal("The saved skill could not be read back."))?;
    if back["id"] != id.as_str() || back["description"] != p.description.as_str() || back["body"] != p.body || back["bytes"] != p.text.len() {
        return Err(MiniError::internal("The saved skill did not read back as written."));
    }
    Ok(json!({ "id": id, "name": name, "description": p.description, "source": "profile", "bytes": p.text.len(), "hash": back["hash"] }))
}

/// How a personal skill's folder is found for an edit or a reset.
enum Own {
    /// No personal skill by that name.
    Absent,
    /// The skill's `<root>/<folder>/SKILL.md`, whose header holds only a name and a description.
    Editable(PathBuf),
}

/// The person's own skill called `name`, if there is one Mini can rewrite without losing anything: it must live in a
/// folder of the same name and carry nothing in its header but `name` and `description`.
fn find_own(root: &Path, name: &str) -> MiniResult<Own> {
    if !scan_root(root, root, "profile").iter().any(|s| s.name == name) {
        return Ok(Own::Absent);
    }
    let elsewhere = || {
        MiniError::invalid("This skill lives in a folder with a different name. Edit its file in your skills folder.")
            .with_detail(json!({ "reason": "elsewhere" }))
    };
    let folder = std::fs::read_dir(root)
        .map_err(|e| MiniError::internal(format!("Could not read the skills folder: {e}")))?
        .filter_map(Result::ok)
        .find(|e| e.file_name().to_string_lossy().to_ascii_lowercase() == name)
        .ok_or_else(elsewhere)?;
    let file = folder.path().join("SKILL.md");
    let text = std::fs::read_to_string(&file).map_err(|e| MiniError::internal(format!("Could not read the skill: {e}")))?;
    let (fields, _) = parse_frontmatter(&text);
    let declared = field(&fields, "name").map(str::trim).filter(|n| !n.is_empty());
    if declared.is_some_and(|n| n != name) {
        return Err(elsewhere());
    }
    let unclosed_header = fields.is_empty() && text.strip_prefix('\u{feff}').unwrap_or(&text).starts_with("---");
    if unclosed_header || fields.iter().any(|(k, _)| k != "name" && k != "description") {
        return Err(MiniError::invalid("This skill has settings Mini cannot edit here. Edit its file in your skills folder.")
            .with_detail(json!({ "reason": "other_settings" })));
    }
    Ok(Own::Editable(file))
}

fn no_saved_skill() -> MiniError {
    MiniError::new(ErrorCode::NotFound, "There is no saved skill with that name.").with_detail(json!({ "reason": "not_found" }))
}

/// Change the description and steps of the person's own skill, in place. A bundled skill with no personal copy gets one
/// (the copy wins the name, see the resolution order above); `copied` says which happened. `was` is the hash of the words the
/// change was made from: when the person's own skill says something else by now, it stays as it is.
pub(crate) fn update(state: &S, ctx: &Context, name: &str, description: &str, body: &str, was: Option<&str>) -> MiniResult<Value> {
    let prepared = prepare(name, description, body)?;
    let _lock = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let own = match skills_root(state, false)? {
        Some(root) => find_own(&root, name)?,
        None => Own::Absent,
    };
    let saved = match own {
        Own::Editable(file) => {
            let root = file.parent().and_then(Path::parent).ok_or_else(|| MiniError::internal("Could not find the skills folder."))?;
            if was.is_some_and(|was| !scan_root(root, root, "profile").iter().any(|s| s.name == name && s.hash() == was)) {
                return Err(MiniError::new(ErrorCode::Conflict, "This skill was changed somewhere else after you opened it, so it was left as it is.")
                    .with_detail(json!({ "reason": "changed" })));
            }
            let old = std::fs::read(&file).map_err(|e| MiniError::internal(format!("Could not read the skill: {e}")))?;
            let written = write_and_verify(state, ctx, root, &file, name, &prepared);
            if written.is_err() {
                // put the old text back: a failed change leaves the skill as it was
                if let Ok(mut tmp) = tempfile::NamedTempFile::new_in(root) {
                    use std::io::Write;
                    if tmp.write_all(&old).is_ok() {
                        let _ = tmp.persist(&file);
                    }
                }
            }
            let mut v = written?;
            v["copied"] = json!(false);
            v
        }
        Own::Absent => {
            let same_name: Vec<Skill> = collect(state, ctx)?.into_iter().filter(|s| s.name == name).collect();
            if same_name.is_empty() || same_name.iter().any(|s| s.source != BUILTIN_SOURCE) {
                return Err(no_saved_skill());
            }
            let root = skills_root(state, true)?.ok_or_else(|| MiniError::internal("Could not create the skills folder."))?;
            let mut v = create_locked(state, ctx, &root, name, &prepared, true)?;
            v["copied"] = json!(true);
            v
        }
    };
    Ok(saved)
}

/// Remove the person's copy of a bundled skill, so the bundled one shows again. No copy is not an error (`reset: false`).
pub(crate) fn reset(state: &S, ctx: &Context, name: &str) -> MiniResult<Value> {
    if !valid_name(name) {
        return Err(MiniError::invalid("That is not a skill name."));
    }
    let _lock = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let Some(root) = skills_root(state, false)? else { return Ok(json!({ "name": name, "reset": false })) };
    let Own::Editable(file) = find_own(&root, name)? else { return Ok(json!({ "name": name, "reset": false })) };
    if !collect(state, ctx)?.iter().any(|s| s.name == name && s.source == BUILTIN_SOURCE) {
        return Err(MiniError::invalid("This skill has no built-in version to go back to.").with_detail(json!({ "reason": "no_original" })));
    }
    remove_folder(&file, "Remove the folder yourself to go back to the original.")?;
    Ok(json!({ "name": name, "reset": true }))
}

/// Delete a skill's `SKILL.md` and its folder, and nothing else: a folder that holds other files is refused, with `instead`.
fn remove_folder(file: &Path, instead: &str) -> MiniResult<()> {
    let dir = file.parent().ok_or_else(|| MiniError::internal("Could not find the skill folder."))?;
    let only_the_file = std::fs::read_dir(dir).map_err(|e| MiniError::internal(format!("Could not read the skill folder: {e}")))?.filter_map(Result::ok).all(|e| e.file_name() == "SKILL.md");
    if !only_the_file {
        return Err(MiniError::invalid(format!("This skill has other files in its folder, so Mini will not remove it. {instead}"))
            .with_detail(json!({ "reason": "has_other_files" })));
    }
    std::fs::remove_file(file).map_err(|e| MiniError::internal(format!("Could not remove the skill: {e}")))?;
    std::fs::remove_dir(dir).map_err(|e| MiniError::internal(format!("Could not remove the skill: {e}")))
}

/// Remove a skill the person saved. Answers with what it said (`description`, `body`), so the window can offer Undo: that is
/// an ordinary save of the same text.
pub(crate) fn remove(state: &S, name: &str) -> MiniResult<Value> {
    if !valid_name(name) {
        return Err(MiniError::invalid("That is not a skill name."));
    }
    let _lock = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let Some(root) = skills_root(state, false)? else { return Err(no_saved_skill()) };
    let by_hand = "You can turn it off here, or remove its folder from your skills folder yourself.";
    let file = match find_own(&root, name) {
        Ok(Own::Editable(file)) => file,
        Ok(Own::Absent) => return Err(no_saved_skill()),
        // A header or a folder Mini did not write: undo could not bring it back as it was.
        Err(e) if e.code == ErrorCode::InvalidInput => {
            let detail = e.detail.clone().unwrap_or_else(|| json!({}));
            return Err(MiniError::invalid(format!("Mini did not write this skill's file, so it will not remove it. {by_hand}")).with_detail(detail));
        }
        Err(e) => return Err(e),
    };
    let was = scan_root(&root, &root, "profile").into_iter().find(|s| s.name == name).ok_or_else(no_saved_skill)?;
    remove_folder(&file, by_hand)?;
    Ok(json!({ "name": name, "removed": true, "description": was.description, "body": was.body }))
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
    fn reading_a_personal_skill_skips_later_sources() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("profile");
        let h = crate::HostBuilder::new(profile.clone())
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        write(&profile, "skills/triage/SKILL.md", "Personal instructions.");
        for number in 0..3 {
            let app_id = format!("dev.test.skill-source-{number}");
            let app_dir = dir.path().join(&app_id);
            for n in 0..MAX_PER_SOURCE {
                let name = format!("skill_{n:03}");
                let body = if n == 0 {
                    "---\nname: triage\n---\nApp instructions."
                } else {
                    "App instructions."
                };
                write(&app_dir, &format!("skills/{name}/SKILL.md"), body);
            }
            let mut manifest = crate::dispatch::blank_manifest();
            manifest.skills = Some("skills/".into());
            let app = mini_contract::InstalledApp {
                id: app_id,
                version: "1.0.0".into(),
                manifest: manifest.into(),
                scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
                enabled: true,
                required: false,
                source: "local".into(),
                sha256: String::new(),
                installed_at: 0,
                dir: app_dir,
            };
            h.state.store.app_upsert(&app).unwrap();
        }
        let ctx = Context { workspace: "local:ws_home".into(), ..Default::default() };

        // The final app crosses the total cap. Its last skill is unavailable even by id.
        let visible = collect(&h.state, &ctx).unwrap();
        assert_eq!(visible.len(), MAX_TOTAL);
        assert_eq!(visible.last().unwrap().id, "app:dev.test.skill-source-2:skill_098");
        let missing = read_json(&h.state, &ctx, "app:dev.test.skill-source-2:skill_099").unwrap_err();
        assert_eq!(missing.code, ErrorCode::NotFound);

        for id in ["triage", "profile:triage"] {
            SCANNED_ROOTS.with(|roots| *roots.borrow_mut() = Some(Vec::new()));
            let picked = read_json(&h.state, &ctx, id);
            let scanned = SCANNED_ROOTS.with(|roots| roots.borrow_mut().take().unwrap());
            assert_eq!(picked.unwrap()["body"], "Personal instructions.");
            assert_eq!(scanned, [profile.join("skills")], "an early match must stop later filesystem scans");
        }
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

#[cfg(test)]
#[path = "skills_write_tests.rs"]
mod write_tests;
