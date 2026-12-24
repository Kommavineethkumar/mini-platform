//! Folder confinement shared by `host.fs`, `host.pty` and `host.process`.
//!
//! Roots come from the grant's `constraints.roots`: `${workspace}` (the workspace folder),
//! `${home}` / `~`, or absolute paths. Every path an app names is canonicalized (so symlinks and `..`
//! are resolved by the operating system) and must land inside a canonical root.
use crate::util::{home_dir, io_err};
use mini_contract::{Context, HostEnv, MiniError, MiniResult};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant};

pub(crate) struct Roots {
    roots: Vec<PathBuf>,
    pub write: bool,
}

fn outside() -> MiniError {
    MiniError::forbidden("that path is outside the folders this app may use")
}

/// The canonical path of a file that exists inside `folder`, by the rule every folder-confined action
/// follows ([`Roots::resolve`]): `path` is relative to `folder` unless absolute, symlinks are resolved by the
/// operating system, and where it lands must be inside the folder. For host code that reads a file an app
/// named, outside a capability call (the Channels bridge sending a file a run wrote).
///
/// Stricter than an action in one way: a `..` anywhere in `path` is refused, wherever it would lead.
pub fn file_within(folder: &Path, path: &str) -> MiniResult<PathBuf> {
    if path.is_empty() || path.contains('\0') {
        return Err(MiniError::invalid("`path` must be a non-empty path"));
    }
    let path = Path::new(path);
    if path.components().any(|part| part == Component::ParentDir) {
        return Err(outside());
    }
    let root = folder
        .canonicalize()
        .ok()
        .filter(|root| root.is_dir())
        .ok_or_else(|| MiniError::invalid("this workspace has no folder"))?;
    let full = if path.is_absolute() { path.to_path_buf() } else { root.join(path) };
    let (file, exists) = Roots { roots: vec![root], write: false }.resolve(&full)?;
    if !exists || !file.is_file() {
        return Err(MiniError::not_found("there is no such file"));
    }
    Ok(file)
}

/// Whether these `host.fs` constraints open the whole workspace folder: a `${workspace}` root, which is also what
/// `host.fs` takes when none is named.
pub fn grants_workspace(constraints: &Value) -> bool {
    match constraints.get("roots") {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => s == "${workspace}",
        Some(Value::Array(a)) => a.iter().any(|r| r == "${workspace}"),
        Some(_) => false,
    }
}

/// The caller's workspace folder, exactly as `host.fs` resolves a `${workspace}` root (same folder, same error when
/// there is none), in the form a program can be started in. For host code that starts a program there.
pub fn workspace_root(env: &dyn HostEnv, ctx: &Context) -> MiniResult<PathBuf> {
    let roots = Roots::from_constraints(&serde_json::json!({ "roots": ["${workspace}"] }), env, ctx, true)?.expect("default roots");
    Ok(crate::util::start_folder(roots.first().to_path_buf()))
}

/// Expand `${workspace}`, `${home}` and `~` at the start of a path. `None` when the workspace has no folder
/// (or, for a home path, when no home folder is known).
pub(crate) fn expand(s: &str, env: &dyn HostEnv, ctx: &Context) -> Option<PathBuf> {
    expand_with(s, || env.workspace_folder(ctx), home_dir)
}

/// [`expand`] with the two base folders supplied, so it can be tested without a host or the environment.
/// Separators are the platform's: on Windows `~\code` is a home path, elsewhere `\` is an ordinary character.
fn expand_with(
    s: &str,
    workspace: impl FnOnce() -> Option<PathBuf>,
    home: impl FnOnce() -> Option<PathBuf>,
) -> Option<PathBuf> {
    fn join(base: PathBuf, rest: &str) -> PathBuf {
        let rest = rest.trim_start_matches(std::path::is_separator);
        if rest.is_empty() {
            base
        } else {
            base.join(rest)
        }
    }
    if let Some(rest) = s.strip_prefix("${workspace}") {
        return workspace().map(|b| join(b, rest));
    }
    if let Some(rest) = s.strip_prefix("${home}") {
        return home().map(|b| join(b, rest));
    }
    if is_tilde(s) {
        return home().map(|b| join(b, &s[1..]));
    }
    Some(PathBuf::from(s))
}

/// `~` alone or followed by a separator: the home folder (`~name` is left as a plain name).
fn is_tilde(s: &str) -> bool {
    s.strip_prefix('~').is_some_and(|rest| rest.chars().next().is_none_or(std::path::is_separator))
}

/// Whether `s` names a path under the home folder.
fn is_home_path(s: &str) -> bool {
    s.starts_with("${home}") || is_tilde(s)
}

/// The error when [`expand`] gives nothing for `s`, naming the folder that is missing.
pub(crate) fn no_base_folder(s: &str) -> MiniError {
    if is_home_path(s) {
        MiniError::invalid("your home folder could not be found")
    } else {
        MiniError::invalid("this workspace has no folder")
    }
}

/// How long a canonicalized root is reused. Every `host.fs` / `host.pty` / `host.process` call rebuilds its roots,
/// so a burst of calls would otherwise canonicalize the same folders again and again. Only the roots are cached:
/// every path an app names is still canonicalized and checked against them on each call.
const ROOT_TTL: Duration = Duration::from_secs(2);
const ROOT_CACHE_MAX: usize = 64;

/// `p.canonicalize()` when it is a folder, remembered for [`ROOT_TTL`]. Misses are not remembered, so a folder
/// created a moment ago is found at once.
fn canonical_dir(p: PathBuf) -> Option<PathBuf> {
    static CACHE: OnceLock<RwLock<HashMap<PathBuf, (PathBuf, Instant)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(RwLock::default);
    let now = Instant::now();
    if let Ok(guard) = cache.read() {
        if let Some((c, at)) = guard.get(&p) {
            if now.duration_since(*at) < ROOT_TTL {
                return Some(c.clone());
            }
        }
    }
    let c = p.canonicalize().ok().filter(|c| c.is_dir())?;
    if let Ok(mut map) = cache.write() {
        if map.len() >= ROOT_CACHE_MAX {
            map.retain(|_, (_, at)| now.duration_since(*at) < ROOT_TTL);
            if map.len() >= ROOT_CACHE_MAX {
                map.clear();
            }
        }
        map.insert(p, (c.clone(), now));
    }
    Some(c)
}

impl Roots {
    /// Read `roots` / `mode` from grant constraints. `Ok(None)` when no roots are given and
    /// `default_workspace` is false (callers that do not need confinement).
    pub fn from_constraints(
        constraints: &Value,
        env: &dyn HostEnv,
        ctx: &Context,
        default_workspace: bool,
    ) -> MiniResult<Option<Roots>> {
        let list: Vec<String> = match constraints.get("roots") {
            Some(Value::Array(a)) => a
                .iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect(),
            Some(Value::String(s)) => vec![s.clone()],
            Some(Value::Null) | None => {
                if default_workspace {
                    vec!["${workspace}".to_string()]
                } else {
                    return Ok(None);
                }
            }
            Some(_) => {
                return Err(MiniError::invalid(
                    "constraint `roots` must be a list of folders",
                ))
            }
        };
        let mut roots = Vec::new();
        // Which base folders were unknown, so an empty result can say why. A missing root in a mixed list
        // is skipped, not an error.
        let (mut no_home, mut no_workspace) = (false, false);
        for r in &list {
            let Some(p) = expand(r, env, ctx) else {
                if is_home_path(r) {
                    no_home = true;
                } else {
                    no_workspace = true;
                }
                continue;
            };
            if !p.is_absolute() {
                continue;
            }
            if let Some(c) = canonical_dir(p) {
                if !roots.contains(&c) {
                    roots.push(c);
                }
            }
        }
        if roots.is_empty() {
            let reason = if no_home && !no_workspace { "no_home_folder" } else { "no_workspace_folder" };
            let mut detail = serde_json::json!({ "reason": reason });
            // With only the workspace root and no folder, there is no local file to inspect. A personal workspace
            // counts only when the host read its record and it names no folder: a failed read is not proof.
            // Never certify absence for a folder that is set but missing, or for an explicit grant root.
            let unbound = if ctx.is_team() {
                env.workspace_folder(ctx).is_none()
            } else {
                env.personal_workspace_unbound(ctx)
            };
            if unbound && list.iter().map(String::as_str).eq(["${workspace}"]) {
                detail["unboundWorkspace"] = Value::String(ctx.workspace.clone());
            }
            return Err(MiniError::forbidden(
                "no folder is available for this app (the workspace has no folder, or the granted folders do not exist)",
            )
            .with_detail(detail));
        }
        let write = constraints.get("mode").and_then(Value::as_str) == Some("rw");
        Ok(Some(Roots { roots, write }))
    }

    pub fn first(&self) -> &Path {
        &self.roots[0]
    }

    pub fn is_root(&self, p: &Path) -> bool {
        self.roots.iter().any(|r| r == p)
    }

    pub fn contains(&self, p: &Path) -> bool {
        self.roots.iter().any(|r| p.starts_with(r))
    }

    /// The root `p` lies in: the innermost one when they nest.
    pub fn holding(&self, p: &Path) -> Option<&Path> {
        self.roots.iter().filter(|r| p.starts_with(r)).max_by_key(|r| r.components().count()).map(PathBuf::as_path)
    }

    pub fn require_write(&self) -> MiniResult<()> {
        if self.write {
            Ok(())
        } else {
            Err(MiniError::forbidden(
                "this app only has read access to its folders",
            ))
        }
    }

    /// Turn what an app typed into an absolute path (relative paths are relative to the first root).
    pub fn user_path(&self, raw: &str, env: &dyn HostEnv, ctx: &Context) -> MiniResult<PathBuf> {
        if raw.is_empty() || raw.contains('\0') {
            return Err(MiniError::invalid("`path` must be a non-empty path"));
        }
        let p = expand(raw, env, ctx).ok_or_else(|| no_base_folder(raw))?;
        Ok(if p.is_absolute() {
            p
        } else {
            self.first().join(p)
        })
    }

    /// Resolve a path that may or may not exist, following symlinks. Returns the canonical path
    /// (or canonical-ancestor + remaining names) and whether it exists. Refuses anything outside the roots,
    /// and refuses `..` in the part that does not exist yet.
    pub fn resolve(&self, p: &Path) -> MiniResult<(PathBuf, bool)> {
        match p.canonicalize() {
            Ok(c) => {
                if !self.contains(&c) {
                    return Err(outside());
                }
                Ok((c, true))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Walk up to the deepest entry that exists.
                let mut rest: Vec<std::ffi::OsString> = Vec::new();
                let mut cur = p.to_path_buf();
                loop {
                    match std::fs::symlink_metadata(&cur) {
                        Ok(md) => {
                            if md.file_type().is_symlink() && cur.canonicalize().is_err() {
                                return Err(MiniError::invalid(
                                    "that path goes through a broken symlink",
                                ));
                            }
                            break;
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                            match cur.components().next_back() {
                                Some(Component::Normal(n)) => rest.push(n.to_os_string()),
                                _ => return Err(outside()),
                            }
                            if !cur.pop() {
                                return Err(outside());
                            }
                        }
                        Err(e) => return Err(io_err(e, "path")),
                    }
                }
                let mut base = cur.canonicalize().map_err(|e| io_err(e, "path"))?;
                for n in rest.into_iter().rev() {
                    base.push(n);
                }
                if !self.contains(&base) {
                    return Err(outside());
                }
                Ok((base, false))
            }
            Err(e) => Err(io_err(e, "path")),
        }
    }

    /// Like `resolve` but does not follow a symlink in the last component (for `stat` and `remove`).
    pub fn resolve_nofollow(&self, p: &Path) -> MiniResult<(PathBuf, bool)> {
        let name = match p.components().next_back() {
            Some(Component::Normal(n)) => n.to_os_string(),
            _ => {
                // `..`, `.`, or a bare root: resolve normally (a root is checked by the caller).
                return self.resolve(p);
            }
        };
        // A granted folder's parent lies outside the roots, yet the folder itself is a path the app may
        // name (`stat` on `${workspace}`; `remove` refuses it with its own message). A symlink is left
        // to the parent check below, so the link is what gets inspected and never its target.
        if std::fs::symlink_metadata(p).is_ok_and(|md| !md.file_type().is_symlink()) {
            if let Ok(c) = p.canonicalize() {
                if self.is_root(&c) {
                    return Ok((c, true));
                }
            }
        }
        let parent = p.parent().ok_or_else(outside)?;
        let (pc, _) = self.resolve(parent)?;
        let full = pc.join(name);
        let exists = std::fs::symlink_metadata(&full).is_ok();
        if !self.contains(&full) {
            return Err(outside());
        }
        Ok((full, exists))
    }
}

#[cfg(test)]
mod tests {
    use super::{expand_with, no_base_folder};
    use std::path::PathBuf;

    #[cfg(not(windows))]
    const HOME: &str = "/home/ada";
    #[cfg(windows)]
    const HOME: &str = r"C:\Users\ada";

    fn home_only(s: &str) -> Option<PathBuf> {
        expand_with(s, || None, || Some(PathBuf::from(HOME)))
    }

    #[test]
    fn home_paths_join_the_home_folder() {
        let home = PathBuf::from(HOME);
        assert_eq!(home_only("~"), Some(home.clone()));
        assert_eq!(home_only("${home}"), Some(home.clone()));
        assert_eq!(home_only("~/code"), Some(home.join("code")));
        assert_eq!(home_only("${home}/code"), Some(home.join("code")));
        // `~name` is a plain relative name, not someone's home folder.
        assert_eq!(home_only("~ada"), Some(PathBuf::from("~ada")));
    }

    #[cfg(windows)]
    #[test]
    fn windows_home_paths_accept_a_backslash() {
        let home = PathBuf::from(HOME);
        assert_eq!(home_only(r"~\code"), Some(home.join("code")));
        assert_eq!(home_only(r"${home}\code"), Some(home.join("code")));
    }

    #[test]
    fn a_missing_base_folder_gives_nothing_and_says_which() {
        assert_eq!(expand_with("~/code", || Some(PathBuf::from(HOME)), || None), None);
        assert_eq!(expand_with("${workspace}/a", || None, || Some(PathBuf::from(HOME))), None);
        assert_eq!(no_base_folder("~/code").message, "your home folder could not be found");
        assert_eq!(no_base_folder("${home}").message, "your home folder could not be found");
        assert_eq!(no_base_folder("${workspace}/a").message, "this workspace has no folder");
    }
}
