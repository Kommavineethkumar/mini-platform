//! `model/transcribe` — speech to text through an OpenAI-compatible `/audio/transcriptions` endpoint.
//!
//! Works with OpenAI (`openai` providers) and with local servers that copy the OpenAI audio API
//! (`openai_compatible` providers: whisper.cpp's server, faster-whisper-server, LocalAI, …).
//! The audio arrives base64-encoded in the call, is limited to 25 MB (OpenAI's own limit), and is
//! sent as `multipart/form-data`. API keys are read from the vault in this process and never leave it.
use super::{route_of, Kind, Provider, MAX_ERROR_BODY};
use crate::util::*;
use base64::Engine;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::Read;

/// Largest audio file accepted (decoded bytes). OpenAI refuses anything bigger.
pub const MAX_AUDIO_BYTES: usize = 25 * 1024 * 1024;
const MAX_RESPONSE_BODY: u64 = 4 * 1024 * 1024;
/// Model used for the official OpenAI endpoint when nothing else says otherwise.
const OPENAI_DEFAULT_MODEL: &str = "whisper-1";

#[derive(Debug, Clone)]
pub struct TranscribeRequest {
    pub audio: Vec<u8>,
    /// Bare media type, e.g. `audio/webm` (parameters such as `;codecs=opus` removed).
    pub mime: String,
    pub language: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
    /// Names and terms the recording may have, so the model spells them right (the API's `prompt`).
    pub prompt: Option<String>,
    /// Ask for when each word or stretch of words was said. A provider that has no times answers with the words alone.
    pub timings: bool,
}

/// Longest `prompt` accepted, in characters. Whisper reads only its last 224 tokens.
const MAX_PROMPT_CHARS: usize = 800;

/// The hint on one line, or nothing: control characters become spaces, and it has an end.
fn clean_prompt(raw: &str) -> MiniResult<Option<String>> {
    if raw.chars().count() > MAX_PROMPT_CHARS {
        return Err(MiniError::invalid(format!("`prompt` is longer than {MAX_PROMPT_CHARS} characters"))
            .with_detail(json!({ "maxChars": MAX_PROMPT_CHARS })));
    }
    let line: String = raw.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
    Ok((!line.is_empty()).then_some(line))
}

/// One stretch of the transcript and when it was said, in seconds from the start of the clip.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Timed {
    pub text: String,
    pub start: f64,
    pub end: f64,
}

/// What a transcription answers. `words` and `segments` stay empty unless they were asked for and the provider has them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Transcript {
    pub text: String,
    pub words: Vec<Timed>,
    pub segments: Vec<Timed>,
}

impl Transcript {
    /// `{text}`, with `words` and `segments` only when there are any.
    pub fn to_json(&self) -> Value {
        let mut out = json!({ "text": self.text });
        for (key, list) in [("words", &self.words), ("segments", &self.segments)] {
            if !list.is_empty() {
                out[key] = json!(list);
            }
        }
        out
    }
}

/// Most timed stretches passed on, for each of the two lists.
const MAX_TIMED: usize = 50_000;

/// Does this model id look like a speech-to-text model?
pub fn is_speech_model(id: &str) -> bool {
    let l = id.to_ascii_lowercase();
    ["whisper", "transcribe", "speech", "stt", "parakeet", "canary", "voxtral"]
        .iter()
        .any(|k| l.contains(k))
}

/// The bare media type of a `mime` argument, checked to be audio (or the audio-only containers browsers label video).
fn clean_mime(raw: &str) -> MiniResult<String> {
    let base = raw.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    let ok_chars = !base.is_empty()
        && base.len() <= 64
        && base.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '+' | '-'));
    let allowed = base.starts_with("audio/")
        || matches!(base.as_str(), "video/webm" | "video/mp4" | "video/ogg" | "application/ogg");
    if !ok_chars || !allowed {
        return Err(MiniError::invalid(
            "`mime` must be an audio type such as audio/webm, audio/ogg, audio/mp4, audio/wav or audio/mpeg",
        ));
    }
    Ok(base)
}

/// File extension the provider uses to sniff the container.
fn extension_for(mime: &str) -> &'static str {
    match mime {
        "audio/webm" | "video/webm" => "webm",
        "audio/ogg" | "video/ogg" | "application/ogg" | "audio/opus" => "ogg",
        "audio/mp4" | "video/mp4" | "audio/m4a" | "audio/x-m4a" | "audio/aac" => "m4a",
        "audio/wav" | "audio/x-wav" | "audio/wave" | "audio/vnd.wave" => "wav",
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/flac" | "audio/x-flac" => "flac",
        _ => "webm",
    }
}

/// `en`, `en-IN`, `en_US`, `fil` → the primary subtag in lower case (providers expect ISO-639 codes).
fn clean_language(raw: &str) -> MiniResult<Option<String>> {
    let t = raw.trim();
    if t.is_empty() || t.eq_ignore_ascii_case("auto") {
        return Ok(None);
    }
    let primary = t.split(['-', '_']).next().unwrap_or("");
    if !(2..=3).contains(&primary.len()) || !primary.chars().all(|c| c.is_ascii_alphabetic()) || t.len() > 16 {
        return Err(MiniError::invalid(
            "`language` must be a language code such as en, en-IN or de",
        ));
    }
    Ok(Some(primary.to_ascii_lowercase()))
}

impl TranscribeRequest {
    pub fn parse(args: &Value) -> MiniResult<TranscribeRequest> {
        let audio_b64 = arg_str(args, "audio")?;
        let mime = clean_mime(arg_str(args, "mime")?)?;
        // Refuse before decoding what could never fit (4 chars per 3 bytes).
        if audio_b64.len() > MAX_AUDIO_BYTES / 3 * 4 + 16 {
            return Err(too_large());
        }
        let audio = base64::engine::general_purpose::STANDARD
            .decode(audio_b64.trim())
            .map_err(|_| MiniError::invalid("`audio` is not valid base64"))?;
        if audio.is_empty() {
            return Err(MiniError::invalid("`audio` is empty: nothing was recorded"));
        }
        if audio.len() > MAX_AUDIO_BYTES {
            return Err(too_large());
        }
        let language = match opt_str(args, "language") {
            Some(l) => clean_language(l)?,
            None => None,
        };
        let name = |key: &str| -> MiniResult<Option<String>> {
            match opt_str(args, key).map(str::trim).filter(|s| !s.is_empty()) {
                Some(s) if s.len() <= 200 && !s.chars().any(char::is_control) => Ok(Some(s.to_string())),
                Some(_) => Err(MiniError::invalid(format!("`{key}` is not a valid name"))),
                None => Ok(None),
            }
        };
        Ok(TranscribeRequest {
            audio,
            mime,
            language,
            provider: name("provider")?,
            model: name("model")?,
            timings: args.get("timings").and_then(Value::as_bool).unwrap_or(false),
            prompt: opt_str(args, "prompt").map(clean_prompt).transpose()?.flatten(),
        })
    }
}

fn too_large() -> MiniError {
    MiniError::invalid("the audio is larger than 25 MB; record a shorter clip")
        .with_detail(json!({ "maxBytes": MAX_AUDIO_BYTES }))
}

/// Choose provider and model for a transcription: explicit request → routing task `transcribe` → a provider that
/// declares `speech.transcribe` → an OpenAI provider or an OpenAI-compatible one whose model list has a name that
/// looks like a speech model (default provider first within each step).
/// A provider that cannot transcribe is only used when the caller names it.
pub fn select_transcriber<'a>(
    providers: &'a [Provider],
    routing: Option<&Value>,
    req: &TranscribeRequest,
) -> MiniResult<(&'a Provider, String)> {
    if providers.is_empty() {
        return Err(MiniError::not_found(
            "no voice model is set up yet; add an OpenAI or OpenAI-compatible provider in Settings › Agent › Models",
        ));
    }
    let find = |id: &str| {
        providers
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| MiniError::not_found(format!("no model provider named `{id}`")))
    };
    let (mut prov, mut model) = (req.provider.clone(), req.model.clone());
    if prov.is_none() {
        if let Some((p, m)) = routing
            .and_then(|r| r.get("transcribe"))
            .and_then(route_of)
        {
            prov = p;
            if model.is_none() {
                model = m;
            }
        }
    }
    let provider = match &prov {
        Some(id) => {
            let p = find(id)?;
            if !p.speaks_openai_audio() {
                return Err(MiniError::invalid(format!(
                    "provider `{}` cannot transcribe audio; use an OpenAI or OpenAI-compatible provider",
                    p.id
                )));
            }
            p
        }
        None => {
            // A provider that declares its speech-to-text model wins over one whose model is only guessed by name.
            let declared = |p: &&Provider| p.speaks_openai_audio() && p.speech.transcribe.is_some();
            let guessed = |p: &&Provider| match p.kind {
                Kind::OpenAi => true,
                Kind::OpenAiCompatible => p.models.iter().any(|m| is_speech_model(m)),
                _ => false,
            };
            let first = |pick: &dyn Fn(&&Provider) -> bool| {
                providers.iter().filter(|p| pick(p)).find(|p| p.default).or_else(|| providers.iter().find(|p| pick(p)))
            };
            first(&declared)
                .or_else(|| first(&guessed))
                .ok_or_else(|| {
                    MiniError::not_found(
                        "no voice model is set up yet; add an OpenAI provider, or an OpenAI-compatible one with a speech model such as whisper-1, in Settings › Agent › Models",
                    )
                })?
        }
    };
    let model = model
        .or_else(|| provider.speech.transcribe.clone())
        .or_else(|| provider.models.iter().find(|m| is_speech_model(m)).cloned())
        .or_else(|| match provider.kind {
            Kind::OpenAi => Some(OPENAI_DEFAULT_MODEL.to_string()),
            _ => provider.models.first().cloned(),
        })
        .unwrap_or_else(|| OPENAI_DEFAULT_MODEL.to_string());
    Ok((provider, model))
}

pub struct Plan {
    pub(crate) provider_id: String,
    pub(crate) url: String,
    pub(crate) authorization: Option<String>,
    pub(crate) content_type: String,
    pub(crate) body: Vec<u8>,
    /// The same request without times, for a provider that refuses to give them.
    pub(crate) plain: Option<Vec<u8>>,
}

/// Build the `multipart/form-data` body (a `file` part plus text fields).
pub fn multipart_body(boundary: &str, req: &TranscribeRequest, model: &str, timings: bool) -> Vec<u8> {
    let mut b: Vec<u8> = Vec::with_capacity(req.audio.len() + 512);
    let mut field = |name: &str, value: &str| {
        b.extend_from_slice(
            format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes(),
        );
    };
    field("model", model);
    if timings {
        field("response_format", "verbose_json");
        field("timestamp_granularities[]", "word");
        field("timestamp_granularities[]", "segment");
    } else {
        field("response_format", "json");
    }
    if let Some(l) = &req.language {
        field("language", l);
    }
    if let Some(p) = &req.prompt {
        field("prompt", p);
    }
    b.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.{}\"\r\nContent-Type: {}\r\n\r\n",
            extension_for(&req.mime),
            req.mime
        )
        .as_bytes(),
    );
    b.extend_from_slice(&req.audio);
    b.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    b
}

pub fn plan_for(
    p: &Provider,
    model: &str,
    req: &TranscribeRequest,
    env: &dyn HostEnv,
) -> MiniResult<Plan> {
    let key = p.credential(env)?;
    let url = p.audio_url("/audio/transcriptions")?;
    // The models of the `gpt-…-transcribe` family have no times and refuse the question, so they are not asked it.
    let timings = req.timings && !model.to_ascii_lowercase().contains("transcribe");
    let boundary = format!("----mini{:016x}{:016x}", rand::random::<u64>(), rand::random::<u64>());
    Ok(Plan {
        provider_id: p.id.clone(),
        url,
        authorization: key.map(|k| format!("Bearer {k}")),
        content_type: format!("multipart/form-data; boundary={boundary}"),
        body: multipart_body(&boundary, req, model, timings),
        plain: timings.then(|| multipart_body(&boundary, req, model, false)),
    })
}

/// The timed stretches in `list`, whose words are under `key`. What makes no sense (no words, no numbers, times that run
/// backwards) is left out.
fn timed(list: Option<&Value>, key: &str) -> Vec<Timed> {
    let mut out: Vec<Timed> = Vec::new();
    for v in list.and_then(Value::as_array).into_iter().flatten().take(MAX_TIMED) {
        let text = v.get(key).and_then(Value::as_str).unwrap_or("").trim();
        let (Some(start), Some(end)) = (v.get("start").and_then(Value::as_f64), v.get("end").and_then(Value::as_f64)) else {
            continue;
        };
        let after = out.last().is_none_or(|p| start >= p.start);
        if !text.is_empty() && start >= 0.0 && end >= start && after {
            out.push(Timed { text: text.to_string(), start, end });
        }
    }
    out
}

/// Pull the transcript out of a provider answer: `{"text": "…"}`, or plain text from servers that ignore `response_format`.
pub fn parse_response(body: &str) -> MiniResult<Transcript> {
    match serde_json::from_str::<Value>(body) {
        Ok(v) => match v.get("text").and_then(Value::as_str) {
            Some(t) => Ok(Transcript {
                text: t.trim().to_string(),
                words: timed(v.get("words"), "word"),
                segments: timed(v.get("segments"), "text"),
            }),
            None => Err(MiniError::new(
                ErrorCode::UpstreamError,
                "the provider's answer had no transcript",
            )),
        },
        Err(_) if !body.trim().is_empty() => Ok(Transcript { text: body.trim().to_string(), ..Transcript::default() }),
        Err(_) => Err(MiniError::new(
            ErrorCode::UpstreamError,
            "the provider's answer was empty",
        )),
    }
}

/// Send the request with `agent` and return the transcript. Blocking: call it from `spawn_blocking`, and keep the
/// agent's `Hangup` where the caller waits, so a caller that leaves closes the connection.
///
/// A provider that refuses a request for times (400, 415, 422 or 501) is asked once more without them.
pub fn run(agent: &ureq::Agent, mut plan: Plan) -> MiniResult<Transcript> {
    let plain = plan.plain.take();
    let body = std::mem::take(&mut plan.body);
    match (send(agent, &plan, body), plain) {
        (Err(e), Some(plain)) if refused_the_question(&e) => send(agent, &plan, plain),
        (r, _) => r,
    }
}

fn refused_the_question(e: &MiniError) -> bool {
    let status = e.detail.as_ref().and_then(|d| d.get("status")).and_then(Value::as_u64);
    matches!(status, Some(400 | 415 | 422 | 501))
}

fn send(agent: &ureq::Agent, plan: &Plan, body: Vec<u8>) -> MiniResult<Transcript> {
    let mut b = ureq::http::Request::builder()
        .method("POST")
        .uri(plan.url.as_str())
        .header("content-type", plan.content_type.as_str())
        .header("accept", "application/json");
    if let Some(a) = &plan.authorization {
        b = b.header("authorization", a.as_str());
    }
    let req = b
        .body(body)
        .map_err(|e| MiniError::invalid(format!("bad request: {e}")))?;
    let mut resp = agent.run(req).map_err(|e| {
        let code = if matches!(e, ureq::Error::Timeout(_)) {
            ErrorCode::Timeout
        } else {
            ErrorCode::UpstreamError
        };
        MiniError::new(
            code,
            format!("could not reach the speech provider `{}`: {e}", plan.provider_id),
        )
    })?;
    let status = resp.status().as_u16();
    let limit = if status >= 400 { MAX_ERROR_BODY } else { MAX_RESPONSE_BODY };
    let mut raw = Vec::new();
    // A read error mid-body leaves what arrived; the checks below decide whether that is usable.
    let _ = resp.body_mut().as_reader().take(limit).read_to_end(&mut raw);
    let text = String::from_utf8_lossy(&raw).into_owned();
    if status >= 400 {
        return Err(MiniError::new(ErrorCode::UpstreamError, super::wire::error_message(&text))
            .with_detail(json!({ "provider": plan.provider_id, "status": status })));
    }
    parse_response(&text)
}
