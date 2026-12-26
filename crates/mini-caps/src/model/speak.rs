//! `model/speak` — text to speech through an OpenAI-compatible `/audio/speech` endpoint.
//!
//! Works with OpenAI (`openai` providers) and with local servers that copy the OpenAI audio API
//! (`openai_compatible` providers: Kokoro-FastAPI, openedai-speech, LocalAI, …). The text goes out as JSON and the
//! audio comes back as bytes, returned to the app base64-encoded with its media type. API keys are read from the
//! vault in this process and never leave it.
//!
//! Unlike transcription, nothing is guessed from a model's name: a provider speaks only when it declares
//! `speech.speak`, when routing task `speak` names it, or when the caller names it. An `openai` provider that
//! declares nothing uses OpenAI's own default model and voice.

use super::{route_of, Kind, Provider, MAX_ERROR_BODY};
use crate::util::*;
use base64::Engine;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::Read;

/// What OpenAI accepts in one request; longer text is the caller's to split.
pub const MAX_SPEAK_CHARS: usize = 4096;
/// Largest audio answer read: the same 25 MB a clip sent to `transcribe` may be.
pub const MAX_SPEECH_BYTES: u64 = 25 * 1024 * 1024;
const OPENAI_DEFAULT_MODEL: &str = "gpt-4o-mini-tts";
const OPENAI_DEFAULT_VOICE: &str = "alloy";
const NOT_SET_UP: &str = "no voice for speaking is set up yet; add an OpenAI provider, or declare a text-to-speech model on an OpenAI-compatible one, in Settings › Agent › Models";

/// The audio container asked of the provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Mp3,
    Wav,
    Opus,
    Aac,
    Flac,
}

impl Format {
    fn parse(s: &str) -> Option<Format> {
        Some(match s.to_ascii_lowercase().as_str() {
            "mp3" => Format::Mp3,
            "wav" => Format::Wav,
            "opus" => Format::Opus,
            "aac" => Format::Aac,
            "flac" => Format::Flac,
            _ => return None,
        })
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Format::Mp3 => "mp3",
            Format::Wav => "wav",
            Format::Opus => "opus",
            Format::Aac => "aac",
            Format::Flac => "flac",
        }
    }
    /// The media type a browser plays this container as.
    pub fn mime(self) -> &'static str {
        match self {
            Format::Mp3 => "audio/mpeg",
            Format::Wav => "audio/wav",
            Format::Opus => "audio/ogg",
            Format::Aac => "audio/aac",
            Format::Flac => "audio/flac",
        }
    }
}

#[derive(Debug, Clone)]
pub struct SpeakRequest {
    pub text: String,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub voice: Option<String>,
    /// Playback rate, 0.25 to 4 (OpenAI's range). `None` leaves the provider's own rate.
    pub speed: Option<f64>,
    pub format: Format,
}

impl SpeakRequest {
    pub fn parse(args: &Value) -> MiniResult<SpeakRequest> {
        let text = arg_str(args, "text")?.trim();
        if text.is_empty() {
            return Err(MiniError::invalid("`text` is empty: there is nothing to say"));
        }
        let chars = text.chars().count();
        if chars > MAX_SPEAK_CHARS {
            return Err(MiniError::invalid(format!(
                "the text is {chars} characters; one request speaks at most {MAX_SPEAK_CHARS}, so send it in parts"
            ))
            .with_detail(json!({ "maxChars": MAX_SPEAK_CHARS })));
        }
        let name = |key: &str| -> MiniResult<Option<String>> {
            match opt_str(args, key).map(str::trim).filter(|s| !s.is_empty()) {
                Some(s) if s.len() <= 200 && !s.chars().any(char::is_control) => Ok(Some(s.to_string())),
                Some(_) => Err(MiniError::invalid(format!("`{key}` is not a valid name"))),
                None => Ok(None),
            }
        };
        let speed = match args.get("speed") {
            None | Some(Value::Null) => None,
            Some(v) => match v.as_f64() {
                Some(n) if (0.25..=4.0).contains(&n) => Some(n),
                _ => return Err(MiniError::invalid("`speed` must be a number from 0.25 to 4")),
            },
        };
        let format = match opt_str(args, "format") {
            None => Format::Mp3,
            Some(f) => Format::parse(f.trim())
                .ok_or_else(|| MiniError::invalid("`format` must be one of mp3, wav, opus, aac, flac"))?,
        };
        Ok(SpeakRequest {
            text: text.to_string(),
            provider: name("provider")?,
            model: name("model")?,
            voice: name("voice")?,
            speed,
            format,
        })
    }
}

/// Choose provider and model for speaking: explicit request → routing task `speak` → a provider that declares
/// `speech.speak` → an OpenAI provider (default provider first within each step). A provider that cannot serve
/// `/audio/speech` is refused even when named.
pub fn select_speaker<'a>(
    providers: &'a [Provider],
    routing: Option<&Value>,
    req: &SpeakRequest,
) -> MiniResult<(&'a Provider, String)> {
    if providers.is_empty() {
        return Err(MiniError::not_found(NOT_SET_UP));
    }
    let (mut prov, mut model) = (req.provider.clone(), req.model.clone());
    if prov.is_none() {
        if let Some((p, m)) = routing.and_then(|r| r.get("speak")).and_then(route_of) {
            prov = p;
            if model.is_none() {
                model = m;
            }
        }
    }
    let provider = match &prov {
        Some(id) => {
            let p = providers
                .iter()
                .find(|p| &p.id == id)
                .ok_or_else(|| MiniError::not_found(format!("no model provider named `{id}`")))?;
            if !p.speaks_openai_audio() {
                return Err(MiniError::invalid(format!(
                    "provider `{}` cannot speak; use an OpenAI or OpenAI-compatible provider",
                    p.id
                )));
            }
            p
        }
        None => {
            let declared = |p: &&Provider| p.speaks_openai_audio() && p.speech.speak.is_some();
            let openai = |p: &&Provider| p.kind == Kind::OpenAi;
            let first = |pick: &dyn Fn(&&Provider) -> bool| {
                providers.iter().filter(|p| pick(p)).find(|p| p.default).or_else(|| providers.iter().find(|p| pick(p)))
            };
            first(&declared).or_else(|| first(&openai)).ok_or_else(|| MiniError::not_found(NOT_SET_UP))?
        }
    };
    let model = model
        .or_else(|| provider.speech.speak.clone())
        .or_else(|| (provider.kind == Kind::OpenAi).then(|| OPENAI_DEFAULT_MODEL.to_string()))
        .ok_or_else(|| {
            MiniError::invalid(format!(
                "provider `{}` declares no text-to-speech model; set one in Settings › Agent › Models or name a model",
                provider.id
            ))
        })?;
    Ok((provider, model))
}

pub struct Plan {
    pub(crate) provider_id: String,
    pub(crate) url: String,
    pub(crate) authorization: Option<String>,
    pub(crate) body: Value,
    pub(crate) format: Format,
}

/// The JSON body of an `/audio/speech` request. `voice` is left out when neither the caller nor the provider names
/// one and the provider is not OpenAI, so a local server uses its own default.
pub fn body_for(p: &Provider, model: &str, req: &SpeakRequest) -> Value {
    let mut body = json!({ "model": model, "input": req.text, "response_format": req.format.as_str() });
    let voice = req
        .voice
        .clone()
        .or_else(|| p.speech.voice.clone())
        .or_else(|| (p.kind == Kind::OpenAi).then(|| OPENAI_DEFAULT_VOICE.to_string()));
    if let Some(v) = voice {
        body["voice"] = json!(v);
    }
    if let Some(s) = req.speed {
        body["speed"] = json!(s);
    }
    body
}

pub fn plan_for(p: &Provider, model: &str, req: &SpeakRequest, env: &dyn HostEnv) -> MiniResult<Plan> {
    Ok(Plan {
        provider_id: p.id.clone(),
        url: p.audio_url("/audio/speech")?,
        authorization: p.credential(env)?.map(|k| format!("Bearer {k}")),
        body: body_for(p, model, req),
        format: req.format,
    })
}

/// Spoken audio, as the app receives it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Clip {
    pub audio: Vec<u8>,
    pub mime: String,
}

impl Clip {
    pub fn to_json(&self) -> Value {
        json!({
            "audio": base64::engine::general_purpose::STANDARD.encode(&self.audio),
            "mime": self.mime,
            "bytes": self.audio.len(),
        })
    }
}

/// The media type to report: the provider's own `Content-Type` when it names audio, else the one asked for (some
/// local servers answer `application/octet-stream`).
fn mime_of(content_type: Option<&str>, asked: Format) -> String {
    content_type
        .and_then(|c| c.split(';').next())
        .map(|c| c.trim().to_ascii_lowercase())
        .filter(|c| c.starts_with("audio/") && c.len() <= 64 && c.bytes().all(|b| b.is_ascii_graphic()))
        .unwrap_or_else(|| asked.mime().to_string())
}

/// Send the request with `agent` and return the audio. Blocking: call it from `spawn_blocking`, and keep the agent's
/// `Hangup` where the caller waits, so a caller that leaves closes the connection.
pub fn run(agent: &ureq::Agent, plan: Plan) -> MiniResult<Clip> {
    let mut b = ureq::http::Request::builder()
        .method("POST")
        .uri(plan.url.as_str())
        .header("content-type", "application/json")
        .header("accept", "audio/*");
    if let Some(a) = &plan.authorization {
        b = b.header("authorization", a.as_str());
    }
    let req = b
        .body(plan.body.to_string().into_bytes())
        .map_err(|e| MiniError::invalid(format!("bad request: {e}")))?;
    let mut resp = agent.run(req).map_err(|e| {
        let code = if matches!(e, ureq::Error::Timeout(_)) { ErrorCode::Timeout } else { ErrorCode::UpstreamError };
        MiniError::new(code, format!("could not reach the speech provider `{}`: {e}", plan.provider_id))
    })?;
    let status = resp.status().as_u16();
    let content_type = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).map(String::from);
    let upstream = |msg: String| {
        MiniError::new(ErrorCode::UpstreamError, msg)
            .with_detail(json!({ "provider": plan.provider_id, "status": status }))
    };
    if status >= 400 {
        let mut raw = Vec::new();
        let _ = resp.body_mut().as_reader().take(MAX_ERROR_BODY).read_to_end(&mut raw);
        return Err(upstream(super::wire::error_message(&String::from_utf8_lossy(&raw))));
    }
    // One byte past the limit tells a clip that is exactly the limit from one that was cut.
    let mut audio = Vec::new();
    resp.body_mut()
        .as_reader()
        .take(MAX_SPEECH_BYTES + 1)
        .read_to_end(&mut audio)
        .map_err(|e| upstream(format!("the speech provider's answer broke off: {e}")))?;
    if audio.len() as u64 > MAX_SPEECH_BYTES {
        return Err(upstream("the speech provider's answer is larger than 25 MB; speak a shorter text".into()));
    }
    if audio.is_empty() {
        return Err(upstream("the speech provider's answer had no audio".into()));
    }
    // A server that answers 200 with a JSON error body must not be played as sound.
    if content_type.as_deref().is_some_and(|c| c.trim_start().to_ascii_lowercase().starts_with("application/json")) {
        return Err(upstream(super::wire::error_message(&String::from_utf8_lossy(&audio))));
    }
    Ok(Clip { mime: mime_of(content_type.as_deref(), plan.format), audio })
}
