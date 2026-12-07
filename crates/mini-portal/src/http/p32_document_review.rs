//! Routes for reviewing a versioned PDF together (Prompt 32); see `service::document_review` and docs/PORTAL_API.md.

use super::{ApiError, ApiResult, Auth, JsonIn, PortalState, Q};
use crate::service::document_review as svc;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{header::CACHE_CONTROL, HeaderValue};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;

/// A revision upload is a base64 PDF (at most 256 KB, so about 342 KB encoded) plus its page text.
const UPLOAD_LIMIT: usize = 1024 * 1024;

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/projects/{p}/document-reviews", get(list).post(share).layer(DefaultBodyLimit::max(UPLOAD_LIMIT)))
        .route("/document-reviews/{id}", get(view))
        .route("/document-reviews/{id}/revisions", post(revise).layer(DefaultBodyLimit::max(UPLOAD_LIMIT)))
        .route("/document-reviews/{id}/revisions/{n}", get(revision))
        .route("/document-reviews/{id}/comments", post(comment))
        .route("/document-reviews/{id}/comment-requests/{request}", get(read_comment_request))
        .route("/document-reviews/{id}/reply-requests/{request}", get(read_reply_request))
        .route("/document-reviews/{id}/comments/{c}/replies", post(reply))
}

#[derive(Deserialize, Default)]
struct RevisionQ {
    pdf: Option<String>,
}

async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &p)).await?))
}

async fn share(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>, JsonIn(b): JsonIn<svc::ShareIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::share(tx, &user, &p, b)).await?))
}

async fn view(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.read(move |tx| svc::view(tx, &user, &id)).await?))
}

async fn revise(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<svc::ReviseIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::revise(tx, &user, &id, b)).await?))
}

async fn revision(State(s): State<PortalState>, Auth(c): Auth, Path((id, n)): Path<(String, i64)>, Q(q): Q<RevisionQ>) -> ApiResult {
    let user = c.user.clone();
    let with_pdf = matches!(q.pdf.as_deref(), Some("1" | "true"));
    Ok(Json(s.store.read(move |tx| svc::revision(tx, &user, &id, n, with_pdf)).await?))
}

async fn comment(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<svc::CommentIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::comment(tx, &user, &id, b)).await?))
}

async fn read_comment_request(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, request)): Path<(String, String)>,
) -> Response {
    let result = s.store.read(move |tx| svc::read_comment_request(tx, &c.user, &id, &request)).await;
    let mut response = match result {
        Ok(value) => Json(value).into_response(),
        Err(error) => ApiError(error).into_response(),
    };
    // In particular, an absent receipt is not cacheable while another request might still be in flight.
    response.headers_mut().insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn read_reply_request(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, request)): Path<(String, String)>,
) -> Response {
    let result = s.store.read(move |tx| svc::read_reply_request(tx, &c.user, &id, &request)).await;
    let mut response = match result {
        Ok(value) => Json(value).into_response(),
        Err(error) => ApiError(error).into_response(),
    };
    // In particular, an absent receipt is not cacheable while another request might still be in flight.
    response.headers_mut().insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn reply(State(s): State<PortalState>, Auth(c): Auth, Path((id, cid)): Path<(String, String)>, JsonIn(b): JsonIn<svc::ReplyIn>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::reply(tx, &user, &id, &cid, b)).await?))
}
