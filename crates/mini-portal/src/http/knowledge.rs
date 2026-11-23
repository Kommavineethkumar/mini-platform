//! Routes to connect, view and disconnect an organisation's knowledge repository; see `service::knowledge`.

use super::{ApiResult, Auth, JsonIn, PortalState};
use crate::knowledge::{git, MIN_GIT};
use crate::service::knowledge as svc;
use axum::extract::{Path, State};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use std::path::PathBuf;

pub(super) fn routes() -> Router<PortalState> {
    Router::new().route(
        "/orgs/{org}/knowledge/repo",
        get(view).put(connect).delete(disconnect),
    )
}

/// Whether the portal machine has a `git` new enough to work with.
async fn git_ok() -> bool {
    git::version().await.is_some_and(|v| v >= MIN_GIT)
}

/// Whether a sync of the organisation is running. There is no sync job yet, so never.
fn syncing(_s: &PortalState, _org_id: &str) -> bool {
    false
}

/// The folder under the data folder that holds clones, local repositories, SSH keys and `known_hosts`.
fn knowledge_root(s: &PortalState) -> PathBuf {
    s.blobs
        .parent()
        .map(|data| data.join("knowledge"))
        .unwrap_or_else(|| PathBuf::from("knowledge"))
}

async fn view(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    let git_ok = git_ok().await;
    // The permission check is the first thing the service does, so the answer to a member is the same whatever the state.
    let running = syncing(&s, &org);
    Ok(Json(
        s.store
            .read(move |tx| svc::repo_view(tx, &user, &org, git_ok, running))
            .await?,
    ))
}

async fn connect(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(body): JsonIn<Value>,
) -> ApiResult {
    let user = c.user.clone();
    let git_ok = git_ok().await;
    let root = knowledge_root(&s);
    Ok(Json(
        s.store
            .write(move |tx| {
                svc::require_manage(tx, &user, &org, git_ok)?;
                svc::put_repo(tx, &user, &org, &body, &root)
            })
            .await?,
    ))
}

async fn disconnect(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    let user = c.user.clone();
    // The clone of the repository is removed here once the sync job creates one.
    s.store
        .write(move |tx| svc::delete_repo(tx, &user, &org))
        .await?;
    Ok(Json(json!({"connected": false})))
}
