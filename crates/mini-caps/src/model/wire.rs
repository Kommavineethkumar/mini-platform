//! Provider wire formats: stream decoders, stream parsers and request builders. Pure functions, no I/O.
//!
//! Every parser turns provider events into the normalized chunks the `model` capability streams:
//! `{type:"text", text}`, `{type:"tool_use", id, name, input}`,
//! `{type:"done", stopReason, usage:{inputTokens, outputTokens}}` and `{type:"error", message}`.
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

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
        while let Some(nl) = self.buf.iter().position(|b| *b == b'\n') {
            let mut line: Vec<u8> = self.buf.drain(..=nl).collect();
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            let line = String::from_utf8_lossy(&line).into_owned();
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
                None => (line.as_str(), ""),
            };
            match field {
                "event" => self.event = Some(value.to_string()),
                "data" => self.data.push(value.to_string()),
                _ => {}
            }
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
        while let Some(nl) = self.buf.iter().position(|b| *b == b'\n') {
            let mut line: Vec<u8> = self.buf.drain(..=nl).collect();
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            let s = String::from_utf8_lossy(&line).trim().to_string();
            if !s.is_empty() {
                out.push(s);
            }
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
fn tool_chunk(id: &str, name: &str, input: Value) -> Value {
    json!({ "type": "tool_use", "id": id, "name": name, "input": input })
}
fn done_chunk(stop: &str, input_tokens: u64, output_tokens: u64) -> Value {
    json!({ "type": "done", "stopReason": stop, "usage": { "inputTokens": input_tokens, "outputTokens": output_tokens } })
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
    tool: Option<(String, String, String)>,
    input_tokens: u64,
    output_tokens: u64,
    stop: Option<String>,
    done: bool,
}

impl AnthropicParser {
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
            "message_start" => {
                let u_ = &v["message"]["usage"];
                self.input_tokens = u(&u_["input_tokens"])
                    + u(&u_["cache_creation_input_tokens"])
                    + u(&u_["cache_read_input_tokens"]);
                self.output_tokens = u(&u_["output_tokens"]);
            }
            "content_block_start" => {
                let b = &v["content_block"];
                match b["type"].as_str() {
                    Some("tool_use") => {
                        self.tool = Some((
                            b["id"].as_str().unwrap_or("").to_string(),
                            b["name"].as_str().unwrap_or("").to_string(),
                            String::new(),
                        ));
                    }
                    Some("text") => {
                        if let Some(t) = b["text"].as_str().filter(|t| !t.is_empty()) {
                            out.push(text_chunk(t));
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
                    Some("input_json_delta") => {
                        if let (Some((_, _, buf)), Some(p)) =
                            (self.tool.as_mut(), d["partial_json"].as_str())
                        {
                            buf.push_str(p);
                        }
                    }
                    _ => {}
                }
            }
            "content_block_stop" => {
                if let Some((id, name, buf)) = self.tool.take() {
                    match parse_args(&buf) {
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
                if let Some(o) = v["usage"]["output_tokens"].as_u64() {
                    self.output_tokens = o;
                }
                if let Some(i) = v["usage"]["input_tokens"].as_u64() {
                    self.input_tokens = self.input_tokens.max(i);
                }
            }
            "message_stop" => {
                if !self.done {
                    self.done = true;
                    out.push(done_chunk(
                        self.stop.as_deref().unwrap_or("end_turn"),
                        self.input_tokens,
                        self.output_tokens,
                    ));
                }
            }
            "error" => {
                self.done = true;
                let m = v["error"]["message"]
                    .as_str()
                    .unwrap_or("the provider reported an error");
                out.push(error_chunk(m));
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
    calls: BTreeMap<usize, (String, String, String)>,
    flushed: bool,
    emitted_tools: bool,
    finish: Option<String>,
    input_tokens: u64,
    output_tokens: u64,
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
            match parse_args(&args) {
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
        out.push(done_chunk(&stop, self.input_tokens, self.output_tokens));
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
            out.push(error_chunk(m));
            return out;
        }
        if let Some(usage) = v.get("usage").filter(|u| u.is_object()) {
            self.input_tokens = u(&usage["prompt_tokens"]);
            self.output_tokens = u(&usage["completion_tokens"]);
        }
        let Some(choice) = v["choices"].as_array().and_then(|c| c.first()) else {
            return out;
        };
        let delta = &choice["delta"];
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
                if let Some(a) = tc["function"]["arguments"].as_str() {
                    e.2.push_str(a);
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
        if let Some(t) = v["message"]["content"].as_str().filter(|t| !t.is_empty()) {
            out.push(text_chunk(t));
        }
        if let Some(calls) = v["message"]["tool_calls"].as_array() {
            for c in calls {
                let name = c["function"]["name"].as_str().unwrap_or("");
                let args = match &c["function"]["arguments"] {
                    Value::String(s) => parse_args(s).unwrap_or_else(|_| json!({})),
                    Value::Null => json!({}),
                    other => other.clone(),
                };
                let id = c["id"]
                    .as_str()
                    .map(String::from)
                    .unwrap_or_else(|| format!("call_{}", self.tools));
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
            out.push(done_chunk(
                &stop,
                u(&v["prompt_eval_count"]),
                u(&v["eval_count"]),
            ));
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

#[derive(Debug, Clone, PartialEq)]
pub enum Block {
    Text(String),
    ToolUse {
        id: String,
        name: String,
        input: Value,
    },
    ToolResult {
        tool_use_id: String,
        content: String,
        is_error: bool,
    },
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
    pub tools: Vec<Tool>,
    pub max_tokens: Option<u64>,
    pub temperature: Option<f64>,
}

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

impl Request {
    pub fn parse(args: &Value) -> MiniResult<Request> {
        let s = |k: &str| args.get(k).and_then(Value::as_str).map(String::from);
        let mut req = Request {
            provider: s("provider"),
            model: s("model"),
            task: s("task"),
            system: args
                .get("system")
                .filter(|v| !v.is_null())
                .map(blocks_text)
                .filter(|t| !t.is_empty()),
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
                            Some("tool_use") => blocks.push(Block::ToolUse {
                                id: b["id"].as_str().unwrap_or("").to_string(),
                                name: b["name"].as_str().unwrap_or("").to_string(),
                                input: b.get("input").cloned().unwrap_or_else(|| json!({})),
                            }),
                            Some("tool_result") => blocks.push(Block::ToolResult {
                                tool_use_id: b["toolUseId"]
                                    .as_str()
                                    .or_else(|| b["tool_use_id"].as_str())
                                    .unwrap_or("")
                                    .to_string(),
                                content: blocks_text(&b["content"]),
                                is_error: b["isError"]
                                    .as_bool()
                                    .or_else(|| b["is_error"].as_bool())
                                    .unwrap_or(false),
                            }),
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
        if let Some(tools) = args.get("tools").and_then(Value::as_array) {
            for t in tools {
                let name = t["name"]
                    .as_str()
                    .ok_or_else(|| MiniError::invalid("every tool needs a `name`"))?;
                req.tools.push(Tool {
                    name: name.to_string(),
                    description: t["description"].as_str().unwrap_or("").to_string(),
                    schema: t
                        .get("inputSchema")
                        .or_else(|| t.get("input_schema"))
                        .cloned()
                        .unwrap_or_else(|| json!({ "type": "object" })),
                });
            }
        }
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

pub fn anthropic_body(req: &Request, model: &str) -> Value {
    let messages: Vec<Value> = req
        .convo()
        .map(|m| {
            let content: Vec<Value> = m
                .blocks
                .iter()
                .filter_map(|b| match b {
                    Block::Text(t) if t.is_empty() => None,
                    Block::Text(t) => Some(json!({ "type": "text", "text": t })),
                    Block::ToolUse { id, name, input } => Some(json!({ "type": "tool_use", "id": id, "name": name, "input": input })),
                    Block::ToolResult { tool_use_id, content, is_error } => {
                        let mut o = json!({ "type": "tool_result", "tool_use_id": tool_use_id, "content": content });
                        if *is_error {
                            o["is_error"] = json!(true);
                        }
                        Some(o)
                    }
                })
                .collect();
            json!({ "role": m.role, "content": content })
        })
        .collect();
    let mut body = json!({
        "model": model,
        "max_tokens": req.max_tokens.unwrap_or(4096),
        "messages": messages,
        "stream": true,
    });
    if let Some(s) = req.system_text() {
        body["system"] = json!(s);
    }
    if !req.tools.is_empty() {
        body["tools"] = req.tools.iter().map(|t| json!({ "name": t.name, "description": t.description, "input_schema": t.schema })).collect();
    }
    if let Some(t) = req.temperature {
        body["temperature"] = json!(t);
    }
    body
}

pub fn openai_body(req: &Request, model: &str, official: bool) -> Value {
    let mut messages: Vec<Value> = Vec::new();
    if let Some(s) = req.system_text() {
        messages.push(json!({ "role": "system", "content": s }));
    }
    for m in req.convo() {
        match m.role.as_str() {
            "assistant" => {
                let text: String = m
                    .blocks
                    .iter()
                    .filter_map(|b| {
                        if let Block::Text(t) = b {
                            Some(t.as_str())
                        } else {
                            None
                        }
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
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
                        ..
                    } = b
                    {
                        messages.push(json!({ "role": "tool", "tool_call_id": tool_use_id, "content": content }));
                    }
                }
                let text: String = m
                    .blocks
                    .iter()
                    .filter_map(|b| {
                        if let Block::Text(t) = b {
                            Some(t.as_str())
                        } else {
                            None
                        }
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
                if !text.is_empty() {
                    messages.push(json!({ "role": "user", "content": text }));
                }
            }
        }
    }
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
    if let Some(t) = req.temperature {
        body["temperature"] = json!(t);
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

pub fn ollama_body(req: &Request, model: &str) -> Value {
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
        let text: String = m
            .blocks
            .iter()
            .filter_map(|b| {
                if let Block::Text(t) = b {
                    Some(t.as_str())
                } else {
                    None
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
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
            messages.push(o);
        } else {
            for b in &m.blocks {
                if let Block::ToolResult {
                    tool_use_id,
                    content,
                    ..
                } = b
                {
                    let mut o = json!({ "role": "tool", "content": content });
                    if let Some(n) = tool_names.get(tool_use_id) {
                        o["tool_name"] = json!(n);
                    }
                    messages.push(o);
                }
            }
            if !text.is_empty() {
                messages.push(json!({ "role": "user", "content": text }));
            }
        }
    }
    let mut body = json!({ "model": model, "messages": messages, "stream": true });
    let mut options = Map::new();
    if let Some(t) = req.temperature {
        options.insert("temperature".into(), json!(t));
    }
    if let Some(n) = req.max_tokens {
        options.insert("num_predict".into(), json!(n));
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
