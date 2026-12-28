//! Routes for one project shared between two workspaces; see `service::project_shares` and docs/PORTAL_API.md
//! § Projects shared between workspaces.

use super::{ApiResult, Auth, JsonIn, PortalState};
use crate::service::project_shares as svc;
use axum::extract::{Path, State};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/project-shares", get(overview))
        .route("/projects/{p}/shares", get(list).post(offer))
        .route("/workspaces/{ws}/project-share-people", get(eligible))
        .route("/project-shares/{id}", patch(set_level).delete(end))
        .route("/project-shares/{id}/accept", post(accept))
        .route("/project-shares/{id}/decline", post(decline))
        .route("/project-shares/{id}/people/{user}", put(put_person).delete(remove_person))
}

async fn overview(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::overview(tx, &user, &org)).await?))
}

async fn eligible(State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::eligible(tx, &user, &ws)).await?))
}

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &p)).await?))
}

async fn offer(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>, JsonIn(b): JsonIn<svc::OfferIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::offer(tx, &user, &p, b)).await?))
}

async fn accept(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<svc::AcceptIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::accept(tx, &user, &id, b)).await?))
}

async fn decline(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::decline(tx, &user, &id)).await?))
}

async fn set_level(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<svc::LevelIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::set_level(tx, &user, &id, b)).await?))
}

async fn end(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::end(tx, &user, &id)).await?))
}

async fn put_person(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, person)): Path<(String, String)>,
    JsonIn(b): JsonIn<svc::PersonIn>,
) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::put_person(tx, &user, &id, &person, b)).await?))
}

async fn remove_person(State(s): State<PortalState>, Auth(c): Auth, Path((id, person)): Path<(String, String)>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::remove_person(tx, &user, &id, &person)).await?))
}
