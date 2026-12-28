//! Routes for who looks after a shared app, and for retired apps; see `service::app_keeping`.

use super::{ApiResult, Auth, JsonIn, PortalState, Q};
use crate::service::{app_keeping as svc, packages};
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/packages/{id}/keeping", get(keeping))
        .route("/packages/{id}/keeping/{step}", post(step))
        .route("/retired-apps", get(retired))
}

#[derive(Deserialize, Default)]
struct KeepingQ {
    #[serde(default)]
    org: String,
    people: Option<String>,
}

async fn keeping(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, Q(q): Q<KeepingQ>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::get(tx, &user, &id, &q.org, q.people.as_deref() == Some("1"))).await?))
}

async fn step(State(s): State<PortalState>, Auth(c): Auth, Path((id, step)): Path<(String, String)>, JsonIn(b): JsonIn<svc::StepIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::step(tx, &user, &id, &step, b)).await?))
}

async fn retired(State(s): State<PortalState>, Auth(c): Auth, Q(q): Q<super::CatalogQ>) -> ApiResult {
    let user = c.user.clone();
    let q = packages::CatalogQuery { org: q.org, workspace: q.workspace, project: q.project, q: q.q };
    Ok(Json(s.store.read(move |tx| packages::retired(tx, &user, &q)).await?))
}
