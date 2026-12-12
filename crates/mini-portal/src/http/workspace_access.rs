//! Routes for asking to join a workspace and deciding those requests; see `service::workspace_access` and
//! docs/PORTAL_API.md.

use super::{ApiResult, Auth, JsonIn, PortalState};
use crate::service::workspace_access as svc;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/workspace-access", get(overview))
        .route("/workspaces/{ws}/access-requests", get(list_pending).post(request))
        .route("/workspaces/{ws}/access-requests/{id}", get(read_own_request))
        .route("/workspaces/{ws}/access-requests/{id}/decision", post(decide))
        .route("/workspaces/{ws}/access-requests/{id}/withdraw", post(withdraw))
}

async fn read_own_request(State(s): State<PortalState>, Auth(c): Auth, Path((ws, id)): Path<(String, String)>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::read_own_request(tx, &user, &ws, &id)).await?))
}

async fn withdraw(State(s): State<PortalState>, Auth(c): Auth, Path((ws, id)): Path<(String, String)>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::withdraw(tx, &user, &ws, &id)).await?))
}

async fn overview(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::overview(tx, &user, &org)).await?))
}

async fn request(State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::request(tx, &user, &ws)).await?))
}

async fn list_pending(State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list_pending(tx, &user, &ws)).await?))
}

async fn decide(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((ws, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<svc::DecisionIn>,
) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::decide(tx, &user, &ws, &id, b)).await?))
}
