//! Routes to connect, view, sync and disconnect an organisation's knowledge repository, and for members to browse,
//! read and search it; see `service::knowledge` and `service::knowledge_read` for the checks and shapes, and
//! `knowledge::jobs` for the sync job.

use super::{ApiResult, Auth, JsonIn, PortalState, Q};
use crate::service::knowledge as svc;
use crate::service::knowledge_read as read;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route(
            "/orgs/{org}/knowledge/repo",
            get(view).put(connect).delete(disconnect),
        )
        .route("/orgs/{org}/knowledge/repo/sync", post(sync))
        .route("/orgs/{org}/knowledge/tree", get(tree))
        .route("/orgs/{org}/knowledge/entries/{*path}", get(entry))
        .route("/orgs/{org}/knowledge/search", get(search))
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

#[derive(Deserialize)]
struct TreeQuery {
    #[serde(default)]
    path: String,
}

async fn tree(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<TreeQuery>,
) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(
        s.store
            .read(move |tx| read::tree(tx, &user, &org, &q.path))
            .await?,
    ))
}

/// Reads the entry, and when its effective share is `portal` records the read before the text is handed over: if the
/// record cannot be written, the request fails.
async fn entry(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, path)): Path<(String, String)>,
) -> ApiResult {
    let user = c.user.clone();
    let (reader, key, at) = (user.clone(), org.clone(), path.clone());
    let out = s
        .store
        .read(move |tx| read::entry(tx, &reader, &key, &at))
        .await?;
    if out["entry"]["share"] == "portal" {
        s.store
            .write(move |tx| read::record_read(tx, &user, &org, &path))
            .await?;
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
struct SearchQuery {
    #[serde(default)]
    q: String,
    limit: Option<i64>,
}

async fn search(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<SearchQuery>,
) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(
        s.store
            .read(move |tx| read::search(tx, &user, &org, &q.q, q.limit))
            .await?,
    ))
}
