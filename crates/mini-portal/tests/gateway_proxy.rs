//! The org model gateway's upstream proxy: `POST /orgs/{org}/gateway/v1/messages` (Anthropic) and
//! `…/v1/chat/completions` (OpenAI), streaming and not, against a mock upstream on a local port. Checks the stored key is injected
//! (and never leaked), refusals happen before anything is sent upstream, and tokens are booked in the usage ledger.

mod common;
use common::*;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const ANTHROPIC_KEY: &str = "sk-ant-api03-upstream-SECRET-1111";
const OPENAI_KEY: &str = "sk-openai-upstream-SECRET-2222";

// ---------------------------------------------------------------- a mock provider

#[derive(Clone, Debug)]
struct Seen {
    path: String,
    /// `name: value` lines, lowercased.
    headers: String,
    body: Value,
}

struct Reply {
    status: u16,
    content_type: &'static str,
    body: String,
    extra: Vec<(&'static str, &'static str)>,
    /// Write the body in small pieces with pauses (a stream).
    slow: bool,
}

fn json_reply(body: Value) -> Reply {
    Reply { status: 200, content_type: "application/json", body: body.to_string(), extra: vec![], slow: false }
}

fn sse_reply(body: &str) -> Reply {
    Reply { status: 200, content_type: "text/event-stream", body: body.to_string(), extra: vec![], slow: true }
}

struct Upstream {
    base: String,
    seen: Arc<Mutex<Vec<Seen>>>,
}

impl Upstream {
    fn seen(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }
}

fn upstream(handler: impl Fn(&Seen) -> Reply + Send + Sync + 'static) -> Upstream {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let seen: Arc<Mutex<Vec<Seen>>> = Arc::default();
    let (seen2, handler) = (seen.clone(), Arc::new(handler));
    std::thread::spawn(move || {
        for conn in l.incoming() {
            let Ok(mut s) = conn else { continue };
            let (seen, handler) = (seen2.clone(), handler.clone());
            std::thread::spawn(move || {
                let mut buf = Vec::new();
                let mut tmp = [0u8; 8192];
                let (head_end, content_length) = loop {
                    let n = s.read(&mut tmp).unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&tmp[..n]);
                    if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..end]).to_ascii_lowercase();
                        let cl = head.lines().find_map(|l| l.strip_prefix("content-length:")).and_then(|v| v.trim().parse::<usize>().ok()).unwrap_or(0);
                        if buf.len() >= end + 4 + cl {
                            break (end, cl);
                        }
                    }
                };
                let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
                let path = head.lines().next().unwrap_or_default().split_whitespace().nth(1).unwrap_or_default().to_string();
                let headers = head.lines().skip(1).collect::<Vec<_>>().join("\n").to_ascii_lowercase();
                let body = serde_json::from_slice(&buf[head_end + 4..head_end + 4 + content_length]).unwrap_or(Value::Null);
                let req = Seen { path, headers, body };
                seen.lock().unwrap().push(req.clone());
                let r = handler(&req);
                let mut out = format!("HTTP/1.1 {} X\r\nContent-Type: {}\r\nConnection: close\r\n", r.status, r.content_type);
                for (k, v) in &r.extra {
                    out.push_str(&format!("{k}: {v}\r\n"));
                }
                out.push_str("\r\n");
                let _ = s.write_all(out.as_bytes());
                if r.slow {
                    for piece in r.body.as_bytes().chunks(23) {
                        let _ = s.write_all(piece);
                        let _ = s.flush();
                        std::thread::sleep(Duration::from_millis(2));
                    }
                } else {
                    let _ = s.write_all(r.body.as_bytes());
                }
            });
        }
    });
    Upstream { base: format!("http://127.0.0.1:{port}"), seen }
}

const ANTHROPIC_SSE: &str = "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"m1\",\"usage\":{\"input_tokens\":1000,\"output_tokens\":1}}}\n\n\
event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello\"}}\n\n\
event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":500}}\n\n\
event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n";

const OPENAI_SSE: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\n\
data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n\
data: {\"choices\":[],\"usage\":{\"prompt_tokens\":2000,\"completion_tokens\":100}}\n\n\
data: [DONE]\n\n";

fn anthropic_ok() -> Value {
    json!({"id": "msg_1", "type": "message", "role": "assistant", "content": [{"type": "text", "text": "Hello"}], "usage": {"input_tokens": 1000, "output_tokens": 500}})
}

fn openai_ok() -> Value {
    json!({"id": "c1", "choices": [{"message": {"role": "assistant", "content": "Hi"}}], "usage": {"prompt_tokens": 2000, "completion_tokens": 100}})
}

// ---------------------------------------------------------------- calling the portal

struct Raw {
    status: u16,
    headers: String,
    text: String,
}

fn raw_post(p: &TestPortal, path: &str, headers: &[(&str, &str)], body: &Value) -> Raw {
    let mut r = p.agent.post(&format!("{}{}", p.base, path)).content_type("application/json");
    for (k, v) in headers {
        r = r.header(*k, *v);
    }
    let mut res = r.send(body.to_string()).expect("request");
    let status = res.status().as_u16();
    let headers = res.headers().iter().map(|(k, v)| format!("{}: {}", k.as_str(), v.to_str().unwrap_or_default())).collect::<Vec<_>>().join("\n").to_ascii_lowercase();
    let text = res.body_mut().read_to_string().unwrap_or_default();
    Raw { status, headers, text }
}

fn auth(token: &str) -> String {
    format!("Bearer {token}")
}

fn messages(p: &TestPortal, c: &Crew, token: &str, ws: Option<&str>, body: &Value) -> Raw {
    let a = auth(token);
    let mut h = vec![("Authorization", a.as_str())];
    if let Some(w) = ws {
        h.push(("X-Mini-Workspace", w));
    }
    raw_post(p, &format!("/orgs/{}/gateway/v1/messages", c.w.org), &h, body)
}

fn chat(p: &TestPortal, c: &Crew, token: &str, body: &Value) -> Raw {
    let a = auth(token);
    raw_post(p, &format!("/orgs/{}/gateway/v1/chat/completions", c.w.org), &[("Authorization", a.as_str())], body)
}

fn setup(p: &TestPortal, c: &Crew, providers: Value, extra: Value) -> Value {
    let mut body = json!({"enabled": true, "providers": providers});
    for (k, v) in extra.as_object().unwrap() {
        body[k] = v.clone();
    }
    p.ok(p.put(&format!("/orgs/{}/gateway", c.w.org), &c.w.op, body))
}

fn usage(p: &TestPortal, c: &Crew) -> Value {
    p.ok(p.get(&format!("/orgs/{}/gateway", c.w.org), &c.w.op))["usage"].clone()
}

/// Streams are booked after the last byte: wait for the ledger to show `n` requests.
fn wait_requests(p: &TestPortal, c: &Crew, n: i64) -> Value {
    let end = Instant::now() + Duration::from_secs(5);
    loop {
        let u = usage(p, c);
        if u["requests"] == n || Instant::now() > end {
            return u;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn claude_request(stream: bool) -> Value {
    json!({"model": "claude-sonnet-5-5", "max_tokens": 64, "stream": stream, "messages": [{"role": "user", "content": "hi"}]})
}

// ---------------------------------------------------------------- tests

#[test]
fn anthropic_messages_are_forwarded_with_the_stored_key_and_metered() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({"allowedModels": ["claude-sonnet-5-5"], "monthlyBudgetMicros": 50_000_000}));

    let r = messages(&p, &c, &c.rahul, Some(&c.w.eng), &claude_request(false));
    assert_eq!(r.status, 200, "{}", r.text);
    assert_eq!(serde_json::from_str::<Value>(&r.text).unwrap(), anthropic_ok(), "the reply is passed through untouched");
    assert!(r.headers.contains("x-mini-request-id: gwr_"), "{}", r.headers);
    assert!(r.headers.contains("x-mini-budget-remaining: "), "{}", r.headers);
    assert!(!r.text.contains(ANTHROPIC_KEY) && !r.headers.contains("secret"));

    let seen = up.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].path, "/v1/messages");
    assert!(seen[0].headers.contains(&format!("x-api-key: {}", ANTHROPIC_KEY.to_ascii_lowercase())), "{}", seen[0].headers);
    assert!(seen[0].headers.contains("anthropic-version: 2023-06-01"));
    assert!(!seen[0].headers.contains(&c.rahul.to_ascii_lowercase()), "the member's portal token is not forwarded: {}", seen[0].headers);
    assert!(!seen[0].headers.contains("x-mini-workspace"));
    assert_eq!(seen[0].body["model"], "claude-sonnet-5-5");
    assert_eq!(seen[0].body["messages"][0]["content"], "hi");

    // 1000 in at $3/M + 500 out at $15/M = 3,000 + 7,500 micro-USD, booked to the org, the workspace and Rahul
    let u = usage(&p, &c);
    assert_eq!((u["spentMicros"].as_i64(), u["inputTokens"].as_i64(), u["outputTokens"].as_i64(), u["requests"].as_i64()), (Some(10_500), Some(1000), Some(500), Some(1)), "{u}");
    let ws = &u["byWorkspace"][0];
    assert_eq!((ws["workspaceId"].as_str(), ws["spentMicros"].as_i64()), (Some(c.w.eng.as_str()), Some(10_500)), "{u}");
    assert_eq!(u["myTodayMicros"], 0, "the operator's own day is untouched (Rahul spent it)");
}

#[test]
fn anthropic_streams_pass_through_and_are_booked_when_the_stream_ends() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| sse_reply(ANTHROPIC_SSE));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    let r = messages(&p, &c, &c.rahul, None, &claude_request(true));
    assert_eq!(r.status, 200, "{}", r.text);
    assert!(r.headers.contains("content-type: text/event-stream"), "{}", r.headers);
    assert_eq!(r.text, ANTHROPIC_SSE, "every event, in order, byte for byte");
    let u = wait_requests(&p, &c, 1);
    assert_eq!((u["spentMicros"].as_i64(), u["inputTokens"].as_i64(), u["outputTokens"].as_i64()), (Some(10_500), Some(1000), Some(500)), "{u}");
    assert_eq!(u["byWorkspace"][0]["workspaceId"], Value::Null, "no workspace header: booked to 'No workspace'");
}

#[test]
fn openai_chat_completions_use_bearer_auth_ask_for_stream_usage_and_are_metered() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|r| if r.body["stream"] == true { sse_reply(OPENAI_SSE) } else { json_reply(openai_ok()) });
    setup(&p, &c, json!([{"kind": "openai", "secret": OPENAI_KEY, "baseUrl": up.base}]), json!({}));

    let plain = json!({"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]});
    let r = chat(&p, &c, &c.rahul, &plain);
    assert_eq!(r.status, 200, "{}", r.text);
    assert_eq!(serde_json::from_str::<Value>(&r.text).unwrap(), openai_ok());
    let seen = up.seen();
    assert_eq!(seen[0].path, "/v1/chat/completions");
    assert!(seen[0].headers.contains(&format!("authorization: bearer {}", OPENAI_KEY.to_ascii_lowercase())), "{}", seen[0].headers);
    assert!(!seen[0].headers.contains("x-api-key"));
    // 2000 in at $2.50/M + 100 out at $10/M = 5,000 + 1,000
    assert_eq!(usage(&p, &c)["spentMicros"], 6_000);

    let r = chat(&p, &c, &c.rahul, &json!({"model": "gpt-4o", "stream": true, "messages": [{"role": "user", "content": "hi"}]}));
    assert_eq!(r.status, 200, "{}", r.text);
    assert_eq!(r.text, OPENAI_SSE);
    assert_eq!(up.seen()[1].body["stream_options"]["include_usage"], true, "the portal asks for usage so the stream can be metered");
    let u = wait_requests(&p, &c, 2);
    assert_eq!((u["spentMicros"].as_i64(), u["requests"].as_i64()), (Some(12_000), Some(2)), "{u}");
}

#[test]
fn refusals_happen_before_anything_is_sent_upstream() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    // off by default
    let put = setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({"enabled": false}));
    assert_eq!(put["gateway"]["enabled"], false);
    let r = messages(&p, &c, &c.rahul, None, &claude_request(false));
    assert_eq!(r.status, 403, "{}", r.text);
    assert_eq!(serde_json::from_str::<Value>(&r.text).unwrap()["error"]["detail"]["reason"], "gateway_disabled");

    // model allow-list
    setup(&p, &c, json!([]), json!({"enabled": true, "allowedModels": ["claude-haiku-5-5"], "providers": [{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]}));
    let r = messages(&p, &c, &c.rahul, None, &claude_request(false));
    assert_eq!(r.status, 403, "{}", r.text);
    let e: Value = serde_json::from_str(&r.text).unwrap();
    assert_eq!((e["error"]["code"].as_str(), e["error"]["detail"]["reason"].as_str()), (Some("denied_by_rule"), Some("model_not_allowed")), "{e}");

    // guests do not use the gateway; people outside the workspace cannot name it; a missing token is a 401
    setup(&p, &c, json!([]), json!({"allowedModels": [], "providers": [{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]}));
    assert_eq!(messages(&p, &c, &c.lena, None, &claude_request(false)).status, 403);
    let hidden = messages(&p, &c, &c.outsider, Some(&c.w.eng), &claude_request(false)).status;
    assert!(hidden == 403 || hidden == 404, "a workspace the caller cannot see is refused: {hidden}");
    assert_eq!(messages(&p, &c, &c.rahul, Some("ws_nope"), &claude_request(false)).status, 404);
    assert_eq!(raw_post(&p, &format!("/orgs/{}/gateway/v1/messages", c.w.org), &[], &claude_request(false)).status, 401);
    // a body without a model, and an API the org has no provider for
    assert_eq!(messages(&p, &c, &c.rahul, None, &json!({"messages": []})).status, 400);
    assert_eq!(chat(&p, &c, &c.rahul, &json!({"model": "gpt-4o", "messages": []})).status, 400);
    assert!(up.seen().is_empty(), "nothing was forwarded: {:?}", up.seen());
    assert_eq!(usage(&p, &c)["requests"], 0);
}

#[test]
fn budgets_stop_the_next_request_once_spent() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    // The first request costs 10,500 micro-USD: the daily cap of 10,000 is crossed by it, so the second is refused.
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({"perMemberDailyMicros": 10_000}));
    assert_eq!(messages(&p, &c, &c.rahul, None, &claude_request(false)).status, 200);
    let r = messages(&p, &c, &c.rahul, None, &claude_request(false));
    assert_eq!(r.status, 403, "{}", r.text);
    let e: Value = serde_json::from_str(&r.text).unwrap();
    assert_eq!((e["error"]["detail"]["reason"].as_str(), e["error"]["detail"]["scope"].as_str()), (Some("budget_exceeded"), Some("member")), "{e}");
    assert_eq!(up.seen().len(), 1);
    // another member is not affected by Rahul's day...
    assert_eq!(messages(&p, &c, &c.priya, None, &claude_request(false)).status, 200);

    // ...but the org month is shared, and so is a workspace budget
    setup(&p, &c, json!([]), json!({"perMemberDailyMicros": 0, "monthlyBudgetMicros": 15_000, "providers": [{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]}));
    let r = messages(&p, &c, &c.priya, None, &claude_request(false));
    assert_eq!(r.status, 403, "two requests already spent 21,000: {}", r.text);
    assert_eq!(serde_json::from_str::<Value>(&r.text).unwrap()["error"]["detail"]["scope"], "org");
    setup(&p, &c, json!([]), json!({"monthlyBudgetMicros": 0, "workspaceBudgetsMicros": {c.w.eng.clone(): 20_000}, "providers": [{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]}));
    // spent in 'No workspace' so far: the workspace budget starts at zero for Engineering
    assert_eq!(messages(&p, &c, &c.priya, Some(&c.w.eng), &claude_request(false)).status, 200);
    assert_eq!(messages(&p, &c, &c.priya, Some(&c.w.eng), &claude_request(false)).status, 200, "10,500 < 20,000 before this one");
    let r = messages(&p, &c, &c.priya, Some(&c.w.eng), &claude_request(false));
    assert_eq!(r.status, 403, "{}", r.text);
    assert_eq!(serde_json::from_str::<Value>(&r.text).unwrap()["error"]["detail"]["scope"], "workspace");
}

#[test]
fn a_provider_prefix_picks_the_provider_and_is_not_sent_upstream() {
    let p = start();
    let c = crew(&p);
    let a = upstream(|_| json_reply(anthropic_ok()));
    let b = upstream(|_| json_reply(anthropic_ok()));
    let put = setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": a.base}, {"kind": "anthropic", "secret": "sk-ant-second-SECRET-3333", "baseUrl": b.base}]), json!({}));
    let second = put["gateway"]["providers"][1]["id"].as_str().unwrap().to_string();
    // no prefix: the first provider that speaks the API
    assert_eq!(messages(&p, &c, &c.rahul, None, &claude_request(false)).status, 200);
    assert_eq!((a.seen().len(), b.seen().len()), (1, 0));
    // prefix: that provider, its key, and the bare model name
    let mut body = claude_request(false);
    body["model"] = json!(format!("{second}/claude-haiku-5-5"));
    assert_eq!(messages(&p, &c, &c.rahul, None, &body).status, 200);
    let seen = b.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].body["model"], "claude-haiku-5-5");
    assert!(seen[0].headers.contains("x-api-key: sk-ant-second-secret-3333"));
}

#[test]
fn the_anthropic_sdk_style_x_api_key_header_carries_the_portal_token() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    let r = raw_post(&p, &format!("/orgs/{}/gateway/v1/messages", c.w.org), &[("x-api-key", &c.rahul)], &claude_request(false));
    assert_eq!(r.status, 200, "{}", r.text);
    assert!(!up.seen()[0].headers.contains(&c.rahul.to_ascii_lowercase()));
}

#[test]
fn upstream_failures_keep_their_shape_and_never_reveal_the_key() {
    let p = start();
    let c = crew(&p);
    // a rejected key is the admin's problem: 502 with a plain message, and not the provider's text
    let bad = upstream(|_| Reply { status: 401, content_type: "application/json", body: json!({"type": "error", "error": {"type": "authentication_error", "message": format!("invalid x-api-key {ANTHROPIC_KEY}")}}).to_string(), extra: vec![], slow: false });
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": bad.base}]), json!({}));
    for stream in [false, true] {
        let r = messages(&p, &c, &c.rahul, None, &claude_request(stream));
        assert_eq!(r.status, 502, "{}", r.text);
        assert!(!r.text.contains(ANTHROPIC_KEY) && !r.text.contains("authentication_error"), "{}", r.text);
        assert!(r.text.contains("upstream_error"), "{}", r.text);
        assert!(r.text.contains("rejected its key"), "{}", r.text);
    }
    // a 403 that is about access to the model, not the key, is not blamed on the key
    let denied = upstream(|_| Reply { status: 403, content_type: "application/json", body: json!({"type": "error", "error": {"type": "permission_error", "message": "Your organization does not have access to this model"}}).to_string(), extra: vec![], slow: false });
    setup(&p, &c, json!([]), json!({"providers": [{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": denied.base}]}));
    for stream in [false, true] {
        let r = messages(&p, &c, &c.rahul, None, &claude_request(stream));
        assert_eq!(r.status, 502, "{}", r.text);
        assert!(!r.text.contains("rejected its key") && r.text.contains("refused this request"), "{}", r.text);
        assert!(!r.text.contains(ANTHROPIC_KEY) && !r.text.contains("permission_error"), "{}", r.text);
    }
    // ... while a 403 whose reply says the key is the problem still is
    let key403 = upstream(|_| Reply { status: 403, content_type: "application/json", body: json!({"error": {"type": "invalid_request_error", "code": "invalid_api_key", "message": "Incorrect API key"}}).to_string(), extra: vec![], slow: false });
    setup(&p, &c, json!([]), json!({"providers": [{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": key403.base}]}));
    let r = messages(&p, &c, &c.rahul, None, &claude_request(false));
    assert!(r.text.contains("rejected its key"), "{}", r.text);
    // a busy provider: status, body and Retry-After pass through so the host's own retry logic works
    let busy = upstream(|_| Reply { status: 429, content_type: "application/json", body: json!({"type": "error", "error": {"type": "rate_limit_error", "message": "slow down"}}).to_string(), extra: vec![("Retry-After", "7")], slow: false });
    setup(&p, &c, json!([]), json!({"providers": [{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": busy.base}]}));
    let r = messages(&p, &c, &c.rahul, None, &claude_request(false));
    assert_eq!(r.status, 429);
    assert!(r.headers.contains("retry-after: 7"), "{}", r.headers);
    assert!(r.text.contains("slow down"));
    // a provider that is not there
    let dead = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://127.0.0.1:{}", dead.local_addr().unwrap().port());
    drop(dead);
    setup(&p, &c, json!([]), json!({"providers": [{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": base}]}));
    let r = messages(&p, &c, &c.rahul, None, &claude_request(false));
    assert_eq!(r.status, 502, "{}", r.text);
    assert!(!r.text.contains(ANTHROPIC_KEY));
    // none of it cost anything
    assert_eq!(usage(&p, &c)["requests"], 0);
}

#[test]
fn a_reply_without_usage_is_booked_from_sizes_not_for_free() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(json!({"id": "m", "content": [{"type": "text", "text": "ok"}]})));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    assert_eq!(messages(&p, &c, &c.rahul, None, &claude_request(false)).status, 200);
    let u = usage(&p, &c);
    assert_eq!(u["requests"], 1);
    assert!(u["inputTokens"].as_i64().unwrap() > 0 && u["spentMicros"].as_i64().unwrap() > 0, "{u}");
}

// ---------------------------------------------------------------- Prompt 28: decision log, retries, reconciliation

/// A call made as an Agent run attempt would make it: `Idempotency-Key: <run>:<attempt>`.
fn run_call(p: &TestPortal, c: &Crew, token: &str, key: &str, body: &Value) -> Raw {
    let a = auth(token);
    raw_post(p, &format!("/orgs/{}/gateway/v1/messages", c.w.org), &[("Authorization", a.as_str()), ("Idempotency-Key", key)], body)
}

fn requests_of(p: &TestPortal, c: &Crew, token: &str, query: &str) -> (u16, Value) {
    let r = p.get(&format!("/orgs/{}/gateway/requests{query}", c.w.org), token);
    (r.0, r.1)
}

fn reconcile(p: &TestPortal, c: &Crew, token: &str, body: Value) -> Value {
    p.ok(p.post(&format!("/orgs/{}/gateway/reconcile", c.w.org), token, body))
}

fn detail(r: &Raw) -> Value {
    serde_json::from_str::<Value>(&r.text).unwrap()["error"]["detail"].clone()
}

#[test]
fn every_call_is_logged_as_allowed_or_declined_with_a_next_step() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({"allowedModels": ["claude-sonnet-5-5"], "perMemberDailyMicros": 10_000}));

    let ok = run_call(&p, &c, &c.rahul, "run_a:1", &claude_request(false));
    assert_eq!(ok.status, 200, "{}", ok.text);
    // the daily cap is now crossed: refused, with what to do next and the id of the logged decision
    let over = run_call(&p, &c, &c.rahul, "run_a:2", &claude_request(false));
    assert_eq!(over.status, 403, "{}", over.text);
    let d = detail(&over);
    assert_eq!((d["reason"].as_str(), d["scope"].as_str()), (Some("budget_exceeded"), Some("member")), "{d}");
    assert!(d["nextStep"].as_str().is_some_and(|s| s.contains("midnight")), "{d}");
    assert!(d["requestId"].as_str().is_some_and(|s| s.starts_with("gwr")), "{d}");
    let bad = run_call(&p, &c, &c.rahul, "run_a:3", &json!({"model": "gpt-4o", "max_tokens": 8, "messages": [{"role": "user", "content": "hi"}]}));
    assert_eq!(bad.status, 403, "{}", bad.text);
    assert_eq!(detail(&bad)["reason"], "model_not_allowed");
    assert!(detail(&bad)["nextStep"].is_string());
    assert_eq!(up.seen().len(), 1, "refusals never reach the provider");

    let (s, log) = requests_of(&p, &c, &c.rahul, "?run=run_a");
    assert_eq!(s, 200, "{log}");
    let rows = log["requests"].as_array().unwrap();
    let mut states: Vec<(&str, Option<&str>)> = rows.iter().map(|r| (r["state"].as_str().unwrap(), r["reason"].as_str())).collect();
    states.sort();
    assert_eq!(states, vec![("allowed", None), ("declined", Some("budget_exceeded")), ("declined", Some("model_not_allowed"))], "{log}");
    let allowed = rows.iter().find(|r| r["state"] == "allowed").unwrap();
    assert_eq!((allowed["inputTokens"].as_i64(), allowed["outputTokens"].as_i64(), allowed["costMicros"].as_i64()), (Some(1000), Some(500), Some(10_500)), "{allowed}");
    assert_eq!(allowed["clientRequestId"], "run_a:1");
    assert_eq!(allowed["runId"], "run_a");
    // the log holds decisions, never what was asked or the key
    let text = log.to_string();
    assert!(!text.contains("hi\"") && !text.contains(ANTHROPIC_KEY) && !text.contains("Hello"), "{text}");
}

#[test]
fn a_retry_of_a_call_still_waiting_or_already_answered_is_not_sent_twice() {
    let p = start();
    let c = crew(&p);
    // a slow provider: the first call stays `waiting` for a while
    let up = upstream(|_| {
        std::thread::sleep(Duration::from_millis(700));
        json_reply(anthropic_ok())
    });
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    std::thread::scope(|sc| {
        let first = sc.spawn(|| run_call(&p, &c, &c.rahul, "run_b:1", &claude_request(false)));
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            let (_, log) = requests_of(&p, &c, &c.rahul, "?run=run_b");
            if log["requests"].as_array().is_some_and(|r| r.iter().any(|x| x["state"] == "waiting")) {
                break;
            }
            assert!(Instant::now() < end, "never saw the call waiting: {log}");
            std::thread::sleep(Duration::from_millis(20));
        }
        let dup = run_call(&p, &c, &c.rahul, "run_b:1", &claude_request(false));
        assert_eq!(dup.status, 409, "{}", dup.text);
        let d = detail(&dup);
        assert_eq!((d["reason"].as_str(), d["state"].as_str()), (Some("duplicate_request"), Some("waiting")), "{d}");
        assert!(d["nextStep"].is_string());
        // the reconciliation says the run is not finished yet
        assert_eq!(reconcile(&p, &c, &c.rahul, json!({"runId": "run_b"}))["verdict"], "pending");
        assert_eq!(first.join().unwrap().status, 200);
    });
    let again = run_call(&p, &c, &c.rahul, "run_b:1", &claude_request(false));
    assert_eq!(again.status, 409, "an answered call is not paid for twice either");
    let d = detail(&again);
    assert_eq!(d["state"], "allowed");
    // told apart from a call still in flight: it was answered and charged, and a new attempt is charged again
    assert_eq!(d["reason"], "already_answered", "{d}");
    let step = d["nextStep"].as_str().unwrap_or_default();
    assert!(step.contains("charged") && step.contains("new attempt"), "{step}");
    // Refusals share the key and can fill the old 20-row history page.
    for _ in 0..20 {
        let retry = run_call(&p, &c, &c.rahul, "run_b:1", &claude_request(false));
        assert_eq!(retry.status, 409, "{}", retry.text);
        assert_eq!(detail(&retry)["reason"], "already_answered");
    }
    assert_eq!(up.seen().len(), 1);
    assert_eq!(usage(&p, &c)["requests"], 1, "booked once");
    // a different member using the same key is a different request
    assert_eq!(run_call(&p, &c, &c.priya, "run_b:1", &claude_request(false)).status, 200);
}

#[test]
fn a_failed_call_is_logged_as_failed_and_may_be_retried() {
    let p = start();
    let c = crew(&p);
    let fail = Arc::new(Mutex::new(true));
    let f2 = fail.clone();
    let up = upstream(move |_| {
        if *f2.lock().unwrap() {
            Reply { status: 529, content_type: "application/json", body: json!({"type": "error", "error": {"type": "overloaded_error", "message": "busy"}}).to_string(), extra: vec![], slow: false }
        } else {
            json_reply(anthropic_ok())
        }
    });
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    let r = run_call(&p, &c, &c.rahul, "run_c:1", &claude_request(false));
    assert_eq!(r.status, 529, "{}", r.text);
    let (_, log) = requests_of(&p, &c, &c.rahul, "?run=run_c");
    assert_eq!(log["requests"][0]["state"], "failed", "{log}");
    assert_eq!(log["requests"][0]["reason"], "provider_status_529");
    *fail.lock().unwrap() = false;
    assert_eq!(run_call(&p, &c, &c.rahul, "run_c:1", &claude_request(false)).status, 200, "a failed call was never answered; retrying it is fine");
    let rec = reconcile(&p, &c, &c.rahul, json!({"runId": "run_c", "inputTokens": 1000, "outputTokens": 500, "requests": 1}));
    assert_eq!(rec["verdict"], "match", "{rec}");
    assert_eq!((rec["portal"]["failed"].as_i64(), rec["portal"]["requests"].as_i64()), (Some(1), Some(1)), "{rec}");
}

#[test]
fn reconciliation_keeps_totals_beyond_the_details_page() {
    use mini_portal::model::{GatewayRequestRow, UsageTotals};
    let p = start();
    let c = crew(&p);
    let me = p.ok(p.get("/me", &c.rahul));
    let member = me["user"]["id"].as_str().unwrap();
    let store = &p.portal.as_ref().unwrap().state().store;
    store.write_blocking(|tx| {
        for i in 0..1001 {
            tx.gateway_request_insert(&GatewayRequestRow {
                id: format!("reconcile-fixture-{i}"), org_id: c.w.org.clone(), workspace_id: c.w.eng.clone(),
                user_id: member.into(), at: i, updated_at: i, run_id: Some("fixture-long-run".into()),
                state: "allowed".into(), usage: UsageTotals { input_tokens: 1, requests: 1, ..Default::default() },
                ..Default::default()
            })?;
        }
        Ok(())
    }).unwrap();

    let result = reconcile(&p, &c, &c.rahul, json!({ "runId": "fixture-long-run", "inputTokens": 1001, "requests": 1001 }));
    assert_eq!(result["verdict"], "match", "{}", result["portal"]);
    assert_eq!(result["portal"]["requests"], 1001);
    assert_eq!(result["requests"].as_array().unwrap().len(), 1000);
    assert_eq!(result["requestDetailsTruncated"], true);
}

#[test]
fn usage_reconciles_against_the_agent_run_outcome() {
    let p = start();
    let c = crew(&p);
    let no_usage = Arc::new(Mutex::new(false));
    let n2 = no_usage.clone();
    let up = upstream(move |_| {
        if *n2.lock().unwrap() {
            json_reply(json!({"id": "msg_2", "type": "message", "role": "assistant", "content": [{"type": "text", "text": "ok"}]}))
        } else {
            json_reply(anthropic_ok())
        }
    });
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    for attempt in 1..=2 {
        assert_eq!(run_call(&p, &c, &c.rahul, &format!("run_d:{attempt}"), &claude_request(false)).status, 200);
    }
    let rec = reconcile(&p, &c, &c.rahul, json!({"runId": "run_d", "inputTokens": 2000, "outputTokens": 1000, "requests": 2}));
    assert_eq!(rec["verdict"], "match", "{rec}");
    assert_eq!(rec["portal"]["costMicros"], 21_000);
    assert_eq!(rec["requests"].as_array().unwrap().len(), 2);
    // the run says it used less than the Portal booked: the difference is named field by field
    let rec = reconcile(&p, &c, &c.rahul, json!({"runId": "run_d", "inputTokens": 1500, "outputTokens": 1000, "requests": 2}));
    assert_eq!(rec["verdict"], "mismatch", "{rec}");
    let diffs = rec["differences"].as_array().unwrap();
    assert_eq!(diffs.len(), 1, "{rec}");
    assert_eq!((diffs[0]["field"].as_str(), diffs[0]["run"].as_i64(), diffs[0]["portal"].as_i64()), (Some("inputTokens"), Some(1500), Some(2000)));
    // a provider that reports no usage: the Portal books an estimate and says so
    *no_usage.lock().unwrap() = true;
    assert_eq!(run_call(&p, &c, &c.rahul, "run_e:1", &claude_request(false)).status, 200);
    let rec = reconcile(&p, &c, &c.rahul, json!({"runId": "run_e", "inputTokens": 7, "outputTokens": 3, "requests": 1}));
    assert_eq!(rec["verdict"], "estimated", "{rec}");
    assert_eq!(rec["portal"]["estimated"], 1);
    // a run this Portal never saw
    assert_eq!(reconcile(&p, &c, &c.rahul, json!({"runId": "run_nope"}))["verdict"], "unknown_run");
    // another member's run is not visible to Rahul, even by id
    assert_eq!(run_call(&p, &c, &c.priya, "run_f:1", &claude_request(false)).status, 200);
    assert_eq!(reconcile(&p, &c, &c.rahul, json!({"runId": "run_f"}))["verdict"], "unknown_run");
    assert_eq!(reconcile(&p, &c, &c.w.op, json!({"runId": "run_f"}))["verdict"], "match");
}

#[test]
fn members_see_only_their_own_decisions_and_admins_see_everyone() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    assert_eq!(run_call(&p, &c, &c.rahul, "r1:1", &claude_request(false)).status, 200);
    assert_eq!(run_call(&p, &c, &c.priya, "p1:1", &claude_request(false)).status, 200);

    let (s, mine) = requests_of(&p, &c, &c.rahul, "");
    assert_eq!(s, 200);
    assert_eq!(mine["canSeeEveryone"], false);
    let rows = mine["requests"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{mine}");
    assert_eq!(rows[0]["clientRequestId"], "r1:1");
    assert!(rows[0].get("user").is_none(), "a member's own view names nobody: {mine}");
    assert!(mine["byMember"].is_null() || mine["byMember"].as_array().is_some_and(|a| a.is_empty()), "{mine}");
    let (s, _) = requests_of(&p, &c, &c.rahul, "?user=usr_someone_else");
    assert_eq!(s, 403, "a member cannot read another member's log");
    let (s, _) = requests_of(&p, &c, &c.outsider, &format!("?workspace={}", c.w.eng));
    assert_eq!(s, 404, "nor a workspace they are not in (hidden, as everywhere in the Portal)");

    let (s, all) = requests_of(&p, &c, &c.w.op, "");
    assert_eq!(s, 200);
    assert_eq!(all["canSeeEveryone"], true);
    assert_eq!(all["requests"].as_array().unwrap().len(), 2, "{all}");
    assert_eq!(all["byMember"].as_array().unwrap().len(), 2, "{all}");
    let (_, rahuls) = requests_of(&p, &c, &c.w.op, &format!("?user={}", c.rahul_id));
    assert_eq!(rahuls["requests"].as_array().unwrap().len(), 1, "{rahuls}");
    assert!(!all.to_string().contains(ANTHROPIC_KEY));
}

/// Sends a gateway call over a bare socket and hangs up after `after`, the way an Agent that is cancelled mid-call does.
fn call_and_hang_up(p: &TestPortal, c: &Crew, token: &str, key: &str, body: &Value, after: Duration) {
    let host = p.base.trim_start_matches("http://").split('/').next().unwrap().to_string();
    let path = format!("/orgs/{}/gateway/v1/messages", c.w.org);
    let body = body.to_string();
    let mut s = std::net::TcpStream::connect(&host).unwrap();
    let req = format!(
        "POST {}{path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {token}\r\nIdempotency-Key: {key}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        p.base.split_once("://").and_then(|(_, r)| r.find('/').map(|i| &r[i..])).unwrap_or(""),
        body.len()
    );
    s.write_all(req.as_bytes()).unwrap();
    std::thread::sleep(after);
    drop(s);
}

#[test]
fn a_call_whose_client_hangs_up_is_still_booked_when_the_provider_answers() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| {
        std::thread::sleep(Duration::from_millis(700));
        json_reply(anthropic_ok())
    });
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));

    call_and_hang_up(&p, &c, &c.rahul, "run_h:1", &claude_request(false), Duration::from_millis(150));
    // the provider still answers and charges for it, so the Portal books it and settles the log row
    let u = wait_requests(&p, &c, 1);
    assert_eq!((u["requests"].as_i64(), u["spentMicros"].as_i64()), (Some(1), Some(10_500)), "a dropped call that the provider answered is billed: {u}");
    let (_, log) = requests_of(&p, &c, &c.rahul, "?run=run_h");
    assert_eq!(log["requests"][0]["state"], "allowed", "{log}");
    assert_eq!(up.seen().len(), 1);
    // and a retry of that attempt is the answered-call refusal, not a call stuck waiting forever
    let again = run_call(&p, &c, &c.rahul, "run_h:1", &claude_request(false));
    assert_eq!(again.status, 409, "{}", again.text);
    assert_eq!(detail(&again)["state"], "allowed", "{}", again.text);
}

#[test]
fn a_waiting_call_older_than_the_upstream_timeout_stops_blocking_its_retry() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    assert_eq!(run_call(&p, &c, &c.rahul, "run_s:1", &claude_request(false)).status, 200);
    // what a Portal crash mid-call leaves behind: the row still `waiting`, now three hours old
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    let three_hours: i64 = 3 * 3600 * 1000;
    db.execute("UPDATE org_gateway_requests SET state = 'waiting', reason = NULL, cost_micros = 0, at = at - ?1, updated_at = updated_at - ?1", [three_hours]).unwrap();
    drop(db);

    let (_, log) = requests_of(&p, &c, &c.rahul, "?run=run_s");
    assert_eq!(log["requests"][0]["state"], "waiting", "{log}");
    let again = run_call(&p, &c, &c.rahul, "run_s:1", &claude_request(false));
    assert_eq!(again.status, 200, "a stale waiting call no longer blocks its retry: {}", again.text);
    let (_, log) = requests_of(&p, &c, &c.rahul, "?run=run_s");
    let rows = log["requests"].as_array().unwrap();
    assert_eq!(rows.len(), 2, "{log}");
    let old = rows.iter().find(|r| r["state"] != "allowed").expect("the old row is settled");
    assert_eq!((old["state"].as_str(), old["reason"].as_str()), (Some("failed"), Some("outcome_unknown")), "{log}");
    assert_eq!(old["nextStep"].as_str().map(|s| s.contains("charged")), Some(true), "the next step says it may have been charged: {log}");
    // a fresh waiting call still blocks: only rows older than the timeout are let go
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.execute("UPDATE org_gateway_requests SET state = 'waiting' WHERE state = 'allowed'", []).unwrap();
    drop(db);
    let blocked = run_call(&p, &c, &c.rahul, "run_s:1", &claude_request(false));
    assert_eq!((blocked.status, detail(&blocked)["state"].as_str()), (409, Some("waiting")), "{}", blocked.text);
}

#[test]
fn calls_in_flight_count_against_the_budget_so_concurrent_calls_cannot_overshoot_it() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| {
        std::thread::sleep(Duration::from_millis(600));
        json_reply(anthropic_ok())
    });
    // room for one call: each costs 10,500 micro-USD booked, and is estimated at admission from its size and max_tokens
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({"monthlyBudgetMicros": 12_000}));
    let statuses: Vec<u16> = std::thread::scope(|s| {
        let calls: Vec<_> = (0..4).map(|i| {
            let (p, c) = (&p, &c);
            s.spawn(move || run_call(p, c, &c.rahul, &format!("run_p:{i}"), &json!({"model": "claude-sonnet-5-5", "max_tokens": 1000, "messages": [{"role": "user", "content": "hi"}]})).status)
        }).collect();
        calls.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let allowed = statuses.iter().filter(|s| **s == 200).count();
    assert_eq!(allowed, 1, "only the call that fits is sent while it is in flight: {statuses:?}");
    assert_eq!(statuses.iter().filter(|s| **s == 403).count(), 3, "{statuses:?}");
    assert_eq!(up.seen().len(), 1);
    let u = usage(&p, &c);
    assert_eq!(u["spentMicros"], 10_500, "{u}");
    let (_, log) = requests_of(&p, &c, &c.w.op, "");
    let declined: Vec<_> = log["requests"].as_array().unwrap().iter().filter(|r| r["state"] == "declined").collect();
    assert!(declined.iter().all(|r| r["reason"] == "budget_exceeded" && r["scope"] == "org"), "{log}");
}

#[test]
fn a_waiting_call_shows_the_estimate_it_holds_apart_from_cost_and_releases_it_once_booked() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| {
        std::thread::sleep(Duration::from_millis(500));
        json_reply(anthropic_ok())
    });
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({"monthlyBudgetMicros": 100_000}));
    std::thread::scope(|s| {
        let h = s.spawn(|| run_call(&p, &c, &c.rahul, "run_h:1", &json!({"model": "claude-sonnet-5-5", "max_tokens": 1000, "messages": [{"role": "user", "content": "hi"}]})));
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            let (_, log) = requests_of(&p, &c, &c.rahul, "?run=run_h");
            if let Some(w) = log["requests"].as_array().and_then(|r| r.iter().find(|r| r["state"] == "waiting")) {
                assert_eq!(w["costMicros"], 0, "nothing is charged while waiting: {w}");
                assert!(w["heldMicros"].as_i64().unwrap() >= 15_000, "1000 output tokens at $15/M are held: {w}");
                break;
            }
            assert!(Instant::now() < end, "never saw the call waiting");
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(h.join().unwrap().status, 200);
    });
    let (_, log) = requests_of(&p, &c, &c.rahul, "?run=run_h");
    let r = &log["requests"][0];
    assert_eq!((r["state"].as_str(), r["costMicros"].as_i64(), r["heldMicros"].as_i64()), (Some("allowed"), Some(10_500), Some(0)), "{r}");
    // the hold is gone: the next call is admitted against the booked 10,500 only
    let again = run_call(&p, &c, &c.rahul, "run_h:2", &claude_request(false));
    assert_eq!(again.status, 200);
}

#[test]
fn a_run_id_shared_by_two_members_is_not_summed_into_one_runs_booking() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    assert_eq!(run_call(&p, &c, &c.rahul, "run_t:1", &claude_request(false)).status, 200);
    // another member tags a call with Rahul's run id
    assert_eq!(run_call(&p, &c, &c.priya, "run_t:x", &claude_request(false)).status, 200);
    let a = auth(&c.priya);
    let r = raw_post(&p, &format!("/orgs/{}/gateway/v1/messages", c.w.org), &[("Authorization", a.as_str()), ("X-Mini-Run", "run_t")], &claude_request(false));
    assert_eq!(r.status, 200);
    let reported = json!({"runId": "run_t", "inputTokens": 1000, "outputTokens": 500, "requests": 1});
    // Rahul's own reconcile counts only his rows
    let mine = reconcile(&p, &c, &c.rahul, reported.clone());
    assert_eq!(mine["verdict"], "match", "{mine}");
    // the admin is told two members share the id instead of a silent sum
    let all = reconcile(&p, &c, &c.w.op, reported.clone());
    assert_eq!(all["verdict"], "several_members", "{all}");
    assert_eq!(all["byMember"].as_array().unwrap().len(), 2, "{all}");
    assert!(all["differences"].as_array().unwrap().is_empty(), "{all}");
    // and can narrow to one member
    let mut one = reported.clone();
    one["userId"] = json!(c.rahul_id);
    let rahul = reconcile(&p, &c, &c.w.op, one.clone());
    assert_eq!(rahul["verdict"], "match", "{rahul}");
    // a member cannot ask for someone else's share
    let r = p.post(&format!("/orgs/{}/gateway/reconcile", c.w.org), &c.priya, one);
    assert_eq!(r.0, 403, "{:?}", r.1);
}

#[test]
fn both_gateway_routes_share_a_limit_on_unfinished_json_bodies() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    let (host, prefix) = p.base.strip_prefix("http://").unwrap().split_once('/').unwrap();
    let mut sockets: Vec<_> = (0..5).map(|i| {
        let endpoint = if i % 2 == 0 { "messages" } else { "chat/completions" };
        let mut s = std::net::TcpStream::connect(host).unwrap();
        write!(s, "POST /{prefix}/orgs/{}/gateway/v1/{endpoint} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{", c.w.org, c.rahul).unwrap();
        s.set_nonblocking(true).unwrap();
        s
    }).collect();
    let deadline = Instant::now() + Duration::from_secs(3);
    let rejected = loop {
        if let Some(i) = sockets.iter().position(|s| s.peek(&mut [0]).is_ok_and(|n| n > 0)) {
            break i;
        }
        assert!(Instant::now() < deadline, "one route should reject before reading the full body");
        std::thread::sleep(Duration::from_millis(10));
    };
    for (i, s) in sockets.iter_mut().enumerate() {
        s.set_nonblocking(false).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        if i != rejected {
            s.write_all(b"x").unwrap();
        }
        let mut response = String::new();
        s.read_to_string(&mut response).unwrap();
        if i == rejected {
            assert!(response.starts_with("HTTP/1.1 429 "), "{response}");
            assert!(response.contains("retry-after: 1"), "{response}");
        } else {
            assert!(response.starts_with("HTTP/1.1 400 "), "{response}");
        }
    }
    assert!(up.seen().is_empty());
    assert_eq!(messages(&p, &c, &c.rahul, None, &claude_request(false)).status, 200);
}

#[test]
fn buffered_reply_is_booked_even_when_the_ordinary_write_queue_is_full() {
    use std::future::Future;
    use std::sync::mpsc;
    use std::task::Poll;

    let p = start();
    let c = crew(&p);
    let (arrived, upstream_arrived) = mpsc::channel();
    let (reply, allow_reply) = mpsc::channel();
    let allow_reply = Mutex::new(allow_reply);
    let up = upstream(move |_| {
        arrived.send(()).unwrap();
        allow_reply.lock().unwrap().recv_timeout(Duration::from_secs(5)).unwrap();
        json_reply(anthropic_ok())
    });
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));

    let response = std::thread::scope(|scope| {
        let (returned, receive_response) = mpsc::channel();
        let (release_writer, hold_writer) = mpsc::channel();
        let (entered, writer_entered) = mpsc::channel();
        let (p, c) = (&p, &c);
        scope.spawn(move || {
            returned.send(run_call(p, c, &c.rahul, "queue:1", &claude_request(false))).unwrap();
        });
        upstream_arrived.recv_timeout(Duration::from_secs(5)).unwrap();
        let store = p.portal.as_ref().unwrap().state().store.clone();
        let writer_store = store.clone();
        let writer = p.rt.spawn(async move {
            writer_store.write(move |_| {
                entered.send(()).unwrap();
                hold_writer.recv_timeout(Duration::from_secs(5)).unwrap();
                Ok(())
            }).await
        });
        writer_entered.recv_timeout(Duration::from_secs(5)).unwrap();
        p.rt.block_on(std::future::poll_fn(|cx| {
            // A queued write runs even when its caller drops the future.
            for _ in 0..64 {
                assert!(std::pin::pin!(store.write(|_| Ok(()))).poll(cx).is_pending());
            }
            Poll::Ready(())
        }));
        let busy = p.rt.block_on(store.write(|_| Ok(()))).unwrap_err();
        assert_eq!(busy.detail.unwrap()["code"], "database_busy");
        reply.send(()).unwrap();
        let early = receive_response.recv_timeout(Duration::from_millis(500));
        release_writer.send(()).unwrap();
        p.rt.block_on(writer).unwrap().unwrap();
        assert!(matches!(early, Err(mpsc::RecvTimeoutError::Timeout)), "provider success escaped before accounting could commit");
        receive_response.recv_timeout(Duration::from_secs(5)).unwrap()
    });
    assert_eq!(response.status, 200, "{}", response.text);
    assert_eq!(usage(&p, &c)["spentMicros"], 10_500);
    let (_, log) = requests_of(&p, &c, &c.rahul, "?run=queue");
    assert_eq!(log["requests"][0]["state"], "allowed", "{log}");
}

#[test]
fn buffered_reply_propagates_a_db_error_and_rolls_back_the_ledger() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({}));
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.execute_batch("CREATE TRIGGER break_settlement BEFORE UPDATE OF state ON org_gateway_requests
                      WHEN NEW.state = 'allowed' BEGIN SELECT abs(-9223372036854775808); END;").unwrap();

    let r = run_call(&p, &c, &c.rahul, "booking:1", &claude_request(false));
    assert_eq!(r.status, 500, "{}", r.text);
    assert_eq!(usage(&p, &c)["requests"], 0);
    let (_, log) = requests_of(&p, &c, &c.rahul, "?run=booking");
    assert_eq!(log["requests"][0]["state"], "waiting", "{log}");
    let retry = run_call(&p, &c, &c.rahul, "booking:1", &claude_request(false));
    assert_eq!(retry.status, 409, "{}", retry.text);
    assert_eq!(up.seen().len(), 1);
}
