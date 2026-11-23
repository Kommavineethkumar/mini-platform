//! Routes to connect, view, sync and disconnect an organisation's knowledge repository; see `service::knowledge` for
//! the checks and shapes, and `knowledge::jobs` for the sync job.

use super::{ApiResult, Auth, JsonIn, PortalState};
use crate::service::knowledge as svc;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route(
            "/orgs/{org}/knowledge/repo",
            get(view).put(connect).delete(disconnect),
        )
        .route("/orgs/{org}/knowledge/repo/sync", post(sync))
}

/// The repository's status, as `GET /repo` answers it.
async fn status(s: &PortalState, user: crate::model::User, org: String) -> ApiResult {
    let jobs = s.inner.knowledge.clone();
    let git_ok = jobs.git_ok().await;
    // Taken before the read begins: the read sees the database as of its first query, so a `false` here means the
    // job's last write is already in it; a stale `true` only costs the client one more poll.
    let running = jobs.running_now();
    // The permission check is the first thing the service does, so the answer to a member is the same whatever the state.
    Ok(Json(
        s.store
            .read(move |tx| svc::repo_view(tx, &user, &org, git_ok, |id| running.contains(id)))
            .await?,
    ))
}

async fn view(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    status(&s, c.user.clone(), org).await
}

/// Saves the connection, then starts a sync.
async fn connect(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(body): JsonIn<Value>,
) -> ApiResult {
    let user = c.user.clone();
    let jobs = s.inner.knowledge.clone();
    let git_ok = jobs.git_ok().await;
    let root = jobs.root().to_path_buf();
    let (org_id, out) = s
        .store
        .write(move |tx| {
            let org_id = svc::require_manage(tx, &user, &org, git_ok)?;
            Ok((org_id, svc::put_repo(tx, &user, &org, &body, &root)?))
        })
        .await?;
    jobs.start(s.store.clone(), org_id);
    Ok(Json(out))
}

/// `POST /repo/sync`: starts a sync unless one is running, and answers with the status (so `"syncing": true`).
async fn sync(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    let jobs = s.inner.knowledge.clone();
    let git_ok = jobs.git_ok().await;
    let key = org.clone();
    let org_id = s
        .store
        .read(move |tx| svc::sync_target(tx, &user, &key, git_ok))
        .await?;
    jobs.start(s.store.clone(), org_id);
    status(&s, c.user.clone(), org).await
}

/// Removes the connection and the index, then waits for any running sync and deletes the clone.
async fn disconnect(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    let user = c.user.clone();
    let org_id = s
        .store
        .write(move |tx| svc::delete_repo(tx, &user, &org))
        .await?;
    s.inner.knowledge.forget(&org_id).await;
    Ok(Json(json!({"connected": false})))
}
