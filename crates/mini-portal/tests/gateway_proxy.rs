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
    }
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
