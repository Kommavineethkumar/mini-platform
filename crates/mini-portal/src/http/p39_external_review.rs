//! Routes for linked external reviews (Prompt 39); see `service::external_review` and docs/PORTAL_API.md.
//!
//! Provider reads run on the blocking pool between a read and a write transaction, never inside one.

use super::{ApiError, ApiResult, Auth, JsonIn, PortalState};
use crate::service::external_review::{self as svc, Committed, Delivered, Fetch, LinkIn, Prepared, SourceIn};
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use mini_contract::{now_ms, ErrorCode, MiniError};
use serde_json::json;

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/projects/{p}/review-sources", post(connect))
        .route("/review-sources/{id}", delete(disconnect))
        .route("/projects/{p}/review-links", get(list).post(link))
        .route("/review-links/{id}", delete(unlink))
        .route("/review-links/{id}/refresh", post(refresh))
        .route("/review-hooks/{source}", post(hook).layer(DefaultBodyLimit::max(256 * 1024)))
}

/// Reads the item, off the async runtime. No provider configured reads as a temporary outage.
async fn fetch(s: &PortalState, scope: String, kind: String, number: i64) -> Fetch {
    let Some(p) = s.review_provider() else {
        return Fetch::Unavailable("No review provider is configured on this portal.".into());
    };
    tokio::task::spawn_blocking(move || p.fetch(&scope, &kind, number))
        .await
        .unwrap_or_else(|_| Fetch::Unavailable("The provider read failed.".into()))
}

async fn connect(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>, JsonIn(b): JsonIn<SourceIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::connect_source(tx, &user, &p, b, now_ms())).await?))
}

async fn disconnect(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::disconnect_source(tx, &user, &id, now_ms())).await?))
}

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &p)).await?))
}

async fn link(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>, JsonIn(b): JsonIn<LinkIn>) -> ApiResult {
    let (user, project, input) = (c.user.clone(), p.clone(), b.clone());
    let (scope, kind, number) = match s.store.read(move |tx| svc::link_prepare(tx, &user, &project, &input)).await? {
        Prepared::Done(v) => return Ok(Json(v)),
        Prepared::Fetch { scope, kind, number } => (scope, kind, number),
    };
    let fetched = fetch(&s, scope, kind, number).await;
    let user = c.user.clone();
    let done: Committed = s.store.write(move |tx| svc::link_commit(tx, &user, &p, &b, fetched, now_ms())).await?;
    Ok(Json(done.into_result()?))
}

/// Never reads the provider: removing the link is Mini's own change.
async fn unlink(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::unlink(tx, &user, &id)).await?))
}

async fn refresh(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let (user, link) = (c.user.clone(), id.clone());
    let (scope, kind, number) = match s.store.read(move |tx| svc::refresh_prepare(tx, &user, &link)).await? {
        Prepared::Done(v) => return Ok(Json(v)),
        Prepared::Fetch { scope, kind, number } => (scope, kind, number),
    };
    let fetched = fetch(&s, scope, kind, number).await;
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::refresh_commit(tx, &user, &id, fetched, now_ms())).await?))
}

/// Unauthenticated: the signature over the raw body is the credential.
async fn hook(State(s): State<PortalState>, Path(source): Path<String>, headers: HeaderMap, body: Bytes) -> Result<Response, ApiError> {
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(String::from);
    let (sig, delivery) = (header(svc::SIGNATURE_HEADER), header(svc::DELIVERY_HEADER));
    let done = s
        .store
        .write(move |tx| svc::deliver(tx, &source, sig.as_deref(), delivery.as_deref(), &body, now_ms()))
        .await?;
    Ok(match done {
        Delivered::Outcome(o) => Json(json!({"outcome": o})).into_response(),
        Delivered::Gone => {
            let e = MiniError::new(ErrorCode::Conflict, "This source is disconnected: deliveries are no longer accepted.")
                .with_detail(json!({"code": "source_disconnected"}));
            (StatusCode::GONE, Json(e.to_body())).into_response()
        }
    })
}
