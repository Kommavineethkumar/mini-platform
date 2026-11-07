use crate::model::wire::*;
use crate::model::*;
use crate::testutil::*;
use futures_util::StreamExt;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

// ---- recorded streams (trimmed from real provider output) ----

const ANTHROPIC_TEXT_AND_TOOL: &str = "\
event: message_start
data: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_01\",\"type\":\"message\",\"role\":\"assistant\",\"model\":\"claude-sonnet\",\"content\":[],\"stop_reason\":null,\"usage\":{\"input_tokens\":25,\"cache_read_input_tokens\":5,\"output_tokens\":1}}}

event: content_block_start
data: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}

event: ping
data: {\"type\":\"ping\"}

event: content_block_delta
data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Let me \"}}

event: content_block_delta
data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"check — héllo ✓\"}}

event: content_block_stop
data: {\"type\":\"content_block_stop\",\"index\":0}

event: content_block_start
data: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_01A\",\"name\":\"get_weather\",\"input\":{}}}

event: content_block_delta
data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"\"}}

event: content_block_delta
data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"city\\\": \\\"Che\"}}

event: content_block_delta
data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"nnai\\\", \\\"days\\\": 3}\"}}

event: content_block_stop
data: {\"type\":\"content_block_stop\",\"index\":1}

event: message_delta
data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"tool_use\",\"stop_sequence\":null},\"usage\":{\"output_tokens\":67}}

event: message_stop
data: {\"type\":\"message_stop\"}

";

const OPENAI_TEXT: &str = "\
data: {\"id\":\"c1\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"},\"finish_reason\":null}]}

data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hel\"},\"finish_reason\":null}]}

data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"lo!\"},\"finish_reason\":null}]}

data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}

data: {\"id\":\"c1\",\"choices\":[],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":2,\"total_tokens\":11}}

data: [DONE]

";

const OPENAI_TOOLS: &str = "\
data: {\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":null,\"tool_calls\":[{\"index\":0,\"id\":\"call_a\",\"type\":\"function\",\"function\":{\"name\":\"read_file\",\"arguments\":\"\"}}]},\"finish_reason\":null}]}

data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"{\\\"pa\"}}]},\"finish_reason\":null}]}

data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"th\\\":\\\"a.txt\\\"}\"}}]},\"finish_reason\":null}]}

data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":1,\"id\":\"call_b\",\"type\":\"function\",\"function\":{\"name\":\"list_dir\",\"arguments\":\"{}\"}}]},\"finish_reason\":null}]}

data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"tool_calls\"}]}

data: {\"choices\":[],\"usage\":{\"prompt_tokens\":40,\"completion_tokens\":18}}

data: [DONE]

";

const OLLAMA_TEXT: &str = "\
{\"model\":\"llama3.2\",\"created_at\":\"2025-01-01T00:00:00Z\",\"message\":{\"role\":\"assistant\",\"content\":\"Hi\"},\"done\":false}
{\"model\":\"llama3.2\",\"created_at\":\"2025-01-01T00:00:01Z\",\"message\":{\"role\":\"assistant\",\"content\":\" there\"},\"done\":false}
{\"model\":\"llama3.2\",\"created_at\":\"2025-01-01T00:00:02Z\",\"message\":{\"role\":\"assistant\",\"content\":\"\"},\"done\":true,\"done_reason\":\"stop\",\"total_duration\":123,\"prompt_eval_count\":11,\"eval_count\":4}
";

const OLLAMA_TOOL: &str = "\
{\"model\":\"llama3.2\",\"message\":{\"role\":\"assistant\",\"content\":\"\",\"tool_calls\":[{\"function\":{\"name\":\"get_time\",\"arguments\":{\"tz\":\"UTC\"}}}]},\"done\":false}
{\"model\":\"llama3.2\",\"message\":{\"role\":\"assistant\",\"content\":\"\"},\"done\":true,\"done_reason\":\"stop\",\"prompt_eval_count\":30,\"eval_count\":8}
";

/// Feed `stream` through a decoder in pieces of `step` bytes.
fn run_anthropic(stream: &str, step: usize) -> Vec<Value> {
    let (mut dec, mut p, mut out) = (
        SseDecoder::default(),
        AnthropicParser::default(),
        Vec::new(),
    );
    for piece in stream.as_bytes().chunks(step) {
        for e in dec.push(piece) {
            out.extend(p.feed(e.event.as_deref(), &e.data));
        }
    }
    for e in dec.finish() {
        out.extend(p.feed(e.event.as_deref(), &e.data));
    }
    out.extend(p.finish());
    out
}

fn run_openai(stream: &str, step: usize) -> Vec<Value> {
    let (mut dec, mut p, mut out) = (SseDecoder::default(), OpenAiParser::default(), Vec::new());
    for piece in stream.as_bytes().chunks(step) {
        for e in dec.push(piece) {
            out.extend(p.feed(&e.data));
        }
    }
    for e in dec.finish() {
        out.extend(p.feed(&e.data));
    }
    out.extend(p.finish());
    out
}

fn run_ollama(stream: &str, step: usize) -> Vec<Value> {
    let (mut dec, mut p, mut out) = (LineDecoder::default(), OllamaParser::default(), Vec::new());
    for piece in stream.as_bytes().chunks(step) {
        for l in dec.push(piece) {
            out.extend(p.feed(&l));
        }
    }
    for l in dec.finish() {
        out.extend(p.feed(&l));
    }
    out.extend(p.finish());
    out
}

#[test]
fn anthropic_stream() {
    let expected = vec![
        json!({"type": "text", "text": "Let me "}),
        json!({"type": "text", "text": "check — héllo ✓"}),
        json!({"type": "tool_use", "id": "toolu_01A", "name": "get_weather", "input": {"city": "Chennai", "days": 3}}),
        json!({"type": "done", "stopReason": "tool_use", "usage": {"inputTokens": 30, "outputTokens": 67}}),
    ];
    // any chunking of the bytes (including mid-UTF-8) gives the same result
    for step in [1, 2, 3, 7, 64, 100_000] {
        assert_eq!(
            run_anthropic(ANTHROPIC_TEXT_AND_TOOL, step),
            expected,
            "step {step}"
        );
    }
    // CRLF line endings
    assert_eq!(
        run_anthropic(&ANTHROPIC_TEXT_AND_TOOL.replace('\n', "\r\n"), 13),
        expected
    );
}

#[test]
fn anthropic_errors_and_truncation() {
    let err = "event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}\n\n";
    assert_eq!(
        run_anthropic(err, 5),
        vec![json!({"type": "error", "message": "Overloaded"})]
    );
    // connection dies mid-stream: exactly one terminal error chunk
    let cut = &ANTHROPIC_TEXT_AND_TOOL[..ANTHROPIC_TEXT_AND_TOOL
        .find("content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":1")
        .unwrap()];
    let out = run_anthropic(cut, 50);
    assert_eq!(out.last().unwrap()["type"], "error");
    assert_eq!(
        out.iter()
            .filter(|c| c["type"] == "error" || c["type"] == "done")
            .count(),
        1
    );
    // bad tool JSON is reported, not swallowed
    let bad = "data: {\"type\":\"content_block_start\",\"content_block\":{\"type\":\"tool_use\",\"id\":\"t\",\"name\":\"x\"}}\n\n\
               data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{oops\"}}\n\n\
               data: {\"type\":\"content_block_stop\"}\n\n";
    assert!(run_anthropic(bad, 9).iter().any(|c| c["type"] == "error"));
}

#[test]
fn openai_streams() {
    for step in [1, 4, 33, 100_000] {
        assert_eq!(
            run_openai(OPENAI_TEXT, step),
            vec![
                json!({"type": "text", "text": "Hel"}),
                json!({"type": "text", "text": "lo!"}),
                json!({"type": "done", "stopReason": "end_turn", "usage": {"inputTokens": 9, "outputTokens": 2}}),
            ],
            "step {step}"
        );
        assert_eq!(
            run_openai(OPENAI_TOOLS, step),
            vec![
                json!({"type": "tool_use", "id": "call_a", "name": "read_file", "input": {"path": "a.txt"}}),
                json!({"type": "tool_use", "id": "call_b", "name": "list_dir", "input": {}}),
                json!({"type": "done", "stopReason": "tool_use", "usage": {"inputTokens": 40, "outputTokens": 18}}),
            ],
            "step {step}"
        );
    }
    // error payloads, `length` stop, and a server that never sends [DONE]
    assert_eq!(
        run_openai(
            "data: {\"error\":{\"message\":\"Rate limit\",\"type\":\"x\"}}\n\n",
            6
        ),
        vec![json!({"type": "error", "message": "Rate limit"})]
    );
    let len = "data: {\"choices\":[{\"delta\":{\"content\":\"a\"},\"finish_reason\":null}]}\n\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"length\"}]}\n\n";
    let out = run_openai(len, 8);
    assert_eq!(out.last().unwrap()["stopReason"], "max_tokens");
    let cut = "data: {\"choices\":[{\"delta\":{\"content\":\"a\"},\"finish_reason\":null}]}\n\n";
    assert_eq!(run_openai(cut, 8).last().unwrap()["type"], "error");
}

#[test]
fn ollama_streams() {
    for step in [1, 9, 100_000] {
        assert_eq!(
            run_ollama(OLLAMA_TEXT, step),
            vec![
                json!({"type": "text", "text": "Hi"}),
                json!({"type": "text", "text": " there"}),
                json!({"type": "done", "stopReason": "end_turn", "usage": {"inputTokens": 11, "outputTokens": 4}}),
            ]
        );
        assert_eq!(
            run_ollama(OLLAMA_TOOL, step),
            vec![
                json!({"type": "tool_use", "id": "call_0", "name": "get_time", "input": {"tz": "UTC"}}),
                json!({"type": "done", "stopReason": "tool_use", "usage": {"inputTokens": 30, "outputTokens": 8}}),
            ]
        );
    }
    assert_eq!(
        run_ollama("{\"error\":\"model 'x' not found\"}\n", 5),
        vec![json!({"type": "error", "message": "model 'x' not found"})]
    );
    assert_eq!(
        run_ollama("{\"message\":{\"content\":\"a\"},\"done\":false}\n", 5)
            .last()
            .unwrap()["type"],
        "error"
    );
}

#[test]
fn sse_decoder_details() {
    let mut d = SseDecoder::default();
    let ev = d.push(b": comment\nid: 7\nevent: x\ndata: one\ndata: two\n\ndata:no-space\n\n");
    assert_eq!(
        ev,
        vec![
            SseEvent {
                event: Some("x".into()),
                data: "one\ntwo".into()
            },
            SseEvent {
                event: None,
                data: "no-space".into()
            }
        ]
    );
    let mut d = SseDecoder::default();
    assert!(d.push(b"data: part").is_empty());
    assert_eq!(
        d.finish(),
        vec![SseEvent {
            event: None,
            data: "part".into()
        }]
    );
}

#[test]
fn provider_error_messages() {
    assert_eq!(error_message("{\"type\":\"error\",\"error\":{\"type\":\"authentication_error\",\"message\":\"invalid x-api-key\"}}"), "invalid x-api-key");
    assert_eq!(
        error_message(
            "{\"error\":{\"message\":\"Incorrect API key provided\",\"code\":\"invalid_api_key\"}}"
        ),
        "Incorrect API key provided"
    );
    assert_eq!(
        error_message("{\"error\":\"model not found\"}"),
        "model not found"
    );
    assert_eq!(
        error_message("upstream gateway timeout"),
        "upstream gateway timeout"
    );
    assert!(!error_message("").is_empty());
}

// ---- request building ----

fn convo() -> Value {
    json!({
        "system": "Be brief.",
        "maxTokens": 256, "temperature": 0.2,
        "tools": [{"name": "get_weather", "description": "Weather", "inputSchema": {"type": "object", "properties": {"city": {"type": "string"}}}}],
        "messages": [
            {"role": "user", "content": "Weather in Chennai?"},
            {"role": "assistant", "content": [
                {"type": "text", "text": "Checking."},
                {"type": "tool_use", "id": "toolu_1", "name": "get_weather", "input": {"city": "Chennai"}}
            ]},
            {"role": "user", "content": [
                {"type": "tool_result", "toolUseId": "toolu_1", "content": "31C, humid"},
                {"type": "text", "text": "Thanks, and tomorrow?"}
            ]}
        ]
    })
}

#[test]
fn request_bodies() {
    let req = Request::parse(&convo()).unwrap();
    let a = anthropic_body(&req, "claude-x");
    assert_eq!(
        (
            a["model"].clone(),
            a["system"].clone(),
            a["max_tokens"].clone(),
            a["stream"].clone()
        ),
        (
            json!("claude-x"),
            json!("Be brief."),
            json!(256),
            json!(true)
        )
    );
    assert_eq!(a["tools"][0]["input_schema"]["type"], "object");
    assert_eq!(
        a["messages"][1]["content"][1],
        json!({"type": "tool_use", "id": "toolu_1", "name": "get_weather", "input": {"city": "Chennai"}})
    );
    assert_eq!(
        a["messages"][2]["content"][0],
        json!({"type": "tool_result", "tool_use_id": "toolu_1", "content": "31C, humid"})
    );
    assert_eq!(
        a["messages"][0]["content"][0],
        json!({"type": "text", "text": "Weather in Chennai?"})
    );
    assert_eq!(
        anthropic_body(
            &Request::parse(&json!({"messages": [{"role": "user", "content": "x"}]})).unwrap(),
            "m"
        )["max_tokens"],
        4096
    );

    let o = openai_body(&req, "gpt-x", true);
    assert_eq!(
        o["messages"][0],
        json!({"role": "system", "content": "Be brief."})
    );
    assert_eq!(
        o["messages"][2]["tool_calls"][0]["function"],
        json!({"name": "get_weather", "arguments": "{\"city\":\"Chennai\"}"})
    );
    assert_eq!(
        o["messages"][3],
        json!({"role": "tool", "tool_call_id": "toolu_1", "content": "31C, humid"})
    );
    assert_eq!(
        o["messages"][4],
        json!({"role": "user", "content": "Thanks, and tomorrow?"})
    );
    assert_eq!(o["tools"][0]["function"]["parameters"]["type"], "object");
    assert_eq!(o["max_completion_tokens"], 256);
    assert!(o.get("max_tokens").is_none());
    assert_eq!(openai_body(&req, "m", false)["max_tokens"], 256);
    assert_eq!(o["stream_options"]["include_usage"], true);

    let l = ollama_body(&req, "llama3.2");
    assert_eq!(
        l["messages"][2]["tool_calls"][0]["function"]["arguments"],
        json!({"city": "Chennai"})
    );
    assert_eq!(
        l["messages"][3],
        json!({"role": "tool", "content": "31C, humid", "tool_name": "get_weather"})
    );
    assert_eq!(
        l["options"],
        json!({"temperature": 0.2, "num_predict": 256})
    );
    assert_eq!(l["stream"], true);

    // system messages in the list are hoisted
    let r = Request::parse(&json!({"messages": [{"role": "system", "content": "S1"}, {"role": "user", "content": "hi"}]})).unwrap();
    assert_eq!(anthropic_body(&r, "m")["system"], "S1");
    assert_eq!(
        anthropic_body(&r, "m")["messages"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    for bad in [
        json!({}),
        json!({"messages": []}),
        json!({"messages": [{"role": "robot", "content": "x"}]}),
        json!({"messages": [{"role": "user", "content": [{"type": "image"}]}]}),
    ] {
        assert_eq!(
            Request::parse(&bad).unwrap_err().code,
            ErrorCode::InvalidInput,
            "{bad}"
        );
    }
}

#[test]
fn provider_and_model_selection() {
    let providers = parse_providers(Some(json!([
        {"id": "a", "kind": "anthropic", "apiKeyItem": "vit_1", "models": ["claude-1", "claude-2"]},
        {"id": "local", "kind": "ollama", "models": ["llama3"], "default": true},
        {"id": "oa", "kind": "openai", "models": ["gpt-1"]},
    ])))
    .unwrap();
    let pick = |args: Value, routing: Option<Value>| {
        let (p, m) = select(
            &providers,
            routing.as_ref(),
            &Request::parse(&{
                let mut a = args;
                a["messages"] = json!([{"role": "user", "content": "x"}]);
                a
            })
            .unwrap(),
        )
        .unwrap();
        format!("{}/{}", p.id, m)
    };
    assert_eq!(pick(json!({}), None), "local/llama3"); // default flag
    assert_eq!(pick(json!({"provider": "a"}), None), "a/claude-1"); // first model
    assert_eq!(
        pick(json!({"provider": "a", "model": "claude-2"}), None),
        "a/claude-2"
    );
    assert_eq!(pick(json!({"model": "gpt-1"}), None), "oa/gpt-1"); // provider found by model
    assert_eq!(
        pick(json!({}), Some(json!({"default": "a/claude-2"}))),
        "a/claude-2"
    );
    assert_eq!(
        pick(
            json!({"task": "code"}),
            Some(json!({"code": {"provider": "oa", "model": "gpt-1"}, "default": "a/claude-1"}))
        ),
        "oa/gpt-1"
    );
    assert_eq!(
        pick(
            json!({"task": "chat"}),
            Some(json!({"code": "oa/gpt-1", "default": "a/claude-1"}))
        ),
        "a/claude-1"
    );
    assert_eq!(
        pick(
            json!({"provider": "oa"}),
            Some(json!({"default": "a/claude-1"}))
        ),
        "oa/gpt-1"
    ); // explicit beats routing

    let req = Request::parse(
        &json!({"provider": "nope", "messages": [{"role": "user", "content": "x"}]}),
    )
    .unwrap();
    assert_eq!(
        select(&providers, None, &req).unwrap_err().code,
        ErrorCode::NotFound
    );
    assert_eq!(
        select(&[], None, &req).unwrap_err().code,
        ErrorCode::NotFound
    );
    assert!(parse_providers(Some(json!([{"id": "x", "kind": "mystery"}]))).is_err());
}

// ---- end to end against a local mock server ----

fn mock(
    status: &str,
    content_type: &'static str,
    body: String,
    delay_chunks: bool,
) -> (u16, Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let seen2 = seen.clone();
    let status = status.to_string();
    std::thread::spawn(move || {
        if let Ok((mut s, _)) = l.accept() {
            let mut buf = Vec::new();
            let mut tmp = [0u8; 8192];
            loop {
                let n = s.read(&mut tmp).unwrap_or(0);
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&buf[..end]).to_ascii_lowercase();
                    let cl = head
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length:"))
                        .and_then(|v| v.trim().parse::<usize>().ok())
                        .unwrap_or(0);
                    if buf.len() >= end + 4 + cl {
                        break;
                    }
                }
            }
            seen2
                .lock()
                .unwrap()
                .push(String::from_utf8_lossy(&buf).into_owned());
            let _ = s.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nConnection: close\r\n\r\n").as_bytes());
            if delay_chunks {
                for piece in body.as_bytes().chunks(37) {
                    let _ = s.write_all(piece);
                    let _ = s.flush();
                    std::thread::sleep(std::time::Duration::from_millis(1));
                }
            } else {
                let _ = s.write_all(body.as_bytes());
            }
        }
    });
    (port, seen)
}

fn env_with(providers: Value) -> Arc<FakeEnv> {
    let env = FakeEnv::temp();
    env.kv_set("core:models", "providers", &providers).unwrap();
    env.secrets
        .lock()
        .unwrap()
        .insert(("vit_key".into(), "key".into()), "sk-test-123".into());
    env
}

async fn complete(env: &Arc<FakeEnv>, args: Value) -> MiniResult<Vec<Value>> {
    match call_raw(
        env,
        &ModelCap,
        Some("dev.agent"),
        "w",
        "complete",
        args,
        json!({}),
    )
    .await?
    {
        CapOutput::Stream(s) => Ok(s.collect().await),
        CapOutput::Json(v) => panic!("expected a stream, got {v}"),
    }
}

#[tokio::test]
async fn complete_streams_from_anthropic_compatible_server() {
    let (port, seen) = mock(
        "200 OK",
        "text/event-stream",
        ANTHROPIC_TEXT_AND_TOOL.to_string(),
        true,
    );
    let env = env_with(
        json!([{"id": "claude", "kind": "anthropic", "baseUrl": format!("http://127.0.0.1:{port}"), "apiKeyItem": "vit_key", "models": ["claude-test"]}]),
    );
    let chunks = complete(
        &env,
        json!({"messages": [{"role": "user", "content": "hi"}], "system": "sys", "maxTokens": 100}),
    )
    .await
    .unwrap();
    assert_eq!(chunks.len(), 4);
    assert_eq!(chunks[2]["input"], json!({"city": "Chennai", "days": 3}));
    assert_eq!(chunks[3]["stopReason"], "tool_use");

    let req = seen.lock().unwrap()[0].clone();
    let lower = req.to_ascii_lowercase();
    assert!(req.starts_with("POST /v1/messages "), "{req}");
    assert!(
        lower.contains("x-api-key: sk-test-123") && lower.contains("anthropic-version: 2023-06-01"),
        "{req}"
    );
    let body: Value = serde_json::from_str(&req[req.find("\r\n\r\n").unwrap() + 4..]).unwrap();
    assert_eq!(
        (
            body["model"].clone(),
            body["stream"].clone(),
            body["system"].clone(),
            body["max_tokens"].clone()
        ),
        (json!("claude-test"), json!(true), json!("sys"), json!(100))
    );

    // the key never shows up in anything we return
    assert!(!serde_json::to_string(&chunks)
        .unwrap()
        .contains("sk-test-123"));
}

#[tokio::test]
async fn complete_non_streaming_and_other_wire_formats() {
    // ollama NDJSON, collected into one JSON result
    let (port, seen) = mock(
        "200 OK",
        "application/x-ndjson",
        OLLAMA_TEXT.to_string(),
        true,
    );
    let env = env_with(
        json!([{"id": "local", "kind": "ollama", "baseUrl": format!("http://127.0.0.1:{port}/"), "models": ["llama3.2"]}]),
    );
    let out = call_cap(
        &env,
        &ModelCap,
        Some("dev.agent"),
        "w",
        "complete",
        json!({"messages": [{"role": "user", "content": "hi"}], "stream": false}),
        json!({}),
    )
    .await
    .unwrap();
    assert_eq!(out["text"], "Hi there");
    assert_eq!(out["stopReason"], "end_turn");
    assert_eq!(out["usage"], json!({"inputTokens": 11, "outputTokens": 4}));
    assert!(seen.lock().unwrap()[0].starts_with("POST /api/chat "));

    // openai-compatible with a key
    let (port, seen) = mock(
        "200 OK",
        "text/event-stream",
        OPENAI_TOOLS.to_string(),
        false,
    );
    let env = env_with(
        json!([{"id": "lm", "kind": "openai_compatible", "baseUrl": format!("http://127.0.0.1:{port}/v1"), "apiKeyItem": "vit_key", "models": ["m"]}]),
    );
    let out = call_cap(
        &env,
        &ModelCap,
        Some("dev.agent"),
        "w",
        "complete",
        json!({"messages": [{"role": "user", "content": "hi"}], "stream": false, "maxTokens": 5}),
        json!({}),
    )
    .await
    .unwrap();
    assert_eq!(out["toolUses"].as_array().unwrap().len(), 2);
    assert_eq!(out["stopReason"], "tool_use");
    let req = seen.lock().unwrap()[0].clone();
    assert!(req.starts_with("POST /v1/chat/completions "), "{req}");
    assert!(req
        .to_ascii_lowercase()
        .contains("authorization: bearer sk-test-123"));
    assert!(req.contains("\"max_tokens\":5"));
}

#[tokio::test]
async fn http_errors_map_to_upstream_error() {
    let (port, _) = mock("401 Unauthorized", "application/json", "{\"type\":\"error\",\"error\":{\"type\":\"authentication_error\",\"message\":\"invalid x-api-key\"}}".into(), false);
    let env = env_with(
        json!([{"id": "claude", "kind": "anthropic", "baseUrl": format!("http://127.0.0.1:{port}"), "apiKeyItem": "vit_key", "models": ["m"]}]),
    );
    let e = complete(
        &env,
        json!({"messages": [{"role": "user", "content": "hi"}]}),
    )
    .await
    .expect_err("error");
    assert_eq!(e.code, ErrorCode::UpstreamError);
    assert_eq!(e.message, "invalid x-api-key");
    assert_eq!(e.detail.as_ref().unwrap()["status"], 401);

    // server not listening
    let port = {
        TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    };
    let env = env_with(
        json!([{"id": "local", "kind": "ollama", "baseUrl": format!("http://127.0.0.1:{port}"), "models": ["m"]}]),
    );
    let e = complete(
        &env,
        json!({"messages": [{"role": "user", "content": "hi"}]}),
    )
    .await
    .expect_err("error");
    assert_eq!(e.code, ErrorCode::UpstreamError);
    assert!(e.message.contains("local"), "{}", e.message);

    // configuration problems are explained before any network call
    let env = FakeEnv::temp();
    let e = complete(
        &env,
        json!({"messages": [{"role": "user", "content": "hi"}]}),
    )
    .await
    .expect_err("error");
    assert_eq!(e.code, ErrorCode::NotFound);
    let env = env_with(json!([{"id": "claude", "kind": "anthropic", "models": ["m"]}]));
    let e = complete(
        &env,
        json!({"messages": [{"role": "user", "content": "hi"}]}),
    )
    .await
    .expect_err("error");
    assert_eq!(e.code, ErrorCode::InvalidInput);
    assert!(e.message.contains("API key"));
}

#[tokio::test]
async fn models_lists_configured_models() {
    let env = env_with(json!([
        {"id": "claude", "kind": "anthropic", "apiKeyItem": "vit_key", "models": ["c1", "c2"]},
        {"id": "local", "kind": "ollama", "models": ["llama3"], "default": true}
    ]));
    let r = call_cap(
        &env,
        &ModelCap,
        Some("dev.agent"),
        "w",
        "models",
        json!({}),
        json!({}),
    )
    .await
    .unwrap();
    let ms = r["models"].as_array().unwrap();
    assert_eq!(ms.len(), 3);
    assert_eq!(
        ms[0],
        json!({"provider": "claude", "kind": "anthropic", "id": "c1", "default": false})
    );
    assert_eq!(ms[2]["default"], true);
    assert!(!r.to_string().contains("vit_key"));
}

// ---- model/transcribe ----

mod transcribe {
    use super::*;
    use crate::model::transcribe::{is_speech_model, plan_for, select_transcriber, TranscribeRequest, MAX_AUDIO_BYTES};
    use base64::Engine;

    fn b64(bytes: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    async fn transcribe(env: &Arc<FakeEnv>, args: Value) -> MiniResult<Value> {
        call_cap(env, &ModelCap, Some("dev.mini.voice"), "w", "transcribe", args, json!({})).await
    }

    fn clip() -> Value {
        json!({"audio": b64(b"RIFF-fake-audio-bytes"), "mime": "audio/webm;codecs=opus", "language": "en-IN"})
    }

    #[tokio::test]
    async fn posts_multipart_to_an_openai_compatible_server() {
        let (port, seen) = mock("200 OK", "application/json", "{\"text\":\" Open the parity inventory. \"}".into(), false);
        let env = env_with(
            json!([{"id": "oa", "kind": "openai_compatible", "baseUrl": format!("http://127.0.0.1:{port}/v1/"), "apiKeyItem": "vit_key", "models": ["llama", "whisper-large-v3"]}]),
        );
        let out = transcribe(&env, clip()).await.unwrap();
        assert_eq!(out, json!({"text": "Open the parity inventory."}));

        let req = seen.lock().unwrap()[0].clone();
        let lower = req.to_ascii_lowercase();
        assert!(req.starts_with("POST /v1/audio/transcriptions "), "{req}");
        assert!(lower.contains("authorization: bearer sk-test-123"), "{req}");
        assert!(lower.contains("content-type: multipart/form-data; boundary="), "{req}");
        let body = &req[req.find("\r\n\r\n").unwrap() + 4..];
        assert!(body.contains("name=\"model\"\r\n\r\nwhisper-large-v3\r\n"), "{body}");
        assert!(body.contains("name=\"language\"\r\n\r\nen\r\n"), "{body}");
        assert!(body.contains("name=\"response_format\"\r\n\r\njson\r\n"), "{body}");
        assert!(body.contains("name=\"file\"; filename=\"audio.webm\"\r\nContent-Type: audio/webm\r\n\r\nRIFF-fake-audio-bytes\r\n"), "{body}");
        assert!(body.trim_end().ends_with("--"), "{body}");
        // the key is never part of what comes back
        assert!(!out.to_string().contains("sk-test-123"));
    }

    #[tokio::test]
    async fn local_whisper_server_without_a_key() {
        let (port, seen) = mock("200 OK", "application/json", "{\"text\":\"hello\"}".into(), true);
        let env = env_with(
            json!([{"id": "whisper", "kind": "openai_compatible", "baseUrl": format!("http://127.0.0.1:{port}/v1"), "models": ["Systran/faster-whisper-small"]}]),
        );
        let out = transcribe(&env, json!({"audio": b64(b"x"), "mime": "audio/wav"})).await.unwrap();
        assert_eq!(out["text"], "hello");
        let req = seen.lock().unwrap()[0].clone();
        assert!(!req.to_ascii_lowercase().contains("authorization:"), "{req}");
        assert!(req.contains("\r\n\r\nSystran/faster-whisper-small\r\n") || req.contains("Systran/faster-whisper-small"), "{req}");
        assert!(req.contains("filename=\"audio.wav\""));
        assert!(!req.contains("name=\"language\""), "no language means auto-detect");
    }

    #[tokio::test]
    async fn plain_text_answers_and_http_errors() {
        let (port, _) = mock("200 OK", "text/plain", "just words\n".into(), false);
        let env = env_with(json!([{"id": "w", "kind": "openai_compatible", "baseUrl": format!("http://127.0.0.1:{port}/v1"), "models": ["whisper-1"]}]));
        assert_eq!(transcribe(&env, clip()).await.unwrap()["text"], "just words");

        let (port, _) = mock("401 Unauthorized", "application/json", "{\"error\":{\"message\":\"Incorrect API key provided\"}}".into(), false);
        let env = env_with(json!([{"id": "oa", "kind": "openai", "baseUrl": format!("http://127.0.0.1:{port}/v1"), "apiKeyItem": "vit_key", "models": []}]));
        let e = transcribe(&env, clip()).await.expect_err("401");
        assert_eq!(e.code, ErrorCode::UpstreamError);
        assert_eq!(e.message, "Incorrect API key provided");
        assert_eq!(e.detail.as_ref().unwrap()["status"], 401);

        let (port, _) = mock("200 OK", "application/json", "{\"nope\":1}".into(), false);
        let env = env_with(json!([{"id": "w", "kind": "openai_compatible", "baseUrl": format!("http://127.0.0.1:{port}/v1"), "models": ["whisper-1"]}]));
        assert_eq!(transcribe(&env, clip()).await.expect_err("no text").code, ErrorCode::UpstreamError);

        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let env = env_with(json!([{"id": "w", "kind": "openai_compatible", "baseUrl": format!("http://127.0.0.1:{port}/v1"), "models": ["whisper-1"]}]));
        let e = transcribe(&env, clip()).await.expect_err("closed port");
        assert_eq!(e.code, ErrorCode::UpstreamError);
        assert!(e.message.contains('w'), "{}", e.message);
    }

    #[test]
    fn size_limit_is_25_mb() {
        let ok = vec![0u8; MAX_AUDIO_BYTES];
        let r = TranscribeRequest::parse(&json!({"audio": b64(&ok), "mime": "audio/wav"})).unwrap();
        assert_eq!(r.audio.len(), MAX_AUDIO_BYTES);

        let big = vec![0u8; MAX_AUDIO_BYTES + 1];
        let e = TranscribeRequest::parse(&json!({"audio": b64(&big), "mime": "audio/wav"})).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput);
        assert!(e.message.contains("25 MB"));
        assert_eq!(e.detail.as_ref().unwrap()["maxBytes"], MAX_AUDIO_BYTES);

        // far too long to even decode: refused from the length alone
        let huge = "A".repeat(MAX_AUDIO_BYTES / 3 * 4 + 100);
        assert_eq!(TranscribeRequest::parse(&json!({"audio": huge, "mime": "audio/wav"})).unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn arguments_are_validated() {
        let bad = |v: Value| TranscribeRequest::parse(&v).unwrap_err();
        assert_eq!(bad(json!({"mime": "audio/wav"})).code, ErrorCode::InvalidInput); // no audio
        assert_eq!(bad(json!({"audio": b64(b"x")})).code, ErrorCode::InvalidInput); // no mime
        assert!(bad(json!({"audio": "!!!not base64", "mime": "audio/wav"})).message.contains("base64"));
        assert!(bad(json!({"audio": "", "mime": "audio/wav"})).message.contains("empty"));
        assert!(bad(json!({"audio": b64(b"x"), "mime": "text/html"})).message.contains("audio type"));
        assert!(bad(json!({"audio": b64(b"x"), "mime": "audio/wav\r\nX: y"})).message.contains("audio type"));
        assert!(bad(json!({"audio": b64(b"x"), "mime": "audio/wav", "language": "english!"})).message.contains("language"));

        let r = TranscribeRequest::parse(&json!({"audio": b64(b"x"), "mime": "Audio/MP4; codecs=mp4a.40.2", "language": "pt_BR"})).unwrap();
        assert_eq!((r.mime.as_str(), r.language.as_deref()), ("audio/mp4", Some("pt")));
        let r = TranscribeRequest::parse(&json!({"audio": b64(b"x"), "mime": "audio/ogg", "language": "auto"})).unwrap();
        assert_eq!(r.language, None);
    }

    #[test]
    fn provider_selection() {
        let providers = parse_providers(Some(json!([
            {"id": "claude", "kind": "anthropic", "apiKeyItem": "k", "models": ["c1"]},
            {"id": "local", "kind": "ollama", "models": ["llama3"], "default": true},
            {"id": "lm", "kind": "openai_compatible", "baseUrl": "http://127.0.0.1:1/v1", "models": ["qwen"]},
            {"id": "oa", "kind": "openai", "apiKeyItem": "k", "models": ["gpt-1"]},
            {"id": "wh", "kind": "openai_compatible", "baseUrl": "http://127.0.0.1:2/v1", "models": ["whisper-small"]},
        ])))
        .unwrap();
        let req = |provider: Option<&str>, model: Option<&str>| TranscribeRequest {
            audio: vec![1],
            mime: "audio/webm".into(),
            language: None,
            provider: provider.map(Into::into),
            model: model.map(Into::into),
        };
        let pick = |routing: Option<Value>, r: TranscribeRequest| {
            select_transcriber(&providers, routing.as_ref(), &r).map(|(p, m)| format!("{}/{}", p.id, m))
        };
        // automatic: the first provider that can transcribe (chat-only servers and Ollama are skipped)
        assert_eq!(pick(None, req(None, None)).unwrap(), "oa/whisper-1");
        // routing task, plain or with a provider
        assert_eq!(pick(Some(json!({"transcribe": "wh/whisper-small"})), req(None, None)).unwrap(), "wh/whisper-small");
        assert_eq!(pick(Some(json!({"transcribe": {"provider": "wh", "model": "w2"}})), req(None, None)).unwrap(), "wh/w2");
        // explicit choice wins over routing; a chat-only compatible server can be named on purpose
        assert_eq!(pick(Some(json!({"transcribe": "wh/whisper-small"})), req(Some("lm"), None)).unwrap(), "lm/qwen");
        assert_eq!(pick(None, req(Some("oa"), Some("gpt-4o-transcribe"))).unwrap(), "oa/gpt-4o-transcribe");
        // errors
        assert_eq!(pick(None, req(Some("local"), None)).unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(pick(None, req(Some("nope"), None)).unwrap_err().code, ErrorCode::NotFound);

        let only_chat = parse_providers(Some(json!([
            {"id": "claude", "kind": "anthropic", "apiKeyItem": "k", "models": ["c1"]},
            {"id": "lm", "kind": "openai_compatible", "baseUrl": "http://127.0.0.1:1/v1", "models": ["qwen"]},
        ])))
        .unwrap();
        let e = select_transcriber(&only_chat, None, &req(None, None)).unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound);
        assert!(e.message.contains("voice model"), "{}", e.message);
        assert_eq!(select_transcriber(&[], None, &req(None, None)).unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn plan_urls_keys_and_boundary() {
        let env = FakeEnv::temp();
        env.secrets.lock().unwrap().insert(("vit_key".into(), "key".into()), "sk-test-123".into());
        let providers = parse_providers(Some(json!([
            {"id": "oa", "kind": "openai", "apiKeyItem": "vit_key", "models": []},
            {"id": "nokey", "kind": "openai", "models": []},
            {"id": "nourl", "kind": "openai_compatible", "models": ["whisper-1"]},
        ])))
        .unwrap();
        let r = TranscribeRequest::parse(&clip()).unwrap();
        let plan = plan_for(&providers[0], "whisper-1", &r, env.as_ref()).unwrap();
        assert_eq!(plan.url, "https://api.openai.com/v1/audio/transcriptions");
        assert_eq!(plan.authorization.as_deref(), Some("Bearer sk-test-123"));
        let boundary = plan.content_type.split("boundary=").nth(1).unwrap().to_string();
        assert!(String::from_utf8_lossy(&plan.body).contains(&format!("--{boundary}--")));
        assert_eq!(plan_for(&providers[1], "m", &r, env.as_ref()).err().unwrap().code, ErrorCode::InvalidInput); // no key
        assert_eq!(plan_for(&providers[2], "m", &r, env.as_ref()).err().unwrap().code, ErrorCode::InvalidInput); // no baseUrl
    }

    #[test]
    fn transcribe_is_an_external_side_effect() {
        assert!(ModelCap.ops().contains(&"transcribe"));
        assert_eq!(ModelCap.op_side_effect("transcribe"), SideEffect::External);
        assert_eq!(ModelCap.op_side_effect("complete"), SideEffect::External);
        assert_eq!(ModelCap.op_side_effect("models"), SideEffect::None);
        assert!(is_speech_model("Systran/faster-whisper-small") && is_speech_model("gpt-4o-transcribe") && !is_speech_model("llama3"));
    }
}
