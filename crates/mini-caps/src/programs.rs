//! Which copy of an allow-listed program `host.process` runs: the one a project installed for itself
//! (`node_modules/.bin/prettier`, `.venv/bin/black`) or the one on this computer (`docs/CONTRACT.md` § 3.0.4).
//!
//! An app never names a path. It names a program from its allow-list, and says which copy it means with `from`; the host
//! looks for it and starts exactly what it found. A project's own copy is code that came with the project, so it is run
//! only for a grant that says `projectPrograms: true`, and only when the file, with every link followed, lies inside the
//! grant's folders: a link that leads out of them is refused, not followed.
use crate::roots::Roots;
use mini_contract::{HostEnv, MiniError, MiniResult};
use serde_json::{json, Value};
use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};

/// Where package managers put the programs a project installed for itself, looked for in this order in each folder.
#[cfg(not(windows))]
const PROJECT_BINS: &[&str] = &["node_modules/.bin", ".venv/bin", "venv/bin"];
#[cfg(windows)]
const PROJECT_BINS: &[&str] = &["node_modules/.bin", ".venv/Scripts", "venv/Scripts"];

/// How a program is written on the disk. On Windows npm writes a `.cmd` beside a shell script that Windows cannot start.
#[cfg(not(windows))]
const ENDINGS: &[&str] = &[""];
#[cfg(windows)]
const ENDINGS: &[&str] = &[".exe", ".cmd"];

/// Whose copy of a program to run (the `from` argument).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum From {
    Project,
    Computer,
}

impl From {
    pub fn read(args: &Value) -> MiniResult<Option<From>> {
        match args.get("from") {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) if s == "project" => Ok(Some(From::Project)),
            Some(Value::String(s)) if s == "computer" => Ok(Some(From::Computer)),
            Some(_) => Err(MiniError::invalid("`from` must be \"project\" or \"computer\"")),
        }
    }
}

/// A project's own copy, looked for.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum InProject {
    /// The real file, inside the folders, and how the project calls it (relative to the folder it was found under).
    Here { program: PathBuf, shown: String },
    /// There is one, but it leads out of the folders this app may use.
    Outside,
    Nowhere,
}

/// Whether the grant lets an app run a project's own copies.
pub(crate) fn project_allowed(constraints: &Value) -> bool {
    constraints.get("projectPrograms").and_then(Value::as_bool) == Some(true)
}

/// A bare file name: nothing in it can lead to another folder.
fn bare(name: &str) -> bool {
    let mut parts = Path::new(name).components();
    !name.contains(['/', '\\', ':', '\0']) && matches!((parts.next(), parts.next()), (Some(Component::Normal(_)), None))
}

fn runnable(path: &Path) -> bool {
    let Ok(md) = std::fs::metadata(path) else { return false };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        md.is_file() && md.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    md.is_file()
}

/// The project's own `name`: in `cwd`, or in the nearest folder above it that is still inside the roots.
pub(crate) fn in_project(roots: &Roots, cwd: &Path, name: &str) -> InProject {
    if !bare(name) {
        return InProject::Nowhere;
    }
    let mut dir = Some(cwd);
    while let Some(d) = dir.filter(|d| roots.contains(d)) {
        for bin in PROJECT_BINS {
            for ending in ENDINGS {
                let path = d.join(bin).join(format!("{name}{ending}"));
                if !runnable(&path) {
                    continue;
                }
                return match roots.resolve(&path) {
                    Ok((program, true)) => {
                        let mut shown: Vec<String> = Vec::new();
                        if let Ok(below) = cwd.strip_prefix(d) {
                            shown.extend(below.components().map(|_| "..".to_string()));
                        }
                        shown.push(format!("{bin}/{name}"));
                        InProject::Here { program, shown: shown.join("/") }
                    }
                    _ => InProject::Outside,
                };
            }
        }
        dir = d.parent();
    }
    InProject::Nowhere
}

/// The folders this computer's programs are in. A relative entry would mean "wherever the program is started", which is a
/// project's folder, so it is left out.
pub(crate) fn search_path(env: &dyn HostEnv) -> Option<OsString> {
    let path = env.program_path().or_else(|| std::env::var_os("PATH"))?;
    std::env::join_paths(std::env::split_paths(&path).filter(|p| p.is_absolute())).ok()
}

/// This computer's own `name`.
pub(crate) fn on_computer(env: &dyn HostEnv, name: &str) -> Option<PathBuf> {
    // An allow-list may also hold a whole path, which is its own answer.
    if Path::new(name).is_absolute() {
        return runnable(Path::new(name)).then(|| PathBuf::from(name));
    }
    if !bare(name) {
        return None;
    }
    std::env::split_paths(&search_path(env)?)
        .flat_map(|dir| ENDINGS.iter().map(move |ending| dir.join(format!("{name}{ending}"))))
        .find(|path| runnable(path))
}

fn must_have(constraints: &Value) -> MiniResult<()> {
    if project_allowed(constraints) {
        return Ok(());
    }
    Err(MiniError::forbidden("this app may not run a project's own programs").with_detail(json!({ "reason": "project_programs_not_allowed" })))
}

/// The file to start for `run` and `start` with a `from`.
pub(crate) fn program(from: From, constraints: &Value, roots: Option<&Roots>, env: &dyn HostEnv, cwd: &Path, name: &str) -> MiniResult<PathBuf> {
    let missing = |said: &str| MiniError::not_found(format!("`{name}` is not installed {said}")).with_detail(json!({ "reason": "command_missing" }));
    match from {
        From::Computer => on_computer(env, name).ok_or_else(|| missing("on this computer")),
        From::Project => {
            must_have(constraints)?;
            let roots = roots.ok_or_else(|| MiniError::forbidden("this app was given no folder to run a project's programs in"))?;
            match in_project(roots, cwd, name) {
                InProject::Here { program, .. } => Ok(program),
                InProject::Outside => Err(MiniError::forbidden(format!("this project's `{name}` is outside the folders this app may use")).with_detail(json!({ "reason": "program_outside" }))),
                InProject::Nowhere => Err(missing("in this project")),
            }
        }
    }
}

/// The answer to `find` for one program. It looks at the disk and starts nothing.
pub(crate) fn found(constraints: &Value, roots: Option<&Roots>, env: &dyn HostEnv, cwd: &Path, name: &str) -> Value {
    let project = match roots.filter(|_| project_allowed(constraints)) {
        Some(roots) => in_project(roots, cwd, name),
        None => InProject::Nowhere,
    };
    json!({
        "command": name,
        "project": if let InProject::Here { shown, .. } = &project { Some(shown) } else { None },
        "projectOutside": project == InProject::Outside,
        "computer": on_computer(env, name).map(|p| p.to_string_lossy().into_owned()),
    })
}
