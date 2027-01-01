use crate::common;
use common::{crew, start, Crew, TestPortal};
use mini_portal::model::{MemberStatus, OrgMember, OrgRole, UserIdentityRow};
use serde_json::{json, Value};

fn sign_in(p: &TestPortal, sub: &str, email: &str) -> String {
    sign_in_as(p, "acme", sub, email, "Maya Lin")
}

fn setup(p: &TestPortal, c: &Crew) -> String {
    p.ok(p.put(
        &format!("/orgs/{}/sso", c.w.org),
        &c.w.op,
        json!({"enabled": true, "issuer": "https://idp.acme.test", "authorizationEndpoint": "https://idp.acme.test/a",
               "tokenEndpoint": "https://idp.acme.test/t", "clientId": "x", "clientSecret": "s", "defaultRole": "guest", "jitProvisioning": true}),
    ));
    let maya = sign_in(p, "sub-maya", "maya@acme.test");
    p.ok(p.put(
        &format!("/orgs/{}/idp/mappings", c.w.org),
        &c.w.op,
        json!({"mappings": [{"group": "eng", "workspaceId": c.w.eng, "role": "member"}]}),
    ));
    maya
}

fn ws_status(p: &TestPortal, c: &Crew, token: &str) -> u16 {
    p.get(&format!("/workspaces/{}", c.w.eng), token).0
}

#[test]
fn preview_is_read_only_and_apply_is_idempotent_and_revocable() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    let base = format!("/orgs/{}/idp", c.w.org);
    let groups = json!({"eng": ["sub-maya", "sub-nobody"]});

    let pv = p.ok(p.post(&format!("{base}/preview"), &c.w.op, json!({"groups": groups})));
    assert_eq!(pv["applied"], false);
    assert_eq!(pv["gain"].as_array().unwrap().len(), 1);
    assert_ne!(ws_status(&p, &c, &maya), 200, "preview must not change access");

    let ap = p.ok(p.post(&format!("{base}/apply"), &c.w.op, json!({"eventId": "e1", "groups": groups})));
    assert_eq!(ap["applied"], true);
    assert_eq!(ws_status(&p, &c, &maya), 200);

    let dup: Value = p.ok(p.post(&format!("{base}/apply"), &c.w.op, json!({"eventId": "e1", "groups": {"eng": []}})));
    assert_eq!(dup["duplicate"], true);
    assert_eq!(ws_status(&p, &c, &maya), 200, "a replayed event changes nothing");

    p.ok(p.post(&format!("{base}/apply"), &c.w.op, json!({"eventId": "e2", "groups": {"eng": []}})));
    assert_ne!(ws_status(&p, &c, &maya), 200, "leaving the group revokes access");

    // An outage (no group data) removes nobody.
    p.ok(p.post(&format!("{base}/apply"), &c.w.op, json!({"eventId": "e3"})));
    assert_eq!(p.get(&format!("/orgs/{}", c.w.org), &c.w.op).0, 200);
}

#[test]
fn only_admins_manage_mappings() {
    let p = start();
    let c = crew(&p);
    setup(&p, &c);
    let r = p.put(&format!("/orgs/{}/idp/mappings", c.w.org), &c.rahul, json!({"mappings": []}));
    assert_eq!(r.0, 403);
}

#[test]
fn group_route_reconciles_one_group_and_treats_a_missing_list_as_an_outage() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    let route = format!("/orgs/{}/idp/groups/eng", c.w.org);

    let dry = p.ok(p.put(&route, &c.w.op, json!({"eventId": "g0", "members": ["sub-maya"], "dryRun": true})));
    assert_eq!(dry["applied"], false);
    assert_ne!(ws_status(&p, &c, &maya), 200, "a dry run must not change access");

    let ap = p.ok(p.put(&route, &c.w.op, json!({"eventId": "g1", "members": ["sub-maya"]})));
    assert_eq!(ap["applied"], true);
    assert_eq!(ws_status(&p, &c, &maya), 200);

    let outage = p.ok(p.put(&route, &c.w.op, json!({"eventId": "g2"})));
    assert_eq!(outage["applied"], false);
    assert_eq!(ws_status(&p, &c, &maya), 200, "no member list means nothing is removed");

    let gone = p.ok(p.put(&route, &c.w.op, json!({"eventId": "g3", "members": []})));
    assert_eq!(gone["applied"], true);
    assert!(gone["removalEffects"]["keeps"].as_str().unwrap().contains("keep their author"));
    assert_ne!(ws_status(&p, &c, &maya), 200, "leaving the group revokes access");
}

#[test]
fn group_route_is_refused_for_non_admins() {
    let p = start();
    let c = crew(&p);
    setup(&p, &c);
    let r = p.put(&format!("/orgs/{}/idp/groups/eng", c.w.org), &c.rahul, json!({"eventId": "x", "members": []}));
    assert_eq!(r.0, 403);
}

// ---------------------------------------------------------------- identity, owners, local recovery, missing claims

fn sign_in_as(p: &TestPortal, org: &str, sub: &str, email: &str, name: &str) -> String {
    let org = org.to_owned();
    let sub = sub.to_owned();
    let email = email.to_owned();
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let lookup_org = org.clone();
    let lookup_sub = sub.clone();
    let lookup_email = email.clone();
    let existing = p.rt.block_on(store.read(move |tx| {
        let org = mini_portal::service::find_org(tx, &lookup_org)?;
        let user = match tx.user_identity(&org.id, &lookup_sub)? {
            Some(identity) => Some(mini_portal::service::find_user(tx, &identity.user_id)?),
            None => tx.user_by_email(&lookup_email)?.map(|(user, _)| user),
        };
        Ok(user)
    })).unwrap();
    let (token, user_id, actual_email) = match existing {
        Some(user) => {
            let login = p.ok(p.post("/auth/login", "", json!({"email": user.email, "password": "correct horse"})));
            (login["token"].as_str().unwrap().to_owned(), user.id, user.email)
        }
        None => {
            let (token, response) = p.register(&email, name, None);
            (token, response["user"]["id"].as_str().unwrap().to_owned(), email)
        }
    };
    p.rt.block_on(store.write(move |tx| {
        let org = mini_portal::service::find_org(tx, &org)?;
        let now = mini_contract::now_ms();
        if tx.org_member(&org.id, &user_id)?.is_none() {
            tx.upsert_org_member(&OrgMember { org_id: org.id.clone(), user_id: user_id.clone(), role: OrgRole::Guest,
                status: MemberStatus::Active, joined_at: now, offboard_at: None, transfer_to: None, title: None, manager_user_id: None })?;
        }
        tx.upsert_user_identity(&UserIdentityRow { org_id: org.id, provider_issuer: "https://idp.acme.test".into(),
            subject: sub, user_id, email: actual_email, created_at: now })
    })).unwrap();
    token
}

fn user_id(p: &TestPortal, token: &str) -> String {
    p.ok(p.get("/me", token))["user"]["id"].as_str().unwrap().to_owned()
}

fn member_count(p: &TestPortal, c: &Crew) -> usize {
    p.ok(p.get(&format!("/orgs/{}/members", c.w.org), &c.w.op))["members"].as_array().unwrap().len()
}

fn ws_role(p: &TestPortal, c: &Crew, user: &str) -> Option<String> {
    let all = p.ok(p.get(&format!("/workspaces/{}/members", c.w.eng), &c.w.op));
    all["members"].as_array().unwrap().iter().find(|m| m["userId"] == user).map(|m| m["role"].as_str().unwrap().to_owned())
}

fn org_role(p: &TestPortal, c: &Crew, user: &str) -> Option<String> {
    let all = p.ok(p.get(&format!("/orgs/{}/members", c.w.org), &c.w.op));
    all["members"].as_array().unwrap().iter().find(|m| m["userId"] == user).map(|m| m["role"].as_str().unwrap().to_owned())
}

fn apply(p: &TestPortal, c: &Crew, event: &str, groups: Value) -> Value {
    p.ok(p.post(&format!("/orgs/{}/idp/apply", c.w.org), &c.w.op, json!({"eventId": event, "groups": groups})))
}

fn map_groups(p: &TestPortal, c: &Crew, rows: Value) {
    p.ok(p.put(&format!("/orgs/{}/idp/mappings", c.w.org), &c.w.op, json!({"mappings": rows})));
}

#[test]
fn a_person_is_their_subject_not_their_display_name_or_email() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    let maya_id = user_id(&p, &maya);
    apply(&p, &c, "i1", json!({"eng": ["sub-maya"]}));
    assert_eq!(ws_status(&p, &c, &maya), 200);
    let people = member_count(&p, &c);

    let again = sign_in_as(&p, "acme", "sub-maya", "maya.lin@acme.test", "Maya L. Lin-Park");
    assert_eq!(user_id(&p, &again), maya_id, "a renamed person is the same account");
    assert_eq!(member_count(&p, &c), people, "no second person appears");
    assert_eq!(ws_status(&p, &c, &again), 200, "access survives the rename");

    let r = apply(&p, &c, "i2", json!({"eng": ["sub-maya"]}));
    assert!(r["gain"].as_array().unwrap().is_empty() && r["lose"].as_array().unwrap().is_empty(), "nothing to change: {r}");
    assert_eq!(ws_role(&p, &c, &maya_id).as_deref(), Some("member"));
    assert_eq!(member_count(&p, &c), people);
}

#[test]
fn owners_and_admins_are_kept_and_the_preview_says_why() {
    let p = start();
    let c = crew(&p);
    setup(&p, &c);
    let (_, ada_id) = p.join(&c.w.op, &c.w.org, "ada@acme.test", "admin", &[]);
    let ada = sign_in_as(&p, "acme", "sub-ada", "ada@acme.test", "Ada");
    let owner = sign_in_as(&p, "acme", "sub-owner", "admin@acme.test", "Admin");
    let owner_id = user_id(&p, &owner);
    assert_eq!(user_id(&p, &ada), ada_id);
    apply(&p, &c, "o1", json!({"eng": ["sub-ada", "sub-owner"]}));
    assert!(ws_role(&p, &c, &ada_id).is_some() && ws_role(&p, &c, &owner_id).is_some());

    let pv = p.ok(p.post(&format!("/orgs/{}/idp/preview", c.w.org), &c.w.op, json!({"groups": {"eng": []}})));
    assert!(pv["removeFromOrganization"].as_array().unwrap().is_empty(), "nobody is removed: {pv}");
    let notes = pv["protectedNotes"].as_array().unwrap();
    assert_eq!(notes.len(), 2, "both are named: {pv}");
    let text = notes.iter().map(|n| n["reason"].as_str().unwrap().to_owned()).collect::<Vec<_>>().join("|");
    assert!(text.contains("org admin") && text.contains("org owner"), "{text}");

    apply(&p, &c, "o2", json!({"eng": []}));
    assert_eq!(org_role(&p, &c, &ada_id).as_deref(), Some("admin"), "the admin stays in the organisation");
    assert_eq!(org_role(&p, &c, &owner_id).as_deref(), Some("owner"), "the owner stays in the organisation");
    assert_eq!(p.get(&format!("/orgs/{}", c.w.org), &ada).0, 200);
}

#[test]
fn a_seat_given_by_hand_stays_when_somebody_leaves_the_group() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    // Rahul was added to the workspace by hand, with the role the group gives, before the group was mapped.
    assert_eq!(ws_role(&p, &c, &c.rahul_id).as_deref(), Some("member"));
    let rahul = sign_in_as(&p, "acme", "sub-rahul", "rahul@acme.test", "Rahul");
    assert_eq!(user_id(&p, &rahul), c.rahul_id);
    for event in ["h1", "h2"] {
        apply(&p, &c, event, json!({"eng": ["sub-maya", "sub-rahul"]}));
    }

    let r = apply(&p, &c, "h3", json!({"eng": []}));
    assert_eq!(r["lose"].as_array().unwrap().len(), 1, "only Maya's seat came from the group: {r}");
    assert_ne!(ws_status(&p, &c, &maya), 200);
    assert_eq!(ws_role(&p, &c, &c.rahul_id).as_deref(), Some("member"));
    assert_eq!(org_role(&p, &c, &c.rahul_id).as_deref(), Some("member"), "nor are they taken out of the organisation");
    assert_eq!(ws_status(&p, &c, &c.rahul), 200, "and they are still signed in");
}

#[test]
fn a_seat_the_group_gave_never_turns_into_one_given_by_hand() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    let path = format!("/orgs/{}/idp/mappings", c.w.org);
    let mapped = json!({"mappings": [{"group": "eng", "workspaceId": c.w.eng, "role": "member"}]});
    assert_eq!(apply(&p, &c, "g1", json!({"eng": ["sub-maya"]}))["gain"].as_array().unwrap().len(), 1);
    // The same seat seen again, also after the mapping was gone for a while, is still the group's.
    apply(&p, &c, "g2", json!({"eng": ["sub-maya"]}));
    p.ok(p.put(&path, &c.w.op, json!({"mappings": []})));
    apply(&p, &c, "g3", json!({"eng": ["sub-maya"]}));
    p.ok(p.put(&path, &c.w.op, mapped));
    apply(&p, &c, "g4", json!({"eng": ["sub-maya"]}));
    assert_eq!(apply(&p, &c, "g5", json!({"eng": []}))["lose"].as_array().unwrap().len(), 1);
    assert_ne!(ws_status(&p, &c, &maya), 200);
}

#[test]
fn a_local_owner_recovers_with_a_password_while_the_provider_is_down() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    apply(&p, &c, "r1", json!({"eng": ["sub-maya"]}));

    // The provider returns nothing: nobody changes, whoever asks.
    let out = apply(&p, &c, "r2", json!(null));
    assert_eq!(out["applied"], false);
    assert_eq!(ws_status(&p, &c, &maya), 200);

    // Single sign-on is on, and the local owner still signs in with a password and still administers.
    let login = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": "admin@acme.test", "password": "correct horse"}))));
    let local = login["token"].as_str().unwrap().to_owned();
    assert_eq!(p.get(&format!("/orgs/{}", c.w.org), &local).0, 200);
    let changed = p.ok(p.put(&format!("/orgs/{}/idp/mappings", c.w.org), &local, json!({"mappings": [{"group": "eng", "workspaceId": c.w.eng, "role": "viewer"}]})));
    assert_eq!(changed["mappings"][0]["role"], "viewer");
    let cleared = p.ok(p.put(&format!("/orgs/{}/idp/mappings", c.w.org), &local, json!({"mappings": []})));
    assert!(cleared["mappings"].as_array().unwrap().is_empty());
    assert!(p.ok(p.get(&format!("/orgs/{}/idp/mappings", c.w.org), &local))["mappings"].as_array().unwrap().is_empty());
}

#[test]
fn a_missing_claim_never_widens_a_role() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    let maya_id = user_id(&p, &maya);
    let eng = |group: &str, role: &str| json!({"group": group, "workspaceId": c.w.eng, "role": role});

    // A group absent from the snapshot grants and removes nothing.
    apply(&p, &c, "m1", json!({"eng": ["sub-maya"]}));
    let r = apply(&p, &c, "m2", json!({"other": ["sub-maya"]}));
    assert!(r["gain"].as_array().unwrap().is_empty() && r["lose"].as_array().unwrap().is_empty() && r["change"].as_array().unwrap().is_empty(), "{r}");
    assert_eq!(r["skippedGroups"].as_array().unwrap().len(), 1);
    assert_eq!(ws_role(&p, &c, &maya_id).as_deref(), Some("member"), "the role is exactly what the mapping gives");
    assert_eq!(org_role(&p, &c, &maya_id).as_deref(), Some("guest"), "a reconcile never touches the organisation role");

    // Two mapped groups for one workspace: the highest role wins, and it is a role a mapping gives.
    map_groups(&p, &c, json!([eng("viewers", "viewer"), eng("admins", "admin")]));
    apply(&p, &c, "m3", json!({"eng": [], "viewers": ["sub-maya"], "admins": ["sub-maya"]}));
    assert_eq!(ws_role(&p, &c, &maya_id).as_deref(), Some("admin"));
    // Leaving the higher group lowers the role to the other group's, without losing the seat.
    let r = apply(&p, &c, "m4", json!({"viewers": ["sub-maya"], "admins": []}));
    assert_eq!(r["change"].as_array().unwrap().len(), 1);
    assert!(r["lose"].as_array().unwrap().is_empty());
    assert_eq!(ws_role(&p, &c, &maya_id).as_deref(), Some("viewer"));
    // Back in both, then leaving the lower group changes nothing while the higher one still grants the seat.
    apply(&p, &c, "m5", json!({"viewers": ["sub-maya"], "admins": ["sub-maya"]}));
    let r = apply(&p, &c, "m6", json!({"viewers": [], "admins": ["sub-maya"]}));
    assert!(r["lose"].as_array().unwrap().is_empty() && r["change"].as_array().unwrap().is_empty(), "{r}");
    assert_eq!(ws_role(&p, &c, &maya_id).as_deref(), Some("admin"));
    // The higher group going missing keeps its grant as it was: not removed, never widened.
    let r = apply(&p, &c, "m7", json!({"viewers": []}));
    assert!(r["lose"].as_array().unwrap().is_empty() && r["change"].as_array().unwrap().is_empty(), "{r}");
    assert_eq!(ws_role(&p, &c, &maya_id).as_deref(), Some("admin"));
    // Present and empty in both finally removes the seat.
    apply(&p, &c, "m8", json!({"viewers": [], "admins": []}));
    assert_eq!(ws_role(&p, &c, &maya_id), None);
}

#[test]
fn caller_asserted_identity_cannot_link_an_account() {
    let p = start();
    let c = crew(&p);
    setup(&p, &c);
    let members_before = member_count(&p, &c);
    for verified in [None, Some(false), Some(true)] {
        let r = p.post("/auth/oidc/acme/exchange", "", json!({"state": "attacker", "codeVerifier": "attacker", "subject": "sub-attacker", "email": "rahul@acme.test", "emailVerified": verified}));
        assert_eq!(r.0, 404);
        assert!(r.1.get("token").is_none());
    }
    assert_eq!(member_count(&p, &c), members_before);
}

#[test]
#[ignore = "requires offline-installed Portal app dependencies"]
fn rendered_identity_group_preview_keeps_missing_data_distinct_from_empty() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    apply(&p, &c, "rendered-preview-setup", json!({"eng":["sub-maya"]}));
    assert_eq!(ws_status(&p, &c, &maya), 200);
    let child = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/idp-impact-ui.test.ts"])
        .current_dir(std::env::current_dir().unwrap().join("../.."))
        .env("MINI_P47_PORTAL", &p.base)
        .env("MINI_P47_OPERATOR", &c.w.op)
        .env("MINI_P47_ORG", &c.w.org)
        .status().unwrap();
    assert!(child.success(), "{child}");
    assert_eq!(ws_status(&p, &c, &maya), 200, "preview must not change access");
}

#[test]
fn reviewed_group_apply_requires_the_current_exact_impact() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    let base = format!("/orgs/{}/idp", c.w.org);
    let groups = json!({"eng":["sub-maya"]});
    let read = || p.ok(p.post(&format!("{base}/preview"), &c.w.op, json!({"groups":groups})));
    let review = read();
    assert_eq!(review["gain"][0]["to"], "member");
    let binding = review["reviewBinding"].as_str().expect("preview has a review binding");
    assert_eq!(binding.len(), 64);
    assert_eq!(read()["reviewBinding"], binding);
    assert_ne!(ws_status(&p, &c, &maya), 200);

    map_groups(&p, &c, json!([{"group":"eng","workspaceId":c.w.eng,"role":"viewer"}]));
    let route = format!("{base}/apply-reviewed");
    let apply = |binding: &str, groups: &Value| p.post(&route, &c.w.op, json!({
        "eventId":"reviewed-onboarding", "groups":groups, "reviewBinding":binding
    }));
    assert_eq!(apply(binding, &groups).0, 409);
    assert_ne!(ws_status(&p, &c, &maya), 200, "an outdated review does not change the workspace");
    let fresh = read();
    assert_ne!(fresh["reviewBinding"], binding);
    assert_eq!(fresh["gain"][0]["to"], "viewer");
    let current = fresh["reviewBinding"].as_str().unwrap();
    assert_eq!(apply(current, &json!({"eng":[]})).0, 409);
    assert_eq!(p.post(&route, &c.w.op, json!({"eventId":"missing-review", "groups":groups})).0, 400);
    assert_ne!(ws_status(&p, &c, &maya), 200);
    let applied = p.ok(apply(current, &groups));
    assert_eq!(applied["gain"][0]["to"], "viewer");
    assert_eq!(ws_status(&p, &c, &maya), 200);
    assert_eq!(ws_role(&p, &c, &user_id(&p, &maya)).as_deref(), Some("viewer"));
    assert_eq!(apply(current, &groups).0, 409, "a consumed review does not claim another application");
}

#[test]
fn reviewed_group_receipt_is_exact_private_and_read_only_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = common::start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let maya = setup(&p, &c);
    let (other_admin, _) = p.join(&c.w.op, &c.w.org, "second-admin@acme.test", "admin", &[]);
    let base = format!("/orgs/{}/idp", c.w.org);
    let apply_route = format!("{base}/apply-reviewed");
    let receipt_route = format!("{apply_route}/ui-fixture");
    let groups = json!({"eng":["sub-maya"]});
    let preview = p.ok(p.post(&format!("{base}/preview"), &c.w.op, json!({"groups":groups})));
    let binding = preview["reviewBinding"].as_str().unwrap();
    let body = json!({"eventId":"ui-fixture", "groups":groups, "reviewBinding":binding});
    assert_eq!(p.get(&receipt_route, &c.w.op).0, 404);
    let mut wrong = body.clone();
    wrong["reviewBinding"] = json!("f".repeat(64));
    assert_eq!(p.post(&apply_route, &c.w.op, wrong).0, 409);
    assert_eq!(p.get(&receipt_route, &c.w.op).0, 404);
    assert_ne!(ws_status(&p, &c, &maya), 200);
    // The write commits; simulate not delivering its reply to the administrator.
    assert_eq!(p.post(&apply_route, &c.w.op, body.clone()).0, 200);
    assert_eq!(ws_status(&p, &c, &maya), 200);
    assert_eq!(p.get(&receipt_route, &other_admin).0, 404);
    assert_eq!(p.post(&apply_route, &c.w.op, body).0, 409);
    let receipt = p.ok(p.get(&receipt_route, &c.w.op));
    assert_eq!(p.get(&receipt_route, &c.rahul).0, 403);
    assert_eq!(receipt, json!({"eventId":"ui-fixture", "reviewBinding":binding, "recordedAt":receipt["recordedAt"]}));
    assert!(receipt["recordedAt"].as_i64().is_some_and(|t| t > 0));
    drop(p);
    let p = common::start_at(dir.path(), false, vec![]);
    let audit_route = format!("/orgs/{}/audit?action=idp&limit=100", c.w.org);
    let before = p.ok(p.get(&audit_route,&c.w.op));
    assert_eq!(p.ok(p.get(&receipt_route, &c.w.op)), receipt);
    assert_eq!(p.ok(p.get(&receipt_route, &c.w.op)), receipt);
    assert_eq!(p.ok(p.get(&audit_route,&c.w.op)), before);
    assert_eq!(ws_status(&p, &c, &maya), 200);
    // A later provisioning event can revoke access; a historical receipt does not grant it back.
    assert_eq!(apply(&p, &c, "later-legacy-event", json!({"eng":[]}))["applied"], true);
    assert_eq!(p.get(&format!("{apply_route}/later-legacy-event"), &c.w.op).0, 404);
    assert_eq!(p.ok(p.get(&receipt_route, &c.w.op)), receipt);
    assert_ne!(ws_status(&p, &c, &maya), 200);
    for n in 0..498 {
        assert_eq!(apply(&p, &c, &format!("provisioning-{n}"), json!({"eng":[]}))["applied"], true);
    }
    assert_eq!(p.ok(p.get(&receipt_route, &c.w.op)), receipt);
    assert_eq!(apply(&p, &c, "provisioning-498", json!({"eng":[]}))["applied"], true);
    assert_eq!(p.get(&receipt_route, &c.w.op).0, 404);
    assert_eq!(apply(&p, &c, "ui-fixture", json!({"eng":[]}))["applied"], true);
    assert_eq!(p.get(&receipt_route, &c.w.op).0, 404, "reusing an expired ID on the legacy route must not recover old reviewed evidence");
}

#[test]
fn prepared_group_application_rejects_a_delayed_snapshot_after_expiry() {
    let dir = tempfile::tempdir().unwrap();
    let p = common::start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let maya = setup(&p, &c);
    let (other_admin, _) = p.join(&c.w.op, &c.w.org, "second-admin@acme.test", "admin", &[]);
    let base = format!("/orgs/{}/idp", c.w.org);
    let prepare = format!("{base}/prepare-reviewed");
    let commit = format!("{base}/commit-reviewed");
    let groups = json!({"eng":["sub-maya"]});
    let intent = || {
        let preview = p.ok(p.post(&format!("{base}/preview"), &c.w.op, json!({"groups":groups})));
        json!({"groups":groups, "reviewBinding":preview["reviewBinding"]})
    };
    let body = intent();
    let old = p.ok(p.post(&prepare, &c.w.op, body.clone()));
    assert_eq!(old["reviewBinding"], body["reviewBinding"]);
    assert_eq!(old, p.ok(p.post(&prepare, &c.w.op, body.clone())));
    assert_eq!(old.as_object().unwrap().len(), 3);
    let status = format!("{prepare}/{}",old["eventId"].as_str().unwrap());
    let close = format!("{status}/close");
    let binding_only = json!({"reviewBinding":old["reviewBinding"]});
    assert_eq!(p.ok(p.get(&status, &c.w.op))["state"], "prepared");
    assert_eq!(p.get(&status, &other_admin).0, 404);
    assert_eq!(p.post(&close, &other_admin, binding_only.clone()).0, 404);
    assert_eq!(p.post(&close, &c.w.op, binding_only.clone()).0, 409);
    assert_ne!(ws_status(&p, &c, &maya), 200);
    let mut delayed = body.clone();
    delayed["eventId"] = old["eventId"].clone();
    assert_eq!(p.post(&commit, &other_admin, delayed.clone()).0, 404);
    assert_eq!(p.post(&format!("{base}/apply-reviewed"), &c.w.op, delayed.clone()).0, 400);
    assert_eq!(p.post(&format!("{base}/apply"), &c.w.op, delayed.clone()).0, 400);
    let key = format!("idp.reviewed_preparations.{}", c.w.org);
    p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        let mut held: Value = serde_json::from_str(&tx.portal_setting(&key)?.unwrap()).unwrap();
        held[0]["expiresAt"] = json!(mini_contract::now_ms() - 1);
        tx.put_portal_setting(&key, &held.to_string())
    })).unwrap();
    drop(p);
    let p = common::start_at(dir.path(), false, vec![]);
    let audit_path = format!("/orgs/{}/audit?action=idp&limit=100", c.w.org);
    let before = p.ok(p.get(&audit_path, &c.w.op));
    assert_eq!(p.post(&commit, &c.w.op, delayed.clone()).0, 409);
    assert_ne!(ws_status(&p, &c, &maya), 200);
    assert_eq!(p.ok(p.get(&audit_path, &c.w.op)), before);
    assert_eq!(p.ok(p.get(&status, &c.w.op))["state"], "window-elapsed");
    assert_eq!(p.post(&close, &c.w.op, json!({"reviewBinding":"f".repeat(64)})).0, 409);
    let closed = p.ok(p.post(&close, &c.w.op, binding_only.clone()));
    assert_eq!(closed["state"], "closed");
    assert_eq!(p.ok(p.post(&close, &c.w.op, binding_only)), closed);
    assert_eq!(p.ok(p.get(&status, &c.w.op)), closed);
    assert_eq!(p.get(&format!("{prepare}/idp_review_unknown"), &c.w.op).0, 404);
    assert_eq!(p.ok(p.get(&audit_path, &c.w.op)), before);
    // Simulate a time rewind: the recorded closure must win even if the deadline looks live again.
    let key = format!("idp.reviewed_preparations.{}", c.w.org);
    p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        let mut held: Value = serde_json::from_str(&tx.portal_setting(&key)?.unwrap()).unwrap();
        held[0]["expiresAt"] = json!(mini_contract::now_ms() + 120_000);
        tx.put_portal_setting(&key, &held.to_string())
    })).unwrap();
    drop(p);
    let p = common::start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&status, &c.w.op))["state"], "closed");
    assert_eq!(p.post(&commit, &c.w.op, delayed.clone()).0, 409);
    assert_ne!(ws_status(&p, &c, &maya), 200);
    let ready = p.ok(p.post(&prepare, &c.w.op, body.clone()));
    assert_ne!(ready["eventId"], old["eventId"]);
    assert_ne!(p.post(&commit, &c.w.op, delayed).0, 200);
    let mut body = body;
    body["eventId"] = ready["eventId"].clone();
    let mut changed = body.clone();
    changed["groups"] = json!({"eng":[]});
    assert_eq!(p.post(&commit, &c.w.op, changed).0, 409);
    let (left, right) = std::thread::scope(|scope| {
        let left = scope.spawn(|| p.post(&commit, &c.w.op, body.clone()));
        let right = scope.spawn(|| p.post(&commit, &c.w.op, body.clone()));
        (left.join().unwrap(), right.join().unwrap())
    });
    let applied = match (left.0, right.0) {
        (200, 404) => left.1,
        (404, 200) => right.1,
        _ => panic!("Expected one apply, got {} and {}", left.0, right.0),
    };
    assert_eq!(applied["applied"], true);
    assert_eq!(p.post(&commit, &c.w.op, body).0, 404);
    let receipt = format!("{base}/apply-reviewed/{}", ready["eventId"].as_str().unwrap());
    assert_eq!(p.ok(p.get(&receipt, &c.w.op))["reviewBinding"], ready["reviewBinding"]);
    let applied_status = format!("{prepare}/{}", ready["eventId"].as_str().unwrap());
    let applied = p.ok(p.get(&applied_status, &c.w.op));
    assert_eq!(applied["state"], "applied");
    assert_eq!(p.ok(p.post(&format!("{applied_status}/close"), &c.w.op,
        json!({"reviewBinding":ready["reviewBinding"]}))), applied);
    assert_eq!(p.get(&applied_status, &other_admin).0, 404);
    assert_eq!(ws_status(&p, &c, &maya), 200);
    // Once evidence ages out, a missing status is unknown, not a new outcome.
    let key = format!("idp.reviewed_preparations.{}", c.w.org);
    p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        let mut held: Value = serde_json::from_str(&tx.portal_setting(&key)?.unwrap()).unwrap();
        let aged = mini_contract::now_ms() - 25 * 60 * 60 * 1000;
        held[0]["expiresAt"] = json!(aged);
        held[0]["closedAt"] = json!(aged);
        tx.put_portal_setting(&key, &held.to_string())
    })).unwrap();
    assert_eq!(p.get(&status, &c.w.op).0, 404);
    assert_eq!(p.post(&close, &c.w.op, json!({"reviewBinding":old["reviewBinding"]})).0, 404);
    assert_eq!(p.ok(p.get(&applied_status, &c.w.op)), applied);
}

fn fixture_online_backup(data: &std::path::Path, destination: &std::path::Path) {
    let result = std::process::Command::new("python3")
        .args(["-B", "../../tools/portal-drill/backup.py", "--online"])
        .arg(data).arg(destination).output().expect("run Portal fixture backup");
    assert!(result.status.success(), "could not back up fixture: {}", String::from_utf8_lossy(&result.stderr));
    assert!(destination.join("backup-manifest.json").is_file());
}

#[test]
fn prepared_group_receipt_reports_only_what_the_restored_portal_contains() {
    let data = tempfile::tempdir().unwrap();
    let backups = tempfile::tempdir().unwrap();
    let p = common::start_at(data.path(), false, vec![]);
    let c = crew(&p);
    let maya = setup(&p, &c);
    let base = format!("/orgs/{}/idp", c.w.org);
    let audit = format!("/orgs/{}/audit?action=idp&limit=100", c.w.org);
    let prepare = format!("{base}/prepare-reviewed");
    let commit = format!("{base}/commit-reviewed");
    let snapshot = json!({"groups":{"eng":["sub-maya"]}});
    let earlier = backups.path().join("before-preparation");
    fixture_online_backup(data.path(), &earlier);
    let preview = p.ok(p.post(&format!("{base}/preview"), &c.w.op, snapshot.clone()));
    let binding = preview["reviewBinding"].clone();
    let reviewed = json!({"groups":snapshot["groups"],"reviewBinding":binding});
    let original = p.ok(p.post(&prepare,&c.w.op,reviewed.clone()));
    let event = original["eventId"].as_str().unwrap();
    let status = format!("{prepare}/{event}");
    let receipt = format!("{base}/apply-reviewed/{event}");
    let original_commit = json!({"eventId":event,"groups":snapshot["groups"],"reviewBinding":binding});
    // The admin's original apply can commit even when its reply is not observed by the client.
    assert_eq!(p.post(&commit,&c.w.op,original_commit.clone()).0,200);
    assert_eq!(ws_status(&p,&c,&maya),200);
    let success = p.ok(p.get(&status,&c.w.op));
    assert_eq!(success["state"],"applied");
    let later = backups.path().join("after-commit");
    fixture_online_backup(data.path(), &later);
    let older = common::start_at(&earlier, false, vec![]);
    let before = older.ok(older.get(&audit,&c.w.op));
    assert_eq!(older.get(&status,&c.w.op).0,404);
    assert_eq!(older.get(&receipt,&c.w.op).0,404);
    assert_ne!(ws_status(&older,&c,&maya),200);
    assert_eq!(older.ok(older.get(&audit,&c.w.op)),before);
    assert_eq!(older.post(&commit,&c.w.op,original_commit).0,404,
        "a delayed commit must not apply against a backup that lacks its preparation");
    assert_eq!(older.ok(older.get(&audit,&c.w.op)),before);
    let newer = common::start_at(&later, false, vec![]);
    let newer_before = newer.ok(newer.get(&audit,&c.w.op));
    assert_eq!(newer.ok(newer.get(&status,&c.w.op)),success);
    assert_eq!(newer.ok(newer.get(&receipt,&c.w.op))["reviewBinding"],binding);
    assert_eq!(ws_status(&newer,&c,&maya),200);
    assert_eq!(newer.ok(newer.get(&audit,&c.w.op)),newer_before);
}

#[test]
#[ignore = "requires a pinned provider-disabled Mini fixture and offline-installed Portal app dependencies"]
fn installed_portal_applies_only_the_explicitly_reviewed_group_impact() {
    for key in ["MINI_P47_HOST", "MINI_P47_HOST_SHA256", "MINI_P47_APP_SHA256"] {
        assert!(std::env::var_os(key).is_some(), "Missing fixture setting {key}");
    }
    let original_data = tempfile::tempdir().unwrap();
    let p = common::start_at(original_data.path(), false, vec![]);
    let c = crew(&p);
    let maya = setup(&p, &c);
    assert_ne!(ws_status(&p, &c, &maya), 200);
    let archive = tempfile::tempdir().unwrap();
    let check_restore = std::env::var("MINI_P144_RESTORE_UI").as_deref() == Ok("1");
    let audit = format!("/orgs/{}/audit?action=idp&limit=100", c.w.org);
    let mut command = std::process::Command::new("corepack");
    if check_restore {
        command.env("MINI_P144_RESTORE_DIR", archive.path());
    }
    let mut child = command
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/idp-impact-ui.test.ts", "-t", "through the installed Portal capability"])
        .current_dir(std::env::current_dir().unwrap().join("../.."))
        .env("MINI_P47_PORTAL", &p.base)
        .env("MINI_P47_ORG", &c.w.org)
        .env("MINI_P47_WORKSPACE", &c.w.eng)
        .spawn().unwrap();
    let restored = check_restore.then(|| {
        let limit = std::time::Instant::now() + std::time::Duration::from_secs(8);
        while !archive.path().join("authenticated").is_file() {
            assert!(child.try_wait().unwrap().is_none(), "fixture exited before authenticating");
            if std::time::Instant::now() >= limit {
                let _ = child.kill();
                let _ = child.wait();
                panic!("fixture did not finish authenticating");
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        let earlier = archive.path().join("before-preparation");
        fixture_online_backup(original_data.path(), &earlier);
        common::start_at(&earlier, false, vec![])
    });
    let earlier_audit = restored.as_ref().map(|r| {
        assert_ne!(ws_status(r,&c,&maya),200);
        r.ok(r.get(&audit,&c.w.op))
    });
    if let Some(r) = &restored {
        let ready = archive.path().join("restored-ready.next");
        std::fs::write(&ready, &r.base).unwrap();
        std::fs::rename(ready, archive.path().join("restored-ready")).unwrap();
    }
    let exit = child.wait().unwrap();
    assert!(exit.success(), "{exit}");
    if let Some(r) = &restored {
        assert_ne!(ws_status(r,&c,&maya),200);
        assert_eq!(r.ok(r.get(&audit,&c.w.op)), earlier_audit.unwrap());
        println!("P144: restored Portal showed unknown to reopened Mini; workspace access and audit unchanged");
    }
    assert_eq!(ws_status(&p, &c, &maya), 200);
    assert_eq!(ws_role(&p, &c, &user_id(&p, &maya)).as_deref(), Some("member"));
}
