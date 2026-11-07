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

pub fn forbidden(msg: impl Into<String>) -> ApiError {
    err(ErrorCode::Forbidden, msg)
}
