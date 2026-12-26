//! Routes for thanks between people; see `service::thanks` and docs/PORTAL_API.md.

use super::{ApiResult, Auth, JsonIn, PortalState, Q};
use crate::events::EventHub;
use crate::service::thanks as svc;
use axum::extract::{Path, State};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde_json::Value;

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/thanks", get(list).post(give))
        .route("/orgs/{org}/thanks/{id}", delete(remove))
        .route("/orgs/{org}/thanks/{id}/profile", post(on_profile))
}

fn tell(hub: &EventHub, (answer, news): (Value, Option<svc::ThanksNews>)) -> Value {
    if let Some(n) = news {
        hub.publish_thanks_changed(n);
    }
    answer
}

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<svc::ThanksQ>) -> ApiResult {
    let user = c.user;
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &org, &q)).await?))
}

async fn give(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<svc::ThanksIn>) -> ApiResult {
    let user = c.user;
    Ok(Json(s.store.write_after_commit(move |tx| svc::give(tx, &user, &org, b), tell).await?))
}

async fn remove(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    let user = c.user;
    Ok(Json(s.store.write_after_commit(move |tx| svc::remove(tx, &user, &org, &id), tell).await?))
}

async fn on_profile(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<svc::OnProfile>) -> ApiResult {
    let user = c.user;
    Ok(Json(s.store.write_after_commit(move |tx| svc::on_profile(tx, &user, &org, &id, &b), tell).await?))
}
