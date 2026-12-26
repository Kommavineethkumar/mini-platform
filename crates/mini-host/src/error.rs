//! HTTP mapping of `MiniError` (CONTRACT.md § 8).

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use mini_contract::{ErrorCode, MiniError};

#[derive(Debug)]
pub struct ApiError(pub MiniError);

pub type ApiResult<T> = Result<T, ApiError>;

impl From<MiniError> for ApiError {
    fn from(e: MiniError) -> Self {
        ApiError(e)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = StatusCode::from_u16(self.0.code.http_status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        if matches!(self.0.code, ErrorCode::Internal) {
            tracing::warn!(message = %self.0.message, "internal error");
        }
        (status, axum::Json(self.0.to_body())).into_response()
    }
}

pub fn err(code: ErrorCode, msg: impl Into<String>) -> ApiError {
    ApiError(MiniError::new(code, msg))
}

pub fn unauthenticated() -> ApiError {
    err(ErrorCode::Unauthenticated, "Sign-in token missing or no longer valid.")
}

/// `detail.reason` of a request refused for its own token before anything else was looked at (auth.rs, the `Caller` extractor).
pub const TOKEN_REFUSED: &str = "token_refused";

/// Marks a refusal of the request's own token as made before any of its work began. Only that extractor calls it: a caller that
/// gets a new token may then send the same request again, a write included. Any other `unauthenticated` (a portal's, a token that
/// ended half way) stays without the mark. It does not say whether the token was missing, wrong, revoked or too old.
pub fn token_refused(e: ApiError) -> ApiError {
    match e.0.code {
        ErrorCode::Unauthenticated => ApiError(e.0.with_detail(serde_json::json!({ "reason": TOKEN_REFUSED }))),
        _ => e,
    }
}

pub fn forbidden(msg: impl Into<String>) -> ApiError {
    err(ErrorCode::Forbidden, msg)
}
