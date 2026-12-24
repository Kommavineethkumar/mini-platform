//! `host.fs` `db*` ops: look inside a SQLite database file, read only (CONTRACT § 3.12.1).
//!
//! What holds here, and where:
//! * the same roots, links and refused credential files as `read` ([`locate`]);
//! * agents get nothing: the caller travels with every call, an app's action that an agent runs included ([`refuse_agents`]);
//! * the file and what lies beside it are only ever read, without a lock ([`open`]);
//! * the file and the SQL are not trusted: limits, no writing, no attaching, a time limit ([`guard`]).
mod changes;
mod guard;
mod open;
mod read;
mod schema;
#[cfg(test)]
mod tests;

use super::credential_path;
use crate::roots::Roots;
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const OPS: &[&str] = &[
    "dbTables",
    "dbRows",
    "dbCell",
    "dbQuery",
    "dbMark",
    "dbChanges",
    "dbUnmark",
];

/// How many of these run at once in the host. A single SQL function over a very long text cannot be stopped from outside, so
/// a file or a query made to be slow holds a place here and never the host's other work.
static PLACES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
/// On top of an op's own time limit: past it the caller hears about it, whatever the thread is doing.
const GRACE: Duration = Duration::from_secs(3);

pub(super) fn is_op(op: &str) -> bool {
    OPS.contains(&op)
}

/// An error with the reason an app can act on.
pub(super) fn trouble(code: ErrorCode, reason: &str, message: &str) -> MiniError {
    MiniError::new(code, message).with_detail(json!({ "reason": reason }))
}
fn too_slow() -> MiniError {
    trouble(
        ErrorCode::Timeout,
        "too_slow",
        "This took too long, so Mini stopped looking.",
    )
}

/// Reading a database is for the person at the screen. `CapCall::actor` is the one the host worked out from the token, and it
/// stays the agent's when an app's own worker makes the call while running an action for it.
fn refuse_agents(call: &CapCall) -> MiniResult<()> {
    if call.actor.is_agentic() {
        return Err(trouble(
            ErrorCode::Forbidden,
            "agent",
            "An agent cannot look inside a database file.",
        ));
    }
    Ok(())
}

pub(super) async fn call(call: CapCall) -> MiniResult<Value> {
    refuse_agents(&call)?;
    let limit = time_limit(&call.op);
    let place = tokio::time::timeout(limit, PLACES.acquire())
        .await
        .map_err(|_| too_slow())?
        .map_err(|_| MiniError::internal("the database reader is closed"))?;
    let work = tokio::task::spawn_blocking(move || {
        let _place = place;
        run(call)
    });
    let out = match tokio::time::timeout(limit + GRACE, work).await {
        Ok(done) => {
            done.map_err(|e| MiniError::internal(format!("background task failed: {e}")))?
        }
        Err(_) => Err(too_slow()),
    };
    // Copies that nobody asked about for a while go, also when no other call comes: one task looks after all of them.
    if open::any_kept() && !TIDYING.swap(true, Ordering::AcqRel) {
        tokio::spawn(async {
            // Also when the runtime ends first: the next call then starts another.
            struct Done;
            impl Drop for Done {
                fn drop(&mut self) {
                    TIDYING.store(false, Ordering::Release);
                }
            }
            let _done = Done;
            while open::any_kept() {
                tokio::time::sleep(open::KEEP + Duration::from_secs(1)).await;
                let _ = tokio::task::spawn_blocking(open::prune).await;
            }
        });
    }
    out
}
static TIDYING: AtomicBool = AtomicBool::new(false);

fn time_limit(op: &str) -> Duration {
    Duration::from_secs(match op {
        "dbQuery" => 10,
        "dbMark" => 30,
        "dbChanges" => 40,
        _ => 6,
    })
}

/// The file an app named, by the rules of `read`.
fn locate(call: &CapCall) -> MiniResult<PathBuf> {
    let env = call.env.as_ref();
    let roots = Roots::from_constraints(&call.constraints, env, &call.context, true)?
        .ok_or_else(|| MiniError::forbidden("no folder is available for this app"))?;
    let user = roots.user_path(arg_str(&call.args, "path")?, env, &call.context)?;
    let (path, exists) = roots.resolve(&user)?;
    if !exists {
        return Err(MiniError::not_found("file not found"));
    }
    if credential_path(&path) {
        return Err(MiniError::forbidden(
            "credential files cannot be read through host.fs",
        ));
    }
    // Opening and closing a file drops every lock this process has on it, and these are the ones Mini works with.
    if env
        .profile_dir()
        .canonicalize()
        .is_ok_and(|own| path.parent() == Some(&own))
    {
        return Err(trouble(
            ErrorCode::Conflict,
            "in_use_by_mini",
            "Mini itself is using this database. Make a copy of the file and open the copy.",
        ));
    }
    Ok(path)
}

fn run(call: CapCall) -> MiniResult<Value> {
    let owner = app_id_of(&call);
    let args = &call.args;
    let limit = time_limit(&call.op);
    if call.op == "dbUnmark" {
        return Ok(
            json!({ "ok": true, "forgotten": open::forget(&owner, arg_str(args, "markId")?) }),
        );
    }
    let path = locate(&call)?;
    let copies = Copies {
        dir: call.env.profile_dir().join("db-copies"),
        owner,
    };
    match call.op.as_str() {
        "dbTables" => open::with(&path, &copies, limit, schema::tables),
        "dbRows" => open::with(&path, &copies, limit, |look| read::rows(look, args)),
        "dbCell" => open::with(&path, &copies, limit, |look| read::cell(look, args)),
        "dbQuery" => open::with(&path, &copies, limit, |look| read::query(look, args)),
        "dbMark" => open::mark(&path, &copies),
        "dbChanges" => {
            let mark = open::marked(&copies.owner, arg_str(args, "markId")?, &path)?;
            open::with(&path, &copies, limit, |look| {
                changes::since(&mark, look, args)
            })
        }
        other => Err(unknown_op("host.fs", other)),
    }
}

/// Where private copies go, and whose they are.
pub(super) struct Copies {
    dir: PathBuf,
    owner: String,
}

/// `name` as SQL reads it as a name, whatever is in it.
pub(super) fn quoted(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn beside(path: &Path, end: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(end);
    PathBuf::from(name)
}
