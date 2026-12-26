//! Routes for what people say about themselves; see `service::profiles` and docs/PORTAL_API.md.

use super::{ApiResult, Auth, JsonIn, PortalState, Q};
use crate::service::profiles as svc;
use axum::extract::{Path, State};
use axum::routing::get;
use axum::{Json, Router};

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/profiles", get(list))
        .route("/orgs/{org}/profile", get(own).put(put_own))
        .route("/orgs/{org}/profiles/{user}", get(read))
}

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<svc::PageQuery>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &org, &q)).await?))
}

async fn own(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::read(tx, &user, &org, &user.id)).await?))
}

async fn read(State(s): State<PortalState>, Auth(c): Auth, Path((org, member)): Path<(String, String)>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::read(tx, &user, &org, &member)).await?))
}

async fn put_own(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<svc::ProfileIn>) -> ApiResult {
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| svc::put_own(tx, &user, &org, b),
            |hub, (answer, events)| {
                events.into_iter().for_each(|e| hub.publish_collab_ops(e));
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}
