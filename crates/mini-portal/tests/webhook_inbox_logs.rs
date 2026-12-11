//! A webhook inbox keeps what it was sent out of the portal's log and out of every refusal: neither a delivery's body
//! nor the owner's verify token is ever written to `tracing` (at any level) or sent back in an error.
//!
//! One test in a binary of its own: it installs the process-wide `tracing` subscriber, which sees every thread of the
//! portal's runtime.

mod common;
use common::*;
use base64::Engine;
use mini_portal::ratelimit::{Bucket, RateLimits};
use mini_portal::service::webhook_inbox::{Limits, MAX_BODY_BYTES};
use serde_json::json;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tracing::span::{Attributes, Id, Record};

/// Everything any event or span records, at every level, as text.
struct Capture(Arc<Mutex<String>>);

struct Sink<'a>(&'a Mutex<String>);

impl tracing::field::Visit for Sink<'_> {
    fn record_debug(&mut self, field: &tracing::field::Field, value: &dyn std::fmt::Debug) {
        let mut log = self.0.lock().unwrap_or_else(|e| e.into_inner());
        log.push_str(&format!("{}={value:?}\n", field.name()));
    }
}

impl tracing::Subscriber for Capture {
    fn enabled(&self, _: &tracing::Metadata<'_>) -> bool {
        true
    }
    fn new_span(&self, attrs: &Attributes<'_>) -> Id {
        attrs.record(&mut Sink(&self.0));
        Id::from_u64(1)
    }
    fn record(&self, _: &Id, values: &Record<'_>) {
        values.record(&mut Sink(&self.0));
    }
    fn record_follows_from(&self, _: &Id, _: &Id) {}
    fn event(&self, event: &tracing::Event<'_>) {
        event.record(&mut Sink(&self.0));
    }
    fn enter(&self, _: &Id) {}
    fn exit(&self, _: &Id) {}
}

const VERIFY: &str = "VERIFY-TOKEN-CANARY-5d41c0ffee";
const WRONG_VERIFY: &str = "WRONG-TOKEN-CANARY-77aa01bb22";
const BODY: &[u8] = b"BODY-CANARY-93f1 {\"from\":\"+15550100\",\"text\":\"private words\"}";

#[test]
fn neither_the_body_nor_the_verify_token_reaches_the_log_or_an_error() {
    let log = Arc::new(Mutex::new(String::new()));
    tracing::subscriber::set_global_default(Capture(log.clone())).expect("the only subscriber in this process");

    let p = start();
    let c = crew(&p);
    let origin = p.base.trim_end_matches("/portal/v1").to_string();
    // Every answer that is not the owner's own drain: what a stranger, a colleague or a broken host is told.
    let mut answers: Vec<String> = Vec::new();
    let mut public = |method: &str, path: &str, body: &[u8], headers: &[(&str, &str)]| -> u16 {
        let url = format!("{origin}{path}");
        let res = if method == "GET" {
            p.agent.get(&url).call()
        } else {
            let mut r = p.agent.post(&url);
            for (k, v) in headers {
                r = r.header(*k, *v);
            }
            r.send(body)
        }
        .expect("request");
        let status = res.status().as_u16();
        let headers = format!("{:?}", res.headers());
        answers.push(format!("{status} {headers} {}", String::from_utf8_lossy(&res.into_body().read_to_vec().unwrap())));
        status
    };

    let created = p.ok(p.post("/me/webhook-inboxes", &c.rahul, json!({"label": "WhatsApp", "verifyToken": VERIFY})));
    let (id, path) = (created["inbox"]["id"].as_str().unwrap().to_string(), created["path"].as_str().unwrap().to_string());
    let mut owner_errors = vec![created.to_string()];

    // Accepted, verified, and every way of being refused.
    let signed = [("content-type", "application/json"), ("x-hub-signature-256", "sha256=SIGNATURE-CANARY-0b1c")];
    assert_eq!(public("POST", &path, BODY, &signed), 200);
    assert_eq!(public("GET", &format!("{path}?hub.mode=subscribe&hub.verify_token={VERIFY}&hub.challenge=42"), b"", &[]), 200);
    assert_eq!(public("GET", &format!("{path}?hub.mode=subscribe&hub.verify_token={WRONG_VERIFY}&hub.challenge=42"), b"", &[]), 403);
    assert_eq!(public("GET", &format!("/portal/v1/hooks/nobody?hub.mode=subscribe&hub.verify_token={VERIFY}&hub.challenge=42"), b"", &[]), 403);
    assert_eq!(public("POST", "/portal/v1/hooks/nobody", BODY, &signed), 200);
    let mut over = BODY.to_vec();
    over.resize(MAX_BODY_BYTES + 1, b'x');
    assert_eq!(public("POST", &path, &over, &signed), 413);
    let state = p.portal.as_ref().unwrap().state();
    state.set_webhook_inbox_limits(Limits { max_deliveries: 1, ..Limits::default() });
    assert_eq!(public("POST", &path, BODY, &signed), 503);
    state.set_rate_limits(RateLimits { webhook_inbox: Bucket::new(1, Duration::from_secs(60)), ..RateLimits::default() });
    assert_eq!(public("POST", &path, BODY, &signed), 503, "the one request of the new budget, to an inbox still full");
    assert_eq!(public("POST", &path, BODY, &signed), 429);
    assert_eq!(public("GET", &format!("{path}?hub.mode=subscribe&hub.verify_token={VERIFY}&hub.challenge=42"), b"", &[]), 429);

    // The owner's side: refusals of a colleague, of bad input, of a bad acknowledgement, and the sweep.
    for (status, body) in [
        p.post("/me/webhook-inboxes", &c.rahul, json!({"verifyToken": &VERIFY[..12]})),
        p.post("/me/webhook-inboxes", &c.rahul, json!({"verifyToken": VERIFY, "label": "x".repeat(200)})),
        p.post("/me/webhook-inboxes", &c.rahul, json!({"verifyToken": {"nested": VERIFY}})),
        p.get(&format!("/me/webhook-inboxes/{id}/deliveries"), &c.priya),
        p.post(&format!("/me/webhook-inboxes/{id}/ack"), &c.priya, json!({"upTo": 1})),
        p.post(&format!("/me/webhook-inboxes/{id}/ack"), &c.rahul, json!({"upTo": 99})),
        p.delete(&format!("/me/webhook-inboxes/{id}"), &c.priya),
    ] {
        assert!((400..500).contains(&status), "{status} {body}");
        owner_errors.push(body.to_string());
    }
    let listed = p.ok(p.get("/me/webhook-inboxes", &c.rahul));
    owner_errors.push(listed.to_string());
    // Deleting one that holds a delivery, then the sweep dropping what is left (which also ends the sessions).
    let doomed = p.ok(p.post("/me/webhook-inboxes", &c.rahul, json!({"verifyToken": VERIFY})));
    assert_eq!(public("POST", doomed["path"].as_str().unwrap(), BODY, &signed), 200);
    p.ok(p.delete(&format!("/me/webhook-inboxes/{}", doomed["inbox"]["id"].as_str().unwrap()), &c.rahul));
    let later = mini_portal::mini_contract::now_ms() + 30 * 24 * 3600 * 1000;
    p.rt.block_on(mini_portal::sweep::run_once(&state.store, later));

    // The capture is real: it sees what the portal's own runtime threads log.
    p.rt.block_on(async { tokio::spawn(async { tracing::warn!(note = "LOG-CAPTURE-WORKS", "canary") }).await }).unwrap();
    drop(p);
    let log = log.lock().unwrap().clone();
    assert!(log.contains("LOG-CAPTURE-WORKS"), "nothing was captured");

    let body_b64 = base64::engine::general_purpose::STANDARD.encode(BODY);
    let key = path.strip_prefix("/portal/v1/hooks/").unwrap();
    for secret in ["BODY-CANARY", "private words", "+15550100", &body_b64[..24], VERIFY, WRONG_VERIFY, "SIGNATURE-CANARY", key] {
        assert!(!log.contains(secret), "{secret:?} is in the portal's log");
    }
    for secret in ["BODY-CANARY", "private words", &body_b64[..24], VERIFY, WRONG_VERIFY, "SIGNATURE-CANARY"] {
        for answer in answers.iter().chain(&owner_errors) {
            assert!(!answer.contains(secret), "{secret:?} was sent back: {answer}");
        }
    }
}
