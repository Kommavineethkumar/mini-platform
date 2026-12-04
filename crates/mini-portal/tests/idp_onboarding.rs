mod common;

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
    assert_eq!(org_role(&p, &c, &ada_id).as_deref(), Some("admin"), "the admin stays in the organization");
    assert_eq!(org_role(&p, &c, &owner_id).as_deref(), Some("owner"), "the owner stays in the organization");
    assert_eq!(p.get(&format!("/orgs/{}", c.w.org), &ada).0, 200);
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
    assert_eq!(org_role(&p, &c, &maya_id).as_deref(), Some("guest"), "a reconcile never touches the organization role");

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
