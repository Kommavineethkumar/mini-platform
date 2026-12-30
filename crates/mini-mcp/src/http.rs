//! Streamable HTTP transport at `/mcp` (JSON responses; no server-initiated SSE stream in v1).

use crate::{McpServer, SUPPORTED_VERSIONS};
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::Router;
use mini_contract::{ActionGateway, Actor};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Maps a bearer token to an actor (`Arc<dyn Fn(&str) -> Option<Actor> + Send + Sync>`).
pub type AuthFn = Arc<dyn Fn(&str) -> Option<Actor> + Send + Sync>;

const SESSION_HEADER: &str = "mcp-session-id";
const VERSION_HEADER: &str = "mcp-protocol-version";
const SESSION_IDLE: Duration = Duration::from_secs(24 * 3600);
const MAX_SESSIONS: usize = 1000;
/// The largest message: an action's input may take 8 MB (`ACTION_BODY_LIMIT` in mini-host), plus the words around it.
const MAX_MESSAGE: usize = 9 * 1024 * 1024;

struct Session {
    actor: Actor,
    last_seen: Instant,
}

struct HttpState {
    server: Arc<McpServer>,
    auth: AuthFn,
    sessions: Mutex<HashMap<String, Session>>,
}

/// Router serving MCP at `/mcp`. `auth` maps a bearer token to the actor (normally an external agent);
/// `None` → 401. Merge it into the host's router.
pub fn http_router(gateway: Arc<dyn ActionGateway>, auth: AuthFn) -> Router {
    http_router_with(Arc::new(McpServer::new(gateway)), auth)
}

/// Like [`http_router`] with a configured server (e.g. with a request waiter).
pub fn http_router_with(server: Arc<McpServer>, auth: AuthFn) -> Router {
    let state = Arc::new(HttpState { server, auth, sessions: Mutex::new(HashMap::new()) });
    Router::new().route("/mcp", post(post_mcp).get(get_mcp).delete(delete_mcp)).layer(DefaultBodyLimit::max(MAX_MESSAGE)).with_state(state)
}

fn json_response(status: StatusCode, body: Value) -> Response {
    (status, [(header::CONTENT_TYPE, HeaderValue::from_static("application/json"))], body.to_string()).into_response()
}

fn rpc_failure(status: StatusCode, code: i64, message: &str) -> Response {
    json_response(status, json!({ "jsonrpc": "2.0", "id": null, "error": { "code": code, "message": message } }))
}

/// Only loopback pages may call (DNS-rebinding protection). Non-browser clients send no Origin.
fn origin_ok(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN) else { return true };
    let Ok(origin) = origin.to_str() else { return false };
    let rest = match origin.split_once("://") {
        Some((scheme, rest)) if scheme == "http" || scheme == "https" => rest,
        _ => return false,
    };
    let host = if let Some(stripped) = rest.strip_prefix('[') {
        stripped.split(']').next().unwrap_or("")
    } else {
        rest.split(':').next().unwrap_or("")
    };
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let v = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = v.split_once(' ')?;
    if scheme.eq_ignore_ascii_case("bearer") && !token.trim().is_empty() {
        Some(token.trim())
    } else {
        None
    }
}

#[allow(clippy::result_large_err)]
fn authenticate(state: &HttpState, headers: &HeaderMap) -> Result<Actor, Response> {
    if !origin_ok(headers) {
        return Err(rpc_failure(StatusCode::FORBIDDEN, -32001, "Origin not allowed"));
    }
    let actor = bearer(headers).and_then(|t| (state.auth)(t));
    actor.ok_or_else(|| {
        let mut r = rpc_failure(StatusCode::UNAUTHORIZED, -32001, "Unauthorized: connect this agent to Mini to get a token");
        r.headers_mut().insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer realm=\"mini\""));
        r
    })
}

fn is_initialize(body: &Value) -> bool {
    let one = |v: &Value| v.get("method").and_then(Value::as_str) == Some("initialize");
    match body {
        Value::Array(items) => items.iter().any(one),
        other => one(other),
    }
}

async fn post_mcp(State(state): State<Arc<HttpState>>, headers: HeaderMap, body: Bytes) -> Response {
    let actor = match authenticate(&state, &headers) {
        Ok(a) => a,
        Err(r) => return r,
    };
    if let Some(v) = headers.get(VERSION_HEADER).and_then(|v| v.to_str().ok()) {
        if !SUPPORTED_VERSIONS.contains(&v) {
            return rpc_failure(StatusCode::BAD_REQUEST, crate::INVALID_REQUEST, "Unsupported MCP-Protocol-Version");
        }
    }
    let parsed: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => return rpc_failure(StatusCode::BAD_REQUEST, crate::PARSE_ERROR, &format!("Parse error: {e}")),
    };

    let mut new_session = None;
    let session_id = if is_initialize(&parsed) {
        let id = mini_contract::new_id("mcp");
        if let Ok(mut s) = state.sessions.lock() {
            s.retain(|_, v| v.last_seen.elapsed() < SESSION_IDLE);
            if s.len() >= MAX_SESSIONS {
                if let Some(oldest) = s.iter().min_by_key(|(_, v)| v.last_seen).map(|(k, _)| k.clone()) {
                    s.remove(&oldest);
                }
            }
            s.insert(id.clone(), Session { actor: actor.clone(), last_seen: Instant::now() });
        }
        new_session = Some(id.clone());
        Some(id)
    } else if let Some(sid) = headers.get(SESSION_HEADER).and_then(|v| v.to_str().ok()) {
        let mut sessions = match state.sessions.lock() {
            Ok(s) => s,
            Err(_) => return rpc_failure(StatusCode::INTERNAL_SERVER_ERROR, crate::INTERNAL_ERROR, "session store unavailable"),
        };
        match sessions.get_mut(sid) {
            // A session belongs to the agent that opened it.
            Some(s) if s.actor == actor => {
                s.last_seen = Instant::now();
                Some(sid.to_string())
            }
            _ => return rpc_failure(StatusCode::NOT_FOUND, -32001, "Session not found; initialize again"),
        }
    } else {
        // Sessionless clients are accepted (each request stands alone).
        None
    };

    let reply = state.server.handle_value(&actor, session_id.as_deref(), parsed).await;
    let mut resp = match reply {
        Some(v) => json_response(StatusCode::OK, v),
        None => StatusCode::ACCEPTED.into_response(),
    };
    if let Some(id) = new_session {
        if let Ok(v) = HeaderValue::from_str(&id) {
            resp.headers_mut().insert(SESSION_HEADER, v);
        }
    }
    resp
}

async fn get_mcp(State(state): State<Arc<HttpState>>, headers: HeaderMap) -> Response {
    if let Err(r) = authenticate(&state, &headers) {
        return r;
    }
    // No server-initiated SSE stream in v1.
    let mut r = StatusCode::METHOD_NOT_ALLOWED.into_response();
    r.headers_mut().insert(header::ALLOW, HeaderValue::from_static("POST, DELETE"));
    r
}

async fn delete_mcp(State(state): State<Arc<HttpState>>, headers: HeaderMap) -> Response {
    let actor = match authenticate(&state, &headers) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Some(sid) = headers.get(SESSION_HEADER).and_then(|v| v.to_str().ok()) else {
        return rpc_failure(StatusCode::BAD_REQUEST, crate::INVALID_REQUEST, "Missing Mcp-Session-Id");
    };
    let mut sessions = match state.sessions.lock() {
        Ok(s) => s,
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    match sessions.get(sid) {
        Some(s) if s.actor == actor => {
            sessions.remove(sid);
            StatusCode::NO_CONTENT.into_response()
        }
        _ => rpc_failure(StatusCode::NOT_FOUND, -32001, "Session not found"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins() {
        let mut h = HeaderMap::new();
        assert!(origin_ok(&h));
        for (o, ok) in [
            ("http://localhost:6274", true),
            ("http://127.0.0.1", true),
            ("http://[::1]:3000", true),
            ("https://evil.example", false),
            ("http://localhost.evil.example", false),
            ("null", false),
        ] {
            h.insert(header::ORIGIN, HeaderValue::from_static(o));
            assert_eq!(origin_ok(&h), ok, "{o}");
        }
    }
}
