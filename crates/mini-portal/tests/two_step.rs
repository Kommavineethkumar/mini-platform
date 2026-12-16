//! Two-step sign-in (`/me/two-step…` and the `code` of `POST /auth/login`). Real Portal HTTP over a disposable store.
//! The clock rules (one step either side, a step used once) are pinned on fixed times in `src/two_step.rs`; here the
//! same rules are driven through the routes with the real clock.

mod common;
use common::*;
use mini_portal::ratelimit::{Bucket, RateLimits};
use mini_portal::{model::AuditQuery, recovery, two_step};
use serde_json::{json, Value};
use std::time::Duration;

const EMAIL: &str = "ann@acme.test";
const PASSWORD: &str = "correct horse";

fn unix() -> u64 {
    (mini_portal::mini_contract::now_ms() / 1000) as u64
}

/// The code the person's authenticator app shows `steps` 30-second steps from now.
fn code(secret: &str, steps: i64) -> String {
    two_step::code_at(secret, (unix() as i64 + steps * 30) as u64).unwrap()
}

fn login(p: &TestPortal, code: Option<&str>) -> (u16, Value) {
    p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": PASSWORD, "code": code})))
}

fn token(r: (u16, Value)) -> String {
    assert_eq!(r.0, 200, "{}", r.1);
    r.1["token"].as_str().unwrap().to_owned()
}

fn status(p: &TestPortal, t: &str) -> Value {
    p.ok(p.get("/me/two-step", t))
}

/// Turns two-step sign-in on; returns the secret (as the app holds it) and the recovery codes.
fn enrol(p: &TestPortal, t: &str) -> (String, Vec<String>) {
    let setup = p.ok(p.post("/me/two-step/setup", t, json!({"password": PASSWORD})));
    let secret = setup["secret"].as_str().unwrap().to_owned();
    let done = p.ok(p.post("/me/two-step/confirm", t, json!({"code": code(&secret, 0)})));
    let codes = done["recoveryCodes"].as_array().unwrap().iter().map(|c| c.as_str().unwrap().to_owned()).collect();
    (secret, codes)
}

fn audit(p: &TestPortal, action: &str) -> Vec<mini_portal::model::AuditRow> {
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let action = action.to_owned();
    p.rt.block_on(store.read(move |tx| tx.audit(&AuditQuery { action: Some(action), limit: 100, ..Default::default() }))).unwrap()
}

fn all_audit(p: &TestPortal) -> String {
    let store = p.portal.as_ref().unwrap().state().store.clone();
    format!("{:?}", p.rt.block_on(store.read(move |tx| tx.audit(&AuditQuery { limit: 500, ..Default::default() }))).unwrap())
}

#[test]
fn enrolling_takes_the_password_then_a_code_and_shows_recovery_codes_once() {
    let p = start();
    let (t, v) = p.register(EMAIL, "Ann", None);
    assert_eq!(status(&p, &t), json!({"enabled": false, "pending": false, "recoveryCodesLeft": 0, "available": true}));

    let setup = p.ok(p.post("/me/two-step/setup", &t, json!({"password": PASSWORD})));
    let secret = setup["secret"].as_str().unwrap().to_owned();
    assert_eq!(secret.len(), 32);
    assert_eq!(setup["otpauthUri"], format!("otpauth://totp/Mini:ann%40acme.test?secret={secret}&issuer=Mini&algorithm=SHA1&digits=6&period=30"));
    assert_eq!((setup["digits"].as_i64(), setup["period"].as_i64(), setup["algorithm"].as_str()), (Some(6), Some(30), Some("SHA1")));
    // A secret nobody confirmed asks for nothing at sign-in: an abandoned setup cannot lock anyone out.
    assert_eq!(status(&p, &t)["pending"], true);
    assert_eq!(login(&p, None).0, 200);

    // A wrong code leaves it off.
    let (st, body) = p.post("/me/two-step/confirm", &t, json!({"code": "000000"}));
    if code(&secret, 0) != "000000" && code(&secret, -1) != "000000" && code(&secret, 1) != "000000" {
        assert_eq!((st, body["error"]["detail"]["code"].as_str()), (403, Some("two_step_invalid")), "{body}");
        assert_eq!(status(&p, &t)["enabled"], false);
    }
    let done = p.ok(p.post("/me/two-step/confirm", &t, json!({"code": code(&secret, 0)})));
    let codes: Vec<&str> = done["recoveryCodes"].as_array().unwrap().iter().map(|c| c.as_str().unwrap()).collect();
    assert_eq!(codes.len(), 10);
    assert!(codes.iter().all(|c| c.len() == 19));
    assert_eq!(status(&p, &t), json!({"enabled": true, "pending": false, "recoveryCodesLeft": 10, "available": true}));

    // Nothing gives the secret or the recovery codes back afterwards.
    for path in ["/me/two-step", "/me", "/me/devices"] {
        let text = p.ok(p.get(path, &t)).to_string();
        assert!(!text.contains(&secret) && !codes.iter().any(|c| text.contains(c)), "{path}");
    }
    let again = p.post("/me/two-step/setup", &t, json!({"password": PASSWORD}));
    assert_eq!((again.0, again.1["error"]["detail"]["code"].as_str()), (409, Some("two_step_on")), "{}", again.1);
    assert_eq!(p.post("/me/two-step/confirm", &t, json!({"code": code(&secret, 1)})).0, 409);

    // Audited without the secret, a code or a recovery code; the codes are stored as hashes only.
    let rows = audit(&p, "auth.two_step_on");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].target_id, v["user"]["id"].as_str().unwrap());
    let logged = all_audit(&p);
    assert!(!logged.contains(&secret) && !codes.iter().any(|c| logged.contains(c)) && !logged.contains(PASSWORD));
    let dir = p._dir.as_ref().unwrap().path();
    let db = std::fs::read_dir(dir).unwrap().filter_map(|e| e.ok()).map(|e| e.path()).filter(|f| f.is_file())
        .map(|f| String::from_utf8_lossy(&std::fs::read(f).unwrap()).into_owned()).collect::<String>();
    assert!(!db.is_empty() && !codes.iter().any(|c| db.contains(c)), "a recovery code is not stored as it is");
}

#[test]
fn setup_needs_the_right_password() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let (st, body) = p.post("/me/two-step/setup", &t, json!({"password": "not my password"}));
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (403, Some("wrong_password")), "{body}");
    assert_eq!(p.post("/me/two-step/setup", &t, json!({})).0, 400);
    assert_eq!(p.call("POST", "/me/two-step/setup", None, Some(json!({"password": PASSWORD}))).0, 401);
    assert_eq!(p.call("GET", "/me/two-step", None, None).0, 401);
    assert_eq!(status(&p, &t)["pending"], false);
    assert_eq!(p.post("/me/two-step/confirm", &t, json!({"code": "123456"})).1["error"]["detail"]["code"], "two_step_not_started");
}

#[test]
fn sign_in_asks_for_the_code_as_a_second_step() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let (secret, _) = enrol(&p, &t);
    assert_eq!(p.get("/me", &t).0, 200, "turning it on keeps this session");

    // The password alone: no session, and the answer says what is missing.
    let (st, body) = login(&p, None);
    assert_eq!(st, 401, "{body}");
    assert_eq!(body["error"]["code"], "unauthenticated");
    assert_eq!(body["error"]["detail"]["code"], "two_step_required");
    assert!(body["token"].is_null());
    assert_eq!(login(&p, Some("  ")).1["error"]["detail"]["code"], "two_step_required");
    // A wrong password says nothing about two-step sign-in.
    let wrong = p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": "not my password", "code": code(&secret, 1)})));
    assert_eq!((wrong.0, &wrong.1["error"]["detail"]), (401, &Value::Null), "{}", wrong.1);

    // The enrolment code was used up; the next step's code signs in (the clock may be one step out).
    let new = token(login(&p, Some(&code(&secret, 1))));
    assert_eq!(p.get("/me", &new).0, 200);
    let rows = audit(&p, "auth.login");
    assert_eq!(rows.iter().filter(|r| r.detail["twoStep"] == "app").count(), 1);
}

#[test]
fn a_code_cannot_be_replayed_or_come_from_outside_the_window() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let (secret, _) = enrol(&p, &t);
    // The code that confirmed the setup is spent.
    let (st, body) = login(&p, Some(&code(&secret, 0)));
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (401, Some("two_step_invalid")), "{body}");
    // Two steps away from the server's clock is too far, either way.
    assert_eq!(login(&p, Some(&code(&secret, -3))).0, 401);
    assert_eq!(login(&p, Some(&code(&secret, 3))).0, 401);
    // One step ahead is inside the window: it works once.
    let next = code(&secret, 1);
    assert_eq!(login(&p, Some(&next)).0, 200);
    let (st, body) = login(&p, Some(&next));
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (401, Some("two_step_invalid")), "the same code again: {body}");
    // …and so is every older code, even one still inside the window.
    assert_eq!(login(&p, Some(&code(&secret, 0))).0, 401);
    // Spaces, as apps show them, are fine; other shapes are just wrong codes.
    for junk in ["12345", "1234567", "abcdef", &"9".repeat(200)] {
        assert_eq!(login(&p, Some(junk)).0, 401, "{junk}");
    }
}

#[test]
fn wrong_codes_share_the_login_failure_budget() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let (secret, _) = enrol(&p, &t);
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits {
        login_failures: Bucket::new(3, Duration::from_secs(60)),
        ..RateLimits::default()
    });
    // Being asked for the code is not a failure, however often.
    for _ in 0..5 {
        assert_eq!(login(&p, None).1["error"]["detail"]["code"], "two_step_required");
    }
    // One wrong password and two wrong codes, at sign-in and at "turn off", spend the same three.
    assert_eq!(p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": "not my password"}))).0, 401);
    assert_eq!(login(&p, Some(&code(&secret, -4))).0, 401);
    let (st, body) = p.post("/me/two-step/disable", &t, json!({"password": PASSWORD, "code": code(&secret, 4)}));
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (403, Some("two_step_invalid")), "{body}");
    let (st, hs, body) = p.post_with_headers("/auth/login", None, json!({"email": EMAIL, "password": PASSWORD, "code": code(&secret, 1)}));
    assert_eq!(st, 429, "even the right code waits once the budget is spent: {body}");
    assert!(hs.iter().any(|(k, _)| k.eq_ignore_ascii_case("retry-after")));
    for path in ["/me/two-step/disable", "/me/two-step/recovery-codes"] {
        assert_eq!(p.post(path, &t, json!({"password": PASSWORD, "code": code(&secret, 1)})).0, 429, "{path}");
    }
    assert_eq!(status(&p, &t)["enabled"], true);
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits::default());
    assert_eq!(login(&p, Some(&code(&secret, 1))).0, 200, "the code that waited was not used up");
}

/// Guesses shaped like a recovery code are wrong codes like any other: they spend the same budget.
#[test]
fn wrong_recovery_codes_share_the_login_failure_budget() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let (secret, codes) = enrol(&p, &t);
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits {
        login_failures: Bucket::new(2, Duration::from_secs(60)),
        ..RateLimits::default()
    });
    assert_eq!(login(&p, Some("ABCD-EFGH-JKLM-NPQR")).1["error"]["detail"]["code"], "two_step_invalid");
    assert_eq!(login(&p, Some("WXYZ-2345-6789-ABCD")).1["error"]["detail"]["code"], "two_step_invalid");
    assert_eq!(login(&p, Some(&codes[0])).0, 429, "a real recovery code waits too");
    assert_eq!(login(&p, Some(&code(&secret, 1))).0, 429);
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits::default());
    assert_eq!(login(&p, Some(&codes[0])).0, 200, "the code that waited was not used up");
    assert_eq!(status(&p, &t)["recoveryCodesLeft"], 9);
}

/// Sessions made with the password alone do not outlive the moment two-step sign-in goes on: confirming signs every
/// other session of the account out, in the same write, and keeps the one that asked.
#[test]
fn turning_it_on_signs_the_other_sessions_out() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let elsewhere = token(login(&p, None));
    let phone = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": PASSWORD, "device": {"name": "Phone", "os": "ios", "miniVersion": "1.0.0"}}))));
    let phone = phone["token"].as_str().unwrap().to_owned();
    let (other, _) = p.register("bob@acme.test", "Bob", None);

    let setup = p.ok(p.post("/me/two-step/setup", &t, json!({"password": PASSWORD})));
    let secret = setup["secret"].as_str().unwrap().to_owned();
    // Setting it up, and a wrong code, end nothing.
    assert_eq!(p.post("/me/two-step/confirm", &t, json!({"code": code(&secret, 5)})).0, 403);
    assert_eq!(p.get("/me", &elsewhere).0, 200);
    assert_eq!(p.get("/me", &phone).0, 200);

    let done = p.ok(p.post("/me/two-step/confirm", &t, json!({"code": code(&secret, 0)})));
    assert_eq!(done["otherSessionsRevoked"], 2, "{done}");
    assert_eq!(p.get("/me", &elsewhere).0, 401, "a session from before two-step sign-in is signed out");
    assert_eq!(p.get("/me", &phone).0, 401, "and so is a device's");
    assert_eq!(p.get("/me", &t).0, 200, "the session that turned it on stays");
    assert_eq!(p.get("/me", &other).0, 200, "another person's session is not touched");
    assert_eq!(audit(&p, "auth.two_step_on")[0].detail["otherSessionsRevoked"], 2);
    // Signing in again elsewhere now takes the code.
    assert_eq!(login(&p, None).1["error"]["detail"]["code"], "two_step_required");
}

#[test]
fn turning_it_off_needs_the_password_and_a_code() {
    let p = start();
    let (t, v) = p.register(EMAIL, "Ann", None);
    let off = "/me/two-step/disable";
    assert_eq!(p.post(off, &t, json!({"password": PASSWORD, "code": "123456"})).1["error"]["detail"]["code"], "two_step_off");
    let (secret, _) = enrol(&p, &t);
    assert_eq!(p.post(off, &t, json!({"code": code(&secret, 1)})).0, 400, "no password");
    assert_eq!(p.post(off, &t, json!({"password": PASSWORD})).0, 400, "no code");
    let (st, body) = p.post(off, &t, json!({"password": "not my password", "code": code(&secret, 1)}));
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (403, Some("wrong_password")), "{body}");
    let (st, body) = p.post(off, &t, json!({"password": PASSWORD, "code": code(&secret, 0)}));
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (403, Some("two_step_invalid")), "a used code: {body}");
    assert_eq!(status(&p, &t)["enabled"], true);
    assert_eq!(login(&p, None).0, 401);
    assert!(audit(&p, "auth.two_step_off").is_empty());

    assert_eq!(p.ok(p.post(off, &t, json!({"password": PASSWORD, "code": code(&secret, 1)}))), json!({"ok": true}));
    assert_eq!(status(&p, &t), json!({"enabled": false, "pending": false, "recoveryCodesLeft": 0, "available": true}));
    assert_eq!(login(&p, None).0, 200, "the password alone signs in again");
    assert_eq!(p.get("/me", &t).0, 200);
    let rows = audit(&p, "auth.two_step_off");
    assert_eq!((rows.len(), rows[0].target_id.as_str()), (1, v["user"]["id"].as_str().unwrap()));
    // Setting it up again makes a different secret; the old app entry is dead.
    let (second, _) = enrol(&p, &t);
    assert_ne!(second, secret);
}

#[test]
fn an_account_without_a_local_password_has_no_two_step_here() {
    let p = start();
    let (t, v) = p.register(EMAIL, "Ann", None);
    let id = v["user"]["id"].as_str().unwrap().to_owned();
    let store = p.portal.as_ref().unwrap().state().store.clone();
    p.rt.block_on(store.write(move |tx| tx.set_password_hash(&id, "!oidc-only"))).unwrap();
    assert_eq!(status(&p, &t)["available"], false);
    let (st, body) = p.post("/me/two-step/setup", &t, json!({"password": PASSWORD}));
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (400, Some("no_local_password")), "{body}");
}

#[test]
fn a_device_waiting_for_approval_cannot_change_two_step() {
    let p = start();
    let w = world(&p);
    p.ok(p.put(&format!("/orgs/{}/policies/devices", w.org), &w.op, json!({"approval": "manual"})));
    p.ok(p.post(&format!("/orgs/{}/policies/devices/publish", w.org), &w.op, json!({})));
    p.join(&w.op, &w.org, EMAIL, "member", &[]);
    let r = p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": PASSWORD, "device": {"name": "Laptop", "os": "linux", "miniVersion": "1"}})));
    assert_eq!(r.1["device"]["status"], "pending", "{}", r.1);
    let pending = r.1["token"].as_str().unwrap();
    assert_eq!(p.get("/me/two-step", pending).0, 403);
    assert_eq!(p.post("/me/two-step/setup", pending, json!({"password": PASSWORD})).0, 403);
}

// ---------------------------------------------------------------- lockout: there is always a way back in

/// Lost the authenticator: a recovery code is the second step, once, and can turn two-step sign-in off.
#[test]
fn a_recovery_code_signs_in_once_and_can_turn_two_step_off() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let (_secret, codes) = enrol(&p, &t);
    // As typed from a printout: lower case, spaces for dashes.
    let typed = codes[0].to_lowercase().replace('-', " ");
    let new = token(login(&p, Some(&typed)));
    assert_eq!(status(&p, &new)["recoveryCodesLeft"], 9);
    let (st, body) = login(&p, Some(&codes[0]));
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (401, Some("two_step_invalid")), "a recovery code works once: {body}");
    assert_eq!(login(&p, Some("AAAA-BBBB-CCCC-DDDD")).0, 401);
    assert_eq!(audit(&p, "auth.login").iter().filter(|r| r.detail["twoStep"] == "recovery_code").count(), 1);
    // Without the app, the person turns it off with the password and another recovery code…
    assert_eq!(p.post("/me/two-step/disable", &new, json!({"password": PASSWORD, "code": codes[1]})).0, 200);
    assert_eq!(audit(&p, "auth.two_step_off")[0].detail["recoveryCodeUsed"], true);
    // …and has a working credential: the password.
    assert_eq!(login(&p, None).0, 200);
    // The old recovery codes went with it.
    enrol(&p, &new);
    assert_eq!(login(&p, Some(&codes[2])).0, 401);
}

#[test]
fn new_recovery_codes_replace_the_old_set() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let (secret, old) = enrol(&p, &t);
    let path = "/me/two-step/recovery-codes";
    assert_eq!(p.post(path, &t, json!({"password": "not my password", "code": code(&secret, 1)})).0, 403);
    assert_eq!(p.post(path, &t, json!({"password": PASSWORD, "code": "000000x"})).0, 403);
    let fresh = p.ok(p.post(path, &t, json!({"password": PASSWORD, "code": code(&secret, 1)})));
    let fresh: Vec<&str> = fresh["recoveryCodes"].as_array().unwrap().iter().map(|c| c.as_str().unwrap()).collect();
    assert_eq!(fresh.len(), 10);
    assert!(old.iter().all(|c| !fresh.contains(&c.as_str())));
    assert_eq!(login(&p, Some(&old[0])).0, 401, "an old code is dead");
    assert_eq!(login(&p, Some(fresh[0])).0, 200);
    assert_eq!(status(&p, &t)["recoveryCodesLeft"], 9);
    // Using every recovery code up still leaves the app (and the reset code below) as ways in.
    for c in &fresh[1..] {
        assert_eq!(login(&p, Some(c)).0, 200);
    }
    assert_eq!(status(&p, &t), json!({"enabled": true, "pending": false, "recoveryCodesLeft": 0, "available": true}));
    assert_eq!(login(&p, Some(&code(&secret, 2))).0, 401, "…and the window still holds");
    assert_eq!(login(&p, Some(&code(&secret, 1))).0, 401, "used for the new codes");
}

/// Lost the authenticator and the recovery codes: the operator's reset code sets a new password and turns two-step
/// sign-in off, in one write. Before the code is used, nothing about the account changes.
#[test]
fn a_reset_code_is_the_way_back_when_the_app_and_the_recovery_codes_are_gone() {
    let p = start();
    let (t, v) = p.register(EMAIL, "Ann", None);
    let (secret, codes) = enrol(&p, &t);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let reset = p.rt.block_on(store.write(|tx| recovery::issue(tx, EMAIL))).unwrap();

    // An issued code that nobody used changes nothing: the old password and the second step still work.
    assert_eq!(login(&p, None).1["error"]["detail"]["code"], "two_step_required");
    assert_eq!(login(&p, Some(&codes[0])).0, 200);
    assert_eq!(p.get("/me", &t).0, 200);
    // A wrong reset code changes nothing either.
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email": EMAIL, "code": "AAAAA-BBBBB-CCCCC-DDDDD-EEEEE", "password": "battery staple"}))).0, 401);
    assert_eq!(status(&p, &t)["enabled"], true);

    let done = p.call("POST", "/auth/recover", None, Some(json!({"email": EMAIL, "code": reset, "password": "battery staple"})));
    assert_eq!(done.0, 200, "{}", done.1);
    // The new password alone signs in: no code is asked, and the old factors are gone.
    let fresh = p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": "battery staple"})));
    let fresh = token(fresh);
    assert_eq!(status(&p, &fresh), json!({"enabled": false, "pending": false, "recoveryCodesLeft": 0, "available": true}));
    assert_eq!(login(&p, Some(&code(&secret, 1))).0, 401, "the old password is gone");
    assert_eq!(p.get("/me", &t).0, 401, "old sessions ended");
    let rows = audit(&p, "auth.recovery_completed");
    assert_eq!((rows.len(), &rows[0].detail["twoStepTurnedOff"]), (1, &json!(true)));
    assert_eq!(rows[0].target_id, v["user"]["id"].as_str().unwrap());
    // The person can set two-step sign-in up again, with a new secret.
    let again = p.ok(p.post("/me/two-step/setup", &fresh, json!({"password": "battery staple"})));
    assert_ne!(again["secret"], secret.as_str());
    p.ok(p.post("/me/two-step/confirm", &fresh, json!({"code": code(again["secret"].as_str().unwrap(), 0)})));
    assert_eq!(status(&p, &fresh)["enabled"], true);
}

/// A reset racing a sign-in: whichever commits first, the account ends with exactly one working password, the
/// session a racing sign-in got does not outlive the reset, and the new password signs in.
#[test]
fn a_reset_racing_a_sign_in_never_leaves_the_account_without_a_way_in() {
    let p = start();
    let (_t, _) = p.register(EMAIL, "Ann", None);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    for round in 0..4 {
        let old = if round == 0 { PASSWORD.to_owned() } else { format!("password number {}", round - 1) };
        let new = format!("password number {round}");
        let reset = p.rt.block_on(store.write(|tx| recovery::issue(tx, EMAIL))).unwrap();
        let (signed_in, recovered) = std::thread::scope(|s| {
            let a = s.spawn(|| p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": old}))));
            let b = s.spawn(|| p.call("POST", "/auth/recover", None, Some(json!({"email": EMAIL, "code": reset, "password": new}))));
            (a.join().unwrap(), b.join().unwrap())
        });
        assert_eq!(recovered.0, 200, "{}", recovered.1);
        assert!(matches!(signed_in.0, 200 | 401), "{}", signed_in.1);
        if let Some(raced) = signed_in.1["token"].as_str() {
            assert_eq!(p.get("/me", raced).0, 401, "a session from the old password does not outlive the reset");
        }
        assert_eq!(p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": old}))).0, 401);
        assert_eq!(p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": new}))).0, 200, "round {round}");
    }
}

/// Every state the routes can leave an account in has a credential that signs in.
#[test]
fn no_path_leaves_an_account_with_no_working_credential() {
    let p = start();
    let (t, _) = p.register(EMAIL, "Ann", None);
    let works = |code: Option<&str>| login(&p, code).0 == 200;
    assert!(works(None), "new account: the password");
    p.ok(p.post("/me/two-step/setup", &t, json!({"password": PASSWORD})));
    assert!(works(None), "setup started and abandoned: the password");
    p.ok(p.post("/me/two-step/setup", &t, json!({"password": PASSWORD})));
    assert!(works(None), "setup started twice: the password");
    assert_eq!(p.post("/me/two-step/confirm", &t, json!({"code": "12"})).0, 403);
    assert!(works(None), "a failed confirmation: the password");
    let (secret, codes) = enrol(&p, &t);
    assert!(works(Some(&code(&secret, 1))), "on: the password and the app");
    assert!(works(Some(&codes[0])), "on: the password and a recovery code");
    assert_eq!(p.post("/me/two-step/disable", &t, json!({"password": PASSWORD, "code": "nope"})).0, 403);
    assert!(works(Some(&codes[1])), "a failed turn-off: still the password and a recovery code");
    // Changing the password keeps two-step sign-in as it is.
    p.ok(p.post("/auth/password", &t, json!({"currentPassword": PASSWORD, "newPassword": "battery staple"})));
    let r = p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": "battery staple", "code": codes[2]})));
    assert_eq!(r.0, 200, "after a password change: the new password and a recovery code: {}", r.1);
    // With the app and every recovery code gone, the reset code is left, and after it the new password alone.
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let reset = p.rt.block_on(store.write(|tx| recovery::issue(tx, EMAIL))).unwrap();
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email": EMAIL, "code": reset, "password": PASSWORD}))).0, 200);
    assert!(works(None), "after a reset: the new password alone");
}
