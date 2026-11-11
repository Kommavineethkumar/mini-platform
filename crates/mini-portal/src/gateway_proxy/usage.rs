//! Token usage from upstream replies: a JSON body (`stream: false`) or Server-Sent Events (`stream: true`), Anthropic or OpenAI.

use crate::service::gateway::Wire;
use serde_json::Value;

/// Tokens of one request. `input` is the **whole** prompt (cache reads and writes included).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
}

impl Usage {
    pub fn is_empty(&self) -> bool {
        self.input == 0 && self.output == 0
    }
    /// Takes the larger of each counter: Anthropic repeats cumulative counts across events.
    fn merge(&mut self, o: Usage) {
        self.input = self.input.max(o.input);
        self.output = self.output.max(o.output);
        self.cache_read = self.cache_read.max(o.cache_read);
        self.cache_write = self.cache_write.max(o.cache_write);
    }
}

fn n(v: &Value, k: &str) -> u64 {
    v.get(k).and_then(Value::as_u64).unwrap_or(0)
}

/// The usage object of an Anthropic message or event (`input_tokens` excludes cached tokens there).
fn anthropic(u: &Value) -> Usage {
    let (read, write) = (n(u, "cache_read_input_tokens"), n(u, "cache_creation_input_tokens"));
    Usage { input: n(u, "input_tokens").saturating_add(read).saturating_add(write), output: n(u, "output_tokens"), cache_read: read, cache_write: write }
}

/// OpenAI's `usage` (`prompt_tokens` already includes cached tokens).
fn openai(u: &Value) -> Usage {
    let read = u.get("prompt_tokens_details").map(|d| n(d, "cached_tokens")).unwrap_or(0);
    Usage { input: n(u, "prompt_tokens"), output: n(u, "completion_tokens"), cache_read: read, cache_write: 0 }
}

/// Usage of one decoded JSON value in either shape: a whole response or a stream event.
fn from_value(wire: Wire, v: &Value) -> Usage {
    match wire {
        Wire::Anthropic => {
            // `message_start` carries `message.usage`; `message_delta` and a plain response carry `usage`.
            let mut out = Usage::default();
            if let Some(u) = v.pointer("/message/usage") {
                out.merge(anthropic(u));
            }
            if let Some(u) = v.get("usage") {
                out.merge(anthropic(u));
            }
            out
        }
        Wire::OpenAi => v.get("usage").filter(|u| u.is_object()).map(openai).unwrap_or_default(),
    }
}

/// Usage in a complete JSON response body.
pub fn from_body(wire: Wire, body: &[u8]) -> Usage {
    serde_json::from_slice::<Value>(body).map(|v| from_value(wire, &v)).unwrap_or_default()
}

/// Reads usage out of an SSE stream as it passes by, without keeping the stream.
pub struct StreamScanner {
    wire: Wire,
    line: Vec<u8>,
    usage: Usage,
}

impl StreamScanner {
    pub fn new(wire: Wire) -> Self {
        StreamScanner { wire, line: Vec::new(), usage: Usage::default() }
    }

    pub fn push(&mut self, chunk: &[u8]) {
        for &b in chunk {
            if b == b'\n' {
                self.finish_line();
            } else if self.line.len() < 1024 * 1024 {
                self.line.push(b);
            }
        }
    }

    fn finish_line(&mut self) {
        let line = std::mem::take(&mut self.line);
        let line = line.strip_suffix(b"\r").unwrap_or(&line);
        let Some(data) = line.strip_prefix(b"data:") else { return };
        let data = data.strip_prefix(b" ").unwrap_or(data);
        if data == b"[DONE]" || data.is_empty() {
            return;
        }
        if let Ok(v) = serde_json::from_slice::<Value>(data) {
            self.usage.merge(from_value(self.wire, &v));
        }
    }

    /// The usage seen so far (call after the last chunk; an unterminated last line is read too).
    pub fn finish(mut self) -> Usage {
        self.finish_line();
        self.usage
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anthropic_body_and_stream() {
        let body = br#"{"id":"m","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":20}}"#;
        let u = from_body(Wire::Anthropic, body);
        assert_eq!(u, Usage { input: 130, output: 5, cache_read: 100, cache_write: 20 });
        let mut s = StreamScanner::new(Wire::Anthropic);
        // split mid-line on purpose
        s.push(b"event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":25,\"output_tokens\":1}}}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"text\":\"hi\"}}\n\nevent: message_delta\nda");
        s.push(b"ta: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":42}}\n\n");
        assert_eq!(s.finish(), Usage { input: 25, output: 42, cache_read: 0, cache_write: 0 });
    }

    #[test]
    fn openai_body_and_stream() {
        let u = from_body(Wire::OpenAi, br#"{"usage":{"prompt_tokens":12,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":4}}}"#);
        assert_eq!(u, Usage { input: 12, output: 7, cache_read: 4, cache_write: 0 });
        let mut s = StreamScanner::new(Wire::OpenAi);
        s.push(b"data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}],\"usage\":null}\r\n\r\n");
        s.push(b"data: {\"choices\":[],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":3}}\r\n\r\ndata: [DONE]\r\n\r\n");
        assert_eq!(s.finish(), Usage { input: 9, output: 3, cache_read: 0, cache_write: 0 });
        assert!(from_body(Wire::OpenAi, b"not json").is_empty());
    }
}
