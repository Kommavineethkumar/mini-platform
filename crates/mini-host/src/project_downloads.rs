//! A project's downloads go in its folder (Labs: Projects, `labs.projects`; docs/design/projects.md, "Its downloads").
//!
//! `POST /api/v1/project-downloads` moves files the person downloaded in the Browser from the Downloads folder into one folder of the
//! workspace, and `POST /api/v1/project-downloads/undo` puts back what one call moved. Only Mini's own window may ask, on the
//! person's press. No app has this: the Browser cannot reach files, and Files cannot reach Downloads.
//!
//! Nobody names a file by its path. The window names rows of the Browser's saved Downloads list, and the path is read from that list
//! here, so a download of a private tab (never saved) and one the Browser did not mark as the person's own (`mine`) are out of reach. The file must
//! then be a plain one that lies directly in the Downloads folder. The folder is a path inside the workspace, checked step by
//! step on the disk. Nothing is ever replaced: a taken name gets a number.
use crate::api::JsonBody;
use crate::auth::Caller;
use crate::env::{host_env, known_downloads_dir};
use crate::error::ApiResult;
use crate::state::S;
use axum::extract::State;
use axum::Json;
use mini_contract::{Context, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::SystemTime;

/// The Labs switch. Absent means off.
const SETTING: &str = "labs.projects";
const BROWSER_APP: &str = "dev.mini.browser";
/// The key of the Browser's saved list (`KV.downloads` in apps/browser/src/core/types.ts), which holds at most this many rows.
const LIST_KEY: &str = "browser.downloads";
const MAX_FILES: usize = 30;
/// Files' id for the file, `open:<path>`, has to fit in a sidebar row's id (200 bytes, `openItemId` in the SDK).
const MAX_PATH: usize = 200 - "open:".len();
/// Moves that can still be undone. The offer is on screen for seconds.
const MAX_UNDO: usize = 40;

fn problem(code: ErrorCode, reason: &str, words: impl Into<String>) -> MiniError {
    MiniError::new(code, words).with_detail(json!({ "reason": reason }))
}

// ------------------------------------------------------------------ which files

/// The file a row of the Browser's list stands for, or why it stays where it is.
fn source(rows: &[Value], id: &str, downloads: &Path) -> Result<PathBuf, &'static str> {
    let row = rows.iter().find(|r| r["id"] == id).ok_or("unknown")?;
    if row["state"] != "completed" || row["mine"] != true || row["private"] == true || row["blocked"] == true {
        return Err("refused");
    }
    let path = Path::new(row["path"].as_str().ok_or("refused")?);
    let name = path.file_name().and_then(|n| n.to_str()).filter(|n| !n.starts_with('.')).ok_or("elsewhere")?;
    let folder = path.is_absolute().then(|| path.parent()).flatten().and_then(|p| p.canonicalize().ok());
    if folder.as_deref() != Some(downloads) {
        return Err("elsewhere");
    }
    let file = downloads.join(name);
    // The file itself, never what a link there leads to.
    match std::fs::symlink_metadata(&file) {
        Ok(m) if m.is_file() => Ok(file),
        Ok(_) => Err("refused"),
        Err(_) => Err("gone"),
    }
}

/// The name it gets in the workspace: the one it has, without what Files could not open again.
fn kept_name(name: &str) -> String {
    let clean: String = crate::engines::clean_download_name(name).chars().map(|c| if matches!(c, '/' | '\\') { '_' } else { c }).collect();
    let clean = clean.trim().trim_start_matches('.');
    if clean.is_empty() { "download".into() } else { clean.into() }
}

/// `report.pdf`, then `report 2.pdf`, as Files numbers a taken name.
fn numbered(name: &str, n: u32) -> String {
    if n < 2 {
        return name.into();
    }
    match name.rfind('.').filter(|&at| at > 0) {
        Some(at) => format!("{} {n}{}", &name[..at], &name[at..]),
        None => format!("{name} {n}"),
    }
}

// ------------------------------------------------------------------ the folder

/// One name on the way to the folder: visible, and one that all three systems can keep.
fn plain(part: &str) -> bool {
    !part.is_empty()
        && !part.starts_with('.')
        && !part.ends_with(['.', ' '])
        && part == part.trim()
        && !part.chars().any(|c| c.is_control() || matches!(c, '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
}

/// The folder `rel` of the workspace at `root` (canonical), made when missing. `made` gets every folder this made, the outermost first.
fn open_folder(root: &Path, rel: &str, made: &mut Vec<PathBuf>) -> MiniResult<PathBuf> {
    if rel.len() > MAX_PATH || !rel.split('/').all(plain) {
        return Err(problem(ErrorCode::InvalidInput, "folder", "The project's folder can't be used. Choose another one in its environment."));
    }
    let not_there = || problem(ErrorCode::Conflict, "folder", "The project's folder is not a folder inside your workspace, so nothing was moved.");
    let mut at = root.to_path_buf();
    for part in rel.split('/') {
        let next = at.join(part);
        match std::fs::create_dir(&next) {
            Ok(()) => made.push(next.clone()),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(_) => return Err(problem(ErrorCode::Forbidden, "folder", "A folder could not be made in your workspace, so nothing was moved.")),
        }
        // Wherever a link leads, it has to be in the workspace still.
        at = next.canonicalize().ok().filter(|p| p.is_dir() && p.starts_with(root)).ok_or_else(not_there)?;
    }
    Ok(at)
}

/// Take away the folders this made, the innermost first, each only while it is empty.
fn unmake(made: &[PathBuf]) {
    for dir in made.iter().rev() {
        let _ = std::fs::remove_dir(dir);
    }
}

// ------------------------------------------------------------------ moving

/// Move one file. Fails when `to` is taken, and then changes nothing: a link and `create_new` never replace. The mark the
/// system puts on a file from the web stays on it both ways.
fn move_new(from: &Path, to: &Path) -> std::io::Result<()> {
    match std::fs::hard_link(from, to) {
        Ok(()) => {}
        Err(e) if e.kind() == ErrorKind::AlreadyExists => return Err(e),
        // Another disk, or one without links: the name is taken first, then the file is copied over that empty one.
        Err(_) => {
            std::fs::OpenOptions::new().write(true).create_new(true).open(to)?;
            let when = std::fs::metadata(from).and_then(|m| m.modified());
            std::fs::copy(from, to).inspect_err(|_| { let _ = std::fs::remove_file(to); })?;
            if let (Ok(when), Ok(file)) = (when, std::fs::OpenOptions::new().write(true).open(to)) {
                let _ = file.set_modified(when);
            }
        }
    }
    // Changed for a link in the meantime, or it can't be taken away: it stays where it was.
    let whole = std::fs::symlink_metadata(to).is_ok_and(|m| m.is_file());
    let out = if whole { std::fs::remove_file(from) } else { Err(ErrorKind::InvalidInput.into()) };
    out.inspect_err(|_| { let _ = std::fs::remove_file(to); })
}

/// Move `from` into `dir` under `name`, or the first number after it that is free. `fits` says whether a name may be used at all.
fn move_into(from: &Path, dir: &Path, name: &str, fits: impl Fn(&str) -> bool) -> Result<String, &'static str> {
    for n in 1..1000 {
        let name = numbered(name, n);
        if !fits(&name) {
            return Err("long");
        }
        match move_new(from, &dir.join(&name)) {
            Ok(()) => return Ok(name),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(_) => return Err("failed"),
        }
    }
    Err("failed")
}

/// How a file was when it was moved, so Undo leaves alone one that changed since.
type Mark = (u64, Option<SystemTime>);
fn mark(path: &Path) -> Option<Mark> {
    std::fs::symlink_metadata(path).ok().filter(|m| m.is_file()).map(|m| (m.len(), m.modified().ok()))
}

struct Moved {
    id: String,
    from: PathBuf,
    to: PathBuf,
    mark: Mark,
}
struct Done {
    undo: String,
    moved: Vec<Moved>,
    made: Vec<PathBuf>,
}
static DONE: Mutex<VecDeque<Done>> = Mutex::new(VecDeque::new());

/// Move the files of `ids` into `folder` of the workspace. `workspace` is its folder as the person chose it, which the answer keeps to.
fn take(rows: &[Value], ids: &[String], downloads: &Path, workspace: &Path, folder: &str) -> MiniResult<(Value, Option<Done>)> {
    let no_folder = || problem(ErrorCode::Conflict, "no_folder", "This workspace has no folder to move files to. Choose one in Files first.");
    let root = workspace.canonicalize().ok().filter(|p| p.is_dir()).ok_or_else(no_folder)?;
    let real = downloads.canonicalize().map_err(|_| problem(ErrorCode::NotFound, "gone", "Mini could not find your Downloads folder."))?;
    let mut left = Vec::new();
    let mut files = Vec::new();
    for id in ids {
        match source(rows, id, &real) {
            Ok(file) => files.push((id, file)),
            Err(why) => left.push(json!({ "id": id, "reason": why })),
        }
    }
    let (mut moved, mut out, mut made) = (Vec::new(), Vec::new(), Vec::new());
    if !files.is_empty() {
        let dir = open_folder(&root, folder, &mut made).inspect_err(|_| unmake(&made))?;
        for (id, from) in files {
            let name = kept_name(&from.file_name().unwrap_or_default().to_string_lossy());
            match move_into(&from, &dir, &name, |n| folder.len() + 1 + n.len() <= MAX_PATH) {
                Ok(name) => {
                    let to = dir.join(&name);
                    out.push(json!({ "id": id, "name": name, "item": format!("{folder}/{name}"), "path": workspace.join(folder).join(&name) }));
                    if let Some(mark) = mark(&to) {
                        moved.push(Moved { id: id.clone(), from, to, mark });
                    }
                }
                Err(why) => left.push(json!({ "id": id, "reason": why })),
            }
        }
    }
    if moved.is_empty() {
        unmake(&made);
        return Ok((json!({ "moved": out, "left": left }), None));
    }
    let undo = format!("pd_{:016x}{:016x}", rand::random::<u64>(), rand::random::<u64>());
    Ok((json!({ "moved": out, "left": left, "undo": undo }), Some(Done { undo, moved, made })))
}

/// Put back what one call moved: each file only while it is where it was put and as it was, under its old name or a number after it.
fn put_back(done: Done) -> Value {
    let (mut moved, mut left) = (Vec::new(), Vec::new());
    for m in done.moved {
        let name = m.from.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let back = match (mark(&m.to), m.from.parent()) {
            (Some(now), Some(dir)) if now == m.mark => move_into(&m.to, dir, &name, |_| true).map(|name| (dir.join(&name), name)),
            _ => Err("changed"),
        };
        match back {
            Ok((path, name)) => moved.push(json!({ "id": m.id, "name": name, "path": path })),
            Err(why) => left.push(json!({ "id": m.id, "reason": why })),
        }
    }
    unmake(&done.made);
    json!({ "moved": moved, "left": left })
}

// ------------------------------------------------------------------ the routes

fn may(s: &S, c: &Caller) -> ApiResult<()> {
    c.need_shell()?;
    if !matches!(s.setting_cached(SETTING), Ok(Some(Value::Bool(true)))) {
        return Err(problem(ErrorCode::Forbidden, "lab_off", "Projects is off. Turn it on in Settings, under Labs.").into());
    }
    Ok(())
}

async fn off_worker(f: impl FnOnce() -> MiniResult<Value> + Send + 'static) -> ApiResult<Json<Value>> {
    let v = tokio::task::spawn_blocking(f).await.map_err(|_| MiniError::new(ErrorCode::Internal, "The work stopped before it finished."))??;
    Ok(Json(v))
}

#[derive(Deserialize)]
pub struct Take {
    context: Context,
    /// Rows of the Browser's Downloads list, by id.
    ids: Vec<String>,
    /// A path inside the workspace's folder.
    folder: String,
}

/// `POST /api/v1/project-downloads`
pub async fn file(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Take>) -> ApiResult<Json<Value>> {
    may(&s, &c)?;
    if b.ids.is_empty() || b.ids.len() > MAX_FILES {
        return Err(MiniError::invalid(format!("Name 1 to {MAX_FILES} downloads.")).into());
    }
    off_worker(move || {
        let env = host_env(&s);
        let workspace = env.workspace_folder(&b.context).ok_or_else(|| problem(ErrorCode::Conflict, "no_folder", "This workspace has no folder to move files to. Choose one in Files first."))?;
        let downloads = known_downloads_dir().ok_or_else(|| problem(ErrorCode::NotFound, "gone", "Mini could not find your Downloads folder."))?;
        let list = env.kv_get(&format!("app:{BROWSER_APP}:{}", b.context.workspace), LIST_KEY)?;
        let rows = list.as_ref().and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
        let (answer, done) = take(rows, &b.ids, &downloads, &workspace, &b.folder)?;
        if let Some(done) = done {
            let mut all = DONE.lock().unwrap_or_else(PoisonError::into_inner);
            all.push_back(done);
            while all.len() > MAX_UNDO {
                all.pop_front();
            }
        }
        Ok(answer)
    })
    .await
}

#[derive(Deserialize)]
pub struct Undo {
    undo: String,
}

/// `POST /api/v1/project-downloads/undo`
pub async fn undo(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Undo>) -> ApiResult<Json<Value>> {
    may(&s, &c)?;
    off_worker(move || {
        let done = {
            let mut all = DONE.lock().unwrap_or_else(PoisonError::into_inner);
            all.iter().position(|d| d.undo == b.undo).and_then(|at| all.remove(at))
        };
        done.map(put_back).ok_or_else(|| problem(ErrorCode::NotFound, "over", "This can't be undone any more. The files are in the project's folder."))
    })
    .await
}

#[cfg(test)]
#[path = "project_downloads_tests.rs"]
mod tests;
