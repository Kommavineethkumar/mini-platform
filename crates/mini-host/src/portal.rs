//! Portal client (PORTAL_API.md): accounts, `/me` tree, catalog merge, downloads, templates, proxy, publish.
//! Ordinary `ureq` calls run inside `spawn_blocking`; long-lived event streams use cancellable async reads.
//! An unreachable portal marks the account `offline`
//! and the cached tree keeps working. A portal that answers `429 rate_limited` is spoken to again only after its `Retry-After`.
//!
//! Org event sync (PORTAL_API.md § Org events): [`poll_org_events`] reads `GET /orgs/{org}/events?since=&limit=` for one
//! `(account, org)`, keeps the cursor, and turns what it reads into host events (`portal.event`, `portal.invalidate`, ...) so the
//! shell and the team apps stay live. [`spawn_event_sync`] runs it for every connected org in the background.

#[cfg(feature = "agent-progress-checkpoints")]
pub(crate) mod agent_progress;
mod tls;

use crate::apps;
use crate::backends::portal_token_item;
use crate::state::{random_token, S};
use mini_contract::{
    new_id, now_ms, Actor, CapCall, CapOutput, Context, ErrorCode, Event, MiniError, MiniResult,
    Scope, ScopeKind,
};
use mini_store::AccountRow;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

const MAX_BODY: u64 = 60 * 1024 * 1024;

/// Test-only counters of event-sync wakeups and account-row reads on this thread (a current-thread test runtime runs the
/// supervisor and every org watcher here).
#[cfg(test)]
pub(crate) mod probe {
    use std::cell::Cell;
    thread_local! {
        static WAKES: Cell<u64> = const { Cell::new(0) };
        static READS: Cell<u64> = const { Cell::new(0) };
    }
    thread_local! {
        static SEEN_REV: Cell<u64> = const { Cell::new(u64::MAX) };
    }
    pub fn wake() {
        WAKES.with(|c| c.set(c.get() + 1));
    }
    /// A read of the account list: counted only when revision `rev` is new on this thread, as `cached_accounts` goes
    /// to the store only then.
    pub fn read(rev: u64) {
        if SEEN_REV.with(|c| c.replace(rev)) != rev {
            READS.with(|c| c.set(c.get() + 1));
        }
    }
    /// `(wakeups, account reads)` since the last call.
    pub fn take() -> (u64, u64) {
        (WAKES.with(|c| c.replace(0)), READS.with(|c| c.replace(0)))
    }
}

pub struct PortalResponse {
    pub status: u16,
    pub content_type: String,
    pub body: Vec<u8>,
    /// The `Retry-After` header in milliseconds, when the portal sent one in seconds (an HTTP date is ignored).
    pub retry_after_ms: Option<u64>,
    /// An app's own server on the Portal answered, not the Portal itself (team_server.rs).
    pub from_app: bool,
}

/// How long to leave a rate-limiting portal alone when it names no time, and the bounds of what it may ask for.
pub const DEFAULT_RETRY_AFTER_MS: u64 = 30_000;
const MIN_RETRY_AFTER_MS: u64 = 1_000;
const MAX_RETRY_AFTER_MS: u64 = 15 * 60_000;

/// `Retry-After: 3` (seconds, decimals allowed) → `3000`. `None` for an HTTP date or anything else.
pub fn parse_retry_after(v: &str) -> Option<u64> {
    let secs: f64 = v.trim().parse().ok()?;
    (secs.is_finite() && secs >= 0.0).then(|| (secs * 1000.0).round() as u64)
}

impl PortalResponse {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
    /// Turn a non-2xx answer into a MiniError, keeping the portal's error code/message when present.
    pub fn into_result(self) -> MiniResult<Value> {
        if self.ok() {
            if self.content_type.starts_with("text/") {
                if let Ok(s) = std::str::from_utf8(&self.body) {
                    return Ok(Value::String(s.to_string()));
                }
            }
            return Ok(self.json());
        }
        let body = self.json();
        let msg = body["error"]["message"]
            .as_str()
            .unwrap_or("The portal refused the request.")
            .to_string();
        // A 429 is `rate_limited` whatever the body says.
        let code: ErrorCode = if self.status == 429 {
            ErrorCode::RateLimited
        } else {
            serde_json::from_value(body["error"]["code"].clone())
                .unwrap_or(ErrorCode::UpstreamError)
        };
        // Keep the portal's own `detail` (PS1): `{code: "device_pending", reason, deviceId}` is how the shell
        // tells "waiting for an administrator" from a refusal. The host adds `portalStatus` next to it.
        let mut detail = match body["error"]["detail"].clone() {
            Value::Object(m) => Value::Object(m),
            _ => json!({}),
        };
        detail["portalStatus"] = json!(self.status);
        if self.status == 429 {
            detail["retryAfterMs"] = json!(self.backoff_ms());
        }
        if self.device_pending() {
            detail["reason"] = json!("device_pending");
        }
        Err(MiniError::new(code, msg).with_detail(detail))
    }

    /// How long to wait after a `429`: the `Retry-After` the portal sent (or [`DEFAULT_RETRY_AFTER_MS`]), kept within sane bounds.
    pub fn backoff_ms(&self) -> u64 {
        self.retry_after_ms
            .unwrap_or(DEFAULT_RETRY_AFTER_MS)
            .clamp(MIN_RETRY_AFTER_MS, MAX_RETRY_AFTER_MS)
    }

    /// `403` with `detail.code == "device_pending"`: this device signed in but an administrator has not approved it.
    pub fn device_pending(&self) -> bool {
        self.status == 403
            && self.json()["error"]["detail"]["code"].as_str() == Some("device_pending")
    }
}

/// The account status for a pending device (see [`call`]); `online` and `offline` are the others.
pub const STATUS_PENDING: &str = "pending_approval";

/// How much a call carries, and so how long it may take.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Load {
    /// JSON: an answer that takes half a minute is no answer.
    Small,
    /// An app's package, up to 50 MB each way. What counts is that it moves, not how long all of it takes.
    Package,
}

static AGENTS: Mutex<[Option<ureq::Agent>; 2]> = Mutex::new([None, None]);

/// Pooled clients: a fresh `ureq::Agent` per call would rebuild its connection / TLS pool every time.
fn agent(load: Load) -> MiniResult<ureq::Agent> {
    let mut kept = AGENTS.lock().unwrap_or_else(|e| e.into_inner());
    let kept = &mut kept[load as usize];
    if let Some(agent) = kept.as_ref() {
        return Ok(agent.clone());
    }
    let agent = tls::build_agent(limits(load))?;
    Ok(kept.insert(agent).clone())
}

fn limits(load: Load) -> ureq::config::Config {
    let config = ureq::Agent::config_builder().http_status_as_error(false);
    let half_a_minute = Some(Duration::from_secs(30));
    match load {
        Load::Small => config.timeout_global(half_a_minute),
        Load::Package => config
            .timeout_connect(half_a_minute)
            .timeout_per_read(half_a_minute)
            .timeout_per_write(half_a_minute)
            .timeout_global(Some(Duration::from_secs(20 * 60))),
    }
    .build()
}

/// A client that trusts what the Portal's calls trust (`MINI_PORTAL_CA_FILE`), for the other links that lead to a Portal.
pub(crate) fn agent_with(config: ureq::config::Config) -> MiniResult<ureq::Agent> {
    tls::build_agent(config)
}

/// The computer slept: the next call opens a connection of its own, because the ones kept from before look open and answer
/// nothing. A call that is out there already gets [`LAST_WORD`] to be answered.
fn forget_connections() {
    *AGENTS.lock().unwrap_or_else(|e| e.into_inner()) = [None, None];
    WOKE.notify_waiters();
}

static WOKE: tokio::sync::Notify = tokio::sync::Notify::const_new();
/// What a call from before a sleep still gets, in case its connection lived through it.
const LAST_WORD: Duration = Duration::from_secs(2);
const CUT_BY_SLEEP: &str = "The connection to the portal was lost while this computer slept.";

fn sse_client() -> MiniResult<&'static reqwest::Client> {
    static CLIENT: OnceLock<MiniResult<reqwest::Client>> = OnceLock::new();
    CLIENT.get_or_init(tls::build_sse_client).as_ref().map_err(Clone::clone)
}

pub fn normalize_url(u: &str) -> MiniResult<String> {
    let u = u.trim().trim_end_matches('/');
    if !(u.starts_with("http://") || u.starts_with("https://")) || u.len() < 10 {
        return Err(MiniError::invalid(
            "Portal address must start with http:// or https://",
        ));
    }
    Ok(u.to_string())
}

fn blocking_request(
    method: &str,
    url: &str,
    token: Option<&str>,
    body: Option<(Vec<u8>, String)>,
    a: ureq::Agent,
) -> MiniResult<PortalResponse> {
    let auth = token.map(|t| format!("Bearer {t}"));
    let upstream = |e: ureq::Error| {
        MiniError::new(
            ErrorCode::UpstreamError,
            format!("Could not reach the portal: {e}"),
        )
    };
    let resp = match method {
        "GET" | "DELETE" | "HEAD" => {
            let mut rb = match method {
                "GET" => a.get(url),
                "DELETE" => a.delete(url),
                _ => a.head(url),
            };
            if let Some(h) = &auth {
                rb = rb.header("Authorization", h);
            }
            rb = rb.header("Accept", "application/json");
            rb.call().map_err(upstream)?
        }
        "POST" | "PUT" | "PATCH" => {
            let mut rb = match method {
                "POST" => a.post(url),
                "PUT" => a.put(url),
                _ => a.patch(url),
            };
            if let Some(h) = &auth {
                rb = rb.header("Authorization", h);
            }
            let (bytes, ct) = body.unwrap_or_else(|| (b"{}".to_vec(), "application/json".into()));
            rb = rb
                .header("Content-Type", &ct)
                .header("Accept", "application/json");
            rb.send(&bytes[..]).map_err(upstream)?
        }
        other => return Err(MiniError::invalid(format!("Unsupported method {other}"))),
    };
    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let retry_after_ms = resp
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(parse_retry_after);
    let from_app = resp.headers().contains_key("x-mini-from-app");
    let mut resp = resp;
    let cut = |e: String| MiniError::new(ErrorCode::UpstreamError, format!("Portal answer was cut off: {e}"));
    // The client's own limit counts what arrives. A packed answer is held to the same size once unpacked.
    let mut body = Vec::new();
    let answer = resp.body_mut().with_config().limit(MAX_BODY).reader();
    std::io::Read::read_to_end(&mut std::io::Read::take(answer, MAX_BODY + 1), &mut body).map_err(|e| cut(e.to_string()))?;
    if body.len() as u64 > MAX_BODY {
        return Err(cut("it is too large".into()));
    }
    Ok(PortalResponse {
        status,
        content_type,
        body,
        retry_after_ms,
        from_app,
    })
}

pub async fn request(
    method: &str,
    url: String,
    token: Option<String>,
    body: Option<(Vec<u8>, String)>,
) -> MiniResult<PortalResponse> {
    request_of(Load::Small, method, url, token, body).await
}

async fn request_of(load: Load, method: &str, url: String, token: Option<String>, body: Option<(Vec<u8>, String)>) -> MiniResult<PortalResponse> {
    let method = method.to_ascii_uppercase();
    // Asking for something once more is safe. Whether a change arrived is for its sender to find out, as after a timeout.
    let again = (method == "GET").then(|| (url.clone(), token.clone()));
    match answer_or_wake(load, method.clone(), url, token, body).await {
        Some(answer) => answer,
        None => {
            let cut = || MiniError::new(ErrorCode::UpstreamError, CUT_BY_SLEEP);
            let Some((url, token)) = again else { return Err(cut()) };
            answer_or_wake(load, method, url, token, None).await.unwrap_or_else(|| Err(cut()))
        }
    }
}

/// The portal's answer, or nothing when the computer slept meanwhile and no answer came right after it woke.
async fn answer_or_wake(load: Load, method: String, url: String, token: Option<String>, body: Option<(Vec<u8>, String)>) -> Option<MiniResult<PortalResponse>> {
    let woke = WOKE.notified();
    tokio::pin!(woke);
    woke.as_mut().enable();
    let a = match agent(load) {
        Ok(a) => a,
        Err(e) => return Some(Err(e)),
    };
    let asked = tokio::task::spawn_blocking(move || blocking_request(&method, &url, token.as_deref(), body, a));
    tokio::select! {
        answer = asked => Some(answer.unwrap_or_else(|e| Err(MiniError::internal(e.to_string())))),
        _ = async { woke.await; tokio::time::sleep(LAST_WORD).await } => None,
    }
}

fn json_body(v: &Value) -> Option<(Vec<u8>, String)> {
    Some((
        serde_json::to_vec(v).unwrap_or_default(),
        "application/json".into(),
    ))
}

fn api(url: &str, path: &str) -> String {
    format!("{url}/portal/v1/{}", path.trim_start_matches('/'))
}

// ---------------------------------------------------------------- accounts

pub fn account(state: &S, id: &str) -> MiniResult<AccountRow> {
    state
        .store
        .account_get(id)?
        .ok_or_else(|| MiniError::not_found("No such portal account."))
}

pub fn token(state: &S, acct: &AccountRow) -> MiniResult<String> {
    let item = acct.token_item.as_deref().ok_or_else(|| {
        MiniError::new(ErrorCode::Unauthenticated, "Sign in to this portal again.")
    })?;
    state.vault()?.secret(item, "token")
}

/// Ask the account's portal whether `password` is the account's password. Creates no device or token there. A refusal
/// of the request itself (rate limit, bad token, pending device) is an error, not `false`.
pub async fn verify_password(state: &S, acct: &AccountRow, password: &str) -> MiniResult<bool> {
    validate_recovery_origin(&acct.portal_url)?;
    let answer = credential_post(
        api(&acct.portal_url, "auth/verify-password"),
        Some(token(state, acct)?),
        json_body(&json!({ "password": password })),
    ).await?.into_result()?;
    answer["valid"].as_bool().ok_or_else(|| MiniError::new(ErrorCode::UpstreamError, "The portal gave an unexpected answer."))
}

fn set_status(state: &S, acct: &AccountRow, status: &str) {
    // Compare with what is stored now, not with the row the caller loaded: one refresh makes several calls.
    let current = state
        .cached_account(&acct.id)
        .ok()
        .flatten()
        .map(|a| a.status)
        .unwrap_or_else(|| acct.status.clone());
    if current != status {
        let _ = state.store.account_set_status(&acct.id, status);
        accounts_changed();
        state.emit(Event::new(
            "portal.status",
            json!({ "account": acct.id, "portalUrl": acct.portal_url, "status": status }),
        ));
        if status == "online" {
            state.widgets.back_online(&acct.id);
        }
    }
}

/// Authenticated call to an account's portal. Marks the account offline/online.
pub async fn call(
    state: &S,
    acct: &AccountRow,
    method: &str,
    path: &str,
    body: Option<(Vec<u8>, String)>,
) -> MiniResult<PortalResponse> {
    call_of(Load::Small, state, acct, method, path, body).await
}

async fn call_of(load: Load, state: &S, acct: &AccountRow, method: &str, path: &str, body: Option<(Vec<u8>, String)>) -> MiniResult<PortalResponse> {
    let tok = token(state, acct)?;
    match request_of(load, method, api(&acct.portal_url, path), Some(tok), body).await {
        Ok(r) => {
            set_status(
                state,
                acct,
                if r.status == 401 {
                    "signed_out"
                } else if r.device_pending() {
                    STATUS_PENDING
                } else {
                    "online"
                },
            );
            Ok(r)
        }
        Err(e) => {
            // A call that a sleep cut off says nothing about the portal now.
            if e.code == ErrorCode::UpstreamError && e.message != CUT_BY_SLEEP {
                set_status(state, acct, "offline");
            }
            Err(e)
        }
    }
}

fn validate_recovery_origin(url: &str) -> MiniResult<()> {
    let parsed = reqwest::Url::parse(url).map_err(|_| MiniError::invalid("Enter a valid portal address."))?;
    if !parsed.username().is_empty() || parsed.password().is_some() || parsed.path() != "/" || parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(MiniError::invalid("Use the portal origin without a path or credentials."));
    }
    let local = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && local) {
        return Err(MiniError::invalid("Use HTTPS to recover an account outside this computer."));
    }
    Ok(())
}

#[cfg(test)]
#[test]
fn recovery_origin_rejects_plaintext_remote_userinfo_and_paths() {
    for url in ["https://portal.example.test", "http://127.0.0.1:7420", "http://localhost:7420", "http://[::1]:7420"] {
        assert!(validate_recovery_origin(url).is_ok(), "{url}");
    }
    for url in ["http://example.test", "http://localhost:123@evil.test", "https://user@evil.test", "https://example.test/path", "https://example.test?x=1"] {
        assert!(validate_recovery_origin(url).is_err(), "{url}");
    }
}

#[cfg(test)]
#[tokio::test]
async fn recovery_request_does_not_forward_credentials_to_a_redirect() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    let intended = TcpListener::bind("127.0.0.1:0").unwrap();
    let elsewhere = TcpListener::bind("127.0.0.1:0").unwrap();
    elsewhere.set_nonblocking(true).unwrap();
    let url = format!("http://{}/portal/v1/auth/recover", intended.local_addr().unwrap());
    let other = elsewhere.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let (mut conn, _) = intended.accept().unwrap();
        conn.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        // Take the whole request before answering. The client writes its head and its body
        // separately; closing with the body still unread resets the connection, and the client
        // then reports the reset instead of the redirect it was sent.
        let mut seen = Vec::new();
        let mut buf = [0u8; 1024];
        loop {
            let n = conn.read(&mut buf).unwrap();
            assert!(n > 0, "the request ended early");
            seen.extend_from_slice(&buf[..n]);
            let Some(head) = seen.windows(4).position(|w| w == b"\r\n\r\n") else { continue };
            let length = String::from_utf8_lossy(&seen[..head])
                .lines()
                .filter_map(|line| line.split_once(':'))
                .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
                .and_then(|(_, value)| value.trim().parse::<usize>().ok())
                .expect("the request states its length");
            if seen.len() >= head + 4 + length {
                break;
            }
        }
        write!(conn, "HTTP/1.1 307 Temporary Redirect\r\nLocation: http://{other}/never\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
    });
    let result = credential_post(url, None, json_body(&json!({"code":"synthetic-fixture-only"}))).await;
    server.join().unwrap();
    let refusal = result.err().map(|err| err.message);
    assert!(
        refusal.as_deref().is_some_and(|m| m.contains("does not follow redirects")),
        "expected the redirect to be refused, got {refusal:?}"
    );
    assert!(matches!(elsewhere.accept(), Err(err) if err.kind() == std::io::ErrorKind::WouldBlock));
}

async fn credential_post(url: String, token: Option<String>, body: Option<(Vec<u8>, String)>) -> MiniResult<PortalResponse> {
    let direct = tls::build_agent(ureq::Agent::config_builder().http_status_as_error(false).max_redirects(0)
        .timeout_global(Some(Duration::from_secs(30))).build())?;
    let response = tokio::task::spawn_blocking(move || blocking_request("POST", &url, token.as_deref(), body, direct))
        .await.map_err(|e| MiniError::internal(e.to_string()))??;
    if (300..400).contains(&response.status) {
        return Err(MiniError::invalid("Use the exact Portal address. Mini does not follow redirects with credentials."));
    }
    Ok(response)
}

pub async fn connect(state: &S, body: &Value) -> MiniResult<Value> {
    let url = normalize_url(
        body["portalUrl"]
            .as_str()
            .ok_or_else(|| MiniError::invalid("portalUrl is required"))?,
    )?;
    let email = body["email"]
        .as_str()
        .ok_or_else(|| MiniError::invalid("email is required"))?
        .trim()
        .to_string();
    let password = body["password"]
        .as_str()
        .ok_or_else(|| MiniError::invalid("password is required"))?
        .to_string();
    let device = json!({ "name": hostname(), "os": std::env::consts::OS, "miniVersion": env!("CARGO_PKG_VERSION") });
    let vault = state.vault()?.clone();

    let auth = if let Some(code) = body["recoveryCode"].as_str() {
        if !body["inviteToken"].is_null() || !body["setupCode"].is_null() || body["register"].as_bool() == Some(true) {
            return Err(MiniError::invalid("Recover an existing account without an invite or setup code."));
        }
        validate_recovery_origin(&url)?;
        credential_post(api(&url, "auth/recover"), None, json_body(&json!({ "email": email, "code": code, "password": password })))
            .await?.into_result()?;
        credential_post(api(&url, "auth/login"), None, json_body(&json!({ "email": email, "password": password, "device": device })))
            .await?.into_result()?
    } else if let Some(invite) = body["inviteToken"].as_str() {
        let name = body["name"].as_str().unwrap_or(&email).to_string();
        let r = request(
            "POST",
            api(&url, "auth/register"),
            None,
            json_body(&json!({ "email": email, "name": name, "password": password, "inviteToken": invite, "device": device })),
        )
        .await?;
        if r.status == 409 {
            // Existing user: sign in, then accept the invite.
            let login = request(
                "POST",
                api(&url, "auth/login"),
                None,
                json_body(&json!({ "email": email, "password": password, "device": device })),
            )
            .await?
            .into_result()?;
            let tok = login["token"].as_str().unwrap_or_default().to_string();
            request(
                "POST",
                api(&url, "invites/accept"),
                Some(tok),
                json_body(&json!({ "token": invite })),
            )
            .await?
            .into_result()?;
            login
        } else {
            let registered = r.into_result()?;
            if registered["device"]["id"].as_str().is_some() {
                registered
            } else {
                // Older Portal versions register the user first. Bind Mini to a device session before onboarding proceeds.
                if let Some(token) = registered["token"].as_str() {
                    let _ = request("POST", api(&url, "auth/logout"), Some(token.to_owned()), None).await;
                }
                request("POST", api(&url, "auth/login"), None, json_body(&json!({ "email": email, "password": password, "device": device })))
                    .await?.into_result()?
            }
        }
    } else if body["register"].as_bool().unwrap_or(false) {
        // First-time sign-up on a self-serve portal (or the first operator of a new one).
        let name = body["name"].as_str().unwrap_or(&email).to_string();
        request("POST", api(&url, "auth/register"), None, json_body(&json!({ "email": email, "name": name, "password": password, "setupCode": body["setupCode"] })))
            .await?
            .into_result()?
    } else {
        request(
            "POST",
            api(&url, "auth/login"),
            None,
            json_body(&json!({ "email": email, "password": password, "device": device })),
        )
        .await?
        .into_result()?
    };
    let portal_token = auth["token"].as_str().ok_or_else(|| {
        MiniError::new(ErrorCode::UpstreamError, "Portal did not return a token.")
    })?;
    let user = auth["user"].clone();

    // Reuse the account for the same portal + user.
    let existing = state
        .store
        .account_list()?
        .into_iter()
        .find(|a| a.portal_url == url && a.user["id"] == user["id"]);
    if let Some(old) = existing.as_ref().and_then(|a| a.token_item.clone()) {
        let _ = vault.delete(&old);
    }
    let host = url.split("://").nth(1).unwrap_or(&url).to_string();
    let url_for_item = url.clone();
    let item = {
        let v = vault.clone();
        let it = portal_token_item(
            &format!("Mini portal ({host})"),
            &url_for_item,
            portal_token,
        );
        tokio::task::spawn_blocking(move || v.create(it))
            .await
            .map_err(|e| MiniError::internal(e.to_string()))??
    };
    let item_id = item["id"]
        .as_str()
        .ok_or_else(|| MiniError::internal("Vault did not return an item id."))?
        .to_string();
    let now = now_ms();
    let mut acct = AccountRow {
        id: existing
            .as_ref()
            .map(|a| a.id.clone())
            .unwrap_or_else(|| new_id("acct")),
        portal_url: url,
        user,
        me: json!({ "orgs": [] }),
        status: "online".into(),
        token_item: Some(item_id),
        created_at: existing.as_ref().map(|a| a.created_at).unwrap_or(now),
        updated_at: now,
    };
    let _signing_in = SigningIn::enter(&acct.id);
    state.store.account_upsert(&acct)?;
    if let Ok(me) = refresh_me(state, &acct.id).await {
        acct.me = me;
    }
    // `refresh_me` has set the real status (a device an administrator has not approved yet is `pending_approval`).
    let status = state
        .store
        .account_get(&acct.id)
        .ok()
        .flatten()
        .map(|a| a.status)
        .unwrap_or_else(|| "online".into());
    acct.status = status.clone();
    state.emit(Event::new(
        "portal.status",
        json!({ "account": acct.id, "portalUrl": acct.portal_url, "status": status }),
    ));
    state.log(
        &mini_contract::Actor::User,
        None,
        "account.connected",
        None,
        format!("Connected to {}", acct.portal_url),
        "ok",
        json!({ "account": acct.id }),
        None,
        None,
    );
    record_signin_epochs(state, &acct).await;
    spawn_event_sync(state);
    Ok(account_json(&acct))
}

/// This Mac's name as the Portal knows it (the device it registered).
pub(crate) fn hostname() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .or_else(|| {
            std::fs::read_to_string("/etc/hostname")
                .ok()
                .map(|s| s.trim().to_string())
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Mini".into())
}

// ---------------------------------------------------------------- personal account

/// Where the vault item holding the personal account's password is recorded: `{ "item": <vault item id> }` under `password`.
const PERSONAL_NS: &str = "core:portal-personal";
const PERSONAL_EMAIL: &str = "owner@personal.mini";
const PERSONAL_NAME: &str = "Me";
const PERSONAL_ORG: &str = "Personal";

/// Make the host's own account on its personal portal at `url` usable: sign up as the first operator with `setup_code` when
/// the portal is new, sign in again when the token stopped working, and create its one organization. It asks the portal for
/// `/me` every time, so the caller decides how often. The account has the fixed id that
/// [`mini_store::Store::account_list`] leaves out: the person never sees or manages it.
pub async fn ensure_personal(state: &S, url: &str, setup_code: Option<&str>) -> MiniResult<()> {
    let id = mini_store::PERSONAL_ACCOUNT_ID;
    match state.store.account_get(id)? {
        Some(mut acct) if acct.token_item.is_some() => {
            // The portal takes another loopback port when its own is busy.
            if acct.portal_url != url {
                acct.portal_url = url.to_string();
                acct.updated_at = now_ms();
                state.store.account_upsert(&acct)?;
            }
        }
        other => personal_sign_in(state, url, setup_code, other).await?,
    }
    let me = match refresh_me(state, id).await {
        Ok(me) => me,
        // The session ran out (30 days unused), or the portal's data was removed and it is new again.
        Err(e) if e.code == ErrorCode::Unauthenticated => {
            personal_sign_in(state, url, setup_code, state.store.account_get(id)?).await?;
            refresh_me(state, id).await?
        }
        Err(e) => return Err(e),
    };
    if me["orgs"].as_array().is_none_or(Vec::is_empty) {
        let acct = account(state, id)?;
        call(state, &acct, "POST", "orgs", json_body(&json!({ "name": PERSONAL_ORG }))).await?.into_result()?;
        refresh_me(state, id).await?;
    }
    record_signin_epochs(state, &account(state, id)?).await;
    // Start (or wake) the org event sync: it stands down while there are no accounts, and this one may be the first.
    spawn_event_sync(state);
    Ok(())
}

/// Get a token for the personal account and save the account row. The password is made once and kept in the vault, saved
/// before the sign-up that uses it, so a host that stops in between can still sign in.
async fn personal_sign_in(state: &S, url: &str, setup_code: Option<&str>, existing: Option<AccountRow>) -> MiniResult<()> {
    let vault = state.vault()?.clone();
    let saved = state.store.kv_get(PERSONAL_NS, "password")?.and_then(|v| v["item"].as_str().map(String::from));
    let password = match saved.and_then(|item| vault.secret(&item, "password").ok()) {
        Some(password) => password,
        None => {
            let password = random_token("pw");
            let item = json!({ "name": "Mini personal portal", "kind": "login", "site": url, "username": PERSONAL_EMAIL, "password": password });
            let v = vault.clone();
            let item = tokio::task::spawn_blocking(move || v.create(item)).await.map_err(|e| MiniError::internal(e.to_string()))??;
            let item_id = item["id"].as_str().ok_or_else(|| MiniError::internal("Vault did not return an item id."))?;
            state.store.kv_set(PERSONAL_NS, "password", &json!({ "item": item_id }))?;
            password
        }
    };
    let sign_up = match setup_code {
        Some(code) => {
            let body = json!({ "email": PERSONAL_EMAIL, "name": PERSONAL_NAME, "password": password, "setupCode": code });
            let r = request("POST", api(url, "auth/register"), None, json_body(&body)).await?;
            // 409: the code stays in the portal's start-up output after it was used, and the operator exists.
            if r.status == 409 { None } else { Some(r.into_result()?) }
        }
        None => None,
    };
    let auth = match sign_up {
        Some(auth) => auth,
        None => request("POST", api(url, "auth/login"), None, json_body(&json!({ "email": PERSONAL_EMAIL, "password": password })))
            .await?
            .into_result()?,
    };
    let portal_token = auth["token"].as_str().ok_or_else(|| MiniError::new(ErrorCode::UpstreamError, "Portal did not return a token."))?;
    if let Some(old) = existing.as_ref().and_then(|a| a.token_item.clone()) {
        let _ = vault.delete(&old);
    }
    let item = portal_token_item("Mini personal portal", url, portal_token);
    let item = tokio::task::spawn_blocking(move || vault.create(item)).await.map_err(|e| MiniError::internal(e.to_string()))??;
    let item_id = item["id"].as_str().ok_or_else(|| MiniError::internal("Vault did not return an item id."))?.to_string();
    let now = now_ms();
    let _signing_in = SigningIn::enter(mini_store::PERSONAL_ACCOUNT_ID);
    state.store.account_upsert(&AccountRow {
        id: mini_store::PERSONAL_ACCOUNT_ID.into(),
        portal_url: url.to_string(),
        user: auth["user"].clone(),
        me: existing.as_ref().map(|a| a.me.clone()).unwrap_or_else(|| json!({ "orgs": [] })),
        status: "online".into(),
        token_item: Some(item_id),
        created_at: existing.as_ref().map(|a| a.created_at).unwrap_or(now),
        updated_at: now,
    })
}

pub async fn refresh_me(state: &S, id: &str) -> MiniResult<Value> {
    refresh_me_for(state, id, None).await
}

async fn refresh_me_for(state: &S, id: &str, event_org: Option<&str>) -> MiniResult<Value> {
    let acct = account(state, id)?;
    let me = call(state, &acct, "GET", "me", None).await?.into_result()?;
    // A partial success response cannot establish that a saved workspace or project disappeared.
    fn valid_children(value: &Value, key: &str, check: impl Fn(&Value) -> bool) -> bool {
        value[key].as_array().is_some_and(|children| {
            children
                .iter()
                .all(|child| child["id"].as_str().is_some_and(|id| !id.is_empty()) && check(child))
        })
    }
    if !valid_children(&me, "orgs", |org| {
        valid_children(org, "workspaces", |ws| {
            valid_children(ws, "projects", |_| true)
        })
    }) {
        return Err(MiniError::new(
            ErrorCode::UpstreamError,
            "Portal did not return an account tree.",
        ));
    }
    let mut acct = account(state, id)?;
    let tree_changed = acct.me["orgs"] != me["orgs"];
    acct.me = me;
    let active = if tree_changed {
        reconcile_active(state, &acct)?
    } else {
        None
    };
    let switched = state.store.account_set_me_with_active(
        id,
        &acct.me,
        active.as_ref().map(|(previous, next)| (previous, next)),
    )?;
    accounts_changed();
    if let Some((_, context)) = active.filter(|_| switched) {
        state.emit(Event::new("context.changed", json!({ "context": context })));
    }
    if let Some(org) = event_org {
        state.emit(Event::new(
            "contexts.changed",
            json!({ "account": id, "orgId": org }),
        ));
    } else if tree_changed {
        state.emit(Event::new("contexts.changed", json!({ "account": id })));
    }
    // The published policy and team skills of each org (cached; a failed fetch keeps the old copy).
    crate::orgdata::sync(state, &acct, &acct.me).await;
    // The org model gateways (public summary only), for `ModelCap`.
    crate::portal_gateway::sync(state, &acct, &acct.me).await;
    Ok(acct.me)
}

fn reconcile_active(state: &S, acct: &AccountRow) -> MiniResult<Option<(Context, Context)>> {
    let Some(active) = state
        .store
        .active_get()?
        .filter(|ctx| ctx.account.as_deref() == Some(acct.id.as_str()))
    else {
        return Ok(None);
    };
    if context_known(acct, &active) {
        return Ok(None);
    }
    let mut next = Context {
        project: None,
        ..active.clone()
    };
    if !context_known(acct, &next) {
        let local = match state.store.workspace_list()?.into_iter().next() {
            Some(ws) => ws,
            None => state.create_local_workspace("Personal", None)?,
        };
        next = Context {
            workspace: local.id,
            ..Default::default()
        };
    }
    Ok(Some((active, next)))
}

pub async fn refresh_all(state: &S) {
    // The host calls this at start-up and every ten minutes: the first call also starts the live org event sync.
    spawn_event_sync(state);
    if let Ok(list) = state.store.account_list() {
        for a in list {
            if let Err(e) = refresh_me(state, &a.id).await {
                tracing::info!(account = %a.id, error = %e.message, "portal unavailable; using cached data");
            }
        }
    }
}

pub fn account_json(a: &AccountRow) -> Value {
    json!({ "id": a.id, "portalUrl": a.portal_url, "user": a.user, "status": a.status, "createdAt": a.created_at, "updatedAt": a.updated_at })
}

/// Account entry for `/contexts`: workspace ids are prefixed `acct_…/ws_…`.
pub fn account_tree(a: &AccountRow) -> Value {
    let orgs: Vec<Value> = a.me["orgs"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|o| {
            let workspaces: Vec<Value> = o["workspaces"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .map(|w| {
                    let mut node = json!({
                        "id": format!("{}/{}", a.id, w["id"].as_str().unwrap_or_default()),
                        "portalId": w["id"],
                        "name": w["name"],
                        "role": w["role"],
                        "projects": w["projects"].as_array().cloned().unwrap_or_default().into_iter().map(|p| {
                            let mut project = json!({ "id": p["id"], "name": p["name"], "role": p["role"] });
                            // Another workspace's project this one takes part in, or whom its own is shared with.
                            for key in ["sharedFrom", "sharedWith"] {
                                if !p[key].is_null() { project[key] = p[key].clone(); }
                            }
                            project
                        }).collect::<Vec<_>>(),
                    });
                    if let Some(slug) = w["slug"].as_str() { node["slug"] = json!(slug); }
                    node
                })
                .collect();
            let mut node = json!({ "id": o["id"], "name": o["name"], "role": o["role"], "workspaces": workspaces });
            if let Some(slug) = o["slug"].as_str() { node["slug"] = json!(slug); }
            // How the organisation looks (a colour and a logo), when it has chosen one.
            for key in ["color", "logoSvg"] {
                if let Some(v) = o[key].as_str() { node[key] = json!(v); }
            }
            node
        })
        .collect();
    json!({
        "id": a.id,
        "portalUrl": a.portal_url,
        "status": a.status,
        "user": { "id": a.user["id"], "email": a.user["email"], "name": a.user["name"] },
        "orgs": orgs,
    })
}

/// Is `ctx` a workspace (and project) that this account's cached tree knows?
pub fn context_known(a: &AccountRow, ctx: &Context) -> bool {
    let Some(raw_ws) = ctx.workspace.strip_prefix(&format!("{}/", a.id)) else {
        return false;
    };
    a.me["orgs"].as_array().into_iter().flatten().any(|o| {
        (ctx.org.is_none() || o["id"].as_str() == ctx.org.as_deref())
            && o["workspaces"].as_array().into_iter().flatten().any(|w| {
                w["id"].as_str() == Some(raw_ws)
                    && ctx.project.as_ref().is_none_or(|p| {
                        w["projects"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .any(|x| x["id"].as_str() == Some(p))
                    })
            })
    })
}

pub fn raw_workspace(ctx: &Context) -> Option<String> {
    let acct = ctx.account.as_ref()?;
    ctx.workspace
        .strip_prefix(&format!("{acct}/"))
        .map(String::from)
}

pub async fn disconnect(state: &S, id: &str) -> MiniResult<()> {
    if id == mini_store::PERSONAL_ACCOUNT_ID {
        return Err(MiniError::new(ErrorCode::Forbidden, "The personal account belongs to this Mini and cannot be removed."));
    }
    let acct = account(state, id)?;
    // Remove org-scoped installs from this account first: if one cannot be removed, the account stays signed in.
    let removed: Vec<_> = state
        .store
        .app_list()?
        .into_iter()
        .filter(|a| {
            a.source == format!("portal:{id}")
                || a.scope
                    .id
                    .as_deref()
                    .map(|s| s.starts_with(&format!("{id}/")))
                    .unwrap_or(false)
        })
        .collect();
    // Off the async runtime: each uninstall can wait seconds for the app's terminals to exit. An app that could
    // not be removed keeps the account, so the person can try again (a second try skips what already went).
    let s2 = state.clone();
    let failed: Vec<(String, MiniError)> = tokio::task::spawn_blocking(move || {
        removed
            .into_iter()
            .filter_map(|app| {
                apps::uninstall(&s2, &app.id, &app.scope, false)
                    .err()
                    .map(|e| (app.id, e))
            })
            .collect()
    })
    .await
    .map_err(|e| MiniError::internal(e.to_string()))?;
    if !failed.is_empty() {
        for (app, e) in &failed {
            tracing::warn!(account = id, app = %app, error = %e.message, "disconnect could not remove an app of the account");
        }
        let which = failed
            .iter()
            .map(|(app, e)| format!("{app} ({})", e.message))
            .collect::<Vec<_>>()
            .join("; ");
        return Err(MiniError::new(ErrorCode::Conflict, format!("Some apps from this account could not be removed: {which}. The account was not removed; try again."))
            .with_detail(json!({ "reason": "apps_not_removed", "apps": failed.iter().map(|(app, _)| app.as_str()).collect::<Vec<_>>() })));
    }
    // Every app is gone: sign out at the Portal and delete the token.
    if let Ok(tok) = token(state, &acct) {
        let _ = request(
            "POST",
            api(&acct.portal_url, "auth/logout"),
            Some(tok),
            json_body(&json!({})),
        )
        .await;
    }
    if let (Some(item), Some(v)) = (&acct.token_item, state.vault.as_ref()) {
        let _ = v.delete(item);
    }
    state.store.account_delete(id)?;
    state.forget_team_folders(id)?;
    forget_reads(state, id);
    invalidate_catalog_cache(state);
    accounts_changed();
    crate::orgdata::forget_account(state, id);
    crate::portal_gateway::forget_account(state, id);
    state.live_entries.forget_all(state);
    forget_event_sync(state, id);
    let ctx = state.current_context()?;
    if ctx.account.as_deref() == Some(id) {
        state.store.active_set(&Context {
            workspace: String::new(),
            ..Default::default()
        })?;
        let ws = state.store.workspace_list()?.into_iter().next();
        let next = match ws {
            Some(w) => w,
            None => state.create_local_workspace("Personal", None)?,
        };
        let c = Context {
            workspace: next.id,
            ..Default::default()
        };
        state.store.active_set(&c)?;
        state.emit(Event::new("context.changed", json!({ "context": c })));
    }
    state.emit(Event::new(
        "portal.status",
        json!({ "account": id, "status": "removed" }),
    ));
    Ok(())
}

// ---------------------------------------------------------------- proxy and capability

pub async fn proxy(
    state: &S,
    account_id: &str,
    method: &str,
    path: &str,
    query: Option<&str>,
    body: Option<(Vec<u8>, String)>,
) -> MiniResult<PortalResponse> {
    if path.split('/').any(|s| s == "..") {
        return Err(MiniError::invalid("Invalid portal path."));
    }
    if dedicated_progress_transport_path(path) {
        return Err(MiniError::not_found("Agent progress needs its dedicated transport."));
    }
    if credential_path(path) {
        return Err(MiniError::not_found("Sign-in and passwords go through Settings, not the portal proxy."));
    }
    let acct = account(state, account_id)?;
    let full = match query {
        Some(q) if !q.is_empty() => format!("{path}?{q}"),
        _ => path.to_string(),
    };
    write_through(state, &acct, method, &full, body).await
}

/// [`call`] for what a person, an app or an agent run asked for: a write also drops the kept reads, and one that read
/// messages tells the shell's inbox.
pub async fn write_through(state: &S, acct: &AccountRow, method: &str, path: &str, body: Option<(Vec<u8>, String)>) -> MiniResult<PortalResponse> {
    // Any write to the account's portal, by any app or the shell, may change what a kept read said (portal_reads.rs).
    // Dropped before the write and again after it, so a read that lands while the write is in flight is not kept stale.
    let write = !method.eq_ignore_ascii_case("GET") && !method.eq_ignore_ascii_case("HEAD");
    if write {
        forget_reads(state, &acct.id);
    }
    let r = call(state, acct, method, path, body).await;
    if write {
        forget_reads(state, &acct.id);
    }
    // Reading a conversation or a task's comments reads their inbox rows on the portal, which sends no event for it: tell the
    // shell to count again.
    if write && reads_inbox_rows(path.split('?').next().unwrap_or(path)) && r.as_ref().is_ok_and(|r| r.status < 300) {
        state.emit(Event::new("inbox.read", json!({ "account": acct.id })));
    }
    r
}

/// `…/conversations/{id}/read`, for a person or for an org, and `tasks/{id}/comments/read`.
fn reads_inbox_rows(path: &str) -> bool {
    let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
    matches!(parts[..], [.., "conversations", _, "read"] | ["tasks", _, "comments", "read"])
}

#[cfg(test)]
#[test]
fn only_reading_what_people_wrote_tells_the_inbox() {
    for p in ["orgs/org_1/conversations/conv_1/read", "/tasks/tsk_1/comments/read"] {
        assert!(reads_inbox_rows(p), "{p}");
    }
    for p in ["orgs/org_1/notifications/n_1/read", "orgs/org_1/conversations/conv_1/messages", "conversations/read", "tasks/tsk_1/comments", "tasks/tsk_1/comments/tcm_1/reactions"] {
        assert!(!reads_inbox_rows(p), "{p}");
    }
}

/// Drop every `portal.api` read kept for an account (portal_reads.rs).
pub fn forget_reads(state: &crate::state::HostState, account_id: &str) {
    if let Ok(mut reads) = state.portal_reads.lock() {
        reads.forget_account(account_id);
    }
}

/// Reserve the progress namespace rather than letting the Host's catch-all audience inherit it.
fn dedicated_progress_transport_path(path: &str) -> bool {
    let route = path.split('?').next().unwrap_or("");
    let mut parts = route.split('/').filter(|s| !s.is_empty() && *s != ".");
    matches!((parts.next(), parts.next(), parts.next()), (Some("projects"), Some(_), Some("agent-progress")))
}

/// The portal's `auth/…` routes take or change the account's password and sign sessions in and out. An app with
/// `portal.api` holds the account's token, so through the proxy it could test passwords against the account's
/// sign-in budget or change the password; only the host's own account endpoints call these.
fn credential_path(path: &str) -> bool {
    let route = path.split('?').next().unwrap_or("");
    route.split('/').find(|s| !s.is_empty() && *s != ".").is_some_and(|s| s.eq_ignore_ascii_case("auth"))
}

#[cfg(test)]
#[test]
fn proxy_refuses_credential_routes() {
    for p in ["auth/password", "/auth/verify-password", "./auth/logout", "AUTH/login", "auth"] {
        assert!(credential_path(p), "{p}");
    }
    for p in ["me", "orgs/o1/auth-settings", "author/x", "projects/p/auth"] {
        assert!(!credential_path(p), "{p}");
    }
}

/// Change the account's password on its portal. The portal checks `current` against its sign-in budget and signs
/// out every other session of the account; this computer's token stays valid, so nothing here needs to change.
pub async fn change_password(state: &S, account_id: &str, current: &str, new_password: &str) -> MiniResult<Value> {
    let acct = account(state, account_id)?;
    validate_recovery_origin(&acct.portal_url)?;
    credential_post(
        api(&acct.portal_url, "auth/password"),
        Some(token(state, &acct)?),
        json_body(&json!({ "currentPassword": current, "newPassword": new_password })),
    ).await?.into_result()
}

// ---------------------------------------------------------------- who writes (`via`, `viaApp`)

/// The host's word on who wrote a task or a message that reaches the portal through an app: the portal's `via` (shown as
/// "by ...", and what makes a bot treat the words as someone else's) and `viaApp` (the app's id, for its owner's per-app rule).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stamp {
    pub via: String,
    pub via_app: Option<String>,
}

/// Who writes through `caller_app`'s portal access for `actor`, from what the host verified (the token), never from the request.
/// `None`: the request's own `via` stands. That is the person (the shell, the CLI), or a first-party app writing for the person or
/// on its own; first-party code names any app or agent it writes for from the verified actor itself, and the host checks that too.
/// Anything else is stamped: a third-party app is always the writer (whatever it says, for whoever it acts), an agent run is
/// "Mini agent", an external agent its name, and an app another app's worker writes for is that app.
pub fn writer_stamp(state: &S, actor: &Actor, caller_app: Option<&str>) -> Option<Stamp> {
    let app = |id: &str| Stamp {
        via: id.chars().take(60).collect(),
        via_app: Some(id.to_string()),
    };
    let first = caller_app.is_some_and(|id| {
        apps::find_app(state, id)
            .ok()
            .flatten()
            .is_some_and(|a| apps::is_first_party(&a))
    });
    match (caller_app, actor) {
        (None, Actor::User | Actor::System) => None,
        // no app named: only an agent or external agent with a token of its own (no app's say to trust)
        (None, Actor::Agent { .. }) => Some(Stamp {
            via: "Mini agent".into(),
            via_app: None,
        }),
        (None, Actor::External { name, .. }) => Some(Stamp {
            via: fit_via(name, "An agent"),
            via_app: None,
        }),
        (None, Actor::App { app_id }) => Some(app(app_id)),
        (Some(id), _) if !first => Some(app(id)),
        (Some(_), Actor::User | Actor::System) => None,
        (Some(id), Actor::App { app_id }) if app_id == id => None,
        (Some(_), Actor::App { app_id }) => Some(app(app_id)),
        (Some(_), Actor::Agent { .. }) => Some(Stamp {
            via: "Mini agent".into(),
            via_app: None,
        }),
        (Some(_), Actor::External { name, .. }) => Some(Stamp {
            via: fit_via(name, "An agent"),
            via_app: None,
        }),
    }
}

/// At most 60 characters with no control characters (the portal's limit for `via`), or `empty` when nothing is left.
fn fit_via(s: &str, empty: &str) -> String {
    let t: String = s
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .trim()
        .chars()
        .take(60)
        .collect();
    let t = t.trim().to_string();
    if t.is_empty() {
        empty.to_string()
    } else {
        t
    }
}

/// What kind of portal write a request is, when it carries a writer: a task (new, changed, commented on) or a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Written {
    Task,
    Message,
}

/// The writes whose body names its writer, by method and path segments (`portal/v1/` already off, no query).
pub fn written(method: &str, path: &str) -> Option<Written> {
    let segs: Vec<&str> = path
        .split('?')
        .next()
        .unwrap_or_default()
        .split('/')
        .filter(|s| !s.is_empty() && *s != ".")
        .collect();
    match (method.to_ascii_uppercase().as_str(), segs.as_slice()) {
        ("POST", ["workspaces", _, "tasks"])
        | ("POST", ["projects", _, "tasks"])
        | ("PATCH", ["tasks", _])
        | ("POST", ["tasks", _, "comments" | "move" | "request-approval" | "approve" | "reject"]) => {
            Some(Written::Task)
        }
        ("POST", ["orgs", _, "conversations", _, "messages"]) => Some(Written::Message),
        _ => None,
    }
}

/// Put the host's word in a write's JSON body, replacing whatever the request said: `via` always, `viaApp` on tasks only (a
/// message has no `viaApp`). A body that is not a JSON object is refused rather than sent without it.
pub fn stamp_body(body: &mut Value, kind: Written, stamp: &Stamp) -> MiniResult<()> {
    let Some(o) = body.as_object_mut() else {
        return Err(MiniError::invalid(
            "A write to the portal through an app sends a JSON object.",
        ));
    };
    o.insert("via".into(), json!(stamp.via));
    match (kind, &stamp.via_app) {
        (Written::Task, Some(a)) => {
            o.insert("viaApp".into(), json!(a));
        }
        _ => {
            o.remove("viaApp");
        }
    }
    Ok(())
}

/// The portal route that signs the person out everywhere else (`POST /me/sessions/revoke-others`). Only the person does
/// that, from Settings in the shell: no app or agent reaches it through the host, whatever it was granted. The password
/// route (`POST /auth/password`) needs no entry here: [`proxy`] refuses every `auth/…` path, for apps and the shell alike
/// ([`credential_path`]), and Settings changes a password through the host's own account endpoint ([`change_password`]).
/// The path is judged the way a server could read it: cut at `?`, empty and `.` segments dropped, percent-decoded,
/// lowercased. Every method is refused, so a route added beside this one later is not open by accident.
pub fn app_blocked(_method: &str, path: &str) -> bool {
    let segs: Vec<String> = path
        .split('?')
        .next()
        .unwrap_or_default()
        .split('/')
        .map(|s| percent_decode(s).to_lowercase())
        .filter(|s| !s.is_empty() && s != ".")
        .collect();
    let segs: Vec<&str> = segs.iter().map(String::as_str).collect();
    matches!(segs.as_slice(), ["me", "sessions", "revoke-others"])
}

/// The refusal for [`app_blocked`], the same from the proxy and from `portal.api`.
pub fn app_blocked_error() -> MiniError {
    MiniError::forbidden("Apps cannot sign you out elsewhere. Do that in Settings › Accounts.")
        .with_detail(json!({ "reason": "portal_account_route" }))
}

/// `%41` → `A`. A `%` that is not followed by two hex digits stays as it is.
pub(crate) fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
        match (b[i], b.get(i + 1).copied().and_then(hex), b.get(i + 2).copied().and_then(hex)) {
            (b'%', Some(h), Some(l)) => {
                out.push(h * 16 + l);
                i += 3;
            }
            (c, _, _) => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `portal.api` `peopleHere`: the teammates' windows heard from in the workspace or project the call works in (people_here.rs).
/// Only the place the person is in, and only what the Portal sent their account: it shares a place's presence with those who see it.
fn people_here(state: &S, c: &mini_contract::Context) -> MiniResult<CapOutput> {
    let (Some(account), Some(org)) = (c.account.as_deref(), c.org.as_deref()) else {
        return Err(MiniError::invalid("This is a personal workspace, so there is no team here."));
    };
    let workspace = c.workspace.strip_prefix(account).and_then(|w| w.strip_prefix('/')).unwrap_or(&c.workspace);
    let here = state.people_here.lock().map_err(|_| MiniError::new(ErrorCode::Internal, "Who is here could not be read."))?;
    Ok(CapOutput::Json(json!({
        "listeningSince": here.listening_since(account, org),
        "windows": here.windows(account, org, workspace, c.project.as_deref(), now_ms()),
    })))
}

/// `portal.api` `openItems`: the items Mini's own window shows now that are in the workspace or project the call works in, the one the
/// person was in last first. The window says so itself (`PUT /remote/shell-state`), and says nothing while it is locked. A window on a
/// phone is another one, and is not asked. `known` is false when no window has said anything lately.
fn open_items(state: &S, c: &mini_contract::Context) -> MiniResult<CapOutput> {
    let (Some(account), Some(org)) = (c.account.as_deref(), c.org.as_deref()) else {
        return Err(MiniError::invalid("This is a personal workspace, so there is no team here."));
    };
    let shown = state.remote.shared_on_show(now_ms());
    let here = |v: &&Value| v["account"] == account && v["org"] == org && v["workspace"] == c.workspace.as_str() && v["project"].as_str() == c.project.as_deref();
    let items: Vec<Value> = shown.iter().flatten().filter(here)
        .map(|v| json!({ "app": v["app"], "view": v["view"], "key": v["key"], "title": v["title"], "front": v["front"] == true })).collect();
    Ok(CapOutput::Json(json!({ "known": shown.is_some(), "items": items })))
}

/// `portal.api/request {account?, method?, path, query?, body?}` → `{status, body}`.
pub async fn cap_request(state: &S, call: CapCall) -> MiniResult<CapOutput> {
    if call.op == "peopleHere" {
        return people_here(state, &call.context);
    }
    if call.op == "openItems" {
        return open_items(state, &call.context);
    }
    if call.op != "request" {
        return Err(MiniError::not_found(format!(
            "portal.api has no operation {}.",
            call.op
        )));
    }
    let a = &call.args;
    let account_id = a["account"]
        .as_str()
        .map(String::from)
        .or(call.context.account.clone())
        .or_else(|| {
            state
                .store
                .account_list()
                .ok()
                .and_then(|l| l.first().map(|x| x.id.clone()))
        })
        .ok_or_else(|| MiniError::invalid("No portal account is connected."))?;
    let method = a["method"].as_str().unwrap_or("GET").to_ascii_uppercase();
    let method = method.as_str();
    // the path as sent is the path judged below: empty and `.` segments go
    let path: String = a["path"]
        .as_str()
        .ok_or_else(|| MiniError::invalid("path is required"))?
        .split('/')
        .filter(|s| !s.is_empty() && *s != ".")
        .collect::<Vec<_>>()
        .join("/");
    let path = path.as_str();
    if app_blocked(method, path) {
        return Err(app_blocked_error());
    }
    let query = match &a["query"] {
        Value::Object(m) => Some(
            m.iter()
                .map(|(k, v)| {
                    format!(
                        "{}={}",
                        enc(k),
                        enc(&v
                            .as_str()
                            .map(String::from)
                            .unwrap_or_else(|| v.to_string()))
                    )
                })
                .collect::<Vec<_>>()
                .join("&"),
        ),
        Value::String(s) => Some(s.clone()),
        _ => None,
    };
    let mut body = a["body"].clone();
    // a task or message written through an app names its writer by the host's word, never the app's
    if let (Some(kind), Some(stamp)) = (
        written(method, path),
        writer_stamp(state, &call.actor, call.app_id.as_deref()),
    ) {
        stamp_body(&mut body, kind, &stamp)?;
    }
    let body = if body.is_null() {
        None
    } else {
        json_body(&body)
    };
    // `maxAgeMs` on a GET: an answer this host got for this app, account, session, context and path no longer ago than
    // that may be given again (portal_reads.rs). Without it the portal is always asked.
    let max_age = match a.get("maxAgeMs") {
        None | Some(Value::Null) => 0,
        Some(v) => v
            .as_u64()
            .filter(|n| *n <= crate::portal_reads::MAX_AGE_MS)
            .ok_or_else(|| {
                MiniError::invalid(format!(
                    "maxAgeMs is a number of milliseconds from 0 to {}.",
                    crate::portal_reads::MAX_AGE_MS
                ))
            })?,
    };
    let read_key = if max_age > 0 && method == "GET" {
        let acct = account(state, &account_id)?;
        let session = crate::portal_reads::session_of(&token(state, &acct)?);
        Some(crate::portal_reads::ReadKey {
            app: call.app_id.clone().unwrap_or_default(),
            account: account_id.clone(),
            session,
            org: call.context.org.clone(),
            workspace: call.context.workspace.clone(),
            project: call.context.project.clone(),
            target: match &query {
                Some(q) if !q.is_empty() => format!("{path}?{q}"),
                _ => path.to_string(),
            },
        })
    } else {
        None
    };
    // The account's write count before asking: a read that a write overtook is not kept (portal_reads.rs).
    let mut generation = 0;
    if let Some(key) = &read_key {
        let hit = state.portal_reads.lock().ok().and_then(|mut r| {
            generation = r.generation(&key.account);
            r.get(key, max_age)
        });
        if let Some(hit) = hit {
            return Ok(CapOutput::Json(json!({ "status": hit.status, "body": hit.body, "cached": true, "ageMs": hit.age_ms })));
        }
    }
    let r = proxy(state, &account_id, method, path, query.as_deref(), body).await?;
    let body = if r.content_type.contains("json") {
        r.json()
    } else {
        Value::String(String::from_utf8_lossy(&r.body).into_owned())
    };
    if let Some(key) = read_key {
        if let Ok(mut reads) = state.portal_reads.lock() {
            reads.put(key, generation, r.status, body.clone(), r.body.len());
        }
    }
    Ok(CapOutput::Json(json!({ "status": r.status, "body": body })))
}

/// The organization's settings for `app_id` in `ctx` (`GET /orgs/{o}/apps/{app}/config`), reduced to what an app needs:
/// `{appId, orgId, level, values, sources, fetchedAt, stale}`. The last good answer is cached, so a Dashboard
/// opened offline still shows the team's layout (`stale: true`). Outside an org, or when the app declares no
/// organization settings, `values` is empty.
pub async fn org_config(state: &S, ctx: &Context, app_id: &str) -> MiniResult<Value> {
    let empty = |org: Option<&str>| json!({ "appId": app_id, "orgId": org, "level": null, "values": {}, "sources": {}, "fetchedAt": null, "stale": false });
    let (Some(account), Some(org)) = (ctx.account.as_deref(), ctx.org.as_deref()) else {
        return Ok(empty(None));
    };
    let key = format!(
        "{account}:{org}:{app_id}:{}:{}",
        ctx.workspace,
        ctx.project.as_deref().unwrap_or("")
    );
    let mut params: Vec<String> = Vec::new();
    if let Some(w) = raw_workspace(ctx) {
        params.push(format!("workspace={}", enc(&w)));
    }
    if let Some(p) = &ctx.project {
        params.push(format!("project={}", enc(p)));
    }
    let path = format!(
        "orgs/{}/apps/{}/config{}",
        enc(org),
        enc(app_id),
        if params.is_empty() {
            String::new()
        } else {
            format!("?{}", params.join("&"))
        }
    );
    let acct = self::account(state, account)?;
    let fresh = match call(state, &acct, "GET", &path, None).await {
        Ok(r) if r.ok() => Some(r.json()),
        // The portal does not know the app's settings (it declares none, or is not listed for the org): nothing configured.
        Ok(r) if r.status == 404 => return Ok(empty(Some(org))),
        _ => None,
    };
    if let Some(v) = fresh {
        let out = json!({
            "appId": app_id, "orgId": org, "level": v["level"], "values": v["values"], "sources": v["sources"],
            "fetchedAt": now_ms(), "stale": false,
        });
        let unchanged = state
            .store
            .kv_get("core:orgconfig", &key)
            .ok()
            .flatten()
            .is_some_and(|prev| {
                prev["level"] == out["level"]
                    && prev["values"] == out["values"]
                    && prev["sources"] == out["sources"]
            });
        if !unchanged {
            let _ = state.store.kv_set("core:orgconfig", &key, &out);
        }
        return Ok(out);
    }
    match state.store.kv_get("core:orgconfig", &key)? {
        Some(mut cached) => {
            cached["stale"] = json!(true);
            Ok(cached)
        }
        None => Ok(
            json!({ "appId": app_id, "orgId": org, "level": null, "values": {}, "sources": {}, "fetchedAt": null, "stale": true }),
        ),
    }
}

pub fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// ---------------------------------------------------------------- catalog, downloads, templates

const PORTAL_CATALOG_FRESH: Duration = Duration::from_secs(15);
const PORTAL_CATALOG_STALE: Duration = Duration::from_secs(600);
const PORTAL_CATALOG_CACHE_MAX: usize = 64;

/// Portal listings for the catalog, normalized to the host listing shape.
#[derive(Default)]
pub(crate) struct CatalogRead {
    pub entries: Vec<Value>,
    pub checked_accounts: BTreeSet<String>,
}

/// Drop cached portal catalog snapshots (called on account changes, publish, SSE `catalog.changed`, or `?refresh=1`).
///
/// The count goes up before anything is dropped: an answer asked for before this moment is older than what the drop is
/// about, and `store_catalog_cache` (and the catalog body in api.rs) leaves it out by that count.
pub(crate) fn invalidate_catalog_cache(state: &crate::state::HostState) {
    state.caches.portal_catalog_drops.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    if let Ok(mut cache) = state.caches.portal_catalog.write() {
        cache.clear();
    }
    if let Ok(mut body) = state.caches.catalog_swr_body.write() {
        *body = None;
    }
    state.caches.portal_catalog_gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
}

fn catalog_path_for(acct: &AccountRow, ctx: &Context, q: Option<&str>) -> String {
    let mut params: Vec<String> = Vec::new();
    if ctx.account.as_deref() == Some(acct.id.as_str()) {
        if let Some(o) = &ctx.org {
            params.push(format!("org={}", enc(o)));
        }
        if let Some(w) = raw_workspace(ctx) {
            params.push(format!("workspace={}", enc(&w)));
        }
        if let Some(p) = &ctx.project {
            params.push(format!("project={}", enc(p)));
        }
    }
    if let Some(q) = q.filter(|q| !q.is_empty()) {
        params.push(format!("q={}", enc(q)));
    }
    if params.is_empty() {
        "catalog".to_string()
    } else {
        format!("catalog?{}", params.join("&"))
    }
}

fn parse_catalog_items(acct_id: &str, resp: &Value) -> Option<Vec<Value>> {
    let items = resp.as_array().or_else(|| resp["items"].as_array())?;
    let mut out = Vec::with_capacity(items.len());
    for it in items {
        let manifest = it.get("manifest").cloned().unwrap_or(Value::Null);
        let pid = it["packageId"]
            .as_str()
            .or(it["id"].as_str())
            .or(manifest["id"].as_str())
            .unwrap_or_default()
            .to_string();
        if pid.is_empty() {
            continue;
        }
        let scope_kind = it["scopeKind"]
            .as_str()
            .or(it["scope"]["kind"].as_str())
            .or(it["scope_kind"].as_str())
            .unwrap_or("public");
        let scope_id = it
            .get("scopeId")
            .cloned()
            .or_else(|| it["scope"].get("id").cloned())
            .unwrap_or(Value::Null);
        let mut entry = json!({
            "packageId": pid,
            "version": it["version"].as_str().or(manifest["version"].as_str()).unwrap_or_default(),
            "name": it["name"].as_str().or(manifest["name"].as_str()).unwrap_or(&pid),
            "publisher": publisher_name(it.get("publisher")).or_else(|| publisher_name(manifest.get("publisher"))).unwrap_or_default(),
            "description": it["description"].as_str().or(manifest["description"].as_str()).unwrap_or_default(),
            "icon": it.get("icon").or_else(|| it.get("iconSvg")).cloned().unwrap_or(Value::Null),
            "category": it["category"].as_str().or(manifest["category"].as_str()).unwrap_or("other"),
            "scopeKind": scope_kind,
            "scopeId": scope_id,
            "availability": it["availability"].as_str().unwrap_or("available"),
            "sha256": it.get("sha256").cloned().unwrap_or(Value::Null),
            "manifest": manifest,
            "source": format!("portal:{acct_id}"),
        });
        if let Some(rollout) = it.get("rollout") {
            entry["rollout"] = rollout.clone();
        }
        // shared with chosen people, not with everyone there
        if it["forPeople"] == true {
            entry["forPeople"] = json!(true);
        }
        // The maker's own words, for the offer of an update. Only text, and no longer than a package may write it.
        let said = |key: &str, max: usize| it["listing"][key].as_str().map(|t| t.chars().take(max).collect::<String>());
        let (summary, whats_new) = (said("summary", crate::listing::SUMMARY_MAX), said("whatsNew", crate::listing::WHATS_NEW_MAX));
        if summary.is_some() || whats_new.is_some() {
            entry["listing"] = json!({ "summary": summary, "whatsNew": whats_new });
        }
        // versions the portal operator blocked (version and `blockedAt` only); `updates::decorate` marks an installed copy on one
        let blocked: Vec<Value> = it["blockedVersions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|b| Some(json!({"version": b["version"].as_str()?, "blockedAt": b["blockedAt"].as_i64()})))
            .collect();
        if !blocked.is_empty() {
            entry["blockedVersions"] = json!(blocked);
        }
        out.push(entry);
    }
    Some(out)
}

/// How often the snapshots were dropped so far: read it before asking a portal, and hand it to `store_catalog_cache`.
pub(crate) fn catalog_drops(state: &crate::state::HostState) -> u64 {
    state.caches.portal_catalog_drops.load(std::sync::atomic::Ordering::SeqCst)
}

/// Keeps a portal's answer, unless the snapshots were dropped after it was asked for: two apps shared one right after the
/// other would leave the list without the second until the snapshot aged.
fn store_catalog_cache(state: &crate::state::HostState, key: (String, String), entries: Vec<Value>, drops: u64) {
    let Ok(mut cache) = state.caches.portal_catalog.write() else { return };
    if catalog_drops(state) != drops {
        return;
    }
    if cache.len() >= PORTAL_CATALOG_CACHE_MAX && !cache.contains_key(&key) {
        if let Some(oldest) = cache.iter().min_by_key(|(_, (at, _))| *at).map(|(k, _)| k.clone()) {
            cache.remove(&oldest);
        }
    }
    cache.insert(key, (std::time::Instant::now(), entries));
    state.caches.portal_catalog_gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
}

async fn fetch_account_catalog(state: &S, acct: &AccountRow, path: &str, strict: bool) -> MiniResult<Option<Vec<Value>>> {
    let drops = catalog_drops(state);
    let resp = match call(state, acct, "GET", path, None).await {
        Ok(r) if r.ok() => r.json(),
        Ok(r) if strict => r.into_result()?,
        Err(e) if strict => {
            if e.code == ErrorCode::UpstreamError {
                return Err(MiniError::new(
                    ErrorCode::UpstreamError,
                    "Mini couldn’t check this app’s Portal for updates. The installed app is unchanged.",
                )
                .with_detail(json!({"reason": "portal_catalog_unavailable"})));
            }
            return Err(e);
        }
        _ => return Ok(None),
    };
    let Some(entries) = parse_catalog_items(&acct.id, &resp) else {
        return Ok(None);
    };
    store_catalog_cache(state, (acct.id.clone(), path.to_string()), entries.clone(), drops);
    Ok(Some(entries))
}

/// Strictly live (always fetches fresh from portals, concurrently across accounts) and populates the SWR cache.
pub(crate) async fn catalog(state: &S, ctx: &Context, q: Option<&str>) -> CatalogRead {
    catalog_entries(state, ctx, q, None, false).await.unwrap_or_default()
}

/// Interactive SWR catalog read: serves fresh/stale cached per-account snapshots in <1 ms, refreshes stale snapshots
/// in the background (emitting `catalog.changed` only on diff), and fetches cold accounts concurrently.
pub(crate) async fn catalog_swr(state: &S, ctx: &Context, q: Option<&str>) -> CatalogRead {
    catalog_entries(state, ctx, q, None, true).await.unwrap_or_default()
}

/// For a manual update of a Portal-installed package, check only its recorded source and surface
/// a failed check instead of treating an unreachable catalogue as an empty one.
pub(crate) async fn catalog_for_update(state: &S, ctx: &Context, account_id: &str) -> MiniResult<Vec<Value>> {
    Ok(catalog_entries(state, ctx, None, Some(account_id), false).await?.entries)
}

async fn catalog_entries(
    state: &S,
    ctx: &Context,
    q: Option<&str>,
    only_account: Option<&str>,
    allow_swr: bool,
) -> MiniResult<CatalogRead> {
    let accounts = match only_account {
        Some(id) => vec![account(state, id)?],
        None => state.cached_accounts()?.as_ref().clone(),
    };
    if accounts.is_empty() {
        return Ok(CatalogRead::default());
    }
    let strict = only_account.is_some();
    let mut cached_slots: Vec<Option<(String, Vec<Value>)>> = vec![None; accounts.len()];
    let mut to_fetch: Vec<(usize, AccountRow, String)> = Vec::new();
    let now = std::time::Instant::now();

    for (idx, acct) in accounts.into_iter().enumerate() {
        let path = catalog_path_for(&acct, ctx, q);
        if allow_swr && !strict {
            let key = (acct.id.clone(), path.clone());
            let hit = state
                .caches
                .portal_catalog
                .read()
                .ok()
                .and_then(|c| c.get(&key).cloned());
            if let Some((at, entries)) = hit {
                let age = now.saturating_duration_since(at);
                if age <= PORTAL_CATALOG_FRESH {
                    cached_slots[idx] = Some((acct.id, entries));
                    continue;
                }
                if age <= PORTAL_CATALOG_STALE {
                    // Serve stale snapshot immediately and revalidate once in the background.
                    let should_spawn = state
                        .caches
                        .portal_catalog_refreshing
                        .lock()
                        .map(|mut set| set.insert(key.clone()))
                        .unwrap_or(false);
                    if should_spawn {
                        let st = state.clone();
                        let acct_bg = acct.clone();
                        let path_bg = path.clone();
                        let prev = entries.clone();
                        tokio::spawn(async move {
                            if let Ok(Some(fresh)) = fetch_account_catalog(&st, &acct_bg, &path_bg, false).await {
                                if fresh != prev {
                                    st.emit(Event::new(
                                        "catalog.changed",
                                        json!({ "workspace": "", "installed": [], "suggested": [], "account": acct_bg.id, "reason": "portal.swr" }),
                                    ));
                                }
                            }
                            if let Ok(mut set) = st.caches.portal_catalog_refreshing.lock() {
                                set.remove(&key);
                            }
                        });
                    }
                    cached_slots[idx] = Some((acct.id, entries));
                    continue;
                }
            }
        }
        to_fetch.push((idx, acct, path));
    }

    // Fetch all uncached (or live-requested) portals concurrently instead of serially.
    let futs = to_fetch.into_iter().map(|(idx, acct, path)| async move {
        let res = fetch_account_catalog(state, &acct, &path, strict).await;
        (idx, acct.id, res)
    });
    let fetched = futures_util::future::join_all(futs).await;

    let mut out = CatalogRead::default();
    let mut fetched_map: HashMap<usize, (String, Vec<Value>)> = HashMap::with_capacity(fetched.len());
    for (idx, acct_id, res) in fetched {
        if let Some(entries) = res? {
            fetched_map.insert(idx, (acct_id, entries));
        }
    }

    for (idx, slot) in cached_slots.into_iter().enumerate() {
        if let Some((acct_id, entries)) = slot {
            out.checked_accounts.insert(acct_id);
            out.entries.extend(entries);
        } else if let Some((acct_id, entries)) = fetched_map.remove(&idx) {
            out.checked_accounts.insert(acct_id);
            out.entries.extend(entries);
        }
    }
    Ok(out)
}

pub async fn download(
    state: &S,
    account_id: &str,
    package_id: &str,
    version: Option<&str>,
) -> MiniResult<Vec<u8>> {
    let acct = account(state, account_id)?;
    let pid = enc(package_id);
    let version = match version {
        Some(v) => v.to_string(),
        None => {
            let info = call(state, &acct, "GET", &format!("packages/{pid}"), None)
                .await?
                .into_result()?;
            info["latestVersion"]
                .as_str()
                .or(info["version"].as_str())
                .or(info["versions"][0]["version"].as_str())
                .ok_or_else(|| MiniError::not_found("The portal has no version of that package."))?
                .to_string()
        }
    };
    let r = call_of(
        Load::Package,
        state,
        &acct,
        "GET",
        &format!("packages/{pid}/versions/{}/download", enc(&version)),
        None,
    )
    .await?;
    if !r.ok() {
        return Err(r.into_result().unwrap_err());
    }
    Ok(r.body)
}

/// Catalog entries carry the publisher's display name; portals may send a string or `{id, name}`.
fn publisher_name(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.clone()),
        Value::Object(o) => o
            .get("name")
            .or_else(|| o.get("id"))
            .and_then(Value::as_str)
            .map(String::from),
        _ => None,
    }
}

/// On switch to a portal workspace: install `required` template apps, remember the suggested ones.
pub async fn apply_templates(state: &S, ctx: &Context) -> MiniResult<Value> {
    let (Some(acct_id), Some(org)) = (ctx.account.clone(), ctx.org.clone()) else {
        return Ok(json!({ "installed": [], "suggested": [] }));
    };
    let acct = account(state, &acct_id)?;
    let ws = raw_workspace(ctx).unwrap_or_default();
    let resp = call(
        state,
        &acct,
        "GET",
        &format!(
            "orgs/{}/templates/effective?workspace={}",
            enc(&org),
            enc(&ws)
        ),
        None,
    )
    .await?
    .into_result()?;
    let items = resp
        .as_array()
        .cloned()
        .or_else(|| resp["items"].as_array().cloned())
        .unwrap_or_default();
    let scope = Scope {
        kind: ScopeKind::Workspace,
        id: Some(ctx.workspace.clone()),
    };
    let mut installed = Vec::new();
    let mut suggested = Vec::new();
    for it in items {
        let Some(pid) = it["packageId"].as_str() else {
            continue;
        };
        if it["required"].as_bool().unwrap_or(false) {
            let present = apps::visible_app(state, ctx, pid)?.is_some();
            if present {
                continue;
            }
            // Mini's own ids (`dev.mini.*`) never install from a portal: the template asks for the app, and Mini supplies it from
            // the bundled catalogue (apps::check_namespace). Everything else comes from the portal, as before.
            let fetched = if mini_contract::namespace::id_is_reserved(pid) {
                apps::local_package_bytes(pid).map(|b| (b, "local".to_string()))
            } else {
                download(state, &acct_id, pid, it["version"].as_str())
                    .await
                    .map(|b| (b, format!("portal:{acct_id}")))
            };
            match fetched {
                Ok((bytes, source)) => match apps::parse_package(bytes) {
                    // Outside this Mini's range: not suggested and not installed; the log says why.
                    Ok(pkg)
                        if apps::check_host_range(&pkg.manifest, env!("CARGO_PKG_VERSION"))
                            .is_err() =>
                    {
                        let why = apps::check_host_range(&pkg.manifest, env!("CARGO_PKG_VERSION"))
                            .err()
                            .map(|e| e.message)
                            .unwrap_or_default();
                        tracing::warn!(package = pid, error = %why, "required app is outside this Mini's version range");
                    }
                    Ok(pkg) if pkg.manifest.audience.as_deref() == Some("person") => {
                        let mut suggestion = it.clone();
                        suggestion["required"] = Value::Bool(false);
                        suggested.push(suggestion);
                    }
                    Ok(pkg) => match apps::begin_install(
                        state,
                        pkg.bytes,
                        scope.clone(),
                        &source,
                        true,
                        true,
                    ) {
                        Ok(_) => installed.push(pid.to_string()),
                        Err(e) => {
                            tracing::warn!(package = pid, error = %e.message, "required app install failed")
                        }
                    },
                    Err(e) => {
                        tracing::warn!(package = pid, error = %e.message, "required app package was invalid")
                    }
                },
                Err(e) => {
                    tracing::warn!(package = pid, error = %e.message, "required app download failed")
                }
            }
        } else {
            suggested.push(it.clone());
        }
    }
    let next_suggestions = Value::Array(suggested.clone());
    let suggestions_changed = state
        .store
        .kv_get("core:suggestions", &ctx.workspace)
        .ok()
        .flatten()
        .as_ref()
        != Some(&next_suggestions);
    if suggestions_changed {
        state.store.kv_set(
            "core:suggestions",
            &ctx.workspace,
            &next_suggestions,
        )?;
    }
    if !installed.is_empty() || (suggestions_changed && !suggested.is_empty()) {
        state.emit(Event::new(
            "catalog.changed",
            json!({ "workspace": ctx.workspace, "installed": installed, "suggested": suggested }),
        ));
    }
    Ok(json!({ "installed": installed, "suggested": suggested }))
}

/// `POST /api/v1/packages/publish` → portal `POST /packages` (multipart).
#[allow(clippy::too_many_arguments)] // one field of the form each
pub async fn publish(
    state: &S,
    account_id: &str,
    bytes: Vec<u8>,
    scope_kind: &str,
    scope_id: Option<&str>,
    availability: Option<&str>,
    people: Option<&[String]>,
    vibe: Option<&Value>,
) -> MiniResult<Value> {
    let pkg = apps::parse_package(bytes)?;
    let acct = account(state, account_id)?;
    let boundary = format!("----mini{}", &random_token("b")[2..26]);
    let mut body = Vec::with_capacity(pkg.bytes.len() + 1024);
    let mut field = |name: &str, value: &str| {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
    };
    field("scopeKind", scope_kind);
    if let Some(id) = scope_id {
        field("scopeId", id);
    }
    if let Some(a) = availability {
        field("availability", a);
    }
    if let Some(p) = people {
        field("people", &p.join(","));
    }
    // The vibe check of this package, with the person's word that they read it. JSON on one line, so it cannot end the field.
    if let Some(v) = vibe {
        field("vibe", &v.to_string());
    }
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{}-{}.minipkg\"\r\nContent-Type: application/zip\r\n\r\n",
            pkg.manifest.id, pkg.manifest.version
        )
        .as_bytes(),
    );
    body.extend_from_slice(&pkg.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let r = call_of(
        Load::Package,
        state,
        &acct,
        "POST",
        "packages",
        Some((body, format!("multipart/form-data; boundary={boundary}"))),
    )
    .await?;
    let out = r.into_result()?;
    invalidate_catalog_cache(state);
    state.log(
        &mini_contract::Actor::User,
        Some(&pkg.manifest.id),
        "package.published",
        None,
        format!(
            "Published {} {} to {}",
            pkg.manifest.name, pkg.manifest.version, acct.portal_url
        ),
        "ok",
        json!({ "scopeKind": scope_kind, "scopeId": scope_id, "sha256": pkg.sha256 }),
        None,
        None,
    );
    Ok(out)
}

// ---------------------------------------------------------------- org event sync (PORTAL_API.md § Org events)

/// Where the cursors live: key `{account}/{org}` → `{since, at}`. Survives restarts, so a host that was closed for a day catches up
/// from where it stopped (or is told to resync) instead of replaying nothing or everything.
const CURSOR_NS: &str = "core:portalevents";
/// Events asked for per request, and the most requests one poll makes (so a long gap drains over a few polls, never in a hot loop).
pub const EVENTS_PAGE: usize = 100;
const MAX_PAGES: usize = 20;
/// An event's `detail` longer than this (serialised) is replaced by `{"truncated": true}` before it reaches the event stream.
const DETAIL_CAP: usize = 8 * 1024;
/// Poll spacing: `MINI_PORTAL_EVENTS_POLL_MS` (tests, tuning), within these bounds.
pub const POLL_ENV: &str = "MINI_PORTAL_EVENTS_POLL_MS";
const DEFAULT_POLL_MS: i64 = 5_000;
/// After a failed poll (offline portal, 5xx, signed out) the wait doubles from the poll spacing up to this.
const FAILURE_BACKOFF_MAX_MS: i64 = 60_000;
/// A portal says something on an open event stream at least every 15 s (its keepalive). Quiet for three of those: the
/// connection is dead, as after a change of network, and nothing will ever arrive on it, so it is opened again.
const STREAM_SILENCE: Duration = Duration::from_secs(45);
/// How often an open stream looks whether the computer slept. The silence above is counted on a clock that stands still during
/// sleep on macOS and Linux, so without this a woken Mini would look live for up to 45 s while it hears nothing.
const WAKE_CHECK: Duration = if cfg!(test) { Duration::from_millis(200) } else { Duration::from_secs(5) };
/// The time of day ran ahead of the steady clock by this much: the computer slept. A clock that is merely set right moves less,
/// and a wrong guess only opens the stream once more.
const SLEPT: Duration = Duration::from_secs(20);
/// The wait while the portal cannot be reached at all goes no further than this (jitter aside). A try that finds nothing
/// there asks nothing of a portal, and every team room on this Mini shows itself offline until one gets through.
const UNREACHABLE_BACKOFF_MAX_MS: i64 = 10_000;
/// The shortest wait before the stream is tried again because another call just reached the portal.
const RETRY_FLOOR: Duration = Duration::from_secs(1);
/// A portal without the events endpoint (`404`) is asked again this much later (it may be upgraded).
const UNSUPPORTED_RECHECK_MS: i64 = 10 * 60_000;

fn poll_interval_ms() -> i64 {
    std::env::var(POLL_ENV)
        .ok()
        .and_then(|v| v.trim().parse::<i64>().ok())
        .unwrap_or(DEFAULT_POLL_MS)
        .clamp(50, 10 * 60_000)
}

/// One entry of an org's event feed (`GET /orgs/{org}/events`), already filtered by the portal to what this member may see.
#[derive(Debug, Clone, PartialEq)]
pub struct OrgEvent {
    pub seq: u64,
    pub ts: Value,
    pub action: String,
    pub actor_id: String,
    pub workspace_id: Option<String>,
    pub project_id: Option<String>,
    pub target_type: Option<String>,
    pub target_id: Option<String>,
    pub detail: Value,
}

impl OrgEvent {
    /// `None` when the entry has no numeric `seq` or no `action`/`type`: it cannot be ordered or acted on, so it is skipped.
    pub fn parse(v: &Value) -> Option<OrgEvent> {
        let text = |k: &str| v[k].as_str().filter(|s| !s.is_empty()).map(String::from);
        let raw_detail = v.get("detail").or_else(|| v.get("data"));
        let detail = match raw_detail {
            Some(d) if d.to_string().len() > DETAIL_CAP => json!({ "truncated": true }),
            Some(Value::Null) | None => json!({}),
            Some(d) => d.clone(),
        };
        let nested = |outer: &str, inner: &str| {
            v[outer][inner]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(String::from)
        };
        Some(OrgEvent {
            seq: v["seq"].as_u64()?,
            ts: v
                .get("ts")
                .or_else(|| v.get("at"))
                .cloned()
                .unwrap_or(Value::Null),
            action: text("action").or_else(|| text("type"))?,
            actor_id: text("actorId").unwrap_or_default(),
            workspace_id: text("workspaceId").or_else(|| nested("scope", "workspaceId")),
            project_id: text("projectId").or_else(|| nested("scope", "projectId")),
            target_type: text("targetType").or_else(|| nested("target", "kind")),
            target_id: text("targetId").or_else(|| nested("target", "id")),
            detail,
        })
    }

    /// Names the workspace this person has the project in. A project two workspaces share is in the tree of the workspace
    /// that takes part (`account_tree`), but its events say the one that owns it, and every reader compares both ids: without
    /// this, people of the second workspace never hear who is here or what changed. The project id stays, and decides alone.
    fn seen_from(mut self, me: &Value, org: &str) -> OrgEvent {
        let Some(project) = self.project_id.as_deref() else {
            return self;
        };
        let mut other = None;
        for w in me["orgs"].as_array().into_iter().flatten()
            .filter(|o| o["id"].as_str() == Some(org))
            .flat_map(|o| o["workspaces"].as_array().into_iter().flatten())
        {
            let holds = w["projects"].as_array().into_iter().flatten()
                .any(|p| p["id"].as_str() == Some(project));
            if !holds {
                continue;
            }
            if w["id"].as_str() == self.workspace_id.as_deref() {
                return self;
            }
            other = other.or(w["id"].as_str());
        }
        if let Some(w) = other {
            self.workspace_id = Some(w.into());
        }
        self
    }

    /// The payload of the host event `portal.event`.
    pub fn host_payload(&self, account: &str, org: &str, me: Option<&str>) -> Value {
        // A message body travels only on `portal.message.created`, which needs `collab.messages`; first-party apps get this
        // copy without that grant, so it only says that a conversation moved.
        let detail = if self.action == "message.created" {
            json!({ "conversation": self.detail["conversation"], "seq": self.detail["seq"], "kind": self.detail["kind"] })
        } else {
            self.detail.clone()
        };
        let mut m = json!({
            "account": account, "orgId": org, "seq": self.seq, "ts": self.ts, "action": self.action,
            "actorId": self.actor_id, "detail": detail,
        });
        for (k, v) in [
            ("workspaceId", &self.workspace_id),
            ("projectId", &self.project_id),
            ("targetType", &self.target_type),
            ("targetId", &self.target_id),
        ] {
            if let Some(v) = v {
                m[k] = json!(v);
            }
        }
        // `mine`: the person did this on this very computer's account, so a screen that already shows it need not flash.
        m["mine"] = json!(me.is_some_and(|u| !u.is_empty() && u == self.actor_id));
        m
    }

    /// The host event of a collab room event: `portal.collab.ops` / `portal.collab.presence`; `None` for anything else.
    pub fn collab_kind(&self) -> Option<&'static str> {
        match self.action.as_str() {
            "collab.ops" => Some("portal.collab.ops"),
            "collab.presence" => Some("portal.collab.presence"),
            _ => None,
        }
    }

    /// The app a collab event belongs to: its target is `<appId>/<room>`.
    pub fn collab_app(&self) -> Option<&str> {
        self.target_id
            .as_deref()
            .and_then(|t| t.rsplit_once('/'))
            .map(|(app, _)| app)
            .filter(|a| !a.is_empty())
    }

    /// The payload of `portal.collab.*`: the feed event as the portal sent it (`scope`, `target`, `data`), plus the account.
    pub fn collab_payload(&self, account: &str, org: &str, me: Option<&str>) -> Value {
        let mut scope =
            json!({ "kind": if self.project_id.is_some() { "project" } else { "workspace" } });
        for (k, v) in [
            ("workspaceId", &self.workspace_id),
            ("projectId", &self.project_id),
        ] {
            if let Some(v) = v {
                scope[k] = json!(v);
            }
        }
        json!({
            "account": account, "orgId": org, "seq": self.seq, "ts": self.ts, "actorId": self.actor_id,
            "scope": scope, "target": { "kind": "collab", "id": self.target_id }, "data": self.detail,
            "mine": me.is_some_and(|u| !u.is_empty() && u == self.actor_id),
        })
    }
}

/// Forwards a collab room event to the shell (untagged) and to the app the room belongs to (an app token only receives events
/// tagged with its own id, ws.rs `visible`). Anything that is not a collab event is left alone.
fn emit_collab(state: &S, event: &OrgEvent, account: &str, org: &str, me: Option<&str>) {
    let Some(kind) = event.collab_kind() else {
        return;
    };
    let payload = event.collab_payload(account, org, me);
    if kind == "portal.collab.presence" {
        if let Ok(mut here) = state.people_here.lock() {
            here.hear(&payload, now_ms());
        }
    }
    state.emit(Event::new(kind, payload.clone()));
    if let Some(app) = event.collab_app() {
        state.emit(Event::new(kind, payload).for_app(app));
        // What a person keeps for themselves is no shared data of the app, and its name says so.
        let own = event
            .target_id
            .as_deref()
            .is_some_and(|t| t.contains("/own."));
        if kind == "portal.collab.ops" && !own {
            crate::shareddata::collab_changed(
                state,
                app,
                account,
                org,
                event.workspace_id.as_deref(),
                event.project_id.as_deref(),
            );
            let room = event
                .target_id
                .as_deref()
                .and_then(|t| t.rsplit_once('/'))
                .map(|(_, r)| r)
                .unwrap_or_default();
            if crate::widgetrt::holds_records(room) {
                state.widgets.touched(app);
            }
            if !room.is_empty() {
                let (scope_kind, raw_scope) = if let Some(pid) = event.project_id.as_deref() {
                    ("project", pid)
                } else {
                    ("workspace", event.workspace_id.as_deref().unwrap_or_default())
                };
                if !raw_scope.is_empty() {
                    crate::collab_cap::on_collab_ops(
                        state, app, account, org, scope_kind, raw_scope, room, event.seq,
                    );
                }
            }
        }
    }
}

/// The capability behind `/api/v1/messages/…` and `portal.message.created` (docs/design/collaboration-framework.md).
pub const MESSAGES_CAPABILITY: &str = "collab.messages";

/// The payload of `portal.message.created`: the feed event as the portal sent it, plus the account. `data` is
/// `{conversation, seq, kind, message?}`; without `message` the reader fetches `?since=`.
fn message_payload(event: &OrgEvent, account: &str, org: &str, me: Option<&str>) -> Value {
    let scope = match (&event.project_id, &event.workspace_id) {
        (Some(p), w) => json!({ "kind": "project", "projectId": p, "workspaceId": w }),
        (None, Some(w)) => json!({ "kind": "workspace", "workspaceId": w }),
        (None, None) => json!({ "kind": "org" }),
    };
    json!({
        "account": account, "orgId": org, "seq": event.seq, "ts": event.ts, "actorId": event.actor_id,
        "scope": scope, "target": { "kind": "conversation", "id": event.target_id }, "data": event.detail,
        "mine": me.is_some_and(|u| !u.is_empty() && u == event.actor_id),
    })
}

/// Enabled apps that declare and hold `collab.messages`.
///
/// Reads the host's cached app list (W10 #1): every message would otherwise reload and parse each installed
/// manifest. The cache is invalidated on any app mutation, so an install or toggle is seen on the next message.
fn message_apps(state: &S) -> Vec<String> {
    let installed = state.cached_apps().unwrap_or_default();
    let mut ids: Vec<String> = installed
        .iter()
        .filter(|a| {
            a.enabled && apps::host_compatible(a)
                && a.manifest.declares(MESSAGES_CAPABILITY).is_some()
                && crate::dispatch::grant_constraints(state, a, MESSAGES_CAPABILITY).is_ok()
        })
        .map(|a| a.id.clone())
        .collect();
    ids.sort();
    ids.dedup();
    ids
}

/// Forwards `message.created` to the shell (untagged) and to every app that holds `collab.messages`: messages cross apps, and
/// an app token only receives events tagged with its own id (ws.rs `visible`). Anything else is left alone.
fn emit_message(state: &S, event: &OrgEvent, account: &str, org: &str, me: Option<&str>) {
    if event.action != "message.created" {
        return;
    }
    let payload = message_payload(event, account, org, me);
    state.emit(Event::new("portal.message.created", payload.clone()));
    for app in message_apps(state) {
        state.emit(Event::new("portal.message.created", payload.clone()).for_app(&app));
    }
}

/// Where a messages call goes: the connected account and org named by `account`/`org`, or the only one there is. Not being
/// connected is reported like an unreachable portal (`upstream_error`), so a client keeps its queue instead of dropping it.
///
/// On a host that runs a personal portal, a call that names neither goes by the context the person is in: a personal
/// workspace has the host's own account and nothing else, a team one has the connected accounts and never the host's own.
pub fn messages_target(
    state: &S,
    account: Option<&str>,
    org: Option<&str>,
) -> MiniResult<(AccountRow, String)> {
    let unnamed = account.is_none() && org.is_none();
    let in_personal = unnamed && state.personal_portal.is_some() && state.current_context()?.account.is_none();
    let mut hits = Vec::new();
    for a in state.store.account_list_with_personal()? {
        if account.is_some_and(|x| x != a.id) {
            continue;
        }
        if unnamed && (a.id == mini_store::PERSONAL_ACCOUNT_ID) != in_personal {
            continue;
        }
        let orgs: Vec<String> = a.me["orgs"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|o| o["id"].as_str().map(String::from))
            .collect();
        for id in orgs {
            if org.is_none_or(|x| x == id) {
                hits.push((a.clone(), id));
            }
        }
    }
    match hits.len() {
        0 => Err(MiniError::new(
            ErrorCode::UpstreamError,
            "Not connected to the portal of this organisation.",
        )),
        1 => Ok(hits.remove(0)),
        _ => Err(MiniError::invalid(
            "Several organisations are connected: name one with org (and account).",
        )),
    }
}

/// Where a collab room lives: the connected account whose cached tree has this workspace or project, its org, and the portal's own
/// id of the scope. `scope_id` may carry the account prefix of a context workspace (`<account>/<workspace>`).
pub fn collab_target(
    state: &S,
    account: Option<&str>,
    org: Option<&str>,
    scope_kind: &str,
    scope_id: &str,
) -> MiniResult<(AccountRow, String, String)> {
    // `person`: what this person keeps for themselves in a workspace, for the other computers they sign in on.
    if !matches!(scope_kind, "workspace" | "project" | "person") {
        return Err(MiniError::invalid(
            "A room belongs to a workspace or a project, or to a person in a workspace.",
        ));
    }
    for a in state.store.account_list()? {
        if account.is_some_and(|x| x != a.id) {
            continue;
        }
        let raw = scope_id
            .strip_prefix(&format!("{}/", a.id))
            .unwrap_or(scope_id);
        let found = a.me["orgs"].as_array().into_iter().flatten().find_map(|o| {
            let id = o["id"].as_str()?;
            if org.is_some_and(|x| x != id) {
                return None;
            }
            let mut workspaces = o["workspaces"].as_array().into_iter().flatten();
            let hit = match scope_kind {
                "workspace" | "person" => {
                    workspaces.any(|w| w["id"].as_str() == Some(raw))
                }
                _ => workspaces.any(|w| {
                    w["projects"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .any(|p| p["id"].as_str() == Some(raw))
                }),
            };
            hit.then(|| id.to_string())
        });
        if let Some(org) = found {
            let raw = raw.to_string();
            return Ok((a, org, raw));
        }
    }
    Err(MiniError::not_found(
        "This workspace or project is not on a connected portal.",
    ))
}

/// One answer of the feed: `{events, nextSeq/cursor, resync}`.
#[derive(Debug, Clone, PartialEq)]
pub struct EventPage {
    pub events: Vec<OrgEvent>,
    pub next_seq: u64,
    pub resync: bool,
    /// How many entries the portal sent (before unusable ones were dropped): a full page means there may be more.
    pub raw_len: usize,
}

/// Read an answer. `since` stands in for a missing `nextSeq`/`cursor`; events come back in `seq` order.
pub fn parse_page(v: &Value, since: u64) -> EventPage {
    let raw = v["events"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut events: Vec<OrgEvent> = raw.iter().filter_map(OrgEvent::parse).collect();
    events.sort_by_key(|e| e.seq);
    let last = events.last().map(|e| e.seq).unwrap_or(since);
    let next_seq = v["nextSeq"]
        .as_u64()
        .or_else(|| v["cursor"].as_u64())
        .or_else(|| v["head"].as_u64())
        .unwrap_or(last);
    EventPage {
        next_seq,
        resync: v["resync"].as_bool().unwrap_or(false),
        raw_len: raw.len(),
        events,
    }
}

/// What a batch of events means for the host's caches and for the screens.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Effects {
    pub tasks: bool,
    pub snapshots: bool,
    pub members: bool,
    pub catalog: bool,
    /// The account's own `/me` tree may have changed (membership, workspaces, projects, org): refresh it.
    pub tree: bool,
    /// The published policy or team skills changed: `orgdata` is re-read with the tree.
    pub org_data: bool,
    /// The org model gateway changed (`gateway.updated`): the host re-reads its summary. Not a screen scope (`scopes()` leaves it out).
    pub gateway: bool,
    pub workspaces: BTreeSet<String>,
    pub projects: BTreeSet<String>,
}

impl Effects {
    pub fn none(&self) -> bool {
        self.scopes().is_empty()
    }
    /// The names in `portal.invalidate.scopes`, in a fixed order.
    pub fn scopes(&self) -> Vec<&'static str> {
        [
            ("tasks", self.tasks),
            ("snapshots", self.snapshots),
            ("members", self.members),
            ("catalog", self.catalog),
            ("tree", self.tree),
            ("policy", self.org_data),
        ]
        .into_iter()
        .filter_map(|(n, on)| on.then_some(n))
        .collect()
    }
    fn all() -> Effects {
        Effects {
            tasks: true,
            snapshots: true,
            members: true,
            catalog: true,
            tree: true,
            org_data: true,
            gateway: true,
            ..Default::default()
        }
    }
}

/// Audit-style actions (`task.move`, `snapshot.create`, `member.role`, ...) → what to refresh. Unknown actions refresh nothing: they
/// still arrive as `portal.event`.
pub fn effects_of(events: &[OrgEvent]) -> Effects {
    let mut fx = Effects::default();
    for e in events {
        let (area, rest) = e.action.split_once('.').unwrap_or((e.action.as_str(), ""));
        match area {
            // milestones and project updates are read beside tasks (Roadmap, project sheet), so they share its scope
            "task" | "board" | "milestone" | "project_update" => fx.tasks = true,
            "snapshot" => fx.snapshots = true,
            "member" => {
                fx.members = true;
                fx.tree |= matches!(rest, "role" | "remove" | "offboard");
            }
            "invite" => {
                fx.members = true;
                fx.tree |= rest == "accept";
            }
            "workspace" | "project" => {
                fx.members |= rest == "members";
                fx.tree = true;
            }
            "org" => {
                fx.tree = true;
                fx.members |= rest == "tree_changed";
            }
            // blocked decisions are read beside tasks (BlockedEscalation declares `tasks`)
            "escalation" | "decision" => fx.tasks = true,
            // a partner share is a record of a project snapshot
            "partner_share" => fx.snapshots = true,
            // the Approvals badge and the island count pending agent requests and re-read on `members`
            "agent_request" => fx.members = true,
            // so are the devices that wait, the access reviews (what they are about is who is here) and the runs offered
            "device" | "access_review" | "handoff" => fx.members = true,
            "package" | "listing" | "template" | "appconfig" => fx.catalog = true,
            "skill" | "policy" | "federation" => fx.org_data = true,
            "gateway" => fx.gateway = true,
            _ => continue,
        }
        if let Some(w) = &e.workspace_id {
            fx.workspaces.insert(w.clone());
        }
        if let Some(p) = &e.project_id {
            fx.projects.insert(p.clone());
        }
    }
    fx
}

// ---- cursors (persisted) and timing (in memory)

fn cursor_key(account: &str, org: &str) -> String {
    format!("{account}/{org}")
}

/// The newest `seq` this host has handled for `(account, org)`; `None` before the first poll.
pub fn event_cursor(state: &S, account: &str, org: &str) -> Option<u64> {
    state
        .store
        .kv_get(CURSOR_NS, &cursor_key(account, org))
        .ok()
        .flatten()
        .and_then(|v| v["since"].as_u64())
}

/// The portal epoch this host last saw for `(account, org)`, handed to rooms with each read (`collab_forward` in api.rs).
pub fn restore_epoch(state: &S, account: &str, org: &str) -> Option<i64> {
    event_epoch(state, account, org)
}

fn event_epoch(state: &S, account: &str, org: &str) -> Option<i64> {
    state
        .store
        .kv_get(CURSOR_NS, &cursor_key(account, org))
        .ok()
        .flatten()
        .and_then(|v| v["epoch"].as_i64())
}

fn set_event_cursor(state: &S, account: &str, org: &str, since: u64) {
    let mut value = json!({ "since": since, "at": now_ms() });
    if let Some(epoch) = event_epoch(state, account, org) {
        value["epoch"] = json!(epoch);
    }
    if let Err(e) = state
        .store
        .kv_set(CURSOR_NS, &cursor_key(account, org), &value)
    {
        tracing::warn!(account, org, error = %e.message, "could not save the portal event cursor");
    }
}

fn set_event_epoch(state: &S, account: &str, org: &str, epoch: i64, cursor: u64) {
    if let Err(e) = state.store.kv_set(
        CURSOR_NS,
        &cursor_key(account, org),
        &json!({ "since": cursor, "epoch": epoch, "at": now_ms() }),
    ) {
        tracing::warn!(account, org, error = %e.message, "could not save the portal event epoch");
    }
}

/// Save each org's portal epoch at sign-in, so the first poll can tell a restore from a first sign-in (`epoch_changed`).
/// It asks the ordinary feed with `since` omitted ("start from now", docs/PORTAL_API.md § Org events): no wire change.
/// Only the epoch is saved, not a cursor, so the first poll still starts from the head as a baseline. A sign-in whose
/// feed read fails saves nothing, and that host's first poll still counts as a restore: the safe side, a re-send.
async fn record_signin_epochs(state: &S, acct: &AccountRow) {
    let orgs: Vec<String> = acct.me["orgs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|o| o["id"].as_str().map(String::from))
        .collect();
    for org in orgs {
        if event_epoch(state, &acct.id, &org).is_some() {
            continue;
        }
        let epoch = match call(
            state,
            acct,
            "GET",
            &format!("orgs/{}/events?limit=1", enc(&org)),
            None,
        )
        .await
        {
            Ok(r) if r.status < 300 => r.into_result().ok().and_then(|b| b["epoch"].as_i64()),
            _ => None,
        };
        let Some(epoch) = epoch else { continue };
        // A cursor saved by an older host (no epoch) keeps its `since`, so the feed still resumes where it stopped.
        let key = cursor_key(&acct.id, &org);
        let mut value = state
            .store
            .kv_get(CURSOR_NS, &key)
            .ok()
            .flatten()
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}));
        value["epoch"] = json!(epoch);
        value["at"] = json!(now_ms());
        if let Err(e) = state.store.kv_set(CURSOR_NS, &key, &value) {
            tracing::warn!(account = %acct.id, org, error = %e.message, "could not save the portal epoch at sign-in");
        }
    }
}

/// Forget the cursors and timers of a removed account.
pub fn forget_event_sync(state: &S, account: &str) {
    let prefix = format!("{account}/");
    if let Ok(keys) = state.store.kv_list(CURSOR_NS, &prefix) {
        for k in keys {
            let _ = state.store.kv_delete(CURSOR_NS, &k);
        }
    }
    rt().lock().unwrap().retain(|(a, _), _| a != account);
}

#[derive(Default)]
struct Timing {
    /// Not before this (unix ms) does the loop poll again.
    next_at: i64,
    /// A `429` told us to stay away until this.
    backoff_until: i64,
    failures: u32,
    polling: bool,
}

type Key = (String, String);

fn rt() -> &'static Mutex<HashMap<Key, Timing>> {
    static RT: OnceLock<Mutex<HashMap<Key, Timing>>> = OnceLock::new();
    RT.get_or_init(Default::default)
}

/// Accounts whose sign-in has not saved their portal epochs yet; the event sync leaves them alone until it has, or the
/// first poll would meet an unsaved epoch and signal a restore that is only a sign-in.
fn signing_in() -> &'static Mutex<BTreeSet<String>> {
    static SIGNING_IN: OnceLock<Mutex<BTreeSet<String>>> = OnceLock::new();
    SIGNING_IN.get_or_init(Default::default)
}

/// Holds an account in [`signing_in`] until dropped, so a failed sign-in never leaves it out of the event sync.
struct SigningIn(String);

impl SigningIn {
    fn enter(account: &str) -> Self {
        signing_in().lock().unwrap().insert(account.to_string());
        SigningIn(account.to_string())
    }
}

impl Drop for SigningIn {
    fn drop(&mut self) {
        signing_in().lock().unwrap().remove(&self.0);
        accounts_changed();
    }
}

/// Bumped, with a wake of every event-sync task, whenever what the sync watches may have changed in a way the store's
/// account revision does not show: a sign-in ended or an org watcher stopped.
static SYNC_GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn sync_kick() -> &'static tokio::sync::Notify {
    static KICK: OnceLock<tokio::sync::Notify> = OnceLock::new();
    KICK.get_or_init(tokio::sync::Notify::new)
}

/// The accounts, a sign-in or a watcher changed: wake the event-sync supervisor and the org watchers to look again.
fn accounts_changed() {
    SYNC_GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    sync_kick().notify_waiters();
}

/// What the event sync has to react to, read without touching the store: the account revision and [`SYNC_GENERATION`].
fn sync_mark(state: &S) -> (u64, u64) {
    (
        state.store.account_revision(),
        SYNC_GENERATION.load(std::sync::atomic::Ordering::SeqCst),
    )
}

/// The accounts, from the host's revision-checked cache: the store is read only after an account changed.
/// On a host that runs a personal portal the host's own account is in the list too, so its events sync like any other's.
fn sync_accounts(state: &S) -> Arc<Vec<AccountRow>> {
    #[cfg(test)]
    probe::read(state.store.account_revision());
    let accounts = state.cached_accounts().unwrap_or_default();
    if state.personal_portal.is_none() {
        return accounts;
    }
    match state.store.account_get(mini_store::PERSONAL_ACCOUNT_ID) {
        Ok(Some(own)) => {
            let mut all = (*accounts).clone();
            all.push(own);
            Arc::new(all)
        }
        _ => accounts,
    }
}

/// How long an idle event-sync task waits before it checks the accounts anyway (a cheap counter comparison). Every account
/// change in this module wakes it at once; this only bounds how stale it can get if something writes accounts elsewhere.
const SYNC_IDLE_CHECK: Duration = Duration::from_secs(60);

fn with_timing<R>(key: &Key, f: impl FnOnce(&mut Timing) -> R) -> R {
    f(rt().lock().unwrap().entry(key.clone()).or_default())
}

struct SseFrame {
    event: String,
    id: Option<String>,
    data: String,
}

fn take_sse_frames(buffer: &mut Vec<u8>) -> Vec<SseFrame> {
    let mut frames = Vec::new();
    let mut pos = 0usize;
    let len = buffer.len();
    while pos < len {
        let slice = &buffer[pos..];
        let mut delim: Option<(usize, usize)> = None;
        let mut i = 0usize;
        while i + 1 < slice.len() {
            if slice[i] == b'\n' && slice[i + 1] == b'\n' {
                delim = Some((i, 2));
                break;
            }
            if slice[i] == b'\r'
                && i + 3 < slice.len()
                && slice[i + 1] == b'\n'
                && slice[i + 2] == b'\r'
                && slice[i + 3] == b'\n'
            {
                delim = Some((i, 4));
                break;
            }
            i += 1;
        }
        let Some((end, delimiter)) = delim else {
            break;
        };
        let mut frame = SseFrame {
            event: "message".into(),
            id: None,
            data: String::new(),
        };
        for mut line in slice[..end].split(|b| *b == b'\n') {
            if line.last() == Some(&b'\r') {
                line = &line[..line.len() - 1];
            }
            if line.first() == Some(&b':') {
                continue;
            }
            let text = String::from_utf8_lossy(line);
            let (field, value) = text.split_once(':').unwrap_or((&text, ""));
            let value = value.strip_prefix(' ').unwrap_or(value);
            match field {
                "event" => frame.event = value.to_string(),
                "id" if !value.contains('\0') => frame.id = Some(value.to_string()),
                "data" => {
                    frame.data.push_str(value);
                    frame.data.push('\n');
                }
                _ => {}
            }
        }
        if frame.data.ends_with('\n') {
            frame.data.pop();
        }
        if !frame.data.is_empty() {
            frames.push(frame);
        }
        pos += end + delimiter;
    }
    if pos > 0 {
        buffer.drain(..pos);
    }
    frames
}

/// Start the authenticated Portal SSE response. Bounds connection and headers, not the lifetime of a healthy stream.
pub async fn request_event_stream(url: &str, authorization: &str, cursor: Option<u64>) -> MiniResult<reqwest::Response> {
    let request = sse_client()?
        .get(url)
        .header("Authorization", authorization)
        .header("Accept", "text/event-stream")
        .header("Last-Event-ID", cursor.map(|n| n.to_string()).unwrap_or_default());
    let upstream = |message: String| MiniError::new(ErrorCode::UpstreamError, message);
    match tokio::time::timeout(Duration::from_secs(30), request.send()).await {
        Err(_) => Err(upstream("The Portal event stream did not start in time.".into())),
        Ok(Err(e)) => Err(upstream(format!("Could not reach the portal: {}", error_chain(&e)))),
        Ok(Ok(response)) => Ok(response),
    }
}

/// An error with its sources, so TLS causes such as `UnknownIssuer` reach the message.
fn error_chain(e: &dyn std::error::Error) -> String {
    let mut out = e.to_string();
    for cause in std::iter::successors(e.source(), |cause| cause.source()) {
        let cause = cause.to_string();
        if !out.contains(&cause) {
            out.push_str(": ");
            out.push_str(&cause);
        }
    }
    out
}

#[derive(Debug, PartialEq, Eq)]
enum StreamClass {
    Sse,
    Unsupported,
    Backoff { retry_after_ms: Option<u64>, status: u16 },
}

enum StreamOpenOutcome {
    Stream(tokio::sync::mpsc::Receiver<Vec<u8>>),
    /// Older portals or intermediaries that answer with non-SSE 2xx or 404/405/406/501.
    Unsupported,
    /// Server overload, transient 5xx, or auth rejection: back off with jitter rather than falling back to 5s JSON polling.
    Backoff { retry_after_ms: Option<u64>, message: String },
}

/// Parses an integer `Retry-After` header in seconds, clamped to 1..=300s (in ms).
fn parse_retry_after_ms(header: Option<&str>) -> Option<u64> {
    let secs = header?.trim().parse::<u64>().ok()?;
    Some(secs.clamp(1, 300) * 1000)
}

/// Classifies an HTTP response from `GET /orgs/{org}/events` so 429/5xx/auth failures back off
/// instead of triggering a 10-minute 5s JSON polling storm across every connected Mini.
fn classify_stream_response(status: u16, content_type: &str, retry_after: Option<&str>) -> StreamClass {
    if (200..300).contains(&status) {
        if content_type.to_ascii_lowercase().starts_with("text/event-stream") {
            return StreamClass::Sse;
        }
        return StreamClass::Unsupported;
    }
    if matches!(status, 404 | 405 | 406 | 501) {
        return StreamClass::Unsupported;
    }
    let retry_after_ms = if status == 429 || (500..600).contains(&status) {
        parse_retry_after_ms(retry_after)
    } else {
        None
    };
    StreamClass::Backoff { retry_after_ms, status }
}

async fn open_event_stream(
    state: &S,
    acct: &AccountRow,
    org: &str,
    cursor: Option<u64>,
) -> MiniResult<StreamOpenOutcome> {
    let auth = format!("Bearer {}", token(state, acct)?);
    let mut path = format!("orgs/{}/events", enc(org));
    if let Some(cursor) = cursor {
        path.push_str(&format!("?since={cursor}"));
    }
    let url = api(&acct.portal_url, &path);
    let mut response = request_event_stream(&url, &auth, cursor).await.inspect_err(|_| set_status(state, acct, "offline"))?;
    let status = response.status().as_u16();
    let content_type = response.headers().get("content-type")
        .and_then(|value| value.to_str().ok()).unwrap_or_default();
    let retry_after = response.headers().get("retry-after")
        .and_then(|value| value.to_str().ok());
    let class = classify_stream_response(status, content_type, retry_after);
    if status == 401 {
        set_status(state, acct, "signed_out");
    } else if !(500..600).contains(&status) {
        set_status(state, acct, "online");
    }
    match class {
        StreamClass::Unsupported => return Ok(StreamOpenOutcome::Unsupported),
        StreamClass::Backoff { retry_after_ms, status } => {
            return Ok(StreamOpenOutcome::Backoff {
                retry_after_ms,
                message: format!("portal SSE returned HTTP {status}"),
            });
        }
        StreamClass::Sse => {}
    }

    let (chunks_tx, chunks_rx) = tokio::sync::mpsc::channel(8);
    tokio::spawn(async move {
        loop {
            // Dropping the watcher must drop the HTTP response even while the Portal is quiet.
            // Blocking body reads outlived shutdown until the next Portal keepalive.
            let chunk = tokio::select! {
                biased;
                _ = chunks_tx.closed() => return,
                chunk = response.chunk() => chunk,
            };
            let Ok(Some(bytes)) = chunk else { return };
            for part in bytes.chunks(8192) {
                if chunks_tx.send(part.to_vec()).await.is_err() {
                    return;
                }
            }
        }
    });
    Ok(StreamOpenOutcome::Stream(chunks_rx))
}

/// Whether the portal's event epoch differs from the one this host saved: the portal lost its feed, which after a cold
/// restore means it may also lack writes it once acknowledged. A portal that sends no epoch (older portals) is never a change.
/// Writes are acknowledged by the portal's ops call, not by the event feed, so a host whose feed was in back-off for the
/// whole life of the pre-restore portal had writes acknowledged by an epoch its feed never saw. Sign-in saves the epoch
/// (`record_signin_epochs`), so that host still finds the change, while a first sign-in and a re-added account to a
/// portal whose epoch has not changed emit `restored: false`. An epoch this host has never saved (the sign-in read
/// failed, or a cursor saved before epochs) still counts as a change: from this host's state a restore cannot be told
/// apart there, and the safe side is a compare-and-set re-send (sdk/js/src/collab.ts `recover`), never a lost write.
fn epoch_changed(state: &S, account: &str, org: &str, epoch: Option<i64>) -> bool {
    epoch.is_some_and(|new| event_epoch(state, account, org) != Some(new))
}

/// The `portal.resync` payload. `restored: true` tells the apps' room drivers to re-send their own acknowledged writes the
/// portal no longer has (docs/PORTAL_API.md, "Restore and resend").
fn resync_payload(account: &str, org: &str, seq: u64, restored: bool) -> Value {
    json!({ "account": account, "orgId": org, "seq": seq, "restored": restored })
}

async fn resync_org(
    state: &S,
    live: &[String],
    account: &str,
    org: &str,
    cursor: u64,
    epoch: Option<i64>,
) -> MiniResult<()> {
    refresh_me(state, account).await?;
    let restored = epoch_changed(state, account, org, epoch);
    if let Some(epoch) = epoch {
        set_event_epoch(state, account, org, epoch, cursor);
    } else {
        set_event_cursor(state, account, org, cursor);
    }
    emit_resync(state, resync_payload(account, org, cursor, restored));
    emit_invalidate(state, live, account, org, &Effects::all(), cursor);
    crate::botwork::on_resync(state, account, org);
    Ok(())
}

fn portal_is_loopback(url: &str) -> bool {
    let rest = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"))
        .unwrap_or(url);
    let host = rest.split('/').next().unwrap_or("");
    let host = if host.starts_with('[') {
        host.split(']').next().unwrap_or("").trim_start_matches('[')
    } else {
        host.split(':').next().unwrap_or("")
    };
    host.eq_ignore_ascii_case("localhost") || host == "127.0.0.1" || host == "::1"
}

/// `ready_epoch` carries a `ready` frame's epoch over to the `resync` frame it announced, which older portals send
/// without one: otherwise a restore that also lost the cursor would look like the same epoch.
async fn handle_sse_frame(
    state: &S,
    acct: &AccountRow,
    org: &str,
    frame: SseFrame,
    ready_epoch: &mut Option<i64>,
) -> MiniResult<()> {
    let me_id = acct.user["id"].as_str();
    // The stream outlives changes to the tree (a project shared since it opened), so each event goes by the newest one kept.
    let accounts = state.cached_accounts().unwrap_or_default();
    let tree = accounts.iter().find(|a| a.id == acct.id).map_or(&acct.me, |a| &a.me);
    // Fast path for ephemeral collab.presence: never touches SQLite cursor/live_apps on the async SSE loop.
    if frame.event == "collab.presence" {
        if let Ok(mut payload) = serde_json::from_str::<Value>(&frame.data) {
            if let Some(object) = payload.as_object_mut() {
                if !object.contains_key("type") && !object.contains_key("action") {
                    object.insert("type".into(), json!("collab.presence"));
                }
                if let Some(event) = OrgEvent::parse(&payload) {
                    emit_collab(state, &event.seen_from(tree, org), &acct.id, org, me_id);
                }
            }
        }
        return Ok(());
    }
    let live = live_apps(state);
    let saved = event_cursor(state, &acct.id, org);
    let cursor = saved.unwrap_or(0);
    match frame.event.as_str() {
        "ready" => {
            let ready: Value = serde_json::from_str(&frame.data).unwrap_or(Value::Null);
            let epoch = ready["epoch"].as_i64();
            if ready["resync"].as_bool() == Some(true) {
                *ready_epoch = epoch;
                return Ok(());
            }
            let head = ready["head"].as_u64().unwrap_or(cursor);
            if epoch_changed(state, &acct.id, org, epoch) {
                resync_org(state, &live, &acct.id, org, head, epoch).await?;
                return Ok(());
            }
            if let Some(epoch) = epoch {
                // With no place saved yet this stream starts at the newest event, so that is the place. From 0 a later reconnect would
                // bring old messages and changes as new.
                set_event_epoch(state, &acct.id, org, epoch, saved.unwrap_or(head));
            }
        }
        "resync" => {
            let v: Value = serde_json::from_str(&frame.data).unwrap_or(Value::Null);
            let head = frame
                .id
                .as_deref()
                .and_then(|s| s.parse::<u64>().ok())
                .or_else(|| v["head"].as_u64())
                .or_else(|| v["nextSeq"].as_u64())
                .unwrap_or(cursor);
            let epoch = v["epoch"]
                .as_i64()
                .or(ready_epoch.take())
                .or_else(|| event_epoch(state, &acct.id, org));
            resync_org(state, &live, &acct.id, org, head, epoch).await?;
        }
        event_type => {
            let Ok(mut payload) = serde_json::from_str::<Value>(&frame.data) else {
                return Ok(());
            };
            let Some(object) = payload.as_object_mut() else {
                return Ok(());
            };
            if !object.contains_key("type") && !object.contains_key("action") {
                object.insert("type".into(), json!(event_type));
            }
            let Some(mut event) = OrgEvent::parse(&payload).map(|e| e.seen_from(tree, org)) else {
                return Ok(());
            };
            if let Some(id) = frame.id.as_deref().and_then(|s| s.parse::<u64>().ok()) {
                event.seq = id;
            }
            // Presence is not part of the sequence (no id, never replayed): forward it and leave the cursor alone.
            if event.action == "collab.presence" {
                emit_collab(state, &event, &acct.id, org, me_id);
                return Ok(());
            }
            if event.seq <= cursor {
                return Ok(());
            }
            emit_collab(state, &event, &acct.id, org, me_id);
            emit_message(state, &event, &acct.id, org, me_id);
            emit_live(
                state,
                &live,
                "portal.event",
                event.host_payload(&acct.id, org, me_id),
            );
            crate::botwork::on_events(state, acct, org, std::slice::from_ref(&event));
            let fx = effects_of(std::slice::from_ref(&event));
            if !fx.none() {
                if fx.tree || fx.org_data {
                    // Desynchronize fleet-wide policy/org refreshes across remote portals so 100k Minis do not stampede.
                    if !portal_is_loopback(&acct.portal_url) {
                        let spread_ms = rand::random::<u64>() % 3_000;
                        tokio::time::sleep(Duration::from_millis(spread_ms)).await;
                    }
                    if let Err(e) = refresh_me_for(state, &acct.id, Some(org)).await {
                        tracing::info!(account = %acct.id, error = %e.message, "account tree not refreshed after portal events");
                    }
                }
                emit_invalidate(state, &live, &acct.id, org, &fx, event.seq);
            }
            // `gateway.updated` has no invalidation scope (so `fx.none()` holds); `ModelCap` offers the org's gateway from the cached
            // summary, so re-read it now unless the tree / policy refresh above already did.
            if fx.gateway && !(fx.tree || fx.org_data) {
                let me = state
                    .store
                    .account_get(&acct.id)
                    .ok()
                    .flatten()
                    .map(|a| a.me)
                    .unwrap_or(Value::Null);
                crate::portal_gateway::sync_org(state, acct, &me, org).await;
            }
            set_event_cursor(state, &acct.id, org, event.seq);
        }
    }
    Ok(())
}

fn active_account(state: &S, account: &str, org: &str) -> Option<AccountRow> {
    let acct = sync_accounts(state)
        .iter()
        .find(|a| a.id == account)
        .cloned()?;
    if matches!(acct.status.as_str(), "signed_out" | STATUS_PENDING) || acct.token_item.is_none() {
        return None;
    }
    acct.me["orgs"]
        .as_array()?
        .iter()
        .any(|o| o["id"].as_str() == Some(org))
        .then_some(acct)
}

fn hear_people(state: &S, key: &Key, since: Option<i64>) {
    if let Ok(mut here) = state.people_here.lock() {
        here.listen(&key.0, &key.1, since);
    }
}

/// Tells the apps that the live feed of an org stopped or came back, so an open team room can look for itself at once: it
/// says it is offline instead of looking live, and later sends what waits without sitting out its own back-off. It
/// carries no team data (docs/PORTAL_API.md).
fn tell_feed(state: &S, key: &Key, open: bool) {
    emit_live(
        state,
        &enabled_apps(state),
        "portal.feed",
        json!({ "account": key.0, "orgId": key.1, "open": open }),
    );
}

/// Waits before the stream is opened again: `wait`, or less when another call finds that the portal answers after all.
async fn wait_to_reopen(weak: &std::sync::Weak<crate::state::HostState>, key: &Key, wait: Duration) {
    let online = || {
        weak.upgrade()
            .and_then(|s| s.cached_account(&key.0).ok().flatten())
            .is_some_and(|a| a.status == "online")
    };
    let was_online = online();
    let floor = tokio::time::Instant::now() + RETRY_FLOOR.min(wait);
    let end = tokio::time::sleep(wait);
    tokio::pin!(end);
    loop {
        // Registered before the status is read, so a change in between still wakes this loop.
        let kicked = sync_kick().notified();
        tokio::pin!(kicked);
        kicked.as_mut().enable();
        if !was_online && online() {
            tokio::time::sleep_until(floor).await;
            return;
        }
        tokio::select! {
            _ = &mut end => return,
            _ = &mut kicked => {}
        }
    }
}

/// Both clocks at one moment, to tell afterwards whether the computer slept in between.
#[derive(Clone, Copy)]
struct Clocks {
    day: std::time::SystemTime,
    steady: std::time::Instant,
}

impl Clocks {
    fn now() -> Clocks {
        let day = std::time::SystemTime::now();
        #[cfg(test)]
        let day = day + tests::SLEPT_FOR.get();
        Clocks { day, steady: std::time::Instant::now() }
    }

    fn slept_until(&self, now: Clocks) -> bool {
        let day = now.day.duration_since(self.day).unwrap_or_default();
        day.saturating_sub(now.steady.saturating_duration_since(self.steady)) >= SLEPT
    }
}

async fn watch_org(weak: std::sync::Weak<crate::state::HostState>, key: Key) {
    let mut failures = 0u32;
    let mut last_portal_url = String::new();
    loop {
        let mut woke = false;
        let Some(state) = weak.upgrade() else { return };
        let Some(acct) = active_account(&state, &key.0, &key.1) else {
            return;
        };
        last_portal_url.clone_from(&acct.portal_url);
        if event_cursor(&state, &key.0, &key.1).is_none() {
            if let Err(e) = poll_org_events(&state, &acct, &key.1).await {
                tracing::debug!(account=%key.0, org=%key.1, error=%e.message, "portal event baseline failed");
            }
        }
        let cursor = event_cursor(&state, &key.0, &key.1);
        let opened = open_event_stream(&state, &acct, &key.1, cursor).await;
        let unreachable = opened.is_err() && state.cached_account(&key.0).ok().flatten().is_some_and(|a| a.status == "offline");
        if matches!(opened, Ok(StreamOpenOutcome::Stream(_))) {
            hear_people(&state, &key, Some(now_ms()));
            crate::botwork::on_resync(&state, &key.0, &key.1);
            if failures > 0 {
                tell_feed(&state, &key, true);
            }
        }
        drop(state);
        let mut retry_after_floor_ms = 0u64;
        match opened {
            Ok(StreamOpenOutcome::Stream(mut chunks)) => {
                failures = 0;
                let mut buffer = Vec::new();
                let mut ready_epoch = None;
                let mut seen = None;
                let mut heard = tokio::time::Instant::now();
                let mut clocks = Clocks::now();
                'stream: loop {
                    // Registered before the mark is read, so an account change in between still wakes this loop.
                    let kicked = sync_kick().notified();
                    tokio::pin!(kicked);
                    kicked.as_mut().enable();
                    {
                        let Some(state) = weak.upgrade() else { return };
                        let mark = sync_mark(&state);
                        if seen.replace(mark).is_some_and(|m| m != mark)
                            && active_account(&state, &key.0, &key.1).is_none()
                        {
                            return;
                        }
                    }
                    tokio::select! {
                        chunk = chunks.recv() => match chunk {
                            Some(chunk) => {
                                heard = tokio::time::Instant::now();
                                buffer.extend_from_slice(&chunk);
                                if buffer.len() > 128 * 1024 { buffer.clear(); break 'stream; }
                                for frame in take_sse_frames(&mut buffer) {
                                    let Some(state) = weak.upgrade() else { return };
                                    if let Err(e) = handle_sse_frame(&state, &acct, &key.1, frame, &mut ready_epoch).await {
                                        tracing::info!(account=%key.0, org=%key.1, error=%e.message, "portal SSE frame could not be applied");
                                        drop(state);
                                        break 'stream;
                                    }
                                    drop(state);
                                }
                            }
                            None => break,
                        },
                        // An account changed: checked at the top of the loop.
                        _ = &mut kicked => {}
                        _ = tokio::time::sleep(WAKE_CHECK), if heard.elapsed() + WAKE_CHECK < STREAM_SILENCE => {
                            let now = Clocks::now();
                            if clocks.slept_until(now) {
                                tracing::info!(account=%key.0, org=%key.1, "the computer slept; opening the portal SSE again");
                                forget_connections();
                                woke = true;
                                break 'stream;
                            }
                            clocks = now;
                        }
                        _ = tokio::time::sleep_until(heard + STREAM_SILENCE) => {
                            tracing::info!(account=%key.0, org=%key.1, "portal SSE went silent; opening it again");
                            break 'stream;
                        }
                    }
                }
                if let Some(state) = weak.upgrade() {
                    hear_people(&state, &key, None);
                    tell_feed(&state, &key, false);
                }
                failures = failures.saturating_add(1);
            }
            Ok(StreamOpenOutcome::Unsupported) => {
                // Older portals and intermediaries that explicitly reject SSE continue to work through the JSON feed.
                let until_retry = tokio::time::Instant::now()
                    + Duration::from_millis(UNSUPPORTED_RECHECK_MS as u64);
                let poll_key = (key.0.clone(), key.1.clone());
                while tokio::time::Instant::now() < until_retry {
                    tokio::time::sleep(Duration::from_millis(poll_interval_ms() as u64)).await;
                    let Some(state) = weak.upgrade() else { return };
                    let Some(acct) = active_account(&state, &key.0, &key.1) else {
                        return;
                    };
                    if with_timing(&poll_key, |t| t.next_at) > now_ms() {
                        continue;
                    }
                    let result = poll_org_events(&state, &acct, &key.1).await;
                    if let Err(e) = &result {
                        tracing::debug!(account=%key.0, org=%key.1, error=%e.message, "portal event poll failed");
                    }
                    schedule_next(&poll_key, &result, now_ms());
                }
                failures = 0;
            }
            Ok(StreamOpenOutcome::Backoff { retry_after_ms, message }) => {
                tracing::debug!(account=%key.0, org=%key.1, error=%message, retry_after_ms=?retry_after_ms, "portal SSE unavailable; backing off");
                failures = failures.saturating_add(1);
                retry_after_floor_ms = retry_after_ms.unwrap_or(0);
            }
            Err(e) => {
                tracing::debug!(account=%key.0, org=%key.1, error=%e.message, "portal SSE connection failed");
                failures = failures.saturating_add(1);
            }
        }
        if woke {
            // One computer woke, so there is no crowd to spread out.
            wait_to_reopen(&weak, &key, RETRY_FLOOR).await;
            continue;
        }
        let base = (poll_interval_ms() << failures.saturating_sub(1).min(10))
            .clamp(100, if unreachable { UNREACHABLE_BACKOFF_MAX_MS } else { FAILURE_BACKOFF_MAX_MS });
        // Full jitter on non-loopback portals prevents 100k-Mini thundering herds after a portal restart.
        let jittered_ms = if portal_is_loopback(&last_portal_url) {
            base as u64 + (rand::random::<u64>() % (base as u64 / 4 + 1))
        } else {
            let floor = (base as u64 / 2).max(100);
            floor + (rand::random::<u64>() % (base as u64).max(1))
        };
        let wait_ms = if retry_after_floor_ms > 0 {
            let jitter = if portal_is_loopback(&last_portal_url) { 0 } else { rand::random::<u64>() % (retry_after_floor_ms / 4 + 1) };
            jittered_ms.max(retry_after_floor_ms.saturating_add(jitter))
        } else {
            jittered_ms
        };
        wait_to_reopen(&weak, &key, Duration::from_millis(wait_ms)).await;
    }
}

/// One poll at a time per org: a second caller (the loop and a manual refresh) steps aside rather than doubling every event.
struct PollGuard(Key);

impl PollGuard {
    fn enter(key: &Key) -> Option<PollGuard> {
        with_timing(key, |t| !std::mem::replace(&mut t.polling, true))
            .then(|| PollGuard(key.clone()))
    }
}

impl Drop for PollGuard {
    fn drop(&mut self) {
        with_timing(&self.0, |t| t.polling = false);
    }
}

fn note_failure(key: &Key) {
    with_timing(key, |t| t.failures = t.failures.saturating_add(1));
}

/// What one poll did.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PollOutcome {
    /// `portal.event`s emitted.
    pub delivered: usize,
    /// The cursor before and after (`cursor` never goes down, except across a resync, where the portal's head replaces it).
    pub since: Option<u64>,
    pub cursor: u64,
    /// The portal said `resync: true`: the account tree and org data were re-read before `cursor` moved.
    pub resynced: bool,
    /// The first poll of an org: the cursor was set to the portal's head and nothing from the past was replayed.
    pub baseline: bool,
    /// The portal has no events endpoint (`404`).
    pub unsupported: bool,
    /// Another poll of this org was already running.
    pub skipped: bool,
}

/// Poll one org's event feed once (draining up to a few full pages), emit what it says, and keep the cursor.
///
/// * `since` is the stored cursor; the very first poll sends none and the portal answers with its head, so history is never replayed.
/// * Events at or below the cursor are dropped (duplicates), the cursor only moves up.
/// * `resync: true` re-reads `/me` and the org data first; if that fails the cursor stays and the error is returned, so the next poll asks again.
/// * `429` stores the wait (`Retry-After`), emits `portal.rate_limited` and returns `rate_limited` with `detail.retryAfterMs`; no request is made until it passes.
/// * An unreachable portal marks the account offline (as every call does) and returns the `upstream_error`; nothing panics.
pub async fn poll_org_events(
    state: &S,
    acct: &AccountRow,
    org_id: &str,
) -> MiniResult<PollOutcome> {
    let key: Key = (acct.id.clone(), org_id.to_string());
    let now = now_ms();
    let until = with_timing(&key, |t| t.backoff_until);
    if until > now {
        return Err(MiniError::rate_limited(
            "The portal asked for a pause.",
            (until - now) as u64,
        ));
    }
    let mut out = PollOutcome {
        since: event_cursor(state, &acct.id, org_id),
        ..Default::default()
    };
    out.cursor = out.since.unwrap_or(0);
    let Some(_guard) = PollGuard::enter(&key) else {
        out.skipped = true;
        return Ok(out);
    };
    let baseline = out.since.is_none();
    out.baseline = baseline;
    let me_id = acct.user["id"].as_str().map(String::from);
    let live = live_apps(state);

    for _ in 0..MAX_PAGES {
        let mut path = format!("orgs/{}/events?limit={EVENTS_PAGE}", enc(org_id));
        if let Some(c) = out.since.map(|_| out.cursor) {
            path.push_str(&format!("&since={c}"));
        }
        let resp = match call(state, acct, "GET", &path, None).await {
            Ok(r) => r,
            Err(e) => {
                note_failure(&key);
                return Err(e);
            }
        };
        match resp.status {
            429 => {
                let wait = resp.backoff_ms();
                with_timing(&key, |t| t.backoff_until = now_ms() + wait as i64);
                tracing::info!(account = %acct.id, org = org_id, retry_after_ms = wait, "portal rate limited the event feed");
                emit_live(
                    state,
                    &live,
                    "portal.rate_limited",
                    json!({ "account": acct.id, "orgId": org_id, "retryAfterMs": wait }),
                );
                return Err(MiniError::rate_limited(
                    "The portal is rate limiting this device; Mini will try again later.",
                    wait,
                ));
            }
            404 => {
                out.unsupported = true;
                return Ok(out);
            }
            _ => {}
        }
        let body = match resp.into_result() {
            Ok(b) => b,
            Err(e) => {
                note_failure(&key);
                return Err(e);
            }
        };
        let page = parse_page(&body, out.cursor);
        let epoch = body["epoch"].as_i64();
        // A new epoch means our cursor counts a feed this portal no longer has. A restored portal that has since
        // written past that cursor answers an ordinary page, so the epoch, not `resync`, is what tells us.
        let restored = epoch_changed(state, &acct.id, org_id, epoch);

        if page.resync || restored {
            // The portal cannot give the events between our cursor and its head: re-read everything, then jump to its head.
            if let Err(e) = refresh_me(state, &acct.id).await {
                note_failure(&key);
                return Err(e);
            }
            out.cursor = if page.resync {
                page.next_seq
            } else {
                body["head"].as_u64().unwrap_or(page.next_seq)
            };
            out.since = Some(out.cursor);
            out.resynced = true;
            if let Some(epoch) = epoch {
                set_event_epoch(state, &acct.id, org_id, epoch, out.cursor);
            } else {
                set_event_cursor(state, &acct.id, org_id, out.cursor);
            }
            emit_resync(
                state,
                resync_payload(&acct.id, org_id, out.cursor, restored),
            );
            emit_invalidate(state, &live, &acct.id, org_id, &Effects::all(), out.cursor);
            crate::botwork::on_resync(state, &acct.id, org_id);
            break;
        }

        let before = out.cursor;
        let fresh: Vec<OrgEvent> = page
            .events
            .into_iter()
            .filter(|e| out.since.is_none() || e.seq > out.cursor)
            .map(|e| e.seen_from(&acct.me, org_id))
            .collect();
        let top = fresh
            .last()
            .map(|e| e.seq)
            .unwrap_or(0)
            .max(page.next_seq)
            .max(out.cursor);
        if !baseline {
            for e in &fresh {
                emit_collab(state, e, &acct.id, org_id, me_id.as_deref());
                emit_message(state, e, &acct.id, org_id, me_id.as_deref());
                emit_live(
                    state,
                    &live,
                    "portal.event",
                    e.host_payload(&acct.id, org_id, me_id.as_deref()),
                );
            }
            out.delivered += fresh.len();
            crate::botwork::on_events(state, acct, org_id, &fresh);
            let fx = effects_of(&fresh);
            if !fx.none() {
                if fx.tree || fx.org_data {
                    // Soft: the events are delivered either way, and the periodic refresh heals a failure here.
                    // (This re-reads the org gateway summary too.)
                    if let Err(e) = refresh_me_for(state, &acct.id, Some(org_id)).await {
                        tracing::info!(account = %acct.id, error = %e.message, "account tree not refreshed after portal events");
                    }
                }
                emit_invalidate(state, &live, &acct.id, org_id, &fx, top);
            }
            // `gateway.updated`: `ModelCap` offers the org's gateway from this cached summary, so keep it current (a tree or policy
            // refresh above has already re-read it).
            if fx.gateway && !(fx.tree || fx.org_data) {
                let me = state
                    .store
                    .account_get(&acct.id)
                    .ok()
                    .flatten()
                    .map(|a| a.me)
                    .unwrap_or(Value::Null);
                crate::portal_gateway::sync_org(state, acct, &me, org_id).await;
            }
        }
        if baseline {
            crate::botwork::on_resync(state, &acct.id, org_id);
        }
        out.cursor = top;
        out.since = Some(top);
        if let Some(epoch) = epoch {
            set_event_epoch(state, &acct.id, org_id, epoch, top);
        } else {
            set_event_cursor(state, &acct.id, org_id, top);
        }
        // A short page is the end of the feed; so is a page that moved nothing.
        if page.raw_len < EVENTS_PAGE || top == before && !baseline {
            break;
        }
    }
    with_timing(&key, |t| t.failures = 0);
    Ok(out)
}

/// First-party apps that follow the org live (Team Board, Portal, Dashboard, Check-ins). An app token only receives events tagged with its own id
/// (ws.rs `visible`), so each installed one gets its own tagged copy of the `portal.*` events; the shell gets the untagged one (and, being
/// the shell, sees the copies too: it should use the event that has no `app_id`).
pub const LIVE_APPS: &[&str] = &[
    "dev.mini.teamboard",
    "dev.mini.portal",
    "dev.mini.dashboard",
    "dev.mini.checkin",
];

fn live_apps(state: &S) -> Vec<String> {
    // The cached list (W10 #1): this runs for every SSE frame and poll page.
    let installed = state.cached_apps().unwrap_or_default();
    LIVE_APPS
        .iter()
        .filter(|id| installed.iter().any(|a| a.id == **id && a.enabled && apps::host_compatible(a)))
        .map(|s| s.to_string())
        .collect()
}

/// Every enabled app: any of them may hold a team collab room, and a resync carries no data, so all get it.
fn enabled_apps(state: &S) -> Vec<String> {
    state.cached_apps().unwrap_or_default().iter().filter(|a| a.enabled && apps::host_compatible(a)).map(|a| a.id.clone()).collect()
}

fn emit_live(state: &S, live: &[String], kind: &str, payload: Value) {
    state.emit(Event::new(kind, payload.clone()));
    for app in live {
        state.emit(Event::new(kind, payload.clone()).for_app(app));
    }
}

/// `portal.resync` also reaches the apps holding `collab.messages`: their send queues and open conversations catch up on it.
fn emit_resync(state: &S, payload: Value) {
    if let (Some(account), Some(org)) = (payload["account"].as_str(), payload["orgId"].as_str()) {
        crate::shareddata::collab_resync(state, account, org);
    }
    emit_live(state, &enabled_apps(state), "portal.resync", payload);
}

fn emit_invalidate(state: &S, live: &[String], account: &str, org: &str, fx: &Effects, seq: u64) {
    emit_live(
        state,
        live,
        "portal.invalidate",
        json!({ "account": account, "orgId": org, "scopes": fx.scopes(), "workspaceIds": fx.workspaces, "projectIds": fx.projects, "seq": seq }),
    );
    if fx.catalog {
        invalidate_catalog_cache(state);
        // The shell's catalog list refetches on this one (CONTRACT § 7); the shape stays `{workspace, installed, suggested}` plus where it came from.
        state.emit(Event::new("catalog.changed", json!({ "workspace": "", "installed": [], "suggested": [], "account": account, "orgId": org, "reason": "portal.event" })));
    }
}

/// When the loop should next look at `(account, org)` after `result`.
fn schedule_next(key: &Key, result: &MiniResult<PollOutcome>, now: i64) {
    let spacing = poll_interval_ms();
    with_timing(key, |t| {
        t.next_at = match result {
            Ok(o) if o.unsupported => now + UNSUPPORTED_RECHECK_MS,
            Ok(_) => now + spacing,
            Err(e) if e.code == ErrorCode::RateLimited => t.backoff_until.max(now + spacing),
            Err(_) => {
                now + (spacing << t.failures.saturating_sub(1).min(10))
                    .min(FAILURE_BACKOFF_MAX_MS.max(spacing))
            }
        };
    });
}

/// Poll every org of every account that is due at `now`. Accounts that are signed out or waiting for device approval are left alone
/// until a refresh brings them back. Returns what each poll did.
pub async fn sync_due(state: &S, now: i64) -> Vec<(String, String, MiniResult<PollOutcome>)> {
    let mut done = Vec::new();
    let Ok(accounts) = state.store.account_list_with_personal() else {
        return done;
    };
    for acct in accounts {
        if matches!(acct.status.as_str(), "signed_out" | STATUS_PENDING)
            || acct.token_item.is_none()
        {
            continue;
        }
        let orgs: Vec<String> = acct.me["orgs"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|o| o["id"].as_str().map(String::from))
            .collect();
        for org in orgs {
            let key: Key = (acct.id.clone(), org.clone());
            if with_timing(&key, |t| t.next_at) > now {
                continue;
            }
            // The row may have changed while an earlier poll ran (a resync re-reads it): poll with the latest status.
            let Ok(Some(fresh)) = state.store.account_get(&acct.id) else {
                continue;
            };
            let r = poll_org_events(state, &fresh, &org).await;
            if let Err(e) = &r {
                tracing::debug!(account = %acct.id, org = %org, code = ?e.code, error = %e.message, "portal events not synced");
            }
            schedule_next(&key, &r, now_ms());
            done.push((acct.id.clone(), org, r));
        }
    }
    done
}

/// Start the background org event sync for this host when it has accounts; with one running, wake it to look again. It
/// starts a watcher for each connected org, sleeps until an account changes, and stops when the host is dropped or the last
/// account is gone (the next account to connect starts it again). Called by [`refresh_all`] at start-up and by [`connect`].
pub fn spawn_event_sync(state: &S) -> bool {
    use std::sync::atomic::Ordering::SeqCst;
    if state.event_sync_started.load(SeqCst)
        || sync_accounts(state).is_empty()
        || state.event_sync_started.swap(true, SeqCst)
    {
        accounts_changed();
        return false;
    }
    let weak = Arc::downgrade(state);
    tokio::spawn(async move {
        let mut seen = None;
        loop {
            // Registered before the mark is read, so a change in between still wakes the next wait.
            let kicked = sync_kick().notified();
            tokio::pin!(kicked);
            kicked.as_mut().enable();
            let Some(s) = weak.upgrade() else { break };
            let mark = sync_mark(&s);
            if seen != Some(mark) {
                seen = Some(mark);
                #[cfg(test)]
                probe::wake();
                let accounts = sync_accounts(&s);
                if accounts.is_empty() {
                    // Stand down, unless an account arrived after the check (its `spawn_event_sync` found this task running).
                    s.event_sync_started.store(false, SeqCst);
                    if sync_accounts(&s).is_empty() || s.event_sync_started.swap(true, SeqCst) {
                        break;
                    }
                    seen = None;
                    continue;
                }
                for acct in accounts.iter() {
                    if matches!(acct.status.as_str(), "signed_out" | STATUS_PENDING)
                        || acct.token_item.is_none()
                    {
                        continue;
                    }
                    if signing_in().lock().unwrap().contains(&acct.id) {
                        continue;
                    }
                    for org in acct.me["orgs"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|o| o["id"].as_str())
                    {
                        let key = (acct.id.clone(), org.to_string());
                        if !s.watching_orgs.lock().unwrap().insert(key.clone()) {
                            continue;
                        }
                        let watch_weak = weak.clone();
                        let watch_key = key.clone();
                        tokio::spawn(async move {
                            watch_org(watch_weak.clone(), watch_key.clone()).await;
                            if let Some(s) = watch_weak.upgrade() {
                                s.watching_orgs.lock().unwrap().remove(&watch_key);
                            }
                            // The org may be due a new watcher (its account came back while this one was ending).
                            accounts_changed();
                        });
                    }
                }
            }
            drop(s);
            tokio::select! {
                _ = &mut kicked => {}
                _ = tokio::time::sleep(SYNC_IDLE_CHECK) => {}
            }
        }
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_listing_says_when_it_is_for_chosen_people() {
        let read = |extra: Value| {
            let mut item = json!({ "packageId": "com.a.lunch", "version": "1.0.0", "scopeKind": "workspace", "scopeId": "ws_1" });
            item.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            parse_catalog_items("acc", &json!({ "items": [item] })).unwrap().remove(0)
        };
        assert_eq!(read(json!({ "forPeople": true }))["forPeople"], true);
        for other in [json!({}), json!({ "forPeople": false }), json!({ "forPeople": "yes" })] {
            assert!(read(other).get("forPeople").is_none());
        }
    }

    #[tokio::test]
    async fn generic_portal_proxy_reserves_the_agent_progress_namespace() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .detect_agents(false).memory_keystore().port(0).ui_dir(None).build().unwrap();
        // No connected account is needed to refuse any standard progress operation.
        for (method, path) in [
            ("POST", "projects/fixture/agent-progress"),
            ("GET", "/projects/fixture/agent-progress/receipt"),
            ("GET", "projects/fixture/agent-progress/requests/key"),
            ("GET", "projects/fixture/agent-progress/requests/key/terminal"),
            ("POST", "projects/fixture/agent-progress/receipt/revoke"),
            ("GET", "projects/fixture/agent-progress/receipt/revoke"),
        ] {
            let error = proxy(&host.state, "disposable", method, path, None, None).await.err().expect("the generic proxy must refuse the request");
            assert_eq!(error.code, ErrorCode::NotFound);
            assert_eq!(error.message, "Agent progress needs its dedicated transport.");
        }
        // A neighboring project request is still handled by ordinary account lookup.
        let error = proxy(&host.state, "disposable", "GET", "projects/fixture/research-packets/packet", None, None).await.err().expect("the generic proxy must refuse the request");
        assert_eq!(error.message, "No such portal account.");
    }

    #[tokio::test]
    async fn an_answer_asked_for_before_the_snapshots_were_dropped_is_not_kept() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .detect_agents(false).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let key = || ("acct".to_string(), "catalog".to_string());
        let kept = || host.state.caches.portal_catalog.read().unwrap().get(&key()).map(|(_, e)| e.clone());

        // Two apps are shared one right after the other: the read for the first is still on its way when the second drops it.
        let asked = catalog_drops(&host.state);
        invalidate_catalog_cache(&host.state);
        store_catalog_cache(&host.state, key(), vec![json!({"packageId": "first"})], asked);
        assert_eq!(kept(), None);

        // The read the second one starts is kept, and so is another account's answer beside it.
        let asked = catalog_drops(&host.state);
        store_catalog_cache(&host.state, ("other".into(), "catalog".into()), vec![], asked);
        store_catalog_cache(&host.state, key(), vec![json!({"packageId": "first"}), json!({"packageId": "second"})], asked);
        assert_eq!(kept().map(|e| e.len()), Some(2));
    }

    fn resp(status: u16, body: Value) -> PortalResponse {
        PortalResponse {
            status,
            content_type: "application/json".into(),
            body: serde_json::to_vec(&body).unwrap(),
            retry_after_ms: None,
            from_app: false,
        }
    }

    #[tokio::test]
    async fn lifecycle_poll_reconciles_active_only_after_an_authoritative_tree_change() {
        use axum::{http::StatusCode, routing::get, Json, Router};

        let tree = |workspaces: Value| json!({"orgs": [{"id": "org_1", "workspaces": workspaces}]});
        let workspace = |projects: Value| json!([{"id": "ws_1", "projects": projects}]);
        let initial = tree(workspace(json!([{"id": "prj_active"}])));
        let me = Arc::new(Mutex::new((StatusCode::OK, initial.clone())));
        let feed = Arc::new(Mutex::new(json!({"events": [], "head": 0, "cursor": 0})));
        let me_reply = me.clone();
        let feed_reply = feed.clone();
        let router = Router::new()
            .route(
                "/portal/v1/me",
                get(move || {
                    let (status, body) = me_reply.lock().unwrap().clone();
                    async move { (status, Json(body)) }
                }),
            )
            .route(
                "/portal/v1/orgs/org_1/events",
                get(move || {
                    let body = feed_reply.lock().unwrap().clone();
                    async move { Json(body) }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let portal_url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });

        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        let state = &host.state;
        let local = state.current_context().unwrap();
        let item = state
            .vault()
            .unwrap()
            .create(portal_token_item(
                "Lifecycle fixture",
                &portal_url,
                "fixture-token",
            ))
            .unwrap();
        let acct = AccountRow {
            id: "acct_1".into(),
            portal_url,
            user: json!({"id": "u1"}),
            me: initial,
            status: "online".into(),
            token_item: item["id"].as_str().map(String::from),
            created_at: 0,
            updated_at: 0,
        };
        state.store.account_upsert(&acct).unwrap();
        let workspace_context = Context {
            account: Some(acct.id.clone()),
            org: Some("org_1".into()),
            workspace: "acct_1/ws_1".into(),
            project: None,
        };
        let project_context = Context {
            project: Some("prj_active".into()),
            ..workspace_context.clone()
        };
        state.store.active_set(&project_context).unwrap();
        assert!(
            poll_org_events(state, &acct, "org_1")
                .await
                .unwrap()
                .baseline
        );
        let mut events = state.events.subscribe();

        let with_new_project = tree(workspace(json!([{"id": "prj_active"}, {"id": "prj_new"}])));
        let without_active_project = tree(workspace(json!([{"id": "prj_new"}])));
        let without_workspace = tree(json!([]));
        let steps = [
            (
                "project.created",
                StatusCode::OK,
                with_new_project.clone(),
                &project_context,
                true,
            ),
            (
                "org.tree_changed",
                StatusCode::SERVICE_UNAVAILABLE,
                json!({}),
                &project_context,
                false,
            ),
            (
                "org.tree_changed",
                StatusCode::OK,
                tree(json!([{"id": "ws_1"}])),
                &project_context,
                false,
            ),
            (
                "org.tree_changed",
                StatusCode::OK,
                with_new_project,
                &project_context,
                true,
            ),
            (
                "org.tree_changed",
                StatusCode::OK,
                without_active_project,
                &workspace_context,
                true,
            ),
            (
                "org.tree_changed",
                StatusCode::OK,
                without_workspace,
                &local,
                true,
            ),
        ];
        let mut persisted = acct.me.clone();
        let mut previous = &project_context;
        for (i, (action, status, body, expected, accepted)) in steps.into_iter().enumerate() {
            if accepted {
                persisted = body.clone();
            }
            *me.lock().unwrap() = (status, body);
            let seq = i as u64 + 1;
            *feed.lock().unwrap() =
                json!({"events": [{"seq": seq, "type": action}], "head": seq, "cursor": seq});
            let outcome = poll_org_events(state, &acct, "org_1").await.unwrap();
            assert_eq!(outcome.cursor, seq);
            assert_eq!(&state.current_context().unwrap(), expected);
            assert_eq!(
                state.store.account_get(&acct.id).unwrap().unwrap().me,
                persisted
            );

            let delivered: Vec<_> = std::iter::from_fn(|| events.try_recv().ok()).collect();
            let notifications: Vec<_> = delivered
                .iter()
                .filter(|event| event.kind == "contexts.changed")
                .collect();
            assert_eq!(notifications.len(), usize::from(accepted));
            if let Some(event) = notifications.first() {
                assert_eq!(event.payload["account"], acct.id);
                assert_eq!(event.payload["orgId"], "org_1");
            }
            let selection: Vec<_> = delivered
                .iter()
                .filter(|event| event.kind == "context.changed")
                .collect();
            assert_eq!(selection.len(), usize::from(previous != expected));
            if let Some(event) = selection.first() {
                assert_eq!(event.payload["context"], json!(expected));
            }
            previous = expected;
        }
        server.abort();
    }

    /// PS1 / PL-26: the portal's `detail` survives, so "waiting for approval" is not a generic refusal.
    #[test]
    fn a_pending_device_keeps_its_detail() {
        let r = resp(
            403,
            json!({"error": {"code": "forbidden", "message": "This device is waiting for an administrator.", "detail": {"code": "device_pending", "reason": "device_pending", "deviceId": "dev_1"}}}),
        );
        assert!(r.device_pending());
        let e = r.into_result().unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert_eq!(e.message, "This device is waiting for an administrator.");
        let d = e.detail.unwrap();
        assert_eq!(
            (
                d["code"].as_str(),
                d["reason"].as_str(),
                d["deviceId"].as_str(),
                d["portalStatus"].as_u64()
            ),
            (
                Some("device_pending"),
                Some("device_pending"),
                Some("dev_1"),
                Some(403)
            )
        );
        // an ordinary refusal is not mistaken for it
        let other = resp(
            403,
            json!({"error": {"code": "forbidden", "message": "No.", "detail": {"reason": "role"}}}),
        );
        assert!(!other.device_pending());
        assert_eq!(
            other.into_result().unwrap_err().detail.unwrap()["reason"],
            "role"
        );
        assert_eq!(
            resp(500, json!("oops"))
                .into_result()
                .unwrap_err()
                .detail
                .unwrap(),
            json!({"portalStatus": 500})
        );
    }

    #[test]
    fn a_429_is_rate_limited_with_the_wait_from_retry_after() {
        let mut r = resp(
            429,
            json!({"error": {"code": "rate_limited", "message": "Slow down."}}),
        );
        r.retry_after_ms = parse_retry_after("2");
        let e = r.into_result().unwrap_err();
        assert_eq!(
            (e.code, e.message.as_str()),
            (ErrorCode::RateLimited, "Slow down.")
        );
        let d = e.detail.unwrap();
        assert_eq!(
            (d["retryAfterMs"].as_u64(), d["portalStatus"].as_u64()),
            (Some(2000), Some(429))
        );
        // a 429 is rate_limited even when the body says nothing useful; no header → the default; absurd values are bounded
        let e = resp(429, json!("slow")).into_result().unwrap_err();
        assert_eq!(
            (e.code, e.detail.unwrap()["retryAfterMs"].as_u64()),
            (ErrorCode::RateLimited, Some(DEFAULT_RETRY_AFTER_MS))
        );
        let mut r = resp(429, Value::Null);
        r.retry_after_ms = Some(10_000_000);
        assert_eq!(r.backoff_ms(), 15 * 60_000);
        r.retry_after_ms = Some(0);
        assert_eq!(r.backoff_ms(), 1_000);
        assert_eq!(
            (
                parse_retry_after("3"),
                parse_retry_after(" 0.5 "),
                parse_retry_after("-1"),
                parse_retry_after("Wed, 21 Oct 2026 07:28:00 GMT")
            ),
            (Some(3000), Some(500), None, None)
        );
    }

    #[test]
    fn an_event_page_is_read_in_seq_order_and_unusable_entries_are_dropped() {
        let v = json!({"events": [
            {"seq": 7, "ts": 1, "action": "task.move", "actorId": "u1", "workspaceId": "ws_1", "targetType": "task", "targetId": "t1", "detail": {"to": "Done"}},
            {"seq": 5, "action": "snapshot.create", "actorId": "u2", "detail": null},
            {"action": "task.create"},
            {"seq": 6},
            {"seq": "x", "action": "a.b"},
        ], "nextSeq": 7, "resync": false});
        let p = parse_page(&v, 4);
        assert_eq!(
            (
                p.events.iter().map(|e| e.seq).collect::<Vec<_>>(),
                p.next_seq,
                p.resync,
                p.raw_len
            ),
            (vec![5, 7], 7, false, 5)
        );
        assert_eq!(p.events[0].detail, json!({}));
        assert_eq!(p.events[1].workspace_id.as_deref(), Some("ws_1"));
        // a missing nextSeq falls back to the last event, then to where we were
        assert_eq!(
            parse_page(&json!({"events": [{"seq": 9, "action": "task.create"}]}), 4).next_seq,
            9
        );
        assert_eq!(
            parse_page(&json!({}), 4),
            EventPage {
                events: vec![],
                next_seq: 4,
                resync: false,
                raw_len: 0
            }
        );
        assert!(parse_page(&json!({"events": [], "nextSeq": 80, "resync": true}), 4).resync);
    }

    #[test]
    fn sse_parser_keeps_partial_frames_and_ignores_comments() {
        let mut bytes = b"event: org\r\nid: 3\r\ndata: {\"seq\":3,\r\n".to_vec();
        assert!(take_sse_frames(&mut bytes).is_empty());
        bytes.extend_from_slice(b"data: \"action\":\"task.create\"}\r\n\r\n:keep-alive\n\nevent: resync\ndata: {\"head\":4}\n\n");
        let frames = take_sse_frames(&mut bytes);
        assert_eq!(frames.len(), 2);
        assert_eq!(
            (frames[0].event.as_str(), frames[0].id.as_deref()),
            ("org", Some("3"))
        );
        assert_eq!(
            serde_json::from_str::<Value>(&frames[0].data).unwrap(),
            json!({"seq":3,"action":"task.create"})
        );
        assert_eq!(
            (frames[1].event.as_str(), frames[1].data.as_str()),
            ("resync", "{\"head\":4}")
        );
        assert!(bytes.is_empty());
    }

    #[test]
    fn a_huge_detail_is_cut_and_the_host_payload_has_only_what_is_known() {
        let big = "x".repeat(DETAIL_CAP + 1);
        let e = OrgEvent::parse(
            &json!({"seq": 1, "action": "task.update", "actorId": "u1", "detail": {"notes": big}}),
        )
        .unwrap();
        assert_eq!(e.detail, json!({"truncated": true}));
        let p = e.host_payload("acct_1", "org_1", Some("u1"));
        assert_eq!(p["mine"], true);
        assert!(p.get("workspaceId").is_none() && p.get("targetId").is_none());
        assert_eq!(e.host_payload("acct_1", "org_1", None)["mine"], false);
        assert_eq!(e.host_payload("acct_1", "org_1", Some(""))["mine"], false);
    }

    fn ev(action: &str, ws: Option<&str>, project: Option<&str>) -> OrgEvent {
        OrgEvent::parse(
            &json!({"seq": 1, "action": action, "workspaceId": ws, "projectId": project}),
        )
        .unwrap()
    }

    #[test]
    fn actions_map_to_the_caches_they_stale() {
        let fx = effects_of(&[
            ev("task.move", Some("ws_1"), Some("prj_1")),
            ev("task.comment", Some("ws_1"), None),
        ]);
        assert_eq!(
            (fx.scopes(), fx.workspaces.len(), fx.projects.len()),
            (vec!["tasks"], 1, 1)
        );
        for action in [
            "milestone.created",
            "milestone.deleted",
            "project_update.created",
            "project_update.deleted",
        ] {
            assert_eq!(
                effects_of(&[ev(action, Some("ws_1"), Some("prj_1"))]).scopes(),
                vec!["tasks"],
                "{action}"
            );
        }
        assert_eq!(
            effects_of(&[ev("snapshot.delete", None, None)]).scopes(),
            vec!["snapshots"]
        );
        assert_eq!(
            effects_of(&[ev("member.role", None, None)]).scopes(),
            vec!["members", "tree"]
        );
        assert_eq!(
            effects_of(&[ev("workspace.members", Some("ws_1"), None)]).scopes(),
            vec!["members", "tree"]
        );
        assert_eq!(
            effects_of(&[ev("project.update", None, None)]).scopes(),
            vec!["tree"]
        );
        assert_eq!(
            effects_of(&[ev("invite.create", None, None)]).scopes(),
            vec!["members"]
        );
        assert_eq!(
            effects_of(&[
                ev("package.upload", None, None),
                ev("template.create", None, None)
            ])
            .scopes(),
            vec!["catalog"]
        );
        assert_eq!(
            effects_of(&[ev("policy.publish", None, None)]).scopes(),
            vec!["policy"]
        );
        // Task 8b: the Portal's member, escalation, decision, share and federation events, and agent requests
        for action in [
            "member.offboard",
            "member.remove",
            "invite.accept",
            "project.members",
        ] {
            assert!(effects_of(&[ev(action, None, None)]).members, "{action}");
        }
        for action in [
            "escalation.created",
            "escalation.acknowledged",
            "decision.registered",
            "decision.resolved",
        ] {
            let fx = effects_of(&[ev(action, Some("ws_1"), None)]);
            assert_eq!(
                (fx.scopes(), fx.workspaces.len()),
                (vec!["tasks"], 1),
                "{action}"
            );
        }
        for action in [
            "partner_share.created",
            "partner_share.opened",
            "partner_share.revoked",
        ] {
            assert_eq!(
                effects_of(&[ev(action, None, Some("prj_1"))]).scopes(),
                vec!["snapshots"],
                "{action}"
            );
        }
        assert_eq!(
            effects_of(&[ev("federation.policy", None, None)]).scopes(),
            vec!["policy"]
        );
        for action in [
            "agent_request.created",
            "agent_request.decided",
            "device.pending",
            "device.decided",
            "access_review.changed",
            "handoff.changed",
        ] {
            assert_eq!(
                effects_of(&[ev(action, None, None)]).scopes(),
                vec!["members"],
                "{action}"
            );
        }
        // the org gateway changing refreshes the host's cached summary, not a screen
        for action in ["gateway.updated", "gateway.update"] {
            let fx = effects_of(&[ev(action, None, None)]);
            assert!(fx.gateway && fx.none(), "{action}");
        }
        // unknown actions arrive as portal.event only
        assert!(effects_of(&[ev("conversation.members", None, None), ev("plain", None, None)]).none());
        assert_eq!(
            Effects::all().scopes(),
            vec!["tasks", "snapshots", "members", "catalog", "tree", "policy"]
        );
    }

    #[test]
    fn rate_limit_and_failure_back_off_are_remembered_per_org() {
        let key: Key = ("acct_unit".into(), "org_unit".into());
        let ok: MiniResult<PollOutcome> = Ok(PollOutcome::default());
        let now = 1_000_000;
        schedule_next(&key, &ok, now);
        assert_eq!(with_timing(&key, |t| t.next_at), now + poll_interval_ms());
        schedule_next(
            &key,
            &Ok(PollOutcome {
                unsupported: true,
                ..Default::default()
            }),
            now,
        );
        assert_eq!(
            with_timing(&key, |t| t.next_at),
            now + UNSUPPORTED_RECHECK_MS
        );
        // failures double the wait, up to a minute
        let down: MiniResult<PollOutcome> =
            Err(MiniError::new(ErrorCode::UpstreamError, "offline"));
        let spacing = poll_interval_ms();
        for n in 1..=12u32 {
            note_failure(&key);
            schedule_next(&key, &down, now);
            let want = (spacing << (n - 1).min(10)).min(FAILURE_BACKOFF_MAX_MS.max(spacing));
            assert_eq!(with_timing(&key, |t| t.next_at), now + want, "failure {n}");
        }
        with_timing(&key, |t| t.backoff_until = now + 7_000);
        schedule_next(&key, &Err(MiniError::rate_limited("x", 7_000)), now);
        assert_eq!(with_timing(&key, |t| t.next_at), now + 7_000.max(spacing));
        rt().lock().unwrap().remove(&key);
    }

    #[test]
    fn only_one_poll_of_an_org_runs_at_a_time() {
        let key: Key = ("acct_guard".into(), "org_guard".into());
        let g = PollGuard::enter(&key).expect("first");
        assert!(PollGuard::enter(&key).is_none(), "second must step aside");
        drop(g);
        assert!(PollGuard::enter(&key).is_some());
        rt().lock().unwrap().remove(&key);
    }

    #[test]
    fn an_event_of_a_shared_project_names_the_workspace_the_person_has_it_in() {
        let event = |ws: Value, project: Value| OrgEvent::parse(&json!({"seq": 7, "type": "collab.presence", "actorId": "u_ben",
            "scope": {"kind": "project", "workspaceId": ws, "projectId": project}, "target": {"kind": "collab", "id": "core/people"}, "data": {}})).unwrap();
        let me = json!({"orgs": [
            {"id": "org_2", "workspaces": [{"id": "ws_far", "projects": [{"id": "p_far"}]}]},
            {"id": "org_1", "workspaces": [
                {"id": "ws_north", "projects": [{"id": "p_own"}, {"id": "p_launch", "sharedFrom": "Studio"}]},
                {"id": "ws_east", "projects": []},
            ]},
        ]});
        let seen = |ws: Value, project: Value| event(ws, project).seen_from(&me, "org_1").workspace_id;
        // Studio's project, which North takes part in: the person has it in North.
        assert_eq!(seen(json!("ws_studio"), json!("p_launch")).as_deref(), Some("ws_north"));
        // Their own project, a workspace's own event, another organisation's and an unknown project stay as the Portal said them.
        assert_eq!(seen(json!("ws_north"), json!("p_own")).as_deref(), Some("ws_north"));
        assert_eq!(seen(json!("ws_studio"), Value::Null).as_deref(), Some("ws_studio"));
        assert_eq!(seen(json!("ws_studio"), json!("p_far")).as_deref(), Some("ws_studio"));
        assert_eq!(seen(json!("ws_studio"), json!("p_other")).as_deref(), Some("ws_studio"));
        // Whoever has the project in the workspace that owns it reads the event as before.
        let both = json!({"orgs": [{"id": "org_1", "workspaces": [{"id": "ws_north", "projects": [{"id": "p_launch"}]}, {"id": "ws_studio", "projects": [{"id": "p_launch"}]}]}]});
        assert_eq!(event(json!("ws_studio"), json!("p_launch")).seen_from(&both, "org_1").workspace_id.as_deref(), Some("ws_studio"));
        let heard = event(json!("ws_studio"), json!("p_launch")).seen_from(&me, "org_1").collab_payload("acc", "org_1", None);
        assert_eq!(heard["scope"], json!({"kind": "project", "workspaceId": "ws_north", "projectId": "p_launch"}));
    }

    #[test]
    fn who_is_here_is_remembered_for_the_place_a_worker_asks_about() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let s = &host.state;
        let beat = |user: &str, room: &str| {
            let event = OrgEvent::parse(&json!({"seq": 7, "type": "collab.presence", "actorId": user,
                "scope": {"kind": "project", "workspaceId": "ws_1", "projectId": "prj_1"}, "target": {"kind": "collab", "id": room},
                "data": {"session": "s_2", "peer": {"id": user, "name": user, "live": {"v": 1, "app": "dev.acme.board"}}}})).unwrap();
            emit_collab(s, &event, "acc_1", "org_1", Some("me"));
        };
        beat("me", "core/people");
        beat("ben", "core/people");
        beat("vic", "dev.acme.board/main");
        let at = |workspace: &str, project: Option<&str>| mini_contract::Context {
            account: Some("acc_1".into()), org: Some("org_1".into()), workspace: workspace.into(), project: project.map(Into::into),
        };
        let ask = |c: mini_contract::Context| people_here(s, &c).map(|out| match out { CapOutput::Json(v) => v, CapOutput::Stream(_) => Value::Null });
        let r = ask(at("acc_1/ws_1", Some("prj_1"))).unwrap();
        assert_eq!(r["listeningSince"], Value::Null);
        assert_eq!(r["windows"].as_array().unwrap().len(), 1);
        assert_eq!((&r["windows"][0]["id"], &r["windows"][0]["live"]["app"]), (&json!("ben"), &json!("dev.acme.board")));
        hear_people(s, &("acc_1".into(), "org_1".into()), Some(9));
        let r = ask(at("ws_1", None)).unwrap();
        assert_eq!((&r["listeningSince"], r["windows"].as_array().unwrap().len()), (&json!(9), 1));
        assert_eq!(ask(at("ws_1", Some("prj_2"))).unwrap()["windows"], json!([]));
        let own = mini_contract::Context { account: None, org: None, workspace: "local:ws".into(), project: None };
        assert!(ask(own).is_err());
    }

    #[test]
    fn what_is_on_screen_is_told_only_for_the_place_the_caller_is_in_and_while_it_is_new() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let s = &host.state;
        let at = |project: Option<&str>| mini_contract::Context {
            account: Some("acc_1".into()), org: Some("org_1".into()), workspace: "acc_1/ws_1".into(), project: project.map(Into::into),
        };
        let ask = |c: mini_contract::Context| open_items(s, &c).map(|out| match out { CapOutput::Json(v) => v, CapOutput::Stream(_) => Value::Null });
        assert_eq!(ask(at(None)).unwrap(), json!({ "known": false, "items": [] }));
        let item = |key: &str, project: Option<&str>, front: bool| {
            let mut v = json!({ "app": "dev.mini.canvas", "view": "main", "key": key, "title": key, "account": "acc_1", "org": "org_1", "workspace": "acc_1/ws_1" });
            if let Some(p) = project { v["project"] = json!(p); }
            if front { v["front"] = json!(true); }
            v
        };
        let shows = |at: i64| s.remote.show_for_test(vec![item("a", Some("prj_1"), true), item("b", None, false), item("c", Some("prj_2"), false)], at);
        shows(now_ms());
        assert_eq!(ask(at(Some("prj_1"))).unwrap(), json!({ "known": true, "items": [{ "app": "dev.mini.canvas", "view": "main", "key": "a", "title": "a", "front": true }] }));
        assert_eq!(ask(at(None)).unwrap()["items"].as_array().unwrap().iter().map(|i| i["key"].clone()).collect::<Vec<_>>(), vec![json!("b")]);
        shows(now_ms() - crate::remote::SHELL_MIRROR_STALE_MS - 1);
        assert_eq!(ask(at(None)).unwrap()["known"], false);
        assert!(ask(mini_contract::Context { account: None, org: None, workspace: "local:ws".into(), project: None }).is_err());
    }

    #[test]
    fn collab_events_go_to_the_shell_and_to_the_app_of_the_room() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        let s = &host.state;
        let ops = OrgEvent::parse(&json!({"seq": 7, "type": "collab.ops", "at": 5, "actorId": "u1", "orgId": "org_1",
            "scope": {"kind": "project", "workspaceId": "ws_1", "projectId": "prj_1"}, "target": {"kind": "collab", "id": "dev.acme.board/main"},
            "data": {"head": 3, "session": "s_1", "ops": [{"op": "set", "id": "a", "value": 1, "seq": 3}]}})).unwrap();
        assert_eq!(
            (ops.collab_kind(), ops.collab_app()),
            (Some("portal.collab.ops"), Some("dev.acme.board"))
        );
        let mut rx = s.events.subscribe();
        emit_collab(s, &ops, "acc_1", "org_1", Some("u1"));
        let (a, b) = (rx.try_recv().unwrap(), rx.try_recv().unwrap());
        assert_eq!(
            (a.kind.as_str(), a.app_id.as_deref()),
            ("portal.collab.ops", None)
        );
        assert_eq!(
            (b.kind.as_str(), b.app_id.as_deref()),
            ("portal.collab.ops", Some("dev.acme.board"))
        );
        assert_eq!(a.payload, b.payload);
        let p = Value::Object(a.payload.clone());
        assert_eq!(
            p["scope"],
            json!({"kind": "project", "workspaceId": "ws_1", "projectId": "prj_1"})
        );
        assert_eq!(
            p["target"],
            json!({"kind": "collab", "id": "dev.acme.board/main"})
        );
        assert_eq!(
            (
                p["account"].as_str(),
                p["orgId"].as_str(),
                p["seq"].as_u64(),
                p["mine"].as_bool()
            ),
            (Some("acc_1"), Some("org_1"), Some(7), Some(true))
        );
        assert_eq!(
            (
                p["data"]["head"].as_u64(),
                p["data"]["session"].as_str(),
                p["data"]["ops"][0]["id"].as_str()
            ),
            (Some(3), Some("s_1"), Some("a"))
        );
        // the wire form has one `type` and one `at`
        assert!(p.get("type").is_none() && p.get("at").is_none());

        let presence = OrgEvent::parse(&json!({"seq": 7, "type": "collab.presence", "actorId": "u2",
            "scope": {"kind": "workspace", "workspaceId": "ws_1"}, "target": {"kind": "collab", "id": "dev.acme.board/main"},
            "data": {"session": "s_2", "peer": {"session": "s_2", "name": "Bo"}}})).unwrap();
        emit_collab(s, &presence, "acc_1", "org_1", Some("u1"));
        let a = rx.try_recv().unwrap();
        assert_eq!(
            (
                a.kind.as_str(),
                a.payload["scope"]["kind"].as_str(),
                a.payload["mine"].as_bool()
            ),
            ("portal.collab.presence", Some("workspace"), Some(false))
        );
        assert_eq!(
            rx.try_recv().unwrap().app_id.as_deref(),
            Some("dev.acme.board")
        );
        // anything else is not a collab event
        emit_collab(
            s,
            &ev("task.move", Some("ws_1"), None),
            "acc_1",
            "org_1",
            None,
        );
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn message_events_go_to_the_shell_and_to_apps_holding_collab_messages_only() {
        use mini_contract::{Grant, InstalledApp, RuleDecision};
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        let s = &host.state;
        let app = |id: &str, caps: Value| {
            InstalledApp {
            id: id.into(), version: "1.0.0".into(),
            manifest: serde_json::from_value(json!({"schema": "mini.app/v1", "id": id, "name": id, "version": "1.0.0", "publisher": {"id": "acme", "name": "Acme"}, "capabilities": caps})).unwrap(),
            scope: Scope { kind: ScopeKind::User, id: None }, enabled: true, required: false, source: "local".into(), sha256: "x".into(), installed_at: 0,
            dir: std::env::temp_dir().join("mini-portal-message-test-not-used"),
        }
        };
        let declares = json!([{"id": "collab.messages", "reason": "chat"}]);
        s.store
            .app_upsert(&app("dev.acme.chat", declares.clone()))
            .unwrap();
        s.store
            .app_upsert(&app("dev.acme.asked", declares))
            .unwrap(); // declared, never allowed
        s.store
            .app_upsert(&app("dev.acme.board", json!([])))
            .unwrap();
        // allowed, but turned off: it is not running, so it gets no message bodies
        let mut off = app(
            "dev.acme.off",
            json!([{"id": "collab.messages", "reason": "chat"}]),
        );
        off.enabled = false;
        s.store.app_upsert(&off).unwrap();
        let grant = |app: &str, decision| Grant {
            id: format!("g_{app}"),
            app_id: app.into(),
            capability: "collab.messages".into(),
            constraints: json!({}),
            scope: Scope {
                kind: ScopeKind::User,
                id: None,
            },
            decision,
            granted_by: "user".into(),
            created_at: 0,
            expires_at: None,
        };
        s.store
            .grant_insert(&grant("dev.acme.chat", RuleDecision::Allow))
            .unwrap();
        s.store
            .grant_insert(&grant("dev.acme.asked", RuleDecision::Deny))
            .unwrap();
        s.store
            .grant_insert(&grant("dev.acme.off", RuleDecision::Allow))
            .unwrap();
        assert_eq!(message_apps(s), vec!["dev.acme.chat".to_string()]);

        let created = OrgEvent::parse(&json!({"seq": 9, "type": "message.created", "at": 5, "actorId": "u2", "orgId": "org_1",
            "scope": {"kind": "org"}, "target": {"kind": "conversation", "id": "cnv_1"},
            "data": {"conversation": "cnv_1", "seq": 3, "kind": "channel", "message": {"id": "msg_1", "body": "hi"}}})).unwrap();
        let mut rx = s.events.subscribe();
        emit_message(s, &created, "acc_1", "org_1", Some("u1"));
        let (a, b) = (rx.try_recv().unwrap(), rx.try_recv().unwrap());
        assert!(rx.try_recv().is_err(), "nobody else gets a copy");
        assert_eq!(
            (a.kind.as_str(), a.app_id.as_deref()),
            ("portal.message.created", None)
        );
        assert_eq!(
            (b.kind.as_str(), b.app_id.as_deref()),
            ("portal.message.created", Some("dev.acme.chat"))
        );
        let p = Value::Object(a.payload.clone());
        assert_eq!(
            (p["scope"].clone(), p["target"].clone()),
            (
                json!({"kind": "org"}),
                json!({"kind": "conversation", "id": "cnv_1"})
            )
        );
        assert_eq!(
            (
                p["seq"].as_u64(),
                p["data"]["seq"].as_u64(),
                p["data"]["message"]["id"].as_str(),
                p["mine"].as_bool()
            ),
            (Some(9), Some(3), Some("msg_1"), Some(false))
        );
        // a collab event is not a message
        emit_message(
            s,
            &ev("task.move", Some("ws_1"), None),
            "acc_1",
            "org_1",
            None,
        );
        assert!(rx.try_recv().is_err());

        // The general feed copy (first-party apps get it without the grant) never carries the body.
        let feed = created.host_payload("acc_1", "org_1", None);
        assert_eq!(
            feed["detail"],
            json!({"conversation": "cnv_1", "seq": 3, "kind": "channel"})
        );
        assert!(!feed.to_string().contains("hi"));

        // A resync reaches every enabled app (rooms and message queues refetch on it).
        emit_resync(s, json!({"account": "acc_1", "orgId": "org_1", "seq": 9}));
        let mut got: Vec<_> = std::iter::from_fn(|| rx.try_recv().ok())
            .map(|e| (e.kind.clone(), e.app_id.clone()))
            .collect();
        got.sort();
        let want = |a: Option<&str>| ("portal.resync".to_string(), a.map(String::from));
        assert_eq!(
            got,
            vec![
                want(None),
                want(Some("dev.acme.asked")),
                want(Some("dev.acme.board")),
                want(Some("dev.acme.chat"))
            ]
        );
    }

    #[test]
    fn a_messages_call_goes_to_the_one_connected_org_or_the_one_named() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        let s = &host.state;
        assert_eq!(
            messages_target(s, None, None).unwrap_err().code,
            ErrorCode::UpstreamError,
            "not connected reads as offline"
        );
        let account = |id: &str, orgs: Value| AccountRow {
            id: id.into(),
            portal_url: "http://127.0.0.1:1".into(),
            user: json!({"id": "u1"}),
            me: json!({"orgs": orgs}),
            status: "online".into(),
            token_item: None,
            created_at: 0,
            updated_at: 0,
        };
        s.store
            .account_upsert(&account("acc_1", json!([{"id": "org_1"}])))
            .unwrap();
        let find = |a: Option<&str>, o: Option<&str>| {
            messages_target(s, a, o)
                .map(|(acct, org)| (acct.id, org))
                .map_err(|e| e.code)
        };
        assert_eq!(find(None, None), Ok(("acc_1".into(), "org_1".into())));
        s.store
            .account_upsert(&account("acc_2", json!([{"id": "org_2"}, {"id": "org_3"}])))
            .unwrap();
        assert_eq!(find(None, None), Err(ErrorCode::InvalidInput));
        assert_eq!(
            find(None, Some("org_3")),
            Ok(("acc_2".into(), "org_3".into()))
        );
        assert_eq!(
            find(Some("acc_1"), Some("org_3")),
            Err(ErrorCode::UpstreamError)
        );
    }

    #[test]
    fn the_contexts_tree_carries_an_organisations_colour_and_logo_only_when_it_chose_them() {
        let tree = account_tree(&AccountRow {
            id: "acc_1".into(),
            portal_url: "http://127.0.0.1:1".into(),
            user: json!({"id": "u1"}),
            me: json!({"orgs": [
                {"id": "org_1", "name": "Acme", "role": "member", "color": "#2c9f6b", "logoSvg": "<svg/>", "workspaces": []},
                {"id": "org_2", "name": "Plain", "role": "member", "color": null, "logoSvg": null, "workspaces": []},
            ]}),
            status: "online".into(),
            token_item: None,
            created_at: 0,
            updated_at: 0,
        });
        assert_eq!(tree["orgs"][0]["color"], "#2c9f6b");
        assert_eq!(tree["orgs"][0]["logoSvg"], "<svg/>");
        assert_eq!(tree["orgs"][1], json!({"id": "org_2", "name": "Plain", "role": "member", "workspaces": []}));
    }

    #[test]
    fn the_contexts_tree_says_which_projects_two_workspaces_share_and_nothing_about_the_others() {
        let tree = account_tree(&AccountRow {
            id: "acc_1".into(),
            portal_url: "http://127.0.0.1:1".into(),
            user: json!({"id": "u1"}),
            me: json!({"orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [
                {"id": "ws_1", "name": "Design", "role": "member", "projects": [
                    {"id": "p_1", "name": "Handover", "role": "member", "sharedFrom": "Support"},
                    {"id": "p_2", "name": "Launch", "role": "member", "sharedWith": ["Sales"]},
                    {"id": "p_3", "name": "Hiring", "role": "member"},
                ]},
            ]}]}),
            status: "online".into(),
            token_item: None,
            created_at: 0,
            updated_at: 0,
        });
        assert_eq!(
            tree["orgs"][0]["workspaces"][0]["projects"],
            json!([
                {"id": "p_1", "name": "Handover", "role": "member", "sharedFrom": "Support"},
                {"id": "p_2", "name": "Launch", "role": "member", "sharedWith": ["Sales"]},
                {"id": "p_3", "name": "Hiring", "role": "member"},
            ])
        );
    }

    #[test]
    fn an_unnamed_messages_call_goes_by_the_context_on_a_host_with_a_personal_portal() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).personal_portal(true).build().unwrap();
        let s = &host.state;
        let personal = mini_store::PERSONAL_ACCOUNT_ID;
        let account = |id: &str, org: &str| AccountRow {
            id: id.into(), portal_url: "http://127.0.0.1:1".into(), user: json!({"id": "u1"}), me: json!({"orgs": [{"id": org}]}),
            status: "online".into(), token_item: None, created_at: 0, updated_at: 0,
        };
        let find = |a: Option<&str>, o: Option<&str>| messages_target(s, a, o).map(|(acct, org)| (acct.id, org)).map_err(|e| e.code);
        s.store.account_upsert(&account("acc_1", "org_1")).unwrap();
        assert_eq!(find(None, None), Err(ErrorCode::UpstreamError), "a personal workspace does not fall back to a team organisation");
        s.store.account_upsert(&account(personal, "org_p")).unwrap();
        assert_eq!(find(None, None), Ok((personal.into(), "org_p".into())));
        assert_eq!(find(None, Some("org_1")), Ok(("acc_1".into(), "org_1".into())), "a named organisation is reached from anywhere");

        s.store.active_set(&Context { account: Some("acc_1".into()), org: Some("org_1".into()), workspace: "acc_1/ws_1".into(), project: None }).unwrap();
        assert_eq!(find(None, None), Ok(("acc_1".into(), "org_1".into())), "a team context never reaches the personal account unnamed");
        assert_eq!(find(Some(personal), None), Ok((personal.into(), "org_p".into())));
        assert_eq!(find(None, Some("org_p")), Ok((personal.into(), "org_p".into())));
    }

    #[test]
    fn a_collab_room_is_found_in_the_tree_of_a_connected_account() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        let s = &host.state;
        s.store.account_upsert(&AccountRow {
            id: "acc_1".into(), portal_url: "http://127.0.0.1:1".into(), user: json!({"id": "u1"}),
            me: json!({"orgs": [{"id": "org_1", "workspaces": [{"id": "ws_1", "projects": [{"id": "prj_1"}]}]}]}),
            status: "online".into(), token_item: None, created_at: 0, updated_at: 0,
        }).unwrap();
        let find = |account: Option<&str>, org: Option<&str>, kind: &str, id: &str| {
            collab_target(s, account, org, kind, id).map(|(a, o, raw)| (a.id, o, raw))
        };
        let hit = |raw: &str| Ok(("acc_1".to_string(), "org_1".to_string(), raw.to_string()));
        assert_eq!(
            find(None, None, "workspace", "acc_1/ws_1").map_err(|e| e.code),
            hit("ws_1")
        );
        assert_eq!(
            find(Some("acc_1"), Some("org_1"), "workspace", "ws_1").map_err(|e| e.code),
            hit("ws_1")
        );
        assert_eq!(
            find(None, None, "project", "prj_1").map_err(|e| e.code),
            hit("prj_1")
        );
        for (account, org, kind, id) in [
            (Some("acc_2"), None, "workspace", "ws_1"),
            (None, Some("org_2"), "workspace", "ws_1"),
            (None, None, "workspace", "prj_1"),
            (None, None, "project", "ws_1"),
            (None, None, "workspace", "local:ws_1"),
        ] {
            assert_eq!(
                find(account, org, kind, id).unwrap_err().code,
                ErrorCode::NotFound,
                "{kind} {id}"
            );
        }
        assert_eq!(
            find(None, None, "org", "org_1").unwrap_err().code,
            ErrorCode::InvalidInput
        );
    }

    #[test]
    fn live_events_are_tagged_for_the_first_party_apps_that_are_installed_and_on() {
        use mini_contract::InstalledApp;
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        let s = &host.state;
        let app = |id: &str, enabled: bool| {
            InstalledApp {
            id: id.into(), version: "1.0.0".into(),
            manifest: serde_json::from_value(json!({"schema": "mini.app/v1", "id": id, "name": "A", "version": "1.0.0", "publisher": {"id": "mini", "name": "Mini"}})).unwrap(),
            scope: Scope { kind: ScopeKind::User, id: None }, enabled, required: false, source: "local".into(), sha256: "x".into(), installed_at: 0,
            dir: std::env::temp_dir().join("mini-portal-live-test-not-used"),
        }
        };
        s.store
            .app_upsert(&app("dev.mini.teamboard", true))
            .unwrap();
        s.store.app_upsert(&app("dev.mini.portal", false)).unwrap(); // switched off: no copy
        s.store.app_upsert(&app("dev.acme.board", true)).unwrap(); // not first-party: never
        let live = live_apps(s);
        assert_eq!(live, vec!["dev.mini.teamboard".to_string()]);
        let mut rx = s.events.subscribe();
        emit_live(
            s,
            &live,
            "portal.event",
            json!({"seq": 1, "action": "task.create"}),
        );
        let (a, b) = (rx.try_recv().unwrap(), rx.try_recv().unwrap());
        assert_eq!(
            (a.kind.as_str(), a.app_id.as_deref()),
            ("portal.event", None)
        );
        assert_eq!(
            (b.kind.as_str(), b.app_id.as_deref()),
            ("portal.event", Some("dev.mini.teamboard"))
        );
        assert_eq!(a.payload, b.payload);
        assert!(rx.try_recv().is_err());
    }

    /// A portal whose `orgs/org_1/events` answers the JSON baseline, or with `Accept: text/event-stream` an SSE stream that
    /// opens and then stays quiet. Returns its URL.
    async fn quiet_sse_portal() -> String {
        use axum::{body::Body, http::HeaderMap, response::Response, routing::get, Router};
        let router = Router::new().route(
            "/portal/v1/orgs/org_1/events",
            get(|headers: HeaderMap| async move {
                let sse = headers
                    .get("accept")
                    .and_then(|v| v.to_str().ok())
                    .is_some_and(|v| v.contains("text/event-stream"));
                if sse {
                    let open = futures_util::stream::once(async {
                        Ok::<_, std::convert::Infallible>(axum::body::Bytes::from_static(
                            b": open\n\n",
                        ))
                    });
                    let body = Body::from_stream(futures_util::StreamExt::chain(
                        open,
                        futures_util::stream::pending(),
                    ));
                    Response::builder()
                        .header("content-type", "text/event-stream")
                        .body(body)
                        .unwrap()
                } else {
                    Response::builder()
                        .header("content-type", "application/json")
                        .body(Body::from(r#"{"events":[],"head":0,"cursor":0}"#))
                        .unwrap()
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        url
    }

    #[tokio::test]
    async fn a_packed_answer_reads_the_same_and_is_held_to_the_same_size() {
        use axum::{routing::get, Router};
        use std::io::Write as _;
        fn packed(bytes: &[u8]) -> impl axum::response::IntoResponse {
            let mut to = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
            to.write_all(bytes).unwrap();
            ([("content-type", "application/json"), ("content-encoding", "gzip")], to.finish().unwrap())
        }
        let router = Router::new()
            .route("/board", get(|headers: axum::http::HeaderMap| async move {
                assert_eq!(headers["accept-encoding"], "gzip");
                packed(br#"{"tasks":[1,2,3]}"#)
            }))
            .route("/endless", get(|| async { packed(&vec![b' '; MAX_BODY as usize + 1]) }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });

        let answer = request("GET", format!("{url}/board"), None, None).await.unwrap();
        assert_eq!(answer.body, br#"{"tasks":[1,2,3]}"#);
        let refused = request("GET", format!("{url}/endless"), None, None).await.err().unwrap();
        assert_eq!(refused.message, "Portal answer was cut off: it is too large");
    }

    fn sync_host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        (dir, host)
    }

    /// An online account of `portal_url` that is a member of `org_1`, with its token in the vault.
    fn org_member(state: &S, id: &str, portal_url: &str) -> AccountRow {
        let item = state
            .vault()
            .unwrap()
            .create(portal_token_item("Fixture", portal_url, "fixture-token"))
            .unwrap();
        let acct = AccountRow {
            id: id.into(),
            portal_url: portal_url.into(),
            user: json!({"id": id}),
            me: json!({"orgs": [{"id": "org_1", "workspaces": []}]}),
            status: "online".into(),
            token_item: item["id"].as_str().map(String::from),
            created_at: 0,
            updated_at: 0,
        };
        state.store.account_upsert(&acct).unwrap();
        acct
    }

    async fn until(what: &str, mut ok: impl FnMut() -> bool) {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while !ok() {
            assert!(
                tokio::time::Instant::now() < deadline,
                "timed out waiting until {what}"
            );
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    fn watching(state: &S, account: &str) -> bool {
        state
            .watching_orgs
            .lock()
            .unwrap()
            .contains(&(account.to_string(), "org_1".to_string()))
    }

    #[tokio::test(flavor = "current_thread")]
    #[ignore = "measurement: prints idle event-sync wakeups and account reads per minute"]
    async fn measure_idle_event_sync_cost() {
        const WINDOW_S: u64 = 10;
        let per_min = |n: u64| n * 60 / WINDOW_S;
        let (_d0, idle) = sync_host();
        refresh_all(&idle.state).await;
        probe::take();
        tokio::time::sleep(Duration::from_secs(WINDOW_S)).await;
        let (w, r) = probe::take();
        println!(
            "MEASURE portal 0 accounts: wakeups/min={} account reads/min={}",
            per_min(w),
            per_min(r)
        );
        for i in 0..100 {
            idle.state
                .emit(Event::new("activity.appended", json!({ "i": i })));
            tokio::task::yield_now().await;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        let (w, r) = probe::take();
        println!(
            "MEASURE portal 0 accounts, 100 unrelated bus events: wakeups={w} account reads={r}"
        );
        drop(idle);

        let url = quiet_sse_portal().await;
        let (_d1, host) = sync_host();
        org_member(&host.state, "acct_measure", &url);
        spawn_event_sync(&host.state);
        until("the org is watched", || {
            watching(&host.state, "acct_measure")
        })
        .await;
        tokio::time::sleep(Duration::from_secs(2)).await;
        probe::take();
        tokio::time::sleep(Duration::from_secs(WINDOW_S)).await;
        let (w, r) = probe::take();
        println!(
            "MEASURE portal 1 account/1 org streaming: wakeups/min={} account reads/min={}",
            per_min(w),
            per_min(r)
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn event_sync_starts_only_with_accounts_including_one_added_after_boot() {
        let url = quiet_sse_portal().await;
        let (_dir, host) = sync_host();
        let state = &host.state;
        use std::sync::atomic::Ordering::SeqCst;
        // Boot without accounts: no supervisor.
        refresh_all(state).await;
        assert!(!state.event_sync_started.load(SeqCst));

        // What `connect` does: the account is stored while it is signing in, the sync is asked to start, then sign-in ends.
        let signing = SigningIn::enter("acct_late");
        org_member(state, "acct_late", &url);
        assert!(spawn_event_sync(state));
        assert!(
            !spawn_event_sync(state),
            "a second call only wakes the running supervisor"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            !watching(state, "acct_late"),
            "an account that is signing in is not watched yet"
        );
        drop(signing);
        until("the late account's org is watched", || {
            watching(state, "acct_late")
        })
        .await;

        // The last account goes: its watcher and the supervisor stop, well before the idle check.
        disconnect(state, "acct_late").await.unwrap();
        until("the watcher stopped", || !watching(state, "acct_late")).await;
        until("the supervisor stood down", || {
            !state.event_sync_started.load(SeqCst)
        })
        .await;

        // A new account after that starts it again.
        org_member(state, "acct_again", &url);
        assert!(spawn_event_sync(state));
        until("the new account's org is watched", || {
            watching(state, "acct_again")
        })
        .await;
    }

    #[tokio::test]
    async fn removing_an_account_empties_the_live_entries_and_tells_the_shell() {
        let (_dir, host) = sync_host();
        let state = &host.state;
        org_member(state, "acct_live", "http://127.0.0.1:9");
        let say = |id: &str, op: Value| {
            let mut payload = json!({ "v": 1, "appId": "dev.a", "id": id });
            payload.as_object_mut().unwrap().extend(op.as_object().unwrap().clone());
            state.emit(Event::new("island.activity", payload).for_app("dev.a"));
        };
        let start = |title: &str| json!({ "op": "start", "activity": { "kind": "timer", "title": title, "priority": "normal" } });
        say("up", start("Review the plan"));
        say("over", start("Team call"));
        say("over", json!({ "op": "end", "final": {}, "dismissAfterMs": 1 }));
        let kept = || {
            let now = state.live_entries.now(mini_contract::now_ms());
            (now["activities"].as_array().unwrap().len(), now["ended"].as_array().unwrap().len())
        };
        assert_eq!(kept().1, 1);
        assert!(state.live_entries.is_up("dev.a", "up"));

        let mut rx = state.events.subscribe();
        disconnect(state, "acct_live").await.unwrap();
        assert_eq!(kept(), (0, 0));
        let saved = state.store.kv_get("core:live", "entries").unwrap().unwrap();
        assert_eq!((&saved["up"], &saved["ended"]), (&json!([]), &json!([])));
        loop {
            let e = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.expect("island.ended").unwrap();
            if e.kind == "island.ended" {
                break;
            }
        }
        say("up", start("Focus"));
        assert!(state.live_entries.is_up("dev.a", "up"), "what starts next is kept as before");
    }

    /// `open` of the next `portal.feed`, for the account under test (this host has no apps, so only the shell's copy goes out).
    async fn next_feed(rx: &mut tokio::sync::broadcast::Receiver<std::sync::Arc<Event>>, account: &str) -> bool {
        loop {
            let e = tokio::time::timeout(Duration::from_secs(10), rx.recv()).await.expect("a portal.feed").unwrap();
            if e.kind == "portal.feed" && e.app_id.is_none() {
                assert_eq!((e.payload["account"].as_str(), e.payload["orgId"].as_str()), (Some(account), Some("org_1")));
                return e.payload["open"].as_bool().unwrap();
            }
        }
    }

    #[tokio::test]
    async fn apps_hear_that_the_live_feed_stopped_and_that_it_is_back_but_not_that_it_started() {
        use axum::{body::Body, response::Response, routing::get, Router};
        use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
        static OPENED: AtomicUsize = AtomicUsize::new(0);
        let router = Router::new().route(
            "/portal/v1/orgs/org_1/events",
            get(|| async {
                let open = futures_util::stream::once(async { Ok::<_, std::convert::Infallible>(axum::body::Bytes::from_static(b": open\n\n")) });
                // The first stream ends at once, as when the network goes; the next one stays.
                let body = if OPENED.fetch_add(1, SeqCst) == 0 {
                    Body::from_stream(open)
                } else {
                    Body::from_stream(futures_util::StreamExt::chain(open, futures_util::stream::pending()))
                };
                Response::builder().header("content-type", "text/event-stream").body(body).unwrap()
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let (_dir, host) = sync_host();
        org_member(&host.state, "acct_feed", &url);
        set_event_cursor(&host.state, "acct_feed", "org_1", 1);
        let mut rx = host.state.events.subscribe();
        spawn_event_sync(&host.state);
        assert!(!next_feed(&mut rx, "acct_feed").await, "the first word is that it stopped, not that it started");
        assert!(next_feed(&mut rx, "acct_feed").await, "then that it is back");
        assert_eq!(OPENED.load(SeqCst), 2);
    }

    #[tokio::test]
    async fn a_first_stream_keeps_the_place_it_started_at() {
        let (_dir, host) = sync_host();
        org_member(&host.state, "acct_new", "http://127.0.0.1:9");
        let acct = host.state.cached_accounts().unwrap().iter().find(|a| a.id == "acct_new").cloned().unwrap();
        host.state.store.kv_set(CURSOR_NS, &cursor_key("acct_new", "org_1"), &json!({ "epoch": 5 })).unwrap(); // as signing in leaves it
        let ready = SseFrame { event: "ready".into(), id: None, data: json!({ "epoch": 5, "head": 900 }).to_string() };
        handle_sse_frame(&host.state, &acct, "org_1", ready, &mut None).await.unwrap();
        assert_eq!(event_cursor(&host.state, "acct_new", "org_1"), Some(900), "not 0: a reconnect would bring all 900 as new");
    }

    #[test]
    fn a_large_package_has_longer_than_a_list() {
        assert_eq!(limits(Load::Small).timeouts().global, Some(Duration::from_secs(30)));
        let package = limits(Load::Package);
        // 50 MB at 1 Mbit/s.
        assert!(package.timeouts().global.unwrap() > Duration::from_secs(400));
        assert_eq!(package.timeout_per_read(), Some(Duration::from_secs(30)), "one that stands still ends soon");
    }

    thread_local! {
        /// How long this test's computer has slept: the time of day runs ahead by it.
        pub(super) static SLEPT_FOR: std::cell::Cell<Duration> = const { std::cell::Cell::new(Duration::ZERO) };
    }

    #[test]
    fn sleep_is_told_from_time_that_passed_and_from_a_clock_that_was_set() {
        let before = Clocks::now();
        let after = |day: u64, steady: u64| Clocks {
            day: before.day + Duration::from_secs(day),
            steady: before.steady + Duration::from_secs(steady),
        };
        assert!(before.slept_until(after(300, 5)), "five minutes went by and the steady clock counted five seconds");
        assert!(!before.slept_until(after(300, 300)), "the loop was only slow to look");
        assert!(!before.slept_until(after(8, 5)), "the clock was set right by three seconds");
        let set_back = Clocks { day: before.day - Duration::from_secs(3600), steady: before.steady + Duration::from_secs(5) };
        assert!(!before.slept_until(set_back));
    }

    #[tokio::test]
    async fn a_woken_computer_opens_the_stream_again_without_waiting_for_silence() {
        use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
        let opened = Arc::new(AtomicUsize::new(0));
        let count = opened.clone();
        let router = axum::Router::new().route("/portal/v1/orgs/org_1/events", axum::routing::get(move || async move {
            count.fetch_add(1, SeqCst);
            // Every stream stays open and says nothing more, like one whose network went away during sleep.
            let open = futures_util::stream::once(async { Ok::<_, std::convert::Infallible>(axum::body::Bytes::from_static(b": open\n\n")) });
            axum::response::Response::builder().header("content-type", "text/event-stream")
                .body(axum::body::Body::from_stream(futures_util::StreamExt::chain(open, futures_util::stream::pending()))).unwrap()
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let (_dir, host) = sync_host();
        org_member(&host.state, "acct_sleep", &url);
        set_event_cursor(&host.state, "acct_sleep", "org_1", 1);
        let mut rx = host.state.events.subscribe();
        spawn_event_sync(&host.state);
        until("the stream is open", || opened.load(SeqCst) == 1).await;
        tokio::time::sleep(WAKE_CHECK * 3).await;
        assert_eq!(opened.load(SeqCst), 1, "a quiet stream is left alone while the computer is awake");
        SLEPT_FOR.set(Duration::from_secs(300));
        let woke = std::time::Instant::now();
        assert!(!next_feed(&mut rx, "acct_sleep").await);
        assert!(next_feed(&mut rx, "acct_sleep").await);
        assert!(woke.elapsed() < Duration::from_secs(4), "{:?}", woke.elapsed());
        tokio::time::sleep(WAKE_CHECK * 3).await;
        assert_eq!(opened.load(SeqCst), 2, "once for one sleep");
    }

    #[tokio::test]
    async fn calls_cut_off_by_sleep_end_soon_and_a_read_is_asked_again() {
        use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
        static ASKED: AtomicUsize = AtomicUsize::new(0);
        // The first two calls are never answered, as on a connection that a sleep killed.
        let answer = || async {
            if ASKED.fetch_add(1, SeqCst) < 2 { std::future::pending::<()>().await }
            axum::Json(json!({"ok": true}))
        };
        let router = axum::Router::new().route("/portal/v1/x", axum::routing::get(answer).post(answer));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let (_dir, host) = sync_host();
        let acct = org_member(&host.state, "acct_cut", &url);
        let started = std::time::Instant::now();
        let (read, write, _) = tokio::join!(
            call(&host.state, &acct, "GET", "x", None),
            call(&host.state, &acct, "POST", "x", json_body(&json!({}))),
            async {
                until("both calls are out", || ASKED.load(SeqCst) == 2).await;
                forget_connections();
            }
        );
        assert_eq!(read.unwrap().status, 200);
        let lost = write.err().expect("nobody can say whether a change arrived");
        assert_eq!((lost.code, lost.message.as_str()), (ErrorCode::UpstreamError, CUT_BY_SLEEP));
        assert!(started.elapsed() < Duration::from_secs(10), "{:?}", started.elapsed());
        assert_eq!(host.state.cached_account("acct_cut").unwrap().unwrap().status, "online");
    }

    #[tokio::test]
    async fn a_stream_opened_again_over_http2_has_a_connection_of_its_own() {
        use axum::{body::Body, extract::ConnectInfo, response::Response, routing::get, Router};
        let router = Router::new().route("/", get(|ConnectInfo(from): ConnectInfo<std::net::SocketAddr>| async move {
            Response::builder().header("x-from", from.port()).body(Body::from_stream(futures_util::stream::pending::<Result<axum::body::Bytes, std::convert::Infallible>>())).unwrap()
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router.into_make_service_with_connect_info::<std::net::SocketAddr>()).await.unwrap() });
        let client = tls::sse_client_from(reqwest::Client::builder().no_proxy().http2_prior_knowledge()).unwrap();
        let first = client.get(&url).send().await.unwrap();
        assert_eq!(first.version(), reqwest::Version::HTTP_2);
        let again = client.get(&url).send().await.unwrap();
        assert_ne!(first.headers()["x-from"], again.headers()["x-from"], "the dead connection would have been asked again");
    }

    #[tokio::test]
    async fn the_stream_is_tried_again_as_soon_as_another_call_reaches_the_portal() {
        let (_dir, host) = sync_host();
        let acct = org_member(&host.state, "acct_retry", "http://127.0.0.1:9");
        set_status(&host.state, &acct, "offline");
        let key: Key = ("acct_retry".into(), "org_1".into());
        let weak = Arc::downgrade(&host.state);
        let started = std::time::Instant::now();
        let waiting = tokio::spawn(async move { wait_to_reopen(&weak, &key, Duration::from_secs(60)).await });
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(!waiting.is_finished());
        set_status(&host.state, &acct, "online");
        tokio::time::timeout(Duration::from_secs(5), waiting).await.expect("it did not wait out the minute").unwrap();
        assert!(started.elapsed() >= RETRY_FLOOR, "no hammering");
    }

    #[tokio::test]
    async fn dropping_portal_event_receiver_closes_a_quiet_stream() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let mut peer = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut headers = Vec::new();
            while !headers.ends_with(b"\r\n\r\n") {
                assert!(headers.len() < 4096);
                headers.push(socket.read_u8().await.unwrap());
            }
            let headers = String::from_utf8(headers).unwrap().to_ascii_lowercase();
            assert!(headers.starts_with("get /portal/v1/orgs/org_1/events?since=41 "));
            assert!(headers.contains("authorization: bearer fixture-token\r\n"));
            assert!(headers.contains("last-event-id: 41\r\n"));
            let frame = ": fixture ready\n\n";
            socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{frame}\r\n", frame.len()).as_bytes()).await.unwrap();
            // No more messages or keepalives. We should see EOF without having to wake the client reader.
            socket.read(&mut [0]).await.unwrap()
        });
        let (_dir, host) = sync_host();
        let acct = org_member(&host.state, "quiet_event_stream", &url);
        let mut chunks = match open_event_stream(&host.state, &acct, "org_1", Some(41)).await.unwrap() {
            StreamOpenOutcome::Stream(rx) => rx,
            _ => panic!("expected SSE stream"),
        };
        assert_eq!(chunks.recv().await.as_deref(), Some(b": fixture ready\n\n".as_slice()));
        drop(chunks);
        let stopped = tokio::time::timeout(Duration::from_secs(2), &mut peer).await;
        if stopped.is_err() {
            // Close the fixture socket even for the broken implementation so the test runtime can exit.
            peer.abort();
            let _ = peer.await;
        }
        assert_eq!(stopped.expect("dropping the receiver did not close the Portal connection").unwrap(), 0);
    }

    #[test]
    fn classify_stream_response_backs_off_on_overload_and_errors_without_polling_storm() {
        assert_eq!(classify_stream_response(200, "text/event-stream; charset=utf-8", None), StreamClass::Sse);
        // Only explicit non-SSE 2xx or 404/405/406/501 fall back to JSON polling.
        assert_eq!(classify_stream_response(200, "application/json", None), StreamClass::Unsupported);
        for st in [404, 405, 406, 501] {
            assert_eq!(classify_stream_response(st, "application/json", None), StreamClass::Unsupported);
        }
        // 429 / 5xx must NEVER trigger the 10-minute 5s JSON polling loop, and must honor clamped Retry-After.
        assert_eq!(
            classify_stream_response(429, "application/json", Some("12")),
            StreamClass::Backoff { retry_after_ms: Some(12_000), status: 429 }
        );
        assert_eq!(
            classify_stream_response(503, "text/plain", Some("9999")),
            StreamClass::Backoff { retry_after_ms: Some(300_000), status: 503 }
        );
        assert_eq!(
            classify_stream_response(502, "text/html", None),
            StreamClass::Backoff { retry_after_ms: None, status: 502 }
        );
        assert_eq!(
            classify_stream_response(401, "application/json", Some("5")),
            StreamClass::Backoff { retry_after_ms: None, status: 401 }
        );
        assert_eq!(
            classify_stream_response(403, "application/json", None),
            StreamClass::Backoff { retry_after_ms: None, status: 403 }
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn org_watcher_stops_on_sign_out_and_streams_without_reading_accounts() {
        let url = quiet_sse_portal().await;
        let (_dir, host) = sync_host();
        let state = &host.state;
        let acct = org_member(state, "acct_idle", &url);
        assert!(spawn_event_sync(state));
        until("the org is watched", || watching(state, "acct_idle")).await;
        tokio::time::sleep(Duration::from_millis(300)).await;

        // While nothing changes, the open stream and the supervisor leave the store alone (before: a read every second).
        probe::take();
        tokio::time::sleep(Duration::from_secs(3)).await;
        assert_eq!(probe::take().1, 0, "no account reads while idle");

        // Signing out ends the stream at once rather than at the next timer.
        set_status(state, &acct, "signed_out");
        until("the signed-out account's watcher stopped", || {
            !watching(state, "acct_idle")
        })
        .await;
        assert!(
            state
                .event_sync_started
                .load(std::sync::atomic::Ordering::SeqCst),
            "the account still exists"
        );

        // Back online: watched again.
        set_status(
            state,
            &AccountRow {
                status: "signed_out".into(),
                ..acct
            },
            "online",
        );
        until("the account is watched again", || {
            watching(state, "acct_idle")
        })
        .await;
    }
}
