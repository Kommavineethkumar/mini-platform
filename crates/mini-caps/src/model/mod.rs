//! `model` — `models`, `complete` (streaming), `transcribe` (speech to text) and `speak` (text to speech) for Anthropic, OpenAI, Ollama and OpenAI-compatible servers.
//!
//! Providers live in the host's key-value store: namespace `core:models`, key `providers`
//! (`[{id, kind, baseUrl?, apiKeyItem?, models:[…], default?, speech?: {transcribe?, speak?, voice?}}]`) and optional `routing`
//! (`{ "<task>": "<providerId>/<model>" | {provider, model}, "default": … }`). API keys are read from the vault
//! inside this process and never leave it.
//!
//! `complete` (CONTRACT § 3) takes `{provider?, model?, task?, system?, messages, tools?, maxTokens?, temperature?,
//! stream?, thinking?, cache?, promptCacheKey?, tail?, laterTools?}` and streams chunks `text`, `tool_use`, `thinking`,
//! `thinking_block`, `redacted_thinking`, `done` (with `usage.cachedInputTokens` when the provider reports a cache
//! read) and `error`.
//!
//! * `thinking: "off" | "on" | "hard"` (default off). Anthropic: adaptive thinking with `output_config.effort`
//!   `medium` / `high` (`display: "summarized"`), or a 4,096 / 16,384 token budget on models that only take a budget
//!   (Claude 4.5 and earlier); a 400 about the thinking settings is retried once with the other style, then
//!   without. OpenAI and compatible servers: `reasoning_effort` `medium` / `high`. Ollama: `think: true`.
//!   Reasoning text streams as `thinking` chunks; Anthropic's signed blocks arrive as `thinking_block` /
//!   `redacted_thinking` chunks and must be sent back unchanged in the assistant message that used tools.
//!   While thinking is on the host drops `temperature` and raises `maxTokens` to leave room for it.
//! * Prompt caching: Anthropic requests get `cache_control` breakpoints on the last tool, the system prompt and
//!   the last block of the conversation (`cache: false` turns it off); `promptCacheKey` becomes OpenAI's
//!   `prompt_cache_key`. Cache reads are reported as `usage.cachedInputTokens`, cache writes as
//!   `usage.cacheWriteInputTokens`; `usage.inputTokens` is the whole prompt either way.
//! * `tail?: string`: text that changes every turn (goal state, a correction). It is sent after the whole
//!   conversation and after the cache breakpoint: at the end of the last message when the person wrote it, else (after
//!   tool results) as a text of its own. So it never changes the system prompt or the cached prefix.
//! * `laterTools?`: every tool the caller may load during the conversation, defined like `tools`, always the same list. A
//!   tool result says which it loaded with `tools: [name]`, and `tools` holds what is loaded by now. Anthropic's own API
//!   (Claude 4.5 and later) gets them with `defer_loading` and a `tool_reference` in that result, so loading one does not
//!   change the start of the request and the cache holds. Every other provider gets `tools` alone.
//! * `toolDrafts?`: names of `tools` whose arguments the caller wants to show while they are written. Each piece comes as
//!   `{type: "tool_draft", id, name, text}` (the first one empty: the call has begun), before the whole call comes as
//!   `tool_use`. Anthropic's own API is asked not to hold the arguments back (`eager_input_streaming`), and asked again
//!   without that when it refuses. Ollama sends calls whole, so there are none. Arguments that turn out not to be JSON come as `{_unparsed}`.
//! * Retries (PAR8): a request that gets 408, 429, 5xx (529 `overloaded` included), a dropped connection or an
//!   `overloaded` / rate-limit error before any output is tried again after 2, 6 and 15 s, or the provider's
//!   `Retry-After` when longer (not beyond 60 s). The wait ends at once when the caller goes away.
//!   `maxWaitMs` keeps every such wait to at most that long: a caller with another model to turn to hears sooner.
//! * `tellWaits: true`: each wait is told as it starts, `{type: "waiting", reason, waitMs, attempt}` (`reason`: `rate_limit`,
//!   `busy` or `unreachable`), so a person can be told what is happening. A failure after that comes as an `error` chunk, with
//!   the `detail` the call would have been refused with.
//! * A refusal's `detail` has `provider`, `status`, `attempts`, the service's own `code` when it gave one, `retryAfterMs`, and
//!   `outOfCredit: true` for an account with nothing left to spend. One that was never reached has `unreachable: true`.
//! * `models` marks a model on this computer or its own network `local: true`. It lists `contextWindow` per model: the provider's `contextWindows` / `contextWindow`, else a table of
//!   well-known families ([`context`]). An Ollama model the provider list gives no window for reports the window the
//!   server has loaded it with ([`loaded`]), once it has been loaded.
pub mod context;
pub mod loaded;
pub mod policy;
pub mod retry;
pub mod speak;
pub mod transcribe;
pub mod wire;

use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::Read;
use std::collections::BTreeMap;
use std::time::Duration;
use tokio::sync::mpsc;
use wire::*;

const KV_NS: &str = "core:models";
const ANTHROPIC_URL: &str = "https://api.anthropic.com";
const ANTHROPIC_VERSION: &str = "2023-06-01";
const MAX_ERROR_BODY: u64 = 64 * 1024;
/// Where an Ollama provider without a `baseUrl` is reached.
const OLLAMA_DEFAULT_URL: &str = "http://127.0.0.1:11434";

#[derive(Default)]
pub struct ModelCap {
    pub retry: retry::RetryPolicy,
    /// Tokens used per agent run, for the org's `models.maxTokensPerRun`.
    pub runs: std::sync::Arc<policy::RunTokens>,
    /// The windows local Ollama servers have loaded their models with, for `models`.
    pub loaded: std::sync::Arc<loaded::LoadedWindows>,
}

impl ModelCap {
    /// With another retry schedule (tests use milliseconds).
    pub fn with_retry(retry: retry::RetryPolicy) -> Self {
        ModelCap { retry, ..Default::default() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Anthropic,
    OpenAi,
    Ollama,
    OpenAiCompatible,
    LocalAgent,
}

impl Kind {
    fn parse(s: &str) -> Option<Kind> {
        Some(match s {
            "anthropic" => Kind::Anthropic,
            "openai" => Kind::OpenAi,
            "ollama" => Kind::Ollama,
            "openai_compatible" => Kind::OpenAiCompatible,
            "local_agent" => Kind::LocalAgent,
            _ => return None,
        })
    }
    fn as_str(self) -> &'static str {
        match self {
            Kind::Anthropic => "anthropic",
            Kind::OpenAi => "openai",
            Kind::Ollama => "ollama",
            Kind::OpenAiCompatible => "openai_compatible",
            Kind::LocalAgent => "local_agent",
        }
    }
}

/// The speech models a provider declares (`speech: {transcribe?, speak?, voice?}`). A declared model is used as
/// written; nothing is inferred from its name.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Speech {
    /// The speech-to-text model (`/audio/transcriptions`).
    pub transcribe: Option<String>,
    /// The text-to-speech model (`/audio/speech`).
    pub speak: Option<String>,
    /// The voice `speak` uses when the caller names none.
    pub voice: Option<String>,
}

impl Speech {
    fn parse(v: &Value) -> Speech {
        let field = |k: &str| v[k].as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
        Speech { transcribe: field("transcribe"), speak: field("speak"), voice: field("voice") }
    }

    fn to_json(&self) -> Option<Value> {
        let mut o = serde_json::Map::new();
        for (k, v) in [("transcribe", &self.transcribe), ("speak", &self.speak), ("voice", &self.voice)] {
            if let Some(v) = v {
                o.insert(k.into(), json!(v));
            }
        }
        (!o.is_empty()).then_some(Value::Object(o))
    }
}

#[derive(Debug, Clone)]
pub struct Provider {
    pub id: String,
    pub name: Option<String>,
    pub kind: Kind,
    pub base_url: Option<String>,
    pub api_key_item: Option<String>,
    pub models: Vec<String>,
    pub default: bool,
    /// The context window of every model of this provider that `context_windows` does not name.
    pub context_window: Option<u64>,
    pub context_windows: BTreeMap<String, u64>,
    /// The organization's own model gateway (a portal), not a key the person added: `models.allowOwnKeys: false`
    /// does not refuse it. Synthesized by the host from the org's cached gateway (`org_policy().gatewayProviders`).
    pub gateway: bool,
    /// Which vault field holds the credential. `None` = `key` (an API key item); a gateway uses `token` (the portal
    /// sign-in token of the account), so no secret is copied.
    pub api_key_field: Option<String>,
    /// Extra request headers (a gateway gets `X-Mini-Workspace`).
    pub headers: BTreeMap<String, String>,
    /// The environment variable the key is read from, live, on every call (`apiKeyEnv`). Only the host's
    /// own env-key providers carry it; nothing is copied into the vault.
    pub api_key_env: Option<String>,
    /// The speech models this provider declares; empty when it declares none.
    pub speech: Speech,
}

impl Provider {
    /// Tokens of context `model` takes: what the provider list says, else the built-in table.
    pub fn window_of(&self, model: &str) -> Option<u64> {
        self.configured_window(model)
            .or_else(|| context::known_window(model))
    }

    /// The window the provider list itself gives for `model`, without the built-in table: what a local runtime is
    /// asked to load the model with, so a guess from a model's name never sizes someone's memory.
    pub fn configured_window(&self, model: &str) -> Option<u64> {
        self.context_windows
            .get(model)
            .copied()
            .or(self.context_window)
    }

    /// The provider's secret, read where it lives (a vault item, or an environment variable read on every call).
    /// `None` for a local server that needs none.
    pub(crate) fn credential(&self, env: &dyn HostEnv) -> MiniResult<Option<String>> {
        match (&self.api_key_item, &self.api_key_env, self.kind) {
            (Some(item), _, _) => Ok(Some(env.vault_secret(item, self.api_key_field.as_deref().unwrap_or("key"))?)),
            (None, Some(var), _) => Ok(Some(env.env_secret(var)?)),
            (None, None, Kind::Ollama | Kind::OpenAiCompatible) => Ok(None),
            (None, None, _) => Err(MiniError::invalid(format!(
                "provider `{}` has no API key; add one in Settings › Agent › Models",
                self.id
            ))),
        }
    }

    /// Does this provider answer on this computer or its own network, so that what is sent to it goes to no company? By its
    /// address, not its kind: an Ollama server can be anywhere.
    pub fn runs_here(&self) -> bool {
        match (self.kind, &self.base_url) {
            (Kind::LocalAgent, _) => false, // the program is here, the model it asks is not
            (_, Some(u)) => is_local_url(u),
            (Kind::Ollama, None) => true,
            _ => false,
        }
    }

    /// Can this provider serve OpenAI's `/audio/*` endpoints at all?
    pub(crate) fn speaks_openai_audio(&self) -> bool {
        matches!(self.kind, Kind::OpenAi | Kind::OpenAiCompatible)
    }

    /// The full URL of one of the provider's OpenAI-style audio endpoints (`path` such as `/audio/speech`).
    pub(crate) fn audio_url(&self, path: &str) -> MiniResult<String> {
        let base = match (&self.base_url, self.kind) {
            (Some(b), _) => b.clone(),
            (None, Kind::OpenAi) => "https://api.openai.com/v1".to_string(),
            _ => return Err(MiniError::invalid(format!("provider `{}` needs a baseUrl", self.id))),
        };
        let url = format!("{base}{path}");
        if !url.starts_with("http://") && !url.starts_with("https://") {
            return Err(MiniError::invalid(format!("provider `{}` has an invalid baseUrl", self.id)));
        }
        Ok(url)
    }
}

pub fn parse_providers(v: Option<Value>) -> MiniResult<Vec<Provider>> {
    let arr = match v {
        Some(Value::Array(a)) => a,
        _ => Vec::new(),
    };
    let mut out = Vec::new();
    for p in arr {
        let id = p["id"]
            .as_str()
            .ok_or_else(|| MiniError::invalid("a model provider has no id"))?
            .to_string();
        let kind = p["kind"].as_str().and_then(Kind::parse).ok_or_else(|| {
            MiniError::invalid(format!("provider `{id}` has an unknown kind (use anthropic, openai, ollama or openai_compatible)"))
        })?;
        out.push(Provider {
            id,
            name: p["name"].as_str().map(str::to_owned),
            kind,
            base_url: p["baseUrl"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.trim_end_matches('/').to_string()),
            api_key_item: p["apiKeyItem"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(String::from),
            models: p["models"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|m| m.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default(),
            default: p["default"].as_bool().unwrap_or(false),
            context_window: p["contextWindow"].as_u64().filter(|n| *n > 0),
            context_windows: p["contextWindows"]
                .as_object()
                .map(|o| o.iter().filter_map(|(k, v)| v.as_u64().filter(|n| *n > 0).map(|n| (k.clone(), n))).collect())
                .unwrap_or_default(),
            gateway: p["gateway"].as_bool().unwrap_or(false),
            api_key_field: p["apiKeyField"].as_str().filter(|s| !s.is_empty()).map(String::from),
            headers: p["headers"]
                .as_object()
                .map(|o| o.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string()))).collect())
                .unwrap_or_default(),
            api_key_env: p["apiKeyEnv"].as_str().filter(|s| !s.is_empty()).map(String::from),
            speech: Speech::parse(&p["speech"]),
        });
    }
    Ok(out)
}

fn route_of(v: &Value) -> Option<(Option<String>, Option<String>)> {
    match v {
        Value::String(s) => match s.split_once('/') {
            Some((p, m)) => Some((Some(p.to_string()), Some(m.to_string()))),
            None => Some((None, Some(s.clone()))),
        },
        Value::Object(_) => Some((
            v["provider"].as_str().map(String::from),
            v["model"].as_str().map(String::from),
        )),
        _ => None,
    }
}

/// The providers in effect for a call: the person's own (`core:models`) plus, inside an organization whose portal gateway is
/// on, the gateway providers the host lists in the org policy (`gatewayProviders`, each marked `gateway: true`).
pub fn active_providers(own: Option<Value>, org: &Value) -> MiniResult<Vec<Provider>> {
    let mut list = parse_providers(own)?;
    list.retain(|p| p.kind != Kind::LocalAgent);
    // The person's own rows can never pose as an org gateway provider (no gateway flag, key-field override or extra headers).
    for p in &mut list {
        p.gateway = false;
        p.api_key_field = None;
        p.api_key_env = None;
        p.headers.clear();
    }
    if let Some(g) = org["gatewayProviders"].as_array().filter(|g| !g.is_empty()) {
        let mut gw = parse_providers(Some(Value::Array(g.clone())))?;
        gw.retain(|p| p.kind != Kind::LocalAgent);
        gw.iter_mut().for_each(|p| {
            p.gateway = true;
            p.api_key_env = None;
        });
        list.retain(|p| !gw.iter().any(|g| g.id == p.id));
        list.extend(gw);
    }
    Ok(list)
}

/// Choose provider and model: explicit request → routing for the task → routing default → default provider → first.
pub fn select<'a>(
    providers: &'a [Provider],
    routing: Option<&Value>,
    req: &Request,
) -> MiniResult<(&'a Provider, String)> {
    select_with(providers, routing, req, None)
}

/// [`select`] with the organization's default model (`models.defaultModel`, already resolved by
/// [`policy::default_route`]). It comes after the person's own routing and before "the default provider".
pub fn select_with<'a>(
    providers: &'a [Provider],
    routing: Option<&Value>,
    req: &Request,
    org_default: Option<&(String, String)>,
) -> MiniResult<(&'a Provider, String)> {
    if providers.is_empty() {
        return Err(MiniError::not_found(
            "no model provider is set up yet; add one in Settings › Agent › Models",
        ));
    }
    let find = |id: &str| {
        providers
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| MiniError::not_found(format!("no model provider named `{id}`")))
    };
    let (mut prov, mut model) = (req.provider.clone(), req.model.clone());
    if prov.is_none() && model.is_none() {
        if let Some(r) = routing {
            let hit = req
                .task
                .as_deref()
                .and_then(|t| r.get(t))
                .or_else(|| r.get("default"))
                .and_then(route_of);
            if let Some((p, m)) = hit {
                prov = p;
                model = m;
            } else if let Some((p, m)) = org_default {
                prov = Some(p.clone());
                model = Some(m.clone());
            }
        } else if let Some((p, m)) = org_default {
            prov = Some(p.clone());
            model = Some(m.clone());
        }
    }
    let provider = match &prov {
        Some(id) => find(id)?,
        None => match &model {
            Some(m) => providers
                .iter()
                .find(|p| p.models.contains(m))
                .or_else(|| providers.iter().find(|p| p.default))
                .unwrap_or(&providers[0]),
            None => providers
                .iter()
                .find(|p| p.default)
                .unwrap_or(&providers[0]),
        },
    };
    let model = model
        .or_else(|| provider.models.first().cloned())
        .ok_or_else(|| {
            MiniError::invalid(format!(
                "provider `{}` has no models configured; pass `model`",
                provider.id
            ))
        })?;
    Ok((provider, model))
}

/// How to construct fallback request bodies lazily if the provider returns HTTP 400 about optional fields
/// (thinking, caching), avoiding 2x-3x cloning of large prompt/image payloads on every normal turn.
enum FallbackPlan {
    None,
    Anthropic { req: Box<Request>, model: String },
    OpenAi,
    Ollama,
}

struct Plan {
    kind: Kind,
    provider_id: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Value,
    fallback: FallbackPlan,
    /// The tools whose arguments the caller wants to see as they are written (`toolDrafts`).
    drafts: Vec<String>,
}

fn plan_for(p: &Provider, model: &str, mut req: Request, env: &dyn HostEnv, allow_fallbacks: bool) -> MiniResult<Plan> {
    let key = p.credential(env)?;
    let mut headers: Vec<(String, String)> = vec![("content-type".into(), "application/json".into())];
    let mut push = |k: &str, v: String| headers.push((k.to_string(), v));
    let mut fallback = FallbackPlan::None;
    let drafts = req.tool_drafts.clone();
    let (url, body) = match p.kind {
        Kind::LocalAgent => return Err(MiniError::internal("Local agents do not support HTTP completion.")),
        Kind::Anthropic => {
            // A portal gateway takes the account token as a bearer credential; Anthropic itself takes `x-api-key`.
            if p.gateway {
                push("authorization", format!("Bearer {}", key.unwrap_or_default()));
            } else {
                push("x-api-key", key.unwrap_or_default());
            }
            push("anthropic-version", ANTHROPIC_VERSION.into());
            push("accept", "text/event-stream".into());
            // Only Anthropic's own address: a gateway or another server may not know these fields.
            let own = !p.gateway && p.base_url.as_deref().is_none_or(|u| u.trim_end_matches('/') == ANTHROPIC_URL);
            req.eager = own && !req.tool_drafts.is_empty();
            req.defer = own && !req.later_tools.is_empty() && wire::anthropic_takes_later_tools(model);
            let body = anthropic_body(&req, model);
            if allow_fallbacks {
                fallback = FallbackPlan::Anthropic { req: Box::new(req), model: model.to_string() };
            }
            (
                format!(
                    "{}/v1/messages",
                    p.base_url.as_deref().unwrap_or(ANTHROPIC_URL)
                ),
                body,
            )
        }
        Kind::OpenAi | Kind::OpenAiCompatible => {
            if let Some(k) = key {
                push("authorization", format!("Bearer {k}"));
            }
            push("accept", "text/event-stream".into());
            let official = p.kind == Kind::OpenAi;
            let base = match (&p.base_url, official) {
                (Some(b), _) => b.clone(),
                (None, true) => "https://api.openai.com/v1".to_string(),
                (None, false) => {
                    return Err(MiniError::invalid(format!(
                        "provider `{}` needs a baseUrl",
                        p.id
                    )))
                }
            };
            let body = openai_body(&req, model, official);
            if allow_fallbacks {
                fallback = FallbackPlan::OpenAi;
            }
            (format!("{base}/chat/completions"), body)
        }
        Kind::Ollama => {
            if let Some(k) = key {
                push("authorization", format!("Bearer {k}"));
            }
            let body = ollama_body(&req, model, p.configured_window(model));
            if allow_fallbacks && body.get("think").is_some() {
                fallback = FallbackPlan::Ollama;
            }
            (
                format!("{}/api/chat", p.base_url.as_deref().unwrap_or(OLLAMA_DEFAULT_URL)),
                body,
            )
        }
    };
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(MiniError::invalid(format!(
            "provider `{}` has an invalid baseUrl",
            p.id
        )));
    }
    for (k, v) in &p.headers {
        headers.push((k.clone(), v.clone()));
    }
    Ok(Plan {
        kind: p.kind,
        provider_id: p.id.clone(),
        url,
        headers,
        body,
        fallback,
        drafts,
    })
}

fn build_config(proxy_from_env: bool) -> ureq::config::Config {
    let b = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(30)))
        .timeout_per_read(Some(Duration::from_secs(300)))
        .timeout_global(Some(Duration::from_secs(1800)))
        .user_agent("Mini/0.1");
    if proxy_from_env { b } else { b.proxy(None) }.build()
}

/// Idle agents kept per pool: a few calls at once each find a warm TCP+TLS socket.
const IDLE_AGENTS: usize = 8;

/// The agents no call is using, most recently used last: those that reach local hosts directly
/// (`local`), or those that go through the environment's proxy.
fn idle_agents(local: bool) -> std::sync::MutexGuard<'static, Vec<ureq::Agent>> {
    static PROXIED: std::sync::Mutex<Vec<ureq::Agent>> = std::sync::Mutex::new(Vec::new());
    static DIRECT: std::sync::Mutex<Vec<ureq::Agent>> = std::sync::Mutex::new(Vec::new());
    if local { &DIRECT } else { &PROXIED }.lock().unwrap_or_else(|e| e.into_inner())
}

fn is_local_url(url: &str) -> bool {
    let host = url
        .parse::<ureq::http::Uri>()
        .ok()
        .and_then(|u| u.host().map(String::from))
        .unwrap_or_default();
    crate::net::is_local_host(host.trim_matches(|c| c == '[' || c == ']'))
}

/// Closes an in-flight provider call's connection when dropped BEFORE normal completion.
/// Each call borrows an agent of its own: when it finishes normally, [`Hangup::complete`] marks it done
/// and `Drop` puts the agent back, so its warm TCP+TLS socket serves the next turn. If the caller cancels
/// or drops mid-flight while the blocking socket read is silent, `Drop` calls `shutdown()` on the agent
/// to unblock that read immediately. No two calls in flight share an agent, so giving up on one call
/// never ends another.
struct Hangup {
    agent: ureq::Agent,
    local: bool,
    done: std::sync::atomic::AtomicBool,
}

impl Hangup {
    /// An idle agent (or a new one) to make the call with and the cancellation guard to keep on the caller's side.
    fn for_call(url: &str) -> (ureq::Agent, Self) {
        let local = is_local_url(url);
        let idle = idle_agents(local).pop();
        let agent = idle.unwrap_or_else(|| build_config(!local).new_agent());
        let guard = Self {
            agent: agent.clone(),
            local,
            done: std::sync::atomic::AtomicBool::new(false),
        };
        (agent, guard)
    }

    fn complete(&self) {
        self.done.store(true, std::sync::atomic::Ordering::Release);
    }
}

impl Drop for Hangup {
    fn drop(&mut self) {
        if !self.done.load(std::sync::atomic::Ordering::Acquire) {
            // Caller cancelled mid-flight: shut this call's agent down to abort the blocked socket
            // read. It is not put back, so no later call meets a shut-down agent.
            self.agent.clone().shutdown();
            return;
        }
        let mut idle = idle_agents(self.local);
        if idle.len() < IDLE_AGENTS {
            idle.push(self.agent.clone());
        }
    }
}

fn about_later_tools(msg: &str) -> bool {
    let m = msg.to_ascii_lowercase();
    ["defer_loading", "tool_reference", "tool reference"].iter().any(|k| m.contains(k))
}

fn about_drafts(msg: &str) -> bool {
    msg.to_ascii_lowercase().contains("eager_input_streaming")
}

/// What to try after a 400: always without the tools that load on the way and without asking for arguments as they are
/// written, and first with nothing else changed when the refusal names one of them.
pub fn anthropic_retries(mut req: Request, model: &str, msg: &str) -> Vec<Value> {
    let deferred = std::mem::take(&mut req.defer) && about_later_tools(msg);
    let drafted = std::mem::take(&mut req.eager) && about_drafts(msg);
    (deferred || drafted).then(|| anthropic_body(&req, model)).into_iter().chain(anthropic_fallbacks(&req, model)).collect()
}

/// Does a 400 look like it is about an optional field we added (thinking, caching, tools that load on the way, drafts)? Then another body is tried.
fn about_optional_fields(msg: &str) -> bool {
    let m = msg.to_ascii_lowercase();
    about_later_tools(msg) || about_drafts(msg) || ["thinking", "think", "budget_tokens", "adaptive", "effort", "reasoning", "prompt_cache_key", "cache_control", "signature"].iter().any(|k| m.contains(k))
}

enum StreamEnd {
    /// The reply was delivered (or the consumer left).
    Done,
    /// The provider said it is busy before it streamed anything: try again. Its message, and `overloaded` or `rate_limit`.
    Busy(String, String),
}

/// Read the response body into `tx` until it ends. A busy-error chunk before the first output asks for a retry.
/// `drafts`: the tools whose arguments are told as they are written.
fn stream_body(resp: &mut ureq::http::Response<ureq::Body>, kind: Kind, drafts: &[String], tx: &mpsc::Sender<Value>) -> StreamEnd {
    enum P {
        A(AnthropicParser, SseDecoder),
        O(OpenAiParser, SseDecoder),
        L(OllamaParser, LineDecoder),
    }
    let mut p = match kind {
        Kind::Anthropic => P::A(AnthropicParser::drafting(drafts), Default::default()),
        Kind::OpenAi | Kind::OpenAiCompatible => P::O(OpenAiParser::drafting(drafts), Default::default()),
        Kind::Ollama => P::L(Default::default(), Default::default()),
        Kind::LocalAgent => return StreamEnd::Done,
    };
    let mut emitted = false;
    // Returns None to go on, Some(end) to stop.
    let mut send_all = |chunks: Vec<Value>| -> Option<StreamEnd> {
        if !emitted {
            if let Some(c) = chunks.first().filter(|c| retry::retriable_error_chunk(c)) {
                return Some(StreamEnd::Busy(c["message"].as_str().unwrap_or("the provider is busy").to_string(), c["code"].as_str().unwrap_or("overloaded").to_string()));
            }
        }
        if !chunks.is_empty() {
            emitted = true;
        }
        if chunks.into_iter().all(|c| tx.blocking_send(c).is_ok()) {
            None
        } else {
            Some(StreamEnd::Done) // the consumer went away: drop the connection
        }
    };
    let mut reader = resp.body_mut().as_reader();
    let mut buf = [0u8; 8192];
    loop {
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => {
                let already = match &p {
                    P::A(x, _) => x.finished(),
                    P::O(x, _) => x.finished(),
                    P::L(x, _) => x.finished(),
                };
                if !already {
                    let _ = tx.blocking_send(json!({ "type": "error", "message": format!("the connection to the provider was lost: {e}") }));
                }
                return StreamEnd::Done;
            }
        };
        let chunks: Vec<Value> = match &mut p {
            P::A(parser, dec) => dec
                .push(&buf[..n])
                .into_iter()
                .flat_map(|e| parser.feed(e.event.as_deref(), &e.data))
                .collect(),
            P::O(parser, dec) => dec
                .push(&buf[..n])
                .into_iter()
                .flat_map(|e| parser.feed(&e.data))
                .collect(),
            P::L(parser, dec) => dec
                .push(&buf[..n])
                .into_iter()
                .flat_map(|l| parser.feed(&l))
                .collect(),
        };
        if let Some(end) = send_all(chunks) {
            return end;
        }
    }
    let tail: Vec<Value> = match &mut p {
        P::A(parser, dec) => {
            let mut v: Vec<Value> = dec
                .finish()
                .into_iter()
                .flat_map(|e| parser.feed(e.event.as_deref(), &e.data))
                .collect();
            v.extend(parser.finish());
            v
        }
        P::O(parser, dec) => {
            let mut v: Vec<Value> = dec
                .finish()
                .into_iter()
                .flat_map(|e| parser.feed(&e.data))
                .collect();
            v.extend(parser.finish());
            v
        }
        P::L(parser, dec) => {
            let mut v: Vec<Value> = dec
                .finish()
                .into_iter()
                .flat_map(|l| parser.feed(&l))
                .collect();
            v.extend(parser.finish());
            v
        }
    };
    send_all(tail).unwrap_or(StreamEnd::Done)
}

/// Send the request and pump parsed chunks into `tx`, trying again on the failures `retry` lists.
/// `ready` reports whether the response started successfully; it stays unanswered while we wait to retry,
/// and the wait ends as soon as its receiver (the caller) is gone. A read from a silent provider ends when the
/// caller drops the [`Hangup`] made with `agent`.
fn pump(agent: ureq::Agent, mut plan: Plan, policy: retry::RetryPolicy, tell: bool, tx: mpsc::Sender<Value>, ready: tokio::sync::oneshot::Sender<MiniResult<()>>) {
    let mut ready = Some(ready);
    let gone = |ready: &Option<tokio::sync::oneshot::Sender<MiniResult<()>>>| match ready {
        Some(r) => r.is_closed(),
        None => tx.is_closed(),
    };
    let fail = |ready: &mut Option<tokio::sync::oneshot::Sender<MiniResult<()>>>, e: MiniError| match ready.take() {
        Some(r) => {
            let _ = r.send(Err(e));
        }
        None => {
            let mut c = json!({ "type": "error", "message": e.message });
            if let Some(d) = e.detail {
                c["detail"] = d;
            }
            let _ = tx.blocking_send(c);
        }
    };
    let mut fallbacks: Option<std::collections::VecDeque<Value>> = None;
    let mut tries = 0usize;
    loop {
        let mut b = ureq::http::Request::builder()
            .method("POST")
            .uri(plan.url.as_str());
        for (k, v) in &plan.headers {
            b = b.header(k.as_str(), v.as_str());
        }
        let payload = serde_json::to_vec(&plan.body).unwrap_or_default();
        let req = match b.body(payload) {
            Ok(r) => r,
            Err(e) => return fail(&mut ready, MiniError::invalid(format!("bad request: {e}"))),
        };
        // Wait out a busy provider; false when the caller left or the retries are used up.
        let mut wait = |hint: Option<Duration>, why: &str, ready: &mut Option<tokio::sync::oneshot::Sender<MiniResult<()>>>| -> bool {
            let Some(d) = policy.wait(tries, hint) else { return false };
            if tell {
                // Something can only be said on a stream that has begun. What goes wrong from here on comes as an error chunk.
                if let Some(r) = ready.take() {
                    let _ = r.send(Ok(()));
                }
                let _ = tx.blocking_send(json!({ "type": "waiting", "reason": why, "waitMs": d.as_millis() as u64, "attempt": tries + 2 }));
            }
            let waited = retry::sleep_unless(d, || gone(ready));
            tries += usize::from(waited);
            waited
        };
        let mut resp = match agent.run(req) {
            Ok(r) => r,
            Err(e) => {
                if retry::retriable_transport(&e) && wait(None, "unreachable", &mut ready) {
                    continue;
                }
                let code = if matches!(e, ureq::Error::Timeout(_)) {
                    ErrorCode::Timeout
                } else {
                    ErrorCode::UpstreamError
                };
                return fail(
                    &mut ready,
                    MiniError::new(code, format!("could not reach the {} provider `{}`: {e}", plan.kind.as_str(), plan.provider_id))
                        // A request that timed out may have been answered, and paid for, all the same.
                        .with_detail(json!({ "provider": plan.provider_id, "attempts": tries + 1, "unreachable": !matches!(e, ureq::Error::Timeout(ureq::Timeout::RecvResponse | ureq::Timeout::RecvBody | ureq::Timeout::PerRead | ureq::Timeout::Global)) })),
                );
            }
        };
        let status = resp.status().as_u16();
        if status >= 400 {
            let (hint, again) = (retry::retry_after(resp.headers()), retry::worth_another_try(status, resp.headers()));
            let body = resp
                .body_mut()
                .with_config()
                .limit(MAX_ERROR_BODY)
                .lossy_utf8(true)
                .read_to_string()
                .unwrap_or_default();
            let msg = error_message(&body);
            if status == 400 && about_optional_fields(&msg) {
                let queue = fallbacks.get_or_insert_with(|| match std::mem::replace(&mut plan.fallback, FallbackPlan::None) {
                    FallbackPlan::None => std::collections::VecDeque::new(),
                    FallbackPlan::Anthropic { req, model } => anthropic_retries(*req, &model, &msg).into(),
                    FallbackPlan::OpenAi => openai_fallback(&plan.body).into_iter().collect(),
                    FallbackPlan::Ollama => {
                        let mut b = plan.body.clone();
                        if let Some(o) = b.as_object_mut() {
                            o.remove("think");
                        }
                        std::collections::VecDeque::from([b])
                    }
                });
                if let Some(next_body) = queue.pop_front() {
                    tracing::info!(provider = %plan.provider_id, "provider refused an optional setting (thinking, caching, tools loaded on the way); trying without them");
                    plan.body = next_body;
                    continue;
                }
            }
            let hint = hint.or_else(|| retry::retry_after_in(&body));
            let spent = hint.is_none() && (status == 402 || retry::out_of_credit(&body));
            if again && !spent && wait(hint, if status == 429 { "rate_limit" } else { "busy" }, &mut ready) {
                continue;
            }
            let mut detail = json!({ "provider": plan.provider_id, "status": status, "attempts": tries + 1 });
            if let Some(h) = hint {
                detail["retryAfterMs"] = json!(h.as_millis() as u64);
            }
            if let Some(code) = retry::refusal_code(&body) {
                detail["code"] = json!(code);
            }
            if spent {
                detail["outOfCredit"] = json!(true);
            }
            return fail(&mut ready, MiniError::new(ErrorCode::UpstreamError, msg).with_detail(detail));
        }
        if let Some(r) = ready.take() {
            let _ = r.send(Ok(()));
        }
        match stream_body(&mut resp, plan.kind, &plan.drafts, &tx) {
            StreamEnd::Done => return,
            StreamEnd::Busy(msg, code) => {
                if wait(None, if code == "rate_limit" { "rate_limit" } else { "busy" }, &mut ready) {
                    continue;
                }
                let _ = tx.blocking_send(json!({ "type": "error", "message": msg, "code": code, "detail": { "provider": plan.provider_id, "attempts": tries + 1, "code": code } }));
                return;
            }
        }
    }
}

/// Fold a finished stream into one JSON result (for `stream:false`).
pub fn collect(chunks: Vec<Value>) -> MiniResult<Value> {
    let (mut text, mut thinking, mut tools, mut stop, mut usage) = (
        String::new(),
        String::new(),
        Vec::new(),
        Value::Null,
        json!({ "inputTokens": 0, "outputTokens": 0 }),
    );
    for c in chunks {
        match c["type"].as_str() {
            Some("text") => text.push_str(c["text"].as_str().unwrap_or("")),
            Some("thinking") => thinking.push_str(c["text"].as_str().unwrap_or("")),
            Some("tool_use") => {
                tools.push(json!({ "id": c["id"], "name": c["name"], "input": c["input"] }))
            }
            Some("done") => {
                stop = c["stopReason"].clone();
                usage = c["usage"].clone();
            }
            Some("error") => {
                return Err(MiniError::new(
                    ErrorCode::UpstreamError,
                    c["message"]
                        .as_str()
                        .unwrap_or("the provider reported an error"),
                ))
            }
            _ => {}
        }
    }
    let mut out = json!({ "text": text, "toolUses": tools, "stopReason": stop, "usage": usage });
    if !thinking.is_empty() {
        out["thinking"] = json!(thinking);
    }
    Ok(out)
}

/// The request as a turn for a local agent: the whole conversation as one prompt, and the same
/// conversation message by message under the request's cache key, which names the conversation.
pub(crate) fn local_agent_turn(request: &Request) -> MiniResult<LocalTurn> {
    let mut prompt = Vec::new();
    if let Some(system) = &request.system {
        prompt.push(json!({"role": "system", "content": system}));
    }
    let mut messages = Vec::new();
    for message in &request.messages {
        let mut said = Vec::new();
        for block in &message.blocks {
            match block {
                Block::Text(text) => {
                    prompt.push(json!({"role":message.role,"content":text}));
                    said.push(text.as_str());
                }
                Block::Thinking { .. } | Block::RedactedThinking { .. } => {}
                _ => return Err(MiniError::invalid("Local agent models require a text-only conversation.")),
            }
        }
        messages.push((message.role.clone(), said.join("\n\n")));
    }
    if let Some(tail) = &request.tail {
        // Beside the person's own words, not as a message after them: an agent answers the final message, and a kept one
        // finds its place by how many messages it was sent (`Place` in mini-host's acp_session.rs).
        match prompt.last_mut().filter(|m| m["role"] == "user") {
            Some(last) => last["content"] = json!(wire::with_tail(last["content"].as_str().unwrap_or_default(), tail)),
            None => prompt.push(json!({"role": "user", "content": tail})),
        }
        match messages.last_mut().filter(|(role, _)| role == "user") {
            Some((_, said)) => *said = wire::with_tail(said, tail),
            None => messages.push(("user".to_string(), tail.clone())),
        }
    }
    Ok(LocalTurn {
        prompt: format!(
            "Respond to the final message in this conversation. Return the answer as text.\n{}",
            json!(prompt)
        ),
        conversation: request.prompt_cache_key.clone(),
        messages,
        project: None,
    })
}

/// The app that may give a local agent a project folder: the person picks the folder for a chat there.
const AGENT_APP: &str = mini_contract::app_ids::AGENT;

/// The project folder a request names for a local agent (`project: { folder, edit }`), found in the workspace. Any app may use
/// a model, so only the Agent app may name one: a folder means files changed on this computer.
fn local_project(asked: &Value, app: Option<&str>, env: &dyn HostEnv, context: &Context) -> MiniResult<Option<LocalProject>> {
    if asked.is_null() {
        return Ok(None);
    }
    if app != Some(AGENT_APP) {
        return Err(MiniError::forbidden("Only the Agent app can give a coding agent a project folder."));
    }
    let name = asked["folder"].as_str().ok_or_else(|| MiniError::invalid("`project.folder` must be the name of a folder"))?;
    let workspace = env.workspace_folder(context).ok_or_else(|| MiniError::invalid("this workspace has no folder"))?;
    Ok(Some(LocalProject {
        folder: crate::roots::project_folder(&workspace, name)?,
        edit: asked["edit"].as_bool() == Some(true),
    }))
}

impl Capability for ModelCap {
    fn id(&self) -> &'static str {
        "model"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["models", "complete", "transcribe", "speak"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        // `complete`, `transcribe` and `speak` send the person's text or voice to a model provider.
        if matches!(op, "complete" | "transcribe" | "speak") {
            SideEffect::External
        } else {
            SideEffect::None
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let retry = self.retry.clone();
        let runs = self.runs.clone();
        let loaded = self.loaded.clone();
        Box::pin(async move {
            // The organization's policy (and, in an org with a portal gateway, its gateway providers) applies to every op.
            // These are synchronous store reads: off the async threads.
            let (env, ctx, op) = (call.env.clone(), call.context.clone(), call.op.clone());
            let (org, providers, routing) = blocking(move || {
                let org = env.org_policy(&ctx);
                let mut providers = active_providers(env.kv_get(KV_NS, "providers")?, &org)?;
                if ctx.is_personal() && !matches!(op.as_str(), "transcribe" | "speak") {
                    providers.extend(parse_providers(Some(json!(env.local_model_providers()?)))?);
                }
                Ok((org, providers, env.kv_get(KV_NS, "routing")?))
            })
            .await?;
            match call.op.as_str() {
                "models" => {
                    let org_default = policy::default_route(&org, &providers);
                    let default = select_with(&providers, routing.as_ref(), &Request::default(), org_default.as_ref())
                        .ok()
                        .map(|(p, m)| (p.id.clone(), m));
                    // What each Ollama server has loaded, for the models the provider list gives no window for.
                    let ask: Vec<(String, String, Option<String>)> = providers
                        .iter()
                        .filter(|p| p.kind == Kind::Ollama && p.models.iter().any(|m| p.configured_window(m).is_none()))
                        .map(|p| {
                            let base = p.base_url.clone().unwrap_or_else(|| OLLAMA_DEFAULT_URL.to_string());
                            (p.id.clone(), base, p.credential(call.env.as_ref()).ok().flatten())
                        })
                        .collect();
                    let loaded_by_provider: BTreeMap<String, BTreeMap<String, u64>> = if ask.is_empty() {
                        BTreeMap::new()
                    } else {
                        blocking(move || Ok(ask.into_iter().map(|(id, base, key)| (id, loaded.of(&base, key.as_deref()))).collect())).await?
                    };
                    let loaded_by_provider = &loaded_by_provider;
                    let models: Vec<Value> = providers
                        .iter()
                        .flat_map(|p| {
                            let default = default.clone();
                            p.models.iter().map(move |m| {
                                let window = p
                                    .configured_window(m)
                                    .or_else(|| loaded_by_provider.get(&p.id).and_then(|w| loaded::window_for(w, m)))
                                    .or_else(|| context::known_window(m));
                                let mut row = json!({
                                    "provider": p.id, "kind": p.kind.as_str(), "id": m,
                                    "default": default.as_ref().map(|(dp, dm)| dp == &p.id && dm == m).unwrap_or(false),
                                    "contextWindow": window,
                                });
                                if let Some(name) = &p.name {
                                    if p.kind == Kind::LocalAgent {
                                        row["name"] = json!(format!("{m} · {name}"));
                                    }
                                }
                                if p.runs_here() {
                                    row["local"] = json!(true);
                                }
                                if p.gateway {
                                    row["gateway"] = json!(true); // the organization's gateway, not a key of the person's
                                }
                                row
                            })
                        })
                        .collect();
                    // Every provider in effect, for grouping a picker by provider, then the host's
                    // providers that are turned on but unusable now (shown disabled with their reason).
                    let mut groups: Vec<Value> = providers
                        .iter()
                        .map(|p| {
                            let mut row = json!({ "id": p.id, "kind": p.kind.as_str(), "available": true });
                            if let Some(name) = &p.name {
                                row["name"] = json!(name);
                            }
                            if p.gateway {
                                row["gateway"] = json!(true);
                            }
                            if let Some(speech) = p.speech.to_json() {
                                row["speech"] = speech;
                            }
                            row
                        })
                        .collect();
                    if call.context.is_personal() {
                        let env = call.env.clone();
                        let (unavail, (transcribe, speak)) = blocking(move || {
                            let u = env.unavailable_model_providers()?;
                            let s = crate::speech::local_models(&env.profile_dir());
                            Ok((u, s))
                        })
                        .await?;
                        groups.extend(unavail.into_iter().map(|mut row| {
                            row["available"] = json!(false);
                            row
                        }));
                        // The speech models installed on this computer, as a provider of their own.
                        if transcribe.is_some() || speak.is_some() {
                            let mut speech = serde_json::Map::new();
                            if let Some(id) = transcribe {
                                speech.insert("transcribe".into(), json!(id));
                            }
                            if let Some(id) = speak {
                                speech.insert("speak".into(), json!(id));
                            }
                            groups.push(json!({
                                "id": crate::speech::LOCAL_PROVIDER, "kind": crate::speech::LOCAL_KIND, "name": "On this device",
                                "available": true, "speech": speech,
                            }));
                        }
                    }
                    json(json!({ "models": models, "providers": groups, "textOnlyOnce": true }))
                }
                "complete" => {
                    let mut req = Request::parse(&call.args)?;
                    // The organization's limits (models.*), read from the published policy.
                    let org_default = policy::default_route(&org, &providers);
                    let (provider, model) = select_with(&providers, routing.as_ref(), &req, org_default.as_ref())?;
                    let text_only = call.args["textOnly"].as_bool() == Some(true);
                    if text_only && (provider.kind == Kind::LocalAgent || !req.tools.is_empty()
                        || req.provider.as_deref() != Some(provider.id.as_str()) || req.model.as_deref() != Some(model.as_str()))
                    {
                        return Err(MiniError::invalid("Choose an exact text model. This step cannot use a coding-agent provider or tools."));
                    }
                    policy::check_use(&org, provider, &model)?;
                    // data.blockSecretsInPrompts: credentials never leave in a prompt.
                    if policy::block_secrets(&org) {
                        policy::scrub_request(&mut req);
                    }
                    let run = match (&call.actor, policy::run_limit(&org)) {
                        (Actor::Agent { run_id, .. }, limit) if limit > 0 => {
                            let left = runs.remaining(run_id, limit)?;
                            req.max_tokens = Some(req.max_tokens.map_or(left, |m| m.min(left)));
                            Some(run_id.clone())
                        }
                        _ => None,
                    };
                    let streaming = call.args.get("stream").and_then(Value::as_bool).unwrap_or(true);
                    if provider.kind == Kind::LocalAgent {
                        if policy::run_limit(&org) > 0 {
                            return Err(MiniError::new(ErrorCode::DeniedByRule, "This runtime cannot enforce the configured token limit."));
                        }
                        if !provider.models.contains(&model) {
                            return Err(MiniError::invalid("Refresh this account's catalog and select one of its models."));
                        }
                        let mut turn = local_agent_turn(&req)?;
                        let (asked, app, env, context) = (call.args["project"].clone(), call.app_id.clone(), call.env.clone(), call.context.clone());
                        turn.project = blocking(move || local_project(&asked, app.as_deref(), env.as_ref(), &context)).await?;
                        let result = call
                            .env
                            .local_model_complete(
                                provider.id.clone(),
                                model,
                                turn,
                                call.actor.clone(),
                            )
                            .await?;
                        if streaming {
                            return Ok(result);
                        }
                        use futures_util::StreamExt;
                        let CapOutput::Stream(stream) = result else { return Ok(result) };
                        return json(collect(stream.collect().await)?);
                    }
                    if !call.args["project"].is_null() {
                        return Err(MiniError::invalid("Only a coding agent works in a project folder. Choose one for this chat."));
                    }
                    let plan = plan_for(provider, &model, req, call.env.as_ref(), !text_only)?;

                    // Held here while the answer starts, then by the stream: a mid-flight drop cancels the socket,
                    // while normal EOF marks it complete so the keep-alive TCP/TLS connection stays pooled.
                    let (agent, hangup) = Hangup::for_call(&plan.url);
                    let (tx, rx) = mpsc::channel::<Value>(64);
                    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
                    let policy = if text_only { retry::RetryPolicy::none() } else { retry.clone().at_most(call.args["maxWaitMs"].as_u64().map(Duration::from_millis)) };
                    // Only a caller that reads the answer as it comes can be told of a wait.
                    let tell = streaming && call.args["tellWaits"].as_bool() == Some(true);
                    tokio::task::spawn_blocking(move || pump(agent, plan, policy, tell, tx, ready_tx));
                    match ready_rx.await {
                        Ok(Ok(())) => {}
                        Ok(Err(e)) => {
                            hangup.complete();
                            return Err(e);
                        }
                        Err(_) => {
                            hangup.complete();
                            return Err(MiniError::internal("the model request was dropped"));
                        }
                    }

                    let stream = futures_util::stream::unfold((rx, run, runs, hangup), |(mut rx, run, runs, hangup)| async move {
                        let Some(v) = rx.recv().await else {
                            hangup.complete();
                            return None;
                        };
                        if let (Some(r), Some(u)) = (&run, v.get("usage").filter(|_| v["type"] == "done")) {
                            runs.add(r, u["inputTokens"].as_u64().unwrap_or(0).saturating_add(u["outputTokens"].as_u64().unwrap_or(0)));
                        }
                        Some((v, (rx, run, runs, hangup)))
                    });
                    if streaming {
                        Ok(CapOutput::Stream(Box::pin(stream)))
                    } else {
                        use futures_util::StreamExt;
                        let chunks: Vec<Value> = stream.collect().await;
                        json(collect(chunks)?)
                    }
                }
                "transcribe" => {
                    let req = transcribe::TranscribeRequest::parse(&call.args)?;
                    let english = req.language.as_deref().is_none_or(|l| l == "en" || l.starts_with("en-"));
                    let here = call.context.is_personal() && english && crate::speech::local_models(&call.env.profile_dir()).0.is_some();
                    if on_device(req.provider.as_deref(), routing.as_ref(), "transcribe", here) {
                        if !call.context.is_personal() {
                            return Err(MiniError::not_found("Speech on this device is not available in this environment."));
                        }
                        if !english {
                            return Err(MiniError::invalid("The speech model on this device understands English only; pick another provider for other languages."));
                        }
                        let profile = call.env.profile_dir();
                        let cancel = crate::speech::CancelOnDrop::default();
                        let flag = cancel.flag();
                        let text = blocking(move || crate::speech::transcribe(&profile, &req.audio, &flag)).await?;
                        return json(json!({ "text": text }));
                    }
                    // A gateway proxies chat only: transcription goes to the person's own providers.
                    let own: Vec<Provider> = providers.iter().filter(|p| !p.gateway).cloned().collect();
                    let (provider, model) = transcribe::select_transcriber(&own, routing.as_ref(), &req)?;
                    policy::check_use(&org, provider, &model)?;
                    let plan = transcribe::plan_for(provider, &model, &req, call.env.as_ref())?;
                    let (agent, hangup) = Hangup::for_call(&plan.url);
                    let res = blocking(move || transcribe::run(&agent, plan)).await;
                    hangup.complete();
                    let text = res?;
                    json(json!({ "text": text }))
                }
                "speak" => {
                    let req = speak::SpeakRequest::parse(&call.args)?;
                    let here = call.context.is_personal() && crate::speech::local_models(&call.env.profile_dir()).1.is_some();
                    if on_device(req.provider.as_deref(), routing.as_ref(), "speak", here) {
                        if !call.context.is_personal() {
                            return Err(MiniError::not_found("Speech on this device is not available in this environment."));
                        }
                        // The engine writes WAV whatever `format` asks for; `mime` in the answer says so.
                        let profile = call.env.profile_dir();
                        let cancel = crate::speech::CancelOnDrop::default();
                        let flag = cancel.flag();
                        let audio = blocking(move || crate::speech::speak(&profile, &req.text, req.speed, &flag)).await?;
                        return json(speak::Clip { audio, mime: "audio/wav".into() }.to_json());
                    }
                    // As with transcription, a gateway proxies chat only.
                    let own: Vec<Provider> = providers.iter().filter(|p| !p.gateway).cloned().collect();
                    let (provider, model) = speak::select_speaker(&own, routing.as_ref(), &req)?;
                    policy::check_use(&org, provider, &model)?;
                    let plan = speak::plan_for(provider, &model, &req, call.env.as_ref())?;
                    let (agent, hangup) = Hangup::for_call(&plan.url);
                    let res = blocking(move || speak::run(&agent, plan)).await;
                    hangup.complete();
                    let clip = res?;
                    json(clip.to_json())
                }
                other => Err(unknown_op("model", other)),
            }
        })
    }
}

/// Does this speech request run on this computer? Yes when it names the on-device provider, or when the
/// routing task does. With neither a name nor a routing choice, yes when a model for it is installed:
/// speech that stays on the computer is preferred over a provider it would be sent to.
pub(crate) fn on_device(named: Option<&str>, routing: Option<&Value>, task: &str, installed: bool) -> bool {
    let local = crate::speech::LOCAL_PROVIDER;
    match named {
        Some(p) => p == local,
        None => match routing.and_then(|r| r.get(task)).and_then(route_of) {
            Some((p, _)) => p.as_deref() == Some(local),
            None => installed,
        },
    }
}

#[cfg(test)]
mod local_agent_tests {
    use super::*;

    fn turn(args: Value) -> MiniResult<LocalTurn> {
        local_agent_turn(&Request::parse(&args).unwrap())
    }

    #[test]
    fn a_local_turn_names_its_conversation_and_lists_each_message_once() {
        let turn = turn(json!({
            "system": "Be brief.",
            "promptCacheKey": "conv-1",
            "messages": [
                { "role": "user", "content": "First" },
                { "role": "assistant", "content": "Reply" },
                { "role": "user", "content": [{ "type": "text", "text": "Second" }, { "type": "text", "text": "Checklist" }] }
            ]
        }))
        .unwrap();
        assert_eq!(turn.conversation.as_deref(), Some("conv-1"));
        let pair = |role: &str, text: &str| (role.to_string(), text.to_string());
        // A message's text blocks stay one message, so a count of messages is a count of turns taken.
        assert_eq!(
            turn.messages,
            [
                pair("user", "First"),
                pair("assistant", "Reply"),
                pair("user", "Second\n\nChecklist")
            ]
        );
        // The system text is part of the whole prompt and is not a message of the conversation.
        for said in ["Be brief.", "First", "Reply", "Second", "Checklist"] {
            assert!(
                turn.prompt.contains(said),
                "{said} is missing from {}",
                turn.prompt
            );
        }
    }

    #[test]
    fn a_local_turn_without_a_cache_key_names_no_conversation() {
        let turn = turn(json!({ "messages": [{ "role": "user", "content": "Hello" }] })).unwrap();
        assert_eq!(turn.conversation, None);
    }

    #[test]
    fn only_the_agent_app_gives_a_local_agent_a_project_folder() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("stock")).unwrap();
        let env = crate::testutil::FakeEnv::temp();
        *env.workspace.lock().unwrap() = Some(dir.path().to_path_buf());
        let context = crate::testutil::ctx("local:test");
        let ask = |project: Value, app: Option<&str>| local_project(&project, app, env.as_ref(), &context);
        let agent = Some("dev.mini.agent");
        let found = ask(json!({"folder":"stock"}), agent).unwrap().unwrap();
        assert!(found.folder.ends_with("stock") && !found.edit, "changing files without asking has to be asked for: {found:?}");
        assert!(ask(json!({"folder":"stock","edit":true}), agent).unwrap().unwrap().edit);
        assert!(!ask(json!({"folder":"stock","edit":"yes"}), agent).unwrap().unwrap().edit);
        assert_eq!(ask(Value::Null, Some("dev.other.app")).unwrap(), None, "a turn without a folder is as before");
        for app in [None, Some("dev.other.app"), Some("dev.mini.builder")] {
            assert_eq!(ask(json!({"folder":"stock"}), app).unwrap_err().code, ErrorCode::Forbidden, "{app:?}");
        }
        for project in [json!({}), json!("stock"), json!({"folder":"../stock"}), json!({"folder":7})] {
            assert_eq!(ask(project.clone(), agent).unwrap_err().code, ErrorCode::InvalidInput, "{project}");
        }
        *env.workspace.lock().unwrap() = None;
        assert!(ask(json!({"folder":"stock"}), agent).is_err(), "a workspace without a folder has no projects");
    }

    #[test]
    fn a_local_turn_refuses_what_is_not_text() {
        let image = json!([{ "type": "image", "mediaType": "image/png", "data": "aW1hZ2U=" }]);
        assert!(turn(json!({ "messages": [{ "role": "user", "content": image }] })).is_err());
    }
}
