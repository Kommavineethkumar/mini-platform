//! `model` — `models`, `complete` (streaming) and `transcribe` (speech to text) for Anthropic, OpenAI, Ollama and OpenAI-compatible servers.
//!
//! Providers live in the host's key-value store: namespace `core:models`, key `providers`
//! (`[{id, kind, baseUrl?, apiKeyItem?, models:[…], default?}]`) and optional `routing`
//! (`{ "<task>": "<providerId>/<model>" | {provider, model}, "default": … }`). API keys are read from the vault
//! inside this process and never leave it.
pub mod transcribe;
pub mod wire;

use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::Read;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::sync::mpsc;
use wire::*;

const KV_NS: &str = "core:models";
const ANTHROPIC_VERSION: &str = "2023-06-01";
const MAX_ERROR_BODY: u64 = 64 * 1024;

pub struct ModelCap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Anthropic,
    OpenAi,
    Ollama,
    OpenAiCompatible,
}

impl Kind {
    fn parse(s: &str) -> Option<Kind> {
        Some(match s {
            "anthropic" => Kind::Anthropic,
            "openai" => Kind::OpenAi,
            "ollama" => Kind::Ollama,
            "openai_compatible" => Kind::OpenAiCompatible,
            _ => return None,
        })
    }
    fn as_str(self) -> &'static str {
        match self {
            Kind::Anthropic => "anthropic",
            Kind::OpenAi => "openai",
            Kind::Ollama => "ollama",
            Kind::OpenAiCompatible => "openai_compatible",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Provider {
    pub id: String,
    pub kind: Kind,
    pub base_url: Option<String>,
    pub api_key_item: Option<String>,
    pub models: Vec<String>,
    pub default: bool,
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

/// Choose provider and model: explicit request → routing for the task → routing default → default provider → first.
pub fn select<'a>(
    providers: &'a [Provider],
    routing: Option<&Value>,
    req: &Request,
) -> MiniResult<(&'a Provider, String)> {
    if providers.is_empty() {
        return Err(MiniError::not_found(
            "no model provider is set up yet; add one in Settings → Models",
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
            }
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

struct Plan {
    kind: Kind,
    provider_id: String,
    url: String,
    headers: Vec<(&'static str, String)>,
    body: Value,
}

fn plan_for(p: &Provider, model: &str, req: &Request, env: &dyn HostEnv) -> MiniResult<Plan> {
    let key = match (&p.api_key_item, p.kind) {
        (Some(item), _) => Some(env.vault_secret(item, "key")?),
        (None, Kind::Ollama | Kind::OpenAiCompatible) => None,
        (None, _) => {
            return Err(MiniError::invalid(format!(
                "provider `{}` has no API key; add one in Settings → Models",
                p.id
            )))
        }
    };
    let mut headers: Vec<(&'static str, String)> =
        vec![("content-type", "application/json".into())];
    let (url, body) = match p.kind {
        Kind::Anthropic => {
            headers.push(("x-api-key", key.unwrap_or_default()));
            headers.push(("anthropic-version", ANTHROPIC_VERSION.into()));
            headers.push(("accept", "text/event-stream".into()));
            (
                format!(
                    "{}/v1/messages",
                    p.base_url.as_deref().unwrap_or("https://api.anthropic.com")
                ),
                anthropic_body(req, model),
            )
        }
        Kind::OpenAi | Kind::OpenAiCompatible => {
            if let Some(k) = key {
                headers.push(("authorization", format!("Bearer {k}")));
            }
            headers.push(("accept", "text/event-stream".into()));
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
            (
                format!("{base}/chat/completions"),
                openai_body(req, model, official),
            )
        }
        Kind::Ollama => {
            if let Some(k) = key {
                headers.push(("authorization", format!("Bearer {k}")));
            }
            (
                format!(
                    "{}/api/chat",
                    p.base_url.as_deref().unwrap_or("http://127.0.0.1:11434")
                ),
                ollama_body(req, model),
            )
        }
    };
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(MiniError::invalid(format!(
            "provider `{}` has an invalid baseUrl",
            p.id
        )));
    }
    Ok(Plan {
        kind: p.kind,
        provider_id: p.id.clone(),
        url,
        headers,
        body,
    })
}

fn build_agent(proxy_from_env: bool) -> ureq::Agent {
    let b = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(30)))
        .timeout_per_read(Some(Duration::from_secs(300)))
        .timeout_global(Some(Duration::from_secs(1800)))
        .user_agent("Mini/0.1");
    if proxy_from_env { b } else { b.proxy(None) }
        .build()
        .into()
}

/// Loopback and LAN servers (Ollama, LM Studio) are reached directly; everything else honours the system proxy.
fn agent_for(url: &str) -> &'static ureq::Agent {
    static PROXIED: OnceLock<ureq::Agent> = OnceLock::new();
    static DIRECT: OnceLock<ureq::Agent> = OnceLock::new();
    let host = url
        .parse::<ureq::http::Uri>()
        .ok()
        .and_then(|u| u.host().map(String::from))
        .unwrap_or_default();
    if crate::net::is_local_host(host.trim_matches(|c| c == '[' || c == ']')) {
        DIRECT.get_or_init(|| build_agent(false))
    } else {
        PROXIED.get_or_init(|| build_agent(true))
    }
}

/// Send the request, then pump parsed chunks into `tx`. `ready` reports whether the response started successfully.
fn pump(plan: Plan, tx: mpsc::Sender<Value>, ready: tokio::sync::oneshot::Sender<MiniResult<()>>) {
    let mut b = ureq::http::Request::builder()
        .method("POST")
        .uri(plan.url.as_str());
    for (k, v) in &plan.headers {
        b = b.header(*k, v.as_str());
    }
    let payload = serde_json::to_vec(&plan.body).unwrap_or_default();
    let req = match b.body(payload) {
        Ok(r) => r,
        Err(e) => {
            let _ = ready.send(Err(MiniError::invalid(format!("bad request: {e}"))));
            return;
        }
    };
    let mut resp = match agent_for(&plan.url).run(req) {
        Ok(r) => r,
        Err(e) => {
            let code = if matches!(e, ureq::Error::Timeout(_)) {
                ErrorCode::Timeout
            } else {
                ErrorCode::UpstreamError
            };
            let _ = ready.send(Err(MiniError::new(
                code,
                format!(
                    "could not reach the {} provider `{}`: {e}",
                    plan.kind.as_str(),
                    plan.provider_id
                ),
            )));
            return;
        }
    };
    let status = resp.status().as_u16();
    if status >= 400 {
        let body = resp
            .body_mut()
            .with_config()
            .limit(MAX_ERROR_BODY)
            .lossy_utf8(true)
            .read_to_string()
            .unwrap_or_default();
        let msg = error_message(&body);
        let _ = ready.send(Err(MiniError::new(ErrorCode::UpstreamError, msg)
            .with_detail(json!({ "provider": plan.provider_id, "status": status }))));
        return;
    }
    let _ = ready.send(Ok(()));

    enum P {
        A(AnthropicParser, SseDecoder),
        O(OpenAiParser, SseDecoder),
        L(OllamaParser, LineDecoder),
    }
    let mut p = match plan.kind {
        Kind::Anthropic => P::A(Default::default(), Default::default()),
        Kind::OpenAi | Kind::OpenAiCompatible => P::O(Default::default(), Default::default()),
        Kind::Ollama => P::L(Default::default(), Default::default()),
    };
    let send_all =
        |chunks: Vec<Value>| -> bool { chunks.into_iter().all(|c| tx.blocking_send(c).is_ok()) };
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
                return;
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
        if !send_all(chunks) {
            return; // the consumer went away: drop the connection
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
    send_all(tail);
}

/// Fold a finished stream into one JSON result (for `stream:false`).
pub fn collect(chunks: Vec<Value>) -> MiniResult<Value> {
    let (mut text, mut tools, mut stop, mut usage) = (
        String::new(),
        Vec::new(),
        Value::Null,
        json!({ "inputTokens": 0, "outputTokens": 0 }),
    );
    for c in chunks {
        match c["type"].as_str() {
            Some("text") => text.push_str(c["text"].as_str().unwrap_or("")),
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
    Ok(json!({ "text": text, "toolUses": tools, "stopReason": stop, "usage": usage }))
}

impl Capability for ModelCap {
    fn id(&self) -> &'static str {
        "model"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["models", "complete", "transcribe"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        // `complete` and `transcribe` send the person's text or voice to a model provider.
        if op == "complete" || op == "transcribe" {
            SideEffect::External
        } else {
            SideEffect::None
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let providers = parse_providers(call.env.kv_get(KV_NS, "providers")?)?;
            let routing = call.env.kv_get(KV_NS, "routing")?;
            match call.op.as_str() {
                "models" => {
                    let default = select(&providers, routing.as_ref(), &Request::default())
                        .ok()
                        .map(|(p, m)| (p.id.clone(), m));
                    let models: Vec<Value> = providers
                        .iter()
                        .flat_map(|p| {
                            let default = default.clone();
                            p.models.iter().map(move |m| {
                                json!({
                                    "provider": p.id, "kind": p.kind.as_str(), "id": m,
                                    "default": default.as_ref().map(|(dp, dm)| dp == &p.id && dm == m).unwrap_or(false),
                                })
                            })
                        })
                        .collect();
                    json(json!({ "models": models }))
                }
                "complete" => {
                    let req = Request::parse(&call.args)?;
                    let (provider, model) = select(&providers, routing.as_ref(), &req)?;
                    let plan = plan_for(provider, &model, &req, call.env.as_ref())?;
                    let streaming = call
                        .args
                        .get("stream")
                        .and_then(Value::as_bool)
                        .unwrap_or(true);

                    let (tx, rx) = mpsc::channel::<Value>(64);
                    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
                    tokio::task::spawn_blocking(move || pump(plan, tx, ready_tx));
                    ready_rx
                        .await
                        .map_err(|_| MiniError::internal("the model request was dropped"))??;

                    let stream = futures_util::stream::unfold(rx, |mut rx| async move {
                        rx.recv().await.map(|v| (v, rx))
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
                    let (provider, model) = transcribe::select_transcriber(&providers, routing.as_ref(), &req)?;
                    let plan = transcribe::plan_for(provider, &model, &req, call.env.as_ref())?;
                    let text = blocking(move || transcribe::run(plan)).await?;
                    json(json!({ "text": text }))
                }
                other => Err(unknown_op("model", other)),
            }
        })
    }
}
