//! Company structure (docs/design/company-and-federation.md § 1): titles and managers, teams with leads, one-person
//! staffing, invites that name projects, the manager assignment rule and the people directory.

use crate::common;
use common::*;
use serde_json::{json, Value};

/// An org with five active members in Engineering (the operator owns it) and a guest.
struct Company {
    w: World,
    op_id: String,
    ana: (String, String),
    ben: (String, String),
    cai: (String, String),
    dee: (String, String),
    gus: (String, String),
}

fn company(p: &TestPortal) -> Company {
    let w = world(p);
    let op_id = p.ok(p.get("/me", &w.op))["user"]["id"].as_str().unwrap().to_string();
    let ana = p.join(&w.op, &w.org, "ana@acme.test", "member", &[&w.eng]);
    let ben = p.join(&w.op, &w.org, "ben@acme.test", "member", &[&w.eng]);
    let cai = p.join(&w.op, &w.org, "cai@acme.test", "member", &[&w.eng]);
    let dee = p.join(&w.op, &w.org, "dee@acme.test", "member", &[&w.eng]);
    let gus = p.join(&w.op, &w.org, "gus@acme.test", "guest", &[&w.eng]);
    Company { w, op_id, ana, ben, cai, dee, gus }
}

fn member(p: &TestPortal, c: &Company, user: &str, body: Value) -> (u16, Value) {
    p.patch(&format!("/orgs/{}/members/{user}", c.w.org), &c.w.op, body)
}

fn manager_of(p: &TestPortal, c: &Company, user: &str) -> Value {
    let all = p.ok(p.get(&format!("/orgs/{}/members", c.w.org), &c.w.op));
    all["members"].as_array().unwrap().iter().find(|m| m["userId"] == user).unwrap()["managerUserId"].clone()
}

fn audit_actions(p: &TestPortal, c: &Company) -> Vec<Value> {
    p.ok(p.get(&format!("/orgs/{}/audit?limit=500", c.w.org), &c.w.op))["audit"].as_array().unwrap().clone()
}

#[test]
fn titles_are_set_by_admins_or_by_the_person_themself() {
    let p = start();
    let c = company(&p);
    let path = |u: &str| format!("/orgs/{}/members/{u}", c.w.org);
    let mine = p.ok(p.patch(&path(&c.ana.1), &c.ana.0, json!({"title": "  Staff engineer "})));
    assert_eq!(mine["member"]["title"], "Staff engineer");
    assert_eq!(p.patch(&path(&c.ana.1), &c.ben.0, json!({"title": "Intern"})).0, 403, "nobody else's title");
    assert_eq!(p.patch(&path(&c.gus.1), &c.gus.0, json!({"title": "Contractor"})).0, 200, "a guest names their own job");
    assert_eq!(p.patch(&path(&c.ana.1), &c.ana.0, json!({"managerUserId": c.ben.1})).0, 403, "not their own manager");
    assert_eq!(p.patch(&path(&c.ana.1), &c.ana.0, json!({"role": "admin"})).0, 403);
    let long = p.patch(&path(&c.ana.1), &c.w.op, json!({"title": "x".repeat(81)}));
    assert_eq!(long.0, 400, "{}", long.1);
    assert_eq!(p.ok(member(&p, &c, &c.ana.1, json!({"title": "Lead engineer"})))["member"]["title"], "Lead engineer");
    assert_eq!(p.ok(member(&p, &c, &c.ana.1, json!({"title": null})))["member"]["title"], Value::Null);
    // the old body still works, and a role change keeps the title
    p.ok(member(&p, &c, &c.ben.1, json!({"title": "Designer"})));
    let r = p.ok(member(&p, &c, &c.ben.1, json!({"role": "developer"})));
    assert_eq!((r["member"]["role"].as_str(), r["member"]["title"].as_str()), (Some("developer"), Some("Designer")));
}

#[test]
fn a_reporting_cycle_is_refused_in_plain_words() {
    let p = start();
    let c = company(&p);
    let (a, b, cc) = (&c.ana.1, &c.ben.1, &c.cai.1);
    p.ok(member(&p, &c, a, json!({"managerUserId": b})));
    p.ok(member(&p, &c, b, json!({"managerUserId": cc})));
    // C → A would close A → B → C → A
    let (status, body) = member(&p, &c, cc, json!({"managerUserId": a}));
    assert_eq!(status, 400, "{body}");
    assert_eq!(body["error"]["detail"]["code"], "manager_cycle");
    assert_eq!(body["error"]["detail"]["chain"], json!([a, b, cc]));
    assert_eq!(body["error"]["message"], "ana reports to cai through ben, so cai cannot report to ana.");
    // a direct one says so without a "through"
    let direct = member(&p, &c, b, json!({"managerUserId": a}));
    assert_eq!(direct.1["error"]["message"], "ana reports to ben, so ben cannot report to ana.");
    assert_eq!(manager_of(&p, &c, cc), Value::Null, "nothing was written");
    let own = member(&p, &c, a, json!({"managerUserId": a}));
    assert_eq!((own.0, own.1["error"]["detail"]["code"].as_str()), (400, Some("manager_self")));
    // the manager must be an active member
    p.ok(p.delete(&format!("/orgs/{}/members/{}", c.w.org, c.dee.1), &c.w.op));
    assert_eq!(member(&p, &c, a, json!({"managerUserId": c.dee.1})).0, 400);
    assert_eq!(member(&p, &c, a, json!({"managerUserId": "usr_nobody"})).0, 400);
    // only owners and admins draw the lines; moving someone is fine, and null clears
    assert_eq!(p.patch(&format!("/orgs/{}/members/{a}", c.w.org), &c.ben.0, json!({"managerUserId": cc})).0, 403);
    assert_eq!(p.ok(member(&p, &c, a, json!({"managerUserId": cc})))["member"]["managerUserId"], json!(cc));
    assert_eq!(p.ok(member(&p, &c, a, json!({"managerUserId": null})))["member"]["managerUserId"], Value::Null);
    let updates = audit_actions(&p, &c).into_iter().filter(|r| r["action"] == "member.update").count();
    assert_eq!(updates, 4, "one audit row per change");
}

#[test]
fn offboarding_a_manager_hands_their_reports_to_the_next_manager_up() {
    let p = start();
    let c = company(&p);
    let (a, b, cc, d) = (&c.ana.1, &c.ben.1, &c.cai.1, &c.dee.1);
    // A and D report to B; B reports to C
    for (who, to) in [(a, b), (d, b), (b, cc)] {
        p.ok(member(&p, &c, who, json!({"managerUserId": to})));
    }
    p.ok(p.post(&format!("/orgs/{}/members/{b}/offboard", c.w.org), &c.w.op, json!({"transferTo": cc})));
    assert_eq!((manager_of(&p, &c, a), manager_of(&p, &c, d)), (json!(cc), json!(cc)));
    let row = audit_actions(&p, &c).into_iter().find(|r| r["action"] == "member.reports").expect("reassignment audited");
    assert_eq!((row["targetId"].as_str(), row["detail"]["to"].as_str()), (Some(b.as_str()), Some(cc.as_str())));
    let mut moved: Vec<String> = row["detail"]["reports"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect();
    moved.sort();
    let mut want = vec![a.clone(), d.clone()];
    want.sort();
    assert_eq!(moved, want);
    // C had no manager: removing C leaves A and D reporting to nobody
    p.ok(p.delete(&format!("/orgs/{}/members/{cc}", c.w.org), &c.w.op));
    assert_eq!((manager_of(&p, &c, a), manager_of(&p, &c, d)), (Value::Null, Value::Null));
}

#[test]
fn guests_see_names_and_no_emails_titles_or_reporting_lines_in_the_member_list() {
    let p = start();
    let c = company(&p);
    p.ok(member(&p, &c, &c.ana.1, json!({"title": "CTO", "managerUserId": c.op_id})));
    let guest = p.ok(p.get(&format!("/orgs/{}/members", c.w.org), &c.gus.0));
    let ana = guest["members"].as_array().unwrap().iter().find(|m| m["userId"] == c.ana.1.as_str()).unwrap().clone();
    assert!(ana.get("title").is_none() && ana.get("managerUserId").is_none(), "{ana}");
    for m in guest["members"].as_array().unwrap() {
        assert_eq!(m["email"] != "", m["userId"] == c.gus.1.as_str(), "only their own email: {m}");
        assert!(m["name"].as_str().is_some_and(|n| !n.contains('@')), "{m}");
    }
    let one = p.ok(p.get(&format!("/orgs/{}/members/{}", c.w.org, c.ana.1), &c.gus.0));
    assert_eq!(one["member"]["email"], "");
    let count = |token: &str, q: &str| p.ok(p.get(&format!("/orgs/{}/members?q={q}", c.w.org), token))["members"].as_array().unwrap().len();
    assert_eq!(count(&c.gus.0, "acme.test"), 0, "a guest cannot search emails");
    assert!(count(&c.ben.0, "acme.test") > 0);
    let colleague = p.ok(p.get(&format!("/orgs/{}/members", c.w.org), &c.ben.0));
    let ana = colleague["members"].as_array().unwrap().iter().find(|m| m["userId"] == c.ana.1.as_str()).unwrap().clone();
    assert_eq!((ana["title"].as_str(), ana["managerUserId"].as_str()), (Some("CTO"), Some(c.op_id.as_str())));
    assert!(ana["email"].as_str().is_some_and(|e| e.contains('@')), "{ana}");
}

fn ws_of(p: &TestPortal, c: &Company) -> Value {
    p.ok(p.get(&format!("/workspaces/{}", c.w.eng), &c.w.op))["workspace"].clone()
}

fn project_of(p: &TestPortal, c: &Company) -> Value {
    p.ok(p.get(&format!("/projects/{}", c.w.project), &c.w.op))["project"].clone()
}

fn staffing_rows(p: &TestPortal, c: &Company, kind: &str) -> usize {
    audit_actions(p, c).into_iter().filter(|r| r["action"] == format!("{kind}.members")).count()
}

#[test]
fn a_team_has_a_description_and_a_lead_from_its_members() {
    let p = start();
    let c = company(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let v = p.ok(p.patch(&ws, &c.w.op, json!({"description": "  Builds Mini.\nShips weekly. ", "leadUserId": c.ana.1})));
    assert_eq!((v["workspace"]["description"].as_str(), v["workspace"]["leadUserId"].as_str()), (Some("Builds Mini.\nShips weekly."), Some(c.ana.1.as_str())));
    assert_eq!(ws_of(&p, &c)["leadUserId"], json!(c.ana.1));
    // the lead must be in the team
    let (_, olga) = p.join(&c.w.op, &c.w.org, "olga@acme.test", "member", &[&c.w.support]);
    let r = p.patch(&ws, &c.w.op, json!({"leadUserId": olga}));
    assert_eq!(r.0, 400, "{}", r.1);
    assert_eq!(p.patch(&ws, &c.w.op, json!({"description": "x".repeat(2001)})).0, 400);
    // a workspace admin may edit it; a member may not
    p.ok(p.post(&format!("{ws}/members"), &c.w.op, json!({"userId": c.ben.1, "role": "admin"})));
    assert_eq!(p.patch(&ws, &c.ben.0, json!({"leadUserId": c.cai.1})).0, 200);
    assert_eq!(p.patch(&ws, &c.cai.0, json!({"description": "mine now"})).0, 403);
    assert_eq!(p.ok(p.patch(&ws, &c.w.op, json!({"leadUserId": null})))["workspace"]["leadUserId"], Value::Null);
}

/// Two people with the same list open: whoever is second hears that it changed, and nobody gets back in or loses a role by it.
#[test]
fn a_change_of_access_made_on_an_old_list_is_refused() {
    let p = start();
    let c = company(&p);
    let path = format!("/projects/{}/members", c.w.project);
    let one = format!("{path}/{}", c.ana.1);
    let role = || p.ok(p.get(&path, &c.w.op))["members"].as_array().unwrap().iter().find(|m| m["userId"] == c.ana.1.as_str()).map(|m| m["role"].as_str().unwrap().to_string());
    let refused = |r: (u16, Value), now: Value| assert_eq!((r.0, &r.1["error"]["detail"]), (409, &json!({"code": "access_changed", "role": now})), "{}", r.1);
    let set = |to: &str, from: Value| p.post(&path, &c.w.op, json!({"userId": c.ana.1, "role": to, "from": from}));
    // Added as a manager by a teammate, while somebody else's dialog still offers to add her as a member.
    p.ok(set("manager", Value::Null));
    refused(set("member", Value::Null), json!("manager"));
    refused(p.delete(&format!("{one}?from=member"), &c.w.op), json!("manager"));
    assert_eq!(role().as_deref(), Some("manager"));
    // Taken out by a teammate, while somebody else's list still shows her.
    p.ok(p.delete(&format!("{one}?from=manager"), &c.w.op));
    refused(set("viewer", json!("manager")), Value::Null);
    assert_eq!(role(), None);
    // Her role in the organisation, the same way. An app that does not say what it goes by changes it as before.
    refused(member(&p, &c, &c.ana.1, json!({"role": "guest", "from": "admin"})), json!("member"));
    p.ok(member(&p, &c, &c.ana.1, json!({"role": "admin", "from": "member"})));
    p.ok(member(&p, &c, &c.ana.1, json!({"role": "member"})));
}

#[test]
fn staffing_one_person_is_idempotent() {
    let p = start();
    let c = company(&p);
    let path = format!("/projects/{}/members", c.w.project);
    let role_of = |v: &Value, u: &str| v["members"].as_array().unwrap().iter().find(|m| m["userId"] == u).map(|m| m["role"].as_str().unwrap().to_string());
    let a = p.ok(p.post(&path, &c.w.op, json!({"userId": c.ana.1, "role": "member"})));
    assert_eq!(role_of(&a, &c.ana.1).as_deref(), Some("member"));
    let before = staffing_rows(&p, &c, "project");
    let again = p.ok(p.post(&path, &c.w.op, json!({"userId": c.ana.1, "role": "member"})));
    assert_eq!(again, a, "the same request answers the same and changes nothing");
    assert_eq!(staffing_rows(&p, &c, "project"), before, "a no-op is not audited");
    let up = p.ok(p.post(&path, &c.w.op, json!({"userId": c.ana.1, "role": "manager"})));
    assert_eq!(role_of(&up, &c.ana.1).as_deref(), Some("manager"));
    assert_eq!(staffing_rows(&p, &c, "project"), before + 1);
    // the new manager staffs the project herself; a plain member cannot
    p.ok(p.post(&path, &c.ana.0, json!({"userId": c.ben.1, "role": "member"})));
    assert_eq!(p.post(&path, &c.ben.0, json!({"userId": c.cai.1, "role": "member"})).0, 403);
    assert_eq!(p.post(&path, &c.w.op, json!({"userId": c.cai.1, "role": "owner"})).0, 400);
    assert_eq!(p.post(&path, &c.w.op, json!({"userId": "usr_nobody", "role": "member"})).0, 400);
    let gone = p.ok(p.delete(&format!("{path}/{}", c.ben.1), &c.w.op));
    assert_eq!(role_of(&gone, &c.ben.1), None);
    let rows = staffing_rows(&p, &c, "project");
    assert_eq!(p.ok(p.delete(&format!("{path}/{}", c.ben.1), &c.w.op)), gone, "removing twice is fine");
    assert_eq!(staffing_rows(&p, &c, "project"), rows);
    // the same for a workspace, and the old replace-all still works
    let ws = format!("/workspaces/{}/members", c.w.support);
    p.ok(p.post(&ws, &c.w.op, json!({"userId": c.dee.1, "role": "viewer"})));
    p.ok(p.post(&ws, &c.w.op, json!({"userId": c.dee.1, "role": "viewer"})));
    let all = p.ok(p.put(&ws, &c.w.op, json!({"members": [{"userId": c.dee.1, "role": "member"}]})));
    assert_eq!(all["members"].as_array().unwrap().len(), 1);
}

#[test]
fn leads_are_cleared_when_they_leave() {
    let p = start();
    let c = company(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let project = format!("/projects/{}", c.w.project);
    // removing the workspace lead from the workspace
    p.ok(p.patch(&ws, &c.w.op, json!({"leadUserId": c.ana.1})));
    p.ok(p.delete(&format!("{ws}/members/{}", c.ana.1), &c.w.op));
    assert_eq!(ws_of(&p, &c)["leadUserId"], Value::Null);
    // leaving out the lead in a replace-all
    p.ok(p.patch(&ws, &c.w.op, json!({"leadUserId": c.ben.1})));
    p.ok(p.put(&format!("{ws}/members"), &c.w.op, json!({"members": [{"userId": c.cai.1, "role": "member"}, {"userId": c.dee.1, "role": "member"}]})));
    assert_eq!(ws_of(&p, &c)["leadUserId"], Value::Null);
    // taking the project lead off the project, though the workspace still shows it to them
    p.ok(p.post(&format!("{project}/members"), &c.w.op, json!({"userId": c.cai.1, "role": "member"})));
    p.ok(p.patch(&project, &c.w.op, json!({"leadUserId": c.cai.1})));
    p.ok(p.delete(&format!("{project}/members/{}", c.cai.1), &c.w.op));
    assert_eq!(project_of(&p, &c)["leadUserId"], Value::Null);
    // a project lead who sees it through the workspace, then leaves the workspace
    p.ok(p.patch(&project, &c.w.op, json!({"leadUserId": c.dee.1})));
    p.ok(p.delete(&format!("{ws}/members/{}", c.dee.1), &c.w.op));
    assert_eq!(project_of(&p, &c)["leadUserId"], Value::Null);
    // leaving the organisation clears both
    p.ok(p.patch(&ws, &c.w.op, json!({"leadUserId": c.cai.1})));
    p.ok(p.patch(&project, &c.w.op, json!({"leadUserId": c.cai.1})));
    p.ok(p.delete(&format!("/orgs/{}/members/{}", c.w.org, c.cai.1), &c.w.op));
    assert_eq!((ws_of(&p, &c)["leadUserId"].clone(), project_of(&p, &c)["leadUserId"].clone()), (Value::Null, Value::Null));
    let cleared = audit_actions(&p, &c).into_iter().filter(|r| r["detail"]["leadLeft"].is_string()).count();
    assert_eq!(cleared, 6);
}

#[test]
fn an_invite_can_name_projects_and_accepting_staffs_them() {
    let p = start();
    let c = company(&p);
    let side = p.ok(p.post(&format!("/workspaces/{}/projects", c.w.support), &c.w.op, json!({"name": "Help desk"})))["project"]["id"].as_str().unwrap().to_string();
    let inv = p.ok(p.post(&format!("/orgs/{}/invites", c.w.org), &c.w.op, json!({
        "email": "nia@acme.test", "role": "member", "workspaceIds": [c.w.eng], "projectIds": [c.w.project, side, c.w.project],
    })));
    assert_eq!(inv["invite"]["projectIds"], json!([c.w.project, side]), "deduplicated, in order");
    let token = inv["token"].as_str().unwrap();
    let preview = p.ok(p.call("GET", &format!("/invites/{token}/preview"), None, None));
    let names: Vec<&str> = preview["projects"].as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap()).collect();
    assert_eq!(names, vec!["Mini 1.4", "Help desk"]);
    let (nia, reg) = p.register("nia@acme.test", "Nia", Some(token));
    let nia_id = reg["user"]["id"].as_str().unwrap().to_string();
    let role_in = |project: &str| {
        p.ok(p.get(&format!("/projects/{project}/members"), &c.w.op))["members"].as_array().unwrap().iter()
            .find(|m| m["userId"] == nia_id.as_str()).map(|m| m["role"].as_str().unwrap().to_string())
    };
    assert_eq!((role_in(&c.w.project).as_deref(), role_in(&side).as_deref()), (Some("member"), Some("member")));
    // a project outside the invited workspaces is still hers to see, its workspace is not
    assert_eq!(p.get(&format!("/projects/{side}"), &nia).0, 200);
    assert_eq!(p.get(&format!("/workspaces/{}", c.w.support), &nia).0, 404);
}

/// A person who joins by invite gets the policies the portal holds for that team when they join, and nothing from another
/// team: a draft is not a policy, and a second team's published policy is not theirs to read.
#[test]
fn a_joiner_gets_the_teams_published_policies_and_nothing_from_another_team() {
    let p = start();
    let c = company(&p);
    let org = &c.w.org;
    let other = p.ok(p.post("/orgs", &c.w.op, json!({"name": "Other", "slug": "other"})))["org"]["id"].as_str().unwrap().to_string();
    let publish = |o: &str, area: &str, body: Value| {
        p.ok(p.put(&format!("/orgs/{o}/policies/{area}"), &c.w.op, body));
        p.ok(p.post(&format!("/orgs/{o}/policies/{area}/publish"), &c.w.op, json!({})));
    };
    publish(org, "agent", json!({"allowFull": false}));
    publish(org, "dashboard", json!({"startPage": "agent", "inlineApprovals": false}));
    publish(&other, "agent", json!({"allowFull": true}));
    publish(&other, "models", json!({"allowed": ["other-team-model"]}));
    // a draft that was never published
    p.ok(p.put(&format!("/orgs/{org}/policies/publishing"), &c.w.op, json!({"requireReview": true})));

    let (joiner, _) = p.join(&c.w.op, org, "newhire@acme.test", "member", &[&c.w.eng]);
    let v = p.ok(p.get(&format!("/orgs/{org}/policy"), &joiner));
    assert_eq!(v["orgId"], org.as_str());
    assert_eq!(v["policies"]["agent"]["json"], json!({"allowFull": false}), "{v}");
    assert_eq!(v["policies"]["dashboard"]["json"], json!({"startPage": "agent", "inlineApprovals": false}), "{v}");
    let mut areas: Vec<&str> = v["policies"].as_object().unwrap().keys().map(|k| k.as_str()).collect();
    areas.sort();
    assert_eq!(areas, ["agent", "dashboard"], "the draft and the other team's areas are not here: {v}");
    assert!(!v.to_string().contains("other-team-model"), "{v}");
    // the other team's policy is not readable by them at all
    assert_eq!(p.get(&format!("/orgs/{other}/policy"), &joiner).0, 404);
    // the joiner's own view of their orgs names only the team they joined
    let me = p.ok(p.get("/me", &joiner));
    let orgs: Vec<&str> = me["orgs"].as_array().unwrap().iter().map(|o| o["id"].as_str().unwrap_or_default()).collect();
    assert_eq!(orgs, [org.as_str()], "{me}");
}

#[test]
fn an_invite_refuses_projects_of_another_org() {
    let p = start();
    let c = company(&p);
    let other = p.ok(p.post("/orgs", &c.w.op, json!({"name": "Other", "slug": "other"})))["org"]["id"].as_str().unwrap().to_string();
    let ws = p.ok(p.post(&format!("/orgs/{other}/workspaces"), &c.w.op, json!({"name": "Theirs"})))["workspace"]["id"].as_str().unwrap().to_string();
    let theirs = p.ok(p.post(&format!("/workspaces/{ws}/projects"), &c.w.op, json!({"name": "Secret"})))["project"]["id"].as_str().unwrap().to_string();
    // the operator can see that project, which must not be enough
    let r = p.post(&format!("/orgs/{}/invites", c.w.org), &c.w.op, json!({"email": "x@acme.test", "projectIds": [theirs]}));
    assert_eq!(r.0, 400, "{}", r.1);
    let r = p.post(&format!("/orgs/{}/invites", c.w.org), &c.w.op, json!({"email": "x@acme.test", "projectIds": ["prj_nope"]}));
    assert_eq!(r.0, 400, "{}", r.1);
}

/// Only view-only people show the rule: a workspace member can already write on every board of the workspace.
#[test]
fn a_manager_who_can_see_the_board_may_hand_a_task_to_a_report() {
    let p = start();
    let c = company(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let (ana, ben, cai, dee) = (&c.ana, &c.ben, &c.cai, &c.dee);
    // Dee and Cai only view Engineering. Ben reports to Ana, Ana to Dee.
    for who in [&dee.1, &cai.1] {
        p.ok(p.post(&format!("{ws}/members"), &c.w.op, json!({"userId": who, "role": "viewer"})));
    }
    p.ok(member(&p, &c, &ana.1, json!({"managerUserId": dee.1})));
    p.ok(member(&p, &c, &ben.1, json!({"managerUserId": ana.1})));
    let task = p.ok(p.post(&format!("{ws}/tasks"), &c.w.op, json!({"title": "Write the launch note"})))["task"]["id"].as_str().unwrap().to_string();
    let to = |who: &str| json!({"assignee": format!("user:{who}")});
    let patch = |token: &str, body: Value| p.patch(&format!("/tasks/{task}"), token, body);

    // Dee (view-only) gives it to Ana, then to Ben through Ana
    let r = patch(&dee.0, to(&ana.1));
    assert_eq!(r.0, 200, "{}", r.1);
    assert_eq!(r.1["task"]["assignee"], format!("user:{}", ana.1));
    let inbox = p.ok(p.get(&format!("/orgs/{}/notifications", c.w.org), &ana.0));
    assert!(inbox["notifications"].as_array().unwrap().iter().any(|n| n["kind"] == "task_assigned" && n["taskId"] == task.as_str()), "{inbox}");
    assert_eq!(patch(&dee.0, to(&ben.1)).0, 200, "an indirect report");
    // an agent or app may make the reassignment for her (`via` only names it), and that rides along with nothing else
    let r = patch(&dee.0, json!({"assignee": format!("user:{}", ana.1), "via": "Planner"}));
    assert_eq!(r.0, 200, "{}", r.1);
    assert_eq!(patch(&dee.0, json!({"assignee": format!("user:{}", ben.1), "via": "Planner", "notes": "Mine now"})).0, 403);
    // nothing else: not someone who does not report to her, not with another change, not taking it away, not creating
    assert_eq!(patch(&dee.0, to(&c.op_id)).0, 403);
    assert_eq!(patch(&dee.0, json!({"assignee": format!("user:{}", ana.1), "title": "Mine now"})).0, 403);
    assert_eq!(patch(&dee.0, json!({"assignee": format!("user:{}", ana.1), "column": "done"})).0, 403);
    assert_eq!(patch(&dee.0, json!({"assignee": null})).0, 403);
    assert_eq!(patch(&dee.0, json!({"assignee": format!("bot:{}/helper", ana.1)})).0, 403);
    assert_eq!(p.post(&format!("{ws}/tasks"), &dee.0, json!({"title": "x", "assignee": format!("user:{}", ana.1)})).0, 403);
    // a viewer who manages nobody here gets nothing
    assert_eq!(patch(&cai.0, to(&ana.1)).0, 403);

    // the other way round: Ana (who writes here) may give it to Cai, who only views, once Cai reports to her
    let r = patch(&ana.0, to(&cai.1));
    assert_eq!(r.0, 400, "not a report yet: {}", r.1);
    p.ok(member(&p, &c, &cai.1, json!({"managerUserId": ana.1})));
    assert_eq!(patch(&ana.0, to(&cai.1)).0, 200);
    assert_eq!(patch(&ben.0, to(&cai.1)).0, 400, "Ben is not Cai's manager");
    // a report who cannot see the board at all is still refused
    let (_, olga) = p.join(&c.w.op, &c.w.org, "olga@acme.test", "member", &[&c.w.support]);
    p.ok(member(&p, &c, &olga, json!({"managerUserId": ana.1})));
    assert_eq!(patch(&ana.0, to(&olga)).0, 400);
    // and a manager who cannot see the board gets the usual not found
    let (pia, pia_id) = p.join(&c.w.op, &c.w.org, "pia@acme.test", "member", &[&c.w.support]);
    p.ok(member(&p, &c, &olga, json!({"managerUserId": pia_id})));
    assert_eq!(patch(&pia, to(&olga)).0, 404);
}

fn people_page(p: &TestPortal, c: &Company, token: &str, query: &str) -> Value {
    p.ok(p.get(&format!("/orgs/{}/people{query}", c.w.org), token))
}

fn person<'a>(v: &'a Value, user: &str) -> &'a Value {
    v["people"].as_array().unwrap().iter().find(|x| x["userId"] == user).unwrap_or_else(|| panic!("{user} not in {v}"))
}

#[test]
fn the_people_directory_has_what_an_org_chart_needs() {
    let p = start();
    let c = company(&p);
    p.ok(p.patch(&format!("/workspaces/{}", c.w.eng), &c.w.op, json!({"leadUserId": c.ana.1})));
    p.ok(p.post(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"userId": c.ben.1, "role": "admin"})));
    p.ok(member(&p, &c, &c.ana.1, json!({"title": "Head of engineering", "managerUserId": c.op_id})));
    for who in [&c.ben.1, &c.cai.1] {
        p.ok(member(&p, &c, who, json!({"managerUserId": c.ana.1})));
    }
    p.ok(p.delete(&format!("/orgs/{}/members/{}", c.w.org, c.dee.1), &c.w.op));

    let all = people_page(&p, &c, &c.w.op, "");
    assert_eq!(all["people"].as_array().unwrap().len(), 5, "the active members, not Dee: {all}");
    assert_eq!(all["nextCursor"], Value::Null);
    let ana = person(&all, &c.ana.1);
    assert_eq!((ana["title"].as_str(), ana["managerUserId"].as_str(), ana["reports"].as_u64()), (Some("Head of engineering"), Some(c.op_id.as_str()), Some(2)));
    assert_eq!(ana["teams"], json!([{"workspaceId": c.w.eng, "name": "Engineering", "role": "member", "lead": true}]));
    assert_eq!(person(&all, &c.ben.1)["teams"].as_array().unwrap().len(), 2, "the operator sees both of Ben's teams");
    // a colleague sees only the teams they can see
    let cai_view = people_page(&p, &c, &c.cai.0, "");
    let ben_teams: Vec<&str> = person(&cai_view, &c.ben.1)["teams"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(ben_teams, vec!["Engineering"]);
    // a guest sees names and nothing else
    let guest = people_page(&p, &c, &c.gus.0, "");
    for x in guest["people"].as_array().unwrap() {
        let keys: Vec<&str> = x.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(keys, vec!["name", "userId"], "{x}");
    }
    assert_eq!(people_page(&p, &c, &c.gus.0, "?q=engineering")["people"].as_array().unwrap().len(), 0, "a guest cannot search titles");
    assert_eq!(people_page(&p, &c, &c.cai.0, "?q=engineering")["people"].as_array().unwrap().len(), 1);
    // pages follow the cursor to the end, each person once
    let mut seen = Vec::new();
    let mut query = "?limit=2".to_string();
    loop {
        let page = people_page(&p, &c, &c.w.op, &query);
        assert!(page["people"].as_array().unwrap().len() <= 2);
        seen.extend(page["people"].as_array().unwrap().iter().map(|x| x["userId"].as_str().unwrap().to_string()));
        match page["nextCursor"].as_str() {
            Some(next) => query = format!("?limit=2&cursor={next}"),
            None => break,
        }
    }
    let mut want: Vec<String> = all["people"].as_array().unwrap().iter().map(|x| x["userId"].as_str().unwrap().to_string()).collect();
    want.sort();
    assert_eq!(seen, want);
    // not for people outside the org
    let (stranger, _) = p.register("zed@else.test", "Zed", None);
    assert_eq!(p.get(&format!("/orgs/{}/people", c.w.org), &stranger).0, 404);
}

/// Access reviews remove people by their own path; leads and reporting lines follow it too.
#[test]
fn an_access_review_removal_clears_leads_and_moves_reports_up() {
    let p = start();
    let c = company(&p);
    let review = |scope: Value| p.ok(p.post(&format!("/orgs/{}/access-reviews", c.w.org), &c.w.op, scope))["review"]["id"].as_str().unwrap().to_string();
    let remove = |id: &str, who: &str| p.ok(p.post(&format!("/access-reviews/{id}/items/{who}/decide"), &c.w.op, json!({"decision": "remove", "note": "Moved on", "applyImmediately": true})));
    // a workspace review takes the lead out of the team
    p.ok(p.patch(&format!("/workspaces/{}", c.w.eng), &c.w.op, json!({"leadUserId": c.ana.1})));
    let ws_review = review(json!({"scopeKind": "workspace", "scopeId": c.w.eng}));
    remove(&ws_review, &c.ana.1);
    assert_eq!(ws_of(&p, &c)["leadUserId"], Value::Null);
    // an org review removes a manager: her report moves up to her own manager
    p.ok(member(&p, &c, &c.ben.1, json!({"managerUserId": c.op_id})));
    p.ok(member(&p, &c, &c.cai.1, json!({"managerUserId": c.ben.1})));
    let org_review = review(json!({"scopeKind": "org"}));
    remove(&org_review, &c.ben.1);
    assert_eq!(manager_of(&p, &c, &c.cai.1), json!(c.op_id));
}

/// A guest manages nobody: an admin cannot make one a manager, and a manager demoted to guest keeps the line on the chart
/// but loses what it granted.
#[test]
fn a_guest_cannot_manage_or_hand_out_work() {
    let p = start();
    let c = company(&p);
    let r = member(&p, &c, &c.ana.1, json!({"managerUserId": c.gus.1}));
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (400, Some("manager_guest")), "{}", r.1);
    assert_eq!(manager_of(&p, &c, &c.ana.1), Value::Null);

    // Dee only views Engineering and manages Ana
    let ws = format!("/workspaces/{}", c.w.eng);
    p.ok(p.post(&format!("{ws}/members"), &c.w.op, json!({"userId": c.dee.1, "role": "viewer"})));
    p.ok(member(&p, &c, &c.ana.1, json!({"managerUserId": c.dee.1})));
    let task = p.ok(p.post(&format!("{ws}/tasks"), &c.w.op, json!({"title": "Write the launch note"})))["task"]["id"].as_str().unwrap().to_string();
    let to_ana = json!({"assignee": format!("user:{}", c.ana.1)});
    assert_eq!(p.patch(&format!("/tasks/{task}"), &c.dee.0, to_ana.clone()).0, 200);
    p.ok(p.patch(&format!("/tasks/{task}"), &c.w.op, json!({"assignee": null})));
    // demoted to guest: the line stays, the power goes, though she still sees the board
    p.ok(member(&p, &c, &c.dee.1, json!({"role": "guest"})));
    assert_eq!(manager_of(&p, &c, &c.ana.1), json!(c.dee.1));
    assert_eq!(p.get(&format!("/tasks/{task}"), &c.dee.0).0, 200);
    let r = p.patch(&format!("/tasks/{task}"), &c.dee.0, to_ana);
    assert_eq!(r.0, 403, "{}", r.1);
}

fn sweep(p: &TestPortal, at: i64) -> usize {
    let state = p.portal.as_ref().unwrap().state().clone();
    p.rt.block_on(state.store.write(move |tx| mini_portal::service::orgs::process_due_offboarding(tx, at))).unwrap()
}

/// C ← A ← B ← D, with A and B leaving in the same sweep in either order: D ends under C.
#[test]
fn one_sweep_offboarding_a_manager_and_their_report_keeps_the_chain() {
    for a_first in [true, false] {
        let p = start();
        let c = company(&p);
        let (a, b, cc, d) = (&c.ana.1, &c.ben.1, &c.cai.1, &c.dee.1);
        for (who, to) in [(a, cc), (b, a), (d, b)] {
            p.ok(member(&p, &c, who, json!({"managerUserId": to})));
        }
        let soon = mini_portal::mini_contract::now_ms() + 3_600_000;
        let (a_at, b_at) = if a_first { (soon, soon + 1) } else { (soon + 1, soon) };
        for (who, at) in [(a, a_at), (b, b_at)] {
            p.ok(p.post(&format!("/orgs/{}/members/{who}/offboard", c.w.org), &c.w.op, json!({"at": at})));
        }
        assert_eq!(sweep(&p, soon + 10), 2);
        assert_eq!(manager_of(&p, &c, d), json!(cc), "A first: {a_first}");
        assert_eq!(sweep(&p, soon + 20), 0, "nothing is due twice");
    }
}

/// Someone whose offboarding is scheduled is still on the team: their leads stay until the offboarding is final.
#[test]
fn a_lead_on_their_way_out_keeps_the_lead_until_they_go() {
    let p = start();
    let c = company(&p);
    p.ok(p.patch(&format!("/workspaces/{}", c.w.eng), &c.w.op, json!({"leadUserId": c.cai.1})));
    p.ok(p.patch(&format!("/projects/{}", c.w.project), &c.w.op, json!({"leadUserId": c.cai.1})));
    let soon = mini_portal::mini_contract::now_ms() + 3_600_000;
    p.ok(p.post(&format!("/orgs/{}/members/{}/offboard", c.w.org, c.cai.1), &c.w.op, json!({"at": soon})));
    // someone else leaving looks at every lead again
    p.ok(p.delete(&format!("/orgs/{}/members/{}", c.w.org, c.dee.1), &c.w.op));
    assert_eq!((ws_of(&p, &c)["leadUserId"].clone(), project_of(&p, &c)["leadUserId"].clone()), (json!(c.cai.1), json!(c.cai.1)));
    assert_eq!(sweep(&p, soon + 1), 1);
    assert_eq!((ws_of(&p, &c)["leadUserId"].clone(), project_of(&p, &c)["leadUserId"].clone()), (Value::Null, Value::Null));
}

/// An admin sees every project; one who led a project only through that loses the lead with the role.
#[test]
fn a_demoted_admin_loses_a_lead_they_held_only_as_admin() {
    let p = start();
    let c = company(&p);
    let side = p.ok(p.post(&format!("/workspaces/{}/projects", c.w.support), &c.w.op, json!({"name": "Help desk"})))["project"]["id"].as_str().unwrap().to_string();
    let lead = || p.ok(p.get(&format!("/projects/{side}"), &c.w.op))["project"]["leadUserId"].clone();
    p.ok(member(&p, &c, &c.dee.1, json!({"role": "admin"})));
    p.ok(p.patch(&format!("/projects/{side}"), &c.w.op, json!({"leadUserId": c.dee.1})));
    assert_eq!(lead(), json!(c.dee.1));
    // a role change that keeps her sight of it keeps the lead
    p.ok(member(&p, &c, &c.dee.1, json!({"role": "owner"})));
    assert_eq!(lead(), json!(c.dee.1));
    p.ok(member(&p, &c, &c.dee.1, json!({"role": "member"})));
    assert_eq!(lead(), Value::Null);
    let row = audit_actions(&p, &c).into_iter().find(|r| r["detail"]["leadLeft"] == c.dee.1.as_str()).expect("the cleared lead is audited");
    assert_eq!(row["action"], "project.update");
}

/// Accepting an invite while an offboarding is scheduled calls the offboarding off and keeps the person's row: their
/// role, title and manager stay.
#[test]
fn accepting_an_invite_while_leaving_keeps_title_and_manager() {
    let p = start();
    let c = company(&p);
    p.ok(member(&p, &c, &c.ana.1, json!({"title": "Staff engineer", "managerUserId": c.cai.1, "role": "developer"})));
    let soon = mini_portal::mini_contract::now_ms() + 3_600_000;
    p.ok(p.post(&format!("/orgs/{}/members/{}/offboard", c.w.org, c.ana.1), &c.w.op, json!({"at": soon, "transferTo": c.cai.1})));
    let inv = p.ok(p.post(&format!("/orgs/{}/invites", c.w.org), &c.w.op, json!({"email": "ana@acme.test", "role": "member"})));
    p.ok(p.post("/invites/accept", &c.ana.0, json!({"token": inv["token"]})));
    let all = p.ok(p.get(&format!("/orgs/{}/members", c.w.org), &c.w.op));
    let ana = all["members"].as_array().unwrap().iter().find(|m| m["userId"] == c.ana.1.as_str()).unwrap().clone();
    assert_eq!(
        (ana["status"].as_str(), ana["role"].as_str(), ana["title"].as_str(), ana["managerUserId"].as_str()),
        (Some("active"), Some("developer"), Some("Staff engineer"), Some(c.cai.1.as_str())),
        "{ana}"
    );
    assert_eq!((ana["offboardAt"].clone(), ana["transferTo"].clone()), (Value::Null, Value::Null));
    assert_eq!(sweep(&p, soon + 1), 0, "the offboarding is off");
}

/// An org access review removes someone the way offboarding does: their sessions end with the membership.
#[test]
fn an_access_review_removal_signs_the_person_out() {
    let p = start();
    let c = company(&p);
    p.ok(p.get("/me", &c.ben.0));
    let id = p.ok(p.post(&format!("/orgs/{}/access-reviews", c.w.org), &c.w.op, json!({"scopeKind": "org"})))["review"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/access-reviews/{id}/items/{}/decide", c.ben.1), &c.w.op, json!({"decision": "remove", "note": "Moved on", "applyImmediately": true})));
    assert_eq!(p.get("/me", &c.ben.0).0, 401, "session token revoked");
    let removed = p.ok(p.get(&format!("/orgs/{}/members?status=removed", c.w.org), &c.w.op));
    assert_eq!(removed["members"][0]["userId"], c.ben.1.as_str());
}

/// A lead kept through a scheduled offboarding is checked again when the person comes back by an invite instead.
#[test]
fn coming_back_by_invite_rechecks_the_leads_kept_while_leaving() {
    let p = start();
    let c = company(&p);
    p.ok(p.patch(&format!("/projects/{}", c.w.project), &c.w.op, json!({"leadUserId": c.cai.1})));
    let soon = mini_portal::mini_contract::now_ms() + 3_600_000;
    p.ok(p.post(&format!("/orgs/{}/members/{}/offboard", c.w.org, c.cai.1), &c.w.op, json!({"at": soon})));
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", c.w.eng, c.cai.1), &c.w.op));
    assert_eq!(project_of(&p, &c)["leadUserId"], json!(c.cai.1), "kept while the offboarding is pending");
    let inv = p.ok(p.post(&format!("/orgs/{}/invites", c.w.org), &c.w.op, json!({"email": "cai@acme.test", "workspaceIds": [c.w.support]})));
    p.ok(p.post("/invites/accept", &c.cai.0, json!({"token": inv["token"]})));
    assert_eq!(project_of(&p, &c)["leadUserId"], Value::Null, "back, but not on the project's team");
}
