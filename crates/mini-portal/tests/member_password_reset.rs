//! `POST /orgs/{org}/members/{user}/password-reset`: an org owner issues a one-time code for a member
//! who forgot their password; the member redeems it at `POST /auth/recover`. The guards keep it from
//! becoming an account takeover.

mod common;
use common::*;
use serde_json::json;

fn org(p: &TestPortal, op: &str, slug: &str) -> String {
    p.ok(p.post("/orgs", op, json!({"name": slug, "slug": slug})))["org"]["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

/// The password every account in these tests registers with (`TestPortal::register`): what an owner types again.
const PW: &str = "correct horse";

fn reset_path(org: &str, user: &str) -> String {
    format!("/orgs/{org}/members/{user}/password-reset")
}

fn login(p: &TestPortal, email: &str, password: &str) -> u16 {
    p.call("POST", "/auth/login", None, Some(json!({"email": email, "password": password}))).0
}

#[test]
fn owner_reset_code_lets_the_member_set_a_new_password() {
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let (owner, _) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (member_token, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);

    let body = p.ok(p.post(&reset_path(&a, &member), &owner, json!({"password": PW})));
    let code = body["code"].as_str().unwrap().to_owned();
    assert_eq!(body["email"], "bob@acme.test");
    assert!(body["expiresAt"].as_i64().unwrap() > 0);
    // Nothing changes until the code is redeemed.
    assert_eq!(login(&p, "bob@acme.test", "correct horse"), 200);

    let (st, b) = p.call(
        "POST",
        "/auth/recover",
        None,
        Some(json!({"email": "bob@acme.test", "code": code, "password": "battery staple"})),
    );
    assert_eq!(st, 200, "{b}");
    assert_eq!(login(&p, "bob@acme.test", "battery staple"), 200);
    assert_eq!(login(&p, "bob@acme.test", "correct horse"), 401);
    assert_eq!(p.call("GET", "/me", Some(&member_token), None).0, 401, "old sessions are signed out");

    // The code is single-use.
    let (st, _) = p.call(
        "POST",
        "/auth/recover",
        None,
        Some(json!({"email": "bob@acme.test", "code": code, "password": "another one"})),
    );
    assert_eq!(st, 401);
}

#[test]
fn only_owners_may_issue_and_not_for_themselves_or_the_operator() {
    let p = start();
    let (op, op_body) = p.register("op@acme.test", "Op", None);
    let op_id = op_body["user"]["id"].as_str().unwrap().to_owned();
    let a = org(&p, &op, "a");
    let (owner, owner_id) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (admin, _) = p.join(&op, &a, "admin@acme.test", "admin", &[]);
    let (_, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);

    assert_eq!(p.post(&reset_path(&a, &member), &admin, json!({})).0, 403, "admins are not owners");
    assert_eq!(p.post(&reset_path(&a, &owner_id), &owner, json!({})).0, 400, "use change password for yourself");
    let (st, _) = p.post(&reset_path(&a, &op_id), &owner, json!({}));
    assert!(st == 403 || st == 404, "the operator is out of reach, got {st}");
    assert_eq!(p.post(&reset_path(&a, "usr_missing"), &owner, json!({})).0, 404);
    assert_eq!(p.call("POST", &reset_path(&a, &member), None, Some(json!({}))).0, 401);
}

#[test]
fn a_member_shared_with_another_org_is_out_of_reach() {
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let b = org(&p, &op, "b");
    let (owner, _) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (bob, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);
    let invite = p.ok(p.post(&format!("/orgs/{b}/invites"), &op, json!({"email": "bob@acme.test", "role": "member", "workspaceIds": []})))
        ["token"].as_str().unwrap().to_owned();
    assert_eq!(p.post("/invites/accept", &bob, json!({"token": invite})).0, 200);

    let (st, body) = p.post(&reset_path(&a, &member), &owner, json!({}));
    assert_eq!(st, 403, "{body}");
    // The operator owns every org, so the operator can still help.
    assert_eq!(p.post(&reset_path(&a, &member), &op, json!({"password": PW})).0, 200);
}

#[test]
fn a_removed_member_gets_no_code() {
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let (owner, _) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (_, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);
    assert_eq!(p.call("DELETE", &format!("/orgs/{a}/members/{member}"), Some(&owner), None).0, 200);
    assert_eq!(p.post(&reset_path(&a, &member), &owner, json!({})).0, 404);
}

/// The lockout rule, through the owner: a member who lost their authenticator and their recovery codes gets back in.
/// Issuing the code weakens nothing; redeeming it turns two-step sign-in off with the new password.
#[test]
fn redeeming_an_owner_code_turns_two_step_sign_in_off() {
    use mini_portal::two_step;
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let (owner, _) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (bob, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);
    let sign_in = |password: &str| p.call("POST", "/auth/login", None, Some(json!({"email": "bob@acme.test", "password": password})));

    let setup = p.ok(p.post("/me/two-step/setup", &bob, json!({"password": "correct horse"})));
    let secret = setup["secret"].as_str().unwrap().to_owned();
    let now = (mini_portal::mini_contract::now_ms() / 1000) as u64;
    p.ok(p.post("/me/two-step/confirm", &bob, json!({"code": two_step::code_at(&secret, now).unwrap()})));
    assert_eq!(sign_in("correct horse").1["error"]["detail"]["code"], "two_step_required");

    let issued = p.ok(p.post(&reset_path(&a, &member), &owner, json!({"password": PW})));
    // Until the member uses the code, their two-step sign-in is as it was.
    assert_eq!(sign_in("correct horse").1["error"]["detail"]["code"], "two_step_required");
    assert_eq!(p.ok(p.get("/me/two-step", &bob))["enabled"], true);

    let done = p.call("POST", "/auth/recover", None, Some(json!({"email": "bob@acme.test", "code": issued["code"], "password": "battery staple"})));
    assert_eq!(done.0, 200, "{}", done.1);
    let fresh = sign_in("battery staple");
    assert_eq!(fresh.0, 200, "the new password alone signs in: {}", fresh.1);
    let status = p.ok(p.get("/me/two-step", fresh.1["token"].as_str().unwrap()));
    assert_eq!((status["enabled"].as_bool(), status["recoveryCodesLeft"].as_i64()), (Some(false), Some(0)), "{status}");

    let store = p.portal.as_ref().unwrap().state().store.clone();
    let rows = p.rt.block_on(store.read(|tx| tx.audit(&mini_portal::model::AuditQuery { action: Some("auth.recovery_completed".into()), limit: 10, ..Default::default() }))).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].detail["twoStepTurnedOff"], true);
}

/// An owner reaches only their own org's members: naming another org's member under either org gives no code.
#[test]
fn an_owner_cannot_reset_another_orgs_member() {
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let b = org(&p, &op, "b");
    let (owner_a, _) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (_, outsider) = p.join(&op, &b, "omar@other.test", "member", &[]);

    // Under their own org: not a member there, the same answer as an unknown person.
    assert_eq!(p.post(&reset_path(&a, &outsider), &owner_a, json!({})).0, 404);
    // Under the other org: not an owner of it.
    let (st, body) = p.post(&reset_path(&b, &outsider), &owner_a, json!({}));
    assert!(st == 403 || st == 404, "{st} {body}");
    assert!(body.get("code").is_none(), "{body}");

    let store = p.portal.as_ref().unwrap().state().store.clone();
    let id = outsider.clone();
    assert!(p.rt.block_on(store.read(move |tx| tx.recovery_get(&id))).unwrap().is_none(), "no code was stored");
    assert_eq!(login(&p, "omar@other.test", "correct horse"), 200);
}

/// A second code replaces the first, and a code that ran out resets nothing: the member keeps the password they had.
#[test]
fn a_replaced_or_expired_code_leaves_the_old_password_working() {
    use mini_portal::setup_code;
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let (owner, _) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (bob, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);
    let recover = |code: &str| p.call("POST", "/auth/recover", None, Some(json!({"email": "bob@acme.test", "code": code, "password": "battery staple"}))).0;

    let first = p.ok(p.post(&reset_path(&a, &member), &owner, json!({"password": PW})))["code"].as_str().unwrap().to_owned();
    let second = p.ok(p.post(&reset_path(&a, &member), &owner, json!({"password": PW})))["code"].as_str().unwrap().to_owned();
    assert_ne!(first, second);
    assert_eq!(recover(&first), 401, "the earlier code is replaced");
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let (id, hash) = (member.clone(), setup_code::hash_code(&second));
    p.rt.block_on(store.write(move |tx| tx.recovery_put(&id, &hash, mini_portal::mini_contract::now_ms() - 1))).unwrap();
    assert_eq!(recover(&second), 401, "an expired code");
    assert_eq!(login(&p, "bob@acme.test", "battery staple"), 401);
    assert_eq!(login(&p, "bob@acme.test", "correct horse"), 200);
    assert_eq!(p.call("GET", "/me", Some(&bob), None).0, 200);
}

// ---------------------------------------------------------------- the owner proves it is them

fn issued(p: &TestPortal) -> usize {
    let store = p.portal.as_ref().unwrap().state().store.clone();
    p.rt.block_on(store.read(|tx| tx.audit(&mini_portal::model::AuditQuery { action: Some("auth.recovery_issued".into()), limit: 50, ..Default::default() }))).unwrap().len()
}

/// A signed-in owner session alone gets no code: the owner types their own password again. Who may not issue a code
/// at all hears that first, without being asked for a password.
#[test]
fn issuing_a_code_needs_the_owners_own_password_again() {
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let (owner, _) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (admin, _) = p.join(&op, &a, "admin@acme.test", "admin", &[]);
    let (_, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);
    let path = reset_path(&a, &member);

    for body in [None, Some(json!({})), Some(json!({"password": ""}))] {
        let (st, r) = p.call("POST", &path, Some(&owner), body.clone());
        assert_eq!((st, r["error"]["detail"]["field"].as_str()), (400, Some("password")), "{body:?}: {r}");
        assert!(r.get("code").is_none(), "{r}");
    }
    let (st, r) = p.post(&path, &owner, json!({"password": "not my password"}));
    assert_eq!((st, r["error"]["detail"]["code"].as_str()), (403, Some("wrong_password")), "{r}");
    // The member's password is not the owner's.
    assert_eq!(p.post(&path, &admin, json!({"password": PW})).0, 403, "an admin with the right password is still not an owner");
    assert_eq!(issued(&p), 0, "nothing was issued or recorded");
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let id = member.clone();
    assert!(p.rt.block_on(store.read(move |tx| tx.recovery_get(&id))).unwrap().is_none(), "no code was stored");

    let ok = p.ok(p.post(&path, &owner, json!({"password": PW})));
    assert!(ok["code"].as_str().is_some_and(|c| c.len() > 20), "{ok}");
    assert_eq!(issued(&p), 1);
    // The password is in no audit row.
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let all = format!("{:?}", p.rt.block_on(store.read(|tx| tx.audit(&mini_portal::model::AuditQuery { limit: 500, ..Default::default() }))).unwrap());
    assert!(!all.contains(PW) && !all.contains(ok["code"].as_str().unwrap()));
}

/// Wrong passwords here spend the owner's sign-in failure budget, the one `POST /auth/login` uses, so this route is
/// no faster way to guess a password.
#[test]
fn wrong_passwords_spend_the_owners_sign_in_budget() {
    use mini_portal::ratelimit::{Bucket, RateLimits};
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let (owner, _) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (_, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);
    let path = reset_path(&a, &member);
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits {
        login_failures: Bucket::new(2, std::time::Duration::from_secs(60)),
        ..RateLimits::default()
    });
    // Being asked for the password is not a guess.
    for _ in 0..4 {
        assert_eq!(p.post(&path, &owner, json!({})).0, 400);
    }
    assert_eq!(p.post(&path, &owner, json!({"password": "guess one"})).0, 403);
    assert_eq!(p.post(&path, &owner, json!({"password": "guess two"})).0, 403);
    assert_eq!(p.post(&path, &owner, json!({"password": PW})).0, 429, "even the right password waits");
    assert_eq!(login(&p, "owner@acme.test", PW), 429, "the same budget as signing in");
    assert_eq!(issued(&p), 0);
    p.portal.as_ref().unwrap().state().set_rate_limits(RateLimits::default());
    assert_eq!(p.post(&path, &owner, json!({"password": PW})).0, 200);
}

/// An owner with two-step sign-in on gives a code as well, from the app or a recovery code, and it is used up.
#[test]
fn an_owner_with_two_step_sign_in_gives_their_code_too() {
    use mini_portal::two_step;
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let (owner, _) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (_, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);
    let path = reset_path(&a, &member);
    let now = || (mini_portal::mini_contract::now_ms() / 1000) as u64;
    let setup = p.ok(p.post("/me/two-step/setup", &owner, json!({"password": PW})));
    let secret = setup["secret"].as_str().unwrap().to_owned();
    let on = p.ok(p.post("/me/two-step/confirm", &owner, json!({"code": two_step::code_at(&secret, now()).unwrap()})));
    let recovery = on["recoveryCodes"][0].as_str().unwrap().to_owned();

    let (st, r) = p.post(&path, &owner, json!({"password": PW}));
    assert_eq!((st, r["error"]["detail"]["code"].as_str(), r["error"]["detail"]["field"].as_str()), (403, Some("two_step_required"), Some("code")), "{r}");
    let (st, r) = p.post(&path, &owner, json!({"password": PW, "code": two_step::code_at(&secret, now() + 4 * 30).unwrap()}));
    assert_eq!((st, r["error"]["detail"]["code"].as_str()), (403, Some("two_step_invalid")), "{r}");
    // The right code with the wrong password is a wrong password.
    let next = two_step::code_at(&secret, now() + 30).unwrap();
    let (st, r) = p.post(&path, &owner, json!({"password": "not my password", "code": next}));
    assert_eq!((st, r["error"]["detail"]["code"].as_str()), (403, Some("wrong_password")), "{r}");
    assert_eq!(issued(&p), 0);

    assert_eq!(p.post(&path, &owner, json!({"password": PW, "code": next})).0, 200);
    let (st, r) = p.post(&path, &owner, json!({"password": PW, "code": next}));
    assert_eq!((st, r["error"]["detail"]["code"].as_str()), (403, Some("two_step_invalid")), "the same code again: {r}");
    assert_eq!(p.post(&path, &owner, json!({"password": PW, "code": recovery})).0, 200, "a recovery code stands in for the app");
    assert_eq!(p.post(&path, &owner, json!({"password": PW, "code": recovery})).0, 403, "once");
    assert_eq!(issued(&p), 2);
}

/// An owner who signs in through an identity provider has no password to type here: no code, and a plain reason.
/// A session that ended gets nothing either.
#[test]
fn an_owner_without_a_local_password_or_with_an_ended_session_gets_no_code() {
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let (owner, owner_id) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (_, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);
    let path = reset_path(&a, &member);

    assert_eq!(p.call("POST", "/auth/logout", Some(&owner), None).0, 200);
    assert_eq!(p.post(&path, &owner, json!({"password": PW})).0, 401);

    let fresh = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": "owner@acme.test", "password": PW}))))["token"].as_str().unwrap().to_owned();
    let store = p.portal.as_ref().unwrap().state().store.clone();
    p.rt.block_on(store.write(move |tx| tx.set_password_hash(&owner_id, "!oidc-only"))).unwrap();
    let (st, r) = p.post(&path, &fresh, json!({"password": PW}));
    assert_eq!((st, r["error"]["detail"]["code"].as_str()), (400, Some("no_local_password")), "{r}");
    assert_eq!(issued(&p), 0);
}
