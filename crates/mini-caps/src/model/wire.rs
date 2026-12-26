//! Provider wire formats: stream decoders, stream parsers and request builders. Pure functions, no I/O.
//!
//! Every parser turns provider events into the normalized chunks the `model` capability streams:
//! `{type:"text", text}`, `{type:"tool_use", id, name, input}`,
//! `{type:"done", stopReason, usage:{inputTokens, outputTokens, cachedInputTokens?, cacheWriteInputTokens?, reasoningTokens?}}`
//! and `{type:"error", message, code?}`. Reasoning (PAR15) adds `{type:"thinking", text}` deltas to show,
//! `{type:"thinking_block", thinking, signature}` and `{type:"redacted_thinking", data}` to hand back
//! unchanged on the next request (Anthropic requires it during tool use).
//! For a tool the caller named in `toolDrafts`, `{type:"tool_draft", id, name, text}` carries the arguments' JSON text as it
//! is written: something to show, never to run. The whole call still comes as `tool_use`.
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};

// ------------------------------------------------------------------ decoders

/// One server-sent event.
#[derive(Debug, PartialEq, Eq, Clone)]
pub struct SseEvent {
    pub event: Option<String>,
    pub data: String,
}

/// Incremental SSE decoder: feed arbitrary byte chunks, get complete events.
#[derive(Default)]
pub struct SseDecoder {
    buf: Vec<u8>,
    event: Option<String>,
    data: Vec<String>,
}

impl SseDecoder {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<SseEvent> {
        self.buf.extend_from_slice(bytes);
        let mut out = Vec::new();
        let mut start = 0usize;
        while let Some(rel) = self.buf[start..].iter().position(|b| *b == b'\n') {
            let mut end = start + rel;
            let next = end + 1;
            if end > start && self.buf[end - 1] == b'\r' {
                end -= 1;
            }
            let line = String::from_utf8_lossy(&self.buf[start..end]);
            start = next;
            if line.is_empty() {
                if !self.data.is_empty() || self.event.is_some() {
                    out.push(SseEvent {
                        event: self.event.take(),
                        data: self.data.join("\n"),
                    });
                    self.data.clear();
                }
                continue;
            }
            if line.starts_with(':') {
                continue;
            }
            let (field, value) = match line.split_once(':') {
                Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
                None => (line.as_ref(), ""),
            };
            match field {
                "event" => self.event = Some(value.to_string()),
                "data" => self.data.push(value.to_string()),
                _ => {}
            }
        }
        if start > 0 {
            self.buf.drain(..start);
        }
        out
    }

    /// Flush an event the server never terminated with a blank line.
    pub fn finish(&mut self) -> Vec<SseEvent> {
        let mut out = self.push(b"\n"); // end the unterminated line
        out.extend(self.push(b"\n")); // and the event
        out
    }
}

/// Incremental newline-delimited decoder (Ollama).
#[derive(Default)]
pub struct LineDecoder {
    buf: Vec<u8>,
}

impl LineDecoder {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        self.buf.extend_from_slice(bytes);
        let mut out = Vec::new();
        let mut start = 0usize;
        while let Some(rel) = self.buf[start..].iter().position(|b| *b == b'\n') {
            let mut end = start + rel;
            let next = end + 1;
            if end > start && self.buf[end - 1] == b'\r' {
                end -= 1;
            }
            let s = String::from_utf8_lossy(&self.buf[start..end]);
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                out.push(trimmed.to_string());
            }
            start = next;
        }
        if start > 0 {
            self.buf.drain(..start);
        }
        out
    }
    pub fn finish(&mut self) -> Vec<String> {
        self.push(b"\n")
    }
}

// ------------------------------------------------------------------ chunks

fn text_chunk(t: &str) -> Value {
    json!({ "type": "text", "text": t })
}
fn error_chunk(m: impl Into<String>) -> Value {
    json!({ "type": "error", "message": m.into() })
}
/// An error the caller may retry (`overloaded`, `rate_limit`): `pump` retries it while nothing was streamed yet.
fn coded_error_chunk(m: impl Into<String>, code: &str) -> Value {
    json!({ "type": "error", "message": m.into(), "code": code })
}
fn thinking_chunk(t: &str) -> Value {
    json!({ "type": "thinking", "text": t })
}
fn tool_chunk(id: &str, name: &str, input: Value) -> Value {
    json!({ "type": "tool_use", "id": id, "name": name, "input": input })
}
/// A piece of a call's arguments as the model writes them, only for a tool the caller asked to see drafted.
fn draft_chunk(id: &str, name: &str, text: &str) -> Value {
    json!({ "type": "tool_draft", "id": id, "name": name, "text": text })
}
/// The arguments of a finished call. A drafted tool's are not checked by the provider before they are sent (that is what
/// makes them arrive as they are written), so broken ones go back to the model as `{"_unparsed": …}` instead of ending the reply.
fn finished_args(raw: &str, drafted: bool) -> Result<Value, ()> {
    parse_args(raw).or_else(|()| if drafted { Ok(json!({ "_unparsed": raw })) } else { Err(()) })
}
/// Token counts of one reply. `input` is the whole prompt (cached tokens included), so callers that
/// ignore the extra fields still see the same total as before.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    /// Prompt tokens served from the provider's cache.
    pub cached: u64,
    /// Prompt tokens written to the cache (Anthropic only).
    pub cache_write: u64,
    /// Output tokens spent reasoning, when the provider says.
    pub reasoning: u64,
}

impl Usage {
    pub fn to_json(self) -> Value {
        let mut u = json!({ "inputTokens": self.input, "outputTokens": self.output });
        for (k, v) in [("cachedInputTokens", self.cached), ("cacheWriteInputTokens", self.cache_write), ("reasoningTokens", self.reasoning)] {
            if v > 0 {
                u[k] = json!(v);
            }
        }
        u
    }
}

fn done_chunk(stop: &str, usage: Usage) -> Value {
    json!({ "type": "done", "stopReason": stop, "usage": usage.to_json() })
}
fn parse_args(raw: &str) -> Result<Value, ()> {
    if raw.trim().is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_str(raw).map_err(|_| ())
}
fn u(v: &Value) -> u64 {
    v.as_u64().unwrap_or(0)
}

/// A stream parser: feed events, get chunks; `finish` is called when the connection ends.
pub trait StreamParser: Send {
    fn finished(&self) -> bool;
    /// Called at end of stream; must produce a terminal chunk if none was produced yet.
    fn finish(&mut self) -> Vec<Value>;
}

// ------------------------------------------------------------------ Anthropic

#[derive(Default)]
pub struct AnthropicParser {
    /// The tools whose arguments the caller wants to see as they are written.
    drafts: Vec<String>,
    tool: Option<(String, String, String)>,
    /// The thinking block being streamed: (text so far, signature).
    thinking: Option<(String, String)>,
    /// `input_tokens` as reported (only what is after the last cache breakpoint).
    input_tokens: u64,
    cache_read: u64,
    cache_write: u64,
    output_tokens: u64,
    reasoning_tokens: u64,
    stop: Option<String>,
    done: bool,
}

impl AnthropicParser {
    /// One that also tells the arguments of the tools named in `drafts` while they are written.
    pub fn drafting(drafts: &[String]) -> Self {
        AnthropicParser { drafts: drafts.to_vec(), ..Default::default() }
    }

    fn read_usage(&mut self, u_: &Value, start: bool) {
        // `message_start` carries the prompt side; `message_delta` repeats it on some servers and adds output.
        if start || u_.get("input_tokens").is_some() {
            self.input_tokens = self.input_tokens.max(u(&u_["input_tokens"]));
        }
        self.cache_write = self.cache_write.max(u(&u_["cache_creation_input_tokens"]));
        self.cache_read = self.cache_read.max(u(&u_["cache_read_input_tokens"]));
        if let Some(o) = u_["output_tokens"].as_u64() {
            self.output_tokens = o;
        }
        if let Some(r) = u_["output_tokens_details"]["thinking_tokens"].as_u64() {
            self.reasoning_tokens = r;
        }
    }

    fn usage(&self) -> Usage {
        Usage {
            input: self.input_tokens.saturating_add(self.cache_read).saturating_add(self.cache_write),
            output: self.output_tokens,
            cached: self.cache_read,
            cache_write: self.cache_write,
            reasoning: self.reasoning_tokens,
        }
    }

    pub fn feed(&mut self, event: Option<&str>, data: &str) -> Vec<Value> {
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return vec![];
        };
        let kind = v
            .get("type")
            .and_then(Value::as_str)
            .or(event)
            .unwrap_or("");
        let mut out = Vec::new();
        match kind {
            "message_start" => self.read_usage(&v["message"]["usage"], true),
            "content_block_start" => {
                let b = &v["content_block"];
                match b["type"].as_str() {
                    Some("tool_use") => {
                        let (id, name) = (b["id"].as_str().unwrap_or(""), b["name"].as_str().unwrap_or(""));
                        if self.drafts.iter().any(|d| d == name) {
                            out.push(draft_chunk(id, name, ""));
                        }
                        self.tool = Some((id.to_string(), name.to_string(), String::new()));
                    }
                    Some("text") => {
                        if let Some(t) = b["text"].as_str().filter(|t| !t.is_empty()) {
                            out.push(text_chunk(t));
                        }
                    }
                    Some("thinking") => {
                        let first = b["thinking"].as_str().unwrap_or("").to_string();
                        if !first.is_empty() {
                            out.push(thinking_chunk(&first));
                        }
                        self.thinking = Some((first, b["signature"].as_str().unwrap_or("").to_string()));
                    }
                    Some("redacted_thinking") => {
                        if let Some(d) = b["data"].as_str().filter(|d| !d.is_empty()) {
                            out.push(json!({ "type": "redacted_thinking", "data": d }));
                        }
                    }
                    _ => {}
                }
            }
            "content_block_delta" => {
                let d = &v["delta"];
                match d["type"].as_str() {
                    Some("text_delta") => {
                        if let Some(t) = d["text"].as_str().filter(|t| !t.is_empty()) {
                            out.push(text_chunk(t));
                        }
                    }
                    Some("thinking_delta") => {
                        if let Some(t) = d["thinking"].as_str().filter(|t| !t.is_empty()) {
                            if let Some((buf, _)) = self.thinking.as_mut() {
                                buf.push_str(t);
                            }
                            out.push(thinking_chunk(t));
                        }
                    }
                    Some("signature_delta") => {
                        if let (Some((_, sig)), Some(s)) = (self.thinking.as_mut(), d["signature"].as_str()) {
                            sig.push_str(s);
                        }
                    }
                    Some("input_json_delta") => {
                        if let (Some((id, name, buf)), Some(p)) =
                            (self.tool.as_mut(), d["partial_json"].as_str())
                        {
                            buf.push_str(p);
                            if !p.is_empty() && self.drafts.contains(name) {
                                out.push(draft_chunk(id, name, p));
                            }
                        }
                    }
                    _ => {}
                }
            }
            "content_block_stop" => {
                if let Some((text, signature)) = self.thinking.take() {
                    out.push(json!({ "type": "thinking_block", "thinking": text, "signature": signature }));
                }
                if let Some((id, name, buf)) = self.tool.take() {
                    match finished_args(&buf, self.drafts.contains(&name)) {
                        Ok(input) => out.push(tool_chunk(&id, &name, input)),
                        Err(()) => out.push(error_chunk(format!(
                            "the model sent invalid input for tool `{name}`"
                        ))),
                    }
                }
            }
            "message_delta" => {
                if let Some(s) = v["delta"]["stop_reason"].as_str() {
                    self.stop = Some(s.to_string());
                }
                self.read_usage(&v["usage"], false);
            }
            "message_stop" => {
                if !self.done {
                    self.done = true;
                    out.push(done_chunk(self.stop.as_deref().unwrap_or("end_turn"), self.usage()));
                }
            }
            "error" => {
                self.done = true;
                let m = v["error"]["message"]
                    .as_str()
                    .unwrap_or("the provider reported an error");
                out.push(match v["error"]["type"].as_str() {
                    Some("overloaded_error") => coded_error_chunk(m, "overloaded"),
                    Some("rate_limit_error") => coded_error_chunk(m, "rate_limit"),
                    _ => error_chunk(m),
                });
            }
            _ => {} // ping and unknown events
        }
        out
    }
}

impl StreamParser for AnthropicParser {
    fn finished(&self) -> bool {
        self.done
    }
    fn finish(&mut self) -> Vec<Value> {
        if self.done {
            return vec![];
        }
        self.done = true;
        vec![error_chunk(
            "the connection closed before the reply was complete",
        )]
    }
}

// ------------------------------------------------------------------ OpenAI-compatible

#[derive(Default)]
pub struct OpenAiParser {
    /// The tools whose arguments the caller wants to see as they are written.
    drafts: Vec<String>,
    calls: BTreeMap<usize, (String, String, String)>,
    flushed: bool,
    emitted_tools: bool,
    finish: Option<String>,
    input_tokens: u64,
    output_tokens: u64,
    cached_tokens: u64,
    reasoning_tokens: u64,
    done: bool,
}

fn openai_stop(r: &str) -> String {
    match r {
        "stop" => "end_turn",
        "tool_calls" | "function_call" => "tool_use",
        "length" => "max_tokens",
        other => other,
    }
    .to_string()
}

impl OpenAiParser {
    /// One that also tells the arguments of the tools named in `drafts` while they are written.
    pub fn drafting(drafts: &[String]) -> Self {
        OpenAiParser { drafts: drafts.to_vec(), ..Default::default() }
    }

    fn flush_calls(&mut self, out: &mut Vec<Value>) {
        if self.flushed {
            return;
        }
        self.flushed = true;
        for (i, (id, name, args)) in std::mem::take(&mut self.calls) {
            let id = if id.is_empty() {
                format!("call_{i}")
            } else {
                id
            };
            match finished_args(&args, self.drafts.contains(&name)) {
                Ok(input) => {
                    self.emitted_tools = true;
                    out.push(tool_chunk(&id, &name, input));
                }
                Err(()) => out.push(error_chunk(format!(
                    "the model sent invalid arguments for tool `{name}`"
                ))),
            }
        }
    }

    fn complete(&mut self, out: &mut Vec<Value>) {
        if self.done {
            return;
        }
        self.flush_calls(out);
        self.done = true;
        let stop = if self.emitted_tools {
            "tool_use".to_string()
        } else {
            openai_stop(self.finish.as_deref().unwrap_or("stop"))
        };
        out.push(done_chunk(
            &stop,
            Usage { input: self.input_tokens, output: self.output_tokens, cached: self.cached_tokens, cache_write: 0, reasoning: self.reasoning_tokens },
        ));
    }

    pub fn feed(&mut self, data: &str) -> Vec<Value> {
        let mut out = Vec::new();
        if data.trim() == "[DONE]" {
            self.complete(&mut out);
            return out;
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return out;
        };
        if let Some(e) = v.get("error").filter(|e| !e.is_null()) {
            self.done = true;
            let m = e["message"]
                .as_str()
                .or_else(|| e.as_str())
                .unwrap_or("the provider reported an error");
            let code = e["type"].as_str().or_else(|| e["code"].as_str()).unwrap_or("");
            out.push(if matches!(code, "rate_limit_exceeded" | "rate_limit_error" | "requests" | "tokens") {
                coded_error_chunk(m, "rate_limit")
            } else if code.contains("overloaded") || code == "server_is_overloaded" || code == "service_unavailable_error" {
                coded_error_chunk(m, "overloaded")
            } else {
                error_chunk(m)
            });
            return out;
        }
        if let Some(usage) = v.get("usage").filter(|u| u.is_object()) {
            self.input_tokens = u(&usage["prompt_tokens"]).max(u(&usage["input_tokens"]));
            self.output_tokens = u(&usage["completion_tokens"]).max(u(&usage["output_tokens"]));
            self.cached_tokens = u(&usage["prompt_tokens_details"]["cached_tokens"]).max(u(&usage["input_tokens_details"]["cached_tokens"]));
            self.reasoning_tokens = u(&usage["completion_tokens_details"]["reasoning_tokens"]).max(u(&usage["output_tokens_details"]["reasoning_tokens"]));
        }
        let Some(choice) = v["choices"].as_array().and_then(|c| c.first()) else {
            return out;
        };
        let delta = &choice["delta"];
        // Servers that show their reasoning (DeepSeek, vLLM, OpenRouter, LM Studio …) use one of these names.
        for k in ["reasoning_content", "reasoning"] {
            if let Some(t) = delta[k].as_str().filter(|t| !t.is_empty()) {
                out.push(thinking_chunk(t));
                break;
            }
        }
        if let Some(t) = delta["content"].as_str().filter(|t| !t.is_empty()) {
            out.push(text_chunk(t));
        }
        if let Some(calls) = delta["tool_calls"].as_array() {
            for (n, tc) in calls.iter().enumerate() {
                let idx = tc["index"].as_u64().map(|i| i as usize).unwrap_or(n);
                let e = self.calls.entry(idx).or_default();
                if let Some(id) = tc["id"].as_str().filter(|s| !s.is_empty()) {
                    e.0 = id.to_string();
                }
                if let Some(nm) = tc["function"]["name"].as_str() {
                    e.1.push_str(nm);
                }
                let args = tc["function"]["arguments"].as_str().unwrap_or("");
                // The first piece is told even when it is empty: the call has begun.
                let begins = e.2.is_empty() && tc["function"]["name"].is_string();
                e.2.push_str(args);
                if (begins || !args.is_empty()) && self.drafts.contains(&e.1) {
                    let id = if e.0.is_empty() { format!("call_{idx}") } else { e.0.clone() };
                    out.push(draft_chunk(&id, &e.1, args));
                }
            }
        }
        if let Some(f) = choice["finish_reason"].as_str() {
            self.finish = Some(f.to_string());
            self.flush_calls(&mut out);
        }
        out
    }
}

impl StreamParser for OpenAiParser {
    fn finished(&self) -> bool {
        self.done
    }
    fn finish(&mut self) -> Vec<Value> {
        let mut out = Vec::new();
        if self.done {
            return out;
        }
        if self.finish.is_some() {
            // The server stopped without [DONE] but did say why: accept it.
            self.complete(&mut out);
        } else {
            self.done = true;
            out.push(error_chunk(
                "the connection closed before the reply was complete",
            ));
        }
        out
    }
}

// ------------------------------------------------------------------ Ollama

/// The arguments of one Ollama tool call, as an object. Ollama sends them already decoded, but a
/// model's own template can leave them as a string, and a weak model can make that string (or the
/// whole value) something other than an object. Those come back as `{"_unparsed": <what was sent>}`:
/// the caller then tells the model its arguments were not valid and it tries again. Running the tool
/// with empty arguments instead would act on input the model never gave.
fn ollama_args(raw: &Value) -> Value {
    let unparsed = |text: String| json!({ "_unparsed": text });
    match raw {
        Value::Null => json!({}),
        Value::Object(_) => raw.clone(),
        Value::String(s) => match parse_args(s) {
            Ok(v) if v.is_object() => v,
            _ => unparsed(s.clone()),
        },
        other => unparsed(other.to_string()),
    }
}

/// An id for a tool call the server sent without one (older Ollama). It has to differ from every other call of
/// the conversation, not just of this reply: results are matched to calls by id, and a per-reply counter would
/// give the first call of every turn the same one.
fn next_call_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!("call_mini_{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

#[derive(Default)]
pub struct OllamaParser {
    tools: usize,
    done: bool,
}

impl OllamaParser {
    pub fn feed(&mut self, line: &str) -> Vec<Value> {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            return vec![];
        };
        let mut out = Vec::new();
        if let Some(e) = v.get("error").filter(|e| !e.is_null()) {
            self.done = true;
            out.push(error_chunk(
                e.as_str().unwrap_or("the provider reported an error"),
            ));
            return out;
        }
        if let Some(t) = v["message"]["thinking"].as_str().filter(|t| !t.is_empty()) {
            out.push(thinking_chunk(t));
        }
        if let Some(t) = v["message"]["content"].as_str().filter(|t| !t.is_empty()) {
            out.push(text_chunk(t));
        }
        if let Some(calls) = v["message"]["tool_calls"].as_array() {
            for c in calls {
                let name = c["function"]["name"].as_str().unwrap_or("");
                let args = ollama_args(&c["function"]["arguments"]);
                let id = c["id"]
                    .as_str()
                    .filter(|id| !id.is_empty())
                    .map(String::from)
                    .unwrap_or_else(next_call_id);
                self.tools += 1;
                out.push(tool_chunk(&id, name, args));
            }
        }
        if v["done"].as_bool() == Some(true) && !self.done {
            self.done = true;
            let stop = if self.tools > 0 {
                "tool_use".to_string()
            } else {
                match v["done_reason"].as_str().unwrap_or("stop") {
                    "stop" => "end_turn".to_string(),
                    "length" => "max_tokens".to_string(),
                    other => other.to_string(),
                }
            };
            out.push(done_chunk(&stop, Usage { input: u(&v["prompt_eval_count"]), output: u(&v["eval_count"]), ..Default::default() }));
        }
        out
    }
}

impl StreamParser for OllamaParser {
    fn finished(&self) -> bool {
        self.done
    }
    fn finish(&mut self) -> Vec<Value> {
        if self.done {
            return vec![];
        }
        self.done = true;
        vec![error_chunk(
            "the connection closed before the reply was complete",
        )]
    }
}

// ------------------------------------------------------------------ error bodies

/// Pull the provider's own message out of an error response body.
pub fn error_message(body: &str) -> String {
    if let Ok(v) = serde_json::from_str::<Value>(body) {
        for m in [
            &v["error"]["message"],
            &v["error"],
            &v["message"],
            &v["detail"],
        ] {
            if let Some(s) = m.as_str().filter(|s| !s.is_empty()) {
                return s.to_string();
            }
        }
    }
    let t = body.trim();
    if t.is_empty() {
        "the provider returned an error without a message".to_string()
    } else {
        t.chars().take(500).collect()
    }
}

// ------------------------------------------------------------------ request model

/// How hard the model should think before it answers (`thinking: "off" | "on" | "hard"`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Thinking {
    #[default]
    Off,
    On,
    Hard,
}

impl Thinking {
    pub fn parse(v: &Value) -> MiniResult<Thinking> {
        match v {
            Value::Null => Ok(Thinking::Off),
            Value::Bool(b) => Ok(if *b { Thinking::On } else { Thinking::Off }),
            Value::String(s) => match s.as_str() {
                "off" | "" => Ok(Thinking::Off),
                "on" => Ok(Thinking::On),
                "hard" => Ok(Thinking::Hard),
                _ => Err(MiniError::invalid("`thinking` must be off, on or hard")),
            },
            _ => Err(MiniError::invalid("`thinking` must be off, on or hard")),
        }
    }
    pub fn is_on(self) -> bool {
        self != Thinking::Off
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Block {
    Text(String),
    /// A reasoning block from an earlier reply, with the provider's signature. Only Anthropic uses it.
    Thinking {
        text: String,
        signature: String,
    },
    RedactedThinking {
        data: String,
    },
    ToolUse {
        id: String,
        name: String,
        input: Value,
    },
    Image {
        media_type: String,
        data: String,
    },
    ToolResult {
        tool_use_id: String,
        content: String,
        is_error: bool,
        images: Vec<ImageData>,
        /// Tools this result loaded (`tools`), by name. See [`Request::later_tools`].
        loaded: Vec<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageData {
    pub media_type: String,
    pub data: String,
}

#[derive(Debug, Clone)]
pub struct Message {
    pub role: String,
    pub blocks: Vec<Block>,
}

#[derive(Debug, Clone)]
pub struct Tool {
    pub name: String,
    pub description: String,
    pub schema: Value,
}

#[derive(Debug, Clone, Default)]
pub struct Request {
    pub provider: Option<String>,
    pub model: Option<String>,
    pub task: Option<String>,
    pub system: Option<String>,
    pub messages: Vec<Message>,
    /// Text that changes every turn (goal state, a correction). It goes after the whole conversation and after the
    /// cache breakpoint, so neither the system prompt nor the cached prefix changes with it.
    pub tail: Option<String>,
    pub tools: Vec<Tool>,
    /// `laterTools`: every tool the caller may load during the conversation, the ones in `tools` that it has loaded by
    /// now included. The list stays the same, so a provider that takes tools it does not show the model yet
    /// ([`Request::defer`]) keeps its cache when one is loaded. For every other provider `tools` says it all.
    pub later_tools: Vec<Tool>,
    /// The provider and the model take `defer_loading` and `tool_reference` (`anthropic_takes_later_tools`).
    pub defer: bool,
    pub max_tokens: Option<u64>,
    pub temperature: Option<f64>,
    pub thinking: Thinking,
    /// The caller named `thinking` (for example `"off"`) rather than leaving it out. Ollama is then told
    /// `think: false` too, so a model that reasons by default (Qwen 3) answers straight away.
    pub thinking_asked: bool,
    /// `cache: false` in the request: do not mark the stable prefix (tools, system, conversation so far) for the
    /// provider's cache. Marking is the default.
    pub no_cache: bool,
    /// `toolDrafts`: the tools whose arguments the caller wants to see as they are written (`tool_draft` chunks).
    pub tool_drafts: Vec<String>,
    /// The provider takes `eager_input_streaming` on a tool (Anthropic's own API).
    pub eager: bool,
    /// OpenAI `prompt_cache_key`: requests that share a prefix share a key. At most 64 characters.
    pub prompt_cache_key: Option<String>,
}

/// Longest `promptCacheKey` the capability accepts (the provider's own limit).
pub const MAX_CACHE_KEY: usize = 64;

fn blocks_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .filter_map(|b| b.get("text").and_then(Value::as_str).or_else(|| b.as_str()))
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn parse_image(block: &Value) -> MiniResult<ImageData> {
    let source = block.get("source").filter(|v| v.is_object());
    if source.is_some_and(|source| source["type"].as_str() != Some("base64")) {
        return Err(MiniError::invalid("image source type must be `base64`"));
    }
    let media_type = source
        .and_then(|source| source.get("media_type"))
        .or_else(|| block.get("mediaType"))
        .or_else(|| block.get("media_type"))
        .and_then(Value::as_str)
        .ok_or_else(|| MiniError::invalid("image needs a mediaType"))?;
    if !matches!(media_type, "image/png" | "image/jpeg" | "image/webp" | "image/gif") {
        return Err(MiniError::invalid(
            "image mediaType must be image/png, image/jpeg, image/webp or image/gif",
        ));
    }
    let data = source
        .and_then(|source| source.get("data"))
        .or_else(|| block.get("data"))
        .and_then(Value::as_str)
        .ok_or_else(|| MiniError::invalid("image needs base64 data"))?;
    Ok(ImageData {
        media_type: media_type.to_string(),
        data: data.to_string(),
    })
}

fn tool_result_content(v: &Value) -> MiniResult<(String, Vec<ImageData>)> {
    let mut images = Vec::new();
    if let Some(blocks) = v.as_array() {
        for block in blocks {
            if block["type"].as_str() == Some("image") {
                images.push(parse_image(block)?);
            }
        }
    }
    Ok((blocks_text(v), images))
}

/// First line of a failed tool result on providers whose tool message has no error field (OpenAI-style, Ollama).
pub const TOOL_FAILED_MARKER: &str =
    "[TOOL CALL FAILED - the action did not happen; do not report it as done]";

fn marked_error(content: &str, is_error: bool) -> String {
    if !is_error || content.starts_with(TOOL_FAILED_MARKER) {
        content.to_string()
    } else {
        format!("{TOOL_FAILED_MARKER}\n{content}")
    }
}

fn parse_tools(v: Option<&Value>) -> MiniResult<Vec<Tool>> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|t| {
            let name = t["name"].as_str().ok_or_else(|| MiniError::invalid("every tool needs a `name`"))?;
            Ok(Tool {
                name: name.to_string(),
                description: t["description"].as_str().unwrap_or("").to_string(),
                schema: t
                    .get("inputSchema")
                    .or_else(|| t.get("input_schema"))
                    .cloned()
                    .unwrap_or_else(|| json!({ "type": "object" })),
            })
        })
        .collect()
}

impl Request {
    pub fn parse(args: &Value) -> MiniResult<Request> {
        let s = |k: &str| args.get(k).and_then(Value::as_str).map(String::from);
        let cache_key = match args.get("promptCacheKey") {
            None | Some(Value::Null) => None,
            Some(Value::String(k)) if !k.is_empty() && k.chars().count() <= MAX_CACHE_KEY && !k.chars().any(char::is_control) => Some(k.clone()),
            Some(_) => return Err(MiniError::invalid(format!("`promptCacheKey` must be 1–{MAX_CACHE_KEY} characters of text"))),
        };
        let mut req = Request {
            thinking: Thinking::parse(args.get("thinking").unwrap_or(&Value::Null))?,
            thinking_asked: args.get("thinking").is_some_and(|v| !v.is_null()),
            no_cache: args.get("cache").and_then(Value::as_bool) == Some(false),
            prompt_cache_key: cache_key,
            provider: s("provider"),
            model: s("model"),
            task: s("task"),
            system: args
                .get("system")
                .filter(|v| !v.is_null())
                .map(blocks_text)
                .filter(|t| !t.is_empty()),
            tail: args.get("tail").and_then(Value::as_str).filter(|t| !t.is_empty()).map(String::from),
            max_tokens: args.get("maxTokens").and_then(Value::as_u64),
            temperature: args.get("temperature").and_then(Value::as_f64),
            ..Default::default()
        };
        let msgs = args
            .get("messages")
            .and_then(Value::as_array)
            .ok_or_else(|| MiniError::invalid("`messages` is required and must be a list"))?;
        if msgs.is_empty() {
            return Err(MiniError::invalid("`messages` must not be empty"));
        }
        for m in msgs {
            let role = m["role"]
                .as_str()
                .ok_or_else(|| MiniError::invalid("every message needs a `role`"))?;
            if !matches!(role, "user" | "assistant" | "system") {
                return Err(MiniError::invalid(format!("unknown message role `{role}`")));
            }
            let mut blocks = Vec::new();
            match &m["content"] {
                Value::String(t) => blocks.push(Block::Text(t.clone())),
                Value::Array(a) => {
                    for b in a {
                        match b["type"].as_str() {
                            Some("text") => blocks
                                .push(Block::Text(b["text"].as_str().unwrap_or("").to_string())),
                            Some("thinking") => blocks.push(Block::Thinking {
                                text: b["thinking"].as_str().or_else(|| b["text"].as_str()).unwrap_or("").to_string(),
                                signature: b["signature"].as_str().unwrap_or("").to_string(),
                            }),
                            Some("redacted_thinking") => blocks.push(Block::RedactedThinking { data: b["data"].as_str().unwrap_or("").to_string() }),
                            Some("image") => {
                                let image = parse_image(b)?;
                                blocks.push(Block::Image {
                                    media_type: image.media_type,
                                    data: image.data,
                                });
                            }
                            Some("tool_use") => blocks.push(Block::ToolUse {
                                id: b["id"].as_str().unwrap_or("").to_string(),
                                name: b["name"].as_str().unwrap_or("").to_string(),
                                input: b.get("input").cloned().unwrap_or_else(|| json!({})),
                            }),
                            Some("tool_result") => {
                                let (content, images) = tool_result_content(&b["content"])?;
                                let loaded = b["tools"].as_array().map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
                                blocks.push(Block::ToolResult {
                                    tool_use_id: b["toolUseId"]
                                        .as_str()
                                        .or_else(|| b["tool_use_id"].as_str())
                                        .unwrap_or("")
                                        .to_string(),
                                    content,
                                    is_error: b["isError"]
                                        .as_bool()
                                        .or_else(|| b["is_error"].as_bool())
                                        .unwrap_or(false),
                                    images,
                                    loaded,
                                });
                            }
                            other => {
                                return Err(MiniError::invalid(format!(
                                    "unsupported content block type `{}`",
                                    other.unwrap_or("?")
                                )));
                            }
                        }
                    }
                }
                Value::Null => {}
                _ => {
                    return Err(MiniError::invalid(
                        "message `content` must be a string or a list of blocks",
                    ))
                }
            }
            req.messages.push(Message {
                role: role.to_string(),
                blocks,
            });
        }
        req.tools = parse_tools(args.get("tools"))?;
        req.later_tools = parse_tools(args.get("laterTools"))?;
        req.tool_drafts = args["toolDrafts"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|n| req.tools.iter().any(|t| t.name == *n)).map(String::from).collect();
        Ok(req)
    }

    /// System prompt plus any `system` role messages.
    fn system_text(&self) -> Option<String> {
        let mut parts: Vec<String> = self.system.iter().cloned().collect();
        for m in self.messages.iter().filter(|m| m.role == "system") {
            for b in &m.blocks {
                if let Block::Text(t) = b {
                    parts.push(t.clone());
                }
            }
        }
        if parts.is_empty() {
            None
        } else {
            Some(parts.join("\n\n"))
        }
    }

    fn convo(&self) -> impl Iterator<Item = &Message> {
        self.messages.iter().filter(|m| m.role != "system")
    }
}

// ------------------------------------------------------------------ request builders

/// How an Anthropic request asks for reasoning.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnthropicThinking {
    Off,
    /// `thinking: {type: "adaptive"}` with `output_config.effort` (Claude 4.6 and later).
    Adaptive,
    /// `thinking: {type: "enabled", budget_tokens}` (Claude 4.5 and earlier; 3.7).
    Budget,
}

/// Models that only take a thinking budget: Claude 3.x, 4.0, 4.1 and 4.5 (adaptive answers 400 there).
/// Everything else, including names this table has never seen, gets adaptive thinking; `pump` retries
/// once with the other style when the provider refuses.
pub fn anthropic_budget_only(model: &str) -> bool {
    let m = model.to_ascii_lowercase();
    let Some(at) = m.find("claude") else { return false };
    let toks: Vec<&str> = m[at..].split(['-', '.', '@']).collect();
    let is_date = |t: &str| t.len() == 8 && t.chars().all(|c| c.is_ascii_digit());
    let num = |t: Option<&&str>| t.and_then(|t| if is_date(t) { None } else { t.parse::<u32>().ok() });
    let family = |t: &&str| matches!(*t, "opus" | "sonnet" | "haiku");
    // claude-3-7-sonnet: version first. claude-sonnet-4-5: family first.
    let (major, minor) = match toks.get(1) {
        Some(t) if family(t) => (num(toks.get(2)), num(toks.get(3))),
        Some(_) => (num(toks.get(1)), num(toks.get(2))),
        None => (None, None),
    };
    match (major, minor) {
        (Some(3), _) => true,
        (Some(4), None) => true, // claude-opus-4-20250514
        (Some(4), Some(0 | 1 | 5)) => true,
        _ => false,
    }
}

/// Claude 4.5 and later take tools with `defer_loading` and `tool_reference` blocks.
/// <https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool>
pub fn anthropic_takes_later_tools(model: &str) -> bool {
    let m = model.to_ascii_lowercase();
    let Some(at) = m.find("claude") else { return false };
    let mut numbers = m[at..]
        .split(['-', '.', '@', '[', ':'])
        .skip(1)
        .skip_while(|t| t.parse::<u32>().is_err())
        .map_while(|t| t.parse::<u32>().ok().filter(|_| t.len() < 3));
    match (numbers.next(), numbers.next()) {
        (Some(4), minor) => minor.is_some_and(|n| n >= 5),
        (Some(major), _) => major > 4,
        _ => false,
    }
}

fn anthropic_style(req: &Request, model: &str) -> AnthropicThinking {
    match (req.thinking, anthropic_budget_only(model)) {
        (Thinking::Off, _) => AnthropicThinking::Off,
        (_, true) => AnthropicThinking::Budget,
        (_, false) => AnthropicThinking::Adaptive,
    }
}

const THINKING_BUDGET_ON: u64 = 4096;
const THINKING_BUDGET_HARD: u64 = 16_384;

pub fn anthropic_body(req: &Request, model: &str) -> Value {
    anthropic_body_with(req, model, anthropic_style(req, model))
}

/// The request bodies to try, in order, when the provider answers 400 to the first because of the thinking
/// settings: the other thinking style, then none. Empty when thinking is off.
pub fn anthropic_fallbacks(req: &Request, model: &str) -> Vec<Value> {
    match anthropic_style(req, model) {
        AnthropicThinking::Off => vec![],
        AnthropicThinking::Adaptive => vec![anthropic_body_with(req, model, AnthropicThinking::Budget), anthropic_body_with(req, model, AnthropicThinking::Off)],
        AnthropicThinking::Budget => vec![anthropic_body_with(req, model, AnthropicThinking::Adaptive), anthropic_body_with(req, model, AnthropicThinking::Off)],
    }
}

/// The newest messages of a conversation, which an agent short of room leaves whole while it shortens the older ones
/// (`KEEP_RECENT_MESSAGES` in apps/agent/src/core/compact.ts).
const RECENT_MESSAGES: usize = 4;

/// Marks the last block of `message` that can carry a mark: reasoning can't.
fn mark_end(message: Option<&mut Value>) {
    let content = message.and_then(|m| m["content"].as_array_mut());
    if let Some(block) = content.and_then(|c| c.iter_mut().rev().find(|b| !matches!(b["type"].as_str(), Some("thinking" | "redacted_thinking")))) {
        block["cache_control"] = ephemeral();
    }
}

fn ephemeral() -> Value {
    json!({ "type": "ephemeral" })
}

pub fn anthropic_body_with(req: &Request, model: &str, style: AnthropicThinking) -> Value {
    let thinking_on = style != AnthropicThinking::Off;
    // Tools loaded on the way: the model reads them where they were loaded, so the list at the front of the request, and
    // with it the cache of all that follows, stays as it was. One that no result names any more (the history was
    // summarised) goes back to the front.
    let later: std::collections::HashSet<&str> = if req.defer { req.later_tools.iter().map(|t| t.name.as_str()).collect() } else { Default::default() };
    let mut named: std::collections::HashSet<&str> = req
        .convo()
        .flat_map(|m| &m.blocks)
        .flat_map(|b| match b {
            Block::ToolResult { loaded, is_error: false, .. } => loaded.as_slice(),
            _ => &[],
        })
        .map(String::as_str)
        .filter(|n| later.contains(n))
        .collect();
    // The provider wants at least one tool at the front, and a request without tools can name none.
    let defer = req.defer && req.tools.iter().any(|t| !named.contains(t.name.as_str()));
    if !defer {
        named.clear();
    }
    let mut messages: Vec<Value> = req
        .convo()
        .map(|m| {
            // What a result says beside the tools it loaded. It follows the results: they come first in a message.
            let mut beside: Vec<Value> = Vec::new();
            let mut content: Vec<Value> = m
                .blocks
                .iter()
                .filter_map(|b| match b {
                    Block::Text(t) if t.is_empty() => None,
                    Block::Text(t) => Some(json!({ "type": "text", "text": t })),
                    // Reasoning blocks go back unchanged, and only while thinking is on (a signed block
                    // from another model or from a time thinking was off would be refused).
                    Block::Thinking { text, signature } if thinking_on && !signature.is_empty() => {
                        Some(json!({ "type": "thinking", "thinking": text, "signature": signature }))
                    }
                    Block::RedactedThinking { data } if thinking_on && !data.is_empty() => Some(json!({ "type": "redacted_thinking", "data": data })),
                    Block::Thinking { .. } | Block::RedactedThinking { .. } => None,
                    Block::ToolUse { id, name, input } => Some(json!({ "type": "tool_use", "id": id, "name": name, "input": input })),
                    Block::Image { media_type, data } => Some(json!({ "type": "image", "source": { "type": "base64", "media_type": media_type, "data": data } })),
                    Block::ToolResult { tool_use_id, content, is_error, images, loaded } => {
                        let references: Vec<Value> = loaded.iter().filter(|n| !is_error && named.contains(n.as_str())).map(|n| json!({ "type": "tool_reference", "tool_name": n })).collect();
                        let result_content = if !references.is_empty() {
                            if !content.is_empty() {
                                beside.push(json!({ "type": "text", "text": content }));
                            }
                            json!(references)
                        } else if images.is_empty() {
                            json!(content)
                        } else {
                            let mut parts = Vec::new();
                            if !content.is_empty() { parts.push(json!({ "type": "text", "text": content })); }
                            parts.extend(images.iter().map(|image| json!({ "type": "image", "source": { "type": "base64", "media_type": image.media_type, "data": image.data } })));
                            json!(parts)
                        };
                        let mut o = json!({ "type": "tool_result", "tool_use_id": tool_use_id, "content": result_content });
                        if *is_error {
                            o["is_error"] = json!(true);
                        }
                        Some(o)
                    }
                })
                .collect();
            content.append(&mut beside);
            json!({ "role": m.role, "content": content })
        })
        .collect();
    // Messages that lost every block (thinking-only turns) would be refused.
    messages.retain(|m| m["content"].as_array().is_some_and(|c| !c.is_empty()));
    let requested = req.max_tokens.unwrap_or(4096);
    // Reasoning is paid from `max_tokens`, so leave room for it.
    let max_tokens = match (style, req.thinking) {
        (AnthropicThinking::Off, _) => requested,
        (AnthropicThinking::Budget, Thinking::Hard) => requested.max(THINKING_BUDGET_HARD + 2048),
        (AnthropicThinking::Budget, _) => requested.max(THINKING_BUDGET_ON + 2048),
        (AnthropicThinking::Adaptive, Thinking::Hard) => requested.max(16_384),
        (AnthropicThinking::Adaptive, _) => requested.max(8192),
    };
    let mut body = json!({
        "model": model,
        "max_tokens": max_tokens,
        "messages": messages,
        "stream": true,
    });
    match style {
        AnthropicThinking::Off => {}
        AnthropicThinking::Adaptive => {
            // `summarized` so the reasoning can be shown; the newest models default to omitting it.
            body["thinking"] = json!({ "type": "adaptive", "display": "summarized" });
            body["output_config"] = json!({ "effort": if req.thinking == Thinking::Hard { "high" } else { "medium" } });
        }
        AnthropicThinking::Budget => {
            let budget = if req.thinking == Thinking::Hard { THINKING_BUDGET_HARD } else { THINKING_BUDGET_ON };
            body["thinking"] = json!({ "type": "enabled", "budget_tokens": budget });
        }
    }
    // With the cache on, mark the end of the stable prefix four times, which is all the provider takes (tools, system,
    // what is settled of the conversation, all of it): it caches everything up to each mark and reads it back on the next
    // request of the loop. A mark costs nothing by itself. The third is for a small memory: when old results are
    // shortened again and again, what was shortened the time before is still read from the cache.
    let cache = !req.no_cache;
    if let Some(s) = req.system_text() {
        body["system"] = if cache { json!([{ "type": "text", "text": s, "cache_control": ephemeral() }]) } else { json!(s) };
    }
    if !req.tools.is_empty() {
        let tool = |t: &Tool| {
            let mut v = json!({ "name": t.name, "description": t.description, "input_schema": t.schema });
            // Without it the service holds each argument back until it is whole, so a long one arrives in one piece.
            // <https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming>
            if req.eager && req.tool_drafts.contains(&t.name) {
                v["eager_input_streaming"] = json!(true);
            }
            v
        };
        let front: Vec<&Tool> = req.tools.iter().filter(|t| !named.contains(t.name.as_str())).collect();
        let shown: std::collections::HashSet<&str> = front.iter().map(|t| t.name.as_str()).collect();
        let mut tools: Vec<Value> = front.iter().map(|t| tool(t)).collect();
        if cache {
            if let Some(last) = tools.last_mut() {
                last["cache_control"] = ephemeral();
            }
        }
        if defer {
            tools.extend(req.later_tools.iter().filter(|t| !shown.contains(t.name.as_str())).map(|t| {
                let mut v = tool(t);
                v["defer_loading"] = json!(true);
                v
            }));
        }
        body["tools"] = json!(tools);
    }
    if cache {
        if let Some(messages) = body["messages"].as_array_mut() {
            if let Some(settled) = messages.len().checked_sub(RECENT_MESSAGES + 1) {
                mark_end(messages.get_mut(settled));
            }
            mark_end(messages.last_mut());
        }
    }
    // The tail goes after the breakpoint: into the last user message (after its tool results, which must come
    // first), or as a new user message when the conversation ends on the assistant.
    if let Some(t) = &req.tail {
        let block = json!({ "type": "text", "text": t });
        match body["messages"].as_array_mut().and_then(|m| m.last_mut()) {
            Some(m) if m["role"] == "user" && m["content"].is_array() => m["content"].as_array_mut().unwrap().push(block),
            _ => body["messages"].as_array_mut().unwrap().push(json!({ "role": "user", "content": [block] })),
        }
    }
    // Sampling settings are refused while thinking is on.
    if let (Some(t), false) = (req.temperature, thinking_on) {
        body["temperature"] = json!(t);
    }
    body
}

/// What someone wrote with the turn's tail after it.
pub(super) fn with_tail(said: &str, tail: &str) -> String {
    if said.is_empty() { tail.to_owned() } else { format!("{said}\n\n{tail}") }
}

/// The tail for providers whose tool results are messages of their own: added to the person's last message when the
/// conversation ends on one, so the request stays the final message and smaller models do not answer the notes instead.
fn push_tail(messages: &mut Vec<Value>, tail: Option<&str>) {
    let Some(tail) = tail else { return };
    match messages.last_mut().filter(|m| m["role"] == "user") {
        Some(last) if last["content"].is_string() => last["content"] = json!(with_tail(last["content"].as_str().unwrap_or_default(), tail)),
        _ => messages.push(json!({ "role": "user", "content": tail })),
    }
}

fn join_text_blocks(blocks: &[Block]) -> String {
    blocks
        .iter()
        .filter_map(|b| match b {
            Block::Text(t) => Some(t.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn openai_body(req: &Request, model: &str, official: bool) -> Value {
    let mut messages: Vec<Value> = Vec::new();
    if let Some(s) = req.system_text() {
        messages.push(json!({ "role": "system", "content": s }));
    }
    for m in req.convo() {
        match m.role.as_str() {
            "assistant" => {
                let text = join_text_blocks(&m.blocks);
                let calls: Vec<Value> = m
                    .blocks
                    .iter()
                    .filter_map(|b| match b {
                        Block::ToolUse { id, name, input } => Some(json!({
                            "id": id, "type": "function",
                            "function": { "name": name, "arguments": input.to_string() }
                        })),
                        _ => None,
                    })
                    .collect();
                let mut o = json!({ "role": "assistant", "content": if text.is_empty() { Value::Null } else { json!(text) } });
                if !calls.is_empty() {
                    o["tool_calls"] = json!(calls);
                }
                messages.push(o);
            }
            _ => {
                for b in &m.blocks {
                    if let Block::ToolResult {
                        tool_use_id,
                        content,
                        images,
                        is_error,
                        ..
                    } = b
                    {
                        let content = &marked_error(content, *is_error);
                        let result_content = if images.is_empty() {
                            json!(content)
                        } else {
                            let mut parts = Vec::new();
                            if !content.is_empty() { parts.push(json!({ "type": "text", "text": content })); }
                            parts.extend(images.iter().map(|image| json!({ "type": "image_url", "image_url": { "url": format!("data:{};base64,{}", image.media_type, image.data) } })));
                            json!(parts)
                        };
                        messages.push(json!({ "role": "tool", "tool_call_id": tool_use_id, "content": result_content }));
                    }
                }
                let has_image = m.blocks.iter().any(|b| matches!(b, Block::Image { .. }));
                let text = join_text_blocks(&m.blocks);
                if has_image {
                    let mut parts = Vec::new();
                    for block in &m.blocks {
                        match block {
                            Block::Text(text) if !text.is_empty() => parts.push(json!({ "type": "text", "text": text })),
                            Block::Image { media_type, data } => parts.push(json!({ "type": "image_url", "image_url": { "url": format!("data:{media_type};base64,{data}") } })),
                            _ => {}
                        }
                    }
                    messages.push(json!({ "role": "user", "content": parts }));
                } else if !text.is_empty() {
                    messages.push(json!({ "role": "user", "content": text }));
                }
            }
        }
    }
    push_tail(&mut messages, req.tail.as_deref());
    let mut body = json!({
        "model": model,
        "messages": messages,
        "stream": true,
        "stream_options": { "include_usage": true },
    });
    if let Some(n) = req.max_tokens {
        body[if official {
            "max_completion_tokens"
        } else {
            "max_tokens"
        }] = json!(n);
    }
    // Reasoning models refuse a temperature; `reasoning_effort` is the same field OpenAI and the servers that copy it use.
    match (req.thinking, req.temperature) {
        (Thinking::Off, Some(t)) => body["temperature"] = json!(t),
        (Thinking::Off, None) => {}
        (th, _) => body["reasoning_effort"] = json!(if th == Thinking::Hard { "high" } else { "medium" }),
    }
    // Only OpenAI itself is known to take `prompt_cache_key`; a compatible server may refuse unknown fields.
    if let (true, Some(k)) = (official, &req.prompt_cache_key) {
        body["prompt_cache_key"] = json!(k);
    }
    if !req.tools.is_empty() {
        body["tools"] = req
            .tools
            .iter()
            .map(|t| json!({ "type": "function", "function": { "name": t.name, "description": t.description, "parameters": t.schema } }))
            .collect();
    }
    body
}

/// The OpenAI body without the optional fields a model may not know (`reasoning_effort`, `prompt_cache_key`),
/// for the retry after a 400 that names one of them. `None` when there is nothing to take out.
pub fn openai_fallback(body: &Value) -> Option<Value> {
    let mut b = body.clone();
    let o = b.as_object_mut()?;
    let removed = ["reasoning_effort", "prompt_cache_key"].iter().filter(|k| o.remove(**k).is_some()).count();
    (removed > 0).then_some(b)
}

/// `num_ctx` is the context window the provider list gives for this model. Ollama loads a model with a small default
/// window and drops the start of a longer prompt without saying so, which is where the system prompt and its rules are.
pub fn ollama_body(req: &Request, model: &str, num_ctx: Option<u64>) -> Value {
    // (thinking blocks from earlier replies are text the model already saw as part of the answer; none are sent back)
    let mut tool_names: BTreeMap<String, String> = BTreeMap::new();
    let mut messages: Vec<Value> = Vec::new();
    if let Some(s) = req.system_text() {
        messages.push(json!({ "role": "system", "content": s }));
    }
    for m in req.convo() {
        for b in &m.blocks {
            if let Block::ToolUse { id, name, .. } = b {
                tool_names.insert(id.clone(), name.clone());
            }
        }
        let text = join_text_blocks(&m.blocks);
        let images: Vec<&str> = m.blocks.iter().filter_map(|b| match b {
            Block::Image { data, .. } => Some(data.as_str()),
            _ => None,
        }).collect();
        if m.role == "assistant" {
            let calls: Vec<Value> = m
                .blocks
                .iter()
                .filter_map(|b| match b {
                    Block::ToolUse { name, input, .. } => {
                        Some(json!({ "function": { "name": name, "arguments": input } }))
                    }
                    _ => None,
                })
                .collect();
            let mut o = json!({ "role": "assistant", "content": text });
            if !calls.is_empty() {
                o["tool_calls"] = json!(calls);
            }
            if !images.is_empty() {
                o["images"] = json!(images);
            }
            messages.push(o);
        } else {
            for b in &m.blocks {
                if let Block::ToolResult {
                    tool_use_id,
                    content,
                    images,
                    is_error,
                    ..
                } = b
                {
                    let mut o =
                        json!({ "role": "tool", "content": marked_error(content, *is_error) });
                    if let Some(n) = tool_names.get(tool_use_id) {
                        o["tool_name"] = json!(n);
                    }
                    if !images.is_empty() {
                        o["images"] = json!(images.iter().map(|image| image.data.as_str()).collect::<Vec<_>>());
                    }
                    messages.push(o);
                }
            }
            if !text.is_empty() || !images.is_empty() {
                let mut o = json!({ "role": "user", "content": text });
                if !images.is_empty() {
                    o["images"] = json!(images);
                }
                messages.push(o);
            }
        }
    }
    push_tail(&mut messages, req.tail.as_deref());
    let mut body = json!({ "model": model, "messages": messages, "stream": true });
    // `think` makes models that can reason send it separately as `message.thinking`. An explicit "off" sends
    // `think: false`, because some models reason unless told not to. Left out, `think` is not sent at all, so
    // callers that never asked keep the model's own default. A server that refuses the field is retried without it.
    if req.thinking.is_on() {
        body["think"] = json!(true);
    } else if req.thinking_asked {
        body["think"] = json!(false);
    }
    let mut options = Map::new();
    if let Some(t) = req.temperature {
        options.insert("temperature".into(), json!(t));
    }
    if let Some(n) = req.max_tokens {
        options.insert("num_predict".into(), json!(n));
    }
    if let Some(n) = num_ctx {
        options.insert("num_ctx".into(), json!(n));
    }
    if !options.is_empty() {
        body["options"] = Value::Object(options);
    }
    if !req.tools.is_empty() {
        body["tools"] = req
            .tools
            .iter()
            .map(|t| json!({ "type": "function", "function": { "name": t.name, "description": t.description, "parameters": t.schema } }))
            .collect();
    }
    body
}

#[cfg(test)]
mod image_tests {
    use super::*;

    fn request_with(content: Value) -> Request {
        Request::parse(&json!({ "messages": [{ "role": "user", "content": content }] })).unwrap()
    }

    #[test]
    fn user_images_parse_and_serialize_for_each_provider() {
        let mut req = request_with(json!([
            { "type": "text", "text": "Describe this." },
            { "type": "image", "mediaType": "image/png", "data": "aW1hZ2U=" }
        ]));
        req.no_cache = true;
        assert_eq!(
            req.messages[0].blocks[1],
            Block::Image { media_type: "image/png".into(), data: "aW1hZ2U=".into() }
        );

        let anthropic = anthropic_body_with(&req, "claude", AnthropicThinking::Off);
        assert_eq!(anthropic["messages"][0]["content"][1], json!({
            "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "aW1hZ2U=" }
        }));

        let openai = openai_body(&req, "gpt", false);
        assert_eq!(openai["messages"][0]["content"][1], json!({
            "type": "image_url", "image_url": { "url": "data:image/png;base64,aW1hZ2U=" }
        }));

        let ollama = ollama_body(&req, "llama", None);
        assert_eq!(ollama["messages"][0]["images"], json!(["aW1hZ2U="]));
    }

    #[test]
    fn anthropic_source_images_and_tool_result_images_are_preserved() {
        let req = Request::parse(&json!({ "messages": [
            { "role": "assistant", "content": [{ "type": "tool_use", "id": "call_1", "name": "read", "input": {} }] },
            { "role": "user", "content": [{ "type": "tool_result", "toolUseId": "call_1", "content": [
                { "type": "text", "text": "Screenshot" },
                { "type": "image", "source": { "type": "base64", "media_type": "image/webp", "data": "d2VicA==" } }
            ] }] }
        ] })).unwrap();

        match &req.messages[1].blocks[0] {
            Block::ToolResult { content, images, .. } => {
                assert_eq!(content, "Screenshot");
                assert_eq!(images, &[ImageData { media_type: "image/webp".into(), data: "d2VicA==".into() }]);
            }
            other => panic!("expected tool_result, got {other:?}"),
        }

        let anthropic = anthropic_body_with(&req, "claude", AnthropicThinking::Off);
        assert_eq!(anthropic["messages"][1]["content"][0]["content"][1]["source"]["media_type"], "image/webp");

        let openai = openai_body(&req, "gpt", false);
        assert_eq!(openai["messages"][1]["content"][1]["image_url"]["url"], "data:image/webp;base64,d2VicA==");

        let ollama = ollama_body(&req, "llama", None);
        assert_eq!(ollama["messages"][1]["images"], json!(["d2VicA=="]));
    }

    #[test]
    fn supports_media_type_aliases_and_rejects_unapproved_types() {
        for media_type in ["image/jpeg", "image/webp", "image/gif"] {
            let image = json!({ "type": "image", "media_type": media_type, "data": "eA==" });
            assert!(matches!(&request_with(json!([image])).messages[0].blocks[0], Block::Image { .. }));
        }
        let invalid = Request::parse(&json!({ "messages": [{ "role": "user", "content": [
            { "type": "image", "mediaType": "image/svg+xml", "data": "eA==" }
        ] }] }));
        assert!(invalid.is_err());
    }

    #[test]
    fn failed_tool_results_are_marked_where_the_format_has_no_error_field() {
        let req = Request::parse(&json!({ "messages": [
            { "role": "assistant", "content": [{ "type": "tool_use", "id": "c1", "name": "run", "input": {} }] },
            { "role": "user", "content": [{ "type": "tool_result", "toolUseId": "c1", "content": "Denied (policy): no", "isError": true }] },
            { "role": "assistant", "content": [{ "type": "tool_use", "id": "c2", "name": "run", "input": {} }] },
            { "role": "user", "content": [{ "type": "tool_result", "toolUseId": "c2", "content": "fine" }] }
        ] })).unwrap();
        let marked = format!("{TOOL_FAILED_MARKER}\nDenied (policy): no");
        let openai = openai_body(&req, "gpt", false);
        let ollama = ollama_body(&req, "llama", None);
        let tool_texts = |b: &Value| {
            b["messages"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|m| m["role"] == "tool")
                .map(|m| m["content"].as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            tool_texts(&openai),
            vec![marked.clone(), "fine".to_string()]
        );
        assert_eq!(tool_texts(&ollama), vec![marked, "fine".to_string()]);
        assert_eq!(
            marked_error(&format!("{TOOL_FAILED_MARKER}\nx"), true),
            format!("{TOOL_FAILED_MARKER}\nx")
        );
    }

    #[test]
    fn ollama_is_given_the_context_window_only_when_one_is_known() {
        let mut req = request_with(json!("hi"));
        assert_eq!(ollama_body(&req, "llama", None).get("options"), None);
        assert_eq!(
            ollama_body(&req, "llama", Some(32_768))["options"],
            json!({ "num_ctx": 32_768 })
        );
        req.max_tokens = Some(512);
        assert_eq!(
            ollama_body(&req, "llama", Some(32_768))["options"],
            json!({ "num_predict": 512, "num_ctx": 32_768 })
        );
    }
}
