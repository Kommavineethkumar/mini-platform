//! Routes for announcements; see `service::announcements` and docs/PORTAL_API.md.

use super::{ApiResult, Auth, JsonIn, PortalState, Q};
use crate::service::announcements as svc;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::now_ms;

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/announcements", get(list).post(create))
        .route("/orgs/{org}/announcements/home", get(home))
        .route("/orgs/{org}/announcements/audience", get(audience))
        .route("/orgs/{org}/announcements/{id}", get(one).patch(update).delete(remove))
        .route("/orgs/{org}/announcements/{id}/seen", post(seen))
        .route("/orgs/{org}/announcements/{id}/confirm", post(confirm))
        .route("/orgs/{org}/announcements/{id}/readers", get(readers))
        .route("/orgs/{org}/announcements/{id}/remind", post(remind))
        .route("/orgs/{org}/announcements/{id}/take-down", post(take_down))
        .route("/orgs/{org}/announcements/{id}/put-back", post(put_back))
}

type One = Path<(String, String)>;

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<svc::ListQuery>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &org, &q)).await?))
}

async fn home(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::home(tx, &user, &org, now_ms())).await?))
}

async fn audience(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<svc::AudienceQuery>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::audience(tx, &user, &org, &q)).await?))
}

async fn create(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<svc::AnnouncementIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::create(tx, &user, &org, b, now_ms())).await?))
}

async fn one(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::get(tx, &user, &org, &id)).await?))
}

async fn update(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One, JsonIn(b): JsonIn<svc::AnnouncementPatch>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::update(tx, &user, &org, &id, b, now_ms())).await?))
}

async fn remove(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::delete(tx, &user, &org, &id)).await?))
}

async fn seen(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::seen(tx, &user, &org, &id, now_ms())).await?))
}

/// Whoever posted it hears at once that one more person confirmed; who it was, their own list says.
async fn confirm(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One, JsonIn(b): JsonIn<svc::ConfirmIn>) -> ApiResult {
    let user = c.user.clone();
    let out = s
        .store
        .write_after_commit(
            move |tx| svc::confirm(tx, &user, &org, &id, b, now_ms()),
            |hub, (value, new): (serde_json::Value, svc::Confirmed)| {
                if let Some((org, author)) = new {
                    hub.publish_own("announcement.confirmed", &org, &author);
                }
                value
            },
        )
        .await?;
    Ok(Json(out))
}

async fn readers(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::readers(tx, &user, &org, &id)).await?))
}

async fn remind(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::remind(tx, &user, &org, &id, now_ms())).await?))
}

async fn take_down(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::set_down(tx, &user, &org, &id, true, now_ms())).await?))
}

async fn put_back(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): One) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::set_down(tx, &user, &org, &id, false, now_ms())).await?))
}
