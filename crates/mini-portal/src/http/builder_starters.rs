//! Routes for organisation-shared Builder starters; see `service::builder_starters`.

use super::{ApiResult, Auth, JsonIn, PortalState};
use crate::service::builder_starters as svc;
use axum::extract::{Path, State};
use axum::routing::get;
use axum::{Json, Router};

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/builder-starters", get(list).post(publish))
        .route("/orgs/{org}/builder-starters/{id}", get(get_one).patch(patch).delete(remove))
}

type One = Path<(String, String)>;

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &org)).await?))
}

async fn get_one(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::get(tx, &user, &org, &id)).await?))
}

async fn publish(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<svc::PublishStarterIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::publish(tx, &user, &org, b)).await?))
}

async fn patch(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One, JsonIn(b): JsonIn<svc::PatchStarterIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::patch(tx, &user, &org, &id, b)).await?))
}

async fn remove(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::remove(tx, &user, &org, &id)).await?))
}
