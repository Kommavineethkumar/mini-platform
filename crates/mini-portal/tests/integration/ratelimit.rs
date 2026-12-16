//! S6d: token-bucket limits on login, register and invite preview, with `429` + `Retry-After`.

use crate::common;
use common::*;
use mini_portal::ratelimit::{Bucket, RateLimits};
use serde_json::json;
use std::time::Duration;

fn limits(f: impl FnOnce(&mut RateLimits)) -> RateLimits {
    let mut l = RateLimits::default();
    f(&mut l);
    l
}

fn header<'a>(hs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    hs.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

fn login(p: &TestPortal, email: &str, password: &str) -> (u16, Vec<(String, String)>, serde_json::Value) {
    p.post_with_headers("/auth/login", None, json!({"email": email, "password": password}))
}

#[test]
fn login_is_limited_per_address_and_recovers_as_the_bucket_refills() {
    let p = start();
    let (_t, _) = p.register("ann@acme.test", "Ann", None);
    p.portal.as_ref().unwrap().state().set_rate_limits(limits(|l| {
        l.login = Bucket::new(3, Duration::from_millis(700));
        // keep the per-account budget out of this test
        l.login_failures = Bucket::new(100, Duration::from_secs(1));
    }));
    for n in 0..3 {
        assert_eq!(login(&p, &format!("nobody{n}@acme.test"), "wrong password").0, 401);
    }
    let (st, hs, body) = login(&p, "ann@acme.test", "correct horse");
    assert_eq!(st, 429, "even a correct password is refused once the bucket is empty: {body}");
    assert_eq!(body["error"]["code"], "rate_limited");
    assert!(body["error"]["detail"]["retryAfterSec"].as_u64().unwrap() >= 1);
    let retry: u64 = header(&hs, "retry-after").expect("Retry-After header").parse().unwrap();
    assert!(retry >= 1);
    assert!(body["error"]["message"].as_str().unwrap().contains("Too many attempts"));

    std::thread::sleep(Duration::from_millis(800));
    assert_eq!(login(&p, "ann@acme.test", "correct horse").0, 200, "a token came back");
    assert_eq!(login(&p, "ann@acme.test", "correct horse").0, 429, "…but only one");
}

#[test]
fn repeated_failures_lock_one_account_without_locking_others() {
    let p = start();
    let (_t, _) = p.register("ann@acme.test", "Ann", None);
    p.register("bea@acme.test", "Bea", None);
    p.portal.as_ref().unwrap().state().set_rate_limits(limits(|l| {
        l.login_failures = Bucket::new(3, Duration::from_secs(60));
    }));
    for _ in 0..3 {
        assert_eq!(login(&p, "ann@acme.test", "wrong password").0, 401);
    }
    // from any address, the account is now paused: the right password does not get in either
    let (st, hs, body) = login(&p, "ann@acme.test", "correct horse");
    assert_eq!(st, 429, "{body}");
    assert!(header(&hs, "retry-after").is_some());
    // case and spacing do not dodge the budget
    assert_eq!(login(&p, "  ANN@acme.test ", "correct horse").0, 429);
    // another account is untouched, and a success clears its own failure count
    assert_eq!(login(&p, "bea@acme.test", "wrong password").0, 401);
    assert_eq!(login(&p, "bea@acme.test", "correct horse").0, 200);
    assert_eq!(login(&p, "bea@acme.test", "wrong password").0, 401);
    assert_eq!(login(&p, "bea@acme.test", "wrong password").0, 401);
    assert_eq!(login(&p, "bea@acme.test", "correct horse").0, 200, "two failures, then a success, is fine");
    assert_eq!(login(&p, "bea@acme.test", "wrong password").0, 401);
    assert_eq!(login(&p, "bea@acme.test", "wrong password").0, 401);
}

#[test]
fn register_and_invite_preview_have_their_own_buckets() {
    let p = start();
    let w = world(&p);
    let inv = p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": "new@acme.test", "role": "member", "workspaceIds": []})));
    let token = inv["token"].as_str().unwrap().to_string();
    p.portal.as_ref().unwrap().state().set_rate_limits(limits(|l| {
        l.register = Bucket::new(2, Duration::from_secs(60));
        l.invite_preview = Bucket::new(3, Duration::from_secs(60));
    }));
    // invite brute force: guesses burn the bucket, then even the real token is refused
    for n in 0..3 {
        assert_eq!(p.call("GET", &format!("/invites/guess-{n}/preview"), None, None).0, 404);
    }
    let (st, hs, body) = p.get_with_headers(&format!("/invites/{token}/preview"), None, &[]);
    assert_eq!((st, body["error"]["code"].as_str()), (429, Some("rate_limited")), "{body}");
    assert!(header(&hs, "retry-after").is_some());

    // register: two sign-ups, then 429 (a rejected attempt counts too: it costs the server a password hash)
    let reg = |email: &str, password: &str| p.post_with_headers("/auth/register", None, json!({"email": email, "name": "X", "password": password}));
    assert_eq!(reg("one@acme.test", "correct horse").0, 200);
    assert_eq!(reg("two@acme.test", "short").0, 400);
    let (st, hs, body) = reg("three@acme.test", "correct horse");
    assert_eq!((st, body["error"]["code"].as_str()), (429, Some("rate_limited")), "{body}");
    assert!(header(&hs, "retry-after").is_some());
    // login has its own bucket and is unaffected
    assert_eq!(login(&p, "one@acme.test", "correct horse").0, 200);
}

#[test]
fn limiting_can_be_switched_off_and_defaults_leave_normal_use_alone() {
    let p = start();
    let (_t, _) = p.register("ann@acme.test", "Ann", None);
    // default limits: a burst of ordinary sign-ins is fine
    for _ in 0..5 {
        assert_eq!(login(&p, "ann@acme.test", "correct horse").0, 200);
    }
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits { login: Bucket::new(1, Duration::from_secs(60)), ..RateLimits::off() });
    for _ in 0..5 {
        assert_eq!(login(&p, "ann@acme.test", "wrong password").0, 401, "disabled limits never answer 429");
    }
}

#[test]
fn a_trusted_proxy_header_separates_clients_behind_it() {
    let p = start();
    let (_t, _) = p.register("ann@acme.test", "Ann", None);
    let send = |ip: &str| {
        let r = p
            .agent
            .post(&format!("{}/auth/login", p.base))
            .header("X-Forwarded-For", &format!("203.0.113.9, {ip}"))
            .send_json(json!({"email": "nobody@acme.test", "password": "wrong password"}))
            .unwrap();
        r.status().as_u16()
    };
    // not trusted: the header is ignored and everybody shares the peer address
    p.portal.as_ref().unwrap().state().set_rate_limits(limits(|l| l.login = Bucket::new(1, Duration::from_secs(60))));
    assert_eq!(send("198.51.100.1"), 401);
    assert_eq!(send("198.51.100.2"), 429, "spoofing the header buys nothing");
    // behind our own proxy: the last entry is the real client
    p.portal.as_ref().unwrap().state().set_rate_limits(limits(|l| {
        l.login = Bucket::new(1, Duration::from_secs(60));
        l.trust_proxy = true;
    }));
    assert_eq!(send("198.51.100.1"), 401);
    assert_eq!(send("198.51.100.2"), 401, "a different client behind the proxy");
    assert_eq!(send("198.51.100.1"), 429);
}
