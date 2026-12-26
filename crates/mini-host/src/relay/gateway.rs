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

/// Marks a request the gateway delivered to the host's router, under the tunnel's public name
/// (checked here). Only the gateway inserts it: nothing a client sends can.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Relayed {
    /// The request named an asset grant (`/_relay/assets/{grant}/...`) the gateway checked against
    /// a live Relay session: the session, not the page it came from, is its authority. Every
    /// response here asks for no `Referer`, so an app page's frames name no page.
    pub(crate) asset_grant: bool,
    /// A link's own session read a package file on its public path (see [`super::link::server::LinkRead`]): the
    /// session is its authority, as for an asset grant, with no grant minted and no redirect.
    pub(crate) link_read: bool,
}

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
        if !matches!(*req.method(), Method::GET | Method::HEAD) {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        let owner = state
            .relay
            .sessions
            .lock()
            .unwrap()
            .asset_open_owner(grant, &path);
        if !owner.is_some_and(|hash| crate::auth::is_token_live_fast(&state, &hash)) {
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
    // This computer's own environments: managed here only, never by a remote session or a link stream.
    if path == "/api/v1/environments" || path.starts_with("/api/v1/environments/") {
        return StatusCode::FORBIDDEN.into_response();
    }
    // Which accounts-server account opens this Mini is changed at the machine only: the account's email and
    // password sign a browser in, so a remote session that could connect or disconnect one could swap the
    // owner's account for its own. Reading and refreshing stay open, and so does connecting the very first
    // account, which is setup from a paired browser and replaces nobody's.
    if (path == "/api/v1/accounts" || path.starts_with("/api/v1/accounts/"))
        && !matches!(method, Method::GET | Method::HEAD)
        && !account_change_allowed(&state, &method, &path)
    {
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
        let device = value.get("device").and_then(|v| v.as_str()).filter(|d| !d.is_empty());
        let result = {
            let mut sessions = state.relay.sessions.lock().unwrap();
            match device {
                // A remembered device reconnects without a code; a code never carries a device secret.
                Some(secret) if token.is_empty() => sessions.exchange_device(&state, secret).map(|s| (s, None)),
                _ => sessions.exchange_remembering(&state, token, device_name, user_agent.as_deref()),
            }
        };
        return match result {
            Ok((s, issued)) => session_granted(s, issued),
            Err(error) => exchange_refused(error),
        };
    }
    if path == "/_relay/login" {
        return sign_in_answer(&state, req).await;
    }
    let link_read = asset_prefix.is_none()
        && matches!(method, Method::GET | Method::HEAD)
        && crate::grants::Package::of_path(&path).is_some()
        && req.extensions().get::<super::link::server::LinkRead>().is_some();
    let needs_cookie_session = path == "/api/v1/dev/shell-token"
        || (asset_prefix.is_none() && path.starts_with("/apps/") && !link_read)
        || (caller.is_none() && asset_prefix.is_none());
    let session = if needs_cookie_session {
        let cookie = req
            .headers()
            .get(header::COOKIE)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| {
                v.split(';')
                    .find_map(|p| p.trim().strip_prefix("__Host-mini-relay="))
            });
        cookie
            .and_then(|t| state.relay.sessions.lock().unwrap().lookup_unverified(t))
            .and_then(|(hash, s)| crate::auth::is_token_live_fast(&state, &hash).then_some(s))
    } else {
        None
    };
    if path == "/api/v1/dev/shell-token" {
        return match session {
            Some(s) if browser_origin.is_none() || browser_origin == Some(origin.as_str()) => {
                private(Json(json!({"token":s.token,"hostUrl":origin})).into_response())
            }
            _ => StatusCode::UNAUTHORIZED.into_response(),
        };
    }
    if asset_prefix.is_none() && path.starts_with("/apps/") && !link_read {
        return app_file_answer(&state, &req, session.as_ref());
    }
    // Public, user-data-free shared kit stylesheet & fonts: serve directly with full HTTP caching even when signed in.
    if matches!(method, Method::GET | Method::HEAD) && path.starts_with("/shared/v1/") {
        if let Some(asset) = crate::assets::shared_asset_at(&path, req.uri().query(), req.headers()) {
            return asset;
        }
    }
    if session.is_none() && caller.is_none() && asset_prefix.is_none() {
        // The pairing page's own typeface. Public, immutable, and the only other thing served before pairing.
        if method == Method::GET {
            if let Some(font) = font_for(&path) {
                return ([(header::CONTENT_TYPE, "font/woff2"), (header::CACHE_CONTROL, "public, max-age=31536000, immutable")], font).into_response();
            }
        }
        return if method == Method::GET && path == "/" {
            unframeable(private(Html(PAIR_PAGE.replace("__PAGE__", super::registry::PAGE).replace("__SIGNIN__", sign_in_state(&state)).replace("__COMPUTER__", &sysinfo::System::host_name().unwrap_or_else(|_| "Your Mini computer".into()).replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;"))).into_response()))
        } else {
            StatusCode::UNAUTHORIZED.into_response()
        };
    }
    if let Some(caller) = caller {
        if caller.read_only && (path.starts_with("/api/") || path == "/mcp")
            && !crate::auth::read_only_route_allowed(&method, &path)
        {
            return (StatusCode::FORBIDDEN, "This remote session is read-only.").into_response();
        }
        if let Some(id) = &caller.relay_session {
            state.relay.sessions.lock().unwrap().touch(id);
        }
        // Pass the already-verified Caller to inner Axum handlers so they do not re-authenticate.
        req.extensions_mut().insert(caller);
    }
    // Cookies authorize resources and bootstrap only; API authorization remains the host's bearer check.
    req.extensions_mut().insert(Relayed { asset_grant: asset_prefix.is_some(), link_read });
    let mut response = next.run(req).await;
    if let Some(csp) = response
        .headers()
        .get(header::CONTENT_SECURITY_POLICY)
        .and_then(|v| v.to_str().ok())
    {
        let has_local = csp.contains("127.0.0.1") || csp.contains("localhost");
        let needs_prefix = asset_prefix.is_some() && csp.contains("/apps/");
        if has_local || needs_prefix {
            let mut csp = if has_local {
                let remote_ws = origin.replacen("https://", "wss://", 1);
                let port = state.port();
                csp.replace(&format!("http://127.0.0.1:{port}"), &origin)
                    .replace(&format!("http://localhost:{port}"), &origin)
                    .replace(&format!("ws://127.0.0.1:{port}"), &remote_ws)
                    .replace(&format!("ws://localhost:{port}"), &remote_ws)
            } else {
                csp.to_owned()
            };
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
    }
    let static_asset = matches!(method, Method::GET | Method::HEAD)
        && (path.starts_with("/assets/")
            || asset_prefix.is_some()
            || path.starts_with("/licenses/")
            || (path.starts_with("/api/v1/apps/") && (path.ends_with("/icon") || is_icon_layer_path(&path)))
            || (path.starts_with("/api/v1/catalog/") && path.contains("/listing/")));
    finish(response, static_asset)
}

/// True for `/api/v1/apps/{id}/icon/{digits}`, the route of one icon layer.
fn is_icon_layer_path(path: &str) -> bool {
    path.strip_prefix("/api/v1/apps/")
        .and_then(|rest| rest.rsplit_once("/icon/"))
        .is_some_and(|(id, n)| !id.is_empty() && !id.contains('/') && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// The tunnel's whole answer to a request for an app file's public path (`/apps/...`): app files are
/// served through the tunnel only under a grant path (`/_relay/assets/{grant}/apps/...`). The rule is
/// the same whatever the request carries (the session cookie, a bearer, a `?token=`, or nothing) and
/// whatever its method: the one exception is a `GET` from the signed-in browser's own page (the shell
/// framing the app), which gets a fresh grant and a redirect to it. Everything else is refused with
/// the fixed answer, so a token never excuses the rule and nothing reaches the host's router.
///
/// The cookie is `SameSite=None`, so another site's `<script src>` carries it too; the grant URL would
/// then serve the app's files to that page, hence the own-page rule. A sandboxed app frame says
/// `cross-site` whatever `Referer` it sends, so it never gets one, not even for its own app's public
/// name: its files reach it only under the grant the shell's navigation got. A browser without fetch
/// metadata keeps the `Referer` rule.
fn app_file_answer(state: &S, req: &Request, session: Option<&super::sessions::Session>) -> Response {
    let refused = || (StatusCode::FORBIDDEN, crate::auth::NOT_OWN_PAGE).into_response();
    let Some(session) = session else { return refused() };
    let headers = req.headers();
    if req.method() != Method::GET
        || !crate::auth::says_own_page(headers)
        || crate::grants::asker(headers) == crate::grants::Asker::Foreign
    {
        return refused();
    }
    let Some(package) = crate::grants::Package::of_path(req.uri().path()) else { return refused() };
    let Some(grant) = state.relay.sessions.lock().unwrap().asset_grant_reusable(session, &package.prefix()) else {
        return refused();
    };
    let location = format!("/_relay/assets/{grant}{}", req.uri());
    private(axum::response::Redirect::temporary(&location).into_response())
}

fn finish(response: Response, static_asset: bool) -> Response {
    let cache = if static_asset && matches!(response.status(), StatusCode::OK | StatusCode::NOT_MODIFIED) {
        let html = response.headers().get(header::CONTENT_TYPE)
            .is_some_and(|v| v.as_bytes().starts_with(b"text/html"));
        response.headers().get(header::CACHE_CONTROL).and_then(|v| v.to_str().ok())
            .filter(|v| (!html || v.contains("immutable")) && v.contains("max-age=") && !v.contains("no-cache") && !v.contains("no-store"))
            .and_then(|v| {
                // Avoid emitting malformed "private, public, max-age=..." headers.
                let stripped = v.strip_prefix("public,").map(str::trim_start).unwrap_or(v);
                HeaderValue::from_str(&format!("private, {stripped}")).ok()
            })
    } else { None };
    let mut response = private(response);
    if let Some(cache) = cache { response.headers_mut().insert(header::CACHE_CONTROL, cache); }
    response
}

/// A non-read account request a remote session may still make: refreshing one account, or connecting
/// while none is connected. A store that cannot be read counts as having accounts.
fn account_change_allowed(state: &S, method: &Method, path: &str) -> bool {
    if *method != Method::POST {
        return false;
    }
    if path == "/api/v1/accounts" {
        return state.store.account_list().is_ok_and(|list| list.is_empty());
    }
    path.strip_prefix("/api/v1/accounts/")
        .and_then(|rest| rest.strip_suffix("/refresh"))
        .is_some_and(|id| !id.is_empty() && !id.contains('/'))
}

/// The pair and sign-in page holds a password field: no other site may frame it.
fn unframeable(mut response: Response) -> Response {
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("frame-ancestors 'none'"));
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    response
}

fn private(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    // No page here names the tunnel to another site, an app's page included: its frames load
    // their own files under the session's asset grant (`Relayed::asset_grant`), not by `Referer`.
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

/// The answer to a pairing code, a remembered device or a sign-in that opened a session: the session's token (also set
/// as the cookie) and, once, the secret of a device it asked to remember.
fn session_granted(s: super::sessions::Session, issued: Option<super::devices::Issued>) -> Response {
    let mut body = json!({"token":s.token,"expiresAt":s.metadata.expires_at,"session":s.metadata,"api":"/api/v1","events":"/api/v1/events"});
    if let Some(d) = issued {
        // Shown once, here, to the device that redeemed the code. Only its hash is kept.
        body["device"] = json!({"secret": d.secret, "expiresAt": d.expires_at});
    }
    let mut response = Json(body).into_response();
    response.headers_mut().insert(header::SET_COOKIE, HeaderValue::from_str(&format!("__Host-mini-relay={}; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=43200",s.token)).unwrap());
    private(response)
}

/// Why no session was opened. Only a credential that is no good is a 401: a client forgets its credential over that,
/// never over a full session table or a storage error.
fn exchange_refused(error: super::sessions::ExchangeError) -> Response {
    let status = match &error {
        super::sessions::ExchangeError::Denied(_) => StatusCode::UNAUTHORIZED,
        super::sessions::ExchangeError::Full => StatusCode::TOO_MANY_REQUESTS,
        super::sessions::ExchangeError::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
    };
    (status, Json(json!({"error":{"message":error.to_string()}}))).into_response()
}

fn login_refused(status: StatusCode, code: &str, message: &str) -> Response {
    private((status, Json(json!({"error":{"code":code,"message":message}}))).into_response())
}

/// `POST /_relay/login`: the connected account's email and password for a full session. The throttle, the readiness and
/// the accounts server's check are all in `login::sign_in`; this only maps its answer. Neither the email nor the password
/// is logged or echoed.
async fn sign_in_answer(state: &S, req: Request) -> Response {
    use super::login::{sign_in, LoginError};
    if req.method() != Method::POST {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let user_agent = req.headers().get(header::USER_AGENT).and_then(|v| v.to_str().ok()).map(String::from);
    let Ok(bytes) = to_bytes(req.into_body(), 4096).await else {
        return StatusCode::PAYLOAD_TOO_LARGE.into_response();
    };
    let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap_or_default();
    let (Some(email), Some(password)) = (value["email"].as_str(), value["password"].as_str()) else {
        return login_refused(StatusCode::BAD_REQUEST, "invalid", "Enter your email and password.");
    };
    let remember = value["remember"].as_bool().unwrap_or(false);
    let device_name = value["deviceName"].as_str();
    let Ok(config) = state.relay.config(state) else {
        return login_refused(StatusCode::SERVICE_UNAVAILABLE, "unavailable", UNAVAILABLE);
    };
    match sign_in(state, &config, &state.relay.login_throttle, email, password).await {
        Ok(verified_id) => {
            let mut sessions = state.relay.sessions.lock().unwrap();
            if !super::login::still_current(state, &config, &verified_id) {
                return login_refused(StatusCode::SERVICE_UNAVAILABLE, "unavailable", "Sign-in settings changed. Reload this page.");
            }
            let opened = sessions.open_signed_in(state, device_name, user_agent.as_deref(), remember);
            match opened {
                Ok((s, issued)) => session_granted(s, issued),
                Err(error) => exchange_refused(error),
            }
        }
        Err(LoginError::Denied) => login_refused(StatusCode::UNAUTHORIZED, "denied", "Email or password is incorrect."),
        Err(LoginError::Throttled(wait)) => {
            let secs = (wait.as_secs() + u64::from(wait.subsec_nanos() > 0)).max(1);
            let mut response = private((
                StatusCode::TOO_MANY_REQUESTS,
                Json(json!({"error":{"code":"throttled","message":"Too many attempts. Try again later.","retryAfter":secs}})),
            ).into_response());
            response.headers_mut().insert(header::RETRY_AFTER, HeaderValue::from(secs));
            response
        }
        Err(LoginError::NotSetUp) => login_refused(StatusCode::SERVICE_UNAVAILABLE, "signin_unset", "Sign-in is not set up on this Mini."),
        Err(LoginError::Locked) => login_refused(StatusCode::SERVICE_UNAVAILABLE, "locked", "Mini is locked."),
        Err(LoginError::Unavailable) => login_refused(StatusCode::SERVICE_UNAVAILABLE, "unavailable", UNAVAILABLE),
    }
}

const UNAVAILABLE: &str = "Mini could not reach its accounts server. Try again.";

/// What the page's form shows: `ready`, `first` (a Mini at its own address that nobody can sign in to yet: a browser paired
/// with `mini setup`'s link may choose who, see `account_change_allowed`), `unset` (no account to sign in to, or the account
/// list cannot be read) or `locked`. A Mini reached through a tunnel is a person's own computer, so it is never `first`.
pub(super) fn sign_in_state(state: &S) -> &'static str {
    use super::login::{readiness, Readiness};
    let Ok(config) = state.relay.config(state) else { return "unset" };
    match readiness(state, &config) {
        Readiness::Ready => "ready",
        Readiness::Locked => "locked",
        Readiness::NotSetUp if config.mode == "direct" && state.store.account_list().is_ok_and(|list| list.is_empty()) => "first",
        Readiness::NotSetUp => "unset",
    }
}

const PAIR_PAGE: &str = include_str!("pair.html");

pub(super) fn font_for(path: &str) -> Option<&'static [u8]> {
    match path {
        "/_relay/font/sans.woff2" => Some(crate::assets::FONT_SANS),
        "/_relay/font/mono.woff2" => Some(crate::assets::FONT_MONO),
        _ => None,
    }
}

#[cfg(test)]
mod cache_tests {
    use super::*;

    fn asset(status: StatusCode, mime: &str, cache: &str, static_asset: bool) -> Response {
        finish(Response::builder().status(status)
            .header(header::CONTENT_TYPE, mime).header(header::CACHE_CONTROL, cache)
            .body(axum::body::Body::empty()).unwrap(), static_asset)
    }

    #[test]
    fn static_code_keeps_its_cache_lifetime_in_the_private_browser_cache() {
        let response = asset(StatusCode::OK, "application/javascript", "max-age=3600", true);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "private, max-age=3600");
        assert_eq!(response.headers()[header::REFERRER_POLICY], "no-referrer");
    }

    #[test]
    fn every_response_names_no_page_an_apps_page_included() {
        for (policy, is_static) in [(crate::auth::APP_REFERRER_POLICY, true), ("unsafe-url", false)] {
            let page = Response::builder()
                .header(header::CONTENT_TYPE, "text/html")
                .header(header::REFERRER_POLICY, policy)
                .body(axum::body::Body::empty())
                .unwrap();
            assert_eq!(finish(page, is_static).headers()[header::REFERRER_POLICY], "no-referrer", "{policy}");
        }
    }

    #[test]
    fn dynamic_credentials_html_errors_and_development_assets_are_never_cached() {
        for (status, mime, cache, is_static) in [
            (StatusCode::OK, "application/json", "max-age=3600", false),
            (StatusCode::OK, "text/html; charset=utf-8", "max-age=600", true),
            (StatusCode::UNAUTHORIZED, "application/javascript", "max-age=600", true),
            (StatusCode::OK, "application/javascript", "no-cache", true),
            (StatusCode::OK, "application/javascript", "no-store", true),
        ] {
            assert_eq!(asset(status, mime, cache, is_static).headers()[header::CACHE_CONTROL], "no-store");
        }
    }

    #[test]
    fn immutable_public_assets_and_versioned_html_become_clean_private_immutable() {
        let js = asset(StatusCode::OK, "application/javascript", "public, max-age=31536000, immutable", true);
        assert_eq!(js.headers()[header::CACHE_CONTROL], "private, max-age=31536000, immutable");
        let html = asset(StatusCode::OK, "text/html; charset=utf-8", "public, max-age=31536000, immutable", true);
        assert_eq!(html.headers()[header::CACHE_CONTROL], "private, max-age=31536000, immutable");
    }
}

#[cfg(test)]
mod icon_layer_tests {
    use super::is_icon_layer_path;

    #[test]
    fn only_a_layer_number_after_icon_counts_as_an_icon_layer_path() {
        assert!(is_icon_layer_path("/api/v1/apps/dev.mini.notes/icon/0"));
        assert!(is_icon_layer_path("/api/v1/apps/dev.mini.notes/icon/11"));
        for bad in [
            "/api/v1/apps/dev.mini.notes/icon/",
            "/api/v1/apps/dev.mini.notes/icon/x",
            "/api/v1/apps/dev.mini.notes/icon/1/2",
            "/api/v1/apps//icon/1",
            "/api/v1/apps/a/b/icon/1",
            "/api/v1/apps/dev.mini.notes/other/1",
        ] {
            assert!(!is_icon_layer_path(bad), "{bad}");
        }
    }
}
