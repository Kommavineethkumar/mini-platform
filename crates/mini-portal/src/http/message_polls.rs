//! Routes for polls in a conversation; see `service::message_polls` and docs/PORTAL_API.md.

use super::{ApiResult, Auth, JsonIn, PortalState, Q};
use crate::service::message_polls as svc;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/conversations/{id}/polls", get(list).post(create))
        .route("/orgs/{org}/conversations/{id}/polls/{message}/votes", post(vote))
        .route("/orgs/{org}/conversations/{id}/polls/{message}/close", post(close))
}

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, Q(q): Q<svc::PollsQ>) -> ApiResult {
    let user = c.user;
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &org, &id, q)).await?))
}

async fn create(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<svc::PollIn>) -> ApiResult {
    let user = c.user;
    let fed = s.federation().ctx();
    let answer = s
        .store
        .write_after_commit(
            move |tx| svc::create(tx, &user, &org, &id, b, &fed),
            move |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_message_created(event);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}

async fn vote(State(s): State<PortalState>, Auth(c): Auth, Path((org, id, message)): Path<(String, String, String)>, JsonIn(b): JsonIn<svc::VoteIn>) -> ApiResult {
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| svc::vote(tx, &user, &org, &id, &message, b),
            move |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_message_polled(event);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}

async fn close(State(s): State<PortalState>, Auth(c): Auth, Path((org, id, message)): Path<(String, String, String)>) -> ApiResult {
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| svc::close(tx, &user, &org, &id, &message),
            move |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_message_polled(event);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}
