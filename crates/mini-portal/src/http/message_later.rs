//! Routes for a person's own waiting and saved messages; see `service::message_later`, `service::message_saved` and
//! docs/PORTAL_API.md. What changed is told to their own devices alone.

use super::{ApiResult, Auth, JsonIn, PortalState};
use crate::service::{message_later as later, message_saved as saved};
use axum::extract::{Path, State};
use axum::routing::{get, patch, post};
use axum::{Json, Router};

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/conversations/later", get(list_later))
        .route("/orgs/{org}/conversations/later/{id}", patch(change).delete(cancel))
        .route("/orgs/{org}/conversations/later/{id}/send", post(send_now))
        .route("/orgs/{org}/conversations/{id}/later", post(create))
        .route("/orgs/{org}/conversations/saved", get(list_saved))
        .route("/orgs/{org}/conversations/{id}/messages/{message}/saved", post(save))
}

async fn list_later(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user;
    Ok(Json(s.store.read(move |tx| later::list(tx, &user, &org)).await?))
}

async fn list_saved(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user;
    Ok(Json(s.store.read(move |tx| saved::list(tx, &user, &org)).await?))
}

/// A change to the caller's own list, and the word to their devices that it changed.
macro_rules! own_write {
    ($state:expr, $caller:expr, $kind:literal, |$tx:ident, $u:ident| $body:expr) => {{
        let user = $caller.user;
        let me = user.id.clone();
        let answer = $state
            .store
            .write_after_commit(
                move |$tx| {
                    let $u = &user;
                    $body
                },
                move |hub, (answer, org)| {
                    hub.publish_own($kind, &org, &me);
                    answer
                },
            )
            .await?;
        Ok(Json(answer))
    }};
}

async fn create(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<later::LaterIn>) -> ApiResult {
    own_write!(s, c, "message.later", |tx, u| later::create(tx, u, &org, &id, b))
}

async fn change(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<later::LaterPatch>) -> ApiResult {
    own_write!(s, c, "message.later", |tx, u| later::change(tx, u, &org, &id, b))
}

async fn cancel(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    own_write!(s, c, "message.later", |tx, u| later::cancel(tx, u, &org, &id))
}

async fn save(State(s): State<PortalState>, Auth(c): Auth, Path((org, id, message)): Path<(String, String, String)>, JsonIn(b): JsonIn<saved::SaveIn>) -> ApiResult {
    own_write!(s, c, "message.saved", |tx, u| saved::set(tx, u, &org, &id, &message, b))
}

async fn send_now(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    let user = c.user;
    let me = user.id.clone();
    let fed = s.federation().ctx();
    let state = s.clone();
    let answer = s
        .store
        .write_after_commit(
            move |tx| later::send_now(tx, &user, &org, &id, &fed),
            move |hub, (answer, event, org)| {
                if let Some(event) = event {
                    hub.publish_message_created(event);
                    state.federation().wake();
                }
                hub.publish_own("message.later", &org, &me);
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}
