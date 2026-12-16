//! Webhook inboxes (`service::webhook_inbox`, docs/PORTAL_API.md § Webhook inboxes): the portal accepts a third
//! party's webhooks at a public address on behalf of a host that has none, and the owner's host drains them.
//!
//! The public address is hostile input, so most of these are refusals: wrong owner, colleague, oversized, over rate,
//! wrong verify token, unknown id, someone else's acknowledgement, a replayed acknowledgement, a header off the list.

use crate::common;
use base64::Engine;
use common::*;
use mini_portal::ratelimit::{Bucket, RateLimits};
use mini_portal::service::webhook_inbox::{Limits, MAX_AGE_MS, MAX_BODY_BYTES, MAX_INBOXES_PER_ACCOUNT, MAX_KEEP_ALIVE_BODY_BYTES, STORED_HEADERS};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const VERIFY: &str = "owner-chosen-verify-token-7f3a";

struct Raw {
    status: u16,
    body: Vec<u8>,
    content_type: String,
    retry_after: Option<String>,
}

impl Raw {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

fn origin(p: &TestPortal) -> String {
    p.base.trim_end_matches("/portal/v1").to_string()
}

fn raw(res: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Raw {
    let res = res.expect("request");
    let header = |name: &str| res.headers().get(name).and_then(|v| v.to_str().ok()).map(String::from);
    let (status, content_type, retry_after) = (res.status().as_u16(), header("content-type").unwrap_or_default(), header("retry-after"));
    Raw { status, content_type, retry_after, body: res.into_body().with_config().limit(64 * 1024 * 1024).read_to_vec().unwrap() }
}

/// What the third party does: no credentials, raw bytes.
fn hook_post(p: &TestPortal, path: &str, body: &[u8], headers: &[(&str, &str)]) -> Raw {
    let mut r = p.agent.post(&format!("{}{path}", origin(p)));
    for (k, v) in headers {
        r = r.header(*k, *v);
    }
    raw(r.send(body))
}

fn hook_get(p: &TestPortal, path_and_query: &str) -> Raw {
    raw(p.agent.get(&format!("{}{path_and_query}", origin(p))).call())
}

/// A new inbox of `token`'s account: `(id, public path)`.
fn inbox(p: &TestPortal, token: &str) -> (String, String) {
    let v = p.ok(p.post("/me/webhook-inboxes", token, json!({"label": "WhatsApp", "verifyToken": VERIFY})));
    (v["inbox"]["id"].as_str().unwrap().to_string(), v["path"].as_str().unwrap().to_string())
}

fn inbox_ids(listed: &Value) -> Vec<String> {
    listed["inboxes"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap().to_string()).collect()
}

fn drain(p: &TestPortal, token: &str, id: &str) -> Vec<Value> {
    p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries"), token))["deliveries"].as_array().unwrap().clone()
}

fn seqs(deliveries: &[Value]) -> Vec<i64> {
    deliveries.iter().map(|d| d["seq"].as_i64().unwrap()).collect()
}

fn body_of(delivery: &Value) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD.decode(delivery["bodyBase64"].as_str().unwrap()).unwrap()
}

fn state(p: &TestPortal) -> &mini_portal::PortalState {
    p.portal.as_ref().unwrap().state()
}

#[test]
fn an_inbox_is_its_owners_alone() {
    let p = start();
    let c = crew(&p);
    let created = p.ok(p.post("/me/webhook-inboxes", &c.rahul, json!({"label": "WhatsApp", "verifyToken": VERIFY})));
    let id = created["inbox"]["id"].as_str().unwrap().to_string();
    let path = created["path"].as_str().unwrap().to_string();
    // 32 random bytes from the portal's token helper, base64url: well over 128 bits.
    let key = path.strip_prefix("/portal/v1/hooks/").expect("public path");
    assert_eq!(key.len(), 43, "{path}");
    assert_eq!(created["url"], Value::Null, "no public URL was configured, so only the path is known");
    assert_eq!(created["inbox"]["label"], "WhatsApp");
    assert!(!created.to_string().contains(VERIFY), "the verify token is never sent back");

    assert_eq!(hook_post(&p, &path, b"hello", &[]).status, 200);
    let mine = p.ok(p.get("/me/webhook-inboxes", &c.rahul));
    assert_eq!(inbox_ids(&mine), vec![id.clone()]);
    assert_eq!(mine["inboxes"][0]["pending"], 1);
    assert!(!mine.to_string().contains(key), "the public address is shown once, when the inbox is made");

    // A colleague in the same workspace, its admin, the org owner (who is also the portal operator) and a guest.
    for other in [&c.priya, &c.w.op, &c.lena, &c.outsider] {
        assert_eq!(inbox_ids(&p.ok(p.get("/me/webhook-inboxes", other))), Vec::<String>::new());
        assert_eq!(p.get(&format!("/me/webhook-inboxes/{id}/deliveries"), other).0, 404);
        assert_eq!(p.post(&format!("/me/webhook-inboxes/{id}/ack"), other, json!({"upTo": 1})).0, 404);
        assert_eq!(p.delete(&format!("/me/webhook-inboxes/{id}"), other).0, 404);
    }
    // No token at all.
    assert_eq!(p.call("GET", "/me/webhook-inboxes", None, None).0, 401);
    assert_eq!(p.call("POST", "/me/webhook-inboxes", None, Some(json!({"verifyToken": VERIFY}))).0, 401);
    assert_eq!(p.call("GET", &format!("/me/webhook-inboxes/{id}/deliveries"), None, None).0, 401);
    assert_eq!(p.call("POST", &format!("/me/webhook-inboxes/{id}/ack"), None, Some(json!({"upTo": 1}))).0, 401);
    assert_eq!(p.call("DELETE", &format!("/me/webhook-inboxes/{id}"), None, None).0, 401);

    // None of that touched it.
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![1]);
    p.ok(p.delete(&format!("/me/webhook-inboxes/{id}"), &c.rahul));
    assert_eq!(inbox_ids(&p.ok(p.get("/me/webhook-inboxes", &c.rahul))), Vec::<String>::new());
    assert_eq!(p.get(&format!("/me/webhook-inboxes/{id}/deliveries"), &c.rahul).0, 404);
}

#[test]
fn an_account_holds_a_few_inboxes() {
    let p = start();
    let c = crew(&p);
    for _ in 0..MAX_INBOXES_PER_ACCOUNT {
        inbox(&p, &c.rahul);
    }
    let (status, body) = p.post("/me/webhook-inboxes", &c.rahul, json!({"verifyToken": VERIFY}));
    assert_eq!(status, 409, "{body}");
    assert_eq!(body["error"]["detail"]["code"], "webhook_inbox_limit");
    assert_eq!(p.ok(p.get("/me/webhook-inboxes", &c.rahul))["inboxes"].as_array().unwrap().len(), MAX_INBOXES_PER_ACCOUNT);
    // One person's count is not another's, and deleting one makes room.
    let (other, _) = inbox(&p, &c.priya);
    assert!(!other.is_empty());
    let first = inbox_ids(&p.ok(p.get("/me/webhook-inboxes", &c.rahul)))[0].clone();
    p.ok(p.delete(&format!("/me/webhook-inboxes/{first}"), &c.rahul));
    inbox(&p, &c.rahul);
}

#[test]
fn creating_needs_a_real_verify_token_and_never_echoes_it() {
    let p = start();
    let c = crew(&p);
    let long = "v".repeat(257);
    for bad in [json!({}), json!({"verifyToken": 7}), json!({"verifyToken": "short-secret"}), json!({"verifyToken": long}), json!({"verifyToken": "has\ncontrol-characters-in-it"})] {
        let (status, body) = p.post("/me/webhook-inboxes", &c.rahul, bad.clone());
        assert_eq!(status, 400, "{bad}");
        if let Some(sent) = bad["verifyToken"].as_str() {
            assert!(!body.to_string().contains(sent), "{body}");
        }
    }
    let (status, _) = p.post("/me/webhook-inboxes", &c.rahul, json!({"verifyToken": VERIFY, "label": "x".repeat(81)}));
    assert_eq!(status, 400);
    assert_eq!(inbox_ids(&p.ok(p.get("/me/webhook-inboxes", &c.rahul))), Vec::<String>::new());
}

#[test]
fn the_verification_handshake_answers_the_challenge_only_to_the_right_token() {
    let p = start();
    let c = crew(&p);
    let (_, path) = inbox(&p, &c.rahul);
    let ok = hook_get(&p, &format!("{path}?hub.mode=subscribe&hub.verify_token={VERIFY}&hub.challenge=1158201444"));
    assert_eq!((ok.status, ok.text().as_str()), (200, "1158201444"));
    assert!(ok.content_type.starts_with("text/plain"), "{}", ok.content_type);

    let unknown = "/portal/v1/hooks/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    let refused = [
        format!("{path}?hub.mode=subscribe&hub.verify_token=not-the-owners-token-000&hub.challenge=1"),
        format!("{path}?hub.mode=subscribe&hub.verify_token={}&hub.challenge=1", &VERIFY[..VERIFY.len() - 1]),
        format!("{path}?hub.mode=subscribe&hub.verify_token=&hub.challenge=1"),
        format!("{path}?hub.mode=subscribe&hub.challenge=1"),
        format!("{path}?hub.mode=unsubscribe&hub.verify_token={VERIFY}&hub.challenge=1"),
        format!("{path}?hub.verify_token={VERIFY}&hub.challenge=1"),
        format!("{path}?hub.mode=subscribe&hub.verify_token={VERIFY}"),
        format!("{path}?hub.mode=subscribe&hub.verify_token={VERIFY}&hub.challenge={}", "9".repeat(257)),
        path.clone(),
        format!("{unknown}?hub.mode=subscribe&hub.verify_token={VERIFY}&hub.challenge=1"),
    ];
    let mut answers = std::collections::BTreeSet::new();
    for url in &refused {
        let r = hook_get(&p, url);
        assert_eq!(r.status, 403, "{url}");
        assert!(!r.text().contains(VERIFY) && !r.text().contains("not-the-owners-token"), "{}", r.text());
        answers.insert(r.body);
    }
    assert_eq!(answers.len(), 1, "an unknown inbox and a wrong token are told apart by nothing");
}

#[test]
fn bodies_round_trip_byte_for_byte_and_only_listed_headers_are_kept() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    // Every byte value, then sequences that are not UTF-8, a NUL, CRLF and a trailing newline.
    let mut body: Vec<u8> = (0u8..=255).collect();
    body.extend_from_slice(b"\xff\xfe\xc3\x28\xed\xa0\x80\x00\r\n{\"entry\":[]}\n");
    let secret = b"the app secret only the host holds";
    let signature = format!("sha256={}", mini_portal::crypto::hmac_sha256(secret, &body));
    let sent = hook_post(
        &p,
        &path,
        &body,
        &[
            ("content-type", "application/json; charset=utf-8"),
            ("x-hub-signature-256", &signature),
            ("x-hub-signature", "sha1=0000"),
            ("authorization", "Bearer someone-elses-credential"),
            ("cookie", "session=abc"),
            ("x-forwarded-for", "203.0.113.9"),
            ("x-evil", "kept-nowhere"),
        ],
    );
    assert_eq!((sent.status, sent.body.len()), (200, 0));
    let got = drain(&p, &c.rahul, &id);
    assert_eq!(got.len(), 1);
    let d = &got[0];
    assert_eq!(body_of(d), body, "the host verifies an HMAC over these bytes");
    assert_eq!(d["bodyBytes"], body.len());
    assert!(d["receivedAt"].as_i64().unwrap() > 0);
    let headers = d["headers"].as_object().unwrap();
    assert_eq!(headers.keys().map(String::as_str).collect::<Vec<_>>(), vec!["content-type", "x-hub-signature-256"]);
    assert!(headers.keys().all(|k| STORED_HEADERS.contains(&k.as_str())));
    assert_eq!(headers["content-type"], "application/json; charset=utf-8");
    // What the host does with it: the signature it was sent checks out over the bytes it was given.
    let claimed = headers["x-hub-signature-256"].as_str().unwrap().strip_prefix("sha256=").unwrap();
    assert_eq!(claimed, mini_portal::crypto::hmac_sha256(secret, &body_of(d)));

    // A listed header that is too long to be one is dropped, not cut: a cut signature would only mislead.
    assert_eq!(hook_post(&p, &path, b"x", &[("x-hub-signature-256", &"a".repeat(600))]).status, 200);
    // An empty body is a delivery too, and no headers is an empty object.
    assert_eq!(hook_post(&p, &path, b"", &[]).status, 200);
    let got = drain(&p, &c.rahul, &id);
    assert_eq!(seqs(&got), vec![1, 2, 3]);
    assert_eq!(got[1]["headers"], json!({}));
    assert_eq!((body_of(&got[2]), got[2]["headers"].clone()), (vec![], json!({})));
}

#[test]
fn deliveries_stay_in_order_until_acknowledged() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    let ack = |up_to: i64| p.post(&format!("/me/webhook-inboxes/{id}/ack"), &c.rahul, json!({"upTo": up_to}));
    for n in 1..=3 {
        assert_eq!(hook_post(&p, &path, format!("m{n}").as_bytes(), &[]).status, 200);
    }
    let first = drain(&p, &c.rahul, &id);
    assert_eq!(seqs(&first), vec![1, 2, 3]);
    assert_eq!(first.iter().map(body_of).collect::<Vec<_>>(), vec![b"m1".to_vec(), b"m2".to_vec(), b"m3".to_vec()]);
    // The host crashed before it processed them: asking again gives the same deliveries.
    assert_eq!(drain(&p, &c.rahul, &id), first);

    let acked = p.ok(ack(2));
    assert_eq!((acked["acked"].as_i64(), acked["ackedSeq"].as_i64()), (Some(2), Some(2)));
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![3]);
    // The acknowledgement's answer was lost and the host sends it again, or sends an older one: nothing more goes.
    for replay in [2, 1, 0] {
        let again = p.ok(ack(replay));
        assert_eq!((again["acked"].as_i64(), again["ackedSeq"].as_i64()), (Some(0), Some(2)), "upTo {replay}");
    }
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![3]);

    // A sequence the inbox never gave out acknowledges nothing (it would otherwise swallow what arrives next).
    for bad in [json!({"upTo": 4}), json!({"upTo": i64::MAX}), json!({"upTo": -1}), json!({"upTo": "3"}), json!({})] {
        assert_eq!(p.post(&format!("/me/webhook-inboxes/{id}/ack"), &c.rahul, bad.clone()).0, 400, "{bad}");
    }
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![3]);

    // Numbers only go up: an acknowledged one is never given to a later delivery.
    assert_eq!(hook_post(&p, &path, b"m4", &[]).status, 200);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![3, 4]);
    p.ok(ack(4));
    assert_eq!(drain(&p, &c.rahul, &id), Vec::<Value>::new());
    assert_eq!(hook_post(&p, &path, b"m5", &[]).status, 200);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![5]);

    // A page is the oldest first, and says when there is more.
    assert_eq!(hook_post(&p, &path, b"m6", &[]).status, 200);
    let page = p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?limit=1"), &c.rahul));
    assert_eq!((seqs(page["deliveries"].as_array().unwrap()), page["more"].as_bool()), (vec![5], Some(true)));
}

#[test]
fn someone_elses_acknowledgement_removes_nothing() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    let (priyas, _) = inbox(&p, &c.priya);
    assert_eq!(hook_post(&p, &path, b"for rahul", &[]).status, 200);
    assert_eq!(p.post(&format!("/me/webhook-inboxes/{id}/ack"), &c.priya, json!({"upTo": 1})).0, 404);
    // Her own inbox has given out no sequence, so the same number is refused there and reaches nobody else's.
    assert_eq!(p.post(&format!("/me/webhook-inboxes/{priyas}/ack"), &c.priya, json!({"upTo": 1})).0, 400);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![1]);
}

/// The answer to an acknowledgement of `up_to`: `(status, detail.code, detail.readSeq, acked)`.
fn try_ack(p: &TestPortal, token: &str, id: &str, up_to: i64) -> (u16, Option<String>, Option<i64>, Option<i64>) {
    let (status, body) = p.post(&format!("/me/webhook-inboxes/{id}/ack"), token, json!({"upTo": up_to}));
    let detail = &body["error"]["detail"];
    (status, detail["code"].as_str().map(str::to_string), detail["readSeq"].as_i64(), body["acked"].as_i64())
}

fn past_read(read_seq: i64) -> (u16, Option<String>, Option<i64>, Option<i64>) {
    (400, Some("ack_past_read".to_string()), Some(read_seq), None)
}

fn acked(n: i64) -> (u16, Option<String>, Option<i64>, Option<i64>) {
    (200, None, None, Some(n))
}

/// `(readSeq, pending)` of an inbox as the listing shows it, which reads no delivery.
fn read_mark(p: &TestPortal, token: &str, id: &str) -> (Option<i64>, Option<u64>) {
    let list = p.ok(p.get("/me/webhook-inboxes", token));
    let row = list["inboxes"].as_array().unwrap().iter().find(|i| i["id"] == id).unwrap().clone();
    (row["readSeq"].as_i64(), row["pending"].as_u64())
}

#[test]
fn an_acknowledgement_cannot_remove_what_no_drain_returned() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    let ack = |up_to: i64| try_ack(&p, &c.rahul, &id, up_to);
    // Nothing was ever read: the number in the listing's `lastSeq` acknowledges nothing.
    assert_eq!(hook_post(&p, &path, b"m1", &[]).status, 200);
    assert_eq!(hook_post(&p, &path, b"m2", &[]).status, 200);
    assert_eq!(read_mark(&p, &c.rahul, &id), (Some(0), Some(2)));
    assert_eq!(ack(2), past_read(0));
    assert_eq!(ack(1), past_read(0));
    assert_eq!(read_mark(&p, &c.rahul, &id), (Some(0), Some(2)));

    let page = p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries"), &c.rahul));
    assert_eq!((seqs(page["deliveries"].as_array().unwrap()), page["readSeq"].as_i64(), page["lastSeq"].as_i64()), (vec![1, 2], Some(2), Some(2)));
    // One arrives between the host's read and its acknowledgement, and the host sends a number higher than it read.
    assert_eq!(hook_post(&p, &path, b"m3", &[]).status, 200);
    assert_eq!(ack(3), past_read(2));
    assert_eq!(read_mark(&p, &c.rahul, &id), (Some(2), Some(3)), "the refusal removed nothing");
    // Past the newest delivery as well: that is the more specific answer, and the one given.
    let (status, body) = p.post(&format!("/me/webhook-inboxes/{id}/ack"), &c.rahul, json!({"upTo": 4}));
    assert_eq!((status, &body["error"]["code"], &body["error"]["detail"]), (400, &json!("invalid_input"), &json!({"code": "ack_past_last", "lastSeq": 3})));
    assert_eq!(read_mark(&p, &c.rahul, &id), (Some(2), Some(3)));

    // Up to exactly what was read goes; again, or an older number, is `200` and removes nothing.
    assert_eq!(ack(2), acked(2));
    for replay in [2, 1, 0] {
        assert_eq!(ack(replay), acked(0), "upTo {replay}");
    }
    assert_eq!(ack(3), past_read(2));
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![3], "the unread delivery is still there");
    assert_eq!(ack(3), acked(1));
    assert_eq!(read_mark(&p, &c.rahul, &id), (Some(3), Some(0)));
}

#[test]
fn a_short_page_allows_acknowledging_only_what_it_held() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    for n in 1..=3 {
        assert_eq!(hook_post(&p, &path, format!("m{n}").as_bytes(), &[]).status, 200);
    }
    // Cut short by `limit`: the mark is the last delivery in the page, not the last one looked at.
    let page = p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?limit=1"), &c.rahul));
    assert_eq!((seqs(page["deliveries"].as_array().unwrap()), page["more"].as_bool(), page["readSeq"].as_i64()), (vec![1], Some(true), Some(1)));
    assert_eq!(try_ack(&p, &c.rahul, &id, 3), past_read(1));
    assert_eq!(try_ack(&p, &c.rahul, &id, 2), past_read(1));
    assert_eq!(try_ack(&p, &c.rahul, &id, 1), acked(1));
    assert_eq!(read_mark(&p, &c.rahul, &id), (Some(1), Some(2)));
    // A shorter page after a longer one does not take the mark back.
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![2, 3]);
    let page = p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?limit=1"), &c.rahul));
    assert_eq!((seqs(page["deliveries"].as_array().unwrap()), page["readSeq"].as_i64()), (vec![2], Some(3)));

    // Cut short by the bytes a page may carry: the same.
    let (id, path) = inbox(&p, &c.rahul);
    let big = vec![b'x'; 2_200_000];
    assert_eq!(hook_post(&p, &path, &big, &[]).status, 200);
    assert_eq!(hook_post(&p, &path, &big, &[]).status, 200);
    let page = p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries"), &c.rahul));
    assert_eq!((seqs(page["deliveries"].as_array().unwrap()), page["more"].as_bool(), page["readSeq"].as_i64()), (vec![1], Some(true), Some(1)));
    assert_eq!(try_ack(&p, &c.rahul, &id, 2), past_read(1));
    assert_eq!(try_ack(&p, &c.rahul, &id, 1), acked(1));
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![2]);
}

#[test]
fn deliveries_that_age_out_neither_lower_the_read_mark_nor_block_an_acknowledgement() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    assert_eq!(hook_post(&p, &path, b"read, then stale", &[]).status, 200);
    assert_eq!(hook_post(&p, &path, b"read, then stale too", &[]).status, 200);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![1, 2]);
    let now = mini_portal::mini_contract::now_ms();
    assert_eq!(p.rt.block_on(mini_portal::sweep::run_once(&state(&p).store, now + MAX_AGE_MS + 60_000)).webhook_deliveries, Some(2));
    // What the host read is gone before it acknowledged: the acknowledgement is still taken, and the mark stays.
    assert_eq!(drain(&p, &c.rahul, &id), Vec::<Value>::new());
    assert_eq!(read_mark(&p, &c.rahul, &id), (Some(2), Some(0)));
    assert_eq!(try_ack(&p, &c.rahul, &id, 2), acked(0));

    // One that aged out unread is not handed out, so it never raises the mark; the next one read does.
    state(&p).set_webhook_inbox_limits(Limits { max_age_ms: 50, ..Limits::default() });
    assert_eq!(hook_post(&p, &path, b"never read", &[]).status, 200);
    std::thread::sleep(Duration::from_millis(120));
    assert_eq!(drain(&p, &c.rahul, &id), Vec::<Value>::new());
    assert_eq!(try_ack(&p, &c.rahul, &id, 3), past_read(2));
    state(&p).set_webhook_inbox_limits(Limits { max_age_ms: 60_000, ..Limits::default() });
    assert_eq!(hook_post(&p, &path, b"fresh", &[]).status, 200);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![3, 4]);
    assert_eq!(try_ack(&p, &c.rahul, &id, 4), acked(2));
}

#[test]
fn two_drains_at_once_leave_the_mark_at_the_further_one() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    for n in 1..=4 {
        assert_eq!(hook_post(&p, &path, format!("m{n}").as_bytes(), &[]).status, 200);
    }
    std::thread::scope(|s| {
        for limit in [1, 3, 2, 1] {
            let (p, c, id) = (&p, &c, &id);
            s.spawn(move || p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?limit={limit}"), &c.rahul)));
        }
    });
    assert_eq!(read_mark(&p, &c.rahul, &id), (Some(3), Some(4)));
    assert_eq!(try_ack(&p, &c.rahul, &id, 4), past_read(3));
    assert_eq!(try_ack(&p, &c.rahul, &id, 3), acked(3));
}

#[test]
fn an_empty_inbox_waits_a_bounded_time_for_a_delivery() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    // Nothing comes: the answer is empty, after the wait and not much later.
    let t = Instant::now();
    let empty = p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?waitMs=400"), &c.rahul));
    assert_eq!(empty["deliveries"], json!([]));
    assert!(t.elapsed() >= Duration::from_millis(350) && t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());

    // Something comes while the host waits: it is answered at once, long before the wait is over.
    let (base, agent, hook) = (origin(&p), p.agent.clone(), path.clone());
    let sender = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        agent.post(&format!("{base}{hook}")).send(&b"arrived"[..]).unwrap().status().as_u16()
    });
    let t = Instant::now();
    let got = p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?waitMs=20000"), &c.rahul));
    assert_eq!(sender.join().unwrap(), 200);
    assert_eq!(got["deliveries"].as_array().unwrap().iter().map(body_of).collect::<Vec<_>>(), vec![b"arrived".to_vec()]);
    assert!(t.elapsed() >= Duration::from_millis(250) && t.elapsed() < Duration::from_secs(10), "{:?}", t.elapsed());

    // What is already there is answered without waiting.
    let t = Instant::now();
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![1]);
    p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?waitMs=20000"), &c.rahul));
    assert!(t.elapsed() < Duration::from_secs(5));
    assert_eq!(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?waitMs=soon"), &c.rahul).0, 400);
    // A colleague cannot park on it either.
    assert_eq!(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?waitMs=20000"), &c.priya).0, 404);
}

#[test]
fn a_waiting_host_is_told_when_its_inbox_is_deleted() {
    let p = start();
    let c = crew(&p);
    let (id, _) = inbox(&p, &c.rahul);
    let (base, agent, token, inbox_id) = (p.base.clone(), p.agent.clone(), c.rahul.clone(), id.clone());
    let deleter = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        agent.delete(&format!("{base}/me/webhook-inboxes/{inbox_id}")).header("Authorization", &format!("Bearer {token}")).call().unwrap().status().as_u16()
    });
    let t = Instant::now();
    assert_eq!(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?waitMs=20000"), &c.rahul).0, 404);
    assert_eq!(deleter.join().unwrap(), 200);
    assert!(t.elapsed() < Duration::from_secs(10), "{:?}", t.elapsed());
}

#[test]
fn an_oversized_body_is_refused_and_not_stored() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    let over = vec![b'a'; MAX_BODY_BYTES + 1];
    let r = hook_post(&p, &path, &over, &[]);
    assert_eq!(r.status, 413, "{}", r.text());
    assert_eq!(drain(&p, &c.rahul, &id), Vec::<Value>::new());
    // Exactly the cap is a delivery.
    assert_eq!(hook_post(&p, &path, &over[..MAX_BODY_BYTES], &[]).status, 200);
    let got = drain(&p, &c.rahul, &id);
    assert_eq!((seqs(&got), got[0]["bodyBytes"].as_u64()), (vec![1], Some(MAX_BODY_BYTES as u64)));
    // The same answer whether or not the address is anyone's. An address that is nobody's answers from the announced
    // length and reads none of the body, so a client that insists on sending it all first finds the connection gone:
    // this one announces it and listens.
    assert_eq!(bare_post(&p, NOBODYS, over.len(), b"").status, 413);
}

#[test]
fn each_inbox_has_its_own_rate_limit() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    let (other_id, other_path) = inbox(&p, &c.rahul);
    state(&p).set_rate_limits(RateLimits { webhook_inbox: Bucket::new(3, Duration::from_secs(60)), ..RateLimits::default() });
    for _ in 0..3 {
        assert_eq!(hook_post(&p, &path, b"ok", &[]).status, 200);
    }
    let limited = hook_post(&p, &path, b"one too many", &[]);
    assert_eq!(limited.status, 429, "{}", limited.text());
    assert!(limited.retry_after.as_deref().and_then(|s| s.parse::<u64>().ok()).is_some_and(|s| s >= 1), "{:?}", limited.retry_after);
    assert!(!limited.text().contains("one too many"));
    // The handshake draws on the same budget, so the verify token cannot be guessed at speed.
    assert_eq!(hook_get(&p, &format!("{path}?hub.mode=subscribe&hub.verify_token={VERIFY}&hub.challenge=1")).status, 429);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![1, 2, 3]);
    // A neighbour's flood is not this inbox's problem.
    assert_eq!(hook_post(&p, &other_path, b"ok", &[]).status, 200);
    assert_eq!(seqs(&drain(&p, &c.rahul, &other_id)), vec![1]);
}

#[test]
fn a_full_inbox_refuses_new_deliveries_and_keeps_the_old() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    state(&p).set_webhook_inbox_limits(Limits { max_deliveries: 3, ..Limits::default() });
    for n in 1..=3 {
        assert_eq!(hook_post(&p, &path, format!("m{n}").as_bytes(), &[]).status, 200);
    }
    // Refused with a status the sender retries on, and told when: the sender keeps the message, so nothing is lost.
    let full = hook_post(&p, &path, b"m4 does not fit", &[]);
    assert_eq!(full.status, 503, "{}", full.text());
    assert!(full.retry_after.is_some());
    assert!(!full.text().contains("m4 does not fit"));
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![1, 2, 3], "the oldest are kept");
    // The host catches up, and the sender's retry gets in under the next number.
    p.ok(p.post(&format!("/me/webhook-inboxes/{id}/ack"), &c.rahul, json!({"upTo": 1})));
    assert_eq!(hook_post(&p, &path, b"m4 does not fit", &[]).status, 200);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![2, 3, 4]);

    // The same for bytes: headers count, a delivery that would cross the line is refused whole.
    let (id, path) = inbox(&p, &c.rahul);
    state(&p).set_webhook_inbox_limits(Limits { max_inbox_bytes: 100, ..Limits::default() });
    assert_eq!(hook_post(&p, &path, &[7u8; 60], &[]).status, 200);
    assert_eq!(hook_post(&p, &path, &[7u8; 60], &[]).status, 503);
    assert_eq!(hook_post(&p, &path, &[7u8; 30], &[("content-type", "application/json")]).status, 503);
    assert_eq!(hook_post(&p, &path, &[7u8; 30], &[]).status, 200);
    let list = p.ok(p.get("/me/webhook-inboxes", &c.rahul));
    let row = list["inboxes"].as_array().unwrap().iter().find(|i| i["id"] == id.as_str()).unwrap();
    assert_eq!((row["pending"].as_u64(), row["pendingBytes"].as_u64()), (Some(2), Some(94)));
}

#[test]
fn old_deliveries_are_dropped() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    assert_eq!(hook_post(&p, &path, b"stale", &[]).status, 200);
    assert_eq!(hook_post(&p, &path, b"stale too", &[]).status, 200);
    let now = mini_portal::mini_contract::now_ms();
    let sweep = |at: i64| p.rt.block_on(mini_portal::sweep::run_once(&state(&p).store, at));
    // Not yet due: the sweep leaves them (and takes no write).
    assert_eq!(sweep(now + MAX_AGE_MS - 60_000).webhook_deliveries, None);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![1, 2]);
    assert_eq!(sweep(now + MAX_AGE_MS + 60_000).webhook_deliveries, Some(2));
    assert_eq!(drain(&p, &c.rahul, &id), Vec::<Value>::new());
    // The inbox itself stays, and its numbers go on from where they were.
    assert_eq!(hook_post(&p, &path, b"fresh", &[]).status, 200);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![3]);

    // Between sweeps a delivery past its age is already not handed out, and makes room for a new one.
    state(&p).set_webhook_inbox_limits(Limits { max_age_ms: 50, max_deliveries: 1, ..Limits::default() });
    std::thread::sleep(Duration::from_millis(120));
    assert_eq!(drain(&p, &c.rahul, &id), Vec::<Value>::new());
    assert_eq!(hook_post(&p, &path, b"newer", &[]).status, 200);
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![4]);
}

#[test]
fn an_unknown_or_deleted_inbox_answers_a_delivery_like_a_real_one() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    let accepted = hook_post(&p, &path, b"real", &[]);
    let unknown = hook_post(&p, "/portal/v1/hooks/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", b"probe", &[]);
    p.ok(p.delete(&format!("/me/webhook-inboxes/{id}"), &c.rahul));
    let deleted = hook_post(&p, &path, b"late", &[]);
    for r in [&unknown, &deleted] {
        assert_eq!((r.status, &r.body, &r.content_type), (accepted.status, &accepted.body, &accepted.content_type));
    }
    assert_eq!(accepted.status, 200);
    // The management routes are not public: the key opens nothing there, and an inbox id opens nothing here.
    let key = path.strip_prefix("/portal/v1/hooks/").unwrap();
    assert_eq!(p.get(&format!("/me/webhook-inboxes/{key}/deliveries"), &c.rahul).0, 404);
    let (id, _) = inbox(&p, &c.rahul);
    assert_eq!(hook_post(&p, &format!("/portal/v1/hooks/{id}"), b"by id", &[]).status, 200);
    assert_eq!(drain(&p, &c.rahul, &id), Vec::<Value>::new(), "the inbox id is not its address");
    // Only GET and POST exist there.
    assert_eq!(raw(p.agent.delete(&format!("{}{path}", origin(&p))).call()).status, 405);
}

#[test]
fn deleting_an_inbox_deletes_its_deliveries() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    let (kept, kept_path) = inbox(&p, &c.rahul);
    for _ in 0..3 {
        assert_eq!(hook_post(&p, &path, b"going", &[]).status, 200);
    }
    assert_eq!(hook_post(&p, &kept_path, b"staying", &[]).status, 200);
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    let rows = |inbox: &str| db.query_row("SELECT COUNT(*) FROM webhook_inbox_deliveries WHERE inbox_id = ?1", [inbox], |r| r.get::<_, i64>(0)).unwrap();
    assert_eq!((rows(&id), rows(&kept)), (3, 1));
    p.ok(p.delete(&format!("/me/webhook-inboxes/{id}"), &c.rahul));
    assert_eq!((rows(&id), rows(&kept)), (0, 1));
    // Nothing that could open it is kept readable: the address and the verify token are stored as hashes.
    let stored: (String, String) = db.query_row("SELECT key_hash, verify_hash FROM webhook_inboxes WHERE id = ?1", [&kept], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    let key = kept_path.strip_prefix("/portal/v1/hooks/").unwrap();
    assert!(stored.0 != key && stored.1 != VERIFY && stored.0.len() == 64 && stored.1.len() == 64, "{stored:?}");
    let dump: String = db.query_row("SELECT group_concat(id || user_id || key_hash || verify_hash || label) FROM webhook_inboxes", [], |r| r.get(0)).unwrap();
    assert!(!dump.contains(key) && !dump.contains(VERIFY));
}

#[test]
fn deliveries_survive_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let (id, path, body) = {
        let p = start_at(dir.path(), false, vec![]);
        p.register("owner@acme.test", "Owner", None);
        let token = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": "owner@acme.test", "password": "correct horse"}))))["token"].as_str().unwrap().to_string();
        let (id, path) = inbox(&p, &token);
        let body = b"\x00\xffkept on disk".to_vec();
        assert_eq!(hook_post(&p, &path, b"first", &[]).status, 200);
        assert_eq!(hook_post(&p, &path, &body, &[("x-hub-signature-256", "sha256=abc")]).status, 200);
        assert_eq!(seqs(&drain(&p, &token, &id)), vec![1, 2]);
        p.ok(p.post(&format!("/me/webhook-inboxes/{id}/ack"), &token, json!({"upTo": 1})));
        (id, path, body)
    };
    let p = start_at(dir.path(), false, vec![]);
    let token = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": "owner@acme.test", "password": "correct horse"}))))["token"].as_str().unwrap().to_string();
    let got = drain(&p, &token, &id);
    assert_eq!(seqs(&got), vec![2]);
    assert_eq!((body_of(&got[0]), got[0]["headers"]["x-hub-signature-256"].as_str()), (body, Some("sha256=abc")));
    // The address, the verify token and the numbering are all still good.
    assert_eq!(hook_get(&p, &format!("{path}?hub.mode=subscribe&hub.verify_token={VERIFY}&hub.challenge=abc")).text(), "abc");
    assert_eq!(hook_post(&p, &path, b"after", &[]).status, 200);
    assert_eq!(seqs(&drain(&p, &token, &id)), vec![2, 3]);
}

#[test]
fn the_read_mark_survives_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let login = |p: &TestPortal| p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": "owner@acme.test", "password": "correct horse"}))))["token"].as_str().unwrap().to_string();
    let id = {
        let p = start_at(dir.path(), false, vec![]);
        p.register("owner@acme.test", "Owner", None);
        let token = login(&p);
        let (id, path) = inbox(&p, &token);
        for n in 1..=3 {
            assert_eq!(hook_post(&p, &path, format!("m{n}").as_bytes(), &[]).status, 200);
        }
        let page = p.ok(p.get(&format!("/me/webhook-inboxes/{id}/deliveries?limit=2"), &token));
        assert_eq!(seqs(page["deliveries"].as_array().unwrap()), vec![1, 2]);
        id
    };
    // The host read two before the portal went down, and acknowledges them to the portal that came back.
    let p = start_at(dir.path(), false, vec![]);
    let token = login(&p);
    assert_eq!(read_mark(&p, &token, &id), (Some(2), Some(3)));
    assert_eq!(try_ack(&p, &token, &id, 3), past_read(2));
    assert_eq!(try_ack(&p, &token, &id, 2), acked(2));
    assert_eq!(seqs(&drain(&p, &token, &id)), vec![3]);
}

// ---------------------------------------------------------------- the per-caller limit and the unread body

const NOBODYS: &str = "/portal/v1/hooks/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/// Everything a caller can see of an answer, less the date.
#[derive(Debug, PartialEq)]
struct Whole {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Whole {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

fn whole(res: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Whole {
    let res = res.expect("request");
    let mut headers: Vec<(String, String)> =
        res.headers().iter().filter(|(k, _)| k.as_str() != "date").map(|(k, v)| (k.as_str().to_lowercase(), v.to_str().unwrap().to_string())).collect();
    headers.sort();
    Whole { status: res.status().as_u16(), headers, body: res.into_body().with_config().limit(64 * 1024 * 1024).read_to_vec().unwrap() }
}

/// A delivery from the address `caller`, as the portal's own reverse proxy would report it.
fn post_from(p: &TestPortal, caller: &str, path: &str, body: &[u8]) -> Whole {
    whole(p.agent.post(&format!("{}{path}", origin(p))).header("x-forwarded-for", caller).send(body))
}

fn get_from(p: &TestPortal, caller: &str, path_and_query: &str) -> Whole {
    whole(p.agent.get(&format!("{}{path_and_query}", origin(p))).header("x-forwarded-for", caller).call())
}

/// A `POST` over a bare socket that declares `declared` bytes of body and sends only `sent`, then reads until the
/// portal closes the connection. Panics when no answer comes within five seconds.
fn bare_post(p: &TestPortal, path: &str, declared: usize, sent: &[u8]) -> Whole {
    use std::io::{Read, Write};
    let origin = origin(p);
    let addr = origin.trim_start_matches("http://");
    let mut s = std::net::TcpStream::connect(addr).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    write!(s, "POST {path} HTTP/1.1\r\nHost: {addr}\r\nContent-Length: {declared}\r\n\r\n").unwrap();
    s.write_all(sent).unwrap();
    let mut answer = Vec::new();
    s.read_to_end(&mut answer).expect("an answer, then the end of the connection");
    let split = answer.windows(4).position(|w| w == b"\r\n\r\n").expect("a response head");
    let head = String::from_utf8_lossy(&answer[..split]).into_owned();
    let mut lines = head.split("\r\n");
    let status = lines.next().and_then(|l| l.split(' ').nth(1)).and_then(|s| s.parse().ok()).expect("a status line");
    let mut headers: Vec<(String, String)> =
        lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.to_lowercase(), v.trim().to_string())).filter(|(k, _)| k != "date").collect();
    headers.sort();
    Whole { status, headers, body: answer[split + 4..].to_vec() }
}

fn caller_limits(burst: u32) -> RateLimits {
    RateLimits { webhook_caller: Bucket::new(burst, Duration::from_secs(60)), trust_proxy: true, ..RateLimits::default() }
}

#[test]
fn a_flood_from_one_caller_is_throttled_whatever_the_key() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    state(&p).set_rate_limits(caller_limits(5));
    // Keys that are nobody's: nothing to count them against but the caller.
    for i in 0..5 {
        assert_eq!(post_from(&p, "198.51.100.1", NOBODYS, b"guess").status, 200, "request {i}");
    }
    let unknown = post_from(&p, "198.51.100.1", NOBODYS, b"one too many");
    assert_eq!(unknown.status, 429, "{}", String::from_utf8_lossy(&unknown.body));
    assert!(unknown.header("retry-after").and_then(|s| s.parse::<u64>().ok()).is_some_and(|s| s >= 1), "{:?}", unknown.headers);
    // The same flood at a real inbox is cut off at the same request, long before the inbox's own 120.
    for i in 0..5 {
        assert_eq!(post_from(&p, "198.51.100.2", &path, b"real").status, 200, "request {i}");
    }
    let known = post_from(&p, "198.51.100.2", &path, b"one too many");
    assert_eq!(known, unknown, "a throttled caller cannot tell an address from a guess");
    assert!(!String::from_utf8_lossy(&known.body).contains("one too many"));
    assert_eq!(seqs(&drain(&p, &c.rahul, &id)), vec![1, 2, 3, 4, 5]);
    // Someone else is not held up by either.
    assert_eq!(post_from(&p, "198.51.100.3", &path, b"real").status, 200);
    assert_eq!(post_from(&p, "198.51.100.3", NOBODYS, b"guess").status, 200);
}

#[test]
fn handshakes_and_deliveries_share_a_callers_budget() {
    let p = start();
    let c = crew(&p);
    let (_, path) = inbox(&p, &c.rahul);
    state(&p).set_rate_limits(caller_limits(4));
    let handshake = format!("?hub.mode=subscribe&hub.verify_token={VERIFY}&hub.challenge=1");
    assert_eq!(get_from(&p, "198.51.100.1", &format!("{path}{handshake}")).status, 200);
    assert_eq!(get_from(&p, "198.51.100.1", &format!("{NOBODYS}{handshake}")).status, 403);
    assert_eq!(post_from(&p, "198.51.100.1", &path, b"real").status, 200);
    assert_eq!(post_from(&p, "198.51.100.1", NOBODYS, b"guess").status, 200);
    let known = get_from(&p, "198.51.100.1", &format!("{path}{handshake}"));
    let unknown = get_from(&p, "198.51.100.1", &format!("{NOBODYS}{handshake}"));
    assert_eq!(known.status, 429);
    assert!(known.header("retry-after").is_some(), "{:?}", known.headers);
    assert_eq!(known, unknown);
    assert_eq!(post_from(&p, "198.51.100.1", &path, b"real"), known, "a delivery is refused as a handshake is");
    assert_eq!(get_from(&p, "198.51.100.2", &format!("{path}{handshake}")).status, 200);
}

/// Without a trusted proxy the caller is the peer address, and the header a caller sets itself buys nothing.
#[test]
fn a_caller_cannot_rename_itself_with_a_header() {
    let p = start();
    state(&p).set_rate_limits(RateLimits { trust_proxy: false, ..caller_limits(2) });
    assert_eq!(post_from(&p, "198.51.100.1", NOBODYS, b"guess").status, 200);
    assert_eq!(post_from(&p, "198.51.100.2", NOBODYS, b"guess").status, 200);
    assert_eq!(post_from(&p, "198.51.100.3", NOBODYS, b"guess").status, 429);
}

#[test]
fn a_large_body_to_an_unknown_key_is_answered_unread() {
    let p = start();
    let c = crew(&p);
    let (id, path) = inbox(&p, &c.rahul);
    let large = vec![b'a'; MAX_KEEP_ALIVE_BODY_BYTES + 1];
    // Nothing of the megabyte it announced was sent, and the answer is already there.
    let asked = Instant::now();
    let unknown = bare_post(&p, NOBODYS, 1024 * 1024, b"");
    assert!(asked.elapsed() < Duration::from_secs(3), "{:?}", asked.elapsed());
    assert_eq!((unknown.status, unknown.body.len()), (200, 0));
    // An unread body cannot be followed by a second request, so the connection ends; it ends as well after a real
    // delivery of that size, and nothing else in the answer differs.
    assert_eq!(unknown.header("connection"), Some("close"));
    let known = bare_post(&p, &path, large.len(), &large);
    assert_eq!(known, unknown);
    assert_eq!(body_of(&drain(&p, &c.rahul, &id)[0]), large);
    // Over the cap the refusal is the same too, and for an unknown key it needs none of the body.
    let asked = Instant::now();
    let unknown = bare_post(&p, NOBODYS, MAX_BODY_BYTES + 1, b"");
    assert!(asked.elapsed() < Duration::from_secs(3), "{:?}", asked.elapsed());
    let known = whole(p.agent.post(&format!("{}{path}", origin(&p))).send(&vec![b'a'; MAX_BODY_BYTES + 1][..]));
    assert_eq!((unknown.status, unknown.header("connection")), (413, Some("close")));
    assert_eq!(known, unknown);
}

#[test]
fn an_ordinary_delivery_keeps_its_connection_whatever_the_key() {
    let p = start();
    let c = crew(&p);
    let (_, path) = inbox(&p, &c.rahul);
    let body = vec![b'a'; MAX_KEEP_ALIVE_BODY_BYTES];
    let (known, unknown) = (post_from(&p, "198.51.100.1", &path, &body), post_from(&p, "198.51.100.1", NOBODYS, &body));
    assert_eq!((known.status, known.header("connection")), (200, None));
    assert_eq!(known, unknown);
}
