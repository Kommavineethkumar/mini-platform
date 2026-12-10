//! Routes of webhook inboxes; see `service::webhook_inbox` and docs/PORTAL_API.md § Webhook inboxes.
//!
//! `/me/webhook-inboxes*` is the owner's side and takes the portal's ordinary bearer token. `/hooks/{key}` is the
//! public side: whoever knows the address may call it, nothing it is sent is trusted, and nothing it is sent is
//! logged or repeated in an answer.

use super::{too_large_response, ApiError, ApiResult, Auth, JsonIn, PortalState, Q};
use crate::ratelimit::Class;
use crate::service::webhook_inbox::{self as svc, Received};
use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Path, RawQuery, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use futures_util::StreamExt;
use mini_contract::{now_ms, MiniError};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

/// How long a sender has to finish sending a body.
const BODY_TIMEOUT: Duration = Duration::from_secs(15);

pub(super) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/me/webhook-inboxes", get(list).post(create).layer(DefaultBodyLimit::max(4096)))
        .route("/me/webhook-inboxes/{id}", delete(remove))
        .route("/me/webhook-inboxes/{id}/deliveries", get(deliveries))
        .route("/me/webhook-inboxes/{id}/ack", post(ack).layer(DefaultBodyLimit::max(1024)))
        .route("/hooks/{key}", get(verify).post(receive))
}

// ---------------------------------------------------------------- the owner's side

async fn create(State(s): State<PortalState>, Auth(c): Auth, JsonIn(b): JsonIn<Value>) -> ApiResult {
    let (user, limits, url) = (c.user.clone(), s.inner.webhook_inbox.limits(), s.public_url.clone());
    Ok(Json(s.store.write(move |tx| svc::create(tx, &user, &b, &limits, url.as_deref(), now_ms())).await?))
}

async fn list(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    let (user, limits) = (c.user.clone(), s.inner.webhook_inbox.limits());
    Ok(Json(s.store.read(move |tx| svc::list(tx, &user, &limits, now_ms())).await?))
}

async fn remove(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    let (user, inbox) = (c.user.clone(), id.clone());
    let out = s.store.write(move |tx| svc::delete(tx, &user, &inbox)).await?;
    // a drain waiting on it learns now that it is gone
    s.inner.webhook_inbox.wake(&id);
    Ok(Json(out))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DrainQuery {
    wait_ms: Option<u64>,
    limit: Option<usize>,
}

async fn deliveries(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, Q(q): Q<DrainQuery>) -> ApiResult {
    let hub = &s.inner.webhook_inbox;
    let wait = Duration::from_millis(q.wait_ms.unwrap_or(0).min(svc::MAX_WAIT_MS));
    let limit = q.limit.unwrap_or(svc::DEFAULT_PAGE);
    let read = || {
        let (user, id, limits) = (c.user.clone(), id.clone(), hub.limits());
        s.store.read(move |tx| svc::pending(tx, &user, &id, limit, &limits, now_ms()))
    };
    let has_some = |v: &Value| v["deliveries"].as_array().is_some_and(|d| !d.is_empty());
    // This first read is also what shows the inbox is the caller's, before they take a place among its waiters.
    let first = read().await?;
    if wait.is_zero() || has_some(&first) {
        return Ok(Json(first));
    }
    let waiting = hub.wait(&id)?;
    // Listen before looking again, so a delivery that lands between the look and the wait is not missed.
    let notified = waiting.notify.notified();
    tokio::pin!(notified);
    notified.as_mut().enable();
    let again = read().await?;
    if has_some(&again) {
        return Ok(Json(again));
    }
    let _ = tokio::time::timeout(wait, notified).await;
    Ok(Json(read().await?))
}

async fn ack(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    let user = c.user.clone();
    Ok(Json(s.store.write(move |tx| svc::ack(tx, &user, &id, &b)).await?))
}

// ---------------------------------------------------------------- the public side

/// What a sender is told when its delivery was taken, and equally when the address is nobody's: an address cannot
/// be told from a guess by posting to it.
fn accepted() -> Response {
    StatusCode::OK.into_response()
}

fn full() -> Response {
    let body = json!({"error": {
        "code": "webhook_inbox_full",
        "message": "This inbox is full. Try again later.",
        "detail": {"retryAfterSec": svc::FULL_RETRY_AFTER_SECS},
    }});
    let mut res = (StatusCode::SERVICE_UNAVAILABLE, Json(body)).into_response();
    res.headers_mut().insert(header::RETRY_AFTER, HeaderValue::from(svc::FULL_RETRY_AFTER_SECS));
    res
}

/// The body, up to [`svc::MAX_BODY_BYTES`], or the refusal to send. With `keep` off it is counted and discarded, so
/// an address that is nobody's is refused an oversized body exactly as a real one is.
async fn read_body(body: Body, keep: bool) -> Result<Vec<u8>, Box<Response>> {
    let read = async {
        let mut stream = body.into_data_stream();
        let (mut out, mut seen) = (Vec::new(), 0usize);
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| Box::new(ApiError(MiniError::invalid("The request body could not be read.")).into_response()))?;
            seen += chunk.len();
            if seen > svc::MAX_BODY_BYTES {
                let message = format!("A webhook body can be at most {} bytes.", svc::MAX_BODY_BYTES);
                return Err(too_large_response(message, Some(json!({"code": "body_too_large", "maxBytes": svc::MAX_BODY_BYTES}))).into());
            }
            if keep {
                out.extend_from_slice(&chunk);
            }
        }
        Ok(out)
    };
    match tokio::time::timeout(BODY_TIMEOUT, read).await {
        Ok(r) => r,
        Err(_) => Err((StatusCode::REQUEST_TIMEOUT, Json(json!({"error": {"code": "timeout", "message": "The request body took too long to arrive."}}))).into_response().into()),
    }
}

/// `POST /hooks/{key}`: one delivery, from anyone. Stored as sent; never parsed, never logged.
async fn receive(State(s): State<PortalState>, Path(key): Path<String>, headers: HeaderMap, body: Body) -> Response {
    let found = match s.store.read(move |tx| svc::by_key(tx, &key)).await {
        Ok(found) => found,
        Err(e) => return ApiError(e).into_response(),
    };
    let Some(inbox) = found else {
        return match read_body(body, false).await {
            Ok(_) => accepted(),
            Err(refused) => *refused,
        };
    };
    // Before the body is read: a flood costs a lookup each, not a buffer each.
    if let Err(limited) = s.inner.limiter.check(Class::WebhookInbox, &inbox.id) {
        return limited.into_response();
    }
    let bytes = match read_body(body, true).await {
        Ok(bytes) => bytes,
        Err(refused) => return *refused,
    };
    let kept = svc::stored_headers(|name| headers.get(name).and_then(|v| v.to_str().ok()));
    let hub = &s.inner.webhook_inbox;
    let (id, limits) = (inbox.id.clone(), hub.limits());
    match s.store.write(move |tx| svc::receive(tx, &id, &kept, &bytes, &limits, now_ms())).await {
        Ok(Received::Stored(_)) => {
            hub.wake(&inbox.id);
            accepted()
        }
        // deleted a moment ago: the same as an address that is nobody's
        Ok(Received::Gone) => accepted(),
        Ok(Received::Full) => full(),
        Err(e) => ApiError(e).into_response(),
    }
}

/// `GET /hooks/{key}?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…`: the handshake a Meta-style platform
/// makes when the address is registered. The challenge is echoed as plain text to the owner's verify token; every
/// other request, to a real address or not, gets the same `403`.
async fn verify(State(s): State<PortalState>, Path(key): Path<String>, RawQuery(query): RawQuery) -> Response {
    let refused = || ApiError(MiniError::forbidden("Verification failed.")).into_response();
    let (mut mode, mut token, mut challenge) = (None, None, None);
    for (name, value) in url::form_urlencoded::parse(query.as_deref().unwrap_or_default().as_bytes()) {
        match name.as_ref() {
            "hub.mode" => mode = Some(value),
            "hub.verify_token" => token = Some(value),
            "hub.challenge" => challenge = Some(value),
            _ => {}
        }
    }
    let (Some(mode), Some(token), Some(challenge)) = (mode, token, challenge) else {
        return refused();
    };
    let found = match s.store.read(move |tx| svc::by_key(tx, &key)).await {
        Ok(found) => found,
        Err(e) => return ApiError(e).into_response(),
    };
    let Some(inbox) = found else {
        return refused();
    };
    // The same budget as deliveries: guesses at the verify token are counted before they are checked.
    if let Err(limited) = s.inner.limiter.check(Class::WebhookInbox, &inbox.id) {
        return limited.into_response();
    }
    if mode != "subscribe" || challenge.len() > svc::MAX_CHALLENGE_BYTES || !svc::verifies(&inbox, &token) {
        return refused();
    }
    // Plain text that no browser may read as a page: the challenge is the caller's own words.
    let plain = [
        (header::CONTENT_TYPE, HeaderValue::from_static("text/plain; charset=utf-8")),
        (header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
        (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
    ];
    (plain, challenge.into_owned()).into_response()
}
