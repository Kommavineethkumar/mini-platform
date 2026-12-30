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
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncWrite};

const SHORT: Duration = Duration::from_secs(15);
/// How long an action may run once it started: the most a manifest's `timeoutMs` may say, and a minute for the answer's way
/// back. Giving up earlier would tell the agent that the call failed while it still runs.
const LONGEST_ACTION: Duration = Duration::from_secs(10 * 60 + 60);
const CONNECT_POLL: Duration = Duration::from_secs(1);
const CONNECT_MAX: Duration = Duration::from_secs(5 * 60);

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
async fn send_text(agent: &reqwest::Client, method: &str, url: &str, token: Option<&str>, body: Option<&Value>, timeout: Duration) -> Result<(u16, String), String> {
    let mut call = match method {
        "POST" => agent.post(url).header("Content-Type", "application/json").body(body.map_or_else(|| "{}".into(), Value::to_string)),
        _ => agent.get(url).header("Accept", "application/json"),
    };
    if let Some(t) = token {
        call = call.bearer_auth(t);
    }
    let mut resp = call.timeout(timeout).send().await.map_err(cause)?;
    let status = resp.status().as_u16();
    // A truncated, oversized or undecodable body is an error, not an empty answer: an empty
    // `200` would read as "no actions" and wipe the tool list, or as a bare success elsewhere.
    let mut bytes = Vec::new();
    while let Some(part) = resp.chunk().await.map_err(cause)? {
        if bytes.len() + part.len() > MAX_BODY {
            return Err(format!("the answer is larger than {} MB", MAX_BODY / (1024 * 1024)));
        }
        bytes.extend_from_slice(&part);
    }
    let text = String::from_utf8(bytes).map_err(|_| "the answer is not text".to_string())?;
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
    base: String,
    token: String,
    agent: reqwest::Client,
    /// The profile whose `runtime.json` says where Mini is now: it may start again on another port.
    profile: Option<PathBuf>,
}

impl HttpGateway {
    /// `base_url` like `http://127.0.0.1:7410`.
    pub fn new(base_url: impl Into<String>, token: impl Into<String>) -> Self {
        Self { base: base_url.into().trim_end_matches('/').to_string(), token: token.into(), agent: agent(), profile: None }
    }

    /// Look in `profile_dir` before each call for where Mini is, so a Mini that was started again is found. While the file is
    /// half written, the last known address is tried.
    fn following(mut self, profile_dir: &Path) -> Self {
        self.profile = Some(profile_dir.to_path_buf());
        self
    }

    pub fn base_url(&self) -> &str {
        &self.base
    }

    /// Where Mini is now. `Err` when it is not running: its old address is not tried then, because another program may have
    /// it by now and the call carries the token.
    fn base_now(&self) -> MiniResult<String> {
        let Some(profile) = &self.profile else { return Ok(self.base.clone()) };
        match discover(profile) {
            Ok(base) => Ok(base),
            Err(_) if profile.join("runtime.json").exists() => Ok(self.base.clone()),
            Err(_) => Err(MiniError::new(ErrorCode::UpstreamError, "Mini is not running. Start Mini, then try again.")),
        }
    }

    /// One call to Mini, and its answer as received.
    async fn text(&self, method: &str, path: &str, body: Option<&Value>, timeout: Duration) -> MiniResult<(u16, String)> {
        let base = self.base_now()?;
        let answer = send_text(&self.agent, method, &format!("{base}{path}"), Some(&self.token), body, timeout).await;
        answer.map_err(|e| MiniError::new(ErrorCode::UpstreamError, format!("Cannot reach Mini at {base}: {e}")))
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
        let f = self.call("POST", "/api/v1/actions/invoke".into(), Some(body), timeout);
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

/// File-name-safe slug of an agent name: `Claude Code` → `claude-code`.
pub fn slug(name: &str) -> String {
    let mut s = String::new();
    for c in name.chars().flat_map(|c| c.to_lowercase()) {
        if c.is_ascii_alphanumeric() {
            s.push(c);
        } else if !s.ends_with('-') && !s.is_empty() {
            s.push('-');
        }
    }
    let s = s.trim_end_matches('-').chars().take(60).collect::<String>();
    if s.is_empty() {
        "agent".into()
    } else {
        s
    }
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

fn save_token(path: &Path, token: &str) -> anyhow::Result<()> {
    let dir = path.parent().ok_or_else(|| anyhow!("bad token path"))?;
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        let tmp = path.with_extension("token.tmp");
        {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp)?;
            f.write_all(token.as_bytes())?;
            f.sync_all()?;
        }
        std::fs::rename(&tmp, path)?;
    }
    #[cfg(not(unix))]
    std::fs::write(path, token)?;
    Ok(())
}

/// A saved token, if the host still accepts it (removed when the host rejects it).
async fn saved_token(agent: &reqwest::Client, url: &str, path: &Path) -> anyhow::Result<Option<String>> {
    let Ok(token) = std::fs::read_to_string(path) else { return Ok(None) };
    let token = token.trim().to_string();
    if token.is_empty() {
        return Ok(None);
    }
    let (status, _) = send(agent, "GET", &format!("{url}/api/v1/actions"), Some(&token), None, SHORT)
        .await
        .map_err(|e| anyhow!("Cannot reach Mini at {url}: {e}"))?;
    match status {
        200..=299 => Ok(Some(token)),
        401 | 403 => {
            // Revoked in Settings › Connected agents: forget it and ask again.
            let _ = std::fs::remove_file(path);
            Ok(None)
        }
        s => bail!("Mini answered HTTP {s} while checking the saved agent token"),
    }
}

enum ConnectStart {
    Token(String),
    Request(String),
}

fn token_in(v: &Value) -> Option<String> {
    v.get("token").and_then(Value::as_str).filter(|t| !t.is_empty()).map(String::from)
}

async fn start_connect(agent: &reqwest::Client, url: &str, name: &str, kind: &str) -> anyhow::Result<ConnectStart> {
    let (status, v) = send(agent, "POST", &format!("{url}/api/v1/agents/connect"), None, Some(&json!({ "name": name, "kind": kind })), SHORT)
        .await
        .map_err(|e| anyhow!("Cannot reach Mini at {url}: {e}"))?;
    if !(200..300).contains(&status) {
        bail!("Mini refused the connection request: {}", error_from(status, &v).message);
    }
    if let Some(t) = token_in(&v) {
        return Ok(ConnectStart::Token(t));
    }
    let rid = ["requestId", "request", "id"]
        .iter()
        .find_map(|k| v.get(*k).and_then(Value::as_str))
        .ok_or_else(|| anyhow!("Mini did not return a request id"))?;
    if !safe_id(rid) {
        bail!("Mini returned a malformed request id");
    }
    Ok(ConnectStart::Request(rid.to_string()))
}

async fn poll_connect(agent: &reqwest::Client, url: &str, name: &str, request_id: &str, every: Duration, max: Duration) -> anyhow::Result<String> {
    let started = Instant::now();
    loop {
        // The host long-polls with `waitMs` (it caps it at 60 s), so this is mostly idle waiting.
        let left = max.saturating_sub(started.elapsed());
        let wait_ms = left.min(Duration::from_secs(25)).as_millis();
        let poll_url = format!("{url}/api/v1/agents/connect/{request_id}?waitMs={wait_ms}");
        match send(agent, "GET", &poll_url, None, None, Duration::from_millis(wait_ms as u64) + SHORT).await {
            Ok((status, v)) => {
                if (200..300).contains(&status) {
                    if let Some(t) = token_in(&v) {
                        return Ok(t);
                    }
                    match v.get("status").and_then(Value::as_str) {
                        Some("denied") => bail!("“{name}” was not allowed in Mini"),
                        Some("expired") => bail!("The connection request for “{name}” expired in Mini"),
                        _ => {}
                    }
                } else if (400..500).contains(&status) && status != 429 {
                    let e = error_from(status, &v);
                    match e.code {
                        ErrorCode::RequestExpired | ErrorCode::Timeout => {
                            bail!("Nobody approved “{name}” in Mini in time ({})", e.message)
                        }
                        _ => bail!("“{name}” was not allowed in Mini ({})", e.message),
                    }
                }
            }
            Err(e) => tracing::warn!("waiting for approval: {e}"),
        }
        if started.elapsed() >= max {
            bail!("Timed out waiting for “{name}” to be approved in Mini");
        }
        tokio::time::sleep(every).await;
    }
}

/// Find the running host, reuse the saved agent token or ask the person to approve this agent, and
/// return `(host_url, token)`. Prints the approval prompt to stderr. Times out after 5 minutes.
pub async fn connect_external(profile_dir: &Path, name: &str, kind: &str) -> anyhow::Result<(String, String)> {
    connect_external_with(profile_dir, name, kind, CONNECT_POLL, CONNECT_MAX).await
}

/// [`connect_external`] with explicit poll interval and overall timeout.
pub async fn connect_external_with(profile_dir: &Path, name: &str, kind: &str, every: Duration, max: Duration)
    -> anyhow::Result<(String, String)> {
    let agent = agent();
    let url = discover(profile_dir)?;
    let path = token_path(profile_dir, name);
    if let Some(t) = saved_token(&agent, &url, &path).await? {
        return Ok((url, t));
    }
    let token = match start_connect(&agent, &url, name, kind).await? {
        ConnectStart::Token(t) => t,
        ConnectStart::Request(rid) => {
            eprintln!("Approve “{name}” in Mini (Requests)");
            poll_connect(&agent, &url, name, &rid, every, max).await?
        }
    };
    save_token(&path, &token)?;
    Ok((url, token))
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

    // Fast path: host discovery and a saved token, or a new approval request.
    let agent = agent();
    let url = discover(profile_dir)?;
    let path = token_path(profile_dir, name);
    let first = match saved_token(&agent, &url, &path).await? {
        Some(t) => Ok(t),
        None => match start_connect(&agent, &url, name, kind).await? {
            ConnectStart::Token(t) => {
                save_token(&path, &t)?;
                Ok(t)
            }
            ConnectStart::Request(rid) => Err(rid),
        },
    };
    let lazy = Arc::new(LazyGateway {
        state: RwLock::new(match &first {
            Ok(t) => LazyState::Ready(Arc::new(HttpGateway::new(url.clone(), t.clone()).following(profile_dir))),
            Err(_) => LazyState::Waiting(format!("Approve “{name}” in Mini (Requests) first, then try again.")),
        }),
    });
    let server = Arc::new(McpServer::new(lazy.clone()).with_waiter(lazy.clone()).with_list_changes(lazy.clone()).with_compact(compact));

    if let Err(rid) = first {
        eprintln!("Approve “{name}” in Mini (Requests)");
        let (lazy, server, profile, name, url) = (lazy.clone(), server.clone(), profile_dir.to_path_buf(), name.to_string(), url.clone());
        tokio::spawn(async move {
            let res = match poll_connect(&agent, &url, &name, &rid, pace.connect, CONNECT_MAX).await {
                Ok(t) => save_token(&path, &t).map(|()| t),
                Err(e) => Err(e),
            };
            let new_state = match res {
                Ok(t) => {
                    eprintln!("“{name}” is connected to Mini.");
                    LazyState::Ready(Arc::new(HttpGateway::new(url, t).following(&profile)))
                }
                Err(e) => {
                    eprintln!("{e}");
                    LazyState::Failed(format!("{e}. Restart this MCP server to ask again."))
                }
            };
            if let Ok(mut s) = lazy.state.write() {
                *s = new_state;
            }
            server.notify_tools_changed();
        });
    } else {
        eprintln!("Connected to Mini at {url} as “{name}”.");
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
