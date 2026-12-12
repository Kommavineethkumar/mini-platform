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

/// Which counters were actually reported and whether they describe the complete reply.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct UsageEvidence {
    pub counts: Usage,
    pub input_reported: bool,
    pub output_reported: bool,
    pub complete: bool,
}

fn decode_usage(wire: Wire, u: &Value) -> UsageEvidence {
    let (counts, input, output) = match wire {
        Wire::Anthropic => (anthropic(u), "input_tokens", "output_tokens"),
        Wire::OpenAi => (openai(u), "prompt_tokens", "completion_tokens"),
    };
    let input_reported = u.get(input).and_then(Value::as_u64).is_some();
    let output_reported = u.get(output).and_then(Value::as_u64).is_some();
    UsageEvidence { counts, input_reported, output_reported, complete: input_reported && output_reported }
}

/// Usage in a complete JSON response body. Numeric zero differs from an absent counter.
pub fn from_body(wire: Wire, body: &[u8]) -> UsageEvidence {
    let Ok(v) = serde_json::from_slice::<Value>(body) else { return UsageEvidence::default(); };
    v.get("usage").or_else(|| if wire == Wire::Anthropic { v.pointer("/message/usage") } else { None })
        .map(|u| decode_usage(wire, u)).unwrap_or_default()
}

/// Reads usage out of an SSE stream as it passes by, without keeping the stream.
pub struct StreamScanner {
    wire: Wire,
    line: Vec<u8>,
    evidence: UsageEvidence,
    stopped: bool,
    openai_complete_sample: bool,
}

impl StreamScanner {
    pub fn new(wire: Wire) -> Self {
        StreamScanner { wire, line: Vec::new(), evidence: UsageEvidence::default(), stopped: false, openai_complete_sample: false }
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
        if data == b"[DONE]" && self.wire == Wire::OpenAi {
            self.evidence.complete |= self.openai_complete_sample;
            self.stopped = true;
            return;
        }
        if data.is_empty() { return; }
        let Ok(v) = serde_json::from_slice::<Value>(data) else { return; };
        match self.wire {
            Wire::OpenAi if !self.stopped => {
                if let Some(u) = v.get("usage").filter(|u| u.is_object()) {
                    let mut seen = decode_usage(self.wire, u);
                    let final_object = v.get("choices").and_then(Value::as_array).is_some_and(Vec::is_empty);
                    if seen.complete {
                        // An empty-choice final usage object stands on its own, even without [DONE].
                        // Compatible providers may put totals in a content frame; wait for [DONE] in that case.
                        self.openai_complete_sample = true;
                        seen.complete = final_object;
                        self.stopped = seen.complete;
                        self.evidence = seen;
                    } else {
                        self.openai_complete_sample = false;
                        self.evidence.counts.merge(seen.counts);
                        self.evidence.input_reported |= seen.input_reported;
                        self.evidence.output_reported = final_object && seen.output_reported;
                        self.stopped = final_object;
                    }
                }
            }
            Wire::Anthropic if !self.stopped => match v.get("type").and_then(Value::as_str) {
                Some("message_start") => {
                    if let Some(u) = v.pointer("/message/usage") {
                        let seen = decode_usage(self.wire, u);
                        self.evidence.counts.merge(seen.counts);
                        self.evidence.input_reported |= seen.input_reported;
                    }
                }
                Some("message_delta") => {
                    let seen = v.get("usage").map(|u| decode_usage(self.wire, u)).unwrap_or_default();
                    self.evidence.counts.merge(seen.counts);
                    self.evidence.input_reported |= seen.input_reported;
                    self.evidence.output_reported = seen.output_reported;
                }
                Some("message_stop") => {
                    self.stopped = true;
                    self.evidence.complete = self.evidence.input_reported && self.evidence.output_reported;
                }
                _ => {}
            },
            _ => {}
        }
    }

    /// Preserve reported counters even when a stream ends before usage is complete.
    pub fn finish(mut self) -> UsageEvidence {
        self.finish_line();
        if !self.evidence.complete && !self.stopped {
            self.evidence.output_reported = false;
        }
        self.evidence
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anthropic_body_and_stream() {
        let body = br#"{"id":"m","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":20}}"#;
        let u = from_body(Wire::Anthropic, body);
        assert!(u.complete);
        assert_eq!(u.counts, Usage { input: 130, output: 5, cache_read: 100, cache_write: 20 });
        let mut s = StreamScanner::new(Wire::Anthropic);
        // split mid-line on purpose
        s.push(b"event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":25,\"output_tokens\":1}}}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"text\":\"hi\"}}\n\nevent: message_delta\nda");
        s.push(b"ta: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":42}}\n\ndata: {\"type\":\"message_stop\"}\n\n");
        let u = s.finish();
        assert!(u.complete);
        assert_eq!(u.counts, Usage { input: 25, output: 42, cache_read: 0, cache_write: 0 });
    }

    #[test]
    fn openai_body_and_stream() {
        let u = from_body(Wire::OpenAi, br#"{"usage":{"prompt_tokens":12,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":4}}}"#);
        assert!(u.complete);
        assert_eq!(u.counts, Usage { input: 12, output: 7, cache_read: 4, cache_write: 0 });
        let mut s = StreamScanner::new(Wire::OpenAi);
        s.push(b"data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}],\"usage\":null}\r\n\r\n");
        s.push(b"data: {\"choices\":[],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":3}}\r\n\r\ndata: [DONE]\r\n\r\n");
        let u = s.finish();
        assert!(u.complete);
        assert_eq!(u.counts, Usage { input: 9, output: 3, cache_read: 0, cache_write: 0 });
        assert_eq!(from_body(Wire::OpenAi, b"not json"), UsageEvidence::default());
    }

    #[test]
    fn explicit_zero_differs_from_partial_and_missing_stream_counts() {
        let mut s = StreamScanner::new(Wire::Anthropic);
        s.push(b"data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":5,\"output_tokens\":0}}}\n\n");
        s.push(b"data: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":2}}\n\n");
        let u = s.finish(); // no message_stop
        assert_eq!((u.counts.input, u.counts.output), (5, 2));
        assert!(u.input_reported && !u.output_reported && !u.complete);
        let mut s = StreamScanner::new(Wire::Anthropic);
        s.push(b"data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":5}}}\n\n");
        s.push(b"data: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":0}}\n\ndata: {\"type\":\"message_stop\"}\n\n");
        let u = s.finish();
        assert!(u.complete);
        assert_eq!((u.counts.input, u.counts.output), (5, 0));
        let mut s = StreamScanner::new(Wire::OpenAi);
        s.push(b"data: {\"choices\":[{}],\"usage\":{\"prompt_tokens\":99,\"completion_tokens\":3}}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":0,\"completion_tokens\":0}}\n\n");
        let u = s.finish(); // no [DONE], but the entire usage object arrived
        assert!(u.complete);
        assert_eq!(u.counts, Usage::default());
        let zero = from_body(Wire::OpenAi, br#"{"usage":{"prompt_tokens":0,"completion_tokens":0}}"#);
        assert!(zero.complete);
        assert_eq!(zero.counts, Usage::default());
    }

}
