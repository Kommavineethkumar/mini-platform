//! The org model gateway's upstream proxy: `POST /orgs/{org}/gateway/v1/messages` (Anthropic) and
//! `…/v1/chat/completions` (OpenAI), streaming and not, against a mock upstream on a local port. Checks the stored key is injected
//! (and never leaked), refusals happen before anything is sent upstream, and tokens are booked in the usage ledger.

use crate::common;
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
    json!({"model": "claude-sonnet-4-6", "max_tokens": 64, "stream": stream, "messages": [{"role": "user", "content": "hi"}]})
}

// ---------------------------------------------------------------- tests

#[test]
fn anthropic_messages_are_forwarded_with_the_stored_key_and_metered() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({"allowedModels": ["claude-sonnet-4-6"], "monthlyBudgetMicros": 50_000_000}));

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
    assert_eq!(seen[0].body["model"], "claude-sonnet-4-6");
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
    let mut small = claude_request(false);
    small["max_tokens"] = json!(500);
    assert_eq!(messages(&p, &c, &c.priya, Some(&c.w.eng), &small).status, 200);
    assert_eq!(messages(&p, &c, &c.priya, Some(&c.w.eng), &small).status, 200, "the estimate fits the remainder, even though the real reply can exceed its estimate");
    let r = messages(&p, &c, &c.priya, Some(&c.w.eng), &small);
    assert_eq!(r.status, 403, "{}", r.text);
    assert_eq!(serde_json::from_str::<Value>(&r.text).unwrap()["error"]["detail"]["scope"], "workspace");
}

fn joint_budget_fixture(p: &TestPortal, c: &Crew, amount: i64) -> String {
    let order = p.ok(p.post(&format!("/workspaces/{}/work-orders", c.w.eng), &c.priya, json!({
        "to":c.w.support, "objective":"Synthetic joint budget", "acceptance":"Return fixture output"
    })))["order"]["id"].as_str().unwrap().to_owned();
    p.ok(p.post(&format!("/work-orders/{order}/accept"), &c.w.op, json!({})));
    let runs = format!("/orgs/{}/joint-runs", c.w.org);
    p.ok(p.post(&runs, &c.priya, json!({
        "requestId":"proxy-joint", "workOrder":{"id":order,"requestingWorkspaceId":c.w.eng,"producingWorkspaceId":c.w.support},
        "sponsorWorkspaceId":c.w.eng,"ceilingMicros":amount
    })));
    format!("{runs}/proxy-joint")
}

#[test]
fn proxy_rejects_an_estimate_that_cannot_fit_beside_a_joint_hold_without_forwarding() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    setup(&p, &c, json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base}]), json!({
        "monthlyBudgetMicros":120_000, "workspaceBudgetsMicros":{c.w.eng.clone():100_000},
    }));
    let run = joint_budget_fixture(&p, &c, 95_000);
    p.ok(p.post(&format!("{run}/approve"), &c.priya, json!({})));
    let mut call = claude_request(false);
    call["max_tokens"] = json!(1000);
    let r = messages(&p, &c, &c.priya, Some(&c.w.eng), &call);
    assert_eq!(r.status, 403, "{}", r.text);
    let err: Value = serde_json::from_str(&r.text).unwrap();
    let d = &err["error"]["detail"];
    assert_eq!(d["scope"], "workspace");
    assert_eq!(d["spentMicros"], 95_000);
    assert!(d["requestMicros"].as_i64().unwrap() > 5_000);
    assert!(up.seen().is_empty());
    assert_eq!(usage(&p, &c)["requests"], 0);

    // This profile without a workspace is still bound by the organization pool, not the Engineering pool.
    assert_eq!(messages(&p, &c, &c.priya, None, &call).status, 200);
    assert_eq!(up.seen().len(), 1);
    let err = messages(&p, &c, &c.priya, None, &call);
    assert_eq!(err.status, 403);
    assert_eq!(serde_json::from_str::<Value>(&err.text).unwrap()["error"]["detail"]["scope"], "org");
    assert_eq!(up.seen().len(), 1);

    let cancelled = p.ok(p.post(&format!("{run}/cancel"), &c.priya, json!({})));
    assert_eq!(messages(&p, &c, &c.priya, Some(&c.w.eng), &call).status, 403);
    p.ok(p.post(&format!("{run}/reconcile-reviewed"), &c.priya,
        json!({"review":cancelled["jointRun"]["settlementReview"]})));
    assert_eq!(messages(&p, &c, &c.priya, Some(&c.w.eng), &call).status, 200);
    assert_eq!(up.seen().len(), 2);
    assert_eq!(usage(&p, &c)["spentMicros"], 21_000);
}

#[test]
fn a_real_waiting_proxy_estimate_blocks_a_joint_hold_then_becomes_booked_usage() {
    let p = start();
    let c = crew(&p);
    let (started, arrived) = std::sync::mpsc::sync_channel(1);
    let (finish, reply) = std::sync::mpsc::channel();
    let reply = Mutex::new(reply);
    let up = upstream(move |_| {
        started.send(()).unwrap();
        reply.lock().unwrap().recv_timeout(Duration::from_secs(5)).unwrap();
        json_reply(anthropic_ok())
    });
    setup(&p, &c, json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base}]),
        json!({"monthlyBudgetMicros":30_000}));
    let run = joint_budget_fixture(&p, &c, 17_000);
    let mut call = claude_request(false);
    call["max_tokens"] = json!(1000);
    let route = format!("{run}/approve");
    std::thread::scope(|s| {
        let request = s.spawn(|| messages(&p, &c, &c.priya, Some(&c.w.eng), &call));
        arrived.recv_timeout(Duration::from_secs(5)).unwrap();
        let (status, result) = p.post(&route, &c.priya, json!({}));
        finish.send(()).unwrap();
        assert_eq!(status, 403, "{result}");
        assert_eq!(result["error"]["detail"]["scope"], "org");
        assert!(result["error"]["detail"]["availableMicros"].as_i64().unwrap() < 17_000);
        assert_eq!(request.join().unwrap().status, 200);
    });
    assert_eq!(usage(&p, &c)["spentMicros"], 10_500);
    let approved = p.ok(p.post(&route, &c.priya, json!({})));
    assert_eq!(approved["jointRun"]["statement"]["reservedMicros"], 17_000);
    assert_eq!(up.seen().len(), 1);
}

#[test]
fn a_capped_proxy_refuses_missing_pricing_without_forwarding_or_booking() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|_| json_reply(anthropic_ok()));
    let configured = setup(&p, &c, json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base}]),
        json!({"monthlyBudgetMicros":100_000}));
    let provider = configured["gateway"]["providers"][0]["id"].as_str().unwrap();
    let mut missing = claude_request(false);
    missing["model"] = json!(format!("{provider}/fixture-unpriced-model"));
    missing["max_tokens"] = json!(1000);
    let check = |r: Raw, scope: &str| {
        assert_eq!(r.status, 403, "{}", r.text);
        let d = detail(&r);
        assert_eq!(d["reason"], "pricing_unavailable");
        assert_eq!(d["scope"], scope);
        assert!(d["nextStep"].as_str().unwrap().contains("priced model"));
        assert!(!r.text.contains(ANTHROPIC_KEY));
    };
    check(messages(&p, &c, &c.priya, None, &missing), "org");
    p.ok(p.put(&format!("/orgs/{}/gateway", c.w.org), &c.w.op, json!({
        "monthlyBudgetMicros":0, "workspaceBudgetsMicros":{c.w.eng.clone():100_000}
    })));
    check(messages(&p, &c, &c.priya, Some(&c.w.eng), &missing), "workspace");
    assert!(up.seen().is_empty());
    assert_eq!(usage(&p, &c)["requests"], 0);
    let (_, log) = requests_of(&p, &c, &c.priya, "");
    let decisions = log["requests"].as_array().unwrap();
    assert_eq!(decisions.len(), 2);
    assert!(decisions.iter().all(|r| r["state"] == "declined" && r["heldMicros"] == 0 && r["costMicros"] == 0));
    // A priced model can still use the chosen provider under the workspace cap.
    let mut known = missing.clone();
    known["model"] = json!(format!("{provider}/claude-sonnet-4-6"));
    assert_eq!(messages(&p, &c, &c.priya, Some(&c.w.eng), &known).status, 200);
    assert_eq!(up.seen()[0].body["model"], "claude-sonnet-4-6");
    // Outside either monthly cap, preserve the earlier compatibility behavior, without changing providers.
    assert_eq!(messages(&p, &c, &c.priya, None, &missing).status, 200);
    assert_eq!(up.seen()[1].body["model"], "fixture-unpriced-model");
    assert_eq!(usage(&p, &c)["requests"], 2);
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
    let denied = upstream(|_| Reply { status: 403, content_type: "application/json", body: json!({"type": "error", "error": {"type": "permission_error", "message": "Your organisation does not have access to this model"}}).to_string(), extra: vec![], slow: false });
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
    setup(&p, &c, json!([{"kind": "anthropic", "secret": ANTHROPIC_KEY, "baseUrl": up.base}]), json!({"allowedModels": ["claude-sonnet-4-6"], "perMemberDailyMicros": 10_000}));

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
    let visible = reconcile(&p, &c, &c.w.op, json!({"runId": "run_f"}));
    assert_eq!(visible["verdict"], "estimated");
    assert_eq!(visible["portal"]["estimated"], 1);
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
fn interrupted_anthropic_keeps_reported_input_but_does_not_treat_missing_output_as_zero() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|request| {
        if request.body["messages"][0]["content"] == "confirmed" { return json_reply(anthropic_ok()); }
        let exact_zero = request.body["messages"][0]["content"] == "explicit zero";
        if exact_zero {
            sse_reply("event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":0}}}\n\nevent: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":0}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
        } else {
            sse_reply("event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":1000,\"output_tokens\":0}}}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"text\":\"visible output before disconnect\"}}\n\n")
        }
    });
    setup(&p, &c, json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base}]), json!({"monthlyBudgetMicros":50_000}));
    let snapshot = |key: &str| {
        let mut body = claude_request(true);
        body["messages"][0]["content"] = json!(if key == "p131_zero" { "explicit zero" } else { "interrupted" });
        body["max_tokens"] = json!(1000);
        let authorization = auth(&c.priya);
        let gateway = format!("/orgs/{}/gateway/v1/messages", c.w.org);
        let answer = raw_post(&p, &gateway, &[("Authorization", authorization.as_str()), ("X-Mini-Workspace", c.w.eng.as_str()),
            ("Idempotency-Key", &format!("{key}:1"))], &body);
        assert_eq!(answer.status, 200, "{}", answer.text);
        let limit = Instant::now() + Duration::from_secs(5);
        loop {
            let (_, log) = requests_of(&p, &c, &c.priya, &format!("?run={key}"));
            if let Some(row) = log["requests"].as_array().and_then(|r| r.iter().find(|r| r["state"] == "allowed")) { break row.clone(); }
            assert!(Instant::now() < limit, "{log}");
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    let partial = snapshot("p131_partial");
    assert_eq!(partial["inputTokens"], 1000);
    assert!(partial["outputTokens"].as_i64().unwrap() > 0, "{partial}");
    assert!(partial["costMicros"].as_i64().unwrap() > 3_000, "{partial}");
    assert_eq!(partial["estimated"], true);
    assert_eq!(reconcile(&p,&c,&c.priya,json!({"runId":"p131_partial"}))["verdict"], "estimated");
    let zero = snapshot("p131_zero");
    assert_eq!(zero["inputTokens"], 0);
    assert_eq!(zero["outputTokens"], 0);
    assert_eq!(zero["costMicros"], 0);
    assert_eq!(zero["estimated"], false);
    assert_eq!(reconcile(&p,&c,&c.priya,json!({"runId":"p131_zero","inputTokens":0,"outputTokens":0,"requests":1}))["verdict"], "match");
    let mut known = claude_request(false);
    known["messages"][0]["content"] = json!("confirmed");
    assert_eq!(messages(&p, &c, &c.priya, Some(&c.w.eng), &known).status, 200);
    // A previous-period estimate must not be mistaken for a charge against this month's cap.
    let store = &p.portal.as_ref().unwrap().state().store;
    let old = mini_contract::now_ms() - 42 * 86_400_000;
    store.write_blocking(|tx| tx.gateway_request_insert(&mini_portal::model::GatewayRequestRow {
        id: "old-estimate-p131".into(), org_id: c.w.org.clone(), workspace_id: c.w.eng.clone(), at: old, updated_at: old,
        state: "allowed".into(), reason: Some("usage_estimated".into()),
        usage: mini_portal::model::UsageTotals { cost_micros:100_000, ..Default::default() }, ..Default::default()
    })).unwrap();
    let estimated = partial["costMicros"].as_i64().unwrap();
    let dashboard = p.ok(p.get(&format!("/orgs/{}/gateway",c.w.org),&c.priya));
    let cap = &dashboard["usage"]["budgetCapacity"]["organization"];
    assert_eq!(cap["bookedEstimatedMicros"], estimated);
    assert_eq!(cap["bookedMicros"], 10_500 + estimated);
    assert_eq!(cap["committedMicros"], 10_500 + estimated);
    assert_eq!(cap["pendingMicros"], 0);
    assert_eq!(cap["availableMicros"], 50_000 - 10_500 - estimated);
    let workspaces = dashboard["usage"]["budgetCapacity"]["workspaces"].as_array().unwrap();
    let eng = workspaces.iter().find(|r| r["workspaceId"] == c.w.eng).unwrap();
    assert_eq!(eng["capacity"]["bookedEstimatedMicros"], estimated);
    let (neighbor, _) = p.join(&c.w.op, &c.w.org, "estimate-neighbor@acme.test", "member", &[&c.w.support]);
    let view = p.ok(p.get(&format!("/orgs/{}/gateway",c.w.org),&neighbor));
    assert!(view["usage"]["budgetCapacity"]["workspaces"].as_array().unwrap().iter().all(|r| r["workspaceId"] != c.w.eng));
    assert_eq!(usage(&p,&c)["requests"], 3);
    assert_eq!(usage(&p,&c)["spentMicros"], 10_500 + estimated);
    assert_eq!(up.seen().len(), 3);
}

#[test]
fn interrupted_openai_stream_is_not_a_confirmed_gateway_match_even_if_numbers_agree() {
    let p = start();
    let c = crew(&p);
    // The provider accepted the request and produced content, but ended before the final usage chunk.
    let up = upstream(|_| sse_reply("data: {\"choices\":[{\"delta\":{\"content\":\"partial output\"}}],\"usage\":null}\n\n"));
    setup(&p, &c, json!([{"kind":"openai","secret":"local-fixture-key","baseUrl":up.base}]), json!({"monthlyBudgetMicros":20_000}));
    let run = joint_budget_fixture(&p, &c, 20_000);
    let endpoint = format!("/orgs/{}/gateway/v1/chat/completions", c.w.org);
    let authorization = format!("Bearer {}", c.priya);
    let answer = raw_post(&p, &endpoint, &[("Authorization",authorization.as_str()), ("Idempotency-Key","fixture-usage-gap:1")],
        &json!({"model":"gpt-4o","stream":true,"max_tokens":1000,"messages":[{"role":"user","content":"fixture"}]}));
    assert_eq!(answer.status, 200, "{}", answer.text);
    assert!(answer.text.contains("partial output"));
    let end = Instant::now() + Duration::from_secs(5);
    let row = loop {
        let (_, log) = requests_of(&p, &c, &c.priya, "?run=fixture-usage-gap");
        if let Some(row) = log["requests"].as_array().and_then(|r| r.iter().find(|r| r["state"] == "allowed")) { break row.clone(); }
        assert!(Instant::now() < end, "no settled row: {log}");
        std::thread::sleep(Duration::from_millis(20));
    };
    let cost = row["costMicros"].as_i64().unwrap();
    assert!(cost > 0 && cost < 20_000);
    assert_eq!(row["estimated"], true);
    for expected in [
        json!({"runId":"fixture-usage-gap"}),
        json!({"runId":"fixture-usage-gap","inputTokens":row["inputTokens"],"outputTokens":row["outputTokens"],"requests":1}),
    ] {
        let result = reconcile(&p,&c,&c.priya,expected);
        assert_eq!(result["verdict"],"estimated");
        assert_eq!(result["differences"],json!([]));
    }
    let dashboard = p.ok(p.get(&format!("/orgs/{}/gateway",c.w.org),&c.priya));
    let cap = &dashboard["usage"]["budgetCapacity"]["organization"];
    assert_eq!(cap["bookedMicros"],cost);
    assert_eq!(cap["pendingMicros"],0);
    assert_eq!(cap["availableMicros"],20_000-cost);
    let (status,error) = p.post(&format!("{run}/approve"),&c.priya,json!({}));
    assert_eq!(status,403,"{error}");
    assert_eq!(error["error"]["detail"]["availableMicros"],20_000-cost);
    assert_eq!(up.seen().len(),1);
    assert_eq!(usage(&p,&c)["requests"],1);
    assert_eq!(usage(&p,&c)["spentMicros"],cost);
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
            s.spawn(move || run_call(p, c, &c.rahul, &format!("run_p:{i}"), &json!({"model": "claude-sonnet-4-6", "max_tokens": 700, "messages": [{"role": "user", "content": "hi"}]})).status)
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
        let h = s.spawn(|| run_call(&p, &c, &c.rahul, "run_h:1", &json!({"model": "claude-sonnet-4-6", "max_tokens": 1000, "messages": [{"role": "user", "content": "hi"}]})));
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

#[test]
fn accepted_empty_stream_keeps_capacity_and_never_resends_the_same_key() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let up = upstream(|_| {
        let mut reply = sse_reply("");
        reply.extra = vec![("request-id", "req_fixture_exact_hold"), ("x-request-id", "req_wrong_wire")];
        reply
    });
    setup(&p, &c, json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base}]),
        json!({"monthlyBudgetMicros":33_000,"workspaceBudgetsMicros":{c.w.eng.clone():32_000}}));
    let run = joint_budget_fixture(&p,&c,25_000);
    let mut body = claude_request(true);
    body["max_tokens"] = json!(1000);
    let endpoint = format!("/orgs/{}/gateway/v1/messages", c.w.org);
    let authorization = auth(&c.priya);
    let submit = |portal: &TestPortal| raw_post(portal, &endpoint, &[("Authorization", authorization.as_str()),
        ("X-Mini-Workspace", c.w.eng.as_str()),("Idempotency-Key","p131-empty:1")], &body);
    let accepted = submit(&p);
    assert_eq!(accepted.status, 200);
    assert!(!accepted.headers.contains("req_fixture_exact_hold"));
    let end = Instant::now() + Duration::from_secs(5);
    let row = loop {
        let (_, log) = requests_of(&p, &c, &c.priya, "?run=p131-empty");
        if let Some(found) = log["requests"].as_array().and_then(|r| r.iter().find(|r| r["reason"].is_string())) { break found.clone(); }
        assert!(Instant::now() < end, "{log}");
        std::thread::sleep(Duration::from_millis(20));
    };
    assert_eq!(row["reason"], "usage_unconfirmed", "{row}");
    assert_eq!(row["state"], "waiting");
    assert_eq!(row["costMicros"], 0);
    let held = row["heldMicros"].as_i64().unwrap();
    assert!(held > 8_000 && held <= 16_000);
    assert_eq!(reconcile(&p,&c,&c.priya,json!({"runId":"p131-empty"}))["verdict"], "pending");
    assert_eq!(usage(&p,&c)["requests"], 0);
    // Simulate the ordinary in-flight timeout without changing this fixture's persisted evidence.
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    let id = row["id"].as_str().unwrap();
    db.execute("UPDATE org_gateway_requests SET at = at - ?1 WHERE id = ?2", rusqlite::params![3_600_000, id]).unwrap();
    drop(db);
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    let review_path = format!("/orgs/{}/gateway/requests/{id}/usage-review", c.w.org);
    assert_eq!(p.get(&review_path, &c.priya).0, 403);
    assert_eq!(p.get(&format!("/orgs/{}/gateway/requests/gwr_not_this_one/usage-review", c.w.org), &c.w.op).0, 404);
    let review = p.ok(p.get(&review_path, &c.w.op));
    assert_eq!(review["requestId"], id);
    assert_eq!(review["providerReference"], "req_fixture_exact_hold");
    assert_eq!(review["workspaceId"], c.w.eng);
    assert_eq!(review["providerKind"], "anthropic");
    assert_eq!(review["heldMicros"], held);
    assert_eq!(review["usageStatus"], "unconfirmed");
    assert_eq!(p.ok(p.get(&review_path, &c.w.op)), review, "read-only review");
    let (_, log) = requests_of(&p,&c,&c.w.op,"?run=p131-empty");
    assert!(!log.to_string().contains("req_fixture_exact_hold"));
    let rejected = submit(&p);
    assert_eq!(rejected.status, 409, "{}", rejected.text);
    assert_eq!(detail(&rejected)["reason"], "usage_unconfirmed");
    assert_eq!(up.seen().len(), 1);
    let (status,error) = p.post(&format!("{run}/approve"),&c.priya,json!({}));
    assert_eq!(status,403,"{error}");
    assert_eq!(error["error"]["detail"]["scope"],"workspace");
    assert_eq!(error["error"]["detail"]["availableMicros"],32_000-held);
    let dashboard = p.ok(p.get(&format!("/orgs/{}/gateway",c.w.org),&c.priya));
    let cap = &dashboard["usage"]["budgetCapacity"]["organization"];
    assert_eq!(cap["bookedMicros"], 0);
    assert_eq!(cap["pendingMicros"], held);
    assert_eq!(cap["unconfirmedMicros"], held);
    assert_eq!(cap["availableMicros"], 33_000-held);

    let release_path = format!("/orgs/{}/gateway/requests/{id}/usage-release",c.w.org);
    let request = json!({"reviewedUpdatedAt":review["updatedAt"],"heldMicros":held,"providerReference":review["providerReference"],
        "evidenceReference":"case_fixture_no_charge","confirmedNoCharge":true});
    assert_eq!(p.get(&release_path,&c.w.op).0,404);
    assert_eq!(p.post(&release_path,&c.priya,request.clone()).0,403);
    let mut no_evidence = request.clone(); no_evidence["confirmedNoCharge"] = json!(false);
    assert_eq!(p.post(&release_path,&c.w.op,no_evidence).0,400);
    let mut mere_id = request.clone(); mere_id["evidenceReference"] = review["providerReference"].clone();
    assert_eq!(p.post(&release_path,&c.w.op,mere_id).0,400);
    let mut stale = request.clone(); stale["reviewedUpdatedAt"] = json!(review["updatedAt"].as_i64().unwrap()-1);
    assert_eq!(p.post(&release_path,&c.w.op,stale).0,409);
    let mut wrong_provider = request.clone(); wrong_provider["providerReference"] = json!("req_not_this_provider_request");
    assert_eq!(p.post(&release_path,&c.w.op,wrong_provider).0,409);
    assert_eq!(p.ok(p.get(&review_path,&c.w.op)),review);
    let (one, two) = std::thread::scope(|workers| {
        let one = workers.spawn(|| p.ok(p.post(&release_path,&c.w.op,request.clone())));
        let two = workers.spawn(|| p.ok(p.post(&release_path,&c.w.op,request.clone())));
        (one.join().unwrap(),two.join().unwrap())
    });
    assert_ne!(one["changed"],two["changed"]);
    assert_eq!(one["receipt"],two["receipt"]);
    let receipt = &one["receipt"];
    assert_eq!(receipt["requestId"],id);
    assert_eq!(receipt["releasedMicros"],held);
    assert_eq!(receipt["resolution"],"operator_attested_no_charge");
    assert_eq!(p.get(&review_path,&c.w.op).0,404);
    assert_eq!(p.get(&release_path,&c.priya).0,403);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=gateway.usage_hold_released",c.w.org),&c.w.op));
    let audit = audit["entries"].as_array().or(audit["audit"].as_array()).or(audit["rows"].as_array()).unwrap();
    assert_eq!(audit.len(),1);
    assert_eq!(audit[0]["detail"]["releasedMicros"],held);
    assert!(!audit[0].to_string().contains("case_fixture_no_charge"));

    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(&p.ok(p.get(&release_path,&c.w.op))["receipt"],receipt);
    let mut new_case = request.clone(); new_case["evidenceReference"] = json!("case_another");
    assert_eq!(p.post(&release_path,&c.w.op,new_case).0,409);
    let d = submit(&p);
    assert_eq!(d.status,409,"{}",d.text);
    assert_eq!(detail(&d)["reason"],"usage_hold_released");
    assert_eq!(up.seen().len(),1);
    assert_eq!(usage(&p,&c)["requests"],0);
    assert_eq!(usage(&p,&c)["spentMicros"],0);
    let released = reconcile(&p,&c,&c.priya,json!({"runId":"p131-empty"}));
    assert_eq!(released["verdict"],"released");
    assert_eq!(released["portal"]["released"],1);
    assert_eq!(released["portal"]["failed"],0);
    assert!(!released.to_string().contains("case_fixture_no_charge"));
    let dashboard = p.ok(p.get(&format!("/orgs/{}/gateway",c.w.org),&c.priya));
    assert_eq!(dashboard["usage"]["budgetCapacity"]["organization"]["availableMicros"],33_000);
    assert_eq!(dashboard["usage"]["budgetCapacity"]["organization"]["unconfirmedMicros"],0);
    p.ok(p.post(&format!("{run}/approve"),&c.priya,json!({})));
}

#[test]
fn hold_review_accepts_only_unambiguous_optional_provider_ids_not_credential_echoes() {
    let p = start();
    let c = crew(&p);
    let up = upstream(|request| {
        let mut reply = sse_reply("");
        reply.extra = match request.body["messages"][0]["content"].as_str() {
            Some("valid") => vec![("x-request-id", "req_fixture_openai")],
            Some("echo") => vec![("x-request-id", "req_fixture-wire-key")],
            Some("duplicate") => vec![("x-request-id", "req_fixture_one"), ("x-request-id", "req_fixture_two")],
            _ => vec![("request-id", "req_wrong_wire")],
        };
        reply
    });
    setup(&p,&c,json!([{"kind":"openai","secret":"fixture-wire-key","baseUrl":up.base}]),json!({"monthlyBudgetMicros":150_000}));
    let endpoint = format!("/orgs/{}/gateway/v1/chat/completions",c.w.org);
    let authorization = auth(&c.priya);
    for case in ["valid", "echo", "duplicate", "missing"] {
        let key = format!("p131-ref-{case}:1");
        let reply = raw_post(&p,&endpoint,&[("Authorization",authorization.as_str()),("Idempotency-Key",&key)],
            &json!({"model":"gpt-4o","stream":true,"max_tokens":500,"messages":[{"role":"user","content":case}]}));
        assert_eq!(reply.status, 200);
        assert!(reply.text.is_empty());
        assert!(!reply.headers.contains("fixture-wire-key"));
        let end = Instant::now() + Duration::from_secs(5);
        let row = loop {
            let (_, log) = requests_of(&p,&c,&c.priya,&format!("?run=p131-ref-{case}"));
            if let Some(r) = log["requests"].as_array().and_then(|r| r.iter().find(|r| r["reason"] == "usage_unconfirmed")) {
                break r.clone();
            }
            assert!(Instant::now() < end, "expected held decision: {log}");
            std::thread::sleep(Duration::from_millis(20));
        };
        let id = row["id"].as_str().unwrap();
        let path = format!("/orgs/{}/gateway/requests/{id}/usage-review",c.w.org);
        let view = p.ok(p.get(&path,&c.w.op));
        assert_eq!(view["providerReference"], if case == "valid" { json!("req_fixture_openai") } else { Value::Null });
        assert!(!view.to_string().contains("fixture-wire-key"));
        assert_eq!(view["heldMicros"], row["heldMicros"]);
        if case == "missing" {
            let release = format!("/orgs/{}/gateway/requests/{id}/usage-release",c.w.org);
            assert_eq!(p.post(&release,&c.w.op,json!({"reviewedUpdatedAt":view["updatedAt"],"heldMicros":view["heldMicros"],
                "providerReference":"req_not_recorded","evidenceReference":"case_fixture_missing","confirmedNoCharge":true})).0,409);
        }
    }
    assert_eq!(up.seen().len(),4);
    assert_eq!(usage(&p,&c)["requests"],0);
}

#[test]
#[ignore = "requires offline Portal app dependencies"]
fn rendered_gateway_no_charge_release_rechecks_lost_receipt() {
    rendered_gateway_resolution_rechecks_lost_receipt(false, None);
}

#[test]
#[ignore = "requires offline Portal app dependencies"]
fn rendered_gateway_positive_booking_rechecks_lost_receipt() {
    rendered_gateway_resolution_rechecks_lost_receipt(true, None);
}

#[test]
#[ignore = "requires offline Portal app dependencies"]
fn rendered_gateway_closure_rechecks_lost_receipt_without_resubmitting() {
    rendered_gateway_resolution_rechecks_lost_receipt(true, Some("1"));
}

#[test]
#[ignore = "requires offline Portal app dependencies"]
fn rendered_gateway_closure_retries_only_the_missing_exact_close() {
    rendered_gateway_resolution_rechecks_lost_receipt(true, Some("retry"));
}

#[test]
#[ignore = "requires offline Portal app dependencies"]
fn rendered_gateway_estimate_correction_recovers_exact_receipt() {
    rendered_gateway_resolution_rechecks_lost_receipt(false, Some("correction"));
}

#[test]
#[ignore = "requires offline Portal app dependencies"]
fn rendered_gateway_estimate_correction_retries_only_exact_original() {
    rendered_gateway_resolution_rechecks_lost_receipt(false, Some("estimate-retry"));
}

fn rendered_gateway_resolution_rechecks_lost_receipt(booking: bool, recovery_mode: Option<&str>) {
    let correction_retry = recovery_mode == Some("estimate-retry");
    let correction = recovery_mode == Some("correction") || correction_retry;
    let closure_mode = recovery_mode.filter(|_| !correction);
    let closure = closure_mode.is_some();
    let p = start(); let c = crew(&p);
    let up = upstream(move |_| {
        let mut reply = sse_reply(if correction {
            "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":120}}}\n\n"
        } else { "" });
        reply.extra = vec![("request-id","req_fixture_release_ui")];
        reply
    });
    setup(&p,&c,json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base}]),
        json!({"monthlyBudgetMicros":40_000}));
    let mut body = claude_request(true);
    body["max_tokens"] = json!(1000);
    assert_eq!(run_call(&p,&c,&c.priya,"p131-rendered:1",&body).status,200);
    let end = Instant::now() + Duration::from_secs(5);
    let id = loop {
        let (_, log) = requests_of(&p,&c,&c.priya,"?run=p131-rendered");
        if let Some(row) = log["requests"].as_array().and_then(|r| r.iter().find(|r| r["reason"] == if correction { "usage_estimated" } else { "usage_unconfirmed" })) {
            break row["id"].as_str().unwrap().to_owned();
        }
        assert!(Instant::now() < end, "{log}");
        std::thread::sleep(Duration::from_millis(20));
    };
    let mut command = std::process::Command::new("corepack");
    command
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/gateway-budget-ui.test.ts","-t",if correction_retry { "lost committed Gateway estimate retry" } else if correction { "lost committed Gateway estimate correction" } else if closure_mode == Some("retry") { "lost committed Gateway closure retry" } else if closure { "lost committed Gateway closure receipt" } else if booking { "lost committed Gateway booking" } else { "lost committed Gateway release" }])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P131_GATEWAY",&p.base).env("MINI_P131_ORG",&c.w.org).env("MINI_P131_WORKSPACE",&c.w.eng)
        .env("MINI_P131_ADMIN",&c.w.op).env("MINI_P131_MEMBER",&c.priya)
        .env("MINI_P131_REQUEST",&id).env("MINI_P131_ACTOR",p.ok(p.get("/me",&c.w.op))["user"]["id"].as_str().unwrap());
    if booking { command.env("MINI_P131_BOOKING","1"); } else { command.env_remove("MINI_P131_BOOKING"); }
    if let Some(mode) = closure_mode { command.env("MINI_P131_CLOSURE",mode); } else { command.env_remove("MINI_P131_CLOSURE"); }
    if correction { command.env("MINI_P132_CORRECTION",if correction_retry { "retry" } else { "1" }); } else { command.env_remove("MINI_P132_CORRECTION"); }
    let status = command.status().unwrap();
    assert!(status.success());
    assert_eq!(up.seen().len(),1);
    assert_eq!(usage(&p,&c)["requests"],if correction || (booking && !closure) { 1 } else { 0 });
    if closure {
        let review = p.ok(p.get(&format!("/orgs/{}/gateway/requests/{id}/usage-review",c.w.org),&c.w.op));
        assert!(review["heldMicros"].as_i64().unwrap() > 0);
        assert_eq!(usage(&p,&c)["spentMicros"],0);
    } else if booking || correction {
        assert_eq!(usage(&p,&c)["spentMicros"],25_001);
        let route = format!("/orgs/{}/gateway/requests/{id}/{}",c.w.org,if correction { "estimate-correction" } else { "usage-booking" });
        assert_eq!(p.get(&route,&c.priya).0,403);
    }
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=gateway.{}",c.w.org,if correction { "usage_estimate_corrected" } else if closure { "usage_review_closed" } else if booking { "usage_hold_charge_recorded" } else { "usage_hold_released" }),&c.w.op));
    let audit = audit["entries"].as_array().or(audit["audit"].as_array()).or(audit["rows"].as_array()).unwrap();
    assert_eq!(audit.len(),1);
}

#[test]
fn successful_but_unreadable_buffered_replies_remain_held_without_replay() {
    for truncated in [false, true] {
        let p = start(); let c = crew(&p);
        let up = upstream(move |_| Reply {
            status:200, content_type:"application/json",
            body: if truncated { "{\"incomplete\":".into() } else { String::new() },
            extra: if truncated { vec![("content-length","400"),("request-id","req_fixture_truncated_buffered")] }
                   else { vec![("request-id","req_fixture_empty_buffered")] },
            slow:false,
        });
        setup(&p,&c,json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base}]),
            json!({"monthlyBudgetMicros":33_000}));
        let order = joint_budget_fixture(&p,&c,25_000);
        let mut body = claude_request(false);
        body["max_tokens"] = json!(1000);
        let first = run_call(&p,&c,&c.priya,"p131-buffered:1",&body);
        assert!(first.status >= 500, "{}", first.text);
        let error = detail(&first);
        assert_eq!(error["reason"],"usage_unconfirmed");
        let (_, log) = requests_of(&p,&c,&c.priya,"?run=p131-buffered");
        let row = &log["requests"][0];
        assert_eq!(row["id"],error["requestId"]);
        assert_eq!(row["reason"],"usage_unconfirmed");
        assert_eq!(row["state"],"waiting");
        assert_eq!(row["costMicros"],0);
        let held = row["heldMicros"].as_i64().unwrap();
        assert!(held > 8_000);
        let review = p.ok(p.get(&format!("/orgs/{}/gateway/requests/{}/usage-review",c.w.org,row["id"].as_str().unwrap()),&c.w.op));
        assert_eq!(review["providerReference"], if truncated { "req_fixture_truncated_buffered" } else { "req_fixture_empty_buffered" });
        assert_eq!(review["heldMicros"],held);
        assert_eq!(p.post(&format!("{order}/approve"),&c.priya,json!({})).0,403);
        let again = run_call(&p,&c,&c.priya,"p131-buffered:1",&body);
        assert_eq!(again.status,409);
        assert_eq!(detail(&again)["reason"],"usage_unconfirmed");
        assert_eq!(up.seen().len(),1);
        assert_eq!(usage(&p,&c)["requests"],0);
    }
}

#[test]
fn positive_usage_evidence_books_one_exact_request_and_keeps_other_holds() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(),false,vec![]);
    let c = crew(&p);
    let up = upstream(|request| {
        let mut reply = sse_reply("");
        let reference = if request.body["messages"][0]["content"] == "different evidence" {
            "req_fixture_independent"
        } else { "req_fixture_positive" };
        reply.extra = vec![("request-id", reference)];
        reply
    });
    setup(&p,&c,json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base}]),json!({"monthlyBudgetMicros":100_000}));
    let start_hold = |p:&TestPortal, run:&str, text:&str| {
        let mut call = claude_request(true);
        call["messages"][0]["content"] = json!(text);
        call["max_tokens"] = json!(1000);
        assert_eq!(run_call(p,&c,&c.priya,&format!("{run}:1"),&call).status,200);
        let end = Instant::now() + Duration::from_secs(5);
        let id = loop {
            let (_, log) = requests_of(p,&c,&c.priya,&format!("?run={run}"));
            if let Some(row) = log["requests"].as_array().and_then(|r| r.iter().find(|r| r["reason"] == "usage_unconfirmed")) {
                break row["id"].as_str().unwrap().to_owned();
            }
            assert!(Instant::now() < end, "{log}");
            std::thread::sleep(Duration::from_millis(20));
        };
        let route = format!("/orgs/{}/gateway/requests/{id}",c.w.org);
        let review = p.ok(p.get(&format!("{route}/usage-review"),&c.w.op));
        (route, review)
    };
    let input = |review:&Value| json!({
        "reviewedUpdatedAt":review["updatedAt"], "heldMicros":review["heldMicros"],
        "providerReference":review["providerReference"], "evidenceReference":"case_fixture_positive",
        "confirmedUsageAndCost":true, "costMicros":25_000, "inputTokens":800, "outputTokens":0,
    });
    let (first_route, first_review) = start_hold(&p,"p131-cost-one","first");
    let (duplicate_route, duplicate_review) = start_hold(&p,"p131-cost-two","reused provider reference");
    let booking_path = format!("{first_route}/usage-booking");
    let evidence = input(&first_review);
    assert_eq!(p.get(&booking_path,&c.w.op).0,404);
    assert_eq!(p.post(&booking_path,&c.priya,evidence.clone()).0,403);
    let mut incomplete = evidence.clone(); incomplete.as_object_mut().unwrap().remove("outputTokens");
    assert!(p.post(&booking_path,&c.w.op,incomplete).0 >= 400);
    let mut stale = evidence.clone(); stale["reviewedUpdatedAt"] = json!(first_review["updatedAt"].as_i64().unwrap()-1);
    assert_eq!(p.post(&booking_path,&c.w.op,stale).0,409);
    assert_eq!(usage(&p,&c)["spentMicros"],0);

    let (one,two) = std::thread::scope(|scope| {
        let one = scope.spawn(|| p.ok(p.post(&booking_path,&c.w.op,evidence.clone())));
        let two = scope.spawn(|| p.ok(p.post(&booking_path,&c.w.op,evidence.clone())));
        (one.join().unwrap(),two.join().unwrap())
    });
    assert_ne!(one["changed"],two["changed"]);
    assert_eq!(one["receipt"],two["receipt"]);
    assert_eq!(one["receipt"]["costMicros"],25_000);
    assert_eq!(one["receipt"]["inputTokens"],800);
    assert_eq!(one["receipt"]["outputTokens"],0);
    assert_eq!(one["receipt"]["resolution"],"operator_attested_charge");
    assert_eq!(p.get(&booking_path,&c.priya).0,403);
    let duplicate_path = format!("{duplicate_route}/usage-booking");
    assert_eq!(p.post(&duplicate_path,&c.w.op,input(&duplicate_review)).0,409);
    assert_eq!(p.ok(p.get(&format!("{duplicate_route}/usage-review"),&c.w.op)),duplicate_review,"reused evidence cannot release or alter another hold");
    assert_eq!(usage(&p,&c)["spentMicros"],25_000);
    assert_eq!(usage(&p,&c)["requests"],1);
    let dashboard = p.ok(p.get(&format!("/orgs/{}/gateway",c.w.org),&c.priya));
    let budget = &dashboard["usage"]["budgetCapacity"]["organization"];
    let other_hold = duplicate_review["heldMicros"].as_i64().unwrap();
    assert_eq!(dashboard["usage"]["myTodayMicros"],25_000);
    assert_eq!(budget["unconfirmedMicros"],other_hold);
    assert_eq!(budget["availableMicros"],100_000-25_000-other_hold);
    assert_eq!(usage(&p,&c)["myTodayMicros"],0,"the admin is not the original requester");
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=gateway.usage_hold_charge_recorded",c.w.org),&c.w.op));
    let entries = audit["entries"].as_array().or(audit["audit"].as_array()).or(audit["rows"].as_array()).unwrap();
    assert_eq!(entries.len(),1);
    assert!(!entries[0].to_string().contains("case_fixture_positive"));

    // A separate, positively attested hold and a no-charge release cannot both win for one request.
    let (race_path, race_review) = start_hold(&p,"p131-cost-race","different evidence");
    let charge = format!("{race_path}/usage-booking");
    let release = format!("{race_path}/usage-release");
    let charge_in = input(&race_review);
    let release_in = json!({"reviewedUpdatedAt":race_review["updatedAt"],"heldMicros":race_review["heldMicros"],
        "providerReference":race_review["providerReference"],"evidenceReference":"case_fixture_no_charge","confirmedNoCharge":true});
    let (charge_status,release_status) = std::thread::scope(|scope| {
        let a = scope.spawn(|| p.post(&charge,&c.w.op,charge_in).0);
        let b = scope.spawn(|| p.post(&release,&c.w.op,release_in).0);
        (a.join().unwrap(),b.join().unwrap())
    });
    assert!(matches!((charge_status,release_status),(200,404)|(404,200)));
    assert_eq!(usage(&p,&c)["requests"],if charge_status == 200 { 2 } else { 1 });

    drop(p);
    let p = start_at(dir.path(),false,vec![]);
    assert_eq!(p.ok(p.get(&booking_path,&c.w.op))["receipt"],one["receipt"]);
    let mut call = claude_request(false);
    call["max_tokens"] = json!(1000);
    let blocked = run_call(&p,&c,&c.priya,"p131-cost-one:1",&call);
    assert_eq!(blocked.status,409);
    assert_eq!(detail(&blocked)["reason"],"usage_attested_charge");
    assert_eq!(up.seen().len(),3);
}

#[test]
fn closing_an_unresolved_review_blocks_late_writes_without_changing_the_hold() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(),false,vec![]);
    let c = crew(&p);
    let up = upstream(|_| {
        let mut reply = sse_reply("");
        reply.extra = vec![("request-id","req_fixture_close_review")];
        reply
    });
    setup(&p,&c,json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base}]),json!({"monthlyBudgetMicros":100_000}));
    let mut body = claude_request(true);
    body["max_tokens"] = json!(1_000);
    let key = "p131-close-review:1";
    assert_eq!(run_call(&p,&c,&c.priya,key,&body).status,200);
    let end = Instant::now() + Duration::from_secs(5);
    let id = loop {
        let (_, log) = requests_of(&p,&c,&c.priya,"?run=p131-close-review");
        if let Some(row) = log["requests"].as_array().and_then(|r| r.iter().find(|r| r["reason"] == "usage_unconfirmed")) {
            break row["id"].as_str().unwrap().to_owned();
        }
        assert!(Instant::now() < end, "{log}");
        std::thread::sleep(Duration::from_millis(20));
    };
    let base = format!("/orgs/{}/gateway/requests/{id}",c.w.org);
    let review_path = format!("{base}/usage-review");
    let release_path = format!("{base}/usage-release");
    let booking_path = format!("{base}/usage-booking");
    let review = p.ok(p.get(&review_path,&c.w.op));
    let revision = review["updatedAt"].as_i64().unwrap();
    let held = review["heldMicros"].as_i64().unwrap();
    let close_path = |revision| format!("{base}/usage-review-closures/{revision}");
    let close_input = json!({"heldMicros":held,"providerReference":"req_fixture_close_review","confirmedCloseReview":true});
    let release = |rev:i64| json!({"reviewedUpdatedAt":rev,"heldMicros":held,"providerReference":"req_fixture_close_review",
        "evidenceReference":"case_close_review_release","confirmedNoCharge":true});
    let booking = |rev:i64| json!({"reviewedUpdatedAt":rev,"heldMicros":held,"providerReference":"req_fixture_close_review",
        "evidenceReference":"case_close_review_booking","confirmedUsageAndCost":true,"costMicros":25_000,"inputTokens":321,"outputTokens":0});
    // A read tells only what has been recorded at that instant. These writes can still be pending in transit.
    assert_eq!(p.get(&release_path,&c.w.op).0,404);
    assert_eq!(p.get(&booking_path,&c.w.op).0,404);
    let a = close_path(revision);
    assert_eq!(p.get(&a,&c.w.op).0,404);
    assert_eq!(p.get(&a,&c.priya).0,403);
    assert_eq!(p.post(&a,&c.priya,close_input.clone()).0,403);
    let mut wrong = close_input.clone(); wrong["heldMicros"] = json!(held + 1);
    assert_eq!(p.post(&a,&c.w.op,wrong.clone()).0,409);
    assert_eq!(p.ok(p.get(&review_path,&c.w.op)),review);
    let capacity = || p.ok(p.get(&format!("/orgs/{}/gateway",c.w.org),&c.priya))["usage"]["budgetCapacity"]["organization"].clone();
    let budget = capacity();
    assert_eq!(budget["unconfirmedMicros"],held);
    let closed = p.ok(p.post(&a,&c.w.op,close_input.clone()));
    let receipt = &closed["receipt"];
    assert_eq!(closed["changed"],true);
    assert_eq!(receipt["resolution"],"review_closed_hold_retained");
    assert_eq!(receipt["requestId"],id);
    assert_eq!(receipt["reviewedUpdatedAt"],revision);
    assert_eq!(receipt["heldMicros"],held);
    assert_eq!(receipt["closedBy"],p.ok(p.get("/me",&c.w.op))["user"]["id"]);
    let next = receipt["nextReviewedUpdatedAt"].as_i64().unwrap();
    assert!(next > revision);
    let repeat = p.ok(p.post(&a,&c.w.op,close_input.clone()));
    assert_eq!(repeat["changed"],false);
    assert_eq!(repeat["receipt"],*receipt);
    assert_eq!(p.post(&a,&c.w.op,wrong).0,409);
    assert_eq!(p.post(&release_path,&c.w.op,release(revision)).0,409);
    assert_eq!(p.post(&booking_path,&c.w.op,booking(revision)).0,409);
    assert_eq!(p.get(&booking_path,&c.w.op).0,404);
    assert_eq!(p.get(&release_path,&c.w.op).0,404);
    assert_eq!(capacity(),budget);
    assert_eq!(usage(&p,&c)["requests"],0);
    assert_eq!(p.ok(p.get(&review_path,&c.w.op))["updatedAt"],next);
    let replay = run_call(&p,&c,&c.priya,key,&body);
    assert_eq!(replay.status,409);
    assert_eq!(detail(&replay)["reason"],"usage_unconfirmed");
    assert_eq!(up.seen().len(),1);
    drop(p);

    let p = start_at(dir.path(),false,vec![]);
    assert_eq!(p.ok(p.get(&a,&c.w.op))["receipt"],*receipt);
    assert_eq!(p.post(&booking_path,&c.w.op,booking(revision)).0,409);
    let b = close_path(next);
    let (close_status, book_status) = std::thread::scope(|scope| {
        let close = scope.spawn(|| p.post(&b,&c.w.op,close_input.clone()).0);
        let book = scope.spawn(|| p.post(&booking_path,&c.w.op,booking(next)).0);
        (close.join().unwrap(),book.join().unwrap())
    });
    assert!(matches!((close_status,book_status),(200,409)|(409,200)));
    let expected_closures = if close_status == 200 {
        let later = p.ok(p.get(&b,&c.w.op))["receipt"]["nextReviewedUpdatedAt"].as_i64().unwrap();
        assert_eq!(p.post(&release_path,&c.w.op,release(next)).0,409);
        p.ok(p.post(&booking_path,&c.w.op,booking(later)));
        2
    } else {
        assert_eq!(p.get(&b,&c.w.op).0,404);
        assert_eq!(p.ok(p.get(&booking_path,&c.w.op))["receipt"]["reviewedUpdatedAt"],next);
        1
    };
    assert_eq!(p.ok(p.get(&a,&c.w.op))["receipt"],*receipt);
    assert_eq!(usage(&p,&c)["spentMicros"],25_000);
    assert_eq!(usage(&p,&c)["requests"],1);
    assert_eq!(up.seen().len(),1);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=gateway.usage_review_closed",c.w.org),&c.w.op));
    let entries = audit["entries"].as_array().or(audit["audit"].as_array()).or(audit["rows"].as_array()).unwrap();
    assert_eq!(entries.len(),expected_closures);
    assert!(!entries.iter().any(|entry| entry.to_string().contains("req_fixture_close_review")));
}

#[test]
fn booked_estimate_review_keeps_only_valid_private_provider_references() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(),false,vec![]);
    let c = crew(&p);
    let up = upstream(|req| {
        let kind = req.body["messages"][0]["content"].as_str().unwrap();
        let mut reply = match kind {
            "buffered" => json_reply(json!({"content":[{"text":"partial buffered reply"}]})),
            "anthropic" => sse_reply("event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":120}}}\n\n"),
            "confirmed" => json_reply(anthropic_ok()),
            _ => sse_reply("data: {\"choices\":[{\"delta\":{\"content\":\"partial output\"}}],\"usage\":null}\n\n"),
        };
        reply.extra = match kind {
            "buffered" => vec![("request-id","req_fixture_buffered_estimate")],
            "anthropic" => vec![("request-id","req_fixture_anthropic_estimate")],
            "openai" => vec![("x-request-id","req_fixture_openai_estimate")],
            "wrong-dialect" => vec![("request-id","req_fixture_wrong_dialect")],
            "duplicate" => vec![("x-request-id","req_fixture_first"),("x-request-id","req_fixture_second")],
            "secret" => vec![("x-request-id","req_fixture_demo-provider-key")],
            "confirmed" => vec![("request-id","req_fixture_confirmed")],
            _ => vec![],
        };
        reply
    });
    setup(&p,&c,json!([{"kind":"anthropic","secret":ANTHROPIC_KEY,"baseUrl":up.base},
        {"kind":"openai","secret":"demo-provider-key","baseUrl":up.base}]),json!({"monthlyBudgetMicros":200_000}));
    let mut snapshots = vec![];
    let mut total = 0;
    let cases = [
        ("buffered",Some("req_fixture_buffered_estimate")),
        ("anthropic",Some("req_fixture_anthropic_estimate")),
        ("openai",Some("req_fixture_openai_estimate")),
        ("wrong-dialect",None),("duplicate",None),("secret",None),("missing",None),("confirmed",None),
    ];
    for (kind, expected) in cases {
        let run = format!("p132-{kind}");
        let key = format!("{run}:1");
        let (protocol, model) = if matches!(kind,"anthropic"|"buffered"|"confirmed") {
            ("messages", claude_request(false)["model"].as_str().unwrap().to_owned())
        } else { ("chat/completions","gpt-4o".into()) };
        let body = json!({"model":model,"stream":!matches!(kind,"buffered"|"confirmed"),"max_tokens":1_000,
            "messages":[{"role":"user","content":kind}]});
        let endpoint = format!("/orgs/{}/gateway/v1/{protocol}",c.w.org);
        let authorization = auth(&c.priya);
        let reply = raw_post(&p,&endpoint,&[("Authorization",&authorization),("X-Mini-Workspace",&c.w.eng),("Idempotency-Key",&key)],&body);
        assert_eq!(reply.status,200,"{kind}: {}",reply.text);
        assert!(!reply.headers.contains("req_fixture_"));
        let end = Instant::now() + Duration::from_secs(5);
        let row = loop {
            let (_, log) = requests_of(&p,&c,&c.w.op,&format!("?run={run}"));
            assert!(!log.to_string().contains("req_fixture_"));
            if let Some(row) = log["requests"].as_array().and_then(|r| r.iter().find(|r| r["state"] == "allowed")) {
                break row.clone();
            }
            assert!(Instant::now() < end,"{log}");
            std::thread::sleep(Duration::from_millis(20));
        };
        total += row["costMicros"].as_i64().unwrap();
        let id = row["id"].as_str().unwrap();
        let route = format!("/orgs/{}/gateway/requests/{id}/estimate-review",c.w.org);
        if kind == "confirmed" {
            assert_eq!(p.get(&route,&c.w.op).0,404);
            let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
            let count: i64 = db.query_row("SELECT count(*) FROM org_gateway_usage_review_refs WHERE request_id = ?1",[id],|r| r.get(0)).unwrap();
            assert_eq!(count,0);
            continue;
        }
        assert_eq!(p.get(&route,&c.priya).0,403);
        let review = p.ok(p.get(&route,&c.w.op));
        assert_eq!(review["requestId"],id);
        assert_eq!(review["usageStatus"],"booked_estimate");
        assert_eq!(review["workspaceId"],c.w.eng);
        assert_eq!(review["providerReference"].as_str(),expected,"{kind}: {review}");
        for field in ["inputTokens","outputTokens","costMicros"] { assert_eq!(review[field],row[field]); }
        let (month,day) = mini_portal::service::gateway::month_and_day(review["settledAt"].as_i64().unwrap());
        assert_eq!(review["billingMonth"],month);
        assert_eq!(review["billingDay"],day);
        assert_eq!(reconcile(&p,&c,&c.priya,json!({"runId":run}))["verdict"],"estimated");
        assert_eq!(p.get(&route.replace("estimate-review","usage-review"),&c.w.op).0,404);
        snapshots.push((route,review));
    }
    assert_eq!(usage(&p,&c)["spentMicros"],total);
    assert_eq!(usage(&p,&c)["requests"],cases.len());
    drop(p);
    let p = start_at(dir.path(),false,vec![]);
    for (route,review) in &snapshots { assert_eq!(p.ok(p.get(route,&c.w.op)),*review); }
    assert_eq!(usage(&p,&c)["spentMicros"],total);
    assert_eq!(usage(&p,&c)["requests"],cases.len());
    assert_eq!(up.seen().len(),cases.len());
    let submitted = |r:&Value, after:Value| json!({
        "settledAt":r["settledAt"],"providerReference":r["providerReference"],
        "before":{"inputTokens":r["inputTokens"],"outputTokens":r["outputTokens"],"costMicros":r["costMicros"]},
        "after":after,"confirmedUsageAndCost":true,"evidenceReference":"case_fixture_correct_estimate",
    });
    let after_zero = json!({"inputTokens":0,"outputTokens":0,"costMicros":0});
    let (view,review) = &snapshots[0];
    let route = view.replace("estimate-review","estimate-correction");
    let input = submitted(review,after_zero.clone());
    assert_eq!(p.get(&route,&c.w.op).0,404);
    assert_eq!(p.post(&route,&c.priya,input.clone()).0,403);
    assert_eq!(p.get(&route,&c.priya).0,403);
    let mut stale = input.clone();
    stale["before"]["costMicros"] = json!(review["costMicros"].as_i64().unwrap()+1);
    assert_eq!(p.post(&route,&c.w.op,stale).0,409);
    let mut missing = input.clone(); missing["after"].as_object_mut().unwrap().remove("outputTokens");
    assert!(p.post(&route,&c.w.op,missing).0 >= 400);
    let (unlinked,unlinked_review) = &snapshots[3];
    let mut fake = submitted(unlinked_review,after_zero.clone());
    fake["providerReference"] = json!("req_fixture_guessed");
    assert_eq!(p.post(&unlinked.replace("estimate-review","estimate-correction"),&c.w.op,fake).0,409);
    let (a,b) = std::thread::scope(|scope| {
        let a = scope.spawn(|| p.ok(p.post(&route,&c.w.op,input.clone())));
        let b = scope.spawn(|| p.ok(p.post(&route,&c.w.op,input.clone())));
        (a.join().unwrap(),b.join().unwrap())
    });
    assert_ne!(a["changed"],b["changed"]);
    assert_eq!(a["receipt"],b["receipt"]);
    assert_eq!(a["receipt"]["billingDay"],review["billingDay"]);
    assert_eq!(a["receipt"]["after"],after_zero);
    assert_eq!(a["receipt"]["requesterId"],p.ok(p.get("/me",&c.priya))["user"]["id"]);
    assert_eq!(a["receipt"]["before"]["costMicros"],review["costMicros"]);
    assert_eq!(p.get(view,&c.w.op).0,404);
    assert_eq!(reconcile(&p,&c,&c.priya,json!({"runId":"p132-buffered","inputTokens":0,"outputTokens":0,"requests":1}))["verdict"],"match");
    let (_,log) = requests_of(&p,&c,&c.w.op,"?run=p132-buffered");
    assert!(!log.to_string().contains("case_fixture_correct_estimate"));
    assert!(!log.to_string().contains("req_fixture_buffered_estimate"));
    let expected_total = total - review["costMicros"].as_i64().unwrap();
    assert_eq!(usage(&p,&c)["spentMicros"],expected_total);
    assert_eq!(usage(&p,&c)["requests"],cases.len());
    let (view2,review2) = &snapshots[1];
    let route2 = view2.replace("estimate-review","estimate-correction");
    let above = review2["costMicros"].as_i64().unwrap() + 5_000;
    p.ok(p.post(&route2,&c.w.op,submitted(review2,json!({"inputTokens":12,"outputTokens":40,"costMicros":above}))));
    assert_eq!(usage(&p,&c)["spentMicros"],expected_total+5_000);
    assert_eq!(usage(&p,&c)["requests"],cases.len());
    let id = "legacy-period-p132";
    let historical = mini_contract::now_ms() - 45 * 86_400_000;
    let (month, day) = mini_portal::service::gateway::month_and_day(historical);
    let old_totals = mini_portal::model::UsageTotals { input_tokens:3, output_tokens:4, cost_micros:2_000, requests:1 };
    let actor = p.ok(p.get("/me",&c.priya))["user"]["id"].as_str().unwrap().to_owned();
    p.portal.as_ref().unwrap().state().store.write_blocking(|tx| {
        tx.gateway_request_insert(&mini_portal::model::GatewayRequestRow {
            id:id.into(), org_id:c.w.org.clone(), workspace_id:c.w.eng.clone(), user_id:actor.clone(),
            state:"allowed".into(), reason:Some("usage_estimated".into()), model:"gpt-4o".into(), provider_kind:"openai".into(),
            at:historical, updated_at:historical, usage:old_totals, ..Default::default()
        })?;
        tx.gateway_note_usage_reference(id,"req_fixture_previous_period")?;
        // Deliberately leave the aggregate missing for the first correction; all attempted changes must roll back.
        Ok(())
    }).unwrap();
    let base = format!("/orgs/{}/gateway/requests/{id}",c.w.org);
    let old = p.ok(p.get(&format!("{base}/estimate-review"),&c.w.op));
    let old_route = format!("{base}/estimate-correction");
    let old_input = submitted(&old,json!({"inputTokens":10,"outputTokens":0,"costMicros":1_000}));
    assert_eq!(p.post(&old_route,&c.w.op,old_input.clone()).0,409);
    assert_eq!(p.get(&old_route,&c.w.op).0,404);
    assert_eq!(p.ok(p.get(&format!("{base}/estimate-review"),&c.w.op)),old);
    p.portal.as_ref().unwrap().state().store.write_blocking(|tx|
        tx.gateway_usage_record(&c.w.org,&c.w.eng,&actor,&month,&day,&old_totals)).unwrap();
    let corrected = p.ok(p.post(&old_route,&c.w.op,old_input));
    assert_eq!(corrected["receipt"]["billingMonth"],month);
    assert_eq!(corrected["receipt"]["billingDay"],day);
    assert_eq!(usage(&p,&c)["spentMicros"],expected_total+5_000);
    assert_eq!(usage(&p,&c)["requests"],cases.len());
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    let previous: (i64,i64,i64,i64) = db.query_row(
        "SELECT input_tokens, output_tokens, cost_micros, requests_count FROM org_gateway_usage WHERE org_id=?1 AND workspace_id=?2 AND user_id=?3 AND month_ym=?4 AND day_ymd=?5",
        [&c.w.org,&c.w.eng,&actor,&month,&day],|r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).unwrap();
    assert_eq!(previous,(10,0,1_000,1));
    drop(db);
    let openai_reference = snapshots[2].1["providerReference"].as_str().unwrap();
    let seed_hold = |id:&str, kind:&str, reference:&str| {
        p.portal.as_ref().unwrap().state().store.write_blocking(|tx| {
            let now = mini_contract::now_ms();
            tx.gateway_request_insert(&mini_portal::model::GatewayRequestRow {
                id:id.into(), org_id:c.w.org.clone(), workspace_id:c.w.eng.clone(), user_id:actor.clone(),
                state:"waiting".into(), provider_kind:kind.into(),
                at:now, updated_at:now, usage:mini_portal::model::UsageTotals {cost_micros:3_000,..Default::default()}, ..Default::default()
            })?;
            tx.gateway_note_usage_unconfirmed(id,now,Some(reference))
        }).unwrap();
        let base = format!("/orgs/{}/gateway/requests/{id}",c.w.org);
        let r = p.ok(p.get(&format!("{base}/usage-review"),&c.w.op));
        let input = json!({"reviewedUpdatedAt":r["updatedAt"],"heldMicros":r["heldMicros"],"providerReference":reference,
            "evidenceReference":"case_fixture_collision","confirmedUsageAndCost":true,"costMicros":1_100,"inputTokens":1,"outputTokens":0});
        (base, input)
    };
    let (hold, evidence) = seed_hold("p132-hold-after-estimate","anthropic","req_fixture_buffered_estimate");
    assert_eq!(p.post(&format!("{hold}/usage-booking"),&c.w.op,evidence).0,409);
    assert_eq!(p.ok(p.get(&format!("{hold}/usage-review"),&c.w.op))["heldMicros"],3_000);
    let (hold, evidence) = seed_hold("p132-hold-before-estimate","openai",openai_reference);
    p.ok(p.post(&format!("{hold}/usage-booking"),&c.w.op,evidence));
    let (view3,review3) = &snapshots[2];
    let blocked = view3.replace("estimate-review","estimate-correction");
    assert_eq!(p.post(&blocked,&c.w.op,submitted(review3,after_zero)).0,409);
    assert_eq!(p.ok(p.get(view3,&c.w.op)),*review3);
    assert_eq!(p.get(&blocked,&c.w.op).0,404);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=gateway.usage_estimate_corrected",c.w.org),&c.w.op));
    let entries = audit["entries"].as_array().or(audit["audit"].as_array()).or(audit["rows"].as_array()).unwrap();
    assert_eq!(entries.len(),3);
    assert!(!entries.iter().any(|entry| entry.to_string().contains("case_fixture_") || entry.to_string().contains("req_fixture_")));

    drop(p);
    let p = start_at(dir.path(),false,vec![]);
    assert_eq!(p.ok(p.get(&route,&c.w.op))["receipt"],a["receipt"]);
    assert_eq!(p.ok(p.get(&old_route,&c.w.op))["receipt"],corrected["receipt"]);
    assert_eq!(up.seen().len(),cases.len());

}
