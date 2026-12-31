//! Client side for `mini mcp`: an [`ActionGateway`] over a running host's HTTP API, the agent
//! connect/approval flow, and the command entry point.

use crate::{serve_io, ListChanges, McpServer, RequestWaiter, WaitOutcome};
use anyhow::{anyhow, bail, Context as _};
use mini_contract::{
    ActionDef, ActionGateway, ActionInfo, ActivityEvent, Actor, BoxFuture, ErrorCode, InvokeRequest, InvokeResponse,
    MiniError, MiniResult,
};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::time::Instant;

/// What a call says while Mini is closed.
const INVOKE_PATH: &str = "/api/v1/actions/invoke";
/// The host binds an "Allow once" to the action, its input and the session, so the same call again is covered by it.
const MAY_HAVE_RUN: &str = "It may have run: before you do it again, check whether what it changes is there. If the person was still being asked about it, make the same call with the same arguments once Mini is open: a yes they gave in the meantime counts for it.";
const NOT_RUNNING: &str = "Mini is not running. Start Mini, then try again.";
const SHORT: Duration = Duration::from_secs(15);
/// How long an action may run once it started: the most a manifest's `timeoutMs` may say, and a minute for the answer's way
/// back. Giving up earlier would tell the agent that the call failed while it still runs.
const LONGEST_ACTION: Duration = Duration::from_secs(10 * 60 + 60);
const CONNECT_POLL: Duration = Duration::from_secs(1);
/// The card waits ten minutes in Requests; Mini says so when they are over, so this only ends a wait Mini no longer answers.
const CONNECT_MAX: Duration = Duration::from_secs(11 * 60);

// ---------------------------------------------------------------- HTTP helpers

/// The most one answer may hold.
const MAX_BODY: usize = 32 * 1024 * 1024;

fn agent() -> reqwest::Client {
    // No proxy: Mini is on this computer, and the call carries its token. A client that names no proxy and no TLS cannot fail to build.
    reqwest::Client::builder().no_proxy().build().unwrap_or_default()
}

async fn send(agent: &reqwest::Client, method: &str, url: &str, token: Option<&str>, body: Option<&Value>, timeout: Duration) -> Result<(u16, Value), String> {
    let (status, text) = send_text(agent, method, url, token, body, timeout).await?;
    Ok((status, body_value(text)))
}

fn body_value(text: String) -> Value {
    if text.trim().is_empty() { Value::Null } else { serde_json::from_str(&text).unwrap_or(Value::String(text)) }
}

/// Revision of a response body: FNV-1a over its bytes.
fn body_revision(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3))
}

/// A call that got no whole answer. `arrived`: Mini may have it, because the connection was there when it broke.
#[derive(Debug)]
struct Lost {
    why: String,
    arrived: bool,
}

impl std::fmt::Display for Lost {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.why)
    }
}

impl From<Lost> for String {
    fn from(e: Lost) -> String {
        e.why
    }
}

fn lost(e: reqwest::Error) -> Lost {
    Lost { arrived: !e.is_connect() && !e.is_builder(), why: cause(e) }
}

/// What went wrong, at the bottom of the error's causes ("Connection refused"), without the address.
fn cause(e: reqwest::Error) -> String {
    if e.is_timeout() {
        return "no answer in time".into();
    }
    let e = e.without_url();
    let mut at: &dyn std::error::Error = &e;
    while let Some(under) = at.source() {
        at = under;
    }
    at.to_string()
}

/// The response status and body as received, not parsed. Dropping this future closes the connection, which is how Mini
/// learns that the caller is gone and withdraws the approval card the call was waiting on.
async fn send_text(agent: &reqwest::Client, method: &str, url: &str, token: Option<&str>, body: Option<&Value>, timeout: Duration) -> Result<(u16, String), Lost> {
    let mut call = match method {
        "POST" => agent.post(url).header("Content-Type", "application/json").body(body.map_or_else(|| "{}".into(), Value::to_string)),
        _ => agent.get(url).header("Accept", "application/json"),
    };
    if let Some(t) = token {
        call = call.bearer_auth(t);
    }
    let mut resp = call.timeout(timeout).send().await.map_err(lost)?;
    let status = resp.status().as_u16();
    // A truncated, oversized or undecodable body is an error, not an empty answer: an empty
    // `200` would read as "no actions" and wipe the tool list, or as a bare success elsewhere.
    let mut bytes = Vec::new();
    while let Some(part) = resp.chunk().await.map_err(lost)? {
        if bytes.len() + part.len() > MAX_BODY {
            return Err(Lost { why: format!("the answer is larger than {} MB", MAX_BODY / (1024 * 1024)), arrived: true });
        }
        bytes.extend_from_slice(&part);
    }
    let text = String::from_utf8(bytes).map_err(|_| Lost { why: "the answer is not text".into(), arrived: true })?;
    Ok((status, text))
}

fn error_from(status: u16, body: &Value) -> MiniError {
    if let Some(e) = body.get("error") {
        if let Ok(e) = serde_json::from_value::<MiniError>(e.clone()) {
            return e;
        }
    }
    let code = match status {
        401 => ErrorCode::Unauthenticated,
        403 => ErrorCode::Forbidden,
        404 => ErrorCode::NotFound,
        400 => ErrorCode::InvalidInput,
        408 | 504 => ErrorCode::Timeout,
        409 => ErrorCode::Conflict,
        _ => ErrorCode::UpstreamError,
    };
    MiniError::new(code, format!("Mini answered HTTP {status}"))
}

fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 200 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Parse one entry of `GET /api/v1/actions`.
fn parse_action(v: &Value) -> Option<ActionInfo> {
    let app_id = v.get("appId").and_then(Value::as_str).unwrap_or_default().to_string();
    let app_name = v.get("appName").and_then(Value::as_str).map(String::from).unwrap_or_else(|| app_id.clone());
    let def: ActionDef = serde_json::from_value(v.clone()).ok()?;
    Some(ActionInfo { app_id, app_name, def })
}

fn list_of<'a>(v: &'a Value, keys: &[&str]) -> Vec<&'a Value> {
    if let Some(a) = v.as_array() {
        return a.iter().collect();
    }
    for k in keys {
        if let Some(a) = v.get(*k).and_then(Value::as_array) {
            return a.iter().collect();
        }
    }
    vec![]
}

fn parse_invoke(status: u16, v: &Value) -> MiniResult<InvokeResponse> {
    let invocation = v.get("invocation").and_then(Value::as_str).unwrap_or_default().to_string();
    match v.get("status").and_then(Value::as_str) {
        Some("ok") => Ok(InvokeResponse::Ok { output: v.get("output").cloned().unwrap_or(Value::Null), invocation }),
        Some("pending") => {
            let request = v
                .get("request")
                .and_then(Value::as_str)
                .or_else(|| v.get("requestId").and_then(Value::as_str))
                .unwrap_or_default()
                .to_string();
            let expires_at = v.get("expiresAt").and_then(Value::as_i64).unwrap_or(0);
            Ok(InvokeResponse::Pending { request, expires_at, invocation })
        }
        Some("denied") => {
            let error = v
                .get("error")
                .and_then(|e| serde_json::from_value::<MiniError>(e.clone()).ok())
                .unwrap_or_else(|| MiniError::new(ErrorCode::RequestDenied, "Denied"));
            Ok(InvokeResponse::Denied { error, invocation })
        }
        _ => Err(error_from(status, v)),
    }
}

/// Map the body of `GET /api/v1/requests/{id}/wait`: either an invocation result, or the request itself.
fn parse_wait(request_id: &str, status: u16, v: &Value) -> MiniResult<WaitOutcome> {
    if status >= 400 {
        return Err(error_from(status, v));
    }
    if let Some(r) = v.get("result").filter(|r| r.is_object()) {
        return parse_invoke(status, r).map(WaitOutcome::Finished);
    }
    let req = v.get("request").filter(|r| r.is_object()).unwrap_or(v);
    if req.get("kind").is_some() {
        let expires_at = req.get("expiresAt").and_then(Value::as_i64).unwrap_or(0);
        return Ok(match req.get("status").and_then(Value::as_str) {
            Some("allowed") => WaitOutcome::Allowed,
            Some("denied") => WaitOutcome::Finished(InvokeResponse::Denied {
                error: MiniError::new(ErrorCode::RequestDenied, "The person denied this request"),
                invocation: String::new(),
            }),
            Some("expired") => WaitOutcome::Finished(InvokeResponse::Denied {
                error: MiniError::new(ErrorCode::RequestExpired, "The request expired before the person decided"),
                invocation: String::new(),
            }),
            _ => WaitOutcome::Finished(InvokeResponse::Pending { request: request_id.to_string(), expires_at, invocation: String::new() }),
        });
    }
    parse_invoke(status, v).map(WaitOutcome::Finished)
}

// ---------------------------------------------------------------- HttpGateway

/// [`ActionGateway`] over a running host's HTTP API, authenticated with a bearer token (the actor is
/// whatever the token says; the `actor` arguments are ignored).
#[derive(Clone)]
pub struct HttpGateway {
    at: At,
    token: String,
    agent: reqwest::Client,
}

/// Where the host is.
#[derive(Clone)]
enum At {
    /// Like `http://127.0.0.1:7410`.
    Url(String),
    /// Where this profile's `runtime.json` says, read for each call: Mini may start again on another port.
    Profile(PathBuf),
}

impl HttpGateway {
    /// `base_url` like `http://127.0.0.1:7410`.
    pub fn new(base_url: impl Into<String>, token: impl Into<String>) -> Self {
        Self { at: At::Url(base_url.into().trim_end_matches('/').to_string()), token: token.into(), agent: agent() }
    }

    /// The host of a profile, wherever it runs at the time of a call.
    pub fn of_profile(profile_dir: impl Into<PathBuf>, token: impl Into<String>) -> Self {
        Self { at: At::Profile(profile_dir.into()), token: token.into(), agent: agent() }
    }

    /// Where Mini is now. `Err` when it is not running: its old address is not tried then, because another program may have
    /// it by now and the call carries the token.
    fn base_now(&self) -> MiniResult<String> {
        match &self.at {
            At::Url(base) => Ok(base.clone()),
            At::Profile(profile) => discover(profile).map_err(|_| MiniError::new(ErrorCode::UpstreamError, NOT_RUNNING)),
        }
    }

    /// One call to Mini, and its answer as received.
    async fn text(&self, method: &str, path: &str, body: Option<&Value>, timeout: Duration) -> MiniResult<(u16, String)> {
        let base = self.base_now()?;
        let answer = send_text(&self.agent, method, &format!("{base}{path}"), Some(&self.token), body, timeout).await;
        answer.map_err(|e| {
            // "Cannot reach" would read as if nothing was done, and an agent would do it twice.
            let text = if e.arrived && path == INVOKE_PATH { format!("The connection to Mini was lost during this call ({e}). {MAY_HAVE_RUN}") } else { format!("Cannot reach Mini at {base}: {e}") };
            MiniError::new(ErrorCode::UpstreamError, text)
        })
    }

    fn call(&self, method: &'static str, path: String, body: Option<Value>, timeout: Duration) -> BoxFuture<'static, MiniResult<(u16, Value)>> {
        let this = self.clone();
        Box::pin(async move {
            let (status, text) = this.text(method, &path, body.as_ref(), timeout).await?;
            Ok((status, body_value(text)))
        })
    }

    fn get_ok(&self, path: String) -> BoxFuture<'static, MiniResult<Value>> {
        let f = self.call("GET", path, None, SHORT);
        Box::pin(async move {
            let (status, v) = f.await?;
            if (200..300).contains(&status) {
                Ok(v)
            } else {
                Err(error_from(status, &v))
            }
        })
    }
}

const ACTIONS_PATH: &str = "/api/v1/actions?context=current";

fn parse_actions(v: &Value) -> Vec<ActionInfo> {
    list_of(v, &["actions", "items"]).into_iter().filter_map(parse_action).collect()
}

impl ActionGateway for HttpGateway {
    fn list_actions(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        let f = self.get_ok(ACTIONS_PATH.into());
        Box::pin(async move { Ok(parse_actions(&f.await?)) })
    }

    fn invoke(&self, _actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        let timeout = Duration::from_millis(request.wait_ms) + LONGEST_ACTION;
        let body = serde_json::to_value(&request).unwrap_or(Value::Null);
        let f = self.call("POST", INVOKE_PATH.into(), Some(body), timeout);
        Box::pin(async move {
            let (status, v) = f.await?;
            parse_invoke(status, &v)
        })
    }

    fn list_apps(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Value>> {
        self.get_ok("/api/v1/apps?context=current".into())
    }

    fn activity(&self, _actor: Actor, limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>> {
        let f = self.get_ok(format!("/api/v1/activity?limit={}", limit.clamp(1, 500)));
        Box::pin(async move {
            let v = f.await?;
            Ok(list_of(&v, &["items", "events", "activity"])
                .into_iter()
                .filter_map(|e| serde_json::from_value::<ActivityEvent>(e.clone()).ok())
                .collect())
        })
    }
}

impl RequestWaiter for HttpGateway {
    fn wait_request(&self, _actor: Actor, request_id: String, timeout_ms: u64) -> BoxFuture<'static, MiniResult<WaitOutcome>> {
        if !safe_id(&request_id) {
            return Box::pin(async { Err(MiniError::invalid("bad request id")) });
        }
        let f = self.call(
            "GET",
            format!("/api/v1/requests/{request_id}/wait?timeoutMs={timeout_ms}"),
            None,
            Duration::from_millis(timeout_ms) + Duration::from_secs(60),
        );
        Box::pin(async move {
            let (status, v) = f.await?;
            parse_wait(&request_id, status, &v)
        })
    }
}

// ---------------------------------------------------------------- connect flow

/// File-name-safe slug of an agent name: `Claude Code` → `claude-code`. The saved token goes by it, so a name whose letters
/// are all of another script gets a mark of its own: without one, every such agent would use the token of the first.
pub fn slug(name: &str) -> String {
    let mut s = String::new();
    for c in name.chars().flat_map(|c| c.to_lowercase()) {
        if c.is_ascii_alphanumeric() {
            s.push(c);
        } else if !s.ends_with('-') && !s.is_empty() {
            s.push('-');
        }
    }
    let mut s = s.trim_end_matches('-').chars().take(60).collect::<String>();
    if s.is_empty() {
        s = "agent".into();
    }
    if !name.chars().any(|c| c.is_ascii_alphabetic()) && name.chars().any(char::is_alphanumeric) {
        s.push_str(&format!("-{:016x}", body_revision(&name.trim().to_lowercase())));
    }
    s
}

fn kind_for(name: &str) -> &'static str {
    let n = name.to_lowercase();
    if n.contains("claude") {
        "claude-code"
    } else if n.contains("codex") {
        "codex"
    } else if n.contains("cursor") {
        "cursor"
    } else {
        "mcp"
    }
}

fn discover(profile_dir: &Path) -> anyhow::Result<String> {
    let path = profile_dir.join("runtime.json");
    let text = std::fs::read_to_string(&path)
        .with_context(|| format!("Mini is not running (no {}). Start Mini first.", path.display()))?;
    let v: Value = serde_json::from_str(&text).with_context(|| format!("{} is not valid JSON", path.display()))?;
    let port = v.get("port").and_then(Value::as_u64).filter(|p| *p > 0 && *p <= 65535).ok_or_else(|| anyhow!("{} has no port", path.display()))?;
    Ok(format!("http://127.0.0.1:{port}"))
}

fn token_path(profile_dir: &Path, name: &str) -> PathBuf {
    profile_dir.join("agents").join(format!("{}.token", slug(name)))
}

/// Where the id of a connection request is kept while it waits, so the next start waits on the same card.
fn asked_path(token_path: &Path) -> PathBuf {
    token_path.with_extension("request")
}

/// Write a file only this person can read.
fn save_private(path: &Path, text: &str) -> anyhow::Result<()> {
    let dir = path.parent().ok_or_else(|| anyhow!("bad token path"))?;
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        // Two agents may start at once: each writes a file of its own.
        let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
        {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp)?;
            f.write_all(text.as_bytes())?;
            f.sync_all()?;
        }
        std::fs::rename(&tmp, path)?;
    }
    #[cfg(not(unix))]
    std::fs::write(path, text)?;
    Ok(())
}

fn token_in(v: &Value) -> Option<String> {
    v.get("token").and_then(Value::as_str).filter(|t| !t.is_empty()).map(String::from)
}

/// Mini could not be asked: it is closed, starting or locked. Anything else that goes wrong is its answer.
#[derive(Debug)]
struct Away(String);

impl std::fmt::Display for Away {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Away {}

/// What a look at a connection request found.
enum Asked {
    Token(String),
    Waiting,
    /// Mini never hands out this request's token: it was denied, ran out, is unknown or was handed out before.
    Over(MiniError),
}

/// One agent's way into Mini: its saved token, or a card in Requests and the token its yes brings.
struct Connect<'a> {
    agent: reqwest::Client,
    profile: &'a Path,
    name: &'a str,
    kind: &'a str,
    token_path: PathBuf,
}

impl<'a> Connect<'a> {
    fn new(profile: &'a Path, name: &'a str, kind: &'a str) -> Self {
        Self { agent: agent(), profile, name, kind, token_path: token_path(profile, name) }
    }

    async fn send(&self, method: &str, path: &str, token: Option<&str>, body: Option<&Value>, timeout: Duration) -> anyhow::Result<(u16, Value)> {
        // Looked up for each call: Mini may start again on another port while the card waits.
        let url = discover(self.profile).map_err(|e| Away(e.to_string()))?;
        let answer = send(&self.agent, method, &format!("{url}{path}"), token, body, timeout).await;
        let (status, v) = answer.map_err(|e| Away(format!("Cannot reach Mini at {url}: {e}")))?;
        // Locked: it knows no agent and takes no request until the person opens it.
        if v["error"]["detail"]["reason"] == "sealed_locked" {
            bail!(Away("Mini is locked. Unlock Mini, then try again.".into()));
        }
        Ok((status, v))
    }

    /// The saved token, if Mini still accepts it (removed when Mini rejects it).
    async fn saved(&self) -> anyhow::Result<Option<String>> {
        let Ok(token) = std::fs::read_to_string(&self.token_path) else { return Ok(None) };
        let token = token.trim().to_string();
        if token.is_empty() {
            return Ok(None);
        }
        let (status, _) = self.send("GET", "/api/v1/actions", Some(&token), None, SHORT).await?;
        match status {
            200..=299 => Ok(Some(token)),
            401 | 403 => {
                // Revoked in Settings › Connected agents: forget it and ask again.
                let _ = std::fs::remove_file(&self.token_path);
                Ok(None)
            }
            s => bail!(Away(format!("Mini answered HTTP {s} while checking the saved agent token"))),
        }
    }

    /// Looks at request `id`, for up to `wait` while nobody has answered it. The token of a yes is saved.
    async fn look(&self, id: &str, wait: Duration) -> anyhow::Result<Asked> {
        let path = format!("/api/v1/agents/connect/{id}?waitMs={}", wait.as_millis());
        let (status, v) = self.send("GET", &path, None, None, wait + SHORT).await?;
        if (200..300).contains(&status) {
            if let Some(t) = token_in(&v) {
                save_private(&self.token_path, &t)?;
                self.forget_request();
                return Ok(Asked::Token(t));
            }
            return Ok(match v.get("status").and_then(Value::as_str) {
                Some("denied") => Asked::Over(MiniError::new(ErrorCode::RequestDenied, "The connection was denied.")),
                Some("expired") => Asked::Over(MiniError::new(ErrorCode::RequestExpired, "Nobody approved the connection in time.")),
                _ => Asked::Waiting,
            });
        }
        if !(400..500).contains(&status) || status == 429 {
            return Ok(Asked::Waiting);
        }
        let e = error_from(status, &v);
        if e.code == ErrorCode::Conflict {
            // Another session of this agent waited on the same card and has the token: it is saved for both.
            for _ in 0..20 {
                if let Some(t) = self.saved().await? {
                    return Ok(Asked::Token(t));
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
        self.forget_request();
        Ok(Asked::Over(e))
    }

    fn forget_request(&self) {
        let _ = std::fs::remove_file(asked_path(&self.token_path));
    }

    /// The token, or the id of the request that waits for the person: the one from an earlier start while its card is
    /// still there, and otherwise a new one.
    async fn start(&self) -> anyhow::Result<Result<String, String>> {
        if let Some(t) = self.saved().await? {
            return Ok(Ok(t));
        }
        let asked = std::fs::read_to_string(asked_path(&self.token_path)).map(|id| id.trim().to_string());
        if let Some(id) = asked.ok().filter(|id| safe_id(id)) {
            match self.look(&id, Duration::ZERO).await? {
                Asked::Token(t) => return Ok(Ok(t)),
                Asked::Waiting => return Ok(Err(id)),
                Asked::Over(_) => {}
            }
        }
        let body = json!({ "name": self.name, "kind": self.kind });
        let (status, v) = self.send("POST", "/api/v1/agents/connect", None, Some(&body), SHORT).await?;
        if !(200..300).contains(&status) {
            bail!("Mini refused the connection request: {}", error_from(status, &v).message);
        }
        if let Some(t) = token_in(&v) {
            save_private(&self.token_path, &t)?;
            return Ok(Ok(t));
        }
        let id = ["requestId", "request", "id"]
            .iter()
            .find_map(|k| v.get(*k).and_then(Value::as_str))
            .ok_or_else(|| anyhow!("Mini did not return a request id"))?;
        if !safe_id(id) {
            bail!("Mini returned a malformed request id");
        }
        // Best effort: without the file the next start asks with a card of its own.
        let _ = save_private(&asked_path(&self.token_path), id);
        Ok(Err(id.to_string()))
    }

    /// Waits until the person answered request `id`.
    async fn wait(&self, id: &str, every: Duration, max: Duration) -> anyhow::Result<String> {
        let name = self.name;
        let started = Instant::now();
        loop {
            // The host long-polls with `waitMs` (it caps it at 60 s), so this is mostly idle waiting.
            let left = max.saturating_sub(started.elapsed());
            match self.look(id, left.min(Duration::from_secs(25))).await {
                Ok(Asked::Token(t)) => return Ok(t),
                Ok(Asked::Waiting) => {}
                Ok(Asked::Over(e)) if matches!(e.code, ErrorCode::RequestExpired | ErrorCode::Timeout) => {
                    bail!("Nobody approved “{name}” in Mini in time ({})", e.message)
                }
                Ok(Asked::Over(e)) => bail!("“{name}” was not allowed in Mini ({})", e.message),
                Err(e) if e.is::<Away>() => tracing::warn!("waiting for approval: {e}"),
                Err(e) => return Err(e),
            }
            if started.elapsed() >= max {
                bail!("Timed out waiting for “{name}” to be approved in Mini");
            }
            tokio::time::sleep(every).await;
        }
    }
}

/// Find the running host, reuse the saved agent token or ask the person to approve this agent, and
/// return `(host_url, token)`. Prints the approval prompt to stderr. Waits as long as the card does (10 minutes).
pub async fn connect_external(profile_dir: &Path, name: &str, kind: &str) -> anyhow::Result<(String, String)> {
    connect_external_with(profile_dir, name, kind, CONNECT_POLL, CONNECT_MAX).await
}

/// [`connect_external`] with explicit poll interval and overall timeout.
pub async fn connect_external_with(profile_dir: &Path, name: &str, kind: &str, every: Duration, max: Duration)
    -> anyhow::Result<(String, String)> {
    let connect = Connect::new(profile_dir, name, kind);
    let token = match connect.start().await? {
        Ok(t) => t,
        Err(id) => {
            eprintln!("Approve “{name}” in Mini (Requests)");
            connect.wait(&id, every, max).await?
        }
    };
    Ok((discover(profile_dir)?, token))
}

// ---------------------------------------------------------------- lazy gateway for `mini mcp`

enum LazyState {
    Waiting(String),
    Ready(Arc<HttpGateway>),
    Failed(String),
}

/// Serves MCP right away while the person approves the agent, so MCP clients do not time out.
/// Until approved, only the core tools exist and calls explain what to do.
struct LazyGateway {
    state: RwLock<LazyState>,
}

impl LazyGateway {
    fn ready(&self) -> Result<Arc<HttpGateway>, MiniError> {
        match &*self.state.read().map_err(|_| MiniError::internal("state poisoned"))? {
            LazyState::Ready(g) => Ok(g.clone()),
            LazyState::Waiting(m) => Err(MiniError::forbidden(m.clone())),
            LazyState::Failed(m) => Err(MiniError::new(ErrorCode::Unauthenticated, m.clone())),
        }
    }
}

impl ListChanges for HttpGateway {
    fn list_if_changed(&self, _actor: Actor, known: Option<u64>) -> BoxFuture<'static, MiniResult<(u64, Option<Vec<ActionInfo>>)>> {
        let this = self.clone();
        Box::pin(async move {
            let (status, text) = this.text("GET", ACTIONS_PATH, None, SHORT).await?;
            if !(200..300).contains(&status) {
                return Err(error_from(status, &body_value(text)));
            }
            let revision = body_revision(&text);
            if known == Some(revision) {
                return Ok((revision, None));
            }
            Ok((revision, Some(parse_actions(&body_value(text)))))
        })
    }
}

/// Revision of the empty list a [`LazyGateway`] shows until the agent is approved.
const NOT_READY_REVISION: u64 = 0;

impl ListChanges for LazyGateway {
    fn list_if_changed(&self, actor: Actor, known: Option<u64>) -> BoxFuture<'static, MiniResult<(u64, Option<Vec<ActionInfo>>)>> {
        match self.ready() {
            Ok(g) => g.list_if_changed(actor, known),
            Err(_) => {
                let actions = (known != Some(NOT_READY_REVISION)).then(Vec::new);
                Box::pin(async move { Ok((NOT_READY_REVISION, actions)) })
            }
        }
    }
}

impl ActionGateway for LazyGateway {
    fn list_actions(&self, actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        match self.ready() {
            Ok(g) => g.list_actions(actor),
            Err(_) => Box::pin(async { Ok(vec![]) }),
        }
    }
    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        match self.ready() {
            Ok(g) => g.invoke(actor, request),
            Err(e) => Box::pin(async move { Err(e) }),
        }
    }
    fn list_apps(&self, actor: Actor) -> BoxFuture<'static, MiniResult<Value>> {
        match self.ready() {
            Ok(g) => g.list_apps(actor),
            Err(e) => Box::pin(async move { Err(e) }),
        }
    }
    fn activity(&self, actor: Actor, limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>> {
        match self.ready() {
            Ok(g) => g.activity(actor, limit),
            Err(e) => Box::pin(async move { Err(e) }),
        }
    }
}

impl RequestWaiter for LazyGateway {
    fn wait_request(&self, actor: Actor, request_id: String, timeout_ms: u64) -> BoxFuture<'static, MiniResult<WaitOutcome>> {
        match self.ready() {
            Ok(g) => g.wait_request(actor, request_id, timeout_ms),
            Err(e) => Box::pin(async move { Err(e) }),
        }
    }
}

/// `mini mcp [--name "Claude Code"]`: connect to the running host (approval on first use) and serve
/// MCP on stdin/stdout. Diagnostics go to stderr only.
pub async fn run_mcp_command(profile_dir: &Path, name: &str, compact: bool) -> anyhow::Result<()> {
    run_mcp_command_over(profile_dir, name, compact, tokio::io::stdin(), tokio::io::stdout(), Pace::default()).await
}

/// How often [`run_mcp_command`] looks at things.
#[derive(Clone, Copy, Debug)]
pub struct Pace {
    /// Between two looks at a connection that waits for the person.
    pub connect: Duration,
    /// Between two looks at the tool list.
    pub list: Duration,
}

impl Default for Pace {
    fn default() -> Self {
        Self { connect: CONNECT_POLL, list: Duration::from_secs(15) }
    }
}

/// [`run_mcp_command`] over any reader and writer, at a pace of the caller's.
pub async fn run_mcp_command_over<R, W>(profile_dir: &Path, name: &str, compact: bool, reader: R, writer: W, pace: Pace) -> anyhow::Result<()>
where
    R: AsyncRead + Unpin + Send + 'static,
    W: AsyncWrite + Unpin + Send + 'static,
{
    let name = name.trim();
    let name = if name.is_empty() { "MCP agent" } else { name };
    let kind = kind_for(name);

    // Fast path: Mini is there and the token is saved, so the client's first list is already whole. An answer that is no
    // answer to the request itself (too many agents wait, say) ends the command, and the client shows it.
    let mut away = NOT_RUNNING.to_string();
    let start = match Connect::new(profile_dir, name, kind).start().await {
        Ok(start) => Some(start),
        Err(e) if e.is::<Away>() => {
            eprintln!("{e}");
            away = e.to_string();
            None
        }
        Err(e) => return Err(e),
    };
    let ready = {
        let profile = profile_dir.to_path_buf();
        move |token: String| LazyState::Ready(Arc::new(HttpGateway::of_profile(profile.clone(), token)))
    };
    let approve = format!("Approve “{name}” in Mini (Requests) first, then try again.");
    let lazy = Arc::new(LazyGateway {
        state: RwLock::new(match &start {
            Some(Ok(t)) => ready(t.clone()),
            Some(Err(_)) => LazyState::Waiting(approve.clone()),
            None => LazyState::Waiting(away),
        }),
    });
    let server = Arc::new(McpServer::new(lazy.clone()).with_waiter(lazy.clone()).with_list_changes(lazy.clone()).with_compact(compact));

    if let Some(Ok(_)) = start {
        eprintln!("Connected to Mini as “{name}”.");
    } else {
        let (lazy, server, profile, name) = (lazy.clone(), server.clone(), profile_dir.to_path_buf(), name.to_string());
        tokio::spawn(async move {
            let set = |state: LazyState| {
                if let Ok(mut s) = lazy.state.write() {
                    *s = state;
                }
            };
            let connect = Connect::new(&profile, &name, kind);
            let mut start = start;
            let token = loop {
                match start {
                    Some(Ok(t)) => break Ok(t),
                    Some(Err(id)) => {
                        eprintln!("Approve “{name}” in Mini (Requests)");
                        set(LazyState::Waiting(approve));
                        break connect.wait(&id, pace.connect, CONNECT_MAX).await;
                    }
                    None => tokio::time::sleep(pace.connect).await,
                }
                start = match connect.start().await {
                    Ok(s) => Some(s),
                    Err(e) if e.is::<Away>() => {
                        set(LazyState::Waiting(e.to_string()));
                        None
                    }
                    Err(e) => break Err(e),
                };
            };
            match token {
                Ok(t) => {
                    eprintln!("“{name}” is connected to Mini.");
                    set(ready(t));
                }
                Err(e) => {
                    eprintln!("{e}");
                    set(LazyState::Failed(format!("{e}. Restart this MCP server to ask again.")));
                }
            }
            server.notify_tools_changed();
        });
    }

    let actor = Actor::External { agent_id: slug(name), name: name.to_string() };
    serve_io(server, actor, reader, writer, Some(pace.list)).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn body_revisions() {
        let body = r#"{"actions":[{"id":"a.b.v1"}]}"#;
        assert_eq!(body_revision(body), body_revision(r#"{"actions":[{"id":"a.b.v1"}]}"#));
        assert_ne!(body_revision(body), body_revision(r#"{"actions":[{"id":"a.c.v1"}]}"#));
        assert_ne!(body_revision(""), NOT_READY_REVISION);
    }

    #[test]
    fn slugs() {
        assert_eq!(slug("Claude Code"), "claude-code");
        assert_eq!(slug("  ../Évil//name  "), "vil-name");
        assert_eq!(slug("***"), "agent");
        // Names in another script are different agents, and never share a token.
        for (a, b) in [("Клод", "Агент"), ("Клод 2", "Агент 2"), ("助手", "代理")] {
            assert_ne!(slug(a), slug(b));
            assert_eq!(slug(a), slug(&format!(" {a} ")));
            assert!(slug(a).chars().all(|c| c.is_ascii_alphanumeric() || c == '-'), "{}", slug(a));
        }
    }

    #[test]
    fn tolerant_action_parse() {
        let v: Value = serde_json::from_str(
            r#"{"id":"a.b.v1","appId":"x","appName":"X","id":"a.b.v1","title":"t","sideEffect":"local","handler":"worker"}"#,
        )
        .unwrap();
        let a = parse_action(&v).unwrap();
        assert_eq!(a.def.id, "a.b.v1");
        assert_eq!(a.app_name, "X");
    }

    #[test]
    fn wait_shapes() {
        let req = json!({"id": "req_1", "kind": "action", "status": "allowed"});
        assert!(matches!(parse_wait("req_1", 200, &req).unwrap(), WaitOutcome::Allowed));
        let req = json!({"id": "req_1", "kind": "action", "status": "denied"});
        assert!(matches!(parse_wait("req_1", 200, &req).unwrap(), WaitOutcome::Finished(InvokeResponse::Denied { .. })));
        let res = json!({"status": "ok", "output": {"id": 1}, "invocation": "inv"});
        assert!(matches!(parse_wait("req_1", 200, &res).unwrap(), WaitOutcome::Finished(InvokeResponse::Ok { .. })));
        assert!(parse_wait("req_1", 404, &json!({"error": {"code": "not_found", "message": "x"}})).is_err());
    }

    /// A loopback server that answers one connection with `head` then `body` and closes.
    fn one_shot(head: String, body: &'static [u8]) -> (String, std::thread::JoinHandle<()>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let h = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            s.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut buf = [0u8; 4096];
            let mut got = Vec::new();
            while !got.windows(4).any(|w| w == b"\r\n\r\n") {
                match s.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => got.extend_from_slice(&buf[..n]),
                }
            }
            let _ = s.write_all(head.as_bytes());
            let _ = s.write_all(body);
            let _ = s.flush();
            // Dropping the stream closes it, mid-body when `head` promised more.
        });
        (base, h)
    }

    const ACTIONS_BODY: &[u8] = br#"{"actions":[{"id":"a.b.v1","appId":"x","appName":"X"}]}"#;

    /// Many work computers set `HTTPS_PROXY` for every program. Mini is on this computer: the call must go straight to it.
    #[tokio::test]
    async fn a_proxy_in_the_environment_is_not_used_for_mini() {
        const CHILD: &str = "MINI_MCP_TEST_PROXY_CHILD";
        if std::env::var_os(CHILD).is_none() {
            // The environment belongs to the whole process, so the check runs in one of its own.
            let me = std::env::current_exe().unwrap();
            let out = std::process::Command::new(me)
                .args(["--exact", "client::tests::a_proxy_in_the_environment_is_not_used_for_mini", "--nocapture"])
                .envs([(CHILD, "1"), ("HTTPS_PROXY", "http://127.0.0.1:1"), ("HTTP_PROXY", "http://127.0.0.1:1"), ("ALL_PROXY", "http://127.0.0.1:1")])
                .env_remove("NO_PROXY")
                .env_remove("no_proxy")
                .output()
                .unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
            return;
        }
        let (base, h) = one_shot(
            format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", ACTIONS_BODY.len()),
            ACTIONS_BODY,
        );
        let answer = send_text(&agent(), "GET", &format!("{base}{ACTIONS_PATH}"), Some("t"), None, Duration::from_secs(5)).await;
        assert_eq!(answer.expect("the call goes to Mini, not to the proxy").0, 200);
        h.join().unwrap();
    }

    #[tokio::test]
    async fn truncated_body_is_an_error_not_empty_success() {
        let promised = ACTIONS_BODY.len() + 64;
        let (base, h) = one_shot(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {promised}\r\nConnection: close\r\n\r\n"), ACTIONS_BODY);
        let r = send_text(&agent(), "GET", &format!("{base}{ACTIONS_PATH}"), Some("t"), None, Duration::from_secs(5)).await;
        h.join().unwrap();
        assert!(r.is_err(), "a short body must not read as success: {r:?}");
    }

    #[tokio::test]
    async fn complete_body_still_reads() {
        let (base, h) = one_shot(
            format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", ACTIONS_BODY.len()),
            ACTIONS_BODY,
        );
        let (status, text) = send_text(&agent(), "GET", &format!("{base}{ACTIONS_PATH}"), Some("t"), None, Duration::from_secs(5)).await.unwrap();
        h.join().unwrap();
        assert_eq!(status, 200);
        assert_eq!(text.as_bytes(), ACTIONS_BODY);
    }

    #[tokio::test]
    async fn truncated_action_list_is_an_upstream_error_not_an_empty_list() {
        let promised = ACTIONS_BODY.len() + 64;
        let (base, h) = one_shot(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {promised}\r\nConnection: close\r\n\r\n"), ACTIONS_BODY);
        let gw = HttpGateway::new(base, "t");
        let actor = Actor::External { agent_id: "ag_1".into(), name: "A".into() };
        let r = gw.list_if_changed(actor, None).await;
        h.join().unwrap();
        match r {
            Err(e) => assert_eq!(e.code, ErrorCode::UpstreamError, "{e:?}"),
            Ok((rev, list)) => panic!("truncated list read as success: revision {rev}, {list:?}"),
        }
    }
}
