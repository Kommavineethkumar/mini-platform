//! HTTP routes for release readiness decision records (Prompt 60), mounted inside `/portal/v1` from `http.rs`.

use crate::http::{ApiError, Auth, JsonIn, PortalState, Q};
use crate::service::release_decision as svc;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::Value;

type ApiResult = Result<Json<Value>, ApiError>;

#[derive(Deserialize)]
struct VersionQuery {
    version: Option<i64>,
}

pub fn api_routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/release-records", get(list).post(create))
        .route("/orgs/{org}/release-records/{id}", get(read))
        .route("/orgs/{org}/release-records/{id}/items", post(items))
        .route("/orgs/{org}/release-records/{id}/sync", post(sync))
        .route("/orgs/{org}/release-records/{id}/signoff", post(signoff))
        .route("/orgs/{org}/release-records/{id}/decision", post(decide))
}

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &org)).await?))
}

async fn read(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, Q(q): Q<VersionQuery>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::get(tx, &user, &org, &id, q.version)).await?))
}

async fn create(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<svc::CreateIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::create(tx, &user, &org, b)).await?))
}

async fn items(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<svc::ItemsIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::put_items(tx, &user, &org, &id, b)).await?))
}

async fn sync(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::sync(tx, &user, &org, &id)).await?))
}

async fn signoff(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<svc::SignoffIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::signoff(tx, &user, &org, &id, b)).await?))
}

async fn decide(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<svc::DecisionIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::decide(tx, &user, &org, &id, b)).await?))
}
