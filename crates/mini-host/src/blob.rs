//! Bounded binary reads from `host.fs` with browser byte-range semantics.

use crate::auth::Caller;
use crate::caps;
use crate::dispatch;
use crate::env;
use crate::error::{err, forbidden, ApiResult};
use crate::state::S;
use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::Response;
use mini_contract::{CapOutput, Context, ErrorCode};
use mini_store::TokenKind;
use serde_json::{json, Value};
use std::collections::HashMap;

/// Guess a MIME type from a file name or path, defaulting to binary data.
pub fn mime_for(path: &str) -> String {
    mime_guess::from_path(path)
        .first_or_octet_stream()
        .essence_str()
        .to_string()
}

/// `GET`/`HEAD /api/v1/fs/blob?path=…`; response bodies are limited to `host.fs`'s 10 MiB read cap.
pub async fn get(
    State(s): State<S>,
    c: Caller,
    Query(q): Query<HashMap<String, String>>,
    headers: HeaderMap,
    method: Method,
) -> ApiResult<Response> {
    let path = q
        .get("path")
        .filter(|p| !p.is_empty())
        .ok_or_else(|| err(ErrorCode::InvalidInput, "path is required."))?;
    let ctx = dispatch::effective_context(&s, &c.actor, None)?;
    crate::surfaces::check_call(&s, &c, "host.fs", "read", &json!({ "path": path }))?;
    read_cap(
        &s,
        &c,
        &ctx,
        "read",
        json!({ "path": path, "offset": 0, "length": 0, "encoding": "base64" }),
    )
    .await?;
    let stat = read_cap(&s, &c, &ctx, "stat", json!({ "path": path })).await?;
    if stat.get("kind").and_then(Value::as_str) != Some("file") {
        return Err(err(ErrorCode::InvalidInput, "that path is not a file"));
    }
    let total = stat
        .get("size")
        .and_then(Value::as_u64)
        .ok_or_else(|| err(ErrorCode::InvalidInput, "that path is not a file"))?;
    let etag = format!(
        "\"{:x}-{:x}\"",
        total,
        stat.get("mtime")
            .and_then(Value::as_u64)
            .unwrap_or_default()
    );
    if headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == etag || t.trim() == "*"))
    {
        return Ok(Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(header::ETAG, &etag)
            .header(header::CACHE_CONTROL, "private, no-cache")
            .body(Body::empty())
            .unwrap());
    }
    let mut range_values = headers.get_all(header::RANGE).iter();
    let range = match (range_values.next(), range_values.next()) {
        (None, _) => None,
        (Some(value), None) => Some(value.to_str().ok()),
        (Some(_), Some(_)) => Some(None),
    };
    let (status, offset, length, content_range) = match range {
        None if total > mini_caps::fs::MAX_READ => {
            let length = mini_caps::fs::MAX_READ;
            (
                StatusCode::PARTIAL_CONTENT,
                0,
                length,
                Some(format!("bytes 0-{}/{total}", length - 1)),
            )
        }
        None => (StatusCode::OK, 0, total, None),
        Some(Some(range)) => match parse_byte_range(range, total) {
            Some((start, end)) => {
                let end = end
                    .min(total - 1)
                    .min(start.saturating_add(mini_caps::fs::MAX_READ - 1));
                let length = end - start + 1;
                (
                    StatusCode::PARTIAL_CONTENT,
                    start,
                    length,
                    Some(format!("bytes {start}-{end}/{total}")),
                )
            }
            None => {
                return Ok(range_not_satisfiable(total, &etag));
            }
        },
        Some(None) => return Ok(range_not_satisfiable(total, &etag)),
    };
    let mime = mime_guess::from_path(path)
        .first_or_octet_stream()
        .as_ref()
        .to_string();
    let mut response = Response::builder()
        .status(status)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, mime)
        .header(header::ETAG, etag);
    if let Some(range) = content_range {
        response = response.header(header::CONTENT_RANGE, range);
    }
    if method == Method::HEAD || length == 0 {
        response = response.header(header::CONTENT_LENGTH, length.to_string());
        return Ok(response.body(Body::empty()).unwrap());
    }

    let data = read_cap(
        &s,
        &c,
        &ctx,
        "read",
        json!({ "path": path, "offset": offset, "length": length, "encoding": "base64" }),
    )
    .await?;
    let encoded = data
        .get("data")
        .and_then(Value::as_str)
        .ok_or_else(|| err(ErrorCode::Internal, "host.fs returned invalid data."))?;
    let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, encoded)
        .map_err(|_| err(ErrorCode::Internal, "host.fs returned invalid data."))?;
    response = response.header(header::CONTENT_LENGTH, bytes.len().to_string());
    Ok(response.body(Body::from(bytes)).unwrap())
}

async fn read_cap(s: &S, c: &Caller, ctx: &Context, op: &str, args: Value) -> ApiResult<Value> {
    let output = if let Some(app_id) = &c.app_id {
        if !matches!(c.kind, TokenKind::App | TokenKind::AgentRun) {
            return Err(forbidden("Use an app token or the Mini shell token."));
        }
        caps::call(
            s,
            c.actor.clone(),
            app_id.clone(),
            Some(ctx.clone()),
            "host.fs",
            op,
            args,
        )
        .await?
    } else if c.is_shell() {
        let provider = s
            .caps
            .get("host.fs")
            .ok_or_else(|| err(ErrorCode::UnsupportedRole, "host.fs is unavailable."))?;
        provider
            .call(mini_contract::CapCall {
                actor: c.actor.clone(),
                app_id: None,
                context: ctx.clone(),
                op: op.into(),
                args,
                constraints: json!({ "roots": ["${workspace}"], "mode": "r" }),
                env: env::host_env(s),
            })
            .await?
    } else {
        return Err(forbidden("Use an app token or the Mini shell token."));
    };
    match output {
        CapOutput::Json(v) => Ok(v),
        CapOutput::Stream(_) => Err(err(
            ErrorCode::Internal,
            "host.fs returned an invalid response.",
        )),
    }
}

fn parse_byte_range(value: &str, total: u64) -> Option<(u64, u64)> {
    let range = value.strip_prefix("bytes=")?;
    let (start, end) = range.split_once('-')?;
    if start.is_empty() || end.is_empty() || end.contains(',') {
        return None;
    }
    let start = start.parse::<u64>().ok()?;
    let end = end.parse::<u64>().ok()?;
    (start <= end && start < total).then_some((start, end))
}

fn range_not_satisfiable(total: u64, etag: &str) -> Response {
    Response::builder()
        .status(StatusCode::RANGE_NOT_SATISFIABLE)
        .header(header::CONTENT_RANGE, format!("bytes */{total}"))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ETAG, etag)
        .body(Body::empty())
        .unwrap()
}
