//! Routes for time away; see `service::time_away` and docs/PORTAL_API.md.

use super::{ApiResult, Auth, JsonIn, PortalState};
use crate::service::time_away as svc;
use axum::extract::{Path, State};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use mini_contract::now_ms;

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/time-away", get(list).post(create))
        .route("/orgs/{org}/time-away/{id}", patch(update).delete(remove))
        .route("/orgs/{org}/time-away/{id}/cover", post(answer))
}

type One = Path<(String, String)>;

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &org, now_ms())).await?))
}

async fn create(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<svc::TimeAwayIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::create(tx, &user, &org, b, now_ms())).await?))
}

async fn update(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One, JsonIn(b): JsonIn<svc::TimeAwayPatch>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::update(tx, &user, &org, &id, b, now_ms())).await?))
}

async fn remove(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::delete(tx, &user, &org, &id)).await?))
}

async fn answer(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One, JsonIn(b): JsonIn<svc::CoverIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::answer(tx, &user, &org, &id, b, now_ms())).await?))
}
