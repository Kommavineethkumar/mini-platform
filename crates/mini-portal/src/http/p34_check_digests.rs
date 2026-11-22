//! Routes for a recurring project check's digest and update receipts (Prompt 34); see `service::check_digests` and
//! docs/PORTAL_API.md.

use super::{ApiResult, Auth, JsonIn, PortalState};
use crate::service::check_digests as svc;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::now_ms;
use serde_json::Value;

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/projects/{p}/check-digests", post(publish))
        .route("/projects/{p}/check-digests/audience", get(audience))
        .route("/project-updates/{id}/seen", get(seen).post(mark_seen))
}

async fn publish(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::publish(tx, &user, &p, b, now_ms())).await?))
}

async fn mark_seen(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::mark_seen(tx, &user, &id, now_ms())).await?))
}

async fn seen(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::seen(tx, &user, &id)).await?))
}

async fn audience(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::audience(tx, &user, &p)).await?))
}
