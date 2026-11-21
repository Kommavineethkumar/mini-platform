//! Routes for blocked-job escalation (Prompt 59); see `service::blocked_escalation` and docs/PORTAL_API.md.

use super::{ApiResult, Auth, JsonIn, PortalState, Q};
use crate::service::blocked_escalation as svc;
use axum::extract::{Path, State};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use mini_contract::now_ms;
use serde::Deserialize;
use serde_json::Value;

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/work-orders/{wo}/escalation-owners", get(get_owners).put(put_owners))
        .route("/orgs/{org}/work-orders/{wo}/escalation-owners/away", put(put_away))
        .route("/orgs/{org}/work-orders/{wo}/decisions", post(register))
        .route("/orgs/{org}/blocked-decisions", get(list))
        .route("/orgs/{org}/escalations/wake", post(wake))
        .route("/blocked-decisions/{id}/acknowledge", post(acknowledge))
        .route("/blocked-decisions/{id}/resolve", post(resolve))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ListQ {
    work_order_id: Option<String>,
    routed_to_me: Option<bool>,
}

#[derive(Deserialize)]
struct AwayIn {
    away: bool,
}

#[derive(Deserialize)]
struct ResolveIn {
    outcome: String,
}

async fn get_owners(State(s): State<PortalState>, Auth(c): Auth, Path((org, wo)): Path<(String, String)>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::get_work_order(tx, &user, &org, &wo)).await?))
}

async fn put_owners(State(s): State<PortalState>, Auth(c): Auth, Path((org, wo)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::put_work_order(tx, &user, &org, &wo, b, now_ms())).await?))
}

async fn put_away(State(s): State<PortalState>, Auth(c): Auth, Path((org, wo)): Path<(String, String)>, JsonIn(b): JsonIn<AwayIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::set_primary_away(tx, &user, &org, &wo, b.away, now_ms())).await?))
}

async fn register(State(s): State<PortalState>, Auth(c): Auth, Path((org, wo)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::register_decision(tx, &user, &org, &wo, b, now_ms())).await?))
}

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<ListQ>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(
        s.store
            .read(move |tx| svc::list(tx, &user, &org, q.work_order_id.as_deref(), q.routed_to_me.unwrap_or(false), now_ms()))
            .await?,
    ))
}

async fn wake(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::wake_org(tx, &user, &org, now_ms())).await?))
}

async fn acknowledge(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::acknowledge(tx, &user, &id, now_ms())).await?))
}

async fn resolve(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<ResolveIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::resolve(tx, &user, &id, &b.outcome, now_ms())).await?))
}
