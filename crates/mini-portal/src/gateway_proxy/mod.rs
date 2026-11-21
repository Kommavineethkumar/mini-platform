//! The org model gateway's upstream proxy (docs/design/portal-realtime-and-gateway.md § 5.1).
//!
//! `POST /orgs/{org}/gateway/v1/messages` (Anthropic) and `…/v1/chat/completions` (OpenAI and compatible) check the caller, the
//! gateway switch, the model allow-list and the budgets ([`proxy_preflight`], the same refusals as `gateway/meter`), forward
//! the request to the org's configured provider with the key the portal stores, pass the reply through (JSON or SSE), and book
//! the tokens the reply reports as cost in the usage ledger ([`proxy_settle`]). Prompts and replies are not stored; the provider
//! key is only ever placed in an upstream request header, never in a response, an error or a log.

pub mod pricing;
pub mod usage;

use crate::model::User;
use crate::service::gateway::{proxy_preflight, proxy_settle, ProxyRoute, Wire};
use crate::store::Store;
use axum::body::{Body, Bytes};
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::Response;
use mini_contract::{new_id, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::io::Read;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use usage::{StreamScanner, Usage};

const ANTHROPIC_VERSION: &str = "2023-06-01";
/// Upper bound for one non-streaming reply held in memory.
const MAX_REPLY: u64 = 64 * 1024 * 1024;
const MAX_ERROR_BODY: u64 = 64 * 1024;

/// Where and how a request is sent upstream. Holds the provider key; deliberately not `Debug`.
struct Upstream {
    url: String,
    headers: Vec<(String, String)>,
    payload: Vec<u8>,
}

fn is_local(url: &str) -> bool {
    url.parse::<ureq::http::Uri>().ok().and_then(|u| u.host().map(|h| matches!(h, "localhost" | "127.0.0.1" | "[::1]" | "::1"))).unwrap_or(false)
}

/// One pooled client per route kind (a fresh `ureq::Agent` per call would rebuild its TLS pool every time). Redirects are never
/// followed: an upstream that answers `3xx` must not be able to bounce the org's key (or the prompt) to another host, such as an
/// internal metadata address.
fn build_agent(local: bool) -> ureq::Agent {
    let b = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(0)
        .redirect_auth_headers(ureq::config::RedirectAuthHeaders::Never)
        .timeout_connect(Some(Duration::from_secs(30)))
        .timeout_per_read(Some(Duration::from_secs(300)))
        .timeout_global(Some(Duration::from_secs(1800)))
        .user_agent("Mini-Portal-Gateway/0.1");
    if local { b.proxy(None) } else { b }.build().into()
}

fn agent_for(url: &str) -> ureq::Agent {
    static REMOTE_AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    static LOCAL_AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    if is_local(url) { LOCAL_AGENT.get_or_init(|| build_agent(true)).clone() } else { REMOTE_AGENT.get_or_init(|| build_agent(false)).clone() }
}

/// `{base}/v1/chat/completions`, or `{base}/chat/completions` when the base already ends in a version segment (`…/v1`, `…/v1beta/openai`).
fn chat_url(base: &str) -> String {
    let base = base.trim_end_matches('/');
    let last = base.rsplit('/').next().unwrap_or_default();
    let versioned = last == "openai" || (last.starts_with('v') && last[1..].chars().next().is_some_and(|c| c.is_ascii_digit()));
    if versioned { format!("{base}/chat/completions") } else { format!("{base}/v1/chat/completions") }
}

/// `{base}/v1/messages`; a base that already ends in `/v1` (a proxy's versioned root) is not doubled.
fn messages_url(base: &str) -> String {
    let base = base.trim_end_matches('/');
    let base = base.strip_suffix("/v1").unwrap_or(base).trim_end_matches('/');
    format!("{base}/v1/messages")
}

fn upstream_for(route: &ProxyRoute, wire: Wire, client: &HeaderMap, mut body: Value, streaming: bool) -> MiniResult<Upstream> {
    body["model"] = json!(route.model);
    let mut headers = vec![("content-type".to_string(), "application/json".to_string())];
    let url = match wire {
        Wire::Anthropic => {
            let version = client.get("anthropic-version").and_then(|v| v.to_str().ok()).unwrap_or(ANTHROPIC_VERSION);
            headers.push(("x-api-key".into(), route.secret.clone()));
            headers.push(("anthropic-version".into(), version.to_string()));
            if let Some(beta) = client.get("anthropic-beta").and_then(|v| v.to_str().ok()) {
                headers.push(("anthropic-beta".into(), beta.to_string()));
            }
            messages_url(route.base_url.as_deref().unwrap_or("https://api.anthropic.com"))
        }
        Wire::OpenAi => {
            headers.push(("authorization".into(), format!("Bearer {}", route.secret)));
            // Usage arrives in the last chunk only when asked for; metering needs it.
            if streaming && body.pointer("/stream_options/include_usage").is_none() {
                if !body["stream_options"].is_object() {
                    body["stream_options"] = json!({});
                }
                body["stream_options"]["include_usage"] = json!(true);
            }
            chat_url(route.base_url.as_deref().unwrap_or("https://api.openai.com"))
        }
    };
    let payload = serde_json::to_vec(&body).map_err(|e| MiniError::internal(e.to_string()))?;
    Ok(Upstream { url, headers, payload })
}

fn send(up: &Upstream) -> MiniResult<ureq::http::Response<ureq::Body>> {
    let mut b = ureq::http::Request::builder().method("POST").uri(up.url.as_str());
    for (k, v) in &up.headers {
        b = b.header(k.as_str(), v.as_str());
    }
    let req = b.body(up.payload.clone()).map_err(|_| MiniError::invalid("The provider address is not valid."))?;
    agent_for(&up.url).run(req).map_err(|e| {
        let code = if matches!(e, ureq::Error::Timeout(_)) { ErrorCode::Timeout } else { ErrorCode::UpstreamError };
        // The error text of the HTTP client can name the URL, never the key; keep it generic anyway.
        tracing::warn!(error = %e, "gateway upstream request failed");
        MiniError::new(code, "The portal could not reach the organization's model provider.")
    })
}

/// Tells the health board how a provider call went. The provider failed when it was unreachable, timed out, answered
/// `5xx` or `429`, or refused the org's key; any other reply (including a `4xx` about the caller's own request) means
/// the provider is usable.
fn observe(store: &Store, outcome: Result<u16, ()>) {
    let ok = matches!(outcome, Ok(s) if !(s >= 500 || s == 429 || key_refused(s)));
    store.health().provider_result(ok, mini_contract::now_ms());
}

/// A provider that refuses the org's own key is the admin's problem, not the caller's: say so without echoing the reply.
fn key_refused(status: u16) -> bool {
    status == 401 || status == 403
}

fn refused_key_error() -> MiniError {
    MiniError::new(ErrorCode::UpstreamError, "The organization's model provider rejected its key. Ask an organization admin to update it in Portal > Models.")
}

/// An upstream error reply, passed through so clients keep the provider's own error shape (and retry on 429 / 5xx).
fn error_response(status: u16, content_type: Option<String>, retry_after: Option<String>, body: Vec<u8>, request_id: &str, secret: &str) -> Response {
    let body = scrub_secret(body, secret);
    let mut r = Response::new(Body::from(body));
    *r.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, content_type.and_then(|c| HeaderValue::from_str(&c).ok()).unwrap_or(HeaderValue::from_static("application/json")));
    if let Some(v) = retry_after.and_then(|v| HeaderValue::from_str(&v).ok()) {
        h.insert(header::RETRY_AFTER, v);
    }
    set_id(h, request_id);
    r
}

/// Third-party proxies sometimes echo the request's key in an error body; the caller may be a plain member, so blank it out.
fn scrub_secret(body: Vec<u8>, secret: &str) -> Vec<u8> {
    let needle = secret.as_bytes();
    if needle.is_empty() || body.len() < needle.len() {
        return body;
    }
    let mut out = Vec::with_capacity(body.len());
    let mut i = 0;
    while i < body.len() {
        if body[i..].starts_with(needle) {
            out.extend_from_slice(b"[redacted]");
            i += needle.len();
        } else {
            out.push(body[i]);
            i += 1;
        }
    }
    out
}

fn set_id(h: &mut HeaderMap, request_id: &str) {
    if let Ok(v) = HeaderValue::from_str(request_id) {
        h.insert(HeaderName::from_static("x-mini-request-id"), v);
    }
}

fn set_remaining(h: &mut HeaderMap, remaining: Option<i64>, cost: i64) {
    if let Some(r) = remaining {
        h.insert(HeaderName::from_static("x-mini-budget-remaining"), HeaderValue::from(((r - cost).max(0)) as u64));
    }
}

fn header_of(resp: &ureq::http::Response<ureq::Body>, name: &str) -> Option<String> {
    resp.headers().get(name).and_then(|v| v.to_str().ok()).map(String::from)
}

/// What the tokens cost: the reply's own count, or (when the provider reported none) a deliberate over-estimate from sizes.
fn priced(model: &str, mut u: Usage, sent: usize, received: usize) -> (Usage, i64) {
    if u.is_empty() && (sent > 0 || received > 0) {
        u = Usage { input: sent.div_ceil(3) as u64, output: received.div_ceil(3) as u64, ..Default::default() };
    }
    (u, pricing::cost_micros(model, &u))
}

async fn settle(store: &Store, route: &ProxyRoute, u: Usage, cost: i64) {
    let (r, input, output) = (route.clone(), u.input as i64, u.output as i64);
    if let Err(e) = store.write(move |tx| proxy_settle(tx, &r, input, output, cost)).await {
        tracing::error!(error = %e.message, org = %route.org_id, "gateway usage could not be booked");
    }
}

/// Serves one proxied request.
pub async fn handle(store: Store, user: User, org: String, wire: Wire, headers: HeaderMap, body: Value) -> MiniResult<Response> {
    let workspace = headers.get("x-mini-workspace").and_then(|v| v.to_str().ok()).map(String::from);
    if !body.is_object() {
        return Err(MiniError::invalid("Send a JSON object."));
    }
    let model = body.get("model").and_then(Value::as_str).map(String::from);
    let kind_hint = headers.get("x-mini-provider-kind").and_then(|v| v.to_str().ok()).map(String::from);
    let route = store.read(move |tx| proxy_preflight(tx, &user, &org, workspace.as_deref(), wire, model.as_deref(), kind_hint.as_deref())).await?;
    let streaming = body.get("stream").and_then(Value::as_bool).unwrap_or(false);
    let up = upstream_for(&route, wire, &headers, body, streaming)?;
    let request_id = new_id("gwr");
    if streaming { stream(store, route, wire, up, request_id).await } else { once(store, route, wire, up, request_id).await }
}

async fn once(store: Store, route: ProxyRoute, wire: Wire, up: Upstream, request_id: String) -> MiniResult<Response> {
    let sent = up.payload.len();
    let joined = tokio::task::spawn_blocking(move || -> MiniResult<_> {
        let mut resp = send(&up)?;
        let status = resp.status().as_u16();
        let limit = if status >= 400 { MAX_ERROR_BODY } else { MAX_REPLY };
        let bytes = resp.body_mut().with_config().limit(limit).read_to_vec().map_err(|_| MiniError::new(ErrorCode::UpstreamError, "The model provider's reply could not be read."))?;
        Ok((status, header_of(&resp, "content-type"), header_of(&resp, "retry-after"), bytes))
    })
    .await
    .map_err(|e| MiniError::internal(format!("worker failed: {e}")))?;
    observe(&store, joined.as_ref().map(|r| r.0).map_err(|_| ()));
    let (status, ctype, retry_after, bytes) = joined?;
    if key_refused(status) {
        return Err(refused_key_error());
    }
    if status >= 400 {
        return Ok(error_response(status, ctype, retry_after, bytes, &request_id, &route.secret));
    }
    let (u, cost) = priced(&route.model, usage::from_body(wire, &bytes), sent, bytes.len());
    settle(&store, &route, u, cost).await;
    let mut r = Response::new(Body::from(bytes));
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, ctype.and_then(|c| HeaderValue::from_str(&c).ok()).unwrap_or(HeaderValue::from_static("application/json")));
    set_id(h, &request_id);
    set_remaining(h, route.remaining_micros, cost);
    Ok(r)
}

/// The first thing a streaming worker learns: the reply's status line, or why there is none.
enum Head {
    Stream { content_type: Option<String> },
    Error { status: u16, content_type: Option<String>, retry_after: Option<String>, body: Vec<u8> },
}

async fn stream(store: Store, route: ProxyRoute, wire: Wire, up: Upstream, request_id: String) -> MiniResult<Response> {
    let (head_tx, head_rx) = oneshot::channel::<MiniResult<Head>>();
    let (tx, rx) = mpsc::channel::<Bytes>(32);
    let (w_store, w_route) = (store, route.clone());
    tokio::task::spawn_blocking(move || {
        let sent = up.payload.len();
        let mut resp = match send(&up) {
            Ok(r) => r,
            Err(e) => {
                observe(&w_store, Err(()));
                let _ = head_tx.send(Err(e));
                return;
            }
        };
        let status = resp.status().as_u16();
        observe(&w_store, Ok(status));
        if status >= 400 {
            let body = resp.body_mut().with_config().limit(MAX_ERROR_BODY).read_to_vec().unwrap_or_default();
            let head = Head::Error { status, content_type: header_of(&resp, "content-type"), retry_after: header_of(&resp, "retry-after"), body };
            let _ = head_tx.send(Ok(head));
            return;
        }
        let _ = head_tx.send(Ok(Head::Stream { content_type: header_of(&resp, "content-type") }));
        let mut scanner = StreamScanner::new(wire);
        let (mut received, mut buf) = (0usize, [0u8; 8192]);
        let mut reader = resp.body_mut().as_reader();
        loop {
            let n = match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            received += n;
            scanner.push(&buf[..n]);
            // The caller left: stop reading so the upstream connection closes, and book what was delivered.
            if tx.blocking_send(Bytes::copy_from_slice(&buf[..n])).is_err() {
                break;
            }
        }
        drop(tx);
        if received == 0 {
            return;
        }
        let (u, cost) = priced(&w_route.model, scanner.finish(), sent, received);
        let (input, output) = (u.input as i64, u.output as i64);
        if let Err(e) = w_store.write_blocking(|tx| proxy_settle(tx, &w_route, input, output, cost)) {
            tracing::error!(error = %e.message, org = %w_route.org_id, "gateway usage could not be booked");
        }
    });
    let head = head_rx.await.map_err(|_| MiniError::internal("the gateway worker stopped"))??;
    match head {
        Head::Error { status, .. } if key_refused(status) => Err(refused_key_error()),
        Head::Error { status, content_type, retry_after, body } => Ok(error_response(status, content_type, retry_after, body, &request_id, &route.secret)),
        Head::Stream { content_type } => {
            let chunks = futures_util::stream::unfold(rx, |mut rx| async move { rx.recv().await.map(|b| (Ok::<_, std::io::Error>(b), rx)) });
            let mut r = Response::new(Body::from_stream(chunks));
            let h = r.headers_mut();
            h.insert(header::CONTENT_TYPE, content_type.and_then(|c| HeaderValue::from_str(&c).ok()).unwrap_or(HeaderValue::from_static("text/event-stream")));
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
            set_id(h, &request_id);
            set_remaining(h, route.remaining_micros, 0);
            Ok(r)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_urls_follow_the_base() {
        assert_eq!(chat_url("https://api.openai.com"), "https://api.openai.com/v1/chat/completions");
        assert_eq!(chat_url("https://llm.acme.test/v1/"), "https://llm.acme.test/v1/chat/completions");
        assert_eq!(chat_url("https://gen.example/v1beta/openai"), "https://gen.example/v1beta/openai/chat/completions");
        assert_eq!(chat_url("http://127.0.0.1:9000"), "http://127.0.0.1:9000/v1/chat/completions");
    }

    #[test]
    fn messages_urls_follow_the_base() {
        assert_eq!(messages_url("https://api.anthropic.com"), "https://api.anthropic.com/v1/messages");
        assert_eq!(messages_url("https://proxy.internal/v1"), "https://proxy.internal/v1/messages");
        assert_eq!(messages_url("https://proxy.internal/v1/"), "https://proxy.internal/v1/messages");
        assert_eq!(messages_url("https://proxy.internal/anthropic/"), "https://proxy.internal/anthropic/v1/messages");
    }

    #[test]
    fn error_bodies_never_echo_the_key() {
        let out = scrub_secret(br#"{"error":"bad key sk-live-12345678 for x"}"#.to_vec(), "sk-live-12345678");
        assert_eq!(String::from_utf8(out).unwrap(), r#"{"error":"bad key [redacted] for x"}"#);
        assert_eq!(scrub_secret(b"plain".to_vec(), ""), b"plain");
    }
}
