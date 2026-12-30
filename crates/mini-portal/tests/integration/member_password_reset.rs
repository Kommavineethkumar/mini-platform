//! `POST /orgs/{org}/members/{user}/password-reset`: an org owner issues a one-time code for a member
//! who forgot their password; the member redeems it at `POST /auth/recover`. The guards keep it from
//! becoming an account takeover.

use crate::common::*;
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

#[test]
fn a_code_ends_with_its_issuers_right_to_make_one() {
    let p = start();
    let (op, _) = p.register("op@acme.test", "Op", None);
    let a = org(&p, &op, "a");
    let b = org(&p, &op, "b");
    let (owner, owner_id) = p.join(&op, &a, "owner@acme.test", "owner", &[]);
    let (_, member) = p.join(&op, &a, "bob@acme.test", "member", &[]);
    let code = |by: &str| p.ok(p.post(&reset_path(&a, &member), by, json!({})))["code"].as_str().unwrap().to_owned();
    let redeem = |code: &str| p.call("POST", "/auth/recover", None, Some(json!({"email": "bob@acme.test", "code": code, "password": "taken over"}))).0;
    let owner_role = |role: &str| p.ok(p.patch(&format!("/orgs/{a}/members/{owner_id}"), &op, json!({"role": role})));

    // The owner is lowered: the code they kept opens nothing.
    let kept = code(&owner);
    owner_role("member");
    assert_eq!(redeem(&kept), 401);
    owner_role("owner");

    // The member has joined another organization since: that one's data is out of this owner's reach.
    let kept = code(&owner);
    let invite = p.ok(p.post(&format!("/orgs/{b}/invites"), &op, json!({"email": "bob@acme.test", "role": "member"})));
    let bob = p.login("bob@acme.test");
    p.ok(p.post("/invites/accept", &bob, json!({"token": invite["token"]})));
    assert_eq!(redeem(&kept), 401);
    p.ok(p.delete(&format!("/orgs/{b}/members/{member}"), &op));

    // The owner is gone.
    let kept = code(&owner);
    p.ok(p.delete(&format!("/orgs/{a}/members/{owner_id}"), &op));
    assert_eq!(redeem(&kept), 401);

    assert_eq!(login(&p, "bob@acme.test", "correct horse"), 200, "the password never changed");
    assert_eq!(redeem(&code(&op)), 200, "a code from somebody who still may works");
}
