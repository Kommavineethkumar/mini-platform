//! `POST /auth/password`: a signed-in person changes their password with the current one. Their own
//! session stays signed in, every other session is signed out, and wrong guesses share `auth/login`'s
//! per-account failure budget.

mod common;
use common::*;
use mini_portal::ratelimit::{Bucket, RateLimits};
use serde_json::json;
use std::time::Duration;

const PATH: &str = "/auth/password";

fn login(p: &TestPortal, password: &str) -> (u16, serde_json::Value) {
    let (st, _, body) =
        p.post_with_headers("/auth/login", None, json!({"email": "ann@acme.test", "password": password}));
    (st, body)
}

#[test]
fn changes_password_keeps_this_session_and_signs_out_others() {
    let p = start();
    let (t, _) = p.register("ann@acme.test", "Ann", None);
    let (st, other) = login(&p, "correct horse");
    assert_eq!(st, 200, "{other}");
    let other = other["token"].as_str().unwrap().to_string();

    let (st, body) = p.call(
        "POST",
        PATH,
        Some(&t),
        Some(json!({"currentPassword": "correct horse", "newPassword": "battery staple"})),
    );
    assert_eq!((st, &body), (200, &json!({"ok": true, "otherSessionsRevoked": 1})));

    assert_eq!(p.call("GET", "/me", Some(&t), None).0, 200, "this session stays signed in");
    assert_eq!(p.call("GET", "/me", Some(&other), None).0, 401, "other sessions are signed out");
    assert_eq!(login(&p, "correct horse").0, 401, "the old password no longer works");
    assert_eq!(login(&p, "battery staple").0, 200, "the new password works");
}

#[test]
fn wrong_current_password_changes_nothing() {
    let p = start();
    let (t, _) = p.register("ann@acme.test", "Ann", None);
    let (st, body) = p.call(
        "POST",
        PATH,
        Some(&t),
        Some(json!({"currentPassword": "wrong password", "newPassword": "battery staple"})),
    );
    assert_eq!(st, 401, "{body}");
    assert_eq!(login(&p, "correct horse").0, 200);
    assert_eq!(login(&p, "battery staple").0, 401);
}

#[test]
fn short_new_password_is_rejected() {
    let p = start();
    let (t, _) = p.register("ann@acme.test", "Ann", None);
    let (st, body) =
        p.call("POST", PATH, Some(&t), Some(json!({"currentPassword": "correct horse", "newPassword": "short"})));
    assert_eq!(st, 400, "{body}");
    assert_eq!(login(&p, "correct horse").0, 200);
}

#[test]
fn needs_a_session() {
    let p = start();
    p.register("ann@acme.test", "Ann", None);
    let b = json!({"currentPassword": "correct horse", "newPassword": "battery staple"});
    assert_eq!(p.call("POST", PATH, None, Some(b.clone())).0, 401);
    assert_eq!(p.call("POST", PATH, Some("not-a-token"), Some(b)).0, 401);
}

#[test]
fn repeated_wrong_guesses_hit_the_account_limit() {
    let p = start();
    let (t, _) = p.register("ann@acme.test", "Ann", None);
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits {
        login_failures: Bucket::new(3, Duration::from_secs(60)),
        ..RateLimits::default()
    });
    let wrong = json!({"currentPassword": "wrong password", "newPassword": "battery staple"});
    for _ in 0..3 {
        assert_eq!(p.call("POST", PATH, Some(&t), Some(wrong.clone())).0, 401);
    }
    let right = json!({"currentPassword": "correct horse", "newPassword": "battery staple"});
    assert_eq!(p.call("POST", PATH, Some(&t), Some(right)).0, 429);
    assert_eq!(login(&p, "correct horse").0, 429, "shares the login budget");
}
