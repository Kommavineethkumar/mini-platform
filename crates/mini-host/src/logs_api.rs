//! HTTP for support logs (docs/dev/LOGS.md): where the log files are, their last lines (scrubbed), and
//! "reveal the folder". Shell only: the lines are for the person looking at their own Mini. Merged into the host
//! router like `dataapi::router`. The shell's log actions (`ui/shell/src/pages/settings/LogActions.tsx`) call it.

use crate::auth::Caller;
use crate::error::{err, ApiResult};
use crate::logfile::{self, Kind};
use crate::state::S;
use axum::extract::Query;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::ErrorCode;
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router(state: S) -> Router {
    Router::new().route("/api/v1/diagnostics/logs", get(logs)).route("/api/v1/diagnostics/logs/reveal", post(reveal)).route("/api/v1/diagnostics/logs/verbose", get(verbose).post(set_verbose)).with_state(state)
}

/// `GET /api/v1/diagnostics/logs?tail=200&kind=mini|portal` → `{dir, files:[{name,bytes}], lines:[...]}`.
async fn logs(c: Caller, Query(q): Query<HashMap<String, String>>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let n = q.get("tail").and_then(|t| t.parse::<usize>().ok()).unwrap_or(200).clamp(1, 2000);
    let kind = if q.get("kind").is_some_and(|k| k == "portal") { Kind::Portal } else { Kind::Mini };
    let dir = logfile::log_dir();
    let d = dir.clone();
    let (files, lines) = tokio::task::spawn_blocking(move || (logfile::list_files(&d), logfile::tail(&d, kind, n)))
        .await
        .map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
    let files: Vec<Value> = files.into_iter().map(|(name, bytes)| json!({ "name": name, "bytes": bytes })).collect();
    Ok(Json(json!({ "dir": dir.display().to_string(), "files": files, "lines": lines })))
}

/// `POST /api/v1/diagnostics/logs/reveal`: show the folder in Finder, Explorer or the file manager.
async fn reveal(c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let dir = logfile::log_dir();
    std::fs::create_dir_all(&dir).map_err(|e| err(ErrorCode::Internal, format!("Could not create the log folder: {e}")))?;
    let refused = |_| err(ErrorCode::UnsupportedRole, format!("This computer cannot open a folder window from Mini. The logs are in {}.", dir.display()));
    if crate::os::Os::current().is_linux() {
        crate::linux_desktop::open_folder(&dir).map_err(refused)?;
        return Ok(Json(json!({ "dir": dir.display().to_string() })));
    }
    let program = if cfg!(windows) { "explorer" } else { "open" };
    // No shell is involved; the path is one argument.
    let mut child = std::process::Command::new(program)
        .arg(&dir)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(refused)?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(Json(json!({ "dir": dir.display().to_string() })))
}

/// `GET /api/v1/diagnostics/logs/verbose` → `{verbose, until}` (`until`: ms since the epoch, null when off).
async fn verbose(c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    Ok(Json(json!({ "verbose": logfile::verbose_until().is_some(), "until": logfile::verbose_until() })))
}

/// `POST /api/v1/diagnostics/logs/verbose {on: bool}`: debug-level lines from Mini's own crates for 24 hours (or until Mini quits),
/// or back to the usual levels. The text is scrubbed the same way. Same answer as GET.
async fn set_verbose(c: Caller, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let Some(on) = body.get("on").and_then(Value::as_bool) else {
        return Err(err(ErrorCode::InvalidInput, "on must be true or false"));
    };
    if !logfile::set_verbose(on) {
        return Err(err(ErrorCode::UnsupportedRole, "Mini could not change how much it writes to its logs here."));
    }
    Ok(Json(json!({ "verbose": logfile::verbose_until().is_some(), "until": logfile::verbose_until() })))
}
