//! Walking this computer's folders to choose one for a workspace: `GET /api/v1/local/folders?path=…`, for the shell alone.
//!
//! It answers the names of the folders inside one folder, and nothing about files. Choosing one is the person's press in the
//! shell, which may set a workspace's folder already (`PATCH /local/workspaces/{id}`); an app has no way in here, and what an
//! app may read stays its own `host.fs` roots.
use crate::auth::Caller;
use crate::error::{err, ApiResult};
use crate::state::expand_home;
use axum::extract::Query;
use axum::Json;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde::Serialize;
use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

/// More rows than anyone reads; a path can still be typed.
const MAX_FOLDERS: usize = 500;

#[derive(Debug, Serialize)]
pub struct Folder {
    name: String,
    path: String,
}

#[derive(Debug, Serialize)]
pub struct Listing {
    path: String,
    /// The folder this one is in; none at the top.
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<String>,
    folders: Vec<Folder>,
    /// There are more than `folders` holds.
    more: bool,
    /// Windows: the drives, which no folder holds.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    drives: Vec<String>,
}

pub async fn get(c: Caller, Query(q): Query<HashMap<String, String>>) -> ApiResult<Json<Listing>> {
    c.need_shell()?;
    let path = q.get("path").cloned().unwrap_or_default();
    let list = tokio::task::spawn_blocking(move || inside(&path)).await.map_err(|e| err(ErrorCode::Internal, e.to_string()))??;
    Ok(Json(list))
}

/// The folders inside `raw`, or inside the home folder when it is empty. Hidden ones are left out.
fn inside(raw: &str) -> MiniResult<Listing> {
    let dir = expand_home(if raw.trim().is_empty() { "~" } else { raw })?;
    if !dir.is_absolute() || dir.components().any(|part| part == Component::ParentDir) || raw.contains('\0') {
        return Err(MiniError::invalid("Folder must be an absolute path."));
    }
    let read = std::fs::read_dir(&dir).map_err(|e| match e.kind() {
        ErrorKind::PermissionDenied => MiniError::forbidden("Mini is not allowed to look in this folder. Choose another one."),
        _ if !dir.is_dir() => MiniError::not_found("This folder is not there."),
        _ => MiniError::internal("Mini could not read this folder."),
    })?;
    // A link to a folder counts: that is how some people keep Documents on another drive.
    let mut names: Vec<(String, String)> = read
        .flatten()
        .filter(|e| !hidden(e) && e.file_type().is_ok_and(|t| t.is_dir() || (t.is_symlink() && e.path().is_dir())))
        .filter_map(|e| e.file_name().into_string().ok())
        .map(|name| (name.to_lowercase(), name))
        .collect();
    names.sort();
    let more = names.len() > MAX_FOLDERS;
    names.truncate(MAX_FOLDERS);
    let words = |p: &Path| p.to_string_lossy().into_owned();
    Ok(Listing {
        parent: dir.parent().map(words),
        folders: names.into_iter().map(|(_, name)| Folder { path: words(&dir.join(&name)), name }).collect(),
        path: words(&dir),
        more,
        drives: drives(),
    })
}

#[cfg(not(windows))]
fn hidden(e: &std::fs::DirEntry) -> bool {
    e.file_name().to_string_lossy().starts_with('.')
}

#[cfg(windows)]
fn hidden(e: &std::fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt as _;
    const HIDDEN_OR_SYSTEM: u32 = 0x2 | 0x4;
    e.file_name().to_string_lossy().starts_with('.') || e.metadata().is_ok_and(|m| m.file_attributes() & HIDDEN_OR_SYSTEM != 0)
}

fn drives() -> Vec<String> {
    if !cfg!(windows) {
        return Vec::new();
    }
    ('C'..='Z').map(|c| format!("{c}:\\")).filter(|d| PathBuf::from(d).is_dir()).collect()
}
