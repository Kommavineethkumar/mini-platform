//! Token authentication and actor resolution.

use crate::error::{forbidden, unauthenticated, ApiError};
use crate::state::{hash_token, S};
use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use mini_contract::Actor;
use mini_store::TokenKind;
use std::net::SocketAddr;

#[derive(Debug, Clone)]
pub struct Caller {
    pub actor: Actor,
    pub kind: TokenKind,
    /// App identity of app and agent-run tokens.
    pub app_id: Option<String>,
    pub token_hash: String,
}

impl Caller {
    pub fn is_shell(&self) -> bool {
        self.kind == TokenKind::Shell
    }
    pub fn is_user(&self) -> bool {
        matches!(self.kind, TokenKind::Shell | TokenKind::Cli) && self.actor == Actor::User
    }
    /// S only.
    pub fn need_shell(&self) -> Result<(), ApiError> {
        if self.is_shell() {
            Ok(())
        } else {
            Err(forbidden("Only the Mini shell can do this."))
        }
    }
    /// S or C (as the person).
    pub fn need_sc(&self) -> Result<(), ApiError> {
        if self.is_user() {
            Ok(())
        } else {
            Err(forbidden("Only the Mini shell or CLI can do this."))
        }
    }
    /// S, C or X.
    pub fn need_scx(&self) -> Result<(), ApiError> {
        if matches!(self.kind, TokenKind::Shell | TokenKind::Cli | TokenKind::External) {
            Ok(())
        } else {
            Err(forbidden("Apps cannot do this."))
        }
    }
}

fn token_from_parts(parts: &Parts) -> Option<String> {
    if let Some(h) = parts.headers.get(axum::http::header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(t) = h.strip_prefix("Bearer ").or_else(|| h.strip_prefix("bearer ")) {
            return Some(t.trim().to_string());
        }
    }
    // WebSockets cannot set headers from browsers: accept `?token=` on upgrade requests only.
    let is_ws = parts
        .headers
        .get(axum::http::header::UPGRADE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false);
    if is_ws {
        if let Some(q) = parts.uri.query() {
            for pair in q.split('&') {
                if let Some(v) = pair.strip_prefix("token=") {
                    return Some(percent_decode(v));
                }
            }
        }
    }
    None
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|x| u8::from_str_radix(x, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn resolve(state: &S, token: &str) -> Result<Caller, ApiError> {
    let hash = hash_token(token);
    let row = state.store.token_lookup(&hash).map_err(ApiError)?.ok_or_else(unauthenticated)?;
    let actor = match row.kind {
        TokenKind::Shell | TokenKind::Cli => Actor::User,
        TokenKind::App => Actor::App { app_id: row.app_id.clone().ok_or_else(unauthenticated)? },
        TokenKind::AgentRun => Actor::Agent {
            run_id: row.meta.get("runId").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
            app_id: row.app_id.clone().ok_or_else(unauthenticated)?,
        },
        TokenKind::External => {
            let agent_id = row.agent_id.clone().ok_or_else(unauthenticated)?;
            let agent = state.store.agent_get(&agent_id).map_err(ApiError)?.ok_or_else(unauthenticated)?;
            if agent.status != "active" {
                return Err(unauthenticated());
            }
            let _ = state.store.agent_touch(&agent_id);
            Actor::External { agent_id, name: agent.name }
        }
    };
    Ok(Caller { actor, kind: row.kind, app_id: row.app_id, token_hash: hash })
}

impl FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let token = token_from_parts(parts).ok_or_else(unauthenticated)?;
        let mut caller = resolve(state, &token)?;
        // `mini call --as-agent`: the CLI token may act as an external agent named in the header.
        if caller.kind == TokenKind::Cli {
            if let Some(name) = parts.headers.get("x-mini-as-agent").and_then(|v| v.to_str().ok()) {
                let name = name.trim();
                if !name.is_empty() {
                    caller.actor = Actor::External { agent_id: "cli".into(), name: name.chars().take(60).collect() };
                }
            }
        }
        Ok(caller)
    }
}

/// Rejects requests that are not from loopback or whose `Host` is not a loopback name (DNS rebinding).
pub fn require_loopback(parts_addr: Option<SocketAddr>, host_header: Option<&str>) -> Result<(), ApiError> {
    if let Some(a) = parts_addr {
        if !a.ip().is_loopback() {
            return Err(forbidden("Only local clients can do this."));
        }
    }
    if let Some(h) = host_header {
        let name = h.rsplit_once(':').map(|(n, _)| n).unwrap_or(h);
        if !matches!(name, "127.0.0.1" | "localhost" | "[::1]") {
            return Err(forbidden("Only local clients can do this."));
        }
    }
    Ok(())
}

/// Extractor for loopback-only, unauthenticated endpoints.
pub struct Loopback;

impl FromRequestParts<S> for Loopback {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let addr = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0);
        let host = parts.headers.get(axum::http::header::HOST).and_then(|v| v.to_str().ok());
        require_loopback(addr, host)?;
        Ok(Loopback)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn decode() {
        assert_eq!(super::percent_decode("ab%5Fc"), "ab_c");
        assert_eq!(super::percent_decode("abc%"), "abc%");
    }
}
