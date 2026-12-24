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
use crate::service::gateway::{proxy_preflight, proxy_settle, ProxyAsk, ProxyRoute, Wire, MAX_MICROS, MAX_TOKENS};
use crate::service::gateway_log::{self, Ask};
use crate::store::Store;
use axum::body::{Body, Bytes};
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::Response;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot, OwnedSemaphorePermit, Semaphore};
use usage::{StreamScanner, Usage, UsageEvidence};

const ANTHROPIC_VERSION: &str = "2023-06-01";
/// Upper bound for one non-streaming reply held in memory.
const MAX_REPLY: u64 = 64 * 1024 * 1024;
const MAX_ERROR_BODY: u64 = 64 * 1024;
const MAX_PREFLIGHT: usize = 4;
const MAX_ACTIVE: usize = 32;
const MAX_ACTIVE_PER_ORG: usize = 8;
const DELIVERY_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Default)]
struct Active {
    total: usize,
    by_org: HashMap<String, usize>,
}

/// Shared by both proxy routes on one Portal.
#[derive(Clone)]
pub(crate) struct Admission {
    preflight: Arc<Semaphore>,
    active: Arc<Mutex<Active>>,
}

impl Default for Admission {
    fn default() -> Self {
        Self { preflight: Arc::new(Semaphore::new(MAX_PREFLIGHT)), active: Default::default() }
    }
}

fn busy() -> MiniError {
    MiniError::rate_limited("The model gateway is busy. Try again shortly.", 1_000)
}

impl Admission {
    pub(crate) fn acquire_preflight(&self) -> MiniResult<OwnedSemaphorePermit> {
        self.preflight.clone().try_acquire_owned().map_err(|_| busy())
    }

    fn acquire(&self, org: &str) -> MiniResult<Permit> {
        let mut active = self.active.lock().unwrap_or_else(|e| e.into_inner());
        if active.total >= MAX_ACTIVE || active.by_org.get(org).copied().unwrap_or(0) >= MAX_ACTIVE_PER_ORG {
            return Err(busy());
        }
        active.total += 1;
        *active.by_org.entry(org.into()).or_default() += 1;
        Ok(Permit { active: self.active.clone(), org: org.into() })
    }
}

pub(crate) struct GatewayJson(pub Value, pub OwnedSemaphorePermit);

/// An admitted call holds its upstream slot through response accounting.
struct Permit {
    active: Arc<Mutex<Active>>,
    org: String,
}

impl Drop for Permit {
    fn drop(&mut self) {
        let mut active = self.active.lock().unwrap_or_else(|e| e.into_inner());
        active.total -= 1;
        if let std::collections::hash_map::Entry::Occupied(mut org) = active.by_org.entry(self.org.clone()) {
            *org.get_mut() -= 1;
            if *org.get() == 0 {
                org.remove();
            }
        }
    }
}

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
        MiniError::new(code, "The portal could not reach the organisation's model provider.")
    })
}

/// Tells the health board how a provider call went. The provider failed when it was unreachable, timed out, answered
/// `5xx` or `429`, or refused the org's own credentials or access (`refused`); any other reply (including a `4xx` about
/// the caller's own request) means the provider is usable.
fn observe(store: &Store, reply: Option<(u16, &[u8])>) {
    let ok = matches!(reply, Some((s, body)) if !(s >= 500 || s == 429 || refused(s, body).is_some()));
    store.health().provider_result(ok, mini_contract::now_ms());
}

/// A provider that refuses the org's own credentials is the admin's problem, not the caller's: say so without echoing
/// the reply (it may quote the key). A 401 is always the key; a 403 only when the reply's error type or code says so
/// (`authentication_error`, `invalid_api_key`, ...) - otherwise it is usually the account's access to the model.
fn refused(status: u16, body: &[u8]) -> Option<MiniError> {
    match status {
        401 => Some(refused_key_error()),
        403 if names_the_key(body) => Some(refused_key_error()),
        403 => Some(MiniError::new(
            ErrorCode::UpstreamError,
            "The organisation's model provider refused this request (403 Forbidden); the provider account may not have access to this model. Ask an organisation admin to check the provider account.",
        )),
        _ => None,
    }
}

/// Whether an error reply's `error.type` / `error.code` (Anthropic and OpenAI shapes) is about the key itself.
fn names_the_key(body: &[u8]) -> bool {
    let v: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let err = &v["error"];
    [&err["type"], &err["code"]].iter().filter_map(|f| f.as_str()).any(|t| {
        let t = t.to_ascii_lowercase();
        t.contains("authentication") || t.contains("api_key") || t.contains("invalid_key")
    })
}

fn refused_key_error() -> MiniError {
    MiniError::new(ErrorCode::UpstreamError, "The organisation's model provider rejected its key. Ask an organisation admin to update it in Portal > Models.")
}

/// Records a failed provider call and preserves its error shape where safe.
fn failed_reply(store: &Store, status: u16, content_type: Option<String>, retry_after: Option<String>, body: Vec<u8>, request_id: &str, secret: &str) -> MiniResult<Response> {
    if let Some(e) = refused(status, &body) {
        return Err(record_provider_error(store, request_id, e));
    }
    mark_failed(store, request_id, &format!("provider_status_{status}"));
    let body = scrub_secret(body, secret);
    let mut r = Response::new(Body::from(body));
    *r.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, content_type.and_then(|c| HeaderValue::from_str(&c).ok()).unwrap_or(HeaderValue::from_static("application/json")));
    if let Some(v) = retry_after.and_then(|v| HeaderValue::from_str(&v).ok()) {
        h.insert(header::RETRY_AFTER, v);
    }
    set_id(h, request_id);
    Ok(r)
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

/// Price provider counters where known; estimate incomplete counters from sizes and mark the result accordingly.
/// Output assumed for a call that does not cap it, when holding its estimate against the budgets.
const DEFAULT_MAX_OUTPUT: u64 = 4096;
/// Caps the output held for one call, so an absurd `max_tokens` cannot block a whole org on its own.
const MAX_OUTPUT_HELD: u64 = 1_000_000;

/// What an admitted call is estimated to cost: its request size as input (the same 3-bytes-a-token rule as [`priced`]) and
/// all the output it may ask for. Held against the budgets while the call is in flight.
fn admission_estimate(model: &str, sent: usize, max_output: u64) -> i64 {
    let u = Usage { input: sent.div_ceil(3) as u64, output: max_output.min(MAX_OUTPUT_HELD), ..Default::default() };
    pricing::cost_micros(model, &u)
}

fn priced(model: &str, report: UsageEvidence, sent: usize, received: usize) -> (Usage, i64, bool) {
    let mut u = report.counts;
    if !report.input_reported {
        u.input = u.input.max(sent.div_ceil(3) as u64);
    }
    if !report.output_reported {
        u.output = u.output.max(received.div_ceil(3) as u64);
    }
    (u, pricing::cost_micros(model, &u), !report.complete)
}

/// Ends a request's decision-log row as failed (a no-op once it was settled).
fn mark_failed(store: &Store, request_id: &str, reason: &str) {
    if let Err(e) = store.write_blocking(|tx| gateway_log::failed(tx, request_id, reason)) {
        tracing::error!(error = %e.message, "gateway decision could not be recorded");
    }
}

fn record_provider_error(store: &Store, request_id: &str, error: MiniError) -> MiniError {
    let code = json!(error.code);
    mark_failed(store, request_id, &format!("provider_{}", code.as_str().unwrap_or("error")));
    error
}

/// Books usage and settles the decision log in one transaction.
fn settle(store: &Store, route: &ProxyRoute, request_id: &str, u: Usage, cost: i64, estimated: bool, provider_reference: Option<&str>) -> MiniResult<()> {
    // The upstream permit bounds these writes even when the ordinary write queue is full.
    let totals = crate::model::UsageTotals {
        input_tokens:u.input.min(MAX_TOKENS as u64) as i64,
        output_tokens:u.output.min(MAX_TOKENS as u64) as i64,
        cost_micros:cost.clamp(0, MAX_MICROS), requests:1,
    };
    store
        .write_blocking(|tx| {
            let settled_at = mini_contract::now_ms();
            if gateway_log::settled(tx, request_id, &totals, estimated, settled_at, provider_reference)? {
                proxy_settle(tx, route, totals.input_tokens, totals.output_tokens, totals.cost_micros, settled_at)?;
            }
            Ok(())
        })
        .inspect_err(|e| {
            tracing::error!(error = %e.message, org = %route.org_id, request_id, "gateway usage could not be booked");
        })
}

/// Serves one proxied request.
pub(crate) async fn handle(store: Store, admission: Admission, user: User, org: String, wire: Wire, headers: HeaderMap, GatewayJson(body, preflight): GatewayJson) -> MiniResult<Response> {
    let workspace = headers.get("x-mini-workspace").and_then(|v| v.to_str().ok()).map(String::from);
    if !body.is_object() {
        return Err(MiniError::invalid("Send a JSON object."));
    }
    let model = body.get("model").and_then(Value::as_str).map(String::from);
    let kind_hint = headers.get("x-mini-provider-kind").and_then(|v| v.to_str().ok()).map(String::from);
    let header = |k: &str| headers.get(k).and_then(|v| v.to_str().ok());
    let client_request_id = gateway_log::clean_key(header("idempotency-key"));
    let run_id = gateway_log::clean_key(header("x-mini-run")).or_else(|| client_request_id.as_deref().and_then(gateway_log::run_of_key));
    let ask = Ask { org_key: org, workspace, model, client_request_id, run_id };
    let request_id = gateway_log::new_request_id();
    let sent_bytes = body.to_string().len();
    let max_output = ["max_tokens", "max_completion_tokens", "max_output_tokens"]
        .iter()
        .find_map(|k| body.get(*k).and_then(Value::as_u64))
        .unwrap_or(DEFAULT_MAX_OUTPUT);
    // Admission is one write: the rules, the duplicate check and the `waiting` row, so two retries cannot both get in.
    let admitted = {
        let (ask, id, user) = (ask.clone(), request_id.clone(), user.clone());
        store
            .write(move |tx| {
                let route = proxy_preflight(
                    tx,
                    &user,
                    wire,
                    &ProxyAsk {
                        org_key: &ask.org_key,
                        workspace: ask.workspace.as_deref(),
                        model: ask.model.as_deref(),
                        kind_hint: kind_hint.as_deref(),
                        client_request_id: ask.client_request_id.as_deref(),
                    },
                    |model| admission_estimate(model, sent_bytes, max_output),
                )?;
                let permit = admission.acquire(&route.org_id)?;
                gateway_log::admitted(tx, &id, &route, &ask, route.held_micros)?;
                Ok((route, permit))
            })
            .await
    };
    let (route, permit) = match admitted {
        Ok(r) => r,
        Err(e) => {
            let (id, e2) = (request_id.clone(), e.clone());
            if let Err(le) = store.write(move |tx| gateway_log::declined(tx, &id, &user, &ask, &e2)).await {
                tracing::error!(error = %le.message, "gateway decision could not be recorded");
            }
            return Err(gateway_log::explain(e, &request_id));
        }
    };
    // The canonical upstream permit now covers the parsed body and its forwarding work.
    drop(preflight);
    // Once admitted, the call runs to its end in its own task: if the client hangs up (an Agent cancelled mid-call), the
    // provider may still answer and charge for it, so the reply is still read, booked and the log row settled. Only the
    // handler's wait for the result is dropped, never the upstream call.
    tokio::spawn(forward(store, route, wire, headers, body, request_id, permit))
        .await
        .unwrap_or_else(|e| Err(MiniError::internal(format!("the gateway call stopped: {e}"))))
}

/// Sends an admitted call upstream and settles its decision-log row (booked, or failed with the reason).
async fn forward(store: Store, route: ProxyRoute, wire: Wire, headers: HeaderMap, body: Value, request_id: String, permit: Permit) -> MiniResult<Response> {
    let streaming = body.get("stream").and_then(Value::as_bool).unwrap_or(false);
    let up = match upstream_for(&route, wire, &headers, body, streaming) {
        Ok(u) => u,
        Err(e) => {
            let _ = tokio::task::spawn_blocking(move || {
                let _permit = permit;
                mark_failed(&store, &request_id, "request_invalid");
            })
            .await;
            return Err(e);
        }
    };
    if streaming {
        stream(store, route, wire, up, request_id, permit).await
    } else {
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            once(store, route, wire, up, request_id)
        })
        .await
        .map_err(|e| MiniError::internal(format!("worker failed: {e}")))?
    }
}

fn once(store: Store, route: ProxyRoute, wire: Wire, up: Upstream, request_id: String) -> MiniResult<Response> {
    let sent = up.payload.len();
    let mut resp = send(&up).map_err(|e| {
        observe(&store, None);
        record_provider_error(&store, &request_id, e)
    })?;
    let status = resp.status().as_u16();
    let success = (200..300).contains(&status);
    let provider_reference = success.then(|| usage_review_reference(wire, resp.headers(), &route.secret)).flatten();
    let limit = if status >= 400 { MAX_ERROR_BODY } else { MAX_REPLY };
    let body = resp.body_mut().with_config().limit(limit).read_to_vec();
    if success && !body.as_ref().is_ok_and(|bytes| !bytes.is_empty()) {
        // Provider acceptance is known even though the reply was empty, truncated or unreadable.
        observe(&store, Some((status, &[])));
        if keep_usage_unconfirmed(&store, &request_id, provider_reference.as_deref()).is_err() {
            return Err(MiniError::new(ErrorCode::UpstreamError,
                "The provider accepted the request, but Portal couldn’t verify its budget hold. Do not resend before checking the request.")
                .with_detail(json!({"reason":"usage_hold_not_saved","requestId":request_id})));
        }
        return Err(gateway_log::explain(MiniError::new(ErrorCode::UpstreamError,
            "The provider accepted the request, but its reply could not be read. Portal retained the budget hold.")
            .with_detail(json!({"reason":"usage_unconfirmed"})), &request_id));
    }
    let bytes = body.map_err(|_| {
        observe(&store, None);
        record_provider_error(&store, &request_id, MiniError::new(ErrorCode::UpstreamError, "The model provider's reply could not be read."))
    })?;
    observe(&store, Some((status, &bytes)));
    let (ctype, retry_after) = (header_of(&resp, "content-type"), header_of(&resp, "retry-after"));
    if status >= 400 {
        return failed_reply(&store, status, ctype, retry_after, bytes, &request_id, &route.secret);
    }
    let (u, cost, estimated) = priced(&route.model, usage::from_body(wire, &bytes), sent, bytes.len());
    settle(&store, &route, &request_id, u, cost, estimated, provider_reference.as_deref())?;
    let mut r = Response::new(Body::from(bytes));
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, ctype.and_then(|c| HeaderValue::from_str(&c).ok()).unwrap_or(HeaderValue::from_static("application/json")));
    set_id(h, &request_id);
    set_remaining(h, route.remaining_micros, cost);
    Ok(r)
}

fn usage_review_reference(wire: Wire, headers: &HeaderMap, secret: &str) -> Option<String> {
    let name = match wire { Wire::Anthropic => "request-id", Wire::OpenAi => "x-request-id" };
    let mut values = headers.get_all(name).iter();
    let value = values.next()?.to_str().ok()?;
    if values.next().is_some() || !value.starts_with("req_") || !(8..=128).contains(&value.len())
        || !value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return None;
    }
    let lower = value.to_ascii_lowercase();
    if lower.contains("sk-") || lower.contains("sk_")
        || (!secret.is_empty() && lower.contains(&secret.to_ascii_lowercase()))
    {
        return None;
    }
    Some(value.to_owned())
}

fn keep_usage_unconfirmed(store: &Store, request_id: &str, provider_reference: Option<&str>) -> MiniResult<()> {
    store.write_blocking(|tx| tx.gateway_note_usage_unconfirmed(request_id, mini_contract::now_ms(), provider_reference))
        .inspect_err(|error| tracing::error!(%error.message, %request_id, "gateway could not preserve unconfirmed provider usage"))
}

/// The first thing a streaming worker learns: the reply's status line, or why there is none.
enum Head {
    Stream { content_type: Option<String> },
    Error(Response),
}

async fn deliver_chunk(tx: &mpsc::Sender<Bytes>, chunk: Bytes, timeout: Duration) -> bool {
    matches!(tokio::time::timeout(timeout, tx.send(chunk)).await, Ok(Ok(())))
}

async fn stream(store: Store, route: ProxyRoute, wire: Wire, up: Upstream, request_id: String, permit: Permit) -> MiniResult<Response> {
    let (head_tx, head_rx) = oneshot::channel::<MiniResult<Head>>();
    let (tx, rx) = mpsc::channel::<Bytes>(32);
    let (w_store, w_route, w_id) = (store, route.clone(), request_id.clone());
    let runtime = tokio::runtime::Handle::current();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let sent = up.payload.len();
        let mut resp = match send(&up) {
            Ok(r) => r,
            Err(e) => {
                observe(&w_store, None);
                let _ = head_tx.send(Err(record_provider_error(&w_store, &w_id, e)));
                return;
            }
        };
        let status = resp.status().as_u16();
        if status >= 400 {
            let body = resp.body_mut().with_config().limit(MAX_ERROR_BODY).read_to_vec().unwrap_or_default();
            observe(&w_store, Some((status, &body)));
            let reply = failed_reply(&w_store, status, header_of(&resp, "content-type"), header_of(&resp, "retry-after"), body, &w_id, &w_route.secret);
            let _ = head_tx.send(reply.map(Head::Error));
            return;
        }
        observe(&w_store, Some((status, &[])));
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
            // Release the worker when a disconnected or stalled client stops consuming the bounded channel.
            if !runtime.block_on(deliver_chunk(&tx, Bytes::copy_from_slice(&buf[..n]), DELIVERY_TIMEOUT)) {
                break;
            }
        }
        drop(tx);
        let provider_reference = (200..300).contains(&status)
            .then(|| usage_review_reference(wire, resp.headers(), &w_route.secret)).flatten();
        if received == 0 {
            // A 2xx provider response already accepted the call. An empty stream is not proof of zero cost.
            let _ = keep_usage_unconfirmed(&w_store, &w_id, provider_reference.as_deref());
            return;
        }
        let (u, cost, estimated) = priced(&w_route.model, scanner.finish(), sent, received);
        let _ = settle(&w_store, &w_route, &w_id, u, cost, estimated, provider_reference.as_deref());
    });
    let head = head_rx.await.map_err(|_| MiniError::internal("the gateway worker stopped"))??;
    match head {
        Head::Error(reply) => Ok(reply),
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
    fn admission_caps_each_organization_and_the_portal() {
        let admission = Admission::default();
        let mut active = Vec::new();
        for i in 0..MAX_ACTIVE {
            active.push(admission.acquire(&format!("org-{}", i / MAX_ACTIVE_PER_ORG)).unwrap());
            if i + 1 == MAX_ACTIVE_PER_ORG {
                assert!(matches!(admission.acquire("org-0"), Err(e) if e.code == ErrorCode::RateLimited));
            }
        }
        assert!(matches!(admission.acquire("another-org"), Err(e) if e.code == ErrorCode::RateLimited));
        drop(active.pop());
        assert!(admission.acquire("another-org").is_ok());
        drop(active);
        assert!(admission.active.lock().unwrap().by_org.is_empty());
    }

    #[tokio::test]
    async fn full_client_channel_stops_delivery_at_the_deadline() {
        let (tx, mut rx) = mpsc::channel(1);
        tx.send(Bytes::from_static(b"first")).await.unwrap();
        assert!(!deliver_chunk(&tx, Bytes::from_static(b"second"), Duration::from_millis(5)).await);
        assert_eq!(rx.recv().await.unwrap(), "first");
        assert!(rx.try_recv().is_err());
    }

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
