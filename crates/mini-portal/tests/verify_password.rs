//! `POST /auth/verify-password`: a signed-in caller asks whether a password is its account's, without
//! creating a device or token, and under the same failure budget as `auth/login`.

mod common;
use common::*;
use mini_portal::ratelimit::{Bucket, RateLimits};
use serde_json::json;
use std::time::Duration;

const PATH: &str = "/auth/verify-password";

#[test]
fn right_password_is_valid() {
    let p = start();
    let (t, _) = p.register("ann@acme.test", "Ann", None);
    let (st, body) = p.call("POST", PATH, Some(&t), Some(json!({"password": "correct horse"})));
    assert_eq!((st, &body), (200, &json!({"valid": true})));
}

#[test]
fn wrong_password_is_not_valid() {
    let p = start();
    let (t, _) = p.register("ann@acme.test", "Ann", None);
    let (st, body) = p.call("POST", PATH, Some(&t), Some(json!({"password": "wrong password"})));
    assert_eq!((st, &body), (200, &json!({"valid": false})));
}

#[test]
fn missing_token_is_401() {
    let p = start();
    p.register("ann@acme.test", "Ann", None);
    assert_eq!(p.call("POST", PATH, None, Some(json!({"password": "correct horse"}))).0, 401);
    assert_eq!(p.call("POST", PATH, Some("not-a-token"), Some(json!({"password": "correct horse"}))).0, 401);
}

#[test]
fn missing_password_is_400() {
    let p = start();
    let (t, _) = p.register("ann@acme.test", "Ann", None);
    assert_eq!(p.call("POST", PATH, Some(&t), Some(json!({}))).0, 400);
}

#[test]
fn creates_no_device_or_token() {
    let p = start();
    let (t, v) = p.register("ann@acme.test", "Ann", None);
    let user_id = v["user"]["id"].as_str().unwrap().to_string();
    let devices = p.ok(p.call("GET", "/me/devices", Some(&t), None));
    for pw in ["correct horse", "wrong password", "correct horse"] {
        assert_eq!(p.call("POST", PATH, Some(&t), Some(json!({"password": pw}))).0, 200);
    }
    assert_eq!(p.ok(p.call("GET", "/me/devices", Some(&t), None)), devices);
    // Counting is the last act: it deletes the user's tokens. Only the registration token exists.
    let count = p
        .rt
        .block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| tx.delete_user_tokens(&user_id)))
        .unwrap();
    assert_eq!(count, 1, "only the registration token exists");
}

#[test]
fn repeated_wrong_passwords_hit_the_account_limit() {
    let p = start();
    let (t, _) = p.register("ann@acme.test", "Ann", None);
    p.portal.as_ref().unwrap().state().set_rate_limits({
        let mut l = RateLimits::default();
        l.login_failures = Bucket::new(3, Duration::from_secs(60));
        l
    });
    for _ in 0..3 {
        let (st, body) = p.call("POST", PATH, Some(&t), Some(json!({"password": "wrong password"})));
        assert_eq!((st, &body), (200, &json!({"valid": false})));
    }
    let (st, body) = p.call("POST", PATH, Some(&t), Some(json!({"password": "correct horse"})));
    assert_eq!(st, 429, "{body}");
    // the same counter limits `auth/login` for that account
    let (st, _, body) = p.post_with_headers("/auth/login", None, json!({"email": "ann@acme.test", "password": "correct horse"}));
    assert_eq!(st, 429, "{body}");
}
