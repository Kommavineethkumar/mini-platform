//! `POST /auth/password`: a signed-in person changes their password with the current one. Their own
//! session stays signed in, every other session is signed out, and wrong guesses share `auth/login`'s
//! per-account failure budget. `POST /me/sessions/revoke-others` signs out the other sessions without changing the
//! password. Real Portal HTTP over a disposable store.

use crate::common::*;
use mini_portal::ratelimit::{Bucket, RateLimits};
use mini_portal::{model::AuditQuery, service};
use serde_json::{json, Value};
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

// ---------------------------------------------------------------- everyday basics: more of the same route

const OTHERS: &str = "/me/sessions/revoke-others";
const EMAIL: &str = "ann@acme.test";
const OLD: &str = "correct horse";
const NEW: &str = "battery staple";

/// A second session of the same account, bound to a device, with the auth cache warm.
fn device_session(p: &TestPortal) -> String {
    let r = p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": OLD, "device": {"name": "Laptop", "os": "linux", "miniVersion": "1"}})));
    assert_eq!(r.0, 200, "{}", r.1);
    let token = r.1["token"].as_str().unwrap().to_owned();
    assert_eq!(p.get("/me", &token).0, 200);
    token
}

fn change(p: &TestPortal, token: &str, current: &str, new: &str) -> (u16, Value) {
    p.call("POST", PATH, Some(token), Some(json!({"currentPassword": current, "newPassword": new})))
}

fn audit(p: &TestPortal, action: &str) -> Vec<mini_portal::model::AuditRow> {
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let action = action.to_owned();
    p.rt.block_on(store.read(move |tx| tx.audit(&AuditQuery { action: Some(action), limit: 100, ..Default::default() }))).unwrap()
}

#[test]
fn a_change_is_audited_without_either_password() {
    let p = start();
    let (t, v) = p.register(EMAIL, "Ann", None);
    let (st, body) = change(&p, &t, OLD, NEW);
    assert_eq!((st, &body), (200, &json!({"ok": true, "otherSessionsRevoked": 0})));
    let rows = audit(&p, "auth.password_changed");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].target_id, v["user"]["id"].as_str().unwrap());
    let logged = format!("{rows:?}");
    assert!(!logged.contains(OLD) && !logged.contains(NEW), "no password reaches the audit log");
}

#[test]
fn a_wrong_current_password_keeps_every_session_and_writes_no_audit_row() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let other = device_session(&p);
    let (st, body) = change(&p, &t, "not my password", NEW);
    assert_eq!(st, 401, "{body}");
    assert_eq!(p.get("/me", &t).0, 200);
    assert_eq!(p.get("/me", &other).0, 200);
    assert!(audit(&p, "auth.password_changed").is_empty());
}

#[test]
fn applies_the_same_strength_rule_as_register() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let other = device_session(&p);
    let registered = p.call("POST", "/auth/register", None, Some(json!({"email": "bea@acme.test", "name": "Bea", "password": "short"})));
    assert_eq!(registered.0, 400);
    for weak in ["short", "1234567", "", &"x".repeat(257)] {
        let (st, body) = change(&p, &t, OLD, weak);
        assert_eq!(st, 400, "{body}");
        assert_eq!(body["error"], registered.1["error"], "the same refusal as register");
    }
    assert_eq!(login(&p, OLD).0, 200, "a refused change leaves the password alone");
    assert_eq!(p.get("/me", &other).0, 200, "…and the other sessions");
    // Eight characters, counted as characters and not bytes, is enough for both.
    assert_eq!(change(&p, &t, OLD, "ñandúes8").0, 200);
}

#[test]
fn signs_out_every_other_session_of_this_person_only() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let (bea, _) = p.register("bea@acme.test", "Bea", None);
    let laptop = device_session(&p);
    let phone = login(&p, OLD).1["token"].as_str().unwrap().to_owned();
    assert_eq!(p.get("/me", &phone).0, 200);
    let (st, body) = change(&p, &t, OLD, NEW);
    assert_eq!((st, &body), (200, &json!({"ok": true, "otherSessionsRevoked": 2})));
    assert_eq!(p.get("/me", &laptop).0, 401);
    assert_eq!(p.get("/me", &phone).0, 401);
    assert_eq!(p.get("/me", &t).0, 200, "the session that changed the password stays signed in");
    assert_eq!(p.get("/me", &bea).0, 200, "another person is untouched");
    assert_eq!(audit(&p, "auth.password_changed")[0].detail["otherSessionsRevoked"], 2);
}

#[test]
fn a_signed_out_session_is_401_and_changes_nothing() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    assert_eq!(p.call("POST", OTHERS, None, Some(json!({}))).0, 401);
    let gone = login(&p, OLD).1["token"].as_str().unwrap().to_owned();
    assert_eq!(p.post("/auth/logout", &gone, json!({})).0, 200);
    assert_eq!(change(&p, &gone, OLD, NEW).0, 401);
    assert_eq!(p.call("POST", OTHERS, Some(&gone), Some(json!({}))).0, 401);
    assert_eq!(login(&p, OLD).0, 200);
    assert_eq!(p.get("/me", &t).0, 200);
}

#[test]
fn revoke_others_refuses_a_session_that_expired() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let expiring = login(&p, OLD).1["token"].as_str().unwrap().to_owned();
    assert_eq!(p.get("/me", &expiring).0, 200);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let raw = expiring.clone();
    p.rt.block_on(store.write(move |tx| {
        let (caller, _) = service::authenticate(tx, &raw)?;
        let now = mini_portal::mini_contract::now_ms();
        tx.touch_token(&caller.token_id, now, now - 1)
    }))
    .unwrap();
    assert_eq!(p.call("POST", OTHERS, Some(&expiring), Some(json!({}))).0, 401);
    assert_eq!(p.get("/me", &t).0, 200);
}

#[test]
fn missing_fields_are_400() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    assert_eq!(p.call("POST", PATH, Some(&t), Some(json!({}))).0, 400);
    assert_eq!(p.call("POST", PATH, Some(&t), Some(json!({"currentPassword": OLD}))).0, 400);
    assert_eq!(p.call("POST", PATH, Some(&t), Some(json!({"newPassword": NEW}))).0, 400);
}

#[test]
fn a_spent_budget_answers_retry_after_and_recovers() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits {
        login_failures: Bucket::new(3, Duration::from_secs(60)),
        ..RateLimits::default()
    });
    for _ in 0..3 {
        assert_eq!(change(&p, &t, "not my password", NEW).0, 401);
    }
    let (st, hs, body) = p.post_with_headers(PATH, Some(&t), json!({"currentPassword": OLD, "newPassword": NEW}));
    assert_eq!(st, 429, "even the right password waits once the budget is spent: {body}");
    assert_eq!(body["error"]["code"], "rate_limited");
    assert!(hs.iter().any(|(k, _)| k.eq_ignore_ascii_case("retry-after")));
    // The password did not change.
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits::default());
    assert_eq!(login(&p, OLD).0, 200);
}

#[test]
fn is_limited_per_address_like_login() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits {
        login: Bucket::new(2, Duration::from_secs(60)),
        login_failures: Bucket::new(100, Duration::from_secs(1)),
        ..RateLimits::default()
    });
    assert_eq!(change(&p, &t, "not my password", NEW).0, 401);
    assert_eq!(change(&p, &t, "not my password", NEW).0, 401);
    let (st, body) = change(&p, &t, OLD, NEW);
    assert_eq!((st, body["error"]["code"].as_str()), (429, Some("rate_limited")), "{body}");
}

#[test]
fn revoke_others_signs_out_every_other_device_and_keeps_this_one() {
    let p = start();
    let (t, v) = p.register(EMAIL, "Ann", None);
    let (bea, _) = p.register("bea@acme.test", "Bea", None);
    let laptop = device_session(&p);
    let phone = login(&p, OLD).1["token"].as_str().unwrap().to_owned();
    let (st, body) = p.post(OTHERS, &laptop, json!({}));
    assert_eq!((st, &body), (200, &json!({"ok": true, "sessionsRevoked": 2})));
    assert_eq!(p.get("/me", &t).0, 401);
    assert_eq!(p.get("/me", &phone).0, 401);
    assert_eq!(p.get("/me", &laptop).0, 200, "the device that asked stays signed in");
    assert_eq!(p.get("/me", &bea).0, 200, "another person is untouched");
    let rows = audit(&p, "auth.sessions_revoked");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].target_id, v["user"]["id"].as_str().unwrap());
    assert_eq!(rows[0].detail["sessionsRevoked"], 2);
    // With nothing else signed in it is still a success, and says so.
    let (st, body) = p.call("POST", OTHERS, Some(&laptop), None);
    assert_eq!((st, &body), (200, &json!({"ok": true, "sessionsRevoked": 0})));
    assert_eq!(login(&p, OLD).0, 200, "the password is unchanged");
}

#[test]
fn a_device_waiting_for_approval_cannot_do_either() {
    let p = start();
    let w = world(&p);
    p.ok(p.put(&format!("/orgs/{}/policies/devices", w.org), &w.op, json!({"approval": "manual"})));
    p.ok(p.post(&format!("/orgs/{}/policies/devices/publish", w.org), &w.op, json!({})));
    let (first, _) = p.join(&w.op, &w.org, EMAIL, "member", &[]);
    let r = p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": OLD, "device": {"name": "Laptop", "os": "linux", "miniVersion": "1"}})));
    assert_eq!(r.1["device"]["status"], "pending", "{}", r.1);
    let pending = r.1["token"].as_str().unwrap().to_owned();
    assert_eq!(change(&p, &pending, OLD, NEW).0, 403);
    assert_eq!(p.post(OTHERS, &pending, json!({})).0, 403);
    assert_eq!(p.get("/me", &first).0, 200);
    assert_eq!(login(&p, OLD).0, 200);
}

#[test]
fn of_several_changes_at_once_one_counts_and_its_password_works() {
    let p = start();
    let (first, _) = p.register("ann@acme.test", "Ann", None);
    let mut sessions = vec![first];
    sessions.extend((0..3).map(|_| p.login("ann@acme.test")));
    let barrier = std::sync::Barrier::new(sessions.len());
    let answers: Vec<(usize, u16)> = std::thread::scope(|s| {
        let asked: Vec<_> = sessions
            .iter()
            .enumerate()
            .map(|(i, t)| {
                let (p, barrier) = (&p, &barrier);
                s.spawn(move || {
                    barrier.wait();
                    (i, p.call("POST", PATH, Some(t), Some(json!({"currentPassword": "correct horse", "newPassword": format!("new password {i}")}))).0)
                })
            })
            .collect();
        asked.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let changed: Vec<usize> = answers.iter().filter(|(_, st)| *st == 200).map(|(i, _)| *i).collect();
    assert_eq!(changed.len(), 1, "{answers:?}");
    assert!(answers.iter().all(|(_, st)| [200, 401].contains(st)), "{answers:?}");
    assert_eq!(p.get("/me", &sessions[changed[0]]).0, 200, "whoever was told it changed is still signed in");
    assert_eq!(login(&p, &format!("new password {}", changed[0])).0, 200);
}
