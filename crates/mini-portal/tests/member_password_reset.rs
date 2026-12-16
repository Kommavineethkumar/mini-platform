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

    let body = p.ok(p.post(&reset_path(&a, &member), &owner, json!({})));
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
    assert_eq!(p.post(&reset_path(&a, &member), &op, json!({})).0, 200);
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

    let issued = p.ok(p.post(&reset_path(&a, &member), &owner, json!({})));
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

    let first = p.ok(p.post(&reset_path(&a, &member), &owner, json!({})))["code"].as_str().unwrap().to_owned();
    let second = p.ok(p.post(&reset_path(&a, &member), &owner, json!({})))["code"].as_str().unwrap().to_owned();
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
