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
use std::sync::{Mutex, OnceLock};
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

/// Expand `${workspace}`, `${home}` and `~` at the start of a path. `None` when the workspace has no folder.
pub(crate) fn expand(s: &str, env: &dyn HostEnv, ctx: &Context) -> Option<PathBuf> {
    fn join(base: PathBuf, rest: &str) -> PathBuf {
        let rest = rest.trim_start_matches('/');
        if rest.is_empty() {
            base
        } else {
            base.join(rest)
        }
    }
    if let Some(rest) = s.strip_prefix("${workspace}") {
        return env.workspace_folder(ctx).map(|b| join(b, rest));
    }
    if let Some(rest) = s.strip_prefix("${home}") {
        return home_dir().map(|b| join(b, rest));
    }
    if s == "~" || s.starts_with("~/") {
        return home_dir().map(|b| join(b, &s[1..]));
    }
    Some(PathBuf::from(s))
}

/// How long a canonicalized root is reused. Every `host.fs` / `host.pty` / `host.process` call rebuilds its roots,
/// so a burst of calls would otherwise canonicalize the same folders again and again. Only the roots are cached:
/// every path an app names is still canonicalized and checked against them on each call.
const ROOT_TTL: Duration = Duration::from_secs(2);
const ROOT_CACHE_MAX: usize = 64;

/// `p.canonicalize()` when it is a folder, remembered for [`ROOT_TTL`]. Misses are not remembered, so a folder
/// created a moment ago is found at once.
fn canonical_dir(p: PathBuf) -> Option<PathBuf> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, (PathBuf, Instant)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Mutex::default);
    let now = Instant::now();
    if let Some((c, at)) = crate::util::lock(cache).get(&p) {
        if now.duration_since(*at) < ROOT_TTL {
            return Some(c.clone());
        }
    }
    let c = p.canonicalize().ok().filter(|c| c.is_dir())?;
    let mut map = crate::util::lock(cache);
    if map.len() >= ROOT_CACHE_MAX {
        map.retain(|_, (_, at)| now.duration_since(*at) < ROOT_TTL);
        if map.len() >= ROOT_CACHE_MAX {
            map.clear();
        }
    }
    map.insert(p, (c.clone(), now));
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
        for r in &list {
            let Some(p) = expand(r, env, ctx) else {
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
            let mut detail = serde_json::json!({ "reason": "no_workspace_folder" });
            // A Portal context with only the workspace root and no folder has no local file to inspect.
            // Do not certify absence for a local workspace or a missing/inaccessible explicit grant root.
            if ctx.account.is_some() && !ctx.workspace.starts_with("local:")
                && list.iter().map(String::as_str).eq(["${workspace}"])
                && env.workspace_folder(ctx).is_none()
            {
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
        let p = expand(raw, env, ctx)
            .ok_or_else(|| MiniError::invalid("this workspace has no folder"))?;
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
