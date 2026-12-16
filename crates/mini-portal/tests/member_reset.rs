//! `POST /orgs/{org}/members/{user}/reset-code`: an org admin issues a member the one-time reset code the operator
//! console issues with `mini portal recover-account`. Real Portal HTTP over a disposable store.

mod common;
use common::*;
use mini_portal::{model::AuditQuery, setup_code, two_step};
use serde_json::{json, Value};

const MEMBER: &str = "mia@acme.test";
const OLD: &str = "correct horse";
const NEW: &str = "battery staple";

fn path(org: &str, user: &str) -> String {
    format!("/orgs/{org}/members/{user}/reset-code")
}

fn login(p: &TestPortal, email: &str, password: &str) -> (u16, Value) {
    p.call("POST", "/auth/login", None, Some(json!({"email": email, "password": password})))
}

fn audit(p: &TestPortal, action: &str) -> Vec<mini_portal::model::AuditRow> {
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let action = action.to_owned();
    p.rt.block_on(store.read(move |tx| tx.audit(&AuditQuery { action: Some(action), limit: 100, ..Default::default() }))).unwrap()
}

/// An org with an admin who is not the portal's operator, and a plain member.
struct Team {
    w: World,
    admin: String,
    admin_id: String,
    member: String,
    member_id: String,
}

fn team(p: &TestPortal) -> Team {
    let w = world(p);
    let (admin, admin_id) = p.join(&w.op, &w.org, "ada@acme.test", "admin", &[]);
    let (member, member_id) = p.join(&w.op, &w.org, MEMBER, "member", &[]);
    Team { w, admin, admin_id, member, member_id }
}

#[test]
fn an_admin_issues_a_code_the_member_uses_to_set_a_new_password() {
    let p = start();
    let t = team(&p);
    let (st, body) = p.post(&path(&t.w.org, &t.member_id), &t.admin, json!({}));
    assert_eq!(st, 200, "{body}");
    let code = body["code"].as_str().unwrap().to_owned();
    assert_eq!(code.len(), 29);
    assert_eq!(body["email"], MEMBER);
    assert_eq!(body["twoStepOn"], false);
    let ttl = body["expiresAt"].as_i64().unwrap() - mini_portal::mini_contract::now_ms();
    assert!((14 * 60_000..=15 * 60_000).contains(&ttl), "fifteen minutes: {ttl}");
    // It never shows a password or its hash, and only the code's hash is stored.
    let text = body.to_string();
    assert!(!text.contains(OLD) && !text.contains("argon2") && !text.to_lowercase().contains("password"), "{text}");
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let id = t.member_id.clone();
    let stored = p.rt.block_on(store.read(move |tx| tx.recovery_get(&id))).unwrap().unwrap();
    assert_eq!(stored.0, setup_code::hash_code(&code));

    // Issuing changes nothing yet: the member's password and session still work.
    assert_eq!(login(&p, MEMBER, OLD).0, 200);
    assert_eq!(p.get("/me", &t.member).0, 200);

    // Audited in the org, by the admin, about the member, without the code.
    let rows = audit(&p, "auth.recovery_issued");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].org_id.as_deref(), Some(t.w.org.as_str()));
    assert_eq!(rows[0].actor_user_id.as_deref(), Some(t.admin_id.as_str()));
    assert_eq!(rows[0].target_id, t.member_id);
    assert_eq!(rows[0].detail, json!({"channel": "org_admin"}));
    assert!(!format!("{rows:?}").contains(&code));
    let seen = p.ok(p.get(&format!("/orgs/{}/audit?action=auth.recovery_issued", t.w.org), &t.admin));
    assert_eq!(seen["entries"].as_array().or(seen["audit"].as_array()).or(seen["rows"].as_array()).map(Vec::len), Some(1), "{seen}");
    assert!(!seen.to_string().contains(&code));

    // The member redeems it exactly as an operator-issued code.
    let done = p.call("POST", "/auth/recover", None, Some(json!({"email": MEMBER, "code": code, "password": NEW})));
    assert_eq!(done.0, 200, "{}", done.1);
    assert_eq!(login(&p, MEMBER, OLD).0, 401);
    assert_eq!(login(&p, MEMBER, NEW).0, 200);
    assert_eq!(p.get("/me", &t.member).0, 401, "the member's old sessions ended");
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email": MEMBER, "code": code, "password": "third password"}))).0, 401, "once");
    assert_eq!(p.get("/me", &t.admin).0, 200, "the admin is untouched");
}

#[test]
fn only_an_admin_of_that_org_may_issue_one() {
    let p = start();
    let t = team(&p);
    let (peer, peer_id) = p.join(&t.w.op, &t.w.org, "pat@acme.test", "member", &[]);
    assert_eq!(p.post(&path(&t.w.org, &t.member_id), &peer, json!({})).0, 403, "a member");
    assert_eq!(p.post(&path(&t.w.org, &peer_id), &t.member, json!({})).0, 403);
    assert_eq!(p.call("POST", &path(&t.w.org, &t.member_id), None, Some(json!({}))).0, 401);
    assert!(audit(&p, "auth.recovery_issued").is_empty());
    assert_eq!(login(&p, MEMBER, OLD).0, 200);
}

#[test]
fn it_cannot_be_used_on_another_orgs_member() {
    let p = start();
    let t = team(&p);
    // A second org with its own admin and member, on the same portal.
    let other = p.ok(p.post("/orgs", &t.w.op, json!({"name": "Other", "slug": "other"})))["org"]["id"].as_str().unwrap().to_owned();
    let (other_admin, _) = p.join(&t.w.op, &other, "olga@other.test", "admin", &[]);
    let (_, outsider_id) = p.join(&t.w.op, &other, "omar@other.test", "member", &[]);

    // Acme's admin names Other's member under their own org: not a member there.
    let (st, body) = p.post(&path(&t.w.org, &outsider_id), &t.admin, json!({}));
    assert_eq!((st, body["error"]["message"].as_str()), (404, Some("Member not found.")), "{body}");
    // …and under the other org: not in it at all, so it answers as if that org did not exist.
    assert_eq!(p.post(&path(&other, &outsider_id), &t.admin, json!({})).0, 404);
    assert_eq!(p.post(&path(&other, &t.member_id), &other_admin, json!({})).0, 404);
    // An unknown person answers the same as someone else's member.
    assert_eq!(p.post(&path(&t.w.org, "usr_nobody"), &t.admin, json!({})).1["error"]["message"], "Member not found.");

    // Someone who belongs to both orgs: the code would open the whole account, so neither org's admin may issue it.
    let invite = p.ok(p.post(&format!("/orgs/{other}/invites"), &other_admin, json!({"email": MEMBER, "role": "member", "workspaceIds": []})))["token"].as_str().unwrap().to_owned();
    assert_eq!(p.post("/invites/accept", &t.member, json!({"token": invite})).0, 200);
    for (org, admin) in [(&t.w.org, &t.admin), (&other, &other_admin)] {
        let (st, body) = p.post(&path(org, &t.member_id), admin, json!({}));
        assert_eq!((st, body["error"]["detail"]["code"].as_str()), (403, Some("other_org_member")), "{body}");
    }
    assert!(audit(&p, "auth.recovery_issued").is_empty());
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let id = t.member_id.clone();
    assert!(p.rt.block_on(store.read(move |tx| tx.recovery_get(&id))).unwrap().is_none(), "no code was stored");
    // The portal's operator answers for the whole portal and may.
    assert_eq!(p.post(&path(&t.w.org, &t.member_id), &t.w.op, json!({})).0, 200);
}

#[test]
fn it_is_refused_for_yourself_the_operator_an_owner_and_a_removed_member() {
    let p = start();
    let t = team(&p);
    let code_of = |r: (u16, Value)| (r.0, r.1["error"]["detail"]["code"].as_str().map(str::to_owned));
    assert_eq!(code_of(p.post(&path(&t.w.org, &t.admin_id), &t.admin, json!({}))), (400, Some("own_account".into())));
    // `world` registers the first account, the portal's operator, who owns the org.
    let op_id = p.ok(p.get("/me", &t.w.op))["user"]["id"].as_str().unwrap().to_owned();
    assert_eq!(code_of(p.post(&path(&t.w.org, &op_id), &t.admin, json!({}))), (403, Some("operator_account".into())));
    let (_, owner_id) = p.join(&t.w.op, &t.w.org, "olive@acme.test", "owner", &[]);
    assert_eq!(code_of(p.post(&path(&t.w.org, &owner_id), &t.admin, json!({}))), (403, Some("owner_account".into())));
    let (owner2, _) = p.join(&t.w.op, &t.w.org, "otto@acme.test", "owner", &[]);
    assert_eq!(p.post(&path(&t.w.org, &owner_id), &owner2, json!({})).0, 200, "an owner may reset an owner");
    // Someone removed from the org is no longer this admin's to reset.
    p.ok(p.call("DELETE", &format!("/orgs/{}/members/{}", t.w.org, t.member_id), Some(&t.w.op), None));
    assert_eq!(p.post(&path(&t.w.org, &t.member_id), &t.admin, json!({})).0, 404);
    // An account with no local password has nothing to reset here.
    let (_, sso_id) = p.join(&t.w.op, &t.w.org, "sam@acme.test", "member", &[]);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let id = sso_id.clone();
    p.rt.block_on(store.write(move |tx| tx.set_password_hash(&id, "!oidc-only"))).unwrap();
    assert_eq!(code_of(p.post(&path(&t.w.org, &sso_id), &t.admin, json!({}))), (400, Some("no_local_password".into())));
}

/// The lockout rule, through the admin: a member who lost their authenticator and their recovery codes gets back in.
#[test]
fn the_code_is_the_way_back_for_a_member_who_lost_their_second_step() {
    let p = start();
    let t = team(&p);
    let setup = p.ok(p.post("/me/two-step/setup", &t.member, json!({"password": OLD})));
    let secret = setup["secret"].as_str().unwrap().to_owned();
    let now = (mini_portal::mini_contract::now_ms() / 1000) as u64;
    p.ok(p.post("/me/two-step/confirm", &t.member, json!({"code": two_step::code_at(&secret, now).unwrap()})));
    assert_eq!(login(&p, MEMBER, OLD).1["error"]["detail"]["code"], "two_step_required");

    let issued = p.ok(p.post(&path(&t.w.org, &t.member_id), &t.admin, json!({})));
    assert_eq!(issued["twoStepOn"], true, "the admin is told the reset also turns two-step sign-in off");
    // Until the member uses the code their two-step sign-in is as it was: the admin holding a code is not a way in
    // without the member's email address step below, and nothing has been weakened yet.
    assert_eq!(login(&p, MEMBER, OLD).1["error"]["detail"]["code"], "two_step_required");
    let done = p.call("POST", "/auth/recover", None, Some(json!({"email": MEMBER, "code": issued["code"], "password": NEW})));
    assert_eq!(done.0, 200, "{}", done.1);
    let fresh = login(&p, MEMBER, NEW);
    assert_eq!(fresh.0, 200, "the new password alone signs in: {}", fresh.1);
    let status = p.ok(p.get("/me/two-step", fresh.1["token"].as_str().unwrap()));
    assert_eq!(status["enabled"], false);
    assert_eq!(audit(&p, "auth.recovery_completed")[0].detail["twoStepTurnedOff"], true);
}

/// A second code replaces the first, and a code that ran out resets nothing: the member keeps the password they had.
#[test]
fn a_replaced_or_expired_code_leaves_the_old_password_working() {
    let p = start();
    let t = team(&p);
    let first = p.ok(p.post(&path(&t.w.org, &t.member_id), &t.admin, json!({})))["code"].as_str().unwrap().to_owned();
    let second = p.ok(p.post(&path(&t.w.org, &t.member_id), &t.admin, json!({})))["code"].as_str().unwrap().to_owned();
    assert_ne!(first, second);
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email": MEMBER, "code": first, "password": NEW}))).0, 401);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let (id, hash) = (t.member_id.clone(), setup_code::hash_code(&second));
    p.rt.block_on(store.write(move |tx| tx.recovery_put(&id, &hash, mini_portal::mini_contract::now_ms() - 1))).unwrap();
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email": MEMBER, "code": second, "password": NEW}))).0, 401);
    assert_eq!(login(&p, MEMBER, NEW).0, 401);
    assert_eq!(login(&p, MEMBER, OLD).0, 200);
    assert_eq!(p.get("/me", &t.member).0, 200);
}
