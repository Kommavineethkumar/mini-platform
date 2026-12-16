//! P72: real Portal HTTP and disposable store; no real accounts or external services.
use crate::common;
use common::*;
use mini_portal::{recovery, setup_code};
use serde_json::json;

#[test]
fn recovery_preserves_identity_memberships_and_revokes_old_sessions() {
    let p = start();
    let (op, _) = p.register("operator@example.test", "Operator", None);
    let a = p.ok(p.post("/orgs", &op, json!({"name":"A","slug":"a"})))["org"]["id"].as_str().unwrap().to_owned();
    let b = p.ok(p.post("/orgs", &op, json!({"name":"B","slug":"b"})))["org"]["id"].as_str().unwrap().to_owned();
    let workspace = p.ok(p.post(&format!("/orgs/{a}/workspaces"), &op, json!({"name":"Work"})))["workspace"]["id"].as_str().unwrap().to_owned();
    let email = "person@example.test";
    let (token, user) = p.join(&op, &a, email, "member", &[&workspace]);
    let task = p.ok(p.post(&format!("/workspaces/{workspace}/tasks"), &token, json!({"title":"Survives recovery"})))["task"]["id"].as_str().unwrap().to_owned();
    let project = p.ok(p.post(&format!("/workspaces/{workspace}/projects"), &op, json!({"name":"Reviewed work"})))
        ["project"]["id"].as_str().unwrap().to_owned();
    let board_path = format!("/projects/{project}/board");
    let columns = p.ok(p.get(&board_path, &token))["board"]["columns"].clone();
    p.ok(p.put(&format!("/projects/{project}/apps/dev.mini.teamboard/config"), &op, json!({"values":{
        "columns":columns,"reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":user,"requireExactReview":true}
    }})));
    let workflow = p.ok(p.get(&board_path, &token))["board"]["reviewWorkflow"]["revision"].clone();
    let completed = p.ok(p.post(&format!("/projects/{project}/tasks"), &token,
        json!({"title":"Existing review","column":"review"})))["task"]["id"].as_str().unwrap().to_owned();
    let reviewed = p.ok(p.get(&format!("/tasks/{completed}"), &token))["completionReviewedRevision"].clone();
    p.ok(p.patch(&format!("/tasks/{completed}"), &token,
        json!({"column":"done","workflowRevision":workflow,"reviewedRevision":reviewed})));
    let receipt_path = format!("/tasks/{completed}/completion-receipt?taskRevision={}&workflowRevision={}",
        reviewed.as_str().unwrap(), workflow.as_str().unwrap());
    let receipt_before = p.ok(p.get(&receipt_path, &token));
    assert!(receipt_before["receipt"]["recordedAt"].is_i64());
    let invite = p.ok(p.post(&format!("/orgs/{b}/invites"), &op, json!({"email": email, "role": "member", "workspaceIds": []})))["token"].as_str().unwrap().to_owned();
    assert_eq!(p.post("/invites/accept", &token, json!({"token": invite})).0, 200);
    let device_login = p.call("POST", "/auth/login", None, Some(json!({"email":email,"password":"correct horse","device":{"name":"Laptop","os":"linux","miniVersion":"1"}})));
    assert_eq!(device_login.0, 200, "{}", device_login.1);
    let device_token = device_login.1["token"].as_str().unwrap().to_owned();
    // Warm the auth cache as well as exercising a device-bound bearer token.
    assert_eq!(p.get("/me", &device_token).0, 200);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let code = p.rt.block_on(store.write(move |tx| recovery::issue(tx, email))).unwrap();
    let u = user.clone();
    let stored = p.rt.block_on(store.read(move |tx| tx.recovery_get(&u))).unwrap().unwrap();
    assert_ne!(stored.0, code);
    assert_eq!(stored.0, setup_code::hash_code(&code));
    let wrong = p.call("POST", "/auth/recover", None, Some(json!({"email":email,"code":"wrong","password":"new-password"})));
    assert_eq!(wrong.0, 401);
    let good = p.call("POST", "/auth/recover", None, Some(json!({"email":email,"code":code,"password":"new-password"})));
    assert_eq!(good.0, 200, "{}", good.1);
    assert_eq!(p.get("/me", &token).0, 401);
    assert_eq!(p.get("/me", &device_token).0, 401);
    assert_eq!(p.get(&receipt_path, &token).0, 401);
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email":email,"code":code,"password":"other-password"}))).0, 401);
    assert_eq!(p.call("POST", "/auth/login", None, Some(json!({"email":email,"password":"correct horse"}))).0, 401);
    let login = p.call("POST", "/auth/login", None, Some(json!({"email":email,"password":"new-password"})));
    assert_eq!(login.0, 200, "{}", login.1);
    assert_eq!(login.1["user"]["id"], user);
    let new_token = login.1["token"].as_str().unwrap();
    let me = p.get("/me", new_token);
    assert_eq!(me.0, 200, "{}", me.1);
    let board = p.get(&format!("/workspaces/{workspace}/board"), new_token);
    assert_eq!(board.0, 200, "{}", board.1);
    assert!(board.1["tasks"].as_array().unwrap().iter().any(|t| t["id"] == task && t["title"] == "Survives recovery"));
    assert_eq!(p.ok(p.get(&receipt_path, new_token)), receipt_before);
    let orgs = me.1["orgs"].as_array().unwrap();
    assert!(orgs.iter().any(|x| x["id"] == a));
    assert!(orgs.iter().any(|x| x["id"] == b));
    let rows = p.rt.block_on(store.read(move |tx| tx.audit(&mini_portal::model::AuditQuery {
        action: Some("auth.recovery_completed".into()), limit: 100, ..Default::default()
    }))).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].target_id, user);
    assert!(!format!("{:?}", rows).contains(&code));
    assert!(!format!("{:?}", rows).contains("new-password"));
}

#[test]
fn expired_codes_cannot_reset() {
    let p = start();
    let (op, _) = p.register("operator@example.test", "Operator", None);
    let org = p.ok(p.post("/orgs", &op, json!({"name":"A","slug":"a"})))["org"]["id"].as_str().unwrap().to_owned();
    let (_, id) = p.join(&op, &org, "expired@example.test", "member", &[]);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let code = p.rt.block_on(store.write(|tx| recovery::issue(tx, "expired@example.test"))).unwrap();
    let c = setup_code::hash_code(&code);
    p.rt.block_on(store.write(move |tx| tx.recovery_put(&id, &c, mini_portal::mini_contract::now_ms() - 1))).unwrap();
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email":"expired@example.test","code":code,"password":"new-password"}))).0, 401);
}


#[test]
fn recovery_codes_rotate_and_oidc_only_accounts_cannot_receive_one() {
    let p = start();
    let (op, _) = p.register("operator@example.test", "Operator", None);
    let org = p.ok(p.post("/orgs", &op, json!({"name":"A","slug":"a"})))["org"]["id"].as_str().unwrap().to_owned();
    let (_, id) = p.join(&op, &org, "oidc@example.test", "member", &[]);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let old = p.rt.block_on(store.write(|tx| recovery::issue(tx, "oidc@example.test"))).unwrap();
    let new = p.rt.block_on(store.write(|tx| recovery::issue(tx, "oidc@example.test"))).unwrap();
    assert_ne!(old, new);
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email":"oidc@example.test","code":old,"password":"new-password"}))).0, 401);
    p.rt.block_on(store.write(move |tx| tx.set_password_hash(&id, "!oidc-only"))).unwrap();
    assert!(p.rt.block_on(store.write(|tx| recovery::issue(tx, "oidc@example.test"))).is_err());
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email":"oidc@example.test","code":new,"password":"new-password"}))).0, 401);
}

#[test]
fn simultaneous_redemptions_only_one_succeeds() {
    let p = start();
    let (op, _) = p.register("operator@example.test", "Operator", None);
    let org = p.ok(p.post("/orgs", &op, json!({"name":"A","slug":"a"})))["org"]["id"].as_str().unwrap().to_owned();
    let (_, id) = p.join(&op, &org, "race@example.test", "member", &[]);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let code = p.rt.block_on(store.write(|tx| recovery::issue(tx, "race@example.test"))).unwrap();
    let first = code.clone();
    let second = code.clone();
    let a = store.clone();
    let b = store.clone();
    let (x,y) = p.rt.block_on(async move {
        tokio::join!(
            a.write(move |tx| recovery::redeem(tx, "race@example.test", &first, "$argon2fake1")),
            b.write(move |tx| recovery::redeem(tx, "race@example.test", &second, "$argon2fake2"))
        )
    });
    assert_ne!(x.is_ok(), y.is_ok(), "exactly one code redemption commits");
    let found = p.rt.block_on(store.read(|tx| tx.user_by_email("race@example.test"))).unwrap().unwrap();
    assert_eq!(found.0.id, id);
    assert!(found.1 == "$argon2fake1" || found.1 == "$argon2fake2");
}

#[test]
fn recovery_has_its_own_attempt_budget_even_if_other_limits_are_off() {
    let p = start();
    let (op, _) = p.register("operator@example.test", "Operator", None);
    let org = p.ok(p.post("/orgs", &op, json!({"name":"A","slug":"a"})))["org"]["id"].as_str().unwrap().to_owned();
    p.join(&op, &org, "limit@example.test", "member", &[]);
    p.portal.as_ref().unwrap().state().set_rate_limits(mini_portal::ratelimit::RateLimits::off());
    for _ in 0..8 {
        assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email":"limit@example.test","code":"wrong","password":"new-password"}))).0, 401);
    }
    assert_eq!(p.call("POST", "/auth/recover", None, Some(json!({"email":"limit@example.test","code":"wrong","password":"new-password"}))).0, 429);
    // Invalid recovery guesses do not lock a legitimate password sign-in.
    assert_eq!(p.call("POST", "/auth/login", None, Some(json!({"email":"limit@example.test","password":"correct horse"}))).0, 200);
}
