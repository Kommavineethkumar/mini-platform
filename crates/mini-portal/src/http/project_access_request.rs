//! Routes for a removed teammate asking to be let back into a project, the managers deciding, and putting a removal
//! notice away; see `service::project_access_request`, `service::project_access` and docs/PORTAL_API.md.

use super::{ApiResult, Auth, JsonIn, PortalState};
use crate::service::project_access;
use crate::service::project_access_request as svc;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/me/access-notices/{id}/dismiss", post(dismiss))
        .route("/orgs/{org}/project-access-requests", get(overview))
        .route("/projects/{p}/access-requests", get(list_pending).post(request))
        .route("/projects/{p}/access-requests/{id}/decision", post(decide))
        .route("/projects/{p}/access-requests/{id}/withdraw", post(withdraw))
}

async fn dismiss(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| project_access::dismiss_notice(tx, &user, &id)).await?))
}

async fn overview(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::overview(tx, &user, &org)).await?))
}

async fn request(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::request(tx, &user, &p)).await?))
}

async fn list_pending(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list_pending(tx, &user, &p)).await?))
}

async fn withdraw(State(s): State<PortalState>, Auth(c): Auth, Path((p, id)): Path<(String, String)>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::withdraw(tx, &user, &p, &id)).await?))
}

async fn decide(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((p, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<svc::DecisionIn>,
) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::decide(tx, &user, &p, &id, b)).await?))
}
