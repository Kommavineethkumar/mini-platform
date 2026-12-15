//! Routes for blocked-job escalation (Prompt 59); see `service::blocked_escalation` and docs/PORTAL_API.md.

use super::{bearer_token, private_json_response, ApiError, ApiResult, Auth, JsonIn, PortalState, Q};
use crate::service::{self, blocked_escalation as svc};
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::response::Response;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use mini_contract::{now_ms, ErrorCode, MiniError};
use serde::Deserialize;
use serde_json::Value;

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/work-orders/{wo}/escalation-owners", get(get_owners).put(put_owners))
        .route("/orgs/{org}/work-orders/{wo}/escalation-owners/away", put(put_away))
        .route("/orgs/{org}/work-orders/{wo}/decisions", post(register))
        .route("/orgs/{org}/blocked-decisions", get(list))
        .route("/orgs/{org}/work-orders/{wo}/blocked-decisions/{id}/decision-access", get(check_decision_access))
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

async fn check_decision_access(
    State(s): State<PortalState>,
    Path((org, wo, id)): Path<(String, String, String)>,
    query: Result<Q<svc::DecisionAccessQuery>, ApiError>,
    headers: HeaderMap,
) -> Response {
    let Some(token) = bearer_token(&headers) else {
        return private_json_response(Err(MiniError::new(ErrorCode::Unauthenticated, "Sign in to continue.")));
    };
    let Ok(Q(query)) = query else {
        return private_json_response(Err(MiniError::invalid("The exact acknowledged decision is required.")));
    };
    // Use the same read snapshot for authentication, receipt identity and current permissions.
    let checked = s.store.read(move |tx| {
        let (caller, _) = service::authenticate(tx, &token)?;
        if caller.device_pending() {
            return Err(caller.pending_error());
        }
        svc::decision_access(tx, &caller.user, &org, &wo, &id, &query, now_ms())
    }).await;
    private_json_response(checked.map_err(|err| {
        if err.code == ErrorCode::Internal {
            MiniError::internal("Decision access could not be checked.")
        } else {
            err
        }
    }))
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
