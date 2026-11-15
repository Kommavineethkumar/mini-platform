//! Serve the exact host router behind a session boundary. Streaming and upgrades stay native Axum.
use crate::state::S;
use axum::{
    body::to_bytes,
    extract::{Request, State},
    http::{header, HeaderValue, Method, StatusCode},
    middleware::Next,
    response::{Html, IntoResponse, Response},
    Json,
};
use mini_store::TokenKind;
use serde_json::json;

pub async fn guard(State(state): State<S>, mut req: Request, next: Next) -> Response {
    let Some(origin) = state.relay.public_url().await else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    if origin.strip_prefix("https://") != Some(host) {
        return (
            StatusCode::FORBIDDEN,
            "Relay Host header does not match its public hostname.",
        )
            .into_response();
    }
    let mut asset_prefix = None;
    if let Some(rest) = req.uri().path().strip_prefix("/_relay/assets/") {
        let Some((grant, path)) = rest.split_once('/') else {
            return StatusCode::NOT_FOUND.into_response();
        };
        let path = format!("/{path}");
        if !matches!(*req.method(), Method::GET | Method::HEAD)
            || !state
                .relay
                .sessions
                .lock()
                .unwrap()
                .asset_allowed(&state, grant, &path)
        {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        asset_prefix = Some(format!("/_relay/assets/{grant}"));
        let rewritten = format!(
            "{path}{}",
            req.uri()
                .query()
                .map(|q| format!("?{q}"))
                .unwrap_or_default()
        );
        *req.uri_mut() = match rewritten.parse() {
            Ok(uri) => uri,
            Err(_) => return StatusCode::BAD_REQUEST.into_response(),
        };
    }
    let path = req.uri().path().to_string();
    let method = req.method().clone();
    let browser_origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok());
    // A sandboxed app's CORS preflight has no bearer; it grants no resource access.
    if method == Method::OPTIONS && browser_origin == Some("null") && path.starts_with("/api/v1/") {
        return next.run(req).await;
    }
    let websocket = req
        .headers()
        .get(header::UPGRADE)
        .is_some_and(|h| h.as_bytes().eq_ignore_ascii_case(b"websocket"));
    let query_token = websocket
        .then(|| {
            axum::extract::Query::<std::collections::HashMap<String, String>>::try_from_uri(
                req.uri(),
            )
            .ok()
        })
        .flatten()
        .and_then(|q| q.0.get("token").cloned());
    let bearer = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| {
            v.strip_prefix("Bearer ")
                .or_else(|| v.strip_prefix("bearer "))
        });
    let caller = bearer
        .or(query_token.as_deref())
        .and_then(|t| crate::auth::resolve(&state, t).ok());
    // Sandboxed apps have an opaque origin. Their own bearer tokens retain all normal capability checks.
    let app_origin = browser_origin == Some("null")
        && caller
            .as_ref()
            .is_some_and(|c| matches!(c.kind, TokenKind::App | TokenKind::AgentRun));
    let static_read = matches!(method, Method::GET | Method::HEAD)
        && !path.starts_with("/api/")
        && path != "/mcp";
    if browser_origin.is_some_and(|o| o != origin && !(o == "null" && static_read)) && !app_origin {
        return StatusCode::FORBIDDEN.into_response();
    }
    if path.starts_with("/api/v1/relay") {
        return StatusCode::FORBIDDEN.into_response();
    }
    if path == "/_relay/session" {
        if method != Method::POST {
            return StatusCode::METHOD_NOT_ALLOWED.into_response();
        }
        let user_agent = req.headers().get(header::USER_AGENT).and_then(|v| v.to_str().ok()).map(String::from);
        let bytes = match to_bytes(req.into_body(), 4096).await {
            Ok(b) => b,
            Err(_) => return StatusCode::PAYLOAD_TOO_LARGE.into_response(),
        };
        let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap_or_default();
        let token = value
            .get("token")
            .and_then(|t| t.as_str())
            .unwrap_or_default();
        let device_name = value.get("deviceName").and_then(|v| v.as_str());
        let session = state.relay.sessions.lock().unwrap().exchange(&state, token, device_name, user_agent.as_deref());
        return match session {
            Ok(s) => {
                let mut response = Json(json!({"token":s.token,"expiresAt":s.metadata.expires_at,"session":s.metadata,"api":"/api/v1","events":"/api/v1/events"})).into_response();
                response.headers_mut().insert(header::SET_COOKIE, HeaderValue::from_str(&format!("__Host-mini-relay={}; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=43200",s.token)).unwrap());
                private(response)
            }
            Err(_) => (
                StatusCode::UNAUTHORIZED,
                Json(json!({"error":{"message":"Pairing code expired or already used."}})),
            )
                .into_response(),
        };
    }
    let cookie = req
        .headers()
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| {
            v.split(';')
                .find_map(|p| p.trim().strip_prefix("__Host-mini-relay="))
        });
    let session = cookie.and_then(|t| state.relay.sessions.lock().unwrap().get(&state, t));
    if path == "/api/v1/dev/shell-token" {
        return match session {
            Some(s) if browser_origin.is_none() || browser_origin == Some(origin.as_str()) => {
                private(Json(json!({"token":s.token,"hostUrl":origin})).into_response())
            }
            _ => StatusCode::UNAUTHORIZED.into_response(),
        };
    }
    if asset_prefix.is_none() && method == Method::GET && path.starts_with("/apps/") {
        if let Some(session) = &session {
            let components: Vec<_> = path.splitn(5, '/').collect();
            if components.len() == 5 {
                let package = format!("/apps/{}/{}/", components[2], components[3]);
                let grant = state
                    .relay
                    .sessions
                    .lock()
                    .unwrap()
                    .asset_grant(session, &package);
                if let Some(grant) = grant {
                    let location = format!("/_relay/assets/{grant}{}", req.uri());
                    return private(axum::response::Redirect::temporary(&location).into_response());
                }
            }
        }
    }
    if session.is_none() && caller.is_none() && asset_prefix.is_none() {
        return if method == Method::GET && path == "/" {
            private(Html(PAIR_PAGE).into_response())
        } else {
            StatusCode::UNAUTHORIZED.into_response()
        };
    }
    if let Some(caller) = &caller {
        if caller.read_only && (path.starts_with("/api/") || path == "/mcp")
            && !crate::auth::read_only_route_allowed(&method, &path)
        {
            return (StatusCode::FORBIDDEN, "This remote session is read-only.").into_response();
        }
        if let Some(id) = &caller.relay_session {
            state.relay.sessions.lock().unwrap().touch(id);
        }
    }
    // Cookies authorize resources and bootstrap only; API authorization remains the host's bearer check.
    let mut response = next.run(req).await;
    if let Some(csp) = response
        .headers()
        .get(header::CONTENT_SECURITY_POLICY)
        .and_then(|v| v.to_str().ok())
    {
        let remote_ws = origin.replacen("https://", "wss://", 1);
        let mut csp = csp
            .replace(&format!("http://127.0.0.1:{}", state.port()), &origin)
            .replace(&format!("http://localhost:{}", state.port()), &origin)
            .replace(&format!("ws://127.0.0.1:{}", state.port()), &remote_ws)
            .replace(&format!("ws://localhost:{}", state.port()), &remote_ws);
        if let Some(prefix) = &asset_prefix {
            csp = csp.replace(
                &format!("{origin}/apps/"),
                &format!("{origin}{prefix}/apps/"),
            );
        }
        if let Ok(value) = HeaderValue::from_str(&csp) {
            response
                .headers_mut()
                .insert(header::CONTENT_SECURITY_POLICY, value);
        }
    }
    private(response)
}

fn private(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

const PAIR_PAGE: &str = r#"<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect to Mini</title><style>body{font:16px system-ui;max-width:420px;margin:15vh auto;padding:24px;color:#20242b}input,button{font:inherit;padding:12px;box-sizing:border-box;width:100%;margin-top:12px}p{line-height:1.6}</style><h1>Connect to Mini</h1><p>Generate a pairing link in Mini Relay on your computer. Pairing gives this device access to your Mini account for 12 hours.</p><form><label for="code">Pairing code</label><input id="code" autocomplete="off" required><button>Connect</button></form><p id="status" role="status"></p><script>const field=document.querySelector('input'),status=document.querySelector('#status');const pair=new URLSearchParams(location.hash.slice(1)).get('pair');history.replaceState(null,'','/');async function connect(){status.textContent='Connecting…';try{const r=await fetch('/_relay/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:field.value})});if(!r.ok)throw new Error('Code expired or already used. Generate a new pairing link.');location.replace('/')}catch(e){status.textContent=e.message}}document.querySelector('form').onsubmit=e=>{e.preventDefault();connect()};if(pair){field.value=pair;connect()}</script></html>"#;
